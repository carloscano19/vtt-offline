/**
 * cloudStorageCleanup.ts — Auditoría y limpieza de assets en la nube (`vtt.library_assets`).
 *
 * Comprueba en qué partidas o listas de música se utiliza cada asset:
 * - Partida actual (useGameStore)
 * - Partidas guardadas en la nube (`vtt.saved_games`)
 * - Partida activa en la nube (`vtt.games`)
 * - Partidas guardadas en este navegador (Dexie `savedGames` y `autoSave`)
 * - Lista de música (`game.music.playlist`) de todas las anteriores
 */

import { supabase } from '../supabase/supabaseClient';
import { authManager } from '../auth/authManager';
import { db } from '../../db/dexie';
import { useGameStore } from '../../stores/useGameStore';
import { cloudSync } from './cloudSync';
import type { GameState } from '../../types/game';

export const LARGE_ASSET_THRESHOLD_BYTES = 5 * 1024 * 1024; // 5 MB

export type CloudCleanupFilter = 'all' | 'unused' | 'over_5mb';

export interface CloudLibraryAssetRow {
  id: string;
  name?: string | null;
  type?: string | null;
  mime_type?: string | null;
  size?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
  storage_path?: string | null;
}

export interface CloudAssetUsageSource {
  label: string;
  musicLabel?: string;
  game: Partial<GameState> | null | undefined;
}

export interface CloudAssetUsageEntry {
  id: string;
  name: string;
  type: string;
  mimeType: string;
  sizeBytes: number;
  dateIso: string | null;
  inUse: boolean;
  usedIn: string[];
}

export interface CloudAssetUsageReport {
  items: CloudAssetUsageEntry[];
  totalBytes: number;
  warnings: string[];
  incompleteUsageScan: boolean;
}

const storageChangeListeners = new Set<() => void>();

export function onCloudStorageChanged(listener: () => void): () => void {
  storageChangeListeners.add(listener);
  return () => {
    storageChangeListeners.delete(listener);
  };
}

export function notifyCloudStorageChanged(): void {
  for (const listener of storageChangeListeners) {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  }
}

/**
 * Extrae todos los `assetId` usados por entidades y por la lista de música de un `GameState`.
 */
export function collectAssetIdsFromGameState(game: Partial<GameState> | null | undefined): {
  entityAssetIds: Set<string>;
  musicAssetIds: Set<string>;
} {
  const entityAssetIds = new Set<string>();
  const musicAssetIds = new Set<string>();

  if (!game || typeof game !== 'object') {
    return { entityAssetIds, musicAssetIds };
  }

  if (Array.isArray(game.entities)) {
    for (const ent of game.entities) {
      if (ent && typeof ent.assetId === 'string' && ent.assetId.trim().length > 0) {
        entityAssetIds.add(ent.assetId.trim());
      }
    }
  }

  const playlist = game.music?.playlist;
  if (Array.isArray(playlist)) {
    for (const track of playlist) {
      if (track && typeof track.assetId === 'string' && track.assetId.trim().length > 0) {
        musicAssetIds.add(track.assetId.trim());
      }
    }
  }

  return { entityAssetIds, musicAssetIds };
}

/**
 * Combina las filas de `vtt.library_assets` con las fuentes de uso y ordena por tamaño descendente.
 */
