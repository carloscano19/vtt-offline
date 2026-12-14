import { Container, Graphics, Sprite, Texture, ColorMatrixFilter } from 'pixi.js';
import { Entity, EffectConfig, EffectPresetId, Point2D, ShowAnimationType } from '../../types/entity';
import { CameraState, ExploredMultiPolygon } from '../../types/game';
import { getTextureForAsset, getGifDataForAsset, getCachedTexture, isAssetPlayingVideo } from '../utils/textureCache';
import { videoManager } from '../../modules/media/videoManager';
import { AnimatedGifData, getFrameTextureForTime } from '../../modules/media/gifDecoder';
import { parseColor } from '../../utils/color';
import { ShowAnimationController } from '../utils/showAnimation';
import { useGameStore } from '../../stores/useGameStore';
import { playSpikeTrapSound } from '../../modules/audio/trapAudio';
import { getCrossTrapAngle, getGenericRotationAngle } from '../../modules/traps/crossTrapManager';
import { isPointInMultiPolygon } from '../../modules/vision/fogRegions';
import { shouldReduceGraveAnimation } from '../../modules/combat/deathCinematics';

interface EffectParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  alpha: number;
  color: number;
  isRock?: boolean;
}

class ProceduralEffectNode extends Container {
  public entityId: string;
  public baseGfx: Graphics;
  public particleGfx: Graphics;
  public sprite: Sprite | null = null;
  private loadedAssetId: string | null = null;
  private loadedCkKey: string | null = null;
  private loadingAssetId: string | null = null;
  private loadingCkKey: string | null = null;
  private gifData: AnimatedGifData | null = null;
  private particles: EffectParticle[] = [];
  private time = 0;
  private lightningTimer = 0;
  private lightningBolts: Point2D[][] = [];

  public fadeFactor = 1.0;
  private hasInitializedFade = false;
  private spikeAnimProgress = 1.0;
  private trapAnimTime = 2.0;
  private graveAnimStartMs: number | null = null;
  private lastTriggerTime?: number;
  private hasPlayedSound = true;
  private spikesLandedHoles = new Set<string>();
  public showAnimCtrl = new ShowAnimationController();
  private prevVisibleToPlayers?: boolean;
  private visCacheX = NaN;
  private visCacheY = NaN;
  private visCacheFog = false;
  private visCacheRegion: ExploredMultiPolygon | undefined = undefined;
  private visCacheInside = true;
  private staticDecalKey: string | null = null;

  constructor(entityId: string) {
    super();
    this.entityId = entityId;
    this.baseGfx = new Graphics();
    this.particleGfx = new Graphics();
    this.addChild(this.baseGfx);
    this.addChild(this.particleGfx);
  }

  public triggerShowPreview(animType: ShowAnimationType = 'fade') {
    this.showAnimCtrl.trigger(this.entityId, animType, this, 70);
  }

  public update(
    entity: Entity,
    deltaSec: number,
    isVisible: boolean,
    isMaster: boolean,
    isPlayerPreview = false,
    fogEnabled = true,
    totalVisibleRegion?: ExploredMultiPolygon
  ) {
    this.x = entity.x;
    this.y = entity.y;

    let totalRot = entity.rotation || 0;
    if (entity.effect?.preset === 'cross_revolving_door') {
      totalRot = getCrossTrapAngle(entity, Date.now());
    } else if (entity.animations?.rotation?.enabled) {
      totalRot += getGenericRotationAngle(entity, Date.now());
    }

    // Animaciones físicas adicionales: temblor y vaivén
    let offsetX = 0;
    let offsetY = 0;
    if (entity.animations?.shake?.enabled) {
      const intensity = entity.animations.shake.intensity ?? 4;
      const freq = (entity.animations.shake.speed ?? 5) * 8;
      offsetX += Math.sin(this.time * freq) * intensity;
      offsetY += Math.cos(this.time * freq * 1.3) * intensity;
    }
    if (entity.animations?.sway?.enabled) {
      if (entity.animations.sway.mode === 'pendulum') {
        const angleDeg = entity.animations.sway.angle ?? 30;
        const angleRad = (angleDeg * Math.PI) / 180;
        const swaySpeed = entity.animations.sway.speed ?? 2;
        totalRot += Math.sin(this.time * swaySpeed) * angleRad;
      }
    }

    this.x += offsetX;
    this.y += offsetY;
    this.rotation = totalRot;
    this.scale.set(entity.scaleX, entity.scaleY);
    this.zIndex = entity.zIndex ?? 25;

    // Opacidad configurable combinada con visibilidad para jugadores
    const evaluatePlayerVisibility = !isMaster || isPlayerPreview;
    const entityOpacity = typeof entity.opacity === 'number' ? entity.opacity : 1.0;
    if (!evaluatePlayerVisibility) {
      this.alpha = (entity.visibleToPlayers ? 1.0 : 0.45) * entityOpacity;
      if (!isVisible) {
        this.visible = false;
        return;
      }
      this.visible = true;
    } else {
      let target = entity.visibleToPlayers ? 1.0 : 0.0;
      if (fogEnabled && target > 0) {
        if (
          this.visCacheX !== entity.x ||
          this.visCacheY !== entity.y ||
          this.visCacheFog !== fogEnabled ||
          this.visCacheRegion !== totalVisibleRegion
        ) {
          this.visCacheX = entity.x;
          this.visCacheY = entity.y;
          this.visCacheFog = fogEnabled;
          this.visCacheRegion = totalVisibleRegion;
          this.visCacheInside =
            totalVisibleRegion && totalVisibleRegion.length > 0
              ? isPointInMultiPolygon({ x: entity.x, y: entity.y }, totalVisibleRegion)
              : false;
        }
        if (!this.visCacheInside) {
          target = 0.0;
        }
      }

      if (!this.hasInitializedFade) {
        this.hasInitializedFade = true;
        this.fadeFactor = target;
      } else {
        const diff = target - this.fadeFactor;
        if (diff !== 0) {
          const step = deltaSec / 0.6;
          this.fadeFactor = Math.abs(diff) <= step ? target : this.fadeFactor + Math.sign(diff) * step;
        }
      }

      this.alpha = entityOpacity * this.fadeFactor;
      if (!isVisible || this.fadeFactor <= 0.001) {
        this.visible = false;
        videoManager.unregisterActiveEntityVideo(entity.id);
        return;
      }
      this.visible = true;
    }

    // Transición de invisible a visible para animar al mostrar o reproducir vídeo una vez
    const wasVisible = this.prevVisibleToPlayers;
    this.prevVisibleToPlayers = entity.visibleToPlayers !== false;

    if (wasVisible === false && entity.visibleToPlayers !== false) {
      if (entity.playOnceOnShow && entity.assetId) {
        videoManager.restartAndPlayOnce(entity.assetId, () => {
          if (isMaster) {
            useGameStore.getState().updateEntity(entity.id, { visibleToPlayers: false });
          }
        });
      }
      if (!isMaster && entity.showAnimation && entity.showAnimation !== 'fade') {
        this.showAnimCtrl.trigger(entity.id, entity.showAnimation, this, 70);
      }
    }

    // Activación sincronizada de trampas
    if (entity.effect?.preset === 'spike_trap') {
      const triggerTime = entity.effect.trapTriggerTime;
      if (triggerTime && triggerTime !== this.lastTriggerTime) {
        this.lastTriggerTime = triggerTime;
        this.trapAnimTime = 0;
        this.hasPlayedSound = false;
        this.spikesLandedHoles.clear();
      } else if (wasVisible === false && entity.visibleToPlayers !== false) {
        this.trapAnimTime = 0;
        this.hasPlayedSound = false;
        this.spikesLandedHoles.clear();
      }
    }

    this.showAnimCtrl.tick(deltaSec);
    const showT = this.showAnimCtrl.getTransform(entity.id);
    if (showT) {
      this.y += showT.yOffset;
      this.scale.set(entity.scaleX * showT.scaleXMult, entity.scaleY * showT.scaleYMult);
      if (isMaster || showT.alphaMult < 1.0) {
        this.alpha *= showT.alphaMult;
      }
    }

    // 1. Si el efecto tiene un asset multimedia propio (GIF, vídeo MP4/WebM o imagen PNG)
    if (entity.assetId) {
      this.baseGfx.visible = false;
      this.particleGfx.visible = false;

      const ck = entity.chromaKey;
      const currentCkKey = ck && ck.enabled ? `ck_${ck.color}_${ck.tolerance}` : 'no_ck';

      if (!this.sprite) {
        const cachedTex = getCachedTexture(entity.assetId, ck);
        this.sprite = new Sprite(cachedTex || Texture.EMPTY);
        if (cachedTex) {
          this.loadedAssetId = entity.assetId;
          this.loadedCkKey = currentCkKey;
          videoManager.syncActiveEntityVideo(entity.id, isAssetPlayingVideo(entity.assetId), entity.assetId);
        }
        this.sprite.label = 'effect-sprite';
        this.sprite.anchor.set(0.5);
        this.addChild(this.sprite);
      }
      this.sprite.visible = true;

      const isConfigChanged = this.loadedAssetId !== entity.assetId || this.loadedCkKey !== currentCkKey;
      const needsTexture = !this.sprite.texture || this.sprite.texture === Texture.EMPTY || this.sprite.texture.destroyed;
      const isAlreadyLoading = this.loadingAssetId === entity.assetId && this.loadingCkKey === currentCkKey;

      if ((isConfigChanged || needsTexture) && !isAlreadyLoading) {
        const targetAssetId = entity.assetId;
        this.loadingAssetId = targetAssetId;
        this.loadingCkKey = currentCkKey;

        getGifDataForAsset(targetAssetId, ck).then((gd) => {
          if (gd && !this.destroyed) {
            this.gifData = gd;
            if (gd.textures.length > 1 && this.visible) {
              videoManager.registerActiveEntityVideo(entity.id, targetAssetId);
            }
          }
        });

        getTextureForAsset(targetAssetId, ck)
          .then((tex) => {
            if (this.loadingAssetId === targetAssetId && this.loadingCkKey === currentCkKey) {
              this.loadingAssetId = null;
              this.loadingCkKey = null;
            }
            if (tex && this.sprite && !this.destroyed) {
              this.sprite.texture = tex;
              this.loadedAssetId = targetAssetId || null;
              this.loadedCkKey = currentCkKey;
              videoManager.syncActiveEntityVideo(entity.id, this.visible && isAssetPlayingVideo(targetAssetId), targetAssetId);
            }
          })
          .catch((err) => {
            if (this.loadingAssetId === entity.assetId && this.loadingCkKey === currentCkKey) {
              this.loadingAssetId = null;
              this.loadingCkKey = null;
            }
            console.error('Error cargando textura para efecto:', err);
          });
      }

      // Animación continua de frames de GIF (respeta pausa desde panel Rendimiento / Modo ligero)
      if (this.gifData && this.sprite && !videoManager.isEntityVideoPaused(entity.id)) {
        const frame = getFrameTextureForTime(this.gifData, Date.now());
        if (frame && frame !== this.sprite.texture) {
          this.sprite.texture = frame;
        }
      }

      // Filtros visuales (Tono, saturación y brillo)
      if (entity.filters && this.sprite) {
        const { hue = 0, saturation = 1, brightness = 1 } = entity.filters;
        if (hue !== 0 || saturation !== 1 || brightness !== 1) {
          let cmf = (this.sprite as any)._cmf as ColorMatrixFilter;
          if (!cmf) {
            cmf = new ColorMatrixFilter();
            (this.sprite as any)._cmf = cmf;
          }
          cmf.reset();
          if (hue !== 0) cmf.hue(hue, false);
          if (saturation !== 1) cmf.saturate(saturation, false);
          if (brightness !== 1) cmf.brightness(brightness, false);
          this.sprite.filters = [cmf];
        } else {
          this.sprite.filters = null;
        }
      } else if (this.sprite) {
        this.sprite.filters = null;
      }

      videoManager.syncActiveEntityVideo(entity.id, this.visible && isAssetPlayingVideo(entity.assetId), entity.assetId);

      return;
    }

    // 2. Efecto procedural (gráficos y partículas PixiJS)
    videoManager.unregisterActiveEntityVideo(entity.id);
    if (this.sprite) {
      this.sprite.visible = false;
    }
    this.baseGfx.visible = true;
    this.particleGfx.visible = true;

    const effect = entity.effect;
    if (!effect) return;

    const speed = Math.max(0.1, Math.min(3.0, effect.speed ?? 1.0));
    const effectiveDelta = deltaSec * speed;
    this.time += effectiveDelta;

    const hexColor = parseColor(effect.color, 0xff7700).rgb;
    const intensity = Math.max(0, Math.min(100, effect.intensity ?? 80)) / 100;

    this.renderEffect(effect.preset, hexColor, intensity, effectiveDelta, entity);
  }

