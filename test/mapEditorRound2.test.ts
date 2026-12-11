import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../src/db/dexie';
import {
  advanceLiveObjectScatterStroke,
  computePlaceRotationAngle,
  createPlacedObjectInstance,
  DEFAULT_OBJECT_BRUSH_SETTINGS,
  ObjectBrushSettings,
  setObjectRotation,
  startLiveObjectScatterStroke
} from '../src/modules/mapEditor/objectBrushEngine';
import {
  applyFloorBrushStamp,
  applyFloorBrushStroke,
  createEmptyFloorBrushData,
  ensureFloorBrushLayer,
  hasPaintedFloorBrushPixels
} from '../src/modules/mapEditor/floorBrushEngine';
import { createRoomFloorAndWalls } from '../src/modules/mapEditor/roomBuilderEngine';
import { createRectanglePoints } from '../src/modules/mapEditor/floorPatternHelpers';
import { buildWallsFromObjectAlpha } from '../src/modules/mapEditor/objectAutoWallEngine';
import {
  createEditorPortalShape,
  snapPortalToNearestWall,
  syncWallsSolidSegmentsWithPortals
} from '../src/modules/mapEditor/wallAndPortalEngine';
import {
  computeMapContentBoundsCells,
  cropEditorMapToContent,
  MAP_SIZE_PRESETS,
  resizeEditorMapBySides
} from '../src/modules/mapEditor/mapResizeEngine';
import {
  createAndSaveEditorMap,
  getEditorMap,
  saveEditorMap
} from '../src/modules/mapEditor/editorMapStorage';
import { EditorHistoryStack } from '../src/modules/mapEditor/editorHistory';
import { getLevelDefinition } from '../src/modules/mapEditor/editorLevels';
import type { EditorObjectInstance } from '../src/types/mapEditor';

function createDeterministicRng(seed = 98765): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/**
 * Crea una imagen RGBA sintética con un rectángulo opaco en el centro (edificio de prueba)
 * y fondo transparente alrededor.
 */
function makeBuildingRgbaImage(
  width: number,
  height: number,
  box: { x0: number; y0: number; x1: number; y1: number }
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = box.y0; y < box.y1; y++) {
    for (let x = box.x0; x < box.x1; x++) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const off = (y * width + x) * 4;
      rgba[off] = 160;
      rgba[off + 1] = 120;
      rgba[off + 2] = 90;
      rgba[off + 3] = 255;
    }
  }
  return rgba;
}

