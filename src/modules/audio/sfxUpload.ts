import { saveAsset, updateAssetTags } from '../../db/dexie';
import type { AssetItem } from '../../types/game';
import { cloudSync } from '../sync/cloudSync';
import {
  SfxCategoryId,
  buildCustomSfxTags,
  validateCustomSfxFile
} from './sfxCatalog';

export interface CustomSfxUploadResult {
  ok: boolean;
  asset?: AssetItem;
  error?: string;
}

/**
 * Valida y guarda un efecto de sonido propio en la Biblioteca (Dexie + cola de sincronización nube).
 * Aplica estrictamente el límite de 2 MB y asigna las etiquetas `sfx` y `sfx-cat:<categoría>`.
 */
export async function uploadCustomSfxAsset(
  file: Blob & { name?: string },
  category: SfxCategoryId,
  explicitName?: string
): Promise<CustomSfxUploadResult> {
  const rawName = (explicitName || file.name || 'sonido.mp3').trim();
  const validation = validateCustomSfxFile({
    name: rawName,
    size: file.size,
    type: file.type
  });
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  const lower = rawName.toLowerCase();
  const mimeType =
    file.type ||
    (lower.endsWith('.ogg')
      ? 'audio/ogg'
      : lower.endsWith('.wav')
      ? 'audio/wav'
      : lower.endsWith('.m4a')
      ? 'audio/mp4'
      : 'audio/mpeg');

  const asset: AssetItem = {
    id: `sfx_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    name: rawName.replace(/\.[^/.]+$/, '') || 'Sonido',
    type: 'audio',
    mimeType,
    blob: file,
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

  return { ok: true, asset };
}

/**
 * Actualiza la categoría de un efecto de sonido propio y vuelve a sincronizar sus metadatos en la nube.
 */
export async function setCustomSfxAssetCategory(
  assetId: string,
  category: SfxCategoryId
): Promise<void> {
  const tags = buildCustomSfxTags(category);
  await updateAssetTags(assetId, tags);
  if (cloudSync.isCloudEligible('audio')) {
    cloudSync.enqueueUpload(assetId);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('vtt:sfx-library-changed'));
  }
}
