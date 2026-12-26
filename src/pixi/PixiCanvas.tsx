import React, { useEffect, useRef, useState, useCallback } from 'react';
import { PixiRenderer } from './PixiRenderer';
import { attachBoardWebGLContextListeners } from './utils/webglContextRecovery';
import { useGameStore } from '../stores/useGameStore';
import { useUIStore } from '../stores/useUIStore';
import { screenToWorld, worldToScreen, snapPointToGrid, snapPointToGridOrMidpoint, localToWorld, worldToLocal } from './utils/coordinates';
import { findEntityAtPosition } from './utils/hitTesting';
import { snapDoorRotation, snapDoorMovement, snapDoorLength } from './utils/doorSnapping';
import { Entity, Point2D, recalculateDoorEndpoints, rotateDoorAroundHinge, getDefaultSnapToGrid, DEFAULT_STATUS_DESCRIPTIONS } from '../types/entity';
import { CameraState, PlayerFrameSize } from '../types/game';
import {
  computeResizedPlayerFrameFromEdge,
  getPlayerFrameWorldBounds,
  type PlayerFrameResizeEdge
} from '../modules/camera/playerFrameUtils';
import { syncChannel } from '../modules/sync/syncChannel';
import { getZoomSensitivity } from '../modules/settings/zoomSensitivity';
import { isMovementBlockedByWall, getAllWallSegments } from '../modules/walls/wallManager';
import { getAsset, db } from '../db/dexie';
import { cloudSync } from '../modules/sync/cloudSync';
import { cloudGameSync } from '../modules/persistence/cloudGameSync';
import { unionExplored } from '../modules/vision/fogMemory';
import { visionManager } from '../modules/vision/visionManager';
import { getMediaDimensions, persistAssetDimensions } from '../utils/mediaDimensions';
import { cleanTokenName } from '../utils/tokenName';
import { findBestiaryMatchForTokenName, loadBestiary } from '../modules/dtp/bestiaryService';
import {
  placePlayerCharacterTemplateOnBoard,
  type PlayerCharacterTemplate
} from '../modules/party/playerCharactersService';
import { FastActionBar } from '../ui/master/components/FastActionBar';
import { ThrowImpactBar } from '../ui/master/components/ThrowImpactBar';
import { launchConeAttack, launchThrowAttack } from '../modules/effects/effectAttackDispatcher';
import { getConePresetMeta } from '../modules/effects/effectAttackEvents';
import {
  createEffectZoneEntity,
  findTokensInsideEffectZone,
  normalizeDegrees,
  roundZoneSquares
} from '../modules/effects/effectZones';
import {
  selectEntitiesInMarquee,
  computeGroupDragPositions,
  computeGroupArrowStep,
  GroupEntityInitial
} from '../modules/selection/groupSelection';
import { Eye, EyeOff, Lock, Unlock, Trash2, X, Swords, Sparkles } from 'lucide-react';
import {
  ATTACK_ANIMATION_TYPES,
  ATTACK_SPELL_VARIANTS,
  AttackAnimationOutcome,
  AttackAnimationType,
  AttackSpellVariant,
  inferAttackAnimationFromTable
} from '../modules/combat/attackAnimations';
import { triggerAttackAnimation } from '../modules/combat/attackAnimationDispatcher';
import { launchSnowball } from '../modules/effects/snowballDispatcher';

const ROTATE_CURSOR = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'%3E%3Cpath d='M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8' fill='none' stroke='%23000' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3Cpolyline points='21 3 21 8 16 8' fill='none' stroke='%23000' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3Cpath d='M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8' fill='none' stroke='%23fff' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3Cpolyline points='21 3 21 8 16 8' fill='none' stroke='%23fff' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") 12 12, crosshair`;

function findMagnetSnapPoint(worldPt: Point2D, entities: Entity[], maxDistWorld: number): Point2D | null {
  const wallSegments = getAllWallSegments(entities);
  let closest: Point2D | null = null;
  let minDist = maxDistWorld;

  for (const seg of wallSegments) {
    for (const ep of [seg.p1, seg.p2]) {
      const d = Math.hypot(worldPt.x - ep.x, worldPt.y - ep.y);
      if (d <= minDist) {
        minDist = d;
        closest = ep;
      }
    }
  }

  return closest;
}

interface PixiCanvasProps {
  isMaster: boolean;
}

