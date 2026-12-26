import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { useGameStore } from '../src/stores/useGameStore';
import { filterStateForRemote } from '../src/modules/online/onlineRoomManager';
import { TopToolbar } from '../src/ui/master/components/TopToolbar';

describe('CAMBIO 1 — Botón rápido para ocultar/mostrar datos del grupo en la TV', () => {
  beforeEach(() => {
    useGameStore.getState().setShowPartyStatusToPlayers(true);
  });

  it('alterna game.showPartyStatusToPlayers en el store y se refleja en el estado sincronizado a remotos', () => {
    expect(useGameStore.getState().game.showPartyStatusToPlayers).toBe(true);

    // Ocultar
    useGameStore.getState().setShowPartyStatusToPlayers(false);
    const hiddenGame = useGameStore.getState().game;
    expect(hiddenGame.showPartyStatusToPlayers).toBe(false);

    const remoteWhenHidden = filterStateForRemote(hiddenGame);
    expect(remoteWhenHidden.showPartyStatusToPlayers).toBe(false);
    expect(remoteWhenHidden.partyStatus).toEqual([]);

    // Volver a mostrar
    useGameStore.getState().setShowPartyStatusToPlayers(true);
    const shownGame = useGameStore.getState().game;
    expect(shownGame.showPartyStatusToPlayers).toBe(true);

    const remoteWhenShown = filterStateForRemote(shownGame);
    expect(remoteWhenShown.showPartyStatusToPlayers).toBe(true);
  });

  it('TopToolbar renderiza el botón con tooltip y estado activo cuando showPartyStatusToPlayers es true', () => {
    useGameStore.getState().setShowPartyStatusToPlayers(true);
    const activeHtml = renderToStaticMarkup(
      React.createElement(TopToolbar, {
        onOpenGridModal: () => {},
        onOpenRulerModal: () => {}
      })
    );
    expect(activeHtml).toContain('Ocultar/Mostrar datos del grupo en la TV');
    expect(activeHtml).toContain('aria-pressed="true"');
  });
});
