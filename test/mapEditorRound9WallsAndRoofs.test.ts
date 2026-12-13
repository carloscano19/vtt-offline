import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { Entity } from '../src/types/entity';
import {
  getAllWallSegments,
  isMovementBlockedByWall
} from '../src/modules/walls/wallManager';
import { visionManager } from '../src/modules/vision/visionManager';
import { lightManager } from '../src/modules/lights/lightManager';
import { parseUVTT } from '../src/modules/import/uvttParser';
import { createEditorMapDocument } from '../src/modules/mapEditor/editorMapStorage';
import { createEditorWallShape } from '../src/modules/mapEditor/wallAndPortalEngine';
import { buildDd2vttDocument } from '../src/modules/mapEditor/dd2vttExporter';

describe('Ronda 9 — Punto 1: Tipos de pared (wall / low / window) en Editor y VTT', () => {
  it('visión y luz atraviesan paredes "low" y "window", pero el movimiento queda bloqueado por los tres tipos', () => {
    const mapEntity: Entity = {
      id: 'map-kinds',
      type: 'map',
      name: 'Corral',
      assetId: 'asset-corral',
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 0,
      visibleToPlayers: true,
      mapData: {
        gridWidth: 10,
        gridHeight: 6,
        pixelsPerGrid: 100,
        walls: [
          // Muro alto en x=200 (bloquea vista, luz y paso)
          { p1: { x: 200, y: -1000 }, p2: { x: 200, y: 1600 }, kind: 'wall' },
          // Valla baja en x=400 (NO bloquea vista ni luz, SÍ bloquea paso)
          { p1: { x: 400, y: -1000 }, p2: { x: 400, y: 1600 }, kind: 'low' },
          // Ventana en x=600 (NO bloquea vista ni luz, SÍ bloquea paso)
          { p1: { x: 600, y: -1000 }, p2: { x: 600, y: 1600 }, kind: 'window' }
        ],
        portals: [],
        lights: [
          {
            position: { x: 500, y: 300 },
            range: 400,
            color: '#ffaa44',
            intensity: 1,
            shadows: true
          }
        ]
      }
    };

    const pj: Entity = {
      id: 'pj-scout',
      type: 'token',
      name: 'Explorador',
      side: 'jugador',
      x: 500,
      y: 300,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      vision: {
        active: true,
        brightRangeInSquares: 6,
        dimRangeInSquares: 0,
        hardness: 0.5,
        shape: 'circle',
        illuminates: true
      }
    };

    const torch: Entity = {
      id: 'light-1',
      type: 'light',
      name: 'Antorcha',
      x: 500,
      y: 300,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 8,
      visibleToPlayers: true,
      light: {
        active: true,
        color: '#ffaa44',
        intensity: 1,
        brightRangeInSquares: 4,
        dimRangeInSquares: 2,
        shape: 'circle',
        shadows: true
      }
    };

    const entities = [mapEntity, pj, torch];

    // 1. Movimiento bloqueado por los tres tipos ('wall', 'low', 'window')
    expect(isMovementBlockedByWall({ x: 150, y: 300 }, { x: 250, y: 300 }, entities)).toBe(true); // wall
    expect(isMovementBlockedByWall({ x: 350, y: 300 }, { x: 450, y: 300 }, entities)).toBe(true); // low
    expect(isMovementBlockedByWall({ x: 550, y: 300 }, { x: 650, y: 300 }, entities)).toBe(true); // window

    // 2. Visión y luz solo reciben el segmento 'wall' (ignoran 'low' y 'window')
    const visionSegs = getAllWallSegments(entities, undefined, { purpose: 'vision' });
    const lightSegs = getAllWallSegments(entities, undefined, { purpose: 'light' });
    const moveSegs = getAllWallSegments(entities, undefined, { purpose: 'movement' });
    expect(visionSegs).toHaveLength(1);
    expect(visionSegs[0].p1.x).toBe(200);
    expect(lightSegs).toHaveLength(1);
    expect(lightSegs[0].p1.x).toBe(200);
    expect(moveSegs).toHaveLength(3);

    // 3. El polígono de visión del PJ en x=500 atraviesa x=400 ('low') hasta x=200 ('wall') y atraviesa x=600 ('window') hacia la derecha
    const vis = visionManager.getTokensVisibility(entities, 100);
    expect(vis).toHaveLength(1);
    const maxVisX = Math.max(...vis[0].totalPolygon.map((p) => p.x));
    const minVisX = Math.min(...vis[0].totalPolygon.map((p) => p.x));
    expect(maxVisX).toBeGreaterThan(750); // atraviesa la ventana en x=600
    expect(minVisX).toBeCloseTo(200, 0); // atraviesa la valla en x=400 y se detiene en el muro en x=200

    // 4. La luz del mapa en x=500 también atraviesa x=400 y x=600 y se detiene en x=200
    const lights = lightManager.getLightsVisibility(entities, 100);
    expect(lights).toHaveLength(1);
    const lightPoly = lights[0].totalPolygon || lights[0].brightPolygon;
    const maxLightX = Math.max(...lightPoly.map((p) => p.x));
    const minLightX = Math.min(...lightPoly.map((p) => p.x));
    expect(maxLightX).toBeGreaterThan(700);
    expect(minLightX).toBeCloseTo(200, 0);
  });

  it('retrocompatibilidad: un mapa antiguo sin campo kind en walls bloquea vista, luz y movimiento igual que antes', () => {
    const legacyMap: Entity = {
      id: 'map-legacy',
      type: 'map',
      name: 'Antiguo',
      assetId: 'asset-legacy',
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 0,
      visibleToPlayers: true,
      mapData: {
        gridWidth: 8,
        gridHeight: 6,
        pixelsPerGrid: 100,
        walls: [{ p1: { x: 300, y: 0 }, p2: { x: 300, y: 600 } }],
        portals: [],
        lights: []
      }
    };

    expect(getAllWallSegments([legacyMap], undefined, { purpose: 'vision' })).toHaveLength(1);
    expect(getAllWallSegments([legacyMap], undefined, { purpose: 'light' })).toHaveLength(1);
    expect(isMovementBlockedByWall({ x: 250, y: 300 }, { x: 350, y: 300 }, [legacyMap])).toBe(true);
  });

  it('ida y vuelta .dd2vtt con los tres tipos: line_of_sight solo lleva "wall" y wall_kinds_ext conserva "low" y "window"', async () => {
    const doc = createEditorMapDocument({ name: 'Prueba tipos', cols: 10, rows: 8, pixelsPerGrid: 100 });
    doc.walls = [
      createEditorWallShape({
        points: [{ x: 100, y: 100 }, { x: 500, y: 100 }],
        closed: false,
        assetRef: { folderId: '', relativePath: '' },
        kind: 'wall'
      }),
      createEditorWallShape({
        points: [{ x: 100, y: 300 }, { x: 500, y: 300 }],
        closed: false,
        assetRef: { folderId: '', relativePath: '' },
        kind: 'low'
      }),
      createEditorWallShape({
        points: [{ x: 100, y: 500 }, { x: 500, y: 500 }],
        closed: false,
        assetRef: { folderId: '', relativePath: '' },
        kind: 'window'
      })
    ];

    const tinyPng =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const uvtt = buildDd2vttDocument(doc, {
      imageBase64: tinyPng,
      exportPixelsPerGrid: 100
    });

    // line_of_sight solo tiene la pared 'wall'
    expect(uvtt.line_of_sight).toHaveLength(1);
    expect(uvtt.wall_kinds_ext).toHaveLength(2);
    expect(uvtt.wall_kinds_ext!.map((w) => w.kind).sort()).toEqual(['low', 'window']);

    // parseUVTT reconstruye las 3 paredes con sus tipos correctos
    const parsed = await parseUVTT(JSON.stringify(uvtt));
    expect(parsed.mapData.walls).toHaveLength(3);
    expect(parsed.mapData.walls.filter((w) => !w.kind || w.kind === 'wall')).toHaveLength(1);
    expect(parsed.mapData.walls.filter((w) => w.kind === 'low')).toHaveLength(1);
    expect(parsed.mapData.walls.filter((w) => w.kind === 'window')).toHaveLength(1);
  });
});
