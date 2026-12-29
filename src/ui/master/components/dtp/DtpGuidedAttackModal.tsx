import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Calculator, Swords, X } from 'lucide-react';
import type { Entity } from '../../../../types/entity';
import { inferDefaultAttackType } from '../../../../modules/dtp/dtpCalculator';
import { getEffectiveDtpStats } from '../../../../modules/dtp/statusModifiers';
import { useGameStore } from '../../../../stores/useGameStore';
import { useUIStore } from '../../../../stores/useUIStore';

export type GuidedAttackBonusStat = 'BO' | 'BL' | 'BM';

export const DEFAULT_GUIDED_BONUS_LABELS: readonly [string, string, string] = [
  'Bonus 1',
  'Bonus 2',
  'Bonus 3'
];

/**
 * Sugiere el tipo de ataque por defecto (BO / BL / BM) para el atacante,
 * usando la misma heurística que DtpCalculatorPanel y cayendo a BL si BO es 0.
 */
export function inferGuidedAttackBonusStat(dtp?: Entity['dtp']): GuidedAttackBonusStat {
  if (!dtp) return 'BO';
  const raw =
    dtp.defaultAttackType ||
    inferDefaultAttackType(dtp.actions, { BO: dtp.BO, BL: dtp.BL, BM: dtp.BM });
  if (raw === 'wsd') {
    if ((dtp.BM ?? 0) > 0) return 'BM';
    if ((dtp.BL ?? 0) > 0) return 'BL';
    return 'BO';
  }
  if (raw === 'wat4') {
    return 'BL';
  }
  if ((dtp.BO ?? 0) <= 0) {
    if ((dtp.BL ?? 0) > 0) return 'BL';
    if ((dtp.BM ?? 0) > 0) return 'BM';
  }
  return 'BO';
}

/**
 * Devuelve la defensa efectiva del objetivo para el tipo de ataque seleccionado:
 * BM usa BDM efectiva; BO y BL usan BD efectiva.
 */
export function computeGuidedAttackDefense(
  defender: Entity,
  bonusStat: GuidedAttackBonusStat
): { label: 'BD' | 'BDM'; value: number } {
  const eff = getEffectiveDtpStats(defender);
  if (bonusStat === 'BM') {
    return {
      label: 'BDM',
      value: eff ? eff.effective.BDM : defender.dtp?.BDM ?? 0
    };
  }
  return {
    label: 'BD',
    value: eff ? eff.effective.BD : defender.dtp?.BD ?? 0
  };
}

/**
 * Calcula la suma de bonus de ataque y defensa, los totales mostrados y los valores
 * a precargar en B2 (`extraBonusForPrefill`) y P2 (`extraDefenseForPrefill`) de la calculadora.
 */
export function computeGuidedAttackSummary(params: {
  baseValue: number;
  originalBaseValue: number;
  bonuses: readonly number[];
  defenseBase?: number;
  originalDefenseBase?: number;
  defenseBonuses?: readonly number[];
}): {
  bonusSum: number;
  total: number;
  extraBonusForPrefill: number;
  defenseBonusSum: number;
  defenseTotal: number;
  extraDefenseForPrefill: number;
} {
  const safeBase = Number.isFinite(params.baseValue) ? params.baseValue : 0;
  const safeOriginal = Number.isFinite(params.originalBaseValue) ? params.originalBaseValue : 0;
  const bonusSum = params.bonuses.reduce(
    (acc, n) => acc + (Number.isFinite(n) ? n : 0),
    0
  );
  const total = safeBase + bonusSum;
  const extraBonusForPrefill = bonusSum + (safeBase - safeOriginal);

  const safeDefBase =
    typeof params.defenseBase === 'number' && Number.isFinite(params.defenseBase)
      ? params.defenseBase
      : 0;
  const safeOrigDefBase =
    typeof params.originalDefenseBase === 'number' && Number.isFinite(params.originalDefenseBase)
      ? params.originalDefenseBase
      : safeDefBase;
  const defenseBonusSum = (params.defenseBonuses ?? []).reduce(
    (acc, n) => acc + (Number.isFinite(n) ? n : 0),
    0
  );
  const defenseTotal = safeDefBase + defenseBonusSum;
  const extraDefenseForPrefill = defenseBonusSum + (safeDefBase - safeOrigDefBase);

  return {
    bonusSum,
    total,
    extraBonusForPrefill,
    defenseBonusSum,
    defenseTotal,
    extraDefenseForPrefill
  };
}

