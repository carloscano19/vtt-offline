import { Container, Graphics, Rectangle, Sprite, Texture } from 'pixi.js';
import { AdvancedBloomFilter } from 'pixi-filters';
import type { DeathAnimationEvent, DeathCinematicType } from '../../types/game';
import type { LightVisibility } from '../../modules/lights/lightManager';
import type { TokensLayer } from './TokensLayer';
import { DeathParticleTextureKey, getDeathParticleTexture } from './deathParticleTextures';

export type DeathPhase = 'anticipation' | 'impact' | 'finale';

export interface DeathPhaseMetrics {
  phase: DeathPhase;
  anticipationDuration: number;
  impactDuration: number;
  finaleDuration: number;
  /** 0..1 dentro de la fase de anticipación */
  anticipationProgress: number;
  /** Segundos transcurridos desde el instante del impacto (negativo durante anticipación) */
  impactElapsed: number;
  /** 0..1 dentro de la fase de impacto */
  impactProgress: number;
  /** 0..1 dentro de la fase final (~1 s de restos flotantes y fundido) */
  finaleProgress: number;
}

export interface ShockwaveState {
  id: string;
  worldX: number;
  worldY: number;
  worldRadius: number;
  time: number;
  amplitude: number;
  wavelength: number;
  brightness: number;
  speed: number;
}

export interface ScreenFlashState {
  color: number;
  flashAlpha: number;
  vignetteAlpha: number;
}

export const MAX_PARTICLES_PER_DEATH = 135;
export const MAX_TOTAL_ACTIVE_PARTICLES = 240;
export const HEAVY_FILTERS_MIN_FPS = 30;
export const MAX_SCREEN_FLASH_DURATION_SEC = 0.15;
export const MAX_SCREEN_FLASH_ALPHA = 0.15;
/** Destello de impacto breve con degradado radial suave (< 0,15 s, sin contornos ni anillos). */
export const MAX_IMPACT_FLASH_DURATION_SEC = 0.13;

/** Solo las muertes energéticas/espaciales aplican deformación ShockwaveFilter (suavizada). */
export const SHOCKWAVE_DEATH_TYPES: ReadonlySet<DeathCinematicType> = new Set<DeathCinematicType>([
  'lightning_strike',
  'void_consume'
]);

export function shouldUseShockwaveForDeath(type: DeathCinematicType): boolean {
  return SHOCKWAVE_DEATH_TYPES.has(type);
}

let deathHeavyFiltersForceDisabled = false;

/**
 * Permite al "Modo ligero" del panel de Rendimiento desactivar manualmente
 * tanto el bloom como la deformación ShockwaveFilter de las muertes.
 */
export function setDeathHeavyFiltersForceDisabled(disabled: boolean): void {
  deathHeavyFiltersForceDisabled = Boolean(disabled);
}

export function isDeathHeavyFiltersForceDisabled(): boolean {
  return deathHeavyFiltersForceDisabled;
}

export interface DeathParticle {
  x: number;
  y: number;
  /** Altura sobre el suelo en px (z >= 0) para simular arco y rebote realista */
  z: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  aspect: number;
  angle: number;
  spin: number;
  delay: number;
  life: number;
  /** Fracción de vida (0.4..0.8) en la que empieza el desvanecimiento progresivo individual */
  fadeStart: number;
  /** Tiempo activo ya simulado en segundos */
  simAge: number;
  color: number;
  alpha: number;
  gravity: number;
  drag: number;
  groundFriction: number;
  restitution: number;
  bouncesRemaining: number;
  bounceCount: number;
  additive: boolean;
  alignToVelocity: boolean;
  trailFactor: number;
  textureKey: DeathParticleTextureKey;
  swayAmp: number;
  swayFreq: number;
  swayPhase: number;
  kind:
    | 'blood_jet'
    | 'blood_drop'
    | 'blood_mist'
    | 'bone'
    | 'skull'
    | 'bone_dust'
    | 'dust_mote'
    | 'dust_spark'
    | 'flame'
    | 'ember'
    | 'smoke'
    | 'wisp'
    | 'soul_ribbon'
    | 'ice_shard'
    | 'frost_mote'
    | 'spark_bolt'
    | 'acid_drop'
    | 'acid_bubble'
    | 'acid_fume'
    | 'void_streak'
    | 'void_mote';
  orbitRadius?: number;
  orbitAngle?: number;
  orbitSpeed?: number;
}

interface FloorSplatterLobe {
  /** Polígono plano [x0, y0, x1, y1, ...] con borde irregular generado por ruido */
  points: number[];
  color: number;
  alpha: number;
}

interface FloorSplatter {
  x: number;
  y: number;
  lobes: FloorSplatterLobe[];
}

interface LightningSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  isBranch: boolean;
}

interface ActiveDeathInstance {
  event: DeathAnimationEvent;
  root: Container;
  decalLayer: Container;
  decalGfx: Graphics;
  baseLayer: Container;
  baseGfx: Graphics;
  glowLayer: Container;
  glowGfx: Graphics;
  impactFlashSprite: Sprite;
  accentGlowSprite: Sprite;
  particleSprites: Sprite[];
  bloomFilter: AdvancedBloomFilter | null;
  elapsedSec: number;
  /** Tiempo integrado en impacto con cámara lenta (~0.25 s al impactar) */
  visualImpactSec: number;
  durationSec: number;
  particles: DeathParticle[];
  splatters: FloorSplatter[];
  lightningBolts: LightningSegment[][];
}

export interface LightningBoltFlashState {
  visible: boolean;
  /** Intensidad 0..1 del destello actual */
  intensity: number;
  /** Fracción 0..1 del recorrido desde arriba hasta el token */
  reach: number;
  /** Variante geométrica del rayo (0, 1 o 2) */
  variantIndex: number;
  /** Número de destello (1, 2 o 3), o 0 si está apagado */
  flashNumber: 0 | 1 | 2 | 3;
}

/**
 * Calcula el rectángulo local (centrado en (0, 0) del token) para filterArea de glowLayer.
 * En PixiJS v8, filterArea siempre se expresa en coordenadas LOCALES del contenedor.
 */
export function computeGlowLocalFilterArea(type: DeathCinematicType, radius: number): Rectangle {
  const r = Math.max(24, radius || 38);
  const blastR = Math.max(72, r * 2.15);
  const padX = blastR * 2.4;
  const padTop = type === 'lightning_strike' ? blastR * 3.9 : blastR * 2.4;
  const padBottom = blastR * 2.4;
  return new Rectangle(-padX, -padTop, padX * 2, padTop + padBottom);
}

/**
 * Estado del rayo en "Fulminado por un rayo":
 * Comienza ~0,32 s antes del impacto con 3 destellos diferenciados (líder, segundo impacto y descarga principal)
 * que se prolongan durante el inicio del impacto.
 */
export function getLightningBoltFlashState(
  elapsedSec: number,
  durationSec: number
): LightningBoltFlashState {
  const metrics = getDeathPhaseMetrics(elapsedSec, durationSec);
  const timeToImpact = metrics.anticipationDuration - elapsedSec;
  const tReal = metrics.impactElapsed;

  // Destello 1 (~0.32 s -> 0.22 s antes del impacto): el rayo baja desde arriba hasta el token
  if (timeToImpact <= 0.32 && timeToImpact > 0.22) {
    const localP = (0.32 - timeToImpact) / 0.1;
    const reach = Math.min(1, 0.35 + localP * 1.45);
    const intensity = localP < 0.75 ? 0.85 : 0.85 * (1 - (localP - 0.75) / 0.25);
    return { visible: true, intensity: Math.max(0.15, intensity), reach, variantIndex: 0, flashNumber: 1 };
  }

  // Breve pausa oscura entre destello 1 y 2
  if (timeToImpact <= 0.22 && timeToImpact > 0.19) {
    return { visible: false, intensity: 0, reach: 0, variantIndex: 0, flashNumber: 0 };
  }

  // Destello 2 (~0.19 s -> 0.10 s antes del impacto)
  if (timeToImpact <= 0.19 && timeToImpact > 0.1) {
    const localP = (0.19 - timeToImpact) / 0.09;
    const intensity = localP < 0.78 ? 0.92 : 0.92 * (1 - (localP - 0.78) / 0.22);
    return { visible: true, intensity: Math.max(0.2, intensity), reach: 1, variantIndex: 1, flashNumber: 2 };
  }

  // Breve pausa oscura entre destello 2 y la descarga principal
  if (timeToImpact <= 0.1 && timeToImpact > 0.075) {
    return { visible: false, intensity: 0, reach: 0, variantIndex: 1, flashNumber: 0 };
  }

  // Destello 3 (descarga principal: desde 0.075 s antes del impacto hasta 0.48 s después)
  if (timeToImpact <= 0.075 && tReal < 0.48) {
    if (tReal <= 0.12) {
      return { visible: true, intensity: 1, reach: 1, variantIndex: 2, flashNumber: 3 };
    }
    const fade = Math.max(0, 1 - (tReal - 0.12) / 0.36);
    const flicker = Math.sin(elapsedSec * 95) > -0.3 ? 1 : 0.55;
    return { visible: true, intensity: fade * flicker, reach: 1, variantIndex: 2, flashNumber: 3 };
  }

  return { visible: false, intensity: 0, reach: 0, variantIndex: 0, flashNumber: 0 };
}

/** Paletas naturales y desaturadas (menos saturación de dibujo animado). */
export const ACCENT_COLORS: Record<
  DeathCinematicType,
  { main: number; bright: number; tint: number; floor: number; lightHex: string }
> = {
  blood_explosion: { main: 0x6e1418, bright: 0x9c3336, tint: 0xa85558, floor: 0x450b0e, lightHex: '#8a2327' },
  bone_explosion: { main: 0xc9c0b1, bright: 0xe6dfd3, tint: 0xd9d3c7, floor: 0x6b675e, lightHex: '#d4ccb8' },
  turn_to_dust: { main: 0xa39b92, bright: 0xd9cbb5, tint: 0xc7bfb6, floor: 0x5c5650, lightHex: '#c9bca8' },
  incinerate: { main: 0xc86022, bright: 0xebbc78, tint: 0xd48e59, floor: 0x2b1810, lightHex: '#d47435' },
  spectral_fade: { main: 0x5b8fa3, bright: 0xb7d4de, tint: 0x89aebd, floor: 0x2b304a, lightHex: '#6a9eb0' },
  freeze_shatter: { main: 0x7ba8c2, bright: 0xd9ecf5, tint: 0xaacde0, floor: 0x4b748c, lightHex: '#8ab5cc' },
  lightning_strike: { main: 0xd9cf8f, bright: 0xf4f7ff, tint: 0xe6e0b8, floor: 0x1b2029, lightHex: '#e6dca3' },
  acid_dissolve: { main: 0x688530, bright: 0xb5c97a, tint: 0x8ca653, floor: 0x2f3d16, lightHex: '#739138' },
  void_consume: { main: 0x654087, bright: 0xbfa8d6, tint: 0x8b6ba8, floor: 0x190d26, lightHex: '#724d96' }
};

/**
 * Decide si activar los filtros pesados (ShockwaveFilter + AdvancedBloomFilter) según el FPS suavizado.
 * Si el equipo baja de 30 fps, se desactivan automáticamente.
 */
