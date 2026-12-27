import { create } from 'zustand';
import { syncLinkedEffectAndZones } from '../modules/effects/effectZones';
import { partitionAutoRemoveEffects } from '../modules/effects/customEffectImpact';
import {
  GameState,
  GridConfig,
  CameraState,
  CombatState,
  MusicState,
  MusicTrack,
  FogConfig,
  PlayerViewport,
  PlayerFrameSize,
  ExploredMultiPolygon,
  AmbientConfig,
  WeatherConfig,
  TokenNameVisibility,
  TokenStatusPosition,
  StatusAnimationIntensity,
  DeathCinematicType,
  DeathAnimationEvent,
  PlayerRoofsMode
} from '../types/game';
import {
  Entity,
  recalculateDoorEndpoints,
  TokenStatus,
  TokenDtpStats,
  type RoofPlayerVisibilityMode
} from '../types/entity';
import { INITIAL_BESTIARY, type DtpMonster } from '../modules/dtp/dtpTables';
import { getCachedBestiary } from '../modules/dtp/bestiaryService';
import {
  createDefaultTokenDtp,
  createTokenDtpFromMonster,
  getManualStatOverridesForMonster,
  hasTokenDtpChanged,
  normalizeTokenDtp,
  recalculateTokenDtpForMonsterLevel
} from '../modules/dtp/tokenDtpHelpers';
import { normalizeStatusModifiers } from '../modules/dtp/statusModifiers';
import {
  DEATH_CINEMATIC_MAP,
  DeathRemainsMode,
  GraveVariantPreference,
  createDeathDecalEntity,
  createDeathGraveEntity,
  loadDeathPreferences,
  resolveDeathRemainsForEntity,
  resolveGraveVariantForEntity,
  scheduleMasterDeathFinalizer,
  cancelAllPendingDeathFinalizers,
  playDeathCinematicSound
} from '../modules/combat/deathCinematics';
import { revealRect, hideRect } from '../modules/vision/fogMemory';
import { normalizeEntity, normalizeGameState } from '../modules/persistence/normalizer';
import { fitMapInViewport } from '../modules/camera/cameraUtils';
import { syncChannel } from '../modules/sync/syncChannel';
import {
  DEFAULT_WEATHER_CONFIG,
  normalizeWeatherConfig
} from '../modules/weather/weatherConfig';
import {
  clampSpotlightPan,
  clampSpotlightZoom,
  normalizeRelativeSpotlightRotation,
  SPOTLIGHT_ZOOM_MIN,
  SpotlightRotation
} from '../modules/settings/spotlightOrientation';
import { useUIStore } from './useUIStore';

/**
 * Reescala proporcionalmente las entidades existentes cuando cambia el tamaño de la cuadrícula.
 */
export function rescaleEntitiesForGridChange(entities: Entity[], oldSize: number, newSize: number): Entity[] {
  if (oldSize <= 0 || newSize <= 0 || oldSize === newSize) return entities;
  const gridRatio = newSize / oldSize;
  return entities.map((entity) => {
    if (entity.type === 'map' && entity.mapData && entity.mapData.pixelsPerGrid > 0) {
      const newScale = newSize / entity.mapData.pixelsPerGrid;
      return {
        ...entity,
        scaleX: newScale,
        scaleY: newScale
      };
    } else if (entity.type === 'token' || entity.type === 'object' || entity.type === 'effect') {
      return {
        ...entity,
        scaleX: entity.scaleX * gridRatio,
        scaleY: entity.scaleY * gridRatio
      };
    } else if (entity.type === 'door' && entity.door && !entity.mapId) {
      const newLength = (entity.door.length ?? oldSize) * gridRatio;
      const { p1, p2 } = recalculateDoorEndpoints(
        entity.x,
        entity.y,
        entity.rotation,
        newLength,
        entity.door.isHingeInverted
      );
      return {
        ...entity,
        door: {
          ...entity.door,
          length: newLength,
          p1,
          p2
        }
      };
    } else if (entity.type === 'wall' && entity.points && !entity.mapId) {
      return {
        ...entity,
        points: entity.points.map((p) => ({ x: p.x * gridRatio, y: p.y * gridRatio }))
      };
    }
    return entity;
  });
}

function createDefaultGame(): GameState {
  const now = Date.now();
  return {
    id: `game_${now}_${Math.random().toString(36).substring(2, 7)}`,
    name: 'Nueva Partida',
    turnCounter: 1,
    grid: {
      size: 70,
      color: '#ffffff',
      opacity: 0.25,
      visible: true,
      snapToGrid: true,
      wallsBlockMovement: false
    },
    entities: [],
    masterCamera: { x: 0, y: 0, zoom: 1 },
    playerCamera: { x: 0, y: 0, zoom: 1 },
    followMasterCamera: false,
    fog: {
      enabled: true,
      rememberExplored: false,
      showFarLightsInLoS: false,
      explored: [],
      revealed: []
    },
    playerViewport: { width: 1920, height: 1080 },
    ambient: {
      preset: 'dusk',
      color: '#c84224',
      intensity: 60
    },
    weather: { ...DEFAULT_WEATHER_CONFIG },
    combat: {
      active: false,
      order: [],
      currentTurnIndex: 0,
      round: 1
    },
    music: {
      playlist: [],
      currentTrackId: null,
      isPlaying: false,
      volume: 0.8,
      loopTrack: false
    },
    createdAt: now,
    updatedAt: now,
    tokenNameVisibility: 'master_only',
    tokenStatusPosition: 'center',
    showPartyStatusToPlayers: true,
    playerRoofsMode: 'auto',
    statusAnimationsEnabled: true,
    statusAnimationsIntensity: 'medium',
    attackAnimationsEnabled: true,
    statusUsageCounts: {},
    cloudSavedId: null,
    cloudSavedName: null,
    cloudSavedOwner: null,
    remotePlayersFrozen: false,
    onlineRoomOpen: false,
    spotlight: null,
    deathAnimations: []
  };
}

export interface RevealAllMapSnapshot {
  fog: FogConfig;
  playerRoofsMode: PlayerRoofsMode;
  roofStates: Array<{
    mapId: string;
    roofId: string;
    playerVisibility?: RoofPlayerVisibilityMode;
    manualHidden?: boolean;
  }>;
}

export interface HistorySnapshot {
  entities: Entity[];
  fog: FogConfig;
}

function createHistorySnapshot(game: GameState): HistorySnapshot {
  return {
    entities: game.entities,
    fog: { ...game.fog }
  };
}

function restoreHistorySnapshot(snap: any): { entities: Entity[]; fog?: FogConfig } {
  if (Array.isArray(snap)) {
    return { entities: snap };
  }
  return {
    entities: snap.entities,
    fog: snap.fog
  };
}

interface GameStoreState {
  game: GameState;
  past: HistorySnapshot[];
  future: HistorySnapshot[];

  // Acciones
  setGame: (game: GameState) => void;
  resetGame: () => void;

  // Cuadrícula y mapas
  setGridConfig: (partial: Partial<GridConfig>) => void;
  setTokenNameVisibility: (visibility: TokenNameVisibility) => void;
  setTokenStatusPosition: (position: TokenStatusPosition) => void;
  setShowPartyStatusToPlayers: (show: boolean) => void;
  setStatusAnimationsEnabled: (enabled: boolean) => void;
  setStatusAnimationsIntensity: (intensity: StatusAnimationIntensity) => void;
  setAttackAnimationsEnabled: (enabled: boolean) => void;

  // Entidades
  addEntity: (entity: Entity) => void;
  updateEntity: (id: string, partial: Partial<Entity>, recordHistory?: boolean) => void;
  updateEntitiesBatch: (
    updates: Array<{ id: string; partial: Partial<Entity> }>,
    recordHistory?: boolean,
    historyEntitiesOverride?: Entity[]
  ) => void;
  removeEntities: (ids: string[]) => void;
  /** Elimina efectos con `effect.autoRemoveAt <= now` sin ensuciar el historial (solo máster). */
  removeExpiredAutoEffects: (now?: number) => string[];
  toggleEntityLock: (id: string) => void;
  toggleEntityVisibility: (id: string) => void;
  reorderEntity: (id: string, toIndex: number) => void;
  bringEntityToFront: (id: string) => void;
  sendEntityToBack: (id: string) => void;
  flipEntitiesHorizontal: (ids: string[]) => void;
  flipEntitiesVertical: (ids: string[]) => void;

  // Cámaras
  setMasterCamera: (camera: Partial<CameraState>) => void;
  setPlayerCamera: (camera: Partial<CameraState>) => void;
  sendMasterCameraToPlayers: () => void;
  setFollowMasterCamera: (follow: boolean) => void;

  // Combate y Estados
  setCombatState: (partial: Partial<CombatState>) => void;
  setTurnCounter: (turn: number) => void;
  nextTurn: () => string[];
  addTokenStatus: (tokenId: string, status: Omit<TokenStatus, 'id'> | TokenStatus) => void;
  removeTokenStatus: (tokenId: string, statusId: string) => void;
  updateTokenStatus: (tokenId: string, statusId: string, updates: Partial<TokenStatus>) => void;
  duplicateEntity: (id: string) => string | undefined;

