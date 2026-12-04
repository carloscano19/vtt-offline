import { describe, it, expect } from 'vitest';
import { EffectsLayer } from '../src/pixi/layers/EffectsLayer';
import { Entity } from '../src/types/entity';
import { CameraState, ExploredMultiPolygon } from '../src/types/game';
import fs from 'fs';
import path from 'path';

function makeFireEffect(x: number, y: number, visibleToPlayers = true): Entity {
  return {
    id: `fire_${x}_${y}`,
    type: 'effect',
    name: 'Fuego',
    x,
    y,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    locked: false,
    visibleToPlayers,
    opacity: 1,
    effect: {
      preset: 'fire',
      color: '#ff6600',
      intensity: 1,
      speed: 1,
      radius: 70
    }
  };
}

describe('Visibilidad de efectos en la pantalla de jugadores', () => {
  const camera: CameraState = { x: 0, y: 0, zoom: 1 };
  const visibleSquare: ExploredMultiPolygon = [
    [
      [
        [-200, -200],
        [200, -200],
        [200, 200],
        [-200, 200]
      ]
    ]
  ];

  it('mantiene visible un efecto dentro del área visible de los jugadores tras múltiples frames del ticker', () => {
    const layer = new EffectsLayer(false); // vista jugadores
    const fire = makeFireEffect(50, 50, true);

    // Simular 60 frames (1 segundo de animación) pasando el estado de niebla y la región visible
    for (let i = 0; i < 60; i++) {
      layer.update([fire], camera, 1920, 1080, 0.016, false, true, visibleSquare);
    }

    const node = layer.children[0];
    expect(node).toBeDefined();
    expect(node.visible).toBe(true);
    expect(node.alpha).toBeGreaterThan(0.95);
  });

  it('mantiene visible un efecto cuando la niebla de guerra está desactivada', () => {
    const layer = new EffectsLayer(false);
    const fire = makeFireEffect(500, 500, true);

    for (let i = 0; i < 60; i++) {
      layer.update([fire], camera, 1920, 1080, 0.016, false, false, undefined);
    }

    const node = layer.children[0];
    expect(node).toBeDefined();
    expect(node.visible).toBe(true);
    expect(node.alpha).toBeGreaterThan(0.95);
  });

  it('oculta un efecto en la pantalla de jugadores si está fuera de la región visible con niebla activa', () => {
    const layer = new EffectsLayer(false);
    const fireOutside = makeFireEffect(500, 500, true);

    for (let i = 0; i < 60; i++) {
      layer.update([fireOutside], camera, 1920, 1080, 0.016, false, true, visibleSquare);
    }

    const node = layer.children[0];
    expect(node).toBeDefined();
    expect(node.visible).toBe(false);
    expect(node.alpha).toBeLessThan(0.01);
  });

  it('PixiRenderer pasa estado de niebla y región visible a effectsLayer.update dentro del ticker', () => {
    const rendererSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/pixi/PixiRenderer.ts'),
      'utf-8'
    );
    expect(rendererSrc).toMatch(
      /this\.effectsLayer\?\.update\(\s*this\.lastEntities,\s*this\.lastCamera,\s*this\.app\.screen\.width,\s*this\.app\.screen\.height,\s*deltaSec,\s*this\.lastIsPlayerPreview,\s*this\.lastFogEnabled,\s*this\.fogLayer\?\.getVisibleRegion\(\)\s*\)/
    );
  });
});
