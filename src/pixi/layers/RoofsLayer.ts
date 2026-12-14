import { Container, Sprite, Texture } from 'pixi.js';
import type { Entity, MapRoof, Point2D } from '../../types/entity';
import type { TokenVisibility } from '../../modules/vision/visibilityPolygon';
import { visionManager } from '../../modules/vision/visionManager';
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
  private mapContainers: Map<string, Container> = new Map();
  private roofSprites: Map<string, RoofSpriteRuntime> = new Map();
  private lastVisibilitySignature: string = '';
  private cachedRoofHidden: Map<string, boolean> = new Map();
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

  public getMasterRoofViewMode(): MasterRoofViewMode {
    return this.masterRoofViewMode;
  }

  public setMasterRoofViewMode(mode: MasterRoofViewMode): void {
    if (this.masterRoofViewMode === mode) return;
    this.masterRoofViewMode = mode;
    if (!this.isMaster) return;
    for (const [key, rt] of this.roofSprites.entries()) {
      const hiddenForPlayers = this.cachedRoofHidden.get(key) ?? false;
      const display = computeRoofDisplayState({
        isMaster: this.isMaster,
        isPlayerPreview: this.lastIsPlayerPreview,
        hiddenForPlayers,
        masterRoofViewMode: this.masterRoofViewMode
      });
      rt.sprite.visible = display.visible;
      rt.sprite.alpha = display.alpha;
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
    gridSize: number
  ): string {
    const parts: string[] = [String(gridSize)];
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
    masterRoofViewMode?: MasterRoofViewMode
  ): void {
    this.lastIsPlayerPreview = isPlayerPreview;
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

    if (mapsWithRoofs.length === 0 && this.mapContainers.size === 0) {
      return;
    }

    const visSignature = this.buildVisibilitySignature(entities, mapsWithRoofs, gridSize);
    const shouldRecomputeVisibility = visSignature !== this.lastVisibilitySignature;
    let resolvedVisibilities: readonly TokenVisibility[] | undefined = visibilities;
    if (shouldRecomputeVisibility) {
      this.lastVisibilitySignature = visSignature;
      this.cachedRoofHidden.clear();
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

        const display = computeRoofDisplayState({
          isMaster: this.isMaster,
          isPlayerPreview: this.lastIsPlayerPreview,
          hiddenForPlayers: hidden,
          masterRoofViewMode: this.masterRoofViewMode
        });
        rt.sprite.visible = display.visible;
        rt.sprite.alpha = display.alpha;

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
  }
}
