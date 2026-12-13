import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { db, getAllAssets } from '../src/db/dexie';
import { parseUVTT } from '../src/modules/import/uvttParser';
import { importEditorDd2vttToLibrary } from '../src/modules/import/mapEditorToLibraryBridge';
import { cloudSync } from '../src/modules/sync/cloudSync';
import {
  buildDd2vttDocument,
  estimateDd2vttExportBytes,
  getDefaultExportPixelsPerGrid
} from '../src/modules/mapEditor/dd2vttExporter';
import { createAndSaveEditorMap } from '../src/modules/mapEditor/editorMapStorage';
import {
  createRoomFloorAndWalls,
  snapPointToHalfGrid
} from '../src/modules/mapEditor/roomBuilderEngine';
import {
  createEditorPortalShape,
  snapPortalToNearestWall,
  syncWallsSolidSegmentsWithPortals
} from '../src/modules/mapEditor/wallAndPortalEngine';
import { createEditorLight } from '../src/modules/mapEditor/lightEngine';
import { createPolygonRoofZone } from '../src/modules/mapEditor/roofAndLayersEngine';
import { isRoofHiddenForEntities } from '../src/pixi/layers/RoofsLayer';
import type { Entity } from '../src/types/entity';

// PNG 1×1 válido en base64 (89 50 4E 47 ...)
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';

