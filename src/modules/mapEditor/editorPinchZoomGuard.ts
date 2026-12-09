/**
 * editorPinchZoomGuard.ts — Bloquea el zoom nativo de página (visual viewport pinch-zoom)
 * en Chrome/Edge (`wheel` con `ctrlKey === true`) y Safari (`gesturestart/change/end`)
 * mientras el Editor de Mapas está abierto.
 *
 * - Registra listeners en fase `capture` con `{ passive: false, capture: true }` sobre `window`.
 * - Si el gesto ocurre sobre el lienzo del editor, redirige el evento al zoom propio del mapa.
 * - Si ocurre sobre paneles o barra superior, solo hace `preventDefault()` e ignora el gesto.
 * - Limpia todos los listeners al cerrar el editor.
 */

export interface PinchZoomGuardOptions {
  targetWindow?: EventTarget;
  getCanvasElement: () => HTMLElement | null;
  onCanvasPinchWheel?: (event: WheelEvent) => void;
}

export const PAGE_ZOOMED_NOTICE_TEXT =
  'La página está ampliada: pellizca hacia dentro o recarga para volver al tamaño normal';

export function isPageVisualViewportZoomed(
  win: { visualViewport?: { scale?: number } | null } | undefined =
    typeof window !== 'undefined' ? window : undefined
): boolean {
  const scale = win?.visualViewport?.scale;
  return typeof scale === 'number' && Number.isFinite(scale) && scale > 1.01;
}

function isTargetInsideElement(target: EventTarget | null, container: HTMLElement | null): boolean {
  if (!target || !container) return false;
  if (target === container) return true;
  if (typeof container.contains === 'function') {
    try {
      return container.contains(target as Node);
    } catch {
      return false;
    }
  }
  return false;
}

export function installEditorPinchZoomGuard(options: PinchZoomGuardOptions): () => void {
  const win: EventTarget | undefined =
    options.targetWindow ?? (typeof window !== 'undefined' ? window : undefined);
  if (!win) {
    return () => {};
  }

  const onWindowWheel = (rawEvent: Event) => {
    const e = rawEvent as WheelEvent;
    if (!e.ctrlKey) return;

    // Bloquear SIEMPRE el zoom nativo de página de Chrome/Edge en toda la ventana del editor
    e.preventDefault();

    const canvasEl = options.getCanvasElement();
    if (isTargetInsideElement(e.target, canvasEl)) {
      // Detener propagación para que el listener local del lienzo no duplique el zoom
      e.stopPropagation();
      options.onCanvasPinchWheel?.(e);
    }
  };

  const onGestureEvent = (e: Event) => {
    // Bloquear pinch-zoom nativo de Safari/WebKit en toda la ventana del editor
    e.preventDefault();
  };

  const capturePassiveFalse: AddEventListenerOptions = { passive: false, capture: true };
  const captureRemove: EventListenerOptions = { capture: true };

  win.addEventListener('wheel', onWindowWheel, capturePassiveFalse);
  win.addEventListener('gesturestart', onGestureEvent, capturePassiveFalse);
  win.addEventListener('gesturechange', onGestureEvent, capturePassiveFalse);
  win.addEventListener('gestureend', onGestureEvent, capturePassiveFalse);

  return () => {
    win.removeEventListener('wheel', onWindowWheel, captureRemove);
    win.removeEventListener('gesturestart', onGestureEvent, captureRemove);
    win.removeEventListener('gesturechange', onGestureEvent, captureRemove);
    win.removeEventListener('gestureend', onGestureEvent, captureRemove);
  };
}
