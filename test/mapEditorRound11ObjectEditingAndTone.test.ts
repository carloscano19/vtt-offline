import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { db } from '../src/db/dexie';
import {
  createAndSaveEditorMap,
  getEditorMap,
  saveEditorMap
} from '../src/modules/mapEditor/editorMapStorage';
import {
  applyToneToRgbaBuffer,
  DEFAULT_OBJECT_BRUSH_SETTINGS,
  getSelectionGroupGizmoHandles,
  OBJECT_TONE_PRESETS,
  resetObjectsTone,
  rotateObjectsAroundCenter,
  scaleObjectsFromSnapshot,
  scatterObjectsAlongStroke,
  setObjectsScale,
  setObjectsTone,
  snapAngleToStepRad,
  translateObjects
} from '../src/modules/mapEditor/objectBrushEngine';
import type { EditorObjectInstance } from '../src/types/mapEditor';

function makeObject(id: string, x: number, y: number): EditorObjectInstance {
  return {
    id,
    layer: 'exterior',
    assetRef: {
      folderId: 'folder_fa',
      relativePath: 'textures/objects/tree_oak.png',
      name: 'Roble'
    },
    x,
    y,
    baseWidthPx: 200,
    baseHeightPx: 200,
    scale: 1,
    rotationRad: 0,
    flipX: false,
    flipY: false,
    castShadow: true,
    opacity: 1,
    zIndex: 0
  };
}

