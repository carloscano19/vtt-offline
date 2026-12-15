import { Container, Graphics, Sprite, Text, Texture, ColorMatrixFilter } from 'pixi.js';
import { Entity, EntityAnimations, computePivotTransform } from '../../types/entity';
import { getTextureForAsset, getGifDataForAsset, isAssetPlayingVideo } from '../utils/textureCache';
import { getFrameTextureForTime, AnimatedGifData } from '../../modules/media/gifDecoder';
import { videoManager } from '../../modules/media/videoManager';

export const MISSING_MAP_PLACEHOLDER_ZINDEX = -10000;

export class MapsLayer extends Container {
  private isMaster: boolean;
  private spriteMap: Map<string, Sprite> = new Map();
  private placeholderMap: Map<string, Container> = new Map();
  private animTime = 0;

  constructor(isMaster: boolean) {
    super();
    this.isMaster = isMaster;
    this.sortableChildren = true;
  }

  private removeMissingPlaceholder(entityId: string): void {
    const ph = this.placeholderMap.get(entityId);
    if (!ph) return;
    this.removeChild(ph);
    try {
      ph.destroy({ children: true });
    } catch {
      // ignore
    }
    this.placeholderMap.delete(entityId);
  }

  /**
   * Dibuja un placeholder SIN relleno (solo contorno discontinuo y aviso "Imagen no disponible: <nombre>")
   * siempre por debajo de todos los demás mapas (`zIndex = -10000`) para no tapar nada.
   */
  public showMissingPlaceholder(entity: Entity): Container {
    this.removeMissingPlaceholder(entity.id);

    const w = Math.max(
      140,
      ((entity.mapData?.gridWidth ?? 10) * (entity.mapData?.pixelsPerGrid ?? 70)) *
        Math.abs(entity.scaleX || 1)
    );
    const h = Math.max(
      140,
      ((entity.mapData?.gridHeight ?? 10) * (entity.mapData?.pixelsPerGrid ?? 70)) *
        Math.abs(entity.scaleY || 1)
    );

    const container = new Container();
    container.label = `missing_map_${entity.id}`;
    container.x = entity.x;
    container.y = entity.y;
    container.rotation = entity.rotation || 0;
    container.zIndex = MISSING_MAP_PLACEHOLDER_ZINDEX;

    // Contorno discontinuo SIN relleno (transparente por dentro)
    const border = new Graphics();
    const dash = 14;
    const gap = 10;
    const drawDashedEdge = (x0: number, y0: number, x1: number, y1: number) => {
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len <= 0) return;
      const ux = (x1 - x0) / len;
      const uy = (y1 - y0) / len;
      let t = 0;
      while (t < len) {
        const tEnd = Math.min(len, t + dash);
        border.moveTo(x0 + ux * t, y0 + uy * t);
        border.lineTo(x0 + ux * tEnd, y0 + uy * tEnd);
        t += dash + gap;
      }
    };
    drawDashedEdge(0, 0, w, 0);
    drawDashedEdge(w, 0, w, h);
    drawDashedEdge(w, h, 0, h);
    drawDashedEdge(0, h, 0, 0);
    border.stroke({ color: 0x94a3b8, width: 2.5, alpha: 0.78 });
    container.addChild(border);

    const label = new Text({
      text: `Imagen no disponible: ${entity.name || 'Mapa'}`,
      style: {
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: 16,
        fontWeight: '600',
        fill: '#cbd5e1',
        stroke: { color: '#0f172a', width: 3 },
        align: 'center'
      }
    });
    label.anchor.set(0.5);
    label.x = w / 2;
    label.y = h / 2;
    container.addChild(label);

    (container as unknown as { _hasFill?: boolean; _labelText?: string })._hasFill = false;
    (container as unknown as { _labelText?: string })._labelText = label.text;

