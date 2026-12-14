import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Entity } from '../src/types/entity';
import type { EditorMapRecord } from '../src/types/mapEditor';
import {
  computeEditorGridStrokeStyle,
  DEFAULT_EDITOR_GRID_PREFERENCES,
  EDITOR_GRID_PREFS_STORAGE_KEY,
  loadEditorGridPreferences,
  saveEditorGridPreferences
} from '../src/modules/mapEditor/editorGridPreferences';
import { buildDd2vttDocument } from '../src/modules/mapEditor/dd2vttExporter';
import {
  cancelAllPendingDeathFinalizers,
  createDeathGraveEntity,
  getGraveWorldBounds,
  GRAVE_UNIT_SPEC,
  loadDeathPreferences,
  pickGraveVariantForEntityId,
  saveDeathPreferences
} from '../src/modules/combat/deathCinematics';
import { useGameStore } from '../src/stores/useGameStore';
import { filterStateForRemote } from '../src/modules/online/onlineRoomManager';

const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

function makeLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    }
  };
}

function makeTestMapDoc(): EditorMapRecord {
  return {
    id: 'grid-pref-test-map',
    name: 'Mapa cuadrícula',
    cols: 10,
    rows: 8,
    pixelsPerGrid: 256,
    maskWidth: 160,
    maskHeight: 128,
    terrainSlots: [null, null, null, null, null, null, null, null],
    blendMasks: {},
    floorPatterns: [],
    paths: [],
    walls: [],
    portals: [],
    lights: [],
    roofs: [],
    showGrid: true,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
}

describe('Mejoras del máster — Cuadrícula del editor y Tumba al morir', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const mockLS = makeLocalStorageMock();
    vi.stubGlobal('window', {
      localStorage: mockLS,
      matchMedia: () => ({ matches: false })
    });
  });

  afterEach(() => {
    cancelAllPendingDeathFinalizers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // ── 1. Cuadrícula del editor ──────────────────────────────────────────────
  it('cuadrícula del editor: valores por defecto (~45 %, 1,5 px a zoom 100 %, no se adelgaza al alejar) y persistencia', () => {
    const initial = loadEditorGridPreferences();
    expect(initial).toEqual(DEFAULT_EDITOR_GRID_PREFERENCES);
    expect(initial.intensity).toBeCloseTo(0.45, 2);
    expect(initial.tone).toBe('dark');

    const styleAt100 = computeEditorGridStrokeStyle(initial, 1.0);
    expect(styleAt100.minorAlpha).toBeCloseTo(0.45, 2);
    expect(styleAt100.minorWidthWorld).toBeCloseTo(1.5, 2);

    // Al alejar al 20 %, el grosor efectivo en pantalla (worldWidth * zoom) se mantiene legible (>= 1.25 px)
    const styleAt20 = computeEditorGridStrokeStyle(initial, 0.2);
    expect(styleAt20.minorWidthWorld * 0.2).toBeGreaterThanOrEqual(1.25);
    expect(styleAt20.majorWidthWorld * 0.2).toBeGreaterThanOrEqual(2.0);

    // Guardar preferencia personalizada y recargarla
    saveEditorGridPreferences({ intensity: 0.75, tone: 'light' });
    const reloaded = loadEditorGridPreferences();
    expect(reloaded.intensity).toBeCloseTo(0.75, 2);
    expect(reloaded.tone).toBe('light');
    expect(window.localStorage.getItem(EDITOR_GRID_PREFS_STORAGE_KEY)).toContain('light');
  });

  it('la intensidad y color de la cuadrícula no afectan a la exportación .dd2vtt', () => {
    const doc = makeTestMapDoc();

    saveEditorGridPreferences({ intensity: 0.2, tone: 'dark' });
    const exportA = buildDd2vttDocument(doc, {
      exportPixelsPerGrid: 128,
      imageBase64: TINY_PNG_B64
    });

    saveEditorGridPreferences({ intensity: 0.95, tone: 'light' });
    const exportB = buildDd2vttDocument(doc, {
      exportPixelsPerGrid: 128,
      imageBase64: TINY_PNG_B64
    });

    expect(exportA).toEqual(exportB);
  });

  // ── 2. Tumba al morir ─────────────────────────────────────────────────────
  it('con Tumba en enemigos y Sangre en PJ: al morir un enemigo crea tumba (sin sangre) y al morir un PJ crea sangre', () => {
    saveDeathPreferences({ enemyRemains: 'grave', playerRemains: 'blood', removeToken: true });
    const loaded = loadDeathPreferences();
    expect(loaded.enemyRemains).toBe('grave');
    expect(loaded.playerRemains).toBe('blood');

    const enemyToken: Entity = {
      id: 'tok_orc_1',
      type: 'token',
      name: 'Orco',
      side: 'enemigo',
      x: 245,
      y: 315,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      locked: false
    };
    const pjToken: Entity = {
      id: 'tok_hero_1',
      type: 'token',
      name: 'Aragorn',
      side: 'jugador',
      x: 350,
      y: 280,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      locked: false
    };

    const store = useGameStore.getState();
    const baseGame = store.game;
    useGameStore.setState({
      game: {
        ...baseGame,
        entities: [enemyToken, pjToken],
        deathAnimations: []
      }
    });

    // Matar al enemigo -> debe crear tumba y NO charco de sangre
    const evEnemy = useGameStore.getState().killTokenWithCinematic(enemyToken.id, 'blood_explosion', {
      removeToken: true,
      soundEnabled: false
    });
    expect(evEnemy).not.toBeNull();
    expect(evEnemy!.leaveDecal).toBe(false);

    vi.advanceTimersByTime(evEnemy!.durationMs + 50);

    let entitiesAfterEnemy = useGameStore.getState().game.entities;
    expect(entitiesAfterEnemy.some((e) => e.id === enemyToken.id)).toBe(false);
    const graves = entitiesAfterEnemy.filter(
      (e) => e.type === 'effect' && e.effect?.preset === 'death_grave'
    );
    const bloodPools = entitiesAfterEnemy.filter(
      (e) => e.type === 'effect' && e.effect?.preset === 'death_blood_pool'
    );
    expect(graves).toHaveLength(1);
    expect(bloodPools).toHaveLength(0);
    expect(graves[0].x).toBe(enemyToken.x);
    expect(graves[0].y).toBe(enemyToken.y);
    expect(graves[0].effect?.category).toBe('decals');
    expect(['cross', 'headstone']).toContain(graves[0].effect?.graveVariant);

    // Matar al PJ (configurado como 'blood') -> debe crear charco de sangre y NO otra tumba
    const evPj = useGameStore.getState().killTokenWithCinematic(pjToken.id, 'blood_explosion', {
      removeToken: true,
      soundEnabled: false
    });
    expect(evPj).not.toBeNull();
    expect(evPj!.leaveDecal).toBe(true);

    vi.advanceTimersByTime(evPj!.durationMs + 50);

    const entitiesAfterPj = useGameStore.getState().game.entities;
    expect(
      entitiesAfterPj.filter((e) => e.type === 'effect' && e.effect?.preset === 'death_grave')
    ).toHaveLength(1);
    expect(
      entitiesAfterPj.filter((e) => e.type === 'effect' && e.effect?.preset === 'death_blood_pool')
    ).toHaveLength(1);
  });

  it('con Nada en enemigos no crea ni tumba ni restos de sangre', () => {
    saveDeathPreferences({ enemyRemains: 'none', removeToken: true });
    const enemyToken: Entity = {
      id: 'tok_goblin_none',
      type: 'token',
      name: 'Goblin',
      side: 'enemigo',
      x: 140,
      y: 140,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      locked: false
    };

    const baseGame = useGameStore.getState().game;
    useGameStore.setState({
      game: {
        ...baseGame,
        entities: [enemyToken],
        deathAnimations: []
      }
    });

    const ev = useGameStore.getState().killTokenWithCinematic(enemyToken.id, 'blood_explosion', {
      removeToken: true,
      soundEnabled: false
    });
    expect(ev).not.toBeNull();
    vi.advanceTimersByTime(ev!.durationMs + 50);

    const remaining = useGameStore.getState().game.entities;
    expect(remaining).toHaveLength(0);
  });

  it('la tumba se sincroniza a los jugadores remotos con filterStateForRemote', () => {
    const enemyToken: Entity = {
      id: 'tok_sync_1',
      type: 'token',
      name: 'Esqueleto',
      side: 'enemigo',
      x: 420,
      y: 310,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      locked: false
    };
    const graveVisible = createDeathGraveEntity(enemyToken, 70, 35, 'cross');
    const graveHidden = {
      ...createDeathGraveEntity(enemyToken, 70, 35, 'headstone'),
      id: 'grave_hidden_1',
      visibleToPlayers: false
    };

    const game = {
      ...useGameStore.getState().game,
      entities: [graveVisible, graveHidden]
    };

    const remoteState = filterStateForRemote(game);
    const remoteGraves = remoteState.entities.filter(
      (e) => e.type === 'effect' && e.effect?.preset === 'death_grave'
    );
    expect(remoteGraves).toHaveLength(1);
    expect(remoteGraves[0].id).toBe(graveVisible.id);
    expect(remoteGraves[0].effect?.graveVariant).toBe('cross');
  });

  it('los límites de la tumba caben estrictamente dentro de una casilla (<= pixelsPerGrid) en 70 px y en 256 px, y no escalan con la criatura', () => {
    for (const ppg of [70, 256]) {
      for (const variant of ['cross', 'headstone'] as const) {
        const bounds = getGraveWorldBounds(ppg, variant);
        expect(bounds.minX).toBeGreaterThanOrEqual(0);
        expect(bounds.minY).toBeGreaterThanOrEqual(0);
        expect(bounds.maxX).toBeLessThanOrEqual(ppg);
        expect(bounds.maxY).toBeLessThanOrEqual(ppg);
        expect(bounds.width).toBeLessThanOrEqual(ppg);
        expect(bounds.height).toBeLessThanOrEqual(ppg);
      }

      const smallToken: Entity = {
        id: `tok_small_${ppg}`,
        type: 'token',
        name: 'Goblin',
        side: 'enemigo',
        x: ppg * 2 + 12,
        y: ppg * 3 + 18,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        zIndex: 10,
        visibleToPlayers: true,
        locked: false
      };
      const hugeToken: Entity = {
        ...smallToken,
        id: `tok_huge_${ppg}`,
        name: 'Dragón',
        scaleX: 3,
        scaleY: 3
      };

      const gSmall = createDeathGraveEntity(smallToken, ppg, ppg * 0.45);
      const gHuge = createDeathGraveEntity(hugeToken, ppg, ppg * 2.5);

      // Tamaño fijo a 1 casilla exacta (100 unidades * scale = ppg), independiente del tamaño de la ficha
      expect(gSmall.scaleX).toBeCloseTo(ppg / GRAVE_UNIT_SPEC.cellSize, 4);
      expect(gSmall.scaleY).toBeCloseTo(ppg / GRAVE_UNIT_SPEC.cellSize, 4);
      expect(gHuge.scaleX).toBeCloseTo(gSmall.scaleX, 4);
      expect(gHuge.scaleY).toBeCloseTo(gSmall.scaleY, 4);

      // Centrada exactamente en la casilla (col 2, row 3)
      expect(gSmall.x).toBeCloseTo(ppg * 2.5, 4);
      expect(gSmall.y).toBeCloseTo(ppg * 3.5, 4);

      // Capa por debajo de fichas (zIndex 10)
      expect(gSmall.zIndex).toBe(5);
    }

    // Variante determinista con semilla por ficha (50/50 repartida)
    expect(pickGraveVariantForEntityId('tok_seed_a')).toBe(
      pickGraveVariantForEntityId('tok_seed_a')
    );
  });
});
