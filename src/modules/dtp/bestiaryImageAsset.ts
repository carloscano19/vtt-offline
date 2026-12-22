/**
 * bestiaryImageAsset.ts — Descarga, optimización y reutilización local/nube de imágenes
 * de criaturas del Bestiario (`DtpMonster.img`) al soltarlas en el mapa.
 *
 * - Reutiliza un asset existente si ya lleva la etiqueta `__bestiary:<monster.id>`.
 * - Reduce la imagen a un máximo de 512 px por el lado largo y la recodifica en WebP/JPEG
 *   para no inflar el almacenamiento de la nube (1 GB).
 * - Usa el flujo normal de assets (`saveAssetWithDedupInfo` + `cloudSync.enqueueUpload`),
 *   deduplicando por SHA-256 sin crear duplicados.
 */

import { db, saveAssetWithDedupInfo } from '../../db/dexie';
import { cloudSync } from '../sync/cloudSync';
import type { Entity } from '../../types/entity';
import type { AssetItem } from '../../types/game';
import type { DtpMonster } from './dtpTables';

export const BESTIARY_ASSET_TAG_PREFIX = '__bestiary:';
export const BESTIARY_TOKEN_MAX_DIM_PX = 512;
export const BESTIARY_TOKEN_ENCODE_QUALITY = 0.85;

export function getBestiaryAssetTag(monsterId: string): string {
  return `${BESTIARY_ASSET_TAG_PREFIX}${monsterId.trim()}`;
}

/**
 * Resuelve la URL de `monster.img`:
 * - Acepta `https://`, `http://`, `data:image/`, `blob:` tal cual.
 * - Normaliza URLs sin protocolo (`//...`) a `https://...`.
 * - Resuelve rutas relativas de Supabase Storage (`/storage/v1/...` o `storage/v1/...`)
 *   contra `VITE_SUPABASE_URL` cuando está configurado.
 * - Resuelve otras rutas relativas contra `window.location.href` si existe.
 */
export function resolveBestiaryImageUrl(
  rawImg: string | undefined | null,
  options?: { supabaseUrl?: string; baseHref?: string }
): string | null {
  if (!rawImg || typeof rawImg !== 'string') return null;
  const trimmed = rawImg.trim();
  if (!trimmed) return null;

  if (/^(https?:|data:image\/|blob:)/i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }

  const supabaseBase =
    options?.supabaseUrl ??
    ((import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_SUPABASE_URL ||
      '');

  if (
    supabaseBase &&
    (trimmed.startsWith('/storage/v1/') || trimmed.startsWith('storage/v1/'))
  ) {
    return `${supabaseBase.replace(/\/+$/, '')}/${trimmed.replace(/^\/+/, '')}`;
  }

  const baseHref =
    options?.baseHref ??
    (typeof window !== 'undefined' && window.location?.href ? window.location.href : '');
  if (baseHref && !baseHref.startsWith('about:')) {
    try {
      return new URL(trimmed, baseHref).href;
    } catch {
      return trimmed;
    }
  }

  return trimmed;
}

/**
 * Calcula las dimensiones finales escalando proporcionalmente para que el lado largo
 * no supere `maxDim` (por defecto 512 px). Nunca amplía imágenes más pequeñas.
 */
export function computeScaledTokenDimensions(
  width: number,
  height: number,
  maxDim = BESTIARY_TOKEN_MAX_DIM_PX
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(Number.isFinite(width) ? width : 1));
  const safeH = Math.max(1, Math.round(Number.isFinite(height) ? height : 1));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxDim) {
    return { width: safeW, height: safeH };
  }
  const scale = maxDim / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale))
  };
}

export interface ProcessedTokenImage {
  blob: Blob;
  width: number;
  height: number;
  mimeType: string;
}

/**
 * Decodifica un Blob de imagen en el navegador, lo redimensiona a un máximo de `maxDim` px
 * por el lado largo y lo codifica en WebP (con fallback a JPEG) para minimizar peso.
 */
