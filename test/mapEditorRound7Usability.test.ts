import { describe, expect, it } from 'vitest';
import {
  computeGridCalibrationFromDimensions,
  detectGridFromImageRgba
} from '../src/modules/mapEditor/imageMapEngine';
import {
  getLevelDefinition,
  resolveBrushEraserToggle
} from '../src/modules/mapEditor/editorLevels';
import { eraseObjectsInRadius } from '../src/modules/mapEditor/objectBrushEngine';
import {
  applyLiquidBrushStamp,
  createEmptyLiquidData,
  renderLiquidToRgba
} from '../src/modules/mapEditor/liquidEngine';
import type { EditorObjectInstance } from '../src/types/mapEditor';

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

describe('Editor de Mapas Ronda 7 — Pincel / Goma y tecla E en todos los pinceles', () => {
  it('tecla E alterna Pincel <-> Goma en terreno, suelos, líquidos, objetos (Sembrar) y cuevas', () => {
    expect(resolveBrushEraserToggle('terrain_brush', {})).toEqual({
      kind: 'switch_tool',
      nextTool: 'terrain_erase'
    });
    expect(resolveBrushEraserToggle('terrain_erase', {})).toEqual({
      kind: 'switch_tool',
      nextTool: 'terrain_brush'
    });
    expect(resolveBrushEraserToggle('floor_brush', { floorMode: 'paint' })).toEqual({
      kind: 'set_floor_mode',
      nextMode: 'erase'
    });
    expect(resolveBrushEraserToggle('floor_brush', { floorMode: 'erase' })).toEqual({
      kind: 'set_floor_mode',
      nextMode: 'paint'
    });
    expect(resolveBrushEraserToggle('liquid_brush', { liquidMode: 'paint' })).toEqual({
      kind: 'set_liquid_mode',
      nextMode: 'erase'
    });
    expect(resolveBrushEraserToggle('liquid_brush', { liquidMode: 'erase' })).toEqual({
      kind: 'set_liquid_mode',
      nextMode: 'paint'
    });
    expect(resolveBrushEraserToggle('object_brush', { objectMode: 'paint' })).toEqual({
      kind: 'set_object_mode',
      nextMode: 'erase'
    });
    expect(resolveBrushEraserToggle('object_brush', { objectMode: 'erase' })).toEqual({
      kind: 'set_object_mode',
      nextMode: 'paint'
    });
    expect(resolveBrushEraserToggle('object_select', {})).toBeNull();
  });

  it('goma de objetos en modo Sembrar borra solo los objetos del nivel activo dentro del radio', () => {
    const objs: EditorObjectInstance[] = [
      {
        id: 'tree-1',
        layer: 'exterior',
        assetRef: { folderId: 'f1', relativePath: 'tree.png' },
        x: 100,
        y: 100,
        baseWidthPx: 128,
        baseHeightPx: 128,
        scale: 1,
        rotationRad: 0,
        flipX: false,
        flipY: false,
        castShadow: true,
        opacity: 1,
        zIndex: 0
      },
      {
        id: 'tree-far',
        layer: 'exterior',
        assetRef: { folderId: 'f1', relativePath: 'tree.png' },
        x: 600,
        y: 600,
        baseWidthPx: 128,
        baseHeightPx: 128,
        scale: 1,
        rotationRad: 0,
        flipX: false,
        flipY: false,
        castShadow: true,
        opacity: 1,
        zIndex: 1
      },
      {
        id: 'table-interior',
        layer: 'interior',
        assetRef: { folderId: 'f1', relativePath: 'table.png' },
        x: 110,
        y: 105,
        baseWidthPx: 128,
        baseHeightPx: 128,
        scale: 1,
        rotationRad: 0,
        flipX: false,
        flipY: false,
        castShadow: true,
        opacity: 1,
        zIndex: 2
      }
    ];

    const res = eraseObjectsInRadius(objs, 105, 105, 80, 'exterior');
    expect(res.removedCount).toBe(1);
    expect(res.objects.map((o) => o.id)).toEqual(['tree-far', 'table-interior']);
  });
});

describe('Editor de Mapas Ronda 7 — Líquidos con relleno de Textura', () => {
  it('usa la textura elegida como relleno manteniendo borde nítido, orilla oscura y franja clara', () => {
    const liq = createEmptyLiquidData(6, 6);
    liq.fillModes = { water: 'texture' };
    liq.textureRefs = {
      water: { folderId: 'pack1', relativePath: 'textures/terrain/water_tiles.png' }
    };
    const cx = Math.floor(liq.maskWidth / 2);
    const cy = Math.floor(liq.maskHeight / 2);
    const radius = 48;
    applyLiquidBrushStamp(liq, {
      cx,
      cy,
      radiusMaskPx: radius,
      liquidType: 'water',
      hardness: 1,
      opacity: 1,
      mode: 'paint'
    });

    // Textura sintética morada/magenta bien distinguible del azul plano (#3a8fc4)
    const texW = 16;
    const texH = 16;
    const texRgba = new Uint8ClampedArray(texW * texH * 4);
    for (let i = 0; i < texW * texH; i++) {
      texRgba[i * 4] = 180;
      texRgba[i * 4 + 1] = 40;
      texRgba[i * 4 + 2] = 160;
      texRgba[i * 4 + 3] = 255;
    }

    const rgba = renderLiquidToRgba(liq, undefined, 0, {
      maskPxPerCell: liq.maskWidth / 6,
      textures: {
        water: { rgba: texRgba, width: texW, height: texH }
      }
    });

    const getPx = (x: number, y: number) => {
      const o = (y * liq.maskWidth + x) * 4;
      return { r: rgba[o], g: rgba[o + 1], b: rgba[o + 2], a: rgba[o + 3] };
    };

    // 1. Fuera del círculo -> transparente (borde nítido)
    expect(getPx(2, 2).a).toBe(0);

    // 2. Centro profundo -> muestra el color de la textura (R ~180, G ~40, B ~160), no el azul plano (58, 143, 196)
    const center = getPx(cx, cy);
    expect(center.a).toBeGreaterThan(200);
    expect(center.r).toBeGreaterThan(150);
    expect(center.g).toBeLessThan(95);
    expect(center.b).toBeGreaterThan(140);

    // 3. Orilla oscura justo en el borde exterior del disco
    const edgePx = getPx(cx + radius - 1, cy);
    expect(edgePx.a).toBeGreaterThan(100);
    expect(edgePx.r).toBeLessThan(110);

    // 4. Franja interior más clara (~5 px hacia dentro desde el borde) más luminosa que la orilla y que el relleno base
    const shallowPx = getPx(cx + radius - 5, cy);
    const centerLum = center.r + center.g + center.b;
    const shallowLum = shallowPx.r + shallowPx.g + shallowPx.b;
    const edgeLum = edgePx.r + edgePx.g + edgePx.b;
    expect(shallowLum).toBeGreaterThan(edgeLum + 80);
    expect(shallowLum).toBeGreaterThan(centerLum + 20);
  });
});

describe('Editor de Mapas Ronda 7 — Nivel 6 renombrado', () => {
  it('el nivel 6 en la barra izquierda se llama "Caminos y agua"', () => {
    const lvl6 = getLevelDefinition(6);
    expect(lvl6.shortName).toBe('Caminos y agua');
    expect(lvl6.title).toBe('6. Caminos y agua');
  });
});
