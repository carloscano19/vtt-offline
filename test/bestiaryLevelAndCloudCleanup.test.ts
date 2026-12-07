import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useGameStore } from '../src/stores/useGameStore';
import {
  BESTIARY_LEVEL_PRESETS,
  DtpMonster,
  INITIAL_BESTIARY
} from '../src/modules/dtp/dtpTables';
import { interpolateMonsterStats } from '../src/modules/dtp/dtpCalculator';
import {
  getBestiaryLevelLabel,
  getManualStatOverridesForMonster,
  normalizeTokenDtp,
  recalculateTokenDtpForMonsterLevel,
  stepBestiaryLevelRatio
} from '../src/modules/dtp/tokenDtpHelpers';
import {
  LARGE_ASSET_THRESHOLD_BYTES,
  buildCloudAssetUsageList,
  computeSelectedFreedBytes,
  deleteUnusedCloudAssets,
  filterCloudAssetUsage,
  onCloudStorageChanged
} from '../src/modules/sync/cloudStorageCleanup';
import type { Entity } from '../src/types/entity';
import type { GameState } from '../src/types/game';

function makeToken(overrides: Partial<Entity> = {}): Entity {
  return {
    id: 'tok_enemy_1',
    type: 'token',
    name: 'Orco',
    side: 'enemigo',
    x: 100,
    y: 100,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    ...overrides
  };
}

// Fila real de CALABRUTO leída de public.bestiary (id: custom_1794414553409)
const REAL_CALABRUTO: DtpMonster = {
  id: 'custom_1794414553409',
  name: 'CALABRUTO',
  description:
    'En las profundidades de la Biblioteca Ancestral, las calabazas crearon una civilización donde impera la fuerza sobre otras razas...',
  movement: '7 pasos por turno.',
  actions: ['Ataque contundente (manos desnudas pero actúa como contundente).'],
  min: {
    label: 'Nivel 1',
    BO: 10,
    BD: 35,
    BL: 10,
    BM: 0,
    BDM: 10,
    MM: 15,
    BE: 'Normal',
    BI: 'Terrible',
    INI: 0,
    pvMin: 1,
    pvMax: 2,
    costEnemy: 80,
    costPlayer: 30,
    costPlayerEffect: '1d10 pv'
  },
  max: {
    label: 'Demasiado Fuerte',
    BO: 280,
    BD: 320,
    BL: 140,
    BM: 0,
    BDM: 145,
    MM: 75,
    BE: 'Muy listo',
    BI: 'Terrorífico',
    INI: 0,
    pvMin: 4,
    pvMax: 5,
    costEnemy: 20,
    costPlayer: 90,
    costPlayerEffect: '1d10 pv'
  }
};

