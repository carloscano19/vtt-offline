import React, { useEffect, useMemo, useState } from 'react';
import { Heart, Minus, Plus, Sliders, Users } from 'lucide-react';
import { useGameStore } from '../../../../stores/useGameStore';
import { useUIStore } from '../../../../stores/useUIStore';
import { BESTIARY_LEVEL_PRESETS, INITIAL_BESTIARY, type DtpMonster } from '../../../../modules/dtp/dtpTables';
import { getCachedBestiary, loadBestiary } from '../../../../modules/dtp/bestiaryService';
import { getBestiaryLevelLabel } from '../../../../modules/dtp/tokenDtpHelpers';

/**
 * Barra compacta para acciones masivas sobre varios tokens seleccionados a la vez:
 * - Quitar PV / Curar (cuando hay 2+ tokens seleccionados).
 * - Cambiar nivel del bestiario (cuando hay 2+ tokens vinculados al bestiario seleccionados).
 * Ignora sin error tokens sin ficha/vínculo y registra una única entrada en el historial (Ctrl+Z).
 */
export const BulkTokenPvBar: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const entities = useGameStore((s) => s.game.entities);
  const adjustTokensPvBatch = useGameStore((s) => s.adjustTokensPvBatch);
  const setTokensBestiaryLevelBatch = useGameStore((s) => s.setTokensBestiaryLevelBatch);
  const selectedEntityIds = useUIStore((s) => s.selectedEntityIds);
  const addToast = useUIStore((s) => s.addToast);

  const [amountStr, setAmountStr] = useState('5');
  const [selectedLevelRatio, setSelectedLevelRatio] = useState<number>(0.4);
  const [bestiaryMonsters, setBestiaryMonsters] = useState<readonly DtpMonster[]>(
    () => getCachedBestiary()?.monsters ?? INITIAL_BESTIARY
  );

  const { selectedTokens, tokensWithPv, linkedBestiaryTokens } = useMemo(() => {
    if (selectedEntityIds.length < 2) {
      return { selectedTokens: [], tokensWithPv: [], linkedBestiaryTokens: [] };
    }
    const idSet = new Set(selectedEntityIds);
    const tokens = entities.filter((e) => e.type === 'token' && idSet.has(e.id));
    const withPv = tokens.filter(
      (t) => Boolean(t.dtp) && Number.isFinite(t.dtp!.pvMax) && t.dtp!.pvMax > 0
    );
    const linked = tokens.filter((t) => Boolean(t.dtp?.monsterId));
    return { selectedTokens: tokens, tokensWithPv: withPv, linkedBestiaryTokens: linked };
  }, [entities, selectedEntityIds]);

  useEffect(() => {
    if (linkedBestiaryTokens.length < 2) return;
    let cancelled = false;
    loadBestiary()
      .then((res) => {
        if (!cancelled && res.monsters.length > 0) {
          setBestiaryMonsters(res.monsters);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [linkedBestiaryTokens.length]);

  if (selectedTokens.length < 2) return null;

  const parsedAmount = Math.max(0, Math.round(Number(amountStr) || 0));
  const canApplyPv = parsedAmount > 0 && tokensWithPv.length > 0;

  const handleApplyPv = (sign: -1 | 1) => {
    if (!canApplyPv) return;
    const ids = tokensWithPv.map((t) => t.id);
    const { changedCount, reachedZeroIds } = adjustTokensPvBatch(ids, sign * parsedAmount);
    if (changedCount === 0) {
      addToast('Ninguna ficha cambió de PV (ya estaban en el límite).', 'info', 2200);
      return;
    }
    const prefix = sign < 0 ? `−${parsedAmount}` : `+${parsedAmount}`;
    const zeroSuffix =
      reachedZeroIds.length > 0
        ? ` · ${reachedZeroIds.length} a 0 PV`
        : '';
    addToast(
      `${prefix} PV aplicados a ${changedCount} ${changedCount === 1 ? 'ficha' : 'fichas'}${zeroSuffix} (Ctrl+Z para deshacer)`,
      sign < 0 ? 'info' : 'success',
      2600
    );
  };

  const handleApplyBestiaryLevel = () => {
    if (linkedBestiaryTokens.length < 2) return;
    const ids = selectedTokens.map((t) => t.id);
    const { updatedIds, skippedManual } = setTokensBestiaryLevelBatch(
      ids,
      selectedLevelRatio,
      bestiaryMonsters
    );
    const levelLabel = getBestiaryLevelLabel(selectedLevelRatio);
    const skippedNames = skippedManual.map((s) => s.name).join(', ');

    if (updatedIds.length > 0 && skippedManual.length > 0) {
      addToast(
        `Nivel "${levelLabel}" aplicado a ${updatedIds.length}. ${skippedManual.length} omitidas por cambios manuales: ${skippedNames} (Ctrl+Z para deshacer)`,
        'warning',
        5000
      );
    } else if (updatedIds.length > 0) {
      addToast(
        `Nivel "${levelLabel}" aplicado a ${updatedIds.length} ${updatedIds.length === 1 ? 'ficha' : 'fichas'} (Ctrl+Z para deshacer)`,
        'success',
        2800
      );
    } else if (skippedManual.length > 0) {
      addToast(
        `${skippedManual.length} ${skippedManual.length === 1 ? 'ficha omitida' : 'fichas omitidas'} por tener stats modificados a mano: ${skippedNames}`,
        'warning',
        5000
      );
    } else {
      addToast(`Las fichas seleccionadas ya estaban en nivel "${levelLabel}".`, 'info', 2400);
    }
  };

  return (
    <div
      className={`${
        compact
          ? 'p-2.5 rounded-lg bg-slate-800/80 border border-sky-500/40'
          : 'px-3.5 py-2.5 bg-slate-900/90 border-b border-sky-500/40 shrink-0'
      } space-y-2`}
      data-testid="bulk-token-pv-bar"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 shrink-0" />
          <span>Selección ({selectedTokens.length})</span>
        </span>
        <span className="text-[10px] text-slate-400 font-mono flex items-center gap-1">
          <Heart className="w-3 h-3 text-rose-400" />
          <span>{tokensWithPv.length} con PV</span>
        </span>
      </div>

      {tokensWithPv.length === 0 ? (
        <p className="text-[11px] text-slate-400">
          Ninguna de las fichas seleccionadas tiene PV configurados.
        </p>
      ) : (
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            min={1}
            step={1}
            value={amountStr}
            onChange={(e) => setAmountStr(e.target.value)}
            aria-label="Cantidad de PV"
            className="w-16 bg-slate-950 border border-slate-700 focus:border-sky-500 rounded px-2 py-1 text-xs font-mono text-white text-center focus:outline-none"
          />
          <button
            type="button"
            disabled={!canApplyPv}
            onClick={() => handleApplyPv(-1)}
            className="flex-1 py-1.5 px-2 rounded bg-rose-700 hover:bg-rose-600 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors"
            title="Quitar PV a todas las fichas seleccionadas con PV"
          >
            <Minus className="w-3.5 h-3.5 shrink-0" />
            <span>Quitar PV</span>
          </button>
          <button
            type="button"
            disabled={!canApplyPv}
            onClick={() => handleApplyPv(1)}
            className="flex-1 py-1.5 px-2 rounded bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors"
            title="Curar PV a todas las fichas seleccionadas con PV"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Curar</span>
          </button>
        </div>
      )}

      {linkedBestiaryTokens.length >= 2 && (
        <div className="pt-2 border-t border-slate-700/70 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[10px] text-amber-300 font-semibold">
            <span className="flex items-center gap-1">
              <Sliders className="w-3 h-3 shrink-0" />
              <span>Nivel del bestiario</span>
            </span>
            <span className="text-slate-400 font-mono">
              {linkedBestiaryTokens.length} vinculadas
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <select
              aria-label="Nivel del bestiario para la selección"
              value={String(selectedLevelRatio)}
              onChange={(e) => setSelectedLevelRatio(Number(e.target.value))}
              className="flex-1 min-w-0 bg-slate-950 border border-slate-700 focus:border-amber-500 rounded px-2 py-1 text-xs text-slate-100 focus:outline-none cursor-pointer"
            >
              {BESTIARY_LEVEL_PRESETS.map((p) => (
                <option key={p.factor} value={String(p.factor)}>
                  {p.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleApplyBestiaryLevel}
              className="px-2.5 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold shrink-0 cursor-pointer transition-colors"
              title="Aplicar este nivel del bestiario a todas las fichas vinculadas seleccionadas (respeta fichas editadas a mano)"
            >
              Aplicar nivel a la selección
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