  private initParticlePool(maxCount: number) {
    while (this.particles.length < maxCount) {
      this.particles.push({
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 1,
        size: 2,
        alpha: 0,
        color: 0xffffff
      });
    }
    if (this.particles.length > maxCount) {
      this.particles.length = maxCount;
    }
  }

  private renderEffect(preset: EffectPresetId, color: number, intensity: number, dt: number, entity: Entity) {
    // Tumba al morir: animación corta de aparición (~0,8 s) y luego caché estática (0 coste/frame)
    if (preset === 'death_grave') {
      const variant = entity.effect?.graveVariant === 'headstone' ? 'headstone' : 'cross';
      const decalKey = `death_grave:${entity.id}:${variant}:${Math.round(intensity * 100)}`;
      if (this.staticDecalKey === decalKey) {
        return;
      }

      const reduceMotion = shouldReduceGraveAnimation();
      const createdAt = entity.effect?.createdAt;
      const now = Date.now();
      const isFresh =
        !reduceMotion &&
        typeof createdAt === 'number' &&
        Number.isFinite(createdAt) &&
        now - createdAt >= -500 &&
        now - createdAt < 1200;

      if (isFresh && this.graveAnimStartMs === null) {
        this.graveAnimStartMs = now;
      }

      let elapsedSec = 1.0;
      if (!reduceMotion && this.graveAnimStartMs !== null) {
        elapsedSec = Math.max(0, (now - this.graveAnimStartMs) / 1000);
      }

      this.baseGfx.clear();
      this.particleGfx.clear();
      this.renderDeathGrave(entity.id, variant, intensity, elapsedSec);

      if (elapsedSec >= 0.85 || reduceMotion || this.graveAnimStartMs === null) {
        this.staticDecalKey = decalKey;
      }
      return;
    }

    // Rastros de muerte en el suelo: son estáticos y se cachean en baseGfx (0 coste por frame)
    if (
      preset === 'death_blood_pool' ||
      preset === 'death_bone_pile' ||
      preset === 'death_ash_pile' ||
      preset === 'death_scorch_mark' ||
      preset === 'death_spectral_residue' ||
      preset === 'death_ice_shards' ||
      preset === 'death_lightning_crater' ||
      preset === 'death_acid_pool' ||
      preset === 'death_void_rift'
    ) {
      const decalKey = `${preset}:${entity.id}:${color}:${Math.round(intensity * 100)}`;
      if (this.staticDecalKey === decalKey) {
        return;
      }
      this.staticDecalKey = decalKey;
      this.baseGfx.clear();
      this.particleGfx.clear();
      this.renderDeathDecal(preset, entity.id, color, intensity);
      return;
    }

    this.staticDecalKey = null;
    this.baseGfx.clear();
    this.particleGfx.clear();

    switch (preset) {
      case 'torch':
        this.renderTorch(color, intensity, dt);
        break;
      case 'campfire':
        this.renderCampfire(color, intensity, dt);
        break;
      case 'brazier':
        this.renderBrazier(color, intensity, dt);
        break;
      case 'lantern':
        this.renderLantern(color, intensity, dt);
        break;
      case 'candle':
        this.renderCandle(color, intensity, dt);
        break;
      case 'fire_small':
        this.renderFireSmall(color, intensity, dt);
        break;
      case 'fire_large':
        this.renderFireLarge(color, intensity, dt);
        break;
      case 'fire_magic':
        this.renderFireMagic(color, intensity, dt);
        break;
      case 'smoke_light':
        this.renderSmokeLight(color, intensity, dt);
        break;
      case 'smoke_dense':
        this.renderSmokeDense(color, intensity, dt);
        break;
      case 'fog_low':
        this.renderFogLow(color, intensity, dt);
        break;
      case 'magic_seal':
        this.renderMagicSeal(color, intensity, dt);
        break;
      case 'portal':
        this.renderPortal(color, intensity, dt);
        break;
      case 'lightning':
        this.renderLightning(color, intensity, dt);
        break;
      case 'ice_zone':
        this.renderIceZone(color, intensity, dt);
        break;
      case 'blade_pendulum':
        this.renderBladePendulum(entity, color, intensity, dt);
        break;
      case 'saw_blade':
        this.renderSawBlade(entity, color, intensity, dt);
        break;
      case 'spike_trap':
        this.renderSpikeTrap(entity, color, intensity, dt);
        break;
      case 'cross_revolving_door':
        this.renderCrossRevolvingDoor(entity, color, intensity, dt);
        break;
      default:
        this.renderFireSmall(color, intensity, dt);
        break;
    }
  }

