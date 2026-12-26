import Dexie, { type Table } from 'dexie';
import { tokenFootprintRegistry } from '../pixi/utils/tokenFootprintRegistry';
import { AssetItem, GameState } from '../types/game';
import { isInternalMetadataTag } from '../modules/sync/assetProtection';
import {
  areAssetDimensionsEquivalentForDedup,
  areMapGeometriesEquivalentForDedup,
  computeBlobSha256,
  computeMapDataDedupHash,
  extractContentHashFromTags,
  withMapGeometryTag
} from '../modules/storage/assetContentHash';
import type { EditorAssetToolType, EditorMapRecord } from '../types/mapEditor';
import type {
  EntityChromaKey,
  EntityFilters,
  TokenDtpStats,
  TokenVision
} from '../types/entity';

export type { EditorAssetToolType, EditorMapRecord };

export interface PlayerCharacterTemplateRecord {
  id: string;
  name: string;
  assetId?: string;
  pvCurrent: number;
  pvMax: number;
  ppCurrent: number;
  ppMax: number;
  arrows: number;
  coins: number;
  /** Tamaño de la ficha en casillas (por defecto 1). Se adapta automáticamente al pixelsPerGrid de cada mapa. */
  sizeInCells?: number;
  chromaKey?: EntityChromaKey;
  showRing?: boolean;
  showRingCustom?: boolean;
  filters?: EntityFilters;
  vision?: TokenVision;
  dtpExtra?: Partial<TokenDtpStats>;
  createdAt: number;
  updatedAt: number;
}

export interface StoredGame {
  id: string;
  name: string;
  data: GameState;
  createdAt: number;
  updatedAt: number;
}

export interface AutoSaveRecord {
  id: string; // 'current'
  data: GameState;
  updatedAt: number;
}

export type EditorAssetCategory =
  | 'Terrain'
  | 'Water'
  | 'Walls'
  | 'Structures'
  | 'Furniture'
  | 'Nature'
  | 'Effects'
  | 'Other';

export type EditorFolderIndexStatus = 'idle' | 'indexing' | 'complete' | 'incomplete';

export interface EditorFolderRecord {
  id: string;
  name: string;
  handle: FileSystemDirectoryHandle;
  addedAt: number;
  lastIndexedAt: number | null;
  assetCount: number;
  totalBytes: number;
  indexStatus?: EditorFolderIndexStatus;
  /** Versión del esquema de clasificación (2 = soporte de packs Dungeondraft + .dungeondraft_tags). */
  indexSchemaVersion?: number;
  isDungeondraftPack?: boolean;
}

export interface EditorAssetRecord {
  id: string; // `${folderId}::${relativePath}`
  folderId: string;
  relativePath: string;
  fileName: string;
  cleanName: string;
  extension: 'png' | 'webp' | 'jpg';
  sizeBytes: number;
  lastModified: number;
  category: EditorAssetCategory;
  toolType?: EditorAssetToolType;
  subcategory: string;
  folderPath: string;
  tags: string[];
  ddTags?: string[];
  /** Nombre del pack al que pertenece el asset (leído de `pack.json`, `.dungeondraft_pack` o nombre de carpeta). */
  packName?: string;
  width?: number;
  height?: number;
  isFavorite: boolean;
  lastUsedAt: number | null;
  indexedAt: number;
}

export interface EditorThumbnailRecord {
  assetId: string;
  blob: Blob;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  lastModified: number;
  updatedAt: number;
}

export class VTTOfflineDatabase extends Dexie {
  assets!: Table<AssetItem, string>;
  savedGames!: Table<StoredGame, string>;
  autoSave!: Table<AutoSaveRecord, string>;
  editorFolders!: Table<EditorFolderRecord, string>;
  editorAssets!: Table<EditorAssetRecord, string>;
  editorThumbnails!: Table<EditorThumbnailRecord, string>;
  editorMaps!: Table<EditorMapRecord, string>;
  playerCharacters!: Table<PlayerCharacterTemplateRecord, string>;

