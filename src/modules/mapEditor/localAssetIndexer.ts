/**
 * localAssetIndexer.ts — Conexión de carpetas locales mediante File System Access API
 * e indexado recursivo, incremental y no bloqueante en IndexedDB (Dexie).
 *
 * IMPORTANTE: Nunca usa Supabase ni la Biblioteca del tablero de juego.
 */

import {
  db,
  EditorAssetRecord,
  EditorFolderRecord
} from '../../db/dexie';
import {
  deduceCategoryAndTags,
  getNormalizedImageExtension,
  isSupportedEditorImageFile
} from './editorAssetCategories';

export type FolderPermissionState = 'granted' | 'prompt' | 'denied';

/**
 * Interfaces estructurales compatibles tanto con FileSystemDirectoryHandle real del navegador
 * como con carpetas simuladas en memoria para tests unitarios.
 */
export interface EditorFileLike {
  name: string;
  size: number;
  lastModified: number;
  slice?: Blob['slice'];
}

export interface EditorFileHandleLike {
  kind: 'file';
  name: string;
  getFile: () => Promise<File | EditorFileLike>;
}

export interface EditorDirectoryHandleLike {
  kind: 'directory';
  name: string;
  entries?: () => AsyncIterable<[string, EditorDirectoryHandleLike | EditorFileHandleLike]>;
  values?: () => AsyncIterable<EditorDirectoryHandleLike | EditorFileHandleLike>;
  getDirectoryHandle?: (name: string) => Promise<EditorDirectoryHandleLike>;
  getFileHandle?: (name: string) => Promise<EditorFileHandleLike>;
  queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<FolderPermissionState>;
  requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<FolderPermissionState>;
  isSameEntry?: (other: EditorDirectoryHandleLike) => Promise<boolean>;
}

export interface IndexProgress {
  folderId: string;
  folderName: string;
  scannedFiles: number;
  indexedNew: number;
  updated: number;
  skippedUnchanged: number;
  removed: number;
  currentPath: string;
  done: boolean;
  cancelled: boolean;
}

export interface IndexResult {
  folderId: string;
  scannedFiles: number;
  indexedNew: number;
  updated: number;
  skippedUnchanged: number;
  removed: number;
  totalAssets: number;
  totalBytes: number;
  cancelled: boolean;
}

const INDEX_BATCH_SIZE = 200;
const YIELD_EVERY_FILES = 40;

export function isFileSystemAccessSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
  );
}

export async function pickLocalAssetFolder(): Promise<FileSystemDirectoryHandle | null> {
  if (!isFileSystemAccessSupported()) {
    throw new Error('El editor necesita Chrome o Edge');
  }
  const picker = (
    window as unknown as {
      showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
    }
  ).showDirectoryPicker;

  try {
    return await picker({ mode: 'read' });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return null;
    }
    throw err;
  }
}

export async function queryFolderPermission(
  handle: EditorDirectoryHandleLike | null | undefined
): Promise<FolderPermissionState> {
  if (!handle) return 'denied';
  if (typeof handle.queryPermission !== 'function') return 'granted';
  try {
    return await handle.queryPermission({ mode: 'read' });
  } catch {
    return 'prompt';
  }
}

export async function requestFolderPermission(
  handle: EditorDirectoryHandleLike | null | undefined
): Promise<FolderPermissionState> {
  if (!handle) return 'denied';
  if (typeof handle.requestPermission !== 'function') return 'granted';
  try {
    return await handle.requestPermission({ mode: 'read' });
  } catch {
    return 'denied';
  }
}

export function makeEditorAssetId(folderId: string, relativePath: string): string {
  return `${folderId}::${relativePath}`;
}

export async function listLocalAssetFolders(): Promise<EditorFolderRecord[]> {
  return db.editorFolders.orderBy('addedAt').toArray();
}

