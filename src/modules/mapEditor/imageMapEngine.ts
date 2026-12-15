/**
 * imageMapEngine.ts — Motor puro para "Mapa desde imagen":
 * 1. Calibrar cuadrícula: a partir de un rectángulo arrastrado sobre N×M casillas de la imagen,
 *    calcula `pixelsPerGrid`, desplazamiento `(offsetX, offsetY)` y `cols × rows` del mapa,
 *    más ajuste fino por píxeles con las flechas del teclado.
 * 2. Varita de paredes: flood-fill por similitud de color (con suma de zonas con Shift+clic),
 *    extracción de contornos cerrados reutilizando Marching Squares + Douglas-Peucker de `caveEngine.ts`,
 *    y generación de paredes de visión cerradas y editables (compatibles con puertas).
 * 3. Tejados sobre imagen: creación de zonas de tejado (`EditorRoofZone`) a partir del mismo
 *    contorno de la varita o de un polígono manual, con textura del pack o color plano.
 *
 * 100 % puro y local (sin red ni servicios externos).
 */

import type {
  EditorAssetRef,
  EditorBaseImage,
  EditorMapRecord,
  EditorPoint2D,
  EditorRoofZone,
  EditorWallShape
} from '../../types/mapEditor';
import {
  extractMarchingSquaresLoops,
  simplifyClosedLoopDouglasPeucker
} from './caveEngine';
import { createPolygonRoofZone } from './roofAndLayersEngine';
import {
  createEditorWallShape,
  syncWallsSolidSegmentsWithPortals
} from './wallAndPortalEngine';
import { computeTerrainMaskDimensions } from './editorMapStorage';
import { createEmptyFloorBrushData } from './floorBrushEngine';
import { computeLiquidMaskDimensions } from './liquidEngine';

export interface GridCalibrationInput {
  /** Rectángulo arrastrado en coordenadas del mundo sobre N×M casillas de la imagen. */
  rect: { x0: number; y0: number; x1: number; y1: number };
  /** Número de casillas horizontales cubiertas por el rectángulo (N >= 1). */
  cellCols: number;
  /** Número de casillas verticales cubiertas por el rectángulo (M >= 1). */
  cellRows: number;
  imageWidth: number;
  imageHeight: number;
  currentOffsetX?: number;
  currentOffsetY?: number;
}

export interface GridCalibrationResult {
  pixelsPerGrid: number;
  offsetX: number;
  offsetY: number;
  cols: number;
  rows: number;
  deltaOffsetX: number;
  deltaOffsetY: number;
  /** Tamaño de casilla en X e Y en la imagen original (antes de igualar a cuadradas). */
  pxX?: number;
  pxY?: number;
  /** Escala no uniforme para igualar casillas rectangulares a cuadradas (1 cuando ya son cuadradas). */
  scaleX?: number;
  scaleY?: number;
  /** true cuando pxX y pxY difieren más de un 1 % y se estira la imagen para cuadrar las casillas. */
  needsSquaring?: boolean;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

const NON_SQUARE_CELL_TOLERANCE = 0.01; // 1 %

/**
 * Si `pxX` y `pxY` difieren más de un 1 %, iguala las casillas a cuadradas tomando el mayor
 * de los dos como `pixelsPerGrid` (para no perder resolución) y devolviendo `scaleX`/`scaleY`
 * para estirar la capa base. Si difieren <= 1 %, mantiene `scaleX = 1, scaleY = 1`.
 */
export function computeSquareCellScaling(
  rawPxX: number,
  rawPxY: number
): {
  pixelsPerGrid: number;
  pxX: number;
  pxY: number;
  scaleX: number;
  scaleY: number;
  needsSquaring: boolean;
} {
  const pxX = Math.max(16, Math.min(1024, round2(rawPxX)));
  const pxY = Math.max(16, Math.min(1024, round2(rawPxY)));
  const maxPx = Math.max(pxX, pxY);
  const relDiff = maxPx > 0 ? Math.abs(pxX - pxY) / maxPx : 0;

  if (relDiff > NON_SQUARE_CELL_TOLERANCE) {
    const pixelsPerGrid = maxPx;
    return {
      pixelsPerGrid,
      pxX,
      pxY,
      scaleX: Number((pixelsPerGrid / pxX).toFixed(6)),
      scaleY: Number((pixelsPerGrid / pxY).toFixed(6)),
      needsSquaring: true
    };
  }

  return {
    pixelsPerGrid: pxX,
    pxX,
    pxY,
    scaleX: 1,
    scaleY: 1,
    needsSquaring: false
  };
}

function formatGridPxEs(value: number): string {
  const rounded = round2(value);
  return String(rounded).replace('.', ',');
}

/**
 * Formatea el texto de aviso de detección automática de cuadrícula, indicando cuando
 * las casillas originales son rectangulares y se igualan a cuadradas.
 */
export function formatGridDetectionLabel(
  det: Pick<GridCalibrationResult, 'cols' | 'rows' | 'pixelsPerGrid' | 'pxX' | 'pxY' | 'needsSquaring'>
): string {
  if (det.needsSquaring && det.pxX && det.pxY) {
    return `Detectada: ${det.cols}×${det.rows} casillas (${formatGridPxEs(det.pxX)}×${formatGridPxEs(det.pxY)} px, se igualan a cuadradas)`;
  }
  return `Detectada: ${det.cols}×${det.rows} casillas (${formatGridPxEs(det.pixelsPerGrid)} px)`;
}

/**
 * Normaliza el desplazamiento de la imagen al intervalo `(-pixelsPerGrid / 2, pixelsPerGrid / 2]`
 * de forma que `(coordPx + offset) ≡ 0 (mod pixelsPerGrid)` con el menor desplazamiento posible,
 * evitando franjas vacías a la izquierda o arriba.
 */
function normalizeSignedGridOffset(coordPx: number, pixelsPerGrid: number): number {
  const rem = ((coordPx % pixelsPerGrid) + pixelsPerGrid) % pixelsPerGrid;
  const signed = rem <= pixelsPerGrid * 0.5 ? -rem : pixelsPerGrid - rem;
  return Math.abs(signed) < 0.01 ? 0 : round2(signed);
}

/**
 * Calcula `pixelsPerGrid`, el desplazamiento de la imagen `(offsetX, offsetY)` y las dimensiones
 * `cols × rows` del mapa para que las líneas de la cuadrícula del editor (`k * pixelsPerGrid`)
 * coincidan exactamente con la cuadrícula dibujada en la imagen sin añadir filas ni columnas vacías.
 *
 * Si `ancho_imagen / px` está a menos del 2 % de un entero, ajusta `pixelsPerGrid` a
 * `ancho_imagen / cols` exacto (y análogamente con el alto si el ancho no cuadró).
 */
export function computeGridCalibrationFromRect(
  input: GridCalibrationInput
): GridCalibrationResult {
  const safeCols = Math.max(1, Math.round(Number(input.cellCols) || 1));
  const safeRows = Math.max(1, Math.round(Number(input.cellRows) || 1));
  const curOffX = Number(input.currentOffsetX) || 0;
  const curOffY = Number(input.currentOffsetY) || 0;

  const rectLeftWorld = Math.min(input.rect.x0, input.rect.x1);
  const rectTopWorld = Math.min(input.rect.y0, input.rect.y1);
  const rectW = Math.max(8, Math.abs(input.rect.x1 - input.rect.x0));
  const rectH = Math.max(8, Math.abs(input.rect.y1 - input.rect.y0));

  // Coordenadas del borde superior-izquierdo del rectángulo dentro de la propia imagen (en px de imagen)
  const imgRectLeft = rectLeftWorld - curOffX;
  const imgRectTop = rectTopWorld - curOffY;

  const pxPerCellX = rectW / safeCols;
  const pxPerCellY = rectH / safeRows;
  const rawPpg = Math.max(16, Math.min(1024, (pxPerCellX + pxPerCellY) * 0.5));

  const imgW = Math.max(16, Number(input.imageWidth) || 256);
  const imgH = Math.max(16, Number(input.imageHeight) || 256);

  // Si ancho_imagen / rawPpg está a menos del 2 % de un entero, ajustar px/casilla a ancho_imagen / cols exacto
  const exactCols = imgW / rawPpg;
  const roundedCols = Math.max(1, Math.round(exactCols));
  const exactRows = imgH / rawPpg;
  const roundedRows = Math.max(1, Math.round(exactRows));

  let pixelsPerGrid = round2(rawPpg);
  if (Math.abs(exactCols - roundedCols) / roundedCols <= 0.02) {
    pixelsPerGrid = Math.max(16, Math.min(1024, round2(imgW / roundedCols)));
  } else if (Math.abs(exactRows - roundedRows) / roundedRows <= 0.02) {
    pixelsPerGrid = Math.max(16, Math.min(1024, round2(imgH / roundedRows)));
  }

  const cols = Math.max(1, Math.round(imgW / pixelsPerGrid));
  const rows = Math.max(1, Math.round(imgH / pixelsPerGrid));

  const offsetX = normalizeSignedGridOffset(imgRectLeft, pixelsPerGrid);
  const offsetY = normalizeSignedGridOffset(imgRectTop, pixelsPerGrid);

  return {
    pixelsPerGrid,
    offsetX,
    offsetY,
    cols,
    rows,
    deltaOffsetX: round2(offsetX - curOffX),
    deltaOffsetY: round2(offsetY - curOffY)
  };
}

/**
 * Plan B sin arrastrar: calcula `pxX = imageWidth / cols` y `pxY = imageHeight / rows` por separado,
 * aplicando la misma igualación a casillas cuadradas cuando difieren más de un 1 %.
 */
export function computeGridCalibrationFromDimensions(params: {
  cols: number;
  rows: number;
  imageWidth: number;
  imageHeight: number;
  currentOffsetX?: number;
  currentOffsetY?: number;
}): GridCalibrationResult {
  const safeCols = Math.max(1, Math.min(300, Math.round(Number(params.cols) || 1)));
  const safeRows = Math.max(1, Math.min(300, Math.round(Number(params.rows) || 1)));
  const imgW = Math.max(16, Number(params.imageWidth) || 256);
  const imgH = Math.max(16, Number(params.imageHeight) || 256);
  const curOffX = Number(params.currentOffsetX) || 0;
  const curOffY = Number(params.currentOffsetY) || 0;

  const rawPxX = imgW / safeCols;
  const rawPxY = imgH / safeRows;
  const sq = computeSquareCellScaling(rawPxX, rawPxY);

  return {
    pixelsPerGrid: sq.pixelsPerGrid,
    pxX: sq.pxX,
    pxY: sq.pxY,
    scaleX: sq.scaleX,
    scaleY: sq.scaleY,
    needsSquaring: sq.needsSquaring,
    offsetX: 0,
    offsetY: 0,
    cols: safeCols,
    rows: safeRows,
    deltaOffsetX: round2(-curOffX),
    deltaOffsetY: round2(-curOffY)
  };
}

export type AutoGridConfidence = 'high' | 'medium' | 'low';

export interface AutoGridDetectionResult extends GridCalibrationResult {
  confidence: AutoGridConfidence;
  /** Puntuación normalizada [0..1] de confianza de la detección. */
  confidenceScore: number;
  /** Periodo bruto detectado en X e Y (en px de la imagen original). */
  periodX: number | null;
  periodY: number | null;
  axisScoreX: number;
  axisScoreY: number;
  /** True si se ajustó a un entero de columnas o filas por estar a menos del 2 %. */
  snappedToInteger: boolean;
}

export interface AutoGridDetectionOptions {
  /** Periodo mínimo buscado en px (por defecto 40). */
  minPeriodPx?: number;
  /** Periodo máximo buscado en px (por defecto 300). */
  maxPeriodPx?: number;
  /** Ventana de media móvil para quitar la tendencia en px (por defecto 15). */
  movingAvgWindowPx?: number;
  /** Escala respecto a la imagen original si se analizó reducida (por defecto 1). */
  analysisScale?: number;
  /** Dimensiones originales de la imagen (por defecto width/height del buffer RGBA). */
  originalWidth?: number;
  originalHeight?: number;
  currentOffsetX?: number;
  currentOffsetY?: number;
}

/**
 * Resta una media móvil centrada de ventana `windowPx` en O(N) mediante sumas prefijo
 * y centra el resultado en media 0.
 */
function detrendProfileMovingAverage(profile: Float64Array, windowPx: number): Float64Array {
  const n = profile.length;
  const out = new Float64Array(n);
  if (n === 0) return out;

  const w = Math.max(3, Math.round(windowPx) | 1);
  const half = Math.floor(w / 2);
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefix[i + 1] = prefix[i] + profile[i];
  }

