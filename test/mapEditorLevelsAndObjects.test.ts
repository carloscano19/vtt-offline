import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { db, EditorAssetRecord } from '../src/db/dexie';
import {
  CANVAS_DRAW_LAYER_ORDER,
  computeFirstStepsGuide,
  EDITOR_LEVELS,
  filterObjectsForPropLevel,
  getLevelDefinition,
  getLevelForTool,
  getObjectLayerForLevel,
  resolveLevelFromShortcutKey
} from '../src/modules/mapEditor/editorLevels';
import {
  createSingleObjectInstance,
  DEFAULT_OBJECT_BRUSH_SETTINGS,
  deleteObjectsByIds,
  duplicateObjects,
  eraseFloorTileAtCell,
  findObjectsInSelectionBox,
  findTopmostObjectAt,
  getObjectGizmoHandles,
  ObjectBrushSettings,
  paintFloorTileAtCell,
  rotateObjectsBy,
  scatterObjectsAlongStroke,
  setObjectRotation,
  setObjectScale,
  translateObjects
} from '../src/modules/mapEditor/objectBrushEngine';
import {
  createAndSaveEditorMap,
  duplicateEditorMap,
  getEditorMap,
  saveEditorMap
} from '../src/modules/mapEditor/editorMapStorage';
import { EditorHistoryStack } from '../src/modules/mapEditor/editorHistory';
import { detectBlockedFoldersForEditor } from '../src/modules/mapEditor/editorTextureHealth';

function createDeterministicRng(seed = 1234567): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function makeMockAsset(
  id: string,
  name: string,
  relPath: string,
  tags: string[] = [],
  category: EditorAssetRecord['category'] = 'Objects'
): EditorAssetRecord {
  return {
    id,
    folderId: 'pack_fa',
    relativePath: relPath,
    fileName: path.basename(relPath),
    cleanName: name,
    category,
    toolType: 'object',
    tags,
    extension: 'png',
    fileSize: 12000,
    lastModified: Date.now()
  };
}

