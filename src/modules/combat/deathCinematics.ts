import type { Entity, EffectPresetId } from '../../types/entity';
import type { DeathCinematicType } from '../../types/game';

export interface DeathCinematicMeta {
  type: DeathCinematicType;
  label: string;
  shortLabel: string;
  description: string;
  accentHex: string;
  durationMs: number;
  decalPreset: EffectPresetId;
  decalName: string;
  decalColor: string;
}

export const DEATH_CINEMATICS: DeathCinematicMeta[] = [
  {
    type: 'blood_explosion',
    label: 'Explosión de sangre',
    shortLabel: 'Sangre',
    description: 'Chorros arteriales, onda carmesí y salpicaduras',
    accentHex: '#8a2327',
    durationMs: 2450,
    decalPreset: 'death_blood_pool',
    decalName: 'Charco de sangre',
    decalColor: '#5c0e11'
  },
  {
    type: 'bone_explosion',
    label: 'Explosión de huesos',
    shortLabel: 'Huesos',
    description: 'Ráfaga de huesos girando y calavera rebotando',
    accentHex: '#e2e8f0',
    durationMs: 2500,
    decalPreset: 'death_bone_pile',
    decalName: 'Restos de huesos',
    decalColor: '#e2e8f0'
  },
  {
    type: 'turn_to_dust',
    label: 'Convertirse en polvo',
    shortLabel: 'Polvo',
    description: 'Se desintegra en ceniza brillante al viento',
    accentHex: '#a8a29e',
    durationMs: 2600,
    decalPreset: 'death_ash_pile',
    decalName: 'Polvo y cenizas',
    decalColor: '#a8a29e'
  },
  {
    type: 'incinerate',
    label: 'Calcinar',
    shortLabel: 'Fuego',
    description: 'Fogonazo solar, brasas ascendentes y humo denso',
    accentHex: '#f97316',
    durationMs: 2550,
    decalPreset: 'death_scorch_mark',
    decalName: 'Marca calcinada',
    decalColor: '#f97316'
  },
  {
    type: 'spectral_fade',
    label: 'Desvanecimiento espectral',
    shortLabel: 'Espectral',
    description: 'Vórtice etéreo cian/violeta y espíritus ascendiendo',
    accentHex: '#38bdf8',
    durationMs: 2550,
    decalPreset: 'death_spectral_residue',
    decalName: 'Residuo espectral',
    decalColor: '#38bdf8'
  },
  {
    type: 'freeze_shatter',
    label: 'Congelar y estallar',
    shortLabel: 'Hielo',
    description: 'Se cubre de hielo, se agrieta y revienta en esquirlas',
    accentHex: '#7dd3fc',
    durationMs: 2600,
    decalPreset: 'death_ice_shards',
    decalName: 'Esquirlas de hielo',
    decalColor: '#38bdf8'
  },
  {
    type: 'lightning_strike',
    label: 'Fulminado por un rayo',
    shortLabel: 'Rayo',
    description: 'Rayo desde el cielo con ramas, flash y chispas eléctricas',
    accentHex: '#facc15',
    durationMs: 2500,
    decalPreset: 'death_lightning_crater',
    decalName: 'Cráter fulminado',
    decalColor: '#facc15'
  },
  {
    type: 'acid_dissolve',
    label: 'Disuelto en ácido',
    shortLabel: 'Ácido',
    description: 'Burbujea y se derrite en un charco verde humeante',
    accentHex: '#739138',
    durationMs: 2600,
    decalPreset: 'death_acid_pool',
    decalName: 'Charco de ácido',
    decalColor: '#4c6622'
  },
  {
    type: 'void_consume',
    label: 'Engullido por el vacío',
    shortLabel: 'Vacío',
    description: 'Agujero negro en espiral que cierra con estallido violeta',
    accentHex: '#a855f7',
    durationMs: 2650,
    decalPreset: 'death_void_rift',
    decalName: 'Grieta del vacío',
    decalColor: '#7c3aed'
  }
];

export const DEATH_CINEMATIC_MAP: Record<DeathCinematicType, DeathCinematicMeta> = DEATH_CINEMATICS.reduce(
  (acc, item) => {
    acc[item.type] = item;
    return acc;
  },
  {} as Record<DeathCinematicType, DeathCinematicMeta>
);

