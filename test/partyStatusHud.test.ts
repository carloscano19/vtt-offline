import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>();
  const { createStore } = await import('zustand/vanilla');
  const createImpl = (createState: any) => {
    const api = createStore(createState);
    const useBoundStore: any = (selector?: any) => (selector ? selector(api.getState()) : api.getState());
    Object.assign(useBoundStore, api);
    return useBoundStore;
  };
  return {
    ...actual,
    create: (createState?: any) => (createState ? createImpl(createState) : createImpl)
  };
});

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { useGameStore } from '../src/stores/useGameStore';
import type { Entity } from '../src/types/entity';
import {
  buildPartyStatusSummary,
  getPartyPvColor,
  getPartyPvPercent
} from '../src/modules/combat/partyStatus';
import { filterStateForPlayers } from '../src/modules/sync/syncChannel';
import { filterStateForRemote } from '../src/modules/online/onlineRoomManager';
import { normalizeGameState, stripEphemeralGameState } from '../src/modules/persistence/normalizer';
import { PartyStatusHud } from '../src/ui/players/PartyStatusHud';
import { GridModal } from '../src/ui/master/components/GridModal';

function makeToken(overrides: Partial<Entity> = {}): Entity {
  return {
    id: 'tok_pj_1',
    type: 'token',
    name: 'Elowen',
    assetId: 'asset_elowen',
    x: 100,
    y: 100,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    side: 'jugador',
    dtp: {
      pvMax: 100,
      pvCurrent: 80,
      ppMax: 30,
      ppCurrent: 18,
      bo: 145,
      bd: 120,
      bl: 95,
      bm: 110,
      bdm: 105,
      mm: 20,
      ini: 14,
      armor: 'Cota de malla',
      actions: 'Espada larga +145',
      specials: 'Resistencia al frío',
      notes: 'Secreto del máster'
    },
    ...overrides
  };
}

