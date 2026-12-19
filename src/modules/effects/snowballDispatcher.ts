import type { Point2D } from '../../types/entity';
import { createSnowballEvent, snowballBus, type SnowballEvent } from './snowballEffect';
import { syncChannel } from '../sync/syncChannel';

/**
 * Lanza el efecto efímero «Bola de nieve rodando» en local (máster) y lo difunde
 * a la TV (`BroadcastChannel`) y a los jugadores remotos (`Supabase Realtime`).
 * Nunca modifica GameState ni se persiste en la partida.
 */
export function launchSnowball(
  path: Point2D[],
  speedCellsPerSec: number,
  noAcceleration: boolean,
  gridSize: number,
  nowMs: number = Date.now()
): SnowballEvent | null {
  if (!Array.isArray(path) || path.length < 2) return null;
  const event = createSnowballEvent(path, speedCellsPerSec, noAcceleration, gridSize, nowMs);
  snowballBus.emit(event);
  syncChannel.sendSnowballEvent(event);
  return event;
}
