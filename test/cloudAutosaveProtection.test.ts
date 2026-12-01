import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

const savedGamesTable = new Map<string, any>();
const gamesTable = new Map<string, any>();
let savedGamesWriteCount = 0;

vi.mock('../src/modules/supabase/supabaseClient', () => {
  return {
    isSupabaseConfigured: () => true,
    supabase: {
      auth: {
        getSession: () => Promise.resolve({ data: { session: null }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } })
      },
      from: (table: string) => {
        if (table === 'saved_games') {
          return {
            select: () => ({
              eq: (_col: string, val: any) => ({
                maybeSingle: () => {
                  const found = savedGamesTable.get(val);
                  return Promise.resolve({ data: found ? structuredClone(found) : null, error: null });
                }
              })
            }),
            upsert: (payload: any) => {
              savedGamesWriteCount++;
              const existing = savedGamesTable.get(payload.id) || {};
              savedGamesTable.set(payload.id, structuredClone({ ...existing, ...payload }));
              return Promise.resolve({ data: payload, error: null });
            },
            update: (payload: any) => ({
              eq: (_col: string, val: any) => {
                savedGamesWriteCount++;
                const existing = savedGamesTable.get(val);
                if (existing) {
                  savedGamesTable.set(val, structuredClone({ ...existing, ...payload }));
                }
                return Promise.resolve({ error: null });
              }
            })
          };
        }

        if (table === 'games') {
          return {
            select: () => ({
              eq: (_col: string, val: any) => ({
                maybeSingle: () => {
                  const found = gamesTable.get(val);
                  return Promise.resolve({ data: found ? structuredClone(found) : null, error: null });
                }
              })
            }),
            upsert: (payload: any) => {
              gamesTable.set(payload.id, structuredClone(payload));
              return Promise.resolve({ error: null });
            },
            delete: () => ({
              eq: (_col: string, val: any) => {
                gamesTable.delete(val);
                return Promise.resolve({ error: null });
              }
            })
          };
        }

        if (table === 'library_assets') {
          return {
            select: () => ({
              in: () => Promise.resolve({ data: [], error: null })
            })
          };
        }

        return {};
      }
    }
  };
});

import { cloudGameSync } from '../src/modules/persistence/cloudGameSync';
import {
  createDuplicatedGame,
  getStoredActiveCloudGameId,
  setStoredActiveCloudGameId
} from '../src/modules/persistence/cloudSavedGames';
import { exportVttSave, importVttSave } from '../src/modules/persistence/exporter';
import { saveAutoSaveToDb } from '../src/modules/persistence/saveManager';
import { authManager } from '../src/modules/auth/authManager';
import { useGameStore } from '../src/stores/useGameStore';
import { db } from '../src/db/dexie';
import { Entity, GameState } from '../src/types/game';

function makeToken(id: string, name: string): Entity {
  return {
    id,
    name,
    type: 'token',
    x: 100,
    y: 100,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    locked: false,
    visibleToPlayers: true
  };
}

function makeGame(overrides: Partial<GameState> = {}): GameState {
  useGameStore.getState().resetGame();
  return {
    ...useGameStore.getState().game,
    ...overrides
  };
}

