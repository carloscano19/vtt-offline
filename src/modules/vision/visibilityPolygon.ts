import { Point2D } from '../../types/entity';
import { WallSegment } from '../walls/wallManager';
import { safeClip } from './safeClip';
import { visionToMulti, ringArea, REALTIME_MASK_SIMPLIFY_TOLERANCE } from './fogMemory';

export interface TokenVisibility {
  tokenId: string;
  center: Point2D;
  brightPolygon: Point2D[];
  totalPolygon: Point2D[];
  polygon: Point2D[]; // alias de totalPolygon para compatibilidad
  brightRangePx: number;
  totalRangePx: number;
  rangePx: number; // alias de totalRangePx para compatibilidad
  hardness: number; // 0 = difuminado, 1 = nítido
  losPolygon?: Point2D[]; // Línea de visión ilimitada (hasta paredes) para ver zonas iluminadas lejanas
  shape?: 'circle' | 'cone';
  coneAngle?: number;
  directionOffset?: number;
  rotation?: number;
  illuminates?: boolean;
}

export function getCircleSteps(maxRadius: number): number {
  if (!Number.isFinite(maxRadius) || maxRadius <= 0) return 72;
  return Math.max(64, Math.min(96, Math.round(maxRadius / 10)));
}

/**
 * Radio efectivo del degradado radial ajustado al apotema R·cos(π/N) del polígono circular de N lados.
 * Permite que el degradado llegue a alpha = 0 antes de los lados rectos sin agrandar totalPolygon.
 */
export function getApothemRadius(radius: number): number {
  if (!Number.isFinite(radius) || radius <= 0) return 0;
  const steps = getCircleSteps(radius);
  return radius * Math.cos(Math.PI / steps);
}

/**
 * Genera los puntos de un sector circular (cono) para recorte o dibujado.
 */
export function generateConeSectorPolygon(
  center: Point2D,
  rangePx: number,
  rotationRad: number,
  coneAngleDeg: number,
  directionOffsetDeg: number = 0,
  steps = 48
): Point2D[] {
  const centralAngle = rotationRad + (directionOffsetDeg * Math.PI) / 180;
  const halfAngle = (coneAngleDeg * Math.PI) / 360;
  const startAngle = centralAngle - halfAngle;
  const endAngle = centralAngle + halfAngle;

  const points: Point2D[] = [{ x: center.x, y: center.y }];
  for (let i = 0; i <= steps; i++) {
    const a = startAngle + (endAngle - startAngle) * (i / steps);
    points.push({
      x: center.x + Math.cos(a) * rangePx,
      y: center.y + Math.sin(a) * rangePx
    });
  }
  return points;
}

/**
 * Recorta un polígono de visibilidad existente con un sector circular (cono).
 */
export function clipPolygonToCone(
  polygon: Point2D[],
  center: Point2D,
  rangePx: number,
  rotationRad: number,
  coneAngleDeg: number,
  directionOffsetDeg: number = 0
): Point2D[] {
  if (!polygon || polygon.length < 3 || rangePx <= 0) return polygon;
  const sector = generateConeSectorPolygon(center, rangePx, rotationRad, coneAngleDeg, directionOffsetDeg);
  const polyMulti = visionToMulti([polygon], REALTIME_MASK_SIMPLIFY_TOLERANCE);
  const sectorMulti = visionToMulti([sector], REALTIME_MASK_SIMPLIFY_TOLERANCE);
  if (polyMulti.length === 0 || sectorMulti.length === 0) return polygon;

  const clipped = safeClip.intersection(polyMulti, sectorMulti);
  if (!clipped || clipped.length === 0) return [];

  // Si hay varios polígonos resultantes (por ejemplo cortados por columnas), devolver el de mayor área
  let maxArea = -1;
  let bestRing: [number, number][] = clipped[0][0];
  for (const p of clipped) {
    if (p[0]) {
      const a = ringArea(p[0]);
      if (a > maxArea) {
        maxArea = a;
        bestRing = p[0];
      }
    }
  }

  return bestRing.map(([x, y]) => ({ x, y }));
}

/**
 * Une dos polígonos de visibilidad (por ejemplo, cono de visión y círculo alrededor del propio token).
 */
