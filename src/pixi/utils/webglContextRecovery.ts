/**
 * Escucha los eventos WebGL de pérdida y restauración de contexto sobre el <canvas> del tablero.
 * - En `webglcontextlost`: hace `preventDefault()` para permitir la recuperación del contexto y avisa por consola.
 * - En `webglcontextrestored`: avisa por consola y, solo en el tablero del máster, solicita el remontaje del renderer.
 */
export function attachBoardWebGLContextListeners(
  canvas: EventTarget,
  isMaster: boolean,
  onMasterContextRestored: () => void
): () => void {
  const roleLabel = isMaster ? 'máster' : 'jugadores';

  const handleWebGLContextLost = (e: Event) => {
    e.preventDefault();
    console.warn(
      `[PixiCanvas] Contexto WebGL perdido en el tablero (${roleLabel}). Esperando restauración…`
    );
  };

  const handleWebGLContextRestored = () => {
    console.warn(
      `[PixiCanvas] Contexto WebGL restaurado en el tablero (${roleLabel}).` +
        (isMaster ? ' Remontando renderer del máster…' : '')
    );
    if (isMaster) {
      onMasterContextRestored();
    }
  };

  canvas.addEventListener('webglcontextlost', handleWebGLContextLost);
  canvas.addEventListener('webglcontextrestored', handleWebGLContextRestored);

  return () => {
    canvas.removeEventListener('webglcontextlost', handleWebGLContextLost);
    canvas.removeEventListener('webglcontextrestored', handleWebGLContextRestored);
  };
}
