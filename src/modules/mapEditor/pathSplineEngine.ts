/**
 * pathSplineEngine.ts — Motor puro de caminos (paths) estilo Dungeondraft:
 * - Simplificación de trazos a mano alzada (Ramer-Douglas-Peucker) a puntos de control editables.
 * - Interpolación suave mediante spline Catmull-Rom centrípeta (sin lazos ni picos).
 * - Generación de malla de cinta continua (positions, uvs, indices) que deforma y repite
 *   la textura a lo largo de la curva (no sellos sueltos), con ancho = alto de textura * escala
 *   e inversión opcional de lado (`flipSide`: V 0 <-> 1).
 * - Selección por distancia a la curva y edición de puntos de control.
 */

import type {
  EditorAssetRef,
  EditorPathShape,
  EditorPoint2D,
  SegmentCurveControl
} from '../../types/mapEditor';
import { expandShapeToPolyline } from './shapeEditingEngine';

export const DEFAULT_PATH_WIDTH_PX = 256;

export interface SampledSplinePoint {
  x: number;
  y: number;
  arcLength: number;
}

export interface PathRibbonMeshData {
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  sampledPoints: SampledSplinePoint[];
  totalLength: number;
  effectiveWidthPx: number;
}

export interface CreateEditorPathOptions {
  points: EditorPoint2D[];
  assetRef: EditorAssetRef;
  widthPx?: number;
  scale?: number;
  flipSide?: boolean;
  closed?: boolean;
  opacity?: number;
  zIndex?: number;
}

