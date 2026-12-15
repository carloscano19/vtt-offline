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

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db, saveAsset } from '../src/db/dexie';
import { useGameStore } from '../src/stores/useGameStore';
import { useUIStore } from '../src/stores/useUIStore';
import {
  ASSET_AUTO_DISMISSED_TAG,
  ASSET_PROTECTED_TAG,
  buildLibraryAssetUsageIndex,
  collectAutoProtectedAssets,
  computeToggledProtectionTags,
  getEntityWorldCenter,
  resolveAssetProtection
} from '../src/modules/sync/assetProtection';
import {
  CloudLibraryAssetRow,
  buildCloudAssetUsageList,
  computeEndAdventureCandidates,
  computeSelectedFreedBytes,
  deleteEndAdventureAssets,
  deleteUnusedCloudAssets,
  filterCloudAssetUsage,
  getSelectableUnusedIds,
  toggleAssetKeepProtection
} from '../src/modules/sync/cloudStorageCleanup';
import { cloudSync } from '../src/modules/sync/cloudSync';
import { LibraryTab } from '../src/ui/master/components/LibraryTab';
import type { Entity } from '../src/types/entity';
import type { AssetItem, GameState } from '../src/types/game';

const MB = 1024 * 1024;

function makeToken(overrides: Partial<Entity> = {}): Entity {
  return {
    id: overrides.id ?? 'tok_1',
    type: 'token',
    name: overrides.name ?? 'Token',
    side: overrides.side ?? 'enemigo',
    x: overrides.x ?? 100,
    y: overrides.y ?? 100,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    ...overrides
  };
}

function makeAsset(overrides: Partial<AssetItem> & { sizeBytes?: number } = {}): AssetItem {
  const sizeBytes = overrides.sizeBytes ?? 1024;
  return {
    id: overrides.id ?? 'asset_1',
    name: overrides.name ?? 'Asset',
    type: overrides.type ?? 'image',
    mimeType: overrides.mimeType ?? 'image/png',
    blob: overrides.blob ?? new Blob([new Uint8Array(sizeBytes)], { type: overrides.mimeType ?? 'image/png' }),
    tags: overrides.tags ?? [],
    createdAt: overrides.createdAt ?? Date.parse('2026-12-01T10:00:00Z'),
    width: overrides.width,
    height: overrides.height,
    mapData: overrides.mapData
  };
}

