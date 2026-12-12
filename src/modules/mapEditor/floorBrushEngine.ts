/**
 * floorBrushEngine.ts — Motor puro del Pincel libre de Suelos (Nivel 3):
 * - Pinta texturas de suelo encima del terreno (o del fondo negro de mazmorra) con bordes suaves.
 * - Múltiples texturas conviven en capas de mezcla (Uint8Array) y se funden suavemente entre sí.
 * - Clic derecho o Alt+arrastrar borra las capas de suelo para revelar el terreno o fondo inferior.
 * - 100 % puro, local, sin DOM, PixiJS ni Supabase.
 */

import type {
  EditorAssetRef,
  EditorFloorBrushData,
  EditorFloorBrushLayer,
  EditorMapRecord
} from '../../types/mapEditor';
import { computeTerrainMaskDimensions, sanitizeAssetRef } from './editorMapStorage';
import type { DirtyMaskRect } from './terrainBrushEngine';

export interface FloorBrushStampParams {
  cx: number;
  cy: number;
  radiusMaskPx: number;
  layerIndex: number;
  hardness: number; // 0..1
  opacity: number; // 0.05..1
  mode: 'paint' | 'erase';
}

export interface FloorBrushStrokeParams {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  radiusMaskPx: number;
  layerIndex: number;
  hardness: number;
  opacity: number;
  mode: 'paint' | 'erase';
}

export function createEmptyFloorBrushData(cols: number, rows: number): EditorFloorBrushData {
  const { maskWidth, maskHeight } = computeTerrainMaskDimensions(cols, rows);
  return {
    maskWidth,
    maskHeight,
    layers: []
  };
}

export function cloneFloorBrushData(
  data: EditorFloorBrushData | undefined,
  cols: number,
  rows: number
): EditorFloorBrushData {
  if (!data || !data.maskWidth || !data.maskHeight) {
    return createEmptyFloorBrushData(cols, rows);
  }
  const total = data.maskWidth * data.maskHeight;
  const layers: EditorFloorBrushLayer[] = [];
  for (const layer of data.layers || []) {
    const cleanRef = sanitizeAssetRef(layer.assetRef);
    if (!cleanRef) continue;
    const buf =
      layer.mask && layer.mask.length === total ? new Uint8Array(layer.mask) : new Uint8Array(total);
    layers.push({
      id: layer.id || `fb_${cleanRef.folderId}_${cleanRef.relativePath}`,
      assetRef: cleanRef,
      scale: Number.isFinite(layer.scale) && layer.scale > 0 ? layer.scale : 1,
      mask: buf
    });
  }
  return {
    maskWidth: data.maskWidth,
    maskHeight: data.maskHeight,
    layers
  };
}

export function worldToFloorMaskCoords(
  worldX: number,
  worldY: number,
  cols: number,
  rows: number,
  pixelsPerGrid: number,
  maskWidth: number,
  maskHeight: number
): { mx: number; my: number } {
  const mapW = Math.max(1, cols * pixelsPerGrid);
  const mapH = Math.max(1, rows * pixelsPerGrid);
  return {
    mx: (worldX / mapW) * maskWidth,
    my: (worldY / mapH) * maskHeight
  };
}

/**
 * Busca o crea la capa de pincel de suelo correspondiente a `assetRef` y devuelve su índice.
 */
export function ensureFloorBrushLayer(
  data: EditorFloorBrushData,
  assetRef: EditorAssetRef,
  scale = 1
): number {
  const existingIdx = data.layers.findIndex(
    (l) => l.assetRef.folderId === assetRef.folderId && l.assetRef.relativePath === assetRef.relativePath
  );
  if (existingIdx >= 0) {
    if (Number.isFinite(scale) && scale > 0) {
      data.layers[existingIdx].scale = scale;
    }
    return existingIdx;
  }

  const total = Math.max(1, data.maskWidth * data.maskHeight);
  const cleanRef: EditorAssetRef = {
    folderId: assetRef.folderId,
    relativePath: assetRef.relativePath,
    ...(assetRef.name ? { name: assetRef.name } : {})
  };
  data.layers.push({
    id: `fb_${Date.now()}_${data.layers.length}_${Math.random().toString(36).slice(2, 6)}`,
    assetRef: cleanRef,
    scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
    mask: new Uint8Array(total)
  });
  return data.layers.length - 1;
}

/**
 * Aplica una huella circular con borde suave en `floorBrush`.
 * - `mode: 'paint'` sube el peso de `layerIndex` y reduce el resto de capas de suelo.
 * - `mode: 'erase'` borra suavemente todas las capas de suelo revelando el terreno/fondo inferior.
 */
