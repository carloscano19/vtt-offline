import { describe, expect, it, vi } from 'vitest';
import type { Entity } from '../src/types/entity';
import type { AssetItem } from '../src/types/game';
import type { EditorMapRecord } from '../src/types/mapEditor';
import {
  EDITOR_SOURCE_TAG_PREFIX,
  prepareBoardEntitiesForPlacedMap
} from '../src/modules/import/mapEditorToLibraryBridge';
import {
  EXTERNAL_MAP_EDITOR_NOTICE,
  findPrimaryBoardMapEntity,
  resolveBoardMapForEditor,
  syncEditorMapOnReturn
} from '../src/modules/import/boardMapEditorSync';
import { useGameStore } from '../src/stores/useGameStore';

function makeMapEntity(id: string, assetId: string, name = 'Mapa'): Entity {
  return {
    id,
    type: 'map',
    name,
    assetId,
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    visibleToPlayers: true,
    locked: false,
    layer: 'maps',
    zIndex: 0
  };
}

function makeEditorMap(id: string, name = 'Taberna', exportedLibraryAssetId?: string): EditorMapRecord {
  return {
    id,
    name,
    cols: 38,
    rows: 24,
    pixelsPerGrid: 128,
    createdAt: 1000,
    updatedAt: 2000,
    exportedLibraryAssetId,
    terrain: { slots: [], chunks: {} },
    floorPatterns: [],
    floorTiles: [],
    paths: [],
    walls: [],
    caves: { strokes: [] },
    portals: [],
    objects: [],
    roofs: [],
    lights: []
  } as unknown as EditorMapRecord;
}

function makeAsset(id: string, name: string, tags?: string[]): AssetItem {
  return {
    id,
    name,
    type: 'map',
    mimeType: 'image/png',
    blob: new Blob(['png'], { type: 'image/png' }),
    createdAt: 1000,
    width: 38 * 128,
    height: 24 * 128,
    tags
  };
}