describe('Editor de Mapas — Ronda 2 (siembra en vivo, Colocar, pincel de suelos, Habitación, paredes por alfa, caminos en vivo y tamaño)', () => {
  beforeEach(async () => {
    await db.editorMaps.clear();
  });

  afterEach(async () => {
    await db.editorMaps.clear();
  });

  it('1. Pincel de objetos en tiempo real: los objetos aparecen durante el arrastre ANTES de soltar, sin línea guía verde, en 1 solo paso de deshacer', () => {
    const settings: ObjectBrushSettings = {
      ...DEFAULT_OBJECT_BRUSH_SETTINGS,
      selectedAssetRefs: [
        { folderId: 'fa', relativePath: 'textures/objects/tree_a.png', name: 'Tree A' },
        { folderId: 'fa', relativePath: 'textures/objects/rock_a.png', name: 'Rock A' }
      ],
      density: 1.4,
      minSpacingPx: 120
    };
    const rng = createDeterministicRng(101);
    const history = new EditorHistoryStack(20);
    const doc = {
      terrain: { slots: [], maskWidth: 240, maskHeight: 160, blendMaps: {} },
      floorPatterns: [],
      objects: [] as EditorObjectInstance[]
    };

    // Un único paso de deshacer antes de iniciar el trazo
    history.push({ terrain: doc.terrain, floorPatterns: [], objects: [] });

    // Al pulsar (pointerDown) ya aparece el primer objeto inmediatamente
    const started = startLiveObjectScatterStroke({ x: 200, y: 300 }, 'exterior', settings, doc.objects, {
      rng
    });
    expect(started.created).toHaveLength(1);
    let liveObjects = [...doc.objects, ...started.created];

    // Durante el arrastre (pointerMove) los objetos van apareciendo antes de soltar
    const step1 = advanceLiveObjectScatterStroke(
      started.state,
      { x: 520, y: 300 },
      'exterior',
      settings,
      liveObjects,
      { rng }
    );
    expect(step1.length).toBeGreaterThanOrEqual(1);
    liveObjects = [...liveObjects, ...step1];

    const step2 = advanceLiveObjectScatterStroke(
      started.state,
      { x: 960, y: 300 },
      'exterior',
      settings,
      liveObjects,
      { rng }
    );
    expect(step2.length).toBeGreaterThanOrEqual(1);
    liveObjects = [...liveObjects, ...step2];

    // Todos respetan la separación mínima
    for (let i = 0; i < liveObjects.length; i++) {
      for (let j = i + 1; j < liveObjects.length; j++) {
        const d = Math.hypot(liveObjects[i].x - liveObjects[j].x, liveObjects[i].y - liveObjects[j].y);
        expect(d).toBeGreaterThanOrEqual(settings.minSpacingPx - 1e-3);
      }
    }

    // 1 solo Ctrl+Z deshace todo el trazo de golpe
    expect(history.getUndoCount()).toBe(1);
    const undone = history.undo({ terrain: doc.terrain, floorPatterns: [], objects: liveObjects })!;
    expect(undone.objects).toHaveLength(0);

    // En MapEditorCanvas no se dibuja ninguna línea guía verde en el trazo de objetos
    const canvasSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/ui/mapEditor/MapEditorCanvas.tsx'),
      'utf8'
    );
    expect(canvasSrc).toContain('startLiveObjectScatterStroke');
    expect(canvasSrc).toContain('advanceLiveObjectScatterStroke');
    expect(canvasSrc).not.toContain('objectStrokeRef.current.points');
  });

  it('2. Nivel 5 (Interior) arranca en modo "Colocar": 1 clic pone 1 pieza y arrastrar la gira sin sembrar más; Nivel 2 sigue en "Sembrar"', () => {
    expect(getLevelDefinition(2).defaultTool).toBe('object_brush');
    expect(getLevelDefinition(5).defaultTool).toBe('object_place');

    const settings: ObjectBrushSettings = {
      ...DEFAULT_OBJECT_BRUSH_SETTINGS,
      selectedAssetRefs: [
        { folderId: 'fa', relativePath: 'textures/objects/table.png', name: 'Table' }
      ],
      baseScale: 1.25,
      randomRotation: true, // en modo Colocar debe ignorarse al colocar
      sizeVariationPct: 40
    };

    const placed = createPlacedObjectInstance({ x: 512, y: 512 }, 'interior', settings, 0)!;
    expect(placed).not.toBeNull();
    expect(placed.layer).toBe('interior');
    expect(placed.scale).toBeCloseTo(1.25, 6);
    expect(placed.rotationRad).toBe(0);
    expect(placed.flipX).toBe(false);

    // Al arrastrar hacia abajo desde el punto de colocación -> gira a +90° (PI/2) sin crear nuevas piezas
    const angle = computePlaceRotationAngle({ x: 512, y: 512 }, { x: 512, y: 700 });
    expect(angle).toBeCloseTo(Math.PI / 2, 5);

    const rotatedList = setObjectRotation([placed], placed.id, angle);
    expect(rotatedList).toHaveLength(1);
    expect(rotatedList[0].rotationRad).toBeCloseTo(Math.PI / 2, 5);
  });

  it('3. Nivel 3 (Suelos): herramienta principal Pincel libre con bordes suaves, mezcla entre texturas y borrado; preview de rectángulo con textura', () => {
    expect(getLevelDefinition(3).defaultTool).toBe('floor_brush');

    const fb = createEmptyFloorBrushData(10, 10);
    expect(hasPaintedFloorBrushPixels(fb)).toBe(false);

    const woodRef = { folderId: 'fa', relativePath: 'textures/patterns/wood.webp', name: 'Wood' };
    const stoneRef = { folderId: 'fa', relativePath: 'textures/patterns/stone.webp', name: 'Stone' };

    const woodIdx = ensureFloorBrushLayer(fb, woodRef, 1);
    const dirtyPaint = applyFloorBrushStroke(fb, {
      x0: 40,
      y0: 40,
      x1: 80,
      y1: 40,
      radiusMaskPx: 14,
      layerIndex: woodIdx,
      hardness: 0.35,
      opacity: 0.9,
      mode: 'paint'
    });
    expect(dirtyPaint).not.toBeNull();
    expect(hasPaintedFloorBrushPixels(fb)).toBe(true);

    const centerIdx = 40 * fb.maskWidth + 60;
    const edgeIdx = (40 + 11) * fb.maskWidth + 60; // perpendicular al trazo horizontal y=40
    // Borde suave: el centro tiene más peso que el borde exterior
    expect(fb.layers[woodIdx].mask[centerIdx]).toBeGreaterThan(fb.layers[woodIdx].mask[edgeIdx]);
    expect(fb.layers[woodIdx].mask[edgeIdx]).toBeGreaterThan(0);

    // Pintar piedra encima reemplaza suavemente la madera en el centro
    const stoneIdx = ensureFloorBrushLayer(fb, stoneRef, 1);
    applyFloorBrushStamp(fb, {
      cx: 60,
      cy: 40,
      radiusMaskPx: 12,
      layerIndex: stoneIdx,
      hardness: 0.5,
      opacity: 1,
      mode: 'paint'
    });
    expect(fb.layers[stoneIdx].mask[centerIdx]).toBe(255);
    expect(fb.layers[woodIdx].mask[centerIdx]).toBe(0);

    // Clic derecho / goma borra todas las capas de suelo dejando ver el terreno/fondo inferior
    applyFloorBrushStamp(fb, {
      cx: 60,
      cy: 40,
      radiusMaskPx: 14,
      layerIndex: -1,
      hardness: 0.8,
      opacity: 1,
      mode: 'erase'
    });
    expect(fb.layers[stoneIdx].mask[centerIdx]).toBe(0);
    expect(fb.layers[woodIdx].mask[centerIdx]).toBe(0);

    // Verificar preview texturizado de rectángulo en MapEditorCanvas
    const canvasSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/ui/mapEditor/MapEditorCanvas.tsx'),
      'utf8'
    );
    expect(canvasSrc).toContain('PatternLivePreviewLayer');
    expect(canvasSrc).toContain('drewTexturedPreview');
  });

  it('4. Herramienta "Habitación" en Nivel 4: crea de golpe suelo + 4 paredes cerradas con segmentos sólidos de visión', () => {
    const rectPts = createRectanglePoints(256, 256, 1024, 768);
    const floorRef = { folderId: 'fa', relativePath: 'textures/patterns/planks.webp', name: 'Planks' };
    const wallRef = { folderId: 'fa', relativePath: 'textures/walls/stone.webp', name: 'Stone Wall' };

    const built = createRoomFloorAndWalls({
      kind: 'rectangle',
      points: rectPts,
      floorAssetRef: floorRef,
      wallAssetRef: wallRef,
      wallThicknessPx: 48,
      wallCastShadow: true
    });

    expect(built).not.toBeNull();
    expect(built!.floorPattern).not.toBeNull();
    expect(built!.floorPattern!.kind).toBe('rectangle');
    expect(built!.floorPattern!.points).toHaveLength(4);
    expect(built!.floorPattern!.assetRef.relativePath).toBe('textures/patterns/planks.webp');

    // 4 paredes cerradas alrededor bloqueando visión
    expect(built!.wall.closed).toBe(true);
    expect(built!.wall.points).toHaveLength(4);
    expect(built!.wall.solidSegments).toHaveLength(4);
    expect(built!.wall.assetRef.relativePath).toBe('textures/walls/stone.webp');

    // También funciona con polígono de 5 vértices (sala en L / pentagonal)
    const polyBuilt = createRoomFloorAndWalls({
      kind: 'polygon',
      points: [
        { x: 0, y: 0 },
        { x: 512, y: 0 },
        { x: 512, y: 256 },
        { x: 256, y: 512 },
        { x: 0, y: 512 }
      ],
      floorAssetRef: floorRef,
      wallAssetRef: wallRef
    });
    expect(polyBuilt?.wall.closed).toBe(true);
    expect(polyBuilt?.wall.solidSegments).toHaveLength(5);
  });

  it('5. PRIORIDAD — "Crear paredes alrededor" desde el canal alfa: aplica posición/escala/giro, queda editable y una puerta encima abre el hueco', () => {
    // Imagen 64×64 con un edificio opaco de 40×24 en el centro ([12..52] × [20..44])
    const imgW = 64;
    const imgH = 64;
    const rgba = makeBuildingRgbaImage(imgW, imgH, { x0: 12, y0: 20, x1: 52, y1: 44 });

    // Objeto edificio situado en (1000, 800), base 512×512, escala 1.5 (display 768×768), rotado 90°
    const buildingObj: EditorObjectInstance = {
      id: 'obj_house_1',
      layer: 'exterior',
      assetRef: { folderId: 'fa', relativePath: 'textures/objects/tavern_building.png', name: 'Tavern' },
      x: 1000,
      y: 800,
      baseWidthPx: 512,
      baseHeightPx: 512,
      scale: 1.5,
      rotationRad: Math.PI / 2, // 90°: el lado largo (40/64 * 768 = 480 px) pasa a vertical, y el corto (24/64 * 768 = 288 px) a horizontal!
      flipX: false,
      flipY: false,
      castShadow: true,
      opacity: 1,
      zIndex: 0
    };

    const generated = buildWallsFromObjectAlpha({
      object: buildingObj,
      rgbaData: rgba,
      imageWidth: imgW,
      imageHeight: imgH,
      wallAssetRef: { folderId: 'fa', relativePath: 'textures/walls/brick.webp', name: 'Brick' }
    });

    expect(generated.length).toBe(1);
    const autoWall = generated[0];
    expect(autoWall.closed).toBe(true);
    // Douglas-Peucker simplifica el rectángulo a pocos vértices limpios (cerca de 4..8, nunca decenas)
    expect(autoWall.points.length).toBeGreaterThanOrEqual(4);
    expect(autoWall.points.length).toBeLessThanOrEqual(10);
    expect((autoWall.solidSegments || []).length).toBeGreaterThanOrEqual(4);

    // Comprobar que posición, escala y rotación de 90° se aplicaron correctamente
    const xs = autoWall.points.map((p) => p.x);
    const ys = autoWall.points.map((p) => p.y);
    const spanX = Math.max(...xs) - Math.min(...xs);
    const spanY = Math.max(...ys) - Math.min(...ys);
    const centerX = (Math.max(...xs) + Math.min(...xs)) / 2;
    const centerY = (Math.max(...ys) + Math.min(...ys)) / 2;

    expect(centerX).toBeCloseTo(1000, -1);
    expect(centerY).toBeCloseTo(800, -1);
    // Tras girar 90°, spanY (~480 px) > spanX (~288 px)
    expect(spanY).toBeGreaterThan(430);
    expect(spanY).toBeLessThan(530);
    expect(spanX).toBeGreaterThan(240);
    expect(spanX).toBeLessThan(340);

    // Poner una puerta encima de una de las paredes generadas -> se imanta y abre el hueco en solidSegments
    const initialSolidLen = (autoWall.solidSegments || []).reduce(
      (sum, s) => sum + Math.hypot(s.p2.x - s.p1.x, s.p2.y - s.p1.y),
      0
    );
    const snap = snapPortalToNearestWall(generated, 1000 - spanX / 2, 800, 120, 100);
    expect(snap).not.toBeNull();
    expect(snap!.wallId).toBe(autoWall.id);

    const door = createEditorPortalShape({
      snap: snap!,
      assetRef: { folderId: 'fa', relativePath: 'textures/portals/door.png', name: 'Door' },
      widthPx: 120,
      kind: 'door',
      isOpen: false
    });
    const syncedWalls = syncWallsSolidSegmentsWithPortals(generated, [door]);
    const cutSolidLen = (syncedWalls[0].solidSegments || []).reduce(
      (sum, s) => sum + Math.hypot(s.p2.x - s.p1.x, s.p2.y - s.p1.y),
      0
    );
    // El hueco abierto reduce la longitud sólida aproximadamente en el ancho de la puerta (120 px)
    expect(initialSolidLen - cutSolidLen).toBeGreaterThan(95);
    expect(initialSolidLen - cutSolidLen).toBeLessThan(145);
  });

  it('6. Presets de Nuevo mapa, fondo Vacío (negro), redimensionado por lados sin desplazar contenido y Recortar al contenido (1 casilla de margen)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    // Presets exactos: Casa 15×10, Mazmorra 28×18 (vacío negro), Exterior 30×20
    expect(MAP_SIZE_PRESETS.map((p) => [p.label, p.cols, p.rows, p.voidBackground])).toEqual([
      ['Casa', 15, 10, false],
      ['Mazmorra', 28, 18, true],
      ['Exterior', 30, 20, false]
    ]);

    const doc = await createAndSaveEditorMap({
      name: 'Mazmorra prueba',
      cols: 20,
      rows: 16,
      pixelsPerGrid: 256,
      voidBackground: true
    });
    expect(doc.voidBackground).toBe(true);

    // Colocar contenido en casillas [5..8] × [4..7]
    const ppg = doc.pixelsPerGrid;
    const room = createRoomFloorAndWalls({
      kind: 'rectangle',
      points: createRectanglePoints(5 * ppg, 4 * ppg, 9 * ppg, 8 * ppg),
      floorAssetRef: { folderId: 'fa', relativePath: 'textures/patterns/stone.webp' },
      wallAssetRef: { folderId: 'fa', relativePath: 'textures/walls/dungeon.webp' }
    })!;
    doc.floorPatterns = [room.floorPattern!];
    doc.walls = [room.wall];
    doc.objects = [
      {
        id: 'obj_chest',
        layer: 'interior',
        assetRef: { folderId: 'fa', relativePath: 'textures/objects/chest.png' },
        x: 7 * ppg,
        y: 6 * ppg,
        baseWidthPx: 128,
        baseHeightPx: 128,
        scale: 1,
        rotationRad: 0,
        flipX: false,
        flipY: false,
        castShadow: true,
        opacity: 1,
        zIndex: 0
      }
    ];

    // Pintar también en floorBrush dentro de la casilla (6, 5)
    const fb = doc.floorBrush!;
    const layerIdx = ensureFloorBrushLayer(fb, {
      folderId: 'fa',
      relativePath: 'textures/patterns/stone.webp'
    });
    const oldMx = Math.floor(((6.5) / doc.cols) * fb.maskWidth);
    const oldMy = Math.floor(((5.5) / doc.rows) * fb.maskHeight);
    applyFloorBrushStamp(fb, {
      cx: oldMx,
      cy: oldMy,
      radiusMaskPx: 8,
      layerIndex: layerIdx,
      hardness: 1,
      opacity: 1,
      mode: 'paint'
    });

    // 6a. Añadir +3 casillas a la izquierda y +2 arriba -> todo se desplaza exactamente (+3*ppg, +2*ppg)
    //     sin alterar distancias relativas entre pared, suelo, objeto y trazo del pincel
    const expanded = resizeEditorMapBySides(doc, { left: 3, top: 2, right: 1, bottom: 0 });
    expect(expanded.cols).toBe(24);
    expect(expanded.rows).toBe(18);
    expect(expanded.objects![0].x).toBe(10 * ppg);
    expect(expanded.objects![0].y).toBe(8 * ppg);
    expect(expanded.walls![0].points[0]).toEqual({ x: 8 * ppg, y: 6 * ppg });
    // La distancia entre el objeto y la esquina de la pared sigue siendo idéntica
    expect(expanded.objects![0].x - expanded.walls![0].points[0].x).toBe(2 * ppg);
    expect(expanded.objects![0].y - expanded.walls![0].points[0].y).toBe(2 * ppg);

    // El píxel pintado en floorBrush ahora está en la casilla (6+3, 5+2) = (9, 7)
    const expFb = expanded.floorBrush!;
    const newMx = Math.floor((9.5 / expanded.cols) * expFb.maskWidth);
    const newMy = Math.floor((7.5 / expanded.rows) * expFb.maskHeight);
    expect(expFb.layers[0].mask[newMy * expFb.maskWidth + newMx]).toBeGreaterThan(200);

    // 6b. Recortar al contenido con 1 casilla de margen
    const bounds = computeMapContentBoundsCells(expanded);
    expect(bounds).toEqual({ minCol: 8, minRow: 6, maxCol: 11, maxRow: 9 });

    const cropped = cropEditorMapToContent(expanded, 1)!;
    expect(cropped).not.toBeNull();
    // Contenido ocupa 4×4 casillas ([8..11]×[6..9]) + 1 casilla de margen por lado = 6×6 casillas
    expect(cropped.cols).toBe(6);
    expect(cropped.rows).toBe(6);
    // La esquina superior izquierda de la sala queda exactamente en la casilla (1, 1) (1 casilla de margen)
    expect(cropped.walls![0].points[0]).toEqual({ x: 1 * ppg, y: 1 * ppg });
    expect(cropped.objects![0].x).toBe(3 * ppg);
    expect(cropped.objects![0].y).toBe(3 * ppg);

    // Persistencia en Dexie con voidBackground y floorBrush intactos
    await saveEditorMap(cropped);
    const reloaded = await getEditorMap(cropped.id);
    expect(reloaded?.cols).toBe(6);
    expect(reloaded?.rows).toBe(6);
    expect(reloaded?.voidBackground).toBe(true);
    expect(hasPaintedFloorBrushPixels(reloaded?.floorBrush)).toBe(true);

    // Cero llamadas a red / Supabase
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();

    const newModules = [
      'src/modules/mapEditor/floorBrushEngine.ts',
      'src/modules/mapEditor/roomBuilderEngine.ts',
      'src/modules/mapEditor/objectAutoWallEngine.ts',
      'src/modules/mapEditor/mapResizeEngine.ts'
    ];
    for (const rel of newModules) {
      const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(src).not.toMatch(/supabase|cloudSync|uploadAsset|db\.assets/);
    }
  });
});