describe('Panel de estado del grupo (PartyStatusHud) y privacidad DTP', () => {
  beforeEach(() => {
    useGameStore.getState().resetGame();
  });

  it('1. Colores de la barra de PV en los límites exactos (70 %, 69 %, 40 %, 39 %)', () => {
    expect(getPartyPvPercent(100, 100)).toBe(100);
    expect(getPartyPvColor(100, 100)).toBe('green');
    expect(getPartyPvColor(70, 100)).toBe('green');
    expect(getPartyPvColor(69, 100)).toBe('orange');
    expect(getPartyPvColor(40, 100)).toBe('orange');
    expect(getPartyPvColor(39, 100)).toBe('red');
    expect(getPartyPvColor(0, 100)).toBe('red');
  });

  it('2. Privacidad estricta: solo PJ visibles en partyStatus, sin enemigos, neutrales, ocultos ni stats DTP en TV ni remotos', () => {
    const store = useGameStore.getState();

    // PJ visible (side: 'jugador')
    store.addEntity(makeToken({ id: 'pj_visible', name: 'Elowen', side: 'jugador' }));

    // PJ legado con side: 'pj'
    store.addEntity(
      makeToken({
        id: 'pj_legacy',
        name: 'Borin',
        assetId: 'asset_borin',
        side: 'pj' as any,
        dtp: {
          pvMax: 80,
          pvCurrent: 30,
          bo: 130,
          bd: 100
        }
      })
    );

    // PJ oculto en el tablero
    store.addEntity(
      makeToken({
        id: 'pj_hidden',
        name: 'Sombra Oculta',
        side: 'jugador',
        visibleToPlayers: false
      })
    );

    // Enemigo visible con ficha DTP completa
    store.addEntity(
      makeToken({
        id: 'enemy_boss',
        name: 'Calabruto',
        assetId: 'asset_calabruto',
        side: 'enemigo',
        dtp: {
          pvMax: 240,
          pvCurrent: 190,
          ppMax: 50,
          ppCurrent: 40,
          bo: 210,
          bd: 185,
          notes: 'Debilidad secreta al fuego'
        }
      })
    );

    // Neutral visible con ficha DTP
    store.addEntity(
      makeToken({
        id: 'neutral_npc',
        name: 'Posadero',
        side: 'neutral',
        dtp: {
          pvMax: 40,
          pvCurrent: 40,
          bo: 55
        }
      })
    );

    // Objeto con bando 'jugador' (no es token)
    store.addEntity(
      makeToken({
        id: 'obj_chest',
        type: 'object',
        name: 'Cofre',
        side: 'jugador'
      })
    );

    const masterGame = useGameStore.getState().game;
    const tvState = filterStateForPlayers(masterGame);
    const remoteState = filterStateForRemote(masterGame);

    for (const filtered of [tvState, remoteState]) {
      // entity.dtp sigue eliminado en TODAS las entidades
      for (const ent of filtered.entities) {
        expect('dtp' in ent).toBe(false);
        expect((ent as any).dtp).toBeUndefined();
      }

      // partyStatus SOLO incluye los 2 PJ visibles
      expect(filtered.partyStatus).toHaveLength(2);
      expect(filtered.partyStatus?.map((m) => m.id)).toEqual(['pj_visible', 'pj_legacy']);

      const elowen = filtered.partyStatus![0];
      expect(elowen).toEqual({
        id: 'pj_visible',
        name: 'Elowen',
        assetId: 'asset_elowen',
        pvCurrent: 80,
        pvMax: 100,
        ppCurrent: 18,
        ppMax: 30
      });
      // Solo las claves permitidas
      expect(Object.keys(elowen).sort()).toEqual([
        'assetId',
        'id',
        'name',
        'ppCurrent',
        'ppMax',
        'pvCurrent',
        'pvMax'
      ]);

      const borin = filtered.partyStatus![1];
      expect(borin).toEqual({
        id: 'pj_legacy',
        name: 'Borin',
        assetId: 'asset_borin',
        pvCurrent: 30,
        pvMax: 80
      });
      expect(borin.ppMax).toBeUndefined();
      expect(borin.ppCurrent).toBeUndefined();

      // Ningún dato secreto de DTP o enemigo se filtra en el payload de partyStatus ni en entidades
      const serializedParty = JSON.stringify(filtered.partyStatus);
      expect(serializedParty).not.toContain('Calabruto');
      expect(serializedParty).not.toContain('Posadero');
      expect(serializedParty).not.toContain('Sombra Oculta');
      expect(serializedParty).not.toContain('Cofre');
      expect(serializedParty).not.toContain('Cota de malla');
      expect(serializedParty).not.toContain('Secreto del máster');
      expect(serializedParty).not.toContain('Debilidad secreta');
      expect(serializedParty).not.toContain('"bo"');
      expect(serializedParty).not.toContain('"bd"');
      expect(serializedParty).not.toContain('"bl"');
      expect(serializedParty).not.toContain('"bm"');
      expect(serializedParty).not.toContain('"bdm"');
      expect(serializedParty).not.toContain('"mm"');
      expect(serializedParty).not.toContain('"ini"');
    }
  });

  it('3. Actualización en tiempo real al cambiar PV/PP, normalización al recibir y limpieza al persistir', () => {
    const store = useGameStore.getState();
    store.addEntity(makeToken({ id: 'pj_1', name: 'Aelindor', side: 'jugador' }));

    // Cambiar PV y PP desde el máster
    useGameStore.getState().adjustTokenPv('pj_1', -45); // 80 -> 35 (35 %, rojo)
    useGameStore.getState().adjustTokenPp('pj_1', -8); // 18 -> 10

    const tvState = filterStateForPlayers(useGameStore.getState().game);
    expect(tvState.partyStatus?.[0]?.pvCurrent).toBe(35);
    expect(tvState.partyStatus?.[0]?.ppCurrent).toBe(10);

    // Al aplicar normalizeGameState (como hace setGame en TV y remotos), partyStatus se conserva
    const normalized = normalizeGameState(tvState);
    expect(normalized.partyStatus).toEqual(tvState.partyStatus);
    expect(normalized.showPartyStatusToPlayers).toBe(true);

    // Al guardar/exportar, stripEphemeralGameState elimina partyStatus pero conserva el ajuste del máster
    const persisted = stripEphemeralGameState(normalized);
    expect(persisted.partyStatus).toBeUndefined();
    expect(persisted.showPartyStatusToPlayers).toBe(true);
  });

  it('4. Opción en Ajustes: activa por defecto y al desactivarla oculta el panel y vacía partyStatus', () => {
    expect(useGameStore.getState().game.showPartyStatusToPlayers).toBe(true);

    useGameStore.getState().addEntity(makeToken({ id: 'pj_1', name: 'Elowen', side: 'jugador' }));

    // Ajustes (GridModal) muestra la opción "Mostrar estado del grupo a los jugadores"
    const gridHtml = renderToStaticMarkup(
      React.createElement(GridModal, { isOpen: true, onClose: () => {} })
    );
    expect(gridHtml).toContain('Mostrar estado del grupo a los jugadores');

    // Con opción activa, TV recibe el resumen y PartyStatusHud renderiza barras y colores
    const activeTvState = filterStateForPlayers(useGameStore.getState().game);
    useGameStore.getState().setGame(activeTvState);
    const activeHtml = renderToStaticMarkup(React.createElement(PartyStatusHud));
    expect(activeHtml).toContain('data-party-status-hud="true"');
    expect(activeHtml).toContain('Elowen');
    expect(activeHtml).toContain('80/100');
    expect(activeHtml).toContain('data-pv-color="green"');
    expect(activeHtml).toContain('bg-emerald-500');
    expect(activeHtml).toContain('data-pp-bar="pj_1"');
    expect(activeHtml).toContain('bg-sky-500');

    // Al desactivar la opción en el máster
    useGameStore.getState().resetGame();
    useGameStore.getState().addEntity(makeToken({ id: 'pj_1', name: 'Elowen', side: 'jugador' }));
    useGameStore.getState().setShowPartyStatusToPlayers(false);

    const masterGame = useGameStore.getState().game;
    expect(buildPartyStatusSummary(masterGame)).toEqual([]);
    const hiddenTvState = filterStateForPlayers(masterGame);
    const hiddenRemoteState = filterStateForRemote(masterGame);
    expect(hiddenTvState.showPartyStatusToPlayers).toBe(false);
    expect(hiddenTvState.partyStatus).toEqual([]);
    expect(hiddenRemoteState.showPartyStatusToPlayers).toBe(false);
    expect(hiddenRemoteState.partyStatus).toEqual([]);

    // En la pantalla de jugadores el HUD no renderiza nada
    useGameStore.getState().setGame(hiddenTvState);
    expect(renderToStaticMarkup(React.createElement(PartyStatusHud))).toBe('');
  });

  it('5. Renderizado de alerta roja con pulso (< 40 %), naranja (40–69 %) y montaje exclusivo en TV y remoto (nunca máster ni solo mensajes)', () => {
    useGameStore.getState().setGame({
      ...useGameStore.getState().game,
      showPartyStatusToPlayers: true,
      partyStatus: [
        { id: 'pj_ok', name: 'Thalia', pvCurrent: 70, pvMax: 100, ppCurrent: 12, ppMax: 20 },
        { id: 'pj_warn', name: 'Kael', pvCurrent: 69, pvMax: 100 },
        { id: 'pj_crit', name: 'Lyra', pvCurrent: 39, pvMax: 100, ppCurrent: 5, ppMax: 10 }
      ]
    });

    const html = renderToStaticMarkup(React.createElement(PartyStatusHud));
    expect(html).toContain('data-pv-bar="pj_ok" data-pv-color="green"');
    expect(html).toContain('bg-emerald-500');
    expect(html).toContain('data-pv-bar="pj_warn" data-pv-color="orange"');
    expect(html).toContain('bg-amber-500');
    expect(html).toContain('data-pv-bar="pj_crit" data-pv-color="red"');
    expect(html).toContain('bg-rose-500 animate-pulse');
    expect(html).toContain('39/100');
    expect(html).toContain('bg-sky-500');

    // Comprobar dónde está montado PartyStatusHud
    const playersSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/ui/players/PlayersApp.tsx'),
      'utf8'
    );
    const remoteSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/ui/remote/RemotePlayerApp.tsx'),
      'utf8'
    );
    const masterSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/ui/master/MasterApp.tsx'),
      'utf8'
    );

    expect(playersSrc).toContain('<PartyStatusHud />');
    expect(remoteSrc).toContain('<PartyStatusHud />');
    expect(masterSrc).not.toContain('PartyStatusHud');

    // En RemotePlayerApp, el retorno temprano de modo "solo mensajes" ocurre ANTES de montar PartyStatusHud
    const messagesOnlyReturnIdx = remoteSrc.indexOf('if (isJoined && messagesOnly)');
    const partyHudMountIdx = remoteSrc.indexOf('<PartyStatusHud />');
    expect(messagesOnlyReturnIdx).toBeGreaterThan(-1);
    expect(partyHudMountIdx).toBeGreaterThan(messagesOnlyReturnIdx);
  });
});
