import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Play, Search, Volume2, VolumeX } from 'lucide-react';
import { getAllAssets } from '../../../../db/dexie';
import type { ResolveAttackOutput } from '../../../../modules/dtp/dtpCalculator';
import {
  BUILTIN_SFX_LIST,
  SFX_CATEGORIES,
  SFX_CATEGORY_MAP,
  SfxCategoryId,
  SfxEntry,
  customAssetToSfxEntry,
  filterSfxEntries,
  getSuggestedSfxForAttackResult,
  isCustomSfxAsset
} from '../../../../modules/audio/sfxCatalog';
import { sfxManager } from '../../../../modules/audio/sfxManager';

interface CombatSfxBarProps {
  attackResult: ResolveAttackOutput | null;
  largeMode?: boolean;
}

export const CombatSfxBar: React.FC<CombatSfxBarProps> = ({ attackResult, largeMode = false }) => {
  const [customEntries, setCustomEntries] = useState<SfxEntry[]>([]);
  const [volume, setVolume] = useState<number>(() => sfxManager.getVolume());
  const [recentIds, setRecentIds] = useState<string[]>(() => sfxManager.getRecentIds());
  const [selectedId, setSelectedId] = useState<string>(BUILTIN_SFX_LIST[2]?.id ?? BUILTIN_SFX_LIST[0].id);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<SfxCategoryId | 'all'>('all');
  const [lastPlayedId, setLastPlayedId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const loadCustomSfx = async () => {
    try {
      const assets = await getAllAssets();
      const sfxAssets = assets.filter((a) => isCustomSfxAsset(a)).map(customAssetToSfxEntry);
      setCustomEntries(sfxAssets);
    } catch {
      // Dexie no disponible
    }
  };

  useEffect(() => {
    loadCustomSfx();
    const unsubSfx = sfxManager.subscribe(() => {
      setVolume(sfxManager.getVolume());
      setRecentIds(sfxManager.getRecentIds());
    });
    const onLibraryChanged = () => {
      loadCustomSfx();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('vtt:sfx-library-changed', onLibraryChanged);
    }
    return () => {
      unsubSfx();
      if (typeof window !== 'undefined') {
        window.removeEventListener('vtt:sfx-library-changed', onLibraryChanged);
      }
    };
  }, []);

  useEffect(() => {
    if (!dropdownOpen) return;
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [dropdownOpen]);

  const allEntries = useMemo<SfxEntry[]>(
    () => [...BUILTIN_SFX_LIST, ...customEntries],
    [customEntries]
  );

  const entriesById = useMemo(() => {
    const map = new Map<string, SfxEntry>();
    for (const item of allEntries) {
      map.set(item.id, item);
    }
    return map;
  }, [allEntries]);

  const selectedEntry = entriesById.get(selectedId) ?? allEntries[0];

  const suggestedButtons = useMemo(
    () => getSuggestedSfxForAttackResult(attackResult, allEntries),
    [attackResult, allEntries]
  );

  const recentEntries = useMemo(
    () => recentIds.map((id) => entriesById.get(id)).filter((e): e is SfxEntry => Boolean(e)),
    [recentIds, entriesById]
  );

  const filteredGrouped = useMemo(() => {
    const filtered = filterSfxEntries(allEntries, searchQuery, categoryFilter);
    return SFX_CATEGORIES.map((cat) => ({
      category: cat,
      items: filtered.filter((item) => item.category === cat.id)
    })).filter((g) => g.items.length > 0);
  }, [allEntries, searchQuery, categoryFilter]);

  const handlePlay = (soundId: string) => {
    setSelectedId(soundId);
    setLastPlayedId(soundId);
    sfxManager.playAsMaster(soundId).catch(() => {});
    setTimeout(() => {
      setLastPlayedId((curr) => (curr === soundId ? null : curr));
    }, 450);
  };

  const handleVolumeChange = (nextVol: number) => {
    setVolume(nextVol);
    sfxManager.setVolume(nextVol);
  };

  const volumePct = Math.round(volume * 100);

  return (
    <div
      ref={containerRef}
      data-combat-sfx-bar="true"
      className="pt-2 mt-1.5 border-t border-slate-800/90 space-y-1.5"
    >
      {/* Cabecera: 🔊 Sonido + volumen independiente de efectos */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[10px] font-bold uppercase tracking-wide text-sky-300 flex items-center gap-1">
          <span>🔊 Sonido</span>
        </span>

        <div className="flex items-center gap-1.5" title="Volumen de efectos de sonido (independiente de la música)">
          <button
            type="button"
            onClick={() => handleVolumeChange(volume > 0 ? 0 : 0.75)}
            className="text-slate-400 hover:text-sky-300 transition-colors cursor-pointer"
            aria-label={volume > 0 ? 'Silenciar efectos de sonido' : 'Activar efectos de sonido'}
          >
            {volume > 0 ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5 text-rose-400" />}
          </button>
          <input
            type="range"
            aria-label="Volumen de efectos de sonido"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
            className="w-16 sm:w-20 accent-sky-500 cursor-pointer h-1.5"
          />
          <span className="text-[10px] font-mono text-slate-400 w-7 text-right">{volumePct}%</span>
        </div>
      </div>

      {/* Botones rápidos SUGERIDOS según el resultado (nunca suenan solos) */}
      <div className="flex flex-wrap items-center gap-1" data-sfx-suggestions="true">
        <span className="text-[9px] uppercase tracking-wider text-slate-500 mr-0.5">Sugeridos:</span>
        {suggestedButtons.map((btn) => {
          const active = lastPlayedId === btn.sfx.id;
          return (
            <button
              key={`${btn.label}-${btn.sfx.id}`}
              type="button"
              onClick={() => handlePlay(btn.sfx.id)}
              className={`px-2 py-0.5 rounded border text-[10px] font-semibold transition-all cursor-pointer flex items-center gap-1 ${
                active
                  ? 'bg-sky-500 border-sky-300 text-slate-950 scale-95'
                  : 'bg-slate-800/90 hover:bg-sky-900/60 border-slate-700 hover:border-sky-500/70 text-slate-200 hover:text-white'
              }`}
              title={`Reproducir: ${btn.sfx.name}`}
            >
              <Play className="w-2.5 h-2.5 fill-current shrink-0" />
              <span>{btn.label}</span>
            </button>
          );
        })}
      </div>

      {/* Desplegable con buscador por categorías + botón ▶ */}
      <div className="relative flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setDropdownOpen((v) => !v)}
          aria-expanded={dropdownOpen}
          aria-label="Elegir efecto de sonido"
          className="flex-1 min-w-0 flex items-center justify-between gap-1.5 bg-slate-900 hover:bg-slate-800/90 border border-slate-700 hover:border-sky-500/60 rounded px-2 py-1 text-[11px] text-slate-200 transition-colors cursor-pointer"
        >
          <span className="truncate flex items-center gap-1">
            <span>{SFX_CATEGORY_MAP[selectedEntry.category]?.emoji}</span>
            <span className="truncate">{selectedEntry.name}</span>
            {selectedEntry.source === 'custom' && (
              <span className="text-[9px] px-1 rounded bg-indigo-900/70 text-indigo-200 border border-indigo-500/40 shrink-0">
                Propio
              </span>
            )}
          </span>
          <ChevronDown className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${dropdownOpen ? 'rotate-180' : ''}`} />
        </button>

        <button
          type="button"
          onClick={() => handlePlay(selectedEntry.id)}
          aria-label="Reproducir sonido seleccionado"
          title={`Reproducir "${selectedEntry.name}" en máster y jugadores remotos`}
          className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 active:scale-95 text-white text-[11px] font-bold flex items-center gap-1 shadow transition-all cursor-pointer shrink-0"
        >
          <Play className="w-3 h-3 fill-current" />
          {largeMode && <span>Reproducir</span>}
        </button>

        {dropdownOpen && (
          <div className="absolute left-0 right-0 bottom-full mb-1 z-40 bg-slate-900 border border-slate-600 rounded-lg shadow-2xl p-2 space-y-2">
            {/* Buscador */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2 top-2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar sonido o categoría..."
                aria-label="Buscar efecto de sonido"
                autoFocus
                className="w-full bg-slate-950 border border-slate-700 rounded pl-7 pr-2 py-1 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>

            {/* Filtros por categoría */}
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`px-1.5 py-0.5 rounded text-[9px] font-semibold cursor-pointer ${
                  categoryFilter === 'all'
                    ? 'bg-sky-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                Todas
              </button>
              {SFX_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className={`px-1.5 py-0.5 rounded text-[9px] font-semibold cursor-pointer ${
                    categoryFilter === cat.id
                      ? 'bg-sky-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {cat.emoji} {cat.label}
                </button>
              ))}
            </div>

            {/* Lista agrupada por categorías */}
            <div className={`${largeMode ? 'max-h-56' : 'max-h-44'} overflow-y-auto space-y-1.5 pr-0.5`}>
              {filteredGrouped.length === 0 ? (
                <div className="text-[11px] text-slate-500 text-center py-3">
                  Sin sonidos coincidentes.
                </div>
              ) : (
                filteredGrouped.map((group) => (
                  <div key={group.category.id} className="space-y-0.5">
                    <div className="text-[9px] font-bold uppercase tracking-wider text-slate-400 px-1 pt-0.5">
                      {group.category.emoji} {group.category.label}
                    </div>
                    {group.items.map((item) => {
                      const isSel = item.id === selectedEntry.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            handlePlay(item.id);
                            setDropdownOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded text-left text-[11px] transition-colors cursor-pointer ${
                            isSel
                              ? 'bg-sky-900/60 text-sky-100 border border-sky-500/40'
                              : 'hover:bg-slate-800 text-slate-200'
                          }`}
                        >
                          <span className="truncate flex items-center gap-1.5">
                            <Play className="w-2.5 h-2.5 text-sky-400 fill-current shrink-0" />
                            <span className="truncate">{item.name}</span>
                          </span>
                          {item.source === 'custom' && (
                            <span className="text-[9px] px-1 rounded bg-indigo-900/70 text-indigo-200 shrink-0">
                              Propio
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Recientes (últimos 5 usados) */}
      {recentEntries.length > 0 && (
        <div className="flex flex-wrap items-center gap-1" data-sfx-recents="true">
          <span className="text-[9px] uppercase tracking-wider text-slate-500 mr-0.5">Recientes:</span>
          {recentEntries.map((item) => (
            <button
              key={`recent-${item.id}`}
              type="button"
              onClick={() => handlePlay(item.id)}
              className="px-1.5 py-0.5 rounded bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 hover:border-sky-500/60 text-[10px] text-slate-300 hover:text-white transition-colors cursor-pointer max-w-[130px] truncate"
              title={`Repetir: ${item.name}`}
            >
              {SFX_CATEGORY_MAP[item.category]?.emoji} {item.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