export function createEditorPathShape(opts: CreateEditorPathOptions): EditorPathShape {
  return {
    id: `ed_path_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    points: opts.points.map((p) => ({ x: p.x, y: p.y })),
    assetRef: {
      folderId: opts.assetRef.folderId,
      relativePath: opts.assetRef.relativePath,
      ...(opts.assetRef.name ? { name: opts.assetRef.name } : {})
    },
    widthPx: Number.isFinite(opts.widthPx) && opts.widthPx! > 0 ? opts.widthPx! : DEFAULT_PATH_WIDTH_PX,
    scale: Number.isFinite(opts.scale) && opts.scale! > 0 ? opts.scale! : 1,
    flipSide: Boolean(opts.flipSide),
    closed: Boolean(opts.closed),
    opacity: Number.isFinite(opts.opacity) ? Math.max(0.05, Math.min(1, opts.opacity!)) : 1,
    zIndex: Number.isFinite(opts.zIndex) ? opts.zIndex! : 0
  };
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const ex = px - cx;
  const ey = py - cy;
  return ex * ex + ey * ey;
}

function rdpSimplify(
  pts: readonly EditorPoint2D[],
  tolSq: number
): EditorPoint2D[] {
  if (pts.length <= 2) {
    return pts.map((p) => ({ x: p.x, y: p.y }));
  }

  let maxDistSq = -1;
  let splitIdx = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];

  for (let i = 1; i < pts.length - 1; i++) {
    const dSq = pointToSegmentDistSq(pts[i].x, pts[i].y, first.x, first.y, last.x, last.y);
    if (dSq > maxDistSq) {
      maxDistSq = dSq;
      splitIdx = i;
    }
  }

  if (maxDistSq > tolSq) {
    const left = rdpSimplify(pts.slice(0, splitIdx + 1), tolSq);
    const right = rdpSimplify(pts.slice(splitIdx), tolSq);
    return [...left.slice(0, -1), ...right];
  }

  return [
    { x: first.x, y: first.y },
    { x: last.x, y: last.y }
  ];
}

/**
 * Simplifica un trazo continuo arrastrado por el usuario en puntos de control limpios y editables.
 */
export function simplifyFreehandPathPoints(
  rawPoints: readonly EditorPoint2D[],
  tolerancePx = 36,
  minSpacingPx = 18
): EditorPoint2D[] {
  if (!rawPoints || rawPoints.length === 0) return [];
  if (rawPoints.length === 1) return [{ x: rawPoints[0].x, y: rawPoints[0].y }];

  // 1. Filtrar muestras casi idénticas
  const deduped: EditorPoint2D[] = [{ x: rawPoints[0].x, y: rawPoints[0].y }];
  for (let i = 1; i < rawPoints.length; i++) {
    const prev = deduped[deduped.length - 1];
    const curr = rawPoints[i];
    if (i === rawPoints.length - 1 || Math.hypot(curr.x - prev.x, curr.y - prev.y) >= minSpacingPx) {
      deduped.push({ x: curr.x, y: curr.y });
    }
  }

  if (deduped.length <= 2) return deduped;

  // 2. Simplificación Ramer-Douglas-Peucker
  const simplified = rdpSimplify(deduped, tolerancePx * tolerancePx);
  return simplified.length >= 2 ? simplified : deduped.slice(0, 2);
}

/**
 * Evalúa un punto de una spline Catmull-Rom centrípeta (alpha = 0.5) entre p1 y p2.
 */
function evalCentripetalCatmullRom(
  p0: EditorPoint2D,
  p1: EditorPoint2D,
  p2: EditorPoint2D,
  p3: EditorPoint2D,
  u: number
): EditorPoint2D {
  const alpha = 0.5;
  const distPow = (a: EditorPoint2D, b: EditorPoint2D) => {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    return Math.max(1e-4, Math.pow(d, alpha));
  };

  const t0 = 0;
  const t1 = t0 + distPow(p0, p1);
  const t2 = t1 + distPow(p1, p2);
  const t3 = t2 + distPow(p2, p3);
  const t = t1 + (t2 - t1) * u;

  const lerpPt = (a: EditorPoint2D, b: EditorPoint2D, ta: number, tb: number, tv: number) => {
    const denom = tb - ta;
    if (Math.abs(denom) < 1e-6) return { x: a.x, y: a.y };
    const w = (tv - ta) / denom;
    return {
      x: a.x + (b.x - a.x) * w,
      y: a.y + (b.y - a.y) * w
    };
  };

  const a1 = lerpPt(p0, p1, t0, t1, t);
  const a2 = lerpPt(p1, p2, t1, t2, t);
  const a3 = lerpPt(p2, p3, t2, t3, t);

  const b1 = lerpPt(a1, a2, t0, t2, t);
  const b2 = lerpPt(a2, a3, t1, t3, t);

  return lerpPt(b1, b2, t1, t2, t);
}

/**
 * Muestrea una spline suave Catmull-Rom centrípeta a partir de los puntos de control,
 * devolviendo los puntos interpolados junto con la longitud de arco acumulada.
 */
export function samplePathSpline(
  controlPoints: readonly EditorPoint2D[],
  samplesPerSegment = 14,
  closed = false,
  segmentCurves?: Record<number, SegmentCurveControl>
): SampledSplinePoint[] {
  if (!controlPoints || controlPoints.length < 2) return [];

  // Si el usuario curvó algún tramo manualmente con Bézier, expandir usando las curvas explícitas
  if (segmentCurves && Object.keys(segmentCurves).length > 0) {
    const expanded = expandShapeToPolyline(controlPoints, closed, segmentCurves, samplesPerSegment);
    const sampled: SampledSplinePoint[] = [];
    let accum = 0;
    for (let i = 0; i < expanded.length; i++) {
      if (i > 0) {
        accum += Math.hypot(expanded[i].x - expanded[i - 1].x, expanded[i].y - expanded[i - 1].y);
      }
      sampled.push({ x: expanded[i].x, y: expanded[i].y, arcLength: accum });
    }
    return sampled;
  }

  const n = controlPoints.length;
  const steps = Math.max(2, Math.round(samplesPerSegment));
  const raw: EditorPoint2D[] = [];

  if (n === 2) {
    const [a, b] = controlPoints;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      raw.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  } else {
    const segCount = closed ? n : n - 1;
    const getPt = (idx: number): EditorPoint2D => {
      if (closed) {
        return controlPoints[((idx % n) + n) % n];
      }
      if (idx < 0) {
        return {
          x: 2 * controlPoints[0].x - controlPoints[1].x,
          y: 2 * controlPoints[0].y - controlPoints[1].y
        };
      }
      if (idx >= n) {
        return {
          x: 2 * controlPoints[n - 1].x - controlPoints[n - 2].x,
          y: 2 * controlPoints[n - 1].y - controlPoints[n - 2].y
        };
      }
      return controlPoints[idx];
    };

    for (let seg = 0; seg < segCount; seg++) {
      const p0 = getPt(seg - 1);
      const p1 = getPt(seg);
      const p2 = getPt(seg + 1);
      const p3 = getPt(seg + 2);
      const startStep = seg === 0 ? 0 : 1;
      for (let s = startStep; s <= steps; s++) {
        raw.push(evalCentripetalCatmullRom(p0, p1, p2, p3, s / steps));
      }
    }
  }

  const sampled: SampledSplinePoint[] = [];
  let accum = 0;
  for (let i = 0; i < raw.length; i++) {
    if (i > 0) {
      const d = Math.hypot(raw[i].x - raw[i - 1].x, raw[i].y - raw[i - 1].y);
      if (d < 1e-4 && i < raw.length - 1) continue;
      accum += d;
    }
    sampled.push({ x: raw[i].x, y: raw[i].y, arcLength: accum });
  }

  return sampled;
}

/**
 * Construye la malla de cinta continua (triángulos + UVs repetidos a lo largo de la curva)
 * para renderizar un camino en PixiJS con `Mesh` / `MeshGeometry`.
 */
export function buildPathRibbonMeshData(
  controlPoints: readonly EditorPoint2D[],
  options: {
    widthPx: number;
    scale: number;
    textureWidth: number;
    textureHeight: number;
    flipSide?: boolean;
    closed?: boolean;
    samplesPerSegment?: number;
    segmentCurves?: Record<number, SegmentCurveControl>;
  }
): PathRibbonMeshData | null {
  const sampled = samplePathSpline(
    controlPoints,
    options.samplesPerSegment ?? 14,
    Boolean(options.closed),
    options.segmentCurves
  );
  if (sampled.length < 2) return null;

  const scale = Math.max(0.1, Number.isFinite(options.scale) ? options.scale : 1);
  const baseWidth =
    Number.isFinite(options.widthPx) && options.widthPx > 0
      ? options.widthPx
      : options.textureHeight > 0
      ? options.textureHeight
      : DEFAULT_PATH_WIDTH_PX;
  const effectiveWidthPx = Math.max(8, baseWidth * scale);
  const halfW = effectiveWidthPx / 2;

  const texW = Math.max(16, options.textureWidth || 1024);
  const texH = Math.max(16, options.textureHeight || baseWidth);
  // Longitud de repetición longitudinal manteniendo la proporción natural de la textura al escalar
  const repeatLengthPx = Math.max(16, texW * scale);
  const vLeft = options.flipSide ? 1 : 0;
  const vRight = options.flipSide ? 0 : 1;

  const count = sampled.length;
  const positions = new Float32Array(count * 4);
  const uvs = new Float32Array(count * 4);
  const indices = new Uint32Array((count - 1) * 6);

  let prevNx = 0;
  let prevNy = -1;

  for (let i = 0; i < count; i++) {
    const curr = sampled[i];
    const prev = i > 0 ? sampled[i - 1] : curr;
    const next = i < count - 1 ? sampled[i + 1] : curr;

    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty);
    let nx: number;
    let ny: number;

    if (tLen > 1e-5) {
      tx /= tLen;
      ty /= tLen;
      nx = -ty;
      ny = tx;
      prevNx = nx;
      prevNy = ny;
    } else {
      nx = prevNx;
      ny = prevNy;
    }

    const u = curr.arcLength / repeatLengthPx;
    const base = i * 4;

    // Vértice izquierdo (2*i)
    positions[base] = curr.x + nx * halfW;
    positions[base + 1] = curr.y + ny * halfW;
    uvs[base] = u;
    uvs[base + 1] = vLeft;

    // Vértice derecho (2*i + 1)
    positions[base + 2] = curr.x - nx * halfW;
    positions[base + 3] = curr.y - ny * halfW;
    uvs[base + 2] = u;
    uvs[base + 3] = vRight;
  }

  for (let i = 0; i < count - 1; i++) {
    const v0 = i * 2;
    const v1 = v0 + 1;
    const v2 = v0 + 2;
    const v3 = v0 + 3;
    const idxBase = i * 6;
    indices[idxBase] = v0;
    indices[idxBase + 1] = v1;
    indices[idxBase + 2] = v2;
    indices[idxBase + 3] = v2;
    indices[idxBase + 4] = v1;
    indices[idxBase + 5] = v3;
  }

  // Usar texH solo para validar en caso de texturas cuadradas/rectangulares
  void texH;

  return {
    positions,
    uvs,
    indices,
    sampledPoints: sampled,
    totalLength: sampled[count - 1].arcLength,
    effectiveWidthPx
  };
}

/**
 * Calcula la distancia mínima de un punto (x, y) a la curva suavizada del camino.
 */
export function distanceToPathCurve(
  x: number,
  y: number,
  path: Pick<EditorPathShape, 'points' | 'closed' | 'segmentCurves'>
): number {
  const sampled = samplePathSpline(path.points, 10, path.closed, path.segmentCurves);
  if (sampled.length < 2) return Infinity;
  let minSq = Infinity;
  for (let i = 0; i < sampled.length - 1; i++) {
    const dSq = pointToSegmentDistSq(
      x,
      y,
      sampled[i].x,
      sampled[i].y,
      sampled[i + 1].x,
      sampled[i + 1].y
    );
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

/**
 * Encuentra el camino superior (zIndex más alto / último añadido) bajo el cursor.
 */
export function findTopmostPathAt(
  paths: readonly EditorPathShape[],
  worldX: number,
  worldY: number,
  minHitHalfWidth = 24
): EditorPathShape | null {
  for (let i = paths.length - 1; i >= 0; i--) {
    const p = paths[i];
    const halfW = Math.max(minHitHalfWidth, ((p.widthPx || DEFAULT_PATH_WIDTH_PX) * (p.scale || 1)) / 2);
    if (distanceToPathCurve(worldX, worldY, p) <= halfW) {
      return p;
    }
  }
  return null;
}

export function translateEditorPath(
  path: EditorPathShape,
  dx: number,
  dy: number
): EditorPathShape {
  return {
    ...path,
    points: path.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy }))
  };
}

export function updateEditorPathPoint(
  path: EditorPathShape,
  pointIndex: number,
  x: number,
  y: number
): EditorPathShape {
  if (pointIndex < 0 || pointIndex >= path.points.length) return path;
  return {
    ...path,
    points: path.points.map((pt, idx) => (idx === pointIndex ? { x, y } : pt))
  };
}