  let mean = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(n - 1, i + half);
    const avg = (prefix[b + 1] - prefix[a]) / (b - a + 1);
    const v = profile[i] - avg;
    out[i] = v;
    mean += v;
  }
  mean /= n;
  for (let i = 0; i < n; i++) {
    out[i] -= mean;
  }
  return out;
}

interface AxisPeriodEstimate {
  period: number | null;
  score: number;
  harmonicMatches: number;
  signalStd: number;
}

function sampleLinear(arr: Float64Array, pos: number): number {
  const n = arr.length;
  if (pos <= 0) return arr[0] ?? 0;
  if (pos >= n - 1) return arr[n - 1] ?? 0;
  const i0 = Math.floor(pos);
  const frac = pos - i0;
  return arr[i0] * (1 - frac) + arr[i0 + 1] * frac;
}

/**
 * Busca el periodo fundamental en `[minPeriod, maxPeriod]` mediante autocorrelación normalizada
 * verificando la coherencia de armónicos `k * T` y penalizando sub-armónicos `(k - 0.5) * T` y `T / 3`
 * para no confundir `2T` o `3T` con el periodo fundamental.
 */
function estimateAxisPeriodAutocorr(
  detrended: Float64Array,
  minPeriod: number,
  maxPeriod: number
): AxisPeriodEstimate {
  const n = detrended.length;
  let totalSq = 0;
  for (let i = 0; i < n; i++) {
    totalSq += detrended[i] * detrended[i];
  }
  const signalStd = Math.sqrt(totalSq / Math.max(1, n));
  if (signalStd < 1e-4 || n < minPeriod * 2) {
    return { period: null, score: 0, harmonicMatches: 0, signalStd };
  }

  const effectiveMaxPeriod = Math.min(maxPeriod, Math.floor(n / 2.2));
  if (effectiveMaxPeriod < minPeriod) {
    return { period: null, score: 0, harmonicMatches: 0, signalStd };
  }

  const maxLag = Math.min(Math.floor(n * 0.85), Math.ceil(effectiveMaxPeriod * 4) + 4);
  const autocorr = new Float64Array(maxLag + 1);
  autocorr[0] = 1;

  // Sumas acumuladas de cuadrados para normalización Cauchy-Schwarz en O(1) por lag
  const sqPrefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    sqPrefix[i + 1] = sqPrefix[i] + detrended[i] * detrended[i];
  }

  for (let lag = 1; lag <= maxLag; lag++) {
    const count = n - lag;
    let dot = 0;
    for (let i = 0; i < count; i++) {
      dot += detrended[i] * detrended[i + lag];
    }
    const normA = sqPrefix[count];
    const normB = sqPrefix[n] - sqPrefix[lag];
    const denom = Math.sqrt(normA * normB);
    autocorr[lag] = denom > 1e-9 ? dot / denom : 0;
  }

  const evalHarmonicScore = (T: number): { score: number; matches: number } => {
    const maxK = Math.min(6, Math.floor(maxLag / T));
    if (maxK < 1) return { score: -1, matches: 0 };

    let posSum = 0;
    let weightSum = 0;
    let matches = 0;
    let halfSum = 0;
    let halfCount = 0;

    for (let k = 1; k <= maxK; k++) {
      const lag = k * T;
      const rVal = sampleLinear(autocorr, lag);
      const w = 1 / Math.sqrt(k);
      posSum += rVal * w;
      weightSum += w;
      if (rVal > 0.08) matches++;

      const halfLag = (k - 0.5) * T;
      if (halfLag >= 3 && halfLag <= maxLag) {
        halfSum += Math.max(0, sampleLinear(autocorr, halfLag));
        halfCount++;
      }
    }

    const fundamentalAvg = posSum / Math.max(1e-6, weightSum);
    const halfAvg = halfCount > 0 ? halfSum / halfCount : 0;

    // Penalización adicional por tercio de periodo si T/3 cae dentro del rango válido
    let thirdPenalty = 0;
    const thirdLag = T / 3;
    if (thirdLag >= minPeriod * 0.9 && thirdLag <= maxLag) {
      thirdPenalty = Math.max(0, sampleLinear(autocorr, thirdLag)) * 0.5;
    }

    const r1 = sampleLinear(autocorr, T);
    if (r1 < 0.05) {
      return { score: fundamentalAvg * 0.25 - halfAvg * 0.65 - thirdPenalty, matches };
    }

    // Pequeña bonificación si varios armónicos coinciden
    const harmonicBonus = maxK >= 2 ? (matches / maxK) * 0.06 : 0;
    const score = fundamentalAvg - halfAvg * 0.65 - thirdPenalty + harmonicBonus;
    return { score, matches };
  };

  // Barrido grueso cada 0.5 px
  let bestT = minPeriod;
  let bestScore = -Infinity;
  let bestMatches = 0;

  for (let T = minPeriod; T <= effectiveMaxPeriod; T += 0.5) {
    const res = evalHarmonicScore(T);
    if (res.score > bestScore) {
      bestScore = res.score;
      bestT = T;
      bestMatches = res.matches;
    }
  }

  // Refinamiento fino alrededor del pico (paso 0.05 px)
  const refineStart = Math.max(minPeriod, bestT - 1.5);
  const refineEnd = Math.min(effectiveMaxPeriod, bestT + 1.5);
  for (let T = refineStart; T <= refineEnd + 1e-6; T += 0.05) {
    const res = evalHarmonicScore(T);
    if (res.score > bestScore) {
      bestScore = res.score;
      bestT = T;
      bestMatches = res.matches;
    }
  }

  return {
    period: bestScore > 0.04 ? bestT : null,
    score: Math.max(0, bestScore),
    harmonicMatches: bestMatches,
    signalStd
  };
}

/**
 * Calcula la fase (desplazamiento en px dentro de `[0, period)`) correlacionando un peine de
 * impulsos de periodo `period` contra el perfil sin tendencia.
 */
