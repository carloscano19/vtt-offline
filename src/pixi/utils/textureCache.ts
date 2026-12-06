import { CanvasSource, Texture } from 'pixi.js';
import { getAsset } from '../../db/dexie';
import { videoManager } from '../../modules/media/videoManager';
import { decodeGifBlob, AnimatedGifData, getFrameTextureForTime } from '../../modules/media/gifDecoder';
import { EntityChromaKey } from '../../types/entity';
import { applyChromaKeyToImageData } from '../../modules/filters/chromaKey';

const cache = new Map<string, Texture>();
const objectUrlMap = new Map<string, string>();
const gifDataMap = new Map<string, AnimatedGifData>();
const assetAnimatedMediaMap = new Map<string, boolean>();

let deviceMaxTextureSize = 4096;

export interface DownscaledTexturePlan {
  needsDownscale: boolean;
  targetWidth: number;
  targetHeight: number;
  /** resolution = targetWidth / origWidth para que texture.width === origWidth en mundo */
  resolution: number;
}

/**
 * Lee el tamaño máximo de textura (MAX_TEXTURE_SIZE) soportado por el dispositivo/GPU
 * directamente del renderer de PixiJS (WebGL o WebGPU), con fallback seguro a 4096.
 */
export function detectMaxTextureSize(renderer?: any): number {
  const fallback = 4096;
  if (!renderer) return fallback;
  try {
    // WebGL / WebGL2
    const gl = renderer.gl || renderer.context?.gl;
    if (gl && typeof gl.getParameter === 'function' && typeof gl.MAX_TEXTURE_SIZE === 'number') {
      const val = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
      if (Number.isFinite(val) && val >= 512) {
        return Math.floor(val);
      }
    }
    // WebGPU
    const gpuLimit = renderer.gpu?.device?.limits?.maxTextureDimension2D;
    if (typeof gpuLimit === 'number' && Number.isFinite(gpuLimit) && gpuLimit >= 512) {
      return Math.floor(gpuLimit);
    }
  } catch {
    // fallback
  }
  return fallback;
}

export function setMaxTextureSize(limit: number): void {
  if (Number.isFinite(limit) && limit >= 512) {
    deviceMaxTextureSize = Math.floor(limit);
  }
}

export function getMaxTextureSize(): number {
  return deviceMaxTextureSize;
}

/**
 * Calcula dimensiones reducidas proporcionales si la imagen supera `maxTextureSize`
 * y la `resolution` de PixiJS necesaria para conservar exactamente la escala en el mundo
 * (sin desplazar paredes, luces, tokens ni cuadrícula).
 */
export function computeDownscaledTextureDimensions(
  origWidth: number,
  origHeight: number,
  maxTextureSize: number = deviceMaxTextureSize
): DownscaledTexturePlan {
  const safeMax = Math.max(512, Math.floor(maxTextureSize || 4096));
  if (origWidth <= 0 || origHeight <= 0 || (origWidth <= safeMax && origHeight <= safeMax)) {
    return {
      needsDownscale: false,
      targetWidth: origWidth,
      targetHeight: origHeight,
      resolution: 1
    };
  }
  const scale = Math.min(safeMax / origWidth, safeMax / origHeight);
  const targetWidth = Math.max(1, Math.min(safeMax, Math.floor(origWidth * scale)));
  const targetHeight = Math.max(1, Math.min(safeMax, Math.floor(origHeight * scale)));
  // Usar el eje dominante para minimizar cualquier redondeo subpíxel en pixelSize / resolution
  const resolution = origWidth >= origHeight ? targetWidth / origWidth : targetHeight / origHeight;
  return {
    needsDownscale: true,
    targetWidth,
    targetHeight,
    resolution
  };
}

/**
 * Crea una Texture PixiJS desde una imagen HTMLImageElement (o fuente equivalente) reduciéndola al vuelo
 * si supera `maxTextureSize` del dispositivo, preservando exactamente las dimensiones lógicas en mundo.
 */
export function createTextureFromImageElement(
  img: { naturalWidth?: number; naturalHeight?: number; width: number; height: number },
  chromaKey?: EntityChromaKey,
  maxTextureSize: number = deviceMaxTextureSize
): Texture {
  const origW = img.naturalWidth || img.width;
  const origH = img.naturalHeight || img.height;
  const plan = computeDownscaledTextureDimensions(origW, origH, maxTextureSize);
  const needsCanvas = plan.needsDownscale || Boolean(chromaKey && chromaKey.enabled);

  if (needsCanvas && typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = plan.targetWidth;
    canvas.height = plan.targetHeight;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      try {
        ctx.imageSmoothingQuality = 'high';
      } catch {}
      ctx.drawImage(img as any, 0, 0, plan.targetWidth, plan.targetHeight);
      if (chromaKey && chromaKey.enabled) {
        const imgData = ctx.getImageData(0, 0, plan.targetWidth, plan.targetHeight);
        applyChromaKeyToImageData(imgData, chromaKey.color, chromaKey.tolerance);
        ctx.putImageData(imgData, 0, 0);
      }
      const source = new CanvasSource({
        resource: canvas,
        resolution: plan.resolution
      });
      return new Texture({ source });
    }
  }

  return Texture.from(img as any);
}