export const PixiCanvas: React.FC<PixiCanvasProps> = ({ isMaster }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<PixiRenderer | null>(null);

  // Stores
  const game = useGameStore((s) => s.game);
  const setMasterCamera = useGameStore((s) => s.setMasterCamera);
  const setPlayerCamera = useGameStore((s) => s.setPlayerCamera);
  const setPlayerFrame = useGameStore((s) => s.setPlayerFrame);
  const updateEntity = useGameStore((s) => s.updateEntity);
  const updateEntitiesBatch = useGameStore((s) => s.updateEntitiesBatch);
  const addEntity = useGameStore((s) => s.addEntity);
  const removeEntities = useGameStore((s) => s.removeEntities);
  const undo = useGameStore((s) => s.undo);
  const toggleDoor = useGameStore((s) => s.toggleDoor);
  const setDoorLocked = useGameStore((s) => s.setDoorLocked);
  const openTokenSpotlight = useGameStore((s) => s.openTokenSpotlight);

  const activeTool = useUIStore((s) => s.activeTool);
  const wallDrawMode = useUIStore((s) => s.wallDrawMode);
  const setActiveTool = useUIStore((s) => s.setActiveTool);
  const selectedEntityIds = useUIStore((s) => s.selectedEntityIds);
  const selectEntity = useUIStore((s) => s.selectEntity);
  const setSelectedEntityIds = useUIStore((s) => s.setSelectedEntityIds);
  const clearSelection = useUIStore((s) => s.clearSelection);
  const ruler = useUIStore((s) => s.ruler);
  const startRulerMeasure = useUIStore((s) => s.startRulerMeasure);
  const updateRulerMeasure = useUIStore((s) => s.updateRulerMeasure);
  const endRulerMeasure = useUIStore((s) => s.endRulerMeasure);
  const showDebugVttOverlay = useUIStore((s) => s.showDebugVttOverlay);
  const isPlayerPreviewMode = useUIStore((s) => s.isPlayerPreviewMode);
  const showPlayerFrame = useUIStore((s) => s.showPlayerFrame);
  const masterRoofViewMode = useUIStore((s) => s.masterRoofViewMode);
  const dtpTargetingAttackerId = useUIStore((s) => s.dtpTargetingAttackerId);
  const selectDtpCombatPair = useUIStore((s) => s.selectDtpCombatPair);
  const cancelDtpAttackTargeting = useUIStore((s) => s.cancelDtpAttackTargeting);
  const startDtpAttackTargeting = useUIStore((s) => s.startDtpAttackTargeting);
  const setEditingTokenStatusesId = useUIStore((s) => s.setEditingTokenStatusesId);
  const attackAnimTargeting = useUIStore((s) => s.attackAnimTargeting);
  const startAttackAnimTargeting = useUIStore((s) => s.startAttackAnimTargeting);
  const updateAttackAnimTargeting = useUIStore((s) => s.updateAttackAnimTargeting);
  const cancelAttackAnimTargeting = useUIStore((s) => s.cancelAttackAnimTargeting);
  const hoveredDtpEntityId = useUIStore((s) => s.hoveredDtpEntityId);

  // Estado para la herramienta de Paredes invisibles, Niebla, Selección por caja y Menú contextual de token
  const [tokenContextMenu, setTokenContextMenu] = useState<{
    tokenId: string;
    screenX: number;
    screenY: number;
  } | null>(null);
  const [draftWallPoints, setDraftWallPoints] = useState<Point2D[]>([]);
  const [draftSnowballCount, setDraftSnowballCount] = useState(0);
  const draftSnowballPointsRef = useRef<Point2D[]>([]);
  const draftSnowballCursorRef = useRef<Point2D | null>(null);
  const [fogDragRect, setFogDragRect] = useState<{ start: Point2D; current: Point2D } | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<{ start: Point2D; current: Point2D } | null>(null);
  const [hoverCursor, setHoverCursor] = useState<string>('default');
  const [isDragging, setIsDragging] = useState(false);
  const [hoveredStatusToken, setHoveredStatusToken] = useState<{ entity: Entity; screenX: number; screenY: number } | null>(null);
  const capturedPointerRef = useRef<{ element: HTMLElement; pointerId: number } | null>(null);
  const createdWallIdsRef = useRef<string[]>([]);

  const [canvasDimensions, setCanvasDimensions] = useState({
    width: typeof window !== 'undefined' ? window.innerWidth : 1920,
    height: typeof window !== 'undefined' ? window.innerHeight : 1080
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width || container.clientWidth || window.innerWidth));
      const height = Math.max(1, Math.round(rect.height || container.clientHeight || window.innerHeight));

      setCanvasDimensions((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height }
      );

      if (rendererRef.current?.resize(width, height)) {
        const ui = useUIStore.getState();
        rendererRef.current.sync(
          useGameStore.getState().game,
          ui.ruler,
          ui.selectedEntityIds,
          ui.showDebugVttOverlay,
          [],
          ui.isPlayerPreviewMode,
          ui.showPlayerFrame,
          ui.activeTool,
          null
        );
      }
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(container);
    window.addEventListener('resize', updateSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  // Estado de interacción de ratón
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const interactionState = useRef<{
    isPanning: boolean;
    isDraggingEntity: boolean;
    isTransforming: 'rotate' | 'scale' | null;
    isDraggingWallNode: boolean;
    dragWallEntityId: string | null;
    dragWallNodeIndex: number;
    dragEntityId: string | null;
    isDraggingPlayerFrame: boolean;
    isTransformingPlayerFrame: 'scale' | PlayerFrameResizeEdge | null;
    startPlayerCamera: CameraState;
    startPlayerFrame: PlayerFrameSize | null;
    startPlayerFrameBounds: { x: number; y: number; width: number; height: number } | null;
    isDraggingDoorHandle: 'p1' | 'p2' | 'body' | null;
    dragDoorEntityId: string | null;
    startDoorP1: Point2D;
    startDoorP2: Point2D;
    doorClickToggled: boolean;
    isDrawingWall: boolean;
    wallStartPoint: Point2D | null;
    startMouse: Point2D;
    startEntityPos: Point2D;
    startEntityRotation: number;
    startRotationMouseAngle?: number;
    startEntityScale: { x: number; y: number };
    startCamera: Point2D;
    lastPosSyncTime: number;
    isMarqueeSelecting: boolean;
    marqueeStart: Point2D | null;
    marqueeCurrent: Point2D | null;
    dragGroupInitial: GroupEntityInitial[];
    dragHistoryEntities: Entity[] | null;
    pendingSingleSelectId: string | null;
    hasDraggedEntity: boolean;
  }>({
    isPanning: false,
    isDraggingEntity: false,
    isTransforming: null,
    isDraggingWallNode: false,
    dragWallEntityId: null,
    dragWallNodeIndex: -1,
    dragEntityId: null,
    isDraggingPlayerFrame: false,
    isTransformingPlayerFrame: null,
    startPlayerCamera: { x: 0, y: 0, zoom: 1 },
    startPlayerFrame: null,
    startPlayerFrameBounds: null,
    isDraggingDoorHandle: null,
    dragDoorEntityId: null,
    startDoorP1: { x: 0, y: 0 },
    startDoorP2: { x: 0, y: 0 },
    doorClickToggled: false,
    isDrawingWall: false,
    wallStartPoint: null,
    startMouse: { x: 0, y: 0 },
    startEntityPos: { x: 0, y: 0 },
    startEntityRotation: 0,
    startEntityScale: { x: 1, y: 1 },
    startCamera: { x: 0, y: 0 },
    lastPosSyncTime: 0,
    isMarqueeSelecting: false,
    marqueeStart: null,
    marqueeCurrent: null,
    dragGroupInitial: [],
    dragHistoryEntities: null,
    pendingSingleSelectId: null,
    hasDraggedEntity: false
  });

  // Helper que lee el rectángulo actual del <canvas> en cada evento (sin cachear)
  const getCanvasRect = useCallback(() => {
    const el = canvasRef.current || containerRef.current;
    if (!el) {
      return {
        left: 0,
        top: 0,
        width: typeof window !== 'undefined' ? window.innerWidth : 1920,
        height: typeof window !== 'undefined' ? window.innerHeight : 1080
      };
    }
    const rect = el.getBoundingClientRect();
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width > 0 ? rect.width : (containerRef.current?.clientWidth || window.innerWidth),
      height: rect.height > 0 ? rect.height : (containerRef.current?.clientHeight || window.innerHeight)
    };
  }, []);

  // Helper para obtener coordenadas locales del puntero relativas al <canvas>
  const getLocalPointer = useCallback((e: { clientX: number; clientY: number }): Point2D => {
    const rect = getCanvasRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top
    };
  }, [getCanvasRect]);

  // 1. Inicialización robusta de PixiRenderer compatible con React StrictMode
  useEffect(() => {
    if (!containerRef.current) return;

    let isCancelled = false;
    const container = containerRef.current;
    const canvas = document.createElement('canvas');
    canvas.className = 'block w-full h-full touch-none';
    canvasRef.current = canvas;

    const detachWebGLListeners = attachBoardWebGLContextListeners(canvas, isMaster, () => {
      if (!isCancelled) {
        useUIStore.getState().bumpBoardRenderKey();
      }
    });

    const renderer = new PixiRenderer(isMaster);
    rendererRef.current = renderer;

    renderer.init(canvas, container).then(() => {
      if (isCancelled) {
        renderer.destroy();
        return;
      }

      container.replaceChildren(canvas);
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width || container.clientWidth || window.innerWidth));
      const h = Math.max(1, Math.round(rect.height || container.clientHeight || window.innerHeight));
      renderer.resize(w, h);
      setCanvasDimensions((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));

      renderer.setMasterRoofViewMode(isMaster ? useUIStore.getState().masterRoofViewMode : 'opaque');
      renderer.sync(
        useGameStore.getState().game,
        useUIStore.getState().ruler,
        useUIStore.getState().selectedEntityIds,
        useUIStore.getState().showDebugVttOverlay,
        draftWallPoints,
        isPlayerPreviewMode,
        showPlayerFrame
      );
    }).catch((err) => {
      console.error('[PixiCanvas] Error al inicializar PixiRenderer:', err);
    });

    return () => {
      isCancelled = true;
      detachWebGLListeners();
      renderer.destroy();
      if (rendererRef.current === renderer) {
        rendererRef.current = null;
      }
      if (canvasRef.current === canvas) {
        canvasRef.current = null;
      }
      if (container.contains(canvas)) {
        container.removeChild(canvas);
      }
    };
  }, [isMaster]);

  // 2. Sincronización continua de estado con PixiRenderer
  useEffect(() => {
    if (rendererRef.current) {
      rendererRef.current.resize(canvasDimensions.width, canvasDimensions.height);
      rendererRef.current.sync(
        game,
        ruler,
        selectedEntityIds,
        showDebugVttOverlay,
        draftWallPoints,
        isPlayerPreviewMode,
        showPlayerFrame,
        activeTool,
        fogDragRect
      );
    }
  }, [game, ruler, selectedEntityIds, showDebugVttOverlay, draftWallPoints, isPlayerPreviewMode, showPlayerFrame, activeTool, fogDragRect, canvasDimensions.width, canvasDimensions.height]);

  // 2.b. Resaltar en el tablero el token sobre cuya tarjeta del panel DTP pasa el ratón (solo máster)
  useEffect(() => {
    if (rendererRef.current) {
      rendererRef.current.setHoveredEntityId(isMaster ? hoveredDtpEntityId : null);
    }
  }, [isMaster, hoveredDtpEntityId]);

  // 2.c. Preferencia LOCAL del máster para ver a través de tejados (nunca afecta a TV ni remotos)
  useEffect(() => {
    if (rendererRef.current) {
      rendererRef.current.setMasterRoofViewMode(isMaster ? masterRoofViewMode : 'opaque');
    }
  }, [isMaster, masterRoofViewMode]);

  const revealFogRect = useGameStore((s) => s.revealFogRect);
  const hideFogRect = useGameStore((s) => s.hideFogRect);

  const cancelDraftSnowball = useCallback(() => {
    draftSnowballPointsRef.current = [];
    draftSnowballCursorRef.current = null;
    setDraftSnowballCount(0);
    rendererRef.current?.updateSnowballDraftPath([], null);
    if (useUIStore.getState().activeTool === 'snowballPath') {
      setActiveTool('select');
    }
  }, [setActiveTool]);

  const finishDraftSnowball = useCallback(() => {
    const pts = draftSnowballPointsRef.current;
    if (pts.length < 2) {
      useUIStore.getState().addToast('Añade al menos 2 puntos para lanzar la bola de nieve.', 'info', 2500);
      return;
    }
    const ui = useUIStore.getState();
    const gridSize = game.grid.size > 0 ? game.grid.size : 70;
    ui.setLastSnowballPath(pts);
    launchSnowball(pts, ui.snowballSpeedCellsPerSec, ui.snowballNoAcceleration, gridSize);
    draftSnowballPointsRef.current = [];
    draftSnowballCursorRef.current = null;
    setDraftSnowballCount(0);
    rendererRef.current?.updateSnowballDraftPath([], null);
    setActiveTool('select');
  }, [game.grid.size, setActiveTool]);

  const throwOriginRef = useRef<Point2D | null>(null);
  const coneDragRef = useRef<{
    origin: Point2D;
    directionDeg: number;
    lengthSquares: number;
  } | null>(null);
  const throwImpactPrompt = useUIStore((s) => s.throwImpactPrompt);
  const setThrowImpactPrompt = useUIStore((s) => s.setThrowImpactPrompt);

  const resolveThrowOrigin = useCallback((): Point2D | null => {
    if (throwOriginRef.current) return throwOriginRef.current;
    if (selectedEntityIds.length === 1) {
      const sel = game.entities.find((e) => e.id === selectedEntityIds[0] && e.type === 'token');
      if (sel) return { x: sel.x, y: sel.y };
    }
    return null;
  }, [selectedEntityIds, game.entities]);

  useEffect(() => {
    if (activeTool !== 'snowballPath' && draftSnowballPointsRef.current.length > 0) {
      draftSnowballPointsRef.current = [];
      draftSnowballCursorRef.current = null;
      setDraftSnowballCount(0);
      rendererRef.current?.updateSnowballDraftPath([], null);
    }
    if (activeTool !== 'throwAttack') {
      throwOriginRef.current = null;
      rendererRef.current?.updateThrowPreview(null, null);
    }
    if (activeTool !== 'coneAttack') {
      coneDragRef.current = null;
      rendererRef.current?.updateConePreview(null);
    }
  }, [activeTool]);

  // Finalizar o cancelar pared con teclado
  const finishDraftWall = useCallback(() => {
    if (draftWallPoints.length < 2) {
      setDraftWallPoints([]);
      return;
    }

    // Comprobar si el primer nodo de la pared cae dentro de algún mapa para vincularlo
    const firstPt = draftWallPoints[0];
    const maps = game.entities.filter((e) => e.type === 'map');
    const containingMap = maps.find((m) => {
      const mW = (m.mapData?.gridWidth ?? 10) * (m.mapData?.pixelsPerGrid ?? 70) * m.scaleX;
      const mH = (m.mapData?.gridHeight ?? 10) * (m.mapData?.pixelsPerGrid ?? 70) * m.scaleY;
      return firstPt.x >= m.x && firstPt.x <= m.x + mW && firstPt.y >= m.y && firstPt.y <= m.y + mH;
    });

    let finalPoints = draftWallPoints;
    let mapId: string | undefined = undefined;

    if (containingMap) {
      mapId = containingMap.id;
      const mapPos = { x: containingMap.x, y: containingMap.y };
      finalPoints = draftWallPoints.map((p) =>
        worldToLocal(p, mapPos, containingMap.rotation, containingMap.scaleX, containingMap.scaleY)
      );
    }

    const wallEntity: Entity = {
      id: `wall_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      type: 'wall',
      name: `Pared ${game.entities.filter((e) => e.type === 'wall').length + 1}`,
      x: containingMap ? containingMap.x : 0,
      y: containingMap ? containingMap.y : 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 50,
      visibleToPlayers: false, // Paredes invisibles nunca visibles a jugadores
      locked: false,
      points: finalPoints,
      closed: false,
      mapId
    };

    addEntity(wallEntity);
    selectEntity(wallEntity.id);
    setDraftWallPoints([]);
  }, [draftWallPoints, game.entities, addEntity, selectEntity]);

  // 3. Atajos de teclado para la barra espaciadora, Enter, Esc y movimiento con flechas
  useEffect(() => {
    if (!isMaster) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement as HTMLElement | null;
      const activeTag = (activeEl?.tagName || '').toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select' || activeEl?.isContentEditable) return;

      // Movimiento de token con flechas de teclado (1 casilla centrada con detección de colisión de paredes)
      if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        if (selectedEntityIds.length === 0) return;

        // Movimiento de mapa seleccionado con flechas
        const selectedMap = game.entities.find(
          (ent) => selectedEntityIds.includes(ent.id) && ent.type === 'map'
        );
        if (selectedMap && !selectedMap.locked) {
          let dx = 0;
          let dy = 0;
          if (e.key === 'ArrowUp') dy = -1;
          else if (e.key === 'ArrowDown') dy = 1;
          else if (e.key === 'ArrowLeft') dx = -1;
          else if (e.key === 'ArrowRight') dx = 1;

          const gridSize = game.grid.size > 0 ? game.grid.size : 70;
          let targetX = selectedMap.x;
          let targetY = selectedMap.y;

          if (e.altKey) {
            const quarterGrid = gridSize / 4;
            targetX = selectedMap.x + dx * quarterGrid;
            targetY = selectedMap.y + dy * quarterGrid;
          } else {
            targetX = Math.round((selectedMap.x + dx * gridSize) / gridSize) * gridSize;
            targetY = Math.round((selectedMap.y + dy * gridSize) / gridSize) * gridSize;
          }

          e.preventDefault();
          updateEntity(selectedMap.id, { x: targetX, y: targetY }, true);
          return;
        }

        // Movimiento en grupo con flechas si hay más de 1 entidad seleccionada (1 único paso de Deshacer)
        if (selectedEntityIds.length > 1) {
          let dx = 0;
          let dy = 0;
          if (e.key === 'ArrowUp') dy = -1;
          else if (e.key === 'ArrowDown') dy = 1;
          else if (e.key === 'ArrowLeft') dx = -1;
          else if (e.key === 'ArrowRight') dx = 1;

          const selectedList = game.entities.filter((ent) => selectedEntityIds.includes(ent.id));
          const moved = computeGroupArrowStep(selectedList, dx, dy, game.grid, game.entities, e.altKey);
          e.preventDefault();
          if (moved.length > 0) {
            updateEntitiesBatch(
              moved.map((m) => ({ id: m.id, partial: { x: m.x, y: m.y } })),
              true
            );
          }
          return;
        }

        const selectedToken = game.entities.find(
          (ent) => selectedEntityIds.includes(ent.id) && ent.type === 'token'
        );
        if (!selectedToken || selectedToken.locked) return;

        let dx = 0;
        let dy = 0;
        if (e.key === 'ArrowUp') dy = -1;
        else if (e.key === 'ArrowDown') dy = 1;
        else if (e.key === 'ArrowLeft') dx = -1;
        else if (e.key === 'ArrowRight') dx = 1;

        const gridSize = game.grid.size > 0 ? game.grid.size : 70;
        const entitySnap = getDefaultSnapToGrid(selectedToken);
        const shouldSnap = game.grid.snapToGrid && entitySnap && !e.altKey;

        let targetX = selectedToken.x;
        let targetY = selectedToken.y;

        if (shouldSnap) {
          const currCellX = Math.floor(selectedToken.x / gridSize) * gridSize + gridSize / 2;
          const currCellY = Math.floor(selectedToken.y / gridSize) * gridSize + gridSize / 2;
          targetX = currCellX + dx * gridSize;
          targetY = currCellY + dy * gridSize;
        } else {
          // Entidad libre o snap desactivado: pasos de 1/4 de casilla
          const quarterGrid = gridSize / 4;
          targetX = selectedToken.x + dx * quarterGrid;
          targetY = selectedToken.y + dy * quarterGrid;
        }

        const fromPt: Point2D = { x: selectedToken.x, y: selectedToken.y };
        const toPt: Point2D = { x: targetX, y: targetY };

        const wallsBlock = Boolean(game.grid.wallsBlockMovement);
        if (!wallsBlock || !isMovementBlockedByWall(fromPt, toPt, game.entities)) {
          e.preventDefault();
          updateEntity(selectedToken.id, { x: targetX, y: targetY }, true);
        } else {
          e.preventDefault(); // Bloqueado por pared o puerta cerrada (solo si la opción está activada)
        }
        return;
      }

      // Rotación rápida con teclado R / Shift+R (15 grados para puertas, tokens y objetos seleccionados)
      if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (selectedEntityIds.length > 0) {
          const selectedEntity = game.entities.find((ent) => selectedEntityIds.includes(ent.id) && !ent.locked);
          if (selectedEntity) {
            e.preventDefault();
            const step = (15 * Math.PI) / 180;
            const delta = e.shiftKey ? -step : step;
            let newRot = selectedEntity.rotation + delta;
            newRot = (newRot % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);

            if (selectedEntity.type === 'door' && selectedEntity.door) {
              const length = selectedEntity.door.length ?? 70;
              const isInv = selectedEntity.door.isHingeInverted ?? false;
              const rotated = rotateDoorAroundHinge(selectedEntity.door.p1, newRot, length, isInv);
              updateEntity(
                selectedEntity.id,
                {
                  x: rotated.x,
                  y: rotated.y,
                  rotation: newRot,
                  scaleX: 1,
                  scaleY: 1,
                  door: {
                    ...selectedEntity.door,
                    p1: rotated.p1,
                    p2: rotated.p2
                  }
                },
                true
              );
            } else {
              updateEntity(selectedEntity.id, { rotation: newRot }, true);
            }
          }
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && (e.key === 'z' || e.key === 'Z') && !e.shiftKey) {
        if (activeTool === 'wall') {
          e.preventDefault();
          if (createdWallIdsRef.current.length > 0) {
            const lastId = createdWallIdsRef.current.pop();
            if (lastId && game.entities.some((ent) => ent.id === lastId)) {
              removeEntities([lastId]);
              clearSelection();
              return;
            }
          }
          const wallEntities = game.entities.filter((ent) => ent.type === 'wall');
          if (wallEntities.length > 0) {
            const lastWall = wallEntities[wallEntities.length - 1];
            removeEntities([lastWall.id]);
            clearSelection();
            return;
          }
          undo();
          return;
        }
      }

      if (e.code === 'Space' && !e.repeat) {
        setIsSpacePressed(true);
      } else if (e.code === 'Enter') {
        if (activeTool === 'wall') {
          e.preventDefault();
          finishDraftWall();
        } else if (activeTool === 'snowballPath') {
          e.preventDefault();
          finishDraftSnowball();
        }
      } else if (e.code === 'Escape') {
        if (activeTool === 'snowballPath') {
          e.preventDefault();
          cancelDraftSnowball();
        } else if (activeTool === 'throwAttack') {
          e.preventDefault();
          throwOriginRef.current = null;
          rendererRef.current?.updateThrowPreview(null, null);
          setActiveTool('select');
        } else if (activeTool === 'coneAttack') {
          e.preventDefault();
          coneDragRef.current = null;
          rendererRef.current?.updateConePreview(null);
          setActiveTool('select');
        } else if (interactionState.current.isMarqueeSelecting) {
          e.preventDefault();
          interactionState.current.isMarqueeSelecting = false;
          interactionState.current.marqueeStart = null;
          interactionState.current.marqueeCurrent = null;
          setMarqueeRect(null);
        } else if (activeTool === 'wall') {
          e.preventDefault();
          interactionState.current.isDrawingWall = false;
          interactionState.current.wallStartPoint = null;
          setDraftWallPoints([]);
        } else if (activeTool === 'fogReveal' || activeTool === 'fogHide') {
          e.preventDefault();
          setFogDragRect(null);
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsSpacePressed(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [isMaster, activeTool, finishDraftWall, finishDraftSnowball, cancelDraftSnowball, selectedEntityIds, game.entities, game.grid, updateEntity, updateEntitiesBatch]);

  // Funciones auxiliares de cámara y coordenadas
  const getCamera = useCallback(() => {
    return isMaster
      ? (isPlayerPreviewMode ? game.playerCamera : game.masterCamera)
      : (game.followMasterCamera ? game.masterCamera : game.playerCamera);
  }, [isMaster, isPlayerPreviewMode, game.masterCamera, game.playerCamera, game.followMasterCamera]);

  const setCamera = useCallback(
    (cam: Partial<{ x: number; y: number; zoom: number }>) => {
      if (isMaster) {
        if (isPlayerPreviewMode) {
          setPlayerCamera(cam);
          syncChannel.sendCamera({ ...game.playerCamera, ...cam });
        } else {
          setMasterCamera(cam);
        }
      } else {
        const currentEffective = game.followMasterCamera ? game.masterCamera : game.playerCamera;
        if (game.followMasterCamera) {
          useGameStore.getState().setFollowMasterCamera(false);
        }
        const updated = { ...currentEffective, ...cam };
        setPlayerCamera(updated);
        syncChannel.sendPlayerCameraChanged(updated);
      }
    },
    [isMaster, isPlayerPreviewMode, game.playerCamera, game.masterCamera, game.followMasterCamera, setMasterCamera, setPlayerCamera]
  );

  const getCanvasDimensions = useCallback(() => {
    const rect = getCanvasRect();
    return {
      width: rect.width,
      height: rect.height
    };
  }, [getCanvasRect]);

  // 4. Manejo de zoom con rueda del ratón registrado de forma nativa no pasiva (evita warning de Chrome)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onWheelNative = (e: WheelEvent) => {
      e.preventDefault();

      const { width, height } = getCanvasDimensions();
      const camera = getCamera();

      // Normalizar deltas a píxeles (deltaMode 1 = líneas, 2 = páginas)
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1;
      const dX = e.deltaX * unit;
      const dY = e.deltaY * unit;

      // Desplazamiento con dos dedos en trackpad (sin ctrlKey): mover la cámara
      const isTrackpadScroll =
        !e.ctrlKey &&
        e.deltaMode === 0 &&
        (e.deltaX !== 0 || !Number.isInteger(e.deltaY) || Math.abs(e.deltaY) < 50);
      if (isTrackpadScroll) {
        setCamera({ x: camera.x + dX / camera.zoom, y: camera.y + dY / camera.zoom });
        return;
      }

      const mousePos = getLocalPointer(e);
      const worldBefore = screenToWorld(mousePos, camera, width, height);

      // Pellizco (ctrlKey) k=0.01; rueda del ratón k=0.0015; multiplicado por la sensibilidad del usuario
      const k = (e.ctrlKey ? 0.01 : 0.0015) * getZoomSensitivity();
      const clampedDelta = Math.max(-200, Math.min(200, dY));
      const newZoom = Math.min(Math.max(camera.zoom * Math.exp(-clampedDelta * k), 0.05), 8.0);

      // Ajustar posición de la cámara para que el punto bajo el ratón quede fijo
      const newCamX = worldBefore.x - (mousePos.x - width / 2) / newZoom;
      const newCamY = worldBefore.y - (mousePos.y - height / 2) / newZoom;

      setCamera({ x: newCamX, y: newCamY, zoom: newZoom });
    };

    container.addEventListener('wheel', onWheelNative, { passive: false });
    return () => {
      container.removeEventListener('wheel', onWheelNative);
    };
  }, [getCamera, getCanvasDimensions, getLocalPointer, setCamera]);

  // Helper para calcular la posición mundial de un nodo de pared
  const getWallNodeWorldPos = useCallback(
    (wall: Entity, pt: Point2D): Point2D => {
      if (wall.mapId) {
        const parentMap = game.entities.find((e) => e.id === wall.mapId);
        if (parentMap) {
          const mapPos = { x: parentMap.x, y: parentMap.y };
          return localToWorld(pt, mapPos, parentMap.rotation, parentMap.scaleX, parentMap.scaleY);
        }
      }
      return pt;
    },
    [game.entities]
  );

  // 5. Manejo de clics e interacciones de ratón
  const handlePointerDown = (e: React.PointerEvent) => {
    const { width, height } = getCanvasDimensions();
    const camera = getCamera();
    const localMouse = getLocalPointer(e);
    setHoveredStatusToken(null);

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
      capturedPointerRef.current = { element: e.currentTarget as HTMLElement, pointerId: e.pointerId };
    } catch {
      // Ignorar defensivamente si el entorno no soporta setPointerCapture
    }

    // En la ventana de jugadores, arrastrar con ratón o trackpad desplaza la cámara
    if (!isMaster) {
      interactionState.current.isPanning = true;
      interactionState.current.startMouse = localMouse;
      interactionState.current.startCamera = { x: camera.x, y: camera.y };
      setIsDragging(true);
      return;
    }

    const worldPos = screenToWorld(localMouse, camera, width, height);

    // Paneo con botón central (botón 1) o barra espaciadora pulsada o herramienta Paneo
    if (e.button === 1 || isSpacePressed || activeTool === 'pan') {
      interactionState.current.isPanning = true;
      interactionState.current.startMouse = localMouse;
      interactionState.current.startCamera = { x: camera.x, y: camera.y };
      setIsDragging(true);
      return;
    }

    if (e.button !== 0) return; // Solo clic izquierdo para el resto de acciones

    // Herramienta Cono: origen = ficha seleccionada o clic; arrastrar fija dirección y largo (paso 0,5)
    if (activeTool === 'coneAttack') {
      const gridSize = game.grid.size || 70;
      const ui = useUIStore.getState();
      const selectedTok =
        selectedEntityIds.length === 1
          ? game.entities.find((ent) => ent.id === selectedEntityIds[0] && ent.type === 'token')
          : undefined;
      const origin = selectedTok ? { x: selectedTok.x, y: selectedTok.y } : { x: worldPos.x, y: worldPos.y };
      const dx = worldPos.x - origin.x;
      const dy = worldPos.y - origin.y;
      const dist = Math.hypot(dx, dy);
      const directionDeg = dist > 4 ? normalizeDegrees((Math.atan2(dy, dx) * 180) / Math.PI) : 0;
      const lengthSquares = dist > 10 ? roundZoneSquares(dist / gridSize) : ui.coneLengthSquares;
      coneDragRef.current = { origin, directionDeg, lengthSquares };

      const presetMeta = getConePresetMeta(ui.conePreset);
      const previewZone = createEffectZoneEntity({
        shape: 'cone',
        x: origin.x,
        y: origin.y,
        lengthSquares,
        angleDeg: ui.coneAngleDeg,
        directionDeg,
        color: presetMeta.color
      });
      const affected = findTokensInsideEffectZone(previewZone, game.entities, gridSize);
      rendererRef.current?.updateConePreview({
        origin,
        directionDeg,
        lengthSquares,
        angleDeg: ui.coneAngleDeg,
        color: presetMeta.color,
        gridSize,
        highlightedTokens: affected.map((t) => ({ x: t.x, y: t.y }))
      });
      return;
    }

    // Herramienta Lanzamiento: origen (ficha seleccionada o 1.er clic) -> destino
    if (activeTool === 'throwAttack') {
      const gridSize = game.grid.size || 70;
      const origin = resolveThrowOrigin();
      if (!origin) {
        throwOriginRef.current = { x: worldPos.x, y: worldPos.y };
        rendererRef.current?.updateThrowPreview(worldPos, worldPos, gridSize);
        return;
      }
      const projectile = useUIStore.getState().throwProjectile;
      const ev = launchThrowAttack(origin, worldPos, projectile, gridSize);
      throwOriginRef.current = null;
      rendererRef.current?.updateThrowPreview(null, null);
      setActiveTool('select');
      const impactPos = { x: worldPos.x, y: worldPos.y };
      window.setTimeout(() => {
        useUIStore.getState().setThrowImpactPrompt(impactPos);
      }, ev.durationMs);
      return;
    }

    // Herramienta Bola de nieve rodando: clic punto a punto para trazar la polilínea
    if (activeTool === 'snowballPath') {
      const pts = draftSnowballPointsRef.current;
      const last = pts[pts.length - 1];
      const minDist = Math.max(3 / Math.max(0.1, camera.zoom), 2);
      if (!last || Math.hypot(worldPos.x - last.x, worldPos.y - last.y) >= minDist) {
        pts.push({ x: worldPos.x, y: worldPos.y });
        setDraftSnowballCount(pts.length);
      }
      draftSnowballCursorRef.current = worldPos;
      rendererRef.current?.updateSnowballDraftPath(pts, worldPos, game.grid.size || 70);
      return;
    }

    // Herramienta Puerta: un solo clic coloca una puerta de 1 casilla de largo, horizontal, centrada en la línea de cuadrícula más cercana
    if (activeTool === 'door') {
      const maps = game.entities.filter((ent) => ent.type === 'map');
      const containingMap = maps.find((m) => {
        const mW = (m.mapData?.gridWidth ?? 10) * (m.mapData?.pixelsPerGrid ?? 70) * m.scaleX;
        const mH = (m.mapData?.gridHeight ?? 10) * (m.mapData?.pixelsPerGrid ?? 70) * m.scaleY;
        return worldPos.x >= m.x && worldPos.x <= m.x + mW && worldPos.y >= m.y && worldPos.y <= m.y + mH;
      }) || (maps.length === 1 ? maps[0] : undefined);

      const gridSize = containingMap?.mapData?.pixelsPerGrid ?? (game.grid.size > 0 ? game.grid.size : 70);
      const origin = containingMap ? { x: containingMap.x, y: containingMap.y } : { x: 0, y: 0 };

      let localX: number;
      let localY: number;
      let localRot: number;

      if (containingMap) {
        const localPos = worldToLocal(worldPos, origin, containingMap.rotation, containingMap.scaleX, containingMap.scaleY);
        if (game.grid.snapToGrid && !e.altKey) {
          localY = Math.round(localPos.y / gridSize) * gridSize;
          localX = Math.floor(localPos.x / gridSize) * gridSize + gridSize / 2;
        } else {
          localX = localPos.x;
          localY = localPos.y;
        }
        localRot = 0;
      } else {
        if (game.grid.snapToGrid && !e.altKey) {
          localY = Math.round(worldPos.y / gridSize) * gridSize;
          localX = Math.floor(worldPos.x / gridSize) * gridSize + gridSize / 2;
        } else {
          localX = worldPos.x;
          localY = worldPos.y;
        }
        localRot = 0;
      }

      const doorLength = gridSize;
      const { p1, p2 } = recalculateDoorEndpoints(localX, localY, localRot, doorLength, false);

      const doorEntity: Entity = {
        id: `door_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        type: 'door',
        name: `Puerta ${game.entities.filter((ent) => ent.type === 'door').length + 1}`,
        x: localX,
        y: localY,
        rotation: localRot,
        scaleX: 1,
        scaleY: 1,
        zIndex: 40,
        visibleToPlayers: true,
        locked: false,
        mapId: containingMap ? containingMap.id : undefined,
        door: {
          isOpen: false,
          isLocked: false,
          length: doorLength,
          isHingeInverted: false,
          p1,
          p2,
          openAngle: Math.PI / 2
        }
      };

      addEntity(doorEntity);
      selectEntity(doorEntity.id);
      setActiveTool('select');
      return;
    }

    // Herramienta Luz: clic para colocar una nueva luz dinámica
    if (activeTool === 'light') {
      let pt = worldPos;
      if (game.grid.snapToGrid && game.grid.size > 0 && !e.altKey) {
        pt = snapPointToGrid(worldPos, game.grid.size);
      }

      const lightEntity: Entity = {
        id: `light_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        type: 'light',
        name: `Luz ${game.entities.filter((ent) => ent.type === 'light').length + 1}`,
        x: pt.x,
        y: pt.y,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        zIndex: 45,
        visibleToPlayers: true,
        locked: false,
        light: {
          color: '#ffaa44',
          intensity: 100,
          brightRadiusInSquares: 4,
          dimRadiusInSquares: 2,
          edgeHardness: 0.5,
          flicker: false
        }
      };

      addEntity(lightEntity);
      selectEntity(lightEntity.id);
      return;
    }

    // Herramienta Revelar u Ocultar niebla manualmente
    if (activeTool === 'fogReveal' || activeTool === 'fogHide') {
      interactionState.current.startMouse = worldPos;
      setFogDragRect({ start: worldPos, current: worldPos });
      setIsDragging(true);
      return;
    }

    // Herramienta Pared invisible (dibujo por arrastre)
    if (activeTool === 'wall') {
      const snapDist = 10 / camera.zoom;
      const magnetPt = findMagnetSnapPoint(worldPos, game.entities, snapDist);
      const startPt = magnetPt || worldPos;

      interactionState.current.isDrawingWall = true;
      interactionState.current.wallStartPoint = startPt;
      setDraftWallPoints([startPt, startPt]);
      setIsDragging(true);
      return;
    }

    // Herramienta Regla
    if (activeTool === 'ruler') {
      startRulerMeasure(worldPos);
      setIsDragging(true);
      return;
    }

    // Herramienta Seleccionar
    if (activeTool === 'select') {
      const handleHitRadius = 12 / camera.zoom;

      // 1. Interacción con el marco verde de pantalla de jugadores (TV)
      if (showPlayerFrame && !isPlayerPreviewMode) {
        const pCam = game.playerCamera;
        const vp = game.playerViewport || { width: 1920, height: 1080 };
        const frameBounds = getPlayerFrameWorldBounds(pCam, vp, game.playerFrame);
        const { x: frameX, y: frameY, width: frameW, height: frameH } = frameBounds;

        const frameCorners = [
          { x: frameX, y: frameY },
          { x: frameX + frameW, y: frameY },
          { x: frameX + frameW, y: frameY + frameH },
          { x: frameX, y: frameY + frameH }
        ];

        let hitFrameCorner = false;
        for (const c of frameCorners) {
          if (Math.hypot(worldPos.x - c.x, worldPos.y - c.y) <= handleHitRadius + 4) {
            interactionState.current.isTransformingPlayerFrame = 'scale';
            interactionState.current.startMouse = worldPos;
            interactionState.current.startPlayerCamera = { ...pCam };
            interactionState.current.startPlayerFrame = game.playerFrame ? { ...game.playerFrame } : null;
            interactionState.current.startPlayerFrameBounds = {
              x: frameX,
              y: frameY,
              width: frameW,
              height: frameH
            };
            hitFrameCorner = true;
            setIsDragging(true);
            break;
          }
        }
        if (hitFrameCorner) return;

        // Comprobar manijas de los 4 lados para estirar el marco en rectángulo libre
        const sideHitRad = handleHitRadius + 6;
        const midX = frameX + frameW / 2;
        const midY = frameY + frameH / 2;
        const sideHandles: Array<{ edge: PlayerFrameResizeEdge; x: number; y: number }> = [
          { edge: 'top', x: midX, y: frameY },
          { edge: 'bottom', x: midX, y: frameY + frameH },
          { edge: 'left', x: frameX, y: midY },
          { edge: 'right', x: frameX + frameW, y: midY }
        ];
        for (const sh of sideHandles) {
          if (Math.hypot(worldPos.x - sh.x, worldPos.y - sh.y) <= sideHitRad) {
            interactionState.current.isTransformingPlayerFrame = sh.edge;
            interactionState.current.startMouse = worldPos;
            interactionState.current.startPlayerCamera = { ...pCam };
            interactionState.current.startPlayerFrame = game.playerFrame ? { ...game.playerFrame } : null;
            interactionState.current.startPlayerFrameBounds = {
              x: frameX,
              y: frameY,
              width: frameW,
              height: frameH
            };
            setIsDragging(true);
            return;
          }
        }

        // Comprobar etiqueta "TV" o bordes del marco para desplazar
        const hitBadge =
          worldPos.x >= frameX + 8 &&
          worldPos.x <= frameX + 54 &&
          worldPos.y >= frameY + 4 &&
          worldPos.y <= frameY + 26;

        const nearLeft = Math.abs(worldPos.x - frameX) <= 12 / camera.zoom && worldPos.y >= frameY && worldPos.y <= frameY + frameH;
        const nearRight = Math.abs(worldPos.x - (frameX + frameW)) <= 12 / camera.zoom && worldPos.y >= frameY && worldPos.y <= frameY + frameH;
        const nearTop = Math.abs(worldPos.y - frameY) <= 12 / camera.zoom && worldPos.x >= frameX && worldPos.x <= frameX + frameW;
        const nearBottom = Math.abs(worldPos.y - (frameY + frameH)) <= 12 / camera.zoom && worldPos.x >= frameX && worldPos.x <= frameX + frameW;

        if (hitBadge || nearLeft || nearRight || nearTop || nearBottom) {
          interactionState.current.isDraggingPlayerFrame = true;
          interactionState.current.startMouse = worldPos;
          interactionState.current.startPlayerCamera = { ...pCam };
          setIsDragging(true);
          return;
        }
      }


      // 2. Si hay una entidad seleccionada y no bloqueada, comprobar manijas del Gizmo (incluyendo Puertas)
      const selectedEntity = game.entities.find((ent) => selectedEntityIds.includes(ent.id) && !ent.locked);
      if (selectedEntity && selectedEntity.type !== 'wall') {
        const localBounds = rendererRef.current?.gizmoLayer
          ? rendererRef.current.gizmoLayer.getEntityLocalBounds(selectedEntity)
          : { offsetX: -35, offsetY: -35, width: 70, height: 70 };
        const bW = localBounds.width;
        const bH = localBounds.height;
        const offX = localBounds.offsetX;
        const offY = localBounds.offsetY;

        const parentMap = selectedEntity.mapId ? game.entities.find((m) => m.id === selectedEntity.mapId) : undefined;
        const worldCenter = parentMap
          ? localToWorld(
              { x: selectedEntity.x, y: selectedEntity.y },
              { x: parentMap.x, y: parentMap.y },
              parentMap.rotation,
              parentMap.scaleX,
              parentMap.scaleY
            )
          : { x: selectedEntity.x, y: selectedEntity.y };
        const worldRotation = parentMap ? selectedEntity.rotation + parentMap.rotation : selectedEntity.rotation;

        const cosR = Math.cos(worldRotation);
        const sinR = Math.sin(worldRotation);

        const localToWorldPos = (lx: number, ly: number) => {
          const scaledX = lx * selectedEntity.scaleX;
          const scaledY = ly * selectedEntity.scaleY;
          return {
            x: worldCenter.x + (scaledX * cosR - scaledY * sinR),
            y: worldCenter.y + (scaledX * sinR + scaledY * cosR)
          };
        };

        // Manija de rotación (arriba de la caja con área de clic de al menos 16px en pantalla)
        const rotDistLocal = 26 / (camera.zoom * Math.abs(selectedEntity.scaleY || 1));
        const rotLocalX = offX + bW / 2;
        const rotLocalY = offY - rotDistLocal;
        const rotWorld = localToWorldPos(rotLocalX, rotLocalY);
        const rotHitRadius = Math.max(16, 18 / camera.zoom);

        if (Math.hypot(worldPos.x - rotWorld.x, worldPos.y - rotWorld.y) <= rotHitRadius) {
          interactionState.current.isTransforming = 'rotate';
          interactionState.current.dragEntityId = selectedEntity.id;
          interactionState.current.startMouse = localMouse;
          interactionState.current.startEntityRotation = worldRotation;

          let pivot = worldCenter;
          if (selectedEntity.type === 'door' && selectedEntity.door) {
            pivot = parentMap
              ? localToWorld(selectedEntity.door.p1, { x: parentMap.x, y: parentMap.y }, parentMap.rotation, parentMap.scaleX, parentMap.scaleY)
              : selectedEntity.door.p1;
          }
          interactionState.current.startRotationMouseAngle = Math.atan2(worldPos.y - pivot.y, worldPos.x - pivot.x);
          setIsDragging(true);
          return;
        }

        // Manijas de esquina para escalado
        const corners = [
          { x: offX, y: offY },
          { x: offX + bW, y: offY },
          { x: offX + bW, y: offY + bH },
          { x: offX, y: offY + bH }
        ];

        let hitCorner = false;
        for (const c of corners) {
          const cornerWorld = localToWorldPos(c.x, c.y);
          if (Math.hypot(worldPos.x - cornerWorld.x, worldPos.y - cornerWorld.y) <= handleHitRadius) {
            interactionState.current.isTransforming = 'scale';
            interactionState.current.dragEntityId = selectedEntity.id;
            interactionState.current.startMouse = localMouse;
            interactionState.current.startEntityScale = { x: selectedEntity.scaleX, y: selectedEntity.scaleY };
            hitCorner = true;
            setIsDragging(true);
            break;
          }
        }
        if (hitCorner) return;
      }

      // 4. Si hay una pared seleccionada, comprobar si se pincha en alguno de sus nodos para arrastrarlo
      if (selectedEntity && selectedEntity.type === 'wall' && selectedEntity.points) {
        for (let i = 0; i < selectedEntity.points.length; i++) {
          const nodeWorld = getWallNodeWorldPos(selectedEntity, selectedEntity.points[i]);
          if (Math.hypot(worldPos.x - nodeWorld.x, worldPos.y - nodeWorld.y) <= handleHitRadius) {
            interactionState.current.isDraggingWallNode = true;
            interactionState.current.dragWallEntityId = selectedEntity.id;
            interactionState.current.dragWallNodeIndex = i;
            interactionState.current.startMouse = worldPos;
            setIsDragging(true);
            return;
          }
        }
      }

      // 5. Buscar entidad bajo el cursor (prioridad: no bloqueadas > bloqueadas; luces > efectos > tokens > objetos > puertas > paredes > mapas)
      const hitEntity = findEntityAtPosition(
        game.entities,
        worldPos,
        camera.zoom,
        (ent) => {
          if (rendererRef.current?.gizmoLayer) {
            return rendererRef.current.gizmoLayer.getEntityLocalBounds(ent);
          }
          if (rendererRef.current?.tokensLayer) {
            const tb = rendererRef.current.tokensLayer.getEntityBounds(ent.id);
            if (tb) return { width: tb.radius * 2, height: tb.radius * 2 };
          }
          return null;
        }
      );

      if (tokenContextMenu) {
        setTokenContextMenu(null);
      }

      // 5a. Modo "Atacar a…" desde el menú contextual de un token (clic en objetivo lanza animación con sonido)
      if (attackAnimTargeting && !isPlayerPreviewMode) {
        if (hitEntity && hitEntity.type === 'token' && hitEntity.id !== attackAnimTargeting.attackerId) {
          triggerAttackAnimation({
            attackerId: attackAnimTargeting.attackerId,
            targetId: hitEntity.id,
            type: attackAnimTargeting.type,
            outcome: attackAnimTargeting.outcome,
            spellVariant: attackAnimTargeting.type === 'spell' ? attackAnimTargeting.spellVariant : undefined
          });
          cancelAttackAnimTargeting();
        } else {
          cancelAttackAnimTargeting();
        }
        return;
      }

      // 5b. Modo selección de objetivo para ataque DTP (clic en atacante -> ⚔️ Atacar -> clic en objetivo)
      if (dtpTargetingAttackerId && !isPlayerPreviewMode) {
        if (hitEntity && hitEntity.type === 'token') {
          selectDtpCombatPair(dtpTargetingAttackerId, hitEntity.id);
        } else {
          cancelDtpAttackTargeting();
        }
        return;
      }

      if (hitEntity && !(e.shiftKey && hitEntity.type === 'map')) {
        const isAlreadyInMultiSelect =
          !e.shiftKey && selectedEntityIds.length > 1 && selectedEntityIds.includes(hitEntity.id);

        let effectiveSelectedIds: string[];
        if (isAlreadyInMultiSelect) {
          // Mantener el grupo seleccionado para arrastrarlo en bloque; si suelta sin arrastrar se selecciona solo esta entidad
          effectiveSelectedIds = selectedEntityIds;
          interactionState.current.pendingSingleSelectId = hitEntity.id;
        } else {
          selectEntity(hitEntity.id, e.shiftKey);
          interactionState.current.pendingSingleSelectId = null;
          if (e.shiftKey) {
            const existed = selectedEntityIds.includes(hitEntity.id);
            effectiveSelectedIds = existed
              ? selectedEntityIds.filter((id) => id !== hitEntity.id)
              : [...selectedEntityIds, hitEntity.id];
          } else {
            effectiveSelectedIds = [hitEntity.id];
          }
        }

        // Las entidades bloqueadas se pueden seleccionar y muestran FastActionBar, pero NO se pueden arrastrar
        if (hitEntity.type !== 'wall' && !hitEntity.locked && effectiveSelectedIds.includes(hitEntity.id)) {
          const groupEntities = effectiveSelectedIds.length > 1
            ? game.entities.filter(
                (ent) =>
                  effectiveSelectedIds.includes(ent.id) &&
                  !ent.locked &&
                  ent.type !== 'wall' &&
                  ent.type !== 'map'
              )
            : [hitEntity];

          syncChannel.setDraggingActive(true);
          interactionState.current.isDraggingEntity = true;
          interactionState.current.dragEntityId = hitEntity.id;
          interactionState.current.startMouse = worldPos;
          interactionState.current.startEntityPos = { x: hitEntity.x, y: hitEntity.y };
          interactionState.current.dragGroupInitial = groupEntities.map((ent) => ({
            id: ent.id,
            x: ent.x,
            y: ent.y,
            type: ent.type
          }));
          interactionState.current.dragHistoryEntities = game.entities;
          interactionState.current.hasDraggedEntity = false;
          setIsDragging(true);
        }
      } else if (e.shiftKey) {
        // Shift + arrastrar en vacío (o sobre un mapa): selección múltiple por caja (marquee)
        interactionState.current.isMarqueeSelecting = true;
        interactionState.current.marqueeStart = worldPos;
        interactionState.current.marqueeCurrent = worldPos;
        setMarqueeRect({ start: worldPos, current: worldPos });
        setIsDragging(true);
      } else {
        clearSelection();
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const { width, height } = getCanvasDimensions();
    const camera = getCamera();
    const localMouse = getLocalPointer(e);

    // En la ventana de jugadores, gestionar paneo
    if (!isMaster) {
      if (interactionState.current.isPanning) {
        const dx = (localMouse.x - interactionState.current.startMouse.x) / camera.zoom;
        const dy = (localMouse.y - interactionState.current.startMouse.y) / camera.zoom;
        setCamera({
          x: interactionState.current.startCamera.x - dx,
          y: interactionState.current.startCamera.y - dy
        });
      }
      return;
    }

    if (!isDragging && e.buttons > 0) {
      setIsDragging(true);
    }

    const worldPos = screenToWorld(localMouse, camera, width, height);

    // 1. Paneo de cámara del máster
    if (interactionState.current.isPanning) {
      const dx = (localMouse.x - interactionState.current.startMouse.x) / camera.zoom;
      const dy = (localMouse.y - interactionState.current.startMouse.y) / camera.zoom;
      setCamera({
        x: interactionState.current.startCamera.x - dx,
        y: interactionState.current.startCamera.y - dy
      });
      return;
    }

    // 2. Arrastre de posición del Marco TV de jugadores
    if (interactionState.current.isDraggingPlayerFrame) {
      const dx = worldPos.x - interactionState.current.startMouse.x;
      const dy = worldPos.y - interactionState.current.startMouse.y;
      const newX = interactionState.current.startPlayerCamera.x + dx;
      const newY = interactionState.current.startPlayerCamera.y + dy;
      setPlayerCamera({ x: newX, y: newY });
      syncChannel.sendCamera({ x: newX, y: newY, zoom: game.playerCamera.zoom });
      return;
    }

    // 3. Escalado proporcional (esquinas) o estirado libre (lados) del Marco TV de jugadores
    if (interactionState.current.isTransformingPlayerFrame) {
      const mode = interactionState.current.isTransformingPlayerFrame;
      const cam = interactionState.current.startPlayerCamera;
      if (mode === 'scale') {
        const startDist = Math.hypot(
          interactionState.current.startMouse.x - cam.x,
          interactionState.current.startMouse.y - cam.y
        );
        const currentDist = Math.hypot(worldPos.x - cam.x, worldPos.y - cam.y);

        if (startDist > 5 && currentDist > 5) {
          const startFrame = interactionState.current.startPlayerFrame;
          if (startFrame) {
            const sizeRatio = currentDist / startDist;
            const nextW = Math.max(70, startFrame.w * sizeRatio);
            const nextH = Math.max(70, startFrame.h * sizeRatio);
            const vp = game.playerViewport || { width: 1920, height: 1080 };
            const nextZoom = Math.min(Math.max(Math.min(vp.width / nextW, vp.height / nextH), 0.05), 8.0);
            setPlayerFrame({ w: nextW, h: nextH }, { x: cam.x, y: cam.y, zoom: nextZoom });
          } else {
            const zoomRatio = startDist / currentDist;
            const newZoom = Math.min(Math.max(cam.zoom * zoomRatio, 0.05), 8.0);
            setPlayerCamera({ zoom: newZoom });
            syncChannel.sendCamera({ x: cam.x, y: cam.y, zoom: newZoom });
          }
        }
      } else if (interactionState.current.startPlayerFrameBounds) {
        const resized = computeResizedPlayerFrameFromEdge({
          edge: mode,
          startBounds: interactionState.current.startPlayerFrameBounds,
          pointerWorld: worldPos,
          viewport: game.playerViewport
        });
        setPlayerFrame(resized.playerFrame, resized.camera);
      }
      return;
    }

    // 4. Medición de regla
    if (activeTool === 'ruler' && ruler.measuring) {
      updateRulerMeasure(worldPos);
      return;
    }

    // 4b. Previsualización de trayectoria de bola de nieve
    if (activeTool === 'snowballPath' && draftSnowballPointsRef.current.length > 0) {
      draftSnowballCursorRef.current = worldPos;
      rendererRef.current?.updateSnowballDraftPath(
        draftSnowballPointsRef.current,
        worldPos,
        game.grid.size || 70
      );
      return;
    }

    // 4c. Previsualización de Lanzamiento (línea + distancia en casillas)
    if (activeTool === 'throwAttack') {
      const origin = resolveThrowOrigin();
      if (origin) {
        rendererRef.current?.updateThrowPreview(origin, worldPos, game.grid.size || 70);
      }
      return;
    }

    // 4d. Previsualización de Cono al arrastrar (dirección, largo en pasos de 0,5 y tokens resaltados)
    if (activeTool === 'coneAttack' && coneDragRef.current) {
      const gridSize = game.grid.size || 70;
      const ui = useUIStore.getState();
      const origin = coneDragRef.current.origin;
      const dx = worldPos.x - origin.x;
      const dy = worldPos.y - origin.y;
      const dist = Math.hypot(dx, dy);
      const directionDeg = dist > 4 ? normalizeDegrees((Math.atan2(dy, dx) * 180) / Math.PI) : coneDragRef.current.directionDeg;
      const lengthSquares = dist > 10 ? roundZoneSquares(dist / gridSize) : ui.coneLengthSquares;
      coneDragRef.current = { origin, directionDeg, lengthSquares };

      const presetMeta = getConePresetMeta(ui.conePreset);
      const previewZone = createEffectZoneEntity({
        shape: 'cone',
        x: origin.x,
        y: origin.y,
        lengthSquares,
        angleDeg: ui.coneAngleDeg,
        directionDeg,
        color: presetMeta.color
      });
      const affected = findTokensInsideEffectZone(previewZone, game.entities, gridSize);
      rendererRef.current?.updateConePreview({
        origin,
        directionDeg,
        lengthSquares,
        angleDeg: ui.coneAngleDeg,
        color: presetMeta.color,
        gridSize,
        highlightedTokens: affected.map((t) => ({ x: t.x, y: t.y }))
      });
      return;
    }

    // 5. Rectángulo de revelado/ocultación de niebla
    if ((activeTool === 'fogReveal' || activeTool === 'fogHide') && fogDragRect) {
      setFogDragRect((prev) => (prev ? { ...prev, current: worldPos } : null));
      return;
    }

    // 5.b. Arrastre para dibujar pared
    if (interactionState.current.isDrawingWall && interactionState.current.wallStartPoint) {
      const startPt = interactionState.current.wallStartPoint;
      let rawEnd = worldPos;

      // Restricción con Shift: ángulos rectos (0, 90) o 45° en línea, cuadrado en rectángulo
      if (e.shiftKey) {
        const dx = rawEnd.x - startPt.x;
        const dy = rawEnd.y - startPt.y;
        if (wallDrawMode === 'rectangle') {
          const side = Math.max(Math.abs(dx), Math.abs(dy));
          rawEnd = {
            x: startPt.x + Math.sign(dx || 1) * side,
            y: startPt.y + Math.sign(dy || 1) * side
          };
        } else {
          const angle = Math.atan2(dy, dx);
          const snappedAngle = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
          const dist = Math.hypot(dx, dy);
          rawEnd = {
            x: startPt.x + Math.cos(snappedAngle) * dist,
            y: startPt.y + Math.sin(snappedAngle) * dist
          };
        }
      }

      // Imán a extremos de paredes existentes (a menos de 10px en pantalla)
      const snapDist = 10 / camera.zoom;
      const magnetPt = findMagnetSnapPoint(rawEnd, game.entities, snapDist);
      const endPt = magnetPt || rawEnd;

      if (wallDrawMode === 'rectangle') {
        const p1 = startPt;
        const p2 = { x: endPt.x, y: startPt.y };
        const p3 = endPt;
        const p4 = { x: startPt.x, y: endPt.y };
        setDraftWallPoints([p1, p2, p3, p4, p1]);
      } else {
        setDraftWallPoints([startPt, endPt]);
      }
      return;
    }

    // 6. Rotación con Gizmo
    if (interactionState.current.isTransforming === 'rotate' && interactionState.current.dragEntityId) {
      const entity = game.entities.find((ent) => ent.id === interactionState.current.dragEntityId);
      if (entity) {
        const parentMap = entity.mapId ? game.entities.find((m) => m.id === entity.mapId) : undefined;
        const parentRot = parentMap ? parentMap.rotation : 0;

        let pivot: Point2D;
        if (entity.type === 'door' && entity.door) {
          pivot = parentMap
            ? localToWorld(entity.door.p1, { x: parentMap.x, y: parentMap.y }, parentMap.rotation, parentMap.scaleX, parentMap.scaleY)
            : entity.door.p1;
        } else {
          pivot = parentMap
            ? localToWorld({ x: entity.x, y: entity.y }, { x: parentMap.x, y: parentMap.y }, parentMap.rotation, parentMap.scaleX, parentMap.scaleY)
            : { x: entity.x, y: entity.y };
        }

        const currentMouseAngle = Math.atan2(worldPos.y - pivot.y, worldPos.x - pivot.x);
        const startMouseAngle = interactionState.current.startRotationMouseAngle ?? currentMouseAngle;
        let deltaAngle = currentMouseAngle - startMouseAngle;

        // Normalizar deltaAngle en [-PI, PI] para evitar saltos al cruzar límites angulares
        while (deltaAngle > Math.PI) deltaAngle -= 2 * Math.PI;
        while (deltaAngle < -Math.PI) deltaAngle += 2 * Math.PI;

        let newWorldRot = interactionState.current.startEntityRotation + deltaAngle;

        // Rotación de puertas y cruz giratoria con imán a ángulos rectos (±5°) o pasos de 15° con Shift
        if (!e.altKey && (entity.type === 'door' || entity.effect?.preset === 'cross_revolving_door')) {
          newWorldRot = snapDoorRotation(newWorldRot, e.shiftKey);
        } else if (e.shiftKey) {
          const step = (15 * Math.PI) / 180;
          newWorldRot = Math.round(newWorldRot / step) * step;
        }

        const localRotation = newWorldRot - parentRot;

        if (entity.type === 'door' && entity.door) {
          const length = entity.door.length ?? 70;
          const isInv = entity.door.isHingeInverted ?? false;
          const rotated = rotateDoorAroundHinge(entity.door.p1, localRotation, length, isInv);
          updateEntity(
            entity.id,
            {
              x: rotated.x,
              y: rotated.y,
              rotation: localRotation,
              scaleX: 1,
              scaleY: 1,
              door: {
                ...entity.door,
                p1: rotated.p1,
                p2: rotated.p2
              }
            },
            false
          );
        } else {
          updateEntity(entity.id, { rotation: localRotation }, false);
        }
      }
      return;
    }

    // 7. Escalado con Gizmo
    if (interactionState.current.isTransforming === 'scale' && interactionState.current.dragEntityId) {
      const entity = game.entities.find((ent) => ent.id === interactionState.current.dragEntityId);
      if (entity) {
        if (entity.type === 'door' && entity.door) {
          const parentMap = entity.mapId ? game.entities.find((m) => m.id === entity.mapId) : undefined;
          const worldCenter = parentMap
            ? localToWorld({ x: entity.x, y: entity.y }, { x: parentMap.x, y: parentMap.y }, parentMap.rotation, parentMap.scaleX, parentMap.scaleY)
            : { x: entity.x, y: entity.y };
          const worldRot = parentMap ? entity.rotation + parentMap.rotation : entity.rotation;

          // Proyección del vector del ratón sobre el eje longitudinal de la puerta
          const dx = worldPos.x - worldCenter.x;
          const dy = worldPos.y - worldCenter.y;
          const cosR = Math.cos(worldRot);
          const sinR = Math.sin(worldRot);
          const distAlongAxis = Math.abs(dx * cosR + dy * sinR);
          const rawLength = distAlongAxis * 2;

          let newLength = rawLength;
          if (!e.altKey) {
            // Imán a extremos de paredes (< 10px en pantalla) para encajar la puerta en el hueco
            const snappedWallLen = snapDoorLength(entity, rawLength, game.entities, camera.zoom, false);
            if (snappedWallLen !== rawLength) {
              newLength = snappedWallLen;
            } else if (game.grid.snapToGrid) {
              const gridSize = parentMap?.mapData?.pixelsPerGrid ?? (game.grid.size > 0 ? game.grid.size : 70);
              const halfGrid = gridSize / 2;
              const snappedHalves = Math.max(1, Math.round(rawLength / halfGrid));
              newLength = snappedHalves * halfGrid;
            } else {
              newLength = Math.max(10, rawLength);
            }
          } else {
            newLength = Math.max(10, rawLength);
          }

          const { p1, p2 } = recalculateDoorEndpoints(entity.x, entity.y, entity.rotation, newLength, entity.door.isHingeInverted);
          updateEntity(entity.id, { scaleX: 1, scaleY: 1, door: { ...entity.door, length: newLength, p1, p2 } }, false);
        } else {
          const currentDist = Math.hypot(worldPos.x - entity.x, worldPos.y - entity.y);
          const startWorld = screenToWorld(interactionState.current.startMouse, camera, width, height);
          const startDist = Math.hypot(startWorld.x - entity.x, startWorld.y - entity.y);

          if (startDist > 5) {
            const ratio = Math.max(0.1, currentDist / startDist);
            const newScaleX = parseFloat((interactionState.current.startEntityScale.x * ratio).toFixed(3));
            const newScaleY = parseFloat((interactionState.current.startEntityScale.y * ratio).toFixed(3));
            updateEntity(entity.id, { scaleX: newScaleX, scaleY: newScaleY }, false);
          }
        }
      }
      return;
    }

    // 8. Arrastre de nodo de pared
    if (interactionState.current.isDraggingWallNode && interactionState.current.dragWallEntityId) {
      const wall = game.entities.find((ent) => ent.id === interactionState.current.dragWallEntityId);
      if (wall && wall.points) {
        let newPt = worldPos;
        if (game.grid.snapToGrid && game.grid.size > 0 && !e.altKey) {
          newPt = snapPointToGrid(worldPos, game.grid.size);
        }
        if (wall.mapId) {
          const parentMap = game.entities.find((m) => m.id === wall.mapId);
          if (parentMap) {
            const mapPos = { x: parentMap.x, y: parentMap.y };
            newPt = worldToLocal(newPt, mapPos, parentMap.rotation, parentMap.scaleX, parentMap.scaleY);
          }
        }
        const updatedPoints = [...wall.points];
        updatedPoints[interactionState.current.dragWallNodeIndex] = newPt;
        updateEntity(wall.id, { points: updatedPoints }, false);
      }
      return;
    }

    // 8b. Selección múltiple por caja (Shift + arrastrar)
    if (interactionState.current.isMarqueeSelecting && interactionState.current.marqueeStart) {
      interactionState.current.marqueeCurrent = worldPos;
      setMarqueeRect({ start: interactionState.current.marqueeStart, current: worldPos });
      return;
    }

    // 9. Arrastre y movimiento de entidad (individual o en grupo manteniendo la formación)
    if (interactionState.current.isDraggingEntity && interactionState.current.dragEntityId) {
      const dx = worldPos.x - interactionState.current.startMouse.x;
      const dy = worldPos.y - interactionState.current.startMouse.y;
      if (Math.hypot(dx, dy) * camera.zoom > 3) {
        interactionState.current.hasDraggedEntity = true;
      }

      if (interactionState.current.dragGroupInitial.length > 1) {
        const positions = computeGroupDragPositions(
          interactionState.current.dragGroupInitial,
          interactionState.current.dragEntityId,
          dx,
          dy,
          {
            applySnap: false,
            snapToGrid: game.grid.snapToGrid,
            gridSize: game.grid.size || 70,
            altKey: e.altKey,
            wallsBlockMovement: Boolean(game.grid.wallsBlockMovement),
            allEntities: game.entities
          }
        );
        updateEntitiesBatch(
          positions.map((p) => ({ id: p.id, partial: { x: p.x, y: p.y } })),
          false
        );
        const now = performance.now();
        if (now - interactionState.current.lastPosSyncTime >= 33) {
          interactionState.current.lastPosSyncTime = now;
          syncChannel.sendEntitiesPos(positions);
        }
        return;
      }

      const entity = game.entities.find((ent) => ent.id === interactionState.current.dragEntityId);
      if (entity) {

        if (entity.type === 'door' && entity.door) {
          const parentMap = entity.mapId ? game.entities.find((m) => m.id === entity.mapId) : undefined;
          let localDx = dx;
          let localDy = dy;
          if (parentMap) {
            const cosM = Math.cos(parentMap.rotation);
            const sinM = Math.sin(parentMap.rotation);
            localDx = (dx * cosM + dy * sinM) / parentMap.scaleX;
            localDy = (-dx * sinM + dy * cosM) / parentMap.scaleY;
          }
          let newX = interactionState.current.startEntityPos.x + localDx;
          let newY = interactionState.current.startEntityPos.y + localDy;

          // Imán de extremos (bisagra y punta) a paredes (< 10 px en pantalla) salvo con Alt
          const snapped = snapDoorMovement(entity, newX, newY, game.entities, camera.zoom, e.altKey);
          newX = snapped.x;
          newY = snapped.y;

          const { p1, p2 } = recalculateDoorEndpoints(newX, newY, entity.rotation, entity.door.length ?? 70, entity.door.isHingeInverted);
          updateEntity(entity.id, { x: newX, y: newY, door: { ...entity.door, p1, p2 } }, false);
          const now = performance.now();
          if (now - interactionState.current.lastPosSyncTime >= 33) {
            interactionState.current.lastPosSyncTime = now;
            syncChannel.sendEntityPos(entity.id, newX, newY);
          }
        } else if (entity.type === 'map') {
          const gridSize = game.grid.size > 0 ? game.grid.size : (entity.mapData?.pixelsPerGrid || 70);
          let newX = interactionState.current.startEntityPos.x + dx;
          let newY = interactionState.current.startEntityPos.y + dy;
          if (!e.altKey && gridSize > 0) {
            newX = Math.round(newX / gridSize) * gridSize;
            newY = Math.round(newY / gridSize) * gridSize;
          }
          updateEntity(entity.id, { x: newX, y: newY }, false);
          const now = performance.now();
          if (now - interactionState.current.lastPosSyncTime >= 33) {
            interactionState.current.lastPosSyncTime = now;
            syncChannel.sendEntityPos(entity.id, newX, newY);
          }
        } else {
          const newX = interactionState.current.startEntityPos.x + dx;
          const newY = interactionState.current.startEntityPos.y + dy;
          updateEntity(entity.id, { x: newX, y: newY }, false);
          const now = performance.now();
          if (now - interactionState.current.lastPosSyncTime >= 33) {
            interactionState.current.lastPosSyncTime = now;
            syncChannel.sendEntityPos(entity.id, newX, newY);
          }
        }
      }
      return;
    }


    // 10. Cálculo de cursor dinámico cuando no se está arrastrando nada
    if (activeTool === 'select') {
      let newCursor = 'default';

      // Comprobar marco TV de jugadores
      if (showPlayerFrame && !isPlayerPreviewMode) {
        const pCam = game.playerCamera;
        const vp = game.playerViewport || { width: 1920, height: 1080 };
        const frameBounds = getPlayerFrameWorldBounds(pCam, vp, game.playerFrame);
        const { x: frameX, y: frameY, width: frameW, height: frameH } = frameBounds;

        const handleRad = Math.max(12 / camera.zoom, 14);
        const frameCorners = [
          { x: frameX, y: frameY, cursor: 'nwse-resize' },
          { x: frameX + frameW, y: frameY, cursor: 'nesw-resize' },
          { x: frameX + frameW, y: frameY + frameH, cursor: 'nwse-resize' },
          { x: frameX, y: frameY + frameH, cursor: 'nesw-resize' }
        ];

        let hitHandle = false;
        for (const c of frameCorners) {
          if (Math.hypot(worldPos.x - c.x, worldPos.y - c.y) <= handleRad) {
            newCursor = c.cursor;
            hitHandle = true;
            break;
          }
        }

        if (!hitHandle) {
          const midX = frameX + frameW / 2;
          const midY = frameY + frameH / 2;
          const sideHandles = [
            { x: midX, y: frameY, cursor: 'ns-resize' },
            { x: midX, y: frameY + frameH, cursor: 'ns-resize' },
            { x: frameX, y: midY, cursor: 'ew-resize' },
            { x: frameX + frameW, y: midY, cursor: 'ew-resize' }
          ];
          for (const sh of sideHandles) {
            if (Math.hypot(worldPos.x - sh.x, worldPos.y - sh.y) <= handleRad + 2) {
              newCursor = sh.cursor;
              hitHandle = true;
              break;
            }
          }
        }

        if (!hitHandle) {
          const hitBadge =
            worldPos.x >= frameX + 8 &&
            worldPos.x <= frameX + 54 &&
            worldPos.y >= frameY + 4 &&
            worldPos.y <= frameY + 26;

          const nearLeft = Math.abs(worldPos.x - frameX) <= 10 / camera.zoom && worldPos.y >= frameY && worldPos.y <= frameY + frameH;
          const nearRight = Math.abs(worldPos.x - (frameX + frameW)) <= 10 / camera.zoom && worldPos.y >= frameY && worldPos.y <= frameY + frameH;
          const nearTop = Math.abs(worldPos.y - frameY) <= 10 / camera.zoom && worldPos.x >= frameX && worldPos.x <= frameX + frameW;
          const nearBottom = Math.abs(worldPos.y - (frameY + frameH)) <= 10 / camera.zoom && worldPos.x >= frameX && worldPos.x <= frameX + frameW;

          if (hitBadge || nearLeft || nearRight || nearTop || nearBottom) {
            newCursor = 'move';
          }
        }
      }

      // Comprobar Gizmo de entidad seleccionada (incluyendo puertas)
      const selectedEntity = game.entities.find((ent) => selectedEntityIds.includes(ent.id) && !ent.locked);

      if (newCursor === 'default' && selectedEntity && selectedEntity.type !== 'wall') {
        const handleHitRadius = 12 / camera.zoom;

        const localBounds = rendererRef.current?.gizmoLayer
          ? rendererRef.current.gizmoLayer.getEntityLocalBounds(selectedEntity)
          : { offsetX: -35, offsetY: -35, width: 70, height: 70 };
        const bW = localBounds.width;
        const bH = localBounds.height;
        const offX = localBounds.offsetX;
        const offY = localBounds.offsetY;

        const parentMap = selectedEntity.mapId ? game.entities.find((m) => m.id === selectedEntity.mapId) : undefined;
        const worldCenter = parentMap
          ? localToWorld(
              { x: selectedEntity.x, y: selectedEntity.y },
              { x: parentMap.x, y: parentMap.y },
              parentMap.rotation,
              parentMap.scaleX,
              parentMap.scaleY
            )
          : { x: selectedEntity.x, y: selectedEntity.y };
        const worldRotation = parentMap ? selectedEntity.rotation + parentMap.rotation : selectedEntity.rotation;

        const cosR = Math.cos(worldRotation);
        const sinR = Math.sin(worldRotation);

        const localToWorldPos = (lx: number, ly: number) => {
          const scaledX = lx * selectedEntity.scaleX;
          const scaledY = ly * selectedEntity.scaleY;
          return {
            x: worldCenter.x + (scaledX * cosR - scaledY * sinR),
            y: worldCenter.y + (scaledX * sinR + scaledY * cosR)
          };
        };

        const rotDistLocal = 26 / (camera.zoom * Math.abs(selectedEntity.scaleY || 1));
        const rotWorld = localToWorldPos(offX + bW / 2, offY - rotDistLocal);
        const rotHitRadius = Math.max(16, 18 / camera.zoom);
        if (Math.hypot(worldPos.x - rotWorld.x, worldPos.y - rotWorld.y) <= rotHitRadius) {
          newCursor = 'rotate';
        } else {
          const corners = [
            { x: offX, y: offY, cursor: 'nwse-resize' },
            { x: offX + bW, y: offY, cursor: 'nesw-resize' },
            { x: offX + bW, y: offY + bH, cursor: 'nwse-resize' },
            { x: offX, y: offY + bH, cursor: 'nesw-resize' }
          ];
          for (const c of corners) {
            const cw = localToWorldPos(c.x, c.y);
            if (Math.hypot(worldPos.x - cw.x, worldPos.y - cw.y) <= handleHitRadius) {
              newCursor = c.cursor;
              break;
            }
          }
        }
      }

      setHoverCursor(newCursor);
    }

    // Detección de token con estados bajo el cursor para la tarjeta flotante (máster y jugadores)
    if (!isDragging && e.buttons === 0) {
      const isPlayerView = !isMaster || isPlayerPreviewMode;
      const hovered = game.entities.find((ent) => {
        if (ent.type !== 'token') return false;
        if (isPlayerView && ent.visibleToPlayers === false) return false;
        const liveBounds = rendererRef.current?.tokensLayer?.getTokenLiveBounds(ent.id);
        if (isPlayerView && liveBounds && !liveBounds.visible) return false;
        const statuses = (Array.isArray(ent.statuses) ? ent.statuses : []).filter(
          (st) => !isPlayerView || st.visibleToPlayers !== false
        );
        if (statuses.length === 0) return false;

        let baseRadius = 35;
        if (rendererRef.current?.gizmoLayer) {
          const lb = rendererRef.current.gizmoLayer.getEntityLocalBounds(ent);
          if (lb) baseRadius = Math.max(lb.width, lb.height) / 2;
        } else if (rendererRef.current?.tokensLayer) {
          const tb = rendererRef.current.tokensLayer.getEntityBounds(ent.id);
          if (tb) baseRadius = tb.radius;
        }
        const effectiveRadius = Math.max(25, baseRadius * Math.max(Math.abs(ent.scaleX), Math.abs(ent.scaleY)));
        return Math.hypot(worldPos.x - ent.x, worldPos.y - ent.y) <= effectiveRadius;
      });

      if (hovered) {
        setHoveredStatusToken({ entity: hovered, screenX: localMouse.x, screenY: localMouse.y });
      } else {
        setHoveredStatusToken(null);
      }
    } else if (hoveredStatusToken) {
      setHoveredStatusToken(null);
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (activeTool === 'coneAttack' && coneDragRef.current) {
      const drag = coneDragRef.current;
      coneDragRef.current = null;
      rendererRef.current?.updateConePreview(null);
      const gridSize = game.grid.size || 70;
      const ui = useUIStore.getState();
      const presetMeta = getConePresetMeta(ui.conePreset);

      const ev = launchConeAttack({
        origin: drag.origin,
        directionDeg: drag.directionDeg,
        lengthSquares: drag.lengthSquares,
        angleDeg: ui.coneAngleDeg,
        preset: ui.conePreset,
        gridSize
      });

      let createdZoneId: string | null = null;
      if (ui.coneLeaveZone) {
        const zoneEnt = createEffectZoneEntity({
          shape: 'cone',
          x: drag.origin.x,
          y: drag.origin.y,
          lengthSquares: drag.lengthSquares,
          angleDeg: ui.coneAngleDeg,
          directionDeg: drag.directionDeg,
          color: presetMeta.color,
          label: presetMeta.label,
          visibleToPlayers: true,
          suggestedStatus: presetMeta.suggestedStatus
        });
        useGameStore.getState().addEntity(zoneEnt);
        createdZoneId = zoneEnt.id;
      }

      setActiveTool('select');
      if (createdZoneId) {
        const zId = createdZoneId;
        window.setTimeout(() => {
          const uiNow = useUIStore.getState();
          uiNow.selectEntity(zId);
          uiNow.setActiveSidebarTab('properties');
        }, ev.durationMs);
      }
      return;
    }

    setIsDragging(false);
    try {
      if (capturedPointerRef.current) {
        const { element, pointerId } = capturedPointerRef.current;
        if (element && typeof element.hasPointerCapture === 'function' && element.hasPointerCapture(pointerId)) {
          element.releasePointerCapture(pointerId);
        }
      }
    } catch {
      // Ignorar defensivamente
    } finally {
      capturedPointerRef.current = null;
    }
    try {
      if (e.currentTarget && typeof e.currentTarget.hasPointerCapture === 'function' && e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignorar
    }

    if (!isMaster) {
      interactionState.current.isPanning = false;
      return;
    }

    const { width, height } = getCanvasDimensions();
    const camera = getCamera();
    const localMouse = getLocalPointer(e);
    const worldPos = screenToWorld(localMouse, camera, width, height);

    // Finalizar arrastre de marco TV
    if (interactionState.current.isDraggingPlayerFrame || interactionState.current.isTransformingPlayerFrame) {
      syncChannel.sendCamera(game.playerCamera);
      interactionState.current.isDraggingPlayerFrame = false;
      interactionState.current.isTransformingPlayerFrame = null;
    }

    // Finalizar área de revelado u ocultación de niebla
    if ((activeTool === 'fogReveal' || activeTool === 'fogHide') && fogDragRect) {
      const x1 = Math.min(fogDragRect.start.x, worldPos.x);
      const y1 = Math.min(fogDragRect.start.y, worldPos.y);
      const w = Math.abs(worldPos.x - fogDragRect.start.x);
      const h = Math.abs(worldPos.y - fogDragRect.start.y);

      if (w > 5 && h > 5) {
        const rect = { x: x1, y: y1, width: w, height: h };
        if (activeTool === 'fogReveal') revealFogRect(rect);
        else hideFogRect(rect);
      }
      setFogDragRect(null);
    }

    // Finalizar dibujo de pared al soltar el ratón
    if (interactionState.current.isDrawingWall && interactionState.current.wallStartPoint) {
      const startPt = interactionState.current.wallStartPoint;
      interactionState.current.isDrawingWall = false;
      interactionState.current.wallStartPoint = null;
      setDraftWallPoints([]);

      let rawEnd = worldPos;

      // Restricción con Shift
      if (e.shiftKey) {
        const dx = rawEnd.x - startPt.x;
        const dy = rawEnd.y - startPt.y;
        if (wallDrawMode === 'rectangle') {
          const side = Math.max(Math.abs(dx), Math.abs(dy));
          rawEnd = {
            x: startPt.x + Math.sign(dx || 1) * side,
            y: startPt.y + Math.sign(dy || 1) * side
          };
        } else {
          const angle = Math.atan2(dy, dx);
          const snappedAngle = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
          const dist = Math.hypot(dx, dy);
          rawEnd = {
            x: startPt.x + Math.cos(snappedAngle) * dist,
            y: startPt.y + Math.sin(snappedAngle) * dist
          };
        }
      }

      // Imán a extremos de paredes existentes (a menos de 10px en pantalla)
      const snapDist = 10 / camera.zoom;
      const magnetPt = findMagnetSnapPoint(rawEnd, game.entities, snapDist);
      const endPt = magnetPt || rawEnd;

      // Comprobar distancia mínima de arrastre
      const dragDist = Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y);
      if (dragDist >= 5) {
        let wallPoints: Point2D[] = [];
        let isClosed = false;

        if (wallDrawMode === 'rectangle') {
          const p1 = startPt;
          const p2 = { x: endPt.x, y: startPt.y };
          const p3 = endPt;
          const p4 = { x: startPt.x, y: endPt.y };
          wallPoints = [p1, p2, p3, p4];
          isClosed = true;
        } else {
          wallPoints = [startPt, endPt];
          isClosed = false;
        }

        // Vincular al mapa que tenga debajo
        const firstPt = wallPoints[0];
        const maps = game.entities.filter((ent) => ent.type === 'map');
        const containingMap = maps.find((m) => {
          const mW = (m.mapData?.gridWidth ?? 10) * (m.mapData?.pixelsPerGrid ?? 70) * m.scaleX;
          const mH = (m.mapData?.gridHeight ?? 10) * (m.mapData?.pixelsPerGrid ?? 70) * m.scaleY;
          return firstPt.x >= m.x && firstPt.x <= m.x + mW && firstPt.y >= m.y && firstPt.y <= m.y + mH;
        });

        let finalPoints = wallPoints;
        let mapId: string | undefined = undefined;

        if (containingMap) {
          mapId = containingMap.id;
          const mapPos = { x: containingMap.x, y: containingMap.y };
          finalPoints = wallPoints.map((p) =>
            worldToLocal(p, mapPos, containingMap.rotation, containingMap.scaleX, containingMap.scaleY)
          );
        }

        const wallId = `wall_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
        const wallEntity: Entity = {
          id: wallId,
          type: 'wall',
          name: `Pared ${game.entities.filter((ent) => ent.type === 'wall').length + 1}`,
          x: containingMap ? containingMap.x : 0,
          y: containingMap ? containingMap.y : 0,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          zIndex: 50,
          visibleToPlayers: false,
          locked: false,
          points: finalPoints,
          closed: isClosed,
          mapId
        };

        addEntity(wallEntity);
        createdWallIdsRef.current.push(wallId);
        selectEntity(wallEntity.id);
      }
      return;
    }

    // Finalizar selección por caja (Shift + arrastrar)
    if (interactionState.current.isMarqueeSelecting && interactionState.current.marqueeStart) {
      const endPt = interactionState.current.marqueeCurrent || interactionState.current.marqueeStart;
      const boxIds = selectEntitiesInMarquee(game.entities, interactionState.current.marqueeStart, endPt);
      if (boxIds.length > 0) {
        const existingValid = selectedEntityIds.filter((id) => {
          const ent = game.entities.find((item) => item.id === id);
          return ent && !ent.locked && ent.type !== 'map' && ent.type !== 'wall';
        });
        const merged = Array.from(new Set([...existingValid, ...boxIds]));
        setSelectedEntityIds(merged);
      }
      interactionState.current.isMarqueeSelecting = false;
      interactionState.current.marqueeStart = null;
      interactionState.current.marqueeCurrent = null;
      setMarqueeRect(null);
      return;
    }

    // Si estábamos arrastrando entidades (grupo o individual) y snapToGrid está activo, ajustar al soltar
    if (interactionState.current.isDraggingEntity && interactionState.current.dragEntityId) {
      if (interactionState.current.dragGroupInitial.length > 1) {
        if (interactionState.current.hasDraggedEntity) {
          const leader = game.entities.find((ent) => ent.id === interactionState.current.dragEntityId);
          const leaderInit = interactionState.current.dragGroupInitial.find(
            (g) => g.id === interactionState.current.dragEntityId
          );
          if (leader && leaderInit) {
            const dx = leader.x - leaderInit.x;
            const dy = leader.y - leaderInit.y;
            const finalPositions = computeGroupDragPositions(
              interactionState.current.dragGroupInitial,
              interactionState.current.dragEntityId,
              dx,
              dy,
              {
                applySnap: true,
                snapToGrid: game.grid.snapToGrid,
                gridSize: game.grid.size || 70,
                altKey: e.altKey,
                wallsBlockMovement: Boolean(game.grid.wallsBlockMovement),
                allEntities: game.entities
              }
            );
            // Un único paso en el historial (Ctrl+Z) revierte todo el grupo a su posición original
            updateEntitiesBatch(
              finalPositions.map((p) => ({ id: p.id, partial: { x: p.x, y: p.y } })),
              true,
              interactionState.current.dragHistoryEntities ?? undefined
            );
            syncChannel.sendEntitiesPos(finalPositions);
          }
        } else if (interactionState.current.pendingSingleSelectId) {
          // Clic simple sin arrastrar sobre un miembro del grupo: seleccionar solo esa entidad
          selectEntity(interactionState.current.pendingSingleSelectId, false);
        }
      } else {
        const entity = game.entities.find((ent) => ent.id === interactionState.current.dragEntityId);
        if (entity && interactionState.current.hasDraggedEntity) {
          let finalX = entity.x;
          let finalY = entity.y;

          if (entity.type === 'door' && entity.door) {
            // Imán a extremos de paredes (< 10 px en pantalla) al soltar salvo con Alt
            const snapped = snapDoorMovement(entity, entity.x, entity.y, game.entities, camera.zoom, e.altKey);
            finalX = snapped.x;
            finalY = snapped.y;
            if (snapped.x === entity.x && snapped.y === entity.y && game.grid.snapToGrid && !e.altKey) {
              const parentMap = entity.mapId ? game.entities.find((m) => m.id === entity.mapId) : undefined;
              const gridSize = parentMap?.mapData?.pixelsPerGrid ?? (game.grid.size > 0 ? game.grid.size : 70);
              const halfGrid = gridSize / 2;
              finalX = Math.round(entity.x / halfGrid) * halfGrid;
              finalY = Math.round(entity.y / halfGrid) * halfGrid;
            }
            const { p1, p2 } = recalculateDoorEndpoints(finalX, finalY, entity.rotation, entity.door.length ?? 70, entity.door.isHingeInverted);
            updateEntitiesBatch(
              [{ id: entity.id, partial: { x: finalX, y: finalY, scaleX: 1, scaleY: 1, door: { ...entity.door, p1, p2 } } }],
              true,
              interactionState.current.dragHistoryEntities ?? undefined
            );
          } else if (entity.type === 'map') {
            const gridSize = game.grid.size > 0 ? game.grid.size : (entity.mapData?.pixelsPerGrid || 70);
            if (!e.altKey && gridSize > 0) {
              finalX = Math.round(entity.x / gridSize) * gridSize;
              finalY = Math.round(entity.y / gridSize) * gridSize;
            }
            updateEntitiesBatch(
              [{ id: entity.id, partial: { x: finalX, y: finalY } }],
              true,
              interactionState.current.dragHistoryEntities ?? undefined
            );
          } else {
            const entitySnap = getDefaultSnapToGrid(entity);
            const shouldSnap = game.grid.snapToGrid && entitySnap && !e.altKey;

            if (shouldSnap && game.grid.size > 0) {
              const halfGrid = game.grid.size / 2;
              const snapped = snapPointToGrid({ x: entity.x - halfGrid, y: entity.y - halfGrid }, game.grid.size);
              finalX = snapped.x + halfGrid;
              finalY = snapped.y + halfGrid;
            }

            if (game.grid.wallsBlockMovement && interactionState.current.startEntityPos && entity.type === 'token') {
              if (isMovementBlockedByWall(interactionState.current.startEntityPos, { x: finalX, y: finalY }, game.entities)) {
                finalX = interactionState.current.startEntityPos.x;
                finalY = interactionState.current.startEntityPos.y;
              }
            }

            updateEntitiesBatch(
              [{ id: entity.id, partial: { x: finalX, y: finalY } }],
              true,
              interactionState.current.dragHistoryEntities ?? undefined
            );
          }
        }
      }
    }

    // Si estábamos arrastrando un nodo de pared, registrar en historial al soltar
    if (interactionState.current.isDraggingWallNode && interactionState.current.dragWallEntityId) {
      const wall = game.entities.find((ent) => ent.id === interactionState.current.dragWallEntityId);
      if (wall && wall.points) {
        updateEntity(wall.id, { points: [...wall.points] }, true);
      }
    }

    // Si estábamos transformando (rotación o escalado), registrar cambio definitivo en historial
    if (interactionState.current.isTransforming && interactionState.current.dragEntityId) {
      const entity = game.entities.find((ent) => ent.id === interactionState.current.dragEntityId);
      if (entity) {
        if (entity.type === 'door' && entity.door) {
          const { p1, p2 } = recalculateDoorEndpoints(entity.x, entity.y, entity.rotation, entity.door.length ?? 70, entity.door.isHingeInverted);
          updateEntity(entity.id, { rotation: entity.rotation, scaleX: 1, scaleY: 1, door: { ...entity.door, p1, p2 } }, true);
        } else if (interactionState.current.isTransforming === 'rotate') {
          updateEntity(entity.id, { rotation: entity.rotation }, true);
        } else if (interactionState.current.isTransforming === 'scale') {
          updateEntity(entity.id, { scaleX: entity.scaleX, scaleY: entity.scaleY }, true);
        }
      }
    }

    if (activeTool === 'ruler') {
      endRulerMeasure();
    }

    const wasDraggingEntity = interactionState.current.isDraggingEntity;

    interactionState.current.isPanning = false;
    interactionState.current.isDraggingEntity = false;
    interactionState.current.isTransforming = null;
    interactionState.current.isDraggingWallNode = false;
    interactionState.current.dragWallEntityId = null;
    interactionState.current.dragWallNodeIndex = -1;
    interactionState.current.dragEntityId = null;
    interactionState.current.dragGroupInitial = [];
    interactionState.current.dragHistoryEntities = null;
    interactionState.current.pendingSingleSelectId = null;
    interactionState.current.hasDraggedEntity = false;

    if (wasDraggingEntity) {
      syncChannel.setDraggingActive(false);
      const currentFullState = useGameStore.getState().game;
      syncChannel.sendState(currentFullState, true);
      cloudGameSync.flushAutoSave();

      // Computar e integrar memoria de niebla explorada ahora que terminó el arrastre
      const vis = visionManager.getTokensVisibility(currentFullState.entities, currentFullState.grid.size || 70);
      if (vis.length > 0) {
        const store = useGameStore.getState();
        const next = unionExplored(store.game.fog.explored ?? [], vis.map((v) => v.polygon));
        store.setFogExplored(next);
      }
    }
  };

  // 6. Soltar asset o efecto desde la biblioteca al tablero (Drag & Drop)
  const handleDragOver = (e: React.DragEvent) => {
    if (!isMaster) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDrop = async (e: React.DragEvent) => {
    if (!isMaster) return;
    e.preventDefault();

    // Comprobar si se soltó una plantilla de "Personajes del grupo"
    const pjTemplateData = e.dataTransfer.getData('application/vtt-player-character');
    if (pjTemplateData) {
      try {
        const tpl = JSON.parse(pjTemplateData) as PlayerCharacterTemplate;
        const { width, height } = getCanvasDimensions();
        const camera = getCamera();
        const localMouse = getLocalPointer(e);
        let worldPos = screenToWorld(localMouse, camera, width, height);
        const currentGridSize = game.grid.size || 70;
        const newPj = await placePlayerCharacterTemplateOnBoard(tpl, worldPos, {
          gridSize: currentGridSize,
          snapToGridCellCenter: Boolean(game.grid.snapToGrid)
        });
        addEntity(newPj);
        selectEntity(newPj.id);
        return;
      } catch (err) {
        console.error('Error al soltar plantilla de PJ en el tablero:', err);
      }
    }

    // Comprobar si se soltó un efecto animado
    const effectData = e.dataTransfer.getData('application/vtt-effect');
    if (effectData) {
      try {
        const item = JSON.parse(effectData);
        const { width, height } = getCanvasDimensions();
        const camera = getCamera();
        const localMouse = getLocalPointer(e);
        let worldPos = screenToWorld(localMouse, camera, width, height);

        const currentGridSize = game.grid.size || 70;
        if (game.grid.snapToGrid && currentGridSize > 0) {
          worldPos = snapPointToGrid(worldPos, currentGridSize);
        }

        let effectScale = item.scale || 1;
        if (item.assetId) {
          const asset = await getAsset(item.assetId);
          if (asset) {
            let w = asset.width;
            let h = asset.height;
            if ((!w || !h) && asset.blob) {
              try {
                const dims = await getMediaDimensions(asset.blob);
                if (dims && dims.width > 0 && dims.height > 0) {
                  w = dims.width;
                  h = dims.height;
                  asset.width = w;
                  await persistAssetDimensions(asset.id, w, h);
                }
              } catch (dimErr) {
                console.warn('Error calculando dimensiones al soltar efecto:', dimErr);
              }
            }
            const maxDim = Math.max(w || 0, h || 0);
            if (maxDim > 0) {
              effectScale = parseFloat((currentGridSize / maxDim).toFixed(3));
            }
          }
        }

        const newEffectEntity: Entity = {
          id: `effect_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          type: 'effect',
          name: item.name || 'Efecto',
          assetId: item.assetId,
          x: worldPos.x,
          y: worldPos.y,
          rotation: 0,
          scaleX: effectScale,
          scaleY: effectScale,
          zIndex: 25,
          visibleToPlayers: true,
          locked: false,
          effect: {
            preset: item.preset || 'custom',
            category: item.category,
            color: item.color || '#ff9a3c',
            intensity: item.intensity ?? 80,
            speed: item.speed ?? 1.0,
            emitsLight: !!item.emitsLight,
            baseLightRadius: item.baseLightRadius ?? 3
          },
          light: item.emitsLight
            ? {
                color: item.color || '#ff9a3c',
                intensity: item.intensity ?? 80,
                brightRadiusInSquares: (item.baseLightRadius ?? 3) * effectScale,
                dimRadiusInSquares: 2 * effectScale,
                edgeHardness: 0.5,
                flicker:
                  item.flicker ??
                  (item.preset === 'torch' ||
                    item.preset === 'campfire' ||
                    item.preset === 'brazier' ||
                    item.preset === 'candle' ||
                    (item.preset || '').startsWith('fire'))
              }
            : undefined
        };

        addEntity(newEffectEntity);
        selectEntity(newEffectEntity.id);
        return;
      } catch (err) {
        console.error('Error al soltar efecto en el tablero:', err);
      }
    }

    const data = e.dataTransfer.getData('application/vtt-asset');
    if (!data) return;

    try {
      const asset = JSON.parse(data);
      const { width, height } = getCanvasDimensions();
      const camera = getCamera();
      const localMouse = getLocalPointer(e);
      let worldPos = screenToWorld(localMouse, camera, width, height);

      if (game.grid.snapToGrid && game.grid.size > 0) {
        worldPos = snapPointToGrid(worldPos, game.grid.size);
      }

      const entityType = asset.type === 'map' ? 'map' : 'token';
      const currentGridSize = game.grid.size || 70;

      let scale = 1;
      let finalX = worldPos.x;
      let finalY = worldPos.y;

      if (entityType === 'map') {
        const existingMaps = game.entities.filter((e) => e.type === 'map');
        const ppg = asset.mapData?.pixelsPerGrid || (asset.width ? asset.width / 10 : 70);
        scale = existingMaps.length === 0 ? 1 : currentGridSize / ppg;
        if (currentGridSize > 0) {
          finalX = Math.round(finalX / currentGridSize) * currentGridSize;
          finalY = Math.round(finalY / currentGridSize) * currentGridSize;
        }
      } else {
        let assetW = asset.width;
        let assetH = asset.height;
        if ((!assetW || !assetH) && asset.blob) {
          const dims = await getMediaDimensions(asset.blob);
          if (dims) {
            assetW = dims.width;
            assetH = dims.height;
            persistAssetDimensions(asset.id, dims.width, dims.height);
          }
        }
        const maxDim = Math.max(assetW || 70, assetH || 70);
        scale = maxDim > 0 ? currentGridSize / maxDim : 1;
        const halfGrid = currentGridSize / 2;
        finalX = Math.floor(worldPos.x / currentGridSize) * currentGridSize + halfGrid;
        finalY = Math.floor(worldPos.y / currentGridSize) * currentGridSize + halfGrid;
      }

      const newEntity: Entity = {
        id: `entity_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        type: entityType,
        name: entityType === 'token' ? cleanTokenName(asset.name) : asset.name,
        assetId: asset.id,
        x: finalX,
        y: finalY,
        rotation: 0,
        scaleX: scale,
        scaleY: scale,
        zIndex: entityType === 'map' ? 0 : 10,
        visibleToPlayers: entityType === 'map',
        locked: false,
        mapData: asset.mapData,
        side: entityType === 'token' ? 'neutral' : undefined,
        vision: entityType === 'token' ? { active: false, brightRangeInSquares: 6, dimRangeInSquares: 2, hardness: 0.5, illuminates: true } : undefined,
        statuses: []
      };

      addEntity(newEntity);
      selectEntity(newEntity.id);

      // Si el token soltado desde la Biblioteca coincide con una criatura del bestiario, sugerir vinculación
      if (isMaster && entityType === 'token') {
        loadBestiary()
          .then((res) => {
            const match = findBestiaryMatchForTokenName(newEntity.name, res.monsters);
            if (match) {
              useUIStore.getState().setDtpBestiaryPrompt({
                entityId: newEntity.id,
                entityName: newEntity.name,
                monster: match
              });
            }
          })
          .catch(() => {});
      }
    } catch (err) {
      console.error('Error al soltar asset en el tablero:', err);
    }
  };

  // Doble clic: finaliza bola de nieve o abre/cierra puertas (o alterna candado si se presiona Alt)
  const handleDoubleClick = (e: React.MouseEvent) => {
    if (!isMaster) return;
    if (activeTool === 'snowballPath') {
      e.preventDefault();
      finishDraftSnowball();
      return;
    }
    const { width, height } = getCanvasDimensions();
    const camera = getCamera();
    const localMouse = getLocalPointer(e);
    const worldPos = screenToWorld(localMouse, camera, width, height);

    const doorEntities = game.entities.filter((ent) => ent.type === 'door' && ent.door);
    for (const ent of doorEntities) {
      const door = ent.door!;
      const parentMap = ent.mapId ? game.entities.find((m) => m.id === ent.mapId) : undefined;
      const transformPoint = (p: Point2D): Point2D => {
        if (parentMap) {
          return localToWorld(p, { x: parentMap.x, y: parentMap.y }, parentMap.rotation, parentMap.scaleX, parentMap.scaleY);
        }
        return p;
      };

      const p1 = transformPoint(door.p1);
      const p2 = transformPoint(door.p2);

      // 1. Distancia al vano de la puerta (p1 - p2)
      let hit = false;
      const l2 = (p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2;
      if (l2 > 0) {
        let t = ((worldPos.x - p1.x) * (p2.x - p1.x) + (worldPos.y - p1.y) * (p2.y - p1.y)) / l2;
        t = Math.max(0, Math.min(1, t));
        const projX = p1.x + t * (p2.x - p1.x);
        const projY = p1.y + t * (p2.y - p1.y);
        hit = Math.hypot(worldPos.x - projX, worldPos.y - projY) <= Math.max(22 / camera.zoom, 22);
      }

      // 2. Si la puerta está abierta, comprobar también la hoja abierta
      if (!hit && door.isOpen) {
        const length = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const baseAngle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
        const currentAngle = baseAngle + (door.openAngle ?? Math.PI / 2);
        const leafEnd = {
          x: p1.x + Math.cos(currentAngle) * length,
          y: p1.y + Math.sin(currentAngle) * length
        };
        const leafL2 = (leafEnd.x - p1.x) ** 2 + (leafEnd.y - p1.y) ** 2;
        if (leafL2 > 0) {
          let t = ((worldPos.x - p1.x) * (leafEnd.x - p1.x) + (worldPos.y - p1.y) * (leafEnd.y - p1.y)) / leafL2;
          t = Math.max(0, Math.min(1, t));
          const projX = p1.x + t * (leafEnd.x - p1.x);
          const projY = p1.y + t * (leafEnd.y - p1.y);
          hit = Math.hypot(worldPos.x - projX, worldPos.y - projY) <= Math.max(22 / camera.zoom, 22);
        }
      }

      if (hit) {
        if (e.altKey) {
          setDoorLocked(ent.id, !door.isLocked);
        } else if (!door.isLocked) {
          toggleDoor(ent.id);
        }
        selectEntity(ent.id);
        return;
      }
    }

    // Si no se hizo doble clic en una puerta, en modo selección abrir vista ampliada de token/objeto/efecto
    if (activeTool === 'select' && !isPlayerPreviewMode) {
      const hitEntity = findEntityAtPosition(game.entities, worldPos, camera.zoom, (ent) => {
        const bounds = rendererRef.current?.gizmoLayer?.getEntityLocalBounds(ent);
        return bounds ? { width: bounds.width, height: bounds.height } : null;
      });
      if (
        hitEntity &&
        hitEntity.assetId &&
        (hitEntity.type === 'token' || hitEntity.type === 'object' || hitEntity.type === 'effect')
      ) {
        selectEntity(hitEntity.id);
        openTokenSpotlight(hitEntity.id);
      }
    }
  };

  // Determinar cursor CSS dinámico
  let activeCursor = 'default';
  let cursorStyle: React.CSSProperties = {};
  if (!isMaster) {
    activeCursor = interactionState.current.isPanning ? 'cursor-grabbing' : 'cursor-grab';
  } else if (isSpacePressed || interactionState.current.isPanning) {
    activeCursor = 'cursor-grab active:cursor-grabbing';
  } else if (interactionState.current.isTransforming === 'rotate' || hoverCursor === 'rotate') {
    activeCursor = '';
    cursorStyle = { cursor: ROTATE_CURSOR };
  } else if (
    (isMaster && !isPlayerPreviewMode && (dtpTargetingAttackerId || attackAnimTargeting)) ||
    activeTool === 'wall' ||
    activeTool === 'door' ||
    activeTool === 'light' ||
    activeTool === 'ruler' ||
    activeTool === 'fogReveal' ||
    activeTool === 'fogHide' ||
    activeTool === 'snowballPath'
  ) {
    activeCursor = 'cursor-crosshair';
  } else if (hoverCursor !== 'default') {
    activeCursor = `cursor-${hoverCursor}`;
  }

  const handleContextMenu = (e: React.MouseEvent) => {
    if (!isMaster || isPlayerPreviewMode) return;
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const localMouse = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const camera = getCamera();
    const worldPos = screenToWorld(localMouse, camera, canvasDimensions.width, canvasDimensions.height);

    const hitEntity = findEntityAtPosition(
      game.entities,
      worldPos,
      camera.zoom,
      (ent) => {
        if (rendererRef.current?.gizmoLayer) {
          return rendererRef.current.gizmoLayer.getEntityLocalBounds(ent);
        }
        if (rendererRef.current?.tokensLayer) {
          const tb = rendererRef.current.tokensLayer.getEntityBounds(ent.id);
          if (tb) return { width: tb.radius * 2, height: tb.radius * 2 };
        }
        return null;
      }
    );

    if (hitEntity && hitEntity.type === 'token') {
      e.preventDefault();
      selectEntity(hitEntity.id, false);
      setTokenContextMenu({
        tokenId: hitEntity.id,
        screenX: localMouse.x,
        screenY: localMouse.y
      });
    } else if (tokenContextMenu) {
      setTokenContextMenu(null);
    }
  };

  const handlePointerLeave = (e: React.PointerEvent) => {
    setHoveredStatusToken(null);
    // Si tenemos captura de puntero activa en el elemento, no cortar el arrastre al salir del área
    if (capturedPointerRef.current) return;
    handlePointerUp(e);
  };

  return (
    <div className="relative w-full h-full overflow-hidden select-none">
      <div
        ref={containerRef}
        className={`absolute inset-0 overflow-hidden ${activeCursor}`}
        style={cursorStyle}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      />
      {isMaster && !isPlayerPreviewMode && marqueeRect && (() => {
        const cam = getCamera();
        const p1 = worldToScreen(marqueeRect.start, cam, canvasDimensions.width, canvasDimensions.height);
        const p2 = worldToScreen(marqueeRect.current, cam, canvasDimensions.width, canvasDimensions.height);
        const left = Math.min(p1.x, p2.x);
        const top = Math.min(p1.y, p2.y);
        const w = Math.abs(p2.x - p1.x);
        const h = Math.abs(p2.y - p1.y);
        return (
          <div
            className="pointer-events-none absolute z-30 border-2 border-sky-400 bg-sky-500/20 rounded-xs"
            style={{ left, top, width: w, height: h }}
          />
        );
      })()}
      {isMaster && !isPlayerPreviewMode && attackAnimTargeting && (() => {
        const attackerEnt = game.entities.find((ent) => ent.id === attackAnimTargeting.attackerId);
        return (
          <div
            className="absolute top-3 left-1/2 -translate-x-1/2 z-40 bg-amber-950/95 border border-amber-400/75 text-amber-100 px-3.5 py-2 rounded-xl shadow-2xl backdrop-blur-md flex flex-wrap items-center gap-2 text-xs select-none"
            onPointerDown={(e) => e.stopPropagation()}
            data-testid="attack-anim-targeting-banner"
          >
            <Swords className="w-4 h-4 text-amber-400 animate-pulse shrink-0" />
            <span>
              Atacar con <strong className="text-white">{attackerEnt?.name || 'Token'}</strong>: haz clic en el objetivo
            </span>
            <select
              aria-label="Tipo de ataque rápido"
              value={attackAnimTargeting.type}
              onChange={(e) => updateAttackAnimTargeting({ type: e.target.value as AttackAnimationType })}
              className="bg-slate-900 border border-amber-500/50 rounded px-1.5 py-0.5 text-[11px] text-white cursor-pointer"
            >
              {ATTACK_ANIMATION_TYPES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.emoji} {t.label}
                </option>
              ))}
            </select>
            {attackAnimTargeting.type === 'spell' && (
              <select
                aria-label="Color de hechizo rápido"
                value={attackAnimTargeting.spellVariant}
                onChange={(e) => updateAttackAnimTargeting({ spellVariant: e.target.value as AttackSpellVariant })}
                className="bg-slate-900 border border-purple-500/60 rounded px-1.5 py-0.5 text-[11px] text-purple-100 cursor-pointer"
              >
                {ATTACK_SPELL_VARIANTS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.emoji} {v.label}
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label="Resultado del ataque rápido"
              value={attackAnimTargeting.outcome}
              onChange={(e) => updateAttackAnimTargeting({ outcome: e.target.value as AttackAnimationOutcome })}
              className="bg-slate-900 border border-amber-500/50 rounded px-1.5 py-0.5 text-[11px] text-white cursor-pointer"
            >
              <option value="hit">Impacto</option>
              <option value="crit">Crítico</option>
              <option value="miss">Fallo</option>
            </select>
            <button
              type="button"
              onClick={() => cancelAttackAnimTargeting()}
              className="px-2 py-0.5 rounded-full bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white text-[11px] font-semibold cursor-pointer"
            >
              Cancelar (Esc)
            </button>
          </div>
        );
      })()}
      {isMaster && !isPlayerPreviewMode && tokenContextMenu && (() => {
        const ctxToken = game.entities.find((ent) => ent.id === tokenContextMenu.tokenId && ent.type === 'token');
        if (!ctxToken) return null;
        const defaultType = inferAttackAnimationFromTable(ctxToken.dtp?.defaultAttackType);
        return (
          <div
            className="absolute z-50 bg-slate-900/95 border border-slate-700 rounded-xl shadow-2xl p-1.5 w-48 text-xs text-slate-100 backdrop-blur-md space-y-0.5"
            style={{
              left: Math.min(tokenContextMenu.screenX, Math.max(8, canvasDimensions.width - 204)),
              top: Math.min(tokenContextMenu.screenY, Math.max(8, canvasDimensions.height - 150))
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            data-testid="token-context-menu"
          >
            <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-800 truncate">
              {ctxToken.name}
            </div>
            <button
              type="button"
              onClick={() => {
                setTokenContextMenu(null);
                startAttackAnimTargeting(ctxToken.id, defaultType, 'hit', 'arcane');
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-amber-500/20 text-amber-200 hover:text-amber-100 font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Swords className="w-3.5 h-3.5 text-amber-400" />
              <span>Atacar a…</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTokenContextMenu(null);
                startDtpAttackTargeting(ctxToken.id);
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 text-slate-200 flex items-center gap-2 cursor-pointer"
            >
              <Swords className="w-3.5 h-3.5 text-emerald-400" />
              <span>Atacar en calculadora…</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTokenContextMenu(null);
                setEditingTokenStatusesId(ctxToken.id);
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 text-slate-200 flex items-center gap-2 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-sky-400" />
              <span>Estados…</span>
            </button>
          </div>
        );
      })()}
      {isMaster && !isPlayerPreviewMode && dtpTargetingAttackerId && (() => {
        const attackerEnt = game.entities.find((ent) => ent.id === dtpTargetingAttackerId);
        return (
          <div
            className="absolute top-3 left-1/2 -translate-x-1/2 z-40 bg-emerald-950/95 border border-emerald-400/70 text-emerald-100 px-4 py-2 rounded-full shadow-2xl backdrop-blur-md flex items-center gap-2.5 text-xs select-none"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <Swords className="w-4 h-4 text-emerald-400 animate-pulse" />
            <span>
              Ataque de <strong className="text-white">{attackerEnt?.name || 'Token'}</strong>: haz clic en el token objetivo
            </span>
            <button
              type="button"
              onClick={() => cancelDtpAttackTargeting()}
              className="px-2 py-0.5 rounded-full bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white text-[11px] font-semibold cursor-pointer"
            >
              Cancelar (Esc)
            </button>
          </div>
        );
      })()}
      {isMaster && !isPlayerPreviewMode && activeTool === 'select' && selectedEntityIds.length > 1 && (() => {
        const selectedGroup = game.entities.filter((ent) => selectedEntityIds.includes(ent.id));
        const allVisible = selectedGroup.every((ent) => ent.visibleToPlayers !== false);
        const allLocked = selectedGroup.every((ent) => Boolean(ent.locked));
        return (
          <div
            className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-slate-900/95 border border-sky-500/50 text-slate-100 px-3 py-1.5 rounded-full shadow-2xl backdrop-blur-md flex items-center gap-2 text-xs select-none"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <span className="font-semibold text-sky-300 px-1">
              {selectedEntityIds.length} seleccionados
            </span>
            <span className="h-3.5 w-px bg-slate-700" />
            <button
              type="button"
              onClick={() => {
                const nextVis = !allVisible;
                updateEntitiesBatch(
                  selectedEntityIds.map((id) => ({ id, partial: { visibleToPlayers: nextVis } })),
                  true
                );
              }}
              className="p-1 rounded hover:bg-slate-800 text-slate-200 transition-colors"
              title={allVisible ? 'Ocultar grupo a jugadores' : 'Mostrar grupo a jugadores'}
            >
              {allVisible ? <Eye className="w-3.5 h-3.5 text-emerald-400" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400" />}
            </button>
            <button
              type="button"
              onClick={() => {
                const nextLock = !allLocked;
                updateEntitiesBatch(
                  selectedEntityIds.map((id) => ({ id, partial: { locked: nextLock } })),
                  true
                );
              }}
              className="p-1 rounded hover:bg-slate-800 text-slate-200 transition-colors"
              title={allLocked ? 'Desbloquear grupo' : 'Bloquear grupo'}
            >
              {allLocked ? <Unlock className="w-3.5 h-3.5 text-amber-400" /> : <Lock className="w-3.5 h-3.5 text-slate-300" />}
            </button>
            <button
              type="button"
              onClick={() => {
                const deletable = selectedGroup.filter((ent) => !ent.locked).map((ent) => ent.id);
                if (deletable.length > 0) {
                  removeEntities(deletable);
                }
                clearSelection();
              }}
              className="p-1 rounded hover:bg-red-900/60 text-red-400 transition-colors"
              title="Eliminar seleccionados (Supr)"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => clearSelection()}
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white transition-colors"
              title="Quitar selección (Esc)"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })()}
      {isMaster && !isPlayerPreviewMode && activeTool === 'select' && selectedEntityIds.length === 1 && (
        <FastActionBar
          selectedEntityId={selectedEntityIds[0]}
          canvasWidth={canvasDimensions.width}
          canvasHeight={canvasDimensions.height}
          renderer={rendererRef.current}
          isDragging={isDragging}
        />
      )}
      {hoveredStatusToken && (() => {
        const isPlayerView = !isMaster || isPlayerPreviewMode;
        const visibleHoveredStatuses = (hoveredStatusToken.entity.statuses || []).filter(
          (st) => !isPlayerView || st.visibleToPlayers !== false
        );
        if (visibleHoveredStatuses.length === 0) return null;
        return (
          <div
            className="pointer-events-none absolute z-40 bg-slate-900/95 border border-red-500/40 rounded-lg p-3 shadow-2xl text-xs max-w-xs backdrop-blur-md animate-in fade-in zoom-in-95 duration-150 text-slate-200"
            style={{
              left: Math.min(hoveredStatusToken.screenX + 16, Math.max(10, canvasDimensions.width - 290)),
              top: Math.max(10, Math.min(hoveredStatusToken.screenY - 10, Math.max(10, canvasDimensions.height - 240)))
            }}
          >
            <div className="font-bold text-white text-sm mb-1.5 flex items-center justify-between border-b border-slate-700/60 pb-1">
              <span>{hoveredStatusToken.entity.name}</span>
              <span className="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded bg-red-950/80 text-red-300 border border-red-800/40">
                {visibleHoveredStatuses.length}{' '}
                {visibleHoveredStatuses.length === 1 ? 'estado' : 'estados'}
              </span>
            </div>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {visibleHoveredStatuses.map((st) => {
                const desc = DEFAULT_STATUS_DESCRIPTIONS[st.type] || 'Condición activa en la criatura.';
                const turnsText =
                  st.turnsRemaining !== null ? `${st.turnsRemaining} turnos` : 'Permanente / Indefinido (∞)';
                return (
                  <div key={st.id} className="bg-slate-800/70 rounded p-1.5 border border-slate-700/50">
                    <div className="flex items-center justify-between font-semibold text-red-300 text-xs">
                      <span>{st.type}</span>
                      <span className="text-[10px] text-amber-300/90 font-normal">
                        {turnsText}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-300 mt-0.5 leading-snug">
                      {desc}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}
      {isMaster && !isPlayerPreviewMode && throwImpactPrompt && (() => {
        const rect = containerRef.current?.getBoundingClientRect();
        const cw = rect?.width || window.innerWidth;
        const ch = rect?.height || window.innerHeight;
        const screenPt = worldToScreen(throwImpactPrompt, game.masterCamera, cw, ch);
        return (
          <ThrowImpactBar
            worldX={throwImpactPrompt.x}
            worldY={throwImpactPrompt.y}
            screenX={Math.max(150, Math.min(cw - 150, screenPt.x))}
            screenY={Math.max(70, Math.min(ch - 30, screenPt.y))}
            onClose={() => setThrowImpactPrompt(null)}
          />
        );
      })()}
      {isMaster && !isPlayerPreviewMode && activeTool === 'snowballPath' && (
        <div
          className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 bg-sky-950/95 border border-sky-400/60 text-sky-100 text-xs px-3.5 py-1.5 rounded-full shadow-lg backdrop-blur-xs flex items-center gap-2.5 select-none animate-in fade-in duration-150"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
          <span>
            Bola de nieve ({draftSnowballCount} {draftSnowballCount === 1 ? 'punto' : 'puntos'}) ·{' '}
            <strong className="text-white font-semibold">Clic</strong>: añadir ·{' '}
            <strong className="text-white font-semibold">Doble clic / Enter</strong>: lanzar ·{' '}
            <strong className="text-white font-semibold">Esc</strong>: cancelar
          </span>
          {draftSnowballCount >= 2 && (
            <button
              type="button"
              onClick={finishDraftSnowball}
              className="px-2 py-0.5 rounded-full bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-[11px] cursor-pointer"
            >
              Lanzar
            </button>
          )}
          <button
            type="button"
            onClick={cancelDraftSnowball}
            className="px-2 py-0.5 rounded-full bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white text-[11px] font-semibold cursor-pointer"
          >
            Cancelar
          </button>
        </div>
      )}
      {isMaster && !isPlayerPreviewMode && activeTool === 'wall' && (
        <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 z-30 bg-slate-900/90 border border-slate-700/80 text-slate-300 text-xs px-3.5 py-1.5 rounded-full shadow-lg backdrop-blur-xs flex items-center gap-2 select-none animate-in fade-in duration-150">
          <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
          <span>
            Arrastra para crear una pared · <strong className="text-white font-semibold">Shift</strong>: recta ·{' '}
            <strong className="text-white font-semibold">Cmd+Z</strong>: deshacer
          </span>
        </div>
      )}
    </div>
  );
};
