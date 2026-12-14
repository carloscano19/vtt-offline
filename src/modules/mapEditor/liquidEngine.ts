/**
 * liquidEngine.ts — Motor puro de Líquidos estilo Dungeondraft / Forgotten Adventures (Nivel 6):
 * - Forma con BORDE NÍTIDO (antialiasing de ~1 px en el contorno, sin difuminado ancho).
 * - Línea de orilla oscura de ~2-4 px siguiendo todo el contorno.
 * - Relleno de color plano (agua `#3a8fc4`) con franja interior más clara de ~0,3 casillas
 *   pegada a la orilla (aguas poco profundas).
 * - Encima: patrón sutil de ondas y textura ligera de superficie, con opacidad uniforme ~85 %.
 * - El pincel suma o resta sobre una máscara binaria que solo se suaviza en el contorno.
 *
 * 100 % puro y local (sin DOM, PixiJS ni red).
 */

import type {
  EditorAssetRef,
  EditorLiquidData,
  EditorLiquidFillMode,
  EditorLiquidPlacement,
  EditorLiquidType,
  SolidSegment
} from '../../types/mapEditor';
import type { DirtyMaskRect } from './terrainBrushEngine';

export const LIQUID_TYPES: readonly EditorLiquidType[] = [
  'water',
  'lava',
  'acid',
  'quicksand'
];

export interface LiquidTypePreset {
  type: EditorLiquidType;
  label: string;
  description: string;
  swatchHex: string;
  /** Línea de orilla oscura de 2-4 px siguiendo el contorno nítido. */
  outlineRgb: [number, number, number];
  /** Franja interior más clara de ~0,3 casillas pegada a la orilla (aguas poco profundas). */
  shallowRgb: [number, number, number];
  /** Relleno principal de color plano (agua #3a8fc4). */
  fillRgb: [number, number, number];
  /** Tono para el patrón sutil de ondas sobre la superficie. */
  waveRgb: [number, number, number];
  /** Opacidad uniforme del cuerpo del líquido (~0.85 en agua). */
  bodyOpacity: number;
}

export const LIQUID_PRESETS: Readonly<Record<EditorLiquidType, LiquidTypePreset>> = {
  water: {
    type: 'water',
    label: 'Agua',
    description: 'Borde nítido con orilla oscura, franja clara de aguas poco profundas y relleno #3a8fc4 (~85 %)',
    swatchHex: '#3a8fc4',
    outlineRgb: [22, 58, 82], // #163a52 línea oscura de orilla
    shallowRgb: [118, 199, 235], // #76c7eb franja clara interior (~0,3 casillas)
    fillRgb: [58, 143, 196], // #3a8fc4 relleno plano Dungeondraft
    waveRgb: [158, 220, 245],
    bodyOpacity: 0.85
  },
  lava: {
    type: 'lava',
    label: 'Lava',
    description: 'Borde basáltico nítido, franja incandescente clara y relleno magmático',
    swatchHex: '#d85418',
    outlineRgb: [42, 16, 12],
    shallowRgb: [246, 158, 44],
    fillRgb: [216, 84, 24],
    waveRgb: [252, 202, 86],
    bodyOpacity: 0.9
  },
  acid: {
    type: 'acid',
    label: 'Ácido',
    description: 'Contorno oscuro nítido, franja interior clara y relleno ácido plano (~85 %)',
    swatchHex: '#6aa826',
    outlineRgb: [24, 48, 14],
    shallowRgb: [164, 214, 72],
    fillRgb: [106, 168, 38],
    waveRgb: [194, 234, 112],
    bodyOpacity: 0.85
  },
  quicksand: {
    type: 'quicksand',
    label: 'Arenas movedizas',
    description: 'Contorno húmedo nítido, franja arenosa clara y relleno ocre con ondas sutiles',
    swatchHex: '#ac8856',
    outlineRgb: [74, 52, 28],
    shallowRgb: [214, 184, 134],
    fillRgb: [172, 136, 86],
    waveRgb: [198, 166, 116],
    bodyOpacity: 0.88
  }
};

