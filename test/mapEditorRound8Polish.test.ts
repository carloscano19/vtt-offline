import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { Entity } from '../src/types/entity';
import {
  isRoofHiddenForEntities,
  RoofsLayer
} from '../src/pixi/layers/RoofsLayer';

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

  it('con PJ fuera mirando por una puerta ABIERTA, el polígono de visión entra en la sala y el tejado se oculta', () => {
    const { mapEntity, entities } = buildHouseWithDoorScenario({
      doorOpen: true,
      pjX: 120,
      pjY: 250
    });
    const roof = mapEntity.mapData!.roofs![0];
    expect(isRoofHiddenForEntities(mapEntity, roof, entities, undefined, 100)).toBe(true);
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

    // Abrir la puerta oculta el tejado tanto en el máster como en los jugadores
    const door = all.find((e) => e.type === 'door')!;
    door.door!.isOpen = true;
    masterLayer.syncEntities(all, undefined, 100);
    playerLayer.syncEntities(all, undefined, 100);

    expect(getRoofSprite(masterLayer).visible).toBe(false);
    expect(getRoofSprite(playerLayer).visible).toBe(false);
  });
});
