/**
 * effectZones.ts — Geometría, creación, detección de tokens afectados y sincronización
 * bidireccional con efectos enganchados para las «Zonas de efecto» (círculo y cono).
 */

import type {
  EffectZoneConfig,
  EffectZoneShape,
  Entity
} from '../../types/entity';

export const FEET_PER_SQUARE = 5;
export const DEFAULT_ZONE_COLOR = '#38bdf8';

const EFFECT_PRESET_BASE_RADIUS_PX: Record<string, number> = {
  fog_low: 45,
  smoke_dense: 42,
  smoke_light: 26,
  fire_large: 35,
  fire_small: 24,
  fire_magic: 24,
  magic_seal: 32,
  portal: 32,
  ice_zone: 35,
  lightning: 32,
  torch: 20,
  campfire: 24,
  brazier: 22,
  lantern: 18,
  candle: 14,
  trap_spikes: 35,
  trap_pit: 35,
  trap_boulder: 35,
  trap_darts: 30,
  trap_poison: 38,
  trap_web: 40
};

/**
 * Redondea un tamaño en casillas a pasos de 0,5 (mínimo 0,5).
 */
export function roundZoneSquares(value: number, min = 0.5, max = 30): number {
  if (!Number.isFinite(value)) return min;
  const rounded = Math.round(value * 2) / 2;
  return Math.max(min, Math.min(max, rounded));
}

/**
 * Normaliza un ángulo en grados al rango `[0, 360)`.
 */
export function normalizeDegrees(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return ((deg % 360) + 360) % 360;
}

/**
 * Formatea un número en español evitando decimales innecesarios (ej. 3 → "3", 2.5 → "2,5").
 */
export function formatSquaresEs(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace('.', ',');
}

/**
 * Formatea la medida legible de una zona (1 casilla = 5 pies).
 * Ej.: "Radio 3 casillas · 15 pies" o "Cono 4 casillas · 20 pies · 60°".
 */
export function formatZoneMeasure(zone: Pick<EffectZoneConfig, 'shape' | 'radiusSquares' | 'lengthSquares' | 'angleDeg'>): string {
  if (zone.shape === 'cone') {
    const len = roundZoneSquares(zone.lengthSquares);
    const feet = Math.round(len * FEET_PER_SQUARE);
    const ang = Math.round(zone.angleDeg);
    return `Cono ${formatSquaresEs(len)} casillas · ${feet} pies · ${ang}°`;
  }
  const rad = roundZoneSquares(zone.radiusSquares);
  const feet = Math.round(rad * FEET_PER_SQUARE);
  return `Radio ${formatSquaresEs(rad)} casillas · ${feet} pies`;
}

/**
 * Devuelve el radio visual base (en píxeles locales a escala 1) de un efecto.
 * Para efectos importados (`assetId`), usa `effect.visualBaseRadiusPx` (radio visible real
 * medido ignorando márgenes transparentes) si existe; si no, cae al tamaño de la imagen.
 */
export function getEffectVisualBaseRadiusPx(
  effectEntity: Pick<Entity, 'effect' | 'assetId'> & { width?: number; height?: number }
): number {
  if (effectEntity.assetId) {
    const measured = effectEntity.effect?.visualBaseRadiusPx;
    if (typeof measured === 'number' && Number.isFinite(measured) && measured > 0) {
      return measured;
    }
    const dim = Math.max(effectEntity.width || 0, effectEntity.height || 0);
    if (dim > 0) return dim / 2;
    return 35;
  }
  const preset = effectEntity.effect?.preset;
  if (preset && EFFECT_PRESET_BASE_RADIUS_PX[preset]) {
    return EFFECT_PRESET_BASE_RADIUS_PX[preset]!;
  }
  return 35;
}

/**
 * Calcula la escala uniforme (`scaleX = scaleY`) que debe tener un efecto enganchado
 * para cubrir visualmente un radio de `radiusSquares` casillas.
 */
