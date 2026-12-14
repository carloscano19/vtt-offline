/**
 * wallAndPortalEngine.ts — Motor puro de Paredes y Portales (Puertas y Ventanas) estilo Dungeondraft:
 * - Mallas de pared con esquinas en inglete (miter join limitado) + sombra proyectada opcional.
 * - Corte automático de paredes donde se coloca una puerta o ventana y recomposición limpia al borrarla.
 * - Ajuste automático de portales a la pared más cercana (posición, ángulo y extremos `bounds`).
 * - Cálculo de segmentos sólidos (`line_of_sight`) listos para exportar a `.dd2vtt` (incluyendo curvas Bézier).
 */

import type {
  EditorAssetRef,
  EditorMapRecord,
  EditorPoint2D,
  EditorPortalKind,
  EditorPortalShape,
  EditorWallKind,
  EditorWallShape,
  SegmentCurveControl,
  SolidSegment
} from '../../types/mapEditor';
import { expandShapeToPolyline } from './shapeEditingEngine';

export const DEFAULT_WALL_THICKNESS_PX = 48;
export const DEFAULT_PORTAL_WIDTH_CELLS = 1;
export const DEFAULT_PORTAL_WIDTH_PX = 256;

export function resolvePortalWidthPxFromCells(
  pixelsPerGrid: number,
  widthCells = DEFAULT_PORTAL_WIDTH_CELLS
): number {
  const ppg = Math.max(16, Number(pixelsPerGrid) || DEFAULT_PORTAL_WIDTH_PX);
  const cells = Math.max(0.5, Math.min(12, Number(widthCells) || DEFAULT_PORTAL_WIDTH_CELLS));
  return Math.round(cells * ppg * 100) / 100;
}

export interface WallArcPoint {
  x: number;
  y: number;
  arcLength: number;
}

