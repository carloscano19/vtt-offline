import 'fake-indexeddb/auto';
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
import { syncChannel } from '../src/modules/sync/syncChannel';
import {
  normalizeGameState,
  stripEphemeralGameState
} from '../src/modules/persistence/normalizer';
import {
  loadAutoSaveFromDb,
  loadGameFromDb,
  saveAutoSaveToDb,
  saveGameToDb
} from '../src/modules/persistence/saveManager';
import { db } from '../src/db/dexie';
import { TopToolbar } from '../src/ui/master/components/TopToolbar';
import { PlayersApp } from '../src/ui/players/PlayersApp';

describe('Cambio 4: Botón «Ocultar todo» en menú Niebla (pantalla de jugadores en negro)', () => {
  beforeEach(async () => {
    await db.savedGames.clear();
    await db.autoSave.clear();
    useGameStore.getState().setGame(
      normalizeGameState({
        id: 'game_blackout',
        name: 'Test Blackout',
        fog: {
          enabled: true,
          rememberExplored: true,
          explored: [[[[0, 0], [200, 0], [200, 200], [0, 200], [0, 0]]]],
          revealed: [],
          showFarLightsInLoS: false
        },
        playerRoofsMode: 'auto',
        entities: []
      })
    );
  });

  it('1. Activar y desactivar emite estado de sincronización y no altera niebla, explorado, tejados ni cámara', () => {
    const sendSpy = vi.spyOn(syncChannel, 'sendState');
    const beforeFog = JSON.stringify(useGameStore.getState().game.fog);
    const beforeCam = JSON.stringify(useGameStore.getState().game.playerCamera);
    const beforeRoofs = useGameStore.getState().game.playerRoofsMode;

    useGameStore.getState().setPlayersScreenBlackout(true);
    expect(useGameStore.getState().game.playersScreenBlackout).toBe(true);
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({ playersScreenBlackout: true }),
      true
    );

    // Niebla, explorado, tejados y cámara intactos
    expect(JSON.stringify(useGameStore.getState().game.fog)).toBe(beforeFog);
    expect(JSON.stringify(useGameStore.getState().game.playerCamera)).toBe(beforeCam);
    expect(useGameStore.getState().game.playerRoofsMode).toBe(beforeRoofs);

    // Desactivar vuelve exactamente al estado previo
    useGameStore.getState().setPlayersScreenBlackout(false);
    expect(useGameStore.getState().game.playersScreenBlackout).toBeFalsy();
    expect(sendSpy).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ playersScreenBlackout: true }),
      true
    );
    expect(JSON.stringify(useGameStore.getState().game.fog)).toBe(beforeFog);

    sendSpy.mockRestore();
  });

  it('2. No se persiste al guardar (stripEphemeralGameState, saveGameToDb, saveAutoSaveToDb) y al cargar empieza desactivado', async () => {
    useGameStore.getState().setPlayersScreenBlackout(true);
    const state = useGameStore.getState().game;
    expect(state.playersScreenBlackout).toBe(true);

    const stripped = stripEphemeralGameState(state);
    expect(stripped.playersScreenBlackout).toBeUndefined();

    await saveGameToDb(state);
    const loadedSaved = await loadGameFromDb(state.id);
    expect(loadedSaved?.playersScreenBlackout).toBeFalsy();

    await saveAutoSaveToDb(state);
    const loadedAuto = await loadAutoSaveFromDb();
    expect(loadedAuto?.playersScreenBlackout).toBeFalsy();
  });

  it('3. UI: TopToolbar muestra etiqueta roja «PANTALLA OCULTA» y PlayersApp activa la cortina negra (duration-200)', () => {
    (globalThis as any).document = {
      fullscreenElement: null,
      addEventListener: () => {},
      removeEventListener: () => {}
    };

    try {
      const toolbarOff = renderToStaticMarkup(
        React.createElement(TopToolbar, { onOpenGridModal: () => {}, onOpenRulerModal: () => {} })
      );
      expect(toolbarOff).not.toContain('PANTALLA OCULTA');

      const tvOff = renderToStaticMarkup(React.createElement(PlayersApp));
      expect(tvOff).toContain('players-blackout-curtain');
      expect(tvOff).toContain('duration-200');
      expect(tvOff).toContain('opacity-0');

      useGameStore.getState().setPlayersScreenBlackout(true);

      const toolbarOn = renderToStaticMarkup(
        React.createElement(TopToolbar, { onOpenGridModal: () => {}, onOpenRulerModal: () => {} })
      );
      expect(toolbarOn).toContain('PANTALLA OCULTA');

      const tvOn = renderToStaticMarkup(React.createElement(PlayersApp));
      expect(tvOn).toContain('players-blackout-curtain');
      expect(tvOn).toContain('opacity-100');
    } finally {
      delete (globalThis as any).document;
    }
  });
});
