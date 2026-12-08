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

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import JSZip from 'jszip';
import type { Entity } from '../src/types/entity';
import type { ResolveAttackOutput } from '../src/modules/dtp/dtpCalculator';
import { useGameStore } from '../src/stores/useGameStore';
import { useUIStore } from '../src/stores/useUIStore';
import { normalizeGameState } from '../src/modules/persistence/normalizer';
import { saveAutoSaveToDb, saveGameToDb } from '../src/modules/persistence/saveManager';
import { exportVttSave } from '../src/modules/persistence/exporter';
import { db } from '../src/db/dexie';
import { syncChannel } from '../src/modules/sync/syncChannel';
import { onlineRoomManager } from '../src/modules/online/onlineRoomManager';
import {
  ATTACK_ANIMATION_TYPES,
  ATTACK_SPELL_VARIANTS,
  attackAnimationBus,
  createAttackAnimationEvent,
  getAttackAnimationDurationMs,
  getAttackAnimationSoundPlan,
  inferAttackAnimationFromTable,
  inferAttackOutcomeFromResult,
  inferSpellVariantFromHint,
  resolveAttackVisibilityMode
} from '../src/modules/combat/attackAnimations';
import { triggerAttackAnimation } from '../src/modules/combat/attackAnimationDispatcher';
import {
  AttackAnimationsLayer,
  MAX_ATTACK_PARTICLES,
  MAX_ATTACK_PARTICLES_PER_ANIM
} from '../src/pixi/layers/AttackAnimationsLayer';
import { TokensLayer } from '../src/pixi/layers/TokensLayer';
import { CombatSfxBar } from '../src/ui/master/components/dtp/CombatSfxBar';
import { DtpCalculatorModal } from '../src/ui/master/components/dtp/DtpCalculatorModal';
import { GridModal } from '../src/ui/master/components/GridModal';

function makeToken(overrides: Partial<Entity> = {}): Entity {
  return {
    id: overrides.id ?? 'tok_1',
    type: 'token',
    name: overrides.name ?? 'Token',
    x: overrides.x ?? 100,
    y: overrides.y ?? 100,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    side: 'jugador',
    statuses: [],
    ...overrides
  };
}

function makeAttackResult(overrides: Partial<ResolveAttackOutput> = {}): ResolveAttackOutput {
  return {
    type: 'hit',
    diceTotal: 78,
    parts: [],
    bonusTotal: 35,
    magicBonus: 0,
    finalRoll: 113,
    displayBonus: 35,
    penaltyTotal: 0,
    armorKey: 'cuero',
    armorName: 'Cuero',
    tableKey: 'wat1',
    meta: {} as any,
    pv: 14,
    crit: null,
    critMod: null,
    critTables: ['tajo'],
    critTypeLabel: 'Tajo',
    isMagic: false,
    isDirectTotal: false,
    pifiaTable: 'empunada',
    ...overrides
  };
}

