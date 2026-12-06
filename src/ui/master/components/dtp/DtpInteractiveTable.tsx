import React, { useEffect, useRef } from 'react';
import { RotateCcw } from 'lucide-react';

export interface DtpInteractiveRow {
  key: string | number;
  rangeLabel: string;
  text: string;
  extraBadge?: string;
}

interface DtpInteractiveTableProps {
  title?: string;
  rows: DtpInteractiveRow[];
  calculatedIndex: number | null;
  overrideIndex: number | null;
  onSelectOverride: (index: number | null) => void;
  accent?: 'amber' | 'rose' | 'sky' | 'purple';
  maxHeightClass?: string;
  emptyHint?: string;
}

const ACCENT_STYLES = {
  amber: {
    calcRow: 'bg-amber-950/80 border-l-4 border-amber-400 text-amber-50 font-semibold opacity-100',
    calcBadge: 'bg-amber-500 text-slate-950',
    range: 'text-amber-300'
  },
  rose: {
    calcRow: 'bg-rose-950/80 border-l-4 border-rose-400 text-rose-50 font-semibold opacity-100',
    calcBadge: 'bg-rose-500 text-white',
    range: 'text-rose-300'
  },
  sky: {
    calcRow: 'bg-sky-950/80 border-l-4 border-sky-400 text-sky-50 font-semibold opacity-100',
    calcBadge: 'bg-sky-500 text-slate-950',
    range: 'text-sky-300'
  },
  purple: {
    calcRow: 'bg-purple-950/80 border-l-4 border-purple-400 text-purple-50 font-semibold opacity-100',
    calcBadge: 'bg-purple-500 text-white',
    range: 'text-purple-300'
  }
} as const;

export const DtpInteractiveTable: React.FC<DtpInteractiveTableProps> = ({
  title,
  rows,
  calculatedIndex,
  overrideIndex,
  onSelectOverride,
  accent = 'amber',
  maxHeightClass = 'max-h-56',
  emptyHint
}) => {
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isOverridden = overrideIndex !== null && overrideIndex !== calculatedIndex;
  const activeIndex = overrideIndex !== null ? overrideIndex : calculatedIndex;
  const styles = ACCENT_STYLES[accent];

  // Centrar automáticamente con scroll la fila correspondiente a la tirada (o elegida por el máster)
  useEffect(() => {
    if (activeIndex === null || activeIndex < 0 || activeIndex >= rows.length) return;
    const node = rowRefs.current[activeIndex];
    if (node && typeof node.scrollIntoView === 'function') {
      try {
        node.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } catch {
        // Entornos sin scrollIntoView completo
      }
    }
  }, [activeIndex, rows.length]);

  const handleRowClick = (idx: number) => {
    if (idx === calculatedIndex) {
      onSelectOverride(null);
    } else if (idx === overrideIndex) {
      onSelectOverride(null);
    } else {
      onSelectOverride(idx);
    }
  };

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/85 overflow-hidden">
      {(title || isOverridden || emptyHint) && (
        <div className="px-2.5 py-1.5 bg-slate-900/90 border-b border-slate-800 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 min-w-0">
            {title && (
              <span className="text-[11px] font-bold text-slate-200 truncate">{title}</span>
            )}
            {isOverridden && (
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-fuchsia-600 text-white shrink-0">
                Elegida por el máster
              </span>
            )}
            {!isOverridden && calculatedIndex === null && emptyHint && (
              <span className="text-[10px] text-slate-400">{emptyHint}</span>
            )}
          </div>

          {isOverridden && (
            <button
              type="button"
              onClick={() => onSelectOverride(null)}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-fuchsia-400/50 text-fuchsia-200 hover:text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Volver a la calculada</span>
            </button>
          )}
        </div>
      )}

      <div
        className={`${maxHeightClass} overflow-y-auto divide-y divide-slate-800/70`}
        role="listbox"
        aria-label={title || 'Tabla DTP'}
      >
        {rows.map((row, idx) => {
          const isMasterRow = isOverridden && overrideIndex === idx;
          const isCalcRow = calculatedIndex === idx;
          const isDimmed = activeIndex !== null && !isMasterRow && !isCalcRow;

          let rowClass =
            'bg-transparent text-slate-200 hover:bg-slate-800/70 border-l-4 border-transparent';
          if (isMasterRow) {
            rowClass =
              'bg-fuchsia-950/85 border-l-4 border-fuchsia-400 text-fuchsia-50 font-semibold opacity-100';
          } else if (isCalcRow && !isOverridden) {
            rowClass = styles.calcRow;
          } else if (isCalcRow && isOverridden) {
            rowClass =
              'bg-slate-900/90 border-l-4 border-slate-500 text-slate-300 opacity-85 hover:opacity-100';
          } else if (isDimmed) {
            rowClass =
              'bg-transparent text-slate-300 opacity-55 hover:opacity-95 hover:bg-slate-800/60 border-l-4 border-transparent';
          }

          return (
            <button
              key={row.key}
              ref={(el) => {
                rowRefs.current[idx] = el;
              }}
              type="button"
              role="option"
              aria-selected={isMasterRow || (!isOverridden && isCalcRow)}
              data-row-index={idx}
              data-row-state={
                isMasterRow
                  ? 'master'
                  : isCalcRow
                  ? 'calculated'
                  : 'normal'
              }
              onClick={() => handleRowClick(idx)}
              className={`w-full text-left px-2.5 py-2 flex items-start gap-2.5 text-[11px] transition-all cursor-pointer ${rowClass}`}
              title={
                isMasterRow
                  ? 'Fila elegida por el máster (clic para volver a la calculada)'
                  : 'Clic para elegir esta fila como resultado del máster'
              }
            >
              <span
                className={`font-mono font-bold shrink-0 w-14 pt-0.5 ${
                  isMasterRow ? 'text-fuchsia-300' : styles.range
                }`}
              >
                {row.rangeLabel}
              </span>
              <div className="flex-1 min-w-0 leading-snug space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {isMasterRow && (
                    <span className="text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.2 rounded bg-fuchsia-500 text-white">
                      Elegida por el máster
                    </span>
                  )}
                  {isCalcRow && !isOverridden && (
                    <span
                      className={`text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.2 rounded ${styles.calcBadge}`}
                    >
                      Tirada
                    </span>
                  )}
                  {isCalcRow && isOverridden && (
                    <span className="text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.2 rounded bg-slate-700 text-slate-200">
                      Calculada
                    </span>
                  )}
                  {row.extraBadge && (
                    <span className="text-[10px] font-mono text-slate-400">{row.extraBadge}</span>
                  )}
                </div>
                <p className="leading-snug">{row.text}</p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
