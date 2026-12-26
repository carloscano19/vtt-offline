import { Container, Sprite, Graphics, Text, TextStyle, Texture, ColorMatrixFilter } from 'pixi.js';
import { Entity, TokenSide, Point2D, EntityAnimations, computePivotTransform } from '../../types/entity';
import { ExploredMultiPolygon, TokenNameVisibility, TokenStatusPosition } from '../../types/game';
import { getTextureForAsset, getGifDataForAsset, getCachedTexture, isAssetPlayingVideo } from '../utils/textureCache';
import { TokenVisibility } from '../../modules/vision/visibilityPolygon';
import { isPointInMultiPolygon } from '../../modules/vision/fogRegions';
import { getFrameTextureForTime, AnimatedGifData } from '../../modules/media/gifDecoder';
import { videoManager } from '../../modules/media/videoManager';
import { ShowAnimationController } from '../utils/showAnimation';
import { tokenFootprintRegistry } from '../utils/tokenFootprintRegistry';

/**
 * Comprueba si un punto (x, y) está dentro de un polígono 2D (Ray-casting point in polygon)
 */
function isPointInPolygon(point: Point2D, vs: Point2D[]): boolean {
  const x = point.x, y = point.y;
  let inside = false;
  for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
    const xi = vs[i].x, yi = vs[i].y;
    const xj = vs[j].x, yj = vs[j].y;
    const intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

export const STATUS_ABBREVIATIONS: Record<string, string> = {
  Aturdido: 'Atur',
  Cegado: 'Ceg',
  Hechizado: 'Hech',
  Ensordecido: 'Ensor',
  Asustado: 'Asust',
  Agarrado: 'Agarr',
  Incapacitado: 'Incap',
  Invisible: 'Invis',
  Paralizado: 'Paral',
  Petrificado: 'Petrif',
  Envenenado: 'Env',
  Derribado: 'Derrib',
  Restringido: 'Restr',
  Inconsciente: 'Inconc',
  Agotamiento: 'Agot',
  Congelado: 'Cong',
  Quemado: 'Quem',
  Sangrando: 'Sangr',
  Dormido: 'Dorm',
  Enamorado: '♥ Enam',
  Bendecido: 'Bend',
  Acelerado: 'Acel'
};

export const STATUS_DEFAULT_CUSTOM_COLOR = 0x475569;

export const STATUS_COLORS: Record<string, number> = {
  Sangrando: 0xdc2626,
  Quemado: 0xea580c,
  Inconsciente: 0x881337,
  Envenenado: 0x9333ea,
  Aturdido: 0xeab308,
  Cegado: 0xb45309,
  Ensordecido: 0xa16207,
  Asustado: 0xa21caf,
  Derribado: 0xc2410c,
  Paralizado: 0xbe123c,
  Petrificado: 0x57534e,
  Incapacitado: 0x9f1239,
  Restringido: 0x92400e,
  Agarrado: 0x9a3412,
  Agotamiento: 0x7f1d1d,
  Congelado: 0x0284c7,
  Dormido: 0x6366f1,
  Enamorado: 0xec4899,
  Hechizado: 0x7c3aed,
  Invisible: 0x4f46e5,
  Bendecido: 0xca8a04,
  Acelerado: 0x059669
};

export function getStatusFillColor(statusType: string): number {
  return STATUS_COLORS[statusType] ?? STATUS_DEFAULT_CUSTOM_COLOR;
}

function getStatusTextColor(statusType: string): string {
  // Amarillo vivo (Aturdido) necesita texto oscuro para alto contraste
  if (statusType === 'Aturdido') return '#0f172a';
  return '#ffffff';
}

export class TokensLayer extends Container {
  private isMaster: boolean;
  private containerMap: Map<string, Container> = new Map();
  private fadeMap = new Map<string, { current: number; target: number }>();
  private currentEntityIds = new Set<string>();
  private animTime = 0;
  private gridSize = 70;
  private cameraZoom = 1.0;
  private playfieldLayer: Container | null = null;
  private highlightLayer: Container | null = null;
  private statusPillsLayer: Container | null = null;
  private statusOverlayMap = new Map<string, Container>();
  private showAnimCtrl = new ShowAnimationController();
  private prevVisibleMap = new Map<string, boolean>();
  private tokenNameVisibility: TokenNameVisibility = 'master_only';
  private tokenStatusPosition: TokenStatusPosition = 'center';
  private deathFadeMap = new Map<string, number>();
  private statusTintMap = new Map<string, number>();
  private attackRecoilMap = new Map<string, { x: number; y: number }>();
  private hoveredEntityId: string | null = null;
  private lastEntityMap = new Map<string, Entity>();
  private lastSelectedIdSet = new Set<string>();
  private lastIsPlayerPreview = false;

  public setHoveredEntityId(id: string | null) {
    const nextId = this.isMaster ? id : null;
    if (this.hoveredEntityId === nextId) return;
    const prevId = this.hoveredEntityId;
    this.hoveredEntityId = nextId;

    // Redibujar únicamente el token que perdió y el que ganó el resaltado (sin recalcular visión/niebla)
    for (const targetId of [prevId, nextId]) {
      if (!targetId) continue;
      const container = this.containerMap.get(targetId);
      const entity = this.lastEntityMap.get(targetId);
      if (container && !container.destroyed && entity) {
        this.updateEntityVisuals(
          container,
          entity,
          this.lastSelectedIdSet.has(targetId),
          this.lastIsPlayerPreview
        );
      }
    }
  }

  public applyDeathFade(entityId: string, alphaMult: number) {
    const clamped = Math.max(0, Math.min(1, alphaMult));
    this.deathFadeMap.set(entityId, clamped);
    const container = this.containerMap.get(entityId);
    if (container && !container.destroyed) {
      const baseAlpha = (container as any)._baseAlpha ?? container.alpha;
      container.alpha = baseAlpha * clamped;
      this.syncStatusOverlayTransform(entityId, container);
    }
  }

  /**
   * Fase de anticipación de cinemática de muerte: el token tiembla, se encoge ligeramente
   * y se tiñe/ilumina con el color del efecto antes de estallar.
   */
  public applyDeathAnticipation(
    entityId: string,
    opts: { offsetX: number; offsetY: number; scaleMult: number; tintColor?: number } | null
  ) {
    const container = this.containerMap.get(entityId);
    if (!container || container.destroyed) return;
    const entity = this.lastEntityMap.get(entityId);
    const sprite = container.getChildByLabel('sprite') as Sprite | null;

    if (!opts) {
      if (entity) {
        container.x = entity.x;
        container.y = entity.y;
        container.scale.set(entity.scaleX, entity.scaleY);
      }
      if (sprite) {
        sprite.tint = this.statusTintMap.get(entityId) ?? 0xffffff;
      }
      this.syncStatusOverlayTransform(entityId, container);
      return;
    }

    const baseX = entity ? entity.x : container.x;
    const baseY = entity ? entity.y : container.y;
    const baseSx = entity ? entity.scaleX : container.scale.x;
    const baseSy = entity ? entity.scaleY : container.scale.y;

    container.x = baseX + opts.offsetX;
    container.y = baseY + opts.offsetY;
    container.scale.set(baseSx * opts.scaleMult, baseSy * opts.scaleMult);
    if (sprite && typeof opts.tintColor === 'number') {
      sprite.tint = opts.tintColor;
    }
    this.syncStatusOverlayTransform(entityId, container);
  }

  public clearDeathFade(entityId: string) {
    this.applyDeathAnticipation(entityId, null);
    if (!this.deathFadeMap.has(entityId)) return;
    this.deathFadeMap.delete(entityId);
    const container = this.containerMap.get(entityId);
    if (container && !container.destroyed) {
      const baseAlpha = (container as any)._baseAlpha;
      if (typeof baseAlpha === 'number') {
        container.alpha = baseAlpha;
      }
      this.syncStatusOverlayTransform(entityId, container);
    }
  }

  /**
   * Aplica o limpia un pequeño desplazamiento de retroceso visual cuando un token recibe un ataque.
   */
  public applyAttackRecoil(entityId: string, offsetX: number, offsetY: number) {
    const container = this.containerMap.get(entityId);
    const entity = this.lastEntityMap.get(entityId);
    if (Math.abs(offsetX) < 0.05 && Math.abs(offsetY) < 0.05) {
      this.attackRecoilMap.delete(entityId);
      if (container && !container.destroyed && entity) {
        container.x = entity.x;
        container.y = entity.y;
        this.syncStatusOverlayTransform(entityId, container);
      }
      return;
    }
    this.attackRecoilMap.set(entityId, { x: offsetX, y: offsetY });
    if (container && !container.destroyed) {
      const baseX = entity ? entity.x : ((container as any)._baseX ?? container.x);
      const baseY = entity ? entity.y : ((container as any)._baseY ?? container.y);
      container.x = baseX + offsetX;
      container.y = baseY + offsetY;
      this.syncStatusOverlayTransform(entityId, container);
    }
  }

  /**
   * Aplica o retira un tinte de estado persistente sobre el sprite del token (p. ej. Congelado o Envenenado).
   */
  public applyStatusTint(entityId: string, tintColor: number | null) {
    if (tintColor === null) {
      this.statusTintMap.delete(entityId);
    } else {
      this.statusTintMap.set(entityId, tintColor);
    }
    const container = this.containerMap.get(entityId);
    if (!container || container.destroyed) return;
    const sprite = container.getChildByLabel('sprite') as Sprite | null;
    if (sprite) {
      sprite.tint = tintColor ?? 0xffffff;
    }
  }

  /**
   * Devuelve posición y radio en coordenadas del mundo del token actualmente renderizado
   * para que StatusEffectsLayer lo siga suavemente al moverlo y escale con su tamaño.
   */
  public getTokenLiveBounds(entityId: string): { x: number; y: number; radius: number; visible: boolean } | null {
    const container = this.containerMap.get(entityId);
    if (!container || container.destroyed) return null;
    const sprite = container.getChildByLabel('sprite') as Sprite | null;
    const entity = this.lastEntityMap.get(entityId);
    const sx = Math.max(0.001, Math.abs(container.scale?.x || entity?.scaleX || 1));
    const sy = Math.max(0.001, Math.abs(container.scale?.y || entity?.scaleY || 1));
    const avgScale = (sx + sy) * 0.5;
    const baseRadius = sprite ? Math.max(25, (sprite.width || 50) / 2) : this.gridSize * 0.5;
    return {
      x: container.x,
      y: container.y,
      radius: Math.max(16, baseRadius * avgScale),
      visible: container.visible !== false && container.alpha > 0.01
    };
  }

  public setTokenNameVisibility(visibility: TokenNameVisibility) {
    this.tokenNameVisibility = visibility;
  }

  public setTokenStatusPosition(position: TokenStatusPosition) {
    this.tokenStatusPosition = position;
  }

  constructor(isMaster: boolean) {
    super();
    this.isMaster = isMaster;

    if (typeof window !== 'undefined') {
      window.addEventListener('vtt:preview-show-animation', (e: any) => {
        const { entityId, animType } = e.detail || {};
        if (entityId && this.containerMap.has(entityId)) {
          const container = this.containerMap.get(entityId)!;
          this.showAnimCtrl.trigger(entityId, animType || 'fade', container, this.gridSize);
        }
      });
    }
  }

  public setPlayfieldLayer(layer: Container) {
    this.playfieldLayer = layer;
  }

  public setHighlightLayer(layer: Container) {
    this.highlightLayer = layer;
  }

  /**
   * Asigna una capa overlay dedicada para las píldoras de estado (por encima de StatusEffectsLayer)
   * y reparenta cualquier contenedor de estados ya existente.
   */
  public setStatusPillsLayer(layer: Container | null) {
    this.statusPillsLayer = layer;
    for (const [id, statusCont] of this.statusOverlayMap.entries()) {
      if (statusCont.destroyed) continue;
      if (statusCont.parent) {
        statusCont.parent.removeChild(statusCont);
      }
      const tokenContainer = this.containerMap.get(id);
      if (layer) {
        layer.addChild(statusCont);
        if (tokenContainer && !tokenContainer.destroyed) {
          this.syncStatusOverlayTransform(id, tokenContainer);
        }
      } else if (tokenContainer && !tokenContainer.destroyed) {
        tokenContainer.addChild(statusCont);
      }
    }
  }

  public getStatusPillsContainer(entityId: string): Container | null {
    const mapped = this.statusOverlayMap.get(entityId);
    if (mapped && !mapped.destroyed) return mapped;
    const tokenCont = this.containerMap.get(entityId);
    if (!tokenCont || tokenCont.destroyed) return null;
    return (tokenCont.getChildByLabel('statuses') as Container | null) ?? null;
  }

  private syncStatusOverlayTransform(entityId: string, tokenContainer: Container): void {
    if (!this.statusPillsLayer) return;
    const statusCont = this.statusOverlayMap.get(entityId);
    if (!statusCont || statusCont.destroyed) return;

    const hasStatuses = Boolean((statusCont as any)._hasVisibleStatuses);
    const worldOffsetY = Number((statusCont as any)._worldOffsetY) || 0;
    statusCont.x = tokenContainer.x;
    statusCont.y = tokenContainer.y + worldOffsetY;
    statusCont.rotation = 0;
    statusCont.scale.set(1, 1);
    statusCont.zIndex = tokenContainer.zIndex ?? 10;
    statusCont.alpha = tokenContainer.alpha;
    statusCont.visible = hasStatuses && tokenContainer.visible !== false;
  }

  private destroyStatusOverlay(entityId: string): void {
    const statusCont = this.statusOverlayMap.get(entityId);
    if (!statusCont) return;
    this.statusOverlayMap.delete(entityId);
    if (!statusCont.destroyed) {
      if (statusCont.parent) {
        statusCont.parent.removeChild(statusCont);
      }
      statusCont.destroy({ children: true });
    }
  }


  public tick(deltaSeconds: number) {
    if (this.isMaster) return;
    for (const [id, fade] of this.fadeMap.entries()) {
      const diff = fade.target - fade.current;
      if (diff !== 0) {
        const step = deltaSeconds / 0.6;
        fade.current = Math.abs(diff) <= step ? fade.target : fade.current + Math.sign(diff) * step;
        const container = this.containerMap.get(id);
        if (container) {
          const entityOpacity = (container as any)._entityOpacity ?? 1.0;
          container.alpha = entityOpacity * fade.current;
          container.visible = fade.current > 0.001;
          this.syncStatusOverlayTransform(id, container);
        }
      }

      // Si ha terminado de desvanecerse (fade.target === 0 y fade.current <= 0.001) y la entidad ya no existe
      if (fade.target === 0.0 && fade.current <= 0.001) {
        if (!this.currentEntityIds.has(id)) {
          const container = this.containerMap.get(id);
          if (container) {
            videoManager.unregisterActiveEntityVideo(id);
            if (container.parent) {
              container.parent.removeChild(container);
            } else {
              this.removeChild(container);
            }
            container.destroy({ children: true });
            this.containerMap.delete(id);
            this.statusTintMap.delete(id);
            tokenFootprintRegistry.deleteEntityFootprint(id);
          }
          this.destroyStatusOverlay(id);
          this.fadeMap.delete(id);
        }
      }
    }
  }

  public async syncEntities(
    entities: Entity[],
    selectedIds: string[] = [],
    visibilities: TokenVisibility[] = [],
    isPlayerPreview = false,
    fogEnabled = true,
    gridSize = 70,
    cameraZoom = 1.0,
    totalVisibleRegion?: ExploredMultiPolygon
  ) {
    this.gridSize = gridSize > 0 ? gridSize : 70;
    this.cameraZoom = cameraZoom > 0 ? cameraZoom : 1.0;
    this.lastSelectedIdSet = new Set(selectedIds);
    this.lastIsPlayerPreview = isPlayerPreview;
    const tokenEntities = entities.filter((e) => e.type === 'token' || e.type === 'object');
    this.lastEntityMap.clear();
    for (const ent of tokenEntities) {
      this.lastEntityMap.set(ent.id, ent);
    }
    const currentIds = new Set<string>();
    this.currentEntityIds = currentIds;

    const evaluatePlayerVisibility = !this.isMaster || (this.isMaster && isPlayerPreview);

    for (const entity of tokenEntities) {
      let targetVisibility = 1.0;
      if (evaluatePlayerVisibility) {
        if (!entity.visibleToPlayers) {
          targetVisibility = 0.0;
        } else if (fogEnabled) {
          const hasOwnVision = entity.side === 'jugador' && Boolean(entity.vision?.active);
          if (!hasOwnVision) {
            const pt = { x: entity.x, y: entity.y };
            const isInside = totalVisibleRegion && totalVisibleRegion.length > 0
              ? isPointInMultiPolygon(pt, totalVisibleRegion)
              : visibilities.some((v) => isPointInPolygon(pt, v.polygon));
            if (!isInside) {
              targetVisibility = 0.0;
            }
          }
        }
      }

      let fade = this.fadeMap.get(entity.id);
      if (!fade) {
        fade = { current: targetVisibility, target: targetVisibility };
        this.fadeMap.set(entity.id, fade);
      } else {
        fade.target = targetVisibility;
        if (this.isMaster) {
          fade.current = targetVisibility;
        }
      }

      if (evaluatePlayerVisibility && fade.current <= 0.001 && targetVisibility === 0.0) {
        continue;
      }

      currentIds.add(entity.id);
      let entityContainer = this.containerMap.get(entity.id);

      if (!entityContainer) {
        entityContainer = new Container();
        entityContainer.label = entity.id;
        this.containerMap.set(entity.id, entityContainer);
        const defaultParent = this.playfieldLayer || this;
        const targetParent = (entity.highlightInDarkness && this.highlightLayer) ? this.highlightLayer : defaultParent;
        targetParent.addChild(entityContainer);

        const ck = entity.chromaKey;
        const currentCkKey = ck && ck.enabled ? `ck_${ck.color}_${ck.tolerance}` : 'no_ck';
        const initialTex = entity.assetId ? getCachedTexture(entity.assetId, ck) : null;

        // Crear Sprite interior con textura cacheada si existe
        const sprite = new Sprite(initialTex || Texture.EMPTY);
        sprite.label = 'sprite';
        sprite.anchor.set(0.5);
        entityContainer.addChild(sprite);

        if (initialTex && entity.assetId) {
          (entityContainer as any)._loadedAssetId = entity.assetId;
          (entityContainer as any)._loadedCkKey = currentCkKey;
          videoManager.syncActiveEntityVideo(entity.id, isAssetPlayingVideo(entity.assetId), entity.assetId);
        }

        // Crear Graphics para anillo de bando y selección
        const ring = new Graphics();
        ring.label = 'ring';
        entityContainer.addChild(ring);

        // Crear etiqueta de texto para el nombre
        const nameText = new Text({
          text: entity.name,
          style: new TextStyle({
            fontFamily: 'system-ui, sans-serif',
            fontSize: 12,
            fill: '#ffffff',
            stroke: { color: '#000000', width: 3 },
            align: 'center'
          })
        });
        nameText.label = 'name';
        nameText.anchor.set(0.5, 0);
        entityContainer.addChild(nameText);
      }

      // Guardar metadatos para ticker de animaciones y filtros
      (entityContainer as any)._baseX = entity.x;
      (entityContainer as any)._baseY = entity.y;
      (entityContainer as any)._baseRotation = entity.rotation;
      (entityContainer as any)._animations = entity.animations;

      // Carga asíncrona de textura si aún no se ha cargado o si cambió el assetId o chromaKey
      const currentLoadedAssetId = (entityContainer as any)._loadedAssetId;
      const ck = entity.chromaKey;
      const currentCkKey = ck && ck.enabled ? `ck_${ck.color}_${ck.tolerance}` : 'no_ck';
      const prevCkKey = (entityContainer as any)._loadedCkKey;

      const sp = entityContainer.getChildByLabel('sprite') as Sprite;
      const isAlreadyLoading =
        (entityContainer as any)._isLoadingAssetId === entity.assetId &&
        (entityContainer as any)._isLoadingCkKey === currentCkKey;

      const needsReload =
        entity.assetId &&
        sp &&
        !isAlreadyLoading &&
        (sp.texture === Texture.EMPTY ||
          currentLoadedAssetId !== entity.assetId ||
          prevCkKey !== currentCkKey);

      if (!entity.assetId) {
        videoManager.unregisterActiveEntityVideo(entity.id);
      } else if (needsReload) {
        (entityContainer as any)._isLoadingAssetId = entity.assetId;
        (entityContainer as any)._isLoadingCkKey = currentCkKey;

        // Comprobar si ya está en caché síncrona
        const fastTex = entity.assetId ? getCachedTexture(entity.assetId, ck) : null;
        if (fastTex) {
          sp.texture = fastTex;
          (entityContainer as any)._loadedAssetId = entity.assetId;
          (entityContainer as any)._loadedCkKey = currentCkKey;
          (entityContainer as any)._isLoadingAssetId = null;
          (entityContainer as any)._isLoadingCkKey = null;
          videoManager.syncActiveEntityVideo(entity.id, isAssetPlayingVideo(entity.assetId), entity.assetId);
          this.updateEntityVisuals(entityContainer, entity, selectedIds.includes(entity.id));
        } else {
          const targetAssetId = entity.assetId!;
          // Comprobar si es un GIF animado
          getGifDataForAsset(targetAssetId, ck).then((gifData) => {
            if (gifData && entityContainer && !entityContainer.destroyed) {
              (entityContainer as any)._gifData = gifData;
              if (gifData.textures.length > 1) {
                videoManager.registerActiveEntityVideo(entity.id, targetAssetId);
              }
            }
          });

          getTextureForAsset(targetAssetId, ck).then((tex) => {
            (entityContainer as any)._isLoadingAssetId = null;
            (entityContainer as any)._isLoadingCkKey = null;
            if (tex && entityContainer && !entityContainer.destroyed) {
              (entityContainer as any)._loadedAssetId = targetAssetId;
              (entityContainer as any)._loadedCkKey = currentCkKey;
              videoManager.syncActiveEntityVideo(entity.id, isAssetPlayingVideo(targetAssetId), targetAssetId);
              const innerSp = entityContainer.getChildByLabel('sprite') as Sprite;
              if (innerSp) {
                innerSp.texture = tex;
                this.updateEntityVisuals(entityContainer, entity, selectedIds.includes(entity.id));
              }
            }
          });
        }
      }

      // Actualizar transformaciones espaciales en el mundo
      entityContainer.x = entity.x;
      entityContainer.y = entity.y;
      entityContainer.rotation = entity.rotation;
      entityContainer.scale.set(entity.scaleX, entity.scaleY);
      (entityContainer as any)._baseScaleX = entity.scaleX;
      (entityContainer as any)._baseScaleY = entity.scaleY;
      entityContainer.zIndex = entity.zIndex ?? 10;

      const isVisibleNow = entity.visibleToPlayers !== false && targetVisibility > 0;
      const wasVisible = this.prevVisibleMap.get(entity.id);
      this.prevVisibleMap.set(entity.id, isVisibleNow);

      if (wasVisible === false && isVisibleNow) {
        if (!this.isMaster && entity.showAnimation && entity.showAnimation !== 'fade') {
          this.showAnimCtrl.trigger(entity.id, entity.showAnimation, entityContainer, this.gridSize);
        }
      }

      // Si cambia el ajuste highlightInDarkness, mover el contenedor a la capa adecuada
      const defaultParent = this.playfieldLayer || this;
      const targetParent = (entity.highlightInDarkness && this.highlightLayer) ? this.highlightLayer : defaultParent;
      if (entityContainer.parent !== targetParent) {
        if (entityContainer.parent) {
          entityContainer.parent.removeChild(entityContainer);
        }
        targetParent.addChild(entityContainer);
      }

      // Opacidad configurable combinada con visibilidad para jugadores
      const entityOpacity = typeof entity.opacity === 'number' ? entity.opacity : 1.0;
      (entityContainer as any)._entityOpacity = entityOpacity;

      const deathMult = this.deathFadeMap.get(entity.id) ?? 1.0;
      if (this.isMaster && !isPlayerPreview) {
        const baseAlpha = (entity.visibleToPlayers ? 1.0 : 0.45) * entityOpacity;
        (entityContainer as any)._baseAlpha = baseAlpha;
        entityContainer.alpha = baseAlpha * deathMult;
        entityContainer.visible = true;
      } else {
        const fade = this.fadeMap.get(entity.id);
        const f = fade ? fade.current : 1.0;
        const baseAlpha = entityOpacity * f;
        (entityContainer as any)._baseAlpha = baseAlpha;
        entityContainer.alpha = baseAlpha * deathMult;
        entityContainer.visible = f > 0.001;
      }

      this.updateEntityVisuals(entityContainer, entity, selectedIds.includes(entity.id), isPlayerPreview);
    }

    // Eliminar entidades que ya no existan o se hayan ocultado completamente
    for (const [id, container] of this.containerMap.entries()) {
      if (!currentIds.has(id)) {
        let fade = this.fadeMap.get(id);
        if (!this.isMaster) {
          if (!fade) {
            fade = { current: 1.0, target: 0.0 };
            this.fadeMap.set(id, fade);
          } else {
            fade.target = 0.0;
          }
          if (fade.current > 0.001) {
            continue; // Mantener contenedor visible mientras se desvanece
          }
        }
        videoManager.unregisterActiveEntityVideo(id);
        if (container.parent) {
          container.parent.removeChild(container);
        } else {
          this.removeChild(container);
        }
        container.destroy({ children: true });
        this.containerMap.delete(id);
        this.statusTintMap.delete(id);
        this.attackRecoilMap.delete(id);
        tokenFootprintRegistry.deleteEntityFootprint(id);
        this.destroyStatusOverlay(id);
        this.fadeMap.delete(id);
        this.showAnimCtrl.stop(id);
      }
    }
  }

  private updateEntityVisuals(container: Container, entity: Entity, isSelected: boolean, isPlayerPreview = false) {
    const sprite = container.getChildByLabel('sprite') as Sprite;
    const ring = container.getChildByLabel('ring') as Graphics;
    const nameText = container.getChildByLabel('name') as Text;

    if (nameText) {
      nameText.text = entity.name;
    }

    if (!sprite || !ring) return;

    const sx = Math.max(0.001, Math.abs(entity.scaleX || 1));
    const sy = Math.max(0.001, Math.abs(entity.scaleY || 1));
    const invSx = 1 / sx;
    const invSy = 1 / sy;
    const cameraZoom = this.cameraZoom > 0 ? this.cameraZoom : 1.0;
    const gridSize = this.gridSize > 0 ? this.gridSize : 70;

    if (entity.type === 'token' && sprite.texture && sprite.texture !== Texture.EMPTY) {
      const baseW = sprite.width;
      const baseH = sprite.height;
      if (baseW > 0 && baseH > 0) {
        tokenFootprintRegistry.setEntityFootprint(entity.id, {
          width: baseW * sx,
          height: baseH * sy,
          baseWidth: baseW,
          baseHeight: baseH,
          scaleX: entity.scaleX,
          scaleY: entity.scaleY
        });
        if (entity.assetId) {
          tokenFootprintRegistry.setAssetDimensions(entity.assetId, baseW, baseH);
        }
      }
    }

    ring.clear();
    const radius = Math.max(25, (sprite.width || 50) / 2);
    const worldRadius = radius * sx;

    if (sprite) {
      const activeStatusTint = this.statusTintMap.get(entity.id);
      if (activeStatusTint !== undefined) {
        sprite.tint = activeStatusTint;
      }
    }

    // 1. Filtros visuales (Tono, saturación y brillo)
    if (entity.filters) {
      const { hue = 0, saturation = 1, brightness = 1 } = entity.filters;
      if (hue !== 0 || saturation !== 1 || brightness !== 1) {
        let cmf = (sprite as any)._cmf as ColorMatrixFilter;
        if (!cmf) {
          cmf = new ColorMatrixFilter();
          (sprite as any)._cmf = cmf;
        }
        cmf.reset();
        if (hue !== 0) cmf.hue(hue, false);
        if (saturation !== 1) cmf.saturate(saturation, false);
        if (brightness !== 1) cmf.brightness(brightness, false);
        sprite.filters = [cmf];
      } else {
        sprite.filters = null;
      }
    } else {
      sprite.filters = null;
    }

    // 2. Si es token, dibujar anillo según bando si está activado
    if (entity.type === 'token') {
      const showRing = entity.showRing !== undefined
        ? entity.showRing
        : (entity.side === 'jugador' || entity.side === 'enemigo');

      if (showRing) {
        const sideColor = this.getSideColor(entity.side);
        const sideStroke = Math.max(1.5, (3 / cameraZoom) * invSx);
        const sideOffset = (2 / cameraZoom) * invSx;
        ring.circle(0, 0, radius + sideOffset);
        ring.stroke({ width: sideStroke, color: sideColor, alpha: 0.9 });
      }
    }

    // 2.b. Resaltado en el mapa al pasar el ratón por su tarjeta en el panel DTP (solo máster)
    if (this.isMaster && !isPlayerPreview && this.hoveredEntityId === entity.id) {
      const outerStroke = Math.max(4, (10 / cameraZoom) * invSx);
      const innerStroke = Math.max(2, (4 / cameraZoom) * invSx);
      const hoverOffset = (6 / cameraZoom) * invSx;
      ring.circle(0, 0, radius + hoverOffset);
      ring.stroke({ width: outerStroke, color: 0xfbbf24, alpha: 0.38 });
      ring.circle(0, 0, radius + hoverOffset);
      ring.stroke({ width: innerStroke, color: 0xfef08a, alpha: 1.0 });
    }

    // 3. Gestión de estados para tokens (borde rojo sutil y píldoras en capa dedicada por encima de efectos)
    let statusesContainer = this.statusOverlayMap.get(entity.id)
      ?? (container.getChildByLabel('statuses') as Container | null);
    if (!statusesContainer || statusesContainer.destroyed) {
      statusesContainer = new Container();
      statusesContainer.label = this.statusPillsLayer ? `statuses_${entity.id}` : 'statuses';
      this.statusOverlayMap.set(entity.id, statusesContainer);
      if (this.statusPillsLayer) {
        this.statusPillsLayer.addChild(statusesContainer);
      } else {
        container.addChild(statusesContainer);
      }
    } else {
      this.statusOverlayMap.set(entity.id, statusesContainer);
      const expectedParent = this.statusPillsLayer || container;
      if (statusesContainer.parent !== expectedParent) {
        if (statusesContainer.parent) {
          statusesContainer.parent.removeChild(statusesContainer);
        }
        expectedParent.addChild(statusesContainer);
      }
    }

    if (entity.type === 'token') {
      const isPlayerView = !this.isMaster || isPlayerPreview;
      const allStatuses = Array.isArray(entity.statuses) ? entity.statuses : [];
      const visibleStatuses = allStatuses.filter((s) => !isPlayerView || s.visibleToPlayers !== false);

      if (visibleStatuses.length > 0) {
        // Borde rojo sutil alrededor del token (~3px en pantalla, independiente de la escala del token)
        const redStroke = Math.max(1.5, (3 / cameraZoom) * invSx);
        const redOffset = (3.5 / cameraZoom) * invSx;
        ring.circle(0, 0, radius + redOffset);
        ring.stroke({ width: redStroke, color: 0xef4444, alpha: 0.9 });
      }

      if (visibleStatuses.length > 0) {
        const isCentered = this.tokenStatusPosition !== 'above';
        (statusesContainer as any)._hasVisibleStatuses = true;

        if (this.statusPillsLayer) {
          const gap = Math.max(6, 8 / cameraZoom);
          const worldDy = worldRadius + gap;
          (statusesContainer as any)._worldOffsetY = isCentered ? 0 : -worldDy;
          this.syncStatusOverlayTransform(entity.id, container);
        } else {
          statusesContainer.visible = true;
          statusesContainer.rotation = -entity.rotation;
          statusesContainer.scale.x = (entity.scaleX < 0 ? -1 : 1) * invSx;
          statusesContainer.scale.y = (entity.scaleY < 0 ? -1 : 1) * invSy;

          if (isCentered) {
            statusesContainer.x = 0;
            statusesContainer.y = 0;
          } else {
            // Modo "Arriba del token": sobre el borde superior en el espacio del mundo
            const gap = Math.max(6, 8 / cameraZoom);
            const worldDy = worldRadius + gap;
            const rot = entity.rotation;
            const cosR = Math.cos(rot);
            const sinR = Math.sin(rot);
            statusesContainer.x = (-worldDy * sinR) / entity.scaleX;
            statusesContainer.y = (-worldDy * cosR) / entity.scaleY;
          }
        }

        // Píldoras ~20 % más compactas para no tapar el token ni la animación, manteniendo legibilidad a 100 % y TV
        const targetTextHeight = isCentered
          ? Math.max(10.5 / cameraZoom, 0.19 * gridSize)
          : Math.max(8.5 / cameraZoom, 0.13 * gridSize);
        const fontSize = Math.round(targetTextHeight);
        const pillPadX = Math.max(3, Math.round(fontSize * (isCentered ? 0.36 : 0.34)));
        const pillPadY = Math.max(2, Math.round(fontSize * (isCentered ? 0.19 : 0.16)));
        const strokeW = Math.max(isCentered ? 1.2 : 0.9, Math.round(((isCentered ? 1.6 : 1.0) / cameraZoom) * 10) / 10);
        const cornerRadius = Math.max(3, Math.round(fontSize * 0.34));

        type CachedStatusPill = {
          badgeItem: Container;
          bg: Graphics;
          text: Text;
          lastKey: string;
          width: number;
          height: number;
        };

        let pillPool = (statusesContainer as any)._pillPool as CachedStatusPill[] | undefined;
        if (!pillPool) {
          pillPool = [];
          (statusesContainer as any)._pillPool = pillPool;
        }

        // En modo centrado sobre el token: máximo 3 niveles (el 3.º agrega "+N" si hay 4 o más estados)
        const MAX_CENTER_PILLS = 3;
        const displayedStatuses =
          isCentered && visibleStatuses.length > MAX_CENTER_PILLS
            ? visibleStatuses.slice(0, MAX_CENTER_PILLS)
            : visibleStatuses;
        const extraStatusesCount =
          isCentered && visibleStatuses.length > MAX_CENTER_PILLS
            ? visibleStatuses.length - MAX_CENTER_PILLS
            : 0;

        const activePills: CachedStatusPill[] = [];
        for (let i = 0; i < displayedStatuses.length; i++) {
          const s = displayedStatuses[i];
          const abbrev = STATUS_ABBREVIATIONS[s.type] || (s.type.length > 4 ? s.type.slice(0, 4) : s.type);
          const turnsText = s.turnsRemaining !== null ? s.turnsRemaining : '∞';
          const isOverflowSlot = isCentered && i === MAX_CENTER_PILLS - 1 && extraStatusesCount > 0;
          const label = isOverflowSlot ? `${abbrev} +${extraStatusesCount}` : `${abbrev} ${turnsText}`;
          const fillColor = getStatusFillColor(s.type);
          const textColor = getStatusTextColor(s.type);
          const pillAlpha =
            this.isMaster && !isPlayerPreview && s.visibleToPlayers === false ? 0.55 : 1.0;

          const pillKey = `${this.tokenStatusPosition}|${label}|${fontSize}|${fillColor}|${textColor}|${strokeW}|${pillAlpha}`;

          let pill = pillPool[i];
          if (!pill) {
            const badgeItem = new Container();
            const bg = new Graphics();
            const text = new Text({
              text: label,
              style: new TextStyle({
                fontFamily: 'system-ui, -apple-system, sans-serif',
                fontSize,
                fontWeight: 'bold',
                fill: textColor,
                align: 'center'
              })
            });
            badgeItem.addChild(bg);
            badgeItem.addChild(text);
            statusesContainer.addChild(badgeItem);
            pill = { badgeItem, bg, text, lastKey: '', width: 0, height: 0 };
            pillPool.push(pill);
          }

          pill.badgeItem.visible = true;

          if (pill.lastKey !== pillKey) {
            pill.lastKey = pillKey;
            if (pill.text.text !== label) {
              pill.text.text = label;
            }
            if (pill.text.style.fontSize !== fontSize) {
              pill.text.style.fontSize = fontSize;
            }
            if (pill.text.style.fill !== textColor) {
              pill.text.style.fill = textColor;
            }

            const measuredW = typeof document !== 'undefined' ? pill.text.width : label.length * (fontSize * 0.6);
            const measuredH = typeof document !== 'undefined' ? pill.text.height : fontSize * 1.2;
            const pillW = Math.round(measuredW + pillPadX * 2);
            const pillH = Math.round(measuredH + pillPadY * 2);

            pill.bg.clear();
            pill.bg.roundRect(0, 0, pillW, pillH, cornerRadius);
            pill.bg.fill({ color: fillColor, alpha: isCentered ? 0.94 : 0.92 });
            pill.bg.stroke({ width: strokeW, color: 0xffffff, alpha: isCentered ? 0.9 : 0.55 });

            pill.text.x = Math.round((pillW - measuredW) / 2);
            pill.text.y = Math.round((pillH - measuredH) / 2);
            pill.badgeItem.alpha = pillAlpha;
            (pill.badgeItem as any)._fillColor = fillColor;
            (pill.bg as any)._fillColor = fillColor;

            pill.width = pillW;
            pill.height = pillH;
          }

          activePills.push(pill);
        }

        // Ocultar píldoras sobrantes del pool sin destruir ni filtrar texturas GPU
        for (let i = displayedStatuses.length; i < pillPool.length; i++) {
          pillPool[i].badgeItem.visible = false;
        }

        if (isCentered) {
          // 3 niveles dentro del cuadrado del token de ARRIBA ABAJO (orden de llegada):
          // Nivel 1 (index 0): tercio superior, pegado al borde superior
          // Nivel 2 (index 1): tercio del medio (centrado)
          // Nivel 3 (index 2, o "+N" desde el 4.º): tercio inferior, pegado al borde inferior
          const halfBox = Math.max(worldRadius, gridSize * 0.5 * sy);
          const edgeInset = 1;
          const minGap = 2;

          const p0 = activePills[0];
          const p1 = activePills[1];
          const p2 = activePills[2];

          const yMid = p1 ? -Math.round(p1.height / 2) : 0;
          let yTop = Math.round(-halfBox + edgeInset);
          if (p1 && yTop + p0.height + minGap > yMid) {
            yTop = yMid - p0.height - minGap;
          }

          p0.badgeItem.x = -Math.round(p0.width / 2);
          p0.badgeItem.y = yTop;

          if (p1) {
            p1.badgeItem.x = -Math.round(p1.width / 2);
            p1.badgeItem.y = yMid;
          }

          if (p2) {
            let yBot = Math.round(halfBox - p2.height - edgeInset);
            if (p1 && yBot < yMid + p1.height + minGap) {
              yBot = yMid + p1.height + minGap;
            }
            p2.badgeItem.x = -Math.round(p2.width / 2);
            p2.badgeItem.y = yBot;
          }
        } else {
          // Modo "Arriba del token": respeta el apilado encima del borde superior
          const rows: CachedStatusPill[][] =
            activePills.length >= 3
              ? [
                  activePills.slice(0, Math.ceil(activePills.length / 2)),
                  activePills.slice(Math.ceil(activePills.length / 2))
                ]
              : [activePills];

          const gapX = Math.max(3, Math.round(fontSize * 0.25));
          const gapY = Math.max(3, Math.round(fontSize * 0.22));
          const rowHeights = rows.map((r) => Math.max(...r.map((p) => p.height)));
          const totalHeight = rowHeights.reduce((a, b) => a + b, 0) + gapY * (rows.length - 1);

          let curY = -totalHeight;
          for (let rIdx = 0; rIdx < rows.length; rIdx++) {
            const row = rows[rIdx];
            const rowW = row.reduce((acc, p) => acc + p.width, 0) + gapX * (row.length - 1);
            let curX = -Math.round(rowW / 2);
            const rowH = rowHeights[rIdx];

            for (const pill of row) {
              pill.badgeItem.x = curX;
              pill.badgeItem.y = curY + Math.round((rowH - pill.height) / 2);
              curX += pill.width + gapX;
            }
            curY += rowH + gapY;
          }
        }
      } else {
        (statusesContainer as any)._hasVisibleStatuses = false;
        statusesContainer.visible = false;
      }
    } else {
      (statusesContainer as any)._hasVisibleStatuses = false;
      statusesContainer.visible = false;
    }

    // Indicador visual de selección en máster
    if (this.isMaster && isSelected) {
      const selStroke = Math.max(1.5, (2.5 / cameraZoom) * invSx);
      const selOffset = (6 / cameraZoom) * invSx;
      ring.circle(0, 0, radius + selOffset);
      ring.stroke({ width: selStroke, color: 0x38bdf8, alpha: 0.95 });
    }

    // Indicador visual de candado (bloqueado) o de oculto en máster
    if (this.isMaster) {
      if (entity.locked) {
        const lockR = (5 / cameraZoom) * invSx;
        const lockOff = (5 / cameraZoom) * invSx;
        ring.circle(radius - lockOff, -radius + lockOff, lockR);
        ring.fill({ color: 0xff4444, alpha: 1.0 });
        ring.stroke({ width: Math.max(1, (1 / cameraZoom) * invSx), color: 0x000000 });
      }
      if (!entity.visibleToPlayers) {
        ring.circle(0, 0, radius + (1 / cameraZoom) * invSx);
        ring.stroke({ width: Math.max(1, (1.5 / cameraZoom) * invSx), color: 0x94a3b8, alpha: 0.7 });
      }
      if (entity.side === 'jugador' && entity.vision?.active) {
        const visR = (4 / cameraZoom) * invSx;
        const visOff = (5 / cameraZoom) * invSx;
        ring.circle(-radius + visOff, -radius + visOff, visR);
        ring.fill({ color: 0x38bdf8 });
        ring.stroke({ width: Math.max(1, (1 / cameraZoom) * invSx), color: 0x0284c7 });
      }
    }

    if (nameText) {
      if (nameText.text !== entity.name) {
        nameText.text = entity.name;
      }
      let showName = entity.type === 'token';
      if (entity.hideName) {
        showName = false;
      } else if (this.tokenNameVisibility === 'none') {
        showName = false;
      } else if (this.tokenNameVisibility === 'master_only') {
        showName = !(!this.isMaster || isPlayerPreview);
      } else if (this.tokenNameVisibility === 'all') {
        showName = true;
      }
      nameText.visible = showName;

      if (showName) {
        nameText.rotation = -entity.rotation;
        nameText.scale.x = (entity.scaleX < 0 ? -1 : 1) * invSx;
        nameText.scale.y = (entity.scaleY < 0 ? -1 : 1) * invSy;

        // Situar el nombre debajo del token en el espacio del mundo
        const nameGap = Math.max(5, 6 / cameraZoom);
        const worldDy = worldRadius + nameGap;
        const rot = entity.rotation;
        const cosR = Math.cos(rot);
        const sinR = Math.sin(rot);
        nameText.x = (worldDy * sinR) / entity.scaleX;
        nameText.y = (worldDy * cosR) / entity.scaleY;

        const roundedNameFontSize = Math.round(Math.max(11 / cameraZoom, 0.18 * gridSize));
        const strokeWidth = Math.round(Math.max(2, 3 / cameraZoom) * 10) / 10;
        if (nameText.style.fontSize !== roundedNameFontSize) {
          nameText.style.fontSize = roundedNameFontSize;
        }
        if ((nameText as any)._lastStrokeWidth !== strokeWidth) {
          (nameText as any)._lastStrokeWidth = strokeWidth;
          nameText.style.stroke = { color: '#000000', width: strokeWidth };
        }
      }
    }
  }

  /**
   * Bucle de animación ejecutado en el Pixi ticker para rotación, temblor, vaivén y GIF sincronizado.
   */
  public animate(deltaSeconds: number, gridSize: number) {
    this.animTime += deltaSeconds;
    this.showAnimCtrl.tick(deltaSeconds);
    const now = Date.now();
    const effectiveGrid = gridSize > 0 ? gridSize : 70;

    for (const [id, container] of this.containerMap.entries()) {
      // 1. Frame sincronizado de GIF (respeta pausa desde panel Rendimiento / Modo ligero)
      const gifData = (container as any)._gifData as AnimatedGifData | undefined;
      const sprite = container.getChildByLabel('sprite') as Sprite;
      if (gifData && sprite && gifData.textures.length > 0 && !videoManager.isEntityVideoPaused(id)) {
        sprite.texture = getFrameTextureForTime(gifData, now);
      }

      // 2. Animaciones físicas
      const anim = (container as any)._animations as EntityAnimations | undefined;
      const baseX = Number.isFinite((container as any)._baseX) ? (container as any)._baseX : container.x;
      const baseY = Number.isFinite((container as any)._baseY) ? (container as any)._baseY : container.y;
      const baseRot = Number.isFinite((container as any)._baseRotation) ? (container as any)._baseRotation : 0;

      let offsetX = 0;
      let offsetY = 0;
      let extraRot = 0;

      const pivot = anim?.pivot || 'center';
      const spriteW = sprite ? sprite.width || effectiveGrid : effectiveGrid;
      const spriteH = sprite ? sprite.height || effectiveGrid : effectiveGrid;

      if (anim) {
        // Rotación continua
        if (anim.rotation?.enabled) {
          const dirMultiplier = anim.rotation.direction === 'ccw' ? -1 : 1;
          const vps = anim.rotation.speed ?? 0.2;
          const rotSpeed = vps * (Math.PI * 2) * dirMultiplier;
          const elapsed = anim.rotation.startTime && anim.rotation.startTime > 0
            ? (Date.now() - anim.rotation.startTime) / 1000
            : this.animTime;
          extraRot += elapsed * rotSpeed;
        }

        // Temblor / Shake
        if (anim.shake?.enabled) {
          const intensity = anim.shake.intensity ?? 4;
          const freq = (anim.shake.speed ?? 5) * 8;
          offsetX += Math.sin(this.animTime * freq) * intensity;
          offsetY += Math.cos(this.animTime * freq * 1.3) * intensity;
        }

        // Vaivén / Sway
        if (anim.sway?.enabled) {
          if (anim.sway.mode === 'pendulum') {
            const angleDeg = typeof anim.sway.angle === 'number' && Number.isFinite(anim.sway.angle)
              ? anim.sway.angle
              : 30;
            const angleRad = (angleDeg * Math.PI) / 180;
            const swaySpeed = typeof anim.sway.speed === 'number' && Number.isFinite(anim.sway.speed)
              ? anim.sway.speed
              : 2;
            const pendulumRot = Math.sin(this.animTime * swaySpeed) * angleRad;
            extraRot += pendulumRot;
          } else {
            // Desplazar (modo por defecto)
            const distSquares = typeof anim.sway.distanceInSquares === 'number' && Number.isFinite(anim.sway.distanceInSquares)
              ? anim.sway.distanceInSquares
              : 1;
            const distPx = distSquares * effectiveGrid;

            // Dirección: soportar número (grados) o string 'horizontal' / 'vertical'
            let dirDeg = 0;
            if (typeof anim.sway.direction === 'number' && Number.isFinite(anim.sway.direction)) {
              dirDeg = anim.sway.direction;
            } else if (typeof (anim.sway as any).direction === 'string') {
              dirDeg = (anim.sway as any).direction.toLowerCase() === 'vertical' ? 90 : 0;
            }
            const dirRad = (dirDeg * Math.PI) / 180;

            const swaySpeed = typeof anim.sway.speed === 'number' && Number.isFinite(anim.sway.speed)
              ? anim.sway.speed
              : 2;
            const swayOffset = Math.sin(this.animTime * swaySpeed) * distPx;

            if (Number.isFinite(swayOffset)) {
              offsetX += Math.cos(dirRad) * swayOffset;
              offsetY += Math.sin(dirRad) * swayOffset;
            }
          }
        }
      }

      const transformed = computePivotTransform(
        baseX,
        baseY,
        baseRot,
        extraRot,
        spriteW,
        spriteH,
        pivot
      );

      const recoil = this.attackRecoilMap.get(id);
      container.x = transformed.x + offsetX + (recoil?.x ?? 0);
      container.y = transformed.y + offsetY + (recoil?.y ?? 0);
      container.rotation = transformed.rotation;

      const showT = this.showAnimCtrl.getTransform(container.label);
      const baseScaleX = (container as any)._baseScaleX ?? container.scale.x;
      const baseScaleY = (container as any)._baseScaleY ?? container.scale.y;
      if (showT) {
        container.y += showT.yOffset;
        container.scale.set(baseScaleX * showT.scaleXMult, baseScaleY * showT.scaleYMult);
        if (this.isMaster || showT.alphaMult < 1.0) {
          container.alpha = ((container as any)._entityOpacity ?? 1.0) * showT.alphaMult;
        }
      } else if (baseScaleX !== undefined && baseScaleY !== undefined) {
        container.scale.set(baseScaleX, baseScaleY);
      }

      // Mantener sincronizada la capa de píldoras por encima de StatusEffectsLayer
      this.syncStatusOverlayTransform(id, container);
    }
  }

  private getSideColor(side?: TokenSide): number {
    switch (side) {
      case 'enemigo':
        return 0xef4444;
      case 'neutral':
        return 0xeab308;
      case 'jugador':
      default:
        return 0x10b981;
    }
  }

  public getEntityBounds(entityId: string): { width: number; height: number; radius: number } | null {
    const container = this.containerMap.get(entityId);
    if (!container) return null;
    const sprite = container.getChildByLabel('sprite') as Sprite;
    if (!sprite) return null;

    const w = sprite.width || 70;
    const h = sprite.height || 70;
    return {
      width: w,
      height: h,
      radius: Math.max(w, h) / 2
    };
  }

  public reloadAsset(assetId?: string) {
    for (const container of this.containerMap.values()) {
      const c = container as any;
      if (!assetId || c._loadedAssetId === assetId) {
        c._loadedAssetId = null;
        c._loadedCkKey = null;
        c._gifData = null;
        const sp = container.getChildByLabel('sprite') as Sprite;
        if (sp) {
          sp.texture = Texture.EMPTY;
        }
      }
    }
  }
}
