import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>();
  const { createStore } = await import('zustand/vanilla');
  const createImpl = (createState: any) => {
    const api = createStore(createState);
    const useBoundStore: any = (selector?: any) =>
      selector ? selector(api.getState()) : api.getState();
    Object.assign(useBoundStore, api);
    return useBoundStore;
  };
  return {
    ...actual,
    create: (createState?: any) => (createState ? createImpl(createState) : createImpl)
  };
});

import { useGameStore } from '../src/stores/useGameStore';
import { useUIStore } from '../src/stores/useUIStore';
import type { Entity } from '../src/types/entity';
import {
  DtpCombatSidebar,
  formatTokenMovementLabel
} from '../src/ui/master/components/dtp/DtpCombatSidebar';
import {
  DtpTokenSheetEditor,
  parseMovementBudgetInput
} from '../src/ui/master/components/dtp/DtpTokenSheetEditor';
import { INITIAL_BESTIARY } from '../src/modules/dtp/dtpTables';

function makeTokenWithDtp(overrides: Partial<Entity> & { id: string; name: string }): Entity {
  return {
    type: 'token',
    side: 'enemigo',
    x: 100,
    y: 100,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    dtp: {
      pvCurrent: 30,
      pvMax: 30,
      BO: 70,
      BD: 55,
      BL: 40,
      BM: 0,
      BDM: 20,
      MM: 0,
      INI: 10,
      armor: 'cuero',
      defaultAttackType: 'wat1'
    },
    ...overrides
  };
}

describe('Movimiento (casillas/turno) en DtpCombatSidebar', () => {
  beforeEach(() => {
    useGameStore.getState().resetGame();
    useUIStore.setState({ dtpPanelOpen: true });
  });

  it('formatTokenMovementLabel devuelve "Mov. 6" con budget 6 y "Mov. —" sin dato (sin inventar 7)', () => {
    expect(formatTokenMovementLabel(6)).toBe('Mov. 6');
    expect(formatTokenMovementLabel(0)).toBe('Mov. 0');
    expect(formatTokenMovementLabel(undefined)).toBe('Mov. —');
  });

  it('DtpCombatSidebar muestra "Mov. 6" cuando movementBudget=6 y "Mov. —" cuando falta, tanto en enemigos como en PJ', () => {
    const enemyWithMov = makeTokenWithDtp({
      id: 'enemy-1',
      name: 'Orco rápido',
      side: 'enemigo',
      movementBudget: 6
    });
    const enemyNoMov = makeTokenWithDtp({
      id: 'enemy-2',
      name: 'Orco sin dato',
      side: 'enemigo'
    });
    const pjWithMov = makeTokenWithDtp({
      id: 'pj-1',
      name: 'Elara',
      side: 'jugador',
      movementBudget: 8
    });
    const pjNoMov = makeTokenWithDtp({
      id: 'pj-2',
      name: 'Borin',
      side: 'jugador'
    });

    const store = useGameStore.getState();
    store.addEntity(enemyWithMov);
    store.addEntity(enemyNoMov);
    store.addEntity(pjWithMov);
    store.addEntity(pjNoMov);

    const html = renderToStaticMarkup(React.createElement(DtpCombatSidebar));
    expect(html).toContain('Mov. 6');
    expect(html).toContain('Mov. 8');
    expect(html).toContain('Mov. —');
    expect(html).not.toContain('Mov. 7');
  });

  it('DtpTokenSheetEditor renderiza el campo Movimiento (casillas/turno) y parseMovementBudgetInput respeta 0..99 y vacío', () => {
    expect(parseMovementBudgetInput('')).toBeUndefined();
    expect(parseMovementBudgetInput('   ')).toBeUndefined();
    expect(parseMovementBudgetInput('6')).toBe(6);
    expect(parseMovementBudgetInput('0')).toBe(0);
    expect(parseMovementBudgetInput('-5')).toBe(0);
    expect(parseMovementBudgetInput('150')).toBe(99);

    const tokWithMov = makeTokenWithDtp({ id: 'tok-m1', name: 'Lobo', movementBudget: 9 });
    const htmlWith = renderToStaticMarkup(
      React.createElement(DtpTokenSheetEditor, { entity: tokWithMov, onClose: () => {} })
    );
    expect(htmlWith).toContain('Movimiento (casillas/turno)');
    expect(htmlWith).toContain('value="9"');

    const tokNoMov = makeTokenWithDtp({ id: 'tok-m2', name: 'Goblin' });
    const htmlNo = renderToStaticMarkup(
      React.createElement(DtpTokenSheetEditor, { entity: tokNoMov, onClose: () => {} })
    );
    expect(htmlNo).toContain('Movimiento (casillas/turno)');
    expect(htmlNo).toContain('placeholder="—"');
  });

  it('guardar movementBudget desde patchTokenDtp actualiza entity.movementBudget sin crear ni tocar movementState, y respeta edición manual en bestiario', () => {
    const monster = INITIAL_BESTIARY.find((m) => m.movimiento && m.movimiento.trim().length > 0) || INITIAL_BESTIARY[0];
    const store = useGameStore.getState();

    const tok = makeTokenWithDtp({
      id: 'tok-edit',
      name: monster.name
    });
    store.addEntity(tok);
    // Vincular al bestiario
    useGameStore.getState().linkTokenToBestiaryMonster('tok-edit', monster, 0.4, {
      syncMovementBudget: true
    });

    const linked = useGameStore.getState().game.entities.find((e) => e.id === 'tok-edit')!;
    expect(linked.movementState).toBeUndefined();

    // Editar movimiento a mano a 12
    useGameStore.getState().patchTokenDtp(
      'tok-edit',
      { BO: linked.dtp!.BO },
      { updateMovementBudget: true, movementBudget: 12 }
    );
    const edited = useGameStore.getState().game.entities.find((e) => e.id === 'tok-edit')!;
    expect(edited.movementBudget).toBe(12);
    expect(edited.movementState).toBeUndefined();
    expect(edited.dtp?.manualStatsEdited).toBe(true);

    // El refresco del bestiario respeta la edición manual de movimiento
    const syncRes = useGameStore.getState().syncLinkedTokensWithBestiary([monster]);
    const afterSync = useGameStore.getState().game.entities.find((e) => e.id === 'tok-edit')!;
    expect(afterSync.movementBudget).toBe(12);
    expect(afterSync.movementState).toBeUndefined();
    if (syncRes.skippedManual.length > 0) {
      expect(syncRes.skippedManual[0].modifiedStats).toContain('Mov.');
    }

    // Dejar vacío limpia movementBudget sin inventar 7 ni crear movementState
    useGameStore.getState().patchTokenDtp(
      'tok-edit',
      { BO: edited.dtp!.BO },
      { updateMovementBudget: true, movementBudget: undefined }
    );
    const cleared = useGameStore.getState().game.entities.find((e) => e.id === 'tok-edit')!;
    expect(cleared.movementBudget).toBeUndefined();
    expect(cleared.movementState).toBeUndefined();
  });
});
