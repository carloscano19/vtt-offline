import { describe, expect, it, vi } from 'vitest';
import { Sprite, Texture } from 'pixi.js';
import type { Entity } from '../src/types/entity';
import type { EditorLightSource, EditorMapRecord, EditorPathShape } from '../src/types/mapEditor';
import { toDd2vttLights } from '../src/modules/mapEditor/lightEngine';
import { parseUVTT, buildLightEntityFromMapLight } from '../src/modules/import/uvttParser';
import { LightManager } from '../src/modules/lights/lightManager';
import { DebugVttLayer } from '../src/pixi/layers/DebugVttLayer';
import { MapsLayer } from '../src/pixi/layers/MapsLayer';
import {
  buildDd2vttDocument,
  drawTexturedRibbonPolyline
} from '../src/modules/mapEditor/dd2vttExporter';
import {
  createEditorPathShape,
  updateEditorPathPoint
} from '../src/modules/mapEditor/pathSplineEngine';
import {
  insertPointOnShapeSegment,
  removePointFromShape
} from '../src/modules/mapEditor/shapeEditingEngine';
import {
  applyLiquidBrushStamp,
  convertSolidSegmentsToLiquidMaskCoords,
  createEmptyLiquidData,
  hasPaintedLiquidPixels,
  renderLiquidToRgba
} from '../src/modules/mapEditor/liquidEngine';