function getTokenInitials(name: string): string {
  const parts = (name || '?').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function parseIntOrZero(val: string): number {
  if (val.trim() === '') return 0;
  const n = parseInt(val, 10);
  return Number.isFinite(n) ? n : 0;
}

export const DtpGuidedAttackModal: React.FC = () => {
  const pair = useUIStore((s) => s.dtpGuidedAttackPair);
  const closeDtpGuidedAttack = useUIStore((s) => s.closeDtpGuidedAttack);
  const openDtpCombatPairInModal = useUIStore((s) => s.openDtpCombatPairInModal);
  const entities = useGameStore((s) => s.game.entities);

  const attacker = useMemo(
    () => (pair ? entities.find((e) => e.id === pair.attackerId) || null : null),
    [entities, pair]
  );
  const defender = useMemo(
    () => (pair ? entities.find((e) => e.id === pair.defenderId) || null : null),
    [entities, pair]
  );

  // Si falta cualquiera de los tokens o alguno no tiene ficha DTP, abrir directamente la calculadora grande
  useEffect(() => {
    if (!pair) return;
    if (!attacker || !defender || !attacker.dtp || !defender.dtp) {
      closeDtpGuidedAttack();
      if (attacker && defender) {
        openDtpCombatPairInModal(attacker.id, defender.id);
      }
    }
  }, [pair, attacker, defender, closeDtpGuidedAttack, openDtpCombatPairInModal]);

  const attackerEffective = useMemo(
    () => (attacker ? getEffectiveDtpStats(attacker) : null),
    [attacker]
  );

  const [bonusStat, setBonusStat] = useState<GuidedAttackBonusStat>('BO');
  const [baseInput, setBaseInput] = useState<string>('0');
  const [defenseBaseInput, setDefenseBaseInput] = useState<string>('0');
  const [bonuses, setBonuses] = useState<[string, string, string]>(['', '', '']);
  const [bonusLabels, setBonusLabels] = useState<[string, string, string]>([
    ...DEFAULT_GUIDED_BONUS_LABELS
  ]);
  const [defenseBonuses, setDefenseBonuses] = useState<[string, string, string]>(['', '', '']);
  const [defenseBonusLabels, setDefenseBonusLabels] = useState<[string, string, string]>([
    ...DEFAULT_GUIDED_BONUS_LABELS
  ]);

  const getOriginalBaseForStat = (stat: GuidedAttackBonusStat): number => {
    if (!attacker?.dtp) return 0;
    if (attackerEffective) {
      return stat === 'BM'
        ? attackerEffective.effective.BM
        : stat === 'BL'
        ? attackerEffective.effective.BL
        : attackerEffective.effective.BO;
    }
    return stat === 'BM'
      ? attacker.dtp.BM
      : stat === 'BL'
      ? attacker.dtp.BL
      : attacker.dtp.BO;
  };

  // Inicializar valores cuando se abre un nuevo par atacante -> objetivo
  useEffect(() => {
    if (!pair || !attacker?.dtp || !defender?.dtp) return;
    const defaultStat = inferGuidedAttackBonusStat(attacker.dtp);
    const eff = getEffectiveDtpStats(attacker);
    const orig = eff
      ? defaultStat === 'BM'
        ? eff.effective.BM
        : defaultStat === 'BL'
        ? eff.effective.BL
        : eff.effective.BO
      : defaultStat === 'BM'
      ? attacker.dtp.BM
      : defaultStat === 'BL'
      ? attacker.dtp.BL
      : attacker.dtp.BO;
    const origDef = computeGuidedAttackDefense(defender, defaultStat).value;
    setBonusStat(defaultStat);
    setBaseInput(String(orig));
    setDefenseBaseInput(String(origDef));
    setBonuses(['', '', '']);
    setBonusLabels([...DEFAULT_GUIDED_BONUS_LABELS]);
    setDefenseBonuses(['', '', '']);
    setDefenseBonusLabels([...DEFAULT_GUIDED_BONUS_LABELS]);
  }, [pair?.attackerId, pair?.defenderId]);

  // Esc para cerrar / cancelar sin abrir el panel izquierdo
  useEffect(() => {
    if (!pair) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeDtpGuidedAttack();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [pair, closeDtpGuidedAttack]);

  if (!pair || !attacker || !defender || !attacker.dtp || !defender.dtp) {
    return null;
  }

  const originalBase = getOriginalBaseForStat(bonusStat);
  const currentBase = parseIntOrZero(baseInput);
  const currentDefenseBase = parseIntOrZero(defenseBaseInput);
  const numericBonuses = bonuses.map(parseIntOrZero);
  const numericDefenseBonuses = defenseBonuses.map(parseIntOrZero);
  const defense = computeGuidedAttackDefense(defender, bonusStat);
  const summary = computeGuidedAttackSummary({
    baseValue: currentBase,
    originalBaseValue: originalBase,
    bonuses: numericBonuses,
    defenseBase: currentDefenseBase,
    originalDefenseBase: defense.value,
    defenseBonuses: numericDefenseBonuses
  });

  const handleSelectStat = (nextStat: GuidedAttackBonusStat) => {
    setBonusStat(nextStat);
    setBaseInput(String(getOriginalBaseForStat(nextStat)));
    setDefenseBaseInput(String(computeGuidedAttackDefense(defender, nextStat).value));
  };

  const handleGoToCalculator = () => {
    const attId = attacker.id;
    const defId = defender.id;
    openDtpCombatPairInModal(attId, defId, {
      bonusStat,
      extraBonus: summary.extraBonusForPrefill,
      extraDefense: summary.extraDefenseForPrefill
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3"
      role="dialog"
      aria-modal="true"
      aria-label="Ataque guiado"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closeDtpGuidedAttack();
        }
      }}
    >
      <div className="w-[340px] max-w-[94vw] rounded-xl bg-slate-900 border border-slate-700 shadow-2xl text-slate-100 overflow-hidden">
        {/* a) Cabecera "Ataque" + pasos */}
        <div className="px-4 py-3 bg-slate-950/90 border-b border-slate-800">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Swords className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-bold text-white">Ataque</h3>
            </div>
            <button
              type="button"
              onClick={closeDtpGuidedAttack}
              aria-label="Cerrar"
              className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="mt-1 text-[11px] font-medium text-slate-400">
            <span className="text-emerald-400">Objetivo ✓</span>
            <span className="mx-1.5 text-slate-600">·</span>
            <span className="text-sky-300 font-semibold">Bonus</span>
            <span className="mx-1.5 text-slate-600">·</span>
            <span>Calculadora</span>
          </div>
        </div>

        <div className="p-4 space-y-3.5">
          {/* b) Fila Atacante -> Objetivo */}
          <div className="flex items-center justify-between gap-2 bg-slate-950/70 border border-slate-800 rounded-lg px-2.5 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-full bg-emerald-900/80 border border-emerald-500/50 text-emerald-200 text-[11px] font-bold flex items-center justify-center shrink-0">
                {getTokenInitials(attacker.name)}
              </span>
              <span className="text-xs font-semibold text-white truncate" title={attacker.name}>
                {attacker.name}
              </span>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-500 shrink-0" />
            <div className="flex items-center gap-2 min-w-0 justify-end">
              <span className="text-xs font-semibold text-rose-200 truncate" title={defender.name}>
                {defender.name}
              </span>
              <span className="w-7 h-7 rounded-full bg-rose-900/80 border border-rose-500/50 text-rose-200 text-[11px] font-bold flex items-center justify-center shrink-0">
                {getTokenInitials(defender.name)}
              </span>
            </div>
          </div>

          {/* c) Selector BO / BL / BM */}
          <div>
            <div className="grid grid-cols-3 gap-1.5">
              {(['BO', 'BL', 'BM'] as const).map((stat) => {
                const active = bonusStat === stat;
                return (
                  <button
                    key={stat}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleSelectStat(stat)}
                    className={`py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                      active
                        ? stat === 'BM'
                          ? 'bg-purple-600 border-purple-400 text-white'
                          : 'bg-emerald-600 border-emerald-400 text-white'
                        : 'bg-slate-950 border-slate-700 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {stat}
                  </button>
                );
              })}
            </div>
          </div>

          {/* d) Campo base (BO base / BL base / BM base) */}
          <div>
            <div className="flex items-baseline justify-between gap-2 mb-1">
              <label
                htmlFor="guided-attack-base"
                className="text-xs font-semibold text-slate-200"
              >
                {bonusStat} base
              </label>
              <span className="text-[10px] text-slate-400 truncate">
                (de la ficha de {attacker.name})
              </span>
            </div>
            <input
              id="guided-attack-base"
              type="number"
              value={baseInput}
              onChange={(e) => setBaseInput(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm font-mono font-bold text-white text-center focus:outline-none focus:border-sky-500"
            />
          </div>

          {/* e) Bonus (opcional): 3 cuadros numéricos + etiqueta editable */}
          <div>
            <div className="text-xs font-semibold text-slate-300 mb-1.5">
              Bonus (opcional)
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="space-y-1">
                  <input
                    type="number"
                    placeholder="0"
                    aria-label={bonusLabels[idx] || `Bonus ${idx + 1}`}
                    value={bonuses[idx]}
                    onChange={(e) => {
                      const next: [string, string, string] = [...bonuses];
                      next[idx] = e.target.value;
                      setBonuses(next);
                    }}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-1.5 py-1.5 text-sm font-mono text-white text-center focus:outline-none focus:border-sky-500 placeholder:text-slate-600"
                  />
                  <input
                    type="text"
                    value={bonusLabels[idx]}
                    aria-label={`Etiqueta bonus ${idx + 1}`}
                    onChange={(e) => {
                      const next: [string, string, string] = [...bonusLabels];
                      next[idx] = e.target.value;
                      setBonusLabels(next);
                    }}
                    className="w-full bg-transparent border-b border-slate-800 focus:border-slate-600 px-1 py-0.5 text-[10px] text-slate-400 text-center focus:outline-none focus:text-slate-200"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* e2) Bonus de defensa (opcional): 3 cuadros numéricos + etiqueta editable */}
          <div>
            <div className="text-xs font-semibold text-rose-300/90 mb-1.5">
              Bonus de defensa (opcional)
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="space-y-1">
                  <input
                    type="number"
                    placeholder="0"
                    aria-label={defenseBonusLabels[idx] || `Defensa ${idx + 1}`}
                    value={defenseBonuses[idx]}
                    onChange={(e) => {
                      const next: [string, string, string] = [...defenseBonuses];
                      next[idx] = e.target.value;
                      setDefenseBonuses(next);
                    }}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-1.5 py-1.5 text-sm font-mono text-white text-center focus:outline-none focus:border-rose-500 placeholder:text-slate-600"
                  />
                  <input
                    type="text"
                    value={defenseBonusLabels[idx]}
                    aria-label={`Etiqueta defensa ${idx + 1}`}
                    onChange={(e) => {
                      const next: [string, string, string] = [...defenseBonusLabels];
                      next[idx] = e.target.value;
                      setDefenseBonusLabels(next);
                    }}
                    className="w-full bg-transparent border-b border-slate-800 focus:border-slate-600 px-1 py-0.5 text-[10px] text-slate-400 text-center focus:outline-none focus:text-slate-200"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* e3) Campo BD base / BDM base editable del objetivo */}
          <div>
            <div className="flex items-baseline justify-between gap-2 mb-1">
              <label
                htmlFor="guided-attack-defense-base"
                className="text-xs font-semibold text-rose-200"
              >
                {defense.label} base
              </label>
              <span className="text-[10px] text-slate-400 truncate">
                (de la ficha de {defender.name})
              </span>
            </div>
            <input
              id="guided-attack-defense-base"
              type="number"
              value={defenseBaseInput}
              onChange={(e) => setDefenseBaseInput(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm font-mono font-bold text-white text-center focus:outline-none focus:border-rose-500"
            />
          </div>

          {/* f) Línea de total + BD/BDM del objetivo */}
          <div className="flex items-center justify-between gap-2 bg-slate-950/90 border border-slate-700/80 rounded-lg px-3 py-2">
            <span className="text-xs text-slate-300">
              Total · {defense.label} del objetivo{' '}
              <strong className="font-mono text-rose-300">{summary.defenseTotal}</strong>
            </span>
            <span className="text-base font-mono font-bold text-emerald-300">
              {summary.total >= 0 ? `+${summary.total}` : summary.total}
            </span>
          </div>

          {/* g) Botones Cancelar e Ir a la calculadora */}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={closeDtpGuidedAttack}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleGoToCalculator}
              className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors shadow cursor-pointer"
            >
              <Calculator className="w-3.5 h-3.5" />
              <span>Ir a la calculadora</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
