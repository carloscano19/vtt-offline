import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { Container, Sprite, Texture } from 'pixi.js';
import {
  db,
  getAllAssets,
  getAsset,
  saveAsset,
  saveAssetWithDedupInfo
} from '../src/db/dexie';
import { computeBlobSha256 } from '../src/modules/storage/assetContentHash';
import {
  importEditorDd2vttToLibrary,
  prepareBoardEntitiesForPlacedMap
} from '../src/modules/import/mapEditorToLibraryBridge';
import { createAndSaveEditorMap, getEditorMap } from '../src/modules/mapEditor/editorMapStorage';
import { filterStateForRemote } from '../src/modules/online/onlineRoomManager';
import { cloudSync } from '../src/modules/sync/cloudSync';
import * as textureCache from '../src/pixi/utils/textureCache';
import {
  computeRoofDisplayState,
  MASTER_ROOF_TRANSPARENT_ALPHA,
  RoofsLayer
} from '../src/pixi/layers/RoofsLayer';
import { useGameStore } from '../src/stores/useGameStore';
import { useUIStore } from '../src/stores/useUIStore';
import type { Entity } from '../src/types/entity';
import type { AssetItem } from '../src/types/game';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';

// Segundo PNG 1×1 válido con distinto color (para que su SHA-256 sea diferente)
const TINY_PNG_BASE64_ALT =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function makeMapEntityWithRoofs(
  id: string,
  assetId: string,
  roofCount: number,
  roofPrefix = 'roof'
): Entity {
  const roofs = Array.from({ length: roofCount }, (_, i) => ({
    id: `${roofPrefix}_${i + 1}`,
    name: `Casa ${i + 1}`,
    contour: [
      { x: 100 + (i % 4) * 200, y: 100 + Math.floor(i / 4) * 200 },
      { x: 240 + (i % 4) * 200, y: 100 + Math.floor(i / 4) * 200 },
      { x: 240 + (i % 4) * 200, y: 240 + Math.floor(i / 4) * 200 },
      { x: 100 + (i % 4) * 200, y: 240 + Math.floor(i / 4) * 200 }
    ],
    imageAssetId: `asset_${roofPrefix}_${i + 1}`,
    manualHidden: false
  }));

  return {
    id,
    type: 'map',
    name: 'Aldea',
    assetId,
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 0,
    visibleToPlayers: true,
    locked: false,
    mapData: {
      pixelsPerGrid: 100,
      gridWidth: 20,
      gridHeight: 20,
      walls: [],
      portals: [],
      lights: [],
      roofs
    }
  };
}

function makeDd2vttJson(roofs: Array<{ id: string; name: string; image: string }>): string {
  return JSON.stringify({
    format: 0.3,
    resolution: {
      map_origin: { x: 0, y: 0 },
      map_size: { x: 10, y: 10 },
      pixels_per_grid: 100
    },
    line_of_sight: [],
    portals: [],
    lights: [],
    image: TINY_PNG_BASE64,
    roofs: roofs.map((r, i) => ({
      id: r.id,
      name: r.name,
      contour: [
        { x: 1 + i * 2, y: 1 },
        { x: 2.5 + i * 2, y: 1 },
        { x: 2.5 + i * 2, y: 2.5 },
        { x: 1 + i * 2, y: 2.5 }
      ],
      image: r.image
    }))
  });
}

