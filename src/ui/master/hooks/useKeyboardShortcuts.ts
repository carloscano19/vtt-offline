import { useEffect } from 'react';
import { useGameStore } from '../../../stores/useGameStore';
import { useUIStore } from '../../../stores/useUIStore';
import { saveAutoSaveToDb } from '../../../modules/persistence/saveManager';
import { syncChannel } from '../../../modules/sync/syncChannel';

export function useKeyboardShortcuts() {
  const game = useGameStore((s) => s.game);
  const undo = useGameStore((s) => s.undo);
  const redo = useGameStore((s) => s.redo);
  const removeEntities = useGameStore((s) => s.removeEntities);

  const selectedEntityIds = useUIStore((s) => s.selectedEntityIds);
  const clearSelection = useUIStore((s) => s.clearSelection);
  const setShowSaveLoadModal = useUIStore((s) => s.setShowSaveLoadModal);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = (document.activeElement?.tagName || '').toLowerCase();
      const isInput = activeTag === 'input' || activeTag === 'textarea';

      // 1. Borrar entidades seleccionadas con Supr / Backspace (si no se está escribiendo en un input)
      if ((e.key === 'Delete' || e.key === 'Backspace') && !isInput) {
        if (selectedEntityIds.length > 0) {
          e.preventDefault();
          const idsToRemove =
            selectedEntityIds.length > 1
              ? selectedEntityIds.filter((id) => {
                  const ent = game.entities.find((item) => item.id === id);
                  return ent && !ent.locked;
                })
              : selectedEntityIds;
          if (idsToRemove.length > 0) {
            removeEntities(idsToRemove);
          }
          clearSelection();
        }
        return;
      }

      // 2. Escape: cancelar objetivo de ataque, cerrar vista ampliada si está abierta, o limpiar selección
      if (e.key === 'Escape' && !isInput) {
        const uiState = useUIStore.getState();
        if (uiState.attackAnimTargeting) {
          uiState.cancelAttackAnimTargeting();
          return;
        }
        if (uiState.dtpTokenActionsEntityId) {
          uiState.closeDtpTokenActionsModal();
          return;
        }
        if (uiState.dtpGuidedAttackPair) {
          uiState.closeDtpGuidedAttack();
          return;
        }
        if (uiState.dtpTargetingAttackerId) {
          uiState.cancelDtpAttackTargeting();
          return;
        }
        if (game.spotlight) {
          useGameStore.getState().closeSpotlight();
          return;
        }
        clearSelection();
        return;
      }

      const isCtrlOrCmd = e.ctrlKey || e.metaKey;

      // 3. Guardado rápido Ctrl+S / Cmd+S
      if (isCtrlOrCmd && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (syncChannel.hasControl()) {
          saveAutoSaveToDb(game).then(() => {
            setShowSaveLoadModal(true);
          });
        } else {
          setShowSaveLoadModal(true);
        }
        return;
      }

      // 4. Deshacer Ctrl+Z / Cmd+Z (sin Shift)
      if (isCtrlOrCmd && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
        return;
      }

      // 5. Rehacer Ctrl+Y o Ctrl+Shift+Z / Cmd+Shift+Z
      if (isCtrlOrCmd && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
        return;
      }

      // 6. Volteo horizontal (F) y vertical (Shift+F)
      if ((e.key === 'f' || e.key === 'F') && !isInput && !isCtrlOrCmd) {
        if (selectedEntityIds.length > 0) {
          e.preventDefault();
          if (e.shiftKey) {
            useGameStore.getState().flipEntitiesVertical(selectedEntityIds);
          } else {
            useGameStore.getState().flipEntitiesHorizontal(selectedEntityIds);
          }
        }
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [game, selectedEntityIds, undo, redo, removeEntities, clearSelection, setShowSaveLoadModal]);
}
