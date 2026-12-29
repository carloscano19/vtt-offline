import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Skull
} from 'lucide-react';
import {
  loadMasterSectionExpanded,
  resolveSpoilerListVisibility,
  saveMasterSectionExpanded
} from '../../../../modules/settings/masterSpoilerGuard';
import { useGameStore } from '../../../../stores/useGameStore';
import { useUIStore, DtpToolTab } from '../../../../stores/useUIStore';
import {
  ARMOR_NAMES,
  BESTIARY_LEVEL_PRESETS,
  CRIT_MODIFIERS,
  CRIT_TABLES,
  DtpArmorKey,
  DtpAttackTableKey,
  DtpCritLevel,
  DtpCritTableKey,
  DtpManeuverDifficultyId,
  DtpMonster,
  DtpPifiaTableKey,
  DtpSocialFailTableKey,
  INITIAL_BESTIARY,
  MANEUVER_TABLE,
  OPEN_THRESHOLD,
  PIFIA_TABLES,
  SOCIAL_CLASH_TABLES,
  SOCIAL_FAIL_MODIFIERS_NOTE,
  SOCIAL_FAIL_TABLES,
  TABLE_META,
  WSD1_OPTIONS,
  WSD2_SPELL_TYPES
} from '../../../../modules/dtp/dtpTables';
import {
  DEFAULT_MAGIC_MODS,
  DtpMagicMods,
  ParsedMonsterActionAttack,
  extractStatusesFromEffectText,
  findRangeRowIndex,
  formatDtpRange,
  getMagicModTotal,
  inferDefaultAttackType,
  interpolateMonsterStats,
  parseMonsterActionAttack,
  resolveAttack,
  resolveCritical,
  resolveFumble,
  resolveManeuver,
  resolveSocialFail
} from '../../../../modules/dtp/dtpCalculator';
import {
  BestiaryLoadResult,
  getCachedBestiary,
  loadBestiary,
  searchBestiary
} from '../../../../modules/dtp/bestiaryService';
import {
  buildBestiaryTokenImagePatch,
  ensureBestiaryMonsterImageAsset
} from '../../../../modules/dtp/bestiaryImageAsset';
import {
  createTokenDtpFromMonster,
  getBestiaryLevelLabel,
  getBestiaryLevelPresetIndex
} from '../../../../modules/dtp/tokenDtpHelpers';
import {
  formatSignedModifier,
  getEffectiveDtpStats
} from '../../../../modules/dtp/statusModifiers';
import { cleanTokenName, resolveTokenDisplayName } from '../../../../utils/tokenName';
import { snapEntityCenterToGrid } from '../../../../pixi/utils/coordinates';
import { tokenFootprintRegistry } from '../../../../pixi/utils/tokenFootprintRegistry';
import { getAllAssets, getAsset } from '../../../../db/dexie';
import { DeathCinematicPopover } from '../DeathCinematicPopover';
import { DtpTokenSheetEditor } from './DtpTokenSheetEditor';
import { DtpInteractiveTable } from './DtpInteractiveTable';
import { CombatSfxBar } from './CombatSfxBar';
import { sortStatusNamesEs } from '../../../../modules/combat/statusSorting';
import type { Entity } from '../../../../types/entity';

const ARMOR_KEYS: DtpArmorKey[] = ['sa', 'cuero', 'cueroEnd', 'cmalla', 'coraza', 'pdur'];
const ATTACK_KEYS: DtpAttackTableKey[] = ['wat1', 'wat2', 'wat3', 'wat4', 'wat5', 'wat6', 'wat7', 'wat8', 'wsd'];
const CRIT_LEVELS: DtpCritLevel[] = ['T', 'A', 'B', 'C', 'D', 'E'];
const QUICK_STATUSES = sortStatusNamesEs([
  'Aturdido',
  'Congelado',
  'Derribado',
  'Dormido',
  'Envenenado',
  'Inconsciente',
  'Quemado',
  'Sangrando'
]);

type BonusStatKey = 'BO' | 'BL' | 'BM';
type PcInputMode = 'dice_plus_bo' | 'direct_total';

function parseOptInt(raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

const UNNAMED_TOKEN_FALLBACK = 'Token sin nombre';
const UNNAMED_TOKEN_COPY_RE = /^Token sin nombre(?:\s*\(copia\))+$/i;

export interface DtpCombatantOption {
  id: string;
  label: string;
  entity: Entity;
}

export interface DtpCombatantOptionGroups {
  pjs: DtpCombatantOption[];
  enemies: DtpCombatantOption[];
  others: DtpCombatantOption[];
}

function isUnnamedTokenLabel(label: string): boolean {
  return label === UNNAMED_TOKEN_FALLBACK || UNNAMED_TOKEN_COPY_RE.test(label);
}

/**
 * Resuelve y limpia el nombre visible de un token para mostrarlo en la calculadora DTP
 * (sin modificar el nombre guardado en la entidad):
 * 1. Usa resolveTokenDisplayName(entityName, assetName) como el panel DTP.
 * 2. Aplica cleanTokenName para limpiar sufijos antiguos (p. ej. "-removebg-preview").
 * 3. Si tras limpiar no queda nada útil, reintenta con el nombre del asset o devuelve "Token sin nombre".
 */
export function formatDtpCombatantDisplayName(
  entityName?: string | null,
  assetName?: string | null
): string {
  const resolved = resolveTokenDisplayName(entityName, assetName, UNNAMED_TOKEN_FALLBACK);
  if (isUnnamedTokenLabel(resolved)) {
    return resolved;
  }

  const cleaned = cleanTokenName(resolved);
  if (cleaned && cleaned !== 'Token') {
    return cleaned;
  }
  if (cleaned === 'Token' && /\btoken\b/i.test(resolved)) {
    return 'Token';
  }

  const fromAsset = resolveTokenDisplayName('', assetName, UNNAMED_TOKEN_FALLBACK);
  if (!isUnnamedTokenLabel(fromAsset)) {
    return fromAsset;
  }
  return UNNAMED_TOKEN_FALLBACK;
}

/**
 * Agrupa exclusivamente entidades de tipo 'token' para los desplegables Atacante y Objetivo:
 * - Personajes (PJ)
 * - Enemigos
 * - Otros (sin bando)
 * Ordena alfabéticamente dentro de cada grupo y numera "Token sin nombre 1", "2"… si hay varios.
 */
export function buildDtpCombatantOptions(
  entities: readonly Entity[],
  assetNamesById: Readonly<Record<string, string>> = {}
): DtpCombatantOptionGroups {
  type DraftOption = { id: string; baseLabel: string; unnamed: boolean; entity: Entity };
  const pjs: DraftOption[] = [];
  const enemies: DraftOption[] = [];
  const others: DraftOption[] = [];

  for (const e of entities) {
    if (e.type !== 'token') continue;
    const assetName = e.assetId ? assetNamesById[e.assetId] : undefined;
    const baseLabel = formatDtpCombatantDisplayName(e.name, assetName);
    const draft: DraftOption = {
      id: e.id,
      baseLabel,
      unnamed: isUnnamedTokenLabel(baseLabel),
      entity: e
    };
    if (e.side === 'jugador') {
      pjs.push(draft);
    } else if (e.side === 'enemigo') {
      enemies.push(draft);
    } else {
      others.push(draft);
    }
  }

  const sortAlpha = (a: DraftOption, b: DraftOption) =>
    a.baseLabel.localeCompare(b.baseLabel, 'es', { sensitivity: 'base', numeric: true }) ||
    a.id.localeCompare(b.id);

  pjs.sort(sortAlpha);
  enemies.sort(sortAlpha);
  others.sort(sortAlpha);

  const totalUnnamed =
    pjs.filter((o) => o.unnamed).length +
    enemies.filter((o) => o.unnamed).length +
    others.filter((o) => o.unnamed).length;

  let unnamedCounter = 0;
  const finalize = (list: DraftOption[]): DtpCombatantOption[] =>
    list.map((o) => {
      let label = o.baseLabel;
      if (o.unnamed && totalUnnamed > 1) {
        unnamedCounter += 1;
        label = `${UNNAMED_TOKEN_FALLBACK} ${unnamedCounter}`;
      }
      return { id: o.id, label, entity: o.entity };
    });

  return {
    pjs: finalize(pjs),
    enemies: finalize(enemies),
    others: finalize(others)
  };
}

interface DtpCalculatorPanelProps {
  largeMode?: boolean;
}

/**
 * Resuelve el total final de PV a aplicar al defensor a partir del daño calculado
 * y la casilla editable «PV a aplicar»:
 * - Si `manualInput` es `null` o está vacío (`''`), usa el valor calculado.
 * - Si el máster escribe un número (≥ 0), manda ese valor exacto (0 desactiva el botón).
 */
export function resolveDamageToApply(
  calculatedPv: number,
  manualInput: string | null
): { effectivePv: number; isManualOverride: boolean; displayValue: string } {
  const safeCalc = Math.max(0, Number.isFinite(calculatedPv) ? Math.round(calculatedPv) : 0);
  if (manualInput === null) {
    return { effectivePv: safeCalc, isManualOverride: false, displayValue: String(safeCalc) };
  }
  const trimmed = manualInput.trim();
  if (trimmed === '') {
    return { effectivePv: safeCalc, isManualOverride: false, displayValue: '' };
  }
  const parsed = parseInt(trimmed, 10);
  if (!Number.isFinite(parsed)) {
    return { effectivePv: safeCalc, isManualOverride: false, displayValue: manualInput };
  }
  const clamped = Math.max(0, parsed);
  return {
    effectivePv: clamped,
    isManualOverride: clamped !== safeCalc,
    displayValue: manualInput
  };
}

/**
 * Resuelve la criatura activa del bestiario:
 * - Si la criatura seleccionada está en `filteredMonsters`, la mantiene.
 * - Si hay texto de búsqueda y `filteredMonsters` tiene resultados pero la seleccionada
 *   no está entre ellos, selecciona el primer resultado (`filteredMonsters[0]`).
 * - Si no hay resultados o no hay búsqueda, conserva la selección actual.
 */
export function resolveActiveBestiaryMonster(params: {
  allMonsters: readonly DtpMonster[];
  filteredMonsters: readonly DtpMonster[];
  selectedMonsterId: string;
  query: string;
}): DtpMonster | null {
  const { allMonsters, filteredMonsters, selectedMonsterId, query } = params;
  const inFiltered = filteredMonsters.find((m) => m.id === selectedMonsterId);
  if (inFiltered) return inFiltered;

  if (query.trim().length > 0 && filteredMonsters.length > 0) {
    return filteredMonsters[0];
  }

  return (
    allMonsters.find((m) => m.id === selectedMonsterId) ||
    filteredMonsters[0] ||
    null
  );
}

/**
 * Detecta si una línea de `attacker.dtp.actions` es un título de sección
 * (sin ataque utilizable, en mayúsculas y sin dos puntos, p. ej. "TÁCTICA Y ATAQUE BÁSICO",
 * "HABILIDADES ESPECIALES", "ANTES DE CAER").
 */
export function isMonsterActionSectionHeading(
  line: string,
  parsed: ParsedMonsterActionAttack | null = parseMonsterActionAttack(line)
): boolean {
  if (parsed !== null) return false;
  const trimmed = (line || '').trim();
  if (!trimmed || trimmed.includes(':')) return false;
  const letters = trimmed.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '');
  if (letters.length < 3) return false;
  return trimmed === trimmed.toLocaleUpperCase('es');
}

export type SocialRivalModifier = 0 | 20 | -10;

export function resolveSocialFailWithRivalModifier(
  tableKey: DtpSocialFailTableKey,
  rawRoll: number,
  rivalMod: SocialRivalModifier
): {
  rawRoll: number;
  rivalMod: SocialRivalModifier;
  adjustedRoll: number;
  rowIndex: number;
  rangeLabel: string;
  text: string;
  summaryLine: string;
} {
  const safeRoll = Math.max(1, Math.min(100, Math.trunc(rawRoll)));
  const adjustedRoll = Math.max(1, Math.min(100, safeRoll + rivalMod));
  const table = SOCIAL_FAIL_TABLES[tableKey] || SOCIAL_FAIL_TABLES.elocuencia;
  const rowIndex = findRangeRowIndex(table.rows, adjustedRoll);
  const resolved = resolveSocialFail(tableKey, adjustedRoll);
  const row = table.rows[rowIndex] || table.rows[table.rows.length - 1];
  const rangeLabel = formatDtpRange(row[0], row[1]);
  const modExpr =
    rivalMod > 0
      ? ` + ${rivalMod} = ${adjustedRoll}`
      : rivalMod < 0
      ? ` − ${Math.abs(rivalMod)} = ${adjustedRoll}`
      : '';
  return {
    rawRoll: safeRoll,
    rivalMod,
    adjustedRoll,
    rowIndex,
    rangeLabel,
    text: resolved.text,
    summaryLine: `Tirada ${safeRoll}${modExpr} → ${rangeLabel}`
  };
}

