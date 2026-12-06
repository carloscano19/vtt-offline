import { Container, Graphics, Rectangle } from 'pixi.js';
import { AdvancedBloomFilter } from 'pixi-filters';
import type { DeathAnimationEvent, DeathCinematicType } from '../../types/game';
import type { LightVisibility } from '../../modules/lights/lightManager';
import type { TokensLayer } from './TokensLayer';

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

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  length: number;
  angle: number;
  spin: number;
  delay: number;
  life: number;
  color: number;
  glowColor?: number;
  alpha: number;
  gravity: number;
  drag: number;
  bounces: number;
  additive: boolean;
  trailFactor: number;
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
  bouncePhase?: number;
}

interface FloorSplatter {
  x: number;
  y: number;
  rx: number;
  ry: number;
  angle: number;
  color: number;
  alpha: number;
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
  decalGfx: Graphics;
  baseGfx: Graphics;
  glowGfx: Graphics;
  bloomFilter: AdvancedBloomFilter | null;
  elapsedSec: number;
  /** Tiempo integrado en impacto con cámara lenta (~0.25 s al impactar) */
  visualImpactSec: number;
  durationSec: number;
  particles: Particle[];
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
 * Calcula el rectángulo local (centrado en (0, 0) del token) para filterArea de glowGfx.
 * En PixiJS v8, filterArea siempre se expresa en coordenadas LOCALES del contenedor
 * (Pixi aplica container.worldTransform automáticamente y recorta al viewport).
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
    const intensity = localP < 0.75 ? 0.88 : 0.88 * (1 - (localP - 0.75) / 0.25);
    return { visible: true, intensity: Math.max(0.15, intensity), reach, variantIndex: 0, flashNumber: 1 };
  }

  // Breve pausa oscura entre destello 1 y 2 para que se perciban los destellos separados
  if (timeToImpact <= 0.22 && timeToImpact > 0.19) {
    return { visible: false, intensity: 0, reach: 0, variantIndex: 0, flashNumber: 0 };
  }

  // Destello 2 (~0.19 s -> 0.10 s antes del impacto): segundo impacto con ramas distintas
  if (timeToImpact <= 0.19 && timeToImpact > 0.1) {
    const localP = (0.19 - timeToImpact) / 0.09;
    const intensity = localP < 0.78 ? 0.96 : 0.96 * (1 - (localP - 0.78) / 0.22);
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

const ACCENT_COLORS: Record<
  DeathCinematicType,
  { main: number; bright: number; tint: number; floor: number; lightHex: string }
> = {
  blood_explosion: { main: 0xef4444, bright: 0xfca5a5, tint: 0xff6b6b, floor: 0x7f1d1d, lightHex: '#ef4444' },
  bone_explosion: { main: 0xe2e8f0, bright: 0xffffff, tint: 0xf1f5f9, floor: 0x94a3b8, lightHex: '#e2e8f0' },
  turn_to_dust: { main: 0xd6d3d1, bright: 0xfef3c7, tint: 0xe7e5e4, floor: 0x78716c, lightHex: '#fde68a' },
  incinerate: { main: 0xf97316, bright: 0xfef08a, tint: 0xfdba74, floor: 0x451a03, lightHex: '#fb923c' },
  spectral_fade: { main: 0x38bdf8, bright: 0xe0f2fe, tint: 0x7dd3fc, floor: 0x312e81, lightHex: '#38bdf8' },
  freeze_shatter: { main: 0x38bdf8, bright: 0xe0f2fe, tint: 0xbae6fd, floor: 0x0ea5e9, lightHex: '#7dd3fc' },
  lightning_strike: { main: 0xfacc15, bright: 0xfef9c3, tint: 0xfef08a, floor: 0x1e293b, lightHex: '#facc15' },
  acid_dissolve: { main: 0x84cc16, bright: 0xd9f99d, tint: 0xa3e635, floor: 0x365314, lightHex: '#84cc16' },
  void_consume: { main: 0xa855f7, bright: 0xf3e8ff, tint: 0xc084fc, floor: 0x3b0764, lightHex: '#a855f7' }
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
      ? 14
      : type === 'incinerate' || type === 'void_consume'
      ? 12
      : type === 'blood_explosion' || type === 'freeze_shatter'
      ? 11
      : type === 'bone_explosion'
      ? 9.5
      : 6.5;
  const decay = Math.exp(-impactElapsedSec * 6.8);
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

function buildSingleLightningBolt(
  seed: string,
  blastR: number,
  thicknessScale: number
): LightningSegment[] {
  const rand = createSeededRandom(seed);
  const segs: LightningSegment[] = [];
  const steps = 12;
  const topY = -blastR * 3.35;
  let prevX = (rand() - 0.5) * blastR * 0.75;
  let prevY = topY;

  for (let i = 1; i <= steps; i++) {
    const frac = i / steps;
    const nextX =
      i === steps ? 0 : prevX + (rand() - 0.5) * blastR * 0.62 - prevX * 0.2;
    const nextY = topY + frac * (0 - topY);
    segs.push({
      x1: prevX,
      y1: prevY,
      x2: nextX,
      y2: nextY,
      width: (6.6 - frac * 1.3) * thicknessScale,
      isBranch: false
    });

    // Ramificaciones laterales prominentes a ambos lados
    if (i >= 2 && i <= steps - 2 && (i % 2 === 0 || rand() > 0.35)) {
      let bx = nextX;
      let by = nextY;
      const dir = i % 2 === 0 ? (rand() > 0.3 ? 1 : -1) : rand() > 0.5 ? 1 : -1;
      const branchSteps = 2 + Math.floor(rand() * 3);
      for (let b = 0; b < branchSteps; b++) {
        const nbx = bx + dir * (blastR * (0.26 + rand() * 0.3));
        const nby = by + blastR * (0.2 + rand() * 0.28);
        segs.push({
          x1: bx,
          y1: by,
          x2: nbx,
          y2: nby,
          width: Math.max(1.6, (3.6 - b * 0.65) * thicknessScale),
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
    buildSingleLightningBolt(`${event.id}_bolt_v0`, blastR, 0.85),
    buildSingleLightningBolt(`${event.id}_bolt_v1`, blastR, 1.0),
    buildSingleLightningBolt(`${event.id}_bolt_v2`, blastR, 1.25)
  ];
}

function drawLightningBolt(
  baseGfx: Graphics,
  glowGfx: Graphics,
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

    // 1. Halo eléctrico ancho aditivo (resplandor amarillo/cian)
    glowGfx.moveTo(seg.x1, seg.y1);
    glowGfx.lineTo(x2, y2);
    glowGfx.stroke({
      color: seg.isBranch ? 0x38bdf8 : 0xfacc15,
      width: seg.width * 3.1,
      cap: 'round',
      alpha: alpha * 0.55
    });

    // 2. Contorno de alto contraste en baseGfx para que el rayo destaque en cualquier mapa
    baseGfx.moveTo(seg.x1, seg.y1);
    baseGfx.lineTo(x2, y2);
    baseGfx.stroke({
      color: seg.isBranch ? 0x0ea5e9 : 0xf59e0b,
      width: seg.width * 1.75,
      cap: 'round',
      alpha: alpha * 0.9
    });

    // 3. Núcleo blanco incandescente en baseGfx y glowGfx
    baseGfx.moveTo(seg.x1, seg.y1);
    baseGfx.lineTo(x2, y2);
    baseGfx.stroke({
      color: 0xffffff,
      width: seg.width * 0.95,
      cap: 'round',
      alpha
    });
    glowGfx.moveTo(seg.x1, seg.y1);
    glowGfx.lineTo(x2, y2);
    glowGfx.stroke({
      color: 0xffffff,
      width: seg.width * 1.1,
      cap: 'round',
      alpha: alpha * 0.95
    });
  }

  // Corona eléctrica en el punto de impacto cuando el rayo toca el token
  if (flash.reach >= 0.94) {
    const coronaR = blastR * (0.28 + (flash.flashNumber === 3 ? 0.24 : 0.1));
    glowGfx.circle(0, 0, coronaR * 1.45);
    glowGfx.fill({ color: 0xfacc15, alpha: alpha * 0.5 });
    glowGfx.circle(0, 0, coronaR * 0.65);
    glowGfx.fill({ color: 0xffffff, alpha: alpha * 0.92 });
  }
}

function buildFloorSplatters(event: DeathAnimationEvent, blastR: number): FloorSplatter[] {
  const rand = createSeededRandom(`${event.id}_splat`);
  const splatters: FloorSplatter[] = [];
  const paletteMap: Record<DeathCinematicType, number[]> = {
    blood_explosion: [0x7f1d1d, 0x991b1b, 0xb91c1c, 0x450a0a],
    bone_explosion: [0x64748b, 0x94a3b8, 0x475569],
    turn_to_dust: [0x78716c, 0x57534e, 0xa8a29e],
    incinerate: [0x1c1917, 0x292524, 0x431407, 0x7c2d12],
    spectral_fade: [0x1e1b4b, 0x312e81, 0x0c4a6e, 0x4c1d95],
    freeze_shatter: [0x0284c7, 0x38bdf8, 0xbae6fd, 0xe0f2fe],
    lightning_strike: [0x090d16, 0x1e293b, 0x334155, 0x713f12],
    acid_dissolve: [0x365314, 0x4d7c0f, 0x65a30d, 0x84cc16],
    void_consume: [0x090414, 0x3b0764, 0x581c87, 0x7c3aed]
  };
  const palette = paletteMap[event.type] || paletteMap.blood_explosion;
  const count = event.type === 'blood_explosion' || event.type === 'acid_dissolve' ? 24 : 16;

  for (let i = 0; i < count; i++) {
    const ang = rand() * Math.PI * 2;
    const dist = i === 0 ? 0 : blastR * (0.14 + Math.pow(rand(), 0.72) * 0.92);
    const rx = i === 0 ? blastR * 0.56 : blastR * (0.06 + rand() * 0.2);
    const ry = rx * (0.58 + rand() * 0.48);
    splatters.push({
      x: Math.cos(ang) * dist,
      y: Math.sin(ang) * dist,
      rx,
      ry,
      angle: ang,
      color: palette[Math.floor(rand() * palette.length)],
      alpha: i === 0 ? 0.68 : 0.44 + rand() * 0.36
    });
  }
  return splatters;
}

/**
 * Construye las partículas de la cinemática a escala épica (2–3 casillas) respetando un tope configurable.
 */
export function buildDeathParticles(
  event: DeathAnimationEvent,
  budget: number = MAX_PARTICLES_PER_DEATH
): Particle[] {
  const rand = createSeededRandom(event.id);
  const r = Math.max(24, event.radius || 38);
  // Escala épica: ocupa 2–3 casillas (~1.9×–2.3× el radio original)
  const blastR = Math.max(72, r * 2.15);
  const scaleFactor = Math.max(0.12, Math.min(1, budget / MAX_PARTICLES_PER_DEATH));
  const scaled = (n: number) => Math.max(2, Math.round(n * scaleFactor));
  const particles: Particle[] = [];

  if (event.type === 'blood_explosion') {
    const darkReds = [0x7f1d1d, 0x991b1b, 0xb91c1c, 0xdc2626];
    const brightReds = [0xef4444, 0xf87171, 0xfca5a5];

    for (let i = 0; i < scaled(44); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (2.2 + rand() * 3.6);
      particles.push({
        x: Math.cos(ang) * r * 0.2,
        y: Math.sin(ang) * r * 0.2,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed - blastR * 0.5,
        size: 2.5 + rand() * 5.2,
        length: 2.3 + rand() * 1.9,
        angle: ang,
        spin: 0,
        delay: rand() * 0.08,
        life: 0.8 + rand() * 0.7,
        color: darkReds[Math.floor(rand() * darkReds.length)],
        glowColor: brightReds[Math.floor(rand() * brightReds.length)],
        alpha: 0.94,
        gravity: 130,
        drag: 2.4,
        bounces: 1,
        additive: false,
        trailFactor: 0.13,
        kind: 'blood_jet',
        bouncePhase: rand() * Math.PI
      });
    }
    for (let i = 0; i < scaled(56); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (0.9 + rand() * 2.8);
      particles.push({
        x: (rand() - 0.5) * r * 0.5,
        y: (rand() - 0.5) * r * 0.5,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed - blastR * (0.35 + rand() * 0.65),
        size: 1.8 + rand() * 5.5,
        length: 1.3 + rand() * 0.8,
        angle: ang,
        spin: 0,
        delay: 0.02 + rand() * 0.16,
        life: 0.95 + rand() * 0.95,
        color: darkReds[Math.floor(rand() * darkReds.length)],
        alpha: 0.9,
        gravity: 155,
        drag: 2.1,
        bounces: 2,
        additive: false,
        trailFactor: 0.08,
        kind: 'blood_drop',
        bouncePhase: rand() * Math.PI
      });
    }
    for (let i = 0; i < scaled(32); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * blastR * 0.75;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: Math.cos(ang) * blastR * (0.3 + rand() * 0.75),
        vy: -blastR * (0.2 + rand() * 0.55),
        size: 4 + rand() * 9.5,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: 0.04 + rand() * 0.45,
        life: 1.2 + rand() * 0.9,
        color: brightReds[Math.floor(rand() * brightReds.length)],
        alpha: 0.48 + rand() * 0.3,
        gravity: -10,
        drag: 1.2,
        bounces: 0,
        additive: true,
        trailFactor: 0,
        kind: 'blood_mist'
      });
    }
  } else if (event.type === 'bone_explosion') {
    const boneColors = [0xffffff, 0xf8fafc, 0xe2e8f0, 0xcbd5e1];
    const skullAng = -Math.PI / 2 + (rand() - 0.5) * 0.85;
    particles.push({
      x: 0,
      y: 0,
      vx: Math.cos(skullAng) * blastR * 1.15,
      vy: Math.sin(skullAng) * blastR * 1.65,
      size: Math.max(12, r * 0.36),
      length: 1,
      angle: (rand() - 0.5) * 0.4,
      spin: (rand() > 0.5 ? 1 : -1) * (4.8 + rand() * 3.0),
      delay: 0,
      life: 1.9,
      color: 0xf8fafc,
      alpha: 1,
      gravity: 145,
      drag: 1.4,
      bounces: 2,
      additive: false,
      trailFactor: 0.09,
      kind: 'skull',
      bouncePhase: 0.2
    });
    for (let i = 0; i < scaled(62); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (1.2 + rand() * 3.2);
      particles.push({
        x: (rand() - 0.5) * r * 0.45,
        y: (rand() - 0.5) * r * 0.45,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed - blastR * (0.35 + rand() * 0.7),
        size: 2.0 + rand() * 3.6,
        length: 8 + rand() * 16,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 18,
        delay: rand() * 0.1,
        life: 1.05 + rand() * 0.9,
        color: boneColors[Math.floor(rand() * boneColors.length)],
        alpha: 0.96,
        gravity: 130,
        drag: 1.7,
        bounces: 2,
        additive: false,
        trailFactor: 0.09,
        kind: 'bone',
        bouncePhase: rand() * Math.PI
      });
    }
    for (let i = 0; i < scaled(50); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (0.5 + rand() * 1.9);
      const isSpark = i < 24;
      particles.push({
        x: Math.cos(ang) * rand() * r * 0.6,
        y: Math.sin(ang) * rand() * r * 0.6,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed * 0.7 - blastR * (isSpark ? 0.5 : 0.3),
        size: isSpark ? 2.0 + rand() * 3.2 : 3.0 + rand() * 6.5,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: isSpark ? rand() * 0.08 : 0.1 + rand() * 0.4,
        life: isSpark ? 0.6 + rand() * 0.45 : 1.25 + rand() * 0.85,
        color: isSpark ? 0xe0f2fe : 0xcbd5e1,
        alpha: isSpark ? 0.92 : 0.52,
        gravity: isSpark ? 60 : -12,
        drag: 1.8,
        bounces: 0,
        additive: true,
        trailFactor: isSpark ? 0.11 : 0,
        kind: 'bone_dust'
      });
    }
  } else if (event.type === 'turn_to_dust') {
    const dustColors = [0xe7e5e4, 0xd6d3d1, 0xa8a29e, 0x78716c, 0x57534e];
    const sparkColors = [0xfef3c7, 0xfde68a, 0xfbbf24];
    for (let i = 0; i < scaled(90); i++) {
      const dist = Math.sqrt(rand()) * r * 1.15;
      const ang = rand() * Math.PI * 2;
      const startX = Math.cos(ang) * dist;
      const startY = Math.sin(ang) * dist;
      const delay = Math.max(0, Math.min(0.65, ((startY + r) / (2 * r)) * 0.45 + rand() * 0.22));
      particles.push({
        x: startX,
        y: startY,
        vx: blastR * (0.65 + rand() * 1.35),
        vy: -blastR * (0.3 + rand() * 0.95),
        size: 1.8 + rand() * 5.2,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 5,
        delay,
        life: 1.1 + rand() * 0.95,
        color: dustColors[Math.floor(rand() * dustColors.length)],
        alpha: 0.88,
        gravity: -8,
        drag: 0.65,
        bounces: 0,
        additive: false,
        trailFactor: 0.09,
        kind: 'dust_mote'
      });
    }
    for (let i = 0; i < scaled(42); i++) {
      const dist = Math.sqrt(rand()) * r * 1.05;
      const ang = rand() * Math.PI * 2;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: blastR * (0.45 + rand() * 1.25),
        vy: -blastR * (0.4 + rand() * 1.1),
        size: 2.0 + rand() * 3.8,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: rand() * 0.55,
        life: 1.0 + rand() * 1.0,
        color: sparkColors[Math.floor(rand() * sparkColors.length)],
        alpha: 0.92,
        gravity: -14,
        drag: 0.8,
        bounces: 0,
        additive: true,
        trailFactor: 0.12,
        kind: 'dust_spark'
      });
    }
  } else if (event.type === 'incinerate') {
    const flameColors = [0xffffff, 0xfef08a, 0xfde047, 0xfb923c, 0xf97316, 0xef4444];
    const smokeColors = [0x0f172a, 0x1e293b, 0x334155];
    for (let i = 0; i < scaled(42); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * r * 0.9;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: Math.cos(ang) * blastR * (0.55 + rand() * 1.7),
        vy: -blastR * (1.0 + rand() * 2.1),
        size: 5 + rand() * 11,
        length: 1.5,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: rand() * 0.16,
        life: 0.6 + rand() * 0.55,
        color: flameColors[Math.floor(rand() * flameColors.length)],
        alpha: 0.92,
        gravity: -45,
        drag: 1.5,
        bounces: 0,
        additive: true,
        trailFactor: 0.13,
        kind: 'flame'
      });
    }
    for (let i = 0; i < scaled(62); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * blastR * 0.7;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: Math.cos(ang) * blastR * (0.5 + rand() * 1.9),
        vy: -blastR * (0.65 + rand() * 1.75),
        size: 1.8 + rand() * 4.0,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: rand() * 0.45,
        life: 1.1 + rand() * 1.0,
        color: flameColors[Math.floor(rand() * flameColors.length)],
        alpha: 0.96,
        gravity: -20,
        drag: 1.05,
        bounces: 0,
        additive: true,
        trailFactor: 0.15,
        kind: 'ember'
      });
    }
    for (let i = 0; i < scaled(28); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * blastR * 0.55;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: (rand() - 0.5) * blastR * 0.85,
        vy: -blastR * (0.4 + rand() * 0.85),
        size: blastR * (0.16 + rand() * 0.28),
        length: 1,
        angle: 0,
        spin: 0,
        delay: 0.12 + rand() * 0.55,
        life: 1.15 + rand() * 0.9,
        color: smokeColors[Math.floor(rand() * smokeColors.length)],
        alpha: 0.64,
        gravity: -12,
        drag: 0.85,
        bounces: 0,
        additive: false,
        trailFactor: 0,
        kind: 'smoke'
      });
    }
  } else if (event.type === 'spectral_fade') {
    const wispColors = [0xe0f2fe, 0x38bdf8, 0x22d3ee, 0x818cf8, 0xa855f7, 0xc084fc];
    for (let i = 0; i < scaled(72); i++) {
      const startOrbitAngle = rand() * Math.PI * 2;
      const startOrbitRadius = blastR * (0.15 + rand() * 0.85);
      particles.push({
        x: Math.cos(startOrbitAngle) * startOrbitRadius,
        y: Math.sin(startOrbitAngle) * startOrbitRadius,
        vx: 0,
        vy: -blastR * (0.5 + rand() * 1.3),
        size: 2.2 + rand() * 5.8,
        length: 1,
        angle: 0,
        spin: 0,
        delay: rand() * 0.4,
        life: 1.15 + rand() * 0.95,
        color: wispColors[Math.floor(rand() * wispColors.length)],
        alpha: 0.92,
        gravity: -14,
        drag: 0.75,
        bounces: 0,
        additive: true,
        trailFactor: 0.17,
        kind: 'wisp',
        orbitRadius: startOrbitRadius,
        orbitAngle: startOrbitAngle,
        orbitSpeed: (3.2 + rand() * 4.4) * (i % 2 === 0 ? 1 : -1)
      });
    }
    for (let i = 0; i < scaled(56); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * blastR * 0.9;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: Math.cos(ang) * blastR * (0.25 + rand() * 0.8),
        vy: -blastR * (0.3 + rand() * 0.95),
        size: 2.6 + rand() * 7.2,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: 0.06 + rand() * 0.55,
        life: 1.2 + rand() * 0.95,
        color: wispColors[Math.floor(rand() * wispColors.length)],
        alpha: 0.58 + rand() * 0.34,
        gravity: -16,
        drag: 0.95,
        bounces: 0,
        additive: true,
        trailFactor: 0.13,
        kind: 'soul_ribbon'
      });
    }
  } else if (event.type === 'freeze_shatter') {
    const iceColors = [0xffffff, 0xe0f2fe, 0xbae6fd, 0x7dd3fc, 0x38bdf8, 0x0284c7];
    // 1. Esquirlas cristalinas afiladas girando y rebotando por 2–3 casillas
    for (let i = 0; i < scaled(78); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (1.4 + rand() * 3.5);
      particles.push({
        x: (rand() - 0.5) * r * 0.65,
        y: (rand() - 0.5) * r * 0.65,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed - blastR * (0.35 + rand() * 0.75),
        size: 3.0 + rand() * 6.5,
        length: 1.8 + rand() * 1.4,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 19,
        delay: rand() * 0.09,
        life: 0.95 + rand() * 0.9,
        color: iceColors[Math.floor(rand() * iceColors.length)],
        alpha: 0.95,
        gravity: 140,
        drag: 1.8,
        bounces: 2,
        additive: i % 3 === 0,
        trailFactor: 0.11,
        kind: 'ice_shard',
        bouncePhase: rand() * Math.PI
      });
    }
    // 2. Nube de escarcha y cristales centelleantes flotando en la fase final
    for (let i = 0; i < scaled(54); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * blastR * 0.85;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: Math.cos(ang) * blastR * (0.3 + rand() * 1.0),
        vy: -blastR * (0.15 + rand() * 0.65),
        size: 2.2 + rand() * 6.0,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: 0.05 + rand() * 0.5,
        life: 1.15 + rand() * 0.95,
        color: iceColors[Math.floor(rand() * 4)],
        alpha: 0.68 + rand() * 0.25,
        gravity: -8,
        drag: 1.25,
        bounces: 0,
        additive: true,
        trailFactor: 0.07,
        kind: 'frost_mote'
      });
    }
  } else if (event.type === 'lightning_strike') {
    const elecColors = [0xffffff, 0xfef9c3, 0xfacc15, 0x7dd3fc, 0x38bdf8];
    const smokeColors = [0x0f172a, 0x1e293b, 0x334155];
    // 1. Chispas eléctricas hiperveloces con estelas largas y rebotes
    for (let i = 0; i < scaled(96); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (1.8 + rand() * 4.4);
      particles.push({
        x: (rand() - 0.5) * r * 0.4,
        y: (rand() - 0.5) * r * 0.4,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed - blastR * (0.5 + rand() * 0.85),
        size: 1.6 + rand() * 3.8,
        length: 1,
        angle: ang,
        spin: 0,
        delay: rand() * 0.22,
        life: 0.55 + rand() * 0.95,
        color: elecColors[Math.floor(rand() * elecColors.length)],
        alpha: 0.98,
        gravity: 160,
        drag: 2.1,
        bounces: 2,
        additive: true,
        trailFactor: 0.16,
        kind: 'spark_bolt',
        bouncePhase: rand() * Math.PI
      });
    }
    // 2. Humo de ozono/carbonización elevándose en el final
    for (let i = 0; i < scaled(32); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * blastR * 0.6;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: (rand() - 0.5) * blastR * 0.75,
        vy: -blastR * (0.35 + rand() * 0.85),
        size: blastR * (0.14 + rand() * 0.24),
        length: 1,
        angle: 0,
        spin: 0,
        delay: 0.1 + rand() * 0.5,
        life: 1.1 + rand() * 0.9,
        color: smokeColors[Math.floor(rand() * smokeColors.length)],
        alpha: 0.58,
        gravity: -10,
        drag: 0.9,
        bounces: 0,
        additive: false,
        trailFactor: 0,
        kind: 'smoke'
      });
    }
  } else if (event.type === 'acid_dissolve') {
    const acidColors = [0xd9f99d, 0xbef264, 0x84cc16, 0x65a30d, 0x4d7c0f, 0x22c55e];
    // 1. Salpicaduras viscosas de ácido con gravedad y rebote
    for (let i = 0; i < scaled(52); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (1.0 + rand() * 2.8);
      particles.push({
        x: (rand() - 0.5) * r * 0.6,
        y: (rand() - 0.5) * r * 0.6,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed - blastR * (0.45 + rand() * 0.75),
        size: 2.2 + rand() * 5.2,
        length: 1.4 + rand() * 0.8,
        angle: ang,
        spin: 0,
        delay: rand() * 0.22,
        life: 0.85 + rand() * 0.85,
        color: acidColors[Math.floor(rand() * acidColors.length)],
        alpha: 0.92,
        gravity: 145,
        drag: 2.0,
        bounces: 1,
        additive: i % 4 === 0,
        trailFactor: 0.09,
        kind: 'acid_drop',
        bouncePhase: rand() * Math.PI
      });
    }
    // 2. Burbujas corrosivas que se hinchan y estallan sobre el charco
    for (let i = 0; i < scaled(42); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * blastR * 0.72;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: (rand() - 0.5) * blastR * 0.25,
        vy: -blastR * (0.2 + rand() * 0.55),
        size: 3.0 + rand() * 7.5,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: rand() * 0.85,
        life: 0.55 + rand() * 0.75,
        color: 0xbef264,
        alpha: 0.88,
        gravity: -16,
        drag: 1.2,
        bounces: 0,
        additive: true,
        trailFactor: 0,
        kind: 'acid_bubble'
      });
    }
    // 3. Vapor verde tóxico flotante durante toda la fase final
    for (let i = 0; i < scaled(38); i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * blastR * 0.8;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: (rand() - 0.5) * blastR * 0.65,
        vy: -blastR * (0.35 + rand() * 0.85),
        size: 5 + rand() * 12,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: 0.1 + rand() * 0.65,
        life: 1.15 + rand() * 0.95,
        color: i % 2 === 0 ? 0x84cc16 : 0x4ade80,
        alpha: 0.45 + rand() * 0.28,
        gravity: -14,
        drag: 1.0,
        bounces: 0,
        additive: true,
        trailFactor: 0,
        kind: 'acid_fume'
      });
    }
  } else if (event.type === 'void_consume') {
    const voidColors = [0xf3e8ff, 0xd8b4fe, 0xc084fc, 0xa855f7, 0x7c3aed, 0x4f46e5];
    // 1. Estelas violetas proyectadas tras el colapso del agujero negro
    for (let i = 0; i < scaled(76); i++) {
      const ang = rand() * Math.PI * 2;
      const speed = blastR * (1.5 + rand() * 3.8);
      particles.push({
        x: Math.cos(ang) * r * 0.25,
        y: Math.sin(ang) * r * 0.25,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        size: 1.8 + rand() * 4.5,
        length: 1,
        angle: ang,
        spin: 0,
        delay: rand() * 0.14,
        life: 0.85 + rand() * 0.95,
        color: voidColors[Math.floor(rand() * voidColors.length)],
        alpha: 0.95,
        gravity: 0,
        drag: 2.0,
        bounces: 0,
        additive: true,
        trailFactor: 0.17,
        kind: 'void_streak'
      });
    }
    // 2. Polvo cósmico en órbita lenta disipándose durante el final
    for (let i = 0; i < scaled(56); i++) {
      const startOrbitAngle = rand() * Math.PI * 2;
      const startOrbitRadius = blastR * (0.25 + rand() * 0.95);
      particles.push({
        x: Math.cos(startOrbitAngle) * startOrbitRadius,
        y: Math.sin(startOrbitAngle) * startOrbitRadius,
        vx: 0,
        vy: -blastR * (0.1 + rand() * 0.4),
        size: 2.0 + rand() * 5.2,
        length: 1,
        angle: 0,
        spin: 0,
        delay: 0.06 + rand() * 0.5,
        life: 1.15 + rand() * 0.95,
        color: voidColors[Math.floor(rand() * voidColors.length)],
        alpha: 0.82,
        gravity: 0,
        drag: 0.9,
        bounces: 0,
        additive: true,
        trailFactor: 0.14,
        kind: 'void_mote',
        orbitRadius: startOrbitRadius,
        orbitAngle: startOrbitAngle,
        orbitSpeed: (2.6 + rand() * 3.8) * (i % 2 === 0 ? 1 : -1)
      });
    }
  }

  return particles.length > budget ? particles.slice(0, budget) : particles;
}

