import { Container, Texture } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isRoofHiddenForEntities,
  resolveEffectiveRoofPlayerMode,
  RoofsLayer
} from '../src/pixi/layers/RoofsLayer';
import { performanceMonitor } from '../src/modules/performance/performanceMonitor';
import { buildPartyStatusSummary } from '../src/modules/combat/partyStatus';
import { normalizeGameState } from '../src/modules/persistence/normalizer';
import { useGameStore } from '../src/stores/useGameStore';
import * as textureCache from '../src/pixi/utils/textureCache';
import type { Entity, MapRoof } from '../src/types/entity';
import type { ExploredMultiPolygon } from '../src/types/game';

function makeMapWithTwoRoofs(): Entity {
  const roofA: MapRoof = {
    id: 'roof-a',
    name: 'Posada',
    contour: [
      { x: 100, y: 100 },
      { x: 300, y: 100 },
      { x: 300, y: 300 },
      { x: 100, y: 300 }
    ],
    imageAssetId: 'asset-roof-a',
    playerVisibility: 'global'
  };
  const roofB: MapRoof = {
    id: 'roof-b',
    name: 'Torre',
    contour: [
      { x: 500, y: 100 },
      { x: 700, y: 100 },
      { x: 700, y: 300 },
      { x: 500, y: 300 }
    ],
    imageAssetId: 'asset-roof-b',
    playerVisibility: 'always_covered'
  };
  return {
    id: 'map-1',
    type: 'map',
    name: 'Aldea',
    assetId: 'asset-map-1',
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 0,
    visibleToPlayers: true,
    mapData: {
      gridWidth: 12,
      gridHeight: 8,
      pixelsPerGrid: 100,
      walls: [],
      portals: [],
      lights: [],
      roofs: [roofA, roofB]
    }
  };
}

function makePj(id: string, x: number, y: number, extraDtp: Record<string, unknown> = {}): Entity {
  return {
    id,
    type: 'token',
    name: id,
    side: 'jugador',
    x,
    y,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    vision: {
      active: true,
      brightRangeInSquares: 5,
      dimRangeInSquares: 2,
      hardness: 0.5,
      shape: 'circle',
      illuminates: true
    },
    dtp: {
      pvCurrent: 40,
      pvMax: 50,
      ppCurrent: 10,
      ppMax: 15,
      BO: 40,
      BD: 20,
      BL: 0,
      BM: 0,
      BDM: 0,
      MM: 0,
      INI: 10,
      armor: 'cuero',
      ...extraDtp
    }
  };
}