export interface WallRibbonMeshData {
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

export interface CreateEditorWallOptions {
  points: EditorPoint2D[];
  segmentCurves?: Record<number, SegmentCurveControl>;
  closed?: boolean;
  assetRef: EditorAssetRef;
  kind?: EditorWallKind;
  thicknessPx?: number;
  castShadow?: boolean;
  opacity?: number;
  zIndex?: number;
}

export function createEditorWallShape(opts: CreateEditorWallOptions): EditorWallShape {
  const wall: EditorWallShape = {
    id: `ed_wall_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    points: opts.points.map((p) => ({ x: p.x, y: p.y })),
    ...(opts.segmentCurves && Object.keys(opts.segmentCurves).length > 0
      ? { segmentCurves: opts.segmentCurves }
      : {}),
    closed: Boolean(opts.closed),
    assetRef: {
      folderId: opts.assetRef.folderId,
      relativePath: opts.assetRef.relativePath,
      ...(opts.assetRef.name ? { name: opts.assetRef.name } : {})
    },
    ...(opts.kind && opts.kind !== 'wall' ? { kind: opts.kind } : { kind: 'wall' }),
    thicknessPx:
      Number.isFinite(opts.thicknessPx) && opts.thicknessPx! > 0
        ? opts.thicknessPx!
        : DEFAULT_WALL_THICKNESS_PX,
    castShadow: opts.castShadow !== false,
    opacity: Number.isFinite(opts.opacity) ? Math.max(0.05, Math.min(1, opts.opacity!)) : 1,
    zIndex: Number.isFinite(opts.zIndex) ? opts.zIndex! : 0
  };
  wall.solidSegments = computeWallSolidSegments(wall, []);
  return wall;
}

/**
 * Expande la pared (incluyendo tramos Bézier) en una polilínea con longitud de arco acumulada.
 */
export function sampleWallPolylineWithArc(
  wall: Pick<EditorWallShape, 'points' | 'closed' | 'segmentCurves'>,
  curveSubdivisions = 12
): { pts: WallArcPoint[]; totalLength: number } {
  const expanded = expandShapeToPolyline(
    wall.points,
    wall.closed,
    wall.segmentCurves,
    curveSubdivisions
  );
  if (expanded.length < 2) {
    return { pts: [], totalLength: 0 };
  }

  const pts: WallArcPoint[] = [];
  let accum = 0;
  for (let i = 0; i < expanded.length; i++) {
    if (i > 0) {
      const d = Math.hypot(expanded[i].x - expanded[i - 1].x, expanded[i].y - expanded[i - 1].y);
      if (d < 1e-4 && i < expanded.length - 1) continue;
      accum += d;
    }
    pts.push({ x: expanded[i].x, y: expanded[i].y, arcLength: accum });
  }
  return { pts, totalLength: accum };
}

function interpolateOnArcPolyline(pts: readonly WallArcPoint[], targetS: number): WallArcPoint {
  if (pts.length === 0) return { x: 0, y: 0, arcLength: 0 };
  if (targetS <= 0) return { ...pts[0] };
  const last = pts[pts.length - 1];
  if (targetS >= last.arcLength) return { ...last };

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (targetS >= a.arcLength && targetS <= b.arcLength) {
      const span = b.arcLength - a.arcLength;
      const t = span > 1e-6 ? (targetS - a.arcLength) / span : 0;
      return {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        arcLength: targetS
      };
    }
  }
  return { ...last };
}

/**
 * Corta la polilínea de una pared en subtramos continuos excluyendo los huecos ocupados por portales.
 * Si no hay portales (o se borran), devuelve la pared completa íntegra.
 */
export function splitWallPolylineByPortals(
  wall: Pick<EditorWallShape, 'id' | 'points' | 'closed' | 'segmentCurves'>,
  portals: readonly EditorPortalShape[] = [],
  curveSubdivisions = 12
): WallArcPoint[][] {
  const { pts, totalLength } = sampleWallPolylineWithArc(wall, curveSubdivisions);
  if (pts.length < 2 || totalLength < 1) return [];

  const wallPortals = portals.filter((p) => p.wallId === wall.id);
  if (wallPortals.length === 0) {
    return [pts];
  }

  // Calcular intervalos [startS, endS] a recortar y fusionar solapamientos
  const rawGaps: Array<[number, number]> = [];
  for (const portal of wallPortals) {
    const half = Math.max(8, portal.widthPx / 2);
    const s0 = Math.max(0, portal.wallArcPos - half);
    const s1 = Math.min(totalLength, portal.wallArcPos + half);
    if (s1 - s0 > 1) {
      rawGaps.push([s0, s1]);
    }
  }

  if (rawGaps.length === 0) return [pts];

  rawGaps.sort((a, b) => a[0] - b[0]);
  const mergedGaps: Array<[number, number]> = [rawGaps[0]];
  for (let i = 1; i < rawGaps.length; i++) {
    const prev = mergedGaps[mergedGaps.length - 1];
    const curr = rawGaps[i];
    if (curr[0] <= prev[1] + 0.5) {
      prev[1] = Math.max(prev[1], curr[1]);
    } else {
      mergedGaps.push([curr[0], curr[1]]);
    }
  }

  // Intervalos complementarios sólidos [keepStart, keepEnd]
  const keepSpans: Array<[number, number]> = [];
  let cursor = 0;
  for (const [g0, g1] of mergedGaps) {
    if (g0 > cursor + 1) {
      keepSpans.push([cursor, g0]);
    }
    cursor = Math.max(cursor, g1);
  }
  if (cursor < totalLength - 1) {
    keepSpans.push([cursor, totalLength]);
  }

  const subPolylines: WallArcPoint[][] = [];
  for (const [k0, k1] of keepSpans) {
    const sub: WallArcPoint[] = [interpolateOnArcPolyline(pts, k0)];
    for (const pt of pts) {
      if (pt.arcLength > k0 + 0.5 && pt.arcLength < k1 - 0.5) {
        sub.push(pt);
      }
    }
    sub.push(interpolateOnArcPolyline(pts, k1));
    if (sub.length >= 2) {
      subPolylines.push(sub);
    }
  }

  return subPolylines;
}

/**
 * Calcula los segmentos sólidos (bloquean luz y visión) de una pared,
 * descontando los tramos ocupados por puertas/ventanas.
 */
export function computeWallSolidSegments(
  wall: Pick<EditorWallShape, 'id' | 'points' | 'closed' | 'segmentCurves'>,
  portals: readonly EditorPortalShape[] = [],
  curveSubdivisions = 12
): SolidSegment[] {
  const subs = splitWallPolylineByPortals(wall, portals, curveSubdivisions);
  const segments: SolidSegment[] = [];

  for (const sub of subs) {
    for (let i = 0; i < sub.length - 1; i++) {
      const a = sub[i];
      const b = sub[i + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1) continue;
      segments.push({
        p1: { x: a.x, y: a.y },
        p2: { x: b.x, y: b.y }
      });
    }
  }

  return segments;
}

/**
 * Construye las mallas de cinta con esquinas en inglete limitado (miter join)
 * para renderizar una pared continua con su textura y sombra proyectada.
 */
export function buildWallRibbonMeshes(
  wall: EditorWallShape,
  portals: readonly EditorPortalShape[] = [],
  textureWidth = 512,
  textureHeight = 64,
  thicknessOverridePx?: number,
  offsetX = 0,
  offsetY = 0
): WallRibbonMeshData[] {
  const subs = splitWallPolylineByPortals(wall, portals, 12);
  if (subs.length === 0) return [];

  const thickness = Math.max(6, thicknessOverridePx ?? wall.thicknessPx ?? DEFAULT_WALL_THICKNESS_PX);
  const halfW = thickness / 2;
  const maxMiter = halfW * 2.2;
  const aspect = Math.max(0.25, (textureWidth || 512) / Math.max(8, textureHeight || 64));
  const repeatLen = Math.max(16, thickness * aspect);

  const meshes: WallRibbonMeshData[] = [];

  for (const sub of subs) {
    const n = sub.length;
    if (n < 2) continue;

    // Detectar si este sub-tramo es un bucle cerrado sin portales
    const isClosedLoop =
      wall.closed &&
      subs.length === 1 &&
      Math.hypot(sub[n - 1].x - sub[0].x, sub[n - 1].y - sub[0].y) < 1.5;

    const positions = new Float32Array(n * 4);
    const uvs = new Float32Array(n * 4);
    const indices = new Uint32Array((n - 1) * 6);

    const segNormal = (a: WallArcPoint, b: WallArcPoint): { nx: number; ny: number } | null => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-5) return null;
      return { nx: -dy / len, ny: dx / len };
    };

    for (let i = 0; i < n; i++) {
      const curr = sub[i];
      let nPrev: { nx: number; ny: number } | null = null;
      let nNext: { nx: number; ny: number } | null = null;

      if (i > 0) {
        nPrev = segNormal(sub[i - 1], curr);
      } else if (isClosedLoop && n >= 3) {
        nPrev = segNormal(sub[n - 2], curr);
      }

      if (i < n - 1) {
        nNext = segNormal(curr, sub[i + 1]);
      } else if (isClosedLoop && n >= 3) {
        nNext = segNormal(curr, sub[1]);
      }

      let mx = 0;
      let my = -halfW;

      if (nPrev && nNext) {
        let bx = nPrev.nx + nNext.nx;
        let by = nPrev.ny + nNext.ny;
        const bLen = Math.hypot(bx, by);
        if (bLen > 1e-4) {
          bx /= bLen;
          by /= bLen;
          const dot = bx * nNext.nx + by * nNext.ny;
          const miterLen = dot > 0.25 ? Math.min(maxMiter, halfW / dot) : halfW;
          mx = bx * miterLen;
          my = by * miterLen;
        } else {
          mx = nNext.nx * halfW;
          my = nNext.ny * halfW;
        }
      } else if (nNext) {
        mx = nNext.nx * halfW;
        my = nNext.ny * halfW;
      } else if (nPrev) {
        mx = nPrev.nx * halfW;
        my = nPrev.ny * halfW;
      }

      const u = curr.arcLength / repeatLen;
      const base = i * 4;
      positions[base] = curr.x + offsetX + mx;
      positions[base + 1] = curr.y + offsetY + my;
      uvs[base] = u;
      uvs[base + 1] = 0;

      positions[base + 2] = curr.x + offsetX - mx;
      positions[base + 3] = curr.y + offsetY - my;
      uvs[base + 2] = u;
      uvs[base + 3] = 1;
    }

    for (let i = 0; i < n - 1; i++) {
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

    meshes.push({ positions, uvs, indices });
  }

  return meshes;
}

/**
 * Divide una pared en el vértice `pointIndex`:
 * - Si estaba cerrada, la abre en ese vértice (devuelve 1 pared abierta).
 * - Si estaba abierta y `pointIndex` es un vértice intermedio, devuelve 2 paredes independientes.
 */
export function splitWallAtPoint(
  wall: EditorWallShape,
  pointIndex: number
): EditorWallShape[] {
  const n = wall.points.length;
  if (pointIndex < 0 || pointIndex >= n) return [wall];

  if (wall.closed) {
    // Abrir el bucle en `pointIndex`: [p[i], p[i+1], ..., p[n-1], p[0], ..., p[i]]
    const rotatedPts: EditorPoint2D[] = [];
    for (let k = 0; k <= n; k++) {
      const pt = wall.points[(pointIndex + k) % n];
      rotatedPts.push({ x: pt.x, y: pt.y });
    }
    const nextCurves: Record<number, SegmentCurveControl> = {};
    if (wall.segmentCurves) {
      for (let k = 0; k < n; k++) {
        const origSeg = (pointIndex + k) % n;
        const c = wall.segmentCurves[origSeg];
        if (c?.cp) nextCurves[k] = { cp: { ...c.cp } };
      }
    }
    const opened: EditorWallShape = {
      ...wall,
      points: rotatedPts,
      closed: false,
      segmentCurves: Object.keys(nextCurves).length > 0 ? nextCurves : undefined
    };
    opened.solidSegments = computeWallSolidSegments(opened, []);
    return [opened];
  }

  // Pared abierta: solo dividir si es un punto intermedio
  if (pointIndex === 0 || pointIndex === n - 1) return [wall];

  const leftPts = wall.points.slice(0, pointIndex + 1).map((p) => ({ ...p }));
  const rightPts = wall.points.slice(pointIndex).map((p) => ({ ...p }));

  const leftCurves: Record<number, SegmentCurveControl> = {};
  const rightCurves: Record<number, SegmentCurveControl> = {};
  if (wall.segmentCurves) {
    for (const [kStr, ctrl] of Object.entries(wall.segmentCurves)) {
      const k = Number(kStr);
      if (!Number.isInteger(k) || !ctrl?.cp) continue;
      if (k < pointIndex) {
        leftCurves[k] = { cp: { ...ctrl.cp } };
      } else {
        rightCurves[k - pointIndex] = { cp: { ...ctrl.cp } };
      }
    }
  }

  const wallA: EditorWallShape = {
    ...wall,
    points: leftPts,
    segmentCurves: Object.keys(leftCurves).length > 0 ? leftCurves : undefined
  };
  wallA.solidSegments = computeWallSolidSegments(wallA, []);

  const wallB: EditorWallShape = {
    ...wall,
    id: `ed_wall_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    points: rightPts,
    segmentCurves: Object.keys(rightCurves).length > 0 ? rightCurves : undefined
  };
  wallB.solidSegments = computeWallSolidSegments(wallB, []);

  return [wallA, wallB];
}

export function translateEditorWall(
  wall: EditorWallShape,
  dx: number,
  dy: number
): EditorWallShape {
  const nextCurves: Record<number, SegmentCurveControl> | undefined = wall.segmentCurves
    ? Object.fromEntries(
        Object.entries(wall.segmentCurves).map(([k, v]) => [
          k,
          { cp: { x: v.cp.x + dx, y: v.cp.y + dy } }
        ])
      )
    : undefined;
  return {
    ...wall,
    points: wall.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
    ...(nextCurves ? { segmentCurves: nextCurves } : {})
  };
}

export function updateEditorWallPoint(
  wall: EditorWallShape,
  pointIndex: number,
  x: number,
  y: number
): EditorWallShape {
  if (pointIndex < 0 || pointIndex >= wall.points.length) return wall;
  return {
    ...wall,
    points: wall.points.map((p, idx) => (idx === pointIndex ? { x, y } : p))
  };
}

function pointToSegProjection(
  px: number,
  py: number,
  a: WallArcPoint,
  b: WallArcPoint
): { x: number; y: number; arcPos: number; angleRad: number; dist: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  const angleRad = Math.atan2(dy, dx);
  if (lenSq <= 1e-9) {
    return { x: a.x, y: a.y, arcPos: a.arcLength, angleRad, dist: Math.hypot(px - a.x, py - a.y) };
  }
  const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / lenSq));
  const x = a.x + dx * t;
  const y = a.y + dy * t;
  const arcPos = a.arcLength + (b.arcLength - a.arcLength) * t;
  return { x, y, arcPos, angleRad, dist: Math.hypot(px - x, py - y) };
}

