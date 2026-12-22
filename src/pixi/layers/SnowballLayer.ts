import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { Point2D } from '../../types/entity';
import type { ExploredMultiPolygon } from '../../types/game';
import {
  computePolylineMetrics,
  evaluateSnowballAt,
  isSnowballVisibleToViewer,
  SNOWBALL_SFX,
  type PolylineMetrics,
  type SnowballEvent,
  type SnowballSample
} from '../../modules/effects/snowballEffect';

const SNOWBALL_TEX_SIZE = 128;
const PARTICLE_POOL_SIZE = 32;
const TRAIL_SPAWN_INTERVAL_SEC = 0.045;
const BURST_PARTICLE_COUNT = 16;

interface SnowParticle {
  sprite: Graphics;
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  baseScale: number;
  alpha: number;
}

interface ActiveSnowball {
  event: SnowballEvent;
  metrics: PolylineMetrics;
  root: Container;
  shadow: Graphics;
  body: Sprite | Graphics;
  trailAcc: number;
  burstSpawned: boolean;
  lastSample: SnowballSample | null;
}

let cachedSnowballTexture: Texture | null = null;

/**
 * Genera una única textura procedural de bola de nieve (blanco-azulado con sombreado suave
 * y motas ligeras que se aprecian girar al rodar). Sin imágenes externas ni filtros WebGL.
 */
function getSnowballTexture(): Texture | null {
  if (cachedSnowballTexture) return cachedSnowballTexture;
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = SNOWBALL_TEX_SIZE;
    canvas.height = SNOWBALL_TEX_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const half = SNOWBALL_TEX_SIZE / 2;
    const r = half - 4;

    // 1. Esfera base con gradiente radial blanco-azulado
    const grad = ctx.createRadialGradient(half - r * 0.28, half - r * 0.28, r * 0.1, half, half, r);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.55, '#e8f4fc');
    grad.addColorStop(0.85, '#b8d7ee');
    grad.addColorStop(1, '#82aed1');

    ctx.beginPath();
    ctx.arc(half, half, r, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // 2. Motas y relieves ligeros de nieve compactada para que se note el giro al rodar
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, r - 1, 0, Math.PI * 2);
    ctx.clip();

    const patches: Array<[number, number, number, string]> = [
      [-0.35, -0.15, 0.22, 'rgba(255,255,255,0.72)'],
      [0.28, -0.32, 0.18, 'rgba(165,204,232,0.45)'],
      [0.36, 0.24, 0.24, 'rgba(130,176,212,0.50)'],
      [-0.22, 0.38, 0.20, 'rgba(148,190,224,0.45)'],
      [0.05, 0.04, 0.14, 'rgba(255,255,255,0.55)'],
      [-0.45, 0.18, 0.15, 'rgba(170,210,238,0.42)'],
      [0.12, -0.48, 0.14, 'rgba(255,255,255,0.65)']
    ];
    for (const [px, py, pr, color] of patches) {
      ctx.beginPath();
      ctx.arc(half + px * r, half + py * r, pr * r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }

    // Pequeños cristales/relieves curvos
    ctx.strokeStyle = 'rgba(110, 158, 196, 0.42)';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(half - r * 0.1, half + r * 0.1, r * 0.42, 0.2, 1.35);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(half + r * 0.15, half - r * 0.12, r * 0.34, 3.2, 4.4);
    ctx.stroke();
    ctx.restore();

    // 3. Contorno fino azulado oscuro para buena legibilidad sobre cualquier mapa
    ctx.beginPath();
    ctx.arc(half, half, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(42, 74, 108, 0.72)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    cachedSnowballTexture = Texture.from(canvas);
    return cachedSnowballTexture;
  } catch {
    return null;
  }
}

/**
 * Capa ligera para el efecto efímero «Bola de nieve rodando».
 * - 1 Sprite/Graphics por bola, CERO filtros WebGL, pool fijo de partículas reutilizadas.
 * - También dibuja el trazo provisional de la polilínea cuando el máster está dibujando el camino.
 */
