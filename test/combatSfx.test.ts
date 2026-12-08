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
      storage: {
        from: () => ({
          createSignedUrl: (storagePath: string) =>
            Promise.resolve({ data: { signedUrl: `https://signed.test/${storagePath}` }, error: null })
        })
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
        if (table === 'library_assets') {
          return {
            select: () => ({
              in: (_col: string, ids: string[]) =>
                Promise.resolve({
                  data: ids.map((id) => ({
                    id,
                    storage_path: `shared/audio/${id}.mp3`,
                    type: 'audio',
                    mime_type: 'audio/mpeg',
                    name: `Custom SFX ${id}`
                  })),
                  error: null
                })
            })
          };
        }
        return {};
      }
    }
  };
});

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import JSZip from 'jszip';
import { db, getAsset } from '../src/db/dexie';
import { useGameStore } from '../src/stores/useGameStore';
import {
  BUILTIN_SFX_LIST,
  SFX_CATEGORIES,
  SFX_CUSTOM_MAX_BYTES,
  customAssetToSfxEntry,
  filterSfxEntries,
  getSuggestedSfxForAttackResult,
  isCustomSfxAsset,
  isSupportedCustomSfxFile,
  validateCustomSfxFile
} from '../src/modules/audio/sfxCatalog';
import {
  decodeWavArrayBuffer,
  encodePcmToWavBlob,
  normalizeVolumePcm,
  processCustomSfxBlob,
  trimSilencePcm
} from '../src/modules/audio/sfxProcessor';
import { CustomSfxUploadModal } from '../src/ui/master/components/CustomSfxUploadModal';
import { MAX_RECENT_SFX, sfxManager } from '../src/modules/audio/sfxManager';
import { setCustomSfxAssetCategory, uploadCustomSfxAsset } from '../src/modules/audio/sfxUpload';
import { cloudSync } from '../src/modules/sync/cloudSync';
import { onlineRoomManager } from '../src/modules/online/onlineRoomManager';
import { syncChannel } from '../src/modules/sync/syncChannel';
import { saveAutoSaveToDb, saveGameToDb } from '../src/modules/persistence/saveManager';
import { saveGameToCloudSaved } from '../src/modules/persistence/cloudSavedGames';
import { cloudGameSync } from '../src/modules/persistence/cloudGameSync';
import { exportVttSave } from '../src/modules/persistence/exporter';
import { authManager } from '../src/modules/auth/authManager';
import { CombatSfxBar } from '../src/ui/master/components/dtp/CombatSfxBar';
import { DtpCalculatorPanel } from '../src/ui/master/components/dtp/DtpCalculatorPanel';
import type { ResolveAttackOutput } from '../src/modules/dtp/dtpCalculator';

function makeAttackResult(overrides: Partial<ResolveAttackOutput>): ResolveAttackOutput {
  return {
    type: 'hit',
    diceTotal: 80,
    parts: [],
    bonusTotal: 40,
    magicBonus: 0,
    finalRoll: 120,
    displayBonus: 40,
    penaltyTotal: 0,
    armorKey: 'cuero',
    armorName: 'Cuero',
    tableKey: 'wat1',
    meta: {} as any,
    pv: 10,
    crit: null,
    critMod: null,
    critTables: ['filo'],
    critTypeLabel: 'Filo',
    isMagic: false,
    isDirectTotal: false,
    pifiaTable: 'cuerpo',
    ...overrides
  };
}

