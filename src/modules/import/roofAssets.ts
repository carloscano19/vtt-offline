/**
 * roofAssets.ts — Gestión de assets propios para tejados ocultables (`.dd2vtt` extensión `roofs`):
 * - Convierte cada `roofs[].image` en un `AssetItem` propio (`saveAsset` + `cloudSync.enqueueUpload`)
 *   con etiquetas `map-roof` y `roof-of:<mapAssetId>`, guardando en `mapData.roofs[]` únicamente
 *   `imageAssetId` (nunca base64 en el estado de la partida).
 * - Migra mapas ya importados o partidas guardadas con `roofs[].image` legado en base64 a assets.
 * - Localiza todos los assets de tejado vinculados a un mapa para borrado en cascada.
 */

import { getAllAssets, saveAssetWithDedupInfo } from '../../db/dexie';
import type { MapData, MapRoof } from '../../types/entity';
import type { AssetItem, GameState } from '../../types/game';
import { cloudSync } from '../sync/cloudSync';
import { base64ToBlob, type ParsedUVTTResult } from './uvttParser';

export const ROOF_ASSET_TAG = 'map-roof';
export const ROOF_PARENT_MAP_TAG_PREFIX = 'roof-of:';

export function isRoofAssetTags(tags?: readonly string[] | null): boolean {
  if (!Array.isArray(tags)) return false;
  return (
    tags.includes(ROOF_ASSET_TAG) ||
    tags.some((t) => t.startsWith(ROOF_PARENT_MAP_TAG_PREFIX))
  );
}

export function getRoofParentMapAssetId(tags?: readonly string[] | null): string | null {
  if (!Array.isArray(tags)) return null;
  const found = tags.find((t) => t.startsWith(ROOF_PARENT_MAP_TAG_PREFIX));
  if (!found) return null;
  const id = found.slice(ROOF_PARENT_MAP_TAG_PREFIX.length).trim();
  return id.length > 0 ? id : null;
}

export function makeRoofAssetTags(mapAssetId?: string | null): string[] {
  const tags = [ROOF_ASSET_TAG];
  if (mapAssetId && mapAssetId.trim()) {
    tags.push(`${ROOF_PARENT_MAP_TAG_PREFIX}${mapAssetId.trim()}`);
  }
  return tags;
}

/**
 * Guarda los blobs de tejados devueltos por `parseUVTT` como assets propios en Dexie + cola de nube,
 * y devuelve `mapData` con `roofs[].imageAssetId` (sin ningún base64).
 */
export async function persistParsedUvttRoofAssets(
  mapAssetId: string,
  mapName: string,
  parsed: ParsedUVTTResult
): Promise<MapData> {
  const roofs = parsed.mapData.roofs;
  const blobs = parsed.roofImageBlobs;
  if (!roofs || roofs.length === 0 || !blobs || blobs.length === 0) {
    return parsed.mapData;
  }

  const blobByRoofId = new Map(blobs.map((b) => [b.roofId, b]));
  const updatedRoofs: MapRoof[] = [];

  for (let i = 0; i < roofs.length; i++) {
    const roof = roofs[i];
    const entry = blobByRoofId.get(roof.id);
    if (!entry) {
      const { image: _legacy, ...cleanRoof } = roof;
      updatedRoofs.push(cleanRoof);
      continue;
    }

    const roofAssetId = `roof_${Date.now()}_${i}_${Math.random().toString(36).substring(2, 6)}`;
    const roofAsset: AssetItem = {
      id: roofAssetId,
      name: `${mapName} — ${entry.name || `Tejado ${i + 1}`}`,
      type: 'image',
      mimeType: entry.mimeType || 'image/png',
      blob: entry.blob,
      createdAt: Date.now(),
      tags: makeRoofAssetTags(mapAssetId)
    };

    const savedRoof = await saveAssetWithDedupInfo(roofAsset);
    if (!savedRoof.deduplicated) {
      cloudSync.enqueueUpload(savedRoof.id);
    }

    const { image: _legacy, ...cleanRoof } = roof;
    updatedRoofs.push({
      ...cleanRoof,
      imageAssetId: savedRoof.id
    });
  }

  return {
    ...parsed.mapData,
    roofs: updatedRoofs
  };
}

