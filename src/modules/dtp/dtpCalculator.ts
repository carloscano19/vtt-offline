/**
 * dtpCalculator.ts — Motor puro de cálculo DTP (portado de roldice)
 * Sin dependencias de DOM ni estado global: 100% testeable.
 */

import {
  ARMOR_NAMES,
  CRIT_MODIFIERS,
  CRIT_TABLES,
  DtpArmorKey,
  DtpAttackRow,
  DtpAttackTableKey,
  DtpAttackTableMeta,
  DtpCritLevel,
  DtpCritTableKey,
  DtpManeuverDifficultyId,
  DtpManeuverRow,
  DtpMonster,
  DtpPifiaTableKey,
  DtpRangeTextRow,
  DtpSocialFailTableKey,
  MANEUVER_TABLE,
  MAX_ROLL,
  OPEN_THRESHOLD,
  PIFIA_TABLES,
  PIFIA_THRESHOLD,
  SOCIAL_FAIL_TABLES,
  TABLE_META,
  WSD2_SPELL_TYPES
} from './dtpTables';

export type DtpAttackOutcomeType = 'pifia' | 'fail' | 'hit' | 'critical' | 'unknown';

export interface ParsedTableResult {
  type: DtpAttackOutcomeType;
  pv: number;
  crit: DtpCritLevel | null;
}

export interface TableLookupResult extends ParsedTableResult {
  meta: DtpAttackTableMeta | null;
}

export interface OpenDicePart {
  value: number;
  isOpen: boolean;
}

export interface OpenDiceComputation {
  total: number;
  parts: OpenDicePart[];
  firstRoll: number | null;
  canRollSecond: boolean;
  canRollThird: boolean;
  hasAnyRoll: boolean;
}

export interface DtpMagicMods {
  tension: number;
  distancia: number;
  tamano: number;
  prep: number;
  spellTypeId?: string;
}

export const DEFAULT_MAGIC_MODS: DtpMagicMods = {
  tension: 0,
  distancia: 0,
  tamano: 0,
  prep: -30,
  spellTypeId: 'agua'
};

export interface ResolveAttackInput {
  tableKey: DtpAttackTableKey;
  armorKey: DtpArmorKey;
  /** Tiradas físicas de d100 (1 a 3 casillas para tirada abierta 95+). */
  rolls?: Array<number | null | undefined>;
  /**
   * Modo rápido para PJ: total ya sumado (dado + BO) cantado directamente por el jugador.
   * Si se proporciona un número válido, se usa en lugar de `rolls + bonus1`.
   */
  directTotal?: number | null;
  /** En modo directTotal, permite marcar manualmente si el jugador sacó pifia (<=19 en su dado). */
  directIsPifia?: boolean;
  /** Bonificador principal (BO / BL / BM del atacante). */
  bonus1?: number;
  /** Bonificador puntual adicional (flanqueo, altura, etc.). */
  bonus2?: number;
  /** Penalizador principal (BD / BDM del defensor). */
  penalty1?: number;
  /** Penalizador puntual adicional (escudo, cobertura, fatiga, etc.). */
  penalty2?: number;
  /** Modificadores de magia WSD-1 y tipo WSD-2 (solo aplican cuando tableKey === 'wsd'). */
  magicMods?: Partial<DtpMagicMods>;
}

export interface ResolveAttackOutput {
  type: DtpAttackOutcomeType;
  pv: number;
  crit: DtpCritLevel | null;
  critMod: number | null;
  critTypeLabel: string;
  critTables: DtpCritTableKey[];
  pifiaTable: DtpPifiaTableKey;
  isMagic: boolean;
  isDirectTotal: boolean;
  diceTotal: number;
  parts: OpenDicePart[];
  bonusTotal: number;
  magicBonus: number;
  displayBonus: number;
  penaltyTotal: number;
  finalRoll: number;
  armorKey: DtpArmorKey;
  armorName: string;
  tableKey: DtpAttackTableKey;
  meta: DtpAttackTableMeta;
}

export interface ResolveRangeTableOutput {
  rawRoll: number;
  modifier: number;
  finalRoll: number;
  range: string;
  text: string;
  tableTitle: string;
}

