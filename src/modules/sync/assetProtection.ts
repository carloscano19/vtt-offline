/**
 * assetProtection.ts — Gestión de protección de assets ("📌 Conservar" manual y "📌 auto")
 * e indexación de uso en partida abierta vs. otras partidas guardadas.
 *
 * Persiste los metadatos de protección dentro de `asset.tags` (compatible al 100 %
 * con `vtt.library_assets.tags text[]` en Supabase e IndexedDB Dexie sin migración SQL).
 */

import type { Entity } from '../../types/entity';
import type { AssetItem, GameState } from '../../types/game';

export const ASSET_PROTECTED_TAG = 'keep:protected';
export const ASSET_AUTO_DISMISSED_TAG = 'keep:no-auto';

export type AssetProtectionMode = 'manual' | 'auto' | 'none';

export interface AssetProtectionInfo {
  isProtected: boolean;
  mode: AssetProtectionMode;
  reason: string | null;
  autoReasons: string[];
  autoDismissed: boolean;
}

export interface AutoProtectionSignal {
  playerToken: boolean;
  bestiaryToken: boolean;
  reasons: string[];
}

export interface LibraryAssetUsageStatus {
  onBoard: boolean;
  boardEntityIds: string[];
  inOtherGame: boolean;
  otherGameNames: string[];
  autoProtection: AutoProtectionSignal;
}

export function hasManualProtectionTag(tags?: readonly string[] | null): boolean {
  return Array.isArray(tags) && tags.includes(ASSET_PROTECTED_TAG);
}

export function hasAutoDismissedTag(tags?: readonly string[] | null): boolean {
  return Array.isArray(tags) && tags.includes(ASSET_AUTO_DISMISSED_TAG);
}

export function isInternalMetadataTag(tag: string): boolean {
  return (
    tag === ASSET_PROTECTED_TAG ||
    tag === ASSET_AUTO_DISMISSED_TAG ||
    tag === 'map-roof' ||
    tag.startsWith('roof-of:') ||
    tag.startsWith('__editor_map_id:') ||
    tag.startsWith('__sha256:') ||
    tag.startsWith('__mapgeo:') ||
    tag.startsWith('__bestiary:') ||
    tag.startsWith('sfx-cat:')
  );
}

/**
 * Calcula los nuevos tags de un asset al alternar su marca 📌 "Conservar".
 * - Si estaba sin proteger -> añade `keep:protected` y quita `keep:no-auto`.
 * - Si estaba protegido manualmente -> quita `keep:protected` (y si tenía motivo auto, añade `keep:no-auto` para que quede desprotegido).
 * - Si estaba protegido automáticamente -> añade `keep:no-auto` y quita `keep:protected` (el máster quita la protección auto a mano).
 */
export function computeToggledProtectionTags(
  currentTags: readonly string[] | null | undefined,
  currentMode: AssetProtectionMode,
  hasAutoReason: boolean
): string[] {
  const base = Array.isArray(currentTags)
    ? currentTags.filter((t) => t !== ASSET_PROTECTED_TAG && t !== ASSET_AUTO_DISMISSED_TAG)
    : [];

  if (currentMode === 'none') {
    return [...base, ASSET_PROTECTED_TAG];
  }

  // currentMode === 'manual' o 'auto' -> desproteger
  if (hasAutoReason) {
    return [...base, ASSET_AUTO_DISMISSED_TAG];
  }
  return base;
}

/**
 * Resuelve el estado de protección efectivo (manual, automático o ninguno) a partir de los tags y señales automáticas.
 */
export function resolveAssetProtection(
  tags: readonly string[] | null | undefined,
  autoSignal?: AutoProtectionSignal | null,
  explicitProtectedFlag?: boolean
): AssetProtectionInfo {
  const autoReasons = autoSignal?.reasons ? [...autoSignal.reasons] : [];
  const manual = explicitProtectedFlag === true || hasManualProtectionTag(tags);
  const autoDismissed = hasAutoDismissedTag(tags);

  if (manual) {
    return {
      isProtected: true,
      mode: 'manual',
      reason: 'Marcado para conservar',
      autoReasons,
      autoDismissed: false
    };
  }

  if (!autoDismissed && autoReasons.length > 0) {
    return {
      isProtected: true,
      mode: 'auto',
      reason: autoReasons.join(' · '),
      autoReasons,
      autoDismissed: false
    };
  }

  return {
    isProtected: false,
    mode: 'none',
    reason: null,
    autoReasons,
    autoDismissed
  };
}