export type DeathRemainsMode = 'blood' | 'grave' | 'none';
export type GraveVariantPreference = 'cross' | 'headstone' | 'mixed';

export interface DeathPreferences {
  removeToken: boolean;
  /** Retrocompatibilidad con versiones previas (true si al menos un bando deja restos). */
  leaveDecal: boolean;
  /** Qué restos aparecen al morir un enemigo / PNJ: Sangre, Tumba o Nada. */
  enemyRemains: DeathRemainsMode;
  /** Qué restos aparecen al morir un PJ (bando jugador): Sangre, Tumba o Nada. */
  playerRemains: DeathRemainsMode;
  /** Tipo de tumba para enemigos cuando `enemyRemains === 'grave'`: Cruz, Lápida o Variado (por defecto). */
  enemyGraveVariant: GraveVariantPreference;
  /** Tipo de tumba para PJ cuando `playerRemains === 'grave'`: Cruz, Lápida o Variado (por defecto). */
  playerGraveVariant: GraveVariantPreference;
  soundEnabled: boolean;
  cameraShake: boolean;
}

const PREFS_STORAGE_KEY = 'vtt_death_cinematic_prefs_v1';
let memoryFallbackPrefs: DeathPreferences | null = null;

const DEFAULT_DEATH_PREFS: DeathPreferences = {
  removeToken: true,
  leaveDecal: true,
  enemyRemains: 'blood',
  playerRemains: 'blood',
  enemyGraveVariant: 'mixed',
  playerGraveVariant: 'mixed',
  soundEnabled: true,
  cameraShake: true
};

function sanitizeRemainsMode(val: unknown, fallback: DeathRemainsMode): DeathRemainsMode {
  return val === 'blood' || val === 'grave' || val === 'none' ? val : fallback;
}

function sanitizeGraveVariantPreference(
  val: unknown,
  fallback: GraveVariantPreference = 'mixed'
): GraveVariantPreference {
  return val === 'cross' || val === 'headstone' || val === 'mixed' ? val : fallback;
}

export function isPlayerTokenEntity(entity: Pick<Entity, 'side'> | null | undefined): boolean {
  if (!entity) return false;
  const side = (entity as { side?: string }).side;
  return side === 'jugador' || side === 'pj';
}

export function resolveDeathRemainsForEntity(
  entity: Pick<Entity, 'side'> | null | undefined,
  prefs: DeathPreferences,
  explicitMode?: DeathRemainsMode
): DeathRemainsMode {
  if (explicitMode === 'blood' || explicitMode === 'grave' || explicitMode === 'none') {
    return explicitMode;
  }
  return isPlayerTokenEntity(entity) ? prefs.playerRemains : prefs.enemyRemains;
}

/**
 * Resuelve la variante concreta de tumba (`'cross'` o `'headstone'`) según el bando de la ficha
 * y la preferencia configurada (`'cross'` | `'headstone'` | `'mixed'`).
 */
export function resolveGraveVariantForEntity(
  entity: Pick<Entity, 'id' | 'side'>,
  prefs: Pick<DeathPreferences, 'enemyGraveVariant' | 'playerGraveVariant'>,
  explicitVariant?: GraveVariantPreference
): 'cross' | 'headstone' {
  const pref =
    explicitVariant ??
    (isPlayerTokenEntity(entity) ? prefs.playerGraveVariant : prefs.enemyGraveVariant);
  if (pref === 'cross' || pref === 'headstone') {
    return pref;
  }
  return pickGraveVariantForEntityId(entity.id);
}