export function shouldEnableHeavyFilters(smoothedFps: number): boolean {
  return Number.isFinite(smoothedFps) && smoothedFps >= HEAVY_FILTERS_MIN_FPS;
}

/**
 * Escala de tiempo para la cámara lenta dramática (~0.25 s justo en el impacto).
 */
export function computeDeathTimeScale(impactElapsedSec: number): number {
  if (impactElapsedSec < 0) return 1;
  if (impactElapsedSec < 0.22) return 0.28;
  if (impactElapsedSec < 0.34) {
    const t = (impactElapsedSec - 0.22) / 0.12;
    return 0.28 + t * 0.72;
  }
  return 1;
}

/**
 * Calcula las 3 fases de la cinemática de muerte (~2.5 s):
 * - Anticipación (~0.4 s)
 * - Impacto (~1.1 s)
 * - Final (~1.0 s)
 */
export function getDeathPhaseMetrics(elapsedSec: number, durationSec: number): DeathPhaseMetrics {
  const safeDur = Math.max(0.2, durationSec);
  const t = Math.max(0, Math.min(safeDur, elapsedSec));
  const anticipationDuration = Math.min(0.42, safeDur * 0.16);
  const finaleDuration = Math.min(1.05, safeDur * 0.41);
  const impactDuration = Math.max(0.05, safeDur - anticipationDuration - finaleDuration);

  const impactStart = anticipationDuration;
  const finaleStart = anticipationDuration + impactDuration;

  const anticipationProgress = Math.max(0, Math.min(1, t / Math.max(0.001, anticipationDuration)));
  const impactElapsed = t - impactStart;
  const impactProgress =
    t < impactStart ? 0 : Math.max(0, Math.min(1, (t - impactStart) / impactDuration));
  const finaleProgress =
    t < finaleStart ? 0 : Math.max(0, Math.min(1, (t - finaleStart) / Math.max(0.001, finaleDuration)));

  let phase: DeathPhase = 'anticipation';
  if (t >= finaleStart) {
    phase = 'finale';
  } else if (t >= impactStart) {
    phase = 'impact';
  }

  return {
    phase,
    anticipationDuration,
    impactDuration,
    finaleDuration,
    anticipationProgress,
    impactElapsed,
    impactProgress,
    finaleProgress
  };
}

/**
 * Calcula el desplazamiento de temblor de cámara (en px) justo en el impacto.
 */
export function computeCameraShakeOffset(
  type: DeathCinematicType,
  impactElapsedSec: number,
  enabled: boolean
): { x: number; y: number } {
  if (!enabled || impactElapsedSec < 0 || impactElapsedSec > 0.5) {
    return { x: 0, y: 0 };
  }
  const baseAmp =
    type === 'lightning_strike'
      ? 12
      : type === 'incinerate' || type === 'void_consume'
      ? 10
      : type === 'blood_explosion' || type === 'freeze_shatter'
      ? 8.5
      : type === 'bone_explosion'
      ? 7.5
      : 5.5;
  const decay = Math.exp(-impactElapsedSec * 7.2);
  const amp = baseAmp * decay;
  if (amp < 0.15) return { x: 0, y: 0 };
  return {
    x: Math.sin(impactElapsedSec * 70) * amp,
    y: Math.cos(impactElapsedSec * 59 + 0.9) * amp * 0.85
  };
}

/** Generador determinista (Mulberry32) para que Máster, TV y Remotos vean partículas idénticas. */
function createSeededRandom(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Genera un contorno poligonal orgánico irregular (ruido radial determinista, sin elipses limpias). */
function buildIrregularBlobPoints(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rot: number,
  rand: () => number,
  vertices = 12,
  jaggedness = 0.26
): number[] {
  const pts: number[] = [];
  const p1 = rand() * Math.PI * 2;
  const p2 = rand() * Math.PI * 2;
  const p3 = rand() * Math.PI * 2;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);

  for (let i = 0; i < vertices; i++) {
    const a = (i / vertices) * Math.PI * 2;
    const noise =
      1 +
      Math.sin(a * 3 + p1) * (jaggedness * 0.55) +
      Math.sin(a * 5 + p2) * (jaggedness * 0.35) +
      Math.cos(a * 7 + p3) * (jaggedness * 0.22) +
      (rand() - 0.5) * (jaggedness * 0.45);
    const lx = Math.cos(a) * rx * Math.max(0.45, noise);
    const ly = Math.sin(a) * ry * Math.max(0.45, noise);
    pts.push(cx + lx * cosR - ly * sinR, cy + lx * sinR + ly * cosR);
  }
  return pts;
}

function buildSingleLightningBolt(
  seed: string,
  blastR: number,
  thicknessScale: number
): LightningSegment[] {
  const rand = createSeededRandom(seed);
  const segs: LightningSegment[] = [];
  const steps = 13;
  const topY = -blastR * 3.35;
  let prevX = (rand() - 0.5) * blastR * 0.72;
  let prevY = topY;

  for (let i = 1; i <= steps; i++) {
    const frac = i / steps;
    const nextX =
      i === steps ? 0 : prevX + (rand() - 0.5) * blastR * 0.62 - prevX * 0.22;
    const nextY = topY + frac * (0 - topY);
    segs.push({
      x1: prevX,
      y1: prevY,
      x2: nextX,
      y2: nextY,
      width: (5.6 - frac * 1.1) * thicknessScale,
      isBranch: false
    });

    if (i >= 2 && i <= steps - 2 && (i % 2 === 0 || rand() > 0.38)) {
      let bx = nextX;
      let by = nextY;
      const dir = i % 2 === 0 ? (rand() > 0.3 ? 1 : -1) : rand() > 0.5 ? 1 : -1;
      const branchSteps = 2 + Math.floor(rand() * 3);
      for (let b = 0; b < branchSteps; b++) {
        const nbx = bx + dir * (blastR * (0.24 + rand() * 0.28));
        const nby = by + blastR * (0.18 + rand() * 0.26);
        segs.push({
          x1: bx,
          y1: by,
          x2: nbx,
          y2: nby,
          width: Math.max(1.3, (3.1 - b * 0.58) * thicknessScale),
          isBranch: true
        });
        bx = nbx;
        by = nby;
      }
    }

    prevX = nextX;
    prevY = nextY;
  }

  return segs;
}

function buildLightningBolts(event: DeathAnimationEvent, blastR: number): LightningSegment[][] {
  if (event.type !== 'lightning_strike') return [];
  return [
    buildSingleLightningBolt(`${event.id}_bolt_v0`, blastR, 0.82),
    buildSingleLightningBolt(`${event.id}_bolt_v1`, blastR, 0.96),
    buildSingleLightningBolt(`${event.id}_bolt_v2`, blastR, 1.18)
  ];
}

function drawLightningBolt(
  baseGfx: Graphics,
  glowGfx: Graphics,
  accentGlowSprite: Sprite,
  segments: LightningSegment[],
  flash: LightningBoltFlashState,
  blastR: number
): void {
  if (!flash.visible || flash.intensity <= 0.01 || segments.length === 0) return;

  const topY = -blastR * 3.35;
  const maxY = topY + flash.reach * (0 - topY);
  const alpha = Math.max(0, Math.min(1, flash.intensity));

  for (const seg of segments) {
    if (seg.y1 > maxY) continue;
    let x2 = seg.x2;
    let y2 = seg.y2;
    if (y2 > maxY && seg.y2 > seg.y1) {
      const frac = Math.max(0, Math.min(1, (maxY - seg.y1) / (seg.y2 - seg.y1)));
      x2 = seg.x1 + (seg.x2 - seg.x1) * frac;
      y2 = maxY;
    }

    // 1. Resplandor eléctrico suave (azul pálido / blanco cálido desaturado)
    glowGfx.moveTo(seg.x1, seg.y1);
    glowGfx.lineTo(x2, y2);
    glowGfx.stroke({
      color: seg.isBranch ? 0x9ec5e6 : 0xded5a4,
      width: seg.width * 2.6,
      cap: 'round',
      alpha: alpha * 0.46
    });

    // 2. Contorno de contraste en baseGfx
    baseGfx.moveTo(seg.x1, seg.y1);
    baseGfx.lineTo(x2, y2);
    baseGfx.stroke({
      color: seg.isBranch ? 0x6ea3cc : 0xc2b574,
      width: seg.width * 1.45,
      cap: 'round',
      alpha: alpha * 0.85
    });

    // 3. Núcleo blanco-azulado incandescente
    baseGfx.moveTo(seg.x1, seg.y1);
    baseGfx.lineTo(x2, y2);
    baseGfx.stroke({
      color: 0xf7faff,
      width: seg.width * 0.82,
      cap: 'round',
      alpha
    });
    glowGfx.moveTo(seg.x1, seg.y1);
    glowGfx.lineTo(x2, y2);
    glowGfx.stroke({
      color: 0xf7faff,
      width: seg.width * 0.95,
      cap: 'round',
      alpha: alpha * 0.9
    });
  }

  // Resplandor radial suave (sprite sin bordes geométricos) en el punto de impacto
  if (flash.reach >= 0.94) {
    const coronaSize = blastR * (0.72 + (flash.flashNumber === 3 ? 0.38 : 0.18));
    accentGlowSprite.texture = getDeathParticleTexture('softGlow');
    accentGlowSprite.visible = true;
    accentGlowSprite.x = 0;
    accentGlowSprite.y = 0;
    accentGlowSprite.width = coronaSize;
    accentGlowSprite.height = coronaSize;
    accentGlowSprite.tint = 0xeef3ff;
    accentGlowSprite.alpha = alpha * 0.68;
  }
}

function buildFloorSplatters(event: DeathAnimationEvent, blastR: number): FloorSplatter[] {
  const rand = createSeededRandom(`${event.id}_splat`);
  const splatters: FloorSplatter[] = [];
  const paletteMap: Record<DeathCinematicType, number[]> = {
    blood_explosion: [0x3d0709, 0x520b0e, 0x661115, 0x78171b],
    bone_explosion: [0x59554d, 0x787368, 0x45413b],
    turn_to_dust: [0x6e6861, 0x544f4a, 0x8c857d],
    incinerate: [0x171412, 0x26201c, 0x382419, 0x4f2c1b],
    spectral_fade: [0x22263b, 0x2c3c4f, 0x3b3554, 0x243342],
    freeze_shatter: [0x5a859e, 0x7aa4bd, 0xa8c8db, 0xc9e0ed],
    lightning_strike: [0x0e1117, 0x1c2029, 0x2a2e38, 0x4a4332],
    acid_dissolve: [0x2d3b14, 0x3f541c, 0x536e25, 0x698531],
    void_consume: [0x0a0612, 0x1e1130, 0x321c4d, 0x462a66]
  };
  const palette = paletteMap[event.type] || paletteMap.blood_explosion;
  const count = event.type === 'blood_explosion' || event.type === 'acid_dissolve' ? 18 : 13;

  for (let i = 0; i < count; i++) {
    const ang = rand() * Math.PI * 2;
    const dist = i === 0 ? 0 : blastR * (0.14 + Math.pow(rand(), 0.72) * 0.88);
    const sx = Math.cos(ang) * dist;
    const sy = Math.sin(ang) * dist;
    const baseRx = i === 0 ? blastR * 0.48 : blastR * (0.06 + rand() * 0.17);
    const baseRy = baseRx * (0.55 + rand() * 0.5);
    const baseAlpha = i === 0 ? 0.62 : 0.36 + rand() * 0.32;

    // Cada mancha se compone de 2–3 lóbulos irregulares superpuestos con ruido radial
    const lobes: FloorSplatterLobe[] = [];
    const lobeCount = i === 0 ? 3 : 2;
    for (let l = 0; l < lobeCount; l++) {
      const lOffAng = rand() * Math.PI * 2;
      const lOffDist = l === 0 ? 0 : baseRx * (0.28 + rand() * 0.45);
      const lScale = l === 0 ? 1 : 0.52 + rand() * 0.42;
      const lRx = baseRx * lScale;
      const lRy = baseRy * (0.75 + rand() * 0.45) * lScale;
      lobes.push({
        points: buildIrregularBlobPoints(
          Math.cos(lOffAng) * lOffDist,
          Math.sin(lOffAng) * lOffDist,
          lRx,
          lRy,
          ang + (rand() - 0.5) * 0.9,
          rand,
          i === 0 ? 14 : 10,
          0.32
        ),
        color: palette[Math.floor(rand() * palette.length)],
        alpha: baseAlpha * (l === 0 ? 1 : 0.72)
      });
    }

    splatters.push({ x: sx, y: sy, lobes });
  }
  return splatters;
}

