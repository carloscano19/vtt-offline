import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, X } from 'lucide-react';
import type { Entity, TokenDtpStats, TokenSide } from '../../../../types/entity';
import {
  ARMOR_NAMES,
  BESTIARY_LEVEL_PRESETS,
  DTP_BE_OPTIONS,
  DTP_BI_OPTIONS,
  DtpArmorKey,
  DtpAttackTableKey,
  DtpMonster,
  INITIAL_BESTIARY,
  TABLE_META
} from '../../../../modules/dtp/dtpTables';
import { getCachedBestiary, loadBestiary } from '../../../../modules/dtp/bestiaryService';
import { interpolateMonsterStats } from '../../../../modules/dtp/dtpCalculator';
import {
  formatMonsterPvOriginHint,
  getBestiaryLevelLabel,
  getManualStatOverridesForMonster,
  normalizeDtpBeOption,
  normalizeDtpBiOption,
  recalculateTokenDtpForMonsterLevel
} from '../../../../modules/dtp/tokenDtpHelpers';
import {
  formatSignedModifier,
  getEffectiveDtpStats
} from '../../../../modules/dtp/statusModifiers';
import { useGameStore } from '../../../../stores/useGameStore';
import { useUIStore } from '../../../../stores/useUIStore';

interface DtpTokenSheetEditorProps {
  entity: Entity;
  onClose: () => void;
  bestiaryMonsters?: readonly DtpMonster[];
  /** Opcional: callback personalizado al guardar (p. ej. para editar una plantilla sin tocar el tablero). */
  onSaveDtp?: (patch: Partial<TokenDtpStats>) => void;
  /** Opcional: ocultar el selector de bando (en plantillas de PJ siempre es 'jugador'). */
  hideSideSelector?: boolean;
  /** Opcional: ocultar la cabecera interna del formulario cuando vive dentro de un modal. */
  hideHeader?: boolean;
  /** Opcional: ocultar los botones Cancelar/Guardar internos cuando el modal padre controla el envío. */
  hideFooterButtons?: boolean;
  /** Opcional: id HTML del <form> para enlazar un botón submit externo. */
  formId?: string;
}

const ARMOR_KEYS: DtpArmorKey[] = ['sa', 'cuero', 'cueroEnd', 'cmalla', 'coraza', 'pdur'];
const ATTACK_KEYS: DtpAttackTableKey[] = ['wat1', 'wat2', 'wat3', 'wat4', 'wat5', 'wat6', 'wat7', 'wat8', 'wsd'];

export function parseMovementBudgetInput(val: string): number | undefined {
  if (val.trim() === '') return undefined;
  const n = parseInt(val, 10);
  if (!Number.isFinite(n)) return undefined;
  return Math.max(0, Math.min(99, n));
}