export function buildCloudAssetUsageList(
  cloudAssets: readonly CloudLibraryAssetRow[],
  usageSources: readonly CloudAssetUsageSource[]
): CloudAssetUsageEntry[] {
  const usedInMap = new Map<string, Set<string>>();

  const markUsed = (assetId: string, label: string) => {
    let set = usedInMap.get(assetId);
    if (!set) {
      set = new Set<string>();
      usedInMap.set(assetId, set);
    }
    set.add(label);
  };

  for (const source of usageSources) {
    const { entityAssetIds, musicAssetIds } = collectAssetIdsFromGameState(source.game);
    for (const id of entityAssetIds) {
      markUsed(id, source.label);
    }
    const musicLabel = source.musicLabel || `Lista de música (${source.label})`;
    for (const id of musicAssetIds) {
      markUsed(id, musicLabel);
    }
  }

  const entries: CloudAssetUsageEntry[] = cloudAssets.map((row) => {
    const sizeBytes = Math.max(0, Number(row.size) || 0);
    const usedIn = Array.from(usedInMap.get(row.id) || []);
    return {
      id: row.id,
      name: (row.name || '').trim() || `Asset ${row.id}`,
      type: (row.type || 'image').trim(),
      mimeType: (row.mime_type || '').trim(),
      sizeBytes,
      dateIso: row.created_at || row.updated_at || null,
      inUse: usedIn.length > 0,
      usedIn
    };
  });

  entries.sort(
    (a, b) =>
      b.sizeBytes - a.sizeBytes ||
      a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })
  );

  return entries;
}

export function filterCloudAssetUsage(
  items: readonly CloudAssetUsageEntry[],
  filter: CloudCleanupFilter
): CloudAssetUsageEntry[] {
  if (filter === 'unused') {
    return items.filter((item) => !item.inUse);
  }
  if (filter === 'over_5mb') {
    return items.filter((item) => item.sizeBytes > LARGE_ASSET_THRESHOLD_BYTES);
  }
  return [...items];
}

/**
 * Calcula los bytes totales que se liberarían con la selección actual
 * (ignorando por seguridad cualquier asset marcado como "En uso").
 */
export function computeSelectedFreedBytes(
  items: readonly CloudAssetUsageEntry[],
  selectedIds: ReadonlySet<string>
): number {
  let total = 0;
  for (const item of items) {
    if (!item.inUse && selectedIds.has(item.id)) {
      total += item.sizeBytes;
    }
  }
  return total;
}

export function formatAssetMb(bytes: number): string {
  const mb = Math.max(0, bytes) / (1024 * 1024);
  if (mb >= 100) return `${mb.toFixed(1)} MB`;
  return `${mb.toFixed(2)} MB`;
}

export function formatCloudAssetDate(iso: string | null): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '—';
  try {
    return new Date(ts).toLocaleDateString('es-ES', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  } catch {
    return iso.slice(0, 10);
  }
}

export function getAssetTypeLabel(type: string, mimeType = ''): string {
  const t = type.toLowerCase();
  const m = mimeType.toLowerCase();
  if (t === 'map') return 'Mapa';
  if (t === 'video' || m.startsWith('video/')) return 'Vídeo';
  if (t === 'gif' || m === 'image/gif') return 'GIF';
  if (t === 'audio' || m.startsWith('audio/')) return 'Audio';
  return 'Imagen';
}

/**
 * Consulta `vtt.library_assets` y todas las partidas/listas de música para saber qué ocupa espacio y qué está en uso.
 */