/**
 * Integra un paso de física realista para una partícula (gravedad, rozamiento del aire,
 * giro, rebote contra el suelo z = 0 con restitución y fricción en el suelo).
 */
export function stepDeathParticlePhysics(pt: DeathParticle, dt: number): void {
  if (dt <= 0) return;

  pt.prevX = pt.x;
  pt.prevY = pt.y;
  pt.prevZ = pt.z;
  pt.simAge += dt;

  // Partículas en órbita (espectral / vacío)
  if ((pt.kind === 'wisp' || pt.kind === 'void_mote') && pt.orbitRadius !== undefined) {
    const lp = Math.min(1, pt.simAge / Math.max(0.01, pt.life));
    const nextAng = (pt.orbitAngle ?? 0) + (pt.orbitSpeed ?? 3.0) * dt;
    pt.orbitAngle = nextAng;
    const rad = pt.orbitRadius * (1 - lp * 0.42);
    pt.x = Math.cos(nextAng) * rad;
    pt.y = Math.sin(nextAng) * rad * 0.54 + pt.vy * pt.simAge;
    pt.z = Math.max(0, pt.z - pt.vy * 0.25 * dt);
    pt.angle += pt.spin * dt;
    return;
  }

  // Rozamiento del aire (deceleración exponencial realista)
  const airDrag = Math.exp(-Math.max(0.05, pt.drag) * dt);
  pt.vx *= airDrag;
  pt.vy *= airDrag;

  // Gravedad o flotabilidad en eje vertical z
  if (pt.gravity > 0) {
    pt.vz -= pt.gravity * dt;
  } else if (pt.gravity < 0) {
    // Partículas ascendentes (humo, brasas, ceniza, vapores)
    pt.vz -= pt.gravity * dt;
    pt.vz *= Math.exp(-1.1 * dt);
  }

  // Oscilación suave por turbulencia del aire para motas ligeras
  const swayVx =
    pt.swayAmp > 0 ? Math.cos(pt.simAge * pt.swayFreq + pt.swayPhase) * pt.swayAmp : 0;

  pt.x += (pt.vx + swayVx) * dt;
  pt.y += pt.vy * dt;
  pt.z += pt.vz * dt;
  pt.angle += pt.spin * dt;

  // Rebote y deslizamiento en el suelo (z = 0)
  if (pt.gravity > 0 && pt.z <= 0) {
    pt.z = 0;
    if (pt.vz < -16 && pt.bouncesRemaining > 0) {
      pt.vz = -pt.vz * pt.restitution;
      pt.vx *= pt.groundFriction;
      pt.vy *= pt.groundFriction;
      pt.spin *= 0.62;
      pt.bouncesRemaining -= 1;
      pt.bounceCount += 1;
    } else if (pt.vz <= 0) {
      pt.vz = 0;
      const slideDrag = Math.exp(-Math.max(1.5, (1 - pt.groundFriction) * 14) * dt);
      pt.vx *= slideDrag;
      pt.vy *= slideDrag;
      pt.spin *= Math.exp(-7 * dt);
    }
  } else if (pt.z < 0) {
    pt.z = 0;
  }
}

/**
 * Calcula la opacidad actual de una partícula con aparición suave y desvanecimiento escalonado
 * (cada partícula tiene su propio `fadeStart` y `life`, evitando que desaparezcan todas a la vez).
 */
export function computeParticleFadeAlpha(pt: DeathParticle, localT: number): number {
  if (localT < 0 || localT > pt.life) return 0;
  const lp = localT / Math.max(0.01, pt.life);

  // Aparición suave para humo/niebla/vapores
  const isSoftCloud =
    pt.kind === 'smoke' ||
    pt.kind === 'blood_mist' ||
    pt.kind === 'soul_ribbon' ||
    pt.kind === 'acid_fume' ||
    pt.kind === 'wisp' ||
    pt.kind === 'void_mote';
  const fadeIn = isSoftCloud ? Math.min(1, lp / 0.18) : Math.min(1, lp / 0.04);

  if (lp <= pt.fadeStart) {
    return pt.alpha * fadeIn;
  }
  const outP = (lp - pt.fadeStart) / Math.max(0.05, 1 - pt.fadeStart);
  const fadeOut = Math.pow(Math.max(0, 1 - outP), 1.65);
  return pt.alpha * fadeIn * fadeOut;
}

/**
 * Construye las partículas de la cinemática con física real, tamaños/velocidades variados,
 * colores naturales desaturados y texturas irregulares, respetando el tope `budget`.
 */
