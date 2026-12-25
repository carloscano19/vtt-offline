/**
 * mapEditorToLibraryBridge.ts — Puente "Jugar este mapa" del Editor de Mapas hacia la Biblioteca del VTT.
 * Pasa el `.dd2vtt` generado por el mismo camino exacto que la importación normal (`parseUVTT` + `saveAsset`
 * + `cloudSync.enqueueUpload`), detectando reexportaciones del mismo mapa (por `exportedLibraryAssetId`,
 * etiqueta `__editor_map_id:` o nombre) para ofrecer Reemplazar o Crear copia.
 */

import { db, getAllAssets, saveAssetWithDedupInfo } from '../../db/dexie';
import type { Entity, MapData, MapRoof } from '../../types/entity';
import type { AssetItem } from '../../types/game';
import { parseUVTT } from './uvttParser';
import {
  collectRoofAssetIdsForMap,
  persistParsedUvttRoofAssets
} from './roofAssets';
import { cloudSync } from '../sync/cloudSync';
import { extractContentHashFromTags } from '../storage/assetContentHash';
import { invalidateCachedTexture } from '../../pixi/utils/textureCache';
import { useGameStore } from '../../stores/useGameStore';

export const EDITOR_SOURCE_TAG_PREFIX = '__editor_map_id:';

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

export function extractEditorSourceMapId(tags?: readonly string[] | null): string | null {
  if (!Array.isArray(tags)) return null;
  const found = tags.find((t) => t.startsWith(EDITOR_SOURCE_TAG_PREFIX));
  if (!found) return null;
  const id = found.slice(EDITOR_SOURCE_TAG_PREFIX.length).trim();
  return id.length > 0 ? id : null;
}

/**
 * Deduplica tejados dentro de un `MapData` para garantizar que nunca existan entradas repetidas.
 */
function deduplicateRoofsList(roofs?: readonly MapRoof[]): MapRoof[] | undefined {
  if (!Array.isArray(roofs)) return undefined;
  const seenIds = new Set<string>();
  const out: MapRoof[] = [];
  for (const r of roofs) {
    if (!r || !r.id || seenIds.has(r.id)) continue;
    seenIds.add(r.id);
    out.push({
      ...r,
      contour: Array.isArray(r.contour)
        ? r.contour.map((pt: { x: number; y: number }) => ({ x: pt.x, y: pt.y }))
        : []
    });
  }
  return out;
}

/**
 * Al poner un mapa en el tablero, garantiza que:
 * 1. El mapa colocado lleva únicamente sus propios tejados (sin duplicados internos).
 * 2. Si en el tablero ya había otra copia del MISMO mapa (mismo `assetId`, mismo `__editor_map_id:` o
 *    mismo `contentHash` SHA-256), limpia los tejados de esa copia previa para que nunca se acumulen
 *    tejados de otras copias del mismo mapa.
 */
export function prepareBoardEntitiesForPlacedMap(params: {
  existingEntities: readonly Entity[];
  newMapEntity: Entity;
  placedAsset: AssetItem;
  allAssets?: readonly AssetItem[];
}): {
  cleanedExistingMapUpdates: Array<{ id: string; mapData: MapData }>;
  newMapEntity: Entity;
} {
  const { existingEntities, newMapEntity, placedAsset, allAssets } = params;

  const cleanNewRoofs = deduplicateRoofsList(newMapEntity.mapData?.roofs);
  const sanitizedNewMap: Entity = newMapEntity.mapData
    ? {
        ...newMapEntity,
        mapData: {
          ...newMapEntity.mapData,
          ...(cleanNewRoofs ? { roofs: cleanNewRoofs } : {})
        }
      }
    : newMapEntity;

  const assetsById = new Map<string, AssetItem>();
  if (allAssets) {
    for (const a of allAssets) {
      assetsById.set(a.id, a);
    }
  }
  assetsById.set(placedAsset.id, placedAsset);

  const placedEditorId = extractEditorSourceMapId(placedAsset.tags);
  const placedHash =
    placedAsset.contentHash || extractContentHashFromTags(placedAsset.tags) || null;

  const cleanedExistingMapUpdates: Array<{ id: string; mapData: MapData }> = [];

  for (const ent of existingEntities) {
    if (ent.type !== 'map' || !ent.mapData?.roofs || ent.mapData.roofs.length === 0) continue;

    let isSameMapCopy = Boolean(ent.assetId && ent.assetId === placedAsset.id);
    if (!isSameMapCopy && ent.assetId) {
      const otherAsset = assetsById.get(ent.assetId);
      if (otherAsset) {
        const otherEditorId = extractEditorSourceMapId(otherAsset.tags);
        if (placedEditorId && otherEditorId && placedEditorId === otherEditorId) {
          isSameMapCopy = true;
        }
        if (!isSameMapCopy && placedHash) {
          const otherHash =
            otherAsset.contentHash || extractContentHashFromTags(otherAsset.tags) || null;
          if (otherHash && otherHash === placedHash) {
            isSameMapCopy = true;
          }
        }
      }
    }

    if (isSameMapCopy) {
      cleanedExistingMapUpdates.push({
        id: ent.id,
        mapData: {
          ...ent.mapData,
          roofs: []
        }
      });
    }
  }

  return {
    cleanedExistingMapUpdates,
    newMapEntity: sanitizedNewMap
  };
}