export function findTopmostWallAt(
  walls: readonly EditorWallShape[],
  worldX: number,
  worldY: number,
  minHalfThickness = 22
): EditorWallShape | null {
  for (let i = walls.length - 1; i >= 0; i--) {
    const w = walls[i];
    const { pts } = sampleWallPolylineWithArc(w, 10);
    const hitR = Math.max(minHalfThickness, (w.thicknessPx || DEFAULT_WALL_THICKNESS_PX) * 0.65);
    for (let j = 0; j < pts.length - 1; j++) {
      const proj = pointToSegProjection(worldX, worldY, pts[j], pts[j + 1]);
      if (proj.dist <= hitR) {
        return w;
      }
    }
  }
  return null;
}

export function computePortalBounds(
  x: number,
  y: number,
  angleRad: number,
  widthPx: number
): [EditorPoint2D, EditorPoint2D] {
  const half = Math.max(8, widthPx / 2);
  const dx = Math.cos(angleRad) * half;
  const dy = Math.sin(angleRad) * half;
  return [
    { x: x - dx, y: y - dy },
    { x: x + dx, y: y + dy }
  ];
}

export interface PortalWallSnapResult {
  wallId: string;
  x: number;
  y: number;
  angleRad: number;
  wallArcPos: number;
  bounds: [EditorPoint2D, EditorPoint2D];
  distance: number;
}

