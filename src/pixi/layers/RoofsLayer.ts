import { Container, Sprite, Texture } from 'pixi.js';
import type { Entity, MapRoof, Point2D } from '../../types/entity';
import type { ExploredMultiPolygon } from '../../types/game';
import type { TokenVisibility } from '../../modules/vision/visibilityPolygon';
import { visionManager } from '../../modules/vision/visionManager';
import { exploredSignature } from '../../modules/vision/fogMemory';
import { doorAnimationManager } from '../../modules/doors/doorAnimationManager';
import {
  getCachedTexture,
  getTextureForAsset,
  onTextureInvalidated
} from '../utils/textureCache';
import type { MasterRoofViewMode } from '../../stores/useUIStore';

export type { MasterRoofViewMode };

/** Opacidad por defecto de los tejados en la pantalla del máster para ver el interior. */
export const MASTER_ROOF_TRANSPARENT_ALPHA = 0.35;

/** Margen hacia fuera (en casillas) con el que se amplía el contorno de un tejado al comprobar si un PJ lo ve con niebla. */
export const ROOF_FOG_EXPAND_SQUARES = 0.5;

/**
 * Tinte aplicado a un tejado ya visto cuando "Recordar zonas exploradas" está activo
 * y ningún PJ lo ve actualmente. Equivale visualmente al oscurecimiento del 65 % (`EXPLORED_ALPHA = 0.65`)
 * que aplica `FogLayer` sobre las zonas exploradas del mapa.
 */
export const EXPLORED_ROOF_TINT = 0x595e6a;

export type RoofFogVisibility = 'visible' | 'explored' | 'hidden';

export interface RoofsFogSyncOptions {
  fogEnabled?: boolean;
  explored?: ExploredMultiPolygon;
  revealed?: ExploredMultiPolygon;
  rememberExplored?: boolean;
}

export interface RoofRenderState {
  visible: boolean;
  alpha: number;
  tint: number;
  aboveFog: boolean;
  fogState: RoofFogVisibility | 'none';
}

/**
 * Calcula visibilidad y opacidad efectivas de un tejado según quién mira:
 * - Si está oculto para jugadores (manual, PJ dentro o PJ viendo interior) -> invisible en todas las pantallas.
 * - En TV, jugadores remotos o vista previa de jugadores -> siempre opaco (alpha = 1), ignorando la preferencia del máster.
 * - En la pantalla del máster -> respeta `masterRoofViewMode`:
 *   · `'transparent'` (por defecto): visible al 35 % (`MASTER_ROOF_TRANSPARENT_ALPHA`).
 *   · `'opaque'`: visible al 100 % (como los jugadores).
 *   · `'hidden'`: oculto solo en la pantalla del máster.
 */
export function computeRoofDisplayState(params: {
  isMaster: boolean;
  isPlayerPreview?: boolean;
  hiddenForPlayers: boolean;
  masterRoofViewMode: MasterRoofViewMode;
}): { visible: boolean; alpha: number } {
  if (params.hiddenForPlayers) {
    return { visible: false, alpha: 0 };
  }
  if (!params.isMaster || params.isPlayerPreview) {
    return { visible: true, alpha: 1 };
  }
  switch (params.masterRoofViewMode) {
    case 'hidden':
      return { visible: false, alpha: 0 };
    case 'opaque':
      return { visible: true, alpha: 1 };
    case 'transparent':
    default:
      return { visible: true, alpha: MASTER_ROOF_TRANSPARENT_ALPHA };
  }
}

/**
 * Resuelve el estado completo de render de un tejado teniendo en cuenta la niebla de guerra:
 * - En la pantalla del máster (sin vista previa de jugadores) o sin niebla activa: comportamiento idéntico al actual.
 * - En TV, jugadores remotos o vista previa con niebla activa:
 *   · Si está oculto (`hiddenForPlayers` por entrada/visión interior/manual): oculto (la niebla gestiona el interior).
 *   · Si algún PJ ve el contorno exterior (`fogVisibility === 'visible'`): opaco y POR ENCIMA de la niebla.
 *   · Si está en memoria explorada (`fogVisibility === 'explored'`): atenuado (`EXPLORED_ROOF_TINT`) y POR ENCIMA de la niebla.
 *   · Si ningún PJ lo ve ni lo ha explorado (`fogVisibility === 'hidden'`): tapado por la niebla (oculto).
 */
export function resolveRoofRenderState(params: {
  isMaster: boolean;
  isPlayerPreview?: boolean;
  hiddenForPlayers: boolean;
  masterRoofViewMode: MasterRoofViewMode;
  fogEnabled: boolean;
  fogVisibility: RoofFogVisibility;
}): RoofRenderState {
  const base = computeRoofDisplayState({
    isMaster: params.isMaster,
    isPlayerPreview: params.isPlayerPreview,
    hiddenForPlayers: params.hiddenForPlayers,
    masterRoofViewMode: params.masterRoofViewMode
  });

  const applyPlayerFog = params.fogEnabled && (!params.isMaster || Boolean(params.isPlayerPreview));
  if (!applyPlayerFog) {
    return {
      visible: base.visible,
      alpha: base.alpha,
      tint: 0xffffff,
      aboveFog: false,
      fogState: 'none'
    };
  }

  if (!base.visible) {
    return {
      visible: false,
      alpha: 0,
      tint: 0xffffff,
      aboveFog: false,
      fogState: 'hidden'
    };
  }

  if (params.fogVisibility === 'visible') {
    return {
      visible: true,
      alpha: 1,
      tint: 0xffffff,
      aboveFog: true,
      fogState: 'visible'
    };
  }

  if (params.fogVisibility === 'explored') {
    return {
      visible: true,
      alpha: 1,
      tint: EXPLORED_ROOF_TINT,
      aboveFog: true,
      fogState: 'explored'
    };
  }

  return {
    visible: false,
    alpha: 0,
    tint: 0xffffff,
    aboveFog: false,
    fogState: 'hidden'
  };
}

