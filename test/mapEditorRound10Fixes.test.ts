import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { db, getAsset } from '../src/db/dexie';
import { parseUVTT } from '../src/modules/import/uvttParser';
import { importEditorDd2vttToLibrary } from '../src/modules/import/mapEditorToLibraryBridge';
import {
  buildCloudAssetUsageList,
  computeFreedBytesForIds,
  computeSelectedFreedBytes
} from '../src/modules/sync/cloudStorageCleanup';
import {
  CHUNK_RELOAD_SESSION_KEY,
  installVitePreloadErrorHandler,
  isDynamicImportChunkError,
  NEW_VERSION_RELOAD_MESSAGE,
  triggerSingleChunkReload
} from '../src/modules/runtime/chunkReloadGuard';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';

// Mock controlable de Supabase en memoria para verificar `deleteAssetComplete` y `upsert`
interface MockLibraryRow {
  id: string;
  storage_path: string;
  type?: string;
  tags?: string[];
  width?: number | null;
  height?: number | null;
  size?: number;
  [key: string]: unknown;
}

const mockState = vi.hoisted(() => ({
  rows: [] as MockLibraryRow[],
  removedStoragePaths: [] as string[],
  uploadedStoragePaths: [] as string[],
  upsertedPayloads: [] as Record<string, unknown>[]
}));

vi.mock('../src/modules/supabase/supabaseClient', () => {
  const from = (table: string) => {
    if (table !== 'library_assets') {
      return {
        select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }),
        delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
        upsert: () => Promise.resolve({ error: null })
      };
    }

    return {
      select: (_cols: string) => ({
        eq: (col: string, val: string) => ({
          maybeSingle: async () => {
            const found = mockState.rows.find((r) => r[col] === val) || null;
            return { data: found, error: null };
          },
          contains: (_tagCol: string, tagArr: string[]) => ({
            limit: async () => {
              const found = mockState.rows.filter(
                (r) =>
                  r[col] === val &&
                  Array.isArray(r.tags) &&
                  tagArr.every((t) => r.tags!.includes(t))
              );
              return { data: found.slice(0, 1), error: null };
            }
          })
        }),
        in: async (col: string, vals: string[]) => {
          const matched = mockState.rows.filter((r) => vals.includes(String(r[col])));
          return { data: matched, error: null };
        }
      }),
      delete: () => ({
        eq: async (col: string, val: string) => {
          mockState.rows = mockState.rows.filter((r) => r[col] !== val);
          return { error: null };
        }
      }),
      upsert: async (payload: Record<string, unknown>) => {
        mockState.upsertedPayloads.push(payload);
        const idx = mockState.rows.findIndex((r) => r.id === payload.id);
        if (idx >= 0) {
          mockState.rows[idx] = { ...mockState.rows[idx], ...payload } as MockLibraryRow;
        } else {
          mockState.rows.push(payload as MockLibraryRow);
        }
        return { error: null };
      }
    };
  };

  const storage = {
    from: (_bucket: string) => ({
      remove: async (paths: string[]) => {
        mockState.removedStoragePaths.push(...paths);
        return { data: paths, error: null };
      },
      upload: async (path: string) => {
        mockState.uploadedStoragePaths.push(path);
        return { data: { path }, error: null };
      }
    })
  };

  return {
    supabase: {
      from,
      storage,
      auth: {
        getSession: async () => ({ data: { session: null } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } })
      }
    },
    isSupabaseConfigured: () => true
  };
});

import { authManager } from '../src/modules/auth/authManager';
import { cloudSync } from '../src/modules/sync/cloudSync';