/**
 * Ajusta un portal (puerta o ventana) automáticamente a la pared más cercana (posición y ángulo).
 */
export function snapPortalToNearestWall(
  walls: readonly EditorWallShape[],
  worldX: number,
  worldY: number,
  widthPx: number,
  maxSnapDistancePx = 220,
  preferredWallId?: string | null
): PortalWallSnapResult | null {
  const candidates = preferredWallId
    ? walls.filter((w) => w.id === preferredWallId)
    : walls;
  const pool = candidates.length > 0 ? candidates : walls;

  let best: PortalWallSnapResult | null = null;

  for (const wall of pool) {
    const { pts, totalLength } = sampleWallPolylineWithArc(wall, 12);
    if (pts.length < 2 || totalLength < 16) continue;

    for (let i = 0; i < pts.length - 1; i++) {
      const proj = pointToSegProjection(worldX, worldY, pts[i], pts[i + 1]);
      if (proj.dist > maxSnapDistancePx) continue;
      if (!best || proj.dist < best.distance) {
        const clampedArc = wall.closed
          ? proj.arcPos
          : Math.max(
              Math.min(widthPx / 2, totalLength / 2),
              Math.min(totalLength - Math.min(widthPx / 2, totalLength / 2), proj.arcPos)
            );
        const posPt = interpolateOnArcPolyline(pts, clampedArc);
        best = {
          wallId: wall.id,
          x: posPt.x,
          y: posPt.y,
          angleRad: proj.angleRad,
          wallArcPos: clampedArc,
          bounds: computePortalBounds(posPt.x, posPt.y, proj.angleRad, widthPx),
          distance: proj.dist
        };
      }
    }
  }

  return best;
}

