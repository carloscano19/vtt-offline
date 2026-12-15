import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>();
  const { createStore } = await import('zustand/vanilla');
  const createImpl = (createState: any) => {
    const api = createStore(createState);
    const useBoundStore: any = (selector?: any) => (selector ? selector(api.getState()) : api.getState());
    Object.assign(useBoundStore, api);
    return useBoundStore;
  };
  return {
    ...actual,
    create: (createState?: any) => (createState ? createImpl(createState) : createImpl)
  };
});

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from '../src/db/dexie';
import { useGameStore } from '../src/stores/useGameStore';
import { useUIStore } from '../src/stores/useUIStore';
import { cleanTokenName, resolveTokenDisplayName } from '../src/utils/tokenName';
import { isVideoOrAnimatedAsset, videoManager } from '../src/modules/media/videoManager';
import { isAssetPlayingVideo, clearTextureCache } from '../src/pixi/utils/textureCache';
import { LayersTab } from '../src/ui/master/components/LayersTab';
import { TopToolbar } from '../src/ui/master/components/TopToolbar';
import { DtpCalculatorPanel } from '../src/ui/master/components/dtp/DtpCalculatorPanel';
import type { Entity } from '../src/types/entity';

function makeEntity(overrides: Partial<Entity> & { id: string }): Entity {
  return {
    type: 'token',
    name: '',
    x: 100,
    y: 100,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    ...overrides
  };
}