export function buildDeathParticles(
  event: DeathAnimationEvent,
  budget: number = MAX_PARTICLES_PER_DEATH
): DeathParticle[] {
  const safeBudget = Math.max(1, Math.min(MAX_PARTICLES_PER_DEATH, Math.floor(budget)));
  const rand = createSeededRandom(event.id);
  const r = Math.max(24, event.radius || 38);
  const blastR = Math.max(72, r * 2.15);
  const scaleFactor = Math.max(0.12, Math.min(1, safeBudget / MAX_PARTICLES_PER_DEATH));
  const scaled = (n: number) => Math.max(2, Math.round(n * scaleFactor));
  const particles: DeathParticle[] = [];

  const pushParticle = (
    p: Omit<DeathParticle, 'prevX' | 'prevY' | 'prevZ' | 'simAge' | 'bounceCount'>
  ) => {
    particles.push({
      ...p,
      prevX: p.x,
      prevY: p.y,
      prevZ: p.z,
      simAge: 0,
      bounceCount: 0
    });
  };

  if (event.type === 'blood_explosion') {
    // Sangre arterial y venosa oscura natural (nada de rojo fosforito)
    const deepBlood = [0x3d0709, 0x520b0e, 0x661115, 0x78171b, 0x871d20];
    const mistBlood = [0x5e1014, 0x73181c, 0x4a0b0e];

    for (let i = 0; i < scaled(42); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (1.2 + Math.pow(rand(), 0.75) * 3.1);
      const sz = 4 + Math.pow(rand(), 1.5) * 10;
      pushParticle({
        x: Math.cos(ang) * r * (0.1 + rand() * 0.2),
        y: Math.sin(ang) * r * (0.1 + rand() * 0.2),
        z: 6 + rand() * 14,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        vz: 75 + rand() * 145,
        size: sz,
        aspect: 1.45 + rand() * 0.65,
        angle: ang,
        spin: (rand() - 0.5) * 4,
        delay: rand() * 0.09,
        life: 0.75 + rand() * 1.05,
        fadeStart: 0.42 + rand() * 0.36,
        color: deepBlood[Math.floor(rand() * deepBlood.length)],
        alpha: 0.86 + rand() * 0.12,
        gravity: 420 + rand() * 120,
        drag: 1.85 + rand() * 0.9,
        groundFriction: 0.42,
        restitution: 0.18 + rand() * 0.1,
        bouncesRemaining: 1,
        additive: false,
        alignToVelocity: true,
        trailFactor: 0.1,
        textureKey: 'bloodDrop',
        swayAmp: 0,
        swayFreq: 0,
        swayPhase: 0,
        kind: 'blood_jet'
      });
    }
    for (let i = 0; i < scaled(56); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (0.45 + Math.pow(rand(), 0.85) * 2.4);
      const sz = 2.5 + Math.pow(rand(), 1.7) * 9.5;
      pushParticle({
        x: (rand() - 0.5) * r * 0.5,
        y: (rand() - 0.5) * r * 0.5,
        z: 4 + rand() * 16,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        vz: 95 + rand() * 170,
        size: sz,
        aspect: 1.15 + rand() * 0.45,
        angle: ang,
        spin: (rand() - 0.5) * 9,
        delay: 0.01 + rand() * 0.18,
        life: 0.85 + rand() * 1.15,
        fadeStart: 0.48 + rand() * 0.34,
        color: deepBlood[Math.floor(rand() * deepBlood.length)],
        alpha: 0.82 + rand() * 0.14,
        gravity: 460 + rand() * 130,
        drag: 1.55 + rand() * 0.8,
        groundFriction: 0.48,
        restitution: 0.22 + rand() * 0.12,
        bouncesRemaining: rand() > 0.35 ? 2 : 1,
        additive: false,
        alignToVelocity: true,
        trailFactor: 0.06,
        textureKey: 'bloodDrop',
        swayAmp: 0,
        swayFreq: 0,
        swayPhase: 0,
        kind: 'blood_drop'
      });
    }
    for (let i = 0; i < scaled(30); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * blastR * 0.55;
      pushParticle({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        z: 4 + rand() * 12,
        vx: Math.cos(ang) * blastR * (0.18 + rand() * 0.55),
        vy: Math.sin(ang) * blastR * (0.18 + rand() * 0.45),
        vz: 18 + rand() * 34,
        size: 14 + rand() * 20,
        aspect: 1 + (rand() - 0.5) * 0.25,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 1.4,
        delay: 0.02 + rand() * 0.32,
        life: 0.95 + rand() * 1.0,
        fadeStart: 0.35 + rand() * 0.3,
        color: mistBlood[Math.floor(rand() * mistBlood.length)],
        alpha: 0.32 + rand() * 0.22,
        gravity: -16,
        drag: 1.5,
        groundFriction: 0.8,
        restitution: 0,
        bouncesRemaining: 0,
        additive: i < 10,
        alignToVelocity: false,
        trailFactor: 0,
        textureKey: 'smokePuff',
        swayAmp: 9 + rand() * 8,
        swayFreq: 3.5 + rand() * 2,
        swayPhase: rand() * Math.PI * 2,
        kind: 'blood_mist'
      });
    }
  } else if (event.type === 'bone_explosion') {
    // Marfil envejecido y polvo mineral natural
    const boneColors = [0xd9d2c5, 0xc7beae, 0xe3ddd1, 0xb0a798];
    const dustColors = [0xb5aea0, 0x9c9588, 0xc9c2b6];
    const skullAng = -Math.PI / 2 + (rand() - 0.5) * 1.1;
    pushParticle({
      x: 0,
      y: 0,
      z: 14,
      vx: Math.cos(skullAng) * blastR * 0.85,
      vy: Math.sin(skullAng) * blastR * 0.65,
      vz: 210,
      size: Math.max(10, r * 0.3),
      aspect: 1,
      angle: (rand() - 0.5) * 0.5,
      spin: (rand() > 0.5 ? 1 : -1) * (5.2 + rand() * 3.2),
      delay: 0,
      life: 1.95,
      fadeStart: 0.72,
      color: 0xded7ca,
      alpha: 0.96,
      gravity: 480,
      drag: 0.75,
      groundFriction: 0.64,
      restitution: 0.46,
      bouncesRemaining: 3,
      additive: false,
      alignToVelocity: false,
      trailFactor: 0,
      textureKey: 'splinter',
      swayAmp: 0,
      swayFreq: 0,
      swayPhase: 0,
      kind: 'skull'
    });
    for (let i = 0; i < scaled(62); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (0.65 + Math.pow(rand(), 0.8) * 2.5);
      const sz = 5 + Math.pow(rand(), 1.3) * 13;
      pushParticle({
        x: (rand() - 0.5) * r * 0.45,
        y: (rand() - 0.5) * r * 0.45,
        z: 6 + rand() * 18,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        vz: 110 + rand() * 185,
        size: sz,
        aspect: 1.8 + rand() * 1.2,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 18,
        delay: rand() * 0.1,
        life: 0.95 + rand() * 1.05,
        fadeStart: 0.52 + rand() * 0.3,
        color: boneColors[Math.floor(rand() * boneColors.length)],
        alpha: 0.94,
        gravity: 470 + rand() * 120,
        drag: 1.05 + rand() * 0.5,
        groundFriction: 0.62,
        restitution: 0.38 + rand() * 0.16,
        bouncesRemaining: 2 + (rand() > 0.5 ? 1 : 0),
        additive: false,
        alignToVelocity: false,
        trailFactor: 0.05,
        textureKey: 'splinter',
        swayAmp: 0,
        swayFreq: 0,
        swayPhase: 0,
        kind: 'bone'
      });
    }
    for (let i = 0; i < scaled(48); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (0.3 + rand() * 1.2);
      const isFineMote = i < 16;
      pushParticle({
        x: Math.cos(ang) * rand() * r * 0.6,
        y: Math.sin(ang) * rand() * r * 0.6,
        z: 4 + rand() * 14,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        vz: 30 + rand() * 55,
        size: isFineMote ? 4 + rand() * 5 : 10 + rand() * 14,
        aspect: 1 + (rand() - 0.5) * 0.3,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 4,
        delay: 0.04 + rand() * 0.38,
        life: 0.85 + rand() * 1.1,
        fadeStart: 0.38 + rand() * 0.34,
        color: isFineMote ? 0xe3dcd0 : dustColors[Math.floor(rand() * dustColors.length)],
        alpha: isFineMote ? 0.62 : 0.42,
        gravity: isFineMote ? 60 : -14,
        drag: 1.85,
        groundFriction: 0.7,
        restitution: 0.1,
        bouncesRemaining: 0,
        additive: isFineMote,
        alignToVelocity: false,
        trailFactor: 0,
        textureKey: isFineMote ? 'ashFlake' : 'smokePuff',
        swayAmp: 12 + rand() * 10,
        swayFreq: 4 + rand() * 2.5,
        swayPhase: rand() * Math.PI * 2,
        kind: 'bone_dust'
      });
    }
  } else if (event.type === 'turn_to_dust') {
    const dustColors = [0xc2bab0, 0xa8a096, 0x8a8279, 0x6e6760, 0x57514b];
    const paleEmbers = [0xdcc396, 0xc7a56e, 0xe8d7b5];
    for (let i = 0; i < scaled(88); i++) {
      const dist = Math.sqrt(rand()) * r * 1.05;
      const ang = rand() * Math.PI * 2;
      const startX = Math.cos(ang) * dist;
      const startY = Math.sin(ang) * dist;
      const delay = Math.max(0, Math.min(0.7, ((startY + r) / (2 * r)) * 0.42 + rand() * 0.28));
      pushParticle({
        x: startX,
        y: startY,
        z: 4 + rand() * 16,
        vx: blastR * (0.45 + rand() * 1.15),
        vy: -blastR * (0.12 + rand() * 0.45),
        vz: 18 + rand() * 48,
        size: 3.5 + Math.pow(rand(), 1.5) * 9,
        aspect: 1.1 + rand() * 0.5,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 6.5,
        delay,
        life: 0.9 + rand() * 1.1,
        fadeStart: 0.42 + rand() * 0.36,
        color: dustColors[Math.floor(rand() * dustColors.length)],
        alpha: 0.78 + rand() * 0.16,
        gravity: -14 + rand() * 35,
        drag: 0.85 + rand() * 0.55,
        groundFriction: 0.75,
        restitution: 0,
        bouncesRemaining: 0,
        additive: false,
        alignToVelocity: false,
        trailFactor: 0,
        textureKey: i % 5 === 0 ? 'smokePuff' : 'ashFlake',
        swayAmp: 16 + rand() * 14,
        swayFreq: 3.5 + rand() * 3,
        swayPhase: rand() * Math.PI * 2,
        kind: 'dust_mote'
      });
    }
    for (let i = 0; i < scaled(38); i++) {
      const dist = Math.sqrt(rand()) * r * 0.95;
      const ang = rand() * Math.PI * 2;
      pushParticle({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        z: 6 + rand() * 16,
        vx: blastR * (0.35 + rand() * 0.95),
        vy: -blastR * (0.18 + rand() * 0.55),
        vz: 24 + rand() * 52,
        size: 2.5 + rand() * 4.5,
        aspect: 1.3,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 5,
        delay: rand() * 0.58,
        life: 0.8 + rand() * 1.15,
        fadeStart: 0.38 + rand() * 0.38,
        color: paleEmbers[Math.floor(rand() * paleEmbers.length)],
        alpha: 0.72,
        gravity: -20,
        drag: 1.0,
        groundFriction: 0.8,
        restitution: 0,
        bouncesRemaining: 0,
        additive: true,
        alignToVelocity: false,
        trailFactor: 0.05,
        textureKey: 'ashFlake',
        swayAmp: 18 + rand() * 12,
        swayFreq: 4 + rand() * 3,
        swayPhase: rand() * Math.PI * 2,
        kind: 'dust_spark'
      });
    }
  } else if (event.type === 'incinerate') {
    const flameColors = [0xf2d194, 0xe8a54c, 0xd97328, 0xc2541d, 0x9e3616];
    const smokeColors = [0x1b1918, 0x2b2623, 0x3b332e, 0x473f3a];
    for (let i = 0; i < scaled(36); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * r * 0.75;
      pushParticle({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        z: 4 + rand() * 12,
        vx: Math.cos(ang) * blastR * (0.35 + rand() * 1.1),
        vy: Math.sin(ang) * blastR * (0.25 + rand() * 0.7),
        vz: 75 + rand() * 120,
        size: 10 + rand() * 16,
        aspect: 1.35 + rand() * 0.4,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 3,
        delay: rand() * 0.16,
        life: 0.5 + rand() * 0.55,
        fadeStart: 0.35 + rand() * 0.25,
        color: flameColors[Math.floor(rand() * flameColors.length)],
        alpha: 0.72 + rand() * 0.18,
        gravity: -55,
        drag: 1.85,
        groundFriction: 0.8,
        restitution: 0,
        bouncesRemaining: 0,
        additive: true,
        alignToVelocity: false,
        trailFactor: 0,
        textureKey: 'smokePuff',
        swayAmp: 10 + rand() * 10,
        swayFreq: 6 + rand() * 3,
        swayPhase: rand() * Math.PI * 2,
        kind: 'flame'
      });
    }
    for (let i = 0; i < scaled(60); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * blastR * 0.55;
      const isHeavySpark = i % 3 === 0;
      pushParticle({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        z: 4 + rand() * 14,
        vx: Math.cos(ang) * blastR * (0.35 + rand() * 1.45),
        vy: Math.sin(ang) * blastR * (0.3 + rand() * 1.0),
        vz: isHeavySpark ? 90 + rand() * 140 : 40 + rand() * 90,
        size: 2.5 + Math.pow(rand(), 1.5) * 5.5,
        aspect: isHeavySpark ? 2.2 : 1.3,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 8,
        delay: rand() * 0.48,
        life: 0.8 + rand() * 1.15,
        fadeStart: 0.4 + rand() * 0.36,
        color: flameColors[Math.floor(rand() * flameColors.length)],
        alpha: 0.88,
        gravity: isHeavySpark ? 340 : -30,
        drag: 1.25 + rand() * 0.5,
        groundFriction: 0.55,
        restitution: isHeavySpark ? 0.32 : 0,
        bouncesRemaining: isHeavySpark ? 1 : 0,
        additive: true,
        alignToVelocity: isHeavySpark,
        trailFactor: isHeavySpark ? 0.08 : 0.04,
        textureKey: isHeavySpark ? 'sparkStreak' : 'ashFlake',
        swayAmp: isHeavySpark ? 0 : 14 + rand() * 12,
        swayFreq: 5 + rand() * 3,
        swayPhase: rand() * Math.PI * 2,
        kind: 'ember'
      });
    }
    for (let i = 0; i < scaled(32); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * blastR * 0.48;
      pushParticle({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        z: 6 + rand() * 14,
        vx: (rand() - 0.5) * blastR * 0.65,
        vy: (rand() - 0.5) * blastR * 0.45,
        vz: 28 + rand() * 52,
        size: blastR * (0.28 + rand() * 0.34),
        aspect: 1.05 + (rand() - 0.5) * 0.25,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 1.2,
        delay: 0.08 + rand() * 0.55,
        life: 1.05 + rand() * 1.0,
        fadeStart: 0.36 + rand() * 0.3,
        color: smokeColors[Math.floor(rand() * smokeColors.length)],
        alpha: 0.54 + rand() * 0.2,
        gravity: -18,
        drag: 1.05,
        groundFriction: 0.9,
        restitution: 0,
        bouncesRemaining: 0,
        additive: false,
        alignToVelocity: false,
        trailFactor: 0,
        textureKey: 'smokePuff',
        swayAmp: 12 + rand() * 10,
        swayFreq: 2.5 + rand() * 1.8,
        swayPhase: rand() * Math.PI * 2,
        kind: 'smoke'
      });
    }
  } else if (event.type === 'spectral_fade') {
    const wispColors = [0xb7d4de, 0x6da6b8, 0x528296, 0x786e9e, 0x5b5480];
    for (let i = 0; i < scaled(68); i++) {
      const startOrbitAngle = rand() * Math.PI * 2;
      const startOrbitRadius = blastR * (0.12 + rand() * 0.72);
      pushParticle({
        x: Math.cos(startOrbitAngle) * startOrbitRadius,
        y: Math.sin(startOrbitAngle) * startOrbitRadius * 0.54,
        z: 4 + rand() * 18,
        vx: 0,
        vy: -blastR * (0.35 + rand() * 0.95),
        vz: 22 + rand() * 40,
        size: 6 + rand() * 12,
        aspect: 1.25 + rand() * 0.45,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 2.5,
        delay: rand() * 0.45,
        life: 1.0 + rand() * 1.05,
        fadeStart: 0.42 + rand() * 0.32,
        color: wispColors[Math.floor(rand() * wispColors.length)],
        alpha: 0.62 + rand() * 0.24,
        gravity: -16,
        drag: 0.85,
        groundFriction: 0.9,
        restitution: 0,
        bouncesRemaining: 0,
        additive: true,
        alignToVelocity: false,
        trailFactor: 0.08,
        textureKey: i % 3 === 0 ? 'smokePuff' : 'softGlow',
        swayAmp: 0,
        swayFreq: 0,
        swayPhase: 0,
        kind: 'wisp',
        orbitRadius: startOrbitRadius,
        orbitAngle: startOrbitAngle,
        orbitSpeed: (2.4 + rand() * 3.4) * (i % 2 === 0 ? 1 : -1)
      });
    }
    for (let i = 0; i < scaled(56); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * blastR * 0.78;
      pushParticle({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        z: 4 + rand() * 12,
        vx: Math.cos(ang) * blastR * (0.18 + rand() * 0.62),
        vy: -blastR * (0.18 + rand() * 0.65),
        vz: 18 + rand() * 42,
        size: 12 + rand() * 18,
        aspect: 1.15 + rand() * 0.4,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 1.6,
        delay: 0.05 + rand() * 0.55,
        life: 1.05 + rand() * 1.0,
        fadeStart: 0.36 + rand() * 0.34,
        color: wispColors[Math.floor(rand() * wispColors.length)],
        alpha: 0.34 + rand() * 0.22,
        gravity: -18,
        drag: 1.05,
        groundFriction: 0.9,
        restitution: 0,
        bouncesRemaining: 0,
        additive: i % 2 === 0,
        alignToVelocity: false,
        trailFactor: 0,
        textureKey: 'smokePuff',
        swayAmp: 14 + rand() * 12,
        swayFreq: 3 + rand() * 2,
        swayPhase: rand() * Math.PI * 2,
        kind: 'soul_ribbon'
      });
    }
  } else if (event.type === 'freeze_shatter') {
    const iceColors = [0xeef6fa, 0xd4e6f0, 0xb0cfe0, 0x88b1c7, 0x6793ab];
    for (let i = 0; i < scaled(78); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (0.85 + Math.pow(rand(), 0.75) * 2.8);
      const sz = 4.5 + Math.pow(rand(), 1.4) * 11;
      pushParticle({
        x: (rand() - 0.5) * r * 0.6,
        y: (rand() - 0.5) * r * 0.6,
        z: 6 + rand() * 18,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        vz: 105 + rand() * 185,
        size: sz,
        aspect: 1.5 + rand() * 0.9,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 18,
        delay: rand() * 0.08,
        life: 0.85 + rand() * 1.05,
        fadeStart: 0.5 + rand() * 0.32,
        color: iceColors[Math.floor(rand() * iceColors.length)],
        alpha: 0.88 + rand() * 0.1,
        gravity: 480 + rand() * 120,
        drag: 1.15 + rand() * 0.6,
        groundFriction: 0.72,
        restitution: 0.38 + rand() * 0.18,
        bouncesRemaining: 2 + (rand() > 0.5 ? 1 : 0),
        additive: i % 4 === 0,
        alignToVelocity: false,
        trailFactor: 0.05,
        textureKey: 'iceShard',
        swayAmp: 0,
        swayFreq: 0,
        swayPhase: 0,
        kind: 'ice_shard'
      });
    }
    for (let i = 0; i < scaled(52); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * blastR * 0.72;
      pushParticle({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        z: 4 + rand() * 14,
        vx: Math.cos(ang) * blastR * (0.2 + rand() * 0.7),
        vy: Math.sin(ang) * blastR * (0.18 + rand() * 0.5),
        vz: 14 + rand() * 34,
        size: 10 + rand() * 18,
        aspect: 1.1,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 2.5,
        delay: 0.04 + rand() * 0.45,
        life: 0.95 + rand() * 1.05,
        fadeStart: 0.38 + rand() * 0.34,
        color: iceColors[Math.floor(rand() * 4)],
        alpha: 0.34 + rand() * 0.24,
        gravity: -10,
        drag: 1.35,
        groundFriction: 0.85,
        restitution: 0,
        bouncesRemaining: 0,
        additive: i % 3 === 0,
        alignToVelocity: false,
        trailFactor: 0,
        textureKey: i % 2 === 0 ? 'smokePuff' : 'ashFlake',
        swayAmp: 12 + rand() * 10,
        swayFreq: 3.2 + rand() * 2.5,
        swayPhase: rand() * Math.PI * 2,
        kind: 'frost_mote'
      });
    }
  } else if (event.type === 'lightning_strike') {
    const elecColors = [0xf5f8ff, 0xdfe8f5, 0xe8dfa8, 0xa8c8e6, 0x89b3d9];
    const smokeColors = [0x181b21, 0x262a33, 0x363b45];
    for (let i = 0; i < scaled(92); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (1.2 + Math.pow(rand(), 0.7) * 3.4);
      const sz = 2.6 + Math.pow(rand(), 1.4) * 5.2;
      pushParticle({
        x: (rand() - 0.5) * r * 0.35,
        y: (rand() - 0.5) * r * 0.35,
        z: 6 + rand() * 18,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        vz: 110 + rand() * 200,
        size: sz,
        aspect: 2.6 + rand() * 1.4,
        angle: ang,
        spin: 0,
        delay: rand() * 0.2,
        life: 0.45 + rand() * 0.9,
        fadeStart: 0.38 + rand() * 0.36,
        color: elecColors[Math.floor(rand() * elecColors.length)],
        alpha: 0.92,
        gravity: 470 + rand() * 140,
        drag: 1.65 + rand() * 0.7,
        groundFriction: 0.62,
        restitution: 0.45 + rand() * 0.18,
        bouncesRemaining: 2,
        additive: true,
        alignToVelocity: true,
        trailFactor: 0.11,
        textureKey: 'sparkStreak',
        swayAmp: 0,
        swayFreq: 0,
        swayPhase: 0,
        kind: 'spark_bolt'
      });
    }
    for (let i = 0; i < scaled(34); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * blastR * 0.52;
      pushParticle({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        z: 6 + rand() * 12,
        vx: (rand() - 0.5) * blastR * 0.6,
        vy: (rand() - 0.5) * blastR * 0.42,
        vz: 24 + rand() * 48,
        size: blastR * (0.24 + rand() * 0.3),
        aspect: 1.05,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 1.3,
        delay: 0.08 + rand() * 0.5,
        life: 1.0 + rand() * 0.95,
        fadeStart: 0.38 + rand() * 0.3,
        color: smokeColors[Math.floor(rand() * smokeColors.length)],
        alpha: 0.48 + rand() * 0.18,
        gravity: -16,
        drag: 1.05,
        groundFriction: 0.9,
        restitution: 0,
        bouncesRemaining: 0,
        additive: false,
        alignToVelocity: false,
        trailFactor: 0,
        textureKey: 'smokePuff',
        swayAmp: 10 + rand() * 9,
        swayFreq: 2.8 + rand() * 1.8,
        swayPhase: rand() * Math.PI * 2,
        kind: 'smoke'
      });
    }
  } else if (event.type === 'acid_dissolve') {
    const acidColors = [0x4c6622, 0x5f7d2b, 0x739436, 0x89a848, 0x3b4f1a, 0xa2ba63];
    for (let i = 0; i < scaled(52); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (0.55 + Math.pow(rand(), 0.8) * 2.2);
      const sz = 4 + Math.pow(rand(), 1.5) * 8.5;
      pushParticle({
        x: (rand() - 0.5) * r * 0.55,
        y: (rand() - 0.5) * r * 0.55,
        z: 4 + rand() * 14,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        vz: 85 + rand() * 145,
        size: sz,
        aspect: 1.25 + rand() * 0.45,
        angle: ang,
        spin: (rand() - 0.5) * 7,
        delay: rand() * 0.22,
        life: 0.8 + rand() * 0.95,
        fadeStart: 0.46 + rand() * 0.34,
        color: acidColors[Math.floor(rand() * acidColors.length)],
        alpha: 0.86,
        gravity: 450 + rand() * 110,
        drag: 1.7 + rand() * 0.6,
        groundFriction: 0.44,
        restitution: 0.2 + rand() * 0.1,
        bouncesRemaining: 1,
        additive: i % 5 === 0,
        alignToVelocity: true,
        trailFactor: 0.06,
        textureKey: 'acidBlob',
        swayAmp: 0,
        swayFreq: 0,
        swayPhase: 0,
        kind: 'acid_drop'
      });
    }
    for (let i = 0; i < scaled(38); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * blastR * 0.65;
      pushParticle({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        z: 2 + rand() * 6,
        vx: (rand() - 0.5) * blastR * 0.18,
        vy: (rand() - 0.5) * blastR * 0.15,
        vz: 16 + rand() * 34,
        size: 5 + rand() * 9,
        aspect: 1 + (rand() - 0.5) * 0.2,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 2.5,
        delay: rand() * 0.85,
        life: 0.5 + rand() * 0.72,
        fadeStart: 0.48 + rand() * 0.3,
        color: 0x9bb556,
        alpha: 0.68,
        gravity: -14,
        drag: 1.4,
        groundFriction: 0.8,
        restitution: 0,
        bouncesRemaining: 0,
        additive: true,
        alignToVelocity: false,
        trailFactor: 0,
        textureKey: 'acidBlob',
        swayAmp: 6 + rand() * 6,
        swayFreq: 4 + rand() * 2,
        swayPhase: rand() * Math.PI * 2,
        kind: 'acid_bubble'
      });
    }
    for (let i = 0; i < scaled(38); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * blastR * 0.7;
      pushParticle({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        z: 4 + rand() * 10,
        vx: (rand() - 0.5) * blastR * 0.48,
        vy: (rand() - 0.5) * blastR * 0.35,
        vz: 24 + rand() * 48,
        size: 14 + rand() * 22,
        aspect: 1.1,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 1.4,
        delay: 0.08 + rand() * 0.65,
        life: 1.05 + rand() * 1.0,
        fadeStart: 0.36 + rand() * 0.32,
        color: i % 2 === 0 ? 0x6f8c35 : 0x506928,
        alpha: 0.34 + rand() * 0.2,
        gravity: -18,
        drag: 1.1,
        groundFriction: 0.9,
        restitution: 0,
        bouncesRemaining: 0,
        additive: i % 3 === 0,
        alignToVelocity: false,
        trailFactor: 0,
        textureKey: 'smokePuff',
        swayAmp: 12 + rand() * 10,
        swayFreq: 3 + rand() * 2,
        swayPhase: rand() * Math.PI * 2,
        kind: 'acid_fume'
      });
    }
  } else if (event.type === 'void_consume') {
    const voidColors = [0xc5b2d9, 0x9979ba, 0x76519c, 0x553478, 0x372254];
    for (let i = 0; i < scaled(72); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (0.95 + Math.pow(rand(), 0.75) * 2.8);
      pushParticle({
        x: Math.cos(ang) * r * 0.22,
        y: Math.sin(ang) * r * 0.22,
        z: 6 + rand() * 12,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        vz: 20 + rand() * 55,
        size: 3 + Math.pow(rand(), 1.4) * 5.8,
        aspect: 2.5 + rand() * 1.4,
        angle: ang,
        spin: 0,
        delay: rand() * 0.14,
        life: 0.75 + rand() * 1.0,
        fadeStart: 0.4 + rand() * 0.34,
        color: voidColors[Math.floor(rand() * voidColors.length)],
        alpha: 0.84,
        gravity: 35,
        drag: 1.85 + rand() * 0.6,
        groundFriction: 0.7,
        restitution: 0.15,
        bouncesRemaining: 0,
        additive: true,
        alignToVelocity: true,
        trailFactor: 0.12,
        textureKey: 'sparkStreak',
        swayAmp: 0,
        swayFreq: 0,
        swayPhase: 0,
        kind: 'void_streak'
      });
    }
    for (let i = 0; i < scaled(54); i++) {
      const startOrbitAngle = rand() * Math.PI * 2;
      const startOrbitRadius = blastR * (0.2 + rand() * 0.82);
      pushParticle({
        x: Math.cos(startOrbitAngle) * startOrbitRadius,
        y: Math.sin(startOrbitAngle) * startOrbitRadius * 0.54,
        z: 4 + rand() * 16,
        vx: 0,
        vy: -blastR * (0.08 + rand() * 0.32),
        vz: 10 + rand() * 24,
        size: 6 + rand() * 13,
        aspect: 1.15,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 2.2,
        delay: 0.06 + rand() * 0.5,
        life: 1.0 + rand() * 1.05,
        fadeStart: 0.4 + rand() * 0.34,
        color: voidColors[Math.floor(rand() * voidColors.length)],
        alpha: 0.62,
        gravity: 0,
        drag: 0.95,
        groundFriction: 0.9,
        restitution: 0,
        bouncesRemaining: 0,
        additive: i % 3 !== 0,
        alignToVelocity: false,
        trailFactor: 0.08,
        textureKey: i % 2 === 0 ? 'smokePuff' : 'softGlow',
        swayAmp: 0,
        swayFreq: 0,
        swayPhase: 0,
        kind: 'void_mote',
        orbitRadius: startOrbitRadius,
        orbitAngle: startOrbitAngle,
        orbitSpeed: (2.2 + rand() * 3.4) * (i % 2 === 0 ? 1 : -1)
      });
    }
  }

  return particles.length > safeBudget ? particles.slice(0, safeBudget) : particles;
}

