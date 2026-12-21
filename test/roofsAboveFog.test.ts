import fs from 'fs';
import path from 'path';
import { Container, Sprite, Texture } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeRoofVisionMaskData,
  EXPLORED_ROOF_TINT,
  MASTER_ROOF_TRANSPARENT_ALPHA,
  RoofsLayer
} from '../src/pixi/layers/RoofsLayer';
import { WeatherLayer } from '../src/pixi/layers/WeatherLayer';
import { DoorsLayer } from '../src/pixi/layers/DoorsLayer';
import { FogLayer } from '../src/pixi/layers/FogLayer';
import { doorAnimationManager } from '../src/modules/doors/doorAnimationManager';
import * as textureCache from '../src/pixi/utils/textureCache';
import { visionManager } from '../src/modules/vision/visionManager';
import { multiPolygonArea } from '../src/modules/vision/fogRegions';
import { buildWeatherPresetConfig } from '../src/modules/weather/weatherConfig';
import type { Entity, MapWall } from '../src/types/entity';
import type { ExploredMultiPolygon } from '../src/types/game';

function buildHouseScenario(opts: {
  doorOpen: boolean;
  pjX: number;
  pjY: number;
  brightRangeInSquares?: number;
  dimRangeInSquares?: number;
  extraBlockingWallX?: number;
  westWallWindow?: boolean;
  manualHidden?: boolean;
}): { mapEntity: Entity; entities: Entity[] } {
  const gridSize = 100;
  // Casa rectangular: x ∈ [400, 800], y ∈ [200, 500] (4×3 casillas = 400×300 px = 120.000 px²)
  // Puerta en pared oeste: x = 400, y ∈ [300, 400]
  const walls: MapWall[] = [
    { p1: { x: 400, y: 200 }, p2: { x: 800, y: 200 }, kind: 'wall' },
    { p1: { x: 800, y: 200 }, p2: { x: 800, y: 500 }, kind: 'wall' },
    { p1: { x: 800, y: 500 }, p2: { x: 400, y: 500 }, kind: 'wall' },
    {
      p1: { x: 400, y: 200 },
      p2: { x: 400, y: 300 },
      kind: opts.westWallWindow ? 'window' : 'wall'
    },
    { p1: { x: 400, y: 400 }, p2: { x: 400, y: 500 }, kind: 'wall' }
  ];

  if (typeof opts.extraBlockingWallX === 'number') {
    walls.push({
      p1: { x: opts.extraBlockingWallX, y: 0 },
      p2: { x: opts.extraBlockingWallX, y: 800 },
      kind: 'wall'
    });
  }

  const mapEntity: Entity = {
    id: 'map-village',
    type: 'map',
    name: 'Aldea',
    assetId: 'asset-map-village',
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 0,
    visibleToPlayers: true,
    mapData: {
      gridWidth: 16,
      gridHeight: 10,
      pixelsPerGrid: gridSize,
      walls,
      portals: [],
      lights: [],
      roofs: [
        {
          id: 'roof-house',
          name: 'Casa del herrero',
          contour: [
            { x: 400, y: 200 },
            { x: 800, y: 200 },
            { x: 800, y: 500 },
            { x: 400, y: 500 }
          ],
          imageAssetId: 'asset-roof-house',
          manualHidden: Boolean(opts.manualHidden)
        }
      ]
    }
  };

  const doorEntity: Entity = {
    id: 'door-west',
    type: 'door',
    name: 'Puerta oeste',
    mapId: mapEntity.id,
    x: 400,
    y: 350,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 5,
    visibleToPlayers: true,
    door: {
      p1: { x: 400, y: 300 },
      p2: { x: 400, y: 400 },
      isOpen: opts.doorOpen,
      isLocked: false
    }
  };

  const pjToken: Entity = {
    id: 'pj-1',
    type: 'token',
    name: 'Lyra',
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
      brightRangeInSquares: opts.brightRangeInSquares ?? 5,
      dimRangeInSquares: opts.dimRangeInSquares ?? 2,
      hardness: 0.5,
      shape: 'circle',
      illuminates: true
    }
  };

  return { mapEntity, entities: [mapEntity, doorEntity, pjToken] };
}