describe('Animaciones de ataque con sonido sincronizado', () => {
  beforeEach(async () => {
    await db.savedGames.clear();
    await db.autoSave.clear();
    useGameStore.getState().resetGame();
    useUIStore.getState().setDtpCalculatorModalOpen(false);
    useUIStore.getState().restoreDtpCalculatorModal();
    useUIStore.getState().cancelAttackAnimTargeting();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('1. Nunca se lanza automáticamente al calcular o renderizar; muestra el botón "⚔️ Animar ataque", atajo A y menú contextual "Atacar a…"', () => {
    const busSpy = vi.fn();
    const unsub = attackAnimationBus.subscribe(busSpy);
    const tvSpy = vi.spyOn(syncChannel, 'sendAttackAnimation');

    const attacker = makeToken({ id: 'hero_1', name: 'Guerrero', x: 100, y: 100 });
    const defender = makeToken({ id: 'orc_1', name: 'Orco', x: 240, y: 100, side: 'enemigo' });
    const res = makeAttackResult({ pv: 16, crit: 'B', tableKey: 'wat1' });

    const htmlWithResult = renderToStaticMarkup(
      React.createElement(CombatSfxBar, {
        attackResult: res,
        largeMode: false,
        attacker,
        defender,
        tableKey: 'wat1'
      })
    );
    expect(htmlWithResult).toContain('⚔️ Animar ataque');
    expect(htmlWithResult).toContain('Tipo de animación de ataque');
    expect(busSpy).not.toHaveBeenCalled();
    expect(tvSpy).not.toHaveBeenCalled();

    // Sin resultado, no aparece el botón de animar ataque
    const htmlNoResult = renderToStaticMarkup(
      React.createElement(CombatSfxBar, {
        attackResult: null,
        largeMode: true,
        attacker,
        defender,
        tableKey: 'wat1'
      })
    );
    expect(htmlNoResult).not.toContain('data-testid="animate-attack-btn"');

    // En modo hechizo aparece también el selector de color de hechizo
    const htmlSpell = renderToStaticMarkup(
      React.createElement(CombatSfxBar, {
        attackResult: makeAttackResult({ isMagic: true, tableKey: 'wsd', critTypeLabel: 'Fuego' }),
        largeMode: true,
        attacker,
        defender,
        tableKey: 'wsd'
      })
    );
    expect(htmlSpell).toContain('Color del hechizo');
    expect(htmlSpell).toContain('Fuego');
    expect(htmlSpell).toContain('Veneno');

    // Menú contextual de token en PixiCanvas incluye "Atacar a…" y atajo A en CombatSfxBar
    const canvasSrc = fs.readFileSync(path.join(process.cwd(), 'src/pixi/PixiCanvas.tsx'), 'utf8');
    expect(canvasSrc).toContain('Atacar a…');
    expect(canvasSrc).toContain('onContextMenu={handleContextMenu}');

    unsub();
  });

  it('2. Elección automática del tipo según la tabla de ataque y duraciones dentro de 0,6–1,5 s', () => {
    expect(inferAttackAnimationFromTable('wat1', false)).toBe('sword');
    expect(inferAttackAnimationFromTable('Filo', false)).toBe('sword');
    expect(inferAttackAnimationFromTable('wat2', false)).toBe('mace');
    expect(inferAttackAnimationFromTable('Contundente', false)).toBe('mace');
    expect(inferAttackAnimationFromTable('wat4', false)).toBe('arrow');
    expect(inferAttackAnimationFromTable('Arco largo', false)).toBe('arrow');
    expect(inferAttackAnimationFromTable('wat7', false)).toBe('fist');
    expect(inferAttackAnimationFromTable('Sin armas', false)).toBe('fist');
    expect(inferAttackAnimationFromTable('Pelea', false)).toBe('fist');
    expect(inferAttackAnimationFromTable('wsd', false)).toBe('spell');
    expect(inferAttackAnimationFromTable('wat1', true)).toBe('spell');

    expect(inferSpellVariantFromHint('Bola de fuego')).toBe('fire');
    expect(inferSpellVariantFromHint('Rayo de hielo')).toBe('ice');
    expect(inferSpellVariantFromHint('Relámpago')).toBe('lightning');
    expect(inferSpellVariantFromHint('Nube de veneno')).toBe('poison');
    expect(inferSpellVariantFromHint('Proyectil arcano')).toBe('arcane');

    expect(inferAttackOutcomeFromResult(makeAttackResult({ type: 'pifia', pv: 0, crit: null }))).toBe('miss');
    expect(inferAttackOutcomeFromResult(makeAttackResult({ type: 'fail', pv: 0, crit: null }))).toBe('miss');
    expect(inferAttackOutcomeFromResult(makeAttackResult({ type: 'hit', pv: 12, crit: null }))).toBe('hit');
    expect(inferAttackOutcomeFromResult(makeAttackResult({ type: 'hit', pv: 18, crit: 'C' }))).toBe('crit');

    for (const t of ATTACK_ANIMATION_TYPES) {
      for (const outcome of ['miss', 'hit', 'crit'] as const) {
        const dur = getAttackAnimationDurationMs(t.id, outcome);
        expect(dur).toBeGreaterThanOrEqual(600);
        expect(dur).toBeLessThanOrEqual(1500);
      }
    }
    expect(ATTACK_SPELL_VARIANTS).toHaveLength(5);
  });

  it('3. Variantes de fallo, impacto y crítico + sonido sincronizado al impacto + retroceso y reciclaje en pool', () => {
    const playedSounds: string[] = [];
    const layer = new AttackAnimationsLayer(true, (id) => playedSounds.push(id));
    const tokensLayer = new TokensLayer(true);
    const recoilSpy = vi.spyOn(tokensLayer, 'applyAttackRecoil');

    const attacker = makeToken({ id: 'a1', x: 100, y: 150 });
    const target = makeToken({ id: 't1', x: 320, y: 150, side: 'enemigo' });

    // a) FALLO con flecha: suena lanzamiento + fallo, SIN retroceso del objetivo
    playedSounds.length = 0;
    recoilSpy.mockClear();
    const missEv = createAttackAnimationEvent({
      attackerId: 'a1',
      targetId: 't1',
      type: 'arrow',
      outcome: 'miss'
    });
    expect(layer.trigger(missEv, [attacker, target], [], false, false, 70, undefined, tokensLayer)).toBe('full');
    expect(playedSounds).toEqual(['builtin:flecha']);

    for (let i = 0; i < 95; i++) layer.tick(1 / 60, tokensLayer);
    expect(playedSounds).toContain(getAttackAnimationSoundPlan('arrow', 'miss').impactSoundId);
    expect(recoilSpy).not.toHaveBeenCalled();
    expect(layer.getActiveAnimationCount()).toBe(0);
    expect(layer.getPooledSpriteCount()).toBeGreaterThan(0);

    // b) IMPACTO normal con espada: suena espada al impacto y aplica retroceso
    playedSounds.length = 0;
    recoilSpy.mockClear();
    const hitEv = createAttackAnimationEvent({
      attackerId: 'a1',
      targetId: 't1',
      type: 'sword',
      outcome: 'hit'
    });
    layer.trigger(hitEv, [attacker, target], [], false, false, 70, undefined, tokensLayer);
    expect(playedSounds).toHaveLength(0); // Aún no llegó al impacto
    for (let i = 0; i < 90; i++) layer.tick(1 / 60, tokensLayer);
    expect(playedSounds).toEqual(['builtin:espada-1']);
    expect(recoilSpy).toHaveBeenCalled();
    expect(layer.getActiveAnimationCount()).toBe(0);

    // c) CRÍTICO con hechizo de fuego: suena Momento épico y genera más partículas y temblor que un impacto normal
    playedSounds.length = 0;
    const critEv = createAttackAnimationEvent({
      attackerId: 'a1',
      targetId: 't1',
      type: 'spell',
      outcome: 'crit',
      spellVariant: 'fire'
    });
    layer.trigger(critEv, [attacker, target], [], false, false, 70, undefined, tokensLayer);
    let maxParticlesCrit = 0;
    let sawShake = false;
    for (let i = 0; i < 140; i++) {
      layer.tick(1 / 60, tokensLayer);
      maxParticlesCrit = Math.max(maxParticlesCrit, layer.getActiveParticleCount());
      const sh = layer.getCameraShakeOffset();
      if (Math.abs(sh.x) > 0.01 || Math.abs(sh.y) > 0.01) sawShake = true;
      expect(layer.getActiveParticleCount()).toBeLessThanOrEqual(MAX_ATTACK_PARTICLES);
    }
    expect(playedSounds).toContain('builtin:momento-hechizo-devastador');
    expect(maxParticlesCrit).toBeGreaterThan(10);
    expect(maxParticlesCrit).toBeLessThanOrEqual(MAX_ATTACK_PARTICLES_PER_ANIM);
    expect(sawShake).toBe(true);
    expect(layer.getActiveAnimationCount()).toBe(0);
  });

  it('4. La calculadora ampliada se oculta con fundido durante la animación sin desmontarse y vuelve intacta', () => {
    vi.useFakeTimers();

    useUIStore.getState().setDtpCalculatorModalOpen(true);
    expect(useUIStore.getState().dtpCalculatorModalOpen).toBe(true);
    expect(useUIStore.getState().dtpCalculatorModalTemporarilyHidden).toBe(false);

    // Ocultar temporalmente 950 ms (simula pulsar "Animar ataque" en la calculadora ampliada)
    useUIStore.getState().temporarilyHideDtpCalculatorModal(950);
    expect(useUIStore.getState().dtpCalculatorModalOpen).toBe(true);
    expect(useUIStore.getState().dtpCalculatorModalTemporarilyHidden).toBe(true);

    // El modal sigue montado en el DOM con opacity-0 y pointer-events-none (mantiene estado intacto)
    const hiddenHtml = renderToStaticMarkup(React.createElement(DtpCalculatorModal));
    expect(hiddenHtml).toContain('data-dtp-modal-temporarily-hidden="true"');
    expect(hiddenHtml).toContain('opacity-0');
    expect(hiddenHtml).toContain('Calculadora D100');

    // Al terminar el tiempo vuelve a mostrarse sola exactamente como estaba
    vi.advanceTimersByTime(960);
    expect(useUIStore.getState().dtpCalculatorModalOpen).toBe(true);
    expect(useUIStore.getState().dtpCalculatorModalTemporarilyHidden).toBe(false);

    const restoredHtml = renderToStaticMarkup(React.createElement(DtpCalculatorModal));
    expect(restoredHtml).toContain('data-dtp-modal-temporarily-hidden="false"');
    expect(restoredHtml).toContain('opacity-100');
  });

  it('5. El evento efímero llega a la TV y a los remotos SIN guardarse jamás en la partida', async () => {
    const localEvents: any[] = [];
    const unsubLocal = attackAnimationBus.subscribe((ev) => localEvents.push(ev));

    const postSpy = vi.spyOn(syncChannel as any, 'post').mockImplementation(() => {});
    const roomSent: any[] = [];
    vi.spyOn(onlineRoomManager, 'isRoomActive').mockReturnValue(true);
    const prevChannel = (onlineRoomManager as any).channel;
    const prevIsMaster = (onlineRoomManager as any).isMaster;
    (onlineRoomManager as any).channel = {
      send: async (envelope: any) => {
        roomSent.push(envelope.payload);
      }
    };
    (onlineRoomManager as any).isMaster = true;

    try {
      const beforeUpdatedAt = useGameStore.getState().game.updatedAt;
      const ev = triggerAttackAnimation({
        attackerId: 'hero_1',
        targetId: 'orc_1',
        type: 'mace',
        outcome: 'crit'
      });

      expect(ev).not.toBeNull();
      // 1. Llega localmente al máster
      expect(localEvents).toHaveLength(1);
      expect(localEvents[0].id).toBe(ev!.id);
      // 2. Se envía a la TV por syncChannel
      expect(postSpy).toHaveBeenCalledWith({ type: 'ATTACK_ANIMATION', event: ev });
      // 3. Se envía a los jugadores remotos por onlineRoomManager
      expect(roomSent).toHaveLength(1);
      expect(roomSent[0].type).toBe('ATTACK_ANIMATION');
      expect(roomSent[0].payload.id).toBe(ev!.id);

      // 4. Simular recepción en jugador remoto
      const receivedByRemote: any[] = [];
      const unsubRemote = onlineRoomManager.onAttackAnimation((e) => receivedByRemote.push(e));
      (onlineRoomManager as any).isMaster = false;
      await (onlineRoomManager as any).handleIncomingMessage(roomSent[0]);
      expect(receivedByRemote).toHaveLength(1);
      expect(receivedByRemote[0].id).toBe(ev!.id);
      unsubRemote();

      // 5. NO altera GameState ni se guarda en Dexie / .vttsave
      expect(useGameStore.getState().game.updatedAt).toBe(beforeUpdatedAt);
      const gameToSave = useGameStore.getState().game;
      await saveGameToDb(gameToSave);
      await saveAutoSaveToDb(gameToSave);
      const blob = await exportVttSave(gameToSave);
      const zip = await JSZip.loadAsync(await blob.arrayBuffer());
      const exportedJson = await zip.file('game.json')!.async('text');
      expect(exportedJson).not.toContain(ev!.id);
    } finally {
      unsubLocal();
      (onlineRoomManager as any).channel = prevChannel;
      (onlineRoomManager as any).isMaster = prevIsMaster;
    }
  });

  it('6. Visibilidad en TV y remotos: ambos visibles -> completa; atacante oculto -> solo impacto en objetivo; objetivo oculto/niebla -> nada', () => {
    const visibleRoom = [
      { x: 0, y: 0 },
      { x: 300, y: 0 },
      { x: 300, y: 300 },
      { x: 0, y: 300 }
    ];
    const visibilities = [
      {
        tokenId: 'pj_1',
        origin: { x: 150, y: 150 },
        polygon: visibleRoom,
        brightRadiusPx: 250,
        totalRadiusPx: 300
      }
    ];

    const visibleAttacker = makeToken({ id: 'att_vis', x: 120, y: 120, visibleToPlayers: true });
    const hiddenAttacker = makeToken({ id: 'att_hid', x: 120, y: 120, visibleToPlayers: false });
    const foggedAttacker = makeToken({ id: 'att_fog', x: 600, y: 600, visibleToPlayers: true, side: 'enemigo' });
    const visibleTarget = makeToken({ id: 'tgt_vis', x: 200, y: 150, visibleToPlayers: true, side: 'enemigo' });
    const hiddenTarget = makeToken({ id: 'tgt_hid', x: 200, y: 150, visibleToPlayers: false, side: 'enemigo' });
    const foggedTarget = makeToken({ id: 'tgt_fog', x: 650, y: 650, visibleToPlayers: true, side: 'enemigo' });

    // Ambos visibles -> 'full'
    expect(resolveAttackVisibilityMode(visibleAttacker, visibleTarget, true, true, visibilities)).toBe('full');
    // Atacante oculto (flag o niebla) + objetivo visible -> 'impact_only'
    expect(resolveAttackVisibilityMode(hiddenAttacker, visibleTarget, true, true, visibilities)).toBe('impact_only');
    expect(resolveAttackVisibilityMode(foggedAttacker, visibleTarget, true, true, visibilities)).toBe('impact_only');
    // Objetivo oculto o bajo niebla -> 'none'
    expect(resolveAttackVisibilityMode(visibleAttacker, hiddenTarget, true, true, visibilities)).toBe('none');
    expect(resolveAttackVisibilityMode(visibleAttacker, foggedTarget, true, true, visibilities)).toBe('none');

    // En AttackAnimationsLayer de jugador (isMaster=false): objetivo oculto no lanza ni animación ni sonido
    const soundSpy = vi.fn();
    const playerLayer = new AttackAnimationsLayer(false, soundSpy);
    const evHiddenTgt = createAttackAnimationEvent({
      attackerId: 'att_vis',
      targetId: 'tgt_hid',
      type: 'arrow',
      outcome: 'hit'
    });
    expect(
      playerLayer.trigger(evHiddenTgt, [visibleAttacker, hiddenTarget], visibilities, false, true, 70)
    ).toBe('none');
    expect(playerLayer.getActiveAnimationCount()).toBe(0);
    expect(soundSpy).not.toHaveBeenCalled();

    // Atacante oculto + objetivo visible con flecha: solo impacto (sin sonido de salida ni vuelo desde atacante oculto)
    const evHiddenAtt = createAttackAnimationEvent({
      attackerId: 'att_hid',
      targetId: 'tgt_vis',
      type: 'arrow',
      outcome: 'hit'
    });
    expect(
      playerLayer.trigger(evHiddenAtt, [hiddenAttacker, visibleTarget], visibilities, false, true, 70)
    ).toBe('impact_only');
    expect(soundSpy).not.toHaveBeenCalledWith('builtin:flecha');
    for (let i = 0; i < 60; i++) playerLayer.tick(1 / 60);
    expect(soundSpy).toHaveBeenCalledWith('builtin:golpe-seco-2');
  });

  it('7. Degradación automática por debajo de 30 FPS (sin temblor y mitad de partículas) e interruptor en Ajustes', () => {
    const attacker = makeToken({ id: 'a_perf', x: 100, y: 100 });
    const target = makeToken({ id: 't_perf', x: 220, y: 100, side: 'enemigo' });

    // 60 FPS: mazo crítico genera partículas completas y temblor de cámara
    const fullLayer = new AttackAnimationsLayer(true);
    const ev1 = createAttackAnimationEvent({ attackerId: 'a_perf', targetId: 't_perf', type: 'mace', outcome: 'crit' });
    fullLayer.trigger(ev1, [attacker, target], [], false, false, 70);
    let fullPeakParticles = 0;
    let fullSawShake = false;
    for (let i = 0; i < 95; i++) {
      fullLayer.tick(1 / 60);
      fullPeakParticles = Math.max(fullPeakParticles, fullLayer.getActiveParticleCount());
      const sh = fullLayer.getCameraShakeOffset();
      if (Math.abs(sh.x) > 0.01 || Math.abs(sh.y) > 0.01) fullSawShake = true;
    }
    expect(fullLayer.isDegraded()).toBe(false);
    expect(fullSawShake).toBe(true);

    // < 30 FPS (22 FPS sostenidos): sin temblor y mitad de partículas
    const lowFpsLayer = new AttackAnimationsLayer(true);
    for (let i = 0; i < 30; i++) lowFpsLayer.recordFrameDelta(1 / 22);
    expect(lowFpsLayer.isDegraded()).toBe(true);

    const ev2 = createAttackAnimationEvent({ attackerId: 'a_perf', targetId: 't_perf', type: 'mace', outcome: 'crit' });
    lowFpsLayer.trigger(ev2, [attacker, target], [], false, false, 70);
    let lowPeakParticles = 0;
    let lowSawShake = false;
    for (let i = 0; i < 40; i++) {
      lowFpsLayer.tick(1 / 22);
      lowPeakParticles = Math.max(lowPeakParticles, lowFpsLayer.getActiveParticleCount());
      const sh = lowFpsLayer.getCameraShakeOffset();
      if (Math.abs(sh.x) > 0.001 || Math.abs(sh.y) > 0.001) lowSawShake = true;
    }
    expect(lowSawShake).toBe(false);
    expect(lowPeakParticles).toBeLessThan(fullPeakParticles);
    expect(lowPeakParticles).toBeLessThanOrEqual(Math.ceil(fullPeakParticles * 0.6));

    // Interruptor en Ajustes ("Animaciones de ataque") activado por defecto y desactivable
    const normLegacy = normalizeGameState({ id: 'g_leg', name: 'Vieja', entities: [] });
    expect(normLegacy.attackAnimationsEnabled).toBe(true);

    const gridHtml = renderToStaticMarkup(
      React.createElement(GridModal, { isOpen: true, onClose: () => {} })
    );
    expect(gridHtml).toContain('Animaciones de ataque');

    useGameStore.getState().setAttackAnimationsEnabled(false);
    expect(
      triggerAttackAnimation({ attackerId: 'a_perf', targetId: 't_perf', type: 'sword', outcome: 'hit' })
    ).toBeNull();
  });

  it('8. Espada rediseñada: hoja metálica en arco de 120° + estela media luna + cortes rojo oscuro (sin glow amarillo); fallo limpio y crítico con doble estela y destello blanco', () => {
    const attacker = makeToken({ id: 'a_sw', x: 100, y: 150 });
    const target = makeToken({ id: 't_sw', x: 240, y: 150, side: 'enemigo' });
    const tokensLayer = new TokensLayer(true);
    const recoilSpy = vi.spyOn(tokensLayer, 'applyAttackRecoil');

    // a) IMPACTO normal: hoja + 1 estela media luna + líneas de corte rojo oscuro + pocas chispas metálicas, SIN glow amarillo
    const hitSounds: string[] = [];
    const hitLayer = new AttackAnimationsLayer(true, (s) => hitSounds.push(s));
    const hitEv = createAttackAnimationEvent({ attackerId: 'a_sw', targetId: 't_sw', type: 'sword', outcome: 'hit' });
    hitLayer.trigger(hitEv, [attacker, target], [], false, false, 70, undefined, tokensLayer);

    const animHit = (hitLayer as any).activeAnimations[0];
    expect(animHit.heroSprite).not.toBeNull();
    expect(animHit.secondaryHeroSprite).not.toBeNull();
    expect(animHit.tertiaryHeroSprite).toBeNull();

    const seenColors = new Set<number>();
    let sawBladeVisible = false;
    let sawTrailVisible = false;
    let maxParticlesHit = 0;
    let bladeRotationMin = Infinity;
    let bladeRotationMax = -Infinity;

    for (let i = 0; i < 65; i++) {
      hitLayer.tick(1 / 60, tokensLayer);
      if (animHit.heroSprite.visible) {
        sawBladeVisible = true;
        bladeRotationMin = Math.min(bladeRotationMin, animHit.heroSprite.rotation);
        bladeRotationMax = Math.max(bladeRotationMax, animHit.heroSprite.rotation);
      }
      if (animHit.secondaryHeroSprite.visible) {
        sawTrailVisible = true;
      }
      maxParticlesHit = Math.max(maxParticlesHit, animHit.particles.length);
      for (const pt of animHit.particles) {
        seenColors.add(pt.color);
      }
    }

    expect(sawBladeVisible).toBe(true);
    expect(sawTrailVisible).toBe(true);
    // Arco de ~120° (~2.09 rad)
    expect(bladeRotationMax - bladeRotationMin).toBeGreaterThan(1.7);
    expect(bladeRotationMax - bladeRotationMin).toBeLessThan(2.35);
    // Cortes rojo oscuro y chispas metálicas, nada de glow amarillo (0xfde047 / 0xfef3c7 / 0xf97316)
    expect(seenColors.has(0x8b0f17)).toBe(true);
    expect(seenColors.has(0xfde047)).toBe(false);
    expect(seenColors.has(0xfef3c7)).toBe(false);
    expect(seenColors.has(0xf97316)).toBe(false);
    expect(maxParticlesHit).toBeGreaterThanOrEqual(4);
    expect(maxParticlesHit).toBeLessThanOrEqual(12);
    expect(hitSounds).toEqual(['builtin:espada-1']);
    expect(recoilSpy).toHaveBeenCalled();
    expect(hitLayer.getActiveAnimationCount()).toBe(0);

    // b) FALLO: la hoja barre delante del objetivo sin chispas, sin líneas de corte y sin retroceso
    recoilSpy.mockClear();
    const missLayer = new AttackAnimationsLayer(true);
    const missEv = createAttackAnimationEvent({ attackerId: 'a_sw', targetId: 't_sw', type: 'sword', outcome: 'miss' });
    missLayer.trigger(missEv, [attacker, target], [], false, false, 70, undefined, tokensLayer);
    const animMiss = (missLayer as any).activeAnimations[0];
    let missMaxParticles = 0;
    let missBladeSeen = false;
    for (let i = 0; i < 60; i++) {
      missLayer.tick(1 / 60, tokensLayer);
      if (animMiss.heroSprite.visible) missBladeSeen = true;
      missMaxParticles = Math.max(missMaxParticles, missLayer.getActiveParticleCount());
    }
    expect(missBladeSeen).toBe(true);
    expect(missMaxParticles).toBe(0);
    expect(recoilSpy).not.toHaveBeenCalled();

    // c) CRÍTICO: hoja más grande, doble estela (tertiaryHeroSprite), destello blanco (0xffffff) y temblor
    const critLayer = new AttackAnimationsLayer(true);
    const critEv = createAttackAnimationEvent({ attackerId: 'a_sw', targetId: 't_sw', type: 'sword', outcome: 'crit' });
    critLayer.trigger(critEv, [attacker, target], [], false, false, 70, undefined, tokensLayer);
    const animCrit = (critLayer as any).activeAnimations[0];
    expect(animCrit.tertiaryHeroSprite).not.toBeNull();
    let critSawDoubleTrail = false;
    let critSawWhiteFlash = false;
    let critSawYellow = false;
    let critSawShake = false;
    let critBladeHeight = 0;
    for (let i = 0; i < 90; i++) {
      critLayer.tick(1 / 60, tokensLayer);
      if (animCrit.heroSprite.visible) critBladeHeight = Math.max(critBladeHeight, animCrit.heroSprite.height);
      if (animCrit.secondaryHeroSprite.visible && animCrit.tertiaryHeroSprite.visible) {
        critSawDoubleTrail = true;
      }
      for (const pt of animCrit.particles) {
        if (pt.color === 0xffffff) critSawWhiteFlash = true;
        if (pt.color === 0xfde047 || pt.color === 0xf97316) critSawYellow = true;
      }
      const sh = critLayer.getCameraShakeOffset();
      if (Math.abs(sh.x) > 0.01 || Math.abs(sh.y) > 0.01) critSawShake = true;
    }
    expect(critSawDoubleTrail).toBe(true);
    expect(critSawWhiteFlash).toBe(true);
    expect(critSawYellow).toBe(false);
    expect(critSawShake).toBe(true);
    expect(critBladeHeight).toBeGreaterThan(35 * 2.3);
    expect(critLayer.getActiveAnimationCount()).toBe(0);
  });

  it('9. Mano/puño rediseñado: puño visible (~45% del token) con líneas de velocidad, estrella blanca pequeña (~50%) y polvo; fallo sin destello y crítico con temblor suave', () => {
    const attacker = makeToken({ id: 'a_fi', x: 100, y: 150 });
    const target = makeToken({ id: 't_fi', x: 240, y: 150, side: 'enemigo' });
    const tokensLayer = new TokensLayer(true);
    const recoilSpy = vi.spyOn(tokensLayer, 'applyAttackRecoil');

    // a) IMPACTO normal: puño ~45% del diámetro del token (70px -> ~32px), líneas de velocidad, estrella blanca (~50%) y polvo, SIN glow amarillo
    const hitSounds: string[] = [];
    const hitLayer = new AttackAnimationsLayer(true, (s) => hitSounds.push(s));
    const hitEv = createAttackAnimationEvent({ attackerId: 'a_fi', targetId: 't_fi', type: 'fist', outcome: 'hit' });
    hitLayer.trigger(hitEv, [attacker, target], [], false, false, 70, undefined, tokensLayer);
    const animHit = (hitLayer as any).activeAnimations[0];

    let fistWidthSeen = 0;
    let sawSpeedLines = false;
    let sawWhiteStar = false;
    let sawDust = false;
    let sawYellow = false;
    let maxStarSize = 0;
    let sawPullbackFade = false;

    for (let i = 0; i < 60; i++) {
      hitLayer.tick(1 / 60, tokensLayer);
      if (animHit.heroSprite.visible) {
        fistWidthSeen = Math.max(fistWidthSeen, animHit.heroSprite.width);
        if (animHit.impactTriggered && animHit.heroSprite.alpha < 0.9) {
          sawPullbackFade = true;
        }
      }
      if (!animHit.impactTriggered && animHit.particles.length >= 2) {
        sawSpeedLines = true;
      }
      for (const pt of animHit.particles) {
        if (pt.color === 0xffffff) {
          sawWhiteStar = true;
          maxStarSize = Math.max(maxStarSize, pt.endSize);
        }
        if (pt.color === 0xc7c2bc || pt.color === 0xa8a29e) {
          sawDust = true;
        }
        if (pt.color === 0xfde047 || pt.color === 0xfef3c7 || pt.color === 0xfbbf24) {
          sawYellow = true;
        }
      }
    }

    // Diámetro del token = 70 px -> puño entre 40% (28px) y 50% (35px)
    expect(fistWidthSeen).toBeGreaterThanOrEqual(28);
    expect(fistWidthSeen).toBeLessThanOrEqual(36);
    expect(sawSpeedLines).toBe(true);
    expect(sawWhiteStar).toBe(true);
    // Estrella blanca pequeña (~50% del diámetro del token = ~35px)
    expect(maxStarSize).toBeLessThanOrEqual(42);
    expect(sawDust).toBe(true);
    expect(sawYellow).toBe(false);
    expect(sawPullbackFade).toBe(true);
    expect(hitSounds).toEqual(['builtin:golpe-seco-2']);
    expect(recoilSpy).toHaveBeenCalled();
    expect(hitLayer.getActiveAnimationCount()).toBe(0);

    // b) FALLO: pasa rozando por un lado, sin estrella de impacto ni polvo ni retroceso
    recoilSpy.mockClear();
    const missLayer = new AttackAnimationsLayer(true);
    const missEv = createAttackAnimationEvent({ attackerId: 'a_fi', targetId: 't_fi', type: 'fist', outcome: 'miss' });
    missLayer.trigger(missEv, [attacker, target], [], false, false, 70, undefined, tokensLayer);
    const animMiss = (missLayer as any).activeAnimations[0];
    let missSawImpactStar = false;
    let missMaxSideOffset = 0;
    for (let i = 0; i < 55; i++) {
      missLayer.tick(1 / 60, tokensLayer);
      if (animMiss.heroSprite.visible) {
        missMaxSideOffset = Math.max(missMaxSideOffset, Math.abs(animMiss.heroSprite.y - target.y));
      }
      for (const pt of animMiss.particles) {
        if (pt.color === 0xffffff) missSawImpactStar = true;
      }
    }
    expect(missMaxSideOffset).toBeGreaterThan(35);
    expect(missSawImpactStar).toBe(false);
    expect(recoilSpy).not.toHaveBeenCalled();

    // c) CRÍTICO: puño más grande, estrella blanca más fuerte y temblor suave
    const critLayer = new AttackAnimationsLayer(true);
    const critEv = createAttackAnimationEvent({ attackerId: 'a_fi', targetId: 't_fi', type: 'fist', outcome: 'crit' });
    critLayer.trigger(critEv, [attacker, target], [], false, false, 70, undefined, tokensLayer);
    const animCrit = (critLayer as any).activeAnimations[0];
    let critFistWidth = 0;
    let critMaxStarSize = 0;
    let critMaxShake = 0;
    for (let i = 0; i < 80; i++) {
      critLayer.tick(1 / 60, tokensLayer);
      if (animCrit.heroSprite.visible) {
        critFistWidth = Math.max(critFistWidth, animCrit.heroSprite.width);
      }
      for (const pt of animCrit.particles) {
        if (pt.color === 0xffffff) critMaxStarSize = Math.max(critMaxStarSize, pt.endSize);
      }
      const sh = critLayer.getCameraShakeOffset();
      critMaxShake = Math.max(critMaxShake, Math.hypot(sh.x, sh.y));
    }
    expect(critFistWidth).toBeGreaterThan(fistWidthSeen);
    expect(critMaxStarSize).toBeGreaterThan(maxStarSize);
    expect(critMaxShake).toBeGreaterThan(0.5);
    expect(critMaxShake).toBeLessThan(8.5);
    expect(critLayer.getActiveAnimationCount()).toBe(0);
  });
});
