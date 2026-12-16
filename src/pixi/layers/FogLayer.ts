import { Container, Graphics, Renderer, Sprite } from 'pixi.js';
import { ExploredMultiPolygon } from '../../types/game';
import { TokenVisibility, getApothemRadius } from '../../modules/vision/visibilityPolygon';
import { exploredSignature, simplifyMulti, REALTIME_MASK_SIMPLIFY_TOLERANCE } from '../../modules/vision/fogMemory';
import { safeClip } from '../../modules/vision/safeClip';
import { computeFogRegions } from '../../modules/vision/fogRegions';
import { getDimRadialGradientTexture, getTintRadialGradientTexture, getConeTintGradientTexture } from '../utils/gradientTextures';
import { DarknessInvertFilter } from '../filters/DarknessInvertFilter';
import { performanceMonitor } from '../../modules/performance/performanceMonitor';

const FOG_COLOR = 0x020617;
const EXPLORED_ALPHA = 0.65;
const DIM_ALPHA = 0.50;

/** Hash numérico rápido de vértices de un polígono (evita falsos aciertos de caché si cambia la forma con igual nº de vértices). */
function hashPolygonPoints(poly?: readonly { x: number; y: number }[]): number {
  if (!poly || poly.length === 0) return 0;
  let h = poly.length | 0;
  for (let i = 0; i < poly.length; i++) {
    h = ((h * 31) ^ (Math.round(poly[i].x) * 73856093) ^ (Math.round(poly[i].y) * 19349663)) | 0;
  }
  return h;
}

/**
 * Capa de niebla de guerra. Utiliza regiones calculadas mediante álgebra booleana de polígonos
 * (polygon-clipping), de forma que visibleBright, visibleDim, exploradoNoVisible y noExplorado son completamente
 * disjuntas. Cada polígono resultante se dibuja con fill normal y sus propios huecos con cut().
 */
export class FogLayer extends Container {
  private isMaster: boolean;

  private unexploredGfx = new Graphics();
  private exploredDarkGfx = new Graphics();

  // Contenedor con máscara stencil para degradado radial suave de visión tenue
  private dimContainer = new Container();
  private dimMaskGfx = new Graphics();
  private dimSpritesContainer = new Container();
  private dimSprites: Sprite[] = [];
  private darknessFilter: DarknessInvertFilter | null = null;

  private lastKey = '';
  private lastRenderedBounds: { x: number; y: number; width: number; height: number } | null = null;
  private lastVisibleRegion: ExploredMultiPolygon = [];

  public getVisibleRegion(): ExploredMultiPolygon {
    return this.lastVisibleRegion;
  }

  constructor(isMaster: boolean) {
    super();
    this.isMaster = isMaster;

    this.addChild(this.unexploredGfx);
    this.addChild(this.exploredDarkGfx);

    this.dimContainer.mask = this.dimMaskGfx;
    this.dimContainer.addChild(this.dimMaskGfx);
    this.dimContainer.addChild(this.dimSpritesContainer);

    if (typeof document !== 'undefined') {
      try {
        this.darknessFilter = new DarknessInvertFilter(2 / 255, 6 / 255, 23 / 255, 1.0);
        this.dimContainer.filters = [this.darknessFilter];
      } catch (e) {
        console.warn('DarknessInvertFilter initialization fallback:', e);
      }
    }

    this.addChild(this.dimContainer);
  }

  private renderMultiPolygon(graphics: Graphics, multi: ExploredMultiPolygon, color: number, alpha: number) {
    for (const poly of multi) {
      const outer = poly[0];
      if (!outer || outer.length < 3) continue;

      // Rellenar contorno exterior
      graphics.poly(outer.flat());
      graphics.fill({ color, alpha });

      // Cortar únicamente los huecos propios de este polígono resultante
      for (let i = 1; i < poly.length; i++) {
        const hole = poly[i];
        if (!hole || hole.length < 3) continue;
        graphics.poly(hole.flat());
        graphics.cut();
      }
    }
  }

  public getRenderedBounds(): { x: number; y: number; width: number; height: number } | null {
    return this.lastRenderedBounds ? { ...this.lastRenderedBounds } : null;
  }