export const NO_WALL_FOR_PORTAL_MESSAGE =
  'Las puertas se colocan sobre una pared: dibuja una pared primero';

export function isFreestandingPortal(portal: Pick<EditorPortalShape, 'wallId' | 'freestanding'>): boolean {
  return Boolean(portal.freestanding || !portal.wallId);
}

export interface CreatePortalOnWallOptions {
  snap: PortalWallSnapResult;
  assetRef: EditorAssetRef;
  widthPx: number;
  kind: EditorPortalKind;
  isOpen: boolean;
  flipped180?: boolean;
  zIndex?: number;
}

export function createEditorPortalShape(opts: CreatePortalOnWallOptions): EditorPortalShape {
  const widthPx = Math.max(16, opts.widthPx || DEFAULT_PORTAL_WIDTH_PX);
  const kind: EditorPortalKind = opts.kind === 'window' ? 'window' : 'door';
  const isOpen = Boolean(opts.isOpen);
  return {
    id: `ed_portal_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    wallId: opts.snap.wallId,
    freestanding: false,
    x: opts.snap.x,
    y: opts.snap.y,
    angleRad: opts.snap.angleRad,
    wallArcPos: opts.snap.wallArcPos,
    widthPx,
    kind,
    isOpen,
    flipped180: Boolean(opts.flipped180),
    assetRef: {
      folderId: opts.assetRef.folderId,
      relativePath: opts.assetRef.relativePath,
      ...(opts.assetRef.name ? { name: opts.assetRef.name } : {})
    },
    bounds: computePortalBounds(opts.snap.x, opts.snap.y, opts.snap.angleRad, widthPx),
    blocksLight: kind === 'door' && !isOpen,
    zIndex: opts.zIndex ?? 0
  };
}

export interface CreateFreestandingPortalOptions {
  x: number;
  y: number;
  angleRad: number;
  assetRef: EditorAssetRef;
  widthPx: number;
  kind: EditorPortalKind;
  isOpen: boolean;
  flipped180?: boolean;
  zIndex?: number;
}

/**
 * Crea una puerta o ventana suelta (sin pared anfitriona) con posición y ángulo libres,
 * guardada como portal con `bounds` listo para exportar al VTT (.dd2vtt).
 */
export function createFreestandingPortalShape(
  opts: CreateFreestandingPortalOptions
): EditorPortalShape {
  const widthPx = Math.max(16, opts.widthPx || DEFAULT_PORTAL_WIDTH_PX);
  const kind: EditorPortalKind = opts.kind === 'window' ? 'window' : 'door';
  const isOpen = Boolean(opts.isOpen);
  const angleRad = Number.isFinite(opts.angleRad) ? opts.angleRad : 0;
  return {
    id: `ed_portal_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    wallId: null,
    freestanding: true,
    x: opts.x,
    y: opts.y,
    angleRad,
    wallArcPos: 0,
    widthPx,
    kind,
    isOpen,
    flipped180: Boolean(opts.flipped180),
    assetRef: {
      folderId: opts.assetRef.folderId,
      relativePath: opts.assetRef.relativePath,
      ...(opts.assetRef.name ? { name: opts.assetRef.name } : {})
    },
    bounds: computePortalBounds(opts.x, opts.y, angleRad, widthPx),
    blocksLight: kind === 'door' && !isOpen,
    zIndex: opts.zIndex ?? 0
  };
}

