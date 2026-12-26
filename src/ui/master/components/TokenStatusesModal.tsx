import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Plus,
  Minus,
  Trash2,
  Eye,
  EyeOff,
  Sparkles,
  Clock,
  Infinity as InfinityIcon,
  Search,
  Flame,
  Sliders
} from 'lucide-react';
import { useGameStore } from '../../../stores/useGameStore';
import { useUIStore } from '../../../stores/useUIStore';
import {
  DEFAULT_STATUS_DESCRIPTIONS,
  type StatusModifierStatKey,
  type TokenStatusModifiers
} from '../../../types/entity';
import {
  formatStatusModifiersSummary,
  normalizeStatusModifiers,
  STATUS_MODIFIER_KEYS
} from '../../../modules/dtp/statusModifiers';
import {
  buildAvailableStatusNames,
  compareStatusesEs,
  filterStatusNames,
  getFrequentStatuses,
  hasExactStatusMatch
} from '../../../modules/combat/statusSorting';

interface StatusOptionItem {
  value: string;
  label: string;
  isCustomCreate: boolean;
}

type ModifierDraft = Record<StatusModifierStatKey, string>;

const EMPTY_MODIFIER_DRAFT: ModifierDraft = {
  BO: '',
  BD: '',
  BL: '',
  BM: '',
  BDM: '',
  MM: ''
};

function modifiersToDraft(mods?: TokenStatusModifiers): ModifierDraft {
  return {
    BO: mods?.BO ? String(mods.BO) : '',
    BD: mods?.BD ? String(mods.BD) : '',
    BL: mods?.BL ? String(mods.BL) : '',
    BM: mods?.BM ? String(mods.BM) : '',
    BDM: mods?.BDM ? String(mods.BDM) : '',
    MM: mods?.MM ? String(mods.MM) : ''
  };
}

function draftToModifiers(draft: ModifierDraft): TokenStatusModifiers | undefined {
  return normalizeStatusModifiers(draft);
}