export interface LiquidBrushStampParams {
  cx: number;
  cy: number;
  radiusMaskPx: number;
  liquidType: EditorLiquidType;
  hardness: number; // mantenido por compatibilidad de interfaz; la máscara es binaria con contorno suavizado
  opacity: number;
  mode: 'paint' | 'erase';
  /** Capa donde pinta/borra: `'below_floor'` (bajo el suelo, por defecto) o `'above_floor'` (sobre el suelo). */
  placement?: EditorLiquidPlacement;
  /** Segmentos de paredes de visión en coordenadas de máscara cuando "Respetar paredes" está activo. */
  wallSegmentsInMaskCoords?: readonly SolidSegment[];
}

export interface LiquidBrushStrokeParams {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  radiusMaskPx: number;
  liquidType: EditorLiquidType;
  hardness: number;
  opacity: number;
  mode: 'paint' | 'erase';
  placement?: EditorLiquidPlacement;
  wallSegmentsInMaskCoords?: readonly SolidSegment[];
}

/** 32 px de máscara por casilla para que la línea de orilla de 2-4 px y el antialiasing sean nítidos. */
export const LIQUID_MASK_PX_PER_CELL = 32;
const MAX_LIQUID_MASK_DIM = 1536;

export function computeLiquidMaskDimensions(
  cols: number,
  rows: number
): { maskWidth: number; maskHeight: number } {
  const safeCols = Math.max(1, Math.min(300, Math.round(cols || 30)));
  const safeRows = Math.max(1, Math.min(300, Math.round(rows || 20)));
  let maskWidth = safeCols * LIQUID_MASK_PX_PER_CELL;
  let maskHeight = safeRows * LIQUID_MASK_PX_PER_CELL;

  const maxDim = Math.max(maskWidth, maskHeight);
  if (maxDim > MAX_LIQUID_MASK_DIM) {
    const scale = MAX_LIQUID_MASK_DIM / maxDim;
    maskWidth = Math.max(32, Math.round(maskWidth * scale));
    maskHeight = Math.max(32, Math.round(maskHeight * scale));
  }
  return { maskWidth, maskHeight };
}

export function createEmptyLiquidData(cols: number, rows: number): EditorLiquidData {
  const { maskWidth, maskHeight } = computeLiquidMaskDimensions(cols, rows);
  return {
    maskWidth,
    maskHeight,
    masks: {},
    animateInEditor: true
  };
}

export function cloneLiquidData(
  data: EditorLiquidData | undefined,
  cols: number,
  rows: number
): EditorLiquidData {
  if (!data || !data.maskWidth || !data.maskHeight) {
    return createEmptyLiquidData(cols, rows);
  }
  const total = data.maskWidth * data.maskHeight;
  const masks: Partial<Record<EditorLiquidType, Uint8Array>> = {};
  for (const t of LIQUID_TYPES) {
    const buf = data.masks?.[t];
    if (buf && buf.length === total) {
      masks[t] = new Uint8Array(buf);
    }
  }
  let aboveFloorMasks: Partial<Record<EditorLiquidType, Uint8Array>> | undefined;
  if (data.aboveFloorMasks) {
    const clonedAbove: Partial<Record<EditorLiquidType, Uint8Array>> = {};
    let hasAnyAbove = false;
    for (const t of LIQUID_TYPES) {
      const buf = data.aboveFloorMasks[t];
      if (buf && buf.length === total) {
        clonedAbove[t] = new Uint8Array(buf);
        hasAnyAbove = true;
      }
    }
    if (hasAnyAbove) aboveFloorMasks = clonedAbove;
  }
  const fillModes: Partial<Record<EditorLiquidType, EditorLiquidFillMode>> | undefined =
    data.fillModes ? { ...data.fillModes } : undefined;
  const textureRefs: Partial<Record<EditorLiquidType, EditorAssetRef | null>> | undefined =
    data.textureRefs
      ? Object.fromEntries(
          Object.entries(data.textureRefs).map(([k, v]) => [k, v ? { ...v } : null])
        )
      : undefined;
  return {
    maskWidth: data.maskWidth,
    maskHeight: data.maskHeight,
    masks,
    ...(aboveFloorMasks ? { aboveFloorMasks } : {}),
    ...(fillModes ? { fillModes } : {}),
    ...(textureRefs ? { textureRefs } : {}),
    animateInEditor: data.animateInEditor !== false
  };
}

