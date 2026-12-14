/**
 * localThumbnailService.ts — Generación perezosa (bajo demanda) y caché en IndexedDB
 * de miniaturas (~128 px) usando `createImageBitmap`, más carga de vista previa a resolución real.
 *
 * Incluye caché LRU de object URLs en memoria para evitar fugas de memoria al navegar por 100.000+ assets.
 * Nunca toca Supabase ni la Biblioteca del juego.
 */

import { db, EditorAssetRecord } from '../../db/dexie';
import type { EditorDirectoryHandleLike, EditorFileHandleLike } from './localAssetIndexer';
import {
  clearPckIndexCache,
  getOrParseCachedPckIndex,
  parsePckVirtualPath,
  readPckEntryAsBlob
} from './pckPackReader';

export const THUMBNAIL_MAX_SIZE = 128;
const MAX_OBJECT_URL_CACHE = 450;
const MAX_CONCURRENT_DECODES = 4;

export interface ResolvedThumbnail {
  url: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
}

export interface FullAssetPreview {
  url: string;
  width: number;
  height: number;
  sizeBytes: number;
  revoke: () => void;
}

class LocalThumbnailService {
  // LRU simple basado en orden de inserción de Map
  private objectUrlCache = new Map<string, ResolvedThumbnail>();
  private inFlight = new Map<string, Promise<ResolvedThumbnail | null>>();
  private dirHandleCache = new Map<string, EditorDirectoryHandleLike>();
  private activeDecodes = 0;
  private decodeQueue: Array<() => void> = [];

