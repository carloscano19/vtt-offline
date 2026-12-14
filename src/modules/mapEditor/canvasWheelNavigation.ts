/**
 * canvasWheelNavigation.ts — Lógica pura de gestos de trackpad y ratón para el lienzo del Editor de Mapas:
 * - Pellizco en trackpad (`ctrlKey === true`): zoom proporcional suave hacia el cursor (`Math.exp(-dy * k)`).
 * - Dos dedos en trackpad (sin `ctrlKey`, deltas pequeños/continuos o con deltaX): desplaza el mapa en X e Y
 *   (o zoom proporcional si el usuario elige el modo 'zoom').
 * - Rueda de ratón clásica (`deltaMode` en líneas/páginas o saltos enteros grandes sin deltaX): zoom por pasos
 *   suaves y acotados hacia el cursor.
 *
 * 100 % puro, sin DOM ni dependencias de red.
 */

export type EditorWheelMode = 'pan' | 'zoom';

export interface EditorCameraState {
  x: number;
  y: number;
  zoom: number;
}

export interface WheelGestureInput {
  deltaX: number;
  deltaY: number;
  deltaMode: number; // 0 = pixel, 1 = line, 2 = page
  ctrlKey: boolean;
  metaKey?: boolean;
}

export type WheelGestureKind = 'pinch_zoom' | 'mouse_wheel_zoom' | 'trackpad_pan' | 'trackpad_zoom';

export interface WheelGestureResult {
  kind: WheelGestureKind;
  camera: EditorCameraState;
  zoomFactor: number;
}

export const EDITOR_MIN_ZOOM = 0.05;
export const EDITOR_MAX_ZOOM = 2.5;

/** Sensibilidad suave para pellizco en trackpad (`ctrlKey = true`). */
export const PINCH_ZOOM_K = 0.008;
/** Sensibilidad suave para zoom continuo con dos dedos cuando el usuario elige modo 'zoom'. */
export const TRACKPAD_ZOOM_K = 0.0025;
/** Sensibilidad por paso para rueda de ratón clásica (deltaY = ±100..120 -> ~1.13x..1.16x). */
export const MOUSE_WHEEL_ZOOM_K = 0.00125;

/** Límite máximo de deltaY efectivo por evento para impedir saltos bruscos de zoom. */
export const MAX_PINCH_DELTA_PER_EVENT = 45;
export const MAX_TRACKPAD_ZOOM_DELTA_PER_EVENT = 60;
export const MAX_MOUSE_WHEEL_DELTA_PER_EVENT = 120;

export function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Normaliza deltaX/deltaY a píxeles equivalentes teniendo en cuenta `deltaMode` (0=px, 1=líneas, 2=páginas).
 */
export function normalizeWheelDeltas(input: Pick<WheelGestureInput, 'deltaX' | 'deltaY' | 'deltaMode'>): {
  dx: number;
  dy: number;
} {
  const mode = input.deltaMode || 0;
  const mult = mode === 1 ? 32 : mode === 2 ? 120 : 1;
  return {
    dx: (Number.isFinite(input.deltaX) ? input.deltaX : 0) * mult,
    dy: (Number.isFinite(input.deltaY) ? input.deltaY : 0) * mult
  };
}

/**
 * Detecta si un evento `wheel` proviene de una rueda de ratón clásica por pasos
 * (frente a un gesto continuo de dos dedos en trackpad).
 */
export function isClassicMouseWheelEvent(input: WheelGestureInput): boolean {
  if (input.ctrlKey) return false;

  // Rueda configurada en líneas (Firefox / muchos ratones Windows/Linux) o páginas
  if (input.deltaMode === 1 || input.deltaMode === 2) {
    return true;
  }

  // En modo píxeles: un ratón clásico no emite deltaX y envía saltos grandes y exactos (100, 120, 125, etc.)
  const absX = Math.abs(input.deltaX || 0);
  const absY = Math.abs(input.deltaY || 0);
  if (absX !== 0 || absY === 0) return false;
  if (!Number.isInteger(input.deltaY)) return false;

  // Saltos clásicos de rueda de ratón (Chrome/Edge/macOS USB mouse): múltiplos de 100 o 120, o >= 80 exacto
  if (absY >= 100 && (absY % 100 === 0 || absY % 120 === 0 || absY % 50 === 0)) {
    return true;
  }
  if (absY === 53 || absY === 106 || absY === 125) {
    return true;
  }

  return false;
}

