import { describe, it, expect } from 'vitest';
import {
  computeVisibilityPolygon,
  getCircleSteps,
  getApothemRadius
} from '../src/modules/vision/visibilityPolygon';
import { AmbientLayer } from '../src/pixi/layers/AmbientLayer';
import { GRADIENT_TEXTURE_SIZE } from '../src/pixi/utils/gradientTextures';
import { REALTIME_MASK_SIMPLIFY_TOLERANCE, simplifyMulti, visionToMulti } from '../src/modules/vision/fogMemory';

describe('Bloque 2 — Luz difusa sin bordes poligonales', () => {
  it('1. computeVisibilityPolygon usa >= 64 pasos circulares y NO agranda totalPolygon', () => {
    const center = { x: 500, y: 500 };
    const radius = 350;
    const expectedSteps = getCircleSteps(radius);
    expect(expectedSteps).toBeGreaterThanOrEqual(64);
    expect(expectedSteps).toBeLessThanOrEqual(96);

    const poly = computeVisibilityPolygon(center, radius, []);
    expect(poly.length).toBeGreaterThanOrEqual(expectedSteps);

    for (const pt of poly) {
      const dist = Math.hypot(pt.x - center.x, pt.y - center.y);
      expect(dist).toBeLessThanOrEqual(radius + 0.01);
    }
  });

  it('2. getApothemRadius calcula exactamente R * cos(pi / N)', () => {
    for (const r of [140, 350, 700, 1200]) {
      const n = getCircleSteps(r);
      const expected = r * Math.cos(Math.PI / n);
      expect(getApothemRadius(r)).toBeCloseTo(expected, 6);
      expect(getApothemRadius(r)).toBeLessThan(r);
    }
  });

  it('3. simplifyMulti con tolerancia de máscara en tiempo real preserva la curvatura circular', () => {
    const center = { x: 0, y: 0 };
    const radius = 210;
    const poly = computeVisibilityPolygon(center, radius, []);
    const multi = visionToMulti([poly], REALTIME_MASK_SIMPLIFY_TOLERANCE);

    // Con la tolerancia antigua de 1.5 px se colapsaban muchos vértices del arco;
    // con REALTIME_MASK_SIMPLIFY_TOLERANCE (0.05 px) se mantiene un círculo suave (>= 56 vértices)
    const smooth = simplifyMulti(multi, REALTIME_MASK_SIMPLIFY_TOLERANCE);
    expect(smooth.length).toBe(1);
    const outerRing = smooth[0][0];
    expect(outerRing.length).toBeGreaterThanOrEqual(56);
  });

  it('4. AmbientLayer ajusta el tamaño del degradado al apotema R·cos(pi/N) y preserva la máscara general', () => {
    const layer = new AmbientLayer(true);
    const center = { x: 200, y: 200 };
    const rBright = 140;
    const rTotal = 350;
    const totalPoly = computeVisibilityPolygon(center, rTotal, []);
    const brightPoly = computeVisibilityPolygon(center, rBright, []);

    const light = {
      lightId: 'light_smooth_1',
      center,
      brightRangePx: rBright,
      totalRangePx: rTotal,
      color: '#ff9a3c',
      intensity: 0.9,
      flicker: false,
      visibleToPlayers: true,
      brightPolygon: brightPoly,
      totalPolygon: totalPoly
    };

    layer.update(
      { preset: 'night', color: '#091124', intensity: 85 },
      [light],
      { x: -500, y: -500, width: 1500, height: 1500 },
      0.016,
      []
    );

    const expectedDiameter = getApothemRadius(rTotal) * 2;
    const dimSprite = (layer as any).dimSprites[0];
    const tintSprite = (layer as any).tintDimSprites[0];

    expect(dimSprite).toBeDefined();
    expect(dimSprite.width).toBeCloseTo(expectedDiameter, 3);
    expect(dimSprite.height).toBeCloseTo(expectedDiameter, 3);

    expect(tintSprite).toBeDefined();
    expect(tintSprite.width).toBeCloseTo(expectedDiameter, 3);
    expect(tintSprite.height).toBeCloseTo(expectedDiameter, 3);

    // La máscara general del filtro de oscuridad conserva alta resolución de vértices
    const totalMulti = (layer.dimMaskGfx as any)._multiPolygon;
    expect(totalMulti).toBeDefined();
    expect(totalMulti.length).toBe(1);
    expect(totalMulti[0][0].length).toBeGreaterThanOrEqual(56);
  });

  it('5. La resolución de las texturas de degradado es 512x512', () => {
    expect(GRADIENT_TEXTURE_SIZE).toBe(512);
  });
});
