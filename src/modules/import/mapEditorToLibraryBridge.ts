/**
 * mapEditorToLibraryBridge.ts — Puente "Jugar este mapa" del Editor de Mapas hacia la Biblioteca del VTT.
 * Pasa el `.dd2vtt` generado por el mismo camino exacto que la importación normal (`parseUVTT` + `saveAsset`
 * + `cloudSync.enqueueUpload`), detectando reexportaciones del mismo mapa para ofrecer Reemplazar o Crear copia.
 */

import { getAllAssets, saveAsset } from '../../db/dexie';
import type { AssetItem } from '../../types/game';
import { parseUVTT } from './uvttParser';
import {
  collectRoofAssetIdsForMap,
  persistParsedUvttRoofAssets
} from './roofAssets';
import { cloudSync } from '../sync/cloudSync';

const EDITOR_SOURCE_TAG_PREFIX = '__editor_map_id:';

export type ImportEditorMapMode = 'check' | 'replace' | 'copy';

export type ImportEditorMapToLibraryResult =
  | {
      status: 'conflict';
      existingAssetId: string;
      existingName: string;
    }
  | {
      status: 'ok';
      assetId: string;
      name: string;
      replaced: boolean;
    };

export async function importEditorDd2vttToLibrary(params: {
  editorMapId: string;
  mapName: string;
  dd2vttJson: string;
  mode?: ImportEditorMapMode;
}): Promise<ImportEditorMapToLibraryResult> {
  const mode = params.mode ?? 'check';
  const cleanName = (params.mapName || 'Mapa del editor').trim() || 'Mapa del editor';
  const sourceTag = `${EDITOR_SOURCE_TAG_PREFIX}${params.editorMapId}`;

  const existingAssets = await getAllAssets();
  const existingMap = existingAssets.find(
    (a) =>
      a.type === 'map' &&
      (a.tags?.includes(sourceTag) ||
        a.name.trim().toLowerCase() === cleanName.toLowerCase())
  );

  if (mode === 'check' && existingMap) {
    return {
      status: 'conflict',
      existingAssetId: existingMap.id,
      existingName: existingMap.name
    };
  }

  // Mismo camino exacto que LibraryTab.tsx: parseUVTT -> extraer tejados a assets -> saveAsset -> cloudSync.enqueueUpload
  const parsed = parseUVTT(params.dd2vttJson);

  const isReplace = mode === 'replace' && Boolean(existingMap);
  const finalId = isReplace
    ? existingMap!.id
    : `map_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

  let finalName = cleanName;
  if (mode === 'copy' && existingMap) {
    finalName = `${cleanName} (copia)`;
  }

  // Si estamos reemplazando un mapa previo, borrar primero sus assets antiguos de tejados para no dejar huérfanos
  if (isReplace && existingMap) {
    const oldRoofIds = await collectRoofAssetIdsForMap(existingMap.id, existingMap);
    for (const oldRoofId of oldRoofIds) {
      await cloudSync.deleteAssetComplete(oldRoofId);
    }
  }

  const mapDataWithRoofAssets = await persistParsedUvttRoofAssets(finalId, finalName, parsed);

  const prevTags = isReplace && Array.isArray(existingMap?.tags) ? existingMap!.tags : [];
  const tags = prevTags.includes(sourceTag) ? prevTags : [...prevTags, sourceTag];

  const asset: AssetItem = {
    id: finalId,
    name: finalName,
    type: 'map',
    mimeType: parsed.mimeType,
    blob: parsed.imageBlob,
    createdAt: isReplace ? existingMap!.createdAt : Date.now(),
    width: parsed.widthPx,
    height: parsed.heightPx,
    mapData: mapDataWithRoofAssets,
    tags
  };

  await saveAsset(asset);
  cloudSync.enqueueUpload(asset.id);

  return {
    status: 'ok',
    assetId: asset.id,
    name: asset.name,
    replaced: isReplace
  };
}