export async function addLocalAssetFolder(
  handle: FileSystemDirectoryHandle | EditorDirectoryHandleLike
): Promise<EditorFolderRecord> {
  const existingFolders = await listLocalAssetFolders();

  // Si ya está conectada exactamente la misma carpeta, devolverla en lugar de duplicarla
  for (const folder of existingFolders) {
    try {
      if (
        folder.handle &&
        typeof (folder.handle as unknown as EditorDirectoryHandleLike).isSameEntry === 'function' &&
        (await (folder.handle as unknown as EditorDirectoryHandleLike).isSameEntry!(
          handle as EditorDirectoryHandleLike
        ))
      ) {
        return folder;
      }
    } catch {
      // Si el handle antiguo perdió contexto, seguimos
    }
  }

  const record: EditorFolderRecord = {
    id: `ed_folder_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: handle.name || 'Carpeta local',
    handle: handle as FileSystemDirectoryHandle,
    addedAt: Date.now(),
    lastIndexedAt: null,
    assetCount: 0,
    totalBytes: 0
  };

  await db.editorFolders.put(record);
  return record;
}

export async function removeLocalAssetFolder(folderId: string): Promise<void> {
  const existing = await db.editorAssets.where('folderId').equals(folderId).primaryKeys();
  const CHUNK = 500;
  for (let i = 0; i < existing.length; i += CHUNK) {
    const slice = existing.slice(i, i + CHUNK);
    await db.editorThumbnails.bulkDelete(slice);
    await db.editorAssets.bulkDelete(slice);
  }
  await db.editorFolders.delete(folderId);
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function* iterateDirectoryChildren(
  dir: EditorDirectoryHandleLike
): AsyncGenerator<EditorDirectoryHandleLike | EditorFileHandleLike> {
  if (typeof dir.values === 'function') {
    for await (const entry of dir.values()) {
      yield entry;
    }
    return;
  }
  if (typeof dir.entries === 'function') {
    for await (const [, entry] of dir.entries()) {
      yield entry;
    }
  }
}

/**
 * Recorre recursivamente una carpeta local indexando imágenes PNG/WEBP/JPG de forma incremental
 * y no bloqueante (por lotes con cesión al hilo principal y soporte de cancelación vía AbortSignal).
 */
export async function indexLocalFolder(
  folder: Pick<EditorFolderRecord, 'id' | 'name'> & { handle: EditorDirectoryHandleLike },
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: IndexProgress) => void;
    yieldBetweenBatches?: boolean;
  }
): Promise<IndexResult> {
  const signal = options?.signal;
  const onProgress = options?.onProgress;
  const shouldYield = options?.yieldBetweenBatches !== false;

  // 1. Cargar índice actual de la carpeta para hacer reindexado incremental
  const existingRecords = await db.editorAssets.where('folderId').equals(folder.id).toArray();
  const existingByPath = new Map<string, EditorAssetRecord>();
  for (const rec of existingRecords) {
    existingByPath.set(rec.relativePath, rec);
  }

  const seenPaths = new Set<string>();
  let scannedFiles = 0;
  let indexedNew = 0;
  let updated = 0;
  let skippedUnchanged = 0;
  let totalBytes = 0;
  let lastProgressAt = 0;
  let currentPath = '';

  const pendingUpserts: EditorAssetRecord[] = [];
  const staleThumbnailIds: string[] = [];

  const flushBatch = async () => {
    if (pendingUpserts.length > 0) {
      await db.editorAssets.bulkPut(pendingUpserts.splice(0, pendingUpserts.length));
    }
    if (staleThumbnailIds.length > 0) {
      await db.editorThumbnails.bulkDelete(staleThumbnailIds.splice(0, staleThumbnailIds.length));
    }
  };

  const emitProgress = (force = false, done = false, cancelled = false, removed = 0) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastProgressAt < 80) return;
    lastProgressAt = now;
    onProgress({
      folderId: folder.id,
      folderName: folder.name,
      scannedFiles,
      indexedNew,
      updated,
      skippedUnchanged,
      removed,
      currentPath,
      done,
      cancelled
    });
  };

  emitProgress(true, false, false, 0);

  // Recorrido iterativo con pila para evitar stack overflow en jerarquías profundas
  const stack: Array<{ dir: EditorDirectoryHandleLike; prefix: string }> = [
    { dir: folder.handle, prefix: '' }
  ];

  while (stack.length > 0) {
    if (signal?.aborted) break;

    const current = stack.pop()!;
    let children: Array<EditorDirectoryHandleLike | EditorFileHandleLike> = [];
    try {
      for await (const entry of iterateDirectoryChildren(current.dir)) {
        if (signal?.aborted) break;
        if (!entry || !entry.name || entry.name.startsWith('.') || entry.name.startsWith('._')) {
          continue;
        }
        children.push(entry);
      }
    } catch (err) {
      console.warn(`[localAssetIndexer] No se pudo leer subcarpeta "${current.prefix}":`, err);
      continue;
    }

    for (const entry of children) {
      if (signal?.aborted) break;

      const relPath = current.prefix ? `${current.prefix}/${entry.name}` : entry.name;

      if (entry.kind === 'directory') {
        stack.push({ dir: entry, prefix: relPath });
        continue;
      }

      if (!isSupportedEditorImageFile(entry.name)) {
        continue;
      }

      const ext = getNormalizedImageExtension(entry.name);
      if (!ext) continue;

      let fileMeta: File | EditorFileLike;
      try {
        fileMeta = await entry.getFile();
      } catch {
        continue;
      }

      scannedFiles += 1;
      currentPath = relPath;
      seenPaths.add(relPath);

      const sizeBytes = Math.max(0, Number(fileMeta.size) || 0);
      const lastModified = Number(fileMeta.lastModified) || 0;
      totalBytes += sizeBytes;

      const prev = existingByPath.get(relPath);
      if (prev && prev.sizeBytes === sizeBytes && prev.lastModified === lastModified) {
        skippedUnchanged += 1;
      } else {
        const deduced = deduceCategoryAndTags(relPath);
        const id = makeEditorAssetId(folder.id, relPath);
        const record: EditorAssetRecord = {
          id,
          folderId: folder.id,
          relativePath: relPath,
          fileName: entry.name,
          cleanName: deduced.cleanName,
          extension: ext,
          sizeBytes,
          lastModified,
          category: deduced.category,
          subcategory: deduced.subcategory,
          folderPath: deduced.folderPath,
          tags: deduced.tags,
          width: prev && prev.sizeBytes === sizeBytes ? prev.width : undefined,
          height: prev && prev.sizeBytes === sizeBytes ? prev.height : undefined,
          isFavorite: prev ? prev.isFavorite : false,
          lastUsedAt: prev ? prev.lastUsedAt : null,
          indexedAt: Date.now()
        };

        pendingUpserts.push(record);
        if (prev) {
          updated += 1;
          staleThumbnailIds.push(id);
        } else {
          indexedNew += 1;
        }

        if (pendingUpserts.length >= INDEX_BATCH_SIZE) {
          await flushBatch();
        }
      }

      if (scannedFiles % YIELD_EVERY_FILES === 0) {
        emitProgress(false, false, false, 0);
        if (shouldYield) {
          await yieldToMainThread();
        }
      }
    }
  }

  await flushBatch();

  const cancelled = Boolean(signal?.aborted);
  let removed = 0;

  // Solo borrar registros obsoletos si el recorrido terminó completo (no cancelado a medias)
  if (!cancelled) {
    const obsoleteIds: string[] = [];
    for (const [relPath, rec] of existingByPath.entries()) {
      if (!seenPaths.has(relPath)) {
        obsoleteIds.push(rec.id);
      }
    }
    if (obsoleteIds.length > 0) {
      removed = obsoleteIds.length;
      const CHUNK = 500;
      for (let i = 0; i < obsoleteIds.length; i += CHUNK) {
        const slice = obsoleteIds.slice(i, i + CHUNK);
        await db.editorThumbnails.bulkDelete(slice);
        await db.editorAssets.bulkDelete(slice);
      }
    }

    const totalAssets = seenPaths.size;
    await db.editorFolders.update(folder.id, {
      lastIndexedAt: Date.now(),
      assetCount: totalAssets,
      totalBytes
    });

    emitProgress(true, true, false, removed);
    return {
      folderId: folder.id,
      scannedFiles,
      indexedNew,
      updated,
      skippedUnchanged,
      removed,
      totalAssets,
      totalBytes,
      cancelled: false
    };
  }

  // Si se canceló, actualizar contador real actual en la tabla
  const currentCount = await db.editorAssets.where('folderId').equals(folder.id).count();
  await db.editorFolders.update(folder.id, {
    assetCount: currentCount
  });

  emitProgress(true, true, true, 0);
  return {
    folderId: folder.id,
    scannedFiles,
    indexedNew,
    updated,
    skippedUnchanged,
    removed: 0,
    totalAssets: currentCount,
    totalBytes,
    cancelled: true
  };
}

export async function toggleEditorAssetFavorite(assetId: string): Promise<boolean> {
  const existing = await db.editorAssets.get(assetId);
  if (!existing) return false;
  const next = !existing.isFavorite;
  await db.editorAssets.update(assetId, { isFavorite: next });
  return next;
}

export async function markEditorAssetRecentlyUsed(assetId: string, now = Date.now()): Promise<void> {
  await db.editorAssets.update(assetId, { lastUsedAt: now });
}