/**
 * Devuelve true solo si el asset ya cargado es un vídeo HTML5 (MP4/WebM) o un GIF animado (>1 frame)
 * que se está reproduciendo activamente. Imágenes estáticas (PNG/JPG/WebP/GIF de 1 frame) devuelven false.
 */
export function isAssetPlayingVideo(assetId?: string | null): boolean {
  if (!assetId) return false;
  return assetAnimatedMediaMap.get(assetId) === true;
}

function getTextureCacheKey(assetId: string, chromaKey?: EntityChromaKey): string {
  if (chromaKey && chromaKey.enabled) {
    return `${assetId}_ck_${chromaKey.color}_${chromaKey.tolerance}`;
  }
  return assetId;
}

export async function getGifDataForAsset(
  assetId: string,
  chromaKey?: EntityChromaKey
): Promise<AnimatedGifData | null> {
  const cacheKey = getTextureCacheKey(assetId, chromaKey);
  if (gifDataMap.has(cacheKey)) {
    return gifDataMap.get(cacheKey)!;
  }
  const asset = await getAsset(assetId);
  if (!asset || !asset.blob) return null;
  const isGif = asset.type === 'gif' || asset.mimeType === 'image/gif';
  if (!isGif) return null;
  const data = await decodeGifBlob(assetId, asset.blob, chromaKey);
  if (data) {
    assetAnimatedMediaMap.set(assetId, data.textures.length > 1);
    gifDataMap.set(cacheKey, data);
  }
  return data;
}

export function getCachedTexture(
  assetId: string,
  chromaKey?: EntityChromaKey
): Texture | null {
  if (!assetId) return null;
  const cacheKey = getTextureCacheKey(assetId, chromaKey);
  return cache.get(cacheKey) || null;
}

export interface CachedTextureMetrics {
  pixelWidth: number;
  pixelHeight: number;
  logicalWidth: number;
  logicalHeight: number;
  estimatedBytes: number;
  isAnimatedGif: boolean;
  gifFps: number;
}

/**
 * Devuelve dimensiones y memoria GPU estimada (ancho × alto × 4 bytes) de un asset cacheado
 * y los FPS medios si es un GIF animado.
 */
export function getCachedTextureMetrics(
  assetId?: string | null,
  chromaKey?: EntityChromaKey
): CachedTextureMetrics | null {
  if (!assetId) return null;
  const cacheKey = getTextureCacheKey(assetId, chromaKey);
  const tex = cache.get(cacheKey) || cache.get(assetId);
  const gifData = gifDataMap.get(cacheKey) || gifDataMap.get(assetId);
  if (!tex && !gifData) return null;

  const pixelWidth = Math.round(tex?.source?.pixelWidth || tex?.width || 0);
  const pixelHeight = Math.round(tex?.source?.pixelHeight || tex?.height || 0);
  const logicalWidth = Math.round(tex?.width || pixelWidth);
  const logicalHeight = Math.round(tex?.height || pixelHeight);
  const frameCount = gifData && gifData.textures.length > 1 ? gifData.textures.length : 1;
  const estimatedBytes = pixelWidth * pixelHeight * 4 * frameCount;

  let gifFps = 0;
  if (gifData && gifData.textures.length > 1 && gifData.totalDurationMs > 0) {
    gifFps = Math.max(1, Math.round((gifData.textures.length * 1000) / gifData.totalDurationMs));
  }

  return {
    pixelWidth,
    pixelHeight,
    logicalWidth,
    logicalHeight,
    estimatedBytes,
    isAnimatedGif: frameCount > 1,
    gifFps
  };
}

/**
 * Carga una textura PixiJS a partir de un assetId almacenado en Dexie.
 * Soporta imágenes normales (PNG/JPG con Chroma Key procesado en canvas), GIFs animados y vídeos HTML5.
 * Cachea por assetId + color + tolerancia.
 */
