import type { Point2D } from '../../types/entity';
import {
  createThrowAttackEvent,
  effectAttackBus,
  type ThrowAttackEvent,
  type ThrowProjectileType
} from './effectAttackEvents';
import { syncChannel } from '../sync/syncChannel';

/**
 * Lanza la animación efímera «Lanzamiento» en local (máster) y la difunde a la TV
 * (`BroadcastChannel`) y a los jugadores remotos (`Supabase Realtime`).
 * Nunca modifica GameState ni se persiste en la partida.
 */
export function launchThrowAttack(
  from: Point2D,
  to: Point2D,
  projectile: ThrowProjectileType,
  gridSize: number,
  nowMs: number = Date.now()
): ThrowAttackEvent {
  const event = createThrowAttackEvent(from, to, projectile, gridSize, nowMs);
  effectAttackBus.emit(event);
  syncChannel.sendEffectAttackEvent(event);
  return event;
}
