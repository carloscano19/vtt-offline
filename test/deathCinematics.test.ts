import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const savedGamesTable = new Map<string, any>();
const gamesTable = new Map<string, any>();

vi.mock('../src/modules/supabase/supabaseClient', () => {
  return {
    isSupabaseConfigured: () => true,
    supabase: {
      auth: {
        getSession: () => Promise.resolve({ data: { session: null }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } })
      },
      from: (table: string) => {
        if (table === 'saved_games') {
          return {
            select: () => ({
              eq: (_col: string, val: any) => ({
                maybeSingle: () => {
                  const found = savedGamesTable.get(val);
                  return Promise.resolve({ data: found ? structuredClone(found) : null, error: null });
                }
              })
            }),
            upsert: (payload: any) => {
              const existing = savedGamesTable.get(payload.id) || {};
              savedGamesTable.set(payload.id, structuredClone({ ...existing, ...payload }));
              return Promise.resolve({ data: payload, error: null });
            },
            update: (payload: any) => ({
              eq: (_col: string, val: any) => {
                const existing = savedGamesTable.get(val);
                if (existing) {
                  savedGamesTable.set(val, structuredClone({ ...existing, ...payload }));
                }
                return Promise.resolve({ error: null });
              }
            })
          };
        }
        if (table === 'games') {
          return {
            select: () => ({
              eq: (_col: string, val: any) => ({
                maybeSingle: () => {
                  const found = gamesTable.get(val);
                  return Promise.resolve({ data: found ? structuredClone(found) : null, error: null });
                }
              })
            }),
            upsert: (payload: any) => {
              gamesTable.set(payload.id, structuredClone(payload));
              return Promise.resolve({ error: null });
            }
          };
        }
        return {};
      }
    }
  };
});

import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { db } from '../src/db/dexie';
import { useGameStore } from '../src/stores/useGameStore';
import { Entity } from '../src/types/entity';
import { DeathCinematicType } from '../src/types/game';
import { DEATH_CINEMATICS, DEATH_CINEMATIC_MAP, cancelAllPendingDeathFinalizers } from '../src/modules/combat/deathCinematics';
import {
  ACCENT_COLORS,
  DeathCinematicsLayer,
  MAX_IMPACT_FLASH_DURATION_SEC,
  MAX_PARTICLES_PER_DEATH,
  MAX_SCREEN_FLASH_ALPHA,
  MAX_SCREEN_FLASH_DURATION_SEC,
  MAX_TOTAL_ACTIVE_PARTICLES,
  buildDeathParticles,
  computeCameraShakeOffset,
  computeDeathTimeScale,
  computeGlowLocalFilterArea,
  computeParticleFadeAlpha,
  getDeathPhaseMetrics,
  getLightningBoltFlashState,
  shouldEnableHeavyFilters,
  shouldUseShockwaveForDeath,
  stepDeathParticlePhysics
} from '../src/pixi/layers/DeathCinematicsLayer';
import { Graphics } from 'pixi.js';
import { computeViewportWorldFilterArea } from '../src/pixi/PixiRenderer';
import { TokensLayer } from '../src/pixi/layers/TokensLayer';
import { filterStateForPlayers } from '../src/modules/sync/syncChannel';
import { filterStateForRemote } from '../src/modules/online/onlineRoomManager';
import { normalizeGameState } from '../src/modules/persistence/normalizer';
import { saveAutoSaveToDb, saveGameToDb } from '../src/modules/persistence/saveManager';
import { saveGameToCloudSaved } from '../src/modules/persistence/cloudSavedGames';
import { cloudGameSync } from '../src/modules/persistence/cloudGameSync';
import { exportVttSave, importVttSave } from '../src/modules/persistence/exporter';
import { authManager } from '../src/modules/auth/authManager';

function makeEnemy(overrides: Partial<Entity> = {}): Entity {
  return {
    id: 'enemy_goblin_1',
    type: 'token',
    name: 'Goblin Arquero',
    x: 350,
    y: 280,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    side: 'enemigo',
    ...overrides
  };
}