export type PortalPlacementPreview =
  | {
      mode: 'snapped_wall';
      x: number;
      y: number;
      angleRad: number;
      bounds: [EditorPoint2D, EditorPoint2D];
      snap: PortalWallSnapResult;
      warningMessage: null;
    }
  | {
      mode: 'freestanding';
      x: number;
      y: number;
      angleRad: number;
      bounds: [EditorPoint2D, EditorPoint2D];
      snap: null;
      warningMessage: null;
    }
  | {
      mode: 'no_wall_nearby';
      x: number;
      y: number;
      angleRad: number;
      bounds: null;
      snap: null;
      warningMessage: string;
    };

/**
 * Calcula la vista previa fantasma (o aviso de falta de pared) para colocar un portal:
 * - Si `freestanding` está activo: posición libre (con imán a cuadrícula si procede) y giro libre.
 * - Si no: se imanta a la pared más cercana; si no hay pared cerca, devuelve el aviso claro.
 */
export function resolvePortalPlacementPreview(options: {
  walls: readonly EditorWallShape[];
  rawWorld: EditorPoint2D;
  snappedWorld: EditorPoint2D;
  widthPx: number;
  freestanding: boolean;
  freestandingAngleRad: number;
  maxSnapDistancePx?: number;
}): PortalPlacementPreview {
  const widthPx = Math.max(16, options.widthPx || DEFAULT_PORTAL_WIDTH_PX);
  if (options.freestanding) {
    const angleRad = Number.isFinite(options.freestandingAngleRad)
      ? options.freestandingAngleRad
      : 0;
    return {
      mode: 'freestanding',
      x: options.snappedWorld.x,
      y: options.snappedWorld.y,
      angleRad,
      bounds: computePortalBounds(options.snappedWorld.x, options.snappedWorld.y, angleRad, widthPx),
      snap: null,
      warningMessage: null
    };
  }

  const snap = snapPortalToNearestWall(
    options.walls,
    options.rawWorld.x,
    options.rawWorld.y,
    widthPx,
    options.maxSnapDistancePx ?? 240
  );
  if (snap) {
    return {
      mode: 'snapped_wall',
      x: snap.x,
      y: snap.y,
      angleRad: snap.angleRad,
      bounds: snap.bounds,
      snap,
      warningMessage: null
    };
  }

  return {
    mode: 'no_wall_nearby',
    x: options.rawWorld.x,
    y: options.rawWorld.y,
    angleRad: 0,
    bounds: null,
    snap: null,
    warningMessage: NO_WALL_FOR_PORTAL_MESSAGE
  };
}

export function updatePortalProperties(
  portal: EditorPortalShape,
  patch: Partial<
    Pick<EditorPortalShape, 'widthPx' | 'kind' | 'isOpen' | 'flipped180' | 'assetRef' | 'angleRad' | 'x' | 'y'>
  >
): EditorPortalShape {
  const kind = patch.kind ?? portal.kind;
  const isOpen = patch.isOpen ?? portal.isOpen;
  const widthPx = patch.widthPx ?? portal.widthPx;
  const x = patch.x ?? portal.x;
  const y = patch.y ?? portal.y;
  const angleRad = patch.angleRad ?? portal.angleRad;
  return {
    ...portal,
    ...patch,
    x,
    y,
    angleRad,
    kind,
    isOpen,
    widthPx,
    bounds: computePortalBounds(x, y, angleRad, widthPx),
    blocksLight: kind === 'door' && !isOpen
  };
}

export function findTopmostPortalAt(
  portals: readonly EditorPortalShape[],
  worldX: number,
  worldY: number,
  minHitHalfWidth = 32
): EditorPortalShape | null {
  for (let i = portals.length - 1; i >= 0; i--) {
    const p = portals[i];
    const [b0, b1] = p.bounds;
    const dx = b1.x - b0.x;
    const dy = b1.y - b0.y;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((worldX - b0.x) * dx + (worldY - b0.y) * dy) / lenSq)) : 0.5;
    const px = b0.x + dx * t;
    const py = b0.y + dy * t;
    if (Math.hypot(worldX - px, worldY - py) <= minHitHalfWidth) {
      return p;
    }
  }
  return null;
}

/**
 * Busca si el cursor `(worldX, worldY)` está sobre uno de los dos extremos (`bounds[0]` o `bounds[1]`)
 * de un portal existente (priorizando el portal actualmente seleccionado si existe).
 */
