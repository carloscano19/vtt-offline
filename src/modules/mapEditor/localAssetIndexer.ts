/**
 * localAssetIndexer.ts — Conexión de carpetas locales mediante File System Access API
 * e indexado recursivo, incremental, progresivo y no bloqueante en IndexedDB (Dexie).
 *
 * Incluye un gestor global en segundo plano (`localIndexingManager`) para que,
 * al pulsar "Volver al tablero", el indexado continúe sin cancelarse; y persiste
 * `indexStatus: 'indexing' | 'incomplete' | 'complete'` para detectar cierres o recargas
 * de pestaña a mitad de proceso y ofrecer "Continuar indexado".
 *
 * IMPORTANTE: Nunca usa Supabase ni la Biblioteca del tablero de juego.
 */

import {
  db,
  EditorAssetRecord,
  EditorFolderRecord
} from '../../db/dexie';
import {
  createEmptyDungeondraftTagLookup,
  deduceCategoryAndTags,
  DungeondraftTagLookup,
  getNormalizedImageExtension,
  isSupportedEditorImageFile,
  parseDungeondraftTagsJson
} from './editorAssetCategories';
import {
  cleanPackNameFromFileName,
  isDungeondraftPackFileName,
  makePckVirtualPath,
  parseGodotPckFromBlob,
  parsePackJsonName,
  readPckEntryAsText
} from './pckPackReader';

/** Versión actual del esquema de clasificación (3 = packs .dungeondraft_pack PCK + packName desde pack.json). */
export const EDITOR_INDEX_SCHEMA_VERSION = 3;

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
  text?: () => Promise<string>;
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
  savedAssetCount: number;
  savedTotalBytes: number;
  currentPath: string;
  done: boolean;
  cancelled: boolean;
}