describe('Editor de Mapas — Ronda 6 (Sala sobre imagen, Exportación .dd2vtt ida y vuelta, Jugar este mapa y Tejados en el VTT)', () => {
  beforeEach(async () => {
    await db.editorMaps.clear();
    await db.assets.clear();
    vi.spyOn(cloudSync, 'enqueueUpload').mockImplementation(() => {});
  });

  afterEach(async () => {
    await db.editorMaps.clear();
    await db.assets.clear();
    vi.restoreAllMocks();
  });

  it('1. Sala sobre imagen: crea SOLO paredes de visión (sin suelo), con imán a media casilla y opción de tejado con la misma forma', () => {
    const snapped = snapPointToHalfGrid({ x: 118, y: 162 }, 80);
    // Media casilla = 40 px -> 118 -> 120, 162 -> 160
    expect(snapped).toEqual({ x: 120, y: 160 });

    const room = createRoomFloorAndWalls({
      kind: 'rectangle',
      points: [
        { x: 80, y: 80 },
        { x: 320, y: 80 },
        { x: 320, y: 240 },
        { x: 80, y: 240 }
      ],
      floorAssetRef: { folderId: 'f1', relativePath: 'patterns/wood.png', name: 'Madera' },
      wallAssetRef: { folderId: 'f1', relativePath: 'walls/stone.png', name: 'Piedra' },
      isBaseImageMap: true,
      createRoof: true,
      roofFillColor: '#7a412e'
    });

    expect(room).not.toBeNull();
    // Sobre imagen base nunca se crea suelo ni pared con textura encima del arte
    expect(room!.floorPattern).toBeNull();
    expect(room!.wall.closed).toBe(true);
    expect(room!.wall.assetRef.relativePath).toBe('');
    expect(room!.wall.solidSegments?.length).toBe(4);
    // Casilla "Crear también tejado con esta forma"
    expect(room!.roof).not.toBeNull();
    expect(room!.roof!.contour).toHaveLength(4);
    expect(room!.roof!.fillColor).toBe('#7a412e');
  });

  it('2. Ida y vuelta .dd2vtt: exportar mapa con paredes, puerta, luz y tejado → parseUVTT devuelve las mismas paredes, portales, luces y tejados', async () => {
    let doc = await createAndSaveEditorMap({
      name: 'Posada del Roble',
      cols: 12,
      rows: 8,
      pixelsPerGrid: 256
    });

    // Sala de 4×3 casillas: [2..6] × [2..5] en casillas ([512..1536] × [512..1280] en px del editor)
    const builtRoom = createRoomFloorAndWalls({
      kind: 'rectangle',
      points: [
        { x: 512, y: 512 },
        { x: 1536, y: 512 },
        { x: 1536, y: 1280 },
        { x: 512, y: 1280 }
      ],
      floorAssetRef: null,
      wallAssetRef: null
    })!;

    // Puerta cerrada en el muro norte en (1024, 512) = casilla (4, 2), ancho 1 casilla (256 px)
    const snap = snapPortalToNearestWall([builtRoom.wall], 1024, 512, 256, 80)!;
    const door = createEditorPortalShape({
      snap,
      assetRef: { folderId: '', relativePath: '' },
      widthPx: 256,
      kind: 'door',
      isOpen: false,
      flipped180: false,
      zIndex: 0
    });
    const syncedWalls = syncWallsSolidSegmentsWithPortals([builtRoom.wall], [door]);

    // Luz cálida en el centro de la sala (1024, 896) = casilla (4, 3.5), alcance 6 casillas
    const light = createEditorLight({
      x: 1024,
      y: 896,
      color: '#ff9e3d',
      brightRadiusCells: 3,
      dimRadiusCells: 6,
      intensity: 1,
      flicker: true,
      shadows: true
    });

    // Tejado sobre la sala
    const roof = createPolygonRoofZone({
      points: [
        { x: 512, y: 512 },
        { x: 1536, y: 512 },
        { x: 1536, y: 1280 },
        { x: 512, y: 1280 }
      ],
      assetRef: { folderId: '', relativePath: '' },
      fillColor: '#6b3e2e',
      name: 'Tejado Posada',
      rotationDeg: 0,
      scale: 1,
      opacity: 1,
      castShadow: true,
      zIndex: 0
    })!;

    doc = {
      ...doc,
      walls: syncedWalls,
      portals: [door],
      lights: [light],
      roofs: [roof]
    };

    // Calidad por defecto sin imagen base = 128 px/casilla
    expect(getDefaultExportPixelsPerGrid(doc)).toBe(128);
    const estimate = estimateDd2vttExportBytes(doc, 128);
    expect(estimate.widthPx).toBe(12 * 128);
    expect(estimate.heightPx).toBe(8 * 128);
    expect(estimate.exceeds40Mb).toBe(false);

    // Exportar a UVTTData a 128 px/casilla y parsear de vuelta con uvttParser.ts
    const uvtt = buildDd2vttDocument(doc, {
      imageBase64: TINY_PNG_BASE64,
      exportPixelsPerGrid: 128,
      roofImagesById: { [roof.id]: TINY_PNG_BASE64 }
    });
    const jsonString = JSON.stringify(uvtt);
    const parsed = parseUVTT(jsonString);

    expect(parsed.mimeType).toBe('image/png');
    expect(parsed.pixelsPerGrid).toBe(128);
    expect(parsed.gridWidth).toBe(12);
    expect(parsed.gridHeight).toBe(8);
    expect(parsed.widthPx).toBe(1536);
    expect(parsed.heightPx).toBe(1024);

    // Paredes: 4 lados con 1 hueco de puerta en el muro norte -> 5 segmentos sólidos
    expect(parsed.mapData.walls.length).toBeGreaterThanOrEqual(4);

    // Portal: posición en casilla (4, 2) -> (512, 256) a 128 px/casilla, cerrada por defecto
    expect(parsed.mapData.portals).toHaveLength(1);
    expect(parsed.mapData.portals[0].closed).toBe(true);
    expect(parsed.mapData.portals[0].position.x).toBeCloseTo(4 * 128, 1);
    expect(parsed.mapData.portals[0].position.y).toBeCloseTo(2 * 128, 1);
    const portalWidthParsed = Math.hypot(
      parsed.mapData.portals[0].bounds[1].x - parsed.mapData.portals[0].bounds[0].x,
      parsed.mapData.portals[0].bounds[1].y - parsed.mapData.portals[0].bounds[0].y
    );
    expect(portalWidthParsed).toBeCloseTo(128, 1);

    // Luz: posición (4, 3.5) -> (512, 448), rango 6 * 128 = 768, color #ff9e3d
    expect(parsed.mapData.lights).toHaveLength(1);
    expect(parsed.mapData.lights[0].position.x).toBeCloseTo(4 * 128, 1);
    expect(parsed.mapData.lights[0].position.y).toBeCloseTo(3.5 * 128, 1);
    expect(parsed.mapData.lights[0].range).toBeCloseTo(6 * 128, 1);
    expect(parsed.mapData.lights[0].color.toLowerCase()).toBe('#ff9e3d');

    // Tejado: contorno convertido a píxeles locales del mapa ([256..768] × [256..640] a 128 px/casilla)
    expect(parsed.mapData.roofs).toHaveLength(1);
    expect(parsed.mapData.roofs![0].name).toBe('Tejado Posada');
    expect(parsed.mapData.roofs![0].contour).toHaveLength(4);
    expect(parsed.mapData.roofs![0].contour[0]).toEqual({ x: 256, y: 256 });
    expect(parsed.mapData.roofs![0].contour[2]).toEqual({ x: 768, y: 640 });
    expect(parsed.mapData.roofs![0].image).toBe(TINY_PNG_BASE64);
  });

  it('3. Retrocompatibilidad: un .dd2vtt clásico SIN campo roofs se importa exactamente igual que antes', () => {
    const classicDd2vtt = JSON.stringify({
      format: 0.3,
      resolution: {
        map_origin: { x: 0, y: 0 },
        map_size: { x: 10, y: 8 },
        pixels_per_grid: 70
      },
      image: TINY_PNG_BASE64,
      line_of_sight: [
        [
          { x: 1, y: 1 },
          { x: 5, y: 1 }
        ]
      ],
      portals: [
        {
          position: { x: 3, y: 1 },
          bounds: [
            { x: 2.5, y: 1 },
            { x: 3.5, y: 1 }
          ],
          rotation: 0,
          closed: true
        }
      ],
      lights: [
        {
          position: { x: 4, y: 4 },
          range: 4,
          intensity: 1,
          color: 'ffffaa00',
          shadows: true
        }
      ]
    });

    const parsed = parseUVTT(classicDd2vtt);
    expect(parsed.mapData.roofs).toBeUndefined();
    expect(parsed.mapData.walls).toHaveLength(1);
    expect(parsed.mapData.portals).toHaveLength(1);
    expect(parsed.mapData.lights).toHaveLength(1);
  });

  it('4. "Jugar este mapa": añade el .dd2vtt a la Biblioteca del VTT y avisa para Reemplazar o Crear copia al reexportar', async () => {
    const doc = await createAndSaveEditorMap({
      name: 'Cripta del Norte',
      cols: 10,
      rows: 8,
      pixelsPerGrid: 128
    });
    const uvtt = buildDd2vttDocument(doc, {
      imageBase64: TINY_PNG_BASE64,
      exportPixelsPerGrid: 128
    });
    const dd2vttJson = JSON.stringify(uvtt);

    // 1.ª exportación -> se añade directamente a la Biblioteca
    const first = await importEditorDd2vttToLibrary({
      editorMapId: doc.id,
      mapName: doc.name,
      dd2vttJson,
      mode: 'check'
    });
    expect(first.status).toBe('ok');
    expect(await getAllAssets()).toHaveLength(1);

    // 2.ª exportación -> detecta conflicto y pregunta Reemplazar / Crear copia
    const conflict = await importEditorDd2vttToLibrary({
      editorMapId: doc.id,
      mapName: doc.name,
      dd2vttJson,
      mode: 'check'
    });
    expect(conflict.status).toBe('conflict');

    // Reemplazar mantiene el mismo ID y 1 solo asset
    const replaced = await importEditorDd2vttToLibrary({
      editorMapId: doc.id,
      mapName: doc.name,
      dd2vttJson,
      mode: 'replace'
    });
    expect(replaced.status).toBe('ok');
    if (replaced.status === 'ok' && first.status === 'ok') {
      expect(replaced.assetId).toBe(first.assetId);
      expect(replaced.replaced).toBe(true);
    }
    expect(await getAllAssets()).toHaveLength(1);

    // Crear copia añade un 2.º asset con sufijo "(copia)"
    const copied = await importEditorDd2vttToLibrary({
      editorMapId: doc.id,
      mapName: doc.name,
      dd2vttJson,
      mode: 'copy'
    });
    expect(copied.status).toBe('ok');
    expect(await getAllAssets()).toHaveLength(2);
  });

  it('5. Tejados en el VTT: se dibujan encima del mapa y debajo de fichas, se ocultan automáticamente con PJ dentro y respetan manualHidden', () => {
    const mapEntity: Entity = {
      id: 'map_1',
      type: 'map',
      name: 'Posada',
      x: 100,
      y: 100,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 0,
      visibleToPlayers: true,
      mapData: {
        pixelsPerGrid: 100,
        gridWidth: 10,
        gridHeight: 8,
        walls: [],
        portals: [],
        lights: [],
        roofs: [
          {
            id: 'roof_1',
            name: 'Tejado principal',
            contour: [
              { x: 100, y: 100 },
              { x: 400, y: 100 },
              { x: 400, y: 300 },
              { x: 100, y: 300 }
            ],
            image: TINY_PNG_BASE64,
            manualHidden: false
          }
        ]
      }
    };

    const roof = mapEntity.mapData!.roofs![0];

    const enemyInside: Entity = {
      id: 'tok_enemy',
      type: 'token',
      name: 'Orco',
      side: 'enemigo',
      x: 300, // local (200, 200) -> dentro del tejado
      y: 300,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true
    };
    const pjOutside: Entity = {
      id: 'tok_pj_out',
      type: 'token',
      name: 'Elara',
      side: 'jugador',
      x: 150, // local (50, 50) -> fuera del tejado
      y: 150,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true
    };
    const pjInside: Entity = {
      id: 'tok_pj_in',
      type: 'token',
      name: 'Thorin',
      side: 'jugador',
      x: 350, // local (250, 200) -> dentro del tejado
      y: 300,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true
    };

    // Sin PJ dentro (aunque haya enemigo dentro) -> tejado visible
    expect(isRoofHiddenForEntities(mapEntity, roof, [mapEntity, enemyInside, pjOutside])).toBe(
      false
    );

    // Cuando entra un PJ dentro del contorno -> tejado se oculta automáticamente
    expect(isRoofHiddenForEntities(mapEntity, roof, [mapEntity, pjInside])).toBe(true);

    // Si el máster oculta el tejado manualmente -> oculto aunque no haya PJ dentro
    expect(
      isRoofHiddenForEntities(mapEntity, { ...roof, manualHidden: true }, [mapEntity, pjOutside])
    ).toBe(true);

    // Orden de capas en PixiRenderer: MapsLayer < RoofsLayer < PlayfieldLayer (tokens)
    const rendererSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/pixi/PixiRenderer.ts'),
      'utf8'
    );
    const mapsIdx = rendererSrc.indexOf('this.worldContainer.addChild(this.mapsLayer)');
    const roofsIdx = rendererSrc.indexOf('this.worldContainer.addChild(this.roofsLayer)');
    const playfieldIdx = rendererSrc.indexOf('this.worldContainer.addChild(this.playfieldLayer)');
    expect(mapsIdx).toBeGreaterThan(0);
    expect(roofsIdx).toBeGreaterThan(mapsIdx);
    expect(playfieldIdx).toBeGreaterThan(roofsIdx);
  });
});
