/**
 * floorPatternHelpers.ts — Geometría y operaciones puras para Patrones de suelo
 * (polígonos y rectángulos con textura repetida, rotación, escala y borde suave opcional).
 */

import type {
  EditorAssetRef,
  EditorPoint2D,
  FloorPatternShape,
  FloorPatternShapeKind
} from '../../types/mapEditor';

export function createRectanglePoints(
  x0: number,
  y0: number,
  x1: number,
  y1: number
): EditorPoint2D[] {
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  const top = Math.min(y0, y1);
  const bottom = Math.max(y0, y1);
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom }
  ];
}

export interface CreateFloorPatternOptions {
  kind: FloorPatternShapeKind;
  points: EditorPoint2D[];
  assetRef: EditorAssetRef;
  rotationDeg?: number;
  scale?: number;
  softEdge?: boolean;
  softEdgePx?: number;
  opacity?: number;
  zIndex?: number;
}

export function createFloorPatternShape(opts: CreateFloorPatternOptions): FloorPatternShape {
  return {
    id: `ed_pat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    kind: opts.kind,
    points: opts.points.map((p) => ({ x: p.x, y: p.y })),
    assetRef: {
      folderId: opts.assetRef.folderId,
      relativePath: opts.assetRef.relativePath,
      ...(opts.assetRef.name ? { name: opts.assetRef.name } : {})
    },
    rotationDeg: opts.rotationDeg ?? 0,
    scale: opts.scale ?? 1,
    softEdge: Boolean(opts.softEdge),
    softEdgePx: opts.softEdgePx ?? 24,
    opacity: opts.opacity ?? 1,
    zIndex: opts.zIndex ?? 0
  };
}

export function getPolygonBounds(points: readonly EditorPoint2D[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
} {
  if (!points || points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY)
  };
}

export function isPointInPolygon(
  x: number,
  y: number,
  points: readonly EditorPoint2D[]
): boolean {
  if (!points || points.length < 3) return false;
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i].x;
    const yi = points[i].y;
    const xj = points[j].x;
    const yj = points[j].y;
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function findTopmostFloorPatternAt(
  patterns: readonly FloorPatternShape[],
  worldX: number,
  worldY: number
): FloorPatternShape | null {
  for (let i = patterns.length - 1; i >= 0; i--) {
    const pat = patterns[i];
    if (isPointInPolygon(worldX, worldY, pat.points)) {
      return pat;
    }
  }
  return null;
}

export function translateFloorPattern(
  pattern: FloorPatternShape,
  dx: number,
  dy: number
): FloorPatternShape {
  return {
    ...pattern,
    points: pattern.points.map((p) => ({ x: p.x + dx, y: p.y + dy }))
  };
}

export function updateFloorPatternVertex(
  pattern: FloorPatternShape,
  vertexIndex: number,
  x: number,
  y: number
): FloorPatternShape {
  if (vertexIndex < 0 || vertexIndex >= pattern.points.length) return pattern;

  // Para rectángulos de 4 vértices en orden horario [TL, TR, BR, BL], mantener la forma rectangular
  if (pattern.kind === 'rectangle' && pattern.points.length === 4) {
    const oppositeIdx = (vertexIndex + 2) % 4;
    const opp = pattern.points[oppositeIdx];
    return {
      ...pattern,
      points: createRectanglePoints(opp.x, opp.y, x, y)
    };
  }

  return {
    ...pattern,
    points: pattern.points.map((pt, idx) => (idx === vertexIndex ? { x, y } : pt))
  };
}
