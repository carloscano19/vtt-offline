import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../src/db/dexie';
import {
  applyLiquidBrushStamp,
  applyLiquidBrushStroke,
  computeLiquidDepthField,
  createEmptyLiquidData,
  hasPaintedLiquidPixels,
  LIQUID_TYPES,
  renderLiquidToRgba
} from '../src/modules/mapEditor/liquidEngine';
import {
  collectLightBlockerSegments,
  computeLightVisibilityPolygon,
  createEditorLight,
  deleteLightById,
  hexColorToDd2vttArgb,
  isPointLitByLight,
  setLightPosition,
  toDd2vttLights,
  updateLightProperties
} from '../src/modules/mapEditor/lightEngine';
import {
  createObjectRoofZone,
  createPolygonRoofZone,
  DEFAULT_LAYER_VISIBILITY,
  deleteRoofZoneById,
  EDITOR_LAYERS_LIST,
  findTopmostRoofAt,
  isPointInsideRoofContour,
  setLayerVisibility,
  toggleLayerVisibility,
  translateRoofZone
} from '../src/modules/mapEditor/roofAndLayersEngine';
import {
  createEditorPortalShape,
  createEditorWallShape,
  snapPortalToNearestWall,
  syncWallsSolidSegmentsWithPortals
} from '../src/modules/mapEditor/wallAndPortalEngine';
import { createRectanglePoints } from '../src/modules/mapEditor/floorPatternHelpers';
import {
  createAndSaveEditorMap,
  getEditorMap,
  saveEditorMap
} from '../src/modules/mapEditor/editorMapStorage';
import { EditorHistoryStack } from '../src/modules/mapEditor/editorHistory';
import { resizeEditorMapBySides } from '../src/modules/mapEditor/mapResizeEngine';

