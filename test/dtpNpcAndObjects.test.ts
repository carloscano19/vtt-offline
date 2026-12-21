import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, beforeEach, vi } from 'vitest';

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
import {
  buildMakeNpcPatch,
  DtpCombatSidebar,
  partitionDtpTokens
} from '../src/ui/master/components/dtp/DtpCombatSidebar';
import { normalizeEntity, normalizeGameState } from '../src/modules/persistence/normalizer';
import { useGameStore } from '../src/stores/useGameStore';
import { useUIStore } from '../src/stores/useUIStore';
import type { Entity } from '../src/types/entity';

function makeToken(overrides: Partial<Entity> = {}): Entity {
  return normalizeEntity({
    id: overrides.id ?? `tok_${Math.random().toString(36).slice(2, 8)}`,
    type: 'token',
    name: overrides.name ?? 'Token',
    x: 100,
    y: 100,
    width: 70,
    height: 70,
    rotation: 0,
    opacity: 1,
    zIndex: 10,
    visibleToPlayers: true,
    side: 'neutral',
    ...overrides
  });
}

describe('DTP: clasificación de tokens neutrales en PNJ / Aliados y Objetos', () => {
  beforeEach(() => {
    useUIStore.setState({ dtpPanelOpen: true, dtpCalculatorOpen: false, selectedEntityIds: [] });
  });

  it('1. partitionDtpTokens separa pj, enemigo, pnj, objeto y otros (ignorando no-tokens)', () => {
    const pj = makeToken({ id: 'pj_1', name: 'Aldric', side: 'jugador' });
    const enemy = makeToken({ id: 'en_1', name: 'Trasgo', side: 'enemigo' });
    const npc = makeToken({ id: 'npc_1', name: 'Posadero', side: 'neutral', dtpRole: 'pnj' });
    const obj = makeToken({ id: 'obj_1', name: 'Barril', side: 'neutral', dtpRole: 'objeto' });
    const other = makeToken({ id: 'oth_1', name: 'Aldeano', side: 'neutral' });
    const map = normalizeEntity({
      id: 'map_1',
      type: 'map',
      name: 'Taberna',
      x: 0,
      y: 0,
      width: 1000,
      height: 800
    });

    const parts = partitionDtpTokens([pj, enemy, npc, obj, other, map]);

    expect(parts.pjs.map((e) => e.id)).toEqual(['pj_1']);
    expect(parts.enemies.map((e) => e.id)).toEqual(['en_1']);
    expect(parts.npcs.map((e) => e.id)).toEqual(['npc_1']);
    expect(parts.objects.map((e) => e.id)).toEqual(['obj_1']);
    expect(parts.others.map((e) => e.id)).toEqual(['oth_1']);
  });

  it('2. normalizeEntity / normalizeGameState conserva dtpRole en neutrales y es retrocompatible', () => {
    const rawGame = {
      id: 'game_dtp_roles',
      name: 'Partida prueba',
      entities: [
        { id: 'npc_1', type: 'token', name: 'Guardia', side: 'neutral', dtpRole: 'pnj' },
        { id: 'obj_1', type: 'token', name: 'Cofre', side: 'neutral', dtpRole: 'objeto' },
        { id: 'legacy_neutral', type: 'token', name: 'Viejo', side: 'neutral' },
        { id: 'bad_role', type: 'token', name: 'Raro', side: 'neutral', dtpRole: 'invalido' },
        { id: 'pj_with_role', type: 'token', name: 'Héroe', side: 'jugador', dtpRole: 'pnj' },
        { id: 'en_with_role', type: 'token', name: 'Orco', side: 'enemigo', dtpRole: 'objeto' }
      ]
    };

    const saved = JSON.parse(JSON.stringify(normalizeGameState(rawGame)));
    const reloaded = normalizeGameState(saved);

    const byId = new Map(reloaded.entities.map((e) => [e.id, e]));
    expect(byId.get('npc_1')?.dtpRole).toBe('pnj');
    expect(byId.get('obj_1')?.dtpRole).toBe('objeto');
    expect(byId.get('legacy_neutral')?.dtpRole).toBeUndefined();
    expect(byId.get('bad_role')?.dtpRole).toBeUndefined();
    expect(byId.get('pj_with_role')?.dtpRole).toBeUndefined();
    expect(byId.get('en_with_role')?.dtpRole).toBeUndefined();
  });

  it('3. "Hacer PNJ" (buildMakeNpcPatch) crea ficha básica si falta y conserva la existente si ya tiene', () => {
    const sinFicha = makeToken({ id: 'n1', name: 'Mercader', side: 'neutral' });
    expect(sinFicha.dtp).toBeUndefined();

    const patchSinFicha = buildMakeNpcPatch(sinFicha);
    expect(patchSinFicha.side).toBe('neutral');
    expect(patchSinFicha.dtpRole).toBe('pnj');
    expect(patchSinFicha.dtp).toBeDefined();
    expect(patchSinFicha.dtp!.pvMax).toBeGreaterThan(0);
    expect(patchSinFicha.dtp!.pvCurrent).toBe(patchSinFicha.dtp!.pvMax);

    const conFicha = makeToken({
      id: 'n2',
      name: 'Capitán',
      side: 'neutral',
      dtp: {
        pvCurrent: 65,
        pvMax: 80,
        BO: 45,
        BD: 25,
        BL: 0,
        BM: 0,
        BDM: 0,
        MM: 10,
        INI: 15,
        armor: 'cmalla'
      }
    });

    const patchConFicha = buildMakeNpcPatch(conFicha);
    expect(patchConFicha.side).toBe('neutral');
    expect(patchConFicha.dtpRole).toBe('pnj');
    expect(patchConFicha.dtp).toBeUndefined(); // No sobrescribe la ficha existente
  });

  it('4. En DtpCombatSidebar, los objetos no salen en las listas principales y sí en «Objetos (N)» plegado', () => {
    const pj = makeToken({ id: 'pj_1', name: 'Elara', side: 'jugador' });
    const enemy = makeToken({ id: 'en_1', name: 'Goblin', side: 'enemigo' });
    const npc = makeToken({
      id: 'npc_1',
      name: 'Tabernero',
      side: 'neutral',
      dtpRole: 'pnj',
      dtp: {
        pvCurrent: 35,
        pvMax: 40,
        BO: 10,
        BD: 5,
        BL: 0,
        BM: 0,
        BDM: 0,
        MM: 0,
        INI: 5,
        armor: 'sa'
      }
    });
    const obj = makeToken({
      id: 'obj_1',
      name: 'Mesa de madera',
      side: 'neutral',
      dtpRole: 'objeto'
    });
    const other = makeToken({ id: 'oth_1', name: 'Desconocido', side: 'neutral' });

    useGameStore.getState().setGame(
      normalizeGameState({
        id: 'g_sidebar',
        name: 'Sidebar Test',
        entities: [pj, enemy, npc, obj, other]
      })
    );

    const html = renderToStaticMarkup(React.createElement(DtpCombatSidebar));

    // Sección PNJ / Aliados abierta por defecto con la tarjeta del PNJ y botón "Quitar de PNJ"
    expect(html).toContain('PNJ / Aliados');
    expect(html).toContain('Tabernero');
    expect(html).toContain('Quitar de PNJ');
    expect(html).toContain('border-indigo-500/60');

    // Sección Otros renombrada a "Otros (sin clasificar)"
    expect(html).toContain('Otros (sin clasificar)');

    // Objetos (1) presente y plegado por defecto (el nombre del objeto no aparece en las listas principales)
    expect(html).toContain('Objetos (1)');
    expect(html).not.toContain('Mesa de madera');
  });

  it('5. Si no hay objetos, el desplegable «Objetos (N)» no se muestra', () => {
    const npc = makeToken({ id: 'npc_1', name: 'Guía', side: 'neutral', dtpRole: 'pnj' });

    useGameStore.getState().setGame(
      normalizeGameState({
        id: 'g_no_objects',
        name: 'No Objects',
        entities: [npc]
      })
    );

    const html = renderToStaticMarkup(React.createElement(DtpCombatSidebar));
    expect(html).toContain('PNJ / Aliados');
    expect(html).toContain('Guía');
    expect(html).not.toContain('Objetos (');
  });
});