export function shouldReduceGraveAnimation(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function loadDeathPreferences(): DeathPreferences {
  if (typeof window === 'undefined' || !window.localStorage) {
    return memoryFallbackPrefs ? { ...memoryFallbackPrefs } : { ...DEFAULT_DEATH_PREFS };
  }
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DEATH_PREFS };
    const parsed = JSON.parse(raw);
    const legacyLeaveDecal =
      typeof parsed.leaveDecal === 'boolean' ? parsed.leaveDecal : DEFAULT_DEATH_PREFS.leaveDecal;
    const legacyFallback: DeathRemainsMode = legacyLeaveDecal ? 'blood' : 'none';
    const enemyRemains = sanitizeRemainsMode(parsed.enemyRemains, legacyFallback);
    const playerRemains = sanitizeRemainsMode(parsed.playerRemains, legacyFallback);
    return {
      removeToken: typeof parsed.removeToken === 'boolean' ? parsed.removeToken : DEFAULT_DEATH_PREFS.removeToken,
      leaveDecal: enemyRemains !== 'none' || playerRemains !== 'none',
      enemyRemains,
      playerRemains,
      enemyGraveVariant: sanitizeGraveVariantPreference(parsed.enemyGraveVariant, 'mixed'),
      playerGraveVariant: sanitizeGraveVariantPreference(parsed.playerGraveVariant, 'mixed'),
      soundEnabled: typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : DEFAULT_DEATH_PREFS.soundEnabled,
      cameraShake: typeof parsed.cameraShake === 'boolean' ? parsed.cameraShake : DEFAULT_DEATH_PREFS.cameraShake
    };
  } catch {
    return { ...DEFAULT_DEATH_PREFS };
  }
}

export function saveDeathPreferences(prefs: Partial<DeathPreferences>): DeathPreferences {
  const current = loadDeathPreferences();
  const nextEnemy =
    prefs.enemyRemains !== undefined
      ? sanitizeRemainsMode(prefs.enemyRemains, current.enemyRemains)
      : prefs.leaveDecal === false && prefs.playerRemains === undefined
        ? 'none'
        : prefs.leaveDecal === true && current.enemyRemains === 'none'
          ? 'blood'
          : current.enemyRemains;
  const nextPlayer =
    prefs.playerRemains !== undefined
      ? sanitizeRemainsMode(prefs.playerRemains, current.playerRemains)
      : prefs.leaveDecal === false && prefs.enemyRemains === undefined
        ? 'none'
        : prefs.leaveDecal === true && current.playerRemains === 'none'
          ? 'blood'
          : current.playerRemains;

  const merged: DeathPreferences = {
    ...current,
    ...prefs,
    enemyRemains: nextEnemy,
    playerRemains: nextPlayer,
    enemyGraveVariant: sanitizeGraveVariantPreference(
      prefs.enemyGraveVariant ?? current.enemyGraveVariant,
      'mixed'
    ),
    playerGraveVariant: sanitizeGraveVariantPreference(
      prefs.playerGraveVariant ?? current.playerGraveVariant,
      'mixed'
    ),
    leaveDecal: nextEnemy !== 'none' || nextPlayer !== 'none'
  };
  memoryFallbackPrefs = { ...merged };
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // ignore storage errors
    }
  }
  return merged;
}

/**
 * Crea una entidad ligera de rastro en el suelo (zIndex: 5, debajo de los tokens en zIndex: 10).
 */
