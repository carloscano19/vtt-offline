import React, { useEffect } from 'react';
import { Calculator, X } from 'lucide-react';
import { useUIStore } from '../../../../stores/useUIStore';
import { DtpCalculatorPanel } from './DtpCalculatorPanel';

export const DtpCalculatorModal: React.FC = () => {
  const isOpen = useUIStore((s) => s.dtpCalculatorModalOpen);
  const temporarilyHidden = useUIStore((s) => s.dtpCalculatorModalTemporarilyHidden);
  const setOpen = useUIStore((s) => s.setDtpCalculatorModalOpen);

  useEffect(() => {
    if (!isOpen || temporarilyHidden) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, temporarilyHidden, setOpen]);

  if (!isOpen) return null;

  return (
    <div
      className={`fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 select-none transition-opacity duration-200 ${
        temporarilyHidden ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
      data-dtp-modal-temporarily-hidden={temporarilyHidden ? 'true' : 'false'}
      aria-hidden={temporarilyHidden}
      onClick={() => {
        if (!temporarilyHidden) setOpen(false);
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Calculadora D100 en grande"
    >
      <div
        className="bg-slate-900 border border-amber-500/50 rounded-2xl shadow-2xl w-[92vw] max-w-4xl max-h-[88vh] flex flex-col overflow-hidden text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Calculator className="w-5 h-5 text-amber-400 shrink-0" />
            <h2 className="text-base font-bold text-white truncate">
              Calculadora D100 · Bestiario · Tablas DTP
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setOpen(false)}
            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-rose-700 text-slate-100 hover:text-white text-sm font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
            title="Cerrar ventana de calculadora"
          >
            <X className="w-4 h-4" />
            <span>Cerrar</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <DtpCalculatorPanel largeMode={true} />
        </div>
      </div>
    </div>
  );
};
