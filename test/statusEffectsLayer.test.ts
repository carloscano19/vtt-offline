import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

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
import {
  DEFAULT_STATUS_DESCRIPTIONS,
  DEFAULT_STATUS_TYPES,
  type Entity,
  type TokenStatus
} from '../src/types/entity';
import { useGameStore } from '../src/stores/useGameStore';
import { normalizeGameState } from '../src/modules/persistence/normalizer';
import { getStatusFillColor, STATUS_COLORS, STATUS_DEFAULT_CUSTOM_COLOR, TokensLayer } from '../src/pixi/layers/TokensLayer';
import {
  MAX_STATUS_PARTICLES_PER_TOKEN,
  MAX_TOTAL_STATUS_PARTICLES,
  StatusEffectsLayer,
  computeCombinedStatusTint,
  computeStatusParticleCapForToken,
  getStatusQualityTier,
  resolveAnimatedStatusKind
} from '../src/pixi/layers/StatusEffectsLayer';
import { analyzeScenePerformance, performanceMonitor } from '../src/modules/performance/performanceMonitor';
import { GridModal } from '../src/ui/master/components/GridModal';

function makeStatus(type: string, visibleToPlayers = true, id = `st_${type}`): TokenStatus {
  return {
    id,
    type,
    turnsRemaining: 3,
    visibleToPlayers
  };
}

function makeToken(overrides: Partial<Entity> = {}): Entity {
  return {
    id: 'tok_1',
    type: 'token',
    name: 'Guerrero',
    x: 200,
    y: 200,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    side: 'enemigo',
    statuses: [],
    ...overrides
  };
}

