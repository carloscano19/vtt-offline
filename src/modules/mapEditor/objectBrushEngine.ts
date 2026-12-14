/**
 * objectBrushEngine.ts — Motor puro del Pincel de Objetos (Niveles 2 y 5) y del Pincel por casillas (Nivel 3):
 * - Colocación unitaria por clic y siembra por trazo respetando densidad y separación mínima.
 * - Multiselección aleatoria entre varios assets elegidos (Shift+clic).
 * - Variación de tamaño (±%), giro aleatorio, espejo aleatorio y sombra suave opcional.
 * - Edición en modo Seleccionar: hit-test, caja de selección, mover, girar, escalar, duplicar (Ctrl+D) y borrar (Supr).
 * - Pincel por casillas de Suelos (pintar/borrar casillas completas de la cuadrícula).
 *
 * 100 % puro y local (sin DOM, PixiJS ni Supabase).
 */

import type {
  EditorAssetRef,
  EditorFloorTileCell,
  EditorObjectInstance,
  EditorObjectLayer,
  EditorPoint2D
} from '../../types/mapEditor';

export interface ObjectBrushSettings {
  selectedAssetRefs: EditorAssetRef[];
  /** Radio del pincel de siembra en casillas (ajustable con [ y ]). */
  brushRadiusCells: number;
  /** Objetos por trazo / densidad relativa (0.2 = muy espaciado .. 3.0 = muy denso). */
  density: number;
  /** Separación mínima en píxeles de mundo entre centros de objetos sembrados. */
  minSpacingPx: number;
  /** Escala base (1.0 = tamaño nativo 1:1 -> 1 px de imagen = 1 px de mapa). */
  baseScale: number;
  /** Variación aleatoria de tamaño en ±% (0..60). */
  sizeVariationPct: number;
  /** Variación aleatoria de tono, brillo y saturación al sembrar (0..100 %). */
  toneVariationPct?: number;
  /** Giro aleatorio completo (0..360°) al colocar. */
  randomRotation: boolean;
  /** Espejo horizontal aleatorio al colocar. */
  randomFlip: boolean;
  /** Sombra suave proyectada bajo el objeto. */
  castShadow: boolean;
  opacity: number;
  /** Tamaño base por defecto en px si no se conocen todavía las dimensiones naturales de la imagen. */
  defaultSizePx: number;
  /** Modo del pincel de siembra: 'paint' (sembrar) o 'erase' (goma). */
  mode?: 'paint' | 'erase';
}

export const DEFAULT_OBJECT_BRUSH_SETTINGS: ObjectBrushSettings = {
  selectedAssetRefs: [],
  brushRadiusCells: 2.5,
  density: 1,
  minSpacingPx: 140,
  baseScale: 1,
  sizeVariationPct: 15,
  toneVariationPct: 15,
  randomRotation: true,
  randomFlip: true,
  castShadow: true,
  opacity: 1,
  defaultSizePx: 256,
  mode: 'paint'
};

export const OBJECT_BRUSH_RADIUS_MIN_CELLS = 0.5;
export const OBJECT_BRUSH_RADIUS_MAX_CELLS = 8;

/**
 * Ajusta el radio del pincel de siembra de objetos con las teclas `[` y `]`.
 */
export function stepObjectBrushRadiusCells(currentCells: number, key: string): number | null {
  if (key !== '[' && key !== ']') return null;
  const safe = Number.isFinite(currentCells) ? currentCells : DEFAULT_OBJECT_BRUSH_SETTINGS.brushRadiusCells;
  const delta = key === ']' ? 0.5 : -0.5;
  const next = Math.round(clamp(safe + delta, OBJECT_BRUSH_RADIUS_MIN_CELLS, OBJECT_BRUSH_RADIUS_MAX_CELLS) * 10) / 10;
  return next;
}

/**
 * Muestrea un punto aleatorio dentro del círculo de radio `radiusPx` centrado en `center`,
 * con mayor densidad de probabilidad en el centro y menor hacia el borde exterior
 * (ideal para crear bosquecillos y pedregales naturales en lugar de filas).
 */
export function sampleCenterWeightedPointInCircle(
  center: EditorPoint2D,
  radiusPx: number,
  rng: () => number
): EditorPoint2D {
  const safeR = Math.max(0, Number.isFinite(radiusPx) ? radiusPx : 0);
  if (safeR <= 0) return { x: center.x, y: center.y };
  const angle = rng() * Math.PI * 2;
  // Con u ~ U(0,1), r = R * u^1.25 concentra mayor densidad por unidad de área cerca del centro
  // mientras sigue repartiendo puntos de forma natural hasta el borde exterior del círculo.
  const r = safeR * Math.pow(clamp(rng(), 0, 1), 1.25);
  return {
    x: center.x + Math.cos(angle) * r,
    y: center.y + Math.sin(angle) * r
  };
}

/**
 * Resuelve las dimensiones de renderizado en píxeles de mapa para un objeto a escala nativa 1:1
 * (1 px de la textura original = 1 px de mapa; 256 px = 1 casilla estándar de Dungeondraft/FA).
 * Si la textura real está cargada, sus dimensiones nativas tienen prioridad sobre cualquier fallback previo.
 */
export interface ObjectToneValues {
  hueDeg: number;
  brightnessPct: number;
  saturationPct: number;
}

export interface ObjectTonePreset {
  id: 'normal' | 'darker' | 'autumn' | 'dry';
  label: string;
  hueDeg: number;
  brightnessPct: number;
  saturationPct: number;
}

