/**
 * bestiaryService.ts — Servicio de lectura (solo lectura) del bestiario DTP.
 *
 * IMPORTANTE:
 * - `public.bestiary` es estrictamente SOLO LECTURA desde el VTT (nunca escribe ni modifica `public`).
 * - Si Supabase no está configurado, no hay red, o RLS impide leer `public.bestiary` al usuario
 *   autenticado, se usa `INITIAL_BESTIARY` (o la caché local si existe) y se expone el aviso
 *   `rlsBlocked` / `warning`.
 */

import { supabase, isSupabaseConfigured } from '../supabase/supabaseClient';
import { DtpMonster, INITIAL_BESTIARY } from './dtpTables';

const CACHE_STORAGE_KEY = 'vtt_dtp_bestiary_cache_v1';

export type BestiarySource = 'supabase' | 'cache' | 'fallback';

export interface BestiaryLoadResult {
  monsters: DtpMonster[];
  source: BestiarySource;
  rlsBlocked: boolean;
  warning?: string;
}

let memoryCache: BestiaryLoadResult | null = null;

function isValidMonster(raw: any): raw is DtpMonster {
  return Boolean(
    raw &&
      typeof raw === 'object' &&
      typeof raw.id === 'string' &&
      raw.id.trim() !== '' &&
      typeof raw.name === 'string' &&
      raw.name.trim() !== '' &&
      raw.min &&
      typeof raw.min === 'object' &&
      raw.max &&
      typeof raw.max === 'object'
  );
}

/**
 * Fusiona los monstruos descargados con INITIAL_BESTIARY (los de nube prevalecen si comparten id).
 */
export function mergeWithInitialBestiary(cloudMonsters: DtpMonster[]): DtpMonster[] {
  const byId = new Map<string, DtpMonster>();
  for (const base of INITIAL_BESTIARY) {
    byId.set(base.id, {
      ...base,
      actions: base.actions ? [...base.actions] : [],
      specials: base.specials ? [...base.specials] : []
    });
  }
  for (const m of cloudMonsters) {
    if (isValidMonster(m)) {
      byId.set(m.id, {
        ...m,
        actions: Array.isArray(m.actions) ? [...m.actions] : [],
        specials: Array.isArray(m.specials) ? [...m.specials] : []
      });
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

function readLocalCache(): DtpMonster[] | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const valid = parsed.filter(isValidMonster);
    return valid.length > 0 ? valid : null;
  } catch {
    return null;
  }
}

function writeLocalCache(monsters: DtpMonster[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(monsters));
  } catch {
    // Ignorar errores de cuota de localStorage
  }
}

function isLikelyRlsError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const status = Number(error.status || error.statusCode || 0);
  const msg = String(error.message || '').toLowerCase();
  return (
    code === '42501' ||
    code === 'PGRST301' ||
    status === 401 ||
    status === 403 ||
    msg.includes('row-level security') ||
    msg.includes('permission denied') ||
    msg.includes('rls') ||
    msg.includes('unauthorized')
  );
}

export function getCachedBestiary(): BestiaryLoadResult | null {
  return memoryCache;
}

