export type MasterSpoilerSection = 'library' | 'library-maps' | 'bestiary' | 'layers';

export const MASTER_SPOILER_STORAGE_KEY = 'vtt_master_spoiler_guard_v1';

type SpoilerPrefsMap = Partial<Record<MasterSpoilerSection, boolean>>;

/** Secciones que NUNCA se persisten en localStorage (vuelven a oculto al recargar la página). */
const NON_PERSISTENT_SECTIONS: ReadonlySet<MasterSpoilerSection> = new Set(['library-maps']);
const sessionMemorySpoilerPrefs: SpoilerPrefsMap = {};

/** Reinicia las secciones no persistentes (p. ej. al simular una recarga en tests). */
export function resetNonPersistentSpoilerPrefs(): void {
  for (const key of Object.keys(sessionMemorySpoilerPrefs) as MasterSpoilerSection[]) {
    delete sessionMemorySpoilerPrefs[key];
  }
}

function readSpoilerPrefs(): SpoilerPrefsMap {
  if (typeof window === 'undefined' || !window.localStorage) {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(MASTER_SPOILER_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as SpoilerPrefsMap) : {};
  } catch {
    return {};
  }
}

/**
 * Lee si una sección anti-spoiler del panel del máster está desplegada.
 * Por defecto SIEMPRE devuelve `false` (plegada).
 * Las secciones no persistentes (como `'library-maps'`) viven solo en memoria de la sesión actual.
 */
export function loadMasterSectionExpanded(section: MasterSpoilerSection): boolean {
  if (NON_PERSISTENT_SECTIONS.has(section)) {
    return sessionMemorySpoilerPrefs[section] === true;
  }
  const map = readSpoilerPrefs();
  return map[section] === true;
}

/**
 * Guarda la preferencia de despliegue/plegado para una sección del panel del máster.
 * Para `'library-maps'` solo se guarda en memoria de la sesión actual (nunca en localStorage).
 */
export function saveMasterSectionExpanded(
  section: MasterSpoilerSection,
  expanded: boolean
): boolean {
  const nextValue = Boolean(expanded);
  if (NON_PERSISTENT_SECTIONS.has(section)) {
    sessionMemorySpoilerPrefs[section] = nextValue;
    return nextValue;
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const current = readSpoilerPrefs();
      current[section] = nextValue;
      window.localStorage.setItem(MASTER_SPOILER_STORAGE_KEY, JSON.stringify(current));
    } catch {
      // ignore storage quota errors
    }
  }
  return nextValue;
}

export interface SpoilerListVisibility {
  /** true si deben mostrarse elementos (desplegada o con búsqueda activa). */
  showItems: boolean;
  /** true si la sección sigue plegada y solo se muestran resultados de búsqueda. */
  isSearchOnlyPreview: boolean;
}

/**
 * Resuelve si una lista anti-spoiler debe mostrar sus elementos:
 * - Plegada sin búsqueda -> oculta (showItems: false).
 * - Plegada con búsqueda -> muestra solo coincidencias sin desplegar el resto (showItems: true, isSearchOnlyPreview: true).
 * - Desplegada -> muestra la lista completa (showItems: true, isSearchOnlyPreview: false).
 */
export function resolveSpoilerListVisibility(
  isExpanded: boolean,
  searchQuery: string
): SpoilerListVisibility {
  const hasQuery = searchQuery.trim().length > 0;
  return {
    showItems: isExpanded || hasQuery,
    isSearchOnlyPreview: !isExpanded && hasQuery
  };
}
