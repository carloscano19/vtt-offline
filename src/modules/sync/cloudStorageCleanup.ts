/**
 * cloudStorageCleanup.ts — Auditoría y limpieza de assets en la nube (`vtt.library_assets`).
 *
 * Comprueba en qué partidas o listas de música se utiliza cada asset:
 * - Partida actual (useGameStore)
 * - Partidas guardadas en la nube (`vtt.saved_games`)
 * - Partida activa en la nube (`vtt.games`)
 * - Partidas guardadas en este navegador (Dexie `savedGames` y `autoSave`)
 * - Lista de música (`game.music.playlist`) de todas las anteriores
 *
 * Incluye:
 * - Protección manual ("📌 Conservar") y automática ("📌 auto" para tokens de jugador y bestiario).
 * - Filtros combinables por estado/tamaño y por tipo (Mapas, Imágenes/tokens, Vídeos, Audio).
 * - Flujo guiado "Terminar aventura" para liberar mapas (y opcionalmente imágenes/vídeos sin usar ni 📌).
 */

import { supabase } from '../supabase/supabaseClient';
import { authManager } from '../auth/authManager';
import { db } from '../../db/dexie';
import { useGameStore } from '../../stores/useGameStore';
import { cloudSync, type FailedUploadRecord } from './cloudSync';
import {
  AssetProtectionMode,
  collectAutoProtectedAssets,
  computeToggledProtectionTags,
  isInternalMetadataTag,
  resolveAssetProtection
} from './assetProtection';
import { getRoofParentMapAssetId, isRoofAssetTags } from '../import/roofAssets';
import {
  areAssetDimensionsEquivalentForDedup,
  areMapGeometriesEquivalentForDedup,
  computeBlobSha256,
  extractContentHashFromTags
} from '../storage/assetContentHash';
import type { AssetItem, GameState } from '../../types/game';

export const LARGE_ASSET_THRESHOLD_BYTES = 5 * 1024 * 1024; // 5 MB

export type CloudCleanupFilter = 'all' | 'unused' | 'over_5mb' | 'local_only';
export type CloudCleanupAssetCategory = 'map' | 'image' | 'video' | 'audio';
export type CloudCleanupTypeFilter = 'all' | CloudCleanupAssetCategory;

export type LocalOnlyAssetStatus = 'pending' | 'failed' | 'equivalent';

export interface LocalOnlyAssetEntry {
  id: string;
  name: string;
  type: string;
  mimeType: string;
  cleanupCategory: CloudCleanupAssetCategory;
  sizeBytes: number;
  tags: string[];
  status: LocalOnlyAssetStatus;
  errorMessage?: string;
  failedAt?: number;
  equivalentCloudId?: string;
  equivalentCloudName?: string;
}

export interface CloudLibraryAssetRow {
  id: string;
  name?: string | null;
  type?: string | null;
  mime_type?: string | null;
  size?: number | null;
  width?: number | null;
  height?: number | null;
  tags?: string[] | null;
  protected?: boolean | null;
  created_at?: string | null;
  updated_at?: string | null;
  storage_path?: string | null;
}

export interface CloudAssetUsageSource {
  sourceId?: string;
  isCurrentGame?: boolean;
  kind?: 'current' | 'cloud_saved' | 'cloud_active' | 'local_saved' | 'local_autosave';
  label: string;
  musicLabel?: string;
  game: Partial<GameState> | null | undefined;
}

export interface CloudCleanupGameSourceSummary {
  id: string;
  label: string;
  isCurrentGame: boolean;
  kind: 'current' | 'cloud_saved' | 'cloud_active' | 'local_saved';
}

export interface CloudAssetUsageEntry {
  id: string;
  name: string;
  type: string;
  mimeType: string;
  cleanupCategory: CloudCleanupAssetCategory;
  sizeBytes: number;
  dateIso: string | null;
  tags: string[];
  storagePath?: string | null;
  inUse: boolean;
  usedIn: string[];
  usedInSourceIds: string[];
  isProtected: boolean;
  protectionMode: AssetProtectionMode;
  protectionReason: string | null;
  autoProtectionReasons: string[];
}

