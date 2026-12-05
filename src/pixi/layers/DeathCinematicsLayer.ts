import { Container, Graphics } from 'pixi.js';
import type { DeathAnimationEvent, DeathCinematicType } from '../../types/game';
import type { TokensLayer } from './TokensLayer';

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
  alpha: number;
  kind: 'drop' | 'bone' | 'skull' | 'dust' | 'ember' | 'smoke' | 'wisp';
  orbitRadius?: number;
  orbitAngle?: number;
  orbitSpeed?: number;
  bouncePhase?: number;
}

interface ActiveDeathInstance {
  event: DeathAnimationEvent;
  gfx: Graphics;
  elapsedSec: number;
  durationSec: number;
  particles: Particle[];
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

function buildParticles(event: DeathAnimationEvent): Particle[] {
  const rand = createSeededRandom(event.id);
  const r = Math.max(20, event.radius || 38);
  const particles: Particle[] = [];

  if (event.type === 'blood_explosion') {
    const colors = [0x991b1b, 0xb91c1c, 0xdc2626, 0xef4444, 0x7f1d1d];
    for (let i = 0; i < 48; i++) {
      const ang = rand() * Math.PI * 2;
      const speed = r * (1.2 + rand() * 3.4);
      const startDist = rand() * r * 0.35;
      particles.push({
        x: Math.cos(ang) * startDist,
        y: Math.sin(ang) * startDist,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        size: 2.2 + rand() * 5.2,
        length: 1.3 + rand() * 1.1,
        angle: ang,
        spin: 0,
        delay: rand() * 0.08,
        life: 0.65 + rand() * 0.65,
        color: colors[Math.floor(rand() * colors.length)],
        alpha: 0.85 + rand() * 0.15,
        kind: 'drop'
      });
    }
  } else if (event.type === 'bone_explosion') {
    const boneColors = [0xf8fafc, 0xe2e8f0, 0xcbd5e1, 0xf1f5f9];
    // Calavera estilizada central saliendo despedida
    const skullAng = -Math.PI / 2 + (rand() - 0.5) * 0.9;
    particles.push({
      x: 0,
      y: 0,
      vx: Math.cos(skullAng) * r * 1.15,
      vy: Math.sin(skullAng) * r * 1.6,
      size: Math.max(9, r * 0.28),
      length: 1,
      angle: (rand() - 0.5) * 0.5,
      spin: (rand() > 0.5 ? 1 : -1) * (3.2 + rand() * 2.5),
      delay: 0,
      life: 1.2,
      color: 0xf8fafc,
      alpha: 1,
      kind: 'skull',
      bouncePhase: rand() * Math.PI
    });

    for (let i = 0; i < 28; i++) {
      const ang = rand() * Math.PI * 2;
      const speed = r * (1.1 + rand() * 2.9);
      particles.push({
        x: (rand() - 0.5) * r * 0.4,
        y: (rand() - 0.5) * r * 0.4,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed - r * 0.35,
        size: 2.2 + rand() * 2.4,
        length: 7 + rand() * 11,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 14,
        delay: rand() * 0.08,
        life: 0.8 + rand() * 0.55,
        color: boneColors[Math.floor(rand() * boneColors.length)],
        alpha: 0.95,
        kind: 'bone',
        bouncePhase: rand() * Math.PI
      });
    }
  } else if (event.type === 'turn_to_dust') {
    const dustColors = [0xd6d3d1, 0xa8a29e, 0x78716c, 0xe7e5e4, 0x57534e];
    for (let i = 0; i < 72; i++) {
      const dist = Math.sqrt(rand()) * r * 0.9;
      const ang = rand() * Math.PI * 2;
      const startX = Math.cos(ang) * dist;
      const startY = Math.sin(ang) * dist;
      // Desprendimiento progresivo de arriba hacia abajo / bordes al centro
      const delay = Math.max(0, Math.min(0.55, ((startY + r) / (2 * r)) * 0.4 + rand() * 0.2));
      particles.push({
        x: startX,
        y: startY,
        vx: r * (0.45 + rand() * 0.95),
        vy: -r * (0.5 + rand() * 1.1),
        size: 1.8 + rand() * 3.8,
        length: 1,
        angle: rand() * Math.PI * 2,
        spin: (rand() - 0.5) * 4,
        delay,
        life: 0.75 + rand() * 0.55,
        color: dustColors[Math.floor(rand() * dustColors.length)],
        alpha: 0.8 + rand() * 0.2,
        kind: 'dust'
      });
    }
  } else if (event.type === 'incinerate') {
    const emberColors = [0xfef08a, 0xfde047, 0xfb923c, 0xf97316, 0xef4444];
    for (let i = 0; i < 44; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * r * 0.75;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: Math.cos(ang) * r * (0.4 + rand() * 1.4),
        vy: -r * (0.8 + rand() * 2.1),
        size: 2.0 + rand() * 4.2,
        length: 1,
        angle: 0,
        spin: 0,
        delay: rand() * 0.25,
        life: 0.6 + rand() * 0.65,
        color: emberColors[Math.floor(rand() * emberColors.length)],
        alpha: 0.95,
        kind: 'ember'
      });
    }
    const smokeColors = [0x1e293b, 0x334155, 0x0f172a];
    for (let i = 0; i < 18; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * r * 0.5;
      particles.push({
        x: Math.cos(ang) * dist,
        y: Math.sin(ang) * dist,
        vx: (rand() - 0.5) * r * 0.7,
        vy: -r * (0.5 + rand() * 0.9),
        size: r * (0.2 + rand() * 0.25),
        length: 1,
        angle: 0,
        spin: 0,
        delay: 0.18 + rand() * 0.35,
        life: 0.7 + rand() * 0.45,
        color: smokeColors[Math.floor(rand() * smokeColors.length)],
        alpha: 0.55,
        kind: 'smoke'
      });
    }
  } else if (event.type === 'spectral_fade') {
    const wispColors = [0x38bdf8, 0x22d3ee, 0x818cf8, 0xa855f7, 0xc084fc];
    for (let i = 0; i < 44; i++) {
      const startOrbitAngle = rand() * Math.PI * 2;
      const startOrbitRadius = r * (0.2 + rand() * 0.75);
      particles.push({
        x: Math.cos(startOrbitAngle) * startOrbitRadius,
        y: Math.sin(startOrbitAngle) * startOrbitRadius,
        vx: 0,
        vy: -r * (0.65 + rand() * 1.25),
        size: 2.5 + rand() * 4.5,
        length: 1,
        angle: 0,
        spin: 0,
        delay: rand() * 0.25,
        life: 0.8 + rand() * 0.55,
        color: wispColors[Math.floor(rand() * wispColors.length)],
        alpha: 0.85,
        kind: 'wisp',
        orbitRadius: startOrbitRadius,
        orbitAngle: startOrbitAngle,
        orbitSpeed: (2.8 + rand() * 3.4) * (i % 2 === 0 ? 1 : -1)
      });
    }
  }

  return particles;
}

