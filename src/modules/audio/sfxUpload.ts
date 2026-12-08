import { getAsset, saveAsset, updateAssetTags } from '../../db/dexie';
import type { AssetItem } from '../../types/game';
import { cloudSync } from '../sync/cloudSync';
import {
  SFX_ASSET_TAG,
  SFX_CATEGORY_TAG_PREFIX,
  SFX_CUSTOM_MAX_BYTES,
  SfxCategoryId,
  buildCustomSfxTags,
  isSupportedCustomSfxFile,
  validateCustomSfxFile
} from './sfxCatalog';
import {
  CustomSfxProcessOptions,
  ProcessedSfxResult,
  processCustomSfxBlob
} from './sfxProcessor';

export interface CustomSfxUploadResult {
  ok: boolean;
  asset?: AssetItem;
  error?: string;
  processed?: ProcessedSfxResult;
}

export interface UploadCustomSfxOptions {
  /** Si se pasa, procesa (recorte silencio / normalización / recorte duración / compresión MP3) antes de guardar. */
  processOptions?: CustomSfxProcessOptions;
  /** Si el blob ya viene procesado desde la vista previa, omite reprocesar. */
  alreadyProcessed?: boolean;
}

/**
 * Valida, comprime automáticamente si supera 2 MB (o si se solicitan ajustes de audio)
 * y guarda un efecto de sonido propio en la Biblioteca (Dexie + cola de sincronización nube).
 */
export async function uploadCustomSfxAsset(
  file: Blob & { name?: string },
  category: SfxCategoryId,
  explicitName?: string,
  options?: UploadCustomSfxOptions
): Promise<CustomSfxUploadResult> {
  const rawName = (explicitName || file.name || 'sonido.mp3').trim();

  if (!isSupportedCustomSfxFile({ name: rawName, type: file.type })) {
    return {
      ok: false,
      error: `Formato no compatible (${rawName}). Usa archivos .mp3, .ogg, .wav, .flac o .m4a.`
    };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      ok: false,
      error: `El archivo "${rawName}" está vacío.`
    };
  }

  let finalBlob: Blob = file;
  let finalName = rawName;
  let processed: ProcessedSfxResult | undefined;

  const lowerRaw = rawName.toLowerCase();
  const isLossless =
    lowerRaw.endsWith('.wav') ||
    lowerRaw.endsWith('.flac') ||
    file.type.toLowerCase().includes('wav') ||
    file.type.toLowerCase().includes('flac');

  const shouldProcess =
    !options?.alreadyProcessed &&
    (Boolean(options?.processOptions) || file.size > SFX_CUSTOM_MAX_BYTES || isLossless);

  if (shouldProcess) {
    try {
      const blobWithName = Object.assign(file, { name: rawName });
      processed = await processCustomSfxBlob(blobWithName, {
        trimSilence: options?.processOptions?.trimSilence ?? true,
        normalizeVolume: options?.processOptions?.normalizeVolume ?? true,
        startSec: options?.processOptions?.startSec ?? 0,
        endSec: options?.processOptions?.endSec ?? null,
        maxDurationSec: options?.processOptions?.maxDurationSec ?? null,
        forceCompress: true,
        maxBytes: SFX_CUSTOM_MAX_BYTES
      });
      finalBlob = processed.blob;
      finalName = processed.fileName;
    } catch {
      // Si no se puede decodificar (p. ej. archivo corrupto > 2 MB), dejar que la validación estricta de 2 MB lo rechace
      if (file.size > SFX_CUSTOM_MAX_BYTES) {
        const mb = (file.size / (1024 * 1024)).toFixed(2);
        return {
          ok: false,
          error: `"${rawName}" ocupa ${mb} MB y no se pudo comprimir por debajo de 2 MB.`
        };
      }
    }
  }

  const validation = validateCustomSfxFile({
    name: finalName,
    size: finalBlob.size,
    type: finalBlob.type
  });
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  const lower = finalName.toLowerCase();
  const mimeType =
    finalBlob.type ||
    (lower.endsWith('.ogg')
      ? 'audio/ogg'
      : lower.endsWith('.wav')
      ? 'audio/wav'
      : lower.endsWith('.flac')
      ? 'audio/flac'
      : lower.endsWith('.m4a')
      ? 'audio/mp4'
      : 'audio/mpeg');

  const asset: AssetItem = {
    id: `sfx_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    name: finalName.replace(/\.[^/.]+$/, '') || 'Sonido',
    type: 'audio',
    mimeType,
    blob: finalBlob,
    tags: buildCustomSfxTags(category),
    createdAt: Date.now()
  };

  await saveAsset(asset);
  if (cloudSync.isCloudEligible('audio')) {
    cloudSync.enqueueUpload(asset.id);
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('vtt:sfx-library-changed'));
  }

  return { ok: true, asset, processed };
}

/**
 * Actualiza la categoría de un efecto de sonido propio y vuelve a sincronizar sus metadatos en la nube.
 */
export async function setCustomSfxAssetCategory(
  assetId: string,
  category: SfxCategoryId
): Promise<void> {
  const existing = await getAsset(assetId);
  const preserved = (existing?.tags || []).filter(
    (t) => t !== SFX_ASSET_TAG && !t.startsWith(SFX_CATEGORY_TAG_PREFIX)
  );
  const tags = [...preserved, ...buildCustomSfxTags(category)];
  await updateAssetTags(assetId, tags);
  if (cloudSync.isCloudEligible('audio')) {
    cloudSync.enqueueUpload(assetId);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('vtt:sfx-library-changed'));
  }
}
