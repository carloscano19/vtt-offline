/**
 * liquidEngine.ts — Motor puro de Líquidos generados por código (Nivel 6, sin assets):
 * - Tipos: agua (profundidad oscura en el centro y orilla clara suave), lava (naranja con brillo),
 *   ácido (verde tóxico) y arenas movedizas (ocre con ondas).
 * - Pincel libre (tamaño, suavidad, clic derecho / Alt borra, teclas [ y ]).
 * - Transformada de distancia real (2 pasadas) para distinguir orilla vs zona profunda.
 * - Renderizado a buffer RGBA determinista (estático con `phaseRad = 0` listo para exportar,
 *   o con animación suave en el editor avanzando `phaseRad`).
 *
 * 100 % puro y local (sin DOM, PixiJS ni Supabase).
 */

import type {
  EditorLiquidData,
  EditorLiquidType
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
  shoreRgb: [number, number, number];
  midRgb: [number, number, number];
  deepRgb: [number, number, number];
  highlightRgb: [number, number, number];
}

export const LIQUID_PRESETS: Readonly<Record<EditorLiquidType, LiquidTypePreset>> = {
  water: {
    type: 'water',
    label: 'Agua',
    description: 'Semitransparente con orilla ancha y suave, más profunda y oscura en el centro',
    swatchHex: '#1e6b82',
    shoreRgb: [94, 132, 136], // orilla natural semitransparente que tiñe la hierba/tierra
    midRgb: [36, 78, 96],
    deepRgb: [11, 32, 46], // centro profundo azul-verde oscuro
    highlightRgb: [118, 152, 156]
  },
  lava: {
    type: 'lava',
    label: 'Lava',
    description: 'Corteza volcánica suave en la orilla y magma cálido en el centro',
    swatchHex: '#c2410c',
    shoreRgb: [76, 32, 22], // borde basáltico enfriado fundido con la roca
    midRgb: [204, 72, 20],
    deepRgb: [232, 124, 28], // núcleo fundido cálido sin neón
    highlightRgb: [244, 166, 62]
  },
  acid: {
    type: 'acid',
    label: 'Ácido',
    description: 'Borde verdoso translúcido que se oscurece hacia un centro denso',
    swatchHex: '#4d7c0f',
    shoreRgb: [86, 114, 44], // borde oliva semitransparente
    midRgb: [58, 98, 28],
    deepRgb: [24, 52, 16], // centro oscuro denso
    highlightRgb: [108, 140, 52]
  },
  quicksand: {
    type: 'quicksand',
    label: 'Arenas movedizas',
    description: 'Orilla arenosa suave que se funde hacia un centro húmedo y oscuro',
    swatchHex: '#a16207',
    shoreRgb: [176, 152, 114], // arena natural suave
    midRgb: [134, 106, 68],
    deepRgb: [78, 58, 36], // centro húmedo más oscuro
    highlightRgb: [188, 166, 128]
  }
};

export interface LiquidBrushStampParams {
  cx: number;
  cy: number;
  radiusMaskPx: number;
  liquidType: EditorLiquidType;
  hardness: number; // 0..1
  opacity: number; // 0.1..1
  mode: 'paint' | 'erase';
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
}

const LIQUID_MASK_PX_PER_CELL = 16;
const MAX_LIQUID_MASK_DIM = 768;

export function computeLiquidMaskDimensions(
  cols: number,
  rows: number
): { maskWidth: number; maskHeight: number } {
  const safeCols = Math.max(4, Math.min(200, Math.round(cols || 30)));
  const safeRows = Math.max(4, Math.min(200, Math.round(rows || 20)));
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
  return {
    maskWidth: data.maskWidth,
    maskHeight: data.maskHeight,
    masks,
    animateInEditor: data.animateInEditor !== false
  };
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

export function ensureLiquidMask(
  data: EditorLiquidData,
  liquidType: EditorLiquidType
): Uint8Array {
  const total = Math.max(1, data.maskWidth * data.maskHeight);
  let buf = data.masks[liquidType];
  if (!buf || buf.length !== total) {
    buf = new Uint8Array(total);
    data.masks[liquidType] = buf;
  }
  return buf;
}

export function hasPaintedLiquidPixels(data: EditorLiquidData | undefined): boolean {
  if (!data || !data.masks) return false;
  for (const t of LIQUID_TYPES) {
    const buf = data.masks[t];
    if (!buf) continue;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] > 8) return true;
    }
  }
  return false;
}