/**
 * Comprueba si un token pertenece al bando jugador ('jugador' o el antiguo 'pj').
 */
export function isPlayerSideToken(ent: Partial<Entity> | null | undefined): boolean {
  if (!ent || ent.type !== 'token') return false;
  const side = typeof ent.side === 'string' ? ent.side.trim().toLowerCase() : '';
  return side === 'jugador' || side === 'pj';
}

/**
 * Comprueba si un token está vinculado al bestiario (`dtp.monsterId`).
 */
export function isBestiaryLinkedToken(ent: Partial<Entity> | null | undefined): boolean {
  if (!ent || ent.type !== 'token') return false;
  const monsterId = ent.dtp?.monsterId;
  return typeof monsterId === 'string' && monsterId.trim().length > 0;
}

/**
 * Recorre una lista de partidas (abierta + guardadas) y detecta qué `assetId` de imágenes/tokens
 * merecen protección automática:
 * - Imágenes usadas por tokens con bando 'jugador' o 'pj'.
 * - Imágenes usadas por tokens vinculados al bestiario (`dtp.monsterId`).
 */
export function collectAutoProtectedAssets(
  games: readonly (Partial<GameState> | null | undefined)[]
): Map<string, AutoProtectionSignal> {
  const map = new Map<string, { playerToken: boolean; bestiaryToken: boolean }>();

  for (const game of games) {
    if (!game || !Array.isArray(game.entities)) continue;
    for (const ent of game.entities) {
      if (!ent || ent.type !== 'token') continue;
      const assetId = typeof ent.assetId === 'string' ? ent.assetId.trim() : '';
      if (!assetId) continue;

      const isPlayer = isPlayerSideToken(ent);
      const isBestiary = isBestiaryLinkedToken(ent);
      if (!isPlayer && !isBestiary) continue;

      let entry = map.get(assetId);
      if (!entry) {
        entry = { playerToken: false, bestiaryToken: false };
        map.set(assetId, entry);
      }
      if (isPlayer) entry.playerToken = true;
      if (isBestiary) entry.bestiaryToken = true;
    }
  }

  const result = new Map<string, AutoProtectionSignal>();
  for (const [assetId, flags] of map.entries()) {
    const reasons: string[] = [];
    if (flags.playerToken) reasons.push('Token de jugador');
    if (flags.bestiaryToken) reasons.push('Vinculado al bestiario');
    result.set(assetId, {
      playerToken: flags.playerToken,
      bestiaryToken: flags.bestiaryToken,
      reasons
    });
  }

  return result;
}

/**
 * Construye el índice de uso de assets para la pestaña Biblioteca:
 * - `onBoard`: true si el asset (por su `id` exacto) está en la partida abierta (entidades o música).
 * - `inOtherGame`: true si NO está en la partida abierta pero SÍ en alguna otra partida guardada.
 * - `autoProtection`: señales de protección automática detectadas en la partida abierta o en otras partidas guardadas.
 */