/**
 * Convierte segmentos sólidos de paredes de mundo (px) a coordenadas de la máscara de líquidos.
 */
export function convertSolidSegmentsToLiquidMaskCoords(
  segments: readonly SolidSegment[],
  cols: number,
  rows: number,
  pixelsPerGrid: number,
  maskWidth: number,
  maskHeight: number
): SolidSegment[] {
  const mapW = Math.max(1, cols * pixelsPerGrid);
  const mapH = Math.max(1, rows * pixelsPerGrid);
  const sx = maskWidth / mapW;
  const sy = maskHeight / mapH;
  return segments.map((s) => ({
    p1: { x: s.p1.x * sx, y: s.p1.y * sy },
    p2: { x: s.p2.x * sx, y: s.p2.y * sy }
  }));
}

function segmentsCrossStrict(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const rX = bx - ax;
  const rY = by - ay;
  const sX = dx - cx;
  const sY = dy - cy;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-8) return false;
  const qpx = cx - ax;
  const qpy = cy - ay;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  return t > 1e-4 && t <= 1 && u >= -1e-4 && u <= 1 + 1e-4;
}

export function worldToLiquidMaskCoords(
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

function getMaskDictForPlacement(
  data: EditorLiquidData,
  placement: EditorLiquidPlacement,
  createIfMissing: boolean
): Partial<Record<EditorLiquidType, Uint8Array>> | undefined {
  if (placement === 'above_floor') {
    if (!data.aboveFloorMasks && createIfMissing) {
      data.aboveFloorMasks = {};
    }
    return data.aboveFloorMasks;
  }
  return data.masks;
}

export function ensureLiquidMask(
  data: EditorLiquidData,
  liquidType: EditorLiquidType,
  placement: EditorLiquidPlacement = 'below_floor'
): Uint8Array {
  const total = Math.max(1, data.maskWidth * data.maskHeight);
  const dict = getMaskDictForPlacement(data, placement, true)!;
  let buf = dict[liquidType];
  if (!buf || buf.length !== total) {
    buf = new Uint8Array(total);
    dict[liquidType] = buf;
  }
  return buf;
}

export function hasPaintedLiquidPixels(
  data: EditorLiquidData | undefined,
  placement?: EditorLiquidPlacement
): boolean {
  if (!data) return false;
  const checkDict = (dict?: Partial<Record<EditorLiquidType, Uint8Array>>): boolean => {
    if (!dict) return false;
    for (const t of LIQUID_TYPES) {
      const buf = dict[t];
      if (!buf) continue;
      for (let i = 0; i < buf.length; i++) {
        if (buf[i] >= 64) return true;
      }
    }
    return false;
  };
  if (placement === 'below_floor') return checkDict(data.masks);
  if (placement === 'above_floor') return checkDict(data.aboveFloorMasks);
  return checkDict(data.masks) || checkDict(data.aboveFloorMasks);
}

/**
 * Suma (`mode: 'paint'`) o resta (`mode: 'erase'`) un disco binario limpio en `liquid.masks`
 * (o `liquid.aboveFloorMasks` si `placement === 'above_floor'`), recortando contra las paredes
 * de visión cuando se proporciona `wallSegmentsInMaskCoords` ("Respetar paredes").
 */
export function applyLiquidBrushStamp(
  data: EditorLiquidData,
  params: LiquidBrushStampParams
): DirtyMaskRect | null {
  const { maskWidth, maskHeight } = data;
  if (maskWidth <= 0 || maskHeight <= 0) return null;

  const radius = Math.max(0.75, params.radiusMaskPx);
  const aaHalf = 0.65;
  const outerR = radius + aaHalf;
  const innerR = Math.max(0, radius - aaHalf);

  const minX = Math.max(0, Math.floor(params.cx - outerR));
  const maxX = Math.min(maskWidth - 1, Math.ceil(params.cx + outerR));
  const minY = Math.max(0, Math.floor(params.cy - outerR));
  const maxY = Math.min(maskHeight - 1, Math.ceil(params.cy + outerR));
  if (minX > maxX || minY > maxY) return null;

  const placement: EditorLiquidPlacement = params.placement ?? 'below_floor';
  const isErasing = params.mode === 'erase';
  const targetDict = getMaskDictForPlacement(data, placement, !isErasing);
  const targetBuf = isErasing ? null : ensureLiquidMask(data, params.liquidType, placement);

  const nearbyWalls: SolidSegment[] = [];
  if (!isErasing && params.wallSegmentsInMaskCoords && params.wallSegmentsInMaskCoords.length > 0) {
    for (const seg of params.wallSegmentsInMaskCoords) {
      const sMinX = Math.min(seg.p1.x, seg.p2.x);
      const sMaxX = Math.max(seg.p1.x, seg.p2.x);
      const sMinY = Math.min(seg.p1.y, seg.p2.y);
      const sMaxY = Math.max(seg.p1.y, seg.p2.y);
      if (sMaxX < minX || sMinX > maxX + 1 || sMaxY < minY || sMinY > maxY + 1) continue;
      nearbyWalls.push(seg);
    }
  }

  let modified = false;

  for (let y = minY; y <= maxY; y++) {
    const py = y + 0.5;
    const dy = py - params.cy;
    const rowOff = y * maskWidth;
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5;
      const dx = px - params.cx;
      const dist = Math.hypot(dx, dy);
      if (dist > outerR) continue;

      const cov =
        dist <= innerR ? 1 : Math.max(0, Math.min(1, (outerR - dist) / (outerR - innerR)));
      if (cov <= 0) continue;

      if (nearbyWalls.length > 0) {
        let blocked = false;
        for (let w = 0; w < nearbyWalls.length; w++) {
          const seg = nearbyWalls[w];
          if (segmentsCrossStrict(params.cx, params.cy, px, py, seg.p1.x, seg.p1.y, seg.p2.x, seg.p2.y)) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
      }

      const idx = rowOff + x;
      if (isErasing) {
        const eraseTarget = Math.round(255 * (1 - cov));
        const dictsToErase = params.placement
          ? [targetDict]
          : [data.masks, data.aboveFloorMasks];
        for (const dict of dictsToErase) {
          if (!dict) continue;
          for (const t of LIQUID_TYPES) {
            const buf = dict[t];
            if (!buf) continue;
            const prev = buf[idx];
            if (prev > eraseTarget) {
              buf[idx] = cov >= 0.5 ? 0 : eraseTarget;
              modified = true;
            }
          }
        }
      } else if (targetBuf && targetDict) {
        const paintVal = cov >= 0.5 ? 255 : Math.round(cov * 255);
        if (paintVal > targetBuf[idx]) {
          targetBuf[idx] = paintVal;
          modified = true;
        }
        if (cov >= 0.5) {
          for (const t of LIQUID_TYPES) {
            if (t === params.liquidType) continue;
            const other = targetDict[t];
            if (other && other[idx] > 0) {
              other[idx] = 0;
              modified = true;
            }
          }
        }
      }
    }
  }

  return modified ? { minX, minY, maxX, maxY } : null;
}

export function applyLiquidBrushStroke(
  data: EditorLiquidData,
  params: LiquidBrushStrokeParams
): DirtyMaskRect | null {
  const dx = params.x1 - params.x0;
  const dy = params.y1 - params.y0;
  const dist = Math.hypot(dx, dy);
  const spacing = Math.max(0.65, params.radiusMaskPx * 0.22);
  const steps = Math.max(1, Math.ceil(dist / spacing));

  let dirty: DirtyMaskRect | null = null;
  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 1 : i / steps;
    const rect = applyLiquidBrushStamp(data, {
      cx: params.x0 + dx * t,
      cy: params.y0 + dy * t,
      radiusMaskPx: params.radiusMaskPx,
      liquidType: params.liquidType,
      hardness: params.hardness,
      opacity: params.opacity,
      mode: params.mode,
      placement: params.placement,
      wallSegmentsInMaskCoords: params.wallSegmentsInMaskCoords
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

/**
 * Suaviza únicamente el contorno de una máscara binaria mediante un filtro Gaussiano separable 5-tap
 * `[1, 4, 6, 4, 1] / 16`, eliminando dientes de sierra sin difuminar el relleno.
 */
export function smoothBinaryMaskContour(
  mask: Uint8Array,
  width: number,
  height: number
): Float32Array {
  const total = width * height;
  const tmp = new Float32Array(total);
  const out = new Float32Array(total);

  // Pasada horizontal
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const xm2 = row + Math.max(0, x - 2);
      const xm1 = row + Math.max(0, x - 1);
      const x0 = row + x;
      const xp1 = row + Math.min(width - 1, x + 1);
      const xp2 = row + Math.min(width - 1, x + 2);
      tmp[x0] =
        (mask[xm2] + mask[xm1] * 4 + mask[x0] * 6 + mask[xp1] * 4 + mask[xp2]) * 0.0625;
    }
  }

  // Pasada vertical
  for (let y = 0; y < height; y++) {
    const ym2 = Math.max(0, y - 2) * width;
    const ym1 = Math.max(0, y - 1) * width;
    const y0 = y * width;
    const yp1 = Math.min(height - 1, y + 1) * width;
    const yp2 = Math.min(height - 1, y + 2) * width;
    for (let x = 0; x < width; x++) {
      out[y0 + x] =
        (tmp[ym2 + x] + tmp[ym1 + x] * 4 + tmp[y0 + x] * 6 + tmp[yp1 + x] * 4 + tmp[yp2 + x]) *
        0.0625;
    }
  }

  return out;
}

/**
 * Distancia en píxeles de máscara desde el contorno exterior hacia el interior (Chamfer 2 pasadas).
 * Devuelve 0 fuera del contorno y distancia exacta en px hacia dentro.
 */
export function computeContourInwardDistancePx(
  smoothedField: Float32Array,
  maskWidth: number,
  maskHeight: number,
  isoThreshold = 127.5
): Float32Array {
  const total = maskWidth * maskHeight;
  const dist = new Float32Array(total);
  const INF = 1e5;

  for (let i = 0; i < total; i++) {
    const v = smoothedField[i];
    if (v < isoThreshold - 24) {
      dist[i] = 0;
    } else if (v < isoThreshold + 24) {
      // Semilla sub-píxel en el borde exacto del contorno (0..1 px)
      dist[i] = Math.max(0.05, (v - (isoThreshold - 24)) / 48);
    } else {
      dist[i] = INF;
    }
  }

  for (let y = 0; y < maskHeight; y++) {
    const row = y * maskWidth;
    for (let x = 0; x < maskWidth; x++) {
      const idx = row + x;
      let d = dist[idx];
      if (d <= 0) continue;
      if (x === 0 || y === 0) {
        d = Math.min(d, 1);
      } else {
        d = Math.min(d, dist[idx - 1] + 1);
        d = Math.min(d, dist[idx - maskWidth] + 1);
        d = Math.min(d, dist[idx - maskWidth - 1] + 1.4142);
        if (x < maskWidth - 1) {
          d = Math.min(d, dist[idx - maskWidth + 1] + 1.4142);
        }
      }
      dist[idx] = d;
    }
  }

  for (let y = maskHeight - 1; y >= 0; y--) {
    const row = y * maskWidth;
    for (let x = maskWidth - 1; x >= 0; x--) {
      const idx = row + x;
      let d = dist[idx];
      if (d <= 0) continue;
      if (x === maskWidth - 1 || y === maskHeight - 1) {
        d = Math.min(d, 1);
      } else {
        d = Math.min(d, dist[idx + 1] + 1);
        d = Math.min(d, dist[idx + maskWidth] + 1);
        d = Math.min(d, dist[idx + maskWidth + 1] + 1.4142);
        if (x > 0) {
          d = Math.min(d, dist[idx + maskWidth - 1] + 1.4142);
        }
      }
      dist[idx] = d;
    }
  }

  return dist;
}

/**
 * Campo normalizado de profundidad [0..1] (conservado también para compatibilidad con tests).
 */
export function computeLiquidDepthField(
  mask: Uint8Array,
  maskWidth: number,
  maskHeight: number,
  maxDepthPx = 14,
  presenceThreshold = 24
): Float32Array {
  const total = maskWidth * maskHeight;
  const bin = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    bin[i] = mask[i] >= presenceThreshold ? 255 : 0;
  }
  const smoothed = smoothBinaryMaskContour(bin, maskWidth, maskHeight);
  const distPx = computeContourInwardDistancePx(smoothed, maskWidth, maskHeight, 127.5);
  const safeMax = Math.max(1, maxDepthPx);
  for (let i = 0; i < total; i++) {
    distPx[i] = Math.min(1, distPx[i] / safeMax);
  }
  return distPx;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Ruido determinista suave 2D [-1..1] para dar textura ligera de superficie al relleno plano. */
function subtleSurfaceTextureNoise(x: number, y: number): number {
  const gx = Math.floor(x * 0.5);
  const gy = Math.floor(y * 0.5);
  const fx = x * 0.5 - gx;
  const fy = y * 0.5 - gy;
  const hash = (ix: number, iy: number): number => {
    let h = (ix * 374761393 + iy * 668265263) | 0;
    h = ((h ^ (h >>> 13)) * 1274126177) | 0;
    return ((h ^ (h >>> 16)) & 0xffff) / 32767.5 - 1;
  };
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const n00 = hash(gx, gy);
  const n10 = hash(gx + 1, gy);
  const n01 = hash(gx, gy + 1);
  const n11 = hash(gx + 1, gy + 1);
  return lerp(lerp(n00, n10, sx), lerp(n01, n11, sx), sy);
}

export interface LiquidTextureSampler {
  rgba: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  /** Tamaño en píxeles de máscara de una repetición completa de la textura (por defecto ~2 casillas). */
  tileMaskPx?: number;
}

/**
 * Rasteriza los líquidos al estilo Dungeondraft / Forgotten Adventures:
 * 1. Borde exterior nítido con antialiasing de ~1 px (sin difuminado).
 * 2. Línea oscura de orilla (`~1.6` px de máscara ≈ 2-4 px en pantalla).
 * 3. Franja interior más clara de `~0.3` casillas (`~9.6` px de máscara) pegada a la orilla.
 * 4. Relleno interior de color plano (`#3a8fc4` en agua) o textura en mosaico (si fillMode === 'texture'),
 *    manteniendo siempre borde nítido, orilla oscura y franja clara.
 */
export function renderLiquidToRgba(
  data: EditorLiquidData,
  outRgba?: Uint8ClampedArray,
  phaseRad = 0,
  options?: {
    maskPxPerCell?: number;
    textures?: Partial<Record<EditorLiquidType, LiquidTextureSampler>>;
    placement?: EditorLiquidPlacement;
  }
): Uint8ClampedArray {
  const { maskWidth, maskHeight } = data;
  const total = maskWidth * maskHeight;
  const rgba = outRgba && outRgba.length === total * 4 ? outRgba : new Uint8ClampedArray(total * 4);
  rgba.fill(0);

  const placement: EditorLiquidPlacement = options?.placement ?? 'below_floor';
  const sourceMasks = placement === 'above_floor' ? data.aboveFloorMasks : data.masks;
  if (!sourceMasks) return rgba;

  const pxPerCell = Math.max(8, options?.maskPxPerCell ?? LIQUID_MASK_PX_PER_CELL);
  // Grosor de la línea oscura de orilla (~1.55 px de máscara => 2-4 px visuales)
  const outlineWidthPx = Math.max(1.15, Math.min(2.1, pxPerCell * 0.05));
  // Franja clara de aguas poco profundas: ~0,3 casillas pegada justo dentro de la línea oscura
  const shallowInnerEndPx = outlineWidthPx + pxPerCell * 0.3;

  const activeTypes: Array<{
    type: EditorLiquidType;
    preset: LiquidTypePreset;
    smoothed: Float32Array;
    distPx: Float32Array;
  }> = [];

  for (const type of LIQUID_TYPES) {
    const mask = sourceMasks[type];
    if (!mask || mask.length !== total) continue;
    let hasAny = false;
    for (let i = 0; i < total; i++) {
      if (mask[i] >= 64) {
        hasAny = true;
        break;
      }
    }
    if (!hasAny) continue;
    const smoothed = smoothBinaryMaskContour(mask, maskWidth, maskHeight);
    const distPx = computeContourInwardDistancePx(smoothed, maskWidth, maskHeight, 127.5);
    activeTypes.push({ type, preset: LIQUID_PRESETS[type], smoothed, distPx });
  }

  if (activeTypes.length === 0) return rgba;

  const p1 = phaseRad * 0.7;
  const p2 = phaseRad * 0.5;

  for (let y = 0; y < maskHeight; y++) {
    const rowOff = y * maskWidth;
    for (let x = 0; x < maskWidth; x++) {
      const idx = rowOff + x;

      let bestItem = activeTypes[0];
      let bestField = bestItem.smoothed[idx];
      for (let k = 1; k < activeTypes.length; k++) {
        const val = activeTypes[k].smoothed[idx];
        if (val > bestField) {
          bestField = val;
          bestItem = activeTypes[k];
        }
      }

      // Contorno NÍTIDO con antialiasing de ~1 px alrededor de ISO = 127.5 (103.5 .. 151.5)
      if (bestField <= 103.5) continue;
      const edgeAa = Math.min(1, (bestField - 103.5) / 48);

      const dPx = bestItem.distPx[idx];
      const { outlineRgb, shallowRgb, fillRgb, waveRgb, bodyOpacity } = bestItem.preset;

      // Si el líquido está en modo 'texture' y hay sampler disponible, muestrear mosaico sin costuras
      const useTexture =
        data.fillModes?.[bestItem.type] === 'texture' &&
        Boolean(options?.textures?.[bestItem.type]) &&
        (options?.textures?.[bestItem.type]?.width ?? 0) > 0 &&
        (options?.textures?.[bestItem.type]?.height ?? 0) > 0;

      let baseFillR = fillRgb[0];
      let baseFillG = fillRgb[1];
      let baseFillB = fillRgb[2];
      let baseShallowR = shallowRgb[0];
      let baseShallowG = shallowRgb[1];
      let baseShallowB = shallowRgb[2];

      if (useTexture) {
        const tex = options!.textures![bestItem.type]!;
        const tileMaskPx = Math.max(8, tex.tileMaskPx ?? pxPerCell * 2);
        const u = ((x / tileMaskPx) % 1 + 1) % 1;
        const v = ((y / tileMaskPx) % 1 + 1) % 1;
        const tx = Math.min(tex.width - 1, Math.floor(u * tex.width));
        const ty = Math.min(tex.height - 1, Math.floor(v * tex.height));
        const tOff = (ty * tex.width + tx) * 4;
        baseFillR = tex.rgba[tOff];
        baseFillG = tex.rgba[tOff + 1];
        baseFillB = tex.rgba[tOff + 2];
        // Franja clara de aguas poco profundas aclarando la textura hacia el tono shallow del líquido
        baseShallowR = lerp(baseFillR, Math.max(shallowRgb[0], Math.min(255, baseFillR + 55)), 0.48);
        baseShallowG = lerp(baseFillG, Math.max(shallowRgb[1], Math.min(255, baseFillG + 55)), 0.48);
        baseShallowB = lerp(baseFillB, Math.max(shallowRgb[2], Math.min(255, baseFillB + 55)), 0.48);
      }

      // 1. Selección nítida de banda: línea oscura de orilla -> franja clara (~0.3 casillas) -> relleno
      let r: number;
      let g: number;
      let b: number;

      if (dPx <= outlineWidthPx + 0.45) {
        const tToShallow = smoothstep(outlineWidthPx - 0.35, outlineWidthPx + 0.45, dPx);
        r = lerp(outlineRgb[0], baseShallowR, tToShallow);
        g = lerp(outlineRgb[1], baseShallowG, tToShallow);
        b = lerp(outlineRgb[2], baseShallowB, tToShallow);
      } else if (dPx <= shallowInnerEndPx + 0.8) {
        const tToFill = smoothstep(shallowInnerEndPx - 0.8, shallowInnerEndPx + 0.8, dPx);
        r = lerp(baseShallowR, baseFillR, tToFill);
        g = lerp(baseShallowG, baseFillG, tToFill);
        b = lerp(baseShallowB, baseFillB, tToFill);
      } else {
        r = baseFillR;
        g = baseFillG;
        b = baseFillB;
      }

      // 2. Solo dentro del agua (fuera de la línea oscura de orilla): patrón sutil de ondas + textura ligera
      if (dPx > outlineWidthPx + 0.4) {
        // Línea fina de ondulación paralela a la orilla + crestas curvas estilo Dungeondraft
        const shoreRipple = Math.sin(dPx * 1.15 - p1 + Math.sin(x * 0.14 + y * 0.11) * 1.1);
        const shoreLine =
          dPx < shallowInnerEndPx * 1.35 && shoreRipple > 0.78
            ? ((shoreRipple - 0.78) / 0.22) * 0.22
            : 0;

        const wavePhase =
          Math.sin(x * 0.21 + Math.sin(y * 0.12 + p2) * 1.6 + p1) *
          Math.cos(y * 0.17 - Math.cos(x * 0.1) * 1.2 - p2);
        const crestLine = wavePhase > 0.72 ? ((wavePhase - 0.72) / 0.28) * 0.2 : 0;

        const waveScale = useTexture ? 0.45 : 1;
        const waveAmt = Math.min(0.28, shoreLine + crestLine) * waveScale;
        if (waveAmt > 0) {
          r = lerp(r, waveRgb[0], waveAmt);
          g = lerp(g, waveRgb[1], waveAmt);
          b = lerp(b, waveRgb[2], waveAmt);
        }

        if (!useTexture) {
          // Textura ligera orgánica (±4 niveles RGB) para evitar apariencia plástica en color plano
          const grain = subtleSurfaceTextureNoise(x, y) * 4.2;
          r += grain;
          g += grain;
          b += grain;
        }
      }

      const outOff = idx * 4;
      // Opacidad uniforme ~85 % en todo el cuerpo (con antialiasing limpio solo en el píxel exterior)
      const finalAlpha = Math.max(0, Math.min(255, Math.round(edgeAa * bodyOpacity * 255)));

      rgba[outOff] = Math.max(0, Math.min(255, Math.round(r)));
      rgba[outOff + 1] = Math.max(0, Math.min(255, Math.round(g)));
      rgba[outOff + 2] = Math.max(0, Math.min(255, Math.round(b)));
      rgba[outOff + 3] = finalAlpha;
    }
  }

  return rgba;
}