export function unionVisibilityPolygons(polyA: Point2D[], polyB: Point2D[]): Point2D[] {
  if (!polyA || polyA.length < 3) return polyB || [];
  if (!polyB || polyB.length < 3) return polyA;

  const multiA = visionToMulti([polyA]);
  const multiB = visionToMulti([polyB]);
  if (multiA.length === 0) return polyB;
  if (multiB.length === 0) return polyA;

  const unioned = safeClip.union(multiA, multiB);
  if (!unioned || unioned.length === 0) return polyA;

  let maxArea = -1;
  let bestRing: [number, number][] = unioned[0][0];
  for (const p of unioned) {
    if (p[0]) {
      const a = ringArea(p[0]);
      if (a > maxArea) {
        maxArea = a;
        bestRing = p[0];
      }
    }
  }

  return bestRing.map(([x, y]) => ({ x, y }));
}

function distToSegment(p: Point2D, v: Point2D, w: Point2D): number {
  const l2 = (w.x - v.x) ** 2 + (w.y - v.y) ** 2;
  if (l2 === 0) return Math.hypot(p.x - v.x, p.y - v.y);
  let t = ((p.x - v.x) * (w.x - v.x) + (p.y - v.y) * (w.y - v.y)) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (v.x + t * (w.x - v.x)), p.y - (v.y + t * (w.y - v.y)));
}

function normalizeAngle(a: number): number {
  const twoPi = Math.PI * 2;
  a = a % twoPi;
  if (a < 0) a += twoPi;
  return a;
}

/**
 * Calcula la intersección de un rayo desde el origen `origin` en dirección `(dx, dy)`
 * con un segmento `[p1, p2]`.
 */
function getRayIntersection(
  origin: Point2D,
  dx: number,
  dy: number,
  p1: Point2D,
  p2: Point2D
): { point: Point2D; distance: number; angle: number } | null {
  const r_px = origin.x;
  const r_py = origin.y;
  const r_dx = dx;
  const r_dy = dy;

  const s_px = p1.x;
  const s_py = p1.y;
  const s_dx = p2.x - p1.x;
  const s_dy = p2.y - p1.y;

  const r_mag = Math.hypot(r_dx, r_dy);
  const s_mag = Math.hypot(s_dx, s_dy);
  if (r_mag === 0 || s_mag === 0) return null;

  // Si son paralelos
  const denom = r_dx * s_dy - r_dy * s_dx;
  if (Math.abs(denom) < 1e-9) return null;

  const dx_p = s_px - r_px;
  const dy_p = s_py - r_py;

  const t1 = (dx_p * s_dy - dy_p * s_dx) / denom;
  const t2 = (dx_p * r_dy - dy_p * r_dx) / denom;

  // Tolerancia EPS para evitar que rayos a vértices, uniones en esquina o segmentos tocantes se cuelen
  const EPS = 1e-5;
  if (t1 > 1e-4 && t2 >= -EPS && t2 <= 1 + EPS) {
    const clampedT2 = Math.max(0, Math.min(1, t2));
    return {
      point: {
        x: s_px + s_dx * clampedT2,
        y: s_py + s_dy * clampedT2
      },
      distance: t1,
      angle: normalizeAngle(Math.atan2(r_dy, r_dx))
    };
  }

  return null;
}

/**
 * Calcula el polígono de visibilidad 2D para una posición dada usando raycasting contra segmentos.
 * Si rangePx es > 0, se limita el radio máximo creando un límite circular aproximado.
 */
