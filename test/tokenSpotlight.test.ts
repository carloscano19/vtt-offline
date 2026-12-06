import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

const savedGamesTable = new Map<string, any>();
const gamesTable = new Map<string, any>();
const queriedLibraryAssetIds: string[][] = [];

vi.mock('../src/modules/supabase/supabaseClient', () => {
  return {
    isSupabaseConfigured: () => true,
    supabase: {
      auth: {
        getSession: () => Promise.resolve({ data: { session: null }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } })
      },
      storage: {
        from: () => ({
          createSignedUrl: (path: string) =>
            Promise.resolve({ data: { signedUrl: `https://example.test/${path}` }, error: null })
        })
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
              const existing = savedGamesTable.get(payload.id) || {};
              savedGamesTable.set(payload.id, structuredClone({ ...existing, ...payload }));
              return Promise.resolve({ data: payload, error: null });
            },
            update: (payload: any) => ({
              eq: (_col: string, val: any) => {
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
            }
          };
        }

        if (table === 'library_assets') {
          return {
            select: () => ({
              in: (_col: string, ids: string[]) => {
                queriedLibraryAssetIds.push([...ids]);
                return Promise.resolve({
                  data: ids.map((id) => ({
                    id,
                    storage_path: `shared/image/${id}.png`,
                    type: 'image',
                    mime_type: 'image/png',
                    name: `Asset ${id}`
                  })),
                  error: null
                });
              }
            })
          };
        }

        return {};
      }
    }
  };
});

import JSZip from 'jszip';
import { db } from '../src/db/dexie';
import { useGameStore } from '../src/stores/useGameStore';
import { Entity } from '../src/types/entity';
import { filterStateForPlayers } from '../src/modules/sync/syncChannel';
import { filterStateForRemote, onlineRoomManager } from '../src/modules/online/onlineRoomManager';
import { saveAutoSaveToDb, saveGameToDb } from '../src/modules/persistence/saveManager';
import { saveGameToCloudSaved } from '../src/modules/persistence/cloudSavedGames';
import { cloudGameSync } from '../src/modules/persistence/cloudGameSync';
import { exportVttSave, importVttSave } from '../src/modules/persistence/exporter';
import { authManager } from '../src/modules/auth/authManager';

function makeToken(overrides: Partial<Entity> = {}): Entity {
  return {
    id: 'tok_dragon',
    type: 'token',
    name: 'Dragón Rojo',
    assetId: 'asset_dragon_1',
    x: 200,
    y: 200,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    side: 'enemigo',
    chromaKey: { enabled: true, color: '#00ff00', tolerance: 20 },
    ...overrides
  };
}

