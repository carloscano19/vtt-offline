import { Container, Sprite, Texture } from 'pixi.js';
import type { Entity, Point2D } from '../../types/entity';
import type { ExploredMultiPolygon, StatusAnimationIntensity } from '../../types/game';
import type { TokenVisibility } from '../../modules/vision/visibilityPolygon';
import { isPointInMultiPolygon } from '../../modules/vision/fogRegions';
import type { TokensLayer } from './TokensLayer';
import { DeathParticleTextureKey, getDeathParticleTexture } from './deathParticleTextures';

export type AnimatedStatusKind =
  | 'sleep'
  | 'stun'
  | 'freeze'
  | 'poison'
  | 'burn'
  | 'bleed'
  | 'love';

export type StatusQualityTier = 'full' | 'half' | 'tint_only';

export const MAX_STATUS_PARTICLES_PER_TOKEN = 25;
export const MAX_TOTAL_STATUS_PARTICLES = 300;
export const STATUS_DEGRADE_HALF_FPS = 30;
export const STATUS_STATIC_TINT_ONLY_FPS = 20;

const INTENSITY_SCALE: Record<StatusAnimationIntensity, number> = {
  low: 0.65,
  medium: 0.92,
  high: 1.0
};

/** Multiplicador de frecuencia de emisión (Media ≈ antigua Alta; Alta aún más vistosa). */
const INTENSITY_RATE_SCALE: Record<StatusAnimationIntensity, number> = {
  low: 0.72,
  medium: 1.15,
  high: 1.48
};

/** Multiplicador visual de tamaño por intensidad para lectura clara a zoom 100 % y TV. */
const INTENSITY_VISUAL_SCALE: Record<StatusAnimationIntensity, number> = {
  low: 0.88,
  medium: 1.08,
  high: 1.24
};

const INTENSITY_ALPHA_SCALE: Record<StatusAnimationIntensity, number> = {
  low: 0.85,
  medium: 1.0,
  high: 1.08
};

export interface StatusEffectsMetrics {
  enabled: boolean;
  intensity: StatusAnimationIntensity;
  qualityTier: StatusQualityTier;
  activeTokens: number;
  activeParticles: number;
  pooledSprites: number;
}

const STATUS_NAME_TO_KIND: Record<string, AnimatedStatusKind> = {
  dormido: 'sleep',
  dormida: 'sleep',
  aturdido: 'stun',
  aturdida: 'stun',
  congelado: 'freeze',
  congelada: 'freeze',
  envenenado: 'poison',
  envenenada: 'poison',
  quemado: 'burn',
  quemada: 'burn',
  sangrando: 'bleed',
  enamorado: 'love',
  enamorada: 'love'
};

export function resolveAnimatedStatusKind(statusType: string): AnimatedStatusKind | null {
  if (!statusType) return null;
  const key = statusType.trim().toLowerCase();
  return STATUS_NAME_TO_KIND[key] ?? null;
}

/**
 * Devuelve ÚNICAMENTE el último estado añadido que tenga animación (y sea visible para el visor).
 * Si el token tiene varios estados animados, nunca se combinan: prevalece el último añadido,
 * y al quitarlo pasa automáticamente al anterior que tenga animación.
 */
export function extractActiveAnimatedStatus(
  entity: Entity,
  evaluatePlayerVisibility: boolean
): AnimatedStatusKind | null {
  if (entity.type !== 'token' || !Array.isArray(entity.statuses) || entity.statuses.length === 0) {
    return null;
  }
  for (let i = entity.statuses.length - 1; i >= 0; i--) {
    const st = entity.statuses[i];
    if (!st) continue;
    if (evaluatePlayerVisibility && st.visibleToPlayers === false) continue;
    const kind = resolveAnimatedStatusKind(st.type);
    if (kind) return kind;
  }
  return null;
}

export function extractAnimatedStatuses(
  entity: Entity,
  evaluatePlayerVisibility: boolean
): AnimatedStatusKind[] {
  const active = extractActiveAnimatedStatus(entity, evaluatePlayerVisibility);
  return active ? [active] : [];
}

/**
 * Degradación automática por FPS:
 * - >= 30 FPS: calidad completa ('full')
 * - 20..29 FPS: mitad de partículas ('half')
 * - < 20 FPS: solo tinte estático sobre el token ('tint_only')
 */
export function getStatusQualityTier(smoothedFps: number): StatusQualityTier {
  if (!Number.isFinite(smoothedFps) || smoothedFps >= STATUS_DEGRADE_HALF_FPS) return 'full';
  if (smoothedFps >= STATUS_STATIC_TINT_ONLY_FPS) return 'half';
  return 'tint_only';
}

export function computeStatusParticleCapForToken(
  statusCount: number,
  intensity: StatusAnimationIntensity,
  smoothedFps: number,
  remainingGlobalBudget: number
): number {
  if (statusCount <= 0 || remainingGlobalBudget <= 0) return 0;
  const tier = getStatusQualityTier(smoothedFps);
  if (tier === 'tint_only') return 0;
  const intensityFactor = INTENSITY_SCALE[intensity] ?? INTENSITY_SCALE.medium;
  const fpsFactor = tier === 'half' ? 0.5 : 1.0;
  const desired = Math.max(
    1,
    Math.round(MAX_STATUS_PARTICLES_PER_TOKEN * intensityFactor * fpsFactor)
  );
  return Math.min(MAX_STATUS_PARTICLES_PER_TOKEN, desired, remainingGlobalBudget);
}

/**
 * Calcula el tinte estático sobre el sprite del token siguiendo la misma regla de animación única:
 * solo aplica el tinte del último estado animado activo (Congelado -> azul helado; Envenenado -> verde).
 */