export function computeVisibilityPolygon(
  origin: Point2D,
  rangePx: number,
  segments: WallSegment[],
  hintTowards?: Point2D
): Point2D[] {
  // Radio efectivo: si rangePx <= 0 (ilimitado), usar un radio amplio
  const maxRadius = rangePx > 0 ? rangePx : 5000;

  let effOrigin = { x: origin.x, y: origin.y };

  // Detectar si el origen está situado exactamente sobre alguna pared (ej. antorchas de dd2vtt pegadas a la pared)
  const touchingSegments: WallSegment[] = [];
  for (const seg of segments) {
    if (distToSegment(origin, seg.p1, seg.p2) < 0.5) {
      touchingSegments.push(seg);
    }
  }

  if (touchingSegments.length > 0) {
    let shiftX = 0;
    let shiftY = 0;

    let targetCenter: Point2D | null = hintTowards || null;
    if (!targetCenter) {
      const otherPoints: Point2D[] = [];
      for (const seg of segments) {
        if (!touchingSegments.includes(seg)) {
          otherPoints.push(seg.p1, seg.p2);
        }
      }
      if (otherPoints.length > 0) {
        let sumX = 0;
        let sumY = 0;
        for (const pt of otherPoints) {
          sumX += pt.x;
          sumY += pt.y;
        }
        targetCenter = { x: sumX / otherPoints.length, y: sumY / otherPoints.length };
      }
    }

    for (const seg of touchingSegments) {
      const dx = seg.p2.x - seg.p1.x;
      const dy = seg.p2.y - seg.p1.y;
      const len = Math.hypot(dx, dy);
      if (len === 0) continue;
      let nx = -dy / len;
      let ny = dx / len;

      if (targetCenter) {
        const toCenterX = targetCenter.x - origin.x;
        const toCenterY = targetCenter.y - origin.y;
        if (nx * toCenterX + ny * toCenterY < 0) {
          nx = -nx;
          ny = -ny;
        }
      }
      shiftX += nx;
      shiftY += ny;
    }

    const shiftLen = Math.hypot(shiftX, shiftY);
    if (shiftLen > 1e-6) {
      const SHIFT_DIST = 0.25;
      effOrigin = {
        x: origin.x + (shiftX / shiftLen) * SHIFT_DIST,
        y: origin.y + (shiftY / shiftLen) * SHIFT_DIST
      };
    }
  }

  // 1. Filtrar segmentos que crucen o estén dentro del alcance usando distancia real al segmento
  const relevantSegments: { p1: Point2D; p2: Point2D }[] = [];
  const pad = 10;
  for (const seg of segments) {
    if (distToSegment(effOrigin, seg.p1, seg.p2) <= maxRadius + pad) {
      relevantSegments.push({ p1: seg.p1, p2: seg.p2 });
    }
  }

  // 2. Generar caja delimitadora circular del alcance máximo (resolución suave 64-96 lados)
  const circleSteps = getCircleSteps(maxRadius);
  const circlePoints: Point2D[] = [];
  for (let i = 0; i < circleSteps; i++) {
    const angle = (i / circleSteps) * Math.PI * 2;
    circlePoints.push({
      x: effOrigin.x + Math.cos(angle) * maxRadius,
      y: effOrigin.y + Math.sin(angle) * maxRadius
    });
  }
  for (let i = 0; i < circleSteps; i++) {
    relevantSegments.push({
      p1: circlePoints[i],
      p2: circlePoints[(i + 1) % circleSteps]
    });
  }

  // 3. Recopilar todos los ángulos de interés (extremos de segmentos +- delta)
  const angleSet = new Set<number>();
  const delta = 0.0001;

  for (const seg of relevantSegments) {
    for (const pt of [seg.p1, seg.p2]) {
      const baseAngle = Math.atan2(pt.y - effOrigin.y, pt.x - effOrigin.x);
      angleSet.add(normalizeAngle(baseAngle - delta));
      angleSet.add(normalizeAngle(baseAngle));
      angleSet.add(normalizeAngle(baseAngle + delta));
    }
  }

  // Añadir rayos regulares para el arco circular
  for (let i = 0; i < circleSteps; i++) {
    angleSet.add(normalizeAngle((i / circleSteps) * Math.PI * 2));
  }

  const angles = Array.from(angleSet).sort((a, b) => a - b);

  // 4. Lanzar cada rayo y encontrar la intersección más cercana
  const intersections: { x: number; y: number; angle: number }[] = [];

  for (const angle of angles) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);

    let closestT = maxRadius;
    let closestPt: Point2D = {
      x: effOrigin.x + dx * maxRadius,
      y: effOrigin.y + dy * maxRadius
    };

    for (const seg of relevantSegments) {
      const hit = getRayIntersection(effOrigin, dx, dy, seg.p1, seg.p2);
      if (hit && hit.distance < closestT) {
        closestT = hit.distance;
        closestPt = hit.point;
      }
    }

    intersections.push({
      x: closestPt.x,
      y: closestPt.y,
      angle
    });
  }

  // 5. Filtrar puntos casi idénticos contiguos
  const polygon: Point2D[] = [];
  for (let i = 0; i < intersections.length; i++) {
    const curr = intersections[i];
    if (polygon.length === 0) {
      polygon.push({ x: curr.x, y: curr.y });
    } else {
      const prev = polygon[polygon.length - 1];
      if (Math.hypot(curr.x - prev.x, curr.y - prev.y) > 0.5) {
        polygon.push({ x: curr.x, y: curr.y });
      }
    }
  }

  return polygon;
}