export interface ResolveCriticalOutput extends ResolveRangeTableOutput {
  tableKey: DtpCritTableKey;
  critLevel: DtpCritLevel | null;
}

export interface ResolveFumbleOutput extends ResolveRangeTableOutput {
  tableKey: DtpPifiaTableKey;
}

export interface ResolveSocialFailOutput {
  rawRoll: number;
  range: string;
  text: string;
  tableKey: DtpSocialFailTableKey;
  tableTitle: string;
}

export type ManeuverOutcome = 'pifia' | 'fail' | 'success' | 'incredible';

export interface ResolveManeuverOutput {
  difficulty: DtpManeuverRow;
  rawRoll: number;
  mmBonus: number;
  extraMod: number;
  finalRoll: number;
  outcome: ManeuverOutcome;
}

export interface InterpolatedMonsterStats {
  monsterId: string;
  name: string;
  levelRatio: number;
  BO: number | null;
  BD: number | null;
  BL: number | null;
  BM: number | null;
  BDM: number | null;
  MM: number | null;
  BE: string | number | null;
  BI: string | number | null;
  INI: number | string | null;
  pvMin: number | null;
  pvMax: number | null;
  isIndestructible: boolean;
  resistanceLabel: string;
  costEnemy: number | null;
  costPlayer: number | null;
  costPlayerEffect: string;
  movementSquares: number | null;
  suggestedAttackType: DtpAttackTableKey;
  actions: string[];
  specials: string[];
}

/**
 * Convierte una celda de tabla DTP ('P', 'F', 0, 12, '14C', '10T') en resultado estructurado.
 * Idéntico a `parseResult` de roldice.
 */
export function parseTableResult(val: number | string): ParsedTableResult {
  if (val === 'P') return { type: 'pifia', pv: 0, crit: null };
  if (val === 'F') return { type: 'fail', pv: 0, crit: null };
  if (val === '0' || val === 0) return { type: 'hit', pv: 0, crit: null };
  const s = String(val);
  const m = s.match(/^(\d+)([TABCDE]?)$/);
  if (!m) return { type: 'hit', pv: 0, crit: null };
  const pv = parseInt(m[1], 10);
  const crit = (m[2] || null) as DtpCritLevel | null;
  return { type: crit ? 'critical' : 'hit', pv, crit };
}

function lookupAttackTable(
  table: readonly DtpAttackRow[],
  armorKey: DtpArmorKey,
  armorCols: readonly DtpArmorKey[],
  roll: number
): ParsedTableResult {
  const idx = armorCols.indexOf(armorKey);
  if (idx === -1) return { type: 'unknown', pv: 0, crit: null };

  for (const row of table) {
    const min = row[0];
    const max = row[1];
    if (roll >= min && roll <= max) {
      return parseTableResult(row[2 + idx]);
    }
  }

  if (roll < table[0][0]) {
    return parseTableResult(table[0][2 + idx]);
  }

  const lastRow = table[table.length - 1];
  return parseTableResult(lastRow[2 + idx]);
}

/**
 * Consulta directa de una tabla de ataque WAT-1..8 o WSD-3.
 * Idéntico a `window.DTP.getAttackResult` de roldice (incluye fallback pdur -> coraza en WAT-5 y WAT-6).
 */
export function getAttackResult(
  tableKey: DtpAttackTableKey,
  armorKey: DtpArmorKey,
  roll: number
): TableLookupResult {
  const meta = TABLE_META[tableKey];
  if (!meta) return { type: 'unknown', pv: 0, crit: null, meta: null };

  let effectiveArmor: DtpArmorKey = armorKey;
  if ((tableKey === 'wat5' || tableKey === 'wat6') && armorKey === 'pdur') {
    effectiveArmor = 'coraza';
  }

  const result = lookupAttackTable(meta.data, effectiveArmor, meta.armorCols, roll);
  return { ...result, meta };
}

/**
 * Suma hasta 3 casillas de dados físicos aplicando la regla de tirada abierta (95+) y tope 999.
 */