export const OBJECT_TONE_PRESETS: readonly ObjectTonePreset[] = [
  { id: 'normal', label: 'Normal', hueDeg: 0, brightnessPct: 0, saturationPct: 0 },
  { id: 'darker', label: 'Más oscuro', hueDeg: 0, brightnessPct: -25, saturationPct: -8 },
  { id: 'autumn', label: 'Otoñal', hueDeg: -38, brightnessPct: 4, saturationPct: 18 },
  { id: 'dry', label: 'Seco', hueDeg: -26, brightnessPct: -6, saturationPct: -48 }
];

/**
 * Generador pseudoaleatorio determinista (Mulberry32) para siembras reproducibles con semilla.
 */
export function createSeededRng(seed: number): () => number {
  let state = (Math.floor(seed) || 1) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getObjectEffectiveScaleY(
  obj: Pick<EditorObjectInstance, 'scale' | 'scaleY'>
): number {
  const sx = Math.max(0.1, Number.isFinite(obj.scale) ? obj.scale : 1);
  return typeof obj.scaleY === 'number' && Number.isFinite(obj.scaleY) && obj.scaleY > 0
    ? Math.max(0.1, obj.scaleY)
    : sx;
}

export function hasCustomObjectTone(
  obj: Pick<EditorObjectInstance, 'hueDeg' | 'brightnessPct' | 'saturationPct'> | null | undefined
): boolean {
  if (!obj) return false;
  return (
    Math.abs(obj.hueDeg || 0) >= 0.5 ||
    Math.abs(obj.brightnessPct || 0) >= 0.5 ||
    Math.abs(obj.saturationPct || 0) >= 0.5
  );
}

/**
 * Genera una variación sutil y orgánica de tono, brillo y saturación en función de `toneVariationPct` (0..100).
 */
export function computeToneVariationFromPct(
  toneVariationPct: number | undefined,
  rng: () => number
): ObjectToneValues {
  const pct = clamp(Number.isFinite(toneVariationPct) ? toneVariationPct! : 0, 0, 100) / 100;
  if (pct <= 0) {
    return { hueDeg: 0, brightnessPct: 0, saturationPct: 0 };
  }
  const hueDeg = Math.round((rng() * 2 - 1) * 28 * pct);
  const brightnessPct = Math.round((rng() * 2 - 1) * 22 * pct);
  const saturationPct = Math.round((rng() * 2 - 1) * 26 * pct);
  return { hueDeg, brightnessPct, saturationPct };
}

/**
 * Redondea un ángulo en radianes al múltiplo más cercano de `stepDeg` (p. ej. 15° con Shift).
 */
export function snapAngleToStepRad(angleRad: number, stepDeg = 15): number {
  const stepRad = (stepDeg * Math.PI) / 180;
  if (!Number.isFinite(stepRad) || stepRad <= 0) return angleRad;
  return Math.round(angleRad / stepRad) * stepRad;
}

/**
 * Construye una cadena `ctx.filter` equivalente para un objeto con tono/brillo/saturación.
 */
export function buildCanvasFilterForObjectTone(
  obj: Pick<EditorObjectInstance, 'hueDeg' | 'brightnessPct' | 'saturationPct'>
): string {
  if (!hasCustomObjectTone(obj)) return 'none';
  const parts: string[] = [];
  if (obj.hueDeg) parts.push(`hue-rotate(${Math.round(obj.hueDeg)}deg)`);
  if (obj.brightnessPct) {
    const b = Math.max(20, Math.round(100 + obj.brightnessPct));
    parts.push(`brightness(${b}%)`);
  }
  if (obj.saturationPct) {
    const s = Math.max(0, Math.round(100 + obj.saturationPct));
    parts.push(`saturate(${s}%)`);
  }
  return parts.length > 0 ? parts.join(' ') : 'none';
}

/**
 * Aplica tono (`hueDeg`), brillo (`brightnessPct`) y saturación (`saturationPct`) píxel a píxel
 * sobre un buffer RGBA (Uint8ClampedArray), preservando el canal alfa intacto.
 * Usado al hornear objetos en la exportación `.dd2vtt` para resultados deterministas en cualquier navegador.
 */
export function applyToneToRgbaBuffer(
  data: Uint8ClampedArray,
  tone: Pick<EditorObjectInstance, 'hueDeg' | 'brightnessPct' | 'saturationPct'>
): void {
  if (!hasCustomObjectTone(tone)) return;
  const hueShift = ((tone.hueDeg || 0) % 360 + 360) % 360;
  const brightMul = Math.max(0.2, 1 + (tone.brightnessPct || 0) / 100);
  const satMul = Math.max(0, 1 + (tone.saturationPct || 0) / 100);

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    let r = data[i] / 255;
    let g = data[i + 1] / 255;
    let b = data[i + 2] / 255;

    // RGB -> HSL
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let h = 0;
    let s = 0;
    let l = (max + min) * 0.5;
    const d = max - min;
    if (d > 1e-6) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) {
        h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      } else if (max === g) {
        h = ((b - r) / d + 2) * 60;
      } else {
        h = ((r - g) / d + 4) * 60;
      }
    }

    h = (h + hueShift) % 360;
    s = clamp(s * satMul, 0, 1);
    l = clamp(l * brightMul, 0, 1);

    // HSL -> RGB
    if (s <= 1e-6) {
      r = g = b = l;
    } else {
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      const hk = h / 360;
      const hue2rgb = (t: number) => {
        let tt = t;
        if (tt < 0) tt += 1;
        if (tt > 1) tt -= 1;
        if (tt < 1 / 6) return p + (q - p) * 6 * tt;
        if (tt < 1 / 2) return q;
        if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
        return p;
      };
      r = hue2rgb(hk + 1 / 3);
      g = hue2rgb(hk);
      b = hue2rgb(hk - 1 / 3);
    }

    data[i] = Math.max(0, Math.min(255, Math.round(r * 255)));
    data[i + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
    data[i + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
  }
}

