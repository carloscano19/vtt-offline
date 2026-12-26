import { beforeEach, describe, expect, it } from 'vitest';
import type { Entity, TokenStatus } from '../src/types/entity';
import {
  getEffectiveDtpStats,
  normalizeStatusModifiers
} from '../src/modules/dtp/statusModifiers';
import { normalizeEntity } from '../src/modules/persistence/normalizer';
import { filterStateForRemote } from '../src/modules/online/onlineRoomManager';
import { useGameStore } from '../src/stores/useGameStore';

function makeTokenWithDtp(statuses: TokenStatus[] = []): Entity {
  return {
    id: 'tok-mod-1',
    type: 'token',
    name: 'Guerrero',
    x: 100,
    y: 100,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    side: 'jugador',
    statuses,
    dtp: {
      pvCurrent: 50,
      pvMax: 50,
      BO: 68,
      BD: 25,
      BL: 40,
      BM: 10,
      BDM: 15,
      MM: 20,
      INI: 12,
      armor: 'cuero',
      attackTable: 'filo'
    }
  };
}

describe('CAMBIO 3 — Modificadores de estados en ficha DTP', () => {
  beforeEach(() => {
    const store = useGameStore.getState();
    useGameStore.setState({
      game: {
        ...store.game,
        entities: [makeTokenWithDtp([])]
      },
      past: [],
      future: []
    });
  });

  it('calcula valor efectivo con 0, 1 y varios estados activos, ignora caducados y nunca muta entity.dtp', () => {
    // 0 estados
    const token0 = makeTokenWithDtp([]);
    const eff0 = getEffectiveDtpStats(token0)!;
    expect(eff0.effective).toEqual({ BO: 68, BD: 25, BL: 40, BM: 10, BDM: 15, MM: 20 });
    expect(eff0.hasAnyModifier).toBe(false);

    // 1 estado activo (indefinido)
    const token1 = makeTokenWithDtp([
      {
        id: 'st-1',
        type: 'Aturdido',
        turnsRemaining: null,
        visibleToPlayers: true,
        modifiers: { BO: -10, BD: -10 }
      }
    ]);
    const eff1 = getEffectiveDtpStats(token1)!;
    expect(eff1.effective.BO).toBe(58);
    expect(eff1.effective.BD).toBe(15);
    expect(eff1.modifiers.BO).toBe(-10);
    expect(eff1.hasAnyModifier).toBe(true);

    // Varios estados: 2 activos + 1 caducado (turnsRemaining: 0) + 1 sin modifiers (retrocompatible)
    const tokenMulti = makeTokenWithDtp([
      {
        id: 'st-1',
        type: 'Aturdido',
        turnsRemaining: 2,
        visibleToPlayers: true,
        modifiers: { BO: -10, BD: -10, MM: -15 }
      },
      {
        id: 'st-2',
        type: 'Bendecido',
        turnsRemaining: null,
        visibleToPlayers: true,
        modifiers: { BO: 5, BM: 10 }
      },
      {
        id: 'st-expired',
        type: 'Veneno caducado',
        turnsRemaining: 0,
        visibleToPlayers: true,
        modifiers: { BO: -50, BD: -50 }
      },
      {
        id: 'st-legacy',
        type: 'Quemado',
        turnsRemaining: 3,
        visibleToPlayers: true
      }
    ]);

    const effMulti = getEffectiveDtpStats(tokenMulti)!;
    expect(effMulti.effective).toEqual({
      BO: 68 - 10 + 5, // 63 (caducado ignorado)
      BD: 25 - 10, // 15
      BL: 40,
      BM: 10 + 10, // 20
      BDM: 15,
      MM: 20 - 15 // 5
    });

    // El valor base guardado en entity.dtp permanece intacto
    expect(tokenMulti.dtp!.BO).toBe(68);
    expect(tokenMulti.dtp!.BD).toBe(25);
    expect(tokenMulti.dtp!.MM).toBe(20);
  });

  it('normalizer conserva modifiers válidos, descarta 0 y claves no permitidas (INI/PV), y acepta estados legacy sin modifiers', () => {
    expect(
      normalizeStatusModifiers({ BO: -10, BD: 0, INI: 99, pvMax: 50, MM: 5 })
    ).toEqual({ BO: -10, MM: 5 });
    expect(normalizeStatusModifiers({ BO: 0, BD: '' })).toBeUndefined();

    const normalized = normalizeEntity(
      makeTokenWithDtp([
        {
          id: 'st-a',
          type: 'Debilitado',
          turnsRemaining: 3,
          visibleToPlayers: true,
          modifiers: { BO: -15, BD: 0, INI: 20 } as any
        },
        {
          id: 'st-legacy',
          type: 'Sangrando',
          turnsRemaining: 2,
          visibleToPlayers: false
        }
      ])
    );

    expect(normalized.statuses![0].modifiers).toEqual({ BO: -15 });
    expect('modifiers' in normalized.statuses![1]).toBe(false);
  });

  it('los modificadores no se envían a remotos/TV y un cambio en store crea una sola entrada de historial (Ctrl+Z)', () => {
    expect(useGameStore.getState().past).toHaveLength(0);

    useGameStore.getState().addTokenStatus('tok-mod-1', {
      type: 'Maldición',
      turnsRemaining: 3,
      visibleToPlayers: true,
      modifiers: { BO: -10, BD: -10 }
    });
    expect(useGameStore.getState().past).toHaveLength(1);

    const added = useGameStore.getState().game.entities[0];
    expect(getEffectiveDtpStats(added)!.effective.BO).toBe(58);

    // En remoto se ve el estado visible, pero SIN modifiers
    const remoteState = filterStateForRemote(useGameStore.getState().game);
    const remoteTok = remoteState.entities.find((e) => e.id === 'tok-mod-1')!;
    expect(remoteTok.statuses).toHaveLength(1);
    expect(remoteTok.statuses![0].type).toBe('Maldición');
    expect('modifiers' in remoteTok.statuses![0]).toBe(false);

    // Un solo undo revierte el estado añadido y devuelve BO efectivo a 68
    useGameStore.getState().undo();
    const afterUndo = useGameStore.getState().game.entities[0];
    expect(afterUndo.statuses).toHaveLength(0);
    expect(getEffectiveDtpStats(afterUndo)!.effective.BO).toBe(68);
  });
});