export function computeEffectScaleForZoneRadius(
  effectEntity: Pick<Entity, 'effect' | 'assetId'> & { width?: number; height?: number },
  radiusSquares: number,
  gridSize: number
): number {
  const safeGrid = Math.max(1, Number.isFinite(gridSize) ? gridSize : 70);
  const targetRadiusPx = Math.max(0.5, radiusSquares) * safeGrid;
  const baseRadius = Math.max(4, getEffectVisualBaseRadiusPx(effectEntity));
  const raw = targetRadiusPx / baseRadius;
  return Math.max(0.1, Math.min(30, Number(raw.toFixed(4))));
}

/**
 * Calcula el radio en casillas (paso 0,5) de la zona enganchada a partir de la escala actual del efecto.
 */
export function computeZoneRadiusFromEffectScale(
  effectEntity: Pick<Entity, 'effect' | 'assetId' | 'scaleX' | 'scaleY'> & {
    width?: number;
    height?: number;
  },
  gridSize: number
): number {
  const safeGrid = Math.max(1, Number.isFinite(gridSize) ? gridSize : 70);
  const scale = Math.max(Math.abs(effectEntity.scaleX || 1), Math.abs(effectEntity.scaleY || 1));
  const baseRadius = Math.max(4, getEffectVisualBaseRadiusPx(effectEntity));
  return roundZoneSquares((scale * baseRadius) / safeGrid);
}

/**
 * Comprueba si un punto `(px, py)` en coordenadas del mundo cae dentro de una zona de efecto
 * (círculo o cono). Para conos, incluye el borde exacto con una tolerancia numérica mínima.
 */
export function isPointInsideEffectZone(
  px: number,
  py: number,
  zoneEntity: Pick<Entity, 'x' | 'y' | 'rotation' | 'zone'>,
  gridSize: number
): boolean {
  const zone = zoneEntity.zone;
  if (!zone) return false;
  const safeGrid = Math.max(1, Number.isFinite(gridSize) ? gridSize : 70);
  const dx = px - zoneEntity.x;
  const dy = py - zoneEntity.y;
  const distSq = dx * dx + dy * dy;

  if (zone.shape === 'circle') {
    const radiusPx = Math.max(0.5, zone.radiusSquares) * safeGrid;
    return distSq <= (radiusPx + 0.5) * (radiusPx + 0.5);
  }

  // Cono: origen en (zoneEntity.x, zoneEntity.y), dirección en grados, largo y apertura
  const lengthPx = Math.max(0.5, zone.lengthSquares) * safeGrid;
  if (distSq > (lengthPx + 0.5) * (lengthPx + 0.5)) return false;
  if (distSq < 1e-6) return true; // En el propio vértice origen

  const dirDeg = Number.isFinite(zone.directionDeg)
    ? zone.directionDeg
    : ((zoneEntity.rotation || 0) * 180) / Math.PI;
  const dirRad = (dirDeg * Math.PI) / 180;
  const pointRad = Math.atan2(dy, dx);
  let diff = pointRad - dirRad;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;

  const halfAngleRad = (Math.max(1, Math.min(360, zone.angleDeg)) * Math.PI) / 360;
  return Math.abs(diff) <= halfAngleRad + 1e-4;
}

/**
 * Devuelve todos los tokens cuyo centro `(x, y)` cae dentro de la zona de efecto indicada.
 */
export function findTokensInsideEffectZone(
  zoneEntity: Pick<Entity, 'x' | 'y' | 'rotation' | 'zone'>,
  entities: readonly Entity[],
  gridSize: number
): Entity[] {
  if (!zoneEntity.zone) return [];
  const affected: Entity[] = [];
  for (let i = 0; i < entities.length; i++) {
    const ent = entities[i];
    if (ent.type !== 'token') continue;
    if (isPointInsideEffectZone(ent.x, ent.y, zoneEntity, gridSize)) {
      affected.push(ent);
    }
  }
  return affected;
}

/**
 * Devuelve `true` si el efecto proviene de un archivo importado (imagen/vídeo/GIF en Biblioteca).
 */
export function isImportedEffect(effectEntity: Pick<Entity, 'assetId'>): boolean {
  return Boolean(effectEntity.assetId);
}