export interface CloudAssetUsageReport {
  items: CloudAssetUsageEntry[];
  localOnlyItems: LocalOnlyAssetEntry[];
  gameSources: CloudCleanupGameSourceSummary[];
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
 * Clasifica un asset en una de las 4 categorías del filtro por tipo de limpieza:
 * Mapas ('map'), Imágenes/tokens ('image'), Vídeos ('video') o Audio ('audio').
 */
export function getAssetCleanupCategory(
  type: string,
  mimeType = ''
): CloudCleanupAssetCategory {
  const t = (type || '').toLowerCase();
  const m = (mimeType || '').toLowerCase();
  if (t === 'map') return 'map';
  if (t === 'video' || m.startsWith('video/')) return 'video';
  if (t === 'audio' || m.startsWith('audio/')) return 'audio';
  return 'image';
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
      if (ent?.type === 'map' && Array.isArray(ent.mapData?.roofs)) {
        for (const roof of ent.mapData.roofs) {
          if (typeof roof?.imageAssetId === 'string' && roof.imageAssetId.trim().length > 0) {
            entityAssetIds.add(roof.imageAssetId.trim());
          }
        }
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
 * Combina las filas de `vtt.library_assets` con las fuentes de uso, calcula protección
 * manual y automática, y ordena por tamaño descendente.
 */
export function buildCloudAssetUsageList(
  cloudAssets: readonly CloudLibraryAssetRow[],
  usageSources: readonly CloudAssetUsageSource[]
): CloudAssetUsageEntry[] {
  const usedInMap = new Map<string, Set<string>>();
  const usedSourceIdsMap = new Map<string, Set<string>>();

  const markUsed = (assetId: string, label: string, sourceId: string) => {
    let set = usedInMap.get(assetId);
    if (!set) {
      set = new Set<string>();
      usedInMap.set(assetId, set);
    }
    set.add(label);

    let sidSet = usedSourceIdsMap.get(assetId);
    if (!sidSet) {
      sidSet = new Set<string>();
      usedSourceIdsMap.set(assetId, sidSet);
    }
    sidSet.add(sourceId);
  };

  usageSources.forEach((source, idx) => {
    const sid = source.sourceId || `source_${idx}`;
    const { entityAssetIds, musicAssetIds } = collectAssetIdsFromGameState(source.game);
    for (const id of entityAssetIds) {
      markUsed(id, source.label, sid);
    }
    const musicLabel = source.musicLabel || `Lista de música (${source.label})`;
    for (const id of musicAssetIds) {
      markUsed(id, musicLabel, sid);
    }
  });

  // Protección automática en todas las partidas (tokens de jugador 'jugador'/'pj' y tokens vinculados al bestiario)
  const autoProtectedMap = collectAutoProtectedAssets(usageSources.map((s) => s.game));

  const entries: CloudAssetUsageEntry[] = cloudAssets.map((row) => {
    const sizeBytes = Math.max(0, Number(row.size) || 0);
    const usedIn = Array.from(usedInMap.get(row.id) || []);
    const usedInSourceIds = Array.from(usedSourceIdsMap.get(row.id) || []);
    const type = (row.type || 'image').trim();
    const mimeType = (row.mime_type || '').trim();
    const tags = Array.isArray(row.tags) ? row.tags.filter((t) => typeof t === 'string') : [];
    const autoSignal = autoProtectedMap.get(row.id) || null;
    const protection = resolveAssetProtection(tags, autoSignal, row.protected === true);

    return {
      id: row.id,
      name: (row.name || '').trim() || `Asset ${row.id}`,
      type,
      mimeType,
      cleanupCategory: getAssetCleanupCategory(type, mimeType),
      sizeBytes,
      dateIso: row.created_at || row.updated_at || null,
      tags,
      storagePath: row.storage_path ?? null,
      inUse: usedIn.length > 0,
      usedIn,
      usedInSourceIds,
      isProtected: protection.isProtected,
      protectionMode: protection.mode,
      protectionReason: protection.reason,
      autoProtectionReasons: protection.autoReasons
    };
  });

  entries.sort(
    (a, b) =>
      b.sizeBytes - a.sizeBytes ||
      a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })
  );

  return entries;
}

/**
 * Normaliza un texto para búsqueda insensible a mayúsculas y tildes/diacríticos.
 */
export function normalizeCloudSearchText(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Comprueba si un elemento de almacenamiento en la nube coincide con la búsqueda:
 * - Nombre del archivo (sin distinguir mayúsculas ni tildes)
 * - Etiquetas visibles (tags no internos y etiquetas de protección como "Token de jugador")
 * - Texto de "En uso en" (nombres de las partidas donde se usa)
 */
export function matchesCloudAssetSearch(
  item: CloudAssetUsageEntry,
  rawQuery: string
): boolean {
  const q = normalizeCloudSearchText(rawQuery);
  if (!q) return true;

  if (normalizeCloudSearchText(item.name).includes(q)) return true;

  if (Array.isArray(item.tags)) {
    for (const tag of item.tags) {
      if (!isInternalMetadataTag(tag) && normalizeCloudSearchText(tag).includes(q)) {
        return true;
      }
    }
  }

  if (item.protectionReason && normalizeCloudSearchText(item.protectionReason).includes(q)) {
    return true;
  }

  if (Array.isArray(item.autoProtectionReasons)) {
    for (const reason of item.autoProtectionReasons) {
      if (normalizeCloudSearchText(reason).includes(q)) {
        return true;
      }
    }
  }

  if (Array.isArray(item.usedIn)) {
    for (const usageLabel of item.usedIn) {
      if (normalizeCloudSearchText(usageLabel).includes(q)) {
        return true;
      }
    }
  }

  return false;
}

export function filterCloudAssetUsage(
  items: readonly CloudAssetUsageEntry[],
  filter: CloudCleanupFilter,
  typeFilter: CloudCleanupTypeFilter = 'all',
  searchQuery = ''
): CloudAssetUsageEntry[] {
  let result: CloudAssetUsageEntry[];
  if (filter === 'unused') {
    result = items.filter((item) => !item.inUse);
  } else if (filter === 'over_5mb') {
    result = items.filter((item) => item.sizeBytes > LARGE_ASSET_THRESHOLD_BYTES);
  } else {
    result = [...items];
  }

  if (typeFilter !== 'all') {
    result = result.filter((item) => item.cleanupCategory === typeFilter);
  }

  if (searchQuery && searchQuery.trim().length > 0) {
    result = result.filter((item) => matchesCloudAssetSearch(item, searchQuery));
  }

  return result;
}

/**
 * Devuelve los IDs que seleccionará el botón "Seleccionar sin usar":
 * SOLO lo visible con los filtros y la búsqueda actuales, y NUNCA elementos en uso ni protegidos (📌).
 */
export function getSelectableUnusedIds(
  items: readonly CloudAssetUsageEntry[],
  filter: CloudCleanupFilter,
  typeFilter: CloudCleanupTypeFilter = 'all',
  searchQuery = ''
): string[] {
  return filterCloudAssetUsage(items, filter, typeFilter, searchQuery)
    .filter((item) => !item.inUse && !item.isProtected)
    .map((item) => item.id);
}

/**
 * Calcula los bytes reales que se liberarían en Storage al borrar `candidateIds`:
 * - Si varias filas comparten el mismo `storagePath`, ese archivo se cuenta UNA sola vez
 *   y SOLO si todas las filas que lo referencian están incluidas en `candidateIds`
 *   (si queda otra fila viva usándolo, Storage no libera ese archivo).
 */
export function computeFreedBytesForIds(
  allItems: readonly CloudAssetUsageEntry[],
  candidateIds: ReadonlySet<string>
): number {
  const totalRefsByPath = new Map<string, number>();
  const deletingRefsByPath = new Map<string, number>();
  const sizeByPath = new Map<string, number>();

  let unsharedTotal = 0;
  for (const item of allItems) {
    const path = item.storagePath?.trim() || '';
    const isDeleting = candidateIds.has(item.id);
    if (!path) {
      if (isDeleting) {
        unsharedTotal += item.sizeBytes;
      }
      continue;
    }
    totalRefsByPath.set(path, (totalRefsByPath.get(path) || 0) + 1);
    if (!sizeByPath.has(path)) {
      sizeByPath.set(path, item.sizeBytes);
    }
    if (isDeleting) {
      deletingRefsByPath.set(path, (deletingRefsByPath.get(path) || 0) + 1);
    }
  }

  let sharedFreed = 0;
  for (const [path, deletingCount] of deletingRefsByPath.entries()) {
    const totalCount = totalRefsByPath.get(path) || 0;
    if (deletingCount > 0 && deletingCount >= totalCount) {
      sharedFreed += sizeByPath.get(path) || 0;
    }
  }

  return unsharedTotal + sharedFreed;
}

/**
 * Calcula los bytes totales que se liberarían con la selección actual
 * (ignorando por seguridad cualquier asset marcado como "En uso" o "Protegido",
 * y sin contar dos veces archivos que comparten `storagePath`).
 */
export function computeSelectedFreedBytes(
  items: readonly CloudAssetUsageEntry[],
  selectedIds: ReadonlySet<string>
): number {
  const validDeleteIds = new Set<string>();
  for (const item of items) {
    if (!item.inUse && !item.isProtected && selectedIds.has(item.id)) {
      validDeleteIds.add(item.id);
    }
  }
  return computeFreedBytesForIds(items, validDeleteIds);
}

/**
 * Calcula los candidatos para el flujo "Terminar aventura":
 * - NUNCA incluye assets protegidos (manual o automático).
 * - NUNCA incluye assets usados en ninguna partida marcada para conservar (`keepSourceIds`).
 * - Por defecto (`includeImagesAndVideos = false`): SOLO assets de tipo Mapa (`cleanupCategory === 'map'`).
 * - Si `includeImagesAndVideos = true`: añade también imágenes/tokens y vídeos sin usar (`!inUse`) y sin 📌.
 * - NUNCA toca assets de tipo Audio.
 */
export function computeEndAdventureCandidates(
  items: readonly CloudAssetUsageEntry[],
  keepSourceIds: ReadonlySet<string>,
  includeImagesAndVideos = false
): CloudAssetUsageEntry[] {
  const deletedMapIds = new Set<string>();
  for (const item of items) {
    if (item.isProtected) continue;
    if (item.usedInSourceIds.some((sid) => keepSourceIds.has(sid))) continue;
    if (item.cleanupCategory === 'map') {
      deletedMapIds.add(item.id);
    }
  }

  return items.filter((item) => {
    if (item.isProtected) return false;
    if (item.usedInSourceIds.some((sid) => keepSourceIds.has(sid))) return false;

    if (item.cleanupCategory === 'map') {
      return true;
    }

    // Incluir también los assets de tejados (`roof-of:<mapId>`) pertenecientes a los mapas que se van a borrar
    const parentMapId = getRoofParentMapAssetId(item.tags);
    if (parentMapId && deletedMapIds.has(parentMapId)) {
      return true;
    }

    if (
      includeImagesAndVideos &&
      (item.cleanupCategory === 'image' || item.cleanupCategory === 'video') &&
      !item.inUse
    ) {
      return true;
    }

    return false;
  });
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
 * Alterna la marca 📌 "Conservar" de un asset y sincroniza sus tags en Dexie y Supabase.
 */
export async function toggleAssetKeepProtection(
  assetId: string,
  currentTags: readonly string[] | null | undefined,
  currentMode: AssetProtectionMode,
  hasAutoReason: boolean
): Promise<string[]> {
  const nextTags = computeToggledProtectionTags(currentTags, currentMode, hasAutoReason);
  await cloudSync.syncAssetTags(assetId, nextTags);
  notifyCloudStorageChanged();
  return nextTags;
}

/**
 * Carga las otras partidas guardadas (Dexie + nube si hay sesión) para etiquetar
 * "En otra partida" y detectar protección automática en la Biblioteca.
 */
export async function fetchOtherSavedGamesForLibrary(
  currentGameId?: string | null,
  currentCloudSavedId?: string | null
): Promise<Array<{ name: string; game: Partial<GameState> }>> {
  const results: Array<{ name: string; game: Partial<GameState> }> = [];
  const seenIds = new Set<string>();

  try {
    const localSaved = await db.savedGames.toArray();
    for (const g of localSaved) {
      if (!g.data) continue;
      if (currentGameId && (g.id === currentGameId || g.data.id === currentGameId)) continue;
      const key = `local:${g.id}`;
      if (seenIds.has(key)) continue;
      seenIds.add(key);
      results.push({
        name: (g.name || '').trim() || `Partida local (${g.id})`,
        game: g.data
      });
    }
  } catch {
    // ignore local read failure
  }

  if (supabase && authManager.isAuthenticated()) {
    const [savedCloudRes, activeCloudRes] = await Promise.all([
      Promise.resolve(supabase.from('saved_games').select('id, name, data')).catch(() => ({
        data: null,
        error: true
      })),
      Promise.resolve(supabase.from('games').select('id, name, state')).catch(() => ({
        data: null,
        error: true
      }))
    ]);

    if (!savedCloudRes.error && Array.isArray(savedCloudRes.data)) {
      for (const row of savedCloudRes.data as Array<{
        id: string;
        name?: string;
        data?: Partial<GameState>;
      }>) {
        if (!row.data) continue;
        if (currentCloudSavedId && row.id === currentCloudSavedId) continue;
        if (currentGameId && row.data.id === currentGameId) continue;
        const key = `cloud_saved:${row.id}`;
        if (seenIds.has(key)) continue;
        seenIds.add(key);
        results.push({
          name: (row.name || '').trim() || `Partida nube (${row.id})`,
          game: row.data
        });
      }
    }

    if (!activeCloudRes.error && Array.isArray(activeCloudRes.data)) {
      for (const row of activeCloudRes.data as Array<{
        id: string;
        name?: string;
        state?: Partial<GameState>;
      }>) {
        if (!row.state) continue;
        if (currentGameId && (row.id === currentGameId || row.state.id === currentGameId)) continue;
        const key = `cloud_active:${row.id}`;
        if (seenIds.has(key)) continue;
        seenIds.add(key);
        results.push({
          name: (row.name || '').trim() || `Partida activa (${row.id})`,
          game: row.state
        });
      }
    }
  }

  return results;
}

/**
 * Consulta `vtt.library_assets` y todas las partidas/listas de música para saber qué ocupa espacio,
 * qué está en uso y qué está protegido.
 */
/**
 * Construye la lista «Solo en local»: assets de la Biblioteca local que no tienen fila
 * en la nube con su mismo `id`, clasificados como:
 * - 'equivalent': ya existe una fila equivalente en la nube con otro `id` (mismo type, SHA-256, dimensiones y geometría)
 * - 'failed': falló su última subida (con el mensaje guardado)
 * - 'pending': pendiente de subir
 */
export async function buildLocalOnlyAssetList(
  localAssets: readonly AssetItem[],
  cloudRows: readonly CloudLibraryAssetRow[],
  failedUploads: Record<string, FailedUploadRecord> = {}
): Promise<LocalOnlyAssetEntry[]> {
  const cloudIds = new Set(cloudRows.map((r) => r.id));

  // Pre-indexar filas de la nube por (type + sha256) para búsqueda O(1)
  const cloudByTypeAndHash = new Map<string, CloudLibraryAssetRow[]>();
  for (const row of cloudRows) {
    const hash = extractContentHashFromTags(row.tags);
    if (!hash) continue;
    const key = `${(row.type || 'image').toLowerCase()}::${hash}`;
    const list = cloudByTypeAndHash.get(key) || [];
    list.push(row);
    cloudByTypeAndHash.set(key, list);
  }

  const out: LocalOnlyAssetEntry[] = [];

  for (const local of localAssets) {
    if (!local || !local.id) continue;
    if (cloudIds.has(local.id)) continue;
    if (isRoofAssetTags(local.tags)) continue;

    let contentHash = local.contentHash || extractContentHashFromTags(local.tags) || undefined;
    if (!contentHash && local.blob) {
      try {
        contentHash = await computeBlobSha256(local.blob);
      } catch {
        contentHash = undefined;
      }
    }

    let equivalentRow: CloudLibraryAssetRow | null = null;
    if (contentHash) {
      const key = `${(local.type || 'image').toLowerCase()}::${contentHash}`;
      const candidates = cloudByTypeAndHash.get(key) || [];
      for (const row of candidates) {
        if (row.id === local.id) continue;
        const dimsMatch = areAssetDimensionsEquivalentForDedup(
          local.width,
          local.height,
          row.width,
          row.height
        );
        const geoMatch =
          local.type !== 'map' ||
          areMapGeometriesEquivalentForDedup(local.mapData, local.tags, undefined, row.tags);
        if (dimsMatch && geoMatch) {
          equivalentRow = row;
          break;
        }
      }
    }

    const failed = failedUploads[local.id];
    const sizeBytes = Math.max(0, local.blob?.size || 0);
    const cleanupCategory = getAssetCleanupCategory(local.type, local.mimeType);
    const tags = Array.isArray(local.tags) ? local.tags : [];

    if (equivalentRow) {
      out.push({
        id: local.id,
        name: (local.name || '').trim() || `Asset ${local.id}`,
        type: local.type,
        mimeType: local.mimeType || '',
        cleanupCategory,
        sizeBytes,
        tags,
        status: 'equivalent',
        equivalentCloudId: equivalentRow.id,
        equivalentCloudName: (equivalentRow.name || '').trim() || equivalentRow.id
      });
    } else if (failed) {
      out.push({
        id: local.id,
        name: (local.name || '').trim() || `Asset ${local.id}`,
        type: local.type,
        mimeType: local.mimeType || '',
        cleanupCategory,
        sizeBytes,
        tags,
        status: 'failed',
        errorMessage: failed.message,
        failedAt: failed.failedAt
      });
    } else {
      out.push({
        id: local.id,
        name: (local.name || '').trim() || `Asset ${local.id}`,
        type: local.type,
        mimeType: local.mimeType || '',
        cleanupCategory,
        sizeBytes,
        tags,
        status: 'pending'
      });
    }
  }

  const order: Record<LocalOnlyAssetStatus, number> = {
    failed: 0,
    pending: 1,
    equivalent: 2
  };
  out.sort(
    (a, b) =>
      order[a.status] - order[b.status] ||
      b.sizeBytes - a.sizeBytes ||
      a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })
  );

  return out;
}

export function filterLocalOnlyAssets(
  items: readonly LocalOnlyAssetEntry[],
  typeFilter: CloudCleanupTypeFilter = 'all',
  searchQuery = ''
): LocalOnlyAssetEntry[] {
  const q = normalizeCloudSearchText(searchQuery);
  return items.filter((item) => {
    if (typeFilter !== 'all' && item.cleanupCategory !== typeFilter) return false;
    if (!q) return true;
    if (normalizeCloudSearchText(item.name).includes(q)) return true;
    if (
      item.tags.some(
        (t) => !isInternalMetadataTag(t) && normalizeCloudSearchText(t).includes(q)
      )
    ) {
      return true;
    }
    if (
      item.equivalentCloudName &&
      normalizeCloudSearchText(item.equivalentCloudName).includes(q)
    ) {
      return true;
    }
    if (item.errorMessage && normalizeCloudSearchText(item.errorMessage).includes(q)) {
      return true;
    }
    const statusText =
      item.status === 'failed'
        ? 'fallo'
        : item.status === 'equivalent'
          ? 'ya esta en la nube'
          : 'pendiente de subir';
    return statusText.includes(q);
  });
}

/**
 * Devuelve los IDs de la lista «Solo en local» que deben subirse con «Subir todos los pendientes»:
 * SOLO los pendientes y los fallidos (NUNCA los equivalentes que ya están en la nube).
 */
export function getUploadableLocalOnlyIds(
  items: readonly LocalOnlyAssetEntry[],
  typeFilter: CloudCleanupTypeFilter = 'all',
  searchQuery = ''
): string[] {
  return filterLocalOnlyAssets(items, typeFilter, searchQuery)
    .filter((item) => item.status === 'pending' || item.status === 'failed')
    .map((item) => item.id);
}

export async function fetchCloudAssetUsageReport(): Promise<CloudAssetUsageReport> {
  if (!supabase || !authManager.isAuthenticated()) {
    return {
      items: [],
      localOnlyItems: [],
      gameSources: [],
      totalBytes: 0,
      warnings: ['No hay sesión activa en la nube.'],
      incompleteUsageScan: true
    };
  }

  const warnings: string[] = [];
  let incompleteUsageScan = false;

  const { data: assetsData, error: assetsErr } = await supabase
    .from('library_assets')
    .select('id, name, type, mime_type, size, width, height, tags, created_at, updated_at, storage_path');

  if (assetsErr) {
    throw new Error(assetsErr.message || 'No se pudo leer vtt.library_assets');
  }

  const cloudAssets = (assetsData || []) as CloudLibraryAssetRow[];
  const usageSources: CloudAssetUsageSource[] = [];
  const gameSources: CloudCleanupGameSourceSummary[] = [];

  // 1. Partida actual en memoria (incluye lista de música actual)
  const currentGame = useGameStore.getState().game;
  const currentGameName = (currentGame?.name || '').trim();
  const currentLabel = currentGameName ? `Partida actual (${currentGameName})` : 'Partida actual';
  const currentSourceId = 'current';
  usageSources.push({
    sourceId: currentSourceId,
    isCurrentGame: true,
    kind: 'current',
    label: currentLabel,
    musicLabel: 'Lista de música',
    game: currentGame
  });
  gameSources.push({
    id: currentSourceId,
    label: currentLabel,
    isCurrentGame: true,
    kind: 'current'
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
      const sid = `cloud_saved:${row.id}`;
      usageSources.push({
        sourceId: sid,
        isCurrentGame: false,
        kind: 'cloud_saved',
        label: name,
        musicLabel: `Lista de música (${name})`,
        game: row.data
      });
      gameSources.push({
        id: sid,
        label: name,
        isCurrentGame: false,
        kind: 'cloud_saved'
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
      const sid = `cloud_active:${row.id}`;
      const label = `${name} (nube)`;
      usageSources.push({
        sourceId: sid,
        isCurrentGame: false,
        kind: 'cloud_active',
        label,
        musicLabel: `Lista de música (${name})`,
        game: row.state
      });
      if (row.id !== currentGame?.id && row.state?.id !== currentGame?.id) {
        gameSources.push({
          id: sid,
          label,
          isCurrentGame: false,
          kind: 'cloud_active'
        });
      }
    }
  }

  for (const localGame of localSavedGames) {
    const name = (localGame.name || '').trim() || `Partida local (${localGame.id})`;
    const sid = `local_saved:${localGame.id}`;
    const label = `${name} (este navegador)`;
    usageSources.push({
      sourceId: sid,
      isCurrentGame: false,
      kind: 'local_saved',
      label,
      musicLabel: `Lista de música (${name})`,
      game: localGame.data
    });
    gameSources.push({
      id: sid,
      label,
      isCurrentGame: false,
      kind: 'local_saved'
    });
  }

  for (const autoSave of localAutoSaves) {
    usageSources.push({
      sourceId: `local_autosave:${autoSave.id}`,
      isCurrentGame: false,
      kind: 'local_autosave',
      label: 'Autoguardado local',
      musicLabel: 'Lista de música',
      game: autoSave.data
    });
  }

  const items = buildCloudAssetUsageList(cloudAssets, usageSources);
  const totalBytes = items.reduce((sum, item) => sum + item.sizeBytes, 0);

  let localOnlyItems: LocalOnlyAssetEntry[] = [];
  try {
    const localAssets = await db.assets.toArray();
    localOnlyItems = await buildLocalOnlyAssetList(
      localAssets,
      cloudAssets,
      cloudSync.getFailedUploads()
    );
  } catch {
    localOnlyItems = [];
  }

  return {
    items,
    localOnlyItems,
    gameSources,
    totalBytes,
    warnings,
    incompleteUsageScan
  };
}

/**
 * Borra de la nube y de este navegador (`deleteAssetComplete`) los assets seleccionados que
 * NO estén en uso ni protegidos (📌 manual o automático).
 */
export async function deleteUnusedCloudAssets(
  assetIds: readonly string[],
  items: readonly CloudAssetUsageEntry[],
  deleteFn: (assetId: string) => Promise<void> = (id) => cloudSync.deleteAssetComplete(id)
): Promise<{
  deletedIds: string[];
  skippedInUseIds: string[];
  skippedProtectedIds: string[];
  failedIds: string[];
}> {
  const byId = new Map(items.map((item) => [item.id, item]));
  const deletedIds: string[] = [];
  const skippedInUseIds: string[] = [];
  const skippedProtectedIds: string[] = [];
  const failedIds: string[] = [];

  for (const id of assetIds) {
    const entry = byId.get(id);
    if (!entry) {
      skippedInUseIds.push(id);
      continue;
    }
    if (entry.isProtected) {
      skippedProtectedIds.push(id);
      continue;
    }
    if (entry.inUse) {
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

  return { deletedIds, skippedInUseIds, skippedProtectedIds, failedIds };
}

/**
 * Ejecuta el borrado del flujo "Terminar aventura", revalidando siempre que:
 * - Ningún asset protegido (manual o auto) pueda borrarse jamás.
 * - Ningún asset usado en las partidas marcadas para conservar pueda borrarse.
 * - Sin la casilla opcional, SOLO se borren assets de tipo Mapa.
 */
export async function deleteEndAdventureAssets(
  items: readonly CloudAssetUsageEntry[],
  keepSourceIds: ReadonlySet<string>,
  includeImagesAndVideos = false,
  deleteFn: (assetId: string) => Promise<void> = (id) => cloudSync.deleteAssetComplete(id)
): Promise<{
  deletedIds: string[];
  freedBytes: number;
  failedIds: string[];
}> {
  const candidates = computeEndAdventureCandidates(
    items,
    keepSourceIds,
    includeImagesAndVideos
  );

  const deletedIds: string[] = [];
  const failedIds: string[] = [];
  let freedBytes = 0;

  for (const entry of candidates) {
    if (entry.isProtected) continue; // doble barrera de seguridad
    try {
      await deleteFn(entry.id);
      deletedIds.push(entry.id);
      freedBytes += entry.sizeBytes;
    } catch (err) {
      console.warn(`[cloudStorageCleanup] Error borrando asset en Terminar aventura (${entry.id}):`, err);
      failedIds.push(entry.id);
    }
  }

  if (deletedIds.length > 0) {
    notifyCloudStorageChanged();
  }

  return { deletedIds, freedBytes, failedIds };
}