/**
 * Aplica una huella circular con borde suave en `liquid.masks`.
 * - Pintar sube el líquido activo y reemplaza suavemente cualquier otro líquido en esa zona.
 * - Borrar reduce todos los tipos de líquido revelando el terreno o suelo inferior.
 */
export function applyLiquidBrushStamp(
  data: EditorLiquidData,
  params: LiquidBrushStampParams
): DirtyMaskRect | null {
  const { maskWidth, maskHeight } = data;
  if (maskWidth <= 0 || maskHeight <= 0) return null;

  const radius = Math.max(0.75, params.radiusMaskPx);
  const hardness = Math.max(0, Math.min(1, params.hardness));
  const opacity = Math.max(0.08, Math.min(1, params.opacity));

  const minX = Math.max(0, Math.floor(params.cx - radius));
  const maxX = Math.min(maskWidth - 1, Math.ceil(params.cx + radius));
  const minY = Math.max(0, Math.floor(params.cy - radius));
  const maxY = Math.min(maskHeight - 1, Math.ceil(params.cy + radius));
  if (minX > maxX || minY > maxY) return null;

  const isErasing = params.mode === 'erase';
  const targetBuf = isErasing ? null : ensureLiquidMask(data, params.liquidType);

  const innerR = radius * (0.08 + hardness * 0.84);
  const falloffSpan = Math.max(1e-4, radius - innerR);
  let modified = false;

  for (let y = minY; y <= maxY; y++) {
    const dy = y + 0.5 - params.cy;
    const rowOff = y * maskWidth;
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
      const idx = rowOff + x;

      if (isErasing) {
        for (const t of LIQUID_TYPES) {
          const buf = data.masks[t];
          if (!buf) continue;
          const prev = buf[idx];
          if (prev > 0) {
            const next = Math.max(0, Math.round(prev * (1 - strength)));
            if (next !== prev) {
              buf[idx] = next;
              modified = true;
            }
          }
        }
      } else if (targetBuf) {
        const prev = targetBuf[idx];
        const next = Math.min(255, Math.round(prev + (255 - prev) * strength));
        if (next !== prev) {
          targetBuf[idx] = next;
          modified = true;
        }
        for (const t of LIQUID_TYPES) {
          if (t === params.liquidType) continue;
          const other = data.masks[t];
          if (!other) continue;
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

export function applyLiquidBrushStroke(
  data: EditorLiquidData,
  params: LiquidBrushStrokeParams
): DirtyMaskRect | null {
  const dx = params.x1 - params.x0;
  const dy = params.y1 - params.y0;
  const dist = Math.hypot(dx, dy);
  const spacing = Math.max(0.75, params.radiusMaskPx * 0.25);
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

/**
 * Calcula un campo normalizado de profundidad [0..1] para una máscara de líquido mediante
 * transformada de distancia Chamfer en 2 pasadas O(W×H):
 * - 0 en el exterior / borde exacto de la orilla
 * - valores bajos (0.05..0.35) en la orilla
 * - valores altos (0.65..1.0) en el centro profundo
 */
export function computeLiquidDepthField(
  mask: Uint8Array,
  maskWidth: number,
  maskHeight: number,
  maxDepthPx = 14,
  presenceThreshold = 24
): Float32Array {
  const total = maskWidth * maskHeight;
  const dist = new Float32Array(total);
  const inf = maxDepthPx + 4;

  for (let i = 0; i < total; i++) {
    dist[i] = mask[i] >= presenceThreshold ? inf : 0;
  }

  // Pasada 1: arriba-izquierda -> abajo-derecha
  for (let y = 0; y < maskHeight; y++) {
    const row = y * maskWidth;
    for (let x = 0; x < maskWidth; x++) {
      const idx = row + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (x === 0 || y === 0) {
        d = Math.min(d, 1);
      } else {
        d = Math.min(d, dist[idx - 1] + 1);
        d = Math.min(d, dist[idx - maskWidth] + 1);
        d = Math.min(d, dist[idx - maskWidth - 1] + 1.414);
        if (x < maskWidth - 1) {
          d = Math.min(d, dist[idx - maskWidth + 1] + 1.414);
        }
      }
      dist[idx] = d;
    }
  }

  // Pasada 2: abajo-derecha -> arriba-izquierda (en píxeles antes de normalizar!)
  for (let y = maskHeight - 1; y >= 0; y--) {
    const row = y * maskWidth;
    for (let x = maskWidth - 1; x >= 0; x--) {
      const idx = row + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (x === maskWidth - 1 || y === maskHeight - 1) {
        d = Math.min(d, 1);
      } else {
        d = Math.min(d, dist[idx + 1] + 1);
        d = Math.min(d, dist[idx + maskWidth] + 1);
        d = Math.min(d, dist[idx + maskWidth + 1] + 1.414);
        if (x > 0) {
          d = Math.min(d, dist[idx + maskWidth - 1] + 1.414);
        }
      }
      dist[idx] = d;
    }
  }

  // Normalizar a [0..1] después de terminar las dos pasadas de distancia
  const safeMax = Math.max(1, maxDepthPx);
  for (let i = 0; i < total; i++) {
    if (dist[i] > 0) {
      dist[i] = Math.min(1, dist[i] / safeMax);
    }
  }

  return dist;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Rasteriza todas las máscaras de líquido a un buffer RGBA (`maskWidth * maskHeight * 4`):
 * - `phaseRad = 0` genera una imagen estática 100 % determinista lista para exportar.
 * - Avanzar `phaseRad` produce ondas y brillo suaves en el editor cuando `animateInEditor` está activo.
 */
export function renderLiquidToRgba(
  data: EditorLiquidData,
  outRgba?: Uint8ClampedArray,
  phaseRad = 0
): Uint8ClampedArray {
  const { maskWidth, maskHeight } = data;
  const total = maskWidth * maskHeight;
  const rgba = outRgba && outRgba.length === total * 4 ? outRgba : new Uint8ClampedArray(total * 4);
  rgba.fill(0);

  // Detectar qué líquidos tienen píxeles pintados y precalcular su campo de profundidad
  const activeTypes: Array<{
    type: EditorLiquidType;
    preset: LiquidTypePreset;
    mask: Uint8Array;
    depth: Float32Array;
  }> = [];

  for (const type of LIQUID_TYPES) {
    const mask = data.masks?.[type];
    if (!mask || mask.length !== total) continue;
    let hasAny = false;
    for (let i = 0; i < total; i++) {
      if (mask[i] > 8) {
        hasAny = true;
        break;
      }
    }
    if (!hasAny) continue;
    const depth = computeLiquidDepthField(mask, maskWidth, maskHeight, 18, 20);
    activeTypes.push({ type, preset: LIQUID_PRESETS[type], mask, depth });
  }

  if (activeTypes.length === 0) return rgba;

  const p1 = phaseRad * 0.65;
  const p2 = phaseRad * 0.85;

  for (let y = 0; y < maskHeight; y++) {
    const rowOff = y * maskWidth;
    for (let x = 0; x < maskWidth; x++) {
      const idx = rowOff + x;

      // Elegir el líquido dominante en este píxel
      let bestItem = activeTypes[0];
      let bestWeight = bestItem.mask[idx];
      for (let k = 1; k < activeTypes.length; k++) {
        const w = activeTypes[k].mask[idx];
        if (w > bestWeight) {
          bestWeight = w;
          bestItem = activeTypes[k];
        }
      }
      if (bestWeight <= 4) continue;

      const alphaNorm = bestWeight / 255;
      const depth = bestItem.depth[idx]; // 0 en orilla .. 1 en centro profundo
      // Curva suave de profundidad para una orilla ancha y natural que se funde con el terreno
      const smoothDepth = depth * depth * (3 - 2 * depth);
      const { shoreRgb, midRgb, deepRgb, highlightRgb } = bestItem.preset;

      // Gradiente orilla ancha -> zona intermedia -> centro profundo y oscuro
      let r: number;
      let g: number;
      let b: number;
      if (smoothDepth < 0.5) {
        const t = smoothDepth / 0.5;
        r = lerp(shoreRgb[0], midRgb[0], t);
        g = lerp(shoreRgb[1], midRgb[1], t);
        b = lerp(shoreRgb[2], midRgb[2], t);
      } else {
        const t = (smoothDepth - 0.5) / 0.5;
        r = lerp(midRgb[0], deepRgb[0], t);
        g = lerp(midRgb[1], deepRgb[1], t);
        b = lerp(midRgb[2], deepRgb[2], t);
      }

      // Ondulación sutil y orgánica de baja frecuencia (sin puntos blancos ni brillo neón)
      const waveA = Math.sin(x * 0.14 + y * 0.09 + p1);
      const waveB = Math.cos(x * 0.08 - y * 0.16 + p2);
      const waveC = Math.sin((x - y) * 0.06 + p1 * 0.5);
      const gentleRipple = (waveA * 0.45 + waveB * 0.35 + waveC * 0.2) * 0.5 + 0.5; // [0..1]

      let tintShift = 0;
      let shoreMinAlpha = 0.18;
      let deepMaxAlpha = 0.84;

      if (bestItem.type === 'water') {
        // Agua natural: modulación muy suave en la superficie, sin espuma blanca ni puntos
        tintShift = gentleRipple * 0.08 * (0.25 + smoothDepth * 0.75);
        shoreMinAlpha = 0.16;
        deepMaxAlpha = 0.83;
      } else if (bestItem.type === 'lava') {
        // Lava natural: venas cálidas lentas en el centro sin destellos blancos
        tintShift = gentleRipple * 0.18 * smoothDepth;
        shoreMinAlpha = 0.24;
        deepMaxAlpha = 0.92;
      } else if (bestItem.type === 'acid') {
        // Ácido natural: corriente turbia suave sin puntos neón
        tintShift = gentleRipple * 0.11 * (0.3 + smoothDepth * 0.7);
        shoreMinAlpha = 0.2;
        deepMaxAlpha = 0.86;
      } else {
        // Arenas movedizas: ondas de terreno suaves sin rayas brillantes
        const dune = Math.sin(smoothDepth * 10 - p1 * 0.45 + waveA * 0.8) * 0.5 + 0.5;
        tintShift = dune * 0.09;
        shoreMinAlpha = 0.22;
        deepMaxAlpha = 0.88;
      }

      if (tintShift > 0) {
        r = lerp(r, highlightRgb[0], tintShift);
        g = lerp(g, highlightRgb[1], tintShift);
        b = lerp(b, highlightRgb[2], tintShift);
      }

      const outOff = idx * 4;
      // Semitransparente en la orilla para dejar ver y teñir la hierba/tierra de debajo;
      // progresivamente más opaco y profundo hacia el centro.
      const edgeFeather = Math.pow(alphaNorm, 1.3);
      const depthAlpha = lerp(shoreMinAlpha, deepMaxAlpha, Math.pow(smoothDepth, 0.78));
      const finalAlpha = Math.min(255, Math.round(edgeFeather * depthAlpha * 255));

      rgba[outOff] = Math.max(0, Math.min(255, Math.round(r)));
      rgba[outOff + 1] = Math.max(0, Math.min(255, Math.round(g)));
      rgba[outOff + 2] = Math.max(0, Math.min(255, Math.round(b)));
      rgba[outOff + 3] = finalAlpha;
    }
  }

  return rgba;
}