export function buildLibraryAssetUsageIndex(
  currentGame: Partial<GameState> | null | undefined,
  otherSavedGames: readonly { name: string; game: Partial<GameState> | null | undefined }[]
): Map<string, LibraryAssetUsageStatus> {
  const index = new Map<string, LibraryAssetUsageStatus>();

  const getOrCreate = (assetId: string): LibraryAssetUsageStatus => {
    let item = index.get(assetId);
    if (!item) {
      item = {
        onBoard: false,
        boardEntityIds: [],
        inOtherGame: false,
        otherGameNames: [],
        autoProtection: { playerToken: false, bestiaryToken: false, reasons: [] }
      };
      index.set(assetId, item);
    }
    return item;
  };

  // 1. Partida abierta (exact assetId match)
  if (currentGame) {
    if (Array.isArray(currentGame.entities)) {
      for (const ent of currentGame.entities) {
        const assetId = typeof ent?.assetId === 'string' ? ent.assetId.trim() : '';
        if (assetId) {
          const entry = getOrCreate(assetId);
          entry.onBoard = true;
          if (ent.id && !entry.boardEntityIds.includes(ent.id)) {
            entry.boardEntityIds.push(ent.id);
          }
        }
        if (ent?.type === 'map' && Array.isArray(ent.mapData?.roofs)) {
          for (const roof of ent.mapData.roofs) {
            const rId = typeof roof?.imageAssetId === 'string' ? roof.imageAssetId.trim() : '';
            if (rId) {
              const rEntry = getOrCreate(rId);
              rEntry.onBoard = true;
              if (ent.id && !rEntry.boardEntityIds.includes(ent.id)) {
                rEntry.boardEntityIds.push(ent.id);
              }
            }
          }
        }
      }
    }
    if (Array.isArray(currentGame.music?.playlist)) {
      for (const track of currentGame.music.playlist) {
        const assetId = typeof track?.assetId === 'string' ? track.assetId.trim() : '';
        if (!assetId) continue;
        const entry = getOrCreate(assetId);
        entry.onBoard = true;
      }
    }
  }

  // 2. Otras partidas guardadas
  for (const other of otherSavedGames) {
    const g = other.game;
    if (!g) continue;
    const label = (other.name || '').trim() || 'Otra partida';
    const seenInThisGame = new Set<string>();

    if (Array.isArray(g.entities)) {
      for (const ent of g.entities) {
        const assetId = typeof ent?.assetId === 'string' ? ent.assetId.trim() : '';
        if (assetId) seenInThisGame.add(assetId);
        if (ent?.type === 'map' && Array.isArray(ent.mapData?.roofs)) {
          for (const roof of ent.mapData.roofs) {
            const rId = typeof roof?.imageAssetId === 'string' ? roof.imageAssetId.trim() : '';
            if (rId) seenInThisGame.add(rId);
          }
        }
      }
    }
    if (Array.isArray(g.music?.playlist)) {
      for (const track of g.music.playlist) {
        const assetId = typeof track?.assetId === 'string' ? track.assetId.trim() : '';
        if (assetId) seenInThisGame.add(assetId);
      }
    }

    for (const assetId of seenInThisGame) {
      const entry = getOrCreate(assetId);
      if (!entry.otherGameNames.includes(label)) {
        entry.otherGameNames.push(label);
      }
    }
  }

  // 3. Auto-protección en partida abierta + todas las partidas guardadas
  const autoMap = collectAutoProtectedAssets([
    currentGame,
    ...otherSavedGames.map((o) => o.game)
  ]);

  for (const [assetId, signal] of autoMap.entries()) {
    const entry = getOrCreate(assetId);
    entry.autoProtection = signal;
  }

  // 4. `inOtherGame` solo es true si NO está en el tablero actual y SÍ está en alguna otra partida
  for (const entry of index.values()) {
    entry.inOtherGame = !entry.onBoard && entry.otherGameNames.length > 0;
  }

  return index;
}

/**
 * Calcula las coordenadas centrales de una entidad en el mundo para centrar la cámara sobre ella.
 */
export function getEntityWorldCenter(
  ent: Entity,
  asset?: Pick<AssetItem, 'width' | 'height'> | null
): { x: number; y: number } {
  if (ent.type === 'map') {
    const mapW = ent.mapData
      ? (ent.mapData.gridWidth ?? 10) * (ent.mapData.pixelsPerGrid ?? 70) * (ent.scaleX || 1)
      : (asset?.width || 1000) * (ent.scaleX || 1);
    const mapH = ent.mapData
      ? (ent.mapData.gridHeight ?? 10) * (ent.mapData.pixelsPerGrid ?? 70) * (ent.scaleY || 1)
      : (asset?.height || 1000) * (ent.scaleY || 1);
    return {
      x: ent.x + mapW / 2,
      y: ent.y + mapH / 2
    };
  }
  return { x: ent.x, y: ent.y };
}

/**
 * Devuelve el mapa de frecuencias por nombre normalizado de assets para detectar duplicados de nombre.
 */
export function countAssetsByNormalizedName(
  assets: readonly Pick<AssetItem, 'name'>[]
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const a of assets) {
    const key = (a.name || '').trim().toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}
