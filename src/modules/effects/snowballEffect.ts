import type { Point2D } from '../../types/entity';
import type { ExploredMultiPolygon } from '../../types/game';
import { isPointInMultiPolygon } from '../vision/fogRegions';

export const SNOWBALL_MIN_SPEED = 1;
export const SNOWBALL_MAX_SPEED = 6;
export const SNOWBALL_DEFAULT_SPEED = 2;
export const SNOWBALL_START_DIAMETER_CELLS = 0.6;
export const SNOWBALL_END_DIAMETER_CELLS = 1.5;
/** Aceleración suave máxima hacia el final (+30 % sobre la velocidad base). */
export const SNOWBALL_MAX_ACCEL_BONUS = 0.3;
export const SNOWBALL_BURST_DURATION_SEC = 0.5;

/** Sonidos de la bola de nieve (fácil de cambiar por otros IDs builtin o custom). */
export const SNOWBALL_SFX = {
  launch: 'builtin:fallo-aire-1',
  impact: 'builtin:golpe-seco-2'
} as const;

export interface SnowballEvent {
  id: string;
  path: Point2D[];
  speedCellsPerSec: number;
  noAcceleration: boolean;
  gridSize: number;
  startTime: number;
}

export type SnowballPhase = 'waiting' | 'rolling' | 'burst' | 'done';

export interface SnowballSample {
  phase: SnowballPhase;
  x: number;
  y: number;
  angleRad: number;
  spinRad: number;
  diameterCells: number;
  diameterPx: number;
  radiusPx: number;
  progress: number;
  burstProgress: number;
  rollDurationSec: number;
  totalDurationSec: number;
}

export interface PolylineMetrics {
  points: Point2D[];
  cumLen: number[];
  totalLength: number;
}

export function clampSnowballSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return SNOWBALL_DEFAULT_SPEED;
  return Math.max(SNOWBALL_MIN_SPEED, Math.min(SNOWBALL_MAX_SPEED, speed));
}

export function computePolylineMetrics(rawPath: Point2D[]): PolylineMetrics {
  if (!Array.isArray(rawPath) || rawPath.length === 0) {
    return { points: [], cumLen: [], totalLength: 0 };
  }

  const points: Point2D[] = [{ x: rawPath[0].x, y: rawPath[0].y }];
  for (let i = 1; i < rawPath.length; i++) {
    const prev = points[points.length - 1];
    const curr = rawPath[i];
    if (Math.hypot(curr.x - prev.x, curr.y - prev.y) > 1e-4) {
      points.push({ x: curr.x, y: curr.y });
    }
  }

  const cumLen: number[] = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    cumLen.push(total);
  }

  return { points, cumLen, totalLength: total };
}

export function samplePolylineAtDistance(
  metrics: PolylineMetrics,
  distancePx: number
): { x: number; y: number; angleRad: number } {
  const { points, cumLen, totalLength } = metrics;
  if (points.length === 0) {
    return { x: 0, y: 0, angleRad: 0 };
  }
  if (points.length === 1 || totalLength <= 1e-6) {
    return { x: points[0].x, y: points[0].y, angleRad: 0 };
  }

  const clamped = Math.max(0, Math.min(totalLength, distancePx));

  // Búsqueda binaria sobre cumLen para polilíneas de cualquier longitud
  let lo = 0;
  let hi = cumLen.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumLen[mid] <= clamped) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const segStart = cumLen[lo];
  const segEnd = cumLen[lo + 1];
  const segLen = Math.max(1e-6, segEnd - segStart);
  const t = Math.max(0, Math.min(1, (clamped - segStart) / segLen));

  const p0 = points[lo];
  const p1 = points[lo + 1];
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;

  return {
    x: p0.x + dx * t,
    y: p0.y + dy * t,
    angleRad: Math.atan2(dy, dx)
  };
}

/**
 * Función pura de evaluación de la bola de nieve en un instante `nowMs` dado.
 * Permite que Máster, TV y jugadores remotos calculen exactamente la misma posición
 * usando la marca de tiempo compartida `event.startTime` sin enviar posiciones frame a frame.
 */