function createBaseMapDoc(): EditorMapRecord {
  const cols = 10;
  const rows = 8;
  const pixelsPerGrid = 256;
  return {
    id: 'map-round12-test',
    name: 'Mapa prueba Ronda 12',
    cols,
    rows,
    pixelsPerGrid,
    maskWidth: cols * 16,
    maskHeight: rows * 16,
    terrainSlots: [null, null, null, null, null, null, null, null],
    blendMasks: {},
    floorPatterns: [],
    paths: [],
    walls: [],
    portals: [],
    lights: [],
    roofs: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
}

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

describe('Ronda 12 — Luces VTT, marco del mapa, exportación, caminos editables y líquidos', () => {
  // ── 1. Luces en el VTT: ida y vuelta con radio exacto, color, intensidad y sombras ──
  it('ida y vuelta de luz: 4 casillas brillante + 2 de penumbra produce exactamente 4 y 6 casillas en px en el VTT', () => {
    const ppg = 256;
    // En el editor: brightRadiusCells = 4 casillas, dimRadiusCells = radio total (4 brillante + 2 penumbra = 6 casillas)
    const editorLight: EditorLightSource = {
      id: 'light-torch-1',
      x: 5 * ppg,
      y: 4 * ppg,
      color: '#ffaa33',
      brightRadiusCells: 4,
      dimRadiusCells: 6,
      intensity: 1.2,
      flicker: true,
      shadows: true
    };

    const dd2vttLights = toDd2vttLights([editorLight], ppg);
    expect(dd2vttLights).toHaveLength(1);
    expect(dd2vttLights[0].range).toBeCloseTo(6, 5);
    expect(dd2vttLights[0].bright_range).toBeCloseTo(4, 5);
    expect(dd2vttLights[0].flicker).toBe(true);
    expect(dd2vttLights[0].shadows).toBe(true);

    // Construir JSON .dd2vtt con una pared vertical a 2 casillas a la derecha de la luz
    const uvttJson = JSON.stringify({
      format: 0.3,
      resolution: {
        map_origin: { x: 0, y: 0 },
        map_size: { x: 10, y: 8 },
        pixels_per_grid: 128
      },
      line_of_sight: [
        [
          { x: 7, y: -4 },
          { x: 7, y: 12 }
        ]
      ],
      portals: [],
      lights: dd2vttLights,
      image: TINY_PNG_DATA_URL.replace(/^data:image\/png;base64,/, '')
    });

    const parsed = parseUVTT(uvttJson);
    expect(parsed.mapData.lights).toHaveLength(1);
    expect(parsed.mapData.lights![0].range).toBeCloseTo(6 * 128, 3);
    expect(parsed.mapData.lights![0].brightRange).toBeCloseTo(4 * 128, 3);
    expect(parsed.mapData.lights![0].flicker).toBe(true);

    // Simular tablero VTT con gridSize = 70 px y escala del mapa = 70 / 128
    const boardGridSize = 70;
    const mapScale = boardGridSize / parsed.mapData.pixelsPerGrid;
    const mapEntity: Entity = {
      id: 'ent-map-1',
      type: 'map',
      name: 'Mapa con luz',
      x: 100,
      y: 50,
      rotation: 0,
      scaleX: mapScale,
      scaleY: mapScale,
      visibleToPlayers: true,
      locked: false,
      layer: 'map',
      mapData: parsed.mapData
    };

    const lightEntity = buildLightEntityFromMapLight(
      parsed.mapData.lights![0],
      0,
      mapEntity,
      parsed.mapData.pixelsPerGrid
    );

    expect(lightEntity.light?.brightRadiusInSquares).toBeCloseTo(4, 4);
    expect(lightEntity.light?.dimRadiusInSquares).toBeCloseTo(2, 4);
    expect(lightEntity.light?.flicker).toBe(true);
    expect(lightEntity.light?.castShadows).toBe(true);
    expect(lightEntity.light?.color.toLowerCase()).toBe('#ffaa33');
    // Posición mundial correcta: mapOrigin + local * scale
    expect(lightEntity.x).toBeCloseTo(100 + 5 * boardGridSize, 2);
    expect(lightEntity.y).toBeCloseTo(50 + 4 * boardGridSize, 2);

    const lm = new LightManager();
    const vis = lm.getLightsVisibility([mapEntity, lightEntity], boardGridSize);
    expect(vis).toHaveLength(1);
    expect(vis[0].brightRangePx).toBeCloseTo(4 * boardGridSize, 2);
    expect(vis[0].totalRangePx).toBeCloseTo(6 * boardGridSize, 2);

    // La pared vertical en x = 100 + 7 * 70 = 590 debe recortar el polígono de luz hacia la derecha
    const wallWorldX = 100 + 7 * boardGridSize;
    const maxPolyX = Math.max(...vis[0].totalPolygon.map((p) => p.x));
    expect(maxPolyX).toBeLessThanOrEqual(wallWorldX + 2);
  });

  it('DebugVttLayer no dibuja el círculo amarillo gigante de debug si el mapa ya tiene entidades light vinculadas', () => {
    const mapEntity: Entity = {
      id: 'map-debug-test',
      type: 'map',
      name: 'Mapa',
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visibleToPlayers: true,
      locked: false,
      layer: 'map',
      mapData: {
        gridWidth: 10,
        gridHeight: 8,
        pixelsPerGrid: 100,
        walls: [],
        portals: [],
        lights: [
          {
            position: { x: 300, y: 300 },
            range: 600,
            brightRange: 400,
            intensity: 1,
            color: '#ffaa33',
            shadows: true
          }
        ]
      }
    };
    const linkedLight: Entity = {
      id: 'light-linked-1',
      type: 'light',
      name: 'Luz 1',
      x: 300,
      y: 300,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visibleToPlayers: true,
      locked: false,
      layer: 'gm',
      mapId: 'map-debug-test',
      light: {
        color: '#ffaa33',
        brightRadiusInSquares: 4,
        dimRadiusInSquares: 2,
        intensity: 80,
        castShadows: true,
        enabled: true
      }
    };

    const layer = new DebugVttLayer(true);
    const gfx = (layer as unknown as { graphics: { circle: (...args: unknown[]) => unknown } })
      .graphics;
    const circleSpy = vi.spyOn(gfx, 'circle');

    // Con entidad light vinculada: NO debe dibujar ningún círculo amarillo de debug
    layer.update([mapEntity, linkedLight], true);
    expect(circleSpy).not.toHaveBeenCalled();

    // Sin entidad light vinculada (mapa legacy): sí dibuja los 2 círculos de debug (alcance + punto)
    layer.update([mapEntity], true);
    expect(circleSpy).toHaveBeenCalledTimes(2);
  });

  // ── 2. Marco del mapa alineado: export → parse → tamaño del sprite = map_size × pixels_per_grid ──
  it('export → parse → MapsLayer ajusta el sprite exactamente a map_size × pixels_per_grid × scale', async () => {
    const doc = createBaseMapDoc();
    doc.cols = 12;
    doc.rows = 8;
    const exportPpg = 128;

    const uvttDoc = buildDd2vttDocument(doc, {
      exportPixelsPerGrid: exportPpg,
      imageBase64: TINY_PNG_DATA_URL.replace(/^data:image\/png;base64,/, '')
    });

    expect(uvttDoc.resolution.map_size).toEqual({ x: 12, y: 8 });
    expect(uvttDoc.resolution.pixels_per_grid).toBe(exportPpg);

    const parsed = parseUVTT(JSON.stringify(uvttDoc));
    expect(parsed.mapData.gridWidth).toBe(12);
    expect(parsed.mapData.gridHeight).toBe(8);
    expect(parsed.mapData.pixelsPerGrid).toBe(exportPpg);

    const boardGridSize = 70;
    const scale = boardGridSize / parsed.mapData.pixelsPerGrid;
    const mapEntity: Entity = {
      id: 'map-aligned-1',
      type: 'map',
      name: 'Mapa alineado',
      assetId: 'asset-aligned-1',
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: scale,
      scaleY: scale,
      visibleToPlayers: true,
      locked: false,
      layer: 'map',
      mapData: parsed.mapData
    };

    const mapsLayer = new MapsLayer(true);
    // Pre-cargar un sprite con textura de tamaño distinto (p. ej. 768×512 en lugar de 1536×1024)
    const mockTex = { width: 768, height: 512 } as unknown as Texture;
    const sprite = new Sprite();
    Object.defineProperty(sprite, 'texture', {
      value: mockTex,
      writable: true,
      configurable: true
    });
    (sprite as unknown as { _loadedAssetId?: string; _loadedCkKey?: string })._loadedAssetId =
      mapEntity.assetId;
    (sprite as unknown as { _loadedCkKey?: string })._loadedCkKey = 'no_ck';
    const spritesMap = (mapsLayer as unknown as { spriteMap: Map<string, Sprite> }).spriteMap;
    spritesMap.set(mapEntity.id, sprite);
    mapsLayer.addChild(sprite);

    await mapsLayer.syncEntities([mapEntity]);

    // El ancho y alto visual del sprite (tex.width * sprite.scale.x) debe ser exactamente
    // map_size × pixels_per_grid × entity.scaleX = 12 * 128 * (70/128) = 840 px
    const expectedWidth = parsed.mapData.gridWidth * parsed.mapData.pixelsPerGrid * scale;
    const expectedHeight = parsed.mapData.gridHeight * parsed.mapData.pixelsPerGrid * scale;
    expect(mockTex.width * sprite.scale.x).toBeCloseTo(expectedWidth, 3);
    expect(mockTex.height * sprite.scale.y).toBeCloseTo(expectedHeight, 3);
  });

  // ── 3. Caminos y paredes en la exportación: ribbon orientado a lo largo de la curva ──
  it('drawTexturedRibbonPolyline dibuja segmentos orientados y continuos con flipSide y sombra opcional', () => {
    const calls: string[] = [];
    const ctx = {
      save: vi.fn(() => calls.push('save')),
      restore: vi.fn(() => calls.push('restore')),
      beginPath: vi.fn(() => calls.push('beginPath')),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      clip: vi.fn(() => calls.push('clip')),
      translate: vi.fn(() => calls.push('translate')),
      rotate: vi.fn(() => calls.push('rotate')),
      scale: vi.fn(() => calls.push('scale')),
      drawImage: vi.fn(() => calls.push('drawImage')),
      stroke: vi.fn(() => calls.push('stroke')),
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'round',
      lineJoin: 'round',
      globalAlpha: 1
    } as unknown as CanvasRenderingContext2D;

    const fakeImg = { width: 512, height: 128 } as unknown as CanvasImageSource;
    const pts = [
      { x: 0, y: 0 },
      { x: 200, y: 20 },
      { x: 400, y: 120 },
      { x: 600, y: 120 }
    ];

    drawTexturedRibbonPolyline(ctx, pts, false, fakeImg, 100, 1, 1, {
      flipSide: true,
      castShadow: true
    });

    // Sombra de pared dibujada con stroke antes de las bandas texturizadas
    expect((ctx.stroke as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThanOrEqual(
      1
    );
    // Cada segmento dibuja con orientación (rotate) y tiling continuo (drawImage)
    expect((ctx.rotate as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
      pts.length - 1
    );
    expect((ctx.scale as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
      pts.length - 1
    );
    expect((ctx.drawImage as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThanOrEqual(
      pts.length - 1
    );
  });

  // ── 4. Caminos editables: mover punto, insertar en tramo, borrar punto seleccionado ──
  it('caminos editables: mover punto de control, añadir punto en tramo y borrar el punto seleccionado', () => {
    const path: EditorPathShape = createEditorPathShape({
      assetRef: { folderId: 'f1', relativePath: 'textures/paths/cobble.png' },
      points: [
        { x: 100, y: 100 },
        { x: 300, y: 100 },
        { x: 500, y: 200 }
      ],
      widthPx: 96
    });

    // 1. Mover el segundo punto de control
    const moved = updateEditorPathPoint(path, 1, 320, 160);
    expect(moved.points[1]).toEqual({ x: 320, y: 160 });
    expect(moved.points).toHaveLength(3);

    // 2. Insertar un nuevo punto en el primer tramo (doble clic)
    const inserted = insertPointOnShapeSegment(moved, 0, {
      x: 210,
      y: 130
    });
    expect(inserted.points).toHaveLength(4);
    expect(inserted.points[1]).toEqual({ x: 210, y: 130 });

    // 3. Borrar el punto seleccionado (Supr) preservando el resto del camino
    const afterDelete = removePointFromShape(inserted, 1, 2);
    expect(afterDelete.points).toHaveLength(3);
    expect(afterDelete.points[1]).toEqual({ x: 320, y: 160 });
  });

  // ── 5. Líquidos: "Respetar paredes" y capa "Sobre el suelo" vs "Bajo el suelo" ──
  it('líquidos con Respetar paredes se recortan en la pared y sin la opción la cruzan', () => {
    const cols = 10;
    const rows = 8;
    const ppg = 256;
    const liqWithWalls = createEmptyLiquidData(cols, rows);
    const liqNoWalls = createEmptyLiquidData(cols, rows);

    // Pared vertical en x = 5 casillas (5 * 256 = 1280 px) de y = 0 a y = 8 casillas
    const wallSegsMask = convertSolidSegmentsToLiquidMaskCoords(
      [
        {
          p1: { x: 5 * ppg, y: 0 },
          p2: { x: 5 * ppg, y: rows * ppg }
        }
      ],
      cols,
      rows,
      ppg,
      liqWithWalls.maskWidth,
      liqWithWalls.maskHeight
    );

    const wallMaskX = Math.round(wallSegsMask[0].p1.x);
    const cursorX = wallMaskX - 4; // 4 px de máscara a la izquierda de la pared
    const cursorY = Math.round(liqWithWalls.maskHeight / 2);

    applyLiquidBrushStamp(liqWithWalls, {
      cx: cursorX,
      cy: cursorY,
      radiusMaskPx: 12,
      liquidType: 'water',
      hardness: 0.9,
      opacity: 1,
      mode: 'paint',
      placement: 'below_floor',
      wallSegmentsInMaskCoords: wallSegsMask
    });

    applyLiquidBrushStamp(liqNoWalls, {
      cx: cursorX,
      cy: cursorY,
      radiusMaskPx: 12,
      liquidType: 'water',
      hardness: 0.9,
      opacity: 1,
      mode: 'paint',
      placement: 'below_floor'
    });

    const maskW = liqWithWalls.maskWidth;
    const idxLeft = cursorY * maskW + (wallMaskX - 3);
    const idxRight = cursorY * maskW + (wallMaskX + 3);

    // Con Respetar paredes: pintado en el lado del cursor, 0 al otro lado de la pared
    expect(liqWithWalls.masks.water![idxLeft]).toBeGreaterThan(200);
    expect(liqWithWalls.masks.water![idxRight]).toBe(0);

    // Sin Respetar paredes: cruza al otro lado de la pared
    expect(liqNoWalls.masks.water![idxLeft]).toBeGreaterThan(200);
    expect(liqNoWalls.masks.water![idxRight]).toBeGreaterThan(200);
  });

  it('líquidos soportan capas independientes Bajo el suelo y Sobre el suelo', () => {
    const liq = createEmptyLiquidData(8, 6);

    // Pintar agua bajo el suelo en (20, 20)
    applyLiquidBrushStamp(liq, {
      cx: 20,
      cy: 20,
      radiusMaskPx: 6,
      liquidType: 'water',
      hardness: 0.9,
      opacity: 1,
      mode: 'paint',
      placement: 'below_floor'
    });

    // Pintar ácido sobre el suelo en (80, 40)
    applyLiquidBrushStamp(liq, {
      cx: 80,
      cy: 40,
      radiusMaskPx: 6,
      liquidType: 'acid',
      hardness: 0.9,
      opacity: 1,
      mode: 'paint',
      placement: 'above_floor'
    });

    expect(hasPaintedLiquidPixels(liq, 'below_floor')).toBe(true);
    expect(hasPaintedLiquidPixels(liq, 'above_floor')).toBe(true);
    expect(liq.masks.acid).toBeUndefined();
    expect(liq.aboveFloorMasks?.water).toBeUndefined();

    const rgbaBelow = new Uint8ClampedArray(liq.maskWidth * liq.maskHeight * 4);
    const rgbaAbove = new Uint8ClampedArray(liq.maskWidth * liq.maskHeight * 4);
    renderLiquidToRgba(liq, rgbaBelow, 0, { placement: 'below_floor' });
    renderLiquidToRgba(liq, rgbaAbove, 0, { placement: 'above_floor' });

    const pxBelowAlpha = rgbaBelow[(20 * liq.maskWidth + 20) * 4 + 3];
    const pxBelowAtAboveSpot = rgbaBelow[(40 * liq.maskWidth + 80) * 4 + 3];
    const pxAboveAlpha = rgbaAbove[(40 * liq.maskWidth + 80) * 4 + 3];
    const pxAboveAtBelowSpot = rgbaAbove[(20 * liq.maskWidth + 20) * 4 + 3];

    expect(pxBelowAlpha).toBeGreaterThan(100);
    expect(pxBelowAtAboveSpot).toBe(0);
    expect(pxAboveAlpha).toBeGreaterThan(100);
    expect(pxAboveAtBelowSpot).toBe(0);
  });
});
