/**
 * canvasPointerProjection.ts — Proyección exacta de coordenadas de puntero/rueda (clientX, clientY)
 * a coordenadas locales del renderer PixiJS y a coordenadas del mundo del mapa.
 *
 * Usa siempre el `DOMRect` actual del `<canvas>` (o su contenedor) en cada evento y corrige cualquier
 * desfase entre el tamaño CSS y el tamaño lógico del renderer (por ejemplo, justo al abrir/cerrar
 * paneles laterales como la Biblioteca avanzada o al redimensionar la ventana).
 *
 * 100 % puro y local (sin DOM, PixiJS ni Supabase).
 */

import type { EditorPoint2D } from '../../types/mapEditor';

export interface CanvasRectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CanvasCameraLike {
  x: number;
  y: number;
  zoom: number;
}

export interface RendererLogicalSize {
  width: number;
  height: number;
}

/**
 * Convierte `(clientX, clientY)` del evento del navegador a coordenadas locales
 * en el espacio lógico del renderer PixiJS (`app.screen.width × app.screen.height`).
 */
export function clientToCanvasLocal(
  clientX: number,
  clientY: number,
  canvasRect: CanvasRectLike,
  rendererLogicalSize?: RendererLogicalSize | null
): EditorPoint2D {
  const rawX = clientX - canvasRect.left;
  const rawY = clientY - canvasRect.top;

  if (
    rendererLogicalSize &&
    rendererLogicalSize.width > 0 &&
    rendererLogicalSize.height > 0 &&
    canvasRect.width > 0 &&
    canvasRect.height > 0
  ) {
    const scaleX = rendererLogicalSize.width / canvasRect.width;
    const scaleY = rendererLogicalSize.height / canvasRect.height;
    return {
      x: rawX * scaleX,
      y: rawY * scaleY
    };
  }

  return { x: rawX, y: rawY };
}

/**
 * Convierte `(clientX, clientY)` del evento del navegador a coordenadas de mundo del mapa,
 * garantizando alineación exacta aunque el lienzo haya cambiado de posición o tamaño
 * (al abrir/cerrar paneles o redimensionar la ventana).
 */
export function clientToWorldPoint(
  clientX: number,
  clientY: number,
  canvasRect: CanvasRectLike,
  camera: CanvasCameraLike,
  rendererLogicalSize?: RendererLogicalSize | null
): EditorPoint2D {
  const local = clientToCanvasLocal(clientX, clientY, canvasRect, rendererLogicalSize);
  const safeZoom = Math.max(1e-4, Number.isFinite(camera.zoom) ? camera.zoom : 1);
  return {
    x: (local.x - camera.x) / safeZoom,
    y: (local.y - camera.y) / safeZoom
  };
}