describe('boardMapEditorSync — abrir mapa del tablero en el editor y actualizar al volver', () => {
  it('abrir con mapa hecho en el editor (__editor_map_id) selecciona exactamente su proyecto', async () => {
    const map1 = makeMapEntity('ent-map-1', 'asset-map-1', 'Bosque');
    const map2 = makeMapEntity('ent-map-2', 'asset-map-2', 'Taberna');
    const proj1 = makeEditorMap('ed-proj-1', 'Bosque', 'asset-map-1');
    const proj2 = makeEditorMap('ed-proj-2', 'Taberna', 'asset-map-2');

    const assets: Record<string, AssetItem> = {
      'asset-map-1': makeAsset('asset-map-1', 'Bosque', [`${EDITOR_SOURCE_TAG_PREFIX}ed-proj-1`]),
      'asset-map-2': makeAsset('asset-map-2', 'Taberna', [`${EDITOR_SOURCE_TAG_PREFIX}ed-proj-2`])
    };

    // Sin selección: coge el mapa principal (el primero visible)
    const resDefault = await resolveBoardMapForEditor({
      entities: [map1, map2],
      selectedEntityIds: [],
      getAssetById: async (id) => assets[id],
      savedEditorMaps: [proj2, proj1]
    });
    expect(resDefault).toEqual({
      kind: 'editor_project',
      editorMapId: 'ed-proj-1',
      boardMapEntityId: 'ent-map-1',
      boardAssetId: 'asset-map-1'
    });

    // Con mapa seleccionado: prioriza el seleccionado
    const resSelected = await resolveBoardMapForEditor({
      entities: [map1, map2],
      selectedEntityIds: ['ent-map-2'],
      getAssetById: async (id) => assets[id],
      savedEditorMaps: [proj2, proj1]
    });
    expect(resSelected).toEqual({
      kind: 'editor_project',
      editorMapId: 'ed-proj-2',
      boardMapEntityId: 'ent-map-2',
      boardAssetId: 'asset-map-2'
    });
  });

  it('abrir con mapa sin etiqueta (importado de Dungeondraft) no rompe y devuelve aviso breve', async () => {
    const externalMap = makeMapEntity('ent-ext', 'asset-dd', 'Posada Dungeondraft');
    const ddAsset = makeAsset('asset-dd', 'Posada Dungeondraft', ['uvtt']);

    const res = await resolveBoardMapForEditor({
      entities: [externalMap],
      selectedEntityIds: [],
      getAssetById: async () => ddAsset,
      savedEditorMaps: [makeEditorMap('ed-other', 'Otro mapa')]
    });

    expect(res).toEqual({
      kind: 'external_map',
      boardMapEntityId: 'ent-ext',
      boardAssetId: 'asset-dd',
      assetName: 'Posada Dungeondraft',
      notice: EXTERNAL_MAP_EDITOR_NOTICE
    });

    // Y sin mapa en el tablero devuelve no_map
    expect(findPrimaryBoardMapEntity([])).toBeNull();
    const resEmpty = await resolveBoardMapForEditor({
      entities: [],
      selectedEntityIds: [],
      getAssetById: async () => undefined,
      savedEditorMaps: []
    });
    expect(resEmpty).toEqual({ kind: 'no_map' });
  });

  it('Volver con cambios hace replace una sola vez respetando el tamaño del proyecto; sin cambios no exporta', async () => {
    const doc = makeEditorMap('ed-38x24', 'Aldea 38x24', 'asset-38x24');
    const flushAutosave = vi.fn(async () => {});
    const renderExport = vi.fn(async (d: EditorMapRecord) => ({
      uvttData: {} as never,
      jsonString: '{"format":0.3}',
      actualBytes: 1200,
      cols: d.cols,
      rows: d.rows,
      pixelsPerGrid: 128,
      widthPx: d.cols * 128,
      heightPx: d.rows * 128,
      wallSegmentCount: 0,
      portalCount: 0,
      lightCount: 0,
      roofCount: 0
    }));
    const importToLibrary = vi.fn(async () => ({
      status: 'ok' as const,
      assetId: 'asset-38x24',
      name: 'Aldea 38x24',
      replaced: true
    }));

    // 1) Sin cambios: solo guarda, NO exporta
    const noChanges = await syncEditorMapOnReturn({
      mapDoc: doc,
      linkedBoardAssetId: 'asset-38x24',
      hasEditsSinceOpen: false,
      flushAutosave,
      renderExport,
      importToLibrary
    });
    expect(noChanges).toEqual({ status: 'no_changes' });
    expect(flushAutosave).toHaveBeenCalledTimes(1);
    expect(renderExport).not.toHaveBeenCalled();
    expect(importToLibrary).not.toHaveBeenCalled();

    // 2) Con cambios: exporta y reemplaza exactamente una vez con mode: 'replace'
    const updated = await syncEditorMapOnReturn({
      mapDoc: doc,
      linkedBoardAssetId: 'asset-38x24',
      hasEditsSinceOpen: true,
      flushAutosave,
      renderExport,
      importToLibrary
    });
    expect(updated).toEqual({
      status: 'updated',
      assetId: 'asset-38x24',
      name: 'Aldea 38x24'
    });
    expect(flushAutosave).toHaveBeenCalledTimes(2);
    expect(renderExport).toHaveBeenCalledTimes(1);
    expect(renderExport).toHaveBeenCalledWith(expect.objectContaining({ cols: 38, rows: 24 }));
    expect(importToLibrary).toHaveBeenCalledTimes(1);
    expect(importToLibrary).toHaveBeenCalledWith({
      editorMapId: 'ed-38x24',
      mapName: 'Aldea 38x24',
      dd2vttJson: '{"format":0.3}',
      exportedLibraryAssetId: 'asset-38x24',
      mode: 'replace'
    });
  });

  it('fallo de exportación guarda primero el proyecto, devuelve error y no toca el tablero', async () => {
    const doc = makeEditorMap('ed-fail', 'Mapa con error', 'asset-fail');
    const boardBefore = useGameStore.getState().game;

    const flushAutosave = vi.fn(async () => {});
    const renderExport = vi.fn(async () => {
      throw new Error('Sin permisos en la carpeta de texturas');
    });
    const importToLibrary = vi.fn();

    const res = await syncEditorMapOnReturn({
      mapDoc: doc,
      linkedBoardAssetId: 'asset-fail',
      hasEditsSinceOpen: true,
      flushAutosave,
      renderExport,
      importToLibrary
    });

    expect(flushAutosave).toHaveBeenCalledTimes(1);
    expect(importToLibrary).not.toHaveBeenCalled();
    expect(res).toEqual({
      status: 'error',
      message: 'Sin permisos en la carpeta de texturas'
    });
    expect(useGameStore.getState().game).toBe(boardBefore);
  });

  it('prepareBoardEntitiesForPlacedMap conserva la integridad de tejados sin duplicados al reemplazar', () => {
    const asset = makeAsset('asset-r1', 'Casa', [`${EDITOR_SOURCE_TAG_PREFIX}ed-r1`]);
    const token: Entity = {
      id: 'tok-1',
      type: 'token',
      name: 'PJ',
      x: 140,
      y: 140,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      visibleToPlayers: true,
      locked: false,
      layer: 'tokens',
      zIndex: 1
    };
    const updatedMap: Entity = {
      ...makeMapEntity('ent-map', 'asset-r1', 'Casa'),
      mapData: {
        pixelsPerGrid: 128,
        walls: [],
        portals: [],
        lights: [],
        roofs: [
          { id: 'roof-1', name: 'Tejado 1', contour: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }], imageAssetId: 'roof-a' },
          { id: 'roof-1', name: 'Tejado 1', contour: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }], imageAssetId: 'roof-a' }
        ]
      }
    };

    const prepared = prepareBoardEntitiesForPlacedMap({
      existingEntities: [token],
      newMapEntity: updatedMap,
      placedAsset: asset,
      allAssets: [asset]
    });

    expect(prepared.newMapEntity.mapData?.roofs).toHaveLength(1);
    expect(prepared.cleanedExistingMapUpdates).toHaveLength(0);
  });
});
