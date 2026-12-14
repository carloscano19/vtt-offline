import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../src/db/dexie';
import {
  applyCalibrationToEditorMap,
  buildRoofsFromWandContours,
  buildWallsFromWandContours,
  computeGridCalibrationFromRect,
  extractWandWorldContours,
  fillRoomUntilWalls,
  floodFillColorSimilarity,
  nudgeBaseImageGridOffset,
  WAND_ESCAPED_WARNING_TEXT
} from '../src/modules/mapEditor/imageMapEngine';
import {
  expandSearchTokenWithSynonyms,
  searchGlobalEditorCatalog
} from '../src/modules/mapEditor/globalEditorSearch';
import type { EditorAssetRecord } from '../src/db/dexie';
import {
  applyLiquidBrushStamp,
  createEmptyLiquidData,
  LIQUID_MASK_PX_PER_CELL,
  renderLiquidToRgba
} from '../src/modules/mapEditor/liquidEngine';
import {
  buildEditorElementsByLayer,
  clearAllElementsInGroup,
  deleteUniversalElementFromMap,
  extractLiquidBlobComponents,
  getElementBoundsInMap,
  hitTestUniversalElement,
  translateUniversalElement
} from '../src/modules/mapEditor/editorElementsEngine';
import {
  createAndSaveEditorMap,
  getEditorMap
} from '../src/modules/mapEditor/editorMapStorage';
import {
  DEFAULT_LAYER_VISIBILITY,
  EDITOR_LAYERS_LIST,
  createPolygonRoofZone,
  getEditorLayersForMap
} from '../src/modules/mapEditor/roofAndLayersEngine';
import {
  createEditorPortalShape,
  createEditorWallShape,
  snapPortalToNearestWall,
  syncWallsSolidSegmentsWithPortals
} from '../src/modules/mapEditor/wallAndPortalEngine';
import { createEditorPathShape } from '../src/modules/mapEditor/pathSplineEngine';
import { createEditorLight } from '../src/modules/mapEditor/lightEngine';
import {
  createPlacedObjectInstance,
  DEFAULT_OBJECT_BRUSH_SETTINGS
} from '../src/modules/mapEditor/objectBrushEngine';