  private acquireDecodeSlot(): Promise<void> {
    if (this.activeDecodes < MAX_CONCURRENT_DECODES) {
      this.activeDecodes += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.decodeQueue.push(() => {
        this.activeDecodes += 1;
        resolve();
      });
    });
  }

  private releaseDecodeSlot(): void {
    this.activeDecodes = Math.max(0, this.activeDecodes - 1);
    const next = this.decodeQueue.shift();
    if (next) next();
  }

  private putCachedUrl(assetId: string, entry: ResolvedThumbnail): void {
    if (this.objectUrlCache.has(assetId)) {
      this.objectUrlCache.delete(assetId);
    }
    this.objectUrlCache.set(assetId, entry);

    while (this.objectUrlCache.size > MAX_OBJECT_URL_CACHE) {
      const oldestKey = this.objectUrlCache.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.objectUrlCache.get(oldestKey);
      this.objectUrlCache.delete(oldestKey);
      if (oldest?.url) {
        try {
          URL.revokeObjectURL(oldest.url);
        } catch {
          // ignore
        }
      }
    }
  }

  public getCachedThumbnailSync(assetId: string): ResolvedThumbnail | null {
    const existing = this.objectUrlCache.get(assetId);
    if (!existing) return null;
    // Refrescar posición LRU
    this.objectUrlCache.delete(assetId);
    this.objectUrlCache.set(assetId, existing);
    return existing;
  }

  public clearFolderCache(folderId: string): void {
    const prefix = `${folderId}::`;
    for (const key of Array.from(this.dirHandleCache.keys())) {
      if (key.startsWith(prefix)) {
        this.dirHandleCache.delete(key);
      }
    }
    clearPckIndexCache(folderId);
  }

  public clearMemoryCache(): void {
    for (const entry of this.objectUrlCache.values()) {
      try {
        URL.revokeObjectURL(entry.url);
      } catch {
        // ignore
      }
    }
    this.objectUrlCache.clear();
    this.dirHandleCache.clear();
    clearPckIndexCache();
  }

  /**
   * Resuelve el FileHandle de un archivo a partir del handle raíz de la carpeta y su ruta relativa.
   */
  public async resolveFileHandle(
    folderId: string,
    rootHandle: EditorDirectoryHandleLike,
    relativePath: string
  ): Promise<EditorFileHandleLike | null> {
    if (!rootHandle || typeof rootHandle.getFileHandle !== 'function') return null;

    const parts = relativePath.replace(/\\/g, '/').split('/').filter(Boolean);
    if (parts.length === 0) return null;
    const fileName = parts[parts.length - 1];
    const dirParts = parts.slice(0, -1);

    let currentDir = rootHandle;
    let accumPath = '';

    for (const seg of dirParts) {
      accumPath = accumPath ? `${accumPath}/${seg}` : seg;
      const cacheKey = `${folderId}::${accumPath}`;
      const cached = this.dirHandleCache.get(cacheKey);
      if (cached) {
        currentDir = cached;
        continue;
      }
      if (typeof currentDir.getDirectoryHandle !== 'function') return null;
      try {
        const nextDir = await currentDir.getDirectoryHandle(seg);
        this.dirHandleCache.set(cacheKey, nextDir);
        currentDir = nextDir;
      } catch {
        return null;
      }
    }

    if (typeof currentDir.getFileHandle !== 'function') return null;
    try {
      return await currentDir.getFileHandle(fileName);
    } catch {
      return null;
    }
  }

  /**
   * Resuelve el `Blob` de un asset local bajo demanda:
   * - Si es un archivo normal en disco, lee su `FileHandle`.
   * - Si es una ruta virtual dentro de un `.dungeondraft_pack` (`pack.dungeondraft_pack!textures/...`),
   *   lee únicamente el rango exacto del archivo incrustado mediante `File.slice(offset, offset + size)`.
   */
  public async resolveFileBlob(
    folderId: string,
    rootHandle: EditorDirectoryHandleLike,
    relativePath: string
  ): Promise<Blob | null> {
    if (!rootHandle || !relativePath) return null;

    const pckRef = parsePckVirtualPath(relativePath);
    if (pckRef) {
      const pckHandle = await this.resolveFileHandle(folderId, rootHandle, pckRef.pckRelativePath);
      if (!pckHandle) return null;
      const pckFile = await pckHandle.getFile();
      if (!(pckFile instanceof Blob) && typeof pckFile?.slice !== 'function') return null;

      const cacheKey = `${folderId}::${pckRef.pckRelativePath}::${pckFile.size}::${pckFile.lastModified || 0}`;
      const pckIndex = await getOrParseCachedPckIndex(cacheKey, pckFile as Blob);
      if (!pckIndex) return null;

      const entry = pckIndex.byNormalizedPath.get(pckRef.internalPath);
      if (!entry) return null;
      return readPckEntryAsBlob(pckFile as Blob, entry);
    }

    const fileHandle = await this.resolveFileHandle(folderId, rootHandle, relativePath);
    if (!fileHandle) return null;
    const file = await fileHandle.getFile();
    return file instanceof Blob ? file : null;
  }

  /**
   * Devuelve la miniatura desde memoria, IndexedDB o generándola bajo demanda (128 px) con `createImageBitmap`.
   */
  public async getOrCreateThumbnail(
    asset: EditorAssetRecord,
    folderHandle: EditorDirectoryHandleLike | null | undefined
  ): Promise<ResolvedThumbnail | null> {
    const mem = this.getCachedThumbnailSync(asset.id);
    if (mem) return mem;

    const existingPromise = this.inFlight.get(asset.id);
    if (existingPromise) return existingPromise;

    const task = (async (): Promise<ResolvedThumbnail | null> => {
      try {
        // 1. Buscar en caché persistente IndexedDB (`editorThumbnails`)
        const cachedDb = await db.editorThumbnails.get(asset.id);
        if (cachedDb && cachedDb.blob && cachedDb.lastModified === asset.lastModified) {
          const url = URL.createObjectURL(cachedDb.blob);
          const resolved: ResolvedThumbnail = {
            url,
            width: cachedDb.width,
            height: cachedDb.height,
            sourceWidth: cachedDb.sourceWidth,
            sourceHeight: cachedDb.sourceHeight
          };
          this.putCachedUrl(asset.id, resolved);
          return resolved;
        }

        // 2. Si no está cacheada (o el archivo cambió), generar desde disco local bajo demanda
        if (!folderHandle) return null;

        await this.acquireDecodeSlot();
        try {
          const file = await this.resolveFileBlob(
            asset.folderId,
            folderHandle,
            asset.relativePath
          );
          if (!file) return null;

          const generated = await this.generateThumbnailBlob(file);
          if (!generated) return null;

          await db.editorThumbnails.put({
            assetId: asset.id,
            blob: generated.blob,
            width: generated.width,
            height: generated.height,
            sourceWidth: generated.sourceWidth,
            sourceHeight: generated.sourceHeight,
            lastModified: asset.lastModified,
            updatedAt: Date.now()
          });

          // Guardar dimensiones reales descubiertas en editorAssets si faltaban
          if (!asset.width || !asset.height) {
            db.editorAssets
              .update(asset.id, {
                width: generated.sourceWidth,
                height: generated.sourceHeight
              })
              .catch(() => {});
          }

          const url = URL.createObjectURL(generated.blob);
          const resolved: ResolvedThumbnail = {
            url,
            width: generated.width,
            height: generated.height,
            sourceWidth: generated.sourceWidth,
            sourceHeight: generated.sourceHeight
          };
          this.putCachedUrl(asset.id, resolved);
          return resolved;
        } finally {
          this.releaseDecodeSlot();
        }
      } catch {
        return null;
      } finally {
        this.inFlight.delete(asset.id);
      }
    })();

    this.inFlight.set(asset.id, task);
    return task;
  }

  private async generateThumbnailBlob(file: Blob): Promise<{
    blob: Blob;
    width: number;
    height: number;
    sourceWidth: number;
    sourceHeight: number;
  } | null> {
    if (typeof createImageBitmap !== 'function') {
      return null;
    }

    // Decodificar imagen original para conocer dimensiones exactas y escalar limpiamente a <=128px
    const fullBitmap = await createImageBitmap(file);
    try {
      const sourceWidth = fullBitmap.width;
      const sourceHeight = fullBitmap.height;
      if (sourceWidth <= 0 || sourceHeight <= 0) return null;

      const scale = Math.min(1, THUMBNAIL_MAX_SIZE / Math.max(sourceWidth, sourceHeight));
      const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
      const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

      let thumbBlob: Blob | null = null;

      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(targetWidth, targetHeight);
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'medium';
        ctx.drawImage(fullBitmap, 0, 0, targetWidth, targetHeight);
        thumbBlob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.78 });
      } else if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'medium';
        ctx.drawImage(fullBitmap, 0, 0, targetWidth, targetHeight);
        thumbBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/webp', 0.78)
        );
      }

      if (!thumbBlob) return null;
      return {
        blob: thumbBlob,
        width: targetWidth,
        height: targetHeight,
        sourceWidth,
        sourceHeight
      };
    } finally {
      fullBitmap.close();
    }
  }

  /**
   * Carga la vista previa a resolución real desde el archivo local junto con sus dimensiones exactas.
   */
  public async loadFullPreview(
    asset: EditorAssetRecord,
    folderHandle: EditorDirectoryHandleLike | null | undefined
  ): Promise<FullAssetPreview | null> {
    if (!folderHandle) return null;
    try {
      const file = await this.resolveFileBlob(
        asset.folderId,
        folderHandle,
        asset.relativePath
      );
      if (!file) return null;

      let width = asset.width || 0;
      let height = asset.height || 0;

      if ((!width || !height) && typeof createImageBitmap === 'function') {
        const bmp = await createImageBitmap(file);
        width = bmp.width;
        height = bmp.height;
        bmp.close();
        if (width > 0 && height > 0) {
          db.editorAssets.update(asset.id, { width, height }).catch(() => {});
        }
      }

      const url = URL.createObjectURL(file);
      return {
        url,
        width,
        height,
        sizeBytes: file.size,
        revoke: () => {
          try {
            URL.revokeObjectURL(url);
          } catch {
            // ignore
          }
        }
      };
    } catch {
      return null;
    }
  }
}

export const localThumbnailService = new LocalThumbnailService();