function estimateAxisPhaseComb(
  detrended: Float64Array,
  period: number,
  signalStd: number
): { phasePx: number; combSnr: number } {
  const n = detrended.length;
  if (n === 0 || period <= 1) return { phasePx: 0, combSnr: 0 };

  const evalComb = (phi: number): number => {
    let sum = 0;
    let count = 0;
    for (let pos = phi; pos < n - 1; pos += period) {
      sum += sampleLinear(detrended, pos);
      count++;
    }
    return count > 0 ? Math.abs(sum / count) : 0;
  };

  let bestPhi = 0;
  let bestVal = -1;
  const coarseStep = 0.5;
  for (let phi = 0; phi < period; phi += coarseStep) {
    const v = evalComb(phi);
    if (v > bestVal) {
      bestVal = v;
      bestPhi = phi;
    }
  }

  // Refinamiento sub-píxel (paso 0.1 px)
  for (let delta = -0.8; delta <= 0.8 + 1e-6; delta += 0.1) {
    const phi = (((bestPhi + delta) % period) + period) % period;
    const v = evalComb(phi);
    if (v > bestVal) {
      bestVal = v;
      bestPhi = phi;
    }
  }

  const combSnr = signalStd > 1e-6 ? bestVal / signalStd : 0;
  return { phasePx: bestPhi, combSnr };
}

/**
 * Detecta automáticamente la cuadrícula de una imagen RGBA:
 * 1. Perfil de luminancia media por columna (X) y por fila (Y).
 * 2. Eliminación de tendencia restando una media móvil (~15 px).
 * 3. Búsqueda del periodo fundamental en `[40, 300]` px por autocorrelación verificando armónicos.
 * 4. Cálculo de fase (desplazamiento) correlacionando un peine con ese periodo.
 * 5. Ajuste exacto a entero si `ancho / periodo` (o `alto / periodo`) está a menos del 2 % de un entero.
 */
export function detectGridFromImageRgba(
  rgbaData: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options?: AutoGridDetectionOptions
): AutoGridDetectionResult {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const scale = Math.max(0.05, Number(options?.analysisScale) || 1);
  const origW = Math.max(16, Math.round(options?.originalWidth ?? w / scale));
  const origH = Math.max(16, Math.round(options?.originalHeight ?? h / scale));
  const curOffX = Number(options?.currentOffsetX) || 0;
  const curOffY = Number(options?.currentOffsetY) || 0;

  const minPeriodOrig = Math.max(16, Number(options?.minPeriodPx) || 40);
  const maxPeriodOrig = Math.max(minPeriodOrig + 10, Number(options?.maxPeriodPx) || 300);
  const minPeriodScaled = Math.max(8, minPeriodOrig * scale);
  const maxPeriodScaled = Math.max(minPeriodScaled + 4, maxPeriodOrig * scale);
  const movingAvgWin = Math.max(5, Math.round((options?.movingAvgWindowPx ?? 15) * scale));

  // 1. Perfiles de luminancia media por columna y por fila
  const profileX = new Float64Array(w);
  const profileY = new Float64Array(h);
  const invH = 1 / h;
  const invW = 1 / w;

  for (let y = 0; y < h; y++) {
    const rowOff = y * w * 4;
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      const i = rowOff + x * 4;
      const lum = 0.299 * rgbaData[i] + 0.587 * rgbaData[i + 1] + 0.114 * rgbaData[i + 2];
      profileX[x] += lum;
      rowSum += lum;
    }
    profileY[y] = rowSum * invW;
  }
  for (let x = 0; x < w; x++) {
    profileX[x] *= invH;
  }

  // 2. Quitar tendencia mediante media móvil (~15 px)
  const detrendX = detrendProfileMovingAverage(profileX, movingAvgWin);
  const detrendY = detrendProfileMovingAverage(profileY, movingAvgWin);

  // 3. Periodo fundamental por autocorrelación + armónicos
  const estX = estimateAxisPeriodAutocorr(detrendX, minPeriodScaled, maxPeriodScaled);
  const estY = estimateAxisPeriodAutocorr(detrendY, minPeriodScaled, maxPeriodScaled);

  const periodXOrig = estX.period !== null ? estX.period / scale : null;
  const periodYOrig = estY.period !== null ? estY.period / scale : null;

  // Si no se encontró periodo útil en ningún eje, devolver estimación de respaldo con confianza baja
  if (
    (periodXOrig === null || !Number.isFinite(periodXOrig)) &&
    (periodYOrig === null || !Number.isFinite(periodYOrig))
  ) {
    const fallbackCols = Math.max(4, Math.min(60, Math.round(origW / 80)));
    const fallbackPpg = round2(origW / fallbackCols);
    const fallbackRows = Math.max(4, Math.round(origH / fallbackPpg));
    return {
      pixelsPerGrid: fallbackPpg,
      pxX: fallbackPpg,
      pxY: fallbackPpg,
      scaleX: 1,
      scaleY: 1,
      needsSquaring: false,
      offsetX: 0,
      offsetY: 0,
      cols: fallbackCols,
      rows: fallbackRows,
      deltaOffsetX: round2(-curOffX),
      deltaOffsetY: round2(-curOffY),
      confidence: 'low',
      confidenceScore: 0,
      periodX: null,
      periodY: null,
      axisScoreX: round2(estX.score),
      axisScoreY: round2(estY.score),
      snappedToInteger: false
    };
  }

  // Calcular periodo por eje por separado (respaldando con el otro eje si uno falló o tuvo ruido extremo)
  const bothDetected =
    periodXOrig !== null &&
    Number.isFinite(periodXOrig) &&
    periodYOrig !== null &&
    Number.isFinite(periodYOrig);

  let rawPxX: number;
  let rawPxY: number;
  let axesAgree = false;
  let axesBothStrong = false;

  if (bothDetected) {
    const relDiff = Math.abs(periodXOrig! - periodYOrig!) / Math.max(periodXOrig!, periodYOrig!);
    if (relDiff <= NON_SQUARE_CELL_TOLERANCE) {
      // Ya son cuadradas (<= 1 %): promediar ponderadamente por confianza para máxima precisión
      axesAgree = true;
      const wx = Math.max(0.05, estX.score);
      const wy = Math.max(0.05, estY.score);
      const avg = (periodXOrig! * wx + periodYOrig! * wy) / (wx + wy);
      rawPxX = avg;
      rawPxY = avg;
    } else if (relDiff <= 0.25 && estX.score >= 0.14 && estY.score >= 0.14) {
      // Casillas rectangulares reales (p. ej. 63×67 px en imágenes de IA): mantener cada eje por separado
      rawPxX = periodXOrig!;
      rawPxY = periodYOrig!;
      axesBothStrong = true;
    } else if (relDiff <= 0.04) {
      axesAgree = true;
      const wx = Math.max(0.05, estX.score);
      const wy = Math.max(0.05, estY.score);
      const avg = (periodXOrig! * wx + periodYOrig! * wy) / (wx + wy);
      rawPxX = avg;
      rawPxY = avg;
    } else {
      // Un eje es claramente dominante y el otro es espurio
      const dominant = estX.score >= estY.score ? periodXOrig! : periodYOrig!;
      rawPxX = dominant;
      rawPxY = dominant;
    }
  } else {
    const single = (periodXOrig ?? periodYOrig)!;
    rawPxX = single;
    rawPxY = single;
  }

  // 4. Regla del 2 % por eje: si ancho/pxX está a <= 2 % de un entero, ajustar pxX = ancho/cols (e igual en Y)
  const exactCols = origW / rawPxX;
  const roundedCols = Math.max(1, Math.round(exactCols));
  const colErr = Math.abs(exactCols - roundedCols) / roundedCols;

  const exactRows = origH / rawPxY;
  const roundedRows = Math.max(1, Math.round(exactRows));
  const rowErr = Math.abs(exactRows - roundedRows) / roundedRows;

  let finalPxX = Math.max(16, Math.min(1024, round2(rawPxX)));
  let finalPxY = Math.max(16, Math.min(1024, round2(rawPxY)));
  let cols = roundedCols;
  let rows = roundedRows;
  let snappedToInteger = false;

  if (axesAgree) {
    // Caso cuadrado clásico: mantener exactamente el comportamiento previo sin introducir estiramiento
    if (colErr <= 0.02) {
      cols = roundedCols;
      const ppg = Math.max(16, Math.min(1024, round2(origW / cols)));
      finalPxX = ppg;
      finalPxY = ppg;
      rows = Math.max(1, Math.round(origH / ppg));
      snappedToInteger = true;
    } else if (rowErr <= 0.02) {
      rows = roundedRows;
      const ppg = Math.max(16, Math.min(1024, round2(origH / rows)));
      finalPxX = ppg;
      finalPxY = ppg;
      cols = Math.max(1, Math.round(origW / ppg));
      snappedToInteger = true;
    }
  } else {
    if (colErr <= 0.02) {
      cols = roundedCols;
      finalPxX = Math.max(16, Math.min(1024, round2(origW / cols)));
      snappedToInteger = true;
    } else {
      cols = Math.max(1, Math.round(origW / finalPxX));
    }
    if (rowErr <= 0.02) {
      rows = roundedRows;
      finalPxY = Math.max(16, Math.min(1024, round2(origH / rows)));
      snappedToInteger = true;
    } else {
      rows = Math.max(1, Math.round(origH / finalPxY));
    }
  }

  // Igualar a casillas cuadradas si pxX y pxY difieren más de un 1 %
  const sq = computeSquareCellScaling(finalPxX, finalPxY);
  const pixelsPerGrid = sq.pixelsPerGrid;

  // 5. Fase (desplazamiento) correlacionando un peine por cada eje con su propio periodo en la imagen original
  const phaseX = estimateAxisPhaseComb(detrendX, sq.pxX * scale, estX.signalStd);
  const phaseY = estimateAxisPhaseComb(detrendY, sq.pxY * scale, estY.signalStd);

  let offsetX = normalizeSignedGridOffset((phaseX.phasePx / scale) * sq.scaleX, pixelsPerGrid);
  let offsetY = normalizeSignedGridOffset((phaseY.phasePx / scale) * sq.scaleY, pixelsPerGrid);
  if (Math.abs(offsetX) < 0.75) offsetX = 0;
  if (Math.abs(offsetY) < 0.75) offsetY = 0;

  // 6. Nivel de confianza
  const bestAxisScore = Math.max(estX.score, estY.score);
  const meanAxisScore = (estX.score + estY.score) * 0.5;
  const avgCombSnr = (phaseX.combSnr + phaseY.combSnr) * 0.5;
  const harmonicSupport =
    Math.min(1, (estX.harmonicMatches + estY.harmonicMatches) / 6);

  let confidenceScore =
    Math.min(1, bestAxisScore / 0.45) * 0.45 +
    Math.min(1, meanAxisScore / 0.35) * 0.25 +
    Math.min(1, avgCombSnr / 1.4) * 0.15 +
    harmonicSupport * 0.15;

  if (axesAgree || axesBothStrong) {
    confidenceScore = Math.min(1, confidenceScore + 0.15);
  } else if (periodXOrig !== null && periodYOrig !== null) {
    confidenceScore *= 0.75;
  }
  confidenceScore = Math.max(0, Math.min(1, round2(confidenceScore)));

  let confidence: AutoGridConfidence = 'low';
  if (confidenceScore >= 0.55 && (axesAgree || axesBothStrong || bestAxisScore >= 0.35)) {
    confidence = 'high';
  } else if (confidenceScore >= 0.3 && bestAxisScore >= 0.14) {
    confidence = 'medium';
  }

  return {
    pixelsPerGrid,
    pxX: sq.pxX,
    pxY: sq.pxY,
    scaleX: sq.scaleX,
    scaleY: sq.scaleY,
    needsSquaring: sq.needsSquaring,
    offsetX,
    offsetY,
    cols,
    rows,
    deltaOffsetX: round2(offsetX - curOffX),
    deltaOffsetY: round2(offsetY - curOffY),
    confidence,
    confidenceScore,
    periodX: periodXOrig !== null ? round2(periodXOrig) : null,
    periodY: periodYOrig !== null ? round2(periodYOrig) : null,
    axisScoreX: round2(estX.score),
    axisScoreY: round2(estY.score),
    snappedToInteger
  };
}

