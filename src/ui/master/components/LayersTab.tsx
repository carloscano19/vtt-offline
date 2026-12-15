import React, { useEffect, useMemo, useState } from 'react';
import { useGameStore } from '../../../stores/useGameStore';
import { useUIStore } from '../../../stores/useUIStore';
import { Lock, Unlock, Eye, EyeOff, Map as MapIcon, User, Box, ArrowUp, ArrowDown, Trash2, BrickWall, Sparkles, DoorClosed, Flame, Search } from 'lucide-react';
import {
  loadMasterSectionExpanded,
  resolveSpoilerListVisibility,
  saveMasterSectionExpanded
} from '../../../modules/settings/masterSpoilerGuard';
import { useShallow } from 'zustand/react/shallow';
import { getAllAssets } from '../../../db/dexie';
import { isVideoOrAnimatedAsset, type AssetMediaInfo } from '../../../modules/media/videoManager';
import { resolveTokenDisplayName } from '../../../utils/tokenName';
import type { Entity } from '../../../types/entity';

function getEntityFallbackName(type: Entity['type']): string {
  switch (type) {
    case 'map':
      return 'Mapa sin nombre';
    case 'object':
      return 'Objeto sin nombre';
    case 'effect':
      return 'Efecto sin nombre';
    case 'door':
      return 'Puerta sin nombre';
    case 'light':
      return 'Luz sin nombre';
    case 'wall':
      return 'Pared sin nombre';
    default:
      return 'Token sin nombre';
  }
}

export interface LayersTabProps {
  /** Opcional (útil para tests SSR): forzar estado inicial desplegado/plegado. */
  initialExpanded?: boolean;
}

