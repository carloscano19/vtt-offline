import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Calculator,
  ChevronDown,
  ChevronRight,
  Edit3,
  HelpCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Shield,
  Skull,
  Swords,
  Users
} from 'lucide-react';
import { useGameStore } from '../../../../stores/useGameStore';
import { useUIStore } from '../../../../stores/useUIStore';
import { getAsset } from '../../../../db/dexie';
import { ARMOR_NAMES } from '../../../../modules/dtp/dtpTables';
import { DtpTokenSheetEditor } from './DtpTokenSheetEditor';
import { DtpCalculatorPanel } from './DtpCalculatorPanel';
import { DeathCinematicPopover } from '../DeathCinematicPopover';
import type { Entity } from '../../../../types/entity';

const TokenMiniAvatar: React.FC<{ entity: Entity }> = ({ entity }) => {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!entity.assetId) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    getAsset(entity.assetId)
      .then((asset) => {
        if (cancelled || !asset?.blob) return;
        if (asset.type === 'video' || asset.mimeType.startsWith('video/')) return;
        objectUrl = URL.createObjectURL(asset.blob);
        setUrl(objectUrl);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {}
      }
    };
  }, [entity.assetId]);

  const borderClass =
    entity.side === 'jugador'
      ? 'border-emerald-500/70'
      : entity.side === 'enemigo'
      ? 'border-rose-500/70'
      : 'border-slate-500/70';

  if (url) {
    return (
      <img
        src={url}
        alt={entity.name}
        className={`w-7 h-7 rounded-full object-cover border ${borderClass} shrink-0 bg-slate-950`}
        draggable={false}
      />
    );
  }

  return (
    <div
      className={`w-7 h-7 rounded-full border ${borderClass} bg-slate-800 flex items-center justify-center text-[11px] font-bold text-slate-200 shrink-0`}
    >
      {(entity.name || '?').slice(0, 1).toUpperCase()}
    </div>
  );
};