/**
 * Decodifica una imagen local (`Blob` o data URL) en un canvas temporal y ejecuta
 * `detectGridFromImageRgba` de forma 100 % local en el navegador.
 */
export async function detectGridFromImageSource(
  source: Blob | string,
  options?: Omit<AutoGridDetectionOptions, 'analysisScale' | 'originalWidth' | 'originalHeight'>
): Promise<AutoGridDetectionResult | null> {
  if (typeof document === 'undefined') return null;

  let objectUrl: string | null = null;
  try {
    const srcUrl =
      typeof source === 'string'
        ? source
        : ((objectUrl = URL.createObjectURL(source)), objectUrl);

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = srcUrl;
    });

    const origW = img.naturalWidth || img.width;
    const origH = img.naturalHeight || img.height;
    if (origW < 40 || origH < 40) return null;

    // Mantener resolución nativa hasta 3072 px para no perder nitidez de líneas de 1 px
    const maxDim = Math.max(origW, origH);
    const scale = maxDim > 3072 ? 3072 / maxDim : 1;
    const canvasW = Math.max(1, Math.round(origW * scale));
    const canvasH = Math.max(1, Math.round(origH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvasW, canvasH);
    const imgData = ctx.getImageData(0, 0, canvasW, canvasH);

    return detectGridFromImageRgba(imgData.data, canvasW, canvasH, {
      ...options,
      analysisScale: scale,
      originalWidth: origW,
      originalHeight: origH
    });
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
  }
}

/**
 * Ajuste fino con flechas del teclado (±dx, ±dy en píxeles) del desplazamiento de la imagen base.
 */
export function nudgeBaseImageGridOffset(params: {
  offsetX: number;
  offsetY: number;
  dx: number;
  dy: number;
  imageWidth: number;
  imageHeight: number;
  pixelsPerGrid: number;
}): { offsetX: number; offsetY: number; cols: number; rows: number } {
  const ppg = Math.max(16, params.pixelsPerGrid || 256);
  const rawOffsetX = (Number(params.offsetX) || 0) + (Number(params.dx) || 0);
  const rawOffsetY = (Number(params.offsetY) || 0) + (Number(params.dy) || 0);
  const offsetX = round2(rawOffsetX);
  const offsetY = round2(rawOffsetY);
  const cols = Math.max(1, Math.round(params.imageWidth / ppg));
  const rows = Math.max(1, Math.round(params.imageHeight / ppg));
  return { offsetX, offsetY, cols, rows };
}

/**
 * Aplica el resultado de calibración o ajuste fino al documento del mapa, desplazando también
 * los elementos vectoriales ya trazados sobre la imagen para que sigan alineados con ella.
 */
export function applyCalibrationToEditorMap(
  doc: EditorMapRecord,
  patch: {
    pixelsPerGrid: number;
    offsetX: number;
    offsetY: number;
    cols: number;
    rows: number;
    scaleX?: number;
    scaleY?: number;
  }
): EditorMapRecord {
  if (!doc.baseImage) return doc;
  const dx = patch.offsetX - (doc.baseImage.offsetX || 0);
  const dy = patch.offsetY - (doc.baseImage.offsetY || 0);

  const shiftPt = (p: EditorPoint2D): EditorPoint2D => ({ x: p.x + dx, y: p.y + dy });
  const nextScaleX =
    typeof patch.scaleX === 'number' && Number.isFinite(patch.scaleX) && patch.scaleX > 0
      ? patch.scaleX
      : doc.baseImage.scaleX ?? 1;
  const nextScaleY =
    typeof patch.scaleY === 'number' && Number.isFinite(patch.scaleY) && patch.scaleY > 0
      ? patch.scaleY
      : doc.baseImage.scaleY ?? 1;
  const nextBaseImage: EditorBaseImage = {
    ...doc.baseImage,
    offsetX: patch.offsetX,
    offsetY: patch.offsetY,
    scaleX: nextScaleX,
    scaleY: nextScaleY
  };

  const shiftedPortals = (doc.portals || []).map((p) => ({
    ...p,
    x: p.x + dx,
    y: p.y + dy,
    bounds: [shiftPt(p.bounds[0]), shiftPt(p.bounds[1])] as [EditorPoint2D, EditorPoint2D]
  }));

  const rawWalls = (doc.walls || []).map((w) => {
    const nextCurves = w.segmentCurves
      ? Object.fromEntries(
          Object.entries(w.segmentCurves).map(([k, v]) => [k, { cp: shiftPt(v.cp) }])
        )
      : undefined;
    return {
      ...w,
      points: w.points.map(shiftPt),
      ...(nextCurves ? { segmentCurves: nextCurves } : {})
    };
  });
  const shiftedWalls = syncWallsSolidSegmentsWithPortals(rawWalls, shiftedPortals);

  const colsChanged = patch.cols !== doc.cols || patch.rows !== doc.rows;
  const terrainDims = colsChanged
    ? computeTerrainMaskDimensions(patch.cols, patch.rows)
    : { maskWidth: doc.terrain.maskWidth, maskHeight: doc.terrain.maskHeight };
  const floorEmpty = colsChanged ? createEmptyFloorBrushData(patch.cols, patch.rows) : null;
  const liqDims = colsChanged
    ? computeLiquidMaskDimensions(patch.cols, patch.rows)
    : {
        maskWidth: doc.liquid?.maskWidth ?? 480,
        maskHeight: doc.liquid?.maskHeight ?? 320
      };

  return {
    ...doc,
    cols: patch.cols,
    rows: patch.rows,
    pixelsPerGrid: patch.pixelsPerGrid,
    baseImage: nextBaseImage,
    terrain: colsChanged
      ? {
          slots: doc.terrain.slots,
          maskWidth: terrainDims.maskWidth,
          maskHeight: terrainDims.maskHeight,
          blendMaps: {}
        }
      : doc.terrain,
    floorBrush: floorEmpty ? floorEmpty : doc.floorBrush,
    liquid: colsChanged
      ? {
          maskWidth: liqDims.maskWidth,
          maskHeight: liqDims.maskHeight,
          masks: {},
          animateInEditor: doc.liquid?.animateInEditor !== false
        }
      : doc.liquid,
    floorPatterns: (doc.floorPatterns || []).map((pat) => ({
      ...pat,
      points: pat.points.map(shiftPt)
    })),
    paths: (doc.paths || []).map((pathItem) => ({
      ...pathItem,
      points: pathItem.points.map(shiftPt)
    })),
    walls: shiftedWalls,
    portals: shiftedPortals,
    objects: (doc.objects || []).map((obj) => ({
      ...obj,
      x: obj.x + dx,
      y: obj.y + dy
    })),
    roofs: (doc.roofs || []).map((roof) => ({
      ...roof,
      ...(roof.x !== undefined ? { x: roof.x + dx } : {}),
      ...(roof.y !== undefined ? { y: roof.y + dy } : {}),
      contour: roof.contour.map(shiftPt)
    })),
    lights: (doc.lights || []).map((l) => ({
      ...l,
      x: l.x + dx,
      y: l.y + dy
    })),
    updatedAt: Date.now()
  };
}

