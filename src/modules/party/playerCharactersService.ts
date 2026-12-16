/**
 * playerCharactersService.ts — Gestión de plantillas de "Personajes del grupo" (PJ).
 *
 * Persistencia:
 * - En Supabase (si hay sesión): tabla `vtt.player_characters` (compartida por todos los másteres).
 * - Fallback local siempre disponible en Dexie (`db.playerCharacters`).
 * - Si la tabla `vtt.player_characters` aún no existe en Supabase, degrada de forma silenciosa
 *   a local y devuelve `cloudTableMissing: true` para mostrar un aviso sin romper nada.
 */

import { db, type PlayerCharacterTemplateRecord } from '../../db/dexie';
import type { Entity, TokenDtpStats, TokenVision } from '../../types/entity';
import { supabase as defaultSupabaseClient } from '../supabase/supabaseClient';
import { authManager } from '../auth/authManager';
import { createDefaultTokenDtp, normalizeTokenDtp } from '../dtp/tokenDtpHelpers';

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

function normalizeTemplate(raw: Partial<PlayerCharacterTemplate>): PlayerCharacterTemplate {
  const now = Date.now();
  const pvMax = Math.max(1, toNonNegInt(raw.pvMax, 30));
  const pvCurrent = Math.min(pvMax, toNonNegInt(raw.pvCurrent, pvMax));
  const ppMax = toNonNegInt(raw.ppMax, 0);
  const ppCurrent = ppMax > 0 ? Math.min(ppMax, toNonNegInt(raw.ppCurrent, ppMax)) : 0;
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
    vision: raw.vision ? { ...raw.vision } : undefined,
    dtpExtra: raw.dtpExtra ? { ...raw.dtpExtra } : undefined,
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : now
  };
}

function rowToTemplate(row: Record<string, unknown>): PlayerCharacterTemplate {
  const createdMs =
    typeof row.created_at === 'string' ? Date.parse(row.created_at) : Number(row.created_at);
  const updatedMs =
    typeof row.updated_at === 'string' ? Date.parse(row.updated_at) : Number(row.updated_at);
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
    vision: (row.vision as TokenVision | null) || undefined,
    dtpExtra: (row.dtp_extra as Partial<TokenDtpStats> | null) || undefined,
    createdAt: Number.isFinite(createdMs) ? createdMs : Date.now(),
    updatedAt: Number.isFinite(updatedMs) ? updatedMs : Date.now()
  });
}

function templateToRow(tpl: PlayerCharacterTemplate, userId?: string | null) {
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
    dtp_extra: tpl.dtpExtra ?? null,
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

/**
 * Construye (o actualiza) una plantilla de "Personajes del grupo" a partir de una ficha PJ del tablero.
 */
export function buildPlayerCharacterTemplateFromEntity(
  entity: Entity,
  existingTemplate?: PlayerCharacterTemplate
): PlayerCharacterTemplate {
  const dtp = entity.dtp ? normalizeTokenDtp(entity.dtp) : createDefaultTokenDtp('jugador');
  const pvMax = Math.max(1, dtp?.pvMax ?? 30);
  const pvCurrent = Math.max(0, Math.min(pvMax, dtp?.pvCurrent ?? pvMax));
  const ppMax = Math.max(0, dtp?.ppMax ?? 0);
  const ppCurrent = ppMax > 0 ? Math.max(0, Math.min(ppMax, dtp?.ppCurrent ?? ppMax)) : 0;

  const dtpExtra: Partial<TokenDtpStats> | undefined = dtp
    ? {
        BO: dtp.BO,
        BD: dtp.BD,
        BL: dtp.BL,
        BM: dtp.BM,
        BDM: dtp.BDM,
        MM: dtp.MM,
        INI: dtp.INI,
        armor: dtp.armor,
        defaultAttackType: dtp.defaultAttackType
      }
    : existingTemplate?.dtpExtra;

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
    vision: entity.vision ? { ...entity.vision } : existingTemplate?.vision,
    dtpExtra,
    updatedAt: Date.now()
  });
}

/**
 * Crea una ficha lista para el tablero a partir de una plantilla de "Personajes del grupo":
 * siempre con bando `'jugador'`, PV/PP, flechas, monedas y visión configurados.
 */
export function createTokenEntityFromPlayerTemplate(
  tpl: PlayerCharacterTemplate,
  pos: { x: number; y: number }
): Entity {
  const baseDtp = createDefaultTokenDtp('jugador');
  const mergedDtp: TokenDtpStats = {
    ...baseDtp,
    ...(tpl.dtpExtra || {}),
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
    showRing: true,
    x: pos.x,
    y: pos.y,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    zIndex: 20,
    visibleToPlayers: true,
    locked: false,
    vision: tpl.vision ? { ...tpl.vision } : defaultVision,
    dtp: normalizeTokenDtp(mergedDtp) || mergedDtp
  };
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
