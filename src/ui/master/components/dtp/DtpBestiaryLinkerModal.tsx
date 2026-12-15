import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, BookOpen, Check, Database, Eye, EyeOff, RefreshCw, Search, X } from 'lucide-react';
import {
  loadMasterSectionExpanded,
  resolveSpoilerListVisibility,
  saveMasterSectionExpanded
} from '../../../../modules/settings/masterSpoilerGuard';
import { useGameStore } from '../../../../stores/useGameStore';
import { useUIStore } from '../../../../stores/useUIStore';
import {
  ARMOR_NAMES,
  BESTIARY_LEVEL_PRESETS,
  DtpMonster,
  TABLE_META
} from '../../../../modules/dtp/dtpTables';
import {
  BestiaryLoadResult,
  findBestiaryMatchForTokenName,
  loadBestiary,
  searchBestiary
} from '../../../../modules/dtp/bestiaryService';
import { createTokenDtpFromMonster, formatMonsterPvOriginHint } from '../../../../modules/dtp/tokenDtpHelpers';
import { interpolateMonsterStats } from '../../../../modules/dtp/dtpCalculator';

export const DtpBestiaryLinkerModal: React.FC = () => {
  const tokenId = useUIStore((s) => s.dtpBestiaryLinkerTokenId);
  const closeDtpBestiaryLinker = useUIStore((s) => s.closeDtpBestiaryLinker);
  const addToast = useUIStore((s) => s.addToast);

  const entities = useGameStore((s) => s.game.entities);
  const linkTokenToBestiaryMonster = useGameStore((s) => s.linkTokenToBestiaryMonster);

  const token = useMemo(
    () => (tokenId ? entities.find((e) => e.id === tokenId && e.type === 'token') || null : null),
    [entities, tokenId]
  );

  const [bestiaryState, setBestiaryState] = useState<BestiaryLoadResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [isListExpanded, setIsListExpanded] = useState<boolean>(() =>
    loadMasterSectionExpanded('bestiary')
  );
  const toggleListExpanded = (next: boolean) => {
    setIsListExpanded(saveMasterSectionExpanded('bestiary', next));
  };
  const [selectedId, setSelectedId] = useState<string>('');
  const [levelRatio, setLevelRatio] = useState<number>(0.4);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const fetchBestiary = async (forceRefresh = false) => {
    setLoading(true);
    try {
      const res = await loadBestiary({ forceRefresh });
      setBestiaryState(res);
      return res;
    } finally {
      setLoading(false);
    }
  };

  // Cargar bestiario y prefiltrar por el nombre del token cada vez que se abre
  useEffect(() => {
    if (!token) return;
    const initialQuery = (token.name || '').trim();
    setQuery(initialQuery);
    setLevelRatio(0.4);

    let cancelled = false;
    fetchBestiary(false).then((res) => {
      if (cancelled || !res) return;
      const bestMatch = findBestiaryMatchForTokenName(initialQuery, res.monsters);
      const filtered = searchBestiary(res.monsters, initialQuery);
      if (bestMatch) {
        setSelectedId(bestMatch.id);
      } else if (filtered.length > 0) {
        setSelectedId(filtered[0].id);
      } else if (res.monsters.length > 0) {
        setSelectedId(res.monsters[0].id);
      }
    });

    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }, 40);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [token?.id]);

  // Cerrar con Escape
  useEffect(() => {
    if (!token) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeDtpBestiaryLinker();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [token, closeDtpBestiaryLinker]);

  const filteredMonsters = useMemo(() => {
    const list = bestiaryState?.monsters || [];
    return searchBestiary(list, query);
  }, [bestiaryState, query]);

  // Si la criatura seleccionada no está en el filtro actual pero hay coincidencias, seleccionar la primera
  useEffect(() => {
    if (filteredMonsters.length > 0 && !filteredMonsters.some((m) => m.id === selectedId)) {
      setSelectedId(filteredMonsters[0].id);
    }
  }, [filteredMonsters, selectedId]);

  const selectedMonster: DtpMonster | null = useMemo(() => {
    const list = bestiaryState?.monsters || [];
    return (
      filteredMonsters.find((m) => m.id === selectedId) ||
      list.find((m) => m.id === selectedId) ||
      filteredMonsters[0] ||
      list[0] ||
      null
    );
  }, [bestiaryState, filteredMonsters, selectedId]);

  const previewDtp = useMemo(() => {
    if (!selectedMonster) return null;
    return createTokenDtpFromMonster(selectedMonster, levelRatio).dtp;
  }, [selectedMonster, levelRatio]);

  if (!token) return null;

  const isSupabaseOk = bestiaryState?.source === 'supabase';
  const count = bestiaryState?.monsters.length ?? 0;

  const handleConfirmLink = () => {
    if (!selectedMonster) return;
    linkTokenToBestiaryMonster(token.id, selectedMonster, levelRatio, {
      makeEnemy: true,
      syncMovementBudget: true
    });
    addToast(
      `«${token.name}» vinculado a ${selectedMonster.name} (Enemigo)`,
      'success',
      3000
    );
    closeDtpBestiaryLinker();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 select-none"
      onClick={closeDtpBestiaryLinker}
      role="dialog"
      aria-modal="true"
      aria-label={`Vincular ${token.name} al bestiario`}
    >
      <div
        className="bg-slate-900 border border-amber-500/50 rounded-xl shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera */}
        <div className="px-4 py-3 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-amber-300 truncate">
              🐉 Vincular «{token.name}» al bestiario
            </h3>
            <p className="text-xs text-slate-400">
              Rellena BO, BD, BL, BM, BDM, MM, PV, armadura y acciones, y pasa el token a Enemigo.
            </p>
          </div>
          <button
            type="button"
            onClick={closeDtpBestiaryLinker}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white text-sm font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
            title="Cerrar"
          >
            <X className="w-4 h-4" />
            <span>Cerrar</span>
          </button>
        </div>

        {/* Estado de la fuente del bestiario */}
        {bestiaryState && (
          <div
            className={`px-4 py-2 text-xs border-b flex items-center justify-between gap-2 ${
              isSupabaseOk
                ? 'bg-emerald-950/40 border-emerald-800/50 text-emerald-200'
                : 'bg-rose-950/60 border-rose-700/60 text-rose-200'
            }`}
          >
            <div className="flex items-start gap-2 min-w-0">
              {isSupabaseOk ? (
                <Database className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <span className="font-bold">
                  {isSupabaseOk
                    ? `Bestiario: Supabase (${count} criaturas)`
                    : `Bestiario local (${count}): no se pudo leer Supabase`}
                </span>
                {!isSupabaseOk && bestiaryState.warning && (
                  <span className="block text-[11px] text-rose-300/90 mt-0.5">
                    Motivo: {bestiaryState.warning}
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => fetchBestiary(true)}
              disabled={loading}
              className="px-2.5 py-1 rounded bg-slate-800/90 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1 cursor-pointer shrink-0"
              title="Reintentar carga desde Supabase"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Recargar</span>
            </button>
          </div>
        )}

        {/* Buscador */}
        <div className="p-4 border-b border-slate-800 bg-slate-950/40 space-y-2">
          <div className="relative flex items-center gap-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              aria-label="Buscar criatura en el bestiario"
              placeholder="Buscar criatura (ej. araña, trasgo, orco, dragón...)"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-9 pr-20 py-2.5 text-[15px] text-white focus:outline-none focus:border-amber-400"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Limpiar
              </button>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
            <div>
              {resolveSpoilerListVisibility(isListExpanded, query).showItems ? (
                <>
                  {filteredMonsters.length}{' '}
                  {filteredMonsters.length === 1 ? 'criatura encontrada' : 'criaturas encontradas'}
                </>
              ) : (
                <span>Lista oculta para evitar spoilers. Escribe para buscar o pulsa Mostrar todo.</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => toggleListExpanded(!isListExpanded)}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
            >
              {isListExpanded ? (
                <>
                  <EyeOff className="w-3 h-3" />
                  <span>Ocultar</span>
                </>
              ) : (
                <>
                  <Eye className="w-3 h-3" />
                  <span>Mostrar todo</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Cuerpo en dos columnas: lista de criaturas + deslizador de nivel y vista previa */}
        {(() => {
          const { showItems } = resolveSpoilerListVisibility(isListExpanded, query);
          if (!showItems) {
            return (
              <div className="flex-1 p-8 text-center flex flex-col items-center justify-center gap-3 text-slate-400">
                <p className="text-xs max-w-sm">
                  El bestiario está plegado por defecto para no mostrar spoilers de otras criaturas. Escribe un nombre en el buscador o pulsa el botón para desplegarlo.
                </p>
                <button
                  type="button"
                  onClick={() => toggleListExpanded(true)}
                  className="px-4 py-2 rounded-lg bg-amber-700 hover:bg-amber-600 text-white text-xs font-semibold flex items-center gap-1.5 border border-amber-500/60 cursor-pointer"
                >
                  <Eye className="w-4 h-4" />
                  <span>Mostrar todo ({count})</span>
                </button>
              </div>
            );
          }
          return (
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[240px_1fr] divide-y md:divide-y-0 md:divide-x divide-slate-800 overflow-hidden">
          {/* Lista de criaturas */}
          <div className="overflow-y-auto p-2.5 space-y-1 max-h-56 md:max-h-none bg-slate-950/30">
            {filteredMonsters.map((m) => {
              const isSelected = selectedMonster?.id === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedId(m.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-amber-600/30 border border-amber-400/70 text-white'
                      : 'bg-slate-900/60 hover:bg-slate-800 border border-transparent text-slate-200'
                  }`}
                >
                  <div className="text-[15px] font-bold leading-snug">{m.name}</div>
                  <div className="text-xs text-slate-400">
                    PV {createTokenDtpFromMonster(m, 0).dtp.pvMax}–{createTokenDtpFromMonster(m, 1).dtp.pvMax} · BO{' '}
                    {m.min.BO ?? 0}–{m.max.BO ?? 0}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Deslizador de nivel y ficha resultante */}
          <div className="overflow-y-auto p-4 space-y-3">
            {selectedMonster && previewDtp ? (
              <>
                <div>
                  <div className="text-lg font-bold text-white">{selectedMonster.name}</div>
                  {selectedMonster.description && (
                    <p className="text-xs text-slate-400 mt-0.5">{selectedMonster.description}</p>
                  )}
                </div>

                {/* Deslizador de nivel */}
                <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-amber-300">Nivel de la criatura</span>
                    <span className="font-mono font-bold text-white">
                      {Math.round(levelRatio * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Nivel de la criatura"
                    min={0}
                    max={1}
                    step={0.05}
                    value={levelRatio}
                    onChange={(e) => setLevelRatio(parseFloat(e.target.value))}
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                  <div className="grid grid-cols-3 gap-1">
                    {BESTIARY_LEVEL_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => setLevelRatio(p.factor)}
                        className={`py-1.5 px-1 rounded text-xs font-semibold transition-colors cursor-pointer ${
                          Math.abs(levelRatio - p.factor) < 0.03
                            ? 'bg-amber-600 text-white'
                            : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                        }`}
                      >
                        {p.shortLabel}
                      </button>
                    ))}
                  </div>
                </div>

                {previewDtp.resistanceLabel && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-amber-950/35 border border-amber-700/40 rounded-lg px-3 py-1.5 text-amber-200">
                    <span className="font-semibold">⚔️ {previewDtp.resistanceLabel}</span>
                    <span className="text-[11px] text-slate-300 font-mono">
                      ({formatMonsterPvOriginHint(interpolateMonsterStats(selectedMonster, levelRatio))})
                    </span>
                  </div>
                )}

                {/* Vista previa de estadísticas */}
                <div className="grid grid-cols-4 gap-2 text-center font-mono">
                  <div className="bg-rose-950/50 border border-rose-700/50 rounded-lg p-2">
                    <div className="text-[11px] text-rose-300 font-sans">Vida (PV)</div>
                    <div className="text-base font-bold text-white">{previewDtp.pvMax}</div>
                  </div>
                  <div className="bg-emerald-950/40 border border-emerald-700/40 rounded-lg p-2">
                    <div className="text-[11px] text-emerald-300 font-sans">BO</div>
                    <div className="text-base font-bold text-white">{previewDtp.BO}</div>
                  </div>
                  <div className="bg-sky-950/40 border border-sky-700/40 rounded-lg p-2">
                    <div className="text-[11px] text-sky-300 font-sans">BD</div>
                    <div className="text-base font-bold text-white">{previewDtp.BD}</div>
                  </div>
                  <div className="bg-slate-950 border border-slate-700 rounded-lg p-2">
                    <div className="text-[11px] text-slate-400 font-sans">BL</div>
                    <div className="text-base font-bold text-white">{previewDtp.BL}</div>
                  </div>
                  <div className="bg-purple-950/40 border border-purple-700/40 rounded-lg p-2">
                    <div className="text-[11px] text-purple-300 font-sans">BM</div>
                    <div className="text-base font-bold text-white">{previewDtp.BM}</div>
                  </div>
                  <div className="bg-slate-950 border border-slate-700 rounded-lg p-2">
                    <div className="text-[11px] text-slate-400 font-sans">BDM</div>
                    <div className="text-base font-bold text-white">{previewDtp.BDM}</div>
                  </div>
                  <div className="bg-amber-950/40 border border-amber-700/40 rounded-lg p-2">
                    <div className="text-[11px] text-amber-300 font-sans">MM</div>
                    <div className="text-base font-bold text-white">{previewDtp.MM}</div>
                  </div>
                  <div className="bg-slate-950 border border-slate-700 rounded-lg p-2">
                    <div className="text-[11px] text-slate-400 font-sans">INI</div>
                    <div className="text-base font-bold text-white">{previewDtp.INI}</div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 text-xs text-slate-300">
                  <span className="px-2.5 py-1 rounded bg-slate-800 border border-slate-700">
                    🛡️ Armadura: <strong>{ARMOR_NAMES[previewDtp.armor || 'cuero']}</strong>
                  </span>
                  <span className="px-2.5 py-1 rounded bg-slate-800 border border-slate-700">
                    ⚔️ Ataque: <strong>{TABLE_META[previewDtp.defaultAttackType || 'wat1'].shortName}</strong>
                  </span>
                </div>

                {selectedMonster.actions && selectedMonster.actions.length > 0 && (
                  <div className="bg-amber-950/25 border border-amber-700/40 rounded-lg p-2.5 space-y-1 text-xs">
                    <div className="font-bold text-amber-300 flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>Acciones</span>
                    </div>
                    {selectedMonster.actions.map((act, i) => (
                      <p key={i} className="text-slate-200 leading-snug">
                        • {act}
                      </p>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="text-sm text-slate-400 py-8 text-center">
                Selecciona una criatura de la lista para ver sus estadísticas.
              </div>
            )}
          </div>
        </div>
          );
        })()}

        {/* Pie con acción principal */}
        <div className="px-4 py-3 bg-slate-950/90 border-t border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={closeDtpBestiaryLinker}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-semibold cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!selectedMonster}
            onClick={handleConfirmLink}
            className="px-5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-sm font-bold flex items-center gap-2 shadow-lg cursor-pointer"
          >
            <Check className="w-4 h-4" />
            <span>
              Vincular con {selectedMonster?.name || 'criatura'} y pasar a Enemigo
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