export const WAND_ESCAPED_WARNING_TEXT = 'La zona se ha escapado, sube Cerrar huecos';

export interface WallWandSettings {
  /** Umbral de oscuridad de pared (percentil de luminancia 5..45, por defecto 15). */
  wallDarknessPercentile: number;
  /** Radio de cierre morfológico en casillas para sellar huecos de puertas/ventanas (por defecto 0,15). */
  closeGapsCells: number;
  /** Enderezar ángulos a 0/45/90° y vértices a medias casillas (por defecto true). */
  straighten: boolean;
  /** Modo "Casa entera": une salas contiguas y devuelve solo el contorno exterior. */
  wholeHouse: boolean;
}

export const DEFAULT_WALL_WAND_SETTINGS: WallWandSettings = {
  wallDarknessPercentile: 15,
  closeGapsCells: 0.15,
  straighten: true,
  wholeHouse: false
};

export interface WallWandFillParams {
  rgbaData: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  seedX: number;
  seedY: number;
  /** Tamaño natural de la imagen y cuadrícula para convertir casillas <-> píxeles de máscara. */
  imageNaturalWidth: number;
  imageNaturalHeight: number;
  pixelsPerGrid: number;
  imageOffsetX?: number;
  imageOffsetY?: number;
  /** Percentil de luminancia [5..45] para detectar paredes oscuras (por defecto 15). */
  wallDarknessPercentile?: number;
  /** Radio de cierre morfológico en casillas para sellar puertas/ventanas (por defecto 0,15). */
  closeGapsCells?: number;
  /** Enderezar ángulos a 0/45/90° y vértices a medias casillas (por defecto true). */
  straighten?: boolean;
  /** Modo "Casa entera": une todas las salas contiguas y genera solo el contorno exterior. */
  wholeHouse?: boolean;
  /** Máscara previa para sumar varias salas con Shift+clic (`append: true`). */
  existingMask?: Uint8Array | null;
  append?: boolean;
  /** Límite de seguridad de fracción de imagen rellenada (por defecto 0.30 = 30 %). */
  maxAreaRatio?: number;
}

export interface WallWandFillResult {
  mask: Uint8Array;
  width: number;
  height: number;
  filledPixels: number;
  areaRatio: number;
  escaped: boolean;
  warning: string | null;
  contours: EditorPoint2D[][];
}

/**
 * Transformada de distancia Chamfer en 2 pasadas (O(W*H), independiente del radio).
 * Devuelve para cada píxel la distancia en píxeles al píxel más cercano cuyo valor sea `targetVal`.
 */
function computeChamferDistanceToValue(
  mask: Uint8Array,
  width: number,
  height: number,
  targetVal: 0 | 1,
  treatBorderAsTarget: boolean
): Float32Array {
  const total = width * height;
  const INF = 1e6;
  const dist = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const isTarget = targetVal === 1 ? mask[i] !== 0 : mask[i] === 0;
    dist[i] = isTarget ? 0 : INF;
  }

  const ORTHO = 1.0;
  const DIAG = 1.41421356;

  // Pasada directa (arriba-izquierda -> abajo-derecha)
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (treatBorderAsTarget && (x === 0 || y === 0)) {
        d = Math.min(d, 1);
      }
      if (x > 0) d = Math.min(d, dist[idx - 1] + ORTHO);
      if (y > 0) {
        const up = idx - width;
        d = Math.min(d, dist[up] + ORTHO);
        if (x > 0) d = Math.min(d, dist[up - 1] + DIAG);
        if (x < width - 1) d = Math.min(d, dist[up + 1] + DIAG);
      }
      dist[idx] = d;
    }
  }

  // Pasada inversa (abajo-derecha -> arriba-izquierda)
  for (let y = height - 1; y >= 0; y--) {
    const row = y * width;
    for (let x = width - 1; x >= 0; x--) {
      const idx = row + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (treatBorderAsTarget && (x === width - 1 || y === height - 1)) {
        d = Math.min(d, 1);
      }
      if (x < width - 1) d = Math.min(d, dist[idx + 1] + ORTHO);
      if (y < height - 1) {
        const down = idx + width;
        d = Math.min(d, dist[down] + ORTHO);
        if (x > 0) d = Math.min(d, dist[down - 1] + DIAG);
        if (x < width - 1) d = Math.min(d, dist[down + 1] + DIAG);
      }
      dist[idx] = d;
    }
  }

  return dist;
}

/**
 * Dilatación morfológica separable en O(W*H) con elemento estructurante cuadrado de radio `radiusPx`:
 * sella limpiamente huecos de puertas/ventanas de hasta `2 * radiusPx` sin adelgazar el puente en el centro.
 */
function dilateBinaryMask(
  src: Uint8Array,
  width: number,
  height: number,
  radiusPx: number
): Uint8Array {
  const r = Math.max(0, Math.round(radiusPx));
  if (r <= 0) return new Uint8Array(src);
  const total = width * height;
  const horiz = new Uint8Array(total);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let count = 0;
    const initEnd = Math.min(width - 1, r);
    for (let x = 0; x <= initEnd; x++) {
      if (src[row + x] !== 0) count++;
    }
    for (let x = 0; x < width; x++) {
      if (count > 0) horiz[row + x] = 1;
      const outX = x - r;
      if (outX >= 0 && src[row + outX] !== 0) count--;
      const inX = x + r + 1;
      if (inX < width && src[row + inX] !== 0) count++;
    }
  }

  const out = new Uint8Array(total);
  for (let x = 0; x < width; x++) {
    let count = 0;
    const initEnd = Math.min(height - 1, r);
    for (let y = 0; y <= initEnd; y++) {
      if (horiz[y * width + x] !== 0) count++;
    }
    for (let y = 0; y < height; y++) {
      if (count > 0) out[y * width + x] = 1;
      const outY = y - r;
      if (outY >= 0 && horiz[outY * width + x] !== 0) count--;
      const inY = y + r + 1;
      if (inY < height && horiz[inY * width + x] !== 0) count++;
    }
  }
  return out;
}

/**
 * Erosión morfológica separable en O(W*H) con elemento estructurante cuadrado de radio `radiusPx`.
 */
function erodeBinaryMask(
  src: Uint8Array,
  width: number,
  height: number,
  radiusPx: number
): Uint8Array {
  const r = Math.max(0, Math.round(radiusPx));
  if (r <= 0) return new Uint8Array(src);
  const total = width * height;
  const horiz = new Uint8Array(total);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let zeroCount = 0;
    const initEnd = Math.min(width - 1, r);
    for (let x = 0; x <= initEnd; x++) {
      if (src[row + x] === 0) zeroCount++;
    }
    for (let x = 0; x < width; x++) {
      if (zeroCount === 0) horiz[row + x] = 1;
      const outX = x - r;
      if (outX >= 0 && src[row + outX] === 0) zeroCount--;
      const inX = x + r + 1;
      if (inX < width && src[row + inX] === 0) zeroCount++;
    }
  }

  const out = new Uint8Array(total);
  for (let x = 0; x < width; x++) {
    let zeroCount = 0;
    const initEnd = Math.min(height - 1, r);
    for (let y = 0; y <= initEnd; y++) {
      if (horiz[y * width + x] === 0) zeroCount++;
    }
    for (let y = 0; y < height; y++) {
      if (zeroCount === 0) out[y * width + x] = 1;
      const outY = y - r;
      if (outY >= 0 && horiz[outY * width + x] === 0) zeroCount--;
      const inY = y + r + 1;
      if (inY < height && horiz[inY * width + x] === 0) zeroCount++;
    }
  }
  return out;
}

function percentileFromHistogram(hist: Int32Array, totalCount: number, percentile: number): number {
  if (totalCount <= 0) return 40;
  const target = Math.max(1, Math.round((totalCount * Math.max(0, Math.min(100, percentile))) / 100));
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= target) return i;
  }
  return 255;
}

/**
 * Construye la máscara binaria de paredes (1 = pared, 0 = transitable) a partir de:
 * - píxeles oscuros (luminancia por debajo del percentil configurable, con tope seguro por contraste),
 * - bordes fuertes (gradiente Sobel alto sobre zonas relativamente oscuras),
 * - y cierre morfológico (dilatar + erosionar de radio `closeRadiusPx`) para sellar huecos de puertas y ventanas.
 */
