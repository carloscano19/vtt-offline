export type SpotlightRotation = 0 | 90 | 180 | 270;

export const SPOTLIGHT_ROTATIONS: readonly SpotlightRotation[] = [0, 90, 180, 270];
export const DEFAULT_MASTER_SPOTLIGHT_ROTATION: SpotlightRotation = 180;
export const SPOTLIGHT_ORIENTATION_STORAGE_KEY = 'vtt_master_spotlight_default_rotation';

export function normalizeSpotlightRotation(val: unknown): SpotlightRotation {
  const n = typeof val === 'number' ? val : Number(val);
  if (n === 0 || n === 90 || n === 180 || n === 270) return n;
  return DEFAULT_MASTER_SPOTLIGHT_ROTATION;
}

export function getNextSpotlightRotation(current: SpotlightRotation): SpotlightRotation {
  return (((current + 90) % 360) as SpotlightRotation);
}

export function getMasterSpotlightDefaultRotation(): SpotlightRotation {
  try {
    const raw = localStorage.getItem(SPOTLIGHT_ORIENTATION_STORAGE_KEY);
    if (raw !== null && raw !== '') {
      return normalizeSpotlightRotation(raw);
    }
  } catch {
    // localStorage no disponible
  }
  return DEFAULT_MASTER_SPOTLIGHT_ROTATION;
}

export function setMasterSpotlightDefaultRotation(rotation: SpotlightRotation): void {
  try {
    localStorage.setItem(
      SPOTLIGHT_ORIENTATION_STORAGE_KEY,
      String(normalizeSpotlightRotation(rotation))
    );
  } catch {
    // ignorar
  }
}

/**
 * Devuelve la orientación efectiva para una pantalla.
 * El giro SOLO afecta a la pantalla del máster; TV y jugadores siempre ven 0°.
 */
export function getEffectiveSpotlightRotation(
  isMaster: boolean,
  masterRotation: number
): SpotlightRotation {
  if (!isMaster) return 0;
  const normalized = ((Math.round(masterRotation) % 360) + 360) % 360;
  return normalizeSpotlightRotation(normalized);
}
