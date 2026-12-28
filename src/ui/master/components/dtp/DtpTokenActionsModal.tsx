import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Footprints, X } from 'lucide-react';
import { DtpMonster, INITIAL_BESTIARY } from '../../../../modules/dtp/dtpTables';
import { getCachedBestiary, loadBestiary } from '../../../../modules/dtp/bestiaryService';
import { useGameStore } from '../../../../stores/useGameStore';
import { useUIStore } from '../../../../stores/useUIStore';
import { DtpMonsterActionsList } from './DtpMonsterActionsList';

export const DtpTokenActionsModal: React.FC = () => {
  const entityId = useUIStore((s) => s.dtpTokenActionsEntityId);
  const closeDtpTokenActionsModal = useUIStore((s) => s.closeDtpTokenActionsModal);
  const entities = useGameStore((s) => s.game.entities);

  const entity = useMemo(
    () => (entityId ? entities.find((e) => e.id === entityId) || null : null),
    [entities, entityId]
  );

  const [monsters, setMonsters] = useState<readonly DtpMonster[]>(
    () => getCachedBestiary()?.monsters || INITIAL_BESTIARY
  );

  useEffect(() => {
    const monsterId = entity?.dtp?.monsterId;
    if (!monsterId) return;
    if (monsters.some((m) => m.id === monsterId)) return;
    let cancelled = false;
    loadBestiary()
      .then((res) => {
        if (!cancelled && res.monsters.length > 0) {
          setMonsters(res.monsters);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [entity?.dtp?.monsterId, monsters]);

  useEffect(() => {
    if (!entityId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeDtpTokenActionsModal();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [entityId, closeDtpTokenActionsModal]);

  if (!entityId || !entity || !entity.dtp) {
    return null;
  }

  const linkedMonster = entity.dtp.monsterId
    ? monsters.find((m) => m.id === entity.dtp!.monsterId) || null
    : null;

  const hasBudget =
    typeof entity.movementBudget === 'number' && Number.isFinite(entity.movementBudget);
  const movementText =
    linkedMonster?.movement?.trim() ||
    (hasBudget ? `${entity.movementBudget} pasos por turno` : null);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3"
      role="dialog"
      aria-modal="true"
      aria-label={`Habilidades de ${entity.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closeDtpTokenActionsModal();
        }
      }}
    >
      <div className="w-[420px] max-w-[94vw] max-h-[82vh] rounded-xl bg-slate-900 border border-slate-700 shadow-2xl text-slate-100 flex flex-col overflow-hidden">
        {/* Cabecera */}
        <div className="px-4 py-3 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <BookOpen className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">{entity.name}</h3>
              {linkedMonster &&
                linkedMonster.name.trim().toLowerCase() !== entity.name.trim().toLowerCase() && (
                  <div className="text-[11px] text-slate-400 truncate">{linkedMonster.name}</div>
                )}
            </div>
          </div>
          <button
            type="button"
            onClick={closeDtpTokenActionsModal}
            aria-label="Cerrar"
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Contenido */}
        <div className="p-4 space-y-3 overflow-y-auto">
          {/* Movimiento */}
          {(hasBudget || movementText) && (
            <div className="flex items-center gap-2 text-xs bg-slate-950/70 border border-slate-800 rounded-lg px-2.5 py-2 text-slate-200">
              <Footprints className="w-4 h-4 text-sky-400 shrink-0" />
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                {hasBudget && (
                  <span className="font-mono font-bold text-sky-300">
                    Mov. {entity.movementBudget}
                  </span>
                )}
                {movementText && <span className="text-slate-300">{movementText}</span>}
              </div>
            </div>
          )}

          {/* Descripción corta */}
          {linkedMonster?.description && linkedMonster.description.trim().length > 0 && (
            <p className="text-xs text-slate-300 leading-relaxed bg-slate-950/40 border border-slate-800/70 rounded-lg px-2.5 py-2">
              {linkedMonster.description}
            </p>
          )}

          {/* Resistencia */}
          {entity.dtp.resistanceLabel && (
            <div className="text-xs font-semibold text-amber-300 bg-amber-950/30 border border-amber-700/40 rounded-lg px-2.5 py-1.5">
              Resistencia: {entity.dtp.resistanceLabel}
            </div>
          )}

          {/* Lista de acciones y habilidades */}
          <DtpMonsterActionsList
            actions={entity.dtp.actions}
            specials={entity.dtp.specials}
            emptyMessage="Sin acciones registradas. Usa «Vincular al bestiario» para cargarlas."
          />
        </div>
      </div>
    </div>
  );
};
