/**
 * effectAttackEvents.ts — Eventos efímeros y funciones puras para animaciones
 * de ataques con efecto («Lanzamiento» y «Cono»). Nunca se guardan en GameState.
 */

import type { EffectPresetId, Entity, Point2D } from '../../types/entity';
import {
  computeEffectScaleForZoneRadius,
  createEffectZoneEntity
} from './effectZones';

export type ThrowProjectileType = 'box' | 'ball' | 'flask';

export interface ThrowProjectileMeta {
  id: ThrowProjectileType;
  label: string;
  color: string;
}

export const THROW_PROJECTILES: readonly ThrowProjectileMeta[] = [
  { id: 'box', label: 'Caja con lazo', color: '#f59e0b' },
  { id: 'ball', label: 'Bola', color: '#64748b' },
  { id: 'flask', label: 'Frasco', color: '#22c55e' }
];

export const THROW_LAUNCH_SFX_ID = 'builtin:flecha';

export const THROW_IMPACT_SFX_BY_PROJECTILE: Record<ThrowProjectileType, readonly string[]> = {
  box: ['builtin:golpe-seco-1'],
  ball: ['builtin:golpe-seco-2'],
  flask: ['builtin:fuego-magico']
};

export type ThrowImpactPresetId = 'sleep_smoke' | 'firecracker' | 'rope_snare';

export interface ThrowImpactPresetMeta {
  id: ThrowImpactPresetId;
  name: string;
  kind: 'effect' | 'zone';
  preset?: EffectPresetId;
  color: string;
  rangeSquares: number;
  suggestedStatus?: string;
}

/**
 * Opciones de contenido al impactar un «Lanzamiento» (fáciles de editar).
 * - Humo somnífero: niebla verdosa (radio 2 casillas, estado sugerido Dormido).
 * - Petardo: explosión corta de fuego (radio 1 casilla, abre Afectados con campo de daño).
 * - Cepo de cuerda: zona circular pequeña (radio 1 casilla, estado sugerido Restringido).
 */
export const THROW_IMPACT_PRESETS: readonly ThrowImpactPresetMeta[] = [
  {
    id: 'sleep_smoke',
    name: 'Humo somnífero',
    kind: 'effect',
    preset: 'fog_low',
    color: '#6ee7b7',
    rangeSquares: 2,
    suggestedStatus: 'Dormido'
  },
  {
    id: 'firecracker',
    name: 'Petardo',
    kind: 'effect',
    preset: 'fire_small',
    color: '#fb923c',
    rangeSquares: 1
  },
  {
    id: 'rope_snare',
    name: 'Cepo de cuerda',
    kind: 'zone',
    color: '#d97706',
    rangeSquares: 1,
    suggestedStatus: 'Restringido'
  }
];

export function getThrowImpactPresetMeta(id: ThrowImpactPresetId): ThrowImpactPresetMeta {
  return THROW_IMPACT_PRESETS.find((p) => p.id === id) ?? THROW_IMPACT_PRESETS[0];
}

/**
 * Crea la entidad correspondiente (efecto procedural o zona circular) en el punto de impacto
 * de un «Lanzamiento», con su alcance, escala ajustada y estado sugerido.
 */
