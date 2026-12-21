import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { Entity } from '../src/types/entity';
import {
  computeRoofVisionMaskData,
  isRoofHiddenForEntities,
  RoofsLayer
} from '../src/pixi/layers/RoofsLayer';
import {
  countMapPortalsAndDoors,
  parseUVTT
} from '../src/modules/import/uvttParser';
import {
  createEditorPortalShape,
  createEditorWallShape,
  findPortalEndpointHandleAt,
  resizePortalByEndpointDrag,
  resolvePortalWidthPxFromCells,
  snapPortalToNearestWall,
  updatePortalProperties
} from '../src/modules/mapEditor/wallAndPortalEngine';

function buildHouseWithDoorScenario(opts: {
  doorOpen: boolean;
  pjX: number;
  pjY: number;
  brightRangeInSquares?: number;
  manualHidden?: boolean;
}): { mapEntity: Entity; entities: Entity[] } {
  const gridSize = 100;
  // Casa rectangular: x ∈ [200, 600], y ∈ [100, 400] (4×3 casillas)
  // Puerta en la pared oeste: x = 200, y ∈ [200, 300] (1 casilla)
  const mapEntity: Entity = {
    id: 'map-house',
    type: 'map',
    name: 'Casa',
    assetId: 'asset-map-house',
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
      pixelsPerGrid: gridSize,
      walls: [
        // Pared norte
        { p1: { x: 200, y: 100 }, p2: { x: 600, y: 100 } },
        // Pared este
        { p1: { x: 600, y: 100 }, p2: { x: 600, y: 400 } },
        // Pared sur
        { p1: { x: 600, y: 400 }, p2: { x: 200, y: 400 } },
        // Pared oeste superior (hasta la puerta y=200)
        { p1: { x: 200, y: 100 }, p2: { x: 200, y: 200 } },
        // Pared oeste inferior (desde la puerta y=300)
        { p1: { x: 200, y: 300 }, p2: { x: 200, y: 400 } }
      ],
      portals: [],
      lights: [],
      roofs: [
        {
          id: 'roof-house',
          name: 'Tejado Casa',
          contour: [
            { x: 200, y: 100 },
            { x: 600, y: 100 },
            { x: 600, y: 400 },
            { x: 200, y: 400 }
          ],
          imageAssetId: 'asset-roof-1',
          manualHidden: Boolean(opts.manualHidden)
        }
      ]
    }
  };

  const doorEntity: Entity = {
    id: 'door-west',
    type: 'door',
    name: 'Puerta principal',
    mapId: mapEntity.id,
    x: 200,
    y: 250,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 5,
    visibleToPlayers: true,
    door: {
      p1: { x: 200, y: 200 },
      p2: { x: 200, y: 300 },
      isOpen: opts.doorOpen,
      isLocked: false
    }
  };

  const pjToken: Entity = {
    id: 'pj-1',
    type: 'token',
    name: 'Aragorn',
    side: 'jugador',
    x: opts.pjX,
    y: opts.pjY,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    vision: {
      active: true,
      brightRangeInSquares: opts.brightRangeInSquares ?? 6,
      dimRangeInSquares: 2,
      hardness: 0.5,
      shape: 'circle',
      illuminates: true
    }
  };

  return { mapEntity, entities: [mapEntity, doorEntity, pjToken] };
}

