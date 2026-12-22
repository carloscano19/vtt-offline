import { Container, Graphics, Text, TextStyle } from 'pixi.js';
import type { Point2D } from '../../types/entity';
import {
  evaluateThrowState,
  type EffectAttackEvent,
  type ThrowAttackEvent,
  type ThrowProjectileType
} from '../../modules/effects/effectAttackEvents';
import { formatSquaresEs } from '../../modules/effects/effectZones';

const PREVIEW_LABEL_STYLE = new TextStyle({
  fontFamily: 'system-ui, -apple-system, sans-serif',
  fontSize: 12,
  fontWeight: '700',
  fill: 0xfef08a,
  stroke: { color: 0x020617, width: 3.5 }
});

/**
 * Capa de animaciones efímeras de «Ataques con efecto» (Lanzamiento y Cono)
 * más vistas previas interactivas en el tablero del máster.
 */
export class EffectAttacksLayer extends Container {
  private isMaster: boolean;
  private activeEvents: EffectAttackEvent[] = [];
  private animGfx: Graphics;
  private previewGfx: Graphics;
  private previewLabel: Text;

  constructor(isMaster: boolean) {
    super();
    this.isMaster = isMaster;
    this.animGfx = new Graphics();
    this.previewGfx = new Graphics();
    this.previewLabel = new Text({ text: '', style: PREVIEW_LABEL_STYLE });
    this.previewLabel.anchor.set(0.5, 0.5);
    this.previewLabel.visible = false;

    this.addChild(this.previewGfx);
    this.addChild(this.previewLabel);
    this.addChild(this.animGfx);
  }

  public trigger(event: EffectAttackEvent): void {
    this.activeEvents.push(event);
  }

  public clearAll(): void {
    this.activeEvents = [];
    this.animGfx.clear();
    this.clearPreview();
  }

  public clearPreview(): void {
    this.previewGfx.clear();
    this.previewLabel.visible = false;
  }

  /**
   * Vista previa de «Lanzamiento» en el tablero del máster: línea discontinua,
   * punto de destino y distancia en casillas.
   */
  public setThrowPreview(from: Point2D | null, to: Point2D | null, gridSize: number): void {
    if (!this.isMaster || !from || !to) {
      this.clearPreview();
      return;
    }
    const safeGrid = Math.max(1, Number.isFinite(gridSize) ? gridSize : 70);
    const gfx = this.previewGfx;
    gfx.clear();

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.hypot(dx, dy);
    const distSq = dist / safeGrid;

    // Línea discontinua desde origen a destino
    const dashLen = 10;
    const gapLen = 7;
    const steps = Math.max(1, Math.floor(dist / (dashLen + gapLen)));
    const ux = dist > 1e-3 ? dx / dist : 0;
    const uy = dist > 1e-3 ? dy / dist : 0;
    for (let i = 0; i <= steps; i++) {
      const startD = i * (dashLen + gapLen);
      const endD = Math.min(dist, startD + dashLen);
      if (endD <= startD) break;
      gfx.moveTo(from.x + ux * startD, from.y + uy * startD);
      gfx.lineTo(from.x + ux * endD, from.y + uy * endD);
    }
    gfx.stroke({ width: 2.5, color: 0xfbbf24, alpha: 0.9 });

    // Origen y diana de destino
    gfx.circle(from.x, from.y, 5);
    gfx.fill({ color: 0x38bdf8, alpha: 0.9 });

    gfx.circle(to.x, to.y, 12);
    gfx.stroke({ width: 2, color: 0xfbbf24, alpha: 0.95 });
    gfx.circle(to.x, to.y, 3.5);
    gfx.fill({ color: 0xfbbf24, alpha: 0.95 });

    // Etiqueta de distancia en casillas
    this.previewLabel.text = `${formatSquaresEs(Math.round(distSq * 2) / 2)} casillas`;
    this.previewLabel.x = (from.x + to.x) * 0.5;
    this.previewLabel.y = (from.y + to.y) * 0.5 - 16;
    this.previewLabel.visible = true;
  }

  public tick(nowMs: number = Date.now()): void {
    if (this.activeEvents.length === 0) {
      if (this.animGfx.boundsArea > 0) {
        this.animGfx.clear();
      }
      return;
    }

    const gfx = this.animGfx;
    gfx.clear();

    const remaining: EffectAttackEvent[] = [];
    for (let i = 0; i < this.activeEvents.length; i++) {
      const ev = this.activeEvents[i];
      if (ev.kind === 'throw') {
        const keep = this.renderThrowEvent(gfx, ev, nowMs);
        if (keep) remaining.push(ev);
      }
    }
    this.activeEvents = remaining;
  }