export function computeDyingTokenFade(type: DeathCinematicType, progress: number): number {
  const p = Math.max(0, Math.min(1, progress));
  // Durante la fase de anticipación (~16%) el token permanece visible mientras tiembla/se congela/es absorbido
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
   * Devuelve las ondas expansivas activas para aplicar ShockwaveFilter sobre el mapa en PixiRenderer.
   * Devuelve lista vacía si FPS < 30 o si no hay impactos activos.
   */
  public getActiveShockwaves(): ShockwaveState[] {
    if (!this.areHeavyFiltersEnabled() || this.instances.size === 0) return [];
    const waves: ShockwaveState[] = [];
    for (const inst of this.instances.values()) {
      const metrics = getDeathPhaseMetrics(inst.elapsedSec, inst.durationSec);
      if (metrics.impactElapsed < 0 || metrics.impactElapsed > 0.78) continue;
      const blastR = Math.max(72, (inst.event.radius || 38) * 2.15);
      const t = inst.visualImpactSec;
      const decay = Math.max(0, 1 - metrics.impactElapsed / 0.78);
      waves.push({
        id: inst.event.id,
        worldX: inst.event.x,
        worldY: inst.event.y,
        worldRadius: blastR * 1.65,
        time: t,
        amplitude: (inst.event.type === 'void_consume' ? 28 : 22) * decay,
        wavelength: Math.max(48, blastR * 0.75),
        brightness: 1 + decay * 0.35,
        speed: blastR * 2.55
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
      if (tImp < 0 || tImp > 0.36) continue;

      const fade = Math.pow(1 - tImp / 0.36, 1.5);
      const intensity = Math.max(0, Math.min(1, fade * 0.95));
      if (intensity <= 0.02) continue;

      const brightR = safeGrid * 1.85;
      const totalR = safeGrid * 3.1;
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
      const decay = Math.pow(1 - tImp / MAX_SCREEN_FLASH_DURATION_SEC, 1.6);
      const flashAlpha = Math.min(
        MAX_SCREEN_FLASH_ALPHA,
        (inst.event.type === 'lightning_strike' ? 0.12 : 0.08) * decay
      );
      const vignetteAlpha = Math.min(MAX_SCREEN_FLASH_ALPHA, 0.14 * decay);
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

      // Calcular presupuesto de partículas respetando tope global
      const usedParticles = this.getTotalParticleCount();
      const remainingBudget = Math.max(
        16,
        Math.min(MAX_PARTICLES_PER_DEATH, MAX_TOTAL_ACTIVE_PARTICLES - usedParticles)
      );

      const root = new Container();
      root.x = ev.x;
      root.y = ev.y;

      const decalGfx = new Graphics();
      const baseGfx = new Graphics();
      const glowGfx = new Graphics();
      glowGfx.blendMode = 'add';

      let bloomFilter: AdvancedBloomFilter | null = null;
      if (this.areHeavyFiltersEnabled()) {
        try {
          bloomFilter = new AdvancedBloomFilter({
            threshold: 0.28,
            bloomScale: 1.15,
            brightness: 1.08,
            blur: 5,
            quality: 3
          });
          glowGfx.filters = [bloomFilter];
          // filterArea en PixiJS v8 es LOCAL al contenedor (centrado en (0, 0) del token)
          glowGfx.filterArea = computeGlowLocalFilterArea(ev.type, ev.radius);
        } catch {
          bloomFilter = null;
        }
      }

      root.addChild(decalGfx);
      root.addChild(baseGfx);
      root.addChild(glowGfx);
      this.addChild(root);

      const blastR = Math.max(72, (ev.radius || 38) * 2.15);
      const elapsedSec = elapsedMs / 1000;
      const durationSec = Math.max(0.2, ev.durationMs / 1000);
      const initMetrics = getDeathPhaseMetrics(elapsedSec, durationSec);

      const inst: ActiveDeathInstance = {
        event: ev,
        root,
        decalGfx,
        baseGfx,
        glowGfx,
        bloomFilter,
        elapsedSec,
        visualImpactSec: Math.max(0, initMetrics.impactElapsed),
        durationSec,
        particles: buildDeathParticles(ev, remainingBudget),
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
    viewportContext?: { worldX: number; worldY: number; zoom: number; screenW: number; screenH: number }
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
      }

      // Activar/desactivar bloom automáticamente según FPS (<30 fps lo desactiva)
      // y mantener filterArea en coordenadas LOCALES centradas en (0, 0) del token
      if (!heavyOk) {
        if (inst.glowGfx.filters && inst.glowGfx.filters.length > 0) {
          inst.glowGfx.filters = null;
          inst.glowGfx.filterArea = null as any;
        }
      } else if (inst.bloomFilter) {
        if (!inst.glowGfx.filters || inst.glowGfx.filters.length === 0) {
          inst.glowGfx.filters = [inst.bloomFilter];
        }
        if (!inst.glowGfx.filterArea) {
          inst.glowGfx.filterArea = computeGlowLocalFilterArea(inst.event.type, inst.event.radius);
        }
      }

      if (tokensLayer) {
        const fade = computeDyingTokenFade(inst.event.type, progress);
        tokensLayer.applyDeathFade(inst.event.entityId, fade);

        if (metrics.phase === 'anticipation') {
          const ap = metrics.anticipationProgress;
          const jitterAmp = inst.event.type === 'void_consume' ? 1.5 + ap * 3.5 : 3 + ap * 7.5;
          const ox = Math.sin(inst.elapsedSec * 96) * jitterAmp;
          const oy = Math.cos(inst.elapsedSec * 82 + 1.1) * jitterAmp;
          const scaleMult =
            inst.event.type === 'void_consume'
              ? 1 - ap * 0.55 // Absorbido hacia el agujero negro
              : inst.event.type === 'acid_dissolve'
              ? 1 - ap * 0.28 // Se derrite hacia abajo
              : 1 - ap * 0.18;
          tokensLayer.applyDeathAnticipation(inst.event.entityId, {
            offsetX: ox,
            offsetY: inst.event.type === 'acid_dissolve' ? oy + ap * 6 : oy,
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
    inst.glowGfx.filters = null;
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

  private drawInstance(inst: ActiveDeathInstance): void {
    const {
      decalGfx,
      baseGfx,
      glowGfx,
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

    // ── FASE 1: ANTICIPACIÓN (~0.4 s) ──────────────────────────────────────
    if (metrics.phase === 'anticipation') {
      const ap = metrics.anticipationProgress;
      const pulse = 0.86 + Math.sin(elapsedSec * 42) * 0.14;

      if (event.type === 'freeze_shatter') {
        // Cápsula de hielo creciendo + grietas radiales brillantes
        baseGfx.circle(0, 0, r * (0.85 + ap * 0.25));
        baseGfx.fill({ color: 0x7dd3fc, alpha: 0.25 + ap * 0.35 });
        baseGfx.stroke({ color: 0xe0f2fe, width: 2.5, alpha: 0.5 + ap * 0.5 });
        if (ap > 0.35) {
          const crackP = (ap - 0.35) / 0.65;
          for (let c = 0; c < 7; c++) {
            const a = (c / 7) * Math.PI * 2 + 0.3;
            const len = r * 1.05 * crackP;
            glowGfx.moveTo(0, 0);
            glowGfx.lineTo(Math.cos(a) * len * 0.55, Math.sin(a) * len * 0.55);
            glowGfx.lineTo(Math.cos(a + 0.18) * len, Math.sin(a + 0.18) * len);
            glowGfx.stroke({ color: 0xffffff, width: 2.2, alpha: crackP * 0.95 });
          }
        }
      } else if (event.type === 'lightning_strike') {
        // Arcos estáticos crepitando alrededor del token + 3 destellos de rayo bajando desde arriba ~0.3 s antes del impacto
        for (let k = 0; k < 5; k++) {
          const a1 = elapsedSec * 14 + k * 1.25;
          const a2 = a1 + 0.9;
          const rad = r * (1.15 - ap * 0.25);
          glowGfx.moveTo(Math.cos(a1) * rad, Math.sin(a1) * rad);
          glowGfx.lineTo(
            Math.cos((a1 + a2) * 0.5) * rad * 0.72,
            Math.sin((a1 + a2) * 0.5) * rad * 0.72
          );
          glowGfx.lineTo(Math.cos(a2) * rad, Math.sin(a2) * rad);
          glowGfx.stroke({ color: k % 2 === 0 ? 0xfacc15 : 0x7dd3fc, width: 2.2, alpha: 0.4 + ap * 0.6 });
        }
        const boltFlash = getLightningBoltFlashState(elapsedSec, durationSec);
        if (boltFlash.visible && lightningBolts.length > 0) {
          const segs = lightningBolts[boltFlash.variantIndex % lightningBolts.length];
          drawLightningBolt(baseGfx, glowGfx, segs, boltFlash, blastR);
        }
      } else if (event.type === 'acid_dissolve') {
        // Charco burbujeante inicial subiendo alrededor del token
        baseGfx.ellipse(0, r * 0.25, r * (0.7 + ap * 0.65), r * (0.45 + ap * 0.4));
        baseGfx.fill({ color: 0x65a30d, alpha: 0.35 + ap * 0.45 });
        for (let b = 0; b < 6; b++) {
          const ba = b * 1.05 + elapsedSec * 4;
          const br = r * 0.5 * ap;
          glowGfx.circle(Math.cos(ba) * br, Math.sin(ba) * br * 0.6, 3 + (b % 3) * 2.5);
          glowGfx.stroke({ color: 0xd9f99d, width: 1.5, alpha: 0.75 });
        }
      } else if (event.type === 'void_consume') {
        // Agujero negro abriéndose y succionando en espiral
        const bhR = r * (0.25 + ap * 0.75);
        glowGfx.circle(0, 0, bhR * 1.75);
        glowGfx.fill({ color: 0x7c3aed, alpha: 0.3 + ap * 0.45 });
        baseGfx.circle(0, 0, bhR);
        baseGfx.fill({ color: 0x05020d, alpha: 0.96 });
        glowGfx.circle(0, 0, bhR * 1.08);
        glowGfx.stroke({ color: 0xc084fc, width: 3.5, alpha: 0.9 });
      }

      // Halo + anillo de carga común a todas las cinemáticas
      glowGfx.circle(0, 0, r * (0.75 + ap * 0.55) * pulse);
      glowGfx.fill({ color: colors.main, alpha: 0.2 + ap * 0.48 });
      const chargeR = blastR * (1.15 - ap * 0.85);
      glowGfx.circle(0, 0, Math.max(8, chargeR));
      glowGfx.stroke({ color: colors.bright, width: 2 + ap * 4, alpha: 0.25 + ap * 0.72 });
      return;
    }

    // ── FUNDIDO SUAVE DEL RASTRO EN EL SUELO (impacto -> final) ────────────
    const tReal = metrics.impactElapsed;
    const tVis = visualImpactSec;

    if (event.leaveDecal !== false && tReal > 0.05) {
      const decalAlpha = Math.min(1, (tReal - 0.05) / 0.85);
      for (let i = 0; i < splatters.length; i++) {
        const sp = splatters[i];
        const grow = 0.5 + Math.min(1, tReal / 0.42) * 0.5;
        decalGfx.ellipse(sp.x, sp.y, sp.rx * grow, sp.ry * grow);
        decalGfx.fill({ color: sp.color, alpha: sp.alpha * decalAlpha * 0.85 });
      }
    }

    // ── FASE 2: IMPACTO (escala 2–3 casillas, fogonazo + doble onda) ───────
    if (tReal < 0.85) {
      const flashP = Math.min(1, tReal / 0.36);
      if (flashP < 1) {
        const easeOut = 1 - Math.pow(1 - flashP, 3);
        const coreR = blastR * (0.38 + easeOut * 1.15);
        glowGfx.circle(0, 0, coreR);
        glowGfx.fill({ color: colors.main, alpha: (1 - flashP) * 0.8 });
        glowGfx.circle(0, 0, coreR * 0.56);
        glowGfx.fill({ color: 0xffffff, alpha: (1 - flashP) * 0.96 });
      }

      // Onda expansiva principal (abarca 2–3 casillas)
      const ring1P = Math.min(1, tReal / 0.7);
      const ring1Ease = 1 - Math.pow(1 - ring1P, 2.4);
      const ring1R = blastR * (0.28 + ring1Ease * 1.48);
      glowGfx.circle(0, 0, ring1R);
      glowGfx.stroke({
        color: colors.bright,
        width: Math.max(1.5, 9 * (1 - ring1P)),
        alpha: (1 - ring1P) * 0.95
      });

      // Segunda onda armónica
      if (tReal > 0.06) {
        const ring2P = Math.min(1, (tReal - 0.06) / 0.72);
        const ring2Ease = 1 - Math.pow(1 - ring2P, 2.2);
        const ring2R = blastR * (0.2 + ring2Ease * 1.25);
        glowGfx.circle(0, 0, ring2R);
        glowGfx.stroke({
          color: colors.main,
          width: Math.max(1, 5.5 * (1 - ring2P)),
          alpha: (1 - ring2P) * 0.78
        });
      }
    }

    // ── EFECTOS ESPECIALES DE FIRMA POR TIPO ───────────────────────────────
    if (event.type === 'lightning_strike' && lightningBolts.length > 0) {
      const boltFlash = getLightningBoltFlashState(elapsedSec, durationSec);
      if (boltFlash.visible) {
        const segs = lightningBolts[boltFlash.variantIndex % lightningBolts.length];
        drawLightningBolt(baseGfx, glowGfx, segs, boltFlash, blastR);
      }
    } else if (event.type === 'void_consume' && tReal < 0.9) {
      // Singularidad cerrándose violentamente tras el estallido violeta
      const vp = tReal / 0.9;
      const coreR = blastR * 0.48 * Math.max(0, 1 - vp);
      if (coreR > 1) {
        baseGfx.circle(0, 0, coreR);
        baseGfx.fill({ color: 0x05020d, alpha: (1 - vp) * 0.95 });
        glowGfx.circle(0, 0, coreR * 1.15);
        glowGfx.stroke({ color: 0xc084fc, width: 4 * (1 - vp), alpha: (1 - vp) * 0.95 });
      }
    } else if (event.type === 'turn_to_dust' && tReal < 0.85) {
      const sweepP = tReal / 0.85;
      const sweepY = -r * 1.2 + sweepP * r * 2.4;
      glowGfx.moveTo(-blastR * 0.65, sweepY);
      glowGfx.lineTo(blastR * 0.65, sweepY);
      glowGfx.stroke({ color: 0xfef3c7, width: 4 * (1 - sweepP * 0.5), alpha: (1 - sweepP) * 0.9 });
    } else if (event.type === 'spectral_fade') {
      const vortexP = Math.min(1, tReal / Math.max(0.2, durationSec - metrics.anticipationDuration));
      for (let k = 0; k < 3; k++) {
        const lift = -vortexP * blastR * (0.45 + k * 0.25);
        const radX = blastR * (0.32 + vortexP * (0.78 + k * 0.2));
        const radY = radX * 0.46;
        glowGfx.ellipse(0, lift, radX, radY);
        glowGfx.stroke({
          color: k % 2 === 0 ? 0x38bdf8 : 0xa855f7,
          width: Math.max(1, 3.2 * (1 - vortexP)),
          alpha: (1 - vortexP) * 0.78
        });
      }
    } else if (event.type === 'incinerate' && tReal < 1.3) {
      const glowP = tReal / 1.3;
      glowGfx.circle(0, 0, blastR * (0.72 - glowP * 0.16));
      glowGfx.fill({ color: 0xf97316, alpha: (1 - glowP) * 0.42 });
    }

    // ── PARTÍCULAS (con tiempo lento en impacto, estelas, gravedad y rebotes) ─
    for (let i = 0; i < particles.length; i++) {
      const pt = particles[i];
      const localT = tVis - pt.delay;
      if (localT < 0 || localT > pt.life) continue;
      const lp = localT / pt.life;

      const targetGfx = pt.additive ? glowGfx : baseGfx;

      if (pt.kind === 'wisp' || pt.kind === 'void_mote') {
        const orbAng = (pt.orbitAngle ?? 0) + (pt.orbitSpeed ?? 3.5) * localT;
        const orbRad = (pt.orbitRadius ?? blastR * 0.5) * (1 - lp * 0.45);
        const px = Math.cos(orbAng) * orbRad;
        const py = Math.sin(orbAng) * orbRad * 0.56 + pt.vy * localT;
        const prevT = Math.max(0, localT - 0.08);
        const prevAng = (pt.orbitAngle ?? 0) + (pt.orbitSpeed ?? 3.5) * prevT;
        const prevRad = (pt.orbitRadius ?? blastR * 0.5) * (1 - (prevT / pt.life) * 0.45);
        const prevX = Math.cos(prevAng) * prevRad;
        const prevY = Math.sin(prevAng) * prevRad * 0.56 + pt.vy * prevT;

        const alpha = pt.alpha * Math.sin(Math.min(1, lp * 3) * (Math.PI / 2)) * (1 - lp);
        const rad = pt.size * (1 - lp * 0.35);

        glowGfx.moveTo(prevX, prevY);
        glowGfx.lineTo(px, py);
        glowGfx.stroke({ color: pt.color, width: Math.max(1, rad * 0.9), cap: 'round', alpha: alpha * 0.65 });
        glowGfx.circle(px, py, rad * 1.9);
        glowGfx.fill({ color: pt.color, alpha: alpha * 0.3 });
        glowGfx.circle(px, py, rad);
        glowGfx.fill({ color: pt.color, alpha });
        continue;
      }

      const k = Math.max(0.25, pt.drag);
      const dragTerm = (1 - Math.exp(-k * localT)) / k;
      const sway =
        pt.kind === 'dust_mote' ||
        pt.kind === 'dust_spark' ||
        pt.kind === 'ember' ||
        pt.kind === 'soul_ribbon' ||
        pt.kind === 'acid_fume' ||
        pt.kind === 'frost_mote'
          ? Math.sin(localT * 7.5 + pt.angle + i) * (7 + lp * 10)
          : 0;

      const bounceAmp =
        pt.bounces > 0
          ? Math.abs(Math.sin(localT * (6.5 + pt.bounces * 1.4) + (pt.bouncePhase ?? 0))) *
            Math.pow(1 - lp, 1.35) *
            (pt.kind === 'skull' ? 26 : 16)
          : 0;

      const px = pt.x + pt.vx * dragTerm + sway;
      const py = pt.y + pt.vy * dragTerm + 0.5 * pt.gravity * localT * localT - bounceAmp;

      let prevX = px;
      let prevY = py;
      if (pt.trailFactor > 0) {
        const prevT = Math.max(0, localT - pt.trailFactor);
        const prevDrag = (1 - Math.exp(-k * prevT)) / k;
        prevX = pt.x + pt.vx * prevDrag + sway * 0.85;
        prevY = pt.y + pt.vy * prevDrag + 0.5 * pt.gravity * prevT * prevT - bounceAmp * 0.7;
      }

      const fadeAlpha =
        pt.kind === 'smoke' || pt.kind === 'blood_mist' || pt.kind === 'soul_ribbon' || pt.kind === 'acid_fume'
          ? pt.alpha * Math.sin(Math.min(1, lp * 2.5) * (Math.PI / 2)) * (1 - lp)
          : pt.alpha * (1 - lp * lp);

      if (pt.kind === 'blood_jet' || pt.kind === 'blood_drop' || pt.kind === 'acid_drop') {
        const rad = pt.size * (1 - lp * 0.35);
        if (pt.trailFactor > 0) {
          targetGfx.moveTo(prevX, prevY);
          targetGfx.lineTo(px, py);
          targetGfx.stroke({ color: pt.color, width: Math.max(1.2, rad * 1.1), cap: 'round', alpha: fadeAlpha * 0.72 });
          if (pt.glowColor) {
            glowGfx.moveTo(prevX, prevY);
            glowGfx.lineTo(px, py);
            glowGfx.stroke({ color: pt.glowColor, width: Math.max(1, rad * 0.6), cap: 'round', alpha: fadeAlpha * 0.5 });
          }
        }
        targetGfx.ellipse(px, py, rad * pt.length, rad);
        targetGfx.fill({ color: pt.color, alpha: fadeAlpha });
      } else if (pt.kind === 'ice_shard') {
        const rot = pt.angle + pt.spin * localT;
        const len = pt.size * pt.length * (1 - lp * 0.25);
        const wid = pt.size * 0.48;
        const cosR = Math.cos(rot);
        const sinR = Math.sin(rot);
        if (pt.trailFactor > 0) {
          glowGfx.moveTo(prevX, prevY);
          glowGfx.lineTo(px, py);
          glowGfx.stroke({ color: 0xbae6fd, width: Math.max(1, wid * 0.8), cap: 'round', alpha: fadeAlpha * 0.5 });
        }
        targetGfx.moveTo(px + cosR * len, py + sinR * len);
        targetGfx.lineTo(px - sinR * wid, py + cosR * wid);
        targetGfx.lineTo(px - cosR * len * 0.75, py - sinR * len * 0.75);
        targetGfx.lineTo(px + sinR * wid, py - cosR * wid);
        targetGfx.closePath();
        targetGfx.fill({ color: pt.color, alpha: fadeAlpha });
      } else if (pt.kind === 'acid_bubble') {
        const rad = pt.size * (0.45 + lp * 0.85);
        glowGfx.circle(px, py, rad);
        glowGfx.fill({ color: 0x84cc16, alpha: fadeAlpha * 0.28 });
        glowGfx.circle(px, py, rad);
        glowGfx.stroke({ color: pt.color, width: 1.6, alpha: fadeAlpha });
      } else if (pt.kind === 'spark_bolt' || pt.kind === 'void_streak') {
        const rad = pt.size * (1 - lp * 0.45);
        glowGfx.moveTo(prevX, prevY);
        glowGfx.lineTo(px, py);
        glowGfx.stroke({ color: pt.color, width: Math.max(1.2, rad * 1.15), cap: 'round', alpha: fadeAlpha });
        glowGfx.circle(px, py, rad * 1.6);
        glowGfx.fill({ color: 0xffffff, alpha: fadeAlpha * 0.55 });
      } else if (pt.kind === 'bone') {
        const rot = pt.angle + pt.spin * localT;
        const alpha = pt.alpha * (lp > 0.72 ? 1 - (lp - 0.72) / 0.28 : 1);
        const halfL = pt.length * 0.5;
        const cosR = Math.cos(rot);
        const sinR = Math.sin(rot);
        const x1 = px - cosR * halfL;
        const y1 = py - sinR * halfL;
        const x2 = px + cosR * halfL;
        const y2 = py + sinR * halfL;

        if (pt.trailFactor > 0 && lp < 0.6) {
          glowGfx.moveTo(prevX, prevY);
          glowGfx.lineTo(px, py);
          glowGfx.stroke({ color: 0xe2e8f0, width: Math.max(1, pt.size * 0.5), cap: 'round', alpha: alpha * 0.38 });
        }
        baseGfx.moveTo(x1, y1);
        baseGfx.lineTo(x2, y2);
        baseGfx.stroke({ color: pt.color, width: pt.size, cap: 'round', alpha });
        baseGfx.circle(x1, y1, pt.size * 0.78);
        baseGfx.fill({ color: pt.color, alpha });
        baseGfx.circle(x2, y2, pt.size * 0.78);
        baseGfx.fill({ color: pt.color, alpha });
      } else if (pt.kind === 'skull') {
        const alpha = lp > 0.72 ? 1 - (lp - 0.72) / 0.28 : 1;
        const sr = pt.size;
        if (lp < 0.55) {
          glowGfx.circle(px, py, sr * 1.5);
          glowGfx.fill({ color: 0xe0f2fe, alpha: (1 - lp / 0.55) * 0.32 });
        }
        baseGfx.circle(px, py, sr);
        baseGfx.fill({ color: pt.color, alpha });
        baseGfx.stroke({ color: 0x334155, width: 1.8, alpha: alpha * 0.85 });
        baseGfx.roundRect(px - sr * 0.52, py + sr * 0.45, sr * 1.04, sr * 0.56, 2);
        baseGfx.fill({ color: pt.color, alpha });
        baseGfx.circle(px - sr * 0.34, py - sr * 0.05, sr * 0.24);
        baseGfx.circle(px + sr * 0.34, py - sr * 0.05, sr * 0.24);
        baseGfx.fill({ color: 0x0f172a, alpha });
      } else if (
        pt.kind === 'flame' ||
        pt.kind === 'ember' ||
        pt.kind === 'dust_spark' ||
        pt.kind === 'bone_dust' ||
        pt.kind === 'frost_mote'
      ) {
        const rad = pt.size * (pt.kind === 'flame' ? 1 - lp * 0.45 : 1 - lp * 0.4);
        if (pt.trailFactor > 0) {
          glowGfx.moveTo(prevX, prevY);
          glowGfx.lineTo(px, py);
          glowGfx.stroke({ color: pt.color, width: Math.max(1, rad * 0.85), cap: 'round', alpha: fadeAlpha * 0.58 });
        }
        glowGfx.circle(px, py, rad * 1.75);
        glowGfx.fill({ color: pt.color, alpha: fadeAlpha * 0.3 });
        glowGfx.circle(px, py, rad);
        glowGfx.fill({ color: pt.color, alpha: fadeAlpha });
      } else if (pt.kind === 'smoke' || pt.kind === 'blood_mist' || pt.kind === 'soul_ribbon' || pt.kind === 'acid_fume') {
        const rad = pt.size * (0.75 + lp * 1.35);
        if (pt.trailFactor > 0 && pt.additive) {
          glowGfx.moveTo(prevX, prevY);
          glowGfx.lineTo(px, py);
          glowGfx.stroke({ color: pt.color, width: Math.max(1.2, rad * 0.5), cap: 'round', alpha: fadeAlpha * 0.48 });
        }
        targetGfx.circle(px, py, rad);
        targetGfx.fill({ color: pt.color, alpha: fadeAlpha });
      } else if (pt.kind === 'dust_mote') {
        const rad = pt.size * (0.7 + lp * 0.75);
        if (pt.trailFactor > 0) {
          baseGfx.moveTo(prevX, prevY);
          baseGfx.lineTo(px, py);
          baseGfx.stroke({ color: pt.color, width: Math.max(1, rad * 0.7), cap: 'round', alpha: fadeAlpha * 0.42 });
        }
        baseGfx.circle(px, py, rad);
        baseGfx.fill({ color: pt.color, alpha: fadeAlpha });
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