/**
 * Aplica un evento `wheel` a la cámara del editor devolviendo la nueva cámara y el tipo de gesto detectado.
 * El zoom siempre es proporcional (`Math.exp(-clampedDy * k)`) y acotado por evento, centrado en `(cursorX, cursorY)`.
 */
export function applyWheelGestureToCamera(
  camera: EditorCameraState,
  input: WheelGestureInput,
  cursorX: number,
  cursorY: number,
  wheelMode: EditorWheelMode = 'pan'
): WheelGestureResult {
  const { dx, dy } = normalizeWheelDeltas(input);

  // 1. Pellizco en trackpad (ctrlKey === true) -> SIEMPRE zoom suave proporcional hacia el cursor
  if (input.ctrlKey) {
    const clampedDy = clampNumber(dy, -MAX_PINCH_DELTA_PER_EVENT, MAX_PINCH_DELTA_PER_EVENT);
    const factor = Math.exp(-clampedDy * PINCH_ZOOM_K);
    return {
      kind: 'pinch_zoom',
      camera: applyZoomAtCursor(camera, factor, cursorX, cursorY),
      zoomFactor: factor
    };
  }

  // 2. Rueda de ratón clásica -> zoom por pasos suaves y acotados hacia el cursor
  if (isClassicMouseWheelEvent(input)) {
    const clampedDy = clampNumber(dy, -MAX_MOUSE_WHEEL_DELTA_PER_EVENT, MAX_MOUSE_WHEEL_DELTA_PER_EVENT);
    const factor = Math.exp(-clampedDy * MOUSE_WHEEL_ZOOM_K);
    return {
      kind: 'mouse_wheel_zoom',
      camera: applyZoomAtCursor(camera, factor, cursorX, cursorY),
      zoomFactor: factor
    };
  }

  // 3. Dos dedos en trackpad (continuo): desplazar por defecto o zoom proporcional si el usuario eligió 'zoom'
  if (wheelMode === 'zoom') {
    const clampedDy = clampNumber(dy, -MAX_TRACKPAD_ZOOM_DELTA_PER_EVENT, MAX_TRACKPAD_ZOOM_DELTA_PER_EVENT);
    const factor = Math.exp(-clampedDy * TRACKPAD_ZOOM_K);
    return {
      kind: 'trackpad_zoom',
      camera: applyZoomAtCursor(camera, factor, cursorX, cursorY),
      zoomFactor: factor
    };
  }

  return {
    kind: 'trackpad_pan',
    camera: {
      x: camera.x - dx,
      y: camera.y - dy,
      zoom: camera.zoom
    },
    zoomFactor: 1
  };
}

export function applyZoomAtCursor(
  camera: EditorCameraState,
  factor: number,
  cursorX: number,
  cursorY: number
): EditorCameraState {
  const safeZoom = Math.max(EDITOR_MIN_ZOOM, camera.zoom || 1);
  const newZoom = clampNumber(safeZoom * factor, EDITOR_MIN_ZOOM, EDITOR_MAX_ZOOM);
  const worldX = (cursorX - camera.x) / safeZoom;
  const worldY = (cursorY - camera.y) / safeZoom;
  return {
    zoom: newZoom,
    x: cursorX - worldX * newZoom,
    y: cursorY - worldY * newZoom
  };
}

export const EDITOR_WHEEL_MODE_STORAGE_KEY = 'vtt_map_editor_wheel_mode';

export function loadSavedWheelMode(): EditorWheelMode {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(EDITOR_WHEEL_MODE_STORAGE_KEY) : null;
    return raw === 'zoom' ? 'zoom' : 'pan';
  } catch {
    return 'pan';
  }
}

export function saveWheelMode(mode: EditorWheelMode): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(EDITOR_WHEEL_MODE_STORAGE_KEY, mode);
    }
  } catch {
    // ignore storage quota / private mode errors
  }
}
