/**
 * objectAutoWallEngine.ts — "Crear paredes alrededor" para objetos (edificios enteros):
 * - Lee el canal alfa de la imagen del objeto.
 * - Reutiliza el Marching Squares de `caveEngine.ts` para extraer el contorno cerrado.
 * - Simplifica el polígono con Douglas-Peucker (`simplifyClosedLoopDouglasPeucker`).
 * - Aplica posición, giro, escala y espejo del objeto para generar paredes `EditorWallShape`
 *   editables con `solidSegments` de visión/luz, totalmente compatibles con puertas (`portal_place`).
 *
 * 100 % local, sin red ni Supabase.
 */

import type {
  EditorAssetRef,
  EditorObjectInstance,
  EditorPoint2D,
  EditorWallShape
} from '../../types/mapEditor';
import type { EditorDirectoryHandleLike } from './localAssetIndexer';
import { localThumbnailService } from './localThumbnailService';
import {
  extractMarchingSquaresLoops,
  simplifyClosedLoopDouglasPeucker
} from './caveEngine';
import { createEditorWallShape } from './wallAndPortalEngine';

export interface BuildWallsFromObjectAlphaParams {
  object: EditorObjectInstance;
  rgbaData: Uint8ClampedArray | Uint8Array;
  imageWidth: number;
  imageHeight: number;
  wallAssetRef?: EditorAssetRef | null;
  alphaThreshold?: number;
  simplifyTolerancePx?: number;
  wallThicknessPx?: number;
  castShadow?: boolean;
  opacity?: number;
  existingWallsCount?: number;
  /** Si es true (por defecto), mantiene solo contornos significativos (>= 4% del contorno mayor). */
  ignoreTinyIslands?: boolean;
}

function polygonSignedArea(pts: readonly EditorPoint2D[]): number {
  let area = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

function deduplicateCloseVertices(pts: readonly EditorPoint2D[], minDistPx: number): EditorPoint2D[] {
  if (pts.length <= 3) return pts.map((p) => ({ x: p.x, y: p.y }));
  const out: EditorPoint2D[] = [];
  for (const pt of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= minDistPx) {
      out.push({ x: pt.x, y: pt.y });
    }
  }
  if (
    out.length > 3 &&
    Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) < minDistPx
  ) {
    out.pop();
  }
  return out;
}

/**
 * Genera paredes cerradas editables siguiendo el contorno del canal alfa de un objeto,
 * aplicando posición, escala, espejo y giro del objeto en coordenadas del mundo.
 */
