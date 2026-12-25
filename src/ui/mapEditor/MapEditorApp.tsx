import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  Eye,
  FilePlus2,
  FolderOpen,
  HardDrive,
  Layers,
  Loader2,
  Magnet,
  Map as MapIcon,
  Maximize2,
  Redo2,
  Search,
  Undo2
} from 'lucide-react';
import { useUIStore } from '../../stores/useUIStore';
import { useGameStore } from '../../stores/useGameStore';
import { getAsset, type EditorAssetRecord } from '../../db/dexie';
import type {
  EditorBaseImage,
  EditorFloorTileCell,
  EditorLayerVisibility,
  EditorLayerVisibilityKey,
  EditorLevelId,
  EditorLightSource,
  EditorMapRecord,
  EditorObjectInstance,
  EditorPathShape,
  EditorPortalShape,
  EditorRoofZone,
  EditorWallShape,
  FloorPatternShape
} from '../../types/mapEditor';
import type { EditorDirectoryHandleLike } from '../../modules/mapEditor/localAssetIndexer';
import { getEffectiveAssetToolType } from '../../modules/mapEditor/editorAssetSearch';
import {
  getTextureChangedUndoNotice,
  inferPortalKindFromAssetName,
  resolveAssetActivationAction,
  shouldApplyTextureToSelectedElement
} from '../../modules/mapEditor/editorAssetActivation';
import {
  EditorWheelMode,
  loadSavedWheelMode,
  saveWheelMode
} from '../../modules/mapEditor/canvasWheelNavigation';
import {
  installEditorPinchZoomGuard,
  isPageVisualViewportZoomed
} from '../../modules/mapEditor/editorPinchZoomGuard';
import {
  detectBlockedFoldersForEditor,
  EditorFolderStatusInfo,
  EditorMissingTextureFile
} from '../../modules/mapEditor/editorTextureHealth';
import {
  cloneEditorCaveData,
  cloneEditorMapDocument,
  createAndSaveEditorMap,
  deleteEditorMap,
  duplicateEditorMap,
  getEditorMap,
  listEditorMaps,
  saveEditorMap
} from '../../modules/mapEditor/editorMapStorage';
import { EditorHistoryStack } from '../../modules/mapEditor/editorHistory';
import { fillTerrainMap } from '../../modules/mapEditor/terrainBrushEngine';
import { DEFAULT_PATH_WIDTH_PX } from '../../modules/mapEditor/pathSplineEngine';
import { toggleShapeClosedState } from '../../modules/mapEditor/shapeEditingEngine';
import {
  DEFAULT_PORTAL_WIDTH_PX,
  DEFAULT_WALL_THICKNESS_PX,
  reprojectPortalsAfterWallEdit,
  splitWallAtPoint,
  syncWallsSolidSegmentsWithPortals,
  updatePortalProperties
} from '../../modules/mapEditor/wallAndPortalEngine';
import {
  rebuildCaveContoursAndSolids
} from '../../modules/mapEditor/caveEngine';
import { localEditorTextureLoader } from '../../modules/mapEditor/localEditorTextureLoader';
import {
  computeFirstStepsGuide,
  getLevelDefinition,
  getLevelForTool,
  loadFirstStepsDismissed,
  resolveLevelFromShortcutKey,
  saveFirstStepsDismissed
} from '../../modules/mapEditor/editorLevels';
import {
  DEFAULT_OBJECT_BRUSH_SETTINGS,
  deleteObjectsByIds,
  duplicateObjects,
  ObjectBrushSettings,
  type ObjectToneValues,
  resetObjectsTone,
  rotateObjectsAroundCenter,
  setObjectsScale,
  setObjectsTone
} from '../../modules/mapEditor/objectBrushEngine';
import {
  cropEditorMapToContent,
  resizeEditorMapBySides,
  ResizeSidesDelta
} from '../../modules/mapEditor/mapResizeEngine';
import {
  applyCalibrationToEditorMap,
  AutoGridDetectionResult,
  computeGridCalibrationFromDimensions,
  DEFAULT_WALL_WAND_SETTINGS,
  detectGridFromImageSource,
  formatGridDetectionLabel,
  GridCalibrationResult,
  nudgeBaseImageGridOffset,
  WallWandSettings
} from '../../modules/mapEditor/imageMapEngine';
import {
  clearAllElementsInGroup,
  deleteUniversalElementFromMap,
  EditorElementGroupKey,
  UniversalElementRef
} from '../../modules/mapEditor/editorElementsEngine';
import { EditorLevelRail } from './EditorLevelRail';
import { LocalAssetExplorer } from './LocalAssetExplorer';
import {
  buildWallsFromObjectAlpha,
  readLocalObjectImageRgba
} from '../../modules/mapEditor/objectAutoWallEngine';
import {
  createEmptyFloorBrushData
} from '../../modules/mapEditor/floorBrushEngine';
import {
  DEFAULT_LAYER_VISIBILITY,
  deleteRoofZoneById,
  toggleLayerVisibility,
  updateRoofZoneProperties
} from '../../modules/mapEditor/roofAndLayersEngine';
import {
  deleteLightById,
  updateLightProperties
} from '../../modules/mapEditor/lightEngine';
import {
  cloneLiquidData,
  createEmptyLiquidData
} from '../../modules/mapEditor/liquidEngine';
import {
  CaveBrushSettings,
  FloorBrushSettings,
  FloorPatternDraftSettings,
  LightDraftSettings,
  LiquidBrushSettings,
  MapEditorCanvas,
  MapEditorToolId,
  PathDraftSettings,
  PortalDraftSettings,
  RoofDraftSettings,
  TerrainBrushSettings,
  WallDraftSettings
} from './MapEditorCanvas';
import { MapEditorToolsPanel } from './MapEditorToolsPanel';
import { MapSizeModal, MyEditorMapsModal, NewEditorMapModal } from './EditorMapsModal';
import { GlobalEditorSearchModal } from './GlobalEditorSearchModal';
import { ExportDd2vttModal } from './ExportDd2vttModal';
import { importEditorDd2vttToLibrary } from '../../modules/import/mapEditorToLibraryBridge';
import {
  BOARD_MAP_UPDATED_NOTICE,
  resolveBoardMapForEditor,
  syncEditorMapOnReturn
} from '../../modules/import/boardMapEditorSync';
import {
  getDefaultExportPixelsPerGrid,
  renderEditorMapForDd2vttExport,
  type RenderedDd2vttExportResult
} from '../../modules/mapEditor/dd2vttExporter';
import type { GlobalSearchResultItem } from '../../modules/mapEditor/globalEditorSearch';

/**
 * Modo Editor de Mapas a pantalla completa (Fases 1 y 2):
 * - Packs locales de Dungeondraft + etiquetas .dungeondraft_tags
 * - Documentos de mapa en Dexie (`editorMaps`) con autoguardado y «Mis mapas»
 * - Lienzo PixiJS con zoom/paneo, cuadrícula, imán (S), vista Líneas de visión (V) y Deshacer/Rehacer
 * - Terreno con 8 ranuras, Patrones de suelo, Caminos suavizados, Paredes, Cuevas orgánicas y Puertas/Ventanas
 *
 * Totalmente independiente del tablero de juego y sin ninguna conexión a Supabase.
 */
