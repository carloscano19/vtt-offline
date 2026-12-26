import { describe, expect, it } from 'vitest';
import {
  computeEffectivePlayerView,
  computeResizedPlayerFrameFromEdge,
  getPlayerFrameWorldBounds,
  normalizePlayerFrame
} from '../src/modules/camera/playerFrameUtils';
import { normalizeGameState } from '../src/modules/persistence/normalizer';
import { useGameStore } from '../src/stores/useGameStore';

describe('CAMBIO 2 — Marco rectangular de la TV (playerFrame)', () => {
  it('sin playerFrame mantiene exactamente el comportamiento retrocompatible (proporción de pantalla, sin recorte)', () => {
    const cam = { x: 500, y: 300, zoom: 0.5 };
    const vp = { width: 1920, height: 1080 };

    const bounds = getPlayerFrameWorldBounds(cam, vp, undefined);
    expect(bounds).toEqual({
      x: 500 - 1920 / 0.5 / 2,
      y: 300 - 1080 / 0.5 / 2,
      width: 3840,
      height: 2160,
      isCustom: false
    });

    const view = computeEffectivePlayerView(cam, 1920, 1080, undefined);
    expect(view.camera).toEqual({ x: 500, y: 300, zoom: 0.5 });
    expect(view.clipScreenRect).toBeNull();
  });

  it('con un pasillo alargado horizontal encaja el rectángulo centrado en la pantalla con barras negras arriba/abajo', () => {
    const cam = { x: 800, y: 400, zoom: 1 };
    // Pasillo 2000×400 en pantalla 1920×1080 -> limita el ancho: zoom = 1920/2000 = 0.96
    const view = computeEffectivePlayerView(cam, 1920, 1080, { w: 2000, h: 400 });

    expect(view.camera.x).toBe(800);
    expect(view.camera.y).toBe(400);
    expect(view.camera.zoom).toBeCloseTo(1920 / 2000, 6);
    expect(view.clipScreenRect).not.toBeNull();
    expect(view.clipScreenRect!.width).toBeCloseTo(1920, 4);
    expect(view.clipScreenRect!.height).toBeCloseTo(400 * (1920 / 2000), 4);
    expect(view.clipScreenRect!.x).toBeCloseTo(0, 4);
    expect(view.clipScreenRect!.y).toBeCloseTo((1080 - 384) / 2, 4);
  });

  it('con un pasillo vertical alto encaja el rectángulo centrado con barras negras a izquierda y derecha', () => {
    const cam = { x: 200, y: 900, zoom: 1 };
    // Pasillo vertical 300×1200 en pantalla 1920×1080 -> limita el alto: zoom = 1080/1200 = 0.9
    const view = computeEffectivePlayerView(cam, 1920, 1080, { w: 300, h: 1200 });

    expect(view.camera.x).toBe(200);
    expect(view.camera.y).toBe(900);
    expect(view.camera.zoom).toBeCloseTo(0.9, 6);
    expect(view.clipScreenRect!.width).toBeCloseTo(270, 4);
    expect(view.clipScreenRect!.height).toBeCloseTo(1080, 4);
    expect(view.clipScreenRect!.x).toBeCloseTo((1920 - 270) / 2, 4);
    expect(view.clipScreenRect!.y).toBeCloseTo(0, 4);
  });

  it('estirar un lado del marco mantiene fijo el lado opuesto y recalcula centro y tamaño', () => {
    const startBounds = { x: 100, y: 200, width: 1000, height: 600 };

    // Estirar borde derecho hasta x = 1500 -> left=100 fijo, width=1400, cx=800
    const rightResized = computeResizedPlayerFrameFromEdge({
      edge: 'right',
      startBounds,
      pointerWorld: { x: 1500, y: 500 },
      viewport: { width: 1920, height: 1080 }
    });
    expect(rightResized.playerFrame).toEqual({ w: 1400, h: 600 });
    expect(rightResized.camera.x).toBe(800);
    expect(rightResized.camera.y).toBe(500);

    // Encoger borde superior hasta y = 500 -> bottom=800 fijo, height=300, cy=650
    const topResized = computeResizedPlayerFrameFromEdge({
      edge: 'top',
      startBounds,
      pointerWorld: { x: 600, y: 500 },
      viewport: { width: 1920, height: 1080 }
    });
    expect(topResized.playerFrame).toEqual({ w: 1000, h: 300 });
    expect(topResized.camera.x).toBe(600);
    expect(topResized.camera.y).toBe(650);
  });

  it('normalizer y store aceptan playerFrame válido, descartan inválidos y resetPlayerFrame vuelve a undefined', () => {
    expect(normalizePlayerFrame({ w: 1400, h: 350 })).toEqual({ w: 1400, h: 350 });
    expect(normalizePlayerFrame({ w: -10, h: 350 })).toBeUndefined();
    expect(normalizePlayerFrame(null)).toBeUndefined();

    const baseGame = useGameStore.getState().game;
    const normalizedWithFrame = normalizeGameState({
      ...baseGame,
      playerFrame: { w: 1600, h: 420 }
    });
    expect(normalizedWithFrame.playerFrame).toEqual({ w: 1600, h: 420 });

    const normalizedLegacy = normalizeGameState({
      ...baseGame,
      playerFrame: undefined
    });
    expect(normalizedLegacy.playerFrame).toBeUndefined();

    // Store setPlayerFrame y resetPlayerFrame
    useGameStore.getState().setPlayerFrame({ w: 1200, h: 320 }, { x: 400, y: 250 });
    expect(useGameStore.getState().game.playerFrame).toEqual({ w: 1200, h: 320 });
    expect(useGameStore.getState().game.playerCamera.x).toBe(400);

    useGameStore.getState().resetPlayerFrame();
    expect(useGameStore.getState().game.playerFrame).toBeUndefined();
  });
});
