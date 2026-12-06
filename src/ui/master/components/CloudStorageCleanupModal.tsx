import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  HardDrive,
  Loader2,
  RefreshCw,
  Trash2,
  X
} from 'lucide-react';
import {
  CloudAssetUsageEntry,
  CloudCleanupFilter,
  LARGE_ASSET_THRESHOLD_BYTES,
  computeSelectedFreedBytes,
  deleteUnusedCloudAssets,
  fetchCloudAssetUsageReport,
  filterCloudAssetUsage,
  formatAssetMb,
  formatCloudAssetDate,
  getAssetTypeLabel
} from '../../../modules/sync/cloudStorageCleanup';
import { useUIStore } from '../../../stores/useUIStore';

interface CloudStorageCleanupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDeleted?: () => void;
}

export const CloudStorageCleanupModal: React.FC<CloudStorageCleanupModalProps> = ({
  isOpen,
  onClose,
  onDeleted
}) => {
  const addToast = useUIStore((s) => s.addToast);

  const [items, setItems] = useState<CloudAssetUsageEntry[]>([]);
  const [totalBytes, setTotalBytes] = useState(0);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [incompleteUsageScan, setIncompleteUsageScan] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<CloudCleanupFilter>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setConfirmingDelete(false);
    try {
      const report = await fetchCloudAssetUsageReport();
      setItems(report.items);
      setTotalBytes(report.totalBytes);
      setWarnings(report.warnings);
      setIncompleteUsageScan(report.incompleteUsageScan);
      // Limpiar selección de IDs que ya no existen o ahora están en uso
      setSelectedIds((prev) => {
        const next = new Set<string>();
        const unusedIds = new Set(report.items.filter((i) => !i.inUse).map((i) => i.id));
        for (const id of prev) {
          if (unusedIds.has(id)) next.add(id);
        }
        return next;
      });
    } catch (err: any) {
      setLoadError(err?.message || 'No se pudo cargar la lista de archivos de la nube.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedIds(new Set());
    setFilter('all');
    setConfirmingDelete(false);
    loadReport();
  }, [isOpen, loadReport]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDeleting) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isDeleting, onClose]);

  const filteredItems = useMemo(
    () => filterCloudAssetUsage(items, filter),
    [items, filter]
  );

  const unusedCount = useMemo(() => items.filter((i) => !i.inUse).length, [items]);
  const over5MbCount = useMemo(
    () => items.filter((i) => i.sizeBytes > LARGE_ASSET_THRESHOLD_BYTES).length,
    [items]
  );

  const freedBytes = useMemo(
    () => computeSelectedFreedBytes(items, selectedIds),
    [items, selectedIds]
  );

  const visibleUnusedIds = useMemo(
    () => filteredItems.filter((i) => !i.inUse).map((i) => i.id),
    [filteredItems]
  );

  const toggleSelect = (item: CloudAssetUsageEntry) => {
    if (item.inUse || incompleteUsageScan || isDeleting) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) {
        next.delete(item.id);
      } else {
        next.add(item.id);
      }
      return next;
    });
    setConfirmingDelete(false);
  };

  const handleSelectAllVisibleUnused = () => {
    if (incompleteUsageScan || isDeleting) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of visibleUnusedIds) next.add(id);
      return next;
    });
    setConfirmingDelete(false);
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
    setConfirmingDelete(false);
  };

  const handleConfirmDelete = async () => {
    if (selectedIds.size === 0 || incompleteUsageScan || isDeleting) return;
    setIsDeleting(true);
    try {
      const idsToDelete = Array.from(selectedIds);
      const res = await deleteUnusedCloudAssets(idsToDelete, items);
      setConfirmingDelete(false);
      setSelectedIds(new Set());

      if (res.deletedIds.length > 0) {
        addToast(
          `Borrados ${res.deletedIds.length} archivo(s) (${formatAssetMb(freedBytes)} liberados)`,
          'success',
          3500
        );
      }
      if (res.failedIds.length > 0) {
        addToast(
          `No se pudieron borrar ${res.failedIds.length} archivo(s). Reintenta más tarde.`,
          'warning',
          3500
        );
      }

      await loadReport();
      onDeleted?.();
    } finally {
      setIsDeleting(false);
    }
  };

  if (!isOpen) return null;

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 select-none"
      onClick={() => {
        if (!isDeleting) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Almacenamiento nube: qué ocupa espacio"
    >
      <div
        className="bg-slate-900 border border-slate-700 rounded-xl shadow-2xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera */}
        <div className="px-4 py-3 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <HardDrive className="w-5 h-5 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">
                Almacenamiento nube · Qué ocupa espacio
              </h3>
              <p className="text-[11px] text-slate-400">
                {items.length} archivos en la nube · Total: {formatAssetMb(totalBytes)} · Ordenados por tamaño
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={loadReport}
              disabled={loading || isDeleting}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
              title="Actualizar lista"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Actualizar</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={isDeleting}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              aria-label="Cerrar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Resumen de espacio a liberar + filtros + acción de borrado */}
        <div className="px-4 py-2.5 bg-slate-900/95 border-b border-slate-800 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Total a liberar */}
            <div className="flex items-center gap-2 text-xs">
              <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 text-slate-300">
                Seleccionados:{' '}
                <strong className="text-white font-mono">{selectedIds.size}</strong>
              </span>
              <span
                className={`px-2.5 py-1 rounded-lg border font-semibold ${
                  selectedIds.size > 0
                    ? 'bg-emerald-950/70 border-emerald-600/60 text-emerald-200'
                    : 'bg-slate-950 border-slate-800 text-slate-400'
                }`}
              >
                Se liberarían: <strong className="font-mono">{formatAssetMb(freedBytes)}</strong>
              </span>
            </div>

            {/* Botón Borrar seleccionados */}
            <div className="flex items-center gap-1.5">
              {visibleUnusedIds.length > 0 && !incompleteUsageScan && (
                <button
                  type="button"
                  onClick={handleSelectAllVisibleUnused}
                  disabled={isDeleting}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs cursor-pointer"
                >
                  Seleccionar sin usar ({visibleUnusedIds.length})
                </button>
              )}
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={handleClearSelection}
                  disabled={isDeleting}
                  className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white text-xs cursor-pointer"
                >
                  Limpiar
                </button>
              )}
              <button
                type="button"
                disabled={selectedIds.size === 0 || incompleteUsageScan || isDeleting}
                onClick={() => setConfirmingDelete(true)}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Borrar seleccionados</span>
              </button>
            </div>
          </div>

          {/* Filtros */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                { id: 'all', label: `Todo (${items.length})` },
                { id: 'unused', label: `Sin usar (${unusedCount})` },
                { id: 'over_5mb', label: `Más de 5 MB (${over5MbCount})` }
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-3 py-1 rounded-full font-semibold transition-colors cursor-pointer ${
                  filter === f.id
                    ? 'bg-sky-600 text-white'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Confirmación inline antes de borrar */}
          {confirmingDelete && selectedIds.size > 0 && (
            <div className="rounded-lg bg-rose-950/80 border border-rose-500/70 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-100">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>
                  ¿Borrar definitivamente <strong>{selectedIds.size}</strong> archivo(s) de la nube y de este navegador? Se liberarán{' '}
                  <strong>{formatAssetMb(freedBytes)}</strong>. Esta acción no se puede deshacer.
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setConfirmingDelete(false)}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={handleConfirmDelete}
                  className="px-3 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{isDeleting ? 'Borrando...' : 'Sí, borrar'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Avisos de seguridad si alguna tabla de partidas no se pudo comprobar */}
          {warnings.length > 0 && (
            <div className="rounded-lg bg-amber-950/70 border border-amber-500/60 px-3 py-2 space-y-1 text-[11px] text-amber-200">
              {warnings.map((w, idx) => (
                <div key={idx} className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Lista de assets */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
              <span>Analizando archivos en la nube y partidas...</span>
            </div>
          ) : loadError ? (
            <div className="py-10 text-center space-y-2 text-rose-300 text-xs">
              <AlertTriangle className="w-6 h-6 mx-auto text-rose-400" />
              <p>{loadError}</p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="py-12 text-center text-slate-400 text-xs">
              No hay archivos que coincidan con este filtro.
            </div>
          ) : (
            <div className="space-y-1.5">
              {filteredItems.map((item) => {
                const isSelected = selectedIds.has(item.id);
                const checkboxDisabled = item.inUse || incompleteUsageScan || isDeleting;
                const usedInSummary = item.usedIn.join(', ');

                return (
                  <label
                    key={item.id}
                    className={`flex items-start gap-3 p-2.5 rounded-lg border transition-colors ${
                      item.inUse
                        ? 'bg-slate-950/50 border-slate-800/80 opacity-85 cursor-not-allowed'
                        : isSelected
                        ? 'bg-rose-950/35 border-rose-500/60 cursor-pointer'
                        : 'bg-slate-950/80 border-slate-800 hover:border-slate-600 cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      disabled={checkboxDisabled}
                      onChange={() => toggleSelect(item)}
                      aria-label={`Seleccionar ${item.name}`}
                      title={
                        item.inUse
                          ? `No se puede borrar: en uso en ${usedInSummary}`
                          : 'Seleccionar para borrar'
                      }
                      className="mt-1 w-4 h-4 accent-rose-500 disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                    />

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="text-xs font-bold text-white truncate max-w-[340px]"
                            title={item.name}
                          >
                            {item.name}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] text-slate-300 shrink-0">
                            {getAssetTypeLabel(item.type, item.mimeType)}
                          </span>
                          {item.inUse ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-950/80 border border-emerald-600/60 text-[10px] font-semibold text-emerald-300 shrink-0">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>En uso</span>
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-amber-950/80 border border-amber-600/50 text-[10px] font-semibold text-amber-300 shrink-0">
                              Sin usar
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-3 text-[11px] font-mono shrink-0">
                          <span
                            className={`font-bold ${
                              item.sizeBytes > LARGE_ASSET_THRESHOLD_BYTES
                                ? 'text-amber-300'
                                : 'text-slate-200'
                            }`}
                          >
                            {formatAssetMb(item.sizeBytes)}
                          </span>
                          <span className="text-slate-400">
                            {formatCloudAssetDate(item.dateIso)}
                          </span>
                        </div>
                      </div>

                      {item.inUse && (
                        <div className="text-[11px] text-emerald-300/90 truncate" title={usedInSummary}>
                          En uso en: <span className="text-slate-200">{usedInSummary}</span>
                        </div>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
};