describe('Editor de Mapas — Ronda 5 (Mapa desde imagen, Calibración, Varita, Agua nítida Dungeondraft, Lista de elementos y Seleccionar universal)', () => {
  beforeEach(async () => {
    await db.editorMaps.clear();
  });

  afterEach(async () => {
    await db.editorMaps.clear();
  });

  it('1. Calibración de cuadrícula sobre imagen sintética con rejilla: calcula px/casilla, desplazamiento exacto, cols×rows y ajuste fino con flechas', async () => {
    // Imagen sintética de 1030×825 px cuya cuadrícula dibujada tiene paso real de 100 px/casilla
    // y empieza desplazada en (x = 30, y = 25): líneas verticales en 30, 130, 230, 330, 430, 530…
    // y horizontales en 25, 125, 225, 325, 425…
    const fakeBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    const created = await createAndSaveEditorMap({
      name: 'Mapa desde imagen',
      cols: 12,
      rows: 10,
      pixelsPerGrid: 256,
      baseImage: {
        blob: fakeBlob,
        mimeType: 'image/png',
        fileName: 'taberna_rejilla.png',
        naturalWidth: 1030,
        naturalHeight: 825,
        offsetX: 0,
        offsetY: 0
      }
    });

    const loaded = await getEditorMap(created.id);
    expect(loaded?.baseImage?.fileName).toBe('taberna_rejilla.png');
    expect(loaded?.baseImage?.naturalWidth).toBe(1030);

    // El panel de Capas incluye la capa base "Imagen" cuando el mapa tiene baseImage, sin romper EDITOR_LAYERS_LIST
    expect(EDITOR_LAYERS_LIST).toHaveLength(6);
    const layersWithImg = getEditorLayersForMap(true);
    expect(layersWithImg[0].key).toBe('image');
    expect(layersWithImg[0].label).toBe('Imagen');
    expect(getEditorLayersForMap(false).some((l) => l.key === 'image')).toBe(false);

    // El usuario arrastra un rectángulo sobre 4×3 casillas de la imagen: de (130, 125) a (530, 425)
    const calib = computeGridCalibrationFromRect({
      rect: { x0: 130, y0: 125, x1: 530, y1: 425 },
      cellCols: 4,
      cellRows: 3,
      imageWidth: 1030,
      imageHeight: 825,
      currentOffsetX: 0,
      currentOffsetY: 0
    });

    expect(calib.pixelsPerGrid).toBe(100);
    // Con offset normalizado en (-px/2, px/2]: offsetX = -30 y offsetY = -25 (sin franja vacía a la izquierda/arriba)
    // Cada línea dibujada (30 + 100*k, 25 + 100*m) cae exactamente en (100*k, 100*m):
    expect(calib.offsetX).toBe(-30);
    expect(calib.offsetY).toBe(-25);
    expect((30 + calib.offsetX) % calib.pixelsPerGrid).toBe(0);
    expect((25 + calib.offsetY) % calib.pixelsPerGrid).toBe(0);
    expect(calib.cols).toBe(10); // round(1030 / 100) = 10
    expect(calib.rows).toBe(8); // round(825 / 100) = 8

    // Si había una pared trazada sobre la imagen antes de calibrar, se desplaza junto con la imagen
    const preWall = createEditorWallShape({
      points: [
        { x: 130, y: 125 },
        { x: 330, y: 125 }
      ],
      closed: false,
      assetRef: { folderId: '', relativePath: '' },
      thicknessPx: 20,
      castShadow: false,
      opacity: 0.8,
      zIndex: 0
    });
    const calibratedDoc = applyCalibrationToEditorMap(
      { ...created, walls: [preWall] },
      calib
    );
    expect(calibratedDoc.pixelsPerGrid).toBe(100);
    expect(calibratedDoc.cols).toBe(10);
    expect(calibratedDoc.rows).toBe(8);
    expect(calibratedDoc.baseImage?.offsetX).toBe(-30);
    expect(calibratedDoc.baseImage?.offsetY).toBe(-25);
    expect(calibratedDoc.walls[0].points[0]).toEqual({ x: 100, y: 100 });

    // Ajuste fino con flechas (+3 px en X, -2 px en Y)
    const nudged = nudgeBaseImageGridOffset({
      offsetX: calibratedDoc.baseImage!.offsetX,
      offsetY: calibratedDoc.baseImage!.offsetY,
      dx: 3,
      dy: -2,
      imageWidth: 1030,
      imageHeight: 825,
      pixelsPerGrid: 100
    });
    expect(nudged.offsetX).toBe(-27);
    expect(nudged.offsetY).toBe(-27);

    // Caso real mapa de Gemini: 2576×1449 con rejilla real 32×18 (80,5 px/casilla).
    // Rectángulo arrastrado sobre 24×12 casillas con ligera imprecisión humana (~80,79 px/casilla y borde cerca de 1 casilla)
    const geminiCalib = computeGridCalibrationFromRect({
      rect: {
        x0: 80.78,
        y0: 84.07,
        x1: 80.78 + 24 * 80.79,
        y1: 84.07 + 12 * 80.79
      },
      cellCols: 24,
      cellRows: 12,
      imageWidth: 2576,
      imageHeight: 1449,
      currentOffsetX: 0,
      currentOffsetY: 0
    });
    // 2576 / 80.79 = 31.885 (< 2 % de 32) -> ajusta exactamente a 2576 / 32 = 80.5 px, 32×18 casillas y offset ~0
    expect(geminiCalib.pixelsPerGrid).toBe(80.5);
    expect(geminiCalib.cols).toBe(32);
    expect(geminiCalib.rows).toBe(18);
    expect(Math.abs(geminiCalib.offsetX)).toBeLessThan(2);
    expect(Math.abs(geminiCalib.offsetY)).toBeLessThan(5);
  });

  it('2. Varita de paredes y tejados: genera paredes de visión cerradas alrededor de un rectángulo de color, suma zonas con Shift+clic y admite puertas y tejados', () => {
    // Imagen sintética 200×160 RGBA: fondo oscuro [24, 28, 36] y dos salas claras [226, 212, 184]
    // Sala 1: x = 30..89, y = 40..109 (60×70 px)
    // Sala 2: x = 125..169, y = 45..104 (45×60 px)
    const width = 200;
    const height = 160;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const off = (y * width + x) * 4;
        const inRoom1 = x >= 30 && x < 90 && y >= 40 && y < 110;
        const inRoom2 = x >= 125 && x < 170 && y >= 45 && y < 105;
        if (inRoom1 || inRoom2) {
          rgba[off] = 226;
          rgba[off + 1] = 212;
          rgba[off + 2] = 184;
          rgba[off + 3] = 255;
        } else {
          rgba[off] = 24;
          rgba[off + 1] = 28;
          rgba[off + 2] = 36;
          rgba[off + 3] = 255;
        }
      }
    }
    // Mota aislada de 1 px dentro de Sala 1 para comprobar que closePinholes evita micro-agujeros
    const moteOff = (70 * width + 55) * 4;
    rgba[moteOff] = 30;
    rgba[moteOff + 1] = 30;
    rgba[moteOff + 2] = 30;

    // Clic dentro de Sala 1 en (60, 75)
    const fill1 = floodFillColorSimilarity({
      rgbaData: rgba,
      width,
      height,
      seedX: 60,
      seedY: 75,
      tolerance: 28
    });
    expect(fill1.filledPixels).toBe(60 * 70);

    const contours1 = extractWandWorldContours({
      mask: fill1.mask,
      maskWidth: width,
      maskHeight: height,
      imageNaturalWidth: 400, // escala ×2 a coordenadas de mundo -> Sala 1 ocupa [60..180] × [80..220]
      imageNaturalHeight: 320,
      imageOffsetX: 10,
      imageOffsetY: 20
    });
    expect(contours1).toHaveLength(1);

    const walls = buildWallsFromWandContours(contours1, { thicknessPx: 18 });
    expect(walls).toHaveLength(1);
    const roomWall = walls[0];
    expect(roomWall.closed).toBe(true);
    expect(roomWall.points.length).toBeGreaterThanOrEqual(4);
    expect(roomWall.solidSegments.length).toBeGreaterThanOrEqual(4);

    // Verificar que el contorno envuelve con precisión [70..190] × [100..240] (con offset 10, 20)
    const xs = roomWall.points.map((p) => p.x);
    const ys = roomWall.points.map((p) => p.y);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(66);
    expect(Math.min(...xs)).toBeLessThanOrEqual(74);
    expect(Math.max(...xs)).toBeGreaterThanOrEqual(186);
    expect(Math.max(...xs)).toBeLessThanOrEqual(194);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(96);
    expect(Math.min(...ys)).toBeLessThanOrEqual(104);
    expect(Math.max(...ys)).toBeGreaterThanOrEqual(236);
    expect(Math.max(...ys)).toBeLessThanOrEqual(244);

    // Colocar una puerta encima de la pared creada por la varita abre el hueco en solidSegments
    const totalSolidLenBefore = (roomWall.solidSegments || []).reduce(
      (acc, s) => acc + Math.hypot(s.p2.x - s.p1.x, s.p2.y - s.p1.y),
      0
    );
    const snap = snapPortalToNearestWall([roomWall], 130, 100, 40, 60);
    expect(snap).not.toBeNull();
    const door = createEditorPortalShape({
      snap: snap!,
      assetRef: { folderId: '', relativePath: '' },
      widthPx: 40,
      kind: 'door',
      isOpen: false,
      flipped180: false,
      zIndex: 0
    });
    const syncedWalls = syncWallsSolidSegmentsWithPortals([roomWall], [door]);
    const totalSolidLenAfter = (syncedWalls[0].solidSegments || []).reduce(
      (acc, s) => acc + Math.hypot(s.p2.x - s.p1.x, s.p2.y - s.p1.y),
      0
    );
    expect(totalSolidLenAfter).toBeLessThan(totalSolidLenBefore - 30);

    // Shift+clic en Sala 2 (145, 75) suma la segunda zona a la máscara existente
    const fillUnion = floodFillColorSimilarity({
      rgbaData: rgba,
      width,
      height,
      seedX: 145,
      seedY: 75,
      tolerance: 28,
      existingMask: fill1.mask,
      append: true
    });
    expect(fillUnion.filledPixels).toBe(60 * 70 + 45 * 60);

    const contoursUnion = extractWandWorldContours({
      mask: fillUnion.mask,
      maskWidth: width,
      maskHeight: height,
      imageNaturalWidth: 400,
      imageNaturalHeight: 320
    });
    expect(contoursUnion).toHaveLength(2);

    // Crear tejados de esa zona (con color plano o con textura del pack)
    const flatRoofs = buildRoofsFromWandContours(contoursUnion, {
      fillColor: '#7a412e'
    });
    expect(flatRoofs).toHaveLength(2);
    expect(flatRoofs[0].fillColor).toBe('#7a412e');
    expect(flatRoofs[0].contour.length).toBeGreaterThanOrEqual(4);
  });

  it('3. Máscara de agua estilo Dungeondraft: borde nítido (sin difuminado ancho), línea de orilla oscura, franja interior clara (~0,3 casillas) y relleno #3a8fc4 (~85 %)', () => {
    const cols = 10;
    const rows = 8;
    const liq = createEmptyLiquidData(cols, rows);
    expect(liq.maskWidth).toBe(cols * LIQUID_MASK_PX_PER_CELL); // 320
    expect(liq.maskHeight).toBe(rows * LIQUID_MASK_PX_PER_CELL); // 256

    // Pintar una laguna circular de radio 48 px de máscara (1,5 casillas) centrada en (160, 128)
    applyLiquidBrushStamp(liq, {
      cx: 160,
      cy: 128,
      radiusMaskPx: 48,
      liquidType: 'water',
      hardness: 0.5,
      opacity: 1,
      mode: 'paint'
    });

    const rgba = renderLiquidToRgba(liq, undefined, 0, {
      maskPxPerCell: LIQUID_MASK_PX_PER_CELL
    });

    const pixelAt = (x: number, y: number) => {
      const off = (y * liq.maskWidth + x) * 4;
      return {
        r: rgba[off],
        g: rgba[off + 1],
        b: rgba[off + 2],
        a: rgba[off + 3],
        lum: rgba[off] * 0.299 + rgba[off + 1] * 0.587 + rgba[off + 2] * 0.114
      };
    };

    // A) Borde NÍTIDO: fuera del radio (x <= 109) alpha es 0, y la transición de antialiasing dura <= 2 px
    expect(pixelAt(108, 128).a).toBe(0);
    let partialAlphaPixels = 0;
    for (let x = 105; x <= 125; x++) {
      const a = pixelAt(x, 128).a;
      if (a > 0 && a < 200) partialAlphaPixels++;
    }
    expect(partialAlphaPixels).toBeLessThanOrEqual(2);

    // B) Línea oscura de orilla justo en el perímetro interior (alrededor de x = 112..113)
    let darkestOutline = pixelAt(113, 128);
    for (let x = 111; x <= 114; x++) {
      const px = pixelAt(x, 128);
      if (px.a >= 160 && px.lum < darkestOutline.lum) {
        darkestOutline = px;
      }
    }
    expect(darkestOutline.a).toBeGreaterThanOrEqual(160);
    expect(darkestOutline.r).toBeLessThan(55);
    expect(darkestOutline.g).toBeLessThan(95);
    expect(darkestOutline.b).toBeLessThan(125);

    // C) Franja interior más clara de aguas poco profundas (~0,3 casillas = ~9,6 px de máscara -> x = 116..121)
    const shallowPx = pixelAt(118, 128);
    expect(shallowPx.a).toBeGreaterThanOrEqual(210);
    expect(shallowPx.a).toBeLessThanOrEqual(225); // ~85 % de 255 ≈ 217

    // D) Relleno interior plano #3a8fc4 (RGB 58, 143, 196 ± ondas/grano ligero) con opacidad ~85 %
    const deepPx = pixelAt(160, 128);
    expect(deepPx.a).toBeGreaterThanOrEqual(212);
    expect(deepPx.a).toBeLessThanOrEqual(222);
    expect(deepPx.r).toBeGreaterThanOrEqual(48);
    expect(deepPx.r).toBeLessThanOrEqual(95);
    expect(deepPx.g).toBeGreaterThanOrEqual(130);
    expect(deepPx.g).toBeLessThanOrEqual(175);
    expect(deepPx.b).toBeGreaterThanOrEqual(185);
    expect(deepPx.b).toBeLessThanOrEqual(225);

    // La franja poco profunda es claramente más luminosa que el relleno interior y que la línea de orilla
    expect(shallowPx.lum).toBeGreaterThan(deepPx.lum + 22);
    expect(darkestOutline.lum).toBeLessThan(deepPx.lum - 45);

    // Restar con el pincel en modo 'erase' recorta limpiamente la máscara binaria
    applyLiquidBrushStamp(liq, {
      cx: 160,
      cy: 128,
      radiusMaskPx: 14,
      liquidType: 'water',
      hardness: 0.5,
      opacity: 1,
      mode: 'erase'
    });
    const rgbaWithIsland = renderLiquidToRgba(liq, undefined, 0, {
      maskPxPerCell: LIQUID_MASK_PX_PER_CELL
    });
    expect(rgbaWithIsland[(128 * liq.maskWidth + 160) * 4 + 3]).toBe(0);
  });

  it('4. Lista de elementos: agrupa por capa (objetos, caminos, paredes, puertas, líquidos, luces, tejados), calcula bounds para centrar, borra elemento individual y vacía capa', async () => {
    let doc = await createAndSaveEditorMap({
      name: 'Mapa con elementos',
      cols: 12,
      rows: 10,
      pixelsPerGrid: 256
    });

    const extObj = createPlacedObjectInstance(
      { x: 400, y: 400 },
      'exterior',
      {
        ...DEFAULT_OBJECT_BRUSH_SETTINGS,
        selectedAssetRefs: [{ folderId: 'f1', relativePath: 'objects/tree.png', name: 'Pino' }]
      },
      0
    )!;
    const intObj = createPlacedObjectInstance(
      { x: 900, y: 700 },
      'interior',
      {
        ...DEFAULT_OBJECT_BRUSH_SETTINGS,
        selectedAssetRefs: [{ folderId: 'f1', relativePath: 'objects/table.png', name: 'Mesa' }]
      },
      1
    )!;
    const pathItem = createEditorPathShape({
      points: [
        { x: 300, y: 300 },
        { x: 800, y: 300 }
      ],
      assetRef: { folderId: 'f1', relativePath: 'paths/road.png', name: 'Sendero' },
      widthPx: 96,
      scale: 1,
      flipSide: false,
      closed: false,
      opacity: 1,
      zIndex: 0
    });
    const wall = createEditorWallShape({
      points: [
        { x: 500, y: 500 },
        { x: 1100, y: 500 }
      ],
      closed: false,
      assetRef: { folderId: 'f1', relativePath: 'walls/stone.png', name: 'Muro piedra' },
      thicknessPx: 28,
      castShadow: true,
      opacity: 1,
      zIndex: 0
    });
    const snap = snapPortalToNearestWall([wall], 800, 500, 128, 80)!;
    const portal = createEditorPortalShape({
      snap,
      assetRef: { folderId: 'f1', relativePath: 'portals/door.png', name: 'Puerta roble' },
      widthPx: 128,
      kind: 'door',
      isOpen: false,
      flipped180: false,
      zIndex: 0
    });
    const syncedWalls = syncWallsSolidSegmentsWithPortals([wall], [portal]);
    const light = createEditorLight({
      x: 950,
      y: 720,
      color: '#ff9e3d',
      brightRadiusCells: 3,
      dimRadiusCells: 6,
      intensity: 1,
      flicker: true,
      shadows: true
    });
    const roof = createPolygonRoofZone({
      points: [
        { x: 500, y: 500 },
        { x: 1100, y: 500 },
        { x: 1100, y: 900 },
        { x: 500, y: 900 }
      ],
      assetRef: { folderId: '', relativePath: '' },
      fillColor: '#6b3e2e',
      name: 'Tejado posada',
      rotationDeg: 0,
      scale: 1,
      opacity: 1,
      castShadow: true,
      zIndex: 0
    })!;

    // Pintar DOS manchas de agua separadas para que aparezcan como 2 elementos independientes en Líquidos
    const liq = createEmptyLiquidData(doc.cols, doc.rows);
    applyLiquidBrushStamp(liq, {
      cx: 48,
      cy: 48,
      radiusMaskPx: 14,
      liquidType: 'water',
      hardness: 0.5,
      opacity: 1,
      mode: 'paint'
    });
    applyLiquidBrushStamp(liq, {
      cx: 240,
      cy: 180,
      radiusMaskPx: 16,
      liquidType: 'water',
      hardness: 0.5,
      opacity: 1,
      mode: 'paint'
    });

    doc = {
      ...doc,
      objects: [extObj, intObj],
      paths: [pathItem],
      walls: syncedWalls,
      portals: [portal],
      lights: [light],
      roofs: [roof],
      liquid: liq
    };

    const groups = buildEditorElementsByLayer(doc);
    const countByKey = Object.fromEntries(groups.map((g) => [g.key, g.items.length]));
    expect(countByKey).toEqual({
      objects: 2,
      paths: 1,
      walls: 1,
      portals: 1,
      liquids: 2,
      lights: 1,
      roofs: 1
    });

    // Bounds exactos para centrar la vista al hacer clic en un elemento de la lista
    const roofBounds = getElementBoundsInMap(doc, { kind: 'roof', id: roof.id });
    expect(roofBounds?.centerX).toBe(800);
    expect(roofBounds?.centerY).toBe(700);

    // Papelera sobre la 1.ª mancha de agua borra SOLO esa mancha y conserva la 2.ª intacta
    const afterDelBlob1 = deleteUniversalElementFromMap(doc, {
      kind: 'liquid',
      id: 'liquid:water:0'
    });
    expect(extractLiquidBlobComponents(afterDelBlob1)).toHaveLength(1);

    // "Borrar todo de esta capa" sobre Puertas elimina las puertas y recompone la pared anfitriona
    const afterClearPortals = clearAllElementsInGroup(afterDelBlob1, 'portals');
    expect(afterClearPortals.portals).toHaveLength(0);
    expect(afterClearPortals.walls[0].solidSegments).toHaveLength(1);
  });

  it('5. Herramienta Seleccionar universal (tecla V): respeta prioridad por capa más alta, visibilidad de capas, movimiento (incluido líquido) y borrado con Supr', async () => {
    let doc = await createAndSaveEditorMap({
      name: 'Mapa selección universal',
      cols: 10,
      rows: 8,
      pixelsPerGrid: 256
    });

    // Apilamos elementos de TODAS las capas pasando por el mismo punto del mundo (512, 512)
    const pt = { x: 512, y: 512 };
    const liq = createEmptyLiquidData(doc.cols, doc.rows);
    applyLiquidBrushStamp(liq, {
      cx: 64, // (512 / 2560) * 320 = 64
      cy: 64, // (512 / 2048) * 256 = 64
      radiusMaskPx: 16,
      liquidType: 'water',
      hardness: 0.5,
      opacity: 1,
      mode: 'paint'
    });

    const extObj = createPlacedObjectInstance(
      pt,
      'exterior',
      {
        ...DEFAULT_OBJECT_BRUSH_SETTINGS,
        selectedAssetRefs: [{ folderId: 'f1', relativePath: 'objects/rock.png', name: 'Roca' }]
      },
      0
    )!;
    const wall = createEditorWallShape({
      points: [
        { x: 256, y: 512 },
        { x: 768, y: 512 }
      ],
      closed: false,
      assetRef: { folderId: 'f1', relativePath: 'walls/w.png', name: 'Muro' },
      thicknessPx: 28,
      castShadow: false,
      opacity: 1,
      zIndex: 0
    });
    const snap = snapPortalToNearestWall([wall], 512, 512, 128, 60)!;
    const portal = createEditorPortalShape({
      snap,
      assetRef: { folderId: 'f1', relativePath: 'portals/d.png', name: 'Puerta' },
      widthPx: 128,
      kind: 'door',
      isOpen: false,
      flipped180: false,
      zIndex: 0
    });
    const intObj = createPlacedObjectInstance(
      pt,
      'interior',
      {
        ...DEFAULT_OBJECT_BRUSH_SETTINGS,
        selectedAssetRefs: [{ folderId: 'f1', relativePath: 'objects/chest.png', name: 'Cofre' }]
      },
      1
    )!;
    const pathItem = createEditorPathShape({
      points: [
        { x: 256, y: 512 },
        { x: 768, y: 512 }
      ],
      assetRef: { folderId: 'f1', relativePath: 'paths/p.png', name: 'Alfombra' },
      widthPx: 96,
      scale: 1,
      flipSide: false,
      closed: false,
      opacity: 1,
      zIndex: 0
    });
    const roof = createPolygonRoofZone({
      points: [
        { x: 384, y: 384 },
        { x: 640, y: 384 },
        { x: 640, y: 640 },
        { x: 384, y: 640 }
      ],
      assetRef: { folderId: '', relativePath: '' },
      fillColor: '#5c3a28',
      rotationDeg: 0,
      scale: 1,
      opacity: 1,
      castShadow: true,
      zIndex: 0
    })!;
    const light = createEditorLight({
      x: 512,
      y: 512,
      color: '#ffaa44',
      brightRadiusCells: 2,
      dimRadiusCells: 4,
      intensity: 1,
      flicker: false,
      shadows: true
    });

    doc = {
      ...doc,
      liquid: liq,
      objects: [extObj, intObj],
      walls: syncWallsSolidSegmentsWithPortals([wall], [portal]),
      portals: [portal],
      paths: [pathItem],
      roofs: [roof],
      lights: [light]
    };

    // 1. Con todo visible, gana la capa más alta: Luz
    expect(hitTestUniversalElement(doc, 512, 512, 1, DEFAULT_LAYER_VISIBILITY)).toEqual({
      kind: 'light',
      id: light.id
    });

    // 2. Si ocultamos Luces, gana Tejado
    const noLights = { ...DEFAULT_LAYER_VISIBILITY, lights: false };
    expect(hitTestUniversalElement(doc, 512, 512, 1, noLights)).toEqual({
      kind: 'roof',
      id: roof.id
    });

    // 3. Sin Tejado, gana Camino (encima de objetos interiores)
    const noRoofs = { ...noLights, roofs: false };
    expect(hitTestUniversalElement(doc, 512, 512, 1, noRoofs)).toEqual({
      kind: 'path',
      id: pathItem.id
    });

    // 4. Borrando el camino, gana Objeto interior (encima de puertas/paredes)
    const docNoPath = deleteUniversalElementFromMap(doc, { kind: 'path', id: pathItem.id });
    expect(hitTestUniversalElement(docNoPath, 512, 512, 1, noRoofs)).toEqual({
      kind: 'object',
      id: intObj.id
    });

    // 5. Borrando objeto interior, gana Puerta (encima de la pared anfitriona)
    const docNoInt = deleteUniversalElementFromMap(docNoPath, { kind: 'object', id: intObj.id });
    expect(hitTestUniversalElement(docNoInt, 512, 512, 1, noRoofs)).toEqual({
      kind: 'portal',
      id: portal.id
    });

    // 6. Borrando puerta, gana Pared (encima de objetos exteriores)
    const docNoPortal = deleteUniversalElementFromMap(docNoInt, { kind: 'portal', id: portal.id });
    expect(hitTestUniversalElement(docNoPortal, 512, 512, 1, noRoofs)).toEqual({
      kind: 'wall',
      id: wall.id
    });

    // 7. Ocultando Paredes, gana Objeto exterior (encima del líquido)
    const noWalls = { ...noRoofs, walls: false };
    expect(hitTestUniversalElement(docNoPortal, 512, 512, 1, noWalls)).toEqual({
      kind: 'object',
      id: extObj.id
    });

    // 8. Ocultando Objetos, gana la Mancha de líquido
    const noObjects = { ...noWalls, objects: false };
    const liqHit = hitTestUniversalElement(docNoPortal, 512, 512, 1, noObjects);
    expect(liqHit).toEqual({ kind: 'liquid', id: 'liquid:water:0' });

    // Mover la mancha de líquido (+256, +256) traslada su máscara al nuevo centro (768, 768)
    const initialBlob = extractLiquidBlobComponents(docNoPortal)[0];
    const movedLiqDoc = translateUniversalElement(
      docNoPortal,
      liqHit!,
      256,
      256,
      initialBlob
    );
    expect(hitTestUniversalElement(movedLiqDoc, 512, 512, 1, noObjects)).toBeNull();
    expect(hitTestUniversalElement(movedLiqDoc, 768, 768, 1, noObjects)).toEqual({
      kind: 'liquid',
      id: 'liquid:water:0'
    });
  });

  it('6. Layout y aislamiento: encaje al espacio libre con Biblioteca abierta, Primeros pasos sin tapar barra inferior y cero referencias a Supabase', () => {
    const root = process.cwd();
    const canvasSrc = fs.readFileSync(
      path.join(root, 'src/ui/mapEditor/MapEditorCanvas.tsx'),
      'utf8'
    );
    const railSrc = fs.readFileSync(
      path.join(root, 'src/ui/mapEditor/EditorLevelRail.tsx'),
      'utf8'
    );

    // Atajo tecla V activa universal_select y ResizeObserver reencaja/recentra el lienzo al abrir Biblioteca avanzada
    expect(canvasSrc).toContain("onSelectTool?.('universal_select')");
    expect(canvasSrc).toContain('wasFittedInPrev');
    expect(canvasSrc).toContain("app.canvas.style.position = 'absolute'");
    expect(railSrc).toContain('Seleccionar universal (tecla V)');

    // La guía de Primeros pasos y la barra inferior comparten columna apilada flex-col (imposible que se tapen)
    const stackedIdx = canvasSrc.indexOf('flex flex-col gap-1.5 pointer-events-none');
    const guideIdx = canvasSrc.indexOf('aria-label="Guía de primeros pasos"');
    const fitBtnIdx = canvasSrc.indexOf('<span>Encajar mapa</span>');
    expect(stackedIdx).toBeGreaterThan(0);
    expect(guideIdx).toBeGreaterThan(stackedIdx);
    expect(fitBtnIdx).toBeGreaterThan(guideIdx);

    // Aislamiento total de todos los módulos nuevos/editados en Ronda 5 respecto a Supabase y al VTT
    const round5Files = [
      'src/modules/mapEditor/imageMapEngine.ts',
      'src/modules/mapEditor/liquidEngine.ts',
      'src/modules/mapEditor/editorElementsEngine.ts',
      'src/modules/mapEditor/globalEditorSearch.ts',
      'src/ui/mapEditor/EditorElementsListPanel.tsx',
      'src/ui/mapEditor/EditorMapsModal.tsx',
      'src/ui/mapEditor/GlobalEditorSearchModal.tsx'
    ];
    for (const rel of round5Files) {
      const content = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(content).not.toMatch(/supabase|cloudSync|uploadAsset/i);
      expect(content).not.toContain('db.assets');
    }
  });

  it('7. Varita "rellenar hasta las paredes": ignora vetas de madera y muebles de colores, sella hueco de puerta de 0,5 casillas, avisa si escapa (>30 %) y soporta modo Casa entera', () => {
    // Imagen sintética 320×200 (40 px/casilla -> 8×5 casillas):
    // - Exterior hierba luminosa [135, 168, 105]
    // - Casa de 2 salas contiguas con paredes oscuras gruesas de 6 px ([18, 16, 14]):
    //   * Sala 1: exterior x = 40..160, y = 40..160 (interior suelo madera con vetas + muebles)
    //   * Sala 2: contigua a la derecha x = 160..240, y = 40..160 (comparte tabique en x = 160)
    // - Hueco de puerta abierta de 0,5 casillas (20 px: x = 90..109) en la pared inferior de Sala 1 (y = 154..160)
    const width = 320;
    const height = 200;
    const ppg = 40;
    const rgba = new Uint8ClampedArray(width * height * 4);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const off = (y * width + x) * 4;
        let r = 135;
        let g = 168;
        let b = 105;

        const inHouse = x >= 40 && x <= 240 && y >= 40 && y <= 160;
        const onTopWall = inHouse && y >= 40 && y < 46;
        const onBottomWall = inHouse && y > 154 && y <= 160;
        const onLeftWall = inHouse && x >= 40 && x < 46;
        const onRightWall = inHouse && x > 234 && x <= 240;
        const onMidWall = inHouse && x >= 157 && x <= 163;
        const inDoorGap = onBottomWall && x >= 90 && x < 110; // hueco de puerta de 20 px = 0,5 casillas

        if ((onTopWall || onBottomWall || onLeftWall || onRightWall || onMidWall) && !inDoorGap) {
          // Pared oscura gruesa
          r = 18;
          g = 16;
          b = 14;
        } else if (inHouse) {
          // Suelo de madera con vetas alternas (variación de color y rayas)
          const plank = Math.floor(y / 8) % 2 === 0 ? 12 : -10;
          const grain = (x + y * 3) % 7 === 0 ? -18 : 0;
          r = 186 + plank + grain;
          g = 142 + plank + grain;
          b = 98 + plank + grain;

          // Alfombra roja viva en el centro de Sala 1
          if (x >= 72 && x <= 116 && y >= 78 && y <= 118) {
            r = 196;
            g = 46;
            b = 52;
          }
          // Mesa azul brillante dentro de Sala 1
          if (x >= 122 && x <= 146 && y >= 62 && y <= 92) {
            r = 62;
            g = 128;
            b = 204;
          }
          // Cofre oscuro pequeño dentro de Sala 1 (agujero interno que debe rellenarse)
          if (x >= 56 && x <= 68 && y >= 56 && y <= 66) {
            r = 22;
            g = 18;
            b = 14;
          }
        }

        rgba[off] = Math.max(0, Math.min(255, r));
        rgba[off + 1] = Math.max(0, Math.min(255, g));
        rgba[off + 2] = Math.max(0, Math.min(255, b));
        rgba[off + 3] = 255;
      }
    }

    // A) Con Cerrar huecos demasiado bajo (0,05 casillas), la zona escapa por la puerta abierta (> 30 %)
    //    y devuelve el aviso exacto sin crear contornos
    const escapedRes = fillRoomUntilWalls({
      rgbaData: rgba,
      width,
      height,
      seedX: 100,
      seedY: 100,
      imageNaturalWidth: width,
      imageNaturalHeight: height,
      pixelsPerGrid: ppg,
      wallDarknessPercentile: 15,
      closeGapsCells: 0.05,
      straighten: true,
      wholeHouse: false
    });
    expect(escapedRes.escaped).toBe(true);
    expect(escapedRes.warning).toBe(WAND_ESCAPED_WARNING_TEXT);
    expect(escapedRes.contours).toHaveLength(0);

    // B) Con Cerrar huecos suficiente (0,30 casillas -> radio 12 px, sella puerta de 20 px = 0,5 casillas),
    //    rellena toda la Sala 1 ignorando vetas, alfombra roja, mesa azul y cofre oscuro,
    //    y devuelve 1 contorno cerrado enderezado sobre las paredes [40..160] × [40..160]
    const roomRes = fillRoomUntilWalls({
      rgbaData: rgba,
      width,
      height,
      seedX: 100,
      seedY: 100,
      imageNaturalWidth: width,
      imageNaturalHeight: height,
      pixelsPerGrid: ppg,
      wallDarknessPercentile: 15,
      closeGapsCells: 0.3,
      straighten: true,
      wholeHouse: false
    });
    expect(roomRes.escaped).toBe(false);
    expect(roomRes.warning).toBeNull();
    expect(roomRes.contours).toHaveLength(1);

    const loop = roomRes.contours[0];
    expect(loop.length).toBeGreaterThanOrEqual(4);
    expect(loop.length).toBeLessThanOrEqual(8);
    // Todos los tramos tras "Enderezar" siguen ángulos de 0/45/90°
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      const deg = ((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 360) % 45;
      expect(Math.min(deg, 45 - deg)).toBeLessThan(6);
    }
    const xs = loop.map((p) => p.x);
    const ys = loop.map((p) => p.y);
    // Las paredes se colocan sobre la línea oscura (~40..160), no encogidas dentro del suelo
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(36);
    expect(Math.min(...xs)).toBeLessThanOrEqual(46);
    expect(Math.max(...xs)).toBeGreaterThanOrEqual(154);
    expect(Math.max(...xs)).toBeLessThanOrEqual(164);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(36);
    expect(Math.min(...ys)).toBeLessThanOrEqual(46);
    expect(Math.max(...ys)).toBeGreaterThanOrEqual(154);
    expect(Math.max(...ys)).toBeLessThanOrEqual(164);

    // C) Modo "Casa entera": une Sala 1 + Sala 2 y devuelve un único contorno exterior [40..240] × [40..160]
    const houseRes = fillRoomUntilWalls({
      rgbaData: rgba,
      width,
      height,
      seedX: 100,
      seedY: 100,
      imageNaturalWidth: width,
      imageNaturalHeight: height,
      pixelsPerGrid: ppg,
      wallDarknessPercentile: 15,
      closeGapsCells: 0.3,
      straighten: true,
      wholeHouse: true
    });
    expect(houseRes.escaped).toBe(false);
    expect(houseRes.contours).toHaveLength(1);
    const hXs = houseRes.contours[0].map((p) => p.x);
    expect(Math.min(...hXs)).toBeLessThanOrEqual(46);
    expect(Math.max(...hXs)).toBeGreaterThanOrEqual(234);
  });

  it('8. Buscador global (Ctrl/Cmd+K): busca en todos los tipos con sinónimos español-inglés y agrupa resultados por cómo se usa', () => {
    const makeAsset = (
      id: string,
      cleanName: string,
      toolType: EditorAssetRecord['toolType'],
      category: EditorAssetRecord['category'],
      relativePath: string
    ): EditorAssetRecord => ({
      id,
      folderId: 'f1',
      relativePath,
      fileName: path.basename(relativePath),
      cleanName,
      extension: 'png',
      sizeBytes: 1024,
      lastModified: 1700000000000,
      category,
      subcategory: 'General',
      toolType,
      tags: [],
      isFavorite: false
    });

    const mockAssets: EditorAssetRecord[] = [
      makeAsset('a1', 'River Water Moss', 'terrain', 'Terrain', 'textures/terrain/river_water.png'),
      makeAsset('a2', 'Oak Tree Canopy', 'object', 'Nature', 'textures/objects/oak_tree.png'),
      makeAsset('a3', 'Mossy Boulder', 'object', 'Nature', 'textures/objects/mossy_boulder.png'),
      makeAsset('a4', 'Tavern Table Oak', 'object', 'Furniture', 'textures/objects/tavern_table.png'),
      makeAsset('a5', 'Wooden Door Heavy', 'portal', 'Doors', 'textures/portals/wooden_door.png'),
      makeAsset('a6', 'Stone Brick Wall', 'wall', 'Walls', 'textures/walls/stone_wall.png'),
      makeAsset('a7', 'Cobble Floor Tiles', 'pattern', 'Floors', 'textures/patterns/cobble_floor.png'),
      makeAsset('a8', 'Dirt Forest Path', 'path', 'Paths', 'textures/paths/dirt_path.png')
    ];

    // Sinónimos ES <-> EN
    expect(expandSearchTokenWithSynonyms('agua')).toEqual(
      expect.arrayContaining(['water', 'river', 'lake', 'pond', 'stream'])
    );
    expect(expandSearchTokenWithSynonyms('árbol')).toEqual(
      expect.arrayContaining(['tree', 'oak', 'pine'])
    );

    // Buscar "agua" devuelve a la vez Pincel de líquido (Nivel 6) y Terreno (Nivel 1)
    const waterGroups = searchGlobalEditorCatalog('agua', mockAssets);
    const waterByKey = Object.fromEntries(waterGroups.map((g) => [g.key, g]));
    expect(waterByKey.liquid?.label).toBe('Pincel de líquido');
    expect(waterByKey.liquid?.items[0].liquidType).toBe('water');
    expect(waterByKey.liquid?.items[0].targetLevel).toBe(6);
    expect(waterByKey.liquid?.items[0].targetTool).toBe('liquid_brush');
    expect(waterByKey.terrain?.items[0].asset?.id).toBe('a1');
    expect(waterByKey.terrain?.items[0].targetLevel).toBe(1);

    // Buscar "árbol" (con tilde) encuentra "Oak Tree Canopy" como Objeto exterior (Nivel 2)
    const treeGroups = searchGlobalEditorCatalog('árbol', mockAssets);
    expect(treeGroups[0].key).toBe('object');
    expect(treeGroups[0].items[0].asset?.id).toBe('a2');
    expect(treeGroups[0].items[0].targetLevel).toBe(2);
    expect(treeGroups[0].items[0].targetTool).toBe('object_brush');

    // Buscar "mesa" encuentra "Tavern Table Oak" como Objeto interior (Nivel 5, modo Colocar)
    const tableGroups = searchGlobalEditorCatalog('mesa', mockAssets);
    expect(tableGroups[0].key).toBe('object');
    expect(tableGroups[0].items[0].asset?.id).toBe('a4');
    expect(tableGroups[0].items[0].targetLevel).toBe(5);
    expect(tableGroups[0].items[0].targetTool).toBe('object_place');

    // Buscar "puerta" encuentra "Wooden Door Heavy" en Pared/Puerta (Nivel 4, portal_place)
    const doorGroups = searchGlobalEditorCatalog('puerta', mockAssets);
    expect(doorGroups[0].key).toBe('wall_portal');
    expect(doorGroups[0].items[0].asset?.id).toBe('a5');
    expect(doorGroups[0].items[0].targetLevel).toBe(4);
    expect(doorGroups[0].items[0].targetTool).toBe('portal_place');

    // Buscar "antorcha" encuentra el preset de Luz Antorcha (Nivel 7, light_place)
    const torchGroups = searchGlobalEditorCatalog('antorcha', mockAssets);
    expect(torchGroups[0].key).toBe('light');
    expect(torchGroups[0].items[0].lightPreset?.id).toBe('light_torch');
    expect(torchGroups[0].items[0].targetLevel).toBe(7);
    expect(torchGroups[0].items[0].targetTool).toBe('light_place');

    // Buscar "roca" encuentra "Mossy Boulder" vía sinónimo rock/boulder
    const rockGroups = searchGlobalEditorCatalog('roca', mockAssets);
    expect(rockGroups.some((g) => g.items.some((it) => it.asset?.id === 'a3'))).toBe(true);

    // Verificar atajo Ctrl/Cmd+K en MapEditorApp.tsx
    const appSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/ui/mapEditor/MapEditorApp.tsx'),
      'utf8'
    );
    expect(appSrc).toContain("e.key.toLowerCase() === 'k'");
    expect(appSrc).toContain('GlobalEditorSearchModal');
  });
});