export function resolveNativeObjectDisplaySize(
  obj: Pick<EditorObjectInstance, 'baseWidthPx' | 'baseHeightPx' | 'scale' | 'scaleY'>,
  nativeTextureDims?: { width: number; height: number } | null
): { baseWidthPx: number; baseHeightPx: number; displayWidthPx: number; displayHeightPx: number } {
  const hasNative =
    Boolean(nativeTextureDims) &&
    Number.isFinite(nativeTextureDims!.width) &&
    Number.isFinite(nativeTextureDims!.height) &&
    nativeTextureDims!.width > 0 &&
    nativeTextureDims!.height > 0;
  const baseWidthPx = hasNative
    ? nativeTextureDims!.width
    : obj.baseWidthPx > 0
    ? obj.baseWidthPx
    : 256;
  const baseHeightPx = hasNative
    ? nativeTextureDims!.height
    : obj.baseHeightPx > 0
    ? obj.baseHeightPx
    : 256;
  const scaleX = Math.max(0.1, Number.isFinite(obj.scale) ? obj.scale : 1);
  const scaleY = getObjectEffectiveScaleY(obj);
  return {
    baseWidthPx,
    baseHeightPx,
    displayWidthPx: Math.max(8, baseWidthPx * scaleX),
    displayHeightPx: Math.max(8, baseHeightPx * scaleY)
  };
}