export function buildDarkWallMask(params: {
  rgbaData: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  wallDarknessPercentile: number;
  closeRadiusPx: number;
}): { rawWallMask: Uint8Array; closedWallMask: Uint8Array; lumThreshold: number } {
  const { rgbaData, width, height, wallDarknessPercentile, closeRadiusPx } = params;
  const total = width * height;
  const lum = new Uint8Array(total);
  const hist = new Int32Array(256);
  let opaqueCount = 0;

  for (let i = 0; i < total; i++) {
    const off = i * 4;
    const a = rgbaData[off + 3];
    const l = Math.round(
      0.299 * rgbaData[off] + 0.587 * rgbaData[off + 1] + 0.114 * rgbaData[off + 2]
    );
    lum[i] = l;
    if (a >= 16) {
      hist[l]++;
      opaqueCount++;
    }
  }

  const pct = Math.max(3, Math.min(50, Number.isFinite(wallDarknessPercentile) ? wallDarknessPercentile : 15));
  const p2 = percentileFromHistogram(hist, opaqueCount, 2);
  const p50 = percentileFromHistogram(hist, opaqueCount, 50);
  const p98 = percentileFromHistogram(hist, opaqueCount, 98);
  const histPct = percentileFromHistogram(hist, opaqueCount, pct);

  // Tope de contraste para imágenes sintéticas o mapas donde las paredes ocupan menos % que el percentil
  const contrastSpan = Math.max(10, p98 - p2);
  const maxContrastLum = Math.round(p2 + contrastSpan * Math.min(0.62, 0.16 + (pct / 100) * 1.1));
  const lumThreshold = Math.max(p2 + 10, Math.min(histPct, maxContrastLum));

  const rawWallMask = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if (rgbaData[i * 4 + 3] >= 16 && lum[i] <= lumThreshold) {
      rawWallMask[i] = 1;
    }
  }

  // Reforzar con bordes fuertes (Sobel) solo en el lado oscuro del borde para no convertir vetas de madera en pared
  const strongEdgeGrad = Math.max(180, Math.round(contrastSpan * 1.35));
  const edgeMaxLum = Math.min(p50, Math.round(lumThreshold + contrastSpan * 0.18));
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      if (rawWallMask[idx] === 1 || lum[idx] > edgeMaxLum) continue;
      const tl = lum[idx - width - 1];
      const tc = lum[idx - width];
      const tr = lum[idx - width + 1];
      const ml = lum[idx - 1];
      const mr = lum[idx + 1];
      const bl = lum[idx + width - 1];
      const bc = lum[idx + width];
      const br = lum[idx + width + 1];
      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      if (Math.abs(gx) + Math.abs(gy) >= strongEdgeGrad) {
        rawWallMask[idx] = 1;
      }
    }
  }

  // Cierre morfológico: dilatar + erosionar para sellar huecos de puertas y ventanas
  const r = Math.max(0, closeRadiusPx);
  const closedWallMask =
    r >= 0.75
      ? erodeBinaryMask(dilateBinaryMask(rawWallMask, width, height, r), width, height, r)
      : new Uint8Array(rawWallMask);

  return { rawWallMask, closedWallMask, lumThreshold };
}