export async function fetchCloudAssetUsageReport(): Promise<CloudAssetUsageReport> {
  if (!supabase || !authManager.isAuthenticated()) {
    return {
      items: [],
      totalBytes: 0,
      warnings: ['No hay sesión activa en la nube.'],
      incompleteUsageScan: true
    };
  }

  const warnings: string[] = [];
  let incompleteUsageScan = false;

  const { data: assetsData, error: assetsErr } = await supabase
    .from('library_assets')
    .select('id, name, type, mime_type, size, created_at, updated_at, storage_path');

  if (assetsErr) {
    throw new Error(assetsErr.message || 'No se pudo leer vtt.library_assets');
  }

  const cloudAssets = (assetsData || []) as CloudLibraryAssetRow[];
  const usageSources: CloudAssetUsageSource[] = [];

  // 1. Partida actual en memoria (incluye lista de música actual)
  const currentGame = useGameStore.getState().game;
  const currentGameName = (currentGame?.name || '').trim();
  usageSources.push({
    label: currentGameName ? `Partida actual (${currentGameName})` : 'Partida actual',
    musicLabel: 'Lista de música',
    game: currentGame
  });

  // 2. Consultas paralelas: vtt.saved_games, vtt.games y partidas guardadas locales en Dexie
  const [savedCloudRes, activeCloudRes, localSavedGames, localAutoSaves] = await Promise.all([
    Promise.resolve(supabase.from('saved_games').select('id, name, data')).catch((err: any) => ({
      data: null,
      error: err
    })),
    Promise.resolve(supabase.from('games').select('id, name, state')).catch((err: any) => ({
      data: null,
      error: err
    })),
    db.savedGames
      .toArray()
      .catch((err) => {
        warnings.push(`No se pudieron leer las partidas locales del navegador: ${err?.message || err}`);
        return [];
      }),
    db.autoSave
      .toArray()
      .catch(() => [])
  ]);

  if (savedCloudRes.error) {
    incompleteUsageScan = true;
    warnings.push(
      `No se pudo comprobar vtt.saved_games (${savedCloudRes.error.message || 'error de red'}). Borrado bloqueado por seguridad.`
    );
  } else if (Array.isArray(savedCloudRes.data)) {
    for (const row of savedCloudRes.data as Array<{ id: string; name?: string; data?: Partial<GameState> }>) {
      const name = (row.name || '').trim() || `Partida nube (${row.id})`;
      usageSources.push({
        label: name,
        musicLabel: `Lista de música (${name})`,
        game: row.data
      });
    }
  }

  if (activeCloudRes.error) {
    incompleteUsageScan = true;
    warnings.push(
      `No se pudo comprobar vtt.games (${activeCloudRes.error.message || 'error de red'}). Borrado bloqueado por seguridad.`
    );
  } else if (Array.isArray(activeCloudRes.data)) {
    for (const row of activeCloudRes.data as Array<{ id: string; name?: string; state?: Partial<GameState> }>) {
      const name = (row.name || '').trim() || `Partida activa (${row.id})`;
      usageSources.push({
        label: `${name} (nube)`,
        musicLabel: `Lista de música (${name})`,
        game: row.state
      });
    }
  }

  for (const localGame of localSavedGames) {
    const name = (localGame.name || '').trim() || `Partida local (${localGame.id})`;
    usageSources.push({
      label: `${name} (este navegador)`,
      musicLabel: `Lista de música (${name})`,
      game: localGame.data
    });
  }

  for (const autoSave of localAutoSaves) {
    usageSources.push({
      label: 'Autoguardado local',
      musicLabel: 'Lista de música',
      game: autoSave.data
    });
  }

  const items = buildCloudAssetUsageList(cloudAssets, usageSources);
  const totalBytes = items.reduce((sum, item) => sum + item.sizeBytes, 0);

  return {
    items,
    totalBytes,
    warnings,
    incompleteUsageScan
  };
}

/**
 * Borra de la nube y de este navegador (`deleteAssetComplete`) los assets seleccionados que NO estén en uso.
 */
export async function deleteUnusedCloudAssets(
  assetIds: readonly string[],
  items: readonly CloudAssetUsageEntry[],
  deleteFn: (assetId: string) => Promise<void> = (id) => cloudSync.deleteAssetComplete(id)
): Promise<{
  deletedIds: string[];
  skippedInUseIds: string[];
  failedIds: string[];
}> {
  const byId = new Map(items.map((item) => [item.id, item]));
  const deletedIds: string[] = [];
  const skippedInUseIds: string[] = [];
  const failedIds: string[] = [];

  for (const id of assetIds) {
    const entry = byId.get(id);
    if (!entry || entry.inUse) {
      skippedInUseIds.push(id);
      continue;
    }
    try {
      await deleteFn(id);
      deletedIds.push(id);
    } catch (err) {
      console.warn(`[cloudStorageCleanup] Error borrando asset ${id}:`, err);
      failedIds.push(id);
    }
  }

  if (deletedIds.length > 0) {
    notifyCloudStorageChanged();
  }

  return { deletedIds, skippedInUseIds, failedIds };
}