export interface AssetDimensionsLookup {
  (ref: EditorAssetRef): { width: number; height: number } | null;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function pickRandomAssetRef(
  refs: readonly EditorAssetRef[],
  rng: () => number
): EditorAssetRef | null {
  if (!refs || refs.length === 0) return null;
  if (refs.length === 1) return refs[0];
  const idx = Math.min(refs.length - 1, Math.floor(rng() * refs.length));
  return refs[idx];
}

function computeRandomizedScale(
  baseScale: number,
  sizeVariationPct: number,
  rng: () => number
): number {
  const safeBase = Math.max(0.1, Number.isFinite(baseScale) ? baseScale : 1);
  const pct = clamp(Number.isFinite(sizeVariationPct) ? sizeVariationPct : 0, 0, 80) / 100;
  if (pct <= 0) return safeBase;
  const factor = 1 + (rng() * 2 - 1) * pct;
  return Math.max(0.1, safeBase * factor);
}

/**
 * Crea 1 objeto en `point` (para clic simple con el Pincel de Objetos).
 */
export function createSingleObjectInstance(
  point: EditorPoint2D,
  layer: EditorObjectLayer,
  settings: ObjectBrushSettings,
  existingCount: number,
  options?: {
    rng?: () => number;
    seed?: number;
    dimensionsLookup?: AssetDimensionsLookup;
    explicitAssetRef?: EditorAssetRef;
  }
): EditorObjectInstance | null {
  const rng = options?.rng ?? (options?.seed !== undefined ? createSeededRng(options.seed) : Math.random);
  const assetRef =
    options?.explicitAssetRef ?? pickRandomAssetRef(settings.selectedAssetRefs, rng);
  if (!assetRef || !assetRef.folderId || !assetRef.relativePath) return null;

  const dims = options?.dimensionsLookup?.(assetRef);
  const fallbackSize = Math.max(32, settings.defaultSizePx || 256);
  const baseWidthPx = dims && dims.width > 0 ? dims.width : fallbackSize;
  const baseHeightPx = dims && dims.height > 0 ? dims.height : fallbackSize;

  const scale = computeRandomizedScale(settings.baseScale, settings.sizeVariationPct, rng);
  const rotationRad = settings.randomRotation ? rng() * Math.PI * 2 : 0;
  const flipX = settings.randomFlip ? rng() >= 0.5 : false;
  const tone = computeToneVariationFromPct(settings.toneVariationPct, rng);

  return {
    id: `ed_obj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    layer,
    assetRef: {
      folderId: assetRef.folderId,
      relativePath: assetRef.relativePath,
      ...(assetRef.name ? { name: assetRef.name } : {})
    },
    x: point.x,
    y: point.y,
    baseWidthPx,
    baseHeightPx,
    scale,
    rotationRad,
    flipX,
    flipY: false,
    castShadow: Boolean(settings.castShadow),
    opacity: clamp(Number.isFinite(settings.opacity) ? settings.opacity : 1, 0.1, 1),
    ...(tone.hueDeg !== 0 ? { hueDeg: tone.hueDeg } : {}),
    ...(tone.brightnessPct !== 0 ? { brightnessPct: tone.brightnessPct } : {}),
    ...(tone.saturationPct !== 0 ? { saturationPct: tone.saturationPct } : {}),
    zIndex: existingCount
  };
}

function isFarEnoughFromAll(
  x: number,
  y: number,
  minSpacingPx: number,
  pool: ReadonlyArray<Pick<EditorObjectInstance, 'x' | 'y' | 'layer'>>,
  layer: EditorObjectLayer
): boolean {
  if (minSpacingPx <= 0) return true;
  const minSq = minSpacingPx * minSpacingPx;
  for (const item of pool) {
    if (item.layer !== layer) continue;
    const dx = item.x - x;
    const dy = item.y - y;
    if (dx * dx + dy * dy < minSq) return false;
  }
  return true;
}

/**
 * Siembra múltiples objetos dentro del círculo del pincel a lo largo de un trazo arrastrado respetando:
 * - `settings.brushRadiusCells` (radio del círculo de siembra; más densidad en el centro, menos en el borde)
 * - `settings.density` (cantidad de intentos por paso)
 * - `settings.minSpacingPx` (ningún par en la misma capa queda más cerca que esta separación mínima)
 * - `settings.sizeVariationPct`, `settings.randomRotation`, `settings.randomFlip`
 */
export function scatterObjectsAlongStroke(
  strokePoints: readonly EditorPoint2D[],
  layer: EditorObjectLayer,
  settings: ObjectBrushSettings,
  existingObjects: readonly EditorObjectInstance[],
  options?: {
    rng?: () => number;
    seed?: number;
    dimensionsLookup?: AssetDimensionsLookup;
    maxNewObjects?: number;
    pixelsPerGrid?: number;
  }
): EditorObjectInstance[] {
  if (strokePoints.length === 0 || settings.selectedAssetRefs.length === 0) return [];
  const rng =
    options?.rng ?? (options?.seed !== undefined ? createSeededRng(options.seed) : Math.random);
  const density = clamp(Number.isFinite(settings.density) ? settings.density : 1, 0.2, 4);
  const minSpacing = Math.max(16, Number.isFinite(settings.minSpacingPx) ? settings.minSpacingPx : 120);
  const pixelsPerGrid = Math.max(32, options?.pixelsPerGrid ?? 256);
  const radiusCells = clamp(
    Number.isFinite(settings.brushRadiusCells)
      ? settings.brushRadiusCells
      : DEFAULT_OBJECT_BRUSH_SETTINGS.brushRadiusCells,
    OBJECT_BRUSH_RADIUS_MIN_CELLS,
    OBJECT_BRUSH_RADIUS_MAX_CELLS
  );
  const brushRadiusPx = Math.max(minSpacing * 0.45, radiusCells * pixelsPerGrid);
  const maxNew = options?.maxNewObjects ?? 200;

  // Paso proporcional al radio y a la densidad para ir poblando todo el círculo al mover el ratón
  const stepDist = Math.max(
    minSpacing * 0.45,
    Math.min(brushRadiusPx * 0.55, minSpacing / Math.sqrt(density))
  );
  const areaFactor = clamp(brushRadiusPx / Math.max(96, minSpacing), 1, 4.5);
  const attemptsPerStep = Math.max(1, Math.round(density * areaFactor * 1.45));

  const created: EditorObjectInstance[] = [];
  const checkPool: Array<Pick<EditorObjectInstance, 'x' | 'y' | 'layer'>> = existingObjects.map(
    (o) => ({ x: o.x, y: o.y, layer: o.layer })
  );

  const trySpawnInsideBrush = (cx: number, cy: number, allowScatter: boolean) => {
    if (created.length >= maxNew) return;
    const attempts = allowScatter ? attemptsPerStep : 1;
    for (let a = 0; a < attempts; a++) {
      if (created.length >= maxNew) return;
      const pt = allowScatter
        ? sampleCenterWeightedPointInCircle({ x: cx, y: cy }, brushRadiusPx, rng)
        : { x: cx, y: cy };
      if (!isFarEnoughFromAll(pt.x, pt.y, minSpacing, checkPool, layer)) continue;

      const obj = createSingleObjectInstance(
        pt,
        layer,
        settings,
        existingObjects.length + created.length,
        { rng, dimensionsLookup: options?.dimensionsLookup }
      );
      if (obj) {
        created.push(obj);
        checkPool.push({ x: obj.x, y: obj.y, layer: obj.layer });
      }
    }
  };

  // Sembrar al principio del trazo
  trySpawnInsideBrush(strokePoints[0].x, strokePoints[0].y, false);

  let carry = 0;
  for (let i = 1; i < strokePoints.length; i++) {
    const p0 = strokePoints[i - 1];
    const p1 = strokePoints[i];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 1e-3) continue;

    let d = stepDist - carry;
    while (d <= segLen) {
      const t = d / segLen;
      const sx = p0.x + dx * t;
      const sy = p0.y + dy * t;
      trySpawnInsideBrush(sx, sy, true);
      d += stepDist;
    }
    carry = segLen - (d - stepDist);
  }

  return created;
}

export interface LiveObjectScatterState {
  lastPoint: EditorPoint2D;
  carry: number;
  spawnedCount: number;
  maxNewObjects: number;
}

/**
 * Inicia un trazo de siembra en tiempo real al pulsar el ratón:
 * crea inmediatamente el primer objeto en `startPoint` (para que se vea al instante,
 * sin esperar a soltar) y devuelve el estado incremental del trazo.
 */
export function startLiveObjectScatterStroke(
  startPoint: EditorPoint2D,
  layer: EditorObjectLayer,
  settings: ObjectBrushSettings,
  existingObjects: readonly EditorObjectInstance[],
  options?: {
    rng?: () => number;
    dimensionsLookup?: AssetDimensionsLookup;
    maxNewObjects?: number;
  }
): { state: LiveObjectScatterState; created: EditorObjectInstance[] } {
  const maxNew = options?.maxNewObjects ?? 200;
  const state: LiveObjectScatterState = {
    lastPoint: { x: startPoint.x, y: startPoint.y },
    carry: 0,
    spawnedCount: 0,
    maxNewObjects: maxNew
  };

  if (settings.selectedAssetRefs.length === 0) {
    return { state, created: [] };
  }

  const obj = createSingleObjectInstance(
    startPoint,
    layer,
    settings,
    existingObjects.length,
    { rng: options?.rng, dimensionsLookup: options?.dimensionsLookup }
  );
  if (!obj) {
    return { state, created: [] };
  }

  state.spawnedCount = 1;
  return { state, created: [obj] };
}

/**
 * Avanza un trazo de siembra en tiempo real durante `pointerMove`:
 * reparte objetos al azar DENTRO de todo el círculo del pincel (más densidad en el centro,
 * menos en el borde), formando bosquecillos y grupos naturales y respetando la separación mínima.
 */
export function advanceLiveObjectScatterStroke(
  state: LiveObjectScatterState,
  nextPoint: EditorPoint2D,
  layer: EditorObjectLayer,
  settings: ObjectBrushSettings,
  existingObjects: readonly EditorObjectInstance[],
  options?: {
    rng?: () => number;
    dimensionsLookup?: AssetDimensionsLookup;
    pixelsPerGrid?: number;
  }
): EditorObjectInstance[] {
  if (settings.selectedAssetRefs.length === 0 || state.spawnedCount >= state.maxNewObjects) {
    state.lastPoint = { x: nextPoint.x, y: nextPoint.y };
    return [];
  }

  const rng = options?.rng ?? Math.random;
  const density = clamp(Number.isFinite(settings.density) ? settings.density : 1, 0.2, 4);
  const minSpacing = Math.max(16, Number.isFinite(settings.minSpacingPx) ? settings.minSpacingPx : 120);
  const pixelsPerGrid = Math.max(32, options?.pixelsPerGrid ?? 256);
  const radiusCells = clamp(
    Number.isFinite(settings.brushRadiusCells)
      ? settings.brushRadiusCells
      : DEFAULT_OBJECT_BRUSH_SETTINGS.brushRadiusCells,
    OBJECT_BRUSH_RADIUS_MIN_CELLS,
    OBJECT_BRUSH_RADIUS_MAX_CELLS
  );
  const brushRadiusPx = Math.max(minSpacing * 0.45, radiusCells * pixelsPerGrid);
  const stepDist = Math.max(
    minSpacing * 0.45,
    Math.min(brushRadiusPx * 0.55, minSpacing / Math.sqrt(density))
  );
  const areaFactor = clamp(brushRadiusPx / Math.max(96, minSpacing), 1, 4.5);
  const attemptsPerStep = Math.max(1, Math.round(density * areaFactor * 1.45));

  const p0 = state.lastPoint;
  const dx = nextPoint.x - p0.x;
  const dy = nextPoint.y - p0.y;
  const segLen = Math.hypot(dx, dy);
  if (segLen < 1e-3) return [];

  const created: EditorObjectInstance[] = [];
  const checkPool: Array<Pick<EditorObjectInstance, 'x' | 'y' | 'layer'>> = existingObjects.map(
    (o) => ({ x: o.x, y: o.y, layer: o.layer })
  );

  let d = stepDist - state.carry;
  while (d <= segLen && state.spawnedCount < state.maxNewObjects) {
    const t = d / segLen;
    const sx = p0.x + dx * t;
    const sy = p0.y + dy * t;

    for (let a = 0; a < attemptsPerStep; a++) {
      if (state.spawnedCount >= state.maxNewObjects) break;
      const pt = sampleCenterWeightedPointInCircle({ x: sx, y: sy }, brushRadiusPx, rng);
      if (!isFarEnoughFromAll(pt.x, pt.y, minSpacing, checkPool, layer)) continue;

      const obj = createSingleObjectInstance(
        pt,
        layer,
        settings,
        existingObjects.length + created.length,
        { rng, dimensionsLookup: options?.dimensionsLookup }
      );
      if (obj) {
        created.push(obj);
        checkPool.push({ x: obj.x, y: obj.y, layer: obj.layer });
        state.spawnedCount += 1;
      }
    }
    d += stepDist;
  }

  state.carry = segLen - (d - stepDist);
  state.lastPoint = { x: nextPoint.x, y: nextPoint.y };
  return created;
}

/**
 * Crea 1 pieza limpia para el modo "Colocar" (por defecto en Nivel 5 Interior):
 * usa exactamente `baseScale` y orientación inicial `0`, sin sembrar ni girar al azar.
 */
export function createPlacedObjectInstance(
  point: EditorPoint2D,
  layer: EditorObjectLayer,
  settings: ObjectBrushSettings,
  existingCount: number,
  options?: {
    rng?: () => number;
    dimensionsLookup?: AssetDimensionsLookup;
    explicitAssetRef?: EditorAssetRef;
  }
): EditorObjectInstance | null {
  const rng = options?.rng ?? Math.random;
  const assetRef =
    options?.explicitAssetRef ?? pickRandomAssetRef(settings.selectedAssetRefs, rng);
  if (!assetRef || !assetRef.folderId || !assetRef.relativePath) return null;

  const dims = options?.dimensionsLookup?.(assetRef);
  const fallbackSize = Math.max(32, settings.defaultSizePx || 256);
  const baseWidthPx = dims && dims.width > 0 ? dims.width : fallbackSize;
  const baseHeightPx = dims && dims.height > 0 ? dims.height : fallbackSize;
  const scale = Math.max(0.1, Number.isFinite(settings.baseScale) ? settings.baseScale : 1);

  return {
    id: `ed_obj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    layer,
    assetRef: {
      folderId: assetRef.folderId,
      relativePath: assetRef.relativePath,
      ...(assetRef.name ? { name: assetRef.name } : {})
    },
    x: point.x,
    y: point.y,
    baseWidthPx,
    baseHeightPx,
    scale,
    rotationRad: 0,
    flipX: false,
    flipY: false,
    castShadow: Boolean(settings.castShadow),
    opacity: clamp(Number.isFinite(settings.opacity) ? settings.opacity : 1, 0.1, 1),
    zIndex: existingCount
  };
}

/**
 * Calcula el ángulo de giro (radianes) de una pieza recién colocada cuando el usuario
 * arrastra el ratón tras hacer clic en modo "Colocar".
 * Si `snapStepRad` > 0 (p. ej. con Shift), redondea al múltiplo más cercano (p. ej. 15°).
 */
export function computePlaceRotationAngle(
  origin: EditorPoint2D,
  cursor: EditorPoint2D,
  snapStepRad = 0
): number {
  let angle = Math.atan2(cursor.y - origin.y, cursor.x - origin.x);
  if (snapStepRad > 0) {
    angle = Math.round(angle / snapStepRad) * snapStepRad;
  }
  return angle;
}

export function getObjectHalfExtents(obj: EditorObjectInstance): { halfW: number; halfH: number } {
  const sx = Math.max(0.1, obj.scale || 1);
  const sy = getObjectEffectiveScaleY(obj);
  return {
    halfW: Math.max(18, (obj.baseWidthPx * sx) / 2),
    halfH: Math.max(18, (obj.baseHeightPx * sy) / 2)
  };
}

/**
 * Hit-test en coordenadas locales rotadas del objeto (devuelve el superior que contenga el punto).
 */
export function findTopmostObjectAt(
  objects: readonly EditorObjectInstance[],
  worldX: number,
  worldY: number,
  layerFilter?: EditorObjectLayer | null
): EditorObjectInstance | null {
  for (let i = objects.length - 1; i >= 0; i--) {
    const obj = objects[i];
    if (layerFilter && obj.layer !== layerFilter) continue;
    const dx = worldX - obj.x;
    const dy = worldY - obj.y;
    const cos = Math.cos(-obj.rotationRad);
    const sin = Math.sin(-obj.rotationRad);
    const lx = dx * cos - dy * sin;
    const ly = dx * sin + dy * cos;
    const { halfW, halfH } = getObjectHalfExtents(obj);
    if (Math.abs(lx) <= halfW && Math.abs(ly) <= halfH) {
      return obj;
    }
  }
  return null;
}

/**
 * Devuelve los IDs de los objetos cuyo centro cae dentro de una caja de selección rectangular.
 */
export function findObjectsInSelectionBox(
  objects: readonly EditorObjectInstance[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  layerFilter?: EditorObjectLayer | null
): string[] {
  const minX = Math.min(x0, x1);
  const maxX = Math.max(x0, x1);
  const minY = Math.min(y0, y1);
  const maxY = Math.max(y0, y1);

  return objects
    .filter((obj) => {
      if (layerFilter && obj.layer !== layerFilter) return false;
      return obj.x >= minX && obj.x <= maxX && obj.y >= minY && obj.y <= maxY;
    })
    .map((o) => o.id);
}

export function translateObjects(
  objects: readonly EditorObjectInstance[],
  selectedIds: ReadonlyArray<string>,
  dx: number,
  dy: number
): EditorObjectInstance[] {
  const idSet = new Set(selectedIds);
  return objects.map((obj) =>
    idSet.has(obj.id) ? { ...obj, x: obj.x + dx, y: obj.y + dy } : obj
  );
}

export function rotateObjectsBy(
  objects: readonly EditorObjectInstance[],
  selectedIds: ReadonlyArray<string>,
  deltaRad: number
): EditorObjectInstance[] {
  const idSet = new Set(selectedIds);
  return objects.map((obj) =>
    idSet.has(obj.id) ? { ...obj, rotationRad: obj.rotationRad + deltaRad } : obj
  );
}

export function setObjectRotation(
  objects: readonly EditorObjectInstance[],
  id: string,
  rotationRad: number
): EditorObjectInstance[] {
  return objects.map((obj) => (obj.id === id ? { ...obj, rotationRad } : obj));
}

export function setObjectScale(
  objects: readonly EditorObjectInstance[],
  id: string,
  scale: number
): EditorObjectInstance[] {
  return setObjectsScale(objects, [id], scale);
}

/**
 * Aplica escala uniforme a 1 o varios objetos seleccionados (limpiando `scaleY` independiente).
 */
export function setObjectsScale(
  objects: readonly EditorObjectInstance[],
  selectedIds: ReadonlyArray<string>,
  scale: number
): EditorObjectInstance[] {
  const safe = clamp(Number.isFinite(scale) ? scale : 1, 0.15, 6);
  const idSet = new Set(selectedIds);
  return objects.map((obj) => {
    if (!idSet.has(obj.id)) return obj;
    const { scaleY: _ignored, ...rest } = obj;
    return { ...rest, scale: safe };
  });
}

/**
 * Rota 1 o varios objetos alrededor del centro común de la selección.
 * - Con 1 objeto: rota sobre su propio centro.
 * - Con N > 1 objetos: rota tanto la posición de cada objeto alrededor del centroide del grupo como su ángulo propio.
 */
export function rotateObjectsAroundCenter(
  objects: readonly EditorObjectInstance[],
  selectedIds: ReadonlyArray<string>,
  deltaRad: number
): EditorObjectInstance[] {
  const idSet = new Set(selectedIds);
  const selected = objects.filter((o) => idSet.has(o.id));
  if (selected.length === 0) return objects as EditorObjectInstance[];
  if (selected.length === 1) {
    return rotateObjectsBy(objects, selectedIds, deltaRad);
  }
  const cx = selected.reduce((sum, o) => sum + o.x, 0) / selected.length;
  const cy = selected.reduce((sum, o) => sum + o.y, 0) / selected.length;
  const cos = Math.cos(deltaRad);
  const sin = Math.sin(deltaRad);
  return objects.map((obj) => {
    if (!idSet.has(obj.id)) return obj;
    const dx = obj.x - cx;
    const dy = obj.y - cy;
    return {
      ...obj,
      x: cx + dx * cos - dy * sin,
      y: cy + dx * sin + dy * cos,
      rotationRad: obj.rotationRad + deltaRad
    };
  });
}

/**
 * Escala 1 o varios objetos desde un snapshot inicial (útil durante el arrastre de las asas de esquina).
 * - Si `keepAspect === true`: aplica el mismo factor en X e Y (manteniendo proporción).
 * - Si `keepAspect === false`: permite estirar X e Y de forma independiente.
 * - En selección múltiple (N > 1): escala además las posiciones respecto al centroide inicial del grupo.
 */
export function scaleObjectsFromSnapshot(
  baseObjects: readonly EditorObjectInstance[],
  selectedIds: ReadonlyArray<string>,
  factorX: number,
  factorY: number,
  keepAspect = true
): EditorObjectInstance[] {
  const idSet = new Set(selectedIds);
  const selected = baseObjects.filter((o) => idSet.has(o.id));
  if (selected.length === 0) return baseObjects as EditorObjectInstance[];

  const fx = clamp(Number.isFinite(factorX) ? factorX : 1, 0.1, 10);
  const fy = keepAspect ? fx : clamp(Number.isFinite(factorY) ? factorY : fx, 0.1, 10);

  if (selected.length === 1) {
    return baseObjects.map((obj) => {
      if (!idSet.has(obj.id)) return obj;
      const nextScaleX = clamp(obj.scale * fx, 0.15, 6);
      const nextScaleY = clamp(getObjectEffectiveScaleY(obj) * fy, 0.15, 6);
      if (Math.abs(nextScaleX - nextScaleY) < 1e-4) {
        const { scaleY: _ignored, ...rest } = obj;
        return { ...rest, scale: nextScaleX };
      }
      return { ...obj, scale: nextScaleX, scaleY: nextScaleY };
    });
  }

  const cx = selected.reduce((sum, o) => sum + o.x, 0) / selected.length;
  const cy = selected.reduce((sum, o) => sum + o.y, 0) / selected.length;
  return baseObjects.map((obj) => {
    if (!idSet.has(obj.id)) return obj;
    const nextScaleX = clamp(obj.scale * fx, 0.15, 6);
    const nextScaleY = clamp(getObjectEffectiveScaleY(obj) * fy, 0.15, 6);
    const nextX = cx + (obj.x - cx) * fx;
    const nextY = cy + (obj.y - cy) * fy;
    if (Math.abs(nextScaleX - nextScaleY) < 1e-4) {
      const { scaleY: _ignored, ...rest } = obj;
      return { ...rest, x: nextX, y: nextY, scale: nextScaleX };
    }
    return { ...obj, x: nextX, y: nextY, scale: nextScaleX, scaleY: nextScaleY };
  });
}

/**
 * Actualiza el tono (hueDeg), brillo (brightnessPct) y/o saturación (saturationPct) de 1 o N objetos seleccionados.
 */
export function setObjectsTone(
  objects: readonly EditorObjectInstance[],
  selectedIds: ReadonlyArray<string>,
  patch: Partial<ObjectToneValues>
): EditorObjectInstance[] {
  const idSet = new Set(selectedIds);
  return objects.map((obj) => {
    if (!idSet.has(obj.id)) return obj;
    const nextHue =
      patch.hueDeg !== undefined
        ? Math.round(clamp(patch.hueDeg, -180, 180))
        : obj.hueDeg || 0;
    const nextBright =
      patch.brightnessPct !== undefined
        ? Math.round(clamp(patch.brightnessPct, -60, 60))
        : obj.brightnessPct || 0;
    const nextSat =
      patch.saturationPct !== undefined
        ? Math.round(clamp(patch.saturationPct, -100, 100))
        : obj.saturationPct || 0;

    const { hueDeg: _h, brightnessPct: _b, saturationPct: _s, ...rest } = obj;
    return {
      ...rest,
      ...(nextHue !== 0 ? { hueDeg: nextHue } : {}),
      ...(nextBright !== 0 ? { brightnessPct: nextBright } : {}),
      ...(nextSat !== 0 ? { saturationPct: nextSat } : {})
    };
  });
}

/**
 * Restablece el tono, brillo y saturación a valores neutros (0, 0, 0) en los objetos seleccionados.
 */
export function resetObjectsTone(
  objects: readonly EditorObjectInstance[],
  selectedIds: ReadonlyArray<string>
): EditorObjectInstance[] {
  return setObjectsTone(objects, selectedIds, {
    hueDeg: 0,
    brightnessPct: 0,
    saturationPct: 0
  });
}

/**
 * Calcula las asas del gizmo (4 esquinas, centro superior, tirador de rotación y centroide)
 * para 1 objeto (orientado) o para un grupo de N > 1 objetos (envolvente común).
 */
export function getSelectionGroupGizmoHandles(
  selectedObjects: readonly EditorObjectInstance[],
  rotateHandleOffsetPx = 46
): {
  centerX: number;
  centerY: number;
  halfW: number;
  halfH: number;
  corners: [EditorPoint2D, EditorPoint2D, EditorPoint2D, EditorPoint2D];
  rotateHandle: EditorPoint2D;
  topCenter: EditorPoint2D;
} | null {
  if (!selectedObjects || selectedObjects.length === 0) return null;
  if (selectedObjects.length === 1) {
    const obj = selectedObjects[0];
    const single = getObjectGizmoHandles(obj, rotateHandleOffsetPx);
    const { halfW, halfH } = getObjectHalfExtents(obj);
    return {
      centerX: obj.x,
      centerY: obj.y,
      halfW,
      halfH,
      ...single
    };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const obj of selectedObjects) {
    const g = getObjectGizmoHandles(obj, 0);
    for (const c of g.corners) {
      if (c.x < minX) minX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.x > maxX) maxX = c.x;
      if (c.y > maxY) maxY = c.y;
    }
  }
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const halfW = Math.max(18, (maxX - minX) / 2);
  const halfH = Math.max(18, (maxY - minY) / 2);
  return {
    centerX,
    centerY,
    halfW,
    halfH,
    corners: [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY }
    ],
    topCenter: { x: centerX, y: minY },
    rotateHandle: { x: centerX, y: minY - rotateHandleOffsetPx }
  };
}

