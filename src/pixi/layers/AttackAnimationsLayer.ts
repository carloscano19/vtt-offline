import { Container, Sprite, Texture } from 'pixi.js';
import type { Entity } from '../../types/entity';
import type { ExploredMultiPolygon } from '../../types/game';
import type { TokenVisibility } from '../../modules/vision/visibilityPolygon';
import {
  ATTACK_SPELL_VARIANT_MAP,
  AttackAnimationEvent,
  AttackAnimationSoundPlan,
  AttackSpellVariant,
  AttackVisibilityMode,
  getAttackAnimationSoundPlan,
  resolveAttackVisibilityMode
} from '../../modules/combat/attackAnimations';
import type { TokensLayer } from './TokensLayer';
import { DeathParticleTextureKey, getDeathParticleTexture } from './deathParticleTextures';

export const MAX_ATTACK_PARTICLES = 180;
export const MAX_ATTACK_PARTICLES_PER_ANIM = 60;
export const ATTACK_DEGRADE_FPS = 30;

interface AttackParticle {
  sprite: Sprite;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  startSize: number;
  endSize: number;
  aspect: number;
  baseAlpha: number;
  color: number;
  rotation: number;
  spin: number;
  gravity: number;
  drag: number;
  alignToVelocity?: boolean;
}

interface ActiveAttackInstance {
  event: AttackAnimationEvent;
  visibilityMode: AttackVisibilityMode;
  soundPlan: AttackAnimationSoundPlan;
  ax: number;
  ay: number;
  tx: number;
  ty: number;
  targetRadius: number;
  angle: number;
  distance: number;
  elapsed: number;
  durationSec: number;
  impactTriggered: boolean;
  trailTimer: number;
  heroSprite: Sprite | null;
  secondaryHeroSprite: Sprite | null;
  crackSprite: Sprite | null;
  stuckArrowSprite: Sprite | null;
  missOffsetX: number;
  missOffsetY: number;
  recoilPeak: number;
  recoilActive: boolean;
  shakePeak: number;
  shakeAge: number;
  shakeDuration: number;
  particles: AttackParticle[];
  spellVariant: AttackSpellVariant;
}

export interface AttackLayerMetrics {
  enabled: boolean;
  degraded: boolean;
  activeAnimations: number;
  activeParticles: number;
  pooledSprites: number;
}

/**
 * Capa PixiJS procedural para animaciones de ataque con sonido sincronizado:
 * Espada, Mazo, Mano/puño, Flecha y Hechizo (5 variantes de color),
 * con variantes de Fallo, Impacto y Crítico, pool de sprites, tope de partículas
 * y degradación automática por debajo de 30 FPS (sin temblor y mitad de partículas).
 */
export class AttackAnimationsLayer extends Container {
  private isMaster: boolean;
  private enabled = true;
  private smoothedFps = 60;
  private spritePool: Sprite[] = [];
  private normalContainer: Container;
  private addContainer: Container;
  private activeAnimations: ActiveAttackInstance[] = [];
  private onPlaySound?: (soundId: string) => void;
  private rngState = 0x517cc1b7;

  constructor(isMaster: boolean, onPlaySound?: (soundId: string) => void) {
    super();
    this.isMaster = isMaster;
    this.onPlaySound = onPlaySound;
    this.normalContainer = new Container();
    this.normalContainer.label = 'AttackAnimationsNormal';
    this.addContainer = new Container();
    this.addContainer.label = 'AttackAnimationsAdd';
    this.addContainer.blendMode = 'add';
    this.addChild(this.normalContainer);
    this.addChild(this.addContainer);
  }

