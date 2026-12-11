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
  /** Objetos por trazo / densidad relativa (0.2 = muy espaciado .. 3.0 = muy denso). */
  density: number;
  /** Separación mínima en píxeles de mundo entre centros de objetos sembrados. */
  minSpacingPx: number;
  /** Escala base (1.0 = tamaño natural/referencia). */
  baseScale: number;
  /** Variación aleatoria de tamaño en ±% (0..60). */
  sizeVariationPct: number;
  /** Giro aleatorio completo (0..360°) al colocar. */
  randomRotation: boolean;
  /** Espejo horizontal aleatorio al colocar. */
  randomFlip: boolean;
  /** Sombra suave proyectada bajo el objeto. */
  castShadow: boolean;
  opacity: number;
  /** Tamaño base por defecto en px si no se conocen las dimensiones naturales de la imagen. */
  defaultSizePx: number;
}

export const DEFAULT_OBJECT_BRUSH_SETTINGS: ObjectBrushSettings = {
  selectedAssetRefs: [],
  density: 1,
  minSpacingPx: 140,
  baseScale: 1,
  sizeVariationPct: 15,
  randomRotation: true,
  randomFlip: true,
  castShadow: true,
  opacity: 1,
  defaultSizePx: 256
};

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

  const scale = computeRandomizedScale(settings.baseScale, settings.sizeVariationPct, rng);
  const rotationRad = settings.randomRotation ? rng() * Math.PI * 2 : 0;
  const flipX = settings.randomFlip ? rng() >= 0.5 : false;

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
 * Siembra múltiples objetos a lo largo de un trazo arrastrado respetando:
 * - `settings.density` (controla el paso y dispersión lateral)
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
    dimensionsLookup?: AssetDimensionsLookup;
    maxNewObjects?: number;
  }
): EditorObjectInstance[] {
  if (strokePoints.length === 0 || settings.selectedAssetRefs.length === 0) return [];
  const rng = options?.rng ?? Math.random;
  const density = clamp(Number.isFinite(settings.density) ? settings.density : 1, 0.2, 4);
  const minSpacing = Math.max(16, Number.isFinite(settings.minSpacingPx) ? settings.minSpacingPx : 120);
  const maxNew = options?.maxNewObjects ?? 200;

  // El paso de muestreo a lo largo del trazo disminuye al subir la densidad, sin bajar de minSpacing * 0.5
  const stepDist = Math.max(minSpacing * 0.55, minSpacing / Math.sqrt(density));
  const jitterRadius = minSpacing * (0.28 + Math.min(0.65, (density - 0.5) * 0.22));

  const created: EditorObjectInstance[] = [];
  const checkPool: Array<Pick<EditorObjectInstance, 'x' | 'y' | 'layer'>> = existingObjects.map(
    (o) => ({ x: o.x, y: o.y, layer: o.layer })
  );

  const trySpawnNear = (cx: number, cy: number, allowJitter: boolean) => {
    if (created.length >= maxNew) return;
    const attempts = allowJitter ? Math.max(1, Math.round(density * 1.4)) : 1;
    for (let a = 0; a < attempts; a++) {
      if (created.length >= maxNew) return;
      const angle = rng() * Math.PI * 2;
      const r = allowJitter ? Math.sqrt(rng()) * jitterRadius : 0;
      const px = cx + Math.cos(angle) * r;
      const py = cy + Math.sin(angle) * r;
      if (!isFarEnoughFromAll(px, py, minSpacing, checkPool, layer)) continue;

      const obj = createSingleObjectInstance(
        { x: px, y: py },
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
  trySpawnNear(strokePoints[0].x, strokePoints[0].y, false);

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
      trySpawnNear(sx, sy, true);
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
 * siembra objetos nuevos a medida que el cursor avanza, respetando densidad y separación mínima,
 * de modo que aparecen inmediatamente en el lienzo mientras arrastras.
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
  }
): EditorObjectInstance[] {
  if (settings.selectedAssetRefs.length === 0 || state.spawnedCount >= state.maxNewObjects) {
    state.lastPoint = { x: nextPoint.x, y: nextPoint.y };
    return [];
  }

  const rng = options?.rng ?? Math.random;
  const density = clamp(Number.isFinite(settings.density) ? settings.density : 1, 0.2, 4);
  const minSpacing = Math.max(16, Number.isFinite(settings.minSpacingPx) ? settings.minSpacingPx : 120);
  const stepDist = Math.max(minSpacing * 0.55, minSpacing / Math.sqrt(density));
  const jitterRadius = minSpacing * (0.28 + Math.min(0.65, (density - 0.5) * 0.22));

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
    const attempts = Math.max(1, Math.round(density * 1.4));

    for (let a = 0; a < attempts; a++) {
      if (state.spawnedCount >= state.maxNewObjects) break;
      const angle = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * jitterRadius;
      const px = sx + Math.cos(angle) * r;
      const py = sy + Math.sin(angle) * r;
      if (!isFarEnoughFromAll(px, py, minSpacing, checkPool, layer)) continue;

      const obj = createSingleObjectInstance(
        { x: px, y: py },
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
  const s = Math.max(0.1, obj.scale || 1);
  return {
    halfW: Math.max(18, (obj.baseWidthPx * s) / 2),
    halfH: Math.max(18, (obj.baseHeightPx * s) / 2)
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
  const safe = clamp(Number.isFinite(scale) ? scale : 1, 0.15, 6);
  return objects.map((obj) => (obj.id === id ? { ...obj, scale: safe } : obj));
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