describe('Ronda 11 — Edición de objetos (individual y grupo), tono/brillo/saturación, variación al sembrar y exportación', () => {
  beforeEach(async () => {
    await db.editorMaps.clear();
  });

  afterEach(async () => {
    await db.editorMaps.clear();
  });

  it('1. Mover, girar (con pasos de 15°), escalar (proporcional y libre) y teñir un objeto individual', () => {
    const obj = makeObject('obj_1', 300, 400);

    // Mover
    const moved = translateObjects([obj], ['obj_1'], 50, -30);
    expect(moved[0].x).toBe(350);
    expect(moved[0].y).toBe(370);

    // Girar con Shift (pasos de 15°)
    const snappedRad = snapAngleToStepRad((21 * Math.PI) / 180, 15);
    expect(Math.round((snappedRad * 180) / Math.PI)).toBe(15);
    const rotated = rotateObjectsAroundCenter(moved, ['obj_1'], snappedRad);
    expect(rotated[0].rotationRad).toBeCloseTo(Math.PI / 12, 5);

    // Escalar libre (sin Shift -> scaleY independiente) y proporcional (con Shift -> uniforme)
    const stretched = scaleObjectsFromSnapshot(rotated, ['obj_1'], 1.5, 0.8, false);
    expect(stretched[0].scale).toBeCloseTo(1.5, 4);
    expect(stretched[0].scaleY).toBeCloseTo(0.8, 4);

    const proportional = scaleObjectsFromSnapshot(rotated, ['obj_1'], 1.4, 0.7, true);
    expect(proportional[0].scale).toBeCloseTo(1.4, 4);
    expect(proportional[0].scaleY).toBeUndefined();

    // Escala numérica
    const numericScaled = setObjectsScale(stretched, ['obj_1'], 2.25);
    expect(numericScaled[0].scale).toBeCloseTo(2.25, 4);
    expect(numericScaled[0].scaleY).toBeUndefined();

    // Tono con muestra rápida Otoñal y restablecer
    const autumn = OBJECT_TONE_PRESETS.find((p) => p.id === 'autumn')!;
    expect(OBJECT_TONE_PRESETS.map((p) => p.label)).toEqual([
      'Normal',
      'Más oscuro',
      'Otoñal',
      'Seco'
    ]);
    const tinted = setObjectsTone(numericScaled, ['obj_1'], {
      hueDeg: autumn.hueDeg,
      brightnessPct: autumn.brightnessPct,
      saturationPct: autumn.saturationPct
    });
    expect(tinted[0].hueDeg).toBe(autumn.hueDeg);
    expect(tinted[0].brightnessPct).toBe(autumn.brightnessPct);
    expect(tinted[0].saturationPct).toBe(autumn.saturationPct);

    const reset = resetObjectsTone(tinted, ['obj_1']);
    expect(reset[0].hueDeg).toBeUndefined();
    expect(reset[0].brightnessPct).toBeUndefined();
    expect(reset[0].saturationPct).toBeUndefined();
  });

  it('2. Selección múltiple: mover, girar en grupo alrededor del centro, escalar y cambiar tono de todos a la vez', () => {
    const a = makeObject('obj_a', 100, 200);
    const b = makeObject('obj_b', 300, 200);
    const c = makeObject('obj_c', 500, 500); // No seleccionado
    const groupIds = ['obj_a', 'obj_b'];

    const gizmo = getSelectionGroupGizmoHandles([a, b], 40);
    expect(gizmo).not.toBeNull();
    expect(gizmo!.centerX).toBeCloseTo(200, 4);
    expect(gizmo!.centerY).toBeCloseTo(200, 4);

    // Mover en grupo
    const moved = translateObjects([a, b, c], groupIds, 20, 40);
    expect(moved[0]).toMatchObject({ x: 120, y: 240 });
    expect(moved[1]).toMatchObject({ x: 320, y: 240 });
    expect(moved[2]).toMatchObject({ x: 500, y: 500 });

    // Girar +90° alrededor del centro común (200, 200): (100,200)->(200,100) y (300,200)->(200,300)
    const rotated = rotateObjectsAroundCenter([a, b, c], groupIds, Math.PI / 2);
    expect(rotated[0].x).toBeCloseTo(200, 3);
    expect(rotated[0].y).toBeCloseTo(100, 3);
    expect(rotated[0].rotationRad).toBeCloseTo(Math.PI / 2, 4);
    expect(rotated[1].x).toBeCloseTo(200, 3);
    expect(rotated[1].y).toBeCloseTo(300, 3);
    expect(rotated[1].rotationRad).toBeCloseTo(Math.PI / 2, 4);
    expect(rotated[2].rotationRad).toBe(0);

    // Escalar en grupo ×1.5 respecto al centroide (200, 200)
    const scaled = scaleObjectsFromSnapshot([a, b, c], groupIds, 1.5, 1.5, true);
    expect(scaled[0].x).toBeCloseTo(50, 3);
    expect(scaled[1].x).toBeCloseTo(350, 3);
    expect(scaled[0].scale).toBeCloseTo(1.5, 4);
    expect(scaled[1].scale).toBeCloseTo(1.5, 4);
    expect(scaled[2].scale).toBe(1);

    // Cambiar tono de todos a la vez
    const tinted = setObjectsTone([a, b, c], groupIds, {
      hueDeg: -26,
      brightnessPct: -10,
      saturationPct: -40
    });
    expect(tinted[0]).toMatchObject({ hueDeg: -26, brightnessPct: -10, saturationPct: -40 });
    expect(tinted[1]).toMatchObject({ hueDeg: -26, brightnessPct: -10, saturationPct: -40 });
    expect(tinted[2].hueDeg).toBeUndefined();
  });

  it('3. El tono, escala y giro se conservan al guardar en Dexie y se hornean en los píxeles de exportación', async () => {
    const doc = await createAndSaveEditorMap({ name: 'Bosque Otoñal', cols: 10, rows: 10 });
    const tintedTree: EditorObjectInstance = {
      ...makeObject('tree_1', 400, 400),
      scale: 1.35,
      scaleY: 1.1,
      rotationRad: 0.75,
      hueDeg: -38,
      brightnessPct: -18,
      saturationPct: 20
    };
    await saveEditorMap({ ...doc, objects: [tintedTree] });

    const reloaded = await getEditorMap(doc.id);
    expect(reloaded?.objects).toHaveLength(1);
    expect(reloaded?.objects?.[0]).toMatchObject({
      scale: 1.35,
      scaleY: 1.1,
      rotationRad: 0.75,
      hueDeg: -38,
      brightnessPct: -18,
      saturationPct: 20
    });

    // Hornear tono sobre un buffer RGBA verde (R=60, G=160, B=60, A=255) -> cambia a tono otoñal más cálido/oscuro y preserva alfa
    const rgba = new Uint8ClampedArray([60, 160, 60, 255, 0, 0, 0, 0]);
    applyToneToRgbaBuffer(rgba, {
      hueDeg: -38,
      brightnessPct: -18,
      saturationPct: 20
    });
    // Con hue -38° desde verde (120° -> ~82°), el canal rojo sube respecto al azul y el alfa se mantiene intacto
    expect(rgba[0]).toBeGreaterThan(rgba[2]);
    expect(rgba[3]).toBe(255);
    expect(rgba[7]).toBe(0);
  });

  it('4. Variación de tono al sembrar produce tonos distintos entre objetos y es determinista con la misma semilla', () => {
    const stroke = [
      { x: 100, y: 200 },
      { x: 400, y: 200 },
      { x: 700, y: 200 },
      { x: 1000, y: 200 }
    ];
    const settings = {
      ...DEFAULT_OBJECT_BRUSH_SETTINGS,
      selectedAssetRefs: [
        { folderId: 'f1', relativePath: 'textures/objects/tree_1.png', name: 'Pino' }
      ],
      density: 2,
      minSpacingPx: 80,
      brushRadiusCells: 2.5,
      toneVariationPct: 80
    };

    const runA = scatterObjectsAlongStroke(stroke, 'exterior', settings, [], {
      seed: 4242,
      pixelsPerGrid: 256
    });
    const runB = scatterObjectsAlongStroke(stroke, 'exterior', settings, [], {
      seed: 4242,
      pixelsPerGrid: 256
    });

    expect(runA.length).toBeGreaterThanOrEqual(4);
    expect(runB.length).toBe(runA.length);

    // Determinista con la misma semilla
    const tonesA = runA.map((o) => `${o.hueDeg ?? 0}:${o.brightnessPct ?? 0}:${o.saturationPct ?? 0}`);
    const tonesB = runB.map((o) => `${o.hueDeg ?? 0}:${o.brightnessPct ?? 0}:${o.saturationPct ?? 0}`);
    expect(tonesA).toEqual(tonesB);

    // Debe haber variedad real de tonos entre los objetos sembrados
    expect(new Set(tonesA).size).toBeGreaterThan(1);

    // Con toneVariationPct = 0 no se aplica ninguna variación
    const runZero = scatterObjectsAlongStroke(
      stroke,
      'exterior',
      { ...settings, toneVariationPct: 0 },
      [],
      { seed: 4242, pixelsPerGrid: 256 }
    );
    expect(runZero.every((o) => !o.hueDeg && !o.brightnessPct && !o.saturationPct)).toBe(true);
  });
});
