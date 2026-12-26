import type { CameraState, PlayerFrameSize, PlayerViewport } from '../../types/game';

export const MIN_PLAYER_FRAME_WORLD_SIZE = 70;

export type PlayerFrameResizeEdge = 'left' | 'right' | 'top' | 'bottom';

export interface PlayerFrameWorldBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  isCustom: boolean;
}

export interface ScreenClipRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EffectivePlayerView {
  camera: CameraState;
  /** Si es no-nulo, todo lo que quede fuera de este rectángulo en pantalla debe pintarse de negro. */
  clipScreenRect: ScreenClipRect | null;
}

/**
 * Normaliza un posible `playerFrame` guardado o recibido por red.
 * Si falta o no es válido, devuelve `undefined` (comportamiento retrocompatible).
 */
export function normalizePlayerFrame(raw: unknown): PlayerFrameSize | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const w = Number(rec.w);
  const h = Number(rec.h);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 10 || h < 10) {
    return undefined;
  }
  return { w, h };
}

/**
 * Calcula el rectángulo en coordenadas del mundo que representa el marco de la TV.
 * - Con `playerFrame`: usa `{ w, h }` centrado en `playerCamera.(x, y)`.
 * - Sin `playerFrame`: usa `viewport / playerCamera.zoom` (retrocompatible).
 */
export function getPlayerFrameWorldBounds(
  playerCamera: CameraState,
  viewport?: PlayerViewport,
  playerFrame?: PlayerFrameSize | null
): PlayerFrameWorldBounds {
  const validFrame = normalizePlayerFrame(playerFrame);
  if (validFrame) {
    return {
      x: playerCamera.x - validFrame.w / 2,
      y: playerCamera.y - validFrame.h / 2,
      width: validFrame.w,
      height: validFrame.h,
      isCustom: true
    };
  }

  const vpW = viewport?.width || 1920;
  const vpH = viewport?.height || 1080;
  const zoom = Math.max(0.05, playerCamera.zoom || 1);
  const width = vpW / zoom;
  const height = vpH / zoom;
  return {
    x: playerCamera.x - width / 2,
    y: playerCamera.y - height / 2,
    width,
    height,
    isCustom: false
  };
}

/**
 * Calcula la cámara efectiva (centro + zoom) y el rectángulo visible en pantalla
 * para la ventana de jugadores (TV, remotos y "Vista jugadores" del máster).
 *
 * - Sin `playerFrame`: devuelve `playerCamera` tal cual y `clipScreenRect: null`.
 * - Con `playerFrame`: calcula el zoom para encajar el rectángulo entero centrado
 *   en `screenWidth × screenHeight` y devuelve `clipScreenRect` para pintar de negro
 *   todo lo que quede fuera.
 */
export function computeEffectivePlayerView(
  playerCamera: CameraState,
  screenWidth: number,
  screenHeight: number,
  playerFrame?: PlayerFrameSize | null
): EffectivePlayerView {
  const safeW = Math.max(1, screenWidth);
  const safeH = Math.max(1, screenHeight);
  const validFrame = normalizePlayerFrame(playerFrame);

  if (!validFrame) {
    return {
      camera: {
        x: playerCamera.x,
        y: playerCamera.y,
        zoom: Math.max(0.05, playerCamera.zoom || 1)
      },
      clipScreenRect: null
    };
  }

  const fitZoom = Math.max(0.05, Math.min(safeW / validFrame.w, safeH / validFrame.h));
  const rectW = validFrame.w * fitZoom;
  const rectH = validFrame.h * fitZoom;
  const rectX = (safeW - rectW) / 2;
  const rectY = (safeH - rectH) / 2;

  return {
    camera: {
      x: playerCamera.x,
      y: playerCamera.y,
      zoom: fitZoom
    },
    clipScreenRect: {
      x: rectX,
      y: rectY,
      width: rectW,
      height: rectH
    }
  };
}

/**
 * Redimensiona el marco de la TV arrastrando uno de sus cuatro lados,
 * manteniendo fijo el lado opuesto y devolviendo el nuevo `{ w, h }` y centro `(x, y)`.
 */
export function computeResizedPlayerFrameFromEdge(params: {
  edge: PlayerFrameResizeEdge;
  startBounds: { x: number; y: number; width: number; height: number };
  pointerWorld: { x: number; y: number };
  viewport?: PlayerViewport;
  minSize?: number;
}): {
  playerFrame: PlayerFrameSize;
  camera: CameraState;
} {
  const { edge, startBounds, pointerWorld, viewport } = params;
  const minSize = Math.max(20, params.minSize ?? MIN_PLAYER_FRAME_WORLD_SIZE);

  let left = startBounds.x;
  let right = startBounds.x + startBounds.width;
  let top = startBounds.y;
  let bottom = startBounds.y + startBounds.height;

  if (edge === 'left') {
    left = Math.min(pointerWorld.x, right - minSize);
  } else if (edge === 'right') {
    right = Math.max(pointerWorld.x, left + minSize);
  } else if (edge === 'top') {
    top = Math.min(pointerWorld.y, bottom - minSize);
  } else if (edge === 'bottom') {
    bottom = Math.max(pointerWorld.y, top + minSize);
  }

  const w = Math.max(minSize, right - left);
  const h = Math.max(minSize, bottom - top);
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;

  const vpW = viewport?.width || 1920;
  const vpH = viewport?.height || 1080;
  const zoom = Math.min(Math.max(Math.min(vpW / w, vpH / h), 0.05), 8.0);

  return {
    playerFrame: { w, h },
    camera: { x: cx, y: cy, zoom }
  };
}