export function evaluateSnowballAt(
  event: SnowballEvent,
  nowMs: number,
  precomputedMetrics?: PolylineMetrics
): SnowballSample {
  const metrics = precomputedMetrics ?? computePolylineMetrics(event.path);
  const gridSize = Math.max(1, Number.isFinite(event.gridSize) ? event.gridSize : 70);
  const speedCells = clampSnowballSpeed(event.speedCellsPerSec);
  const v0 = speedCells * gridSize;

  if (metrics.points.length < 2 || metrics.totalLength <= 1e-3) {
    const pt = metrics.points[0] ?? { x: 0, y: 0 };
    const endDiameterPx = SNOWBALL_END_DIAMETER_CELLS * gridSize;
    return {
      phase: 'done',
      x: pt.x,
      y: pt.y,
      angleRad: 0,
      spinRad: 0,
      diameterCells: SNOWBALL_END_DIAMETER_CELLS,
      diameterPx: endDiameterPx,
      radiusPx: endDiameterPx / 2,
      progress: 1,
      burstProgress: 1,
      rollDurationSec: 0,
      totalDurationSec: SNOWBALL_BURST_DURATION_SEC
    };
  }

  const avgMultiplier = event.noAcceleration ? 1 : 1 + SNOWBALL_MAX_ACCEL_BONUS / 2;
  const rollDurationSec = metrics.totalLength / (v0 * avgMultiplier);
  const totalDurationSec = rollDurationSec + SNOWBALL_BURST_DURATION_SEC;
  const elapsedSec = (nowMs - event.startTime) / 1000;

  if (elapsedSec < 0) {
    const startPt = samplePolylineAtDistance(metrics, 0);
    const diameterCells = SNOWBALL_START_DIAMETER_CELLS;
    const diameterPx = diameterCells * gridSize;
    return {
      phase: 'waiting',
      x: startPt.x,
      y: startPt.y,
      angleRad: startPt.angleRad,
      spinRad: 0,
      diameterCells,
      diameterPx,
      radiusPx: diameterPx / 2,
      progress: 0,
      burstProgress: 0,
      rollDurationSec,
      totalDurationSec
    };
  }

  if (elapsedSec <= rollDurationSec) {
    const uTime = rollDurationSec > 1e-6 ? Math.max(0, Math.min(1, elapsedSec / rollDurationSec)) : 1;
    const distancePx = event.noAcceleration
      ? v0 * elapsedSec
      : v0 * elapsedSec * (1 + (SNOWBALL_MAX_ACCEL_BONUS / 2) * uTime);
    const progress = Math.max(0, Math.min(1, distancePx / metrics.totalLength));
    const sampled = samplePolylineAtDistance(metrics, distancePx);
    const diameterCells =
      SNOWBALL_START_DIAMETER_CELLS +
      (SNOWBALL_END_DIAMETER_CELLS - SNOWBALL_START_DIAMETER_CELLS) * progress;
    const diameterPx = diameterCells * gridSize;
    const avgRadiusPx = 0.5 * ((SNOWBALL_START_DIAMETER_CELLS + SNOWBALL_END_DIAMETER_CELLS) / 2) * gridSize;
    const spinRad = distancePx / Math.max(8, avgRadiusPx);

    return {
      phase: 'rolling',
      x: sampled.x,
      y: sampled.y,
      angleRad: sampled.angleRad,
      spinRad,
      diameterCells,
      diameterPx,
      radiusPx: diameterPx / 2,
      progress,
      burstProgress: 0,
      rollDurationSec,
      totalDurationSec
    };
  }

  const endPt = samplePolylineAtDistance(metrics, metrics.totalLength);
  const endDiameterPx = SNOWBALL_END_DIAMETER_CELLS * gridSize;
  const avgRadiusPx = 0.5 * ((SNOWBALL_START_DIAMETER_CELLS + SNOWBALL_END_DIAMETER_CELLS) / 2) * gridSize;
  const endSpinRad = metrics.totalLength / Math.max(8, avgRadiusPx);

  if (elapsedSec <= totalDurationSec) {
    const burstProgress = Math.max(
      0,
      Math.min(1, (elapsedSec - rollDurationSec) / SNOWBALL_BURST_DURATION_SEC)
    );
    return {
      phase: 'burst',
      x: endPt.x,
      y: endPt.y,
      angleRad: endPt.angleRad,
      spinRad: endSpinRad,
      diameterCells: SNOWBALL_END_DIAMETER_CELLS,
      diameterPx: endDiameterPx,
      radiusPx: endDiameterPx / 2,
      progress: 1,
      burstProgress,
      rollDurationSec,
      totalDurationSec
    };
  }

  return {
    phase: 'done',
    x: endPt.x,
    y: endPt.y,
    angleRad: endPt.angleRad,
    spinRad: endSpinRad,
    diameterCells: SNOWBALL_END_DIAMETER_CELLS,
    diameterPx: endDiameterPx,
    radiusPx: endDiameterPx / 2,
    progress: 1,
    burstProgress: 1,
    rollDurationSec,
    totalDurationSec
  };
}

/**
 * Comprueba si la bola de nieve en `(x, y)` debe ser visible para el espectador actual:
 * - El máster (fuera de vista jugadores) la ve siempre.
 * - TV y jugadores remotos (o vista jugadores) la ven solo si no hay niebla o si su posición
 *   actual cae dentro del polígono visible de los PJ.
 */
export function isSnowballVisibleToViewer(
  x: number,
  y: number,
  isMaster: boolean,
  isPlayerPreview: boolean,
  fogEnabled: boolean,
  visibleRegion?: ExploredMultiPolygon
): boolean {
  if (isMaster && !isPlayerPreview) return true;
  if (!fogEnabled) return true;
  if (!visibleRegion || visibleRegion.length === 0) return false;
  return isPointInMultiPolygon({ x, y }, visibleRegion);
}

export function createSnowballEvent(
  path: Point2D[],
  speedCellsPerSec: number,
  noAcceleration: boolean,
  gridSize: number,
  nowMs: number = Date.now()
): SnowballEvent {
  return {
    id: `snowball_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
    path: path.map((p) => ({ x: p.x, y: p.y })),
    speedCellsPerSec: clampSnowballSpeed(speedCellsPerSec),
    noAcceleration: Boolean(noAcceleration),
    gridSize: Math.max(1, Number.isFinite(gridSize) ? gridSize : 70),
    startTime: nowMs
  };
}

type SnowballListener = (event: SnowballEvent) => void;

class SnowballEventBus {
  private listeners = new Set<SnowballListener>();

  public emit(event: SnowballEvent): void {
    this.listeners.forEach((fn) => fn(event));
  }

  public subscribe(listener: SnowballListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const snowballBus = new SnowballEventBus();
