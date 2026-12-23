import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUIStore } from '../src/stores/useUIStore';
import { useGameStore } from '../src/stores/useGameStore';
import { attachBoardWebGLContextListeners } from '../src/pixi/utils/webglContextRecovery';

describe('boardRenderKey y recuperación WebGL del tablero del máster', () => {
  beforeEach(() => {
    useUIStore.setState({
      mapEditorOpen: false,
      boardRenderKey: 0,
      selectedEntityIds: ['token-1']
    });
  });

  it('abrir el editor de mapas no cambia boardRenderKey', () => {
    expect(useUIStore.getState().boardRenderKey).toBe(0);

    useUIStore.getState().setMapEditorOpen(true);

    expect(useUIStore.getState().mapEditorOpen).toBe(true);
    expect(useUIStore.getState().boardRenderKey).toBe(0);

    // Llamar de nuevo con true tampoco la cambia
    useUIStore.getState().setMapEditorOpen(true);
    expect(useUIStore.getState().boardRenderKey).toBe(0);
  });

  it('cerrar el editor de mapas (true -> false) incrementa boardRenderKey y conserva el estado de la partida y la selección', () => {
    useGameStore.getState().setMasterCamera({ x: 320, y: -140, zoom: 1.45 });
    const gameBefore = useGameStore.getState().game;

    useUIStore.getState().setMapEditorOpen(true);
    expect(useUIStore.getState().boardRenderKey).toBe(0);

    useUIStore.getState().setMapEditorOpen(false);

    expect(useUIStore.getState().mapEditorOpen).toBe(false);
    expect(useUIStore.getState().boardRenderKey).toBe(1);
    expect(useUIStore.getState().selectedEntityIds).toEqual(['token-1']);
    expect(useGameStore.getState().game).toBe(gameBefore);
    expect(useGameStore.getState().game.masterCamera).toEqual({ x: 320, y: -140, zoom: 1.45 });

    // Llamar con false cuando ya está cerrado no vuelve a incrementarla
    useUIStore.getState().setMapEditorOpen(false);
    expect(useUIStore.getState().boardRenderKey).toBe(1);
  });

  it('webglcontextlost hace preventDefault y avisa; webglcontextrestored remonta solo en el máster', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const masterCanvas = new EventTarget();
      const onMasterRestored = vi.fn(() => useUIStore.getState().bumpBoardRenderKey());
      const detachMaster = attachBoardWebGLContextListeners(masterCanvas, true, onMasterRestored);

      const lostEvent = new Event('webglcontextlost', { cancelable: true });
      masterCanvas.dispatchEvent(lostEvent);
      expect(lostEvent.defaultPrevented).toBe(true);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Contexto WebGL perdido'));
      expect(onMasterRestored).not.toHaveBeenCalled();

      masterCanvas.dispatchEvent(new Event('webglcontextrestored'));
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Contexto WebGL restaurado'));
      expect(onMasterRestored).toHaveBeenCalledTimes(1);
      expect(useUIStore.getState().boardRenderKey).toBe(1);

      detachMaster();

      // En pantalla de jugadores/remota no dispara remontaje del máster
      const playerCanvas = new EventTarget();
      const onPlayerRestored = vi.fn(() => useUIStore.getState().bumpBoardRenderKey());
      const detachPlayer = attachBoardWebGLContextListeners(playerCanvas, false, onPlayerRestored);

      const playerLost = new Event('webglcontextlost', { cancelable: true });
      playerCanvas.dispatchEvent(playerLost);
      expect(playerLost.defaultPrevented).toBe(true);

      playerCanvas.dispatchEvent(new Event('webglcontextrestored'));
      expect(onPlayerRestored).not.toHaveBeenCalled();
      expect(useUIStore.getState().boardRenderKey).toBe(1);

      detachPlayer();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