export function computeOpenDiceTotal(
  rolls: Array<number | null | undefined>
): OpenDiceComputation {
  const validValues = rolls
    .slice(0, 3)
    .map((v) => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null));

  const v1 = validValues[0] ?? null;
  const v2 = validValues[1] ?? null;
  const v3 = validValues[2] ?? null;

  const parts: OpenDicePart[] = [];
  if (v1 !== null) parts.push({ value: v1, isOpen: v1 >= OPEN_THRESHOLD });
  if (v2 !== null) parts.push({ value: v2, isOpen: v2 >= OPEN_THRESHOLD });
  if (v3 !== null) parts.push({ value: v3, isOpen: v3 >= OPEN_THRESHOLD });

  const sum = parts.reduce((acc, p) => acc + p.value, 0);
  const total = parts.length > 0 ? Math.min(sum, MAX_ROLL) : 0;

  return {
    total,
    parts,
    firstRoll: v1,
    canRollSecond: v1 !== null && v1 >= OPEN_THRESHOLD,
    canRollThird: v1 !== null && v1 >= OPEN_THRESHOLD && v2 !== null && v2 >= OPEN_THRESHOLD,
    hasAnyRoll: parts.length > 0
  };
}

/**
 * Suma total de los 4 modificadores de sortilegio WSD-1.
 */
export function getMagicModTotal(mods?: Partial<DtpMagicMods>): number {
  const merged = { ...DEFAULT_MAGIC_MODS, ...(mods || {}) };
  return (
    (Number(merged.tension) || 0) +
    (Number(merged.distancia) || 0) +
    (Number(merged.tamano) || 0) +
    (Number(merged.prep) || 0)
  );
}

/**
 * Resuelve un ataque completo DTP (físico WAT-1..8 o mágico WSD), replicando la lógica de roldice.
 * Soporta tanto el flujo con tirada de dado(s) + BO como el modo rápido de total ya sumado de un PJ.
 */
export function resolveAttack(input: ResolveAttackInput): ResolveAttackOutput {
  const meta = TABLE_META[input.tableKey];
  const isMagic = Boolean(meta.isMagic);
  const b1 = Number(input.bonus1) || 0;
  const b2 = Number(input.bonus2) || 0;
  const p1 = Number(input.penalty1) || 0;
  const p2 = Number(input.penalty2) || 0;
  const penaltyTotal = p1 + p2;
  const magicBonus = isMagic ? getMagicModTotal(input.magicMods) : 0;

  const spellType = isMagic
    ? WSD2_SPELL_TYPES.find((s) => s.id === (input.magicMods?.spellTypeId || DEFAULT_MAGIC_MODS.spellTypeId)) ||
      WSD2_SPELL_TYPES[0]
    : null;

  const critTypeLabel = isMagic && spellType ? spellType.critType : meta.critType;
  const critTables = isMagic && spellType ? [...spellType.critTables] : [...meta.critTables];

  const isDirectTotal =
    typeof input.directTotal === 'number' && Number.isFinite(input.directTotal);

  let diceTotal = 0;
  let parts: OpenDicePart[] = [];
  let bonusTotal = 0;
  let displayBonus = 0;
  let isRawPifia = false;

  if (isDirectTotal) {
    diceTotal = Math.trunc(input.directTotal!);
    bonusTotal = b2; // En total directo el BO ya está sumado en directTotal; solo se añade B2 puntual
    displayBonus = bonusTotal + magicBonus;
    isRawPifia = Boolean(input.directIsPifia);
  } else {
    const dice = computeOpenDiceTotal(input.rolls || []);
    diceTotal = dice.total;
    parts = dice.parts;
    bonusTotal = b1 + b2;
    displayBonus = bonusTotal + magicBonus;
    // Regla roldice: pifia automática si la 1ª tirada pura (sin modificar) es <= 19
    isRawPifia = dice.firstRoll !== null && dice.firstRoll <= PIFIA_THRESHOLD;
  }

  const finalRoll = Math.max(1, diceTotal + displayBonus - penaltyTotal);

  if (isRawPifia) {
    return {
      type: 'pifia',
      pv: 0,
      crit: null,
      critMod: null,
      critTypeLabel,
      critTables,
      pifiaTable: meta.pifiaTable,
      isMagic,
      isDirectTotal,
      diceTotal,
      parts,
      bonusTotal,
      magicBonus,
      displayBonus,
      penaltyTotal,
      finalRoll,
      armorKey: input.armorKey,
      armorName: ARMOR_NAMES[input.armorKey] || input.armorKey,
      tableKey: input.tableKey,
      meta
    };
  }

  const rawTableRes = getAttackResult(input.tableKey, input.armorKey, finalRoll);

  // Regla roldice/index.html: la pifia POR TOTAL MODIFICADO no aplica.
  // Si el total modificado cae en la zona 'P' (1-19) habiendo sacado > 19 en el dado, es fallo simple.
  let finalType: DtpAttackOutcomeType = rawTableRes.type;
  if (finalType === 'pifia') {
    finalType = 'fail';
  }

  const crit = rawTableRes.crit;
  const critMod = crit ? CRIT_MODIFIERS[crit] : null;

  return {
    type: finalType,
    pv: rawTableRes.pv,
    crit,
    critMod,
    critTypeLabel,
    critTables,
    pifiaTable: meta.pifiaTable,
    isMagic,
    isDirectTotal,
    diceTotal,
    parts,
    bonusTotal,
    magicBonus,
    displayBonus,
    penaltyTotal,
    finalRoll,
    armorKey: input.armorKey,
    armorName: ARMOR_NAMES[input.armorKey] || input.armorKey,
    tableKey: input.tableKey,
    meta
  };
}

