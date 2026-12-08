/**
 * localEditorTextureLoader.ts — Carga bajo demanda de texturas locales a resolución completa
 * para PixiJS (con modo `repeat` sin costuras) desde carpetas conectadas por File System Access API.
 *
 * Nunca toca Supabase ni la Biblioteca del juego. Incluye caché LRU en memoria con limpieza automática.
 */

import { Texture } from 'pixi.js';
import type { EditorAssetRef } from '../../types/mapEditor';
import type { EditorDirectoryHandleLike } from './localAssetIndexer';
import { localThumbnailService } from './localThumbnailService';

const MAX_LOADED_EDITOR_TEXTURES = 64;

interface CachedTextureEntry {
  texture: Texture;
  bitmap?: ImageBitmap;
  objectUrl?: string;
}

class LocalEditorTextureLoader {
  private cache = new Map<string, CachedTextureEntry>();
  private inFlight = new Map<string, Promise<Texture | null>>();

  public makeKey(ref: EditorAssetRef): string {
    return `${ref.folderId}::${ref.relativePath}`;
  }

  public getCachedTextureSync(ref: EditorAssetRef | null | undefined): Texture | null {
    if (!ref) return null;
    const key = this.makeKey(ref);
    const existing = this.cache.get(key);
    if (!existing) return null;
    // Refrescar LRU
    this.cache.delete(key);
    this.cache.set(key, existing);
    return existing.texture;
  }

  public async loadSeamlessTexture(
    ref: EditorAssetRef | null | undefined,
    folderHandles: Record<string, EditorDirectoryHandleLike | undefined>
  ): Promise<Texture | null> {
    if (!ref || !ref.folderId || !ref.relativePath) return null;

    const cached = this.getCachedTextureSync(ref);
    if (cached) return cached;

    const key = this.makeKey(ref);
    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const handle = folderHandles[ref.folderId];
    if (!handle) return null;

    const task = (async (): Promise<Texture | null> => {
      try {
        const fileHandle = await localThumbnailService.resolveFileHandle(
          ref.folderId,
          handle,
          ref.relativePath
        );
        if (!fileHandle) return null;

        const file = await fileHandle.getFile();
        if (!(file instanceof Blob)) return null;

        let tex: Texture | null = null;
        let bitmap: ImageBitmap | undefined;
        let objectUrl: string | undefined;

        if (typeof createImageBitmap === 'function') {
          bitmap = await createImageBitmap(file);
          tex = Texture.from(bitmap);
        } else if (typeof Image !== 'undefined') {
          objectUrl = URL.createObjectURL(file);
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Image load error'));
            el.src = objectUrl!;
          });
          tex = Texture.from(img);
        }

        if (!tex) return null;

        // Habilitar repetición sin costuras en mosaico para TilingSprite
        try {
          if (tex.source && tex.source.style) {
            tex.source.style.addressMode = 'repeat';
            tex.source.style.scaleMode = 'linear';
          }
        } catch {
          // ignore style fallback
        }

        this.putCached(key, { texture: tex, bitmap, objectUrl });
        return tex;
      } catch {
        return null;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, task);
    return task;
  }

  private putCached(key: string, entry: CachedTextureEntry): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    }
    this.cache.set(key, entry);

    while (this.cache.size > MAX_LOADED_EDITOR_TEXTURES) {
      const oldestKey = this.cache.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      this.disposeEntry(oldest);
    }
  }

  private disposeEntry(entry?: CachedTextureEntry): void {
    if (!entry) return;
    try {
      entry.texture.destroy(true);
    } catch {
      // ignore
    }
    try {
      entry.bitmap?.close();
    } catch {
      // ignore
    }
    if (entry.objectUrl) {
      try {
        URL.revokeObjectURL(entry.objectUrl);
      } catch {
        // ignore
      }
    }
  }

  public clearAll(): void {
    for (const entry of this.cache.values()) {
      this.disposeEntry(entry);
    }
    this.cache.clear();
  }
}

export const localEditorTextureLoader = new LocalEditorTextureLoader();