describe('1. Cambio de nivel del bestiario en pleno combate', () => {
  beforeEach(() => {
    useGameStore.getState().resetGame();
  });

  it('calcula etiquetas de los 6 niveles de roldice y pasos −/+ sin salirse de los extremos', () => {
    expect(BESTIARY_LEVEL_PRESETS.map((p) => p.shortLabel)).toEqual([
      'Muy Débil',
      'Débil',
      'Normal',
      'Fuerte',
      'Muy Fuerte',
      'Demasiado Fuerte'
    ]);
    expect(getBestiaryLevelLabel(0)).toBe('Muy Débil');
    expect(getBestiaryLevelLabel(0.2)).toBe('Débil');
    expect(getBestiaryLevelLabel(0.4)).toBe('Normal');
    expect(getBestiaryLevelLabel(0.6)).toBe('Fuerte');
    expect(getBestiaryLevelLabel(0.8)).toBe('Muy Fuerte');
    expect(getBestiaryLevelLabel(1)).toBe('Demasiado Fuerte');

    expect(stepBestiaryLevelRatio(0.4, 1)).toBe(0.6);
    expect(stepBestiaryLevelRatio(0.4, -1)).toBe(0.2);
    expect(stepBestiaryLevelRatio(0, -1)).toBeNull();
    expect(stepBestiaryLevelRatio(1, 1)).toBeNull();
    // Desde un valor intermedio del deslizador (0.55) sube a 0.6 y baja a 0.4
    expect(stepBestiaryLevelRatio(0.55, 1)).toBe(0.6);
    expect(stepBestiaryLevelRatio(0.55, -1)).toBe(0.4);
  });

  it('fila real de CALABRUTO: BO, BD y asaltos en los 6 niveles coinciden exactamente con la fórmula de roldice (y regla pvMin > 20 / 15)', () => {
    const roldiceLerp = (minVal: number, maxVal: number, f: number) =>
      Math.round(minVal + (maxVal - minVal) * f);

    const expectedByLevel: Array<{
      factor: number;
      bo: number;
      bd: number;
      asaltos: string;
    }> = [
      { factor: 0.0, bo: 10, bd: 35, asaltos: '1 – 2 asaltos recibiendo daño' },
      { factor: 0.2, bo: 64, bd: 92, asaltos: '2 – 3 asaltos recibiendo daño' },
      { factor: 0.4, bo: 118, bd: 149, asaltos: '2 – 3 asaltos recibiendo daño' },
      { factor: 0.6, bo: 172, bd: 206, asaltos: '3 – 4 asaltos recibiendo daño' },
      { factor: 0.8, bo: 226, bd: 263, asaltos: '3 – 4 asaltos recibiendo daño' },
      { factor: 1.0, bo: 280, bd: 320, asaltos: '4 – 5 asaltos recibiendo daño' }
    ];

    for (const row of expectedByLevel) {
      const stats = interpolateMonsterStats(REAL_CALABRUTO, row.factor);
      expect(stats.BO).toBe(roldiceLerp(REAL_CALABRUTO.min.BO!, REAL_CALABRUTO.max.BO!, row.factor));
      expect(stats.BD).toBe(roldiceLerp(REAL_CALABRUTO.min.BD!, REAL_CALABRUTO.max.BD!, row.factor));
      expect(stats.BO).toBe(row.bo);
      expect(stats.BD).toBe(row.bd);
      expect(stats.resistanceLabel).toBe(row.asaltos);
    }

    // Regla roldice para monstruos con pvMin > 20 (divide entre 15 para mostrar asaltos)
    const highPvMonster: DtpMonster = {
      ...REAL_CALABRUTO,
      id: 'high_pv_test',
      min: { ...REAL_CALABRUTO.min, pvMin: 45, pvMax: 60 },
      max: { ...REAL_CALABRUTO.max, pvMin: 90, pvMax: 120 }
    };
    const highAt0 = interpolateMonsterStats(highPvMonster, 0);
    expect(highAt0.resistanceLabel).toBe('3 – 4 asaltos recibiendo daño');
    const highAt1 = interpolateMonsterStats(highPvMonster, 1);
    expect(highAt1.resistanceLabel).toBe('6 – 8 asaltos recibiendo daño');
  });

  it('limita pvCurrent siempre a [0, pvMax] al normalizar, subir y bajar por los 6 niveles', () => {
    // Normalización repara un estado corrupto como 95/80 -> 80/80
    const repaired = normalizeTokenDtp({
      monsterId: REAL_CALABRUTO.id,
      levelRatio: 0.8,
      pvCurrent: 95,
      pvMax: 80,
      BO: 226,
      BD: 263,
      BL: 114,
      BM: 0,
      BDM: 118,
      MM: 63,
      INI: 0,
      armor: 'cuero'
    });
    expect(repaired?.pvCurrent).toBe(80);
    expect(repaired?.pvMax).toBe(80);

    // Incluso partiendo de un objeto en memoria con 95/80, recalcular acota siempre a [0, pvMax]
    const corruptedDtp = { ...repaired!, pvCurrent: 95, pvMax: 80 };
    for (const preset of BESTIARY_LEVEL_PRESETS) {
      const { dtp } = recalculateTokenDtpForMonsterLevel(REAL_CALABRUTO, corruptedDtp, preset.factor);
      expect(dtp.pvCurrent).toBeGreaterThanOrEqual(0);
      expect(dtp.pvCurrent).toBeLessThanOrEqual(dtp.pvMax);
    }

    // Subir y bajar niveles en el store con daño recibido conserva el daño y respeta [0, pvMax]
    const store = useGameStore.getState();
    store.addEntity(makeToken({ id: 'calab_pv', name: 'Calabruto' }));
    store.linkTokenToBestiaryMonster('calab_pv', REAL_CALABRUTO, 0.8, { makeEnemy: true });
    // Nivel 0.8 -> pvMax = 80; aplicamos 50 de daño -> pvCurrent = 30
    store.adjustTokenPv('calab_pv', -50);
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'calab_pv')!.dtp!.pvCurrent).toBe(30);

    // Bajar a Muy Débil (0.0 -> pvMax = 40): 40 - 50 = -10 -> acotado a 0
    store.setTokenBestiaryLevel('calab_pv', REAL_CALABRUTO, 0.0);
    let current = useGameStore.getState().game.entities.find((e) => e.id === 'calab_pv')!.dtp!;
    expect(current.pvMax).toBe(40);
    expect(current.pvCurrent).toBe(0);

    // Subir a Demasiado Fuerte (1.0 -> pvMax = 100): mantiene el daño (40 - 0 = 40) -> 60/100
    store.setTokenBestiaryLevel('calab_pv', REAL_CALABRUTO, 1.0);
    current = useGameStore.getState().game.entities.find((e) => e.id === 'calab_pv')!.dtp!;
    expect(current.pvMax).toBe(100);
    expect(current.pvCurrent).toBe(60);
    expect(current.pvCurrent).toBeLessThanOrEqual(current.pvMax);
  });

  it('sincroniza tokens con ficha antigua al cargar bestiario manteniendo nivel y daño, sin pisar cambios manuales', () => {
    const store = useGameStore.getState();

    // 1. Token con copia antigua del bestiario (BO/BD viejos, sin cambios manuales) y 15 de daño recibido
    store.addEntity(
      makeToken({
        id: 'calab_old',
        name: 'Calabruto viejo',
        dtp: {
          monsterId: REAL_CALABRUTO.id,
          levelRatio: 0.4,
          pvCurrent: 65,
          pvMax: 80, // 15 de daño recibido
          BO: 50,
          BD: 60,
          BL: 5,
          BM: 0,
          BDM: 5,
          MM: 10,
          INI: 0,
          armor: 'cuero'
        }
      })
    );

    // 2. Token vinculado cuyo BO fue cambiado a mano por el máster
    store.addEntity(makeToken({ id: 'calab_manual', name: 'Calabruto Jefe' }));
    store.linkTokenToBestiaryMonster('calab_manual', REAL_CALABRUTO, 0.6, { makeEnemy: true });
    store.patchTokenDtp('calab_manual', { BO: 250 });

    const syncRes = useGameStore.getState().syncLinkedTokensWithBestiary([REAL_CALABRUTO]);

    // El antiguo se actualiza al Calabruto real en 0.4 (BO 118, BD 149, pvMax 60) conservando 15 de daño -> 45/60
    expect(syncRes.updatedIds).toEqual(['calab_old']);
    const updatedOld = useGameStore.getState().game.entities.find((e) => e.id === 'calab_old')!;
    expect(updatedOld.dtp!.levelRatio).toBe(0.4);
    expect(updatedOld.dtp!.BO).toBe(118);
    expect(updatedOld.dtp!.BD).toBe(149);
    expect(updatedOld.dtp!.pvMax).toBe(60);
    expect(updatedOld.dtp!.pvCurrent).toBe(45);
    expect(updatedOld.dtp!.resistanceLabel).toBe('2 – 3 asaltos recibiendo daño');

    // El editado a mano NO se sobrescribe y aparece en skippedManual
    expect(syncRes.skippedManual).toHaveLength(1);
    expect(syncRes.skippedManual[0].id).toBe('calab_manual');
    expect(syncRes.skippedManual[0].modifiedStats).toContain('BO');
    const keptManual = useGameStore.getState().game.entities.find((e) => e.id === 'calab_manual')!;
    expect(keptManual.dtp!.BO).toBe(250);
  });

  it('recalcula stats con interpolateMonsterStats, conserva el daño recibido (mínimo 0) y detecta cambios manuales', () => {
    const monster = INITIAL_BESTIARY.find((m) => m.max.pv > m.min.pv) || INITIAL_BESTIARY[0];
    const store = useGameStore.getState();

    store.addEntity(makeToken({ id: 'e_mob', name: monster.name }));
    store.linkTokenToBestiaryMonster('e_mob', monster, 0.4, { makeEnemy: true });

    const linked = useGameStore.getState().game.entities.find((e) => e.id === 'e_mob')!;
    expect(linked.dtp).toBeDefined();
    expect(getManualStatOverridesForMonster(monster, linked.dtp!)).toEqual([]);

    // Aplicar 25 puntos de daño en combate
    const oldPvMax = linked.dtp!.pvMax;
    const damage = 25;
    store.adjustTokenPv('e_mob', -damage);
    const damaged = useGameStore.getState().game.entities.find((e) => e.id === 'e_mob')!;
    expect(damaged.dtp!.pvCurrent).toBe(Math.max(0, oldPvMax - damage));

    // Subir nivel a 0.8 (Muy Fuerte): conserva exactamente el daño recibido
    const { dtp: upgraded } = recalculateTokenDtpForMonsterLevel(monster, damaged.dtp!, 0.8);
    expect(upgraded.levelRatio).toBe(0.8);
    expect(upgraded.pvMax).toBeGreaterThanOrEqual(oldPvMax);
    expect(upgraded.pvCurrent).toBe(Math.max(0, upgraded.pvMax - (oldPvMax - damaged.dtp!.pvCurrent)));
    expect(upgraded.BO).toBeGreaterThanOrEqual(damaged.dtp!.BO);

    // Bajar nivel tras daño extremo: pvCurrent nunca baja de 0
    const heavilyDamaged = { ...damaged.dtp!, pvCurrent: 0, pvMax: oldPvMax };
    const { dtp: downgraded } = recalculateTokenDtpForMonsterLevel(monster, heavilyDamaged, 0);
    expect(downgraded.pvCurrent).toBe(0);

    // Detectar estadísticas modificadas a mano
    const manualDtp = { ...damaged.dtp!, BO: damaged.dtp!.BO + 15, pvMax: damaged.dtp!.pvMax + 10 };
    const modified = getManualStatOverridesForMonster(monster, manualDtp);
    expect(modified).toContain('BO');
    expect(modified).toContain('PV máx');
  });

  it('setTokenBestiaryLevel aplica el cambio en un solo paso de Deshacer (Ctrl+Z)', () => {
    const monster = INITIAL_BESTIARY.find((m) => m.max.pv > m.min.pv) || INITIAL_BESTIARY[0];
    const store = useGameStore.getState();

    store.addEntity(makeToken({ id: 'e_undo', name: monster.name }));
    store.linkTokenToBestiaryMonster('e_undo', monster, 0.4, { makeEnemy: true });
    store.adjustTokenPv('e_undo', -12);

    const before = useGameStore.getState().game.entities.find((e) => e.id === 'e_undo')!;
    const pastLenBefore = useGameStore.getState().past.length;

    useGameStore.getState().setTokenBestiaryLevel('e_undo', monster, 0.8);

    const after = useGameStore.getState().game.entities.find((e) => e.id === 'e_undo')!;
    expect(after.dtp!.levelRatio).toBe(0.8);
    expect(after.dtp!.pvCurrent).toBe(
      Math.max(0, after.dtp!.pvMax - (before.dtp!.pvMax - before.dtp!.pvCurrent))
    );
    // Exactamente 1 paso de historial añadido
    expect(useGameStore.getState().past.length).toBe(pastLenBefore + 1);

    // Un único Ctrl+Z restaura nivel, stats y PV anteriores por completo
    useGameStore.getState().undo();
    const restored = useGameStore.getState().game.entities.find((e) => e.id === 'e_undo')!;
    expect(restored.dtp).toEqual(before.dtp);
  });

  it('UI: DtpTokenSheetEditor, DtpCombatSidebar y DtpCalculatorPanel usan el selector de 6 niveles, asaltos y sincronización', () => {
    const root = process.cwd();
    const editorSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpTokenSheetEditor.tsx'),
      'utf8'
    );
    const sidebarSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpCombatSidebar.tsx'),
      'utf8'
    );
    const calcSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpCalculatorPanel.tsx'),
      'utf8'
    );

    expect(editorSrc).toContain('aria-label="Nivel"');
    expect(editorSrc).toContain('BESTIARY_LEVEL_PRESETS');
    expect(editorSrc).toContain('PV (conserva daño)');
    expect(editorSrc).toContain('Hay estadísticas cambiadas a mano');
    expect(editorSrc).toContain('Sobrescribir y aplicar');
    expect(editorSrc).toContain('setTokenBestiaryLevel');

    // Barra de combate: selector de 6 niveles en lugar de − / +, asaltos de roldice y sincronización
    expect(sidebarSrc).toContain('aria-label={`Nivel de ${displayName}`}');
    expect(sidebarSrc).toContain('BESTIARY_LEVEL_PRESETS.map');
    expect(sidebarSrc).toContain('setTokenBestiaryLevel');
    expect(sidebarSrc).toContain('syncLinkedTokensWithBestiary');
    expect(sidebarSrc).toContain('dtp.resistanceLabel');
    expect(sidebarSrc).toContain('formatMonsterPvOriginHint');
    expect(sidebarSrc).not.toContain('Bajar nivel de');

    // Calculadora (normal y ampliada): selector de 6 niveles junto a Atacante y Objetivo + sincronización
    expect(calcSrc).toContain('aria-label={`Nivel de atacante ${attackerDisplayName}`}');
    expect(calcSrc).toContain('aria-label={`Nivel de objetivo ${defenderDisplayName}`}');
    expect(calcSrc).toContain('setTokenBestiaryLevel');
    expect(calcSrc).toContain('syncLinkedTokensWithBestiary');
  });
});