function formatRowRange(min: number, max: number): string {
  if (min === max) return `${min}`;
  const minStr = min > 0 ? String(min) : `≤${max}`;
  if (min <= 0) return minStr;
  if (max >= 999) return `${min}+`;
  return `${min} – ${max}`;
}

function lookupRangeTextRows(
  rows: readonly DtpRangeTextRow[],
  roll: number
): { range: string; text: string } {
  for (const row of rows) {
    if (roll >= row[0] && roll <= row[1]) {
      return { range: formatRowRange(row[0], row[1]), text: row[2] };
    }
  }
  if (roll < rows[0][0]) {
    const first = rows[0];
    return { range: formatRowRange(first[0], first[1]), text: first[2] };
  }
  const last = rows[rows.length - 1];
  return { range: formatRowRange(last[0], last[1]), text: last[2] };
}

/**
 * Resuelve una tirada en una tabla de críticos (WCT-1..WCT-12).
 */
export function resolveCritical(
  tableKey: DtpCritTableKey,
  rawRoll: number,
  critLevel: DtpCritLevel | null = 'C',
  extraMod: number = 0
): ResolveCriticalOutput {
  const table = CRIT_TABLES[tableKey] || CRIT_TABLES.tajo;
  const levelMod = critLevel ? CRIT_MODIFIERS[critLevel] : 0;
  const modifier = levelMod + (Number(extraMod) || 0);
  const finalRoll = Math.trunc(rawRoll) + modifier;
  const found = lookupRangeTextRows(table.rows, finalRoll);

  return {
    tableKey: table.key,
    tableTitle: table.name,
    critLevel,
    rawRoll: Math.trunc(rawRoll),
    modifier,
    finalRoll,
    range: found.range,
    text: found.text
  };
}

/**
 * Resuelve una tirada en una tabla de pifias (WFP-1, WFP-2, WFP-3, WFP-4).
 */
export function resolveFumble(
  tableKey: DtpPifiaTableKey,
  rawRoll: number,
  modifier: number = 0
): ResolveFumbleOutput {
  const table = PIFIA_TABLES[tableKey] || PIFIA_TABLES.empunada;
  const mod = Number(modifier) || 0;
  const finalRoll = Math.trunc(rawRoll) + mod;
  const found = lookupRangeTextRows(table.rows, finalRoll);

  return {
    tableKey: table.key,
    tableTitle: table.name,
    rawRoll: Math.trunc(rawRoll),
    modifier: mod,
    finalRoll,
    range: found.range,
    text: found.text
  };
}

/**
 * Resuelve un fallo en tabla social (Elocuencia WBE2 o Intimidación WBI2).
 */