export async function importEditorDd2vttToLibrary(params: {
  editorMapId: string;
  mapName: string;
  dd2vttJson: string;
  exportedLibraryAssetId?: string;
  mode?: ImportEditorMapMode;
}): Promise<ImportEditorMapToLibraryResult> {
  const mode = params.mode ?? 'check';
  const cleanName = (params.mapName || 'Mapa del editor').trim() || 'Mapa del editor';
  const sourceTag = `${EDITOR_SOURCE_TAG_PREFIX}${params.editorMapId}`;

  const existingAssets = await getAllAssets();
  const hasUsableBlob = (a: AssetItem | undefined): a is AssetItem =>
    Boolean(a && a.type === 'map' && a.blob && a.blob.size > 0);

  // Comprobar si exportedLibraryAssetId sigue existiendo realmente en la Biblioteca (local con blob válido)
  const linkedExisting = params.exportedLibraryAssetId
    ? existingAssets.find((a) => a.type === 'map' && a.id === params.exportedLibraryAssetId)
    : undefined;

  if (params.exportedLibraryAssetId && !hasUsableBlob(linkedExisting)) {
    // El asset fue borrado de la Biblioteca o quedó corrupto: limpiar referencia y tratar como mapa nuevo
    if (params.editorMapId) {
      try {
        const storedEditorMap = await db.editorMaps.get(params.editorMapId);
        if (storedEditorMap && storedEditorMap.exportedLibraryAssetId === params.exportedLibraryAssetId) {
          await db.editorMaps.update(params.editorMapId, {
            exportedLibraryAssetId: undefined
          });
        }
      } catch {
        // ignore
      }
    }
  }

  const existingMap =
    (hasUsableBlob(linkedExisting) ? linkedExisting : undefined) ||
    existingAssets.find((a) => hasUsableBlob(a) && a.tags?.includes(sourceTag)) ||
    existingAssets.find(
      (a) => hasUsableBlob(a) && a.name.trim().toLowerCase() === cleanName.toLowerCase()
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
  if (!parsed.imageBlob || parsed.imageBlob.size <= 0) {
    throw new Error('No se pudo generar la imagen del mapa para guardarla en la Biblioteca.');
  }

  const isReplace = mode === 'replace' && Boolean(existingMap);
  const finalId = isReplace
    ? existingMap!.id
    : `map_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

  let finalName = cleanName;
  if (mode === 'copy' && existingMap) {
    finalName = `${cleanName} (copia)`;
  }

  // Recoger assets de tejados anteriores del mapa reemplazado para borrar los que ya no se usen
  const oldRoofIds =
    isReplace && existingMap
      ? await collectRoofAssetIdsForMap(existingMap.id, existingMap)
      : [];

  const mapDataWithRoofAssets = await persistParsedUvttRoofAssets(finalId, finalName, parsed);
  const newRoofAssetIds = new Set(
    (mapDataWithRoofAssets.roofs || [])
      .map((r) => r.imageAssetId)
      .filter((id): id is string => Boolean(id))
  );

  // Borrar tejados anteriores del mapa reemplazado que ya no pertenezcan a la nueva versión ni a otros mapas
  if (isReplace && oldRoofIds.length > 0) {
    const otherMapsRoofIds = new Set<string>();
    for (const a of existingAssets) {
      if (a.type !== 'map' || a.id === finalId) continue;
      for (const r of a.mapData?.roofs || []) {
        if (r.imageAssetId) otherMapsRoofIds.add(r.imageAssetId);
      }
    }
    for (const oldRoofId of oldRoofIds) {
      if (!newRoofAssetIds.has(oldRoofId) && !otherMapsRoofIds.has(oldRoofId)) {
        await cloudSync.deleteAssetComplete(oldRoofId);
      }
    }
  }

  const prevTags = isReplace && Array.isArray(existingMap?.tags) ? existingMap!.tags : [];
  const tags = prevTags.includes(sourceTag) ? prevTags : [...prevTags, sourceTag];

  const asset: AssetItem = {
    id: finalId,
    name: finalName,
    type: 'map',
    mimeType: parsed.mimeType,
    blob: parsed.imageBlob,
    createdAt: isReplace ? existingMap!.createdAt : Date.now(),
    width: Math.max(1, Math.round(parsed.widthPx)),
    height: Math.max(1, Math.round(parsed.heightPx)),
    mapData: mapDataWithRoofAssets,
    tags
  };

  let wasDeduplicated = false;
  try {
    const saved = await saveAssetWithDedupInfo(asset, { skipDeduplication: isReplace });
    wasDeduplicated = saved.deduplicated;
    const persisted = await db.assets.get(asset.id);
    if (!persisted || !persisted.blob || persisted.blob.size <= 0) {
      throw new Error('El archivo de imagen del mapa no se guardó correctamente en local.');
    }
  } catch (err) {
    throw new Error(
      err instanceof Error
        ? `No se pudo guardar la imagen del mapa: ${err.message}`
        : 'No se pudo guardar la imagen del mapa en la Biblioteca.'
    );
  }
  invalidateCachedTexture(asset.id);
  if (isReplace || !wasDeduplicated) {
    cloudSync.enqueueUpload(asset.id);
  }

  // Guardar el ID de Biblioteca en el documento del editor (para reconocerlo siempre aunque se renombre)
  if (params.editorMapId) {
    try {
      const storedEditorMap = await db.editorMaps.get(params.editorMapId);
      if (storedEditorMap) {
        await db.editorMaps.update(params.editorMapId, {
          exportedLibraryAssetId: asset.id
        });
      }
    } catch {
      // ignore si no existe en editorMaps (p. ej. tests unitarios aislados)
    }
  }

  // Si estamos reemplazando un mapa que ya está colocado en el tablero abierto, actualizar su mapData y escala in-place
  // usando prepareBoardEntitiesForPlacedMap para deduplicar tejados y limpiar copias previas sin tocar tokens/luces/paredes.
  if (isReplace) {
    try {
      const store = useGameStore.getState();
      const currentGridSize = store.game.grid.size || 70;
      const newPpg = mapDataWithRoofAssets.pixelsPerGrid || currentGridSize;
      const nextScale = newPpg > 0 ? currentGridSize / newPpg : 1;
      const boardMaps = store.game.entities.filter(
        (e) => e.type === 'map' && e.assetId === asset.id
      );
      for (const boardMap of boardMaps) {
        const prevRoofsById = new Map(
          (boardMap.mapData?.roofs || []).map((r) => [r.id, r])
        );
        const mergedRoofs = mapDataWithRoofAssets.roofs?.map((r) => {
          const prev = prevRoofsById.get(r.id);
          if (!prev) return r;
          return {
            ...r,
            ...(prev.manualHidden !== undefined ? { manualHidden: prev.manualHidden } : {}),
            ...(prev.playerVisibility !== undefined
              ? { playerVisibility: prev.playerVisibility }
              : {})
          };
        });
        const candidateMapEntity: Entity = {
          ...boardMap,
          name: finalName,
          scaleX: nextScale,
          scaleY: nextScale,
          mapData: {
            ...mapDataWithRoofAssets,
            ...(mergedRoofs ? { roofs: mergedRoofs } : {}),
            portals: []
          }
        };
        const prepared = prepareBoardEntitiesForPlacedMap({
          existingEntities: store.game.entities.filter((e) => e.id !== boardMap.id),
          newMapEntity: candidateMapEntity,
          placedAsset: asset,
          allAssets: existingAssets
        });
        for (const cleaned of prepared.cleanedExistingMapUpdates) {
          store.updateEntity(cleaned.id, { mapData: cleaned.mapData });
        }
        store.updateEntity(boardMap.id, {
          name: prepared.newMapEntity.name,
          scaleX: prepared.newMapEntity.scaleX,
          scaleY: prepared.newMapEntity.scaleY,
          mapData: prepared.newMapEntity.mapData
        });
      }
    } catch {
      // ignore
    }
  }

  return {
    status: 'ok',
    assetId: asset.id,
    name: asset.name,
    replaced: isReplace
  };
}