export function computeDyingTokenFade(type: DeathCinematicType, progress: number): number {
  const p = Math.max(0, Math.min(1, progress));
  if (p < 0.16) return 1;
  const postP = (p - 0.16) / 0.84;

  if (
    type === 'blood_explosion' ||
    type === 'bone_explosion' ||
    type === 'freeze_shatter' ||
    type === 'lightning_strike' ||
    type === 'void_consume'
  ) {
    return Math.max(0, 1 - postP / 0.1);
  }
  if (type === 'incinerate' || type === 'acid_dissolve') {
    return Math.max(0, 1 - postP / 0.28);
  }
  return Math.max(0, 1 - postP / 0.56);
}

function makeCirclePolygon(cx: number, cy: number, radius: number, segments = 24) {
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push({ x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius });
  }
  return pts;
}

export class DeathCinematicsLayer extends Container {
  private isMaster: boolean;
  private instances = new Map<string, ActiveDeathInstance>();
  private playedIds = new Set<string>();
  private spritePool: Sprite[] = [];
  private smoothedFps = 60;

  constructor(isMaster: boolean) {
    super();
    this.isMaster = isMaster;
  }

  public getActiveCount(): number {
    return this.instances.size;
  }

  public getTotalParticleCount(): number {
    let total = 0;
    for (const inst of this.instances.values()) {
      total += inst.particles.length;
    }
    return total;
  }