export function findPortalEndpointHandleAt(
  portals: readonly EditorPortalShape[],
  worldX: number,
  worldY: number,
  hitRadiusWorld = 20,
  preferredPortalId?: string | null
): { portal: EditorPortalShape; endpointIndex: 0 | 1 } | null {
  const checkPortal = (p: EditorPortalShape): { portal: EditorPortalShape; endpointIndex: 0 | 1 } | null => {
    const [b0, b1] = p.bounds;
    const d0 = Math.hypot(worldX - b0.x, worldY - b0.y);
    const d1 = Math.hypot(worldX - b1.x, worldY - b1.y);
    if (d0 <= hitRadiusWorld || d1 <= hitRadiusWorld) {
      return { portal: p, endpointIndex: d0 <= d1 ? 0 : 1 };
    }
    return null;
  };

  if (preferredPortalId) {
    const pref = portals.find((p) => p.id === preferredPortalId);
    if (pref) {
      const hit = checkPortal(pref);
      if (hit) return hit;
    }
  }

  for (let i = portals.length - 1; i >= 0; i--) {
    const p = portals[i];
    if (p.id === preferredPortalId) continue;
    const hit = checkPortal(p);
    if (hit) return hit;
  }
  return null;
}

/**
 * Redimensiona un portal arrastrando uno de sus extremos (`endpointIndex: 0 | 1`) a lo largo
 * de su pared anfitriona (o de su propio eje si es una puerta suelta), con imán a media casilla.
 * El extremo opuesto permanece anclado.
 */
export function resizePortalByEndpointDrag(params: {
  portal: EditorPortalShape;
  endpointIndex: 0 | 1;
  targetWorld: EditorPoint2D;
  walls: readonly EditorWallShape[];
  pixelsPerGrid: number;
  snapToHalfCell?: boolean;
}): EditorPortalShape {
  const { portal, endpointIndex, targetWorld, walls, pixelsPerGrid } = params;
  const ppg = Math.max(16, Number(pixelsPerGrid) || DEFAULT_PORTAL_WIDTH_PX);
  const halfStep = ppg * 0.5;
  const minWidthPx = Math.max(16, halfStep);
  const maxWidthPx = ppg * 12;

  const anchor = portal.bounds[endpointIndex === 0 ? 1 : 0];
  const ux = Math.cos(portal.angleRad);
  const uy = Math.sin(portal.angleRad);
  const dirX = endpointIndex === 1 ? ux : -ux;
  const dirY = endpointIndex === 1 ? uy : -uy;

  const rawSpan = (targetWorld.x - anchor.x) * dirX + (targetWorld.y - anchor.y) * dirY;
  let nextWidthPx = Math.max(minWidthPx, Math.min(maxWidthPx, rawSpan));
  if (params.snapToHalfCell !== false) {
    nextWidthPx = Math.max(
      minWidthPx,
      Math.min(maxWidthPx, Math.round(nextWidthPx / halfStep) * halfStep)
    );
  }
  nextWidthPx = Math.round(nextWidthPx * 100) / 100;

  const nextCenterX = anchor.x + dirX * (nextWidthPx * 0.5);
  const nextCenterY = anchor.y + dirY * (nextWidthPx * 0.5);

  if (!isFreestandingPortal(portal) && portal.wallId) {
    const snapped = snapPortalToNearestWall(
      walls,
      nextCenterX,
      nextCenterY,
      nextWidthPx,
      Infinity,
      portal.wallId
    );
    if (snapped) {
      return {
        ...portal,
        x: snapped.x,
        y: snapped.y,
        angleRad: snapped.angleRad,
        wallArcPos: snapped.wallArcPos,
        widthPx: nextWidthPx,
        bounds: computePortalBounds(snapped.x, snapped.y, snapped.angleRad, nextWidthPx),
        blocksLight: portal.kind === 'door' && !portal.isOpen
      };
    }
  }

  return updatePortalProperties(portal, {
    x: nextCenterX,
    y: nextCenterY,
    widthPx: nextWidthPx
  });
}

/**
 * Recalcula los segmentos sólidos de todas las paredes teniendo en cuenta sus portales actuales
 * (si se borra un portal, el tramo de pared se vuelve a cerrar automáticamente).
 */
export function syncWallsSolidSegmentsWithPortals(
  walls: readonly EditorWallShape[],
  portals: readonly EditorPortalShape[]
): EditorWallShape[] {
  return walls.map((w) => ({
    ...w,
    solidSegments: computeWallSolidSegments(w, portals, 12)
  }));
}

/**
 * Reproyecta portales cuando su pared anfitriona se edita (conserva intactos los portales sueltos
 * sin pared y descarta portales de pared huérfanos si su pared fue eliminada).
 */