describe('2. Limpieza de almacenamiento en la nube desde la Biblioteca', () => {
  const MB = 1024 * 1024;

  const sampleCloudAssets = [
    {
      id: 'asset_small_unused',
      name: 'moneda.png',
      type: 'image',
      mime_type: 'image/png',
      size: 1 * MB,
      created_at: '2026-11-01T10:00:00Z'
    },
    {
      id: 'asset_big_map_current',
      name: 'catacumbas.webp',
      type: 'map',
      mime_type: 'image/webp',
      size: 14 * MB,
      created_at: '2026-11-05T10:00:00Z'
    },
    {
      id: 'asset_big_unused_video',
      name: 'tormenta_vieja.webm',
      type: 'video',
      mime_type: 'video/webm',
      size: 9 * MB,
      created_at: '2026-10-12T10:00:00Z'
    },
    {
      id: 'asset_saved_cloud',
      name: 'dragon.png',
      type: 'image',
      mime_type: 'image/png',
      size: 6 * MB,
      created_at: '2026-10-20T10:00:00Z'
    },
    {
      id: 'asset_active_games',
      name: 'bosque.jpg',
      type: 'map',
      mime_type: 'image/jpeg',
      size: 7 * MB,
      created_at: '2026-10-21T10:00:00Z'
    },
    {
      id: 'asset_local_browser',
      name: 'taberna.png',
      type: 'map',
      mime_type: 'image/png',
      size: 3 * MB,
      created_at: '2026-10-22T10:00:00Z'
    },
    {
      id: 'asset_music_track',
      name: 'batalla_epica.mp3',
      type: 'audio',
      mime_type: 'audio/mpeg',
      size: 8 * MB,
      created_at: '2026-10-25T10:00:00Z'
    }
  ];

  const makeMinimalGame = (
    entityAssetIds: string[],
    musicAssetIds: string[] = []
  ): Partial<GameState> => ({
    entities: entityAssetIds.map((assetId, idx) =>
      makeToken({ id: `ent_${assetId}_${idx}`, assetId })
    ),
    music: {
      playlist: musicAssetIds.map((assetId, idx) => ({
        id: `tr_${idx}`,
        name: `Track ${idx}`,
        assetId
      })),
      currentTrackId: null,
      isPlaying: false,
      volume: 0.7,
      loopTrack: true
    }
  });

  it('ordena por tamaño descendente, detecta uso en partida actual, saved_games, games, navegador local y música, y filtra correctamente', () => {
    const list = buildCloudAssetUsageList(sampleCloudAssets, [
      {
        label: 'Partida actual (Cripta)',
        musicLabel: 'Lista de música',
        game: makeMinimalGame(['asset_big_map_current'], ['asset_music_track'])
      },
      {
        label: 'Campaña del Norte',
        game: makeMinimalGame(['asset_saved_cloud'])
      },
      {
        label: 'Aventura Principal (nube)',
        game: makeMinimalGame(['asset_active_games'])
      },
      {
        label: 'One-shot local (este navegador)',
        game: makeMinimalGame(['asset_local_browser'])
      }
    ]);

    // Ordenados por tamaño descendente
    expect(list.map((i) => i.id)).toEqual([
      'asset_big_map_current', // 14 MB
      'asset_big_unused_video', // 9 MB
      'asset_music_track', // 8 MB
      'asset_active_games', // 7 MB
      'asset_saved_cloud', // 6 MB
      'asset_local_browser', // 3 MB
      'asset_small_unused' // 1 MB
    ]);

    const byId = new Map(list.map((i) => [i.id, i]));
    expect(byId.get('asset_big_map_current')!.inUse).toBe(true);
    expect(byId.get('asset_big_map_current')!.usedIn).toEqual(['Partida actual (Cripta)']);

    expect(byId.get('asset_saved_cloud')!.inUse).toBe(true);
    expect(byId.get('asset_saved_cloud')!.usedIn).toEqual(['Campaña del Norte']);

    expect(byId.get('asset_active_games')!.inUse).toBe(true);
    expect(byId.get('asset_active_games')!.usedIn).toEqual(['Aventura Principal (nube)']);

    expect(byId.get('asset_local_browser')!.inUse).toBe(true);
    expect(byId.get('asset_local_browser')!.usedIn).toEqual(['One-shot local (este navegador)']);

    expect(byId.get('asset_music_track')!.inUse).toBe(true);
    expect(byId.get('asset_music_track')!.usedIn).toEqual(['Lista de música']);

    expect(byId.get('asset_big_unused_video')!.inUse).toBe(false);
    expect(byId.get('asset_small_unused')!.inUse).toBe(false);

    // Filtros: Todo, Sin usar, Más de 5 MB
    expect(filterCloudAssetUsage(list, 'all')).toHaveLength(7);
    expect(filterCloudAssetUsage(list, 'unused').map((i) => i.id)).toEqual([
      'asset_big_unused_video',
      'asset_small_unused'
    ]);
    expect(
      filterCloudAssetUsage(list, 'over_5mb').every((i) => i.sizeBytes > LARGE_ASSET_THRESHOLD_BYTES)
    ).toBe(true);
    expect(filterCloudAssetUsage(list, 'over_5mb')).toHaveLength(5);

    // Cálculo de espacio a liberar ignora assets "En uso" aunque se pasen en el Set
    const freed = computeSelectedFreedBytes(
      list,
      new Set(['asset_big_unused_video', 'asset_small_unused', 'asset_big_map_current'])
    );
    expect(freed).toBe(10 * MB);
  });

  it('deleteUnusedCloudAssets bloquea el borrado de assets en uso, usa deleteAssetComplete y notifica refresco del indicador', async () => {
    const list = buildCloudAssetUsageList(sampleCloudAssets, [
      {
        label: 'Partida actual',
        musicLabel: 'Lista de música',
        game: makeMinimalGame(['asset_big_map_current'], ['asset_music_track'])
      }
    ]);

    const deleteSpy = vi.fn(async (_id: string) => {});
    const refreshSpy = vi.fn();
    const unsub = onCloudStorageChanged(refreshSpy);

    try {
      const res = await deleteUnusedCloudAssets(
        ['asset_big_unused_video', 'asset_big_map_current', 'asset_small_unused'],
        list,
        deleteSpy
      );

      expect(res.deletedIds).toEqual(['asset_big_unused_video', 'asset_small_unused']);
      expect(res.skippedInUseIds).toEqual(['asset_big_map_current']);
      expect(res.failedIds).toEqual([]);
      expect(deleteSpy).toHaveBeenCalledTimes(2);
      expect(deleteSpy).toHaveBeenCalledWith('asset_big_unused_video');
      expect(deleteSpy).toHaveBeenCalledWith('asset_small_unused');
      expect(deleteSpy).not.toHaveBeenCalledWith('asset_big_map_current');
      expect(refreshSpy).toHaveBeenCalledTimes(1);
    } finally {
      unsub();
    }
  });

  it('UI: StorageIndicator tiene botón "Ver qué ocupa" y CloudStorageCleanupModal cumple filtros, bloqueo En uso, confirmación y deleteAssetComplete', () => {
    const root = process.cwd();
    const indicatorSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/StorageIndicator.tsx'),
      'utf8'
    );
    const modalSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/CloudStorageCleanupModal.tsx'),
      'utf8'
    );
    const cleanupModSrc = fs.readFileSync(
      path.join(root, 'src/modules/sync/cloudStorageCleanup.ts'),
      'utf8'
    );

    expect(indicatorSrc).toContain('Almacenamiento nube');
    expect(indicatorSrc).toContain('Ver qué ocupa');
    expect(indicatorSrc).toContain('CloudStorageCleanupModal');
    expect(indicatorSrc).toContain('onCloudStorageChanged');

    expect(modalSrc).toContain('Todo (');
    expect(modalSrc).toContain('Sin usar (');
    expect(modalSrc).toContain('Más de 5 MB (');
    expect(modalSrc).toContain('Se liberarían:');
    expect(modalSrc).toContain('Borrar seleccionados');
    expect(modalSrc).toContain('disabled={checkboxDisabled}');
    expect(modalSrc).toContain('En uso en:');

    expect(cleanupModSrc).toContain("from('library_assets')");
    expect(cleanupModSrc).toContain("from('saved_games')");
    expect(cleanupModSrc).toContain("from('games')");
    expect(cleanupModSrc).toContain('db.savedGames');
    expect(cleanupModSrc).toContain('cloudSync.deleteAssetComplete');
  });
});
