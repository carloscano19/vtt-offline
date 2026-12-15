import type { WeatherConfig, WeatherType } from '../../types/game';

export interface WeatherPresetMeta {
  type: Exclude<WeatherType, 'none'>;
  label: string;
  emoji: string;
  defaultIntensity: number;
  defaultOpacity: number;
  defaultSpeed: number;
  defaultWindDirection: number;
  /** Tope base de partículas a intensidad 100 % en rendimiento alto. */
  maxParticles: number;
  /** Si tiene velo/tinte atmosférico de pantalla completa. */
  hasAtmosphericVeil?: boolean;
}

export const WEATHER_PRESETS: WeatherPresetMeta[] = [
  {
    type: 'rain',
    label: 'Lluvia',
    emoji: '🌧️',
    defaultIntensity: 60,
    defaultOpacity: 80,
    defaultSpeed: 1,
    defaultWindDirection: 100,
    maxParticles: 200
  },
  {
    type: 'storm',
    label: 'Tormenta',
    emoji: '⛈️',
    defaultIntensity: 85,
    defaultOpacity: 90,
    defaultSpeed: 1.35,
    defaultWindDirection: 112,
    maxParticles: 260,
    hasAtmosphericVeil: true
  },
  {
    type: 'snow',
    label: 'Nieve',
    emoji: '❄️',
    defaultIntensity: 55,
    defaultOpacity: 85,
    defaultSpeed: 1,
    defaultWindDirection: 95,
    maxParticles: 150
  },
  {
    type: 'snowstorm',
    label: 'Tormenta de nieve',
    emoji: '🌨️',
    defaultIntensity: 80,
    defaultOpacity: 90,
    defaultSpeed: 1.4,
    defaultWindDirection: 135,
    maxParticles: 220,
    hasAtmosphericVeil: true
  },
  {
    type: 'blizzard',
    label: 'Ventisca',
    emoji: '🌬️',
    defaultIntensity: 90,
    defaultOpacity: 85,
    defaultSpeed: 1.8,
    defaultWindDirection: 165,
    maxParticles: 240,
    hasAtmosphericVeil: true
  },
  {
    type: 'sandstorm',
    label: 'Tormenta de arena',
    emoji: '🏜️',
    defaultIntensity: 80,
    defaultOpacity: 80,
    defaultSpeed: 1.5,
    defaultWindDirection: 15,
    maxParticles: 200,
    hasAtmosphericVeil: true
  },
  {
    type: 'volcano',
    label: 'Volcán',
    emoji: '🌋',
    defaultIntensity: 70,
    defaultOpacity: 85,
    defaultSpeed: 1,
    defaultWindDirection: 270,
    maxParticles: 150,
    hasAtmosphericVeil: true
  },
  {
    type: 'fog',
    label: 'Niebla',
    emoji: '🌫️',
    defaultIntensity: 65,
    defaultOpacity: 70,
    defaultSpeed: 0.7,
    defaultWindDirection: 5,
    maxParticles: 32,
    hasAtmosphericVeil: true
  },
  {
    type: 'hail',
    label: 'Granizo',
    emoji: '🧊',
    defaultIntensity: 70,
    defaultOpacity: 90,
    defaultSpeed: 1.4,
    defaultWindDirection: 105,
    maxParticles: 180
  }
];

export const WEATHER_PRESET_MAP: Record<Exclude<WeatherType, 'none'>, WeatherPresetMeta> =
  WEATHER_PRESETS.reduce(
    (acc, item) => {
      acc[item.type] = item;
      return acc;
    },
    {} as Record<Exclude<WeatherType, 'none'>, WeatherPresetMeta>
  );

export const VALID_WEATHER_TYPES: ReadonlySet<WeatherType> = new Set<WeatherType>([
  'none',
  'rain',
  'storm',
  'snow',
  'snowstorm',
  'blizzard',
  'sandstorm',
  'volcano',
  'fog',
  'hail'
]);

