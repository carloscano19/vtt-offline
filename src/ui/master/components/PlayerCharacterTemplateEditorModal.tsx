import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Eye, Sliders, User, X } from 'lucide-react';
import type { EntityFilters, TokenDtpStats, TokenVision } from '../../../types/entity';
import {
  applyPlayerCharacterTemplateEdits,
  createTokenEntityFromPlayerTemplate,
  savePlayerCharacterTemplate,
  type PlayerCharacterTemplate
} from '../../../modules/party/playerCharactersService';
import { DtpTokenSheetEditor } from './dtp/DtpTokenSheetEditor';
import { useUIStore } from '../../../stores/useUIStore';

export interface PlayerCharacterTemplateEditorModalProps {
  template: PlayerCharacterTemplate | null;
  onClose: () => void;
  onSaved?: (saved: PlayerCharacterTemplate, cloudTableMissing: boolean) => void;
  /** Opcional (útil para tests SSR): renderizar inline sin portal. */
  disablePortal?: boolean;
}

const DEFAULT_VISION: TokenVision = {
  active: true,
  brightRangeInSquares: 6,
  dimRangeInSquares: 2,
  hardness: 0.5,
  shape: 'circle',
  coneAngle: 90,
  directionOffset: 0,
  illuminates: true
};

const DEFAULT_FILTERS: EntityFilters = {
  brightness: 1,
  saturation: 1,
  hue: 0
};

/**
 * Editor completo de un personaje base de «Personajes del grupo».
 * Reutiliza `DtpTokenSheetEditor` (ficha DTP completa) y los mismos controles de
 * tamaño, anillo, visión y filtros de un token, sin tocar ninguna ficha del tablero.
 */
export const PlayerCharacterTemplateEditorModal: React.FC<
  PlayerCharacterTemplateEditorModalProps
