import 'fake-indexeddb/auto';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db, getAllAssets, saveAsset, saveAssetWithDedupInfo } from '../src/db/dexie';
import { cloudSync } from '../src/modules/sync/cloudSync';
import { authManager } from '../src/modules/auth/authManager';
import {
  computeBlobSha256,
  computeMapDataDedupHash,
  makeContentHashTag,
  makeMapGeometryTag
} from '../src/modules/storage/assetContentHash';
import { useGameStore } from '../src/stores/useGameStore';
import { useUIStore } from '../src/stores/useUIStore';
import {
  countLibraryAssetsByType,
  filterLibraryAssets,
  LibraryTab
} from '../src/ui/master/components/LibraryTab';
import type { AssetItem, GameState } from '../src/types/game';
import type { MapData } from '../src/types/entity';

// Almacenamiento simulado en memoria de Supabase (`vtt.library_assets` y bucket `vtt-assets`)
const cloudRows = new Map<string, any>();
const storageBlobs = new Map<string, Blob>();
let storageUploadCalls = 0;
let storageDownloadCalls = 0;

vi.mock('../src/modules/supabase/supabaseClient', () => {
  return {
    isSupabaseConfigured: () => true,
    supabase: {
      auth: {
        getSession: () => Promise.resolve({ data: { session: null }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } })
      },
      from: (table: string) => {
        if (table === 'library_assets') {
          return {
            select: (_fields?: string) => ({
              eq: (col: string, val: any) => ({
                contains: (tagCol: string, tagVals: string[]) => ({
                  limit: (_n: number) => {
                    const matched = Array.from(cloudRows.values()).filter((row) => {
                      if (row[col] !== val) return false;
                      const tags: string[] = Array.isArray(row[tagCol]) ? row[tagCol] : [];
                      return tagVals.every((t) => tags.includes(t));
                    });
                    return Promise.resolve({ data: matched, error: null });
                  }
                })
              }),
              in: (_col: string, ids: string[]) => {
                const found = ids.map((id) => cloudRows.get(id)).filter(Boolean);
                return Promise.resolve({ data: found, error: null });
              }
            }),
            upsert: (payload: any) => {
              cloudRows.set(payload.id, { ...payload });
              return Promise.resolve({ data: payload, error: null });
            },
            update: (patch: any) => ({
              eq: (_col: string, id: string) => {
                const prev = cloudRows.get(id);
                if (prev) cloudRows.set(id, { ...prev, ...patch });
                return Promise.resolve({ error: null });
              }
            })
          };
        }
        return {
          select: () => ({ in: () => Promise.resolve({ data: [], error: null }) })
        };
      },
      storage: {
        from: (bucket: string) => {
          if (bucket === 'vtt-assets') {
            return {
              upload: (path: string, blob: Blob) => {
                storageUploadCalls++;
                storageBlobs.set(path, blob);
                return Promise.resolve({ data: { path }, error: null });
              },
              download: (path: string) => {
                storageDownloadCalls++;
                const blob = storageBlobs.get(path);
                if (!blob) {
                  return Promise.resolve({ data: null, error: new Error('Not found') });
                }
                return Promise.resolve({ data: blob, error: null });
              }
            };
          }
          return {
            upload: () => Promise.resolve({ data: null, error: null }),
            download: () => Promise.resolve({ data: null, error: null })
          };
        }
      }
    }
  };
});

function makeMapData(wallEndX: number, roofName?: string): MapData {
  return {
    pixelsPerGrid: 100,
    gridWidth: 20,
    gridHeight: 15,
    walls: [
      {
        p1: { x: 0, y: 0 },
        p2: { x: wallEndX, y: 0 },
        closed: false,
        kind: 'wall'
      }
    ],
    portals: [],
    lights: [],
    ...(roofName
      ? {
          roofs: [
            {
              id: `roof_${roofName}`,
              name: roofName,
              contour: [
                { x: 100, y: 100 },
                { x: 300, y: 100 },
                { x: 300, y: 300 },
                { x: 100, y: 300 }
              ]
            }
          ]
        }
      : {})
  };
}

