import type {
  Entity,
  StatusModifierStatKey,
  TokenStatus,
  TokenStatusModifiers
} from '../../types/entity';

export const STATUS_MODIFIER_KEYS: readonly StatusModifierStatKey[] = [
  'BO',
  'BD',
  'BL',
  'BM',
  'BDM',
  'MM'
] as const;

export type StatModifierTotals = Record<StatusModifierStatKey, number>;

export interface EffectiveDtpStatsResult {
  base: StatModifierTotals;
  modifiers: StatModifierTotals;
  effective: StatModifierTotals;
  hasAnyModifier: boolean;
}

/**
 * Normaliza el mapa de modificadores de un estado:
 * - Solo conserva las 6 claves permitidas (BO, BD, BL, BM, BDM, MM).
 * - Ignora 0, NaN, cadenas vacías o claves desconocidas (sin INI ni PV/PP).
 * - Devuelve `undefined` si no hay ningún modificador distinto de 0.
 */
export function normalizeStatusModifiers(raw: unknown): TokenStatusModifiers | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const out: TokenStatusModifiers = {};
  let count = 0;
  for (const key of STATUS_MODIFIER_KEYS) {
    const val = rec[key];
    if (val === undefined || val === null || val === '') continue;
    const num = typeof val === 'number' ? val : Number(val);
    if (!Number.isFinite(num)) continue;
    const rounded = Math.round(num);
    if (rounded !== 0) {
      out[key] = rounded;
      count++;
    }
  }
  return count > 0 ? out : undefined;
}

/**
 * Un estado se considera activo si `turnsRemaining` es `null` (indefinido) o `> 0`.
 * Los estados caducados (`turnsRemaining <= 0`) no aplican modificadores.
 */
export function isTokenStatusActive(
  status: Pick<TokenStatus, 'turnsRemaining'> | null | undefined
): boolean {
  if (!status) return false;
  if (status.turnsRemaining === null) return true;
  return typeof status.turnsRemaining === 'number' && Number.isFinite(status.turnsRemaining) && status.turnsRemaining > 0;
}

/**
 * Suma los modificadores de todos los estados ACTIVOS de un token.
 */
export function sumActiveStatusModifiers(
  statuses?: readonly TokenStatus[] | null
): StatModifierTotals {
  const totals: StatModifierTotals = { BO: 0, BD: 0, BL: 0, BM: 0, BDM: 0, MM: 0 };
  if (!Array.isArray(statuses) || statuses.length === 0) return totals;

  for (let i = 0; i < statuses.length; i++) {
    const st = statuses[i];
    if (!isTokenStatusActive(st) || !st.modifiers) continue;
    for (const key of STATUS_MODIFIER_KEYS) {
      const val = st.modifiers[key];
      if (typeof val === 'number' && Number.isFinite(val) && val !== 0) {
        totals[key] += Math.round(val);
      }
    }
  }
  return totals;
}

/**
 * Calcula los valores efectivos de BO, BD, BL, BM, BDM y MM sumando al valor base de `entity.dtp`
 * los modificadores de todos los estados activos. NUNCA muta `entity.dtp`.
 */
export function getEffectiveDtpStats(
  entity: Pick<Entity, 'dtp' | 'statuses'> | null | undefined
): EffectiveDtpStatsResult | null {
  if (!entity?.dtp) return null;
  const dtp = entity.dtp;
  const base: StatModifierTotals = {
    BO: Number.isFinite(dtp.BO) ? dtp.BO : 0,
    BD: Number.isFinite(dtp.BD) ? dtp.BD : 0,
    BL: Number.isFinite(dtp.BL) ? dtp.BL : 0,
    BM: Number.isFinite(dtp.BM) ? dtp.BM : 0,
    BDM: Number.isFinite(dtp.BDM) ? dtp.BDM : 0,
    MM: Number.isFinite(dtp.MM) ? dtp.MM : 0
  };
  const modifiers = sumActiveStatusModifiers(entity.statuses);
  const effective: StatModifierTotals = {
    BO: base.BO + modifiers.BO,
    BD: base.BD + modifiers.BD,
    BL: base.BL + modifiers.BL,
    BM: base.BM + modifiers.BM,
    BDM: base.BDM + modifiers.BDM,
    MM: base.MM + modifiers.MM
  };
  const hasAnyModifier = STATUS_MODIFIER_KEYS.some((k) => modifiers[k] !== 0);
  return { base, modifiers, effective, hasAnyModifier };
}

export function formatSignedModifier(delta: number): string {
  if (delta > 0) return `+${delta}`;
  if (delta < 0) return `−${Math.abs(delta)}`;
  return '0';
}

export function formatStatusModifiersSummary(modifiers?: TokenStatusModifiers): string {
  if (!modifiers) return '';
  const parts: string[] = [];
  for (const key of STATUS_MODIFIER_KEYS) {
    const val = modifiers[key];
    if (typeof val === 'number' && Number.isFinite(val) && val !== 0) {
      parts.push(`${key} ${formatSignedModifier(Math.round(val))}`);
    }
  }
  return parts.join(' · ');
}