describe('Ronda 8 — Punto 1: Tejados y polígono de visión (VTT)', () => {
  it('con PJ fuera y puerta CERRADA, la pared/puerta corta la vista y el tejado sigue visible', () => {
    const { mapEntity, entities } = buildHouseWithDoorScenario({
      doorOpen: false,
      pjX: 120,
      pjY: 250
    });
    const roof = mapEntity.mapData!.roofs![0];
    expect(isRoofHiddenForEntities(mapEntity, roof, entities, undefined, 100)).toBe(false);
  });

  it('con PJ fuera mirando por una puerta ABIERTA, el tejado se mantiene pero recorta un agujero en el interior visto', () => {
    const { mapEntity, entities } = buildHouseWithDoorScenario({
      doorOpen: true,
      pjX: 120,
      pjY: 250
    });
    const roof = mapEntity.mapData!.roofs![0];
    expect(isRoofHiddenForEntities(mapEntity, roof, entities, undefined, 100)).toBe(false);
    const mask = computeRoofVisionMaskData({
      mapEntity,
      roof,
      entities,
      gridSize: 100
    });
    expect((mask.interiorHole?.length ?? 0) > 0).toBe(true);
  });

  it('con puerta ABIERTA pero alcance de visión demasiado corto para llegar al interior, el tejado sigue visible', () => {
    const { mapEntity, entities } = buildHouseWithDoorScenario({
      doorOpen: true,
      pjX: 20,
      pjY: 250,
      brightRangeInSquares: 1 // 100 px + 0..200 px: comprobemos con alcance real corto
    });
    // Ajustar alcance total a 1 casilla (100 px desde x=20 -> llega hasta x=120, no entra en x=200)
    const pj = entities.find((e) => e.id === 'pj-1')!;
    pj.vision!.brightRangeInSquares = 1;
    pj.vision!.dimRangeInSquares = 0;

    const roof = mapEntity.mapData!.roofs![0];
    expect(isRoofHiddenForEntities(mapEntity, roof, entities, undefined, 100)).toBe(false);
  });

  it('el botón manual del máster (manualHidden) oculta el tejado incluso con puerta cerrada y PJ fuera', () => {
    const { mapEntity, entities } = buildHouseWithDoorScenario({
      doorOpen: false,
      pjX: 50,
      pjY: 250,
      manualHidden: true
    });
    const roof = mapEntity.mapData!.roofs![0];
    expect(isRoofHiddenForEntities(mapEntity, roof, entities, undefined, 100)).toBe(true);
  });

  it('RoofsLayer actualiza visibilidad en máster y jugadores y reutiliza caché si solo se mueve un PNJ', () => {
    const { entities } = buildHouseWithDoorScenario({
      doorOpen: false,
      pjX: 120,
      pjY: 250
    });
    const npc: Entity = {
      id: 'npc-1',
      type: 'token',
      name: 'Orco',
      side: 'enemigo',
      x: 350,
      y: 250,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true
    };
    const all = [...entities, npc];

    const masterLayer = new RoofsLayer(true);
    const playerLayer = new RoofsLayer(false);

    masterLayer.syncEntities(all, undefined, 100);
    playerLayer.syncEntities(all, undefined, 100);

    const getRoofSprite = (layer: RoofsLayer) =>
      ((layer.children[0] as unknown as { children: Array<{ visible: boolean }> }).children[0]);

    expect(getRoofSprite(masterLayer).visible).toBe(true);
    expect(getRoofSprite(playerLayer).visible).toBe(true);

    // Mover solo el PNJ no debe cambiar nada
    npc.x = 420;
    masterLayer.syncEntities(all, undefined, 100);
    expect(getRoofSprite(masterLayer).visible).toBe(true);

    // Entrar el PJ dentro del contorno oculta el tejado tanto en el máster como en los jugadores
    const pj = all.find((e) => e.id === 'pj-1')!;
    pj.x = 350;
    pj.y = 250;
    masterLayer.syncEntities(all, undefined, 100);
    playerLayer.syncEntities(all, undefined, 100);

    expect(getRoofSprite(masterLayer).visible).toBe(false);
    expect(getRoofSprite(playerLayer).visible).toBe(false);
  });
});