export function reprojectPortalsAfterWallEdit(
  walls: readonly EditorWallShape[],
  portals: readonly EditorPortalShape[]
): EditorPortalShape[] {
  const wallIds = new Set(walls.map((w) => w.id));
  const updated: EditorPortalShape[] = [];
  for (const portal of portals) {
    if (isFreestandingPortal(portal)) {
      updated.push({
        ...portal,
        wallId: null,
        freestanding: true,
        bounds: computePortalBounds(portal.x, portal.y, portal.angleRad, portal.widthPx),
        blocksLight: portal.kind === 'door' && !portal.isOpen
      });
      continue;
    }
    if (!portal.wallId || !wallIds.has(portal.wallId)) continue;
    const snapped = snapPortalToNearestWall(
      walls,
      portal.x,
      portal.y,
      portal.widthPx,
      Infinity,
      portal.wallId
    );
    if (!snapped) continue;
    updated.push({
      ...portal,
      x: snapped.x,
      y: snapped.y,
      angleRad: snapped.angleRad,
      wallArcPos: snapped.wallArcPos,
      bounds: computePortalBounds(snapped.x, snapped.y, snapped.angleRad, portal.widthPx),
      blocksLight: portal.kind === 'door' && !portal.isOpen
    });
  }
  return updated;
}

/**
 * Reúne todos los segmentos sólidos (que bloquean vista y luz) y los segmentos de paso
 * (`low` y `window`, que bloquean paso pero no vista/luz) junto a los portales del mapa.
 */
export function computeMapLineOfSightOverlay(doc: Pick<EditorMapRecord, 'walls' | 'caves' | 'portals'>): {
  solidSegments: SolidSegment[];
  lowWallSegments: SolidSegment[];
  windowWallSegments: SolidSegment[];
  doors: EditorPortalShape[];
  windows: EditorPortalShape[];
} {
  const portals = doc.portals || [];
  const solidSegments: SolidSegment[] = [];
  const lowWallSegments: SolidSegment[] = [];
  const windowWallSegments: SolidSegment[] = [];

  for (const wall of doc.walls || []) {
    const segs = computeWallSolidSegments(wall, portals, 12);
    const kind = wall.kind ?? 'wall';
    if (kind === 'low') {
      for (const s of segs) lowWallSegments.push(s);
    } else if (kind === 'window') {
      for (const s of segs) windowWallSegments.push(s);
    } else {
      for (const s of segs) solidSegments.push(s);
    }
  }

  for (const seg of doc.caves?.solidSegments || []) {
    solidSegments.push(seg);
  }

  const doors = portals.filter((p) => p.kind === 'door');
  const windows = portals.filter((p) => p.kind === 'window');

  return { solidSegments, lowWallSegments, windowWallSegments, doors, windows };
}

export interface PortalSpriteLayout {
  x: number;
  y: number;
  rotationRad: number;
  width: number;
  height: number;
  alpha: number;
  rotated90ForVerticalTexture: boolean;
}

/**
 * Calcula la orientación y dimensiones del Sprite de textura de una puerta o ventana
 * dentro del hueco cortado de su pared anfitriona:
 * - Si la textura es horizontal o cuadrada (`texW >= texH`), su ancho se escala exactamente a `portal.widthPx`
 *   orientada según `portal.angleRad` (+ 180° si `flipped180`).
 * - Si la textura es vertical (`texH > texW * 1.35`), se rota 90° para alinearse con la pared y su lado largo
 *   se escala a `portal.widthPx`.
 */
export function computePortalSpriteLayout(
  portal: Pick<EditorPortalShape, 'x' | 'y' | 'angleRad' | 'widthPx' | 'isOpen' | 'flipped180'>,
  textureWidth: number,
  textureHeight: number,
  hostWallThicknessPx = DEFAULT_WALL_THICKNESS_PX
): PortalSpriteLayout {
  const tw = Math.max(1, Number.isFinite(textureWidth) ? textureWidth : 256);
  const th = Math.max(1, Number.isFinite(textureHeight) ? textureHeight : 96);
  const targetSpan = Math.max(32, portal.widthPx || DEFAULT_PORTAL_WIDTH_PX);
  const minCrossThickness = Math.max(28, (hostWallThicknessPx || DEFAULT_WALL_THICKNESS_PX) * 0.9);
  const baseRotation = (portal.angleRad || 0) + (portal.flipped180 ? Math.PI : 0);

  if (th > tw * 1.35) {
    // Textura vertical: rotamos 90° para alinear su eje largo con la pared
    const aspect = tw / th;
    return {
      x: portal.x,
      y: portal.y,
      rotationRad: baseRotation + Math.PI / 2,
      width: Math.max(minCrossThickness, targetSpan * aspect),
      height: targetSpan,
      alpha: portal.isOpen ? 0.68 : 1,
      rotated90ForVerticalTexture: true
    };
  }

  const aspect = th / tw;
  return {
    x: portal.x,
    y: portal.y,
    rotationRad: baseRotation,
    width: targetSpan,
    height: Math.max(minCrossThickness, targetSpan * aspect),
    alpha: portal.isOpen ? 0.68 : 1,
    rotated90ForVerticalTexture: false
  };
}