  private renderDeathDecal(preset: EffectPresetId, seedId: string, color: number, intensity: number) {
    const bg = this.baseGfx;
    let h = 2166136261 >>> 0;
    for (let i = 0; i < seedId.length; i++) {
      h ^= seedId.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    let a = h >>> 0;
    const rand = () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const alphaBase = Math.max(0.35, Math.min(1, intensity));

    // Helper orgánico: genera manchas con contorno irregular por ruido radial (sin elipses limpias)
    const drawOrganicBlob = (
      cx: number,
      cy: number,
      rx: number,
      ry: number,
      rot: number,
      fillColor: number,
      fillAlpha: number,
      verts = 14,
      jag = 0.28
    ) => {
      const p1 = rand() * Math.PI * 2;
      const p2 = rand() * Math.PI * 2;
      const p3 = rand() * Math.PI * 2;
      const cosR = Math.cos(rot);
      const sinR = Math.sin(rot);
      const pts: number[] = [];
      for (let i = 0; i < verts; i++) {
        const ang = (i / verts) * Math.PI * 2;
        const mod =
          1 +
          Math.sin(ang * 3 + p1) * (jag * 0.55) +
          Math.sin(ang * 5 + p2) * (jag * 0.32) +
          Math.cos(ang * 7 + p3) * (jag * 0.18) +
          (rand() - 0.5) * (jag * 0.42);
        const lx = Math.cos(ang) * rx * Math.max(0.45, mod);
        const ly = Math.sin(ang) * ry * Math.max(0.45, mod);
        pts.push(cx + lx * cosR - ly * sinR, cy + lx * sinR + ly * cosR);
      }
      bg.poly(pts);
      bg.fill({ color: fillColor, alpha: fillAlpha });
    };

    if (preset === 'death_blood_pool') {
      // Charco de sangre oscura irregular con múltiples lóbulos superpuestos y salpicaduras satélite
      const darkBlood = [0x3d0709, 0x520b0e, 0x661115, 0x731519];
      drawOrganicBlob(0, 0, 26, 20, rand() * Math.PI, 0x45090c, 0.72 * alphaBase, 16, 0.34);
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + (rand() - 0.5) * 0.6;
        const dist = 6 + rand() * 14;
        drawOrganicBlob(
          Math.cos(ang) * dist,
          Math.sin(ang) * dist,
          9 + rand() * 9,
          7 + rand() * 7,
          ang,
          darkBlood[Math.floor(rand() * darkBlood.length)],
          (0.62 + rand() * 0.22) * alphaBase,
          12,
          0.32
        );
      }
      for (let i = 0; i < 14; i++) {
        const ang = rand() * Math.PI * 2;
        const dist = 20 + rand() * 20;
        drawOrganicBlob(
          Math.cos(ang) * dist,
          Math.sin(ang) * dist,
          2.2 + rand() * 3.8,
          1.4 + rand() * 2.2,
          ang,
          darkBlood[Math.floor(rand() * darkBlood.length)],
          (0.55 + rand() * 0.3) * alphaBase,
          8,
          0.26
        );
      }
    } else if (preset === 'death_bone_pile') {
      // Sombra irregular + montoncito de huesos envejecidos y una calavera pequeña
      drawOrganicBlob(0, 2, 24, 18, rand() * Math.PI, 0x1a1917, 0.28 * alphaBase, 12, 0.3);
      const bonePalette = [0xd6cfc2, 0xc7beae, 0xe0d9cc, 0xb5ac9d];
      for (let i = 0; i < 9; i++) {
        const ang = rand() * Math.PI * 2;
        const dist = rand() * 14;
        const cx = Math.cos(ang) * dist;
        const cy = Math.sin(ang) * dist;
        const rot = rand() * Math.PI;
        const len = 7 + rand() * 7;
        const x1 = cx - Math.cos(rot) * len;
        const y1 = cy - Math.sin(rot) * len;
        const x2 = cx + Math.cos(rot) * len;
        const y2 = cy + Math.sin(rot) * len;
        const bCol = bonePalette[Math.floor(rand() * bonePalette.length)];
        bg.moveTo(x1, y1);
        bg.lineTo(x2, y2);
        bg.stroke({ color: bCol, width: 2.6, cap: 'round', alpha: 0.9 * alphaBase });
        bg.circle(x1, y1, 2.0);
        bg.circle(x2, y2, 2.0);
        bg.fill({ color: bCol, alpha: 0.92 * alphaBase });
      }
      bg.circle(4, -3, 6.2);
      bg.fill({ color: 0xded7ca, alpha: 0.94 * alphaBase });
      bg.stroke({ color: 0x45413b, width: 1.2, alpha: 0.7 * alphaBase });
      bg.circle(2, -3.5, 1.4);
      bg.circle(6, -3.5, 1.4);
      bg.fill({ color: 0x1c1917, alpha: 0.9 * alphaBase });
    } else if (preset === 'death_ash_pile') {
      // Montón irregular de ceniza y polvo natural
      drawOrganicBlob(0, 0, 27, 21, rand() * Math.PI, 0x524d48, 0.44 * alphaBase, 14, 0.34);
      drawOrganicBlob(2, -1, 18, 14, rand() * Math.PI, 0x8c857d, 0.6 * alphaBase, 12, 0.3);
      drawOrganicBlob(-3, 2, 11, 8, rand() * Math.PI, 0xb8b0a6, 0.5 * alphaBase, 10, 0.28);
      for (let i = 0; i < 16; i++) {
        const ang = rand() * Math.PI * 2;
        const dist = 10 + rand() * 22;
        drawOrganicBlob(
          Math.cos(ang) * dist,
          Math.sin(ang) * dist,
          1.5 + rand() * 2.8,
          1.1 + rand() * 2.2,
          ang,
          0xa69e94,
          0.46 * alphaBase,
          7,
          0.3
        );
      }
    } else if (preset === 'death_scorch_mark') {
      // Mancha carbonizada irregular con hollín y brasas tenues
      drawOrganicBlob(0, 0, 30, 24, rand() * Math.PI, 0x141210, 0.66 * alphaBase, 16, 0.36);
      drawOrganicBlob(2, -1, 20, 16, rand() * Math.PI, 0x26201c, 0.7 * alphaBase, 14, 0.32);
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + rand() * 0.4;
        const len = 17 + rand() * 14;
        bg.moveTo(0, 0);
        bg.lineTo(Math.cos(ang) * len, Math.sin(ang) * len);
        bg.stroke({ color: 0x0f0d0c, width: 3.0, cap: 'round', alpha: 0.5 * alphaBase });
      }
      for (let i = 0; i < 6; i++) {
        const ang = rand() * Math.PI * 2;
        const dist = rand() * 14;
        drawOrganicBlob(
          Math.cos(ang) * dist,
          Math.sin(ang) * dist,
          1.4 + rand() * 1.6,
          1.2 + rand() * 1.4,
          ang,
          0xc86022,
          0.68 * alphaBase,
          7,
          0.25
        );
      }
    } else if (preset === 'death_spectral_residue') {
      // Residuo espectral irregular y tenue (sin anillo geométrico limpio)
      drawOrganicBlob(0, 0, 25, 20, rand() * Math.PI, 0x456e80, 0.22 * alphaBase, 14, 0.38);
      drawOrganicBlob(2, -2, 16, 13, rand() * Math.PI, 0x5d5380, 0.26 * alphaBase, 12, 0.34);
      for (let i = 0; i < 12; i++) {
        const ang = rand() * Math.PI * 2;
        const dist = 5 + rand() * 20;
        drawOrganicBlob(
          Math.cos(ang) * dist,
          Math.sin(ang) * dist,
          2 + rand() * 3.5,
          1.4 + rand() * 2.4,
          ang,
          i % 2 === 0 ? 0x6da6b8 : 0x897ca8,
          0.48 * alphaBase,
          8,
          0.3
        );
      }
    } else if (preset === 'death_ice_shards') {
      // Escarcha irregular y esquirlas de hielo glaciar desaturadas
      drawOrganicBlob(0, 0, 28, 22, rand() * Math.PI, 0x5c869e, 0.24 * alphaBase, 14, 0.35);
      drawOrganicBlob(-2, 1, 18, 14, rand() * Math.PI, 0xa8c8db, 0.34 * alphaBase, 12, 0.32);
      for (let i = 0; i < 14; i++) {
        const ang = rand() * Math.PI * 2;
        const dist = 5 + rand() * 24;
        const cx = Math.cos(ang) * dist;
        const cy = Math.sin(ang) * dist;
        const rot = rand() * Math.PI * 2;
        const len = 5 + rand() * 8;
        const wid = 2 + rand() * 2.4;
        bg.moveTo(cx + Math.cos(rot) * len, cy + Math.sin(rot) * len);
        bg.lineTo(cx + Math.cos(rot + 1.8) * wid, cy + Math.sin(rot + 1.8) * wid);
        bg.lineTo(cx - Math.cos(rot) * (len * 0.7), cy - Math.sin(rot) * (len * 0.7));
        bg.lineTo(cx + Math.cos(rot - 1.8) * wid, cy + Math.sin(rot - 1.8) * wid);
        bg.closePath();
        bg.fill({ color: i % 2 === 0 ? 0xdbeaf2 : 0x8db5cc, alpha: 0.82 * alphaBase });
      }
    } else if (preset === 'death_lightning_crater') {
      // Cráter carbonizado irregular con vetas fulminadas
      drawOrganicBlob(0, 0, 30, 25, rand() * Math.PI, 0x0e1117, 0.7 * alphaBase, 16, 0.36);
      drawOrganicBlob(1, -1, 16, 13, rand() * Math.PI, 0x202530, 0.74 * alphaBase, 12, 0.32);
      for (let i = 0; i < 9; i++) {
        const ang = (i / 9) * Math.PI * 2 + rand() * 0.35;
        const midR = 12 + rand() * 8;
        const endR = 24 + rand() * 14;
        const mx = Math.cos(ang + 0.14) * midR;
        const my = Math.sin(ang + 0.14) * midR;
        bg.moveTo(0, 0);
        bg.lineTo(mx, my);
        bg.lineTo(Math.cos(ang) * endR, Math.sin(ang) * endR);
        bg.stroke({ color: i % 2 === 0 ? 0xd9cf8f : 0x89b3d9, width: 1.5, alpha: 0.65 * alphaBase });
      }
    } else if (preset === 'death_acid_pool') {
      // Charco corrosivo irregular verde oliva natural
      const acidPalette = [0x354718, 0x4c6622, 0x607d2c, 0x739138];
      drawOrganicBlob(0, 0, 29, 23, rand() * Math.PI, 0x2d3b14, 0.72 * alphaBase, 16, 0.36);
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + (rand() - 0.5) * 0.6;
        const dist = 6 + rand() * 14;
        drawOrganicBlob(
          Math.cos(ang) * dist,
          Math.sin(ang) * dist,
          10 + rand() * 8,
          8 + rand() * 7,
          ang,
          acidPalette[Math.floor(rand() * acidPalette.length)],
          0.66 * alphaBase,
          12,
          0.32
        );
      }
      for (let i = 0; i < 9; i++) {
        const ang = rand() * Math.PI * 2;
        const dist = rand() * 20;
        drawOrganicBlob(
          Math.cos(ang) * dist,
          Math.sin(ang) * dist,
          2 + rand() * 3.2,
          1.8 + rand() * 2.8,
          ang,
          0x9bb556,
          0.55 * alphaBase,
          8,
          0.22
        );
      }
    } else if (preset === 'death_void_rift') {
      // Grieta abisal irregular oscura rodeada de penumbra violácea desaturada
      drawOrganicBlob(0, 0, 27, 22, rand() * Math.PI, 0x3b2259, 0.34 * alphaBase, 14, 0.38);
      drawOrganicBlob(0, 0, 17, 11, 0.2, 0x0a0612, 0.92 * alphaBase, 14, 0.34);
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + rand() * 0.3;
        const len = 18 + rand() * 14;
        bg.moveTo(Math.cos(ang) * 9, Math.sin(ang) * 6);
        bg.lineTo(Math.cos(ang + 0.12) * (len * 0.6), Math.sin(ang + 0.12) * (len * 0.5));
        bg.lineTo(Math.cos(ang) * len, Math.sin(ang) * len * 0.8);
        bg.stroke({ color: 0x8661ab, width: 1.4, alpha: 0.6 * alphaBase });
      }
    }
  }

  /**
   * Dibuja una tumba vista cenital estilo mano alzada (~1 casilla) con montículo de tierra removida
   * y cruz de madera ('cross') o lápida de piedra ('headstone').
   * Incluye animación de aparición de ~0,8 s (tierra que sube con polvo + cruz/lápida que cae y rebota).
   */
  private renderDeathGrave(
    entityId: string,
    variant: 'cross' | 'headstone',
    intensity: number,
    elapsedSec: number
  ) {
    const bg = this.baseGfx;
    const pg = this.particleGfx;
    const alphaBase = Math.max(0.45, Math.min(1, intensity));

    // PRNG determinista por entidad para coherencia entre máster, TV y remotos
    let seed = 2166136261;
    for (let i = 0; i < entityId.length; i++) {
      seed ^= entityId.charCodeAt(i);
      seed = Math.imul(seed, 16777619);
    }
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const easeOutBack = (t: number) => {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      const u = t - 1;
      return 1 + c3 * u * u * u + c1 * u * u;
    };
    const easeOutBounce = (t: number) => {
      const n1 = 7.5625;
      const d1 = 2.75;
      if (t < 1 / d1) return n1 * t * t;
      if (t < 2 / d1) {
        const u = t - 1.5 / d1;
        return n1 * u * u + 0.75;
      }
      if (t < 2.5 / d1) {
        const u = t - 2.25 / d1;
        return n1 * u * u + 0.9375;
      }
      const u = t - 2.625 / d1;
      return n1 * u * u + 0.984375;
    };

    const tilt = (rand() - 0.5) * 0.22;
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    const rotPt = (x: number, y: number): [number, number] => [
      x * cosT - y * sinT,
      x * sinT + y * cosT
    ];

    const moundProgress = Math.max(0, Math.min(1, elapsedSec / 0.44));
    const moundScale = elapsedSec >= 0.85 ? 1 : Math.max(0.15, easeOutBack(moundProgress));
    const moundCenterY = 8;

    // 1. Partículas de polvo al subir la tierra (0.0 – 0.58 s)
    if (elapsedSec < 0.58) {
      const dustT = elapsedSec / 0.58;
      for (let i = 0; i < 12; i++) {
        const ang = (i / 12) * Math.PI * 2 + (rand() - 0.5) * 0.4;
        const dist = (12 + rand() * 14) + dustT * (20 + rand() * 14);
        const r = (3.4 + rand() * 3.8) * (1 - dustT * 0.55);
        const px = Math.cos(ang) * dist * 0.88;
        const py = moundCenterY + Math.sin(ang) * dist * 1.12;
        pg.circle(px, py, Math.max(0.8, r));
        pg.fill({ color: 0xb89b72, alpha: (1 - dustT) * 0.62 * alphaBase });
      }
    }

    // 2. Montículo de tierra removida (marrón oscuro rico y bien visible, ~1 casilla completa)
    const buildMoundPoly = (rx: number, ry: number, cy: number, jitterAmp: number, steps = 18) => {
      const pts: number[] = [];
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const wob = 1 + (rand() - 0.5) * jitterAmp;
        const lx = Math.cos(a) * rx * moundScale * wob;
        const ly = cy + Math.sin(a) * ry * moundScale * wob;
        const [wx, wy] = rotPt(lx, ly);
        pts.push(wx, wy);
      }
      return pts;
    };

    // Sombra proyectada marcada bajo el montículo
    const shadowPts = buildMoundPoly(25.5, 34.5, moundCenterY + 3.2, 0.14, 18);
    bg.poly(shadowPts);
    bg.fill({ color: 0x0e0804, alpha: 0.46 * alphaBase });

    // Base de tierra recién cavada (marrón oscuro) con contorno grueso mano alzada
    const outerPts = buildMoundPoly(22.5, 31.5, moundCenterY, 0.15, 20);
    bg.poly(outerPts);
    bg.fill({ color: 0x4d311c, alpha: 0.98 * alphaBase });
    bg.stroke({ color: 0x170d06, width: 2.8, alpha: 0.96 * alphaBase });

    // Capa media de tierra removida marrón cálido
    const midPts = buildMoundPoly(17.2, 24.8, moundCenterY - 1.0, 0.17, 16);
    bg.poly(midPts);
    bg.fill({ color: 0x654126, alpha: 0.88 * alphaBase });

    // Lomo iluminado arriba-izquierda para dar volumen
    const topPts = buildMoundPoly(10.5, 16.0, moundCenterY - 3.0, 0.18, 14);
    bg.poly(topPts);
    bg.fill({ color: 0x7c5333, alpha: 0.66 * alphaBase });

    // Surcos curvos de tierra removida y terrones oscuros/claros
    for (let i = 0; i < 6; i++) {
      const rowY = moundCenterY - 17 + i * 7.4;
      const halfSpan = (12.5 - Math.abs(i - 2.5) * 2.0) * moundScale;
      const [x1, y1] = rotPt(-halfSpan, rowY);
      const [xc, yc] = rotPt(0, rowY + 3.2 * moundScale);
      const [x2, y2] = rotPt(halfSpan, rowY);
      bg.moveTo(x1, y1);
      bg.quadraticCurveTo(xc, yc, x2, y2);
      bg.stroke({ color: 0x2a180b, width: 1.65, alpha: 0.68 * alphaBase });
    }
    const clodPalette = [0x2e1b0d, 0x3b2412, 0x8d6542, 0x492d17];
    for (let i = 0; i < 12; i++) {
      const ang = rand() * Math.PI * 2;
      const d = 0.25 + rand() * 0.72;
      const lx = Math.cos(ang) * 17.5 * d * moundScale;
      const ly = moundCenterY + Math.sin(ang) * 25.5 * d * moundScale;
      const [wx, wy] = rotPt(lx, ly);
      const r = (1.6 + rand() * 2.3) * moundScale;
      bg.circle(wx, wy, r);
      bg.fill({
        color: clodPalette[Math.floor(rand() * clodPalette.length)],
        alpha: 0.85 * alphaBase
      });
    }

    // 3. Cruz de madera oscura o lápida de piedra cayendo y clavándose con rebote (0.28 – 0.80 s)
    const markerProgress = Math.max(0, Math.min(1, (elapsedSec - 0.28) / 0.52));
    if (markerProgress <= 0 && elapsedSec < 0.85) {
      return;
    }
    const bounce = elapsedSec >= 0.85 ? 1 : easeOutBounce(markerProgress);
    const dropOffsetY = (1 - bounce) * -36;
    const markerAlpha = Math.min(1, markerProgress * 3.5) * alphaBase;
    const headY = -18;

    // Motas de tierra al clavarse la cruz/lápida (0.48 – 0.82 s)
    if (elapsedSec >= 0.48 && elapsedSec < 0.82) {
      const chipT = (elapsedSec - 0.48) / 0.34;
      for (let i = 0; i < 7; i++) {
        const ang = (i / 7) * Math.PI * 2 + 0.3;
        const dist = 5 + chipT * 16;
        const [cx, cy] = rotPt(Math.cos(ang) * dist, headY + 3 + Math.sin(ang) * dist * 0.65);
        pg.circle(cx, cy, Math.max(0.8, 2.5 * (1 - chipT * 0.6)));
        pg.fill({ color: 0x4d311c, alpha: (1 - chipT) * 0.88 * alphaBase });
      }
    }

    if (variant === 'cross') {
      // Sombra proyectada de la cruz sobre el montículo
      const shadowScale = 0.55 + 0.45 * bounce;
      const [sx1, sy1] = rotPt(3, headY + 2);
      const [sx2, sy2] = rotPt(13 * shadowScale, headY + 18 * shadowScale);
      bg.moveTo(sx1, sy1);
      bg.lineTo(sx2, sy2);
      bg.stroke({ color: 0x0e0804, width: 6.5, alpha: 0.42 * markerAlpha });

      // Madera muy oscura casi negra con contorno nítido para leerse de un vistazo
      const drawWoodRect = (x: number, y: number, w: number, h: number, fillCol: number) => {
        const corners: [number, number][] = [
          rotPt(x, y + dropOffsetY),
          rotPt(x + w, y + dropOffsetY),
          rotPt(x + w, y + h + dropOffsetY),
          rotPt(x, y + h + dropOffsetY)
        ];
        bg.poly(corners.flat());
        bg.fill({ color: fillCol, alpha: markerAlpha });
        bg.stroke({ color: 0x0b0603, width: 2.4, alpha: 0.98 * markerAlpha });
      };

      // Poste vertical grande y bien visible
      drawWoodRect(-4.8, headY - 17, 9.6, 32, 0x2b1a0e);
      // Travesaño horizontal amplio
      drawWoodRect(-16.0, headY - 9.5, 32, 8.2, 0x382213);

      // Veta sutil y amarre claro en el cruce para dar contraste
      const [gx1, gy1] = rotPt(-12.5, headY - 5.4 + dropOffsetY);
      const [gx2, gy2] = rotPt(12.5, headY - 5.4 + dropOffsetY);
      bg.moveTo(gx1, gy1);
      bg.lineTo(gx2, gy2);
      bg.stroke({ color: 0x1a0f07, width: 1.2, alpha: 0.72 * markerAlpha });

      const [rx1, ry1] = rotPt(-4.8, headY - 9.5 + dropOffsetY);
      const [rx2, ry2] = rotPt(4.8, headY - 1.3 + dropOffsetY);
      const [rx3, ry3] = rotPt(4.8, headY - 9.5 + dropOffsetY);
      const [rx4, ry4] = rotPt(-4.8, headY - 1.3 + dropOffsetY);
      bg.moveTo(rx1, ry1);
      bg.lineTo(rx2, ry2);
      bg.moveTo(rx3, ry3);
      bg.lineTo(rx4, ry4);
      bg.stroke({ color: 0xd4b686, width: 1.9, alpha: 0.92 * markerAlpha });
    } else {
      // Variante lápida de piedra arqueada grande y bien definida
      const shadowScale = 0.55 + 0.45 * bounce;
      const shPts: number[] = [];
      const shCorners: [number, number][] = [
        rotPt(-12, headY + 2),
        rotPt(13, headY + 2),
        rotPt(17 * shadowScale, headY + 15 * shadowScale),
        rotPt(-7 * shadowScale, headY + 15 * shadowScale)
      ];
      for (const c of shCorners) shPts.push(c[0], c[1]);
      bg.poly(shPts);
      bg.fill({ color: 0x0e0804, alpha: 0.42 * markerAlpha });

      // Silueta arqueada de la lápida
      const stonePts: number[] = [];
      const pushStone = (lx: number, ly: number) => {
        const [wx, wy] = rotPt(lx, ly + dropOffsetY);
        stonePts.push(wx, wy);
      };
      pushStone(-14.0, headY + 5.5);
      pushStone(-14.0, headY - 8.0);
      for (let i = 0; i <= 10; i++) {
        const a = Math.PI + (i / 10) * Math.PI;
        pushStone(Math.cos(a) * 14.0, headY - 8.0 + Math.sin(a) * 9.5);
      }
      pushStone(14.0, headY + 5.5);
      bg.poly(stonePts);
      bg.fill({ color: 0x9aa2ad, alpha: markerAlpha });
      bg.stroke({ color: 0x14181e, width: 2.6, alpha: 0.98 * markerAlpha });

      // Bisel claro superior
      const bevelPts: number[] = [];
      for (let i = 1; i <= 9; i++) {
        const a = Math.PI + (i / 10) * Math.PI;
        const [wx, wy] = rotPt(Math.cos(a) * 10.8, headY - 7.4 + Math.sin(a) * 6.8 + dropOffsetY);
        bevelPts.push(wx, wy);
      }
      if (bevelPts.length >= 4) {
        bg.moveTo(bevelPts[0], bevelPts[1]);
        for (let i = 2; i < bevelPts.length; i += 2) {
          bg.lineTo(bevelPts[i], bevelPts[i + 1]);
        }
        bg.stroke({ color: 0xd5dce6, width: 2.0, alpha: 0.85 * markerAlpha });
      }

      // Cruz grabada oscura en el centro de la lápida (lectura inmediata)
      const [cv1x, cv1y] = rotPt(0, headY - 12.0 + dropOffsetY);
      const [cv2x, cv2y] = rotPt(0, headY + 1.0 + dropOffsetY);
      const [ch1x, ch1y] = rotPt(-5.5, headY - 7.5 + dropOffsetY);
      const [ch2x, ch2y] = rotPt(5.5, headY - 7.5 + dropOffsetY);
      bg.moveTo(cv1x, cv1y);
      bg.lineTo(cv2x, cv2y);
      bg.moveTo(ch1x, ch1y);
      bg.lineTo(ch2x, ch2y);
      bg.stroke({ color: 0x262c36, width: 2.2, alpha: 0.88 * markerAlpha });

      // Pequeño toque de musgo en la base izquierda
      const [mx, my] = rotPt(-9.8, headY + 3.2 + dropOffsetY);
      bg.circle(mx, my, 2.8);
      bg.fill({ color: 0x55703a, alpha: 0.88 * markerAlpha });
    }
  }

  // 1. Antorcha de pared
  private renderTorch(color: number, intensity: number, dt: number) {
    const bg = this.baseGfx;
    // Soporte de pared metálico/madera
    bg.rect(-3, 2, 6, 16);
    bg.fill({ color: 0x4a2e18 });
    bg.rect(-5, 0, 10, 4);
    bg.fill({ color: 0x1e293b });

    // Llama oscilante
    const flicker = Math.sin(this.time * 14) * 1.5 + Math.cos(this.time * 23) * 1.0;
    const flameH = (12 + flicker) * intensity;
    bg.circle(0, -flameH * 0.4, 5 * intensity);
    bg.fill({ color: color, alpha: 0.85 });
    bg.circle(0, -flameH * 0.5, 2.5 * intensity);
    bg.fill({ color: 0xffffff, alpha: 0.95 });

    // Chispas ascendentes (pool de 8)
    this.initParticlePool(8);
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 0.4 + Math.random() * 0.6;
        p.maxLife = p.life;
        p.x = (Math.random() - 0.5) * 6;
        p.y = -4;
        p.vx = (Math.random() - 0.5) * 14;
        p.vy = -(25 + Math.random() * 25);
        p.size = 1 + Math.random() * 1.5;
        p.alpha = 0.9;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const progress = p.life / p.maxLife;
      this.particleGfx.circle(p.x, p.y, p.size * progress);
      this.particleGfx.fill({ color: 0xffdd44, alpha: progress * intensity });
    }
  }

  // 2. Hoguera
  private renderCampfire(color: number, intensity: number, dt: number) {
    const bg = this.baseGfx;
    // Piedras circulares
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      bg.circle(Math.cos(a) * 16, Math.sin(a) * 12 + 6, 4.5);
      bg.fill({ color: 0x475569 });
    }
    // Troncos cruzados
    bg.rect(-16, 2, 32, 5);
    bg.fill({ color: 0x3d2817 });
    bg.rect(-5, -6, 10, 22);
    bg.fill({ color: 0x451a03 });

    // Masa de fuego
    const wave = Math.sin(this.time * 12) * 2;
    bg.circle(wave * 0.5, -4, 11 * intensity);
    bg.fill({ color: color, alpha: 0.75 });
    bg.circle(-wave * 0.5, -7, 6 * intensity);
    bg.fill({ color: 0xffea00, alpha: 0.9 });
    bg.circle(0, -9, 3 * intensity);
    bg.fill({ color: 0xffffff, alpha: 1.0 });

    // Chispas y brasas (pool de 18)
    this.initParticlePool(18);
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 0.6 + Math.random() * 0.8;
        p.maxLife = p.life;
        p.x = (Math.random() - 0.5) * 16;
        p.y = 0;
        p.vx = (Math.random() - 0.5) * 20;
        p.vy = -(35 + Math.random() * 45);
        p.size = 1.2 + Math.random() * 2;
      }
      p.x += p.vx * dt + Math.sin(this.time * 5 + p.y * 0.05) * 0.5;
      p.y += p.vy * dt;
      const progress = p.life / p.maxLife;
      this.particleGfx.circle(p.x, p.y, p.size * progress);
      this.particleGfx.fill({ color: 0xffa020, alpha: progress * intensity });
    }
  }

  // 3. Brasero
  private renderBrazier(color: number, intensity: number, dt: number) {
    const bg = this.baseGfx;
    // Patas de hierro
    bg.moveTo(-16, 18);
    bg.lineTo(-10, 4);
    bg.lineTo(0, 16);
    bg.lineTo(10, 4);
    bg.lineTo(16, 18);
    bg.stroke({ width: 3, color: 0x1e293b });

    // Cuenco de hierro
    bg.circle(0, 2, 14);
    bg.fill({ color: 0x0f172a });
    bg.stroke({ width: 2, color: 0x334155 });

    // Carbón incandescente
    bg.circle(0, 0, 9);
    bg.fill({ color: 0xb91c1c });

    // Llamas
    const flicker = Math.sin(this.time * 16) * 2;
    bg.circle(flicker * 0.4, -6, 8 * intensity);
    bg.fill({ color: color, alpha: 0.85 });
    bg.circle(0, -9, 4 * intensity);
    bg.fill({ color: 0xffea00, alpha: 0.95 });

    // Chispas
    this.initParticlePool(12);
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 0.5 + Math.random() * 0.7;
        p.maxLife = p.life;
        p.x = (Math.random() - 0.5) * 12;
        p.y = 0;
        p.vx = (Math.random() - 0.5) * 16;
        p.vy = -(30 + Math.random() * 30);
        p.size = 1.2 + Math.random() * 1.5;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const progress = p.life / p.maxLife;
      this.particleGfx.circle(p.x, p.y, p.size * progress);
      this.particleGfx.fill({ color: 0xffdd44, alpha: progress * intensity });
    }
  }

  // 4. Farol
  private renderLantern(color: number, intensity: number, dt: number) {
    const bg = this.baseGfx;
    // Jaula metálica
    bg.rect(-10, -10, 20, 22);
    bg.fill({ color: 0x020617, alpha: 0.5 });
    bg.stroke({ width: 2, color: 0xd97706 });
    // Tapa y asa
    bg.rect(-12, -14, 24, 5);
    bg.fill({ color: 0x92400e });
    bg.circle(0, -17, 4);
    bg.stroke({ width: 1.5, color: 0xd97706 });

    // Luz cálida interior
    const pulse = 1 + Math.sin(this.time * 10) * 0.08;
    bg.circle(0, 0, 7 * pulse * intensity);
    bg.fill({ color: color, alpha: 0.75 });
    bg.circle(0, 0, 3 * intensity);
    bg.fill({ color: 0xffffff, alpha: 0.95 });
  }

  // 5. Vela
  private renderCandle(color: number, intensity: number, dt: number) {
    const bg = this.baseGfx;
    // Cuerpo de cera con cera derretida
    bg.rect(-4, -2, 8, 16);
    bg.fill({ color: 0xfef08a });
    bg.circle(-2, 14, 3);
    bg.fill({ color: 0xfef08a });
    // Mecha
    bg.rect(-0.75, -6, 1.5, 5);
    bg.fill({ color: 0x1f2937 });

    // Pequeña llama en gota
    const f = Math.sin(this.time * 18) * 0.8;
    bg.circle(f * 0.5, -9, 3.5 * intensity);
    bg.fill({ color: color, alpha: 0.85 });
    bg.circle(f * 0.3, -9.5, 1.5 * intensity);
    bg.fill({ color: 0xffffff, alpha: 1 });
  }

  // 6. Fuego - Llamas pequeñas
  private renderFireSmall(color: number, intensity: number, dt: number) {
    const bg = this.baseGfx;
    const wave = Math.sin(this.time * 14) * 3;
    bg.circle(wave * 0.4, 0, 10 * intensity);
    bg.fill({ color: color, alpha: 0.75 });
    bg.circle(-wave * 0.5, -4, 6 * intensity);
    bg.fill({ color: 0xfbbf24, alpha: 0.85 });

    this.initParticlePool(14);
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 0.4 + Math.random() * 0.6;
        p.maxLife = p.life;
        p.x = (Math.random() - 0.5) * 16;
        p.y = 4;
        p.vx = (Math.random() - 0.5) * 18;
        p.vy = -(25 + Math.random() * 35);
        p.size = 1.5 + Math.random() * 2;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const progress = p.life / p.maxLife;
      this.particleGfx.circle(p.x, p.y, p.size * progress);
      this.particleGfx.fill({ color, alpha: progress * intensity });
    }
  }

  // 7. Fuego - Incendio grande
  private renderFireLarge(color: number, intensity: number, dt: number) {
    const bg = this.baseGfx;
    for (let i = 0; i < 4; i++) {
      const ph = this.time * 12 + i * 1.5;
      const ox = Math.sin(ph) * (8 + i * 3);
      const oy = -i * 5 - Math.abs(Math.cos(ph)) * 6;
      bg.circle(ox, oy, (18 - i * 3) * intensity);
      bg.fill({ color, alpha: 0.45 + i * 0.1 });
    }
    bg.circle(0, -6, 10 * intensity);
    bg.fill({ color: 0xffedd5, alpha: 0.9 });

    this.initParticlePool(32);
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 0.5 + Math.random() * 0.9;
        p.maxLife = p.life;
        p.x = (Math.random() - 0.5) * 36;
        p.y = 8;
        p.vx = (Math.random() - 0.5) * 28;
        p.vy = -(45 + Math.random() * 60);
        p.size = 2 + Math.random() * 3.5;
      }
      p.x += p.vx * dt + Math.sin(this.time * 6 + p.y * 0.04) * 1.2;
      p.y += p.vy * dt;
      const progress = p.life / p.maxLife;
      this.particleGfx.circle(p.x, p.y, p.size * progress);
      this.particleGfx.fill({ color: progress > 0.4 ? color : 0x475569, alpha: progress * intensity });
    }
  }

  // 8. Fuego Mágico
  private renderFireMagic(color: number, intensity: number, dt: number) {
    const bg = this.baseGfx;
    const pulse = 1 + Math.sin(this.time * 8) * 0.15;
    bg.circle(0, -4, 14 * pulse * intensity);
    bg.fill({ color, alpha: 0.5 });
    bg.circle(0, -6, 7 * intensity);
    bg.fill({ color: 0xffffff, alpha: 0.85 });

    this.initParticlePool(24);
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 0.6 + Math.random() * 0.8;
        p.maxLife = p.life;
        p.x = (Math.random() - 0.5) * 24;
        p.y = 2;
        p.vx = (Math.random() - 0.5) * 20;
        p.vy = -(30 + Math.random() * 40);
        p.size = 2 + Math.random() * 2.5;
      }
      p.x += p.vx * dt + Math.cos(this.time * 7 + p.y * 0.05) * 1.0;
      p.y += p.vy * dt;
      const progress = p.life / p.maxLife;
      this.particleGfx.circle(p.x, p.y, p.size * progress);
      this.particleGfx.fill({ color, alpha: progress * 0.9 * intensity });
    }
  }

  // 9. Humo ligero
  private renderSmokeLight(color: number, intensity: number, dt: number) {
    this.initParticlePool(16);
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 1.0 + Math.random() * 1.2;
        p.maxLife = p.life;
        p.x = (Math.random() - 0.5) * 10;
        p.y = 4;
        p.vx = (Math.random() - 0.5) * 12;
        p.vy = -(15 + Math.random() * 20);
        p.size = 4 + Math.random() * 4;
      }
      p.x += p.vx * dt + Math.sin(this.time * 3 + p.y * 0.03) * 0.8;
      p.y += p.vy * dt;
      const progress = p.life / p.maxLife;
      const growSize = p.size + (1 - progress) * 16;
      this.particleGfx.circle(p.x, p.y, growSize);
      this.particleGfx.fill({ color: 0x94a3b8, alpha: progress * 0.25 * intensity });
    }
  }

  // 10. Humareda densa
  private renderSmokeDense(color: number, intensity: number, dt: number) {
    this.initParticlePool(26);
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 1.2 + Math.random() * 1.5;
        p.maxLife = p.life;
        p.x = (Math.random() - 0.5) * 20;
        p.y = 8;
        p.vx = (Math.random() - 0.5) * 18;
        p.vy = -(20 + Math.random() * 25);
        p.size = 8 + Math.random() * 8;
      }
      p.x += p.vx * dt + Math.sin(this.time * 2.5 + p.y * 0.02) * 1.2;
      p.y += p.vy * dt;
      const progress = p.life / p.maxLife;
      const growSize = p.size + (1 - progress) * 26;
      this.particleGfx.circle(p.x, p.y, growSize);
      this.particleGfx.fill({ color: 0x1e293b, alpha: progress * 0.55 * intensity });
    }
  }

  // 11. Niebla baja
  private renderFogLow(color: number, intensity: number, dt: number) {
    this.initParticlePool(20);
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 1.5 + Math.random() * 2.0;
        p.maxLife = p.life;
        p.x = (Math.random() - 0.5) * 50;
        p.y = (Math.random() - 0.5) * 14;
        p.vx = (Math.random() - 0.5) * 15;
        p.vy = (Math.random() - 0.5) * 4;
        p.size = 14 + Math.random() * 12;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const progress = p.life / p.maxLife;
      this.particleGfx.circle(p.x, p.y, p.size);
      this.particleGfx.fill({ color: 0xcfd8dc, alpha: Math.sin(progress * Math.PI) * 0.22 * intensity });
    }
  }

  // 12. Sello mágico
  private renderMagicSeal(color: number, intensity: number, dt: number) {
    const bg = this.baseGfx;
    const rOuter = 32;
    const pulse = 1 + Math.sin(this.time * 4) * 0.05;

    // Círculo exterior con resplandor
    bg.circle(0, 0, rOuter * pulse);
    bg.stroke({ width: 2, color, alpha: 0.8 * intensity });
    bg.circle(0, 0, (rOuter - 5) * pulse);
    bg.stroke({ width: 1, color, alpha: 0.5 * intensity });

    // Anillo rúnico que gira
    const rot1 = this.time * 0.6;
    for (let i = 0; i < 8; i++) {
      const a = rot1 + (i / 8) * Math.PI * 2;
      const px = Math.cos(a) * (rOuter - 2.5);
      const py = Math.sin(a) * (rOuter - 2.5);
      bg.circle(px, py, 1.5);
      bg.fill({ color, alpha: 0.9 * intensity });
    }

    // Estrella o polígono interior girando en contrasentido
    const rot2 = -this.time * 0.4;
    const points: Point2D[] = [];
    for (let i = 0; i < 6; i++) {
      const a = rot2 + (i / 6) * Math.PI * 2;
      const rad = i % 2 === 0 ? 18 : 9;
      points.push({ x: Math.cos(a) * rad, y: Math.sin(a) * rad });
    }
    if (points.length > 0) {
      bg.poly(points, true);
      bg.stroke({ width: 1.5, color, alpha: 0.75 * intensity });
    }

    // Núcleo brillante
    bg.circle(0, 0, 5 * pulse);
    bg.fill({ color, alpha: 0.6 * intensity });
  }

  // 13. Portal
  private renderPortal(color: number, intensity: number, dt: number) {
    const bg = this.baseGfx;
    const rot = this.time * 2.5;

    // Anillos espirales
    for (let ring = 0; ring < 3; ring++) {
      const ringRot = rot * (ring % 2 === 0 ? 1 : -0.7) + ring;
      const r = 14 + ring * 8;
      bg.ellipse(0, 0, r, r * 0.6);
      bg.stroke({ width: 2, color, alpha: (0.4 + ring * 0.2) * intensity });
    }

    // Brazos vórtice
    for (let i = 0; i < 4; i++) {
      const a = rot + (i / 4) * Math.PI * 2;
      bg.moveTo(Math.cos(a) * 4, Math.sin(a) * 4);
      bg.lineTo(Math.cos(a + 0.8) * 30, Math.sin(a + 0.8) * 22);
      bg.stroke({ width: 2.5, color, alpha: 0.8 * intensity });
    }

    // Núcleo singular
    bg.circle(0, 0, 6);
    bg.fill({ color: 0xffffff, alpha: 0.95 * intensity });

    // Partículas absorbidas hacia el centro
    this.initParticlePool(14);
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 0.5 + Math.random() * 0.5;
        p.maxLife = p.life;
        const ang = Math.random() * Math.PI * 2;
        const dist = 28 + Math.random() * 12;
        p.x = Math.cos(ang) * dist;
        p.y = Math.sin(ang) * dist * 0.7;
      }
      // Movimiento espiral centrípeto
      const curDist = Math.hypot(p.x, p.y);
      if (curDist > 2) {
        const ang = Math.atan2(p.y, p.x) + dt * 4;
        const nextDist = Math.max(1, curDist - dt * 45);
        p.x = Math.cos(ang) * nextDist;
        p.y = Math.sin(ang) * nextDist * 0.7;
      }
      this.particleGfx.circle(p.x, p.y, 1.8);
      this.particleGfx.fill({ color, alpha: 0.85 * intensity });
    }
  }

  // 14. Rayos
  private renderLightning(color: number, intensity: number, dt: number) {
    this.lightningTimer -= dt;
    if (this.lightningTimer <= 0) {
      this.lightningTimer = 0.15 + Math.random() * 0.45;
      this.lightningBolts = [];

      // Generar 1 o 2 arcos fractales
      const numBolts = 1 + Math.floor(Math.random() * 2);
      for (let b = 0; b < numBolts; b++) {
        const bolt: Point2D[] = [];
        let curX = (Math.random() - 0.5) * 8;
        let curY = -28;
        bolt.push({ x: curX, y: curY });
        while (curY < 24) {
          curX += (Math.random() - 0.5) * 14;
          curY += 6 + Math.random() * 8;
          bolt.push({ x: curX, y: Math.min(24, curY) });
        }
        this.lightningBolts.push(bolt);
      }
    }

    const bg = this.baseGfx;
    if (this.lightningBolts.length > 0) {
      for (const bolt of this.lightningBolts) {
        for (let i = 0; i < bolt.length - 1; i++) {
          bg.moveTo(bolt[i].x, bolt[i].y);
          bg.lineTo(bolt[i + 1].x, bolt[i + 1].y);
          bg.stroke({ width: 3, color, alpha: 0.7 * intensity });
          bg.moveTo(bolt[i].x, bolt[i].y);
          bg.lineTo(bolt[i + 1].x, bolt[i + 1].y);
          bg.stroke({ width: 1.5, color: 0xffffff, alpha: 0.95 * intensity });
        }
      }
    }

    // Chispas residuales en el punto de impacto
    this.initParticlePool(10);
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 0.2 + Math.random() * 0.3;
        p.maxLife = p.life;
        p.x = (Math.random() - 0.5) * 16;
        p.y = 20 + (Math.random() - 0.5) * 6;
        p.vx = (Math.random() - 0.5) * 35;
        p.vy = -(15 + Math.random() * 30);
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const progress = p.life / p.maxLife;
      this.particleGfx.circle(p.x, p.y, 1.2);
      this.particleGfx.fill({ color: 0xffffff, alpha: progress * intensity });
    }
  }

  // 15. Zona de Hielo / Escarcha
  private renderIceZone(color: number, intensity: number, dt: number) {
    const bg = this.baseGfx;

    // Cristales de escarcha puntiagudos
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.2;
      const len = 16 + (i % 2 === 0 ? 8 : 2);
      bg.moveTo(0, 0);
      bg.lineTo(Math.cos(a) * len, Math.sin(a) * len);
      bg.stroke({ width: 2, color: 0xa5f3fc, alpha: 0.7 * intensity });
      // Puntas de cristal secundarias
      const mx = Math.cos(a) * (len * 0.6);
      const my = Math.sin(a) * (len * 0.6);
      const na = a + 0.6;
      bg.moveTo(mx, my);
      bg.lineTo(mx + Math.cos(na) * 6, my + Math.sin(na) * 6);
      bg.stroke({ width: 1.5, color: 0xffffff, alpha: 0.85 * intensity });
    }

    // Centro helado
    bg.circle(0, 0, 7);
    bg.fill({ color: 0x38bdf8, alpha: 0.4 * intensity });
    bg.circle(0, 0, 3);
    bg.fill({ color: 0xffffff, alpha: 0.8 * intensity });

    // Vaho frío flotando lentamente hacia arriba
    this.initParticlePool(14);
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 0.8 + Math.random() * 1.0;
        p.maxLife = p.life;
        p.x = (Math.random() - 0.5) * 32;
        p.y = 8;
        p.vx = (Math.random() - 0.5) * 8;
        p.vy = -(8 + Math.random() * 12);
        p.size = 2.5 + Math.random() * 3;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const progress = p.life / p.maxLife;
      this.particleGfx.circle(p.x, p.y, p.size * (1 + (1 - progress)));
      this.particleGfx.fill({ color: 0xe0f2fe, alpha: progress * 0.25 * intensity });
    }
  }

  // 16. Péndulo con cuchilla
  private renderBladePendulum(entity: Entity, color: number, intensity: number, _dt: number) {
    const bg = this.baseGfx;
    const effect = entity.effect;
    const lengthSquares = effect?.trapLength ?? 2;
    const armLen = lengthSquares * 70;
    const maxAngleDeg = effect?.trapAngle ?? 45;
    const maxAngleRad = (maxAngleDeg * Math.PI) / 180;
    const speed = (effect?.speed ?? 1.0) * 2.5;

    // Ángulo oscilante pendular
    const currentAngle = Math.sin(this.time * speed) * maxAngleRad;
    const endX = Math.sin(currentAngle) * armLen;
    const endY = Math.cos(currentAngle) * armLen;

    // 1. Base / Soporte en el techo (punto de anclaje)
    bg.circle(0, 0, 9);
    bg.fill({ color: 0x1e293b });
    bg.stroke({ width: 2, color: 0x0f172a });
    bg.circle(0, 0, 4);
    bg.fill({ color: 0x64748b });

    // 2. Brazo metálico oscilante
    bg.moveTo(0, 0);
    bg.lineTo(endX, endY);
    bg.stroke({ width: 5, color: 0x334155 });
    bg.moveTo(0, 0);
    bg.lineTo(endX, endY);
    bg.stroke({ width: 2, color: 0x94a3b8 });

    // 3. Cuchilla curva / guadaña al final del brazo
    const uX = Math.sin(currentAngle);
    const uY = Math.cos(currentAngle);
    const nX = -uY;
    const nY = uX;

    const bladeR = 36 * (entity.scaleX || 1);
    const bladeArcStart = endX - nX * bladeR;
    const bladeArcStartY = endY - nY * bladeR;
    const bladeArcEnd = endX + nX * bladeR;
    const bladeArcEndY = endY + nY * bladeR;

    bg.moveTo(bladeArcStart, bladeArcStartY);
    bg.quadraticCurveTo(endX + uX * 22, endY + uY * 22, bladeArcEnd, bladeArcEndY);
    bg.quadraticCurveTo(endX - uX * 6, endY - uY * 6, bladeArcStart, bladeArcStartY);
    bg.closePath();
    bg.fill({ color: color, alpha: 0.95 * intensity });
    bg.stroke({ width: 2.5, color: 0xffffff, alpha: 0.9 * intensity });

    // Filo brillante
    bg.moveTo(bladeArcStart, bladeArcStartY);
    bg.quadraticCurveTo(endX + uX * 22, endY + uY * 22, bladeArcEnd, bladeArcEndY);
    bg.stroke({ width: 1.5, color: 0xffffff });

    // Perno de sujeción central de la hoja
    bg.circle(endX, endY, 5);
    bg.fill({ color: 0x1e293b });
    bg.stroke({ width: 1.5, color: 0xd1d5db });
  }

  // 17. Sierra giratoria
  private renderSawBlade(entity: Entity, color: number, intensity: number, _dt: number) {
    const bg = this.baseGfx;
    const effect = entity.effect;
    const hasRail = effect?.hasRail ?? false;
    const railSquares = effect?.trapLength ?? 3;
    const railLen = railSquares * 70;
    const halfRail = railLen / 2;

    let posX = 0;
    let posY = 0;

    if (hasRail) {
      // 1. Dibujar carril / ranura en el suelo
      bg.rect(-halfRail, -7, railLen, 14);
      bg.fill({ color: 0x0f172a, alpha: 0.85 });
      bg.stroke({ width: 2, color: 0x334155 });

      // Ranura central oscura
      bg.rect(-halfRail + 4, -2, railLen - 8, 4);
      bg.fill({ color: 0x020617 });

      // Remaches/topes en los extremos del carril
      bg.circle(-halfRail + 5, 0, 4);
      bg.fill({ color: 0x475569 });
      bg.circle(halfRail - 5, 0, 4);
      bg.fill({ color: 0x475569 });

      // Desplazamiento lineal de ida y vuelta a lo largo del carril
      const slideRange = halfRail - 22;
      const slideSpeed = (effect?.speed ?? 1.0) * 2;
      posX = Math.sin(this.time * slideSpeed) * slideRange;
    }

    // 2. Disco de sierra dentada giratoria
    const radius = 28;
    const spinSpeed = (effect?.speed ?? 1.0) * 16;
    const spinAngle = this.time * spinSpeed;
    const teethCount = 14;

    // Desenfoque de movimiento: anillo exterior translúcido
    bg.circle(posX, posY, radius + 2);
    bg.stroke({ width: 4, color: color, alpha: 0.3 * intensity });

    // Dientes de la sierra
    bg.moveTo(
      posX + Math.cos(spinAngle) * radius,
      posY + Math.sin(spinAngle) * radius
    );
    for (let i = 0; i < teethCount; i++) {
      const a1 = spinAngle + (i / teethCount) * Math.PI * 2;
      const aTip = a1 + (0.5 / teethCount) * Math.PI * 2;
      const a2 = spinAngle + ((i + 1) / teethCount) * Math.PI * 2;

      const rTip = radius + 6;
      bg.lineTo(posX + Math.cos(aTip) * rTip, posY + Math.sin(aTip) * rTip);
      bg.lineTo(posX + Math.cos(a2) * (radius - 2), posY + Math.sin(a2) * (radius - 2));
    }
    bg.closePath();
    bg.fill({ color: color, alpha: 0.95 * intensity });
    bg.stroke({ width: 1.5, color: 0xe2e8f0, alpha: intensity });

    // Brillo metálico interior
    bg.circle(posX, posY, radius * 0.65);
    bg.stroke({ width: 1.5, color: 0xffffff, alpha: 0.7 * intensity });

    // Eje central de hierro con perno
    bg.circle(posX, posY, 8);
    bg.fill({ color: 0x1e293b });
    bg.stroke({ width: 1.5, color: 0x94a3b8 });
    bg.circle(posX, posY, 3);
    bg.fill({ color: 0xd1d5db });
  }

  // 18. Trampa de pinchos espectacular (3D, oleada, temblor y piedras)
  private renderSpikeTrap(entity: Entity, color: number, _intensity: number, dt: number) {
    const bg = this.baseGfx;
    const effect = entity.effect;
    const hasBlood = effect?.hasBlood ?? false;
    const soundEnabled = effect?.soundEnabled ?? true;

    // Progresión del tiempo de la trampa
    if (this.trapAnimTime < 1.5) {
      this.trapAnimTime += dt;
      if (this.trapAnimTime <= 0.05 && !this.hasPlayedSound) {
        this.hasPlayedSound = true;
        playSpikeTrapSound(!soundEnabled);
      }
    }

    const t = this.trapAnimTime;
    const isTremoring = t < 0.15;
    let slabOffsetX = 0;
    let slabOffsetY = 0;

    if (isTremoring) {
      const tremorDecay = (0.15 - t) / 0.15;
      slabOffsetX = Math.sin(t * 85) * 2.0 * tremorDecay;
      slabOffsetY = Math.cos(t * 95) * 1.5 * tremorDecay;

      // Partículas de polvo levantadas por el temblor en los bordes de la losa
      this.initParticlePool(30);
      for (const p of this.particles) {
        if (p.life <= 0 && Math.random() < 0.35) {
          p.life = 0.25 + Math.random() * 0.2;
          p.maxLife = p.life;
          p.isRock = false;
          const edge = Math.floor(Math.random() * 4);
          if (edge === 0) { p.x = -32; p.y = (Math.random() - 0.5) * 64; }
          else if (edge === 1) { p.x = 32; p.y = (Math.random() - 0.5) * 64; }
          else if (edge === 2) { p.x = (Math.random() - 0.5) * 64; p.y = -32; }
          else { p.x = (Math.random() - 0.5) * 64; p.y = 32; }
          p.vx = (p.x === -32 ? -1 : p.x === 32 ? 1 : 0) * (15 + Math.random() * 20);
          p.vy = (p.y === -32 ? -1 : p.y === 32 ? 1 : 0) * (15 + Math.random() * 20);
          p.size = 1.5 + Math.random() * 2;
          p.color = 0x94a3b8;
          p.alpha = 0.5;
        }
      }
    }

    // 1. Baldosa de piedra base (64x64) con offset de temblor
    const bx = slabOffsetX;
    const by = slabOffsetY;
    bg.roundRect(bx - 32, by - 32, 64, 64, 4);
    bg.fill({ color: 0x334155, alpha: 0.95 });
    bg.stroke({ width: 2, color: 0x1e293b });

    // Biselado sutil de la losa
    bg.moveTo(bx - 31, by - 31);
    bg.lineTo(bx + 31, by - 31);
    bg.stroke({ width: 1, color: 0x64748b, alpha: 0.5 });
    bg.moveTo(bx - 31, by + 31);
    bg.lineTo(bx + 31, by + 31);
    bg.stroke({ width: 1, color: 0x0f172a, alpha: 0.7 });

    // Ranuras decorativas de piedra
    bg.moveTo(bx - 32, by);
    bg.lineTo(bx + 32, by);
    bg.stroke({ width: 1.2, color: 0x1e293b, alpha: 0.7 });
    bg.moveTo(bx, by - 32);
    bg.lineTo(bx, by + 32);
    bg.stroke({ width: 1.2, color: 0x1e293b, alpha: 0.7 });

    // 2. Rejilla de 9 agujeros (3x3) y pinchos metálicos 3D en oleada
    const holeCoords = [-20, 0, 20];
    const maxSpikeH = 26; // Pinchos más grandes y amenazantes
    const baseW = 6.5;

    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const hx = bx + holeCoords[col];
        const hy = by + holeCoords[row];
        const holeKey = `${col}_${row}`;

        // Oleada escalonada: ~0.3s entre la primera y la última esquina
        const waveDelay = (col + row) * 0.075;
        const holeStartTime = 0.15 + waveDelay;
        const holeElapsed = t - holeStartTime;

        let spikeProgress = 0;
        if (t >= 1.5) {
          spikeProgress = 1.0;
        } else if (holeElapsed > 0) {
          // Salida rápida en ~0.10s con impacto al final
          spikeProgress = Math.min(1.0, holeElapsed / 0.10);
        }

        // Salto de pequeñas piedras / esquirlas y polvo al golpear el tope arriba
        if (spikeProgress >= 0.98 && !this.spikesLandedHoles.has(holeKey)) {
          this.spikesLandedHoles.add(holeKey);
          this.initParticlePool(30);
          let spawned = 0;
          for (const p of this.particles) {
            if (p.life <= 0 && spawned < 3) {
              spawned++;
              p.life = 0.3 + Math.random() * 0.25;
              p.maxLife = p.life;
              p.x = hx;
              p.y = hy - 4;
              p.vx = (Math.random() - 0.5) * 45;
              p.vy = -(25 + Math.random() * 35);
              p.isRock = Math.random() > 0.4;
              p.size = p.isRock ? 1.8 + Math.random() * 2.2 : 2.5 + Math.random() * 3;
              p.color = p.isRock ? 0x475569 : 0x94a3b8;
              p.alpha = p.isRock ? 0.9 : 0.6;
            }
          }
        }

        // Agujero de piedra con bisel
        bg.circle(hx, hy, 7);
        bg.fill({ color: 0x090d16 });
        bg.stroke({ width: 1.5, color: 0x1e293b });
        bg.circle(hx, hy, 5.5);
        bg.fill({ color: 0x020617 });

        // Pinchos metálicos en 3D
        if (spikeProgress > 0.02) {
          const currentH = maxSpikeH * spikeProgress;
          const tipX = hx;
          const tipY = hy - currentH;
          const ridgeBottomY = hy + 2.5;

          // Sombra proyectada en el suelo debajo del pincho
          bg.ellipse(hx + 3, hy + 2, baseW * 0.9, 3);
          bg.fill({ color: 0x020617, alpha: 0.55 * spikeProgress });

          // Faceta izquierda metálica con brillo
          bg.moveTo(tipX, tipY);
          bg.lineTo(hx - baseW, hy);
          bg.lineTo(hx, ridgeBottomY);
          bg.closePath();
          bg.fill({ color: 0xcfd8dc, alpha: 0.98 });
          // Brillo especular en el borde izquierdo
          bg.moveTo(tipX, tipY);
          bg.lineTo(hx - baseW, hy);
          bg.stroke({ width: 1.2, color: 0xffffff, alpha: 0.95 });

          // Faceta derecha metálica con sombra
          bg.moveTo(tipX, tipY);
          bg.lineTo(hx, ridgeBottomY);
          bg.lineTo(hx + baseW, hy);
          bg.closePath();
          bg.fill({ color: 0x374151, alpha: 0.98 });
          // Sombra en el borde derecho
          bg.moveTo(tipX, tipY);
          bg.lineTo(hx + baseW, hy);
          bg.stroke({ width: 1, color: 0x1f2937, alpha: 0.8 });

          // Arista central afilada
          bg.moveTo(tipX, tipY);
          bg.lineTo(hx, ridgeBottomY);
          bg.stroke({ width: 1.2, color: 0xf8fafc, alpha: 0.9 });

          // Punta afilada brillante
          bg.circle(tipX, tipY, 1.2);
          bg.fill({ color: 0xffffff });
        }
      }
    }

    // 3. Mancha de sangre opcional
    if (hasBlood && (t >= 0.25 || t >= 1.5)) {
      const bloodAlpha = Math.min(1, (t - 0.25) / 0.25);
      // Salpicaduras sobre los pinchos y losa
      bg.circle(bx - 6, by + 4, 7);
      bg.fill({ color: 0x991b1b, alpha: 0.85 * bloodAlpha });
      bg.circle(bx + 12, by - 8, 5.5);
      bg.fill({ color: 0x7f1d1d, alpha: 0.8 * bloodAlpha });
      bg.circle(bx - 14, by - 12, 4.5);
      bg.fill({ color: 0x991b1b, alpha: 0.75 * bloodAlpha });
      bg.circle(bx + 4, by + 14, 6.5);
      bg.fill({ color: 0x880808, alpha: 0.9 * bloodAlpha });

      // Gotas y regueros en puntas
      bg.circle(bx, by - 18, 2.5);
      bg.fill({ color: 0x991b1b, alpha: 0.9 * bloodAlpha });
      bg.circle(bx - 20, by - 38, 2);
      bg.fill({ color: 0x7f1d1d, alpha: 0.85 * bloodAlpha });
    }

    // 4. Actualización y renderizado de partículas (polvo y piedras)
    for (const p of this.particles) {
      if (p.life > 0) {
        p.life -= dt;
        if (p.isRock) {
          p.vy += 150 * dt; // Gravedad en piedras
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const norm = Math.max(0, p.life / p.maxLife);
        if (p.isRock) {
          // Pequeñas piedras/esquirlas angulares
          this.particleGfx.rect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
          this.particleGfx.fill({ color: p.color, alpha: norm * p.alpha });
          this.particleGfx.stroke({ width: 0.8, color: 0x1e293b, alpha: norm * 0.7 });
        } else {
          // Polvo suave
          this.particleGfx.circle(p.x, p.y, p.size * (1 - norm * 0.2));
          this.particleGfx.fill({ color: p.color, alpha: norm * p.alpha });
        }
      }
    }
  }

  // 19. Puerta giratoria en X (trampa de cruce de 4 brazos)
  private renderCrossRevolvingDoor(entity: Entity, _color: number, _intensity: number, _dt: number) {
    const bg = this.baseGfx;
    const effect = entity.effect;
    const material = effect?.trapMaterial ?? 'wood';
    const trapGridSize = effect?.trapGridSize ?? 3;
    const gridSize = 70;
    const armLength = (trapGridSize / 2) * gridSize;
    const armThickness = material === 'stone' ? 14 : 12;
    const halfThick = armThickness / 2;

    // 1. Dibujar los 4 brazos perpendiculares
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      const perpX = -sinA;
      const perpY = cosA;

      const p1X = -perpX * halfThick;
      const p1Y = -perpY * halfThick;
      const p2X = armLength * cosA - perpX * halfThick;
      const p2Y = armLength * sinA - perpY * halfThick;
      const p3X = armLength * cosA + perpX * halfThick;
      const p3Y = armLength * sinA + perpY * halfThick;
      const p4X = perpX * halfThick;
      const p4Y = perpY * halfThick;

      if (material === 'wood') {
        // Viga de madera maciza
        bg.moveTo(p1X, p1Y);
        bg.lineTo(p2X, p2Y);
        bg.lineTo(p3X, p3Y);
        bg.lineTo(p4X, p4Y);
        bg.closePath();
        bg.fill({ color: 0x5c2b09 }); // Madera oscura
        bg.stroke({ width: 1.5, color: 0x291403 });

        // Veta interior más clara
        bg.moveTo(15 * cosA, 15 * sinA);
        bg.lineTo((armLength - 12) * cosA, (armLength - 12) * sinA);
        bg.stroke({ width: 3, color: 0x92400e, alpha: 0.8 });

        // Refuerzo / cantonera metálica en el extremo del brazo
        const capStart = armLength - 10;
        bg.moveTo(capStart * cosA - perpX * (halfThick + 0.5), capStart * sinA - perpY * (halfThick + 0.5));
        bg.lineTo(armLength * cosA - perpX * (halfThick + 0.5), armLength * sinA - perpY * (halfThick + 0.5));
        bg.lineTo(armLength * cosA + perpX * (halfThick + 0.5), armLength * sinA + perpY * (halfThick + 0.5));
        bg.lineTo(capStart * cosA + perpX * (halfThick + 0.5), capStart * sinA + perpY * (halfThick + 0.5));
        bg.closePath();
        bg.fill({ color: 0x334155 });
        bg.stroke({ width: 1.2, color: 0x1e293b });

        // Remaches / pernos de hierro a lo largo del brazo
        for (const frac of [0.35, 0.65]) {
          const sx = armLength * frac * cosA;
          const sy = armLength * frac * sinA;
          bg.circle(sx, sy, 2.2);
          bg.fill({ color: 0x1e293b });
          bg.circle(sx - 0.5, sy - 0.5, 0.8);
          bg.fill({ color: 0x94a3b8 });
        }
      } else {
        // Losa maciza de piedra cincelada
        bg.moveTo(p1X, p1Y);
        bg.lineTo(p2X, p2Y);
        bg.lineTo(p3X, p3Y);
        bg.lineTo(p4X, p4Y);
        bg.closePath();
        bg.fill({ color: 0x334155 }); // Pizarra / granito
        bg.stroke({ width: 1.5, color: 0x1e293b });

        // Bisel superior iluminado
        bg.moveTo(p1X, p1Y);
        bg.lineTo(p2X, p2Y);
        bg.stroke({ width: 1.2, color: 0x64748b });

        // División entre bloques de piedra
        const midDist = armLength * 0.52;
        bg.moveTo(midDist * cosA - perpX * halfThick, midDist * sinA - perpY * halfThick);
        bg.lineTo(midDist * cosA + perpX * halfThick, midDist * sinA + perpY * halfThick);
        bg.stroke({ width: 1.5, color: 0x1e293b });

        // Ranura rúnica central grabada en la piedra
        bg.moveTo(18 * cosA, 18 * sinA);
        bg.lineTo((armLength - 8) * cosA, (armLength - 8) * sinA);
        bg.stroke({ width: 2, color: 0x0f172a, alpha: 0.9 });
      }
    }

    // 2. Buje / eje central reforzado
    // Bridas radiales de anclaje de los brazos
    bg.circle(0, 0, 18);
    bg.fill({ color: 0x1e293b });
    bg.stroke({ width: 2, color: material === 'wood' ? 0x475569 : 0x64748b });

    // Corona metálica central
    bg.circle(0, 0, 11);
    bg.fill({ color: 0x334155 });
    bg.stroke({ width: 1.5, color: 0x0f172a });

    // Perno / pivote de giro
    bg.circle(0, 0, 4.5);
    bg.fill({ color: 0x94a3b8 });
    bg.circle(-1, -1, 1.2);
    bg.fill({ color: 0xffffff });
  }

  public reloadAsset(assetId?: string) {
    if (!assetId || this.loadedAssetId === assetId) {
      this.loadedAssetId = null;
      this.loadedCkKey = null;
      this.loadingAssetId = null;
      this.loadingCkKey = null;
      this.gifData = null;
      if (this.sprite) {
        this.sprite.texture = Texture.EMPTY;
      }
    }
  }
}

