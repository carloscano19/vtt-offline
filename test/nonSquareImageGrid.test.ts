import { describe, expect, it } from 'vitest';
import type { EditorMapRecord } from '../src/types/mapEditor';
import {
  applyCalibrationToEditorMap,
  computeGridCalibrationFromDimensions,
  detectGridFromImageRgba,
  formatGridDetectionLabel
} from '../src/modules/mapEditor/imageMapEngine';
import { BaseImageRuntimeController } from '../src/modules/mapEditor/baseImageRuntimeController';
import {
  DEFAULT_BASE_IMAGE_GRID_INTENSITY,
  DEFAULT_EDITOR_GRID_PREFERENCES,
  resolveEffectiveEditorGridPreferences
} from '../src/modules/mapEditor/editorGridPreferences';

/**
 * Genera una imagen sintética RGBA con una rejilla dibujada de paso (stepX × stepY)
 * más textura/ruido determinista para probar la detección por ejes.
 */
function buildSyntheticGridRgba(
  width: number,
  height: number,
  stepX: number,
  stepY: number
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const distY = Math.min(y % stepY, stepY - (y % stepY));
    const isLineY = distY < 1.1;
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x++) {
      const distX = Math.min(x % stepX, stepX - (x % stepX));
      const isLineX = distX < 1.1;
      // Textura orgánica suave + ruido determinista
      const tex = Math.sin(x * 0.03) * 14 + Math.cos(y * 0.04) * 12;
      const noise = (((x * 374761393 + y * 668265263) ^ (x * 1274126177)) >>> 24) % 15 - 7;
      let lum = Math.max(40, Math.min(220, Math.round(165 + tex + noise)));
      if (isLineX || isLineY) {
        lum = Math.max(15, lum - 75);
      }
      const i = rowOff + x * 4;
      rgba[i] = lum;
      rgba[i + 1] = lum - 4;
      rgba[i + 2] = lum - 10;
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

function makeBaseImageMapDoc(width: number, height: number): EditorMapRecord {
  return {
    id: 'map-nonsquare-test',
    name: 'Mapa IA',
    cols: 24,
    rows: 14,
    pixelsPerGrid: 100,
    showGrid: true,
    baseImage: {
      dataUrl: 'data:image/png;base64,AAAA',
      fileName: 'ia_map.png',
      mimeType: 'image/png',
      naturalWidth: width,
      naturalHeight: height,
      offsetX: 0,
      offsetY: 0,
      opacity: 1
    },
    terrain: {
      slots: [null, null, null, null, null, null, null, null],
      maskWidth: 128,
      maskHeight: 128,
      blendMaps: {}
    },
    floorPatterns: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
}

describe('Mapas desde imagen con casillas NO cuadradas y cuadrícula discreta', () => {
  it('imagen sintética 2520×1407 con rejilla 40×21 (63×67 px) → 40×21 casillas cuadradas alineadas', () => {
    // Analizamos a escala 0.5 (1260×704) exactamente como hace detectGridFromImageSource para imágenes > 1400 px
    const origW = 2520;
    const origH = 1407;
    const scale = 0.5;
    const scaledW = Math.round(origW * scale);
    const scaledH = Math.round(origH * scale);
    const rgba = buildSyntheticGridRgba(scaledW, scaledH, 63 * scale, 67 * scale);

    const res = detectGridFromImageRgba(rgba, scaledW, scaledH, {
      analysisScale: scale,
      originalWidth: origW,
      originalHeight: origH
    });

    expect(res.cols).toBe(40);
    expect(res.rows).toBe(21);
    expect(res.pxX).toBe(63);
    expect(res.pxY).toBe(67);
    expect(res.needsSquaring).toBe(true);
    // Usa el mayor de los dos (67 px) para no perder resolución
    expect(res.pixelsPerGrid).toBe(67);
    expect(res.scaleX).toBeCloseTo(67 / 63, 4);
    expect(res.scaleY).toBeCloseTo(1, 4);
    expect(res.confidence).toBe('high');

    // Aviso exacto con dimensiones originales y aviso de igualación
    expect(formatGridDetectionLabel(res)).toBe(
      'Detectada: 40×21 casillas (63×67 px, se igualan a cuadradas)'
    );

    // Al aplicar al documento, la imagen escalada coincide exactamente con cols*ppg × rows*ppg
    const doc = applyCalibrationToEditorMap(makeBaseImageMapDoc(origW, origH), res);
    expect(doc.cols).toBe(40);
    expect(doc.rows).toBe(21);
    expect(doc.pixelsPerGrid).toBe(67);
    expect(doc.baseImage!.naturalWidth * (doc.baseImage!.scaleX ?? 1)).toBeCloseTo(
      doc.cols * doc.pixelsPerGrid,
      1
    );
    expect(doc.baseImage!.naturalHeight * (doc.baseImage!.scaleY ?? 1)).toBeCloseTo(
      doc.rows * doc.pixelsPerGrid,
      1
    );
  });

  it('Plan B con 40 y 21 sobre 2520×1407 da exactamente el mismo resultado que la detección automática', () => {
    const planB = computeGridCalibrationFromDimensions({
      cols: 40,
      rows: 21,
      imageWidth: 2520,
      imageHeight: 1407
    });

    expect(planB.cols).toBe(40);
    expect(planB.rows).toBe(21);
    expect(planB.pxX).toBe(63);
    expect(planB.pxY).toBe(67);
    expect(planB.pixelsPerGrid).toBe(67);
    expect(planB.scaleX).toBeCloseTo(67 / 63, 4);
    expect(planB.scaleY).toBeCloseTo(1, 4);
    expect(planB.needsSquaring).toBe(true);
  });

  it('los mapas con casillas ya cuadradas (2576×1449, 32×18 a 80,5 px) no se estiran (scaleX = scaleY = 1)', () => {
    const origW = 2576;
    const origH = 1449;
    const scale = 0.5;
    const scaledW = Math.round(origW * scale);
    const scaledH = Math.round(origH * scale);
    const rgba = buildSyntheticGridRgba(scaledW, scaledH, 80.5 * scale, 80.5 * scale);

    const res = detectGridFromImageRgba(rgba, scaledW, scaledH, {
      analysisScale: scale,
      originalWidth: origW,
      originalHeight: origH
    });

    expect(res.cols).toBe(32);
    expect(res.rows).toBe(18);
    expect(res.pixelsPerGrid).toBeCloseTo(80.5, 2);
    expect(res.needsSquaring).toBe(false);
    expect(res.scaleX).toBe(1);
    expect(res.scaleY).toBe(1);
    expect(formatGridDetectionLabel(res)).toBe('Detectada: 32×18 casillas (80,5 px)');

    const planB = computeGridCalibrationFromDimensions({
      cols: 32,
      rows: 18,
      imageWidth: origW,
      imageHeight: origH
    });
    expect(planB.needsSquaring).toBe(false);
    expect(planB.scaleX).toBe(1);
    expect(planB.scaleY).toBe(1);
    expect(planB.pixelsPerGrid).toBeCloseTo(80.5, 2);
  });

  it('BaseImageRuntimeController aplica scaleX/scaleY al sprite de la capa base', async () => {
    const sprite = {
      position: { set: (_x: number, _y: number) => {} },
      width: 0,
      height: 0,
      alpha: 1,
      visible: false,
      parent: null as null | { removeChild: (c: unknown) => void },
      destroy: () => {}
    };
    const doc = applyCalibrationToEditorMap(
      makeBaseImageMapDoc(2520, 1407),
      computeGridCalibrationFromDimensions({
        cols: 40,
        rows: 21,
        imageWidth: 2520,
        imageHeight: 1407
      })
    );

    const ctrl = new BaseImageRuntimeController({
      getLayer: () => ({ addChild: () => {} }),
      getLatestMap: () => doc,
      decodeImage: async () => ({ texture: { id: 'tex' } }),
      createSprite: () => sprite,
      destroyTexture: () => {}
    });

    await ctrl.sync(doc.id, doc.baseImage);
    expect(sprite.width).toBeCloseTo(40 * 67, 1);
    expect(sprite.height).toBeCloseTo(21 * 67, 1);
    expect(sprite.visible).toBe(true);
  });

  it('cuadrícula del editor más suave por defecto en mapas con imagen base (~12 % vs ~22 %)', () => {
    const normalEff = resolveEffectiveEditorGridPreferences(DEFAULT_EDITOR_GRID_PREFERENCES, false);
    const baseImgEff = resolveEffectiveEditorGridPreferences(DEFAULT_EDITOR_GRID_PREFERENCES, true);
    expect(normalEff.intensity).toBeCloseTo(0.22, 2);
    expect(baseImgEff.intensity).toBeCloseTo(DEFAULT_BASE_IMAGE_GRID_INTENSITY, 2);
    expect(baseImgEff.intensity).toBeCloseTo(0.12, 2);

    // Si el usuario personaliza el deslizador, se respeta también en mapas con imagen base
    const custom = resolveEffectiveEditorGridPreferences(
      { intensity: 0.65, tone: 'dark', hasCustomIntensity: true },
      true
    );
    expect(custom.intensity).toBeCloseTo(0.65, 2);
  });
});