/**
 * Devuelve el alcance efectivo (en casillas) de una entidad `type === 'effect'`.
 * Si `effect.rangeSquares` está definido lo usa; si no, lo deduce de su escala visual actual
 * (usando `visualBaseRadiusPx` en importados si ya fue medido).
 */
export function getEffectRangeSquares(
  effectEntity: Pick<Entity, 'effect' | 'assetId' | 'scaleX' | 'scaleY'> & {
    width?: number;
    height?: number;
  },
  gridSize: number
): number {
  const configured = effectEntity.effect?.rangeSquares;
  if (typeof configured === 'number' && Number.isFinite(configured) && configured > 0) {
    return roundZoneSquares(configured);
  }
  return computeZoneRadiusFromEffectScale(effectEntity, gridSize);
}

/**
 * Devuelve todos los tokens cuyo centro cae dentro del alcance circular de un efecto (`effect.rangeSquares`).
 */
export function findTokensInsideEffectRange(
  effectEntity: Pick<Entity, 'x' | 'y' | 'effect' | 'assetId' | 'scaleX' | 'scaleY'> & {
    width?: number;
    height?: number;
  },
  entities: readonly Entity[],
  gridSize: number
): Entity[] {
  const safeGrid = Math.max(1, Number.isFinite(gridSize) ? gridSize : 70);
  const rangeSq = getEffectRangeSquares(effectEntity, safeGrid);
  const radiusPx = Math.max(0.5, rangeSq) * safeGrid;
  const maxDistSq = (radiusPx + 0.5) * (radiusPx + 0.5);

  const affected: Entity[] = [];
  for (let i = 0; i < entities.length; i++) {
    const ent = entities[i];
    if (ent.type !== 'token') continue;
    const dx = ent.x - effectEntity.x;
    const dy = ent.y - effectEntity.y;
    if (dx * dx + dy * dy <= maxDistSq) {
      affected.push(ent);
    }
  }
  return affected;
}

/**
 * Estado sugerido por defecto según el preset de un efecto para el panel «Afectados».
 */
export function getSuggestedStatusForEffectPreset(preset?: string): string {
  switch (preset) {
    case 'fire_small':
    case 'fire_large':
    case 'fire_magic':
    case 'campfire':
    case 'torch':
    case 'brazier':
      return 'Quemado';
    case 'ice_zone':
      return 'Congelado';
    case 'fog_low':
    case 'smoke_light':
    case 'smoke_dense':
      return 'Cegado';
    case 'lightning':
      return 'Aturdido';
    default:
      return 'Dormido';
  }
}

export interface CreateEffectZoneParams {
  id?: string;
  shape: EffectZoneShape;
  x: number;
  y: number;
  radiusSquares?: number;
  lengthSquares?: number;
  angleDeg?: number;
  directionDeg?: number;
  color?: string;
  label?: string;
  visibleToPlayers?: boolean;
  attachedEffectId?: string;
  suggestedStatus?: string;
}

/**
 * Construye una nueva entidad `type: 'zone'` lista para añadir a `useGameStore`.
 */