  public getPooledSpriteCount(): number {
    return this.spritePool.length;
  }

  public getSmoothedFps(): number {
    return this.smoothedFps;
  }

  /** Permite probar o ajustar FPS directamente en tests / monitorización */
  public recordFrameDelta(rawDeltaSec: number): void {
    if (!Number.isFinite(rawDeltaSec) || rawDeltaSec <= 0) return;
    const clamped = Math.max(1 / 240, Math.min(0.25, rawDeltaSec));
    const instantFps = 1 / clamped;
    this.smoothedFps = this.smoothedFps * 0.85 + instantFps * 0.15;
  }

  public areHeavyFiltersEnabled(): boolean {
    if (deathHeavyFiltersForceDisabled) return false;
    return shouldEnableHeavyFilters(this.smoothedFps);
  }

  private acquireSprite(texture: Texture): Sprite {
    const recycled = this.spritePool.pop();
    if (recycled) {
      recycled.texture = texture;
      recycled.anchor.set(0.5);
      recycled.position.set(0, 0);
      recycled.scale.set(1, 1);
      recycled.rotation = 0;
      recycled.tint = 0xffffff;
      recycled.alpha = 1;
      recycled.visible = false;
      return recycled;
    }
    const sprite = new Sprite(texture);
    sprite.anchor.set(0.5);
    sprite.visible = false;
    return sprite;
  }

  private releaseSprite(sprite: Sprite): void {
    if (sprite.parent) {
      sprite.parent.removeChild(sprite);
    }
    sprite.visible = false;
    if (this.spritePool.length < MAX_TOTAL_ACTIVE_PARTICLES + 64) {
      this.spritePool.push(sprite);
    } else {
      sprite.destroy();
    }
  }

  public getCameraShakeOffset(): { x: number; y: number } {
    if (this.instances.size === 0) return { x: 0, y: 0 };
    let totalX = 0;
    let totalY = 0;
    for (const inst of this.instances.values()) {
      const metrics = getDeathPhaseMetrics(inst.elapsedSec, inst.durationSec);
      const shake = computeCameraShakeOffset(
        inst.event.type,
        metrics.impactElapsed,
        inst.event.cameraShake !== false
      );
      totalX += shake.x;
      totalY += shake.y;
    }
    return { x: totalX, y: totalY };
  }

  /**
   * Devuelve ondas expansivas suaves SOLO para las muertes donde tienen sentido (rayo y vacío).
   * Devuelve lista vacía si FPS < 30 o si no hay impactos aplicables activos.
   */
  public getActiveShockwaves(): ShockwaveState[] {
    if (!this.areHeavyFiltersEnabled() || this.instances.size === 0) return [];
    const waves: ShockwaveState[] = [];
    for (const inst of this.instances.values()) {
      if (!shouldUseShockwaveForDeath(inst.event.type)) continue;
      const metrics = getDeathPhaseMetrics(inst.elapsedSec, inst.durationSec);
      if (metrics.impactElapsed < 0 || metrics.impactElapsed > 0.55) continue;
      const blastR = Math.max(72, (inst.event.radius || 38) * 2.15);
      const t = inst.visualImpactSec;
      const decay = Math.max(0, 1 - metrics.impactElapsed / 0.55);
      waves.push({
        id: inst.event.id,
        worldX: inst.event.x,
        worldY: inst.event.y,
        worldRadius: blastR * 1.6,
        time: t,
        amplitude: (inst.event.type === 'void_consume' ? 14 : 11) * decay,
        wavelength: Math.max(54, blastR * 0.85),
        brightness: 1 + decay * 0.16,
        speed: blastR * 2.35
      });
    }
    return waves;
  }

  /**
   * Devuelve luces dinámicas efímeras (~0.32 s en el impacto) compatibles con AmbientLayer
   * para iluminar el entorno respetando la niebla en la tele.
   */
  public getActiveDeathLights(gridSize: number = 70): LightVisibility[] {
    if (this.instances.size === 0) return [];
    const lights: LightVisibility[] = [];
    const safeGrid = gridSize > 0 ? gridSize : 70;

    for (const inst of this.instances.values()) {
      const metrics = getDeathPhaseMetrics(inst.elapsedSec, inst.durationSec);
      const tImp = metrics.impactElapsed;
      if (tImp < 0 || tImp > 0.34) continue;

      const fade = Math.pow(1 - tImp / 0.34, 1.6);
      const intensity = Math.max(0, Math.min(1, fade * 0.85));
      if (intensity <= 0.02) continue;

      const brightR = safeGrid * 1.75;
      const totalR = safeGrid * 2.95;
      const accent = ACCENT_COLORS[inst.event.type];

      lights.push({
        lightId: `death_flash_${inst.event.id}`,
        center: { x: inst.event.x, y: inst.event.y },
        color: accent.lightHex,
        intensity,
        brightPolygon: makeCirclePolygon(inst.event.x, inst.event.y, brightR),
        totalPolygon: makeCirclePolygon(inst.event.x, inst.event.y, totalR),
        brightRangePx: brightR,
        totalRangePx: totalR,
        edgeHardness: 0.25,
        flicker: false,
        shape: 'circle',
        visibleToPlayers: inst.event.visibleToPlayers !== false
      });
    }

    return lights;
  }

  /**
   * Flash y viñeta muy suaves en pantalla durante el impacto (máx. 150 ms y alpha máx. 0,15).
   */
  public getScreenFlashState(): ScreenFlashState | null {
    if (this.instances.size === 0) return null;
    let best: ScreenFlashState | null = null;
    for (const inst of this.instances.values()) {
      const metrics = getDeathPhaseMetrics(inst.elapsedSec, inst.durationSec);
      const tImp = metrics.impactElapsed;
      if (tImp < 0 || tImp > MAX_SCREEN_FLASH_DURATION_SEC) continue;
      const decay = Math.pow(1 - tImp / MAX_SCREEN_FLASH_DURATION_SEC, 1.7);
      const flashAlpha = Math.min(
        MAX_SCREEN_FLASH_ALPHA,
        (inst.event.type === 'lightning_strike' ? 0.11 : 0.06) * decay
      );
      const vignetteAlpha = Math.min(MAX_SCREEN_FLASH_ALPHA, 0.12 * decay);
      if (!best || vignetteAlpha > best.vignetteAlpha) {
        best = {
          color: ACCENT_COLORS[inst.event.type].main,
          flashAlpha,
          vignetteAlpha
        };
      }
    }
    return best;
  }

  private advanceParticlesToTime(particles: DeathParticle[], targetVisualImpactSec: number): void {
    if (targetVisualImpactSec <= 0) return;
    const maxStep = 1 / 60;
    for (let i = 0; i < particles.length; i++) {
      const pt = particles[i];
      const desiredAge = Math.min(pt.life, targetVisualImpactSec - pt.delay);
      if (desiredAge <= pt.simAge) continue;
      let remaining = desiredAge - pt.simAge;
      while (remaining > 0.0001) {
        const step = Math.min(maxStep, remaining);
        stepDeathParticlePhysics(pt, step);
        remaining -= step;
      }
    }
  }