export const LayersTab: React.FC<LayersTabProps> = ({ initialExpanded }) => {
  const entities = useGameStore(
    useShallow((s) => s.game.entities)
  );
  const toggleEntityLock = useGameStore((s) => s.toggleEntityLock);
  const toggleEntityVisibility = useGameStore((s) => s.toggleEntityVisibility);
  const reorderEntity = useGameStore((s) => s.reorderEntity);
  const removeEntities = useGameStore((s) => s.removeEntities);

  const selectedEntityIds = useUIStore((s) => s.selectedEntityIds);
  const selectEntity = useUIStore((s) => s.selectEntity);
  const clearSelection = useUIStore((s) => s.clearSelection);

  const [assetsById, setAssetsById] = useState<Record<string, AssetMediaInfo>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [isListExpanded, setIsListExpanded] = useState<boolean>(() =>
    typeof initialExpanded === 'boolean' ? initialExpanded : loadMasterSectionExpanded('layers')
  );
  const toggleListExpanded = (next: boolean) => {
    setIsListExpanded(saveMasterSectionExpanded('layers', next));
  };

  const assetIdsKey = useMemo(
    () =>
      Array.from(new Set(entities.map((e) => e.assetId).filter(Boolean)))
        .sort()
        .join('|'),
    [entities]
  );

  useEffect(() => {
    let cancelled = false;
    getAllAssets()
      .then((assets) => {
        if (cancelled) return;
        const map: Record<string, AssetMediaInfo> = {};
        for (const a of assets) {
          map[a.id] = { name: a.name, type: a.type, mimeType: a.mimeType };
        }
        setAssetsById(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [assetIdsKey]);

  // Mostrar entidades en orden inverso (mayor zIndex arriba)
  const reversedEntities = [...entities].reverse();

  if (entities.length === 0) {
    return (
      <div className="p-6 text-center text-slate-400 text-sm">
        <p className="font-medium text-slate-300">Tablero vacío</p>
        <p className="text-xs mt-1 text-slate-500">
          Importa mapas o arrastra tokens desde la biblioteca para comenzar.
        </p>
      </div>
    );
  }

  const getEntityIcon = (type: string) => {
    switch (type) {
      case 'map':
        return <MapIcon className="w-3.5 h-3.5 text-amber-400" />;
      case 'token':
        return <User className="w-3.5 h-3.5 text-sky-400" />;
      case 'effect':
        return <Sparkles className="w-3.5 h-3.5 text-amber-400" />;
      case 'door':
        return <DoorClosed className="w-3.5 h-3.5 text-amber-500" />;
      case 'light':
        return <Flame className="w-3.5 h-3.5 text-orange-400" />;
      case 'wall':
        return <BrickWall className="w-3.5 h-3.5 text-red-400" />;
      default:
        return <Box className="w-3.5 h-3.5 text-purple-400" />;
    }
  };

  return (
    <div className="p-3 text-xs text-slate-200 overflow-y-auto max-h-full space-y-1.5">
      <div className="flex items-center justify-between pb-1 mb-1 border-b border-slate-700/80 text-slate-400 font-semibold text-[11px]">
        <span>Entidades ({entities.length})</span>
        <div className="flex items-center gap-2">
          {isListExpanded && (
            <button
              type="button"
              onClick={() => toggleListExpanded(false)}
              className="text-slate-300 hover:text-white text-[10px] flex items-center gap-1 cursor-pointer"
              title="Ocultar lista de entidades y tokens (anti-spoiler)"
            >
              <EyeOff className="w-3 h-3" />
              <span>Ocultar</span>
            </button>
          )}
          <button
            onClick={clearSelection}
            className="text-slate-500 hover:text-slate-300 text-[10px] cursor-pointer"
          >
            Deseleccionar
          </button>
        </div>
      </div>

      {/* Buscador anti-spoiler */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 absolute left-2 top-2 text-slate-500 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Buscar token o entidad..."
          className="w-full bg-slate-800 border border-slate-700 rounded pl-7 pr-2 py-1 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
        />
      </div>

      {(() => {
        const { showItems, isSearchOnlyPreview } = resolveSpoilerListVisibility(
          isListExpanded,
          searchQuery
        );
        if (!showItems) {
          return (
            <div className="p-3 rounded-lg bg-slate-800/60 border border-slate-700/80 text-center space-y-2 mt-1">
              <p className="text-[10px] text-slate-400">
                Lista de tokens y entidades oculta para evitar spoilers. Escribe para buscar o pulsa Mostrar todo.
              </p>
              <button
                type="button"
                onClick={() => toggleListExpanded(true)}
                className="w-full py-1.5 px-2.5 rounded bg-sky-700 hover:bg-sky-600 text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 border border-sky-500/60 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Mostrar todo ({entities.length})</span>
              </button>
            </div>
          );
        }

        const q = searchQuery.trim().toLowerCase();
        const visibleEntities = q
          ? reversedEntities.filter((entity) => {
              const assetInfo = entity.assetId ? assetsById[entity.assetId] : undefined;
              const displayName = resolveTokenDisplayName(
                entity.name,
                assetInfo?.name,
                getEntityFallbackName(entity.type)
              );
              return displayName.toLowerCase().includes(q);
            })
          : reversedEntities;

        if (visibleEntities.length === 0) {
          return (
            <div className="p-3 text-center text-[11px] text-slate-500">
              Sin coincidencias para «{searchQuery.trim()}».
            </div>
          );
        }

        return (
          <div className="space-y-1">
            {isSearchOnlyPreview && (
              <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-slate-800/80 border border-slate-700/80 text-[10px] text-slate-300">
                <span>Solo coincidencias ({visibleEntities.length})</span>
                <button
                  type="button"
                  onClick={() => toggleListExpanded(true)}
                  className="text-sky-300 hover:text-sky-200 font-semibold cursor-pointer"
                >
                  Mostrar todo
                </button>
              </div>
            )}
            {visibleEntities.map((entity) => {
              const isSelected = selectedEntityIds.includes(entity.id);
              const originalIndex = entities.findIndex((e) => e.id === entity.id);
          const assetInfo = entity.assetId ? assetsById[entity.assetId] : undefined;
          const isVideo = isVideoOrAnimatedAsset(assetInfo);
          const displayName = resolveTokenDisplayName(
            entity.name,
            assetInfo?.name,
            getEntityFallbackName(entity.type)
          );

          return (
            <div
              key={entity.id}
              onClick={() => selectEntity(entity.id)}
              className={`p-2 rounded border flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-sky-950/70 border-sky-500 text-white shadow-sm'
                  : 'bg-slate-800/80 border-slate-700 hover:bg-slate-750 text-slate-300'
              }`}
            >
              {/* Icono y Nombre */}
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                {getEntityIcon(entity.type)}
                {isVideo && (
                  <span
                    className="shrink-0 text-[12px] leading-none"
                    title="Asset de vídeo o GIF animado (WebM / MP4 / GIF)"
                    aria-label="Vídeo"
                  >
                    🎞
                  </span>
                )}
                <span className="truncate font-medium text-xs" title={displayName}>
                  {displayName}
                </span>
              </div>

              {/* Acciones: Ojo, Candado, Reordenar, Borrar */}
              <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                {/* Reordenar capa */}
                <button
                  onClick={() => reorderEntity(entity.id, Math.min(originalIndex + 1, entities.length - 1))}
                  disabled={originalIndex === entities.length - 1}
                  className="p-1 text-slate-400 hover:text-white disabled:opacity-20"
                  title="Subir nivel de capa"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  onClick={() => reorderEntity(entity.id, Math.max(originalIndex - 1, 0))}
                  disabled={originalIndex === 0}
                  className="p-1 text-slate-400 hover:text-white disabled:opacity-20"
                  title="Bajar nivel de capa"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>

                {/* Candado */}
                <button
                  onClick={() => toggleEntityLock(entity.id)}
                  className={`p-1 rounded transition-colors ${
                    entity.locked ? 'text-red-400 hover:text-red-300' : 'text-slate-400 hover:text-white'
                  }`}
                  title={entity.locked ? 'Bloqueado' : 'Desbloqueado'}
                >
                  {entity.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                </button>

                {/* Ojo */}
                <button
                  onClick={() => toggleEntityVisibility(entity.id)}
                  className={`p-1 rounded transition-colors ${
                    entity.visibleToPlayers ? 'text-sky-400 hover:text-sky-300' : 'text-slate-500 hover:text-slate-300'
                  }`}
                  title={entity.visibleToPlayers ? 'Visible para jugadores' : 'Oculto para jugadores'}
                >
                  {entity.visibleToPlayers ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                </button>

                {/* Borrar */}
                <button
                  onClick={() => {
                    removeEntities([entity.id]);
                    if (isSelected) clearSelection();
                  }}
                  className="p-1 text-slate-500 hover:text-red-400"
                  title="Eliminar"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
        );
      })()}
    </div>
  );
};
