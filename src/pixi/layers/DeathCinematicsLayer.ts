import { Container, Graphics } from 'pixi.js';
import type { DeathAnimationEvent, DeathCinematicType } from '../../types/game';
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

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  length: number;
  angle: number;
  spin: number;
  /** Retardo en segundos desde el instante del impacto (0 = explosión inmediata) */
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
    | 'soul_ribbon';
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

interface ActiveDeathInstance {
  event: DeathAnimationEvent;
  root: Container;
  decalGfx: Graphics;
  baseGfx: Graphics;
  glowGfx: Graphics;
  elapsedSec: number;
  durationSec: number;
  particles: Particle[];
  splatters: FloorSplatter[];
}

const ACCENT_COLORS: Record<DeathCinematicType, { main: number; bright: number; tint: number; floor: number }> = {
  blood_explosion: { main: 0xef4444, bright: 0xfca5a5, tint: 0xff6b6b, floor: 0x7f1d1d },
  bone_explosion: { main: 0xe2e8f0, bright: 0xffffff, tint: 0xf1f5f9, floor: 0x94a3b8 },
  turn_to_dust: { main: 0xd6d3d1, bright: 0xfef3c7, tint: 0xe7e5e4, floor: 0x78716c },
  incinerate: { main: 0xf97316, bright: 0xfef08a, tint: 0xfdba74, floor: 0x451a03 },
  spectral_fade: { main: 0x38bdf8, bright: 0xe0f2fe, tint: 0x7dd3fc, floor: 0x312e81 }
};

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
 * Devuelve `{ x: 0, y: 0 }` cuando está desactivado o fuera de la ventana de impacto.
 */
export function computeCameraShakeOffset(
  type: DeathCinematicType,
  impactElapsedSec: number,
  enabled: boolean
): { x: number; y: number } {
  if (!enabled || impactElapsedSec < 0 || impactElapsedSec > 0.48) {
    return { x: 0, y: 0 };
  }
  const baseAmp =
    type === 'incinerate'
      ? 11
      : type === 'blood_explosion'
      ? 10
      : type === 'bone_explosion'
      ? 9
      : type === 'spectral_fade'
      ? 6.5
      : 5.5;
  const decay = Math.exp(-impactElapsedSec * 7.2);
  const amp = baseAmp * decay;
  if (amp < 0.15) return { x: 0, y: 0 };
  return {
    x: Math.sin(impactElapsedSec * 68) * amp,
    y: Math.cos(impactElapsedSec * 57 + 0.9) * amp * 0.85
  };
}

/** Generador determinista simple (Mulberry32) para que Máster, TV y Remotos vean partículas consistentes. */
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

function buildFloorSplatters(event: DeathAnimationEvent): FloorSplatter[] {
  const rand = createSeededRandom(`${event.id}_splat`);
  const r = Math.max(22, event.radius || 38);
  const splatters: FloorSplatter[] = [];
  const palette =
    event.type === 'blood_explosion'
      ? [0x7f1d1d, 0x991b1b, 0xb91c1c, 0x450a0a]
      : event.type === 'bone_explosion'
      ? [0x64748b, 0x94a3b8, 0x475569]
      : event.type === 'turn_to_dust'
      ? [0x78716c, 0x57534e, 0xa8a29e]
      : event.type === 'incinerate'
      ? [0x1c1917, 0x292524, 0x431407, 0x7c2d12]
      : [0x1e1b4b, 0x312e81, 0x0c4a6e, 0x4c1d95];

  const count = event.type === 'blood_explosion' ? 22 : 14;
  for (let i = 0; i < count; i++) {
    const ang = rand() * Math.PI * 2;
    const dist = i === 0 ? 0 : r * (0.18 + Math.pow(rand(), 0.7) * 1.35);
    const rx = i === 0 ? r * 0.72 : r * (0.08 + rand() * 0.24);
    const ry = rx * (0.55 + rand() * 0.55);
    splatters.push({
      x: Math.cos(ang) * dist,
      y: Math.sin(ang) * dist,
      rx,
      ry,
      angle: ang,
      color: palette[Math.floor(rand() * palette.length)],
      alpha: i === 0 ? 0.65 : 0.45 + rand() * 0.35
    });
  }
  return splatters;
}