describe('Bloque 6 — Vista ampliada de tokens (Spotlight)', () => {
  beforeEach(async () => {
    savedGamesTable.clear();
    gamesTable.clear();
    queriedLibraryAssetIds.length = 0;
    await db.savedGames.clear();
    await db.autoSave.clear();
    await db.assets.clear();
    useGameStore.getState().resetGame();
    vi.spyOn(authManager, 'isAuthenticated').mockReturnValue(true);
    vi.spyOn(authManager, 'getUser').mockReturnValue({ id: 'user_master_1', email: 'gm@test.local' } as any);
  });

  it('1. Se abre primero solo en el máster (showOnPlayers=false), sin ensuciar historial ni updatedAt, e ignora mapas o entidades sin imagen', () => {
    const store = useGameStore.getState();
    store.addEntity(makeToken());
    store.addEntity(
      makeToken({
        id: 'map_1',
        type: 'map',
        name: 'Mapa',
        assetId: 'asset_map_1'
      })
    );
    store.addEntity(
      makeToken({
        id: 'tok_no_asset',
        type: 'token',
        name: 'Sin imagen',
        assetId: undefined
      })
    );
    // Limpiar historial tras preparación
    useGameStore.setState({ past: [], future: [] });

    const beforeUpdatedAt = useGameStore.getState().game.updatedAt;

    // Mapa y entidad sin assetId se ignoran
    useGameStore.getState().openTokenSpotlight('map_1');
    expect(useGameStore.getState().game.spotlight).toBeNull();
    useGameStore.getState().openTokenSpotlight('tok_no_asset');
    expect(useGameStore.getState().game.spotlight).toBeNull();

    // Token válido abre solo en el máster
    useGameStore.getState().openTokenSpotlight('tok_dragon');
    const sp = useGameStore.getState().game.spotlight;
    expect(sp).not.toBeNull();
    expect(sp?.entityId).toBe('tok_dragon');
    expect(sp?.assetId).toBe('asset_dragon_1');
    expect(sp?.name).toBe('Dragón Rojo');
    expect(sp?.showOnPlayers).toBe(false);
    expect(sp?.chromaKey).toEqual({ enabled: true, color: '#00ff00', tolerance: 20 });

    // No ensucia historial ni updatedAt
    expect(useGameStore.getState().canUndo()).toBe(false);
    expect(useGameStore.getState().game.updatedAt).toBe(beforeUpdatedAt);

    // Mostrar en TV / Jugadores y cerrar
    useGameStore.getState().setSpotlightShowOnPlayers(true);
    expect(useGameStore.getState().game.spotlight?.showOnPlayers).toBe(true);

    useGameStore.getState().closeSpotlight();
    expect(useGameStore.getState().game.spotlight).toBeNull();
  });

  it('2. Al eliminar el token ampliado, el spotlight se cierra automáticamente', () => {
    useGameStore.getState().addEntity(makeToken());
    useGameStore.getState().openTokenSpotlight('tok_dragon');
    expect(useGameStore.getState().game.spotlight?.entityId).toBe('tok_dragon');

    useGameStore.getState().removeEntities(['tok_dragon']);
    expect(useGameStore.getState().game.spotlight).toBeNull();
  });

  it('3. Sincronización con TV y jugadores remotos: solo envía spotlight si showOnPlayers es true y firma su asset en sala online', async () => {
    // Token oculto en el tablero pero mostrado explícitamente en spotlight
    useGameStore.getState().addEntity(
      makeToken({
        id: 'tok_secret_boss',
        name: 'Jefe Secreto',
        assetId: 'asset_boss_secret',
        visibleToPlayers: false
      })
    );
    useGameStore.getState().openTokenSpotlight('tok_secret_boss');

    // Mientras showOnPlayers=false: ni TV ni jugadores remotos reciben spotlight
    const stateMasterOnly = useGameStore.getState().game;
    const tvHidden = filterStateForPlayers(stateMasterOnly);
    const remoteHidden = filterStateForRemote(stateMasterOnly);
    expect(tvHidden.spotlight).toBeNull();
    expect(remoteHidden.spotlight).toBeNull();

    const manifestHidden = await onlineRoomManager.signAssetsForState(remoteHidden);
    expect(manifestHidden['asset_boss_secret']).toBeUndefined();

    // Al pulsar "Mostrar en TV / Jugadores": TV y remotos reciben spotlight y el asset se firma
    useGameStore.getState().setSpotlightShowOnPlayers(true);
    const stateShown = useGameStore.getState().game;
    const tvShown = filterStateForPlayers(stateShown);
    const remoteShown = filterStateForRemote(stateShown);
    expect(tvShown.spotlight?.entityId).toBe('tok_secret_boss');
    expect(tvShown.spotlight?.showOnPlayers).toBe(true);
    expect(remoteShown.spotlight?.entityId).toBe('tok_secret_boss');
    expect(remoteShown.spotlight?.showOnPlayers).toBe(true);

    const manifestShown = await onlineRoomManager.signAssetsForState(remoteShown);
    expect(manifestShown['asset_boss_secret']?.url).toContain('asset_boss_secret');
  });

  it('4. spotlight es temporal: NO se guarda en Dexie, ni en saved_games, ni en games, ni en archivos .vttsave / .vtt, y se limpia en closeBoard', async () => {
    useGameStore.getState().addEntity(makeToken());
    useGameStore.getState().openTokenSpotlight('tok_dragon');
    useGameStore.getState().setSpotlightShowOnPlayers(true);

    const gameWithSpotlight = {
      ...useGameStore.getState().game,
      cloudSavedId: 'cloud_game_1',
      cloudSavedName: 'Campaña Test',
      cloudSavedOwner: 'Carlos'
    };
    expect(gameWithSpotlight.spotlight?.entityId).toBe('tok_dragon');

    // 1. Dexie savedGames y autoSave
    await saveGameToDb(gameWithSpotlight);
    await saveAutoSaveToDb(gameWithSpotlight);

    const storedSaved = await db.savedGames.get(gameWithSpotlight.id);
    const storedAuto = await db.autoSave.get('current');
    expect((storedSaved?.data as any)?.spotlight).toBeUndefined();
    expect((storedAuto?.data as any)?.spotlight).toBeUndefined();

    // 2. Supabase saved_games (saveGameToCloudSaved y cloudGameSync.saveGameToCloud) y games
    const res = await saveGameToCloudSaved({
      id: 'cloud_game_1',
      name: 'Campaña Test',
      owner: 'Carlos',
      game: gameWithSpotlight
    });
    expect(res.success).toBe(true);
    expect(savedGamesTable.get('cloud_game_1')?.data?.spotlight).toBeUndefined();

    await cloudGameSync.saveGameToCloud(gameWithSpotlight, { explicit: true });
    expect(gamesTable.get('default')?.state?.spotlight).toBeUndefined();
    expect(savedGamesTable.get('cloud_game_1')?.data?.spotlight).toBeUndefined();

    // 3. Archivo .vttsave / .vtt exportado e importado
    const blob = await exportVttSave(gameWithSpotlight);
    const buffer = await blob.arrayBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const exportedJson = JSON.parse(await zip.file('game.json')!.async('text'));
    expect(exportedJson.spotlight).toBeUndefined();

    // Incluso si un archivo .vttsave externo trajera spotlight inyectado, importVttSave lo limpia
    zip.file(
      'game.json',
      JSON.stringify({
        ...exportedJson,
        spotlight: gameWithSpotlight.spotlight
      })
    );
    const tamperedBuffer = await zip.generateAsync({ type: 'arraybuffer' });
    const imported = await importVttSave(tamperedBuffer);
    expect(imported.spotlight).toBeUndefined();

    // 4. closeBoard limpia el spotlight en memoria
    useGameStore.getState().setGame(gameWithSpotlight);
    expect(useGameStore.getState().game.spotlight).not.toBeNull();
    await cloudGameSync.closeBoard();
    expect(useGameStore.getState().game.spotlight).toBeNull();
  });
});
