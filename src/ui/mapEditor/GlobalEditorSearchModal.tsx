import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BrickWall,
  Droplets,
  Layers,
  Paintbrush,
  Route,
  Search,
  Sun,
  Trees,
  X
} from 'lucide-react';
import type { EditorAssetRecord } from '../../db/dexie';
import {
  GlobalSearchGroupKey,
  GlobalSearchResultItem,
  searchGlobalEditorCatalog
} from '../../modules/mapEditor/globalEditorSearch';

export interface GlobalEditorSearchModalProps {
  isOpen: boolean;
  assets: readonly EditorAssetRecord[];
  onClose: () => void;
  onSelectResult: (item: GlobalSearchResultItem) => void;
}

const GROUP_ICONS: Record<GlobalSearchGroupKey, React.ComponentType<{ className?: string }>> = {
  liquid: Droplets,
  terrain: Paintbrush,
  floor: Layers,
  path: Route,
  object: Trees,
  wall_portal: BrickWall,
  light: Sun
};

const GROUP_BADGE_COLORS: Record<GlobalSearchGroupKey, string> = {
  liquid: 'text-sky-300 bg-sky-950/80 border-sky-700/60',
  terrain: 'text-emerald-300 bg-emerald-950/80 border-emerald-700/60',
  floor: 'text-indigo-300 bg-indigo-950/80 border-indigo-700/60',
  path: 'text-cyan-300 bg-cyan-950/80 border-cyan-700/60',
  object: 'text-amber-300 bg-amber-950/80 border-amber-700/60',
  wall_portal: 'text-rose-300 bg-rose-950/80 border-rose-700/60',
  light: 'text-yellow-300 bg-yellow-950/80 border-yellow-700/60'
};

export const GlobalEditorSearchModal: React.FC<GlobalEditorSearchModalProps> = ({
  isOpen,
  assets,
  onClose,
  onSelectResult
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const groups = useMemo(
    () => searchGlobalEditorCatalog(query, assets, { maxPerGroup: 8 }),
    [query, assets]
  );

  const flatItems = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!isOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (flatItems.length > 0) {
        setActiveIndex((prev) => (prev + 1) % flatItems.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (flatItems.length > 0) {
        setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = flatItems[activeIndex];
      if (chosen) {
        onSelectResult(chosen);
        onClose();
      }
    }
  };

  let runningIndex = 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Buscador global del editor de mapas"
      onClick={onClose}
      className="fixed inset-0 z-[90] bg-slate-950/75 backdrop-blur-xs flex items-start justify-center pt-[10vh] px-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[74vh]"
      >
        {/* Campo de búsqueda */}
        <div className="px-3.5 py-2.5 bg-slate-950 border-b border-slate-800 flex items-center gap-2.5">
          <Search className="w-4 h-4 text-sky-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Busca en español o inglés: agua, árbol, mesa, puerta, antorcha, roca…"
            aria-label="Buscar assets, líquidos y luces"
            className="flex-1 bg-transparent text-sm text-white placeholder-slate-400 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Limpiar búsqueda"
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] font-mono text-slate-400">
            Esc
          </kbd>
        </div>

        {/* Resultados agrupados por cómo se usa */}
        <div className="flex-1 overflow-y-auto p-2 space-y-3">
          {groups.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No hay resultados para «<span className="text-slate-200">{query}</span>».
              <div className="mt-1 text-[11px] text-slate-500">
                Prueba con palabras como agua, árbol, roca, puerta, mesa, cama o antorcha.
              </div>
            </div>
          ) : (
            groups.map((group) => {
              const Icon = GROUP_ICONS[group.key];
              return (
                <div key={group.key} className="space-y-1">
                  <div className="px-2 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <span className="flex items-center gap-1.5">
                      <Icon className="w-3.5 h-3.5 text-slate-300" />
                      <span>{group.label}</span>
                    </span>
                    <span className="font-mono text-slate-500">{group.items.length}</span>
                  </div>
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const idx = runningIndex++;
                      const isActive = idx === activeIndex;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => {
                            onSelectResult(item);
                            onClose();
                          }}
                          className={`w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                            isActive
                              ? 'bg-sky-600/30 border border-sky-500/60 text-white'
                              : 'border border-transparent text-slate-200 hover:bg-slate-800/80'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {item.swatchHex ? (
                              <span
                                className="w-4 h-4 rounded-full border border-white/30 shrink-0"
                                style={{ backgroundColor: item.swatchHex }}
                              />
                            ) : (
                              <Icon className="w-4 h-4 text-slate-400 shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div className="text-xs font-semibold truncate">{item.label}</div>
                              <div className="text-[10px] text-slate-400 truncate">
                                {item.subtitle}
                              </div>
                            </div>
                          </div>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold shrink-0 ${
                              GROUP_BADGE_COLORS[group.key]
                            }`}
                          >
                            {group.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Pie de atajos */}
        <div className="px-3.5 py-1.5 bg-slate-950 border-t border-slate-800 flex items-center justify-between text-[10px] text-slate-400">
          <span>↑↓ navegar · Enter abrir nivel y herramienta</span>
          <span>Sinónimos ES ↔ EN activos</span>
        </div>
      </div>
    </div>
  );
};
