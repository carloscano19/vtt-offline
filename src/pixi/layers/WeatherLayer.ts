import { Container, Graphics } from 'pixi.js';
import type { WeatherConfig, CameraState, WeatherType, ExploredMultiPolygon } from '../../types/game';
import type { Point2D } from '../../types/entity';
import {
  computeWeatherParticleCount,
  isWeatherActive,
  normalizeWeatherConfig,
  type WeatherPerformanceTier
} from '../../modules/weather/weatherConfig';
import { exploredSignature } from '../../modules/vision/fogMemory';
import { safeClip } from '../../modules/vision/safeClip';
import { openRoofPolygonsSignature } from './RoofsLayer';
import { sfxManager } from '../../modules/audio/sfxManager';
import { BUILTIN_SFX_LIST } from '../../modules/audio/sfxCatalog';

export interface WeatherFogClipOptions {
  /** Solo activo en TV / jugadores / vista previa cuando la niebla de guerra está activada. */
  clipToFog: boolean;
  /** Región visible actual (de FogLayer.getVisibleRegion()). */
  visibleRegion?: ExploredMultiPolygon;
  /** Región explorada acumulada (solo se incluye si rememberExplored = true). */
  exploredRegion?: ExploredMultiPolygon;
  rememberExplored?: boolean;
  /** Polígonos en coordenadas del mundo donde NO debe dibujarse clima (techos abiertos/ocultos). */
  excludedWorldPolygons?: readonly Point2D[][];
}