export const DEFAULT_WEATHER_CONFIG: WeatherConfig = {
  type: 'none',
  intensity: 60,
  opacity: 85,
  speed: 1,
  windDirection: 100,
  thunderSound: true,
  rain: { enabled: false, intensity: 50, direction: 90 },
  snow: { enabled: false, intensity: 50 },
  wind: { enabled: false, intensity: 50, direction: 0 }
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Convierte intensidades heredadas (algunas versiones guardaban 0..1 y otras 0..100) a 0..100.
 */
function normalizeLegacyIntensity(raw: unknown, fallback = 60): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n > 0 && n <= 1) return Math.round(n * 100);
  return Math.round(clamp(n, 0, 100));
}

/**
 * Normaliza cualquier WeatherConfig (nuevo o heredado con rain/snow/wind) al formato unificado
 * manteniendo retrocompatibilidad total sin perder datos.
 */
export function normalizeWeatherConfig(
  raw?: Partial<WeatherConfig> | null
): WeatherConfig {
  const legacyRain = {
    enabled: Boolean(raw?.rain?.enabled),
    intensity: typeof raw?.rain?.intensity === 'number' ? raw.rain.intensity : 50,
    direction: typeof raw?.rain?.direction === 'number' ? raw.rain.direction : 90
  };
  const legacySnow = {
    enabled: Boolean(raw?.snow?.enabled),
    intensity: typeof raw?.snow?.intensity === 'number' ? raw.snow.intensity : 50
  };
  const legacyWind = {
    enabled: Boolean(raw?.wind?.enabled),
    intensity: typeof raw?.wind?.intensity === 'number' ? raw.wind.intensity : 50,
    direction: typeof raw?.wind?.direction === 'number' ? raw.wind.direction : 0
  };

  let type: WeatherType = 'none';
  let intensity = 60;
  let opacity = 85;
  let speed = 1;
  let windDirection = 100;
  const thunderSound = raw?.thunderSound !== false;

  const hasLegacyActive =
    (legacyRain.enabled && legacyRain.intensity > 0) ||
    (legacySnow.enabled && legacySnow.intensity > 0) ||
    (legacyWind.enabled && legacyWind.intensity > 0);

  if (
    raw?.type &&
    VALID_WEATHER_TYPES.has(raw.type) &&
    !(raw.type === 'none' && hasLegacyActive)
  ) {
    type = raw.type;
    const preset = type !== 'none' ? WEATHER_PRESET_MAP[type] : null;
    intensity =
      typeof raw.intensity === 'number' && Number.isFinite(raw.intensity)
        ? Math.round(clamp(raw.intensity, 0, 100))
        : (preset?.defaultIntensity ?? 60);
    opacity =
      typeof raw.opacity === 'number' && Number.isFinite(raw.opacity)
        ? Math.round(clamp(raw.opacity, 0, 100))
        : (preset?.defaultOpacity ?? 85);
    speed =
      typeof raw.speed === 'number' && Number.isFinite(raw.speed)
        ? Number(clamp(raw.speed, 0.25, 2.5).toFixed(2))
        : (preset?.defaultSpeed ?? 1);
    windDirection =
      typeof raw.windDirection === 'number' && Number.isFinite(raw.windDirection)
        ? ((Math.round(raw.windDirection) % 360) + 360) % 360
        : (preset?.defaultWindDirection ?? 100);
  } else {
    // Retrocompatibilidad: convertir partidas antiguas con rain/snow/wind al nuevo formato
    if (legacyRain.enabled && legacyRain.intensity > 0) {
      type = 'rain';
      intensity = normalizeLegacyIntensity(legacyRain.intensity, 60);
      windDirection = ((Math.round(legacyRain.direction) % 360) + 360) % 360;
      opacity = 80;
      speed = 1;
    } else if (legacySnow.enabled && legacySnow.intensity > 0) {
      type = legacyWind.enabled && legacyWind.intensity > 0 ? 'snowstorm' : 'snow';
      intensity = normalizeLegacyIntensity(legacySnow.intensity, 55);
      windDirection =
        type === 'snowstorm'
          ? ((Math.round(legacyWind.direction) % 360) + 360) % 360
          : 95;
      opacity = 85;
      speed = type === 'snowstorm' ? 1.35 : 1;
    } else if (legacyWind.enabled && legacyWind.intensity > 0) {
      type = 'sandstorm';
      intensity = normalizeLegacyIntensity(legacyWind.intensity, 50);
      windDirection = ((Math.round(legacyWind.direction) % 360) + 360) % 360;
      opacity = 65;
      speed = 1.25;
    } else {
      type = 'none';
      intensity = 60;
      opacity = 85;
      speed = 1;
      windDirection = 100;
    }
  }

  // Sincronizar también campos heredados para que código/exports antiguos sigan leyendo un estado coherente
  const isRainLike = type === 'rain' || type === 'storm' || type === 'hail';
  const isSnowLike = type === 'snow' || type === 'snowstorm' || type === 'blizzard';
  const isWindLike = type === 'sandstorm' || type === 'blizzard' || type === 'snowstorm';

  return {
    type,
    intensity,
    opacity,
    speed,
    windDirection,
    thunderSound,
    rain: {
      enabled: isRainLike && intensity > 0,
      intensity: isRainLike ? intensity : legacyRain.intensity,
      direction: isRainLike ? windDirection : legacyRain.direction
    },
    snow: {
      enabled: isSnowLike && intensity > 0,
      intensity: isSnowLike ? intensity : legacySnow.intensity
    },
    wind: {
      enabled: isWindLike && intensity > 0,
      intensity: isWindLike ? intensity : legacyWind.intensity,
      direction: isWindLike ? windDirection : legacyWind.direction
    }
  };
}

