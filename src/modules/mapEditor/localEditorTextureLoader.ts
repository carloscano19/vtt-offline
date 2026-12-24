/**
 * localEditorTextureLoader.ts — Carga bajo demanda de texturas locales a resolución completa
 * para PixiJS (con modo `repeat` sin costuras) desde carpetas conectadas por File System Access API.
 *
 * Nunca toca Supabase ni la Biblioteca del juego. Incluye caché LRU en memoria con limpieza automática.
 */

import { Texture } from 'pixi.js';
import { destroyTextureSafe } from '../../pixi/utils/safeDestroy';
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
  private rgbaCache = new Map<string, { rgba: Uint8ClampedArray; width: number; height: number }>();
  private rgbaInFlight = new Map<
    string,
    Promise<{ rgba: Uint8ClampedArray; width: number; height: number } | null>
  >();

  public makeKey(ref: EditorAssetRef, variant: 'tile' | 'path' | 'sprite' = 'tile'): string {
    return `${variant}::${ref.folderId}::${ref.relativePath}`;
  }

  public getCachedTextureSync(
    ref: EditorAssetRef | null | undefined,
    variant: 'tile' | 'path' | 'sprite' = 'tile'
  ): Texture | null {
    if (!ref) return null;
    const key = this.makeKey(ref, variant);
    const existing = this.cache.get(key);
    if (!existing) return null;
    // Refrescar LRU
    this.cache.delete(key);
    this.cache.set(key, existing);
    return existing.texture;
  }

  public async loadPathTexture(
    ref: EditorAssetRef | null | undefined,
    folderHandles: Record<string, EditorDirectoryHandleLike | undefined>
  ): Promise<Texture | null> {
    return this.loadSeamlessTexture(ref, folderHandles, 'path');
  }

  public async loadPortalTexture(
    ref: EditorAssetRef | null | undefined,
    folderHandles: Record<string, EditorDirectoryHandleLike | undefined>
  ): Promise<Texture | null> {
    return this.loadSeamlessTexture(ref, folderHandles, 'sprite');
  }

  public async loadSeamlessTexture(
    ref: EditorAssetRef | null | undefined,
    folderHandles: Record<string, EditorDirectoryHandleLike | undefined>,
    variant: 'tile' | 'path' | 'sprite' = 'tile'
  ): Promise<Texture | null> {
    if (!ref || !ref.folderId || !ref.relativePath) return null;

    const cached = this.getCachedTextureSync(ref, variant);
    if (cached) return cached;

    const key = this.makeKey(ref, variant);
    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const handle = folderHandles[ref.folderId];
    if (!handle) return null;

    const task = (async (): Promise<Texture | null> => {
      try {
        const file = await localThumbnailService.resolveFileBlob(
          ref.folderId,
          handle,
          ref.relativePath
        );
        if (!file) return null;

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

        // Terreno/patrones: repeat en ambos ejes; caminos/paredes: repeat en U y clamp en V; sprites (portales): clamp en ambos ejes
        try {
          if (tex.source && tex.source.style) {
            if (variant === 'path') {
              tex.source.style.addressModeU = 'repeat';
              tex.source.style.addressModeV = 'clamp-to-edge';
            } else if (variant === 'sprite') {
              tex.source.style.addressModeU = 'clamp-to-edge';
              tex.source.style.addressModeV = 'clamp-to-edge';
            } else {
              tex.source.style.addressMode = 'repeat';
            }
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
    destroyTextureSafe(entry.texture, true);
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

  public getCachedRgbaSamplerSync(
    ref: EditorAssetRef | null | undefined
  ): { rgba: Uint8ClampedArray; width: number; height: number } | null {
    if (!ref || !ref.folderId || !ref.relativePath) return null;
    const key = `rgba::${ref.folderId}::${ref.relativePath}`;
    return this.rgbaCache.get(key) ?? null;
  }

  public async loadRgbaSampler(
    ref: EditorAssetRef | null | undefined,
    folderHandles: Record<string, EditorDirectoryHandleLike | undefined>,
    maxDim = 256
  ): Promise<{ rgba: Uint8ClampedArray; width: number; height: number } | null> {
    if (!ref || !ref.folderId || !ref.relativePath || typeof document === 'undefined') return null;
    const key = `rgba::${ref.folderId}::${ref.relativePath}`;
    const cached = this.rgbaCache.get(key);
    if (cached) return cached;
    const pending = this.rgbaInFlight.get(key);
    if (pending) return pending;

    const handle = folderHandles[ref.folderId];
    if (!handle) return null;

    const task = (async () => {
      let objectUrl: string | null = null;
      try {
        const file = await localThumbnailService.resolveFileBlob(
          ref.folderId,
          handle,
          ref.relativePath
        );
        if (!file) return null;
        objectUrl = URL.createObjectURL(file);
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Image load failed'));
          el.src = objectUrl!;
        });
        const nw = img.naturalWidth || img.width;
        const nh = img.naturalHeight || img.height;
        if (nw <= 0 || nh <= 0) return null;
        const scale = Math.min(1, maxDim / Math.max(nw, nh));
        const cw = Math.max(8, Math.round(nw * scale));
        const ch = Math.max(8, Math.round(nh * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0, cw, ch);
        const imgData = ctx.getImageData(0, 0, cw, ch);
        const entry = { rgba: imgData.data, width: cw, height: ch };
        this.rgbaCache.set(key, entry);
        return entry;
      } catch {
        return null;
      } finally {
        if (objectUrl) {
          try {
            URL.revokeObjectURL(objectUrl);
          } catch {
            // ignore
          }
        }
        this.rgbaInFlight.delete(key);
      }
    })();

    this.rgbaInFlight.set(key, task);
    return task;
  }

  public clearFolderCache(folderId: string): void {
    const marker = `::${folderId}::`;
    for (const [key, entry] of Array.from(this.cache.entries())) {
      if (key.includes(marker)) {
        this.cache.delete(key);
        this.disposeEntry(entry);
      }
    }
    for (const key of Array.from(this.inFlight.keys())) {
      if (key.includes(marker)) {
        this.inFlight.delete(key);
      }
    }
    for (const key of Array.from(this.rgbaCache.keys())) {
      if (key.includes(marker)) {
        this.rgbaCache.delete(key);
      }
    }
    for (const key of Array.from(this.rgbaInFlight.keys())) {
      if (key.includes(marker)) {
        this.rgbaInFlight.delete(key);
      }
    }
  }

  public clearAll(): void {
    for (const entry of this.cache.values()) {
      this.disposeEntry(entry);
    }
    this.cache.clear();
    this.rgbaCache.clear();
  }
}

export const localEditorTextureLoader = new LocalEditorTextureLoader();
