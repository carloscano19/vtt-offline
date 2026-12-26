import { beforeEach, describe, expect, it } from 'vitest';
import type { Entity } from '../src/types/entity';
import { useGameStore } from '../src/stores/useGameStore';

function makeToken(
  id: string,
  name: string,
  pvCurrent?: number,
  pvMax?: number
): Entity {
  return {
    id,
    type: 'token',
    name,
    x: 100,
    y: 100,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    side: 'enemigo',
    ...(pvMax !== undefined && pvCurrent !== undefined
      ? {
          dtp: {
            pvCurrent,
            pvMax,
            BO: 50,
            BD: 10,
            BL: 0,
            BM: 0,
            BDM: 0,
            MM: 0,
            INI: 10,
            armor: 'cuero',
            attackTable: 'filo'
          }
        }
      : {})
  };
}

function makeLight(id: string): Entity {
  return {
    id,
    type: 'light',
    name: 'Antorcha',
    x: 200,
    y: 200,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    zIndex: 5,
    visibleToPlayers: true,
    locked: false
  };
}

describe('CAMBIO 2 — Quitar PV y Curar a varios tokens seleccionados a la vez', () => {
  beforeEach(() => {
    const store = useGameStore.getState();
    useGameStore.setState({
      game: {
        ...store.game,
        entities: [
          makeToken('tok-a', 'Orco 1', 25, 30),
          makeToken('tok-b', 'Orco 2', 8, 20),
          makeToken('tok-c', 'Goblin herido', 18, 20),
          makeToken('tok-no-pv', 'Token sin ficha'),
          makeLight('light-1')
        ]
      },
      past: [],
      future: []
    });
  });

  it('quita PV a todos los tokens seleccionados con PV, respeta el mínimo 0, ignora el resto y marca el que llega a 0', () => {
    const res = useGameStore
      .getState()
      .adjustTokensPvBatch(['tok-a', 'tok-b', 'tok-no-pv', 'light-1', 'inexistente'], -12);

    expect(res.changedCount).toBe(2);
    expect(res.reachedZeroIds).toEqual(['tok-b']);

    const ents = useGameStore.getState().game.entities;
    expect(ents.find((e) => e.id === 'tok-a')?.dtp?.pvCurrent).toBe(13);
    expect(ents.find((e) => e.id === 'tok-b')?.dtp?.pvCurrent).toBe(0);
    // Token no seleccionado no se toca
    expect(ents.find((e) => e.id === 'tok-c')?.dtp?.pvCurrent).toBe(18);
    // Token sin ficha sigue sin dtp (ignorado sin error)
    expect(ents.find((e) => e.id === 'tok-no-pv')?.dtp).toBeUndefined();
  });

  it('curar respeta el máximo individual de PV de cada token', () => {
    const res = useGameStore
      .getState()
      .adjustTokensPvBatch(['tok-a', 'tok-b', 'tok-c'], 10);

    expect(res.changedCount).toBe(3);
    expect(res.reachedZeroIds).toEqual([]);

    const ents = useGameStore.getState().game.entities;
    expect(ents.find((e) => e.id === 'tok-a')?.dtp?.pvCurrent).toBe(30); // tope 30
    expect(ents.find((e) => e.id === 'tok-b')?.dtp?.pvCurrent).toBe(18); // 8 + 10 = 18
    expect(ents.find((e) => e.id === 'tok-c')?.dtp?.pvCurrent).toBe(20); // tope 20
  });

  it('crea una única entrada en el historial y Ctrl+Z (undo) revierte a todos los tokens a la vez', () => {
    expect(useGameStore.getState().past).toHaveLength(0);

    useGameStore.getState().adjustTokensPvBatch(['tok-a', 'tok-b', 'tok-c'], -10);
    expect(useGameStore.getState().past).toHaveLength(1);

    const afterDmg = useGameStore.getState().game.entities;
    expect(afterDmg.find((e) => e.id === 'tok-a')?.dtp?.pvCurrent).toBe(15);
    expect(afterDmg.find((e) => e.id === 'tok-b')?.dtp?.pvCurrent).toBe(0);
    expect(afterDmg.find((e) => e.id === 'tok-c')?.dtp?.pvCurrent).toBe(8);

    // Un solo undo revierte los 3 a la vez
    useGameStore.getState().undo();
    const afterUndo = useGameStore.getState().game.entities;
    expect(afterUndo.find((e) => e.id === 'tok-a')?.dtp?.pvCurrent).toBe(25);
    expect(afterUndo.find((e) => e.id === 'tok-b')?.dtp?.pvCurrent).toBe(8);
    expect(afterUndo.find((e) => e.id === 'tok-c')?.dtp?.pvCurrent).toBe(18);
  });
});