export const DtpTokenSheetEditor: React.FC<DtpTokenSheetEditorProps> = ({
  entity,
  onClose,
  bestiaryMonsters,
  onSaveDtp,
  hideSideSelector = false,
  hideHeader = false,
  hideFooterButtons = false,
  formId
}) => {
  const patchTokenDtp = useGameStore((s) => s.patchTokenDtp);
  const updateEntity = useGameStore((s) => s.updateEntity);
  const setTokenBestiaryLevel = useGameStore((s) => s.setTokenBestiaryLevel);
  const addToast = useUIStore((s) => s.addToast);
  const existing = entity.dtp;
  const isPj = entity.side === 'jugador';

  const [loadedMonsters, setLoadedMonsters] = useState<readonly DtpMonster[]>(
    () => bestiaryMonsters || getCachedBestiary()?.monsters || INITIAL_BESTIARY
  );

  useEffect(() => {
    if (bestiaryMonsters && bestiaryMonsters.length > 0) {
      setLoadedMonsters(bestiaryMonsters);
    }
  }, [bestiaryMonsters]);

  useEffect(() => {
    if (!existing?.monsterId) return;
    if (loadedMonsters.some((m) => m.id === existing.monsterId)) return;
    let cancelled = false;
    loadBestiary()
      .then((res) => {
        if (!cancelled && res.monsters.length > 0) {
          setLoadedMonsters(res.monsters);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [existing?.monsterId, loadedMonsters]);

  const linkedMonster = useMemo<DtpMonster | null>(() => {
    if (!existing?.monsterId) return null;
    return loadedMonsters.find((m) => m.id === existing.monsterId) || null;
  }, [existing?.monsterId, loadedMonsters]);

  const currentLevelRatio = existing?.levelRatio ?? 0.4;
  const [selectedLevelRatio, setSelectedLevelRatio] = useState<number>(currentLevelRatio);
  const [manualOverrideWarning, setManualOverrideWarning] = useState<string[] | null>(null);

  useEffect(() => {
    setSelectedLevelRatio(existing?.levelRatio ?? 0.4);
    setManualOverrideWarning(null);
  }, [entity.id, existing?.levelRatio]);

  useEffect(() => {
    setMovementBudget(
      typeof entity.movementBudget === 'number' && Number.isFinite(entity.movementBudget)
        ? String(entity.movementBudget)
        : ''
    );
  }, [entity.id, entity.movementBudget]);

  // No inventar valores cuando el token aún no tiene ficha
  const [pvCurrent, setPvCurrent] = useState(existing ? String(existing.pvCurrent) : '');
  const [pvMax, setPvMax] = useState(existing ? String(existing.pvMax) : '');
  const [ppCurrent, setPpCurrent] = useState(
    existing && existing.ppCurrent !== undefined ? String(existing.ppCurrent) : ''
  );
  const [ppMax, setPpMax] = useState(
    existing && existing.ppMax !== undefined ? String(existing.ppMax) : ''
  );
  const [arrows, setArrows] = useState(
    existing && existing.arrows !== undefined ? String(existing.arrows) : ''
  );
  const [coins, setCoins] = useState(
    existing && existing.coins !== undefined ? String(existing.coins) : ''
  );
  const [BO, setBO] = useState(existing ? String(existing.BO) : '');
  const [BD, setBD] = useState(existing ? String(existing.BD) : '');
  const [BL, setBL] = useState(existing ? String(existing.BL) : '');
  const [BM, setBM] = useState(existing ? String(existing.BM) : '');
  const [BDM, setBDM] = useState(existing ? String(existing.BDM) : '');
  const [MM, setMM] = useState(existing ? String(existing.MM) : '');
  const [INI, setINI] = useState(existing ? String(existing.INI) : '');
  const [BA, setBA] = useState(
    existing && existing.BA !== undefined ? String(existing.BA) : ''
  );
  const [movementBudget, setMovementBudget] = useState(
    typeof entity.movementBudget === 'number' && Number.isFinite(entity.movementBudget)
      ? String(entity.movementBudget)
      : ''
  );
  const [BE, setBE] = useState<string>(() => normalizeDtpBeOption(existing?.BE) || '-');
  const [BI, setBI] = useState<string>(() => normalizeDtpBiOption(existing?.BI) || '-');
  const [armor, setArmor] = useState<DtpArmorKey>(existing?.armor || 'cuero');
  const [defaultAttackType, setDefaultAttackType] = useState<DtpAttackTableKey>(
    existing?.defaultAttackType || 'wat1'
  );
  const [notes, setNotes] = useState(existing?.notes || '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const levelPreview = useMemo(() => {
    if (!linkedMonster || !existing) return null;
    return recalculateTokenDtpForMonsterLevel(linkedMonster, existing, selectedLevelRatio).dtp;
  }, [linkedMonster, existing, selectedLevelRatio]);

  const effectiveStats = useMemo(() => getEffectiveDtpStats(entity), [entity]);

  const parseOptInt = (val: string): number | null => {
    if (val.trim() === '') return null;
    const n = parseInt(val, 10);
    return Number.isFinite(n) ? n : null;
  };

  const applyBestiaryLevel = (forceOverwrite: boolean) => {
    if (!linkedMonster || !existing) return;

    if (!forceOverwrite) {
      const formStats = {
        levelRatio: existing.levelRatio,
        pvMax: parseOptInt(pvMax) ?? existing.pvMax,
        BO: parseOptInt(BO) ?? existing.BO,
        BD: parseOptInt(BD) ?? existing.BD,
        BL: parseOptInt(BL) ?? existing.BL,
        BM: parseOptInt(BM) ?? existing.BM,
        BDM: parseOptInt(BDM) ?? existing.BDM,
        MM: parseOptInt(MM) ?? existing.MM,
        INI: parseOptInt(INI) ?? existing.INI
      };
      const modifiedStored = getManualStatOverridesForMonster(
        linkedMonster,
        existing,
        entity.movementBudget
      );
      const modifiedForm = getManualStatOverridesForMonster(
        linkedMonster,
        formStats,
        parseMovementBudgetInput(movementBudget)
      );
      const allModified = Array.from(new Set([...modifiedStored, ...modifiedForm]));
      if (allModified.length > 0) {
        setManualOverrideWarning(allModified);
        return;
      }
    }

    const previewRes = recalculateTokenDtpForMonsterLevel(linkedMonster, existing, selectedLevelRatio);
    const preview = previewRes.dtp;
    setTokenBestiaryLevel(entity.id, linkedMonster, selectedLevelRatio);
    setPvCurrent(String(preview.pvCurrent));
    setPvMax(String(preview.pvMax));
    setBO(String(preview.BO));
    setBD(String(preview.BD));
    setBL(String(preview.BL));
    setBM(String(preview.BM));
    setBDM(String(preview.BDM));
    setMM(String(preview.MM));
    setINI(String(preview.INI));
    if (previewRes.movementSquares !== null && previewRes.movementSquares >= 0) {
      setMovementBudget(String(previewRes.movementSquares));
    }
    setManualOverrideWarning(null);
    addToast(
      `Nivel de ${entity.name || linkedMonster.name}: ${getBestiaryLevelLabel(selectedLevelRatio)} (Ctrl+Z para deshacer)`,
      'info',
      2500
    );
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();

    const parsedPvMax = parseOptInt(pvMax);
    const parsedPvCur = parseOptInt(pvCurrent);

    // Exigir al menos los PV máximos reales (sin inventar 100)
    const effectivePvMax = parsedPvMax ?? (parsedPvCur !== null && parsedPvCur >= 1 ? parsedPvCur : null);
    if (effectivePvMax === null || effectivePvMax < 1) {
      setErrorMsg('Introduce al menos la Vida máxima (PV ≥ 1).');
      return;
    }

    const nextPvMax = Math.max(1, effectivePvMax);
    const nextPvCur =
      parsedPvCur !== null ? Math.max(0, Math.min(nextPvMax, parsedPvCur)) : nextPvMax;

    const parsedPpMax = parseOptInt(ppMax);
    const parsedPpCur = parseOptInt(ppCurrent);
    const hasPp = parsedPpMax !== null || parsedPpCur !== null;
    const nextPpMax = Math.max(0, parsedPpMax ?? parsedPpCur ?? 0);
    const nextPpCur = parsedPpCur !== null ? Math.max(0, parsedPpCur) : nextPpMax;

    const parsedArrows = parseOptInt(arrows);
    const parsedCoins = parseOptInt(coins);

    setErrorMsg(null);
    const trimmedNotes = notes.trim();
    const dtpPatch: Partial<TokenDtpStats> = {
      pvCurrent: nextPvCur,
      pvMax: nextPvMax,
      ...(hasPp || (isPj && existing?.ppMax !== undefined)
        ? { ppCurrent: nextPpCur, ppMax: nextPpMax }
        : {}),
      ...(isPj
        ? {
            arrows: parsedArrows !== null ? Math.max(0, parsedArrows) : undefined,
            coins: parsedCoins !== null ? Math.max(0, parsedCoins) : undefined
          }
        : {}),
      BO: parseOptInt(BO) ?? 0,
      BD: parseOptInt(BD) ?? 0,
      BL: parseOptInt(BL) ?? 0,
      BM: parseOptInt(BM) ?? 0,
      BDM: parseOptInt(BDM) ?? 0,
      MM: parseOptInt(MM) ?? 0,
      INI: parseOptInt(INI) ?? 0,
      BA: parseOptInt(BA) ?? undefined,
      BE: normalizeDtpBeOption(BE),
      BI: normalizeDtpBiOption(BI),
      armor,
      defaultAttackType,
      notes: trimmedNotes.length > 0 ? trimmedNotes : undefined
    };

    if (onSaveDtp) {
      onSaveDtp(dtpPatch);
    } else {
      patchTokenDtp(entity.id, dtpPatch, {
        updateMovementBudget: true,
        movementBudget: parseMovementBudgetInput(movementBudget)
      });
      onClose();
    }
  };

  return (
    <form
      id={formId}
      onSubmit={handleSave}
      className={
        hideHeader
          ? 'space-y-2 text-[11px]'
          : 'mt-2 p-2.5 rounded-lg bg-slate-950/90 border border-sky-500/40 space-y-2 text-[11px]'
      }
      onClick={(e) => e.stopPropagation()}
    >
      {!hideHeader && (
        <div className="flex items-center justify-between text-sky-300 font-semibold pb-1 border-b border-slate-800">
          <span>{existing ? 'Editar ficha' : 'Rellenar ficha'} · {entity.name}</span>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white p-0.5 rounded cursor-pointer"
            title="Cancelar"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Selector rápido de bando bien visible */}
      {!hideSideSelector && (
      <div className="space-y-1">
        <span className="block text-[10px] text-slate-400 font-semibold uppercase tracking-wider">
          Bando
        </span>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              { value: 'jugador', label: 'Jugador', activeCls: 'bg-emerald-700/80 border-emerald-400 text-white' },
              { value: 'enemigo', label: 'Enemigo', activeCls: 'bg-rose-700/80 border-rose-400 text-white' },
              { value: 'neutral', label: 'Neutral', activeCls: 'bg-amber-700/80 border-amber-400 text-white' }
            ] as const
          ).map((opt) => {
            const currentSide: TokenSide =
              entity.side === 'jugador' || (entity.side as string) === 'pj'
                ? 'jugador'
                : entity.side === 'enemigo'
                  ? 'enemigo'
                  : 'neutral';
            const active = currentSide === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => updateEntity(entity.id, { side: opt.value })}
                className={`py-1 px-1.5 rounded border text-[10px] font-bold transition-colors cursor-pointer ${
                  active
                    ? opt.activeCls
                    : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>
      )}

      {/* Cambio rápido de nivel del bestiario en pleno combate */}
      {linkedMonster && levelPreview && (
        <div className="bg-slate-900/90 border border-amber-500/40 rounded-lg p-2 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-amber-300">
              Nivel · {getBestiaryLevelLabel(selectedLevelRatio)}
            </span>
            <span className="text-[10px] font-mono text-slate-300">
              {Math.round(selectedLevelRatio * 100)}%
            </span>
          </div>

          <input
            type="range"
            aria-label="Nivel"
            min={0}
            max={1}
            step={0.05}
            value={selectedLevelRatio}
            onChange={(e) => {
              setSelectedLevelRatio(parseFloat(e.target.value));
              setManualOverrideWarning(null);
            }}
            className="w-full accent-amber-400 cursor-pointer"
          />

          <div className="grid grid-cols-3 gap-1">
            {BESTIARY_LEVEL_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setSelectedLevelRatio(p.factor);
                  setManualOverrideWarning(null);
                }}
                className={`py-1 px-1 rounded text-[10px] font-semibold transition-colors cursor-pointer truncate ${
                  Math.abs(selectedLevelRatio - p.factor) < 0.03
                    ? 'bg-amber-600 text-white'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                }`}
                title={p.label}
              >
                {p.shortLabel}
              </button>
            ))}
          </div>

          {/* Vista previa de nuevos stats y PV conservando el daño recibido */}
          <div className="grid grid-cols-4 gap-1 text-center font-mono text-[10px]">
            <div className="bg-slate-950/90 border border-slate-800 rounded py-1 px-0.5">
              <div className="text-[9px] text-emerald-300 font-sans">BO</div>
              <div className="font-bold text-white">{levelPreview.BO}</div>
            </div>
            <div className="bg-slate-950/90 border border-slate-800 rounded py-1 px-0.5">
              <div className="text-[9px] text-rose-300 font-sans">BD</div>
              <div className="font-bold text-white">{levelPreview.BD}</div>
            </div>
            <div className="bg-slate-950/90 border border-slate-800 rounded py-1 px-0.5">
              <div className="text-[9px] text-emerald-300 font-sans">BL</div>
              <div className="font-bold text-white">{levelPreview.BL}</div>
            </div>
            <div className="bg-slate-950/90 border border-slate-800 rounded py-1 px-0.5">
              <div className="text-[9px] text-purple-300 font-sans">BM</div>
              <div className="font-bold text-white">{levelPreview.BM}</div>
            </div>
            <div className="bg-slate-950/90 border border-slate-800 rounded py-1 px-0.5">
              <div className="text-[9px] text-rose-300 font-sans">BDM</div>
              <div className="font-bold text-white">{levelPreview.BDM}</div>
            </div>
            <div className="bg-slate-950/90 border border-slate-800 rounded py-1 px-0.5">
              <div className="text-[9px] text-amber-300 font-sans">MM</div>
              <div className="font-bold text-white">{levelPreview.MM}</div>
            </div>
            <div className="col-span-2 bg-rose-950/50 border border-rose-700/50 rounded py-1 px-1">
              <div className="text-[9px] text-rose-300 font-sans">PV (conserva daño)</div>
              <div className="font-bold text-white">
                {levelPreview.pvCurrent} / {levelPreview.pvMax}
              </div>
            </div>
          </div>

          {levelPreview.resistanceLabel && (
            <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-amber-200/90 px-0.5">
              <span>⚔️ {levelPreview.resistanceLabel}</span>
              <span className="text-slate-400 font-mono">
                ({formatMonsterPvOriginHint(interpolateMonsterStats(linkedMonster, selectedLevelRatio))})
              </span>
            </div>
          )}

          {manualOverrideWarning ? (
            <div className="rounded bg-amber-950/80 border border-amber-500/70 p-2 space-y-1.5 text-[10px] text-amber-100">
              <div className="flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Hay estadísticas cambiadas a mano ({manualOverrideWarning.join(', ')}). Si aplicas el nuevo nivel se sobrescribirán (conservando el daño recibido). ¿Seguro?
                </span>
              </div>
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setManualOverrideWarning(null)}
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => applyBestiaryLevel(true)}
                  className="px-2 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-semibold cursor-pointer"
                >
                  Sobrescribir y aplicar
                </button>
              </div>
            </div>
          ) : (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => applyBestiaryLevel(false)}
                className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-semibold text-[11px] cursor-pointer"
              >
                Aplicar nivel
              </button>
            </div>
          )}
        </div>
      )}

      {/* Vida (PV) y Poder (PP) */}
      <div className="grid grid-cols-2 gap-1.5">
        <div>
          <label className="block text-[10px] text-rose-300 font-semibold mb-0.5">
            Vida (PV) actual / máx
          </label>
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={0}
              placeholder="Actual"
              value={pvCurrent}
              onChange={(e) => {
                setPvCurrent(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500 placeholder:text-slate-600"
            />
            <span className="text-slate-500">/</span>
            <input
              type="number"
              min={1}
              placeholder="Máx"
              value={pvMax}
              onChange={(e) => {
                setPvMax(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500 placeholder:text-slate-600"
            />
          </div>
        </div>
        <div>
          <label className="block text-[10px] text-sky-300 font-semibold mb-0.5">
            Poder (PP) actual / máx
          </label>
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={0}
              placeholder="Actual"
              value={ppCurrent}
              onChange={(e) => setPpCurrent(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500 placeholder:text-slate-600"
            />
            <span className="text-slate-500">/</span>
            <input
              type="number"
              min={0}
              placeholder="Máx"
              value={ppMax}
              onChange={(e) => setPpMax(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500 placeholder:text-slate-600"
            />
          </div>
        </div>
      </div>

      {/* Flechas y monedas opcionales (solo PJ) */}
      {isPj && (
        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <label className="block text-[10px] text-amber-300 font-semibold mb-0.5">
              🏹 Flechas (opcional)
            </label>
            <input
              type="number"
              min={0}
              placeholder="Sin definir"
              value={arrows}
              onChange={(e) => setArrows(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-amber-500 placeholder:text-slate-600"
            />
          </div>
          <div>
            <label className="block text-[10px] text-yellow-300 font-semibold mb-0.5">
              🪙 Monedas (opcional)
            </label>
            <input
              type="number"
              min={0}
              placeholder="Sin definir"
              value={coins}
              onChange={(e) => setCoins(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-yellow-500 placeholder:text-slate-600"
            />
          </div>
        </div>
      )}

      {/* Stats numéricos */}
      <div className="grid grid-cols-4 gap-1.5">
        {[
          { key: 'BO' as const, label: 'BO', val: BO, set: setBO, color: 'text-emerald-300' },
          { key: 'BD' as const, label: 'BD', val: BD, set: setBD, color: 'text-rose-300' },
          { key: 'BL' as const, label: 'BL', val: BL, set: setBL, color: 'text-emerald-300' },
          { key: 'BM' as const, label: 'BM', val: BM, set: setBM, color: 'text-purple-300' },
          { key: 'BDM' as const, label: 'BDM', val: BDM, set: setBDM, color: 'text-rose-300' },
          { key: 'MM' as const, label: 'MM', val: MM, set: setMM, color: 'text-amber-300', placeholder: '0' },
          { key: null, label: 'INI', val: INI, set: setINI, color: 'text-sky-300', placeholder: '0' },
          { key: null, label: 'BA (Astuta)', val: BA, set: setBA, color: 'text-teal-300', placeholder: '—' }
        ].map((f) => {
          const modDelta = f.key && effectiveStats ? effectiveStats.modifiers[f.key] : 0;
          const effVal = f.key && effectiveStats ? effectiveStats.effective[f.key] : null;
          return (
          <div key={f.label}>
            <label className={`block text-[10px] font-semibold mb-0.5 truncate ${f.color}`} title={f.label}>
              {f.label}
            </label>
            <input
              type="number"
              placeholder={'placeholder' in f ? f.placeholder : '0'}
              value={f.val}
              onChange={(e) => f.set(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500 placeholder:text-slate-600"
            />
            {modDelta !== 0 && effVal !== null && (
              <div
                className="text-[9px] font-mono text-amber-300 text-center mt-0.5 leading-tight"
                title={`Efectivo: ${effVal} (modificadores de estados)`}
              >
                Efectivo: {effVal} ({formatSignedModifier(modDelta)})
              </div>
            )}
          </div>
          );
        })}
      </div>
      {effectiveStats?.hasAnyModifier && (
        <p className="text-[10px] text-amber-300/90">
          Nota: los valores «Efectivo» incluyen modificadores de estados activos; al guardar solo se guarda el valor base.
        </p>
      )}

      {/* Movimiento (casillas/turno) — solo informativo, no limita ni crea movementState */}
      {!onSaveDtp && (
        <div>
          <label
            htmlFor={`dtp-movement-${entity.id}`}
            className="block text-[10px] text-sky-300 font-semibold mb-0.5"
          >
            Movimiento (casillas/turno)
          </label>
          <input
            id={`dtp-movement-${entity.id}`}
            type="number"
            min={0}
            max={99}
            placeholder="—"
            value={movementBudget}
            onChange={(e) => setMovementBudget(e.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500 placeholder:text-slate-600"
          />
        </div>
      )}

      {/* Bonificaciones sociales: BE (Elocuente) y BI (Intimidante) */}
      <div className="grid grid-cols-2 gap-1.5">
        <div>
          <label className="block text-[10px] text-cyan-300 font-semibold mb-0.5">
            BE (Elocuente)
          </label>
          <select
            aria-label="BE (Elocuente)"
            value={BE}
            onChange={(e) => setBE(e.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white text-[11px] focus:outline-none focus:border-cyan-500"
          >
            {DTP_BE_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[10px] text-orange-300 font-semibold mb-0.5">
            BI (Intimidante)
          </label>
          <select
            aria-label="BI (Intimidante)"
            value={BI}
            onChange={(e) => setBI(e.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white text-[11px] focus:outline-none focus:border-orange-500"
          >
            {DTP_BI_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Armadura y Ataque habitual */}
      <div className="grid grid-cols-2 gap-1.5">
        <div>
          <label className="block text-[10px] text-slate-400 mb-0.5">Armadura</label>
          <select
            value={armor}
            onChange={(e) => setArmor(e.target.value as DtpArmorKey)}
            className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white text-[11px] focus:outline-none focus:border-sky-500"
          >
            {ARMOR_KEYS.map((k) => (
              <option key={k} value={k}>
                {ARMOR_NAMES[k]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[10px] text-slate-400 mb-0.5">Ataque habitual</label>
          <select
            value={defaultAttackType}
            onChange={(e) => setDefaultAttackType(e.target.value as DtpAttackTableKey)}
            className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white text-[11px] focus:outline-none focus:border-sky-500"
          >
            {ATTACK_KEYS.map((k) => (
              <option key={k} value={k}>
                {TABLE_META[k].shortName}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Notas de ficha (opcional) */}
      <div>
        <label className="block text-[10px] text-slate-400 mb-0.5">Notas (opcional)</label>
        <textarea
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Habilidades, equipo o apuntes rápidos..."
          className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-white text-[11px] focus:outline-none focus:border-sky-500 placeholder:text-slate-600 resize-y"
        />
      </div>

      {errorMsg && (
        <div className="text-[10px] text-amber-300 bg-amber-950/50 border border-amber-600/40 rounded px-2 py-1">
          {errorMsg}
        </div>
      )}

      {!hideFooterButtons && (
        <div className="flex justify-end gap-1.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
          >
            <Check className="w-3 h-3" />
            <span>Guardar</span>
          </button>
        </div>
      )}
    </form>
  );
};
