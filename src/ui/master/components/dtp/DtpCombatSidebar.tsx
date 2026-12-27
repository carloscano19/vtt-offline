import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Box,
  Calculator,
  ChevronDown,
  ChevronRight,
  Database,
  Edit3,
  Footprints,
  HelpCircle,
  Mail,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  QrCode,
  RefreshCw,
  Shield,
  Skull,
  Swords,
  Users
} from 'lucide-react';
import { useGameStore } from '../../../../stores/useGameStore';
import { useUIStore } from '../../../../stores/useUIStore';
import {
  buildPlayerCharacterTemplateFromBoardEntity,
  listPlayerCharacters,
  savePlayerCharacterTemplate
} from '../../../../modules/party/playerCharactersService';
import { getAsset } from '../../../../db/dexie';
import { ARMOR_NAMES, BESTIARY_LEVEL_PRESETS, INITIAL_BESTIARY } from '../../../../modules/dtp/dtpTables';
import { BestiaryLoadResult, loadBestiary } from '../../../../modules/dtp/bestiaryService';
import { interpolateMonsterStats } from '../../../../modules/dtp/dtpCalculator';
import {
  createDefaultTokenDtp,
  formatMonsterPvOriginHint,
  getBestiaryLevelLabel,
  getBestiaryLevelPresetIndex
} from '../../../../modules/dtp/tokenDtpHelpers';
import { resolveTokenDisplayName } from '../../../../utils/tokenName';
import {
  normalizePlayerKey,
  privateMessagingManager
} from '../../../../modules/online/privateMessagingManager';
import { DtpTokenSheetEditor } from './DtpTokenSheetEditor';
import { DtpCalculatorPanel } from './DtpCalculatorPanel';
import { BulkTokenPvBar } from './BulkTokenPvBar';
import { DeathCinematicPopover } from '../DeathCinematicPopover';
import type { Entity } from '../../../../types/entity';

export function isPureToken(entity: Entity): boolean {
  return entity.type === 'token';
}

export function partitionDtpTokens(entities: readonly Entity[]): {
  pjs: Entity[];
  enemies: Entity[];
  npcs: Entity[];
  objects: Entity[];
  others: Entity[];
} {
  const pjs: Entity[] = [];
  const enemies: Entity[] = [];
  const npcs: Entity[] = [];
  const objects: Entity[] = [];
  const others: Entity[] = [];
  for (const e of entities) {
    if (!isPureToken(e)) continue;
    if (e.side === 'jugador') {
      pjs.push(e);
    } else if (e.side === 'enemigo') {
      enemies.push(e);
    } else if (e.side === 'neutral' && e.dtpRole === 'pnj') {
      npcs.push(e);
    } else if (e.side === 'neutral' && e.dtpRole === 'objeto') {
      objects.push(e);
    } else {
      others.push(e);
    }
  }
  return { pjs, enemies, npcs, objects, others };
}

/**
 * Construye el parche de entidad al convertir un token en «PNJ / Aliado».
 * Si el token no tiene ficha DTP aún, le crea una ficha neutral básica con PV editables.
 */
export function buildMakeNpcPatch(tok: Entity): Partial<Entity> {
  return {
    side: 'neutral',
    dtpRole: 'pnj',
    ...(tok.dtp ? {} : { dtp: createDefaultTokenDtp('neutral') })
  };
}

