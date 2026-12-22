import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>();
  const { createStore } = await import('zustand/vanilla');
  const createImpl = (createState: any) => {
    const api = createStore(createState);
    const useBoundStore: any = (selector?: any) =>
      selector ? selector(api.getState()) : api.getState();
    Object.assign(useBoundStore, api);
    return useBoundStore;
  };
  return {
    ...actual,
    create: (createState?: any) => (createState ? createImpl(createState) : createImpl)
  };
});

import {
  CONE_PRESETS,
  effectAttackBus,
  evaluateConeState,
  getConePresetMeta,
  type EffectAttackEvent
} from '../src/modules/effects/effectAttackEvents';
import { launchConeAttack } from '../src/modules/effects/effectAttackDispatcher';
import {
  createEffectZoneEntity,
  findTokensInsideEffectZone
} from '../src/modules/effects/effectZones';
import { EffectAttacksLayer } from '../src/pixi/layers/EffectAttacksLayer';
import { EffectZonePropertiesPanel } from '../src/ui/master/components/EffectZonePropertiesPanel';
import { syncChannel } from '../src/modules/sync/syncChannel';
import { useGameStore } from '../src/stores/useGameStore';
import { useUIStore } from '../src/stores/useUIStore';
import { normalizeEntity, normalizeGameState } from '../src/modules/persistence/normalizer';

