import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Flag,
  HardDrive,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import {
  CloudAssetUsageEntry,
  CloudCleanupFilter,
  CloudCleanupGameSourceSummary,
  CloudCleanupTypeFilter,
  LARGE_ASSET_THRESHOLD_BYTES,
  LocalOnlyAssetEntry,
  computeEndAdventureCandidates,
  computeFreedBytesForIds,
  computeSelectedFreedBytes,
  deleteEndAdventureAssets,
  deleteUnusedCloudAssets,
  fetchCloudAssetUsageReport,
  filterCloudAssetUsage,
  filterLocalOnlyAssets,
  formatAssetMb,
  formatCloudAssetDate,
  getAssetTypeLabel,
  getSelectableUnusedIds,
  getUploadableLocalOnlyIds,
  toggleAssetKeepProtection
} from '../../../modules/sync/cloudStorageCleanup';
import { cloudSync } from '../../../modules/sync/cloudSync';
import { resolveAssetProtection } from '../../../modules/sync/assetProtection';
import { useUIStore } from '../../../stores/useUIStore';

interface CloudStorageCleanupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDeleted?: () => void;
  /** Opcional (útil para tests SSR): lista inicial precargada. */
  initialItems?: CloudAssetUsageEntry[];
  /** Opcional (útil para tests SSR): lista inicial de assets «Solo en local». */
  initialLocalOnlyItems?: LocalOnlyAssetEntry[];
  /** Opcional (útil para tests SSR): filtro inicial. */
  initialFilter?: CloudCleanupFilter;
  /** Opcional (útil para tests SSR): texto de búsqueda inicial. */
  initialSearchQuery?: string;
  /** Opcional (útil para tests SSR): selección inicial. */
  initialSelectedIds?: string[];
  /** Opcional (útil para tests SSR): renderizar inline sin portal. */
  disablePortal?: boolean;
}

