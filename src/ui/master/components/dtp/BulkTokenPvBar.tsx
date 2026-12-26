import React, { useMemo, useState } from 'react';
import { Heart, Minus, Plus, Users } from 'lucide-react';
import { useGameStore } from '../../../../stores/useGameStore';
import { useUIStore } from '../../../../stores/useUIStore';

/**
 * Barra compacta para quitar PV o curar a varios tokens seleccionados a la vez.
 * Solo aparece cuando hay 2 o más tokens seleccionados.
 * Ignora sin error tokens sin ficha/PV y registra una única entrada en el historial (Ctrl+Z).
 */
export const BulkTokenPvBar: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const entities = useGameStore((s) => s.game.entities);
  const adjustTokensPvBatch = useGameStore((s) => s.adjustTokensPvBatch);
  const selectedEntityIds = useUIStore((s) => s.selectedEntityIds);
  const addToast = useUIStore((s) => s.addToast);

  const [amountStr, setAmountStr] = useState('5');

  const { selectedTokens, tokensWithPv } = useMemo(() => {
    if (selectedEntityIds.length < 2) {
      return { selectedTokens: [], tokensWithPv: [] };
    }
    const idSet = new Set(selectedEntityIds);
    const tokens = entities.filter((e) => e.type === 'token' && idSet.has(e.id));
    const withPv = tokens.filter(
      (t) => Boolean(t.dtp) && Number.isFinite(t.dtp!.pvMax) && t.dtp!.pvMax > 0
    );
    return { selectedTokens: tokens, tokensWithPv: withPv };
  }, [entities, selectedEntityIds]);

  if (selectedTokens.length < 2) return null;

  const parsedAmount = Math.max(0, Math.round(Number(amountStr) || 0));
  const canApply = parsedAmount > 0 && tokensWithPv.length > 0;

  const handleApply = (sign: -1 | 1) => {
    if (!canApply) return;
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
          <span>
            {tokensWithPv.length} con PV
          </span>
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
            disabled={!canApply}
            onClick={() => handleApply(-1)}
            className="flex-1 py-1.5 px-2 rounded bg-rose-700 hover:bg-rose-600 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors"
            title="Quitar PV a todas las fichas seleccionadas con PV"
          >
            <Minus className="w-3.5 h-3.5 shrink-0" />
            <span>Quitar PV</span>
          </button>
          <button
            type="button"
            disabled={!canApply}
            onClick={() => handleApply(1)}
            className="flex-1 py-1.5 px-2 rounded bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors"
            title="Curar PV a todas las fichas seleccionadas con PV"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Curar</span>
          </button>
        </div>
      )}
    </div>
  );
};