  constructor() {
    super('VTTOfflineDB');

    this.version(1).stores({
      assets: 'id, name, type, createdAt',
      savedGames: 'id, name, updatedAt, createdAt',
      autoSave: 'id, updatedAt'
    });

    // Versión 2: tablas locales del Editor de Mapas (sin tocar ni migrar tablas existentes)
    this.version(2).stores({
      assets: 'id, name, type, createdAt',
      savedGames: 'id, name, updatedAt, createdAt',
      autoSave: 'id, updatedAt',
      editorFolders: 'id, name, addedAt',
      editorAssets: 'id, folderId, relativePath, category, cleanName, isFavorite, lastUsedAt, [folderId+relativePath], *tags',
      editorThumbnails: 'assetId, updatedAt'
    });

    // Versión 3: Fase 1 del Editor de Mapas (toolType en editorAssets + tabla local editorMaps)
    this.version(3).stores({
      assets: 'id, name, type, createdAt',
      savedGames: 'id, name, updatedAt, createdAt',
      autoSave: 'id, updatedAt',
      editorFolders: 'id, name, addedAt',
      editorAssets:
        'id, folderId, relativePath, category, toolType, cleanName, isFavorite, lastUsedAt, [folderId+relativePath], *tags',
      editorThumbnails: 'assetId, updatedAt',
      editorMaps: 'id, name, updatedAt, createdAt'
    });

    // Versión 4: Plantillas locales/fallback de Personajes del grupo (playerCharacters)
    this.version(4).stores({
      assets: 'id, name, type, createdAt',
      savedGames: 'id, name, updatedAt, createdAt',
      autoSave: 'id, updatedAt',
      editorFolders: 'id, name, addedAt',
      editorAssets:
        'id, folderId, relativePath, category, toolType, cleanName, isFavorite, lastUsedAt, [folderId+relativePath], *tags',
      editorThumbnails: 'assetId, updatedAt',
      editorMaps: 'id, name, updatedAt, createdAt',
      playerCharacters: 'id, name, updatedAt'
    });
  }
}

export const db = new VTTOfflineDatabase();

export interface SaveAssetOptions {
  /** Si es true, guarda siempre bajo `asset.id` sin buscar duplicados por SHA-256 (p. ej. al restaurar un ID concreto desde la nube). */
  skipDeduplication?: boolean;
}

export interface SaveAssetResult {
  id: string;
  deduplicated: boolean;
  contentHash?: string;
}

/**
 * Busca en Dexie un asset local equivalente al candidato (mismo `type`, mismo `contentHash`,
 * mismas dimensiones si ambos las tienen, y misma geometría `mapData` / `__mapgeo:` en mapas).
 */
export async function findEquivalentLocalAsset(
  candidateAsset: Pick<AssetItem, 'id' | 'type' | 'width' | 'height' | 'mapData' | 'tags'> & {
    blob?: Blob;
  },
  contentHash: string
): Promise<AssetItem | null> {
  if (!contentHash) return null;
  const sameTypeAssets = await db.assets.where('type').equals(candidateAsset.type).toArray();
  for (const candidate of sameTypeAssets) {
    if (candidate.id === candidateAsset.id) continue;
    let candidateHash =
      candidate.contentHash || extractContentHashFromTags(candidate.tags) || undefined;

    // Backfill perezoso de hash para assets antiguos con mismo tamaño de blob
    if (
      !candidateHash &&
      candidate.blob &&
      candidateAsset.blob &&
      candidate.blob.size === candidateAsset.blob.size
    ) {
      try {
        candidateHash = await computeBlobSha256(candidate.blob);
        await db.assets.update(candidate.id, {
          contentHash: candidateHash
        });
      } catch {
        candidateHash = undefined;
      }
    }

    if (candidateHash !== contentHash) continue;

    if (
      !areAssetDimensionsEquivalentForDedup(
        candidateAsset.width,
        candidateAsset.height,
        candidate.width,
        candidate.height
      )
    ) {
      continue;
    }

    if (
      candidateAsset.type === 'map' &&
      !areMapGeometriesEquivalentForDedup(
        candidate.mapData,
        candidate.tags,
        candidateAsset.mapData,
        candidateAsset.tags
      )
    ) {
      continue;
    }

    return candidate;
  }
  return null;
}

/**
 * Guarda un asset calculando su SHA-256 y deduplicando automáticamente si ya existe
 * otro asset local equivalente (mismo `type`, mismo `contentHash`, mismas dimensiones y,
 * en mapas, misma geometría `mapData` / `__mapgeo:`).
 *
 * `skipDeduplication: true` solo guarda bajo `asset.id` cuando NO existe otro asset local
 * equivalente (p. ej. al restaurar un ID concreto de la nube en un dispositivo limpio).
 */
