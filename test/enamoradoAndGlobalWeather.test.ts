import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STATUS_DESCRIPTIONS,
  DEFAULT_STATUS_TYPES,
  type Entity
} from '../src/types/entity';
import type { WeatherType } from '../src/types/game';
import { STATUS_ABBREVIATIONS, STATUS_COLORS } from '../src/pixi/layers/TokensLayer';
import {
  extractActiveAnimatedStatus,
  resolveAnimatedStatusKind,
  StatusEffectsLayer
} from '../src/pixi/layers/StatusEffectsLayer';
import {
  buildWeatherPresetConfig,
  computeWeatherParticleCount,
  normalizeWeatherConfig,
  WEATHER_PRESETS
} from '../src/modules/weather/weatherConfig';
import { WeatherLayer } from '../src/pixi/layers/WeatherLayer';
import { normalizeGameState } from '../src/modules/persistence/normalizer';
import { filterStateForRemote } from '../src/modules/online/onlineRoomManager';
import { useGameStore } from '../src/stores/useGameStore';

describe('Mejoras del máster — Estado Enamorado y Clima global del mapa', () => {
  // ── 1. Estado "Enamorado" ─────────────────────────────────────────────────
  it('Enamorado aparece en DEFAULT_STATUS_TYPES en orden alfabético con su descripción, píldora rosa y corazón', () => {
    const idxDormido = DEFAULT_STATUS_TYPES.indexOf('Dormido');
    const idxEnamorado = DEFAULT_STATUS_TYPES.indexOf('Enamorado');
    const idxEnsordecido = DEFAULT_STATUS_TYPES.indexOf('Ensordecido');

    expect(idxEnamorado).toBeGreaterThan(-1);
    expect(idxDormido).toBeLessThan(idxEnamorado);
    expect(idxEnamorado).toBeLessThan(idxEnsordecido);

    expect(DEFAULT_STATUS_DESCRIPTIONS.Enamorado).toBe(
      'Solo tiene ojos para su amor: no puede atacarle y le sigue si puede'
    );
    expect(STATUS_COLORS.Enamorado).toBe(0xec4899);
    expect(STATUS_ABBREVIATIONS.Enamorado).toContain('♥');
  });

  it('Enamorado tiene animación registrada en StatusEffectsLayer, emite corazones y respeta la regla del último estado', () => {
    expect(resolveAnimatedStatusKind('Enamorado')).toBe('love');
    expect(resolveAnimatedStatusKind('enamorada')).toBe('love');

    const token: Entity = {
      id: 'tok_love_1',
      type: 'token',
      name: 'Bardo',
      side: 'jugador',
      x: 200,
      y: 200,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      locked: false,
      statuses: [
        { id: 'st_burn', type: 'Quemado', turnsRemaining: 2, visibleToPlayers: true },
        { id: 'st_love', type: 'Enamorado', turnsRemaining: 3, visibleToPlayers: true }
      ]
    };

    // Solo anima el último estado añadido ('love')
    expect(extractActiveAnimatedStatus(token, false)).toBe('love');

    const layer = new StatusEffectsLayer(true);
    layer.setSettings(true, 'medium');
    layer.sync([token], [], false, false, 70, null, null);
    for (let i = 0; i < 60; i++) {
      layer.tick(0.05, null);
    }
    expect(layer.getTokenParticleCount(token.id)).toBeGreaterThanOrEqual(2);

    // Sincronización a remotos: el estado Enamorado viaja en la ficha
    const remoteState = filterStateForRemote({
      ...useGameStore.getState().game,
      entities: [token]
    });
    const remoteTok = remoteState.entities.find((e) => e.id === token.id);
    expect(remoteTok?.statuses?.some((s) => s.type === 'Enamorado')).toBe(true);
  });

  // ── 2. Clima global del mapa ──────────────────────────────────────────────
  it('cada uno de los 9 tipos de clima crea su emisor y genera partículas en WeatherLayer', () => {
    const allNine: Exclude<WeatherType, 'none'>[] = [
      'rain',
      'storm',
      'snow',
      'snowstorm',
      'blizzard',
      'sandstorm',
      'volcano',
      'fog',
      'hail'
    ];
    expect(WEATHER_PRESETS.map((p) => p.type)).toEqual(allNine);

    const layer = new WeatherLayer();
    const camera = { x: 0, y: 0, zoom: 1 };

    for (const type of allNine) {
      const cfg = buildWeatherPresetConfig(type);
      layer.update(cfg, camera, 1280, 720, 0.016);
      const dbg = layer.getDebugState();
      expect(dbg.activeType).toBe(type);
      expect(dbg.visible).toBe(true);
      expect(dbg.particleCount).toBeGreaterThan(0);
    }
  });

  it('intensidad 0 no genera partículas y la opacidad se aplica correctamente', () => {
    const layer = new WeatherLayer();
    const camera = { x: 0, y: 0, zoom: 1 };

    // Intensidad 0 -> 0 partículas y capa oculta
    const zeroIntensity = normalizeWeatherConfig({
      type: 'rain',
      intensity: 0,
      opacity: 80,
      speed: 1,
      windDirection: 100
    });
    expect(computeWeatherParticleCount('rain', 0, 'high')).toBe(0);
    layer.update(zeroIntensity, camera, 1280, 720, 0.016);
    expect(layer.getDebugState().particleCount).toBe(0);
    expect(layer.getDebugState().visible).toBe(false);

    // Opacidad al 40 % -> se aplica exactamente 0.4
    const halfOpacity = normalizeWeatherConfig({
      type: 'snow',
      intensity: 60,
      opacity: 40,
      speed: 1,
      windDirection: 95
    });
    layer.update(halfOpacity, camera, 1280, 720, 0.016);
    expect(layer.getDebugState().visible).toBe(true);
    expect(layer.getDebugState().effectiveOpacity).toBeCloseTo(0.4, 3);

    // Tope de partículas reducido en nivel de rendimiento bajo
    const highCount = computeWeatherParticleCount('storm', 100, 'high');
    const lowCount = computeWeatherParticleCount('storm', 100, 'low');
    expect(lowCount).toBeLessThan(highCount);

    // Interruptor local del máster oculta la capa sin alterar la configuración
    layer.setLocalEnabled(false);
    layer.update(halfOpacity, camera, 1280, 720, 0.016);
    expect(layer.getDebugState().visible).toBe(false);
    expect(layer.getDebugState().particleCount).toBe(0);
  });

  it('el clima se sincroniza a los remotos con filterStateForRemote', () => {
    const stormCfg = buildWeatherPresetConfig('storm');
    stormCfg.intensity = 75;
    stormCfg.opacity = 65;
    stormCfg.windDirection = 135;

    const remoteState = filterStateForRemote({
      ...useGameStore.getState().game,
      weather: stormCfg
    });

    expect(remoteState.weather.type).toBe('storm');
    expect(remoteState.weather.intensity).toBe(75);
    expect(remoteState.weather.opacity).toBe(65);
    expect(remoteState.weather.windDirection).toBe(135);
  });

  it('retrocompatibilidad: una partida antigua con rain activo carga como Lluvia (type: rain)', () => {
    const legacyGame = {
      ...useGameStore.getState().game,
      weather: {
        rain: { enabled: true, intensity: 0.7, direction: 110 },
        snow: { enabled: false, intensity: 0 },
        wind: { enabled: false, intensity: 0, direction: 0 }
      }
    };

    const normalized = normalizeGameState(legacyGame as any);
    expect(normalized.weather.type).toBe('rain');
    expect(normalized.weather.intensity).toBe(70);
    expect(normalized.weather.windDirection).toBe(110);
    expect(normalized.weather.rain.enabled).toBe(true);
  });
});