  // Ficha DTP en tokens (solo máster; filtrada en TV y jugadores remotos)
  setTokenDtp: (entityId: string, dtp: TokenDtpStats | undefined) => void;
  patchTokenDtp: (
    entityId: string,
    partial: Partial<TokenDtpStats>,
    entityOptions?: { updateMovementBudget?: boolean; movementBudget?: number }
  ) => void;
  adjustTokenPv: (entityId: string, delta: number) => void;
  adjustTokensPvBatch: (
    entityIds: readonly string[],
    delta: number
  ) => { changedCount: number; reachedZeroIds: string[] };
  adjustTokenPp: (entityId: string, delta: number) => void;
  linkTokenToBestiaryMonster: (
    entityId: string,
    monster: DtpMonster,
    levelRatio?: number,
    options?: { syncMovementBudget?: boolean; makeEnemy?: boolean }
  ) => void;
  setTokenBestiaryLevel: (
    entityId: string,
    monster: DtpMonster,
    levelRatio: number,
    options?: { syncMovementBudget?: boolean }
  ) => void;
  setTokensBestiaryLevelBatch: (
    entityIds: readonly string[],
    levelRatio: number,
    monsters?: readonly DtpMonster[],
    options?: { syncMovementBudget?: boolean }
  ) => {
    updatedIds: string[];
    skippedManual: Array<{ id: string; name: string; modifiedStats: string[] }>;
  };
  syncLinkedTokensWithBestiary: (monsters: readonly DtpMonster[]) => {
    updatedIds: string[];
    skippedManual: Array<{ id: string; name: string; modifiedStats: string[] }>;
  };

  // Jugadores remotos y movimiento limitado
  setRemotePlayersFrozen: (frozen: boolean) => void;
  setOnlineRoomOpen: (open: boolean) => void;
  resetTokenMovement: (tokenId: string) => void;
  adjustTokenMovement: (tokenId: string, delta: number) => void;

  // Ambiente y Clima
  setAmbientConfig: (partial: Partial<AmbientConfig>) => void;
  setWeatherConfig: (partial: Partial<WeatherConfig>) => void;

  // Música
  setMusicState: (partial: Partial<MusicState>) => void;
  addMusicTrack: (track: MusicTrack) => void;
  removeMusicTrack: (trackId: string) => void;
  updateMusicTrack: (trackId: string, partial: Partial<MusicTrack>) => void;

  // Niebla y Marco
  setFogConfig: (partial: Partial<FogConfig>) => void;
  resetFogExploration: () => void;
  setFogExplored: (explored: ExploredMultiPolygon) => void;
  revealFogRect: (rect: { x: number; y: number; width: number; height: number }) => void;
  hideFogRect: (rect: { x: number; y: number; width: number; height: number }) => void;
  setPlayerViewport: (viewport: PlayerViewport) => void;
  setPlayerFrame: (frame: PlayerFrameSize | null, cameraOverride?: Partial<CameraState>) => void;
  resetPlayerFrame: () => void;

  // Control de tejados para jugadores y Revelar todo el mapa
  revealAllMapSnapshot: RevealAllMapSnapshot | null;
  setPlayerRoofsMode: (mode: PlayerRoofsMode) => void;
  setRoofPlayerVisibility: (mapId: string, roofId: string, mode: RoofPlayerVisibilityMode) => void;
  revealAllMap: () => void;
  undoRevealAllMap: () => void;
  setPlayersScreenBlackout: (hidden: boolean) => void;

  // Puertas
  toggleDoor: (doorEntityId: string) => void;
  setDoorLocked: (doorEntityId: string, locked: boolean) => void;

  // Vista ampliada temporal (Spotlight)
  openTokenSpotlight: (entityId: string) => void;
  setSpotlightShowOnPlayers: (
    show: boolean,
    transform?: { zoom?: number; panX?: number; panY?: number; relativeRotation?: SpotlightRotation }
  ) => void;
  setSpotlightTransform: (partial: {
    zoom?: number;
    panX?: number;
    panY?: number;
    relativeRotation?: SpotlightRotation;
  }) => void;
  closeSpotlight: () => void;

  // Cinemáticas de muerte (efímeras; solo el máster finaliza/borra el token)
  triggerDeathAnimation: (
    entityId: string,
    type: DeathCinematicType,
    options?: { radius?: number; durationMs?: number; cameraShake?: boolean; leaveDecal?: boolean }
  ) => DeathAnimationEvent | null;
  finalizeTokenDeath: (
    eventId: string,
    entityId: string,
    options: {
      type: DeathCinematicType;
      removeToken: boolean;
      leaveDecal: boolean;
      remainsMode?: DeathRemainsMode;
      radius?: number;
    }
  ) => void;
  killTokenWithCinematic: (
    entityId: string,
    type: DeathCinematicType,
    options?: {
      removeToken?: boolean;
      leaveDecal?: boolean;
      remainsMode?: DeathRemainsMode;
      radius?: number;
      soundEnabled?: boolean;
      cameraShake?: boolean;
    }
  ) => DeathAnimationEvent | null;
  pruneExpiredDeathAnimations: (now?: number) => void;

  // Historial (Deshacer/Rehacer)
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
}

