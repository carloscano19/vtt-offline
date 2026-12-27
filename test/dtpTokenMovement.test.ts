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
});
