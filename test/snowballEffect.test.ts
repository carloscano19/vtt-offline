import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  SNOWBALL_BURST_DURATION_SEC,
  SNOWBALL_DEFAULT_SPEED,
  SNOWBALL_END_DIAMETER_CELLS,
  SNOWBALL_START_DIAMETER_CELLS,
  computePolylineMetrics,
  createSnowballEvent,
  evaluateSnowballAt,
  isSnowballVisibleToViewer,
  snowballBus,
  type SnowballEvent
} from '../src/modules/effects/snowballEffect';
import { launchSnowball } from '../src/modules/effects/snowballDispatcher';
import { SnowballLayer } from '../src/pixi/layers/SnowballLayer';
import { useGameStore } from '../src/stores/useGameStore';
import { useUIStore } from '../src/stores/useUIStore';
import type { ExploredMultiPolygon, GameState } from '../src/types/game';

describe('Efecto «Bola de nieve rodando»', () => {
  beforeEach(() => {
    useUIStore.getState().setLastSnowballPath(null);
    useUIStore.getState().setSnowballSpeedCellsPerSec(SNOWBALL_DEFAULT_SPEED);
    useUIStore.getState().setSnowballNoAcceleration(false);
    useUIStore.getState().setActiveTool('select');
  });

  it('(a) evalúa posición en t=0, punto medio y final con tamaño creciente 0.6 → 1.5 casillas (sin y con aceleración)', () => {
    const gridSize = 100;
    const startTime = 1_000_000;
    const path = [
      { x: 0, y: 0 },
      { x: 1000, y: 0 } // 10 casillas
    ];

    // 1. Sin aceleración: 2 casillas/s -> duración de rodado exacta = 5 s
    const linearEv = createSnowballEvent(path, 2, true, gridSize, startTime);
    const s0 = evaluateSnowballAt(linearEv, startTime);
    expect(s0.phase).toBe('rolling');
    expect(s0.x).toBeCloseTo(0, 4);
    expect(s0.y).toBeCloseTo(0, 4);
    expect(s0.diameterCells).toBeCloseTo(SNOWBALL_START_DIAMETER_CELLS, 4);
    expect(s0.diameterPx).toBeCloseTo(60, 4);
    expect(s0.rollDurationSec).toBeCloseTo(5, 4);

    const sMid = evaluateSnowballAt(linearEv, startTime + 2500);
    expect(sMid.phase).toBe('rolling');
    expect(sMid.x).toBeCloseTo(500, 4);
    expect(sMid.y).toBeCloseTo(0, 4);
    expect(sMid.diameterCells).toBeCloseTo(1.05, 4);
    expect(sMid.diameterPx).toBeCloseTo(105, 4);

    const sEnd = evaluateSnowballAt(linearEv, startTime + 5000);
    expect(sEnd.phase).toBe('rolling');
    expect(sEnd.x).toBeCloseTo(1000, 4);
    expect(sEnd.diameterCells).toBeCloseTo(SNOWBALL_END_DIAMETER_CELLS, 4);
    expect(sEnd.diameterPx).toBeCloseTo(150, 4);

    // 2. Con aceleración suave (+30 % hacia el final, velocidad media 1.15x)
    const accelEv = createSnowballEvent(path, 2, false, gridSize, startTime);
    const a0 = evaluateSnowballAt(accelEv, startTime);
    expect(a0.phase).toBe('rolling');
    expect(a0.x).toBeCloseTo(0, 4);
    expect(a0.diameterCells).toBeCloseTo(0.6, 4);
    expect(a0.rollDurationSec).toBeCloseTo(10 / (2 * 1.15), 4);

    // A mitad de tiempo, por acelerar progresivamente, ha recorrido ligeramente menos del 50 %
    const halfTimeMs = startTime + (a0.rollDurationSec * 1000) / 2;
    const aMid = evaluateSnowballAt(accelEv, halfTimeMs);
    expect(aMid.phase).toBe('rolling');
    expect(aMid.progress).toBeGreaterThan(0.45);
    expect(aMid.progress).toBeLessThan(0.5);
    expect(aMid.diameterCells).toBeGreaterThan(0.6);
    expect(aMid.diameterCells).toBeLessThan(1.5);

    const aEnd = evaluateSnowballAt(accelEv, startTime + a0.rollDurationSec * 1000);
    expect(aEnd.x).toBeCloseTo(1000, 3);
    expect(aEnd.diameterCells).toBeCloseTo(1.5, 4);
  });

  it('(b) sigue una polilínea de varios puntos sin saltos en las esquinas', () => {
    const gridSize = 70;
    const startTime = 50_000;
    const path = [
      { x: 0, y: 0 },
      { x: 210, y: 0 },
      { x: 210, y: 210 },
      { x: 420, y: 210 }
    ];
    const ev = createSnowballEvent(path, 2, true, gridSize, startTime);
    const metrics = computePolylineMetrics(path);
    expect(metrics.totalLength).toBeCloseTo(630, 4);

    // Muestrear 60 instantes a lo largo del recorrido y comprobar continuidad (sin saltos)
    const rollMs = evaluateSnowballAt(ev, startTime).rollDurationSec * 1000;
    const steps = 60;
    const maxExpectedStep = (metrics.totalLength / steps) * 1.15;

    let prev = evaluateSnowballAt(ev, startTime, metrics);
    for (let i = 1; i <= steps; i++) {
      const t = startTime + (rollMs * i) / steps;
      const curr = evaluateSnowballAt(ev, t, metrics);
      const jump = Math.hypot(curr.x - prev.x, curr.y - prev.y);
      expect(jump).toBeLessThanOrEqual(maxExpectedStep);
      expect(curr.diameterPx).toBeGreaterThanOrEqual(prev.diameterPx - 1e-6);
      prev = curr;
    }

    expect(prev.x).toBeCloseTo(420, 3);
    expect(prev.y).toBeCloseTo(210, 3);
  });

  it('(c) desaparece tras el estallido final sin dejar entidades residuales en la capa ni en GameState', () => {
    const startTime = 200_000;
    const path = [
      { x: 100, y: 100 },
      { x: 300, y: 100 }
    ];
    const ev = createSnowballEvent(path, 2, true, 100, startTime); // 2 casillas a 2 cas/s -> 1 s de rodado
    const layer = new SnowballLayer(true);

    const initialEntitiesCount = useGameStore.getState().game.entities.length;
    layer.trigger(ev);
    expect(layer.getActiveCount()).toBe(1);

    // Durante el rodado (0.5 s)
    layer.tick(0.016, startTime + 500, false, false);
    expect(layer.getActiveCount()).toBe(1);
    expect(layer.getActiveSnowballVisibility(ev.id)).toBe(true);

    // Durante el estallido (1.2 s)
    layer.tick(0.016, startTime + 1200, false, false);
    expect(layer.getActiveCount()).toBe(1);

    // Tras terminar el estallido (> 1.5 s)
    layer.tick(0.016, startTime + (1 + SNOWBALL_BURST_DURATION_SEC + 0.1) * 1000, false, false);
    expect(layer.getActiveCount()).toBe(0);
    expect(useGameStore.getState().game.entities.length).toBe(initialEntitiesCount);
  });

  it('(d) no se guarda en GameState ni modifica la serialización del autoguardado', () => {
    const beforeJson = JSON.stringify(useGameStore.getState().game);

    const ev = launchSnowball(
      [
        { x: 0, y: 0 },
        { x: 350, y: 140 }
      ],
      2,
      false,
      70
    );
    expect(ev).not.toBeNull();

    const afterGame = useGameStore.getState().game;
    const afterJson = JSON.stringify(afterGame);
    expect(afterJson).toBe(beforeJson);
    expect('snowball' in (afterGame as Record<string, unknown>)).toBe(false);
    expect(afterJson).not.toContain('snowball_');
  });

  it('(e) para jugadores es visible solo dentro de la zona visible y oculta en la niebla; el máster la ve siempre', () => {
    // Polígono visible: cuadrado [0..200, 0..200]
    const visibleRegion: ExploredMultiPolygon = [
      [
        [
          [0, 0],
          [200, 0],
          [200, 200],
          [0, 200]
        ]
      ]
    ];

    // Función pura
    expect(isSnowballVisibleToViewer(100, 100, false, false, true, visibleRegion)).toBe(true);
    expect(isSnowballVisibleToViewer(400, 100, false, false, true, visibleRegion)).toBe(false);
    // El máster la ve incluso fuera del polígono visible
    expect(isSnowballVisibleToViewer(400, 100, true, false, true, visibleRegion)).toBe(true);
    // En vista previa de jugadores el máster ve lo mismo que la TV
    expect(isSnowballVisibleToViewer(400, 100, true, true, true, visibleRegion)).toBe(false);

    // Prueba integrada en SnowballLayer (TV / jugador remoto)
    const startTime = 300_000;
    const ev = createSnowballEvent(
      [
        { x: 50, y: 100 },
        { x: 450, y: 100 }
      ],
      2,
      true,
      100,
      startTime
    ); // 4 casillas -> 2 s de rodado
    const playerLayer = new SnowballLayer(false);
    playerLayer.trigger(ev);

    // En t = 0.25 s -> x = 100 (dentro de [0..200]) -> visible
    playerLayer.tick(0.016, startTime + 250, false, true, visibleRegion);
    expect(playerLayer.getActiveSnowballVisibility(ev.id)).toBe(true);

    // En t = 1.5 s -> x = 350 (fuera de [0..200], en la niebla) -> oculta
    playerLayer.tick(0.016, startTime + 1500, false, true, visibleRegion);
    expect(playerLayer.getActiveSnowballVisibility(ev.id)).toBe(false);
  });

  it('(f) «Repetir última bola» guarda el último camino en memoria y lo relanza con los ajustes actuales', () => {
    const received: SnowballEvent[] = [];
    const unsub = snowballBus.subscribe((ev) => received.push(ev));

    const path = [
      { x: 70, y: 70 },
      { x: 280, y: 140 },
      { x: 420, y: 70 }
    ];
    useUIStore.getState().setLastSnowballPath(path);
    useUIStore.getState().setSnowballSpeedCellsPerSec(3.5);
    useUIStore.getState().setSnowballNoAcceleration(true);

    const storedPath = useUIStore.getState().lastSnowballPath;
    expect(storedPath).toEqual(path);

    const replayed = launchSnowball(
      storedPath!,
      useUIStore.getState().snowballSpeedCellsPerSec,
      useUIStore.getState().snowballNoAcceleration,
      70
    );

    unsub();
    expect(replayed).not.toBeNull();
    expect(received.length).toBe(1);
    expect(received[0].path).toEqual(path);
    expect(received[0].speedCellsPerSec).toBe(3.5);
    expect(received[0].noAcceleration).toBe(true);
  });

  it('(g) partidas guardadas anteriores sin datos de bola de nieve cargan sin problemas', () => {
    const legacyGame: GameState = {
      id: 'legacy_snowball_compat',
      name: 'Partida anterior',
      version: 1,
      updatedAt: 1700000000000,
      grid: {
        visible: true,
        size: 70,
        offsetX: 0,
        offsetY: 0,
        color: '#ffffff',
        opacity: 0.25,
        snapToGrid: true,
        type: 'square'
      },
      masterCamera: { x: 0, y: 0, zoom: 1 },
      playerCamera: { x: 0, y: 0, zoom: 1 },
      playerViewport: { width: 1920, height: 1080 },
      fog: {
        enabled: false,
        color: '#000000',
        opacity: 0.9,
        revealed: [],
        explored: []
      },
      ambient: {
        preset: 'day',
        darkness: 0,
        tintColor: '#ffffff',
        tintOpacity: 0
      },
      weather: {
        rainIntensity: 0,
        snowIntensity: 0,
        windStrength: 0
      },
      entities: []
    };

    expect(() => useGameStore.getState().setGame(legacyGame)).not.toThrow();
    expect(useGameStore.getState().game.id).toBe('legacy_snowball_compat');
    expect(useGameStore.getState().game.entities).toEqual([]);
  });
});