export function buildDeathParticles(event: DeathAnimationEvent): Particle[] {
  const rand = createSeededRandom(event.id);
  const r = Math.max(22, event.radius || 38);
  const particles: Particle[] = [];

  if (event.type === 'blood_explosion') {
    const darkReds = [0x7f1d1d, 0x991b1b, 0xb91c1c, 0xdc2626];
    const brightReds = [0xef4444, 0xf87171, 0xfca5a5];

    // 1. Chorros arteriales de alta velocidad con estelas
    for (let i = 0; i < 42; i++) {
      const ang = rand() * Math.PI * 2;
      const speed = r * (2.6 + rand() * 4.4);
      particles.push({
        x: Math.cos(ang) * r * 0.2,
        y: Math.sin(ang) * r * 0.2,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed - r * 0.65,
        size: 2.2 + rand() * 4.5,
        length: 2.2 + rand() * 1.8,
        angle: ang,
        spin: 0,
        delay: rand() * 0.08,
        life: 0.75 + rand() * 0.65,
        color: darkReds[Math.floor(rand() * darkReds.length)],
        glowColor: brightReds[Math.floor(rand() * brightReds.length)],
        alpha: 0.92,
        gravity: 115,
        drag: 2.6,
        bounces: 1,
        additive: false,
        trailFactor: 0.12,
        kind: 'blood_jet',
        bouncePhase: rand() * Math.PI
      });
    }

    // 2. Gotas pesadas que rebotan y salpican el suelo
    for (let i = 0; i < 55; i++) {
      const ang = rand() * Math.PI * 2;
      const speed = r * (1.0 + rand() * 3.2);
      particles.push({
        x: (rand() - 0.5) * r * 0.45,
        y: (rand() - 0.5) * r * 0.45,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed - r * (0.4 + rand() * 0.8),
        size: 1.6 + rand() * 5.0,
        length: 1.3 + rand() * 0.8,
        angle: ang,
        spin: 0,
        delay: 0.02 + rand() * 0.16,
        life: 0.9 + rand() * 0.95,
        color: darkReds[Math.floor(rand() * darkReds.length)],
        alpha: 0.88,
        gravity: 145,
        drag: 2.2,
        bounces: 2,
        additive: false,
        trailFactor: 0.07,
        kind: 'blood_drop',
        bouncePhase: rand() * Math.PI
      });
    }

    // 3. Niebla carmesí luminosa (aditiva) que flota lentamente en la fase final
    for (let i = 0; i < 32; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * r * 0.9;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: Math.cos(ang) * r * (0.3 + rand() * 0.9),
        vy: -r * (0.2 + rand() * 0.65),
        size: 3.5 + rand() * 8.5,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: 0.05 + rand() * 0.45,
        life: 1.15 + rand() * 0.9,
        color: brightReds[Math.floor(rand() * brightReds.length)],
        alpha: 0.45 + rand() * 0.3,
        gravity: -8,
        drag: 1.3,
        bounces: 0,
        additive: true,
        trailFactor: 0,
        kind: 'blood_mist'
      });
    }
  } else if (event.type === 'bone_explosion') {
    const boneColors = [0xffffff, 0xf8fafc, 0xe2e8f0, 0xcbd5e1];

    // 1. Calavera estilizada principal saliendo disparada y rebotando
    const skullAng = -Math.PI / 2 + (rand() - 0.5) * 0.85;
    particles.push({
      x: 0,
      y: 0,
      vx: Math.cos(skullAng) * r * 1.45,
      vy: Math.sin(skullAng) * r * 2.1,
      size: Math.max(10, r * 0.31),
      length: 1,
      angle: (rand() - 0.5) * 0.4,
      spin: (rand() > 0.5 ? 1 : -1) * (4.5 + rand() * 3.0),
      delay: 0,
      life: 1.85,
      color: 0xf8fafc,
      alpha: 1,
      gravity: 135,
      drag: 1.5,
      bounces: 2,
      additive: false,
      trailFactor: 0.08,
      kind: 'skull',
      bouncePhase: 0.2
    });

    // 2. Ráfaga de huesos y esquirlas girando con rebotes
    for (let i = 0; i < 58; i++) {
      const ang = rand() * Math.PI * 2;
      const speed = r * (1.4 + rand() * 3.8);
      particles.push({
        x: (rand() - 0.5) * r * 0.4,
        y: (rand() - 0.5) * r * 0.4,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed - r * (0.45 + rand() * 0.9),
        size: 1.8 + rand() * 3.2,
        length: 6 + rand() * 14,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 18,
        delay: rand() * 0.1,
        life: 1.0 + rand() * 0.9,
        color: boneColors[Math.floor(rand() * boneColors.length)],
        alpha: 0.95,
        gravity: 120,
        drag: 1.8,
        bounces: 2,
        additive: false,
        trailFactor: 0.09,
        kind: 'bone',
        bouncePhase: rand() * Math.PI
      });
    }

    // 3. Chispas aditivas de impacto + polvo óseo flotante en el final
    for (let i = 0; i < 48; i++) {
      const ang = rand() * Math.PI * 2;
      const speed = r * (0.5 + rand() * 2.2);
      const isSpark = i < 22;
      particles.push({
        x: Math.cos(ang) * rand() * r * 0.5,
        y: Math.sin(ang) * rand() * r * 0.5,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed * 0.7 - r * (isSpark ? 0.6 : 0.35),
        size: isSpark ? 1.8 + rand() * 2.8 : 2.5 + rand() * 5.5,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: isSpark ? rand() * 0.08 : 0.1 + rand() * 0.4,
        life: isSpark ? 0.55 + rand() * 0.45 : 1.2 + rand() * 0.85,
        color: isSpark ? 0xe0f2fe : 0xcbd5e1,
        alpha: isSpark ? 0.9 : 0.5,
        gravity: isSpark ? 55 : -10,
        drag: 1.9,
        bounces: 0,
        additive: true,
        trailFactor: isSpark ? 0.1 : 0,
        kind: 'bone_dust'
      });
    }
  } else if (event.type === 'turn_to_dust') {
    const dustColors = [0xe7e5e4, 0xd6d3d1, 0xa8a29e, 0x78716c, 0x57534e];
    const sparkColors = [0xfef3c7, 0xfde68a, 0xfbbf24];

    // 1. Desintegración progresiva de arriba a abajo arrastrada por viento turbulento
    for (let i = 0; i < 105; i++) {
      const dist = Math.sqrt(rand()) * r * 0.95;
      const ang = rand() * Math.PI * 2;
      const startX = Math.cos(ang) * dist;
      const startY = Math.sin(ang) * dist;
      const delay = Math.max(0, Math.min(0.65, ((startY + r) / (2 * r)) * 0.45 + rand() * 0.22));
      particles.push({
        x: startX,
        y: startY,
        vx: r * (0.65 + rand() * 1.45),
        vy: -r * (0.35 + rand() * 1.15),
        size: 1.4 + rand() * 4.8,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 5,
        delay,
        life: 1.05 + rand() * 0.95,
        color: dustColors[Math.floor(rand() * dustColors.length)],
        alpha: 0.85,
        gravity: -6,
        drag: 0.7,
        bounces: 0,
        additive: false,
        trailFactor: 0.08,
        kind: 'dust_mote'
      });
    }

    // 2. Chispas luminosas de desintegración (aditivas) flotando hasta el final
    for (let i = 0; i < 42; i++) {
      const dist = Math.sqrt(rand()) * r * 0.85;
      const ang = rand() * Math.PI * 2;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: r * (0.4 + rand() * 1.3),
        vy: -r * (0.45 + rand() * 1.25),
        size: 1.6 + rand() * 3.4,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: rand() * 0.55,
        life: 0.95 + rand() * 1.0,
        color: sparkColors[Math.floor(rand() * sparkColors.length)],
        alpha: 0.9,
        gravity: -12,
        drag: 0.85,
        bounces: 0,
        additive: true,
        trailFactor: 0.11,
        kind: 'dust_spark'
      });
    }
  } else if (event.type === 'incinerate') {
    const flameColors = [0xffffff, 0xfef08a, 0xfde047, 0xfb923c, 0xf97316, 0xef4444];
    const smokeColors = [0x0f172a, 0x1e293b, 0x334155];

    // 1. Llamaradas y lenguas de fuego (aditivas)
    for (let i = 0; i < 40; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * r * 0.7;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: Math.cos(ang) * r * (0.5 + rand() * 1.8),
        vy: -r * (1.2 + rand() * 2.5),
        size: 4 + rand() * 9.5,
        length: 1.5,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: rand() * 0.16,
        life: 0.55 + rand() * 0.55,
        color: flameColors[Math.floor(rand() * flameColors.length)],
        alpha: 0.9,
        gravity: -40,
        drag: 1.6,
        bounces: 0,
        additive: true,
        trailFactor: 0.12,
        kind: 'flame'
      });
    }

    // 2. Brasas ardientes con estela que suben y flotan durante toda la fase final
    for (let i = 0; i < 65; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * r * 0.9;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: Math.cos(ang) * r * (0.55 + rand() * 2.1),
        vy: -r * (0.75 + rand() * 2.0),
        size: 1.5 + rand() * 3.6,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: rand() * 0.45,
        life: 1.05 + rand() * 1.0,
        color: flameColors[Math.floor(rand() * flameColors.length)],
        alpha: 0.95,
        gravity: -18,
        drag: 1.1,
        bounces: 0,
        additive: true,
        trailFactor: 0.14,
        kind: 'ember'
      });
    }

    // 3. Columnas de humo oscuro denso
    for (let i = 0; i < 30; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * r * 0.65;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: (rand() - 0.5) * r * 0.9,
        vy: -r * (0.45 + rand() * 0.95),
        size: r * (0.2 + rand() * 0.34),
        length: 1,
        angle: 0,
        spin: 0,
        delay: 0.12 + rand() * 0.55,
        life: 1.1 + rand() * 0.9,
        color: smokeColors[Math.floor(rand() * smokeColors.length)],
        alpha: 0.62,
        gravity: -10,
        drag: 0.9,
        bounces: 0,
        additive: false,
        trailFactor: 0,
        kind: 'smoke'
      });
    }
  } else if (event.type === 'spectral_fade') {
    const wispColors = [0xe0f2fe, 0x38bdf8, 0x22d3ee, 0x818cf8, 0xa855f7, 0xc084fc];

    // 1. Espiral ascendente de volutas espectrales con estela curva (aditivas)
    for (let i = 0; i < 72; i++) {
      const startOrbitAngle = rand() * Math.PI * 2;
      const startOrbitRadius = r * (0.18 + rand() * 0.9);
      particles.push({
        x: Math.cos(startOrbitAngle) * startOrbitRadius,
        y: Math.sin(startOrbitAngle) * startOrbitRadius,
        vx: 0,
        vy: -r * (0.55 + rand() * 1.45),
        size: 2.0 + rand() * 5.2,
        length: 1,
        angle: 0,
        spin: 0,
        delay: rand() * 0.4,
        life: 1.1 + rand() * 0.95,
        color: wispColors[Math.floor(rand() * wispColors.length)],
        alpha: 0.9,
        gravity: -12,
        drag: 0.8,
        bounces: 0,
        additive: true,
        trailFactor: 0.16,
        kind: 'wisp',
        orbitRadius: startOrbitRadius,
        orbitAngle: startOrbitAngle,
        orbitSpeed: (3.0 + rand() * 4.2) * (i % 2 === 0 ? 1 : -1)
      });
    }

    // 2. Cintas / destellos de niebla espectral flotando hasta el final
    for (let i = 0; i < 55; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * r * 1.05;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: Math.cos(ang) * r * (0.25 + rand() * 0.85),
        vy: -r * (0.35 + rand() * 1.1),
        size: 2.4 + rand() * 6.5,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: 0,
        delay: 0.06 + rand() * 0.55,
        life: 1.15 + rand() * 0.95,
        color: wispColors[Math.floor(rand() * wispColors.length)],
        alpha: 0.55 + rand() * 0.35,
        gravity: -15,
        drag: 1.0,
        bounces: 0,
        additive: true,
        trailFactor: 0.12,
        kind: 'soul_ribbon'
      });
    }
  }

  return particles;
}