describe('Ronda 10 (correcciones) — storage_path compartido, width/height enteros y recarga de chunks', () => {
  beforeEach(async () => {
    await db.assets.clear();
    await db.editorMaps.clear();
    mockState.rows = [];
    mockState.removedStoragePaths = [];
    mockState.uploadedStoragePaths = [];
    mockState.upsertedPayloads = [];
    vi.spyOn(authManager, 'isAuthenticated').mockReturnValue(true);
    vi.spyOn(authManager, 'getUser').mockReturnValue({ id: 'user_test_1' } as any);
  });

  afterEach(async () => {
    await db.assets.clear();
    await db.editorMaps.clear();
    vi.restoreAllMocks();
  });

  it('1. Dos assets con el mismo storage_path: borrar uno conserva el archivo en Storage; borrar el segundo lo elimina', async () => {
    const sharedPath = 'shared/map/mapa_compartido.png';
    mockState.rows = [
      { id: 'asset_map_a', storage_path: sharedPath, type: 'map' },
      { id: 'asset_map_b', storage_path: sharedPath, type: 'map' }
    ];

    // Borrar el primero -> sigue existiendo asset_map_b con ese storage_path -> NO se borra de Storage
    await cloudSync.deleteAssetComplete('asset_map_a');
    expect(mockState.rows.map((r) => r.id)).toEqual(['asset_map_b']);
    expect(mockState.removedStoragePaths).toEqual([]);

    // Borrar el segundo -> ya no queda ninguna fila -> AHORA sí se elimina de Storage
    await cloudSync.deleteAssetComplete('asset_map_b');
    expect(mockState.rows).toEqual([]);
    expect(mockState.removedStoragePaths).toEqual([sharedPath]);
  });

  it('1b. Cálculo de "Se liberarían" no cuenta doble un archivo compartido ni lo suma si otra fila viva lo usa', () => {
    const sharedPath = 'shared/map/castillo.png';
    const tenMb = 10 * 1024 * 1024;
    const entries = buildCloudAssetUsageList(
      [
        {
          id: 'map_1',
          name: 'Castillo v1',
          type: 'map',
          mime_type: 'image/png',
          size: tenMb,
          storage_path: sharedPath
        },
        {
          id: 'map_2',
          name: 'Castillo v2',
          type: 'map',
          mime_type: 'image/png',
          size: tenMb,
          storage_path: sharedPath
        },
        {
          id: 'img_unique',
          name: 'Orco',
          type: 'image',
          mime_type: 'image/png',
          size: 2 * 1024 * 1024,
          storage_path: 'shared/image/orco.png'
        }
      ],
      []
    );

    // Seleccionar solo una de las dos filas compartidas -> el archivo en Storage no se libera todavía (0 bytes)
    expect(computeSelectedFreedBytes(entries, new Set(['map_1']))).toBe(0);

    // Seleccionar las dos filas compartidas -> se cuenta UNA sola vez (10 MB, no 20 MB)
    expect(computeSelectedFreedBytes(entries, new Set(['map_1', 'map_2']))).toBe(tenMb);

    // Con un archivo único adicional -> 10 MB + 2 MB = 12 MB
    expect(computeFreedBytesForIds(entries, new Set(['map_1', 'map_2', 'img_unique']))).toBe(
      tenMb + 2 * 1024 * 1024
    );
  });

  it('2. Mapa con 88,45 px/casilla: parseUVTT, importEditorDd2vttToLibrary y cloudSync guardan y suben width/height enteros', async () => {
    const dd2vttJson = JSON.stringify({
      format: 0.3,
      resolution: {
        map_origin: { x: 0, y: 0 },
        map_size: { x: 18, y: 12 },
        pixels_per_grid: 88.45
      },
      line_of_sight: [],
      portals: [],
      lights: [],
      image: TINY_PNG_BASE64
    });

    // 18 * 88.45 = 1592.1 -> 1592; 12 * 88.45 = 1061.4 -> 1061
    const parsed = parseUVTT(dd2vttJson);
    expect(parsed.widthPx).toBe(1592);
    expect(parsed.heightPx).toBe(1061);
    expect(Number.isInteger(parsed.widthPx)).toBe(true);
    expect(Number.isInteger(parsed.heightPx)).toBe(true);

    const enqueueSpy = vi.spyOn(cloudSync, 'enqueueUpload').mockImplementation(() => {});
    const res = await importEditorDd2vttToLibrary({
      editorMapId: 'ed_decimal_ppg',
      mapName: 'Mapa 88.45',
      dd2vttJson,
      mode: 'check'
    });
    expect(res.status).toBe('ok');
    if (res.status !== 'ok') throw new Error('Expected ok');
    enqueueSpy.mockRestore();

    const saved = await getAsset(res.assetId);
    expect(saved?.width).toBe(1592);
    expect(saved?.height).toBe(1061);

    // Incluso si en Dexie hubiese un asset antiguo con width/height decimales, cloudSync redondea a integer antes del upsert
    await db.assets.update(res.assetId, { width: 1592.14, height: 1061.4 });
    const prevNavigator = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      value: { ...(prevNavigator || {}), onLine: true },
      configurable: true
    });
    try {
      cloudSync.enqueueUpload(res.assetId);
      await cloudSync.processQueue();
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        value: prevNavigator,
        configurable: true
      });
    }

    expect(mockState.upsertedPayloads.length).toBeGreaterThanOrEqual(1);
    const lastPayload = mockState.upsertedPayloads[mockState.upsertedPayloads.length - 1];
    expect(lastPayload.width).toBe(1592);
    expect(lastPayload.height).toBe(1061);
    expect(Number.isInteger(lastPayload.width)).toBe(true);
    expect(Number.isInteger(lastPayload.height)).toBe(true);
    expect(Number.isInteger(lastPayload.size)).toBe(true);
  });

  it('3. vite:preloadError y errores de chunk dinámico recargan UNA sola vez con aviso y sin bucle', () => {
    expect(
      isDynamicImportChunkError(
        new TypeError(
          'Failed to fetch dynamically imported module: https://app.example/assets/MapEditorApp-a1b2c3.js'
        )
      )
    ).toBe(true);
    expect(isDynamicImportChunkError(new Error('Normal runtime error'))).toBe(false);

    const storeMap = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => storeMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storeMap.set(k, v);
      }
    };
    const reloadSpy = vi.fn();
    const notifySpy = vi.fn();

    const target = new EventTarget();
    const cleanup = installVitePreloadErrorHandler(target, {
      storage: fakeStorage,
      reload: reloadSpy,
      notify: notifySpy
    });

    // Primer evento: recarga 1 vez, marca sessionStorage, muestra aviso y llama preventDefault()
    const evt1 = new Event('vite:preloadError', { cancelable: true });
    target.dispatchEvent(evt1);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(notifySpy).toHaveBeenCalledWith(NEW_VERSION_RELOAD_MESSAGE);
    expect(storeMap.has(CHUNK_RELOAD_SESSION_KEY)).toBe(true);
    expect(evt1.defaultPrevented).toBe(true);

    // Segundo evento en la misma sesión: NO vuelve a recargar (evita bucle)
    const evt2 = new Event('vite:preloadError', { cancelable: true });
    target.dispatchEvent(evt2);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(evt2.defaultPrevented).toBe(false);

    // Llamada directa desde ErrorBoundary tampoco entra en bucle
    expect(
      triggerSingleChunkReload({ storage: fakeStorage, reload: reloadSpy, notify: notifySpy })
    ).toBe(false);

    cleanup();
  });
});