function isPointInRing(x: number, y: number, ring: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isPointInMulti(x: number, y: number, multi: ExploredMultiPolygon): boolean {
  for (const poly of multi) {
    if (!poly[0] || !isPointInRing(x, y, poly[0])) continue;
    let inHole = false;
    for (let h = 1; h < poly.length; h++) {
      if (isPointInRing(x, y, poly[h])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

function findNodeByLabel(root: Container, label: string): Container | null {
  for (const child of root.children) {
    if (child.label === label) return child;
    if (child instanceof Container && child.children.length > 0) {
      const found = findNodeByLabel(child, label);
      if (found) return found;
    }
  }
  return null;
}

describe('Tejados recortados por visión, prioridad puerta/ventana y clima con niebla', () => {
  beforeEach(() => {
    vi.spyOn(textureCache, 'getTextureForAsset').mockResolvedValue(Texture.WHITE);
    vi.spyOn(textureCache, 'getCachedTexture').mockReturnValue(Texture.WHITE);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. PixiRenderer monta WeatherLayer POR DEBAJO de FogLayer y RoofsAboveFogLayer POR ENCIMA de FogLayer', () => {
    const rendererSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/pixi/PixiRenderer.ts'),
      'utf-8'
    );
    const idxMaps = rendererSrc.indexOf('this.worldContainer.addChild(this.mapsLayer)');
    const idxRoofs = rendererSrc.indexOf('this.worldContainer.addChild(this.roofsLayer)');
    const idxPlayfield = rendererSrc.indexOf('this.worldContainer.addChild(this.playfieldLayer)');
    const idxWeather = rendererSrc.indexOf('this.worldContainer.addChild(this.weatherLayer)');
    const idxFog = rendererSrc.indexOf('this.worldContainer.addChild(this.fogLayer)');
    const idxRoofsAboveFog = rendererSrc.indexOf('this.worldContainer.addChild(this.roofsAboveFogLayer)');

    expect(idxMaps).toBeGreaterThan(-1);
    expect(idxRoofs).toBeGreaterThan(idxMaps);
    expect(idxPlayfield).toBeGreaterThan(idxRoofs);
    expect(idxWeather).toBeGreaterThan(idxPlayfield);
    expect(idxFog).toBeGreaterThan(idxWeather);
    expect(idxRoofsAboveFog).toBeGreaterThan(idxFog);
  });

  it('2. PJ cuyo radio de visión solo alcanza la mitad del tejado → solo esa mitad se dibuja sobre la niebla (con máscara)', () => {
    // Casa en x ∈ [400, 800], y ∈ [200, 500].
    // PJ en x = 300, y = 350 con alcance total 3 casillas = 300 px → llega hasta x = 600 (exactamente la mitad oeste del tejado).
    const { mapEntity, entities } = buildHouseScenario({
      doorOpen: false,
      pjX: 300,
      pjY: 350,
      brightRangeInSquares: 2,
      dimRangeInSquares: 1
    });

    const tvLayer = new RoofsLayer(false);
    const aboveFog = new Container();
    tvLayer.setAboveFogLayer(aboveFog);

    const visibilities = visionManager.getTokensVisibility(entities, 100);
    tvLayer.syncEntities(entities, visibilities, 100, false, 'opaque', {
      fogEnabled: true,
      explored: [],
      revealed: [],
      rememberExplored: false
    });

    const maskState = tvLayer.getRoofFogMaskState(mapEntity.id, 'roof-house');
    expect(maskState).not.toBeNull();
    expect(maskState!.hidden).toBe(false);
    expect(maskState!.visibleMask.length).toBeGreaterThan(0);

    // La mitad oeste (x=480, y=350) SÍ está dentro de la máscara visible; la mitad este (x=720, y=350) NO
    expect(isPointInMulti(480, 350, maskState!.visibleMask)).toBe(true);
    expect(isPointInMulti(720, 350, maskState!.visibleMask)).toBe(false);

    // El área visible es aproximadamente la mitad del tejado (120.000 px² total -> < 65 % del total, > 30 %)
    const fullRoofArea = 400 * 300;
    const visibleArea = multiPolygonArea(maskState!.visibleMask);
    expect(visibleArea).toBeGreaterThan(fullRoofArea * 0.3);
    expect(visibleArea).toBeLessThan(fullRoofArea * 0.65);

    // El grupo sobre niebla está visible y lleva máscara stencil activa
    const aboveGroup = findNodeByLabel(aboveFog, 'map-village::roof-house::aboveFog');
    const visibleGroup = findNodeByLabel(aboveFog, 'map-village::roof-house::visibleGroup');
    expect(aboveGroup?.visible).toBe(true);
    expect(visibleGroup?.visible).toBe(true);
    expect(visibleGroup?.mask).toBeTruthy();

    tvLayer.dispose();
  });

  it('2b. Tejado totalmente dentro del alcance del PJ se ve entero; totalmente fuera del alcance queda oculto', () => {
    const fullRoofArea = 400 * 300; // x ∈ [400, 800], y ∈ [200, 500]

    // Caso A: PJ en (300, 350) con alcance total 8 casillas (800 px) -> cubre todo el tejado (distancia máx ~522 px)
    const insideRangeScenario = buildHouseScenario({
      doorOpen: false,
      pjX: 300,
      pjY: 350,
      brightRangeInSquares: 6,
      dimRangeInSquares: 2
    });
    const tvLayer = new RoofsLayer(false);
    const aboveFog = new Container();
    tvLayer.setAboveFogLayer(aboveFog);

    const visInside = visionManager.getTokensVisibility(insideRangeScenario.entities, 100);
    tvLayer.syncEntities(insideRangeScenario.entities, visInside, 100, false, 'opaque', {
      fogEnabled: true,
      explored: [],
      revealed: [],
      rememberExplored: false
    });

    const fullState = tvLayer.getRoofFogMaskState('map-village', 'roof-house');
    expect(fullState?.hidden).toBe(false);
    expect(isPointInMulti(450, 350, fullState!.visibleMask)).toBe(true);
    expect(isPointInMulti(750, 350, fullState!.visibleMask)).toBe(true);
    expect(multiPolygonArea(fullState!.visibleMask)).toBeGreaterThan(fullRoofArea * 0.95);
    expect(findNodeByLabel(aboveFog, 'map-village::roof-house::aboveFog')?.visible).toBe(true);

    // Caso B: PJ fuera de alcance (en x = 50, alcance total 2 casillas = 200 px, casa empieza en x = 400) sin ninguna pared intermedia
    const outOfRangeScenario = buildHouseScenario({
      doorOpen: false,
      pjX: 50,
      pjY: 350,
      brightRangeInSquares: 1,
      dimRangeInSquares: 1
    });
    const visOut = visionManager.getTokensVisibility(outOfRangeScenario.entities, 100);
    tvLayer.syncEntities(outOfRangeScenario.entities, visOut, 100, false, 'opaque', {
      fogEnabled: true,
      explored: [],
      revealed: [],
      rememberExplored: false
    });

    const outState = tvLayer.getRoofFogMaskState('map-village', 'roof-house');
    expect(outState?.hidden).toBe(false);
    expect(outState?.visibleMask).toHaveLength(0);
    expect(findNodeByLabel(aboveFog, 'map-village::roof-house::aboveFog')?.visible).toBe(false);

    tvLayer.dispose();
  });

  it('3. PJ con la visión bloqueada por otra pared exterior → no se dibuja nada del tejado', () => {
    // Muro exterior opaco en x=250 entre el PJ (x=150) y la casa (x=400..800)
    const { mapEntity, entities } = buildHouseScenario({
      doorOpen: false,
      pjX: 150,
      pjY: 350,
      brightRangeInSquares: 8,
      dimRangeInSquares: 2,
      extraBlockingWallX: 250
    });

    const tvLayer = new RoofsLayer(false);
    const aboveFog = new Container();
    tvLayer.setAboveFogLayer(aboveFog);

    const visibilities = visionManager.getTokensVisibility(entities, 100);
    tvLayer.syncEntities(entities, visibilities, 100, false, 'opaque', {
      fogEnabled: true,
      explored: [],
      revealed: [],
      rememberExplored: false
    });

    const maskState = tvLayer.getRoofFogMaskState(mapEntity.id, 'roof-house');
    expect(maskState).not.toBeNull();
    expect(maskState!.visibleMask).toHaveLength(0);
    expect(maskState!.exploredOnlyMask).toHaveLength(0);

    const aboveGroup = findNodeByLabel(aboveFog, 'map-village::roof-house::aboveFog');
    expect(aboveGroup === null || aboveGroup.visible === false).toBe(true);

    tvLayer.dispose();
  });

  it('4. Puerta abierta y ventana recortan un agujero en el tejado; PJ dentro lo oculta por completo', () => {
    const tvLayer = new RoofsLayer(false);
    const aboveFog = new Container();
    tvLayer.setAboveFogLayer(aboveFog);

    // 4a. Puerta abierta con PJ fuera mirando dentro → tejado sigue visible con agujero en la zona vista
    const openDoorScenario = buildHouseScenario({
      doorOpen: true,
      pjX: 280,
      pjY: 350
    });
    const openVis = visionManager.getTokensVisibility(openDoorScenario.entities, 100);
    tvLayer.syncEntities(openDoorScenario.entities, openVis, 100, false, 'opaque', {
      fogEnabled: true,
      explored: [],
      revealed: [],
      rememberExplored: true
    });
    const openState = tvLayer.getRoofFogMaskState('map-village', 'roof-house');
    expect(openState?.hidden).toBe(false);
    expect((openState?.visibleMask?.length ?? 0) > 0).toBe(true);
    // El interior visto directamente frente a la puerta ((550, 350)) queda agujereado
    expect(isPointInMulti(550, 350, openState?.visibleMask ?? [])).toBe(false);

    // 4b. Puerta cerrada pero con VENTANA (kind: 'window') → tejado visible con agujero en lo visto por la ventana
    const windowScenario = buildHouseScenario({
      doorOpen: false,
      westWallWindow: true,
      pjX: 280,
      pjY: 250
    });
    const winVis = visionManager.getTokensVisibility(windowScenario.entities, 100);
    tvLayer.syncEntities(windowScenario.entities, winVis, 100, false, 'opaque', {
      fogEnabled: true,
      explored: [],
      revealed: [],
      rememberExplored: true
    });
    const winState = tvLayer.getRoofFogMaskState('map-village', 'roof-house');
    expect(winState?.hidden).toBe(false);
    expect(isPointInMulti(500, 250, winState?.visibleMask ?? [])).toBe(false);

    // 4c. PJ dentro de la casa → tejado oculto por completo
    const insideScenario = buildHouseScenario({
      doorOpen: false,
      pjX: 550,
      pjY: 350
    });
    const insideVis = visionManager.getTokensVisibility(insideScenario.entities, 100);
    tvLayer.syncEntities(insideScenario.entities, insideVis, 100, false, 'opaque', {
      fogEnabled: true,
      explored: [],
      revealed: [],
      rememberExplored: true
    });
    expect(tvLayer.getRoofFogMaskState('map-village', 'roof-house')?.hidden).toBe(true);

    tvLayer.dispose();
  });

  it('5. Explorado ("Recordar zonas exploradas"): solo las partes ya vistas del tejado quedan atenuadas al alejarse', () => {
    const tvLayer = new RoofsLayer(false);
    const aboveFog = new Container();
    tvLayer.setAboveFogLayer(aboveFog);

    // Paso 1: PJ solo ve la mitad oeste del tejado (x ∈ [400..600])
    const halfScenario = buildHouseScenario({
      doorOpen: false,
      pjX: 300,
      pjY: 350,
      brightRangeInSquares: 2,
      dimRangeInSquares: 1
    });
    const halfVis = visionManager.getTokensVisibility(halfScenario.entities, 100);
    const dummyGlobalExplored: ExploredMultiPolygon = [
      [[[0, 0], [390, 0], [390, 600], [0, 600], [0, 0]]]
    ];
    tvLayer.syncEntities(halfScenario.entities, halfVis, 100, false, 'opaque', {
      fogEnabled: true,
      explored: dummyGlobalExplored,
      revealed: [],
      rememberExplored: true
    });

    // Paso 2: PJ se aleja completamente del edificio
    const farScenario = buildHouseScenario({
      doorOpen: false,
      pjX: 50,
      pjY: 50,
      brightRangeInSquares: 1,
      dimRangeInSquares: 0
    });
    const farVis = visionManager.getTokensVisibility(farScenario.entities, 100);
    tvLayer.syncEntities(farScenario.entities, farVis, 100, false, 'opaque', {
      fogEnabled: true,
      explored: dummyGlobalExplored,
      revealed: [],
      rememberExplored: true
    });

    const maskState = tvLayer.getRoofFogMaskState('map-village', 'roof-house');
    expect(maskState!.visibleMask).toHaveLength(0);
    expect(maskState!.exploredOnlyMask.length).toBeGreaterThan(0);

    // Solo la mitad oeste ya vista está en `exploredOnlyMask`; la mitad este jamás vista NO
    expect(isPointInMulti(480, 350, maskState!.exploredOnlyMask)).toBe(true);
    expect(isPointInMulti(720, 350, maskState!.exploredOnlyMask)).toBe(false);

    // El sprite explorado se dibuja atenuado con EXPLORED_ROOF_TINT y máscara activa
    const exploredSprite = findNodeByLabel(aboveFog, 'map-village::roof-house::explored') as Sprite | null;
    expect(exploredSprite).not.toBeNull();
    expect(exploredSprite!.visible).toBe(true);
    expect(exploredSprite!.tint).toBe(EXPLORED_ROOF_TINT);
    expect(exploredSprite!.mask).toBeTruthy();

    // Si se desactiva rememberExplored → desaparece bajo la niebla
    tvLayer.syncEntities(farScenario.entities, farVis, 100, false, 'opaque', {
      fogEnabled: true,
      explored: dummyGlobalExplored,
      revealed: [],
      rememberExplored: false
    });
    expect(tvLayer.getRoofFogMaskState('map-village', 'roof-house')!.exploredOnlyMask).toHaveLength(0);
    expect(findNodeByLabel(aboveFog, 'map-village::roof-house::aboveFog')?.visible).toBe(false);

    tvLayer.dispose();
  });

  it('6. Clima con niebla activa: máscara stencil activa, sin partículas fuera de visión y sin redibujar en escena quieta', () => {
    const weatherLayer = new WeatherLayer();
    const rainCfg = buildWeatherPresetConfig('rain');
    rainCfg.intensity = 100;
    const camera = { x: 500, y: 500, zoom: 1 };

    // Polígono de visión rectangular reducido en el centro: x ∈ [300, 700], y ∈ [300, 700]
    const visiblePoly: ExploredMultiPolygon = [
      [
        [
          [300, 300],
          [700, 300],
          [700, 700],
          [300, 700],
          [300, 300]
        ]
      ]
    ];

    // 20 fotogramas con la escena quieta → la máscara stencil se construye UNA sola vez
    for (let i = 0; i < 20; i++) {
      weatherLayer.update(rainCfg, camera, 1000, 1000, 0.016, {
        clipToFog: true,
        visibleRegion: visiblePoly,
        exploredRegion: [],
        rememberExplored: false
      });
    }

    const dbg = weatherLayer.getDebugState();
    expect(dbg.visible).toBe(true);
    expect(dbg.fogMaskActive).toBe(true);
    expect(dbg.maskRebuildCount).toBe(1);
    expect(dbg.particleCount).toBeGreaterThan(0);

    // Puntos dentro del polígono de visión son visibles; puntos fuera quedan recortados por la máscara
    expect(weatherLayer.isWorldPointInsideFogMask(500, 500)).toBe(true);
    expect(weatherLayer.isWorldPointInsideFogMask(50, 50)).toBe(false);
    expect(weatherLayer.isWorldPointInsideFogMask(950, 950)).toBe(false);

    // Al cambiar la visión (mover PJ), la máscara se reconstruye UNA sola vez más
    const shiftedPoly: ExploredMultiPolygon = [
      [
        [
          [350, 300],
          [750, 300],
          [750, 700],
          [350, 700],
          [350, 300]
        ]
      ]
    ];
    weatherLayer.update(rainCfg, camera, 1000, 1000, 0.016, {
      clipToFog: true,
      visibleRegion: shiftedPoly,
      exploredRegion: [],
      rememberExplored: false
    });
    expect(weatherLayer.getDebugState().maskRebuildCount).toBe(2);

    // Sin ninguna zona visible ni explorada → capa oculta (nada sobre niebla negra)
    weatherLayer.update(rainCfg, camera, 1000, 1000, 0.016, {
      clipToFog: true,
      visibleRegion: [],
      exploredRegion: [],
      rememberExplored: false
    });
    expect(weatherLayer.getDebugState().visible).toBe(false);
  });

  it('7. La vista del máster no cambia con niebla activa: tejado sigue en RoofsLayer al 35 % y respeta sus modos', () => {
    const farScenario = buildHouseScenario({
      doorOpen: false,
      pjX: 50,
      pjY: 350,
      brightRangeInSquares: 1,
      dimRangeInSquares: 0
    });
    const farVis = visionManager.getTokensVisibility(farScenario.entities, 100);

    const masterLayer = new RoofsLayer(true);
    const aboveFog = new Container();
    masterLayer.setAboveFogLayer(aboveFog);

    masterLayer.syncEntities(farScenario.entities, farVis, 100, false, 'transparent', {
      fogEnabled: true,
      explored: [],
      revealed: [],
      rememberExplored: false
    });

    expect(findNodeByLabel(aboveFog, 'map-village::roof-house::aboveFog')).toBeNull();
    const masterSprite = findNodeByLabel(masterLayer, 'map-village::roof-house') as Sprite | null;
    expect(masterSprite).not.toBeNull();
    expect(masterSprite!.visible).toBe(true);
    expect(masterSprite!.alpha).toBeCloseTo(MASTER_ROOF_TRANSPARENT_ALPHA, 4);
    expect(masterSprite!.tint).toBe(0xffffff);

    masterLayer.setMasterRoofViewMode('opaque');
    expect(masterSprite!.visible).toBe(true);
    expect(masterSprite!.alpha).toBe(1);

    masterLayer.setMasterRoofViewMode('hidden');
    expect(masterSprite!.visible).toBe(false);

    // Verificar además que `computeRoofVisionMaskData` respeta paredes ajenas
    const blockedRes = computeRoofVisionMaskData({
      mapEntity: farScenario.mapEntity,
      roof: farScenario.mapEntity.mapData!.roofs![0],
      entities: farScenario.entities,
      gridSize: 100
    });
    expect(blockedRes.visibleMask).toHaveLength(0);

    masterLayer.dispose();
  });

  it('8. Rendimiento en escena quieta: RoofsLayer no recalcula máscaras entre fotogramas y no crea filtros por tejado', () => {
    const { entities } = buildHouseScenario({
      doorOpen: false,
      pjX: 300,
      pjY: 350,
      brightRangeInSquares: 2,
      dimRangeInSquares: 1
    });

    const tvLayer = new RoofsLayer(false);
    const aboveFog = new Container();
    tvLayer.setAboveFogLayer(aboveFog);

    const vis = visionManager.getTokensVisibility(entities, 100);

    // 30 fotogramas idénticos con la escena quieta → solo 1 construcción inicial de máscara
    for (let i = 0; i < 30; i++) {
      tvLayer.syncEntities(entities, vis, 100, false, 'opaque', {
        fogEnabled: true,
        explored: [],
        revealed: [],
        rememberExplored: false
      });
    }

    const metricsStatic = tvLayer.getDebugMetrics();
    expect(metricsStatic.maskRebuildCount).toBe(1);
    expect(metricsStatic.perRoofFilterCount).toBe(0);
    expect(metricsStatic.sharedDimFilterActive).toBe(false); // Con 1 PJ no se usa filtro WebGL

    // Al mover el PJ una casilla → recalcula UNA sola vez
    const movedEntities = entities.map((e) => (e.id === 'pj-1' ? { ...e, x: 340 } : e));
    const movedVis = visionManager.getTokensVisibility(movedEntities, 100);
    tvLayer.syncEntities(movedEntities, movedVis, 100, false, 'opaque', {
      fogEnabled: true,
      explored: [],
      revealed: [],
      rememberExplored: false
    });
    expect(tvLayer.getDebugMetrics().maskRebuildCount).toBe(2);

    // Otros 10 fotogramas quietos tras mover → no vuelve a recalcular
    for (let i = 0; i < 10; i++) {
      tvLayer.syncEntities(movedEntities, movedVis, 100, false, 'opaque', {
        fogEnabled: true,
        explored: [],
        revealed: [],
        rememberExplored: false
      });
    }
    expect(tvLayer.getDebugMetrics().maskRebuildCount).toBe(2);

    tvLayer.dispose();
  });

  it('9. Abrir una puerta sin tener el PJ seleccionado dispara recálculo de visión, niebla y ocultación del tejado', () => {
    doorAnimationManager.reset();
    const { entities } = buildHouseScenario({
      doorOpen: false,
      pjX: 280,
      pjY: 350
    });

    const doorsLayer = new DoorsLayer(false);
    const fogLayer = new FogLayer(false);
    const roofsLayer = new RoofsLayer(false);
    const aboveFog = new Container();
    roofsLayer.setAboveFogLayer(aboveFog);

    const bounds = { x: 0, y: 0, width: 1600, height: 1000 };

    // Estado inicial: puerta cerrada, solo la puerta está seleccionada (el PJ NO está seleccionado)
    expect(doorsLayer.update(entities, ['door-west'], 100, 0)).toBe(false);
    const visClosed = visionManager.getTokensVisibility(entities, 100);
    fogLayer.update({} as any, true, false, visClosed, [], bounds, 100, [], false);
    roofsLayer.syncEntities(entities, visClosed, 100, false, 'opaque', {
      fogEnabled: true,
      explored: [],
      revealed: [],
      rememberExplored: false
    });

    expect(roofsLayer.getRoofFogMaskState('map-village', 'roof-house')?.hidden).toBe(false);
    expect(isPointInMulti(550, 350, fogLayer.getVisibleRegion())).toBe(false);
    const rebuildsBefore = roofsLayer.getDebugMetrics().maskRebuildCount;

    // El máster abre la puerta (sin seleccionar el PJ)
    const entitiesDoorOpen = entities.map((e) =>
      e.id === 'door-west' && e.door ? { ...e, door: { ...e.door, isOpen: true } } : e
    );

    // Durante la animación (t = 0.2s): aún no se ha abierto del todo
    expect(doorsLayer.update(entitiesDoorOpen, ['door-west'], 100, 0.2)).toBe(false);

    // Al completarse la apertura (t = 0.55s): DoorsLayer notifica cambio de visión (`true`)
    const visionChanged = doorsLayer.update(entitiesDoorOpen, ['door-west'], 100, 0.35);
    expect(visionChanged).toBe(true);

    // Recálculo disparado por `doorVisionChanged` actualiza visión del PJ no seleccionado, niebla y tejado
    const visOpen = visionManager.getTokensVisibility(entitiesDoorOpen, 100);
    fogLayer.update({} as any, true, false, visOpen, [], bounds, 100, [], false);
    roofsLayer.syncEntities(entitiesDoorOpen, visOpen, 100, false, 'opaque', {
      fogEnabled: true,
      explored: [],
      revealed: [],
      rememberExplored: false
    });

    // Ahora la niebla revela el interior y la máscara del tejado se recalcula con el agujero en (550, 350)
    expect(isPointInMulti(550, 350, fogLayer.getVisibleRegion())).toBe(true);
    const openState = roofsLayer.getRoofFogMaskState('map-village', 'roof-house');
    expect(openState?.hidden).toBe(false);
    expect(isPointInMulti(550, 350, openState?.visibleMask ?? [])).toBe(false);
    expect(roofsLayer.getDebugMetrics().maskRebuildCount).toBe(rebuildsBefore + 1);

    roofsLayer.dispose();
  });
});
