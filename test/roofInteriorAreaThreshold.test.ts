import { describe, expect, it } from 'vitest';
import type { Entity, MapRoof } from '../src/types/entity';
import {
  computeRoofInteriorVisibleArea,
  isRoofHiddenForEntities,
  ROOF_INTERIOR_MIN_VISIBLE_SQUARES
} from '../src/pixi/layers/RoofsLayer';
import { visionManager } from '../src/modules/vision/visionManager';

const GRID = 100;

/**
 * Casa rectangular 6×5 casillas: [400..1000] × [400..900] (30 casillas).
 * Puerta de 1 casilla en la pared oeste: (400, 500) -> (400, 600).
 */
function buildHouseScenario(opts: {
  doorOpen: boolean;
  pjs: Array<{ id: string; x: number; y: number; bright?: number; dim?: number }>;
  manualHidden?: boolean;
}) {
  const roof: MapRoof = {
    id: 'roof-house',
    name: 'Casa',
    contour: [
      { x: 400, y: 400 },
      { x: 1000, y: 400 },
      { x: 1000, y: 900 },
      { x: 400, y: 900 }
    ],
    manualHidden: opts.manualHidden ?? false
  };

  const mapEntity: Entity = {
    id: 'map-1',
    type: 'map',
    name: 'Aldea',
    x: 0,
    y: 0,
    width: 1400,
    height: 1200,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 0,
    visibleToPlayers: true,
    mapData: {
      resolution: {
        map_origin: { x: 0, y: 0 },
        map_size: { x: 14, y: 12 },
        pixels_per_grid: GRID
      },
      walls: [
        // Norte
        { p1: { x: 400, y: 400 }, p2: { x: 1000, y: 400 }, closed: true },
        // Este
        { p1: { x: 1000, y: 400 }, p2: { x: 1000, y: 900 }, closed: true },
        // Sur
        { p1: { x: 400, y: 900 }, p2: { x: 1000, y: 900 }, closed: true },
        // Oeste (con hueco de puerta en y=500..600)
        { p1: { x: 400, y: 400 }, p2: { x: 400, y: 500 }, closed: true },
        { p1: { x: 400, y: 600 }, p2: { x: 400, y: 900 }, closed: true }
      ],
      portals: [],
      lights: [],
      roofs: [roof]
    }
  };

  const doorEntity: Entity = {
    id: 'door-1',
    type: 'door',
    name: 'Puerta oeste',
    mapId: mapEntity.id,
    x: 400,
    y: 550,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 5,
    visibleToPlayers: true,
    door: {
      p1: { x: 400, y: 500 },
      p2: { x: 400, y: 600 },
      isOpen: opts.doorOpen,
      isLocked: false
    }
  };

  const pjEntities: Entity[] = opts.pjs.map((p) => ({
    id: p.id,
    type: 'token',
    name: p.id,
    side: 'jugador',
    x: p.x,
    y: p.y,
    width: GRID,
    height: GRID,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    vision: {
      active: true,
      brightRangeInSquares: p.bright ?? 6,
      dimRangeInSquares: p.dim ?? 2,
      hardness: 0.5,
      shape: 'circle',
      illuminates: true
    }
  }));

  return { mapEntity, roof, entities: [mapEntity, doorEntity, ...pjEntities] };
}

describe('Tejados: umbral de área visible interior (evitar ocultación por rendija)', () => {
  it('(a) PJ fuera y lejos/oblicuo de la puerta abierta con solo una rendija mínima → tejado sigue visible', () => {
    // PJ al suroeste de la casa: solo una fina rendija (~0.5 casillas) se cuela por la esquina superior izquierda
    const { mapEntity, roof, entities } = buildHouseScenario({
      doorOpen: true,
      pjs: [{ id: 'pj-far', x: 280, y: 960, bright: 6, dim: 2 }]
    });

    const visibilities = visionManager.getTokensVisibility(entities, GRID);
    const areaPx2 = computeRoofInteriorVisibleArea(mapEntity, roof, visibilities[0]);
    const areaSquares = areaPx2 / (GRID * GRID);

    // La rendija sí entra un poco en el contorno, pero es mucho menor que el umbral (1.5 casillas)
    expect(areaSquares).toBeGreaterThan(0.05);
    expect(areaSquares).toBeLessThan(ROOF_INTERIOR_MIN_VISIBLE_SQUARES);

    // Por tanto, el tejado NO debe ocultarse
    expect(isRoofHiddenForEntities(mapEntity, roof, entities, visibilities, GRID)).toBe(false);
  });

  it('(b) PJ delante de la puerta abierta con visión clara del interior → tejado oculto', () => {
    const { mapEntity, roof, entities } = buildHouseScenario({
      doorOpen: true,
      pjs: [{ id: 'pj-front', x: 320, y: 550, bright: 6, dim: 2 }]
    });

    const visibilities = visionManager.getTokensVisibility(entities, GRID);
    const areaPx2 = computeRoofInteriorVisibleArea(mapEntity, roof, visibilities[0]);
    expect(areaPx2 / (GRID * GRID)).toBeGreaterThanOrEqual(ROOF_INTERIOR_MIN_VISIBLE_SQUARES);

    expect(isRoofHiddenForEntities(mapEntity, roof, entities, visibilities, GRID)).toBe(true);
  });

  it('(c) PJ dentro del contorno → tejado oculto incluso con puerta cerrada', () => {
    const { mapEntity, roof, entities } = buildHouseScenario({
      doorOpen: false,
      pjs: [{ id: 'pj-inside', x: 650, y: 650, bright: 4, dim: 2 }]
    });

    expect(isRoofHiddenForEntities(mapEntity, roof, entities, undefined, GRID)).toBe(true);
  });

  it('(d) Puerta cerrada con PJ delante → tejado sigue visible', () => {
    const { mapEntity, roof, entities } = buildHouseScenario({
      doorOpen: false,
      pjs: [{ id: 'pj-front', x: 320, y: 550, bright: 6, dim: 2 }]
    });

    expect(isRoofHiddenForEntities(mapEntity, roof, entities, undefined, GRID)).toBe(false);
  });

  it('(e) Varios PJ: uno lejos con rendija y otro mirando por la puerta abierta → tejado oculto', () => {
    const { mapEntity, roof, entities } = buildHouseScenario({
      doorOpen: true,
      pjs: [
        { id: 'pj-far', x: 280, y: 960, bright: 6, dim: 2 },
        { id: 'pj-front', x: 320, y: 550, bright: 6, dim: 2 }
      ]
    });

    expect(isRoofHiddenForEntities(mapEntity, roof, entities, undefined, GRID)).toBe(true);
  });
});