export function resolveSocialFail(
  tableKey: DtpSocialFailTableKey,
  rawRoll: number
): ResolveSocialFailOutput {
  const table = SOCIAL_FAIL_TABLES[tableKey] || SOCIAL_FAIL_TABLES.elocuencia;
  const roll = Math.trunc(rawRoll);
  const found = lookupRangeTextRows(table.rows, roll);

  return {
    tableKey: table.key,
    tableTitle: table.name,
    rawRoll: roll,
    range: found.range,
    text: found.text
  };
}

/**
 * Resuelve una maniobra de movimiento / habilidad según WM-1.
 */
export function resolveManeuver(
  difficultyId: DtpManeuverDifficultyId,
  rawRoll: number,
  mmBonus: number = 0,
  extraMod: number = 0
): ResolveManeuverOutput {
  const difficulty =
    MANEUVER_TABLE.find((row) => row.id === difficultyId) ||
    MANEUVER_TABLE.find((row) => row.id === 'media')!;

  const r = Math.trunc(rawRoll);
  const mm = Number(mmBonus) || 0;
  const extra = Number(extraMod) || 0;
  const finalRoll = r + mm + extra;

  let outcome: ManeuverOutcome;
  if (r <= PIFIA_THRESHOLD || finalRoll < difficulty.pifiaBelow) {
    outcome = 'pifia';
  } else if (finalRoll >= difficulty.incredibleMin) {
    outcome = 'incredible';
  } else if (finalRoll >= difficulty.successMin) {
    outcome = 'success';
  } else {
    outcome = 'fail';
  }

  return {
    difficulty,
    rawRoll: r,
    mmBonus: mm,
    extraMod: extra,
    finalRoll,
    outcome
  };
}

/**
 * Interpolación lineal exacta de roldice (`bestiaryLerp`).
 */
export function bestiaryLerp(
  minVal: number | string | null | undefined,
  maxVal: number | string | null | undefined,
  factor: number
): number | string | null {
  if (minVal === null || minVal === undefined) return null;
  if (maxVal === null || maxVal === undefined) return minVal;
  const clamped = Math.max(0, Math.min(1, Number.isFinite(factor) ? factor : 0.4));
  if (typeof minVal === 'string' || typeof maxVal === 'string') {
    return clamped > 0.5 ? maxVal : minVal;
  }
  return Math.round(minVal + (maxVal - minVal) * clamped);
}

function lerpNumberOrNull(
  minVal: number | null | undefined,
  maxVal: number | null | undefined,
  factor: number
): number | null {
  const res = bestiaryLerp(minVal, maxVal, factor);
  return typeof res === 'number' ? res : null;
}

/**
 * Extrae las casillas por turno desde el texto de movimiento del bestiario (ej: "7 pasos por turno." -> 7).
 */
export function parseMovementSquares(movementText?: string): number | null {
  if (!movementText) return null;
  const m = movementText.match(/(\d+)\s*(?:pasos?|cuadros?|casillas?)/i);
  if (!m) return null;
  const val = parseInt(m[1], 10);
  return Number.isFinite(val) ? val : null;
}

/**
 * Busca el índice de la fila `[min, max, text]` que corresponde a un resultado numérico.
 * Devuelve `-1` si la tabla está vacía.
 */
export function findRangeRowIndex(
  rows: readonly DtpRangeTextRow[],
  value: number
): number {
  if (!rows || rows.length === 0) return -1;
  for (let i = 0; i < rows.length; i++) {
    if (value >= rows[i][0] && value <= rows[i][1]) return i;
  }
  return value < rows[0][0] ? 0 : rows.length - 1;
}

/**
 * Formatea un rango `[min, max]` de tabla DTP de forma legible (ej: "≤5", "6–20", "50", "120+").
 */
export function formatDtpRange(min: number, max: number): string {
  if (min <= 0) return `≤${max}`;
  if (min === max) return `${min}`;
  if (max >= 999) return `${min}+`;
  return `${min}–${max}`;
}

