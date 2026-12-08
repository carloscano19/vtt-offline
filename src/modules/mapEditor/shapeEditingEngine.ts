/**
 * shapeEditingEngine.ts — Herramientas comunes de edición de formas para
 * Paredes, Cuevas, Caminos y Patrones de suelo:
 * - Imán a la cuadrícula (esquinas, centros de lado, centros de casilla) y a vértices de otras formas.
 * - Restricción de ángulo con Shift (0°, 45°, 90°…).
 * - Curvado de tramos arrastrando su punto medio (Bézier cuadrática con tiradores editables).
 * - Añadir punto en un tramo (con subdivisión de Casteljau si era curvo) y quitar punto.
 * - Abrir o cerrar forma.
 */

import type { EditorPoint2D, SegmentCurveControl } from '../../types/mapEditor';

export type SnapTargetKind = 'vertex' | 'corner' | 'edge_mid' | 'cell_center' | 'none';

export interface SnapResult {
  x: number;
  y: number;
  kind: SnapTargetKind;
}

export interface SnapOptions {
  enabled: boolean;
  pixelsPerGrid: number;
  otherPoints?: readonly EditorPoint2D[];
  vertexSnapRadiusPx?: number;
}

/**
 * Aplica el imán a vértices cercanos de otras formas y a la cuadrícula
 * (esquinas, centros de lado y centros de casilla = retícula de paso `pixelsPerGrid / 2`).
 */
export function snapPointToGridAndShapes(
  raw: EditorPoint2D,
  options: SnapOptions
): SnapResult {
  if (!options.enabled) {
    return { x: raw.x, y: raw.y, kind: 'none' };
  }

  const ppg = Math.max(16, options.pixelsPerGrid || 256);
  const vertexRadius = options.vertexSnapRadiusPx ?? Math.max(18, ppg * 0.14);

  // 1. Prioridad máxima: imán a puntos de otras formas dentro del radio
  if (options.otherPoints && options.otherPoints.length > 0) {
    let bestDist = vertexRadius;
    let bestPt: EditorPoint2D | null = null;
    for (const pt of options.otherPoints) {
      const d = Math.hypot(pt.x - raw.x, pt.y - raw.y);
      if (d <= bestDist) {
        bestDist = d;
        bestPt = pt;
      }
    }
    if (bestPt) {
      return { x: bestPt.x, y: bestPt.y, kind: 'vertex' };
    }
  }

  // 2. Retícula de media casilla: cubre esquinas (par, par), centros de lado (par/impar) y centros de casilla (impar, impar)
  const half = ppg / 2;
  const gx = Math.round(raw.x / half);
  const gy = Math.round(raw.y / half);
  const sx = gx * half;
  const sy = gy * half;

  const evenX = Math.abs(gx) % 2 === 0;
  const evenY = Math.abs(gy) % 2 === 0;
  const kind: SnapTargetKind =
    evenX && evenY ? 'corner' : !evenX && !evenY ? 'cell_center' : 'edge_mid';

  return { x: sx, y: sy, kind };
}

/**
 * Restringe el ángulo desde `origin` hasta `target` al múltiplo más cercano de 45° (0°, 45°, 90°, 135°…).
 */
export function constrainAngle45(origin: EditorPoint2D, target: EditorPoint2D): EditorPoint2D {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-5) return { x: target.x, y: target.y };

  const rawAngle = Math.atan2(dy, dx);
  const step = Math.PI / 4; // 45 grados
  const snappedAngle = Math.round(rawAngle / step) * step;

  return {
    x: origin.x + Math.cos(snappedAngle) * len,
    y: origin.y + Math.sin(snappedAngle) * len
  };
}

export function evalQuadBezier(
  p0: EditorPoint2D,
  cp: EditorPoint2D,
  p1: EditorPoint2D,
  t: number
): EditorPoint2D {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * cp.x + t * t * p1.x,
    y: u * u * p0.y + 2 * u * t * cp.y + t * t * p1.y
  };
}