export async function saveAssetWithDedupInfo(
  asset: AssetItem,
  options?: SaveAssetOptions
): Promise<SaveAssetResult> {
  let contentHash = asset.contentHash || extractContentHashFromTags(asset.tags) || undefined;
  if (!contentHash && asset.blob) {
    try {
      contentHash = await computeBlobSha256(asset.blob);
    } catch {
      contentHash = undefined;
    }
  }

  const mapGeoHash =
    asset.type === 'map' && asset.mapData ? computeMapDataDedupHash(asset.mapData) : null;
  const normalizedTags = mapGeoHash ? withMapGeometryTag(asset.tags, mapGeoHash) : asset.tags;

  const normalizedAsset: AssetItem = {
    ...asset,
    ...(contentHash ? { contentHash } : {}),
    ...(normalizedTags ? { tags: normalizedTags } : {})
  };

  if (contentHash) {
    const existingById = await db.assets.get(normalizedAsset.id);
    if (!existingById) {
      const equivalent = await findEquivalentLocalAsset(normalizedAsset, contentHash);
      if (equivalent) {
        // Si el asset existente venía de la nube sin mapData pero el nuevo sí trae mapData equivalente, enriquecerlo
        if (
          normalizedAsset.type === 'map' &&
          normalizedAsset.mapData &&
          !equivalent.mapData
        ) {
          try {
            await db.assets.update(equivalent.id, {
              mapData: normalizedAsset.mapData,
              tags: withMapGeometryTag(equivalent.tags, mapGeoHash)
            });
          } catch {
            // ignore
          }
        }
        // Reutilizar asset existente en vez de crear otro duplicado (incluso si se pidió skipDeduplication)
        asset.id = equivalent.id;
        asset.contentHash = contentHash;
        if (normalizedTags) asset.tags = normalizedTags;
        return {
          id: equivalent.id,
          deduplicated: true,
          contentHash
        };
      }
    }
  }

  // options?.skipDeduplication solo permite llegar aquí cuando no había otro asset local equivalente
  void options;
  await db.assets.put(normalizedAsset);
  if (contentHash) {
    asset.contentHash = contentHash;
  }
  if (normalizedTags) {
    asset.tags = normalizedTags;
  }
  return {
    id: normalizedAsset.id,
    deduplicated: false,
    contentHash
  };
}

// Asset repository helpers
export async function saveAsset(
  asset: AssetItem,
  options?: SaveAssetOptions
): Promise<string> {
  const res = await saveAssetWithDedupInfo(asset, options);
  return res.id;
}

export async function getAsset(id: string): Promise<AssetItem | undefined> {
  const asset = await db.assets.get(id);
  if (asset && typeof asset.width === 'number' && typeof asset.height === 'number' && asset.width > 0 && asset.height > 0) {
    tokenFootprintRegistry.setAssetDimensions(asset.id, asset.width, asset.height);
  }
  return asset;
}

export async function getAllAssets(): Promise<AssetItem[]> {
  return await db.assets.orderBy('createdAt').reverse().toArray();
}

export async function searchAssets(query: string): Promise<AssetItem[]> {
  const q = query.trim().toLowerCase();
  if (!q) return getAllAssets();

  return await db.assets
    .filter((asset) =>
      Boolean(
        asset.name.toLowerCase().includes(q) ||
          (asset.tags &&
            asset.tags.some((t) => !isInternalMetadataTag(t) && t.toLowerCase().includes(q)))
      )
    )
    .toArray();
}

export async function deleteAsset(id: string): Promise<void> {
  await db.assets.delete(id);
  // Limpiar cualquier referencia obsoleta `exportedLibraryAssetId` en los mapas del editor
  try {
    const editorMaps = await db.editorMaps.toArray();
    for (const em of editorMaps) {
      if (em.exportedLibraryAssetId === id) {
        await db.editorMaps.update(em.id, { exportedLibraryAssetId: undefined });
      }
    }
  } catch {
    // ignore si editorMaps no está disponible
  }
}

export async function updateAssetName(id: string, name: string): Promise<void> {
  await db.assets.update(id, { name });
}

export async function updateAssetTags(id: string, tags: string[]): Promise<void> {
  await db.assets.update(id, { tags });
}
