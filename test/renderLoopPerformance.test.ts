import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Container } from 'pixi.js';
import { TokensLayer } from '../src/pixi/layers/TokensLayer';
import { DoorsLayer } from '../src/pixi/layers/DoorsLayer';
import { AmbientLayer } from '../src/pixi/layers/AmbientLayer';
import { EffectsLayer } from '../src/pixi/layers/EffectsLayer';
import { PixiRenderer } from '../src/pixi/PixiRenderer';
import { doorAnimationManager } from '../src/modules/doors/doorAnimationManager';
import { visionManager } from '../src/modules/vision/visionManager';
import { lightManager } from '../src/modules/lights/lightManager';
import { useGameStore } from '../src/stores/useGameStore';
import { Entity } from '../src/types/entity';
import { CameraState, ExploredMultiPolygon } from '../src/types/game';

describe('Bloque 1 — Optimizaciones de rendimiento y fluidez', () => {
  beforeEach(() => {
    doorAnimationManager.reset();
    vi.restoreAllMocks();
  });

  it('1. TokensLayer reutiliza el mismo Text y Graphics de estados sin recrearlos en cada sync', () => {
    const layer = new TokensLayer(true);
    const token: Entity = {
      id: 'tok_status_perf',
      type: 'token',
      name: 'Guerrero',
      x: 100,
      y: 100,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      locked: false,
      visibleToPlayers: true,
      statuses: [
        { id: 'st_1', type: 'Sangrado', turnsRemaining: 3, visibleToPlayers: true }
      ]
    };

    layer.syncEntities([token], [], [], false, false, 70, 1);
    const tokenContainer = layer.getChildByLabel('tok_status_perf') as Container;
    const statusesContainer = tokenContainer.getChildByLabel('statuses') as Container;
    expect(statusesContainer).toBeDefined();
    expect(statusesContainer.children.length).toBe(1);

    const firstBadgeItem = statusesContainer.children[0] as Container;
    const firstBg = firstBadgeItem.children[0];
    const firstText = firstBadgeItem.children[1];

    // Ejecutar 30 syncs seguidos sin cambiar los estados ni el zoom
    for (let i = 0; i < 30; i++) {
      layer.syncEntities([token], [], [], false, false, 70, 1);
    }

    expect(statusesContainer.children.length).toBe(1);
    expect(statusesContainer.children[0]).toBe(firstBadgeItem);
    expect((statusesContainer.children[0] as Container).children[0]).toBe(firstBg);
    expect((statusesContainer.children[0] as Container).children[1]).toBe(firstText);

    // Al cambiar el estado, se actualiza el texto reutilizando la misma instancia Text
    const updatedToken: Entity = {
      ...token,
      statuses: [{ id: 'st_1', type: 'Sangrado', turnsRemaining: 2, visibleToPlayers: true }]
    };
    layer.syncEntities([updatedToken], [], [], false, false, 70, 1);
    expect((statusesContainer.children[0] as Container).children[1]).toBe(firstText);
    expect((firstText as any).text).toContain('2');
  });

  it('2. DoorsLayer no limpia ni redibuja Graphics cuando las puertas están en reposo', () => {
    const layer = new DoorsLayer(true);
    const clearSpy = vi.spyOn((layer as any).graphics, 'clear');

    const door: Entity = {
      id: 'door_perf_1',
      type: 'door',
      name: 'Puerta',
      x: 100,
      y: 100,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      locked: false,
      visibleToPlayers: true,
      door: {
        p1: { x: 70, y: 100 },
        p2: { x: 140, y: 100 },
        isOpen: false,
        isLocked: false,
        type: 'normal'
      }
    };

    doorAnimationManager.initDoor(door.id, false);

    // Primer dibujado sí llama a clear()
    layer.update([door], [], 70, 0.016);
    expect(clearSpy).toHaveBeenCalledTimes(1);

    // Siguientes 60 frames en reposo: 0 redibujos
    for (let i = 0; i < 60; i++) {
      layer.update([door], [], 70, 0.016);
    }
    expect(clearSpy).toHaveBeenCalledTimes(1);

    // Si la puerta empieza a abrirse, vuelve a redibujar
    const openingDoor: Entity = {
      ...door,
      door: { ...door.door!, isOpen: true }
    };
    layer.update([openingDoor], [], 70, 0.05);
    expect(clearSpy).toHaveBeenCalledTimes(2);
  });

  it('3. AmbientLayer.tick() no realiza trabajo en reposo y sí se ejecuta cuando hay flicker o transición', () => {
    const layer = new AmbientLayer(true);
    const bounds = { x: -500, y: -500, width: 1000, height: 1000 };
    const dusk = { preset: 'dusk' as const, color: '#c84224', intensity: 60 };

    const staticLight = {
      lightId: 'l_static',
      center: { x: 0, y: 0 },
      brightRangePx: 140,
      totalRangePx: 280,
      color: '#ff9a3c',
      intensity: 0.8,
      flicker: false,
      visibleToPlayers: true,
      brightPolygon: [
        { x: -140, y: -140 },
        { x: 140, y: -140 },
        { x: 140, y: 140 },
        { x: -140, y: 140 }
      ],
      totalPolygon: [
        { x: -280, y: -280 },
        { x: 280, y: -280 },
        { x: 280, y: 280 },
        { x: -280, y: 280 }
      ]
    };

    // Inicializar en estado ya convergido (dusk = valores iniciales) sin parpadeo
    layer.update(dusk, [staticLight], bounds, 2.0, []);
    expect(layer.tick(0.016)).toBe(false);

    // Con luz parpadeante (flicker: true), tick() sí debe ejecutarse
    layer.update(dusk, [{ ...staticLight, flicker: true }], bounds, 0.016, []);
    expect(layer.tick(0.016)).toBe(true);

    // Al cambiar preset ambiental (night), tick() corre durante la transición y luego se detiene al converger
    const night = { preset: 'night' as const, color: '#091124', intensity: 85 };
    layer.update(night, [staticLight], bounds, 0.016, []);
    expect(layer.tick(0.016)).toBe(true);
    for (let i = 0; i < 400; i++) {
      layer.tick(0.05);
    }
    expect(layer.tick(0.016)).toBe(false);
  });

  it('4. EffectsLayer actualiza correctamente la caché de visibilidad al mover el efecto o cambiar la región', () => {
    const layer = new EffectsLayer(false);
    const camera: CameraState = { x: 0, y: 0, zoom: 1 };
    const regionA: ExploredMultiPolygon = [
      [[[0, 0], [200, 0], [200, 200], [0, 200]]]
    ];
    const regionB: ExploredMultiPolygon = [
      [[[400, 400], [600, 400], [600, 600], [400, 600]]]
    ];

    const effect: Entity = {
      id: 'eff_perf',
      type: 'effect',
      name: 'Fuego',
      x: 100,
      y: 100,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      locked: false,
      visibleToPlayers: true,
      opacity: 1,
      effect: { preset: 'fire', color: '#ff6600', intensity: 1, speed: 1, radius: 70 }
    };

    layer.update([effect], camera, 1920, 1080, 0.016, false, true, regionA);
    const node = layer.children[0];
    expect(node.visible).toBe(true);

    // Cambia la referencia de la región visible (ahora el efecto queda fuera): debe invalidar caché y ocultarse
    for (let i = 0; i < 60; i++) {
      layer.update([effect], camera, 1920, 1080, 0.016, false, true, regionB);
    }
    expect(node.visible).toBe(false);

    // Si el efecto se mueve dentro de regionB: vuelve a invalidar caché y se muestra
    const movedEffect: Entity = { ...effect, x: 500, y: 500 };
    for (let i = 0; i < 60; i++) {
      layer.update([movedEffect], camera, 1920, 1080, 0.016, false, true, regionB);
    }
    expect(node.visible).toBe(true);
  });

  it('5. PixiRenderer.sync() usa el fast-path de cámara sin recalcular visión ni luces al hacer pan', () => {
    useGameStore.getState().resetGame();
    const baseGame = useGameStore.getState().game;

    const renderer = new PixiRenderer(true);
    renderer.isInitialized = true;
    renderer.app = {
      screen: { width: 1280, height: 720 },
      renderer: {}
    } as any;
    renderer.worldContainer = new Container();

    const makeStub = () => ({
      syncEntities: vi.fn(),
      update: vi.fn(),
      setTokenNameVisibility: vi.fn(),
      setTokenStatusPosition: vi.fn(),
      getVisibleRegion: vi.fn(() => [])
    });

    renderer.mapsLayer = makeStub() as any;
    renderer.debugVttLayer = makeStub() as any;
    renderer.gridLayer = makeStub() as any;
    renderer.doorsLayer = makeStub() as any;
    renderer.fogLayer = makeStub() as any;
    renderer.tokensLayer = makeStub() as any;
    renderer.effectsLayer = makeStub() as any;
    renderer.ambientLayer = makeStub() as any;
    renderer.weatherLayer = makeStub() as any;
    renderer.movementPathLayer = makeStub() as any;
    renderer.lightsLayer = makeStub() as any;
    renderer.wallsLayer = makeStub() as any;
    renderer.rulerLayer = makeStub() as any;
    renderer.gizmoLayer = makeStub() as any;
    renderer.playerFrameLayout = makeStub() as any;
    renderer.fogToolLayer = makeStub() as any;

    const visSpy = vi.spyOn(visionManager, 'getTokensVisibility');
    const lightSpy = vi.spyOn(lightManager, 'getLightsVisibility');

    const ruler = {
      active: false,
      mode: 'straight' as const,
      diagonalRule: '5e' as const,
      startPos: null,
      currentPos: null,
      visibleToPlayers: false
    };
    const selectedIds: string[] = [];
    const draftWalls: any[] = [];

    // 1er sync completo
    renderer.sync(baseGame, ruler, selectedIds, true, draftWalls, false, true, 'select', null);
    expect(visSpy).toHaveBeenCalledTimes(1);
    expect(lightSpy).toHaveBeenCalledTimes(1);
    expect(renderer.gridLayer.update).toHaveBeenCalledTimes(1);
    expect(renderer.tokensLayer.syncEntities).toHaveBeenCalledTimes(1);

    // 2do sync: SOLO cambia pan de masterCamera (mismo zoom) -> fast-path
    const pannedGame = {
      ...baseGame,
      masterCamera: { x: 250, y: -120, zoom: baseGame.masterCamera.zoom }
    };
    renderer.sync(pannedGame, ruler, selectedIds, true, draftWalls, false, true, 'select', null);

    expect(visSpy).toHaveBeenCalledTimes(1); // NO recalculado
    expect(lightSpy).toHaveBeenCalledTimes(1); // NO recalculado
    expect(renderer.fogLayer.update).toHaveBeenCalledTimes(1); // NO recalculado
    expect(renderer.tokensLayer.syncEntities).toHaveBeenCalledTimes(1); // En pan puro tampoco hace falta
    expect(renderer.gridLayer.update).toHaveBeenCalledTimes(2); // Cuadrícula sí actualiza
    expect(renderer.worldContainer.x).toBe(1280 / 2 - 250 * baseGame.masterCamera.zoom);

    // 3er sync: cambia zoom -> sigue en fast-path (sin visión/luces), pero sí reescala tokens/gizmo/regla
    const zoomedGame = {
      ...pannedGame,
      masterCamera: { x: 250, y: -120, zoom: 1.5 }
    };
    renderer.sync(zoomedGame, ruler, selectedIds, true, draftWalls, false, true, 'select', null);

    expect(visSpy).toHaveBeenCalledTimes(1); // NO recalculado
    expect(lightSpy).toHaveBeenCalledTimes(1); // NO recalculado
    expect(renderer.tokensLayer.syncEntities).toHaveBeenCalledTimes(2); // Sí reescalado por zoom
    expect(renderer.gizmoLayer.update).toHaveBeenCalledTimes(2);
  });
});