const EFFECT_STATUS_PATTERNS: Array<{ status: string; pattern: RegExp }> = [
  { status: 'Aturdido', pattern: /\baturdid[oa]s?\b/i },
  { status: 'Sangrando', pattern: /\b(sangr\w*|hemorragia|desangr\w*|pv\s*por\s*asalto|pv\/asalto)\b/i },
  { status: 'Inconsciente', pattern: /\b(inconsciente|coma|desmay\w*|sin\s+sentido)\b/i },
  { status: 'Derribado', pattern: /\b(derribad[oa]|cae\s+al\s+suelo|al\s+suelo|tropieza|cae\s+y)\b/i },
  { status: 'Quemado', pattern: /\b(quemad\w*|en\s+llamas|ardiendo|fuego|abrasad\w*)\b/i },
  { status: 'Congelado', pattern: /\b(congelad\w*|escarch\w*|helad\w*|hipotermia)\b/i },
  { status: 'Cegado', pattern: /\b(cegad[oa]|cieg[oa]|sin\s+visi[oó]n)\b/i },
  { status: 'Envenenado', pattern: /\b(envenenad\w*|veneno|t[oó]xic\w*)\b/i },
  { status: 'Paralizado', pattern: /\b(paralizad\w*|par[aá]lisis|inmoviliz\w*)\b/i },
  { status: 'Agarrado', pattern: /\b(agarrad[oa]|atrapad[oa]|presa\s+en)\b/i },
  { status: 'Restringido', pattern: /\b(restringid\w*|enredad\w*|trabadas?)\b/i },
  { status: 'Asustado', pattern: /\b(asustad\w*|aterrorizad\w*|p[aá]nico|miedo|huye)\b/i }
];

/**
 * Extrae estados de combate mencionados en el texto de un crítico o pifia
 * para que los botones de aplicar estados reflejen exactamente la fila activa (calculada o elegida por el máster).
 */
export function extractStatusesFromEffectText(text: string): string[] {
  if (!text || typeof text !== 'string') return [];
  const norm = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const found: string[] = [];
  for (const { status, pattern } of EFFECT_STATUS_PATTERNS) {
    if (pattern.test(norm) && !found.includes(status)) {
      found.push(status);
    }
  }
  return found;
}

/**
 * Normaliza texto para coincidencias de acciones sin acentos ni mayúsculas.
 */
function normalizeActionText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export type ActionBonusStat = 'BO' | 'BL' | 'BM';

export interface ParsedMonsterActionAttack {
  stat: ActionBonusStat;
  bonus: number;
  tableKey: DtpAttackTableKey | null;
}

/**
 * Deduce la tabla de ataque a partir del texto de una acción concreta del bestiario.
 * Devuelve `null` si no se puede deducir con claridad (en cuyo caso se mantiene la tabla actual).
 */
export function inferActionTableFromText(
  actionText: string,
  stat?: ActionBonusStat
): DtpAttackTableKey | null {
  const norm = normalizeActionText(actionText);

  if (
    stat === 'BM' ||
    /\b(sortilegio|hechizo|conjuro|bolas? de fuego|rayos?|relampago|descarga magica)\b/.test(norm)
  ) {
    return 'wsd';
  }

  // Tipos de daño explícitos (prioridad alta)
  if (/\b(tajo|corte|cortante|filo)\b/.test(norm)) return 'wat1';
  if (/\b(contundente|contundentes|aplastamiento|impacto contundente)\b/.test(norm)) return 'wat2';
  if (/\b(presa|desequilibrio|agarrar|inmoviliz\w*|telarana|red|enredar|atrapa\w*|estrangul\w*)\b/.test(norm)) {
    return 'wat6';
  }
  if (/\b(2 manos|dos manos|mandoble|gran hacha|alabarda)\b/.test(norm)) return 'wat3';
  if (/\b(lanzamiento|arrojar|arrojadiz\w*|jabalina|lanzar piedra|lanzar roca)\b/.test(norm)) return 'wat8';
  if (/\b(proyectil|proyectiles|arco|flecha|ballesta|virote|disparo|perforacion)\b/.test(norm)) {
    return 'wat4';
  }
  if (/\b(garras?|dientes?|mandibulas?|mordisco|mordida|zarpazo|colmillos?|aguijon|picotazo)\b/.test(norm)) {
    return 'wat5';
  }
  if (/\b(porra|garrote|aporrear|martillo|maza|baston|clava)\b/.test(norm)) return 'wat2';
  if (/\b(espada|cuchillo|hacha|daga|cimitarra|sable|lanza)\b/.test(norm)) return 'wat1';
  if (/\b(puno|punetazo|patada|manos y pies|desarmado|sin armas)\b/.test(norm)) return 'wat7';

  return null;
}

