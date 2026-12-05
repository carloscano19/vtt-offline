import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../src/db/dexie';
import { useGameStore } from '../src/stores/useGameStore';
import { Entity, TokenDtpStats } from '../src/types/entity';
import { normalizeGameState } from '../src/modules/persistence/normalizer';
import { filterStateForPlayers } from '../src/modules/sync/syncChannel';
import { filterStateForRemote } from '../src/modules/online/onlineRoomManager';
import { saveAutoSaveToDb, loadAutoSaveFromDb, saveGameToDb, loadGameFromDb } from '../src/modules/persistence/saveManager';
import { exportVttSave, importVttSave } from '../src/modules/persistence/exporter';
import { INITIAL_BESTIARY } from '../src/modules/dtp/dtpTables';
import { normalizeTokenDtp } from '../src/modules/dtp/tokenDtpHelpers';

function makeToken(overrides: Partial<Entity> = {}): Entity {
  return {
    id: 'tok_1',
    type: 'token',
    name: 'Token Test',
    x: 100,
    y: 100,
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

const SAMPLE_ENEMY_DTP: TokenDtpStats = {
  monsterId: 'ogro',
  levelRatio: 0.6,
  pvCurrent: 95,
  pvMax: 100,
  BO: 150,
  BD: 157,
  BL: 152,
  BM: 0,
  BDM: 126,
  MM: 49,
  INI: 0,
  armor: 'pdur',
  defaultAttackType: 'wat2',
  actions: ['Ataque contundente', 'Aporrear']
};

const SAMPLE_PJ_DTP: TokenDtpStats = {
  pvCurrent: 82,
  pvMax: 110,
  ppCurrent: 14,
  ppMax: 20,
  BO: 65,
  BD: 35,
  BL: 40,
  BM: 25,
  BDM: 20,
  MM: 30,
  INI: 12,
  armor: 'cmalla',
  defaultAttackType: 'wat1'
};

describe('Bloque 8.2 — Ficha entity.dtp y filtrado de privacidad en TV y jugadores remotos', () => {
  beforeEach(async () => {
    await db.savedGames.clear();
    await db.autoSave.clear();
    useGameStore.getState().resetGame();
  });

  it('1. PRIVACIDAD: filterStateForPlayers (TV) y filterStateForRemote (Remotos) eliminan entity.dtp de todos los tokens sin mutar el estado del máster', () => {
    const store = useGameStore.getState();
    store.addEntity(makeToken({ id: 'enemy_ogre', name: 'Ogro', side: 'enemigo', dtp: SAMPLE_ENEMY_DTP }));
    store.addEntity(makeToken({ id: 'pj_warrior', name: 'Aragorn', side: 'jugador', dtp: SAMPLE_PJ_DTP }));
    store.addEntity(makeToken({ id: 'enemy_hidden', name: 'Asesino oculto', side: 'enemigo', visibleToPlayers: false, dtp: SAMPLE_ENEMY_DTP }));

    const masterState = useGameStore.getState().game;

    // 1. Pantalla de la Tele (PlayersApp)
    const tvState = filterStateForPlayers(masterState);
    expect(tvState.entities.length).toBe(3);
    for (const ent of tvState.entities) {
      expect('dtp' in ent).toBe(false);
      expect(ent.dtp).toBeUndefined();
    }

    // 2. Jugadores Remotos (RemotePlayerApp)
    const remoteState = filterStateForRemote(masterState);
    // El enemigo oculto ya fue filtrado por visibleToPlayers === false
    expect(remoteState.entities.map((e) => e.id)).toEqual(['enemy_ogre', 'pj_warrior']);
    for (const ent of remoteState.entities) {
      expect('dtp' in ent).toBe(false);
      expect(ent.dtp).toBeUndefined();
    }

    // 3. El estado del máster permanece intacto (sin mutación)
    const masterOgre = useGameStore.getState().game.entities.find((e) => e.id === 'enemy_ogre');
    const masterPj = useGameStore.getState().game.entities.find((e) => e.id === 'pj_warrior');
    expect(masterOgre?.dtp?.BO).toBe(150);
    expect(masterOgre?.dtp?.pvCurrent).toBe(95);
    expect(masterPj?.dtp?.ppCurrent).toBe(14);
  });

  it('2. Retrocompatibilidad y normalización: partidas existentes sin entity.dtp cargan igual y fichas parciales/corruptas se normalizan con seguridad', () => {
    const legacyState: any = {
      ...useGameStore.getState().game,
      entities: [
        makeToken({ id: 'legacy_pj', name: 'PJ Antiguo', side: 'jugador' }),
        makeToken({
          id: 'malformed_dtp_enemy',
          name: 'Orco raro',
          side: 'enemigo',
          dtp: {
            pvCurrent: -10,
            pvMax: 0,
            BO: Number.NaN,
            BD: '45' as any,
            BL: 10,
            BM: 0,
            BDM: 5,
            MM: 12,
            INI: 3,
            levelRatio: 3.5,
            armor: 'armadura_inventada' as any,
            defaultAttackType: 'tabla_invalida' as any,
            actions: ['  Morder  ', '', 123 as any]
          }
        })
      ]
    };

    const normalized = normalizeGameState(legacyState);
    const legacyPj = normalized.entities.find((e) => e.id === 'legacy_pj');
    const fixedOrc = normalized.entities.find((e) => e.id === 'malformed_dtp_enemy');

    // Token antiguo sin dtp mantiene dtp indefinido
    expect(legacyPj?.dtp).toBeUndefined();

    // Token con dtp malformado se repara con valores válidos
    expect(fixedOrc?.dtp).toBeDefined();
    expect(fixedOrc?.dtp?.pvMax).toBe(1);
    expect(fixedOrc?.dtp?.pvCurrent).toBe(0);
    expect(fixedOrc?.dtp?.BO).toBe(0);
    expect(fixedOrc?.dtp?.BD).toBe(45);
    expect(fixedOrc?.dtp?.levelRatio).toBe(1);
    expect(fixedOrc?.dtp?.armor).toBe('sa');
    expect(fixedOrc?.dtp?.defaultAttackType).toBeUndefined();
    expect(fixedOrc?.dtp?.actions).toEqual(['Morder']);

    // normalizeTokenDtp sobre entrada inválida devuelve undefined
    expect(normalizeTokenDtp(null)).toBeUndefined();
    expect(normalizeTokenDtp('texto')).toBeUndefined();
  });

  it('3. entity.dtp SÍ se persiste en Dexie y archivos .vttsave / .vtt del máster', async () => {
    useGameStore.getState().addEntity(makeToken({ id: 'ogre_save', name: 'Ogro', side: 'enemigo', dtp: SAMPLE_ENEMY_DTP }));
    const state = useGameStore.getState().game;

    await saveGameToDb(state);
    await saveAutoSaveToDb(state);

    const fromSaved = await loadGameFromDb(state.id);
    const fromAuto = await loadAutoSaveFromDb();
    expect(fromSaved?.entities[0]?.dtp?.BO).toBe(150);
    expect(fromAuto?.entities[0]?.dtp?.actions).toEqual(['Ataque contundente', 'Aporrear']);

    const blob = await exportVttSave(state);
    const imported = await importVttSave(await blob.arrayBuffer());
    expect(imported.entities[0]?.dtp?.monsterId).toBe('ogro');
    expect(imported.entities[0]?.dtp?.armor).toBe('pdur');
  });

  it('4. Acciones de store: linkTokenToBestiaryMonster, adjustTokenPv, adjustTokenPp, patchTokenDtp y Deshacer', () => {
    const trasgo = INITIAL_BESTIARY.find((m) => m.id === 'trasgo')!;
    useGameStore.getState().addEntity(makeToken({ id: 'tok_trasgo', name: 'Trasgo 1', side: 'enemigo' }));
    useGameStore.getState().addEntity(makeToken({ id: 'tok_pj', name: 'Mago', side: 'jugador', dtp: SAMPLE_PJ_DTP }));
    useGameStore.setState({ past: [], future: [] });

    // Vincular monstruo del bestiario al nivel Normal (0.4)
    useGameStore.getState().linkTokenToBestiaryMonster('tok_trasgo', trasgo, 0.4);
    const linked = useGameStore.getState().game.entities.find((e) => e.id === 'tok_trasgo')!;
    expect(linked.dtp?.monsterId).toBe('trasgo');
    expect(linked.dtp?.BO).toBe(54);
    expect(linked.dtp?.BD).toBe(55);
    expect(linked.dtp?.BL).toBe(68);
    expect(linked.dtp?.BDM).toBe(42);
    expect(linked.dtp?.defaultAttackType).toBe('wat5');
    expect(linked.dtp?.actions?.length).toBe(2);
    expect(linked.movementBudget).toBe(7);

    // Un solo Undo revierte tanto la ficha DTP como el movementBudget
    useGameStore.getState().undo();
    const afterUndoLink = useGameStore.getState().game.entities.find((e) => e.id === 'tok_trasgo')!;
    expect(afterUndoLink.dtp).toBeUndefined();
    expect(afterUndoLink.movementBudget).toBeUndefined();

    // Ajustar PV y PP con clamping seguro
    useGameStore.getState().adjustTokenPv('tok_pj', -20);
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'tok_pj')?.dtp?.pvCurrent).toBe(62);
    useGameStore.getState().adjustTokenPv('tok_pj', -500);
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'tok_pj')?.dtp?.pvCurrent).toBe(0);
    useGameStore.getState().adjustTokenPv('tok_pj', 500);
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'tok_pj')?.dtp?.pvCurrent).toBe(110);

    useGameStore.getState().adjustTokenPp('tok_pj', -5);
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'tok_pj')?.dtp?.ppCurrent).toBe(9);
    useGameStore.getState().patchTokenDtp('tok_pj', { BO: 80, armor: 'coraza' });
    const updatedPj = useGameStore.getState().game.entities.find((e) => e.id === 'tok_pj')!;
    expect(updatedPj.dtp?.BO).toBe(80);
    expect(updatedPj.dtp?.armor).toBe('coraza');

    // Quitar ficha DTP
    useGameStore.getState().setTokenDtp('tok_pj', undefined);
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'tok_pj')?.dtp).toBeUndefined();
  });
});