export const CloudStorageCleanupModal: React.FC<CloudStorageCleanupModalProps> = ({
  isOpen,
  onClose,
  onDeleted,
  initialItems,
  initialLocalOnlyItems,
  initialFilter,
  initialSearchQuery,
  initialSelectedIds,
  disablePortal
}) => {
  const addToast = useUIStore((s) => s.addToast);

  const [items, setItems] = useState<CloudAssetUsageEntry[]>(() => initialItems ?? []);
  const [localOnlyItems, setLocalOnlyItems] = useState<LocalOnlyAssetEntry[]>(
    () => initialLocalOnlyItems ?? []
  );
  const [uploadingIds, setUploadingIds] = useState<Set<string>>(() => new Set());
  const [gameSources, setGameSources] = useState<CloudCleanupGameSourceSummary[]>([]);
  const [totalBytes, setTotalBytes] = useState(() =>
    initialItems ? initialItems.reduce((acc, i) => acc + i.sizeBytes, 0) : 0
  );
  const [warnings, setWarnings] = useState<string[]>([]);
  const [incompleteUsageScan, setIncompleteUsageScan] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<CloudCleanupFilter>(() => initialFilter ?? 'all');
  const [typeFilter, setTypeFilter] = useState<CloudCleanupTypeFilter>('all');
  const [searchQuery, setSearchQuery] = useState(() => initialSearchQuery ?? '');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(initialSelectedIds ?? [])
  );
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [togglingPinId, setTogglingPinId] = useState<string | null>(null);

  // Estado del flujo guiado "Terminar aventura"
  const [endAdventureOpen, setEndAdventureOpen] = useState(false);
  const [keepGameSourceIds, setKeepGameSourceIds] = useState<Set<string>>(() => new Set(['current']));
  const [includeUnusedMedia, setIncludeUnusedMedia] = useState(false);
  const [confirmingEndAdventure, setConfirmingEndAdventure] = useState(false);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setConfirmingDelete(false);
    setConfirmingEndAdventure(false);
    try {
      const report = await fetchCloudAssetUsageReport();
      setItems(report.items);
      setLocalOnlyItems(report.localOnlyItems);
      setGameSources(report.gameSources);
      setTotalBytes(report.totalBytes);
      setWarnings(report.warnings);
      setIncompleteUsageScan(report.incompleteUsageScan);

      // Por defecto en "Terminar aventura", conservar la partida abierta ahora
      setKeepGameSourceIds((prev) => {
        const validIds = new Set(report.gameSources.map((s) => s.id));
        const kept = new Set<string>();
        for (const id of prev) {
          if (validIds.has(id)) kept.add(id);
        }
        if (kept.size === 0) {
          const current = report.gameSources.find((s) => s.isCurrentGame);
          if (current) kept.add(current.id);
        }
        return kept;
      });

      // Limpiar selección de IDs que ya no existen, están en uso o están protegidos
      setSelectedIds((prev) => {
        const next = new Set<string>();
        const selectableIds = new Set(
          report.items.filter((i) => !i.inUse && !i.isProtected).map((i) => i.id)
        );
        for (const id of prev) {
          if (selectableIds.has(id)) next.add(id);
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
    if (!isOpen || initialItems) return;
    setSelectedIds(new Set());
    setFilter('all');
    setTypeFilter('all');
    setSearchQuery('');
    setConfirmingDelete(false);
    setEndAdventureOpen(false);
    setIncludeUnusedMedia(false);
    setConfirmingEndAdventure(false);
    setKeepGameSourceIds(new Set(['current']));
    loadReport();
  }, [isOpen, initialItems, loadReport]);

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

  const isLocalOnlyView = filter === 'local_only';

  const filteredItems = useMemo(
    () => (isLocalOnlyView ? [] : filterCloudAssetUsage(items, filter, typeFilter, searchQuery)),
    [items, filter, typeFilter, searchQuery, isLocalOnlyView]
  );

  const filteredLocalOnlyItems = useMemo(
    () => filterLocalOnlyAssets(localOnlyItems, typeFilter, searchQuery),
    [localOnlyItems, typeFilter, searchQuery]
  );

  const uploadableLocalOnlyIds = useMemo(
    () => getUploadableLocalOnlyIds(localOnlyItems, typeFilter, searchQuery),
    [localOnlyItems, typeFilter, searchQuery]
  );

  const handleUploadLocalAsset = async (assetId: string) => {
    if (uploadingIds.has(assetId)) return;
    setUploadingIds((prev) => new Set(prev).add(assetId));
    try {
      await cloudSync.retryUpload(assetId);
      await loadReport();
      onDeleted?.();
    } finally {
      setUploadingIds((prev) => {
        const next = new Set(prev);
        next.delete(assetId);
        return next;
      });
    }
  };

  const handleUploadAllPendingLocal = async () => {
    if (uploadableLocalOnlyIds.length === 0 || uploadingIds.size > 0) return;
    const ids = [...uploadableLocalOnlyIds];
    setUploadingIds(new Set(ids));
    try {
      await cloudSync.retryUploads(ids);
      await loadReport();
      onDeleted?.();
    } finally {
      setUploadingIds(new Set());
    }
  };

  const unusedCount = useMemo(() => items.filter((i) => !i.inUse).length, [items]);
  const over5MbCount = useMemo(
    () => items.filter((i) => i.sizeBytes > LARGE_ASSET_THRESHOLD_BYTES).length,
    [items]
  );
  const typeCounts = useMemo(() => {
    const counts = { map: 0, image: 0, video: 0, audio: 0 };
    for (const item of items) {
      counts[item.cleanupCategory] += 1;
    }
    return counts;
  }, [items]);

  const freedBytes = useMemo(
    () => computeSelectedFreedBytes(items, selectedIds),
    [items, selectedIds]
  );

  const visibleSelectableUnusedIds = useMemo(
    () => getSelectableUnusedIds(items, filter, typeFilter, searchQuery),
    [items, filter, typeFilter, searchQuery]
  );

  const endAdventureCandidates = useMemo(
    () => computeEndAdventureCandidates(items, keepGameSourceIds, includeUnusedMedia),
    [items, keepGameSourceIds, includeUnusedMedia]
  );

  const endAdventureFreedBytes = useMemo(
    () =>
      computeFreedBytesForIds(
        items,
        new Set(endAdventureCandidates.map((item) => item.id))
      ),
    [items, endAdventureCandidates]
  );

  const toggleSelect = (item: CloudAssetUsageEntry) => {
    if (item.inUse || item.isProtected || incompleteUsageScan || isDeleting) return;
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

  const handleTogglePin = async (item: CloudAssetUsageEntry) => {
    if (togglingPinId || isDeleting) return;
    setTogglingPinId(item.id);
    try {
      const hasAuto = item.autoProtectionReasons.length > 0;
      const nextTags = await toggleAssetKeepProtection(
        item.id,
        item.tags,
        item.protectionMode,
        hasAuto
      );
      const nextProt = resolveAssetProtection(
        nextTags,
        hasAuto
          ? {
              playerToken: item.autoProtectionReasons.includes('Token de jugador'),
              bestiaryToken: item.autoProtectionReasons.includes('Vinculado al bestiario'),
              reasons: item.autoProtectionReasons
            }
          : null
      );

      setItems((prev) =>
        prev.map((row) =>
          row.id === item.id
            ? {
                ...row,
                tags: nextTags,
                isProtected: nextProt.isProtected,
                protectionMode: nextProt.mode,
                protectionReason: nextProt.reason
              }
            : row
        )
      );

      if (nextProt.isProtected) {
        setSelectedIds((prev) => {
          if (!prev.has(item.id)) return prev;
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
      }
      setConfirmingDelete(false);
      setConfirmingEndAdventure(false);
    } finally {
      setTogglingPinId(null);
    }
  };

  const handleSelectAllVisibleUnused = () => {
    if (incompleteUsageScan || isDeleting) return;
    // Selecciona ÚNICAMENTE lo visible con los filtros actuales y nunca lo protegido
    setSelectedIds(new Set(visibleSelectableUnusedIds));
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

  const handleToggleKeepGameSource = (sourceId: string) => {
    setKeepGameSourceIds((prev) => {
      const next = new Set(prev);
      if (next.has(sourceId)) {
        next.delete(sourceId);
      } else {
        next.add(sourceId);
      }
      return next;
    });
    setConfirmingEndAdventure(false);
  };

  const handleConfirmEndAdventure = async () => {
    if (endAdventureCandidates.length === 0 || incompleteUsageScan || isDeleting) return;
    setIsDeleting(true);
    try {
      const res = await deleteEndAdventureAssets(
        items,
        keepGameSourceIds,
        includeUnusedMedia
      );
      setConfirmingEndAdventure(false);

      if (res.deletedIds.length > 0) {
        addToast(
          `Aventura limpiada: borrados ${res.deletedIds.length} archivo(s) (${formatAssetMb(res.freedBytes)} liberados)`,
          'success',
          4000
        );
      }
      if (res.failedIds.length > 0) {
        addToast(
          `No se pudieron borrar ${res.failedIds.length} archivo(s).`,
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
              onClick={() => {
                setEndAdventureOpen((v) => !v);
                setConfirmingDelete(false);
                setConfirmingEndAdventure(false);
              }}
              disabled={loading || isDeleting}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                endAdventureOpen
                  ? 'bg-amber-600 hover:bg-amber-500 text-white'
                  : 'bg-amber-950/70 hover:bg-amber-900/80 border border-amber-600/60 text-amber-200'
              }`}
              title="Limpiar mapas antiguos de aventuras terminadas conservando las partidas elegidas"
            >
              <Flag className="w-3.5 h-3.5" />
              <span>Terminar aventura</span>
            </button>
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

        {/* Panel guiado "Terminar aventura" */}
        {endAdventureOpen && (
          <div className="px-4 py-3 bg-amber-950/25 border-b border-amber-700/50 space-y-3 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-bold text-amber-200 flex items-center gap-1.5">
                  <Flag className="w-3.5 h-3.5 text-amber-400" />
                  <span>Terminar aventura · Limpieza rápida de mapas</span>
                </div>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Selecciona qué partidas quieres conservar. Por defecto solo se borrarán <strong>Mapas</strong> que no usen esas partidas y nunca archivos con 📌 Protegido.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEndAdventureOpen(false);
                  setConfirmingEndAdventure(false);
                }}
                className="text-slate-400 hover:text-white text-[11px] px-2 py-0.5 rounded bg-slate-800/80 cursor-pointer shrink-0"
              >
                Cerrar asistente
              </button>
            </div>

            {/* Partidas a conservar */}
            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-slate-300">
                Partidas a conservar:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {gameSources.map((src) => {
                  const checked = keepGameSourceIds.has(src.id);
                  return (
                    <label
                      key={src.id}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                        checked
                          ? 'bg-emerald-950/60 border-emerald-500/60 text-emerald-200'
                          : 'bg-slate-900/80 border-slate-700 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isDeleting}
                        onChange={() => handleToggleKeepGameSource(src.id)}
                        className="accent-emerald-500 w-3.5 h-3.5"
                      />
                      <span>{src.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Casilla opcional para incluir imágenes y vídeos sin usar ni 📌 */}
            <label className="inline-flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={includeUnusedMedia}
                disabled={isDeleting}
                onChange={(e) => {
                  setIncludeUnusedMedia(e.target.checked);
                  setConfirmingEndAdventure(false);
                }}
                className="accent-amber-500 w-3.5 h-3.5"
              />
              <span>Incluir también imágenes y vídeos sin usar y sin 📌</span>
            </label>

            {/* Vista previa de la lista y MB a liberar */}
            <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-300">
                  Se borrarían <strong className="text-white">{endAdventureCandidates.length}</strong> archivo(s) · Se liberan:{' '}
                  <strong className="text-emerald-300 font-mono">{formatAssetMb(endAdventureFreedBytes)}</strong>
                </span>
                <button
                  type="button"
                  disabled={
                    endAdventureCandidates.length === 0 || incompleteUsageScan || isDeleting
                  }
                  onClick={() => setConfirmingEndAdventure(true)}
                  className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>
                    Borrar {endAdventureCandidates.length} ({formatAssetMb(endAdventureFreedBytes)})
                  </span>
                </button>
              </div>

              {endAdventureCandidates.length === 0 ? (
                <p className="text-[11px] text-slate-400">
                  No hay archivos elegibles para borrar con las partidas seleccionadas.
                </p>
              ) : (
                <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                  {endAdventureCandidates.map((cand) => (
                    <div
                      key={cand.id}
                      className="flex items-center justify-between gap-2 text-[11px] px-2 py-1 rounded bg-slate-900/90 border border-slate-800/80"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-slate-300 shrink-0">
                          {getAssetTypeLabel(cand.type, cand.mimeType)}
                        </span>
                        <span className="truncate text-slate-200" title={cand.name}>
                          {cand.name}
                        </span>
                      </div>
                      <span className="font-mono text-amber-300 shrink-0">
                        {formatAssetMb(cand.sizeBytes)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Confirmación antes de borrar en Terminar aventura */}
              {confirmingEndAdventure && endAdventureCandidates.length > 0 && (
                <div className="rounded-lg bg-rose-950/85 border border-rose-500/70 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-100">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>
                      ¿Confirmas borrar definitivamente <strong>{endAdventureCandidates.length}</strong> archivo(s) y liberar{' '}
                      <strong>{formatAssetMb(endAdventureFreedBytes)}</strong>? Esta acción no se puede deshacer.
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => setConfirmingEndAdventure(false)}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={handleConfirmEndAdventure}
                      className="px-3 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>{isDeleting ? 'Borrando...' : 'Sí, confirmar borrado'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Resumen de espacio a liberar + filtros + acción de borrado */}
        <div className="px-4 py-2.5 bg-slate-900/95 border-b border-slate-800 space-y-2">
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
              {visibleSelectableUnusedIds.length > 0 && !incompleteUsageScan && (
                <button
                  type="button"
                  onClick={handleSelectAllVisibleUnused}
                  disabled={isDeleting}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs cursor-pointer"
                >
                  Seleccionar sin usar ({visibleSelectableUnusedIds.length})
                </button>
              )}
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={handleClearSelection}
                  disabled={isDeleting}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white text-xs cursor-pointer"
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

          {/* Buscador por nombre, etiqueta o partida en uso */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setConfirmingDelete(false);
                }}
                placeholder="Buscar por nombre…"
                aria-label="Buscar por nombre en la nube"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-8 pr-8 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />
              {searchQuery.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setConfirmingDelete(false);
                  }}
                  aria-label="Limpiar búsqueda"
                  title="Limpiar búsqueda"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {searchQuery.trim().length > 0 && (
              <span className="text-[11px] font-medium text-sky-300 whitespace-nowrap shrink-0">
                {(() => {
                  const count = isLocalOnlyView
                    ? filteredLocalOnlyItems.length
                    : filteredItems.length;
                  return `${count} ${count === 1 ? 'resultado' : 'resultados'}`;
                })()}
              </span>
            )}
          </div>

          {/* Filtros de estado/tamaño */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                { id: 'all', label: `Todo (${items.length})` },
                { id: 'unused', label: `Sin usar (${unusedCount})` },
                { id: 'over_5mb', label: `Más de 5 MB (${over5MbCount})` },
                { id: 'local_only', label: `Solo en local (${localOnlyItems.length})` }
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-3 py-1 rounded-full font-semibold transition-colors cursor-pointer ${
                  filter === f.id
                    ? f.id === 'local_only'
                      ? 'bg-amber-600 text-white'
                      : 'bg-sky-600 text-white'
                    : f.id === 'local_only' && localOnlyItems.length > 0
                      ? 'bg-amber-950/70 hover:bg-amber-900/70 text-amber-200 border border-amber-600/50'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                }`}
              >
                {f.label}
              </button>
            ))}

            <span className="h-4 w-px bg-slate-700 mx-1 hidden sm:inline-block" aria-hidden="true" />

            {/* Filtros por tipo */}
            {(
              [
                { id: 'all', label: 'Todos los tipos' },
                { id: 'map', label: `Mapas (${typeCounts.map})` },
                { id: 'image', label: `Imágenes/tokens (${typeCounts.image})` },
                { id: 'video', label: `Vídeos (${typeCounts.video})` },
                { id: 'audio', label: `Audio (${typeCounts.audio})` }
              ] as const
            ).map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => setTypeFilter(tf.id)}
                className={`px-2.5 py-1 rounded-full font-semibold transition-colors cursor-pointer ${
                  typeFilter === tf.id
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-800/90 hover:bg-slate-700 text-slate-300'
                }`}
              >
                {tf.label}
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
          ) : isLocalOnlyView ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <span className="text-[11px] text-slate-400">
                  Assets en este navegador sin fila propia en la nube ({filteredLocalOnlyItems.length}).
                </span>
                <button
                  type="button"
                  disabled={uploadableLocalOnlyIds.length === 0 || uploadingIds.size > 0}
                  onClick={handleUploadAllPendingLocal}
                  className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {uploadingIds.size > 0 ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>
                    Subir todos los pendientes ({uploadableLocalOnlyIds.length})
                  </span>
                </button>
              </div>

              {filteredLocalOnlyItems.length === 0 ? (
                <div className="py-10 text-center text-slate-400 text-xs space-y-1">
                  {searchQuery.trim().length > 0 ? (
                    <p className="text-slate-200 font-medium">
                      Nada coincide con &quot;{searchQuery.trim()}&quot; en local
                    </p>
                  ) : (
                    <p>Todos los assets locales están sincronizados con la nube.</p>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {filteredLocalOnlyItems.map((loc) => {
                    const isUploading = uploadingIds.has(loc.id);
                    const canUpload = loc.status === 'pending' || loc.status === 'failed';
                    return (
                      <div
                        key={loc.id}
                        className={`flex items-start justify-between gap-3 p-2.5 rounded-lg border ${
                          loc.status === 'failed'
                            ? 'bg-rose-950/30 border-rose-700/60'
                            : loc.status === 'equivalent'
                              ? 'bg-slate-950/60 border-slate-700/70'
                              : 'bg-slate-950/80 border-slate-800'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="text-xs font-bold text-white truncate max-w-[300px]"
                              title={loc.name}
                            >
                              {loc.name}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] text-slate-300 shrink-0">
                              {getAssetTypeLabel(loc.type, loc.mimeType)}
                            </span>
                            <span className="font-mono text-[11px] text-amber-300 shrink-0">
                              {formatAssetMb(loc.sizeBytes)}
                            </span>
                          </div>
                          <div className="text-[11px]">
                            {loc.status === 'failed' ? (
                              <span className="text-rose-300">
                                Falló: {loc.errorMessage || 'Error de subida'}
                              </span>
                            ) : loc.status === 'equivalent' ? (
                              <span className="text-sky-300">
                                Ya está en la nube como &quot;{loc.equivalentCloudName}&quot;
                              </span>
                            ) : (
                              <span className="text-amber-300">Pendiente de subir</span>
                            )}
                          </div>
                        </div>

                        {canUpload && (
                          <button
                            type="button"
                            disabled={isUploading}
                            onClick={() => handleUploadLocalAsset(loc.id)}
                            className="px-2.5 py-1 rounded-lg bg-sky-700 hover:bg-sky-600 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
                          >
                            {isUploading ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Upload className="w-3.5 h-3.5" />
                            )}
                            <span>Subir</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="py-12 text-center text-slate-400 text-xs space-y-1">
              {searchQuery.trim().length > 0 ? (
                <>
                  <p className="text-slate-200 font-medium">
                    Nada coincide con &quot;{searchQuery.trim()}&quot; en la nube
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Puede que ese elemento solo esté en local o quede fuera de los filtros activos.
                  </p>
                </>
              ) : (
                <p>No hay archivos que coincidan con este filtro.</p>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              {filteredItems.map((item) => {
                const isSelected = selectedIds.has(item.id) && !item.isProtected && !item.inUse;
                const checkboxDisabled =
                  item.inUse || item.isProtected || incompleteUsageScan || isDeleting;
                const usedInSummary = item.usedIn.join(', ');
                const isPinBusy = togglingPinId === item.id;

                return (
                  <div
                    key={item.id}
                    className={`flex items-start gap-3 p-2.5 rounded-lg border transition-colors ${
                      item.isProtected
                        ? 'bg-indigo-950/30 border-indigo-700/50'
                        : item.inUse
                        ? 'bg-slate-950/50 border-slate-800/80 opacity-85'
                        : isSelected
                        ? 'bg-rose-950/35 border-rose-500/60'
                        : 'bg-slate-950/80 border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    <label
                      className={`mt-0.5 flex items-center gap-1.5 shrink-0 ${
                        checkboxDisabled ? 'cursor-not-allowed' : 'cursor-pointer'
                      }`}
                      title={
                        item.isProtected
                          ? `Protegido (${item.protectionReason || 'Conservar'})`
                          : item.inUse
                          ? `No se puede borrar: en uso en ${usedInSummary}`
                          : 'Seleccionar para borrar'
                      }
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={checkboxDisabled}
                        onChange={() => toggleSelect(item)}
                        aria-label={`Seleccionar ${item.name}`}
                        className="w-4 h-4 accent-rose-500 disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                      />
                      {item.isProtected && (
                        <span className="text-[10px] font-semibold text-indigo-300">
                          Protegido
                        </span>
                      )}
                    </label>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span
                            className="text-xs font-bold text-white truncate max-w-[300px]"
                            title={item.name}
                          >
                            {item.name}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] text-slate-300 shrink-0">
                            {getAssetTypeLabel(item.type, item.mimeType)}
                          </span>
                          {item.protectionMode === 'manual' && (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-950/90 border border-indigo-500/60 text-[10px] font-semibold text-indigo-200 shrink-0"
                              title="Marcado para conservar"
                            >
                              <ShieldCheck className="w-3 h-3" />
                              <span>📌 Protegido</span>
                            </span>
                          )}
                          {item.protectionMode === 'auto' && (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-950/90 border border-sky-500/60 text-[10px] font-semibold text-sky-200 shrink-0"
                              title={`Protección automática: ${item.protectionReason}`}
                            >
                              <span>📌 auto</span>
                              {item.protectionReason && (
                                <span className="text-sky-300/90 font-normal">
                                  · {item.protectionReason}
                                </span>
                              )}
                            </span>
                          )}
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

                        <div className="flex items-center gap-2.5 text-[11px] font-mono shrink-0">
                          <button
                            type="button"
                            disabled={isPinBusy || isDeleting}
                            onClick={() => handleTogglePin(item)}
                            aria-label={
                              item.isProtected
                                ? `Quitar protección a ${item.name}`
                                : `Proteger ${item.name} para conservar`
                            }
                            title={
                              item.protectionMode === 'auto'
                                ? `Quitar protección automática (${item.protectionReason})`
                                : item.protectionMode === 'manual'
                                ? 'Quitar marca 📌 Conservar'
                                : 'Marcar con 📌 para conservar (nunca se borra en limpiezas)'
                            }
                            className={`px-1.5 py-0.5 rounded border text-[11px] font-sans transition-colors cursor-pointer disabled:opacity-50 ${
                              item.isProtected
                                ? 'bg-indigo-600/35 border-indigo-400/70 text-indigo-100 hover:bg-indigo-600/55'
                                : 'bg-slate-800/80 border-slate-700 text-slate-400 hover:text-white hover:border-slate-500'
                            }`}
                          >
                            {isPinBusy ? '…' : '📌'}
                          </button>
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
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  if (!disablePortal && typeof document !== 'undefined' && document.body) {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
};
