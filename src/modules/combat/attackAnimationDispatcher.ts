import { useGameStore } from '../../stores/useGameStore';
import { syncChannel } from '../sync/syncChannel';
import {
  AttackAnimationEvent,
  AttackAnimationOutcome,
  AttackAnimationType,
  AttackSpellVariant,
  attackAnimationBus,
  createAttackAnimationEvent
} from './attackAnimations';

export interface TriggerAttackAnimationParams {
  attackerId: string;
  targetId: string;
  type: AttackAnimationType;
  outcome: AttackAnimationOutcome;
  spellVariant?: AttackSpellVariant;
}

/**
 * Dispara una animación de ataque con sonido sincronizado SOLO bajo acción explícita del máster
 * (botón "Animar ataque", atajo A o menú contextual "Atacar a…").
 * Emite el evento efímero al máster, la TV y los jugadores remotos sin guardarlo jamás en la partida.
 */
export function triggerAttackAnimation(params: TriggerAttackAnimationParams): AttackAnimationEvent | null {
  const game = useGameStore.getState().game;
  if (game.attackAnimationsEnabled === false) {
    return null;
  }
  if (!params.attackerId || !params.targetId || params.attackerId === params.targetId) {
    return null;
  }

  const event = createAttackAnimationEvent(params);
  // 1. Reproducir en el máster
  attackAnimationBus.emit(event);
  // 2. Enviar de forma efímera a la TV y a los jugadores remotos (si hay sala activa)
  syncChannel.sendAttackAnimation(event);
  return event;
}