export function createEffectZoneEntity(params: CreateEffectZoneParams): Entity {
  const shape: EffectZoneShape = params.shape === 'cone' ? 'cone' : 'circle';
  const radiusSquares = roundZoneSquares(params.radiusSquares ?? 2);
  const lengthSquares = roundZoneSquares(params.lengthSquares ?? 4);
  const angleDeg = Math.max(5, Math.min(360, Math.round(params.angleDeg ?? 60)));
  const directionDeg = normalizeDegrees(params.directionDeg ?? 0);
  const label = (params.label ?? '').trim();
  const name = label || (shape === 'cone' ? 'Zona de cono' : 'Zona de efecto');

  return {
    id: params.id ?? `zone_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    type: 'zone',
    name,
    x: params.x,
    y: params.y,
    rotation: shape === 'cone' ? (directionDeg * Math.PI) / 180 : 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 5,
    visibleToPlayers: params.visibleToPlayers ?? true,
    locked: false,
    zone: {
      shape,
      radiusSquares,
      lengthSquares,
      angleDeg,
      directionDeg,
      color: params.color || DEFAULT_ZONE_COLOR,
      ...(label ? { label } : {}),
      ...(params.attachedEffectId ? { attachedEffectId: params.attachedEffectId } : {}),
      ...(params.suggestedStatus ? { suggestedStatus: params.suggestedStatus } : {})
    }
  };
}

/**
 * Sincroniza bidireccionalmente una zona enganchada (`attachedEffectId`) con su efecto:
 * - Si se mueve o cambia el radio de la zona → mueve y/o reescala el efecto enganchado.
 * - Si se mueve o cambia la escala del efecto → mueve y/o actualiza `radiusSquares` de la(s) zona(s) enganchada(s).
 * - Si se rota una zona de cono vía `rotation` o `zone.directionDeg` → mantiene ambos sincronizados.
 */
export function syncLinkedEffectAndZones(
  entities: Entity[],
  changedId: string,
  partial: Partial<Entity>,
  gridSize: number
): Entity[] {
  const target = entities.find((e) => e.id === changedId);
  if (!target) return entities;

  // Caso 1: Se modificó una zona enganchada a un efecto
  if (target.type === 'zone' && target.zone) {
    let nextEntities = entities;

    // Mantener rotation ↔ zone.directionDeg sincronizados en conos
    if (target.zone.shape === 'cone') {
      if (partial.rotation !== undefined && partial.zone?.directionDeg === undefined) {
        const dirDeg = normalizeDegrees((target.rotation * 180) / Math.PI);
        nextEntities = nextEntities.map((e) =>
          e.id === target.id && e.zone
            ? { ...e, zone: { ...e.zone, directionDeg: dirDeg } }
            : e
        );
      } else if (partial.zone?.directionDeg !== undefined && partial.rotation === undefined) {
        const dirRad = (normalizeDegrees(target.zone.directionDeg) * Math.PI) / 180;
        nextEntities = nextEntities.map((e) =>
          e.id === target.id ? { ...e, rotation: dirRad } : e
        );
      }
    }

    const attachedId = target.zone.attachedEffectId;
    if (!attachedId) return nextEntities;

    const moved = partial.x !== undefined || partial.y !== undefined;
    const resized =
      target.zone.shape === 'circle' &&
      partial.zone !== undefined &&
      partial.zone.radiusSquares !== undefined;

    if (!moved && !resized) return nextEntities;

    return nextEntities.map((e) => {
      if (e.id !== attachedId || e.type !== 'effect') return e;
      const updated: Entity = { ...e };
      if (moved) {
        updated.x = target.x;
        updated.y = target.y;
      }
      if (resized && target.zone) {
        const nextScale = computeEffectScaleForZoneRadius(e, target.zone.radiusSquares, gridSize);
        updated.scaleX = nextScale;
        updated.scaleY = nextScale;
      }
      return updated;
    });
  }

  // Caso 2: Se modificó un efecto (actualizar rangeSquares propio si se escaló manualmente y zonas legacy enganchadas)
  if (target.type === 'effect') {
    const moved = partial.x !== undefined || partial.y !== undefined;
    const resized = partial.scaleX !== undefined || partial.scaleY !== undefined;
    if (!moved && !resized) return entities;

    let changedAny = false;
    const nextEntities = entities.map((e) => {
      if (
        e.id === target.id &&
        resized &&
        partial.effect?.rangeSquares === undefined &&
        e.effect?.rangeSquares !== undefined
      ) {
        changedAny = true;
        return {
          ...e,
          effect: {
            ...e.effect,
            rangeSquares: computeZoneRadiusFromEffectScale(target, gridSize)
          }
        };
      }
      if (e.type !== 'zone' || e.zone?.attachedEffectId !== target.id) return e;
      changedAny = true;
      const updated: Entity = {
        ...e,
        zone: { ...e.zone }
      };
      if (moved) {
        updated.x = target.x;
        updated.y = target.y;
      }
      if (resized && updated.zone!.shape === 'circle') {
        updated.zone!.radiusSquares = computeZoneRadiusFromEffectScale(target, gridSize);
      }
      return updated;
    });

    return changedAny ? nextEntities : entities;
  }

  return entities;
}