describe('Editor de Mapas — Ronda 3 (Líquidos procedurales, Luces bloqueadas por paredes / .dd2vtt, Tejados y Capas ocultables)', () => {
  beforeEach(async () => {
    await db.editorMaps.clear();
  });

  afterEach(async () => {
    await db.editorMaps.clear();
  });

  it('1. Máscara de líquido procedural: profundidad en el centro vs orilla más clara en agua, 4 tipos, borrado y render estático determinista', () => {
    expect(LIQUID_TYPES).toEqual(['water', 'lava', 'acid', 'quicksand']);

    const liq = createEmptyLiquidData(10, 10); // 160x160
    expect(hasPaintedLiquidPixels(liq)).toBe(false);

    // Pintar un lago circular / río ancho de agua en el centro (80, 80) con radio 26 px de máscara
    const dirty = applyLiquidBrushStamp(liq, {
      cx: 80,
      cy: 80,
      radiusMaskPx: 26,
      liquidType: 'water',
      hardness: 0.7,
      opacity: 1,
      mode: 'paint'
    });
    expect(dirty).not.toBeNull();
    expect(hasPaintedLiquidPixels(liq)).toBe(true);

    const waterMask = liq.masks.water!;
    const depthField = computeLiquidDepthField(waterMask, liq.maskWidth, liq.maskHeight, 12, 24);

    const centerIdx = 80 * liq.maskWidth + 80;
    // Borde interior de la orilla (justo dentro del radio ~24 px desde el centro)
    const shoreIdx = 80 * liq.maskWidth + (80 + 23);
    const outsideIdx = 10 * liq.maskWidth + 10;

    // Profundidad real: centro profundo (~1.0) > orilla (>0 y <0.5) > exterior (0)
    expect(depthField[centerIdx]).toBeGreaterThan(0.8);
    expect(depthField[shoreIdx]).toBeGreaterThan(0);
    expect(depthField[shoreIdx]).toBeLessThan(0.45);
    expect(depthField[outsideIdx]).toBe(0);

    // Render estático (phaseRad = 0) determinista: en agua la orilla es más clara que el centro profundo
    const rgbaStatic1 = renderLiquidToRgba(liq, undefined, 0);
    const rgbaStatic2 = renderLiquidToRgba(liq, undefined, 0);
    expect(Array.from(rgbaStatic1.slice(centerIdx * 4, centerIdx * 4 + 4))).toEqual(
      Array.from(rgbaStatic2.slice(centerIdx * 4, centerIdx * 4 + 4))
    );

    const centerLum =
      rgbaStatic1[centerIdx * 4] + rgbaStatic1[centerIdx * 4 + 1] + rgbaStatic1[centerIdx * 4 + 2];
    const shoreLum =
      rgbaStatic1[shoreIdx * 4] + rgbaStatic1[shoreIdx * 4 + 1] + rgbaStatic1[shoreIdx * 4 + 2];
    expect(rgbaStatic1[centerIdx * 4 + 3]).toBeGreaterThan(200);
    expect(rgbaStatic1[shoreIdx * 4 + 3]).toBeGreaterThan(0);
    expect(rgbaStatic1[outsideIdx * 4 + 3]).toBe(0);
    // Orilla de agua claramente más luminosa que la zona profunda central
    expect(shoreLum).toBeGreaterThan(centerLum + 80);

    // Pintar un río de lava al lado: lava es naranja brillante (R >> B)
    applyLiquidBrushStroke(liq, {
      x0: 20,
      y0: 25,
      x1: 50,
      y1: 25,
      radiusMaskPx: 8,
      liquidType: 'lava',
      hardness: 0.7,
      opacity: 1,
      mode: 'paint'
    });
    const rgbaWithLava = renderLiquidToRgba(liq, undefined, 0);
    const lavaIdx = 25 * liq.maskWidth + 35;
    expect(rgbaWithLava[lavaIdx * 4]).toBeGreaterThan(180); // rojo/naranja alto
    expect(rgbaWithLava[lavaIdx * 4]).toBeGreaterThan(rgbaWithLava[lavaIdx * 4 + 2] + 100);

    // Borrar con clic derecho/goma elimina el líquido en esa zona
    applyLiquidBrushStamp(liq, {
      cx: 80,
      cy: 80,
      radiusMaskPx: 14,
      liquidType: 'water',
      hardness: 0.9,
      opacity: 1,
      mode: 'erase'
    });
    expect(liq.masks.water![centerIdx]).toBe(0);
  });

  it('2. Luces bloqueadas por paredes de visión y puertas cerradas (abiertas dejan pasar) + movimiento, edición y borrado', () => {
    const ppg = 256;
    // Pared vertical sólida en x = 500, de y = 100 a y = 900
    const wall = createEditorWallShape({
      points: [
        { x: 500, y: 100 },
        { x: 500, y: 900 }
      ],
      closed: false,
      assetRef: { folderId: 'fa', relativePath: 'textures/walls/stone.webp' },
      thicknessPx: 40
    });

    // Luz a la izquierda de la pared en (300, 500), alcance 4 casillas (1024 px)
    const torch = createEditorLight({
      x: 300,
      y: 500,
      color: '#ff9e3d',
      brightRadiusCells: 2,
      dimRadiusCells: 4,
      intensity: 1,
      flicker: true,
      shadows: true
    });

    const blockersWallOnly = collectLightBlockerSegments({ walls: [wall], portals: [] });
    expect(blockersWallOnly.length).toBeGreaterThanOrEqual(1);

    // Punto delante de la pared (420, 500) -> ILUMINADO
    expect(isPointLitByLight({ x: 420, y: 500 }, torch, ppg, blockersWallOnly)).toBe(true);
    // Punto detrás de la pared (650, 500), aunque esté a 350 px (< 1024 px) -> BLOQUEADO por la pared
    expect(isPointLitByLight({ x: 650, y: 500 }, torch, ppg, blockersWallOnly)).toBe(false);

    // El polígono de visibilidad recortado no atraviesa x = 500 en dirección horizontal (y ≈ 500)
    const visPoly = computeLightVisibilityPolygon(
      { x: torch.x, y: torch.y },
      torch.dimRadiusCells * ppg,
      blockersWallOnly
    );
    expect(visPoly.length).toBeGreaterThan(20);
    const eastPoints = visPoly.filter((pt) => Math.abs(pt.y - 500) < 40 && pt.x > torch.x);
    expect(eastPoints.length).toBeGreaterThan(0);
    for (const pt of eastPoints) {
      expect(pt.x).toBeLessThanOrEqual(501);
    }

    // Colocar una puerta CERRADA en (500, 500): sigue bloqueando la luz
    const snap = snapPortalToNearestWall([wall], 500, 500, 120, 100)!;
    const closedDoor = createEditorPortalShape({
      snap,
      assetRef: { folderId: 'fa', relativePath: 'textures/portals/door.png' },
      widthPx: 120,
      kind: 'door',
      isOpen: false
    });
    const wallsWithClosed = syncWallsSolidSegmentsWithPortals([wall], [closedDoor]);
    const blockersClosed = collectLightBlockerSegments({
      walls: wallsWithClosed,
      portals: [closedDoor]
    });
    expect(isPointLitByLight({ x: 650, y: 500 }, torch, ppg, blockersClosed)).toBe(false);

    // Abrir la puerta: ahora la luz PASA por el hueco hacia (650, 500)
    const openDoor = { ...closedDoor, isOpen: true, blocksLight: false };
    const blockersOpen = collectLightBlockerSegments({
      walls: wallsWithClosed,
      portals: [openDoor]
    });
    expect(isPointLitByLight({ x: 650, y: 500 }, torch, ppg, blockersOpen)).toBe(true);

    // Mover, editar y borrar luz
    let lights = [torch];
    lights = setLightPosition(lights, torch.id, 350, 520);
    expect(lights[0]).toMatchObject({ x: 350, y: 520 });
    lights = updateLightProperties(lights, torch.id, { brightRadiusCells: 5, dimRadiusCells: 3 });
    // dimRadiusCells nunca baja de brightRadiusCells
    expect(lights[0].dimRadiusCells).toBe(5);
    lights = deleteLightById(lights, torch.id);
    expect(lights).toHaveLength(0);
  });

  it('3. Formato de luces compatible con el campo `lights` de .dd2vtt', () => {
    expect(hexColorToDd2vttArgb('#ff9e3d')).toBe('ffff9e3d');
    expect(hexColorToDd2vttArgb('#60A5FA')).toBe('ff60a5fa');

    const l1 = createEditorLight({
      x: 12.5 * 256,
      y: 8.25 * 256,
      color: '#ffae42',
      brightRadiusCells: 3,
      dimRadiusCells: 6,
      intensity: 1.2,
      flicker: true,
      shadows: true
    });
    const l2 = createEditorLight({
      x: 4 * 256,
      y: 2 * 256,
      color: '#60a5fa',
      brightRadiusCells: 2,
      dimRadiusCells: 5,
      intensity: 0.8,
      flicker: false,
      shadows: false
    });

    const exported = toDd2vttLights([l1, l2], 256);
    expect(exported).toEqual([
      {
        position: { x: 12.5, y: 8.25 },
        range: 6,
        bright_range: 3,
        intensity: 1.2,
        color: 'ffffae42',
        shadows: true,
        flicker: true
      },
      {
        position: { x: 4, y: 2 },
        range: 5,
        bright_range: 2,
        intensity: 0.8,
        color: 'ff60a5fa',
        shadows: false
      }
    ]);
  });

  it('4. Capa Tejados con contorno cerrado (objeto y polígono), ocultar/mostrar capas, persistencia, Undo y redimensionado sin Supabase', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    // Las 6 capas requeridas en el Panel de Capas
    expect(EDITOR_LAYERS_LIST.map((l) => l.key)).toEqual([
      'terrain',
      'floors',
      'objects',
      'walls',
      'roofs',
      'lights'
    ]);

    // Ocultar y mostrar cada capa independientemente
    let vis = DEFAULT_LAYER_VISIBILITY;
    expect(vis.roofs).toBe(true);
    vis = toggleLayerVisibility(vis, 'roofs');
    expect(vis.roofs).toBe(false);
    expect(vis.walls).toBe(true);
    vis = toggleLayerVisibility(vis, 'lights');
    expect(vis.lights).toBe(false);
    vis = setLayerVisibility(vis, 'roofs', true);
    expect(vis.roofs).toBe(true);

    // Crear tejado poligonal (rectángulo de textura) con contorno cerrado
    const polyRoof = createPolygonRoofZone({
      points: createRectanglePoints(512, 512, 1024, 1024),
      assetRef: { folderId: 'fa', relativePath: 'textures/patterns/slate_roof.webp', name: 'Slate Roof' },
      scale: 1,
      opacity: 1
    })!;
    expect(polyRoof.contour).toHaveLength(4);
    expect(isPointInsideRoofContour({ x: 768, y: 768 }, polyRoof.contour)).toBe(true);
    expect(isPointInsideRoofContour({ x: 100, y: 100 }, polyRoof.contour)).toBe(false);

    // Crear tejado de objeto (guarda automáticamente su contorno cerrado rotado)
    const objRoof = createObjectRoofZone({
      x: 1500,
      y: 700,
      baseWidthPx: 400,
      baseHeightPx: 300,
      assetRef: { folderId: 'fa', relativePath: 'textures/objects/house_roof.png', name: 'House Roof' },
      scale: 1,
      rotationRad: 0
    });
    expect(objRoof.contour).toHaveLength(4);
    expect(findTopmostRoofAt([polyRoof, objRoof], 1500, 700)?.id).toBe(objRoof.id);
    expect(findTopmostRoofAt([polyRoof, objRoof], 768, 768)?.id).toBe(polyRoof.id);

    // Mover tejado actualiza tanto x/y como todo el contorno
    const movedObjRoof = translateRoofZone(objRoof, 100, -50);
    expect(movedObjRoof.x).toBe(1600);
    expect(movedObjRoof.y).toBe(650);
    expect(isPointInsideRoofContour({ x: 1600, y: 650 }, movedObjRoof.contour)).toBe(true);

    // Borrar tejado
    expect(deleteRoofZoneById([polyRoof, movedObjRoof], polyRoof.id)).toHaveLength(1);

    // Persistencia en Dexie + Undo/Redo + Redimensionado de líquidos, luces y tejados
    const doc = await createAndSaveEditorMap({ name: 'Pueblo con río, luces y tejados', cols: 16, rows: 12 });
    const history = new EditorHistoryStack(20);
    const snap = () => ({
      cols: doc.cols,
      rows: doc.rows,
      terrain: doc.terrain,
      floorBrush: doc.floorBrush,
      liquid: doc.liquid,
      floorPatterns: doc.floorPatterns,
      roofs: doc.roofs,
      lights: doc.lights
    });

    history.push(snap());

    applyLiquidBrushStamp(doc.liquid!, {
      cx: 40,
      cy: 40,
      radiusMaskPx: 10,
      liquidType: 'water',
      hardness: 0.6,
      opacity: 1,
      mode: 'paint'
    });
    const light = createEditorLight({ x: 512, y: 512, color: '#ffae42', brightRadiusCells: 3, dimRadiusCells: 6 });
    doc.lights = [light];
    doc.roofs = [polyRoof, objRoof];
    await saveEditorMap(doc);

    const reopened = await getEditorMap(doc.id);
    expect(hasPaintedLiquidPixels(reopened?.liquid)).toBe(true);
    expect(reopened?.lights).toHaveLength(1);
    expect(reopened?.roofs).toHaveLength(2);
    expect(reopened?.roofs?.[0].contour).toHaveLength(4);

    // Redimensionar (+2 izquierda, +1 arriba) desplaza luces y contornos de tejados exactamente
    const resized = resizeEditorMapBySides(reopened!, { left: 2, top: 1 });
    expect(resized.lights?.[0]).toMatchObject({ x: 512 + 2 * 256, y: 512 + 1 * 256 });
    expect(resized.roofs?.[0].contour[0]).toEqual({ x: 512 + 2 * 256, y: 512 + 1 * 256 });
    expect(hasPaintedLiquidPixels(resized.liquid)).toBe(true);

    // Undo restaura todo vacío
    const undone = history.undo(snap())!;
    expect(undone.lights).toHaveLength(0);
    expect(undone.roofs).toHaveLength(0);
    expect(hasPaintedLiquidPixels(undone.liquid)).toBe(false);

    // Aislamiento estricto: cero fetch / Supabase
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();

    for (const rel of [
      'src/modules/mapEditor/liquidEngine.ts',
      'src/modules/mapEditor/lightEngine.ts',
      'src/modules/mapEditor/roofAndLayersEngine.ts'
    ]) {
      const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(src).not.toMatch(/supabase|cloudSync|uploadAsset|db\.assets/);
    }
  });
});