  public sync(events: DeathAnimationEvent[] = [], isPlayerPreview = false): void {
    const evaluatePlayerVisibility = !this.isMaster || isPlayerPreview;
    const now = Date.now();

    for (const ev of events) {
      if (!ev || !ev.id) continue;
      if (evaluatePlayerVisibility && ev.visibleToPlayers === false) continue;
      if (this.instances.has(ev.id) || this.playedIds.has(ev.id)) continue;

      const elapsedMs = Math.max(0, now - ev.startedAt);
      if (elapsedMs >= ev.durationMs) {
        this.rememberPlayedId(ev.id);
        continue;
      }

      const usedParticles = this.getTotalParticleCount();
      const remainingBudget = Math.max(
        16,
        Math.min(MAX_PARTICLES_PER_DEATH, MAX_TOTAL_ACTIVE_PARTICLES - usedParticles)
      );

      const root = new Container();
      root.x = ev.x;
      root.y = ev.y;

      const decalLayer = new Container();
      const decalGfx = new Graphics();
      decalLayer.addChild(decalGfx);

      const baseLayer = new Container();
      const baseGfx = new Graphics();
      baseLayer.addChild(baseGfx);

      const glowLayer = new Container();
      glowLayer.blendMode = 'add';
      const glowGfx = new Graphics();
      glowLayer.addChild(glowGfx);

      let bloomFilter: AdvancedBloomFilter | null = null;
      if (this.areHeavyFiltersEnabled()) {
        try {
          bloomFilter = new AdvancedBloomFilter({
            threshold: 0.34,
            bloomScale: 0.85,
            brightness: 1.04,
            blur: 4.5,
            quality: 3
          });
          glowLayer.filters = [bloomFilter];
          glowLayer.filterArea = computeGlowLocalFilterArea(ev.type, ev.radius);
        } catch {
          bloomFilter = null;
        }
      }

      const impactFlashSprite = this.acquireSprite(getDeathParticleTexture('softGlow'));
      const accentGlowSprite = this.acquireSprite(getDeathParticleTexture('softGlow'));
      glowLayer.addChild(impactFlashSprite);
      glowLayer.addChild(accentGlowSprite);

      // Orden fijo de hijos en root: [0] decalLayer, [1] baseLayer, [2] glowLayer (bloom + blendMode 'add')
      root.addChild(decalLayer);
      root.addChild(baseLayer);
      root.addChild(glowLayer);
      this.addChild(root);

      const blastR = Math.max(72, (ev.radius || 38) * 2.15);
      const elapsedSec = elapsedMs / 1000;
      const durationSec = Math.max(0.2, ev.durationMs / 1000);
      const initMetrics = getDeathPhaseMetrics(elapsedSec, durationSec);
      const particles = buildDeathParticles(ev, remainingBudget);

      // Pre-asignar sprites del pool para cada partícula (reutilizados sin crear objetos en tick)
      const particleSprites: Sprite[] = new Array(particles.length);
      for (let i = 0; i < particles.length; i++) {
        const pt = particles[i];
        const sp = this.acquireSprite(getDeathParticleTexture(pt.textureKey));
        sp.tint = pt.color;
        if (pt.additive) {
          glowLayer.addChild(sp);
        } else {
          baseLayer.addChild(sp);
        }
        particleSprites[i] = sp;
      }

      const visualImpactSec = Math.max(0, initMetrics.impactElapsed);
      if (visualImpactSec > 0) {
        this.advanceParticlesToTime(particles, visualImpactSec);
      }

      const inst: ActiveDeathInstance = {
        event: ev,
        root,
        decalLayer,
        decalGfx,
        baseLayer,
        baseGfx,
        glowLayer,
        glowGfx,
        impactFlashSprite,
        accentGlowSprite,
        particleSprites,
        bloomFilter,
        elapsedSec,
        visualImpactSec,
        durationSec,
        particles,
        splatters: buildFloorSplatters(ev, blastR),
        lightningBolts: buildLightningBolts(ev, blastR)
      };

      this.instances.set(ev.id, inst);
      this.drawInstance(inst);
    }
  }

  public tick(
    deltaSec: number,
    tokensLayer?: TokensLayer | null,
    _viewportContext?: { worldX: number; worldY: number; zoom: number; screenW: number; screenH: number }
  ): void {
    this.recordFrameDelta(deltaSec);
    if (this.instances.size === 0) return;

    const dt = Math.max(0, Math.min(0.1, deltaSec));
    const heavyOk = this.areHeavyFiltersEnabled();
    const finished: string[] = [];

    for (const [id, inst] of this.instances.entries()) {
      inst.elapsedSec += dt;
      const progress = inst.elapsedSec / inst.durationSec;

      if (progress >= 1) {
        finished.push(id);
        if (tokensLayer) {
          tokensLayer.clearDeathFade(inst.event.entityId);
        }
        continue;
      }

      const metrics = getDeathPhaseMetrics(inst.elapsedSec, inst.durationSec);
      if (metrics.impactElapsed >= 0) {
        const timeScale = computeDeathTimeScale(metrics.impactElapsed);
        inst.visualImpactSec += dt * timeScale;
        this.advanceParticlesToTime(inst.particles, inst.visualImpactSec);
      }

      // Auto-degradación de bloom según FPS (<30 fps lo desactiva)
      if (!heavyOk) {
        if (inst.glowLayer.filters && inst.glowLayer.filters.length > 0) {
          inst.glowLayer.filters = null;
          inst.glowLayer.filterArea = null as any;
        }
      } else if (inst.bloomFilter) {
        if (!inst.glowLayer.filters || inst.glowLayer.filters.length === 0) {
          inst.glowLayer.filters = [inst.bloomFilter];
        }
        if (!inst.glowLayer.filterArea) {
          inst.glowLayer.filterArea = computeGlowLocalFilterArea(inst.event.type, inst.event.radius);
        }
      }

      if (tokensLayer) {
        const fade = computeDyingTokenFade(inst.event.type, progress);
        tokensLayer.applyDeathFade(inst.event.entityId, fade);

        if (metrics.phase === 'anticipation') {
          // Anticipación sutil sobre el propio token: tiembla, se tiñe o se encoge ligeramente
          const ap = metrics.anticipationProgress;
          const jitterAmp =
            inst.event.type === 'void_consume'
              ? 1.0 + ap * 2.4
              : inst.event.type === 'spectral_fade'
              ? 0.8 + ap * 1.5
              : 1.5 + ap * 4.5;
          const ox = Math.sin(inst.elapsedSec * 88) * jitterAmp;
          const oy = Math.cos(inst.elapsedSec * 74 + 1.1) * jitterAmp;
          const scaleMult =
            inst.event.type === 'void_consume'
              ? 1 - ap * 0.45
              : inst.event.type === 'acid_dissolve'
              ? 1 - ap * 0.22
              : 1 - ap * 0.1;
          tokensLayer.applyDeathAnticipation(inst.event.entityId, {
            offsetX: ox,
            offsetY: inst.event.type === 'acid_dissolve' ? oy + ap * 4.5 : oy,
            scaleMult,
            tintColor: ACCENT_COLORS[inst.event.type].tint
          });
        } else {
          tokensLayer.applyDeathAnticipation(inst.event.entityId, null);
        }
      }

      this.drawInstance(inst);
    }

    for (const id of finished) {
      const inst = this.instances.get(id);
      if (inst) {
        this.destroyInstance(inst);
        this.instances.delete(id);
        this.rememberPlayedId(id);
      }
    }
  }

  private destroyInstance(inst: ActiveDeathInstance): void {
    // Devolver todos los sprites al pool para reutilizarlos en futuras muertes
    this.releaseSprite(inst.impactFlashSprite);
    this.releaseSprite(inst.accentGlowSprite);
    for (let i = 0; i < inst.particleSprites.length; i++) {
      this.releaseSprite(inst.particleSprites[i]);
    }
    inst.particleSprites.length = 0;

    inst.glowLayer.filters = null;
    if (inst.bloomFilter) {
      try {
        inst.bloomFilter.destroy();
      } catch {
        // ignore
      }
      inst.bloomFilter = null;
    }
    if (inst.root.parent) {
      inst.root.parent.removeChild(inst.root);
    }
    inst.root.destroy({ children: true });
  }

  private rememberPlayedId(id: string): void {
    this.playedIds.add(id);
    if (this.playedIds.size > 120) {
      const first = this.playedIds.values().next().value;
      if (first) this.playedIds.delete(first);
    }
  }

  private hideAllParticleSprites(inst: ActiveDeathInstance): void {
    for (let i = 0; i < inst.particleSprites.length; i++) {
      inst.particleSprites[i].visible = false;
    }
  }

