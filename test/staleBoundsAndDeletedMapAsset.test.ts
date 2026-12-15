import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Renderer } from 'pixi.js';
import type { Entity } from '../src/types/entity';
import type { AmbientConfig } from '../src/types/game';
import { db, deleteAsset } from '../src/db/dexie';
import { computeActiveMapBounds } from '../src/pixi/utils/worldBounds';
import { AmbientLayer } from '../src/pixi/layers/AmbientLayer';
import { FogLayer } from '../src/pixi/layers/FogLayer';
import { MapsLayer, MISSING_MAP_PLACEHOLDER_ZINDEX } from '../src/pixi/layers/MapsLayer';
import { importEditorDd2vttToLibrary } from '../src/modules/import/mapEditorToLibraryBridge';

const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

function makeMapEntity(
  id: string,
  name: string,
  x: number,
  y: number,
  gridWidth: number,
  gridHeight: number,
  pixelsPerGrid: number,
  scale = 1
): Entity {
  return {
    id,
    type: 'map',
    name,
    assetId: `asset_${id}`,
    x,
    y,
    rotation: 0,
    scaleX: scale,
    scaleY: scale,
    zIndex: 0,
    visibleToPlayers: true,
    locked: false,
    mapData: {
      gridWidth,
      gridHeight,
      pixelsPerGrid,
      walls: [],
      portals: [],
      lights: []
    }
  };
}