/**
 * Extrae el stat (BO/BL/BM), valor numérico de bonus y tabla sugerida de una acción del bestiario.
 * Ejemplo: "Garras y Mandíbulas (BO +70, Corte)" -> { stat: 'BO', bonus: 70, tableKey: 'wat1' }.
 * Devuelve `null` si la acción no contiene un bonus BO/BL/BM explícito.
 */
export function parseMonsterActionAttack(actionText: string): ParsedMonsterActionAttack | null {
  if (!actionText || typeof actionText !== 'string') return null;

  const statFirst = actionText.match(/\b(BO|BL|BM)\s*[:=]?\s*([+-]?\s*\d+)/i);
  const numFirst = !statFirst ? actionText.match(/([+-]?\s*\d+)\s*(BO|BL|BM)\b/i) : null;

  let statRaw: string | null = null;
  let numRaw: string | null = null;

  if (statFirst) {
    statRaw = statFirst[1];
    numRaw = statFirst[2];
  } else if (numFirst) {
    numRaw = numFirst[1];
    statRaw = numFirst[2];
  }

  if (!statRaw || !numRaw) return null;

  const stat = statRaw.toUpperCase() as ActionBonusStat;
  const bonus = parseInt(numRaw.replace(/\s+/g, ''), 10);
  if (!Number.isFinite(bonus)) return null;

  return {
    stat,
    bonus,
    tableKey: inferActionTableFromText(actionText, stat)
  };
}

/**
 * Sugiere la tabla de ataque por defecto más adecuada a partir de las acciones y stats del monstruo.
 * Solo elige Sortilegios (`wsd`) si la criatura es claramente lanzadora (BM > 0 con acciones de conjuro,
 * o sin BO físico con BL > 0 lanzando bolas de fuego/sortilegios como la Estatua de Ojos de Fuego).
 * En caso contrario, prioriza un ataque físico.
 */
export function inferDefaultAttackType(
  actions: string[] = [],
  bmOrStats?: number | null | { BO?: number | null; BL?: number | null; BM?: number | null }
): DtpAttackTableKey {
  const joined = normalizeActionText(actions.join(' '));
  const hasSpellActions = /\b(sortilegio|hechizo|bolas? de fuego|rayos?|conjuro|lanzar magia|ataque magico)\b/.test(
    joined
  );

  let canCastMagic = false;
  if (bmOrStats === undefined) {
    canCastMagic = hasSpellActions;
  } else if (typeof bmOrStats === 'object' && bmOrStats !== null) {
    const bm = bmOrStats.BM ?? 0;
    const bo = bmOrStats.BO ?? 0;
    const bl = bmOrStats.BL ?? 0;
    canCastMagic = hasSpellActions && (bm > 0 || (bo <= 0 && bl > 0));
  } else {
    canCastMagic = hasSpellActions && (bmOrStats ?? 0) > 0;
  }

  if (canCastMagic) return 'wsd';
  if (/\b(garras?|dientes?|mandibulas?|mordisco|mordida|zarpazo|colmillos?)\b/.test(joined)) return 'wat5';
  if (/\b(proyectil|proyectiles|arco|flecha|ballesta|disparo)\b/.test(joined)) return 'wat4';
  if (/\b(2 manos|dos manos|mandoble|gran hacha)\b/.test(joined)) return 'wat3';
  if (/\b(contundente|contundentes|porra|garrote|aporrear|martillo|maza|aplastamiento)\b/.test(joined)) {
    return 'wat2';
  }
  if (/\b(agarrar|presa|desequilibr\w*|atrapa\w*|telarana|red)\b/.test(joined)) return 'wat6';
  if (/\b(lanzamiento|arrojar|jabalina)\b/.test(joined)) return 'wat8';
  if (/\b(puno|punetazo|patada|manos y pies)\b/.test(joined)) return 'wat7';
  if (/\b(tajo|corte|filo|espada|cuchillo|hacha|daga)\b/.test(joined)) return 'wat1';
  return 'wat1';
}