  private rand(): number {
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return (this.rngState % 100000) / 100000;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled !== false;
    if (!this.enabled) {
      this.clearAll();
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setSoundHandler(handler?: (soundId: string) => void): void {
    this.onPlaySound = handler;
  }

  public recordFrameDelta(rawDeltaSec: number): void {
    if (!Number.isFinite(rawDeltaSec) || rawDeltaSec <= 0) return;
    const clamped = Math.max(1 / 240, Math.min(0.25, rawDeltaSec));
    const instantFps = 1 / clamped;
    this.smoothedFps = this.smoothedFps * 0.85 + instantFps * 0.15;
  }

  public isDegraded(): boolean {
    return Number.isFinite(this.smoothedFps) && this.smoothedFps < ATTACK_DEGRADE_FPS;
  }

  public getSmoothedFps(): number {
    return this.smoothedFps;
  }

  public getActiveAnimationCount(): number {
    return this.activeAnimations.length;
  }

  public getActiveParticleCount(): number {
    let total = 0;
    for (const anim of this.activeAnimations) {
      total += anim.particles.length;
    }
    return total;
  }

  public getPooledSpriteCount(): number {
    return this.spritePool.length;
  }

  public getMetrics(): AttackLayerMetrics {
    return {
      enabled: this.enabled,
      degraded: this.isDegraded(),
      activeAnimations: this.activeAnimations.length,
      activeParticles: this.getActiveParticleCount(),
      pooledSprites: this.spritePool.length
    };
  }

  private acquireSprite(textureKey: DeathParticleTextureKey, additive: boolean): Sprite {
    const tex: Texture = getDeathParticleTexture(textureKey);
    const recycled = this.spritePool.pop();
    const sprite = recycled ?? new Sprite(tex);
    sprite.texture = tex;
    sprite.anchor.set(0.5);
    sprite.position.set(0, 0);
    sprite.scale.set(1, 1);
    sprite.rotation = 0;
    sprite.tint = 0xffffff;
    sprite.alpha = 1;
    sprite.visible = true;
    const parent = additive ? this.addContainer : this.normalContainer;
    parent.addChild(sprite);
    return sprite;
  }

  private releaseSprite(sprite: Sprite | null): void {
    if (!sprite) return;
    if (sprite.parent) {
      sprite.parent.removeChild(sprite);
    }
    sprite.visible = false;
    if (this.spritePool.length < MAX_ATTACK_PARTICLES + 48) {
      this.spritePool.push(sprite);
    } else {
      sprite.destroy();
    }
  }

  private spawnParticle(
    anim: ActiveAttackInstance,
    textureKey: DeathParticleTextureKey,
    additive: boolean,
    init: Omit<AttackParticle, 'sprite'>
  ): boolean {
    if (anim.particles.length >= MAX_ATTACK_PARTICLES_PER_ANIM) return false;
    if (this.getActiveParticleCount() >= MAX_ATTACK_PARTICLES) return false;
    const sprite = this.acquireSprite(textureKey, additive);
    sprite.x = init.x;
    sprite.y = init.y;
    sprite.width = Math.max(1, init.startSize * init.aspect);
    sprite.height = Math.max(1, init.startSize);
    sprite.rotation = init.rotation;
    sprite.tint = init.color;
    sprite.alpha = init.baseAlpha;
    anim.particles.push({ ...init, sprite });
    return true;
  }

  private scaledCount(baseCount: number): number {
    if (this.isDegraded()) {
      return Math.max(1, Math.floor(baseCount * 0.5));
    }
    return baseCount;
  }

  /**
   * Inicia una animación de ataque a partir de un evento efímero, respetando la visibilidad en TV/remotos.
   * Devuelve el modo de visibilidad aplicado ('full' | 'impact_only' | 'none').
   */
  public trigger(
    event: AttackAnimationEvent,
    entities: Entity[],
    visibilities: TokenVisibility[] = [],
    isPlayerPreview = false,
    fogEnabled = true,
    gridSize = 70,
    totalVisibleRegion?: ExploredMultiPolygon,
    tokensLayer?: TokensLayer | null
  ): AttackVisibilityMode {
    if (!this.enabled) return 'none';

    const evaluatePlayerVisibility = !this.isMaster || isPlayerPreview;
    const attacker = entities.find((e) => e.id === event.attackerId && e.type === 'token');
    const target = entities.find((e) => e.id === event.targetId && e.type === 'token');

    const visibilityMode = resolveAttackVisibilityMode(
      attacker,
      target,
      evaluatePlayerVisibility,
      fogEnabled,
      visibilities,
      totalVisibleRegion
    );
    if (visibilityMode === 'none' || !target) {
      return 'none';
    }

    const liveTarget = tokensLayer?.getTokenLiveBounds(target.id);
    const liveAttacker = attacker ? tokensLayer?.getTokenLiveBounds(attacker.id) : null;
    const tx = liveTarget ? liveTarget.x : target.x;
    const ty = liveTarget ? liveTarget.y : target.y;
    const baseGrid = gridSize > 0 ? gridSize : 70;
    const targetRadius = liveTarget
      ? liveTarget.radius
      : Math.max(22, (baseGrid * 0.5) * Math.max(0.5, Math.abs(target.scaleX || 1)));

    // Si el atacante está oculto para TV/remotos ('impact_only'), nunca revelar su posición real
    let ax = liveAttacker ? liveAttacker.x : attacker?.x ?? tx - baseGrid * 1.5;
    let ay = liveAttacker ? liveAttacker.y : attacker?.y ?? ty;
    if (visibilityMode === 'impact_only') {
      ax = tx - targetRadius * 1.4;
      ay = ty - targetRadius * 0.5;
    }

    const dx = tx - ax;
    const dy = ty - ay;
    const distance = Math.max(1, Math.hypot(dx, dy));
    const angle = Math.atan2(dy, dx);
    const perpX = -Math.sin(angle);
    const perpY = Math.cos(angle);
    const missSide = this.rand() > 0.5 ? 1 : -1;
    const missOffsetX = perpX * targetRadius * 0.95 * missSide + Math.cos(angle) * targetRadius * 0.35;
    const missOffsetY = perpY * targetRadius * 0.95 * missSide + Math.sin(angle) * targetRadius * 0.35;

    const spellVariant: AttackSpellVariant = event.spellVariant ?? 'arcane';
    const soundPlan = getAttackAnimationSoundPlan(event.type, event.outcome, spellVariant);
    const durationSec = Math.max(0.6, Math.min(1.5, event.durationMs / 1000));

    // En modo 'impact_only' para proyectiles (flecha/hechizo), saltar el vuelo desde el atacante oculto
    const skipTravel = visibilityMode === 'impact_only' && (event.type === 'arrow' || event.type === 'spell');
    const initialElapsed = skipTravel ? Math.max(0, soundPlan.impactProgress * durationSec - 0.06) : 0;

    let heroSprite: Sprite | null = null;
    let secondaryHeroSprite: Sprite | null = null;

    if (event.type === 'sword') {
      heroSprite = this.acquireSprite('slashArc', true);
      heroSprite.visible = false;
      if (event.outcome === 'crit') {
        secondaryHeroSprite = this.acquireSprite('slashArc', true);
        secondaryHeroSprite.visible = false;
      }
    } else if (event.type === 'mace') {
      heroSprite = this.acquireSprite('maceHead', false);
      heroSprite.visible = false;
    } else if (event.type === 'fist') {
      heroSprite = this.acquireSprite('impactLines', true);
      heroSprite.visible = false;
    } else if (event.type === 'arrow') {
      heroSprite = this.acquireSprite('arrowShaft', false);
      heroSprite.visible = !skipTravel;
    } else if (event.type === 'spell') {
      const vMeta = ATTACK_SPELL_VARIANT_MAP[spellVariant];
      heroSprite = this.acquireSprite('softGlow', true);
      heroSprite.tint = vMeta.primaryColor;
      heroSprite.visible = !skipTravel;
      secondaryHeroSprite = this.acquireSprite('softGlow', true);
      secondaryHeroSprite.tint = vMeta.coreColor;
      secondaryHeroSprite.visible = !skipTravel;
    }

    const instance: ActiveAttackInstance = {
      event,
      visibilityMode,
      soundPlan,
      ax,
      ay,
      tx,
      ty,
      targetRadius,
      angle,
      distance,
      elapsed: initialElapsed,
      durationSec,
      impactTriggered: false,
      trailTimer: 0,
      heroSprite,
      secondaryHeroSprite,
      crackSprite: null,
      stuckArrowSprite: null,
      missOffsetX,
      missOffsetY,
      recoilPeak: event.outcome === 'miss' ? 0 : event.outcome === 'crit' ? targetRadius * 0.42 : targetRadius * 0.24,
      recoilActive: false,
      shakePeak:
        event.outcome === 'crit'
          ? 9
          : event.type === 'mace'
          ? event.outcome === 'miss'
            ? 3
            : 5.5
          : event.outcome === 'hit' && event.type === 'spell'
          ? 4
          : 0,
      shakeAge: 0,
      shakeDuration: event.outcome === 'crit' ? 0.34 : 0.2,
      particles: [],
      spellVariant
    };

    this.activeAnimations.push(instance);

    // Sonido inicial sincronizado (p. ej. silbido de flecha al salir)
    if (soundPlan.launchSoundId && !skipTravel) {
      this.onPlaySound?.(soundPlan.launchSoundId);
    }

    return visibilityMode;
  }

  private triggerImpact(anim: ActiveAttackInstance): void {
    anim.impactTriggered = true;
    anim.shakeAge = 0;

    // Sonido sincronizado exactamente en el instante del impacto
    this.onPlaySound?.(anim.soundPlan.impactSoundId);

    const { event, tx, ty, targetRadius: r, angle } = anim;
    const isCrit = event.outcome === 'crit';
    const isMiss = event.outcome === 'miss';
    const ix = isMiss ? tx + anim.missOffsetX : tx;
    const iy = isMiss ? ty + anim.missOffsetY : ty;
    const critScale = isCrit ? 1.45 : 1.0;

    if (event.type === 'sword') {
      // Destello suave de tajo en el objetivo
      if (!isMiss) {
        this.spawnParticle(anim, 'softGlow', true, {
          x: ix,
          y: iy,
          vx: 0,
          vy: 0,
          age: 0,
          life: isCrit ? 0.24 : 0.16,
          startSize: r * (isCrit ? 2.6 : 1.6),
          endSize: r * (isCrit ? 3.2 : 1.9),
          aspect: 1,
          baseAlpha: isCrit ? 0.92 : 0.68,
          color: isCrit ? 0xfde047 : 0xe0f2fe,
          rotation: 0,
          spin: 0,
          gravity: 0,
          drag: 1
        });
      }
      // Chispas tangenciales al corte
      const sparkCount = this.scaledCount(isMiss ? 5 : isCrit ? 22 : 12);
      for (let i = 0; i < sparkCount; i++) {
        const spread = (this.rand() - 0.5) * 1.4;
        const dir = angle + Math.PI * 0.35 * (this.rand() > 0.5 ? 1 : -1) + spread;
        const spd = r * (3.0 + this.rand() * 5.2) * critScale;
        this.spawnParticle(anim, 'sparkStreak', true, {
          x: ix + (this.rand() - 0.5) * r * 0.5,
          y: iy + (this.rand() - 0.5) * r * 0.5,
          vx: Math.cos(dir) * spd,
          vy: Math.sin(dir) * spd,
          age: 0,
          life: 0.22 + this.rand() * 0.24,
          startSize: Math.max(5, r * (0.14 + this.rand() * 0.12) * critScale),
          endSize: Math.max(2, r * 0.05),
          aspect: 2.3,
          baseAlpha: 0.95,
          color: isCrit ? (this.rand() > 0.35 ? 0xfde047 : 0xf97316) : 0xe0f2fe,
          rotation: dir,
          spin: 0,
          gravity: r * 3.5,
          drag: 0.92,
          alignToVelocity: true
        });
      }
      return;
    }

    if (event.type === 'mace') {
      // Grietas breves en el suelo bajo el impacto
      anim.crackSprite = this.acquireSprite('groundCrack', false);
      anim.crackSprite.x = ix;
      anim.crackSprite.y = iy + r * 0.12;
      const crackSize = r * (isCrit ? 2.5 : isMiss ? 1.5 : 2.0);
      anim.crackSprite.width = crackSize;
      anim.crackSprite.height = crackSize * 0.85;
      anim.crackSprite.tint = 0x1c1917;
      anim.crackSprite.alpha = isMiss ? 0.58 : 0.85;
      anim.crackSprite.rotation = this.rand() * Math.PI * 2;

      // Destello de impacto contundente
      if (!isMiss) {
        this.spawnParticle(anim, 'softGlow', true, {
          x: ix,
          y: iy,
          vx: 0,
          vy: 0,
          age: 0,
          life: isCrit ? 0.22 : 0.14,
          startSize: r * (isCrit ? 2.8 : 1.7),
          endSize: r * (isCrit ? 3.5 : 2.2),
          aspect: 1,
          baseAlpha: isCrit ? 0.9 : 0.6,
          color: isCrit ? 0xfbbf24 : 0xfef3c7,
          rotation: 0,
          spin: 0,
          gravity: 0,
          drag: 1
        });
      }

      // Onda radial de polvo
      const dustCount = this.scaledCount(isMiss ? 8 : isCrit ? 18 : 12);
      for (let i = 0; i < dustCount; i++) {
        const a = (i / Math.max(1, dustCount)) * Math.PI * 2 + (this.rand() - 0.5) * 0.35;
        const spd = r * (1.8 + this.rand() * 2.4) * critScale;
        this.spawnParticle(anim, 'smokePuff', false, {
          x: ix + Math.cos(a) * r * 0.25,
          y: iy + Math.sin(a) * r * 0.25,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          age: 0,
          life: 0.42 + this.rand() * 0.28,
          startSize: r * (0.45 + this.rand() * 0.25) * critScale,
          endSize: r * (1.1 + this.rand() * 0.4) * critScale,
          aspect: 1.1,
          baseAlpha: 0.62,
          color: this.rand() > 0.5 ? 0xa8a29e : 0x78716c,
          rotation: this.rand() * Math.PI * 2,
          spin: (this.rand() - 0.5) * 2.2,
          gravity: 0,
          drag: 0.88
        });
      }

      // Esquirlas / gravilla despedida
      const chipCount = this.scaledCount(isMiss ? 4 : isCrit ? 14 : 8);
      for (let i = 0; i < chipCount; i++) {
        const a = this.rand() * Math.PI * 2;
        const spd = r * (2.6 + this.rand() * 3.8) * critScale;
        this.spawnParticle(anim, 'splinter', false, {
          x: ix,
          y: iy,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd - r * 1.5,
          age: 0,
          life: 0.32 + this.rand() * 0.25,
          startSize: Math.max(5, r * 0.16 * critScale),
          endSize: Math.max(3, r * 0.1),
          aspect: 1.6,
          baseAlpha: 0.88,
          color: isCrit ? 0xf59e0b : 0x9ca3af,
          rotation: a,
          spin: (this.rand() - 0.5) * 9,
          gravity: r * 9,
          drag: 0.94
        });
      }
      return;
    }

    if (event.type === 'fist') {
      // Destello rápido y líneas cinéticas de impacto
      this.spawnParticle(anim, 'softGlow', true, {
        x: ix,
        y: iy,
        vx: 0,
        vy: 0,
        age: 0,
        life: isCrit ? 0.22 : 0.14,
        startSize: r * (isMiss ? 0.9 : isCrit ? 2.4 : 1.5),
        endSize: r * (isMiss ? 1.4 : isCrit ? 3.0 : 1.9),
        aspect: 1,
        baseAlpha: isMiss ? 0.35 : isCrit ? 0.92 : 0.72,
        color: isCrit ? 0xfde047 : 0xfef3c7,
        rotation: 0,
        spin: 0,
        gravity: 0,
        drag: 1
      });
      const streakCount = this.scaledCount(isMiss ? 5 : isCrit ? 16 : 9);
      for (let i = 0; i < streakCount; i++) {
        const a = angle + (this.rand() - 0.5) * (isMiss ? 0.55 : 2.1);
        const spd = r * (3.2 + this.rand() * 4.4) * critScale;
        this.spawnParticle(anim, 'sparkStreak', true, {
          x: ix,
          y: iy,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          age: 0,
          life: 0.18 + this.rand() * 0.18,
          startSize: Math.max(6, r * 0.18 * critScale),
          endSize: Math.max(3, r * 0.06),
          aspect: 2.2,
          baseAlpha: isMiss ? 0.55 : 0.92,
          color: isCrit ? 0xfbbf24 : 0xffffff,
          rotation: a,
          spin: 0,
          gravity: 0,
          drag: 0.89,
          alignToVelocity: true
        });
      }
      return;
    }

    if (event.type === 'arrow') {
      if (!isMiss) {
        // La flecha se clava brevemente en el objetivo
        anim.stuckArrowSprite = this.acquireSprite('arrowShaft', false);
        anim.stuckArrowSprite.x = tx - Math.cos(angle) * r * 0.35;
        anim.stuckArrowSprite.y = ty - Math.sin(angle) * r * 0.35;
        anim.stuckArrowSprite.width = r * 1.45;
        anim.stuckArrowSprite.height = r * 0.36;
        anim.stuckArrowSprite.rotation = angle;
        anim.stuckArrowSprite.tint = isCrit ? 0xfde68a : 0xffffff;

        this.spawnParticle(anim, 'softGlow', true, {
          x: tx,
          y: ty,
          vx: 0,
          vy: 0,
          age: 0,
          life: isCrit ? 0.22 : 0.14,
          startSize: r * (isCrit ? 2.2 : 1.3),
          endSize: r * (isCrit ? 2.8 : 1.6),
          aspect: 1,
          baseAlpha: isCrit ? 0.92 : 0.65,
          color: isCrit ? 0xfde047 : 0xfef3c7,
          rotation: 0,
          spin: 0,
          gravity: 0,
          drag: 1
        });
        const burst = this.scaledCount(isCrit ? 16 : 8);
        for (let i = 0; i < burst; i++) {
          const a = angle + Math.PI + (this.rand() - 0.5) * 1.6;
          const spd = r * (2.2 + this.rand() * 3.8) * critScale;
          this.spawnParticle(anim, 'sparkStreak', true, {
            x: tx,
            y: ty,
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd,
            age: 0,
            life: 0.2 + this.rand() * 0.2,
            startSize: Math.max(5, r * 0.14 * critScale),
            endSize: 2,
            aspect: 2.0,
            baseAlpha: 0.9,
            color: isCrit ? 0xfbbf24 : 0xf8fafc,
            rotation: a,
            spin: 0,
            gravity: r * 4,
            drag: 0.91,
            alignToVelocity: true
          });
        }
      } else {
        // Fallo: la flecha pasa de largo y cae al suelo con un pequeño polvo
        const dust = this.scaledCount(5);
        for (let i = 0; i < dust; i++) {
          const a = this.rand() * Math.PI * 2;
          const spd = r * (1.0 + this.rand() * 1.5);
          this.spawnParticle(anim, 'smokePuff', false, {
            x: tx + anim.missOffsetX * 1.5,
            y: ty + anim.missOffsetY * 1.5,
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd,
            age: 0,
            life: 0.32 + this.rand() * 0.18,
            startSize: r * 0.32,
            endSize: r * 0.72,
            aspect: 1,
            baseAlpha: 0.45,
            color: 0xa8a29e,
            rotation: this.rand() * Math.PI * 2,
            spin: 1,
            gravity: 0,
            drag: 0.88
          });
        }
      }
      return;
    }

    if (event.type === 'spell') {
      const vMeta = ATTACK_SPELL_VARIANT_MAP[anim.spellVariant];
      // Destello radial del estallido mágico
      this.spawnParticle(anim, 'softGlow', true, {
        x: ix,
        y: iy,
        vx: 0,
        vy: 0,
        age: 0,
        life: isMiss ? 0.22 : isCrit ? 0.34 : 0.24,
        startSize: r * (isMiss ? 1.1 : isCrit ? 3.2 : 2.1),
        endSize: r * (isMiss ? 1.8 : isCrit ? 4.4 : 2.9),
        aspect: 1,
        baseAlpha: isMiss ? 0.45 : isCrit ? 0.96 : 0.82,
        color: vMeta.coreColor,
        rotation: 0,
        spin: 0,
        gravity: 0,
        drag: 1
      });

      const texKey: DeathParticleTextureKey =
        anim.spellVariant === 'fire'
          ? 'flameTongue'
          : anim.spellVariant === 'ice'
          ? 'frostCrystal'
          : anim.spellVariant === 'poison'
          ? 'poisonBubble'
          : 'sparkStreak';
      const additive = anim.spellVariant !== 'poison';
      const burstCount = this.scaledCount(isMiss ? 8 : isCrit ? 28 : 16);
      for (let i = 0; i < burstCount; i++) {
        const a = (i / Math.max(1, burstCount)) * Math.PI * 2 + (this.rand() - 0.5) * 0.4;
        const spd = r * (2.0 + this.rand() * 4.4) * critScale * (isMiss ? 0.65 : 1);
        this.spawnParticle(anim, texKey, additive, {
          x: ix,
          y: iy,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          age: 0,
          life: 0.34 + this.rand() * 0.28,
          startSize: Math.max(8, r * (0.28 + this.rand() * 0.22) * critScale),
          endSize: Math.max(3, r * 0.08),
          aspect: texKey === 'sparkStreak' ? 2.2 : texKey === 'flameTongue' ? 0.72 : 1,
          baseAlpha: 0.94,
          color: this.rand() > 0.35 ? vMeta.primaryColor : vMeta.secondaryColor,
          rotation: a,
          spin: (this.rand() - 0.5) * 4,
          gravity: anim.spellVariant === 'fire' ? -r * 2.2 : anim.spellVariant === 'poison' ? -r * 1.4 : 0,
          drag: 0.9,
          alignToVelocity: texKey === 'sparkStreak'
        });
      }
    }
  }

  public tick(deltaSec: number, tokensLayer?: TokensLayer | null): void {
    this.recordFrameDelta(deltaSec);
    if (!this.enabled || this.activeAnimations.length === 0) return;

    const dt = Math.max(0, Math.min(0.1, deltaSec));

    for (let i = this.activeAnimations.length - 1; i >= 0; i--) {
      const anim = this.activeAnimations[i];
      anim.elapsed += dt;
      const p = Math.min(1, anim.elapsed / anim.durationSec);
      const impactP = anim.soundPlan.impactProgress;

      if (!anim.impactTriggered && p >= impactP) {
        this.triggerImpact(anim);
      }

      if (anim.impactTriggered) {
        anim.shakeAge += dt;
      }

      this.updateHeroVisuals(anim, p, impactP, dt);
      this.updateRecoil(anim, p, impactP, tokensLayer);
      this.updateParticles(anim, dt);

      if (anim.elapsed >= anim.durationSec && anim.particles.length === 0) {
        if (tokensLayer && anim.recoilActive) {
          tokensLayer.applyAttackRecoil(anim.event.targetId, 0, 0);
        }
        this.releaseSprite(anim.heroSprite);
        this.releaseSprite(anim.secondaryHeroSprite);
        this.releaseSprite(anim.crackSprite);
        this.releaseSprite(anim.stuckArrowSprite);
        this.activeAnimations.splice(i, 1);
      }
    }
  }

  private updateHeroVisuals(
    anim: ActiveAttackInstance,
    p: number,
    impactP: number,
    dt: number
  ): void {
    const { event, ax, ay, tx, ty, targetRadius: r, angle, distance } = anim;
    const isCrit = event.outcome === 'crit';
    const isMiss = event.outcome === 'miss';
    const ix = isMiss ? tx + anim.missOffsetX : tx;
    const iy = isMiss ? ty + anim.missOffsetY : ty;

    if (event.type === 'sword' && anim.heroSprite) {
      // Arco de tajo barriendo el objetivo entre 0.14 y 0.68
      const sweepStart = 0.14;
      const sweepEnd = isCrit ? 0.72 : 0.62;
      if (p >= sweepStart && p <= sweepEnd) {
        const sp = (p - sweepStart) / (sweepEnd - sweepStart);
        const env = Math.sin(sp * Math.PI);
        const size = r * (isCrit ? 3.1 : isMiss ? 1.9 : 2.4) * (0.75 + sp * 0.45);
        anim.heroSprite.visible = true;
        anim.heroSprite.x = ix + Math.cos(angle) * r * (sp - 0.5) * 0.45;
        anim.heroSprite.y = iy + Math.sin(angle) * r * (sp - 0.5) * 0.45;
        anim.heroSprite.width = size;
        anim.heroSprite.height = size;
        anim.heroSprite.rotation = angle - 0.9 + sp * 1.9;
        anim.heroSprite.tint = isCrit ? 0xfde047 : isMiss ? 0x94a3b8 : 0xe0f2fe;
        anim.heroSprite.alpha = env * (isMiss ? 0.6 : 0.96);

        if (anim.secondaryHeroSprite) {
          anim.secondaryHeroSprite.visible = true;
          anim.secondaryHeroSprite.x = ix;
          anim.secondaryHeroSprite.y = iy;
          anim.secondaryHeroSprite.width = size * 0.88;
          anim.secondaryHeroSprite.height = size * 0.88;
          anim.secondaryHeroSprite.rotation = angle + 1.1 - sp * 1.8;
          anim.secondaryHeroSprite.tint = 0xf97316;
          anim.secondaryHeroSprite.alpha = env * 0.88;
        }
      } else {
        anim.heroSprite.visible = false;
        if (anim.secondaryHeroSprite) anim.secondaryHeroSprite.visible = false;
      }
      return;
    }

    if (event.type === 'mace') {
      if (anim.heroSprite) {
        if (p < impactP) {
          const tp = p / Math.max(0.01, impactP);
          // Elevación y caída acelerada sobre el objetivo
          const lift = Math.sin(tp * Math.PI * 0.55) * r * 1.65 * (1 - tp * tp);
          const fall = 1 - Math.pow(1 - tp, 2.2);
          anim.heroSprite.visible = true;
          anim.heroSprite.x = ix - Math.cos(angle) * r * 0.45 * (1 - fall);
          anim.heroSprite.y = iy - r * 1.35 * (1 - fall) - lift;
          const sz = r * (isCrit ? 1.85 : 1.45);
          anim.heroSprite.width = sz * 0.72;
          anim.heroSprite.height = sz;
          anim.heroSprite.rotation = -1.25 + fall * 1.45;
          anim.heroSprite.tint = isCrit ? 0xfef08a : 0xffffff;
          anim.heroSprite.alpha = Math.min(1, tp * 3);
        } else {
          const post = (p - impactP) / Math.max(0.01, 1 - impactP);
          anim.heroSprite.visible = post < 0.42;
          anim.heroSprite.x = ix;
          anim.heroSprite.y = iy - r * 0.08;
          anim.heroSprite.rotation = 0.2;
          anim.heroSprite.alpha = Math.max(0, 1 - post / 0.42);
        }
      }
      if (anim.crackSprite) {
        const post = Math.max(0, (p - impactP) / Math.max(0.01, 1 - impactP));
        anim.crackSprite.alpha = (isMiss ? 0.55 : 0.85) * Math.pow(1 - post, 1.4);
      }
      return;
    }

    if (event.type === 'fist' && anim.heroSprite) {
      if (p >= impactP - 0.08 && p <= impactP + 0.42) {
        const fp = (p - (impactP - 0.08)) / 0.5;
        const env = Math.sin(fp * Math.PI);
        const sz = r * (isMiss ? 1.4 : isCrit ? 3.0 : 2.15) * (0.65 + fp * 0.65);
        anim.heroSprite.visible = true;
        anim.heroSprite.x = ix;
        anim.heroSprite.y = iy;
        anim.heroSprite.width = sz;
        anim.heroSprite.height = sz;
        anim.heroSprite.rotation = angle + fp * 0.5;
        anim.heroSprite.tint = isCrit ? 0xfde047 : isMiss ? 0x94a3b8 : 0xfef3c7;
        anim.heroSprite.alpha = env * (isMiss ? 0.55 : 0.95);
      } else {
        anim.heroSprite.visible = false;
      }
      return;
    }

    if (event.type === 'arrow') {
      const endX = isMiss ? tx + anim.missOffsetX * 1.5 : tx;
      const endY = isMiss ? ty + anim.missOffsetY * 1.5 : ty;
      const arcHeight = Math.min(95, distance * 0.16);

      if (anim.heroSprite) {
        if (p < impactP) {
          const tp = Math.max(0, Math.min(1, p / Math.max(0.01, impactP)));
          const cx = ax + (endX - ax) * tp;
          const cy = ay + (endY - ay) * tp - Math.sin(tp * Math.PI) * arcHeight;
          const nextTp = Math.min(1, tp + 0.03);
          const nx = ax + (endX - ax) * nextTp;
          const ny = ay + (endY - ay) * nextTp - Math.sin(nextTp * Math.PI) * arcHeight;
          const flightAngle = Math.atan2(ny - cy, nx - cx);

          anim.heroSprite.visible = true;
          anim.heroSprite.x = cx;
          anim.heroSprite.y = cy;
          anim.heroSprite.width = r * (isCrit ? 1.7 : 1.45);
          anim.heroSprite.height = r * (isCrit ? 0.42 : 0.36);
          anim.heroSprite.rotation = flightAngle;
          anim.heroSprite.tint = isCrit ? 0xfde047 : 0xffffff;
          anim.heroSprite.alpha = 1;

          // Estela suave del vuelo de la flecha
          anim.trailTimer -= dt;
          if (anim.trailTimer <= 0) {
            anim.trailTimer = this.isDegraded() ? 0.05 : 0.025;
            this.spawnParticle(anim, 'sparkStreak', true, {
              x: cx - Math.cos(flightAngle) * r * 0.4,
              y: cy - Math.sin(flightAngle) * r * 0.4,
              vx: -Math.cos(flightAngle) * r * 0.6,
              vy: -Math.sin(flightAngle) * r * 0.6,
              age: 0,
              life: 0.16,
              startSize: Math.max(4, r * 0.16),
              endSize: 2,
              aspect: 2.2,
              baseAlpha: isCrit ? 0.85 : 0.55,
              color: isCrit ? 0xfde047 : 0xe2e8f0,
              rotation: flightAngle,
              spin: 0,
              gravity: 0,
              drag: 0.94
            });
          }
        } else if (isMiss) {
          // Flecha desviada caída en el suelo que se desvanece suavemente
          const post = (p - impactP) / Math.max(0.01, 1 - impactP);
          anim.heroSprite.visible = true;
          anim.heroSprite.x = endX;
          anim.heroSprite.y = endY;
          anim.heroSprite.alpha = Math.max(0, 1 - post);
        } else {
          anim.heroSprite.visible = false;
        }
      }

      if (anim.stuckArrowSprite) {
        const post = Math.max(0, (p - impactP) / Math.max(0.01, 1 - impactP));
        const wobble = Math.sin(post * 24) * 0.06 * (1 - post);
        anim.stuckArrowSprite.rotation = angle + wobble;
        anim.stuckArrowSprite.alpha = post > 0.55 ? Math.max(0, 1 - (post - 0.55) / 0.45) : 1;
      }
      return;
    }

    if (event.type === 'spell') {
      const vMeta = ATTACK_SPELL_VARIANT_MAP[anim.spellVariant];
      const endX = isMiss ? tx + anim.missOffsetX * 1.3 : tx;
      const endY = isMiss ? ty + anim.missOffsetY * 1.3 : ty;
      const arcLift = Math.min(60, distance * 0.1);

      if (anim.heroSprite) {
        if (p < impactP) {
          const tp = Math.max(0, Math.min(1, p / Math.max(0.01, impactP)));
          const cx = ax + (endX - ax) * tp;
          const cy = ay + (endY - ay) * tp - Math.sin(tp * Math.PI) * arcLift;
          const pulse = 0.92 + Math.sin(anim.elapsed * 26) * 0.14;
          const orbSize = r * (isCrit ? 1.55 : 1.2) * pulse;

          anim.heroSprite.visible = true;
          anim.heroSprite.x = cx;
          anim.heroSprite.y = cy;
          anim.heroSprite.width = orbSize;
          anim.heroSprite.height = orbSize;
          anim.heroSprite.tint = vMeta.primaryColor;
          anim.heroSprite.alpha = 0.96;

          if (anim.secondaryHeroSprite) {
            anim.secondaryHeroSprite.visible = true;
            anim.secondaryHeroSprite.x = cx;
            anim.secondaryHeroSprite.y = cy;
            anim.secondaryHeroSprite.width = orbSize * 0.56;
            anim.secondaryHeroSprite.height = orbSize * 0.56;
            anim.secondaryHeroSprite.tint = vMeta.coreColor;
            anim.secondaryHeroSprite.alpha = 0.98;
          }

          anim.trailTimer -= dt;
          if (anim.trailTimer <= 0) {
            anim.trailTimer = this.isDegraded() ? 0.045 : 0.02;
            const trailTex: DeathParticleTextureKey =
              anim.spellVariant === 'fire'
                ? 'flameTongue'
                : anim.spellVariant === 'ice'
                ? 'frostCrystal'
                : anim.spellVariant === 'poison'
                ? 'poisonBubble'
                : 'softGlow';
            this.spawnParticle(anim, trailTex, anim.spellVariant !== 'poison', {
              x: cx + (this.rand() - 0.5) * r * 0.3,
              y: cy + (this.rand() - 0.5) * r * 0.3,
              vx: (this.rand() - 0.5) * r * 0.8,
              vy: (this.rand() - 0.5) * r * 0.8,
              age: 0,
              life: 0.24 + this.rand() * 0.16,
              startSize: Math.max(7, r * 0.42),
              endSize: Math.max(2, r * 0.1),
              aspect: trailTex === 'flameTongue' ? 0.72 : 1,
              baseAlpha: 0.85,
              color: this.rand() > 0.4 ? vMeta.primaryColor : vMeta.secondaryColor,
              rotation: this.rand() * Math.PI * 2,
              spin: (this.rand() - 0.5) * 3,
              gravity: 0,
              drag: 0.92
            });
          }
        } else {
          anim.heroSprite.visible = false;
          if (anim.secondaryHeroSprite) anim.secondaryHeroSprite.visible = false;
        }
      }
    }
  }

  private updateRecoil(
    anim: ActiveAttackInstance,
    p: number,
    impactP: number,
    tokensLayer?: TokensLayer | null
  ): void {
    if (!tokensLayer || anim.recoilPeak <= 0 || !anim.impactTriggered) return;
    const post = (p - impactP) / Math.max(0.01, 1 - impactP);
    if (post <= 0.48) {
      const rp = post / 0.48;
      // Empujón rápido al recibir el golpe y regreso elástico al sitio
      const mag = Math.sin(rp * Math.PI) * anim.recoilPeak;
      const ox = Math.cos(anim.angle) * mag;
      const oy = Math.sin(anim.angle) * mag;
      anim.recoilActive = true;
      tokensLayer.applyAttackRecoil(anim.event.targetId, ox, oy);
    } else if (anim.recoilActive) {
      anim.recoilActive = false;
      tokensLayer.applyAttackRecoil(anim.event.targetId, 0, 0);
    }
  }

  private updateParticles(anim: ActiveAttackInstance, dt: number): void {
    for (let i = anim.particles.length - 1; i >= 0; i--) {
      const pt = anim.particles[i];
      pt.age += dt;
      if (pt.age >= pt.life) {
        this.releaseSprite(pt.sprite);
        anim.particles.splice(i, 1);
        continue;
      }

      const lp = pt.age / Math.max(0.01, pt.life);
      const dragPow = Math.pow(pt.drag, dt * 60);
      pt.vx *= dragPow;
      pt.vy = pt.vy * dragPow + pt.gravity * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.rotation += pt.spin * dt;

      const sz = pt.startSize + (pt.endSize - pt.startSize) * lp;
      const sp = pt.sprite;
      sp.x = pt.x;
      sp.y = pt.y;
      sp.width = Math.max(1, sz * pt.aspect);
      sp.height = Math.max(1, sz);
      sp.rotation = pt.alignToVelocity ? Math.atan2(pt.vy, pt.vx || 0.001) : pt.rotation;
      sp.tint = pt.color;
      sp.alpha = Math.max(0, pt.baseAlpha * Math.pow(1 - lp, 1.35));
    }
  }

  /**
   * Devuelve el temblor de cámara activo (desactivado automáticamente por debajo de 30 FPS).
   */
  public getCameraShakeOffset(): { x: number; y: number } {
    if (this.isDegraded() || this.activeAnimations.length === 0) {
      return { x: 0, y: 0 };
    }
    let sx = 0;
    let sy = 0;
    for (const anim of this.activeAnimations) {
      if (!anim.impactTriggered || anim.shakePeak <= 0 || anim.shakeAge >= anim.shakeDuration) continue;
      const decay = 1 - anim.shakeAge / anim.shakeDuration;
      const amp = anim.shakePeak * decay * decay;
      sx += Math.sin(anim.shakeAge * 92 + anim.angle) * amp;
      sy += Math.cos(anim.shakeAge * 79 + anim.angle * 1.7) * amp;
    }
    return { x: sx, y: sy };
  }

  public clearAll(tokensLayer?: TokensLayer | null): void {
    for (const anim of this.activeAnimations) {
      if (tokensLayer && anim.recoilActive) {
        tokensLayer.applyAttackRecoil(anim.event.targetId, 0, 0);
      }
      for (const pt of anim.particles) {
        this.releaseSprite(pt.sprite);
      }
      anim.particles.length = 0;
      this.releaseSprite(anim.heroSprite);
      this.releaseSprite(anim.secondaryHeroSprite);
      this.releaseSprite(anim.crackSprite);
      this.releaseSprite(anim.stuckArrowSprite);
    }
    this.activeAnimations = [];
  }
}
