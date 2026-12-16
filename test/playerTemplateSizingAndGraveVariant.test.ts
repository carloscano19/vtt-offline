import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/dexie';
import {
  buildPlayerCharacterTemplateFromEntity,
  computeTokenSizeInCells,
  createTokenEntityFromPlayerTemplate,
  placePlayerCharacterTemplateOnBoard,
  setPlayerCharactersSupabaseOverrideForTest,
  type PlayerCharacterTemplate
} from '../src/modules/party/playerCharactersService';
import {
  loadDeathPreferences,
  pickGraveVariantForEntityId,
  resolveGraveVariantForEntity,
  saveDeathPreferences
} from '../src/modules/combat/deathCinematics';
import { useGameStore } from '../src/stores/useGameStore';
import { filterStateForRemote } from '../src/modules/online/onlineRoomManager';
import type { Entity } from '../src/types/entity';

describe('Plantillas de PJ (tamaño en casillas + recorte/chromaKey) y Tipo de tumba', () => {
  beforeEach(async () => {
    setPlayerCharactersSupabaseOverrideForTest(null);
    await db.assets.clear();
    await db.playerCharacters.clear();
    useGameStore.getState().resetGame();
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.clear();
    }
  });

  afterEach(async () => {
    setPlayerCharactersSupabaseOverrideForTest(undefined);
    await db.assets.clear();
    await db.playerCharacters.clear();
  });

  it('1. Colocar una plantilla sin sizeInCells crea una ficha de 1 casilla en mapas de 67 px y 100 px, centrada en la cuadrícula', async () => {
    await db.assets.put({
      id: 'asset-hero-big',
      name: 'Aragorn.png',
      type: 'image',
      mimeType: 'image/png',
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      width: 1024,
      height: 1024,
      createdAt: Date.now()
    });

    const legacyTpl: PlayerCharacterTemplate = {
      id: 'tpl-aragorn',
      name: 'Aragorn',
      assetId: 'asset-hero-big',
      pvCurrent: 80,
      pvMax: 100,
      ppCurrent: 10,
      ppMax: 10,
      arrows: 12,
      coins: 50,
      createdAt: Date.now(),
      updatedAt: Date.now()
      // Sin sizeInCells (plantilla antigua) → debe usar 1 casilla
    };

    // Mapa de 67 px/casilla
    const placed67 = await placePlayerCharacterTemplateOnBoard(
      legacyTpl,
      { x: 150, y: 150 },
      { gridSize: 67, snapToGridCellCenter: true }
    );
    expect(placed67.scaleX * 1024).toBeCloseTo(67, 2);
    expect(placed67.scaleY * 1024).toBeCloseTo(67, 2);
    // Centrada en la casilla (floor(150/67)*67 + 33.5 = 2*67 + 33.5 = 167.5)
    expect(placed67.x).toBeCloseTo(2 * 67 + 33.5, 2);
    expect(placed67.y).toBeCloseTo(2 * 67 + 33.5, 2);

    // Mapa de 100 px/casilla
    const placed100 = await placePlayerCharacterTemplateOnBoard(
      legacyTpl,
      { x: 230, y: 340 },
      { gridSize: 100, snapToGridCellCenter: true }
    );
    expect(placed100.scaleX * 1024).toBeCloseTo(100, 2);
    expect(placed100.scaleY * 1024).toBeCloseTo(100, 2);
    expect(placed100.x).toBeCloseTo(250, 2);
    expect(placed100.y).toBeCloseTo(350, 2);
  });

  it('2. Guarda el tamaño en casillas (2 casillas) y preserva chromaKey y marco igual que una ficha normal', () => {
    // Ficha de 2 casillas en un mapa de 70 px con imagen 1000×1000 → scaleX = 140/1000 = 0.14
    const bigPj: Entity = {
      id: 'pj-big',
      type: 'token',
      name: 'Ent',
      assetId: 'asset-ent',
      side: 'jugador',
      showRing: true,
      showRingCustom: true,
      chromaKey: { enabled: true, color: '#ffffff', tolerance: 30 },
      x: 100,
      y: 100,
      scaleX: 0.14,
      scaleY: 0.14,
      rotation: 0,
      zIndex: 10,
      visibleToPlayers: true
    };

    expect(computeTokenSizeInCells(bigPj, 70, { width: 1000, height: 1000 })).toBe(2);

    const tpl = buildPlayerCharacterTemplateFromEntity(bigPj, undefined, {
      gridSize: 70,
      assetDimensions: { width: 1000, height: 1000 }
    });
    expect(tpl.sizeInCells).toBe(2);
    expect(tpl.chromaKey).toEqual({ enabled: true, color: '#ffffff', tolerance: 30 });
    expect(tpl.showRing).toBe(true);

    // Colocar en un mapa de 100 px/casilla → ocupa 2 casillas = 200 px (scale = 0.2)
    const placed = createTokenEntityFromPlayerTemplate(tpl, { x: 500, y: 500 }, {
      gridSize: 100,
      assetDimensions: { width: 1000, height: 1000 }
    });
    expect(placed.scaleX * 1000).toBeCloseTo(200, 2);
    expect(placed.scaleY * 1000).toBeCloseTo(200, 2);
    expect(placed.chromaKey).toEqual({ enabled: true, color: '#ffffff', tolerance: 30 });
    expect(placed.showRing).toBe(true);
    expect(placed.side).toBe('jugador');
  });

  it('3. Tipo de tumba: Cruz y Lápida fuerzan ese tipo para todo el bando; Variado (por defecto) mantiene pickGraveVariantForEntityId', () => {
    // Valor por defecto es 'mixed' (Variado)
    const defaults = loadDeathPreferences();
    expect(defaults.enemyGraveVariant).toBe('mixed');
    expect(defaults.playerGraveVariant).toBe('mixed');

    const ids = ['mob-1', 'mob-2', 'mob-3', 'mob-4', 'mob-5', 'mob-6', 'mob-7', 'mob-8'];

    // Con 'mixed' coincide exactamente con pickGraveVariantForEntityId
    for (const id of ids) {
      expect(
        resolveGraveVariantForEntity({ id, side: 'enemigo' }, defaults)
      ).toBe(pickGraveVariantForEntityId(id));
    }

    // Con 'cross' en enemigos → todas las tumbas enemigas son 'cross'
    saveDeathPreferences({ enemyRemains: 'grave', enemyGraveVariant: 'cross' });
    const crossPrefs = loadDeathPreferences();
    for (const id of ids) {
      expect(resolveGraveVariantForEntity({ id, side: 'enemigo' }, crossPrefs)).toBe('cross');
    }

    // Con 'headstone' en PJ → todas las tumbas de PJ son 'headstone', y al finalizar muerte se sincroniza a remotos
    saveDeathPreferences({ playerRemains: 'grave', playerGraveVariant: 'headstone' });
    const pjHeadstonePrefs = loadDeathPreferences();
    for (const id of ids) {
      expect(resolveGraveVariantForEntity({ id, side: 'jugador' }, pjHeadstonePrefs)).toBe('headstone');
    }

    // Verificar flujo completo en store: morir un PJ crea tumba 'headstone' y viaja en filterStateForRemote
    const pjToken: Entity = {
      id: 'pj-dead-test',
      type: 'token',
      name: 'Boromir',
      side: 'jugador',
      x: 150,
      y: 150,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      zIndex: 10,
      visibleToPlayers: true
    };
    useGameStore.getState().addEntity(pjToken);
    useGameStore.getState().finalizeTokenDeath('ev-1', pjToken.id, {
      type: 'blood_explosion',
      removeToken: true,
      leaveDecal: true,
      remainsMode: 'grave',
      radius: 35
    });

    const grave = useGameStore.getState().game.entities.find(
      (e) => e.type === 'effect' && e.effect?.preset === 'death_grave'
    );
    expect(grave).toBeDefined();
    expect(grave!.effect?.graveVariant).toBe('headstone');

    const remote = filterStateForRemote(useGameStore.getState().game);
    const remoteGrave = remote.entities.find((e) => e.id === grave!.id);
    expect(remoteGrave?.effect?.graveVariant).toBe('headstone');
  });
});
