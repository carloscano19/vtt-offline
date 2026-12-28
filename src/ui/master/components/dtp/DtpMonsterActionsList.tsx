import React from 'react';
import type { Entity } from '../../../../types/entity';
import { parseMonsterActionAttack } from '../../../../modules/dtp/dtpCalculator';
import { isMonsterActionSectionHeading } from './DtpCalculatorPanel';

/**
 * Comprueba si un token tiene acciones/habilidades de bestiario (misma fuente que
 * el botón libro "Ver acciones" de DtpCombatSidebar).
 */
export function hasTokenBestiaryActions(entity: Entity | null | undefined): boolean {
  if (!entity || entity.type !== 'token' || !entity.dtp) return false;
  const dtp = entity.dtp;
  return Boolean(
    (dtp.actions && dtp.actions.length > 0) ||
      (dtp.specials && dtp.specials.length > 0) ||
      dtp.resistanceLabel
  );
}

interface DtpMonsterActionsListProps {
  actions?: readonly string[];
  specials?: readonly string[];
  emptyMessage?: string;
}

/**
 * Renderiza la lista de acciones y habilidades de bestiario reutilizando la detección
 * de subtítulos de sección (`isMonsterActionSectionHeading`) de DtpCalculatorPanel.
 */
export const DtpMonsterActionsList: React.FC<DtpMonsterActionsListProps> = ({
  actions,
  specials,
  emptyMessage = 'Sin acciones registradas.'
}) => {
  const actList = Array.isArray(actions) ? actions.filter((a) => typeof a === 'string' && a.trim().length > 0) : [];
  const specList = Array.isArray(specials) ? specials.filter((s) => typeof s === 'string' && s.trim().length > 0) : [];

  if (actList.length === 0 && specList.length === 0) {
    return <p className="text-slate-400 italic text-xs">{emptyMessage}</p>;
  }

  return (
    <div className="space-y-1.5 text-xs text-slate-200">
      {actList.map((act, idx) => {
        const parsed = parseMonsterActionAttack(act);
        const isHeading = isMonsterActionSectionHeading(act, parsed);
        if (isHeading) {
          return (
            <div
              key={`act-${idx}`}
              data-action-heading={idx}
              className="text-[10px] font-bold uppercase tracking-wider text-amber-300/85 pt-1.5 pb-0.5 first:pt-0"
            >
              {act}
            </div>
          );
        }
        return (
          <p
            key={`act-${idx}`}
            className="leading-snug bg-slate-950/60 border border-slate-800/80 rounded-md px-2 py-1.5"
          >
            {act}
          </p>
        );
      })}
      {specList.length > 0 && (
        <div className="space-y-1 pt-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300/85">
            Especiales
          </div>
          {specList.map((sp, idx) => (
            <p
              key={`spec-${idx}`}
              className="leading-snug bg-slate-950/60 border border-slate-800/80 rounded-md px-2 py-1.5"
            >
              {sp}
            </p>
          ))}
        </div>
      )}
    </div>
  );
};
