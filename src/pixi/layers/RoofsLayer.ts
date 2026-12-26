import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { Entity, MapRoof, Point2D, RoofPlayerVisibilityMode } from '../../types/entity';
import type { ExploredMultiPolygon, PlayerRoofsMode } from '../../types/game';
import {
  clipPolygonToCone,
  computeVisibilityPolygon,
  getApothemRadius,
  unionVisibilityPolygons,
  type TokenVisibility
} from '../../modules/vision/visibilityPolygon';
import { visionManager } from '../../modules/vision/visionManager';
import {
  exploredSignature,
  REALTIME_MASK_SIMPLIFY_TOLERANCE,
  simplifyMulti,
  visionToMulti
} from '../../modules/vision/fogMemory';
import { ringArea, safeClip } from '../../modules/vision/safeClip';
import { getAllWallSegments, type WallSegment } from '../../modules/walls/wallManager';
import { doorAnimationManager } from '../../modules/doors/doorAnimationManager';
import {
  getCachedTexture,
  getTextureForAsset,
  onTextureInvalidated
} from '../utils/textureCache';
import {
  getConeTintGradientTexture,
  getDimRadialGradientTexture,
  getTintRadialGradientTexture
} from '../utils/gradientTextures';
import { DarknessInvertFilter } from '../filters/DarknessInvertFilter';
import { performanceMonitor } from '../../modules/performance/performanceMonitor';
import type { MasterRoofViewMode } from '../../stores/useUIStore';

export type { MasterRoofViewMode };

/** Opacidad por defecto de los tejados en la pantalla del máster para ver el interior. */
export const MASTER_ROOF_TRANSPARENT_ALPHA = 0.35;

/** Margen hacia fuera (en casillas) con el que se amplía el contorno de un tejado al comprobar si un PJ lo ve con niebla. */
export const ROOF_FOG_EXPAND_SQUARES = 0.5;

/**
 * Área mínima (en casillas cuadradas) de un fragmento del agujero de visión interior
 * para restarlo de la máscara visible del tejado. Ignora fragmentos diminutos en el borde
 * provocados por pequeñas diferencias entre el contorno del tejado y las paredes.
 */
export const ROOF_INTERIOR_HOLE_MIN_SQUARES = 0.25;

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
  /** Modo global de tejados para jugadores ('auto' | 'hide_all' | 'show_all'). */
  playerRoofsMode?: PlayerRoofsMode;
}

/**
 * Normaliza el modo individual de un tejado (migrando `'revealed'` y `manualHidden` a `'revealed_fog'`).
 */
export function normalizeRoofPlayerVisibility(
  roof: Pick<MapRoof, 'playerVisibility' | 'manualHidden'>
): 'global' | 'revealed_always' | 'revealed_fog' | 'always_covered' {
  const indiv: RoofPlayerVisibilityMode | undefined = roof.playerVisibility;
  if (indiv === 'revealed_always') return 'revealed_always';
  if (indiv === 'revealed_fog' || indiv === 'revealed') return 'revealed_fog';
  if (indiv === 'always_covered') return 'always_covered';
  if (indiv === 'global') return 'global';
  return roof.manualHidden ? 'revealed_fog' : 'global';
}

/**
 * Resuelve el modo efectivo de un tejado combinando el ajuste individual (prevalece) y el global:
 * - `'revealed_always'`: tejado quitado y además se despeja la niebla dentro de su contorno.
 * - `'revealed_fog'`: tejado quitado definitivamente, el interior sigue la niebla normal.
 * - `'always_covered'`: nunca se oculta aunque un PJ entre o mire dentro.
 * - `'auto'`: se oculta automáticamente al entrar o ver el interior.
 */
export function resolveEffectiveRoofPlayerMode(
  roof: MapRoof,
  globalMode: PlayerRoofsMode = 'auto'
): 'auto' | 'revealed_always' | 'revealed_fog' | 'always_covered' {
  const indiv = normalizeRoofPlayerVisibility(roof);
  if (indiv === 'revealed_always') return 'revealed_always';
  if (indiv === 'revealed_fog') return 'revealed_fog';
  if (indiv === 'always_covered') return 'always_covered';
  if (globalMode === 'hide_all') return 'revealed_fog';
  if (globalMode === 'show_all') return 'always_covered';
  return 'auto';
}

/**
 * Recopila en coordenadas del mundo los contornos de todos los tejados con modo efectivo
 * `'revealed_always'` ("Quitado – interior siempre visible") para despejar la niebla dentro de ellos.
 */
export function collectAlwaysVisibleRoofRevealedPolygons(
  entities: readonly Entity[],
  playerRoofsMode: PlayerRoofsMode = 'auto'
): ExploredMultiPolygon {
  const polys: ExploredMultiPolygon = [];
  for (let i = 0; i < entities.length; i++) {
    const ent = entities[i];
    if (ent.type !== 'map' || ent.visibleToPlayers === false) continue;
    const roofs = ent.mapData?.roofs;
    if (!Array.isArray(roofs) || roofs.length === 0) continue;
    for (let j = 0; j < roofs.length; j++) {
      const roof = roofs[j];
      if (!roof.contour || roof.contour.length < 3) continue;
      if (resolveEffectiveRoofPlayerMode(roof, playerRoofsMode) !== 'revealed_always') continue;
      const worldPts = roof.contour.map((pt) => mapLocalPointToWorld(ent, pt));
      const ring: [number, number][] = worldPts.map((p) => [p.x, p.y]);
      ring.push([worldPts[0].x, worldPts[0].y]);
      polys.push([ring]);
    }
  }
  return polys;
}

/**
 * Combina `fog.revealed` con los contornos de tejados en modo `'revealed_always'`
 * (sin mutar `game.fog.revealed` ni perder el estado previo para "Deshacer revelado").
 */