export const TokenStatusesModal: React.FC = () => {
  const editingTokenId = useUIStore((s) => s.editingTokenStatusesId);
  const setEditingTokenId = useUIStore((s) => s.setEditingTokenStatusesId);
  const addToast = useUIStore((s) => s.addToast);

  const entities = useGameStore((s) => s.game.entities);
  const statusUsageCounts = useGameStore((s) => s.game.statusUsageCounts);
  const token = useGameStore((s) =>
    editingTokenId ? s.game.entities.find((e) => e.id === editingTokenId && e.type === 'token') : undefined
  );
  const addTokenStatus = useGameStore((s) => s.addTokenStatus);
  const removeTokenStatus = useGameStore((s) => s.removeTokenStatus);
  const updateTokenStatus = useGameStore((s) => s.updateTokenStatus);

  // Estado del formulario y buscador
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [isInfinite, setIsInfinite] = useState<boolean>(false);
  const [turns, setTurns] = useState<number>(1);
  const [visibleToPlayers, setVisibleToPlayers] = useState<boolean>(true);
  const [newModsOpen, setNewModsOpen] = useState<boolean>(false);
  const [newModsAll, setNewModsAll] = useState<string>('');
  const [newModsDraft, setNewModsDraft] = useState<ModifierDraft>(EMPTY_MODIFIER_DRAFT);
  const [editingModsStatusId, setEditingModsStatusId] = useState<string | null>(null);
  const [editModsAll, setEditModsAll] = useState<string>('');
  const [editModsDraft, setEditModsDraft] = useState<ModifierDraft>(EMPTY_MODIFIER_DRAFT);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Lista completa ordenada alfabéticamente en español (incluyendo Dormido y personalizados)
  const availableStatuses = useMemo(
    () => buildAvailableStatusNames(entities, statusUsageCounts),
    [entities, statusUsageCounts]
  );

  // Top 6 estados más usados en la partida para añadir con un clic
  const frequentStatuses = useMemo(
    () => getFrequentStatuses(statusUsageCounts, entities, 6),
    [statusUsageCounts, entities]
  );

  // Opciones filtradas + opción de crear personalizado si no existe coincidencia exacta
  const filteredOptions = useMemo<StatusOptionItem[]>(() => {
    const matches = filterStatusNames(availableStatuses, searchQuery);
    const items: StatusOptionItem[] = matches.map((name) => ({
      value: name,
      label: name,
      isCustomCreate: false
    }));
    const trimmed = searchQuery.trim();
    if (trimmed && !hasExactStatusMatch(availableStatuses, trimmed)) {
      items.push({
        value: trimmed,
        label: `Crear personalizado: "${trimmed}"`,
        isCustomCreate: true
      });
    }
    return items;
  }, [availableStatuses, searchQuery]);

  // Reiniciar índice activo al cambiar el filtro o abrir para otro token
  useEffect(() => {
    setActiveIndex(0);
  }, [searchQuery, editingTokenId]);

  useEffect(() => {
    if (editingTokenId) {
      setSearchQuery('');
      setActiveIndex(0);
      setNewModsOpen(false);
      setNewModsAll('');
      setNewModsDraft(EMPTY_MODIFIER_DRAFT);
      setEditingModsStatusId(null);
      setEditModsAll('');
      setEditModsDraft(EMPTY_MODIFIER_DRAFT);
      // Enfocar buscador al abrir para teclear de inmediato
      const id = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 20);
      return () => window.clearTimeout(id);
    }
  }, [editingTokenId]);

  // Mantener la opción resaltada visible al navegar con flechas
  useEffect(() => {
    const el = optionRefs.current[activeIndex];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, filteredOptions.length]);

  // Cerrar con Escape (si el buscador está vacío)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEditingTokenId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setEditingTokenId]);

  if (!editingTokenId || !token) return null;

  const currentStatuses = Array.isArray(token.statuses)
    ? [...token.statuses].sort((a, b) => compareStatusesEs(a.type, b.type))
    : [];

  const safeActiveIndex =
    filteredOptions.length > 0 ? Math.min(activeIndex, filteredOptions.length - 1) : -1;
  const activeOption = safeActiveIndex >= 0 ? filteredOptions[safeActiveIndex] : null;

  const commitAddStatus = (statusType: string) => {
    const finalType = statusType.trim();
    if (!finalType) {
      addToast('Introduce o elige un estado', 'warning', 2500);
      return;
    }

    const parsedMods = draftToModifiers(newModsDraft);
    addTokenStatus(token.id, {
      type: finalType,
      turnsRemaining: isInfinite ? null : Math.max(1, turns),
      visibleToPlayers,
      ...(parsedMods ? { modifiers: parsedMods } : {})
    });

    addToast(`Estado "${finalType}" añadido a ${token.name}`, 'info', 2000);
    setSearchQuery('');
    setActiveIndex(0);
    setNewModsAll('');
    setNewModsDraft(EMPTY_MODIFIER_DRAFT);
    searchInputRef.current?.focus();
  };

  const handleAddStatus = (e: React.FormEvent) => {
    e.preventDefault();
    if (activeOption) {
      commitAddStatus(activeOption.value);
    } else if (searchQuery.trim()) {
      commitAddStatus(searchQuery.trim());
    } else {
      addToast('Introduce o elige un estado', 'warning', 2500);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredOptions.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filteredOptions.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredOptions.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filteredOptions.length) % filteredOptions.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeOption) {
        commitAddStatus(activeOption.value);
      } else if (searchQuery.trim()) {
        commitAddStatus(searchQuery.trim());
      }
    } else if (e.key === 'Escape' && searchQuery) {
      e.preventDefault();
      e.stopPropagation();
      setSearchQuery('');
      setActiveIndex(0);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4 select-none animate-in fade-in duration-150"
      onClick={() => setEditingTokenId(null)}
    >
      <div
        className="bg-slate-900 border border-slate-700 rounded-xl p-5 max-w-md w-full shadow-2xl text-slate-200 space-y-4 max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera del modal */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2 text-amber-400 font-bold text-base">
            <Sparkles className="w-5 h-5 text-amber-400" />
            <span>Estados de {token.name}</span>
          </div>
          <button
            type="button"
            onClick={() => setEditingTokenId(null)}
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            title="Cerrar (Esc)"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Fila superior de estados frecuentes (6 más usados en la partida) para añadir con un clic */}
        <div className="space-y-1.5" data-testid="frequent-statuses-row">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300/90 uppercase tracking-wider">
            <Flame className="w-3.5 h-3.5 text-amber-400" />
            <span>Frecuentes (clic para añadir)</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {frequentStatuses.map((stName) => (
              <button
                key={`freq-${stName}`}
                type="button"
                onClick={() => commitAddStatus(stName)}
                className="px-2.5 py-1 rounded-full text-xs font-medium bg-slate-800 hover:bg-amber-500/20 text-slate-100 hover:text-amber-200 border border-slate-700 hover:border-amber-400/70 transition-colors cursor-pointer"
                title={DEFAULT_STATUS_DESCRIPTIONS[stName] || `Añadir "${stName}" con un clic`}
              >
                + {stName}
              </button>
            ))}
          </div>
        </div>

        {/* Lista de estados activos */}
        <div className="space-y-2 border-t border-slate-800 pt-3">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Estados activos ({currentStatuses.length})
          </div>

          {currentStatuses.length === 0 ? (
            <div className="p-3 rounded-lg bg-slate-800/40 border border-slate-800 text-center text-xs text-slate-400">
              No hay estados o condiciones activas en este token.
            </div>
          ) : (
            <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
              {currentStatuses.map((st) => {
                const modSummary = formatStatusModifiersSummary(st.modifiers);
                const isEditingMods = editingModsStatusId === st.id;
                return (
                <div
                  key={st.id}
                  className="p-2 rounded-lg bg-slate-800/70 border border-slate-700/80 text-xs space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <span className="font-semibold text-white">{st.type}</span>
                    {modSummary && (
                      <span
                        className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-950/70 border border-amber-600/40 text-amber-200"
                        title="Modificadores activos (solo máster)"
                      >
                        {modSummary}
                      </span>
                    )}
                    <div className="inline-flex items-center gap-0.5 bg-slate-900 border border-slate-700 rounded p-0.5">
                      {/* Botón decrementar turnos (elimina si llega a 0) */}
                      <button
                        type="button"
                        onClick={() => {
                          if (st.turnsRemaining === null) {
                            updateTokenStatus(token.id, st.id, { turnsRemaining: 1 });
                          } else if (st.turnsRemaining <= 1) {
                            removeTokenStatus(token.id, st.id);
                            addToast(`Estado "${st.type}" eliminado de ${token.name}`, 'info', 1500);
                          } else {
                            updateTokenStatus(token.id, st.id, { turnsRemaining: st.turnsRemaining - 1 });
                          }
                        }}
                        className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                        title={st.turnsRemaining === 1 ? 'Reducir a 0 (elimina el estado)' : 'Reducir 1 turno'}
                      >
                        <Minus className="w-3 h-3" />
                      </button>

                      {/* Botón alternar infinito y número */}
                      <button
                        type="button"
                        onClick={() => {
                          const nextVal = st.turnsRemaining === null ? 1 : null;
                          updateTokenStatus(token.id, st.id, { turnsRemaining: nextVal });
                        }}
                        className="text-[11px] font-mono px-1.5 py-0.5 rounded text-amber-300 hover:text-amber-200 hover:bg-slate-800 transition-colors cursor-pointer"
                        title={
                          st.turnsRemaining === null
                            ? 'Pulsar para asignar turnos (inicia en 1)'
                            : 'Pulsar para duración infinita (∞)'
                        }
                      >
                        {st.turnsRemaining !== null ? `${st.turnsRemaining} t.` : '∞'}
                      </button>

                      {/* Botón incrementar turnos */}
                      <button
                        type="button"
                        onClick={() => {
                          const nextVal = st.turnsRemaining === null ? 1 : st.turnsRemaining + 1;
                          updateTokenStatus(token.id, st.id, { turnsRemaining: nextVal });
                        }}
                        className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                        title="Aumentar 1 turno"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {/* Botón ver/editar modificadores de este estado */}
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditingMods) {
                          setEditingModsStatusId(null);
                        } else {
                          setEditingModsStatusId(st.id);
                          setEditModsAll('');
                          setEditModsDraft(modifiersToDraft(st.modifiers));
                        }
                      }}
                      className={`px-1.5 py-1 rounded text-[10px] font-medium flex items-center gap-1 border transition-colors cursor-pointer ${
                        isEditingMods || modSummary
                          ? 'bg-amber-950/70 border-amber-500/60 text-amber-200'
                          : 'bg-slate-900/70 border-slate-700 text-slate-300 hover:text-white hover:border-slate-500'
                      }`}
                      title="Ver o editar modificadores a la ficha mientras dure este estado"
                    >
                      <Sliders className="w-3 h-3" />
                      <span>Modificadores</span>
                    </button>

                    {/* Botón cambiar visibilidad a jugadores */}
                    <button
                      type="button"
                      onClick={() =>
                        updateTokenStatus(token.id, st.id, {
                          visibleToPlayers: st.visibleToPlayers === false
                        })
                      }
                      className={`p-1 rounded text-xs transition-colors ${
                        st.visibleToPlayers !== false
                          ? 'text-emerald-400 hover:text-emerald-300'
                          : 'text-slate-500 hover:text-slate-400'
                      }`}
                      title={
                        st.visibleToPlayers !== false
                          ? 'Visible para los jugadores (clic para ocultar)'
                          : 'Oculto para los jugadores (clic para hacer visible)'
                      }
                    >
                      {st.visibleToPlayers !== false ? (
                        <Eye className="w-4 h-4" />
                      ) : (
                        <EyeOff className="w-4 h-4" />
                      )}
                    </button>

                    {/* Botón eliminar estado */}
                    <button
                      type="button"
                      onClick={() => removeTokenStatus(token.id, st.id)}
                      className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-950/40 transition-colors"
                      title="Eliminar estado"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  </div>

                  {isEditingMods && (
                    <div className="pt-2 border-t border-slate-700/70 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] text-amber-300 font-semibold">
                          Modificadores de "{st.type}" (vacío o 0 = sin efecto)
                        </span>
                        <label className="flex items-center gap-1 text-[10px] text-slate-300">
                          <span>Todos:</span>
                          <input
                            type="number"
                            aria-label="Aplicar a todos los modificadores"
                            placeholder="0"
                            value={editModsAll}
                            onChange={(e) => {
                              const v = e.target.value;
                              setEditModsAll(v);
                              setEditModsDraft({
                                BO: v,
                                BD: v,
                                BL: v,
                                BM: v,
                                BDM: v,
                                MM: v
                              });
                            }}
                            className="w-14 bg-slate-950 border border-amber-600/50 rounded px-1.5 py-0.5 text-[11px] font-mono text-center text-white focus:outline-none focus:border-amber-400"
                          />
                        </label>
                      </div>
                      <div className="grid grid-cols-6 gap-1">
                        {STATUS_MODIFIER_KEYS.map((key) => (
                          <div key={key}>
                            <label className="block text-[9px] text-slate-400 text-center font-semibold mb-0.5">
                              {key}
                            </label>
                            <input
                              type="number"
                              aria-label={`Modificador ${key}`}
                              placeholder="0"
                              value={editModsDraft[key]}
                              onChange={(e) =>
                                setEditModsDraft((prev) => ({ ...prev, [key]: e.target.value }))
                              }
                              className="w-full bg-slate-950 border border-slate-700 rounded px-1 py-0.5 text-[11px] font-mono text-center text-white focus:outline-none focus:border-amber-400"
                            />
                          </div>
                        ))}
                      </div>
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingModsStatusId(null)}
                          className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-700 text-[10px] text-slate-300 cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            updateTokenStatus(token.id, st.id, {
                              modifiers: draftToModifiers(editModsDraft)
                            });
                            setEditingModsStatusId(null);
                            addToast(`Modificadores de "${st.type}" actualizados (Ctrl+Z para deshacer)`, 'info', 2000);
                          }}
                          className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[10px] cursor-pointer"
                        >
                          Guardar
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Formulario con buscador navegable con flechas y Enter */}
        <form onSubmit={handleAddStatus} className="border-t border-slate-800 pt-3 space-y-3">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Añadir condición o estado
          </div>

          <div className="space-y-2">
            {/* Buscador de estado */}
            <div className="space-y-1.5">
              <label htmlFor="status-search-input" className="text-xs text-slate-300">
                Buscar o escribir estado
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="status-search-input"
                  ref={searchInputRef}
                  type="text"
                  role="combobox"
                  aria-expanded="true"
                  aria-controls="status-search-listbox"
                  aria-activedescendant={
                    safeActiveIndex >= 0 ? `status-option-${safeActiveIndex}` : undefined
                  }
                  placeholder='Buscar estado (ej. "que" → Quemado) o escribir uno nuevo...'
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  autoComplete="off"
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg pl-8 pr-7 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setActiveIndex(0);
                      searchInputRef.current?.focus();
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    aria-label="Limpiar búsqueda"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Lista filtrada ordenada alfabéticamente en español */}
              <div
                id="status-search-listbox"
                role="listbox"
                aria-label="Estados disponibles"
                className="max-h-40 overflow-y-auto rounded-lg border border-slate-700/80 bg-slate-950/70 divide-y divide-slate-800/60"
              >
                {filteredOptions.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-slate-500 text-center">
                    Sin resultados
                  </div>
                ) : (
                  filteredOptions.map((opt, idx) => {
                    const isActive = idx === safeActiveIndex;
                    const desc = !opt.isCustomCreate ? DEFAULT_STATUS_DESCRIPTIONS[opt.value] : undefined;
                    return (
                      <button
                        key={`${opt.isCustomCreate ? 'custom' : 'std'}-${opt.value}`}
                        id={`status-option-${idx}`}
                        ref={(el) => {
                          optionRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => setActiveIndex(idx)}
                        onDoubleClick={() => commitAddStatus(opt.value)}
                        className={`w-full text-left px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-amber-500/20 text-amber-200 font-semibold'
                            : 'text-slate-200 hover:bg-slate-800/80'
                        }`}
                        title={desc}
                      >
                        <span className="truncate">
                          {opt.isCustomCreate ? (
                            <span className="text-amber-300">+ {opt.label}</span>
                          ) : (
                            opt.label
                          )}
                        </span>
                        {isActive && (
                          <span className="text-[10px] text-amber-400/90 font-mono shrink-0">
                            Enter ↵
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
              <p className="text-[10px] text-slate-500">
                Usa ↑ / ↓ para elegir y Enter (o doble clic) para añadir.
              </p>
            </div>

            {/* Contador de turnos y opción sin límite */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <div className="space-y-1">
                <label className="text-xs text-slate-300 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  <span>Turnos de duración</span>
                </label>
                <input
                  type="number"
                  min="1"
                  value={turns}
                  disabled={isInfinite}
                  onChange={(e) => setTurns(Math.max(1, parseInt(e.target.value) || 1))}
                  className={`w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-amber-500 ${
                    isInfinite ? 'opacity-40 cursor-not-allowed' : ''
                  }`}
                />
              </div>

              <div className="flex flex-col justify-end pb-1">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isInfinite}
                    onChange={(e) => setIsInfinite(e.target.checked)}
                    className="accent-amber-500 rounded cursor-pointer"
                  />
                  <span className="flex items-center gap-1">
                    <InfinityIcon className="w-3.5 h-3.5 text-amber-400" />
                    <span>Sin límite (∞)</span>
                  </span>
                </label>
              </div>
            </div>

            {/* Checkbox visible para jugadores */}
            <div className="pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={visibleToPlayers}
                  onChange={(e) => setVisibleToPlayers(e.target.checked)}
                  className="accent-emerald-500 rounded cursor-pointer"
                />
                <span className="flex items-center gap-1">
                  <Eye className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Visible para jugadores</span>
                </span>
              </label>
            </div>

            {/* Sección opcional: Modificadores mientras dure el estado */}
            <div className="pt-1 border-t border-slate-800/80 space-y-2">
              <button
                type="button"
                onClick={() => setNewModsOpen((v) => !v)}
                className="w-full flex items-center justify-between text-xs text-amber-300 hover:text-amber-200 font-medium cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5" />
                  <span>Modificadores mientras dure (opcional)</span>
                </span>
                <span className="text-[10px] text-slate-400">
                  {newModsOpen ? 'Ocultar' : 'Añadir'}
                </span>
              </button>
              {newModsOpen && (
                <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-700/80 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-slate-400">
                      Vacío o 0 = sin efecto (admite negativos)
                    </span>
                    <label className="flex items-center gap-1.5 text-[11px] text-amber-200 font-semibold">
                      <span>Todos:</span>
                      <input
                        type="number"
                        aria-label="Todos los modificadores"
                        placeholder="0"
                        value={newModsAll}
                        onChange={(e) => {
                          const v = e.target.value;
                          setNewModsAll(v);
                          setNewModsDraft({
                            BO: v,
                            BD: v,
                            BL: v,
                            BM: v,
                            BDM: v,
                            MM: v
                          });
                        }}
                        className="w-16 bg-slate-900 border border-amber-500/60 rounded px-1.5 py-0.5 text-xs font-mono text-center text-white focus:outline-none focus:border-amber-400"
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-6 gap-1.5">
                    {STATUS_MODIFIER_KEYS.map((key) => (
                      <div key={key}>
                        <label className="block text-[10px] text-slate-400 text-center font-semibold mb-0.5">
                          {key}
                        </label>
                        <input
                          type="number"
                          aria-label={`Nuevo modificador ${key}`}
                          placeholder="0"
                          value={newModsDraft[key]}
                          onChange={(e) =>
                            setNewModsDraft((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                          className="w-full bg-slate-900 border border-slate-700 rounded px-1 py-1 text-xs font-mono text-center text-white focus:outline-none focus:border-amber-400"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Botones de acción del formulario */}
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingTokenId(null)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 transition-colors"
            >
              Cerrar
            </button>
            <button
              type="submit"
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 shadow transition-colors flex items-center gap-1"
            >
              <Plus className="w-4 h-4" />
              <span>{activeOption ? `Añadir "${activeOption.value}"` : 'Añadir'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