  private renderThrowEvent(gfx: Graphics, ev: ThrowAttackEvent, nowMs: number): boolean {
    const st = evaluateThrowState(ev, nowMs);
    if (st.phase === 'done') return false;

    const unit = Math.max(14, Math.min(28, ev.gridSize * 0.28));

    if (st.phase === 'flying') {
      // Sombra en el suelo siguiendo la trayectoria recta
      gfx.ellipse(st.x, st.y + 4, unit * 0.55, unit * 0.28);
      gfx.fill({ color: 0x020617, alpha: 0.35 });

      // Proyectil en el aire
      const px = st.x;
      const py = st.y + st.arcOffsetY;
      this.drawProjectile(gfx, ev.projectile, px, py, unit, st.rotation);
      return true;
    }

    // Fase de impacto breve: anillo expansivo + destello suave
    const p = st.impactProgress;
    const alpha = Math.max(0, 1 - p);
    const ringR = unit * (0.6 + p * 2.2);
    const impactColor =
      ev.projectile === 'flask' ? 0x4ade80 : ev.projectile === 'box' ? 0xfbbf24 : 0x93c5fd;

    gfx.circle(st.x, st.y, ringR);
    gfx.fill({ color: impactColor, alpha: alpha * 0.28 });
    gfx.stroke({ width: 3 * alpha + 0.5, color: 0xffffff, alpha: alpha * 0.9 });

    // Pequeñas chispas de impacto
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.3;
      const r = unit * (0.4 + p * 1.9);
      gfx.circle(st.x + Math.cos(a) * r, st.y + Math.sin(a) * r, Math.max(1.5, 3.5 * alpha));
      gfx.fill({ color: impactColor, alpha: alpha * 0.95 });
    }
    return true;
  }

  private drawProjectile(
    gfx: Graphics,
    type: ThrowProjectileType,
    cx: number,
    cy: number,
    size: number,
    rot: number
  ): void {
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const tx = (lx: number, ly: number) => cx + lx * cos - ly * sin;
    const ty = (lx: number, ly: number) => cy + lx * sin + ly * cos;

    if (type === 'box') {
      // Caja con lazo: cuadrado marrón/dorado + cinta roja en cruz + lazo arriba
      const h = size * 0.55;
      gfx.poly(
        [tx(-h, -h), ty(-h, -h), tx(h, -h), ty(h, -h), tx(h, h), ty(h, h), tx(-h, h), ty(-h, h)],
        true
      );
      gfx.fill({ color: 0xd97706, alpha: 1 });
      gfx.stroke({ width: 2, color: 0x451a03, alpha: 1 });

      // Cintas en cruz
      gfx.moveTo(tx(0, -h), ty(0, -h));
      gfx.lineTo(tx(0, h), ty(0, h));
      gfx.moveTo(tx(-h, 0), ty(-h, 0));
      gfx.lineTo(tx(h, 0), ty(h, 0));
      gfx.stroke({ width: 3, color: 0xef4444, alpha: 1 });

      // Lazo
      gfx.circle(tx(-h * 0.35, -h * 1.1), ty(-h * 0.35, -h * 1.1), size * 0.18);
      gfx.circle(tx(h * 0.35, -h * 1.1), ty(h * 0.35, -h * 1.1), size * 0.18);
      gfx.fill({ color: 0xf87171, alpha: 1 });
      return;
    }

    if (type === 'flask') {
      // Frasco: cuerpo redondo verde brillante + cuello + corcho
      const r = size * 0.48;
      gfx.circle(tx(0, r * 0.2), ty(0, r * 0.2), r);
      gfx.fill({ color: 0x22c55e, alpha: 0.92 });
      gfx.stroke({ width: 2, color: 0x052e16, alpha: 1 });

      // Brillo de cristal
      gfx.circle(tx(-r * 0.3, 0), ty(-r * 0.3, 0), r * 0.22);
      gfx.fill({ color: 0xdcfce7, alpha: 0.85 });

      // Cuello + corcho
      const nw = r * 0.35;
      gfx.poly(
        [
          tx(-nw, -r * 0.7),
          ty(-nw, -r * 0.7),
          tx(nw, -r * 0.7),
          ty(nw, -r * 0.7),
          tx(nw, -r * 1.25),
          ty(nw, -r * 1.25),
          tx(-nw, -r * 1.25),
          ty(-nw, -r * 1.25)
        ],
        true
      );
      gfx.fill({ color: 0x92400e, alpha: 1 });
      return;
    }

    // Bola: esfera gris/acero con brillo
    const r = size * 0.52;
    gfx.circle(cx, cy, r);
    gfx.fill({ color: 0x475569, alpha: 1 });
    gfx.stroke({ width: 2, color: 0x0f172a, alpha: 1 });
    gfx.circle(tx(-r * 0.3, -r * 0.3), ty(-r * 0.3, -r * 0.3), r * 0.25);
    gfx.fill({ color: 0xe2e8f0, alpha: 0.85 });
  }
}