export function createDeathDecalEntity(
  sourceEntity: Entity,
  type: DeathCinematicType,
  gridSize: number = 70,
  radius?: number
): Entity {
  const meta = DEATH_CINEMATIC_MAP[type] || DEATH_CINEMATIC_MAP.blood_explosion;
  const safeGrid = gridSize > 0 ? gridSize : 70;
  const effectiveScale = radius && radius > 0 ? Math.max(0.5, Math.min(3.5, (radius * 2) / safeGrid)) : 1;

  return {
    id: `decal_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    type: 'effect',
    name: `${meta.decalName} (${sourceEntity.name || 'Caído'})`,
    x: sourceEntity.x,
    y: sourceEntity.y,
    rotation: 0,
    scaleX: Number(effectiveScale.toFixed(2)),
    scaleY: Number(effectiveScale.toFixed(2)),
    zIndex: 5,
    visibleToPlayers: sourceEntity.visibleToPlayers !== false,
    locked: false,
    opacity: 0.9,
    snapToGrid: false,
    effect: {
      preset: meta.decalPreset,
      category: 'decals',
      color: meta.decalColor,
      intensity: 85,
      speed: 1,
      emitsLight: false,
      baseLightRadius: 0
    }
  };
}

/**
 * Especificación geométrica exacta de la tumba en una casilla normalizada de 100×100 unidades
 * (origen en (0, 0), centro en (50, 50)). Escalar por `pixelsPerGrid / 100` garantiza que la
 * tumba nunca se salga de la casilla (ancho <= pixelsPerGrid, alto <= pixelsPerGrid).
 */
export const GRAVE_UNIT_SPEC = {
  cellSize: 100,
  shadow: { cx: 52, cy: 56, width: 64, height: 84, color: 0x000000, alpha: 0.25 },
  mound: {
    cx: 50,
    cy: 54,
    width: 56,
    height: 74,
    radius: 24,
    fillColor: 0x5a4030,
    strokeColor: 0x000000,
    strokeWidth: 3,
    lineColor: 0x3e2c20,
    lineWidth: 1.5
  },
  cross: {
    fillColor: 0xc9a46a,
    strokeColor: 0x000000,
    strokeWidth: 2.5,
    vertical: { cx: 50, topY: 8, bottomY: 46, width: 10, height: 38 },
    horizontal: { cx: 50, cy: 20, width: 30, height: 9 }
  },
  headstone: {
    fillColor: 0xb8bcc0,
    strokeColor: 0x000000,
    strokeWidth: 2.5,
    cx: 50,
    cy: 22,
    width: 30,
    height: 24
  }
} as const;

export function pickGraveVariantForEntityId(entityId: string): 'cross' | 'headstone' {
  let h = 2166136261;
  for (let i = 0; i < entityId.length; i++) {
    h ^= entityId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 2) === 0 ? 'cross' : 'headstone';
}

/**
 * Calcula los límites exactos en píxeles de la tumba (incluyendo sombra, montículo, contornos y cruz/lápida)
 * dentro de una casilla de `pixelsPerGrid × pixelsPerGrid`.
 */
export function getGraveWorldBounds(
  pixelsPerGrid: number,
  variant: 'cross' | 'headstone' = 'cross'
): { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number } {
  const s = (pixelsPerGrid > 0 ? pixelsPerGrid : 70) / GRAVE_UNIT_SPEC.cellSize;
  const sh = GRAVE_UNIT_SPEC.shadow;
  const md = GRAVE_UNIT_SPEC.mound;
  const mdHalfStroke = md.strokeWidth / 2;

  let minU = Math.min(sh.cx - sh.width / 2, md.cx - md.width / 2 - mdHalfStroke);
  let maxU = Math.max(sh.cx + sh.width / 2, md.cx + md.width / 2 + mdHalfStroke);
  let minV = Math.min(sh.cy - sh.height / 2, md.cy - md.height / 2 - mdHalfStroke);
  let maxV = Math.max(sh.cy + sh.height / 2, md.cy + md.height / 2 + mdHalfStroke);

  if (variant === 'cross') {
    const cr = GRAVE_UNIT_SPEC.cross;
    const hs = cr.strokeWidth / 2;
    minU = Math.min(minU, cr.horizontal.cx - cr.horizontal.width / 2 - hs);
    maxU = Math.max(maxU, cr.horizontal.cx + cr.horizontal.width / 2 + hs);
    minV = Math.min(minV, cr.vertical.topY - hs);
    maxV = Math.max(maxV, cr.vertical.bottomY + hs);
  } else {
    const hd = GRAVE_UNIT_SPEC.headstone;
    const hs = hd.strokeWidth / 2;
    minU = Math.min(minU, hd.cx - hd.width / 2 - hs);
    maxU = Math.max(maxU, hd.cx + hd.width / 2 + hs);
    minV = Math.min(minV, hd.cy - hd.height / 2 - hs);
    maxV = Math.max(maxV, hd.cy + hd.height / 2 + hs);
  }

  return {
    minX: minU * s,
    minY: minV * s,
    maxX: maxU * s,
    maxY: maxV * s,
    width: (maxU - minU) * s,
    height: (maxV - minV) * s
  };
}

/**
 * Crea una entidad ligera de tumba en el suelo (zIndex: 5, por encima del mapa y por debajo de fichas y paredes).
 * Tamaño fijo de 1 casilla exacta (100 unidades escaladas a `gridSize`), centrada en la casilla donde murió la ficha,
 * sin escalar nunca con el tamaño de la ficha/criatura.
 */
export function createDeathGraveEntity(
  sourceEntity: Entity,
  gridSize: number = 70,
  _radius?: number,
  variant?: 'cross' | 'headstone',
  gridOffset?: { x?: number; y?: number }
): Entity {
  const safeGrid = gridSize > 0 ? gridSize : 70;
  // Escala fija a 1 casilla exacta: 100 unidades locales * (safeGrid / 100) = safeGrid px
  const unitScale = Number((safeGrid / GRAVE_UNIT_SPEC.cellSize).toFixed(4));
  const resolvedVariant: 'cross' | 'headstone' =
    variant === 'cross' || variant === 'headstone'
      ? variant
      : pickGraveVariantForEntityId(sourceEntity.id);

  // Centrar exactamente en la casilla donde murió la ficha
  const ox = gridOffset?.x ?? 0;
  const oy = gridOffset?.y ?? 0;
  const cellCenterX = Math.floor((sourceEntity.x - ox) / safeGrid) * safeGrid + ox + safeGrid / 2;
  const cellCenterY = Math.floor((sourceEntity.y - oy) / safeGrid) * safeGrid + oy + safeGrid / 2;

  return {
    id: `grave_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    type: 'effect',
    name: `Tumba (${sourceEntity.name || 'Caído'})`,
    x: cellCenterX,
    y: cellCenterY,
    rotation: 0,
    scaleX: unitScale,
    scaleY: unitScale,
    zIndex: 5,
    visibleToPlayers: sourceEntity.visibleToPlayers !== false,
    locked: false,
    opacity: 1,
    snapToGrid: false,
    effect: {
      preset: 'death_grave',
      category: 'decals',
      color: '#5a4030',
      intensity: 100,
      speed: 1,
      emitsLight: false,
      baseLightRadius: 0,
      graveVariant: resolvedVariant,
      createdAt: Date.now()
    }
  };
}