/**
 * Interpola las estadísticas completas de un monstruo del bestiario entre `min` (0.0) y `max` (1.0).
 * Replica exactamente la lógica de `bestiaryRenderMonster` / `bestiaryCopyCardToClipboard` de roldice.
 */
export function interpolateMonsterStats(
  monster: DtpMonster,
  levelRatio: number = 0.4
): InterpolatedMonsterStats {
  const factor = Math.max(0, Math.min(1, Number.isFinite(levelRatio) ? levelRatio : 0.4));
  const L = monster.min;
  const H = monster.max;

  const isIndestructible = Boolean(L.isIndestructible);
  const pvMin = lerpNumberOrNull(L.pvMin, H.pvMin, factor);
  const pvMax = lerpNumberOrNull(L.pvMax, H.pvMax, factor);

  let resistanceLabel: string;
  if (isIndestructible) {
    resistanceLabel = 'Indestructible';
  } else if (
    L.pvMin !== null &&
    L.pvMin !== undefined &&
    L.pvMin <= 20 &&
    pvMin !== null &&
    pvMax !== null
  ) {
    resistanceLabel =
      pvMin === pvMax
        ? `${pvMin} asaltos recibiendo daño`
        : `${pvMin} – ${pvMax} asaltos recibiendo daño`;
  } else if (monster.asaltos) {
    resistanceLabel = monster.asaltos;
  } else if (
    L.pvMin !== null &&
    L.pvMin !== undefined &&
    pvMin !== null &&
    pvMax !== null
  ) {
    const r1 = Math.max(1, Math.round(pvMin / 15));
    const r2 = Math.max(r1, Math.round(pvMax / 15));
    resistanceLabel =
      r1 === r2
        ? `${r1} asaltos recibiendo daño`
        : `${r1} – ${r2} asaltos recibiendo daño`;
  } else {
    resistanceLabel = '2 – 4 asaltos recibiendo daño';
  }

  const costEnemy =
    L.costEnemy !== null && L.costEnemy !== undefined
      ? lerpNumberOrNull(L.costEnemy, H.costEnemy, factor)
      : null;
  const costPlayer =
    L.costPlayer !== null && L.costPlayer !== undefined
      ? lerpNumberOrNull(L.costPlayer, H.costPlayer, factor)
      : null;
  const costPlayerEffect =
    (factor > 0.5 ? H.costPlayerEffect : L.costPlayerEffect) || '';

  const iniMin = L.INI !== undefined ? L.INI : 0;
  const iniMax = H.INI !== undefined ? H.INI : 0;
  const bo = lerpNumberOrNull(L.BO, H.BO, factor);
  const bl = lerpNumberOrNull(L.BL, H.BL, factor);
  const bm = lerpNumberOrNull(L.BM, H.BM, factor);

  return {
    monsterId: monster.id,
    name: monster.name,
    levelRatio: factor,
    BO: bo,
    BD: lerpNumberOrNull(L.BD, H.BD, factor),
    BL: bl,
    BM: bm,
    BDM: lerpNumberOrNull(L.BDM, H.BDM, factor),
    MM: lerpNumberOrNull(L.MM, H.MM, factor),
    BE: bestiaryLerp(L.BE, H.BE, factor),
    BI: bestiaryLerp(L.BI, H.BI, factor),
    INI: bestiaryLerp(iniMin, iniMax, factor),
    pvMin,
    pvMax,
    isIndestructible,
    resistanceLabel,
    costEnemy,
    costPlayer,
    costPlayerEffect,
    movementSquares: parseMovementSquares(monster.movement),
    suggestedAttackType: inferDefaultAttackType(monster.actions, { BO: bo, BL: bl, BM: bm }),
    actions: Array.isArray(monster.actions) ? [...monster.actions] : [],
    specials: Array.isArray(monster.specials) ? [...monster.specials] : []
  };
}