function isPointInPoint2DPoly(x: number, y: number, poly: readonly Point2D[]): boolean {
  if (!poly || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function worldPolysToMulti(polys: readonly Point2D[][]): ExploredMultiPolygon {
  const out: ExploredMultiPolygon = [];
  for (let i = 0; i < polys.length; i++) {
    const p = polys[i];
    if (!p || p.length < 3) continue;
    const ring: [number, number][] = p.map((pt) => [pt.x, pt.y]);
    ring.push([p[0].x, p[0].y]);
    out.push([ring]);
  }
  return out;
}

function isPointInRing(x: number, y: number, ring: readonly [number, number][]): boolean {
  if (!ring || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isPointInMultiPolygon(x: number, y: number, multi: ExploredMultiPolygon): boolean {
  for (let p = 0; p < multi.length; p++) {
    const poly = multi[p];
    if (!poly || !poly[0] || poly[0].length < 3) continue;
    if (!isPointInRing(x, y, poly[0])) continue;
    let inHole = false;
    for (let h = 1; h < poly.length; h++) {
      if (isPointInRing(x, y, poly[h])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

interface WeatherParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  speed: number;
  size: number;
  alpha: number;
  phase: number;
  color: number;
  /** Usado por granizo para simular el rebote en el suelo. */
  groundY: number;
  bounced: boolean;
  bounceLife: number;
}

export interface WeatherLayerDebugState {
  activeType: WeatherType;
  visible: boolean;
  particleCount: number;
  fogMaskActive: boolean;
  maskRebuildCount: number;
  effectiveOpacity: number;
  performanceTier: WeatherPerformanceTier;
  lightningFlashAlpha: number;
}

/**
 * Capa de clima global con 9 tipos procedurales (sin assets externos):
 * Lluvia, Tormenta (con relámpagos y trueno opcional), Nieve, Tormenta de nieve,
 * Ventisca, Tormenta de arena, Volcán, Niebla y Granizo.
 *
 * Se dibuja en coordenadas de pantalla compensando la cámara dentro de `worldContainer`
 * (por debajo de `FogLayer`) y, cuando la niebla está activa en TV/jugadores, recorta
 * partículas, velos y relámpagos con una máscara stencil GPU cacheada (solo se redibuja
 * cuando cambia la visión, la zona explorada o la cámara, nunca en cada fotograma).
 */
export class WeatherLayer extends Container {
  private contentContainer = new Container();
  private fogMaskGfx = new Graphics();
  private veilGfx = new Graphics();
  private gfx = new Graphics();
  private flashGfx = new Graphics();

  private particles: WeatherParticle[] = [];
  private fogMaskActive = false;
  private lastFogMaskKey = '';
  private maskRebuildCount = 0;
  private lastAllowedRegions: ExploredMultiPolygon[] = [];
  private lastExcludedPolygons: readonly Point2D[][] = [];
  private lastClipToFog = false;
  private activeType: WeatherType = 'none';
  private time = 0;
  private smoothedFps = 60;
  private performanceTier: WeatherPerformanceTier = 'high';
  private lastEffectiveOpacity = 0;

  // Estado de relámpagos en Tormenta (destello blanco breve cada 8–20 s al azar)
  private nextLightningInSec = 9 + Math.random() * 10;
  private lightningAgeSec = 999;
  private lightningFlashAlpha = 0;

  // Preferencia local del máster (solo afecta a la pantalla donde se configure)
  private localEnabled = true;

  constructor() {
    super();
    this.contentContainer.addChild(this.veilGfx);
    this.contentContainer.addChild(this.gfx);
    this.contentContainer.addChild(this.flashGfx);
    this.addChild(this.fogMaskGfx);
    this.addChild(this.contentContainer);
  }

  /**
   * Ajusta la posición y escala de la capa dentro de `worldContainer` para mantener
   * coordenadas locales 1:1 en píxeles de pantalla `(0..sw, 0..sh)`.
   */
  public syncCameraTransform(camera: CameraState, screenWidth: number, screenHeight: number): void {
    const sw = screenWidth > 0 ? screenWidth : 1920;
    const sh = screenHeight > 0 ? screenHeight : 1080;
    const safeZoom = Math.max(0.05, camera?.zoom || 1);
    this.position.set(
      (camera?.x || 0) - sw / (2 * safeZoom),
      (camera?.y || 0) - sh / (2 * safeZoom)
    );
    this.scale.set(1 / safeZoom);
  }

  public setLocalEnabled(enabled: boolean): void {
    this.localEnabled = Boolean(enabled);
    if (!this.localEnabled) {
      this.clearVisuals();
    }
  }

  public isLocalEnabled(): boolean {
    return this.localEnabled;
  }

  public setPerformanceTierOverride(tier: WeatherPerformanceTier | null): void {
    if (tier) {
      this.performanceTier = tier;
    }
  }

  public getDebugState(): WeatherLayerDebugState {
    return {
      activeType: this.activeType,
      visible: this.visible,
      particleCount: this.particles.length,
      fogMaskActive: this.fogMaskActive,
      maskRebuildCount: this.maskRebuildCount,
      effectiveOpacity: this.lastEffectiveOpacity,
      performanceTier: this.performanceTier,
      lightningFlashAlpha: this.lightningFlashAlpha
    };
  }

  /**
   * Comprueba si un punto del mundo queda dentro de la máscara stencil de clima activa
   * (visible con niebla y fuera de cualquier polígono de techo abierto).
   */
  public isWorldPointInsideFogMask(wx: number, wy: number): boolean {
    if (!this.fogMaskActive) return true;
    for (let i = 0; i < this.lastExcludedPolygons.length; i++) {
      if (isPointInPoint2DPoly(wx, wy, this.lastExcludedPolygons[i])) {
        return false;
      }
    }
    if (!this.lastClipToFog) return true;
    for (let r = 0; r < this.lastAllowedRegions.length; r++) {
      if (isPointInMultiPolygon(wx, wy, this.lastAllowedRegions[r])) return true;
    }
    return false;
  }

  private clearVisuals(): void {
    this.veilGfx.clear();
    this.gfx.clear();
    this.flashGfx.clear();
    this.fogMaskGfx.clear();
    this.contentContainer.mask = null;
    this.fogMaskActive = false;
    this.lastFogMaskKey = '';
    this.lastAllowedRegions = [];
    this.lastExcludedPolygons = [];
    this.lastClipToFog = false;
    this.particles = [];
    this.lightningFlashAlpha = 0;
    this.visible = false;
  }

  private createParticle(type: Exclude<WeatherType, 'none'>, sw: number, sh: number): WeatherParticle {
    const base: WeatherParticle = {
      x: Math.random() * sw,
      y: Math.random() * sh,
      vx: 0,
      vy: 0,
      speed: 0.65 + Math.random() * 0.7,
      size: 1.5 + Math.random() * 2.5,
      alpha: 0.35 + Math.random() * 0.65,
      phase: Math.random() * Math.PI * 2,
      color: 0xffffff,
      groundY: sh * (0.3 + Math.random() * 0.7),
      bounced: false,
      bounceLife: 0
    };

    switch (type) {
      case 'rain':
        base.color = Math.random() > 0.4 ? 0x93c5fd : 0xbfdbfe;
        base.size = 1.2 + Math.random() * 0.8;
        break;
      case 'storm':
        base.color = Math.random() > 0.3 ? 0x93c5fd : 0xe0f2fe;
        base.size = 1.5 + Math.random() * 1.0;
        break;
      case 'snow':
      case 'snowstorm':
        base.color = Math.random() > 0.25 ? 0xf8fafc : 0xe0f2fe;
        base.size = 1.6 + Math.random() * 3.0;
        break;
      case 'blizzard':
        base.color = Math.random() > 0.3 ? 0xf8fafc : 0xcbd5e1;
        base.size = 1.8 + Math.random() * 2.8;
        break;
      case 'sandstorm': {
        const sandPalette = [0xd97706, 0xf59e0b, 0xb45309, 0xd4a359];
        base.color = sandPalette[Math.floor(Math.random() * sandPalette.length)];
        base.size = 1.6 + Math.random() * 2.6;
        break;
      }
      case 'volcano': {
        const emberPalette = [0xf97316, 0xfb923c, 0xfacc15, 0xef4444];
        base.color = emberPalette[Math.floor(Math.random() * emberPalette.length)];
        base.size = 1.8 + Math.random() * 3.2;
        break;
      }
      case 'fog':
        base.color = Math.random() > 0.5 ? 0xe2e8f0 : 0xcbd5e1;
        base.size = Math.min(sw, sh) * (0.16 + Math.random() * 0.18);
        base.alpha = 0.08 + Math.random() * 0.1;
        base.speed = 0.35 + Math.random() * 0.45;
        break;
      case 'hail':
        base.color = Math.random() > 0.3 ? 0xf8fafc : 0xbae6fd;
        base.size = 2.2 + Math.random() * 2.0;
        break;
    }

    return base;
  }

  private resizePool(
    type: Exclude<WeatherType, 'none'>,
    targetCount: number,
    sw: number,
    sh: number
  ): void {
    if (this.activeType !== type) {
      this.particles = [];
      this.activeType = type;
      this.nextLightningInSec = 8 + Math.random() * 12;
      this.lightningAgeSec = 999;
      this.lightningFlashAlpha = 0;
    }
    while (this.particles.length < targetCount) {
      this.particles.push(this.createParticle(type, sw, sh));
    }
    if (this.particles.length > targetCount) {
      this.particles.length = targetCount;
    }
  }

  private tryPlayThunderSfx(): void {
    try {
      const thunder = BUILTIN_SFX_LIST.find((s) =>
        /trueno|thunder|tormenta|relampago|estallido/i.test(`${s.id} ${s.name}`)
      );
      if (thunder) {
        void sfxManager.playLocal(thunder.id);
      }
    } catch {
      // Silencioso si no hay audio o en entorno de test
    }
  }

  private updatePerformanceTier(deltaSeconds: number): void {
    if (deltaSeconds > 0 && Number.isFinite(deltaSeconds)) {
      const instFps = 1 / Math.max(1 / 240, Math.min(0.25, deltaSeconds));
      this.smoothedFps = this.smoothedFps * 0.9 + instFps * 0.1;
      if (this.smoothedFps < 28) {
        this.performanceTier = 'low';
      } else if (this.smoothedFps < 46) {
        this.performanceTier = 'medium';
      } else {
        this.performanceTier = 'high';
      }
    }
  }

  private renderFogMaskInScreenCoords(
    clipToFog: boolean,
    regions: ExploredMultiPolygon[],
    excludedWorldPolygons: readonly Point2D[][],
    camera: CameraState,
    sw: number,
    sh: number
  ): void {
    const safeZoom = Math.max(0.05, camera?.zoom || 1);
    const camX = camera?.x || 0;
    const camY = camera?.y || 0;
    const halfW = sw / 2;
    const halfH = sh / 2;

    this.fogMaskGfx.clear();

    // Caso 1: sin niebla pero con techos abiertos -> pantalla completa menos los agujeros de techos abiertos
    if (!clipToFog) {
      this.fogMaskGfx.rect(0, 0, sw, sh);
      this.fogMaskGfx.fill({ color: 0xffffff, alpha: 1 });
      for (let i = 0; i < excludedWorldPolygons.length; i++) {
        const poly = excludedWorldPolygons[i];
        if (!poly || poly.length < 3) continue;
        const holeFlat: number[] = [];
        for (let j = 0; j < poly.length; j++) {
          holeFlat.push(halfW + (poly[j].x - camX) * safeZoom, halfH + (poly[j].y - camY) * safeZoom);
        }
        this.fogMaskGfx.poly(holeFlat);
        this.fogMaskGfx.cut();
      }
      return;
    }

    // Caso 2: niebla activa (y opcionalmente techos abiertos restados geométricamente)
    const excludedMulti =
      excludedWorldPolygons.length > 0 ? worldPolysToMulti(excludedWorldPolygons) : null;
    const effectiveRegions: ExploredMultiPolygon[] = excludedMulti
      ? regions
          .map((multi) => safeClip.difference(multi, excludedMulti))
          .filter((m) => m.length > 0)
      : regions;

    for (const multi of effectiveRegions) {
      for (const poly of multi) {
        const outer = poly[0];
        if (!outer || outer.length < 3) continue;
        const outerFlat: number[] = [];
        for (let i = 0; i < outer.length; i++) {
          outerFlat.push(halfW + (outer[i][0] - camX) * safeZoom, halfH + (outer[i][1] - camY) * safeZoom);
        }
        this.fogMaskGfx.poly(outerFlat);
        this.fogMaskGfx.fill({ color: 0xffffff, alpha: 1 });

        for (let h = 1; h < poly.length; h++) {
          const hole = poly[h];
          if (!hole || hole.length < 3) continue;
          const holeFlat: number[] = [];
          for (let i = 0; i < hole.length; i++) {
            holeFlat.push(halfW + (hole[i][0] - camX) * safeZoom, halfH + (hole[i][1] - camY) * safeZoom);
          }
          this.fogMaskGfx.poly(holeFlat);
          this.fogMaskGfx.cut();
        }
      }
    }
  }

  public update(
    weather: WeatherConfig,
    camera: CameraState,
    screenWidth: number,
    screenHeight: number,
    deltaSeconds: number = 0.016,
    fogClip?: WeatherFogClipOptions
  ): void {
    const sw = screenWidth > 0 ? screenWidth : 1920;
    const sh = screenHeight > 0 ? screenHeight : 1080;
    const dt = Math.max(0.001, Math.min(0.1, Number.isFinite(deltaSeconds) ? deltaSeconds : 0.016));

    const norm = normalizeWeatherConfig(weather);
    const type = norm.type ?? 'none';
    const intensity = norm.intensity ?? 0;
    const opacityPct = norm.opacity ?? 85;
    const opacityMul = Math.max(0, Math.min(1, opacityPct / 100));
    const speedMul = norm.speed ?? 1;
    const windDeg = norm.windDirection ?? 100;
    const windRad = (windDeg * Math.PI) / 180;

    this.lastEffectiveOpacity = opacityMul;

    if (!this.localEnabled || !isWeatherActive(norm) || type === 'none') {
      this.activeType = type;
      this.clearVisuals();
      return;
    }

    this.updatePerformanceTier(dt);

    const targetCount = computeWeatherParticleCount(type, intensity, this.performanceTier);
    if (targetCount <= 0) {
      this.activeType = type;
      this.clearVisuals();
      return;
    }

    const clipToFog = Boolean(fogClip?.clipToFog);
    const excludedWorldPolygons = fogClip?.excludedWorldPolygons ?? [];
    const hasExcludedRoofs = excludedWorldPolygons.length > 0;
    const needsMask = clipToFog || hasExcludedRoofs;
    const allowedRegions: ExploredMultiPolygon[] = [];
    if (clipToFog) {
      if (fogClip?.visibleRegion && fogClip.visibleRegion.length > 0) {
        allowedRegions.push(fogClip.visibleRegion);
      }
      if (fogClip?.rememberExplored && fogClip.exploredRegion && fogClip.exploredRegion.length > 0) {
        allowedRegions.push(fogClip.exploredRegion);
      }
      if (allowedRegions.length === 0) {
        // Niebla activa y ninguna zona visible ni explorada → no dibujar clima sobre la niebla negra
        this.activeType = type;
        this.veilGfx.clear();
        this.gfx.clear();
        this.flashGfx.clear();
        if (this.lastFogMaskKey !== 'empty') {
          this.fogMaskGfx.clear();
          this.lastFogMaskKey = 'empty';
        }
        this.contentContainer.mask = null;
        this.fogMaskActive = true;
        this.lastClipToFog = true;
        this.lastAllowedRegions = [];
        this.lastExcludedPolygons = excludedWorldPolygons;
        this.lightningFlashAlpha = 0;
        this.visible = false;
        return;
      }
    }

    this.visible = true;
    this.time += dt;
    this.syncCameraTransform(camera, sw, sh);

    if (needsMask) {
      const safeZoom = Math.max(0.05, camera?.zoom || 1);
      const visSig = clipToFog && fogClip?.visibleRegion ? exploredSignature(fogClip.visibleRegion) : '';
      const expSig =
        clipToFog && fogClip?.rememberExplored && fogClip?.exploredRegion
          ? exploredSignature(fogClip.exploredRegion)
          : '';
      const excludedSig = hasExcludedRoofs ? openRoofPolygonsSignature(excludedWorldPolygons) : '';
      const fogMaskKey = `${clipToFog ? 1 : 0}#${visSig}#${expSig}#${excludedSig}#${Math.round((camera?.x || 0) * 10)}:${Math.round((camera?.y || 0) * 10)}:${Math.round(safeZoom * 1000)}:${sw}x${sh}`;
      if (fogMaskKey !== this.lastFogMaskKey) {
        this.lastFogMaskKey = fogMaskKey;
        this.lastClipToFog = clipToFog;
        this.lastAllowedRegions = allowedRegions;
        this.lastExcludedPolygons = excludedWorldPolygons;
        this.renderFogMaskInScreenCoords(
          clipToFog,
          allowedRegions,
          excludedWorldPolygons,
          camera,
          sw,
          sh
        );
        this.maskRebuildCount++;
      }
      if (this.contentContainer.mask !== this.fogMaskGfx) {
        this.contentContainer.mask = this.fogMaskGfx;
      }
      this.fogMaskActive = true;
    } else {
      if (this.fogMaskActive || this.lastFogMaskKey !== '') {
        this.fogMaskGfx.clear();
        this.contentContainer.mask = null;
        this.fogMaskActive = false;
        this.lastClipToFog = false;
        this.lastFogMaskKey = '';
        this.lastAllowedRegions = [];
        this.lastExcludedPolygons = [];
      }
    }

    this.resizePool(type, targetCount, sw, sh);

    this.veilGfx.clear();
    this.gfx.clear();
    this.flashGfx.clear();

    const intFrac = intensity / 100;

    // ── Velos / tintes atmosféricos según tipo de clima ─────────────────────
    if (type === 'blizzard') {
      this.veilGfx.rect(0, 0, sw, sh);
      this.veilGfx.fill({ color: 0xf1f5f9, alpha: (0.12 + intFrac * 0.18) * opacityMul });
    } else if (type === 'sandstorm') {
      this.veilGfx.rect(0, 0, sw, sh);
      this.veilGfx.fill({ color: 0xd9a04e, alpha: (0.14 + intFrac * 0.2) * opacityMul });
    } else if (type === 'volcano') {
      this.veilGfx.rect(0, 0, sw, sh);
      this.veilGfx.fill({ color: 0x7f1d1d, alpha: (0.08 + intFrac * 0.12) * opacityMul });
    } else if (type === 'storm') {
      this.veilGfx.rect(0, 0, sw, sh);
      this.veilGfx.fill({ color: 0x0f172a, alpha: (0.06 + intFrac * 0.1) * opacityMul });
    } else if (type === 'snowstorm') {
      this.veilGfx.rect(0, 0, sw, sh);
      this.veilGfx.fill({ color: 0xe2e8f0, alpha: (0.05 + intFrac * 0.08) * opacityMul });
    }

    // ── Emisores por tipo de clima ──────────────────────────────────────────
    if (type === 'rain' || type === 'storm') {
      const baseSpeed = (type === 'storm' ? 1150 : 820) * speedMul;
      const dx = Math.cos(windRad) * baseSpeed * dt;
      const dy = Math.sin(windRad) * baseSpeed * dt;
      const dropLen = (type === 'storm' ? 22 : 15) + intFrac * 14;
      const strokeW = type === 'storm' ? 1.8 : 1.4;

      for (const p of this.particles) {
        p.x += dx * p.speed;
        p.y += dy * p.speed;
        if (p.x < -60) p.x += sw + 120;
        else if (p.x > sw + 60) p.x -= sw + 120;
        if (p.y < -60) p.y += sh + 120;
        else if (p.y > sh + 60) p.y -= sh + 120;

        this.gfx.moveTo(p.x, p.y);
        this.gfx.lineTo(p.x + Math.cos(windRad) * dropLen, p.y + Math.sin(windRad) * dropLen);
        this.gfx.stroke({ width: strokeW, color: p.color, alpha: p.alpha * 0.68 * opacityMul });
      }

      // Relámpagos en Tormenta: destello blanco breve cada 8–20 s al azar
      if (type === 'storm') {
        this.nextLightningInSec -= dt;
        if (this.nextLightningInSec <= 0) {
          this.lightningAgeSec = 0;
          this.nextLightningInSec = 8 + Math.random() * 12;
          if (norm.thunderSound !== false) {
            this.tryPlayThunderSfx();
          }
        }
        if (this.lightningAgeSec < 0.28) {
          this.lightningAgeSec += dt;
          // Doble destello realista
          const t = this.lightningAgeSec;
          const pulse1 = t < 0.09 ? 1 - t / 0.09 : 0;
          const pulse2 = t >= 0.11 && t < 0.28 ? (1 - (t - 0.11) / 0.17) * 0.72 : 0;
          this.lightningFlashAlpha = Math.max(pulse1, pulse2) * 0.72 * opacityMul;
          if (this.lightningFlashAlpha > 0.01) {
            this.flashGfx.rect(0, 0, sw, sh);
            this.flashGfx.fill({ color: 0xffffff, alpha: this.lightningFlashAlpha });
          }
        } else {
          this.lightningFlashAlpha = 0;
        }
      } else {
        this.lightningFlashAlpha = 0;
      }
    } else if (type === 'snow' || type === 'snowstorm') {
      const isStorm = type === 'snowstorm';
      const baseSpeed = (isStorm ? 180 : 75) * speedMul;
      const windX = Math.cos(windRad) * baseSpeed * (isStorm ? 1.55 : 0.35);
      const fallY = Math.max(35, Math.abs(Math.sin(windRad)) * baseSpeed + (isStorm ? 85 : 55));

      for (const p of this.particles) {
        p.x += (windX * p.speed + Math.sin(this.time * 2.2 + p.phase) * (isStorm ? 45 : 22)) * dt;
        p.y += fallY * p.speed * dt;
        if (p.y > sh + 20) {
          p.y = -20;
          p.x = Math.random() * sw;
        }
        if (p.x < -20) p.x += sw + 40;
        else if (p.x > sw + 20) p.x -= sw + 40;

        this.gfx.circle(p.x, p.y, p.size);
        this.gfx.fill({ color: p.color, alpha: p.alpha * 0.78 * opacityMul });
      }
    } else if (type === 'blizzard') {
      // Nieve horizontal muy rápida + estelas
      const baseSpeed = 620 * speedMul;
      const dx = Math.cos(windRad) * baseSpeed * dt;
      const dy = Math.sin(windRad) * baseSpeed * 0.45 * dt;
      const streakLen = 16 + intFrac * 18;

      for (const p of this.particles) {
        p.x += dx * p.speed;
        p.y += (dy + Math.sin(this.time * 5 + p.phase) * 30 * dt) * p.speed;
        if (p.x < -50) p.x += sw + 100;
        else if (p.x > sw + 50) p.x -= sw + 100;
        if (p.y < -50) p.y += sh + 100;
        else if (p.y > sh + 50) p.y -= sh + 100;

        this.gfx.moveTo(p.x, p.y);
        this.gfx.lineTo(p.x + Math.cos(windRad) * streakLen, p.y + Math.sin(windRad) * streakLen * 0.45);
        this.gfx.stroke({ width: p.size * 0.9, color: p.color, alpha: p.alpha * 0.65 * opacityMul });
      }
    } else if (type === 'sandstorm') {
      // Partículas ocres horizontales rápidas
      const baseSpeed = 520 * speedMul;
      const dx = Math.cos(windRad) * baseSpeed * dt;
      const dy = Math.sin(windRad) * baseSpeed * 0.35 * dt;

      for (const p of this.particles) {
        p.x += dx * p.speed;
        p.y += (dy + Math.sin(this.time * 3.8 + p.phase) * 28 * dt) * p.speed;
        if (p.x < -40) p.x += sw + 80;
        else if (p.x > sw + 40) p.x -= sw + 80;
        if (p.y < -40) p.y += sh + 80;
        else if (p.y > sh + 40) p.y -= sh + 80;

        this.gfx.ellipse(p.x, p.y, p.size * 2.4, p.size * 0.75);
        this.gfx.fill({ color: p.color, alpha: p.alpha * 0.72 * opacityMul });
      }
    } else if (type === 'volcano') {
      // Brasas naranjas que suben con parpadeo
      const riseSpeed = 115 * speedMul;
      const driftX = Math.cos(windRad) * 65 * speedMul;

      for (const p of this.particles) {
        p.y -= riseSpeed * p.speed * dt;
        p.x += (driftX + Math.sin(this.time * 3.5 + p.phase) * 38) * dt;
        if (p.y < -25) {
          p.y = sh + 25;
          p.x = Math.random() * sw;
        }
        if (p.x < -25) p.x += sw + 50;
        else if (p.x > sw + 25) p.x -= sw + 50;

        const flicker = 0.55 + 0.45 * Math.sin(this.time * 12 + p.phase * 3);
        const alpha = p.alpha * flicker * opacityMul;
        // Halo suave cálido + núcleo brillante
        this.gfx.circle(p.x, p.y, p.size * 1.9);
        this.gfx.fill({ color: 0xea580c, alpha: alpha * 0.32 });
        this.gfx.circle(p.x, p.y, p.size * 0.9);
        this.gfx.fill({ color: p.color, alpha: Math.min(1, alpha * 0.95) });
      }
    } else if (type === 'fog') {
      // Bancos de niebla semitransparentes que se desplazan lentamente
      const driftSpeed = 32 * speedMul;
      const dx = Math.cos(windRad) * driftSpeed * dt;
      const dy = Math.sin(windRad) * driftSpeed * dt;

      for (const p of this.particles) {
        p.x += dx * p.speed;
        p.y += (dy + Math.sin(this.time * 0.4 + p.phase) * 6 * dt) * p.speed;
        const margin = p.size * 1.6;
        if (p.x < -margin) p.x = sw + margin;
        else if (p.x > sw + margin) p.x = -margin;
        if (p.y < -margin) p.y = sh + margin;
        else if (p.y > sh + margin) p.y = -margin;

        const rx = p.size * 1.65;
        const ry = p.size * 0.85;
        const a = p.alpha * (0.55 + intFrac * 0.65) * opacityMul;
        this.gfx.ellipse(p.x, p.y, rx, ry);
        this.gfx.fill({ color: p.color, alpha: a * 0.45 });
        this.gfx.ellipse(p.x, p.y, rx * 0.65, ry * 0.65);
        this.gfx.fill({ color: p.color, alpha: a * 0.55 });
      }
    } else if (type === 'hail') {
      // Bolitas blancas rápidas con pequeño rebote al caer
      const fallSpeed = 760 * speedMul;
      const baseVx = Math.cos(windRad) * fallSpeed * 0.35;
      const baseVy = Math.max(380, Math.abs(Math.sin(windRad)) * fallSpeed + 320);

      for (const p of this.particles) {
        if (!p.bounced) {
          p.x += baseVx * p.speed * dt;
          p.y += baseVy * p.speed * dt;
          if (p.y >= p.groundY) {
            p.bounced = true;
            p.bounceLife = 0.24;
            p.vx = (Math.random() - 0.5) * 140 + baseVx * 0.25;
            p.vy = -(130 + Math.random() * 90);
          }
        } else {
          p.bounceLife -= dt;
          p.vy += 980 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (p.bounceLife <= 0) {
            p.bounced = false;
            p.x = Math.random() * sw;
            p.y = -20;
            p.groundY = sh * (0.25 + Math.random() * 0.72);
          }
        }

        if (p.x < -30) p.x += sw + 60;
        else if (p.x > sw + 30) p.x -= sw + 60;
        if (p.y > sh + 30) {
          p.bounced = false;
          p.y = -20;
          p.x = Math.random() * sw;
        }

        const bounceAlpha = p.bounced ? Math.max(0, p.bounceLife / 0.24) : 1;
        this.gfx.circle(p.x, p.y, p.size);
        this.gfx.fill({ color: p.color, alpha: p.alpha * 0.9 * bounceAlpha * opacityMul });
      }
    }
  }
}
