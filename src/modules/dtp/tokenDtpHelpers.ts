/**
 * tokenDtpHelpers.ts — Normalización y creación de fichas DTP (`entity.dtp`) para tokens.
 */

import type { TokenDtpStats, TokenSide } from '../../types/entity';
import {
  BESTIARY_LEVEL_PRESETS,
  type DtpArmorKey,
  type DtpAttackTableKey,
  type DtpMonster
} from './dtpTables';
import { interpolateMonsterStats } from './dtpCalculator';

const VALID_ARMOR_KEYS = new Set<DtpArmorKey>([
  'sa',
  'cuero',
  'cueroEnd',
  'cmalla',
  'coraza',
  'pdur'
]);

const VALID_ATTACK_KEYS = new Set<DtpAttackTableKey>([
  'wat1',
  'wat2',
  'wat3',
  'wat4',
  'wat5',
  'wat6',
  'wat7',
  'wat8',
  'wsd'
]);

function toFiniteInt(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function toOptionalNonNegInt(val: unknown): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return undefined;
  return Math.max(0, Math.round(n));
}

function toStringArray(val: unknown): string[] | undefined {
  if (!Array.isArray(val)) return undefined;
  const cleaned = val
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0);
  return cleaned;
}

/**
 * Normaliza un objeto `entity.dtp` parcial o legado garantizando tipos seguros.
 * Si la entrada no es un objeto válido, devuelve `undefined` para no alterar tokens antiguos sin ficha DTP.
 */
export function normalizeTokenDtp(raw: unknown): TokenDtpStats | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;

  const pvMax = Math.max(1, toFiniteInt(r.pvMax, 30));
  const pvCurrent = Math.max(0, toFiniteInt(r.pvCurrent, pvMax));

  const ppMax = toOptionalNonNegInt(r.ppMax);
  const ppCurrentRaw = toOptionalNonNegInt(r.ppCurrent);
  const ppCurrent =
    ppCurrentRaw !== undefined
      ? ppMax !== undefined
        ? Math.min(ppCurrentRaw, Math.max(ppMax, ppCurrentRaw))
        : ppCurrentRaw
      : ppMax;

  const armor: DtpArmorKey = VALID_ARMOR_KEYS.has(r.armor as DtpArmorKey)
    ? (r.armor as DtpArmorKey)
    : 'sa';

  const defaultAttackType: DtpAttackTableKey | undefined = VALID_ATTACK_KEYS.has(
    r.defaultAttackType as DtpAttackTableKey
  )
    ? (r.defaultAttackType as DtpAttackTableKey)
    : undefined;

  const levelRatioRaw = typeof r.levelRatio === 'number' ? r.levelRatio : Number(r.levelRatio);
  const levelRatio =
    r.levelRatio !== undefined && r.levelRatio !== null && Number.isFinite(levelRatioRaw)
      ? Math.max(0, Math.min(1, levelRatioRaw))
      : undefined;

  const result: TokenDtpStats = {
    pvCurrent,
    pvMax,
    BO: toFiniteInt(r.BO, 0),
    BD: toFiniteInt(r.BD, 0),
    BL: toFiniteInt(r.BL, 0),
    BM: toFiniteInt(r.BM, 0),
    BDM: toFiniteInt(r.BDM, 0),
    MM: toFiniteInt(r.MM, 0),
    INI: toFiniteInt(r.INI, 0),
    armor
  };

  if (typeof r.monsterId === 'string' && r.monsterId.trim().length > 0) {
    result.monsterId = r.monsterId.trim();
  }
  if (levelRatio !== undefined) {
    result.levelRatio = levelRatio;
  }
  if (ppMax !== undefined) {
    result.ppMax = ppMax;
  }
  if (ppCurrent !== undefined) {
    result.ppCurrent = ppCurrent;
  }
  if (defaultAttackType) {
    result.defaultAttackType = defaultAttackType;
  }
  const actions = toStringArray(r.actions);
  if (actions) {
    result.actions = actions;
  }
  const specials = toStringArray(r.specials);
  if (specials) {
    result.specials = specials;
  }
  if (typeof r.resistanceLabel === 'string' && r.resistanceLabel.trim().length > 0) {
    result.resistanceLabel = r.resistanceLabel.trim();
  }
  if (typeof r.isIndestructible === 'boolean') {
    result.isIndestructible = r.isIndestructible;
  }
  if (typeof r.notes === 'string' && r.notes.length > 0) {
    result.notes = r.notes;
  }

  return result;
}