/**
 * Duplica los objetos seleccionados con un desplazamiento suave (Ctrl+D) y devuelve
 * la nueva lista completa más los IDs recién creados para dejarlos seleccionados.
 */
export function duplicateObjects(
  objects: readonly EditorObjectInstance[],
  selectedIds: ReadonlyArray<string>,
  offsetPx = 48
): { objects: EditorObjectInstance[]; duplicatedIds: string[] } {
  const idSet = new Set(selectedIds);
  const copies: EditorObjectInstance[] = [];
  const duplicatedIds: string[] = [];

  for (const obj of objects) {
    if (!idSet.has(obj.id)) continue;
    const newId = `ed_obj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${copies.length}`;
    copies.push({
      ...obj,
      id: newId,
      assetRef: { ...obj.assetRef },
      x: obj.x + offsetPx,
      y: obj.y + offsetPx,
      zIndex: objects.length + copies.length
    });
    duplicatedIds.push(newId);
  }

  return {
    objects: [...objects, ...copies],
    duplicatedIds
  };
}

export function deleteObjectsByIds(
  objects: readonly EditorObjectInstance[],
  selectedIds: ReadonlyArray<string>
): EditorObjectInstance[] {
  const idSet = new Set(selectedIds);
  return objects.filter((obj) => !idSet.has(obj.id));
}