> = ({ template, onClose, onSaved, disablePortal = false }) => {
  const addToast = useUIStore((s) => s.addToast);

  const [name, setName] = useState(() => template?.name ?? '');
  const [sizeInCells, setSizeInCells] = useState<number>(() => template?.sizeInCells ?? 1);
  const [showRing, setShowRing] = useState<boolean>(() => template?.showRing !== false);
  const [vision, setVision] = useState<TokenVision>(() => ({
    ...DEFAULT_VISION,
    ...(template?.vision || {})
  }));
  const [filters, setFilters] = useState<EntityFilters>(() => ({
    ...DEFAULT_FILTERS,
    ...(template?.filters || {})
  }));
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!template) return;
    setName(template.name);
    setSizeInCells(template.sizeInCells ?? 1);
    setShowRing(template.showRing !== false);
    setVision({ ...DEFAULT_VISION, ...(template.vision || {}) });
    setFilters({ ...DEFAULT_FILTERS, ...(template.filters || {}) });
    setIsSaving(false);
  }, [template]);

  useEffect(() => {
    if (!template) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [template, isSaving, onClose]);

  // Entidad virtual exclusivamente local para reutilizar DtpTokenSheetEditor sin tocar el tablero
  const previewEntity = useMemo(() => {
    if (!template) return null;
    return createTokenEntityFromPlayerTemplate(template, { x: 0, y: 0 });
  }, [template]);

  if (!template || !previewEntity) return null;

  const formId = `pj-template-dtp-form-${template.id}`;

  const handleSaveDtp = async (dtpPatch: Partial<TokenDtpStats>) => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      const hasCustomFilters =
        Math.abs(filters.brightness - 1) > 1e-3 ||
        Math.abs(filters.saturation - 1) > 1e-3 ||
        Math.abs(filters.hue) > 1e-3;

      const updated = applyPlayerCharacterTemplateEdits(template, {
        name: name.trim() || template.name,
        sizeInCells,
        showRing,
        showRingCustom: true,
        vision,
        filters: hasCustomFilters ? filters : undefined,
        dtpPatch
      });

      const res = await savePlayerCharacterTemplate(updated);
      addToast(`Personaje base «${res.template.name}» guardado`, 'success', 2200);
      onSaved?.(res.template, res.cloudTableMissing);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[110] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 select-none"
      onClick={() => {
        if (!isSaving) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`Editar personaje base ${template.name}`}
    >
      <div
        className="bg-slate-900 border border-emerald-700/60 rounded-xl shadow-2xl w-full max-w-lg max-h-[88vh] flex flex-col overflow-hidden text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera */}
        <div className="px-4 py-3 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <User className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">
                Editar personaje base · {template.name}
              </h3>
              <p className="text-[11px] text-slate-400">
                Los cambios se aplicarán al colocar este PJ en cualquier mapa (no altera fichas ya colocadas).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            aria-label="Cerrar editor"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Contenido desplazable */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Identidad, tamaño en casillas y anillo */}
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2.5">
            <div className="text-[11px] font-bold text-emerald-300 uppercase tracking-wider">
              Identidad y tamaño
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className="block text-[10px] text-slate-400 mb-0.5">Nombre</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-0.5">
                  Tamaño (casillas)
                </label>
                <input
                  type="number"
                  min={0.25}
                  max={10}
                  step={0.25}
                  value={sizeInCells}
                  onChange={(e) => {
                    const n = parseFloat(e.target.value);
                    if (Number.isFinite(n) && n > 0) setSizeInCells(n);
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-white text-center focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={showRing}
                onChange={(e) => setShowRing(e.target.checked)}
                className="accent-emerald-500 w-3.5 h-3.5"
              />
              <span>Mostrar anillo verde de jugador</span>
            </label>
          </div>

          {/* Ficha DTP completa (reutilizando DtpTokenSheetEditor sin duplicar formulario) */}
          <div className="rounded-lg border border-sky-700/40 bg-slate-950/70 p-3 space-y-2">
            <div className="text-[11px] font-bold text-sky-300 uppercase tracking-wider">
              Ficha DTP completa (valores base)
            </div>
            <DtpTokenSheetEditor
              entity={previewEntity}
              onClose={onClose}
              onSaveDtp={(patch) => void handleSaveDtp(patch)}
              hideSideSelector
              hideHeader
              hideFooterButtons
              formId={formId}
            />
          </div>

          {/* Visión */}
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5" />
                <span>Visión del token</span>
              </span>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={vision.active}
                  onChange={(e) => setVision((v) => ({ ...v, active: e.target.checked }))}
                  className="accent-amber-500 w-3.5 h-3.5"
                />
                <span>Activa</span>
              </label>
            </div>
            {vision.active && (
              <div className="grid grid-cols-3 gap-2 pt-1">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-0.5">
                    Luz clara (cas.)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={vision.brightRangeInSquares}
                    onChange={(e) =>
                      setVision((v) => ({
                        ...v,
                        brightRangeInSquares: Math.max(0, Number(e.target.value) || 0)
                      }))
                    }
                    className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs font-mono text-white text-center"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-0.5">
                    Penumbra (cas.)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={vision.dimRangeInSquares}
                    onChange={(e) =>
                      setVision((v) => ({
                        ...v,
                        dimRangeInSquares: Math.max(0, Number(e.target.value) || 0)
                      }))
                    }
                    className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs font-mono text-white text-center"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-0.5">Forma</label>
                  <select
                    value={vision.shape || 'circle'}
                    onChange={(e) =>
                      setVision((v) => ({
                        ...v,
                        shape: e.target.value === 'cone' ? 'cone' : 'circle'
                      }))
                    }
                    className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs text-white"
                  >
                    <option value="circle">Círculo 360°</option>
                    <option value="cone">Cono</option>
                  </select>
                </div>
                <label className="col-span-3 inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={vision.illuminates !== false}
                    onChange={(e) => setVision((v) => ({ ...v, illuminates: e.target.checked }))}
                    className="accent-amber-500 w-3.5 h-3.5"
                  />
                  <span>Ilumina su entorno</span>
                </label>
              </div>
            )}
          </div>

          {/* Filtros visuales */}
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-sky-400" />
                <span>Filtros de imagen</span>
              </span>
              <button
                type="button"
                onClick={() => setFilters({ ...DEFAULT_FILTERS })}
                className="text-[10px] text-slate-400 hover:text-white cursor-pointer"
              >
                Restablecer
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2 text-[10px]">
              {(
                [
                  { key: 'brightness', label: 'Brillo', min: 0.2, max: 2, step: 0.05, fmt: (v: number) => `${Math.round(v * 100)}%` },
                  { key: 'saturation', label: 'Saturación', min: 0, max: 2, step: 0.05, fmt: (v: number) => `${Math.round(v * 100)}%` },
                  { key: 'hue', label: 'Matiz', min: 0, max: 360, step: 1, fmt: (v: number) => `${Math.round(v)}°` }
                ] as const
              ).map((f) => (
                <div key={f.key} className="space-y-0.5">
                  <div className="flex items-center justify-between text-slate-400">
                    <span>{f.label}</span>
                    <span className="font-mono text-slate-200">{f.fmt(filters[f.key])}</span>
                  </div>
                  <input
                    type="range"
                    min={f.min}
                    max={f.max}
                    step={f.step}
                    value={filters[f.key]}
                    onChange={(e) =>
                      setFilters((prev) => ({ ...prev, [f.key]: Number(e.target.value) }))
                    }
                    className="w-full accent-sky-400 h-1.5"
                  />
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Pie de acciones */}
        <div className="px-4 py-3 bg-slate-950/90 border-t border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form={formId}
            disabled={isSaving}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{isSaving ? 'Guardando…' : 'Guardar personaje'}</span>
          </button>
        </div>
      </div>
    </div>
  );

  if (!disablePortal && typeof document !== 'undefined' && document.body) {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
};