export async function getTextureForAsset(
  assetId: string,
  chromaKey?: EntityChromaKey
): Promise<Texture | null> {
  if (!assetId) return null;

  const cacheKey = getTextureCacheKey(assetId, chromaKey);
  if (cache.has(cacheKey)) {
    return cache.get(cacheKey)!;
  }

  const asset = await getAsset(assetId);
  if (!asset || !asset.blob) {
    console.error(`[textureCache] No se encontró el asset en Dexie: ID "${assetId}"`);
    return null;
  }

  // 1. Soporte de Vídeo (MP4, WebM)
  if (asset.type === 'video' || asset.mimeType.startsWith('video/')) {
    const videoResult = await videoManager.getVideoTexture(assetId, chromaKey);
    if (videoResult) {
      assetAnimatedMediaMap.set(assetId, true);
      cache.set(cacheKey, videoResult.texture);
      return videoResult.texture;
    }
    assetAnimatedMediaMap.set(assetId, false);
  }

  // 2. Soporte de GIF animado con decodificador
  if (asset.type === 'gif' || asset.mimeType === 'image/gif') {
    const gifData = await decodeGifBlob(assetId, asset.blob, chromaKey);
    if (gifData && gifData.textures.length > 0) {
      assetAnimatedMediaMap.set(assetId, gifData.textures.length > 1);
      gifDataMap.set(cacheKey, gifData);
      cache.set(cacheKey, gifData.textures[0]);
      return gifData.textures[0];
    }
    assetAnimatedMediaMap.set(assetId, false);
  }

  assetAnimatedMediaMap.set(assetId, false);

  let objectUrl = objectUrlMap.get(assetId);
  if (!objectUrl) {
    objectUrl = URL.createObjectURL(asset.blob);
    objectUrlMap.set(assetId, objectUrl);
  }

  try {
    const img = new Image();
    img.src = objectUrl;

    // img.decode() decodifica de forma asíncrona la imagen en GPU/memoria
    if (typeof img.decode === 'function') {
      await img.decode();
    } else {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = (e) => reject(e);
      });
    }

    // 3. Crear textura reduciendo automáticamente si supera MAX_TEXTURE_SIZE del dispositivo
    //    (manteniendo la escala exacta en el mundo mediante resolution) y aplicando Chroma Key si aplica.
    const texture = createTextureFromImageElement(img, chromaKey, deviceMaxTextureSize);
    cache.set(cacheKey, texture);
    return texture;
  } catch (err) {
    console.error(
      `[textureCache] Error crítico al cargar textura para asset: ID="${asset.id}", Nombre="${asset.name}", Tipo="${asset.type}", MIME="${asset.mimeType}":`,
      err
    );
    return null;
  }
}

/**
 * Registra o reemplaza directamente una textura en caché para un assetId
 */
export function setCachedTexture(assetId: string, texture: Texture) {
  cache.set(assetId, texture);
}

const textureInvalidatedListeners = new Set<(assetId: string) => void>();

export function onTextureInvalidated(listener: (assetId: string) => void): () => void {
  textureInvalidatedListeners.add(listener);
  return () => {
    textureInvalidatedListeners.delete(listener);
  };
}

/**
 * Invalida texturas en caché, URLs de objeto y decodificaciones cuando un asset
 * se descarga de la nube o se actualiza.
 */
export function invalidateCachedTexture(assetId: string) {
  for (const key of Array.from(cache.keys())) {
    if (key === assetId || key.startsWith(`${assetId}_ck_`)) {
      const tex = cache.get(key);
      if (tex && tex !== Texture.EMPTY) {
        try {
          tex.destroy(true);
        } catch {}
      }
      cache.delete(key);
    }
  }

  if (objectUrlMap.has(assetId)) {
    const url = objectUrlMap.get(assetId)!;
    try {
      URL.revokeObjectURL(url);
    } catch {}
    objectUrlMap.delete(assetId);
  }

  for (const key of Array.from(gifDataMap.keys())) {
    if (key === assetId || key.startsWith(`${assetId}_ck_`)) {
      gifDataMap.delete(key);
    }
  }

  assetAnimatedMediaMap.delete(assetId);
  videoManager.invalidateAsset(assetId);

  for (const listener of textureInvalidatedListeners) {
    try {
      listener(assetId);
    } catch (e) {
      console.warn('[textureCache] Error en listener de invalidación:', e);
    }
  }
}

/**
 * Limpia los ObjectURLs y la memoria de texturas cuando sea necesario
 */
export function clearTextureCache() {
  for (const url of objectUrlMap.values()) {
    URL.revokeObjectURL(url);
  }
  objectUrlMap.clear();
  cache.clear();
  gifDataMap.clear();
  assetAnimatedMediaMap.clear();
}
