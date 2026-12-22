/**
 * effectAttackEvents.ts — Eventos efímeros y funciones puras para animaciones
 * de ataques con efecto («Lanzamiento» y «Cono»). Nunca se guardan en GameState.
 */

import type { Point2D } from '../../types/entity';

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
}

export type EffectAttackEvent = ThrowAttackEvent;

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
  nowMs: number = Date.now()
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
    impactDurationMs: 420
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