export class SnowballLayer extends Container {
  private isMaster: boolean;
  private onPlaySound?: (soundId: string) => void;
  private playedLaunchIds = new Set<string>();
  private playedImpactIds = new Set<string>();
  private activeSnowballs: ActiveSnowball[] = [];
  private particlesContainer: Container;
  private snowballsContainer: Container;
  private draftGraphics: Graphics;
  private particlePool: SnowParticle[] = [];

  constructor(isMaster: boolean, onPlaySound?: (soundId: string) => void) {
    super();
    this.isMaster = isMaster;
    this.onPlaySound = onPlaySound;
    this.label = 'SnowballLayer';

    this.particlesContainer = new Container();
    this.particlesContainer.label = 'SnowballParticles';
    this.addChild(this.particlesContainer);

    this.snowballsContainer = new Container();
    this.snowballsContainer.label = 'SnowballBodies';
    this.addChild(this.snowballsContainer);

    this.draftGraphics = new Graphics();
    this.draftGraphics.label = 'SnowballDraftPath';
    this.draftGraphics.visible = false;
    this.addChild(this.draftGraphics);

    // Pre-crear el pool de partículas (pocas y baratas, sin asignaciones por frame)
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const g = new Graphics();
      g.circle(0, 0, 4);
      g.fill({ color: 0xeef8ff, alpha: 1 });
      g.visible = false;
      this.particlesContainer.addChild(g);
      this.particlePool.push({
        sprite: g,
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        age: 0,
        life: 0.35,
        baseScale: 1,
        alpha: 0.85
      });
    }
  }

  public trigger(event: SnowballEvent): void {
    if (!event || !Array.isArray(event.path) || event.path.length < 2) return;
    // Evitar duplicados por id
    if (this.activeSnowballs.some((sb) => sb.event.id === event.id)) return;

    const metrics = computePolylineMetrics(event.path);
    if (metrics.totalLength <= 1e-3) return;

    const root = new Container();
    root.label = `Snowball_${event.id}`;

    // Sombra suave debajo de la bola (un simple círculo semitransparente, sin filtros)
    const shadow = new Graphics();
    shadow.ellipse(0, 0, 56, 44);
    shadow.fill({ color: 0x0f172a, alpha: 0.28 });
    root.addChild(shadow);

    const tex = getSnowballTexture();
    let body: Sprite | Graphics;
    if (tex) {
      const sprite = new Sprite(tex);
      sprite.anchor.set(0.5);
      body = sprite;
    } else {
      // Fallback en entornos sin Canvas2D (p.ej. tests headless)
      const g = new Graphics();
      g.circle(0, 0, SNOWBALL_TEX_SIZE / 2 - 4);
      g.fill({ color: 0xe8f4fc, alpha: 1 });
      g.stroke({ color: 0x2a4a6c, width: 2.5, alpha: 0.72 });
      g.circle(-16, -12, 10);
      g.fill({ color: 0xffffff, alpha: 0.75 });
      body = g;
    }
    root.addChild(body);
    root.visible = false;

    this.snowballsContainer.addChild(root);

    this.activeSnowballs.push({
      event,
      metrics,
      root,
      shadow,
      body,
      trailAcc: 0,
      burstSpawned: false,
      lastSample: null
    });

    this.playSoundOnce(this.playedLaunchIds, event.id, SNOWBALL_SFX.launch);
  }

  private playSoundOnce(registry: Set<string>, eventId: string, soundId: string): void {
    if (!this.onPlaySound || !soundId || registry.has(eventId)) return;
    registry.add(eventId);
    try {
      this.onPlaySound(soundId);
    } catch {
      // Nunca romper la animación si el sonido falta o falla
    }
  }

  /**
   * Dibuja la línea provisional del camino mientras el máster hace clic punto a punto.
   */
  public updateDraftPath(points: Point2D[], cursorWorldPos: Point2D | null, gridSize: number): void {
    this.draftGraphics.clear();
    if (!this.isMaster || points.length === 0) {
      this.draftGraphics.visible = false;
      return;
    }

    this.draftGraphics.visible = true;
    const strokeW = Math.max(2, gridSize * 0.055);
    const dotR = Math.max(4, gridSize * 0.085);

    const allPts = cursorWorldPos ? [...points, cursorWorldPos] : points;
    if (allPts.length >= 2) {
      // Halo exterior oscuro para contraste sobre nieve o mapas claros
      this.draftGraphics.moveTo(allPts[0].x, allPts[0].y);
      for (let i = 1; i < allPts.length; i++) {
        this.draftGraphics.lineTo(allPts[i].x, allPts[i].y);
      }
      this.draftGraphics.stroke({ color: 0x0f172a, width: strokeW + 3, alpha: 0.55 });

      // Línea azul hielo brillante
      this.draftGraphics.moveTo(allPts[0].x, allPts[0].y);
      for (let i = 1; i < allPts.length; i++) {
        this.draftGraphics.lineTo(allPts[i].x, allPts[i].y);
      }
      this.draftGraphics.stroke({ color: 0x7dd3fc, width: strokeW, alpha: 0.95 });
    }

    // Nodos confirmados
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      this.draftGraphics.circle(p.x, p.y, i === 0 ? dotR * 1.25 : dotR);
      this.draftGraphics.fill({ color: i === 0 ? 0x38bdf8 : 0xe0f2fe, alpha: 0.95 });
      this.draftGraphics.stroke({ color: 0x0f172a, width: 2, alpha: 0.85 });
    }
  }

  private spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    life: number,
    baseScale: number,
    alpha: number
  ): void {
    for (let i = 0; i < this.particlePool.length; i++) {
      const p = this.particlePool[i];
      if (!p.active) {
        p.active = true;
        p.x = x;
        p.y = y;
        p.vx = vx;
        p.vy = vy;
        p.age = 0;
        p.life = Math.max(0.05, life);
        p.baseScale = baseScale;
        p.alpha = alpha;
        p.sprite.position.set(x, y);
        p.sprite.scale.set(baseScale);
        p.sprite.alpha = alpha;
        p.sprite.visible = true;
        return;
      }
    }
  }

  private spawnBurst(x: number, y: number, radiusPx: number): void {
    for (let i = 0; i < BURST_PARTICLE_COUNT; i++) {
      const angle = (Math.PI * 2 * i) / BURST_PARTICLE_COUNT + (Math.random() - 0.5) * 0.3;
      const speed = radiusPx * (1.2 + Math.random() * 1.8);
      const scale = Math.max(0.55, (radiusPx / 28) * (0.65 + Math.random() * 0.7));
      this.spawnParticle(
        x + Math.cos(angle) * radiusPx * 0.25,
        y + Math.sin(angle) * radiusPx * 0.25,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        0.28 + Math.random() * 0.22,
        scale,
        0.9
      );
    }
  }

  /**
   * Actualiza todas las bolas activas y las partículas del pool.
   * No recalcula geometría pesada: solo actualiza posición, escala y rotación.
   */
  public tick(
    deltaSec: number,
    nowMs: number,
    isPlayerPreview: boolean,
    fogEnabled: boolean,
    visibleRegion?: ExploredMultiPolygon
  ): void {
    const dt = Math.min(0.1, Math.max(0, deltaSec));

    // 1. Actualizar bolas activas
    for (let i = this.activeSnowballs.length - 1; i >= 0; i--) {
      const sb = this.activeSnowballs[i];
      const sample = evaluateSnowballAt(sb.event, nowMs, sb.metrics);
      sb.lastSample = sample;

      if (sample.phase === 'done') {
        this.snowballsContainer.removeChild(sb.root);
        sb.root.destroy({ children: true });
        this.activeSnowballs.splice(i, 1);
        continue;
      }

      const visibleToViewer = isSnowballVisibleToViewer(
        sample.x,
        sample.y,
        this.isMaster,
        isPlayerPreview,
        fogEnabled,
        visibleRegion
      );

      if (sample.phase === 'waiting') {
        sb.root.visible = false;
        continue;
      }

      if (sample.phase === 'rolling') {
        const scale = sample.diameterPx / (SNOWBALL_TEX_SIZE - 8);
        sb.root.position.set(sample.x, sample.y);
        sb.body.scale.set(scale);
        sb.body.rotation = sample.spinRad;
        sb.shadow.scale.set(scale);
        sb.shadow.position.set(sample.radiusPx * 0.14, sample.radiusPx * 0.22);
        sb.root.alpha = 1;
        sb.root.visible = visibleToViewer;

        // Estela corta de partículas de nieve pulverizada (solo si visible)
        if (visibleToViewer) {
          sb.trailAcc += dt;
          while (sb.trailAcc >= TRAIL_SPAWN_INTERVAL_SEC) {
            sb.trailAcc -= TRAIL_SPAWN_INTERVAL_SEC;
            const backX = -Math.cos(sample.angleRad);
            const backY = -Math.sin(sample.angleRad);
            const perpX = -backY;
            const perpY = backX;
            const spread = (Math.random() - 0.5) * sample.radiusPx * 0.9;
            const px = sample.x + backX * sample.radiusPx * 0.55 + perpX * spread;
            const py = sample.y + backY * sample.radiusPx * 0.55 + perpY * spread;
            const driftSpeed = sample.radiusPx * (0.45 + Math.random() * 0.55);
            const pScale = Math.max(0.45, (sample.radiusPx / 32) * (0.5 + Math.random() * 0.6));
            this.spawnParticle(
              px,
              py,
              backX * driftSpeed + perpX * (Math.random() - 0.5) * 18,
              backY * driftSpeed + perpY * (Math.random() - 0.5) * 18,
              0.24 + Math.random() * 0.18,
              pScale,
              0.78
            );
          }
        }
      } else if (sample.phase === 'burst') {
        if (!sb.burstSpawned) {
          sb.burstSpawned = true;
          this.playSoundOnce(this.playedImpactIds, sb.event.id, SNOWBALL_SFX.impact);
          if (visibleToViewer) {
            this.spawnBurst(sample.x, sample.y, sample.radiusPx);
          }
        }
        // La esfera se desvanece rápidamente en los primeros instantes del estallido
        const fade = Math.max(0, 1 - sample.burstProgress * 3.5);
        const popScale = (sample.diameterPx / (SNOWBALL_TEX_SIZE - 8)) * (1 + sample.burstProgress * 0.25);
        sb.root.position.set(sample.x, sample.y);
        sb.body.scale.set(popScale);
        sb.shadow.scale.set(popScale);
        sb.root.alpha = fade;
        sb.root.visible = visibleToViewer && fade > 0.01;
      }
    }

    // 2. Actualizar pool de partículas
    for (let i = 0; i < this.particlePool.length; i++) {
      const p = this.particlePool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      const u = p.age / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.92;
      p.vy *= 0.92;

      const visibleToViewer = isSnowballVisibleToViewer(
        p.x,
        p.y,
        this.isMaster,
        isPlayerPreview,
        fogEnabled,
        visibleRegion
      );

      p.sprite.position.set(p.x, p.y);
      p.sprite.scale.set(p.baseScale * (1 - u * 0.55));
      p.sprite.alpha = p.alpha * (1 - u);
      p.sprite.visible = visibleToViewer;
    }
  }

  public getActiveCount(): number {
    return this.activeSnowballs.length;
  }

  public getActiveSnowballVisibility(id: string): boolean {
    const found = this.activeSnowballs.find((sb) => sb.event.id === id);
    return found ? found.root.visible : false;
  }

  public getActiveSnowballPosition(id: string): Point2D | null {
    const found = this.activeSnowballs.find((sb) => sb.event.id === id);
    return found ? { x: found.root.x, y: found.root.y } : null;
  }

  public clearAll(): void {
    for (const sb of this.activeSnowballs) {
      this.snowballsContainer.removeChild(sb.root);
      sb.root.destroy({ children: true });
    }
    this.activeSnowballs = [];
    for (const p of this.particlePool) {
      p.active = false;
      p.sprite.visible = false;
    }
    this.draftGraphics.clear();
    this.draftGraphics.visible = false;
  }
}
