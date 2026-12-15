import fs from 'fs';
import path from 'path';
import { Container, Sprite, Texture } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeRoofFogVisibility,
  EXPLORED_ROOF_TINT,
  MASTER_ROOF_TRANSPARENT_ALPHA,
  RoofsLayer
} from '../src/pixi/layers/RoofsLayer';
import * as textureCache from '../src/pixi/utils/textureCache';
import { visionManager } from '../src/modules/vision/visionManager';
import { unionExplored } from '../src/modules/vision/fogMemory';
import type { Entity } from '../src/types/entity';
import type { ExploredMultiPolygon } from '../src/types/game';

function buildHouseScenario(opts: {
  doorOpen: boolean;
  pjX: number;
  pjY: number;
  brightRangeInSquares?: number;
  dimRangeInSquares?: number;
  extraBlockingWallX?: number;
  manualHidden?: boolean;
}): { mapEntity: Entity; entities: Entity[] } {
  const gridSize = 100;
  // Casa rectangular: x ∈ [400, 800], y ∈ [200, 500] (4×3 casillas)
  // Puerta en pared oeste: x = 400, y ∈ [300, 400]
  const walls = [
    { p1: { x: 400, y: 200 }, p2: { x: 800, y: 200 } },
    { p1: { x: 800, y: 200 }, p2: { x: 800, y: 500 } },
    { p1: { x: 800, y: 500 }, p2: { x: 400, y: 500 } },
    { p1: { x: 400, y: 200 }, p2: { x: 400, y: 300 } },
    { p1: { x: 400, y: 400 }, p2: { x: 400, y: 500 } }
  ];

  if (typeof opts.extraBlockingWallX === 'number') {
    walls.push({
      p1: { x: opts.extraBlockingWallX, y: 0 },
      p2: { x: opts.extraBlockingWallX, y: 800 }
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

function findRoofSpriteInContainer(root: Container, roofKey: string): Sprite | null {
  for (const mapCont of root.children) {
    if (!(mapCont instanceof Container)) continue;
    for (const child of mapCont.children) {
      if (child instanceof Sprite && child.label === roofKey) {
        return child;
      }
    }
  }
  return null;
}

describe('Tejados con niebla activa en TV/jugadores vs Máster', () => {
  beforeEach(() => {
    vi.spyOn(textureCache, 'getTextureForAsset').mockResolvedValue(Texture.WHITE);
    vi.spyOn(textureCache, 'getCachedTexture').mockReturnValue(Texture.WHITE);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. PixiRenderer monta RoofsAboveFogLayer inmediatamente POR ENCIMA de FogLayer (y RoofsLayer sigue bajo PlayfieldLayer)', () => {
    const rendererSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/pixi/PixiRenderer.ts'),
      'utf-8'
    );
    const idxMaps = rendererSrc.indexOf('this.worldContainer.addChild(this.mapsLayer)');
    const idxRoofs = rendererSrc.indexOf('this.worldContainer.addChild(this.roofsLayer)');
    const idxPlayfield = rendererSrc.indexOf('this.worldContainer.addChild(this.playfieldLayer)');
    const idxFog = rendererSrc.indexOf('this.worldContainer.addChild(this.fogLayer)');
    const idxRoofsAboveFog = rendererSrc.indexOf('this.worldContainer.addChild(this.roofsAboveFogLayer)');

    expect(idxMaps).toBeGreaterThan(-1);
    expect(idxRoofs).toBeGreaterThan(idxMaps);
    expect(idxPlayfield).toBeGreaterThan(idxRoofs);
    expect(idxFog).toBeGreaterThan(idxPlayfield);
    expect(idxRoofsAboveFog).toBeGreaterThan(idxFog);
  });

  it('2. PJ fuera de una casa cerrada con niebla → el tejado se dibuja opaco y POR ENCIMA de la niebla', () => {
    const { entities } = buildHouseScenario({
      doorOpen: false,
      pjX: 280,
      pjY: 350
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

    const key = 'map-village::roof-house';
    const aboveSprite = findRoofSpriteInContainer(aboveFog, key);
    const belowSprite = findRoofSpriteInContainer(tvLayer, key);

    expect(aboveSprite).not.toBeNull();
    expect(belowSprite).toBeNull();
    expect(aboveSprite!.visible).toBe(true);
    expect(aboveSprite!.alpha).toBe(1);
    expect(aboveSprite!.tint).toBe(0xffffff);

    tvLayer.dispose();
  });

  it('3. PJ lejos o bloqueado sin línea de vista con niebla → el tejado queda tapado por la niebla', () => {
    // 3a. PJ fuera de alcance (en x=50 con alcance total 1 casilla = 100 px → visión llega hasta x=150, a 250 px de la casa en x=400)
    const farScenario = buildHouseScenario({
      doorOpen: false,
      pjX: 50,
      pjY: 350,
      brightRangeInSquares: 1,
      dimRangeInSquares: 0
    });

    const tvLayer = new RoofsLayer(false);
    const aboveFog = new Container();
    tvLayer.setAboveFogLayer(aboveFog);

    const farVis = visionManager.getTokensVisibility(farScenario.entities, 100);
    tvLayer.syncEntities(farScenario.entities, farVis, 100, false, 'opaque', {
      fogEnabled: true,
      explored: [],
      revealed: [],
      rememberExplored: false
    });

    const key = 'map-village::roof-house';
    expect(findRoofSpriteInContainer(aboveFog, key)).toBeNull();
    const hiddenSprite = findRoofSpriteInContainer(tvLayer, key);
    expect(hiddenSprite).not.toBeNull();
    expect(hiddenSprite!.visible).toBe(false);

    // 3b. PJ con alcance largo pero un muro opaco intermedio en x=250 bloquea la línea de vista (a 150 px de la casa > 50 px)
    const blockedScenario = buildHouseScenario({
      doorOpen: false,
      pjX: 150,
      pjY: 350,
      brightRangeInSquares: 6,
      dimRangeInSquares: 2,
      extraBlockingWallX: 250
    });
    const blockedVis = visionManager.getTokensVisibility(blockedScenario.entities, 100);
    tvLayer.syncEntities(blockedScenario.entities, blockedVis, 100, false, 'opaque', {
      fogEnabled: true,
      explored: [],
      revealed: [],
      rememberExplored: false
    });

    expect(findRoofSpriteInContainer(aboveFog, key)).toBeNull();
    expect(findRoofSpriteInContainer(tvLayer, key)!.visible).toBe(false);

    tvLayer.dispose();
  });

  it('4. PJ dentro de la casa o mirando por puerta abierta → el tejado se oculta y la niebla gestiona el interior', () => {
    const tvLayer = new RoofsLayer(false);
    const aboveFog = new Container();
    tvLayer.setAboveFogLayer(aboveFog);
    const key = 'map-village::roof-house';

    // 4a. PJ fuera mirando por puerta ABIERTA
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

    expect(findRoofSpriteInContainer(aboveFog, key)).toBeNull();
    expect(findRoofSpriteInContainer(tvLayer, key)!.visible).toBe(false);

    // 4b. PJ dentro de la casa (incluso con puerta cerrada)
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

    expect(findRoofSpriteInContainer(aboveFog, key)).toBeNull();
    expect(findRoofSpriteInContainer(tvLayer, key)!.visible).toBe(false);

    tvLayer.dispose();
  });

  it('5. Con "Recordar zonas exploradas" activo, un tejado ya visto sigue dibujado atenuado al alejarse el PJ; si se desactiva, se tapa', () => {
    // Paso 1: PJ pasa junto a la casa y su visión se acumula en `explored`
    const nearScenario = buildHouseScenario({
      doorOpen: false,
      pjX: 280,
      pjY: 350
    });
    const nearVis = visionManager.getTokensVisibility(nearScenario.entities, 100);
    const explored: ExploredMultiPolygon = unionExplored(
      [],
      nearVis.map((v) => v.totalPolygon)
    );

    // Paso 2: PJ se aleja mucho (sin línea de vista actual)
    const farScenario = buildHouseScenario({
      doorOpen: false,
      pjX: 50,
      pjY: 50,
      brightRangeInSquares: 1,
      dimRangeInSquares: 0
    });
    const farVis = visionManager.getTokensVisibility(farScenario.entities, 100);

    const tvLayer = new RoofsLayer(false);
    const aboveFog = new Container();
    tvLayer.setAboveFogLayer(aboveFog);
    const key = 'map-village::roof-house';

    // Con rememberExplored = true → tejado visible sobre niebla pero atenuado como lo explorado
    tvLayer.syncEntities(farScenario.entities, farVis, 100, false, 'opaque', {
      fogEnabled: true,
      explored,
      revealed: [],
      rememberExplored: true
    });

    const exploredSprite = findRoofSpriteInContainer(aboveFog, key);
    expect(exploredSprite).not.toBeNull();
    expect(exploredSprite!.visible).toBe(true);
    expect(exploredSprite!.alpha).toBe(1);
    expect(exploredSprite!.tint).toBe(EXPLORED_ROOF_TINT);

    // Con rememberExplored = false → el tejado vuelve a quedar tapado por la niebla
    tvLayer.syncEntities(farScenario.entities, farVis, 100, false, 'opaque', {
      fogEnabled: true,
      explored,
      revealed: [],
      rememberExplored: false
    });

    expect(findRoofSpriteInContainer(aboveFog, key)).toBeNull();
    expect(findRoofSpriteInContainer(tvLayer, key)!.visible).toBe(false);

    // Caso límite: una casa dentro de un hueco inexplorado lejano NO cuenta como explorada
    const donutExplored: ExploredMultiPolygon = [
      [
        // Anillo exterior enorme
        [
          [0, 0],
          [1600, 0],
          [1600, 1000],
          [0, 1000],
          [0, 0]
        ],
        // Hueco inexplorado que envuelve la casa [400..800, 200..500] con 200 px de margen (> 50 px)
        [
          [200, 50],
          [1000, 50],
          [1000, 700],
          [200, 700],
          [200, 50]
        ]
      ]
    ];
    expect(
      computeRoofFogVisibility({
        mapEntity: farScenario.mapEntity,
        roof: farScenario.mapEntity.mapData!.roofs![0],
        visibilities: [],
        gridSize: 100,
        explored: donutExplored,
        rememberExplored: true
      })
    ).toBe('hidden');

    tvLayer.dispose();
  });

  it('6. La vista del máster no cambia con niebla activa: tejado sigue en RoofsLayer al 35 % y respeta sus modos', () => {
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
    const key = 'map-village::roof-house';

    masterLayer.syncEntities(farScenario.entities, farVis, 100, false, 'transparent', {
      fogEnabled: true,
      explored: [],
      revealed: [],
      rememberExplored: false
    });

    // En el máster (sin vista previa): nunca se mueve a aboveFog y sigue al 35 %
    expect(findRoofSpriteInContainer(aboveFog, key)).toBeNull();
    const masterSprite = findRoofSpriteInContainer(masterLayer, key);
    expect(masterSprite).not.toBeNull();
    expect(masterSprite!.visible).toBe(true);
    expect(masterSprite!.alpha).toBeCloseTo(MASTER_ROOF_TRANSPARENT_ALPHA, 4);
    expect(masterSprite!.tint).toBe(0xffffff);

    masterLayer.setMasterRoofViewMode('opaque');
    expect(masterSprite!.visible).toBe(true);
    expect(masterSprite!.alpha).toBe(1);
    expect(masterSprite!.tint).toBe(0xffffff);

    masterLayer.setMasterRoofViewMode('hidden');
    expect(masterSprite!.visible).toBe(false);

    masterLayer.dispose();
  });
});