describe('Filtro por tipo en Biblioteca y deduplicación local/nube', () => {
  beforeEach(async () => {
    await db.assets.clear();
    cloudRows.clear();
    storageBlobs.clear();
    storageUploadCalls = 0;
    storageDownloadCalls = 0;
    useUIStore.setState({ toasts: [] });

    Object.defineProperty(globalThis.navigator, 'onLine', {
      value: true,
      configurable: true,
      writable: true
    });
    vi.spyOn(authManager, 'isAuthenticated').mockReturnValue(true);
    vi.spyOn(authManager, 'getUser').mockReturnValue({ id: 'master_1', email: 'm@vtt.test' } as any);
  });

  it('(a) filtro por tipo con contadores, combinación con buscador y comportamiento anti-spoiler', () => {
    const sampleAssets: AssetItem[] = [
      {
        id: 'm1',
        name: 'av47_map_entradakulkatar',
        type: 'map',
        mimeType: 'image/webp',
        blob: new Blob(['map1'], { type: 'image/webp' }),
        createdAt: 1000
      },
      {
        id: 'm2',
        name: 'Taberna del Dragón',
        type: 'map',
        mimeType: 'image/png',
        blob: new Blob(['map2'], { type: 'image/png' }),
        createdAt: 1001
      },
      {
        id: 'i1',
        name: 'Guerrero Kulkatar',
        type: 'image',
        mimeType: 'image/png',
        blob: new Blob(['img1'], { type: 'image/png' }),
        createdAt: 1002
      },
      {
        id: 'v1',
        name: 'Cascada animada',
        type: 'video',
        mimeType: 'video/webm',
        blob: new Blob(['vid1'], { type: 'video/webm' }),
        createdAt: 1003
      },
      {
        id: 'a1',
        name: 'Rugido de dragón',
        type: 'audio',
        mimeType: 'audio/mpeg',
        blob: new Blob(['aud1'], { type: 'audio/mpeg' }),
        createdAt: 1004
      }
    ];

    const counts = countLibraryAssetsByType(sampleAssets);
    expect(counts).toEqual({
      all: 5,
      map: 2,
      image: 1,
      video: 1,
      audio: 1
    });

    // Filtro por tipo solo
    expect(filterLibraryAssets(sampleAssets, 'map', '').map((a) => a.id)).toEqual(['m1', 'm2']);
    expect(filterLibraryAssets(sampleAssets, 'image', '').map((a) => a.id)).toEqual(['i1']);
    expect(filterLibraryAssets(sampleAssets, 'video', '').map((a) => a.id)).toEqual(['v1']);
    expect(filterLibraryAssets(sampleAssets, 'audio', '').map((a) => a.id)).toEqual(['a1']);

    // Combinación filtro por tipo + buscador por nombre
    expect(filterLibraryAssets(sampleAssets, 'map', 'kulkatar').map((a) => a.id)).toEqual(['m1']);
    expect(filterLibraryAssets(sampleAssets, 'image', 'kulkatar').map((a) => a.id)).toEqual(['i1']);
    expect(filterLibraryAssets(sampleAssets, 'audio', 'kulkatar')).toEqual([]);

    // Anti-spoiler: en «Todo» sin búsqueda y plegada -> oculta los nombres de assets
    const collapsedHtml = renderToStaticMarkup(
      React.createElement(LibraryTab, {
        initialAssets: sampleAssets,
        initialOtherSavedGames: [],
        initialExpanded: false,
        initialSearchQuery: '',
        initialTypeFilter: 'all'
      })
    );
    expect(collapsedHtml).toContain('Mostrar biblioteca');
    expect(collapsedHtml).toContain('Todo');
    expect(collapsedHtml).toContain('Mapas');
    expect(collapsedHtml).toContain('Imágenes/tokens');
    expect(collapsedHtml).toContain('Vídeos');
    expect(collapsedHtml).toContain('Audio');
    expect(collapsedHtml).not.toContain('av47_map_entradakulkatar');

    // Con filtro de tipo Mapas sin búsqueda: respeta anti-spoilers de mapas hasta pulsar "Mostrar mapas"
    const mapsHiddenHtml = renderToStaticMarkup(
      React.createElement(LibraryTab, {
        initialAssets: sampleAssets,
        initialOtherSavedGames: [],
        initialExpanded: false,
        initialSearchQuery: '',
        initialTypeFilter: 'map'
      })
    );
    expect(mapsHiddenHtml).toContain('Mapas ocultos para evitar spoilers (2)');
    expect(mapsHiddenHtml).not.toContain('av47_map_entradakulkatar');

    // Con filtro Mapas y mapas revelados en la sesión -> muestra solo los mapas
    const mapsOnlyHtml = renderToStaticMarkup(
      React.createElement(LibraryTab, {
        initialAssets: sampleAssets,
        initialOtherSavedGames: [],
        initialExpanded: false,
        initialSearchQuery: '',
        initialTypeFilter: 'map',
        initialMapsRevealed: true
      })
    );
    expect(mapsOnlyHtml).toContain('av47_map_entradakulkatar');
    expect(mapsOnlyHtml).toContain('Taberna del Dragón');
    expect(mapsOnlyHtml).not.toContain('Guerrero Kulkatar');
    expect(mapsOnlyHtml).not.toContain('Rugido de dragón');
  });

  it('(b) importar el mismo mapa 3 veces deja 1 solo asset local y 1 sola fila en la nube', async () => {
    const mapBlob = new Blob(['BINARY_MAP_ENTRADAKULKATAR_11MB_SIMULATED'], { type: 'image/webp' });
    const mapData = makeMapData(500, 'Casa Norte');

    // 1.ª importación
    const asset1: AssetItem = {
      id: 'map_import_1',
      name: 'av47_map_entradakulkatar',
      type: 'map',
      mimeType: 'image/webp',
      blob: mapBlob,
      createdAt: 1000,
      width: 2000,
      height: 1500,
      mapData
    };
    const r1 = await saveAssetWithDedupInfo(asset1);
    expect(r1.deduplicated).toBe(false);
    cloudSync.enqueueUpload(r1.id);
    await cloudSync.processQueue();

    expect(cloudRows.size).toBe(1);
    expect(storageUploadCalls).toBe(1);

    // 2.ª importación en el mismo dispositivo (deduplicación local)
    const asset2: AssetItem = {
      id: 'map_import_2',
      name: 'av47_map_entradakulkatar',
      type: 'map',
      mimeType: 'image/webp',
      blob: new Blob(['BINARY_MAP_ENTRADAKULKATAR_11MB_SIMULATED'], { type: 'image/webp' }),
      createdAt: 2000,
      width: 2000,
      height: 1500,
      mapData
    };
    const r2 = await saveAssetWithDedupInfo(asset2);
    expect(r2.deduplicated).toBe(true);
    expect(r2.id).toBe('map_import_1');

    // 3.ª importación simulando otro dispositivo (Dexie vacío, pero la nube ya tiene map_import_1)
    await db.assets.clear();
    const asset3: AssetItem = {
      id: 'map_import_3_other_device',
      name: 'av47_map_entradakulkatar',
      type: 'map',
      mimeType: 'image/webp',
      blob: new Blob(['BINARY_MAP_ENTRADAKULKATAR_11MB_SIMULATED'], { type: 'image/webp' }),
      createdAt: 3000,
      width: 2000,
      height: 1500,
      mapData
    };
    const r3 = await saveAssetWithDedupInfo(asset3);
    expect(r3.deduplicated).toBe(false);
    cloudSync.enqueueUpload(r3.id);
    await cloudSync.processQueue();

    // Resultado: 1 sola fila en la nube, 1 solo asset local (reasignado a map_import_1) y sin volver a subir el blob
    expect(cloudRows.size).toBe(1);
    expect(cloudRows.has('map_import_1')).toBe(true);
    expect(cloudRows.has('map_import_3_other_device')).toBe(false);
    expect(storageUploadCalls).toBe(1);

    const localAfter = await getAllAssets();
    expect(localAfter).toHaveLength(1);
    expect(localAfter[0].id).toBe('map_import_1');
  });

  it('(c) la restauración nube→local no crea un segundo asset si ya existe uno equivalente en local', async () => {
    const mapBlob = new Blob(['SAME_MAP_BLOB_RESTORE'], { type: 'image/png' });
    const mapData = makeMapData(400, 'Torre');
    const sha = await computeBlobSha256(mapBlob);
    const geoHash = computeMapDataDedupHash(mapData)!;

    // Ya existe un asset local equivalente con id local_map_1
    await saveAsset({
      id: 'local_map_1',
      name: 'Torre Vigía',
      type: 'map',
      mimeType: 'image/png',
      blob: mapBlob,
      createdAt: 1000,
      width: 1600,
      height: 1200,
      mapData
    });

    // La nube tiene una fila duplicada con otro id (`cloud_dup_2`) apuntando al mismo contenido y geometría
    const path = 'shared/map/cloud_dup_2.png';
    storageBlobs.set(path, mapBlob);
    await cloudSync.downloadBatchWithConcurrency(
      [
        {
          id: 'cloud_dup_2',
          user_id: 'master_1',
          name: 'Torre Vigía',
          type: 'map',
          mime_type: 'image/png',
          size: mapBlob.size,
          tags: [makeContentHashTag(sha), makeMapGeometryTag(geoHash)],
          storage_path: path,
          width: 1600,
          height: 1200
        } as any
      ],
      2
    );

    const allLocal = await getAllAssets();
    expect(allLocal).toHaveLength(1);
    expect(allLocal[0].id).toBe('local_map_1');
    expect(storageDownloadCalls).toBe(0);

    // Incluso si se intenta saveAsset(..., { skipDeduplication: true }) sin tags previos,
    // no debe crear un duplicado local si el SHA-256 + geometría ya existen
    const savedId = await saveAsset(
      {
        id: 'cloud_dup_3',
        name: 'Torre Vigía',
        type: 'map',
        mimeType: 'image/png',
        blob: mapBlob,
        createdAt: 2000,
        width: 1600,
        height: 1200,
        mapData
      },
      { skipDeduplication: true }
    );
    expect(savedId).toBe('local_map_1');
    expect(await getAllAssets()).toHaveLength(1);
  });

  it('(d) un mapa con el mismo blob pero distinta geometría de paredes o tejados NO se considera duplicado', async () => {
    const sharedBlob = new Blob(['SHARED_BASE_IMAGE_DIFFERENT_WALLS'], { type: 'image/webp' });

    const mapA: AssetItem = {
      id: 'map_geo_a',
      name: 'Aldea (sin paredes)',
      type: 'map',
      mimeType: 'image/webp',
      blob: sharedBlob,
      createdAt: 1000,
      width: 2000,
      height: 1500,
      mapData: makeMapData(300, 'Tejado A')
    };
    const resA = await saveAssetWithDedupInfo(mapA);
    expect(resA.deduplicated).toBe(false);
    cloudSync.enqueueUpload(resA.id);
    await cloudSync.processQueue();

    // Mismo blob y dimensiones, pero paredes y tejado distintos
    const mapB: AssetItem = {
      id: 'map_geo_b',
      name: 'Aldea (paredes nuevas)',
      type: 'map',
      mimeType: 'image/webp',
      blob: new Blob(['SHARED_BASE_IMAGE_DIFFERENT_WALLS'], { type: 'image/webp' }),
      createdAt: 2000,
      width: 2000,
      height: 1500,
      mapData: makeMapData(900, 'Tejado B')
    };
    const resB = await saveAssetWithDedupInfo(mapB);
    expect(resB.deduplicated).toBe(false);
    expect(resB.id).toBe('map_geo_b');

    cloudSync.enqueueUpload(resB.id);
    await cloudSync.processQueue();

    // Existen ambos assets en local y ambas filas en la nube, compartiendo storage_path en Storage
    expect(await getAllAssets()).toHaveLength(2);
    expect(cloudRows.size).toBe(2);
    expect(cloudRows.get('map_geo_a').storage_path).toBe(cloudRows.get('map_geo_b').storage_path);
    expect(storageUploadCalls).toBe(1);
  });

  it('(e) las partidas guardadas antiguas siguen cargando sin problemas', () => {
    const legacyGame: GameState = {
      id: 'legacy_game_dedup_compat',
      name: 'Aventura antigua',
      version: 1,
      updatedAt: 1700000000000,
      grid: {
        visible: true,
        size: 70,
        offsetX: 0,
        offsetY: 0,
        color: '#ffffff',
        opacity: 0.25,
        snapToGrid: true,
        type: 'square'
      },
      masterCamera: { x: 0, y: 0, zoom: 1 },
      playerCamera: { x: 0, y: 0, zoom: 1 },
      playerViewport: { width: 1920, height: 1080 },
      fog: {
        enabled: false,
        color: '#000000',
        opacity: 0.9,
        revealed: [],
        explored: []
      },
      ambient: {
        preset: 'day',
        darkness: 0,
        tintColor: '#ffffff',
        tintOpacity: 0
      },
      weather: {
        rainIntensity: 0,
        snowIntensity: 0,
        windStrength: 0
      },
      entities: []
    };

    expect(() => useGameStore.getState().setGame(legacyGame)).not.toThrow();
    expect(useGameStore.getState().game.id).toBe('legacy_game_dedup_compat');
  });
});
