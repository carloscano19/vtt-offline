import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  effectAttackBus,
  evaluateThrowState,
  THROW_IMPACT_SFX_BY_PROJECTILE,
  THROW_LAUNCH_SFX_ID,
  type EffectAttackEvent
} from '../src/modules/effects/effectAttackEvents';
import { launchThrowAttack } from '../src/modules/effects/effectAttackDispatcher';
import { createEffectZoneEntity } from '../src/modules/effects/effectZones';
import { EffectAttacksLayer } from '../src/pixi/layers/EffectAttacksLayer';
import { syncChannel } from '../src/modules/sync/syncChannel';
import { useGameStore } from '../src/stores/useGameStore';
import { normalizeGameState } from '../src/modules/persistence/normalizer';

describe('Cambio 2: Herramienta «Lanzamiento» (proyectil en arco, sincronización y zona al impactar)', () => {
  beforeEach(() => {
    useGameStore.getState().setGame(
      normalizeGameState({
        id: 'game_throw',
        name: 'Test Lanzamiento',
        grid: { size: 100, enabled: true, color: '#ffffff', opacity: 0.25, snap: true },
        entities: []
      })
    );
  });

  it('1. launchThrowAttack emite en effectAttackBus y sincroniza por syncChannel sin tocar GameState', () => {
    const received: EffectAttackEvent[] = [];
    const unsub = effectAttackBus.subscribe((ev) => received.push(ev));
    const sendSpy = vi.spyOn(syncChannel, 'sendEffectAttackEvent');

    const entitiesBefore = useGameStore.getState().game.entities.length;
    const ev = launchThrowAttack({ x: 100, y: 100 }, { x: 500, y: 200 }, 'box', 100, 10_000);

    expect(received).toHaveLength(1);
    expect(received[0].id).toBe(ev.id);
    expect(received[0].kind).toBe('throw');
    expect(received[0].projectile).toBe('box');
    expect(sendSpy).toHaveBeenCalledWith(ev);

    // Transitoria: no modifica GameState ni añade entidades
    expect(useGameStore.getState().game.entities.length).toBe(entitiesBefore);

    unsub();
    sendSpy.mockRestore();
  });

  it('2. evaluateThrowState vuela en arco parabólico con giro, hace destello de impacto y termina', () => {
    const ev = launchThrowAttack({ x: 0, y: 0 }, { x: 400, y: 0 }, 'flask', 100, 1000);

    const mid = evaluateThrowState(ev, 1000 + ev.durationMs / 2);
    expect(mid.phase).toBe('flying');
    expect(mid.x).toBeCloseTo(200, 1);
    expect(mid.arcOffsetY).toBeLessThan(-20); // Arco hacia arriba
    expect(mid.rotation).not.toBe(0); // Giro ligero

    const impact = evaluateThrowState(ev, 1000 + ev.durationMs + 50);
    expect(impact.phase).toBe('impact');
    expect(impact.x).toBe(400);
    expect(impact.y).toBe(0);

    const done = evaluateThrowState(ev, 1000 + ev.durationMs + ev.impactDurationMs + 10);
    expect(done.phase).toBe('done');
  });

  it('3. Crear zona al impactar añade solo la zona circular con el radio indicado (ningún efecto automático)', () => {
    const zoneEnt = createEffectZoneEntity({
      shape: 'circle',
      x: 500,
      y: 200,
      radiusSquares: 2.5,
      label: 'Humo de caja'
    });
    useGameStore.getState().addEntity(zoneEnt);

    const entities = useGameStore.getState().game.entities;
    expect(entities).toHaveLength(1);
    expect(entities[0].type).toBe('zone');
    expect(entities[0].zone?.shape).toBe('circle');
    expect(entities[0].zone?.radiusSquares).toBe(2.5);
    expect(entities[0].zone?.label).toBe('Humo de caja');
    expect(entities.some((e) => e.type === 'effect')).toBe(false);
  });

  it('4. Sonido de Lanzamiento: suena 1 vez al salir y 1 vez al impactar según proyectil; no rompe si falta el sonido', () => {
    const played: string[] = [];
    const layer = new EffectAttacksLayer(true, (id) => played.push(id));

    const evBox = launchThrowAttack({ x: 0, y: 0 }, { x: 300, y: 0 }, 'box', 100, 1000);
    layer.trigger(evBox);
    // Sonido de salida inmediatamente (1 vez)
    expect(played).toEqual([THROW_LAUNCH_SFX_ID]);

    // Durante el vuelo no vuelve a sonar ni dispara impacto
    layer.tick(1000 + evBox.durationMs * 0.5);
    expect(played).toEqual([THROW_LAUNCH_SFX_ID]);

    // Al impactar suena exactamente 1 vez aunque haya varios ticks en fase impact
    layer.tick(1000 + evBox.durationMs + 20);
    layer.tick(1000 + evBox.durationMs + 100);
    expect(played).toEqual([THROW_LAUNCH_SFX_ID, ...THROW_IMPACT_SFX_BY_PROJECTILE.box]);

    // Frasco usa fuego-magico al impactar
    const playedFlask: string[] = [];
    const layerFlask = new EffectAttacksLayer(false, (id) => playedFlask.push(id));
    const evFlask = launchThrowAttack({ x: 0, y: 0 }, { x: 200, y: 0 }, 'flask', 100, 5000);
    layerFlask.trigger(evFlask);
    layerFlask.tick(5000 + evFlask.durationMs + 10);
    expect(playedFlask).toEqual([THROW_LAUNCH_SFX_ID, 'builtin:fuego-magico']);

    // Si el sonido falla / lanza error, la animación no se rompe
    const throwingLayer = new EffectAttacksLayer(true, () => {
      throw new Error('SFX missing');
    });
    expect(() => {
      throwingLayer.trigger(evBox);
      throwingLayer.tick(1000 + evBox.durationMs + 10);
    }).not.toThrow();

    // Ningún sonido ni animación se persiste en GameState
    expect(useGameStore.getState().game.entities).toHaveLength(0);
  });
});