/** Rellena los píxeles alcanzables desde los 4 bordes de la imagen donde `blockedMask[i] === 0`. */
function floodFillFromImageBorders(
  blockedMask: Uint8Array,
  width: number,
  height: number
): Uint8Array {
  const total = width * height;
  const outside = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const enqueue = (idx: number) => {
    if (!outside[idx] && blockedMask[idx] === 0) {
      outside[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    enqueue(x);
    enqueue((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    enqueue(y * width);
    enqueue(y * width + (width - 1));
  }

  while (head < tail) {
    const curr = queue[head++];
    const cy = Math.floor(curr / width);
    const cx = curr - cy * width;
    if (cx > 0) enqueue(curr - 1);
    if (cx < width - 1) enqueue(curr + 1);
    if (cy > 0) enqueue(curr - width);
    if (cy < height - 1) enqueue(curr + width);
  }

  return outside;
}

/**
 * Endereza un polígono cerrado ajustando cada tramo a ángulos de 0/45/90°, fusionando tramos
 * consecutivos colineales e intersectando sus líneas para obtener esquinas limpias;
 * además ajusta los vértices a medias casillas (`pixelsPerGrid * 0.5`).
 */
export function straightenClosedContour(
  points: readonly EditorPoint2D[],
  pixelsPerGrid: number
): EditorPoint2D[] {
  if (points.length < 3) return points.map((p) => ({ x: p.x, y: p.y }));

  const halfCell = Math.max(4, (pixelsPerGrid || 64) * 0.5);
  const snapStepAngle = Math.PI / 4; // 0°, 45°, 90°, 135°...

  interface SnappedEdge {
    dirIdx: number; // 0..7
    nx: number; // normal unitaria
    ny: number;
    offset: number; // dot(n, mid)
    weight: number; // longitud del tramo
  }

  const rawEdges: SnappedEdge[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1.5) continue;
    const angle = Math.atan2(dy, dx);
    const dirIdx = ((Math.round(angle / snapStepAngle) % 8) + 8) % 8;
    const snappedAngle = dirIdx * snapStepAngle;
    const ux = Math.cos(snappedAngle);
    const uy = Math.sin(snappedAngle);
    const nx = -uy;
    const ny = ux;
    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5;
    rawEdges.push({
      dirIdx,
      nx,
      ny,
      offset: nx * midX + ny * midY,
      weight: len
    });
  }

  if (rawEdges.length < 3) return points.map((p) => ({ x: p.x, y: p.y }));

  // Fusionar tramos consecutivos con la misma dirección (ponderando su posición normal por longitud)
  const merged: SnappedEdge[] = [];
  for (const edge of rawEdges) {
    const prev = merged[merged.length - 1];
    if (prev && prev.dirIdx === edge.dirIdx) {
      const totalW = prev.weight + edge.weight;
      prev.offset = (prev.offset * prev.weight + edge.offset * edge.weight) / totalW;
      prev.weight = totalW;
    } else {
      merged.push({ ...edge });
    }
  }
  if (merged.length > 2 && merged[0].dirIdx === merged[merged.length - 1].dirIdx) {
    const last = merged.pop()!;
    const first = merged[0];
    const totalW = first.weight + last.weight;
    first.offset = (first.offset * first.weight + last.offset * last.weight) / totalW;
    first.weight = totalW;
  }

  // Filtrar micro-tramos muy cortos (< 18 % de una casilla) que generan dientes de sierra
  const minEdgeLen = Math.max(4, halfCell * 0.35);
  const filtered = merged.filter((e) => e.weight >= minEdgeLen);
  const edges = filtered.length >= 3 ? filtered : merged;
  if (edges.length < 3) return points.map((p) => ({ x: p.x, y: p.y }));

  // Intersectar cada par de líneas consecutivas para hallar las esquinas exactas
  const corners: EditorPoint2D[] = [];
  for (let i = 0; i < edges.length; i++) {
    const e1 = edges[(i - 1 + edges.length) % edges.length];
    const e2 = edges[i];
    const det = e1.nx * e2.ny - e1.ny * e2.nx;
    if (Math.abs(det) < 1e-4) continue;
    const ix = (e1.offset * e2.ny - e1.ny * e2.offset) / det;
    const iy = (e1.nx * e2.offset - e1.offset * e2.nx) / det;
    if (!Number.isFinite(ix) || !Number.isFinite(iy)) continue;
    // Ajustar vértice a media casilla cuando está cerca
    const snapX = Math.round(ix / halfCell) * halfCell;
    const snapY = Math.round(iy / halfCell) * halfCell;
    corners.push({
      x: Math.abs(ix - snapX) <= halfCell * 0.45 ? round2(snapX) : round2(ix),
      y: Math.abs(iy - snapY) <= halfCell * 0.45 ? round2(snapY) : round2(iy)
    });
  }

  const deduped = deduplicateCloseVertices(corners, Math.max(3, halfCell * 0.25));
  if (deduped.length < 3) return points.map((p) => ({ x: p.x, y: p.y }));

  // Eliminar vértices colineales tras el ajuste a media casilla
  const clean: EditorPoint2D[] = [];
  for (let i = 0; i < deduped.length; i++) {
    const prev = deduped[(i - 1 + deduped.length) % deduped.length];
    const curr = deduped[i];
    const next = deduped[(i + 1) % deduped.length];
    const cross = Math.abs(
      (curr.x - prev.x) * (next.y - curr.y) - (curr.y - prev.y) * (next.x - curr.x)
    );
    const baseLen = Math.hypot(next.x - prev.x, next.y - prev.y);
    if (baseLen < 1 || cross / baseLen > 1.5) {
      clean.push(curr);
    }
  }

  return clean.length >= 3 ? clean : deduped;
}

/**
 * Varita mágica "rellenar hasta las paredes":
 * 1. Detecta máscara de paredes oscuras + bordes fuertes y aplica cierre morfológico para sellar puertas/ventanas.
 * 2. Rellena desde el clic todo lo que NO es pared (ignorando color/vetas del suelo) y rellena agujeros internos (muebles/alfombras).
 * 3. Seguridad: si el relleno supera el 30 % de la imagen (se ha escapado por una puerta abierta), devuelve `escaped: true` sin crear nada.
 * 4. Desplaza el contorno al centro de la línea oscura de pared (no dentro del suelo), simplifica fuerte y endereza a 0/45/90° + medias casillas.
 * 5. Modo "Casa entera": une todas las salas contiguas y genera solo el contorno exterior.
 */
export function fillRoomUntilWalls(params: WallWandFillParams): WallWandFillResult {
  const { rgbaData, width, height } = params;
  const total = Math.max(0, width * height);
  const emptyResult = (escaped = false, warning: string | null = null, areaRatio = 0): WallWandFillResult => ({
    mask: new Uint8Array(total),
    width,
    height,
    filledPixels: 0,
    areaRatio,
    escaped,
    warning,
    contours: []
  });

  if (width < 4 || height < 4 || rgbaData.length < total * 4) {
    return emptyResult();
  }

  const natW = Math.max(16, params.imageNaturalWidth || width);
  const natH = Math.max(16, params.imageNaturalHeight || height);
  const ppg = Math.max(16, params.pixelsPerGrid || 80);
  const maskPxPerCell = Math.max(4, (ppg / natW) * width);
  const wallDarknessPercentile = params.wallDarknessPercentile ?? DEFAULT_WALL_WAND_SETTINGS.wallDarknessPercentile;
  const closeGapsCells = Math.max(0, params.closeGapsCells ?? DEFAULT_WALL_WAND_SETTINGS.closeGapsCells);
  const straighten = params.straighten ?? DEFAULT_WALL_WAND_SETTINGS.straighten;
  const wholeHouse = Boolean(params.wholeHouse);
  const maxAreaRatio = params.maxAreaRatio ?? (wholeHouse ? 0.65 : 0.30);

  const closeRadiusPx = closeGapsCells * maskPxPerCell;
  const { rawWallMask, closedWallMask } = buildDarkWallMask({
    rgbaData,
    width,
    height,
    wallDarknessPercentile,
    closeRadiusPx
  });

  // Buscar semilla no-pared cercana si el clic cayó exactamente sobre un píxel de mueble oscuro o veta
  let sx = Math.max(0, Math.min(width - 1, Math.floor(params.seedX)));
  let sy = Math.max(0, Math.min(height - 1, Math.floor(params.seedY)));
  if (closedWallMask[sy * width + sx] !== 0) {
    let found = false;
    for (let r = 1; r <= 5 && !found; r++) {
      for (let dy = -r; dy <= r && !found; dy++) {
        for (let dx = -r; dx <= r && !found; dx++) {
          const nx = sx + dx;
          const ny = sy + dy;
          if (nx >= 0 && ny >= 0 && nx < width && ny < height && closedWallMask[ny * width + nx] === 0) {
            sx = nx;
            sy = ny;
            found = true;
          }
        }
      }
    }
    if (!found) return emptyResult();
  }

  let finalMask: Uint8Array;

  if (wholeHouse) {
    // Modo "Casa entera": todo lo alcanzable desde el borde de la imagen sin cruzar pared cerrada es EXTERIOR.
    const exterior = floodFillFromImageBorders(closedWallMask, width, height);
    const seedIdx = sy * width + sx;
    if (exterior[seedIdx] !== 0) {
      return emptyResult(true, WAND_ESCAPED_WARNING_TEXT, 1);
    }

    // Componente conexa de NO-EXTERIOR que contiene la semilla (todas las salas contiguas + paredes interiores/exteriores)
    const houseComp = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;
    houseComp[seedIdx] = 1;
    queue[tail++] = seedIdx;

    while (head < tail) {
      const curr = queue[head++];
      const cy = Math.floor(curr / width);
      const cx = curr - cy * width;
      if (cx > 0 && !houseComp[curr - 1] && exterior[curr - 1] === 0) {
        houseComp[curr - 1] = 1;
        queue[tail++] = curr - 1;
      }
      if (cx < width - 1 && !houseComp[curr + 1] && exterior[curr + 1] === 0) {
        houseComp[curr + 1] = 1;
        queue[tail++] = curr + 1;
      }
      if (cy > 0 && !houseComp[curr - width] && exterior[curr - width] === 0) {
        houseComp[curr - width] = 1;
        queue[tail++] = curr - width;
      }
      if (cy < height - 1 && !houseComp[curr + width] && exterior[curr + width] === 0) {
        houseComp[curr + width] = 1;
        queue[tail++] = curr + width;
      }
    }

    // Rellenar cualquier hueco interno dentro de la huella de la casa
    const outsideHouse = floodFillFromImageBorders(houseComp, width, height);
    let filledCount = 0;
    for (let i = 0; i < total; i++) {
      if (outsideHouse[i] === 0) {
        houseComp[i] = 1;
        filledCount++;
      }
    }
    const ratio = filledCount / total;
    if (ratio > maxAreaRatio) {
      return emptyResult(true, WAND_ESCAPED_WARNING_TEXT, ratio);
    }

    // Erosionar medio grosor de pared exterior para centrar el contorno sobre la línea oscura de pared
    const halfWallPx = Math.max(1, Math.min(4, maskPxPerCell * 0.08));
    const centered = erodeBinaryMask(houseComp, width, height, halfWallPx);
    finalMask = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (centered[i] !== 0) finalMask[i] = 255;
    }
  } else {
    // Modo sala normal: BFS 4-conexo por todo lo que NO es pared (sin mirar el color del suelo)
    const room = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;
    const seedIdx = sy * width + sx;
    room[seedIdx] = 1;
    queue[tail++] = seedIdx;

    while (head < tail) {
      const curr = queue[head++];
      const cy = Math.floor(curr / width);
      const cx = curr - cy * width;
      if (cx > 0 && !room[curr - 1] && closedWallMask[curr - 1] === 0) {
        room[curr - 1] = 1;
        queue[tail++] = curr - 1;
      }
      if (cx < width - 1 && !room[curr + 1] && closedWallMask[curr + 1] === 0) {
        room[curr + 1] = 1;
        queue[tail++] = curr + 1;
      }
      if (cy > 0 && !room[curr - width] && closedWallMask[curr - width] === 0) {
        room[curr - width] = 1;
        queue[tail++] = curr - width;
      }
      if (cy < height - 1 && !room[curr + width] && closedWallMask[curr + width] === 0) {
        room[curr + width] = 1;
        queue[tail++] = curr + width;
      }
    }

    // Rellenar agujeros internos (muebles, alfombras, columnas dentro de la sala)
    const outsideRoom = floodFillFromImageBorders(room, width, height);
    let filledCount = 0;
    for (let i = 0; i < total; i++) {
      if (outsideRoom[i] === 0) {
        room[i] = 1;
        filledCount++;
      }
    }

    // Seguridad: si el relleno supera el 30 % de la imagen, se ha escapado por una puerta abierta
    const ratio = filledCount / total;
    if (ratio > maxAreaRatio) {
      return emptyResult(true, WAND_ESCAPED_WARNING_TEXT, ratio);
    }

    // Desplazar el contorno desde el borde interior del suelo hacia el centro de la pared oscura dibujada
    // (sin salir nunca fuera de los píxeles de pared para no invadir el exterior)
    const wallShiftPx = Math.max(1.5, Math.min(6, maskPxPerCell * 0.12));
    const distFromRoom = computeChamferDistanceToValue(room, width, height, 1, false);
    finalMask = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (
        room[i] !== 0 ||
        ((rawWallMask[i] !== 0 || closedWallMask[i] !== 0) && distFromRoom[i] <= wallShiftPx)
      ) {
        finalMask[i] = 255;
      }
    }
  }

  // Si Shift+clic (`append`), unir con la máscara previa
  if (params.append && params.existingMask && params.existingMask.length === total) {
    for (let i = 0; i < total; i++) {
      if (params.existingMask[i] >= 128) {
        finalMask[i] = 255;
      }
    }
  }

  let finalFilled = 0;
  for (let i = 0; i < total; i++) {
    if (finalMask[i] >= 128) finalFilled++;
  }

  // Extracción de contornos con simplificación fuerte + Enderezar opcional (0/45/90° y medias casillas)
  const strongTolPx = Math.max(6, ppg * 0.14);
  let contours = extractWandWorldContours({
    mask: finalMask,
    maskWidth: width,
    maskHeight: height,
    imageNaturalWidth: natW,
    imageNaturalHeight: natH,
    imageOffsetX: params.imageOffsetX || 0,
    imageOffsetY: params.imageOffsetY || 0,
    simplifyTolerancePx: strongTolPx,
    minAreaWorldPx2: Math.max(120, ppg * ppg * 0.15)
  });

  if (wholeHouse && contours.length > 1) {
    // En modo "Casa entera", devolver únicamente el contorno exterior (el de mayor área)
    contours = [contours[0]];
  }

  if (straighten) {
    contours = contours
      .map((loop) => straightenClosedContour(loop, ppg))
      .filter((loop) => loop.length >= 3);
  }

  return {
    mask: finalMask,
    width,
    height,
    filledPixels: finalFilled,
    areaRatio: finalFilled / total,
    escaped: false,
    warning: null,
    contours
  };
}

export interface WandFloodFillParams {
  rgbaData: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  seedX: number;
  seedY: number;
  /** Tolerancia de similitud de color por canal RGB (0 = exacto .. 255 = todo). Por defecto 30. */
  tolerance: number;
  /** Máscara previa (mismas dimensiones) para sumar zonas con Shift+clic cuando `append === true`. */
  existingMask?: Uint8Array | null;
  append?: boolean;
  /** Rellena motas aisladas de 1 px dentro de la zona inundada para evitar micro-agujeros. */
  closePinholes?: boolean;
}

export interface WandFloodFillResult {
  mask: Uint8Array;
  width: number;
  height: number;
  filledPixels: number;
}

/**
 * Relleno por similitud de color (BFS 4-conexo sobre buffer RGBA) desde `(seedX, seedY)`.
 * Si `append === true`, une la nueva región con `existingMask` (Shift+clic suma zonas).
 */
export function floodFillColorSimilarity(params: WandFloodFillParams): WandFloodFillResult {
  const { rgbaData, width, height } = params;
  const total = Math.max(0, width * height);
  if (width < 2 || height < 2 || rgbaData.length < total * 4) {
    return { mask: new Uint8Array(total), width, height, filledPixels: 0 };
  }

  const sx = Math.max(0, Math.min(width - 1, Math.floor(params.seedX)));
  const sy = Math.max(0, Math.min(height - 1, Math.floor(params.seedY)));
  const tol = Math.max(0, Math.min(255, Number.isFinite(params.tolerance) ? params.tolerance : 30));

  const seedOff = (sy * width + sx) * 4;
  const r0 = rgbaData[seedOff];
  const g0 = rgbaData[seedOff + 1];
  const b0 = rgbaData[seedOff + 2];
  const a0 = rgbaData[seedOff + 3];

  const flooded = new Uint8Array(total);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const startIdx = sy * width + sx;
  visited[startIdx] = 1;
  flooded[startIdx] = 255;
  queue[tail++] = startIdx;

  const matchesSeed = (idx: number): boolean => {
    const off = idx * 4;
    const dr = Math.abs(rgbaData[off] - r0);
    if (dr > tol) return false;
    const dg = Math.abs(rgbaData[off + 1] - g0);
    if (dg > tol) return false;
    const db = Math.abs(rgbaData[off + 2] - b0);
    if (db > tol) return false;
    const da = Math.abs(rgbaData[off + 3] - a0);
    return da <= Math.max(32, tol * 2);
  };

  while (head < tail) {
    const curr = queue[head++];
    const cy = Math.floor(curr / width);
    const cx = curr - cy * width;

    if (cx > 0) {
      const left = curr - 1;
      if (!visited[left]) {
        visited[left] = 1;
        if (matchesSeed(left)) {
          flooded[left] = 255;
          queue[tail++] = left;
        }
      }
    }
    if (cx < width - 1) {
      const right = curr + 1;
      if (!visited[right]) {
        visited[right] = 1;
        if (matchesSeed(right)) {
          flooded[right] = 255;
          queue[tail++] = right;
        }
      }
    }
    if (cy > 0) {
      const up = curr - width;
      if (!visited[up]) {
        visited[up] = 1;
        if (matchesSeed(up)) {
          flooded[up] = 255;
          queue[tail++] = up;
        }
      }
    }
    if (cy < height - 1) {
      const down = curr + width;
      if (!visited[down]) {
        visited[down] = 1;
        if (matchesSeed(down)) {
          flooded[down] = 255;
          queue[tail++] = down;
        }
      }
    }
  }

  // Cerrar motas de ruido de 1 px rodeadas por completo de píxeles seleccionados
  if (params.closePinholes !== false) {
    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = row + x;
        if (flooded[idx] === 0) {
          const neighbors =
            (flooded[idx - 1] ? 1 : 0) +
            (flooded[idx + 1] ? 1 : 0) +
            (flooded[idx - width] ? 1 : 0) +
            (flooded[idx + width] ? 1 : 0);
          if (neighbors >= 3) {
            flooded[idx] = 255;
          }
        }
      }
    }
  }

  // Si Shift+clic (`append`), unir con la máscara previa
  if (params.append && params.existingMask && params.existingMask.length === total) {
    for (let i = 0; i < total; i++) {
      if (params.existingMask[i] >= 128) {
        flooded[i] = 255;
      }
    }
  }

  let filledPixels = 0;
  for (let i = 0; i < total; i++) {
    if (flooded[i] >= 128) filledPixels++;
  }

  return { mask: flooded, width, height, filledPixels };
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