describe('Bloque 7 — Cinemáticas de muerte y rastro en el suelo', () => {
  beforeEach(async () => {
    vi.useRealTimers();
    cancelAllPendingDeathFinalizers();
    savedGamesTable.clear();
    gamesTable.clear();
    await db.savedGames.clear();
    await db.autoSave.clear();
    useGameStore.getState().resetGame();
    vi.spyOn(authManager, 'isAuthenticated').mockReturnValue(true);
    vi.spyOn(authManager, 'getUser').mockReturnValue({ id: 'user_master_1', email: 'gm@test.local' } as any);
  });

  afterEach(() => {
    cancelAllPendingDeathFinalizers();
    vi.useRealTimers();
  });

  it('1. Ciclo de vida completo de las 9 cinemáticas en DeathCinematicsLayer (creación, desvanecimiento y limpieza sin fugas)', () => {
    const types: DeathCinematicType[] = [
      'blood_explosion',
      'bone_explosion',
      'turn_to_dust',
      'incinerate',
      'spectral_fade',
      'freeze_shatter',
      'lightning_strike',
      'acid_dissolve',
      'void_consume'
    ];
    expect(DEATH_CINEMATICS.map((c) => c.type)).toEqual(types);

    const layer = new DeathCinematicsLayer(true);
    const tokensLayer = new TokensLayer(true);

    for (const type of types) {
      const tokenId = `enemy_${type}`;
      useGameStore.getState().addEntity(makeEnemy({ id: tokenId, name: `Enemigo ${type}` }));
      useGameStore.setState({ past: [], future: [] });
      const beforeUpdatedAt = useGameStore.getState().game.updatedAt;

      const ev = useGameStore.getState().triggerDeathAnimation(tokenId, type, { durationMs: 1200 });
      expect(ev).not.toBeNull();
      expect(ev?.type).toBe(type);
      expect(ev?.x).toBe(350);
      expect(ev?.y).toBe(280);
      // Disparar la animación no ensucia el historial ni updatedAt
      expect(useGameStore.getState().canUndo()).toBe(false);
      expect(useGameStore.getState().game.updatedAt).toBe(beforeUpdatedAt);

      layer.sync(useGameStore.getState().game.deathAnimations ?? [], false);
      expect(layer.getActiveCount()).toBe(1);
      expect(layer.children.length).toBe(1);

      // Avanzar a mitad de la animación y comprobar que sigue activa
      layer.tick(0.5, tokensLayer);
      expect(layer.getActiveCount()).toBe(1);

      // Avanzar más allá de durationMs: se limpia automáticamente sin fugas
      layer.tick(0.1, tokensLayer);
      for (let i = 0; i < 10; i++) {
        layer.tick(0.1, tokensLayer);
      }
      expect(layer.getActiveCount()).toBe(0);
      expect(layer.children.length).toBe(0);

      // Expirar evento en store
      useGameStore.getState().pruneExpiredDeathAnimations(ev!.startedAt + ev!.durationMs + 300);
    }

    expect(useGameStore.getState().game.deathAnimations).toEqual([]);
  });

  it('2. Solo el máster elimina el token al finalizar (con rastro en zIndex 5) y un solo Ctrl+Z revierte ambos', () => {
    vi.useFakeTimers();
    useGameStore.getState().addEntity(makeEnemy());
    useGameStore.setState({ past: [], future: [] });

    const ev = useGameStore.getState().killTokenWithCinematic('enemy_goblin_1', 'blood_explosion', {
      removeToken: true,
      leaveDecal: true,
      soundEnabled: false
    });
    expect(ev).not.toBeNull();
    // Mientras dura la animación, el token sigue existiendo y el evento está activo
    expect(useGameStore.getState().game.entities.some((e) => e.id === 'enemy_goblin_1')).toBe(true);
    expect(useGameStore.getState().game.deathAnimations?.length).toBe(1);

    // Avanzar el temporizador hasta que termine la cinemática
    vi.advanceTimersByTime(ev!.durationMs + 20);

    const afterKill = useGameStore.getState().game;
    expect(afterKill.deathAnimations).toEqual([]);
    expect(afterKill.entities.some((e) => e.id === 'enemy_goblin_1')).toBe(false);

    // Se creó el rastro en el suelo en zIndex 5 (debajo de tokens en zIndex 10)
    const decal = afterKill.entities.find((e) => e.type === 'effect' && e.effect?.preset === 'death_blood_pool');
    expect(decal).toBeDefined();
    expect(decal?.zIndex).toBe(5);
    expect(decal?.x).toBe(350);
    expect(decal?.y).toBe(280);

    // Un solo Deshacer (Ctrl+Z) devuelve el token y quita el rastro del suelo
    expect(useGameStore.getState().canUndo()).toBe(true);
    useGameStore.getState().undo();
    const afterUndo = useGameStore.getState().game;
    expect(afterUndo.entities.some((e) => e.id === 'enemy_goblin_1')).toBe(true);
    expect(afterUndo.entities.some((e) => e.effect?.preset === 'death_blood_pool')).toBe(false);
  });

  it('3. Si removeToken=false, oculta el token a jugadores en lugar de borrarlo (también reversible con Undo)', () => {
    vi.useFakeTimers();
    useGameStore.getState().addEntity(makeEnemy({ id: 'boss_1', visibleToPlayers: true }));
    useGameStore.setState({ past: [], future: [] });

    const ev = useGameStore.getState().killTokenWithCinematic('boss_1', 'spectral_fade', {
      removeToken: false,
      leaveDecal: false,
      soundEnabled: false
    });
    vi.advanceTimersByTime(ev!.durationMs + 20);

    const boss = useGameStore.getState().game.entities.find((e) => e.id === 'boss_1');
    expect(boss).toBeDefined();
    expect(boss?.visibleToPlayers).toBe(false);
    expect(useGameStore.getState().game.entities.length).toBe(1);

    useGameStore.getState().undo();
    const restored = useGameStore.getState().game.entities.find((e) => e.id === 'boss_1');
    expect(restored?.visibleToPlayers).toBe(true);
  });

  it('4. La tele y los jugadores remotos solo reproducen la animación: nunca borran tokens y filtran animaciones de tokens ocultos', () => {
    useGameStore.getState().addEntity(makeEnemy({ id: 'visible_orc', visibleToPlayers: true }));
    useGameStore.getState().addEntity(makeEnemy({ id: 'hidden_assassin', visibleToPlayers: false }));

    useGameStore.getState().triggerDeathAnimation('visible_orc', 'bone_explosion', { durationMs: 1000 });
    useGameStore.getState().triggerDeathAnimation('hidden_assassin', 'turn_to_dust', { durationMs: 1000 });

    const masterState = useGameStore.getState().game;
    const tvState = filterStateForPlayers(masterState);
    const remoteState = filterStateForRemote(masterState);

    // Solo la animación del enemigo visible llega a TV y remotos
    expect(tvState.deathAnimations?.length).toBe(1);
    expect(tvState.deathAnimations?.[0].entityId).toBe('visible_orc');
    expect(remoteState.deathAnimations?.length).toBe(1);
    expect(remoteState.deathAnimations?.[0].entityId).toBe('visible_orc');

    // En la TV / jugador remoto (isMaster=false), reproducir la animación hasta el final NO borra ningún token
    const tvLayer = new DeathCinematicsLayer(false);
    const entitiesBefore = useGameStore.getState().game.entities.map((e) => e.id);
    tvLayer.sync(tvState.deathAnimations ?? [], false);
    expect(tvLayer.getActiveCount()).toBe(1);

    for (let i = 0; i < 15; i++) {
      tvLayer.tick(0.1);
    }
    expect(tvLayer.getActiveCount()).toBe(0);
    expect(useGameStore.getState().game.entities.map((e) => e.id)).toEqual(entitiesBefore);
  });

  it('5. deathAnimations es temporal: NO se guarda en Dexie, ni en saved_games, ni en games, ni en .vttsave / .vtt, y closeBoard limpia todo', async () => {
    useGameStore.getState().addEntity(makeEnemy());
    const ev = useGameStore.getState().triggerDeathAnimation('enemy_goblin_1', 'incinerate', {
      durationMs: 1450
    });
    expect(ev).not.toBeNull();

    const stateWithAnim = {
      ...useGameStore.getState().game,
      cloudSavedId: 'cloud_game_death_1',
      cloudSavedName: 'Mazmorra',
      cloudSavedOwner: 'Carlos'
    };
    expect(stateWithAnim.deathAnimations?.length).toBe(1);

    // 1. Dexie savedGames y autoSave
    await saveGameToDb(stateWithAnim);
    await saveAutoSaveToDb(stateWithAnim);
    const storedSaved = await db.savedGames.get(stateWithAnim.id);
    const storedAuto = await db.autoSave.get('current');
    expect((storedSaved?.data as any)?.deathAnimations).toBeUndefined();
    expect((storedAuto?.data as any)?.deathAnimations).toBeUndefined();

    // 2. Supabase saved_games y games
    const res = await saveGameToCloudSaved({
      id: 'cloud_game_death_1',
      name: 'Mazmorra',
      owner: 'Carlos',
      game: stateWithAnim
    });
    expect(res.success).toBe(true);
    expect(savedGamesTable.get('cloud_game_death_1')?.data?.deathAnimations).toBeUndefined();

    await cloudGameSync.saveGameToCloud(stateWithAnim, { explicit: true });
    expect(gamesTable.get('default')?.state?.deathAnimations).toBeUndefined();
    expect(savedGamesTable.get('cloud_game_death_1')?.data?.deathAnimations).toBeUndefined();

    // 3. Archivo .vttsave / .vtt
    const blob = await exportVttSave(stateWithAnim);
    const buffer = await blob.arrayBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const exportedJson = JSON.parse(await zip.file('game.json')!.async('text'));
    expect(exportedJson.deathAnimations).toBeUndefined();

    // Aunque un archivo trajera deathAnimations inyectado, importVttSave lo descarta
    zip.file(
      'game.json',
      JSON.stringify({
        ...exportedJson,
        deathAnimations: stateWithAnim.deathAnimations
      })
    );
    const tampered = await zip.generateAsync({ type: 'arraybuffer' });
    const imported = await importVttSave(tampered);
    expect(imported.deathAnimations).toBeUndefined();

    // 4. closeBoard limpia deathAnimations
    await cloudGameSync.closeBoard();
    expect(useGameStore.getState().game.deathAnimations).toEqual([]);

    // 5. resetGame cancela cualquier temporizador pendiente del máster para no afectar al nuevo tablero
    vi.useFakeTimers();
    useGameStore.getState().addEntity(makeEnemy({ id: 'old_board_enemy' }));
    useGameStore.getState().killTokenWithCinematic('old_board_enemy', 'incinerate', {
      removeToken: true,
      leaveDecal: true,
      soundEnabled: false
    });
    useGameStore.getState().resetGame();
    vi.advanceTimersByTime(3000);
    expect(useGameStore.getState().game.entities).toEqual([]);
    expect(useGameStore.getState().game.deathAnimations).toEqual([]);
  });

  it('5. Tres fases (~2.5 s), partículas abundantes con modo aditivo (glow) y temblor de cámara opcional', () => {
    for (const meta of DEATH_CINEMATICS) {
      expect(meta.durationMs).toBeGreaterThanOrEqual(2400);
      expect(meta.durationMs).toBeLessThanOrEqual(2700);

      const durSec = meta.durationMs / 1000;
      const mAnticip = getDeathPhaseMetrics(0.15, durSec);
      expect(mAnticip.phase).toBe('anticipation');
      expect(mAnticip.anticipationDuration).toBeGreaterThanOrEqual(0.35);
      expect(mAnticip.anticipationDuration).toBeLessThanOrEqual(0.45);

      const mImpact = getDeathPhaseMetrics(0.65, durSec);
      expect(mImpact.phase).toBe('impact');

      const mFinale = getDeathPhaseMetrics(durSec - 0.3, durSec);
      expect(mFinale.phase).toBe('finale');
      expect(mFinale.finaleDuration).toBeGreaterThanOrEqual(0.95);

      const particles = buildDeathParticles({
        id: `test_${meta.type}`,
        entityId: 'e1',
        x: 100,
        y: 100,
        radius: 40,
        type: meta.type,
        startedAt: Date.now(),
        durationMs: meta.durationMs
      });
      expect(particles.length).toBeGreaterThanOrEqual(100);
      expect(particles.some((p) => p.additive)).toBe(true);
    }

    // Temblor de cámara activo en impacto y completamente apagado con cameraShake: false
    const shakeOn = computeCameraShakeOffset('incinerate', 0.05, true);
    expect(Math.hypot(shakeOn.x, shakeOn.y)).toBeGreaterThan(1);
    const shakeOff = computeCameraShakeOffset('incinerate', 0.05, false);
    expect(shakeOff).toEqual({ x: 0, y: 0 });
    expect(computeCameraShakeOffset('incinerate', -0.1, true)).toEqual({ x: 0, y: 0 });

    // Capa de glow aditivo ('add') y getCameraShakeOffset en DeathCinematicsLayer
    const layer = new DeathCinematicsLayer(false); // vista TV
    const now = Date.now();
    layer.sync(
      [
        {
          id: 'tv_shake_1',
          entityId: 'enemy_1',
          x: 200,
          y: 200,
          radius: 40,
          type: 'blood_explosion',
          startedAt: now - 450, // justo en impacto
          durationMs: 2500,
          visibleToPlayers: true,
          cameraShake: true
        }
      ],
      false
    );
    const rootChild = layer.children[0] as any;
    expect(rootChild.children.some((c: any) => c.blendMode === 'add')).toBe(true);
    const liveShake = layer.getCameraShakeOffset();
    expect(Math.hypot(liveShake.x, liveShake.y)).toBeGreaterThan(0.5);

    // Con cameraShake: false el temblor es exactamente 0 también en TV
    layer.clearAll();
    layer.sync(
      [
        {
          id: 'tv_shake_off',
          entityId: 'enemy_2',
          x: 200,
          y: 200,
          radius: 40,
          type: 'blood_explosion',
          startedAt: now - 450,
          durationMs: 2500,
          visibleToPlayers: true,
          cameraShake: false
        }
      ],
      false
    );
      expect(layer.getCameraShakeOffset()).toEqual({ x: 0, y: 0 });
  });

  it('6. Muertes épicas: ShockwaveFilter, Bloom, luz dinámica (~0.3 s), cámara lenta (~0.25 s), tope de partículas, auto-degradación <30 fps y pixi-filters fijado', () => {
    // 1. Verificar pixi-filters fijado a versión exacta en package.json (sin ^ ni ~)
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
    expect(pkg.dependencies['pixi-filters']).toMatch(/^\d+\.\d+\.\d+$/);

    // 2. Cámara lenta de ~0.25 s justo en el impacto
    expect(computeDeathTimeScale(-0.1)).toBe(1);
    expect(computeDeathTimeScale(0.08)).toBeLessThan(0.4);
    expect(computeDeathTimeScale(0.2)).toBeLessThan(0.4);
    expect(computeDeathTimeScale(0.5)).toBe(1);

    // 3. Shockwave (escala 2-3 casillas), luz dinámica efímera y flash/viñeta en pantalla
    const layer = new DeathCinematicsLayer(true);
    const now = Date.now();
    layer.sync(
      [
        {
          id: 'epic_lightning',
          entityId: 'enemy_boss',
          x: 420,
          y: 350,
          radius: 42,
          type: 'lightning_strike',
          startedAt: now - 480, // en ventana de impacto (~0.08s tras anticipación)
          durationMs: 2500,
          visibleToPlayers: true,
          cameraShake: true
        }
      ],
      false
    );

    const waves = layer.getActiveShockwaves();
    expect(waves.length).toBe(1);
    expect(waves[0].worldRadius).toBeGreaterThanOrEqual(140); // 2+ casillas

    const deathLights = layer.getActiveDeathLights(70);
    expect(deathLights.length).toBe(1);
    expect(deathLights[0].color).toBe(ACCENT_COLORS.lightning_strike.lightHex);
    expect(deathLights[0].totalRangePx).toBeGreaterThanOrEqual(180);

    const flash = layer.getScreenFlashState();
    expect(flash).not.toBeNull();
    expect(flash!.flashAlpha).toBeGreaterThan(0);
    expect(flash!.vignetteAlpha).toBeGreaterThan(0);

    // 4. Tope global de partículas al morir múltiples enemigos simultáneamente
    for (let i = 0; i < 4; i++) {
      layer.sync(
        [
          {
            id: `multi_death_${i}`,
            entityId: `e_${i}`,
            x: 100 + i * 70,
            y: 200,
            radius: 38,
            type: 'freeze_shatter',
            startedAt: now - 450,
            durationMs: 2600,
            visibleToPlayers: true
          }
        ],
        false
      );
    }
    expect(layer.getTotalParticleCount()).toBeLessThanOrEqual(MAX_TOTAL_ACTIVE_PARTICLES + 64);

    // 5. Auto-degradación si baja de 30 fps: desactiva ShockwaveFilter y Bloom automáticamente
    expect(shouldEnableHeavyFilters(60)).toBe(true);
    expect(shouldEnableHeavyFilters(24)).toBe(false);
    for (let i = 0; i < 25; i++) {
      layer.tick(0.05, null); // 20 fps sostenidos
    }
    expect(layer.areHeavyFiltersEnabled()).toBe(false);
    expect(layer.getActiveShockwaves()).toEqual([]);

    const firstRoot = layer.children[0] as any;
    const glowChild = firstRoot?.children?.[2];
    expect(glowChild?.filters == null || glowChild?.filters?.length === 0).toBe(true);
    layer.clearAll();
  });

  it('7. Parte A: filterArea de glowGfx en coordenadas LOCALES centradas (sin recorte comecocos) y rayo visible ~0,3 s antes del impacto con 3 destellos', () => {
    // 1. Verificar filterArea centrado simétricamente en (0, 0) para todas las cinemáticas
    const allTypes: DeathCinematicType[] = [
      'blood_explosion',
      'bone_explosion',
      'turn_to_dust',
      'incinerate',
      'spectral_fade',
      'freeze_shatter',
      'lightning_strike',
      'acid_dissolve',
      'void_consume'
    ];
    for (const t of allTypes) {
      const rect = computeGlowLocalFilterArea(t, 40);
      expect(rect.x).toBeLessThan(0);
      expect(rect.y).toBeLessThan(0);
      expect(rect.x + rect.width / 2).toBeCloseTo(0, 5);
      if (t === 'lightning_strike') {
        // Debe cubrir el rayo completo que baja desde arriba (~3.35 * blastR)
        expect(rect.y).toBeLessThan(-280);
      } else {
        expect(rect.y + rect.height / 2).toBeCloseTo(0, 5);
      }
    }

    // 2. Comprobar que tras sync() y tick() con viewportContext desplazado, glowGfx.filterArea sigue centrado en (0, 0) local
    const layer = new DeathCinematicsLayer(true);
    layer.sync(
      [
        {
          id: 'centered_bloom_test',
          entityId: 'enemy_1',
          x: 640,
          y: 420,
          radius: 40,
          type: 'incinerate',
          startedAt: Date.now() - 80, // fase de anticipación
          durationMs: 2500,
          visibleToPlayers: true
        }
      ],
      false
    );
    layer.tick(0.016, null, { worldX: 300, worldY: 200, zoom: 1.4, screenW: 1280, screenH: 720 });
    const root = layer.children[0] as any;
    const glowGfx = root?.children?.[2];
    expect(glowGfx?.filterArea).toBeDefined();
    expect(glowGfx.filterArea.x).toBeLessThan(0);
    expect(glowGfx.filterArea.y).toBeLessThan(0);
    expect(glowGfx.filterArea.x + glowGfx.filterArea.width / 2).toBeCloseTo(0, 5);
    expect(glowGfx.filterArea.y + glowGfx.filterArea.height / 2).toBeCloseTo(0, 5);
    layer.clearAll();

    // 3. "Fulminado por un rayo": 3 destellos visibles empezando ~0,3 s antes del impacto
    const dur = 2.55;
    const { anticipationDuration } = getDeathPhaseMetrics(0, dur);
    // ~0.35 s antes del impacto: todavía no ha empezado el rayo
    expect(getLightningBoltFlashState(anticipationDuration - 0.36, dur).visible).toBe(false);
    // Destello 1 (~0.29 s antes del impacto)
    const f1 = getLightningBoltFlashState(anticipationDuration - 0.29, dur);
    expect(f1.visible).toBe(true);
    expect(f1.flashNumber).toBe(1);
    expect(f1.variantIndex).toBe(0);
    // Pausa entre destello 1 y 2
    expect(getLightningBoltFlashState(anticipationDuration - 0.205, dur).visible).toBe(false);
    // Destello 2 (~0.15 s antes del impacto)
    const f2 = getLightningBoltFlashState(anticipationDuration - 0.15, dur);
    expect(f2.visible).toBe(true);
    expect(f2.flashNumber).toBe(2);
    expect(f2.variantIndex).toBe(1);
    // Pausa entre destello 2 y 3
    expect(getLightningBoltFlashState(anticipationDuration - 0.085, dur).visible).toBe(false);
    // Destello 3 (descarga principal justo antes y durante el impacto)
    const f3Pre = getLightningBoltFlashState(anticipationDuration - 0.04, dur);
    expect(f3Pre.visible).toBe(true);
    expect(f3Pre.flashNumber).toBe(3);
    expect(f3Pre.variantIndex).toBe(2);
    const f3Imp = getLightningBoltFlashState(anticipationDuration + 0.05, dur);
    expect(f3Imp.visible).toBe(true);
    expect(f3Imp.flashNumber).toBe(3);
    // Tras 0.5 s del impacto el rayo ya se apaga
    expect(getLightningBoltFlashState(anticipationDuration + 0.55, dur).visible).toBe(false);
  });

  it('8. Shockwave cubre todo el viewport (sin apagar el mapa fuera del radio) y flash/viñeta suaves (<=0,15 alpha, <=150 ms) en máster y tele', () => {
    // 1. Verificar que computeViewportWorldFilterArea cubre exactamente todo el viewport [0..screenW, 0..screenH]
    const worldX = -250;
    const worldY = 140;
    const zoom = 1.6;
    const screenW = 1440;
    const screenH = 900;
    const rect = computeViewportWorldFilterArea(worldX, worldY, zoom, screenW, screenH);
    // Transformar esquinas de mundo a pantalla: screen = worldOffset + world * zoom
    expect(worldX + rect.x * zoom).toBeCloseTo(0, 5);
    expect(worldY + rect.y * zoom).toBeCloseTo(0, 5);
    expect(worldX + (rect.x + rect.width) * zoom).toBeCloseTo(screenW, 5);
    expect(worldY + (rect.y + rect.height) * zoom).toBeCloseTo(screenH, 5);

    // 2. Verificar flash y viñeta suaves (alpha <= 0.15 y duración <= 150 ms) en máster y tele
    for (const isMaster of [true, false]) {
      const layer = new DeathCinematicsLayer(isMaster);
      const now = Date.now();
      const durMs = 2500;
      const { anticipationDuration } = getDeathPhaseMetrics(0, durMs / 1000);
      const impactStartMs = Math.round(anticipationDuration * 1000);

      // Justo al impactar (+30 ms): flash suave <= 0.15
      layer.sync(
        [
          {
            id: `soft_flash_${isMaster ? 'm' : 'tv'}`,
            entityId: 'enemy_1',
            x: 500,
            y: 400,
            radius: 40,
            type: 'lightning_strike',
            startedAt: now - (impactStartMs + 30),
            durationMs: durMs,
            visibleToPlayers: true
          }
        ],
        false
      );
      const flashStart = layer.getScreenFlashState();
      expect(flashStart).not.toBeNull();
      expect(flashStart!.flashAlpha).toBeLessThanOrEqual(MAX_SCREEN_FLASH_ALPHA);
      expect(flashStart!.vignetteAlpha).toBeLessThanOrEqual(MAX_SCREEN_FLASH_ALPHA);
      expect(MAX_SCREEN_FLASH_DURATION_SEC).toBeLessThanOrEqual(0.15);

      // A los 170 ms tras el impacto (> 150 ms), el flash/viñeta ya desapareció por completo
      layer.tick(0.07, null);
      layer.tick(0.07, null);
      expect(layer.getScreenFlashState()).toBeNull();
      layer.clearAll();
    }
  });

  it('9. Realismo sin círculos/anillo en anticipación, destello suave <0,15 s, física con rebote, pool de sprites, tope de partículas y Shockwave selectivo', () => {
    // 1. La anticipación ya NO dibuja el anillo/halo común ni círculos/elipses crecientes en ninguno de los tipos
    const allTypes: DeathCinematicType[] = [
      'blood_explosion',
      'bone_explosion',
      'turn_to_dust',
      'incinerate',
      'spectral_fade',
      'freeze_shatter',
      'lightning_strike',
      'acid_dissolve',
      'void_consume'
    ];
    const circleSpy = vi.spyOn(Graphics.prototype, 'circle');
    const ellipseSpy = vi.spyOn(Graphics.prototype, 'ellipse');
    try {
      for (const type of allTypes) {
        circleSpy.mockClear();
        ellipseSpy.mockClear();
        const layer = new DeathCinematicsLayer(true);
        const now = Date.now();
        layer.sync(
          [
            {
              id: `antic_check_${type}`,
              entityId: 'enemy_1',
              x: 200,
              y: 200,
              radius: 40,
              type,
              startedAt: now - 120, // en mitad de la fase de anticipación (~0.12 s < 0.4 s)
              durationMs: 2500,
              visibleToPlayers: true
            }
          ],
          false
        );
        layer.tick(0.05, null);
        expect(circleSpy).not.toHaveBeenCalled();
        expect(ellipseSpy).not.toHaveBeenCalled();
        layer.clearAll();
      }
    } finally {
      circleSpy.mockRestore();
      ellipseSpy.mockRestore();
    }

    // Confirmar en código que el antiguo anillo de carga y la doble onda de anillos no existen
    const layerSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/pixi/layers/DeathCinematicsLayer.ts'),
      'utf8'
    );
    expect(layerSrc).not.toContain('const chargeR =');
    expect(layerSrc).not.toContain('const ring1R =');
    expect(layerSrc).not.toContain('const ring2R =');

    // 2. Destello breve de impacto (< 0,15 s) usando sprite de degradado radial suave
    expect(MAX_IMPACT_FLASH_DURATION_SEC).toBeLessThan(0.15);
    const flashLayer = new DeathCinematicsLayer(true);
    const durMs = 2500;
    const { anticipationDuration } = getDeathPhaseMetrics(0, durMs / 1000);
    const impactMs = Math.round(anticipationDuration * 1000);
    flashLayer.sync(
      [
        {
          id: 'impact_flash_check',
          entityId: 'enemy_1',
          x: 300,
          y: 300,
          radius: 40,
          type: 'blood_explosion',
          startedAt: Date.now() - (impactMs + 30), // 30 ms tras el impacto
          durationMs: durMs,
          visibleToPlayers: true
        }
      ],
      false
    );
    const glowLayer = (flashLayer.children[0] as any).children[2];
    const impactFlashSprite = glowLayer.children[1]; // [0] glowGfx, [1] impactFlashSprite
    expect(impactFlashSprite.visible).toBe(true);
    // Avanzar 140 ms (total ~170 ms > 0.15 s): el destello ya debe estar apagado
    flashLayer.tick(0.07, null);
    flashLayer.tick(0.07, null);
    expect(impactFlashSprite.visible).toBe(false);
    flashLayer.clearAll();

    // 3. Tope estricto de partículas por muerte (incluso solicitando presupuesto mayor) y colores naturales de sangre
    for (const type of allTypes) {
      const capped = buildDeathParticles(
        {
          id: `cap_${type}`,
          entityId: 'e1',
          x: 0,
          y: 0,
          radius: 40,
          type,
          startedAt: Date.now(),
          durationMs: 2500
        },
        MAX_PARTICLES_PER_DEATH * 3
      );
      expect(capped.length).toBeLessThanOrEqual(MAX_PARTICLES_PER_DEATH);
      // Desvanecimiento escalonado: las partículas tienen distintos fadeStart y life
      const uniqueFadeStarts = new Set(capped.map((p) => Math.round(p.fadeStart * 100)));
      expect(uniqueFadeStarts.size).toBeGreaterThan(5);
    }

    // La sangre usa tonos rojo oscuro natural (no rojo saturado de dibujo animado)
    const bloodParticles = buildDeathParticles({
      id: 'blood_natural_palette',
      entityId: 'e1',
      x: 0,
      y: 0,
      radius: 40,
      type: 'blood_explosion',
      startedAt: Date.now(),
      durationMs: 2500
    });
    for (const p of bloodParticles) {
      const rChan = (p.color >> 16) & 0xff;
      const gChan = (p.color >> 8) & 0xff;
      expect(rChan).toBeLessThanOrEqual(0x90);
      expect(gChan).toBeLessThanOrEqual(0x28);
    }

    // 4. Física real: gravedad, rozamiento, giro, rebote en el suelo y desvanecimiento progresivo
    const boneParticles = buildDeathParticles({
      id: 'physics_bone_test',
      entityId: 'e1',
      x: 0,
      y: 0,
      radius: 40,
      type: 'bone_explosion',
      startedAt: Date.now(),
      durationMs: 2500
    });
    const bouncingBone = boneParticles.find((p) => p.kind === 'bone' && p.bouncesRemaining >= 2)!;
    expect(bouncingBone).toBeDefined();
    const initialSpeed = Math.hypot(bouncingBone.vx, bouncingBone.vy);
    const initialAngle = bouncingBone.angle;
    for (let step = 0; step < 90; step++) {
      stepDeathParticlePhysics(bouncingBone, 1 / 60);
      expect(bouncingBone.z).toBeGreaterThanOrEqual(0);
    }
    expect(bouncingBone.bounceCount).toBeGreaterThanOrEqual(1);
    expect(Math.hypot(bouncingBone.vx, bouncingBone.vy)).toBeLessThan(initialSpeed);
    expect(bouncingBone.angle).not.toBe(initialAngle);
    expect(computeParticleFadeAlpha(bouncingBone, bouncingBone.life * 0.2)).toBeGreaterThan(
      computeParticleFadeAlpha(bouncingBone, bouncingBone.life * 0.92)
    );

    // 5. Reutilización de sprites en pool entre muertes
    const poolLayer = new DeathCinematicsLayer(true);
    poolLayer.sync(
      [
        {
          id: 'pool_death_1',
          entityId: 'e1',
          x: 100,
          y: 100,
          radius: 38,
          type: 'blood_explosion',
          startedAt: Date.now(),
          durationMs: 600,
          visibleToPlayers: true
        }
      ],
      false
    );
    expect(poolLayer.getPooledSpriteCount()).toBe(0);
    for (let i = 0; i < 10; i++) {
      poolLayer.tick(0.08, null);
    }
    expect(poolLayer.getActiveCount()).toBe(0);
    const pooledAfterFirst = poolLayer.getPooledSpriteCount();
    expect(pooledAfterFirst).toBeGreaterThan(50);

    // Una segunda muerte reutiliza los sprites del pool en lugar de crearlos de cero
    poolLayer.sync(
      [
        {
          id: 'pool_death_2',
          entityId: 'e2',
          x: 200,
          y: 200,
          radius: 38,
          type: 'freeze_shatter',
          startedAt: Date.now(),
          durationMs: 600,
          visibleToPlayers: true
        }
      ],
      false
    );
    expect(poolLayer.getPooledSpriteCount()).toBeLessThan(pooledAfterFirst);
    poolLayer.clearAll();

    // 6. ShockwaveFilter solo en rayo y vacío (y desactivado bajo 30 FPS)
    expect(shouldUseShockwaveForDeath('lightning_strike')).toBe(true);
    expect(shouldUseShockwaveForDeath('void_consume')).toBe(true);
    expect(shouldUseShockwaveForDeath('blood_explosion')).toBe(false);
    expect(shouldUseShockwaveForDeath('bone_explosion')).toBe(false);
    expect(shouldUseShockwaveForDeath('turn_to_dust')).toBe(false);
    expect(shouldUseShockwaveForDeath('incinerate')).toBe(false);
    expect(shouldUseShockwaveForDeath('spectral_fade')).toBe(false);
    expect(shouldUseShockwaveForDeath('freeze_shatter')).toBe(false);
    expect(shouldUseShockwaveForDeath('acid_dissolve')).toBe(false);

    const swLayer = new DeathCinematicsLayer(true);
    swLayer.sync(
      [
        {
          id: 'sw_blood',
          entityId: 'e_blood',
          x: 100,
          y: 100,
          radius: 40,
          type: 'blood_explosion',
          startedAt: Date.now() - (impactMs + 50),
          durationMs: durMs,
          visibleToPlayers: true
        },
        {
          id: 'sw_void',
          entityId: 'e_void',
          x: 200,
          y: 200,
          radius: 40,
          type: 'void_consume',
          startedAt: Date.now() - (impactMs + 50),
          durationMs: durMs,
          visibleToPlayers: true
        }
      ],
      false
    );
    const activeWaves = swLayer.getActiveShockwaves();
    expect(activeWaves.map((w) => w.id)).toEqual(['sw_void']);

    // Auto-degradación < 30 FPS apaga también esa shockwave y el bloom
    for (let i = 0; i < 25; i++) {
      swLayer.tick(0.05, null);
    }
    expect(swLayer.areHeavyFiltersEnabled()).toBe(false);
    expect(swLayer.getActiveShockwaves()).toEqual([]);
    swLayer.clearAll();
  });

  it('TV (?window=players): todos los 9 tipos de DEATH_CINEMATIC_MAP sobreviven a normalizeGameState y renderizan sprites visibles (alpha > 0) en isMaster=false e isMaster=true', () => {
    const allTypes = Object.keys(DEATH_CINEMATIC_MAP) as DeathCinematicType[];
    expect(allTypes).toHaveLength(9);

    for (const type of allTypes) {
      const meta = DEATH_CINEMATIC_MAP[type];
      const now = Date.now();
      const rawEvent = {
        id: `tv_death_${type}`,
        entityId: `tok_${type}`,
        x: 320,
        y: 240,
        radius: 38,
        type,
        startedAt: now,
        durationMs: meta.durationMs,
        visibleToPlayers: true,
        leaveDecal: true,
        cameraShake: true
      };

      // Simular la recepción en la ventana de la tele: filterStateForPlayers + PlayersApp setGame -> normalizeGameState
      const filteredForTv = filterStateForPlayers({
        ...useGameStore.getState().game,
        deathAnimations: [rawEvent]
      });
      const normalized = normalizeGameState(filteredForTv);
      expect(
        normalized.deathAnimations?.map((ev) => ev.type),
        `normalizeGameState no debe descartar el tipo "${type}"`
      ).toContain(type);

      // Comprobar en DeathCinematicsLayer con isMaster=false (TV) y con isMaster=true (máster)
      for (const isMaster of [false, true]) {
        const layer = new DeathCinematicsLayer(isMaster);
        expect(() => layer.sync(normalized.deathAnimations ?? [], false)).not.toThrow();
        expect(layer.getActiveCount(), `instancia activa para ${type} (isMaster=${isMaster})`).toBe(1);

        // Avanzar ~0.55 s para entrar de lleno en la fase de impacto
        for (let i = 0; i < 11; i++) {
          expect(() => layer.tick(0.05, null)).not.toThrow();
        }
        expect(layer.getActiveCount()).toBe(1);
        expect(layer.getTotalParticleCount()).toBeGreaterThan(0);

        // Verificar que hay sprites visibles (visible === true && alpha > 0) en baseLayer o glowLayer
        const root = layer.children[0] as any;
        const baseLayer = root.children[1] as any;
        const glowLayer = root.children[2] as any;
        const allSprites = [...(baseLayer?.children ?? []), ...(glowLayer?.children ?? [])].filter(
          (c: any) => c && typeof c.alpha === 'number' && 'texture' in c
        );
        const visibleSprites = allSprites.filter((sp: any) => sp.visible && sp.alpha > 0);
        expect(
          visibleSprites.length,
          `debe haber sprites visibles con alpha > 0 para ${type} (isMaster=${isMaster})`
        ).toBeGreaterThan(0);

        layer.clearAll();
      }
    }
  });
});