export const useGameStore = create<GameStoreState>((set, get) => ({
  game: createDefaultGame(),
  past: [],
  future: [],

  setGame: (game) => {
    const prevId = get().game.id;
    const normalized = normalizeGameState(game);
    if (normalized.id !== prevId) {
      cancelAllPendingDeathFinalizers();
    }
    set({
      game: normalized,
      past: [],
      future: []
    });
  },

  resetGame: () => {
    cancelAllPendingDeathFinalizers();
    set({
      game: createDefaultGame(),
      past: [],
      future: []
    });
  },

  setGridConfig: (partial) => {
    set((state) => {
      const oldGrid = state.game.grid;
      const newGrid = { ...oldGrid, ...partial };

      let updatedEntities = state.game.entities;
      let masterCamera = state.game.masterCamera;
      let playerCamera = state.game.playerCamera;

      // Si cambia el tamaño de la cuadrícula, reescalar proporcionalmente entidades existentes
      // y reescalar el zoom de masterCamera y playerCamera en la proporción inversa para mantener el encuadre visible
      if (partial.size && partial.size !== oldGrid.size && oldGrid.size > 0) {
        updatedEntities = rescaleEntitiesForGridChange(state.game.entities, oldGrid.size, partial.size);
        const invRatio = oldGrid.size / partial.size;
        masterCamera = {
          ...masterCamera,
          zoom: Math.max(0.05, Math.min(8.0, (masterCamera.zoom || 1) * invRatio))
        };
        playerCamera = {
          ...playerCamera,
          zoom: Math.max(0.05, Math.min(8.0, (playerCamera.zoom || 1) * invRatio))
        };
        syncChannel.sendCamera(playerCamera);
      }

      return {
        game: {
          ...state.game,
          grid: newGrid,
          masterCamera,
          playerCamera,
          entities: updatedEntities,
          updatedAt: Date.now()
        }
      };
    });
  },

  setTokenNameVisibility: (visibility) => {
    set((state) => ({
      game: {
        ...state.game,
        tokenNameVisibility: visibility,
        updatedAt: Date.now()
      }
    }));
  },

  setTokenStatusPosition: (position) => {
    set((state) => ({
      game: {
        ...state.game,
        tokenStatusPosition: position,
        updatedAt: Date.now()
      }
    }));
  },

  setShowPartyStatusToPlayers: (show) => {
    set((state) => ({
      game: {
        ...state.game,
        showPartyStatusToPlayers: show,
        updatedAt: Date.now()
      }
    }));
  },

  setStatusAnimationsEnabled: (enabled) => {
    set((state) => ({
      game: {
        ...state.game,
        statusAnimationsEnabled: enabled,
        updatedAt: Date.now()
      }
    }));
  },

  setStatusAnimationsIntensity: (intensity) => {
    set((state) => ({
      game: {
        ...state.game,
        statusAnimationsIntensity: intensity,
        updatedAt: Date.now()
      }
    }));
  },

  setAttackAnimationsEnabled: (enabled) => {
    set((state) => ({
      game: {
        ...state.game,
        attackAnimationsEnabled: enabled,
        updatedAt: Date.now()
      }
    }));
  },

  addEntity: (entity) => {
    const normalizedEntity = normalizeEntity(entity);
    set((state) => {
      const past = [...state.past, createHistorySnapshot(state.game)];
      let grid = state.game.grid;
      let existingEntities = state.game.entities;
      let finalEntity = normalizedEntity;
      let masterCamera = state.game.masterCamera;
      let playerCamera = state.game.playerCamera;

      // Si es el primer mapa y el tablero no tenía mapas, ajustar grid.size al pixelsPerGrid del mapa
      if (finalEntity.type === 'map' && state.game.entities.filter((e) => e.type === 'map').length === 0) {
        if (finalEntity.mapData?.pixelsPerGrid) {
          const newSize = finalEntity.mapData.pixelsPerGrid;
          const oldGridSize = state.game.grid.size || 70;
          grid = {
            ...grid,
            size: newSize
          };
          // La escala del primer mapa queda exactamente en 1 (grid.size / pixelsPerGrid = 1)
          finalEntity = {
            ...finalEntity,
            scaleX: 1,
            scaleY: 1
          };
          // Reescalar en proporción el resto de entidades existentes y masterCamera en la proporción inversa
          if (oldGridSize > 0 && oldGridSize !== newSize) {
            existingEntities = rescaleEntitiesForGridChange(existingEntities, oldGridSize, newSize);
            const invRatio = oldGridSize / newSize;
            masterCamera = {
              ...masterCamera,
              zoom: Math.max(0.05, Math.min(8.0, (masterCamera.zoom || 1) * invRatio))
            };
          }

          // Ajustar la cámara de jugadores para mostrar el mapa entero en la tele
          const fittedCam = fitMapInViewport([finalEntity], state.game.playerViewport);
          if (fittedCam) {
            playerCamera = fittedCam;
            syncChannel.sendCamera(fittedCam);
          }
        }
      }

      const entities = [...existingEntities, finalEntity];

      return {
        game: {
          ...state.game,
          grid,
          masterCamera,
          playerCamera,
          entities,
          updatedAt: Date.now()
        },
        past,
        future: []
      };
    });
  },

  updateEntity: (id, partial, recordHistory = true) => {
    set((state) => {
      const past = recordHistory ? [...state.past, createHistorySnapshot(state.game)] : state.past;
      const mappedEntities = state.game.entities.map((ent) => {
        if (ent.id !== id) return ent;
        const updated = { ...ent, ...partial };
        if (updated.type === 'token') {
          if (partial.side !== undefined) {
            // Al cambiar el bando de un token, se aplica el valor por defecto del nuevo bando
            // (activado para Jugador y Enemigo, desactivado para Neutral), salvo que el usuario lo haya cambiado a mano en ese token.
            if (!ent.showRingCustom && partial.showRing === undefined) {
              updated.showRing = partial.side === 'jugador' || partial.side === 'enemigo';
            }

            if (partial.side === 'jugador') {
              updated.vision = {
                active: true,
                brightRangeInSquares: 6,
                dimRangeInSquares: 2,
                hardness: 0.5,
                shape: updated.vision?.shape ?? 'circle',
                coneAngle: updated.vision?.coneAngle ?? 60,
                directionOffset: updated.vision?.directionOffset ?? 0,
                illuminates: true
              };
            } else if (partial.side === 'enemigo' || partial.side === 'neutral') {
              if (updated.vision) {
                updated.vision = {
                  ...updated.vision,
                  active: false
                };
              }
            }
          } else if (updated.side === 'jugador' && !updated.vision) {
            updated.vision = {
              active: true,
              brightRangeInSquares: 6,
              dimRangeInSquares: 2,
              hardness: 0.5,
              illuminates: true
            };
          }
        }
        return updated;
      });

      const entities = syncLinkedEffectAndZones(
        mappedEntities,
        id,
        partial,
        state.game.grid.size || 70
      );

      return {
        game: {
          ...state.game,
          entities,
          updatedAt: Date.now()
        },
        past,
        future: recordHistory ? [] : state.future
      };
    });
  },

  updateEntitiesBatch: (updates, recordHistory = false, historyEntitiesOverride) => {
    if (!updates || updates.length === 0) return;
    set((state) => {
      const updateMap = new Map<string, Partial<Entity>>();
      for (const u of updates) {
        updateMap.set(u.id, u.partial);
      }

      const past = recordHistory
        ? [
            ...state.past,
            historyEntitiesOverride
              ? { entities: historyEntitiesOverride, fog: { ...state.game.fog } }
              : createHistorySnapshot(state.game)
          ]
        : state.past;

      let changed = false;
      let entities = state.game.entities.map((ent) => {
        const partial = updateMap.get(ent.id);
        if (!partial) return ent;
        changed = true;
        return { ...ent, ...partial };
      });

      if (!changed) return state;

      const gridSize = state.game.grid.size || 70;
      for (const u of updates) {
        entities = syncLinkedEffectAndZones(entities, u.id, u.partial, gridSize);
      }

      return {
        game: {
          ...state.game,
          entities,
          updatedAt: Date.now()
        },
        past,
        future: recordHistory ? [] : state.future
      };
    });
  },

  removeEntities: (ids) => {
    set((state) => {
      if (ids.length === 0) return state;
      const idSet = new Set(ids);
      // Al borrar un efecto, borrar también cualquier zona legacy enganchada a él
      for (const ent of state.game.entities) {
        if (ent.type === 'zone' && ent.zone?.attachedEffectId && idSet.has(ent.zone.attachedEffectId)) {
          idSet.add(ent.id);
        }
      }
      const past = [...state.past, createHistorySnapshot(state.game)];
      const entities = state.game.entities.filter((ent) => !idSet.has(ent.id));

      const updatedGame = {
        ...state.game,
        entities,
        spotlight:
          state.game.spotlight && idSet.has(state.game.spotlight.entityId)
            ? null
            : state.game.spotlight,
        updatedAt: Date.now()
      };

      // Limpiar selección y estado de edición en la UI si corresponde
      try {
        const ui = useUIStore.getState();
        if (ui.selectedEntityIds.some((id) => idSet.has(id))) {
          ui.setSelectedEntityIds(ui.selectedEntityIds.filter((id) => !idSet.has(id)));
        }
        if (ui.editingTokenStatusesId && idSet.has(ui.editingTokenStatusesId)) {
          ui.setEditingTokenStatusesId(null);
        }
      } catch {
        // Ignorar si se ejecuta fuera de entorno React/Zustand
      }

      // Cancelar cualquier arrastre y forzar sincronización inmediata con la tele
      syncChannel.setDraggingActive(false);
      syncChannel.sendState(updatedGame, true);

      return {
        game: updatedGame,
        past,
        future: []
      };
    });
  },

  removeExpiredAutoEffects: (now = Date.now()) => {
    let removedIds: string[] = [];
    set((state) => {
      const { expiredIds } = partitionAutoRemoveEffects(state.game.entities, now);
      if (expiredIds.length === 0) return state;
      removedIds = expiredIds;
      const expiredSet = new Set(expiredIds);
      for (const ent of state.game.entities) {
        if (ent.type === 'zone' && ent.zone?.attachedEffectId && expiredSet.has(ent.zone.attachedEffectId)) {
          expiredSet.add(ent.id);
        }
      }
      const nextEntities = state.game.entities.filter((e) => !expiredSet.has(e.id));
      const updatedGame: GameState = {
        ...state.game,
        entities: nextEntities,
        updatedAt: Date.now()
      };
      try {
        const ui = useUIStore.getState();
        if (ui.selectedEntityIds.some((id) => expiredSet.has(id))) {
          ui.setSelectedEntityIds(ui.selectedEntityIds.filter((id) => !expiredSet.has(id)));
        }
      } catch {
        // ignore
      }
      syncChannel.sendState(updatedGame, true);
      return { game: updatedGame };
    });
    return removedIds;
  },

  toggleEntityLock: (id) => {
    set((state) => {
      const entities = state.game.entities.map((ent) => (ent.id === id ? { ...ent, locked: !ent.locked } : ent));
      return {
        game: { ...state.game, entities, updatedAt: Date.now() }
      };
    });
  },

  toggleEntityVisibility: (id) => {
    set((state) => {
      const entities = state.game.entities.map((ent) =>
        ent.id === id ? { ...ent, visibleToPlayers: !ent.visibleToPlayers } : ent
      );
      return {
        game: { ...state.game, entities, updatedAt: Date.now() }
      };
    });
  },

  reorderEntity: (id, toIndex) => {
    set((state) => {
      const currentIndex = state.game.entities.findIndex((e) => e.id === id);
      if (currentIndex === -1 || toIndex < 0 || toIndex >= state.game.entities.length) {
        return state;
      }
      const newEntities = [...state.game.entities];
      const [item] = newEntities.splice(currentIndex, 1);
      newEntities.splice(toIndex, 0, item);

      // Reasignar zIndex acorde a la posición en la lista
      newEntities.forEach((ent, idx) => {
        ent.zIndex = idx;
      });

      return {
        game: { ...state.game, entities: newEntities, updatedAt: Date.now() },
        past: [...state.past, createHistorySnapshot(state.game)],
        future: []
      };
    });
  },

  bringEntityToFront: (id) => {
    set((state) => {
      const target = state.game.entities.find((e) => e.id === id);
      if (!target || target.type === 'map' || target.type === 'wall') return state;

      const getEffZ = (e: Entity) =>
        typeof e.zIndex === 'number' && Number.isFinite(e.zIndex)
          ? e.zIndex
          : e.type === 'effect'
          ? 25
          : 10;

      const others = state.game.entities.filter(
        (e) => e.id !== id && (e.type === 'token' || e.type === 'object' || e.type === 'effect')
      );
      const maxOtherZ = others.reduce((max, e) => Math.max(max, getEffZ(e)), 0);
      const currentZ = getEffZ(target);
      const nextZ = Math.max(currentZ, maxOtherZ) + 1;

      const entities = state.game.entities.map((e) =>
        e.id === id ? { ...e, zIndex: nextZ } : e
      );
      return {
        game: { ...state.game, entities, updatedAt: Date.now() },
        past: [...state.past, createHistorySnapshot(state.game)],
        future: []
      };
    });
  },

  sendEntityToBack: (id) => {
    set((state) => {
      const target = state.game.entities.find((e) => e.id === id);
      if (!target || target.type === 'map' || target.type === 'wall') return state;

      const getEffZ = (e: Entity) =>
        typeof e.zIndex === 'number' && Number.isFinite(e.zIndex)
          ? e.zIndex
          : e.type === 'effect'
          ? 25
          : 10;

      const others = state.game.entities.filter(
        (e) => e.id !== id && (e.type === 'token' || e.type === 'object' || e.type === 'effect')
      );
      const minOtherZ = others.length > 0 ? others.reduce((min, e) => Math.min(min, getEffZ(e)), Infinity) : 10;

      const needShift = minOtherZ <= 1;
      const entities = state.game.entities.map((e) => {
        if (e.id === id) {
          return { ...e, zIndex: needShift ? 1 : minOtherZ - 1 };
        }
        if (needShift && (e.type === 'token' || e.type === 'object' || e.type === 'effect')) {
          return { ...e, zIndex: getEffZ(e) + 1 };
        }
        return e;
      });

      return {
        game: { ...state.game, entities, updatedAt: Date.now() },
        past: [...state.past, createHistorySnapshot(state.game)],
        future: []
      };
    });
  },

  flipEntitiesHorizontal: (ids) => {
    if (ids.length === 0) return;
    set((state) => {
      const idSet = new Set(ids);
      const past = [...state.past, createHistorySnapshot(state.game)];
      const entities = state.game.entities.map((ent) => {
        if (!idSet.has(ent.id) || ent.type === 'wall') return ent;
        const currentScaleX = ent.scaleX ?? 1;
        return { ...ent, scaleX: -currentScaleX };
      });
      const updatedGame = { ...state.game, entities, updatedAt: Date.now() };
      syncChannel.sendState(updatedGame, true);
      return {
        game: updatedGame,
        past,
        future: []
      };
    });
  },

  flipEntitiesVertical: (ids) => {
    if (ids.length === 0) return;
    set((state) => {
      const idSet = new Set(ids);
      const past = [...state.past, createHistorySnapshot(state.game)];
      const entities = state.game.entities.map((ent) => {
        if (!idSet.has(ent.id) || ent.type === 'wall') return ent;
        const currentScaleY = ent.scaleY ?? 1;
        return { ...ent, scaleY: -currentScaleY };
      });
      const updatedGame = { ...state.game, entities, updatedAt: Date.now() };
      syncChannel.sendState(updatedGame, true);
      return {
        game: updatedGame,
        past,
        future: []
      };
    });
  },

  setMasterCamera: (camera) => {
    set((state) => {
      const newMasterCamera = { ...state.game.masterCamera, ...camera };
      const newPlayerCamera = state.game.followMasterCamera ? { ...newMasterCamera } : state.game.playerCamera;

      return {
        game: {
          ...state.game,
          masterCamera: newMasterCamera,
          playerCamera: newPlayerCamera
        }
      };
    });
  },

  setPlayerCamera: (camera) => {
    set((state) => ({
      game: {
        ...state.game,
        playerCamera: { ...state.game.playerCamera, ...camera }
      }
    }));
  },

  sendMasterCameraToPlayers: () => {
    set((state) => ({
      game: {
        ...state.game,
        playerCamera: { ...state.game.masterCamera }
      }
    }));
  },

  setFollowMasterCamera: (follow) => {
    set((state) => ({
      game: {
        ...state.game,
        followMasterCamera: follow,
        playerCamera: follow ? { ...state.game.masterCamera } : state.game.playerCamera
      }
    }));
  },

  setCombatState: (partial) => {
    set((state) => ({
      game: {
        ...state.game,
        combat: { ...state.game.combat, ...partial },
        updatedAt: Date.now()
      }
    }));
  },

  setTurnCounter: (turn) => {
    set((state) => ({
      game: { ...state.game, turnCounter: turn, updatedAt: Date.now() }
    }));
  },

  nextTurn: () => {
    const expiredNotifications: string[] = [];
    set((state) => {
      const past = [...state.past, createHistorySnapshot(state.game)];
      const currentTurn = (state.game.turnCounter || 1) + 1;
      let anyChanged = false;

      const entities = state.game.entities.map((ent) => {
        if (ent.type !== 'token') {
          return ent;
        }

        let updatedEnt = ent;

        // 1. Recargar presupuesto de movimiento y borrar camino verde SOLO si tiene controlledBy
        if (ent.controlledBy && ent.controlledBy.trim()) {
          const budget = typeof ent.movementBudget === 'number' ? ent.movementBudget : 7;
          anyChanged = true;
          updatedEnt = {
            ...updatedEnt,
            movementBudget: budget,
            movementState: {
              remaining: budget,
              path: [],
              turnEnded: false
            }
          };
        } else if (ent.movementState !== undefined) {
          // Limpiar estado de turno en tokens sin controlledBy (conservando movementBudget informativo)
          const clean = { ...updatedEnt };
          delete clean.movementState;
          if (!ent.dtp) {
            delete clean.movementBudget;
          }
          updatedEnt = clean;
          anyChanged = true;
        }

        // 2. Decrementar estados con turnos restantes
        if (Array.isArray(ent.statuses) && ent.statuses.length > 0) {
          const survivingStatuses: TokenStatus[] = [];
          for (const st of ent.statuses) {
            if (st.turnsRemaining === null) {
              // Sin límite: no cambia
              survivingStatuses.push(st);
            } else {
              anyChanged = true;
              const remaining = st.turnsRemaining - 1;
              if (remaining <= 0) {
                expiredNotifications.push(`${st.type} terminó en ${ent.name || 'Token'}`);
              } else {
                survivingStatuses.push({
                  ...st,
                  turnsRemaining: remaining
                });
              }
            }
          }
          updatedEnt = {
            ...updatedEnt,
            statuses: survivingStatuses
          };
        }

        return updatedEnt;
      });

      return {
        game: {
          ...state.game,
          turnCounter: currentTurn,
          entities,
          updatedAt: Date.now()
        },
        past: anyChanged ? past : state.past,
        future: anyChanged ? [] : state.future
      };
    });

    return expiredNotifications;
  },

  setRemotePlayersFrozen: (frozen: boolean) => {
    set((state) => ({
      game: {
        ...state.game,
        remotePlayersFrozen: frozen,
        updatedAt: Date.now()
      }
    }));
  },

  setOnlineRoomOpen: (open: boolean) => {
    set((state) => ({
      game: {
        ...state.game,
        onlineRoomOpen: open,
        updatedAt: Date.now()
      }
    }));
  },

  resetTokenMovement: (tokenId: string) => {
    set((state) => {
      let changed = false;
      const entities = state.game.entities.map((ent) => {
        if (ent.id === tokenId && ent.type === 'token') {
          changed = true;
          const budget = typeof ent.movementBudget === 'number' ? ent.movementBudget : 7;
          return {
            ...ent,
            movementBudget: budget,
            movementState: {
              remaining: budget,
              path: []
            }
          };
        }
        return ent;
      });

      if (!changed) return state;

      return {
        game: {
          ...state.game,
          entities,
          updatedAt: Date.now()
        }
      };
    });
  },

  adjustTokenMovement: (tokenId: string, delta: number) => {
    set((state) => {
      let changed = false;
      const entities = state.game.entities.map((ent) => {
        if (ent.id === tokenId && ent.type === 'token') {
          changed = true;
          const budget = typeof ent.movementBudget === 'number' ? ent.movementBudget : 7;
          const currentRemaining = typeof ent.movementState?.remaining === 'number'
            ? ent.movementState.remaining
            : budget;
          const remaining = Math.max(0, currentRemaining + delta);
          return {
            ...ent,
            movementState: {
              remaining,
              path: ent.movementState?.path || []
            }
          };
        }
        return ent;
      });

      if (!changed) return state;

      return {
        game: {
          ...state.game,
          entities,
          updatedAt: Date.now()
        }
      };
    });
  },

  addTokenStatus: (tokenId, status) => {
    set((state) => {
      const past = [...state.past, createHistorySnapshot(state.game)];
      const cleanType = typeof status.type === 'string' ? status.type.trim() : '';
      const cleanModifiers = normalizeStatusModifiers(status.modifiers);
      const newStatus: TokenStatus = {
        id: 'id' in status && status.id ? status.id : `status_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        type: cleanType || status.type,
        turnsRemaining: status.turnsRemaining !== undefined ? status.turnsRemaining : 1,
        visibleToPlayers: status.visibleToPlayers !== false,
        ...(cleanModifiers ? { modifiers: cleanModifiers } : {})
      };
      const entities = state.game.entities.map((e) => {
        if (e.id !== tokenId || e.type !== 'token') return e;
        const current = Array.isArray(e.statuses) ? e.statuses : [];
        return {
          ...e,
          statuses: [...current, newStatus]
        };
      });
      const prevCounts = state.game.statusUsageCounts ?? {};
      const statusUsageCounts = newStatus.type
        ? { ...prevCounts, [newStatus.type]: (prevCounts[newStatus.type] ?? 0) + 1 }
        : prevCounts;
      return {
        game: { ...state.game, entities, statusUsageCounts, updatedAt: Date.now() },
        past,
        future: []
      };
    });
  },

  removeTokenStatus: (tokenId, statusId) => {
    set((state) => {
      const past = [...state.past, createHistorySnapshot(state.game)];
      const entities = state.game.entities.map((e) => {
        if (e.id !== tokenId || e.type !== 'token') return e;
        const current = Array.isArray(e.statuses) ? e.statuses : [];
        return {
          ...e,
          statuses: current.filter((s) => s.id !== statusId)
        };
      });
      return {
        game: { ...state.game, entities, updatedAt: Date.now() },
        past,
        future: []
      };
    });
  },

  updateTokenStatus: (tokenId, statusId, updates) => {
    set((state) => {
      const past = [...state.past, createHistorySnapshot(state.game)];
      const entities = state.game.entities.map((e) => {
        if (e.id !== tokenId || e.type !== 'token') return e;
        const current = Array.isArray(e.statuses) ? e.statuses : [];
        return {
          ...e,
          statuses: current.map((s) => {
            if (s.id !== statusId) return s;
            const merged = { ...s, ...updates };
            if ('modifiers' in updates) {
              const cleanModifiers = normalizeStatusModifiers(updates.modifiers);
              const { modifiers: _drop, ...withoutMods } = merged;
              return cleanModifiers ? { ...withoutMods, modifiers: cleanModifiers } : withoutMods;
            }
            return merged;
          })
        };
      });
      return {
        game: { ...state.game, entities, updatedAt: Date.now() },
        past,
        future: []
      };
    });
  },

  duplicateEntity: (id) => {
    const state = get();
    const source = state.game.entities.find((e) => e.id === id);
    if (!source) return undefined;

    const gridSize = state.game.grid.size || 70;
    const newId = `${source.type}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const clone: Entity = JSON.parse(JSON.stringify(source));
    clone.id = newId;
    clone.name = `${source.name} (copia)`;
    clone.x += gridSize;
    clone.y += gridSize;

    state.addEntity(clone);
    return newId;
  },

  setAmbientConfig: (partial) => {
    set((state) => {
      const updatedGame: GameState = {
        ...state.game,
        ambient: { ...state.game.ambient, ...partial },
        updatedAt: Date.now()
      };
      syncChannel.sendState(updatedGame, true);
      return { game: updatedGame };
    });
  },

  setWeatherConfig: (partial) => {
    set((state) => {
      const mergedRaw: Partial<WeatherConfig> =
        partial.type === 'none'
          ? {
              ...state.game.weather,
              ...partial,
              rain: { ...state.game.weather.rain, enabled: false },
              snow: { ...state.game.weather.snow, enabled: false },
              wind: { ...state.game.weather.wind, enabled: false }
            }
          : {
              ...state.game.weather,
              ...partial
            };
      const nextWeather = normalizeWeatherConfig(mergedRaw);
      const updatedGame: GameState = {
        ...state.game,
        weather: nextWeather,
        updatedAt: Date.now()
      };
      syncChannel.sendState(updatedGame, true);
      return { game: updatedGame };
    });
  },

  setMusicState: (partial) => {
    set((state) => ({
      game: {
        ...state.game,
        music: { ...state.game.music, ...partial },
        updatedAt: Date.now()
      }
    }));
  },

  addMusicTrack: (track) => {
    set((state) => ({
      game: {
        ...state.game,
        music: {
          ...state.game.music,
          playlist: [...state.game.music.playlist, track]
        },
        updatedAt: Date.now()
      }
    }));
  },

  removeMusicTrack: (trackId) => {
    set((state) => ({
      game: {
        ...state.game,
        music: {
          ...state.game.music,
          playlist: state.game.music.playlist.filter((t) => t.id !== trackId),
          currentTrackId: state.game.music.currentTrackId === trackId ? null : state.game.music.currentTrackId
        },
        updatedAt: Date.now()
      }
    }));
  },

  updateMusicTrack: (trackId, partial) => {
    set((state) => ({
      game: {
        ...state.game,
        music: {
          ...state.game.music,
          playlist: state.game.music.playlist.map((t) => (t.id === trackId ? { ...t, ...partial } : t))
        },
        updatedAt: Date.now()
      }
    }));
  },

  setFogConfig: (partial) => {
    set((state) => ({
      game: {
        ...state.game,
        fog: { ...state.game.fog, ...partial },
        updatedAt: Date.now()
      }
    }));
  },

  resetFogExploration: () => {
    set((state) => {
      const past = [...state.past, createHistorySnapshot(state.game)];
      const updatedGame: GameState = {
        ...state.game,
        fog: {
          ...state.game.fog,
          explored: [],
          revealed: []
        },
        updatedAt: Date.now()
      };
      syncChannel.sendState(updatedGame, true);
      return {
        game: updatedGame,
        past,
        future: []
      };
    });
  },

  setFogExplored: (explored) => {
    set((state) => ({
      game: {
        ...state.game,
        fog: { ...state.game.fog, explored },
        updatedAt: Date.now()
      }
    }));
  },

  revealFogRect: (rect) => {
    set((state) => {
      const past = [...state.past, createHistorySnapshot(state.game)];
      const updatedGame: GameState = {
        ...state.game,
        fog: {
          ...state.game.fog,
          revealed: revealRect(state.game.fog.revealed || [], rect)
        },
        updatedAt: Date.now()
      };
      syncChannel.sendState(updatedGame, true);
      return {
        game: updatedGame,
        past,
        future: []
      };
    });
  },

  hideFogRect: (rect) => {
    set((state) => {
      const past = [...state.past, createHistorySnapshot(state.game)];
      const updatedGame: GameState = {
        ...state.game,
        fog: {
          ...state.game.fog,
          revealed: hideRect(state.game.fog.revealed || [], rect),
          explored: hideRect(state.game.fog.explored || [], rect)
        },
        updatedAt: Date.now()
      };
      syncChannel.sendState(updatedGame, true);
      return {
        game: updatedGame,
        past,
        future: []
      };
    });
  },

  setPlayerViewport: (viewport) => {
    set((state) => ({
      game: {
        ...state.game,
        playerViewport: viewport
      }
    }));
  },

  setPlayerFrame: (frame, cameraOverride) => {
    set((state) => {
      const nextFrame =
        frame && Number.isFinite(frame.w) && Number.isFinite(frame.h) && frame.w >= 10 && frame.h >= 10
          ? { w: frame.w, h: frame.h }
          : undefined;
      const nextCamera = cameraOverride
        ? { ...state.game.playerCamera, ...cameraOverride }
        : state.game.playerCamera;
      const updatedGame: GameState = {
        ...state.game,
        playerFrame: nextFrame,
        playerCamera: nextCamera,
        updatedAt: Date.now()
      };
      syncChannel.sendState(updatedGame, true);
      return { game: updatedGame };
    });
  },

  resetPlayerFrame: () => {
    set((state) => {
      if (!state.game.playerFrame) return state;
      const updatedGame: GameState = {
        ...state.game,
        playerFrame: undefined,
        updatedAt: Date.now()
      };
      syncChannel.sendState(updatedGame, true);
      return { game: updatedGame };
    });
  },

  revealAllMapSnapshot: null,

  setPlayerRoofsMode: (mode) => {
    set((state) => {
      const updatedGame: GameState = {
        ...state.game,
        playerRoofsMode: mode,
        updatedAt: Date.now()
      };
      syncChannel.sendState(updatedGame, true);
      return { game: updatedGame };
    });
  },

  setRoofPlayerVisibility: (mapId, roofId, mode) => {
    set((state) => {
      const entities = state.game.entities.map((ent) => {
        if (ent.id !== mapId || ent.type !== 'map' || !ent.mapData?.roofs) return ent;
        const nextRoofs = ent.mapData.roofs.map((r) => {
          if (r.id !== roofId) return r;
          const normalizedMode: RoofPlayerVisibilityMode =
            mode === 'revealed' ? 'revealed_fog' : mode;
          return {
            ...r,
            playerVisibility: normalizedMode,
            manualHidden: normalizedMode === 'revealed_always' || normalizedMode === 'revealed_fog'
          };
        });
        return {
          ...ent,
          mapData: {
            ...ent.mapData,
            roofs: nextRoofs
          }
        };
      });
      const updatedGame: GameState = {
        ...state.game,
        entities,
        updatedAt: Date.now()
      };
      syncChannel.sendState(updatedGame, true);
      return { game: updatedGame };
    });
  },

  setPlayersScreenBlackout: (hidden: boolean) => {
    set((state) => {
      const nextFlag = Boolean(hidden);
      const updatedGame: GameState = nextFlag
        ? { ...state.game, playersScreenBlackout: true }
        : (() => {
            const { playersScreenBlackout: _removed, ...rest } = state.game;
            return rest as GameState;
          })();
      syncChannel.sendState(updatedGame, true);
      return { game: updatedGame };
    });
  },

  revealAllMap: () => {
    set((state) => {
      const roofStates: RevealAllMapSnapshot['roofStates'] = [];
      const nextEntities = state.game.entities.map((ent) => {
        if (ent.type !== 'map' || !ent.mapData?.roofs || ent.mapData.roofs.length === 0) return ent;
        const nextRoofs = ent.mapData.roofs.map((r) => {
          roofStates.push({
            mapId: ent.id,
            roofId: r.id,
            playerVisibility: r.playerVisibility,
            manualHidden: r.manualHidden
          });
          // Quitar cualquier override 'always_covered' para que todos los tejados queden revelados
          return {
            ...r,
            playerVisibility: 'global' as RoofPlayerVisibilityMode,
            manualHidden: false
          };
        });
        return {
          ...ent,
          mapData: {
            ...ent.mapData,
            roofs: nextRoofs
          }
        };
      });

      const snapshot: RevealAllMapSnapshot = state.revealAllMapSnapshot ?? {
        fog: {
          ...state.game.fog,
          explored: state.game.fog.explored ? [...state.game.fog.explored] : [],
          revealed: state.game.fog.revealed ? [...state.game.fog.revealed] : []
        },
        playerRoofsMode: state.game.playerRoofsMode ?? 'auto',
        roofStates
      };

      const updatedGame: GameState = {
        ...state.game,
        fog: {
          ...state.game.fog,
          enabled: false
        },
        playerRoofsMode: 'hide_all',
        entities: nextEntities,
        updatedAt: Date.now()
      };
      syncChannel.sendState(updatedGame, true);
      return {
        game: updatedGame,
        revealAllMapSnapshot: snapshot
      };
    });
  },

  undoRevealAllMap: () => {
    set((state) => {
      const snap = state.revealAllMapSnapshot;
      if (!snap) return state;

      const roofStateByKey = new Map<
        string,
        { playerVisibility?: RoofPlayerVisibilityMode; manualHidden?: boolean }
      >();
      for (const rs of snap.roofStates) {
        roofStateByKey.set(`${rs.mapId}::${rs.roofId}`, {
          playerVisibility: rs.playerVisibility,
          manualHidden: rs.manualHidden
        });
      }

      const restoredEntities = state.game.entities.map((ent) => {
        if (ent.type !== 'map' || !ent.mapData?.roofs || ent.mapData.roofs.length === 0) return ent;
        const nextRoofs = ent.mapData.roofs.map((r) => {
          const prev = roofStateByKey.get(`${ent.id}::${r.id}`);
          if (!prev) return r;
          const restored = { ...r, manualHidden: prev.manualHidden };
          if (prev.playerVisibility !== undefined) {
            restored.playerVisibility = prev.playerVisibility;
          } else {
            delete restored.playerVisibility;
          }
          return restored;
        });
        return {
          ...ent,
          mapData: {
            ...ent.mapData,
            roofs: nextRoofs
          }
        };
      });

      const updatedGame: GameState = {
        ...state.game,
        fog: {
          ...snap.fog,
          explored: snap.fog.explored ? [...snap.fog.explored] : [],
          revealed: snap.fog.revealed ? [...snap.fog.revealed] : []
        },
        playerRoofsMode: snap.playerRoofsMode,
        entities: restoredEntities,
        updatedAt: Date.now()
      };
      syncChannel.sendState(updatedGame, true);
      return {
        game: updatedGame,
        revealAllMapSnapshot: null
      };
    });
  },

  toggleDoor: (doorEntityId) => {
    set((state) => {
      const past = [...state.past, createHistorySnapshot(state.game)];
      const entities = state.game.entities.map((e) => {
        if (e.id === doorEntityId && e.door) {
          if (e.door.isLocked) return e; // Puerta bloqueada con candado no se abre
          return {
            ...e,
            door: {
              ...e.door,
              isOpen: !e.door.isOpen
            }
          };
        }
        return e;
      });

      return {
        game: {
          ...state.game,
          entities,
          updatedAt: Date.now()
        },
        past,
        future: []
      };
    });
  },

  setDoorLocked: (doorEntityId, locked) => {
    set((state) => {
      const past = [...state.past, createHistorySnapshot(state.game)];
      const entities = state.game.entities.map((e) => {
        if (e.id === doorEntityId && e.door) {
          return {
            ...e,
            door: {
              ...e.door,
              isLocked: locked
            }
          };
        }
        return e;
      });

      return {
        game: {
          ...state.game,
          entities,
          updatedAt: Date.now()
        },
        past,
        future: []
      };
    });
  },

  openTokenSpotlight: (entityId) => {
    set((state) => {
      const entity = state.game.entities.find((e) => e.id === entityId);
      if (
        !entity ||
        !entity.assetId ||
        (entity.type !== 'token' && entity.type !== 'object' && entity.type !== 'effect')
      ) {
        return state;
      }

      return {
        game: {
          ...state.game,
          spotlight: {
            entityId: entity.id,
            assetId: entity.assetId,
            name: entity.name || 'Token',
            showOnPlayers: false,
            chromaKey: entity.chromaKey ? { ...entity.chromaKey } : undefined,
            openedAt: Date.now(),
            zoom: SPOTLIGHT_ZOOM_MIN,
            panX: 0,
            panY: 0,
            relativeRotation: 0
          }
        }
      };
    });
  },

  setSpotlightShowOnPlayers: (show, transform) => {
    set((state) => {
      const current = state.game.spotlight;
      if (!current) return state;

      const nextZoom =
        transform?.zoom !== undefined
          ? clampSpotlightZoom(transform.zoom)
          : clampSpotlightZoom(current.zoom ?? SPOTLIGHT_ZOOM_MIN);
      const nextPanX =
        nextZoom <= SPOTLIGHT_ZOOM_MIN
          ? 0
          : transform?.panX !== undefined
          ? clampSpotlightPan(transform.panX)
          : clampSpotlightPan(current.panX ?? 0);
      const nextPanY =
        nextZoom <= SPOTLIGHT_ZOOM_MIN
          ? 0
          : transform?.panY !== undefined
          ? clampSpotlightPan(transform.panY)
          : clampSpotlightPan(current.panY ?? 0);
      const nextRelativeRotation =
        transform?.relativeRotation !== undefined
          ? normalizeRelativeSpotlightRotation(transform.relativeRotation)
          : normalizeRelativeSpotlightRotation(current.relativeRotation ?? 0);

      if (
        current.showOnPlayers === show &&
        (current.zoom ?? SPOTLIGHT_ZOOM_MIN) === nextZoom &&
        (current.panX ?? 0) === nextPanX &&
        (current.panY ?? 0) === nextPanY &&
        (current.relativeRotation ?? 0) === nextRelativeRotation
      ) {
        return state;
      }

      return {
        game: {
          ...state.game,
          spotlight: {
            ...current,
            showOnPlayers: show,
            openedAt: show ? Date.now() : current.openedAt,
            zoom: nextZoom,
            panX: nextPanX,
            panY: nextPanY,
            relativeRotation: nextRelativeRotation
          }
        }
      };
    });
  },

  setSpotlightTransform: (partial) => {
    set((state) => {
      const current = state.game.spotlight;
      if (!current) return state;

      const nextZoom =
        partial.zoom !== undefined
          ? clampSpotlightZoom(partial.zoom)
          : clampSpotlightZoom(current.zoom ?? SPOTLIGHT_ZOOM_MIN);
      const nextPanX =
        nextZoom <= SPOTLIGHT_ZOOM_MIN
          ? 0
          : partial.panX !== undefined
          ? clampSpotlightPan(partial.panX)
          : clampSpotlightPan(current.panX ?? 0);
      const nextPanY =
        nextZoom <= SPOTLIGHT_ZOOM_MIN
          ? 0
          : partial.panY !== undefined
          ? clampSpotlightPan(partial.panY)
          : clampSpotlightPan(current.panY ?? 0);
      const nextRelativeRotation =
        partial.relativeRotation !== undefined
          ? normalizeRelativeSpotlightRotation(partial.relativeRotation)
          : normalizeRelativeSpotlightRotation(current.relativeRotation ?? 0);

      if (
        (current.zoom ?? SPOTLIGHT_ZOOM_MIN) === nextZoom &&
        (current.panX ?? 0) === nextPanX &&
        (current.panY ?? 0) === nextPanY &&
        (current.relativeRotation ?? 0) === nextRelativeRotation
      ) {
        return state;
      }

      return {
        game: {
          ...state.game,
          spotlight: {
            ...current,
            zoom: nextZoom,
            panX: nextPanX,
            panY: nextPanY,
            relativeRotation: nextRelativeRotation
          }
        }
      };
    });
  },

  closeSpotlight: () => {
    set((state) => {
      if (!state.game.spotlight) return state;
      return {
        game: {
          ...state.game,
          spotlight: null
        }
      };
    });
  },

  triggerDeathAnimation: (entityId, type, options) => {
    const state = get();
    const entity = state.game.entities.find((e) => e.id === entityId);
    if (!entity || (entity.type !== 'token' && entity.type !== 'object')) {
      return null;
    }

    const meta = DEATH_CINEMATIC_MAP[type] || DEATH_CINEMATIC_MAP.blood_explosion;
    const gridSize = state.game.grid.size > 0 ? state.game.grid.size : 70;
    const radius =
      typeof options?.radius === 'number' && Number.isFinite(options.radius) && options.radius > 0
        ? options.radius
        : gridSize * 0.55;
    const durationMs =
      typeof options?.durationMs === 'number' && options.durationMs > 0
        ? options.durationMs
        : meta.durationMs;

    const now = Date.now();
    const event: DeathAnimationEvent = {
      id: `death_${now}_${Math.random().toString(36).substring(2, 7)}`,
      entityId: entity.id,
      x: entity.x,
      y: entity.y,
      radius,
      type,
      startedAt: now,
      durationMs,
      visibleToPlayers: entity.visibleToPlayers !== false,
      cameraShake: options?.cameraShake !== false,
      leaveDecal: options?.leaveDecal !== false
    };

    const existing = (state.game.deathAnimations || []).filter(
      (ev) => now < ev.startedAt + ev.durationMs + 2000
    );
    const updatedGame: GameState = {
      ...state.game,
      deathAnimations: [...existing, event]
    };

    set({ game: updatedGame });
    syncChannel.sendState(updatedGame, true);
    return event;
  },

  finalizeTokenDeath: (eventId, entityId, options) => {
    let syncedGame: GameState | null = null;
    set((state) => {
      const remainingAnims = (state.game.deathAnimations || []).filter((ev) => ev.id !== eventId);
      const targetEntity = state.game.entities.find((e) => e.id === entityId);

      if (!targetEntity) {
        if (remainingAnims.length === (state.game.deathAnimations || []).length) {
          return state;
        }
        return {
          game: {
            ...state.game,
            deathAnimations: remainingAnims
          }
        };
      }

      const past = [...state.past, createHistorySnapshot(state.game)];
      let nextEntities: Entity[];

      if (options.removeToken) {
        nextEntities = state.game.entities.filter((e) => e.id !== entityId);
      } else {
        nextEntities = state.game.entities.map((e) =>
          e.id === entityId ? { ...e, visibleToPlayers: false } : e
        );
      }

      const effectiveRemains: DeathRemainsMode =
        options.remainsMode ?? (options.leaveDecal ? 'blood' : 'none');

      if (effectiveRemains === 'grave') {
        const prefs = loadDeathPreferences();
        const resolvedVariant = resolveGraveVariantForEntity(
          targetEntity,
          prefs,
          (options as { graveVariant?: GraveVariantPreference }).graveVariant
        );
        const grave = createDeathGraveEntity(
          targetEntity,
          state.game.grid.size || 70,
          options.radius,
          resolvedVariant
        );
        nextEntities = [...nextEntities, grave];
      } else if (effectiveRemains === 'blood') {
        const decal = createDeathDecalEntity(
          targetEntity,
          options.type,
          state.game.grid.size || 70,
          options.radius
        );
        nextEntities = [...nextEntities, decal];
      }

      const updatedGame: GameState = {
        ...state.game,
        entities: nextEntities,
        deathAnimations: remainingAnims,
        spotlight:
          options.removeToken && state.game.spotlight?.entityId === entityId
            ? null
            : state.game.spotlight,
        updatedAt: Date.now()
      };

      if (options.removeToken) {
        try {
          const ui = useUIStore.getState();
          if (ui.selectedEntityIds.includes(entityId)) {
            ui.setSelectedEntityIds(ui.selectedEntityIds.filter((id) => id !== entityId));
          }
          if (ui.editingTokenStatusesId === entityId) {
            ui.setEditingTokenStatusesId(null);
          }
        } catch {
          // Ignorar si se ejecuta fuera de entorno React/Zustand
        }
      }

      syncedGame = updatedGame;
      return {
        game: updatedGame,
        past,
        future: []
      };
    });

    if (syncedGame) {
      syncChannel.sendState(syncedGame, true);
    }
  },

  killTokenWithCinematic: (entityId, type, options) => {
    const removeToken = options?.removeToken ?? true;
    const soundEnabled = options?.soundEnabled ?? true;
    const cameraShake = options?.cameraShake ?? true;

    const targetEntity = get().game.entities.find((e) => e.id === entityId);
    const prefs = loadDeathPreferences();
    const resolvedRemains: DeathRemainsMode =
      options?.remainsMode !== undefined
        ? options.remainsMode
        : options?.leaveDecal === false
          ? 'none'
          : resolveDeathRemainsForEntity(targetEntity, prefs);
    // Si se elige 'grave' o 'none', desactivar el charco de sangre durante la cinemática
    const leaveBloodDecal = resolvedRemains === 'blood';

    const event = get().triggerDeathAnimation(entityId, type, {
      radius: options?.radius,
      cameraShake,
      leaveDecal: leaveBloodDecal
    });
    if (!event) return null;

    playDeathCinematicSound(type, !soundEnabled);

    scheduleMasterDeathFinalizer(event.id, event.durationMs, () => {
      get().finalizeTokenDeath(event.id, entityId, {
        type,
        removeToken,
        leaveDecal: leaveBloodDecal,
        remainsMode: resolvedRemains,
        radius: event.radius
      });
    });

    return event;
  },

  pruneExpiredDeathAnimations: (now = Date.now()) => {
    set((state) => {
      const current = state.game.deathAnimations || [];
      if (current.length === 0) return state;
      const active = current.filter((ev) => now < ev.startedAt + ev.durationMs + 250);
      if (active.length === current.length) return state;
      return {
        game: {
          ...state.game,
          deathAnimations: active
        }
      };
    });
  },

  setTokenDtp: (entityId, dtp) => {
    set((state) => {
      const target = state.game.entities.find((e) => e.id === entityId);
      if (!target || target.type !== 'token') return state;
      const normalized = dtp ? normalizeTokenDtp(dtp) : undefined;
      const past = [...state.past, createHistorySnapshot(state.game)];
      const entities = state.game.entities.map((e) => {
        if (e.id !== entityId) return e;
        if (normalized) {
          return { ...e, dtp: normalized };
        }
        const { dtp: _removed, ...rest } = e;
        return rest;
      });
      return {
        game: {
          ...state.game,
          entities,
          updatedAt: Date.now()
        },
        past,
        future: []
      };
    });
  },

  patchTokenDtp: (entityId, partial, entityOptions) => {
    set((state) => {
      const target = state.game.entities.find((e) => e.id === entityId);
      if (!target || target.type !== 'token') return state;
      const base = target.dtp || createDefaultTokenDtp(target.side || 'enemigo');
      const shouldUpdateMovement = Boolean(entityOptions?.updateMovementBudget);
      const nextMovementBudget =
        shouldUpdateMovement
          ? typeof entityOptions?.movementBudget === 'number' &&
            Number.isFinite(entityOptions.movementBudget)
            ? Math.max(0, Math.min(99, Math.round(entityOptions.movementBudget)))
            : undefined
          : target.movementBudget;
      const touchesBestiaryMovement =
        shouldUpdateMovement &&
        Boolean(base.monsterId) &&
        partial.manualStatsEdited === undefined &&
        nextMovementBudget !== target.movementBudget;
      const touchesBestiaryStat =
        Boolean(base.monsterId) &&
        partial.manualStatsEdited === undefined &&
        (
          touchesBestiaryMovement ||
          (partial.pvMax !== undefined && partial.pvMax !== base.pvMax) ||
          (partial.BO !== undefined && partial.BO !== base.BO) ||
          (partial.BD !== undefined && partial.BD !== base.BD) ||
          (partial.BL !== undefined && partial.BL !== base.BL) ||
          (partial.BM !== undefined && partial.BM !== base.BM) ||
          (partial.BDM !== undefined && partial.BDM !== base.BDM) ||
          (partial.MM !== undefined && partial.MM !== base.MM) ||
          (partial.INI !== undefined && partial.INI !== base.INI)
        );
      const merged = {
        ...base,
        ...partial,
        ...(touchesBestiaryStat ? { manualStatsEdited: true } : {})
      };
      const normalized = normalizeTokenDtp(merged);
      if (!normalized) return state;
      const past = [...state.past, createHistorySnapshot(state.game)];
      const entities = state.game.entities.map((e) => {
        if (e.id !== entityId) return e;
        const nextEnt: Entity = { ...e, dtp: normalized };
        if (shouldUpdateMovement) {
          if (nextMovementBudget !== undefined) {
            nextEnt.movementBudget = nextMovementBudget;
          } else {
            delete nextEnt.movementBudget;
          }
        }
        return nextEnt;
      });
      return {
        game: {
          ...state.game,
          entities,
          updatedAt: Date.now()
        },
        past,
        future: []
      };
    });
  },

  adjustTokenPv: (entityId, delta) => {
    if (!Number.isFinite(delta) || delta === 0) return;
    set((state) => {
      const target = state.game.entities.find((e) => e.id === entityId);
      if (!target || target.type !== 'token') return state;
      const base = target.dtp || createDefaultTokenDtp(target.side || 'enemigo');
      const nextCurrent = Math.max(0, Math.min(base.pvMax, Math.round(base.pvCurrent + delta)));
      if (nextCurrent === base.pvCurrent && target.dtp) return state;
      const past = [...state.past, createHistorySnapshot(state.game)];
      const entities = state.game.entities.map((e) =>
        e.id === entityId
          ? {
              ...e,
              dtp: {
                ...base,
                pvCurrent: nextCurrent
              }
            }
          : e
      );
      return {
        game: {
          ...state.game,
          entities,
          updatedAt: Date.now()
        },
        past,
        future: []
      };
    });
  },

  adjustTokensPvBatch: (entityIds, delta) => {
    const result = { changedCount: 0, reachedZeroIds: [] as string[] };
    if (!Number.isFinite(delta) || delta === 0 || !Array.isArray(entityIds) || entityIds.length === 0) {
      return result;
    }
    const idSet = new Set(entityIds);
    set((state) => {
      let changedCount = 0;
      const reachedZeroIds: string[] = [];

      const entities = state.game.entities.map((e) => {
        if (!idSet.has(e.id) || e.type !== 'token') return e;
        // Solo para tokens que ya tienen PV definidos; ignorar el resto sin error
        if (!e.dtp || !Number.isFinite(e.dtp.pvMax) || e.dtp.pvMax <= 0) return e;
        const prevCurrent = Number.isFinite(e.dtp.pvCurrent) ? e.dtp.pvCurrent : e.dtp.pvMax;
        const nextCurrent = Math.max(0, Math.min(e.dtp.pvMax, Math.round(prevCurrent + delta)));
        if (nextCurrent === prevCurrent) return e;

        changedCount++;
        if (prevCurrent > 0 && nextCurrent === 0) {
          reachedZeroIds.push(e.id);
        }
        return {
          ...e,
          dtp: {
            ...e.dtp,
            pvCurrent: nextCurrent
          }
        };
      });

      if (changedCount === 0) return state;

      result.changedCount = changedCount;
      result.reachedZeroIds = reachedZeroIds;
      const past = [...state.past, createHistorySnapshot(state.game)];
      return {
        game: {
          ...state.game,
          entities,
          updatedAt: Date.now()
        },
        past,
        future: []
      };
    });
    return result;
  },

  adjustTokenPp: (entityId, delta) => {
    if (!Number.isFinite(delta) || delta === 0) return;
    set((state) => {
      const target = state.game.entities.find((e) => e.id === entityId);
      if (!target || target.type !== 'token') return state;
      const base = target.dtp || createDefaultTokenDtp(target.side || 'jugador');
      const ppMax = typeof base.ppMax === 'number' ? base.ppMax : Math.max(0, base.ppCurrent ?? 0);
      const curr = typeof base.ppCurrent === 'number' ? base.ppCurrent : ppMax;
      const nextCurrent =
        ppMax > 0
          ? Math.max(0, Math.min(ppMax, Math.round(curr + delta)))
          : Math.max(0, Math.round(curr + delta));
      if (nextCurrent === base.ppCurrent && target.dtp) return state;
      const past = [...state.past, createHistorySnapshot(state.game)];
      const entities = state.game.entities.map((e) =>
        e.id === entityId
          ? {
              ...e,
              dtp: {
                ...base,
                ppMax,
                ppCurrent: nextCurrent
              }
            }
          : e
      );
      return {
        game: {
          ...state.game,
          entities,
          updatedAt: Date.now()
        },
        past,
        future: []
      };
    });
  },

  linkTokenToBestiaryMonster: (entityId, monster, levelRatio = 0.4, options) => {
    set((state) => {
      const target = state.game.entities.find((e) => e.id === entityId);
      if (!target || target.type !== 'token') return state;
      const { dtp, movementSquares } = createTokenDtpFromMonster(monster, levelRatio, target.dtp);
      const syncMovementBudget = options?.syncMovementBudget !== false;
      const past = [...state.past, createHistorySnapshot(state.game)];
      const entities = state.game.entities.map((e) => {
        if (e.id !== entityId) return e;
        const nextEntity: Entity = {
          ...e,
          dtp,
          ...(options?.makeEnemy ? { side: 'enemigo' as const, showRing: true } : {})
        };
        if (syncMovementBudget && movementSquares !== null && movementSquares >= 0) {
          nextEntity.movementBudget = movementSquares;
        }
        return nextEntity;
      });
      return {
        game: {
          ...state.game,
          entities,
          updatedAt: Date.now()
        },
        past,
        future: []
      };
    });
  },

  setTokenBestiaryLevel: (entityId, monster, levelRatio, options) => {
    set((state) => {
      const target = state.game.entities.find((e) => e.id === entityId);
      if (!target || target.type !== 'token' || !target.dtp) return state;
      const { dtp, movementSquares } = recalculateTokenDtpForMonsterLevel(
        monster,
        target.dtp,
        levelRatio
      );
      const syncMovementBudget = options?.syncMovementBudget !== false;
      const past = [...state.past, createHistorySnapshot(state.game)];
      const entities = state.game.entities.map((e) => {
        if (e.id !== entityId) return e;
        const nextEntity: Entity = {
          ...e,
          dtp
        };
        if (syncMovementBudget && movementSquares !== null && movementSquares >= 0) {
          nextEntity.movementBudget = movementSquares;
        }
        return nextEntity;
      });
      return {
        game: {
          ...state.game,
          entities,
          updatedAt: Date.now()
        },
        past,
        future: []
      };
    });
  },

  setTokensBestiaryLevelBatch: (entityIds, levelRatio, monsters, options) => {
    const updatedIds: string[] = [];
    const skippedManual: Array<{ id: string; name: string; modifiedStats: string[] }> = [];
    if (!Number.isFinite(levelRatio) || !Array.isArray(entityIds) || entityIds.length === 0) {
      return { updatedIds, skippedManual };
    }

    const catalog = monsters ?? getCachedBestiary()?.monsters ?? INITIAL_BESTIARY;
    const byId = new Map(catalog.map((m) => [m.id, m]));
    const idSet = new Set(entityIds);
    const syncMovementBudget = options?.syncMovementBudget !== false;

    set((state) => {
      const nextEntities = state.game.entities.map((e) => {
        if (!idSet.has(e.id) || e.type !== 'token' || !e.dtp?.monsterId) return e;
        const monster = byId.get(e.dtp.monsterId);
        if (!monster) return e;

        const overrides = getManualStatOverridesForMonster(monster, e.dtp, e.movementBudget);
        if (e.dtp.manualStatsEdited && overrides.length > 0) {
          skippedManual.push({
            id: e.id,
            name: e.name || monster.name,
            modifiedStats: overrides
          });
          return e;
        }

        const { dtp, movementSquares } = recalculateTokenDtpForMonsterLevel(
          monster,
          e.dtp,
          levelRatio
        );
        const nextMovementBudget =
          syncMovementBudget && movementSquares !== null && movementSquares >= 0
            ? movementSquares
            : e.movementBudget;
        if (!hasTokenDtpChanged(e.dtp, dtp) && nextMovementBudget === e.movementBudget) {
          return e;
        }

        updatedIds.push(e.id);
        return {
          ...e,
          dtp,
          ...(nextMovementBudget !== undefined ? { movementBudget: nextMovementBudget } : {})
        };
      });

      if (updatedIds.length === 0) return state;

      const past = [...state.past, createHistorySnapshot(state.game)];
      return {
        game: {
          ...state.game,
          entities: nextEntities,
          updatedAt: Date.now()
        },
        past,
        future: []
      };
    });

    return { updatedIds, skippedManual };
  },

  syncLinkedTokensWithBestiary: (monsters) => {
    const byId = new Map(monsters.map((m) => [m.id, m]));
    const updatedIds: string[] = [];
    const skippedManual: Array<{ id: string; name: string; modifiedStats: string[] }> = [];

    const state = get();
    let changed = false;

    const nextEntities = state.game.entities.map((e) => {
      if (e.type !== 'token' || !e.dtp?.monsterId) return e;
      const monster = byId.get(e.dtp.monsterId);
      if (!monster) return e;

      const overrides = getManualStatOverridesForMonster(monster, e.dtp, e.movementBudget);
      if (e.dtp.manualStatsEdited && overrides.length > 0) {
        // Respetar cambios manuales (aunque sí acotamos pvCurrent a [0, pvMax] si estuviera corrupto)
        skippedManual.push({
          id: e.id,
          name: e.name || monster.name,
          modifiedStats: overrides
        });
        if (e.dtp.pvCurrent > e.dtp.pvMax || e.dtp.pvCurrent < 0) {
          changed = true;
          return {
            ...e,
            dtp: {
              ...e.dtp,
              pvCurrent: Math.max(0, Math.min(e.dtp.pvMax, e.dtp.pvCurrent))
            }
          };
        }
        return e;
      }

      const { dtp: recalculated, movementSquares } = recalculateTokenDtpForMonsterLevel(
        monster,
        e.dtp,
        e.dtp.levelRatio ?? 0.4
      );
      const nextMovementBudget =
        movementSquares !== null && movementSquares >= 0 ? movementSquares : e.movementBudget;
      if (!hasTokenDtpChanged(e.dtp, recalculated) && nextMovementBudget === e.movementBudget) {
        return e;
      }

      changed = true;
      updatedIds.push(e.id);
      const nextEntity: Entity = {
        ...e,
        dtp: recalculated
      };
      if (movementSquares !== null && movementSquares >= 0) {
        nextEntity.movementBudget = movementSquares;
      }
      return nextEntity;
    });

    if (changed) {
      set((curr) => ({
        game: {
          ...curr.game,
          entities: nextEntities,
          updatedAt: Date.now()
        }
      }));
    }

    return { updatedIds, skippedManual };
  },

  undo: () => {
    const { past, game, future } = get();
    if (past.length === 0) return;

    const previous = past[past.length - 1];
    const newPast = past.slice(0, past.length - 1);
    const restored = restoreHistorySnapshot(previous);

    const updatedGame: GameState = {
      ...game,
      entities: restored.entities,
      fog: restored.fog ? { ...restored.fog } : game.fog,
      updatedAt: Date.now()
    };

    set({
      game: updatedGame,
      past: newPast,
      future: [createHistorySnapshot(game), ...future]
    });

    syncChannel.sendState(updatedGame, true);
  },

  redo: () => {
    const { past, game, future } = get();
    if (future.length === 0) return;

    const next = future[0];
    const newFuture = future.slice(1);
    const restored = restoreHistorySnapshot(next);

    const updatedGame: GameState = {
      ...game,
      entities: restored.entities,
      fog: restored.fog ? { ...restored.fog } : game.fog,
      updatedAt: Date.now()
    };

    set({
      game: updatedGame,
      past: [...past, createHistorySnapshot(game)],
      future: newFuture
    });

    syncChannel.sendState(updatedGame, true);
  },

  canUndo: () => get().past.length > 0,
  canRedo: () => get().future.length > 0
}));
