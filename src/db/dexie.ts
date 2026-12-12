import Dexie, { type Table } from 'dexie';
import { AssetItem, GameState } from '../types/game';
import { isInternalMetadataTag } from '../modules/sync/assetProtection';
import type { EditorAssetToolType, EditorMapRecord } from '../types/mapEditor';

export type { EditorAssetToolType, EditorMapRecord };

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
  }
}

export const db = new VTTOfflineDatabase();

// Asset repository helpers
export async function saveAsset(asset: AssetItem): Promise<string> {
  await db.assets.put(asset);
  return asset.id;
}

export async function getAsset(id: string): Promise<AssetItem | undefined> {
  return await db.assets.get(id);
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
}

export async function updateAssetName(id: string, name: string): Promise<void> {
  await db.assets.update(id, { name });
}

export async function updateAssetTags(id: string, tags: string[]): Promise<void> {
  await db.assets.update(id, { tags });
}