export function computeCombinedStatusTint(statuses: readonly AnimatedStatusKind[]): number | null {
  if (statuses.length === 0) return null;
  const active = statuses[statuses.length - 1];
  if (active === 'freeze') return 0x4fb8ff;
  if (active === 'poison') return 0x68d64c;
  return null;
}

function isPointInPolygon(point: Point2D, vs: Point2D[]): boolean {
  const x = point.x;
  const y = point.y;
  let inside = false;
  for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
    const xi = vs[i].x;
    const yi = vs[i].y;
    const xj = vs[j].x;
    const yj = vs[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

interface StatusParticle {
  kind: AnimatedStatusKind;
  subKind:
    | 'sleep_z'
    | 'stun_star'
    | 'frost_rim'
    | 'frost_glint'
    | 'poison_bubble'
    | 'poison_mist'
    | 'burn_flame'
    | 'burn_ember'
    | 'burn_smoke'
    | 'bleed_drop'
    | 'bleed_stain'
    | 'love_float'
    | 'love_pulse';
  sprite: Sprite;
  /** Coordenadas relativas al centro del token (o absolutas para manchas en el suelo) */
  lx: number;
  ly: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  baseSize: number;
  aspect: number;
  baseAlpha: number;
  color: number;
  rotation: number;
  spin: number;
  gravity: number;
  phase: number;
  orbitIndex: number;
  worldAnchored: boolean;
  worldX: number;
  worldY: number;
  floorYOffset: number;
}

interface ActiveTokenStatusState {
  entityId: string;
  x: number;
  y: number;
  radius: number;
  statuses: AnimatedStatusKind[];
  elapsed: number;
  particles: StatusParticle[];
  emitTimers: Record<AnimatedStatusKind, number>;
  appliedTint: number | null;
}

/**
 * Capa PixiJS dedicada a los efectos animados de estado sobre tokens (Dormido, Aturdido,
 * Congelado, Envenenado, Quemado, Sangrando), con pool de sprites reutilizados,
 * límite por token (25) y global (300), y degradación automática por FPS (<30 / <20).
 */
export class StatusEffectsLayer extends Container {
  private isMaster: boolean;
  private enabled = true;
  private intensity: StatusAnimationIntensity = 'medium';
  private smoothedFps = 60;
  private spritePool: Sprite[] = [];
  private normalContainer: Container;
  private addContainer: Container;
  private tokenStates = new Map<string, ActiveTokenStatusState>();
  private rngState = 0x9e3779b9;

  constructor(isMaster: boolean) {
    super();
    this.isMaster = isMaster;
    this.normalContainer = new Container();
    this.normalContainer.label = 'StatusEffectsNormal';
    this.addContainer = new Container();
    this.addContainer.label = 'StatusEffectsAdd';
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

  public setSettings(enabled: boolean, intensity: StatusAnimationIntensity): void {
    this.enabled = enabled !== false;
    this.intensity =
      intensity === 'low' || intensity === 'high' ? intensity : 'medium';
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getIntensity(): StatusAnimationIntensity {
    return this.intensity;
  }

  public recordFrameDelta(rawDeltaSec: number): void {
    if (!Number.isFinite(rawDeltaSec) || rawDeltaSec <= 0) return;
    const clamped = Math.max(1 / 240, Math.min(0.25, rawDeltaSec));
    const instantFps = 1 / clamped;
    this.smoothedFps = this.smoothedFps * 0.85 + instantFps * 0.15;
  }

  public getSmoothedFps(): number {
    return this.smoothedFps;
  }

  public getQualityTier(): StatusQualityTier {
    return getStatusQualityTier(this.smoothedFps);
  }

  public getActiveTokenCount(): number {
    return this.tokenStates.size;
  }

  public getActiveParticleCount(): number {
    let total = 0;
    for (const st of this.tokenStates.values()) {
      total += st.particles.length;
    }
    return total;
  }

  public getTokenParticleCount(entityId: string): number {
    return this.tokenStates.get(entityId)?.particles.length ?? 0;
  }

  public getTokenActiveStatusKind(entityId: string): AnimatedStatusKind | null {
    const list = this.tokenStates.get(entityId)?.statuses;
    return list && list.length > 0 ? list[list.length - 1] : null;
  }

  public getTokenParticleKinds(entityId: string): AnimatedStatusKind[] {
    const st = this.tokenStates.get(entityId);
    if (!st) return [];
    return st.particles.map((p) => p.kind);
  }

  public getPooledSpriteCount(): number {
    return this.spritePool.length;
  }

  public getMetrics(): StatusEffectsMetrics {
    return {
      enabled: this.enabled,
      intensity: this.intensity,
      qualityTier: this.getQualityTier(),
      activeTokens: this.getActiveTokenCount(),
      activeParticles: this.getActiveParticleCount(),
      pooledSprites: this.getPooledSpriteCount()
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

  private releaseSprite(sprite: Sprite): void {
    if (sprite.parent) {
      sprite.parent.removeChild(sprite);
    }
    sprite.visible = false;
    if (this.spritePool.length < MAX_TOTAL_STATUS_PARTICLES + 64) {
      this.spritePool.push(sprite);
    } else {
      sprite.destroy();
    }
  }

  private releaseTokenParticles(state: ActiveTokenStatusState): void {
    for (let i = 0; i < state.particles.length; i++) {
      this.releaseSprite(state.particles[i].sprite);
    }
    state.particles.length = 0;
  }

  private releaseParticlesByKind(state: ActiveTokenStatusState, kind: AnimatedStatusKind): void {
    for (let i = state.particles.length - 1; i >= 0; i--) {
      if (state.particles[i].kind === kind) {
        this.releaseSprite(state.particles[i].sprite);
        state.particles.splice(i, 1);
      }
    }
  }

  private isTokenVisibleForViewer(
    entity: Entity,
    evaluatePlayerVisibility: boolean,
    fogEnabled: boolean,
    visibilities: TokenVisibility[],
    totalVisibleRegion?: ExploredMultiPolygon
  ): boolean {
    if (!evaluatePlayerVisibility) return true;
    if (entity.visibleToPlayers === false) return false;
    if (!fogEnabled) return true;

    const hasOwnVision = entity.side === 'jugador' && Boolean(entity.vision?.active);
    if (hasOwnVision) return true;

    const pt = { x: entity.x, y: entity.y };
    if (totalVisibleRegion && totalVisibleRegion.length > 0) {
      return isPointInMultiPolygon(pt, totalVisibleRegion);
    }
    return visibilities.some((v) => isPointInPolygon(pt, v.polygon));
  }

  private estimateTokenRadius(entity: Entity, gridSize: number, tokensLayer?: TokensLayer | null): number {
    const live = tokensLayer?.getTokenLiveBounds(entity.id);
    if (live && Number.isFinite(live.radius) && live.radius > 4) {
      return live.radius;
    }
    const avgScale = (Math.abs(entity.scaleX || 1) + Math.abs(entity.scaleY || 1)) / 2;
    const baseGrid = gridSize > 0 ? gridSize : 70;
    return Math.max(16, Math.min(260, (baseGrid * 0.5) * Math.max(0.35, Math.min(4, avgScale))));
  }

  /**
   * Sincroniza qué tokens tienen estados animados visibles y actualiza posiciones, radios y tintes.
   */
  public sync(
    entities: Entity[],
    visibilities: TokenVisibility[] = [],
    isPlayerPreview = false,
    fogEnabled = true,
    gridSize = 70,
    totalVisibleRegion?: ExploredMultiPolygon,
    tokensLayer?: TokensLayer | null
  ): void {
    if (!this.enabled) {
      this.clearAll(tokensLayer);
      return;
    }

    const evaluatePlayerVisibility = !this.isMaster || isPlayerPreview;
    const seenIds = new Set<string>();

    for (const entity of entities) {
      if (entity.type !== 'token') continue;
      if (
        !this.isTokenVisibleForViewer(
          entity,
          evaluatePlayerVisibility,
          fogEnabled,
          visibilities,
          totalVisibleRegion
        )
      ) {
        continue;
      }

      const statuses = extractAnimatedStatuses(entity, evaluatePlayerVisibility);
      if (statuses.length === 0) continue;

      seenIds.add(entity.id);
      const live = tokensLayer?.getTokenLiveBounds(entity.id);
      const x = live ? live.x : entity.x;
      const y = live ? live.y : entity.y;
      const radius = this.estimateTokenRadius(entity, gridSize, tokensLayer);
      const tint = computeCombinedStatusTint(statuses);

      let st = this.tokenStates.get(entity.id);
      if (!st) {
        st = {
          entityId: entity.id,
          x,
          y,
          radius,
          statuses,
          elapsed: this.rand() * 4,
          particles: [],
          emitTimers: {
            sleep: 0,
            stun: 0,
            freeze: 0,
            poison: 0,
            burn: 0,
            bleed: 0,
            love: 0
          },
          appliedTint: null
        };
        this.tokenStates.set(entity.id, st);
      } else {
        // Si cambió el estado animado activo, devolver los sprites del anterior al pool inmediatamente
        // y reiniciar el temporizador del nuevo para que arranque sin retraso
        for (const prevKind of st.statuses) {
          if (!statuses.includes(prevKind)) {
            this.releaseParticlesByKind(st, prevKind);
          }
        }
        for (const nextKind of statuses) {
          if (!st.statuses.includes(nextKind)) {
            st.emitTimers[nextKind] = 0;
          }
        }
        st.x = x;
        st.y = y;
        st.radius = radius;
        st.statuses = statuses;
      }

      if (tokensLayer && st.appliedTint !== tint) {
        tokensLayer.applyStatusTint(entity.id, tint);
        st.appliedTint = tint;
      }
    }

    // Limpiar tokens que ya no tienen estados, desaparecieron o quedaron ocultos
    for (const [entityId, st] of this.tokenStates.entries()) {
      if (!seenIds.has(entityId)) {
        this.releaseTokenParticles(st);
        if (tokensLayer && st.appliedTint !== null) {
          tokensLayer.applyStatusTint(entityId, null);
        }
        this.tokenStates.delete(entityId);
      }
    }
  }

  /**
   * Avanza todas las animaciones en bucle usando el único ticker compartido de PixiRenderer.
   */
  public tick(deltaSec: number, tokensLayer?: TokensLayer | null): void {
    this.recordFrameDelta(deltaSec);
    if (!this.enabled || this.tokenStates.size === 0) return;

    const dt = Math.max(0, Math.min(0.1, deltaSec));
    const tier = this.getQualityTier();

    // Si FPS < 20: dejar únicamente el tinte estático y devolver todas las partículas al pool
    if (tier === 'tint_only') {
      for (const st of this.tokenStates.values()) {
        if (st.particles.length > 0) {
          this.releaseTokenParticles(st);
        }
      }
      return;
    }

    let totalActiveParticles = this.getActiveParticleCount();

    for (const st of this.tokenStates.values()) {
      st.elapsed += dt;

      // Seguir al token en tiempo real (incluso durante arrastre o cambio de tamaño)
      const live = tokensLayer?.getTokenLiveBounds(st.entityId);
      if (live) {
        st.x = live.x;
        st.y = live.y;
        if (live.radius > 4) {
          st.radius = live.radius;
        }
      }

      // 1. Actualizar física y vida de partículas existentes
      for (let i = st.particles.length - 1; i >= 0; i--) {
        const p = st.particles[i];
        p.age += dt;
        if (p.age >= p.life) {
          this.releaseSprite(p.sprite);
          st.particles.splice(i, 1);
          totalActiveParticles = Math.max(0, totalActiveParticles - 1);
          continue;
        }
        this.updateParticleVisual(st, p, dt);
      }

      // 2. Respetar tope por token (máx 25) y tope global (máx 300), ajustados por intensidad y FPS
      const remainingGlobal = Math.max(0, MAX_TOTAL_STATUS_PARTICLES - totalActiveParticles);
      const tokenCap = computeStatusParticleCapForToken(
        st.statuses.length,
        this.intensity,
        this.smoothedFps,
        st.particles.length + remainingGlobal
      );

      // Si el presupuesto bajó (p. ej. cambio a intensidad baja o FPS < 30), recortar sobrante al pool
      while (st.particles.length > tokenCap) {
        const dropped = st.particles.shift();
        if (dropped) {
          this.releaseSprite(dropped.sprite);
          totalActiveParticles = Math.max(0, totalActiveParticles - 1);
        }
      }

      // 3. Emitir nuevas partículas en bucle por cada estado activo
      const perStatusQuota = Math.max(1, Math.floor(tokenCap / Math.max(1, st.statuses.length)));
      for (const kind of st.statuses) {
        if (st.particles.length >= tokenCap || totalActiveParticles >= MAX_TOTAL_STATUS_PARTICLES) {
          break;
        }
        const spawned = this.emitForStatus(
          st,
          kind,
          dt,
          perStatusQuota,
          Math.min(tokenCap - st.particles.length, MAX_TOTAL_STATUS_PARTICLES - totalActiveParticles)
        );
        totalActiveParticles += spawned;
      }
    }
  }

  private countKind(st: ActiveTokenStatusState, kind: AnimatedStatusKind, subKind?: StatusParticle['subKind']): number {
    let n = 0;
    for (let i = 0; i < st.particles.length; i++) {
      const p = st.particles[i];
      if (p.kind === kind && (!subKind || p.subKind === subKind)) n++;
    }
    return n;
  }

  private emitForStatus(
    st: ActiveTokenStatusState,
    kind: AnimatedStatusKind,
    dt: number,
    quota: number,
    maxSpawn: number
  ): number {
    if (maxSpawn <= 0) return 0;
    const r = st.radius;
    const isHalfTier = this.getQualityTier() === 'half';
    const rateMult =
      (INTENSITY_RATE_SCALE[this.intensity] ?? INTENSITY_RATE_SCALE.medium) *
      (isHalfTier ? 0.55 : 1.0);
    const visScale = INTENSITY_VISUAL_SCALE[this.intensity] ?? INTENSITY_VISUAL_SCALE.medium;
    const alphaScale = INTENSITY_ALPHA_SCALE[this.intensity] ?? 1.0;
    let spawned = 0;

    const push = (
      textureKey: DeathParticleTextureKey,
      additive: boolean,
      init: Omit<StatusParticle, 'sprite'>
    ): boolean => {
      if (spawned >= maxSpawn) return false;
      const sprite = this.acquireSprite(textureKey, additive);
      const p: StatusParticle = {
        ...init,
        baseAlpha: Math.min(1, init.baseAlpha * alphaScale),
        sprite
      };
      st.particles.push(p);
      this.updateParticleVisual(st, p, 0);
      spawned++;
      return true;
    };

    if (kind === 'sleep') {
      // Dormido: "Z z z" grandes y continuas subiendo en diagonal desde la cabeza
      st.emitTimers.sleep -= dt;
      const current = this.countKind(st, 'sleep');
      const targetMax = Math.min(quota, Math.max(3, Math.round(4.5 * rateMult)));
      if (st.emitTimers.sleep <= 0 && current < targetMax) {
        st.emitTimers.sleep = 0.48 / Math.max(0.55, rateMult);
        push('sleepZ', false, {
          kind: 'sleep',
          subKind: 'sleep_z',
          lx: r * (0.2 + this.rand() * 0.16),
          ly: -r * (0.64 + this.rand() * 0.14),
          vx: r * (0.36 + this.rand() * 0.12),
          vy: -r * (0.62 + this.rand() * 0.14),
          age: 0,
          life: 2.1 + this.rand() * 0.35,
          baseSize: Math.max(16, r * 0.62 * visScale),
          aspect: 1,
          baseAlpha: 0.98,
          color: this.rand() > 0.35 ? 0xe0e7ff : 0xc7d2fe,
          rotation: -0.14 + (this.rand() - 0.5) * 0.2,
          spin: (this.rand() - 0.5) * 0.35,
          gravity: 0,
          phase: this.rand() * Math.PI * 2,
          orbitIndex: 0,
          worldAnchored: false,
          worldX: 0,
          worldY: 0,
          floorYOffset: 0
        });
      }
    } else if (kind === 'stun') {
      // Aturdido: 3 estrellas bien visibles (~25 % del tamaño del token) orbitando sobre la cabeza
      const existingStars = this.countKind(st, 'stun', 'stun_star');
      const needed = Math.min(3, quota) - existingStars;
      for (let i = 0; i < needed && spawned < maxSpawn; i++) {
        const slot = (existingStars + i) % 3;
        push('stunStar', false, {
          kind: 'stun',
          subKind: 'stun_star',
          lx: 0,
          ly: -r * 0.88,
          vx: 0,
          vy: 0,
          age: 0,
          life: 9999, // Persistente mientras dure el estado
          baseSize: Math.max(16, r * 0.52 * visScale),
          aspect: 1,
          baseAlpha: 0.98,
          color: slot === 1 ? 0xfff59d : 0xfde047,
          rotation: 0,
          spin: 2.3,
          gravity: 0,
          phase: (slot / 3) * Math.PI * 2,
          orbitIndex: slot,
          worldAnchored: false,
          worldX: 0,
          worldY: 0,
          floorYOffset: 0
        });
      }
    } else if (kind === 'love') {
      // Enamorado: 1 corazón algo mayor sobre la cabeza con latido suave (1 -> 1.08 -> 1 cada ~1,2 s)
      // más 3-5 corazoncitos rosas/rojos con contorno oscuro flotando hacia arriba con leve balanceo.
      const reduceMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      const existingPulse = this.countKind(st, 'love', 'love_pulse');
      if (existingPulse === 0 && spawned < maxSpawn) {
        push('loveHeart', false, {
          kind: 'love',
          subKind: 'love_pulse',
          lx: 0,
          ly: -r * 0.94,
          vx: 0,
          vy: 0,
          age: 0,
          life: 9999,
          baseSize: Math.max(18, r * 0.62 * visScale),
          aspect: 1,
          baseAlpha: 0.96,
          color: 0xf43f5e,
          rotation: 0,
          spin: 0,
          gravity: 0,
          phase: 0,
          orbitIndex: 0,
          worldAnchored: false,
          worldX: 0,
          worldY: 0,
          floorYOffset: 0
        });
      }

      if (!reduceMotion) {
        st.emitTimers.love -= dt;
        const currentFloats = this.countKind(st, 'love', 'love_float');
        const targetMax = Math.min(Math.max(3, quota - 1), Math.max(3, Math.min(5, Math.round(4 * rateMult))));
        if (st.emitTimers.love <= 0 && currentFloats < targetMax) {
          st.emitTimers.love = 0.42 / Math.max(0.55, rateMult);
          const heartColors = [0xf472b6, 0xec4899, 0xfb7185, 0xf43f5e];
          push('loveHeart', false, {
            kind: 'love',
            subKind: 'love_float',
            lx: (this.rand() - 0.5) * r * 1.15,
            ly: -r * (0.1 + this.rand() * 0.45),
            vx: (this.rand() - 0.5) * r * 0.16,
            vy: -r * (0.58 + this.rand() * 0.24),
            age: 0,
            life: 1.85 + this.rand() * 0.45,
            baseSize: Math.max(11, r * (0.32 + this.rand() * 0.14) * visScale),
            aspect: 1,
            baseAlpha: 0.95,
            color: heartColors[Math.floor(this.rand() * heartColors.length)],
            rotation: (this.rand() - 0.5) * 0.28,
            spin: 0,
            gravity: 0,
            phase: this.rand() * Math.PI * 2,
            orbitIndex: 0,
            worldAnchored: false,
            worldX: 0,
            worldY: 0,
            floorYOffset: 0
          });
        }
      }
    } else if (kind === 'freeze') {
      // Congelado: borde visible de escarcha rodeando todo el token + destellos cristalinos
      const rimTarget = Math.min(Math.max(4, quota - 2), Math.max(6, Math.round(8.5 * rateMult)));
      const currentRim = this.countKind(st, 'freeze', 'frost_rim');
      if (currentRim < rimTarget) {
        const ang = ((currentRim + this.rand() * 0.35) / Math.max(1, rimTarget)) * Math.PI * 2;
        push('frostRim', false, {
          kind: 'freeze',
          subKind: 'frost_rim',
          lx: Math.cos(ang) * r * (0.9 + this.rand() * 0.1),
          ly: Math.sin(ang) * r * (0.9 + this.rand() * 0.1),
          vx: 0,
          vy: 0,
          age: 0,
          life: 2.6 + this.rand() * 1.4,
          baseSize: Math.max(16, r * (0.5 + this.rand() * 0.16) * visScale),
          aspect: 1.15,
          baseAlpha: 0.82 + this.rand() * 0.14,
          color: this.rand() > 0.35 ? 0xdcf4ff : 0x8ad8ff,
          rotation: ang + Math.PI / 2 + (this.rand() - 0.5) * 0.4,
          spin: (this.rand() - 0.5) * 0.16,
          gravity: 0,
          phase: this.rand() * Math.PI * 2,
          orbitIndex: 0,
          worldAnchored: false,
          worldX: 0,
          worldY: 0,
          floorYOffset: 0
        });
      }
      st.emitTimers.freeze -= dt;
      if (st.emitTimers.freeze <= 0 && this.countKind(st, 'freeze', 'frost_glint') < 3) {
        st.emitTimers.freeze = (0.55 + this.rand() * 0.55) / Math.max(0.6, rateMult);
        const ang = this.rand() * Math.PI * 2;
        const dist = r * (0.28 + this.rand() * 0.7);
        push('frostCrystal', true, {
          kind: 'freeze',
          subKind: 'frost_glint',
          lx: Math.cos(ang) * dist,
          ly: Math.sin(ang) * dist,
          vx: 0,
          vy: -r * 0.08,
          age: 0,
          life: 0.72 + this.rand() * 0.35,
          baseSize: Math.max(14, r * (0.44 + this.rand() * 0.22) * visScale),
          aspect: 1,
          baseAlpha: 0.98,
          color: 0xf0faff,
          rotation: this.rand() * Math.PI,
          spin: 1.5,
          gravity: 0,
          phase: 0,
          orbitIndex: 0,
          worldAnchored: false,
          worldX: 0,
          worldY: 0,
          floorYOffset: 0
        });
      }
    } else if (kind === 'poison') {
      // Envenenado: burbujas verdes continuas (6–10 a la vez) de varios tamaños que suben y explotan
      st.emitTimers.poison -= dt;
      const current = this.countKind(st, 'poison');
      if (st.emitTimers.poison <= 0 && current < quota) {
        st.emitTimers.poison = (0.15 + this.rand() * 0.07) / Math.max(0.55, rateMult);
        const currentMist = this.countKind(st, 'poison', 'poison_mist');
        const isMist = currentMist < 2 && this.rand() < 0.14;
        push(isMist ? 'smokePuff' : 'poisonBubble', false, {
          kind: 'poison',
          subKind: isMist ? 'poison_mist' : 'poison_bubble',
          lx: (this.rand() - 0.5) * r * 1.45,
          ly: r * (0.05 + this.rand() * 0.55),
          vx: (this.rand() - 0.5) * r * 0.2,
          vy: -r * (isMist ? 0.45 : 0.62 + this.rand() * 0.36),
          age: 0,
          life: isMist ? 1.5 + this.rand() * 0.45 : 1.2 + this.rand() * 0.55,
          baseSize: isMist
            ? Math.max(16, r * (0.56 + this.rand() * 0.24) * visScale)
            : Math.max(9, r * (0.22 + this.rand() * 0.24) * visScale),
          aspect: 1,
          baseAlpha: isMist ? 0.42 : 0.94,
          color: isMist ? 0x4ca626 : this.rand() > 0.45 ? 0x62de38 : this.rand() > 0.5 ? 0x8ef052 : 0x3ec225,
          rotation: this.rand() * Math.PI * 2,
          spin: (this.rand() - 0.5) * 1.2,
          gravity: 0,
          phase: this.rand() * Math.PI * 2,
          orbitIndex: 0,
          worldAnchored: false,
          worldX: 0,
          worldY: 0,
          floorYOffset: 0
        });
      }
    } else if (kind === 'burn') {
      // Quemado: llamas naranjas bien visibles desde la base hasta ~40 % del token + humo gris por encima + brasas
      st.emitTimers.burn -= dt;
      const current = this.countKind(st, 'burn');
      if (st.emitTimers.burn <= 0 && current < quota) {
        st.emitTimers.burn = (0.11 + this.rand() * 0.05) / Math.max(0.55, rateMult);
        const flames = this.countKind(st, 'burn', 'burn_flame');
        const smokes = this.countKind(st, 'burn', 'burn_smoke');
        const roll = this.rand();
        const spawnFlame = flames < 3 || (roll < 0.52 && smokes >= 2);
        const spawnSmoke = !spawnFlame && (smokes < 2 || roll < 0.82);

        if (spawnFlame) {
          // Lengua de llama naranja-amarilla subiendo desde la base hasta ~40 % de la altura del token
          const flameTint = [0xffffff, 0xffe9bd, 0xffd28a, 0xffb866];
          push('flameTongue', false, {
            kind: 'burn',
            subKind: 'burn_flame',
            lx: (this.rand() - 0.5) * r * 1.22,
            ly: r * (0.42 + this.rand() * 0.3),
            vx: (this.rand() - 0.5) * r * 0.16,
            vy: -r * (0.98 + this.rand() * 0.42),
            age: 0,
            life: 0.58 + this.rand() * 0.28,
            baseSize: Math.max(20, r * (0.64 + this.rand() * 0.26) * visScale),
            aspect: 0.68,
            baseAlpha: 0.94,
            color: flameTint[Math.floor(this.rand() * flameTint.length)],
            rotation: (this.rand() - 0.5) * 0.22,
            spin: (this.rand() - 0.5) * 0.65,
            gravity: 0,
            phase: this.rand() * Math.PI * 2,
            orbitIndex: 0,
            worldAnchored: false,
            worldX: 0,
            worldY: 0,
            floorYOffset: 0
          });
        } else if (spawnSmoke) {
          // Humo gris claramente visible elevándose por encima de las llamas y la cabeza
          push('smokePuff', false, {
            kind: 'burn',
            subKind: 'burn_smoke',
            lx: (this.rand() - 0.5) * r * 1.0,
            ly: -r * (0.12 + this.rand() * 0.42),
            vx: (this.rand() - 0.5) * r * 0.22,
            vy: -r * (0.76 + this.rand() * 0.34),
            age: 0,
            life: 1.4 + this.rand() * 0.55,
            baseSize: Math.max(18, r * (0.6 + this.rand() * 0.28) * visScale),
            aspect: 1.08,
            baseAlpha: 0.62,
            color: this.rand() > 0.45 ? 0x4b4846 : 0x363331,
            rotation: this.rand() * Math.PI * 2,
            spin: (this.rand() - 0.5) * 1.0,
            gravity: 0,
            phase: this.rand() * Math.PI * 2,
            orbitIndex: 0,
            worldAnchored: false,
            worldX: 0,
            worldY: 0,
            floorYOffset: 0
          });
        } else {
          // Brasa ascendente brillante
          push('sparkStreak', true, {
            kind: 'burn',
            subKind: 'burn_ember',
            lx: (this.rand() - 0.5) * r * 1.25,
            ly: r * (0.05 + this.rand() * 0.48),
            vx: (this.rand() - 0.5) * r * 0.42,
            vy: -r * (1.1 + this.rand() * 0.65),
            age: 0,
            life: 0.75 + this.rand() * 0.5,
            baseSize: Math.max(6, r * (0.14 + this.rand() * 0.08) * visScale),
            aspect: 2.0,
            baseAlpha: 0.96,
            color: this.rand() > 0.4 ? 0xfde047 : 0xf97316,
            rotation: -Math.PI / 2,
            spin: (this.rand() - 0.5) * 3,
            gravity: 0,
            phase: this.rand() * Math.PI * 2,
            orbitIndex: 0,
            worldAnchored: false,
            worldX: 0,
            worldY: 0,
            floorYOffset: 0
          });
        }
      }
    } else if (kind === 'bleed') {
      // Sangrando: gotas más grandes y frecuentes (~1 cada 0,4 s) que dejan mancha visible en el suelo
      st.emitTimers.bleed -= dt;
      const current = this.countKind(st, 'bleed');
      if (st.emitTimers.bleed <= 0 && current < quota) {
        st.emitTimers.bleed = (0.42 + this.rand() * 0.08) / Math.max(0.55, rateMult);
        const darkBlood = [0x8f0d14, 0xa8121a, 0x780a10, 0x991017];
        push('bloodDrop', false, {
          kind: 'bleed',
          subKind: 'bleed_drop',
          lx: (this.rand() - 0.5) * r * 1.25,
          ly: (this.rand() - 0.35) * r * 0.62,
          vx: (this.rand() - 0.5) * r * 0.24,
          vy: r * (0.24 + this.rand() * 0.26),
          age: 0,
          life: 0.72 + this.rand() * 0.22,
          baseSize: Math.max(8, r * (0.24 + this.rand() * 0.11) * visScale),
          aspect: 1.55,
          baseAlpha: 0.96,
          color: darkBlood[Math.floor(this.rand() * darkBlood.length)],
          rotation: Math.PI / 2,
          spin: 0,
          gravity: r * 5.6,
          phase: 0,
          orbitIndex: 0,
          worldAnchored: false,
          worldX: 0,
          worldY: 0,
          floorYOffset: r * (0.72 + this.rand() * 0.34)
        });
      }
    }

    return spawned;
  }

  private updateParticleVisual(st: ActiveTokenStatusState, p: StatusParticle, dt: number): void {
    const r = st.radius;
    const lp = Math.max(0, Math.min(1, p.age / Math.max(0.01, p.life)));
    const sp = p.sprite;

    if (p.subKind === 'stun_star') {
      const visScale = INTENSITY_VISUAL_SCALE[this.intensity] ?? INTENSITY_VISUAL_SCALE.medium;
      const ang = st.elapsed * 3.1 + p.phase;
      const orbitRx = r * 0.72;
      const orbitRy = r * 0.24;
      const ox = Math.cos(ang) * orbitRx;
      const oy = -r * 0.88 + Math.sin(ang) * orbitRy;
      const depthScale = 0.88 + (Math.sin(ang) + 1) * 0.14;
      const sz = Math.max(16, r * 0.52 * visScale) * depthScale;
      sp.x = st.x + ox;
      sp.y = st.y + oy;
      sp.width = sz;
      sp.height = sz;
      sp.rotation = st.elapsed * p.spin + p.phase;
      sp.tint = p.color;
      sp.alpha = Math.min(1, p.baseAlpha * (0.86 + Math.sin(st.elapsed * 6.5 + p.phase) * 0.14));
      return;
    }

    if (p.subKind === 'sleep_z') {
      p.lx += (p.vx + Math.sin(p.age * 3.2 + p.phase) * r * 0.14) * dt;
      p.ly += p.vy * dt;
      p.rotation += p.spin * dt;
      const grow = 0.58 + lp * 0.76;
      const fadeIn = Math.min(1, lp / 0.14);
      const fadeOut = lp > 0.56 ? Math.pow(1 - (lp - 0.56) / 0.44, 1.4) : 1;
      const sz = p.baseSize * grow;
      sp.x = st.x + p.lx;
      sp.y = st.y + p.ly;
      sp.width = sz;
      sp.height = sz;
      sp.rotation = p.rotation;
      sp.tint = p.color;
      sp.alpha = Math.min(1, p.baseAlpha * fadeIn * fadeOut);
      return;
    }

    if (p.subKind === 'frost_rim') {
      p.rotation += p.spin * dt;
      const fadeIn = Math.min(1, lp / 0.16);
      const fadeOut = lp > 0.78 ? 1 - (lp - 0.78) / 0.22 : 1;
      const shimmer = 0.86 + Math.sin(st.elapsed * 3.2 + p.phase) * 0.14;
      const sz = p.baseSize * (0.94 + shimmer * 0.1);
      sp.x = st.x + p.lx;
      sp.y = st.y + p.ly;
      sp.width = sz * p.aspect;
      sp.height = sz;
      sp.rotation = p.rotation;
      sp.tint = p.color;
      sp.alpha = Math.min(1, p.baseAlpha * fadeIn * fadeOut * shimmer);
      return;
    }

    if (p.subKind === 'frost_glint') {
      p.ly += p.vy * dt;
      p.rotation += p.spin * dt;
      const glintEnv = Math.sin(lp * Math.PI);
      const sz = p.baseSize * (0.55 + glintEnv * 0.75);
      sp.x = st.x + p.lx;
      sp.y = st.y + p.ly;
      sp.width = sz;
      sp.height = sz;
      sp.rotation = p.rotation;
      sp.tint = p.color;
      sp.alpha = p.baseAlpha * glintEnv;
      return;
    }

    if (p.subKind === 'poison_bubble') {
      p.lx += (p.vx + Math.sin(p.age * 5.2 + p.phase) * r * 0.14) * dt;
      p.ly += p.vy * dt;
      // Crece suavemente y "explota" rápido al final (último 14 % de vida)
      const isPop = lp > 0.86;
      const popP = isPop ? (lp - 0.86) / 0.14 : 0;
      const scale = isPop ? 1.15 + popP * 0.55 : 0.55 + lp * 0.7;
      const alpha = isPop ? p.baseAlpha * (1 - popP) : p.baseAlpha * Math.min(1, lp / 0.15);
      const sz = p.baseSize * scale;
      sp.x = st.x + p.lx;
      sp.y = st.y + p.ly;
      sp.width = sz;
      sp.height = sz;
      sp.rotation = p.rotation;
      sp.tint = p.color;
      sp.alpha = Math.max(0, alpha);
      return;
    }

    if (p.subKind === 'poison_mist' || p.subKind === 'burn_smoke') {
      p.lx += (p.vx + Math.sin(p.age * 2.8 + p.phase) * r * 0.15) * dt;
      p.ly += p.vy * dt;
      p.rotation += p.spin * dt;
      const scale = 0.75 + lp * 1.15;
      const fadeIn = Math.min(1, lp / 0.22);
      const fadeOut = Math.pow(1 - lp, 1.3);
      const sz = p.baseSize * scale;
      sp.x = st.x + p.lx;
      sp.y = st.y + p.ly;
      sp.width = sz * p.aspect;
      sp.height = sz;
      sp.rotation = p.rotation;
      sp.tint = p.color;
      sp.alpha = p.baseAlpha * fadeIn * fadeOut;
      return;
    }

    if (p.subKind === 'burn_flame' || p.subKind === 'burn_ember') {
      p.lx += (p.vx + Math.sin(p.age * 8.2 + p.phase) * r * 0.2) * dt;
      p.ly += p.vy * dt;
      p.rotation += p.spin * dt;
      const scale = p.subKind === 'burn_flame' ? 1.08 - lp * 0.38 : 1.0 - lp * 0.35;
      const fadeIn = Math.min(1, lp / 0.12);
      const fadeOut = p.subKind === 'burn_flame' ? Math.pow(1 - lp, 1.25) : Math.pow(1 - lp, 1.45);
      sp.x = st.x + p.lx;
      sp.y = st.y + p.ly;
      sp.width = Math.max(2, p.baseSize * p.aspect * scale);
      sp.height = Math.max(2, p.baseSize * scale);
      sp.rotation = p.subKind === 'burn_ember' ? Math.atan2(p.vy, p.vx || 0.01) : p.rotation;
      sp.tint = p.color;
      sp.alpha = Math.min(1, p.baseAlpha * fadeIn * fadeOut);
      return;
    }

    if (p.subKind === 'bleed_drop') {
      p.vy += p.gravity * dt;
      p.lx += p.vx * dt;
      p.ly += p.vy * dt;

      // Al tocar el suelo, la gota se transforma in-place en una mancha irregular visible (~4 s)
      if (p.ly >= p.floorYOffset) {
        const visScale = INTENSITY_VISUAL_SCALE[this.intensity] ?? INTENSITY_VISUAL_SCALE.medium;
        p.subKind = 'bleed_stain';
        p.worldAnchored = true;
        p.worldX = st.x + p.lx;
        p.worldY = st.y + p.floorYOffset;
        p.age = 0;
        p.life = 3.6 + this.rand() * 1.2;
        p.baseSize = Math.max(16, r * (0.44 + this.rand() * 0.22) * visScale);
        p.aspect = 1.18 + this.rand() * 0.28;
        p.baseAlpha = Math.min(1, 0.82 * (INTENSITY_ALPHA_SCALE[this.intensity] ?? 1.0));
        p.rotation = this.rand() * Math.PI * 2;
        sp.texture = getDeathParticleTexture('irregularStain');
        sp.x = p.worldX;
        sp.y = p.worldY;
        sp.width = p.baseSize * p.aspect;
        sp.height = p.baseSize;
        sp.rotation = p.rotation;
        sp.tint = p.color;
        sp.alpha = p.baseAlpha;
        return;
      }

      sp.x = st.x + p.lx;
      sp.y = st.y + p.ly;
      sp.width = p.baseSize * p.aspect;
      sp.height = p.baseSize;
      sp.rotation = Math.atan2(p.vy, p.vx || 0.001);
      sp.tint = p.color;
      sp.alpha = p.baseAlpha * Math.min(1, lp / 0.1);
      return;
    }

    if (p.subKind === 'bleed_stain') {
      const fadeOut = lp > 0.3 ? Math.pow(1 - (lp - 0.3) / 0.7, 1.5) : 1;
      sp.x = p.worldX;
      sp.y = p.worldY;
      sp.width = p.baseSize * p.aspect;
      sp.height = p.baseSize;
      sp.rotation = p.rotation;
      sp.tint = p.color;
      sp.alpha = p.baseAlpha * fadeOut;
      return;
    }

    if (p.subKind === 'love_pulse') {
      // Latido suave 1 -> 1.08 -> 1 cada ~1,2 s sobre la cabeza
      const beatCycle = (st.elapsed % 1.2) / 1.2;
      const beatWave = Math.sin(beatCycle * Math.PI);
      const scale = 1 + 0.08 * Math.pow(Math.max(0, beatWave), 2);
      sp.x = st.x;
      sp.y = st.y - r * 0.94;
      sp.width = p.baseSize * scale;
      sp.height = p.baseSize * scale;
      sp.rotation = Math.sin(st.elapsed * 2.1) * 0.06;
      sp.tint = p.color;
      sp.alpha = p.baseAlpha;
      return;
    }

    if (p.subKind === 'love_float') {
      p.lx += (p.vx + Math.sin(p.age * 4.2 + p.phase) * r * 0.26) * dt;
      p.ly += p.vy * dt;
      const fadeIn = Math.min(1, lp / 0.16);
      const fadeOut = Math.pow(1 - lp, 1.3);
      const scale = 0.85 + Math.min(0.25, lp * 0.35);
      sp.x = st.x + p.lx;
      sp.y = st.y + p.ly;
      sp.width = Math.max(4, p.baseSize * scale);
      sp.height = Math.max(4, p.baseSize * scale);
      sp.rotation = p.rotation + Math.sin(p.age * 3.4 + p.phase) * 0.16;
      sp.tint = p.color;
      sp.alpha = Math.min(1, p.baseAlpha * fadeIn * fadeOut);
    }
  }

  public clearAll(tokensLayer?: TokensLayer | null): void {
    for (const [entityId, st] of this.tokenStates.entries()) {
      this.releaseTokenParticles(st);
      if (tokensLayer && st.appliedTint !== null) {
        tokensLayer.applyStatusTint(entityId, null);
      }
    }
    this.tokenStates.clear();
  }
}