// ---------------------------------------------------------------------------
// Temporizadores de finalización (exclusivos del máster)
// ---------------------------------------------------------------------------
const pendingFinalizers = new Map<string, ReturnType<typeof setTimeout>>();

export function scheduleMasterDeathFinalizer(
  eventId: string,
  delayMs: number,
  callback: () => void
): void {
  const existing = pendingFinalizers.get(eventId);
  if (existing) {
    clearTimeout(existing);
  }
  const timer = setTimeout(() => {
    pendingFinalizers.delete(eventId);
    callback();
  }, Math.max(0, delayMs));
  pendingFinalizers.set(eventId, timer);
}

export function cancelPendingDeathFinalizer(eventId: string): void {
  const timer = pendingFinalizers.get(eventId);
  if (timer) {
    clearTimeout(timer);
    pendingFinalizers.delete(eventId);
  }
}

export function cancelAllPendingDeathFinalizers(): void {
  for (const timer of pendingFinalizers.values()) {
    clearTimeout(timer);
  }
  pendingFinalizers.clear();
}

// ---------------------------------------------------------------------------
// Audio procedural ligero (Web Audio API, 100% offline)
// ---------------------------------------------------------------------------
let deathAudioCtx: AudioContext | null = null;

function getDeathAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!deathAudioCtx) {
    deathAudioCtx = new AudioContextClass();
  }
  if (deathAudioCtx.state === 'suspended') {
    deathAudioCtx.resume().catch(() => {});
  }
  return deathAudioCtx;
}

