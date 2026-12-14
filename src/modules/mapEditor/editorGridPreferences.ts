export type EditorGridTone = 'dark' | 'light';

export interface EditorGridPreferences {
  /** Opacidad base de las líneas secundarias (0.10 a 1.00). Por defecto 0.45 (45 %). */
  intensity: number;
  /** Color de la cuadrícula: 'dark' (oscura, por defecto) o 'light' (clara). */
  tone: EditorGridTone;
}

export const EDITOR_GRID_PREFS_STORAGE_KEY = 'vtt_map_editor_grid_prefs_v1';

export const DEFAULT_EDITOR_GRID_PREFERENCES: EditorGridPreferences = {
  intensity: 0.45,
  tone: 'dark'
};

export function clampGridIntensity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_EDITOR_GRID_PREFERENCES.intensity;
  return Math.max(0.1, Math.min(1, Math.round(value * 100) / 100));
}

export function loadEditorGridPreferences(): EditorGridPreferences {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_EDITOR_GRID_PREFERENCES };
  }
  try {
    const raw = window.localStorage.getItem(EDITOR_GRID_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_EDITOR_GRID_PREFERENCES };
    const parsed = JSON.parse(raw);
    const tone: EditorGridTone =
      parsed?.tone === 'light' || parsed?.tone === 'dark'
        ? parsed.tone
        : DEFAULT_EDITOR_GRID_PREFERENCES.tone;
    const intensity =
      typeof parsed?.intensity === 'number'
        ? clampGridIntensity(parsed.intensity)
        : DEFAULT_EDITOR_GRID_PREFERENCES.intensity;
    return { intensity, tone };
  } catch {
    return { ...DEFAULT_EDITOR_GRID_PREFERENCES };
  }
}

export function saveEditorGridPreferences(
  partial: Partial<EditorGridPreferences>
): EditorGridPreferences {
  const current = loadEditorGridPreferences();
  const next: EditorGridPreferences = {
    intensity:
      typeof partial.intensity === 'number'
        ? clampGridIntensity(partial.intensity)
        : current.intensity,
    tone:
      partial.tone === 'light' || partial.tone === 'dark' ? partial.tone : current.tone
  };
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(EDITOR_GRID_PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

export interface EditorGridStrokeStyle {
  minorColor: number;
  majorColor: number;
  minorAlpha: number;
  majorAlpha: number;
  minorWidthWorld: number;
  majorWidthWorld: number;
}

/**
 * Calcula color, opacidad y grosor en coordenadas de mundo de la cuadrícula del editor.
 * A zoom 100 % (zoom = 1): 1,5 px para líneas normales y 2,4 px para líneas mayores (cada 5 casillas).
 * Al alejar el zoom (zoom < 1), el grosor en mundo se compensa para que las líneas nunca
 * se adelgacen por debajo de ~1,25 px reales en pantalla.
 */
export function computeEditorGridStrokeStyle(
  prefs: EditorGridPreferences,
  zoom: number
): EditorGridStrokeStyle {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const clampedZoomForThickness = Math.max(0.12, Math.min(4, safeZoom));

  // Al acercar (zoom >= 1): mantener 1.5 px en mundo (o mínimo ~1.1 px en pantalla);
  // al alejar (zoom < 1): compensar para no perder grosor visual en pantalla (~1.35-1.5 px).
  const targetMinorScreenPx = safeZoom < 1 ? Math.max(1.3, 1.5 * Math.pow(safeZoom, 0.12)) : 1.5;
  const targetMajorScreenPx = safeZoom < 1 ? Math.max(2.1, 2.4 * Math.pow(safeZoom, 0.12)) : 2.4;

  const minorWidthWorld =
    safeZoom < 1
      ? targetMinorScreenPx / clampedZoomForThickness
      : Math.max(1.5, targetMinorScreenPx / clampedZoomForThickness);
  const majorWidthWorld =
    safeZoom < 1
      ? targetMajorScreenPx / clampedZoomForThickness
      : Math.max(2.4, targetMajorScreenPx / clampedZoomForThickness);

  const minorAlpha = clampGridIntensity(prefs.intensity);
  const majorAlpha = Math.min(1, Number((minorAlpha * 1.28).toFixed(3)));

  if (prefs.tone === 'light') {
    return {
      minorColor: 0xe2e8f0,
      majorColor: 0xf8fafc,
      minorAlpha,
      majorAlpha,
      minorWidthWorld,
      majorWidthWorld
    };
  }

  return {
    minorColor: 0x0f172a,
    majorColor: 0x020617,
    minorAlpha,
    majorAlpha,
    minorWidthWorld,
    majorWidthWorld
  };
}