export interface IndexBatchFlushedEvent {
  folderId: string;
  folderName: string;
  upsertedRecords: EditorAssetRecord[];
  assetCount: number;
  totalBytes: number;
  progress: IndexProgress;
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

export const FIRST_FLUSH_BATCH_SIZE = 50;
export const INDEX_BATCH_SIZE = 200;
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
    totalBytes: 0,
    indexStatus: 'idle',
    indexSchemaVersion: EDITOR_INDEX_SCHEMA_VERSION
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

/**
 * Detecta carpetas que se quedaron en `indexStatus: 'indexing'` tras un cierre o recarga
 * de pestaña (sin ningún trabajo activo en memoria) y las marca explícitamente como `'incomplete'`
 * con su conteo y tamaño reales ya guardados en IndexedDB.
 */
export async function reconcileInterruptedFolders(
  activeFolderIds: ReadonlySet<string> = new Set()
): Promise<EditorFolderRecord[]> {
  const folders = await listLocalAssetFolders();
  const updated: EditorFolderRecord[] = [];

  for (const folder of folders) {
    if (folder.indexStatus === 'indexing' && !activeFolderIds.has(folder.id)) {
      const savedAssets = await db.editorAssets.where('folderId').equals(folder.id).toArray();
      const totalBytes = savedAssets.reduce((acc, a) => acc + (a.sizeBytes || 0), 0);
      await db.editorFolders.update(folder.id, {
        indexStatus: 'incomplete',
        assetCount: savedAssets.length,
        totalBytes
      });
      updated.push({
        ...folder,
        indexStatus: 'incomplete',
        assetCount: savedAssets.length,
        totalBytes
      });
    } else {
      updated.push(folder);
    }
  }

  return updated;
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
 * Recorre recursivamente una carpeta local indexando imágenes PNG/WEBP/JPG de forma incremental,
 * progresiva y no bloqueante (por lotes con cesión al hilo principal y soporte de cancelación).
 *
 * Tras cada lote:
 * - Persiste los nuevos/actualizados en `db.editorAssets`.
 * - Actualiza `assetCount` y `totalBytes` en `db.editorFolders`.
 * - Notifica `onBatchFlushed` para que el explorador muestre resultados al vuelo.
 *
 * Si se interrumpe (cancelación o cierre de pestaña), la carpeta queda marcada como `'incomplete'`
 * (o `'indexing'` que se reconcilia a `'incomplete'` al volver) para poder reanudar con reindexado incremental.
 */
/**
 * Pre-escanea archivos `data/*.dungeondraft_tags` en la raíz del pack y en subcarpetas
 * de primer nivel (por si el usuario conectó una carpeta contenedora de varios packs desempaquetados).
 */
async function scanDungeondraftTagsInFolder(
  rootDir: EditorDirectoryHandleLike,
  signal?: AbortSignal
): Promise<DungeondraftTagLookup> {
  const lookup = createEmptyDungeondraftTagLookup();

  const readDataDir = async (dataDir: EditorDirectoryHandleLike, packPrefix: string) => {
    try {
      for await (const entry of iterateDirectoryChildren(dataDir)) {
        if (signal?.aborted) return;
        if (
          entry.kind === 'file' &&
          entry.name.toLowerCase().endsWith('.dungeondraft_tags')
        ) {
          try {
            const f = await entry.getFile();
            if (f && typeof (f as File).text === 'function') {
              const txt = await (f as File).text();
              parseDungeondraftTagsJson(txt, packPrefix, lookup);
            }
          } catch {
            // ignorar archivo de etiquetas ilegible
          }
        }
      }
    } catch {
      // ignorar si no se puede leer data/
    }
  };

  try {
    for await (const entry of iterateDirectoryChildren(rootDir)) {
      if (signal?.aborted) break;
      if (entry.kind !== 'directory') continue;
      if (entry.name.toLowerCase() === 'data') {
        await readDataDir(entry, '');
      } else {
        // Revisar si esta subcarpeta es un pack desempaquetado con su propia carpeta data/
        try {
          for await (const sub of iterateDirectoryChildren(entry)) {
            if (signal?.aborted) break;
            if (sub.kind === 'directory' && sub.name.toLowerCase() === 'data') {
              await readDataDir(sub, entry.name);
            }
          }
        } catch {
          // ignorar
        }
      }
    }
  } catch {
    // ignorar
  }

  return lookup;
}

/**
 * Pre-escanea `pack.json` en la raíz y subcarpetas de primer nivel para etiquetar cada asset
 * con el nombre real de su pack (p. ej. "Forgotten Adventures Starter", "DnDungeon", etc.).
 */
async function scanPackNamesInFolder(
  rootDir: EditorDirectoryHandleLike,
  rootFolderName: string,
  signal?: AbortSignal
): Promise<{ rootPackName: string; subPackNames: Map<string, string> }> {
  let rootPackName = rootFolderName.trim() || 'Carpeta local';
  const subPackNames = new Map<string, string>();

  const readPackJsonFromDir = async (dir: EditorDirectoryHandleLike): Promise<string | null> => {
    try {
      if (typeof dir.getFileHandle === 'function') {
        const fh = await dir.getFileHandle('pack.json');
        const f = await fh.getFile();
        if (f && typeof (f as File).text === 'function') {
          return parsePackJsonName(await (f as File).text());
        }
      }
    } catch {
      // No hay pack.json directo: fallback a iterar hijos por compatibilidad con mocks
      try {
        for await (const entry of iterateDirectoryChildren(dir)) {
          if (entry.kind === 'file' && entry.name.toLowerCase() === 'pack.json') {
            const f = await entry.getFile();
            if (f && typeof (f as File).text === 'function') {
              return parsePackJsonName(await (f as File).text());
            }
          }
        }
      } catch {
        // ignore
      }
    }
    return null;
  };

  const rootFromJson = await readPackJsonFromDir(rootDir);
  if (rootFromJson) {
    rootPackName = rootFromJson;
  }

  try {
    for await (const entry of iterateDirectoryChildren(rootDir)) {
      if (signal?.aborted) break;
      if (entry.kind !== 'directory') continue;
      const lower = entry.name.toLowerCase();
      if (lower === 'textures' || lower === 'data' || lower.startsWith('.')) continue;
      const subName = await readPackJsonFromDir(entry);
      if (subName) {
        subPackNames.set(entry.name, subName);
      } else {
        // Si la subcarpeta contiene `textures/`, tratarla como un pack desempaquetado con su nombre de carpeta
        try {
          for await (const sub of iterateDirectoryChildren(entry)) {
            if (sub.kind === 'directory' && sub.name.toLowerCase() === 'textures') {
              subPackNames.set(entry.name, entry.name);
              break;
            }
          }
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }

  return { rootPackName, subPackNames };
}

export async function indexLocalFolder(
  folder: Pick<EditorFolderRecord, 'id' | 'name'> & { handle: EditorDirectoryHandleLike },
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: IndexProgress) => void;
    onBatchFlushed?: (event: IndexBatchFlushedEvent) => void;
    yieldBetweenBatches?: boolean;
    firstBatchSize?: number;
    batchSize?: number;
    /** Fuerza reclasificar assets sin cambios (p. ej. al actualizar esquema a packs Dungeondraft). */
    forceReclassify?: boolean;
  }
): Promise<IndexResult> {
  const signal = options?.signal;
  const onProgress = options?.onProgress;
  const onBatchFlushed = options?.onBatchFlushed;
  const shouldYield = options?.yieldBetweenBatches !== false;
  const firstBatchSize = Math.max(1, options?.firstBatchSize ?? FIRST_FLUSH_BATCH_SIZE);
  const batchSize = Math.max(1, options?.batchSize ?? INDEX_BATCH_SIZE);

  // 0. Comprobar si la carpeta requiere reclasificación por cambio de esquema (Fase 0 -> Fase 1 Dungeondraft)
  const storedFolder = await db.editorFolders.get(folder.id);
  const needsSchemaReclassify =
    Boolean(options?.forceReclassify) ||
    (storedFolder != null && (storedFolder.indexSchemaVersion ?? 1) < EDITOR_INDEX_SCHEMA_VERSION);

  // 0b. Leer data/*.dungeondraft_tags y pack.json antes de recorrer textures/
  const ddTagLookup = await scanDungeondraftTagsInFolder(folder.handle, signal);
  const packInfo = await scanPackNamesInFolder(folder.handle, folder.name, signal);
  let detectedDungeondraftPack = ddTagLookup.filesLoaded > 0;

  const resolveUnpackedPackName = (relPath: string): string => {
    const firstSeg = relPath.split('/')[0] || '';
    if (firstSeg && packInfo.subPackNames.has(firstSeg)) {
      return packInfo.subPackNames.get(firstSeg)!;
    }
    return packInfo.rootPackName;
  };

  // 1. Cargar índice actual de la carpeta para hacer reindexado incremental
  const existingRecords = await db.editorAssets.where('folderId').equals(folder.id).toArray();
  const existingByPath = new Map<string, EditorAssetRecord>();
  let savedTotalBytes = 0;
  for (const rec of existingRecords) {
    existingByPath.set(rec.relativePath, rec);
    savedTotalBytes += rec.sizeBytes || 0;
  }
  let savedAssetCount = existingRecords.length;

  // Marcar en IndexedDB que esta carpeta está indexándose (si se cierra la pestaña se detectará como incompleta)
  await db.editorFolders.update(folder.id, {
    indexStatus: 'indexing',
    assetCount: savedAssetCount,
    totalBytes: savedTotalBytes
  });

  const seenPaths = new Set<string>();
  let scannedFiles = 0;
  let indexedNew = 0;
  let updated = 0;
  let skippedUnchanged = 0;
  let scannedTotalBytes = 0;
  let lastProgressAt = 0;
  let currentPath = '';
  let flushedBatches = 0;

  const pendingUpserts: EditorAssetRecord[] = [];
  const staleThumbnailIds: string[] = [];

  const makeProgressSnapshot = (done = false, cancelled = false, removed = 0): IndexProgress => ({
    folderId: folder.id,
    folderName: folder.name,
    scannedFiles,
    indexedNew,
    updated,
    skippedUnchanged,
    removed,
    savedAssetCount,
    savedTotalBytes,
    currentPath,
    done,
    cancelled
  });

  const emitProgress = (force = false, done = false, cancelled = false, removed = 0) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastProgressAt < 80) return;
    lastProgressAt = now;
    onProgress(makeProgressSnapshot(done, cancelled, removed));
  };

  const flushBatch = async (notifyUi = true) => {
    if (pendingUpserts.length === 0 && staleThumbnailIds.length === 0) return;

    const batchCopy = pendingUpserts.splice(0, pendingUpserts.length);
    const staleCopy = staleThumbnailIds.splice(0, staleThumbnailIds.length);

    if (batchCopy.length > 0) {
      await db.editorAssets.bulkPut(batchCopy);
    }
    if (staleCopy.length > 0) {
      await db.editorThumbnails.bulkDelete(staleCopy);
    }

    flushedBatches += 1;

    // Actualizar contadores en tiempo real en db.editorFolders
    await db.editorFolders.update(folder.id, {
      assetCount: savedAssetCount,
      totalBytes: savedTotalBytes,
      indexStatus: 'indexing'
    });

    if (notifyUi) {
      const progress = makeProgressSnapshot(false, false, 0);
      emitProgress(true, false, false, 0);
      if (onBatchFlushed && batchCopy.length > 0) {
        onBatchFlushed({
          folderId: folder.id,
          folderName: folder.name,
          upsertedRecords: batchCopy,
          assetCount: savedAssetCount,
          totalBytes: savedTotalBytes,
          progress
        });
      }
    }
  };

  emitProgress(true, false, false, 0);

  // Recorrido iterativo con pila para evitar stack overflow en jerarquías profundas
  const stack: Array<{ dir: EditorDirectoryHandleLike; prefix: string }> = [
    { dir: folder.handle, prefix: '' }
  ];

  while (stack.length > 0) {
    if (signal?.aborted) break;

    const current = stack.pop()!;
    const children: Array<EditorDirectoryHandleLike | EditorFileHandleLike> = [];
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

      // ── Paquete `.dungeondraft_pack` (Godot PCK): leer índice sin desempaquetar ──
      if (isDungeondraftPackFileName(entry.name)) {
        let pckFile: File | EditorFileLike;
        try {
          pckFile = await entry.getFile();
        } catch {
          continue;
        }
        if (!pckFile || typeof pckFile.slice !== 'function') {
          continue;
        }
        const pckIndex = await parseGodotPckFromBlob(pckFile as Blob);
        if (!pckIndex || pckIndex.entries.length === 0) {
          continue;
        }
        detectedDungeondraftPack = true;
        const pckLastModified = Number(pckFile.lastModified) || 0;

        // Leer pack.json y data/*.dungeondraft_tags internos bajo demanda con File.slice
        let pckPackName = cleanPackNameFromFileName(entry.name) || packInfo.rootPackName;
        const pckTagLookup = createEmptyDungeondraftTagLookup();

        for (const inner of pckIndex.entries) {
          if (signal?.aborted) break;
          const lowerInner = inner.normalizedPath.toLowerCase();
          if (lowerInner === 'pack.json' || lowerInner.endsWith('/pack.json')) {
            try {
              const txt = await readPckEntryAsText(pckFile as Blob, inner);
              const parsedName = parsePackJsonName(txt);
              if (parsedName) pckPackName = parsedName;
            } catch {
              // ignore
            }
          } else if (lowerInner.endsWith('.dungeondraft_tags')) {
            try {
              const txt = await readPckEntryAsText(pckFile as Blob, inner);
              parseDungeondraftTagsJson(txt, '', pckTagLookup);
            } catch {
              // ignore
            }
          }
        }

        for (const inner of pckIndex.entries) {
          if (signal?.aborted) break;
          const innerFileName = inner.normalizedPath.split('/').pop() || inner.normalizedPath;
          if (!isSupportedEditorImageFile(innerFileName)) continue;
          const innerExt = getNormalizedImageExtension(innerFileName);
          if (!innerExt) continue;

          const virtualRelPath = makePckVirtualPath(relPath, inner.normalizedPath);
          scannedFiles += 1;
          currentPath = virtualRelPath;
          seenPaths.add(virtualRelPath);

          const sizeBytes = Math.max(0, Number(inner.size) || 0);
          scannedTotalBytes += sizeBytes;

          const prev = existingByPath.get(virtualRelPath);
          const fileUnchanged =
            Boolean(prev) &&
            prev!.sizeBytes === sizeBytes &&
            prev!.lastModified === pckLastModified &&
            prev!.packName === pckPackName;
          const missingToolType = Boolean(prev) && !prev!.toolType;

          if (fileUnchanged && !needsSchemaReclassify && !missingToolType) {
            skippedUnchanged += 1;
          } else {
            const deduced = deduceCategoryAndTags(inner.normalizedPath, pckTagLookup);
            const id = makeEditorAssetId(folder.id, virtualRelPath);
            const record: EditorAssetRecord = {
              id,
              folderId: folder.id,
              relativePath: virtualRelPath,
              fileName: innerFileName,
              cleanName: deduced.cleanName,
              extension: innerExt,
              sizeBytes,
              lastModified: pckLastModified,
              category: deduced.category,
              toolType: deduced.toolType,
              subcategory: deduced.subcategory,
              folderPath: deduced.folderPath,
              tags: deduced.tags,
              ddTags: deduced.ddTags.length > 0 ? deduced.ddTags : undefined,
              packName: pckPackName,
              width: prev && prev.sizeBytes === sizeBytes ? prev.width : undefined,
              height: prev && prev.sizeBytes === sizeBytes ? prev.height : undefined,
              isFavorite: prev ? prev.isFavorite : false,
              lastUsedAt: prev ? prev.lastUsedAt : null,
              indexedAt: Date.now()
            };

            pendingUpserts.push(record);
            if (prev) {
              updated += 1;
              savedTotalBytes += sizeBytes - (prev.sizeBytes || 0);
              if (!fileUnchanged) staleThumbnailIds.push(id);
            } else {
              indexedNew += 1;
              savedAssetCount += 1;
              savedTotalBytes += sizeBytes;
            }

            const currentThreshold = flushedBatches === 0 ? firstBatchSize : batchSize;
            if (pendingUpserts.length >= currentThreshold) {
              await flushBatch(true);
              if (shouldYield) await yieldToMainThread();
            }
          }

          if (scannedFiles % YIELD_EVERY_FILES === 0) {
            emitProgress(false, false, false, 0);
            if (shouldYield) await yieldToMainThread();
          }
        }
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
      scannedTotalBytes += sizeBytes;

      const resolvedPackName = resolveUnpackedPackName(relPath);
      const prev = existingByPath.get(relPath);
      const fileUnchanged =
        Boolean(prev) &&
        prev!.sizeBytes === sizeBytes &&
        prev!.lastModified === lastModified &&
        prev!.packName === resolvedPackName;
      const missingToolType = Boolean(prev) && !prev!.toolType;

      if (fileUnchanged && !needsSchemaReclassify && !missingToolType) {
        skippedUnchanged += 1;
      } else {
        const deduced = deduceCategoryAndTags(relPath, ddTagLookup);
        if (deduced.isDungeondraft) {
          detectedDungeondraftPack = true;
        }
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
          toolType: deduced.toolType,
          subcategory: deduced.subcategory,
          folderPath: deduced.folderPath,
          tags: deduced.tags,
          ddTags: deduced.ddTags.length > 0 ? deduced.ddTags : undefined,
          packName: resolvedPackName,
          width: prev && prev.sizeBytes === sizeBytes ? prev.width : undefined,
          height: prev && prev.sizeBytes === sizeBytes ? prev.height : undefined,
          isFavorite: prev ? prev.isFavorite : false,
          lastUsedAt: prev ? prev.lastUsedAt : null,
          indexedAt: Date.now()
        };

        pendingUpserts.push(record);
        if (prev) {
          updated += 1;
          savedTotalBytes += sizeBytes - (prev.sizeBytes || 0);
          // Solo invalidar miniatura si el archivo cambió realmente en disco
          if (!fileUnchanged) {
            staleThumbnailIds.push(id);
          }
        } else {
          indexedNew += 1;
          savedAssetCount += 1;
          savedTotalBytes += sizeBytes;
        }

        const currentThreshold = flushedBatches === 0 ? firstBatchSize : batchSize;
        if (pendingUpserts.length >= currentThreshold) {
          await flushBatch(true);
          if (shouldYield) {
            await yieldToMainThread();
          }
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

  await flushBatch(true);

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

    savedAssetCount = seenPaths.size;
    savedTotalBytes = scannedTotalBytes;

    await db.editorFolders.update(folder.id, {
      lastIndexedAt: Date.now(),
      assetCount: savedAssetCount,
      totalBytes: savedTotalBytes,
      indexStatus: 'complete',
      indexSchemaVersion: EDITOR_INDEX_SCHEMA_VERSION,
      isDungeondraftPack: detectedDungeondraftPack
    });

    emitProgress(true, true, false, removed);
    return {
      folderId: folder.id,
      scannedFiles,
      indexedNew,
      updated,
      skippedUnchanged,
      removed,
      totalAssets: savedAssetCount,
      totalBytes: savedTotalBytes,
      cancelled: false
    };
  }

  // Si se canceló a medias, marcar explícitamente como 'incomplete' con el conteo real guardado
  const currentAssets = await db.editorAssets.where('folderId').equals(folder.id).toArray();
  savedAssetCount = currentAssets.length;
  savedTotalBytes = currentAssets.reduce((acc, a) => acc + (a.sizeBytes || 0), 0);

  await db.editorFolders.update(folder.id, {
    assetCount: savedAssetCount,
    totalBytes: savedTotalBytes,
    indexStatus: 'incomplete'
  });

  emitProgress(true, true, true, 0);
  return {
    folderId: folder.id,
    scannedFiles,
    indexedNew,
    updated,
    skippedUnchanged,
    removed: 0,
    totalAssets: savedAssetCount,
    totalBytes: savedTotalBytes,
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

// ── Gestor global en segundo plano ────────────────────────────────────────────
// Permite salir al tablero ("Volver al tablero") sin cancelar el indexado en curso
// y reengancharse con resultados en vivo al reabrir el Editor de mapas.

export interface BackgroundIndexListeners {
  onProgress?: (progress: IndexProgress | null) => void;
  onBatchFlushed?: (event: IndexBatchFlushedEvent) => void;
  onCompleted?: (folderName: string, result: IndexResult) => void;
  onError?: (folderName: string, errorMessage: string) => void;
}

class LocalIndexingManager {
  private activeFolderId: string | null = null;
  private activeAbortController: AbortController | null = null;
  private activeProgress: IndexProgress | null = null;
  private activePromise: Promise<IndexResult> | null = null;
  private listeners = new Set<BackgroundIndexListeners>();

  public isIndexing(): boolean {
    return this.activeFolderId !== null;
  }

  public isFolderIndexing(folderId: string): boolean {
    return this.activeFolderId === folderId;
  }

  public getActiveFolderIds(): Set<string> {
    return this.activeFolderId ? new Set([this.activeFolderId]) : new Set();
  }

  public getActiveProgress(): IndexProgress | null {
    return this.activeProgress;
  }

  public subscribe(listener: BackgroundIndexListeners): () => void {
    this.listeners.add(listener);
    if (this.activeProgress) {
      listener.onProgress?.(this.activeProgress);
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  public cancelActiveIndex(): void {
    this.activeAbortController?.abort();
  }

  public startFolderIndex(
    folder: Pick<EditorFolderRecord, 'id' | 'name'> & { handle: EditorDirectoryHandleLike },
    options?: {
      yieldBetweenBatches?: boolean;
      firstBatchSize?: number;
      batchSize?: number;
    }
  ): Promise<IndexResult> {
    // Si ya hay un indexado activo de la misma carpeta, devolver la promesa en curso
    if (this.activeFolderId === folder.id && this.activePromise) {
      return this.activePromise;
    }
    // Si hubiera otro indexado distinto en curso, cancelarlo antes de iniciar el nuevo
    if (this.activeAbortController) {
      this.activeAbortController.abort();
    }

    const controller = new AbortController();
    this.activeFolderId = folder.id;
    this.activeAbortController = controller;

    const promise = indexLocalFolder(folder, {
      signal: controller.signal,
      yieldBetweenBatches: options?.yieldBetweenBatches,
      firstBatchSize: options?.firstBatchSize,
      batchSize: options?.batchSize,
      onProgress: (progress) => {
        if (this.activeAbortController !== controller) return;
        this.activeProgress = progress.done ? null : progress;
        for (const l of this.listeners) {
          l.onProgress?.(this.activeProgress);
        }
      },
      onBatchFlushed: (event) => {
        if (this.activeAbortController !== controller) return;
        for (const l of this.listeners) {
          l.onBatchFlushed?.(event);
        }
      }
    })
      .then((res) => {
        if (this.activeAbortController === controller) {
          this.activeFolderId = null;
          this.activeAbortController = null;
          this.activeProgress = null;
          this.activePromise = null;
        }
        for (const l of this.listeners) {
          l.onProgress?.(null);
          l.onCompleted?.(folder.name, res);
        }
        return res;
      })
      .catch((err: any) => {
        if (this.activeAbortController === controller) {
          this.activeFolderId = null;
          this.activeAbortController = null;
          this.activeProgress = null;
          this.activePromise = null;
        }
        const msg = err?.message || String(err);
        for (const l of this.listeners) {
          l.onProgress?.(null);
          l.onError?.(folder.name, msg);
        }
        throw err;
      });

    this.activePromise = promise;
    return promise;
  }
}

export const localIndexingManager = new LocalIndexingManager();