export function playDeathCinematicSound(type: DeathCinematicType, muted = false): void {
  if (muted) return;
  try {
    const ctx = getDeathAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const makeNoiseBuffer = (duration: number, decayFactor: number) => {
      const len = Math.max(1, Math.floor(ctx.sampleRate * duration));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const env = Math.exp(-i / (len * decayFactor));
        data[i] = (Math.random() * 2 - 1) * env;
      }
      return buf;
    };

    if (type === 'blood_explosion') {
      // Golpe grave húmedo + estallido filtrado
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(38, now + 0.24);
      const oGain = ctx.createGain();
      oGain.gain.setValueAtTime(0.28, now);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.connect(oGain);
      oGain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.27);

      const noise = ctx.createBufferSource();
      noise.buffer = makeNoiseBuffer(0.35, 0.28);
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(650, now);
      filter.frequency.exponentialRampToValueAtTime(220, now + 0.32);
      filter.Q.setValueAtTime(1.8, now);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.24, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(ctx.destination);
      noise.start(now);
    } else if (type === 'bone_explosion') {
      // Varios chasquidos secos y agudos como huesos rebotando
      const offsets = [0, 0.05, 0.11, 0.19, 0.29, 0.42];
      offsets.forEach((off, idx) => {
        const t = now + off;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        const baseFreq = 900 + ((idx * 270) % 700);
        osc.frequency.setValueAtTime(baseFreq, t);
        osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.45, t + 0.06);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.16 * Math.pow(0.84, idx), t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.08);
      });
    } else if (type === 'turn_to_dust') {
      // Soplo suave de arena/ceniza disipándose
      const noise = ctx.createBufferSource();
      noise.buffer = makeNoiseBuffer(0.85, 0.45);
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1600, now);
      filter.frequency.exponentialRampToValueAtTime(3600, now + 0.75);
      filter.Q.setValueAtTime(0.9, now);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.01, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);
    } else if (type === 'incinerate') {
      // Fogonazo de llamarada
      const noise = ctx.createBufferSource();
      noise.buffer = makeNoiseBuffer(0.7, 0.35);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2200, now);
      filter.frequency.exponentialRampToValueAtTime(280, now + 0.65);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.3, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.35);
      const oGain = ctx.createGain();
      oGain.gain.setValueAtTime(0.12, now);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      osc.connect(oGain);
      oGain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.38);
    } else if (type === 'spectral_fade') {
      // Barrido etéreo armónico ascendente/descendente
      [330, 495, 660].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.45, now + 0.75);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.11 / (idx + 1), now + 0.12);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.82);
      });
    } else if (type === 'freeze_shatter') {
      // Crujido cristalino agudo + estallido de hielo
      [1400, 2100, 2850, 3400].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        const t0 = now + idx * 0.04;
        osc.frequency.setValueAtTime(freq, t0);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.55, t0 + 0.22);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.11, t0);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.26);
      });
      const noise = ctx.createBufferSource();
      noise.buffer = makeNoiseBuffer(0.35, 0.25);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2800, now);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.22, now + 0.12);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      noise.connect(hp);
      hp.connect(nGain);
      nGain.connect(ctx.destination);
      noise.start(now + 0.12);
    } else if (type === 'lightning_strike') {
      // Trueno explosivo + chasquido eléctrico agudo
      const noise = ctx.createBufferSource();
      noise.buffer = makeNoiseBuffer(0.85, 0.3);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3800, now);
      lp.frequency.exponentialRampToValueAtTime(160, now + 0.8);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.34, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
      noise.connect(lp);
      lp.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);

      const crack = ctx.createOscillator();
      crack.type = 'sawtooth';
      crack.frequency.setValueAtTime(920, now);
      crack.frequency.exponentialRampToValueAtTime(95, now + 0.22);
      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.16, now);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      crack.connect(cGain);
      cGain.connect(ctx.destination);
      crack.start(now);
      crack.stop(now + 0.25);
    } else if (type === 'acid_dissolve') {
      // Siseo corrosivo + burbujeo grave
      const noise = ctx.createBufferSource();
      noise.buffer = makeNoiseBuffer(0.9, 0.5);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400, now);
      bp.Q.setValueAtTime(1.8, now);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
      noise.connect(bp);
      bp.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);

      [220, 310, 260, 380].forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        const t0 = now + idx * 0.14;
        osc.frequency.setValueAtTime(f, t0);
        osc.frequency.exponentialRampToValueAtTime(f * 1.9, t0 + 0.09);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.08, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.1);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.11);
      });
    } else if (type === 'void_consume') {
      // Barrido sub-grave de succión + implosión resonante
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + 0.5);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.75);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.linearRampToValueAtTime(0.28, now + 0.38);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.88);
    }
  } catch {
    // Ignorar errores de Web Audio si el navegador bloquea autoplay
  }
}