export const DtpCalculatorPanel: React.FC<DtpCalculatorPanelProps> = ({ largeMode = false }) => {
  const entities = useGameStore((s) => s.game.entities);
  const gridSize = useGameStore((s) => s.game.grid.size || 70);
  const masterCamera = useGameStore((s) => s.game.masterCamera);
  const adjustTokenPv = useGameStore((s) => s.adjustTokenPv);
  const addTokenStatus = useGameStore((s) => s.addTokenStatus);
  const addEntity = useGameStore((s) => s.addEntity);
  const linkTokenToBestiaryMonster = useGameStore((s) => s.linkTokenToBestiaryMonster);
  const setTokenBestiaryLevel = useGameStore((s) => s.setTokenBestiaryLevel);
  const syncLinkedTokensWithBestiary = useGameStore((s) => s.syncLinkedTokensWithBestiary);

  const dtpToolTab = useUIStore((s) => s.dtpToolTab);
  const setDtpToolTab = useUIStore((s) => s.setDtpToolTab);
  const dtpAttackerId = useUIStore((s) => s.dtpAttackerId);
  const dtpDefenderId = useUIStore((s) => s.dtpDefenderId);
  const setDtpAttackerId = useUIStore((s) => s.setDtpAttackerId);
  const setDtpDefenderId = useUIStore((s) => s.setDtpDefenderId);
  const dtpCalculatorPrefill = useUIStore((s) => s.dtpCalculatorPrefill);
  const consumeDtpCalculatorPrefill = useUIStore((s) => s.consumeDtpCalculatorPrefill);
  const dtpCalculatorModalOpen = useUIStore((s) => s.dtpCalculatorModalOpen);
  const dtpFocusNonce = useUIStore((s) => s.dtpFocusNonce);
  const canConsumePrefill = largeMode || !dtpCalculatorModalOpen;
  const selectedEntityIds = useUIStore((s) => s.selectedEntityIds);
  const selectEntity = useUIStore((s) => s.selectEntity);
  const setHoveredDtpEntityId = useUIStore((s) => s.setHoveredDtpEntityId);
  const dtpActionsExpanded = useUIStore((s) => s.dtpActionsExpanded);
  const setDtpActionsExpanded = useUIStore((s) => s.setDtpActionsExpanded);
  const addToast = useUIStore((s) => s.addToast);

  const tokens = useMemo(
    () => entities.filter((e) => e.type === 'token'),
    [entities]
  );

  const attacker = useMemo(
    () => tokens.find((t) => t.id === dtpAttackerId) || null,
    [tokens, dtpAttackerId]
  );
  const defender = useMemo(
    () => tokens.find((t) => t.id === dtpDefenderId) || null,
    [tokens, dtpDefenderId]
  );
  const selectedToken = useMemo(
    () => tokens.find((t) => selectedEntityIds.includes(t.id)) || null,
    [tokens, selectedEntityIds]
  );

  const attackerEffective = useMemo(() => getEffectiveDtpStats(attacker), [attacker]);
  const defenderEffective = useMemo(() => getEffectiveDtpStats(defender), [defender]);
  const selectedTokenEffective = useMemo(
    () => getEffectiveDtpStats(selectedToken),
    [selectedToken]
  );

  // ── Estado de Calculadora de Ataque ──────────────────────────────────────
  const [tableKey, setTableKey] = useState<DtpAttackTableKey>('wat1');
  const [armorKey, setArmorKey] = useState<DtpArmorKey>('cuero');
  const [bonusStat, setBonusStat] = useState<BonusStatKey>('BO');
  const [pcInputMode, setPcInputMode] = useState<PcInputMode>('dice_plus_bo');

  const [roll1, setRoll1] = useState('');
  const [roll2, setRoll2] = useState('');
  const [roll3, setRoll3] = useState('');
  const [directTotalStr, setDirectTotalStr] = useState('');
  const [directIsPifia, setDirectIsPifia] = useState(false);

  const [bonus1, setBonus1] = useState('0');
  const [bonus2, setBonus2] = useState('0');
  const [penalty1, setPenalty1] = useState('0');
  const [penalty2, setPenalty2] = useState('0');
  const [magicMods, setMagicMods] = useState<DtpMagicMods>({ ...DEFAULT_MAGIC_MODS });

  // Crítico / Pifia inline tras el resultado del ataque
  const [inlineCritTable, setInlineCritTable] = useState<DtpCritTableKey>('tajo');
  const [inlineCritRoll1, setInlineCritRoll1] = useState('');
  const [inlineCritRoll2, setInlineCritRoll2] = useState('');
  const [inlineFumbleRoll, setInlineFumbleRoll] = useState('');
  const [inlineFumbleMod, setInlineFumbleMod] = useState(0);
  const [inlineCrit1OverrideIdx, setInlineCrit1OverrideIdx] = useState<number | null>(null);
  const [inlineCrit2OverrideIdx, setInlineCrit2OverrideIdx] = useState<number | null>(null);
  const [inlineFumbleOverrideIdx, setInlineFumbleOverrideIdx] = useState<number | null>(null);
  const [manualPvInput, setManualPvInput] = useState<string | null>(null);
  const [showDefenderKillPopover, setShowDefenderKillPopover] = useState(false);
  const [quickEditEntityId, setQuickEditEntityId] = useState<string | null>(null);
  const [activeActionIndex, setActiveActionIndex] = useState<number | null>(null);

  const firstRollInputRef = useRef<HTMLInputElement | null>(null);
  const directTotalInputRef = useRef<HTMLInputElement | null>(null);

  const [assetNamesById, setAssetNamesById] = useState<Record<string, string>>({});
  const tokenAssetIdsKey = useMemo(
    () =>
      Array.from(new Set(tokens.map((t) => t.assetId).filter(Boolean)))
        .sort()
        .join('|'),
    [tokens]
  );

  useEffect(() => {
    let cancelled = false;
    getAllAssets()
      .then((assets) => {
        if (cancelled) return;
        const map: Record<string, string> = {};
        for (const a of assets) map[a.id] = a.name;
        setAssetNamesById(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [tokenAssetIdsKey]);

  useEffect(() => {
    return () => setHoveredDtpEntityId(null);
  }, [setHoveredDtpEntityId]);

  const combatantGroups = useMemo(
    () => buildDtpCombatantOptions(entities, assetNamesById),
    [entities, assetNamesById]
  );

  const getTokenLabel = (t: Entity): string =>
    formatDtpCombatantDisplayName(t.name, t.assetId ? assetNamesById[t.assetId] : undefined);

  const isPjAttacker = attacker?.side === 'jugador';
  const attackerDisplayName = attacker ? getTokenLabel(attacker) : '';
  const defenderDisplayName = defender ? getTokenLabel(defender) : '';
  const selectedTokenDisplayName = selectedToken ? getTokenLabel(selectedToken) : '';

  // Determina la tabla de ataque física/mágica segura para un atacante (nunca Sortilegios si tiene BO y BM <= 0)
  const resolveSafeAttackerTable = (dtp?: Entity['dtp']): DtpAttackTableKey => {
    if (!dtp) return 'wat1';
    const raw =
      dtp.defaultAttackType ||
      inferDefaultAttackType(dtp.actions, { BO: dtp.BO, BL: dtp.BL, BM: dtp.BM });
    if (raw === 'wsd' && (dtp.BM ?? 0) <= 0) {
      if ((dtp.BO ?? 0) <= 0 && (dtp.BL ?? 0) > 0) {
        return 'wsd';
      }
      return inferDefaultAttackType(dtp.actions, 0);
    }
    return raw;
  };

  const resolveTableForBonusStat = (
    stat: BonusStatKey,
    dtp?: Entity['dtp']
  ): DtpAttackTableKey => {
    if (stat === 'BM') return 'wsd';
    if (stat === 'BL') return 'wat4';
    const safe = resolveSafeAttackerTable(dtp);
    if (safe !== 'wsd' && safe !== 'wat4') return safe;
    return 'wat1';
  };

  // Autocompletar atacante (B1 + tabla habitual) cuando cambia el atacante o se rellena su ficha
  const attackerHasDtp = Boolean(attacker?.dtp);
  useEffect(() => {
    if (!attacker) return;
    const dtp = attacker.dtp;
    const prefill = canConsumePrefill ? consumeDtpCalculatorPrefill() : null;
    const safeAtk = prefill
      ? resolveTableForBonusStat(prefill.bonusStat, dtp)
      : resolveSafeAttackerTable(dtp);
    const nextStat: BonusStatKey = prefill
      ? prefill.bonusStat
      : safeAtk === 'wsd'
      ? (dtp?.BM ?? 0) > 0
        ? 'BM'
        : (dtp?.BL ?? 0) > 0
        ? 'BL'
        : 'BO'
      : safeAtk === 'wat4'
      ? 'BL'
      : 'BO';

    setBonusStat(nextStat);
    setTableKey(safeAtk);
    setActiveActionIndex(null);
    if (dtp && attackerEffective) {
      const val =
        nextStat === 'BM'
          ? attackerEffective.effective.BM
          : nextStat === 'BL'
          ? attackerEffective.effective.BL
          : attackerEffective.effective.BO;
      setBonus1(String(val));
    } else {
      setBonus1('0');
    }
    if (prefill) {
      const extra = Number.isFinite(prefill.extraBonus) ? Math.round(prefill.extraBonus) : 0;
      setBonus2(String(extra));
      const extraDef =
        typeof prefill.extraDefense === 'number' && Number.isFinite(prefill.extraDefense)
          ? Math.round(prefill.extraDefense)
          : 0;
      setPenalty2(String(extraDef));
    }
    if (attacker.side !== 'jugador') {
      setPcInputMode('dice_plus_bo');
    }
    // Limpiar tirada previa al cambiar de combatiente
    setRoll1('');
    setRoll2('');
    setRoll3('');
    setDirectTotalStr('');
    setDirectIsPifia(false);
    setInlineCritRoll1('');
    setInlineCritRoll2('');
    setInlineFumbleRoll('');
    setManualPvInput(null);
  }, [attacker?.id, attackerHasDtp]);

  // Consumir prefill de un solo uso cuando el atacante ya estaba seleccionado (mismo atacante, nuevo ataque guiado)
  useEffect(() => {
    if (!dtpCalculatorPrefill || !canConsumePrefill) return;
    const prefill = consumeDtpCalculatorPrefill();
    if (!prefill) return;
    const dtp = attacker?.dtp;
    const nextStat = prefill.bonusStat;
    const nextTable = resolveTableForBonusStat(nextStat, dtp);
    setBonusStat(nextStat);
    setTableKey(nextTable);
    setActiveActionIndex(null);
    if (dtp && attackerEffective) {
      const val =
        nextStat === 'BM'
          ? attackerEffective.effective.BM
          : nextStat === 'BL'
          ? attackerEffective.effective.BL
          : attackerEffective.effective.BO;
      setBonus1(String(val));
    }
    const extra = Number.isFinite(prefill.extraBonus) ? Math.round(prefill.extraBonus) : 0;
    setBonus2(String(extra));
    const extraDef =
      typeof prefill.extraDefense === 'number' && Number.isFinite(prefill.extraDefense)
        ? Math.round(prefill.extraDefense)
        : 0;
    setPenalty2(String(extraDef));
  }, [dtpCalculatorPrefill, dtpFocusNonce]);

  // Al cambiar el nivel, stats o estados del mismo atacante,
  // actualizar B1 al momento SIN borrar la tirada en curso para recalcular el resultado al instante.
  useEffect(() => {
    if (!attackerEffective) return;
    if (activeActionIndex !== null) return;
    const val =
      bonusStat === 'BM'
        ? attackerEffective.effective.BM
        : bonusStat === 'BL'
        ? attackerEffective.effective.BL
        : attackerEffective.effective.BO;
    setBonus1(String(val));
  }, [
    attacker?.id,
    attackerEffective?.effective.BO,
    attackerEffective?.effective.BL,
    attackerEffective?.effective.BM,
    attacker?.dtp?.levelRatio,
    bonusStat,
    activeActionIndex
  ]);

  // Autocompletar armadura del defensor al cambiar de defensor o al rellenarse su ficha
  const defenderHasDtp = Boolean(defender?.dtp);
  useEffect(() => {
    if (!defender) return;
    const dtp = defender.dtp;
    if (dtp && defenderEffective) {
      setArmorKey(dtp.armor || 'cuero');
      setPenalty1(
        String(
          tableKey === 'wsd' ? defenderEffective.effective.BDM : defenderEffective.effective.BD
        )
      );
    } else {
      setArmorKey('sa');
      setPenalty1('0');
    }
    setShowDefenderKillPopover(false);
  }, [defender?.id, defenderHasDtp]);

  // Al cambiar la tabla de ataque o estados del defensor: si es magia P1 = BDM efectivo, si no P1 = BD efectivo
  useEffect(() => {
    if (!defenderEffective) return;
    setPenalty1(
      String(tableKey === 'wsd' ? defenderEffective.effective.BDM : defenderEffective.effective.BD)
    );
  }, [tableKey, defender?.id, defenderEffective?.effective.BD, defenderEffective?.effective.BDM]);

  // Enfocar automáticamente la 1ª casilla de tirada física al seleccionar objetivo o atacante
  useEffect(() => {
    if (dtpToolTab !== 'attack' || dtpFocusNonce === 0) return;
    const timer = setTimeout(() => {
      if (isPjAttacker && pcInputMode === 'direct_total') {
        directTotalInputRef.current?.focus();
        directTotalInputRef.current?.select();
      } else {
        firstRollInputRef.current?.focus();
        firstRollInputRef.current?.select();
      }
    }, 30);
    return () => clearTimeout(timer);
  }, [dtpFocusNonce, dtpToolTab, isPjAttacker, pcInputMode]);

  const handleSelectTable = (nextTable: DtpAttackTableKey) => {
    setTableKey(nextTable);
    setActiveActionIndex(null);
    if (defenderEffective) {
      setPenalty1(
        String(
          nextTable === 'wsd' ? defenderEffective.effective.BDM : defenderEffective.effective.BD
        )
      );
    }
  };

  const handleSelectBonusStat = (stat: BonusStatKey) => {
    setBonusStat(stat);
    setActiveActionIndex(null);
    if (attackerEffective) {
      const val =
        stat === 'BM'
          ? attackerEffective.effective.BM
          : stat === 'BL'
          ? attackerEffective.effective.BL
          : attackerEffective.effective.BO;
      setBonus1(String(val));
    } else {
      setBonus1('0');
    }
    let nextTable = tableKey;
    if (stat === 'BM') {
      nextTable = 'wsd';
    } else if (stat === 'BL') {
      nextTable = 'wat4';
    } else if (tableKey === 'wsd' || tableKey === 'wat4') {
      const fallbackPhysical = resolveSafeAttackerTable(attacker?.dtp);
      nextTable = fallbackPhysical !== 'wsd' && fallbackPhysical !== 'wat4' ? fallbackPhysical : 'wat1';
    }
    if (nextTable !== tableKey) {
      setTableKey(nextTable);
      if (defenderEffective) {
        setPenalty1(
          String(
            nextTable === 'wsd' ? defenderEffective.effective.BDM : defenderEffective.effective.BD
          )
        );
      }
    }
  };

  const handleApplyMonsterAction = (parsed: ParsedMonsterActionAttack, actionIdx: number) => {
    setBonusStat(parsed.stat);
    const statusMod = attackerEffective ? attackerEffective.modifiers[parsed.stat] : 0;
    setBonus1(String(parsed.bonus + statusMod));
    setActiveActionIndex(actionIdx);
    if (parsed.tableKey !== null) {
      setTableKey(parsed.tableKey);
      if (defenderEffective) {
        setPenalty1(
          String(
            parsed.tableKey === 'wsd'
              ? defenderEffective.effective.BDM
              : defenderEffective.effective.BD
          )
        );
      }
    }
    setTimeout(() => {
      firstRollInputRef.current?.focus();
      firstRollInputRef.current?.select();
    }, 10);
  };

  const handleSwapCombatants = () => {
    const prevA = dtpAttackerId;
    const prevD = dtpDefenderId;
    setDtpAttackerId(prevD);
    setDtpDefenderId(prevA);
  };

  const handleClearRolls = () => {
    setRoll1('');
    setRoll2('');
    setRoll3('');
    setDirectTotalStr('');
    setDirectIsPifia(false);
    setBonus2('0');
    setPenalty2('0');
    setInlineCritRoll1('');
    setInlineCritRoll2('');
    setInlineFumbleRoll('');
    setManualPvInput(null);
    setTimeout(() => {
      if (isPjAttacker && pcInputMode === 'direct_total') {
        directTotalInputRef.current?.focus();
      } else {
        firstRollInputRef.current?.focus();
      }
    }, 10);
  };

  const v1 = parseOptInt(roll1);
  const v2 = parseOptInt(roll2);
  const v3 = parseOptInt(roll3);
  const canRoll2 = (v1 !== null && v1 >= OPEN_THRESHOLD) || v2 !== null;
  const canRoll3 = (v1 !== null && v1 >= OPEN_THRESHOLD && v2 !== null && v2 >= OPEN_THRESHOLD) || v3 !== null;

  const useDirectMode = isPjAttacker && pcInputMode === 'direct_total';
  const directVal = parseOptInt(directTotalStr);
  const hasInputRoll = useDirectMode
    ? directVal !== null || directIsPifia
    : v1 !== null || v2 !== null || v3 !== null;

  const attackResult = useMemo(() => {
    if (!hasInputRoll) return null;
    return resolveAttack({
      tableKey,
      armorKey,
      rolls: useDirectMode ? undefined : [v1, canRoll2 ? v2 : null, canRoll3 ? v3 : null],
      directTotal: useDirectMode ? (directVal ?? 0) : null,
      directIsPifia: useDirectMode ? directIsPifia : false,
      bonus1: parseOptInt(bonus1) ?? 0,
      bonus2: parseOptInt(bonus2) ?? 0,
      penalty1: parseOptInt(penalty1) ?? 0,
      penalty2: parseOptInt(penalty2) ?? 0,
      magicMods
    });
  }, [
    hasInputRoll,
    tableKey,
    armorKey,
    useDirectMode,
    v1,
    v2,
    v3,
    canRoll2,
    canRoll3,
    directVal,
    directIsPifia,
    bonus1,
    bonus2,
    penalty1,
    penalty2,
    magicMods
  ]);

  // Mantener la tabla de crítico inline alineada con el tipo de ataque actual
  useEffect(() => {
    if (attackResult?.critTables && attackResult.critTables.length > 0) {
      if (!attackResult.critTables.includes(inlineCritTable)) {
        setInlineCritTable(attackResult.critTables[0]);
      }
    }
  }, [attackResult?.critTables?.join(',')]);

  const inlineCrit1TableKey: DtpCritTableKey =
    attackResult?.isMagic && attackResult.critTables.length > 0
      ? attackResult.critTables[0]
      : inlineCritTable;

  const inlineCrit2TableKey: DtpCritTableKey | null =
    attackResult?.isMagic && attackResult.critTables.length >= 2
      ? attackResult.critTables[1]
      : null;

  const inlineCritRes1 = useMemo(() => {
    if (!attackResult?.crit) return null;
    const r = parseOptInt(inlineCritRoll1);
    if (r === null) return null;
    return resolveCritical(inlineCrit1TableKey, r, attackResult.crit);
  }, [attackResult, inlineCritRoll1, inlineCrit1TableKey]);

  const inlineCritRes2 = useMemo(() => {
    if (!attackResult?.crit || !inlineCrit2TableKey) {
      return null;
    }
    const r = parseOptInt(inlineCritRoll2);
    if (r === null) return null;
    return resolveCritical(inlineCrit2TableKey, r, attackResult.crit);
  }, [attackResult, inlineCritRoll2, inlineCrit2TableKey]);

  const inlineFumbleRes = useMemo(() => {
    if (!attackResult || attackResult.type !== 'pifia') return null;
    const r = parseOptInt(inlineFumbleRoll);
    if (r === null) return null;
    return resolveFumble(attackResult.pifiaTable, r, inlineFumbleMod);
  }, [attackResult, inlineFumbleRoll, inlineFumbleMod]);

  // Índices calculados y textos efectivos (respetando fila elegida por el máster)
  const inlineCrit1CalcIdx = useMemo(() => {
    if (!inlineCritRes1) return null;
    const idx = findRangeRowIndex(CRIT_TABLES[inlineCrit1TableKey].rows, inlineCritRes1.finalRoll);
    return idx >= 0 ? idx : null;
  }, [inlineCritRes1, inlineCrit1TableKey]);

  const inlineCrit2CalcIdx = useMemo(() => {
    if (!inlineCritRes2 || !inlineCrit2TableKey) return null;
    const idx = findRangeRowIndex(CRIT_TABLES[inlineCrit2TableKey].rows, inlineCritRes2.finalRoll);
    return idx >= 0 ? idx : null;
  }, [inlineCritRes2, inlineCrit2TableKey]);

  const inlineFumbleCalcIdx = useMemo(() => {
    if (!inlineFumbleRes || !attackResult || attackResult.type !== 'pifia') return null;
    const idx = findRangeRowIndex(PIFIA_TABLES[attackResult.pifiaTable].rows, inlineFumbleRes.finalRoll);
    return idx >= 0 ? idx : null;
  }, [inlineFumbleRes, attackResult]);

  useEffect(() => {
    setInlineCrit1OverrideIdx(null);
  }, [inlineCritRoll1, inlineCrit1TableKey, attackResult?.crit]);

  useEffect(() => {
    setInlineCrit2OverrideIdx(null);
  }, [inlineCritRoll2, inlineCrit2TableKey, attackResult?.crit]);

  useEffect(() => {
    setInlineFumbleOverrideIdx(null);
  }, [inlineFumbleRoll, inlineFumbleMod, attackResult?.pifiaTable]);

  const effectiveInlineCrit1Text = useMemo(() => {
    const rows = CRIT_TABLES[inlineCrit1TableKey].rows;
    const idx = inlineCrit1OverrideIdx ?? inlineCrit1CalcIdx;
    return idx !== null && rows[idx] ? rows[idx][2] : '';
  }, [inlineCrit1TableKey, inlineCrit1OverrideIdx, inlineCrit1CalcIdx]);

  const effectiveInlineCrit2Text = useMemo(() => {
    if (!inlineCrit2TableKey) return '';
    const rows = CRIT_TABLES[inlineCrit2TableKey].rows;
    const idx = inlineCrit2OverrideIdx ?? inlineCrit2CalcIdx;
    return idx !== null && rows[idx] ? rows[idx][2] : '';
  }, [inlineCrit2TableKey, inlineCrit2OverrideIdx, inlineCrit2CalcIdx]);

  const effectiveInlineFumbleText = useMemo(() => {
    if (!attackResult || attackResult.type !== 'pifia') return '';
    const rows = PIFIA_TABLES[attackResult.pifiaTable].rows;
    const idx = inlineFumbleOverrideIdx ?? inlineFumbleCalcIdx;
    return idx !== null && rows[idx] ? rows[idx][2] : '';
  }, [attackResult, inlineFumbleOverrideIdx, inlineFumbleCalcIdx]);

  const detectedCritStatuses = useMemo(() => {
    const combined = `${effectiveInlineCrit1Text} ${effectiveInlineCrit2Text}`.trim();
    return sortStatusNamesEs(extractStatusesFromEffectText(combined));
  }, [effectiveInlineCrit1Text, effectiveInlineCrit2Text]);

  const detectedFumbleStatuses = useMemo(
    () => sortStatusNamesEs(extractStatusesFromEffectText(effectiveInlineFumbleText)),
    [effectiveInlineFumbleText]
  );

  const calculatedDamagePv = attackResult ? Math.max(0, attackResult.pv) : 0;
  const damageToApply = useMemo(
    () => resolveDamageToApply(calculatedDamagePv, manualPvInput),
    [calculatedDamagePv, manualPvInput]
  );

  // Al cambiar la tirada o el ataque, restablecer la casilla "PV a aplicar" al valor calculado
  const damageRollResetKey = `${attacker?.id ?? ''}|${defender?.id ?? ''}|${tableKey}|${pcInputMode}|${roll1}|${roll2}|${roll3}|${directTotalStr}|${attackResult?.pv ?? ''}|${attackResult?.crit ?? ''}|${attackResult?.type ?? ''}`;
  useEffect(() => {
    setManualPvInput(null);
  }, [damageRollResetKey]);

  const handleApplyDamage = () => {
    if (!defender || !attackResult) return;
    const totalDmg = damageToApply.effectivePv;
    if (totalDmg <= 0) return;
    adjustTokenPv(defender.id, -totalDmg);
    addToast(`−${totalDmg} PV aplicados a ${defender.name} (Ctrl+Z para deshacer)`, 'info', 2500);
    setManualPvInput(null);
  };

  const handleQuickAddStatus = (statusType: string, targetEntity: Entity | null = defender) => {
    if (!targetEntity) return;
    addTokenStatus(targetEntity.id, {
      type: statusType,
      turnsRemaining: null,
      visibleToPlayers: true
    });
    addToast(`Estado "${statusType}" añadido a ${resolveTokenDisplayName(targetEntity.name)}`, 'success', 2000);
  };

  // ── Estado de Subpestaña Bestiario ───────────────────────────────────────
  const [bestiaryState, setBestiaryState] = useState<BestiaryLoadResult | null>(() =>
    getCachedBestiary()
  );
  const [bestiaryLoading, setBestiaryLoading] = useState(false);
  const [bestiaryQuery, setBestiaryQuery] = useState('');
  const [isBestiaryExpanded, setIsBestiaryExpanded] = useState<boolean>(() =>
    loadMasterSectionExpanded('bestiary')
  );
  const toggleBestiaryExpanded = (next: boolean) => {
    setIsBestiaryExpanded(saveMasterSectionExpanded('bestiary', next));
  };
  const [selectedMonsterId, setSelectedMonsterId] = useState<string>('trasgo');
  const [levelRatio, setLevelRatio] = useState<number>(0.4);
  const [skippedManualSync, setSkippedManualSync] = useState<
    Array<{ id: string; name: string; modifiedStats: string[] }>
  >([]);

  const fetchBestiaryData = async (forceRefresh = false) => {
    setBestiaryLoading(true);
    try {
      const res = await loadBestiary({ forceRefresh });
      setBestiaryState(res);
      if (res.monsters.length > 0) {
        const syncRes = syncLinkedTokensWithBestiary(res.monsters);
        setSkippedManualSync(syncRes.skippedManual);
        if (!res.monsters.some((m) => m.id === selectedMonsterId)) {
          setSelectedMonsterId(res.monsters[0].id);
        }
      }
    } finally {
      setBestiaryLoading(false);
    }
  };

  // Al abrir la calculadora (vista normal o ampliada), cargar bestiario y sincronizar tokens vinculados
  useEffect(() => {
    let cancelled = false;
    loadBestiary({ forceRefresh: false })
      .then((res) => {
        if (cancelled) return;
        setBestiaryState(res);
        if (res.monsters.length > 0) {
          const syncRes = syncLinkedTokensWithBestiary(res.monsters);
          setSkippedManualSync(syncRes.skippedManual);
          if (!res.monsters.some((m) => m.id === selectedMonsterId)) {
            setSelectedMonsterId(res.monsters[0].id);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [syncLinkedTokensWithBestiary]);

  const bestiaryById = useMemo(() => {
    const all = bestiaryState?.monsters || INITIAL_BESTIARY;
    return new Map(all.map((m) => [m.id, m]));
  }, [bestiaryState]);

  const attackerMonster = useMemo(
    () => (attacker?.dtp?.monsterId ? bestiaryById.get(attacker.dtp.monsterId) || null : null),
    [attacker?.dtp?.monsterId, bestiaryById]
  );

  const defenderMonster = useMemo(
    () => (defender?.dtp?.monsterId ? bestiaryById.get(defender.dtp.monsterId) || null : null),
    [defender?.dtp?.monsterId, bestiaryById]
  );

  const handleChangeCombatantLevel = (
    combatant: Entity,
    monster: DtpMonster,
    nextFactor: number
  ) => {
    setTokenBestiaryLevel(combatant.id, monster, nextFactor);
    setActiveActionIndex(null);
    setSkippedManualSync((prev) => prev.filter((item) => item.id !== combatant.id));
    addToast(
      `Nivel de ${getTokenLabel(combatant)}: ${getBestiaryLevelLabel(nextFactor)} (Ctrl+Z para deshacer)`,
      'info',
      2200
    );
  };

  const filteredMonsters = useMemo(() => {
    const all = bestiaryState?.monsters || [];
    return searchBestiary(all, bestiaryQuery);
  }, [bestiaryState, bestiaryQuery]);

  const activeMonster: DtpMonster | null = useMemo(
    () =>
      resolveActiveBestiaryMonster({
        allMonsters: bestiaryState?.monsters || [],
        filteredMonsters,
        selectedMonsterId,
        query: bestiaryQuery
      }),
    [bestiaryState, filteredMonsters, selectedMonsterId, bestiaryQuery]
  );

  // Sincronizar selectedMonsterId cuando el buscador filtra fuera la criatura actual
  useEffect(() => {
    if (!bestiaryQuery.trim() || filteredMonsters.length === 0) return;
    if (!filteredMonsters.some((m) => m.id === selectedMonsterId)) {
      setSelectedMonsterId(filteredMonsters[0].id);
    }
  }, [bestiaryQuery, filteredMonsters, selectedMonsterId]);

  const activeMonsterStats = useMemo(
    () => (activeMonster ? interpolateMonsterStats(activeMonster, levelRatio) : null),
    [activeMonster, levelRatio]
  );

  const handleSpawnMonsterOnMap = (monster: DtpMonster) => {
    const { dtp, movementSquares } = createTokenDtpFromMonster(monster, levelRatio);
    const sameNameCount = entities.filter(
      (e) => e.type === 'token' && e.dtp?.monsterId === monster.id
    ).length;
    const basePos = snapEntityCenterToGrid(
      { x: masterCamera.x, y: masterCamera.y },
      { type: 'token', scaleX: 1, scaleY: 1 },
      gridSize,
      { sizeInCells: 1 }
    );
    const baseX = basePos.x;
    const baseY = basePos.y;
    // Pequeño desplazamiento por copia para no apilarlos en la misma casilla
    const offsetX = (sameNameCount % 4) * gridSize;
    const offsetY = Math.floor(sameNameCount / 4) * gridSize;

    const newEnemy: Entity = {
      id: `enemy_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      type: 'token',
      name: sameNameCount > 0 ? `${monster.name} ${sameNameCount + 1}` : monster.name,
      x: baseX + offsetX,
      y: baseY + offsetY,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      locked: false,
      side: 'enemigo',
      showRing: true,
      snapToGrid: true,
      statuses: [],
      movementBudget: movementSquares !== null ? movementSquares : 7,
      dtp
    };

    addEntity(newEnemy);
    selectEntity(newEnemy.id);
    addToast(`${newEnemy.name} añadido al mapa con ficha DTP`, 'success', 2200);

    // Descargar y asignar la imagen de la criatura en segundo plano sin bloquear la UI
    if (monster.img && monster.img.trim()) {
      const spawnedId = newEnemy.id;
      void ensureBestiaryMonsterImageAsset(monster).then(async (imgRes) => {
        if (imgRes?.assetId) {
          const storeState = useGameStore.getState();
          const current = storeState.game.entities.find((e) => e.id === spawnedId);
          if (current && !current.assetId) {
            let width = imgRes.width;
            let height = imgRes.height;
            if (!width || !height) {
              try {
                const stored = await getAsset(imgRes.assetId);
                width = stored?.width;
                height = stored?.height;
              } catch {
                // ignore
              }
            }
            if (width && height) {
              tokenFootprintRegistry.setAssetDimensions(imgRes.assetId, width, height);
            }
            const patch = buildBestiaryTokenImagePatch({
              currentEntity: current,
              assetId: imgRes.assetId,
              width,
              height,
              gridSize: storeState.game.grid.size || gridSize || 70
            });
            storeState.updateEntity(spawnedId, patch, true);
          }
        } else {
          addToast(`No se pudo cargar la imagen de ${monster.name}`, 'warning', 3000);
        }
      });
    }
  };

  // ── Estado de Subpestaña Críticos directa ────────────────────────────────
  const [directCritTable, setDirectCritTable] = useState<DtpCritTableKey>('tajo');
  const [directCritLevel, setDirectCritLevel] = useState<DtpCritLevel>('C');
  const [directCritRoll, setDirectCritRoll] = useState('');
  const [directCritOverrideIdx, setDirectCritOverrideIdx] = useState<number | null>(null);

  const directCritResult = useMemo(() => {
    const r = parseOptInt(directCritRoll);
    if (r === null) return null;
    return resolveCritical(directCritTable, r, directCritLevel);
  }, [directCritTable, directCritRoll, directCritLevel]);

  const directCritCalcIdx = useMemo(() => {
    if (!directCritResult) return null;
    const idx = findRangeRowIndex(CRIT_TABLES[directCritTable].rows, directCritResult.finalRoll);
    return idx >= 0 ? idx : null;
  }, [directCritResult, directCritTable]);

  useEffect(() => {
    setDirectCritOverrideIdx(null);
  }, [directCritTable, directCritRoll, directCritLevel]);

  const directCritEffectiveText = useMemo(() => {
    const rows = CRIT_TABLES[directCritTable].rows;
    const idx = directCritOverrideIdx ?? directCritCalcIdx;
    return idx !== null && rows[idx] ? rows[idx][2] : '';
  }, [directCritTable, directCritOverrideIdx, directCritCalcIdx]);

  const directCritStatuses = useMemo(
    () => sortStatusNamesEs(extractStatusesFromEffectText(directCritEffectiveText)),
    [directCritEffectiveText]
  );

  // ── Estado de Subpestaña Maniobras (WM-1) ────────────────────────────────
  const [maneuverDiff, setManeuverDiff] = useState<DtpManeuverDifficultyId>('media');
  const [maneuverMm, setManeuverMm] = useState('0');
  const [maneuverExtra, setManeuverExtra] = useState('0');
  const [maneuverRoll, setManeuverRoll] = useState('');
  const [maneuverOverrideIdx, setManeuverOverrideIdx] = useState<number | null>(null);

  useEffect(() => {
    if (selectedTokenEffective) {
      setManeuverMm(String(selectedTokenEffective.effective.MM));
    }
  }, [selectedToken?.id, selectedTokenEffective?.effective.MM]);

  const maneuverCalcIdx = useMemo(() => {
    const idx = MANEUVER_TABLE.findIndex((r) => r.id === maneuverDiff);
    return idx >= 0 ? idx : null;
  }, [maneuverDiff]);

  useEffect(() => {
    setManeuverOverrideIdx(null);
  }, [maneuverDiff, maneuverRoll, maneuverMm, maneuverExtra]);

  // ── Estado de Subpestaña Pifias / Social ─────────────────────────────────
  const [fumbleMode, setFumbleMode] = useState<'pifia' | 'social'>('pifia');
  const [fumbleTableKey, setFumbleTableKey] = useState<DtpPifiaTableKey>('empunada');
  const [fumbleMod, setFumbleMod] = useState(0);
  const [fumbleRollStr, setFumbleRollStr] = useState('');
  const [directFumbleOverrideIdx, setDirectFumbleOverrideIdx] = useState<number | null>(null);
  const [socialTableKey, setSocialTableKey] = useState<DtpSocialFailTableKey>('elocuencia');
  const [socialViewSubTab, setSocialViewSubTab] = useState<'wbe' | 'wbi' | 'wbe2' | 'wbi2'>('wbe');
  const [socialViewRollStr, setSocialViewRollStr] = useState('');
  const [socialViewRivalMod, setSocialViewRivalMod] = useState<SocialRivalModifier>(0);
  const [socialRollStr, setSocialRollStr] = useState('');
  const [directSocialOverrideIdx, setDirectSocialOverrideIdx] = useState<number | null>(null);

  const directFumbleResult = useMemo(() => {
    const r = parseOptInt(fumbleRollStr);
    if (r === null) return null;
    return resolveFumble(fumbleTableKey, r, fumbleMod);
  }, [fumbleTableKey, fumbleRollStr, fumbleMod]);

  const directFumbleCalcIdx = useMemo(() => {
    if (!directFumbleResult) return null;
    const idx = findRangeRowIndex(PIFIA_TABLES[fumbleTableKey].rows, directFumbleResult.finalRoll);
    return idx >= 0 ? idx : null;
  }, [directFumbleResult, fumbleTableKey]);

  useEffect(() => {
    setDirectFumbleOverrideIdx(null);
  }, [fumbleTableKey, fumbleRollStr, fumbleMod]);

  const directFumbleEffectiveText = useMemo(() => {
    const rows = PIFIA_TABLES[fumbleTableKey].rows;
    const idx = directFumbleOverrideIdx ?? directFumbleCalcIdx;
    return idx !== null && rows[idx] ? rows[idx][2] : '';
  }, [fumbleTableKey, directFumbleOverrideIdx, directFumbleCalcIdx]);

  const directFumbleStatuses = useMemo(
    () => sortStatusNamesEs(extractStatusesFromEffectText(directFumbleEffectiveText)),
    [directFumbleEffectiveText]
  );

  const directSocialResult = useMemo(() => {
    const r = parseOptInt(socialRollStr);
    if (r === null) return null;
    return resolveSocialFail(socialTableKey, r);
  }, [socialTableKey, socialRollStr]);

  const directSocialCalcIdx = useMemo(() => {
    if (!directSocialResult) return null;
    const idx = findRangeRowIndex(SOCIAL_FAIL_TABLES[socialTableKey].rows, directSocialResult.rawRoll);
    return idx >= 0 ? idx : null;
  }, [directSocialResult, socialTableKey]);

  useEffect(() => {
    setDirectSocialOverrideIdx(null);
  }, [socialTableKey, socialRollStr]);

  const TABS: Array<{ id: DtpToolTab; label: string }> = [
    { id: 'attack', label: '⚔️ Ataque' },
    { id: 'bestiary', label: '🐉 Bestiario' },
    { id: 'crits', label: '📜 Críticos' },
    { id: 'maneuvers', label: '🏃 MM' },
    { id: 'fumbles', label: '💥 Pifias' },
    { id: 'social', label: '🗣️ Social' }
  ];

  const defenderPv = defender?.dtp?.pvCurrent ?? null;

  return (
    <div className={largeMode ? 'space-y-4 text-sm' : 'space-y-3 text-xs'}>
      {/* Cabecera de subpestañas */}
      <div className="grid grid-cols-6 gap-1.5 bg-slate-950/80 p-1.5 rounded-lg border border-slate-800">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setDtpToolTab(t.id)}
            className={`px-1.5 ${largeMode ? 'py-2.5 text-sm' : 'py-2 text-xs'} rounded-md font-semibold transition-colors truncate cursor-pointer ${
              dtpToolTab === t.id
                ? 'bg-sky-600 text-white shadow'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/80'
            }`}
            title={t.label}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ════════════════════════════════════════════════════════════════════
          SUBPESTAÑA 1: CALCULADORA DE ATAQUE D100 (DADOS FÍSICOS)
         ════════════════════════════════════════════════════════════════════ */}
      {dtpToolTab === 'attack' && (() => {
        const activeAttackStep: 1 | 2 | 3 = !attacker ? 1 : !defender ? 2 : 3;
        const steps: Array<{ num: 1 | 2 | 3; label: string; done: boolean }> = [
          { num: 1, label: '1. Elige quién ataca', done: Boolean(attacker) },
          { num: 2, label: '2. Elige el objetivo', done: Boolean(defender) },
          { num: 3, label: '3. Teclea el dado', done: Boolean(hasInputRoll) }
        ];

        const renderCombatantOptions = () => (
          <>
            <option
              value=""
              onMouseEnter={() => setHoveredDtpEntityId(null)}
              onFocus={() => setHoveredDtpEntityId(null)}
            >
              — Manual —
            </option>
            {combatantGroups.pjs.length > 0 && (
              <optgroup label="Personajes (PJ)">
                {combatantGroups.pjs.map((opt) => (
                  <option
                    key={opt.id}
                    value={opt.id}
                    onMouseEnter={() => setHoveredDtpEntityId(opt.id)}
                    onFocus={() => setHoveredDtpEntityId(opt.id)}
                  >
                    🛡️ {opt.label}
                  </option>
                ))}
              </optgroup>
            )}
            {combatantGroups.enemies.length > 0 && (
              <optgroup label="Enemigos">
                {combatantGroups.enemies.map((opt) => (
                  <option
                    key={opt.id}
                    value={opt.id}
                    onMouseEnter={() => setHoveredDtpEntityId(opt.id)}
                    onFocus={() => setHoveredDtpEntityId(opt.id)}
                  >
                    👹 {opt.label}
                  </option>
                ))}
              </optgroup>
            )}
            {combatantGroups.others.length > 0 && (
              <optgroup label="Otros (sin bando)">
                {combatantGroups.others.map((opt) => (
                  <option
                    key={opt.id}
                    value={opt.id}
                    onMouseEnter={() => setHoveredDtpEntityId(opt.id)}
                    onFocus={() => setHoveredDtpEntityId(opt.id)}
                  >
                    • {opt.label}
                  </option>
                ))}
              </optgroup>
            )}
          </>
        );

        return (
        <div className="space-y-2.5">
          {/* Guía de 3 pasos en la parte superior */}
          <div
            aria-label="Guía de pasos del ataque"
            className="bg-slate-950/90 border border-slate-800 rounded-lg p-1.5 flex flex-wrap items-center gap-1 text-[10px]"
          >
            {steps.map((step, idx) => {
              const isCurrent = activeAttackStep === step.num && !step.done;
              const isCompleted = step.done;
              return (
                <React.Fragment key={step.num}>
                  {idx > 0 && <span className="text-slate-600 font-bold">·</span>}
                  <span
                    data-step={step.num}
                    data-active={isCurrent ? 'true' : 'false'}
                    className={`px-1.5 py-0.5 rounded font-semibold transition-colors ${
                      isCurrent
                        ? 'bg-amber-500/25 text-amber-200 border border-amber-400/70 shadow-xs'
                        : isCompleted
                        ? 'bg-emerald-950/70 text-emerald-300 border border-emerald-700/50'
                        : 'text-slate-400'
                    }`}
                  >
                    {step.label}
                  </span>
                </React.Fragment>
              );
            })}
          </div>

          {/* Aviso discreto si algún token vinculado tenía cambios manuales al sincronizar */}
          {skippedManualSync.length > 0 && (
            <div
              role="status"
              className="px-2.5 py-1.5 rounded-lg bg-amber-950/50 border border-amber-700/40 text-[10px] text-amber-200 flex items-center justify-between gap-2"
            >
              <span className="truncate">
                Cambios manuales conservados (no sobrescritos):{' '}
                <strong>{skippedManualSync.map((s) => s.name).join(', ')}</strong>
              </span>
              <button
                type="button"
                onClick={() => setSkippedManualSync([])}
                className="text-amber-300 hover:text-white underline shrink-0 cursor-pointer"
              >
                Ocultar
              </button>
            </div>
          )}

          {/* Selector Atacante / Defensor */}
          <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2 space-y-1.5">
            <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-1.5">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <label className="block text-[10px] font-semibold text-emerald-400">
                    Atacante
                  </label>
                  {attacker?.dtp?.monsterId && attackerMonster && (
                    <select
                      aria-label={`Nivel de atacante ${attackerDisplayName}`}
                      value={String(
                        BESTIARY_LEVEL_PRESETS[getBestiaryLevelPresetIndex(attacker.dtp.levelRatio)]
                          .factor
                      )}
                      onChange={(e) => {
                        const nextFactor = parseFloat(e.target.value);
                        if (Number.isFinite(nextFactor)) {
                          handleChangeCombatantLevel(attacker, attackerMonster, nextFactor);
                        }
                      }}
                      title="Cambiar nivel del atacante (Ctrl+Z para deshacer)"
                      className="max-w-[130px] bg-slate-900 border border-amber-500/60 rounded px-1 py-0.5 text-[10px] font-semibold text-amber-200 focus:outline-none focus:border-amber-400 cursor-pointer"
                    >
                      {BESTIARY_LEVEL_PRESETS.map((p) => (
                        <option key={p.factor} value={String(p.factor)}>
                          {p.shortLabel}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <select
                  aria-label="Atacante"
                  value={dtpAttackerId || ''}
                  onChange={(e) => {
                    const nextId = e.target.value || null;
                    setDtpAttackerId(nextId);
                    setHoveredDtpEntityId(nextId);
                  }}
                  onMouseEnter={() => {
                    if (dtpAttackerId) setHoveredDtpEntityId(dtpAttackerId);
                  }}
                  onMouseLeave={() => setHoveredDtpEntityId(null)}
                  onBlur={() => setHoveredDtpEntityId(null)}
                  className={`w-full bg-slate-900 border rounded px-1.5 py-1 text-[11px] text-white focus:outline-none focus:border-emerald-400 ${
                    activeAttackStep === 1 ? 'border-amber-400 ring-1 ring-amber-400/50' : 'border-emerald-700/50'
                  }`}
                >
                  {renderCombatantOptions()}
                </select>
              </div>

              <button
                type="button"
                onClick={handleSwapCombatants}
                className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition-colors cursor-pointer"
                title="Intercambiar atacante y defensor"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
              </button>

              <div className="min-w-0 space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <label className="block text-[10px] font-semibold text-rose-400">
                    Objetivo
                  </label>
                  {defender?.dtp?.monsterId && defenderMonster && (
                    <select
                      aria-label={`Nivel de objetivo ${defenderDisplayName}`}
                      value={String(
                        BESTIARY_LEVEL_PRESETS[getBestiaryLevelPresetIndex(defender.dtp.levelRatio)]
                          .factor
                      )}
                      onChange={(e) => {
                        const nextFactor = parseFloat(e.target.value);
                        if (Number.isFinite(nextFactor)) {
                          handleChangeCombatantLevel(defender, defenderMonster, nextFactor);
                        }
                      }}
                      title="Cambiar nivel del objetivo (Ctrl+Z para deshacer)"
                      className="max-w-[130px] bg-slate-900 border border-amber-500/60 rounded px-1 py-0.5 text-[10px] font-semibold text-amber-200 focus:outline-none focus:border-amber-400 cursor-pointer"
                    >
                      {BESTIARY_LEVEL_PRESETS.map((p) => (
                        <option key={p.factor} value={String(p.factor)}>
                          {p.shortLabel}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <select
                  aria-label="Objetivo"
                  value={dtpDefenderId || ''}
                  onChange={(e) => {
                    const nextId = e.target.value || null;
                    setDtpDefenderId(nextId);
                    setHoveredDtpEntityId(nextId);
                  }}
                  onMouseEnter={() => {
                    if (dtpDefenderId) setHoveredDtpEntityId(dtpDefenderId);
                  }}
                  onMouseLeave={() => setHoveredDtpEntityId(null)}
                  onBlur={() => setHoveredDtpEntityId(null)}
                  className={`w-full bg-slate-900 border rounded px-1.5 py-1 text-[11px] text-white focus:outline-none focus:border-rose-400 ${
                    activeAttackStep === 2 ? 'border-amber-400 ring-1 ring-amber-400/50' : 'border-rose-700/50'
                  }`}
                >
                  {renderCombatantOptions()}
                </select>
              </div>
            </div>

            {/* Avisos si el atacante o el objetivo no tienen ficha */}
            {attacker && !attacker.dtp && (
              <div className="bg-amber-950/50 border border-amber-500/60 rounded-lg p-2 space-y-1.5 text-[11px] text-amber-100">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-1.5 min-w-0">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    <span>
                      <strong>{attackerDisplayName}</strong> no tiene ficha: su BO cuenta como 0
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setQuickEditEntityId((curr) => (curr === attacker.id ? null : attacker.id))
                    }
                    className="px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-bold shrink-0 cursor-pointer"
                  >
                    Rellenar ficha
                  </button>
                </div>
                <div className="flex items-center gap-2 text-[10px]">
                  <label className="text-amber-200 font-semibold shrink-0">BO rápido:</label>
                  <input
                    type="number"
                    aria-label={`BO rápido de ${attackerDisplayName}`}
                    value={bonus1}
                    onChange={(e) => setBonus1(e.target.value)}
                    className="w-16 bg-slate-900 border border-amber-500/50 rounded px-1.5 py-0.5 text-white font-mono text-center focus:outline-none focus:border-amber-400"
                  />
                </div>
                {quickEditEntityId === attacker.id && (
                  <DtpTokenSheetEditor
                    entity={attacker}
                    onClose={() => setQuickEditEntityId(null)}
                  />
                )}
              </div>
            )}

            {defender && !defender.dtp && (
              <div className="bg-amber-950/50 border border-amber-500/60 rounded-lg p-2 space-y-1.5 text-[11px] text-amber-100">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-1.5 min-w-0">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    <span>
                      <strong>{defenderDisplayName}</strong> no tiene ficha: su BD y armadura cuentan como 0
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setQuickEditEntityId((curr) => (curr === defender.id ? null : defender.id))
                    }
                    className="px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-bold shrink-0 cursor-pointer"
                  >
                    Rellenar ficha
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[10px]">
                  <div className="flex items-center gap-1">
                    <label className="text-amber-200 font-semibold">BD:</label>
                    <input
                      type="number"
                      aria-label={`BD rápido de ${defenderDisplayName}`}
                      value={penalty1}
                      onChange={(e) => setPenalty1(e.target.value)}
                      className="w-14 bg-slate-900 border border-amber-500/50 rounded px-1 py-0.5 text-white font-mono text-center focus:outline-none focus:border-amber-400"
                    />
                  </div>
                  <div className="flex items-center gap-1 flex-1 min-w-[130px]">
                    <label className="text-amber-200 font-semibold">Armadura:</label>
                    <select
                      aria-label={`Armadura rápida de ${defenderDisplayName}`}
                      value={armorKey}
                      onChange={(e) => setArmorKey(e.target.value as DtpArmorKey)}
                      className="flex-1 bg-slate-900 border border-amber-500/50 rounded px-1.5 py-0.5 text-white text-[10px] focus:outline-none focus:border-amber-400"
                    >
                      {ARMOR_KEYS.map((k) => (
                        <option key={k} value={k}>
                          {ARMOR_NAMES[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                {quickEditEntityId === defender.id && (
                  <DtpTokenSheetEditor
                    entity={defender}
                    onClose={() => setQuickEditEntityId(null)}
                  />
                )}
              </div>
            )}
          </div>

          {/* Tipo de ataque y armadura del defensor */}
          <div className="grid grid-cols-2 gap-1.5">
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">Tabla de ataque</label>
              <select
                aria-label="Tabla de ataque"
                value={tableKey}
                onChange={(e) => handleSelectTable(e.target.value as DtpAttackTableKey)}
                className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-[11px] text-white focus:outline-none focus:border-sky-500"
              >
                {ATTACK_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {TABLE_META[k].critEmoji} {TABLE_META[k].shortName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">Armadura objetivo</label>
              <select
                aria-label="Armadura objetivo"
                value={armorKey}
                onChange={(e) => setArmorKey(e.target.value as DtpArmorKey)}
                className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-[11px] text-white focus:outline-none focus:border-sky-500"
              >
                {ARMOR_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {ARMOR_NAMES[k]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Modo PJ: Dado + BO guardada vs Total ya sumado */}
          {isPjAttacker && (
            <div className="grid grid-cols-2 gap-1 bg-slate-950/70 p-1 rounded border border-slate-800">
              <button
                type="button"
                onClick={() => setPcInputMode('dice_plus_bo')}
                className={`py-1 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
                  pcInputMode === 'dice_plus_bo'
                    ? 'bg-emerald-600/80 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Dado + BO guardada
              </button>
              <button
                type="button"
                onClick={() => setPcInputMode('direct_total')}
                className={`py-1 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
                  pcInputMode === 'direct_total'
                    ? 'bg-sky-600/80 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Total ya sumado
              </button>
            </div>
          )}

          {/* Entrada de DADOS FÍSICOS (sin botón de tirar) */}
          <div
            className={`bg-slate-950/80 border rounded-lg p-2 space-y-1.5 transition-colors ${
              activeAttackStep === 3 && !hasInputRoll
                ? 'border-amber-400 ring-1 ring-amber-400/50'
                : 'border-amber-500/40'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-amber-300 uppercase tracking-wide">
                {useDirectMode ? 'Total cantado por el PJ (dado + BO)' : 'Dado físico d100 (95+ abre casilla)'}
              </span>
              <button
                type="button"
                onClick={handleClearRolls}
                className="text-[10px] text-slate-400 hover:text-white flex items-center gap-0.5 cursor-pointer"
                title="Limpiar tirada"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Limpiar</span>
              </button>
            </div>

            {useDirectMode ? (
              <div className="space-y-1.5">
                <input
                  ref={directTotalInputRef}
                  type="number"
                  aria-label="Total ya sumado"
                  placeholder="Ej: 112"
                  value={directTotalStr}
                  onChange={(e) => setDirectTotalStr(e.target.value)}
                  className="w-full bg-slate-900 border border-sky-500/60 rounded px-2.5 py-1.5 text-base font-bold font-mono text-center text-white focus:outline-none focus:border-sky-400"
                />
                <label className="flex items-center gap-2 text-[11px] text-rose-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={directIsPifia}
                    onChange={(e) => setDirectIsPifia(e.target.checked)}
                    className="w-3.5 h-3.5 accent-rose-500 cursor-pointer"
                  />
                  <span>Pifia (dado ≤19)</span>
                </label>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                <div>
                  <input
                    ref={firstRollInputRef}
                    type="number"
                    min={1}
                    max={100}
                    aria-label="1ª tirada"
                    placeholder="1ª"
                    value={roll1}
                    onChange={(e) => setRoll1(e.target.value)}
                    className="w-full bg-slate-900 border border-amber-500/60 rounded px-1.5 py-1.5 text-sm font-bold font-mono text-center text-white focus:outline-none focus:border-amber-400"
                  />
                  <span className="block text-[9px] text-center text-slate-400 mt-0.5">1ª Tirada</span>
                </div>
                <div>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    aria-label="2ª tirada"
                    placeholder="2ª"
                    disabled={!canRoll2}
                    value={roll2}
                    onChange={(e) => setRoll2(e.target.value)}
                    className={`w-full rounded px-1.5 py-1.5 text-sm font-bold font-mono text-center focus:outline-none ${
                      canRoll2
                        ? 'bg-slate-900 border border-orange-500/70 text-orange-200 focus:border-orange-400'
                        : 'bg-slate-900/40 border border-slate-800 text-slate-600 cursor-not-allowed'
                    }`}
                  />
                  <span className="block text-[9px] text-center text-slate-500 mt-0.5">2ª (95+)</span>
                </div>
                <div>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    aria-label="3ª tirada"
                    placeholder="3ª"
                    disabled={!canRoll3}
                    value={roll3}
                    onChange={(e) => setRoll3(e.target.value)}
                    className={`w-full rounded px-1.5 py-1.5 text-sm font-bold font-mono text-center focus:outline-none ${
                      canRoll3
                        ? 'bg-slate-900 border border-orange-500/70 text-orange-200 focus:border-orange-400'
                        : 'bg-slate-900/40 border border-slate-800 text-slate-600 cursor-not-allowed'
                    }`}
                  />
                  <span className="block text-[9px] text-center text-slate-500 mt-0.5">3ª (95+)</span>
                </div>
              </div>
            )}
          </div>

          {/* Bonificadores (verde) y Penalizadores (rojo) */}
          <div className="grid grid-cols-2 gap-1.5">
            <div className="bg-emerald-950/30 border border-emerald-700/50 rounded-lg p-2 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold text-emerald-400">+ Bonus</span>
                {!useDirectMode && (
                  <div className="flex gap-0.5">
                    {(['BO', 'BL', 'BM'] as BonusStatKey[]).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => handleSelectBonusStat(st)}
                        className={`px-1 py-0.5 rounded text-[9px] font-bold cursor-pointer ${
                          bonusStat === st
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-900 text-slate-400 hover:text-white'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1">
                <div>
                  <label className="block text-[9px] text-emerald-300/80 mb-0.5 truncate">
                    {useDirectMode ? 'BO incl.' : `B1 (${bonusStat})`}
                    {!useDirectMode &&
                      attackerEffective &&
                      attackerEffective.modifiers[bonusStat] !== 0 && (
                        <span
                          className={`ml-1 font-mono font-bold ${
                            attackerEffective.modifiers[bonusStat] < 0
                              ? 'text-amber-300'
                              : 'text-emerald-300'
                          }`}
                          title={`Base ${attackerEffective.base[bonusStat]} ${formatSignedModifier(attackerEffective.modifiers[bonusStat])} por estados`}
                        >
                          {attackerEffective.effective[bonusStat]} (
                          {formatSignedModifier(attackerEffective.modifiers[bonusStat])})
                        </span>
                      )}
                  </label>
                  <input
                    type="number"
                    aria-label="B1"
                    disabled={useDirectMode}
                    value={useDirectMode ? '0' : bonus1}
                    onChange={(e) => setBonus1(e.target.value)}
                    className={`w-full rounded px-1 py-1 text-xs font-mono text-center focus:outline-none ${
                      useDirectMode
                        ? 'bg-slate-900/40 border border-slate-800 text-slate-500 cursor-not-allowed'
                        : 'bg-slate-900 border border-emerald-700/60 text-emerald-200 focus:border-emerald-400'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-[9px] text-emerald-300/80 mb-0.5">B2 punt.</label>
                  <input
                    type="number"
                    aria-label="B2"
                    value={bonus2}
                    onChange={(e) => setBonus2(e.target.value)}
                    className="w-full bg-slate-900 border border-emerald-700/60 rounded px-1 py-1 text-xs font-mono text-center text-emerald-200 focus:outline-none focus:border-emerald-400"
                  />
                </div>
              </div>
            </div>

            <div className="bg-rose-950/30 border border-rose-700/50 rounded-lg p-2 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold text-rose-400">− Defensa</span>
                <span className="text-[9px] text-rose-300/80 font-mono">
                  {tableKey === 'wsd' ? 'BDM' : 'BD'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1">
                <div>
                  <label className="block text-[9px] text-rose-300/80 mb-0.5 truncate">
                    P1 ({tableKey === 'wsd' ? 'BDM' : 'BD'})
                    {defenderEffective &&
                      defenderEffective.modifiers[tableKey === 'wsd' ? 'BDM' : 'BD'] !== 0 && (() => {
                        const defKey = tableKey === 'wsd' ? 'BDM' : 'BD';
                        const delta = defenderEffective.modifiers[defKey];
                        return (
                          <span
                            className={`ml-1 font-mono font-bold ${
                              delta < 0 ? 'text-amber-300' : 'text-emerald-300'
                            }`}
                            title={`Base ${defenderEffective.base[defKey]} ${formatSignedModifier(delta)} por estados`}
                          >
                            {defenderEffective.effective[defKey]} ({formatSignedModifier(delta)})
                          </span>
                        );
                      })()}
                  </label>
                  <input
                    type="number"
                    aria-label="P1"
                    value={penalty1}
                    onChange={(e) => setPenalty1(e.target.value)}
                    className="w-full bg-slate-900 border border-rose-700/60 rounded px-1 py-1 text-xs font-mono text-center text-rose-200 focus:outline-none focus:border-rose-400"
                  />
                </div>
                <div>
                  <label className="block text-[9px] text-rose-300/80 mb-0.5">P2 punt.</label>
                  <input
                    type="number"
                    aria-label="P2"
                    value={penalty2}
                    onChange={(e) => setPenalty2(e.target.value)}
                    className="w-full bg-slate-900 border border-rose-700/60 rounded px-1 py-1 text-xs font-mono text-center text-rose-200 focus:outline-none focus:border-rose-400"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Panel WSD-1 / WSD-2 cuando el ataque es Sortilegio */}
          {tableKey === 'wsd' && (
            <div className="bg-purple-950/30 border border-purple-600/40 rounded-lg p-2 space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-bold text-purple-300">
                <span>✨ Sortilegios (WSD-1 / WSD-2)</span>
                <span className="font-mono">
                  Mod: {getMagicModTotal(magicMods) >= 0 ? '+' : ''}
                  {getMagicModTotal(magicMods)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="block text-[9px] text-purple-200/80 mb-0.5">Tensión</label>
                  <select
                    value={magicMods.tension}
                    onChange={(e) => setMagicMods((m) => ({ ...m, tension: Number(e.target.value) }))}
                    className="w-full bg-slate-900 border border-purple-700/50 rounded px-1 py-1 text-[10px] text-white"
                  >
                    {WSD1_OPTIONS.tension.map((o) => (
                      <option key={o.label} value={o.val}>
                        {o.label} ({o.val >= 0 ? `+${o.val}` : o.val})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[9px] text-purple-200/80 mb-0.5">Distancia</label>
                  <select
                    value={magicMods.distancia}
                    onChange={(e) => setMagicMods((m) => ({ ...m, distancia: Number(e.target.value) }))}
                    className="w-full bg-slate-900 border border-purple-700/50 rounded px-1 py-1 text-[10px] text-white"
                  >
                    {WSD1_OPTIONS.distancia.map((o) => (
                      <option key={o.label} value={o.val}>
                        {o.label} ({o.val >= 0 ? `+${o.val}` : o.val})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[9px] text-purple-200/80 mb-0.5">Tamaño</label>
                  <select
                    value={magicMods.tamano}
                    onChange={(e) => setMagicMods((m) => ({ ...m, tamano: Number(e.target.value) }))}
                    className="w-full bg-slate-900 border border-purple-700/50 rounded px-1 py-1 text-[10px] text-white"
                  >
                    {WSD1_OPTIONS.tamano.map((o) => (
                      <option key={o.label} value={o.val}>
                        {o.label} ({o.val >= 0 ? `+${o.val}` : o.val})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[9px] text-purple-200/80 mb-0.5">Preparación</label>
                  <select
                    value={magicMods.prep}
                    onChange={(e) => setMagicMods((m) => ({ ...m, prep: Number(e.target.value) }))}
                    className="w-full bg-slate-900 border border-purple-700/50 rounded px-1 py-1 text-[10px] text-white"
                  >
                    {WSD1_OPTIONS.prep.map((o) => (
                      <option key={o.label} value={o.val}>
                        {o.label} ({o.val >= 0 ? `+${o.val}` : o.val})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[9px] text-purple-200/80 mb-0.5">Elemento (WSD-2)</label>
                <div className="flex flex-wrap gap-1">
                  {WSD2_SPELL_TYPES.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setMagicMods((m) => ({ ...m, spellTypeId: st.id }))}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                        (magicMods.spellTypeId || 'agua') === st.id
                          ? 'bg-purple-600 text-white'
                          : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* RESULTADO EN TIEMPO REAL */}
          <div
            className={`rounded-lg p-2.5 border space-y-2 ${
              !attackResult
                ? 'bg-slate-950/60 border-slate-800'
                : attackResult.type === 'pifia'
                ? 'bg-rose-950/60 border-rose-500/70'
                : attackResult.crit
                ? 'bg-amber-950/40 border-amber-500/70'
                : attackResult.pv > 0
                ? 'bg-emerald-950/30 border-emerald-600/60'
                : 'bg-slate-900/90 border-slate-700'
            }`}
          >
            {!attackResult ? (
              <>
                <p className="text-center text-[11px] text-slate-400 py-1">
                  Teclea la tirada física para ver el resultado al instante
                </p>
                <CombatSfxBar
                  attackResult={null}
                  largeMode={largeMode}
                  attacker={attacker}
                  defender={defender}
                  tableKey={tableKey}
                />
              </>
            ) : (
              <>
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-300 pb-1 border-b border-slate-800/80">
                  <span>
                    {attackResult.diceTotal} {attackResult.displayBonus >= 0 ? '+' : '−'}{' '}
                    {Math.abs(attackResult.displayBonus)} − {attackResult.penaltyTotal} ={' '}
                    <strong className="text-white text-xs">{attackResult.finalRoll}</strong>
                  </span>
                  <span className="text-slate-400">{attackResult.armorName}</span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {attackResult.type === 'pifia' ? (
                    <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-bold text-xs">
                      💀 ¡PIFIA! ({PIFIA_TABLES[attackResult.pifiaTable].name.split('·')[0].trim()})
                    </span>
                  ) : attackResult.type === 'fail' || (attackResult.pv === 0 && !attackResult.crit) ? (
                    <span className="px-2 py-0.5 rounded bg-slate-700 text-slate-200 font-semibold text-xs">
                      🛡️ Fallo / Sin daño
                    </span>
                  ) : (
                    <>
                      {attackResult.pv > 0 && (
                        <span className="px-2 py-0.5 rounded bg-rose-600/90 text-white font-bold text-xs">
                          🩸 {attackResult.pv} PV
                        </span>
                      )}
                      {attackResult.crit && (
                        <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 font-bold text-xs">
                          ⚡ Crítico {attackResult.crit} (
                          {attackResult.critMod !== null && attackResult.critMod >= 0
                            ? `+${attackResult.critMod}`
                            : attackResult.critMod}
                          ) · {attackResult.critTypeLabel}
                        </span>
                      )}
                    </>
                  )}
                </div>

                {/* Efectos de sonido y animación de ataque (justo debajo de las etiquetas del resultado, encima de la tabla de críticos) */}
                <CombatSfxBar
                  attackResult={attackResult}
                  largeMode={largeMode}
                  attacker={attacker}
                  defender={defender}
                  tableKey={tableKey}
                />

                {/* CRÍTICO INLINE (tabla completa con fila resaltada y override del máster) */}
                {attackResult.crit && (
                  <div className="bg-slate-950/80 border border-amber-500/40 rounded p-2 space-y-2">
                    {attackResult.isMagic && inlineCrit2TableKey ? (
                      <div className="space-y-2.5">
                        <div className="text-[10px] font-bold text-amber-300">
                          ✨ Doble Crítico Mágico ({attackResult.crit}) — d100 físico:
                        </div>
                        {/* 1er crítico mágico */}
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-semibold text-slate-300 shrink-0">
                              1. {CRIT_TABLES[inlineCrit1TableKey].name}
                            </span>
                            <input
                              type="number"
                              min={1}
                              max={100}
                              aria-label="d100 crítico 1"
                              placeholder="d100"
                              value={inlineCritRoll1}
                              onChange={(e) => setInlineCritRoll1(e.target.value)}
                              className="w-20 bg-slate-900 border border-amber-500/60 rounded px-1.5 py-0.5 text-xs font-mono text-center text-white"
                            />
                            {inlineCritRes1 && (
                              <span className="text-[10px] font-mono text-amber-300">
                                = {inlineCritRes1.finalRoll}
                              </span>
                            )}
                          </div>
                          <DtpInteractiveTable
                            title={CRIT_TABLES[inlineCrit1TableKey].name}
                            rows={CRIT_TABLES[inlineCrit1TableKey].rows.map((row, idx) => ({
                              key: idx,
                              rangeLabel: formatDtpRange(row[0], row[1]),
                              text: row[2]
                            }))}
                            calculatedIndex={inlineCrit1CalcIdx}
                            overrideIndex={inlineCrit1OverrideIdx}
                            onSelectOverride={setInlineCrit1OverrideIdx}
                            accent="amber"
                            maxHeightClass={largeMode ? 'max-h-64' : 'max-h-48'}
                            emptyHint="Teclea el d100 o elige fila"
                          />
                        </div>
                        {/* 2º crítico mágico */}
                        <div className="space-y-1.5 pt-1.5 border-t border-slate-800">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-semibold text-slate-300 shrink-0">
                              2. {CRIT_TABLES[inlineCrit2TableKey].name}
                            </span>
                            <input
                              type="number"
                              min={1}
                              max={100}
                              aria-label="d100 crítico 2"
                              placeholder="d100"
                              value={inlineCritRoll2}
                              onChange={(e) => setInlineCritRoll2(e.target.value)}
                              className="w-20 bg-slate-900 border border-purple-500/60 rounded px-1.5 py-0.5 text-xs font-mono text-center text-white"
                            />
                            {inlineCritRes2 && (
                              <span className="text-[10px] font-mono text-purple-300">
                                = {inlineCritRes2.finalRoll}
                              </span>
                            )}
                          </div>
                          <DtpInteractiveTable
                            title={CRIT_TABLES[inlineCrit2TableKey].name}
                            rows={CRIT_TABLES[inlineCrit2TableKey].rows.map((row, idx) => ({
                              key: idx,
                              rangeLabel: formatDtpRange(row[0], row[1]),
                              text: row[2]
                            }))}
                            calculatedIndex={inlineCrit2CalcIdx}
                            overrideIndex={inlineCrit2OverrideIdx}
                            onSelectOverride={setInlineCrit2OverrideIdx}
                            accent="purple"
                            maxHeightClass={largeMode ? 'max-h-64' : 'max-h-48'}
                            emptyHint="Teclea el d100 o elige fila"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-1.5 flex-wrap">
                          <span className="text-[10px] font-bold text-amber-300">
                            Crítico {attackResult.crit}:
                          </span>
                          {attackResult.critTables.length > 1 && (
                            <div className="flex gap-1">
                              {attackResult.critTables.map((ct) => (
                                <button
                                  key={ct}
                                  type="button"
                                  onClick={() => setInlineCritTable(ct)}
                                  className={`px-1.5 py-0.5 rounded text-[10px] capitalize cursor-pointer ${
                                    inlineCritTable === ct
                                      ? 'bg-amber-500 text-slate-950 font-bold'
                                      : 'bg-slate-800 text-slate-300'
                                  }`}
                                >
                                  {ct}
                                </button>
                              ))}
                            </div>
                          )}
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={1}
                              max={100}
                              aria-label="d100 crítico"
                              placeholder="d100"
                              value={inlineCritRoll1}
                              onChange={(e) => setInlineCritRoll1(e.target.value)}
                              className="w-20 bg-slate-900 border border-amber-500/60 rounded px-1.5 py-0.5 text-xs font-mono text-center text-white"
                            />
                            {inlineCritRes1 && (
                              <span className="text-[10px] font-mono text-amber-300">
                                = {inlineCritRes1.finalRoll}
                              </span>
                            )}
                          </div>
                        </div>
                        <DtpInteractiveTable
                          title={CRIT_TABLES[inlineCrit1TableKey].name}
                          rows={CRIT_TABLES[inlineCrit1TableKey].rows.map((row, idx) => ({
                            key: idx,
                            rangeLabel: formatDtpRange(row[0], row[1]),
                            text: row[2]
                          }))}
                          calculatedIndex={inlineCrit1CalcIdx}
                          overrideIndex={inlineCrit1OverrideIdx}
                          onSelectOverride={setInlineCrit1OverrideIdx}
                          accent="amber"
                          maxHeightClass={largeMode ? 'max-h-72' : 'max-h-56'}
                          emptyHint="Teclea el d100 o elige fila"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* PIFIA INLINE (tabla completa con fila resaltada y override del máster) */}
                {attackResult.type === 'pifia' && (
                  <div className="bg-slate-950/80 border border-rose-500/40 rounded p-2 space-y-2">
                    <div className="text-[10px] font-bold text-rose-300">
                      {PIFIA_TABLES[attackResult.pifiaTable].name}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {PIFIA_TABLES[attackResult.pifiaTable].modifiers.map((m) => (
                        <button
                          key={m.name}
                          type="button"
                          onClick={() => setInlineFumbleMod(m.mod)}
                          className={`px-1.5 py-0.5 rounded text-[9px] cursor-pointer ${
                            inlineFumbleMod === m.mod
                              ? 'bg-rose-600 text-white font-bold'
                              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                          }`}
                        >
                          {m.name} ({m.mod >= 0 ? `+${m.mod}` : m.mod})
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={100}
                        aria-label="d100 pifia"
                        placeholder="d100 pifia"
                        value={inlineFumbleRoll}
                        onChange={(e) => setInlineFumbleRoll(e.target.value)}
                        className="w-24 bg-slate-900 border border-rose-500/60 rounded px-1.5 py-0.5 text-xs font-mono text-center text-white"
                      />
                      {inlineFumbleRes && (
                        <span className="text-[10px] font-mono text-rose-300">
                          = {inlineFumbleRes.finalRoll}
                        </span>
                      )}
                    </div>
                    <DtpInteractiveTable
                      title={PIFIA_TABLES[attackResult.pifiaTable].name}
                      rows={PIFIA_TABLES[attackResult.pifiaTable].rows.map((row, idx) => ({
                        key: idx,
                        rangeLabel: formatDtpRange(row[0], row[1]),
                        text: row[2]
                      }))}
                      calculatedIndex={inlineFumbleCalcIdx}
                      overrideIndex={inlineFumbleOverrideIdx}
                      onSelectOverride={setInlineFumbleOverrideIdx}
                      accent="rose"
                      maxHeightClass={largeMode ? 'max-h-72' : 'max-h-56'}
                      emptyHint="Teclea el d100 o elige fila"
                    />
                    {attacker && (
                      <div className="pt-1.5 border-t border-slate-800/80 space-y-1">
                        <div className="text-[10px] text-rose-300 font-semibold">
                          Aplicar estado de pifia a {attackerDisplayName}:
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {detectedFumbleStatuses.map((st) => (
                            <button
                              key={`fumble-${st}`}
                              type="button"
                              onClick={() => handleQuickAddStatus(st, attacker)}
                              className={`px-2 py-1 rounded border text-[10px] font-bold transition-colors cursor-pointer ${
                                inlineFumbleOverrideIdx !== null
                                  ? 'bg-fuchsia-900/70 hover:bg-fuchsia-700 border-fuchsia-400 text-fuchsia-100'
                                  : 'bg-rose-900/70 hover:bg-rose-700 border-rose-400 text-rose-100'
                              }`}
                              title={`Aplicar "${st}" (de la fila activa) a ${attackerDisplayName}`}
                            >
                              + {st}
                            </button>
                          ))}
                          {QUICK_STATUSES.filter((st) => !detectedFumbleStatuses.includes(st)).map((st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => handleQuickAddStatus(st, attacker)}
                              className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-rose-900/60 border border-slate-700 hover:border-rose-500/50 text-[10px] text-slate-300 hover:text-rose-200 transition-colors cursor-pointer"
                              title={`Añadir estado "${st}" a ${attackerDisplayName}`}
                            >
                              + {st}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* BOTONES DE ACCIÓN DIRECTA SOBRE EL DEFENSOR */}
                {defender && attackResult.type !== 'pifia' && (
                  <div className="pt-1.5 border-t border-slate-800/80 space-y-1.5">
                    {(attackResult.pv > 0 || attackResult.crit) && (
                      defender.dtp ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={handleApplyDamage}
                            disabled={damageToApply.effectivePv <= 0}
                            className="flex-1 py-1.5 px-2 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-[11px] transition-colors cursor-pointer"
                          >
                            Aplicar −{damageToApply.effectivePv} PV a {defenderDisplayName}
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            <label className="sr-only" htmlFor="dtp-pv-to-apply-input">
                              PV a aplicar
                            </label>
                            <input
                              id="dtp-pv-to-apply-input"
                              type="number"
                              min={0}
                              placeholder={String(calculatedDamagePv)}
                              title={
                                damageToApply.isManualOverride
                                  ? `PV a aplicar (editado manualmente; calculado: ${calculatedDamagePv})`
                                  : 'PV a aplicar (puedes editar el total final)'
                              }
                              aria-label="PV a aplicar"
                              value={damageToApply.displayValue}
                              onChange={(e) => setManualPvInput(e.target.value)}
                              className={`w-16 rounded px-1.5 py-1 text-[11px] font-mono text-center focus:outline-none transition-colors ${
                                damageToApply.isManualOverride
                                  ? 'bg-amber-950/60 border-2 border-amber-400 text-amber-200 font-bold'
                                  : 'bg-slate-900 border border-slate-600 text-slate-100 focus:border-sky-400'
                              }`}
                            />
                            {damageToApply.isManualOverride && (
                              <button
                                type="button"
                                onClick={() => setManualPvInput(null)}
                                title={`Volver al valor calculado (${calculatedDamagePv} PV)`}
                                aria-label="Volver al valor calculado"
                                className="px-1.5 py-1 rounded bg-amber-900/70 hover:bg-amber-800 border border-amber-500/70 text-amber-200 text-[11px] font-bold leading-none cursor-pointer"
                              >
                                ↺
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="text-[10px] text-amber-300/90 bg-amber-950/30 border border-amber-700/40 rounded px-2 py-1.5">
                          <strong>{defenderDisplayName}</strong> está sin ficha. Rellena su ficha o vincúlalo al bestiario para aplicar −{attackResult.pv} PV.
                        </div>
                      )
                    )}

                    {/* Estados rápidos al defensor (priorizando los detectados en la fila activa / elegida por el máster) */}
                    <div className="flex flex-wrap gap-1">
                      {detectedCritStatuses.map((st) => {
                        const fromMaster =
                          inlineCrit1OverrideIdx !== null || inlineCrit2OverrideIdx !== null;
                        return (
                          <button
                            key={`crit-${st}`}
                            type="button"
                            onClick={() => handleQuickAddStatus(st, defender)}
                            className={`px-2 py-0.5 rounded border text-[10px] font-bold transition-colors cursor-pointer ${
                              fromMaster
                                ? 'bg-fuchsia-900/75 hover:bg-fuchsia-700 border-fuchsia-400 text-fuchsia-100'
                                : 'bg-amber-800/80 hover:bg-amber-700 border-amber-400 text-amber-100'
                            }`}
                            title={`Añadir "${st}" (${fromMaster ? 'fila elegida por el máster' : 'del crítico'}) a ${defenderDisplayName}`}
                          >
                            + {st} {fromMaster ? '(máster)' : '(crítico)'}
                          </button>
                        );
                      })}
                      {QUICK_STATUSES.filter((st) => !detectedCritStatuses.includes(st)).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => handleQuickAddStatus(st, defender)}
                          className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-amber-900/60 border border-slate-700 hover:border-amber-500/50 text-[10px] text-slate-300 hover:text-amber-200 transition-colors cursor-pointer"
                          title={`Añadir estado "${st}" a ${defenderDisplayName}`}
                        >
                          + {st}
                        </button>
                      ))}
                    </div>

                    {/* Botón 💀 Matar si el objetivo llega a 0 PV */}
                    {defenderPv !== null && defenderPv <= 0 && (
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setShowDefenderKillPopover((v) => !v)}
                          className="w-full py-1.5 px-2 rounded bg-rose-700 hover:bg-rose-600 border border-rose-400 text-white font-bold text-xs flex items-center justify-center gap-1.5 animate-pulse cursor-pointer"
                        >
                          <Skull className="w-4 h-4" />
                          <span>💀 {defender.name} a 0 PV — Matar con cinemática</span>
                        </button>
                        {showDefenderKillPopover && (
                          <DeathCinematicPopover
                            entityId={defender.id}
                            entityName={defender.name}
                            radius={gridSize * 0.55}
                            onClose={() => setShowDefenderKillPopover(false)}
                            placement="inline"
                          />
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Acciones del atacante: al final (después del resultado y sonido), plegada por defecto */}
          {attacker?.dtp?.actions && attacker.dtp.actions.length > 0 && (() => {
            const items = attacker.dtp.actions.map((act, idx) => {
              const parsed = parseMonsterActionAttack(act);
              const isHeading = isMonsterActionSectionHeading(act, parsed);
              return { act, idx, parsed, isHeading };
            });
            const actionCount =
              items.filter((it) => !it.isHeading).length || items.length;
            return (
              <div
                className="bg-amber-950/30 border border-amber-700/40 rounded-lg p-2 text-[11px] text-amber-100/90 space-y-1.5"
                data-testid="attacker-actions-section"
              >
                <button
                  type="button"
                  onClick={() => setDtpActionsExpanded(!dtpActionsExpanded)}
                  aria-expanded={dtpActionsExpanded}
                  className="w-full font-semibold text-amber-300 hover:text-amber-200 flex items-center justify-between gap-1.5 cursor-pointer text-left"
                >
                  <span className="flex items-center gap-1.5 min-w-0 truncate">
                    <BookOpen className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      Acciones de {attackerDisplayName} ({actionCount})
                    </span>
                  </span>
                  {dtpActionsExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                  )}
                </button>
                {dtpActionsExpanded && (
                  <div className="space-y-1.5 pt-1">
                    {items.map(({ act, idx, parsed, isHeading }) => {
                      if (isHeading) {
                        return (
                          <div
                            key={idx}
                            data-action-heading={idx}
                            className="text-[10px] font-bold uppercase tracking-wider text-amber-300/80 pt-1.5 pb-0.5 first:pt-0"
                          >
                            {act}
                          </div>
                        );
                      }
                      const isActiveAction = activeActionIndex === idx;
                      const tableLabel = parsed?.tableKey
                        ? TABLE_META[parsed.tableKey].shortName
                        : null;
                      return (
                        <div
                          key={idx}
                          data-action-card={idx}
                          className={`w-full px-2.5 py-2 rounded-md border transition-colors flex items-start justify-between gap-2 ${
                            isActiveAction
                              ? 'bg-emerald-900/45 border-emerald-400 text-white'
                              : 'bg-slate-900/85 border-amber-700/40 text-slate-100'
                          }`}
                        >
                          <p className="leading-snug flex-1 min-w-0">{act}</p>
                          {parsed && (
                            <button
                              type="button"
                              onClick={() => handleApplyMonsterAction(parsed, idx)}
                              className={`px-2 py-1 rounded text-[10px] font-bold font-mono shrink-0 transition-colors cursor-pointer ${
                                isActiveAction
                                  ? 'bg-emerald-500 text-slate-950'
                                  : 'bg-emerald-700/85 hover:bg-emerald-600 text-white'
                              }`}
                              title={
                                tableLabel
                                  ? `Rellenar B1 con ${parsed.stat} y cambiar tabla a ${tableLabel}`
                                  : `Rellenar B1 con ${parsed.stat} (mantiene la tabla actual)`
                              }
                            >
                              Usar ({parsed.stat} {parsed.bonus >= 0 ? `+${parsed.bonus}` : parsed.bonus})
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
        );
      })()}

      {/* ════════════════════════════════════════════════════════════════════
          SUBPESTAÑA 2: BESTIARIO (SOLO LECTURA public.bestiary + FALLBACK RLS)
         ════════════════════════════════════════════════════════════════════ */}
      {dtpToolTab === 'bestiary' && (
        <div className="space-y-2">
          {/* Aviso RLS / Respaldo INITIAL_BESTIARY */}
          {bestiaryState && (bestiaryState.rlsBlocked || bestiaryState.source === 'fallback') && (
            <div className="bg-amber-950/50 border border-amber-500/60 rounded-lg p-2 text-[10px] text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="flex-1 leading-snug">
                <strong className="block text-amber-300">Bestiario integrado (INITIAL_BESTIARY)</strong>
                <span>{bestiaryState.warning}</span>
              </div>
              <button
                type="button"
                onClick={() => fetchBestiaryData(true)}
                className="p-1 rounded bg-amber-900/60 hover:bg-amber-800 text-amber-200 cursor-pointer"
                title="Reintentar lectura de public.bestiary"
              >
                <RefreshCw className={`w-3 h-3 ${bestiaryLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          )}

          {/* Buscador + Ocultar + refrescar */}
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Buscar criatura..."
                value={bestiaryQuery}
                onChange={(e) => setBestiaryQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && filteredMonsters.length > 0) {
                    e.preventDefault();
                    setSelectedMonsterId(filteredMonsters[0].id);
                  }
                }}
                className="w-full bg-slate-900 border border-slate-700 rounded pl-7 pr-2 py-1 text-[11px] text-white focus:outline-none focus:border-sky-500"
              />
            </div>
            {isBestiaryExpanded && (
              <button
                type="button"
                onClick={() => toggleBestiaryExpanded(false)}
                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600/80 text-[10px] font-medium flex items-center gap-1 cursor-pointer shrink-0"
                title="Ocultar lista del bestiario (anti-spoiler)"
              >
                <EyeOff className="w-3 h-3" />
                <span>Ocultar</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => fetchBestiaryData(true)}
              className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
              title="Actualizar bestiario (solo lectura)"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${bestiaryLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {(() => {
            const { showItems, isSearchOnlyPreview } = resolveSpoilerListVisibility(
              isBestiaryExpanded,
              bestiaryQuery
            );

            if (!showItems) {
              const totalCount = (bestiaryState?.monsters || INITIAL_BESTIARY).length;
              return (
                <div className="p-3 rounded-lg bg-slate-900/70 border border-slate-800 text-center space-y-2">
                  <p className="text-[10px] text-slate-400">
                    Bestiario oculto para evitar spoilers. Escribe para buscar una criatura o pulsa Mostrar todo.
                  </p>
                  <button
                    type="button"
                    onClick={() => toggleBestiaryExpanded(true)}
                    className="w-full py-1.5 px-2.5 rounded bg-amber-700 hover:bg-amber-600 text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 border border-amber-500/60 cursor-pointer transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Mostrar todo</span>
                    <span className="text-[10px] font-mono bg-amber-950/60 px-1.5 py-0.5 rounded">
                      {totalCount}
                    </span>
                  </button>
                </div>
              );
            }

            if (filteredMonsters.length === 0) {
              return (
                <div className="p-3 rounded-lg bg-slate-900/50 border border-slate-800 text-center text-[11px] text-slate-400">
                  Sin coincidencias para «{bestiaryQuery.trim()}».
                </div>
              );
            }

            return (
              <>
                {isSearchOnlyPreview && (
                  <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-slate-900/80 border border-slate-800 text-[10px] text-slate-300">
                    <span>Solo coincidencias ({filteredMonsters.length})</span>
                    <button
                      type="button"
                      onClick={() => toggleBestiaryExpanded(true)}
                      className="text-amber-300 hover:text-amber-200 font-semibold cursor-pointer"
                    >
                      Mostrar todo
                    </button>
                  </div>
                )}

                {/* Selector criatura */}
                <select
                  aria-label="Seleccionar criatura del bestiario"
                  value={activeMonster?.id || ''}
                  onChange={(e) => setSelectedMonsterId(e.target.value)}
                  className="w-full bg-slate-900 border border-amber-600/50 rounded px-2 py-1.5 text-xs font-semibold text-amber-200 focus:outline-none focus:border-amber-400"
                >
                  {filteredMonsters.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>

          {/* Deslizador de nivel */}
          <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2 space-y-1">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-slate-400 font-semibold">Nivel / Poder</span>
              <span className="font-mono text-amber-300 font-bold">
                {BESTIARY_LEVEL_PRESETS.reduce((prev, curr) =>
                  Math.abs(curr.factor - levelRatio) < Math.abs(prev.factor - levelRatio) ? curr : prev
                ).shortLabel}{' '}
                ({Math.round(levelRatio * 100)}%)
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={levelRatio}
              onChange={(e) => setLevelRatio(parseFloat(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
            <div className="flex justify-between gap-0.5">
              {BESTIARY_LEVEL_PRESETS.map((p) => (
                <button
                  key={p.factor}
                  type="button"
                  onClick={() => setLevelRatio(p.factor)}
                  className={`px-1 py-0.5 rounded text-[9px] cursor-pointer ${
                    Math.abs(levelRatio - p.factor) < 0.03
                      ? 'bg-amber-600 text-white font-bold'
                      : 'bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  {Math.round(p.factor * 100)}%
                </button>
              ))}
            </div>
          </div>

          {/* Ficha interpolada y botones de acción */}
          {activeMonster && activeMonsterStats && (
            <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-2 space-y-2">
              <div className="grid grid-cols-3 gap-1 text-center font-mono text-[10px]">
                {[
                  { k: 'BO', v: activeMonsterStats.BO, c: 'text-emerald-300' },
                  { k: 'BD', v: activeMonsterStats.BD, c: 'text-rose-300' },
                  { k: 'BL', v: activeMonsterStats.BL, c: 'text-emerald-300' },
                  { k: 'BM', v: activeMonsterStats.BM, c: 'text-purple-300' },
                  { k: 'BDM', v: activeMonsterStats.BDM, c: 'text-rose-300' },
                  { k: 'MM', v: activeMonsterStats.MM, c: 'text-amber-300' }
                ].map((stat) => (
                  <div key={stat.k} className="bg-slate-900 rounded py-1 border border-slate-800">
                    <span className="text-[9px] text-slate-500 block">{stat.k}</span>
                    <span className={`font-bold ${stat.c}`}>
                      {stat.v !== null ? (stat.v > 0 ? `+${stat.v}` : stat.v) : '—'}
                    </span>
                  </div>
                ))}
              </div>

              <div className="text-[10px] text-slate-300 space-y-0.5">
                <div>
                  <strong className="text-slate-400">Resistencia:</strong> {activeMonsterStats.resistanceLabel}
                </div>
                {activeMonster.movement && (
                  <div>
                    <strong className="text-slate-400">Movimiento:</strong> {activeMonster.movement}
                  </div>
                )}
              </div>

              {activeMonsterStats.actions.length > 0 && (
                <div className="text-[10px] text-slate-200 bg-slate-900/80 rounded p-1.5 space-y-0.5 max-h-28 overflow-y-auto border border-slate-800">
                  <div className="font-bold text-amber-300">Acciones:</div>
                  {activeMonsterStats.actions.map((act, i) => (
                    <p key={i} className="leading-snug">
                      • {act}
                    </p>
                  ))}
                </div>
              )}

              <div className="space-y-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => handleSpawnMonsterOnMap(activeMonster)}
                  className="w-full py-1.5 px-2 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Soltar en el mapa con esta ficha</span>
                </button>
                {selectedToken && (
                  <button
                    type="button"
                    onClick={() => {
                      linkTokenToBestiaryMonster(selectedToken.id, activeMonster, levelRatio, {
                        makeEnemy: selectedToken.side !== 'jugador'
                      });
                      addToast(
                        `Ficha de ${activeMonster.name} aplicada a ${selectedToken.name}`,
                        'success',
                        2200
                      );
                    }}
                    className="w-full py-1 px-2 rounded bg-sky-700/70 hover:bg-sky-600 text-sky-100 font-semibold text-[10px] cursor-pointer"
                  >
                    Vincular ficha a token seleccionado ({selectedToken.name})
                  </button>
                )}
              </div>
            </div>
          )}
              </>
            );
          })()}
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════════
          SUBPESTAÑA 3: CONSULTA DIRECTA DE CRÍTICOS (WCT-1..12)
         ════════════════════════════════════════════════════════════════════ */}
      {dtpToolTab === 'crits' && (
        <div className="space-y-2">
          <select
            aria-label="Tabla de críticos"
            value={directCritTable}
            onChange={(e) => setDirectCritTable(e.target.value as DtpCritTableKey)}
            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1.5 text-xs text-white"
          >
            {(Object.keys(CRIT_TABLES) as DtpCritTableKey[]).map((k) => (
              <option key={k} value={k}>
                {CRIT_TABLES[k].name}
              </option>
            ))}
          </select>

          <div className="flex items-center justify-between gap-1">
            <div className="flex gap-1">
              {CRIT_LEVELS.map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setDirectCritLevel(lvl)}
                  className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer ${
                    directCritLevel === lvl
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                  title={`Modificador ${CRIT_MODIFIERS[lvl] >= 0 ? `+${CRIT_MODIFIERS[lvl]}` : CRIT_MODIFIERS[lvl]}`}
                >
                  {lvl}
                </button>
              ))}
            </div>
            <input
              type="number"
              min={1}
              max={100}
              placeholder="d100"
              value={directCritRoll}
              onChange={(e) => setDirectCritRoll(e.target.value)}
              className="w-20 bg-slate-900 border border-amber-500/60 rounded px-2 py-1 text-xs font-mono text-center text-white"
            />
          </div>

          {directCritResult && (
            <div className="flex justify-between text-[10px] font-mono text-amber-300 px-1">
              <span>
                {directCritResult.rawRoll} ({directCritResult.modifier >= 0 ? `+${directCritResult.modifier}` : directCritResult.modifier}) ={' '}
                <strong>{directCritResult.finalRoll}</strong>
              </span>
              <span>[{directCritResult.range}]</span>
            </div>
          )}

          <DtpInteractiveTable
            title={CRIT_TABLES[directCritTable].name}
            rows={CRIT_TABLES[directCritTable].rows.map((row, idx) => ({
              key: idx,
              rangeLabel: formatDtpRange(row[0], row[1]),
              text: row[2]
            }))}
            calculatedIndex={directCritCalcIdx}
            overrideIndex={directCritOverrideIdx}
            onSelectOverride={setDirectCritOverrideIdx}
            accent="amber"
            maxHeightClass={largeMode ? 'max-h-[420px]' : 'max-h-72'}
            emptyHint="Teclea un d100 o elige una fila"
          />

          {selectedToken && directCritStatuses.length > 0 && (
            <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2 space-y-1">
              <div className="text-[10px] text-slate-300 font-semibold">
                Aplicar estados de la fila activa a {resolveTokenDisplayName(selectedToken.name)}:
              </div>
              <div className="flex flex-wrap gap-1">
                {directCritStatuses.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => handleQuickAddStatus(st, selectedToken)}
                    className={`px-2 py-1 rounded border text-[10px] font-bold cursor-pointer ${
                      directCritOverrideIdx !== null
                        ? 'bg-fuchsia-900/75 hover:bg-fuchsia-700 border-fuchsia-400 text-fuchsia-100'
                        : 'bg-amber-800/80 hover:bg-amber-700 border-amber-400 text-amber-100'
                    }`}
                  >
                    + {st}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════════
          SUBPESTAÑA 4: MANIOBRAS (WM-1)
         ════════════════════════════════════════════════════════════════════ */}
      {dtpToolTab === 'maneuvers' && (() => {
        const effectiveDiffRow =
          maneuverOverrideIdx !== null && MANEUVER_TABLE[maneuverOverrideIdx]
            ? MANEUVER_TABLE[maneuverOverrideIdx]
            : MANEUVER_TABLE.find((r) => r.id === maneuverDiff) || MANEUVER_TABLE[4];
        const parsedRoll = parseOptInt(maneuverRoll);
        const effectiveManeuverRes =
          parsedRoll !== null
            ? resolveManeuver(
                effectiveDiffRow.id,
                parsedRoll,
                parseOptInt(maneuverMm) ?? 0,
                parseOptInt(maneuverExtra) ?? 0
              )
            : null;
        const finalManeuverTotal =
          parsedRoll !== null
            ? parsedRoll + (parseOptInt(maneuverMm) ?? 0) + (parseOptInt(maneuverExtra) ?? 0)
            : null;

        return (
        <div className="space-y-2">
          <select
            aria-label="Dificultad de maniobra"
            value={maneuverDiff}
            onChange={(e) => setManeuverDiff(e.target.value as DtpManeuverDifficultyId)}
            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1.5 text-xs text-white"
          >
            {MANEUVER_TABLE.map((row) => (
              <option key={row.id} value={row.id}>
                {row.label} (Éxito {row.successMin}+ · Incr. {row.incredibleMin}+)
              </option>
            ))}
          </select>

          <div className="grid grid-cols-3 gap-1.5 items-end">
            <div>
              <label className="block text-[9px] text-amber-300 mb-0.5 leading-tight">d100 físico</label>
              <input
                type="number"
                min={1}
                max={300}
                placeholder="Dado"
                value={maneuverRoll}
                onChange={(e) => setManeuverRoll(e.target.value)}
                className="w-full bg-slate-900 border border-amber-500/60 rounded px-1.5 py-1 text-xs font-mono text-center text-white"
              />
            </div>
            <div>
              <label
                className="block text-[9px] text-emerald-300 mb-0.5 leading-tight break-words"
                title={selectedToken ? `MM de ${selectedTokenDisplayName}` : 'MM'}
              >
                {selectedToken ? `MM de ${selectedTokenDisplayName}` : 'MM'}
              </label>
              <input
                type="number"
                value={maneuverMm}
                onChange={(e) => setManeuverMm(e.target.value)}
                className="w-full bg-slate-900 border border-emerald-700/60 rounded px-1.5 py-1 text-xs font-mono text-center text-emerald-200"
              />
            </div>
            <div>
              <label className="block text-[9px] text-slate-400 mb-0.5 leading-tight">Mod. extra</label>
              <input
                type="number"
                value={maneuverExtra}
                onChange={(e) => setManeuverExtra(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs font-mono text-center text-slate-200"
              />
            </div>
          </div>

          {effectiveManeuverRes && (
            <div
              className={`rounded-lg p-2 border text-center space-y-0.5 ${
                maneuverOverrideIdx !== null
                  ? 'bg-fuchsia-950/60 border-fuchsia-400 text-fuchsia-100'
                  : effectiveManeuverRes.outcome === 'incredible'
                  ? 'bg-emerald-950/60 border-emerald-400 text-emerald-200'
                  : effectiveManeuverRes.outcome === 'success'
                  ? 'bg-sky-950/50 border-sky-500 text-sky-200'
                  : effectiveManeuverRes.outcome === 'pifia'
                  ? 'bg-rose-950/60 border-rose-500 text-rose-200'
                  : 'bg-slate-900 border-slate-700 text-slate-300'
              }`}
            >
              <div className="text-xs font-bold">
                {effectiveManeuverRes.outcome === 'incredible' && '🌟 ¡ÉXITO INCREÍBLE!'}
                {effectiveManeuverRes.outcome === 'success' && '✅ ÉXITO'}
                {effectiveManeuverRes.outcome === 'fail' && '❌ FALLO'}
                {effectiveManeuverRes.outcome === 'pifia' && '💀 ¡PIFIA! (Consulta WFP-4)'}
              </div>
              <div className="text-[10px] font-mono">
                Total: <strong>{effectiveManeuverRes.finalRoll}</strong> · {effectiveDiffRow.label} (Éxito {effectiveDiffRow.successMin}+ · Pifia &lt;{effectiveDiffRow.pifiaBelow})
              </div>
            </div>
          )}

          <DtpInteractiveTable
            title="WM-1 · Tabla completa de Maniobras"
            rows={MANEUVER_TABLE.map((row) => {
              let outcomeBadge = `Pifia <${row.pifiaBelow} · Éxito ${row.successMin}+ · Incr. ${row.incredibleMin}+`;
              if (finalManeuverTotal !== null) {
                const state =
                  finalManeuverTotal < row.pifiaBelow
                    ? '💀 Pifia'
                    : finalManeuverTotal >= row.incredibleMin
                    ? '🌟 Increíble'
                    : finalManeuverTotal >= row.successMin
                    ? '✅ Éxito'
                    : '❌ Fallo';
                outcomeBadge = `${state} · ${outcomeBadge}`;
              }
              return {
                key: row.id,
                rangeLabel: `${row.successMin}+`,
                text: `${row.label} — ${outcomeBadge}`
              };
            })}
            calculatedIndex={maneuverCalcIdx}
            overrideIndex={maneuverOverrideIdx}
            onSelectOverride={setManeuverOverrideIdx}
            accent="sky"
            maxHeightClass={largeMode ? 'max-h-[420px]' : 'max-h-72'}
          />
        </div>
        );
      })()}

      {/* ════════════════════════════════════════════════════════════════════
          SUBPESTAÑA 5: PIFIAS (WFP-1..4) Y SOCIAL (WBE2 / WBI2)
         ════════════════════════════════════════════════════════════════════ */}
      {dtpToolTab === 'fumbles' && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1 bg-slate-950/80 p-1 rounded border border-slate-800">
            <button
              type="button"
              onClick={() => setFumbleMode('pifia')}
              className={`py-1 rounded text-[10px] font-semibold cursor-pointer ${
                fumbleMode === 'pifia' ? 'bg-rose-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              💥 Pifias (WFP-1..4)
            </button>
            <button
              type="button"
              onClick={() => setFumbleMode('social')}
              className={`py-1 rounded text-[10px] font-semibold cursor-pointer ${
                fumbleMode === 'social' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              🗣️ Social (WBE2/WBI2)
            </button>
          </div>

          {fumbleMode === 'pifia' ? (
            <div className="space-y-2">
              <select
                value={fumbleTableKey}
                onChange={(e) => {
                  setFumbleTableKey(e.target.value as DtpPifiaTableKey);
                  setFumbleMod(0);
                }}
                className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white"
              >
                {(Object.keys(PIFIA_TABLES) as DtpPifiaTableKey[]).map((k) => (
                  <option key={k} value={k}>
                    {PIFIA_TABLES[k].name}
                  </option>
                ))}
              </select>

              <div className="flex flex-wrap gap-1">
                {PIFIA_TABLES[fumbleTableKey].modifiers.map((m) => (
                  <button
                    key={m.name}
                    type="button"
                    onClick={() => setFumbleMod(m.mod)}
                    className={`px-1.5 py-0.5 rounded text-[9px] cursor-pointer ${
                      fumbleMod === m.mod
                        ? 'bg-rose-600 text-white font-bold'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {m.name} ({m.mod >= 0 ? `+${m.mod}` : m.mod})
                  </button>
                ))}
              </div>

              <input
                type="number"
                min={1}
                max={100}
                placeholder="d100 físico de pifia"
                value={fumbleRollStr}
                onChange={(e) => setFumbleRollStr(e.target.value)}
                className="w-full bg-slate-900 border border-rose-500/60 rounded px-2 py-1 text-xs font-mono text-center text-white"
              />

              {directFumbleResult && (
                <div className="flex justify-between text-[10px] font-mono text-rose-300 px-1">
                  <span>
                    {directFumbleResult.rawRoll} ({directFumbleResult.modifier >= 0 ? `+${directFumbleResult.modifier}` : directFumbleResult.modifier}) ={' '}
                    <strong>{directFumbleResult.finalRoll}</strong>
                  </span>
                  <span>[{directFumbleResult.range}]</span>
                </div>
              )}

              <DtpInteractiveTable
                title={PIFIA_TABLES[fumbleTableKey].name}
                rows={PIFIA_TABLES[fumbleTableKey].rows.map((row, idx) => ({
                  key: idx,
                  rangeLabel: formatDtpRange(row[0], row[1]),
                  text: row[2]
                }))}
                calculatedIndex={directFumbleCalcIdx}
                overrideIndex={directFumbleOverrideIdx}
                onSelectOverride={setDirectFumbleOverrideIdx}
                accent="rose"
                maxHeightClass={largeMode ? 'max-h-[420px]' : 'max-h-72'}
                emptyHint="Teclea un d100 o elige una fila"
              />

              {selectedToken && directFumbleStatuses.length > 0 && (
                <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2 space-y-1">
                  <div className="text-[10px] text-slate-300 font-semibold">
                    Aplicar estados de la fila activa a {resolveTokenDisplayName(selectedToken.name)}:
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {directFumbleStatuses.map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => handleQuickAddStatus(st, selectedToken)}
                        className={`px-2 py-1 rounded border text-[10px] font-bold cursor-pointer ${
                          directFumbleOverrideIdx !== null
                            ? 'bg-fuchsia-900/75 hover:bg-fuchsia-700 border-fuchsia-400 text-fuchsia-100'
                            : 'bg-rose-900/80 hover:bg-rose-700 border-rose-400 text-rose-100'
                        }`}
                      >
                        + {st}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-1">
                {(Object.keys(SOCIAL_FAIL_TABLES) as DtpSocialFailTableKey[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setSocialTableKey(k)}
                    className={`py-1 rounded text-[10px] font-semibold capitalize cursor-pointer ${
                      socialTableKey === k
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {k === 'elocuencia' ? 'Elocuencia (WBE2)' : 'Intimidación (WBI2)'}
                  </button>
                ))}
              </div>

              <input
                type="number"
                min={1}
                max={100}
                placeholder="d100 físico (fallo social)"
                value={socialRollStr}
                onChange={(e) => setSocialRollStr(e.target.value)}
                className="w-full bg-slate-900 border border-sky-500/60 rounded px-2 py-1 text-xs font-mono text-center text-white"
              />

              <DtpInteractiveTable
                title={SOCIAL_FAIL_TABLES[socialTableKey].name}
                rows={SOCIAL_FAIL_TABLES[socialTableKey].rows.map((row, idx) => ({
                  key: idx,
                  rangeLabel: formatDtpRange(row[0], row[1]),
                  text: row[2]
                }))}
                calculatedIndex={directSocialCalcIdx}
                overrideIndex={directSocialOverrideIdx}
                onSelectOverride={setDirectSocialOverrideIdx}
                accent="sky"
                maxHeightClass={largeMode ? 'max-h-[420px]' : 'max-h-72'}
                emptyHint="Teclea un d100 o elige una fila"
              />
            </div>
          )}
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════════
          SUBPESTAÑA 6: SOCIAL (WBE / WBI / WBE2 / WBI2 — SOLO LECTURA)
         ════════════════════════════════════════════════════════════════════ */}
      {dtpToolTab === 'social' && (
        <div className="space-y-3" data-testid="dtp-social-tab">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {(
              [
                { id: 'wbe', label: 'WBE · Tabla Elocuente' },
                { id: 'wbi', label: 'WBI · Tabla Intimidante' },
                { id: 'wbe2', label: 'WBE2 · Fallos de Elocuencia' },
                { id: 'wbi2', label: 'WBI2 · Fallos de Intimidación' }
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setSocialViewSubTab(btn.id)}
                className={`px-2 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  socialViewSubTab === btn.id
                    ? 'bg-purple-600 border-purple-400 text-white shadow'
                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          {(socialViewSubTab === 'wbe' || socialViewSubTab === 'wbi') && (() => {
            const table = SOCIAL_CLASH_TABLES[socialViewSubTab];
            return (
              <div className="space-y-2.5">
                <div className="overflow-x-auto rounded-lg border border-slate-700/80 bg-slate-950/70">
                  <table className="w-full min-w-[640px] border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-900/95 border-b border-slate-700/80">
                        <th className="px-2.5 py-2 text-left font-bold text-slate-200 whitespace-nowrap border-r border-slate-800">
                          {table.cornerHeader}
                        </th>
                        {table.columns.map((col) => (
                          <th
                            key={col}
                            className="px-2 py-2 text-center font-bold text-slate-200 whitespace-nowrap border-r border-slate-800/70 last:border-r-0"
                          >
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {table.rows.map((row) => (
                        <tr
                          key={row.label}
                          className="border-b border-slate-800/70 last:border-b-0 hover:bg-slate-900/60"
                        >
                          <th className="px-2.5 py-1.5 text-left font-semibold text-slate-200 whitespace-nowrap bg-slate-900/60 border-r border-slate-800">
                            {row.label}
                          </th>
                          {row.values.map((cell, ci) => {
                            const isAlways = cell === 'Siempre';
                            const isCannot = cell.startsWith('No puede');
                            const isDash = cell === '-';
                            const cellClass = isAlways
                              ? 'text-emerald-400 font-semibold'
                              : isCannot
                              ? 'text-rose-400 text-[10px] font-medium'
                              : isDash
                              ? 'text-slate-500'
                              : 'text-amber-300 font-mono font-bold';
                            return (
                              <td
                                key={ci}
                                className={`px-2 py-1.5 text-center whitespace-nowrap border-r border-slate-800/60 last:border-r-0 ${cellClass}`}
                              >
                                {cell}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-300 leading-relaxed">
                  {table.note}
                </div>
              </div>
            );
          })()}

          {(socialViewSubTab === 'wbe2' || socialViewSubTab === 'wbi2') && (() => {
            const failKey: DtpSocialFailTableKey =
              socialViewSubTab === 'wbe2' ? 'elocuencia' : 'intimidacion';
            const failTable = SOCIAL_FAIL_TABLES[failKey];
            const parsedRoll = parseOptInt(socialViewRollStr);
            const socialHighlight =
              parsedRoll !== null && parsedRoll >= 1
                ? resolveSocialFailWithRivalModifier(failKey, parsedRoll, socialViewRivalMod)
                : null;
            return (
              <div className="space-y-2.5">
                <div className="p-2.5 rounded-lg bg-amber-950/35 border border-amber-700/50 text-xs text-amber-200 leading-relaxed">
                  {SOCIAL_FAIL_MODIFIERS_NOTE}
                </div>

                {/* Tirada d100 + selector de rival */}
                <div className="grid grid-cols-1 sm:grid-cols-[140px_1fr] gap-2 items-end">
                  <div>
                    <label
                      htmlFor="social-fail-roll-input"
                      className="block text-[11px] font-semibold text-sky-300 mb-1"
                    >
                      Tirada d100
                    </label>
                    <input
                      id="social-fail-roll-input"
                      type="number"
                      min={1}
                      max={100}
                      placeholder="1–100"
                      value={socialViewRollStr}
                      onChange={(e) => setSocialViewRollStr(e.target.value)}
                      className="w-full bg-slate-900 border border-sky-500/60 rounded-lg px-2.5 py-1.5 text-sm font-mono font-bold text-center text-white focus:outline-none focus:border-sky-400 placeholder:text-slate-600"
                    />
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-slate-300 mb-1">Rival</div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { mod: 0 as SocialRivalModifier, label: 'Normal (0)' },
                          { mod: 20 as SocialRivalModifier, label: 'Rival débil (+20)' },
                          { mod: -10 as SocialRivalModifier, label: 'Rival fuerte (-10)' }
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.mod}
                          type="button"
                          aria-pressed={socialViewRivalMod === opt.mod}
                          onClick={() => setSocialViewRivalMod(opt.mod)}
                          className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                            socialViewRivalMod === opt.mod
                              ? 'bg-sky-600 border-sky-400 text-white shadow'
                              : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {socialHighlight && (
                  <div
                    data-testid="social-fail-summary"
                    className="px-3 py-2 rounded-lg bg-sky-950/60 border border-sky-500/60 text-xs font-mono font-semibold text-sky-200 flex items-center justify-between gap-2"
                  >
                    <span>{socialHighlight.summaryLine}</span>
                  </div>
                )}

                <div className="overflow-x-auto rounded-lg border border-slate-700/80 bg-slate-950/70">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-900/95 border-b border-slate-700/80">
                        <th className="px-3 py-2 text-center font-bold text-slate-200 whitespace-nowrap w-28 border-r border-slate-800">
                          Tirada d100
                        </th>
                        <th className="px-3 py-2 text-left font-bold text-slate-200">
                          Efecto
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {failTable.rows.map((row, idx) => {
                        const isHighlighted = socialHighlight?.rowIndex === idx;
                        return (
                          <tr
                            key={idx}
                            data-social-row-highlighted={isHighlighted ? 'true' : 'false'}
                            className={`border-b border-slate-800/70 last:border-b-0 transition-colors ${
                              isHighlighted
                                ? 'bg-sky-600/35 ring-1 ring-inset ring-sky-400 text-white font-semibold'
                                : 'hover:bg-slate-900/60'
                            }`}
                          >
                            <td
                              className={`px-3 py-2 text-center font-mono font-bold whitespace-nowrap border-r border-slate-800/70 ${
                                isHighlighted ? 'text-sky-200' : 'text-amber-300'
                              }`}
                            >
                              {formatDtpRange(row[0], row[1])}
                            </td>
                            <td
                              className={`px-3 py-2 leading-snug ${
                                isHighlighted ? 'text-white' : 'text-slate-200'
                              }`}
                            >
                              {row[2]}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
};
