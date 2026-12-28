import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, Unlock, Copy, Trash2, Sparkles, FlipHorizontal, FlipVertical, RotateCcw, Play, Pause, Volume2, VolumeX, ArrowUpToLine, ArrowDownToLine, ZoomIn, Skull, Swords, Info } from 'lucide-react';
import { useGameStore } from '../../../stores/useGameStore';
import { useUIStore } from '../../../stores/useUIStore';
import { worldToScreen, localToWorld } from '../../../pixi/utils/coordinates';
import { crossTrapManager } from '../../../modules/traps/crossTrapManager';
import { DeathCinematicPopover } from './DeathCinematicPopover';
import { hasTokenBestiaryActions } from './dtp/DtpMonsterActionsList';

import type { PixiRenderer } from '../../../pixi/PixiRenderer';

interface FastActionBarProps {
  selectedEntityId: string;
  canvasWidth: number;
  canvasHeight: number;
  renderer?: PixiRenderer | null;
  isDragging?: boolean;
}

export const FastActionBar: React.FC<FastActionBarProps> = ({
  selectedEntityId,
  canvasWidth,
  canvasHeight,
  renderer,
  isDragging = false
}) => {
  const entity = useGameStore((s) => s.game.entities.find((e) => e.id === selectedEntityId));
  const camera = useGameStore((s) => s.game.masterCamera);
  const allEntities = useGameStore((s) => s.game.entities);
  const updateEntity = useGameStore((s) => s.updateEntity);
  const toggleEntityLock = useGameStore((s) => s.toggleEntityLock);
  const duplicateEntity = useGameStore((s) => s.duplicateEntity);
  const removeEntities = useGameStore((s) => s.removeEntities);
  const resetTokenMovement = useGameStore((s) => s.resetTokenMovement);
  const adjustTokenMovement = useGameStore((s) => s.adjustTokenMovement);
  const bringEntityToFront = useGameStore((s) => s.bringEntityToFront);
  const sendEntityToBack = useGameStore((s) => s.sendEntityToBack);
  const openTokenSpotlight = useGameStore((s) => s.openTokenSpotlight);
  const setEditingTokenStatusesId = useUIStore((s) => s.setEditingTokenStatusesId);
  const startDtpAttackTargeting = useUIStore((s) => s.startDtpAttackTargeting);
  const openDtpTokenActionsModal = useUIStore((s) => s.openDtpTokenActionsModal);
  const addToast = useUIStore((s) => s.addToast);
  const [showDeathMenu, setShowDeathMenu] = useState(false);

  useEffect(() => {
    setShowDeathMenu(false);
  }, [selectedEntityId, isDragging]);

  if (!entity || entity.type === 'wall') return null;

  // Calcular centro y rotación teniendo en cuenta el mapa padre si aplica
  let worldCenter = { x: entity.x, y: entity.y };
  let worldRot = entity.rotation || 0;

  if (entity.mapId) {
    const parentMap = allEntities.find((e) => e.id === entity.mapId);
    if (parentMap) {
      worldCenter = localToWorld(
        { x: entity.x, y: entity.y },
        { x: parentMap.x, y: parentMap.y },
        parentMap.rotation,
        parentMap.scaleX,
        parentMap.scaleY
      );
      worldRot = (entity.rotation || 0) + parentMap.rotation;
    }
  }

  // Obtener dimensiones locales exactas desde el Gizmo o fallback
  let localBounds = {
    offsetX: -35,
    offsetY: -35,
    width: 70,
    height: 70
  };

  if (renderer?.gizmoLayer) {
    localBounds = renderer.gizmoLayer.getEntityLocalBounds(entity);
  } else if (entity.type === 'door' && entity.door) {
    const w = entity.door.length ?? 70;
    const h = 12;
    localBounds = { offsetX: -w / 2, offsetY: -h / 2, width: w, height: h };
  }

  const { offsetX, offsetY, width, height } = localBounds;
  const sx = entity.scaleX || 1;
  const sy = entity.scaleY || 1;
  const absSy = Math.max(0.001, Math.abs(sy));

  const cosR = Math.cos(worldRot);
  const sinR = Math.sin(worldRot);

  // Esquinas de la caja delimitadora en espacio local escalado
  const localCorners = [
    { x: offsetX * sx, y: offsetY * sy },
    { x: (offsetX + width) * sx, y: offsetY * sy },
    { x: (offsetX + width) * sx, y: (offsetY + height) * sy },
    { x: offsetX * sx, y: (offsetY + height) * sy }
  ];

  // Si no está bloqueada, incluir la manija de rotación del gizmo (que sobresale por arriba)
  if (!entity.locked) {
    const zoom = Math.max(0.01, camera.zoom);
    const handleDist = 26 / (zoom * absSy);
    const rotHandleY = offsetY - handleDist;
    const centerX = offsetX + width / 2;
    // La manija tiene un círculo de radio 6px + margen de 2px en pantalla
    const rotRadiusLocal = 8 / (zoom * absSy);
    localCorners.push(
      { x: centerX * sx, y: (rotHandleY - rotRadiusLocal) * sy },
      { x: centerX * sx, y: (rotHandleY + rotRadiusLocal) * sy }
    );
  }

  // Si es token y tiene estados visibles, incluir la altura de los estados apilados arriba
  if (entity.type === 'token' && Array.isArray(entity.statuses) && entity.statuses.length > 0) {
    const zoom = Math.max(0.01, camera.zoom);
    const gap = Math.max(6, 8 / zoom);
    const targetTextHeight = Math.max(12 / zoom, 0.22 * 70);
    const pillH = Math.round(targetTextHeight * 1.45);
    const badgeSpacing = pillH + Math.max(3, Math.round(targetTextHeight * 0.2));
    const totalStatusesH = entity.statuses.length * badgeSpacing;
    const statusTopLocalY = offsetY - (gap + totalStatusesH) / absSy;
    localCorners.push({ x: 0, y: statusTopLocalY * sy });
  }

  const worldCorners = localCorners.map((c) => ({
    x: worldCenter.x + (c.x * cosR - c.y * sinR),
    y: worldCenter.y + (c.x * sinR + c.y * cosR)
  }));

  const screenCorners = worldCorners.map((pt) =>
    worldToScreen(pt, camera, canvasWidth, canvasHeight)
  );

  const minScreenY = Math.min(...screenCorners.map((p) => p.y));
  const maxScreenY = Math.max(...screenCorners.map((p) => p.y));
  const minScreenX = Math.min(...screenCorners.map((p) => p.x));
  const maxScreenX = Math.max(...screenCorners.map((p) => p.x));
  const centerScreenX = (minScreenX + maxScreenX) / 2;

  // Altura aproximada de la barra rápida
  const BAR_HEIGHT = 42;
  const TOP_TOOLBAR_HEIGHT = 56;
  // Colocar por encima del gizmo (incluida la manija de rotación) con 8px de separación.
  // Si no cabe arriba (chocaría con el borde superior / toolbar), colocar debajo con 8px.
  const fitsAbove = minScreenY - 8 - BAR_HEIGHT >= TOP_TOOLBAR_HEIGHT;

  const leftClamped = Math.max(110, Math.min(canvasWidth - 110, centerScreenX));
  const topClamped = fitsAbove
    ? Math.max(TOP_TOOLBAR_HEIGHT + BAR_HEIGHT, minScreenY - 8)
    : Math.min(canvasHeight - BAR_HEIGHT - 12, maxScreenY + 8);
  const transformStyle = fitsAbove ? 'translate(-50%, -100%)' : 'translate(-50%, 0)';

  const isVisible = entity.visibleToPlayers !== false;
  const isLocked = !!entity.locked;
  const isToken = entity.type === 'token';
  const statusCount = isToken && Array.isArray(entity.statuses) ? entity.statuses.length : 0;

  const handlePointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
  };

  const handleToggleVisibility = (e: React.MouseEvent) => {
    e.stopPropagation();
    updateEntity(entity.id, { visibleToPlayers: !isVisible }, true);
  };

  const handleToggleLock = (e: React.MouseEvent) => {
    e.stopPropagation();
    toggleEntityLock(entity.id);
  };

  const handleDuplicate = (e: React.MouseEvent) => {
    e.stopPropagation();
    const newId = duplicateEntity(entity.id);
    if (newId) {
      addToast('Entidad duplicada', 'info', 2000);
    }
  };

  const handleFlipHorizontal = (e: React.MouseEvent) => {
    e.stopPropagation();
    useGameStore.getState().flipEntitiesHorizontal([entity.id]);
  };

  const handleFlipVertical = (e: React.MouseEvent) => {
    e.stopPropagation();
    useGameStore.getState().flipEntitiesVertical([entity.id]);
  };

  const handleDelete = (e: React.MouseEvent) => {
    e.stopPropagation();
    removeEntities([entity.id]);
    useUIStore.getState().clearSelection();
  };

  const handleOpenStatuses = (e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingTokenStatusesId(entity.id);
  };

  return (
    <div
      className={`absolute flex items-center gap-0.5 bg-slate-900/95 backdrop-blur-md border border-slate-700/80 rounded-lg p-1 shadow-2xl text-slate-200 z-40 select-none transition-all duration-150 ${
        isDragging
          ? 'opacity-0 pointer-events-none scale-95'
          : 'opacity-100 pointer-events-auto scale-100 animate-in fade-in zoom-in-95'
      }`}
      style={{
        left: `${Math.round(leftClamped)}px`,
        top: `${Math.round(topClamped)}px`,
        transform: transformStyle,
        pointerEvents: isDragging ? 'none' : 'auto'
      }}
      onPointerDown={handlePointerDown}
      onMouseDown={handleMouseDown}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Botón Ojo (Visibilidad en la tele de los jugadores) */}
      <button
        type="button"
        onClick={handleToggleVisibility}
        className={`p-1.5 rounded-md transition-colors ${
          isVisible
            ? 'text-slate-300 hover:text-white hover:bg-slate-800'
            : 'text-amber-400 bg-amber-950/50 hover:bg-amber-900/60'
        }`}
        title={isVisible ? 'Visible para jugadores (clic para ocultar)' : 'Oculto para jugadores (clic para mostrar)'}
      >
        {isVisible ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
      </button>

      {/* Botón Candado (Bloquear posición/rotación) */}
      <button
        type="button"
        onClick={handleToggleLock}
        className={`p-1.5 rounded-md transition-colors ${
          isLocked
            ? 'text-rose-400 bg-rose-950/50 hover:bg-rose-900/60'
            : 'text-slate-300 hover:text-white hover:bg-slate-800'
        }`}
        title={isLocked ? 'Bloqueado (clic para desbloquear)' : 'Desbloqueado (clic para bloquear)'}
      >
        {isLocked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
      </button>

      {/* Botón Duplicar */}
      <button
        type="button"
        onClick={handleDuplicate}
        className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
        title="Duplicar entidad"
      >
        <Copy className="w-4 h-4" />
      </button>

      {/* Botón Voltear horizontal */}
      <button
        type="button"
        onClick={handleFlipHorizontal}
        className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
        title="Voltear horizontal (espejo izquierda-derecha) [F]"
      >
        <FlipHorizontal className="w-4 h-4" />
      </button>

      {/* Botón Voltear vertical */}
      <button
        type="button"
        onClick={handleFlipVertical}
        className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
        title="Voltear vertical (espejo arriba-abajo) [Shift+F]"
      >
        <FlipVertical className="w-4 h-4" />
      </button>

      {/* Botón Ver en grande (Spotlight) para tokens, objetos y efectos con imagen */}
      {(entity.type === 'token' || entity.type === 'object' || entity.type === 'effect') && Boolean(entity.assetId) && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openTokenSpotlight(entity.id);
          }}
          className="p-1.5 rounded-md text-slate-300 hover:text-sky-300 hover:bg-slate-800 transition-colors"
          title="Ver en grande (doble clic)"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
      )}

      {/* Botones de orden de capa (Traer arriba / Enviar abajo) para tokens, objetos y efectos/trampas */}
      {(entity.type === 'token' || entity.type === 'object' || entity.type === 'effect') && (
        <>
          <div className="w-[1px] h-4 bg-slate-700/80 mx-0.5" />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              bringEntityToFront(entity.id);
            }}
            className="p-1.5 rounded-md text-slate-300 hover:text-sky-300 hover:bg-slate-800 transition-colors"
            title="Traer arriba (poner encima de otros tokens/trampas)"
          >
            <ArrowUpToLine className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              sendEntityToBack(entity.id);
            }}
            className="p-1.5 rounded-md text-slate-300 hover:text-sky-300 hover:bg-slate-800 transition-colors"
            title="Enviar abajo (poner debajo de otros tokens/trampas)"
          >
            <ArrowDownToLine className="w-4 h-4" />
          </button>
        </>
      )}

      {/* Botón Borrar */}
      <button
        type="button"
        onClick={handleDelete}
        className="p-1.5 rounded-md text-slate-300 hover:text-rose-400 hover:bg-rose-950/40 transition-colors"
        title="Eliminar entidad"
      >
        <Trash2 className="w-4 h-4" />
      </button>

      {/* Botones de Trampa de pinchos */}
      {entity.type === 'effect' && entity.effect?.preset === 'spike_trap' && (
        <>
          <div className="w-[1px] h-4 bg-slate-700/80 mx-0.5" />
          <button
            type="button"
            onClick={() => {
              updateEntity(
                entity.id,
                {
                  effect: {
                    ...entity.effect!,
                    trapTriggerTime: Date.now()
                  }
                },
                true
              );
              addToast('¡Trampa de pinchos activada!', 'info', 1500);
            }}
            className="p-1.5 rounded-md text-amber-400 bg-amber-950/40 hover:bg-amber-900/60 hover:text-amber-300 transition-colors"
            title="Activar trampa (dispara oleada de pinchos y sonido)"
          >
            <Play className="w-4 h-4 fill-current" />
          </button>

          <button
            type="button"
            onClick={() => {
              const currentEnabled = entity.effect?.soundEnabled ?? true;
              updateEntity(
                entity.id,
                {
                  effect: {
                    ...entity.effect!,
                    soundEnabled: !currentEnabled
                  }
                },
                true
              );
              addToast(
                currentEnabled ? 'Sonido de trampa silenciado' : 'Sonido de trampa activado',
                'info',
                1500
              );
            }}
            className={`p-1.5 rounded-md transition-colors ${
              (entity.effect?.soundEnabled ?? true)
                ? 'text-emerald-400 hover:text-emerald-300 hover:bg-slate-800'
                : 'text-slate-500 hover:text-slate-300 hover:bg-slate-800'
            }`}
            title={
              (entity.effect?.soundEnabled ?? true)
                ? 'Sonido activado (clic para silenciar)'
                : 'Sonido silenciado (clic para activar)'
            }
          >
            {(entity.effect?.soundEnabled ?? true) ? (
              <Volume2 className="w-4 h-4" />
            ) : (
              <VolumeX className="w-4 h-4" />
            )}
          </button>
        </>
      )}

      {/* Botón de Puerta giratoria en X (Pausar / Reanudar) */}
      {entity.type === 'effect' && entity.effect?.preset === 'cross_revolving_door' && (
        <>
          <div className="w-[1px] h-4 bg-slate-700/80 mx-0.5" />
          <button
            type="button"
            onClick={() => crossTrapManager.togglePause(entity.id)}
            className="p-1.5 rounded-md text-amber-400 bg-amber-950/40 hover:bg-amber-900/60 hover:text-amber-300 transition-colors"
            title={entity.effect?.crossPaused ? 'Reanudar rotación' : 'Pausar rotación'}
          >
            {entity.effect?.crossPaused ? (
              <Play className="w-4 h-4 fill-current" />
            ) : (
              <Pause className="w-4 h-4 fill-current" />
            )}
          </button>
        </>
      )}

      {/* Botón Estados, Atacar y Matar (Solo tokens) */}
      {isToken && (
        <>
          <div className="w-[1px] h-4 bg-slate-700/80 mx-0.5" />
          {/* Botón Atacar (abre selección de objetivo -> Pop-up de ataque guiado) */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              startDtpAttackTargeting(entity.id);
              addToast(`Ataque de ${entity.name}: haz clic en el objetivo (Esc para cancelar)`, 'info', 3000);
            }}
            className="p-1.5 rounded-md text-emerald-300 hover:text-white hover:bg-emerald-700/70 transition-colors"
            title="Atacar con este token (clic en el objetivo)"
          >
            <Swords className="w-4 h-4" />
          </button>

          {/* Botón Habilidades / Acciones de bestiario (solo tokens con acciones DTP) */}
          {hasTokenBestiaryActions(entity) && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openDtpTokenActionsModal(entity.id);
              }}
              className="p-1.5 rounded-md text-amber-300 hover:text-white hover:bg-amber-700/70 transition-colors"
              title="Ver habilidades y acciones de bestiario"
              aria-label="Ver habilidades y acciones"
            >
              <Info className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={handleOpenStatuses}
            className={`p-1.5 rounded-md flex items-center gap-1 transition-colors ${
              statusCount > 0
                ? 'text-amber-300 bg-amber-950/60 hover:bg-amber-900/70 border border-amber-600/40'
                : 'text-slate-300 hover:text-amber-300 hover:bg-slate-800'
            }`}
            title={`Estados y condiciones (${statusCount} activos)`}
          >
            <Sparkles className="w-4 h-4 text-amber-400" />
            {statusCount > 0 && (
              <span className="text-[11px] font-bold font-mono px-1 rounded bg-amber-500 text-slate-950 leading-tight">
                {statusCount}
              </span>
            )}
          </button>

          {/* Botón Matar (Cinemática de muerte a elegir) */}
          <div className="relative">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowDeathMenu((prev) => !prev);
              }}
              className={`p-1.5 rounded-md transition-colors ${
                showDeathMenu
                  ? 'text-rose-200 bg-rose-700/80 border border-rose-400/60'
                  : 'text-rose-300 hover:text-rose-200 hover:bg-rose-950/60'
              }`}
              title="Matar token con cinemática (sangre, huesos, polvo, fuego, espectral)"
            >
              <Skull className="w-4 h-4" />
            </button>
            {showDeathMenu && (
              <DeathCinematicPopover
                entityId={entity.id}
                entityName={entity.name}
                radius={Math.max(28, (Math.max(width * Math.abs(sx), height * Math.abs(sy)) || 70) * 0.55)}
                onClose={() => setShowDeathMenu(false)}
                placement={topClamped > canvasHeight * 0.55 ? 'above' : 'below'}
              />
            )}
          </div>

          {/* Control rápido de movimiento del token: SOLO si tiene controlledBy */}
          {Boolean(entity.controlledBy && entity.controlledBy.trim()) && (
            <>
              <div className="w-[1px] h-4 bg-slate-700/80 mx-0.5" />
              <div className="flex items-center gap-0.5 px-0.5">
                {(() => {
                  const budget = typeof entity.movementBudget === 'number' ? entity.movementBudget : 7;
                  const remaining = typeof entity.movementState?.remaining === 'number'
                    ? entity.movementState.remaining
                    : budget;
                  const isZero = remaining === 0;

                  return (
                    <>
                      <span
                        className={`text-[10px] font-bold font-mono px-1.5 py-0.5 rounded border transition-colors ${
                          isZero
                            ? 'bg-rose-950/70 border-rose-600/60 text-rose-300'
                            : 'bg-emerald-950/70 border-emerald-600/60 text-emerald-300'
                        }`}
                        title={`Casillas restantes en este turno: ${remaining} de ${budget}`}
                      >
                        {remaining}/{budget}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          adjustTokenMovement(entity.id, -1);
                        }}
                        className="px-1.5 py-0.5 text-[11px] font-bold rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
                        title="Restar 1 casilla de movimiento"
                      >
                        -1
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          adjustTokenMovement(entity.id, 1);
                        }}
                        className="px-1.5 py-0.5 text-[11px] font-bold rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
                        title="Sumar 1 casilla de movimiento"
                      >
                        +1
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          resetTokenMovement(entity.id);
                          addToast('Movimiento del turno reiniciado', 'info', 2000);
                        }}
                        className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                        title="Reiniciar casillas de este turno y borrar camino"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    </>
                  );
                })()}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};
