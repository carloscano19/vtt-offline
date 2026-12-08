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
  clampSpotlightPan,
  clampSpotlightZoom,
  DEFAULT_MASTER_SPOTLIGHT_ROTATION,
  getEffectiveSpotlightRotation,
  getEffectiveSpotlightZoom,
  getMasterSpotlightDefaultRotation,
  getNextSpotlightRotation,
  getRelativeSpotlightRotation,
  screenDragToSpotlightPanDelta,
  setMasterSpotlightDefaultRotation,
  SPOTLIGHT_ORIENTATION_STORAGE_KEY,
  SPOTLIGHT_SYNC_THROTTLE_MS,
  SPOTLIGHT_ZOOM_MAX,
  SPOTLIGHT_ZOOM_MIN
} from '../src/modules/settings/spotlightOrientation';
import { normalizeGameState } from '../src/modules/persistence/normalizer';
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
    useGameStore.getState().setSpotlightShowOnPlayers(true, {
      zoom: 2.5,
      panX: 0.2,
      panY: -0.15,
      relativeRotation: 90
    });

    const gameWithSpotlight = {
      ...useGameStore.getState().game,
      cloudSavedId: 'cloud_game_1',
      cloudSavedName: 'Campaña Test',
      cloudSavedOwner: 'Carlos'
    };
    expect(gameWithSpotlight.spotlight?.entityId).toBe('tok_dragon');
    expect(gameWithSpotlight.spotlight?.zoom).toBe(2.5);
    expect(gameWithSpotlight.spotlight?.relativeRotation).toBe(90);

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

  it('5. Giro relativo en vista ampliada: TV sale a 0° con máster a 180° por defecto, y un giro de +90° en máster da 90° en TV y remotos', () => {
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

      // 2. Ciclo de los 4 giros (0 → 90 → 180 → 270 → 0) y cálculo de giro relativo
      expect(getNextSpotlightRotation(0)).toBe(90);
      expect(getNextSpotlightRotation(90)).toBe(180);
      expect(getNextSpotlightRotation(180)).toBe(270);
      expect(getNextSpotlightRotation(270)).toBe(0);

      // Con orientación por defecto 180°: abrir (180°) -> TV 0°; +90° (270°) -> TV 90°; +180° (0°) -> TV 180°; +270° (90°) -> TV 270°
      expect(getRelativeSpotlightRotation(180, 180)).toBe(0);
      expect(getRelativeSpotlightRotation(270, 180)).toBe(90);
      expect(getRelativeSpotlightRotation(360, 180)).toBe(180);
      expect(getRelativeSpotlightRotation(450, 180)).toBe(270);

      // Con orientación por defecto 90°: abrir (90°) -> TV 0°; +90° (180°) -> TV 90°
      expect(getRelativeSpotlightRotation(90, 90)).toBe(0);
      expect(getRelativeSpotlightRotation(180, 90)).toBe(90);

      expect(getEffectiveSpotlightRotation(true, 180)).toBe(180);
      expect(getEffectiveSpotlightRotation(true, 270)).toBe(270);
      expect(getEffectiveSpotlightRotation(false, 180, 0)).toBe(0);
      expect(getEffectiveSpotlightRotation(false, 270, 90)).toBe(90);

      // 3. Al abrir con el máster a 180° por defecto y proyectar, TV y remotos salen a 0°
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
      const rotatedContentIdx = masterHtml.indexOf('data-spotlight-content="true"');
      expect(rotatedContentIdx).toBeGreaterThan(-1);
      expect(masterHtml.slice(rotatedContentIdx)).toContain('Dragón Rojo');

      const tvInitialHtml = renderToStaticMarkup(
        React.createElement(TokenSpotlightModal, { isMaster: false })
      );
      expect(tvInitialHtml).toContain('data-spotlight-rotation="0"');
      expect(tvInitialHtml).toContain('rotate(0deg)');
      expect(tvInitialHtml).not.toContain('Girar vista ampliada');

      // 4. Al girar +90° en el máster (180° -> 270°, giro relativo 90°), TV y remotos reciben y renderizan 90°
      const relativeAfterPlus90 = getRelativeSpotlightRotation(270, 180);
      expect(relativeAfterPlus90).toBe(90);
      useGameStore.getState().setSpotlightTransform({ relativeRotation: relativeAfterPlus90 });

      const tvState = filterStateForPlayers(useGameStore.getState().game);
      const remoteState = filterStateForRemote(useGameStore.getState().game);
      expect(tvState.spotlight?.relativeRotation).toBe(90);
      expect(remoteState.spotlight?.relativeRotation).toBe(90);

      // TV y jugador remoto tras recibir y normalizar el estado
      useGameStore.getState().setGame(normalizeGameState(tvState));
      const tvRotatedHtml = renderToStaticMarkup(
        React.createElement(TokenSpotlightModal, { isMaster: false })
      );
      expect(tvRotatedHtml).toContain('data-spotlight-rotation="90"');
      expect(tvRotatedHtml).toContain('rotate(90deg)');

      useGameStore.getState().setGame(normalizeGameState(remoteState));
      const remoteRotatedHtml = renderToStaticMarkup(
        React.createElement(TokenSpotlightModal, { isMaster: false, allowLocalDismiss: true })
      );
      expect(remoteRotatedHtml).toContain('data-spotlight-rotation="90"');
      expect(remoteRotatedHtml).toContain('rotate(90deg)');
      expect(remoteRotatedHtml).not.toContain('Girar vista ampliada');

      // 5. Persistencia en localStorage desde Ajustes (0°, 90°, 180°, 270°)
      setMasterSpotlightDefaultRotation(90);
      expect(storageMap.get(SPOTLIGHT_ORIENTATION_STORAGE_KEY)).toBe('90');
      expect(getMasterSpotlightDefaultRotation()).toBe(90);

      const gridHtml = renderToStaticMarkup(
        React.createElement(GridModal, { isOpen: true, onClose: () => {} })
      );
      expect(gridHtml).toContain('Vista ampliada: orientación por defecto');
      expect(gridHtml).toContain('0°');
      expect(gridHtml).toContain('90°');
      expect(gridHtml).toContain('180°');
      expect(gridHtml).toContain('270°');

      // Atajo de teclado R
      const modalSrc = fs.readFileSync(
        path.join(process.cwd(), 'src/ui/common/TokenSpotlightModal.tsx'),
        'utf8'
      );
      expect(modalSrc).toContain("e.key === 'r' || e.key === 'R'");
    } finally {
      (globalThis as any).localStorage = prevStorage;
    }
  });

  it('6. Zoom y desplazamiento relativo: llegan a TV y remotos al proyectar (con throttle 100 ms), y nada se envía si no se proyecta', () => {
    // 1. Límites de zoom/paneo y conversión proporcional compensando rotación
    expect(SPOTLIGHT_ZOOM_MIN).toBe(1);
    expect(SPOTLIGHT_ZOOM_MAX).toBe(4);
    expect(SPOTLIGHT_SYNC_THROTTLE_MS).toBe(100);
    expect(clampSpotlightZoom(0.25)).toBe(1);
    expect(clampSpotlightZoom(2.5)).toBe(2.5);
    expect(clampSpotlightZoom(6)).toBe(4);
    expect(clampSpotlightPan(5)).toBe(1.5);
    expect(clampSpotlightPan(-5)).toBe(-1.5);
    expect(getEffectiveSpotlightZoom(true, 2.5)).toBe(2.5);
    expect(getEffectiveSpotlightZoom(false, 1, 2.5)).toBe(2.5);
    expect(getEffectiveSpotlightZoom(false, 2.5, undefined)).toBe(1);

    // Con el máster a 180° y zoom 2x, arrastrar +40 px a la derecha en un cuadro de 400 px
    // da -0.05 (-5 %) en el espacio de la imagen, manteniendo el mismo punto centrado en la TV (0°)
    const dragAt180 = screenDragToSpotlightPanDelta(40, 0, 400, 400, 2, 180);
    expect(dragAt180.dPanX).toBeCloseTo(-0.05, 5);
    expect(dragAt180.dPanY).toBeCloseTo(0, 5);

    // 2. Si "Mostrar en TV / Jugadores" está desactivado, NO se envía nada (ni zoom ni pan ni giro)
    useGameStore.getState().addEntity(makeToken());
    useGameStore.getState().openTokenSpotlight('tok_dragon');
    useGameStore.setState({ past: [], future: [] });
    const beforeUpdatedAt = useGameStore.getState().game.updatedAt;

    useGameStore.getState().setSpotlightTransform({
      zoom: 2.5,
      panX: 0.25,
      panY: -0.1,
      relativeRotation: 90
    });

    // Efímero: no ensucia historial ni updatedAt
    expect(useGameStore.getState().canUndo()).toBe(false);
    expect(useGameStore.getState().game.updatedAt).toBe(beforeUpdatedAt);

    const hiddenMasterState = useGameStore.getState().game;
    expect(filterStateForPlayers(hiddenMasterState).spotlight).toBeNull();
    expect(filterStateForRemote(hiddenMasterState).spotlight).toBeNull();

    // TV y remoto no renderizan nada mientras no se proyecte
    expect(
      renderToStaticMarkup(React.createElement(TokenSpotlightModal, { isMaster: false }))
    ).toBe('');
    expect(
      renderToStaticMarkup(
        React.createElement(TokenSpotlightModal, { isMaster: false, allowLocalDismiss: true })
      )
    ).toBe('');

    // 3. Al activar "Mostrar en TV / Jugadores", TV y remotos reciben el mismo zoom, paneo relativo y giro relativo
    useGameStore.getState().setSpotlightShowOnPlayers(true, {
      zoom: 2.5,
      panX: 0.25,
      panY: -0.1,
      relativeRotation: 90
    });

    const masterState = useGameStore.getState().game;
    const tvState = filterStateForPlayers(masterState);
    const remoteState = filterStateForRemote(masterState);

    for (const filtered of [tvState, remoteState]) {
      expect(filtered.spotlight?.showOnPlayers).toBe(true);
      expect(filtered.spotlight?.zoom).toBe(2.5);
      expect(filtered.spotlight?.panX).toBe(0.25);
      expect(filtered.spotlight?.panY).toBe(-0.1);
      expect(filtered.spotlight?.relativeRotation).toBe(90);
    }

    // Máster muestra los controles − / % / + / volver al tamaño normal
    const masterHtml = renderToStaticMarkup(
      React.createElement(TokenSpotlightModal, { isMaster: true })
    );
    expect(masterHtml).toContain('aria-label="Alejar vista ampliada"');
    expect(masterHtml).toContain('aria-label="Acercar vista ampliada"');
    expect(masterHtml).toContain('aria-label="Volver al tamaño normal"');

    // TV aplica zoom 250 %, giro relativo 90° y desplazamiento relativo 25 %, -10 % sin mostrar botones del máster
    useGameStore.getState().setGame(normalizeGameState(tvState));
    const tvHtml = renderToStaticMarkup(
      React.createElement(TokenSpotlightModal, { isMaster: false })
    );
    expect(tvHtml).toContain('data-spotlight-zoom="250"');
    expect(tvHtml).toContain('data-spotlight-rotation="90"');
    expect(tvHtml).toContain('data-spotlight-pan-x="0.25"');
    expect(tvHtml).toContain('data-spotlight-pan-y="-0.1"');
    expect(tvHtml).toContain('scale(2.5) rotate(90deg) translate3d(25%, -10%, 0)');
    expect(tvHtml).not.toContain('Alejar vista ampliada');
    expect(tvHtml).not.toContain('Acercar vista ampliada');
    expect(tvHtml).not.toContain('Volver al tamaño normal');

    // Jugador remoto aplica exactamente lo mismo
    useGameStore.getState().setGame(normalizeGameState(remoteState));
    const remoteHtml = renderToStaticMarkup(
      React.createElement(TokenSpotlightModal, { isMaster: false, allowLocalDismiss: true })
    );
    expect(remoteHtml).toContain('data-spotlight-zoom="250"');
    expect(remoteHtml).toContain('data-spotlight-rotation="90"');
    expect(remoteHtml).toContain('scale(2.5) rotate(90deg) translate3d(25%, -10%, 0)');
    expect(remoteHtml).not.toContain('Alejar vista ampliada');

    // 4. Atajos +/−/0, rueda, arrastre, throttle de 100 ms y reinicio al abrir
    const modalSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/ui/common/TokenSpotlightModal.tsx'),
      'utf8'
    );
    expect(modalSrc).toContain("e.key === '+' || e.key === '=' || e.code === 'NumpadAdd'");
    expect(modalSrc).toContain("e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract'");
    expect(modalSrc).toContain('onWheel={handleWheelZoom}');
    expect(modalSrc).toContain('onPointerDown={handleContentPointerDown}');
    expect(modalSrc).toContain('SPOTLIGHT_SYNC_THROTTLE_MS');
    expect(modalSrc).toContain('setMasterZoom(SPOTLIGHT_ZOOM_MIN)');
    expect(modalSrc).toContain('setMasterPan({ x: 0, y: 0 })');
  });
});