const TokenMiniAvatar: React.FC<{ entity: Entity; displayName: string; size?: 'sm' | 'md' }> = ({
  entity,
  displayName,
  size = 'md'
}) => {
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
      : entity.side === 'neutral' && entity.dtpRole === 'pnj'
      ? 'border-indigo-400/80'
      : 'border-slate-500/70';

  const sizeClass = size === 'sm' ? 'w-6 h-6 text-[11px]' : 'w-9 h-9 text-sm';

  if (url) {
    return (
      <img
        src={url}
        alt={displayName}
        className={`${sizeClass} rounded-full object-cover border-2 ${borderClass} shrink-0 bg-slate-950`}
        draggable={false}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} rounded-full border-2 ${borderClass} bg-slate-800 flex items-center justify-center font-bold text-slate-200 shrink-0`}
    >
      {(displayName || '?').slice(0, 1).toUpperCase()}
    </div>
  );
};

export function formatTokenMovementLabel(movementBudget: number | undefined): string {
  return typeof movementBudget === 'number' && Number.isFinite(movementBudget)
    ? `Mov. ${movementBudget}`
    : 'Mov. —';
}

export const DtpCombatSidebar: React.FC = () => {
  const entities = useGameStore((s) => s.game.entities);
  const gridSize = useGameStore((s) => s.game.grid.size || 70);
  const adjustTokenPv = useGameStore((s) => s.adjustTokenPv);
  const adjustTokenPp = useGameStore((s) => s.adjustTokenPp);
  const patchTokenDtp = useGameStore((s) => s.patchTokenDtp);
  const setTokenBestiaryLevel = useGameStore((s) => s.setTokenBestiaryLevel);
  const syncLinkedTokensWithBestiary = useGameStore((s) => s.syncLinkedTokensWithBestiary);
  const updateEntity = useGameStore((s) => s.updateEntity);
  const setMasterCamera = useGameStore((s) => s.setMasterCamera);

  const dtpPanelOpen = useUIStore((s) => s.dtpPanelOpen);
  const setDtpPanelOpen = useUIStore((s) => s.setDtpPanelOpen);
  const dtpPanelWidth = useUIStore((s) => s.dtpPanelWidth);
  const setDtpPanelWidth = useUIStore((s) => s.setDtpPanelWidth);
  const dtpCalculatorOpen = useUIStore((s) => s.dtpCalculatorOpen);
  const setDtpCalculatorOpen = useUIStore((s) => s.setDtpCalculatorOpen);
  const setDtpCalculatorModalOpen = useUIStore((s) => s.setDtpCalculatorModalOpen);
  const openDtpBestiaryLinker = useUIStore((s) => s.openDtpBestiaryLinker);
  const dtpAttackerId = useUIStore((s) => s.dtpAttackerId);
  const dtpTargetingAttackerId = useUIStore((s) => s.dtpTargetingAttackerId);
  const startDtpAttackTargeting = useUIStore((s) => s.startDtpAttackTargeting);
  const selectDtpCombatPair = useUIStore((s) => s.selectDtpCombatPair);
  const cancelDtpAttackTargeting = useUIStore((s) => s.cancelDtpAttackTargeting);
  const selectEntity = useUIStore((s) => s.selectEntity);
  const selectedEntityIds = useUIStore((s) => s.selectedEntityIds);
  const setHoveredDtpEntityId = useUIStore((s) => s.setHoveredDtpEntityId);
  const openPrivateMessagesModal = useUIStore((s) => s.openPrivateMessagesModal);
  const openPlayerLinkModal = useUIStore((s) => s.openPlayerLinkModal);
  const addToast = useUIStore((s) => s.addToast);

  const [pmConnectedKeys, setPmConnectedKeys] = useState<string[]>(
    () => privateMessagingManager.getMasterSnapshot().connectedPlayerKeys
  );
  const [pmUnreadByPlayer, setPmUnreadByPlayer] = useState<Record<string, number>>(
    () => privateMessagingManager.getMasterSnapshot().unreadByPlayer
  );

  useEffect(() => {
    return privateMessagingManager.onMasterUpdate((snap) => {
      setPmConnectedKeys(snap.connectedPlayerKeys);
      setPmUnreadByPlayer(snap.unreadByPlayer);
    });
  }, []);

  const [pjsOpen, setPjsOpen] = useState(true);
  const [enemiesOpen, setEnemiesOpen] = useState(true);
  const [npcsOpen, setNpcsOpen] = useState(true);
  const [othersOpen, setOthersOpen] = useState(false);
  const [objectsOpen, setObjectsOpen] = useState(false);
  const [editingSheetId, setEditingSheetId] = useState<string | null>(null);
  const [openActionsId, setOpenActionsId] = useState<string | null>(null);
  const [killPopoverId, setKillPopoverId] = useState<string | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const [assetNamesById, setAssetNamesById] = useState<Record<string, string>>({});
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Cancelar modo selección de objetivo al pulsar Esc desde cualquier sitio
  useEffect(() => {
    if (!dtpTargetingAttackerId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cancelDtpAttackTargeting();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dtpTargetingAttackerId, cancelDtpAttackTargeting]);

  // Limpiar hover al desmontar o plegar el panel
  useEffect(() => {
    if (!dtpPanelOpen) {
      setHoveredDtpEntityId(null);
    }
    return () => setHoveredDtpEntityId(null);
  }, [dtpPanelOpen, setHoveredDtpEntityId]);

  // Resolver nombres de asset para tokens cuyo nombre esté vacío
  useEffect(() => {
    const missingAssetIds = Array.from(
      new Set(
        entities
          .filter((e) => isPureToken(e) && (!e.name || e.name.trim() === '') && e.assetId)
          .map((e) => e.assetId as string)
          .filter((id) => assetNamesById[id] === undefined)
      )
    );
    if (missingAssetIds.length === 0) return;

    let cancelled = false;
    Promise.all(
      missingAssetIds.map(async (id) => {
        try {
          const asset = await getAsset(id);
          return [id, asset?.name || ''] as const;
        } catch {
          return [id, ''] as const;
        }
      })
    ).then((pairs) => {
      if (cancelled) return;
      setAssetNamesById((prev) => {
        const next = { ...prev };
        for (const [id, name] of pairs) {
          next[id] = name;
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [entities, assetNamesById]);

  // Al seleccionar un token en el mapa, acercar suavemente su tarjeta si está visible en el panel
  useEffect(() => {
    if (!dtpPanelOpen || selectedEntityIds.length !== 1) return;
    const node = cardRefs.current[selectedEntityIds[0]];
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [dtpPanelOpen, selectedEntityIds]);

  const getDisplayName = useCallback(
    (ent: Entity) =>
      resolveTokenDisplayName(ent.name, ent.assetId ? assetNamesById[ent.assetId] : undefined),
    [assetNamesById]
  );

  const handleCardSelectAndCenter = useCallback(
    (ent: Entity, e?: React.MouseEvent) => {
      if (e) {
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, input, select, textarea, form, a')) {
          return;
        }
      }
      selectEntity(ent.id);
      setMasterCamera({ x: ent.x, y: ent.y });
    },
    [selectEntity, setMasterCamera]
  );

  // Estado del bestiario visible siempre en la parte superior del panel
  const [bestiaryState, setBestiaryState] = useState<BestiaryLoadResult | null>(null);
  const [bestiaryLoading, setBestiaryLoading] = useState(false);
  const [skippedManualSync, setSkippedManualSync] = useState<
    Array<{ id: string; name: string; modifiedStats: string[] }>
  >([]);

  const refreshBestiaryStatus = useCallback(
    async (forceRefresh = false) => {
      setBestiaryLoading(true);
      try {
        const res = await loadBestiary({ forceRefresh });
        setBestiaryState(res);
        if (res.monsters.length > 0) {
          const syncRes = syncLinkedTokensWithBestiary(res.monsters);
          setSkippedManualSync(syncRes.skippedManual);
        }
      } finally {
        setBestiaryLoading(false);
      }
    },
    [syncLinkedTokensWithBestiary]
  );

  useEffect(() => {
    if (dtpPanelOpen && !bestiaryState && !bestiaryLoading) {
      refreshBestiaryStatus(false);
    }
  }, [dtpPanelOpen, bestiaryState, bestiaryLoading, refreshBestiaryStatus]);

  // Arrastre del borde derecho para redimensionar el panel y guardar ancho en localStorage
  const resizeOriginRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    resizeOriginRef.current = { startX: e.clientX, startWidth: dtpPanelWidth };
    setIsResizing(true);

    const onMove = (ev: PointerEvent) => {
      if (!resizeOriginRef.current) return;
      const nextWidth = resizeOriginRef.current.startWidth + (ev.clientX - resizeOriginRef.current.startX);
      setDtpPanelWidth(nextWidth);
    };

    const onUp = () => {
      resizeOriginRef.current = null;
      setIsResizing(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const { pjs, enemies, npcs, objects, others } = useMemo(
    () => partitionDtpTokens(entities),
    [entities]
  );

  const bestiaryById = useMemo(() => {
    const list = bestiaryState?.monsters || INITIAL_BESTIARY;
    return new Map(list.map((m) => [m.id, m]));
  }, [bestiaryState]);

  const handleSelectEnemyLevel = (enemy: Entity, nextRatio: number) => {
    if (!enemy.dtp?.monsterId) return;
    const monster = bestiaryById.get(enemy.dtp.monsterId);
    if (!monster) return;
    setTokenBestiaryLevel(enemy.id, monster, nextRatio);
    setSkippedManualSync((prev) => prev.filter((item) => item.id !== enemy.id));
    addToast(
      `Nivel de ${getDisplayName(enemy)}: ${getBestiaryLevelLabel(nextRatio)} (Ctrl+Z para deshacer)`,
      'info',
      2200
    );
  };

  const handleMakeEnemy = (tok: Entity) => {
    updateEntity(
      tok.id,
      {
        side: 'enemigo',
        dtpRole: undefined,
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
        dtpRole: undefined,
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

  const handleMakeNpc = (tok: Entity) => {
    updateEntity(tok.id, buildMakeNpcPatch(tok), true);
  };

  const handleMakeObject = (tok: Entity) => {
    updateEntity(
      tok.id,
      {
        side: 'neutral',
        dtpRole: 'objeto'
      },
      true
    );
  };

  const handleClearDtpRole = (tok: Entity) => {
    updateEntity(
      tok.id,
      {
        dtpRole: undefined
      },
      true
    );
  };

  // Modo plegado: pestaña vertical discreta a la izquierda
  if (!dtpPanelOpen) {
    return (
      <aside
        aria-label="Panel DTP plegado"
        className="w-11 shrink-0 bg-slate-900/95 border-r border-slate-800 flex flex-col items-center py-2.5 gap-3 z-20 select-none"
      >
        <button
          type="button"
          onClick={() => setDtpPanelOpen(true)}
          className="p-2 rounded-lg bg-slate-800/80 hover:bg-sky-600 text-sky-400 hover:text-white border border-slate-700 transition-colors cursor-pointer"
          title="Abrir panel de Combate DTP (PJs, Enemigos y Calculadora D100)"
        >
          <PanelLeftOpen className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={() => setDtpPanelOpen(true)}
          className="flex flex-col items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300 cursor-pointer"
          title={`${pjs.length} PJs en el tablero`}
        >
          <Users className="w-4 h-4" />
          <span className="font-mono font-bold">{pjs.length}</span>
        </button>

        <button
          type="button"
          onClick={() => setDtpPanelOpen(true)}
          className="flex flex-col items-center gap-1 text-xs text-rose-400 hover:text-rose-300 cursor-pointer"
          title={`${enemies.length} Enemigos en el tablero`}
        >
          <Swords className="w-4 h-4" />
          <span className="font-mono font-bold">{enemies.length}</span>
        </button>

        {npcs.length > 0 && (
          <button
            type="button"
            onClick={() => setDtpPanelOpen(true)}
            className="flex flex-col items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300 cursor-pointer"
            title={`${npcs.length} PNJ / Aliados en el tablero`}
          >
            <Shield className="w-4 h-4" />
            <span className="font-mono font-bold">{npcs.length}</span>
          </button>
        )}

        {others.length > 0 && (
          <button
            type="button"
            onClick={() => setDtpPanelOpen(true)}
            className="flex flex-col items-center gap-1 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
            title={`${others.length} Otros (sin clasificar)`}
          >
            <HelpCircle className="w-4 h-4" />
            <span className="font-mono font-bold">{others.length}</span>
          </button>
        )}

        {objects.length > 0 && (
          <button
            type="button"
            onClick={() => setDtpPanelOpen(true)}
            className="flex flex-col items-center gap-1 text-xs text-slate-500 hover:text-slate-300 cursor-pointer"
            title={`${objects.length} Objetos en el tablero`}
          >
            <Box className="w-4 h-4" />
            <span className="font-mono font-bold">{objects.length}</span>
          </button>
        )}
      </aside>
    );
  }

  const isSupabaseBestiary = bestiaryState?.source === 'supabase';
  const bestiaryCount = bestiaryState?.monsters.length ?? 0;

  const renderCombatantCard = (combatant: Entity, variant: 'enemy' | 'npc') => {
    const isNpc = variant === 'npc';
    const dtp = combatant.dtp;
    const pvPct =
      dtp && dtp.pvMax > 0
        ? Math.max(0, Math.min(100, (dtp.pvCurrent / dtp.pvMax) * 100))
        : 0;
    const isZeroPv = Boolean(dtp && dtp.pvCurrent <= 0);
    const isSelected = selectedEntityIds.includes(combatant.id);
    const isAttacker = dtpAttackerId === combatant.id;
    const isTargetingThisAsAttacker = dtpTargetingAttackerId === combatant.id;
    const canBeTargetedNow = Boolean(
      dtpTargetingAttackerId && dtpTargetingAttackerId !== combatant.id
    );
    const hasActions = Boolean(
      dtp &&
        ((dtp.actions && dtp.actions.length > 0) ||
          (dtp.specials && dtp.specials.length > 0) ||
          dtp.resistanceLabel)
    );
    const displayName = getDisplayName(combatant);

    return (
      <div
        key={combatant.id}
        ref={(el) => {
          cardRefs.current[combatant.id] = el;
        }}
        data-entity-card-id={combatant.id}
        data-selected={isSelected ? 'true' : 'false'}
        onMouseEnter={() => setHoveredDtpEntityId(combatant.id)}
        onMouseLeave={() => setHoveredDtpEntityId(null)}
        onClick={(e) => handleCardSelectAndCenter(combatant, e)}
        className={`rounded-xl p-3 border transition-all cursor-pointer ${
          isSelected
            ? 'bg-sky-950/60 border-sky-400 ring-2 ring-sky-400/40 shadow-lg shadow-sky-950/50'
            : isTargetingThisAsAttacker
            ? 'bg-emerald-950/50 border-emerald-400 ring-2 ring-emerald-400/40'
            : isZeroPv
            ? 'bg-rose-950/40 border-rose-500/80'
            : isNpc
            ? 'bg-indigo-950/25 border-indigo-500/60 hover:border-violet-400/80 hover:bg-indigo-950/45'
            : 'bg-slate-950/65 border-slate-800 hover:border-amber-400/50 hover:bg-slate-900/90'
        }`}
      >
        {/* Primera línea: Avatar + Nombre en grande */}
        <div className="flex items-center gap-2.5 min-w-0 mb-2">
          <TokenMiniAvatar entity={combatant} displayName={displayName} />
          <div className="min-w-0 flex-1 flex items-center gap-1.5">
            <div className="text-[16px] font-bold text-white truncate leading-tight">
              {displayName}
            </div>
            {!combatant.visibleToPlayers && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-700/50 shrink-0">
                Oculto
              </span>
            )}
          </div>
          {isNpc && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleClearDtpRole(combatant);
              }}
              className="text-[10px] px-2 py-1 rounded-md bg-slate-800/90 hover:bg-slate-700 border border-indigo-500/40 text-indigo-200 hover:text-white shrink-0 transition-colors cursor-pointer"
              title="Devolver a Otros (sin clasificar)"
            >
              Quitar de PNJ
            </button>
          )}
        </div>

        {/* Botón contextual destacado "🎯 Atacar a este" cuando otro token inició ataque */}
        {canBeTargetedNow && (
          <button
            type="button"
            onClick={() => selectDtpCombatPair(dtpTargetingAttackerId!, combatant.id)}
            className="w-full mb-2.5 py-2.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-sm shadow-lg ring-2 ring-rose-300/70 transition-colors cursor-pointer flex items-center justify-center gap-1.5"
          >
            <span>🎯 Atacar a este</span>
          </button>
        )}

        {/* Segunda línea: Resumen stats + iconos de acción */}
        <div className="flex items-center justify-between gap-2 mb-2">
          {dtp ? (
            <div className="min-w-0">
              <div className="text-xs text-slate-300 font-mono truncate min-w-0 flex items-center gap-1">
                <span className="truncate">
                  BO {dtp.BO} · BD {dtp.BD} · {ARMOR_NAMES[dtp.armor || 'cuero']}
                </span>
                <span className="text-slate-500 shrink-0">·</span>
                <span
                  className="inline-flex items-center gap-0.5 text-slate-300 shrink-0"
                  title="Movimiento (casillas por turno)"
                >
                  <Footprints className="w-3 h-3 text-slate-400" />
                  <span>{formatTokenMovementLabel(combatant.movementBudget)}</span>
                </span>
              </div>
              {(dtp.BA !== undefined ||
                (dtp.BE && dtp.BE !== '-') ||
                (dtp.BI && dtp.BI !== '-')) && (
                <div className="text-[11px] text-slate-400 font-mono truncate mt-0.5">
                  {[
                    dtp.BA !== undefined ? `BA ${dtp.BA}` : null,
                    dtp.BE && dtp.BE !== '-' ? `BE ${dtp.BE}` : null,
                    dtp.BI && dtp.BI !== '-' ? `BI ${dtp.BI}` : null
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              )}
            </div>
          ) : (
            <div className="text-xs text-amber-400 font-medium">Sin ficha</div>
          )}

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() =>
                isTargetingThisAsAttacker
                  ? cancelDtpAttackTargeting()
                  : startDtpAttackTargeting(combatant.id)
              }
              className={`h-9 w-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                isTargetingThisAsAttacker
                  ? 'bg-emerald-500 text-slate-950 ring-2 ring-emerald-300'
                  : isAttacker
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-800 hover:bg-emerald-700/70 text-emerald-300'
              }`}
              title="Atacar con este"
              aria-label="Atacar con este"
            >
              <Swords className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() =>
                setOpenActionsId((curr) => (curr === combatant.id ? null : combatant.id))
              }
              className={`h-9 w-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                openActionsId === combatant.id
                  ? 'bg-amber-600 text-white'
                  : hasActions
                  ? 'bg-slate-800 hover:bg-amber-700/70 text-amber-300'
                  : 'bg-slate-800/60 text-slate-500 hover:text-slate-300'
              }`}
              title="Ver acciones"
              aria-label="Ver acciones"
            >
              <BookOpen className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() =>
                setEditingSheetId((curr) => (curr === combatant.id ? null : combatant.id))
              }
              className="h-9 w-9 rounded-lg flex items-center justify-center bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
              title="Editar ficha"
              aria-label="Editar ficha"
            >
              <Edit3 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() =>
                setKillPopoverId((curr) => (curr === combatant.id ? null : combatant.id))
              }
              className={`h-9 w-9 rounded-lg flex items-center justify-center transition-all cursor-pointer ${
                isZeroPv
                  ? 'bg-rose-600 hover:bg-rose-500 text-white ring-2 ring-rose-400 animate-pulse'
                  : 'bg-slate-800 hover:bg-rose-900/70 text-rose-300'
              }`}
              title="Matar"
              aria-label="Matar"
            >
              <Skull className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Selector de 6 niveles (roldice) para combatientes vinculados al bestiario */}
        {dtp?.monsterId &&
          (() => {
            const linkedMonster = bestiaryById.get(dtp.monsterId);
            const activePreset =
              BESTIARY_LEVEL_PRESETS[getBestiaryLevelPresetIndex(dtp.levelRatio)];
            return (
              <div className="flex items-center justify-between gap-2 mb-2 text-[11px]">
                <label
                  htmlFor={`dtp-level-${combatant.id}`}
                  className="text-amber-300 font-semibold shrink-0"
                >
                  Nivel:
                </label>
                <select
                  id={`dtp-level-${combatant.id}`}
                  aria-label={`Nivel de ${displayName}`}
                  disabled={!linkedMonster}
                  value={String(activePreset.factor)}
                  onChange={(e) => {
                    const nextFactor = parseFloat(e.target.value);
                    if (Number.isFinite(nextFactor)) {
                      handleSelectEnemyLevel(combatant, nextFactor);
                    }
                  }}
                  className="flex-1 min-w-0 bg-slate-900 border border-amber-600/50 rounded-md px-2 py-1 text-xs font-semibold text-amber-100 focus:outline-none focus:border-amber-400 disabled:opacity-50 cursor-pointer"
                >
                  {BESTIARY_LEVEL_PRESETS.map((p) => (
                    <option key={p.factor} value={String(p.factor)}>
                      {p.shortLabel}
                    </option>
                  ))}
                </select>
              </div>
            );
          })()}

        {/* Sin ficha vs Vida (PV) */}
        {!dtp ? (
          <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2.5 space-y-2">
            <div className="text-xs text-slate-400">Sin ficha DTP</div>
            <button
              type="button"
              onClick={() => openDtpBestiaryLinker(combatant.id)}
              className="w-full py-2.5 px-3 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-sm transition-colors shadow cursor-pointer flex items-center justify-center gap-1.5"
            >
              <span>🐉 Vincular al bestiario</span>
            </button>
            {isNpc && (
              <button
                type="button"
                onClick={() => patchTokenDtp(combatant.id, createDefaultTokenDtp('neutral'))}
                className="w-full py-2 px-3 rounded-lg bg-indigo-700 hover:bg-indigo-600 text-white font-semibold text-xs transition-colors cursor-pointer"
              >
                Crear ficha básica
              </button>
            )}
            <button
              type="button"
              onClick={() => setEditingSheetId(combatant.id)}
              className="w-full py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition-colors cursor-pointer"
            >
              Rellenar ficha manualmente
            </button>
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-1.5">
              <span
                className={`text-[15px] font-bold shrink-0 ${
                  isNpc ? 'text-indigo-300' : 'text-rose-300'
                }`}
              >
                Vida (PV)
              </span>
              <div className="flex items-center gap-1 font-mono">
                <button
                  type="button"
                  onClick={() => adjustTokenPv(combatant.id, -5)}
                  className="h-8 px-2 rounded-md bg-rose-950/80 hover:bg-rose-800 text-rose-200 text-xs font-bold cursor-pointer"
                >
                  −5
                </button>
                <button
                  type="button"
                  onClick={() => adjustTokenPv(combatant.id, -1)}
                  className="h-8 px-2 rounded-md bg-rose-950/80 hover:bg-rose-800 text-rose-200 text-xs font-bold cursor-pointer"
                >
                  −1
                </button>
                <input
                  type="number"
                  aria-label={`Vida (PV) actual de ${combatant.name}`}
                  min={0}
                  max={dtp.pvMax}
                  value={Math.min(dtp.pvCurrent, dtp.pvMax)}
                  onChange={(e) => {
                    const n = parseInt(e.target.value, 10);
                    if (Number.isFinite(n)) {
                      patchTokenDtp(combatant.id, {
                        pvCurrent: Math.max(0, Math.min(dtp.pvMax, n))
                      });
                    }
                  }}
                  className={`w-14 h-8 bg-slate-900 border rounded-md px-1 text-center text-[15px] font-bold focus:outline-none ${
                    isZeroPv
                      ? 'border-rose-500 text-rose-300'
                      : isNpc
                      ? 'border-slate-700 text-white focus:border-indigo-400'
                      : 'border-slate-700 text-white focus:border-rose-400'
                  }`}
                />
                <span className="text-slate-500 text-sm">/</span>
                <input
                  type="number"
                  aria-label={`Vida (PV) máxima de ${combatant.name}`}
                  min={1}
                  value={dtp.pvMax}
                  onChange={(e) => {
                    const n = parseInt(e.target.value, 10);
                    if (Number.isFinite(n) && n >= 1) {
                      patchTokenDtp(combatant.id, { pvMax: n });
                    }
                  }}
                  className={`w-14 h-8 bg-slate-900 border border-slate-800 rounded-md px-1 text-center text-[15px] text-slate-300 focus:outline-none ${
                    isNpc ? 'focus:border-indigo-400' : 'focus:border-rose-400'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => adjustTokenPv(combatant.id, 1)}
                  className="h-8 px-2 rounded-md bg-emerald-950/80 hover:bg-emerald-800 text-emerald-200 text-xs font-bold cursor-pointer"
                >
                  +1
                </button>
                <button
                  type="button"
                  onClick={() => adjustTokenPv(combatant.id, 5)}
                  className="h-8 px-2 rounded-md bg-emerald-950/80 hover:bg-emerald-800 text-emerald-200 text-xs font-bold cursor-pointer"
                >
                  +5
                </button>
              </div>
            </div>
            <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all ${
                  isZeroPv
                    ? 'bg-rose-600'
                    : pvPct <= 35
                    ? 'bg-amber-500'
                    : isNpc
                    ? 'bg-indigo-500'
                    : 'bg-rose-500'
                }`}
                style={{ width: `${pvPct}%` }}
              />
            </div>
            {dtp.resistanceLabel &&
              (() => {
                const linkedMonster = dtp.monsterId
                  ? bestiaryById.get(dtp.monsterId)
                  : undefined;
                const originHint = linkedMonster
                  ? formatMonsterPvOriginHint(
                      interpolateMonsterStats(linkedMonster, dtp.levelRatio ?? 0.4)
                    )
                  : null;
                return (
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-amber-200/90">
                    <span className="font-medium">⚔️ {dtp.resistanceLabel}</span>
                    {originHint && (
                      <span className="text-[10px] text-slate-400 font-mono">
                        ({originHint})
                      </span>
                    )}
                  </div>
                );
              })()}
          </div>
        )}

        {/* Popover inline de acciones especiales (📖) */}
        {openActionsId === combatant.id && (
          <div className="mt-2.5 p-2.5 rounded-lg bg-amber-950/30 border border-amber-700/40 text-xs space-y-1 text-slate-200">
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
                Sin acciones registradas. Usa «Vincular al bestiario» para cargarlas.
              </p>
            )}
          </div>
        )}

        {/* Popover inline de cinemática de muerte (💀) */}
        {killPopoverId === combatant.id && (
          <div className="mt-2.5">
            <DeathCinematicPopover
              entityId={combatant.id}
              entityName={combatant.name}
              radius={gridSize * 0.55}
              onClose={() => setKillPopoverId(null)}
              placement="inline"
            />
          </div>
        )}

        {/* Editor inline de ficha DTP */}
        {editingSheetId === combatant.id && (
          <DtpTokenSheetEditor
            entity={combatant}
            onClose={() => setEditingSheetId(null)}
            bestiaryMonsters={bestiaryState?.monsters}
          />
        )}
      </div>
    );
  };

  return (
    <aside
      aria-label="Panel lateral DTP"
      style={{ width: `${dtpPanelWidth}px` }}
      className="relative shrink-0 bg-slate-900 border-r border-slate-800 flex flex-col h-full overflow-hidden z-20 select-none text-slate-200"
    >
      {/* Cabecera del panel izquierdo */}
      <div className="px-3.5 py-2.5 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Swords className="w-5 h-5 text-amber-400 shrink-0" />
          <h2 className="text-[15px] font-bold text-white uppercase tracking-wider truncate">
            Combate DTP
          </h2>
          <span className="text-xs font-mono text-slate-400 shrink-0">
            {pjs.length} PJ · {enemies.length} EN
            {others.length > 0 ? ` · ${others.length} ?` : ''}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setDtpPanelOpen(false)}
          className="p-2 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer"
          title="Plegar panel DTP"
        >
          <PanelLeftClose className="w-5 h-5" />
        </button>
      </div>

      {/* Indicador permanente del origen del Bestiario arriba del panel */}
      <div
        aria-label="Estado del bestiario"
        className={`px-3.5 py-2 border-b text-xs shrink-0 flex items-start justify-between gap-2 ${
          !bestiaryState
            ? 'bg-slate-950/70 border-slate-800 text-slate-400'
            : isSupabaseBestiary
            ? 'bg-emerald-950/40 border-emerald-800/50 text-emerald-200'
            : 'bg-rose-950/70 border-rose-700/70 text-rose-100'
        }`}
      >
        <div className="flex items-start gap-2 min-w-0">
          {!bestiaryState ? (
            <Database className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
          ) : isSupabaseBestiary ? (
            <Database className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0">
            {!bestiaryState ? (
              <span>Cargando bestiario...</span>
            ) : isSupabaseBestiary ? (
              <span className="font-bold">
                Bestiario: Supabase ({bestiaryCount} criaturas)
              </span>
            ) : (
              <>
                <div className="font-bold text-rose-200">
                  Bestiario local ({bestiaryCount}): no se pudo leer Supabase
                </div>
                {bestiaryState.warning && (
                  <div className="text-[11px] text-rose-300/95 leading-snug mt-0.5 break-words">
                    {bestiaryState.warning}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => refreshBestiaryStatus(true)}
          disabled={bestiaryLoading}
          className="p-1.5 rounded bg-slate-800/90 hover:bg-slate-700 text-slate-200 cursor-pointer shrink-0"
          title="Recargar bestiario desde Supabase"
          aria-label="Recargar bestiario"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${bestiaryLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Barra de edición masiva de PV cuando hay 2+ tokens seleccionados */}
      <BulkTokenPvBar />

      {/* Aviso discreto si algún token vinculado tenía cambios manuales al sincronizar */}
      {skippedManualSync.length > 0 && (
        <div
          role="status"
          className="px-3.5 py-1.5 bg-amber-950/50 border-b border-amber-700/40 text-[11px] text-amber-200 flex items-center justify-between gap-2 shrink-0"
        >
          <span className="truncate">
            Cambios manuales conservados (no sobrescritos):{' '}
            <strong>{skippedManualSync.map((s) => s.name).join(', ')}</strong>
          </span>
          <button
            type="button"
            onClick={() => setSkippedManualSync([])}
            className="text-amber-300 hover:text-white text-[10px] underline shrink-0 cursor-pointer"
          >
            Ocultar
          </button>
        </div>
      )}

      {/* Cuerpo desplazable: PJs + Enemigos + Otros (sin bando) + Calculadora D100 */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* ── SECCIÓN PJs ──────────────────────────────────────────────── */}
        <section className="space-y-2">
          <button
            type="button"
            onClick={() => setPjsOpen((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-bold uppercase tracking-wider text-emerald-400 px-1 py-1 hover:text-emerald-300 cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              {pjsOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              <span>Personajes (PJs)</span>
              <span className="text-xs font-mono px-2 py-0.5 rounded bg-emerald-950/80 border border-emerald-700/50 text-emerald-300">
                {pjs.length}
              </span>
            </span>
          </button>

          {pjsOpen && (
            <div className="space-y-2.5">
              {pjs.length === 0 ? (
                <div className="text-sm text-slate-400 bg-slate-950/50 border border-slate-800/70 rounded-lg p-3 text-center">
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
                  const isTargetingThisAsAttacker = dtpTargetingAttackerId === pj.id;
                  const canBeTargetedNow = Boolean(
                    dtpTargetingAttackerId && dtpTargetingAttackerId !== pj.id
                  );
                  const displayName = getDisplayName(pj);

                  return (
                    <div
                      key={pj.id}
                      ref={(el) => {
                        cardRefs.current[pj.id] = el;
                      }}
                      data-entity-card-id={pj.id}
                      data-selected={isSelected ? 'true' : 'false'}
                      onMouseEnter={() => setHoveredDtpEntityId(pj.id)}
                      onMouseLeave={() => setHoveredDtpEntityId(null)}
                      onClick={(e) => handleCardSelectAndCenter(pj, e)}
                      className={`rounded-xl p-3 border transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-sky-950/60 border-sky-400 ring-2 ring-sky-400/40 shadow-lg shadow-sky-950/50'
                          : isTargetingThisAsAttacker
                          ? 'bg-emerald-950/50 border-emerald-400 ring-2 ring-emerald-400/40'
                          : 'bg-slate-950/65 border-slate-800 hover:border-amber-400/50 hover:bg-slate-900/90'
                      }`}
                    >
                      {/* Primera línea: Avatar + Nombre en grande */}
                      <div className="flex items-center gap-2.5 min-w-0 mb-2">
                        <TokenMiniAvatar entity={pj} displayName={displayName} />
                        <div className="min-w-0 flex-1">
                          <div className="text-[16px] font-bold text-white truncate leading-tight">
                            {displayName}
                          </div>
                          {pj.controlledBy && pj.controlledBy.trim() && (() => {
                            const ctrlName = pj.controlledBy.trim();
                            const ctrlKey = normalizePlayerKey(ctrlName);
                            const isOnline = pmConnectedKeys.includes(ctrlKey);
                            return (
                              <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-400">
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${
                                    isOnline ? 'bg-emerald-400' : 'bg-slate-600'
                                  }`}
                                  title={isOnline ? 'Móvil conectado en privado' : 'Móvil desconectado'}
                                />
                                <span className="truncate">{ctrlName}</span>
                              </div>
                            );
                          })()}
                        </div>
                      </div>

                      {/* Botón contextual destacado "🎯 Atacar a este" cuando otro token inició ataque */}
                      {canBeTargetedNow && (
                        <button
                          type="button"
                          onClick={() => selectDtpCombatPair(dtpTargetingAttackerId!, pj.id)}
                          className="w-full mb-2.5 py-2.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-sm shadow-lg ring-2 ring-rose-300/70 transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <span>🎯 Atacar a este</span>
                        </button>
                      )}

                      {/* Segunda línea: Resumen stats + botones de acción */}
                      <div className="flex items-center justify-between gap-2 mb-2.5">
                        {dtp ? (
                          <div className="min-w-0">
                            <div className="text-xs text-slate-300 font-mono truncate flex items-center gap-1">
                              <span className="truncate">
                                BD {dtp.BD} · {ARMOR_NAMES[dtp.armor || 'cuero']}
                                {dtp.BO !== 0 ? ` · BO ${dtp.BO}` : ''}
                              </span>
                              <span className="text-slate-500 shrink-0">·</span>
                              <span
                                className="inline-flex items-center gap-0.5 text-slate-300 shrink-0"
                                title="Movimiento (casillas por turno)"
                              >
                                <Footprints className="w-3 h-3 text-slate-400" />
                                <span>{formatTokenMovementLabel(pj.movementBudget)}</span>
                              </span>
                            </div>
                            {(dtp.BA !== undefined ||
                              (dtp.BE && dtp.BE !== '-') ||
                              (dtp.BI && dtp.BI !== '-')) && (
                              <div className="text-[11px] text-slate-400 font-mono truncate mt-0.5">
                                {[
                                  dtp.BA !== undefined ? `BA ${dtp.BA}` : null,
                                  dtp.BE && dtp.BE !== '-' ? `BE ${dtp.BE}` : null,
                                  dtp.BI && dtp.BI !== '-' ? `BI ${dtp.BI}` : null
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="text-xs text-amber-400 font-medium">
                            Sin ficha
                          </div>
                        )}

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              isTargetingThisAsAttacker
                                ? cancelDtpAttackTargeting()
                                : startDtpAttackTargeting(pj.id)
                            }
                            className={`h-9 w-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                              isTargetingThisAsAttacker
                                ? 'bg-emerald-500 text-slate-950 ring-2 ring-emerald-300'
                                : isAttacker
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-800 hover:bg-emerald-700/70 text-emerald-300'
                            }`}
                            title="Atacar con este"
                            aria-label="Atacar con este"
                          >
                            <Swords className="w-4 h-4" />
                          </button>
                          {(() => {
                            const ctrlName = pj.controlledBy?.trim() || '';
                            const ctrlKey = normalizePlayerKey(ctrlName);
                            const unread = ctrlKey ? pmUnreadByPlayer[ctrlKey] || 0 : 0;
                            return (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openPrivateMessagesModal(ctrlName || displayName)}
                                  className={`relative h-9 w-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                                    unread > 0
                                      ? 'bg-indigo-600 text-white ring-1 ring-emerald-400'
                                      : 'bg-slate-800 hover:bg-indigo-700/70 text-indigo-300'
                                  }`}
                                  title={
                                    ctrlName
                                      ? `Enviar mensaje privado a ${ctrlName}`
                                      : `Enviar mensaje privado (${displayName})`
                                  }
                                  aria-label="Enviar mensaje privado"
                                >
                                  <Mail className="w-4 h-4" />
                                  {unread > 0 && (
                                    <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-emerald-400 text-slate-950 text-[9px] font-extrabold flex items-center justify-center">
                                      {unread}
                                    </span>
                                  )}
                                </button>
                                {ctrlName && (
                                  <button
                                    type="button"
                                    onClick={() => openPlayerLinkModal(ctrlName, displayName)}
                                    className="h-9 px-2 rounded-lg flex items-center gap-1 bg-slate-800 hover:bg-sky-700/70 text-sky-300 hover:text-white text-[11px] font-semibold cursor-pointer"
                                    title={`Enlace del jugador y código QR personal de ${ctrlName}`}
                                    aria-label={`Enlace del jugador de ${ctrlName}`}
                                  >
                                    <QrCode className="w-3.5 h-3.5 shrink-0" />
                                    <span className="hidden sm:inline">Enlace</span>
                                  </button>
                                )}
                              </>
                            );
                          })()}
                          <button
                            type="button"
                            onClick={() =>
                              setEditingSheetId((curr) => (curr === pj.id ? null : pj.id))
                            }
                            className="h-9 w-9 rounded-lg flex items-center justify-center bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
                            title="Editar ficha"
                            aria-label="Editar ficha"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {!dtp ? (
                        <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-2.5 flex items-center justify-between gap-2">
                          <span className="text-sm text-slate-400">Sin ficha DTP</span>
                          <button
                            type="button"
                            onClick={() => setEditingSheetId(pj.id)}
                            className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold text-sm transition-colors cursor-pointer"
                          >
                            Rellenar ficha
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {/* Vida (PV) del PJ */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-[15px] font-bold text-rose-300 shrink-0">
                                Vida (PV)
                              </span>
                              <div className="flex items-center gap-1 font-mono">
                                <button
                                  type="button"
                                  onClick={() => adjustTokenPv(pj.id, -5)}
                                  className="h-8 px-2 rounded-md bg-rose-950/80 hover:bg-rose-800 text-rose-200 text-xs font-bold cursor-pointer"
                                >
                                  −5
                                </button>
                                <button
                                  type="button"
                                  onClick={() => adjustTokenPv(pj.id, -1)}
                                  className="h-8 px-2 rounded-md bg-rose-950/80 hover:bg-rose-800 text-rose-200 text-xs font-bold cursor-pointer"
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
                                  className="w-14 h-8 bg-slate-900 border border-slate-700 rounded-md px-1 text-center text-[15px] text-white font-bold focus:outline-none focus:border-rose-400"
                                />
                                <span className="text-slate-500 text-sm">/</span>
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
                                  className="w-14 h-8 bg-slate-900 border border-slate-800 rounded-md px-1 text-center text-[15px] text-slate-300 focus:outline-none focus:border-rose-400"
                                />
                                <button
                                  type="button"
                                  onClick={() => adjustTokenPv(pj.id, 1)}
                                  className="h-8 px-2 rounded-md bg-emerald-950/80 hover:bg-emerald-800 text-emerald-200 text-xs font-bold cursor-pointer"
                                >
                                  +1
                                </button>
                                <button
                                  type="button"
                                  onClick={() => adjustTokenPv(pj.id, 5)}
                                  className="h-8 px-2 rounded-md bg-emerald-950/80 hover:bg-emerald-800 text-emerald-200 text-xs font-bold cursor-pointer"
                                >
                                  +5
                                </button>
                              </div>
                            </div>
                            <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full transition-all ${
                                  pvPct <= 25 ? 'bg-rose-500' : pvPct <= 55 ? 'bg-amber-500' : 'bg-emerald-500'
                                }`}
                                style={{ width: `${pvPct}%` }}
                              />
                            </div>
                          </div>

                          {/* Poder (PP) del PJ */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-[15px] font-bold text-sky-300 shrink-0">
                                Poder (PP)
                              </span>
                              <div className="flex items-center gap-1 font-mono">
                                <button
                                  type="button"
                                  onClick={() => adjustTokenPp(pj.id, -1)}
                                  className="h-8 px-2.5 rounded-md bg-sky-950/80 hover:bg-sky-800 text-sky-200 text-xs font-bold cursor-pointer"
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
                                  className="w-14 h-8 bg-slate-900 border border-slate-700 rounded-md px-1 text-center text-[15px] text-sky-200 font-bold focus:outline-none focus:border-sky-400"
                                />
                                <span className="text-slate-500 text-sm">/</span>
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
                                  className="w-14 h-8 bg-slate-900 border border-slate-800 rounded-md px-1 text-center text-[15px] text-slate-300 focus:outline-none focus:border-sky-400"
                                />
                                <button
                                  type="button"
                                  onClick={() => adjustTokenPp(pj.id, 1)}
                                  className="h-8 px-2.5 rounded-md bg-sky-950/80 hover:bg-sky-800 text-sky-200 text-xs font-bold cursor-pointer"
                                >
                                  +1
                                </button>
                              </div>
                            </div>
                            {ppMax > 0 && (
                              <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full bg-sky-400 transition-all"
                                  style={{ width: `${ppPct}%` }}
                                />
                              </div>
                            )}
                          </div>

                          {/* Flechas y monedas rápidas (PJ) */}
                          <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-800/70">
                            <div className="flex items-center justify-between gap-1 bg-slate-900/70 border border-slate-800 rounded-md px-1.5 py-1">
                              <span className="text-xs select-none" title="Flechas">🏹</span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  aria-label={`Restar flecha a ${pj.name}`}
                                  onClick={() =>
                                    patchTokenDtp(pj.id, {
                                      arrows: Math.max(0, (dtp?.arrows ?? 0) - 1)
                                    })
                                  }
                                  className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
                                >
                                  −
                                </button>
                                <input
                                  type="number"
                                  aria-label={`Flechas de ${pj.name}`}
                                  min={0}
                                  placeholder="—"
                                  value={dtp?.arrows ?? ''}
                                  onChange={(e) => {
                                    const raw = e.target.value.trim();
                                    if (raw === '') {
                                      patchTokenDtp(pj.id, { arrows: undefined });
                                    } else {
                                      const n = parseInt(raw, 10);
                                      if (Number.isFinite(n)) {
                                        patchTokenDtp(pj.id, { arrows: Math.max(0, n) });
                                      }
                                    }
                                  }}
                                  className="w-11 h-6 bg-slate-950 border border-slate-700 rounded text-center text-xs font-mono text-amber-200 focus:outline-none focus:border-amber-400"
                                />
                                <button
                                  type="button"
                                  aria-label={`Sumar flecha a ${pj.name}`}
                                  onClick={() =>
                                    patchTokenDtp(pj.id, {
                                      arrows: Math.max(0, (dtp?.arrows ?? 0) + 1)
                                    })
                                  }
                                  className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
                                >
                                  +
                                </button>
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-1 bg-slate-900/70 border border-slate-800 rounded-md px-1.5 py-1">
                              <span className="text-xs select-none" title="Monedas">🪙</span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  aria-label={`Restar moneda a ${pj.name}`}
                                  onClick={() =>
                                    patchTokenDtp(pj.id, {
                                      coins: Math.max(0, (dtp?.coins ?? 0) - 1)
                                    })
                                  }
                                  className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
                                >
                                  −
                                </button>
                                <input
                                  type="number"
                                  aria-label={`Monedas de ${pj.name}`}
                                  min={0}
                                  placeholder="—"
                                  value={dtp?.coins ?? ''}
                                  onChange={(e) => {
                                    const raw = e.target.value.trim();
                                    if (raw === '') {
                                      patchTokenDtp(pj.id, { coins: undefined });
                                    } else {
                                      const n = parseInt(raw, 10);
                                      if (Number.isFinite(n)) {
                                        patchTokenDtp(pj.id, { coins: Math.max(0, n) });
                                      }
                                    }
                                  }}
                                  className="w-11 h-6 bg-slate-950 border border-slate-700 rounded text-center text-xs font-mono text-yellow-200 focus:outline-none focus:border-yellow-400"
                                />
                                <button
                                  type="button"
                                  aria-label={`Sumar moneda a ${pj.name}`}
                                  onClick={() =>
                                    patchTokenDtp(pj.id, {
                                      coins: Math.max(0, (dtp?.coins ?? 0) + 1)
                                    })
                                  }
                                  className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={async () => {
                              const { templates } = await listPlayerCharacters();
                              const normName = (pj.name || '').trim().toLowerCase();
                              const existing =
                                templates.find((t) => t.name.trim().toLowerCase() === normName) ||
                                (pj.assetId
                                  ? templates.find((t) => t.assetId === pj.assetId)
                                  : undefined);
                              const tpl = await buildPlayerCharacterTemplateFromBoardEntity(
                                pj,
                                useGameStore.getState().game.grid.size || 70,
                                existing
                              );
                              const res = await savePlayerCharacterTemplate(tpl);
                              addToast(
                                existing
                                  ? `Plantilla "${tpl.name}" actualizada en Personajes del grupo${res.cloudTableMissing ? ' (local)' : ''}`
                                  : `"${tpl.name}" guardado en Personajes del grupo${res.cloudTableMissing ? ' (local)' : ''}`,
                                'success',
                                2500
                              );
                            }}
                            className="w-full py-1 px-2 rounded bg-emerald-900/70 hover:bg-emerald-800 border border-emerald-600/60 text-emerald-200 text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            Guardar en Personajes del grupo
                          </button>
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
        <section className="space-y-2 pt-2 border-t border-slate-800/80">
          <button
            type="button"
            onClick={() => setEnemiesOpen((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-bold uppercase tracking-wider text-rose-400 px-1 py-1 hover:text-rose-300 cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              {enemiesOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              <span>Enemigos</span>
              <span className="text-xs font-mono px-2 py-0.5 rounded bg-rose-950/80 border border-rose-700/50 text-rose-300">
                {enemies.length}
              </span>
            </span>
          </button>

          {enemiesOpen && (
            <div className="space-y-2.5">
              {enemies.length === 0 ? (
                <div className="text-sm text-slate-400 bg-slate-950/50 border border-slate-800/70 rounded-lg p-3 text-center">
                  No hay enemigos en el tablero. Puedes soltar uno desde la pestaña{' '}
                  <strong className="text-amber-300">🐉 Bestiario</strong>.
                </div>
              ) : (
                enemies.map((enemy) => renderCombatantCard(enemy, 'enemy'))
              )}
            </div>
          )}
        </section>

        {/* ── SECCIÓN PNJ / ALIADOS ────────────────────────────────────── */}
        <section
          aria-label="PNJ / Aliados"
          className="space-y-2 pt-2 border-t border-slate-800/80"
        >
          <button
            type="button"
            onClick={() => setNpcsOpen((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-bold uppercase tracking-wider text-indigo-300 px-1 py-1 hover:text-indigo-200 cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              {npcsOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              <span>PNJ / Aliados</span>
              <span className="text-xs font-mono px-2 py-0.5 rounded bg-indigo-950/80 border border-indigo-600/60 text-indigo-200">
                {npcs.length}
              </span>
            </span>
          </button>

          {npcsOpen && (
            <div className="space-y-2.5">
              {npcs.length === 0 ? (
                <div className="text-xs text-slate-400 bg-slate-950/50 border border-slate-800/70 rounded-lg p-2.5 text-center">
                  Sin PNJ o aliados en el tablero. Puedes marcar cualquier token neutral como{' '}
                  <strong className="text-indigo-300">Hacer PNJ</strong>.
                </div>
              ) : (
                npcs.map((npc) => renderCombatantCard(npc, 'npc'))
              )}
            </div>
          )}
        </section>

        {/* ── SECCIÓN OTROS (SIN CLASIFICAR) ──────────────────────────── */}
        {others.length > 0 && (
          <section
            aria-label="Otros (sin clasificar)"
            className="space-y-2 pt-2 border-t border-slate-800/80"
          >
            <button
              type="button"
              onClick={() => setOthersOpen((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-300 px-1 py-1 hover:text-white cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                {othersOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                <span>Otros (sin clasificar)</span>
                <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300">
                  {others.length}
                </span>
              </span>
            </button>

            {othersOpen && (
              <div className="space-y-2">
                {others.map((tok) => {
                  const isSelected = selectedEntityIds.includes(tok.id);
                  const displayName = getDisplayName(tok);
                  return (
                    <div
                      key={tok.id}
                      ref={(el) => {
                        cardRefs.current[tok.id] = el;
                      }}
                      data-entity-card-id={tok.id}
                      data-selected={isSelected ? 'true' : 'false'}
                      onMouseEnter={() => setHoveredDtpEntityId(tok.id)}
                      onMouseLeave={() => setHoveredDtpEntityId(null)}
                      onClick={(e) => handleCardSelectAndCenter(tok, e)}
                      className={`rounded-xl p-3 border transition-all cursor-pointer space-y-2.5 ${
                        isSelected
                          ? 'bg-sky-950/60 border-sky-400 ring-2 ring-sky-400/40 shadow-lg shadow-sky-950/50'
                          : 'bg-slate-950/65 border-slate-800 hover:border-amber-400/50 hover:bg-slate-900/90'
                      }`}
                    >
                      {/* Primera línea: Avatar + Nombre en grande */}
                      <div className="flex items-center gap-2.5 min-w-0">
                        <TokenMiniAvatar entity={tok} displayName={displayName} />
                        <div className="min-w-0 flex-1">
                          <div className="text-[16px] font-bold text-white truncate leading-tight">
                            {displayName}
                          </div>
                          <div className="text-xs text-slate-400 mt-0.5">
                            {tok.dtp ? 'Sin clasificar' : 'Sin clasificar · Sin ficha'}
                          </div>
                        </div>
                      </div>

                      {/* Botón contextual destacado "🎯 Atacar a este" si otro token inició ataque */}
                      {dtpTargetingAttackerId && dtpTargetingAttackerId !== tok.id && (
                        <button
                          type="button"
                          onClick={() => selectDtpCombatPair(dtpTargetingAttackerId, tok.id)}
                          className="w-full py-2.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-sm shadow-lg ring-2 ring-rose-300/70 transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <span>🎯 Atacar a este</span>
                        </button>
                      )}

                      {/* Botón grande "Vincular al bestiario" para neutrales sin ficha */}
                      {!tok.dtp && (
                        <button
                          type="button"
                          onClick={() => openDtpBestiaryLinker(tok.id)}
                          className="w-full py-2.5 px-3 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-sm transition-colors shadow cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <span>🐉 Vincular al bestiario</span>
                        </button>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => handleMakeEnemy(tok)}
                          className="py-2 px-3 rounded-lg bg-rose-900/75 hover:bg-rose-700 border border-rose-700/60 text-rose-100 font-semibold text-xs transition-colors cursor-pointer"
                        >
                          Hacer enemigo
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMakePj(tok)}
                          className="py-2 px-3 rounded-lg bg-emerald-900/75 hover:bg-emerald-700 border border-emerald-700/60 text-emerald-100 font-semibold text-xs transition-colors cursor-pointer"
                        >
                          Hacer PJ
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMakeNpc(tok)}
                          className="py-2 px-3 rounded-lg bg-indigo-900/75 hover:bg-indigo-700 border border-indigo-600/60 text-indigo-100 font-semibold text-xs transition-colors cursor-pointer"
                        >
                          Hacer PNJ
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMakeObject(tok)}
                          className="py-2 px-3 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-slate-600/60 text-slate-200 font-semibold text-xs transition-colors cursor-pointer"
                        >
                          Es un objeto
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ── DESPLEGABLE CALCULADORA D100 Y BOTÓN "ABRIR EN GRANDE" ───── */}
        <section className="pt-2.5 border-t border-slate-800 space-y-2.5">
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setDtpCalculatorOpen(!dtpCalculatorOpen)}
              className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg bg-slate-950/80 hover:bg-slate-800/80 border border-slate-700/80 text-sm font-bold text-amber-300 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-amber-400" />
                <span>Calculadora D100 · Bestiario · Tablas</span>
              </span>
              {dtpCalculatorOpen ? (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-400" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setDtpCalculatorModalOpen(true)}
              className="w-full py-2.5 px-3 rounded-lg bg-sky-700/90 hover:bg-sky-600 border border-sky-500/60 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors shadow cursor-pointer"
            >
              <Maximize2 className="w-4 h-4" />
              <span>Abrir calculadora en grande</span>
            </button>
          </div>

          {dtpCalculatorOpen && <DtpCalculatorPanel />}
        </section>

        {/* ── DESPLEGABLE PLEGADO OBJETOS (N) AL FINAL DE LA COLUMNA ───── */}
        {objects.length > 0 && (
          <section
            aria-label="Objetos"
            className="space-y-1.5 pt-2 border-t border-slate-800/80"
          >
            <button
              type="button"
              onClick={() => setObjectsOpen((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-400 px-1 py-1 hover:text-slate-200 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                {objectsOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                <span>Objetos ({objects.length})</span>
              </span>
            </button>

            {objectsOpen && (
              <div className="space-y-1.5">
                {objects.map((obj) => {
                  const isSelected = selectedEntityIds.includes(obj.id);
                  const displayName = getDisplayName(obj);
                  return (
                    <div
                      key={obj.id}
                      ref={(el) => {
                        cardRefs.current[obj.id] = el;
                      }}
                      data-entity-card-id={obj.id}
                      data-selected={isSelected ? 'true' : 'false'}
                      onMouseEnter={() => setHoveredDtpEntityId(obj.id)}
                      onMouseLeave={() => setHoveredDtpEntityId(null)}
                      onClick={(e) => handleCardSelectAndCenter(obj, e)}
                      className={`rounded-lg px-2.5 py-1.5 border flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-sky-950/60 border-sky-400'
                          : 'bg-slate-950/60 border-slate-800/80 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <TokenMiniAvatar entity={obj} displayName={displayName} size="sm" />
                        <span className="text-xs font-medium text-slate-200 truncate">
                          {displayName}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleClearDtpRole(obj);
                        }}
                        className="text-[10px] px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white shrink-0 transition-colors cursor-pointer"
                      >
                        Volver a sin clasificar
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Tirador lateral derecho para redimensionar el panel arrastrando */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Redimensionar panel DTP"
        onPointerDown={handleResizePointerDown}
        title="Arrastra para cambiar el ancho del panel"
        className={`absolute top-0 right-0 bottom-0 w-2 cursor-col-resize z-30 transition-colors ${
          isResizing ? 'bg-sky-500/70' : 'hover:bg-sky-500/40 bg-transparent'
        }`}
      />
    </aside>
  );
};
