import { describe, expect, it } from 'vitest';
import type { Entity, MapRoof } from '../src/types/entity';
import type { ExploredMultiPolygon } from '../src/types/game';
import {
  computeRoofVisionMaskData,
  isPointInsideRoofContour,
  isRoofHiddenForEntities,
  ROOF_INTERIOR_HOLE_MIN_SQUARES
} from '../src/pixi/layers/RoofsLayer';
import { visionManager } from '../src/modules/vision/visionManager';

const GRID = 100;

function isPointInMulti(x: number, y: number, multi: ExploredMultiPolygon | undefined): boolean {
  if (!multi || multi.length === 0) return false;
  for (const poly of multi) {
    if (!poly || !poly[0] || poly[0].length < 3) continue;
    const outer = poly[0].map(([px, py]) => ({ x: px, y: py }));
    if (!isPointInsideRoofContour(x, y, outer)) continue;
    let inHole = false;
    for (let h = 1; h < poly.length; h++) {
      const hole = poly[h].map(([px, py]) => ({ x: px, y: py }));
      if (isPointInsideRoofContour(x, y, hole)) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

/**
 * Casa rectangular 6×5 casillas: [400..1000] × [400..900] (30 casillas).
 * - Puerta oeste: (400, 500) -> (400, 600)
 * - Puerta este opcional: (1000, 700) -> (1000, 800)
 */
function buildHouseScenario(opts: {
  doorOpen: boolean;
  eastDoorOpen?: boolean;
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

  const eastWalls =
    opts.eastDoorOpen !== undefined
      ? [
          { p1: { x: 1000, y: 400 }, p2: { x: 1000, y: 700 }, closed: true },
          { p1: { x: 1000, y: 800 }, p2: { x: 1000, y: 900 }, closed: true }
        ]
      : [{ p1: { x: 1000, y: 400 }, p2: { x: 1000, y: 900 }, closed: true }];

  const mapEntity: Entity = {
    id: 'map-1',
    type: 'map',
    name: 'Aldea',
    x: 0,
    y: 0,
    width: 1500,
    height: 1200,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 0,
    visibleToPlayers: true,
    mapData: {
      resolution: {
        map_origin: { x: 0, y: 0 },
        map_size: { x: 15, y: 12 },
        pixels_per_grid: GRID
      },
      walls: [
        // Norte
        { p1: { x: 400, y: 400 }, p2: { x: 1000, y: 400 }, closed: true },
        // Este
        ...eastWalls,
        // Sur
        { p1: { x: 400, y: 900 }, p2: { x: 1000, y: 900 }, closed: true },
        // Oeste (hueco puerta en y=500..600)
        { p1: { x: 400, y: 400 }, p2: { x: 400, y: 500 }, closed: true },
        { p1: { x: 400, y: 600 }, p2: { x: 400, y: 900 }, closed: true }
      ],
      portals: [],
      lights: [],
      roofs: [roof]
    }
  };

  const doors: Entity[] = [
    {
      id: 'door-west',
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
    }
  ];

  if (opts.eastDoorOpen !== undefined) {
    doors.push({
      id: 'door-east',
      type: 'door',
      name: 'Puerta este',
      mapId: mapEntity.id,
      x: 1000,
      y: 750,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 5,
      visibleToPlayers: true,
      door: {
        p1: { x: 1000, y: 700 },
        p2: { x: 1000, y: 800 },
        isOpen: opts.eastDoorOpen,
        isLocked: false
      }
    });
  }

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

  return { mapEntity, roof, entities: [mapEntity, ...doors, ...pjEntities] };
}

describe('Tejados: agujero por puerta/ventana abierta en vez de ocultar el tejado entero', () => {
  it('constante ROOF_INTERIOR_HOLE_MIN_SQUARES definida en 0,25 casillas', () => {
    expect(ROOF_INTERIOR_HOLE_MIN_SQUARES).toBe(0.25);
  });

  it('(a) PJ fuera con puerta abierta viendo una rendija → tejado visible con agujero solo en la zona vista', () => {
    const { mapEntity, roof, entities } = buildHouseScenario({
      doorOpen: true,
      pjs: [{ id: 'pj-far', x: 280, y: 960, bright: 6, dim: 2 }]
    });

    const vis = visionManager.getTokensVisibility(entities, GRID);
    // NO se oculta el tejado entero
    expect(isRoofHiddenForEntities(mapEntity, roof, entities, vis, GRID)).toBe(false);

    const mask = computeRoofVisionMaskData({
      mapEntity,
      roof,
      entities,
      gridSize: GRID,
      realVisibilities: vis
    });

    // Hay agujero en la rendija de la esquina superior izquierda (~(425, 480))
    expect(mask.interiorHole && mask.interiorHole.length > 0).toBe(true);
    expect(isPointInMulti(425, 480, mask.interiorHole)).toBe(true);
    expect(isPointInMulti(425, 480, mask.visibleMask)).toBe(false);

    // El resto del tejado dentro del alcance del PJ (p. ej. (550, 750)) sigue cubierto por el tejado
    expect(isPointInMulti(550, 750, mask.visibleMask)).toBe(true);
  });

  it('(b) PJ delante de la puerta abierta viendo mucho interior → tejado visible con agujero grande, no oculto', () => {
    const { mapEntity, roof, entities } = buildHouseScenario({
      doorOpen: true,
      pjs: [{ id: 'pj-front', x: 320, y: 550, bright: 6, dim: 2 }]
    });

    const vis = visionManager.getTokensVisibility(entities, GRID);
    // Sigue sin ocultarse entero desde fuera
    expect(isRoofHiddenForEntities(mapEntity, roof, entities, vis, GRID)).toBe(false);

    const mask = computeRoofVisionMaskData({
      mapEntity,
      roof,
      entities,
      gridSize: GRID,
      realVisibilities: vis
    });

    // Agujero grande en el interior visible frente a la puerta (p. ej. (650, 550))
    expect(mask.interiorHole && mask.interiorHole.length > 0).toBe(true);
    expect(isPointInMulti(650, 550, mask.interiorHole)).toBe(true);
    expect(isPointInMulti(650, 550, mask.visibleMask)).toBe(false);

    // Zonas del tejado dentro del alcance pero en ángulo muerto tras la pared (p. ej. (430, 850)) siguen con tejado
    expect(isPointInMulti(430, 850, mask.visibleMask)).toBe(true);
  });

  it('(c) PJ dentro del contorno → tejado oculto por completo', () => {
    const { mapEntity, roof, entities } = buildHouseScenario({
      doorOpen: false,
      pjs: [{ id: 'pj-inside', x: 650, y: 650, bright: 4, dim: 2 }]
    });

    expect(isRoofHiddenForEntities(mapEntity, roof, entities, undefined, GRID)).toBe(true);
  });

  it('(d) Puerta cerrada con PJ delante → tejado completo sin agujero', () => {
    const { mapEntity, roof, entities } = buildHouseScenario({
      doorOpen: false,
      pjs: [{ id: 'pj-front', x: 320, y: 550, bright: 6, dim: 2 }]
    });

    const vis = visionManager.getTokensVisibility(entities, GRID);
    expect(isRoofHiddenForEntities(mapEntity, roof, entities, vis, GRID)).toBe(false);

    const mask = computeRoofVisionMaskData({
      mapEntity,
      roof,
      entities,
      gridSize: GRID,
      realVisibilities: vis
    });

    expect(mask.interiorHole ?? []).toHaveLength(0);
    expect(isPointInMulti(650, 550, mask.visibleMask)).toBe(true);
  });

  it('(e) Ocultar a mano (manualHidden) → tejado oculto por completo', () => {
    const { mapEntity, roof, entities } = buildHouseScenario({
      doorOpen: false,
      manualHidden: true,
      pjs: [{ id: 'pj-front', x: 320, y: 550, bright: 6, dim: 2 }]
    });

    expect(isRoofHiddenForEntities(mapEntity, roof, entities, undefined, GRID)).toBe(true);
  });

  it('(f) Varios PJ: el agujero es la unión de lo que ven todos los PJ desde fuera', () => {
    const { mapEntity, roof, entities } = buildHouseScenario({
      doorOpen: true,
      eastDoorOpen: true,
      pjs: [
        { id: 'pj-west', x: 320, y: 550, bright: 3, dim: 1 },
        { id: 'pj-east', x: 1080, y: 750, bright: 3, dim: 1 }
      ]
    });

    const vis = visionManager.getTokensVisibility(entities, GRID);
    expect(isRoofHiddenForEntities(mapEntity, roof, entities, vis, GRID)).toBe(false);

    const mask = computeRoofVisionMaskData({
      mapEntity,
      roof,
      entities,
      gridSize: GRID,
      realVisibilities: vis
    });

    // Zona vista solo por pj-west ((550, 550)) y zona vista solo por pj-east ((880, 750)) están ambas agujereadas
    expect(isPointInMulti(550, 550, mask.interiorHole)).toBe(true);
    expect(isPointInMulti(880, 750, mask.interiorHole)).toBe(true);
    expect(isPointInMulti(550, 550, mask.visibleMask)).toBe(false);
    expect(isPointInMulti(880, 750, mask.visibleMask)).toBe(false);

    // Esquina en ángulo muerto para ambos ((430, 850)) mantiene el tejado
    expect(isPointInMulti(430, 850, mask.visibleMask)).toBe(true);
  });

  it('(g) Anti-spoiler: PJ oculto (visibleToPlayers: false) o con visión apagada (vision.active: false) NO levanta el tejado; modos manuales siguen mandando', () => {
    const { mapEntity, roof } = buildHouseScenario({
      doorOpen: false,
      pjs: []
    });

    const basePjInside: Entity = {
      id: 'pj-active',
      type: 'token',
      name: 'PJ Activo',
      side: 'jugador',
      x: 650,
      y: 650,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      locked: false,
      vision: {
        active: true,
        brightRangeInSquares: 6,
        dimRangeInSquares: 2,
        hardness: 0.5,
        shape: 'circle',
        illuminates: true
      }
    };

    const hiddenPjInside: Entity = {
      ...basePjInside,
      id: 'pj-hidden',
      name: 'PJ Oculto',
      visibleToPlayers: false
    };

    const blindPjInside: Entity = {
      ...basePjInside,
      id: 'pj-blind',
      name: 'PJ Sin Visión',
      vision: {
        ...basePjInside.vision!,
        active: false
      }
    };

    // 1. PJ visible con visión activa → abre el tejado
    expect(isRoofHiddenForEntities(mapEntity, roof, [mapEntity, basePjInside], undefined, GRID, 'auto')).toBe(true);

    // 2. PJ con visibleToPlayers: false → NO abre el tejado
    expect(isRoofHiddenForEntities(mapEntity, roof, [mapEntity, hiddenPjInside], undefined, GRID, 'auto')).toBe(false);

    // 3. PJ con vision.active: false → NO abre el tejado
    expect(isRoofHiddenForEntities(mapEntity, roof, [mapEntity, blindPjInside], undefined, GRID, 'auto')).toBe(false);

    // 4. Dos PJ dentro (uno apagado y otro activo) → abre el tejado
    expect(
      isRoofHiddenForEntities(mapEntity, roof, [mapEntity, hiddenPjInside, blindPjInside, basePjInside], undefined, GRID, 'auto')
    ).toBe(true);

    // 5. Modos manuales y globales siguen mandando exactamente igual
    expect(
      isRoofHiddenForEntities(mapEntity, { ...roof, manualHidden: true }, [mapEntity, hiddenPjInside], undefined, GRID, 'auto')
    ).toBe(true);
    expect(
      isRoofHiddenForEntities(mapEntity, { ...roof, playerVisibility: 'revealed_always' }, [mapEntity, hiddenPjInside], undefined, GRID, 'auto')
    ).toBe(true);
    expect(
      isRoofHiddenForEntities(mapEntity, { ...roof, playerVisibility: 'revealed_fog' }, [mapEntity, blindPjInside], undefined, GRID, 'auto')
    ).toBe(true);
    expect(
      isRoofHiddenForEntities(mapEntity, { ...roof, playerVisibility: 'always_covered' }, [mapEntity, basePjInside], undefined, GRID, 'auto')
    ).toBe(false);
    expect(
      isRoofHiddenForEntities(mapEntity, roof, [mapEntity, hiddenPjInside], undefined, GRID, 'hide_all')
    ).toBe(true);
    expect(
      isRoofHiddenForEntities(mapEntity, roof, [mapEntity, basePjInside], undefined, GRID, 'show_all')
    ).toBe(false);
  });
});
