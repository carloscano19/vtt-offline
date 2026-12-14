import React, { useEffect, useMemo, useState } from 'react';
import { FolderOpen, Image as ImageIcon, Search, X } from 'lucide-react';
import type { EditorAssetRecord, EditorAssetToolType } from '../../db/dexie';
import type { EditorAssetRef } from '../../types/mapEditor';
import type { EditorDirectoryHandleLike } from '../../modules/mapEditor/localAssetIndexer';
import {
  localThumbnailService,
  ResolvedThumbnail
} from '../../modules/mapEditor/localThumbnailService';
import {
  buildPackFilterOptions,
  buildToolSubfilters,
  filterEditorAssets,
  getEffectiveAssetPackName
} from '../../modules/mapEditor/editorAssetSearch';

const AssetGridThumb: React.FC<{
  asset: EditorAssetRecord;
  folderHandle: EditorDirectoryHandleLike | undefined;
}> = React.memo(({ asset, folderHandle }) => {
  const [thumb, setThumb] = useState<ResolvedThumbnail | null>(() =>
    localThumbnailService.getCachedThumbnailSync(asset.id)
  );

  useEffect(() => {
    let cancelled = false;
    const cached = localThumbnailService.getCachedThumbnailSync(asset.id);
    if (cached) {
      setThumb(cached);
      return;
    }
    setThumb(null);
    localThumbnailService
      .getOrCreateThumbnail(asset, folderHandle)
      .then((res) => {
        if (!cancelled && res) setThumb(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [asset, folderHandle]);

  if (!thumb) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-900 text-slate-600">
        <ImageIcon className="w-5 h-5 opacity-60" />
      </div>
    );
  }

  return (
    <img
      src={thumb.url}
      alt={asset.cleanName}
      loading="lazy"
      decoding="async"
      draggable={false}
      className="w-full h-full object-contain p-0.5"
    />
  );
});

export interface ContextualAssetGridProps {
  title: string;
  assets: readonly EditorAssetRecord[];
  toolType: EditorAssetToolType;
  folderHandles: Readonly<Record<string, EditorDirectoryHandleLike | undefined>>;
  selectedRefs: readonly EditorAssetRef[];
  multiSelect?: boolean;
  onSelectAsset: (asset: EditorAssetRecord, shiftKey: boolean) => void;
  onOpenAdvancedLibrary?: () => void;
  emptyHint?: string;
  /** Filtro opcional por defecto (p. ej. "Naturaleza" vs "Todos los objetos" en Nivel 2/5). */
  subsetToggle?: {
    subsetLabel: string;
    allLabel: string;
    showingAll: boolean;
    onToggleShowAll: (showAll: boolean) => void;
  };
  maxHeightClass?: string;
}

export const ContextualAssetGrid: React.FC<ContextualAssetGridProps> = ({
  title,
  assets,
  toolType,
  folderHandles,
  selectedRefs,
  multiSelect = false,
  onSelectAsset,
  onOpenAdvancedLibrary,
  emptyHint,
  subsetToggle,
  maxHeightClass = 'max-h-60'
}) => {
  const [query, setQuery] = useState('');
  const [subfilterKey, setSubfilterKey] = useState<string | null>(null);
  const [selectedPack, setSelectedPack] = useState<string | null>(null);

  // Al cambiar de tipo/título, limpiar subfiltro si ya no aplica
  useEffect(() => {
    setSubfilterKey(null);
    setQuery('');
  }, [title, toolType]);

  const packOptions = useMemo(() => buildPackFilterOptions(assets), [assets]);

  // Si el pack elegido ya no tiene assets en esta lista, volver a "Todos"
  useEffect(() => {
    if (selectedPack && !packOptions.some((p) => p.name === selectedPack)) {
      setSelectedPack(null);
    }
  }, [selectedPack, packOptions]);

  const packScopedAssets = useMemo(
    () =>
      selectedPack
        ? assets.filter((a) => getEffectiveAssetPackName(a) === selectedPack)
        : assets,
    [assets, selectedPack]
  );

  const subfilters = useMemo(
    () => buildToolSubfilters(packScopedAssets, toolType),
    [packScopedAssets, toolType]
  );

  const filtered = useMemo(
    () =>
      filterEditorAssets(assets, {
        query,
        toolType,
        subfilterKey,
        packName: selectedPack
      }),
    [assets, query, toolType, subfilterKey, selectedPack]
  );

  const selectedKeySet = useMemo(
    () => new Set(selectedRefs.map((r) => `${r.folderId}::${r.relativePath}`)),
    [selectedRefs]
  );

  return (
    <div className="rounded-xl bg-slate-950/85 border border-slate-800 p-2 space-y-2">
      <div className="flex items-center justify-between gap-1.5">
        <span className="text-[11px] font-bold text-slate-200 truncate">{title}</span>
        <span className="text-[10px] font-mono text-slate-400 shrink-0">
          {multiSelect && selectedRefs.length > 1
            ? `${selectedRefs.length} sel.`
            : `${filtered.length}`}
        </span>
      </div>

      {multiSelect && (
        <p className="text-[10px] text-slate-400 leading-snug">
          Clic elige 1 · <strong>Shift+clic</strong> selecciona varios para alternarlos al azar.
        </p>
      )}

      {/* Conmutador Naturaleza / Mobiliario vs Todos los objetos */}
      {subsetToggle && (
        <div className="grid grid-cols-2 gap-1 text-[10px]">
          <button
            type="button"
            onClick={() => {
              subsetToggle.onToggleShowAll(false);
              setSubfilterKey(null);
            }}
            className={`py-1 px-1.5 rounded-md font-semibold cursor-pointer transition-colors ${
              !subsetToggle.showingAll
                ? 'bg-emerald-600/40 border border-emerald-400/70 text-emerald-100'
                : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            {subsetToggle.subsetLabel}
          </button>
          <button
            type="button"
            onClick={() => {
              subsetToggle.onToggleShowAll(true);
              setSubfilterKey(null);
            }}
            className={`py-1 px-1.5 rounded-md font-semibold cursor-pointer transition-colors ${
              subsetToggle.showingAll
                ? 'bg-sky-600/40 border border-sky-400/70 text-sky-100'
                : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            {subsetToggle.allLabel}
          </button>
        </div>
      )}

      {/* Filtro por pack (FA Starter, DnDungeon...) para no mezclar estilos */}
      {packOptions.length > 0 && (
        <div className="flex items-center gap-1.5 text-[10px]">
          <span className="text-slate-400 font-semibold shrink-0">Pack:</span>
          <select
            aria-label={`Filtrar por pack en ${title}`}
            value={selectedPack || ''}
            onChange={(e) => {
              setSelectedPack(e.target.value || null);
              setSubfilterKey(null);
            }}
            className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded-md px-1.5 py-1 text-[10px] text-slate-200 focus:outline-none focus:border-sky-500 cursor-pointer"
          >
            <option value="">Todos ({assets.length})</option>
            {packOptions.map((pack) => (
              <option key={pack.name} value={pack.name}>
                {pack.name} ({pack.count})
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Buscador */}
      <div className="relative">
        <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          aria-label={`Buscar en ${title}`}
          placeholder="Buscar..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full bg-slate-900 border border-slate-700 rounded-md pl-7 pr-6 py-1 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Limpiar búsqueda"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Subcategorías / etiquetas */}
      {subfilters.length > 0 && (
        <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto overflow-x-hidden">
          <button
            type="button"
            onClick={() => setSubfilterKey(null)}
            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
              subfilterKey === null
                ? 'bg-sky-600 text-white'
                : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            Todas
          </button>
          {subfilters.slice(0, 28).map((sub) => (
            <button
              key={sub.key}
              type="button"
              onClick={() => setSubfilterKey((curr) => (curr === sub.key ? null : sub.key))}
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                subfilterKey === sub.key
                  ? 'bg-amber-600 text-white'
                  : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              {sub.label} <span className="opacity-70 font-mono">{sub.count}</span>
            </button>
          ))}
        </div>
      )}

      {/* Rejilla de miniaturas grandes */}
      {assets.length === 0 ? (
        <div className="py-4 px-2 text-center space-y-2 text-[11px] text-slate-400">
          <p>{emptyHint || 'No hay assets de este tipo cargados todavía.'}</p>
          {onOpenAdvancedLibrary && (
            <button
              type="button"
              onClick={onOpenAdvancedLibrary}
              className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Abrir Biblioteca avanzada</span>
            </button>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-3 text-center text-[11px] text-slate-400">
          Sin resultados para «{query}».
        </div>
      ) : (
        <div
          style={{ contain: 'layout paint' }}
          className={`isolate grid grid-cols-3 gap-1.5 ${maxHeightClass} overflow-y-auto overflow-x-hidden overscroll-contain pr-0.5`}
        >
          {filtered.slice(0, 180).map((asset) => {
            const key = `${asset.folderId}::${asset.relativePath}`;
            const isSel = selectedKeySet.has(key);
            return (
              <button
                key={asset.id}
                type="button"
                onClick={(e) => onSelectAsset(asset, e.shiftKey)}
                title={`${asset.cleanName}${multiSelect ? ' (Shift+clic para añadir/quitar)' : ''}`}
                className={`rounded-lg overflow-hidden border flex flex-col bg-slate-900 text-left cursor-pointer transition-all ${
                  isSel
                    ? 'border-sky-400 ring-2 ring-sky-400/60 bg-sky-950/50'
                    : 'border-slate-800 hover:border-slate-500'
                }`}
              >
                <div
                  className="w-full aspect-square overflow-hidden flex items-center justify-center"
                  style={{
                    backgroundImage:
                      'linear-gradient(45deg, #1e293b 25%, transparent 25%), linear-gradient(-45deg, #1e293b 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1e293b 75%), linear-gradient(-45deg, transparent 75%, #1e293b 75%)',
                    backgroundSize: '10px 10px',
                    backgroundPosition: '0 0, 0 5px, 5px -5px, -5px 0px',
                    backgroundColor: '#0f172a'
                  }}
                >
                  <AssetGridThumb asset={asset} folderHandle={folderHandles[asset.folderId]} />
                </div>
                <div className="px-1 py-0.5 text-[9px] text-slate-200 truncate w-full">
                  {asset.cleanName}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
