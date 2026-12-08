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
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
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
import {
  clampSpotlightZoom,
  DEFAULT_MASTER_SPOTLIGHT_ROTATION,
  getEffectiveSpotlightRotation,
  getEffectiveSpotlightZoom,
  getMasterSpotlightDefaultRotation,
  getNextSpotlightRotation,
  setMasterSpotlightDefaultRotation,
  SPOTLIGHT_ORIENTATION_STORAGE_KEY,
  SPOTLIGHT_ZOOM_MAX,
  SPOTLIGHT_ZOOM_MIN
} from '../src/modules/settings/spotlightOrientation';
import { TokenSpotlightModal } from '../src/ui/common/TokenSpotlightModal';
import { GridModal } from '../src/ui/master/components/GridModal';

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

  it('5. Orientación en vista ampliada: 180° por defecto en máster, cicla 0→90→180→270→0 con botón/R, ajuste en localStorage y TV/jugadores siempre a 0°', () => {
    // Mock mínimo de localStorage en Node
    const storageMap = new Map<string, string>();
    const prevStorage = (globalThis as any).localStorage;
    (globalThis as any).localStorage = {
      getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
      setItem: (k: string, v: string) => storageMap.set(k, String(v)),
      removeItem: (k: string) => storageMap.delete(k)
    };

    try {
      // 1. Por defecto 180° sin configuración previa
      expect(DEFAULT_MASTER_SPOTLIGHT_ROTATION).toBe(180);
      expect(getMasterSpotlightDefaultRotation()).toBe(180);

      // 2. Ciclo de los 4 giros (0 → 90 → 180 → 270 → 0) y ángulo acumulado suave
      expect(getNextSpotlightRotation(0)).toBe(90);
      expect(getNextSpotlightRotation(90)).toBe(180);
      expect(getNextSpotlightRotation(180)).toBe(270);
      expect(getNextSpotlightRotation(270)).toBe(0);
      expect(getEffectiveSpotlightRotation(true, 180)).toBe(180);
      expect(getEffectiveSpotlightRotation(true, 270)).toBe(270);
      expect(getEffectiveSpotlightRotation(true, 360)).toBe(0);
      expect(getEffectiveSpotlightRotation(true, 450)).toBe(90);

      // TV y jugadores siempre reciben 0° sea cual sea el giro del máster
      expect(getEffectiveSpotlightRotation(false, 180)).toBe(0);
      expect(getEffectiveSpotlightRotation(false, 90)).toBe(0);
      expect(getEffectiveSpotlightRotation(false, 270)).toBe(0);

      // 3. Renderizado real: máster abre a 180° con botón "Girar" y nombre dentro del bloque girado
      useGameStore.getState().addEntity(makeToken());
      useGameStore.getState().openTokenSpotlight('tok_dragon');
      useGameStore.getState().setSpotlightShowOnPlayers(true);

      const masterHtml = renderToStaticMarkup(
        React.createElement(TokenSpotlightModal, { isMaster: true })
      );
      expect(masterHtml).toContain('aria-label="Girar vista ampliada"');
      expect(masterHtml).toContain('Girar');
      expect(masterHtml).toContain('data-spotlight-rotation="180"');
      expect(masterHtml).toContain('rotate(180deg)');
      expect(masterHtml).toContain('transition-transform');
      // El nombre del token visible está dentro del mismo contenedor girado
      const rotatedContentIdx = masterHtml.indexOf('data-spotlight-content="true"');
      expect(rotatedContentIdx).toBeGreaterThan(-1);
      expect(masterHtml.slice(rotatedContentIdx)).toContain('Dragón Rojo');

      // TV (isMaster=false) y jugador remoto (isMaster=false, allowLocalDismiss=true): siempre 0° y sin botón Girar
      const tvHtml = renderToStaticMarkup(
        React.createElement(TokenSpotlightModal, { isMaster: false })
      );
      expect(tvHtml).toContain('data-spotlight-rotation="0"');
      expect(tvHtml).toContain('rotate(0deg)');
      expect(tvHtml).not.toContain('rotate(180deg)');
      expect(tvHtml).not.toContain('Girar vista ampliada');

      const remoteHtml = renderToStaticMarkup(
        React.createElement(TokenSpotlightModal, { isMaster: false, allowLocalDismiss: true })
      );
      expect(remoteHtml).toContain('data-spotlight-rotation="0"');
      expect(remoteHtml).toContain('rotate(0deg)');
      expect(remoteHtml).not.toContain('Girar vista ampliada');

      // El estado enviado a TV y jugadores remotos no lleva ningún giro
      const stateShown = useGameStore.getState().game;
      const tvState = filterStateForPlayers(stateShown);
      const remoteState = filterStateForRemote(stateShown);
      expect((tvState.spotlight as any)?.rotation).toBeUndefined();
      expect((remoteState.spotlight as any)?.rotation).toBeUndefined();

      // 4. Persistencia en localStorage desde Ajustes (0°, 90°, 180°, 270°)
      setMasterSpotlightDefaultRotation(90);
      expect(storageMap.get(SPOTLIGHT_ORIENTATION_STORAGE_KEY)).toBe('90');
      expect(getMasterSpotlightDefaultRotation()).toBe(90);

      const masterRotatedDefaultHtml = renderToStaticMarkup(
        React.createElement(TokenSpotlightModal, { isMaster: true })
      );
      expect(masterRotatedDefaultHtml).toContain('data-spotlight-rotation="90"');
      expect(masterRotatedDefaultHtml).toContain('rotate(90deg)');

      // TV sigue viendo 0° aunque el máster tenga 90° por defecto
      const tvStillZeroHtml = renderToStaticMarkup(
        React.createElement(TokenSpotlightModal, { isMaster: false })
      );
      expect(tvStillZeroHtml).toContain('data-spotlight-rotation="0"');
      expect(tvStillZeroHtml).toContain('rotate(0deg)');

      // Ajustes (GridModal) incluye la opción "Vista ampliada: orientación por defecto" con los 4 ángulos
      const gridHtml = renderToStaticMarkup(
        React.createElement(GridModal, { isOpen: true, onClose: () => {} })
      );
      expect(gridHtml).toContain('Vista ampliada: orientación por defecto');
      expect(gridHtml).toContain('0°');
      expect(gridHtml).toContain('90°');
      expect(gridHtml).toContain('180°');
      expect(gridHtml).toContain('270°');

      // Verificación del atajo de teclado R en el código de TokenSpotlightModal
      const modalSrc = fs.readFileSync(
        path.join(process.cwd(), 'src/ui/common/TokenSpotlightModal.tsx'),
        'utf8'
      );
      expect(modalSrc).toContain("e.key === 'r' || e.key === 'R'");
    } finally {
      (globalThis as any).localStorage = prevStorage;
    }
  });

  it('6. Zoom en vista ampliada: solo en el máster (100 %–400 %, rueda, +/-, arrastre y reinicio al abrir); TV y jugadores siempre a 100 %', () => {
    // 1. Límites de zoom y aislamiento de TV/jugadores
    expect(SPOTLIGHT_ZOOM_MIN).toBe(1);
    expect(SPOTLIGHT_ZOOM_MAX).toBe(4);
    expect(clampSpotlightZoom(0.25)).toBe(1);
    expect(clampSpotlightZoom(1.5)).toBe(1.5);
    expect(clampSpotlightZoom(6)).toBe(4);
    expect(getEffectiveSpotlightZoom(true, 2.5)).toBe(2.5);
    expect(getEffectiveSpotlightZoom(false, 2.5)).toBe(1);
    expect(getEffectiveSpotlightZoom(false, 4)).toBe(1);

    // 2. Renderizado real: máster muestra controles − / % / + / restablecer y abre a 100 %
    useGameStore.getState().addEntity(makeToken());
    useGameStore.getState().openTokenSpotlight('tok_dragon');
    useGameStore.getState().setSpotlightShowOnPlayers(true);

    const masterHtml = renderToStaticMarkup(
      React.createElement(TokenSpotlightModal, { isMaster: true })
    );
    expect(masterHtml).toContain('aria-label="Alejar vista ampliada"');
    expect(masterHtml).toContain('aria-label="Acercar vista ampliada"');
    expect(masterHtml).toContain('aria-label="Volver al tamaño normal"');
    expect(masterHtml).toContain('100 %');
    expect(masterHtml).toContain('data-spotlight-zoom="100"');
    expect(masterHtml).toContain('scale(1)');

    // 3. TV y jugador remoto: nunca reciben controles de zoom ni zoom distinto de 100 %
    const tvHtml = renderToStaticMarkup(
      React.createElement(TokenSpotlightModal, { isMaster: false })
    );
    expect(tvHtml).toContain('data-spotlight-zoom="100"');
    expect(tvHtml).toContain('scale(1)');
    expect(tvHtml).not.toContain('Alejar vista ampliada');
    expect(tvHtml).not.toContain('Acercar vista ampliada');
    expect(tvHtml).not.toContain('Volver al tamaño normal');

    const remoteHtml = renderToStaticMarkup(
      React.createElement(TokenSpotlightModal, { isMaster: false, allowLocalDismiss: true })
    );
    expect(remoteHtml).toContain('data-spotlight-zoom="100"');
    expect(remoteHtml).toContain('scale(1)');
    expect(remoteHtml).not.toContain('Alejar vista ampliada');
    expect(remoteHtml).not.toContain('Acercar vista ampliada');

    // 4. El estado filtrado para TV y remotos no incluye zoom ni pan
    const stateShown = useGameStore.getState().game;
    const tvState = filterStateForPlayers(stateShown);
    const remoteState = filterStateForRemote(stateShown);
    expect((tvState.spotlight as any)?.zoom).toBeUndefined();
    expect((tvState.spotlight as any)?.pan).toBeUndefined();
    expect((remoteState.spotlight as any)?.zoom).toBeUndefined();
    expect((remoteState.spotlight as any)?.pan).toBeUndefined();

    // 5. Atajos +/−/0, rueda del ratón, arrastre con zoom > 100 % y reinicio en cada apertura
    const modalSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/ui/common/TokenSpotlightModal.tsx'),
      'utf8'
    );
    expect(modalSrc).toContain("e.key === '+' || e.key === '=' || e.code === 'NumpadAdd'");
    expect(modalSrc).toContain("e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract'");
    expect(modalSrc).toContain('onWheel={handleWheelZoom}');
    expect(modalSrc).toContain('onPointerDown={handleContentPointerDown}');
    expect(modalSrc).toContain('setMasterZoom(SPOTLIGHT_ZOOM_MIN)');
    expect(modalSrc).toContain('setMasterPan({ x: 0, y: 0 })');
  });
});