/**
 * Calcula las posiciones en mundo de las 4 esquinas y el asa de rotación del gizmo de un objeto seleccionado.
 */
export function getObjectGizmoHandles(
  obj: EditorObjectInstance,
  rotateHandleOffsetPx = 46
): {
  corners: [EditorPoint2D, EditorPoint2D, EditorPoint2D, EditorPoint2D];
  rotateHandle: EditorPoint2D;
  topCenter: EditorPoint2D;
} {
  const { halfW, halfH } = getObjectHalfExtents(obj);
  const cos = Math.cos(obj.rotationRad);
  const sin = Math.sin(obj.rotationRad);
  const toWorld = (lx: number, ly: number): EditorPoint2D => ({
    x: obj.x + lx * cos - ly * sin,
    y: obj.y + lx * sin + ly * cos
  });

  return {
    corners: [
      toWorld(-halfW, -halfH),
      toWorld(halfW, -halfH),
      toWorld(halfW, halfH),
      toWorld(-halfW, halfH)
    ],
    topCenter: toWorld(0, -halfH),
    rotateHandle: toWorld(0, -halfH - rotateHandleOffsetPx)
  };
}

// ── Pincel por casillas de Suelos (Nivel 3) ───────────────────────────────────

export function paintFloorTileAtCell(
  tiles: readonly EditorFloorTileCell[],
  col: number,
  row: number,
  maxCols: number,
  maxRows: number,
  assetRef: EditorAssetRef,
  options: { rotationDeg?: number; scale?: number; opacity?: number } = {}
): EditorFloorTileCell[] {
  if (col < 0 || row < 0 || col >= maxCols || row >= maxRows) return [...tiles];
  const nextCell: EditorFloorTileCell = {
    col,
    row,
    assetRef: {
      folderId: assetRef.folderId,
      relativePath: assetRef.relativePath,
      ...(assetRef.name ? { name: assetRef.name } : {})
    },
    rotationDeg: options.rotationDeg ?? 0,
    scale: options.scale ?? 1,
    opacity: options.opacity ?? 1
  };
  const existingIdx = tiles.findIndex((t) => t.col === col && t.row === row);
  if (existingIdx >= 0) {
    const prev = tiles[existingIdx];
    if (
      prev.assetRef.folderId === nextCell.assetRef.folderId &&
      prev.assetRef.relativePath === nextCell.assetRef.relativePath &&
      prev.rotationDeg === nextCell.rotationDeg &&
      prev.scale === nextCell.scale &&
      prev.opacity === nextCell.opacity
    ) {
      return tiles as EditorFloorTileCell[];
    }
    const copy = [...tiles];
    copy[existingIdx] = nextCell;
    return copy;
  }
  return [...tiles, nextCell];
}

