import { Container, Graphics, Text, TextStyle } from 'pixi.js';
import type { Entity, Point2D } from '../../types/entity';
import {
  evaluateConeState,
  evaluateThrowState,
  getConePresetMeta,
  THROW_IMPACT_SFX_BY_PROJECTILE,
  THROW_LAUNCH_SFX_ID,
  type ConeAttackEvent,
  type EffectAttackEvent,
  type ThrowAttackEvent,
  type ThrowProjectileType
} from '../../modules/effects/effectAttackEvents';
import { formatSquaresEs } from '../../modules/effects/effectZones';
import { parseColor } from '../../utils/color';

const MAX_CONE_PARTICLES = 44;

function hashSeed(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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
  private onPlaySound?: (soundId: string) => void;
  private activeEvents: EffectAttackEvent[] = [];
  private playedLaunchIds = new Set<string>();
  private playedImpactIds = new Set<string>();
  private hasDrawnAnim = false;
  private animGfx: Graphics;
  private previewGfx: Graphics;
  private previewLabel: Text;

  constructor(isMaster: boolean, onPlaySound?: (soundId: string) => void) {
    super();
    this.isMaster = isMaster;
    this.onPlaySound = onPlaySound;
    this.animGfx = new Graphics();
    this.previewGfx = new Graphics();
    this.previewLabel = new Text({ text: '', style: PREVIEW_LABEL_STYLE });
    this.previewLabel.anchor.set(0.5, 0.5);
    this.previewLabel.visible = false;

    this.addChild(this.previewGfx);
    this.addChild(this.previewLabel);
    this.addChild(this.animGfx);
  }

  private playSfxList(ids: readonly string[] | undefined): void {
    if (!this.onPlaySound || !ids || ids.length === 0) return;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (!id) continue;
      try {
        this.onPlaySound(id);
      } catch {
        // Nunca romper la animación si un sonido falla o falta
      }
    }
  }

  public trigger(event: EffectAttackEvent): void {
    this.activeEvents.push(event);
    if (!this.playedLaunchIds.has(event.id)) {
      this.playedLaunchIds.add(event.id);
      if (event.kind === 'throw') {
        this.playSfxList(event.launchSfxIds ?? [THROW_LAUNCH_SFX_ID]);
      } else if (event.kind === 'cone') {
        this.playSfxList(event.sfxIds ?? getConePresetMeta(event.preset).sfxIds);
      }
    }
  }

  public clearAll(): void {
    this.activeEvents = [];
    this.playedLaunchIds.clear();
    this.playedImpactIds.clear();
    this.hasDrawnAnim = false;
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

  /**
   * Vista previa de «Cono» mientras el máster arrastra: abanico semitransparente,
   * medida en casillas y halo resaltado sobre cada token que quedaría dentro.
   */
  public setConePreview(
    preview: {
      origin: Point2D;
      directionDeg: number;
      lengthSquares: number;
      angleDeg: number;
      color: string;
      gridSize: number;
      highlightedTokens: Point2D[];
    } | null
  ): void {
    if (!this.isMaster || !preview) {
      this.clearPreview();
      return;
    }
    const safeGrid = Math.max(1, Number.isFinite(preview.gridSize) ? preview.gridSize : 70);
    const lengthPx = Math.max(0.5, preview.lengthSquares) * safeGrid;
    const dirRad = (preview.directionDeg * Math.PI) / 180;
    const halfRad = (Math.max(10, Math.min(360, preview.angleDeg)) * Math.PI) / 360;
    const startRad = dirRad - halfRad;
    const endRad = dirRad + halfRad;
    const colorNum = parseColor(preview.color || '#38bdf8', 0x38bdf8).rgb;
    const steps = Math.max(14, Math.ceil(preview.angleDeg / 4));

    const gfx = this.previewGfx;
    gfx.clear();

    const pts: number[] = [preview.origin.x, preview.origin.y];
    for (let s = 0; s <= steps; s++) {
      const a = startRad + ((endRad - startRad) * s) / steps;
      pts.push(
        preview.origin.x + Math.cos(a) * lengthPx,
        preview.origin.y + Math.sin(a) * lengthPx
      );
    }
    gfx.poly(pts, true);
    gfx.fill({ color: colorNum, alpha: 0.28 });
    gfx.stroke({ width: 2.5, color: colorNum, alpha: 0.95 });

    // Resaltar tokens que quedarían dentro del cono
    const haloR = safeGrid * 0.56;
    for (const tokPos of preview.highlightedTokens) {
      gfx.circle(tokPos.x, tokPos.y, haloR);
      gfx.stroke({ width: 3.5, color: 0xfef08a, alpha: 0.95 });
    }

    this.previewLabel.text = `${formatSquaresEs(preview.lengthSquares)} casillas · ${Math.round(preview.angleDeg)}° (${preview.highlightedTokens.length} afect.)`;
    this.previewLabel.x = preview.origin.x + Math.cos(dirRad) * lengthPx * 0.6;
    this.previewLabel.y = preview.origin.y + Math.sin(dirRad) * lengthPx * 0.6;
    this.previewLabel.visible = true;
  }

  public tick(nowMs: number = Date.now(), entities: readonly Entity[] = []): void {
    if (this.activeEvents.length === 0) {
      if (this.hasDrawnAnim) {
        this.animGfx.clear();
        this.hasDrawnAnim = false;
      }
      return;
    }

    const gfx = this.animGfx;
    gfx.clear();
    this.hasDrawnAnim = true;

    const remaining: EffectAttackEvent[] = [];
    for (let i = 0; i < this.activeEvents.length; i++) {
      const ev = this.activeEvents[i];
      if (ev.kind === 'throw') {
        const keep = this.renderThrowEvent(gfx, ev, nowMs);
        if (keep) remaining.push(ev);
        else {
          this.playedLaunchIds.delete(ev.id);
          this.playedImpactIds.delete(ev.id);
        }
      } else if (ev.kind === 'cone') {
        const keep = this.renderConeEvent(gfx, ev, nowMs, entities);
        if (keep) remaining.push(ev);
        else {
          this.playedLaunchIds.delete(ev.id);
        }
      }
    }
    this.activeEvents = remaining;
  }

  private renderConeEvent(
    gfx: Graphics,
    ev: ConeAttackEvent,
    nowMs: number,
    entities: readonly Entity[]
  ): boolean {
    const st = evaluateConeState(ev, nowMs);
    if (st.phase === 'done') return false;

    const p = st.progress;
    const fade = p < 0.72 ? 1 : Math.max(0, (1 - p) / 0.28);
    const maxLen = Math.max(0.5, ev.lengthSquares) * ev.gridSize;
    const dirRad = (ev.directionDeg * Math.PI) / 180;
    const halfRad = (Math.max(10, Math.min(360, ev.angleDeg)) * Math.PI) / 360;
    const startRad = dirRad - halfRad;
    const endRad = dirRad + halfRad;
    const colorNum = parseColor(ev.color || '#38bdf8', 0x38bdf8).rgb;
    const brightColor =
      ev.preset === 'fire_breath' ? 0xfef08a : ev.preset === 'generic_wave' ? 0xf3e8ff : 0xe0f2fe;
    const steps = Math.max(18, Math.ceil(ev.angleDeg / 3));

    // 1. Destello blanco-azulado breve en el origen (0..0.24)
    if (p < 0.28) {
      const flashAlpha = Math.max(0, 1 - p / 0.28);
      const flashR = ev.gridSize * (0.35 + p * 1.6);
      gfx.circle(ev.origin.x, ev.origin.y, flashR);
      gfx.fill({ color: brightColor, alpha: 0.42 * flashAlpha });
      gfx.circle(ev.origin.x, ev.origin.y, flashR * 0.55);
      gfx.fill({ color: 0xffffff, alpha: 0.75 * flashAlpha });
    }

    // 2. Velo suave expansivo del cono (se desvanece sin bordes duros)
    const waveFrontDist = maxLen * Math.min(1, p * 1.35);
    const pts: number[] = [ev.origin.x, ev.origin.y];
    for (let s = 0; s <= steps; s++) {
      const a = startRad + ((endRad - startRad) * s) / steps;
      pts.push(ev.origin.x + Math.cos(a) * waveFrontDist, ev.origin.y + Math.sin(a) * waveFrontDist);
    }
    gfx.poly(pts, true);
    gfx.fill({ color: colorNum, alpha: 0.18 * fade });

    // 3. Ondas de choque con arcos suaves que se expanden y se desvanecen (sin líneas rectas)
    for (let w = 0; w < 3; w++) {
      const wp = (p - w * 0.14) / 0.72;
      if (wp <= 0 || wp >= 1) continue;
      const eased = 1 - (1 - wp) * (1 - wp);
      const r = maxLen * eased;
      const wAlpha = (1 - wp) * fade;

      // Halo exterior difuso del arco
      for (let s = 0; s < steps; s++) {
        const a0 = startRad + ((endRad - startRad) * s) / steps;
        const a1 = startRad + ((endRad - startRad) * (s + 1)) / steps;
        gfx.moveTo(ev.origin.x + Math.cos(a0) * r, ev.origin.y + Math.sin(a0) * r);
        gfx.lineTo(ev.origin.x + Math.cos(a1) * r, ev.origin.y + Math.sin(a1) * r);
      }
      gfx.stroke({
        width: (ev.preset === 'fire_breath' ? 12 : 10) * (1 - wp * 0.4),
        color: colorNum,
        alpha: wAlpha * 0.35
      });

      // Cresta luminosa fina del arco
      for (let s = 0; s < steps; s++) {
        const a0 = startRad + ((endRad - startRad) * s) / steps;
        const a1 = startRad + ((endRad - startRad) * (s + 1)) / steps;
        gfx.moveTo(ev.origin.x + Math.cos(a0) * r, ev.origin.y + Math.sin(a0) * r);
        gfx.lineTo(ev.origin.x + Math.cos(a1) * r, ev.origin.y + Math.sin(a1) * r);
      }
      gfx.stroke({
        width: 3.2 * (1 - wp * 0.35),
        color: w === 0 ? 0xffffff : brightColor,
        alpha: wAlpha * 0.9
      });
    }

    // 4. Partículas de escarcha/nieve (o brasas/motas) empujadas en dirección del cono (~1,2 s, con tope)
    const rand = seededRand(hashSeed(ev.id));
    for (let k = 0; k < MAX_CONE_PARTICLES; k++) {
      const delay = rand() * 0.26;
      const lifeSpan = 0.55 + rand() * 0.45;
      const lp = (p - delay) / lifeSpan;
      if (lp <= 0 || lp >= 1) {
        // Consumir el mismo número de rand() para mantener determinismo
        rand();
        rand();
        rand();
        continue;
      }
      const angleFrac = rand();
      const speedMult = 0.55 + rand() * 0.55;
      const baseSize = 2.2 + rand() * 4.2;

      const angle = startRad + (endRad - startRad) * angleFrac + Math.sin(lp * 7 + k) * 0.04;
      const dist = maxLen * Math.min(1.04, lp * speedMult * 1.15);
      const px = ev.origin.x + Math.cos(angle) * dist;
      const py = ev.origin.y + Math.sin(angle) * dist;
      const pAlpha = Math.sin(lp * Math.PI) * fade;

      if (ev.preset === 'frost_shout' && k % 3 === 0) {
        // Pequeño cristal/rombo de escarcha
        const r = baseSize * (0.85 + lp * 0.4);
        gfx.poly([px, py - r, px + r * 0.75, py, px, py + r, px - r * 0.75, py], true);
        gfx.fill({ color: 0xffffff, alpha: pAlpha * 0.9 });
      } else {
        gfx.circle(px, py, baseSize * (0.7 + (1 - lp) * 0.5));
        gfx.fill({
          color: k % 2 === 0 ? brightColor : colorNum,
          alpha: pAlpha * (ev.preset === 'frost_shout' ? 0.75 : 0.85)
        });
      }
    }

    // 5. Parpadeo helado/elemental en los tokens dentro del cono al recibir la onda
    if (entities.length > 0) {
      const tokenPulseR = ev.gridSize * 0.52;
      for (let i = 0; i < entities.length; i++) {
        const ent = entities[i];
        if (ent.type !== 'token') continue;
        const dx = ent.x - ev.origin.x;
        const dy = ent.y - ev.origin.y;
        const dist = Math.hypot(dx, dy);
        if (dist > maxLen + 0.5 || dist < 1) continue;
        let diff = Math.atan2(dy, dx) - dirRad;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        if (Math.abs(diff) > halfRad + 1e-3) continue;

        const arrivalP = (dist / maxLen) * 0.72;
        const hitElapsed = p - arrivalP;
        if (hitElapsed >= 0 && hitElapsed < 0.34) {
          const hitAlpha = Math.sin((hitElapsed / 0.34) * Math.PI);
          gfx.circle(ent.x, ent.y, tokenPulseR);
          gfx.fill({ color: brightColor, alpha: 0.42 * hitAlpha });
          gfx.stroke({ width: 3.5, color: 0xffffff, alpha: 0.9 * hitAlpha });
        }
      }
    }

    return true;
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

    // Fase de impacto breve: dispara sonido de impacto una sola vez + anillo expansivo
    if (!this.playedImpactIds.has(ev.id)) {
      this.playedImpactIds.add(ev.id);
      this.playSfxList(ev.impactSfxIds ?? THROW_IMPACT_SFX_BY_PROJECTILE[ev.projectile]);
    }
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