describe('Editor de Mapas — Rediseño por 7 niveles, Pincel de Objetos y Suelos por casillas', () => {
  beforeEach(async () => {
    await db.editorMaps.clear();
  });

  afterEach(async () => {
    await db.editorMaps.clear();
  });

  it('1. Barra de niveles (1–7), atajos 1–7, panel derecho solo del nivel activo y Biblioteca avanzada plegada por defecto', () => {
    // Exactamente 7 niveles en orden de abajo arriba
    expect(EDITOR_LEVELS.map((l) => [l.id, l.title])).toEqual([
      [1, '1. Terreno'],
      [2, '2. Atrezzo exterior'],
      [3, '3. Suelos'],
      [4, '4. Paredes y puertas'],
      [5, '5. Atrezzo interior'],
      [6, '6. Agua y caminos'],
      [7, '7. Luces']
    ]);

    // Cada nivel tiene línea de ayuda al pasar el ratón y herramienta por defecto
    for (const lvl of EDITOR_LEVELS) {
      expect(lvl.helpLine.length).toBeGreaterThan(10);
      expect(getLevelDefinition(lvl.id).id).toBe(lvl.id);
    }

    // Atajos 1–7
    expect(resolveLevelFromShortcutKey('1')).toBe(1);
    expect(resolveLevelFromShortcutKey('2')).toBe(2);
    expect(resolveLevelFromShortcutKey('3')).toBe(3);
    expect(resolveLevelFromShortcutKey('4')).toBe(4);
    expect(resolveLevelFromShortcutKey('5')).toBe(5);
    expect(resolveLevelFromShortcutKey('6')).toBe(6);
    expect(resolveLevelFromShortcutKey('7')).toBe(7);
    expect(resolveLevelFromShortcutKey('0')).toBeNull();
    expect(resolveLevelFromShortcutKey('8')).toBeNull();
    expect(resolveLevelFromShortcutKey('a')).toBeNull();

    // Correspondencia herramienta <-> nivel
    expect(getLevelForTool('terrain_brush', 1)).toBe(1);
    expect(getLevelForTool('floor_tile_brush', 1)).toBe(3);
    expect(getLevelForTool('wall_draw', 1)).toBe(4);
    expect(getLevelForTool('portal_place', 1)).toBe(4);
    expect(getLevelForTool('cave_brush', 1)).toBe(4);
    expect(getLevelForTool('path_draw', 1)).toBe(6);
    expect(getLevelForTool('lights_placeholder', 1)).toBe(7);
    // object_brush mantiene el nivel 2 o 5 activo
    expect(getLevelForTool('object_brush', 2)).toBe(2);
    expect(getLevelForTool('object_brush', 5)).toBe(5);
    expect(getObjectLayerForLevel(2)).toBe('exterior');
    expect(getObjectLayerForLevel(5)).toBe('interior');

    // Verificación estructural del panel contextual y Biblioteca avanzada plegada por defecto
    const appSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/ui/mapEditor/MapEditorApp.tsx'),
      'utf8'
    );
    expect(appSrc).toContain('useState(true)'); // leftPanelCollapsed plegada por defecto
    expect(appSrc).toContain('hideWhenCollapsed={true}');
    expect(appSrc).toContain('resolveLevelFromShortcutKey');
    expect(appSrc).toContain('<EditorLevelRail');

    const panelSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/ui/mapEditor/MapEditorToolsPanel.tsx'),
      'utf8'
    );
    expect(panelSrc).toContain('activeLevel === 1');
    expect(panelSrc).toContain('activeLevel === 2');
    expect(panelSrc).toContain('activeLevel === 3');
    expect(panelSrc).toContain('activeLevel === 4');
    expect(panelSrc).toContain('activeLevel === 5');
    expect(panelSrc).toContain('activeLevel === 6');
    expect(panelSrc).toContain('Luces y ambiente');
    expect(panelSrc).toContain('Próximamente');
    expect(panelSrc).toContain('Agua, lava y ácido');

    const railSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/ui/mapEditor/EditorLevelRail.tsx'),
      'utf8'
    );
    expect(railSrc).toContain('Biblioteca avanzada');
  });

  it('2. Filtros por defecto de Atrezzo exterior (naturaleza) vs interior (mobiliario)', () => {
    const sampleAssets: EditorAssetRecord[] = [
      makeMockAsset('a1', 'Oak Tree 01', 'textures/objects/nature/oak_tree_01.png', ['Trees', 'Nature'], 'Trees'),
      makeMockAsset('a2', 'Mossy Rock', 'textures/objects/rocks/mossy_rock.png', ['Rocks']),
      makeMockAsset('a3', 'Red Mushroom', 'textures/objects/flora/red_mushroom.png', ['Mushrooms']),
      makeMockAsset('a4', 'Wooden Chair', 'textures/objects/furniture/wooden_chair.png', ['Chairs', 'Tavern'], 'Furniture'),
      makeMockAsset('a5', 'Oak Table', 'textures/objects/furniture/oak_table.png', ['Tables'], 'Furniture'),
      makeMockAsset('a6', 'Treasure Chest', 'textures/objects/props/treasure_chest.png', ['Chests'])
    ];

    const exterior = filterObjectsForPropLevel(sampleAssets, 'exterior', false);
    expect(exterior.isFilteredSubset).toBe(true);
    expect(exterior.assets.map((a) => a.id)).toEqual(['a1', 'a2', 'a3']);

    const interior = filterObjectsForPropLevel(sampleAssets, 'interior', false);
    expect(interior.isFilteredSubset).toBe(true);
    expect(interior.assets.map((a) => a.id)).toEqual(['a4', 'a5', 'a6']);

    const all = filterObjectsForPropLevel(sampleAssets, 'exterior', true);
    expect(all.assets).toHaveLength(6);
  });

  it('3. Pincel de Objetos: clic crea 1 objeto; arrastre siembra varios respetando densidad, separación mínima y rangos de tamaño/giro', () => {
    const refs = [
      { folderId: 'pack_fa', relativePath: 'textures/objects/tree_1.png', name: 'Tree 1' },
      { folderId: 'pack_fa', relativePath: 'textures/objects/rock_1.png', name: 'Rock 1' }
    ];
    const settings: ObjectBrushSettings = {
      ...DEFAULT_OBJECT_BRUSH_SETTINGS,
      selectedAssetRefs: refs,
      density: 1.5,
      minSpacingPx: 140,
      baseScale: 1.2,
      sizeVariationPct: 25, // rango permitido: [1.2 * 0.75, 1.2 * 1.25] = [0.9, 1.5]
      randomRotation: true,
      randomFlip: true,
      castShadow: true
    };

    const rng = createDeterministicRng(42);

    // 3a. Un clic crea exactamente 1 objeto
    const single = createSingleObjectInstance({ x: 300, y: 400 }, 'exterior', settings, 0, { rng });
    expect(single).not.toBeNull();
    expect(single!.layer).toBe('exterior');
    expect(single!.x).toBe(300);
    expect(single!.y).toBe(400);
    expect(single!.scale).toBeGreaterThanOrEqual(1.2 * 0.75 - 1e-6);
    expect(single!.scale).toBeLessThanOrEqual(1.2 * 1.25 + 1e-6);
    expect(single!.rotationRad).toBeGreaterThanOrEqual(0);
    expect(single!.rotationRad).toBeLessThan(Math.PI * 2);

    // 3b. Con randomRotation=false y sizeVariationPct=0, giro es 0 y escala es exacta
    const fixedObj = createSingleObjectInstance(
      { x: 100, y: 100 },
      'interior',
      { ...settings, randomRotation: false, randomFlip: false, sizeVariationPct: 0, baseScale: 0.8 },
      0,
      { rng }
    )!;
    expect(fixedObj.rotationRad).toBe(0);
    expect(fixedObj.flipX).toBe(false);
    expect(fixedObj.scale).toBeCloseTo(0.8, 6);

    // 3c. Un arrastre largo siembra varios objetos alternando entre los seleccionados (multiselección)
    const strokePoints = [
      { x: 100, y: 200 },
      { x: 400, y: 200 },
      { x: 800, y: 200 },
      { x: 1200, y: 200 },
      { x: 1600, y: 200 }
    ];
    const scattered = scatterObjectsAlongStroke(strokePoints, 'exterior', settings, [single!], {
      rng: createDeterministicRng(777)
    });
    expect(scattered.length).toBeGreaterThanOrEqual(4);

    // Verificar separación mínima entre TODOS los objetos sembrados y el existente
    const allPlaced = [single!, ...scattered];
    for (let i = 0; i < allPlaced.length; i++) {
      for (let j = i + 1; j < allPlaced.length; j++) {
        const dist = Math.hypot(allPlaced[i].x - allPlaced[j].x, allPlaced[i].y - allPlaced[j].y);
        expect(dist).toBeGreaterThanOrEqual(settings.minSpacingPx - 1e-3);
      }
    }

    // Verificar rangos de escala, rotación y uso de multiselección
    const usedPaths = new Set<string>();
    for (const obj of scattered) {
      expect(obj.scale).toBeGreaterThanOrEqual(1.2 * 0.75 - 1e-6);
      expect(obj.scale).toBeLessThanOrEqual(1.2 * 1.25 + 1e-6);
      expect(obj.rotationRad).toBeGreaterThanOrEqual(0);
      expect(obj.rotationRad).toBeLessThan(Math.PI * 2);
      usedPaths.add(obj.assetRef.relativePath);
    }
    expect(usedPaths.size).toBe(2);

    // 3d. Mayor densidad produce más objetos (con misma separación razonable)
    const sparse = scatterObjectsAlongStroke(
      strokePoints,
      'exterior',
      { ...settings, density: 0.4, minSpacingPx: 80 },
      [],
      { rng: createDeterministicRng(99) }
    );
    const dense = scatterObjectsAlongStroke(
      strokePoints,
      'exterior',
      { ...settings, density: 2.5, minSpacingPx: 80 },
      [],
      { rng: createDeterministicRng(99) }
    );
    expect(dense.length).toBeGreaterThan(sparse.length);
  });

  it('4. Modo Seleccionar: hit-test, caja múltiple, mover, girar, escalar, duplicar (Ctrl+D) y borrar (Supr), más pincel por casillas', () => {
    const ref = { folderId: 'pack_fa', relativePath: 'textures/objects/chair.png', name: 'Chair' };
    const settings: ObjectBrushSettings = {
      ...DEFAULT_OBJECT_BRUSH_SETTINGS,
      selectedAssetRefs: [ref],
      randomRotation: false,
      randomFlip: false,
      sizeVariationPct: 0,
      baseScale: 1,
      defaultSizePx: 120
    };

    const objA = createSingleObjectInstance({ x: 200, y: 200 }, 'interior', settings, 0)!;
    const objB = createSingleObjectInstance({ x: 500, y: 200 }, 'interior', settings, 1)!;
    const objExt = createSingleObjectInstance({ x: 200, y: 200 }, 'exterior', settings, 2)!;
    let list = [objA, objB, objExt];

    // Hit-test filtrando por capa (interior vs exterior)
    expect(findTopmostObjectAt(list, 200, 200, 'interior')?.id).toBe(objA.id);
    expect(findTopmostObjectAt(list, 200, 200, 'exterior')?.id).toBe(objExt.id);

    // Caja de selección múltiple (solo interior)
    const inBox = findObjectsInSelectionBox(list, 100, 100, 600, 300, 'interior');
    expect(inBox).toEqual([objA.id, objB.id]);

    // Mover
    list = translateObjects(list, [objA.id], 50, -30);
    expect(list.find((o) => o.id === objA.id)).toMatchObject({ x: 250, y: 170 });
    expect(list.find((o) => o.id === objB.id)).toMatchObject({ x: 500, y: 200 });

    // Girar (Q/E y asa)
    list = rotateObjectsBy(list, [objA.id], Math.PI / 4);
    expect(list.find((o) => o.id === objA.id)!.rotationRad).toBeCloseTo(Math.PI / 4, 6);
    list = setObjectRotation(list, objA.id, Math.PI / 2);
    expect(list.find((o) => o.id === objA.id)!.rotationRad).toBeCloseTo(Math.PI / 2, 6);

    // Escalar (y comprobar asas del gizmo)
    list = setObjectScale(list, objA.id, 1.75);
    const scaledA = list.find((o) => o.id === objA.id)!;
    expect(scaledA.scale).toBeCloseTo(1.75, 6);
    const gizmo = getObjectGizmoHandles(scaledA, 40);
    expect(gizmo.corners).toHaveLength(4);
    expect(Math.hypot(gizmo.rotateHandle.x - gizmo.topCenter.x, gizmo.rotateHandle.y - gizmo.topCenter.y)).toBeCloseTo(40, 4);

    // Duplicar (Ctrl+D)
    const dup = duplicateObjects(list, [objA.id], 48);
    expect(dup.duplicatedIds).toHaveLength(1);
    expect(dup.objects).toHaveLength(4);
    const copy = dup.objects.find((o) => o.id === dup.duplicatedIds[0])!;
    expect(copy.x).toBe(250 + 48);
    expect(copy.y).toBe(170 + 48);
    list = dup.objects;

    // Borrar (Supr)
    list = deleteObjectsByIds(list, [objA.id, dup.duplicatedIds[0]]);
    expect(list.map((o) => o.id)).toEqual([objB.id, objExt.id]);

    // Pincel por casillas de Suelos (Nivel 3)
    const floorRef = { folderId: 'pack_fa', relativePath: 'textures/patterns/wood.png', name: 'Wood' };
    let tiles = paintFloorTileAtCell([], 2, 3, 30, 20, floorRef, { scale: 1, rotationDeg: 0, opacity: 1 });
    tiles = paintFloorTileAtCell(tiles, 3, 3, 30, 20, floorRef);
    tiles = paintFloorTileAtCell(tiles, 2, 3, 30, 20, floorRef, { rotationDeg: 90 }); // reemplaza misma casilla sin duplicar
    expect(tiles).toHaveLength(2);
    expect(tiles.find((t) => t.col === 2 && t.row === 3)?.rotationDeg).toBe(90);
    // Fuera de rango se ignora
    tiles = paintFloorTileAtCell(tiles, -1, 0, 30, 20, floorRef);
    expect(tiles).toHaveLength(2);
    // Borrar casilla
    tiles = eraseFloorTileAtCell(tiles, 2, 3);
    expect(tiles).toHaveLength(1);
    expect(tiles[0]).toMatchObject({ col: 3, row: 3 });
  });

  it('5. Orden de dibujado por nivel: terreno → atrezzo exterior → suelos → paredes y puertas → atrezzo interior → caminos', () => {
    expect(CANVAS_DRAW_LAYER_ORDER).toEqual([
      'terrain',
      'exterior_objects',
      'floors',
      'walls_and_portals',
      'interior_objects',
      'paths'
    ]);

    const canvasSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/ui/mapEditor/MapEditorCanvas.tsx'),
      'utf8'
    );
    const idxTerrain = canvasSrc.indexOf('world.addChild(terrainLayer)');
    const idxExtObj = canvasSrc.indexOf('world.addChild(exteriorObjectsLayer)');
    const idxFloorTiles = canvasSrc.indexOf('world.addChild(floorTilesLayer)');
    const idxPatterns = canvasSrc.indexOf('world.addChild(patternsLayer)');
    const idxWalls = canvasSrc.indexOf('world.addChild(wallsLayer)');
    const idxPortals = canvasSrc.indexOf('world.addChild(portalsLayer)');
    const idxIntObj = canvasSrc.indexOf('world.addChild(interiorObjectsLayer)');
    const idxPaths = canvasSrc.indexOf('world.addChild(pathsLayer)');

    expect(idxTerrain).toBeGreaterThan(-1);
    expect(idxTerrain).toBeLessThan(idxExtObj);
    expect(idxExtObj).toBeLessThan(idxFloorTiles);
    expect(idxFloorTiles).toBeLessThan(idxPatterns);
    expect(idxPatterns).toBeLessThan(idxWalls);
    expect(idxWalls).toBeLessThan(idxPortals);
    expect(idxPortals).toBeLessThan(idxIntObj);
    expect(idxIntObj).toBeLessThan(idxPaths);
  });

  it('6. Guía de primeros pasos progresiva en mapa vacío y cierre definitivo', async () => {
    const doc = await createAndSaveEditorMap({ name: 'Mapa vacío guía' });

    // Paso 1: mapa vacío -> sugiere nivel 1 con el texto exacto
    const step1 = computeFirstStepsGuide(doc, false);
    expect(step1?.visible).toBe(true);
    expect(step1?.suggestedLevel).toBe(1);
    expect(step1?.message).toContain('Empieza por el nivel 1: elige un terreno base y pulsa Rellenar todo');

    // Al elegir terreno base -> avanza al paso 2 (nivel 2 / 3)
    doc.terrain.slots[0].assetRef = { folderId: 'f1', relativePath: 'textures/terrain/grass.webp' };
    const step2 = computeFirstStepsGuide(doc, false);
    expect(step2?.suggestedLevel).toBe(2);

    // Al cerrar la guía -> nunca vuelve a salir
    expect(computeFirstStepsGuide(doc, true)).toBeNull();
  });

  it('7. Persistencia en Dexie (editorMaps), Deshacer/Rehacer, detección de carpetas y cero subidas a Supabase', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const mapDoc = await createAndSaveEditorMap({ name: 'Bosque y taberna' });
    const history = new EditorHistoryStack(20);

    const treeRef = { folderId: 'pack_fa', relativePath: 'textures/objects/tree.png', name: 'Tree' };
    const floorRef = { folderId: 'pack_fa', relativePath: 'textures/patterns/stone.png', name: 'Stone' };

    const takeSnap = () => ({
      terrain: mapDoc.terrain,
      floorPatterns: mapDoc.floorPatterns,
      floorTiles: mapDoc.floorTiles || [],
      paths: mapDoc.paths || [],
      walls: mapDoc.walls || [],
      caves: mapDoc.caves,
      portals: mapDoc.portals || [],
      objects: mapDoc.objects || []
    });

    // Guardar estado inicial en historial y añadir 1 objeto + 1 casilla de suelo
    history.push(takeSnap());
    const treeObj = createSingleObjectInstance(
      { x: 400, y: 500 },
      'exterior',
      { ...DEFAULT_OBJECT_BRUSH_SETTINGS, selectedAssetRefs: [treeRef] },
      0
    )!;
    mapDoc.objects = [treeObj];
    mapDoc.floorTiles = paintFloorTileAtCell([], 4, 5, mapDoc.cols, mapDoc.rows, floorRef);
    await saveEditorMap(mapDoc);

    // Recuperar desde Dexie y duplicar
    const reopened = await getEditorMap(mapDoc.id);
    expect(reopened?.objects).toHaveLength(1);
    expect(reopened?.objects?.[0].assetRef.relativePath).toBe('textures/objects/tree.png');
    expect(reopened?.floorTiles).toHaveLength(1);
    expect(reopened?.floorTiles?.[0]).toMatchObject({ col: 4, row: 5 });

    const copy = await duplicateEditorMap(mapDoc.id);
    expect(copy?.objects).toHaveLength(1);
    expect(copy?.floorTiles).toHaveLength(1);

    // Detección de carpetas bloqueadas incluye objects y floorTiles
    const blocked = detectBlockedFoldersForEditor(reopened!, [], {
      pack_fa: { id: 'pack_fa', name: 'FA Pack', permission: 'prompt' }
    });
    expect(blocked.map((b) => b.id)).toEqual(['pack_fa']);

    // Deshacer y Rehacer restauran objects y floorTiles
    const afterUndo = history.undo(takeSnap())!;
    expect(afterUndo.objects).toHaveLength(0);
    expect(afterUndo.floorTiles).toHaveLength(0);

    const afterRedo = history.redo(afterUndo)!;
    expect(afterRedo.objects).toHaveLength(1);
    expect(afterRedo.floorTiles).toHaveLength(1);

    // Aislamiento estricto: ningún archivo nuevo del rediseño importa Supabase ni hace fetch
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();

    const newFiles = [
      'src/modules/mapEditor/editorLevels.ts',
      'src/modules/mapEditor/objectBrushEngine.ts',
      'src/ui/mapEditor/EditorLevelRail.tsx',
      'src/ui/mapEditor/ContextualAssetGrid.tsx',
      'src/ui/mapEditor/ObjectBrushPanelSection.tsx',
      'src/ui/mapEditor/MapEditorToolsPanel.tsx'
    ];
    for (const rel of newFiles) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(content).not.toMatch(/supabase|cloudSync|uploadAsset|db\.assets/);
    }
  });
});