export function eraseFloorTileAtCell(
  tiles: readonly EditorFloorTileCell[],
  col: number,
  row: number
): EditorFloorTileCell[] {
  const existingIdx = tiles.findIndex((t) => t.col === col && t.row === row);
  if (existingIdx < 0) return tiles as EditorFloorTileCell[];
  return tiles.filter((_, idx) => idx !== existingIdx);
}

/**
 * Borra todos los objetos de la capa `layer` cuyo centro cae dentro de `radiusWorld` del punto `(cx, cy)`.
 * Si ninguno tiene su centro dentro del radio, comprueba también si el cursor está sobre un objeto grande.
 */
export function eraseObjectsInRadius(
  objects: readonly EditorObjectInstance[],
  cx: number,
  cy: number,
  radiusWorld: number,
  layer?: EditorObjectLayer
): { objects: EditorObjectInstance[]; removedCount: number } {
  const r2 = Math.max(1, radiusWorld) * Math.max(1, radiusWorld);
  const toRemove = new Set<string>();
  for (const obj of objects) {
    if (layer && obj.layer !== layer) continue;
    const dx = obj.x - cx;
    const dy = obj.y - cy;
    if (dx * dx + dy * dy <= r2) {
      toRemove.add(obj.id);
    }
  }
  if (toRemove.size === 0) {
    const hit = findTopmostObjectAt(objects, cx, cy, layer);
    if (hit) toRemove.add(hit.id);
  }
  if (toRemove.size === 0) {
    return { objects: objects as EditorObjectInstance[], removedCount: 0 };
  }
  return {
    objects: objects.filter((o) => !toRemove.has(o.id)),
    removedCount: toRemove.size
  };
}