    this.placeholderMap.set(entity.id, container);
    this.addChild(container);
    return container;
  }

  public getMissingPlaceholder(id: string): Container | undefined {
    return this.placeholderMap.get(id);
  }

  public async syncEntities(entities: Entity[]) {
    const mapEntities = entities.filter((e) => e.type === 'map');
    const currentIds = new Set<string>();

    for (const entity of mapEntities) {
      if (!this.isMaster && !entity.visibleToPlayers) {
        continue;
      }

      currentIds.add(entity.id);
      let sprite = this.spriteMap.get(entity.id);

      if (!sprite) {
        sprite = new Sprite(Texture.EMPTY);
        sprite.label = entity.id;
        this.spriteMap.set(entity.id, sprite);
        this.addChild(sprite);
      }

      // Guardar metadatos para animaciones y filtros
      (sprite as any)._baseX = entity.x;
      (sprite as any)._baseY = entity.y;
      (sprite as any)._baseRotation = entity.rotation;
      (sprite as any)._animations = entity.animations;

      // Carga asíncrona de textura si aún no se ha cargado o si cambió el assetId o chromaKey
      const currentLoadedAssetId = (sprite as any)._loadedAssetId;
      const ck = entity.chromaKey;
      const currentCkKey = ck && ck.enabled ? `ck_${ck.color}_${ck.tolerance}` : 'no_ck';
      const prevCkKey = (sprite as any)._loadedCkKey;

      const needsReload =
        entity.assetId &&
        (sprite.texture === Texture.EMPTY ||
          currentLoadedAssetId !== entity.assetId ||
          prevCkKey !== currentCkKey);

      if (!entity.assetId) {
        videoManager.unregisterActiveEntityVideo(entity.id);
        this.showMissingPlaceholder(entity);
      } else if (needsReload) {
        const targetAssetId = entity.assetId;
        (sprite as any)._loadedAssetId = targetAssetId;
        (sprite as any)._loadedCkKey = currentCkKey;

        getGifDataForAsset(targetAssetId, ck).then((gifData) => {
          if (gifData && sprite && !sprite.destroyed) {
            (sprite as any)._gifData = gifData;
            if (gifData.textures.length > 1) {
              videoManager.registerActiveEntityVideo(entity.id, targetAssetId);
            }
          }
        });

        const applyMapSpriteScale = (targetSprite: Sprite, ent: Entity) => {
          const texW =
            targetSprite.texture && targetSprite.texture !== Texture.EMPTY
              ? targetSprite.texture.width
              : 0;
          const texH =
            targetSprite.texture && targetSprite.texture !== Texture.EMPTY
              ? targetSprite.texture.height
              : 0;
          if (
            ent.mapData &&
            ent.mapData.gridWidth > 0 &&
            ent.mapData.gridHeight > 0 &&
            ent.mapData.pixelsPerGrid > 0 &&
            texW > 0 &&
            texH > 0
          ) {
            const targetW = ent.mapData.gridWidth * ent.mapData.pixelsPerGrid;
            const targetH = ent.mapData.gridHeight * ent.mapData.pixelsPerGrid;
            targetSprite.scale.set(
              (targetW / texW) * ent.scaleX,
              (targetH / texH) * ent.scaleY
            );
          } else {
            targetSprite.scale.set(ent.scaleX, ent.scaleY);
          }
        };

        getTextureForAsset(targetAssetId, ck).then((tex) => {
          if (!sprite || sprite.destroyed) return;
          if (tex) {
            this.removeMissingPlaceholder(entity.id);
            sprite.texture = tex;
            sprite.visible = true;
            applyMapSpriteScale(sprite, entity);
            videoManager.syncActiveEntityVideo(entity.id, isAssetPlayingVideo(targetAssetId), targetAssetId);
          } else {
            sprite.visible = false;
            this.showMissingPlaceholder(entity);
          }
        });
      }

      // Filtros visuales (tono, saturación, brillo)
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

      // Actualizar transformaciones espaciales en el mundo (ajustando tamaño exacto a gridWidth × pixelsPerGrid)
      sprite.x = entity.x;
      sprite.y = entity.y;
      sprite.rotation = entity.rotation;
      const loadedTexW =
        sprite.texture && sprite.texture !== Texture.EMPTY ? sprite.texture.width : 0;
      const loadedTexH =
        sprite.texture && sprite.texture !== Texture.EMPTY ? sprite.texture.height : 0;
      if (
        entity.mapData &&
        entity.mapData.gridWidth > 0 &&
        entity.mapData.gridHeight > 0 &&
        entity.mapData.pixelsPerGrid > 0 &&
        loadedTexW > 0 &&
        loadedTexH > 0
      ) {
        const expectedW = entity.mapData.gridWidth * entity.mapData.pixelsPerGrid;
        const expectedH = entity.mapData.gridHeight * entity.mapData.pixelsPerGrid;
        sprite.scale.set(
          (expectedW / loadedTexW) * entity.scaleX,
          (expectedH / loadedTexH) * entity.scaleY
        );
      } else {
        sprite.scale.set(entity.scaleX, entity.scaleY);
      }
      sprite.zIndex = entity.zIndex ?? 0;

      // Opacidad configurable combinada con visibilidad para jugadores en la vista del máster
      const entityOpacity = typeof entity.opacity === 'number' ? entity.opacity : 1.0;
      if (this.isMaster) {
        sprite.alpha = (entity.visibleToPlayers ? 1.0 : 0.45) * entityOpacity;
      } else {
        sprite.alpha = entityOpacity;
      }
    }

    // Eliminar sprites y placeholders que ya no existan o se hayan ocultado
    for (const [id, sprite] of this.spriteMap.entries()) {
      if (!currentIds.has(id)) {
        videoManager.unregisterActiveEntityVideo(id);
        this.removeMissingPlaceholder(id);
        this.removeChild(sprite);
        sprite.destroy();
        this.spriteMap.delete(id);
      }
    }
  }

  public animate(deltaSeconds: number, gridSize: number) {
    this.animTime += deltaSeconds;
    const now = Date.now();
    const effectiveGrid = gridSize > 0 ? gridSize : 70;

    for (const [id, sprite] of this.spriteMap.entries()) {
      // 1. Frame sincronizado de GIF (respeta pausa desde panel Rendimiento / Modo ligero)
      const gifData = (sprite as any)._gifData as AnimatedGifData | undefined;
      if (gifData && gifData.textures.length > 0 && !videoManager.isEntityVideoPaused(id)) {
        sprite.texture = getFrameTextureForTime(gifData, now);
      }

      // 2. Animaciones físicas
      const anim = (sprite as any)._animations as EntityAnimations | undefined;
      const baseX = Number.isFinite((sprite as any)._baseX) ? (sprite as any)._baseX : sprite.x;
      const baseY = Number.isFinite((sprite as any)._baseY) ? (sprite as any)._baseY : sprite.y;
      const baseRot = Number.isFinite((sprite as any)._baseRotation) ? (sprite as any)._baseRotation : 0;

      let offsetX = 0;
      let offsetY = 0;
      let extraRot = 0;

      const pivot = anim?.pivot || 'center';
      const mapW = sprite.width || effectiveGrid;
      const mapH = sprite.height || effectiveGrid;

      if (anim) {
        if (anim.rotation?.enabled) {
          const dirMultiplier = anim.rotation.direction === 'ccw' ? -1 : 1;
          const vps = anim.rotation.speed ?? 0.2;
          const rotSpeed = vps * (Math.PI * 2) * dirMultiplier;
          const elapsed = anim.rotation.startTime && anim.rotation.startTime > 0
            ? (Date.now() - anim.rotation.startTime) / 1000
            : this.animTime;
          extraRot += elapsed * rotSpeed;
        }

        if (anim.shake?.enabled) {
          const intensity = anim.shake.intensity ?? 4;
          const freq = (anim.shake.speed ?? 5) * 8;
          offsetX += Math.sin(this.animTime * freq) * intensity;
          offsetY += Math.cos(this.animTime * freq * 1.3) * intensity;
        }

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
            const distSquares = typeof anim.sway.distanceInSquares === 'number' && Number.isFinite(anim.sway.distanceInSquares)
              ? anim.sway.distanceInSquares
              : 1;
            const distPx = distSquares * effectiveGrid;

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
        mapW,
        mapH,
        pivot
      );

      sprite.x = transformed.x + offsetX;
      sprite.y = transformed.y + offsetY;
      sprite.rotation = transformed.rotation;
    }
  }

  public getMapSprite(id: string): Sprite | undefined {
    return this.spriteMap.get(id);
  }

  public reloadAsset(assetId?: string) {
    for (const sprite of this.spriteMap.values()) {
      const s = sprite as any;
      if (!assetId || s._loadedAssetId === assetId) {
        s._loadedAssetId = null;
        s._loadedCkKey = null;
        s._gifData = null;
        sprite.texture = Texture.EMPTY;
      }
    }
  }
}