export function createEntityFromThrowImpactPreset(
  presetId: ThrowImpactPresetId,
  worldX: number,
  worldY: number,
  gridSize: number
): Entity {
  const meta = getThrowImpactPresetMeta(presetId);
  if (meta.kind === 'zone') {
    return createEffectZoneEntity({
      shape: 'circle',
      x: worldX,
      y: worldY,
      radiusSquares: meta.rangeSquares,
      color: meta.color,
      label: meta.name,
      visibleToPlayers: true,
      suggestedStatus: meta.suggestedStatus
    });
  }

  const preset: EffectPresetId = meta.preset ?? 'fog_low';
  const baseEffect: Entity = {
    id: `effect_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type: 'effect',
    name: meta.name,
    x: worldX,
    y: worldY,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 25,
    visibleToPlayers: true,
    locked: false,
    effect: {
      preset,
      category: preset === 'fog_low' ? 'smoke' : 'fire',
      color: meta.color,
      intensity: 90,
      speed: 1,
      emitsLight: preset === 'fire_small',
      baseLightRadius: preset === 'fire_small' ? 2 : 0,
      rangeSquares: meta.rangeSquares,
      ...(meta.suggestedStatus ? { suggestedStatus: meta.suggestedStatus } : {})
    }
  };
  const scale = computeEffectScaleForZoneRadius(baseEffect, meta.rangeSquares, gridSize);
  baseEffect.scaleX = scale;
  baseEffect.scaleY = scale;
  return baseEffect;
}

export interface ThrowAttackEvent {
  id: string;
  kind: 'throw';
  projectile: ThrowProjectileType;
  from: Point2D;
  to: Point2D;
  gridSize: number;
  startTime: number;
  durationMs: number;
  impactDurationMs: number;
  launchSfxIds?: readonly string[];
  impactSfxIds?: readonly string[];
}

export type ConePresetId = 'frost_shout' | 'fire_breath' | 'generic_wave';

export interface ConePresetMeta {
  id: ConePresetId;
  label: string;
  color: string;
  suggestedStatus?: string;
  /** IDs de sonido (builtin:* o custom del usuario) reproducidos al lanzar este preset. */
  sfxIds: readonly string[];
}

export const CONE_PRESETS: readonly ConePresetMeta[] = [
  {
    id: 'frost_shout',
    label: 'Grito helado',
    color: '#38bdf8',
    suggestedStatus: 'Congelado',
    sfxIds: ['builtin:grito-2', 'builtin:hechizo-energia']
  },
  {
    id: 'fire_breath',
    label: 'Aliento de fuego',
    color: '#f97316',
    suggestedStatus: 'Quemado',
    sfxIds: ['builtin:fuego-magico']
  },
  {
    id: 'generic_wave',
    label: 'Onda genérica',
    color: '#a855f7',
    sfxIds: ['builtin:hechizo-energia']
  }
];

export function getConePresetMeta(id: ConePresetId): ConePresetMeta {
  return CONE_PRESETS.find((p) => p.id === id) ?? CONE_PRESETS[0];
}

export interface ConeAttackEvent {
  id: string;
  kind: 'cone';
  preset: ConePresetId;
  origin: Point2D;
  directionDeg: number;
  lengthSquares: number;
  angleDeg: number;
  color: string;
  gridSize: number;
  startTime: number;
  durationMs: number;
  sfxIds?: readonly string[];
}

export type EffectAttackEvent = ThrowAttackEvent | ConeAttackEvent;

export interface ConeAnimState {
  phase: 'expanding' | 'done';
  progress: number;
}

export function createConeAttackEvent(params: {
  origin: Point2D;
  directionDeg: number;
  lengthSquares: number;
  angleDeg: number;
  preset: ConePresetId;
  gridSize: number;
  nowMs?: number;
  sfxIds?: readonly string[];
}): ConeAttackEvent {
  const nowMs = params.nowMs ?? Date.now();
  const meta = getConePresetMeta(params.preset);
  return {
    id: `cone_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
    kind: 'cone',
    preset: meta.id,
    origin: { x: params.origin.x, y: params.origin.y },
    directionDeg: ((params.directionDeg % 360) + 360) % 360,
    lengthSquares: Math.max(0.5, Math.round(params.lengthSquares * 2) / 2),
    angleDeg: Math.max(10, Math.min(360, Math.round(params.angleDeg))),
    color: meta.color,
    gridSize: Math.max(1, Number.isFinite(params.gridSize) ? params.gridSize : 70),
    startTime: nowMs,
    durationMs: 1200,
    sfxIds: params.sfxIds ?? meta.sfxIds
  };
}

export function evaluateConeState(event: ConeAttackEvent, nowMs: number): ConeAnimState {
  const elapsed = Math.max(0, nowMs - event.startTime);
  if (elapsed >= event.durationMs) {
    return { phase: 'done', progress: 1 };
  }
  return {
    phase: 'expanding',
    progress: Math.max(0, Math.min(1, elapsed / event.durationMs))
  };
}