export function clearBestiaryCache(): void {
  memoryCache = null;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(CACHE_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

/**
 * Carga el bestiario desde `public.bestiary` en modo SOLO LECTURA.
 * - Si hay error de RLS/permisos o la consulta devuelve 0 filas, NO toca nada en `public`
 *   y recurre a `INITIAL_BESTIARY` devolviendo `rlsBlocked: true` y un `warning`.
 * - Si no hay conexión o Supabase no está configurado, usa caché local o `INITIAL_BESTIARY`.
 */
export async function loadBestiary(options?: { forceRefresh?: boolean }): Promise<BestiaryLoadResult> {
  if (!options?.forceRefresh && memoryCache) {
    return memoryCache;
  }

  const fallbackResult = (rlsBlocked: boolean, warning?: string): BestiaryLoadResult => {
    const cached = !rlsBlocked ? readLocalCache() : null;
    if (cached && cached.length > 0) {
      const res: BestiaryLoadResult = {
        monsters: mergeWithInitialBestiary(cached),
        source: 'cache',
        rlsBlocked: false,
        warning
      };
      memoryCache = res;
      return res;
    }
    const res: BestiaryLoadResult = {
      monsters: mergeWithInitialBestiary([]),
      source: 'fallback',
      rlsBlocked,
      warning
    };
    memoryCache = res;
    return res;
  };

  if (!isSupabaseConfigured() || !supabase) {
    return fallbackResult(false, 'Supabase no configurado. Usando bestiario integrado.');
  }

  try {
    // Lectura estricta en esquema `public` (el cliente global usa `vtt` por defecto)
    const { data, error } = await supabase
      .schema('public')
      .from('bestiary')
      .select('*');

    if (error) {
      const rls = isLikelyRlsError(error);
      const warning = rls
        ? `No se pudo leer public.bestiary por permisos/RLS (${error.code || error.message}). Usando INITIAL_BESTIARY.`
        : `No se pudo cargar public.bestiary (${error.message || 'error de red'}). Usando respaldo local.`;
      console.warn('[bestiaryService]', warning);
      return fallbackResult(rls, warning);
    }

    if (!Array.isArray(data) || data.length === 0) {
      const warning =
        'public.bestiary devolvió 0 filas (posible restricción RLS para usuario autenticado o tabla vacía). Usando INITIAL_BESTIARY.';
      console.warn('[bestiaryService]', warning);
      return fallbackResult(true, warning);
    }

    const extracted: DtpMonster[] = data
      .map((row: any) => (row && row.data && typeof row.data === 'object' ? row.data : row))
      .filter(isValidMonster);

    if (extracted.length === 0) {
      return fallbackResult(false, 'Los registros de public.bestiary no tienen formato válido. Usando INITIAL_BESTIARY.');
    }

    const merged = mergeWithInitialBestiary(extracted);
    writeLocalCache(extracted);

    const result: BestiaryLoadResult = {
      monsters: merged,
      source: 'supabase',
      rlsBlocked: false
    };
    memoryCache = result;
    return result;
  } catch (err: any) {
    const rls = isLikelyRlsError(err);
    const warning = rls
      ? `Acceso denegado por RLS al leer public.bestiary. Usando INITIAL_BESTIARY.`
      : `Error al leer public.bestiary (${err?.message || String(err)}). Usando respaldo local.`;
    console.warn('[bestiaryService]', warning);
    return fallbackResult(rls, warning);
  }
}

function normalizeSearchText(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const MATCH_STOPWORDS = new Set([
  'el',
  'la',
  'los',
  'las',
  'de',
  'del',
  'un',
  'una',
  'unos',
  'unas',
  'con',
  'sin',
  'por',
  'para',
  'en',
  'al',
  'token',
  'enemigo',
  'monstruo',
  'criatura',
  'jefe',
  'grande',
  'pequeno',
  'pequena',
  'gigante',
  'negro',
  'negra',
  'rojo',
  'roja',
  'azul',
  'verde',
  'blanco',
  'blanca',
  'oscuro',
  'oscura'
]);

function singularizeEs(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith('es') && word.length > 4) {
    // ej. dragones -> dragon, trolls -> troll, espectros -> espectro
    const stem = word.slice(0, -2);
    if (/[lnrdz]$/.test(stem)) return stem;
  }
  if (word.endsWith('s')) {
    return word.slice(0, -1);
  }
  return word;
}

function tokenizeForMatch(str: string): string[] {
  return normalizeSearchText(str)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !MATCH_STOPWORDS.has(w))
    .map(singularizeEs);
}

/**
 * Busca la criatura del bestiario cuyo nombre mejor coincide con el nombre de un token
 * (insensible a acentos, mayúsculas, plurales simples y numeración final).
 * Devuelve `null` si no hay una coincidencia clara.
 */
export function findBestiaryMatchForTokenName(
  tokenName: string,
  monsters: readonly DtpMonster[]
): DtpMonster | null {
  if (!tokenName || !monsters || monsters.length === 0) return null;

  const cleanedRaw = normalizeSearchText(tokenName)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b\d+\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleanedRaw.length < 3) return null;

  const tokenWords = tokenizeForMatch(cleanedRaw);
  const cleanedSingular = singularizeEs(cleanedRaw);

  let bestMonster: DtpMonster | null = null;
  let bestScore = 0;

  for (const monster of monsters) {
    const monsterNorm = normalizeSearchText(monster.name)
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!monsterNorm) continue;

    const monsterSingular = singularizeEs(monsterNorm);
    const monsterWords = tokenizeForMatch(monsterNorm);

    let score = 0;

    // 1. Coincidencia exacta (o singular/plural exacto)
    if (cleanedRaw === monsterNorm || cleanedSingular === monsterSingular) {
      score = 1000;
    } else if (
      monsterNorm.length >= 3 &&
      (cleanedRaw.includes(monsterNorm) || cleanedRaw.includes(monsterSingular))
    ) {
      // El nombre del token contiene el nombre completo del monstruo (ej: "Trasgo arquero" -> "Trasgo")
      score = 700 + monsterNorm.length;
    } else if (
      cleanedRaw.length >= 3 &&
      (monsterNorm.includes(cleanedRaw) || monsterNorm.includes(cleanedSingular))
    ) {
      // El nombre del monstruo contiene el nombre del token (ej: "Araña" -> "Araña Gigante")
      score = 650 - Math.abs(monsterNorm.length - cleanedRaw.length);
    } else if (tokenWords.length > 0 && monsterWords.length > 0) {
      // Coincidencia por palabras clave significativas (ignorando stopwords)
      const monsterWordSet = new Set(monsterWords);
      const shared = tokenWords.filter((w) => monsterWordSet.has(w));
      if (shared.length > 0) {
        score = 400 + shared.length * 100 - Math.abs(monsterWords.length - tokenWords.length) * 10;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestMonster = monster;
    }
  }

  return bestScore > 0 ? bestMonster : null;
}

/**
 * Filtra monstruos por nombre, descripción o acciones (insensible a acentos y mayúsculas).
 */
export function searchBestiary(monsters: readonly DtpMonster[], query: string): DtpMonster[] {
  const q = normalizeSearchText((query || '').trim());
  if (!q) return [...monsters];
  return monsters.filter((m) => {
    const haystack = normalizeSearchText(
      [m.name, m.description || '', ...(m.actions || []), ...(m.specials || [])].join(' ')
    );
    return haystack.includes(q);
  });
}