describe('Protección de autoguardado y partidas en la nube', () => {
  beforeEach(async () => {
    savedGamesTable.clear();
    gamesTable.clear();
    savedGamesWriteCount = 0;

    await db.assets.clear();
    await db.savedGames.clear();
    await db.autoSave.clear();

    cloudGameSync.cancelPendingAutoSave();
    setStoredActiveCloudGameId(null);
    useGameStore.getState().resetGame();

    vi.restoreAllMocks();
    vi.spyOn(authManager, 'isAuthenticated').mockReturnValue(true);
    vi.spyOn(authManager, 'getUser').mockReturnValue({ id: 'user_master_1' } as any);
  });

  it('1. Arranque con tablero vacío: no se escribe nada en saved_games', async () => {
    const dimanseiroGame = makeGame({
      id: 'game_dim',
      name: 'Campaña Dimanseiro',
      cloudSavedId: 'cgame_dimanseiro',
      cloudSavedName: 'Campaña Dimanseiro',
      cloudSavedOwner: 'Dimanseiro',
      entities: [makeToken('t1', 'Mago')],
      updatedAt: 1000
    });

    savedGamesTable.set('cgame_dimanseiro', {
      id: 'cgame_dimanseiro',
      name: 'Campaña Dimanseiro',
      owner: 'Dimanseiro',
      data: dimanseiroGame,
      updated_at: new Date(1000).toISOString()
    });

    // Aunque localStorage tenga un ID antiguo y vtt.games ('default') tenga un tablero vacío más reciente
    setStoredActiveCloudGameId('cgame_dimanseiro');
    gamesTable.set('default', {
      id: 'default',
      name: 'Nueva Partida',
      state: makeGame({ name: 'Nueva Partida', entities: [], updatedAt: 5000 }),
      updated_at: new Date(5000).toISOString()
    });

    // Tablero recién arrancado vacío sin autoguardado en Dexie
    useGameStore.getState().resetGame();
    await cloudGameSync.syncOnStartupOrLogin();

    expect(savedGamesWriteCount).toBe(0);
    expect(useGameStore.getState().game.entities).toHaveLength(0);
    expect(useGameStore.getState().game.cloudSavedId).toBeNull();

    // Incluso si se invocara saveGameToCloud con el tablero vacío sin cloudSavedId, nunca debe usar el fallback de localStorage
    await cloudGameSync.saveGameToCloud(useGameStore.getState().game);
    expect(savedGamesWriteCount).toBe(0);

    const row = savedGamesTable.get('cgame_dimanseiro');
    expect(row.name).toBe('Campaña Dimanseiro');
    expect(row.data.entities).toHaveLength(1);
  });

  it('2. "Cerrar tablero" en el navegador A y luego arrancar el navegador B con su partida: la partida de B no cambia', async () => {
    const gameA = makeGame({
      id: 'game_A',
      name: 'Canino mapa1',
      cloudSavedId: 'cgame_A',
      cloudSavedName: 'Canino mapa1',
      cloudSavedOwner: 'Carlos',
      entities: [makeToken('tA', 'Caballero')],
      updatedAt: 2000
    });
    const gameB = makeGame({
      id: 'game_B',
      name: 'Aventura Dimanseiro',
      cloudSavedId: 'cgame_B',
      cloudSavedName: 'Aventura Dimanseiro',
      cloudSavedOwner: 'Dimanseiro',
      entities: [makeToken('tB1', 'Elfo'), makeToken('tB2', 'Enano')],
      updatedAt: 2000
    });

    savedGamesTable.set('cgame_A', {
      id: 'cgame_A',
      name: 'Canino mapa1',
      owner: 'Carlos',
      data: gameA,
      updated_at: new Date(2000).toISOString()
    });
    savedGamesTable.set('cgame_B', {
      id: 'cgame_B',
      name: 'Aventura Dimanseiro',
      owner: 'Dimanseiro',
      data: gameB,
      updated_at: new Date(2000).toISOString()
    });

    // Navegador A tiene abierta su partida y pulsa "Cerrar tablero"
    setStoredActiveCloudGameId('cgame_A');
    useGameStore.getState().setGame(gameA);
    await cloudGameSync.closeBoard();

    // games('default') ahora tiene el tablero vacío de A con timestamp más reciente
    expect(gamesTable.get('default').state.entities).toHaveLength(0);
    expect(getStoredActiveCloudGameId()).toBeNull();

    // Ahora arranca Navegador B con su autoguardado local apuntando a cgame_B
    useGameStore.getState().resetGame();
    await saveAutoSaveToDb(gameB);
    setStoredActiveCloudGameId('cgame_B');

    await cloudGameSync.syncOnStartupOrLogin();

    const loadedInB = useGameStore.getState().game;
    expect(loadedInB.cloudSavedId).toBe('cgame_B');
    expect(loadedInB.name).toBe('Aventura Dimanseiro');
    expect(loadedInB.entities).toHaveLength(2);

    const rowB = savedGamesTable.get('cgame_B');
    expect(rowB.name).toBe('Aventura Dimanseiro');
    expect(rowB.data.entities).toHaveLength(2);
  });

  it('3. Dos másteres con partidas distintas guardando a la vez: ninguno pisa al otro', async () => {
    const gameCarlos = makeGame({
      id: 'g_carlos',
      name: 'Canino mapa1',
      cloudSavedId: 'cgame_carlos',
      cloudSavedName: 'Canino mapa1',
      cloudSavedOwner: 'Carlos',
      entities: [makeToken('tc1', 'Paladín')],
      updatedAt: 3000
    });
    const gameDim = makeGame({
      id: 'g_dim',
      name: 'Torre Oscura',
      cloudSavedId: 'cgame_dim',
      cloudSavedName: 'Torre Oscura',
      cloudSavedOwner: 'Dimanseiro',
      entities: [makeToken('td1', 'Bárbaro'), makeToken('td2', 'Pícaro')],
      updatedAt: 3000
    });

    savedGamesTable.set('cgame_carlos', {
      id: 'cgame_carlos',
      name: 'Canino mapa1',
      owner: 'Carlos',
      data: gameCarlos,
      updated_at: new Date(3000).toISOString()
    });
    savedGamesTable.set('cgame_dim', {
      id: 'cgame_dim',
      name: 'Torre Oscura',
      owner: 'Dimanseiro',
      data: gameDim,
      updated_at: new Date(3000).toISOString()
    });

    // Aunque localStorage apunte a Carlos, ambos guardan simultáneamente sus propias partidas
    setStoredActiveCloudGameId('cgame_carlos');

    const updatedCarlos = {
      ...gameCarlos,
      entities: [makeToken('tc1', 'Paladín'), makeToken('tc2', 'Clérigo')],
      updatedAt: 4000
    };
    const updatedDim = {
      ...gameDim,
      entities: [makeToken('td1', 'Bárbaro'), makeToken('td2', 'Pícaro'), makeToken('td3', 'Hechicero')],
      updatedAt: 4000
    };

    await Promise.all([
      cloudGameSync.saveGameToCloud(updatedCarlos),
      cloudGameSync.saveGameToCloud(updatedDim)
    ]);

    const rowCarlos = savedGamesTable.get('cgame_carlos');
    const rowDim = savedGamesTable.get('cgame_dim');

    expect(rowCarlos.name).toBe('Canino mapa1');
    expect(rowCarlos.data.entities.map((e: Entity) => e.name)).toEqual(['Paladín', 'Clérigo']);

    expect(rowDim.name).toBe('Torre Oscura');
    expect(rowDim.data.entities.map((e: Entity) => e.name)).toEqual(['Bárbaro', 'Pícaro', 'Hechicero']);
  });

  it('4. Un autoguardado con 0 entidades sobre una fila con entidades se bloquea', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const populatedGame = makeGame({
      id: 'g_full',
      name: 'Fortaleza',
      cloudSavedId: 'cgame_full',
      cloudSavedName: 'Fortaleza',
      cloudSavedOwner: 'Dimanseiro',
      entities: [makeToken('t1', 'Guardián'), makeToken('t2', 'Arquero')],
      updatedAt: 5000
    });

    savedGamesTable.set('cgame_full', {
      id: 'cgame_full',
      name: 'Fortaleza',
      owner: 'Dimanseiro',
      data: populatedGame,
      updated_at: new Date(5000).toISOString()
    });

    const emptyAutoSave: GameState = {
      ...populatedGame,
      name: 'Nueva Partida',
      entities: [],
      updatedAt: 6000
    };

    // Autoguardado (explicit = false): debe bloquearse y escribir console.warn
    await cloudGameSync.saveGameToCloud(emptyAutoSave);

    expect(savedGamesWriteCount).toBe(0);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Seguro anti-vaciado'));

    const rowAfterAuto = savedGamesTable.get('cgame_full');
    expect(rowAfterAuto.name).toBe('Fortaleza');
    expect(rowAfterAuto.data.entities).toHaveLength(2);

    // Guardado explícito del usuario (explicit = true): sí se permite
    await cloudGameSync.saveGameToCloud(emptyAutoSave, { explicit: true });
    expect(savedGamesWriteCount).toBe(1);
    expect(savedGamesTable.get('cgame_full').data.entities).toHaveLength(0);
  });

  it('5. Duplicar o importar .vttsave no escribe en la partida original', async () => {
    const originalGame = makeGame({
      id: 'g_orig',
      name: 'Campaña Original',
      cloudSavedId: 'cgame_orig',
      cloudSavedName: 'Campaña Original',
      cloudSavedOwner: 'Carlos',
      entities: [makeToken('t_orig', 'Héroe Original')],
      updatedAt: 7000
    });

    savedGamesTable.set('cgame_orig', {
      id: 'cgame_orig',
      name: 'Campaña Original',
      owner: 'Carlos',
      data: originalGame,
      updated_at: new Date(7000).toISOString()
    });
    setStoredActiveCloudGameId('cgame_orig');

    // A) Duplicar
    const duplicated = createDuplicatedGame(originalGame, 'Campaña Original (Copia)');
    expect(getStoredActiveCloudGameId()).toBeNull();
    expect(duplicated.cloudSavedId).toBeNull();
    expect(duplicated.cloudSavedName).toBeNull();
    expect(duplicated.cloudSavedOwner).toBeNull();

    const modifiedDuplicate = {
      ...duplicated,
      entities: [makeToken('t_copy', 'Token de Copia')]
    };
    await cloudGameSync.saveGameToCloud(modifiedDuplicate);

    expect(savedGamesWriteCount).toBe(0);
    expect(savedGamesTable.get('cgame_orig').data.entities[0].name).toBe('Héroe Original');

    // B) Importar .vttsave (exportado desde una partida con cloudSavedId)
    setStoredActiveCloudGameId('cgame_orig');
    const blob = await exportVttSave(originalGame);
    const buffer = await blob.arrayBuffer();
    const imported = await importVttSave(buffer);

    expect(getStoredActiveCloudGameId()).toBeNull();
    expect(imported.cloudSavedId).toBeNull();
    expect(imported.cloudSavedName).toBeNull();
    expect(imported.cloudSavedOwner).toBeNull();

    const modifiedImport = {
      ...imported,
      name: 'Importada Modificada',
      entities: [makeToken('t_imp', 'Token Importado')]
    };
    await cloudGameSync.saveGameToCloud(modifiedImport);

    expect(savedGamesWriteCount).toBe(0);
    expect(savedGamesTable.get('cgame_orig').name).toBe('Campaña Original');
    expect(savedGamesTable.get('cgame_orig').data.entities[0].name).toBe('Héroe Original');
  });
});