describe('Ronda 10 — Vista del máster a través de tejados, deduplicación SHA-256, reemplazo y rendimiento RoofsLayer', () => {
  beforeEach(async () => {
    await db.assets.clear();
    await db.editorMaps.clear();
    textureCache.clearTextureCache();
    useUIStore.getState().setMasterRoofViewMode('transparent');
    useGameStore.getState().resetGame();
    vi.spyOn(cloudSync, 'enqueueUpload').mockImplementation(() => {});
    vi.spyOn(cloudSync, 'deleteAssetComplete').mockImplementation(async (id: string) => {
      await db.assets.delete(id);
    });
  });

  afterEach(async () => {
    await db.assets.clear();
    await db.editorMaps.clear();
    textureCache.clearTextureCache();
    vi.restoreAllMocks();
  });

  it('1. Máster ve tejados al 35 % por defecto y la TV/remotos siempre opacos; los 3 modos solo afectan al máster', () => {
    const mapEnt = makeMapEntityWithRoofs('map_1', 'asset_map_1', 1);
    vi.spyOn(textureCache, 'getTextureForAsset').mockResolvedValue(Texture.WHITE);

    const masterLayer = new RoofsLayer(true);
    const tvLayer = new RoofsLayer(false);

    masterLayer.syncEntities([mapEnt], [], 100);
    tvLayer.syncEntities([mapEnt], [], 100);

    const masterSprite = (masterLayer.children[0] as Container).children[0] as Sprite;
    const tvSprite = (tvLayer.children[0] as Container).children[0] as Sprite;

    // Por defecto: máster 35 %, TV/remotos 100 % opaco
    expect(masterSprite.visible).toBe(true);
    expect(masterSprite.alpha).toBeCloseTo(MASTER_ROOF_TRANSPARENT_ALPHA, 4);
    expect(tvSprite.visible).toBe(true);
    expect(tvSprite.alpha).toBe(1);

    // Cambiar modo del máster a Opaco y luego a Ocultos
    masterLayer.setMasterRoofViewMode('opaque');
    expect(masterSprite.visible).toBe(true);
    expect(masterSprite.alpha).toBe(1);

    masterLayer.setMasterRoofViewMode('hidden');
    expect(masterSprite.visible).toBe(false);

    // Incluso si se intenta cambiar en la TV/remotos, los jugadores siguen viendo el tejado opaco
    tvLayer.setMasterRoofViewMode('hidden');
    tvLayer.syncEntities([mapEnt], [], 100, false, 'hidden');
    expect(tvSprite.visible).toBe(true);
    expect(tvSprite.alpha).toBe(1);

    // En vista previa de jugadores del máster, también se ve opaco como los jugadores
    expect(
      computeRoofDisplayState({
        isMaster: true,
        isPlayerPreview: true,
        hiddenForPlayers: false,
        masterRoofViewMode: 'transparent'
      })
    ).toEqual({ visible: true, alpha: 1 });

    // Si está oculto manualmente para todos, desaparece en máster y TV
    expect(
      computeRoofDisplayState({
        isMaster: true,
        isPlayerPreview: false,
        hiddenForPlayers: true,
        masterRoofViewMode: 'opaque'
      })
    ).toEqual({ visible: false, alpha: 0 });

    masterLayer.dispose();
    tvLayer.dispose();
  });

  it('2. El interruptor local "Ver a través de tejados" no se sincroniza ni altera el estado enviado a TV/remotos', () => {
    const mapEnt = makeMapEntityWithRoofs('map_sync', 'asset_map_sync', 2);
    useGameStore.getState().addEntity(mapEnt);

    const beforeGameJson = JSON.stringify(useGameStore.getState().game);
    const beforeRemoteJson = JSON.stringify(filterStateForRemote(useGameStore.getState().game));

    // Ciclar el interruptor local del máster: transparent -> opaque -> hidden -> transparent
    expect(useUIStore.getState().masterRoofViewMode).toBe('transparent');
    expect(useUIStore.getState().cycleMasterRoofViewMode()).toBe('opaque');
    expect(useUIStore.getState().cycleMasterRoofViewMode()).toBe('hidden');
    expect(useUIStore.getState().cycleMasterRoofViewMode()).toBe('transparent');

    // Ni GameState ni el payload remoto contienen ni cambian por masterRoofViewMode
    const afterGameJson = JSON.stringify(useGameStore.getState().game);
    const afterRemoteJson = JSON.stringify(filterStateForRemote(useGameStore.getState().game));
    expect(afterGameJson).toBe(beforeGameJson);
    expect(afterRemoteJson).toBe(beforeRemoteJson);
    expect(afterRemoteJson).not.toContain('masterRoofViewMode');
  });

  it('3. Subir dos veces el mismo archivo deja un solo asset en local (deduplicación SHA-256)', async () => {
    const payloadBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4, 5, 6]);
    const blobA = new Blob([payloadBytes], { type: 'image/png' });
    const blobB = new Blob([payloadBytes], { type: 'image/png' });
    const blobDifferent = new Blob([new Uint8Array([137, 80, 78, 71, 9, 9, 9, 9])], {
      type: 'image/png'
    });

    const hashA = await computeBlobSha256(blobA);
    const hashB = await computeBlobSha256(blobB);
    expect(hashA).toBe(hashB);
    expect(hashA).toHaveLength(64);

    const firstAsset: AssetItem = {
      id: 'map_upload_1',
      name: 'av47_entradakulkatar',
      type: 'map',
      mimeType: 'image/png',
      blob: blobA,
      createdAt: Date.now()
    };
    const res1 = await saveAssetWithDedupInfo(firstAsset);
    expect(res1.deduplicated).toBe(false);
    expect(res1.id).toBe('map_upload_1');
    expect(res1.contentHash).toBe(hashA);

    const secondAsset: AssetItem = {
      id: 'map_upload_2',
      name: 'av47_entradakulkatar (otra vez)',
      type: 'map',
      mimeType: 'image/png',
      blob: blobB,
      createdAt: Date.now() + 100
    };
    const res2 = await saveAssetWithDedupInfo(secondAsset);
    expect(res2.deduplicated).toBe(true);
    expect(res2.id).toBe('map_upload_1');

    // Solo debe existir 1 asset en Dexie, con su contentHash SHA-256 guardado
    const allAfterDup = await getAllAssets();
    expect(allAfterDup).toHaveLength(1);
    expect(allAfterDup[0].id).toBe('map_upload_1');
    expect(allAfterDup[0].contentHash).toBe(hashA);

    // Un archivo distinto sí crea un segundo asset
    const thirdId = await saveAsset({
      id: 'map_upload_3',
      name: 'otro_mapa',
      type: 'map',
      mimeType: 'image/png',
      blob: blobDifferent,
      createdAt: Date.now() + 200
    });
    expect(thirdId).toBe('map_upload_3');
    expect((await getAllAssets()).length).toBe(2);
  });

  it('4. Reemplazar un mapa guarda exportedLibraryAssetId, borra tejados viejos y deja solo los actuales (también en tablero)', async () => {
    const editorMap = await createAndSaveEditorMap({ name: 'Posada del Camino', cols: 10, rows: 10 });

    // Primera exportación: 3 tejados
    const dd2vttV1 = makeDd2vttJson([
      { id: 'r1', name: 'Tejado A', image: TINY_PNG_BASE64 },
      { id: 'r2', name: 'Tejado B', image: TINY_PNG_BASE64_ALT },
      { id: 'r3', name: 'Tejado C', image: TINY_PNG_BASE64 }
    ]);
    const firstRes = await importEditorDd2vttToLibrary({
      editorMapId: editorMap.id,
      mapName: editorMap.name,
      dd2vttJson: dd2vttV1,
      mode: 'check'
    });
    expect(firstRes.status).toBe('ok');
    if (firstRes.status !== 'ok') throw new Error('Expected ok');

    // Debe haberse guardado exportedLibraryAssetId en el documento del editor
    const storedEditorAfterV1 = await getEditorMap(editorMap.id);
    expect(storedEditorAfterV1?.exportedLibraryAssetId).toBe(firstRes.assetId);

    const v1MapAsset = await getAsset(firstRes.assetId);
    expect(v1MapAsset?.mapData?.roofs).toHaveLength(3);

    // Colocar el mapa en el tablero abierto
    useGameStore.getState().addEntity({
      id: 'board_map_1',
      type: 'map',
      name: v1MapAsset!.name,
      assetId: firstRes.assetId,
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 0,
      visibleToPlayers: true,
      locked: false,
      mapData: v1MapAsset!.mapData
    });

    // Reexportar aunque el usuario haya renombrado el mapa -> debe detectar conflicto por exportedLibraryAssetId
    const dd2vttV2 = makeDd2vttJson([
      { id: 'r_new_1', name: 'Tejado Nuevo 1', image: TINY_PNG_BASE64_ALT }
    ]);
    const conflictCheck = await importEditorDd2vttToLibrary({
      editorMapId: editorMap.id,
      mapName: 'Posada Renombrada',
      exportedLibraryAssetId: storedEditorAfterV1?.exportedLibraryAssetId,
      dd2vttJson: dd2vttV2,
      mode: 'check'
    });
    expect(conflictCheck.status).toBe('conflict');

    // Reemplazar -> debe mantener el mismo assetId, dejar SOLO el tejado nuevo y actualizar el tablero
    const replaceRes = await importEditorDd2vttToLibrary({
      editorMapId: editorMap.id,
      mapName: 'Posada Renombrada',
      exportedLibraryAssetId: storedEditorAfterV1?.exportedLibraryAssetId,
      dd2vttJson: dd2vttV2,
      mode: 'replace'
    });
    expect(replaceRes.status).toBe('ok');
    if (replaceRes.status !== 'ok') throw new Error('Expected ok');
    expect(replaceRes.replaced).toBe(true);
    expect(replaceRes.assetId).toBe(firstRes.assetId);

    const v2MapAsset = await getAsset(firstRes.assetId);
    expect(v2MapAsset?.mapData?.roofs).toHaveLength(1);
    expect(v2MapAsset?.mapData?.roofs?.[0].name).toBe('Tejado Nuevo 1');

    // El tablero abierto también debe tener solo el tejado nuevo (nunca 3 + 1 = 4)
    const boardMapAfter = useGameStore
      .getState()
      .game.entities.find((e) => e.id === 'board_map_1');
    expect(boardMapAfter?.mapData?.roofs).toHaveLength(1);
    expect(boardMapAfter?.mapData?.roofs?.[0].name).toBe('Tejado Nuevo 1');

    // Y al poner otra copia del mismo mapa en el tablero, prepareBoardEntitiesForPlacedMap limpia tejados de copias previas
    const secondPlacement = prepareBoardEntitiesForPlacedMap({
      existingEntities: useGameStore.getState().game.entities,
      newMapEntity: {
        ...boardMapAfter!,
        id: 'board_map_2',
        mapData: v2MapAsset!.mapData
      },
      placedAsset: v2MapAsset!,
      allAssets: await getAllAssets()
    });
    expect(secondPlacement.cleanedExistingMapUpdates).toHaveLength(1);
    expect(secondPlacement.cleanedExistingMapUpdates[0].id).toBe('board_map_1');
    expect(secondPlacement.cleanedExistingMapUpdates[0].mapData.roofs).toHaveLength(0);
    expect(secondPlacement.newMapEntity.mapData?.roofs).toHaveLength(1);
  });

  it('5. 16 tejados no bloquean el render: RoofsLayer cachea texturas por imageAssetId y no recarga en cada frame', async () => {
    const mapEnt = makeMapEntityWithRoofs('map_16_roofs', 'asset_map_16', 16, 'casa');
    const getTextureSpy = vi
      .spyOn(textureCache, 'getTextureForAsset')
      .mockImplementation(async () => Texture.WHITE);

    const layer = new RoofsLayer(true);

    // Primer sync dispara exactamente 1 carga por cada uno de los 16 imageAssetId únicos
    layer.syncEntities([mapEnt], [], 100);
    // Mientras aún resuelven las promesas, sincronizar otros 10 frames seguidos NO debe relanzar cargas
    for (let f = 0; f < 10; f++) {
      layer.syncEntities([mapEnt], [], 100);
    }
    expect(getTextureSpy).toHaveBeenCalledTimes(16);

    // Esperar a que resuelvan las texturas
    await Promise.resolve();
    await Promise.resolve();

    // Sincronizar 60 frames más con los 16 tejados: 0 cargas adicionales y tiempo mínimo
    const t0 = performance.now();
    for (let f = 0; f < 60; f++) {
      layer.syncEntities([mapEnt], [], 100);
    }
    const elapsedMs = performance.now() - t0;

    expect(getTextureSpy).toHaveBeenCalledTimes(16);
    expect(elapsedMs).toBeLessThan(150);

    const mapCont = layer.children[0] as Container;
    expect(mapCont.children).toHaveLength(16);
    for (const child of mapCont.children) {
      const sp = child as Sprite;
      expect(sp.texture).toBe(Texture.WHITE);
      expect(sp.alpha).toBeCloseTo(MASTER_ROOF_TRANSPARENT_ALPHA, 4);
    }

    layer.dispose();
  });
});
