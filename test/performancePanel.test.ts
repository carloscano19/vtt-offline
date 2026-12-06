import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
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
import { db, saveAsset, getAsset } from '../src/db/dexie';
import { useGameStore } from '../src/stores/useGameStore';
import { useUIStore } from '../src/stores/useUIStore';
import { videoManager } from '../src/modules/media/videoManager';
import { lightManager } from '../src/modules/lights/lightManager';
import { DeathCinematicsLayer, isDeathHeavyFiltersForceDisabled } from '../src/pixi/layers/DeathCinematicsLayer';
import {
  analyzeScenePerformance,
  getFpsHealthColor,
  PERF_REFRESH_INTERVAL_MS,
  performanceMonitor,
  reduceEntityAssetResolution,
  TEXTURE_WARNING_BYTES
} from '../src/modules/performance/performanceMonitor';
import { TopToolbar } from '../src/ui/master/components/TopToolbar';
import { PerformancePanel } from '../src/ui/master/components/PerformancePanel';
import { PlayersApp } from '../src/ui/players/PlayersApp';

describe('Panel de Rendimiento (solo máster)', () => {
  beforeEach(async () => {
    performanceMonitor.resetForTests();
    videoManager.clearActiveEntityVideos();
    await db.assets.clear();
    useGameStore.getState().resetGame();
    useUIStore.setState({ showPerformancePanel: false });
  });

  afterEach(() => {
    performanceMonitor.resetForTests();
    videoManager.clearActiveEntityVideos();
  });

  it('1. Mide FPS actuales y medios del máster, colores verde/ámbar/rojo y recibe/caduca FPS de la TV', () => {
    expect(PERF_REFRESH_INTERVAL_MS).toBe(2000);
    expect(getFpsHealthColor(60)).toBe('green');
    expect(getFpsHealthColor(50)).toBe('green');
    expect(getFpsHealthColor(42)).toBe('amber');
    expect(getFpsHealthColor(30)).toBe('amber');
    expect(getFpsHealthColor(22)).toBe('red');

    // Simular 120 frames en 2000 ms -> 60 fps
    performanceMonitor.sampleLocalFps(1000);
    for (let i = 0; i < 120; i++) performanceMonitor.recordFrame();
    const s1 = performanceMonitor.sampleLocalFps(3000);
    expect(s1.currentFps).toBe(60);
    expect(s1.avgFps).toBe(60);

    // Simular bajada a 30 fps (60 frames en 2000 ms) -> media 45 fps
    for (let i = 0; i < 60; i++) performanceMonitor.recordFrame();
    const s2 = performanceMonitor.sampleLocalFps(5000);
    expect(s2.currentFps).toBe(30);
    expect(s2.avgFps).toBe(45);

    // TV FPS recibidos y caducidad tras cerrar ventana de tele (>6.5 s)
    const t0 = 100_000;
    performanceMonitor.reportTvFps(55, 58, t0);
    expect(performanceMonitor.getTvFps(t0 + 2000)).toEqual({
      currentFps: 55,
      avgFps: 58,
      lastSeenAt: t0
    });
    expect(performanceMonitor.getTvFps(t0 + 7000)).toBeNull();
  });

  it('2. Ranking de carga ordenado por coste: vídeos ocultos reproduciéndose, texturas >16 MB, luces (sombras/conos/parpadeo), efectos/clima y segmentos de pared', () => {
    const store = useGameStore.getState();

    // 1. Mapa enorme (>16 MB: 3000×2000×4 = 24 MB)
    store.addEntity({
      id: 'map_big',
      type: 'map',
      name: '',
      assetId: 'asset_big_map',
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 0,
      visibleToPlayers: true,
      locked: false
    });

    // 2. Vídeo oculto pero reproduciéndose
    store.addEntity({
      id: 'fx_vid_hidden',
      type: 'effect',
      name: 'Portal Secreto',
      assetId: 'asset_vid_hd',
      x: 200,
      y: 200,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 5,
      visibleToPlayers: false,
      locked: false
    });
    videoManager.registerActiveEntityVideo('fx_vid_hidden', 'asset_vid_hd');

    // 3. Luz con sombras, cono y parpadeo
    store.addEntity({
      id: 'light_torch',
      type: 'light',
      name: 'Antorcha del pasillo',
      x: 300,
      y: 250,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 20,
      visibleToPlayers: true,
      locked: false,
      light: {
        enabled: true,
        color: '#ffaa44',
        intensity: 90,
        brightRadiusInSquares: 4,
        dimRadiusInSquares: 3,
        edgeHardness: 0.5,
        flicker: true,
        castShadows: true,
        shape: 'cone',
        coneAngle: 90,
        directionOffset: 0
      }
    });

    // 4. Trampa giratoria + pared con 4 segmentos + lluvia
    store.addEntity({
      id: 'trap_cross',
      type: 'effect',
      name: 'Cruz de cuchillas',
      x: 400,
      y: 400,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      locked: false,
      effect: {
        preset: 'cross_revolving_door',
        color: '#94a3b8',
        intensity: 1,
        speed: 1,
        radiusInSquares: 2,
        crossPaused: false
      }
    });

    store.addEntity({
      id: 'wall_1',
      type: 'wall',
      name: 'Muro norte',
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 30,
      visibleToPlayers: true,
      locked: false,
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 200, y: 50 },
        { x: 300, y: 50 },
        { x: 400, y: 0 }
      ]
    });

    store.setWeatherConfig({ rain: { enabled: true, intensity: 0.7 } });

    const report = analyzeScenePerformance(useGameStore.getState().game, {
      asset_big_map: { name: 'catacumbas_4k.png', type: 'map', mimeType: 'image/png', width: 3000, height: 2000 },
      asset_vid_hd: { name: 'portal.webm', type: 'video', mimeType: 'video/webm', width: 1920, height: 1080 }
    });

    // Ordenado descendente por coste estimado
    for (let i = 1; i < report.items.length; i++) {
      expect(report.items[i - 1].estimatedCost).toBeGreaterThanOrEqual(report.items[i].estimatedCost);
    }

    // Textura >16 MB marcada y con nombre resuelto desde asset
    const texItem = report.items.find((i) => i.entityId === 'map_big')!;
    expect(texItem).toBeDefined();
    expect(texItem.name).toBe('catacumbas 4k');
    expect(texItem.gpuBytes).toBe(3000 * 2000 * 4);
    expect(texItem.gpuBytes!).toBeGreaterThan(TEXTURE_WARNING_BYTES);
    expect(texItem.isOver16Mb).toBe(true);
    expect(texItem.canDownscale).toBe(true);

    // Vídeo oculto pero reproduciéndose
    const vidItem = report.items.find((i) => i.entityId === 'fx_vid_hidden')!;
    expect(vidItem).toBeDefined();
    expect(vidItem.isHiddenPlaying).toBe(true);
    expect(vidItem.canPauseVideo).toBe(true);
    expect(report.summary.videos.hiddenPlaying).toBe(1);

    // Luz: sombras + cono + parpadeo + radio 7 casillas
    const lightItem = report.items.find((i) => i.entityId === 'light_torch')!;
    expect(lightItem.details).toContain('Radio 7 cas.');
    expect(lightItem.canDisableFlicker).toBe(true);
    expect(lightItem.canDisableShadows).toBe(true);
    expect(lightItem.canEnableShadows).toBe(false);
    expect(lightItem.ignoresWalls).toBe(false);
    expect(report.summary.lights).toEqual({ total: 1, withShadows: 1, withCone: 1, withFlicker: 1 });

    // Segmentos de pared (4 segmentos del muro + 2 aspas de la cruz giratoria = 6)
    expect(report.summary.walls.totalSegments).toBeGreaterThanOrEqual(4);
    expect(report.summary.effects.weatherActive).toBe(true);

    // Al ignorar paredes (castShadows: false), lightManager genera el círculo sin raycasting de paredes
    // y el informe marca la luz como "Atraviesa paredes" ofreciendo volver a respetarlas
    const currentLight = useGameStore.getState().game.entities.find((e) => e.id === 'light_torch')!;
    store.updateEntity('light_torch', {
      light: { ...currentLight.light!, castShadows: false, shape: 'circle' }
    });
    const visNoShadows = lightManager.getLightsVisibility(useGameStore.getState().game.entities, 70);
    expect(visNoShadows).toHaveLength(1);
    expect(visNoShadows[0].brightPolygon).toHaveLength(32);

    const reportAfter = analyzeScenePerformance(useGameStore.getState().game, {});
    const lightItemAfter = reportAfter.items.find((i) => i.entityId === 'light_torch')!;
    expect(lightItemAfter.canDisableShadows).toBe(false);
    expect(lightItemAfter.canEnableShadows).toBe(true);
    expect(lightItemAfter.ignoresWalls).toBe(true);
  });

  it('3. Acción "Reducir resolución" crea versión 50% en Biblioteca, compensa escala en mundo y es reversible con Deshacer (Ctrl+Z)', async () => {
    await saveAsset({
      id: 'orig_map_asset',
      name: 'Castillo.png',
      type: 'map',
      mimeType: 'image/png',
      blob: new Blob(['fake-image'], { type: 'image/png' }),
      width: 4000,
      height: 3000,
      tags: ['mapa'],
      createdAt: Date.now()
    });

    useGameStore.getState().addEntity({
      id: 'ent_map_1',
      type: 'map',
      name: 'Castillo',
      assetId: 'orig_map_asset',
      x: 50,
      y: 80,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 0,
      visibleToPlayers: true,
      locked: false
    });
    useGameStore.setState({ past: [], future: [] });

    // Mock mínimo de Image, URL y canvas en entorno Node
    const prevImage = (globalThis as any).Image;
    const prevDoc = (globalThis as any).document;
    const prevCreateObj = URL.createObjectURL;
    const prevRevokeObj = URL.revokeObjectURL;

    (globalThis as any).URL.createObjectURL = () => 'blob:mock-orig';
    (globalThis as any).URL.revokeObjectURL = () => {};
    (globalThis as any).Image = class MockImage {
      naturalWidth = 4000;
      naturalHeight = 3000;
      width = 4000;
      height = 3000;
      src = '';
      async decode() {}
    };
    (globalThis as any).document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          imageSmoothingEnabled: true,
          imageSmoothingQuality: 'high',
          drawImage: () => {}
        }),
        toBlob: (cb: (b: Blob) => void, mime: string) =>
          cb(new Blob(['half-sized'], { type: mime || 'image/webp' }))
      })
    };

    try {
      const result = await reduceEntityAssetResolution('ent_map_1');
      expect(result.newWidth).toBe(2000);
      expect(result.newHeight).toBe(1500);

      // Nuevo asset guardado en la Biblioteca (Dexie)
      const savedHalf = await getAsset(result.newAssetId);
      expect(savedHalf).toBeDefined();
      expect(savedHalf?.name).toBe('Castillo.png (50%)');
      expect(savedHalf?.width).toBe(2000);
      expect(savedHalf?.height).toBe(1500);

      // La entidad apunta al asset al 50% y duplica su escala para mantener exactamente el mismo tamaño en mundo
      const updated = useGameStore.getState().game.entities.find((e) => e.id === 'ent_map_1')!;
      expect(updated.assetId).toBe(result.newAssetId);
      expect(updated.scaleX).toBeCloseTo(2, 5);
      expect(updated.scaleY).toBeCloseTo(2, 5);

      // Un solo Ctrl+Z (undo) restaura el asset original y la escala 1x
      expect(useGameStore.getState().canUndo()).toBe(true);
      useGameStore.getState().undo();
      const undone = useGameStore.getState().game.entities.find((e) => e.id === 'ent_map_1')!;
      expect(undone.assetId).toBe('orig_map_asset');
      expect(undone.scaleX).toBe(1);
      expect(undone.scaleY).toBe(1);
    } finally {
      (globalThis as any).Image = prevImage;
      (globalThis as any).document = prevDoc;
      (globalThis as any).URL.createObjectURL = prevCreateObj;
      (globalThis as any).URL.revokeObjectURL = prevRevokeObj;
    }
  });

  it('4. "Modo ligero" pausa vídeos ocultos o fuera de vista, quita parpadeo de luces y desactiva bloom/deformación de muertes; reversible', () => {
    const store = useGameStore.getState();
    store.setMasterCamera({ x: 0, y: 0, zoom: 1 });
    performanceMonitor.setViewportSize(1000, 800);

    // Vídeo visible dentro de la vista (NO debe pausarse)
    store.addEntity({
      id: 'vid_visible_in',
      type: 'effect',
      name: 'Fuego visible',
      assetId: 'a_v1',
      x: 100,
      y: 100,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 5,
      visibleToPlayers: true,
      locked: false
    });
    // Vídeo oculto dentro de la vista (SÍ debe pausarse)
    store.addEntity({
      id: 'vid_hidden',
      type: 'effect',
      name: 'Fuego oculto',
      assetId: 'a_v2',
      x: 50,
      y: 50,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 5,
      visibleToPlayers: false,
      locked: false
    });
    // Vídeo visible pero fuera de la vista (SÍ debe pausarse)
    store.addEntity({
      id: 'vid_offscreen',
      type: 'effect',
      name: 'Cascada lejana',
      assetId: 'a_v3',
      x: 5000,
      y: 5000,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 5,
      visibleToPlayers: true,
      locked: false
    });
    // Luz con parpadeo
    store.addEntity({
      id: 'light_flicker',
      type: 'light',
      name: 'Hoguera',
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 20,
      visibleToPlayers: true,
      locked: false,
      light: {
        enabled: true,
        color: '#ff9900',
        intensity: 85,
        brightRadiusInSquares: 4,
        dimRadiusInSquares: 2,
        edgeHardness: 0.5,
        flicker: true
      }
    });

    videoManager.registerActiveEntityVideo('vid_visible_in', 'a_v1');
    videoManager.registerActiveEntityVideo('vid_hidden', 'a_v2');
    videoManager.registerActiveEntityVideo('vid_offscreen', 'a_v3');

    const assetsMap = {
      a_v1: { name: 'v1.webm', type: 'video', mimeType: 'video/webm' },
      a_v2: { name: 'v2.webm', type: 'video', mimeType: 'video/webm' },
      a_v3: { name: 'v3.webm', type: 'video', mimeType: 'video/webm' }
    };

    const deathLayer = new DeathCinematicsLayer(true);
    expect(deathLayer.areHeavyFiltersEnabled()).toBe(true);

    // Activar Modo ligero
    const onRes = performanceMonitor.setLightMode(true, assetsMap);
    expect(onRes.pausedVideos).toBe(2);
    expect(onRes.calmedLights).toBe(1);
    expect(onRes.heavyFiltersDisabled).toBe(true);

    expect(videoManager.isEntityVideoPaused('vid_visible_in')).toBe(false);
    expect(videoManager.isEntityVideoPaused('vid_hidden')).toBe(true);
    expect(videoManager.isEntityVideoPaused('vid_offscreen')).toBe(true);
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'light_flicker')?.light?.flicker).toBe(false);
    expect(isDeathHeavyFiltersForceDisabled()).toBe(true);
    expect(deathLayer.areHeavyFiltersEnabled()).toBe(false);

    // Desactivar Modo ligero: restaura vídeos, parpadeo y filtros pesados
    performanceMonitor.setLightMode(false, assetsMap);
    expect(videoManager.isEntityVideoPaused('vid_hidden')).toBe(false);
    expect(videoManager.isEntityVideoPaused('vid_offscreen')).toBe(false);
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'light_flicker')?.light?.flicker).toBe(true);
    expect(isDeathHeavyFiltersForceDisabled()).toBe(false);
    expect(deathLayer.areHeavyFiltersEnabled()).toBe(true);
  });

  it('5. UI: botón medidor de FPS en TopToolbar, panel Rendimiento solo en máster (muestra FPS de máster y tele), nunca en PlayersApp', () => {
    performanceMonitor.reportTvFps(54, 57, Date.now());
    useUIStore.setState({ showPerformancePanel: true });

    const toolbarHtml = renderToStaticMarkup(
      React.createElement(TopToolbar, { onOpenGridModal: () => {}, onOpenRulerModal: () => {} })
    );
    expect(toolbarHtml).toContain('aria-label="Rendimiento"');
    expect(toolbarHtml).toContain('FPS');

    const panelHtml = renderToStaticMarkup(React.createElement(PerformancePanel));
    expect(panelHtml).toContain('Rendimiento de la escena');
    expect(panelHtml).toContain('refresco cada 2 s');
    expect(panelHtml).toContain('Modo ligero');
    expect(panelHtml).toContain('Tele (TV)');
    expect(panelHtml).toContain('54');
    expect(panelHtml).toContain('Media: 57 fps');

    // En PlayersApp (TV) nunca se muestra el panel de Rendimiento
    (globalThis as any).document = {
      fullscreenElement: null,
      addEventListener: () => {},
      removeEventListener: () => {}
    };
    const tvHtml = renderToStaticMarkup(React.createElement(PlayersApp));
    expect(tvHtml).not.toContain('Rendimiento de la escena');
    expect(tvHtml).not.toContain('Modo ligero');
    delete (globalThis as any).document;

    // Textos y confirmación de "Ignorar paredes (más ligera)" en PerformancePanel
    const panelSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/master/components/PerformancePanel.tsx'),
      'utf8'
    );
    expect(panelSrc).toContain('Ignorar paredes (más ligera)');
    expect(panelSrc).toContain('Esta luz atravesará paredes y puertas. ¿Seguro?');
    expect(panelSrc).toContain('Atraviesa paredes');
    expect(panelSrc).toContain('Volver a respetar paredes');
    expect(panelSrc).not.toContain('Desactivar sombras');
  });
});