/**
 * Crea una ficha DTP inicial por defecto según el bando del token.
 */
export function createDefaultTokenDtp(side: TokenSide = 'enemigo'): TokenDtpStats {
  if (side === 'jugador') {
    return {
      pvCurrent: 100,
      pvMax: 100,
      ppCurrent: 20,
      ppMax: 20,
      BO: 0,
      BD: 0,
      BL: 0,
      BM: 0,
      BDM: 0,
      MM: 0,
      INI: 0,
      armor: 'cuero',
      defaultAttackType: 'wat1'
    };
  }
  return {
    pvCurrent: 40,
    pvMax: 40,
    BO: 0,
    BD: 0,
    BL: 0,
    BM: 0,
    BDM: 0,
    MM: 0,
    INI: 0,
    armor: 'cuero',
    defaultAttackType: 'wat1'
  };
}

/**
 * Calcula los PV máximos derivados de una interpolación del bestiario.
 */
export function deriveMonsterPvMax(
  stats: ReturnType<typeof interpolateMonsterStats>
): number {
  if (stats.isIndestructible) return 100;
  if (stats.pvMax && stats.pvMax > 0) return stats.pvMax * 20;
  return 40;
}

/**
 * Devuelve el índice del preset de BESTIARY_LEVEL_PRESETS más cercano a `levelRatio`.
 */