/**
 * Ray-casting 2D para comprobar si un punto `(x, y)` está dentro de un polígono cerrado.
 */
export function isPointInsideRoofContour(
  x: number,
  y: number,
  contour: readonly Point2D[]
): boolean {
  if (!contour || contour.length < 3) return false;
  let inside = false;
  for (let i = 0, j = contour.length - 1; i < contour.length; j = i++) {
    const xi = contour[i].x;
    const yi = contour[i].y;
    const xj = contour[j].x;
    const yj = contour[j].y;
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Comprueba si una entidad es una ficha de jugador (PJ), compatible con `'jugador'` y el legado `'pj'`.
 */
export function isPlayerTokenForRoof(entity: Entity): boolean {
  if (entity.type !== 'token') return false;
  const side = (entity as { side?: string }).side;
  return side === 'jugador' || side === 'pj';
}

function worldPointToMapLocal(mapEntity: Entity, pt: Point2D): Point2D {
  const scaleX = mapEntity.scaleX || 1;
  const scaleY = mapEntity.scaleY || 1;
  const rot = mapEntity.rotation || 0;
  const cos = Math.cos(-rot);
  const sin = Math.sin(-rot);
  const dx = pt.x - mapEntity.x;
  const dy = pt.y - mapEntity.y;
  return {
    x: (dx * cos - dy * sin) / scaleX,
    y: (dx * sin + dy * cos) / scaleY
  };
}

function mapLocalPointToWorld(mapEntity: Entity, pt: Point2D): Point2D {
  const scaleX = mapEntity.scaleX || 1;
  const scaleY = mapEntity.scaleY || 1;
  const rot = mapEntity.rotation || 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const sx = pt.x * scaleX;
  const sy = pt.y * scaleY;
  return {
    x: mapEntity.x + sx * cos - sy * sin,
    y: mapEntity.y + sx * sin + sy * cos
  };
}

function distancePointToSegmentSq(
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
  if (lenSq < 1e-10) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

/**
 * Comprueba si `(x, y)` está estrictamente en el interior del contorno del tejado,
 * a una distancia mayor que `marginPx` de cualquier borde (evita falsos positivos
 * cuando los rayos de visión se detienen sobre la pared exterior con la puerta cerrada).
 */
export function isPointStrictlyInsideRoofContour(
  x: number,
  y: number,
  contour: readonly Point2D[],
  marginPx: number
): boolean {
  if (!isPointInsideRoofContour(x, y, contour)) return false;
  const minDistSq = marginPx * marginPx;
  for (let i = 0, j = contour.length - 1; i < contour.length; j = i++) {
    const dSq = distancePointToSegmentSq(
      x,
      y,
      contour[j].x,
      contour[j].y,
      contour[i].x,
      contour[i].y
    );
    if (dSq <= minDistSq) return false;
  }
  return true;
}

/**
 * Parámetro `t ∈ [0, 1]` de intersección entre el segmento `A->B` y el segmento `C->D`, o `null` si no se cruzan.
 */
function segmentIntersectionParam(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): number | null {
  const rX = bx - ax;
  const rY = by - ay;
  const sX = dx - cx;
  const sY = dy - cy;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-9) return null;
  const qpx = cx - ax;
  const qpy = cy - ay;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return t;
  }
  return null;
}

/**
 * Comprueba si un polígono de visibilidad en coordenadas del mundo se solapa con el
 * interior estricto del contorno de un tejado (en espacio local del mapa).
 */
export function doesVisibilityPolygonOverlapRoofInterior(
  mapEntity: Entity,
  roof: MapRoof,
  visibility: Pick<TokenVisibility, 'center' | 'totalPolygon' | 'polygon'>
): boolean {
  const contour = roof.contour;
  if (!contour || contour.length < 3) return false;
  const worldPoly = visibility.totalPolygon || visibility.polygon;
  if (!worldPoly || worldPoly.length < 3) return false;

  const bounds = getContourBounds(contour);
  const marginPx = Math.max(2, Math.min(8, Math.min(bounds.width, bounds.height) * 0.08));

  const localCenter = worldPointToMapLocal(mapEntity, visibility.center);
  if (isPointInsideRoofContour(localCenter.x, localCenter.y, contour)) {
    return true;
  }

  // Convertir vértices del polígono de visibilidad a espacio local del mapa + AABB rápido
  const localPoly: Point2D[] = new Array(worldPoly.length);
  let visMinX = localCenter.x;
  let visMaxX = localCenter.x;
  let visMinY = localCenter.y;
  let visMaxY = localCenter.y;
  for (let i = 0; i < worldPoly.length; i++) {
    const lp = worldPointToMapLocal(mapEntity, worldPoly[i]);
    localPoly[i] = lp;
    if (lp.x < visMinX) visMinX = lp.x;
    if (lp.x > visMaxX) visMaxX = lp.x;
    if (lp.y < visMinY) visMinY = lp.y;
    if (lp.y > visMaxY) visMaxY = lp.y;
  }

  const roofMaxX = bounds.minX + bounds.width;
  const roofMaxY = bounds.minY + bounds.height;
  if (
    visMaxX <= bounds.minX + marginPx ||
    visMinX >= roofMaxX - marginPx ||
    visMaxY <= bounds.minY + marginPx ||
    visMinY >= roofMaxY - marginPx
  ) {
    return false;
  }

  // Helper para comprobar si el rayo `localCenter -> target` atraviesa el interior estricto del tejado
  const rayEntersRoofInterior = (tx: number, ty: number): boolean => {
    if (isPointStrictlyInsideRoofContour(tx, ty, contour, marginPx)) {
      return true;
    }
    const ts: number[] = [0, 1];
    for (let e = 0, prev = contour.length - 1; e < contour.length; prev = e++) {
      const t = segmentIntersectionParam(
        localCenter.x,
        localCenter.y,
        tx,
        ty,
        contour[prev].x,
        contour[prev].y,
        contour[e].x,
        contour[e].y
      );
      if (t !== null) ts.push(t);
    }
    if (ts.length <= 2) return false;
    ts.sort((a, b) => a - b);
    for (let k = 0; k < ts.length - 1; k++) {
      const tA = ts[k];
      const tB = ts[k + 1];
      if (tB - tA < 1e-4) continue;
      const tMid = (tA + tB) * 0.5;
      const mx = localCenter.x + (tx - localCenter.x) * tMid;
      const my = localCenter.y + (ty - localCenter.y) * tMid;
      if (isPointStrictlyInsideRoofContour(mx, my, contour, marginPx)) {
        return true;
      }
    }
    return false;
  };

  // Evaluar rayos hacia cada vértice y punto medio de arista del polígono de visibilidad
  for (let i = 0; i < localPoly.length; i++) {
    const curr = localPoly[i];
    if (rayEntersRoofInterior(curr.x, curr.y)) {
      return true;
    }
    const next = localPoly[(i + 1) % localPoly.length];
    const midX = (curr.x + next.x) * 0.5;
    const midY = (curr.y + next.y) * 0.5;
    if (rayEntersRoofInterior(midX, midY)) {
      return true;
    }
  }

  // Caso límite: un tejado pequeño completamente contenido dentro del polígono de visibilidad
  let cx = 0;
  let cy = 0;
  for (const pt of contour) {
    cx += pt.x;
    cy += pt.y;
  }
  cx /= contour.length;
  cy /= contour.length;
  if (
    isPointStrictlyInsideRoofContour(cx, cy, contour, marginPx) &&
    isPointInsideRoofContour(cx, cy, localPoly)
  ) {
    return true;
  }

  return false;
}

/**
 * Comprueba si alguna ficha de jugador (PJ) ve el interior del contorno del tejado
 * usando el polígono de visibilidad calculado por `src/modules/vision`.
 */
export function hasPlayerVisionInsideRoof(
  mapEntity: Entity,
  roof: MapRoof,
  allEntities: readonly Entity[],
  visibilities?: readonly TokenVisibility[],
  gridSize = 70
): boolean {
  if (!roof.contour || roof.contour.length < 3) return false;
  const visList =
    visibilities ?? visionManager.getTokensVisibility(allEntities as Entity[], gridSize);
  if (!visList || visList.length === 0) return false;

  for (const vis of visList) {
    if (doesVisibilityPolygonOverlapRoofInterior(mapEntity, roof, vis)) {
      return true;
    }
  }
  return false;
}

/**
 * Comprueba si una ficha de jugador está actualmente dentro del contorno del tejado (en espacio local del mapa).
 */
export function hasPlayerTokenInsideRoof(
  mapEntity: Entity,
  roof: MapRoof,
  allEntities: readonly Entity[]
): boolean {
  if (!roof.contour || roof.contour.length < 3) return false;

  for (const ent of allEntities) {
    if (!isPlayerTokenForRoof(ent)) continue;
    const localPt = worldPointToMapLocal(mapEntity, { x: ent.x, y: ent.y });
    if (isPointInsideRoofContour(localPt.x, localPt.y, roof.contour)) {
      return true;
    }
  }
  return false;
}

/**
 * Determina si un tejado debe estar oculto (igual en la pantalla del máster, la TV y los remotos):
 * - Oculto si el máster lo ocultó a mano (`manualHidden === true`), o
 * - Oculto automáticamente si hay alguna ficha de PJ dentro de su contorno, o
 * - Oculto automáticamente si algún PJ ve el interior del contorno (según `src/modules/vision`).
 */
export function isRoofHiddenForEntities(
  mapEntity: Entity,
  roof: MapRoof,
  allEntities: readonly Entity[],
  visibilities?: readonly TokenVisibility[],
  gridSize = 70
): boolean {
  if (roof.manualHidden) return true;
  if (hasPlayerTokenInsideRoof(mapEntity, roof, allEntities)) return true;
  return hasPlayerVisionInsideRoof(mapEntity, roof, allEntities, visibilities, gridSize);
}

/**
 * Distancia cuadrática mínima entre dos segmentos 2D `A->B` y `C->D` (0 si se cruzan).
 */
function segmentToSegmentDistanceSq(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): number {
  if (segmentIntersectionParam(ax, ay, bx, by, cx, cy, dx, dy) !== null) {
    return 0;
  }
  const d1 = distancePointToSegmentSq(ax, ay, cx, cy, dx, dy);
  const d2 = distancePointToSegmentSq(bx, by, cx, cy, dx, dy);
  const d3 = distancePointToSegmentSq(cx, cy, ax, ay, bx, by);
  const d4 = distancePointToSegmentSq(dx, dy, ax, ay, bx, by);
  return Math.min(d1, d2, d3, d4);
}

function ringTuplesToPoints(ring: readonly [number, number][]): Point2D[] {
  const len = ring.length;
  if (len === 0) return [];
  // Evitar duplicar el último punto si el anillo viene cerrado (último === primero)
  const effectiveLen =
    len > 1 && ring[0][0] === ring[len - 1][0] && ring[0][1] === ring[len - 1][1]
      ? len - 1
      : len;
  const pts: Point2D[] = new Array(effectiveLen);
  for (let i = 0; i < effectiveLen; i++) {
    pts[i] = { x: ring[i][0], y: ring[i][1] };
  }
  return pts;
}

/**
 * Comprueba si el contorno `worldContour`, ampliado `expandPx` hacia fuera,
 * intersecta el polígono simple `polygon` (ambos en coordenadas del mundo).
 * Geométricamente equivale a `dist(worldContour, polygon) <= expandPx`.
 */
export function doesExpandedContourIntersectPolygon(
  worldContour: readonly Point2D[],
  polygon: readonly Point2D[],
  expandPx: number
): boolean {
  if (worldContour.length < 3 || polygon.length < 3) return false;
  const safeExpand = Math.max(0, expandPx);
  const expandSq = safeExpand * safeExpand;

  // Rechazo rápido por AABB ampliado
  const cBounds = getContourBounds(worldContour);
  const pBounds = getContourBounds(polygon);
  if (
    pBounds.minX + pBounds.width < cBounds.minX - safeExpand ||
    pBounds.minX > cBounds.minX + cBounds.width + safeExpand ||
    pBounds.minY + pBounds.height < cBounds.minY - safeExpand ||
    pBounds.minY > cBounds.minY + cBounds.height + safeExpand
  ) {
    return false;
  }

  // 1. ¿Algún vértice del contorno está dentro de `polygon`?
  for (let i = 0; i < worldContour.length; i++) {
    if (isPointInsideRoofContour(worldContour[i].x, worldContour[i].y, polygon)) {
      return true;
    }
  }

  // 2. ¿Algún vértice de `polygon` está dentro del contorno?
  for (let i = 0; i < polygon.length; i++) {
    if (isPointInsideRoofContour(polygon[i].x, polygon[i].y, worldContour)) {
      return true;
    }
  }

  // 3. ¿Alguna arista del contorno dista `<= expandPx` de alguna arista de `polygon` (incluye cruces)?
  for (let i = 0, ci = worldContour.length - 1; i < worldContour.length; ci = i++) {
    const ax = worldContour[ci].x;
    const ay = worldContour[ci].y;
    const bx = worldContour[i].x;
    const by = worldContour[i].y;
    for (let j = 0, pj = polygon.length - 1; j < polygon.length; pj = j++) {
      const distSq = segmentToSegmentDistanceSq(
        ax,
        ay,
        bx,
        by,
        polygon[pj].x,
        polygon[pj].y,
        polygon[j].x,
        polygon[j].y
      );
      if (distSq <= expandSq) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Comprueba si `worldContour`, ampliado `expandPx` hacia fuera, intersecta un `ExploredMultiPolygon`
 * (respetando huecos interiores: un punto dentro de un hueco NO cuenta como interior del multipolígono,
 * mientras que las aristas de los huecos sí forman parte de la frontera).
 */
export function doesExpandedContourIntersectMultiPolygon(
  worldContour: readonly Point2D[],
  multi: ExploredMultiPolygon,
  expandPx: number
): boolean {
  if (!multi || multi.length === 0 || worldContour.length < 3) return false;
  const safeExpand = Math.max(0, expandPx);
  const expandSq = safeExpand * safeExpand;
  const cBounds = getContourBounds(worldContour);

  for (const poly of multi) {
    if (!poly || !poly[0] || poly[0].length < 3) continue;
    const outer = ringTuplesToPoints(poly[0]);
    if (outer.length < 3) continue;

    // Rechazo rápido por AABB del anillo exterior
    const oBounds = getContourBounds(outer);
    if (
      oBounds.minX + oBounds.width < cBounds.minX - safeExpand ||
      oBounds.minX > cBounds.minX + cBounds.width + safeExpand ||
      oBounds.minY + oBounds.height < cBounds.minY - safeExpand ||
      oBounds.minY > cBounds.minY + cBounds.height + safeExpand
    ) {
      continue;
    }

    const holes: Point2D[][] = [];
    for (let h = 1; h < poly.length; h++) {
      const holePts = ringTuplesToPoints(poly[h]);
      if (holePts.length >= 3) holes.push(holePts);
    }

    // 1. ¿Algún vértice del contorno cae dentro del polígono (dentro de `outer` y fuera de todos los `holes`)?
    for (let i = 0; i < worldContour.length; i++) {
      const pt = worldContour[i];
      if (!isPointInsideRoofContour(pt.x, pt.y, outer)) continue;
      let inHole = false;
      for (let h = 0; h < holes.length; h++) {
        if (isPointInsideRoofContour(pt.x, pt.y, holes[h])) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return true;
    }

    // 2. Frontera completa = anillo exterior + todos los huecos
    const boundaryRings: Point2D[][] = [outer, ...holes];
    for (let r = 0; r < boundaryRings.length; r++) {
      const ring = boundaryRings[r];
      // ¿Algún vértice de la frontera cae dentro del contorno?
      for (let j = 0; j < ring.length; j++) {
        if (isPointInsideRoofContour(ring[j].x, ring[j].y, worldContour)) {
          return true;
        }
      }
      // ¿Alguna arista del contorno está a distancia `<= expandPx` de alguna arista de este anillo?
      for (let i = 0, ci = worldContour.length - 1; i < worldContour.length; ci = i++) {
        const ax = worldContour[ci].x;
        const ay = worldContour[ci].y;
        const bx = worldContour[i].x;
        const by = worldContour[i].y;
        for (let j = 0, pj = ring.length - 1; j < ring.length; pj = j++) {
          const distSq = segmentToSegmentDistanceSq(
            ax,
            ay,
            bx,
            by,
            ring[pj].x,
            ring[pj].y,
            ring[j].x,
            ring[j].y
          );
          if (distSq <= expandSq) {
            return true;
          }
        }
      }
    }
  }

  return false;
}

/**
 * Calcula si un tejado es visible desde fuera por los jugadores con niebla activa:
 * - `'visible'`: el polígono de visión de algún PJ (o una zona revelada manualmente) toca el contorno ampliado ~0,5 casillas hacia fuera.
 * - `'explored'`: ningún PJ lo ve ahora, pero `rememberExplored` está activo y el contorno ampliado toca `explored`.
 * - `'hidden'`: ningún PJ lo ve ni lo ha explorado → sigue tapado por la niebla.
 */
export function computeRoofFogVisibility(params: {
  mapEntity: Entity;
  roof: MapRoof;
  visibilities: readonly TokenVisibility[];
  gridSize: number;
  explored?: ExploredMultiPolygon;
  revealed?: ExploredMultiPolygon;
  rememberExplored?: boolean;
}): RoofFogVisibility {
  const { mapEntity, roof, visibilities, gridSize, explored, revealed, rememberExplored } = params;
  if (!roof.contour || roof.contour.length < 3) return 'hidden';

  const expandPx = ROOF_FOG_EXPAND_SQUARES * Math.max(1, gridSize);
  const worldContour = roof.contour.map((pt) => mapLocalPointToWorld(mapEntity, pt));

  for (let i = 0; i < visibilities.length; i++) {
    const poly = visibilities[i].totalPolygon || visibilities[i].polygon;
    if (poly && poly.length >= 3 && doesExpandedContourIntersectPolygon(worldContour, poly, expandPx)) {
      return 'visible';
    }
  }

  if (revealed && revealed.length > 0) {
    if (doesExpandedContourIntersectMultiPolygon(worldContour, revealed, expandPx)) {
      return 'visible';
    }
  }

  if (rememberExplored && explored && explored.length > 0) {
    if (doesExpandedContourIntersectMultiPolygon(worldContour, explored, expandPx)) {
      return 'explored';
    }
  }

  return 'hidden';
}

function getContourBounds(contour: readonly Point2D[]): {
  minX: number;
  minY: number;
  width: number;
  height: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of contour) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  return {
    minX: Number.isFinite(minX) ? minX : 0,
    minY: Number.isFinite(minY) ? minY : 0,
    width: Number.isFinite(maxX - minX) ? Math.max(1, maxX - minX) : 1,
    height: Number.isFinite(maxY - minY) ? Math.max(1, maxY - minY) : 1
  };
}

interface RoofSpriteRuntime {
  sprite: Sprite;
  loadedAssetId: string;
  appliedTextureAssetId: string;
  legacyImageHash: string;
  legacyTexture: Texture | null;
  boundsKey: string;
  boundsWidth: number;
  boundsHeight: number;
}

/**
 * Capa de Tejados ocultables en el tablero VTT:
 * - Se dibuja POR ENCIMA del mapa y POR DEBAJO de las fichas (`PlayfieldLayer`).
 * - En TV y jugadores remotos los tejados son siempre opacos y se ocultan por visión/entrada de PJ o botón manual.
 * - En la pantalla del máster respeta la preferencia LOCAL `masterRoofViewMode` (transparente 35 % por defecto / opaco / oculto).
 * - Cachea texturas por `imageAssetId` y deduplica cargas asíncronas para mantener 60 FPS incluso con muchos tejados.
 * - Si ningún mapa trae `mapData.roofs`, no hace nada.
 */
export class RoofsLayer extends Container {
  private isMaster: boolean;
  private masterRoofViewMode: MasterRoofViewMode = 'transparent';
  private lastIsPlayerPreview: boolean = false;
  private lastFogEnabled: boolean = false;
  private aboveFogLayer: Container | null = null;
  private mapContainers: Map<string, Container> = new Map();
  private aboveFogMapContainers: Map<string, Container> = new Map();
  private roofSprites: Map<string, RoofSpriteRuntime> = new Map();
  private lastVisibilitySignature: string = '';
  private cachedRoofHidden: Map<string, boolean> = new Map();
  private cachedRoofFogVisibility: Map<string, RoofFogVisibility> = new Map();
  /** Caché local de texturas ya resueltas por `imageAssetId` (evita recargar en cada frame). */
  private textureByAssetId: Map<string, Texture> = new Map();
  /** Promesas en vuelo deduplicadas por `imageAssetId` (evita lanzar decenas de cargas en paralelo). */
  private pendingAssetLoads: Map<string, Promise<Texture | null>> = new Map();
  /** Assets que fallaron o no existen, para no reintentar en cada frame. */
  private failedAssetIds: Set<string> = new Set();
  private unsubscribeTextureInvalidation: (() => void) | null = null;

  constructor(isMaster: boolean) {
    super();
    this.isMaster = isMaster;
    this.sortableChildren = true;
    this.unsubscribeTextureInvalidation = onTextureInvalidated((assetId) => {
      this.textureByAssetId.delete(assetId);
      this.pendingAssetLoads.delete(assetId);
      this.failedAssetIds.delete(assetId);
      for (const rt of this.roofSprites.values()) {
        if (rt.loadedAssetId === assetId) {
          rt.loadedAssetId = '';
          rt.appliedTextureAssetId = '';
        }
      }
    });
  }

  /**
   * Conecta el contenedor situado POR ENCIMA de `FogLayer` donde se dibujan los tejados
   * visibles o explorados en la pantalla de TV/jugadores cuando la niebla está activa.
   */
  public setAboveFogLayer(layer: Container | null): void {
    this.aboveFogLayer = layer;
  }

  public getAboveFogLayer(): Container | null {
    return this.aboveFogLayer;
  }

  public getMasterRoofViewMode(): MasterRoofViewMode {
    return this.masterRoofViewMode;
  }

  public setMasterRoofViewMode(mode: MasterRoofViewMode): void {
    if (this.masterRoofViewMode === mode) return;
    this.masterRoofViewMode = mode;
    if (!this.isMaster) return;
    for (const [key, rt] of this.roofSprites.entries()) {
      const hiddenForPlayers = this.cachedRoofHidden.get(key) ?? false;
      const fogVisibility = this.cachedRoofFogVisibility.get(key) ?? 'hidden';
      const display = resolveRoofRenderState({
        isMaster: this.isMaster,
        isPlayerPreview: this.lastIsPlayerPreview,
        hiddenForPlayers,
        masterRoofViewMode: this.masterRoofViewMode,
        fogEnabled: this.lastFogEnabled,
        fogVisibility
      });
      rt.sprite.visible = display.visible;
      rt.sprite.alpha = display.alpha;
      rt.sprite.tint = display.tint;
    }
  }

  private requestRoofTexture(assetId: string): Promise<Texture | null> {
    const localHit = this.textureByAssetId.get(assetId);
    if (localHit && !localHit.destroyed) {
      return Promise.resolve(localHit);
    }
    const globalHit = getCachedTexture(assetId);
    if (globalHit && !globalHit.destroyed) {
      this.textureByAssetId.set(assetId, globalHit);
      return Promise.resolve(globalHit);
    }
    const inFlight = this.pendingAssetLoads.get(assetId);
    if (inFlight) return inFlight;

    const promise = getTextureForAsset(assetId)
      .then((tex) => {
        this.pendingAssetLoads.delete(assetId);
        if (tex && !tex.destroyed) {
          this.textureByAssetId.set(assetId, tex);
          this.failedAssetIds.delete(assetId);
          return tex;
        }
        this.failedAssetIds.add(assetId);
        return null;
      })
      .catch(() => {
        this.pendingAssetLoads.delete(assetId);
        this.failedAssetIds.add(assetId);
        return null;
      });
    this.pendingAssetLoads.set(assetId, promise);
    return promise;
  }

  /**
   * Firma ligera basada únicamente en:
   * - posiciones y visión de fichas de PJ,
   * - estado (abierta/cerrada) y geometría de puertas,
   * - paredes y mapas con tejados (y sus flags `manualHidden`).
   * Así no se recalcula al mover PNJs, efectos, dibujos u otros elementos.
   */
  private buildVisibilitySignature(
    entities: readonly Entity[],
    mapsWithRoofs: readonly Entity[],
    gridSize: number,
    fogEnabled: boolean,
    rememberExplored: boolean,
    explored: ExploredMultiPolygon,
    revealed: ExploredMultiPolygon,
    applyPlayerFog: boolean
  ): string {
    const parts: string[] = [
      String(gridSize),
      applyPlayerFog ? `fog:${fogEnabled ? 1 : 0}:${rememberExplored ? 1 : 0}` : 'fog:0'
    ];
    if (applyPlayerFog) {
      parts.push(`exp:${rememberExplored ? exploredSignature(explored) : ''}`);
      parts.push(`rev:${exploredSignature(revealed)}`);
    }
    for (const e of entities) {
      if (isPlayerTokenForRoof(e)) {
        const v = e.vision;
        parts.push(
          `p:${e.id}:${Math.round(e.x)}:${Math.round(e.y)}:${v?.active ? 1 : 0}:${v?.brightRangeInSquares ?? v?.rangeInSquares ?? 4}:${v?.dimRangeInSquares ?? 2}:${v?.shape ?? 'c'}:${Math.round((e.rotation || 0) * 100)}:${e.visibleToPlayers !== false ? 1 : 0}`
        );
      } else if (e.type === 'door') {
        const open = doorAnimationManager.isFullyOpen(e.id, Boolean(e.door?.isOpen)) ? 1 : 0;
        parts.push(
          `d:${e.id}:${open}:${Math.round(e.door?.p1.x || 0)}:${Math.round(e.door?.p1.y || 0)}:${Math.round(e.door?.p2.x || 0)}:${Math.round(e.door?.p2.y || 0)}`
        );
      } else if (e.type === 'wall') {
        parts.push(`w:${e.id}:${Math.round(e.x)}:${Math.round(e.y)}:${e.points?.length || 0}`);
      }
    }
    for (const m of mapsWithRoofs) {
      const roofSig = (m.mapData?.roofs || [])
        .map((r) => `${r.id}:${r.manualHidden ? 1 : 0}`)
        .join(',');
      parts.push(`m:${m.id}:${Math.round(m.x)}:${Math.round(m.y)}:${m.scaleX}:${m.rotation}:${roofSig}`);
    }
    return parts.join('|');
  }

  public syncEntities(
    entities: Entity[],
    visibilities?: readonly TokenVisibility[],
    gridSize = 70,
    isPlayerPreview = false,
    masterRoofViewMode?: MasterRoofViewMode,
    fogOptions?: RoofsFogSyncOptions
  ): void {
    this.lastIsPlayerPreview = isPlayerPreview;
    const fogEnabled = Boolean(fogOptions?.fogEnabled);
    const rememberExplored = Boolean(fogOptions?.rememberExplored);
    const explored = fogOptions?.explored ?? [];
    const revealed = fogOptions?.revealed ?? [];
    this.lastFogEnabled = fogEnabled;

    if (masterRoofViewMode && this.isMaster) {
      this.masterRoofViewMode = masterRoofViewMode;
    }

    const mapsWithRoofs = entities.filter(
      (e) =>
        e.type === 'map' &&
        (this.isMaster || e.visibleToPlayers) &&
        Array.isArray(e.mapData?.roofs) &&
        e.mapData!.roofs!.length > 0
    );

    if (mapsWithRoofs.length === 0 && this.mapContainers.size === 0 && this.aboveFogMapContainers.size === 0) {
      return;
    }

    const applyPlayerFog = fogEnabled && (!this.isMaster || isPlayerPreview);
    const visSignature = this.buildVisibilitySignature(
      entities,
      mapsWithRoofs,
      gridSize,
      fogEnabled,
      rememberExplored,
      explored,
      revealed,
      applyPlayerFog
    );
    const shouldRecomputeVisibility = visSignature !== this.lastVisibilitySignature;
    let resolvedVisibilities: readonly TokenVisibility[] | undefined = visibilities;
    if (shouldRecomputeVisibility) {
      this.lastVisibilitySignature = visSignature;
      this.cachedRoofHidden.clear();
      this.cachedRoofFogVisibility.clear();
      if (!resolvedVisibilities) {
        resolvedVisibilities = visionManager.getTokensVisibility(entities, gridSize);
      }
    }

    const activeMapIds = new Set<string>();
    const activeRoofKeys = new Set<string>();

    for (const mapEntity of mapsWithRoofs) {
      activeMapIds.add(mapEntity.id);
      let mapCont = this.mapContainers.get(mapEntity.id);
      if (!mapCont) {
        mapCont = new Container();
        mapCont.label = `MapRoofs_${mapEntity.id}`;
        this.mapContainers.set(mapEntity.id, mapCont);
        this.addChild(mapCont);
      }

      mapCont.x = mapEntity.x;
      mapCont.y = mapEntity.y;
      mapCont.rotation = mapEntity.rotation || 0;
      mapCont.scale.set(mapEntity.scaleX || 1, mapEntity.scaleY || 1);
      mapCont.zIndex = mapEntity.zIndex ?? 0;

      let aboveFogMapCont: Container | null = null;
      if (this.aboveFogLayer) {
        aboveFogMapCont = this.aboveFogMapContainers.get(mapEntity.id) ?? null;
        if (!aboveFogMapCont) {
          aboveFogMapCont = new Container();
          aboveFogMapCont.label = `MapRoofsAboveFog_${mapEntity.id}`;
          this.aboveFogMapContainers.set(mapEntity.id, aboveFogMapCont);
          this.aboveFogLayer.addChild(aboveFogMapCont);
        }
        aboveFogMapCont.x = mapEntity.x;
        aboveFogMapCont.y = mapEntity.y;
        aboveFogMapCont.rotation = mapEntity.rotation || 0;
        aboveFogMapCont.scale.set(mapEntity.scaleX || 1, mapEntity.scaleY || 1);
        aboveFogMapCont.zIndex = mapEntity.zIndex ?? 0;
      }

      const roofs = mapEntity.mapData!.roofs!;
      for (let i = 0; i < roofs.length; i++) {
        const roof = roofs[i];
        const key = `${mapEntity.id}::${roof.id}`;
        activeRoofKeys.add(key);

        let rt = this.roofSprites.get(key);
        if (!rt) {
          const sprite = new Sprite(Texture.EMPTY);
          sprite.label = key;
          mapCont.addChild(sprite);
          rt = {
            sprite,
            loadedAssetId: '',
            appliedTextureAssetId: '',
            legacyImageHash: '',
            legacyTexture: null,
            boundsKey: '',
            boundsWidth: 1,
            boundsHeight: 1
          };
          this.roofSprites.set(key, rt);
        }

        const bounds = getContourBounds(roof.contour);
        const boundsKey = `${bounds.minX}:${bounds.minY}:${bounds.width}:${bounds.height}`;
        if (rt.boundsKey !== boundsKey) {
          rt.boundsKey = boundsKey;
          rt.boundsWidth = bounds.width;
          rt.boundsHeight = bounds.height;
          rt.sprite.x = bounds.minX;
          rt.sprite.y = bounds.minY;
          rt.sprite.width = bounds.width;
          rt.sprite.height = bounds.height;
        }

        let hidden = this.cachedRoofHidden.get(key);
        if (hidden === undefined) {
          hidden = isRoofHiddenForEntities(
            mapEntity,
            roof,
            entities,
            resolvedVisibilities,
            gridSize
          );
          this.cachedRoofHidden.set(key, hidden);
        }

        let fogVisibility: RoofFogVisibility = 'hidden';
        if (applyPlayerFog) {
          const cachedFogVis = this.cachedRoofFogVisibility.get(key);
          if (cachedFogVis !== undefined) {
            fogVisibility = cachedFogVis;
          } else {
            const visList =
              resolvedVisibilities ?? visionManager.getTokensVisibility(entities, gridSize);
            fogVisibility = computeRoofFogVisibility({
              mapEntity,
              roof,
              visibilities: visList,
              gridSize,
              explored,
              revealed,
              rememberExplored
            });
            this.cachedRoofFogVisibility.set(key, fogVisibility);
          }
        }

        const display = resolveRoofRenderState({
          isMaster: this.isMaster,
          isPlayerPreview: this.lastIsPlayerPreview,
          hiddenForPlayers: hidden,
          masterRoofViewMode: this.masterRoofViewMode,
          fogEnabled,
          fogVisibility
        });

        // Colocar el sprite en la capa sobre niebla cuando corresponda (TV/jugadores con niebla activa)
        const targetParent = display.aboveFog && aboveFogMapCont ? aboveFogMapCont : mapCont;
        if (rt.sprite.parent !== targetParent) {
          targetParent.addChild(rt.sprite);
        }

        rt.sprite.visible = display.visible;
        rt.sprite.alpha = display.alpha;
        rt.sprite.tint = display.tint;

        // Carga preferente desde asset con caché local por imageAssetId (nunca recarga en cada frame)
        if (roof.imageAssetId) {
          const targetAssetId = roof.imageAssetId;
          const cachedTex =
            this.textureByAssetId.get(targetAssetId) || getCachedTexture(targetAssetId);
          if (cachedTex && !cachedTex.destroyed) {
            this.textureByAssetId.set(targetAssetId, cachedTex);
            if (rt.appliedTextureAssetId !== targetAssetId || rt.sprite.texture !== cachedTex) {
              rt.loadedAssetId = targetAssetId;
              rt.appliedTextureAssetId = targetAssetId;
              rt.sprite.texture = cachedTex;
              rt.sprite.width = rt.boundsWidth;
              rt.sprite.height = rt.boundsHeight;
            }
          } else if (
            rt.loadedAssetId !== targetAssetId &&
            !this.failedAssetIds.has(targetAssetId)
          ) {
            rt.loadedAssetId = targetAssetId;
            const targetRt = rt;
            this.requestRoofTexture(targetAssetId).then((tex) => {
              if (!tex || targetRt.sprite.destroyed || targetRt.loadedAssetId !== targetAssetId) {
                return;
              }
              targetRt.appliedTextureAssetId = targetAssetId;
              targetRt.sprite.texture = tex;
              targetRt.sprite.width = targetRt.boundsWidth;
              targetRt.sprite.height = targetRt.boundsHeight;
            });
          }
        } else if (roof.image && typeof Image !== 'undefined') {
          // Respaldo únicamente para tejados legados aún no migrados
          const imgSig = `${roof.image.length}:${roof.image.slice(0, 32)}`;
          if (rt.legacyImageHash !== imgSig) {
            rt.legacyImageHash = imgSig;
            const src = roof.image.startsWith('data:')
              ? roof.image
              : `data:image/png;base64,${roof.image}`;
            const img = new Image();
            const targetRt = rt;
            img.onload = () => {
              if (targetRt.sprite.destroyed || targetRt.legacyImageHash !== imgSig) return;
              try {
                const prevTex = targetRt.legacyTexture;
                const nextTex = Texture.from(img);
                targetRt.legacyTexture = nextTex;
                targetRt.sprite.texture = nextTex;
                targetRt.sprite.width = targetRt.boundsWidth;
                targetRt.sprite.height = targetRt.boundsHeight;
                if (prevTex && prevTex !== Texture.EMPTY) {
                  prevTex.destroy(true);
                }
              } catch {
                // ignore
              }
            };
            img.src = src;
          }
        }
      }
    }

    // Limpiar sprites de tejados eliminados
    for (const [key, rt] of this.roofSprites.entries()) {
      if (!activeRoofKeys.has(key)) {
        try {
          if (rt.legacyTexture && rt.legacyTexture !== Texture.EMPTY) {
            rt.legacyTexture.destroy(true);
          }
          rt.sprite.parent?.removeChild(rt.sprite);
          rt.sprite.destroy();
        } catch {
          // ignore
        }
        this.roofSprites.delete(key);
      }
    }

    // Limpiar contenedores de mapas eliminados
    for (const [mapId, cont] of this.mapContainers.entries()) {
      if (!activeMapIds.has(mapId)) {
        this.removeChild(cont);
        cont.destroy({ children: true });
        this.mapContainers.delete(mapId);
      }
    }
    for (const [mapId, cont] of this.aboveFogMapContainers.entries()) {
      if (!activeMapIds.has(mapId)) {
        cont.parent?.removeChild(cont);
        cont.destroy({ children: true });
        this.aboveFogMapContainers.delete(mapId);
      }
    }
  }

  public dispose(): void {
    if (this.unsubscribeTextureInvalidation) {
      this.unsubscribeTextureInvalidation();
      this.unsubscribeTextureInvalidation = null;
    }
    this.textureByAssetId.clear();
    this.pendingAssetLoads.clear();
    this.failedAssetIds.clear();
    for (const rt of this.roofSprites.values()) {
      try {
        if (rt.legacyTexture && rt.legacyTexture !== Texture.EMPTY) {
          rt.legacyTexture.destroy(true);
        }
      } catch {
        // ignore
      }
    }
    this.roofSprites.clear();
    for (const cont of this.mapContainers.values()) {
      try {
        cont.destroy({ children: true });
      } catch {
        // ignore
      }
    }
    this.mapContainers.clear();
    for (const cont of this.aboveFogMapContainers.values()) {
      try {
        cont.parent?.removeChild(cont);
        cont.destroy({ children: true });
      } catch {
        // ignore
      }
    }
    this.aboveFogMapContainers.clear();
  }
}