/**
 * Migra un `MapData` que todavía contenga `roofs[].image` en base64 a assets propios (`imageAssetId`),
 * eliminando por completo el base64 del objeto devuelto.
 */
export async function migrateLegacyBase64RoofsInMapData(
  mapAssetId: string | undefined,
  mapName: string,
  mapData: MapData | undefined
): Promise<{ mapData: MapData | undefined; migrated: boolean }> {
  if (!mapData?.roofs || mapData.roofs.length === 0) {
    return { mapData, migrated: false };
  }

  const needsMigration = mapData.roofs.some(
    (r) => typeof r.image === 'string' && r.image.length > 0
  );
  if (!needsMigration) {
    return { mapData, migrated: false };
  }

  const nextRoofs: MapRoof[] = [];
  for (let i = 0; i < mapData.roofs.length; i++) {
    const roof = mapData.roofs[i];
    if (typeof roof.image === 'string' && roof.image.length > 0) {
      let imageAssetId = roof.imageAssetId;
      if (!imageAssetId) {
        const { blob, mimeType } = base64ToBlob(roof.image, 'image/png');
        imageAssetId = `roof_${Date.now()}_${i}_${Math.random().toString(36).substring(2, 6)}`;
        const roofAsset: AssetItem = {
          id: imageAssetId,
          name: `${mapName || 'Mapa'} — ${roof.name || `Tejado ${i + 1}`}`,
          type: 'image',
          mimeType,
          blob,
          createdAt: Date.now(),
          tags: makeRoofAssetTags(mapAssetId)
        };
        const savedRoof = await saveAssetWithDedupInfo(roofAsset);
        imageAssetId = savedRoof.id;
        if (!savedRoof.deduplicated) {
          cloudSync.enqueueUpload(savedRoof.id);
        }
      }
      const { image: _stripped, ...rest } = roof;
      nextRoofs.push({
        ...rest,
        imageAssetId
      });
    } else {
      nextRoofs.push(roof);
    }
  }

  return {
    mapData: {
      ...mapData,
      roofs: nextRoofs
    },
    migrated: true
  };
}

/**
 * Migra todos los mapas de una partida (`GameState`) que tengan `roofs[].image` legado en base64.
 */
export async function migrateLegacyBase64RoofsInGameState(
  game: GameState
): Promise<{ game: GameState; migrated: boolean }> {
  if (!Array.isArray(game.entities) || game.entities.length === 0) {
    return { game, migrated: false };
  }

  let anyMigrated = false;
  const nextEntities = [...game.entities];

  for (let i = 0; i < nextEntities.length; i++) {
    const ent = nextEntities[i];
    if (ent.type !== 'map' || !ent.mapData?.roofs?.length) continue;
    const res = await migrateLegacyBase64RoofsInMapData(
      ent.assetId,
      ent.name || 'Mapa',
      ent.mapData
    );
    if (res.migrated && res.mapData) {
      nextEntities[i] = { ...ent, mapData: res.mapData };
      anyMigrated = true;
    }
  }

  if (!anyMigrated) return { game, migrated: false };
  return {
    game: {
      ...game,
      entities: nextEntities
    },
    migrated: true
  };
}

/**
 * Devuelve los `assetId` de todos los tejados vinculados a un mapa (por `mapData.roofs` y por etiqueta `roof-of:<mapId>`).
 */
export async function collectRoofAssetIdsForMap(
  mapAssetId: string,
  mapAsset?: Pick<AssetItem, 'mapData'> | null
): Promise<string[]> {
  const ids = new Set<string>();

  if (Array.isArray(mapAsset?.mapData?.roofs)) {
    for (const r of mapAsset.mapData.roofs) {
      if (r.imageAssetId) ids.add(r.imageAssetId);
    }
  }

  try {
    const tagToMatch = `${ROOF_PARENT_MAP_TAG_PREFIX}${mapAssetId}`;
    const all = await getAllAssets();
    for (const item of all) {
      if (item.tags?.includes(tagToMatch)) {
        ids.add(item.id);
      }
    }
  } catch {
    // ignore DB scan error
  }

  ids.delete(mapAssetId);
  return Array.from(ids);
}
