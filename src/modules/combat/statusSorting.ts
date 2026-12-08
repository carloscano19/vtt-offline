import { DEFAULT_STATUS_TYPES, type Entity } from '../../types/entity';

/**
 * Comparador alfabético en español ignorando tildes y mayúsculas/minúsculas
 * (por ejemplo, "Ácido" va junto a "Acelerado" y "Él" junto a "Envenenado", nunca al final).
 */
export function compareStatusesEs(a: string, b: string): number {
  const base = a.localeCompare(b, 'es', { sensitivity: 'base' });
  return base !== 0 ? base : a.localeCompare(b, 'es');
}

/** Normaliza texto de búsqueda eliminando tildes/diacríticos y pasando a minúsculas. */
export function normalizeStatusSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Devuelve una copia de los nombres de estado sin duplicados (ignorando mayúsculas/tildes)
 * y ordenados alfabéticamente en español.
 */
export function sortStatusNamesEs(statuses: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const raw of statuses) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) continue;
    const key = normalizeStatusSearch(trimmed);
    if (!seen.has(key)) {
      seen.set(key, trimmed);
    }
  }
  return Array.from(seen.values()).sort(compareStatusesEs);
}

/**
 * Construye la lista completa de estados disponibles en la partida (predefinidos +
 * personalizados usados en tokens o historial), ordenada alfabéticamente en español.
 */
export function buildAvailableStatusNames(
  entities: readonly Entity[] = [],
  usageCounts?: Record<string, number>
): string[] {
  const collected: string[] = [...DEFAULT_STATUS_TYPES];

  for (const ent of entities) {
    if (ent.type !== 'token' || !Array.isArray(ent.statuses)) continue;
    for (const st of ent.statuses) {
      if (st?.type && typeof st.type === 'string') {
        collected.push(st.type);
      }
    }
  }

  if (usageCounts && typeof usageCounts === 'object') {
    for (const name of Object.keys(usageCounts)) {
      collected.push(name);
    }
  }

  return sortStatusNamesEs(collected);
}

/**
 * Filtra estados por texto de búsqueda ignorando tildes y mayúsculas.
 * Prioriza coincidencias al inicio de la palabra y mantiene orden alfabético español dentro de cada grupo.
 */
export function filterStatusNames(statuses: readonly string[], query: string): string[] {
  const sorted = sortStatusNamesEs(statuses);
  const q = normalizeStatusSearch(query);
  if (!q) return sorted;

  const prefixMatches: string[] = [];
  const containsMatches: string[] = [];

  for (const st of sorted) {
    const norm = normalizeStatusSearch(st);
    if (norm.startsWith(q)) {
      prefixMatches.push(st);
    } else if (norm.includes(q)) {
      containsMatches.push(st);
    }
  }

  return [...prefixMatches, ...containsMatches];
}

/** Comprueba si el texto coincide exactamente (sin tildes ni mayúsculas) con algún estado listado. */
export function hasExactStatusMatch(statuses: readonly string[], query: string): boolean {
  const q = normalizeStatusSearch(query);
  if (!q) return true;
  return statuses.some((st) => normalizeStatusSearch(st) === q);
}

/** Respaldo ordenado en español para completar los 6 estados frecuentes si aún no se han usado 6 en la partida. */
export const DEFAULT_FREQUENT_STATUSES: readonly string[] = sortStatusNamesEs([
  'Aturdido',
  'Congelado',
  'Dormido',
  'Envenenado',
  'Quemado',
  'Sangrando'
]);

/**
 * Devuelve hasta `limit` (por defecto 6) estados más usados en la partida,
 * combinando el contador persistido (`statusUsageCounts`) con los estados activos en tablero,
 * y completando con los 6 estados animados frecuentes si aún hay pocos usados.
 */
export function getFrequentStatuses(
  usageCounts: Record<string, number> | undefined,
  entities: readonly Entity[] = [],
  limit = 6
): string[] {
  if (limit <= 0) return [];

  // Mapa canónico para preservar la ortografía oficial de DEFAULT_STATUS_TYPES cuando coincida
  const canonicalByKey = new Map<string, string>();
  for (const def of DEFAULT_STATUS_TYPES) {
    canonicalByKey.set(normalizeStatusSearch(def), def);
  }

  const counts = new Map<string, { name: string; count: number }>();

  const register = (rawName: string, amount: number) => {
    const trimmed = rawName.trim();
    if (!trimmed || !Number.isFinite(amount) || amount <= 0) return;
    const key = normalizeStatusSearch(trimmed);
    const canonical = canonicalByKey.get(key) ?? trimmed;
    const prev = counts.get(key);
    if (prev) {
      prev.count += amount;
    } else {
      counts.set(key, { name: canonical, count: amount });
    }
  };

  if (usageCounts && typeof usageCounts === 'object') {
    for (const [name, rawCount] of Object.entries(usageCounts)) {
      if (typeof rawCount === 'number' && rawCount > 0) {
        register(name, rawCount);
      }
    }
  }

  // Contar también estados activos en tokens que aún no tuvieran recuento en usageCounts
  const activeCounts = new Map<string, { name: string; count: number }>();
  for (const ent of entities) {
    if (ent.type !== 'token' || !Array.isArray(ent.statuses)) continue;
    for (const st of ent.statuses) {
      const trimmed = st?.type?.trim();
      if (!trimmed) continue;
      const key = normalizeStatusSearch(trimmed);
      const canonical = canonicalByKey.get(key) ?? trimmed;
      const prev = activeCounts.get(key);
      if (prev) prev.count += 1;
      else activeCounts.set(key, { name: canonical, count: 1 });
    }
  }
  for (const [key, entry] of activeCounts.entries()) {
    const existing = counts.get(key);
    if (!existing) {
      counts.set(key, { ...entry });
    } else if (existing.count < entry.count) {
      existing.count = entry.count;
    }
  }

  const ranked = Array.from(counts.values())
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return compareStatusesEs(a.name, b.name);
    })
    .map((entry) => entry.name);

  const result: string[] = [];
  const usedKeys = new Set<string>();
  for (const name of ranked) {
    if (result.length >= limit) break;
    const key = normalizeStatusSearch(name);
    if (usedKeys.has(key)) continue;
    usedKeys.add(key);
    result.push(name);
  }

  for (const fallback of DEFAULT_FREQUENT_STATUSES) {
    if (result.length >= limit) break;
    const key = normalizeStatusSearch(fallback);
    if (usedKeys.has(key)) continue;
    usedKeys.add(key);
    result.push(fallback);
  }

  return result;
}