export function mergeRevealedWithAlwaysVisibleRoofs(
  baseRevealed: ExploredMultiPolygon,
  entities: readonly Entity[],
  playerRoofsMode: PlayerRoofsMode = 'auto'
): ExploredMultiPolygon {
  const roofRevealed = collectAlwaysVisibleRoofRevealedPolygons(entities, playerRoofsMode);
  if (roofRevealed.length === 0) return baseRevealed;
  if (!baseRevealed || baseRevealed.length === 0) {
    return roofRevealed.length === 1
      ? roofRevealed
      : simplifyMulti(safeClip.union(roofRevealed), REALTIME_MASK_SIMPLIFY_TOLERANCE);
  }
  return simplifyMulti(safeClip.union(baseRevealed, roofRevealed), REALTIME_MASK_SIMPLIFY_TOLERANCE);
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
 * Comprueba si una entidad es una ficha de jugador (PJ) activa a efectos de tejados,
 * compatible con `'jugador'` y el legado `'pj'`.
 * Un PJ oculto a los jugadores (`visibleToPlayers === false`) o con la visión apagada
 * (`vision?.active === false`) NO cuenta para abrir tejados automáticamente ni para
 * recortar la máscara de visión del tejado (evita spoilers en TV y remotos).
 */
export function isPlayerTokenForRoof(entity: Entity): boolean {
  if (entity.type !== 'token') return false;
  const side = (entity as { side?: string }).side;
  if (side !== 'jugador' && side !== 'pj') return false;
  if (entity.visibleToPlayers === false) return false;
  if (entity.vision?.active === false) return false;
  return true;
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

function polygonNetAreaPx2(poly: readonly [number, number][][]): number {
  if (!poly || !poly[0] || poly[0].length < 4) return 0;
  let area = ringArea(poly[0]);
  for (let h = 1; h < poly.length; h++) {
    if (poly[h] && poly[h].length >= 4) {
      area -= ringArea(poly[h]);
    }
  }
  return Math.max(0, area);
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
 * Determina si un tejado debe estar oculto POR COMPLETO (igual en la pantalla del máster, la TV y los remotos):
 * - Oculto si el máster lo ocultó a mano (`manualHidden` / `revealed_fog` / `revealed_always`) o lo manda el modo global `hide_all`, o
 * - Oculto automáticamente si hay alguna ficha de PJ físicamente dentro de su contorno.
 * Ver parte del interior desde fuera (por puerta abierta o ventana) ya NO oculta el tejado entero:
 * recorta un agujero en la máscara del tejado (`computeRoofVisionMaskData`).
 */
export function isRoofHiddenForEntities(
  mapEntity: Entity,
  roof: MapRoof,
  allEntities: readonly Entity[],
  _visibilities?: readonly TokenVisibility[],
  _gridSize = 70,
  playerRoofsMode: PlayerRoofsMode = 'auto'
): boolean {
  const effective = resolveEffectiveRoofPlayerMode(roof, playerRoofsMode);
  if (effective === 'revealed_always' || effective === 'revealed_fog') return true;
  if (effective === 'always_covered') return false;
  return hasPlayerTokenInsideRoof(mapEntity, roof, allEntities);
}

/**
 * Recopila en coordenadas del mundo los polígonos de todos los tejados ABIERTOS/ocultos
 * (interior revelado: por PJ dentro, ocultado manualmente o modo global `hide_all`).
 * Los tejados CERRADOS/visibles NO se incluyen (el clima sigue viéndose sobre el tejado).
 * Respeta mapas ocultos (en vista de jugadores) y la posición/escala/rotación de cada mapa.
 */
export function collectOpenRoofWorldPolygons(
  entities: readonly Entity[],
  playerRoofsMode: PlayerRoofsMode = 'auto',
  isPlayerView = false
): Point2D[][] {
  const result: Point2D[][] = [];
  for (let i = 0; i < entities.length; i++) {
    const ent = entities[i];
    if (ent.type !== 'map') continue;
    if (isPlayerView && ent.visibleToPlayers === false) continue;
    const roofs = ent.mapData?.roofs;
    if (!Array.isArray(roofs) || roofs.length === 0) continue;
    for (let j = 0; j < roofs.length; j++) {
      const roof = roofs[j];
      if (!roof.contour || roof.contour.length < 3) continue;
      if (!isRoofHiddenForEntities(ent, roof, entities, undefined, 70, playerRoofsMode)) {
        continue;
      }
      result.push(roof.contour.map((pt) => mapLocalPointToWorld(ent, pt)));
    }
  }
  return result;
}

/**
 * Firma compacta y determinista de los polígonos de tejados abiertos para cachear máscaras.
 */
export function openRoofPolygonsSignature(polygons?: readonly Point2D[][]): string {
  if (!polygons || polygons.length === 0) return '';
  const parts: string[] = [];
  for (let i = 0; i < polygons.length; i++) {
    const poly = polygons[i];
    if (!poly || poly.length < 3) continue;
    const pts: string[] = [];
    for (let j = 0; j < poly.length; j++) {
      pts.push(`${Math.round(poly[j].x)},${Math.round(poly[j].y)}`);
    }
    parts.push(pts.join(';'));
  }
  return parts.join('|');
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

const ROOF_FOG_COLOR = 0x020617;

export interface RoofVisionSource {
  center: Point2D;
  brightRangePx: number;
  totalRangePx: number;
  shape?: 'circle' | 'cone';
  coneAngle?: number;
  directionOffset?: number;
  rotation?: number;
}

export interface RoofFogMaskData {
  /** Parte del tejado actualmente visible por algún PJ (o revelada a mano), ya con el agujero interior restado, en coords del mundo. */
  visibleMask: ExploredMultiPolygon;
  /** Parte del tejado vista anteriormente y NO visible ahora (si rememberExplored = true), en coords del mundo. */
  exploredOnlyMask: ExploredMultiPolygon;
  /** Memoria acumulada total del tejado (para guardar en caché por tejado). */
  exploredTotal: ExploredMultiPolygon;
  /** Fuentes de visión que alcanzan este tejado (para el degradado suave de penumbra). */
  visionSources: RoofVisionSource[];
  /** Agujero restado del tejado por visión real de los PJ a través de puertas abiertas o ventanas. */
  interiorHole?: ExploredMultiPolygon;
}

function isPointOnOrInsideContour(
  pt: Point2D,
  worldContour: readonly Point2D[],
  toleranceSq: number
): boolean {
  if (isPointInsideRoofContour(pt.x, pt.y, worldContour)) return true;
  for (let i = 0, j = worldContour.length - 1; i < worldContour.length; j = i++) {
    const dSq = distancePointToSegmentSq(
      pt.x,
      pt.y,
      worldContour[j].x,
      worldContour[j].y,
      worldContour[i].x,
      worldContour[i].y
    );
    if (dSq <= toleranceSq) return true;
  }
  return false;
}

/**
 * Comprueba si un segmento de pared (o puerta cerrada) pertenece al edificio de este tejado
 * (coincide con su contorno o queda en su interior dentro de una tolerancia).
 * Las paredes exteriores ajenas al edificio NO pasan este filtro y siguen bloqueando la vista del tejado.
 */
export function doesWallSegmentBelongToRoof(
  segment: Pick<WallSegment, 'p1' | 'p2'>,
  worldContour: readonly Point2D[],
  tolerancePx: number
): boolean {
  if (worldContour.length < 3) return false;
  const tolSq = tolerancePx * tolerancePx;
  if (!isPointOnOrInsideContour(segment.p1, worldContour, tolSq)) return false;
  if (!isPointOnOrInsideContour(segment.p2, worldContour, tolSq)) return false;
  const mid: Point2D = {
    x: (segment.p1.x + segment.p2.x) * 0.5,
    y: (segment.p1.y + segment.p2.y) * 0.5
  };
  return isPointOnOrInsideContour(mid, worldContour, tolSq);
}

function distancePointToAABBSq(
  px: number,
  py: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): number {
  const dx = px < minX ? minX - px : px > maxX ? px - maxX : 0;
  const dy = py < minY ? minY - py : py > maxY ? py - maxY : 0;
  return dx * dx + dy * dy;
}

function contourToMultiPolygon(worldContour: readonly Point2D[]): ExploredMultiPolygon {
  if (worldContour.length < 3) return [];
  const ring: [number, number][] = worldContour.map((p) => [p.x, p.y]);
  ring.push([worldContour[0].x, worldContour[0].y]);
  return [[ring]];
}

/**
 * Calcula para un tejado concreto las regiones visibles y exploradas (en coordenadas del mundo):
 * - Trata como transparentes las paredes de ESE edificio (coincidentes con su contorno o interiores),
 *   manteniendo intactas todas las demás paredes del mapa y el alcance de visión de cada PJ (brillante + penumbra).
 * - Recorta la unión de esas visiones contra el contorno del tejado para dibujar SOLO la parte que el PJ ve.
 * - Acumula las partes ya vistas cuando `rememberExplored` está activo.
 */
export function computeRoofVisionMaskData(params: {
  mapEntity: Entity;
  roof: MapRoof;
  entities: readonly Entity[];
  gridSize: number;
  allVisionSegments?: readonly WallSegment[];
  realVisibilities?: readonly TokenVisibility[];
  revealed?: ExploredMultiPolygon;
  prevExplored?: ExploredMultiPolygon;
  globalExplored?: ExploredMultiPolygon;
  rememberExplored?: boolean;
}): RoofFogMaskData {
  const {
    mapEntity,
    roof,
    entities,
    gridSize,
    revealed = [],
    prevExplored = [],
    globalExplored = [],
    rememberExplored = false
  } = params;

  if (!roof.contour || roof.contour.length < 3) {
    return {
      visibleMask: [],
      exploredOnlyMask: [],
      exploredTotal: [],
      visionSources: [],
      interiorHole: []
    };
  }

  const worldContour = roof.contour.map((pt) => mapLocalPointToWorld(mapEntity, pt));
  const roofMulti = contourToMultiPolygon(worldContour);
  const roofBounds = getContourBounds(worldContour);
  const roofMaxX = roofBounds.minX + roofBounds.width;
  const roofMaxY = roofBounds.minY + roofBounds.height;

  const wallTolerancePx = Math.max(10, Math.min(24, gridSize * 0.2));
  const allSegments =
    params.allVisionSegments ?? getAllWallSegments(entities as Entity[], undefined, { purpose: 'vision' });

  // Filtrar las paredes propias de ESTE edificio (las demás paredes del mapa siguen bloqueando la vista)
  const segmentsWithoutThisRoof: WallSegment[] = [];
  for (let i = 0; i < allSegments.length; i++) {
    const seg = allSegments[i];
    // Rechazo rápido AABB antes de la comprobación exacta
    const segMinX = Math.min(seg.p1.x, seg.p2.x);
    const segMaxX = Math.max(seg.p1.x, seg.p2.x);
    const segMinY = Math.min(seg.p1.y, seg.p2.y);
    const segMaxY = Math.max(seg.p1.y, seg.p2.y);
    const nearRoofAABB =
      segMaxX >= roofBounds.minX - wallTolerancePx &&
      segMinX <= roofMaxX + wallTolerancePx &&
      segMaxY >= roofBounds.minY - wallTolerancePx &&
      segMinY <= roofMaxY + wallTolerancePx;
    if (nearRoofAABB && doesWallSegmentBelongToRoof(seg, worldContour, wallTolerancePx)) {
      continue;
    }
    segmentsWithoutThisRoof.push(seg);
  }

  const pjVisionPolys: Point2D[][] = [];
  const visionSources: RoofVisionSource[] = [];

  for (let i = 0; i < entities.length; i++) {
    const token = entities[i];
    if (!isPlayerTokenForRoof(token)) continue;
    if (!token.vision?.active || token.visibleToPlayers === false) continue;

    const brightSquares = token.vision.brightRangeInSquares ?? token.vision.rangeInSquares ?? 4;
    const dimSquares =
      token.vision.dimRangeInSquares ?? (token.vision.rangeInSquares !== undefined ? 0 : 2);
    const brightRangePx = brightSquares === 0 ? 0 : brightSquares * gridSize;
    const totalRangePx =
      brightSquares === 0
        ? 0
        : dimSquares > 0
          ? (brightSquares + dimSquares) * gridSize
          : brightRangePx;
    const center: Point2D = { x: token.x, y: token.y };

    // Rechazo rápido por distancia si el alcance es finito y no llega al AABB del tejado
    if (totalRangePx > 0) {
      const distSq = distancePointToAABBSq(
        center.x,
        center.y,
        roofBounds.minX,
        roofBounds.minY,
        roofMaxX,
        roofMaxY
      );
      if (distSq > totalRangePx * totalRangePx) {
        continue;
      }
    }

    const shape = token.vision.shape ?? 'circle';
    const coneAngle = token.vision.coneAngle ?? 60;
    const directionOffset = token.vision.directionOffset ?? 0;
    const rotation = token.rotation ?? 0;

    let totalPoly = computeVisibilityPolygon(center, totalRangePx, segmentsWithoutThisRoof);
    if (shape === 'cone') {
      totalPoly = clipPolygonToCone(
        totalPoly,
        center,
        totalRangePx,
        rotation,
        coneAngle,
        directionOffset
      );
      const tokenSizePx = Math.max(0.2, Math.abs(token.scaleX || 1)) * gridSize;
      const selfRadiusPx = tokenSizePx / 2 + 0.25 * gridSize;
      const selfPoly = computeVisibilityPolygon(center, selfRadiusPx, segmentsWithoutThisRoof);
      totalPoly = unionVisibilityPolygons(totalPoly, selfPoly);
    }

    if (totalPoly.length >= 3) {
      pjVisionPolys.push(totalPoly);
      visionSources.push({
        center,
        brightRangePx,
        totalRangePx,
        shape,
        coneAngle,
        directionOffset,
        rotation
      });
    }
  }

  // Unión de las visiones de todos los PJ + zonas reveladas a mano
  let combinedVisible: ExploredMultiPolygon = [];
  if (pjVisionPolys.length > 0) {
    const multiPolys = visionToMulti(pjVisionPolys, REALTIME_MASK_SIMPLIFY_TOLERANCE);
    if (multiPolys.length > 0) {
      combinedVisible = simplifyMulti(safeClip.union(multiPolys), REALTIME_MASK_SIMPLIFY_TOLERANCE);
    }
  }
  if (revealed.length > 0) {
    combinedVisible =
      combinedVisible.length > 0
        ? simplifyMulti(safeClip.union(combinedVisible, revealed), REALTIME_MASK_SIMPLIFY_TOLERANCE)
        : revealed;
  }

  // Recortar estrictamente al contorno de este tejado
  let visibleMask: ExploredMultiPolygon = [];
  if (combinedVisible.length > 0) {
    visibleMask = simplifyMulti(
      safeClip.intersection(combinedVisible, roofMulti),
      REALTIME_MASK_SIMPLIFY_TOLERANCE
    );
  }

  // Agujero interior: restar de la máscara del tejado la parte del polígono de visión REAL
  // (respetando TODAS las paredes y puertas cerradas) que entra al interior por puerta abierta o ventana.
  let interiorHole: ExploredMultiPolygon = [];
  if (visibleMask.length > 0) {
    const realVisList =
      params.realVisibilities ?? visionManager.getTokensVisibility(entities as Entity[], gridSize);
    if (realVisList && realVisList.length > 0) {
      const realPolys: Point2D[][] = [];
      for (let i = 0; i < realVisList.length; i++) {
        const poly = realVisList[i].totalPolygon || realVisList[i].polygon;
        if (!poly || poly.length < 3) continue;
        // Rechazo rápido por AABB contra el contorno del tejado
        const pb = getContourBounds(poly);
        if (
          pb.minX + pb.width <= roofBounds.minX ||
          pb.minX >= roofMaxX ||
          pb.minY + pb.height <= roofBounds.minY ||
          pb.minY >= roofMaxY
        ) {
          continue;
        }
        realPolys.push(poly);
      }

      if (realPolys.length > 0) {
        const realMulti = visionToMulti(realPolys, REALTIME_MASK_SIMPLIFY_TOLERANCE);
        if (realMulti.length > 0) {
          const realUnion =
            realMulti.length === 1
              ? realMulti
              : simplifyMulti(safeClip.union(realMulti), REALTIME_MASK_SIMPLIFY_TOLERANCE);
          const rawHole = safeClip.intersection(realUnion, roofMulti);
          if (rawHole.length > 0) {
            const safeGrid = Math.max(1, gridSize);
            const minHoleAreaPx2 = ROOF_INTERIOR_HOLE_MIN_SQUARES * safeGrid * safeGrid;
            const filteredHole = rawHole.filter((poly) => polygonNetAreaPx2(poly) >= minHoleAreaPx2);
            if (filteredHole.length > 0) {
              interiorHole = simplifyMulti(filteredHole, REALTIME_MASK_SIMPLIFY_TOLERANCE);
            }
          }
        }
      }
    }
  }

  const roofVisibleBeforeHole = visibleMask;
  if (visibleMask.length > 0 && interiorHole.length > 0) {
    visibleMask = simplifyMulti(
      safeClip.difference(visibleMask, interiorHole),
      REALTIME_MASK_SIMPLIFY_TOLERANCE
    );
  }

  // Memoria de exploración por tejado ("Recordar zonas exploradas")
  let exploredTotal: ExploredMultiPolygon = [];
  let exploredOnlyMask: ExploredMultiPolygon = [];
  if (rememberExplored) {
    let baseExplored = prevExplored;
    // Si no teníamos memoria local acumulada aún pero la partida ya trae `globalExplored`
    if (baseExplored.length === 0 && globalExplored.length > 0) {
      baseExplored = simplifyMulti(
        safeClip.intersection(globalExplored, roofMulti),
        REALTIME_MASK_SIMPLIFY_TOLERANCE
      );
    }
    if (baseExplored.length > 0 && roofVisibleBeforeHole.length > 0) {
      exploredTotal = simplifyMulti(
        safeClip.union(baseExplored, roofVisibleBeforeHole),
        REALTIME_MASK_SIMPLIFY_TOLERANCE
      );
    } else if (roofVisibleBeforeHole.length > 0) {
      exploredTotal = roofVisibleBeforeHole;
    } else {
      exploredTotal = baseExplored;
    }

    if (exploredTotal.length > 0) {
      exploredOnlyMask =
        roofVisibleBeforeHole.length > 0
          ? simplifyMulti(
              safeClip.difference(exploredTotal, roofVisibleBeforeHole),
              REALTIME_MASK_SIMPLIFY_TOLERANCE
            )
          : exploredTotal;
      if (exploredOnlyMask.length > 0 && interiorHole.length > 0) {
        exploredOnlyMask = simplifyMulti(
          safeClip.difference(exploredOnlyMask, interiorHole),
          REALTIME_MASK_SIMPLIFY_TOLERANCE
        );
      }
    }
  }

  return {
    visibleMask,
    exploredOnlyMask,
    exploredTotal,
    visionSources,
    interiorHole
  };
}

function renderWorldMultiPolygonInMapLocal(
  graphics: Graphics,
  multi: ExploredMultiPolygon,
  mapEntity: Entity
): void {
  graphics.clear();
  for (const poly of multi) {
    const outer = poly[0];
    if (!outer || outer.length < 3) continue;

    const outerFlat: number[] = [];
    for (let i = 0; i < outer.length; i++) {
      const lp = worldPointToMapLocal(mapEntity, { x: outer[i][0], y: outer[i][1] });
      outerFlat.push(lp.x, lp.y);
    }
    graphics.poly(outerFlat);
    graphics.fill({ color: 0xffffff, alpha: 1 });

    for (let h = 1; h < poly.length; h++) {
      const hole = poly[h];
      if (!hole || hole.length < 3) continue;
      const holeFlat: number[] = [];
      for (let i = 0; i < hole.length; i++) {
        const lp = worldPointToMapLocal(mapEntity, { x: hole[i][0], y: hole[i][1] });
        holeFlat.push(lp.x, lp.y);
      }
      graphics.poly(holeFlat);
      graphics.cut();
    }
  }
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

interface RoofAboveFogRuntime {
  group: Container;
  exploredSprite: Sprite;
  exploredMaskGfx: Graphics;
  visibleGroup: Container;
  visibleMaskGfx: Graphics;
  visibleSprite: Sprite;
  lastMaskSig: string;
}

interface SharedAboveFogDimOverlay {
  container: Container;
  maskGfx: Graphics;
  spritesContainer: Container;
  sprites: Sprite[];
  darknessFilter: DarknessInvertFilter | null;
  filterActive: boolean;
  lastSig: string;
}

interface RoofSpriteRuntime {
  sprite: Sprite;
  aboveFog: RoofAboveFogRuntime | null;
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
 * - En TV y jugadores remotos con niebla activa, cada tejado visible se dibuja POR ENCIMA de `FogLayer`
 *   recortado exactamente a la unión de los polígonos de visión de los PJ (tratando como transparentes
 *   las paredes de ese edificio pero respetando el resto de paredes y el alcance brillante + penumbra),
 *   con degradado suave compartido (sin filtros por tejado) y memoria explorada atenuada si `rememberExplored` está activo.
 * - Las máscaras `Graphics` solo se reconstruyen cuando cambia la firma de visión (nunca cada fotograma).
 * - Si un PJ entra o ve el interior (puerta abierta o ventana), el tejado se oculta con prioridad absoluta.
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
  private sharedDimOverlay: SharedAboveFogDimOverlay | null = null;
  private mapContainers: Map<string, Container> = new Map();
  private aboveFogMapContainers: Map<string, Container> = new Map();
  private roofSprites: Map<string, RoofSpriteRuntime> = new Map();
  private lastVisibilitySignature: string = '';
  private maskRebuildCount: number = 0;
  private cachedRoofHidden: Map<string, boolean> = new Map();
  private cachedRoofFogVisibility: Map<string, RoofFogVisibility> = new Map();
  private cachedRoofFogMasks: Map<string, RoofFogMaskData> = new Map();
  /** Memoria acumulada de las partes ya vistas de cada tejado cuando `rememberExplored` está activo. */
  private exploredRoofMasks: Map<string, ExploredMultiPolygon> = new Map();
  private lastGlobalExploredEmpty: boolean = true;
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

  /**
   * Devuelve las máscaras de niebla calculadas para un tejado concreto (útil para diagnóstico y tests).
   */
  public getRoofFogMaskState(
    mapId: string,
    roofId: string
  ): {
    hidden: boolean;
    visibleMask: ExploredMultiPolygon;
    exploredOnlyMask: ExploredMultiPolygon;
  } | null {
    const key = `${mapId}::${roofId}`;
    const hidden = this.cachedRoofHidden.get(key);
    if (hidden === undefined) return null;
    const mask = this.cachedRoofFogMasks.get(key);
    return {
      hidden,
      visibleMask: mask?.visibleMask ?? [],
      exploredOnlyMask: mask?.exploredOnlyMask ?? []
    };
  }

  public getDebugMetrics(): {
    maskRebuildCount: number;
    sharedDimFilterActive: boolean;
    perRoofFilterCount: number;
  } {
    return {
      maskRebuildCount: this.maskRebuildCount,
      sharedDimFilterActive: Boolean(this.sharedDimOverlay?.filterActive),
      perRoofFilterCount: 0
    };
  }

  private ensureAboveFogRuntime(
    rt: RoofSpriteRuntime,
    key: string,
    aboveFogMapCont: Container
  ): RoofAboveFogRuntime {
    if (rt.aboveFog) {
      if (rt.aboveFog.group.parent !== aboveFogMapCont) {
        aboveFogMapCont.addChild(rt.aboveFog.group);
      }
      return rt.aboveFog;
    }

    const group = new Container();
    group.label = `${key}::aboveFog`;

    // 1. Parte explorada (atenuada) recortada a `exploredOnlyMask`
    const exploredMaskGfx = new Graphics();
    exploredMaskGfx.label = `${key}::exploredMask`;
    const exploredSprite = new Sprite(rt.sprite.texture);
    exploredSprite.label = `${key}::explored`;
    exploredSprite.x = rt.sprite.x;
    exploredSprite.y = rt.sprite.y;
    exploredSprite.width = rt.boundsWidth;
    exploredSprite.height = rt.boundsHeight;
    exploredSprite.tint = EXPLORED_ROOF_TINT;
    exploredSprite.mask = exploredMaskGfx;
    exploredSprite.visible = false;
    group.addChild(exploredMaskGfx);
    group.addChild(exploredSprite);

    // 2. Parte actualmente visible recortada a `visibleMask` (sin filtro por tejado)
    const visibleMaskGfx = new Graphics();
    visibleMaskGfx.label = `${key}::visibleMask`;
    const visibleGroup = new Container();
    visibleGroup.label = `${key}::visibleGroup`;
    visibleGroup.mask = visibleMaskGfx;
    visibleGroup.visible = false;

    const visibleSprite = new Sprite(rt.sprite.texture);
    visibleSprite.label = key;
    visibleSprite.x = rt.sprite.x;
    visibleSprite.y = rt.sprite.y;
    visibleSprite.width = rt.boundsWidth;
    visibleSprite.height = rt.boundsHeight;
    visibleSprite.tint = 0xffffff;
    visibleGroup.addChild(visibleSprite);

    group.addChild(visibleMaskGfx);
    group.addChild(visibleGroup);
    group.visible = false;
    aboveFogMapCont.addChild(group);

    rt.aboveFog = {
      group,
      exploredSprite,
      exploredMaskGfx,
      visibleGroup,
      visibleMaskGfx,
      visibleSprite,
      lastMaskSig: ''
    };
    return rt.aboveFog;
  }

  private ensureSharedDimOverlay(): SharedAboveFogDimOverlay | null {
    if (!this.aboveFogLayer) return null;
    if (this.sharedDimOverlay) {
      if (this.sharedDimOverlay.container.parent !== this.aboveFogLayer) {
        this.aboveFogLayer.addChild(this.sharedDimOverlay.container);
      }
      return this.sharedDimOverlay;
    }
    const container = new Container();
    container.label = 'RoofsAboveFogSharedDim';
    container.zIndex = 100000;
    const maskGfx = new Graphics();
    const spritesContainer = new Container();
    container.mask = maskGfx;
    container.addChild(maskGfx);
    container.addChild(spritesContainer);
    container.visible = false;
    this.aboveFogLayer.addChild(container);

    this.sharedDimOverlay = {
      container,
      maskGfx,
      spritesContainer,
      sprites: [],
      darknessFilter: null,
      filterActive: false,
      lastSig: ''
    };
    return this.sharedDimOverlay;
  }

  private renderWorldMultiPolygonDirect(
    graphics: Graphics,
    polysList: ExploredMultiPolygon[]
  ): void {
    graphics.clear();
    for (let m = 0; m < polysList.length; m++) {
      const multi = polysList[m];
      for (const poly of multi) {
        const outer = poly[0];
        if (!outer || outer.length < 3) continue;
        graphics.poly(outer.flat());
        graphics.fill({ color: 0xffffff, alpha: 1 });
        for (let h = 1; h < poly.length; h++) {
          const hole = poly[h];
          if (!hole || hole.length < 3) continue;
          graphics.poly(hole.flat());
          graphics.cut();
        }
      }
    }
  }

  private syncSharedDimOverlay(
    sig: string,
    visibleMasks: ExploredMultiPolygon[],
    revealed: ExploredMultiPolygon,
    visionSources: readonly RoofVisionSource[]
  ): void {
    const dim = this.ensureSharedDimOverlay();
    if (!dim) return;
    if (dim.lastSig === sig) return;
    dim.lastSig = sig;

    // Filtrar fuentes con penumbra real (`totalRangePx > 0` y `brightRangePx < totalRangePx`)
    const dimSources: RoofVisionSource[] = [];
    const seenKeys = new Set<string>();
    for (let i = 0; i < visionSources.length; i++) {
      const s = visionSources[i];
      if (!s.totalRangePx || s.totalRangePx <= 0) continue;
      const k = `${Math.round(s.center.x)}:${Math.round(s.center.y)}:${Math.round(s.brightRangePx)}:${Math.round(s.totalRangePx)}:${s.shape || 'c'}:${Math.round((s.rotation || 0) * 100)}`;
      if (seenKeys.has(k)) continue;
      seenKeys.add(k);
      dimSources.push(s);
    }

    if (visibleMasks.length === 0 || dimSources.length === 0) {
      dim.maskGfx.clear();
      dim.container.visible = false;
      dim.container.filters = null;
      dim.filterActive = false;
      for (const s of dim.sprites) s.visible = false;
      return;
    }

    // Restar zonas reveladas manualmente si existen
    const dimRegions: ExploredMultiPolygon[] = [];
    if (revealed.length > 0) {
      for (let i = 0; i < visibleMasks.length; i++) {
        const diff = simplifyMulti(
          safeClip.difference(visibleMasks[i], revealed),
          REALTIME_MASK_SIMPLIFY_TOLERANCE
        );
        if (diff.length > 0) dimRegions.push(diff);
      }
    } else {
      for (let i = 0; i < visibleMasks.length; i++) {
        if (visibleMasks[i].length > 0) dimRegions.push(visibleMasks[i]);
      }
    }

    if (dimRegions.length === 0) {
      dim.maskGfx.clear();
      dim.container.visible = false;
      dim.container.filters = null;
      dim.filterActive = false;
      for (const s of dim.sprites) s.visible = false;
      return;
    }

    dim.container.visible = true;
    this.renderWorldMultiPolygonDirect(dim.maskGfx, dimRegions);

    // Con 1 sola fuente de visión (caso más habitual): ZERO filtros WebGL (un solo quad con degradado radial directo).
    // Con 2+ fuentes: 1 único DarknessInvertFilter compartido para todos los tejados juntos (nunca 1 por tejado).
    const needSharedFilter = dimSources.length > 1 && typeof document !== 'undefined';
    if (needSharedFilter) {
      if (!dim.darknessFilter) {
        try {
          dim.darknessFilter = new DarknessInvertFilter(2 / 255, 6 / 255, 23 / 255, 1.0);
        } catch {
          dim.darknessFilter = null;
        }
      }
      if (dim.darknessFilter) {
        dim.container.filters = [dim.darknessFilter];
        dim.filterActive = true;
      } else {
        dim.container.filters = null;
        dim.filterActive = false;
      }
    } else {
      dim.container.filters = null;
      dim.filterActive = false;
    }

    let spriteIdx = 0;
    for (const src of dimSources) {
      const rBright = src.brightRangePx || 0;
      const rTotal = src.totalRangePx || 0;
      if (rTotal <= 0) continue;

      let sprite = dim.sprites[spriteIdx];
      if (!sprite) {
        sprite = new Sprite();
        sprite.anchor.set(0.5);
        dim.sprites.push(sprite);
        dim.spritesContainer.addChild(sprite);
      }
      sprite.visible = true;

      const effectiveR = getApothemRadius(rTotal);
      const ratio = effectiveR > 0 ? Math.min(1.0, rBright / effectiveR) : 1.0;
      const isCone = src.shape === 'cone';
      const coneAngle = src.coneAngle ?? 60;
      const totalAngleRad = (src.rotation || 0) + ((src.directionOffset || 0) * Math.PI) / 180;

      if (dim.filterActive) {
        sprite.texture = isCone
          ? getConeTintGradientTexture(ratio, coneAngle)
          : getTintRadialGradientTexture(ratio);
        sprite.tint = 0xffffff;
        sprite.alpha = 1.0;
        sprite.blendMode = 'max';
      } else {
        sprite.texture = getDimRadialGradientTexture(ratio);
        sprite.tint = ROOF_FOG_COLOR;
        sprite.alpha = 1.0;
        sprite.blendMode = 'normal';
      }

      sprite.position.set(src.center.x, src.center.y);
      sprite.rotation = isCone ? totalAngleRad : 0;
      sprite.width = effectiveR * 2;
      sprite.height = effectiveR * 2;
      spriteIdx++;
    }

    for (let i = spriteIdx; i < dim.sprites.length; i++) {
      dim.sprites[i].visible = false;
    }
  }

  private applyTextureToRuntime(rt: RoofSpriteRuntime, tex: Texture): void {
    rt.sprite.texture = tex;
    rt.sprite.width = rt.boundsWidth;
    rt.sprite.height = rt.boundsHeight;
    if (rt.aboveFog) {
      rt.aboveFog.visibleSprite.texture = tex;
      rt.aboveFog.visibleSprite.width = rt.boundsWidth;
      rt.aboveFog.visibleSprite.height = rt.boundsHeight;
      rt.aboveFog.exploredSprite.texture = tex;
      rt.aboveFog.exploredSprite.width = rt.boundsWidth;
      rt.aboveFog.exploredSprite.height = rt.boundsHeight;
    }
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
    applyPlayerFog: boolean,
    playerRoofsMode: PlayerRoofsMode
  ): string {
    const parts: string[] = [
      String(gridSize),
      `prm:${playerRoofsMode}`,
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
        const targetOpen = e.door?.isOpen ? 1 : 0;
        parts.push(
          `d:${e.id}:${open}:${targetOpen}:${Math.round(e.door?.p1.x || 0)}:${Math.round(e.door?.p1.y || 0)}:${Math.round(e.door?.p2.x || 0)}:${Math.round(e.door?.p2.y || 0)}`
        );
      } else if (e.type === 'wall') {
        let wHash = 0;
        const pts = e.points || [];
        for (let i = 0; i < pts.length; i++) {
          wHash = ((wHash * 31) ^ (Math.round(pts[i].x) * 73856093) ^ (Math.round(pts[i].y) * 19349663)) | 0;
        }
        parts.push(`w:${e.id}:${Math.round(e.x)}:${Math.round(e.y)}:${pts.length}:${e.closed ? 1 : 0}:${wHash}`);
      }
    }
    for (const m of mapsWithRoofs) {
      const roofSig = (m.mapData?.roofs || [])
        .map((r) => `${r.id}:${r.manualHidden ? 1 : 0}:${r.playerVisibility || 'global'}`)
        .join(',');
      const mw = m.mapData?.walls || [];
      let mwHash = mw.length;
      for (let i = 0; i < mw.length; i++) {
        mwHash =
          ((mwHash * 31) ^
            (Math.round(mw[i].p1.x) * 73856093) ^
            (Math.round(mw[i].p2.y) * 19349663) ^
            (mw[i].kind === 'window' ? 7 : mw[i].kind === 'low' ? 13 : 1)) |
          0;
      }
      parts.push(`m:${m.id}:${Math.round(m.x)}:${Math.round(m.y)}:${m.scaleX}:${m.rotation}:${mwHash}:${roofSig}`);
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
    const playerRoofsMode: PlayerRoofsMode = fogOptions?.playerRoofsMode ?? 'auto';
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

    // Si la memoria global de exploración se ha reiniciado (p. ej. "Reiniciar niebla"), limpiar también la memoria por tejado
    const globalExploredEmpty = explored.length === 0;
    if (globalExploredEmpty && !this.lastGlobalExploredEmpty) {
      this.exploredRoofMasks.clear();
    }
    this.lastGlobalExploredEmpty = globalExploredEmpty;

    const visSignature = this.buildVisibilitySignature(
      entities,
      mapsWithRoofs,
      gridSize,
      fogEnabled,
      rememberExplored,
      explored,
      revealed,
      applyPlayerFog,
      playerRoofsMode
    );
    const shouldRecomputeVisibility = visSignature !== this.lastVisibilitySignature;
    let resolvedVisibilities: readonly TokenVisibility[] | undefined = visibilities;
    let allVisionSegments: WallSegment[] | null = null;
    if (shouldRecomputeVisibility) {
      this.lastVisibilitySignature = visSignature;
      this.cachedRoofHidden.clear();
      this.cachedRoofFogVisibility.clear();
      this.cachedRoofFogMasks.clear();
      if (!resolvedVisibilities) {
        resolvedVisibilities = visionManager.getTokensVisibility(entities, gridSize);
      }
      if (applyPlayerFog) {
        allVisionSegments = getAllWallSegments(entities, undefined, { purpose: 'vision' });
      }
    }

    const activeMapIds = new Set<string>();
    const activeRoofKeys = new Set<string>();
    const collectedVisibleMasksForDim: ExploredMultiPolygon[] = [];
    const collectedVisionSourcesForDim: RoofVisionSource[] = [];
    let rebuiltAnyMaskThisSync = false;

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
            aboveFog: null,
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
          if (rt.aboveFog) {
            rt.aboveFog.visibleSprite.x = bounds.minX;
            rt.aboveFog.visibleSprite.y = bounds.minY;
            rt.aboveFog.visibleSprite.width = bounds.width;
            rt.aboveFog.visibleSprite.height = bounds.height;
            rt.aboveFog.exploredSprite.x = bounds.minX;
            rt.aboveFog.exploredSprite.y = bounds.minY;
            rt.aboveFog.exploredSprite.width = bounds.width;
            rt.aboveFog.exploredSprite.height = bounds.height;
          }
        }

        // Prioridad absoluta (Punto 2): si un PJ está dentro, ve el interior por puerta abierta/ventana,
        // o el máster lo ocultó manualmente → el tejado se oculta y la niebla gestiona el interior.
        let hidden = this.cachedRoofHidden.get(key);
        if (hidden === undefined) {
          hidden = isRoofHiddenForEntities(
            mapEntity,
            roof,
            entities,
            resolvedVisibilities,
            gridSize,
            playerRoofsMode
          );
          this.cachedRoofHidden.set(key, hidden);
        }

        let fogVisibility: RoofFogVisibility = 'hidden';
        let maskData: RoofFogMaskData | null = null;
        if (applyPlayerFog) {
          if (hidden) {
            fogVisibility = 'hidden';
            maskData = { visibleMask: [], exploredOnlyMask: [], exploredTotal: [], visionSources: [] };
            this.cachedRoofFogVisibility.set(key, 'hidden');
            this.cachedRoofFogMasks.set(key, maskData);
          } else {
            const cachedMask = this.cachedRoofFogMasks.get(key);
            if (cachedMask) {
              maskData = cachedMask;
              fogVisibility = this.cachedRoofFogVisibility.get(key) ?? 'hidden';
            } else {
              if (!allVisionSegments) {
                allVisionSegments = getAllWallSegments(entities, undefined, { purpose: 'vision' });
              }
              if (!resolvedVisibilities) {
                resolvedVisibilities = visionManager.getTokensVisibility(entities, gridSize);
              }
              maskData = computeRoofVisionMaskData({
                mapEntity,
                roof,
                entities,
                gridSize,
                allVisionSegments,
                realVisibilities: resolvedVisibilities,
                revealed,
                prevExplored: rememberExplored ? this.exploredRoofMasks.get(key) ?? [] : [],
                globalExplored: explored,
                rememberExplored
              });
              if (rememberExplored && maskData.exploredTotal.length > 0) {
                this.exploredRoofMasks.set(key, maskData.exploredTotal);
              }
              fogVisibility =
                maskData.visibleMask.length > 0
                  ? 'visible'
                  : maskData.exploredOnlyMask.length > 0
                    ? 'explored'
                    : 'hidden';
              this.cachedRoofFogVisibility.set(key, fogVisibility);
              this.cachedRoofFogMasks.set(key, maskData);
            }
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

        if (applyPlayerFog) {
          // En TV/jugadores con niebla: el sprite bajo la niebla no se dibuja; se dibuja SOLO en aboveFogLayer recortado por máscara
          rt.sprite.visible = false;
          if (aboveFogMapCont) {
            const hasVisible = !hidden && Boolean(maskData && maskData.visibleMask.length > 0);
            const hasExplored = !hidden && Boolean(maskData && maskData.exploredOnlyMask.length > 0);
            if (hasVisible && maskData) {
              collectedVisibleMasksForDim.push(maskData.visibleMask);
              for (let s = 0; s < maskData.visionSources.length; s++) {
                collectedVisionSourcesForDim.push(maskData.visionSources[s]);
              }
            }
            if (hasVisible || hasExplored) {
              const af = this.ensureAboveFogRuntime(rt, key, aboveFogMapCont);
              af.group.visible = true;

              // Solo redibujar las máscaras Graphics cuando cambie la firma de visión (nunca en cada fotograma)
              if (af.lastMaskSig !== visSignature) {
                af.lastMaskSig = visSignature;
                rebuiltAnyMaskThisSync = true;

                if (hasExplored && maskData) {
                  af.exploredSprite.visible = true;
                  af.exploredSprite.alpha = 1;
                  af.exploredSprite.tint = EXPLORED_ROOF_TINT;
                  renderWorldMultiPolygonInMapLocal(
                    af.exploredMaskGfx,
                    maskData.exploredOnlyMask,
                    mapEntity
                  );
                } else {
                  af.exploredSprite.visible = false;
                  af.exploredMaskGfx.clear();
                }

                if (hasVisible && maskData) {
                  af.visibleGroup.visible = true;
                  af.visibleSprite.visible = true;
                  af.visibleSprite.alpha = 1;
                  af.visibleSprite.tint = 0xffffff;
                  renderWorldMultiPolygonInMapLocal(
                    af.visibleMaskGfx,
                    maskData.visibleMask,
                    mapEntity
                  );
                } else {
                  af.visibleGroup.visible = false;
                  af.visibleMaskGfx.clear();
                }
              }
            } else if (rt.aboveFog) {
              if (rt.aboveFog.lastMaskSig !== visSignature) {
                rt.aboveFog.lastMaskSig = visSignature;
                rebuiltAnyMaskThisSync = true;
                rt.aboveFog.group.visible = false;
                rt.aboveFog.visibleGroup.visible = false;
                rt.aboveFog.exploredSprite.visible = false;
                rt.aboveFog.visibleMaskGfx.clear();
                rt.aboveFog.exploredMaskGfx.clear();
              } else {
                rt.aboveFog.group.visible = false;
              }
            }
          }
        } else {
          // Máster (sin vista previa) o sin niebla: comportamiento original intacto en mapCont
          if (rt.aboveFog) {
            rt.aboveFog.group.visible = false;
          }
          if (rt.sprite.parent !== mapCont) {
            mapCont.addChild(rt.sprite);
          }
          rt.sprite.visible = display.visible;
          rt.sprite.alpha = display.alpha;
          rt.sprite.tint = display.tint;
        }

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
              this.applyTextureToRuntime(rt, cachedTex);
            } else if (rt.aboveFog && rt.aboveFog.visibleSprite.texture !== cachedTex) {
              this.applyTextureToRuntime(rt, cachedTex);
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
              this.applyTextureToRuntime(targetRt, tex);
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
                this.applyTextureToRuntime(targetRt, nextTex);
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

    // Actualizar la capa compartida de penumbra (una sola para todos los tejados, solo cuando cambia la firma)
    if (applyPlayerFog && this.aboveFogLayer) {
      this.syncSharedDimOverlay(
        visSignature,
        collectedVisibleMasksForDim,
        revealed,
        collectedVisionSourcesForDim
      );
    } else if (this.sharedDimOverlay) {
      this.sharedDimOverlay.container.visible = false;
      this.sharedDimOverlay.container.filters = null;
      this.sharedDimOverlay.filterActive = false;
      this.sharedDimOverlay.lastSig = '';
    }

    if (rebuiltAnyMaskThisSync) {
      this.maskRebuildCount++;
      performanceMonitor.noteFrameWork('Máscaras de tejados');
    }

    // Limpiar sprites de tejados eliminados
    for (const [key, rt] of this.roofSprites.entries()) {
      if (!activeRoofKeys.has(key)) {
        try {
          if (rt.legacyTexture && rt.legacyTexture !== Texture.EMPTY) {
            rt.legacyTexture.destroy(true);
          }
          if (rt.aboveFog) {
            rt.aboveFog.group.parent?.removeChild(rt.aboveFog.group);
            rt.aboveFog.group.destroy({ children: true });
          }
          rt.sprite.parent?.removeChild(rt.sprite);
          rt.sprite.destroy();
        } catch {
          // ignore
        }
        this.roofSprites.delete(key);
        this.exploredRoofMasks.delete(key);
        this.cachedRoofFogMasks.delete(key);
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
    if (this.sharedDimOverlay) {
      try {
        this.sharedDimOverlay.container.parent?.removeChild(this.sharedDimOverlay.container);
        this.sharedDimOverlay.container.destroy({ children: true });
      } catch {
        // ignore
      }
      this.sharedDimOverlay = null;
    }
  }
}
