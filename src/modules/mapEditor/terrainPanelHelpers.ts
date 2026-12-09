/**
 * terrainPanelHelpers.ts — Lógica pura para el panel de Terreno estilo Dungeondraft:
 * - Atajos `[` y `]` para reducir/aumentar el tamaño del pincel.
 * - Modo de pintado/borrado según herramienta, clic derecho y tecla Alt.
 * - Guía paso a paso según el estado real de las ranuras de terreno.
 * - Comportamiento al pulsar una ranura (vacía abre selector inline; llena selecciona).
 */

import type { EditorTerrainSlot } from '../../types/mapEditor';
import type { MapEditorToolId } from '../../ui/mapEditor/MapEditorCanvas';

export const TERRAIN_BRUSH_MIN_CELLS = 0.5;
export const TERRAIN_BRUSH_MAX_CELLS = 10;
export const TERRAIN_BRUSH_STEP_CELLS = 0.5;

export const TERRAIN_GUIDE_STEPS_TEXT =
  '1. Elige un suelo base → 2. Elige otra textura en la ranura 2 → 3. Pinta arrastrando sobre el mapa';

/**
 * Calcula el nuevo tamaño del pincel al pulsar `[` (reducir) o `]` (aumentar).
 * Devuelve `null` si la tecla no corresponde a tamaño de pincel.
 */
export function stepTerrainBrushSize(currentSizeCells: number, key: string): number | null {
  if (key !== '[' && key !== ']') return null;
  const delta = key === ']' ? TERRAIN_BRUSH_STEP_CELLS : -TERRAIN_BRUSH_STEP_CELLS;
  const raw = (Number.isFinite(currentSizeCells) ? currentSizeCells : 2.5) + delta;
  const rounded = Math.round(raw * 2) / 2;
  return Math.max(TERRAIN_BRUSH_MIN_CELLS, Math.min(TERRAIN_BRUSH_MAX_CELLS, rounded));
}

/**
 * Resuelve si un evento de puntero en la herramienta de Terreno debe pintar (`'paint'`)
 * o borrar volviendo al suelo base (`'erase'`).
 * - Clic derecho (`button === 2`) -> borra siempre.
 * - Alt + clic izquierdo (`altKey === true`) -> borra.
 * - Herramienta Goma (`terrain_erase`) -> borra.
 * - Ranura 1 (`activeSlotIndex === 0`) -> pinta/vuelve al suelo base (`'erase'` en máscaras superiores).
 * - Ranura 2..8 con clic izquierdo normal -> `'paint'`.
 */
export function resolveTerrainPointerBrushMode(
  tool: MapEditorToolId,
  button: number,
  altKey: boolean,
  activeSlotIndex: number
): 'paint' | 'erase' | null {
  if (tool !== 'terrain_brush' && tool !== 'terrain_erase') {
    return null;
  }
  if (button === 2) {
    return 'erase';
  }
  if (button !== 0) {
    return null;
  }
  if (tool === 'terrain_erase' || altKey || activeSlotIndex === 0) {
    return 'erase';
  }
  return 'paint';
}

export interface TerrainWorkflowGuideState {
  currentStep: 1 | 2 | 3;
  stepsText: string;
  actionHint: string;
}

/**
 * Determina en qué paso del flujo de terreno está el usuario para resaltar la ayuda visible.
 */
export function getTerrainWorkflowGuide(
  slots: readonly EditorTerrainSlot[],
  activeSlotIndex: number
): TerrainWorkflowGuideState {
  const hasBase = Boolean(slots[0]?.assetRef);
  const hasSecondary = slots.some((s) => s.index >= 1 && Boolean(s.assetRef));

  if (!hasBase) {
    return {
      currentStep: 1,
      stepsText: TERRAIN_GUIDE_STEPS_TEXT,
      actionHint: 'Pulsa «Suelo base» para elegir la textura que cubrirá todo el mapa.'
    };
  }

  if (!hasSecondary) {
    return {
      currentStep: 2,
      stepsText: TERRAIN_GUIDE_STEPS_TEXT,
      actionHint: 'Ahora pulsa la Ranura 2 (vacía) y elige tierra, camino o agua para pintar encima.'
    };
  }

  if (activeSlotIndex === 0) {
    return {
      currentStep: 3,
      stepsText: TERRAIN_GUIDE_STEPS_TEXT,
      actionHint: 'Estás en Suelo base: pulsa «Rellenar todo» o elige la Ranura 2+ para pintar encima.'
    };
  }

  return {
    currentStep: 3,
    stepsText: TERRAIN_GUIDE_STEPS_TEXT,
    actionHint: 'Arrastra sobre el mapa para pintar · Clic derecho o Alt borra · [ y ] cambian tamaño.'
  };
}

export interface TerrainSlotClickOutcome {
  nextActiveSlotIndex: number;
  openPickerForSlot: number | null;
  activateBrushTool: boolean;
}

/**
 * Al pulsar una ranura de terreno:
 * - Si está vacía -> la activa y abre la rejilla inline de texturas de Terreno para esa ranura.
 * - Si ya tiene textura -> la activa, cierra cualquier rejilla abierta y deja el Pincel listo (para ranuras >= 2).
 */
export function resolveTerrainSlotCardClick(
  slots: readonly EditorTerrainSlot[],
  slotIndex: number,
  currentlyOpenPickerSlot: number | null
): TerrainSlotClickOutcome {
  const slot = slots[slotIndex];
  const isEmpty = !slot?.assetRef;

  if (isEmpty) {
    const toggleOff = currentlyOpenPickerSlot === slotIndex;
    return {
      nextActiveSlotIndex: slotIndex,
      openPickerForSlot: toggleOff ? null : slotIndex,
      activateBrushTool: false
    };
  }

  return {
    nextActiveSlotIndex: slotIndex,
    openPickerForSlot: null,
    activateBrushTool: slotIndex >= 1
  };
}