describe('Bugs de producción — Límites obsoletos de capas y "Jugar este mapa" con asset borrado', () => {
  beforeEach(async () => {
    await db.assets.clear();
    await db.editorMaps.clear();
  });

  // ── 1. Límites de capas al cambiar/quitar mapas ──────────────────────────
  it('poner mapa grande, quitarlo y poner uno pequeño -> AmbientLayer y FogLayer no superan los límites del pequeño', () => {
    const bigMap = makeMapEntity('big', 'Mapa grande', 0, 0, 40, 30, 100, 1); // 4000×3000
    const smallMap = makeMapEntity('small', 'Mapa pequeño', 100, 120, 10, 8, 70, 1); // 700×560

    const duskAmbient: AmbientConfig = {
      preset: 'dusk',
      color: '#c84224',
      intensity: 60
    };

    const ambientLayer = new AmbientLayer(true);
    const fogLayer = new FogLayer(false);
    const fakeRenderer = {} as Renderer;

    // 1. Con mapa grande
    const bigBounds = computeActiveMapBounds([bigMap]);
    expect(bigBounds).toEqual({ x: 0, y: 0, width: 4000, height: 3000 });
    ambientLayer.update(duskAmbient, [], bigBounds, 0.016, []);
    fogLayer.update(fakeRenderer, true, false, [], [], bigBounds, 70);

    expect(ambientLayer.visible).toBe(true);
    expect(ambientLayer.getRenderedBounds()).toEqual({ x: 0, y: 0, width: 4000, height: 3000 });
    expect(fogLayer.getRenderedBounds()).toEqual({ x: 0, y: 0, width: 4000, height: 3000 });

    // 2. Quitar el grande y poner el pequeño -> ninguna capa supera 700×560
    const smallBounds = computeActiveMapBounds([smallMap]);
    expect(smallBounds).toEqual({ x: 100, y: 120, width: 700, height: 560 });
    ambientLayer.update(duskAmbient, [], smallBounds, 0.016, []);
    fogLayer.update(fakeRenderer, true, false, [], [], smallBounds, 70);

    expect(ambientLayer.getRenderedBounds()).toEqual({ x: 100, y: 120, width: 700, height: 560 });
    expect(fogLayer.getRenderedBounds()).toEqual({ x: 100, y: 120, width: 700, height: 560 });
  });

  it('al quitar todos los mapas no queda ningún rectángulo en AmbientLayer ni FogLayer', () => {
    const bigMap = makeMapEntity('big', 'Mapa grande', 0, 0, 30, 20, 100, 1);
    const duskAmbient: AmbientConfig = {
      preset: 'dusk',
      color: '#c84224',
      intensity: 60
    };
    const ambientLayer = new AmbientLayer(true);
    const fogLayer = new FogLayer(false);
    const fakeRenderer = {} as Renderer;

    ambientLayer.update(duskAmbient, [], computeActiveMapBounds([bigMap]), 0.016, []);
    expect(ambientLayer.visible).toBe(true);

    // Quitar todos los mapas
    const emptyBounds = computeActiveMapBounds([]);
    expect(emptyBounds).toBeNull();
    ambientLayer.update(duskAmbient, [], emptyBounds, 0.016, []);
    fogLayer.update(fakeRenderer, true, false, [], [], emptyBounds, 70);

    expect(ambientLayer.visible).toBe(false);
    expect(ambientLayer.getRenderedBounds()).toBeNull();
    expect(fogLayer.visible).toBe(false);
    expect(fogLayer.getRenderedBounds()).toBeNull();
  });

  // ── 2. "Jugar este mapa" con asset borrado + limpieza al borrar ──────────
  it('"Jugar este mapa" con exportedLibraryAssetId de un asset borrado crea un mapa nuevo con imagen válida y borrado limpia la referencia', async () => {
    const editorMapId = 'ed_map_deleted_ref';
    const deletedAssetId = 'map_deleted_from_library_123';

    await db.editorMaps.put({
      id: editorMapId,
      name: 'Posada del Bosque',
      cols: 10,
      rows: 8,
      pixelsPerGrid: 128,
      showGrid: true,
      terrain: {
        slots: [null, null, null, null, null, null, null, null],
        maskWidth: 160,
        maskHeight: 128,
        blendMaps: {}
      },
      floorPatterns: [],
      exportedLibraryAssetId: deletedAssetId,
      createdAt: Date.now(),
      updatedAt: Date.now()
    });

    const dd2vttJson = JSON.stringify({
      format: 0.3,
      resolution: {
        map_origin: { x: 0, y: 0 },
        map_size: { x: 10, y: 8 },
        pixels_per_grid: 128
      },
      line_of_sight: [],
      portals: [],
      lights: [],
      image: TINY_PNG_B64
    });

    // Como deletedAssetId ya no existe en Biblioteca, NO debe devolver conflict (Reemplazar):
    // debe limpiar la referencia obsoleta y crear un mapa nuevo con blob válido.
    const res = await importEditorDd2vttToLibrary({
      editorMapId,
      mapName: 'Posada del Bosque',
      dd2vttJson,
      exportedLibraryAssetId: deletedAssetId,
      mode: 'check'
    });

    expect(res.status).toBe('ok');
    if (res.status === 'ok') {
      expect(res.replaced).toBe(false);
      expect(res.assetId).not.toBe(deletedAssetId);

      const savedAsset = await db.assets.get(res.assetId);
      expect(savedAsset).toBeDefined();
      expect(savedAsset!.blob.size).toBeGreaterThan(0);

      const updatedEditorMap = await db.editorMaps.get(editorMapId);
      expect(updatedEditorMap?.exportedLibraryAssetId).toBe(res.assetId);

      // Al borrar el mapa de la Biblioteca, limpia automáticamente exportedLibraryAssetId del editorMap
      await deleteAsset(res.assetId);
      const afterDeleteEditorMap = await db.editorMaps.get(editorMapId);
      expect(afterDeleteEditorMap?.exportedLibraryAssetId).toBeUndefined();
    }
  });

  // ── 3. Placeholder sin relleno y siempre debajo de los demás mapas ───────
  it('el placeholder de un mapa cuya imagen no carga no tiene relleno, muestra aviso y va por debajo de otros mapas', () => {
    const mapsLayer = new MapsLayer(true);
    const brokenMap = makeMapEntity('broken', 'Cueva perdida', 0, 0, 12, 8, 70, 1);

    const ph = mapsLayer.showMissingPlaceholder(brokenMap);
    expect(mapsLayer.getMissingPlaceholder(brokenMap.id)).toBe(ph);
    expect(mapsLayer.sortableChildren).toBe(true);
    expect(ph.zIndex).toBe(MISSING_MAP_PLACEHOLDER_ZINDEX);
    expect(ph.zIndex).toBeLessThan(0);
    expect((ph as unknown as { _hasFill?: boolean })._hasFill).toBe(false);
    expect((ph as unknown as { _labelText?: string })._labelText).toBe(
      'Imagen no disponible: Cueva perdida'
    );
  });
});
