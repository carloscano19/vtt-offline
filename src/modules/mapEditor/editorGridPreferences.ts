export type EditorGridTone = 'dark' | 'light';

export interface EditorGridPreferences {
  /** Opacidad base de las líneas secundarias (0.05 a 1.00). Por defecto 0.22 (22 %). */
  intensity: number;
  /** Color de la cuadrícula: 'dark' (oscura, por defecto) o 'light' (clara). */
  tone: EditorGridTone;
  /** true si el usuario ajustó manualmente el deslizador de intensidad. */
  hasCustomIntensity?: boolean;
}

export const EDITOR_GRID_PREFS_STORAGE_KEY = 'vtt_map_editor_grid_prefs_v1';

/** Opacidad por defecto en mapas con imagen base (ya suelen traer cuadrícula dibujada): ~12 %. */
export const DEFAULT_BASE_IMAGE_GRID_INTENSITY = 0.12;

export const DEFAULT_EDITOR_GRID_PREFERENCES: EditorGridPreferences = {
  intensity: 0.22,
  tone: 'dark'
};

export function clampGridIntensity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_EDITOR_GRID_PREFERENCES.intensity;
  return Math.max(0.05, Math.min(1, Math.round(value * 100) / 100));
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
    const hasCustomIntensity =
      typeof parsed?.hasCustomIntensity === 'boolean'
        ? parsed.hasCustomIntensity
        : typeof parsed?.intensity === 'number';
    const intensity =
      typeof parsed?.intensity === 'number'
        ? clampGridIntensity(parsed.intensity)
        : DEFAULT_EDITOR_GRID_PREFERENCES.intensity;
    return hasCustomIntensity ? { intensity, tone, hasCustomIntensity: true } : { intensity, tone };
  } catch {
    return { ...DEFAULT_EDITOR_GRID_PREFERENCES };
  }
}

export function saveEditorGridPreferences(
  partial: Partial<EditorGridPreferences>
): EditorGridPreferences {
  const current = loadEditorGridPreferences();
  const hasCustomIntensity =
    typeof partial.intensity === 'number'
      ? true
      : partial.hasCustomIntensity ?? current.hasCustomIntensity;
  const next: EditorGridPreferences = {
    intensity:
      typeof partial.intensity === 'number'
        ? clampGridIntensity(partial.intensity)
        : current.intensity,
    tone:
      partial.tone === 'light' || partial.tone === 'dark' ? partial.tone : current.tone,
    ...(hasCustomIntensity ? { hasCustomIntensity: true } : {})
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

/**
 * Resuelve la preferencia efectiva de cuadrícula para el mapa actual:
 * - Si el mapa tiene imagen base y el usuario no ha personalizado la intensidad, usa ~12 % para no
 *   doblar visualmente la cuadrícula ya dibujada en la imagen.
 */
export function resolveEffectiveEditorGridPreferences(
  prefs: EditorGridPreferences,
  hasBaseImage: boolean
): EditorGridPreferences {
  if (hasBaseImage && !prefs.hasCustomIntensity) {
    return {
      ...prefs,
      intensity: DEFAULT_BASE_IMAGE_GRID_INTENSITY
    };
  }
  return prefs;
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
 * A zoom 100 % (zoom = 1): 1 px para líneas normales y 1,6 px para líneas mayores (cada 5 casillas).
 * Al alejar el zoom (zoom < 1), el grosor en mundo se compensa suavemente para que las líneas
 * sigan siendo discretas pero legibles (~0,9–1 px en pantalla).
 */
export function computeEditorGridStrokeStyle(
  prefs: EditorGridPreferences,
  zoom: number
): EditorGridStrokeStyle {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const clampedZoomForThickness = Math.max(0.12, Math.min(4, safeZoom));

  const targetMinorScreenPx = safeZoom < 1 ? Math.max(0.9, 1.0 * Math.pow(safeZoom, 0.08)) : 1.0;
  const targetMajorScreenPx = safeZoom < 1 ? Math.max(1.4, 1.6 * Math.pow(safeZoom, 0.08)) : 1.6;

  const minorWidthWorld =
    safeZoom < 1
      ? targetMinorScreenPx / clampedZoomForThickness
      : Math.max(1.0, targetMinorScreenPx / clampedZoomForThickness);
  const majorWidthWorld =
    safeZoom < 1
      ? targetMajorScreenPx / clampedZoomForThickness
      : Math.max(1.6, targetMajorScreenPx / clampedZoomForThickness);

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