export class EffectsLayer extends Container {
  private isMaster: boolean;
  private effectNodes: Map<string, ProceduralEffectNode> = new Map();
  private playfieldLayer: Container | null = null;
  private highlightLayer: Container | null = null;

  constructor(isMaster: boolean) {
    super();
    this.isMaster = isMaster;

    if (typeof window !== 'undefined') {
      window.addEventListener('vtt:preview-show-animation', (e: any) => {
        const { entityId, animType } = e.detail || {};
        if (entityId && this.effectNodes.has(entityId)) {
          const node = this.effectNodes.get(entityId)!;
          const ent = (node as any)._lastEntity as Entity | undefined;
          if (ent?.playOnceOnShow && ent?.assetId) {
            videoManager.restartAndPlayOnce(ent.assetId, () => {
              if (this.isMaster) {
                useGameStore.getState().updateEntity(ent.id, { visibleToPlayers: false });
              }
            });
          }
          node.triggerShowPreview(animType);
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

  public update(
    entities: Entity[],
    camera: CameraState,
    screenWidth: number,
    screenHeight: number,
    deltaSeconds: number = 0.016,
    isPlayerPreview = false,
    fogEnabled = true,
    totalVisibleRegion?: ExploredMultiPolygon
  ) {
    const effectEntities: Entity[] = [];
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (e.type === 'effect' && ((this.isMaster && !isPlayerPreview) || e.visibleToPlayers !== false)) {
        effectEntities.push(e);
      }
    }

    if (effectEntities.length === 0 && this.effectNodes.size === 0) {
      return;
    }

    const currentIds = new Set<string>();

    // Límites de culling en coordenadas del mundo
    const sw = screenWidth > 0 ? screenWidth : 1920;
    const sh = screenHeight > 0 ? screenHeight : 1080;
    const zoom = Math.max(0.05, camera.zoom || 1);
    const halfWorldW = sw / zoom / 2;
    const halfWorldH = sh / zoom / 2;
    const minWorldX = camera.x - halfWorldW - 120;
    const maxWorldX = camera.x + halfWorldW + 120;
    const minWorldY = camera.y - halfWorldH - 120;
    const maxWorldY = camera.y + halfWorldH + 120;

    for (const ent of effectEntities) {
      currentIds.add(ent.id);
      let node = this.effectNodes.get(ent.id);
      const defaultParent = this.playfieldLayer || this;
      const targetParent = (ent.highlightInDarkness && this.highlightLayer) ? this.highlightLayer : defaultParent;

      if (!node) {
        node = new ProceduralEffectNode(ent.id);
        this.effectNodes.set(ent.id, node);
        targetParent.addChild(node);
      }

      // Si cambia el ajuste highlightInDarkness, mover el nodo a la capa correspondiente
      if (node.parent !== targetParent) {
        if (node.parent) {
          node.parent.removeChild(node);
        }
        targetParent.addChild(node);
      }

      // Comprobar si está en el viewport visible para pausar si está fuera
      const isVisibleInView =
        ent.x >= minWorldX &&
        ent.x <= maxWorldX &&
        ent.y >= minWorldY &&
        ent.y <= maxWorldY;

      (node as any)._lastEntity = ent;
      node.update(
        ent,
        deltaSeconds,
        isVisibleInView,
        this.isMaster,
        isPlayerPreview,
        fogEnabled,
        totalVisibleRegion
      );
    }

    // Limpiar efectos eliminados
    for (const [id, node] of this.effectNodes.entries()) {
      if (!currentIds.has(id)) {
        videoManager.unregisterActiveEntityVideo(id);
        node.showAnimCtrl.destroy();
        if (node.parent) {
          node.parent.removeChild(node);
        } else {
          this.removeChild(node);
        }
        node.destroy({ children: true });
        this.effectNodes.delete(id);
      }
    }
  }

  public getEntityBounds(entityId: string): { width: number; height: number } | null {
    const node = this.effectNodes.get(entityId);
    if (!node) return null;
    if (node.sprite && node.sprite.texture && node.sprite.texture !== Texture.EMPTY) {
      return {
        width: Math.max(20, node.sprite.texture.width),
        height: Math.max(20, node.sprite.texture.height)
      };
    }
    return { width: 70, height: 70 };
  }

  public reloadAsset(assetId?: string) {
    for (const node of this.effectNodes.values()) {
      node.reloadAsset(assetId);
    }
  }
}