describe('Mejoras en Biblioteca y limpieza de la nube', () => {
  beforeEach(async () => {
    await db.assets.clear();
    await db.savedGames.clear();
    await db.autoSave.clear();
    useGameStore.getState().resetGame();
    useUIStore.getState().clearSelection();
    vi.restoreAllMocks();
  });

  it('1. Protección manual y automática (tokens jugador/pj y bestiario): nunca se seleccionan ni se borran, y el máster puede quitar la protección auto', async () => {
    const cloudRows: CloudLibraryAssetRow[] = [
      {
        id: 'asset_manual_pin',
        name: 'reliquia.png',
        type: 'image',
        mime_type: 'image/png',
        size: 3 * MB,
        tags: [ASSET_PROTECTED_TAG],
        created_at: '2026-11-10T10:00:00Z'
      },
      {
        id: 'asset_pj_current',
        name: 'guerrero.png',
        type: 'image',
        mime_type: 'image/png',
        size: 2 * MB,
        tags: [],
        created_at: '2026-11-11T10:00:00Z'
      },
      {
        id: 'asset_pj_legacy',
        name: 'maga_legacy.png',
        type: 'image',
        mime_type: 'image/png',
        size: 2 * MB,
        tags: [],
        created_at: '2026-11-12T10:00:00Z'
      },
      {
        id: 'asset_bestiary_tok',
        name: 'calabruto.png',
        type: 'image',
        mime_type: 'image/png',
        size: 4 * MB,
        tags: [],
        created_at: '2026-11-13T10:00:00Z'
      },
      {
        id: 'asset_auto_dismissed',
        name: 'orco_sin_auto.png',
        type: 'image',
        mime_type: 'image/png',
        size: 2 * MB,
        tags: [ASSET_AUTO_DISMISSED_TAG],
        created_at: '2026-11-14T10:00:00Z'
      },
      {
        id: 'asset_free_unused',
        name: 'roca_vieja.png',
        type: 'image',
        mime_type: 'image/png',
        size: 1 * MB,
        tags: [],
        created_at: '2026-11-15T10:00:00Z'
      }
    ];

    const openGame: Partial<GameState> = {
      id: 'g_open',
      name: 'Cripta',
      entities: [
        makeToken({ id: 't_pj', assetId: 'asset_pj_current', side: 'jugador' }),
        makeToken({
          id: 't_best',
          assetId: 'asset_bestiary_tok',
          side: 'enemigo',
          dtp: {
            monsterId: 'calabruto_1',
            levelRatio: 0.4,
            pvCurrent: 40,
            pvMax: 40,
            BO: 50,
            BD: 40,
            BL: 10,
            BM: 0,
            BDM: 10,
            MM: 10,
            INI: 0,
            armor: 'cuero'
          }
        })
      ]
    };

    const savedGame: Partial<GameState> = {
      id: 'g_saved',
      name: 'Campaña anterior',
      entities: [
        // Bando antiguo 'pj'
        makeToken({ id: 't_pj_old', assetId: 'asset_pj_legacy', side: 'pj' as any }),
        // Token vinculado al bestiario cuya protección auto fue quitada manualmente
        makeToken({
          id: 't_dism',
          assetId: 'asset_auto_dismissed',
          side: 'enemigo',
          dtp: {
            monsterId: 'orco_1',
            levelRatio: 0.4,
            pvCurrent: 20,
            pvMax: 20,
            BO: 20,
            BD: 20,
            BL: 0,
            BM: 0,
            BDM: 0,
            MM: 0,
            INI: 0,
            armor: 'cuero'
          }
        })
      ]
    };

    const list = buildCloudAssetUsageList(cloudRows, [
      { sourceId: 'current', isCurrentGame: true, label: 'Partida actual (Cripta)', game: openGame },
      { sourceId: 'cloud_saved:1', isCurrentGame: false, label: 'Campaña anterior', game: savedGame }
    ]);

    const byId = new Map(list.map((i) => [i.id, i]));

    // Manual protegido
    expect(byId.get('asset_manual_pin')!.isProtected).toBe(true);
    expect(byId.get('asset_manual_pin')!.protectionMode).toBe('manual');

    // Auto protegido: jugador en partida abierta
    expect(byId.get('asset_pj_current')!.isProtected).toBe(true);
    expect(byId.get('asset_pj_current')!.protectionMode).toBe('auto');
    expect(byId.get('asset_pj_current')!.protectionReason).toContain('Token de jugador');

    // Auto protegido: bando antiguo 'pj' en partida guardada
    expect(byId.get('asset_pj_legacy')!.isProtected).toBe(true);
    expect(byId.get('asset_pj_legacy')!.protectionMode).toBe('auto');
    expect(byId.get('asset_pj_legacy')!.protectionReason).toContain('Token de jugador');

    // Auto protegido: token vinculado al bestiario (dtp.monsterId)
    expect(byId.get('asset_bestiary_tok')!.isProtected).toBe(true);
    expect(byId.get('asset_bestiary_tok')!.protectionMode).toBe('auto');
    expect(byId.get('asset_bestiary_tok')!.protectionReason).toContain('Vinculado al bestiario');

    // Auto-protección quitada a mano por el máster
    expect(byId.get('asset_auto_dismissed')!.isProtected).toBe(false);
    expect(byId.get('asset_auto_dismissed')!.protectionMode).toBe('none');
    expect(byId.get('asset_auto_dismissed')!.autoProtectionReasons).toContain('Vinculado al bestiario');

    // "Seleccionar sin usar" NUNCA selecciona lo protegido (ni manual ni auto)
    const selectable = getSelectableUnusedIds(list, 'all', 'all');
    expect(selectable).toEqual(['asset_free_unused']);
    expect(selectable).not.toContain('asset_manual_pin');

    // computeSelectedFreedBytes ignora lo protegido aunque esté en el Set
    expect(
      computeSelectedFreedBytes(list, new Set(['asset_manual_pin', 'asset_free_unused']))
    ).toBe(1 * MB);

    // deleteUnusedCloudAssets NUNCA borra un asset protegido aunque se pase su ID directamente
    const deleteSpy = vi.fn(async () => {});
    const delRes = await deleteUnusedCloudAssets(
      ['asset_manual_pin', 'asset_pj_current', 'asset_bestiary_tok', 'asset_free_unused'],
      list,
      deleteSpy
    );
    expect(delRes.deletedIds).toEqual(['asset_free_unused']);
    expect(delRes.skippedProtectedIds).toEqual([
      'asset_manual_pin',
      'asset_pj_current',
      'asset_bestiary_tok'
    ]);
    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(deleteSpy).toHaveBeenCalledWith('asset_free_unused');

    // Quitar protección automática a mano guarda keep:no-auto y sincroniza en Dexie + cloudSync
    await saveAsset(makeAsset({ id: 'asset_bestiary_tok', name: 'calabruto.png', tags: [] }));
    const syncSpy = vi.spyOn(cloudSync, 'syncAssetTags');
    const nextTagsAfterDismiss = await toggleAssetKeepProtection(
      'asset_bestiary_tok',
      [],
      'auto',
      true
    );
    expect(nextTagsAfterDismiss).toContain(ASSET_AUTO_DISMISSED_TAG);
    expect(nextTagsAfterDismiss).not.toContain(ASSET_PROTECTED_TAG);
    expect(syncSpy).toHaveBeenCalledWith('asset_bestiary_tok', [ASSET_AUTO_DISMISSED_TAG]);
    const autoSignals = collectAutoProtectedAssets([openGame]);
    expect(resolveAssetProtection(nextTagsAfterDismiss, autoSignals.get('asset_bestiary_tok')).isProtected).toBe(false);

    // Volver a pulsar 📌 activa la protección manual y retira keep:no-auto
    const rePinned = computeToggledProtectionTags(nextTagsAfterDismiss, 'none', true);
    expect(rePinned).toContain(ASSET_PROTECTED_TAG);
    expect(rePinned).not.toContain(ASSET_AUTO_DISMISSED_TAG);
    expect(resolveAssetProtection(rePinned, autoSignals.get('asset_bestiary_tok')).mode).toBe('manual');
  });

  it('2. Filtro por tipo (Mapas, Imágenes/tokens, Vídeos, Audio) limita "Seleccionar sin usar" y excluye protegidos', () => {
    const rows: CloudLibraryAssetRow[] = [
      { id: 'map_unused_1', name: 'mapa_viejo.webp', type: 'map', mime_type: 'image/webp', size: 12 * MB },
      {
        id: 'map_unused_pin',
        name: 'mapa_favorito.webp',
        type: 'map',
        mime_type: 'image/webp',
        size: 10 * MB,
        tags: [ASSET_PROTECTED_TAG]
      },
      { id: 'map_used', name: 'mapa_actual.webp', type: 'map', mime_type: 'image/webp', size: 11 * MB },
      { id: 'img_unused', name: 'barril.png', type: 'image', mime_type: 'image/png', size: 2 * MB },
      { id: 'gif_unused', name: 'antorcha.gif', type: 'gif', mime_type: 'image/gif', size: 1 * MB },
      { id: 'vid_unused', name: 'lluvia.webm', type: 'video', mime_type: 'video/webm', size: 8 * MB },
      { id: 'aud_unused', name: 'taberna.mp3', type: 'audio', mime_type: 'audio/mpeg', size: 6 * MB }
    ];

    const list = buildCloudAssetUsageList(rows, [
      {
        sourceId: 'current',
        isCurrentGame: true,
        label: 'Partida actual',
        game: { entities: [makeToken({ id: 'm1', type: 'map', assetId: 'map_used' })] }
      }
    ]);

    // Filtrado por tipo
    expect(filterCloudAssetUsage(list, 'all', 'map').map((i) => i.id)).toEqual([
      'map_unused_1',
      'map_used',
      'map_unused_pin'
    ]);
    expect(filterCloudAssetUsage(list, 'all', 'image').map((i) => i.id)).toEqual([
      'img_unused',
      'gif_unused'
    ]);
    expect(filterCloudAssetUsage(list, 'all', 'video').map((i) => i.id)).toEqual(['vid_unused']);
    expect(filterCloudAssetUsage(list, 'all', 'audio').map((i) => i.id)).toEqual(['aud_unused']);

    // "Seleccionar sin usar" solo selecciona lo visible con el filtro actual y NUNCA lo protegido
    expect(getSelectableUnusedIds(list, 'all', 'map')).toEqual(['map_unused_1']);
    expect(getSelectableUnusedIds(list, 'all', 'image')).toEqual(['img_unused', 'gif_unused']);
    expect(getSelectableUnusedIds(list, 'all', 'video')).toEqual(['vid_unused']);
    expect(getSelectableUnusedIds(list, 'all', 'audio')).toEqual(['aud_unused']);
    // Combinado con > 5 MB y filtro Mapas
    expect(getSelectableUnusedIds(list, 'over_5mb', 'map')).toEqual(['map_unused_1']);
    expect(getSelectableUnusedIds(list, 'over_5mb', 'image')).toEqual([]);
  });

  it('3. "Terminar aventura": sin la casilla SOLO toca Mapas no usados en partidas a conservar ni protegidos; con casilla incluye imágenes/vídeos sin usar ni 📌', async () => {
    const rows: CloudLibraryAssetRow[] = [
      { id: 'map_current', name: 'mapa_actual.webp', type: 'map', mime_type: 'image/webp', size: 15 * MB },
      { id: 'map_old_adv', name: 'mapa_aventura_terminada.webp', type: 'map', mime_type: 'image/webp', size: 14 * MB },
      {
        id: 'map_old_pinned',
        name: 'mapa_taberna_base.webp',
        type: 'map',
        mime_type: 'image/webp',
        size: 12 * MB,
        tags: [ASSET_PROTECTED_TAG]
      },
      { id: 'map_orphan', name: 'mapa_huerfano.webp', type: 'map', mime_type: 'image/webp', size: 9 * MB },
      { id: 'img_unused', name: 'cofre_suelto.png', type: 'image', mime_type: 'image/png', size: 2 * MB },
      {
        id: 'img_unused_pinned',
        name: 'heroe_fijo.png',
        type: 'image',
        mime_type: 'image/png',
        size: 3 * MB,
        tags: [ASSET_PROTECTED_TAG]
      },
      { id: 'img_in_old_adv', name: 'boss_viejo.png', type: 'image', mime_type: 'image/png', size: 4 * MB },
      { id: 'vid_unused', name: 'portal_viejo.webm', type: 'video', mime_type: 'video/webm', size: 7 * MB },
      { id: 'aud_unused', name: 'musica_suelta.mp3', type: 'audio', mime_type: 'audio/mpeg', size: 5 * MB }
    ];

    const list = buildCloudAssetUsageList(rows, [
      {
        sourceId: 'current',
        isCurrentGame: true,
        label: 'Partida actual',
        game: { entities: [makeToken({ id: 'm_cur', type: 'map', assetId: 'map_current' })] }
      },
      {
        sourceId: 'cloud_saved:old',
        isCurrentGame: false,
        label: 'Aventura terminada',
        game: {
          entities: [
            makeToken({ id: 'm_old', type: 'map', assetId: 'map_old_adv' }),
            makeToken({ id: 't_old', type: 'token', assetId: 'img_in_old_adv' })
          ]
        }
      }
    ]);

    const keepOnlyCurrent = new Set(['current']);

    // SIN la casilla opcional: SOLO Mapas que no estén en la partida a conservar y sin 📌
    const mapsOnly = computeEndAdventureCandidates(list, keepOnlyCurrent, false);
    expect(mapsOnly.map((c) => c.id)).toEqual(['map_old_adv', 'map_orphan']);
    // No toca mapa actual, mapa protegido, imágenes, vídeos ni audio
    expect(mapsOnly.every((c) => c.cleanupCategory === 'map')).toBe(true);

    // Si también marcamos para conservar "Aventura terminada", map_old_adv queda a salvo
    const keepBoth = new Set(['current', 'cloud_saved:old']);
    expect(computeEndAdventureCandidates(list, keepBoth, false).map((c) => c.id)).toEqual([
      'map_orphan'
    ]);

    // CON la casilla opcional marcada: incluye imágenes y vídeos sin usar y sin 📌 (nunca audio, nunca 📌, nunca en uso)
    const withMedia = computeEndAdventureCandidates(list, keepOnlyCurrent, true);
    expect(withMedia.map((c) => c.id)).toEqual([
      'map_old_adv',
      'map_orphan',
      'vid_unused',
      'img_unused'
    ]);
    expect(withMedia.map((c) => c.id)).not.toContain('img_unused_pinned');
    expect(withMedia.map((c) => c.id)).not.toContain('map_old_pinned');
    expect(withMedia.map((c) => c.id)).not.toContain('img_in_old_adv');
    expect(withMedia.map((c) => c.id)).not.toContain('aud_unused');

    // Ejecución de borrado en "Terminar aventura" sin casilla solo borra los 2 mapas elegibles
    const deleteSpy = vi.fn(async () => {});
    const res = await deleteEndAdventureAssets(list, keepOnlyCurrent, false, deleteSpy);
    expect(res.deletedIds).toEqual(['map_old_adv', 'map_orphan']);
    expect(res.freedBytes).toBe(23 * MB);
    expect(deleteSpy).toHaveBeenCalledTimes(2);
  });

  it('4. Etiquetas en Biblioteca: "En el tablero" solo por id exacto en partida actual, "En otra partida" en gris, centrar cámara y duplicados con tamaño + fecha', () => {
    // Partida actual usa EXACTAMENTE 'asset_goblin_1' (NO 'asset_goblin_2' aunque tenga el mismo nombre)
    const store = useGameStore.getState();
    store.addEntity(
      makeToken({
        id: 'ent_goblin_board',
        name: 'Goblin',
        assetId: 'asset_goblin_1',
        x: 420,
        y: 310,
        side: 'enemigo'
      })
    );
    store.addEntity(
      makeToken({
        id: 'ent_map_board',
        type: 'map',
        name: 'Cripta',
        assetId: 'asset_map_1',
        x: 100,
        y: 200,
        scaleX: 1,
        scaleY: 1,
        mapData: {
          gridWidth: 10,
          gridHeight: 8,
          pixelsPerGrid: 70,
          walls: [],
          portals: [],
          lights: []
        }
      })
    );

    const currentGame = useGameStore.getState().game;
    const otherGames = [
      {
        name: 'Campaña del Sur',
        game: {
          id: 'g_other',
          entities: [
            makeToken({ id: 'ent_other_1', assetId: 'asset_other_only', side: 'jugador' }),
            // También usa asset_goblin_1, pero como está en el tablero actual debe prevalecer "En el tablero"
            makeToken({ id: 'ent_other_2', assetId: 'asset_goblin_1', side: 'enemigo' })
          ]
        }
      }
    ];

    const index = buildLibraryAssetUsageIndex(currentGame, otherGames);

    // Coincidencia por id exacto
    expect(index.get('asset_goblin_1')?.onBoard).toBe(true);
    expect(index.get('asset_goblin_1')?.inOtherGame).toBe(false);
    expect(index.get('asset_goblin_1')?.boardEntityIds).toEqual(['ent_goblin_board']);

    // Mismo nombre pero distinto id -> NO está en el tablero
    expect(index.get('asset_goblin_2')).toBeUndefined();

    // Solo en otra partida -> "En otra partida" + auto-protegido por bando jugador
    expect(index.get('asset_other_only')?.onBoard).toBe(false);
    expect(index.get('asset_other_only')?.inOtherGame).toBe(true);
    expect(index.get('asset_other_only')?.autoProtection.playerToken).toBe(true);

    // Centrar cámara: token usa (x, y) y mapa usa centro (x + W/2, y + H/2)
    const tokCenter = getEntityWorldCenter(currentGame.entities[0]);
    expect(tokCenter).toEqual({ x: 420, y: 310 });
    const mapCenter = getEntityWorldCenter(currentGame.entities[1]);
    expect(mapCenter).toEqual({ x: 100 + 350, y: 200 + 280 });

    // Render SSR de LibraryTab con 2 assets del mismo nombre ("Goblin") + 1 de otra partida
    const assets: AssetItem[] = [
      makeAsset({
        id: 'asset_goblin_1',
        name: 'Goblin',
        sizeBytes: 150 * 1024,
        createdAt: Date.parse('2026-11-20T12:00:00Z')
      }),
      makeAsset({
        id: 'asset_goblin_2',
        name: 'Goblin',
        sizeBytes: 320 * 1024,
        createdAt: Date.parse('2026-12-02T12:00:00Z')
      }),
      makeAsset({
        id: 'asset_other_only',
        name: 'Paladina',
        sizeBytes: 200 * 1024,
        createdAt: Date.parse('2026-11-01T12:00:00Z')
      })
    ];

    const html = renderToStaticMarkup(
      React.createElement(LibraryTab, {
        initialAssets: assets,
        initialOtherSavedGames: otherGames,
        initialExpanded: true
      })
    );

    // Solo 1 etiqueta "En el tablero" (para asset_goblin_1, NO para asset_goblin_2)
    const onBoardMatches = html.match(/En el tablero/g) || [];
    expect(onBoardMatches).toHaveLength(1);
    // Etiqueta "En otra partida" para asset_other_only
    expect(html).toContain('En otra partida');
    // Auto-protección visible para Paladina (bando jugador en otra partida)
    expect(html).toContain('📌 auto');
    expect(html).toContain('Token de jugador');
    // Duplicados de nombre ("Goblin") muestran tamaño y fecha (2 tarjetas duplicadas, no la única)
    const dupMetaMatches = html.match(/data-testid="duplicate-asset-meta"/g) || [];
    expect(dupMetaMatches).toHaveLength(2);
    expect(html).toContain('150.0 KB');
    expect(html).toContain('320.0 KB');
  });

  it('5. UI de CloudStorageCleanupModal incluye 📌 Protegido, filtro por tipo y asistente "Terminar aventura" con confirmación', () => {
    const modalSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/ui/master/components/CloudStorageCleanupModal.tsx'),
      'utf8'
    );
    expect(modalSrc).toContain('Terminar aventura');
    expect(modalSrc).toContain('Incluir también imágenes y vídeos sin usar y sin 📌');
    expect(modalSrc).toContain('Protegido');
    expect(modalSrc).toContain('📌 auto');
    expect(modalSrc).toContain('Mapas (');
    expect(modalSrc).toContain('Imágenes/tokens (');
    expect(modalSrc).toContain('Vídeos (');
    expect(modalSrc).toContain('Audio (');
    expect(modalSrc).toContain('Sí, confirmar borrado');
  });
});