export function isWeatherActive(weather?: Partial<WeatherConfig> | null): boolean {
  const norm = normalizeWeatherConfig(weather);
  return norm.type !== 'none' && (norm.intensity ?? 0) > 0 && (norm.opacity ?? 0) > 0;
}

export type WeatherPerformanceTier = 'high' | 'medium' | 'low';

/**
 * Calcula el número máximo de partículas a emitir según tipo, intensidad (0-100 %)
 * y nivel de rendimiento actual (para mantener 60 fps en la TV).
 */
export function computeWeatherParticleCount(
  type: WeatherType,
  intensity: number,
  tier: WeatherPerformanceTier = 'high'
): number {
  if (type === 'none' || !Number.isFinite(intensity) || intensity <= 0) {
    return 0;
  }
  const preset = WEATHER_PRESET_MAP[type];
  if (!preset) return 0;
  const clamped = clamp(intensity, 0, 100) / 100;
  const tierMul = tier === 'low' ? 0.35 : tier === 'medium' ? 0.65 : 1.0;
  return Math.max(1, Math.round(preset.maxParticles * clamped * tierMul));
}

export function buildWeatherPresetConfig(type: WeatherType): WeatherConfig {
  if (type === 'none') {
    return normalizeWeatherConfig({ ...DEFAULT_WEATHER_CONFIG, type: 'none' });
  }
  const preset = WEATHER_PRESET_MAP[type];
  return normalizeWeatherConfig({
    type: preset.type,
    intensity: preset.defaultIntensity,
    opacity: preset.defaultOpacity,
    speed: preset.defaultSpeed,
    windDirection: preset.defaultWindDirection,
    thunderSound: true
  });
}

// ---------------------------------------------------------------------------
// Preferencia local del máster: "Ver clima en mi pantalla" (no afecta a TV ni remotos)
// ---------------------------------------------------------------------------
export const MASTER_SHOW_WEATHER_KEY = 'vtt_master_show_weather_v1';
export const MASTER_WEATHER_VISIBILITY_EVENT = 'vtt:master-weather-visibility-changed';

export function loadMasterShowWeather(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return true;
  try {
    const raw = window.localStorage.getItem(MASTER_SHOW_WEATHER_KEY);
    if (raw === null) return true;
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function saveMasterShowWeather(show: boolean): boolean {
  const next = Boolean(show);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(MASTER_SHOW_WEATHER_KEY, String(next));
      if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(
          new CustomEvent(MASTER_WEATHER_VISIBILITY_EVENT, { detail: { show: next } })
        );
      }
    } catch {
      // ignore
    }
  }
  return next;
}