export function getBestiaryLevelPresetIndex(levelRatio?: number): number {
  const ratio =
    typeof levelRatio === 'number' && Number.isFinite(levelRatio)
      ? Math.max(0, Math.min(1, levelRatio))
      : 0.4;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < BESTIARY_LEVEL_PRESETS.length; i++) {
    const dist = Math.abs(BESTIARY_LEVEL_PRESETS[i].factor - ratio);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Devuelve el nombre corto del nivel más cercano (p. ej. "Normal", "Fuerte", "Débil").
 */
export function getBestiaryLevelLabel(levelRatio?: number): string {
  const idx = getBestiaryLevelPresetIndex(levelRatio);
  return BESTIARY_LEVEL_PRESETS[idx]?.shortLabel ?? 'Normal';
}

/**
 * Sube (+1) o baja (-1) un escalón dentro de BESTIARY_LEVEL_PRESETS.
 * Devuelve `null` si ya está en el extremo correspondiente.
 */
export function stepBestiaryLevelRatio(
  currentRatio: number | undefined,
  direction: -1 | 1
): number | null {
  const ratio =
    typeof currentRatio === 'number' && Number.isFinite(currentRatio)
      ? Math.max(0, Math.min(1, currentRatio))
      : 0.4;
  const EPS = 0.005;
  if (direction > 0) {
    const next = BESTIARY_LEVEL_PRESETS.find((p) => p.factor > ratio + EPS);
    return next ? next.factor : null;
  }
  for (let i = BESTIARY_LEVEL_PRESETS.length - 1; i >= 0; i--) {
    if (BESTIARY_LEVEL_PRESETS[i].factor < ratio - EPS) {
      return BESTIARY_LEVEL_PRESETS[i].factor;
    }
  }
  return null;
}

/**
 * Detecta qué estadísticas numéricas de una ficha difieren de las esperadas por el bestiario
 * en su nivel actual (`currentDtp.levelRatio ?? 0.4`).
 */
export function getManualStatOverridesForMonster(
  monster: DtpMonster,
  currentDtp: Pick<TokenDtpStats, 'levelRatio' | 'pvMax' | 'BO' | 'BD' | 'BL' | 'BM' | 'BDM' | 'MM' | 'INI'>
): string[] {
  const expected = interpolateMonsterStats(monster, currentDtp.levelRatio ?? 0.4);
  const expectedPvMax = deriveMonsterPvMax(expected);
  const expectedIni = typeof expected.INI === 'number' ? expected.INI : 0;

  const modified: string[] = [];
  if (currentDtp.pvMax !== expectedPvMax) modified.push('PV máx');
  if (currentDtp.BO !== (expected.BO ?? 0)) modified.push('BO');
  if (currentDtp.BD !== (expected.BD ?? 0)) modified.push('BD');
  if (currentDtp.BL !== (expected.BL ?? 0)) modified.push('BL');
  if (currentDtp.BM !== (expected.BM ?? 0)) modified.push('BM');
  if (currentDtp.BDM !== (expected.BDM ?? 0)) modified.push('BDM');
  if (currentDtp.MM !== (expected.MM ?? 0)) modified.push('MM');
  if (currentDtp.INI !== expectedIni) modified.push('INI');
  return modified;
}

/**
 * Recalcula los stats de un token vinculado al bestiario para un nuevo `nextLevelRatio`,
 * conservando el daño recibido: `pvCurrent = max(0, nuevo pvMax - (pvMax anterior - pvCurrent))`.
 */
export function recalculateTokenDtpForMonsterLevel(
  monster: DtpMonster,
  currentDtp: TokenDtpStats,
  nextLevelRatio: number
): { dtp: TokenDtpStats; movementSquares: number | null } {
  const stats = interpolateMonsterStats(monster, nextLevelRatio);
  const newPvMax = deriveMonsterPvMax(stats);
  const previousDamage = currentDtp.pvMax - currentDtp.pvCurrent;
  const newPvCurrent = Math.max(0, Math.round(newPvMax - previousDamage));

  const dtp: TokenDtpStats = {
    ...currentDtp,
    monsterId: monster.id,
    levelRatio: stats.levelRatio,
    pvMax: newPvMax,
    pvCurrent: newPvCurrent,
    BO: stats.BO ?? 0,
    BD: stats.BD ?? 0,
    BL: stats.BL ?? 0,
    BM: stats.BM ?? 0,
    BDM: stats.BDM ?? 0,
    MM: stats.MM ?? 0,
    INI: typeof stats.INI === 'number' ? stats.INI : 0,
    defaultAttackType: currentDtp.defaultAttackType || stats.suggestedAttackType,
    actions: stats.actions,
    specials: stats.specials,
    resistanceLabel: stats.resistanceLabel,
    isIndestructible: stats.isIndestructible
  };

  return {
    dtp,
    movementSquares: stats.movementSquares
  };
}

/**
 * Construye `TokenDtpStats` a partir de un monstruo del bestiario y su nivel (0..1).
 */
export function createTokenDtpFromMonster(
  monster: DtpMonster,
  levelRatio: number = 0.4,
  existing?: Partial<TokenDtpStats>
): { dtp: TokenDtpStats; movementSquares: number | null } {
  const stats = interpolateMonsterStats(monster, levelRatio);
  const derivedPvMax =
    existing?.pvMax && existing.pvMax > 0
      ? existing.pvMax
      : deriveMonsterPvMax(stats);

  const armor: DtpArmorKey =
    existing?.armor && VALID_ARMOR_KEYS.has(existing.armor)
      ? existing.armor
      : stats.isIndestructible
      ? 'pdur'
      : 'cuero';

  const dtp: TokenDtpStats = {
    monsterId: monster.id,
    levelRatio: stats.levelRatio,
    pvCurrent: derivedPvMax,
    pvMax: derivedPvMax,
    BO: stats.BO ?? 0,
    BD: stats.BD ?? 0,
    BL: stats.BL ?? 0,
    BM: stats.BM ?? 0,
    BDM: stats.BDM ?? 0,
    MM: stats.MM ?? 0,
    INI: typeof stats.INI === 'number' ? stats.INI : 0,
    armor,
    defaultAttackType: stats.suggestedAttackType,
    actions: stats.actions,
    specials: stats.specials,
    resistanceLabel: stats.resistanceLabel,
    isIndestructible: stats.isIndestructible
  };

  return {
    dtp,
    movementSquares: stats.movementSquares
  };
}