export function computeDyingTokenFade(type: DeathCinematicType, progress: number): number {
  const p = Math.max(0, Math.min(1, progress));
  if (type === 'blood_explosion' || type === 'bone_explosion') {
    return Math.max(0, 1 - p / 0.22);
  }
  if (type === 'incinerate') {
    if (p < 0.12) return 1;
    return Math.max(0, 1 - (p - 0.12) / 0.42);
  }
  // turn_to_dust & spectral_fade: desvanecimiento gradual
  return Math.max(0, 1 - p / 0.72);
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

      const gfx = new Graphics();
      gfx.x = ev.x;
      gfx.y = ev.y;
      this.addChild(gfx);

      const inst: ActiveDeathInstance = {
        event: ev,
        gfx,
        elapsedSec: elapsedMs / 1000,
        durationSec: Math.max(0.2, ev.durationMs / 1000),
        particles: buildParticles(ev)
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
        const fade = computeDyingTokenFade(inst.event.type, progress);
        tokensLayer.applyDeathFade(inst.event.entityId, fade);
      }

      this.drawInstance(inst);
    }

    for (const id of finished) {
      const inst = this.instances.get(id);
      if (inst) {
        if (inst.gfx.parent) {
          inst.gfx.parent.removeChild(inst.gfx);
        }
        inst.gfx.destroy();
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
    const { gfx, event, elapsedSec, durationSec, particles } = inst;
    const p = Math.max(0, Math.min(1, elapsedSec / durationSec));
    const r = Math.max(20, event.radius || 38);

    gfx.clear();

    // Efectos de onda/fogonazo central según tipo
    if (event.type === 'blood_explosion') {
      if (p < 0.45) {
        const ringP = p / 0.45;
        const ringRadius = r * (0.35 + ringP * 1.9);
        const ringAlpha = (1 - ringP) * 0.75;
        gfx.circle(0, 0, ringRadius);
        gfx.stroke({ color: 0xef4444, width: Math.max(1.5, 5 * (1 - ringP)), alpha: ringAlpha });
        gfx.circle(0, 0, r * (0.65 + ringP * 0.6));
        gfx.fill({ color: 0x991b1b, alpha: (1 - ringP) * 0.4 });
      }
    } else if (event.type === 'bone_explosion') {
      if (p < 0.35) {
        const ringP = p / 0.35;
        gfx.circle(0, 0, r * (0.3 + ringP * 1.6));
        gfx.stroke({ color: 0xe2e8f0, width: Math.max(1.5, 4 * (1 - ringP)), alpha: (1 - ringP) * 0.65 });
      }
    } else if (event.type === 'incinerate') {
      if (p < 0.5) {
        const flashP = p / 0.5;
        const flashR = r * (0.4 + Math.sin(flashP * Math.PI) * 1.45);
        gfx.circle(0, 0, flashR);
        gfx.fill({ color: 0xf97316, alpha: (1 - flashP) * 0.5 });
        gfx.circle(0, 0, flashR * 0.6);
        gfx.fill({ color: 0xfef08a, alpha: (1 - flashP) * 0.75 });
      }
    } else if (event.type === 'spectral_fade') {
      const ringP = Math.min(1, p / 0.75);
      gfx.circle(0, -p * r * 0.5, r * (0.45 + ringP * 1.25));
      gfx.stroke({ color: 0x38bdf8, width: 2.5, alpha: (1 - ringP) * 0.65 });
      gfx.circle(0, -p * r * 0.8, r * (0.25 + ringP * 0.85));
      gfx.stroke({ color: 0xa855f7, width: 2, alpha: (1 - ringP) * 0.55 });
    }

    // Dibujar partículas
    for (let i = 0; i < particles.length; i++) {
      const pt = particles[i];
      const localT = elapsedSec - pt.delay;
      if (localT < 0 || localT > pt.life) continue;
      const lp = localT / pt.life; // 0..1

      if (pt.kind === 'drop') {
        // Desaceleración exponencial + leve caída
        const drag = 1 - Math.exp(-3.2 * localT);
        const px = pt.x + (pt.vx / 3.2) * drag;
        const py = pt.y + (pt.vy / 3.2) * drag + 16 * localT * localT;
        const alpha = pt.alpha * (1 - lp * lp);
        const rad = pt.size * (1 - lp * 0.35);
        gfx.ellipse(px, py, rad * pt.length, rad);
        gfx.fill({ color: pt.color, alpha });
      } else if (pt.kind === 'bone') {
        const drag = 1 - Math.exp(-2.1 * localT);
        const px = pt.x + (pt.vx / 2.1) * drag;
        const bounce = Math.abs(Math.sin(localT * 7.5 + (pt.bouncePhase ?? 0))) * (1 - lp) * 14;
        const py = pt.y + (pt.vy / 2.1) * drag + 48 * localT * localT - bounce;
        const rot = pt.angle + pt.spin * localT;
        const alpha = pt.alpha * (lp > 0.7 ? 1 - (lp - 0.7) / 0.3 : 1);
        const halfL = pt.length * 0.5;
        const cosR = Math.cos(rot);
        const sinR = Math.sin(rot);
        const x1 = px - cosR * halfL;
        const y1 = py - sinR * halfL;
        const x2 = px + cosR * halfL;
        const y2 = py + sinR * halfL;

        gfx.moveTo(x1, y1);
        gfx.lineTo(x2, y2);
        gfx.stroke({ color: pt.color, width: pt.size, cap: 'round', alpha });
        gfx.circle(x1, y1, pt.size * 0.75);
        gfx.fill({ color: pt.color, alpha });
        gfx.circle(x2, y2, pt.size * 0.75);
        gfx.fill({ color: pt.color, alpha });
      } else if (pt.kind === 'skull') {
        const drag = 1 - Math.exp(-1.9 * localT);
        const px = pt.x + (pt.vx / 1.9) * drag;
        const bounce = Math.abs(Math.sin(localT * 6.0)) * (1 - lp) * 18;
        const py = pt.y + (pt.vy / 1.9) * drag + 65 * localT * localT - bounce;
        const alpha = lp > 0.68 ? 1 - (lp - 0.68) / 0.32 : 1;
        const sr = pt.size;

        // Cráneo
        gfx.circle(px, py, sr);
        gfx.fill({ color: pt.color, alpha });
        gfx.stroke({ color: 0x334155, width: 1.5, alpha: alpha * 0.8 });
        // Mandíbula
        gfx.roundRect(px - sr * 0.52, py + sr * 0.45, sr * 1.04, sr * 0.55, 2);
        gfx.fill({ color: pt.color, alpha });
        // Cuencas oculares
        gfx.circle(px - sr * 0.34, py - sr * 0.05, sr * 0.24);
        gfx.circle(px + sr * 0.34, py - sr * 0.05, sr * 0.24);
        gfx.fill({ color: 0x0f172a, alpha });
      } else if (pt.kind === 'dust') {
        const drift = Math.sin(localT * 6 + pt.angle) * 8;
        const px = pt.x + pt.vx * localT + drift;
        const py = pt.y + pt.vy * localT;
        const alpha = pt.alpha * Math.sin(Math.min(1, lp * 2.5) * (Math.PI / 2)) * (1 - lp);
        const rad = pt.size * (0.7 + lp * 0.8);
        gfx.circle(px, py, rad);
        gfx.fill({ color: pt.color, alpha });
      } else if (pt.kind === 'ember') {
        const sway = Math.sin(localT * 10 + i) * 7;
        const px = pt.x + pt.vx * localT * 0.7 + sway;
        const py = pt.y + pt.vy * localT;
        const alpha = pt.alpha * (1 - lp);
        const rad = pt.size * (1 - lp * 0.5);
        gfx.circle(px, py, rad);
        gfx.fill({ color: pt.color, alpha });
      } else if (pt.kind === 'smoke') {
        const px = pt.x + pt.vx * localT;
        const py = pt.y + pt.vy * localT;
        const alpha = pt.alpha * Math.sin(lp * Math.PI);
        const rad = pt.size * (0.7 + lp * 1.25);
        gfx.circle(px, py, rad);
        gfx.fill({ color: pt.color, alpha });
      } else if (pt.kind === 'wisp') {
        const orbAng = (pt.orbitAngle ?? 0) + (pt.orbitSpeed ?? 3) * localT;
        const orbRad = (pt.orbitRadius ?? r * 0.5) * (1 - lp * 0.55);
        const px = Math.cos(orbAng) * orbRad;
        const py = Math.sin(orbAng) * orbRad * 0.55 + pt.vy * localT;
        const alpha = pt.alpha * Math.sin(lp * Math.PI);
        const rad = pt.size * (1 - lp * 0.35);
        gfx.circle(px, py, rad * 1.6);
        gfx.fill({ color: pt.color, alpha: alpha * 0.3 });
        gfx.circle(px, py, rad);
        gfx.fill({ color: pt.color, alpha });
      }
    }
  }

  public clearAll(tokensLayer?: TokensLayer | null): void {
    for (const inst of this.instances.values()) {
      if (tokensLayer) {
        tokensLayer.clearDeathFade(inst.event.entityId);
      }
      if (inst.gfx.parent) {
        inst.gfx.parent.removeChild(inst.gfx);
      }
      inst.gfx.destroy();
    }
    this.instances.clear();
  }
}