export function buildWallsFromObjectAlpha(
  params: BuildWallsFromObjectAlphaParams
): EditorWallShape[] {
  const { object, rgbaData, imageWidth, imageHeight } = params;
  if (!rgbaData || imageWidth < 2 || imageHeight < 2) return [];
  if (rgbaData.length < imageWidth * imageHeight * 4) return [];

  const alphaThreshold = Math.max(1, Math.min(254, params.alphaThreshold ?? 128));

  // Añadir 1 píxel de padding transparente alrededor para garantizar contornos cerrados aunque toque el borde
  const paddedW = imageWidth + 2;
  const paddedH = imageHeight + 2;
  const mask = new Uint8Array(paddedW * paddedH);
  let opaqueCount = 0;

  for (let y = 0; y < imageHeight; y++) {
    const srcRow = y * imageWidth;
    const dstRow = (y + 1) * paddedW + 1;
    for (let x = 0; x < imageWidth; x++) {
      const a = rgbaData[(srcRow + x) * 4 + 3];
      if (a >= alphaThreshold) {
        mask[dstRow + x] = 255;
        opaqueCount++;
      }
    }
  }

  if (opaqueCount < 4) return [];

  // Reutilizar exactamente el Marching Squares de las cuevas
  const rawLoops = extractMarchingSquaresLoops(mask, paddedW, paddedH, 128);
  if (rawLoops.length === 0) return [];

  const displayW = Math.max(8, (object.baseWidthPx || imageWidth) * (object.scale || 1));
  const displayH = Math.max(8, (object.baseHeightPx || imageHeight) * (object.scale || 1));
  const flipX = object.flipX ? -1 : 1;
  const flipY = object.flipY ? -1 : 1;
  const cos = Math.cos(object.rotationRad || 0);
  const sin = Math.sin(object.rotationRad || 0);

  const toWorldPoint = (mx: number, my: number): EditorPoint2D => {
    // En Marching Squares, el píxel de imagen x ocupa el índice padded (x + 1),
    // con aristas en (x + 0.5) y (x + 1.5); restar 0.5 alinea exactamente con [0 .. imageWidth]
    const nx = (mx - 0.5) / imageWidth - 0.5;
    const ny = (my - 0.5) / imageHeight - 0.5;
    const lx = nx * displayW * flipX;
    const ly = ny * displayH * flipY;
    return {
      x: object.x + lx * cos - ly * sin,
      y: object.y + lx * sin + ly * cos
    };
  };

  const defaultTol = Math.max(6, Math.min(24, Math.min(displayW, displayH) * 0.025));
  const tolPx = params.simplifyTolerancePx ?? defaultTol;

  const worldCandidates = rawLoops
    .map((loop) => {
      const worldLoop = loop.map((p) => toWorldPoint(p.x, p.y));
      const area = Math.abs(polygonSignedArea(worldLoop));
      return { worldLoop, area };
    })
    .filter((c) => c.area >= 120)
    .sort((a, b) => b.area - a.area);

  if (worldCandidates.length === 0) return [];

  const largestArea = worldCandidates[0].area;
  const ignoreTiny = params.ignoreTinyIslands !== false;
  const kept = ignoreTiny
    ? worldCandidates.filter((c) => c.area >= largestArea * 0.04)
    : worldCandidates;

  const hasWallTex = Boolean(
    params.wallAssetRef && params.wallAssetRef.folderId?.trim() && params.wallAssetRef.relativePath?.trim()
  );
  const wallAssetRef: EditorAssetRef = hasWallTex
    ? {
        folderId: params.wallAssetRef!.folderId,
        relativePath: params.wallAssetRef!.relativePath,
        ...(params.wallAssetRef!.name ? { name: params.wallAssetRef!.name } : {})
      }
    : { folderId: '', relativePath: '' };

  const thicknessPx = params.wallThicknessPx ?? 24;
  const castShadow = params.castShadow ?? false;
  const opacity = params.opacity ?? (hasWallTex ? 0.92 : 0.45);
  const baseZ = params.existingWallsCount ?? 0;

  const walls: EditorWallShape[] = [];
  for (let i = 0; i < kept.length; i++) {
    const simplified = deduplicateCloseVertices(
      simplifyClosedLoopDouglasPeucker(kept[i].worldLoop, tolPx),
      Math.max(4, tolPx * 0.5)
    );
    if (simplified.length < 3) continue;

    walls.push(
      createEditorWallShape({
        points: simplified,
        closed: true,
        assetRef: wallAssetRef,
        thicknessPx,
        castShadow,
        opacity,
        zIndex: baseZ + walls.length
      })
    );
  }

  return walls;
}

/**
 * Lee los píxeles RGBA de una imagen de objeto local (escalada a máx `maxDim` px de lado)
 * mediante un canvas offscreen para alimentar `buildWallsFromObjectAlpha`.
 */
export async function readLocalObjectImageRgba(
  assetRef: EditorAssetRef,
  folderHandles: Readonly<Record<string, EditorDirectoryHandleLike | undefined>>,
  maxDim = 256
): Promise<{ rgbaData: Uint8ClampedArray; width: number; height: number } | null> {
  if (typeof document === 'undefined' || !assetRef.folderId || !assetRef.relativePath) return null;
  const dirHandle = folderHandles[assetRef.folderId];
  if (!dirHandle) return null;

  const fileHandle = await localThumbnailService.resolveFileHandle(
    assetRef.folderId,
    dirHandle,
    assetRef.relativePath
  );
  if (!fileHandle) return null;

  const file = await fileHandle.getFile();
  if (!(file instanceof Blob)) return null;

  let source: CanvasImageSource | null = null;
  let naturalW = 0;
  let naturalH = 0;
  let cleanup: (() => void) | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(file);
      source = bmp;
      naturalW = bmp.width;
      naturalH = bmp.height;
      cleanup = () => {
        try {
          bmp.close();
        } catch {
          // ignore
        }
      };
    } else if (typeof Image !== 'undefined') {
      const url = URL.createObjectURL(file);
      cleanup = () => URL.revokeObjectURL(url);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      source = img;
      naturalW = img.naturalWidth || img.width;
      naturalH = img.naturalHeight || img.height;
    }

    if (!source || naturalW < 2 || naturalH < 2) return null;

    const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
    const width = Math.max(4, Math.round(naturalW * scale));
    const height = Math.max(4, Math.round(naturalH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
    const imgData = ctx.getImageData(0, 0, width, height);
    return { rgbaData: imgData.data, width, height };
  } catch {
    return null;
  } finally {
    cleanup?.();
  }
}