export async function resizeImageBlobForToken(
  rawBlob: Blob,
  maxDim = BESTIARY_TOKEN_MAX_DIM_PX,
  quality = BESTIARY_TOKEN_ENCODE_QUALITY
): Promise<ProcessedTokenImage> {
  let sourceWidth = 0;
  let sourceHeight = 0;
  let bitmap: ImageBitmap | null = null;
  let imgEl: HTMLImageElement | null = null;
  let tempUrl: string | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(rawBlob);
      sourceWidth = bitmap.width;
      sourceHeight = bitmap.height;
    } else if (typeof Image !== 'undefined' && typeof URL?.createObjectURL === 'function') {
      tempUrl = URL.createObjectURL(rawBlob);
      imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('No se pudo decodificar la imagen'));
        el.src = tempUrl!;
      });
      sourceWidth = imgEl.naturalWidth || imgEl.width;
      sourceHeight = imgEl.naturalHeight || imgEl.height;
    } else {
      throw new Error('Entorno sin decodificador de imagen');
    }

    if (sourceWidth <= 0 || sourceHeight <= 0) {
      throw new Error('Dimensiones de imagen inválidas');
    }

    const target = computeScaledTokenDimensions(sourceWidth, sourceHeight, maxDim);

    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(target.width, target.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No se pudo crear contexto 2D');
      ctx.drawImage((bitmap || imgEl) as CanvasImageSource, 0, 0, target.width, target.height);

      let outBlob: Blob | null = null;
      try {
        const webp = await canvas.convertToBlob({ type: 'image/webp', quality });
        if (webp && webp.size > 0 && webp.type === 'image/webp') {
          outBlob = webp;
        }
      } catch {
        // Fallback a JPEG
      }
      if (!outBlob) {
        outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
      }
      return {
        blob: outBlob,
        width: target.width,
        height: target.height,
        mimeType: outBlob.type || 'image/webp'
      };
    }

    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = target.width;
      canvas.height = target.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No se pudo crear contexto 2D');
      ctx.drawImage((bitmap || imgEl) as CanvasImageSource, 0, 0, target.width, target.height);

      const encodeCanvas = (mime: string): Promise<Blob | null> =>
        new Promise((resolve) => canvas.toBlob((b) => resolve(b), mime, quality));

      let outBlob = await encodeCanvas('image/webp');
      if (!outBlob || outBlob.size === 0 || outBlob.type !== 'image/webp') {
        outBlob = await encodeCanvas('image/jpeg');
      }
      if (!outBlob || outBlob.size === 0) {
        throw new Error('No se pudo codificar la imagen');
      }
      return {
        blob: outBlob,
        width: target.width,
        height: target.height,
        mimeType: outBlob.type || 'image/jpeg'
      };
    }

    throw new Error('Entorno sin canvas disponible');
  } finally {
    if (bitmap) {
      try {
        bitmap.close();
      } catch {
        // ignore
      }
    }
    if (tempUrl) {
      try {
        URL.revokeObjectURL(tempUrl);
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Construye el parche `{ assetId, scaleX?, scaleY? }` al recibir la imagen de una criatura
 * soltada desde el bestiario:
 * - Aplica la misma escala que al soltar un token desde la Biblioteca (`gridSize / max(width, height)`)
 *   para que el token ocupe exactamente 1 casilla.
 * - Si el máster ya ajustó manualmente la escala (distinta de 1) mientras cargaba la imagen,
 *   no la sobrescribe y solo asigna `assetId`.
 */
export function buildBestiaryTokenImagePatch(params: {
  currentEntity: Pick<Entity, 'scaleX' | 'scaleY'>;
  assetId: string;
  width?: number;
  height?: number;
  gridSize: number;
}): Partial<Entity> {
  const patch: Partial<Entity> = { assetId: params.assetId };
  const isDefaultScale =
    Math.abs((params.currentEntity.scaleX ?? 1) - 1) < 1e-6 &&
    Math.abs((params.currentEntity.scaleY ?? 1) - 1) < 1e-6;
  if (
    isDefaultScale &&
    typeof params.width === 'number' &&
    typeof params.height === 'number' &&
    params.width > 0 &&
    params.height > 0
  ) {
    const maxDim = Math.max(params.width, params.height);
    const safeGrid = Math.max(1, Number.isFinite(params.gridSize) ? params.gridSize : 70);
    const scale = safeGrid / maxDim;
    patch.scaleX = scale;
    patch.scaleY = scale;
  }
  return patch;
}

export interface EnsureBestiaryImageResult {
  assetId: string;
  reused: boolean;
  width?: number;
  height?: number;
}

export interface EnsureBestiaryImageOptions {
  fetchFn?: typeof fetch;
  processBlob?: (rawBlob: Blob) => Promise<ProcessedTokenImage>;
  enqueueCloudUpload?: (assetId: string) => void;
  supabaseUrl?: string;
  baseHref?: string;
}

const pendingByMonsterId = new Map<string, Promise<EnsureBestiaryImageResult | null>>();

/**
 * Busca en Dexie un asset local ya existente con la etiqueta `__bestiary:<monster.id>`.
 */
export async function findExistingBestiaryAsset(monsterId: string): Promise<AssetItem | null> {
  const tag = getBestiaryAssetTag(monsterId);
  const all = await db.assets.toArray();
  const found = all.find(
    (a) => a.type === 'image' && Boolean(a.blob) && Array.isArray(a.tags) && a.tags.includes(tag)
  );
  return found ?? null;
}

/**
 * Obtiene (o descarga, optimiza a ≤512 px WebP/JPEG y guarda en Dexie + cola `cloudSync`)
 * el asset de imagen correspondiente a `monster.img`.
 * - Reutiliza sin volver a descargar si ya existe un asset con `__bestiary:<monster.id>`.
 * - Deduplica descargas concurrentes para el mismo `monster.id`.
 * - Devuelve `null` (sin lanzar) si no hay `img` o falla la descarga/decodificación.
 */
export async function ensureBestiaryMonsterImageAsset(
  monster: Pick<DtpMonster, 'id' | 'name' | 'img'>,
  options?: EnsureBestiaryImageOptions
): Promise<EnsureBestiaryImageResult | null> {
  const resolvedUrl = resolveBestiaryImageUrl(monster.img, {
    supabaseUrl: options?.supabaseUrl,
    baseHref: options?.baseHref
  });
  if (!resolvedUrl) return null;

  const monsterKey = monster.id.trim();
  if (!monsterKey) return null;

  // 1. Reutilizar inmediatamente si ya existe en Dexie con tag __bestiary:<id>
  try {
    const existing = await findExistingBestiaryAsset(monsterKey);
    if (existing) {
      return {
        assetId: existing.id,
        reused: true,
        width: existing.width,
        height: existing.height
      };
    }
  } catch {
    // Continuar con descarga si falla la lectura puntual
  }

  // 2. Deduplicar peticiones en vuelo para el mismo monstruo
  const inFlight = pendingByMonsterId.get(monsterKey);
  if (inFlight) {
    return inFlight;
  }

  const task = (async (): Promise<EnsureBestiaryImageResult | null> => {
    try {
      const fetchImpl = options?.fetchFn ?? globalThis.fetch;
      if (typeof fetchImpl !== 'function') return null;

      const response = await fetchImpl(resolvedUrl, { mode: 'cors' });
      if (!response.ok) return null;

      const rawBlob = await response.blob();
      if (!rawBlob || rawBlob.size === 0) return null;
      if (
        rawBlob.type &&
        !rawBlob.type.startsWith('image/') &&
        rawBlob.type !== 'application/octet-stream'
      ) {
        return null;
      }

      const processor = options?.processBlob ?? ((b: Blob) => resizeImageBlobForToken(b));
      const processed = await processor(rawBlob);
      if (!processed?.blob || processed.blob.size === 0) return null;

      const bestiaryTag = getBestiaryAssetTag(monsterKey);
      const assetItem: AssetItem = {
        id: `asset_bestiary_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: monster.name.trim() || monsterKey,
        type: 'image',
        blob: processed.blob,
        mimeType: processed.mimeType || processed.blob.type || 'image/webp',
        width: Math.round(processed.width),
        height: Math.round(processed.height),
        createdAt: Date.now(),
        tags: [bestiaryTag]
      };

      const saved = await saveAssetWithDedupInfo(assetItem);

      if (saved.deduplicated) {
        // Asegurar que el asset existente reutilizado también lleve la etiqueta `__bestiary:<id>`
        // para que la próxima vez se encuentre directamente sin volver a descargar.
        let reusedWidth = assetItem.width;
        let reusedHeight = assetItem.height;
        try {
          const existing = await db.assets.get(saved.id);
          if (existing) {
            if (existing.width && existing.height) {
              reusedWidth = existing.width;
              reusedHeight = existing.height;
            }
            const currTags = Array.isArray(existing.tags) ? existing.tags : [];
            if (!currTags.includes(bestiaryTag)) {
              await db.assets.update(saved.id, { tags: [...currTags, bestiaryTag] });
            }
          }
        } catch {
          // ignore
        }
        return {
          assetId: saved.id,
          reused: true,
          width: reusedWidth,
          height: reusedHeight
        };
      }

      // Encolar subida normal a la nube (vtt-assets / library_assets)
      try {
        const enqueue =
          options?.enqueueCloudUpload ?? ((id: string) => cloudSync.enqueueUpload(id));
        enqueue(saved.id);
      } catch {
        // No bloquear si la nube no está disponible
      }

      return {
        assetId: saved.id,
        reused: false,
        width: assetItem.width,
        height: assetItem.height
      };
    } catch (err) {
      console.warn(`[bestiaryImageAsset] Error cargando imagen de ${monster.name}:`, err);
      return null;
    } finally {
      pendingByMonsterId.delete(monsterKey);
    }
  })();

  pendingByMonsterId.set(monsterKey, task);
  return task;
}
