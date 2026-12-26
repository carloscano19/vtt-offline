/**
 * playerCharactersService.ts — Gestión de plantillas de "Personajes del grupo" (PJ).
 *
 * Persistencia:
 * - En Supabase (si hay sesión): tabla `vtt.player_characters` (compartida por todos los másteres).
 * - Fallback local siempre disponible en Dexie (`db.playerCharacters`).
 * - Si la tabla `vtt.player_characters` aún no existe en Supabase, degrada de forma silenciosa
 *   a local y devuelve `cloudTableMissing: true` para mostrar un aviso sin romper nada.
 */

import { db, getAsset, type PlayerCharacterTemplateRecord } from '../../db/dexie';
import type { Entity, EntityChromaKey, EntityFilters, TokenDtpStats, TokenVision } from '../../types/entity';
import { supabase as defaultSupabaseClient } from '../supabase/supabaseClient';
import { authManager } from '../auth/authManager';
import {
  createDefaultTokenDtp,
  normalizeDtpBeOption,
  normalizeDtpBiOption,
  normalizeTokenDtp
} from '../dtp/tokenDtpHelpers';
import { getMediaDimensions, persistAssetDimensions } from '../../utils/mediaDimensions';
import { snapEntityCenterToGrid } from '../../pixi/utils/coordinates';
import { tokenFootprintRegistry } from '../../pixi/utils/tokenFootprintRegistry';

export type PlayerCharacterTemplate = PlayerCharacterTemplateRecord;

type SupabaseLike = {
  from: (table: string) => any;
};

let supabaseOverride: SupabaseLike | null | undefined = undefined;

/** Solo para tests: permite inyectar un cliente Supabase simulado o `null`. */
export function setPlayerCharactersSupabaseOverrideForTest(client: SupabaseLike | null | undefined): void {
  supabaseOverride = client;
}

function getClient(): SupabaseLike | null {
  if (supabaseOverride !== undefined) return supabaseOverride;
  return defaultSupabaseClient;
}

const PLAYER_CHARS_CHANGED_EVENT = 'vtt:player-characters-changed';

export function emitPlayerCharactersChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PLAYER_CHARS_CHANGED_EVENT));
  }
}

export function onPlayerCharactersChanged(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(PLAYER_CHARS_CHANGED_EVENT, cb);
  return () => window.removeEventListener(PLAYER_CHARS_CHANGED_EVENT, cb);
}

export function isMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: string; message?: string; details?: string; hint?: string };
  const code = String(e.code || '');
  if (code === '42P01' || code === 'PGRST205') return true;
  const msg = `${e.message || ''} ${e.details || ''} ${e.hint || ''}`.toLowerCase();
  return (
    msg.includes('player_characters') &&
    (msg.includes('does not exist') ||
      msg.includes('not found') ||
      msg.includes('schema cache') ||
      msg.includes('relation'))
  );
}

function toNonNegInt(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : fallback;
}

function toOptionalSizeInCells(val: unknown): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.max(0.25, Math.min(10, Math.round(n * 100) / 100));
}

/**
 * Extrae y clona en profundidad todos los campos de la ficha DTP (`TokenDtpStats`) que viven
 * dentro de `dtpExtra` (y en `vtt.player_characters.dtp_extra` en Supabase), excluyendo los
 * contadores base (PV, PP, flechas, monedas) que ya tienen columnas propias.
 */