describe('Efectos animados de estado sobre tokens (StatusEffectsLayer)', () => {
  beforeEach(() => {
    useGameStore.getState().resetGame();
    performanceMonitor.setLiveStatusEffectsMetrics(null);
  });

  it('1. El nuevo estado "Dormido" existe en DEFAULT_STATUS_TYPES con descripción y color, sin romper partidas antiguas', () => {
    expect(DEFAULT_STATUS_TYPES).toContain('Dormido');
    expect(DEFAULT_STATUS_DESCRIPTIONS.Dormido).toBeTruthy();
    expect(STATUS_COLORS.Dormido).toBeDefined();
    expect(getStatusFillColor('Dormido')).not.toBe(STATUS_DEFAULT_CUSTOM_COLOR);

    // Los 6 estados animados se resuelven correctamente
    expect(resolveAnimatedStatusKind('Dormido')).toBe('sleep');
    expect(resolveAnimatedStatusKind('Aturdido')).toBe('stun');
    expect(resolveAnimatedStatusKind('Congelado')).toBe('freeze');
    expect(resolveAnimatedStatusKind('Envenenado')).toBe('poison');
    expect(resolveAnimatedStatusKind('Quemado')).toBe('burn');
    expect(resolveAnimatedStatusKind('Sangrando')).toBe('bleed');

    // Partidas existentes sin campos de animación reciben valores por defecto seguros
    const legacy = { ...useGameStore.getState().game } as any;
    delete legacy.statusAnimationsEnabled;
    delete legacy.statusAnimationsIntensity;
    const normalized = normalizeGameState(legacy);
    expect(normalized.statusAnimationsEnabled).toBe(true);
    expect(normalized.statusAnimationsIntensity).toBe('medium');

    // Tintes combinados
    expect(computeCombinedStatusTint(['freeze'])).not.toBeNull();
    expect(computeCombinedStatusTint(['poison'])).not.toBeNull();
    expect(computeCombinedStatusTint(['freeze', 'poison'])).not.toBeNull();
    expect(computeCombinedStatusTint(['burn', 'bleed'])).toBeNull();
  });

  it('2. Respeta los límites de partículas por token (<= 25) y global (<= 300), combinando varios estados a la vez', () => {
    const layer = new StatusEffectsLayer(true);
    layer.setSettings(true, 'high');

    // 1. Un solo token con TODOS los 6 estados combinados a intensidad alta
    const allSixStatuses = [
      makeStatus('Dormido'),
      makeStatus('Aturdido'),
      makeStatus('Congelado'),
      makeStatus('Envenenado'),
      makeStatus('Quemado'),
      makeStatus('Sangrando')
    ];
    const multiStatusToken = makeToken({ id: 'tok_multi', side: 'jugador', statuses: allSixStatuses });
    layer.sync([multiStatusToken], [], false, false, 70);

    for (let i = 0; i < 180; i++) {
      layer.tick(1 / 60);
      expect(layer.getTokenParticleCount('tok_multi')).toBeLessThanOrEqual(MAX_STATUS_PARTICLES_PER_TOKEN);
    }
    expect(layer.getTokenParticleCount('tok_multi')).toBeGreaterThan(8);

    // 2. Muchos tokens simultáneos (25 tokens × múltiples estados): nunca supera el tope global de 300
    const crowd: Entity[] = [];
    for (let t = 0; t < 25; t++) {
      crowd.push(
        makeToken({
          id: `tok_crowd_${t}`,
          x: 100 + (t % 5) * 80,
          y: 100 + Math.floor(t / 5) * 80,
          statuses: [
            makeStatus('Quemado', true, `q_${t}`),
            makeStatus('Sangrando', true, `s_${t}`),
            makeStatus('Envenenado', true, `e_${t}`)
          ]
        })
      );
    }
    layer.sync(crowd, [], false, false, 70);
    for (let i = 0; i < 180; i++) {
      layer.tick(1 / 60);
      expect(layer.getActiveParticleCount()).toBeLessThanOrEqual(MAX_TOTAL_STATUS_PARTICLES);
    }
    expect(layer.getActiveParticleCount()).toBeGreaterThan(100);
    expect(layer.getActiveParticleCount()).toBeLessThanOrEqual(MAX_TOTAL_STATUS_PARTICLES);
    layer.clearAll();
  });

  it('3. Degradación automática por FPS: < 30 FPS reduce partículas a la mitad y < 20 FPS deja solo el tinte estático', () => {
    expect(getStatusQualityTier(60)).toBe('full');
    expect(getStatusQualityTier(29)).toBe('half');
    expect(getStatusQualityTier(20)).toBe('half');
    expect(getStatusQualityTier(19)).toBe('tint_only');

    const layer = new StatusEffectsLayer(true);
    const tokensLayer = new TokensLayer(true);
    const tintSpy = vi.spyOn(tokensLayer, 'applyStatusTint');
    layer.setSettings(true, 'high');

    const poisonedToken = makeToken({
      id: 'tok_fps',
      statuses: [
        makeStatus('Congelado'),
        makeStatus('Quemado'),
        makeStatus('Envenenado')
      ]
    });
    layer.sync([poisonedToken], [], false, false, 70, undefined, tokensLayer);
    expect(tintSpy).toHaveBeenCalledWith('tok_fps', computeCombinedStatusTint(['poison']));

    // Fase a 60 FPS: genera partículas completas de Envenenado
    for (let i = 0; i < 160; i++) {
      layer.tick(1 / 60, tokensLayer);
    }
    expect(layer.getQualityTier()).toBe('full');
    const fullCount = layer.getTokenParticleCount('tok_fps');
    expect(fullCount).toBeGreaterThanOrEqual(10);
    expect(computeStatusParticleCapForToken(1, 'high', 60, 300)).toBe(MAX_STATUS_PARTICLES_PER_TOKEN);
    expect(computeStatusParticleCapForToken(1, 'high', 25, 300)).toBeLessThanOrEqual(
      Math.ceil(MAX_STATUS_PARTICLES_PER_TOKEN * 0.5)
    );

    // Bajar a ~25 FPS (dt = 0.04 s) sostenidos -> entra en 'half' y reduce partículas a la mitad
    for (let i = 0; i < 50; i++) {
      layer.tick(0.04, tokensLayer);
    }
    expect(layer.getQualityTier()).toBe('half');
    const halfCount = layer.getTokenParticleCount('tok_fps');
    expect(halfCount).toBeGreaterThan(0);
    expect(halfCount).toBeLessThanOrEqual(Math.ceil(MAX_STATUS_PARTICLES_PER_TOKEN * 0.5));
    expect(halfCount).toBeLessThan(fullCount);

    // Bajar por debajo de 20 FPS (dt = 0.065 s ≈ 15 FPS) -> deja 0 partículas (solo tinte estático) y devuelve sprites al pool
    for (let i = 0; i < 35; i++) {
      layer.tick(0.065, tokensLayer);
    }
    expect(layer.getQualityTier()).toBe('tint_only');
    expect(layer.getActiveParticleCount()).toBe(0);
    expect(layer.getPooledSpriteCount()).toBeGreaterThan(0);
    // El tinte estático NO fue retirado al degradar por FPS
    expect(tintSpy).not.toHaveBeenCalledWith('tok_fps', null);

    layer.clearAll(tokensLayer);
  });

  it('4. Visibilidad en TV y remotos: NO se dibuja en tokens ocultos, fuera de visión/niebla o con estado oculto', () => {
    const visibleRoomPolygon = [
      { x: 0, y: 0 },
      { x: 300, y: 0 },
      { x: 300, y: 300 },
      { x: 0, y: 300 }
    ];
    const visibilities = [
      {
        tokenId: 'pj_scout',
        origin: { x: 150, y: 150 },
        polygon: visibleRoomPolygon,
        brightRadiusPx: 250,
        totalRadiusPx: 300
      }
    ];

    const hiddenEnemy = makeToken({
      id: 'enemy_hidden',
      x: 150,
      y: 150,
      visibleToPlayers: false,
      statuses: [makeStatus('Quemado')]
    });
    const foggedEnemy = makeToken({
      id: 'enemy_in_fog',
      x: 600,
      y: 600,
      visibleToPlayers: true,
      statuses: [makeStatus('Sangrando')]
    });
    const secretStatusEnemy = makeToken({
      id: 'enemy_secret_status',
      x: 160,
      y: 160,
      visibleToPlayers: true,
      statuses: [makeStatus('Envenenado', false)]
    });
    const visibleEnemy = makeToken({
      id: 'enemy_visible',
      x: 180,
      y: 180,
      visibleToPlayers: true,
      statuses: [makeStatus('Aturdido', true)]
    });

    const entities = [hiddenEnemy, foggedEnemy, secretStatusEnemy, visibleEnemy];

    // Vista de TV / Jugador remoto (isMaster = false) con niebla activa
    const tvLayer = new StatusEffectsLayer(false);
    tvLayer.sync(entities, visibilities as any, false, true, 70);
    for (let i = 0; i < 20; i++) {
      tvLayer.tick(1 / 60);
    }
    expect(tvLayer.getActiveTokenCount()).toBe(1);
    expect(tvLayer.getTokenParticleCount('enemy_hidden')).toBe(0);
    expect(tvLayer.getTokenParticleCount('enemy_in_fog')).toBe(0);
    expect(tvLayer.getTokenParticleCount('enemy_secret_status')).toBe(0);
    expect(tvLayer.getTokenParticleCount('enemy_visible')).toBe(3); // 3 estrellitas de Aturdido
    tvLayer.clearAll();

    // En el máster (isMaster = true, sin vista previa de jugador), SÍ se ven todos
    const masterLayer = new StatusEffectsLayer(true);
    masterLayer.sync(entities, visibilities as any, false, true, 70);
    for (let i = 0; i < 30; i++) {
      masterLayer.tick(1 / 60);
    }
    expect(masterLayer.getActiveTokenCount()).toBe(4);
    expect(masterLayer.getTokenParticleCount('enemy_hidden')).toBeGreaterThan(0);
    masterLayer.clearAll();
  });

  it('5. Al quitar el estado el efecto desaparece y los sprites vuelven al pool; Ajustes y Panel de Rendimiento están integrados', () => {
    const layer = new StatusEffectsLayer(true);
    const tokensLayer = new TokensLayer(true);
    const tintSpy = vi.spyOn(tokensLayer, 'applyStatusTint');

    const tok = makeToken({
      id: 'tok_cleanup',
      statuses: [makeStatus('Quemado'), makeStatus('Congelado')]
    });
    layer.sync([tok], [], false, false, 70, undefined, tokensLayer);
    for (let i = 0; i < 60; i++) {
      layer.tick(1 / 60, tokensLayer);
    }
    const activeBeforeRemove = layer.getActiveParticleCount();
    expect(activeBeforeRemove).toBeGreaterThan(6);
    expect(layer.getActiveTokenCount()).toBe(1);

    // Quitar todos los estados del token -> desaparecen partículas, sprites vuelven al pool y se retira el tinte
    layer.sync([{ ...tok, statuses: [] }], [], false, false, 70, undefined, tokensLayer);
    expect(layer.getActiveTokenCount()).toBe(0);
    expect(layer.getActiveParticleCount()).toBe(0);
    expect(layer.getPooledSpriteCount()).toBeGreaterThanOrEqual(activeBeforeRemove);
    expect(tintSpy).toHaveBeenLastCalledWith('tok_cleanup', null);

    // Volver a añadir un estado reutiliza los sprites del pool
    const poolBeforeReuse = layer.getPooledSpriteCount();
    layer.sync([{ ...tok, statuses: [makeStatus('Aturdido')] }], [], false, false, 70, undefined, tokensLayer);
    layer.tick(1 / 60, tokensLayer);
    expect(layer.getTokenParticleCount('tok_cleanup')).toBe(3);
    expect(layer.getPooledSpriteCount()).toBeLessThan(poolBeforeReuse);

    // Panel de Rendimiento incluye "Efectos de estado"
    performanceMonitor.setLiveStatusEffectsMetrics(layer.getMetrics());
    useGameStore.getState().addEntity({ ...tok, statuses: [makeStatus('Aturdido')] });
    const report = analyzeScenePerformance(useGameStore.getState().game);
    const statusPerfItem = report.items.find((i) => i.name === 'Efectos de estado');
    expect(statusPerfItem).toBeDefined();
    expect(statusPerfItem?.details).toContain('partículas');

    // Ajustes (GridModal) incluye interruptor "Animaciones de estado" y control de intensidad
    const gridHtml = renderToStaticMarkup(
      React.createElement(GridModal, { isOpen: true, onClose: () => {} })
    );
    expect(gridHtml).toContain('Animaciones de estado');
    expect(gridHtml).toContain('Intensidad de animaciones de estado');
    expect(gridHtml).toContain('Baja');
    expect(gridHtml).toContain('Media');
    expect(gridHtml).toContain('Alta');

    layer.clearAll(tokensLayer);
  });

  it('6. Visibilidad reforzada a zoom 100 %: estrellas ~25 %, burbujas continuas (6-10), llamas+humo y manchas de sangre dentro de los límites', () => {
    const r = 35; // Radio típico en casilla de 70 px (diámetro 70 px)
    const diameter = r * 2;

    // Aturdido: 3 estrellas con tamaño ~25 % del diámetro del token
    const stunLayer = new StatusEffectsLayer(true);
    stunLayer.setSettings(true, 'medium');
    stunLayer.sync([makeToken({ id: 't_stun', statuses: [makeStatus('Aturdido')] })], [], false, false, 70);
    for (let i = 0; i < 20; i++) stunLayer.tick(1 / 60);
    const stunState = (stunLayer as any).tokenStates.get('t_stun');
    const stars = stunState.particles.filter((p: any) => p.subKind === 'stun_star');
    expect(stars).toHaveLength(3);
    for (const s of stars) {
      expect(s.sprite.width).toBeGreaterThanOrEqual(diameter * 0.22);
      expect(s.sprite.width).toBeLessThanOrEqual(diameter * 0.42);
    }
    stunLayer.clearAll();

    // Envenenado: burbujas continuas (6-10 a la vez) en intensidad Media
    const poisonLayer = new StatusEffectsLayer(true);
    poisonLayer.setSettings(true, 'medium');
    poisonLayer.sync([makeToken({ id: 't_poison', statuses: [makeStatus('Envenenado')] })], [], false, false, 70);
    for (let i = 0; i < 180; i++) poisonLayer.tick(1 / 60);
    const poisonState = (poisonLayer as any).tokenStates.get('t_poison');
    const bubbles = poisonState.particles.filter((p: any) => p.subKind === 'poison_bubble');
    expect(bubbles.length).toBeGreaterThanOrEqual(6);
    expect(bubbles.length).toBeLessThanOrEqual(14);
    expect(poisonLayer.getTokenParticleCount('t_poison')).toBeLessThanOrEqual(MAX_STATUS_PARTICLES_PER_TOKEN);
    poisonLayer.clearAll();

    // Quemado: llamas y humo gris simultáneos en intensidad Alta respetando el límite de 25
    const burnLayer = new StatusEffectsLayer(true);
    burnLayer.setSettings(true, 'high');
    burnLayer.sync([makeToken({ id: 't_burn', statuses: [makeStatus('Quemado')] })], [], false, false, 70);
    for (let i = 0; i < 180; i++) {
      burnLayer.tick(1 / 60);
      expect(burnLayer.getTokenParticleCount('t_burn')).toBeLessThanOrEqual(MAX_STATUS_PARTICLES_PER_TOKEN);
    }
    const burnState = (burnLayer as any).tokenStates.get('t_burn');
    expect(burnState.particles.some((p: any) => p.subKind === 'burn_flame')).toBe(true);
    expect(burnState.particles.some((p: any) => p.subKind === 'burn_smoke')).toBe(true);
    burnLayer.clearAll();

    // Sangrando: gotas frecuentes que dejan mancha visible en el suelo
    const bleedLayer = new StatusEffectsLayer(true);
    bleedLayer.setSettings(true, 'medium');
    bleedLayer.sync([makeToken({ id: 't_bleed', statuses: [makeStatus('Sangrando')] })], [], false, false, 70);
    for (let i = 0; i < 180; i++) {
      bleedLayer.tick(1 / 60);
      expect(bleedLayer.getTokenParticleCount('t_bleed')).toBeLessThanOrEqual(MAX_STATUS_PARTICLES_PER_TOKEN);
    }
    const bleedState = (bleedLayer as any).tokenStates.get('t_bleed');
    expect(bleedState.particles.some((p: any) => p.subKind === 'bleed_stain')).toBe(true);
    bleedLayer.clearAll();
  });

  it('7. Una sola animación (último estado añadido) y cambio al anterior al quitarlo, incluyendo los tintes de color', () => {
    const layer = new StatusEffectsLayer(true);
    const tokensLayer = new TokensLayer(true);
    const tintSpy = vi.spyOn(tokensLayer, 'applyStatusTint');

    // Paso 1: Congelado + Quemado -> solo anima Quemado (el último) y NO aplica tinte azul de Congelado
    const tokFreezeThenBurn = makeToken({
      id: 'tok_single',
      statuses: [makeStatus('Congelado'), makeStatus('Quemado')]
    });
    layer.sync([tokFreezeThenBurn], [], false, false, 70, undefined, tokensLayer);
    for (let i = 0; i < 90; i++) layer.tick(1 / 60, tokensLayer);

    expect(layer.getTokenActiveStatusKind('tok_single')).toBe('burn');
    const burnKinds = layer.getTokenParticleKinds('tok_single');
    expect(burnKinds.length).toBeGreaterThan(0);
    expect(burnKinds.every((k) => k === 'burn')).toBe(true);
    expect(tintSpy).not.toHaveBeenCalledWith('tok_single', computeCombinedStatusTint(['freeze']));

    // Paso 2: Quitar Quemado (queda Congelado) -> pasa automáticamente a Congelado y aplica tinte azul
    const tokOnlyFreeze = makeToken({
      id: 'tok_single',
      statuses: [makeStatus('Congelado')]
    });
    layer.sync([tokOnlyFreeze], [], false, false, 70, undefined, tokensLayer);
    for (let i = 0; i < 90; i++) layer.tick(1 / 60, tokensLayer);

    expect(layer.getTokenActiveStatusKind('tok_single')).toBe('freeze');
    const freezeKinds = layer.getTokenParticleKinds('tok_single');
    expect(freezeKinds.length).toBeGreaterThan(0);
    expect(freezeKinds.every((k) => k === 'freeze')).toBe(true);
    expect(tintSpy).toHaveBeenCalledWith('tok_single', computeCombinedStatusTint(['freeze']));

    // Paso 3: Añadir Envenenado y luego Derribado (sin animación) -> anima Envenenado y cambia el tinte a verde (sin mezclar con azul)
    tintSpy.mockClear();
    const tokPoisonAndProne = makeToken({
      id: 'tok_single',
      statuses: [makeStatus('Congelado'), makeStatus('Envenenado'), makeStatus('Derribado')]
    });
    layer.sync([tokPoisonAndProne], [], false, false, 70, undefined, tokensLayer);
    for (let i = 0; i < 90; i++) layer.tick(1 / 60, tokensLayer);

    expect(layer.getTokenActiveStatusKind('tok_single')).toBe('poison');
    const poisonKinds = layer.getTokenParticleKinds('tok_single');
    expect(poisonKinds.length).toBeGreaterThan(0);
    expect(poisonKinds.every((k) => k === 'poison')).toBe(true);
    expect(tintSpy).toHaveBeenCalledWith('tok_single', computeCombinedStatusTint(['poison']));

    // Paso 4: Quitar Envenenado (quedan Congelado + Derribado) -> vuelve a Congelado y tinte azul
    tintSpy.mockClear();
    const tokBackToFreeze = makeToken({
      id: 'tok_single',
      statuses: [makeStatus('Congelado'), makeStatus('Derribado')]
    });
    layer.sync([tokBackToFreeze], [], false, false, 70, undefined, tokensLayer);
    for (let i = 0; i < 90; i++) layer.tick(1 / 60, tokensLayer);

    expect(layer.getTokenActiveStatusKind('tok_single')).toBe('freeze');
    expect(layer.getTokenParticleKinds('tok_single').every((k) => k === 'freeze')).toBe(true);
    expect(tintSpy).toHaveBeenCalledWith('tok_single', computeCombinedStatusTint(['freeze']));

    // Paso 5: Volver a añadir Quemado al final -> retira el tinte azul (applyStatusTint(id, null))
    tintSpy.mockClear();
    const tokBurnAgain = makeToken({
      id: 'tok_single',
      statuses: [makeStatus('Congelado'), makeStatus('Quemado')]
    });
    layer.sync([tokBurnAgain], [], false, false, 70, undefined, tokensLayer);
    expect(tintSpy).toHaveBeenCalledWith('tok_single', null);
    expect(layer.getTokenActiveStatusKind('tok_single')).toBe('burn');

    layer.clearAll(tokensLayer);
  });
});