  public update(
    _renderer: Renderer,
    fogEnabled: boolean,
    isPlayerPreview: boolean,
    visibilities: TokenVisibility[],
    explored: ExploredMultiPolygon,
    bounds: { x: number; y: number; width: number; height: number } | null,
    _gridSize: number,
    revealed: ExploredMultiPolygon = [],
    rememberExplored = false,
    lights: any[] = [],
    showFarLightsInLoS = false
  ) {
    const shouldRenderFog = fogEnabled && (!this.isMaster || isPlayerPreview);
    if (
      !shouldRenderFog ||
      !bounds ||
      !Number.isFinite(bounds.x) ||
      !Number.isFinite(bounds.y) ||
      !Number.isFinite(bounds.width) ||
      !Number.isFinite(bounds.height) ||
      bounds.width <= 0 ||
      bounds.height <= 0
    ) {
      this.unexploredGfx.clear();
      this.exploredDarkGfx.clear();
      this.dimMaskGfx.clear();
      this.lastKey = '';
      this.lastRenderedBounds = null;
      this.visible = false;
      this.lastVisibleRegion = [];
      return;
    }
    this.visible = true;

    // Límites exactos de los mapas actuales (o vista si no hay mapa)
    const bx = bounds.x;
    const by = bounds.y;
    const bw = bounds.width;
    const bh = bounds.height;
    this.lastRenderedBounds = { x: bx, y: by, width: bw, height: bh };

    const visKey = visibilities
      .map(
        (v) =>
          `${v.tokenId}:${Math.round(v.center.x)}:${Math.round(v.center.y)}:${hashPolygonPoints(v.brightPolygon)}:${hashPolygonPoints(v.totalPolygon)}:${v.shape || 'circle'}:${v.coneAngle || 60}:${v.directionOffset || 0}:${Math.round((v.rotation || 0) * 100) / 100}`
      )
      .join('|');
    const lightsKey = lights
      .map(
        (l) =>
          `${l.lightId}:${Math.round(l.center?.x || 0)}:${Math.round(l.center?.y || 0)}:${hashPolygonPoints(l.brightPolygon)}:${hashPolygonPoints(l.totalPolygon)}:${l.shape || 'circle'}:${l.coneAngle || 60}:${l.directionOffset || 0}:${Math.round((l.rotation || 0) * 100) / 100}`
      )
      .join('|');
    const key = `${exploredSignature(explored)}#${exploredSignature(revealed)}#${rememberExplored}#${showFarLightsInLoS}#${visKey}#${lightsKey}#${Math.round(bx)},${Math.round(by)},${Math.round(bw)},${Math.round(bh)}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    performanceMonitor.noteFrameWork('FogLayer');

    const regions = computeFogRegions(
      explored,
      visibilities,
      { x: bx, y: by, width: bw, height: bh },
      revealed,
      rememberExplored,
      lights,
      showFarLightsInLoS
    );
    this.lastVisibleRegion = regions.visible;

    // 1. Dibuja noExplorado con negro opaco
    this.unexploredGfx.clear();
    this.renderMultiPolygon(this.unexploredGfx, regions.noExplorado, FOG_COLOR, 1.0);

    // 2. Dibuja exploradoNoVisible con negro al 65% (si rememberExplored es false, estará vacío)
    this.exploredDarkGfx.clear();
    this.renderMultiPolygon(this.exploredDarkGfx, regions.exploradoNoVisible, FOG_COLOR, EXPLORED_ALPHA);

    // 3. Dibuja visible con degradado continuo hacia negro total (sin corte brusco en radio claro)
    this.dimMaskGfx.clear();

    const maskMulti = revealed && revealed.length > 0
      ? simplifyMulti(safeClip.difference(regions.visible, revealed), REALTIME_MASK_SIMPLIFY_TOLERANCE)
      : regions.visible;

    if (maskMulti.length > 0) {
      // Máscara stencil recortada por las zonas de visión (las paredes cortan en seco)
      this.renderMultiPolygon(this.dimMaskGfx, maskMulti, 0xffffff, 1.0);

      const sources: {
        center: { x: number; y: number };
        rBright: number;
        rTotal: number;
        shape?: 'circle' | 'cone';
        coneAngle?: number;
        directionOffset?: number;
        rotation?: number;
      }[] = [];
      for (const v of visibilities) {
        if (v.center && v.totalRangePx > 0) {
          sources.push({
            center: v.center,
            rBright: v.brightRangePx || 0,
            rTotal: v.totalRangePx,
            shape: v.shape,
            coneAngle: v.coneAngle,
            directionOffset: v.directionOffset,
            rotation: v.rotation
          });
        }
      }
      for (const l of lights) {
        if (l.center && l.totalRangePx > 0) {
          sources.push({
            center: l.center,
            rBright: l.brightRangePx || 0,
            rTotal: l.totalRangePx,
            shape: l.shape,
            coneAngle: l.coneAngle,
            directionOffset: l.directionOffset,
            rotation: l.rotation
          });
        }
      }

      let spriteIdx = 0;
      for (const src of sources) {
        const rBright = src.rBright || 0;
        const rTotal = src.rTotal || 0;
        if (rTotal <= 0) continue;

        let sprite = this.dimSprites[spriteIdx];
        if (!sprite) {
          sprite = new Sprite();
          sprite.anchor.set(0.5);
          this.dimSprites.push(sprite);
          this.dimSpritesContainer.addChild(sprite);
        }
        sprite.visible = true;

        const effectiveR = getApothemRadius(rTotal);
        const ratio = effectiveR > 0 ? Math.min(1.0, rBright / effectiveR) : 1.0;
        const isCone = src.shape === 'cone';
        const coneAngle = src.coneAngle ?? 60;
        const totalAngleRad = (src.rotation || 0) + ((src.directionOffset || 0) * Math.PI) / 180;

        if (this.darknessFilter) {
          // Con filtro de inversión: la textura representa iluminación (1 en claro, 0 en borde)
          // y el modo 'max' garantiza que en solapes manda el que más ilumina sin líneas de corte
          sprite.texture = isCone
            ? getConeTintGradientTexture(ratio, coneAngle)
            : getTintRadialGradientTexture(ratio);
          sprite.tint = 0xffffff;
          sprite.alpha = 1.0;
          sprite.blendMode = 'max';
        } else {
          sprite.texture = getDimRadialGradientTexture(ratio);
          sprite.tint = FOG_COLOR;
          sprite.alpha = 1.0;
          sprite.blendMode = 'normal';
        }

        sprite.position.set(src.center.x, src.center.y);
        sprite.rotation = isCone ? totalAngleRad : 0;
        sprite.width = effectiveR * 2;
        sprite.height = effectiveR * 2;
        spriteIdx++;
      }

      for (let i = spriteIdx; i < this.dimSprites.length; i++) {
        this.dimSprites[i].visible = false;
      }
    } else {
      for (const s of this.dimSprites) {
        s.visible = false;
      }
    }
  }
}