export function getSegmentCount(pointCount: number, closed: boolean): number {
  if (pointCount < 2) return 0;
  return closed ? pointCount : pointCount - 1;
}

export function getSegmentEndpoints(
  points: readonly EditorPoint2D[],
  segIndex: number,
  closed: boolean
): [EditorPoint2D, EditorPoint2D] | null {
  const count = getSegmentCount(points.length, closed);
  if (segIndex < 0 || segIndex >= count) return null;
  const p0 = points[segIndex];
  const p1 = points[(segIndex + 1) % points.length];
  return [p0, p1];
}

/**
 * Punto medio visual (t = 0.5) de un tramo, respetando su curva Bézier si existe.
 */
export function getSegmentVisualMidpoint(
  points: readonly EditorPoint2D[],
  segIndex: number,
  closed: boolean,
  segmentCurves?: Record<number, SegmentCurveControl>
): EditorPoint2D | null {
  const ends = getSegmentEndpoints(points, segIndex, closed);
  if (!ends) return null;
  const [p0, p1] = ends;
  const curve = segmentCurves?.[segIndex];
  if (curve?.cp) {
    return evalQuadBezier(p0, curve.cp, p1, 0.5);
  }
  return { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
}

/**
 * Convierte o actualiza un tramo en curva Bézier cuadrática para que pase por `draggedMidpoint` en t = 0.5.
 */
export function curveSegmentThroughMidpoint(
  points: readonly EditorPoint2D[],
  segIndex: number,
  closed: boolean,
  draggedMidpoint: EditorPoint2D,
  existingCurves?: Record<number, SegmentCurveControl>
): Record<number, SegmentCurveControl> {
  const next: Record<number, SegmentCurveControl> = existingCurves ? { ...existingCurves } : {};
  const ends = getSegmentEndpoints(points, segIndex, closed);
  if (!ends) return next;
  const [p0, p1] = ends;
  // B(0.5) = 0.25*p0 + 0.5*cp + 0.25*p1 = draggedMidpoint => cp = 2*M - 0.5*(p0 + p1)
  next[segIndex] = {
    cp: {
      x: 2 * draggedMidpoint.x - 0.5 * (p0.x + p1.x),
      y: 2 * draggedMidpoint.y - 0.5 * (p0.y + p1.y)
    }
  };
  return next;
}

/**
 * Actualiza directamente el punto de control (tirador) de una curva Bézier de tramo.
 */
export function updateSegmentCurveHandle(
  existingCurves: Record<number, SegmentCurveControl> | undefined,
  segIndex: number,
  cp: EditorPoint2D
): Record<number, SegmentCurveControl> {
  return {
    ...(existingCurves || {}),
    [segIndex]: { cp: { x: cp.x, y: cp.y } }
  };
}

/**
 * Expande una forma (vértices + curvas Bézier opcionales) en una polilínea muestreada.
 * Los tramos rectos conservan sus 2 extremos; los tramos curvos se subdividen suavemente.
 */
export function expandShapeToPolyline(
  points: readonly EditorPoint2D[],
  closed: boolean,
  segmentCurves?: Record<number, SegmentCurveControl>,
  curveSubdivisions = 12
): EditorPoint2D[] {
  if (!points || points.length < 2) return points ? points.map((p) => ({ ...p })) : [];

  const segCount = getSegmentCount(points.length, closed);
  const steps = Math.max(2, Math.round(curveSubdivisions));
  const out: EditorPoint2D[] = [{ x: points[0].x, y: points[0].y }];

  for (let i = 0; i < segCount; i++) {
    const p0 = points[i];
    const p1 = points[(i + 1) % points.length];
    const curve = segmentCurves?.[i];
    if (curve?.cp) {
      for (let s = 1; s <= steps; s++) {
        out.push(evalQuadBezier(p0, curve.cp, p1, s / steps));
      }
    } else {
      out.push({ x: p1.x, y: p1.y });
    }
  }

  return out;
}

function projectPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): { x: number; y: number; t: number; dist: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    return { x: ax, y: ay, t: 0, dist: Math.hypot(px - ax, py - ay) };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const x = ax + dx * t;
  const y = ay + dy * t;
  return { x, y, t, dist: Math.hypot(px - x, py - y) };
}