describe('Ronda 8 — Punto 2: Puertas de 1 casilla y redimensionado por extremos (Editor)', () => {
  it('calcula el ancho por defecto de puerta como exactamente 1 casilla según pixelsPerGrid', () => {
    expect(resolvePortalWidthPxFromCells(80.5)).toBe(80.5);
    expect(resolvePortalWidthPxFromCells(256)).toBe(256);
    expect(resolvePortalWidthPxFromCells(80.5, 1.5)).toBe(120.75);
    expect(resolvePortalWidthPxFromCells(80.5, 0.5)).toBe(40.25);
  });

  it('detecta el extremo de una puerta existente y redimensiona a lo largo de la pared con imán a media casilla', () => {
    const ppg = 80;
    const wall = createEditorWallShape({
      points: [
        { x: 0, y: 160 },
        { x: 640, y: 160 }
      ],
      closed: false,
      assetRef: { folderId: 'p1', relativePath: 'wall.png' }
    });

    const defaultW = resolvePortalWidthPxFromCells(ppg, 1); // 80 px = 1 casilla
    const snap = snapPortalToNearestWall([wall], 240, 160, defaultW, 100);
    expect(snap).not.toBeNull();
    const portal = createEditorPortalShape({
      snap: snap!,
      assetRef: { folderId: 'p1', relativePath: 'door.png' },
      widthPx: defaultW,
      kind: 'door',
      isOpen: false
    });
    expect(portal.widthPx).toBe(80);
    expect(portal.bounds[0].x).toBeCloseTo(200, 1);
    expect(portal.bounds[1].x).toBeCloseTo(280, 1);

    // Hit-test del extremo derecho (bounds[1] en x=280, y=160)
    const hit = findPortalEndpointHandleAt([portal], 283, 162, 20, portal.id);
    expect(hit).not.toBeNull();
    expect(hit!.portal.id).toBe(portal.id);
    expect(hit!.endpointIndex).toBe(1);

    // Arrastrar el extremo derecho hasta x=355 -> distancia desde ancla (200) = 155 px -> imán a 2,0 casillas (160 px)
    const resized = resizePortalByEndpointDrag({
      portal,
      endpointIndex: 1,
      targetWorld: { x: 355, y: 165 },
      walls: [wall],
      pixelsPerGrid: ppg,
      snapToHalfCell: true
    });
    expect(resized.widthPx).toBe(160); // 2 casillas exactas
    expect(resized.bounds[0].x).toBeCloseTo(200, 1); // extremo opuesto anclado
    expect(resized.bounds[1].x).toBeCloseTo(360, 1);

    // Arrastrar hasta x=318 -> distancia = 118 px -> imán a 1,5 casillas (120 px)
    const resizedHalf = resizePortalByEndpointDrag({
      portal,
      endpointIndex: 1,
      targetWorld: { x: 318, y: 160 },
      walls: [wall],
      pixelsPerGrid: ppg,
      snapToHalfCell: true
    });
    expect(resizedHalf.widthPx).toBe(120); // 1,5 casillas

    // Cambiar por campo "Ancho (casillas)" a 2,5 casillas -> 200 px
    const byField = updatePortalProperties(portal, {
      widthPx: resolvePortalWidthPxFromCells(ppg, 2.5)
    });
    expect(byField.widthPx).toBe(200);
  });
});

describe('Ronda 8 — Punto 3: Contador de Portales en Datos Universal VTT', () => {
  it('cuenta correctamente los 4 portales tras importar un .dd2vtt y convertirlos en entidades de puerta del mapa', async () => {
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const uvttJson = JSON.stringify({
      format: 0.3,
      resolution: {
        map_origin: { x: 0, y: 0 },
        map_size: { x: 10, y: 8 },
        pixels_per_grid: 100
      },
      line_of_sight: [
        [
          { x: 1, y: 1 },
          { x: 9, y: 1 },
          { x: 9, y: 7 },
          { x: 1, y: 7 },
          { x: 1, y: 1 }
        ]
      ],
      portals: [
        { position: { x: 2, y: 1 }, bounds: [{ x: 1.5, y: 1 }, { x: 2.5, y: 1 }], rotation: 0, closed: true, freestanding: false },
        { position: { x: 5, y: 1 }, bounds: [{ x: 4.5, y: 1 }, { x: 5.5, y: 1 }], rotation: 0, closed: true, freestanding: false },
        { position: { x: 9, y: 4 }, bounds: [{ x: 9, y: 3.5 }, { x: 9, y: 4.5 }], rotation: Math.PI / 2, closed: true, freestanding: false },
        { position: { x: 4, y: 7 }, bounds: [{ x: 3.5, y: 7 }, { x: 4.5, y: 7 }], rotation: 0, closed: true, freestanding: false }
      ],
      lights: [],
      image: tinyPngBase64
    });

    const parsed = await parseUVTT(uvttJson);
    expect(parsed.mapData.portals).toHaveLength(4);

    // Simular la colocación en el tablero (como hace LibraryTab/TopToolbar):
    // mapEntity.mapData.portals se vacía y se crean 4 entidades `door` con mapId === mapEntity.id
    const mapEntity: Entity = {
      id: 'map-uvtt-4doors',
      type: 'map',
      name: 'Mapa 4 puertas',
      assetId: 'asset-4doors',
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 0,
      visibleToPlayers: true,
      mapData: { ...parsed.mapData, portals: [] }
    };

    const doorEntities: Entity[] = parsed.mapData.portals.map((p, idx) => ({
      id: `door-${idx}`,
      type: 'door',
      name: `Puerta ${idx + 1}`,
      mapId: mapEntity.id,
      x: (p.bounds[0].x + p.bounds[1].x) / 2,
      y: (p.bounds[0].y + p.bounds[1].y) / 2,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 5,
      visibleToPlayers: true,
      door: {
        p1: p.bounds[0],
        p2: p.bounds[1],
        isOpen: !p.closed,
        isLocked: false
      }
    }));

    expect(countMapPortalsAndDoors(mapEntity, [mapEntity, ...doorEntities])).toBe(4);
  });
});