export function computeDyingTokenFade(type: DeathCinematicType, progress: number): number {
  const p = Math.max(0, Math.min(1, progress));
  // Durante la fase de anticipación (primer ~16%) el token permanece visible mientras tiembla y se encoge
  if (p < 0.16) return 1;
  const postP = (p - 0.16) / 0.84;

  if (type === 'blood_explosion' || type === 'bone_explosion') {
    return Math.max(0, 1 - postP / 0.12);
  }
  if (type === 'incinerate') {
    return Math.max(0, 1 - postP / 0.3);
  }
  // turn_to_dust & spectral_fade: desintegración progresiva
  return Math.max(0, 1 - postP / 0.58);
}

export class DeathCinematicsLayer extends Container {
  private isMaster: boolean;
  private instances = new Map<string, ActiveDeathInstance>();
  private playedIds = new Set<string>();

  constructor(isMaster: boolean) {
    super();
    this.isMaster = isMaster;
  }

  public getActiveCount(): number {
    return this.instances.size;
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

      const root = new Container();
      root.x = ev.x;
      root.y = ev.y;

      const decalGfx = new Graphics();
      const baseGfx = new Graphics();
      const glowGfx = new Graphics();
      glowGfx.blendMode = 'add';

      root.addChild(decalGfx);
      root.addChild(baseGfx);
      root.addChild(glowGfx);
      this.addChild(root);

      const inst: ActiveDeathInstance = {
        event: ev,
        root,
        decalGfx,
        baseGfx,
        glowGfx,
        elapsedSec: elapsedMs / 1000,
        durationSec: Math.max(0.2, ev.durationMs / 1000),
        particles: buildDeathParticles(ev),
        splatters: buildFloorSplatters(ev)
      };

      this.instances.set(ev.id, inst);
      this.drawInstance(inst);
    }
  }

  public tick(deltaSec: number, tokensLayer?: TokensLayer | null): void {
    if (this.instances.size === 0) return;

    const dt = Math.max(0, Math.min(0.1, deltaSec));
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

      if (tokensLayer) {
        const metrics = getDeathPhaseMetrics(inst.elapsedSec, inst.durationSec);
        const fade = computeDyingTokenFade(inst.event.type, progress);
        tokensLayer.applyDeathFade(inst.event.entityId, fade);

        if (metrics.phase === 'anticipation') {
          const ap = metrics.anticipationProgress;
          const jitterAmp = (2.5 + ap * 6.5);
          const ox = Math.sin(inst.elapsedSec * 92) * jitterAmp;
          const oy = Math.cos(inst.elapsedSec * 79 + 1.1) * jitterAmp;
          // Se encoge suavemente (1.0 -> 0.82) y se ilumina con el color del efecto
          const scaleMult = 1 - ap * 0.18;
          tokensLayer.applyDeathAnticipation(inst.event.entityId, {
            offsetX: ox,
            offsetY: oy,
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
        if (inst.root.parent) {
          inst.root.parent.removeChild(inst.root);
        }
        inst.root.destroy({ children: true });
        this.instances.delete(id);
        this.rememberPlayedId(id);
      }
    }
  }

  private rememberPlayedId(id: string): void {
    this.playedIds.add(id);
    if (this.playedIds.size > 120) {
      const first = this.playedIds.values().next().value;
      if (first) this.playedIds.delete(first);
    }
  }

  private drawInstance(inst: ActiveDeathInstance): void {
    const { decalGfx, baseGfx, glowGfx, event, elapsedSec, durationSec, particles, splatters } = inst;
    const metrics = getDeathPhaseMetrics(elapsedSec, durationSec);
    const r = Math.max(22, event.radius || 38);
    const colors = ACCENT_COLORS[event.type];

    decalGfx.clear();
    baseGfx.clear();
    glowGfx.clear();

    // ── FASE 1: ANTICIPACIÓN (~0.4 s) ──────────────────────────────────────
    if (metrics.phase === 'anticipation') {
      const ap = metrics.anticipationProgress;
      // Halo creciente + anillo de energía que se contrae hacia el token antes de estallar
      const pulse = 0.85 + Math.sin(elapsedSec * 40) * 0.15;
      glowGfx.circle(0, 0, r * (0.65 + ap * 0.45) * pulse);
      glowGfx.fill({ color: colors.main, alpha: 0.18 + ap * 0.45 });

      glowGfx.circle(0, 0, r * (0.35 + ap * 0.25));
      glowGfx.fill({ color: colors.bright, alpha: ap * 0.55 });

      // Anillo de carga contrayéndose
      const chargeR = r * (1.75 - ap * 1.15);
      glowGfx.circle(0, 0, Math.max(6, chargeR));
      glowGfx.stroke({ color: colors.bright, width: 2 + ap * 3.5, alpha: 0.25 + ap * 0.7 });
      return;
    }

    // ── FUNDIDO SUAVE DEL RASTRO EN EL SUELO (impacto -> final) ────────────
    const tImp = metrics.impactElapsed;
    if (event.leaveDecal !== false && tImp > 0.06) {
      const decalAlpha = Math.min(1, (tImp - 0.06) / 0.85);
      for (let i = 0; i < splatters.length; i++) {
        const sp = splatters[i];
        const grow = 0.55 + Math.min(1, tImp / 0.45) * 0.45;
        decalGfx.ellipse(sp.x, sp.y, sp.rx * grow, sp.ry * grow);
        decalGfx.fill({ color: sp.color, alpha: sp.alpha * decalAlpha * 0.85 });
      }
    }

    // ── FASE 2: IMPACTO (fogonazo brillante + doble onda expansiva) ────────
    if (tImp < 0.75) {
      const flashP = Math.min(1, tImp / 0.35);
      // Fogonazo blanco-caliente inicial (aditivo)
      if (flashP < 1) {
        const easeOut = 1 - Math.pow(1 - flashP, 3);
        const coreR = r * (0.45 + easeOut * 1.65);
        glowGfx.circle(0, 0, coreR);
        glowGfx.fill({ color: colors.main, alpha: (1 - flashP) * 0.75 });
        glowGfx.circle(0, 0, coreR * 0.58);
        glowGfx.fill({ color: 0xffffff, alpha: (1 - flashP) * 0.92 });
      }

      // Onda expansiva principal en anillo
      const ring1P = Math.min(1, tImp / 0.62);
      const ring1Ease = 1 - Math.pow(1 - ring1P, 2.5);
      const ring1R = r * (0.35 + ring1Ease * 2.65);
      glowGfx.circle(0, 0, ring1R);
      glowGfx.stroke({
        color: colors.bright,
        width: Math.max(1.5, 7 * (1 - ring1P)),
        alpha: (1 - ring1P) * 0.92
      });

      // Segunda onda armónica más suave
      if (tImp > 0.07) {
        const ring2P = Math.min(1, (tImp - 0.07) / 0.65);
        const ring2Ease = 1 - Math.pow(1 - ring2P, 2.2);
        const ring2R = r * (0.25 + ring2Ease * 2.15);
        glowGfx.circle(0, 0, ring2R);
        glowGfx.stroke({
          color: colors.main,
          width: Math.max(1, 4.5 * (1 - ring2P)),
          alpha: (1 - ring2P) * 0.75
        });
      }
    }

    // Detalle característico extra por tipo durante impacto/final
    if (event.type === 'turn_to_dust' && tImp < 0.85) {
      // Línea brillante de desintegración barriendo de arriba a abajo
      const sweepP = tImp / 0.85;
      const sweepY = -r + sweepP * r * 2;
      glowGfx.moveTo(-r * 0.95, sweepY);
      glowGfx.lineTo(r * 0.95, sweepY);
      glowGfx.stroke({ color: 0xfef3c7, width: 3.5 * (1 - sweepP * 0.5), alpha: (1 - sweepP) * 0.85 });
    } else if (event.type === 'spectral_fade') {
      // Vórtice de anillos espectrales ascendiendo
      const vortexP = Math.min(1, tImp / Math.max(0.2, durationSec - metrics.anticipationDuration));
      for (let k = 0; k < 3; k++) {
        const lift = -vortexP * r * (0.55 + k * 0.35);
        const radX = r * (0.5 + vortexP * (1.1 + k * 0.3));
        const radY = radX * 0.48;
        glowGfx.ellipse(0, lift, radX, radY);
        glowGfx.stroke({
          color: k % 2 === 0 ? 0x38bdf8 : 0xa855f7,
          width: Math.max(1, 2.8 * (1 - vortexP)),
          alpha: (1 - vortexP) * 0.7
        });
      }
    } else if (event.type === 'incinerate' && tImp < 1.2) {
      // Resplandor de brasas en el suelo
      const glowP = tImp / 1.2;
      glowGfx.circle(0, 0, r * (0.95 - glowP * 0.2));
      glowGfx.fill({ color: 0xf97316, alpha: (1 - glowP) * 0.38 });
    }

    // ── PARTÍCULAS (estelas, gravedad, rebotes, modo aditivo + normal) ─────
    for (let i = 0; i < particles.length; i++) {
      const pt = particles[i];
      const localT = tImp - pt.delay;
      if (localT < 0 || localT > pt.life) continue;
      const lp = localT / pt.life; // 0..1

      const targetGfx = pt.additive ? glowGfx : baseGfx;

      if (pt.kind === 'wisp') {
        const orbAng = (pt.orbitAngle ?? 0) + (pt.orbitSpeed ?? 3.5) * localT;
        const orbRad = (pt.orbitRadius ?? r * 0.55) * (1 - lp * 0.45);
        const px = Math.cos(orbAng) * orbRad;
        const py = Math.sin(orbAng) * orbRad * 0.52 + pt.vy * localT;
        const prevT = Math.max(0, localT - 0.08);
        const prevAng = (pt.orbitAngle ?? 0) + (pt.orbitSpeed ?? 3.5) * prevT;
        const prevRad = (pt.orbitRadius ?? r * 0.55) * (1 - (prevT / pt.life) * 0.45);
        const prevX = Math.cos(prevAng) * prevRad;
        const prevY = Math.sin(prevAng) * prevRad * 0.52 + pt.vy * prevT;

        const alpha = pt.alpha * Math.sin(Math.min(1, lp * 3) * (Math.PI / 2)) * (1 - lp);
        const rad = pt.size * (1 - lp * 0.35);

        // Estela curva aditiva
        glowGfx.moveTo(prevX, prevY);
        glowGfx.lineTo(px, py);
        glowGfx.stroke({ color: pt.color, width: Math.max(1, rad * 0.9), cap: 'round', alpha: alpha * 0.6 });

        glowGfx.circle(px, py, rad * 1.9);
        glowGfx.fill({ color: pt.color, alpha: alpha * 0.28 });
        glowGfx.circle(px, py, rad);
        glowGfx.fill({ color: pt.color, alpha });
        continue;
      }

      // Física con arrastre exponencial, gravedad y rebotes
      const k = Math.max(0.25, pt.drag);
      const dragTerm = (1 - Math.exp(-k * localT)) / k;
      const sway =
        pt.kind === 'dust_mote' || pt.kind === 'dust_spark' || pt.kind === 'ember' || pt.kind === 'soul_ribbon'
          ? Math.sin(localT * 7.5 + pt.angle + i) * (6 + lp * 8)
          : 0;

      const bounceAmp =
        pt.bounces > 0
          ? Math.abs(Math.sin(localT * (6.5 + pt.bounces * 1.4) + (pt.bouncePhase ?? 0))) *
            Math.pow(1 - lp, 1.35) *
            (pt.kind === 'skull' ? 22 : 14)
          : 0;

      const px = pt.x + pt.vx * dragTerm + sway;
      const py = pt.y + pt.vy * dragTerm + 0.5 * pt.gravity * localT * localT - bounceAmp;

      // Posición previa para estela
      let prevX = px;
      let prevY = py;
      if (pt.trailFactor > 0) {
        const prevT = Math.max(0, localT - pt.trailFactor);
        const prevDrag = (1 - Math.exp(-k * prevT)) / k;
        prevX = pt.x + pt.vx * prevDrag + sway * 0.85;
        prevY = pt.y + pt.vy * prevDrag + 0.5 * pt.gravity * prevT * prevT - bounceAmp * 0.7;
      }

      const fadeAlpha =
        pt.kind === 'smoke' || pt.kind === 'blood_mist' || pt.kind === 'soul_ribbon'
          ? pt.alpha * Math.sin(Math.min(1, lp * 2.5) * (Math.PI / 2)) * (1 - lp)
          : pt.alpha * (1 - lp * lp);

      if (pt.kind === 'blood_jet' || pt.kind === 'blood_drop') {
        const rad = pt.size * (1 - lp * 0.35);
        // Estela de chorro
        if (pt.trailFactor > 0) {
          baseGfx.moveTo(prevX, prevY);
          baseGfx.lineTo(px, py);
          baseGfx.stroke({ color: pt.color, width: Math.max(1.2, rad * 1.1), cap: 'round', alpha: fadeAlpha * 0.7 });
          if (pt.glowColor) {
            glowGfx.moveTo(prevX, prevY);
            glowGfx.lineTo(px, py);
            glowGfx.stroke({ color: pt.glowColor, width: Math.max(1, rad * 0.6), cap: 'round', alpha: fadeAlpha * 0.45 });
          }
        }
        baseGfx.ellipse(px, py, rad * pt.length, rad);
        baseGfx.fill({ color: pt.color, alpha: fadeAlpha });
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
          glowGfx.stroke({ color: 0xe2e8f0, width: Math.max(1, pt.size * 0.5), cap: 'round', alpha: alpha * 0.35 });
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

        // Halo sutil mientras vuela
        if (lp < 0.55) {
          glowGfx.circle(px, py, sr * 1.45);
          glowGfx.fill({ color: 0xe0f2fe, alpha: (1 - lp / 0.55) * 0.28 });
        }
        baseGfx.circle(px, py, sr);
        baseGfx.fill({ color: pt.color, alpha });
        baseGfx.stroke({ color: 0x334155, width: 1.8, alpha: alpha * 0.85 });
        baseGfx.roundRect(px - sr * 0.52, py + sr * 0.45, sr * 1.04, sr * 0.56, 2);
        baseGfx.fill({ color: pt.color, alpha });
        baseGfx.circle(px - sr * 0.34, py - sr * 0.05, sr * 0.24);
        baseGfx.circle(px + sr * 0.34, py - sr * 0.05, sr * 0.24);
        baseGfx.fill({ color: 0x0f172a, alpha });
      } else if (pt.kind === 'flame' || pt.kind === 'ember' || pt.kind === 'dust_spark' || pt.kind === 'bone_dust') {
        const rad = pt.size * (pt.kind === 'flame' ? 1 - lp * 0.45 : 1 - lp * 0.4);
        if (pt.trailFactor > 0) {
          glowGfx.moveTo(prevX, prevY);
          glowGfx.lineTo(px, py);
          glowGfx.stroke({ color: pt.color, width: Math.max(1, rad * 0.85), cap: 'round', alpha: fadeAlpha * 0.55 });
        }
        glowGfx.circle(px, py, rad * 1.75);
        glowGfx.fill({ color: pt.color, alpha: fadeAlpha * 0.28 });
        glowGfx.circle(px, py, rad);
        glowGfx.fill({ color: pt.color, alpha: fadeAlpha });
      } else if (pt.kind === 'smoke' || pt.kind === 'blood_mist' || pt.kind === 'soul_ribbon') {
        const rad = pt.size * (0.75 + lp * 1.35);
        if (pt.trailFactor > 0 && pt.additive) {
          glowGfx.moveTo(prevX, prevY);
          glowGfx.lineTo(px, py);
          glowGfx.stroke({ color: pt.color, width: Math.max(1.2, rad * 0.5), cap: 'round', alpha: fadeAlpha * 0.45 });
        }
        targetGfx.circle(px, py, rad);
        targetGfx.fill({ color: pt.color, alpha: fadeAlpha });
      } else if (pt.kind === 'dust_mote') {
        const rad = pt.size * (0.7 + lp * 0.75);
        if (pt.trailFactor > 0) {
          baseGfx.moveTo(prevX, prevY);
          baseGfx.lineTo(px, py);
          baseGfx.stroke({ color: pt.color, width: Math.max(1, rad * 0.7), cap: 'round', alpha: fadeAlpha * 0.4 });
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
      if (inst.root.parent) {
        inst.root.parent.removeChild(inst.root);
      }
      inst.root.destroy({ children: true });
    }
    this.instances.clear();
  }
}