describe('Rendimiento (fotogramas largos), control de tejados para jugadores y flechas/monedas', () => {
  beforeEach(() => {
    vi.spyOn(textureCache, 'getTextureForAsset').mockResolvedValue(Texture.WHITE);
    vi.spyOn(textureCache, 'getCachedTexture').mockReturnValue(Texture.WHITE);
    useGameStore.getState().resetGame();
    performanceMonitor.clearLongFrames();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. El modo individual de cada tejado prevalece sobre el modo global', () => {
    const mapEnt = makeMapWithTwoRoofs();
    const pjInsidePosada = makePj('pj-1', 200, 200); // dentro de roof-a
    const pjInsideTorre = makePj('pj-2', 600, 200); // dentro de roof-b
    const entities = [mapEnt, pjInsidePosada, pjInsideTorre];

    const roofGlobal = mapEnt.mapData!.roofs![0]; // playerVisibility: 'global'
    const roofAlwaysCovered = mapEnt.mapData!.roofs![1]; // playerVisibility: 'always_covered'
    const roofRevealed: MapRoof = { ...roofGlobal, playerVisibility: 'revealed' };

    // Global 'hide_all' + individual 'always_covered' → sigue tapado aunque haya PJ dentro
    expect(resolveEffectiveRoofPlayerMode(roofAlwaysCovered, 'hide_all')).toBe('always_covered');
    expect(isRoofHiddenForEntities(mapEnt, roofAlwaysCovered, entities, undefined, 100, 'hide_all')).toBe(false);

    // Global 'show_all' + individual 'revealed' (migrado a 'revealed_fog') → oculto (interior visible)
    expect(resolveEffectiveRoofPlayerMode(roofRevealed, 'show_all')).toBe('revealed_fog');
    expect(isRoofHiddenForEntities(mapEnt, roofRevealed, entities, undefined, 100, 'show_all')).toBe(true);

    // Global 'show_all' + individual 'global' → nunca se quita aunque el PJ esté dentro
    expect(resolveEffectiveRoofPlayerMode(roofGlobal, 'show_all')).toBe('always_covered');
    expect(isRoofHiddenForEntities(mapEnt, roofGlobal, entities, undefined, 100, 'show_all')).toBe(false);
  });

  it('2. Modo global "Ocultar todos" (hide_all) no dibuja tejados en TV/remotos', () => {
    const mapEnt = makeMapWithTwoRoofs();
    // Dejar ambos tejados siguiendo el global
    mapEnt.mapData!.roofs![1].playerVisibility = 'global';
    const pjFar = makePj('pj-far', 20, 20);
    const entities = [mapEnt, pjFar];

    const tvLayer = new RoofsLayer(false);
    const aboveFog = new Container();
    tvLayer.setAboveFogLayer(aboveFog);

    // Sin niebla con hide_all: ningún tejado visible
    tvLayer.syncEntities(entities, [], 100, false, 'opaque', {
      fogEnabled: false,
      playerRoofsMode: 'hide_all'
    });
    expect(tvLayer.getRoofFogMaskState('map-1', 'roof-a')?.hidden).toBe(true);
    expect(tvLayer.getRoofFogMaskState('map-1', 'roof-b')?.hidden).toBe(true);

    // Con niebla activa y hide_all: tampoco se dibuja ningún tejado sobre niebla
    tvLayer.syncEntities(entities, [], 100, false, 'opaque', {
      fogEnabled: true,
      playerRoofsMode: 'hide_all'
    });
    expect(tvLayer.getRoofFogMaskState('map-1', 'roof-a')?.visibleMask).toHaveLength(0);
    expect(tvLayer.getRoofFogMaskState('map-1', 'roof-b')?.visibleMask).toHaveLength(0);

    tvLayer.dispose();
  });

  it('3. "Revelar todo el mapa" quita niebla y oculta todos los tejados; "Deshacer revelado" restaura el estado previo exacto', () => {
    const store = useGameStore.getState();
    const mapEnt = makeMapWithTwoRoofs();
    const exploredPoly: ExploredMultiPolygon = [
      [[[0, 0], [150, 0], [150, 150], [0, 150], [0, 0]]]
    ];
    store.addEntity(mapEnt);
    store.setFogConfig({ enabled: true, rememberExplored: true, explored: exploredPoly });
    store.setPlayerRoofsMode('auto');

    // Revelar todo el mapa de golpe
    useGameStore.getState().revealAllMap();
    const afterReveal = useGameStore.getState();
    expect(afterReveal.revealAllMapSnapshot).not.toBeNull();
    expect(afterReveal.game.fog.enabled).toBe(false);
    expect(afterReveal.game.playerRoofsMode).toBe('hide_all');
    const revealedMap = afterReveal.game.entities.find((e) => e.id === 'map-1')!;
    // El override 'always_covered' de roof-b se limpia para que TODOS queden revelados
    expect(revealedMap.mapData!.roofs![1].playerVisibility).toBe('global');

    // Deshacer revelado → restaura niebla, explorado, modo global y modo individual exactos
    useGameStore.getState().undoRevealAllMap();
    const afterUndo = useGameStore.getState();
    expect(afterUndo.revealAllMapSnapshot).toBeNull();
    expect(afterUndo.game.fog.enabled).toBe(true);
    expect(afterUndo.game.fog.rememberExplored).toBe(true);
    expect(afterUndo.game.fog.explored).toEqual(exploredPoly);
    expect(afterUndo.game.playerRoofsMode).toBe('auto');
    const restoredMap = afterUndo.game.entities.find((e) => e.id === 'map-1')!;
    expect(restoredMap.mapData!.roofs![0].playerVisibility).toBe('global');
    expect(restoredMap.mapData!.roofs![1].playerVisibility).toBe('always_covered');
  });

  it('4. Escena quieta no genera fotogramas largos; los > 100 ms registran causa y segundo plano marca throttled sin bajar la media', () => {
    performanceMonitor.clearLongFrames();
    performanceMonitor.setLocalSource('master');

    // 60 frames estables a 16.6 ms → 0 fotogramas largos
    let t = 10000;
    performanceMonitor.sampleLocalFps(t, false);
    for (let i = 0; i < 60; i++) {
      t += 16.6;
      performanceMonitor.recordFrame(t, false);
    }
    expect(performanceMonitor.getLongFrames()).toHaveLength(0);
    const healthySnap = performanceMonitor.sampleLocalFps(t, false);
    expect(healthySnap.throttled).toBe(false);
    expect(healthySnap.currentFps).toBeGreaterThanOrEqual(55);
    const avgBeforeBg = healthySnap.avgFps;

    // Un fotograma largo (180 ms) con causa explícita queda registrado
    performanceMonitor.noteFrameWork('Máscaras de tejados');
    t += 180;
    performanceMonitor.recordFrame(t, false);
    const longs = performanceMonitor.getLongFrames();
    expect(longs).toHaveLength(1);
    expect(longs[0].durationMs).toBeGreaterThanOrEqual(180);
    expect(longs[0].cause).toContain('Máscaras de tejados');

    // Ventana oculta/tapada (document.hidden = true): marca throttled y NO contamina avgFps ni genera falso tirón al volver
    t += 2500;
    const bgSnap = performanceMonitor.sampleLocalFps(t, true);
    expect(bgSnap.throttled).toBe(true);
    expect(bgSnap.avgFps).toBe(avgBeforeBg);

    // Al volver de segundo plano tras 3 s, el primer frame NO añade un falso fotograma largo
    t += 3000;
    performanceMonitor.recordFrame(t, false);
    expect(performanceMonitor.getLongFrames()).toHaveLength(1);
  });

  it('5. partyStatus incluye flechas y monedas solo para PJ cuando están definidas, nunca para enemigos; partidas antiguas cargan bien', () => {
    const pjWithResources = makePj('pj-archer', 100, 100, { arrows: 18, coins: 45 });
    const pjWithoutResources = makePj('pj-mage', 200, 100);
    const enemyWithResources: Entity = {
      ...makePj('goblin-1', 300, 100, { arrows: 12, coins: 5 }),
      side: 'enemigo'
    };

    const baseGame = {
      ...useGameStore.getState().game,
      entities: [pjWithResources, pjWithoutResources, enemyWithResources]
    };

    const summary = buildPartyStatusSummary(baseGame);
    expect(summary).toHaveLength(2);

    const archer = summary.find((m) => m.id === 'pj-archer')!;
    expect(archer.arrows).toBe(18);
    expect(archer.coins).toBe(45);

    const mage = summary.find((m) => m.id === 'pj-mage')!;
    expect(mage.arrows).toBeUndefined();
    expect(mage.coins).toBeUndefined();

    // Ningún enemigo entra en partyStatus
    expect(summary.find((m) => m.id === 'goblin-1')).toBeUndefined();

    // Retrocompatibilidad: partida antigua sin arrows, coins ni playerRoofsMode carga sin errores
    const legacyGame = {
      ...useGameStore.getState().game,
      entities: [pjWithoutResources]
    };
    delete (legacyGame as any).playerRoofsMode;
    const normalized = normalizeGameState(legacyGame);
    expect(normalized.playerRoofsMode).toBe('auto');
    expect(normalized.entities[0].dtp?.arrows).toBeUndefined();
    expect(normalized.entities[0].dtp?.coins).toBeUndefined();
  });
});
