import { beforeEach, describe, expect, it } from 'vitest';
import type { Entity } from '../src/types/entity';
import { INITIAL_BESTIARY, type DtpMonster } from '../src/modules/dtp/dtpTables';
import { createTokenDtpFromMonster } from '../src/modules/dtp/tokenDtpHelpers';
import { interpolateMonsterStats } from '../src/modules/dtp/dtpCalculator';
import { useGameStore } from '../src/stores/useGameStore';

const TEST_ORC: DtpMonster =
  INITIAL_BESTIARY.find((m) => (m.max.BO ?? 0) > (m.min.BO ?? 0) && (m.max.pvMax ?? 0) > (m.min.pvMax ?? 0)) ??
  INITIAL_BESTIARY[0];

function makeLinkedEnemy(
  id: string,
  name: string,
  levelRatio: number,
  damageTaken = 0
): Entity {
  const { dtp, movementSquares } = createTokenDtpFromMonster(TEST_ORC, levelRatio);
  dtp.pvCurrent = Math.max(0, dtp.pvMax - damageTaken);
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
    movementBudget: movementSquares ?? 6,
    dtp
  };
}

function makeUnlinkedToken(id: string, name: string): Entity {
  return {
    id,
    type: 'token',
    name,
    x: 150,
    y: 150,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    side: 'neutral',
    dtp: {
      pvCurrent: 30,
      pvMax: 30,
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
  };
}

describe('Selección múltiple — cambiar nivel del bestiario en bloque', () => {
  beforeEach(() => {
    const orc1 = makeLinkedEnemy('orc-1', 'Orco 1', 0.4, 0);
    const orc2 = makeLinkedEnemy('orc-2', 'Orco Herido', 0.4, 10);
    const orcManual = makeLinkedEnemy('orc-manual', 'Orco Jefe (editado)', 0.4, 0);
    orcManual.dtp = {
      ...orcManual.dtp!,
      BO: (orcManual.dtp!.BO ?? 0) + 35,
      manualStatsEdited: true
    };
    const unlinked = makeUnlinkedToken('tok-unlinked', 'Aldeano');

    const store = useGameStore.getState();
    useGameStore.setState({
      game: {
        ...store.game,
        entities: [orc1, orc2, orcManual, unlinked]
      },
      past: [],
      future: []
    });
  });

  it('cambia el nivel a los vinculados, conserva daño recibido, ignora no vinculados y salta los modificados a mano', () => {
    const before1 = useGameStore.getState().game.entities.find((e) => e.id === 'orc-1')!.dtp!;
    const before2 = useGameStore.getState().game.entities.find((e) => e.id === 'orc-2')!.dtp!;

    const res = useGameStore
      .getState()
      .setTokensBestiaryLevelBatch(
        ['orc-1', 'orc-2', 'orc-manual', 'tok-unlinked', 'no-existe'],
        1.0,
        [TEST_ORC]
      );

    expect(res.updatedIds).toEqual(['orc-1', 'orc-2']);
    expect(res.skippedManual).toHaveLength(1);
    expect(res.skippedManual[0]).toMatchObject({
      id: 'orc-manual',
      name: 'Orco Jefe (editado)'
    });
    expect(res.skippedManual[0].modifiedStats).toContain('BO');

    const ents = useGameStore.getState().game.entities;
    const after1 = ents.find((e) => e.id === 'orc-1')!.dtp!;
    const after2 = ents.find((e) => e.id === 'orc-2')!.dtp!;
    const afterManual = ents.find((e) => e.id === 'orc-manual')!.dtp!;
    const afterUnlinked = ents.find((e) => e.id === 'tok-unlinked')!.dtp!;

    // Orco 1 y Orco 2 subieron al nivel 1.0
    const expectedMaxStats = interpolateMonsterStats(TEST_ORC, 1.0);
    expect(after1.levelRatio).toBe(1.0);
    expect(after1.BO).toBe(expectedMaxStats.BO ?? 0);
    expect(after1.pvMax).toBeGreaterThanOrEqual(before1.pvMax);
    expect(after1.pvCurrent).toBe(after1.pvMax);

    // Orco 2 conserva exactamente los 10 PV de daño recibido (misma regla que setTokenBestiaryLevel)
    expect(after2.levelRatio).toBe(1.0);
    expect(after2.pvMax - after2.pvCurrent).toBe(before2.pvMax - before2.pvCurrent);

    // Orco editado a mano NO fue pisado
    expect(afterManual.BO).toBe((before1.BO ?? 0) + 35);
    expect(afterManual.levelRatio).toBe(0.4);
    expect(afterManual.manualStatsEdited).toBe(true);

    // Aldeano sin vínculo no cambió ni dio error
    expect(afterUnlinked.BO).toBe(50);
    expect(afterUnlinked.pvMax).toBe(30);
  });

  it('crea una sola entrada en el historial y Ctrl+Z (undo) revierte todos a la vez', () => {
    const before1 = useGameStore.getState().game.entities.find((e) => e.id === 'orc-1')!.dtp!;
    const before2 = useGameStore.getState().game.entities.find((e) => e.id === 'orc-2')!.dtp!;

    expect(useGameStore.getState().past).toHaveLength(0);
    useGameStore
      .getState()
      .setTokensBestiaryLevelBatch(['orc-1', 'orc-2', 'orc-manual'], 0.0, [TEST_ORC]);

    expect(useGameStore.getState().past).toHaveLength(1);
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'orc-1')!.dtp!.levelRatio).toBe(0.0);
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'orc-2')!.dtp!.levelRatio).toBe(0.0);

    useGameStore.getState().undo();

    const restored1 = useGameStore.getState().game.entities.find((e) => e.id === 'orc-1')!.dtp!;
    const restored2 = useGameStore.getState().game.entities.find((e) => e.id === 'orc-2')!.dtp!;
    expect(restored1.levelRatio).toBe(before1.levelRatio);
    expect(restored1.BO).toBe(before1.BO);
    expect(restored1.pvCurrent).toBe(before1.pvCurrent);
    expect(restored2.levelRatio).toBe(before2.levelRatio);
    expect(restored2.pvCurrent).toBe(before2.pvCurrent);
  });
});
