import React from 'react';
import { Check, SlidersHorizontal, X } from 'lucide-react';
import { useUIStore } from '../../../../stores/useUIStore';
import { useGameStore } from '../../../../stores/useGameStore';
import { ARMOR_NAMES } from '../../../../modules/dtp/dtpTables';
import { createTokenDtpFromMonster } from '../../../../modules/dtp/tokenDtpHelpers';

export const DtpBestiaryPromptBanner: React.FC = () => {
  const prompt = useUIStore((s) => s.dtpBestiaryPrompt);
  const dismissDtpBestiaryPrompt = useUIStore((s) => s.dismissDtpBestiaryPrompt);
  const openDtpBestiaryLinker = useUIStore((s) => s.openDtpBestiaryLinker);
  const addToast = useUIStore((s) => s.addToast);
  const linkTokenToBestiaryMonster = useGameStore((s) => s.linkTokenToBestiaryMonster);

  if (!prompt) return null;

  const { dtp: preview } = createTokenDtpFromMonster(prompt.monster, 0.4);

  const handleConfirmYes = () => {
    linkTokenToBestiaryMonster(prompt.entityId, prompt.monster, 0.4, {
      makeEnemy: true,
      syncMovementBudget: true
    });
    dismissDtpBestiaryPrompt();
    addToast(
      `«${prompt.entityName}» vinculado con «${prompt.monster.name}» del bestiario`,
      'success',
      3000
    );
  };

  const handleAdjustLevel = () => {
    const id = prompt.entityId;
    dismissDtpBestiaryPrompt();
    openDtpBestiaryLinker(id);
  };

  return (
    <div
      role="alertdialog"
      aria-label="Sugerencia de vinculación al bestiario"
      className="fixed top-16 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,560px)] bg-slate-900/95 border-2 border-amber-400/80 rounded-xl shadow-2xl backdrop-blur-md px-4 py-3 text-slate-100 select-none"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="text-[15px] font-bold text-white leading-snug">
            🐉 ¿Vincular con «{prompt.monster.name}» del bestiario?
          </div>
          <div className="text-xs text-slate-300">
            Token <strong className="text-amber-200">{prompt.entityName}</strong> · Estándar: PV{' '}
            <strong>{preview.pvMax}</strong> · BO <strong>{preview.BO}</strong> · BD{' '}
            <strong>{preview.BD}</strong> · {ARMOR_NAMES[preview.armor || 'cuero']}
          </div>
        </div>
        <button
          type="button"
          onClick={dismissDtpBestiaryPrompt}
          className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer shrink-0"
          title="Descartar"
          aria-label="Descartar aviso"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={handleAdjustLevel}
          className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-amber-300" />
          <span>Elegir nivel...</span>
        </button>
        <button
          type="button"
          onClick={dismissDtpBestiaryPrompt}
          className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-semibold cursor-pointer"
        >
          No
        </button>
        <button
          type="button"
          onClick={handleConfirmYes}
          className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold flex items-center gap-1.5 shadow cursor-pointer"
        >
          <Check className="w-4 h-4" />
          <span>Sí</span>
        </button>
      </div>
    </div>
  );
};