export interface ExtractWandContoursParams {
  mask: Uint8Array;
  maskWidth: number;
  maskHeight: number;
  imageNaturalWidth: number;
  imageNaturalHeight: number;
  imageOffsetX?: number;
  imageOffsetY?: number;
  simplifyTolerancePx?: number;
  minAreaWorldPx2?: number;
}

/**
 * Extrae los contornos cerrados en coordenadas del mundo a partir de la máscara de la varita
 * reutilizando Marching Squares y Douglas-Peucker de `caveEngine.ts`.
 */
export function extractWandWorldContours(params: ExtractWandContoursParams): EditorPoint2D[][] {
  const { mask, maskWidth, maskHeight } = params;
  if (!mask || maskWidth < 2 || maskHeight < 2 || mask.length !== maskWidth * maskHeight) {
    return [];
  }

  // Padding de 1 px vacío alrededor para cerrar contornos aunque la sala toque el borde de la imagen
  const paddedW = maskWidth + 2;
  const paddedH = maskHeight + 2;
  const padded = new Uint8Array(paddedW * paddedH);
  let activeCount = 0;

  for (let y = 0; y < maskHeight; y++) {
    const srcRow = y * maskWidth;
    const dstRow = (y + 1) * paddedW + 1;
    for (let x = 0; x < maskWidth; x++) {
      if (mask[srcRow + x] >= 128) {
        padded[dstRow + x] = 255;
        activeCount++;
      }
    }
  }

  if (activeCount < 4) return [];

  const rawLoops = extractMarchingSquaresLoops(padded, paddedW, paddedH, 128);
  if (rawLoops.length === 0) return [];

  const natW = Math.max(2, params.imageNaturalWidth || maskWidth);
  const natH = Math.max(2, params.imageNaturalHeight || maskHeight);
  const offX = Number(params.imageOffsetX) || 0;
  const offY = Number(params.imageOffsetY) || 0;
  const scaleX = natW / maskWidth;
  const scaleY = natH / maskHeight;
  const tolPx = params.simplifyTolerancePx ?? Math.max(3, Math.min(18, Math.max(scaleX, scaleY) * 2.2));
  const minArea = params.minAreaWorldPx2 ?? 100;

  const contours: Array<{ loop: EditorPoint2D[]; area: number }> = [];
  for (const rawLoop of rawLoops) {
    const worldLoop = rawLoop.map((p) => ({
      x: offX + (p.x - 0.5) * scaleX,
      y: offY + (p.y - 0.5) * scaleY
    }));
    const area = Math.abs(polygonSignedArea(worldLoop));
    if (area < minArea) continue;
    const simplified = deduplicateCloseVertices(
      simplifyClosedLoopDouglasPeucker(worldLoop, tolPx),
      Math.max(2, tolPx * 0.45)
    );
    if (simplified.length >= 3) {
      contours.push({ loop: simplified, area });
    }
  }

  contours.sort((a, b) => b.area - a.area);
  return contours.map((c) => c.loop);
}

/**
 * Construye paredes de visión cerradas y editables (`EditorWallShape[]`) a partir de los contornos
 * extraídos por la varita mágica (totalmente compatibles con puertas `portal_place`).
 */
export function buildWallsFromWandContours(
  contours: readonly EditorPoint2D[][],
  options?: {
    wallAssetRef?: EditorAssetRef | null;
    thicknessPx?: number;
    castShadow?: boolean;
    opacity?: number;
    existingWallsCount?: number;
  }
): EditorWallShape[] {
  const hasTex = Boolean(
    options?.wallAssetRef &&
      options.wallAssetRef.folderId?.trim() &&
      options.wallAssetRef.relativePath?.trim()
  );
  const assetRef: EditorAssetRef = hasTex
    ? {
        folderId: options!.wallAssetRef!.folderId,
        relativePath: options!.wallAssetRef!.relativePath,
        ...(options!.wallAssetRef!.name ? { name: options!.wallAssetRef!.name } : {})
      }
    : { folderId: '', relativePath: '' };

  const thicknessPx = options?.thicknessPx ?? 20;
  const castShadow = options?.castShadow ?? false;
  const opacity = options?.opacity ?? (hasTex ? 0.9 : 0.45);
  const baseZ = options?.existingWallsCount ?? 0;

  const walls: EditorWallShape[] = [];
  for (const contour of contours) {
    if (!contour || contour.length < 3) continue;
    walls.push(
      createEditorWallShape({
        points: contour,
        closed: true,
        assetRef,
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
 * Construye zonas de tejado ocultables (`EditorRoofZone[]`) a partir de los contornos
 * de la varita mágica, usando una textura de tejado del pack o un color plano (`fillColor`).
 */
export function buildRoofsFromWandContours(
  contours: readonly EditorPoint2D[][],
  options?: {
    assetRef?: EditorAssetRef | null;
    fillColor?: string;
    name?: string;
    rotationDeg?: number;
    scale?: number;
    opacity?: number;
    castShadow?: boolean;
    existingRoofsCount?: number;
  }
): EditorRoofZone[] {
  const hasTex = Boolean(
    options?.assetRef &&
      options.assetRef.folderId?.trim() &&
      options.assetRef.relativePath?.trim()
  );
  const assetRef: EditorAssetRef = hasTex
    ? {
        folderId: options!.assetRef!.folderId,
        relativePath: options!.assetRef!.relativePath,
        ...(options!.assetRef!.name ? { name: options!.assetRef!.name } : {})
      }
    : { folderId: '', relativePath: '' };

  const fillColor = options?.fillColor?.trim() || '#6b3e2e';
  const baseZ = options?.existingRoofsCount ?? 0;
  const roofs: EditorRoofZone[] = [];

  for (let i = 0; i < contours.length; i++) {
    const contour = contours[i];
    if (!contour || contour.length < 3) continue;
    const created = createPolygonRoofZone({
      points: contour,
      assetRef,
      fillColor: hasTex ? options?.fillColor : fillColor,
      name:
        options?.name ||
        (contours.length > 1 ? `Tejado ${baseZ + i + 1}` : assetRef.name || 'Tejado'),
      rotationDeg: options?.rotationDeg ?? 0,
      scale: options?.scale ?? 1,
      opacity: options?.opacity ?? 1,
      castShadow: options?.castShadow !== false,
      zIndex: baseZ + roofs.length
    });
    if (created) {
      roofs.push(created);
    }
  }

  return roofs;
}