export interface ThrowAnimState {
  phase: 'flying' | 'impact' | 'done';
  x: number;
  y: number;
  arcOffsetY: number;
  rotation: number;
  progress: number;
  impactProgress: number;
}

export function createThrowAttackEvent(
  from: Point2D,
  to: Point2D,
  projectile: ThrowProjectileType,
  gridSize: number,
  nowMs: number = Date.now(),
  sfxOverride?: { launchSfxIds?: readonly string[]; impactSfxIds?: readonly string[] }
): ThrowAttackEvent {
  const safeGrid = Math.max(1, Number.isFinite(gridSize) ? gridSize : 70);
  const distPx = Math.hypot(to.x - from.x, to.y - from.y);
  const distSquares = distPx / safeGrid;
  // Vuelo rápido y legible (entre 380 ms y 850 ms según distancia)
  const durationMs = Math.round(Math.max(380, Math.min(850, 340 + distSquares * 55)));
  return {
    id: `throw_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
    kind: 'throw',
    projectile,
    from: { x: from.x, y: from.y },
    to: { x: to.x, y: to.y },
    gridSize: safeGrid,
    startTime: nowMs,
    durationMs,
    impactDurationMs: 420,
    launchSfxIds: sfxOverride?.launchSfxIds ?? [THROW_LAUNCH_SFX_ID],
    impactSfxIds: sfxOverride?.impactSfxIds ?? THROW_IMPACT_SFX_BY_PROJECTILE[projectile]
  };
}

/**
 * Evalúa la posición, altura de arco parabólico, rotación y fase del lanzamiento
 * como función pura del tiempo compartido `(nowMs - event.startTime)`.
 */
export function evaluateThrowState(event: ThrowAttackEvent, nowMs: number): ThrowAnimState {
  const elapsed = Math.max(0, nowMs - event.startTime);
  if (elapsed < event.durationMs) {
    const t = Math.max(0, Math.min(1, elapsed / event.durationMs));
    const x = event.from.x + (event.to.x - event.from.x) * t;
    const y = event.from.y + (event.to.y - event.from.y) * t;
    const distPx = Math.hypot(event.to.x - event.from.x, event.to.y - event.from.y);
    const maxArcHeight = Math.max(24, Math.min(110, distPx * 0.22));
    // Arco parabólico corto: 4*t*(1-t) alcanza 1 en t=0.5
    const arcOffsetY = -4 * t * (1 - t) * maxArcHeight;
    // Giro ligero durante el vuelo (~1,2 vueltas)
    const dirSign = event.to.x >= event.from.x ? 1 : -1;
    const rotation = t * Math.PI * 2.4 * dirSign;
    return {
      phase: 'flying',
      x,
      y,
      arcOffsetY,
      rotation,
      progress: t,
      impactProgress: 0
    };
  }

  const impactElapsed = elapsed - event.durationMs;
  if (impactElapsed < event.impactDurationMs) {
    return {
      phase: 'impact',
      x: event.to.x,
      y: event.to.y,
      arcOffsetY: 0,
      rotation: 0,
      progress: 1,
      impactProgress: Math.max(0, Math.min(1, impactElapsed / event.impactDurationMs))
    };
  }

  return {
    phase: 'done',
    x: event.to.x,
    y: event.to.y,
    arcOffsetY: 0,
    rotation: 0,
    progress: 1,
    impactProgress: 1
  };
}

type EffectAttackListener = (event: EffectAttackEvent) => void;

class EffectAttackBus {
  private listeners = new Set<EffectAttackListener>();

  public subscribe(listener: EffectAttackListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public emit(event: EffectAttackEvent): void {
    this.listeners.forEach((cb) => {
      try {
        cb(event);
      } catch (err) {
        console.warn('[EffectAttackBus] Error en listener:', err);
      }
    });
  }
}

export const effectAttackBus = new EffectAttackBus();
