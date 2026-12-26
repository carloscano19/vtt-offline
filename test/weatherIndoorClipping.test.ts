import { describe, expect, it } from 'vitest';
import type { Entity, MapRoof } from '../src/types/entity';
import { collectOpenRoofWorldPolygons } from '../src/pixi/layers/RoofsLayer';
import { WeatherLayer } from '../src/pixi/layers/WeatherLayer';

function makeMapWithRoofs(
  roofs: MapRoof[],
  overrides: Partial<Entity> = {}
): Entity {
  return {
    id: 'map-1',
    type: 'map',
    name: 'Aldea',
    assetId: 'asset-map-1',
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    zIndex: 0,
    visibleToPlayers: true,
    locked: false,
    mapData: {
      pixelsPerGrid: 70,
      gridWidth: 20,
      gridHeight: 20,
      walls: [],
      portals: [],
      lights: [],
      roofs
    },
    ...overrides
  };
}

function makePlayerToken(id: string, x: number, y: number): Entity {
  return {
    id,
    type: 'token',
    name: 'PJ',
    x,
    y,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    side: 'jugador'
  };
}

const HOUSE_A: MapRoof = {
  id: 'roof-a',
  name: 'Casa A',
  contour: [
    { x: 100, y: 100 },
    { x: 300, y: 100 },
    { x: 300, y: 300 },
    { x: 100, y: 300 }
  ]
};

const HOUSE_B: MapRoof = {
  id: 'roof-b',
  name: 'Casa B',
  contour: [
    { x: 500, y: 100 },
    { x: 700, y: 100 },
    { x: 700, y: 300 },
    { x: 500, y: 300 }
  ]
};

describe('CAMBIO 1 — Clima excluido en interiores con techo abierto', () => {
  it('solo incluye polígonos de techos ABIERTOS (PJ dentro o revelado a mano) y excluye los techos CERRADOS', () => {
    const map = makeMapWithRoofs([HOUSE_A, HOUSE_B]);
    const pjInsideA = makePlayerToken('pj-1', 200, 200);

    // PJ dentro de Casa A -> Casa A abierta (resta clima), Casa B cerrada (clima encima)
    const openPolys = collectOpenRoofWorldPolygons([map, pjInsideA], 'auto', true);
    expect(openPolys).toHaveLength(1);
    expect(openPolys[0][0]).toEqual({ x: 100, y: 100 });

    // Si Casa B se revela manualmente ('revealed_fog'), restan ambas
    const mapWithBRevealed = makeMapWithRoofs([
      HOUSE_A,
      { ...HOUSE_B, playerVisibility: 'revealed_fog' }
    ]);
    expect(collectOpenRoofWorldPolygons([mapWithBRevealed, pjInsideA], 'auto', true)).toHaveLength(2);

    // Si Casa A está forzada a 'always_covered' (cerrada), no resta aunque haya PJ dentro
    const mapWithACovered = makeMapWithRoofs([
      { ...HOUSE_A, playerVisibility: 'always_covered' },
      HOUSE_B
    ]);
    expect(collectOpenRoofWorldPolygons([mapWithACovered, pjInsideA], 'auto', true)).toHaveLength(0);

    // Si el PJ dentro de Casa A está oculto o con visión apagada, Casa A sigue cerrada y el clima la cubre
    const hiddenPjInsideA: Entity = { ...pjInsideA, visibleToPlayers: false };
    const blindPjInsideA: Entity = {
      ...pjInsideA,
      vision: { active: false, brightRangeInSquares: 6, dimRangeInSquares: 2, hardness: 0.5, shape: 'circle', illuminates: true }
    };
    expect(collectOpenRoofWorldPolygons([map, hiddenPjInsideA], 'auto', true)).toHaveLength(0);
    expect(collectOpenRoofWorldPolygons([map, blindPjInsideA], 'auto', true)).toHaveLength(0);
  });

  it('respeta mapas ocultos (visibleToPlayers: false) y posición/escala/rotación del mapa', () => {
    const hiddenMap = makeMapWithRoofs(
      [{ ...HOUSE_A, playerVisibility: 'revealed_always' }],
      { visibleToPlayers: false }
    );
    // En vista de jugadores, un mapa oculto no aporta polígonos
    expect(collectOpenRoofWorldPolygons([hiddenMap], 'auto', true)).toHaveLength(0);
    // En vista del máster sí puede aportar sus techos abiertos
    expect(collectOpenRoofWorldPolygons([hiddenMap], 'auto', false)).toHaveLength(1);

    // Posición (50, 20), escala (2, 2), rotación 90° (PI/2)
    const transformedMap = makeMapWithRoofs(
      [{ ...HOUSE_A, playerVisibility: 'revealed_fog' }],
      { x: 50, y: 20, scaleX: 2, scaleY: 2, rotation: Math.PI / 2 }
    );
    const polys = collectOpenRoofWorldPolygons([transformedMap], 'auto', true);
    expect(polys).toHaveLength(1);
    // (100, 100) * 2 = (200, 200); rotado 90° -> (-200, 200); + (50, 20) = (-150, 220)
    expect(polys[0][0].x).toBeCloseTo(-150, 3);
    expect(polys[0][0].y).toBeCloseTo(220, 3);
  });

  it('WeatherLayer recorta el clima dentro de techos abiertos sin reconstruir la máscara en cada fotograma', () => {
    const weatherLayer = new WeatherLayer();
    const map = makeMapWithRoofs([{ ...HOUSE_A, playerVisibility: 'revealed_fog' }]);
    const openPolys = collectOpenRoofWorldPolygons([map], 'auto', false);
    const cam = { x: 400, y: 300, zoom: 1 };
    const weather = { type: 'blizzard' as const, intensity: 80, opacity: 90, speed: 1, windDirection: 120 };

    weatherLayer.update(weather, cam, 1280, 720, 0.016, {
      clipToFog: false,
      excludedWorldPolygons: openPolys
    });

    // Dentro de Casa A (200, 200) -> sin clima; fuera (50, 50) -> con clima
    expect(weatherLayer.isWorldPointInsideFogMask(200, 200)).toBe(false);
    expect(weatherLayer.isWorldPointInsideFogMask(50, 50)).toBe(true);
    const rebuildsAfterFirst = weatherLayer.getDebugState().maskRebuildCount;
    expect(rebuildsAfterFirst).toBe(1);

    // 5 fotogramas más sin cambios -> 0 reconstrucciones adicionales
    for (let i = 0; i < 5; i++) {
      weatherLayer.update(weather, cam, 1280, 720, 0.016, {
        clipToFog: false,
        excludedWorldPolygons: openPolys
      });
    }
    expect(weatherLayer.getDebugState().maskRebuildCount).toBe(rebuildsAfterFirst);
  });
});