export function applyFloorBrushStamp(
  data: EditorFloorBrushData,
  params: FloorBrushStampParams
): DirtyMaskRect | null {
  const { maskWidth, maskHeight, layers } = data;
  if (maskWidth <= 0 || maskHeight <= 0 || layers.length === 0) return null;

  const radius = Math.max(0.5, params.radiusMaskPx);
  const hardness = Math.max(0, Math.min(1, params.hardness));
  const opacity = Math.max(0.05, Math.min(1, params.opacity));

  const minX = Math.max(0, Math.floor(params.cx - radius));
  const maxX = Math.min(maskWidth - 1, Math.ceil(params.cx + radius));
  const minY = Math.max(0, Math.floor(params.cy - radius));
  const maxY = Math.min(maskHeight - 1, Math.ceil(params.cy + radius));
  if (minX > maxX || minY > maxY) return null;

  const isErasing = params.mode === 'erase';
  const targetLayer = !isErasing ? layers[params.layerIndex] : null;
  if (!isErasing && !targetLayer) return null;

  const innerR = radius * (0.04 + hardness * 0.88);
  const falloffSpan = Math.max(1e-4, radius - innerR);
  let modified = false;

  for (let y = minY; y <= maxY; y++) {
    const dy = y + 0.5 - params.cy;
    const rowOffset = y * maskWidth;
    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - params.cx;
      const dist = Math.hypot(dx, dy);
      if (dist > radius) continue;

      let falloff = 1;
      if (dist > innerR) {
        const t = Math.max(0, Math.min(1, (radius - dist) / falloffSpan));
        falloff = t * t * (3 - 2 * t);
      }

      const strength = falloff * opacity;
      if (strength <= 0.001) continue;
      const idx = rowOffset + x;

      if (isErasing) {
        for (let i = 0; i < layers.length; i++) {
          const buf = layers[i].mask;
          const prev = buf[idx];
          if (prev > 0) {
            const next = Math.max(0, Math.round(prev * (1 - strength)));
            if (next !== prev) {
              buf[idx] = next;
              modified = true;
            }
          }
        }
      } else if (targetLayer) {
        const prev = targetLayer.mask[idx];
        const next = Math.min(255, Math.round(prev + (255 - prev) * strength));
        if (next !== prev) {
          targetLayer.mask[idx] = next;
          modified = true;
        }
        for (let i = 0; i < layers.length; i++) {
          if (i === params.layerIndex) continue;
          const other = layers[i].mask;
          const oPrev = other[idx];
          if (oPrev > 0) {
            const oNext = Math.max(0, Math.round(oPrev * (1 - strength)));
            if (oNext !== oPrev) {
              other[idx] = oNext;
              modified = true;
            }
          }
        }
      }
    }
  }

  return modified ? { minX, minY, maxX, maxY } : null;
}

export function applyFloorBrushStroke(
  data: EditorFloorBrushData,
  params: FloorBrushStrokeParams
): DirtyMaskRect | null {
  const dx = params.x1 - params.x0;
  const dy = params.y1 - params.y0;
  const dist = Math.hypot(dx, dy);
  const spacing = Math.max(0.75, params.radiusMaskPx * 0.25);
  const steps = Math.max(1, Math.ceil(dist / spacing));

  let dirty: DirtyMaskRect | null = null;
  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 1 : i / steps;
    const rect = applyFloorBrushStamp(data, {
      cx: params.x0 + dx * t,
      cy: params.y0 + dy * t,
      radiusMaskPx: params.radiusMaskPx,
      layerIndex: params.layerIndex,
      hardness: params.hardness,
      opacity: params.opacity,
      mode: params.mode
    });
    if (rect) {
      if (!dirty) {
        dirty = { ...rect };
      } else {
        dirty.minX = Math.min(dirty.minX, rect.minX);
        dirty.minY = Math.min(dirty.minY, rect.minY);
        dirty.maxX = Math.max(dirty.maxX, rect.maxX);
        dirty.maxY = Math.max(dirty.maxY, rect.maxY);
      }
    }
  }

  return dirty;
}

export function hasPaintedFloorBrushPixels(data: EditorFloorBrushData | undefined): boolean {
  if (!data || !data.layers || data.layers.length === 0) return false;
  for (const layer of data.layers) {
    const buf = layer.mask;
    if (!buf) continue;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] > 8) return true;
    }
  }
  return false;
}

/**
 * Devuelve true si el mapa tiene al menos una zona de suelo pintado
 * (pincel de suelos, patrones/salas, casillas de suelo o cuevas).
 * En modo mazmorra (fondo vacío), la cuadrícula solo se muestra sobre estas zonas.
 */
export function hasAnyPaintedFloorArea(
  doc: Pick<EditorMapRecord, 'floorBrush' | 'floorPatterns' | 'floorTiles' | 'caves'>
): boolean {
  if (hasPaintedFloorBrushPixels(doc.floorBrush)) return true;
  if ((doc.floorPatterns || []).some((p) => p.points && p.points.length >= 3)) return true;
  if ((doc.floorTiles || []).length > 0) return true;
  if ((doc.caves?.contours || []).some((loop) => loop.length >= 3)) return true;
  return false;
}