  private drawInstance(inst: ActiveDeathInstance): void {
    const {
      decalGfx,
      baseGfx,
      glowGfx,
      impactFlashSprite,
      accentGlowSprite,
      particleSprites,
      event,
      elapsedSec,
      visualImpactSec,
      durationSec,
      particles,
      splatters,
      lightningBolts
    } = inst;
    const metrics = getDeathPhaseMetrics(elapsedSec, durationSec);
    const r = Math.max(24, event.radius || 38);
    const blastR = Math.max(72, r * 2.15);
    const colors = ACCENT_COLORS[event.type];

    decalGfx.clear();
    baseGfx.clear();
    glowGfx.clear();
    impactFlashSprite.visible = false;
    accentGlowSprite.visible = false;

    // ── FASE 1: ANTICIPACIÓN (~0.4 s) — SIN ANILLO NI CÍRCULOS CRECIENTES ──
    if (metrics.phase === 'anticipation') {
      this.hideAllParticleSprites(inst);
      const ap = metrics.anticipationProgress;

      if (event.type === 'freeze_shatter') {
        // Grietas de escarcha finas ramificándose sobre la silueta del token (sin cápsula circular)
        if (ap > 0.15) {
          const crackP = (ap - 0.15) / 0.85;
          for (let c = 0; c < 6; c++) {
            const a = (c / 6) * Math.PI * 2 + 0.35;
            const len = r * 0.88 * crackP;
            const mx = Math.cos(a - 0.08) * len * 0.52;
            const my = Math.sin(a - 0.08) * len * 0.52;
            const ex = Math.cos(a + 0.14) * len;
            const ey = Math.sin(a + 0.14) * len;
            baseGfx.moveTo(0, 0);
            baseGfx.lineTo(mx, my);
            baseGfx.lineTo(ex, ey);
            baseGfx.stroke({ color: 0xc9e2f0, width: 1.4, alpha: crackP * 0.78 });
            if (crackP > 0.45) {
              const bLen = len * 0.34;
              baseGfx.moveTo(mx, my);
              baseGfx.lineTo(mx + Math.cos(a - 0.6) * bLen, my + Math.sin(a - 0.6) * bLen);
              baseGfx.stroke({ color: 0xeaf5fb, width: 1.0, alpha: (crackP - 0.45) * 1.1 });
            }
          }
        }
      } else if (event.type === 'lightning_strike') {
        // Sutiles chispas estáticas irregulares cerca del token + 3 destellos de rayo bajando desde arriba
        for (let k = 0; k < 3; k++) {
          const a = elapsedSec * 11 + k * 2.1;
          const dist = r * (0.45 + (k % 2) * 0.25);
          const x0 = Math.cos(a) * dist;
          const y0 = Math.sin(a) * dist;
          const x1 = x0 + Math.cos(a + 1.2) * (r * 0.22);
          const y1 = y0 + Math.sin(a + 1.2) * (r * 0.22);
          const x2 = x1 + Math.cos(a + 0.4) * (r * 0.18);
          const y2 = y1 + Math.sin(a + 0.4) * (r * 0.18);
          glowGfx.moveTo(x0, y0);
          glowGfx.lineTo(x1, y1);
          glowGfx.lineTo(x2, y2);
          glowGfx.stroke({
            color: k % 2 === 0 ? 0xe6dca3 : 0xa8c8e6,
            width: 1.3,
            alpha: (0.25 + ap * 0.45) * (Math.sin(elapsedSec * 55 + k) > -0.2 ? 1 : 0.2)
          });
        }
        const boltFlash = getLightningBoltFlashState(elapsedSec, durationSec);
        if (boltFlash.visible && lightningBolts.length > 0) {
          const segs = lightningBolts[boltFlash.variantIndex % lightningBolts.length];
          drawLightningBolt(baseGfx, glowGfx, accentGlowSprite, segs, boltFlash, blastR);
        }
      } else if (event.type === 'acid_dissolve') {
        // Filtración irregular inicial del ácido bajo el token (polígono irregular, sin elipses limpias)
        if (splatters.length > 0 && ap > 0.1) {
          const seepAlpha = ((ap - 0.1) / 0.9) * 0.42;
          const first = splatters[0];
          for (let l = 0; l < first.lobes.length; l++) {
            const lobe = first.lobes[l];
            const pts = lobe.points.map((v) => v * (0.45 + ap * 0.35));
            decalGfx.poly(pts);
            decalGfx.fill({ color: lobe.color, alpha: lobe.alpha * seepAlpha });
          }
        }
      } else if (event.type === 'void_consume') {
        // Sombra radial difuminada (sin círculo sólido ni anillo) + filamentos oscuros convergiendo
        accentGlowSprite.texture = getDeathParticleTexture('softGlow');
        accentGlowSprite.visible = true;
        accentGlowSprite.x = 0;
        accentGlowSprite.y = 0;
        const softSize = r * (1.35 + ap * 0.55);
        accentGlowSprite.width = softSize;
        accentGlowSprite.height = softSize;
        accentGlowSprite.tint = 0x5c3880;
        accentGlowSprite.alpha = 0.16 + ap * 0.32;

        for (let f = 0; f < 5; f++) {
          const a = (f / 5) * Math.PI * 2 + elapsedSec * 2.2;
          const outer = r * (1.15 - ap * 0.35);
          const mid = outer * 0.52;
          baseGfx.moveTo(Math.cos(a) * outer, Math.sin(a) * outer);
          baseGfx.lineTo(Math.cos(a + 0.32) * mid, Math.sin(a + 0.32) * mid);
          baseGfx.lineTo(Math.cos(a + 0.65) * r * 0.12, Math.sin(a + 0.65) * r * 0.12);
          baseGfx.stroke({ color: 0x3b2259, width: 1.5, alpha: 0.25 + ap * 0.5 });
        }
      }
      // Nota: eliminado por completo el antiguo "Halo + anillo de carga común a todas las cinemáticas".
      return;
    }

    // ── FUNDIDO SUAVE DEL RASTRO IRREGULAR EN EL SUELO (impacto -> final) ──
    const tReal = metrics.impactElapsed;
    const tVis = visualImpactSec;

    if (event.leaveDecal !== false && tReal > 0.04) {
      const decalAlpha = Math.min(1, (tReal - 0.04) / 0.85);
      const grow = 0.55 + Math.min(1, tReal / 0.38) * 0.45;
      for (let i = 0; i < splatters.length; i++) {
        const sp = splatters[i];
        for (let l = 0; l < sp.lobes.length; l++) {
          const lobe = sp.lobes[l];
          const pts = lobe.points;
          const scaledPts: number[] = new Array(pts.length);
          for (let k = 0; k < pts.length; k += 2) {
            scaledPts[k] = sp.x + pts[k] * grow;
            scaledPts[k + 1] = sp.y + pts[k + 1] * grow;
          }
          decalGfx.poly(scaledPts);
          decalGfx.fill({ color: lobe.color, alpha: lobe.alpha * decalAlpha * 0.85 });
        }
      }
    }

    // ── FASE 2: DESTELLO BREVE DE IMPACTO (sprite de degradado radial suave, < 0,15 s) ──
    if (tReal >= 0 && tReal < MAX_IMPACT_FLASH_DURATION_SEC) {
      const flashP = tReal / MAX_IMPACT_FLASH_DURATION_SEC;
      const easeOut = 1 - Math.pow(1 - flashP, 2.6);
      const flashDiameter = blastR * (0.58 + easeOut * 0.58);
      const maxAlpha =
        event.type === 'lightning_strike'
          ? 0.62
          : event.type === 'incinerate' || event.type === 'void_consume'
          ? 0.5
          : 0.34;
      impactFlashSprite.texture = getDeathParticleTexture('softGlow');
      impactFlashSprite.visible = true;
      impactFlashSprite.x = 0;
      impactFlashSprite.y = 0;
      impactFlashSprite.width = flashDiameter;
      impactFlashSprite.height = flashDiameter;
      impactFlashSprite.tint = colors.bright;
      impactFlashSprite.alpha = Math.pow(1 - flashP, 2.2) * maxAlpha;
    }

    // ── EFECTOS DE FIRMA POR TIPO (orgánicos, sin anillos geométricos) ──────
    if (event.type === 'lightning_strike' && lightningBolts.length > 0) {
      const boltFlash = getLightningBoltFlashState(elapsedSec, durationSec);
      if (boltFlash.visible) {
        const segs = lightningBolts[boltFlash.variantIndex % lightningBolts.length];
        drawLightningBolt(baseGfx, glowGfx, accentGlowSprite, segs, boltFlash, blastR);
      }
    } else if (event.type === 'void_consume' && tReal < 0.72) {
      const vp = tReal / 0.72;
      const shadowDiameter = blastR * 0.85 * Math.max(0, 1 - vp);
      if (shadowDiameter > 4) {
        accentGlowSprite.texture = getDeathParticleTexture('softGlow');
        accentGlowSprite.visible = true;
        accentGlowSprite.x = 0;
        accentGlowSprite.y = 0;
        accentGlowSprite.width = shadowDiameter;
        accentGlowSprite.height = shadowDiameter;
        accentGlowSprite.tint = 0x5c3880;
        accentGlowSprite.alpha = (1 - vp) * 0.45;
      }
    } else if (event.type === 'incinerate' && tReal < 0.95) {
      const glowP = tReal / 0.95;
      const emberDiameter = blastR * (1.05 - glowP * 0.25);
      accentGlowSprite.texture = getDeathParticleTexture('softGlow');
      accentGlowSprite.visible = true;
      accentGlowSprite.x = 0;
      accentGlowSprite.y = 0;
      accentGlowSprite.width = emberDiameter;
      accentGlowSprite.height = emberDiameter;
      accentGlowSprite.tint = 0xc86022;
      accentGlowSprite.alpha = Math.pow(1 - glowP, 1.5) * 0.3;
    }

    // ── PARTÍCULAS (física real + texturas irregulares en sprites del pool) ─
    for (let i = 0; i < particles.length; i++) {
      const pt = particles[i];
      const sp = particleSprites[i];
      const localT = tVis - pt.delay;

      if (localT < 0 || localT > pt.life) {
        sp.visible = false;
        continue;
      }

      const lp = localT / pt.life;
      const fadeAlpha = computeParticleFadeAlpha(pt, localT);
      if (fadeAlpha <= 0.01) {
        sp.visible = false;
        continue;
      }

      // Posición 2.5D en pantalla (z eleva visualmente la partícula sobre el suelo)
      const screenX = pt.x;
      const screenY = pt.y - pt.z;
      const prevScreenX = pt.prevX;
      const prevScreenY = pt.prevY - pt.prevZ;
      const heightScale = 1 + Math.min(0.28, pt.z / 180);

      // Calavera (dibujada en baseGfx con rotación real y sombra en el suelo)
      if (pt.kind === 'skull') {
        sp.visible = false;
        const sr = pt.size * heightScale;
        // Sombra suave en el suelo (y sin elevar por z)
        baseGfx.ellipse(pt.x, pt.y + 3, sr * 0.85, sr * 0.42);
        baseGfx.fill({ color: 0x0f1218, alpha: fadeAlpha * 0.28 });

        const cosR = Math.cos(pt.angle);
        const sinR = Math.sin(pt.angle);
        const tx = (lx: number, ly: number) => screenX + lx * cosR - ly * sinR;
        const ty = (lx: number, ly: number) => screenY + lx * sinR + ly * cosR;

        baseGfx.circle(screenX, screenY, sr * 0.92);
        baseGfx.fill({ color: pt.color, alpha: fadeAlpha });
        baseGfx.stroke({ color: 0x45413b, width: 1.4, alpha: fadeAlpha * 0.75 });
        baseGfx.circle(tx(-sr * 0.3, -sr * 0.06), ty(-sr * 0.3, -sr * 0.06), sr * 0.22);
        baseGfx.circle(tx(sr * 0.3, -sr * 0.06), ty(sr * 0.3, -sr * 0.06), sr * 0.22);
        baseGfx.fill({ color: 0x1e1b18, alpha: fadeAlpha * 0.9 });
        continue;
      }

      // Estela fina para proyectiles rápidos (gotas, chispas, esquirlas, vacío)
      if (pt.trailFactor > 0) {
        const dx = screenX - prevScreenX;
        const dy = screenY - prevScreenY;
        const segLen = Math.hypot(dx, dy);
        if (segLen > 1.2) {
          const streakScale = Math.min(4.5, 1 + pt.trailFactor * 14);
          const tailX = screenX - dx * streakScale;
          const tailY = screenY - dy * streakScale;
          const targetGfx = pt.additive ? glowGfx : baseGfx;
          targetGfx.moveTo(tailX, tailY);
          targetGfx.lineTo(screenX, screenY);
          targetGfx.stroke({
            color: pt.color,
            width: Math.max(0.9, pt.size * 0.24),
            cap: 'round',
            alpha: fadeAlpha * 0.45
          });
        }
      }

      // Crecimiento suave de nubes/humo/burbujas o leve reducción de gotas/chispas
      const sizeCurve =
        pt.kind === 'smoke' ||
        pt.kind === 'blood_mist' ||
        pt.kind === 'soul_ribbon' ||
        pt.kind === 'acid_fume'
          ? 0.72 + lp * 1.15
          : pt.kind === 'acid_bubble'
          ? 0.5 + lp * 0.75
          : pt.kind === 'flame'
          ? 1.05 - lp * 0.45
          : 1 - lp * 0.22;

      const drawW = Math.max(1.5, pt.size * pt.aspect * sizeCurve * heightScale);
      const drawH = Math.max(1.5, pt.size * sizeCurve * heightScale);

      sp.visible = true;
      sp.x = screenX;
      sp.y = screenY;
      sp.width = drawW;
      sp.height = drawH;
      sp.tint = pt.color;
      sp.alpha = fadeAlpha;

      if (pt.alignToVelocity) {
        const speedSq = pt.vx * pt.vx + (pt.vy - pt.vz * 0.5) * (pt.vy - pt.vz * 0.5);
        if (speedSq > 25) {
          sp.rotation = Math.atan2(pt.vy - pt.vz * 0.5, pt.vx);
        } else {
          sp.rotation = pt.angle;
        }
      } else {
        sp.rotation = pt.angle;
      }
    }
  }

  public clearAll(tokensLayer?: TokensLayer | null): void {
    for (const inst of this.instances.values()) {
      if (tokensLayer) {
        tokensLayer.clearDeathFade(inst.event.entityId);
      }
      this.destroyInstance(inst);
    }
    this.instances.clear();
  }
}