describe('Efectos de sonido en combate (SFX)', () => {
  const prevAudio = (globalThis as any).Audio;

  beforeEach(async () => {
    savedGamesTable.clear();
    gamesTable.clear();
    await db.assets.clear();
    await db.savedGames.clear();
    await db.autoSave.clear();
    useGameStore.getState().resetGame();
    vi.spyOn(authManager, 'isAuthenticated').mockReturnValue(true);
    vi.spyOn(authManager, 'getUser').mockReturnValue({ id: 'user_master_1', email: 'gm@test.local' } as any);
  });

  afterEach(() => {
    (globalThis as any).Audio = prevAudio;
    vi.restoreAllMocks();
  });

  it('1. Biblioteca base CC0 en public/sfx/: originales + Momentos épicos, < 5 MB en total, todas las categorías y LICENSES.md completo', () => {
    expect(BUILTIN_SFX_LIST.length).toBeGreaterThanOrEqual(40);
    expect(BUILTIN_SFX_LIST.length).toBeLessThanOrEqual(55);

    const sfxRoot = path.join(process.cwd(), 'public');
    let totalBytes = 0;

    const licensesPath = path.join(sfxRoot, 'sfx', 'LICENSES.md');
    expect(fs.existsSync(licensesPath)).toBe(true);
    const licensesText = fs.readFileSync(licensesPath, 'utf8');
    expect(licensesText).toContain('CC0 1.0');

    for (const cat of SFX_CATEGORIES) {
      expect(BUILTIN_SFX_LIST.some((item) => item.category === cat.id)).toBe(true);
    }

    for (const entry of BUILTIN_SFX_LIST) {
      expect(entry.url).toMatch(/^\/sfx\/.+\.(ogg|mp3)$/);
      const fullPath = path.join(sfxRoot, entry.url!.replace(/^\//, ''));
      expect(fs.existsSync(fullPath)).toBe(true);
      const stat = fs.statSync(fullPath);
      expect(stat.size).toBeGreaterThan(500);
      totalBytes += stat.size;

      // Cada archivo figura documentado en LICENSES.md
      const rel = entry.url!.replace(/^\/sfx\//, '');
      expect(licensesText).toContain(rel);
    }

    expect(totalBytes).toBeLessThan(5 * 1024 * 1024);
  });

  it('2. Sugerencias según el tipo de resultado (crítico, daño alto, pifia, fallo) sin reproducir jamás automáticamente', () => {
    const audioCtorSpy = vi.fn();
    (globalThis as any).Audio = audioCtorSpy;

    // 1. Crítico -> prioriza Momentos épicos e incluye "Crítico" y "Grito"
    const critRes = makeAttackResult({ pv: 18, crit: 'C', critMod: 0 });
    const critSugs = getSuggestedSfxForAttackResult(critRes);
    expect(critSugs.length).toBeGreaterThanOrEqual(3);
    expect(critSugs.length).toBeLessThanOrEqual(4);
    expect(critSugs[0].sfx.category).toBe('momentos');
    expect(critSugs.map((s) => s.label)).toContain('Crítico');
    expect(critSugs.map((s) => s.label)).toContain('Grito');

    // 2. Daño alto sin crítico -> prioriza Momentos épicos e incluye "Golpe" y "Gemido"
    const highDmgRes = makeAttackResult({ pv: 22, crit: null });
    const highSugs = getSuggestedSfxForAttackResult(highDmgRes);
    expect(highSugs.length).toBeGreaterThanOrEqual(3);
    expect(highSugs.length).toBeLessThanOrEqual(4);
    expect(highSugs[0].sfx.category).toBe('momentos');
    expect(highSugs.map((s) => s.label)).toContain('Golpe');
    expect(highSugs.map((s) => s.label)).toContain('Gemido');

    // 3. Pifia -> incluye "Fallo"
    const fumbleRes = makeAttackResult({ type: 'pifia', pv: 0, crit: null });
    const fumbleSugs = getSuggestedSfxForAttackResult(fumbleRes);
    expect(fumbleSugs.length).toBeGreaterThanOrEqual(3);
    expect(fumbleSugs.map((s) => s.label)).toContain('Fallo');

    // 4. Ataque fallado (sin daño) -> incluye "Choque/escudo"
    const missRes = makeAttackResult({ type: 'fail', pv: 0, crit: null });
    const missSugs = getSuggestedSfxForAttackResult(missRes);
    expect(missSugs.length).toBeGreaterThanOrEqual(3);
    expect(missSugs.map((s) => s.label)).toContain('Choque/escudo');

    // Renderizar CombatSfxBar con resultado crítico muestra la barra y las sugerencias pero NUNCA dispara audio solo
    const barHtml = renderToStaticMarkup(
      React.createElement(CombatSfxBar, { attackResult: critRes, largeMode: false })
    );
    expect(barHtml).toContain('🔊 Sonido');
    expect(barHtml).toContain('Crítico');
    expect(barHtml).toContain('Grito');
    expect(barHtml).toContain('Volumen de efectos de sonido');
    expect(audioCtorSpy).not.toHaveBeenCalled();

    // Aparece tanto en calculadora normal como en ampliada (largeMode=true)
    const normalCalcHtml = renderToStaticMarkup(
      React.createElement(DtpCalculatorPanel, { largeMode: false })
    );
    const largeCalcHtml = renderToStaticMarkup(
      React.createElement(DtpCalculatorPanel, { largeMode: true })
    );
    expect(normalCalcHtml).toContain('data-combat-sfx-bar="true"');
    expect(largeCalcHtml).toContain('data-combat-sfx-bar="true"');
    expect(audioCtorSpy).not.toHaveBeenCalled();

    // Verificar que la fila de sonido aparece justo debajo de las etiquetas del resultado y ENCIMA de la tabla de críticos
    const calcSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/ui/master/components/dtp/DtpCalculatorPanel.tsx'),
      'utf8'
    );
    const critBadgeIdx = calcSrc.indexOf('⚡ Crítico {attackResult.crit}');
    const sfxBarIdx = calcSrc.indexOf('<CombatSfxBar attackResult={attackResult}');
    const inlineCritTableIdx = calcSrc.indexOf('/* CRÍTICO INLINE');
    expect(critBadgeIdx).toBeGreaterThan(-1);
    expect(sfxBarIdx).toBeGreaterThan(critBadgeIdx);
    expect(inlineCritTableIdx).toBeGreaterThan(sfxBarIdx);

    // Buscador por texto y categoría
    const magicMatches = filterSfxEntries(BUILTIN_SFX_LIST, 'fuego', 'magia');
    expect(magicMatches.length).toBeGreaterThan(0);
    expect(magicMatches.every((m) => m.category === 'magia')).toBe(true);
  });

  it('3. Recientes (máximo 5) y volumen independiente del volumen de la música', () => {
    const initialMusicVol = useGameStore.getState().game.music.volume;
    sfxManager.setVolume(0.35);
    expect(sfxManager.getVolume()).toBe(0.35);
    expect(useGameStore.getState().game.music.volume).toBe(initialMusicVol);

    const ids = [
      'builtin:espada-1',
      'builtin:golpe-seco-1',
      'builtin:grito-1',
      'builtin:escudo-1',
      'builtin:fuego-magico',
      'builtin:critico-tajo',
      'builtin:espada-1' // repetido -> pasa a primera posición sin duplicarse
    ];
    for (const id of ids) {
      sfxManager.recordRecent(id);
    }
    const recents = sfxManager.getRecentIds();
    expect(recents).toHaveLength(MAX_RECENT_SFX);
    expect(recents[0]).toBe('builtin:espada-1');
    expect(new Set(recents).size).toBe(MAX_RECENT_SFX);
  });

  it('4. El evento efímero SFX_PLAY llega a los jugadores remotos y NO a la TV, y nada queda en la partida guardada', async () => {
    const playedUrls: Array<{ url: string; volume: number }> = [];
    (globalThis as any).Audio = class MockAudio {
      public volume = 1;
      private url: string;
      constructor(url: string) {
        this.url = url;
      }
      addEventListener() {}
      play() {
        playedUrls.push({ url: this.url, volume: this.volume });
        return Promise.resolve();
      }
    };

    // Simular sala online abierta como máster capturando los mensajes broadcast enviados
    const sentMessages: any[] = [];
    vi.spyOn(onlineRoomManager, 'isRoomActive').mockReturnValue(true);
    const prevChannel = (onlineRoomManager as any).channel;
    const prevIsMaster = (onlineRoomManager as any).isMaster;
    (onlineRoomManager as any).channel = {
      send: async (envelope: any) => {
        sentMessages.push(envelope.payload);
      }
    };
    (onlineRoomManager as any).isMaster = true;

    const tvChannelSpy = vi.spyOn(syncChannel, 'sendState');

    try {
      const beforeUpdatedAt = useGameStore.getState().game.updatedAt;

      // 1. Reproducir sonido incluido desde el máster
      await sfxManager.playAsMaster('builtin:critico-tajo', 0.6);

      // Suena localmente en el máster
      expect(playedUrls).toContainEqual({ url: '/sfx/critico/critico-tajo.ogg', volume: 0.6 });
      // Se envía por canal online a remotos
      expect(sentMessages).toHaveLength(1);
      expect(sentMessages[0].type).toBe('SFX_PLAY');
      expect(sentMessages[0].payload.soundId).toBe('builtin:critico-tajo');
      expect(sentMessages[0].payload.volume).toBe(0.6);
      // NO se envía nada a la TV por syncChannel ni se altera GameState
      expect(tvChannelSpy).not.toHaveBeenCalled();
      expect(useGameStore.getState().game.updatedAt).toBe(beforeUpdatedAt);

      // 2. Reproducir sonido propio -> firma URL para remotos
      await sfxManager.playAsMaster('sfx_custom_42', 0.8);
      expect(sentMessages).toHaveLength(2);
      expect(sentMessages[1].type).toBe('SFX_PLAY');
      expect(sentMessages[1].payload.soundId).toBe('sfx_custom_42');
      expect(sentMessages[1].payload.signedUrl).toBe('https://signed.test/shared/audio/sfx_custom_42.mp3');

      // 3. Simular recepción en jugador remoto (sin tener el sonido propio en Dexie)
      const receivedByRemote: any[] = [];
      const unsub = onlineRoomManager.onSfxPlay((p) => receivedByRemote.push(p));
      (onlineRoomManager as any).isMaster = false;
      await (onlineRoomManager as any).handleIncomingMessage(sentMessages[0]);
      expect(receivedByRemote).toHaveLength(1);
      expect(receivedByRemote[0].soundId).toBe('builtin:critico-tajo');
      unsub();

      // Al ejecutar playFromRemoteEvent en remoto para un builtin, carga desde /sfx/...
      playedUrls.length = 0;
      const okBuiltin = await sfxManager.playFromRemoteEvent(sentMessages[0].payload);
      expect(okBuiltin).toBe(true);
      expect(playedUrls[0]).toEqual({ url: '/sfx/critico/critico-tajo.ogg', volume: 0.6 });

      // Verificar en código que PlayersApp (TV) y syncChannel NO tienen nada de SFX_PLAY
      const playersAppSrc = fs.readFileSync(
        path.join(process.cwd(), 'src/ui/players/PlayersApp.tsx'),
        'utf8'
      );
      const syncChannelSrc = fs.readFileSync(
        path.join(process.cwd(), 'src/modules/sync/syncChannel.ts'),
        'utf8'
      );
      expect(playersAppSrc).not.toContain('sfxManager');
      expect(playersAppSrc).not.toContain('SFX_PLAY');
      expect(syncChannelSrc).not.toContain('SFX_PLAY');

      // 4. Nada queda en la partida guardada (Dexie, saved_games, games, .vttsave)
      const gameToSave = {
        ...useGameStore.getState().game,
        cloudSavedId: 'cloud_sfx_test',
        cloudSavedName: 'Partida SFX',
        cloudSavedOwner: 'Carlos'
      };
      await saveGameToDb(gameToSave);
      await saveAutoSaveToDb(gameToSave);
      await saveGameToCloudSaved({
        id: 'cloud_sfx_test',
        name: 'Partida SFX',
        owner: 'Carlos',
        game: gameToSave
      });
      await cloudGameSync.saveGameToCloud(gameToSave, { explicit: true });
      const blob = await exportVttSave(gameToSave);
      const zip = await JSZip.loadAsync(await blob.arrayBuffer());
      const exportedJson = await zip.file('game.json')!.async('text');

      expect(exportedJson).not.toContain('builtin:critico-tajo');
      expect(exportedJson).not.toContain('sfx_custom_42');
      expect(JSON.stringify(savedGamesTable.get('cloud_sfx_test')?.data)).not.toContain('builtin:critico-tajo');
      expect(JSON.stringify(gamesTable.get('default')?.state)).not.toContain('builtin:critico-tajo');
    } finally {
      (onlineRoomManager as any).channel = prevChannel;
      (onlineRoomManager as any).isMaster = prevIsMaster;
    }
  });

  it('5. Sonidos propios: límite estricto de 2 MB, categoría asignable y sincronización en la nube', async () => {
    const enqueueSpy = vi.spyOn(cloudSync, 'enqueueUpload').mockImplementation(() => {});

    // 1. Archivo por encima de 2 MB -> rechazado, no guardado ni encolado
    const tooLarge = new Blob([new Uint8Array(SFX_CUSTOM_MAX_BYTES + 1)], { type: 'audio/mpeg' });
    const rejected = await uploadCustomSfxAsset(tooLarge, 'monstruos', 'rugido-enorme.mp3');
    expect(rejected.ok).toBe(false);
    expect(rejected.error).toContain('2 MB');
    expect(enqueueSpy).not.toHaveBeenCalled();
    expect(await db.assets.count()).toBe(0);

    // 2. Archivo no-audio -> rechazado
    expect(validateCustomSfxFile({ name: 'mapa.png', size: 1024, type: 'image/png' }).ok).toBe(false);

    // 3. Archivo exacto de 2 MB -> aceptado
    expect(validateCustomSfxFile({ name: 'exacto.ogg', size: SFX_CUSTOM_MAX_BYTES, type: 'audio/ogg' }).ok).toBe(true);

    // 4. Archivo válido de 120 KB -> guardado en Dexie con type 'audio', tags SFX + categoría y sincronizado en la nube
    const validBlob = new Blob([new Uint8Array(120 * 1024)], { type: 'audio/ogg' });
    const uploaded = await uploadCustomSfxAsset(validBlob, 'monstruos', 'rugido-dragon.ogg');
    expect(uploaded.ok).toBe(true);
    expect(uploaded.asset).toBeDefined();
    expect(uploaded.asset?.type).toBe('audio');
    expect(uploaded.asset?.name).toBe('rugido-dragon');
    expect(isCustomSfxAsset(uploaded.asset!)).toBe(true);
    expect(customAssetToSfxEntry(uploaded.asset!).category).toBe('monstruos');
    expect(enqueueSpy).toHaveBeenCalledWith(uploaded.asset!.id);

    const stored = await getAsset(uploaded.asset!.id);
    expect(stored?.tags).toEqual(['sfx', 'sfx-cat:monstruos']);

    // 5. Reasignar categoría actualiza tags y re-encola en nube
    await setCustomSfxAssetCategory(uploaded.asset!.id, 'critico');
    const updated = await getAsset(uploaded.asset!.id);
    expect(customAssetToSfxEntry(updated!).category).toBe('critico');
    expect(enqueueSpy).toHaveBeenCalledTimes(2);
  });

  it('6. Categoría "Momentos épicos": 8–10 mezclas CC0 derivadas presentes en el catálogo y priorizadas en críticos/daño alto', () => {
    const momentosCat = SFX_CATEGORIES.find((c) => c.id === 'momentos');
    expect(momentosCat).toBeDefined();
    expect(momentosCat?.label).toBe('Momentos épicos');

    const momentos = BUILTIN_SFX_LIST.filter((item) => item.category === 'momentos');
    expect(momentos.length).toBeGreaterThanOrEqual(8);
    expect(momentos.length).toBeLessThanOrEqual(10);

    const names = momentos.map((m) => m.name);
    expect(names).toContain('Crítico brutal');
    expect(names).toContain('Golpe demoledor');
    expect(names).toContain('Desenvainar y cargar');
    expect(names).toContain('Monstruo herido');
    expect(names).toContain('Hechizo devastador');
    expect(names).toContain('Pifia ridícula');
    expect(names).toContain('Ataque de bestia');
    expect(names).toContain('Muerte del enemigo');

    const licensesText = fs.readFileSync(path.join(process.cwd(), 'public/sfx/LICENSES.md'), 'utf8');
    expect(licensesText).toContain('Momentos épicos');
    expect(licensesText).toContain('Derivado CC0');

    // Crítico mágico también prioriza "Hechizo devastador"
    const magicCritSugs = getSuggestedSfxForAttackResult(
      makeAttackResult({ pv: 24, crit: 'D', isMagic: true })
    );
    expect(magicCritSugs[0].sfx.id).toBe('builtin:momento-hechizo-devastador');
  });

  it('7. Subida mejorada: acepta WAV/FLAC, recorta silencio, normaliza, limita a 6 s y comprime WAV > 2 MB por debajo de 2 MB', async () => {
    const enqueueSpy = vi.spyOn(cloudSync, 'enqueueUpload').mockImplementation(() => {});

    // 1. Acepta .wav y .flac
    expect(isSupportedCustomSfxFile({ name: 'rugido.wav', type: 'audio/wav' })).toBe(true);
    expect(isSupportedCustomSfxFile({ name: 'explosion.flac', type: 'audio/flac' })).toBe(true);
    expect(validateCustomSfxFile({ name: 'explosion.flac', size: 512 * 1024, type: 'audio/flac' }).ok).toBe(true);

    // 2. Generar un WAV estéreo real > 2.5 MB (16 s @ 44.1 kHz, 16-bit stereo ≈ 2.82 MB)
    //    con 2 s de silencio al inicio, 12 s de señal baja (~ -30 dB) y 2 s de silencio al final
    const sampleRate = 44100;
    const totalSec = 16;
    const totalSamples = sampleRate * totalSec;
    const left = new Float32Array(totalSamples);
    const right = new Float32Array(totalSamples);
    const quietAmp = 0.035; // ~ -29 dB
    for (let i = sampleRate * 2; i < sampleRate * 14; i++) {
      const t = i / sampleRate;
      const tone = Math.sin(2 * Math.PI * 220 * t) * quietAmp;
      left[i] = tone;
      right[i] = tone * 0.9;
    }
    const largeWavBlob = encodePcmToWavBlob({
      sampleRate,
      channels: [left, right],
      durationSec: totalSec
    });
    expect(largeWavBlob.size).toBeGreaterThan(SFX_CUSTOM_MAX_BYTES);

    // 3. Comprobar recorte de silencio y normalización directamente en PCM
    const decoded = decodeWavArrayBuffer(await largeWavBlob.arrayBuffer())!;
    expect(decoded).not.toBeNull();
    const trimmed = trimSilencePcm(decoded);
    expect(trimmed.durationSec).toBeLessThan(12.2);
    expect(trimmed.durationSec).toBeGreaterThan(11.8);

    const normalized = normalizeVolumePcm(trimmed);
    let peakAfter = 0;
    for (let i = 0; i < normalized.channels[0].length; i++) {
      const a = Math.abs(normalized.channels[0][i]);
      if (a > peakAfter) peakAfter = a;
    }
    expect(peakAfter).toBeGreaterThan(quietAmp * 4);
    expect(peakAfter).toBeLessThanOrEqual(0.9); // Techo ~ -1 dBTP

    // 4. Pipeline completo: recorta silencio, limita a 6 s, normaliza y comprime a MP3 < 2 MB
    const processed = await processCustomSfxBlob(
      Object.assign(largeWavBlob, { name: 'dragon-enorme.wav' }),
      { trimSilence: true, normalizeVolume: true, maxDurationSec: 6 }
    );
    expect(processed.wasCompressed).toBe(true);
    expect(processed.mimeType).toBe('audio/mpeg');
    expect(processed.fileName).toBe('dragon-enorme.mp3');
    expect(processed.processedDurationSec).toBeLessThanOrEqual(6.05);
    expect(processed.processedSizeBytes).toBeLessThan(SFX_CUSTOM_MAX_BYTES);
    expect(processed.processedSizeBytes).toBeGreaterThan(10 * 1024);

    // 5. uploadCustomSfxAsset comprime automáticamente el WAV > 2 MB y lo guarda en Biblioteca + nube
    const uploaded = await uploadCustomSfxAsset(largeWavBlob, 'momentos', 'dragon-enorme.wav');
    expect(uploaded.ok).toBe(true);
    expect(uploaded.asset).toBeDefined();
    expect(uploaded.asset?.mimeType).toBe('audio/mpeg');
    expect(uploaded.asset!.blob.size).toBeLessThan(SFX_CUSTOM_MAX_BYTES);
    expect(enqueueSpy).toHaveBeenCalledWith(uploaded.asset!.id);

    // 6. Modal de preparación incluye escucha previa, recorte de silencio, normalización y límite de 6 s
    const fakeFile = new File([largeWavBlob], 'dragon-enorme.wav', { type: 'audio/wav' });
    const modalHtml = renderToStaticMarkup(
      React.createElement(CustomSfxUploadModal, {
        file: fakeFile,
        initialCategory: 'momentos',
        onClose: () => {},
        onUploaded: () => {}
      })
    );
    expect(modalHtml).toContain('Escuchar antes de subir');
    expect(modalHtml).toContain('Recortar silencio inicial y final');
    expect(modalHtml).toContain('Normalizar volumen');
    expect(modalHtml).toContain('Máx. 6 s');
  });
});