export interface ClosestSegmentHit {
  segIndex: number;
  t: number;
  point: EditorPoint2D;
  distance: number;
}

/**
 * Encuentra el tramo más cercano al cursor (soporta tramos rectos y Bézier curvos)
 * para añadir un punto con doble clic sobre un tramo.
 */
export function findClosestShapeSegment(
  points: readonly EditorPoint2D[],
  closed: boolean,
  segmentCurves: Record<number, SegmentCurveControl> | undefined,
  worldX: number,
  worldY: number,
  maxDistancePx = 28
): ClosestSegmentHit | null {
  const segCount = getSegmentCount(points.length, closed);
  let best: ClosestSegmentHit | null = null;

  for (let i = 0; i < segCount; i++) {
    const p0 = points[i];
    const p1 = points[(i + 1) % points.length];
    const curve = segmentCurves?.[i];

    if (curve?.cp) {
      const steps = 16;
      let prev = p0;
      for (let s = 1; s <= steps; s++) {
        const t1 = s / steps;
        const curr = evalQuadBezier(p0, curve.cp, p1, t1);
        const proj = projectPointOnSegment(worldX, worldY, prev.x, prev.y, curr.x, curr.y);
        if (proj.dist <= maxDistancePx && (!best || proj.dist < best.distance)) {
          const t0 = (s - 1) / steps;
          best = {
            segIndex: i,
            t: t0 + (t1 - t0) * proj.t,
            point: { x: proj.x, y: proj.y },
            distance: proj.dist
          };
        }
        prev = curr;
      }
    } else {
      const proj = projectPointOnSegment(worldX, worldY, p0.x, p0.y, p1.x, p1.y);
      if (proj.dist <= maxDistancePx && (!best || proj.dist < best.distance)) {
        best = {
          segIndex: i,
          t: proj.t,
          point: { x: proj.x, y: proj.y },
          distance: proj.dist
        };
      }
    }
  }

  return best;
}

/**
 * Inserta un punto nuevo en el tramo `segIndex` (posición `segIndex + 1`).
 * Si el tramo tenía curva Bézier, aplica subdivisión de Casteljau para conservar la forma exacta.
 */
export function insertPointOnShapeSegment<
  T extends { points: EditorPoint2D[]; segmentCurves?: Record<number, SegmentCurveControl>; closed?: boolean }
>(shape: T, segIndex: number, newPoint: EditorPoint2D, t = 0.5): T {
  const closed = Boolean(shape.closed);
  const segCount = getSegmentCount(shape.points.length, closed);
  if (segIndex < 0 || segIndex >= segCount) return shape;

  const p0 = shape.points[segIndex];
  const p1 = shape.points[(segIndex + 1) % shape.points.length];
  const insertIdx = segIndex + 1;

  const nextPoints = [
    ...shape.points.slice(0, insertIdx),
    { x: newPoint.x, y: newPoint.y },
    ...shape.points.slice(insertIdx)
  ];

  const oldCurves = shape.segmentCurves || {};
  const nextCurves: Record<number, SegmentCurveControl> = {};

  for (const [keyStr, ctrl] of Object.entries(oldCurves)) {
    const k = Number(keyStr);
    if (!Number.isInteger(k)) continue;
    if (k < segIndex) {
      nextCurves[k] = { cp: { ...ctrl.cp } };
    } else if (k === segIndex) {
      // Subdivisión de Casteljau de Bézier cuadrática en parámetro t
      const clampedT = Math.max(0.05, Math.min(0.95, t));
      const leftCp: EditorPoint2D = {
        x: p0.x + (ctrl.cp.x - p0.x) * clampedT,
        y: p0.y + (ctrl.cp.y - p0.y) * clampedT
      };
      const rightCp: EditorPoint2D = {
        x: ctrl.cp.x + (p1.x - ctrl.cp.x) * clampedT,
        y: ctrl.cp.y + (p1.y - ctrl.cp.y) * clampedT
      };
      nextCurves[segIndex] = { cp: leftCp };
      nextCurves[segIndex + 1] = { cp: rightCp };
    } else {
      nextCurves[k + 1] = { cp: { ...ctrl.cp } };
    }
  }

  return {
    ...shape,
    points: nextPoints,
    segmentCurves: Object.keys(nextCurves).length > 0 ? nextCurves : undefined
  };
}