export function extractFullDtpExtra(
  raw?: Partial<TokenDtpStats> | null
): Partial<TokenDtpStats> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Partial<TokenDtpStats> = {};

  if (typeof raw.BO === 'number' && Number.isFinite(raw.BO)) out.BO = Math.round(raw.BO);
  if (typeof raw.BD === 'number' && Number.isFinite(raw.BD)) out.BD = Math.round(raw.BD);
  if (typeof raw.BL === 'number' && Number.isFinite(raw.BL)) out.BL = Math.round(raw.BL);
  if (typeof raw.BM === 'number' && Number.isFinite(raw.BM)) out.BM = Math.round(raw.BM);
  if (typeof raw.BDM === 'number' && Number.isFinite(raw.BDM)) out.BDM = Math.round(raw.BDM);
  if (typeof raw.MM === 'number' && Number.isFinite(raw.MM)) out.MM = Math.round(raw.MM);
  if (typeof raw.INI === 'number' && Number.isFinite(raw.INI)) out.INI = Math.round(raw.INI);
  if (typeof raw.BA === 'number' && Number.isFinite(raw.BA)) out.BA = Math.round(raw.BA);
  const validBe = normalizeDtpBeOption(raw.BE);
  if (validBe) out.BE = validBe;
  const validBi = normalizeDtpBiOption(raw.BI);
  if (validBi) out.BI = validBi;
  if (raw.armor) out.armor = raw.armor;
  if (raw.defaultAttackType) out.defaultAttackType = raw.defaultAttackType;
  if (typeof raw.monsterId === 'string' && raw.monsterId.trim().length > 0) {
    out.monsterId = raw.monsterId.trim();
  }
  if (typeof raw.levelRatio === 'number' && Number.isFinite(raw.levelRatio)) {
    out.levelRatio = Math.max(0, Math.min(1, raw.levelRatio));
  }
  if (Array.isArray(raw.actions)) {
    const cleaned = raw.actions.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean);
    if (cleaned.length > 0) out.actions = cleaned;
  }
  if (Array.isArray(raw.specials)) {
    const cleaned = raw.specials.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean);
    if (cleaned.length > 0) out.specials = cleaned;
  }
  if (typeof raw.resistanceLabel === 'string' && raw.resistanceLabel.trim().length > 0) {
    out.resistanceLabel = raw.resistanceLabel.trim();
  }
  if (typeof raw.isIndestructible === 'boolean') {
    out.isIndestructible = raw.isIndestructible;
  }
  if (typeof raw.manualStatsEdited === 'boolean') {
    out.manualStatsEdited = raw.manualStatsEdited;
  }
  if (typeof raw.notes === 'string' && raw.notes.trim().length > 0) {
    out.notes = raw.notes;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeTemplate(raw: Partial<PlayerCharacterTemplate>): PlayerCharacterTemplate {
  const now = Date.now();
  const pvMax = Math.max(1, toNonNegInt(raw.pvMax, 30));
  const pvCurrent = Math.min(pvMax, toNonNegInt(raw.pvCurrent, pvMax));
  const ppMax = toNonNegInt(raw.ppMax, 0);
  const ppCurrent = ppMax > 0 ? Math.min(ppMax, toNonNegInt(raw.ppCurrent, ppMax)) : 0;
  const sizeInCells = toOptionalSizeInCells(raw.sizeInCells);
  const cleanDtpExtra = extractFullDtpExtra(raw.dtpExtra);
  return {
    id:
      typeof raw.id === 'string' && raw.id.trim().length > 0
        ? raw.id.trim()
        : `pj_tpl_${now}_${Math.random().toString(36).slice(2, 7)}`,
    name: typeof raw.name === 'string' && raw.name.trim().length > 0 ? raw.name.trim() : 'Héroe',
    assetId: typeof raw.assetId === 'string' && raw.assetId.trim() ? raw.assetId.trim() : undefined,
    pvCurrent,
    pvMax,
    ppCurrent,
    ppMax,
    arrows: toNonNegInt(raw.arrows, 0),
    coins: toNonNegInt(raw.coins, 0),
    ...(sizeInCells !== undefined ? { sizeInCells } : {}),
    ...(raw.chromaKey ? { chromaKey: { ...raw.chromaKey } } : {}),
    ...(typeof raw.showRing === 'boolean' ? { showRing: raw.showRing } : {}),
    ...(typeof raw.showRingCustom === 'boolean' ? { showRingCustom: raw.showRingCustom } : {}),
    ...(raw.filters ? { filters: { ...raw.filters } } : {}),
    vision: raw.vision ? { ...raw.vision } : undefined,
    dtpExtra: cleanDtpExtra,
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : now
  };
}

function rowToTemplate(row: Record<string, unknown>): PlayerCharacterTemplate {
  const createdMs =
    typeof row.created_at === 'string' ? Date.parse(row.created_at) : Number(row.created_at);
  const updatedMs =
    typeof row.updated_at === 'string' ? Date.parse(row.updated_at) : Number(row.updated_at);
  const rawExtra = (row.dtp_extra as Record<string, unknown> | null) || null;
  const visualMeta = rawExtra && typeof rawExtra._tokenVisual === 'object' && rawExtra._tokenVisual
    ? (rawExtra._tokenVisual as {
        sizeInCells?: number;
        chromaKey?: EntityChromaKey;
        showRing?: boolean;
        showRingCustom?: boolean;
        filters?: EntityFilters;
      })
    : undefined;
  let cleanDtpExtra: Partial<TokenDtpStats> | undefined;
  if (rawExtra) {
    const { _tokenVisual: _ignored, ...rest } = rawExtra;
    cleanDtpExtra = Object.keys(rest).length > 0 ? (rest as Partial<TokenDtpStats>) : undefined;
  }
  return normalizeTemplate({
    id: String(row.id || ''),
    name: String(row.name || 'Héroe'),
    assetId: typeof row.asset_id === 'string' && row.asset_id ? row.asset_id : undefined,
    pvCurrent: Number(row.pv_current),
    pvMax: Number(row.pv_max),
    ppCurrent: Number(row.pp_current),
    ppMax: Number(row.pp_max),
    arrows: Number(row.arrows),
    coins: Number(row.coins),
    sizeInCells: visualMeta?.sizeInCells,
    chromaKey: visualMeta?.chromaKey,
    showRing: visualMeta?.showRing,
    showRingCustom: visualMeta?.showRingCustom,
    filters: visualMeta?.filters,
    vision: (row.vision as TokenVision | null) || undefined,
    dtpExtra: cleanDtpExtra,
    createdAt: Number.isFinite(createdMs) ? createdMs : Date.now(),
    updatedAt: Number.isFinite(updatedMs) ? updatedMs : Date.now()
  });
}

function templateToRow(tpl: PlayerCharacterTemplate, userId?: string | null) {
  const tokenVisual: Record<string, unknown> = {};
  if (tpl.sizeInCells !== undefined) tokenVisual.sizeInCells = tpl.sizeInCells;
  if (tpl.chromaKey) tokenVisual.chromaKey = tpl.chromaKey;
  if (typeof tpl.showRing === 'boolean') tokenVisual.showRing = tpl.showRing;
  if (typeof tpl.showRingCustom === 'boolean') tokenVisual.showRingCustom = tpl.showRingCustom;
  if (tpl.filters) tokenVisual.filters = tpl.filters;

  const packedExtra: Record<string, unknown> | null =
    tpl.dtpExtra || Object.keys(tokenVisual).length > 0
      ? {
          ...(tpl.dtpExtra || {}),
          ...(Object.keys(tokenVisual).length > 0 ? { _tokenVisual: tokenVisual } : {})
        }
      : null;

  return {
    id: tpl.id,
    ...(userId ? { user_id: userId } : {}),
    name: tpl.name,
    asset_id: tpl.assetId ?? null,
    pv_current: tpl.pvCurrent,
    pv_max: tpl.pvMax,
    pp_current: tpl.ppCurrent,
    pp_max: tpl.ppMax,
    arrows: tpl.arrows,
    coins: tpl.coins,
    vision: tpl.vision ?? null,
    dtp_extra: packedExtra,
    updated_at: new Date(tpl.updatedAt).toISOString()
  };
}

export async function listPlayerCharacters(): Promise<{
  templates: PlayerCharacterTemplate[];
  cloudTableMissing: boolean;
}> {
  let localList: PlayerCharacterTemplate[] = [];
  try {
    localList = (await db.playerCharacters.toArray()).map(normalizeTemplate);
  } catch {
    localList = [];
  }

  let cloudTableMissing = false;
  const supabase = getClient();
  const user = authManager.getUser();

  if (supabase && user) {
    try {
      const { data, error } = await supabase
        .from('player_characters')
        .select('*')
        .order('name', { ascending: true });

      if (error) {
        if (isMissingTableError(error)) {
          cloudTableMissing = true;
        }
      } else if (Array.isArray(data)) {
        const merged = new Map<string, PlayerCharacterTemplate>();
        for (const l of localList) merged.set(l.id, l);
        for (const row of data) {
          const remote = rowToTemplate(row as Record<string, unknown>);
          const existing = merged.get(remote.id);
          if (!existing || remote.updatedAt >= existing.updatedAt) {
            merged.set(remote.id, remote);
            try {
              await db.playerCharacters.put(remote);
            } catch {
              // ignore local cache failure
            }
          }
        }
        localList = Array.from(merged.values());
      }
    } catch (err) {
      if (isMissingTableError(err)) {
        cloudTableMissing = true;
      }
    }
  }

  localList.sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  return { templates: localList, cloudTableMissing };
}

export async function savePlayerCharacterTemplate(
  input: Partial<PlayerCharacterTemplate>
): Promise<{
  template: PlayerCharacterTemplate;
  cloudTableMissing: boolean;
}> {
  const tpl = normalizeTemplate({ ...input, updatedAt: Date.now() });
  try {
    await db.playerCharacters.put(tpl);
  } catch {
    // ignore local Dexie error in restricted environments
  }

  let cloudTableMissing = false;
  const supabase = getClient();
  const user = authManager.getUser();
  if (supabase && user) {
    try {
      const { error } = await supabase
        .from('player_characters')
        .upsert(templateToRow(tpl, user.id), { onConflict: 'id' });
      if (error && isMissingTableError(error)) {
        cloudTableMissing = true;
      }
    } catch (err) {
      if (isMissingTableError(err)) {
        cloudTableMissing = true;
      }
    }
  }

  emitPlayerCharactersChanged();
  return { template: tpl, cloudTableMissing };
}

export async function deletePlayerCharacterTemplate(
  id: string
): Promise<{ cloudTableMissing: boolean }> {
  try {
    await db.playerCharacters.delete(id);
  } catch {
    // ignore
  }

  let cloudTableMissing = false;
  const supabase = getClient();
  const user = authManager.getUser();
  if (supabase && user) {
    try {
      const { error } = await supabase
        .from('player_characters')
        .delete()
        .eq('id', id);
      if (error && isMissingTableError(error)) {
        cloudTableMissing = true;
      }
    } catch (err) {
      if (isMissingTableError(err)) {
        cloudTableMissing = true;
      }
    }
  }

  emitPlayerCharactersChanged();
  return { cloudTableMissing };
}

async function resolveAssetDimensions(
  assetId?: string
): Promise<{ width: number; height: number } | undefined> {
  if (!assetId) return undefined;
  try {
    const asset = await getAsset(assetId);
    if (!asset) return undefined;
    if (asset.width && asset.height && asset.width > 0 && asset.height > 0) {
      return { width: asset.width, height: asset.height };
    }
    if (asset.blob) {
      const dims = await getMediaDimensions(asset.blob);
      if (dims && dims.width > 0 && dims.height > 0) {
        persistAssetDimensions(asset.id, dims.width, dims.height);
        return dims;
      }
    }
  } catch {
    // ignore
  }
  return undefined;
}

/**
 * Calcula el tamaño en casillas de una ficha del tablero a partir de su escala y las dimensiones del asset.
 */
export function computeTokenSizeInCells(
  entity: Pick<Entity, 'scaleX' | 'scaleY'>,
  gridSize: number,
  assetDimensions?: { width: number; height: number }
): number {
  const safeGrid = gridSize > 0 ? gridSize : 70;
  const maxDim = assetDimensions
    ? Math.max(assetDimensions.width || 0, assetDimensions.height || 0)
    : 0;
  if (maxDim <= 0) return 1;
  const scale = Math.max(Math.abs(entity.scaleX || 0), Math.abs(entity.scaleY || 0));
  if (scale <= 0) return 1;
  const cells = (maxDim * scale) / safeGrid;
  return toOptionalSizeInCells(cells) ?? 1;
}

/**
 * Construye (o actualiza) una plantilla de "Personajes del grupo" a partir de una ficha PJ del tablero.
 */
export function buildPlayerCharacterTemplateFromEntity(
  entity: Entity,
  existingTemplate?: PlayerCharacterTemplate,
  options?: { gridSize?: number; assetDimensions?: { width: number; height: number } }
): PlayerCharacterTemplate {
  const dtp = entity.dtp ? normalizeTokenDtp(entity.dtp) : createDefaultTokenDtp('jugador');
  const pvMax = Math.max(1, dtp?.pvMax ?? 30);
  const pvCurrent = Math.max(0, Math.min(pvMax, dtp?.pvCurrent ?? pvMax));
  const ppMax = Math.max(0, dtp?.ppMax ?? 0);
  const ppCurrent = ppMax > 0 ? Math.max(0, Math.min(ppMax, dtp?.ppCurrent ?? ppMax)) : 0;

  const dtpExtra: Partial<TokenDtpStats> | undefined = dtp
    ? extractFullDtpExtra(dtp)
    : extractFullDtpExtra(existingTemplate?.dtpExtra);

  const computedSizeInCells =
    options?.assetDimensions && options.gridSize
      ? computeTokenSizeInCells(entity, options.gridSize, options.assetDimensions)
      : existingTemplate?.sizeInCells ?? 1;

  return normalizeTemplate({
    id: existingTemplate?.id,
    createdAt: existingTemplate?.createdAt,
    name: entity.name || existingTemplate?.name || 'Héroe',
    assetId: entity.assetId ?? existingTemplate?.assetId,
    pvCurrent,
    pvMax,
    ppCurrent,
    ppMax,
    arrows: dtp?.arrows ?? existingTemplate?.arrows ?? 0,
    coins: dtp?.coins ?? existingTemplate?.coins ?? 0,
    sizeInCells: computedSizeInCells,
    chromaKey: entity.chromaKey ? { ...entity.chromaKey } : existingTemplate?.chromaKey,
    showRing: entity.showRing !== undefined ? entity.showRing : existingTemplate?.showRing,
    showRingCustom:
      entity.showRingCustom !== undefined ? entity.showRingCustom : existingTemplate?.showRingCustom,
    filters: entity.filters ? { ...entity.filters } : existingTemplate?.filters,
    vision: entity.vision ? { ...entity.vision } : existingTemplate?.vision,
    dtpExtra,
    updatedAt: Date.now()
  });
}

/**
 * Versión asíncrona que resuelve las dimensiones reales del asset en Dexie para guardar `sizeInCells` exacto.
 */
export async function buildPlayerCharacterTemplateFromBoardEntity(
  entity: Entity,
  gridSize: number,
  existingTemplate?: PlayerCharacterTemplate
): Promise<PlayerCharacterTemplate> {
  const assetDimensions = await resolveAssetDimensions(entity.assetId);
  return buildPlayerCharacterTemplateFromEntity(entity, existingTemplate, {
    gridSize,
    assetDimensions
  });
}

/**
 * Crea una ficha lista para el tablero a partir de una plantilla de "Personajes del grupo":
 * - Tamaño exacto en casillas (`tpl.sizeInCells ?? 1`) escalado según `gridSize` y las dimensiones reales del asset (igual que una ficha creada desde la Biblioteca).
 * - Preserva `chromaKey`, `showRing` y `filters` para el mismo recorte y marco que una ficha normal.
 * - Siempre con bando `'jugador'`, PV/PP, flechas, monedas y visión configurados.
 */
export function createTokenEntityFromPlayerTemplate(
  tpl: PlayerCharacterTemplate,
  pos: { x: number; y: number },
  options?: {
    gridSize?: number;
    assetDimensions?: { width: number; height: number };
    snapToGridCellCenter?: boolean;
  }
): Entity {
  const safeGrid = options?.gridSize && options.gridSize > 0 ? options.gridSize : 70;
  const sizeInCells = toOptionalSizeInCells(tpl.sizeInCells) ?? 1;
  const assetW = options?.assetDimensions?.width || safeGrid;
  const assetH = options?.assetDimensions?.height || safeGrid;
  const maxDim = Math.max(assetW, assetH);
  const scale = maxDim > 0 ? (sizeInCells * safeGrid) / maxDim : 1;

  if (tpl.assetId && options?.assetDimensions?.width && options?.assetDimensions?.height) {
    tokenFootprintRegistry.setAssetDimensions(
      tpl.assetId,
      options.assetDimensions.width,
      options.assetDimensions.height
    );
  }

  let finalX = pos.x;
  let finalY = pos.y;
  if (options?.snapToGridCellCenter) {
    const snapped = snapEntityCenterToGrid(
      pos,
      { type: 'token', assetId: tpl.assetId, scaleX: scale, scaleY: scale },
      safeGrid,
      { sizeInCells }
    );
    finalX = snapped.x;
    finalY = snapped.y;
  }

  const baseDtp = createDefaultTokenDtp('jugador');
  const fullExtra = extractFullDtpExtra(tpl.dtpExtra);
  const mergedDtp: TokenDtpStats = {
    ...baseDtp,
    ...(fullExtra || {}),
    pvCurrent: tpl.pvCurrent,
    pvMax: tpl.pvMax,
    ppCurrent: tpl.ppCurrent,
    ppMax: tpl.ppMax,
    arrows: tpl.arrows,
    coins: tpl.coins
  };

  const defaultVision: TokenVision = {
    active: true,
    brightRangeInSquares: 6,
    dimRangeInSquares: 2,
    hardness: 0.5,
    shape: 'circle',
    illuminates: true
  };

  return {
    id: `ent_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type: 'token',
    name: tpl.name,
    assetId: tpl.assetId,
    side: 'jugador',
    showRing: tpl.showRing !== undefined ? tpl.showRing : true,
    ...(tpl.showRingCustom !== undefined ? { showRingCustom: tpl.showRingCustom } : {}),
    ...(tpl.chromaKey ? { chromaKey: { ...tpl.chromaKey } } : {}),
    ...(tpl.filters ? { filters: { ...tpl.filters } } : {}),
    x: finalX,
    y: finalY,
    scaleX: scale,
    scaleY: scale,
    rotation: 0,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    statuses: [],
    vision: tpl.vision ? { ...tpl.vision } : defaultVision,
    dtp: normalizeTokenDtp(mergedDtp) || mergedDtp
  };
}

/**
 * Versión asíncrona para colocar una plantilla en el tablero leyendo las dimensiones reales del asset en Dexie.
 */
export async function placePlayerCharacterTemplateOnBoard(
  tpl: PlayerCharacterTemplate,
  pos: { x: number; y: number },
  options: { gridSize: number; snapToGridCellCenter?: boolean }
): Promise<Entity> {
  const assetDimensions = await resolveAssetDimensions(tpl.assetId);
  return createTokenEntityFromPlayerTemplate(tpl, pos, {
    gridSize: options.gridSize,
    assetDimensions,
    snapToGridCellCenter: options.snapToGridCellCenter
  });
}

/**
 * Busca la ficha PJ del tablero correspondiente a una plantilla (por nombre normalizado o assetId).
 */
export function findMatchingBoardPjForTemplate(
  entities: readonly Entity[],
  tpl: PlayerCharacterTemplate
): Entity | undefined {
  const normName = tpl.name.trim().toLowerCase();
  const pjs = entities.filter(
    (e) => e.type === 'token' && (e.side === 'jugador' || (e.side as string) === 'pj')
  );
  const byName = pjs.find((e) => (e.name || '').trim().toLowerCase() === normName);
  if (byName) return byName;
  if (tpl.assetId) {
    return pjs.find((e) => e.assetId === tpl.assetId);
  }
  return undefined;
}

export interface PlayerCharacterTemplateEditDraft {
  name?: string;
  sizeInCells?: number;
  showRing?: boolean;
  showRingCustom?: boolean;
  chromaKey?: EntityChromaKey;
  filters?: EntityFilters;
  vision?: TokenVision;
  dtpPatch?: Partial<TokenDtpStats>;
}

/**
 * Aplica los cambios del editor de plantilla sobre un `PlayerCharacterTemplate` existente
 * sin modificar ninguna entidad del tablero.
 */
export function applyPlayerCharacterTemplateEdits(
  existing: PlayerCharacterTemplate,
  draft: PlayerCharacterTemplateEditDraft
): PlayerCharacterTemplate {
  const patch = draft.dtpPatch || {};
  const nextPvMax =
    patch.pvMax !== undefined ? Math.max(1, toNonNegInt(patch.pvMax, existing.pvMax)) : existing.pvMax;
  const nextPvCurrent =
    patch.pvCurrent !== undefined
      ? Math.min(nextPvMax, toNonNegInt(patch.pvCurrent, nextPvMax))
      : Math.min(nextPvMax, existing.pvCurrent);
  const nextPpMax =
    patch.ppMax !== undefined ? toNonNegInt(patch.ppMax, existing.ppMax) : existing.ppMax;
  const nextPpCurrent =
    patch.ppCurrent !== undefined
      ? nextPpMax > 0
        ? Math.min(nextPpMax, toNonNegInt(patch.ppCurrent, nextPpMax))
        : 0
      : nextPpMax > 0
        ? Math.min(nextPpMax, existing.ppCurrent)
        : 0;
  const nextArrows =
    'arrows' in patch
      ? toNonNegInt(patch.arrows ?? 0, 0)
      : existing.arrows;
  const nextCoins =
    'coins' in patch
      ? toNonNegInt(patch.coins ?? 0, 0)
      : existing.coins;

  const mergedExtra = extractFullDtpExtra({
    ...(existing.dtpExtra || {}),
    ...patch
  });

  return normalizeTemplate({
    ...existing,
    name: draft.name !== undefined ? draft.name : existing.name,
    sizeInCells: draft.sizeInCells !== undefined ? draft.sizeInCells : existing.sizeInCells,
    showRing: draft.showRing !== undefined ? draft.showRing : existing.showRing,
    showRingCustom:
      draft.showRingCustom !== undefined ? draft.showRingCustom : existing.showRingCustom,
    chromaKey: draft.chromaKey !== undefined ? draft.chromaKey : existing.chromaKey,
    filters: draft.filters !== undefined ? draft.filters : existing.filters,
    vision: draft.vision !== undefined ? draft.vision : existing.vision,
    pvCurrent: nextPvCurrent,
    pvMax: nextPvMax,
    ppCurrent: nextPpCurrent,
    ppMax: nextPpMax,
    arrows: nextArrows,
    coins: nextCoins,
    dtpExtra: mergedExtra,
    updatedAt: Date.now()
  });
}