export const DtpCombatSidebar: React.FC = () => {
  const entities = useGameStore((s) => s.game.entities);
  const gridSize = useGameStore((s) => s.game.grid.size || 70);
  const adjustTokenPv = useGameStore((s) => s.adjustTokenPv);
  const adjustTokenPp = useGameStore((s) => s.adjustTokenPp);
  const patchTokenDtp = useGameStore((s) => s.patchTokenDtp);
  const updateEntity = useGameStore((s) => s.updateEntity);

  const dtpPanelOpen = useUIStore((s) => s.dtpPanelOpen);
  const setDtpPanelOpen = useUIStore((s) => s.setDtpPanelOpen);
  const dtpCalculatorOpen = useUIStore((s) => s.dtpCalculatorOpen);
  const setDtpCalculatorOpen = useUIStore((s) => s.setDtpCalculatorOpen);
  const setDtpToolTab = useUIStore((s) => s.setDtpToolTab);
  const dtpAttackerId = useUIStore((s) => s.dtpAttackerId);
  const dtpDefenderId = useUIStore((s) => s.dtpDefenderId);
  const startDtpAttackTargeting = useUIStore((s) => s.startDtpAttackTargeting);
  const setDtpDefenderId = useUIStore((s) => s.setDtpDefenderId);
  const selectEntity = useUIStore((s) => s.selectEntity);
  const selectedEntityIds = useUIStore((s) => s.selectedEntityIds);

  const [pjsOpen, setPjsOpen] = useState(true);
  const [enemiesOpen, setEnemiesOpen] = useState(true);
  const [othersOpen, setOthersOpen] = useState(true);
  const [editingSheetId, setEditingSheetId] = useState<string | null>(null);
  const [openActionsId, setOpenActionsId] = useState<string | null>(null);
  const [killPopoverId, setKillPopoverId] = useState<string | null>(null);

  const pjs = useMemo(
    () => entities.filter((e) => e.type === 'token' && e.side === 'jugador'),
    [entities]
  );
  const enemies = useMemo(
    () => entities.filter((e) => e.type === 'token' && e.side === 'enemigo'),
    [entities]
  );
  const others = useMemo(
    () => entities.filter((e) => e.type === 'token' && e.side !== 'jugador' && e.side !== 'enemigo'),
    [entities]
  );

  const handleOpenBestiaryForToken = (tokenId: string) => {
    selectEntity(tokenId);
    setDtpCalculatorOpen(true);
    setDtpToolTab('bestiary');
  };

  const handleMakeEnemy = (tok: Entity) => {
    updateEntity(
      tok.id,
      {
        side: 'enemigo',
        showRing: true
      },
      true
    );
  };

  const handleMakePj = (tok: Entity) => {
    updateEntity(
      tok.id,
      {
        side: 'jugador',
        showRing: true,
        vision: {
          active: true,
          brightRangeInSquares: tok.vision?.brightRangeInSquares ?? 4,
          dimRangeInSquares: tok.vision?.dimRangeInSquares ?? 2,
          hardness: tok.vision?.hardness ?? 0.5,
          shape: tok.vision?.shape ?? 'circle',
          coneAngle: tok.vision?.coneAngle ?? 60,
          directionOffset: tok.vision?.directionOffset ?? 0,
          illuminates: tok.vision?.illuminates ?? true
        }
      },
      true
    );
  };

  // Modo plegado: pestaña vertical discreta a la izquierda
  if (!dtpPanelOpen) {
    return (
      <aside
        aria-label="Panel DTP plegado"
        className="w-10 shrink-0 bg-slate-900/95 border-r border-slate-800 flex flex-col items-center py-2.5 gap-3 z-20 select-none"
      >
        <button
          type="button"
          onClick={() => setDtpPanelOpen(true)}
          className="p-2 rounded-lg bg-slate-800/80 hover:bg-sky-600 text-sky-400 hover:text-white border border-slate-700 transition-colors cursor-pointer"
          title="Abrir panel de Combate DTP (PJs, Enemigos y Calculadora D100)"
        >
          <PanelLeftOpen className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setDtpPanelOpen(true)}
          className="flex flex-col items-center gap-1 text-[10px] text-emerald-400 hover:text-emerald-300 cursor-pointer"
          title={`${pjs.length} PJs en el tablero`}
        >
          <Users className="w-4 h-4" />
          <span className="font-mono font-bold">{pjs.length}</span>
        </button>

        <button
          type="button"
          onClick={() => setDtpPanelOpen(true)}
          className="flex flex-col items-center gap-1 text-[10px] text-rose-400 hover:text-rose-300 cursor-pointer"
          title={`${enemies.length} Enemigos en el tablero`}
        >
          <Swords className="w-4 h-4" />
          <span className="font-mono font-bold">{enemies.length}</span>
        </button>

        {others.length > 0 && (
          <button
            type="button"
            onClick={() => setDtpPanelOpen(true)}
            className="flex flex-col items-center gap-1 text-[10px] text-slate-400 hover:text-slate-200 cursor-pointer"
            title={`${others.length} Otros (sin bando)`}
          >
            <HelpCircle className="w-4 h-4" />
            <span className="font-mono font-bold">{others.length}</span>
          </button>
        )}
      </aside>
    );
  }

  return (
    <aside
      aria-label="Panel lateral DTP"
      className="w-[356px] shrink-0 bg-slate-900 border-r border-slate-800 flex flex-col h-full overflow-hidden z-20 select-none text-slate-200"
    >
      {/* Cabecera del panel izquierdo */}
      <div className="px-3 py-2 bg-slate-950/80 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Swords className="w-4 h-4 text-amber-400 shrink-0" />
          <h2 className="text-xs font-bold text-white uppercase tracking-wider truncate">
            Combate DTP
          </h2>
          <span className="text-[10px] font-mono text-slate-400">
            {pjs.length} PJ · {enemies.length} EN
            {others.length > 0 ? ` · ${others.length} ?` : ''}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setDtpPanelOpen(false)}
          className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer"
          title="Plegar panel DTP"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
      </div>

      {/* Cuerpo desplazable: PJs + Enemigos + Otros (sin bando) + Desplegable Calculadora D100 */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
        {/* ── SECCIÓN PJs ──────────────────────────────────────────────── */}
        <section className="space-y-1.5">
          <button
            type="button"
            onClick={() => setPjsOpen((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-emerald-400 px-1 py-0.5 hover:text-emerald-300 cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              {pjsOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              <span>Personajes (PJs)</span>
              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-emerald-950/80 border border-emerald-700/50 text-emerald-300">
                {pjs.length}
              </span>
            </span>
          </button>

          {pjsOpen && (
            <div className="space-y-2">
              {pjs.length === 0 ? (
                <div className="text-[11px] text-slate-500 bg-slate-950/50 border border-slate-800/70 rounded-lg p-2.5 text-center">
                  No hay tokens con bando <strong>Jugador</strong> en el tablero.
                </div>
              ) : (
                pjs.map((pj) => {
                  const dtp = pj.dtp;
                  const pvPct =
                    dtp && dtp.pvMax > 0
                      ? Math.max(0, Math.min(100, (dtp.pvCurrent / dtp.pvMax) * 100))
                      : 0;
                  const ppMax = dtp?.ppMax ?? 0;
                  const ppCur = dtp?.ppCurrent ?? 0;
                  const ppPct = ppMax > 0 ? Math.max(0, Math.min(100, (ppCur / ppMax) * 100)) : 0;
                  const isSelected = selectedEntityIds.includes(pj.id);
                  const isAttacker = dtpAttackerId === pj.id;
                  const isDefender = dtpDefenderId === pj.id;

                  return (
                    <div
                      key={pj.id}
                      className={`rounded-lg p-2 border transition-colors ${
                        isSelected
                          ? 'bg-slate-800/90 border-sky-500/60'
                          : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      {/* Fila cabecera PJ */}
                      <div className="flex items-center justify-between gap-1.5 mb-1.5">
                        <button
                          type="button"
                          onClick={() => selectEntity(pj.id)}
                          className="flex items-center gap-2 min-w-0 text-left cursor-pointer group"
                          title="Seleccionar token en el tablero"
                        >
                          <TokenMiniAvatar entity={pj} />
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-white group-hover:text-sky-300 truncate leading-tight">
                              {pj.name}
                            </div>
                            {dtp ? (
                              <div className="text-[10px] text-slate-400 font-mono truncate">
                                BD {dtp.BD} · {ARMOR_NAMES[dtp.armor || 'cuero']}
                                {dtp.BO !== 0 ? ` · BO ${dtp.BO}` : ''}
                              </div>
                            ) : (
                              <div className="text-[10px] text-amber-400/90 font-medium">
                                Sin ficha
                              </div>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => startDtpAttackTargeting(pj.id)}
                            className={`p-1 rounded transition-colors cursor-pointer ${
                              isAttacker
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-800 hover:bg-emerald-700/70 text-emerald-300'
                            }`}
                            title="Atacar con este"
                            aria-label="Atacar con este"
                          >
                            <Swords className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDtpDefenderId(pj.id)}
                            className={`p-1 rounded transition-colors cursor-pointer ${
                              isDefender
                                ? 'bg-rose-600 text-white'
                                : 'bg-slate-800 hover:bg-rose-700/70 text-rose-300'
                            }`}
                            title="Recibe el ataque"
                            aria-label="Recibe el ataque"
                          >
                            <Shield className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingSheetId((curr) => (curr === pj.id ? null : pj.id))
                            }
                            className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
                            title="Editar ficha"
                            aria-label="Editar ficha"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {!dtp ? (
                        <div className="flex items-center justify-between gap-2 bg-slate-900/80 border border-slate-800 rounded px-2 py-1.5 text-[11px]">
                          <span className="text-slate-400">Sin ficha DTP</span>
                          <button
                            type="button"
                            onClick={() => setEditingSheetId(pj.id)}
                            className="px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-semibold text-[10px] transition-colors cursor-pointer"
                          >
                            Rellenar ficha
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {/* Vida (PV) del PJ */}
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-1 text-[10px]">
                              <span className="font-bold text-rose-300 shrink-0">Vida (PV)</span>
                              <div className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => adjustTokenPv(pj.id, -5)}
                                  className="px-1 py-0.5 rounded bg-rose-950/70 hover:bg-rose-800 text-rose-200 font-mono font-bold cursor-pointer"
                                >
                                  −5
                                </button>
                                <button
                                  type="button"
                                  onClick={() => adjustTokenPv(pj.id, -1)}
                                  className="px-1 py-0.5 rounded bg-rose-950/70 hover:bg-rose-800 text-rose-200 font-mono font-bold cursor-pointer"
                                >
                                  −1
                                </button>
                                <input
                                  type="number"
                                  aria-label={`Vida (PV) actual de ${pj.name}`}
                                  value={dtp.pvCurrent}
                                  onChange={(e) => {
                                    const n = parseInt(e.target.value, 10);
                                    if (Number.isFinite(n)) {
                                      patchTokenDtp(pj.id, { pvCurrent: Math.max(0, n) });
                                    }
                                  }}
                                  className="w-10 bg-slate-900 border border-slate-700 rounded px-0.5 py-0.5 text-center text-white font-mono font-bold focus:outline-none focus:border-rose-400"
                                />
                                <span className="text-slate-500">/</span>
                                <input
                                  type="number"
                                  aria-label={`Vida (PV) máxima de ${pj.name}`}
                                  min={1}
                                  value={dtp.pvMax}
                                  onChange={(e) => {
                                    const n = parseInt(e.target.value, 10);
                                    if (Number.isFinite(n) && n >= 1) {
                                      patchTokenDtp(pj.id, { pvMax: n });
                                    }
                                  }}
                                  className="w-10 bg-slate-900 border border-slate-800 rounded px-0.5 py-0.5 text-center text-slate-300 font-mono focus:outline-none focus:border-rose-400"
                                />
                                <button
                                  type="button"
                                  onClick={() => adjustTokenPv(pj.id, 1)}
                                  className="px-1 py-0.5 rounded bg-emerald-950/70 hover:bg-emerald-800 text-emerald-200 font-mono font-bold cursor-pointer"
                                >
                                  +1
                                </button>
                                <button
                                  type="button"
                                  onClick={() => adjustTokenPv(pj.id, 5)}
                                  className="px-1 py-0.5 rounded bg-emerald-950/70 hover:bg-emerald-800 text-emerald-200 font-mono font-bold cursor-pointer"
                                >
                                  +5
                                </button>
                              </div>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full transition-all ${
                                  pvPct <= 25 ? 'bg-rose-500' : pvPct <= 55 ? 'bg-amber-500' : 'bg-emerald-500'
                                }`}
                                style={{ width: `${pvPct}%` }}
                              />
                            </div>
                          </div>

                          {/* Poder (PP) del PJ */}
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-1 text-[10px]">
                              <span className="font-bold text-sky-300 shrink-0">Poder (PP)</span>
                              <div className="flex items-center gap-0.5 font-mono">
                                <button
                                  type="button"
                                  onClick={() => adjustTokenPp(pj.id, -1)}
                                  className="px-1.5 py-0.5 rounded bg-sky-950/70 hover:bg-sky-800 text-sky-200 font-bold cursor-pointer"
                                >
                                  −1
                                </button>
                                <input
                                  type="number"
                                  aria-label={`Poder (PP) actual de ${pj.name}`}
                                  min={0}
                                  value={ppCur}
                                  onChange={(e) => {
                                    const n = parseInt(e.target.value, 10);
                                    if (Number.isFinite(n)) {
                                      patchTokenDtp(pj.id, { ppCurrent: Math.max(0, n) });
                                    }
                                  }}
                                  className="w-10 bg-slate-900 border border-slate-700 rounded px-0.5 py-0.5 text-center text-sky-200 font-bold focus:outline-none focus:border-sky-400"
                                />
                                <span className="text-slate-500">/</span>
                                <input
                                  type="number"
                                  aria-label={`Poder (PP) máximo de ${pj.name}`}
                                  min={0}
                                  value={ppMax}
                                  onChange={(e) => {
                                    const n = parseInt(e.target.value, 10);
                                    if (Number.isFinite(n) && n >= 0) {
                                      patchTokenDtp(pj.id, { ppMax: n });
                                    }
                                  }}
                                  className="w-10 bg-slate-900 border border-slate-800 rounded px-0.5 py-0.5 text-center text-slate-300 focus:outline-none focus:border-sky-400"
                                />
                                <button
                                  type="button"
                                  onClick={() => adjustTokenPp(pj.id, 1)}
                                  className="px-1.5 py-0.5 rounded bg-sky-950/70 hover:bg-sky-800 text-sky-200 font-bold cursor-pointer"
                                >
                                  +1
                                </button>
                              </div>
                            </div>
                            {ppMax > 0 && (
                              <div className="h-1 rounded-full bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full bg-sky-400 transition-all"
                                  style={{ width: `${ppPct}%` }}
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {editingSheetId === pj.id && (
                        <DtpTokenSheetEditor entity={pj} onClose={() => setEditingSheetId(null)} />
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>

        {/* ── SECCIÓN ENEMIGOS (SOLO MÁSTER) ───────────────────────────── */}
        <section className="space-y-1.5 pt-1 border-t border-slate-800/80">
          <button
            type="button"
            onClick={() => setEnemiesOpen((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-rose-400 px-1 py-0.5 hover:text-rose-300 cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              {enemiesOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              <span>Enemigos</span>
              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-rose-950/80 border border-rose-700/50 text-rose-300">
                {enemies.length}
              </span>
            </span>
          </button>

          {enemiesOpen && (
            <div className="space-y-2">
              {enemies.length === 0 ? (
                <div className="text-[11px] text-slate-500 bg-slate-950/50 border border-slate-800/70 rounded-lg p-2.5 text-center">
                  No hay enemigos en el tablero. Puedes soltar uno desde la pestaña{' '}
                  <strong className="text-amber-300">🐉 Bestiario</strong>.
                </div>
              ) : (
                enemies.map((enemy) => {
                  const dtp = enemy.dtp;
                  const pvPct =
                    dtp && dtp.pvMax > 0
                      ? Math.max(0, Math.min(100, (dtp.pvCurrent / dtp.pvMax) * 100))
                      : 0;
                  const isZeroPv = Boolean(dtp && dtp.pvCurrent <= 0);
                  const isSelected = selectedEntityIds.includes(enemy.id);
                  const isAttacker = dtpAttackerId === enemy.id;
                  const isDefender = dtpDefenderId === enemy.id;
                  const hasActions = Boolean(
                    dtp &&
                      ((dtp.actions && dtp.actions.length > 0) ||
                        (dtp.specials && dtp.specials.length > 0) ||
                        dtp.resistanceLabel)
                  );

                  return (
                    <div
                      key={enemy.id}
                      className={`rounded-lg p-2 border transition-colors ${
                        isZeroPv
                          ? 'bg-rose-950/40 border-rose-500/80'
                          : isSelected
                          ? 'bg-slate-800/90 border-sky-500/60'
                          : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5 mb-1.5">
                        <button
                          type="button"
                          onClick={() => selectEntity(enemy.id)}
                          className="flex items-center gap-2 min-w-0 text-left cursor-pointer group"
                          title="Seleccionar enemigo en el tablero"
                        >
                          <TokenMiniAvatar entity={enemy} />
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-white group-hover:text-rose-300 truncate leading-tight flex items-center gap-1">
                              <span className="truncate">{enemy.name}</span>
                              {!enemy.visibleToPlayers && (
                                <span className="text-[9px] px-1 rounded bg-amber-950 text-amber-300 border border-amber-700/50 shrink-0">
                                  Oculto
                                </span>
                              )}
                            </div>
                            {dtp ? (
                              <div className="text-[10px] text-slate-400 font-mono truncate">
                                BO {dtp.BO} · BD {dtp.BD} · {ARMOR_NAMES[dtp.armor || 'cuero']}
                              </div>
                            ) : (
                              <div className="text-[10px] text-amber-400/90 font-medium">
                                Sin ficha
                              </div>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => startDtpAttackTargeting(enemy.id)}
                            className={`p-1 rounded transition-colors cursor-pointer ${
                              isAttacker
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-800 hover:bg-emerald-700/70 text-emerald-300'
                            }`}
                            title="Atacar con este"
                            aria-label="Atacar con este"
                          >
                            <Swords className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDtpDefenderId(enemy.id)}
                            className={`p-1 rounded transition-colors cursor-pointer ${
                              isDefender
                                ? 'bg-rose-600 text-white'
                                : 'bg-slate-800 hover:bg-rose-700/70 text-rose-300'
                            }`}
                            title="Recibe el ataque"
                            aria-label="Recibe el ataque"
                          >
                            <Shield className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setOpenActionsId((curr) => (curr === enemy.id ? null : enemy.id))
                            }
                            className={`p-1 rounded transition-colors cursor-pointer ${
                              openActionsId === enemy.id
                                ? 'bg-amber-600 text-white'
                                : hasActions
                                ? 'bg-slate-800 hover:bg-amber-700/70 text-amber-300'
                                : 'bg-slate-800/60 text-slate-500 hover:text-slate-300'
                            }`}
                            title="Ver acciones"
                            aria-label="Ver acciones"
                          >
                            <BookOpen className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingSheetId((curr) => (curr === enemy.id ? null : enemy.id))
                            }
                            className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
                            title="Editar ficha"
                            aria-label="Editar ficha"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setKillPopoverId((curr) => (curr === enemy.id ? null : enemy.id))
                            }
                            className={`p-1 rounded transition-all cursor-pointer ${
                              isZeroPv
                                ? 'bg-rose-600 hover:bg-rose-500 text-white ring-2 ring-rose-400 animate-pulse'
                                : 'bg-slate-800 hover:bg-rose-900/70 text-rose-300'
                            }`}
                            title="Matar"
                            aria-label="Matar"
                          >
                            <Skull className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Sin ficha vs Vida (PV) del enemigo (solo máster) */}
                      {!dtp ? (
                        <div className="bg-slate-900/80 border border-slate-800 rounded px-2 py-1.5 space-y-1.5 text-[11px]">
                          <div className="text-slate-400">Sin ficha DTP</div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingSheetId(enemy.id)}
                              className="px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-semibold text-[10px] transition-colors cursor-pointer"
                            >
                              Rellenar ficha
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenBestiaryForToken(enemy.id)}
                              className="px-2 py-1 rounded bg-amber-600/90 hover:bg-amber-500 text-white font-semibold text-[10px] transition-colors cursor-pointer"
                            >
                              Vincular al bestiario
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-1 text-[10px]">
                            <span className="font-bold text-rose-300 shrink-0">Vida (PV)</span>
                            <div className="flex items-center gap-0.5 font-mono">
                              <button
                                type="button"
                                onClick={() => adjustTokenPv(enemy.id, -5)}
                                className="px-1 py-0.5 rounded bg-rose-950/70 hover:bg-rose-800 text-rose-200 font-bold cursor-pointer"
                              >
                                −5
                              </button>
                              <button
                                type="button"
                                onClick={() => adjustTokenPv(enemy.id, -1)}
                                className="px-1 py-0.5 rounded bg-rose-950/70 hover:bg-rose-800 text-rose-200 font-bold cursor-pointer"
                              >
                                −1
                              </button>
                              <input
                                type="number"
                                aria-label={`Vida (PV) actual de ${enemy.name}`}
                                value={dtp.pvCurrent}
                                onChange={(e) => {
                                  const n = parseInt(e.target.value, 10);
                                  if (Number.isFinite(n)) {
                                    patchTokenDtp(enemy.id, { pvCurrent: Math.max(0, n) });
                                  }
                                }}
                                className={`w-10 bg-slate-900 border rounded px-0.5 py-0.5 text-center font-bold focus:outline-none ${
                                  isZeroPv
                                    ? 'border-rose-500 text-rose-300'
                                    : 'border-slate-700 text-white focus:border-rose-400'
                                }`}
                              />
                              <span className="text-slate-500">/</span>
                              <input
                                type="number"
                                aria-label={`Vida (PV) máxima de ${enemy.name}`}
                                min={1}
                                value={dtp.pvMax}
                                onChange={(e) => {
                                  const n = parseInt(e.target.value, 10);
                                  if (Number.isFinite(n) && n >= 1) {
                                    patchTokenDtp(enemy.id, { pvMax: n });
                                  }
                                }}
                                className="w-10 bg-slate-900 border border-slate-800 rounded px-0.5 py-0.5 text-center text-slate-300 focus:outline-none focus:border-rose-400"
                              />
                              <button
                                type="button"
                                onClick={() => adjustTokenPv(enemy.id, 1)}
                                className="px-1 py-0.5 rounded bg-emerald-950/70 hover:bg-emerald-800 text-emerald-200 font-bold cursor-pointer"
                              >
                                +1
                              </button>
                              <button
                                type="button"
                                onClick={() => adjustTokenPv(enemy.id, 5)}
                                className="px-1 py-0.5 rounded bg-emerald-950/70 hover:bg-emerald-800 text-emerald-200 font-bold cursor-pointer"
                              >
                                +5
                              </button>
                            </div>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full transition-all ${
                                isZeroPv ? 'bg-rose-600' : pvPct <= 35 ? 'bg-amber-500' : 'bg-rose-500'
                              }`}
                              style={{ width: `${pvPct}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {/* Popover inline de acciones especiales (📖) */}
                      {openActionsId === enemy.id && (
                        <div className="mt-2 p-2 rounded bg-amber-950/30 border border-amber-700/40 text-[10px] space-y-1 text-slate-200">
                          {dtp?.resistanceLabel && (
                            <div className="text-amber-300 font-semibold">
                              Resistencia: {dtp.resistanceLabel}
                            </div>
                          )}
                          {dtp?.actions && dtp.actions.length > 0 ? (
                            dtp.actions.map((act, idx) => (
                              <p key={idx} className="leading-snug">
                                • {act}
                              </p>
                            ))
                          ) : (
                            <p className="text-slate-400 italic">
                              Sin acciones registradas. Vincula esta ficha desde la pestaña Bestiario.
                            </p>
                          )}
                        </div>
                      )}

                      {/* Popover inline de cinemática de muerte (💀) */}
                      {killPopoverId === enemy.id && (
                        <div className="mt-2">
                          <DeathCinematicPopover
                            entityId={enemy.id}
                            entityName={enemy.name}
                            radius={gridSize * 0.55}
                            onClose={() => setKillPopoverId(null)}
                            placement="inline"
                          />
                        </div>
                      )}

                      {/* Editor inline de ficha DTP */}
                      {editingSheetId === enemy.id && (
                        <DtpTokenSheetEditor
                          entity={enemy}
                          onClose={() => setEditingSheetId(null)}
                        />
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>

        {/* ── SECCIÓN OTROS (SIN BANDO / NEUTRAL) ─────────────────────── */}
        {others.length > 0 && (
          <section className="space-y-1.5 pt-1 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => setOthersOpen((v) => !v)}
              className="w-full flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-300 px-1 py-0.5 hover:text-white cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                {othersOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                <span>Otros (sin bando)</span>
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-800 border border-slate-700 text-slate-300">
                  {others.length}
                </span>
              </span>
            </button>

            {othersOpen && (
              <div className="space-y-1.5">
                {others.map((tok) => {
                  const isSelected = selectedEntityIds.includes(tok.id);
                  return (
                    <div
                      key={tok.id}
                      className={`rounded-lg p-2 border transition-colors space-y-1.5 ${
                        isSelected
                          ? 'bg-slate-800/90 border-sky-500/60'
                          : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectEntity(tok.id)}
                        className="w-full flex items-center gap-2 min-w-0 text-left cursor-pointer group"
                        title="Seleccionar token en el tablero"
                      >
                        <TokenMiniAvatar entity={tok} />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-white group-hover:text-sky-300 truncate leading-tight">
                            {tok.name}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Sin bando asignado
                          </div>
                        </div>
                      </button>

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleMakeEnemy(tok)}
                          className="px-2 py-1 rounded bg-rose-900/70 hover:bg-rose-700 border border-rose-700/60 text-rose-100 font-semibold text-[10px] transition-colors cursor-pointer"
                        >
                          Hacer enemigo
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMakePj(tok)}
                          className="px-2 py-1 rounded bg-emerald-900/70 hover:bg-emerald-700 border border-emerald-700/60 text-emerald-100 font-semibold text-[10px] transition-colors cursor-pointer"
                        >
                          Hacer PJ
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ── DESPLEGABLE CALCULADORA D100 Y HERRAMIENTAS DTP ─────────── */}
        <section className="pt-2 border-t border-slate-800 space-y-2">
          <button
            type="button"
            onClick={() => setDtpCalculatorOpen(!dtpCalculatorOpen)}
            className="w-full flex items-center justify-between px-2 py-1.5 rounded-lg bg-slate-950/80 hover:bg-slate-800/80 border border-slate-700/80 text-xs font-bold text-amber-300 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <Calculator className="w-3.5 h-3.5 text-amber-400" />
              <span>Calculadora D100 · Bestiario · Tablas</span>
            </span>
            {dtpCalculatorOpen ? (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-400" />
            )}
          </button>

          {dtpCalculatorOpen && <DtpCalculatorPanel />}
        </section>
      </div>
    </aside>
  );
};