export const MapEditorApp: React.FC = () => {
  const setMapEditorOpen = useUIStore((s) => s.setMapEditorOpen);

  const [mapDoc, setMapDoc] = useState<EditorMapRecord | null>(null);
  const [savedMaps, setSavedMaps] = useState<EditorMapRecord[]>([]);
  const [terrainRevision, setTerrainRevision] = useState(0);
  const [floorBrushRevision, setFloorBrushRevision] = useState(0);
  const [liquidRevision, setLiquidRevision] = useState(0);
  const [caveRevision, setCaveRevision] = useState(0);
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');
  const [notice, setNotice] = useState<string | null>(null);
  const [isReturningToBoard, setIsReturningToBoard] = useState(false);
  const [returnExportError, setReturnExportError] = useState<string | null>(null);
  const openedForBoardMapRef = useRef<{ editorMapId: string; boardAssetId: string } | null>(null);
  const hasEditsSinceOpenRef = useRef(false);

  const [newMapModalOpen, setNewMapModalOpen] = useState(false);
  const [myMapsModalOpen, setMyMapsModalOpen] = useState(false);
  const [mapSizeModalOpen, setMapSizeModalOpen] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  // Biblioteca avanzada plegada por defecto (se abre desde la barra de niveles o el panel contextual)
  const [leftPanelCollapsed, setLeftPanelCollapsed] = useState(true);
  const [rightPanelCollapsed, setRightPanelCollapsed] = useState(false);
  const [activeLevel, setActiveLevel] = useState<EditorLevelId>(1);
  const [firstStepsDismissed, setFirstStepsDismissed] = useState<boolean>(() =>
    loadFirstStepsDismissed()
  );
  const [wheelMode, setWheelMode] = useState<EditorWheelMode>(() => loadSavedWheelMode());

  const handleChangeWheelMode = useCallback((mode: EditorWheelMode) => {
    setWheelMode(mode);
    saveWheelMode(mode);
  }, []);

  // Bloquear desplazamiento lateral, overscroll y zoom nativo de página (Chrome/Edge/Safari) mientras el editor está abierto
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflowX = html.style.overflowX;
    const prevHtmlOverscroll = html.style.overscrollBehavior;
    const prevHtmlOverscrollX = html.style.overscrollBehaviorX;
    const prevBodyOverflowX = body.style.overflowX;
    const prevBodyOverscroll = body.style.overscrollBehavior;
    const prevBodyOverscrollX = body.style.overscrollBehaviorX;

    html.style.overflowX = 'clip';
    html.style.overscrollBehavior = 'none';
    html.style.overscrollBehaviorX = 'none';
    body.style.overflowX = 'clip';
    body.style.overscrollBehavior = 'none';
    body.style.overscrollBehaviorX = 'none';

    const removePinchGuard = installEditorPinchZoomGuard({
      getCanvasElement: () => canvasWrapperRef.current,
      onCanvasPinchWheel: (e) => {
        canvasPinchWheelRef.current?.(e);
      }
    });

    const syncVisualViewportScale = () => {
      setPageZoomedWarning(isPageVisualViewportZoomed());
    };
    syncVisualViewportScale();
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    vv?.addEventListener('resize', syncVisualViewportScale);
    vv?.addEventListener('scroll', syncVisualViewportScale);

    return () => {
      removePinchGuard();
      vv?.removeEventListener('resize', syncVisualViewportScale);
      vv?.removeEventListener('scroll', syncVisualViewportScale);
      html.style.overflowX = prevHtmlOverflowX;
      html.style.overscrollBehavior = prevHtmlOverscroll;
      html.style.overscrollBehaviorX = prevHtmlOverscrollX;
      body.style.overflowX = prevBodyOverflowX;
      body.style.overscrollBehavior = prevBodyOverscroll;
      body.style.overscrollBehaviorX = prevBodyOverscrollX;
    };
  }, []);

  const [folderHandles, setFolderHandles] = useState<
    Record<string, EditorDirectoryHandleLike | undefined>
  >({});
  const [folderStatuses, setFolderStatuses] = useState<Record<string, EditorFolderStatusInfo>>({});
  const [indexedAssets, setIndexedAssets] = useState<EditorAssetRecord[]>([]);
  const indexedAssetDimensions = useMemo(() => {
    const dims: Record<string, { width: number; height: number }> = {};
    for (const asset of indexedAssets) {
      if (asset.width && asset.height && asset.width > 0 && asset.height > 0) {
        dims[`${asset.folderId}::${asset.relativePath}`] = {
          width: asset.width,
          height: asset.height
        };
      }
    }
    return dims;
  }, [indexedAssets]);
  const [textureReloadVersion, setTextureReloadVersion] = useState(0);
  const [missingTextureFiles, setMissingTextureFiles] = useState<EditorMissingTextureFile[]>([]);
  const [pageZoomedWarning, setPageZoomedWarning] = useState<boolean>(() =>
    isPageVisualViewportZoomed()
  );

  const canvasWrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasPinchWheelRef = useRef<((e: WheelEvent) => void) | null>(null);
  const reconnectFolderRef = useRef<((folderId: string) => Promise<boolean>) | null>(null);

  const [activeTool, setActiveTool] = useState<MapEditorToolId>('terrain_brush');
  const [explorerSyncVersion, setExplorerSyncVersion] = useState(0);
  const [brushSettings, setBrushSettings] = useState<TerrainBrushSettings>({
    activeSlotIndex: 0,
    sizeCells: 2.5,
    hardness: 0.35,
    opacity: 0.85
  });
  const [floorBrushSettings, setFloorBrushSettings] = useState<FloorBrushSettings>({
    sizeCells: 2,
    hardness: 0.45,
    opacity: 0.9
  });
  const [liquidBrushSettings, setLiquidBrushSettings] = useState<LiquidBrushSettings>({
    liquidType: 'water',
    sizeCells: 2,
    hardness: 0.25,
    opacity: 0.9
  });
  const [objectBrushSettings, setObjectBrushSettings] = useState<ObjectBrushSettings>(
    DEFAULT_OBJECT_BRUSH_SETTINGS
  );
  const [patternSettings, setPatternSettings] = useState<FloorPatternDraftSettings>({
    assetRef: null,
    rotationDeg: 0,
    scale: 1,
    softEdge: false,
    softEdgePx: 24,
    opacity: 1
  });
  const [pathSettings, setPathSettings] = useState<PathDraftSettings>({
    assetRef: null,
    widthPx: DEFAULT_PATH_WIDTH_PX,
    scale: 1,
    flipSide: false,
    closed: false,
    opacity: 1
  });
  const [wallSettings, setWallSettings] = useState<WallDraftSettings>({
    assetRef: null,
    kind: 'wall',
    thicknessPx: DEFAULT_WALL_THICKNESS_PX,
    castShadow: true,
    opacity: 1
  });
  const [caveSettings, setCaveSettings] = useState<CaveBrushSettings>({
    sizeCells: 2.5
  });
  const [portalSettings, setPortalSettings] = useState<PortalDraftSettings>({
    assetRef: null,
    kind: 'door',
    widthPx: DEFAULT_PORTAL_WIDTH_PX,
    widthCells: 1,
    isOpen: false,
    flipped180: false,
    freestanding: false,
    angleDeg: 0
  });
  const [lightSettings, setLightSettings] = useState<LightDraftSettings>({
    color: '#ff9e3d',
    brightRadiusCells: 3,
    dimRadiusCells: 6,
    intensity: 1,
    flicker: true,
    shadows: true
  });
  const [previewDarkness, setPreviewDarkness] = useState(false);
  const [layerVisibility, setLayerVisibility] = useState<EditorLayerVisibility>(
    DEFAULT_LAYER_VISIBILITY
  );
  const [layersPanelOpen, setLayersPanelOpen] = useState(false);
  const [roofModeActive, setRoofModeActive] = useState(false);
  const [roomCreateRoof, setRoomCreateRoof] = useState(false);
  const [wandSettings, setWandSettings] = useState<WallWandSettings>(DEFAULT_WALL_WAND_SETTINGS);
  const [roofSettings, setRoofSettings] = useState<RoofDraftSettings>({
    assetRef: null,
    objectAssetRef: null,
    fillColor: '#8a4b36',
    useFlatColor: false,
    roofStyle: 'gable',
    roofMaterial: 'tiles',
    roofColor: '#8a4b36',
    rotationDeg: 0,
    scale: 1,
    opacity: 1,
    castShadow: true
  });

  const [selectedPatternId, setSelectedPatternId] = useState<string | null>(null);
  const [selectedPathId, setSelectedPathId] = useState<string | null>(null);
  const [selectedWallId, setSelectedWallId] = useState<string | null>(null);
  const [selectedWallVertexIndex, setSelectedWallVertexIndex] = useState<number | null>(null);
  const [selectedPortalId, setSelectedPortalId] = useState<string | null>(null);
  const [selectedObjectIds, setSelectedObjectIds] = useState<string[]>([]);
  const [selectedLightId, setSelectedLightId] = useState<string | null>(null);
  const [selectedRoofId, setSelectedRoofId] = useState<string | null>(null);
  const [selectedLiquidBlobId, setSelectedLiquidBlobId] = useState<string | null>(null);

  const historyRef = useRef<EditorHistoryStack>(new EditorHistoryStack(40));
  const [historyVersion, setHistoryVersion] = useState(0);
  const [autoGridDetection, setAutoGridDetection] = useState<AutoGridDetectionResult | null>(null);
  const [detectingBaseGrid, setDetectingBaseGrid] = useState(false);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mapDocRef = useRef<EditorMapRecord | null>(null);
  mapDocRef.current = mapDoc;

  const clearSelections = useCallback(() => {
    setSelectedPatternId(null);
    setSelectedPathId(null);
    setSelectedWallId(null);
    setSelectedWallVertexIndex(null);
    setSelectedPortalId(null);
    setSelectedObjectIds([]);
    setSelectedLightId(null);
    setSelectedRoofId(null);
    setSelectedLiquidBlobId(null);
    setMissingTextureFiles([]);
  }, []);

  // Cambiar de nivel (1..7) en la barra izquierda o con atajos 1-7
  const handleSelectLevel = useCallback(
    (level: EditorLevelId) => {
      clearSelections();
      setRoofModeActive(false);
      setActiveLevel(level);
      const def = getLevelDefinition(level);
      setActiveTool(def.defaultTool);
      setExplorerSyncVersion((v) => v + 1);
    },
    [clearSelections]
  );

  const handleActivateRoofLayer = useCallback(() => {
    clearSelections();
    setRoofModeActive(true);
    setActiveTool('roof_rect');
    setLayerVisibility((prev) => (prev.roofs ? prev : { ...prev, roofs: true }));
  }, [clearSelections]);

  // Cambiar de pestaña o herramienta deselecciona cualquier elemento y sincroniza nivel y explorador
  const handleSelectTool = useCallback(
    (nextTool: MapEditorToolId) => {
      clearSelections();
      setActiveTool(nextTool);
      if (nextTool.startsWith('roof_')) {
        setRoofModeActive(true);
      } else {
        setRoofModeActive(false);
        setActiveLevel((prev) => getLevelForTool(nextTool, prev));
      }
      setExplorerSyncVersion((v) => v + 1);
    },
    [clearSelections]
  );

  // Pulsar una ranura de terreno la selecciona y sincroniza el explorador (el selector inline está en el propio panel derecho)
  const handleSelectTerrainSlot = useCallback((slotIndex: number) => {
    setBrushSettings((prev) => ({ ...prev, activeSlotIndex: slotIndex }));
    setExplorerSyncVersion((v) => v + 1);
  }, []);

  const terrainAssets = useMemo(
    () => indexedAssets.filter((a) => getEffectiveAssetToolType(a) === 'terrain'),
    [indexedAssets]
  );
  const patternAssets = useMemo(
    () => indexedAssets.filter((a) => getEffectiveAssetToolType(a) === 'pattern'),
    [indexedAssets]
  );
  const wallAssets = useMemo(
    () => indexedAssets.filter((a) => getEffectiveAssetToolType(a) === 'wall'),
    [indexedAssets]
  );
  const portalAssets = useMemo(
    () => indexedAssets.filter((a) => getEffectiveAssetToolType(a) === 'portal'),
    [indexedAssets]
  );
  const pathAssets = useMemo(
    () => indexedAssets.filter((a) => getEffectiveAssetToolType(a) === 'path'),
    [indexedAssets]
  );
  const objectAssets = useMemo(
    () => indexedAssets.filter((a) => getEffectiveAssetToolType(a) === 'object'),
    [indexedAssets]
  );

  const firstStepsGuide = useMemo(
    () => computeFirstStepsGuide(mapDoc, firstStepsDismissed),
    [mapDoc, firstStepsDismissed]
  );

  const handleDismissFirstStepsGuide = useCallback(() => {
    setFirstStepsDismissed(true);
    saveFirstStepsDismissed(true);
  }, []);

  const handleSelectWall = useCallback((id: string | null, vertexIndex?: number | null) => {
    setSelectedWallId(id);
    if (vertexIndex !== undefined) {
      setSelectedWallVertexIndex(vertexIndex);
    } else if (id === null) {
      setSelectedWallVertexIndex(null);
    }
  }, []);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const refreshSavedMapsList = useCallback(async () => {
    const list = await listEditorMaps();
    setSavedMaps(list);
    return list;
  }, []);

  const flushAutosaveNow = useCallback(
    async (docOverride?: EditorMapRecord | null) => {
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      const target = docOverride ?? mapDocRef.current;
      if (!target) return;
      setSaveState('saving');
      try {
        await saveEditorMap(target);
        await refreshSavedMapsList();
      } finally {
        setSaveState('saved');
      }
    },
    [refreshSavedMapsList]
  );

  const scheduleAutosave = useCallback(
    (nextDoc: EditorMapRecord) => {
      hasEditsSinceOpenRef.current = true;
      setReturnExportError(null);
      setSaveState('saving');
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
      }
      autosaveTimerRef.current = setTimeout(() => {
        autosaveTimerRef.current = null;
        saveEditorMap(nextDoc)
          .then(() => refreshSavedMapsList())
          .finally(() => setSaveState('saved'));
      }, 650);
    },
    [refreshSavedMapsList]
  );

  // Al abrir el editor: si el mapa del tablero viene del editor (__editor_map_id), abrir directamente ese proyecto;
  // si no, abrir el último proyecto guardado (o crear uno inicial) y avisar si había un mapa externo en el tablero.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const list = await listEditorMaps();
      if (cancelled) return;

      const boardEntities = useGameStore.getState().game.entities;
      const selectedIds = useUIStore.getState().selectedEntityIds;
      const resolution = await resolveBoardMapForEditor({
        entities: boardEntities,
        selectedEntityIds: selectedIds,
        getAssetById: (id) => getAsset(id),
        savedEditorMaps: list
      });
      if (cancelled) return;

      hasEditsSinceOpenRef.current = false;
      setReturnExportError(null);

      if (resolution.kind === 'editor_project') {
        const matched = list.find((m) => m.id === resolution.editorMapId);
        if (matched) {
          openedForBoardMapRef.current = {
            editorMapId: matched.id,
            boardAssetId: resolution.boardAssetId
          };
          setSavedMaps(list);
          setMapDoc(cloneEditorMapDocument(matched));
          historyRef.current.clear();
          setHistoryVersion((v) => v + 1);
          return;
        }
      }

      openedForBoardMapRef.current = null;
      if (list.length > 0) {
        setSavedMaps(list);
        setMapDoc(cloneEditorMapDocument(list[0]));
      } else {
        const created = await createAndSaveEditorMap({ name: 'Mi primer mapa' });
        if (cancelled) return;
        setSavedMaps([created]);
        setMapDoc(created);
      }
      if (resolution.kind === 'external_map') {
        setNotice(resolution.notice);
      }
      historyRef.current.clear();
      setHistoryVersion((v) => v + 1);
    })();

    return () => {
      cancelled = true;
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
        if (mapDocRef.current) {
          saveEditorMap(mapDocRef.current).catch(() => {});
        }
      }
    };
  }, []);

  const pushUndoSnapshot = useCallback(() => {
    const curr = mapDocRef.current;
    if (!curr) return;
    historyRef.current.push({
      cols: curr.cols,
      rows: curr.rows,
      pixelsPerGrid: curr.pixelsPerGrid,
      voidBackground: Boolean(curr.voidBackground),
      cropToContentOnExport:
        curr.cropToContentOnExport !== undefined
          ? Boolean(curr.cropToContentOnExport)
          : Boolean(curr.voidBackground),
      baseImage: curr.baseImage,
      terrain: curr.terrain,
      floorBrush: curr.floorBrush,
      liquid: curr.liquid,
      floorPatterns: curr.floorPatterns,
      floorTiles: curr.floorTiles || [],
      paths: curr.paths || [],
      walls: curr.walls || [],
      caves: curr.caves,
      portals: curr.portals || [],
      objects: curr.objects || [],
      roofs: curr.roofs || [],
      lights: curr.lights || []
    });
    setHistoryVersion((v) => v + 1);
  }, []);

  const handleUndo = useCallback(() => {
    const curr = mapDocRef.current;
    if (!curr || !historyRef.current.canUndo()) return;
    const restored = historyRef.current.undo({
      cols: curr.cols,
      rows: curr.rows,
      pixelsPerGrid: curr.pixelsPerGrid,
      voidBackground: Boolean(curr.voidBackground),
      cropToContentOnExport:
        curr.cropToContentOnExport !== undefined
          ? Boolean(curr.cropToContentOnExport)
          : Boolean(curr.voidBackground),
      baseImage: curr.baseImage,
      terrain: curr.terrain,
      floorBrush: curr.floorBrush,
      liquid: curr.liquid,
      floorPatterns: curr.floorPatterns,
      floorTiles: curr.floorTiles || [],
      paths: curr.paths || [],
      walls: curr.walls || [],
      caves: curr.caves,
      portals: curr.portals || [],
      objects: curr.objects || [],
      roofs: curr.roofs || [],
      lights: curr.lights || []
    });
    if (!restored) return;
    const nextDoc: EditorMapRecord = {
      ...curr,
      cols: restored.cols ?? curr.cols,
      rows: restored.rows ?? curr.rows,
      pixelsPerGrid: restored.pixelsPerGrid ?? curr.pixelsPerGrid,
      voidBackground: restored.voidBackground ?? curr.voidBackground,
      cropToContentOnExport: restored.cropToContentOnExport ?? curr.cropToContentOnExport,
      baseImage: restored.baseImage ?? curr.baseImage,
      terrain: restored.terrain,
      floorBrush: restored.floorBrush ?? createEmptyFloorBrushData(restored.cols ?? curr.cols, restored.rows ?? curr.rows),
      liquid: restored.liquid ?? createEmptyLiquidData(restored.cols ?? curr.cols, restored.rows ?? curr.rows),
      floorPatterns: restored.floorPatterns,
      floorTiles: restored.floorTiles || [],
      paths: restored.paths || [],
      walls: restored.walls || [],
      caves: restored.caves,
      portals: restored.portals || [],
      objects: restored.objects || [],
      roofs: restored.roofs || [],
      lights: restored.lights || []
    };
    setMapDoc(nextDoc);
    setTerrainRevision((r) => r + 1);
    setFloorBrushRevision((r) => r + 1);
    setLiquidRevision((r) => r + 1);
    setCaveRevision((r) => r + 1);
    setHistoryVersion((v) => v + 1);
    scheduleAutosave(nextDoc);
  }, [scheduleAutosave]);

  const handleRedo = useCallback(() => {
    const curr = mapDocRef.current;
    if (!curr || !historyRef.current.canRedo()) return;
    const restored = historyRef.current.redo({
      cols: curr.cols,
      rows: curr.rows,
      pixelsPerGrid: curr.pixelsPerGrid,
      voidBackground: Boolean(curr.voidBackground),
      cropToContentOnExport:
        curr.cropToContentOnExport !== undefined
          ? Boolean(curr.cropToContentOnExport)
          : Boolean(curr.voidBackground),
      baseImage: curr.baseImage,
      terrain: curr.terrain,
      floorBrush: curr.floorBrush,
      liquid: curr.liquid,
      floorPatterns: curr.floorPatterns,
      floorTiles: curr.floorTiles || [],
      paths: curr.paths || [],
      walls: curr.walls || [],
      caves: curr.caves,
      portals: curr.portals || [],
      objects: curr.objects || [],
      roofs: curr.roofs || [],
      lights: curr.lights || []
    });
    if (!restored) return;
    const nextDoc: EditorMapRecord = {
      ...curr,
      cols: restored.cols ?? curr.cols,
      rows: restored.rows ?? curr.rows,
      pixelsPerGrid: restored.pixelsPerGrid ?? curr.pixelsPerGrid,
      voidBackground: restored.voidBackground ?? curr.voidBackground,
      cropToContentOnExport: restored.cropToContentOnExport ?? curr.cropToContentOnExport,
      baseImage: restored.baseImage ?? curr.baseImage,
      terrain: restored.terrain,
      floorBrush: restored.floorBrush ?? createEmptyFloorBrushData(restored.cols ?? curr.cols, restored.rows ?? curr.rows),
      liquid: restored.liquid ?? createEmptyLiquidData(restored.cols ?? curr.cols, restored.rows ?? curr.rows),
      floorPatterns: restored.floorPatterns,
      floorTiles: restored.floorTiles || [],
      paths: restored.paths || [],
      walls: restored.walls || [],
      caves: restored.caves,
      portals: restored.portals || [],
      objects: restored.objects || [],
      roofs: restored.roofs || [],
      lights: restored.lights || []
    };
    setMapDoc(nextDoc);
    setTerrainRevision((r) => r + 1);
    setFloorBrushRevision((r) => r + 1);
    setLiquidRevision((r) => r + 1);
    setCaveRevision((r) => r + 1);
    setHistoryVersion((v) => v + 1);
    scheduleAutosave(nextDoc);
  }, [scheduleAutosave]);

  // Atajos globales: buscador global (Ctrl/Cmd+K), niveles 1–7 y Ctrl+Z / Ctrl+Shift+Z (Cmd en macOS)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isMod = e.ctrlKey || e.metaKey;
      if (isMod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setGlobalSearchOpen((open) => !open);
        return;
      }

      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const levelFromKey = resolveLevelFromShortcutKey(e.key);
        if (levelFromKey) {
          e.preventDefault();
          handleSelectLevel(levelFromKey);
          return;
        }
      }

      if (!isMod) return;
      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if (key === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, handleSelectLevel]);

  const handleAutoDetectBaseImageGrid = useCallback(async () => {
    const curr = mapDocRef.current;
    if (!curr || !curr.baseImage) return;
    const source = curr.baseImage.blob ?? curr.baseImage.dataUrl;
    if (!source) {
      showNotice('No se pudo leer la imagen base para detectar la cuadrícula.');
      return;
    }
    setDetectingBaseGrid(true);
    try {
      const res = await detectGridFromImageSource(source, {
        currentOffsetX: curr.baseImage.offsetX || 0,
        currentOffsetY: curr.baseImage.offsetY || 0
      });
      if (!res) {
        showNotice('No se pudo analizar la imagen. Usa los campos de casillas de ancho y alto.');
        return;
      }
      setAutoGridDetection(res);
      if (res.confidence === 'high' || res.confidence === 'medium') {
        pushUndoSnapshot();
        const calibrated = applyCalibrationToEditorMap(curr, res);
        setMapDoc(calibrated);
        setTerrainRevision((r) => r + 1);
        setFloorBrushRevision((r) => r + 1);
        setLiquidRevision((r) => r + 1);
        setCaveRevision((r) => r + 1);
        scheduleAutosave(calibrated);
        showNotice(`${formatGridDetectionLabel(res)}. Pulsa Aceptar o Ajustar.`);
      } else {
        setRightPanelCollapsed(false);
        showNotice(
          'Confianza baja al detectar la cuadrícula. Indica las casillas de ancho y alto en el panel derecho.'
        );
      }
    } finally {
      setDetectingBaseGrid(false);
    }
  }, [pushUndoSnapshot, scheduleAutosave, showNotice]);

  const handleCreateNewMap = async (opts: {
    name: string;
    cols: number;
    rows: number;
    pixelsPerGrid: number;
    voidBackground?: boolean;
    baseImage?: EditorBaseImage;
    autoGridDetection?: AutoGridDetectionResult | null;
  }) => {
    await flushAutosaveNow();
    const created = await createAndSaveEditorMap(opts);
    hasEditsSinceOpenRef.current = false;
    setReturnExportError(null);
    historyRef.current.clear();
    setHistoryVersion((v) => v + 1);
    clearSelections();
    setMapDoc(created);
    setTerrainRevision((r) => r + 1);
    setFloorBrushRevision((r) => r + 1);
    setLiquidRevision((r) => r + 1);
    setCaveRevision((r) => r + 1);
    setNewMapModalOpen(false);
    await refreshSavedMapsList();
    if (opts.baseImage) {
      setLayerVisibility((prev) => (prev.image ? prev : { ...prev, image: true }));
      setRoofModeActive(false);
      setActiveLevel(4);
      setActiveTool('room_rect');
      // En mapas con imagen base, las paredes van por defecto sin textura (solo visión)
      setWallSettings((prev) => ({ ...prev, assetRef: null }));
      if (opts.autoGridDetection) {
        setAutoGridDetection(opts.autoGridDetection);
        if (opts.autoGridDetection.confidence === 'high' || opts.autoGridDetection.confidence === 'medium') {
          showNotice(`${formatGridDetectionLabel(opts.autoGridDetection)} ✓`);
        } else {
          setRightPanelCollapsed(false);
          showNotice(
            'Confianza baja al detectar la cuadrícula. Indica las casillas de ancho y alto en Capa base: Imagen.'
          );
        }
      } else {
        setAutoGridDetection(null);
        // Si se creó sin detección previa, lanzarla automáticamente
        setTimeout(() => {
          void handleAutoDetectBaseImageGrid();
        }, 50);
      }
    } else {
      setAutoGridDetection(null);
      showNotice(`Mapa «${created.name}» creado (${created.cols}×${created.rows}).`);
    }
  };

  const handleApplyGridCalibration = useCallback(
    (result: GridCalibrationResult) => {
      const curr = mapDocRef.current;
      if (!curr || !curr.baseImage) return;
      pushUndoSnapshot();
      const calibrated = applyCalibrationToEditorMap(curr, result);
      setMapDoc(calibrated);
      setTerrainRevision((r) => r + 1);
      setFloorBrushRevision((r) => r + 1);
      setLiquidRevision((r) => r + 1);
      setCaveRevision((r) => r + 1);
      scheduleAutosave(calibrated);
      showNotice(
        `Cuadrícula calibrada: ${String(result.pixelsPerGrid).replace('.', ',')} px/casilla (${result.cols}×${result.rows}).`
      );
    },
    [pushUndoSnapshot, scheduleAutosave, showNotice]
  );

  const handleApplyGridDimensions = useCallback(
    (nextCols: number, nextRows: number) => {
      const curr = mapDocRef.current;
      if (!curr || !curr.baseImage) return;
      const result = computeGridCalibrationFromDimensions({
        cols: nextCols,
        rows: nextRows,
        imageWidth: curr.baseImage.naturalWidth,
        imageHeight: curr.baseImage.naturalHeight,
        currentOffsetX: curr.baseImage.offsetX || 0,
        currentOffsetY: curr.baseImage.offsetY || 0
      });
      setAutoGridDetection(null);
      handleApplyGridCalibration(result);
    },
    [handleApplyGridCalibration]
  );

  const handleNudgeImageGridOffset = useCallback(
    (dx: number, dy: number) => {
      const curr = mapDocRef.current;
      if (!curr || !curr.baseImage) return;
      const nudged = nudgeBaseImageGridOffset({
        offsetX: curr.baseImage.offsetX || 0,
        offsetY: curr.baseImage.offsetY || 0,
        dx,
        dy,
        imageWidth: curr.baseImage.naturalWidth,
        imageHeight: curr.baseImage.naturalHeight,
        pixelsPerGrid: curr.pixelsPerGrid
      });
      const updated = applyCalibrationToEditorMap(curr, {
        pixelsPerGrid: curr.pixelsPerGrid,
        ...nudged
      });
      setMapDoc(updated);
      scheduleAutosave(updated);
    },
    [scheduleAutosave]
  );

  const handleDeleteUniversalElement = useCallback(
    (ref: UniversalElementRef) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      pushUndoSnapshot();
      const updated = deleteUniversalElementFromMap(curr, ref);
      clearSelections();
      setMapDoc(updated);
      if (ref.kind === 'liquid') {
        setLiquidRevision((r) => r + 1);
      }
      scheduleAutosave(updated);
    },
    [pushUndoSnapshot, clearSelections, scheduleAutosave]
  );

  const handleClearElementGroup = useCallback(
    (group: EditorElementGroupKey) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      pushUndoSnapshot();
      const updated = clearAllElementsInGroup(curr, group);
      clearSelections();
      setMapDoc(updated);
      if (group === 'liquids') {
        setLiquidRevision((r) => r + 1);
      }
      scheduleAutosave(updated);
      showNotice('Elementos de la capa eliminados (Ctrl+Z para deshacer).');
    },
    [pushUndoSnapshot, clearSelections, scheduleAutosave, showNotice]
  );

  const handleReplaceMapEntities = useCallback(
    (nextDoc: EditorMapRecord, liquidChanged: boolean) => {
      setMapDoc(nextDoc);
      if (liquidChanged) {
        setLiquidRevision((r) => r + 1);
      }
      scheduleAutosave(nextDoc);
    },
    [scheduleAutosave]
  );

  const handleToggleVoidBackground = useCallback(
    (enabled: boolean) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      pushUndoSnapshot();
      const nextDoc: EditorMapRecord = {
        ...curr,
        voidBackground: enabled,
        ...(enabled ? { cropToContentOnExport: true } : {})
      };
      setMapDoc(nextDoc);
      setTerrainRevision((r) => r + 1);
      scheduleAutosave(nextDoc);
      showNotice(
        enabled
          ? 'Modo mazmorra (Vacío negro) activado: la cuadrícula solo se verá sobre suelo pintado.'
          : 'Fondo de terreno restaurado.'
      );
    },
    [pushUndoSnapshot, scheduleAutosave, showNotice]
  );

  const handleToggleCropToContentOnExport = useCallback(
    (enabled: boolean) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      const nextDoc: EditorMapRecord = { ...curr, cropToContentOnExport: enabled };
      setMapDoc(nextDoc);
      scheduleAutosave(nextDoc);
    },
    [scheduleAutosave]
  );

  const handleResizeMapBySides = useCallback(
    (deltas: ResizeSidesDelta) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      pushUndoSnapshot();
      const resized = resizeEditorMapBySides(curr, deltas);
      setMapDoc(resized);
      setTerrainRevision((r) => r + 1);
      setFloorBrushRevision((r) => r + 1);
      setCaveRevision((r) => r + 1);
      scheduleAutosave(resized);
      showNotice(`Tamaño del mapa actualizado a ${resized.cols}×${resized.rows} casillas.`);
    },
    [pushUndoSnapshot, scheduleAutosave, showNotice]
  );

  const handleCropMapToContent = useCallback(() => {
    const curr = mapDocRef.current;
    if (!curr) return;
    const cropped = cropEditorMapToContent(curr, 1);
    if (!cropped) {
      showNotice('El mapa está vacío: dibuja contenido antes de recortar.');
      return;
    }
    pushUndoSnapshot();
    setMapDoc(cropped);
    setTerrainRevision((r) => r + 1);
    setFloorBrushRevision((r) => r + 1);
    setLiquidRevision((r) => r + 1);
    setCaveRevision((r) => r + 1);
    scheduleAutosave(cropped);
    showNotice(`Mapa recortado al contenido (${cropped.cols}×${cropped.rows} casillas con 1 de margen).`);
  }, [pushUndoSnapshot, scheduleAutosave, showNotice]);

  const handleOpenMap = async (id: string) => {
    await flushAutosaveNow();
    const loaded = await getEditorMap(id);
    if (!loaded) return;
    hasEditsSinceOpenRef.current = false;
    setReturnExportError(null);
    historyRef.current.clear();
    setHistoryVersion((v) => v + 1);
    clearSelections();
    if (loaded.baseImage) {
      setWallSettings((prev) => ({ ...prev, assetRef: null }));
    }
    setMapDoc(loaded);
    setTerrainRevision((r) => r + 1);
    setCaveRevision((r) => r + 1);
  };

  const handleDuplicateMap = async (id: string) => {
    await flushAutosaveNow();
    const copy = await duplicateEditorMap(id);
    if (!copy) return;
    await refreshSavedMapsList();
    showNotice(`Mapa duplicado como «${copy.name}».`);
  };

  const handleDeleteMap = async (id: string) => {
    await deleteEditorMap(id);
    const remaining = await refreshSavedMapsList();
    if (mapDocRef.current?.id === id) {
      hasEditsSinceOpenRef.current = false;
      setReturnExportError(null);
      historyRef.current.clear();
      setHistoryVersion((v) => v + 1);
      clearSelections();
      if (remaining.length > 0) {
        setMapDoc(cloneEditorMapDocument(remaining[0]));
      } else {
        const fresh = await createAndSaveEditorMap({ name: 'Mi primer mapa' });
        setSavedMaps([fresh]);
        setMapDoc(fresh);
      }
      setTerrainRevision((r) => r + 1);
      setCaveRevision((r) => r + 1);
    }
  };

  const handleRenameMap = (newName: string) => {
    if (!mapDoc) return;
    const nextDoc = { ...mapDoc, name: newName };
    setMapDoc(nextDoc);
    scheduleAutosave(nextDoc);
  };

  const handleToggleGrid = useCallback(() => {
    setMapDoc((curr) => {
      if (!curr) return curr;
      const next = { ...curr, showGrid: !curr.showGrid };
      scheduleAutosave(next);
      return next;
    });
  }, [scheduleAutosave]);

  const handleToggleSnap = useCallback(() => {
    setMapDoc((curr) => {
      if (!curr) return curr;
      const nextVal = !(curr.snapToGrid ?? true);
      const next = { ...curr, snapToGrid: nextVal };
      scheduleAutosave(next);
      return next;
    });
  }, [scheduleAutosave]);

  const handleToggleLineOfSight = useCallback(() => {
    setMapDoc((curr) => {
      if (!curr) return curr;
      const nextVal = !(curr.showLineOfSight ?? false);
      const next = { ...curr, showLineOfSight: nextVal };
      scheduleAutosave(next);
      return next;
    });
  }, [scheduleAutosave]);

  const handleTerrainMutated = useCallback(() => {
    const curr = mapDocRef.current;
    if (!curr) return;
    setTerrainRevision((r) => r + 1);
    scheduleAutosave(curr);
  }, [scheduleAutosave]);

  const handleFloorBrushMutated = useCallback(() => {
    const curr = mapDocRef.current;
    if (!curr) return;
    setFloorBrushRevision((r) => r + 1);
    scheduleAutosave(curr);
  }, [scheduleAutosave]);

  const handleClearFloorBrush = () => {
    if (!mapDoc) return;
    pushUndoSnapshot();
    const nextDoc: EditorMapRecord = {
      ...mapDoc,
      floorBrush: createEmptyFloorBrushData(mapDoc.cols, mapDoc.rows)
    };
    setMapDoc(nextDoc);
    setFloorBrushRevision((r) => r + 1);
    scheduleAutosave(nextDoc);
    showNotice('Pincel de suelos limpiado.');
  };

  const handleLiquidMutated = useCallback(() => {
    const curr = mapDocRef.current;
    if (!curr) return;
    setLiquidRevision((r) => r + 1);
    scheduleAutosave(curr);
  }, [scheduleAutosave]);

  const handleToggleLiquidAnimate = (animate: boolean) => {
    if (!mapDoc) return;
    const nextLiq = cloneLiquidData(mapDoc.liquid, mapDoc.cols, mapDoc.rows);
    nextLiq.animateInEditor = animate;
    const nextDoc: EditorMapRecord = { ...mapDoc, liquid: nextLiq };
    setMapDoc(nextDoc);
    setLiquidRevision((r) => r + 1);
    scheduleAutosave(nextDoc);
  };

  const handleChangeLiquidFillMode = (
    liquidType: import('../../types/mapEditor').EditorLiquidType,
    fillMode: import('../../types/mapEditor').EditorLiquidFillMode
  ) => {
    if (!mapDoc) return;
    pushUndoSnapshot();
    const nextLiq = cloneLiquidData(mapDoc.liquid, mapDoc.cols, mapDoc.rows);
    nextLiq.fillModes = { ...(nextLiq.fillModes || {}), [liquidType]: fillMode };
    const nextDoc: EditorMapRecord = { ...mapDoc, liquid: nextLiq };
    setMapDoc(nextDoc);
    setLiquidRevision((r) => r + 1);
    scheduleAutosave(nextDoc);
  };

  const handlePickLiquidTextureAsset = (
    liquidType: import('../../types/mapEditor').EditorLiquidType,
    asset: EditorAssetRecord
  ) => {
    if (!mapDoc) return;
    pushUndoSnapshot();
    const nextLiq = cloneLiquidData(mapDoc.liquid, mapDoc.cols, mapDoc.rows);
    nextLiq.fillModes = { ...(nextLiq.fillModes || {}), [liquidType]: 'texture' };
    nextLiq.textureRefs = {
      ...(nextLiq.textureRefs || {}),
      [liquidType]: {
        folderId: asset.folderId,
        relativePath: asset.relativePath,
        name: asset.cleanName
      }
    };
    const nextDoc: EditorMapRecord = { ...mapDoc, liquid: nextLiq };
    setMapDoc(nextDoc);
    setLiquidRevision((r) => r + 1);
    scheduleAutosave(nextDoc);
    showNotice(`Textura «${asset.cleanName}» asignada al relleno del líquido.`);
  };

  const handleClearLiquid = () => {
    if (!mapDoc) return;
    pushUndoSnapshot();
    const nextDoc: EditorMapRecord = {
      ...mapDoc,
      liquid: createEmptyLiquidData(mapDoc.cols, mapDoc.rows)
    };
    setMapDoc(nextDoc);
    setLiquidRevision((r) => r + 1);
    scheduleAutosave(nextDoc);
    showNotice('Líquidos limpiados.');
  };

  const handleCaveMutated = useCallback(() => {
    const curr = mapDocRef.current;
    if (!curr) return;
    setCaveRevision((r) => r + 1);
    scheduleAutosave(curr);
  }, [scheduleAutosave]);

  const handleUpdateSlotScale = (slotIndex: number, scale: number) => {
    if (!mapDoc) return;
    const nextSlots = mapDoc.terrain.slots.map((s) =>
      s.index === slotIndex ? { ...s, scale } : s
    );
    const nextDoc: EditorMapRecord = {
      ...mapDoc,
      terrain: { ...mapDoc.terrain, slots: nextSlots }
    };
    setMapDoc(nextDoc);
    setTerrainRevision((r) => r + 1);
    scheduleAutosave(nextDoc);
  };

  const handleClearTerrainSlot = (slotIndex: number) => {
    if (!mapDoc) return;
    pushUndoSnapshot();
    const nextBlendMaps = { ...mapDoc.terrain.blendMaps };
    if (slotIndex >= 1) {
      delete nextBlendMaps[slotIndex];
    }
    const nextSlots = mapDoc.terrain.slots.map((s) =>
      s.index === slotIndex ? { ...s, assetRef: null } : s
    );
    const nextDoc: EditorMapRecord = {
      ...mapDoc,
      terrain: { ...mapDoc.terrain, slots: nextSlots, blendMaps: nextBlendMaps }
    };
    setMapDoc(nextDoc);
    setTerrainRevision((r) => r + 1);
    scheduleAutosave(nextDoc);
  };

  // Asignar una textura de Terreno a una ranura concreta desde el selector inline del panel derecho
  const handleAssignTerrainAssetToSlot = useCallback(
    (slotIndex: number, asset: EditorAssetRecord) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      const assetRef = {
        folderId: asset.folderId,
        relativePath: asset.relativePath,
        name: asset.cleanName
      };
      pushUndoSnapshot();
      const nextSlots = curr.terrain.slots.map((s) =>
        s.index === slotIndex ? { ...s, assetRef } : s
      );
      const nextDoc: EditorMapRecord = {
        ...curr,
        ...(slotIndex === 0 ? { voidBackground: false } : {}),
        terrain: { ...curr.terrain, slots: nextSlots }
      };
      setMapDoc(nextDoc);
      setBrushSettings((prev) => ({ ...prev, activeSlotIndex: slotIndex }));
      setActiveTool('terrain_brush');
      setExplorerSyncVersion((v) => v + 1);
      setTerrainRevision((r) => r + 1);
      setCaveRevision((r) => r + 1);
      scheduleAutosave(nextDoc);
      localEditorTextureLoader.loadSeamlessTexture(assetRef, folderHandles).catch(() => {});
      showNotice(
        slotIndex === 0
          ? `Suelo base «${asset.cleanName}» asignado.`
          : `«${asset.cleanName}» asignado a Ranura ${slotIndex + 1} · Pincel listo.`
      );
    },
    [folderHandles, pushUndoSnapshot, scheduleAutosave, showNotice]
  );

  const handleFillWholeMapWithActiveSlot = () => {
    if (!mapDoc) return;
    const idx = brushSettings.activeSlotIndex;
    if (!mapDoc.terrain.slots[idx]?.assetRef) {
      showNotice(`Asigna primero una textura a la Ranura ${idx + 1}.`);
      return;
    }
    pushUndoSnapshot();
    fillTerrainMap(mapDoc.terrain, idx);
    const nextDoc: EditorMapRecord = { ...mapDoc, voidBackground: false };
    setMapDoc(nextDoc);
    setTerrainRevision((r) => r + 1);
    scheduleAutosave(nextDoc);
    showNotice(`Mapa rellenado con la Ranura ${idx + 1}.`);
  };

  const handleFloorPatternsChange = useCallback(
    (nextPatterns: FloorPatternShape[], recordUndo = true) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      if (recordUndo) {
        pushUndoSnapshot();
      }
      const nextDoc: EditorMapRecord = {
        ...curr,
        floorPatterns: nextPatterns
      };
      setMapDoc(nextDoc);
      scheduleAutosave(nextDoc);
    },
    [pushUndoSnapshot, scheduleAutosave]
  );

  const handleUpdateSelectedPattern = (patch: Partial<FloorPatternShape>) => {
    if (!mapDoc || !selectedPatternId) return;
    pushUndoSnapshot();
    const nextPatterns = mapDoc.floorPatterns.map((p) =>
      p.id === selectedPatternId ? { ...p, ...patch } : p
    );
    const nextDoc: EditorMapRecord = { ...mapDoc, floorPatterns: nextPatterns };
    setMapDoc(nextDoc);
    scheduleAutosave(nextDoc);
  };

  const handleDeletePattern = (id: string) => {
    if (!mapDoc) return;
    pushUndoSnapshot();
    const nextPatterns = mapDoc.floorPatterns.filter((p) => p.id !== id);
    if (selectedPatternId === id) setSelectedPatternId(null);
    const nextDoc: EditorMapRecord = { ...mapDoc, floorPatterns: nextPatterns };
    setMapDoc(nextDoc);
    scheduleAutosave(nextDoc);
  };

  const handlePathsChange = useCallback(
    (nextPaths: EditorPathShape[], recordUndo = true) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      if (recordUndo) {
        pushUndoSnapshot();
      }
      const nextDoc: EditorMapRecord = {
        ...curr,
        paths: nextPaths
      };
      setMapDoc(nextDoc);
      scheduleAutosave(nextDoc);
    },
    [pushUndoSnapshot, scheduleAutosave]
  );

  const handleUpdateSelectedPath = (patch: Partial<EditorPathShape>) => {
    if (!mapDoc || !selectedPathId) return;
    pushUndoSnapshot();
    const nextPaths = (mapDoc.paths || []).map((p) =>
      p.id === selectedPathId ? { ...p, ...patch } : p
    );
    const nextDoc: EditorMapRecord = { ...mapDoc, paths: nextPaths };
    setMapDoc(nextDoc);
    scheduleAutosave(nextDoc);
  };

  const handleDeletePath = (id: string) => {
    if (!mapDoc) return;
    pushUndoSnapshot();
    const nextPaths = (mapDoc.paths || []).filter((p) => p.id !== id);
    if (selectedPathId === id) setSelectedPathId(null);
    const nextDoc: EditorMapRecord = { ...mapDoc, paths: nextPaths };
    setMapDoc(nextDoc);
    scheduleAutosave(nextDoc);
  };

  // --- Paredes (sincronizan portales + solidSegments automáticamente) ---
  const handleWallsChange = useCallback(
    (nextWalls: EditorWallShape[], recordUndo = true) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      if (recordUndo) {
        pushUndoSnapshot();
      }
      const nextPortals = reprojectPortalsAfterWallEdit(nextWalls, curr.portals || []);
      const syncedWalls = syncWallsSolidSegmentsWithPortals(nextWalls, nextPortals);
      const nextDoc: EditorMapRecord = {
        ...curr,
        walls: syncedWalls,
        portals: nextPortals
      };
      setMapDoc(nextDoc);
      scheduleAutosave(nextDoc);
    },
    [pushUndoSnapshot, scheduleAutosave]
  );

  const handleUpdateSelectedWall = (patch: Partial<EditorWallShape>) => {
    if (!mapDoc || !selectedWallId) return;
    const nextWalls = (mapDoc.walls || []).map((w) =>
      w.id === selectedWallId ? { ...w, ...patch } : w
    );
    handleWallsChange(nextWalls, true);
  };

  const handleToggleSelectedWallClosed = () => {
    if (!mapDoc || !selectedWallId) return;
    const target = (mapDoc.walls || []).find((w) => w.id === selectedWallId);
    if (!target) return;
    if (!target.closed && target.points.length < 3) {
      showNotice('Se necesitan al menos 3 puntos para cerrar una pared.');
      return;
    }
    const toggled = toggleShapeClosedState(target);
    const nextWalls = (mapDoc.walls || []).map((w) => (w.id === selectedWallId ? toggled : w));
    handleWallsChange(nextWalls, true);
    showNotice(toggled.closed ? 'Pared cerrada.' : 'Pared abierta.');
  };

  const handleSplitSelectedWall = () => {
    if (!mapDoc || !selectedWallId || selectedWallVertexIndex === null) return;
    const target = (mapDoc.walls || []).find((w) => w.id === selectedWallId);
    if (!target) return;
    const pieces = splitWallAtPoint(target, selectedWallVertexIndex);
    if (!pieces) {
      showNotice('Elige un vértice interior (o cualquier vértice en una pared cerrada) para dividirla.');
      return;
    }
    const nextWalls: EditorWallShape[] = [];
    for (const w of mapDoc.walls || []) {
      if (w.id === selectedWallId) {
        nextWalls.push(...pieces);
      } else {
        nextWalls.push(w);
      }
    }
    setSelectedWallId(pieces[0].id);
    setSelectedWallVertexIndex(null);
    handleWallsChange(nextWalls, true);
    showNotice(
      pieces.length === 2
        ? 'Pared dividida en 2 tramos independientes.'
        : 'Pared cerrada abierta en el vértice seleccionado.'
    );
  };

  const handleDeleteWall = (id: string) => {
    if (!mapDoc) return;
    const nextWalls = (mapDoc.walls || []).filter((w) => w.id !== id);
    if (selectedWallId === id) {
      setSelectedWallId(null);
      setSelectedWallVertexIndex(null);
    }
    handleWallsChange(nextWalls, true);
  };

  const handleCreateRoom = useCallback(
    (
      floorPattern: FloorPatternShape | null,
      wall: EditorWallShape,
      roof?: EditorRoofZone | null
    ) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      pushUndoSnapshot();
      const nextPatterns = floorPattern ? [...curr.floorPatterns, floorPattern] : curr.floorPatterns;
      const nextWalls = [...(curr.walls || []), wall];
      const nextPortals = reprojectPortalsAfterWallEdit(nextWalls, curr.portals || []);
      const syncedWalls = syncWallsSolidSegmentsWithPortals(nextWalls, nextPortals);
      const nextRoofs = roof ? [...(curr.roofs || []), roof] : curr.roofs || [];
      const nextDoc: EditorMapRecord = {
        ...curr,
        floorPatterns: nextPatterns,
        walls: syncedWalls,
        portals: nextPortals,
        roofs: nextRoofs
      };
      setMapDoc(nextDoc);
      scheduleAutosave(nextDoc);
      showNotice(
        roof
          ? curr.baseImage
            ? 'Paredes de visión + tejado creados sobre la imagen.'
            : 'Habitación + tejado creados.'
          : curr.baseImage
          ? 'Paredes de visión de la sala creadas sobre la imagen.'
          : floorPattern
          ? 'Habitación creada (suelo + paredes cerradas).'
          : 'Paredes de habitación creadas (elige una textura de Suelo si quieres rellenar su interior).'
      );
    },
    [pushUndoSnapshot, scheduleAutosave, showNotice]
  );

  // --- Cuevas ---
  const handleUpdateCaveFloorSlot = (slotIndex: number) => {
    if (!mapDoc) return;
    pushUndoSnapshot();
    const cave = cloneEditorCaveData(mapDoc.caves, mapDoc.cols, mapDoc.rows);
    cave.floorSlotIndex = slotIndex;
    const nextDoc: EditorMapRecord = { ...mapDoc, caves: cave };
    setMapDoc(nextDoc);
    setCaveRevision((r) => r + 1);
    scheduleAutosave(nextDoc);
  };

  const handleUpdateCaveIrregularity = (irregularity: number) => {
    if (!mapDoc) return;
    pushUndoSnapshot();
    const cave = cloneEditorCaveData(mapDoc.caves, mapDoc.cols, mapDoc.rows);
    cave.irregularity = irregularity;
    rebuildCaveContoursAndSolids(cave, mapDoc.cols, mapDoc.rows, mapDoc.pixelsPerGrid);
    const nextDoc: EditorMapRecord = { ...mapDoc, caves: cave };
    setMapDoc(nextDoc);
    setCaveRevision((r) => r + 1);
    scheduleAutosave(nextDoc);
  };

  const handleClearCave = () => {
    if (!mapDoc || !mapDoc.caves) return;
    pushUndoSnapshot();
    const cave = cloneEditorCaveData(mapDoc.caves, mapDoc.cols, mapDoc.rows);
    if (cave.mask) {
      cave.mask.fill(0);
    }
    cave.contours = [];
    cave.solidSegments = [];
    const nextDoc: EditorMapRecord = { ...mapDoc, caves: cave };
    setMapDoc(nextDoc);
    setCaveRevision((r) => r + 1);
    scheduleAutosave(nextDoc);
    showNotice('Cueva limpiada.');
  };

  // --- Portales (cortan y recomponen solidSegments de las paredes) ---
  const handlePortalsChange = useCallback(
    (nextPortals: EditorPortalShape[], recordUndo = true) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      if (recordUndo) {
        pushUndoSnapshot();
      }
      const syncedWalls = syncWallsSolidSegmentsWithPortals(curr.walls || [], nextPortals);
      const nextDoc: EditorMapRecord = {
        ...curr,
        walls: syncedWalls,
        portals: nextPortals
      };
      setMapDoc(nextDoc);
      scheduleAutosave(nextDoc);
    },
    [pushUndoSnapshot, scheduleAutosave]
  );

  const handleUpdateSelectedPortal = (patch: Partial<EditorPortalShape>) => {
    if (!mapDoc || !selectedPortalId) return;
    const nextPortals = (mapDoc.portals || []).map((p) =>
      p.id === selectedPortalId ? updatePortalProperties(p, patch) : p
    );
    handlePortalsChange(nextPortals, true);
  };

  const handleDeletePortal = (id: string) => {
    if (!mapDoc) return;
    const nextPortals = (mapDoc.portals || []).filter((p) => p.id !== id);
    if (selectedPortalId === id) setSelectedPortalId(null);
    handlePortalsChange(nextPortals, true);
    showNotice('Portal borrado: la pared se ha recompuesto automáticamente.');
  };

  // --- Suelos por casillas (Nivel 3) ---
  const handleFloorTilesChange = useCallback(
    (nextTiles: EditorFloorTileCell[], recordUndo = true) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      if (recordUndo) {
        pushUndoSnapshot();
      }
      const nextDoc: EditorMapRecord = {
        ...curr,
        floorTiles: nextTiles
      };
      setMapDoc(nextDoc);
      scheduleAutosave(nextDoc);
    },
    [pushUndoSnapshot, scheduleAutosave]
  );

  const handleClearFloorTiles = () => {
    if (!mapDoc || !(mapDoc.floorTiles?.length)) return;
    handleFloorTilesChange([], true);
    showNotice('Casillas de suelo limpiadas.');
  };

  // --- Objetos de atrezzo (Niveles 2 exterior y 5 interior) ---
  const handleObjectsChange = useCallback(
    (nextObjects: EditorObjectInstance[], recordUndo = true) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      if (recordUndo) {
        pushUndoSnapshot();
      }
      const nextDoc: EditorMapRecord = {
        ...curr,
        objects: nextObjects
      };
      setMapDoc(nextDoc);
      scheduleAutosave(nextDoc);
    },
    [pushUndoSnapshot, scheduleAutosave]
  );

  const handlePickObjectAsset = useCallback(
    (asset: EditorAssetRecord, shiftKey: boolean) => {
      const assetRef = {
        folderId: asset.folderId,
        relativePath: asset.relativePath,
        name: asset.cleanName
      };
      localEditorTextureLoader.loadPortalTexture(assetRef, folderHandles).catch(() => {});
      setObjectBrushSettings((prev) => {
        if (!shiftKey) {
          return { ...prev, selectedAssetRefs: [assetRef] };
        }
        const exists = prev.selectedAssetRefs.some(
          (r) => r.folderId === assetRef.folderId && r.relativePath === assetRef.relativePath
        );
        const nextRefs = exists
          ? prev.selectedAssetRefs.filter(
              (r) => !(r.folderId === assetRef.folderId && r.relativePath === assetRef.relativePath)
            )
          : [...prev.selectedAssetRefs, assetRef];
        return {
          ...prev,
          selectedAssetRefs: nextRefs.length > 0 ? nextRefs : [assetRef]
        };
      });
      if (activeTool !== 'object_brush' && activeTool !== 'object_place') {
        setSelectedObjectIds([]);
        setActiveTool(activeLevel === 5 ? 'object_place' : 'object_brush');
      }
    },
    [activeLevel, activeTool, folderHandles]
  );

  const handleRotateSelectedObjects = (deltaDeg: number) => {
    if (!mapDoc || selectedObjectIds.length === 0) return;
    const next = rotateObjectsAroundCenter(
      mapDoc.objects || [],
      selectedObjectIds,
      (deltaDeg * Math.PI) / 180
    );
    handleObjectsChange(next, true);
  };

  const handleScaleSelectedObject = (scale: number) => {
    if (!mapDoc || selectedObjectIds.length === 0) return;
    const next = setObjectsScale(mapDoc.objects || [], selectedObjectIds, scale);
    handleObjectsChange(next, true);
  };

  const handleChangeSelectedObjectsTone = (patch: Partial<ObjectToneValues>) => {
    if (!mapDoc || selectedObjectIds.length === 0) return;
    const next = setObjectsTone(mapDoc.objects || [], selectedObjectIds, patch);
    handleObjectsChange(next, true);
  };

  const handleResetSelectedObjectsTone = () => {
    if (!mapDoc || selectedObjectIds.length === 0) return;
    const next = resetObjectsTone(mapDoc.objects || [], selectedObjectIds);
    handleObjectsChange(next, true);
  };

  const handleToggleSelectedObjectsShadow = (castShadow: boolean) => {
    if (!mapDoc || selectedObjectIds.length === 0) return;
    const idSet = new Set(selectedObjectIds);
    const next = (mapDoc.objects || []).map((o) =>
      idSet.has(o.id) ? { ...o, castShadow } : o
    );
    handleObjectsChange(next, true);
  };

  const handleDuplicateSelectedObjects = () => {
    if (!mapDoc || selectedObjectIds.length === 0) return;
    const res = duplicateObjects(mapDoc.objects || [], selectedObjectIds);
    if (res.duplicatedIds.length > 0) {
      handleObjectsChange(res.objects, true);
      setSelectedObjectIds(res.duplicatedIds);
    }
  };

  const handleDeleteSelectedObjects = () => {
    if (!mapDoc || selectedObjectIds.length === 0) return;
    const next = deleteObjectsByIds(mapDoc.objects || [], selectedObjectIds);
    setSelectedObjectIds([]);
    handleObjectsChange(next, true);
  };

  // --- Luces (Nivel 7) ---
  const handleLightsChange = useCallback(
    (nextLights: EditorLightSource[], recordUndo = true) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      if (recordUndo) {
        pushUndoSnapshot();
      }
      const nextDoc: EditorMapRecord = {
        ...curr,
        lights: nextLights
      };
      setMapDoc(nextDoc);
      scheduleAutosave(nextDoc);
    },
    [pushUndoSnapshot, scheduleAutosave]
  );

  const handleUpdateSelectedLight = (patch: Partial<EditorLightSource>) => {
    if (!mapDoc || !selectedLightId) return;
    const next = updateLightProperties(mapDoc.lights || [], selectedLightId, patch);
    handleLightsChange(next, true);
  };

  const handleDeleteLight = (id: string) => {
    if (!mapDoc) return;
    const next = deleteLightById(mapDoc.lights || [], id);
    if (selectedLightId === id) setSelectedLightId(null);
    handleLightsChange(next, true);
  };

  // --- Capa Tejados ---
  const handleRoofsChange = useCallback(
    (nextRoofs: EditorRoofZone[], recordUndo = true) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      if (recordUndo) {
        pushUndoSnapshot();
      }
      const nextDoc: EditorMapRecord = {
        ...curr,
        roofs: nextRoofs
      };
      setMapDoc(nextDoc);
      scheduleAutosave(nextDoc);
    },
    [pushUndoSnapshot, scheduleAutosave]
  );

  const handlePickRoofTextureAsset = useCallback(
    (asset: EditorAssetRecord) => {
      const assetRef = {
        folderId: asset.folderId,
        relativePath: asset.relativePath,
        name: asset.cleanName
      };
      localEditorTextureLoader.loadSeamlessTexture(assetRef, folderHandles).catch(() => {});
      setRoofSettings((prev) => ({ ...prev, assetRef }));
      showNotice(`Textura de tejado «${asset.cleanName}» lista.`);
    },
    [folderHandles, showNotice]
  );

  const handlePickRoofObjectAsset = useCallback(
    (asset: EditorAssetRecord) => {
      const assetRef = {
        folderId: asset.folderId,
        relativePath: asset.relativePath,
        name: asset.cleanName
      };
      localEditorTextureLoader.loadPortalTexture(assetRef, folderHandles).catch(() => {});
      setRoofSettings((prev) => ({ ...prev, objectAssetRef: assetRef }));
      showNotice(`Objeto de tejado «${asset.cleanName}» listo para colocar.`);
    },
    [folderHandles, showNotice]
  );

  const handleUpdateSelectedRoof = (patch: Partial<EditorRoofZone>) => {
    if (!mapDoc || !selectedRoofId) return;
    const next = (mapDoc.roofs || []).map((r) =>
      r.id === selectedRoofId ? updateRoofZoneProperties(r, patch) : r
    );
    handleRoofsChange(next, true);
  };

  const handleDeleteRoof = (id: string) => {
    if (!mapDoc) return;
    const next = deleteRoofZoneById(mapDoc.roofs || [], id);
    if (selectedRoofId === id) setSelectedRoofId(null);
    handleRoofsChange(next, true);
  };

  const handleToggleLayerVisibility = useCallback((key: EditorLayerVisibilityKey) => {
    setLayerVisibility((prev) => toggleLayerVisibility(prev, key));
  }, []);

  // PRIORIDAD: Crear paredes de visión editables alrededor de un objeto/edificio desde su canal alfa
  const handleCreateWallsAroundSelectedObject = useCallback(async () => {
    const curr = mapDocRef.current;
    if (!curr || selectedObjectIds.length !== 1) return;
    const targetObj = (curr.objects || []).find((o) => o.id === selectedObjectIds[0]);
    if (!targetObj) return;

    const rgba = await readLocalObjectImageRgba(targetObj.assetRef, folderHandles, 256);
    if (!rgba) {
      showNotice(
        'No se pudo leer la imagen del objeto. Comprueba que la carpeta local esté conectada.'
      );
      return;
    }

    const generated = buildWallsFromObjectAlpha({
      object: targetObj,
      rgbaData: rgba.rgbaData,
      imageWidth: rgba.width,
      imageHeight: rgba.height,
      wallAssetRef: wallSettings.assetRef,
      existingWallsCount: (curr.walls || []).length
    });

    if (generated.length === 0) {
      showNotice('No se detectó un contorno opaco suficiente en la imagen del objeto.');
      return;
    }

    const nextWalls = [...(curr.walls || []), ...generated];
    handleWallsChange(nextWalls, true);
    showNotice(
      `Paredes creadas alrededor de «${targetObj.assetRef.name || 'objeto'}» (${generated.length} contorno${
        generated.length > 1 ? 's' : ''
      }, editables y listas para puertas).`
    );
  }, [folderHandles, handleWallsChange, selectedObjectIds, showNotice, wallSettings.assetRef]);

  // Asignación rápida de assets del explorador local:
  // - Terreno -> asigna a la ranura activa y deja activo el Pincel (o suelo de cueva si estás en Cuevas).
  // - Patrones / Caminos / Paredes / Puertas -> solo modifica un elemento existente si estás en modo "Editar" (`*_select`),
  //   mostrando aviso con Ctrl+Z; en cualquier otro caso la fija como textura activa para el próximo trazo.
  const handleActivateAssetForTool = useCallback(
    (asset: EditorAssetRecord) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      const toolType = getEffectiveAssetToolType(asset);
      const decision = resolveAssetActivationAction(toolType, activeTool);

      if (!decision.supported) {
        showNotice(decision.notice || 'Este tipo de asset llegará en la próxima fase.');
        return;
      }

      const assetRef = {
        folderId: asset.folderId,
        relativePath: asset.relativePath,
        name: asset.cleanName
      };

      const switchedTool = Boolean(decision.nextTool && decision.nextTool !== activeTool);
      if (switchedTool && decision.nextTool) {
        clearSelections();
        setActiveTool(decision.nextTool);
        setActiveLevel((prev) => getLevelForTool(decision.nextTool!, prev));
        setExplorerSyncVersion((v) => v + 1);
      }

      if (decision.action === 'object') {
        setObjectBrushSettings((prev) => ({ ...prev, selectedAssetRefs: [assetRef] }));
        localEditorTextureLoader.loadPortalTexture(assetRef, folderHandles).catch(() => {});
        showNotice(`Objeto «${asset.cleanName}» listo para pintar.`);
        return;
      }

      if (decision.action === 'wall') {
        setWallSettings((prev) => ({ ...prev, assetRef }));
        localEditorTextureLoader.loadPathTexture(assetRef, folderHandles).catch(() => {});
        if (!switchedTool && shouldApplyTextureToSelectedElement(activeTool, 'wall', selectedWallId)) {
          const nextWalls = (curr.walls || []).map((w) =>
            w.id === selectedWallId ? { ...w, assetRef } : w
          );
          handleWallsChange(nextWalls, true);
          showNotice(getTextureChangedUndoNotice('wall'));
        } else {
          showNotice(`Pared «${asset.cleanName}» lista para dibujar.`);
        }
        return;
      }

      if (decision.action === 'portal') {
        const inferredKind = inferPortalKindFromAssetName(asset.cleanName, asset.relativePath);
        setPortalSettings((prev) => ({ ...prev, assetRef, kind: inferredKind }));
        localEditorTextureLoader.loadPortalTexture(assetRef, folderHandles).catch(() => {});
        if (!switchedTool && shouldApplyTextureToSelectedElement(activeTool, 'portal', selectedPortalId)) {
          const nextPortals = (curr.portals || []).map((p) =>
            p.id === selectedPortalId ? updatePortalProperties(p, { assetRef }) : p
          );
          handlePortalsChange(nextPortals, true);
          showNotice(getTextureChangedUndoNotice('portal'));
        } else {
          showNotice(
            `${inferredKind === 'window' ? 'Ventana' : 'Puerta'} «${asset.cleanName}» lista para colocar.`
          );
        }
        return;
      }

      if (decision.action === 'path') {
        const naturalWidth = asset.height && asset.height > 0 ? asset.height : DEFAULT_PATH_WIDTH_PX;
        setPathSettings((prev) => ({ ...prev, assetRef, widthPx: naturalWidth }));
        localEditorTextureLoader
          .loadPathTexture(assetRef, folderHandles)
          .then((tex) => {
            if (tex && tex.height > 0 && !asset.height) {
              setPathSettings((prev) =>
                prev.assetRef?.relativePath === assetRef.relativePath
                  ? { ...prev, widthPx: tex.height }
                  : prev
              );
            }
          })
          .catch(() => {});

        if (!switchedTool && shouldApplyTextureToSelectedElement(activeTool, 'path', selectedPathId)) {
          pushUndoSnapshot();
          const nextPaths = (curr.paths || []).map((p) =>
            p.id === selectedPathId ? { ...p, assetRef } : p
          );
          const nextDoc = { ...curr, paths: nextPaths };
          setMapDoc(nextDoc);
          scheduleAutosave(nextDoc);
          showNotice(getTextureChangedUndoNotice('path'));
        } else {
          showNotice(`Camino «${asset.cleanName}» listo para dibujar.`);
        }
        return;
      }

      if (decision.action === 'terrain') {
        const isCaveMode = activeTool.startsWith('cave_');
        const slotIndex = isCaveMode
          ? curr.caves?.floorSlotIndex ?? 0
          : brushSettings.activeSlotIndex;
        pushUndoSnapshot();
        const nextSlots = curr.terrain.slots.map((s) =>
          s.index === slotIndex ? { ...s, assetRef } : s
        );
        const nextDoc: EditorMapRecord = {
          ...curr,
          terrain: { ...curr.terrain, slots: nextSlots }
        };
        setMapDoc(nextDoc);
        setTerrainRevision((r) => r + 1);
        setCaveRevision((r) => r + 1);
        scheduleAutosave(nextDoc);
        localEditorTextureLoader.loadSeamlessTexture(assetRef, folderHandles).catch(() => {});
        if (isCaveMode) {
          showNotice(`«${asset.cleanName}» asignado al suelo de la cueva (Ranura ${slotIndex + 1}).`);
        } else {
          showNotice(`«${asset.cleanName}» asignado a Ranura ${slotIndex + 1} · Pincel listo.`);
        }
        return;
      }

      if (decision.action === 'pattern') {
        setPatternSettings((prev) => ({ ...prev, assetRef }));
        localEditorTextureLoader.loadSeamlessTexture(assetRef, folderHandles).catch(() => {});
        if (!switchedTool && shouldApplyTextureToSelectedElement(activeTool, 'pattern', selectedPatternId)) {
          const nextPatterns = curr.floorPatterns.map((p) =>
            p.id === selectedPatternId ? { ...p, assetRef } : p
          );
          pushUndoSnapshot();
          const nextDoc = { ...curr, floorPatterns: nextPatterns };
          setMapDoc(nextDoc);
          scheduleAutosave(nextDoc);
          showNotice(getTextureChangedUndoNotice('pattern'));
        } else {
          showNotice(`Patrón «${asset.cleanName}» listo para dibujar.`);
        }
      }
    },
    [
      activeTool,
      brushSettings.activeSlotIndex,
      folderHandles,
      selectedPatternId,
      selectedPathId,
      selectedWallId,
      selectedPortalId,
      clearSelections,
      handleWallsChange,
      handlePortalsChange,
      pushUndoSnapshot,
      scheduleAutosave,
      showNotice
    ]
  );

  const handleSelectGlobalSearchResult = useCallback(
    (item: GlobalSearchResultItem) => {
      clearSelections();
      setRoofModeActive(false);
      setActiveLevel(item.targetLevel);
      setActiveTool(item.targetTool);
      setExplorerSyncVersion((v) => v + 1);

      if (item.group === 'liquid' && item.liquidType) {
        setLiquidBrushSettings((prev) => ({ ...prev, liquidType: item.liquidType! }));
        showNotice(`Pincel de líquido «${item.label}» activo (Nivel 6).`);
        return;
      }

      if (item.group === 'light' && item.lightPreset) {
        const lp = item.lightPreset;
        setLightSettings({
          color: lp.color,
          brightRadiusCells: lp.brightRadiusCells,
          dimRadiusCells: lp.dimRadiusCells,
          intensity: lp.intensity,
          flicker: lp.flicker,
          shadows: lp.shadows
        });
        showNotice(`Preset de luz «${lp.label}» listo para colocar (Nivel 7).`);
        return;
      }

      const asset = item.asset;
      if (!asset) return;
      const assetRef = {
        folderId: asset.folderId,
        relativePath: asset.relativePath,
        name: asset.cleanName
      };

      if (item.group === 'terrain') {
        const curr = mapDocRef.current;
        const targetSlot =
          curr && !curr.terrain.slots[0]?.assetRef ? 0 : brushSettings.activeSlotIndex;
        handleAssignTerrainAssetToSlot(targetSlot, asset);
        return;
      }

      if (item.group === 'floor') {
        setPatternSettings((prev) => ({ ...prev, assetRef }));
        localEditorTextureLoader.loadSeamlessTexture(assetRef, folderHandles).catch(() => {});
        showNotice(`Suelo «${asset.cleanName}» activo (Nivel 3).`);
        return;
      }

      if (item.group === 'path') {
        const naturalWidth =
          asset.height && asset.height > 0 ? asset.height : DEFAULT_PATH_WIDTH_PX;
        setPathSettings((prev) => ({ ...prev, assetRef, widthPx: naturalWidth }));
        localEditorTextureLoader.loadPathTexture(assetRef, folderHandles).catch(() => {});
        showNotice(`Camino «${asset.cleanName}» listo para trazar (Nivel 6).`);
        return;
      }

      if (item.group === 'object') {
        setObjectBrushSettings((prev) => ({ ...prev, selectedAssetRefs: [assetRef] }));
        localEditorTextureLoader.loadPortalTexture(assetRef, folderHandles).catch(() => {});
        showNotice(
          `Objeto «${asset.cleanName}» activo en Nivel ${item.targetLevel} (${
            item.targetLevel === 5 ? 'Interior' : 'Exterior'
          }).`
        );
        return;
      }

      if (item.group === 'wall_portal') {
        if (item.targetTool === 'portal_place') {
          const inferredKind = inferPortalKindFromAssetName(asset.cleanName, asset.relativePath);
          setPortalSettings((prev) => ({ ...prev, assetRef, kind: inferredKind }));
          localEditorTextureLoader.loadPortalTexture(assetRef, folderHandles).catch(() => {});
          showNotice(
            `${inferredKind === 'window' ? 'Ventana' : 'Puerta'} «${asset.cleanName}» lista (Nivel 4).`
          );
        } else {
          setWallSettings((prev) => ({ ...prev, assetRef }));
          localEditorTextureLoader.loadPathTexture(assetRef, folderHandles).catch(() => {});
          showNotice(`Pared «${asset.cleanName}» lista para dibujar (Nivel 4).`);
        }
      }
    },
    [
      brushSettings.activeSlotIndex,
      clearSelections,
      folderHandles,
      handleAssignTerrainAssetToSlot,
      showNotice
    ]
  );

  const handleFolderReconnected = useCallback(
    (folderId: string) => {
      localEditorTextureLoader.clearFolderCache(folderId);
      setMissingTextureFiles((prev) => prev.filter((item) => item.folderId !== folderId));
      setTextureReloadVersion((v) => v + 1);
      setTerrainRevision((r) => r + 1);
      setFloorBrushRevision((r) => r + 1);
      setCaveRevision((r) => r + 1);
      showNotice('Carpeta reconectada: recargando texturas del mapa…');
    },
    [showNotice]
  );

  const handleRequestReconnectFolder = useCallback(
    (folderId: string) => {
      const fn = reconnectFolderRef.current;
      if (!fn) {
        showNotice('Abre el panel de Assets de la izquierda para reconectar la carpeta.');
        return;
      }
      fn(folderId).catch(() => {});
    },
    [showNotice]
  );

  const handleTextureMissingFile = useCallback((issue: EditorMissingTextureFile) => {
    setMissingTextureFiles((prev) => {
      if (prev.some((x) => x.key === issue.key)) return prev;
      return [...prev, issue];
    });
  }, []);

  const blockedFolders = useMemo(
    () =>
      detectBlockedFoldersForEditor(
        mapDoc,
        [
          patternSettings.assetRef,
          pathSettings.assetRef,
          wallSettings.assetRef,
          portalSettings.assetRef,
          ...objectBrushSettings.selectedAssetRefs
        ],
        folderStatuses
      ),
    [
      mapDoc,
      patternSettings.assetRef,
      pathSettings.assetRef,
      wallSettings.assetRef,
      portalSettings.assetRef,
      objectBrushSettings.selectedAssetRefs,
      folderStatuses
    ]
  );

  const canUndo = historyVersion >= 0 && historyRef.current.canUndo();
  const canRedo = historyVersion >= 0 && historyRef.current.canRedo();
  const snapActive = mapDoc?.snapToGrid ?? true;
  const losActive = mapDoc?.showLineOfSight ?? false;

  const activateButtonLabel = activeTool.startsWith('terrain_')
    ? `Asignar a Ranura ${brushSettings.activeSlotIndex + 1}`
    : activeTool.startsWith('object_')
    ? 'Usar en el pincel de objetos'
    : activeTool.startsWith('path_')
    ? 'Usar como textura de camino'
    : activeTool.startsWith('wall_')
    ? 'Usar como textura de pared'
    : activeTool.startsWith('portal_')
    ? 'Usar como textura de puerta/ventana'
    : activeTool.startsWith('cave_')
    ? `Asignar a suelo de cueva (Ranura ${(mapDoc?.caves?.floorSlotIndex ?? 0) + 1})`
    : 'Usar como textura de suelo';

  return (
    <div
      role="region"
      aria-label="Editor de mapas"
      style={{ overflowX: 'clip', overscrollBehavior: 'none' }}
      className="fixed inset-0 z-[60] isolate w-screen max-w-full bg-slate-950 text-slate-100 flex flex-col overflow-hidden"
    >
      {/* Barra superior propia del Editor de Mapas (compacta para pantallas desde 1280 px) */}
      <header
        style={{ overflowX: 'clip', overscrollBehavior: 'none', touchAction: 'pan-y' }}
        className="h-11 px-2.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0 select-none overflow-hidden"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <div className="flex items-center gap-1.5 text-amber-300 font-bold text-xs xl:text-sm shrink-0">
            <MapIcon className="w-4 h-4 shrink-0" />
            <span className="hidden lg:inline">Editor de mapas</span>
          </div>

          <div
            className="hidden 2xl:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-950/70 border border-emerald-700/60 text-[11px] font-medium text-emerald-300 shrink-0"
            title="Los assets del editor se leen desde carpetas locales de este ordenador y nunca se suben a Supabase ni a la Biblioteca del juego"
          >
            <HardDrive className="w-3.5 h-3.5 shrink-0" />
            <span>Assets locales de este ordenador</span>
          </div>

          {/* Nombre del mapa activo + Nuevo mapa + Mis mapas */}
          {mapDoc && (
            <input
              type="text"
              aria-label="Nombre del mapa actual"
              value={mapDoc.name}
              onChange={(e) => handleRenameMap(e.target.value)}
              className="w-32 sm:w-40 xl:w-48 bg-slate-950/90 border border-slate-700 rounded-md px-2 py-1 text-xs font-semibold text-white focus:outline-none focus:border-sky-500 min-w-0"
            />
          )}

          <button
            type="button"
            onClick={() => setNewMapModalOpen(true)}
            className="px-2 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            <span>Nuevo mapa</span>
          </button>

          <button
            type="button"
            onClick={() => {
              refreshSavedMapsList();
              setMyMapsModalOpen(true);
            }}
            className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
            <span>Mis mapas ({savedMaps.length})</span>
          </button>

          {mapDoc && (
            <button
              type="button"
              onClick={() => setMapSizeModalOpen(true)}
              className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0"
              title="Añadir o quitar casillas por cada lado o recortar al contenido"
            >
              <Maximize2 className="w-3.5 h-3.5 text-sky-400" />
              <span className="hidden md:inline">Tamaño del mapa</span>
            </button>
          )}

          {/* Buscador global (Ctrl/Cmd+K) */}
          <button
            type="button"
            onClick={() => setGlobalSearchOpen(true)}
            title="Buscador global: busca terrenos, suelos, caminos, paredes, puertas, objetos, líquidos y luces (Ctrl/Cmd+K)"
            aria-label="Abrir buscador global (Ctrl+K)"
            className="px-2.5 py-1 rounded-lg bg-slate-950/90 hover:bg-slate-800 border border-slate-700 hover:border-sky-500/70 text-slate-300 hover:text-white text-xs flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            <Search className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="hidden md:inline">Buscar…</span>
            <kbd className="hidden lg:inline-block px-1 py-0.2 rounded bg-slate-800 border border-slate-700 text-[10px] font-mono text-slate-400">
              ⌘K
            </kbd>
          </button>
        </div>

        {/* Imán + Líneas de visión + Deshacer/Rehacer + autoguardado + Volver al tablero */}
        <div className="flex items-center gap-1 shrink-0">
          {mapDoc && (
            <div className="flex items-center gap-1 mr-0.5">
              <button
                type="button"
                onClick={() => setLayersPanelOpen((o) => !o)}
                title="Mostrar u ocultar capas del mapa (terreno, suelos, objetos, paredes, tejados, luces)"
                aria-pressed={layersPanelOpen}
                className={`px-2 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  layersPanelOpen || Object.values(layerVisibility).some((v) => !v)
                    ? 'bg-sky-600/35 border-sky-400/80 text-sky-100'
                    : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Capas</span>
              </button>

              <button
                type="button"
                onClick={handleToggleSnap}
                title="Imán a la cuadrícula y vértices (tecla S)"
                aria-pressed={snapActive}
                className={`px-2 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  snapActive
                    ? 'bg-emerald-600/30 border-emerald-400/80 text-emerald-200'
                    : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                <Magnet className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Imán</span>
              </button>

              <button
                type="button"
                onClick={handleToggleLineOfSight}
                title="Vista Líneas de visión: paredes en rojo, puertas en azul, ventanas en verde (tecla L)"
                aria-pressed={losActive}
                className={`px-2 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  losActive
                    ? 'bg-rose-600/35 border-rose-400 text-rose-100'
                    : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Líneas de visión</span>
              </button>
            </div>
          )}

          <div className="flex items-center gap-1 mr-0.5">
            <button
              type="button"
              disabled={!canUndo}
              onClick={handleUndo}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed text-slate-200 cursor-pointer"
              title="Deshacer (Ctrl+Z)"
              aria-label="Deshacer"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={handleRedo}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed text-slate-200 cursor-pointer"
              title="Rehacer (Ctrl+Shift+Z)"
              aria-label="Rehacer"
            >
              <Redo2 className="w-4 h-4" />
            </button>
          </div>

          <span className="hidden xl:inline-flex items-center gap-1 text-[11px] text-slate-400 px-1">
            {saveState === 'saving' ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin text-sky-400" />
                <span>Guardando…</span>
              </>
            ) : (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                <span>Guardado</span>
              </>
            )}
          </span>

          {mapDoc && (
            <button
              type="button"
              onClick={() => setExportModalOpen(true)}
              title="Exportar a .dd2vtt o añadir a la Biblioteca del VTT para jugar este mapa"
              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">Exportar / Jugar</span>
            </button>
          )}

          <button
            type="button"
            disabled={isReturningToBoard}
            onClick={async () => {
              if (isReturningToBoard) return;
              const currentDoc = mapDocRef.current;
              const linkedBoardAssetId =
                currentDoc && openedForBoardMapRef.current?.editorMapId === currentDoc.id
                  ? openedForBoardMapRef.current.boardAssetId
                  : currentDoc?.exportedLibraryAssetId &&
                      useGameStore
                        .getState()
                        .game.entities.some(
                          (e) =>
                            e.type === 'map' &&
                            e.assetId === currentDoc.exportedLibraryAssetId
                        )
                    ? currentDoc.exportedLibraryAssetId
                    : null;

              setIsReturningToBoard(true);
              setReturnExportError(null);
              try {
                const res = await syncEditorMapOnReturn({
                  mapDoc: currentDoc,
                  linkedBoardAssetId,
                  hasEditsSinceOpen: hasEditsSinceOpenRef.current,
                  flushAutosave: () => flushAutosaveNow(currentDoc),
                  renderExport: (doc) =>
                    renderEditorMapForDd2vttExport(doc, {
                      exportPixelsPerGrid: getDefaultExportPixelsPerGrid(doc),
                      folderHandles,
                      layerVisibility,
                      cropToContent: false
                    }),
                  importToLibrary: (args) => importEditorDd2vttToLibrary(args)
                });

                if (res.status === 'updated') {
                  hasEditsSinceOpenRef.current = false;
                  useUIStore
                    .getState()
                    .addToast(BOARD_MAP_UPDATED_NOTICE, 'success', 3500);
                  setMapEditorOpen(false);
                } else if (res.status === 'no_changes') {
                  setMapEditorOpen(false);
                } else {
                  setReturnExportError(res.message);
                }
              } finally {
                setIsReturningToBoard(false);
              }
            }}
            title="Volver al tablero (si editaste el mapa del tablero, se actualizará automáticamente)"
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-60 border border-slate-600 text-xs font-semibold text-white flex items-center gap-1 transition-colors cursor-pointer shrink-0"
          >
            {isReturningToBoard ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ArrowLeft className="w-3.5 h-3.5" />
            )}
            <span>{isReturningToBoard ? 'Actualizando…' : 'Volver'}</span>
          </button>
        </div>
      </header>

      {/* Aviso de error al sincronizar al volver: el proyecto ya está guardado y el tablero no se tocó */}
      {returnExportError && (
        <div
          role="alert"
          className="fixed top-14 left-1/2 -translate-x-1/2 z-[80] px-3.5 py-2 rounded-lg bg-rose-950/95 border border-rose-500/70 text-xs text-rose-100 shadow-2xl flex items-center gap-3 max-w-[92vw]"
        >
          <span>
            No se pudo actualizar el mapa en el tablero ({returnExportError}). Tu proyecto está guardado.
          </span>
          <button
            type="button"
            onClick={() => {
              setReturnExportError(null);
              setMapEditorOpen(false);
            }}
            className="px-2 py-1 rounded bg-rose-700 hover:bg-rose-600 text-white font-semibold shrink-0 cursor-pointer"
          >
            Volver sin cambios
          </button>
        </div>
      )}

      {/* Aviso breve flotante */}
      {notice && (
        <div
          role="status"
          className="fixed top-14 left-1/2 -translate-x-1/2 z-[75] px-3 py-1.5 rounded-lg bg-slate-900/95 border border-sky-500/60 text-xs text-sky-100 shadow-xl pointer-events-none"
        >
          {notice}
        </div>
      )}

      {/* Área principal: Barra de niveles (1-7) + Biblioteca avanzada (plegada por defecto) + Lienzo + Panel contextual */}
      <div
        style={{ overflowX: 'clip', overscrollBehavior: 'none' }}
        className="relative flex-1 min-h-0 min-w-0 w-full flex overflow-hidden"
      >
        {mapDoc?.baseImage &&
          autoGridDetection &&
          (autoGridDetection.confidence === 'high' || autoGridDetection.confidence === 'medium') && (
            <div
              role="status"
              aria-label="Resultado de detección automática de cuadrícula"
              className="absolute top-3 left-1/2 -translate-x-1/2 z-30 rounded-xl bg-slate-950/95 border border-emerald-500/80 px-3.5 py-2 shadow-2xl text-slate-100 text-xs flex items-center gap-2.5 max-w-[92%]"
            >
              <span className="font-semibold text-emerald-300">
                {formatGridDetectionLabel(autoGridDetection)} ✓
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-900/80 text-emerald-200">
                {autoGridDetection.confidence === 'high' ? 'Confianza alta' : 'Confianza media'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setAutoGridDetection(null);
                  showNotice('Cuadrícula confirmada.');
                }}
                className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
              >
                Aceptar
              </button>
              <button
                type="button"
                onClick={() => {
                  setAutoGridDetection(null);
                  setRightPanelCollapsed(false);
                }}
                className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-semibold cursor-pointer"
              >
                Ajustar
              </button>
            </div>
          )}
        <EditorLevelRail
          activeLevel={activeLevel}
          onSelectLevel={handleSelectLevel}
          universalSelectActive={activeTool === 'universal_select'}
          onActivateUniversalSelect={() => handleSelectTool('universal_select')}
          roofModeActive={roofModeActive}
          onActivateRoofLayer={handleActivateRoofLayer}
          advancedLibraryOpen={!leftPanelCollapsed}
          onToggleAdvancedLibrary={() => setLeftPanelCollapsed((c) => !c)}
          indexedAssetCount={indexedAssets.length}
        />

        <LocalAssetExplorer
          onFolderHandlesChange={setFolderHandles}
          onFolderStatusesChange={setFolderStatuses}
          onIndexedAssetsChange={setIndexedAssets}
          reconnectFolderRef={reconnectFolderRef}
          onFolderReconnected={handleFolderReconnected}
          onActivateAssetForTool={handleActivateAssetForTool}
          activateButtonLabel={activateButtonLabel}
          activeTool={activeTool}
          activeTerrainSlotIndex={brushSettings.activeSlotIndex}
          caveFloorSlotIndex={mapDoc?.caves?.floorSlotIndex ?? 0}
          toolSyncVersion={explorerSyncVersion}
          collapsed={leftPanelCollapsed}
          hideWhenCollapsed={true}
          onToggleCollapse={() => setLeftPanelCollapsed((c) => !c)}
        />

        {mapDoc ? (
          <MapEditorCanvas
            mapDoc={mapDoc}
            activeLevel={activeLevel}
            terrainRevision={terrainRevision}
            floorBrushRevision={floorBrushRevision}
            liquidRevision={liquidRevision}
            caveRevision={caveRevision}
            folderHandles={folderHandles}
            activeTool={activeTool}
            brushSettings={brushSettings}
            floorBrushSettings={floorBrushSettings}
            liquidBrushSettings={liquidBrushSettings}
            objectBrushSettings={objectBrushSettings}
            patternSettings={patternSettings}
            pathSettings={pathSettings}
            wallSettings={wallSettings}
            caveSettings={caveSettings}
            portalSettings={portalSettings}
            lightSettings={lightSettings}
            roofSettings={roofSettings}
            previewDarkness={previewDarkness}
            onTogglePreviewDarkness={() => setPreviewDarkness((v) => !v)}
            layerVisibility={layerVisibility}
            onToggleLayerVisibility={handleToggleLayerVisibility}
            layersPanelOpen={layersPanelOpen}
            onToggleLayersPanel={() => setLayersPanelOpen((o) => !o)}
            onActivateRoofLayer={handleActivateRoofLayer}
            selectedPatternId={selectedPatternId}
            selectedPathId={selectedPathId}
            selectedWallId={selectedWallId}
            selectedWallVertexIndex={selectedWallVertexIndex}
            selectedPortalId={selectedPortalId}
            selectedObjectIds={selectedObjectIds}
            selectedLightId={selectedLightId}
            selectedRoofId={selectedRoofId}
            selectedLiquidBlobId={selectedLiquidBlobId}
            onSelectPattern={setSelectedPatternId}
            onSelectPath={setSelectedPathId}
            onSelectWall={handleSelectWall}
            onSelectPortal={setSelectedPortalId}
            onSelectObjects={setSelectedObjectIds}
            onSelectLight={setSelectedLightId}
            onSelectRoof={setSelectedRoofId}
            onSelectLiquidBlob={setSelectedLiquidBlobId}
            onDeleteUniversalElement={handleDeleteUniversalElement}
            onClearElementGroup={handleClearElementGroup}
            onReplaceMapEntities={handleReplaceMapEntities}
            onPickTerrainSlot={(slotIndex) => {
              setBrushSettings((prev) => ({ ...prev, activeSlotIndex: slotIndex }));
              handleSelectTool('terrain_brush');
              showNotice(`Cuentagotas: Ranura ${slotIndex + 1} seleccionada.`);
            }}
            onBeforeMutate={pushUndoSnapshot}
            onTerrainMutated={handleTerrainMutated}
            onFloorBrushMutated={handleFloorBrushMutated}
            onLiquidMutated={handleLiquidMutated}
            onCaveMutated={handleCaveMutated}
            onFloorPatternsChange={handleFloorPatternsChange}
            onFloorTilesChange={handleFloorTilesChange}
            onPathsChange={handlePathsChange}
            onWallsChange={handleWallsChange}
            onCreateRoom={handleCreateRoom}
            roomCreateRoof={roomCreateRoof}
            onPortalsChange={handlePortalsChange}
            onObjectsChange={handleObjectsChange}
            onRoofsChange={handleRoofsChange}
            onLightsChange={handleLightsChange}
            onToggleGrid={handleToggleGrid}
            onToggleSnap={handleToggleSnap}
            onToggleLineOfSight={handleToggleLineOfSight}
            onChangeBrushSize={(sizeCells) =>
              setBrushSettings((prev) => ({ ...prev, sizeCells }))
            }
            onChangeFloorBrushSize={(sizeCells) =>
              setFloorBrushSettings((prev) => ({ ...prev, sizeCells }))
            }
            onChangeLiquidBrushSize={(sizeCells) =>
              setLiquidBrushSettings((prev) => ({ ...prev, sizeCells }))
            }
            onChangeObjectBrushRadius={(brushRadiusCells) =>
              setObjectBrushSettings((prev) => ({ ...prev, brushRadiusCells }))
            }
            onChangeFloorBrushMode={(mode) =>
              setFloorBrushSettings((prev) => ({ ...prev, mode }))
            }
            onChangeLiquidBrushMode={(mode) =>
              setLiquidBrushSettings((prev) => ({ ...prev, mode }))
            }
            onChangeObjectBrushMode={(mode) =>
              setObjectBrushSettings((prev) => ({ ...prev, mode }))
            }
            indexedAssetDimensions={indexedAssetDimensions}
            wandSettings={wandSettings}
            onChangeWandSettings={(patch) =>
              setWandSettings((prev) => ({ ...prev, ...patch }))
            }
            onApplyGridCalibration={handleApplyGridCalibration}
            onNudgeImageGridOffset={handleNudgeImageGridOffset}
            onSelectTool={handleSelectTool}
            onSelectLevel={handleSelectLevel}
            onChangePortalSettings={(patch) =>
              setPortalSettings((prev) => ({ ...prev, ...patch }))
            }
            wheelMode={wheelMode}
            onChangeWheelMode={handleChangeWheelMode}
            canvasWrapperRef={canvasWrapperRef}
            canvasPinchWheelRef={canvasPinchWheelRef}
            folderStatuses={folderStatuses}
            textureReloadVersion={textureReloadVersion}
            blockedFolders={blockedFolders}
            missingTextureFiles={missingTextureFiles}
            onReconnectFolder={handleRequestReconnectFolder}
            onTextureMissingFile={handleTextureMissingFile}
            onDismissMissingFiles={() => setMissingTextureFiles([])}
            pageZoomedWarning={pageZoomedWarning}
            firstStepsGuide={firstStepsGuide}
            onDismissFirstStepsGuide={handleDismissFirstStepsGuide}
            onNotice={showNotice}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center text-xs text-slate-400">
            Cargando documento de mapa…
          </div>
        )}

        {mapDoc && (
          <MapEditorToolsPanel
            activeLevel={activeLevel}
            mapDoc={mapDoc}
            activeTool={activeTool}
            onSelectTool={handleSelectTool}
            onOpenAdvancedLibrary={() => setLeftPanelCollapsed(false)}
            terrainAssets={terrainAssets}
            patternAssets={patternAssets}
            wallAssets={wallAssets}
            portalAssets={portalAssets}
            pathAssets={pathAssets}
            objectAssets={objectAssets}
            folderHandles={folderHandles}
            brushSettings={brushSettings}
            onChangeBrushSettings={(patch) =>
              setBrushSettings((prev) => ({ ...prev, ...patch }))
            }
            onSelectTerrainSlot={handleSelectTerrainSlot}
            onAssignTerrainAssetToSlot={handleAssignTerrainAssetToSlot}
            onUpdateSlotScale={handleUpdateSlotScale}
            onClearTerrainSlot={handleClearTerrainSlot}
            onFillWholeMapWithActiveSlot={handleFillWholeMapWithActiveSlot}
            onToggleVoidBackground={handleToggleVoidBackground}
            onToggleCropToContentOnExport={handleToggleCropToContentOnExport}
            objectBrushSettings={objectBrushSettings}
            onChangeObjectBrushSettings={(patch) =>
              setObjectBrushSettings((prev) => ({ ...prev, ...patch }))
            }
            onPickObjectAsset={handlePickObjectAsset}
            selectedObjectIds={selectedObjectIds}
            onRotateSelectedObjects={handleRotateSelectedObjects}
            onScaleSelectedObject={handleScaleSelectedObject}
            onChangeSelectedObjectsTone={handleChangeSelectedObjectsTone}
            onResetSelectedObjectsTone={handleResetSelectedObjectsTone}
            onToggleSelectedObjectsShadow={handleToggleSelectedObjectsShadow}
            onDuplicateSelectedObjects={handleDuplicateSelectedObjects}
            onDeleteSelectedObjects={handleDeleteSelectedObjects}
            onCreateWallsAroundSelectedObject={handleCreateWallsAroundSelectedObject}
            floorBrushSettings={floorBrushSettings}
            onChangeFloorBrushSettings={(patch) =>
              setFloorBrushSettings((prev) => ({ ...prev, ...patch }))
            }
            onClearFloorBrush={handleClearFloorBrush}
            patternSettings={patternSettings}
            onChangePatternSettings={(patch) =>
              setPatternSettings((prev) => ({ ...prev, ...patch }))
            }
            onPickPatternAsset={handleActivateAssetForTool}
            selectedPatternId={selectedPatternId}
            onSelectPattern={setSelectedPatternId}
            onUpdateSelectedPattern={handleUpdateSelectedPattern}
            onDeletePattern={handleDeletePattern}
            onClearFloorTiles={handleClearFloorTiles}
            liquidBrushSettings={liquidBrushSettings}
            onChangeLiquidBrushSettings={(patch) =>
              setLiquidBrushSettings((prev) => ({ ...prev, ...patch }))
            }
            onChangeLiquidFillMode={handleChangeLiquidFillMode}
            onPickLiquidTextureAsset={handlePickLiquidTextureAsset}
            onToggleLiquidAnimate={handleToggleLiquidAnimate}
            onClearLiquid={handleClearLiquid}
            pathSettings={pathSettings}
            onChangePathSettings={(patch) =>
              setPathSettings((prev) => ({ ...prev, ...patch }))
            }
            onPickPathAsset={handleActivateAssetForTool}
            selectedPathId={selectedPathId}
            onSelectPath={setSelectedPathId}
            onUpdateSelectedPath={handleUpdateSelectedPath}
            onDeletePath={handleDeletePath}
            wallSettings={wallSettings}
            onChangeWallSettings={(patch) =>
              setWallSettings((prev) => ({ ...prev, ...patch }))
            }
            onPickWallAsset={handleActivateAssetForTool}
            selectedWallId={selectedWallId}
            selectedWallVertexIndex={selectedWallVertexIndex}
            onSelectWall={handleSelectWall}
            onUpdateSelectedWall={handleUpdateSelectedWall}
            onToggleSelectedWallClosed={handleToggleSelectedWallClosed}
            onSplitSelectedWall={handleSplitSelectedWall}
            onDeleteWall={handleDeleteWall}
            caveSettings={caveSettings}
            onChangeCaveSettings={(patch) =>
              setCaveSettings((prev) => ({ ...prev, ...patch }))
            }
            onUpdateCaveFloorSlot={handleUpdateCaveFloorSlot}
            onUpdateCaveIrregularity={handleUpdateCaveIrregularity}
            onClearCave={handleClearCave}
            portalSettings={portalSettings}
            onChangePortalSettings={(patch) =>
              setPortalSettings((prev) => ({ ...prev, ...patch }))
            }
            onPickPortalAsset={handleActivateAssetForTool}
            selectedPortalId={selectedPortalId}
            onSelectPortal={setSelectedPortalId}
            onUpdateSelectedPortal={handleUpdateSelectedPortal}
            onDeletePortal={handleDeletePortal}
            lightSettings={lightSettings}
            onChangeLightSettings={(patch) =>
              setLightSettings((prev) => ({ ...prev, ...patch }))
            }
            selectedLightId={selectedLightId}
            onSelectLight={setSelectedLightId}
            onUpdateSelectedLight={handleUpdateSelectedLight}
            onDeleteLight={handleDeleteLight}
            previewDarkness={previewDarkness}
            onTogglePreviewDarkness={() => setPreviewDarkness((v) => !v)}
            roofModeActive={roofModeActive}
            roofSettings={roofSettings}
            onChangeRoofSettings={(patch) =>
              setRoofSettings((prev) => ({ ...prev, ...patch }))
            }
            onPickRoofTextureAsset={handlePickRoofTextureAsset}
            onPickRoofObjectAsset={handlePickRoofObjectAsset}
            selectedRoofId={selectedRoofId}
            onSelectRoof={setSelectedRoofId}
            onUpdateSelectedRoof={handleUpdateSelectedRoof}
            onDeleteRoof={handleDeleteRoof}
            selectedLiquidBlobId={selectedLiquidBlobId}
            roomCreateRoof={roomCreateRoof}
            onToggleRoomCreateRoof={setRoomCreateRoof}
            autoGridDetection={autoGridDetection}
            detectingBaseGrid={detectingBaseGrid}
            onAutoDetectBaseImageGrid={() => {
              void handleAutoDetectBaseImageGrid();
            }}
            onAcceptAutoGridDetection={() => {
              setAutoGridDetection(null);
              showNotice('Cuadrícula confirmada.');
            }}
            onDismissAutoGridDetection={() => {
              setAutoGridDetection(null);
              setRightPanelCollapsed(false);
            }}
            onApplyGridDimensions={handleApplyGridDimensions}
            onNudgeImageGridOffset={handleNudgeImageGridOffset}
            onDeleteSelectedUniversal={() => {
              const ref: UniversalElementRef | null = selectedRoofId
                ? { kind: 'roof', id: selectedRoofId }
                : selectedLightId
                ? { kind: 'light', id: selectedLightId }
                : selectedPathId
                ? { kind: 'path', id: selectedPathId }
                : selectedObjectIds.length > 0
                ? { kind: 'object', id: selectedObjectIds[0] }
                : selectedPortalId
                ? { kind: 'portal', id: selectedPortalId }
                : selectedWallId
                ? { kind: 'wall', id: selectedWallId }
                : selectedLiquidBlobId
                ? { kind: 'liquid', id: selectedLiquidBlobId }
                : null;
              if (ref) handleDeleteUniversalElement(ref);
            }}
            collapsed={rightPanelCollapsed}
            onToggleCollapse={() => setRightPanelCollapsed((c) => !c)}
          />
        )}
      </div>

      {/* Modales Nuevo mapa y Mis mapas */}
      <NewEditorMapModal
        isOpen={newMapModalOpen}
        onClose={() => setNewMapModalOpen(false)}
        onCreate={handleCreateNewMap}
      />
      <MyEditorMapsModal
        isOpen={myMapsModalOpen}
        maps={savedMaps}
        activeMapId={mapDoc?.id || null}
        onClose={() => setMyMapsModalOpen(false)}
        onOpenMap={handleOpenMap}
        onDuplicateMap={handleDuplicateMap}
        onDeleteMap={handleDeleteMap}
        onRequestNewMap={() => setNewMapModalOpen(true)}
      />
      {mapDoc && (
        <MapSizeModal
          isOpen={mapSizeModalOpen}
          cols={mapDoc.cols}
          rows={mapDoc.rows}
          pixelsPerGrid={mapDoc.pixelsPerGrid}
          onClose={() => setMapSizeModalOpen(false)}
          onResizeBySides={handleResizeMapBySides}
          onCropToContent={handleCropMapToContent}
        />
      )}
      <GlobalEditorSearchModal
        isOpen={globalSearchOpen}
        assets={indexedAssets}
        onClose={() => setGlobalSearchOpen(false)}
        onSelectResult={handleSelectGlobalSearchResult}
      />
      {mapDoc && (
        <ExportDd2vttModal
          isOpen={exportModalOpen}
          mapDoc={mapDoc}
          folderHandles={folderHandles}
          layerVisibility={layerVisibility}
          onClose={() => setExportModalOpen(false)}
          onPlayMapExported={async (
            exported: RenderedDd2vttExportResult,
            mode: 'check' | 'replace' | 'copy'
          ) => {
            const res = await importEditorDd2vttToLibrary({
              editorMapId: mapDoc.id,
              mapName: mapDoc.name,
              dd2vttJson: exported.jsonString,
              exportedLibraryAssetId: mapDoc.exportedLibraryAssetId,
              mode
            });
            if (res.status === 'conflict') {
              return { status: 'conflict' as const, existingName: res.existingName };
            }
            if (res.replaced) {
              hasEditsSinceOpenRef.current = false;
            }
            if (mapDoc.exportedLibraryAssetId !== res.assetId) {
              setMapDoc((prev) =>
                prev && prev.id === mapDoc.id
                  ? { ...prev, exportedLibraryAssetId: res.assetId }
                  : prev
              );
            }
            showNotice(
              res.replaced
                ? `Mapa «${res.name}» actualizado en la Biblioteca del VTT. Pulsa Volver para jugarlo.`
                : `Mapa «${res.name}» añadido a la Biblioteca del VTT. Pulsa Volver para ponerlo en partida.`
            );
            return { status: 'ok' as const, assetId: res.assetId };
          }}
          onNotice={showNotice}
        />
      )}
    </div>
  );
};

export default MapEditorApp;
