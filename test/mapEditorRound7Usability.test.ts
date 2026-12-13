import { describe, expect, it } from 'vitest';
import {
  computeGridCalibrationFromDimensions,
  detectGridFromImageRgba
} from '../src/modules/mapEditor/imageMapEngine';

/** Generador pseudoaleatorio determinista (LCG) para ruido y texturas reproducibles. */
function makeRng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    return ((s >>> 0) / 4294967296);
  };
}

/**
 * Crea una imagen sintética RGBA con fondo texturizado, ruido y una cuadrícula dibujada
 * cada `stepPx` píxeles (con desplazamiento inicial `offsetX`, `offsetY`).
 */
function buildSyntheticGridImage(params: {
  width: number;
  height: number;
  stepPx: number;
  offsetX?: number;
  offsetY?: number;
  lineWidthPx?: number;
  lineDarkness?: number;
  noiseAmplitude?: number;
  withTextures?: boolean;
}): Uint8ClampedArray {
  const {
    width,
    height,
    stepPx,
    offsetX = 0,
    offsetY = 0,
    lineWidthPx = 1.5,
    lineDarkness = 55,
    noiseAmplitude = 18,
    withTextures = false
  } = params;

  const rgba = new Uint8ClampedArray(width * height * 4);
  const rand = makeRng(42);

  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4;
    // Distancia al borde de casilla horizontal más cercano
    const modY = (((y - offsetY) % stepPx) + stepPx) % stepPx;
    const distY = Math.min(modY, stepPx - modY);
    const isHLine = distY <= lineWidthPx * 0.5;

    for (let x = 0; x < width; x++) {
      const modX = (((x - offsetX) % stepPx) + stepPx) % stepPx;
      const distX = Math.min(modX, stepPx - modX);
      const isVLine = distX <= lineWidthPx * 0.5;

      // Fondo con gradiente suave + texturas simuladas (habitaciones, tablones, manchas)
      let baseR = 148 + Math.sin(x * 0.008) * 18 + Math.cos(y * 0.011) * 14;
      let baseG = 140 + Math.sin(x * 0.006 + y * 0.005) * 16;
      let baseB = 122 + Math.cos(x * 0.009 - y * 0.007) * 12;

      if (withTextures) {
        // Simular zonas oscuras (paredes/muebles) y vetas de madera que no coinciden con la cuadrícula
        const roomPatch =
          x > width * 0.15 && x < width * 0.55 && y > height * 0.2 && y < height * 0.72 ? -24 : 0;
        const woodGrain = Math.sin(y * 0.37 + Math.sin(x * 0.04) * 2.5) * 12;
        const stoneMottle = Math.sin(x * 0.13) * Math.cos(y * 0.17) * 10;
        baseR += roomPatch + woodGrain + stoneMottle;
        baseG += roomPatch + woodGrain * 0.9 + stoneMottle;
        baseB += roomPatch + woodGrain * 0.7 + stoneMottle;
      }

      const noise = (rand() - 0.5) * 2 * noiseAmplitude;
      let r = baseR + noise;
      let g = baseG + noise;
      let b = baseB + noise;

      if (isHLine || isVLine) {
        r -= lineDarkness;
        g -= lineDarkness;
        b -= lineDarkness;
      }

      const idx = rowOff + x * 4;
      rgba[idx] = Math.max(0, Math.min(255, Math.round(r)));
      rgba[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      rgba[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

describe('Editor de Mapas Ronda 7 — Detección automática de cuadrícula y Plan B', () => {
  it('detecta automáticamente una cuadrícula sintética limpia (10×8 a 80 px) con fase y confianza alta', () => {
    const width = 800;
    const height = 640;
    const rgba = buildSyntheticGridImage({
      width,
      height,
      stepPx: 80,
      offsetX: 0,
      offsetY: 0,
      lineWidthPx: 2,
      lineDarkness: 70,
      noiseAmplitude: 8
    });

    const res = detectGridFromImageRgba(rgba, width, height);
    expect(res.cols).toBe(10);
    expect(res.rows).toBe(8);
    expect(res.pixelsPerGrid).toBeCloseTo(80, 1);
    expect(Math.abs(res.offsetX)).toBeLessThanOrEqual(1);
    expect(Math.abs(res.offsetY)).toBeLessThanOrEqual(1);
    expect(res.confidence).toBe('high');
  });

  it('detecta con precisión una rejilla 32×18 sobre 2576×1449 con ruido y texturas -> 32×18, 80,5 px', () => {
    const width = 2576;
    const height = 1449;
    const rgba = buildSyntheticGridImage({
      width,
      height,
      stepPx: 80.5,
      offsetX: 0,
      offsetY: 0,
      lineWidthPx: 1.6,
      lineDarkness: 38,
      noiseAmplitude: 24,
      withTextures: true
    });

    const res = detectGridFromImageRgba(rgba, width, height);
    expect(res.cols).toBe(32);
    expect(res.rows).toBe(18);
    expect(res.pixelsPerGrid).toBe(80.5);
    expect(res.snappedToInteger).toBe(true);
    expect(Math.abs(res.offsetX)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(res.offsetY)).toBeLessThanOrEqual(1.5);
    expect(['high', 'medium']).toContain(res.confidence);
  });

  it('devuelve confianza baja en una imagen sin cuadrícula (ruido puro), habilitando el Plan B', () => {
    const width = 640;
    const height = 480;
    const rgba = new Uint8ClampedArray(width * height * 4);
    const rand = makeRng(99);
    for (let i = 0; i < width * height; i++) {
      const v = Math.floor(80 + rand() * 100);
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    }

    const res = detectGridFromImageRgba(rgba, width, height);
    expect(res.confidence).toBe('low');
  });

  it('Plan B sin arrastrar: calcula px = ancho / cols exacto y sin desplazamiento', () => {
    const res = computeGridCalibrationFromDimensions({
      cols: 32,
      rows: 18,
      imageWidth: 2576,
      imageHeight: 1449,
      currentOffsetX: 12,
      currentOffsetY: -8
    });

    expect(res.cols).toBe(32);
    expect(res.rows).toBe(18);
    expect(res.pixelsPerGrid).toBe(80.5);
    expect(res.offsetX).toBe(0);
    expect(res.offsetY).toBe(0);
    expect(res.deltaOffsetX).toBe(-12);
    expect(res.deltaOffsetY).toBe(8);
  });
});