/**
 * Quita el vértice `pointIndex` de la forma (si quedan al menos `minPoints` puntos)
 * y reindexa limpiamente las curvas de los tramos restantes.
 */
export function removePointFromShape<
  T extends { points: EditorPoint2D[]; segmentCurves?: Record<number, SegmentCurveControl>; closed?: boolean }
>(shape: T, pointIndex: number, minPoints?: number): T {
  const closed = Boolean(shape.closed);
  const minRequired = minPoints ?? (closed ? 3 : 2);
  if (shape.points.length <= minRequired) return shape;
  if (pointIndex < 0 || pointIndex >= shape.points.length) return shape;

  const nextPoints = shape.points.filter((_, idx) => idx !== pointIndex);
  const oldCurves = shape.segmentCurves || {};
  const nextCurves: Record<number, SegmentCurveControl> = {};
  const maxValidSeg = getSegmentCount(nextPoints.length, closed) - 1;

  for (const [keyStr, ctrl] of Object.entries(oldCurves)) {
    const k = Number(keyStr);
    if (!Number.isInteger(k)) continue;
    // Eliminar curvas adyacentes al punto borrado (tramo k == pointIndex y tramo anterior)
    const prevSeg = pointIndex === 0 ? (closed ? shape.points.length - 1 : -1) : pointIndex - 1;
    if (k === pointIndex || k === prevSeg) continue;
    const mappedIdx = k > pointIndex ? k - 1 : k;
    if (mappedIdx >= 0 && mappedIdx <= maxValidSeg) {
      nextCurves[mappedIdx] = { cp: { ...ctrl.cp } };
    }
  }

  return {
    ...shape,
    points: nextPoints,
    segmentCurves: Object.keys(nextCurves).length > 0 ? nextCurves : undefined
  };
}

/**
 * Abre o cierra una forma (limpiando la curva del tramo de cierre si pasa de cerrada a abierta).
 */
export function toggleShapeClosedState<
  T extends { points: EditorPoint2D[]; segmentCurves?: Record<number, SegmentCurveControl>; closed: boolean }
>(shape: T): T {
  if (!shape.closed && shape.points.length < 3) {
    return shape;
  }
  const nextClosed = !shape.closed;
  let nextCurves = shape.segmentCurves ? { ...shape.segmentCurves } : undefined;
  if (!nextClosed && nextCurves) {
    delete nextCurves[shape.points.length - 1];
    if (Object.keys(nextCurves).length === 0) nextCurves = undefined;
  }
  return {
    ...shape,
    closed: nextClosed,
    segmentCurves: nextCurves
  };
}

/**
 * Reúne todos los puntos de control de otras formas del mapa para el imán a vértices.
 */
export function collectOtherShapeVertices(
  doc: {
    floorPatterns?: ReadonlyArray<{ id: string; points: EditorPoint2D[] }>;
    paths?: ReadonlyArray<{ id: string; points: EditorPoint2D[] }>;
    walls?: ReadonlyArray<{ id: string; points: EditorPoint2D[] }>;
  },
  excludeShapeId?: string | null
): EditorPoint2D[] {
  const out: EditorPoint2D[] = [];
  const pushList = (list?: ReadonlyArray<{ id: string; points: EditorPoint2D[] }>) => {
    if (!list) return;
    for (const item of list) {
      if (excludeShapeId && item.id === excludeShapeId) continue;
      for (const pt of item.points) {
        out.push(pt);
      }
    }
  };
  pushList(doc.walls);
  pushList(doc.paths);
  pushList(doc.floorPatterns);
  return out;
}
