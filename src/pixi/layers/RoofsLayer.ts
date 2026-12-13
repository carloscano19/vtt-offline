import { Container, Sprite, Texture } from 'pixi.js';
import type { Entity, MapRoof, Point2D } from '../../types/entity';
import { getTextureForAsset } from '../utils/textureCache';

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

/**
 * Comprueba si una ficha de jugador está actualmente dentro del contorno del tejado (en espacio local del mapa).
 */
export function hasPlayerTokenInsideRoof(
  mapEntity: Entity,
  roof: MapRoof,
  allEntities: readonly Entity[]
): boolean {
  if (!roof.contour || roof.contour.length < 3) return false;
  const scaleX = mapEntity.scaleX || 1;
  const scaleY = mapEntity.scaleY || 1;
  const rot = mapEntity.rotation || 0;
  const cos = Math.cos(-rot);
  const sin = Math.sin(-rot);

  for (const ent of allEntities) {
    if (!isPlayerTokenForRoof(ent)) continue;
    const dx = ent.x - mapEntity.x;
    const dy = ent.y - mapEntity.y;
    const localX = (dx * cos - dy * sin) / scaleX;
    const localY = (dx * sin + dy * cos) / scaleY;
    if (isPointInsideRoofContour(localX, localY, roof.contour)) {
      return true;
    }
  }
  return false;
}

/**
 * Determina si un tejado debe estar oculto (igual en la pantalla del máster y en las de los jugadores):
 * - Oculto si el máster lo ocultó a mano (`manualHidden === true`), o
 * - Oculto automáticamente si hay alguna ficha de PJ dentro de su contorno.
 */
export function isRoofHiddenForEntities(
  mapEntity: Entity,
  roof: MapRoof,
  allEntities: readonly Entity[]
): boolean {
  if (roof.manualHidden) return true;
  return hasPlayerTokenInsideRoof(mapEntity, roof, allEntities);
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
  legacyImageHash: string;
  legacyTexture: Texture | null;
}

/**
 * Capa de Tejados ocultables en el tablero VTT:
 * - Se dibuja POR ENCIMA del mapa y POR DEBAJO de las fichas (`PlayfieldLayer`).
 * - Idéntica en el máster, la TV y los jugadores remotos.
 * - Si ningún mapa trae `mapData.roofs`, no hace nada.
 */
export class RoofsLayer extends Container {
  private isMaster: boolean;
  private mapContainers: Map<string, Container> = new Map();
  private roofSprites: Map<string, RoofSpriteRuntime> = new Map();

  constructor(isMaster: boolean) {
    super();
    this.isMaster = isMaster;
    this.sortableChildren = true;
  }

  public syncEntities(entities: Entity[]): void {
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
          rt = { sprite, loadedAssetId: '', legacyImageHash: '', legacyTexture: null };
          this.roofSprites.set(key, rt);
        }

        const bounds = getContourBounds(roof.contour);
        rt.sprite.x = bounds.minX;
        rt.sprite.y = bounds.minY;
        rt.sprite.width = bounds.width;
        rt.sprite.height = bounds.height;
        rt.sprite.visible = !isRoofHiddenForEntities(mapEntity, roof, entities);

        // Carga preferente desde asset (local en máster/TV, URL firmada del manifest en remotos)
        if (roof.imageAssetId) {
          const targetAssetId = roof.imageAssetId;
          if (rt.loadedAssetId !== targetAssetId || rt.sprite.texture === Texture.EMPTY) {
            rt.loadedAssetId = targetAssetId;
            const targetRt = rt;
            getTextureForAsset(targetAssetId).then((tex) => {
              if (!tex || targetRt.sprite.destroyed || targetRt.loadedAssetId !== targetAssetId) {
                return;
              }
              targetRt.sprite.texture = tex;
              targetRt.sprite.width = bounds.width;
              targetRt.sprite.height = bounds.height;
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
                targetRt.sprite.width = bounds.width;
                targetRt.sprite.height = bounds.height;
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