describe('Cambio 3: Herramienta «Cono» (Grito helado, Aliento de fuego, Onda genérica)', () => {
  beforeEach(() => {
    useGameStore.getState().setGame(
      normalizeGameState({
        id: 'game_cone',
        name: 'Test Cono',
        grid: { size: 100, enabled: true, color: '#ffffff', opacity: 0.25, snap: true },
        entities: []
      })
    );
  });

  it('1. Presets y valores por defecto (4 casillas, 60°, Dejar zona marcada activo)', () => {
    expect(CONE_PRESETS.map((p) => p.label)).toEqual([
      'Grito helado',
      'Aliento de fuego',
      'Onda genérica'
    ]);
    expect(getConePresetMeta('frost_shout').suggestedStatus).toBe('Congelado');
    expect(getConePresetMeta('fire_breath').suggestedStatus).toBe('Quemado');
    expect(getConePresetMeta('generic_wave').suggestedStatus).toBeUndefined();

    const ui = useUIStore.getState();
    expect(ui.coneLengthSquares).toBe(4);
    expect(ui.coneAngleDeg).toBe(60);
    expect(ui.coneLeaveZone).toBe(true);
  });

  it('2. Vista previa y lanzamiento sincronizado por syncChannel sin persistir animación en GameState', () => {
    const layer = new EffectAttacksLayer(true);
    layer.setConePreview({
      origin: { x: 100, y: 100 },
      directionDeg: 0,
      lengthSquares: 4,
      angleDeg: 60,
      color: '#38bdf8',
      gridSize: 100,
      highlightedTokens: [{ x: 300, y: 100 }]
    });

    const received: EffectAttackEvent[] = [];
    const unsub = effectAttackBus.subscribe((ev) => received.push(ev));
    const sendSpy = vi.spyOn(syncChannel, 'sendEffectAttackEvent');

    const ev = launchConeAttack({
      origin: { x: 100, y: 100 },
      directionDeg: 0,
      lengthSquares: 4,
      angleDeg: 60,
      preset: 'frost_shout',
      gridSize: 100,
      nowMs: 5000
    });

    expect(received).toHaveLength(1);
    expect(received[0].kind).toBe('cone');
    expect(sendSpy).toHaveBeenCalledWith(ev);
    expect(useGameStore.getState().game.entities).toHaveLength(0);

    // Progreso de animación efímera
    expect(evaluateConeState(ev, 5200).phase).toBe('expanding');
    expect(evaluateConeState(ev, 5000 + ev.durationMs + 50).phase).toBe('done');

    layer.trigger(ev);
    layer.tick(5200);
    layer.clearAll();
    unsub();
    sendSpy.mockRestore();
  });

  it('3. Zona cono creada detecta tokens dentro y el panel «Afectados» preselecciona el estado sugerido', () => {
    const preset = getConePresetMeta('frost_shout');
    const coneZone = createEffectZoneEntity({
      id: 'zone_frost',
      shape: 'cone',
      x: 100,
      y: 200,
      lengthSquares: 4,
      angleDeg: 60,
      directionDeg: 0,
      color: preset.color,
      label: preset.label,
      visibleToPlayers: true,
      suggestedStatus: preset.suggestedStatus
    });

    const pjIn = normalizeEntity({
      id: 'pj_in',
      type: 'token',
      name: 'Bardo',
      side: 'jugador',
      x: 350,
      y: 200,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true
    });
    const pjOut = normalizeEntity({
      id: 'pj_out',
      type: 'token',
      name: 'Arquero',
      side: 'jugador',
      x: 100,
      y: 500,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true
    });

    useGameStore.getState().addEntity(coneZone);
    useGameStore.getState().addEntity(pjIn);
    useGameStore.getState().addEntity(pjOut);

    const affected = findTokensInsideEffectZone(
      coneZone,
      useGameStore.getState().game.entities,
      100
    );
    expect(affected.map((t) => t.id)).toEqual(['pj_in']);

    // Renderizar panel Afectados y verificar estado sugerido "Congelado" preseleccionado
    const html = renderToStaticMarkup(
      React.createElement(EffectZonePropertiesPanel, { zoneEntity: coneZone })
    );
    expect(html).toContain('Afectados (1)');
    expect(html).toContain('Bardo');
    expect(html).not.toContain('Arquero');
    expect(html).toContain('<option value="Congelado" selected="">Congelado</option>');
  });

  it('4. Sonido de Cono: Grito helado reproduce grito-2 y hechizo-energia 1 vez, admite custom SFX y no rompe si falta', () => {
    const played: string[] = [];
    const layer = new EffectAttacksLayer(true, (id) => played.push(id));

    const pjIn = normalizeEntity({
      id: 'pj_frost_hit',
      type: 'token',
      name: 'Guerrero',
      side: 'jugador',
      x: 250,
      y: 100,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true
    });

    const ev = launchConeAttack({
      origin: { x: 100, y: 100 },
      directionDeg: 0,
      lengthSquares: 4,
      angleDeg: 60,
      preset: 'frost_shout',
      gridSize: 100,
      nowMs: 2000
    });

    expect(ev.durationMs).toBe(1200);
    layer.trigger(ev);
    layer.tick(2400, [pjIn]);
    layer.tick(2600, [pjIn]);
    expect(played).toEqual(['builtin:grito-2', 'builtin:hechizo-energia']);

    // Permite sfxIds personalizado del usuario
    const playedCustom: string[] = [];
    const customLayer = new EffectAttacksLayer(false, (id) => playedCustom.push(id));
    const evCustom = launchConeAttack({
      origin: { x: 100, y: 100 },
      directionDeg: 90,
      lengthSquares: 3,
      angleDeg: 60,
      preset: 'generic_wave',
      gridSize: 100,
      nowMs: 3000,
      sfxIds: ['custom:mi-rugido-yeti']
    });
    customLayer.trigger(evCustom);
    expect(playedCustom).toEqual(['custom:mi-rugido-yeti']);

    // No rompe si falta el sonido / lanza error y no persiste en GameState
    const brokenLayer = new EffectAttacksLayer(true, () => {
      throw new Error('Missing audio');
    });
    expect(() => {
      brokenLayer.trigger(ev);
      brokenLayer.tick(2500, [pjIn]);
    }).not.toThrow();
    expect(useGameStore.getState().game.entities).toHaveLength(0);
  });
});