describe('Parte A — Limpieza de nombres, Capas, vídeos activos y MM completo', () => {
  beforeEach(async () => {
    videoManager.clearActiveEntityVideos();
    clearTextureCache();
    await db.assets.clear();
    useGameStore.getState().resetGame();
    useUIStore.setState({
      selectedEntityIds: [],
      dtpToolTab: 'maneuvers',
      activeTool: 'select'
    });
  });

  afterEach(() => {
    videoManager.clearActiveEntityVideos();
    clearTextureCache();
  });

  it('1. cleanTokenName limpia WhatsApp, cámaras (IMG/PXL/DSC), capturas, fechas y horas; devuelve "Token" si no queda nada útil', () => {
    expect(cleanTokenName('WhatsApp Image 2026-04-12 at 18.30.45.jpeg')).toBe('Token');
    expect(cleanTokenName('WhatsApp Image 2026-04-12 at 6.30.45 PM (1).jpg')).toBe('Token');
    expect(cleanTokenName('Imagen de WhatsApp 2026-04-12 a las 18.30.45_a1b2c3d4.jpg')).toBe('Token');
    expect(cleanTokenName('WhatsApp Video 2026-04-12 at 19.12.00.mp4')).toBe('Token');
    expect(cleanTokenName('IMG-20260412-WA0003.jpg')).toBe('Token');
    expect(cleanTokenName('IMG_1234.JPG')).toBe('Token');
    expect(cleanTokenName('PXL_20260412_183045123.PORTRAIT.jpg')).toBe('Token');
    expect(cleanTokenName('DSC01234.png')).toBe('Token');
    expect(cleanTokenName('20260412_183045.jpg')).toBe('Token');
    expect(cleanTokenName('Captura de pantalla 2026-04-12 a las 18.30.45.png')).toBe('Token');

    // Si hay nombre real mezclado con fecha/cámara, conserva el nombre útil
    expect(cleanTokenName('Orco_Guerrero_2026-04-12_18.30.45.png')).toBe('Orco Guerrero');
    expect(cleanTokenName('IMG_1234_Dragon_Rojo.webp')).toBe('Dragon Rojo');

    // Nombres normales con números no se rompen
    expect(cleanTokenName('Goblin 2.png')).toBe('Goblin 2');
    expect(cleanTokenName('Araña Grande (2).webp')).toBe('Araña Grande (2)');
  });

  it('2. resolveTokenDisplayName maneja vacío y "(copia)" usando el asset limpiado + "(copia)"', () => {
    expect(resolveTokenDisplayName('(copia)', 'arana_grande-removebg-preview.png')).toBe('arana grande (copia)');
    expect(resolveTokenDisplayName(' (copia) ', 'Goblin-Arquero.webp')).toBe('Goblin Arquero (copia)');
    expect(resolveTokenDisplayName('(copia)', '')).toBe('Token sin nombre (copia)');
    expect(resolveTokenDisplayName('', 'WhatsApp Image 2026-04-12 at 18.30.45.jpeg')).toBe('Token sin nombre');
    expect(resolveTokenDisplayName('Orco (copia)', 'otro.png')).toBe('Orco (copia)');
    expect(resolveTokenDisplayName('', '', 'Mapa sin nombre')).toBe('Mapa sin nombre');
  });

  it('3. isVideoOrAnimatedAsset detecta WebM, MP4 y GIF y descarta imágenes estáticas; el contador solo cuenta los que se reproducen', () => {
    expect(isVideoOrAnimatedAsset({ type: 'video', mimeType: 'video/webm', name: 'fuego.webm' })).toBe(true);
    expect(isVideoOrAnimatedAsset({ type: 'video', mimeType: 'video/mp4', name: 'lluvia.mp4' })).toBe(true);
    expect(isVideoOrAnimatedAsset({ type: 'gif', mimeType: 'image/gif', name: 'antorcha.gif' })).toBe(true);
    expect(isVideoOrAnimatedAsset({ type: 'token', mimeType: 'application/octet-stream', name: 'portal.webm' })).toBe(true);

    expect(isVideoOrAnimatedAsset({ type: 'token', mimeType: 'image/png', name: 'goblin.png' })).toBe(false);
    expect(isVideoOrAnimatedAsset({ type: 'map', mimeType: 'image/jpeg', name: 'taberna.jpg' })).toBe(false);
    expect(isVideoOrAnimatedAsset({ type: 'token', mimeType: 'image/webp', name: 'orco.webp' })).toBe(false);
    expect(isVideoOrAnimatedAsset(null)).toBe(false);

    // Asset no cargado o estático nunca devuelve true en isAssetPlayingVideo
    expect(isAssetPlayingVideo('non_existent_png')).toBe(false);

    // Contador real: syncActiveEntityVideo solo incrementa los que reproducen vídeo
    let warningShown = false;
    let lastCount = 0;
    const unsub = videoManager.onWarningChange((show, count) => {
      warningShown = show;
      lastCount = count;
    });

    for (let i = 1; i <= 10; i++) {
      videoManager.syncActiveEntityVideo(`png_token_${i}`, false);
    }
    expect(videoManager.getActiveVideoCount()).toBe(0);
    expect(warningShown).toBe(false);

    for (let i = 1; i <= 6; i++) {
      videoManager.syncActiveEntityVideo(`vid_${i}`, true);
    }
    expect(videoManager.getActiveVideoCount()).toBe(6);
    expect(warningShown).toBe(false);

    videoManager.syncActiveEntityVideo('vid_7', true);
    expect(videoManager.getActiveVideoCount()).toBe(7);
    expect(lastCount).toBe(7);
    expect(warningShown).toBe(true);
    expect(videoManager.getActiveVideoEntityIds()).toHaveLength(7);

    // Al dejar de reproducir uno, baja a 6 y se apaga el aviso
    videoManager.syncActiveEntityVideo('vid_7', false);
    expect(videoManager.getActiveVideoCount()).toBe(6);
    expect(warningShown).toBe(false);
    unsub();
  });

  it('4. LayersTab nunca deja una fila sin nombre (resuelve vacíos y "(copia)")', () => {
    useGameStore.getState().addEntity(makeEntity({ id: 'e_noname', type: 'token', name: '' }));
    useGameStore.getState().addEntity(makeEntity({ id: 'e_copy', type: 'token', name: '(copia)' }));
    useGameStore.getState().addEntity(makeEntity({ id: 'e_map', type: 'map', name: '' }));

    const html = renderToStaticMarkup(React.createElement(LayersTab, { initialExpanded: true }));
    expect(html).toContain('Token sin nombre');
    expect(html).toContain('Token sin nombre (copia)');
    expect(html).toContain('Mapa sin nombre');
  });

  it('5. TopToolbar renderiza el botón interactivo ">6 vídeos (7)" solo cuando hay >6 vídeos activos', () => {
    const htmlIdle = renderToStaticMarkup(
      React.createElement(TopToolbar, { onOpenGridModal: () => {}, onOpenRulerModal: () => {} })
    );
    expect(htmlIdle).not.toContain('&gt;6 vídeos');

    for (let i = 1; i <= 7; i++) {
      useGameStore.getState().addEntity(
        makeEntity({
          id: `vid_${i}`,
          type: 'effect',
          name: `Efecto Vídeo ${i}`,
          visibleToPlayers: i !== 3
        })
      );
      videoManager.syncActiveEntityVideo(`vid_${i}`, true);
    }

    const htmlWarn = renderToStaticMarkup(
      React.createElement(TopToolbar, { onOpenGridModal: () => {}, onOpenRulerModal: () => {} })
    );
    expect(htmlWarn).toContain('&gt;6 vídeos (7)');
    expect(htmlWarn).toContain('Pulsa para ver la lista y seleccionarlos');
  });

  it('6. DtpCalculatorPanel: el campo MM muestra "MM de [nombre completo]" sin cortar a 8 letras', () => {
    useGameStore.getState().addEntity(
      makeEntity({
        id: 'pj_long',
        type: 'token',
        side: 'jugador',
        name: 'Aldous el Hechicero Supremo',
        dtp: {
          pv: 60,
          pvMax: 60,
          pp: 30,
          ppMax: 30,
          BO: 50,
          BD: 20,
          BL: 10,
          BM: 75,
          BDM: 25,
          MM: 40,
          armor: 'sa'
        }
      })
    );
    useUIStore.setState({ selectedEntityIds: ['pj_long'], dtpToolTab: 'maneuvers' });

    const html = renderToStaticMarkup(React.createElement(DtpCalculatorPanel));
    expect(html).toContain('MM de Aldous el Hechicero Supremo');
    expect(html).not.toContain('(Aldous e)');
  });
});
