export type SpotlightRotation = 0 | 90 | 180 | 270;

export const SPOTLIGHT_ROTATIONS: readonly SpotlightRotation[] = [0, 90, 180, 270];
export const DEFAULT_MASTER_SPOTLIGHT_ROTATION: SpotlightRotation = 180;
export const SPOTLIGHT_ORIENTATION_STORAGE_KEY = 'vtt_master_spotlight_default_rotation';

export const SPOTLIGHT_ZOOM_MIN = 1;
export const SPOTLIGHT_ZOOM_MAX = 4;
export const SPOTLIGHT_ZOOM_STEP = 0.5;
export const SPOTLIGHT_ZOOM_WHEEL_STEP = 0.25;
export const SPOTLIGHT_PAN_MAX = 1.5;
export const SPOTLIGHT_SYNC_THROTTLE_MS = 100;

export function clampSpotlightZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return SPOTLIGHT_ZOOM_MIN;
  const clamped = Math.max(SPOTLIGHT_ZOOM_MIN, Math.min(SPOTLIGHT_ZOOM_MAX, zoom));
  return Math.round(clamped * 100) / 100;
}

export function clampSpotlightPan(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(-SPOTLIGHT_PAN_MAX, Math.min(SPOTLIGHT_PAN_MAX, value));
  return Math.round(clamped * 10000) / 10000;
}

/**
 * Devuelve el zoom efectivo para una pantalla.
 * En el máster usa su zoom local; en TV y jugadores remotos usa el zoom sincronizado (si lo hay).
 */
export function getEffectiveSpotlightZoom(
  isMaster: boolean,
  masterZoom: number,
  syncedZoom?: number
): number {
  if (isMaster) return clampSpotlightZoom(masterZoom);
  return clampSpotlightZoom(syncedZoom ?? SPOTLIGHT_ZOOM_MIN);
}

export function normalizeSpotlightRotation(val: unknown): SpotlightRotation {
  const n = typeof val === 'number' ? val : Number(val);
  if (n === 0 || n === 90 || n === 180 || n === 270) return n;
  return DEFAULT_MASTER_SPOTLIGHT_ROTATION;
}

export function normalizeRelativeSpotlightRotation(val: unknown): SpotlightRotation {
  const n = typeof val === 'number' ? val : Number(val);
  if (Number.isFinite(n)) {
    const mod = ((Math.round(n) % 360) + 360) % 360;
    if (mod === 0 || mod === 90 || mod === 180 || mod === 270) return mod;
  }
  return 0;
}

export function getNextSpotlightRotation(current: SpotlightRotation): SpotlightRotation {
  return (((current + 90) % 360) as SpotlightRotation);
}

/**
 * Calcula el giro relativo (0, 90, 180 o 270) respecto a la orientación por defecto del máster.
 * Ejemplo: si el máster abre a 180° (por defecto), el giro relativo es 0°; si gira a 270°, es 90°.
 */
export function getRelativeSpotlightRotation(
  masterRotation: number,
  defaultRotation: SpotlightRotation = getMasterSpotlightDefaultRotation()
): SpotlightRotation {
  const diff = (((Math.round(masterRotation) - defaultRotation) % 360) + 360) % 360;
  return normalizeRelativeSpotlightRotation(diff);
}

/**
 * Convierte un desplazamiento de puntero en pantalla (px) a incremento de paneo relativo
 * en el sistema de coordenadas propio de la imagen, compensando zoom y rotación del máster.
 */
export function screenDragToSpotlightPanDelta(
  dxPx: number,
  dyPx: number,
  boxWidth: number,
  boxHeight: number,
  zoom: number,
  rotationDeg: number
): { dPanX: number; dPanY: number } {
  const safeZoom = clampSpotlightZoom(zoom);
  const safeW = Number.isFinite(boxWidth) && boxWidth > 1 ? boxWidth : 400;
  const safeH = Number.isFinite(boxHeight) && boxHeight > 1 ? boxHeight : 400;
  const rad = (-rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const localDxPx = (dxPx * cos - dyPx * sin) / safeZoom;
  const localDyPx = (dxPx * sin + dyPx * cos) / safeZoom;
  return {
    dPanX: localDxPx / safeW,
    dPanY: localDyPx / safeH
  };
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
 * En el máster usa su orientación actual; en TV y jugadores remotos usa el giro relativo sincronizado.
 */
export function getEffectiveSpotlightRotation(
  isMaster: boolean,
  masterRotation: number,
  syncedRelativeRotation?: number
): SpotlightRotation {
  if (!isMaster) return normalizeRelativeSpotlightRotation(syncedRelativeRotation ?? 0);
  const normalized = ((Math.round(masterRotation) % 360) + 360) % 360;
  return normalizeSpotlightRotation(normalized);
}
