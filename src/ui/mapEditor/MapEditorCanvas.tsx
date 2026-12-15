import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Application,
  ColorMatrixFilter,
  Container,
  Graphics,
  Mesh,
  MeshGeometry,
  Sprite,
  Texture,
  TilingSprite
} from 'pixi.js';
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Crosshair, Eye, EyeOff, FolderKey, Grid as GridIcon, Home, Layers, Magnet, Moon, MousePointer2, Sparkles, Wand2, X, ZoomIn, ZoomOut } from 'lucide-react';
import type {
  EditorAssetRef,
  EditorFloorTileCell,
  EditorLayerVisibility,
  EditorLayerVisibilityKey,
  EditorLevelId,
  EditorLightSource,
  EditorLiquidPlacement,
  EditorLiquidType,
  EditorMapRecord,
  EditorObjectInstance,
  EditorObjectLayer,
  EditorPathShape,
  EditorPoint2D,
  EditorPortalKind,
  EditorPortalShape,
  EditorRoofZone,
  EditorWallShape,
  FloorPatternShape,
  SolidSegment
} from '../../types/mapEditor';
import type { EditorDirectoryHandleLike } from '../../modules/mapEditor/localAssetIndexer';
import { MAX_TERRAIN_SLOTS } from '../../modules/mapEditor/editorMapStorage';
import {
  applyTerrainBrushStamp,
  applyTerrainBrushStroke,
  DirtyMaskRect,
  fillTerrainMap,
  pickTerrainSlotAt,
  worldToMaskCoords
} from '../../modules/mapEditor/terrainBrushEngine';
import {
  createFloorPatternShape,
  createRectanglePoints,
  findTopmostFloorPatternAt,
  getPolygonBounds,
  translateFloorPattern,
  updateFloorPatternVertex
} from '../../modules/mapEditor/floorPatternHelpers';
import {
  buildPathRibbonMeshData,
  createEditorPathShape,
  DEFAULT_PATH_WIDTH_PX,
  findTopmostPathAt,
  samplePathSpline,
  simplifyFreehandPathPoints,
  translateEditorPath,
  updateEditorPathPoint
} from '../../modules/mapEditor/pathSplineEngine';
import {
  collectOtherShapeVertices,
  constrainAngle45,
  curveSegmentThroughMidpoint,
  expandShapeToPolyline,
  findClosestShapeSegment,
  getSegmentCount,
  getSegmentVisualMidpoint,
  insertPointOnShapeSegment,
  removePointFromShape,
  snapPointToGridAndShapes,
  updateSegmentCurveHandle
} from '../../modules/mapEditor/shapeEditingEngine';
import {
  buildWallRibbonMeshes,
  computeMapLineOfSightOverlay,
  computePortalSpriteLayout,
  createEditorPortalShape,
  createEditorWallShape,
  createFreestandingPortalShape,
  DEFAULT_PORTAL_WIDTH_PX,
  DEFAULT_WALL_THICKNESS_PX,
  findPortalEndpointHandleAt,
  findTopmostPortalAt,
  findTopmostWallAt,
  isFreestandingPortal,
  NO_WALL_FOR_PORTAL_MESSAGE,
  PortalPlacementPreview,
  resizePortalByEndpointDrag,
  resolvePortalPlacementPreview,
  resolvePortalWidthPxFromCells,
  snapPortalToNearestWall,
  translateEditorWall,
  updateEditorWallPoint,
  updatePortalProperties
} from '../../modules/mapEditor/wallAndPortalEngine';
import {
  applyWheelGestureToCamera,
  EditorWheelMode
} from '../../modules/mapEditor/canvasWheelNavigation';
import {
  computeEditorGridStrokeStyle,
  EditorGridPreferences,
  EditorGridTone,
  loadEditorGridPreferences,
  resolveEffectiveEditorGridPreferences,
  saveEditorGridPreferences
} from '../../modules/mapEditor/editorGridPreferences';
import {
  clientToCanvasLocal,
  clientToWorldPoint
} from '../../modules/mapEditor/canvasPointerProjection';
import {
  classifyTextureLoadFailure,
  EditorFolderStatusInfo,
  EditorMissingTextureFile,
  hasExpectedTextureAsset
} from '../../modules/mapEditor/editorTextureHealth';
import { PAGE_ZOOMED_NOTICE_TEXT } from '../../modules/mapEditor/editorPinchZoomGuard';
import {
  resolveTerrainPointerBrushMode,
  stepTerrainBrushSize
} from '../../modules/mapEditor/terrainPanelHelpers';
import {
  applyCaveBrushStamp,
  applyCaveBrushStroke,
  rebuildCaveContoursAndSolids,
  worldToCaveMaskCoords
} from '../../modules/mapEditor/caveEngine';
import { localEditorTextureLoader } from '../../modules/mapEditor/localEditorTextureLoader';
import {
  FirstStepsGuideState,
  getObjectLayerForLevel,
  resolveBrushEraserToggle
} from '../../modules/mapEditor/editorLevels';
import {
  createObjectRoofZone,
  createPolygonRoofZone,
  DEFAULT_LAYER_VISIBILITY,
  deleteRoofZoneById,
  findTopmostRoofAt,
  getEditorLayersForMap,
  translateRoofZone,
  updateRoofZoneProperties
} from '../../modules/mapEditor/roofAndLayersEngine';
import { renderGeneratedRoofToCanvas } from '../../modules/mapEditor/roofGeneratorEngine';
import {
  BaseImageRuntimeController,
  type DecodedBaseImagePayload
} from '../../modules/mapEditor/baseImageRuntimeController';
import {
  buildRoofsFromWandContours,
  buildWallsFromWandContours,
  computeGridCalibrationFromRect,
  DEFAULT_WALL_WAND_SETTINGS,
  fillRoomUntilWalls,
  GridCalibrationResult,
  WallWandSettings
} from '../../modules/mapEditor/imageMapEngine';
import {
  EditorElementGroupKey,
  EditorElementListItem,
  extractLiquidBlobComponents,
  findLiquidBlobAtWorldPoint,
  getElementBoundsInMap,
  hitTestUniversalElement,
  LiquidBlobComponent,
  translateUniversalElement,
  UniversalElementRef
} from '../../modules/mapEditor/editorElementsEngine';
import { EditorElementsListPanel } from './EditorElementsListPanel';
import {
  collectLightBlockerSegments,
  computeLightFlickerFactor,
  computeLightVisibilityPolygon,
  createEditorLight,
  deleteLightById,
  findTopmostLightAt,
  hexToRgbTuple,
  setLightPosition
} from '../../modules/mapEditor/lightEngine';
import {
  applyLiquidBrushStamp,
  applyLiquidBrushStroke,
  convertSolidSegmentsToLiquidMaskCoords,
  createEmptyLiquidData,
  hasPaintedLiquidPixels,
  LIQUID_PRESETS,
  LIQUID_TYPES,
  LiquidTextureSampler,
  renderLiquidToRgba,
  worldToLiquidMaskCoords
} from '../../modules/mapEditor/liquidEngine';
import {
  createRoomFloorAndWalls,
  snapPointToHalfGrid
} from '../../modules/mapEditor/roomBuilderEngine';
import {
  applyFloorBrushStamp,
  applyFloorBrushStroke,
  createEmptyFloorBrushData,
  ensureFloorBrushLayer,
  hasAnyPaintedFloorArea,
  worldToFloorMaskCoords
} from '../../modules/mapEditor/floorBrushEngine';
import {
  advanceLiveObjectScatterStroke,
  computePlaceRotationAngle,
  createPlacedObjectInstance,
  deleteObjectsByIds,
  duplicateObjects,
  eraseFloorTileAtCell,
  eraseObjectsInRadius,
  findObjectsInSelectionBox,
  findTopmostObjectAt,
  getObjectGizmoHandles,
  getSelectionGroupGizmoHandles,
  hasCustomObjectTone,
  LiveObjectScatterState,
  ObjectBrushSettings,
  paintFloorTileAtCell,
  resolveNativeObjectDisplaySize,
  rotateObjectsAroundCenter,
  scaleObjectsFromSnapshot,
  setObjectRotation,
  snapAngleToStepRad,
  startLiveObjectScatterStroke,
  stepObjectBrushRadiusCells,
  translateObjects
} from '../../modules/mapEditor/objectBrushEngine';

export type MapEditorToolId =
  | 'terrain_brush'
  | 'terrain_erase'
  | 'terrain_fill'
  | 'terrain_eyedropper'
  | 'floor_brush'
  | 'floor_tile_brush'
  | 'pattern_rect'
  | 'pattern_poly'
  | 'pattern_select'
  | 'path_draw'
  | 'path_points'
  | 'path_select'
  | 'liquid_brush'
  | 'wall_draw'
  | 'wall_rect'
  | 'wall_select'
  | 'room_rect'
  | 'room_poly'
  | 'cave_brush'
  | 'cave_erase'
  | 'portal_place'
  | 'portal_select'
  | 'object_brush'
  | 'object_place'
  | 'object_select'
  | 'light_place'
  | 'light_select'
  | 'roof_rect'
  | 'roof_poly'
  | 'roof_object_place'
  | 'roof_select'
  | 'image_calibrate'
  | 'wall_wand'
  | 'universal_select'
  | 'lights_placeholder';

export interface TerrainBrushSettings {
  activeSlotIndex: number;
  sizeCells: number;
  hardness: number;
  opacity: number;
}

export interface FloorBrushSettings {
  sizeCells: number;
  hardness: number;
  opacity: number;
  mode?: 'paint' | 'erase';
}

export interface LiquidBrushSettings {
  liquidType: EditorLiquidType;
  sizeCells: number;
  hardness: number;
  opacity: number;
  mode?: 'paint' | 'erase';
  respectWalls?: boolean;
  placement?: EditorLiquidPlacement;
}

export interface LightDraftSettings {
  color: string;
  brightRadiusCells: number;
  dimRadiusCells: number;
  intensity: number;
  flicker: boolean;
  shadows: boolean;
}

export interface RoofDraftSettings {
  assetRef: EditorAssetRef | null;
  objectAssetRef: EditorAssetRef | null;
  fillColor?: string;
  useFlatColor?: boolean;
  roofStyle?: import('../../types/mapEditor').EditorRoofStyle;
  roofMaterial?: import('../../types/mapEditor').EditorRoofMaterial;
  roofColor?: string;
  rotationDeg: number;
  scale: number;
  opacity: number;
  castShadow: boolean;
}

export interface FloorPatternDraftSettings {
  assetRef: EditorAssetRef | null;
  rotationDeg: number;
  scale: number;
  softEdge: boolean;
  softEdgePx: number;
  opacity: number;
}

export interface PathDraftSettings {
  assetRef: EditorAssetRef | null;
  widthPx: number;
  scale: number;
  flipSide: boolean;
  closed: boolean;
  opacity: number;
}

export interface WallDraftSettings {
  assetRef: EditorAssetRef | null;
  kind?: import('../../types/mapEditor').EditorWallKind;
  thicknessPx: number;
  castShadow: boolean;
  opacity: number;
}

export interface CaveBrushSettings {
  sizeCells: number;
}

export interface PortalDraftSettings {
  assetRef: EditorAssetRef | null;
  kind: EditorPortalKind;
  widthPx: number;
  /** Ancho por defecto en casillas (por defecto 1 casilla). */
  widthCells?: number;
  isOpen: boolean;
  flipped180: boolean;
  freestanding: boolean;
  angleDeg: number;
}

export interface MapEditorCanvasProps {
  mapDoc: EditorMapRecord;
  activeLevel: EditorLevelId;
  terrainRevision: number;
  floorBrushRevision: number;
  liquidRevision: number;
  caveRevision: number;
  folderHandles: Record<string, EditorDirectoryHandleLike | undefined>;
  activeTool: MapEditorToolId;
  brushSettings: TerrainBrushSettings;
  floorBrushSettings: FloorBrushSettings;
  liquidBrushSettings: LiquidBrushSettings;
  objectBrushSettings: ObjectBrushSettings;
  patternSettings: FloorPatternDraftSettings;
  pathSettings: PathDraftSettings;
  wallSettings: WallDraftSettings;
  caveSettings: CaveBrushSettings;
  portalSettings: PortalDraftSettings;
  lightSettings: LightDraftSettings;
  roofSettings?: RoofDraftSettings;
  previewDarkness: boolean;
  onTogglePreviewDarkness: () => void;
  layerVisibility?: EditorLayerVisibility;
  onToggleLayerVisibility?: (key: EditorLayerVisibilityKey) => void;
  layersPanelOpen?: boolean;
  onToggleLayersPanel?: () => void;
  onActivateRoofLayer?: () => void;
  selectedPatternId: string | null;
  selectedPathId: string | null;
  selectedWallId: string | null;
  selectedWallVertexIndex: number | null;
  selectedPortalId: string | null;
  selectedObjectIds: string[];
  selectedLightId: string | null;
  selectedRoofId?: string | null;
  selectedLiquidBlobId?: string | null;
  onSelectPattern: (id: string | null) => void;
  onSelectPath: (id: string | null) => void;
  onSelectWall: (id: string | null, vertexIndex?: number | null) => void;
  onSelectPortal: (id: string | null) => void;
  onSelectObjects: (ids: string[]) => void;
  onSelectLight: (id: string | null) => void;
  onSelectRoof?: (id: string | null) => void;
  onSelectLiquidBlob?: (id: string | null) => void;
  onDeleteUniversalElement?: (ref: UniversalElementRef) => void;
  onClearElementGroup?: (group: EditorElementGroupKey) => void;
  onReplaceMapEntities?: (nextDoc: EditorMapRecord, liquidChanged: boolean) => void;
  onPickTerrainSlot: (slotIndex: number) => void;
  onBeforeMutate: () => void;
  onTerrainMutated: () => void;
  onFloorBrushMutated: () => void;
  onLiquidMutated: () => void;
  onCaveMutated: () => void;
  onFloorPatternsChange: (nextPatterns: FloorPatternShape[], recordUndo?: boolean) => void;
  onFloorTilesChange: (nextTiles: EditorFloorTileCell[], recordUndo?: boolean) => void;
  onPathsChange: (nextPaths: EditorPathShape[], recordUndo?: boolean) => void;
  onWallsChange: (nextWalls: EditorWallShape[], recordUndo?: boolean) => void;
  onCreateRoom?: (
    floorPattern: FloorPatternShape | null,
    wall: EditorWallShape,
    roof?: EditorRoofZone | null
  ) => void;
  roomCreateRoof?: boolean;
  onPortalsChange: (nextPortals: EditorPortalShape[], recordUndo?: boolean) => void;
  onObjectsChange: (nextObjects: EditorObjectInstance[], recordUndo?: boolean) => void;
  onRoofsChange?: (nextRoofs: EditorRoofZone[], recordUndo?: boolean) => void;
  onLightsChange: (nextLights: EditorLightSource[], recordUndo?: boolean) => void;
  onToggleGrid: () => void;
  onToggleSnap: () => void;
  onToggleLineOfSight: () => void;
  onChangeBrushSize?: (nextSizeCells: number) => void;
  onChangeFloorBrushSize?: (nextSizeCells: number) => void;
  onChangeLiquidBrushSize?: (nextSizeCells: number) => void;
  onChangeObjectBrushRadius?: (nextRadiusCells: number) => void;
  onChangeFloorBrushMode?: (mode: 'paint' | 'erase') => void;
  onChangeLiquidBrushMode?: (mode: 'paint' | 'erase') => void;
  onChangeObjectBrushMode?: (mode: 'paint' | 'erase') => void;
  indexedAssetDimensions?: Readonly<Record<string, { width: number; height: number }>>;
  wandSettings?: WallWandSettings;
  onChangeWandSettings?: (patch: Partial<WallWandSettings>) => void;
  onApplyGridCalibration?: (result: GridCalibrationResult) => void;
  onNudgeImageGridOffset?: (dx: number, dy: number) => void;
  onSelectTool?: (tool: MapEditorToolId) => void;
  onSelectLevel?: (level: EditorLevelId) => void;
  onChangePortalSettings?: (patch: Partial<PortalDraftSettings>) => void;
  wheelMode: EditorWheelMode;
  onChangeWheelMode: (mode: EditorWheelMode) => void;
  canvasWrapperRef?: React.MutableRefObject<HTMLDivElement | null>;
  canvasPinchWheelRef?: React.MutableRefObject<((e: WheelEvent) => void) | null>;
  folderStatuses: Record<string, EditorFolderStatusInfo | undefined>;
  textureReloadVersion: number;
  blockedFolders: EditorFolderStatusInfo[];
  missingTextureFiles: EditorMissingTextureFile[];
  onReconnectFolder: (folderId: string) => void;
  onTextureMissingFile?: (issue: EditorMissingTextureFile) => void;
  onDismissMissingFiles?: () => void;
  pageZoomedWarning?: boolean;
  firstStepsGuide?: FirstStepsGuideState | null;
  onDismissFirstStepsGuide?: () => void;
  onNotice?: (message: string) => void;
}

const CHUNK_CELLS = 10;
const SOFT_MASK_MAX_DIM = 512;

interface MaskChunkRuntime {
  cx: number;
  cy: number;
  maskX0: number;
  maskY0: number;
  maskW: number;
  maskH: number;
  worldX: number;
  worldY: number;
  worldW: number;
  worldH: number;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  imageData: ImageData;
  texture: Texture;
  container: Container;
  tilingSprite: TilingSprite;
  maskSprite: Sprite;
}

interface SlotChunkGridRuntime {
  slotIndex: number;
  container: Container;
  chunks: MaskChunkRuntime[];
}

function createSoftPolygonMaskTexture(
  points: readonly EditorPoint2D[],
  minX: number,
  minY: number,
  width: number,
  height: number,
  softEdgePx: number
): { texture: Texture; padWorld: number } | null {
  if (typeof document === 'undefined' || width <= 0 || height <= 0) return null;
  const padWorld = Math.max(8, softEdgePx * 1.5);
  const fullW = width + padWorld * 2;
  const fullH = height + padWorld * 2;
  const scale = Math.min(1, SOFT_MASK_MAX_DIM / Math.max(fullW, fullH));
  const cw = Math.max(16, Math.round(fullW * scale));
  const ch = Math.max(16, Math.round(fullH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, cw, ch);
  const blurPx = Math.max(1, softEdgePx * scale * 0.65);

  ctx.save();
  try {
    ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
  } catch {
    // fallback
  }
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  points.forEach((pt, idx) => {
    const px = (pt.x - (minX - padWorld)) * scale;
    const py = (pt.y - (minY - padWorld)) * scale;
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  return { texture: Texture.from(canvas), padWorld };
}

export const MapEditorCanvas: React.FC<MapEditorCanvasProps> = ({
  mapDoc,
  activeLevel,
  terrainRevision,
  floorBrushRevision,
  liquidRevision,
  caveRevision,
  folderHandles,
  activeTool,
  brushSettings,
  floorBrushSettings,
  liquidBrushSettings,
  objectBrushSettings,
  patternSettings,
  pathSettings,
  wallSettings,
  caveSettings,
  portalSettings,
  lightSettings,
  roofSettings,
  previewDarkness,
  onTogglePreviewDarkness,
  layerVisibility = DEFAULT_LAYER_VISIBILITY,
  onToggleLayerVisibility,
  layersPanelOpen = false,
  onToggleLayersPanel,
  onActivateRoofLayer,
  selectedPatternId,
  selectedPathId,
  selectedWallId,
  selectedWallVertexIndex,
  selectedPortalId,
  selectedObjectIds,
  selectedLightId,
  selectedRoofId = null,
  selectedLiquidBlobId = null,
  onSelectPattern,
  onSelectPath,
  onSelectWall,
  onSelectPortal,
  onSelectObjects,
  onSelectLight,
  onSelectRoof,
  onSelectLiquidBlob,
  onDeleteUniversalElement,
  onClearElementGroup,
  onReplaceMapEntities,
  onPickTerrainSlot,
  onBeforeMutate,
  onTerrainMutated,
  onFloorBrushMutated,
  onLiquidMutated,
  onCaveMutated,
  onFloorPatternsChange,
  onFloorTilesChange,
  onPathsChange,
  onWallsChange,
  onCreateRoom,
  roomCreateRoof = false,
  onPortalsChange,
  onObjectsChange,
  onRoofsChange,
  onLightsChange,
  onToggleGrid,
  onToggleSnap,
  onToggleLineOfSight,
  onChangeBrushSize,
  onChangeFloorBrushSize,
  onChangeLiquidBrushSize,
  onChangeObjectBrushRadius,
  onChangeFloorBrushMode,
  onChangeLiquidBrushMode,
  onChangeObjectBrushMode,
  indexedAssetDimensions,
  wandSettings = DEFAULT_WALL_WAND_SETTINGS,
  onChangeWandSettings,
  onApplyGridCalibration,
  onNudgeImageGridOffset,
  onSelectTool,
  onSelectLevel,
  onChangePortalSettings,
  wheelMode,
  onChangeWheelMode,
  canvasWrapperRef,
  canvasPinchWheelRef,
  folderStatuses,
  textureReloadVersion,
  blockedFolders,
  missingTextureFiles,
  onReconnectFolder,
  onTextureMissingFile,
  onDismissMissingFiles,
  pageZoomedWarning = false,
  firstStepsGuide = null,
  onDismissFirstStepsGuide,
  onNotice
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const appRef = useRef<Application | null>(null);
  const worldRef = useRef<Container | null>(null);
  const mapBgRef = useRef<Graphics | null>(null);
  const baseImageLayerRef = useRef<Container | null>(null);
  const baseImageControllerRef = useRef<BaseImageRuntimeController<Sprite, Texture> | null>(null);
  const wandRgbaRef = useRef<{
    rgba: Uint8ClampedArray;
    width: number;
    height: number;
  } | null>(null);
  const wandPreviewLayerRef = useRef<Container | null>(null);
  const wandPreviewRuntimeRef = useRef<{
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    texture: Texture;
    sprite: Sprite;
    width: number;
    height: number;
  } | null>(null);
  const wandSeedsRef = useRef<Array<{ ix: number; iy: number }>>([]);
  const wandContoursRef = useRef<EditorPoint2D[][]>([]);
  const terrainLayerRef = useRef<Container | null>(null);
  const liquidLayerRef = useRef<Container | null>(null);
  const liquidRuntimeRef = useRef<{
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    imageData: ImageData;
    texture: Texture;
    sprite: Sprite;
    maskWidth: number;
    maskHeight: number;
  } | null>(null);
  const liquidAboveFloorLayerRef = useRef<Container | null>(null);
  const liquidAboveFloorRuntimeRef = useRef<{
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    imageData: ImageData;
    texture: Texture;
    sprite: Sprite;
    maskWidth: number;
    maskHeight: number;
  } | null>(null);
  const liquidPhaseRef = useRef(0);
  const exteriorObjectsLayerRef = useRef<Container | null>(null);
  const floorBrushLayerRef = useRef<Container | null>(null);
  const floorBrushGridsRef = useRef<Map<string, SlotChunkGridRuntime>>(new Map());
  const floorTilesLayerRef = useRef<Container | null>(null);
  const baseTerrainSpriteRef = useRef<TilingSprite | null>(null);
  const slotGridsRef = useRef<Map<number, SlotChunkGridRuntime>>(new Map());
  const caveLayerRef = useRef<Container | null>(null);
  const patternsLayerRef = useRef<Container | null>(null);
  const patternLiveLayerRef = useRef<Container | null>(null);
  const interiorObjectsLayerRef = useRef<Container | null>(null);
  const pathsLayerRef = useRef<Container | null>(null);
  const pathLiveLayerRef = useRef<Container | null>(null);
  const wallsLayerRef = useRef<Container | null>(null);
  const portalsLayerRef = useRef<Container | null>(null);
  const portalGhostLayerRef = useRef<Container | null>(null);
  const objectGhostLayerRef = useRef<Container | null>(null);
  const roofsLayerRef = useRef<Container | null>(null);
  const lightingLayerRef = useRef<Container | null>(null);
  const lightingRuntimeRef = useRef<{
    darkCanvas: HTMLCanvasElement;
    darkCtx: CanvasRenderingContext2D;
    darkTexture: Texture;
    darkSprite: Sprite;
    glowCanvas: HTMLCanvasElement;
    glowCtx: CanvasRenderingContext2D;
    glowTexture: Texture;
    glowSprite: Sprite;
    width: number;
    height: number;
  } | null>(null);
  const patternTempTexturesRef = useRef<Texture[]>([]);
  const gridGfxRef = useRef<Graphics | null>(null);
  const voidGridMaskRuntimeRef = useRef<{
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    texture: Texture;
    sprite: Sprite;
    width: number;
    height: number;
  } | null>(null);
  const losOverlayGfxRef = useRef<Graphics | null>(null);
  const brushPreviewContainerRef = useRef<Container | null>(null);
  const brushPreviewTilingRef = useRef<TilingSprite | null>(null);
  const brushPreviewMaskRef = useRef<Graphics | null>(null);
  const overlayGfxRef = useRef<Graphics | null>(null);

  const [pixiReady, setPixiReady] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(15);
  const [gridPrefs, setGridPrefs] = useState<EditorGridPreferences>(() =>
    loadEditorGridPreferences()
  );
  const updateGridPrefs = useCallback((partial: Partial<EditorGridPreferences>) => {
    setGridPrefs(saveEditorGridPreferences(partial));
  }, []);
  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [noWallHint, setNoWallHint] = useState<{ x: number; y: number; pinned: boolean } | null>(null);
  const [calibRect, setCalibRect] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [calibCols, setCalibCols] = useState(3);
  const [calibRows, setCalibRows] = useState(3);
  const [wandContourCount, setWandContourCount] = useState(0);
  const [wandWarning, setWandWarning] = useState<string | null>(null);
  const [layersPanelTab, setLayersPanelTab] = useState<'layers' | 'elements'>('layers');
  const hoveredElementRef = useRef<UniversalElementRef | null>(null);
  const selectedLiquidBlobIdRef = useRef<string | null>(selectedLiquidBlobId);
  selectedLiquidBlobIdRef.current = selectedLiquidBlobId;
  const calibRectRef = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  calibRectRef.current = calibRect;
  const calibGridCountsRef = useRef({ cols: 3, rows: 3 });
  calibGridCountsRef.current = { cols: calibCols, rows: calibRows };
  const wandSettingsRef = useRef<WallWandSettings>(wandSettings);
  wandSettingsRef.current = wandSettings;

  const cameraRef = useRef({ x: 0, y: 0, zoom: 0.15 });
  const lastViewportSizeRef = useRef<{ w: number; h: number } | null>(null);
  const spaceRef = useRef(false);
  const shiftRef = useRef(false);
  const altRef = useRef(false);

  const mapDocRef = useRef(mapDoc);
  mapDocRef.current = mapDoc;
  const activeLevelRef = useRef(activeLevel);
  activeLevelRef.current = activeLevel;
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const brushRef = useRef(brushSettings);
  brushRef.current = brushSettings;
  const floorBrushRef = useRef(floorBrushSettings);
  floorBrushRef.current = floorBrushSettings;
  const liquidBrushRef = useRef(liquidBrushSettings);
  liquidBrushRef.current = liquidBrushSettings;
  const objectBrushSettingsRef = useRef(objectBrushSettings);
  objectBrushSettingsRef.current = objectBrushSettings;
  const patternSettingsRef = useRef(patternSettings);
  patternSettingsRef.current = patternSettings;
  const pathSettingsRef = useRef(pathSettings);
  pathSettingsRef.current = pathSettings;
  const wallSettingsRef = useRef(wallSettings);
  const wheelModeRef = useRef<EditorWheelMode>(wheelMode);
  wheelModeRef.current = wheelMode;
  const folderStatusesRef = useRef(folderStatuses);
  folderStatusesRef.current = folderStatuses;
  const onTextureMissingFileRef = useRef(onTextureMissingFile);
  onTextureMissingFileRef.current = onTextureMissingFile;

  const reportTextureFailure = useCallback((ref: EditorAssetRef | null | undefined) => {
    const diag = classifyTextureLoadFailure(ref, folderStatusesRef.current);
    if (diag.reason === 'file_missing') {
      onTextureMissingFileRef.current?.({
        key: `${diag.folderId}::${diag.relativePath}`,
        folderId: diag.folderId,
        folderName: diag.folderName,
        relativePath: diag.relativePath,
        fileName: diag.fileName
      });
    }
  }, []);
  wallSettingsRef.current = wallSettings;
  const caveSettingsRef = useRef(caveSettings);
  caveSettingsRef.current = caveSettings;
  const portalSettingsRef = useRef(portalSettings);
  portalSettingsRef.current = portalSettings;
  const lightSettingsRef = useRef(lightSettings);
  lightSettingsRef.current = lightSettings;
  const roofSettingsRef = useRef<RoofDraftSettings>(
    roofSettings || {
      assetRef: null,
      objectAssetRef: null,
      rotationDeg: 0,
      scale: 1,
      opacity: 1,
      castShadow: true
    }
  );
  roofSettingsRef.current = roofSettings || roofSettingsRef.current;
  const roomCreateRoofRef = useRef(roomCreateRoof);
  roomCreateRoofRef.current = roomCreateRoof;
  const layerVisibilityRef = useRef<EditorLayerVisibility>(layerVisibility);
  layerVisibilityRef.current = layerVisibility;
  const previewDarknessRef = useRef(previewDarkness);
  previewDarknessRef.current = previewDarkness;
  const selectedPatternIdRef = useRef(selectedPatternId);
  selectedPatternIdRef.current = selectedPatternId;
  const selectedPathIdRef = useRef(selectedPathId);
  const selectedPathVertexRef = useRef<number | null>(null);
  if (selectedPathIdRef.current !== selectedPathId) {
    selectedPathVertexRef.current = null;
  }
  selectedPathIdRef.current = selectedPathId;
  const selectedWallIdRef = useRef(selectedWallId);
  selectedWallIdRef.current = selectedWallId;
  const selectedWallVertexRef = useRef(selectedWallVertexIndex);
  selectedWallVertexRef.current = selectedWallVertexIndex;
  const selectedPortalIdRef = useRef(selectedPortalId);
  selectedPortalIdRef.current = selectedPortalId;
  const selectedObjectIdsRef = useRef<string[]>(selectedObjectIds);
  selectedObjectIdsRef.current = selectedObjectIds;
  const selectedLightIdRef = useRef(selectedLightId);
  selectedLightIdRef.current = selectedLightId;
  const selectedRoofIdRef = useRef(selectedRoofId);
  selectedRoofIdRef.current = selectedRoofId;
  const folderHandlesRef = useRef(folderHandles);
  folderHandlesRef.current = folderHandles;

  const getActiveObjectLayer = useCallback((): EditorObjectLayer => {
    return getObjectLayerForLevel(activeLevelRef.current) || 'exterior';
  }, []);

  const indexedAssetDimsRef = useRef(indexedAssetDimensions);
  indexedAssetDimsRef.current = indexedAssetDimensions;

  const lookupObjectDimensions = useCallback(
    (ref: EditorAssetRef): { width: number; height: number } | null => {
      const tex = localEditorTextureLoader.getCachedTextureSync(ref, 'sprite');
      const texW = tex ? tex.source?.pixelWidth || tex.width : 0;
      const texH = tex ? tex.source?.pixelHeight || tex.height : 0;
      if (texW > 0 && texH > 0) {
        return { width: texW, height: texH };
      }
      const indexed = indexedAssetDimsRef.current?.[`${ref.folderId}::${ref.relativePath}`];
      if (indexed && indexed.width > 0 && indexed.height > 0) {
        return { width: indexed.width, height: indexed.height };
      }
      return null;
    },
    []
  );

  // Estado interactivo de puntero
  const panDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const paintingRef = useRef<{ lastMx: number; lastMy: number; dirty: boolean; mode: 'paint' | 'erase' } | null>(null);
  const floorBrushPaintingRef = useRef<{
    lastMx: number;
    lastMy: number;
    dirty: boolean;
    mode: 'paint' | 'erase';
    layerIndex: number;
  } | null>(null);
  const liquidPaintingRef = useRef<{
    lastMx: number;
    lastMy: number;
    dirty: boolean;
    mode: 'paint' | 'erase';
    placement: EditorLiquidPlacement;
    wallSegmentsInMaskCoords?: SolidSegment[];
  } | null>(null);
  const cavePaintingRef = useRef<{
    lastMx: number;
    lastMy: number;
    dirty: boolean;
    mode: 'paint' | 'erase';
  } | null>(null);
  const rectDraftRef = useRef<{ x0: number; y0: number; x1: number; y1: number; target: 'pattern' | 'wall' | 'room' | 'roof' | 'calibrate' } | null>(null);
  const polyDraftRef = useRef<EditorPoint2D[]>([]);
  const wallDraftRef = useRef<EditorPoint2D[]>([]);
  const roomPolyDraftRef = useRef<EditorPoint2D[]>([]);
  const roofPolyDraftRef = useRef<EditorPoint2D[]>([]);
  const pathFreehandRef = useRef<EditorPoint2D[] | null>(null);
  const pathPointsDraftRef = useRef<EditorPoint2D[]>([]);
  const portalHoverPreviewRef = useRef<PortalPlacementPreview | null>(null);

  const shapeDragRef = useRef<{
    shapeType: 'pattern' | 'path' | 'wall';
    shapeId: string;
    mode: 'move' | 'vertex' | 'midpoint' | 'curve_handle';
    index: number;
    startWorldX: number;
    startWorldY: number;
    initialShape: any;
    pushedUndo: boolean;
  } | null>(null);

  const portalDragRef = useRef<{
    mode: 'move' | 'resize_endpoint';
    endpointIndex?: 0 | 1;
    portalId: string;
    initialPortal: EditorPortalShape;
    pushedUndo: boolean;
  } | null>(null);

  const floorTilePaintingRef = useRef<{
    mode: 'paint' | 'erase';
    lastKey: string | null;
    pushedUndo: boolean;
  } | null>(null);

  const objectStrokeRef = useRef<{
    scatterState: LiveObjectScatterState;
    liveObjects: EditorObjectInstance[];
  } | null>(null);

  const objectEraseDragRef = useRef<{
    liveObjects: EditorObjectInstance[];
    pushedUndo: boolean;
  } | null>(null);

  const objectPlaceDragRef = useRef<{
    objectId: string;
    origin: EditorPoint2D;
    liveObjects: EditorObjectInstance[];
  } | null>(null);

  const objectDragRef = useRef<{
    mode: 'move' | 'rotate' | 'scale';
    targetIds: string[];
    singleId?: string;
    startWorldX: number;
    startWorldY: number;
    centerX?: number;
    centerY?: number;
    startAngleRad?: number;
    initialObjects: EditorObjectInstance[];
    initialDist?: number;
    initialHalfW?: number;
    initialHalfH?: number;
    initialScale?: number;
    pushedUndo: boolean;
  } | null>(null);

  const objectBoxSelectRef = useRef<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  } | null>(null);

  const lightDragRef = useRef<{
    lightId: string;
    initialLights: EditorLightSource[];
    pushedUndo: boolean;
  } | null>(null);

  const roofDragRef = useRef<{
    roofId: string;
    startWorldX: number;
    startWorldY: number;
    initialRoofs: EditorRoofZone[];
    pushedUndo: boolean;
  } | null>(null);

  const universalDragRef = useRef<{
    ref: UniversalElementRef;
    startWorldX: number;
    startWorldY: number;
    initialDoc: EditorMapRecord;
    initialLiquidBlob: LiquidBlobComponent | null;
    pushedUndo: boolean;
    moved: boolean;
  } | null>(null);

  const hoverWorldRef = useRef<EditorPoint2D | null>(null);
  const snapIndicatorRef = useRef<EditorPoint2D | null>(null);

  const applyCameraTransform = useCallback(() => {
    const world = worldRef.current;
    if (!world) return;
    world.position.set(cameraRef.current.x, cameraRef.current.y);
    world.scale.set(cameraRef.current.zoom);
    setZoomPercent(Math.round(cameraRef.current.zoom * 100));
  }, []);

  const getLiveCanvasProjectionMetrics = useCallback(() => {
    const app = appRef.current;
    const targetEl = (app?.canvas as HTMLElement | undefined) ?? hostRef.current ?? wrapperRef.current;
    if (!targetEl) return null;
    const rect = targetEl.getBoundingClientRect();
    const rendererSize =
      app && app.screen && app.screen.width > 0 && app.screen.height > 0
        ? { width: app.screen.width, height: app.screen.height }
        : null;
    return { rect, rendererSize };
  }, []);

  const fitMapToView = useCallback(() => {
    const host = hostRef.current;
    if (!host) return;
    const app = appRef.current;
    if (app && host.clientWidth > 0 && host.clientHeight > 0) {
      try {
        app.resize();
      } catch {
        // ignore
      }
    }
    const rect = host.getBoundingClientRect();
    const vw = Math.max(200, app?.screen?.width || rect.width);
    const vh = Math.max(200, app?.screen?.height || rect.height);
    const doc = mapDocRef.current;
    const mapW = doc.cols * doc.pixelsPerGrid;
    const mapH = doc.rows * doc.pixelsPerGrid;
    const zoom = Math.max(0.05, Math.min(1.5, Math.min((vw - 64) / mapW, (vh - 64) / mapH)));
    cameraRef.current = {
      zoom,
      x: (vw - mapW * zoom) / 2,
      y: (vh - mapH * zoom) / 2
    };
    lastViewportSizeRef.current = { w: Math.floor(vw), h: Math.floor(vh) };
    applyCameraTransform();
  }, [applyCameraTransform]);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number): EditorPoint2D => {
      const metrics = getLiveCanvasProjectionMetrics();
      if (!metrics) return { x: 0, y: 0 };
      return clientToWorldPoint(
        clientX,
        clientY,
        metrics.rect,
        cameraRef.current,
        metrics.rendererSize
      );
    },
    [getLiveCanvasProjectionMetrics]
  );

  const resolveInteractivePoint = useCallback(
    (
      raw: EditorPoint2D,
      angleOrigin?: EditorPoint2D | null,
      excludeShapeId?: string | null
    ): EditorPoint2D => {
      let pt = raw;
      if (shiftRef.current && angleOrigin) {
        pt = constrainAngle45(angleOrigin, pt);
      }
      const doc = mapDocRef.current;
      if (doc.snapToGrid) {
        const otherVerts = collectOtherShapeVertices(doc, excludeShapeId);
        const snapped = snapPointToGridAndShapes(pt, {
          enabled: true,
          pixelsPerGrid: doc.pixelsPerGrid,
          otherPoints: otherVerts,
          vertexSnapRadiusPx: Math.max(18, 18 / Math.max(0.05, cameraRef.current.zoom))
        });
        snapIndicatorRef.current = snapped.kind !== 'none' ? { x: snapped.x, y: snapped.y } : null;
        return { x: snapped.x, y: snapped.y };
      }
      snapIndicatorRef.current = null;
      return pt;
    },
    []
  );

  const disposeBaseImageRuntime = useCallback(() => {
    baseImageControllerRef.current?.dispose();
  }, []);

  const disposeWandPreviewRuntime = useCallback(() => {
    const rt = wandPreviewRuntimeRef.current;
    if (rt) {
      try {
        rt.sprite.destroy();
        rt.texture.destroy(true);
      } catch {
        // ignore
      }
      wandPreviewRuntimeRef.current = null;
    }
  }, []);

  const clearWandSelection = useCallback(() => {
    wandSeedsRef.current = [];
    wandContoursRef.current = [];
    setWandContourCount(0);
    setWandWarning(null);
    if (wandPreviewRuntimeRef.current) {
      wandPreviewRuntimeRef.current.sprite.visible = false;
    }
  }, []);

  const recomputeWandPreview = useCallback((settingsOverride?: WallWandSettings) => {
    const doc = mapDocRef.current;
    const baseImg = doc.baseImage;
    const buf = wandRgbaRef.current;
    const seeds = wandSeedsRef.current;
    const layer = wandPreviewLayerRef.current;

    if (!baseImg || !buf || seeds.length === 0) {
      wandContoursRef.current = [];
      setWandContourCount(0);
      setWandWarning(null);
      if (wandPreviewRuntimeRef.current) {
        wandPreviewRuntimeRef.current.sprite.visible = false;
      }
      return;
    }

    const cfg = settingsOverride ?? wandSettingsRef.current;
    let combinedMask: Uint8Array | null = null;
    let lastContours: EditorPoint2D[][] = [];
    let escapedWarning: string | null = null;

    for (const seed of seeds) {
      const res = fillRoomUntilWalls({
        rgbaData: buf.rgba,
        width: buf.width,
        height: buf.height,
        seedX: seed.ix,
        seedY: seed.iy,
        imageNaturalWidth: baseImg.naturalWidth,
        imageNaturalHeight: baseImg.naturalHeight,
        pixelsPerGrid: doc.pixelsPerGrid,
        imageOffsetX: baseImg.offsetX || 0,
        imageOffsetY: baseImg.offsetY || 0,
        wallDarknessPercentile: cfg.wallDarknessPercentile,
        closeGapsCells: cfg.closeGapsCells,
        straighten: cfg.straighten,
        wholeHouse: cfg.wholeHouse,
        existingMask: combinedMask,
        append: combinedMask !== null
      });
      if (res.escaped) {
        escapedWarning = res.warning;
        break;
      }
      combinedMask = res.mask;
      lastContours = res.contours;
    }

    if (escapedWarning) {
      wandContoursRef.current = [];
      setWandContourCount(0);
      setWandWarning(escapedWarning);
      onNotice?.(escapedWarning);
      if (wandPreviewRuntimeRef.current) {
        wandPreviewRuntimeRef.current.sprite.visible = false;
      }
      return;
    }

    setWandWarning(null);
    if (!combinedMask) return;

    wandContoursRef.current = lastContours;
    setWandContourCount(lastContours.length);

    if (!layer) return;
    let rt = wandPreviewRuntimeRef.current;
    if (!rt || rt.width !== buf.width || rt.height !== buf.height) {
      disposeWandPreviewRuntime();
      const canvas = document.createElement('canvas');
      canvas.width = buf.width;
      canvas.height = buf.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const texture = Texture.from(canvas);
      const sprite = new Sprite(texture);
      layer.addChild(sprite);
      rt = { canvas, ctx, texture, sprite, width: buf.width, height: buf.height };
      wandPreviewRuntimeRef.current = rt;
    }

    const imgData = rt.ctx.createImageData(buf.width, buf.height);
    const out = imgData.data;
    for (let i = 0; i < combinedMask.length; i++) {
      if (combinedMask[i] >= 128) {
        const off = i * 4;
        out[off] = 34;
        out[off + 1] = 211;
        out[off + 2] = 238;
        out[off + 3] = 115;
      }
    }
    rt.ctx.putImageData(imgData, 0, 0);
    rt.texture.source.update();
    rt.sprite.position.set(baseImg.offsetX || 0, baseImg.offsetY || 0);
    rt.sprite.width = baseImg.naturalWidth;
    rt.sprite.height = baseImg.naturalHeight;
    rt.sprite.visible = true;
  }, [disposeWandPreviewRuntime, onNotice]);

  const disposeSlotGrids = useCallback(() => {
    for (const grid of slotGridsRef.current.values()) {
      for (const ch of grid.chunks) {
        try {
          ch.texture.destroy(true);
        } catch {
          // ignore
        }
      }
      grid.container.destroy({ children: true });
    }
    slotGridsRef.current.clear();

    for (const grid of floorBrushGridsRef.current.values()) {
      for (const ch of grid.chunks) {
        try {
          ch.texture.destroy(true);
        } catch {
          // ignore
        }
      }
      grid.container.destroy({ children: true });
    }
    floorBrushGridsRef.current.clear();
  }, []);

  const disposeLiquidRuntime = useCallback(() => {
    const rt = liquidRuntimeRef.current;
    if (rt) {
      try {
        rt.sprite.destroy();
        rt.texture.destroy(true);
      } catch {
        // ignore
      }
      liquidRuntimeRef.current = null;
    }
    const rtAbove = liquidAboveFloorRuntimeRef.current;
    if (rtAbove) {
      try {
        rtAbove.sprite.destroy();
        rtAbove.texture.destroy(true);
      } catch {
        // ignore
      }
      liquidAboveFloorRuntimeRef.current = null;
    }
  }, []);

  const disposeVoidGridMaskRuntime = useCallback(() => {
    const rt = voidGridMaskRuntimeRef.current;
    if (rt) {
      if (gridGfxRef.current && gridGfxRef.current.mask === rt.sprite) {
        gridGfxRef.current.mask = null;
      }
      try {
        rt.sprite.destroy();
        rt.texture.destroy(true);
      } catch {
        // ignore
      }
      voidGridMaskRuntimeRef.current = null;
    }
  }, []);

  const syncVoidGridMask = useCallback(() => {
    const grid = gridGfxRef.current;
    const world = worldRef.current;
    if (!grid || !world) return;
    const doc = mapDocRef.current;
    const isVoid = Boolean(doc.voidBackground);

    if (!isVoid) {
      if (grid.mask) grid.mask = null;
      if (voidGridMaskRuntimeRef.current) {
        voidGridMaskRuntimeRef.current.sprite.visible = false;
      }
      grid.visible = doc.showGrid;
      return;
    }

    if (!doc.showGrid || !hasAnyPaintedFloorArea(doc)) {
      if (grid.mask) grid.mask = null;
      if (voidGridMaskRuntimeRef.current) {
        voidGridMaskRuntimeRef.current.sprite.visible = false;
      }
      grid.visible = false;
      return;
    }

    const mapW = Math.max(1, doc.cols * doc.pixelsPerGrid);
    const mapH = Math.max(1, doc.rows * doc.pixelsPerGrid);
    const maxDim = 768;
    const scale = Math.min(1, maxDim / Math.max(mapW, mapH));
    const cw = Math.max(32, Math.round(mapW * scale));
    const ch = Math.max(32, Math.round(mapH * scale));

    let rt = voidGridMaskRuntimeRef.current;
    if (!rt || rt.width !== cw || rt.height !== ch) {
      disposeVoidGridMaskRuntime();
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const texture = Texture.from(canvas);
      try {
        texture.source.style.scaleMode = 'linear';
      } catch {
        // ignore
      }
      const sprite = new Sprite(texture);
      world.addChild(sprite);
      rt = { canvas, ctx, texture, sprite, width: cw, height: ch };
      voidGridMaskRuntimeRef.current = rt;
    }

    const { ctx } = rt;
    ctx.clearRect(0, 0, cw, ch);
    ctx.fillStyle = '#ffffff';

    // 1. Pincel libre de suelos (Nivel 3)
    const fb = doc.floorBrush;
    if (fb && fb.layers && fb.layers.length > 0 && fb.maskWidth > 0 && fb.maskHeight > 0) {
      const mw = fb.maskWidth;
      const mh = fb.maskHeight;
      const imgData = ctx.createImageData(cw, ch);
      const out = imgData.data;
      for (let y = 0; y < ch; y++) {
        const my = Math.min(mh - 1, Math.floor((y / ch) * mh));
        const mRow = my * mw;
        const oRow = y * cw;
        for (let x = 0; x < cw; x++) {
          const mx = Math.min(mw - 1, Math.floor((x / cw) * mw));
          let maxA = 0;
          for (let li = 0; li < fb.layers.length; li++) {
            const val = fb.layers[li].mask[mRow + mx];
            if (val > maxA) maxA = val;
          }
          if (maxA > 16) {
            const off = (oRow + x) * 4;
            out[off] = 255;
            out[off + 1] = 255;
            out[off + 2] = 255;
            out[off + 3] = maxA;
          }
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }

    // 2. Patrones / habitaciones de suelo (polígonos y rectángulos)
    for (const pat of doc.floorPatterns || []) {
      if (!pat.points || pat.points.length < 3) continue;
      const pts = expandShapeToPolyline(pat.points, true, pat.segmentCurves, 10);
      ctx.beginPath();
      ctx.moveTo(pts[0].x * scale, pts[0].y * scale);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x * scale, pts[i].y * scale);
      }
      ctx.closePath();
      ctx.fill();
    }

    // 3. Casillas pintadas con pincel por casillas
    const ppg = doc.pixelsPerGrid;
    for (const tile of doc.floorTiles || []) {
      ctx.fillRect(
        tile.col * ppg * scale,
        tile.row * ppg * scale,
        ppg * scale + 0.5,
        ppg * scale + 0.5
      );
    }

    // 4. Cuevas (suelo interior transitable)
    for (const loop of doc.caves?.contours || []) {
      if (loop.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(loop[0].x * scale, loop[0].y * scale);
      for (let i = 1; i < loop.length; i++) {
        ctx.lineTo(loop[i].x * scale, loop[i].y * scale);
      }
      ctx.closePath();
      ctx.fill();
    }

    rt.texture.source.update();
    rt.sprite.position.set(0, 0);
    rt.sprite.width = mapW;
    rt.sprite.height = mapH;
    rt.sprite.visible = true;
    grid.mask = rt.sprite;
    grid.visible = true;
  }, [disposeVoidGridMaskRuntime]);

  const disposeLightingRuntime = useCallback(() => {
    const rt = lightingRuntimeRef.current;
    if (rt) {
      try {
        rt.darkSprite.destroy();
        rt.darkTexture.destroy(true);
        rt.glowSprite.destroy();
        rt.glowTexture.destroy(true);
      } catch {
        // ignore
      }
      lightingRuntimeRef.current = null;
    }
  }, []);

  const redrawLightingPreview = useCallback(
    (timeSec = 0) => {
      const layer = lightingLayerRef.current;
      if (!layer) return;
      const doc = mapDocRef.current;
      const showDark = previewDarknessRef.current;
      const lights = doc.lights || [];

      if (!showDark) {
        if (lightingRuntimeRef.current) {
          lightingRuntimeRef.current.darkSprite.visible = false;
          lightingRuntimeRef.current.glowSprite.visible = false;
        }
        return;
      }

      const mapW = Math.max(1, doc.cols * doc.pixelsPerGrid);
      const mapH = Math.max(1, doc.rows * doc.pixelsPerGrid);
      const maxDim = 960;
      const scale = Math.min(1, maxDim / Math.max(mapW, mapH));
      const cw = Math.max(64, Math.round(mapW * scale));
      const ch = Math.max(64, Math.round(mapH * scale));

      let rt = lightingRuntimeRef.current;
      if (!rt || rt.width !== cw || rt.height !== ch) {
        disposeLightingRuntime();
        const darkCanvas = document.createElement('canvas');
        darkCanvas.width = cw;
        darkCanvas.height = ch;
        const darkCtx = darkCanvas.getContext('2d');
        const glowCanvas = document.createElement('canvas');
        glowCanvas.width = cw;
        glowCanvas.height = ch;
        const glowCtx = glowCanvas.getContext('2d');
        if (!darkCtx || !glowCtx) return;

        const darkTexture = Texture.from(darkCanvas);
        const glowTexture = Texture.from(glowCanvas);
        try {
          darkTexture.source.style.scaleMode = 'linear';
          glowTexture.source.style.scaleMode = 'linear';
        } catch {
          // ignore
        }

        const darkSprite = new Sprite(darkTexture);
        const glowSprite = new Sprite(glowTexture);
        glowSprite.blendMode = 'add';
        layer.addChild(darkSprite);
        layer.addChild(glowSprite);

        rt = {
          darkCanvas,
          darkCtx,
          darkTexture,
          darkSprite,
          glowCanvas,
          glowCtx,
          glowTexture,
          glowSprite,
          width: cw,
          height: ch
        };
        lightingRuntimeRef.current = rt;
      }

      const { darkCtx, glowCtx } = rt;
      const blockers = collectLightBlockerSegments(doc);

      darkCtx.save();
      darkCtx.globalCompositeOperation = 'source-over';
      darkCtx.clearRect(0, 0, cw, ch);
      darkCtx.fillStyle = 'rgba(3, 6, 18, 0.86)';
      darkCtx.fillRect(0, 0, cw, ch);

      glowCtx.save();
      glowCtx.globalCompositeOperation = 'source-over';
      glowCtx.clearRect(0, 0, cw, ch);

      for (const light of lights) {
        const flickerMul = light.flicker ? computeLightFlickerFactor(light.id, timeSec) : 1;
        const brightPx = light.brightRadiusCells * doc.pixelsPerGrid * flickerMul;
        const dimPx = Math.max(brightPx, light.dimRadiusCells * doc.pixelsPerGrid * flickerMul);
        const poly = computeLightVisibilityPolygon(
          { x: light.x, y: light.y },
          dimPx,
          light.shadows !== false ? blockers : [],
          48
        );
        if (poly.length < 3) continue;

        const lx = light.x * scale;
        const ly = light.y * scale;
        const rBright = Math.max(1, brightPx * scale);
        const rDim = Math.max(rBright + 1, dimPx * scale);
        const brightStop = Math.max(0.05, Math.min(0.95, rBright / rDim));

        const traceClip = (ctx: CanvasRenderingContext2D) => {
          ctx.beginPath();
          ctx.moveTo(poly[0].x * scale, poly[0].y * scale);
          for (let i = 1; i < poly.length; i++) {
            ctx.lineTo(poly[i].x * scale, poly[i].y * scale);
          }
          ctx.closePath();
          ctx.clip();
        };

        darkCtx.save();
        traceClip(darkCtx);
        darkCtx.globalCompositeOperation = 'destination-out';
        const holeGrad = darkCtx.createRadialGradient(lx, ly, 0, lx, ly, rDim);
        const peakClear = Math.min(1, 0.72 + light.intensity * 0.28);
        holeGrad.addColorStop(0, `rgba(0,0,0,${peakClear.toFixed(3)})`);
        holeGrad.addColorStop(brightStop, `rgba(0,0,0,${(peakClear * 0.92).toFixed(3)})`);
        holeGrad.addColorStop(1, 'rgba(0,0,0,0)');
        darkCtx.fillStyle = holeGrad;
        darkCtx.fillRect(lx - rDim - 2, ly - rDim - 2, rDim * 2 + 4, rDim * 2 + 4);
        darkCtx.restore();

        const [cr, cg, cb] = hexToRgbTuple(light.color);
        const glowAlpha = Math.min(0.45, 0.16 * light.intensity * flickerMul);
        glowCtx.save();
        traceClip(glowCtx);
        glowCtx.globalCompositeOperation = 'lighter';
        const tintGrad = glowCtx.createRadialGradient(lx, ly, 0, lx, ly, rDim);
        tintGrad.addColorStop(0, `rgba(${cr},${cg},${cb},${glowAlpha.toFixed(3)})`);
        tintGrad.addColorStop(brightStop, `rgba(${cr},${cg},${cb},${(glowAlpha * 0.65).toFixed(3)})`);
        tintGrad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
        glowCtx.fillStyle = tintGrad;
        glowCtx.fillRect(lx - rDim - 2, ly - rDim - 2, rDim * 2 + 4, rDim * 2 + 4);
        glowCtx.restore();
      }

      darkCtx.restore();
      glowCtx.restore();

      rt.darkTexture.source.update();
      rt.glowTexture.source.update();
      rt.darkSprite.position.set(0, 0);
      rt.darkSprite.width = mapW;
      rt.darkSprite.height = mapH;
      rt.darkSprite.visible = true;
      rt.glowSprite.position.set(0, 0);
      rt.glowSprite.width = mapW;
      rt.glowSprite.height = mapH;
      rt.glowSprite.visible = true;
    },
    [disposeLightingRuntime]
  );

  const redrawLiquidSurface = useCallback((phaseRad = 0) => {
    const layerBelow = liquidLayerRef.current;
    const layerAbove = liquidAboveFloorLayerRef.current;
    if (!layerBelow && !layerAbove) return;
    const doc = mapDocRef.current;
    const liq = doc.liquid;
    if (!liq || !hasPaintedLiquidPixels(liq)) {
      if (liquidRuntimeRef.current) {
        liquidRuntimeRef.current.sprite.visible = false;
      }
      if (liquidAboveFloorRuntimeRef.current) {
        liquidAboveFloorRuntimeRef.current.sprite.visible = false;
      }
      return;
    }

    const mapW = doc.cols * doc.pixelsPerGrid;
    const mapH = doc.rows * doc.pixelsPerGrid;
    const textures: Partial<Record<EditorLiquidType, LiquidTextureSampler>> = {};
    if (liq.fillModes && liq.textureRefs) {
      for (const lt of LIQUID_TYPES) {
        if (liq.fillModes[lt] !== 'texture') continue;
        const ref = liq.textureRefs[lt];
        if (!ref) continue;
        const cached = localEditorTextureLoader.getCachedRgbaSamplerSync(ref);
        if (cached) {
          textures[lt] = cached;
        } else {
          localEditorTextureLoader
            .loadRgbaSampler(ref, folderHandlesRef.current)
            .then((loaded) => {
              if (loaded) {
                redrawLiquidSurface(doc.liquid?.animateInEditor ? liquidPhaseRef.current : 0);
              }
            })
            .catch(() => {});
        }
      }
    }

    const renderLayerPlacement = (
      layer: Container | null,
      runtimeRef: typeof liquidRuntimeRef,
      placement: EditorLiquidPlacement
    ) => {
      if (!layer) return;
      if (!hasPaintedLiquidPixels(liq, placement)) {
        if (runtimeRef.current) {
          runtimeRef.current.sprite.visible = false;
        }
        return;
      }
      let rt = runtimeRef.current;
      if (!rt || rt.maskWidth !== liq.maskWidth || rt.maskHeight !== liq.maskHeight) {
        if (rt) {
          try {
            rt.sprite.destroy();
            rt.texture.destroy(true);
          } catch {
            // ignore
          }
          runtimeRef.current = null;
        }
        const canvas = document.createElement('canvas');
        canvas.width = liq.maskWidth;
        canvas.height = liq.maskHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const imageData = ctx.createImageData(liq.maskWidth, liq.maskHeight);
        const texture = Texture.from(canvas);
        try {
          texture.source.style.scaleMode = 'linear';
        } catch {
          // ignore
        }
        const sprite = new Sprite(texture);
        layer.addChild(sprite);
        rt = {
          canvas,
          ctx,
          imageData,
          texture,
          sprite,
          maskWidth: liq.maskWidth,
          maskHeight: liq.maskHeight
        };
        runtimeRef.current = rt;
      }

      renderLiquidToRgba(liq, rt.imageData.data, phaseRad, {
        maskPxPerCell: liq.maskWidth / Math.max(1, doc.cols),
        textures,
        placement
      });
      rt.ctx.putImageData(rt.imageData, 0, 0);
      rt.texture.source.update();
      rt.sprite.position.set(0, 0);
      rt.sprite.width = mapW;
      rt.sprite.height = mapH;
      rt.sprite.visible = true;
    };

    renderLayerPlacement(layerBelow, liquidRuntimeRef, 'below_floor');
    renderLayerPlacement(layerAbove, liquidAboveFloorRuntimeRef, 'above_floor');
  }, [disposeLiquidRuntime]);

  const uploadFloorBrushDirtyRect = useCallback(
    (layerKey: string, maskBuf: Uint8Array, maskWidth: number, dirty: DirtyMaskRect | null) => {
      const grid = floorBrushGridsRef.current.get(layerKey);
      if (!grid) return;

      for (const ch of grid.chunks) {
        const x0 = dirty ? Math.max(ch.maskX0, dirty.minX) : ch.maskX0;
        const y0 = dirty ? Math.max(ch.maskY0, dirty.minY) : ch.maskY0;
        const x1 = dirty ? Math.min(ch.maskX0 + ch.maskW - 1, dirty.maxX) : ch.maskX0 + ch.maskW - 1;
        const y1 = dirty ? Math.min(ch.maskY0 + ch.maskH - 1, dirty.maxY) : ch.maskY0 + ch.maskH - 1;
        if (x0 > x1 || y0 > y1) continue;

        const data = ch.imageData.data;
        for (let my = y0; my <= y1; my++) {
          const srcRow = my * maskWidth;
          const dstRow = (my - ch.maskY0) * ch.maskW;
          for (let mx = x0; mx <= x1; mx++) {
            const w = maskBuf[srcRow + mx] || 0;
            const p = (dstRow + (mx - ch.maskX0)) * 4;
            data[p] = w;
            data[p + 1] = w;
            data[p + 2] = w;
            data[p + 3] = w;
          }
        }

        ch.ctx.putImageData(
          ch.imageData,
          0,
          0,
          x0 - ch.maskX0,
          y0 - ch.maskY0,
          x1 - x0 + 1,
          y1 - y0 + 1
        );
        ch.texture.source.update();
      }
    },
    []
  );

  const ensureFloorBrushChunkGrid = useCallback(
    (layerKey: string, zIndex: number, tex: Texture, tileScale: number) => {
      const fbLayer = floorBrushLayerRef.current;
      if (!fbLayer) return null;

      const existing = floorBrushGridsRef.current.get(layerKey);
      if (existing) {
        existing.container.zIndex = zIndex;
        for (const ch of existing.chunks) {
          ch.tilingSprite.texture = tex;
          ch.tilingSprite.tileScale.set(tileScale);
        }
        fbLayer.sortChildren();
        return existing;
      }

      const doc = mapDocRef.current;
      if (!doc.floorBrush) {
        doc.floorBrush = createEmptyFloorBrushData(doc.cols, doc.rows);
      }
      const { cols, rows, pixelsPerGrid } = doc;
      const { maskWidth, maskHeight } = doc.floorBrush;
      const mapW = cols * pixelsPerGrid;
      const mapH = rows * pixelsPerGrid;

      const numChunksX = Math.max(1, Math.ceil(cols / CHUNK_CELLS));
      const numChunksY = Math.max(1, Math.ceil(rows / CHUNK_CELLS));

      const layerContainer = new Container();
      layerContainer.label = `FloorBrushLayer_${zIndex}`;
      layerContainer.zIndex = zIndex;

      const chunks: MaskChunkRuntime[] = [];
      for (let cy = 0; cy < numChunksY; cy++) {
        const cellY0 = cy * CHUNK_CELLS;
        const cellY1 = Math.min(rows, (cy + 1) * CHUNK_CELLS);
        const maskY0 = Math.floor((cellY0 / rows) * maskHeight);
        const maskY1 = Math.ceil((cellY1 / rows) * maskHeight);
        const maskH = Math.max(1, maskY1 - maskY0);
        const worldY = (maskY0 / maskHeight) * mapH;
        const worldH = (maskH / maskHeight) * mapH;

        for (let cx = 0; cx < numChunksX; cx++) {
          const cellX0 = cx * CHUNK_CELLS;
          const cellX1 = Math.min(cols, (cx + 1) * CHUNK_CELLS);
          const maskX0 = Math.floor((cellX0 / cols) * maskWidth);
          const maskX1 = Math.ceil((cellX1 / cols) * maskWidth);
          const maskW = Math.max(1, maskX1 - maskX0);
          const worldX = (maskX0 / maskWidth) * mapW;
          const worldW = (maskW / maskWidth) * mapW;

          const canvas = document.createElement('canvas');
          canvas.width = maskW;
          canvas.height = maskH;
          const ctx = canvas.getContext('2d')!;
          const imageData = ctx.createImageData(maskW, maskH);
          const maskTexture = Texture.from(canvas);
          try {
            maskTexture.source.style.scaleMode = 'linear';
          } catch {
            // ignore
          }

          const chunkContainer = new Container();
          chunkContainer.position.set(worldX, worldY);

          const tilingSprite = new TilingSprite({ texture: tex, width: worldW, height: worldH });
          tilingSprite.tileScale.set(tileScale);
          tilingSprite.tilePosition.set(-worldX, -worldY);

          const maskSprite = new Sprite(maskTexture);
          maskSprite.width = worldW;
          maskSprite.height = worldH;

          chunkContainer.addChild(tilingSprite);
          chunkContainer.addChild(maskSprite);
          tilingSprite.mask = maskSprite;
          layerContainer.addChild(chunkContainer);

          chunks.push({
            cx,
            cy,
            maskX0,
            maskY0,
            maskW,
            maskH,
            worldX,
            worldY,
            worldW,
            worldH,
            canvas,
            ctx,
            imageData,
            texture: maskTexture,
            container: chunkContainer,
            tilingSprite,
            maskSprite
          });
        }
      }

      fbLayer.addChild(layerContainer);
      fbLayer.sortChildren();

      const runtime: SlotChunkGridRuntime = { slotIndex: zIndex, container: layerContainer, chunks };
      floorBrushGridsRef.current.set(layerKey, runtime);
      return runtime;
    },
    []
  );

  const uploadMaskDirtyRectForSlot = useCallback(
    (slotIndex: number, dirty: DirtyMaskRect | null) => {
      const grid = slotGridsRef.current.get(slotIndex);
      if (!grid) return;
      const terrain = mapDocRef.current.terrain;
      const buf = terrain.blendMaps[slotIndex];
      const { maskWidth } = terrain;

      for (const ch of grid.chunks) {
        const x0 = dirty ? Math.max(ch.maskX0, dirty.minX) : ch.maskX0;
        const y0 = dirty ? Math.max(ch.maskY0, dirty.minY) : ch.maskY0;
        const x1 = dirty ? Math.min(ch.maskX0 + ch.maskW - 1, dirty.maxX) : ch.maskX0 + ch.maskW - 1;
        const y1 = dirty ? Math.min(ch.maskY0 + ch.maskH - 1, dirty.maxY) : ch.maskY0 + ch.maskH - 1;
        if (x0 > x1 || y0 > y1) continue;

        const data = ch.imageData.data;
        if (!buf) {
          data.fill(0);
          ch.ctx.putImageData(ch.imageData, 0, 0);
          ch.texture.source.update();
          continue;
        }

        for (let my = y0; my <= y1; my++) {
          const srcRow = my * maskWidth;
          const dstRow = (my - ch.maskY0) * ch.maskW;
          for (let mx = x0; mx <= x1; mx++) {
            const w = buf[srcRow + mx] || 0;
            const p = (dstRow + (mx - ch.maskX0)) * 4;
            data[p] = w;
            data[p + 1] = w;
            data[p + 2] = w;
            data[p + 3] = w;
          }
        }

        ch.ctx.putImageData(
          ch.imageData,
          0,
          0,
          x0 - ch.maskX0,
          y0 - ch.maskY0,
          x1 - x0 + 1,
          y1 - y0 + 1
        );
        ch.texture.source.update();
      }
    },
    []
  );

  const ensureSlotChunkGrid = useCallback((slotIndex: number, tex: Texture, tileScale: number) => {
    const terrainLayer = terrainLayerRef.current;
    if (!terrainLayer) return null;

    const existing = slotGridsRef.current.get(slotIndex);
    if (existing) {
      for (const ch of existing.chunks) {
        ch.tilingSprite.texture = tex;
        ch.tilingSprite.tileScale.set(tileScale);
      }
      return existing;
    }

    const doc = mapDocRef.current;
    const { cols, rows, pixelsPerGrid, terrain } = doc;
    const { maskWidth, maskHeight } = terrain;
    const mapW = cols * pixelsPerGrid;
    const mapH = rows * pixelsPerGrid;

    const numChunksX = Math.max(1, Math.ceil(cols / CHUNK_CELLS));
    const numChunksY = Math.max(1, Math.ceil(rows / CHUNK_CELLS));

    const slotContainer = new Container();
    slotContainer.label = `TerrainSlot_${slotIndex}`;
    slotContainer.zIndex = slotIndex;

    const chunks: MaskChunkRuntime[] = [];

    for (let cy = 0; cy < numChunksY; cy++) {
      const cellY0 = cy * CHUNK_CELLS;
      const cellY1 = Math.min(rows, (cy + 1) * CHUNK_CELLS);
      const maskY0 = Math.floor((cellY0 / rows) * maskHeight);
      const maskY1 = Math.ceil((cellY1 / rows) * maskHeight);
      const maskH = Math.max(1, maskY1 - maskY0);
      const worldY = (maskY0 / maskHeight) * mapH;
      const worldH = (maskH / maskHeight) * mapH;

      for (let cx = 0; cx < numChunksX; cx++) {
        const cellX0 = cx * CHUNK_CELLS;
        const cellX1 = Math.min(cols, (cx + 1) * CHUNK_CELLS);
        const maskX0 = Math.floor((cellX0 / cols) * maskWidth);
        const maskX1 = Math.ceil((cellX1 / cols) * maskWidth);
        const maskW = Math.max(1, maskX1 - maskX0);
        const worldX = (maskX0 / maskWidth) * mapW;
        const worldW = (maskW / maskWidth) * mapW;

        const canvas = document.createElement('canvas');
        canvas.width = maskW;
        canvas.height = maskH;
        const ctx = canvas.getContext('2d')!;
        const imageData = ctx.createImageData(maskW, maskH);
        const maskTexture = Texture.from(canvas);
        try {
          maskTexture.source.style.scaleMode = 'linear';
        } catch {
          // ignore
        }

        const chunkContainer = new Container();
        chunkContainer.position.set(worldX, worldY);

        const tilingSprite = new TilingSprite({ texture: tex, width: worldW, height: worldH });
        tilingSprite.tileScale.set(tileScale);
        tilingSprite.tilePosition.set(-worldX, -worldY);

        const maskSprite = new Sprite(maskTexture);
        maskSprite.width = worldW;
        maskSprite.height = worldH;

        chunkContainer.addChild(tilingSprite);
        chunkContainer.addChild(maskSprite);
        tilingSprite.mask = maskSprite;
        slotContainer.addChild(chunkContainer);

        chunks.push({
          cx,
          cy,
          maskX0,
          maskY0,
          maskW,
          maskH,
          worldX,
          worldY,
          worldW,
          worldH,
          canvas,
          ctx,
          imageData,
          texture: maskTexture,
          container: chunkContainer,
          tilingSprite,
          maskSprite
        });
      }
    }

    terrainLayer.addChild(slotContainer);
    terrainLayer.sortChildren();

    const runtime: SlotChunkGridRuntime = { slotIndex, container: slotContainer, chunks };
    slotGridsRef.current.set(slotIndex, runtime);
    return runtime;
  }, []);

  const redrawLivePathPreview = useCallback(() => {
    const liveLayer = pathLiveLayerRef.current;
    if (!liveLayer) return false;
    liveLayer.removeChildren().forEach((c) => c.destroy({ children: true }));

    const settings = pathSettingsRef.current;
    if (!settings.assetRef) return false;

    let previewPoints: EditorPoint2D[] | null = null;
    if (pathFreehandRef.current && pathFreehandRef.current.length >= 2) {
      const simplified = simplifyFreehandPathPoints(pathFreehandRef.current, 24, 14);
      previewPoints = simplified.length >= 2 ? simplified : pathFreehandRef.current;
    } else if (pathPointsDraftRef.current.length >= 1) {
      previewPoints = hoverWorldRef.current
        ? [...pathPointsDraftRef.current, hoverWorldRef.current]
        : [...pathPointsDraftRef.current];
    }
    if (!previewPoints || previewPoints.length < 2) return false;

    const cachedTex = localEditorTextureLoader.getCachedTextureSync(settings.assetRef, 'path');
    if (!cachedTex) {
      localEditorTextureLoader
        .loadPathTexture(settings.assetRef, folderHandlesRef.current)
        .then((loaded) => {
          if (loaded) {
            redrawLivePathPreview();
          }
        })
        .catch(() => {});
      return false;
    }

    const ribbon = buildPathRibbonMeshData(previewPoints, {
      widthPx: settings.widthPx || cachedTex.height || DEFAULT_PATH_WIDTH_PX,
      scale: settings.scale || 1,
      textureWidth: cachedTex.width || 1024,
      textureHeight: cachedTex.height || DEFAULT_PATH_WIDTH_PX,
      flipSide: settings.flipSide,
      closed: false,
      samplesPerSegment: 10
    });
    if (!ribbon) return false;

    const geometry = new MeshGeometry({
      positions: ribbon.positions,
      uvs: ribbon.uvs,
      indices: ribbon.indices
    });
    const mesh = new Mesh({ geometry, texture: cachedTex });
    mesh.alpha = Math.min(0.96, settings.opacity ?? 1);
    liveLayer.addChild(mesh);
    return true;
  }, []);

  // Dibujar superposición "Líneas de visión" (rojo = sólido, azul = puertas, verde claro = ventanas)
  const redrawLineOfSightOverlay = useCallback(() => {
    const g = losOverlayGfxRef.current;
    if (!g) return;
    g.clear();
    const doc = mapDocRef.current;
    if (!doc.showLineOfSight) {
      g.visible = false;
      return;
    }
    g.visible = true;

    const zoom = Math.max(0.05, cameraRef.current.zoom);
    const strokeW = Math.max(5, 4.5 / zoom);
    const { solidSegments, lowWallSegments, windowWallSegments, doors, windows } =
      computeMapLineOfSightOverlay(doc);

    const drawPatternedSeg = (
      p1: EditorPoint2D,
      p2: EditorPoint2D,
      color: number,
      width: number,
      dashLen: number,
      gapLen: number,
      alpha = 0.94
    ) => {
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-3) return;
      const ux = dx / len;
      const uy = dy / len;
      let dist = 0;
      while (dist < len) {
        const end = Math.min(len, dist + dashLen);
        g.moveTo(p1.x + ux * dist, p1.y + uy * dist);
        g.lineTo(p1.x + ux * end, p1.y + uy * end);
        g.stroke({ color, width, alpha, cap: 'round' });
        dist += dashLen + gapLen;
      }
    };

    // Segmentos sólidos ('wall' + cuevas): ROJO CONTINUO
    for (const seg of solidSegments) {
      g.moveTo(seg.p1.x, seg.p1.y);
      g.lineTo(seg.p2.x, seg.p2.y);
      g.stroke({ color: 0xef4444, width: strokeW, alpha: 0.92, cap: 'round' });
    }

    // Vallas bajas / muretes ('low'): ÁMBAR DISCONTINUO (bloquea paso, NO vista/luz)
    for (const seg of lowWallSegments) {
      drawPatternedSeg(seg.p1, seg.p2, 0xf59e0b, strokeW, strokeW * 3.2, strokeW * 2.2);
    }

    // Ventanas ('window'): CYAN PUNTEADO (bloquea paso, NO vista/luz)
    for (const seg of windowWallSegments) {
      drawPatternedSeg(seg.p1, seg.p2, 0x38bdf8, strokeW, strokeW * 0.7, strokeW * 2.0);
    }

    // Puertas: AZUL
    for (const door of doors) {
      const [b0, b1] = door.bounds;
      g.moveTo(b0.x, b0.y);
      g.lineTo(b1.x, b1.y);
      g.stroke({
        color: door.isOpen ? 0x60a5fa : 0x2563eb,
        width: strokeW * 1.35,
        alpha: door.isOpen ? 0.65 : 0.98,
        cap: 'round'
      });
    }

    // Ventanas: VERDE CLARO
    for (const win of windows) {
      const [b0, b1] = win.bounds;
      g.moveTo(b0.x, b0.y);
      g.lineTo(b1.x, b1.y);
      g.stroke({
        color: 0x4ade80,
        width: strokeW * 1.35,
        alpha: 0.96,
        cap: 'round'
      });
    }
  }, []);

  // Dibujar manejadores comunes de una forma seleccionada (vértices + puntos medios para curvar + tiradores Bézier)
  const drawEditableShapeHandles = (
    g: Graphics,
    points: readonly EditorPoint2D[],
    closed: boolean,
    segmentCurves: Record<number, { cp: EditorPoint2D }> | undefined,
    accentColor: number,
    zoom: number,
    invStroke: number,
    highlightVertexIdx?: number | null
  ) => {
    const expanded = expandShapeToPolyline(points, closed, segmentCurves, 12);
    if (expanded.length >= 2) {
      g.moveTo(expanded[0].x, expanded[0].y);
      for (let i = 1; i < expanded.length; i++) {
        g.lineTo(expanded[i].x, expanded[i].y);
      }
      g.stroke({ color: accentColor, width: invStroke * 1.2, alpha: 0.92 });
    }

    // Puntos medios de tramo (arrastrar para curvar) + tiradores Bézier de tramos ya curvos
    const segCount = getSegmentCount(points.length, closed);
    const midSize = Math.max(4.5, 5 / zoom);
    for (let i = 0; i < segCount; i++) {
      const mid = getSegmentVisualMidpoint(points, i, closed, segmentCurves);
      if (mid) {
        g.moveTo(mid.x, mid.y - midSize);
        g.lineTo(mid.x + midSize, mid.y);
        g.lineTo(mid.x, mid.y + midSize);
        g.lineTo(mid.x - midSize, mid.y);
        g.closePath();
        g.fill({ color: segmentCurves?.[i] ? 0xfbbf24 : 0x38bdf8, alpha: 0.9 });
        g.stroke({ color: 0x0f172a, width: invStroke * 0.7 });
      }
      const curve = segmentCurves?.[i];
      if (curve?.cp) {
        const p0 = points[i];
        const p1 = points[(i + 1) % points.length];
        g.moveTo(p0.x, p0.y);
        g.lineTo(curve.cp.x, curve.cp.y);
        g.lineTo(p1.x, p1.y);
        g.stroke({ color: 0xfbbf24, width: invStroke * 0.7, alpha: 0.55 });
        g.circle(curve.cp.x, curve.cp.y, midSize * 1.1);
        g.fill({ color: 0xfbbf24, alpha: 0.95 });
        g.stroke({ color: 0x0f172a, width: invStroke * 0.7 });
      }
    }

    // Vértices arrastrables
    const ptRadius = Math.max(6, 7.5 / zoom);
    points.forEach((pt, idx) => {
      const isHi = highlightVertexIdx === idx;
      g.circle(pt.x, pt.y, isHi ? ptRadius * 1.25 : ptRadius);
      g.fill({ color: isHi ? 0xfbbf24 : idx === 0 ? 0x10b981 : 0x0f172a, alpha: 0.96 });
      g.stroke({ color: accentColor, width: invStroke * 1.1 });
    });
  };

  const redrawOverlay = useCallback(() => {
    const g = overlayGfxRef.current;
    if (!g) return;
    g.clear();

    const doc = mapDocRef.current;
    const zoom = Math.max(0.05, cameraRef.current.zoom);
    const invStroke = Math.max(1.5, 2 / zoom);

    // 1. Forma seleccionada (patrón, camino o pared) con herramientas comunes
    if (selectedPatternIdRef.current) {
      const sel = doc.floorPatterns.find((p) => p.id === selectedPatternIdRef.current);
      if (sel && sel.points.length >= 3) {
        drawEditableShapeHandles(g, sel.points, true, sel.segmentCurves, 0x38bdf8, zoom, invStroke);
      }
    }

    if (selectedPathIdRef.current) {
      const selPath = (doc.paths || []).find((p) => p.id === selectedPathIdRef.current);
      if (selPath && selPath.points.length >= 2) {
        drawEditableShapeHandles(
          g,
          selPath.points,
          selPath.closed,
          selPath.segmentCurves,
          0xf59e0b,
          zoom,
          invStroke,
          selectedPathVertexRef.current
        );
      }
    }

    if (selectedWallIdRef.current) {
      const selWall = (doc.walls || []).find((w) => w.id === selectedWallIdRef.current);
      if (selWall && selWall.points.length >= 2) {
        drawEditableShapeHandles(
          g,
          selWall.points,
          selWall.closed,
          selWall.segmentCurves,
          0xf43f5e,
          zoom,
          invStroke,
          selectedWallVertexRef.current
        );
      }
    }

    // 1b. Portal seleccionado (marco exterior discreto sin tapar la textura del portal)
    if (selectedPortalIdRef.current) {
      const selPortal = (doc.portals || []).find((p) => p.id === selectedPortalIdRef.current);
      if (selPortal) {
        const [b0, b1] = selPortal.bounds;
        const halfW = Math.max(16, selPortal.widthPx / 2);
        const hostWall = (doc.walls || []).find((w) => w.id === selPortal.wallId);
        const halfH = Math.max(24, (hostWall?.thicknessPx || DEFAULT_WALL_THICKNESS_PX) * 0.65);
        const cos = Math.cos(selPortal.angleRad);
        const sin = Math.sin(selPortal.angleRad);
        const corners = [
          { x: selPortal.x - cos * halfW - sin * halfH, y: selPortal.y - sin * halfW + cos * halfH },
          { x: selPortal.x + cos * halfW - sin * halfH, y: selPortal.y + sin * halfW + cos * halfH },
          { x: selPortal.x + cos * halfW + sin * halfH, y: selPortal.y + sin * halfW - cos * halfH },
          { x: selPortal.x - cos * halfW + sin * halfH, y: selPortal.y - sin * halfW - cos * halfH }
        ];
        g.moveTo(corners[0].x, corners[0].y);
        for (let i = 1; i < corners.length; i++) g.lineTo(corners[i].x, corners[i].y);
        g.closePath();
        g.stroke({ color: 0x38bdf8, width: invStroke * 1.4, alpha: 0.92 });
        const endR = Math.max(5, 6 / zoom);
        g.circle(b0.x, b0.y, endR);
        g.fill({ color: 0x38bdf8, alpha: 0.95 });
        g.stroke({ color: 0x0f172a, width: invStroke * 0.8 });
        g.circle(b1.x, b1.y, endR);
        g.fill({ color: 0x38bdf8, alpha: 0.95 });
        g.stroke({ color: 0x0f172a, width: invStroke * 0.8 });
      }
    }

    // 2. Borradores de rectángulo (patrón con textura real en vivo, o pared)
    const patLive = patternLiveLayerRef.current;
    if (patLive) {
      patLive.removeChildren().forEach((c) => c.destroy({ children: true }));
    }
    if (rectDraftRef.current) {
      const { x0, y0, x1, y1, target } = rectDraftRef.current;
      const pts = createRectanglePoints(x0, y0, x1, y1);
      const col =
        target === 'wall'
          ? 0xf43f5e
          : target === 'room'
          ? 0xf59e0b
          : target === 'roof'
          ? 0xa78bfa
          : 0x38bdf8;
      const rx = Math.min(x0, x1);
      const ry = Math.min(y0, y1);
      const rw = Math.abs(x1 - x0);
      const rh = Math.abs(y1 - y0);

      let drewTexturedPreview = false;
      if (
        (target === 'pattern' || (target === 'room' && !doc.baseImage) || target === 'roof') &&
        patLive &&
        rw >= 4 &&
        rh >= 4
      ) {
        const refToUse = target === 'roof' ? roofSettingsRef.current.assetRef : patternSettingsRef.current.assetRef;
        const scaleToUse = target === 'roof' ? roofSettingsRef.current.scale : patternSettingsRef.current.scale;
        const rotToUse = target === 'roof' ? roofSettingsRef.current.rotationDeg : patternSettingsRef.current.rotationDeg;
        const opToUse = target === 'roof' ? roofSettingsRef.current.opacity : patternSettingsRef.current.opacity;
        if (hasExpectedTextureAsset(refToUse)) {
          const cachedTex = localEditorTextureLoader.getCachedTextureSync(refToUse, 'tile');
          if (cachedTex) {
            const tiling = new TilingSprite({ texture: cachedTex, width: rw, height: rh });
            tiling.position.set(rx, ry);
            tiling.tileScale.set(scaleToUse || 1);
            tiling.tileRotation = ((rotToUse || 0) * Math.PI) / 180;
            tiling.tilePosition.set(-rx, -ry);
            tiling.alpha = Math.min(0.94, opToUse ?? 1);
            patLive.addChild(tiling);
            drewTexturedPreview = true;
          } else {
            localEditorTextureLoader
              .loadSeamlessTexture(refToUse, folderHandlesRef.current)
              .then(() => redrawOverlay())
              .catch(() => {});
          }
        }
      }

      g.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
      g.closePath();
      if (!drewTexturedPreview) {
        g.fill({ color: col, alpha: 0.14 });
      }
      g.stroke({
        color: col,
        width:
          target === 'room'
            ? Math.max(invStroke * 2, wallSettingsRef.current.thicknessPx * 0.45)
            : invStroke * 1.4,
        alpha: drewTexturedPreview ? 0.9 : 1
      });
    }

    // 3. Borrador de polígono de patrón
    const polyPts = polyDraftRef.current;
    if (polyPts.length > 0) {
      g.moveTo(polyPts[0].x, polyPts[0].y);
      for (let i = 1; i < polyPts.length; i++) g.lineTo(polyPts[i].x, polyPts[i].y);
      if (hoverWorldRef.current) g.lineTo(hoverWorldRef.current.x, hoverWorldRef.current.y);
      g.stroke({ color: 0xfbbf24, width: invStroke * 1.2 });
      const vSize = Math.max(5, 6 / zoom);
      polyPts.forEach((pt, idx) => {
        g.circle(pt.x, pt.y, idx === 0 ? vSize * 1.25 : vSize);
        g.fill({ color: idx === 0 ? 0x10b981 : 0xfbbf24, alpha: 0.95 });
      });
    }

    // 3b. Borrador de pared punto a punto
    const wPts = wallDraftRef.current;
    if (wPts.length > 0) {
      g.moveTo(wPts[0].x, wPts[0].y);
      for (let i = 1; i < wPts.length; i++) g.lineTo(wPts[i].x, wPts[i].y);
      if (hoverWorldRef.current) g.lineTo(hoverWorldRef.current.x, hoverWorldRef.current.y);
      g.stroke({ color: 0xf43f5e, width: Math.max(invStroke * 1.6, wallSettingsRef.current.thicknessPx * 0.35), alpha: 0.85 });
      const vSize = Math.max(5, 6.5 / zoom);
      wPts.forEach((pt, idx) => {
        g.circle(pt.x, pt.y, idx === 0 ? vSize * 1.3 : vSize);
        g.fill({ color: idx === 0 ? 0x10b981 : 0xf43f5e, alpha: 0.95 });
      });
    }

    // 3b2. Borrador de Habitación poligonal (suelo + paredes cerradas)
    const rPts = roomPolyDraftRef.current;
    if (rPts.length > 0) {
      g.moveTo(rPts[0].x, rPts[0].y);
      for (let i = 1; i < rPts.length; i++) g.lineTo(rPts[i].x, rPts[i].y);
      if (hoverWorldRef.current) g.lineTo(hoverWorldRef.current.x, hoverWorldRef.current.y);
      g.stroke({
        color: 0xf59e0b,
        width: Math.max(invStroke * 1.8, wallSettingsRef.current.thicknessPx * 0.4),
        alpha: 0.9
      });
      const vSize = Math.max(5.5, 7 / zoom);
      rPts.forEach((pt, idx) => {
        g.circle(pt.x, pt.y, idx === 0 ? vSize * 1.35 : vSize);
        g.fill({ color: idx === 0 ? 0x10b981 : 0xf59e0b, alpha: 0.95 });
      });
    }

    // 3b3. Borrador de tejado poligonal + contorno de tejado seleccionado
    const roofDraft = roofPolyDraftRef.current;
    if (roofDraft.length > 0) {
      g.moveTo(roofDraft[0].x, roofDraft[0].y);
      for (let i = 1; i < roofDraft.length; i++) g.lineTo(roofDraft[i].x, roofDraft[i].y);
      if (hoverWorldRef.current) g.lineTo(hoverWorldRef.current.x, hoverWorldRef.current.y);
      g.stroke({ color: 0xa78bfa, width: invStroke * 1.4, alpha: 0.92 });
      const vSize = Math.max(5.5, 7 / zoom);
      roofDraft.forEach((pt, idx) => {
        g.circle(pt.x, pt.y, idx === 0 ? vSize * 1.3 : vSize);
        g.fill({ color: idx === 0 ? 0x10b981 : 0xa78bfa, alpha: 0.95 });
      });
    }

    if (selectedRoofIdRef.current && layerVisibilityRef.current.roofs) {
      const selRoof = (doc.roofs || []).find((r) => r.id === selectedRoofIdRef.current);
      if (selRoof && selRoof.contour.length >= 3) {
        g.moveTo(selRoof.contour[0].x, selRoof.contour[0].y);
        for (let i = 1; i < selRoof.contour.length; i++) {
          g.lineTo(selRoof.contour[i].x, selRoof.contour[i].y);
        }
        g.closePath();
        g.stroke({ color: 0xa78bfa, width: invStroke * 1.8, alpha: 0.96 });
      }
    }

    // 3c. Borrador de camino: dibuja la textura real en vivo en pathLiveLayer (sin taparla con línea naranja)
    const hasLivePathTex =
      Boolean(pathLiveLayerRef.current && pathLiveLayerRef.current.children.length > 0);
    const freePts = pathFreehandRef.current;
    if (freePts && freePts.length >= 2 && !hasLivePathTex) {
      g.moveTo(freePts[0].x, freePts[0].y);
      for (let i = 1; i < freePts.length; i++) g.lineTo(freePts[i].x, freePts[i].y);
      g.stroke({ color: 0xf59e0b, width: invStroke * 1.2, alpha: 0.75 });
    }

    const pDraft = pathPointsDraftRef.current;
    if (pDraft.length > 0) {
      if (!hasLivePathTex) {
        const previewPts = hoverWorldRef.current ? [...pDraft, hoverWorldRef.current] : pDraft;
        const sampled = previewPts.length >= 2 ? samplePathSpline(previewPts, 10, false) : [];
        if (sampled.length >= 2) {
          g.moveTo(sampled[0].x, sampled[0].y);
          for (let i = 1; i < sampled.length; i++) g.lineTo(sampled[i].x, sampled[i].y);
          g.stroke({ color: 0xf59e0b, width: invStroke * 1.2, alpha: 0.8 });
        }
      }
      const ptR = Math.max(5, 6.5 / zoom);
      pDraft.forEach((pt, idx) => {
        g.circle(pt.x, pt.y, idx === 0 ? ptR * 1.15 : ptR);
        g.fill({ color: idx === 0 ? 0x10b981 : 0xf59e0b, alpha: 0.95 });
        g.stroke({ color: 0x0f172a, width: invStroke * 0.7 });
      });
    }

    // 3d. Vista previa fantasma de portal (con textura real, posición y ángulo antes de hacer clic)
    const ghostLayer = portalGhostLayerRef.current;
    if (ghostLayer) {
      ghostLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    }
    const ghostPreview = portalHoverPreviewRef.current;
    if (
      activeToolRef.current === 'portal_place' &&
      ghostPreview &&
      (ghostPreview.mode === 'snapped_wall' || ghostPreview.mode === 'freestanding')
    ) {
      const ps = portalSettingsRef.current;
      const col = ps.kind === 'window' ? 0x4ade80 : 0x38bdf8;
      const widthPx = resolvePortalWidthPxFromCells(doc.pixelsPerGrid, ps.widthCells);
      const halfW = widthPx / 2;
      const hostWall =
        ghostPreview.mode === 'snapped_wall'
          ? (doc.walls || []).find((w) => w.id === ghostPreview.snap.wallId)
          : null;
      const hostThick = hostWall?.thicknessPx || DEFAULT_WALL_THICKNESS_PX;
      const halfH = Math.max(22, hostThick * 0.6);

      // Sprite fantasma con la textura elegida (orientada y escalada exactamente como quedará)
      if (ghostLayer) {
        const ghostContainer = new Container();
        ghostContainer.position.set(ghostPreview.x, ghostPreview.y);
        const cachedPortalTex = hasExpectedTextureAsset(ps.assetRef)
          ? localEditorTextureLoader.getCachedTextureSync(ps.assetRef, 'sprite')
          : null;

        if (cachedPortalTex) {
          const layout = computePortalSpriteLayout(
            {
              x: ghostPreview.x,
              y: ghostPreview.y,
              angleRad: ghostPreview.angleRad,
              widthPx,
              isOpen: ps.isOpen,
              flipped180: ps.flipped180
            },
            cachedPortalTex.width,
            cachedPortalTex.height,
            hostThick
          );
          const spr = new Sprite(cachedPortalTex);
          spr.anchor.set(0.5);
          spr.rotation = layout.rotationRad;
          spr.width = layout.width;
          spr.height = layout.height;
          spr.alpha = 0.66;
          ghostContainer.addChild(spr);
        } else {
          if (hasExpectedTextureAsset(ps.assetRef)) {
            localEditorTextureLoader
              .loadPortalTexture(ps.assetRef, folderHandlesRef.current)
              .then(() => redrawOverlay())
              .catch(() => {});
          }
          const fallback = new Container();
          fallback.rotation = ghostPreview.angleRad + (ps.flipped180 ? Math.PI : 0);
          const fg = new Graphics();
          fg.rect(-halfW, -halfH * 0.75, widthPx, halfH * 1.5);
          fg.fill({ color: ps.kind === 'window' ? 0x38bdf8 : 0x92400e, alpha: 0.45 });
          fg.stroke({ color: col, width: 3, alpha: 0.85 });
          fallback.addChild(fg);
          ghostContainer.addChild(fallback);
        }
        ghostLayer.addChild(ghostContainer);
      }

      // Contorno guía fantasma alrededor de la puerta/ventana
      const cos = Math.cos(ghostPreview.angleRad);
      const sin = Math.sin(ghostPreview.angleRad);
      const corners = [
        { x: ghostPreview.x - cos * halfW - sin * halfH, y: ghostPreview.y - sin * halfW + cos * halfH },
        { x: ghostPreview.x + cos * halfW - sin * halfH, y: ghostPreview.y + sin * halfW + cos * halfH },
        { x: ghostPreview.x + cos * halfW + sin * halfH, y: ghostPreview.y + sin * halfW - cos * halfH },
        { x: ghostPreview.x - cos * halfW + sin * halfH, y: ghostPreview.y - sin * halfW - cos * halfH }
      ];
      g.moveTo(corners[0].x, corners[0].y);
      for (let i = 1; i < corners.length; i++) g.lineTo(corners[i].x, corners[i].y);
      g.closePath();
      g.stroke({ color: col, width: invStroke * 1.5, alpha: 0.92 });
      g.circle(ghostPreview.x, ghostPreview.y, Math.max(5, 6 / zoom));
      g.fill({ color: col, alpha: 0.9 });
    }

    // 4. Cursores de pincel (terreno con vista previa circular de textura, goma/cueva, casillas de suelo, objetos y selección)
    const tool = activeToolRef.current;
    const previewContainer = brushPreviewContainerRef.current;
    const previewTiling = brushPreviewTilingRef.current;
    const previewMask = brushPreviewMaskRef.current;
    let showingTexturePreview = false;

    // 4a. Objetos seleccionados (marco individual + asas de esquina para escalar + asa superior para girar, 1 o N objetos)
    if (selectedObjectIdsRef.current.length > 0) {
      const idSet = new Set(selectedObjectIdsRef.current);
      const allObjs = doc.objects || [];
      const selectedList = allObjs.filter((o) => idSet.has(o.id));
      const rotHandleOffset = Math.max(36, 36 / zoom);
      const handleSize = Math.max(6, 7 / zoom);

      for (const obj of selectedList) {
        const gizmo = getObjectGizmoHandles(obj, rotHandleOffset);
        const [c0, c1, c2, c3] = gizmo.corners;
        g.moveTo(c0.x, c0.y);
        g.lineTo(c1.x, c1.y);
        g.lineTo(c2.x, c2.y);
        g.lineTo(c3.x, c3.y);
        g.closePath();
        g.stroke({
          color: 0x38bdf8,
          width: invStroke * (selectedList.length === 1 ? 1.35 : 1.0),
          alpha: selectedList.length === 1 ? 0.95 : 0.7
        });
      }

      const groupGizmo = getSelectionGroupGizmoHandles(selectedList, rotHandleOffset);
      if (groupGizmo) {
        if (selectedList.length > 1) {
          const [gc0, gc1, gc2, gc3] = groupGizmo.corners;
          g.moveTo(gc0.x, gc0.y);
          g.lineTo(gc1.x, gc1.y);
          g.lineTo(gc2.x, gc2.y);
          g.lineTo(gc3.x, gc3.y);
          g.closePath();
          g.stroke({ color: 0x38bdf8, width: invStroke * 1.4, alpha: 0.95 });
        }

        // Tallo y asa de giro superior (Shift = pasos de 15°)
        g.moveTo(groupGizmo.topCenter.x, groupGizmo.topCenter.y);
        g.lineTo(groupGizmo.rotateHandle.x, groupGizmo.rotateHandle.y);
        g.stroke({ color: 0x34d399, width: invStroke * 1.1, alpha: 0.9 });
        g.circle(groupGizmo.rotateHandle.x, groupGizmo.rotateHandle.y, handleSize * 1.05);
        g.fill({ color: 0x10b981, alpha: 0.96 });
        g.stroke({ color: 0x0f172a, width: invStroke * 0.8 });

        // 4 asas de esquina para escalar (Shift = mantener proporción)
        for (const corner of groupGizmo.corners) {
          g.rect(corner.x - handleSize, corner.y - handleSize, handleSize * 2, handleSize * 2);
          g.fill({ color: 0x38bdf8, alpha: 0.96 });
          g.stroke({ color: 0x0f172a, width: invStroke * 0.8 });
        }
      }
    }

    // 4b. Caja de selección múltiple de objetos
    if (objectBoxSelectRef.current) {
      const { x0, y0, x1, y1 } = objectBoxSelectRef.current;
      const rx = Math.min(x0, x1);
      const ry = Math.min(y0, y1);
      const rw = Math.abs(x1 - x0);
      const rh = Math.abs(y1 - y0);
      g.rect(rx, ry, rw, rh);
      g.fill({ color: 0x38bdf8, alpha: 0.14 });
      g.stroke({ color: 0x38bdf8, width: invStroke * 1.2, alpha: 0.95 });
    }

    // 4c. Vista previa fantasma del objeto bajo el cursor (Sin línea guía verde en siembra)
    const objGhostLayer = objectGhostLayerRef.current;
    if (objGhostLayer) {
      objGhostLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    }
    if (
      (tool === 'object_brush' || tool === 'object_place' || tool === 'roof_object_place') &&
      !spaceRef.current &&
      !objectPlaceDragRef.current
    ) {
      const obs = objectBrushSettingsRef.current;
      const previewRef =
        tool === 'roof_object_place'
          ? roofSettingsRef.current.objectAssetRef
          : obs.selectedAssetRefs[0] || null;
      const previewScale = tool === 'roof_object_place' ? roofSettingsRef.current.scale : obs.baseScale;
      if (hoverWorldRef.current && previewRef && objGhostLayer) {
        const cachedObjTex = localEditorTextureLoader.getCachedTextureSync(previewRef, 'sprite');
        if (cachedObjTex) {
          const nativeW = cachedObjTex.source?.pixelWidth || cachedObjTex.width;
          const nativeH = cachedObjTex.source?.pixelHeight || cachedObjTex.height;
          const spr = new Sprite(cachedObjTex);
          spr.anchor.set(0.5);
          spr.position.set(hoverWorldRef.current.x, hoverWorldRef.current.y);
          spr.width = Math.max(12, nativeW * previewScale);
          spr.height = Math.max(12, nativeH * previewScale);
          spr.alpha = 0.58;
          objGhostLayer.addChild(spr);
        } else {
          localEditorTextureLoader
            .loadPortalTexture(previewRef, folderHandlesRef.current)
            .then(() => redrawOverlay())
            .catch(() => {});
        }
      }
      if (tool === 'object_brush' && hoverWorldRef.current) {
        const radiusWorld = Math.max(
          obs.minSpacingPx * 0.45,
          (obs.brushRadiusCells ?? 2.5) * doc.pixelsPerGrid
        );
        const isErasingObj = obs.mode === 'erase' || altRef.current || Boolean(objectEraseDragRef.current);
        const ringColor = isErasingObj ? 0xfb7185 : 0x34d399;
        const fillColor = isErasingObj ? 0xe11d48 : 0x10b981;
        g.circle(hoverWorldRef.current.x, hoverWorldRef.current.y, radiusWorld);
        g.fill({ color: fillColor, alpha: isErasingObj ? 0.12 : 0.06 });
        g.stroke({ color: ringColor, width: invStroke * 1.2, alpha: 0.88 });
        if (!isErasingObj) {
          // Anillo interior sutil que indica la zona de mayor densidad central
          g.circle(hoverWorldRef.current.x, hoverWorldRef.current.y, radiusWorld * 0.45);
          g.stroke({ color: 0x34d399, width: invStroke * 0.65, alpha: 0.35 });
        }
      }
    }

    if (hoverWorldRef.current && !spaceRef.current) {
      if (tool === 'liquid_brush') {
        const radiusWorld = (liquidBrushRef.current.sizeCells * doc.pixelsPerGrid) / 2;
        const innerR = radiusWorld * (0.08 + liquidBrushRef.current.hardness * 0.84);
        const isErasingPreview =
          liquidBrushRef.current.mode === 'erase' ||
          altRef.current ||
          liquidPaintingRef.current?.mode === 'erase';
        const presetHex = LIQUID_PRESETS[liquidBrushRef.current.liquidType].swatchHex;
        const parsedHex = Number.parseInt(presetHex.replace('#', ''), 16) || 0x0284c7;
        const color = isErasingPreview ? 0xfb7185 : parsedHex;
        g.circle(hoverWorldRef.current.x, hoverWorldRef.current.y, radiusWorld);
        g.fill({ color, alpha: 0.16 });
        g.stroke({ color, width: invStroke * 1.25, alpha: 0.95 });
        if (innerR > 4 && liquidBrushRef.current.hardness < 0.95) {
          g.circle(hoverWorldRef.current.x, hoverWorldRef.current.y, innerR);
          g.stroke({ color, width: invStroke * 0.7, alpha: 0.45 });
        }
      } else if (tool === 'floor_brush') {
        const radiusWorld = (floorBrushRef.current.sizeCells * doc.pixelsPerGrid) / 2;
        const innerR = radiusWorld * (0.04 + floorBrushRef.current.hardness * 0.88);
        const isErasingPreview =
          floorBrushRef.current.mode === 'erase' ||
          altRef.current ||
          floorBrushPaintingRef.current?.mode === 'erase';

        if (!isErasingPreview && previewContainer && previewTiling && previewMask) {
          const floorRef = patternSettingsRef.current.assetRef;
          if (hasExpectedTextureAsset(floorRef)) {
            const cachedTex = localEditorTextureLoader.getCachedTextureSync(floorRef, 'tile');
            if (cachedTex) {
              const cx = hoverWorldRef.current.x;
              const cy = hoverWorldRef.current.y;
              const scale = patternSettingsRef.current.scale || 1;
              previewTiling.texture = cachedTex;
              previewTiling.position.set(cx - radiusWorld, cy - radiusWorld);
              previewTiling.width = radiusWorld * 2;
              previewTiling.height = radiusWorld * 2;
              previewTiling.tileScale.set(scale);
              previewTiling.tilePosition.set(-(cx - radiusWorld), -(cy - radiusWorld));
              previewTiling.alpha = Math.max(0.45, Math.min(0.84, floorBrushRef.current.opacity));

              previewMask.clear();
              previewMask.circle(cx, cy, radiusWorld);
              previewMask.fill({ color: 0xffffff });
              previewContainer.visible = true;
              showingTexturePreview = true;
            } else {
              localEditorTextureLoader
                .loadSeamlessTexture(floorRef, folderHandlesRef.current)
                .then(() => redrawOverlay())
                .catch(() => {});
            }
          }
        }

        const color = isErasingPreview ? 0xfb7185 : 0x818cf8;
        g.circle(hoverWorldRef.current.x, hoverWorldRef.current.y, radiusWorld);
        g.stroke({ color, width: invStroke * 1.15, alpha: 0.95 });
        if (innerR > 4 && floorBrushRef.current.hardness < 0.95) {
          g.circle(hoverWorldRef.current.x, hoverWorldRef.current.y, innerR);
          g.stroke({ color, width: invStroke * 0.7, alpha: 0.45 });
        }
      } else if (tool === 'floor_tile_brush') {
        const ppg = doc.pixelsPerGrid;
        const col = Math.floor(hoverWorldRef.current.x / ppg);
        const row = Math.floor(hoverWorldRef.current.y / ppg);
        if (col >= 0 && row >= 0 && col < doc.cols && row < doc.rows) {
          const isEraseCell = altRef.current || floorTilePaintingRef.current?.mode === 'erase';
          const colHex = isEraseCell ? 0xfb7185 : 0xfbbf24;
          g.rect(col * ppg, row * ppg, ppg, ppg);
          g.fill({ color: colHex, alpha: 0.22 });
          g.stroke({ color: colHex, width: invStroke * 1.4, alpha: 0.95 });
        }
      } else if (tool === 'terrain_brush' || tool === 'terrain_erase') {
        const radiusWorld = (brushRef.current.sizeCells * doc.pixelsPerGrid) / 2;
        const innerR = radiusWorld * (0.04 + brushRef.current.hardness * 0.88);
        const isErasingPreview =
          tool === 'terrain_erase' ||
          altRef.current ||
          paintingRef.current?.mode === 'erase';

        // Vista previa de la textura dentro del círculo del pincel para ranuras >= 2
        if (
          !isErasingPreview &&
          brushRef.current.activeSlotIndex >= 1 &&
          previewContainer &&
          previewTiling &&
          previewMask
        ) {
          const activeSlot = doc.terrain.slots[brushRef.current.activeSlotIndex];
          if (hasExpectedTextureAsset(activeSlot?.assetRef)) {
            const cachedTex = localEditorTextureLoader.getCachedTextureSync(
              activeSlot.assetRef,
              'tile'
            );
            if (cachedTex) {
              const cx = hoverWorldRef.current.x;
              const cy = hoverWorldRef.current.y;
              const scale = activeSlot.scale || 1;
              previewTiling.texture = cachedTex;
              previewTiling.position.set(cx - radiusWorld, cy - radiusWorld);
              previewTiling.width = radiusWorld * 2;
              previewTiling.height = radiusWorld * 2;
              previewTiling.tileScale.set(scale);
              previewTiling.tilePosition.set(-(cx - radiusWorld), -(cy - radiusWorld));
              previewTiling.alpha = Math.max(0.45, Math.min(0.82, brushRef.current.opacity));

              previewMask.clear();
              previewMask.circle(cx, cy, radiusWorld);
              previewMask.fill({ color: 0xffffff });
              previewContainer.visible = true;
              showingTexturePreview = true;
            } else {
              // Precargar en segundo plano para mostrar la vista previa en cuanto llegue
              localEditorTextureLoader
                .loadSeamlessTexture(activeSlot.assetRef, folderHandlesRef.current)
                .catch(() => {});
            }
          }
        }

        const color = isErasingPreview ? 0xfb7185 : 0x38bdf8;
        g.circle(hoverWorldRef.current.x, hoverWorldRef.current.y, radiusWorld);
        g.stroke({ color, width: invStroke * 1.15, alpha: 0.95 });
        if (innerR > 4 && brushRef.current.hardness < 0.95) {
          g.circle(hoverWorldRef.current.x, hoverWorldRef.current.y, innerR);
          g.stroke({ color, width: invStroke * 0.7, alpha: 0.45 });
        }
      } else if (tool === 'cave_brush' || tool === 'cave_erase') {
        const radiusWorld = (caveSettingsRef.current.sizeCells * doc.pixelsPerGrid) / 2;
        const isErasingCave =
          tool === 'cave_erase' || altRef.current || cavePaintingRef.current?.mode === 'erase';
        const color = isErasingCave ? 0xfb7185 : 0xa78bfa;
        g.circle(hoverWorldRef.current.x, hoverWorldRef.current.y, radiusWorld);
        g.fill({ color, alpha: 0.12 });
        g.stroke({ color, width: invStroke * 1.2, alpha: 0.92 });
      }
    }

    if (previewContainer && !showingTexturePreview) {
      previewContainer.visible = false;
    }

    // 5. Indicadores de Luces (visibles en Nivel 7, Selección universal o cuando hay una luz seleccionada)
    const lightsList = doc.lights || [];
    const showLightHandles =
      layerVisibilityRef.current.lights &&
      (activeLevelRef.current === 7 ||
        activeToolRef.current === 'light_place' ||
        activeToolRef.current === 'light_select' ||
        activeToolRef.current === 'universal_select' ||
        selectedLightIdRef.current !== null);
    if (showLightHandles) {
      const markerR = Math.max(12, 13 / zoom);
      for (const light of lightsList) {
        const isSel = light.id === selectedLightIdRef.current;
        const hexNum = Number.parseInt(light.color.replace('#', ''), 16) || 0xff9e3d;

        if (isSel) {
          const brightR = light.brightRadiusCells * doc.pixelsPerGrid;
          const dimR = light.dimRadiusCells * doc.pixelsPerGrid;
          g.circle(light.x, light.y, dimR);
          g.stroke({ color: hexNum, width: invStroke * 1.1, alpha: 0.48 });
          g.circle(light.x, light.y, brightR);
          g.stroke({ color: hexNum, width: invStroke * 1.4, alpha: 0.85 });
        }

        g.circle(light.x, light.y, markerR * 1.45);
        g.fill({ color: hexNum, alpha: isSel ? 0.38 : 0.22 });
        g.circle(light.x, light.y, markerR * 0.72);
        g.fill({ color: hexNum, alpha: 0.96 });
        g.stroke({ color: isSel ? 0xffffff : 0x0f172a, width: invStroke * (isSel ? 1.5 : 1) });
      }

      if (activeToolRef.current === 'light_place' && hoverWorldRef.current && !spaceRef.current) {
        const ls = lightSettingsRef.current;
        const hexNum = Number.parseInt(ls.color.replace('#', ''), 16) || 0xff9e3d;
        const brightR = ls.brightRadiusCells * doc.pixelsPerGrid;
        const dimR = ls.dimRadiusCells * doc.pixelsPerGrid;
        g.circle(hoverWorldRef.current.x, hoverWorldRef.current.y, dimR);
        g.stroke({ color: hexNum, width: invStroke, alpha: 0.38 });
        g.circle(hoverWorldRef.current.x, hoverWorldRef.current.y, brightR);
        g.stroke({ color: hexNum, width: invStroke * 1.2, alpha: 0.72 });
        g.circle(hoverWorldRef.current.x, hoverWorldRef.current.y, markerR * 0.6);
        g.fill({ color: hexNum, alpha: 0.8 });
      }
    }

    // 5b. Rectángulo de calibración de cuadrícula sobre imagen (con subdivisiones N×M en vivo)
    const activeCalibRect =
      rectDraftRef.current?.target === 'calibrate'
        ? rectDraftRef.current
        : activeToolRef.current === 'image_calibrate'
        ? calibRectRef.current
        : null;
    if (activeCalibRect) {
      const rx = Math.min(activeCalibRect.x0, activeCalibRect.x1);
      const ry = Math.min(activeCalibRect.y0, activeCalibRect.y1);
      const rw = Math.abs(activeCalibRect.x1 - activeCalibRect.x0);
      const rh = Math.abs(activeCalibRect.y1 - activeCalibRect.y0);
      if (rw >= 4 && rh >= 4) {
        g.rect(rx, ry, rw, rh);
        g.fill({ color: 0xfbbf24, alpha: 0.12 });
        g.stroke({ color: 0xfbbf24, width: invStroke * 1.8, alpha: 0.96 });
        const nCols = Math.max(1, Math.min(50, calibGridCountsRef.current.cols || 1));
        const nRows = Math.max(1, Math.min(50, calibGridCountsRef.current.rows || 1));
        for (let c = 1; c < nCols; c++) {
          const lx = rx + (rw * c) / nCols;
          g.moveTo(lx, ry);
          g.lineTo(lx, ry + rh);
          g.stroke({ color: 0x38bdf8, width: invStroke, alpha: 0.85 });
        }
        for (let r = 1; r < nRows; r++) {
          const ly = ry + (rh * r) / nRows;
          g.moveTo(rx, ly);
          g.lineTo(rx + rw, ly);
          g.stroke({ color: 0x38bdf8, width: invStroke, alpha: 0.85 });
        }
      }
    }

    // 5c. Contornos previsualizados de la Varita de paredes/tejados
    if (activeToolRef.current === 'wall_wand' && wandContoursRef.current.length > 0) {
      for (const loop of wandContoursRef.current) {
        if (loop.length < 3) continue;
        g.moveTo(loop[0].x, loop[0].y);
        for (let i = 1; i < loop.length; i++) g.lineTo(loop[i].x, loop[i].y);
        g.closePath();
        g.stroke({ color: 0x22d3ee, width: invStroke * 2, alpha: 0.96 });
      }
    }

    // 5d. Mancha de líquido seleccionada + Elemento resaltado al pasar el ratón en la Lista de elementos
    if (selectedLiquidBlobIdRef.current) {
      const liqBounds = getElementBoundsInMap(doc, {
        kind: 'liquid',
        id: selectedLiquidBlobIdRef.current
      });
      if (liqBounds) {
        g.rect(
          liqBounds.minX,
          liqBounds.minY,
          Math.max(8, liqBounds.maxX - liqBounds.minX),
          Math.max(8, liqBounds.maxY - liqBounds.minY)
        );
        g.stroke({ color: 0x38bdf8, width: invStroke * 1.8, alpha: 0.95 });
      }
    }

    if (hoveredElementRef.current) {
      const hBounds = getElementBoundsInMap(doc, hoveredElementRef.current);
      if (hBounds) {
        const hw = Math.max(12, hBounds.maxX - hBounds.minX);
        const hh = Math.max(12, hBounds.maxY - hBounds.minY);
        g.rect(hBounds.minX - 6, hBounds.minY - 6, hw + 12, hh + 12);
        g.fill({ color: 0xfbbf24, alpha: 0.14 });
        g.stroke({ color: 0xfbbf24, width: invStroke * 2.2, alpha: 0.98 });
        g.circle(hBounds.centerX, hBounds.centerY, Math.max(6, 8 / zoom));
        g.fill({ color: 0xfbbf24, alpha: 0.95 });
      }
    }

    // 6. Indicador de imán activo
    if (snapIndicatorRef.current && doc.snapToGrid) {
      const sp = snapIndicatorRef.current;
      const r = Math.max(6, 7 / zoom);
      g.circle(sp.x, sp.y, r);
      g.stroke({ color: 0x22d3ee, width: invStroke, alpha: 0.95 });
    }
  }, []);

  // Inicializar PixiJS v8
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let destroyed = false;
    let resizeObserver: ResizeObserver | null = null;

    const app = new Application();
    app
      .init({
        resizeTo: host,
        backgroundColor: 0x0b1120,
        antialias: true,
        autoDensity: true,
        resolution: Math.min(2, window.devicePixelRatio || 1)
      })
      .then(() => {
        if (destroyed) {
          try {
            app.destroy(true);
          } catch {
            // ignore
          }
          return;
        }

        host.innerHTML = '';
        host.appendChild(app.canvas);
        app.canvas.style.position = 'absolute';
        app.canvas.style.inset = '0';
        app.canvas.style.display = 'block';
        app.canvas.style.width = '100%';
        app.canvas.style.height = '100%';

        const world = new Container();
        world.label = 'MapEditorWorld';

        const mapBg = new Graphics();
        const baseImageLayer = new Container();
        baseImageLayer.label = 'BaseImageLayer';
        const wandPreviewLayer = new Container();
        wandPreviewLayer.label = 'WandPreviewLayer';
        const terrainLayer = new Container();
        terrainLayer.label = 'TerrainLayer';
        terrainLayer.sortableChildren = true;

        const liquidLayer = new Container();
        liquidLayer.label = 'LiquidLayer';

        const exteriorObjectsLayer = new Container();
        exteriorObjectsLayer.label = 'ExteriorObjectsLayer';

        const floorBrushLayer = new Container();
        floorBrushLayer.label = 'FloorBrushLayer';
        floorBrushLayer.sortableChildren = true;

        const floorTilesLayer = new Container();
        floorTilesLayer.label = 'FloorTilesLayer';

        const patternsLayer = new Container();
        patternsLayer.label = 'FloorPatternsLayer';

        const patternLiveLayer = new Container();
        patternLiveLayer.label = 'PatternLivePreviewLayer';

        const caveLayer = new Container();
        caveLayer.label = 'CavesLayer';

        const wallsLayer = new Container();
        wallsLayer.label = 'WallsLayer';

        const portalsLayer = new Container();
        portalsLayer.label = 'PortalsLayer';

        const portalGhostLayer = new Container();
        portalGhostLayer.label = 'PortalGhostPreviewLayer';

        const interiorObjectsLayer = new Container();
        interiorObjectsLayer.label = 'InteriorObjectsLayer';

        const pathsLayer = new Container();
        pathsLayer.label = 'PathsLayer';

        const pathLiveLayer = new Container();
        pathLiveLayer.label = 'PathLivePreviewLayer';

        const objectGhostLayer = new Container();
        objectGhostLayer.label = 'ObjectGhostPreviewLayer';

        const roofsLayer = new Container();
        roofsLayer.label = 'RoofsLayer';

        const lightingLayer = new Container();
        lightingLayer.label = 'LightingLayer';

        const gridGfx = new Graphics();
        const losOverlayGfx = new Graphics();
        const brushPreviewContainer = new Container();
        brushPreviewContainer.label = 'TerrainBrushPreviewLayer';
        brushPreviewContainer.visible = false;
        const brushPreviewTiling = new TilingSprite({
          texture: Texture.WHITE,
          width: 64,
          height: 64
        });
        const brushPreviewMask = new Graphics();
        brushPreviewContainer.addChild(brushPreviewTiling);
        brushPreviewContainer.addChild(brushPreviewMask);
        brushPreviewTiling.mask = brushPreviewMask;
        const overlayGfx = new Graphics();

        // Orden de dibujado por nivel:
        // imagen base → terreno → atrezzo exterior → suelos → paredes y puertas → atrezzo interior → caminos → tejados → luces
        world.addChild(mapBg);
        world.addChild(baseImageLayer);
        world.addChild(terrainLayer);
        world.addChild(liquidLayer);
        world.addChild(exteriorObjectsLayer);
        world.addChild(floorBrushLayer);
        world.addChild(floorTilesLayer);
        world.addChild(patternsLayer);
        world.addChild(patternLiveLayer);
        const liquidAboveFloorLayer = new Container();
        liquidAboveFloorLayer.label = 'LiquidAboveFloorLayer';
        world.addChild(liquidAboveFloorLayer);
        world.addChild(caveLayer);
        world.addChild(wallsLayer);
        world.addChild(portalsLayer);
        world.addChild(portalGhostLayer);
        world.addChild(interiorObjectsLayer);
        world.addChild(pathsLayer);
        world.addChild(pathLiveLayer);
        world.addChild(roofsLayer);
        world.addChild(objectGhostLayer);
        world.addChild(lightingLayer);
        world.addChild(wandPreviewLayer);
        world.addChild(gridGfx);
        world.addChild(losOverlayGfx);
        world.addChild(brushPreviewContainer);
        world.addChild(overlayGfx);

        app.stage.addChild(world);

        appRef.current = app;
        worldRef.current = world;
        mapBgRef.current = mapBg;
        baseImageLayerRef.current = baseImageLayer;
        wandPreviewLayerRef.current = wandPreviewLayer;
        terrainLayerRef.current = terrainLayer;
        liquidLayerRef.current = liquidLayer;
        liquidAboveFloorLayerRef.current = liquidAboveFloorLayer;
        exteriorObjectsLayerRef.current = exteriorObjectsLayer;
        floorBrushLayerRef.current = floorBrushLayer;
        floorTilesLayerRef.current = floorTilesLayer;
        caveLayerRef.current = caveLayer;
        patternsLayerRef.current = patternsLayer;
        patternLiveLayerRef.current = patternLiveLayer;
        interiorObjectsLayerRef.current = interiorObjectsLayer;
        pathsLayerRef.current = pathsLayer;
        pathLiveLayerRef.current = pathLiveLayer;
        wallsLayerRef.current = wallsLayer;
        portalsLayerRef.current = portalsLayer;
        portalGhostLayerRef.current = portalGhostLayer;
        objectGhostLayerRef.current = objectGhostLayer;
        roofsLayerRef.current = roofsLayer;
        lightingLayerRef.current = lightingLayer;
        gridGfxRef.current = gridGfx;
        losOverlayGfxRef.current = losOverlayGfx;
        brushPreviewContainerRef.current = brushPreviewContainer;
        brushPreviewTilingRef.current = brushPreviewTiling;
        brushPreviewMaskRef.current = brushPreviewMask;
        overlayGfxRef.current = overlayGfx;

        setPixiReady(true);
        fitMapToView();

        // Sincronizar renderer PixiJS y encuadre del espacio libre cuando el contenedor cambia de tamaño
        // (abrir/cerrar Biblioteca avanzada, plegar paneles laterales o redimensionar la ventana).
        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => {
            if (destroyed || !appRef.current || !hostRef.current) return;
            const w = Math.floor(hostRef.current.clientWidth);
            const h = Math.floor(hostRef.current.clientHeight);
            if (w <= 0 || h <= 0) return;
            const prev = lastViewportSizeRef.current;
            try {
              appRef.current.resize();
            } catch {
              // ignore
            }
            if (prev && (prev.w !== w || prev.h !== h)) {
              const doc = mapDocRef.current;
              const mapW = doc.cols * doc.pixelsPerGrid;
              const mapH = doc.rows * doc.pixelsPerGrid;
              const cam = cameraRef.current;
              const wasFittedInPrev =
                mapW * cam.zoom <= prev.w + 20 && mapH * cam.zoom <= prev.h + 20;
              if (wasFittedInPrev) {
                fitMapToView();
              } else {
                cameraRef.current = {
                  ...cam,
                  x: cam.x + (w - prev.w) / 2,
                  y: cam.y + (h - prev.h) / 2
                };
                lastViewportSizeRef.current = { w, h };
                applyCameraTransform();
              }
            } else {
              lastViewportSizeRef.current = { w, h };
              applyCameraTransform();
            }
            redrawLineOfSightOverlay();
            redrawOverlay();
          });
          resizeObserver.observe(host);
        }
      })
      .catch((err) => {
        console.error('[MapEditorCanvas] Error iniciando PixiJS:', err);
      });

    return () => {
      destroyed = true;
      if (resizeObserver) {
        try {
          resizeObserver.disconnect();
        } catch {
          // ignore
        }
        resizeObserver = null;
      }
      disposeSlotGrids();
      disposeBaseImageRuntime();
      disposeWandPreviewRuntime();
      disposeLiquidRuntime();
      disposeVoidGridMaskRuntime();
      disposeLightingRuntime();
      for (const t of patternTempTexturesRef.current) {
        try {
          t.destroy(true);
        } catch {
          // ignore
        }
      }
      patternTempTexturesRef.current = [];
      if (appRef.current) {
        try {
          appRef.current.destroy(true);
        } catch {
          // ignore
        }
        appRef.current = null;
      }
      setPixiReady(false);
    };
  }, [
    disposeSlotGrids,
    disposeBaseImageRuntime,
    disposeWandPreviewRuntime,
    disposeLiquidRuntime,
    disposeVoidGridMaskRuntime,
    disposeLightingRuntime,
    fitMapToView,
    applyCameraTransform,
    redrawLineOfSightOverlay,
    redrawOverlay
  ]);

  const triggerFitMapToView = useCallback(() => {
    fitMapToView();
    redrawLineOfSightOverlay();
    redrawOverlay();
  }, [fitMapToView, redrawLineOfSightOverlay, redrawOverlay]);

  const centerCameraOnWorldPoint = useCallback(
    (worldX: number, worldY: number) => {
      const metrics = getLiveCanvasProjectionMetrics();
      if (!metrics) return;
      const vw = metrics.rendererSize?.width || metrics.rect.width;
      const vh = metrics.rendererSize?.height || metrics.rect.height;
      const zoom = cameraRef.current.zoom;
      cameraRef.current = {
        zoom,
        x: vw / 2 - worldX * zoom,
        y: vh / 2 - worldY * zoom
      };
      applyCameraTransform();
      redrawLineOfSightOverlay();
      redrawOverlay();
    },
    [getLiveCanvasProjectionMetrics, applyCameraTransform, redrawLineOfSightOverlay, redrawOverlay]
  );

  const selectUniversalRef = useCallback(
    (ref: UniversalElementRef | null) => {
      onSelectPattern(null);
      onSelectPath(ref?.kind === 'path' ? ref.id : null);
      onSelectWall(ref?.kind === 'wall' ? ref.id : null, null);
      onSelectPortal(ref?.kind === 'portal' ? ref.id : null);
      onSelectObjects(ref?.kind === 'object' ? [ref.id] : []);
      onSelectLight(ref?.kind === 'light' ? ref.id : null);
      onSelectRoof?.(ref?.kind === 'roof' ? ref.id : null);
      onSelectLiquidBlob?.(ref?.kind === 'liquid' ? ref.id : null);
    },
    [
      onSelectPattern,
      onSelectPath,
      onSelectWall,
      onSelectPortal,
      onSelectObjects,
      onSelectLight,
      onSelectRoof,
      onSelectLiquidBlob
    ]
  );

  const currentUniversalSelection: UniversalElementRef | null = selectedRoofId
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
  const currentUniversalSelectionRef = useRef<UniversalElementRef | null>(currentUniversalSelection);
  currentUniversalSelectionRef.current = currentUniversalSelection;

  const handleCanvasWheelEvent = useCallback(
    (e: WheelEvent) => {
      const metrics = getLiveCanvasProjectionMetrics();
      if (!metrics) return;
      e.preventDefault();
      e.stopPropagation();
      const local = clientToCanvasLocal(e.clientX, e.clientY, metrics.rect, metrics.rendererSize);

      const res = applyWheelGestureToCamera(
        cameraRef.current,
        {
          deltaX: e.deltaX,
          deltaY: e.deltaY,
          deltaMode: e.deltaMode,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey
        },
        local.x,
        local.y,
        wheelModeRef.current
      );

      cameraRef.current = res.camera;
      applyCameraTransform();
      if (res.kind !== 'trackpad_pan') {
        redrawLineOfSightOverlay();
        redrawOverlay();
      }
    },
    [getLiveCanvasProjectionMetrics, applyCameraTransform, redrawLineOfSightOverlay, redrawOverlay]
  );

  // Exponer el handler de pellizco al guard global de ventana (capture: true)
  useEffect(() => {
    if (!canvasPinchWheelRef) return;
    canvasPinchWheelRef.current = handleCanvasWheelEvent;
    return () => {
      canvasPinchWheelRef.current = null;
    };
  }, [canvasPinchWheelRef, handleCanvasWheelEvent]);

  // Listener nativo `wheel` con `{ passive: false }`: trackpad pellizco/pan y ratón proporcional acotado
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;

    const onWheel = handleCanvasWheelEvent;
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, [handleCanvasWheelEvent]);

  // Reencuadrar automáticamente al abrir, crear o cambiar dimensiones de un mapa
  useEffect(() => {
    if (!pixiReady) return;
    disposeSlotGrids();
    if (baseTerrainSpriteRef.current) {
      baseTerrainSpriteRef.current.destroy();
      baseTerrainSpriteRef.current = null;
    }
    triggerFitMapToView();
    const rafId = requestAnimationFrame(() => {
      triggerFitMapToView();
    });
    return () => cancelAnimationFrame(rafId);
  }, [
    pixiReady,
    mapDoc.id,
    mapDoc.cols,
    mapDoc.rows,
    mapDoc.pixelsPerGrid,
    disposeSlotGrids,
    triggerFitMapToView
  ]);

  // Fondo (vacío negro para mazmorras, textura base, o gris neutro claro + borde marcado) y cuadrícula
  const baseSlotRef = mapDoc.terrain.slots[0]?.assetRef || null;
  const baseSlotPath = baseSlotRef?.relativePath || '';
  const baseSlotGranted = Boolean(
    baseSlotRef?.folderId && folderStatuses[baseSlotRef.folderId]?.permission === 'granted'
  );
  useEffect(() => {
    if (!pixiReady || !mapBgRef.current || !gridGfxRef.current) return;
    const mapW = mapDoc.cols * mapDoc.pixelsPerGrid;
    const mapH = mapDoc.rows * mapDoc.pixelsPerGrid;
    const isVoid = Boolean(mapDoc.voidBackground);
    const hasBaseTexture = !isVoid && Boolean(baseSlotPath) && baseSlotGranted;

    if (terrainLayerRef.current) {
      terrainLayerRef.current.visible = !isVoid && layerVisibility.terrain;
    }

    if (appRef.current?.renderer?.background) {
      try {
        appRef.current.renderer.background.color = isVoid ? 0x05070d : 0x0b1120;
      } catch {
        // ignore
      }
    }

    const bg = mapBgRef.current;
    bg.clear();
    if (!isVoid) {
      // Sombra proyectada fuera del lienzo del mapa
      bg.rect(28, 28, mapW, mapH);
      bg.fill({ color: 0x020617, alpha: 0.72 });
      // Superficie del mapa: oscura si hay imagen base o textura base, gris neutro claro si está vacío
      bg.rect(0, 0, mapW, mapH);
      bg.fill({ color: hasBaseTexture || Boolean(mapDoc.baseImage) ? 0x1e293b : 0xd1d5db, alpha: 1 });
      // Borde marcado alrededor del mapa para distinguir claramente dónde empieza y acaba
      const borderW = Math.max(12, Math.round(mapDoc.pixelsPerGrid * 0.08));
      bg.rect(-borderW / 2, -borderW / 2, mapW + borderW, mapH + borderW);
      bg.stroke({ color: 0x0f172a, width: borderW * 1.6, alpha: 0.95 });
      bg.rect(0, 0, mapW, mapH);
      bg.stroke({
        color: hasBaseTexture ? 0x94a3b8 : 0x334155,
        width: borderW,
        alpha: 0.95
      });
    }

    const grid = gridGfxRef.current;
    grid.clear();
    const darkSurface = isVoid || hasBaseTexture || Boolean(mapDoc.baseImage);
    const effectiveGridPrefs = resolveEffectiveEditorGridPreferences(
      gridPrefs,
      Boolean(mapDoc.baseImage)
    );
    const gridStyle = computeEditorGridStrokeStyle(
      effectiveGridPrefs,
      Math.max(0.05, zoomPercent / 100)
    );
    if (mapDoc.showGrid) {
      const step = mapDoc.pixelsPerGrid;
      for (let c = 1; c < mapDoc.cols; c++) {
        const x = c * step;
        const isMajor = c % 5 === 0;
        grid.moveTo(x, 0);
        grid.lineTo(x, mapH);
        grid.stroke({
          color: isMajor ? gridStyle.majorColor : gridStyle.minorColor,
          width: isMajor ? gridStyle.majorWidthWorld : gridStyle.minorWidthWorld,
          alpha: isMajor ? gridStyle.majorAlpha : gridStyle.minorAlpha
        });
      }
      for (let r = 1; r < mapDoc.rows; r++) {
        const y = r * step;
        const isMajor = r % 5 === 0;
        grid.moveTo(0, y);
        grid.lineTo(mapW, y);
        grid.stroke({
          color: isMajor ? gridStyle.majorColor : gridStyle.minorColor,
          width: isMajor ? gridStyle.majorWidthWorld : gridStyle.minorWidthWorld,
          alpha: isMajor ? gridStyle.majorAlpha : gridStyle.minorAlpha
        });
      }
    }
    // En modo normal (no mazmorra), dibujar borde exterior; en modo mazmorra real, sin borde claro
    if (!isVoid) {
      grid.rect(0, 0, mapW, mapH);
      grid.stroke({
        color: darkSurface ? 0xcbd5e1 : 0x1e293b,
        width: Math.max(10, Math.round(mapDoc.pixelsPerGrid * 0.06)),
        alpha: 0.92
      });
    }
    syncVoidGridMask();
  }, [
    pixiReady,
    mapDoc.voidBackground,
    mapDoc.cols,
    mapDoc.rows,
    mapDoc.pixelsPerGrid,
    mapDoc.showGrid,
    mapDoc.floorBrush,
    mapDoc.floorPatterns,
    mapDoc.floorTiles,
    mapDoc.caves,
    floorBrushRevision,
    caveRevision,
    baseSlotPath,
    baseSlotGranted,
    mapDoc.baseImage,
    terrainRevision,
    textureReloadVersion,
    syncVoidGridMask,
    gridPrefs,
    zoomPercent
  ]);

  // Sincronizar capa base "Imagen" (Mapa desde imagen local PNG/JPG/WEBP + buffer RGBA para la Varita)
  // Usa BaseImageRuntimeController para ser 100 % inmune a condiciones de carrera al cambiar de mapa,
  // aplicar detección automática o aplicar el Plan B mientras `createImageBitmap` está resolviendo.
  useEffect(() => {
    if (!pixiReady || !baseImageLayerRef.current) return;

    if (!baseImageControllerRef.current) {
      baseImageControllerRef.current = new BaseImageRuntimeController<Sprite, Texture>({
        getLayer: () => baseImageLayerRef.current,
        getLatestMap: () => mapDocRef.current,
        decodeImage: async (imgSpec): Promise<DecodedBaseImagePayload<Texture> | null> => {
          if (imgSpec.blob && typeof createImageBitmap === 'function') {
            try {
              const bitmap = await createImageBitmap(imgSpec.blob);
              const texture = Texture.from(bitmap);
              return { texture, bitmap, drawSource: bitmap };
            } catch {
              // Fallback a HTMLImageElement si createImageBitmap falla con algún formato
            }
          }
          const srcUrl =
            imgSpec.dataUrl || (imgSpec.blob ? URL.createObjectURL(imgSpec.blob) : '');
          if (!srcUrl) return null;
          const objectUrl = imgSpec.dataUrl ? undefined : srcUrl;
          const el = await new Promise<HTMLImageElement>((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('Base image load failed'));
            img.src = srcUrl;
          });
          const texture = Texture.from(el);
          return { texture, objectUrl, drawSource: el };
        },
        createSprite: (texture) => new Sprite(texture),
        destroyTexture: (texture) => {
          texture.destroy(true);
        },
        onDecodedSource: (imgSpec, drawSource) => {
          if (!drawSource || typeof document === 'undefined') return;
          const maxDim = 1024;
          const scale = Math.min(1, maxDim / Math.max(imgSpec.naturalWidth, imgSpec.naturalHeight));
          const bw = Math.max(8, Math.round(imgSpec.naturalWidth * scale));
          const bh = Math.max(8, Math.round(imgSpec.naturalHeight * scale));
          const c = document.createElement('canvas');
          c.width = bw;
          c.height = bh;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(drawSource, 0, 0, bw, bh);
            wandRgbaRef.current = {
              rgba: ctx.getImageData(0, 0, bw, bh).data,
              width: bw,
              height: bh
            };
          }
        },
        onDisposed: () => {
          wandRgbaRef.current = null;
        },
        onError: (err) => {
          console.warn('[MapEditorCanvas] No se pudo cargar la imagen base:', err);
        }
      });
    }

    const baseImg = mapDoc.baseImage;
    if (!baseImg || (!baseImg.blob && !baseImg.dataUrl)) {
      baseImageControllerRef.current.dispose();
      wandRgbaRef.current = null;
      clearWandSelection();
      return;
    }

    // Asegurar visibilidad de la capa base según layerVisibility
    baseImageLayerRef.current.visible = layerVisibilityRef.current.image !== false;
    void baseImageControllerRef.current.sync(mapDoc.id, baseImg);
  }, [
    pixiReady,
    mapDoc.id,
    mapDoc.baseImage?.blob,
    mapDoc.baseImage?.dataUrl,
    mapDoc.baseImage?.offsetX,
    mapDoc.baseImage?.offsetY,
    mapDoc.baseImage?.scaleX,
    mapDoc.baseImage?.scaleY,
    mapDoc.baseImage?.naturalWidth,
    mapDoc.baseImage?.naturalHeight,
    mapDoc.baseImage?.opacity,
    clearWandSelection
  ]);

  // Limpiar selección de la varita y rectángulo de calibración al cambiar de mapa
  // (el ciclo de vida de la imagen base lo gestiona únicamente BaseImageRuntimeController arriba)
  useEffect(() => {
    clearWandSelection();
    setCalibRect(null);
  }, [mapDoc.id, clearWandSelection]);

  useEffect(() => {
    if (activeTool !== 'wall_wand') {
      if (wandPreviewRuntimeRef.current) {
        wandPreviewRuntimeRef.current.sprite.visible = false;
      }
    } else if (wandSeedsRef.current.length > 0) {
      recomputeWandPreview(wandSettings);
      redrawOverlay();
    }
  }, [activeTool, wandSettings, recomputeWandPreview, redrawOverlay]);

  // Sincronizar Terreno (sin dibujar suelo oscuro en silencio si falla la carga)
  useEffect(() => {
    if (!pixiReady || !terrainLayerRef.current) return;
    let cancelled = false;
    const doc = mapDoc;
    const mapW = doc.cols * doc.pixelsPerGrid;
    const mapH = doc.rows * doc.pixelsPerGrid;

    const syncTerrain = async () => {
      const baseSlot = doc.terrain.slots[0];
      if (hasExpectedTextureAsset(baseSlot?.assetRef)) {
        const tex = await localEditorTextureLoader.loadSeamlessTexture(
          baseSlot.assetRef,
          folderHandlesRef.current
        );
        if (cancelled || !terrainLayerRef.current) return;
        if (tex) {
          if (!baseTerrainSpriteRef.current) {
            const spr = new TilingSprite({ texture: tex, width: mapW, height: mapH });
            spr.zIndex = 0;
            terrainLayerRef.current.addChild(spr);
            baseTerrainSpriteRef.current = spr;
          }
          baseTerrainSpriteRef.current.texture = tex;
          baseTerrainSpriteRef.current.width = mapW;
          baseTerrainSpriteRef.current.height = mapH;
          baseTerrainSpriteRef.current.tileScale.set(baseSlot.scale || 1);
          baseTerrainSpriteRef.current.visible = true;
          terrainLayerRef.current.sortChildren();
        } else {
          if (baseTerrainSpriteRef.current) {
            baseTerrainSpriteRef.current.visible = false;
          }
          reportTextureFailure(baseSlot.assetRef);
        }
      } else if (baseTerrainSpriteRef.current) {
        baseTerrainSpriteRef.current.visible = false;
      }

      for (let s = 1; s < MAX_TERRAIN_SLOTS; s++) {
        const slot = doc.terrain.slots[s];
        const hasBlend = Boolean(doc.terrain.blendMaps[s]);

        if (!hasExpectedTextureAsset(slot?.assetRef) || !hasBlend) {
          const existing = slotGridsRef.current.get(s);
          if (existing) existing.container.visible = false;
          continue;
        }

        const tex = await localEditorTextureLoader.loadSeamlessTexture(
          slot.assetRef,
          folderHandlesRef.current
        );
        if (cancelled) return;
        if (!tex) {
          const existing = slotGridsRef.current.get(s);
          if (existing) existing.container.visible = false;
          reportTextureFailure(slot.assetRef);
          continue;
        }

        const grid = ensureSlotChunkGrid(s, tex, slot.scale || 1);
        if (grid) {
          grid.container.visible = true;
          uploadMaskDirtyRectForSlot(s, null);
        }
      }
    };

    syncTerrain();
    return () => {
      cancelled = true;
    };
  }, [
    pixiReady,
    mapDoc,
    terrainRevision,
    textureReloadVersion,
    folderHandles,
    ensureSlotChunkGrid,
    uploadMaskDirtyRectForSlot,
    reportTextureFailure
  ]);

  // Sincronizar Cuevas (suelo interior desde ranura de terreno + borde oscuro rocoso exterior)
  useEffect(() => {
    if (!pixiReady || !caveLayerRef.current) return;
    let cancelled = false;

    const rebuildCaves = async () => {
      const layer = caveLayerRef.current;
      if (!layer) return;
      layer.removeChildren().forEach((c) => c.destroy({ children: true }));

      const cave = mapDoc.caves;
      if (!cave || !cave.contours || cave.contours.length === 0) {
        redrawLineOfSightOverlay();
        return;
      }

      const mapW = mapDoc.cols * mapDoc.pixelsPerGrid;
      const mapH = mapDoc.rows * mapDoc.pixelsPerGrid;
      const slotRef = mapDoc.terrain.slots[cave.floorSlotIndex]?.assetRef || null;
      const floorRef = cave.floorAssetRef || slotRef;
      const floorTex = floorRef
        ? await localEditorTextureLoader.loadSeamlessTexture(floorRef, folderHandlesRef.current)
        : null;
      if (cancelled || !caveLayerRef.current) return;

      // 1. Sombra exterior difusa + borde rocoso oscuro alrededor del contorno de la cueva
      const outerRim = new Graphics();
      for (const loop of cave.contours) {
        if (loop.length < 3) continue;
        outerRim.moveTo(loop[0].x, loop[0].y);
        for (let i = 1; i < loop.length; i++) outerRim.lineTo(loop[i].x, loop[i].y);
        outerRim.closePath();
        outerRim.stroke({
          color: 0x020617,
          width: mapDoc.pixelsPerGrid * 0.42,
          alpha: 0.45,
          join: 'round'
        });
        outerRim.moveTo(loop[0].x, loop[0].y);
        for (let i = 1; i < loop.length; i++) outerRim.lineTo(loop[i].x, loop[i].y);
        outerRim.closePath();
        outerRim.stroke({
          color: 0x1c1917,
          width: mapDoc.pixelsPerGrid * 0.24,
          alpha: 0.95,
          join: 'round'
        });
      }
      caveLayerRef.current.addChild(outerRim);

      // 2. Suelo interior de la cueva (textura de la ranura de terreno o roca gris cálida por defecto)
      const floorContainer = new Container();
      const maskGfx = new Graphics();
      for (const loop of cave.contours) {
        if (loop.length < 3) continue;
        maskGfx.moveTo(loop[0].x, loop[0].y);
        for (let i = 1; i < loop.length; i++) maskGfx.lineTo(loop[i].x, loop[i].y);
        maskGfx.closePath();
        maskGfx.fill({ color: 0xffffff });
      }

      if (floorTex) {
        const floorSprite = new TilingSprite({ texture: floorTex, width: mapW, height: mapH });
        const slotScale = mapDoc.terrain.slots[cave.floorSlotIndex]?.scale || 1;
        floorSprite.tileScale.set(slotScale);
        floorContainer.addChild(floorSprite);
        floorContainer.addChild(maskGfx);
        floorSprite.mask = maskGfx;
      } else if (hasExpectedTextureAsset(floorRef)) {
        // La cueva esperaba una textura real que no se pudo leer: no rellenar con suelo oscuro en silencio
        reportTextureFailure(floorRef);
      } else {
        const fallbackFloor = new Graphics();
        for (const loop of cave.contours) {
          if (loop.length < 3) continue;
          fallbackFloor.moveTo(loop[0].x, loop[0].y);
          for (let i = 1; i < loop.length; i++) fallbackFloor.lineTo(loop[i].x, loop[i].y);
          fallbackFloor.closePath();
          fallbackFloor.fill({ color: 0x44403c, alpha: 0.92 });
        }
        floorContainer.addChild(fallbackFloor);
      }
      caveLayerRef.current.addChild(floorContainer);

      // 3. Arista interior nítida de roca oscura para definir el muro de cueva
      const innerEdge = new Graphics();
      for (const loop of cave.contours) {
        if (loop.length < 3) continue;
        innerEdge.moveTo(loop[0].x, loop[0].y);
        for (let i = 1; i < loop.length; i++) innerEdge.lineTo(loop[i].x, loop[i].y);
        innerEdge.closePath();
        innerEdge.stroke({
          color: 0x0c0a09,
          width: Math.max(8, mapDoc.pixelsPerGrid * 0.08),
          alpha: 0.9,
          join: 'round'
        });
      }
      caveLayerRef.current.addChild(innerEdge);
      redrawLineOfSightOverlay();
    };

    rebuildCaves();
    return () => {
      cancelled = true;
    };
  }, [
    pixiReady,
    mapDoc.caves,
    caveRevision,
    textureReloadVersion,
    mapDoc.terrain.slots,
    mapDoc.cols,
    mapDoc.rows,
    mapDoc.pixelsPerGrid,
    folderHandles,
    redrawLineOfSightOverlay,
    reportTextureFailure
  ]);

  // Sincronizar Patrones de suelo (ahora con soporte de tramos curvos Bézier)
  useEffect(() => {
    if (!pixiReady || !patternsLayerRef.current) return;
    let cancelled = false;

    const rebuildPatterns = async () => {
      const layer = patternsLayerRef.current;
      if (!layer) return;

      layer.removeChildren().forEach((child) => child.destroy({ children: true }));
      for (const t of patternTempTexturesRef.current) {
        try {
          t.destroy(true);
        } catch {
          // ignore
        }
      }
      patternTempTexturesRef.current = [];

      for (const pat of mapDoc.floorPatterns) {
        if (!pat.points || pat.points.length < 3) continue;
        const expandedPts = expandShapeToPolyline(pat.points, true, pat.segmentCurves, 12);
        const tex = await localEditorTextureLoader.loadSeamlessTexture(
          pat.assetRef,
          folderHandlesRef.current
        );
        if (cancelled || !patternsLayerRef.current) return;

        const bounds = getPolygonBounds(expandedPts);
        if (bounds.width < 2 || bounds.height < 2) continue;

        const container = new Container();
        const pad = pat.softEdge ? Math.max(8, pat.softEdgePx * 1.5) : 0;
        const fillW = bounds.width + pad * 2;
        const fillH = bounds.height + pad * 2;

        if (tex) {
          const tiling = new TilingSprite({ texture: tex, width: fillW, height: fillH });
          tiling.position.set(bounds.minX - pad, bounds.minY - pad);
          tiling.tileScale.set(pat.scale || 1);
          tiling.tileRotation = ((pat.rotationDeg || 0) * Math.PI) / 180;
          tiling.alpha = pat.opacity ?? 1;
          container.addChild(tiling);

          if (pat.softEdge && pat.softEdgePx > 0) {
            const softMask = createSoftPolygonMaskTexture(
              expandedPts,
              bounds.minX,
              bounds.minY,
              bounds.width,
              bounds.height,
              pat.softEdgePx
            );
            if (softMask) {
              patternTempTexturesRef.current.push(softMask.texture);
              const maskSprite = new Sprite(softMask.texture);
              maskSprite.position.set(bounds.minX - softMask.padWorld, bounds.minY - softMask.padWorld);
              maskSprite.width = bounds.width + softMask.padWorld * 2;
              maskSprite.height = bounds.height + softMask.padWorld * 2;
              container.addChild(maskSprite);
              tiling.mask = maskSprite;
            }
          } else {
            const maskGfx = new Graphics();
            maskGfx.moveTo(expandedPts[0].x, expandedPts[0].y);
            for (let i = 1; i < expandedPts.length; i++) maskGfx.lineTo(expandedPts[i].x, expandedPts[i].y);
            maskGfx.closePath();
            maskGfx.fill({ color: 0xffffff });
            container.addChild(maskGfx);
            tiling.mask = maskGfx;
          }
          patternsLayerRef.current.addChild(container);
        } else {
          // No dibujar sustituto gris en silencio cuando falla la carga de la textura
          reportTextureFailure(pat.assetRef);
        }
      }

      redrawOverlay();
    };

    rebuildPatterns();
    return () => {
      cancelled = true;
    };
  }, [pixiReady, mapDoc.floorPatterns, folderHandles, textureReloadVersion, redrawOverlay, reportTextureFailure]);

  // Sincronizar Caminos (sin sustituto marrón en silencio cuando falla la textura)
  useEffect(() => {
    if (!pixiReady || !pathsLayerRef.current) return;
    let cancelled = false;

    const rebuildPaths = async () => {
      const layer = pathsLayerRef.current;
      if (!layer) return;
      layer.removeChildren().forEach((child) => child.destroy({ children: true }));

      for (const pathItem of mapDoc.paths || []) {
        if (!pathItem.points || pathItem.points.length < 2) continue;
        const tex = await localEditorTextureLoader.loadPathTexture(
          pathItem.assetRef,
          folderHandlesRef.current
        );
        if (cancelled || !pathsLayerRef.current) return;

        if (!tex) {
          reportTextureFailure(pathItem.assetRef);
          continue;
        }

        const ribbon = buildPathRibbonMeshData(pathItem.points, {
          widthPx: pathItem.widthPx || tex.height || DEFAULT_PATH_WIDTH_PX,
          scale: pathItem.scale || 1,
          textureWidth: tex.width || 1024,
          textureHeight: tex.height || pathItem.widthPx || DEFAULT_PATH_WIDTH_PX,
          flipSide: pathItem.flipSide,
          closed: pathItem.closed,
          samplesPerSegment: 14,
          segmentCurves: pathItem.segmentCurves
        });
        if (!ribbon) continue;

        const geometry = new MeshGeometry({
          positions: ribbon.positions,
          uvs: ribbon.uvs,
          indices: ribbon.indices
        });
        const mesh = new Mesh({ geometry, texture: tex });
        mesh.alpha = pathItem.opacity ?? 1;
        pathsLayerRef.current.addChild(mesh);
      }

      redrawOverlay();
    };

    rebuildPaths();
    return () => {
      cancelled = true;
    };
  }, [pixiReady, mapDoc.paths, folderHandles, textureReloadVersion, redrawOverlay, reportTextureFailure]);

  // Sincronizar Paredes (recortadas automáticamente alrededor de los portales + sombra suave opcional)
  useEffect(() => {
    if (!pixiReady || !wallsLayerRef.current) return;
    let cancelled = false;

    const rebuildWalls = async () => {
      const layer = wallsLayerRef.current;
      if (!layer) return;
      layer.removeChildren().forEach((child) => child.destroy({ children: true }));

      const wallsList = mapDoc.walls || [];
      const portalsList = mapDoc.portals || [];

      for (const wall of wallsList) {
        if (!wall.points || wall.points.length < 2) continue;
        const wallKind = wall.kind ?? 'wall';
        const hasTextureRef = hasExpectedTextureAsset(wall.assetRef);

        if (!hasTextureRef) {
          // Pared de solo visión (sin textura): NO dibuja malla gris ni sombra;
          // solo una línea de edición discreta y legible para seleccionarla (y la vista "Líneas de visión").
          const visionGfx = new Graphics();
          const segs = wall.solidSegments || [];
          const wStroke = Math.max(3, Math.min(7, (mapDoc.pixelsPerGrid || 64) * 0.055));
          const color =
            wallKind === 'low' ? 0xf59e0b : wallKind === 'window' ? 0x38bdf8 : 0xf43f5e;
          if (wallKind === 'wall') {
            for (const seg of segs) {
              visionGfx.moveTo(seg.p1.x, seg.p1.y);
              visionGfx.lineTo(seg.p2.x, seg.p2.y);
            }
            visionGfx.stroke({ color, width: wStroke, alpha: 0.72, cap: 'round' });
          } else {
            const dashLen = wallKind === 'low' ? wStroke * 3.2 : wStroke * 0.65;
            const gapLen = wallKind === 'low' ? wStroke * 2.2 : wStroke * 1.9;
            for (const seg of segs) {
              const dx = seg.p2.x - seg.p1.x;
              const dy = seg.p2.y - seg.p1.y;
              const len = Math.hypot(dx, dy);
              if (len < 1) continue;
              const ux = dx / len;
              const uy = dy / len;
              let t = 0;
              while (t < len) {
                const tEnd = Math.min(len, t + dashLen);
                visionGfx.moveTo(seg.p1.x + ux * t, seg.p1.y + uy * t);
                visionGfx.lineTo(seg.p1.x + ux * tEnd, seg.p1.y + uy * tEnd);
                t += dashLen + gapLen;
              }
            }
            visionGfx.stroke({ color, width: wStroke, alpha: 0.82, cap: 'round' });
          }
          wallsLayerRef.current?.addChild(visionGfx);
          continue;
        }

        const tex = await localEditorTextureLoader.loadPathTexture(
          wall.assetRef,
          folderHandlesRef.current
        );
        if (cancelled || !wallsLayerRef.current) return;

        if (!tex) {
          // No dibujar pared gris sustituta en silencio si faltan permisos o falló la textura
          reportTextureFailure(wall.assetRef);
          continue;
        }

        // Sombra suave proyectada hacia el suelo (activable)
        if (wall.castShadow) {
          const shadowMeshes = buildWallRibbonMeshes(
            wall,
            portalsList,
            tex.width || 512,
            tex.height || 64,
            wall.thicknessPx * 1.48,
            wall.thicknessPx * 0.24,
            wall.thicknessPx * 0.28
          );
          for (const sm of shadowMeshes) {
            const geom = new MeshGeometry({
              positions: sm.positions,
              uvs: sm.uvs,
              indices: sm.indices
            });
            const shadowMesh = new Mesh({ geometry: geom, texture: Texture.WHITE });
            shadowMesh.tint = 0x020617;
            shadowMesh.alpha = 0.34;
            wallsLayerRef.current.addChild(shadowMesh);
          }
        }

        // Mallas texturizadas de la pared con esquinas en inglete
        const wallMeshes = buildWallRibbonMeshes(
          wall,
          portalsList,
          tex.width || 512,
          tex.height || 64
        );

        for (const wm of wallMeshes) {
          const geom = new MeshGeometry({
            positions: wm.positions,
            uvs: wm.uvs,
            indices: wm.indices
          });
          const mesh = new Mesh({ geometry: geom, texture: tex });
          mesh.alpha =
            wallKind === 'wall'
              ? wall.opacity ?? 1
              : Math.min(wall.opacity ?? 1, 0.8);
          wallsLayerRef.current.addChild(mesh);
        }

        // Indicador visual de estilo de línea para distinguir 'low' (discontinua) y 'window' (punteada)
        if (wallKind === 'low' || wallKind === 'window') {
          const styleGfx = new Graphics();
          const segs = wall.solidSegments || [];
          const wStroke = Math.max(4, Math.min(10, wall.thicknessPx * 0.28));
          const dashLen = wallKind === 'low' ? wStroke * 3.2 : wStroke * 0.65;
          const gapLen = wallKind === 'low' ? wStroke * 2.2 : wStroke * 1.9;
          const color = wallKind === 'low' ? 0xf59e0b : 0x38bdf8;
          for (const seg of segs) {
            const dx = seg.p2.x - seg.p1.x;
            const dy = seg.p2.y - seg.p1.y;
            const len = Math.hypot(dx, dy);
            if (len < 1e-3) continue;
            const ux = dx / len;
            const uy = dy / len;
            let dist = 0;
            while (dist < len) {
              const end = Math.min(len, dist + dashLen);
              styleGfx.moveTo(seg.p1.x + ux * dist, seg.p1.y + uy * dist);
              styleGfx.lineTo(seg.p1.x + ux * end, seg.p1.y + uy * end);
              styleGfx.stroke({ color, width: wStroke, alpha: 0.92, cap: 'round' });
              dist += dashLen + gapLen;
            }
          }
          wallsLayerRef.current.addChild(styleGfx);
        }
      }

      redrawLineOfSightOverlay();
      redrawOverlay();
    };

    rebuildWalls();
    return () => {
      cancelled = true;
    };
  }, [
    pixiReady,
    mapDoc.walls,
    mapDoc.portals,
    folderHandles,
    textureReloadVersion,
    redrawLineOfSightOverlay,
    redrawOverlay,
    reportTextureFailure
  ]);

  // Sincronizar Puertas y Ventanas (portals): precarga todas las texturas antes de reemplazar hijos
  useEffect(() => {
    if (!pixiReady || !portalsLayerRef.current) return;
    let cancelled = false;

    const rebuildPortals = async () => {
      const portalsList = mapDoc.portals || [];
      const wallsList = mapDoc.walls || [];

      const loadedTextures = await Promise.all(
        portalsList.map((portal) =>
          hasExpectedTextureAsset(portal.assetRef)
            ? localEditorTextureLoader.loadPortalTexture(portal.assetRef, folderHandlesRef.current)
            : Promise.resolve(null)
        )
      );
      if (cancelled || !portalsLayerRef.current) return;

      const layer = portalsLayerRef.current;
      layer.removeChildren().forEach((child) => child.destroy({ children: true }));

      portalsList.forEach((portal, idx) => {
        const tex = loadedTextures[idx];
        const hostWall = wallsList.find((w) => w.id === portal.wallId);
        const hostThickness = hostWall?.thicknessPx || DEFAULT_WALL_THICKNESS_PX;

        if (!tex && hasExpectedTextureAsset(portal.assetRef)) {
          // No dibujar rectángulo marrón/azul sustituto en silencio si la textura no pudo leerse
          reportTextureFailure(portal.assetRef);
          return;
        }

        const container = new Container();
        container.position.set(portal.x, portal.y);

        if (tex) {
          const layout = computePortalSpriteLayout(portal, tex.width, tex.height, hostThickness);
          const spr = new Sprite(tex);
          spr.anchor.set(0.5);
          spr.rotation = layout.rotationRad;
          spr.width = layout.width;
          spr.height = layout.height;
          spr.alpha = layout.alpha;
          container.addChild(spr);
        } else {
          // Dibujo arquitectónico solo cuando el portal no tiene ninguna textura asignada
          const fallback = new Container();
          fallback.rotation = portal.angleRad + (portal.flipped180 ? Math.PI : 0);
          const g = new Graphics();
          const halfW = portal.widthPx / 2;
          const halfH = Math.max(18, hostThickness * 0.45);
          g.rect(-halfW, -halfH, portal.widthPx, halfH * 2);
          g.fill({
            color: portal.kind === 'window' ? 0x38bdf8 : 0x92400e,
            alpha: portal.kind === 'window' ? 0.55 : portal.isOpen ? 0.45 : 0.94
          });
          g.stroke({ color: portal.kind === 'window' ? 0xe0f2fe : 0x451a03, width: 4 });
          if (portal.kind === 'window') {
            g.moveTo(0, -halfH);
            g.lineTo(0, halfH);
            g.moveTo(-halfW, 0);
            g.lineTo(halfW, 0);
            g.stroke({ color: 0xe0f2fe, width: 3, alpha: 0.9 });
          } else {
            g.circle(halfW * 0.65, 0, Math.max(4, halfH * 0.25));
            g.fill({ color: 0xfbbf24, alpha: 0.95 });
          }
          fallback.addChild(g);
          container.addChild(fallback);
        }

        // Si es puerta abierta, añadir arco sutil de hoja abierta sin tapar la textura
        if (portal.isOpen && portal.kind === 'door') {
          const swingContainer = new Container();
          swingContainer.rotation = portal.angleRad + (portal.flipped180 ? Math.PI : 0);
          const openGfx = new Graphics();
          openGfx.moveTo(-portal.widthPx / 2, 0);
          openGfx.lineTo(-portal.widthPx / 2, portal.widthPx * 0.68);
          openGfx.stroke({ color: 0x93c5fd, width: 5, alpha: 0.78 });
          openGfx.arc(-portal.widthPx / 2, 0, portal.widthPx * 0.68, 0, Math.PI / 2);
          openGfx.stroke({ color: 0x93c5fd, width: 3, alpha: 0.45 });
          swingContainer.addChild(openGfx);
          container.addChild(swingContainer);
        }

        layer.addChild(container);
      });

      redrawLineOfSightOverlay();
      redrawOverlay();
    };

    rebuildPortals();
    return () => {
      cancelled = true;
    };
  }, [
    pixiReady,
    mapDoc.portals,
    mapDoc.walls,
    folderHandles,
    textureReloadVersion,
    redrawLineOfSightOverlay,
    redrawOverlay,
    reportTextureFailure
  ]);

  // Sincronizar Líquidos procedurales (estático al exportar / con animación suave opcional en el editor)
  useEffect(() => {
    if (!pixiReady) return;
    const liq = mapDoc.liquid;
    const animate = Boolean(liq?.animateInEditor && hasPaintedLiquidPixels(liq));
    if (!animate) {
      liquidPhaseRef.current = 0;
    }
    redrawLiquidSurface(animate ? liquidPhaseRef.current : 0);

    if (!animate) return;
    const intervalId = window.setInterval(() => {
      liquidPhaseRef.current = (liquidPhaseRef.current + 0.22) % (Math.PI * 200);
      redrawLiquidSurface(liquidPhaseRef.current);
    }, 125);
    return () => window.clearInterval(intervalId);
  }, [
    pixiReady,
    mapDoc.id,
    mapDoc.cols,
    mapDoc.rows,
    mapDoc.pixelsPerGrid,
    mapDoc.liquid,
    liquidRevision,
    redrawLiquidSurface
  ]);

  // Sincronizar capas del Pincel libre de Suelos (Nivel 3, chunks suaves encima del terreno)
  useEffect(() => {
    if (!pixiReady || !floorBrushLayerRef.current) return;
    let cancelled = false;

    const syncFloorBrush = async () => {
      const fb = mapDoc.floorBrush;
      const activeKeys = new Set<string>();
      const layers = fb?.layers || [];

      for (let i = 0; i < layers.length; i++) {
        const layerItem = layers[i];
        const key = `${layerItem.assetRef.folderId}::${layerItem.assetRef.relativePath}`;
        activeKeys.add(key);

        if (!hasExpectedTextureAsset(layerItem.assetRef)) continue;
        const tex = await localEditorTextureLoader.loadSeamlessTexture(
          layerItem.assetRef,
          folderHandlesRef.current
        );
        if (cancelled) return;
        if (!tex) {
          reportTextureFailure(layerItem.assetRef);
          const existing = floorBrushGridsRef.current.get(key);
          if (existing) existing.container.visible = false;
          continue;
        }
        const grid = ensureFloorBrushChunkGrid(key, i, tex, layerItem.scale || 1);
        if (grid && fb) {
          grid.container.visible = true;
          uploadFloorBrushDirtyRect(key, layerItem.mask, fb.maskWidth, null);
        }
      }

      for (const [key, grid] of floorBrushGridsRef.current.entries()) {
        if (!activeKeys.has(key)) {
          grid.container.visible = false;
        }
      }
    };

    syncFloorBrush();
    return () => {
      cancelled = true;
    };
  }, [
    pixiReady,
    mapDoc.id,
    mapDoc.cols,
    mapDoc.rows,
    mapDoc.floorBrush,
    floorBrushRevision,
    folderHandles,
    textureReloadVersion,
    ensureFloorBrushChunkGrid,
    uploadFloorBrushDirtyRect,
    reportTextureFailure
  ]);

  // Sincronizar Suelos por casillas (Nivel 3 — pincel por casillas)
  useEffect(() => {
    if (!pixiReady || !floorTilesLayerRef.current) return;
    let cancelled = false;

    const rebuildFloorTiles = async () => {
      const tiles = mapDoc.floorTiles || [];
      const ppg = mapDoc.pixelsPerGrid;
      const loadedTextures = await Promise.all(
        tiles.map((t) =>
          hasExpectedTextureAsset(t.assetRef)
            ? localEditorTextureLoader.loadSeamlessTexture(t.assetRef, folderHandlesRef.current)
            : Promise.resolve(null)
        )
      );
      if (cancelled || !floorTilesLayerRef.current) return;

      const layer = floorTilesLayerRef.current;
      layer.removeChildren().forEach((child) => child.destroy({ children: true }));

      tiles.forEach((tile, idx) => {
        const tex = loadedTextures[idx];
        if (!tex) {
          if (hasExpectedTextureAsset(tile.assetRef)) {
            reportTextureFailure(tile.assetRef);
          }
          return;
        }
        const x = tile.col * ppg;
        const y = tile.row * ppg;
        const tileContainer = new Container();
        tileContainer.position.set(x, y);

        const tiling = new TilingSprite({ texture: tex, width: ppg, height: ppg });
        tiling.tileScale.set(tile.scale || 1);
        tiling.tileRotation = ((tile.rotationDeg || 0) * Math.PI) / 180;
        tiling.tilePosition.set(-x, -y);
        tiling.alpha = tile.opacity ?? 1;

        tileContainer.addChild(tiling);
        layer.addChild(tileContainer);
      });
    };

    rebuildFloorTiles();
    return () => {
      cancelled = true;
    };
  }, [pixiReady, mapDoc.floorTiles, mapDoc.pixelsPerGrid, folderHandles, textureReloadVersion, reportTextureFailure]);

  // Sincronizar Objetos de Atrezzo exterior (Nivel 2) e interior (Nivel 5) respetando el orden de niveles
  // Si todas las texturas están ya en caché, renderiza de forma síncrona (sin parpadeo en siembra/giro en vivo).
  useEffect(() => {
    if (!pixiReady || !exteriorObjectsLayerRef.current || !interiorObjectsLayerRef.current) return;
    let cancelled = false;

    const renderWithTextures = (
      objects: EditorObjectInstance[],
      loadedTextures: Array<Texture | null>
    ) => {
      if (cancelled || !exteriorObjectsLayerRef.current || !interiorObjectsLayerRef.current) return;

      const extLayer = exteriorObjectsLayerRef.current;
      const intLayer = interiorObjectsLayerRef.current;
      extLayer.removeChildren().forEach((child) => child.destroy({ children: true }));
      intLayer.removeChildren().forEach((child) => child.destroy({ children: true }));

      objects.forEach((obj, idx) => {
        const tex = loadedTextures[idx];
        if (!tex) {
          if (hasExpectedTextureAsset(obj.assetRef)) {
            reportTextureFailure(obj.assetRef);
          }
          return;
        }

        const nativeW = tex.source?.pixelWidth || tex.width;
        const nativeH = tex.source?.pixelHeight || tex.height;
        const resolvedDims = resolveNativeObjectDisplaySize(obj, {
          width: nativeW,
          height: nativeH
        });
        // Sincronizar dimensiones nativas reales en el objeto para que hit-test y gizmo sean 1:1
        if (nativeW > 0 && nativeH > 0) {
          obj.baseWidthPx = resolvedDims.baseWidthPx;
          obj.baseHeightPx = resolvedDims.baseHeightPx;
        }
        const displayW = resolvedDims.displayWidthPx;
        const displayH = resolvedDims.displayHeightPx;

        const holder = new Container();
        holder.position.set(obj.x, obj.y);

        if (obj.castShadow) {
          const shadowSpr = new Sprite(tex);
          shadowSpr.anchor.set(0.5);
          shadowSpr.position.set(12, 16);
          shadowSpr.rotation = obj.rotationRad;
          shadowSpr.width = displayW;
          shadowSpr.height = displayH;
          if (obj.flipX) {
            shadowSpr.scale.x = -Math.abs(shadowSpr.scale.x);
          }
          shadowSpr.tint = 0x020617;
          shadowSpr.alpha = 0.34 * (obj.opacity ?? 1);
          holder.addChild(shadowSpr);
        }

        const spr = new Sprite(tex);
        spr.anchor.set(0.5);
        spr.rotation = obj.rotationRad;
        spr.width = displayW;
        spr.height = displayH;
        if (obj.flipX) {
          spr.scale.x = -Math.abs(spr.scale.x);
        }
        spr.alpha = obj.opacity ?? 1;
        if (hasCustomObjectTone(obj)) {
          try {
            const cm = new ColorMatrixFilter();
            let multiply = false;
            if (obj.hueDeg) {
              cm.hue(obj.hueDeg, multiply);
              multiply = true;
            }
            if (obj.saturationPct) {
              cm.saturate(obj.saturationPct / 100, multiply);
              multiply = true;
            }
            if (obj.brightnessPct) {
              cm.brightness(Math.max(0.2, 1 + obj.brightnessPct / 100), multiply);
            }
            spr.filters = [cm];
          } catch {
            // Fallback seguro si el renderer no soporta filtros
          }
        }
        holder.addChild(spr);

        if (obj.layer === 'exterior') {
          extLayer.addChild(holder);
        } else {
          intLayer.addChild(holder);
        }
      });

      redrawOverlay();
    };

    const objects = [...(mapDoc.objects || [])].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));
    const syncTextures = objects.map((obj) =>
      hasExpectedTextureAsset(obj.assetRef)
        ? localEditorTextureLoader.getCachedTextureSync(obj.assetRef, 'sprite')
        : null
    );
    const allCached = objects.every(
      (obj, idx) => !hasExpectedTextureAsset(obj.assetRef) || syncTextures[idx] !== null
    );

    if (allCached) {
      renderWithTextures(objects, syncTextures);
      return () => {
        cancelled = true;
      };
    }

    const rebuildObjects = async () => {
      const loadedTextures = await Promise.all(
        objects.map((obj, idx) =>
          syncTextures[idx]
            ? Promise.resolve(syncTextures[idx])
            : hasExpectedTextureAsset(obj.assetRef)
            ? localEditorTextureLoader.loadPortalTexture(obj.assetRef, folderHandlesRef.current)
            : Promise.resolve(null)
        )
      );
      renderWithTextures(objects, loadedTextures);
    };

    rebuildObjects();
    return () => {
      cancelled = true;
    };
  }, [pixiReady, mapDoc.objects, folderHandles, textureReloadVersion, redrawOverlay, reportTextureFailure]);

  // Precargar la textura de camino activa para que el trazo en vivo muestre siempre la textura real al instante
  useEffect(() => {
    if (!pixiReady || !hasExpectedTextureAsset(pathSettings.assetRef)) return;
    localEditorTextureLoader
      .loadPathTexture(pathSettings.assetRef, folderHandlesRef.current)
      .then(() => {
        redrawLivePathPreview();
        redrawOverlay();
      })
      .catch(() => {});
  }, [pixiReady, pathSettings.assetRef, folderHandles, textureReloadVersion, redrawLivePathPreview, redrawOverlay]);

  // Sincronizar visibilidad de capas (Panel de Capas con ojos: terreno, suelos, objetos, paredes, tejados, luces)
  useEffect(() => {
    if (!pixiReady) return;
    const isVoid = Boolean(mapDoc.voidBackground);
    if (baseImageLayerRef.current) {
      baseImageLayerRef.current.visible = layerVisibility.image !== false;
    }
    if (terrainLayerRef.current) terrainLayerRef.current.visible = !isVoid && layerVisibility.terrain;
    if (liquidLayerRef.current) liquidLayerRef.current.visible = layerVisibility.terrain;
    if (liquidAboveFloorLayerRef.current) liquidAboveFloorLayerRef.current.visible = layerVisibility.terrain;
    if (floorBrushLayerRef.current) floorBrushLayerRef.current.visible = layerVisibility.floors;
    if (floorTilesLayerRef.current) floorTilesLayerRef.current.visible = layerVisibility.floors;
    if (patternsLayerRef.current) patternsLayerRef.current.visible = layerVisibility.floors;
    if (exteriorObjectsLayerRef.current) exteriorObjectsLayerRef.current.visible = layerVisibility.objects;
    if (interiorObjectsLayerRef.current) interiorObjectsLayerRef.current.visible = layerVisibility.objects;
    if (caveLayerRef.current) caveLayerRef.current.visible = layerVisibility.walls;
    if (wallsLayerRef.current) wallsLayerRef.current.visible = layerVisibility.walls;
    if (portalsLayerRef.current) portalsLayerRef.current.visible = layerVisibility.walls;
    if (roofsLayerRef.current) roofsLayerRef.current.visible = layerVisibility.roofs;
    if (lightingLayerRef.current) lightingLayerRef.current.visible = layerVisibility.lights;
    redrawOverlay();
  }, [pixiReady, layerVisibility, mapDoc.voidBackground, redrawOverlay]);

  // Sincronizar capa Tejados (objetos o zonas con textura + contorno cerrado ocultable)
  useEffect(() => {
    if (!pixiReady || !roofsLayerRef.current) return;
    let cancelled = false;

    const rebuildRoofs = async () => {
      const roofs = [...(mapDoc.roofs || [])].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));
      const loadedTextures = await Promise.all(
        roofs.map((roof) => {
          if (!hasExpectedTextureAsset(roof.assetRef)) return Promise.resolve(null);
          return roof.kind === 'object'
            ? localEditorTextureLoader.loadPortalTexture(roof.assetRef, folderHandlesRef.current)
            : localEditorTextureLoader.loadSeamlessTexture(roof.assetRef, folderHandlesRef.current);
        })
      );
      if (cancelled || !roofsLayerRef.current) return;

      const layer = roofsLayerRef.current;
      layer.removeChildren().forEach((c) => c.destroy({ children: true }));

      roofs.forEach((roof, idx) => {
        const tex = loadedTextures[idx];
        if (!tex && hasExpectedTextureAsset(roof.assetRef)) {
          reportTextureFailure(roof.assetRef);
          return;
        }

        if (roof.kind === 'object' && roof.x !== undefined && roof.y !== undefined) {
          if (!tex) return;
          const nativeW = tex.source?.pixelWidth || tex.width;
          const nativeH = tex.source?.pixelHeight || tex.height;
          const resolvedRoofDims = resolveNativeObjectDisplaySize(
            {
              baseWidthPx: roof.baseWidthPx || 0,
              baseHeightPx: roof.baseHeightPx || 0,
              scale: roof.scale
            },
            { width: nativeW, height: nativeH }
          );
          const displayW = Math.max(16, resolvedRoofDims.displayWidthPx);
          const displayH = Math.max(16, resolvedRoofDims.displayHeightPx);
          const holder = new Container();
          holder.position.set(roof.x, roof.y);

          if (roof.castShadow) {
            const shadowSpr = new Sprite(tex);
            shadowSpr.anchor.set(0.5);
            shadowSpr.position.set(18, 22);
            shadowSpr.rotation = roof.rotationRad || 0;
            shadowSpr.width = displayW;
            shadowSpr.height = displayH;
            if (roof.flipX) shadowSpr.scale.x = -Math.abs(shadowSpr.scale.x);
            shadowSpr.tint = 0x020617;
            shadowSpr.alpha = 0.36 * roof.opacity;
            holder.addChild(shadowSpr);
          }

          const spr = new Sprite(tex);
          spr.anchor.set(0.5);
          spr.rotation = roof.rotationRad || 0;
          spr.width = displayW;
          spr.height = displayH;
          if (roof.flipX) spr.scale.x = -Math.abs(spr.scale.x);
          spr.alpha = roof.opacity;
          holder.addChild(spr);
          layer.addChild(holder);
        } else if (roof.contour && roof.contour.length >= 3) {
          const bounds = getPolygonBounds(roof.contour);
          if (bounds.width < 4 || bounds.height < 4) return;
          const holder = new Container();

          if (roof.castShadow) {
            const shadowGfx = new Graphics();
            shadowGfx.moveTo(roof.contour[0].x + 18, roof.contour[0].y + 22);
            for (let i = 1; i < roof.contour.length; i++) {
              shadowGfx.lineTo(roof.contour[i].x + 18, roof.contour[i].y + 22);
            }
            shadowGfx.closePath();
            shadowGfx.fill({ color: 0x020617, alpha: 0.36 * roof.opacity });
            holder.addChild(shadowGfx);
          }

          const packTexSource =
            tex && (roof.roofMaterial === 'texture' || (!roof.roofMaterial && !roof.fillColor))
              ? ((tex.source?.resource as CanvasImageSource | undefined) ?? null)
              : null;

          const maxDim = Math.max(bounds.width, bounds.height);
          const renderScale = Math.min(1, 1024 / Math.max(1, maxDim));
          const generated = renderGeneratedRoofToCanvas(
            {
              ...roof,
              roofMaterial: roof.roofMaterial ?? (packTexSource ? 'texture' : 'tiles'),
              roofStyle: roof.roofStyle ?? (roof.roofMaterial ? 'gable' : 'flat')
            },
            {
              pixelsPerGrid: mapDoc.pixelsPerGrid,
              scale: renderScale,
              packTexture: packTexSource
            }
          );

          if (generated) {
            const genTex = Texture.from(generated.canvas);
            const spr = new Sprite(genTex);
            spr.position.set(generated.minX, generated.minY);
            spr.width = generated.widthWorld;
            spr.height = generated.heightWorld;
            holder.addChild(spr);
          } else if (tex && !roof.fillColor) {
            const tiling = new TilingSprite({
              texture: tex,
              width: bounds.width,
              height: bounds.height
            });
            tiling.position.set(bounds.minX, bounds.minY);
            tiling.tileScale.set(roof.scale || 1);
            tiling.tileRotation = ((roof.rotationDeg || 0) * Math.PI) / 180;
            tiling.tilePosition.set(-bounds.minX, -bounds.minY);
            tiling.alpha = roof.opacity;

            const maskGfx = new Graphics();
            maskGfx.moveTo(roof.contour[0].x, roof.contour[0].y);
            for (let i = 1; i < roof.contour.length; i++) {
              maskGfx.lineTo(roof.contour[i].x, roof.contour[i].y);
            }
            maskGfx.closePath();
            maskGfx.fill({ color: 0xffffff });
            holder.addChild(tiling);
            holder.addChild(maskGfx);
            tiling.mask = maskGfx;
          } else {
            const parsedFill = roof.fillColor
              ? Number.parseInt(roof.fillColor.replace('#', ''), 16)
              : NaN;
            const flatColor = Number.isFinite(parsedFill) ? parsedFill : 0x6b3e2e;
            const fillGfx = new Graphics();
            fillGfx.moveTo(roof.contour[0].x, roof.contour[0].y);
            for (let i = 1; i < roof.contour.length; i++) {
              fillGfx.lineTo(roof.contour[i].x, roof.contour[i].y);
            }
            fillGfx.closePath();
            fillGfx.fill({ color: flatColor, alpha: roof.opacity });
            fillGfx.stroke({ color: 0x1e293b, width: 3, alpha: 0.75 });
            holder.addChild(fillGfx);
          }

          layer.addChild(holder);
        }
      });

      redrawOverlay();
    };

    rebuildRoofs();
    return () => {
      cancelled = true;
    };
  }, [pixiReady, mapDoc.roofs, folderHandles, textureReloadVersion, redrawOverlay, reportTextureFailure]);

  // Sincronizar oscuridad + luces bloqueadas por paredes (con parpadeo de antorcha si hay luces con flicker)
  useEffect(() => {
    if (!pixiReady) return;
    redrawLightingPreview(0);

    const hasFlicker =
      previewDarkness && (mapDoc.lights || []).some((l) => Boolean(l.flicker));
    if (!hasFlicker) return;

    const startMs = Date.now();
    const intervalId = window.setInterval(() => {
      redrawLightingPreview((Date.now() - startMs) / 1000);
    }, 95);
    return () => window.clearInterval(intervalId);
  }, [
    pixiReady,
    previewDarkness,
    mapDoc.id,
    mapDoc.cols,
    mapDoc.rows,
    mapDoc.pixelsPerGrid,
    mapDoc.lights,
    mapDoc.walls,
    mapDoc.caves,
    mapDoc.portals,
    redrawLightingPreview
  ]);

  useEffect(() => {
    redrawLineOfSightOverlay();
  }, [pixiReady, mapDoc.showLineOfSight, mapDoc.walls, mapDoc.caves, mapDoc.portals, redrawLineOfSightOverlay]);

  useEffect(() => {
    if (activeTool !== 'portal_place' || portalSettings.freestanding) {
      setNoWallHint(null);
    }
    if (activeTool !== 'portal_place') {
      portalHoverPreviewRef.current = null;
    }
    redrawOverlay();
  }, [
    selectedPatternId,
    selectedPathId,
    selectedWallId,
    selectedWallVertexIndex,
    selectedPortalId,
    selectedObjectIds,
    selectedLightId,
    activeTool,
    activeLevel,
    brushSettings,
    objectBrushSettings,
    caveSettings,
    portalSettings,
    lightSettings,
    previewDarkness,
    mapDoc.lights,
    mapDoc.snapToGrid,
    redrawOverlay
  ]);

  // Teclado: Espacio (pan), Shift (0/45/90°), G (cuadrícula), S (imán), V (líneas de visión), Enter, Escape, Supr
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }

      if (e.key === 'Shift') {
        shiftRef.current = true;
        return;
      }

      if (e.key === 'Alt') {
        if (!altRef.current) {
          altRef.current = true;
          redrawOverlay();
        }
        return;
      }

      // Teclas [ y ] para cambiar el tamaño del pincel de terreno o del pincel libre de suelos
      if (!e.ctrlKey && !e.metaKey && (e.key === '[' || e.key === ']')) {
        if (activeToolRef.current.startsWith('terrain_')) {
          const nextSize = stepTerrainBrushSize(brushRef.current.sizeCells, e.key);
          if (nextSize !== null) {
            e.preventDefault();
            brushRef.current = { ...brushRef.current, sizeCells: nextSize };
            onChangeBrushSize?.(nextSize);
            redrawOverlay();
            return;
          }
        } else if (activeToolRef.current === 'floor_brush') {
          const nextSize = stepTerrainBrushSize(floorBrushRef.current.sizeCells, e.key);
          if (nextSize !== null) {
            e.preventDefault();
            floorBrushRef.current = { ...floorBrushRef.current, sizeCells: nextSize };
            onChangeFloorBrushSize?.(nextSize);
            redrawOverlay();
            return;
          }
        } else if (activeToolRef.current === 'liquid_brush') {
          const nextSize = stepTerrainBrushSize(liquidBrushRef.current.sizeCells, e.key);
          if (nextSize !== null) {
            e.preventDefault();
            liquidBrushRef.current = { ...liquidBrushRef.current, sizeCells: nextSize };
            onChangeLiquidBrushSize?.(nextSize);
            redrawOverlay();
            return;
          }
        } else if (activeToolRef.current === 'object_brush') {
          const nextRadius = stepObjectBrushRadiusCells(
            objectBrushSettingsRef.current.brushRadiusCells,
            e.key
          );
          if (nextRadius !== null) {
            e.preventDefault();
            objectBrushSettingsRef.current = {
              ...objectBrushSettingsRef.current,
              brushRadiusCells: nextRadius
            };
            onChangeObjectBrushRadius?.(nextRadius);
            redrawOverlay();
            return;
          }
        }
      }

      // Tecla E: alternar Pincel / Goma en todos los pinceles (terreno, suelos, líquidos, objetos Sembrar, cuevas)
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'e') {
        const toggle = resolveBrushEraserToggle(activeToolRef.current, {
          floorMode: floorBrushRef.current.mode,
          liquidMode: liquidBrushRef.current.mode,
          objectMode: objectBrushSettingsRef.current.mode
        });
        if (toggle) {
          e.preventDefault();
          if (toggle.kind === 'switch_tool') {
            onSelectTool?.(toggle.nextTool);
          } else if (toggle.kind === 'set_floor_mode') {
            floorBrushRef.current = { ...floorBrushRef.current, mode: toggle.nextMode };
            onChangeFloorBrushMode?.(toggle.nextMode);
          } else if (toggle.kind === 'set_liquid_mode') {
            liquidBrushRef.current = { ...liquidBrushRef.current, mode: toggle.nextMode };
            onChangeLiquidBrushMode?.(toggle.nextMode);
          } else if (toggle.kind === 'set_object_mode') {
            objectBrushSettingsRef.current = {
              ...objectBrushSettingsRef.current,
              mode: toggle.nextMode
            };
            onChangeObjectBrushMode?.(toggle.nextMode);
          }
          redrawOverlay();
          return;
        }
      }

      if (e.code === 'Space') {
        if (!spaceRef.current) {
          spaceRef.current = true;
          setSpacePressed(true);
          redrawOverlay();
        }
        e.preventDefault();
        return;
      }

      // Atajos de objetos seleccionados: Q/E (girar -15°/+15° en grupo o individual), Ctrl+D (duplicar)
      if (
        (activeToolRef.current === 'object_select' || activeToolRef.current === 'universal_select') &&
        selectedObjectIdsRef.current.length > 0
      ) {
        const lower = e.key.toLowerCase();
        if ((e.ctrlKey || e.metaKey) && lower === 'd') {
          e.preventDefault();
          const res = duplicateObjects(mapDocRef.current.objects || [], selectedObjectIdsRef.current);
          if (res.duplicatedIds.length > 0) {
            onObjectsChange(res.objects, true);
            onSelectObjects(res.duplicatedIds);
          }
          return;
        }
        if (!e.ctrlKey && !e.metaKey && (lower === 'q' || lower === 'e')) {
          e.preventDefault();
          const deltaRad = ((lower === 'q' ? -15 : 15) * Math.PI) / 180;
          const next = rotateObjectsAroundCenter(
            mapDocRef.current.objects || [],
            selectedObjectIdsRef.current,
            deltaRad
          );
          onObjectsChange(next, true);
          return;
        }
      }

      // Teclas Q / E (-15° / +15°) y R (+90°) para girar una puerta suelta antes de colocarla
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        activeToolRef.current === 'portal_place' &&
        portalSettingsRef.current.freestanding
      ) {
        const lower = e.key.toLowerCase();
        const deltaDeg = lower === 'q' ? -15 : lower === 'e' ? 15 : lower === 'r' ? 90 : 0;
        if (deltaDeg !== 0) {
          e.preventDefault();
          const nextDeg = (((portalSettingsRef.current.angleDeg || 0) + deltaDeg) % 360 + 360) % 360;
          portalSettingsRef.current = { ...portalSettingsRef.current, angleDeg: nextDeg };
          onChangePortalSettings?.({ angleDeg: nextDeg });
          if (portalHoverPreviewRef.current?.mode === 'freestanding') {
            const rad = (nextDeg * Math.PI) / 180;
            portalHoverPreviewRef.current = resolvePortalPlacementPreview({
              walls: mapDocRef.current.walls || [],
              rawWorld: { x: portalHoverPreviewRef.current.x, y: portalHoverPreviewRef.current.y },
              snappedWorld: { x: portalHoverPreviewRef.current.x, y: portalHoverPreviewRef.current.y },
              widthPx: resolvePortalWidthPxFromCells(
                mapDocRef.current.pixelsPerGrid,
                portalSettingsRef.current.widthCells
              ),
              freestanding: true,
              freestandingAngleRad: rad
            });
          }
          redrawOverlay();
          return;
        }
      }

      if ((e.key === 'g' || e.key === 'G') && !e.ctrlKey && !e.metaKey) {
        onToggleGrid();
        return;
      }

      if ((e.key === 's' || e.key === 'S') && !e.ctrlKey && !e.metaKey) {
        onToggleSnap();
        return;
      }

      if ((e.key === 'v' || e.key === 'V') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        onSelectTool?.('universal_select');
        return;
      }

      if ((e.key === 'l' || e.key === 'L') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        onToggleLineOfSight();
        return;
      }

      if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        triggerFitMapToView();
        return;
      }

      // Flechas del teclado para ajuste fino de la cuadrícula sobre la imagen base (±1 px, Shift = ±5 px)
      if (
        activeToolRef.current === 'image_calibrate' &&
        mapDocRef.current.baseImage &&
        (e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown')
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 5 : e.altKey ? 0.5 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        onNudgeImageGridOffset?.(dx, dy);
        return;
      }

      if (e.key === 'Escape') {
        let cancelledSomething = false;
        if (wandSeedsRef.current.length > 0) {
          clearWandSelection();
          cancelledSomething = true;
        }
        if (calibRectRef.current) {
          setCalibRect(null);
          cancelledSomething = true;
        }
        if (polyDraftRef.current.length > 0) {
          polyDraftRef.current = [];
          cancelledSomething = true;
        }
        if (wallDraftRef.current.length > 0) {
          wallDraftRef.current = [];
          cancelledSomething = true;
        }
        if (roomPolyDraftRef.current.length > 0) {
          roomPolyDraftRef.current = [];
          cancelledSomething = true;
        }
        if (roofPolyDraftRef.current.length > 0) {
          roofPolyDraftRef.current = [];
          cancelledSomething = true;
        }
        if (pathPointsDraftRef.current.length > 0 || pathFreehandRef.current) {
          pathPointsDraftRef.current = [];
          pathFreehandRef.current = null;
          redrawLivePathPreview();
          cancelledSomething = true;
        }
        if (rectDraftRef.current) {
          rectDraftRef.current = null;
          cancelledSomething = true;
        }
        if (objectBoxSelectRef.current) {
          objectBoxSelectRef.current = null;
          cancelledSomething = true;
        }
        if (
          panDragRef.current ||
          paintingRef.current ||
          floorBrushPaintingRef.current ||
          liquidPaintingRef.current ||
          cavePaintingRef.current ||
          floorTilePaintingRef.current ||
          objectStrokeRef.current ||
          objectPlaceDragRef.current ||
          objectDragRef.current ||
          shapeDragRef.current ||
          portalDragRef.current ||
          lightDragRef.current ||
          roofDragRef.current ||
          universalDragRef.current
        ) {
          panDragRef.current = null;
          setIsPanning(false);
          paintingRef.current = null;
          floorBrushPaintingRef.current = null;
          liquidPaintingRef.current = null;
          cavePaintingRef.current = null;
          floorTilePaintingRef.current = null;
          objectStrokeRef.current = null;
          objectPlaceDragRef.current = null;
          objectDragRef.current = null;
          shapeDragRef.current = null;
          portalDragRef.current = null;
          lightDragRef.current = null;
          roofDragRef.current = null;
          universalDragRef.current = null;
          cancelledSomething = true;
        }
        if (cancelledSomething) {
          e.preventDefault();
          redrawOverlay();
          return;
        }
        // Si no había acción en curso, limpiar cualquier selección activa
        if (
          selectedObjectIdsRef.current.length > 0 ||
          selectedWallIdRef.current ||
          selectedPathIdRef.current ||
          selectedPatternIdRef.current ||
          selectedPortalIdRef.current ||
          selectedLightIdRef.current ||
          selectedRoofIdRef.current ||
          selectedLiquidBlobIdRef.current
        ) {
          e.preventDefault();
          onSelectObjects([]);
          onSelectWall(null, null);
          onSelectPath(null);
          onSelectPattern(null);
          onSelectPortal(null);
          onSelectLight(null);
          onSelectRoof?.(null);
          onSelectLiquidBlob?.(null);
          redrawOverlay();
          return;
        }
      }

      if (e.key === 'Enter') {
        if (polyDraftRef.current.length >= 3 && patternSettingsRef.current.assetRef) {
          const newPat = createFloorPatternShape({
            kind: 'polygon',
            points: polyDraftRef.current,
            assetRef: patternSettingsRef.current.assetRef,
            rotationDeg: patternSettingsRef.current.rotationDeg,
            scale: patternSettingsRef.current.scale,
            softEdge: patternSettingsRef.current.softEdge,
            softEdgePx: patternSettingsRef.current.softEdgePx,
            opacity: patternSettingsRef.current.opacity,
            zIndex: mapDocRef.current.floorPatterns.length
          });
          polyDraftRef.current = [];
          onFloorPatternsChange([...mapDocRef.current.floorPatterns, newPat], true);
          onSelectPattern(newPat.id);
          redrawOverlay();
          return;
        }
        if (roofPolyDraftRef.current.length >= 3) {
          const rs = roofSettingsRef.current;
          const useTex = rs.roofMaterial === 'texture' && hasExpectedTextureAsset(rs.assetRef);
          const created = createPolygonRoofZone({
            points: roofPolyDraftRef.current,
            assetRef: useTex && rs.assetRef ? rs.assetRef : { folderId: '', relativePath: '' },
            fillColor: useTex ? undefined : rs.roofColor || rs.fillColor || '#8a4b36',
            roofStyle: rs.roofStyle ?? 'gable',
            roofMaterial: rs.roofMaterial ?? 'tiles',
            roofColor: rs.roofColor || rs.fillColor || '#8a4b36',
            rotationDeg: rs.rotationDeg,
            scale: rs.scale,
            opacity: rs.opacity,
            castShadow: rs.castShadow,
            zIndex: (mapDocRef.current.roofs || []).length
          });
          roofPolyDraftRef.current = [];
          if (created) {
            onRoofsChange?.([...(mapDocRef.current.roofs || []), created], true);
            onSelectRoof?.(created.id);
          }
          redrawOverlay();
          return;
        }
        if (roomPolyDraftRef.current.length >= 3) {
          const ps = patternSettingsRef.current;
          const ws = wallSettingsRef.current;
          const rs = roofSettingsRef.current;
          const built = createRoomFloorAndWalls({
            kind: 'polygon',
            points: roomPolyDraftRef.current,
            floorAssetRef: ps.assetRef,
            wallAssetRef: ws.assetRef,
            wallKind: ws.kind ?? 'wall',
            isBaseImageMap: Boolean(mapDocRef.current.baseImage),
            createRoof: roomCreateRoofRef.current,
            roofAssetRef: rs.roofMaterial === 'texture' ? rs.assetRef : null,
            roofFillColor: rs.roofColor || rs.fillColor || '#8a4b36',
            roofStyle: rs.roofStyle ?? 'gable',
            roofMaterial: rs.roofMaterial ?? 'tiles',
            roofColor: rs.roofColor || rs.fillColor || '#8a4b36',
            roofRotationDeg: rs.rotationDeg,
            roofScale: rs.scale,
            roofOpacity: rs.opacity,
            roofCastShadow: rs.castShadow,
            existingRoofsCount: (mapDocRef.current.roofs || []).length,
            floorRotationDeg: ps.rotationDeg,
            floorScale: ps.scale,
            floorSoftEdge: ps.softEdge,
            floorSoftEdgePx: ps.softEdgePx,
            floorOpacity: ps.opacity,
            wallThicknessPx: ws.thicknessPx,
            wallCastShadow: ws.castShadow,
            wallOpacity: ws.opacity,
            existingPatternsCount: mapDocRef.current.floorPatterns.length,
            existingWallsCount: (mapDocRef.current.walls || []).length
          });
          roomPolyDraftRef.current = [];
          if (built) {
            onCreateRoom?.(built.floorPattern, built.wall, built.roof);
            onSelectWall(built.wall.id, null);
          }
          redrawOverlay();
          return;
        }
        if (wallDraftRef.current.length >= 2) {
          const existing = mapDocRef.current.walls || [];
          const wallAssetRef = wallSettingsRef.current.assetRef ?? { folderId: '', relativePath: '' };
          const newWall = createEditorWallShape({
            points: wallDraftRef.current,
            closed: false,
            assetRef: wallAssetRef,
            kind: wallSettingsRef.current.kind ?? 'wall',
            thicknessPx: wallSettingsRef.current.thicknessPx,
            castShadow: hasExpectedTextureAsset(wallAssetRef) ? wallSettingsRef.current.castShadow : false,
            opacity: wallSettingsRef.current.opacity,
            zIndex: existing.length
          });
          wallDraftRef.current = [];
          onWallsChange([...existing, newWall], true);
          onSelectWall(newWall.id, null);
          redrawOverlay();
          return;
        }
        if (pathPointsDraftRef.current.length >= 2 && pathSettingsRef.current.assetRef) {
          const ps = pathSettingsRef.current;
          const pathAssetRef = ps.assetRef;
          if (!pathAssetRef) return;
          const cachedTex = localEditorTextureLoader.getCachedTextureSync(pathAssetRef, 'path');
          const existing = mapDocRef.current.paths || [];
          const newPath = createEditorPathShape({
            points: pathPointsDraftRef.current,
            assetRef: pathAssetRef,
            widthPx: ps.widthPx || cachedTex?.height || DEFAULT_PATH_WIDTH_PX,
            scale: ps.scale,
            flipSide: ps.flipSide,
            closed: ps.closed,
            opacity: ps.opacity,
            zIndex: existing.length
          });
          pathPointsDraftRef.current = [];
          redrawLivePathPreview();
          onPathsChange([...existing, newPath], true);
          onSelectPath(newPath.id);
          redrawOverlay();
          return;
        }
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        const doc = mapDocRef.current;
        if (
          (activeToolRef.current === 'universal_select' && currentUniversalSelectionRef.current) ||
          selectedLiquidBlobIdRef.current
        ) {
          const targetRef =
            currentUniversalSelectionRef.current ??
            (selectedLiquidBlobIdRef.current
              ? { kind: 'liquid' as const, id: selectedLiquidBlobIdRef.current }
              : null);
          if (targetRef && onDeleteUniversalElement) {
            e.preventDefault();
            onDeleteUniversalElement(targetRef);
            return;
          }
        }
        if (selectedRoofIdRef.current && activeToolRef.current === 'roof_select') {
          e.preventDefault();
          const next = deleteRoofZoneById(doc.roofs || [], selectedRoofIdRef.current);
          onSelectRoof?.(null);
          onRoofsChange?.(next, true);
          return;
        }
        if (
          selectedLightIdRef.current &&
          (activeToolRef.current === 'light_select' || activeToolRef.current === 'light_place')
        ) {
          e.preventDefault();
          const next = deleteLightById(doc.lights || [], selectedLightIdRef.current);
          onSelectLight(null);
          onLightsChange(next, true);
          return;
        }
        if (selectedObjectIdsRef.current.length > 0 && activeToolRef.current === 'object_select') {
          e.preventDefault();
          const next = deleteObjectsByIds(doc.objects || [], selectedObjectIdsRef.current);
          onSelectObjects([]);
          onObjectsChange(next, true);
          return;
        }
        if (selectedPortalIdRef.current && activeToolRef.current === 'portal_select') {
          e.preventDefault();
          const next = (doc.portals || []).filter((p) => p.id !== selectedPortalIdRef.current);
          onSelectPortal(null);
          onPortalsChange(next, true);
          return;
        }
        if (selectedWallIdRef.current && activeToolRef.current === 'wall_select') {
          e.preventDefault();
          const selWall = (doc.walls || []).find((w) => w.id === selectedWallIdRef.current);
          if (selWall && selectedWallVertexRef.current !== null && selWall.points.length > (selWall.closed ? 3 : 2)) {
            const updatedWall = removePointFromShape(selWall, selectedWallVertexRef.current);
            onWallsChange(
              (doc.walls || []).map((w) => (w.id === selWall.id ? updatedWall : w)),
              true
            );
            onSelectWall(selWall.id, null);
            return;
          }
          const next = (doc.walls || []).filter((w) => w.id !== selectedWallIdRef.current);
          onSelectWall(null, null);
          onWallsChange(next, true);
          return;
        }
        if (selectedPatternIdRef.current && activeToolRef.current === 'pattern_select') {
          e.preventDefault();
          const next = doc.floorPatterns.filter((p) => p.id !== selectedPatternIdRef.current);
          onSelectPattern(null);
          onFloorPatternsChange(next, true);
          return;
        }
        if (
          selectedPathIdRef.current &&
          (activeToolRef.current === 'path_select' || activeToolRef.current === 'universal_select')
        ) {
          e.preventDefault();
          const selPath = (doc.paths || []).find((p) => p.id === selectedPathIdRef.current);
          if (
            selPath &&
            selectedPathVertexRef.current !== null &&
            selectedPathVertexRef.current >= 0 &&
            selectedPathVertexRef.current < selPath.points.length &&
            selPath.points.length > 2
          ) {
            const updated = removePointFromShape(selPath, selectedPathVertexRef.current, 2);
            selectedPathVertexRef.current = null;
            if (updated) {
              onPathsChange((doc.paths || []).map((p) => (p.id === selPath.id ? updated : p)), true);
              redrawOverlay();
              return;
            }
          }
          selectedPathVertexRef.current = null;
          const next = (doc.paths || []).filter((p) => p.id !== selectedPathIdRef.current);
          onSelectPath(null);
          onPathsChange(next, true);
          return;
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') shiftRef.current = false;
      if (e.key === 'Alt') {
        altRef.current = false;
        redrawOverlay();
      }
      if (e.code === 'Space') {
        spaceRef.current = false;
        setSpacePressed(false);
        redrawOverlay();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    onFloorPatternsChange,
    onPathsChange,
    onWallsChange,
    onCreateRoom,
  roomCreateRoof = false,
    onPortalsChange,
    onObjectsChange,
    onRoofsChange,
    onLightsChange,
    onSelectPattern,
    onSelectPath,
    onSelectWall,
    onSelectPortal,
    onSelectObjects,
    onSelectLight,
    onSelectRoof,
    onSelectLiquidBlob,
    onDeleteUniversalElement,
    onSelectTool,
    onToggleGrid,
    onToggleSnap,
    onToggleLineOfSight,
    onChangeBrushSize,
    onChangeFloorBrushSize,
    onChangeLiquidBrushSize,
    onChangeObjectBrushRadius,
    onChangePortalSettings,
    onNudgeImageGridOffset,
    clearWandSelection,
    triggerFitMapToView,
    redrawLivePathPreview,
    redrawOverlay
  ]);

  const applyLiveBrushAt = useCallback(
    async (
      wx: number,
      wy: number,
      prevMask: { mx: number; my: number } | null,
      modeOverride?: 'paint' | 'erase'
    ) => {
      const doc = mapDocRef.current;
      const tool = activeToolRef.current;
      const mode: 'paint' | 'erase' = modeOverride ?? (tool === 'terrain_erase' ? 'erase' : 'paint');
      const slotIndex = mode === 'erase' ? 0 : brushRef.current.activeSlotIndex;

      if (mode === 'paint' && slotIndex >= 1) {
        const slot = doc.terrain.slots[slotIndex];
        if (!slot?.assetRef) {
          onNotice?.(`Asigna primero una textura de Terreno a la Ranura ${slotIndex + 1}.`);
          return null;
        }
        const tex = await localEditorTextureLoader.loadSeamlessTexture(
          slot.assetRef,
          folderHandlesRef.current
        );
        if (tex) {
          const g = ensureSlotChunkGrid(slotIndex, tex, slot.scale || 1);
          if (g) g.container.visible = true;
        }
      }

      const { mx, my } = worldToMaskCoords(
        wx,
        wy,
        doc.cols,
        doc.rows,
        doc.pixelsPerGrid,
        doc.terrain.maskWidth,
        doc.terrain.maskHeight
      );
      const maskPerCell = doc.terrain.maskWidth / Math.max(1, doc.cols);
      const radiusMaskPx = Math.max(1, (brushRef.current.sizeCells * maskPerCell) / 2);

      const dirty = prevMask
        ? applyTerrainBrushStroke(doc.terrain, {
            x0: prevMask.mx,
            y0: prevMask.my,
            x1: mx,
            y1: my,
            radiusMaskPx,
            slotIndex,
            hardness: brushRef.current.hardness,
            opacity: brushRef.current.opacity,
            mode
          })
        : applyTerrainBrushStamp(doc.terrain, {
            cx: mx,
            cy: my,
            radiusMaskPx,
            slotIndex,
            hardness: brushRef.current.hardness,
            opacity: brushRef.current.opacity,
            mode
          });

      if (dirty) {
        const startSlot = mode === 'erase' || slotIndex === 0 ? 1 : slotIndex;
        for (let s = startSlot; s < MAX_TERRAIN_SLOTS; s++) {
          if (slotGridsRef.current.has(s)) uploadMaskDirtyRectForSlot(s, dirty);
        }
      }

      return { mx, my, dirty: Boolean(dirty) };
    },
    [ensureSlotChunkGrid, onNotice, uploadMaskDirtyRectForSlot]
  );

  const applyLiveFloorBrushAt = useCallback(
    async (
      wx: number,
      wy: number,
      prevMask: { mx: number; my: number } | null,
      mode: 'paint' | 'erase',
      layerIndexOverride?: number
    ) => {
      const doc = mapDocRef.current;
      if (!doc.floorBrush) {
        doc.floorBrush = createEmptyFloorBrushData(doc.cols, doc.rows);
      }
      const fb = doc.floorBrush;
      let layerIndex = layerIndexOverride ?? -1;

      if (mode === 'paint') {
        const ref = patternSettingsRef.current.assetRef;
        if (!hasExpectedTextureAsset(ref)) {
          onNotice?.('Elige primero una textura de Suelo en el panel derecho.');
          return null;
        }
        const scale = patternSettingsRef.current.scale || 1;
        layerIndex = ensureFloorBrushLayer(fb, ref!, scale);
        const tex = await localEditorTextureLoader.loadSeamlessTexture(ref, folderHandlesRef.current);
        if (tex) {
          const key = `${ref!.folderId}::${ref!.relativePath}`;
          const grid = ensureFloorBrushChunkGrid(key, layerIndex, tex, scale);
          if (grid) grid.container.visible = true;
        }
      }

      const { mx, my } = worldToFloorMaskCoords(
        wx,
        wy,
        doc.cols,
        doc.rows,
        doc.pixelsPerGrid,
        fb.maskWidth,
        fb.maskHeight
      );
      const maskPerCell = fb.maskWidth / Math.max(1, doc.cols);
      const radiusMaskPx = Math.max(1, (floorBrushRef.current.sizeCells * maskPerCell) / 2);

      const dirty = prevMask
        ? applyFloorBrushStroke(fb, {
            x0: prevMask.mx,
            y0: prevMask.my,
            x1: mx,
            y1: my,
            radiusMaskPx,
            layerIndex,
            hardness: floorBrushRef.current.hardness,
            opacity: floorBrushRef.current.opacity,
            mode
          })
        : applyFloorBrushStamp(fb, {
            cx: mx,
            cy: my,
            radiusMaskPx,
            layerIndex,
            hardness: floorBrushRef.current.hardness,
            opacity: floorBrushRef.current.opacity,
            mode
          });

      if (dirty) {
        for (const layerItem of fb.layers) {
          const key = `${layerItem.assetRef.folderId}::${layerItem.assetRef.relativePath}`;
          if (floorBrushGridsRef.current.has(key)) {
            uploadFloorBrushDirtyRect(key, layerItem.mask, fb.maskWidth, dirty);
          }
        }
        if (doc.voidBackground) {
          syncVoidGridMask();
        }
      }

      return { mx, my, dirty: Boolean(dirty), layerIndex };
    },
    [ensureFloorBrushChunkGrid, onNotice, uploadFloorBrushDirtyRect, syncVoidGridMask]
  );

  // Intenta iniciar arrastre sobre vértice, punto medio (curvar) o tirador Bézier de una forma seleccionada
  const tryStartShapeHandleDrag = (
    shapeType: 'pattern' | 'path' | 'wall',
    shape: { id: string; points: EditorPoint2D[]; closed?: boolean; segmentCurves?: Record<number, { cp: EditorPoint2D }> },
    world: EditorPoint2D,
    pointerId: number,
    el: HTMLElement
  ): boolean => {
    const zoom = Math.max(0.05, cameraRef.current.zoom);
    const hitR = Math.max(13, 13 / zoom);
    const closed = shapeType === 'pattern' ? true : Boolean(shape.closed);

    // 1. Vértice
    const vIdx = shape.points.findIndex((pt) => Math.hypot(pt.x - world.x, pt.y - world.y) <= hitR);
    if (vIdx >= 0) {
      el.setPointerCapture(pointerId);
      if (shapeType === 'wall') onSelectWall(shape.id, vIdx);
      if (shapeType === 'path') {
        selectedPathVertexRef.current = vIdx;
        redrawOverlay();
      }
      shapeDragRef.current = {
        shapeType,
        shapeId: shape.id,
        mode: 'vertex',
        index: vIdx,
        startWorldX: world.x,
        startWorldY: world.y,
        initialShape: shape,
        pushedUndo: false
      };
      return true;
    }

    // 2. Tirador Bézier de tramo ya curvo
    if (shape.segmentCurves) {
      for (const [kStr, ctrl] of Object.entries(shape.segmentCurves)) {
        const segIdx = Number(kStr);
        if (ctrl?.cp && Math.hypot(ctrl.cp.x - world.x, ctrl.cp.y - world.y) <= hitR) {
          el.setPointerCapture(pointerId);
          shapeDragRef.current = {
            shapeType,
            shapeId: shape.id,
            mode: 'curve_handle',
            index: segIdx,
            startWorldX: world.x,
            startWorldY: world.y,
            initialShape: shape,
            pushedUndo: false
          };
          return true;
        }
      }
    }

    // 3. Punto medio de tramo -> arrastrar para curvar en Bézier
    const segCount = getSegmentCount(shape.points.length, closed);
    for (let i = 0; i < segCount; i++) {
      const mid = getSegmentVisualMidpoint(shape.points, i, closed, shape.segmentCurves);
      if (mid && Math.hypot(mid.x - world.x, mid.y - world.y) <= hitR) {
        el.setPointerCapture(pointerId);
        shapeDragRef.current = {
          shapeType,
          shapeId: shape.id,
          mode: 'midpoint',
          index: i,
          startWorldX: world.x,
          startWorldY: world.y,
          initialShape: shape,
          pushedUndo: false
        };
        return true;
      }
    }

    return false;
  };

  // Clic derecho sobre un vértice de la forma seleccionada -> quitar punto
  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const world = screenToWorld(e.clientX, e.clientY);
    const zoom = Math.max(0.05, cameraRef.current.zoom);
    const hitR = Math.max(14, 14 / zoom);
    const doc = mapDocRef.current;

    if (selectedWallIdRef.current && activeToolRef.current === 'wall_select') {
      const w = (doc.walls || []).find((x) => x.id === selectedWallIdRef.current);
      if (w) {
        const idx = w.points.findIndex((pt) => Math.hypot(pt.x - world.x, pt.y - world.y) <= hitR);
        if (idx >= 0) {
          const updated = removePointFromShape(w, idx);
          if (updated !== w) {
            onWallsChange((doc.walls || []).map((x) => (x.id === w.id ? updated : x)), true);
            onSelectWall(w.id, null);
          }
        }
      }
      return;
    }

    if (selectedPathIdRef.current && activeToolRef.current === 'path_select') {
      const p = (doc.paths || []).find((x) => x.id === selectedPathIdRef.current);
      if (p) {
        const idx = p.points.findIndex((pt) => Math.hypot(pt.x - world.x, pt.y - world.y) <= hitR);
        if (idx >= 0) {
          const updated = removePointFromShape(p, idx);
          if (updated !== p) {
            onPathsChange((doc.paths || []).map((x) => (x.id === p.id ? updated : x)), true);
          }
        }
      }
      return;
    }

    if (selectedPatternIdRef.current && activeToolRef.current === 'pattern_select') {
      const pat = doc.floorPatterns.find((x) => x.id === selectedPatternIdRef.current);
      if (pat) {
        const idx = pat.points.findIndex((pt) => Math.hypot(pt.x - world.x, pt.y - world.y) <= hitR);
        if (idx >= 0) {
          const updated = removePointFromShape({ ...pat, closed: true }, idx, 3);
          if (updated.points.length !== pat.points.length) {
            const cleanPat: FloorPatternShape = {
              ...pat,
              kind: 'polygon',
              points: updated.points,
              segmentCurves: updated.segmentCurves
            };
            onFloorPatternsChange(
              doc.floorPatterns.map((x) => (x.id === pat.id ? cleanPat : x)),
              true
            );
          }
        }
      }
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 1 || (e.button === 0 && spaceRef.current)) {
      e.preventDefault();
      panDragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origX: cameraRef.current.x,
        origY: cameraRef.current.y
      };
      setIsPanning(true);
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    const rawWorld = screenToWorld(e.clientX, e.clientY);
    const doc = mapDocRef.current;
    const tool = activeToolRef.current;

    // ── TERRENO (clic izquierdo pinta; clic derecho o Alt+arrastrar borra volviendo al suelo base) ──
    if (tool === 'terrain_brush' || tool === 'terrain_erase') {
      const brushMode = resolveTerrainPointerBrushMode(
        tool,
        e.button,
        e.altKey,
        brushRef.current.activeSlotIndex
      );
      if (!brushMode) return;
      if (e.button === 2) {
        e.preventDefault();
      }
      if (
        brushMode === 'paint' &&
        !doc.terrain.slots[brushRef.current.activeSlotIndex]?.assetRef
      ) {
        onNotice?.(
          `Elige primero una textura para la Ranura ${brushRef.current.activeSlotIndex + 1} en el panel derecho.`
        );
        return;
      }
      onBeforeMutate();
      e.currentTarget.setPointerCapture(e.pointerId);
      const { mx, my } = worldToMaskCoords(
        rawWorld.x,
        rawWorld.y,
        doc.cols,
        doc.rows,
        doc.pixelsPerGrid,
        doc.terrain.maskWidth,
        doc.terrain.maskHeight
      );
      paintingRef.current = { lastMx: mx, lastMy: my, dirty: false, mode: brushMode };
      applyLiveBrushAt(rawWorld.x, rawWorld.y, null, brushMode).then((res) => {
        if (res && paintingRef.current) {
          paintingRef.current.lastMx = res.mx;
          paintingRef.current.lastMy = res.my;
          if (res.dirty) paintingRef.current.dirty = true;
        }
      });
      redrawOverlay();
      return;
    }

    // ── PINCEL DE LÍQUIDOS PROCEDURALES (Nivel 6: agua, lava, ácido, arenas movedizas) ──
    if (tool === 'liquid_brush') {
      const isErase =
        liquidBrushRef.current.mode === 'erase' || e.button === 2 || (e.button === 0 && e.altKey);
      if (e.button !== 0 && e.button !== 2) return;
      if (e.button === 2) e.preventDefault();
      if (!doc.liquid) {
        doc.liquid = createEmptyLiquidData(doc.cols, doc.rows);
      }
      onBeforeMutate();
      e.currentTarget.setPointerCapture(e.pointerId);
      const { mx, my } = worldToLiquidMaskCoords(
        rawWorld.x,
        rawWorld.y,
        doc.cols,
        doc.rows,
        doc.pixelsPerGrid,
        doc.liquid.maskWidth,
        doc.liquid.maskHeight
      );
      const maskPerCell = doc.liquid.maskWidth / Math.max(1, doc.cols);
      const radiusMaskPx = Math.max(1.2, (liquidBrushRef.current.sizeCells * maskPerCell) / 2);
      const mode: 'paint' | 'erase' = isErase ? 'erase' : 'paint';
      const placement: EditorLiquidPlacement = liquidBrushRef.current.placement ?? 'below_floor';
      const wallSegmentsInMaskCoords = liquidBrushRef.current.respectWalls
        ? convertSolidSegmentsToLiquidMaskCoords(
            computeMapLineOfSightOverlay(doc).solidSegments,
            doc.cols,
            doc.rows,
            doc.pixelsPerGrid,
            doc.liquid.maskWidth,
            doc.liquid.maskHeight
          )
        : undefined;
      const dirty = applyLiquidBrushStamp(doc.liquid, {
        cx: mx,
        cy: my,
        radiusMaskPx,
        liquidType: liquidBrushRef.current.liquidType,
        hardness: liquidBrushRef.current.hardness,
        opacity: liquidBrushRef.current.opacity,
        mode,
        placement,
        wallSegmentsInMaskCoords
      });
      liquidPaintingRef.current = {
        lastMx: mx,
        lastMy: my,
        dirty: Boolean(dirty),
        mode,
        placement,
        wallSegmentsInMaskCoords
      };
      if (dirty) {
        redrawLiquidSurface(doc.liquid.animateInEditor ? liquidPhaseRef.current : 0);
      }
      redrawOverlay();
      return;
    }

    // ── PINCEL LIBRE DE SUELOS (Nivel 3: clic izquierdo pinta con bordes suaves; clic derecho o Alt borra) ──
    if (tool === 'floor_brush') {
      const isErase =
        floorBrushRef.current.mode === 'erase' || e.button === 2 || (e.button === 0 && e.altKey);
      if (e.button !== 0 && e.button !== 2) return;
      if (e.button === 2) e.preventDefault();
      if (!isErase && !hasExpectedTextureAsset(patternSettingsRef.current.assetRef)) {
        onNotice?.('Elige primero una textura de Suelo en el panel derecho.');
        return;
      }
      if (!doc.floorBrush) {
        doc.floorBrush = createEmptyFloorBrushData(doc.cols, doc.rows);
      }
      onBeforeMutate();
      e.currentTarget.setPointerCapture(e.pointerId);
      const { mx, my } = worldToFloorMaskCoords(
        rawWorld.x,
        rawWorld.y,
        doc.cols,
        doc.rows,
        doc.pixelsPerGrid,
        doc.floorBrush.maskWidth,
        doc.floorBrush.maskHeight
      );
      const mode: 'paint' | 'erase' = isErase ? 'erase' : 'paint';
      floorBrushPaintingRef.current = { lastMx: mx, lastMy: my, dirty: false, mode, layerIndex: -1 };
      applyLiveFloorBrushAt(rawWorld.x, rawWorld.y, null, mode).then((res) => {
        if (res && floorBrushPaintingRef.current) {
          floorBrushPaintingRef.current.lastMx = res.mx;
          floorBrushPaintingRef.current.lastMy = res.my;
          floorBrushPaintingRef.current.layerIndex = res.layerIndex;
          if (res.dirty) floorBrushPaintingRef.current.dirty = true;
        }
      });
      redrawOverlay();
      return;
    }

    // ── PINCEL POR CASILLAS DE SUELOS (clic izquierdo pinta; clic derecho o Alt borra casilla) ──
    if (tool === 'floor_tile_brush') {
      const isErase = e.button === 2 || (e.button === 0 && e.altKey);
      if (e.button !== 0 && e.button !== 2) return;
      if (e.button === 2) e.preventDefault();
      if (!isErase && !patternSettingsRef.current.assetRef) {
        onNotice?.('Elige primero una textura de Suelo en el panel derecho.');
        return;
      }
      const ppg = doc.pixelsPerGrid;
      const col = Math.floor(rawWorld.x / ppg);
      const row = Math.floor(rawWorld.y / ppg);
      e.currentTarget.setPointerCapture(e.pointerId);
      floorTilePaintingRef.current = {
        mode: isErase ? 'erase' : 'paint',
        lastKey: `${col},${row}`,
        pushedUndo: true
      };
      onBeforeMutate();
      const currentTiles = doc.floorTiles || [];
      const nextTiles = isErase
        ? eraseFloorTileAtCell(currentTiles, col, row)
        : paintFloorTileAtCell(
            currentTiles,
            col,
            row,
            doc.cols,
            doc.rows,
            patternSettingsRef.current.assetRef!,
            {
              rotationDeg: patternSettingsRef.current.rotationDeg,
              scale: patternSettingsRef.current.scale,
              opacity: patternSettingsRef.current.opacity
            }
          );
      onFloorTilesChange(nextTiles, false);
      redrawOverlay();
      return;
    }

    // ── CUEVAS (clic izquierdo excava; clic derecho o Alt+arrastrar borra/recorta) ──
    if (tool === 'cave_brush' || tool === 'cave_erase') {
      if (e.button !== 0 && e.button !== 2) return;
      if (e.button === 2) e.preventDefault();
      if (!doc.caves) return;
      const isEraseCave = tool === 'cave_erase' || e.button === 2 || (e.button === 0 && e.altKey);
      const caveMode: 'paint' | 'erase' = isEraseCave ? 'erase' : 'paint';
      onBeforeMutate();
      e.currentTarget.setPointerCapture(e.pointerId);
      const { mx, my } = worldToCaveMaskCoords(
        rawWorld.x,
        rawWorld.y,
        doc.cols,
        doc.rows,
        doc.pixelsPerGrid,
        doc.caves
      );
      const maskPerCell = doc.caves.maskWidth / Math.max(1, doc.cols);
      const radiusMaskPx = Math.max(1.5, (caveSettingsRef.current.sizeCells * maskPerCell) / 2);
      const changed = applyCaveBrushStamp(doc.caves, {
        cx: mx,
        cy: my,
        radiusMaskPx,
        mode: caveMode
      });
      cavePaintingRef.current = { lastMx: mx, lastMy: my, dirty: changed, mode: caveMode };
      if (changed) {
        rebuildCaveContoursAndSolids(doc.caves, doc.cols, doc.rows, doc.pixelsPerGrid);
        onCaveMutated();
      }
      redrawOverlay();
      return;
    }

    // ── GOMA / CLIC DERECHO EN PINCEL DE OBJETOS: borra objetos en el radio del pincel en el nivel activo ──
    if (
      tool === 'object_brush' &&
      (e.button === 2 ||
        (e.button === 0 && (objectBrushSettingsRef.current.mode === 'erase' || e.altKey)))
    ) {
      if (e.button === 2) e.preventDefault();
      const obs = objectBrushSettingsRef.current;
      const layer = getActiveObjectLayer();
      const radiusWorld = Math.max(
        obs.minSpacingPx * 0.45,
        (obs.brushRadiusCells ?? 2.5) * doc.pixelsPerGrid
      );
      e.currentTarget.setPointerCapture(e.pointerId);
      const res = eraseObjectsInRadius(doc.objects || [], rawWorld.x, rawWorld.y, radiusWorld, layer);
      let pushedUndo = false;
      if (res.removedCount > 0) {
        onBeforeMutate();
        pushedUndo = true;
        onObjectsChange(res.objects, false);
      }
      objectEraseDragRef.current = {
        liveObjects: res.objects,
        pushedUndo
      };
      redrawOverlay();
      return;
    }

    if (e.button !== 0) return;

    // ── HERRAMIENTA SELECCIONAR UNIVERSAL (tecla V, prioridad estricta por capa más alta + gizmos de objetos/caminos) ──
    if (tool === 'universal_select') {
      // 0. Si hay un camino seleccionado, permitir arrastrar sus puntos de control o tiradores de curva directamente
      if (selectedPathIdRef.current) {
        const selPath = (doc.paths || []).find((p) => p.id === selectedPathIdRef.current);
        if (selPath && tryStartShapeHandleDrag('path', selPath, rawWorld, e.pointerId, e.currentTarget)) {
          return;
        }
      }
      const allObjects = doc.objects || [];
      const zoom = Math.max(0.05, cameraRef.current.zoom);
      const handleHitR = Math.max(14, 15 / zoom);

      // 1. Si ya hay objetos seleccionados, permitir agarrar su tirador de rotación o asas de esquina
      if (selectedObjectIdsRef.current.length > 0) {
        const idSet = new Set(selectedObjectIdsRef.current);
        const selectedList = allObjects.filter((o) => idSet.has(o.id));
        const gizmo = getSelectionGroupGizmoHandles(selectedList, Math.max(36, 36 / zoom));
        if (gizmo) {
          if (
            Math.hypot(rawWorld.x - gizmo.rotateHandle.x, rawWorld.y - gizmo.rotateHandle.y) <=
            handleHitR
          ) {
            e.currentTarget.setPointerCapture(e.pointerId);
            objectDragRef.current = {
              mode: 'rotate',
              targetIds: selectedList.map((o) => o.id),
              singleId: selectedList.length === 1 ? selectedList[0].id : undefined,
              startWorldX: rawWorld.x,
              startWorldY: rawWorld.y,
              centerX: gizmo.centerX,
              centerY: gizmo.centerY,
              startAngleRad: Math.atan2(rawWorld.y - gizmo.centerY, rawWorld.x - gizmo.centerX),
              initialObjects: allObjects,
              pushedUndo: false
            };
            return;
          }
          const hitCorner = gizmo.corners.some(
            (c) => Math.hypot(rawWorld.x - c.x, rawWorld.y - c.y) <= handleHitR
          );
          if (hitCorner) {
            e.currentTarget.setPointerCapture(e.pointerId);
            objectDragRef.current = {
              mode: 'scale',
              targetIds: selectedList.map((o) => o.id),
              singleId: selectedList.length === 1 ? selectedList[0].id : undefined,
              startWorldX: rawWorld.x,
              startWorldY: rawWorld.y,
              centerX: gizmo.centerX,
              centerY: gizmo.centerY,
              initialObjects: allObjects,
              initialDist: Math.max(
                12,
                Math.hypot(rawWorld.x - gizmo.centerX, rawWorld.y - gizmo.centerY)
              ),
              initialHalfW: gizmo.halfW,
              initialHalfH: gizmo.halfH,
              initialScale: selectedList.length === 1 ? selectedList[0].scale : 1,
              pushedUndo: false
            };
            return;
          }
        }
      }

      const hit = hitTestUniversalElement(
        doc,
        rawWorld.x,
        rawWorld.y,
        zoom,
        layerVisibilityRef.current
      );

      // Si el hit es un objeto: soportar Shift+clic (selección múltiple) y arrastre de grupo
      if (hit && hit.kind === 'object') {
        let nextSelectedIds: string[];
        if (e.shiftKey) {
          const already = selectedObjectIdsRef.current.includes(hit.id);
          nextSelectedIds = already
            ? selectedObjectIdsRef.current.filter((id) => id !== hit.id)
            : [...selectedObjectIdsRef.current, hit.id];
          onSelectPattern(null);
          onSelectPath(null);
          onSelectWall(null, null);
          onSelectPortal(null);
          onSelectLight?.(null);
          onSelectRoof?.(null);
          onSelectLiquidBlob?.(null);
          onSelectObjects(nextSelectedIds);
        } else if (selectedObjectIdsRef.current.includes(hit.id) && selectedObjectIdsRef.current.length > 1) {
          nextSelectedIds = [...selectedObjectIdsRef.current];
        } else {
          selectUniversalRef(hit);
          nextSelectedIds = [hit.id];
        }

        if (nextSelectedIds.length > 0) {
          e.currentTarget.setPointerCapture(e.pointerId);
          objectDragRef.current = {
            mode: 'move',
            targetIds: nextSelectedIds,
            startWorldX: rawWorld.x,
            startWorldY: rawWorld.y,
            initialObjects: allObjects,
            pushedUndo: false
          };
        }
        redrawOverlay();
        return;
      }

      selectUniversalRef(hit);
      if (hit) {
        const initialLiquidBlob =
          hit.kind === 'liquid'
            ? extractLiquidBlobComponents(doc).find((b) => b.id === hit.id) ?? null
            : null;
        e.currentTarget.setPointerCapture(e.pointerId);
        universalDragRef.current = {
          ref: hit,
          startWorldX: rawWorld.x,
          startWorldY: rawWorld.y,
          initialDoc: doc,
          initialLiquidBlob,
          pushedUndo: false,
          moved: false
        };
      } else {
        // Clic en vacío con V -> permitir caja de selección múltiple de objetos
        e.currentTarget.setPointerCapture(e.pointerId);
        objectBoxSelectRef.current = {
          x0: rawWorld.x,
          y0: rawWorld.y,
          x1: rawWorld.x,
          y1: rawWorld.y
        };
      }
      redrawOverlay();
      return;
    }

    // ── CALIBRAR CUADRÍCULA SOBRE IMAGEN BASE (arrastrar rectángulo sobre N×M casillas) ──
    if (tool === 'image_calibrate') {
      if (!doc.baseImage) {
        onNotice?.('Este mapa no tiene imagen base para calibrar.');
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      rectDraftRef.current = {
        x0: rawWorld.x,
        y0: rawWorld.y,
        x1: rawWorld.x,
        y1: rawWorld.y,
        target: 'calibrate'
      };
      redrawOverlay();
      return;
    }

    // ── VARITA DE PAREDES / TEJADO SOBRE IMAGEN BASE (clic o Shift+clic para sumar zonas) ──
    if (tool === 'wall_wand') {
      const baseImg = doc.baseImage;
      const buf = wandRgbaRef.current;
      if (!baseImg || !buf) {
        onNotice?.('La Varita de paredes requiere un mapa creado «Desde imagen».');
        return;
      }
      const relX = rawWorld.x - (baseImg.offsetX || 0);
      const relY = rawWorld.y - (baseImg.offsetY || 0);
      if (
        relX < 0 ||
        relY < 0 ||
        relX >= baseImg.naturalWidth ||
        relY >= baseImg.naturalHeight
      ) {
        onNotice?.('Haz clic dentro de la imagen para seleccionar una sala o edificio con la varita.');
        return;
      }
      const ix = Math.floor((relX / baseImg.naturalWidth) * buf.width);
      const iy = Math.floor((relY / baseImg.naturalHeight) * buf.height);
      if (e.shiftKey) {
        wandSeedsRef.current = [...wandSeedsRef.current, { ix, iy }];
      } else {
        wandSeedsRef.current = [{ ix, iy }];
      }
      recomputeWandPreview();
      redrawOverlay();
      return;
    }

    // ── TEJADOS (Capa ocultable con contorno cerrado: rectángulo, polígono, objeto o editar) ──
    if (tool === 'roof_rect') {
      const world = resolveInteractivePoint(rawWorld);
      e.currentTarget.setPointerCapture(e.pointerId);
      rectDraftRef.current = { x0: world.x, y0: world.y, x1: world.x, y1: world.y, target: 'roof' };
      redrawOverlay();
      return;
    }

    if (tool === 'roof_poly') {
      const prevAnchor =
        roofPolyDraftRef.current.length > 0
          ? roofPolyDraftRef.current[roofPolyDraftRef.current.length - 1]
          : null;
      const world = resolveInteractivePoint(rawWorld, prevAnchor);
      const pts = roofPolyDraftRef.current;
      if (pts.length >= 3) {
        const closeR = Math.max(18, 18 / Math.max(0.05, cameraRef.current.zoom));
        if (Math.hypot(world.x - pts[0].x, world.y - pts[0].y) <= closeR) {
          const rs = roofSettingsRef.current;
          const useTex = rs.roofMaterial === 'texture' && hasExpectedTextureAsset(rs.assetRef);
          const created = createPolygonRoofZone({
            points: pts,
            assetRef: useTex && rs.assetRef ? rs.assetRef : { folderId: '', relativePath: '' },
            fillColor: useTex ? undefined : rs.roofColor || rs.fillColor || '#8a4b36',
            roofStyle: rs.roofStyle ?? 'gable',
            roofMaterial: rs.roofMaterial ?? 'tiles',
            roofColor: rs.roofColor || rs.fillColor || '#8a4b36',
            rotationDeg: rs.rotationDeg,
            scale: rs.scale,
            opacity: rs.opacity,
            castShadow: rs.castShadow,
            zIndex: (doc.roofs || []).length
          });
          roofPolyDraftRef.current = [];
          if (created) {
            onRoofsChange?.([...(doc.roofs || []), created], true);
            onSelectRoof?.(created.id);
          }
          redrawOverlay();
          return;
        }
      }
      roofPolyDraftRef.current = [...pts, world];
      redrawOverlay();
      return;
    }

    if (tool === 'roof_object_place') {
      const rs = roofSettingsRef.current;
      if (!rs.objectAssetRef) {
        onNotice?.('Elige un objeto de tejado en el panel derecho antes de colocarlo.');
        return;
      }
      const pt = doc.snapToGrid ? resolveInteractivePoint(rawWorld) : rawWorld;
      const dims = lookupObjectDimensions(rs.objectAssetRef);
      const created = createObjectRoofZone({
        x: pt.x,
        y: pt.y,
        baseWidthPx: dims?.width || 512,
        baseHeightPx: dims?.height || 512,
        assetRef: rs.objectAssetRef,
        scale: rs.scale,
        rotationRad: ((rs.rotationDeg || 0) * Math.PI) / 180,
        opacity: rs.opacity,
        castShadow: rs.castShadow,
        zIndex: (doc.roofs || []).length
      });
      onRoofsChange?.([...(doc.roofs || []), created], true);
      onSelectRoof?.(created.id);
      redrawOverlay();
      return;
    }

    if (tool === 'roof_select') {
      const roofs = doc.roofs || [];
      const hit = findTopmostRoofAt(roofs, rawWorld.x, rawWorld.y);
      if (hit) {
        onSelectRoof?.(hit.id);
        e.currentTarget.setPointerCapture(e.pointerId);
        roofDragRef.current = {
          roofId: hit.id,
          startWorldX: rawWorld.x,
          startWorldY: rawWorld.y,
          initialRoofs: roofs,
          pushedUndo: false
        };
      } else {
        onSelectRoof?.(null);
      }
      redrawOverlay();
      return;
    }

    // ── LUCES (Nivel 7: colocar con 1 clic o seleccionar y mover) ─────────────
    if (tool === 'light_place') {
      const lights = doc.lights || [];
      const hitR = Math.max(24, 20 / Math.max(0.05, cameraRef.current.zoom));
      const existingHit = findTopmostLightAt(lights, rawWorld.x, rawWorld.y, hitR);
      if (existingHit) {
        onSelectLight(existingHit.id);
        e.currentTarget.setPointerCapture(e.pointerId);
        lightDragRef.current = {
          lightId: existingHit.id,
          initialLights: lights,
          pushedUndo: false
        };
        redrawOverlay();
        return;
      }

      const pt = doc.snapToGrid ? resolveInteractivePoint(rawWorld) : rawWorld;
      const ls = lightSettingsRef.current;
      const created = createEditorLight({
        x: pt.x,
        y: pt.y,
        color: ls.color,
        brightRadiusCells: ls.brightRadiusCells,
        dimRadiusCells: ls.dimRadiusCells,
        intensity: ls.intensity,
        flicker: ls.flicker,
        shadows: ls.shadows
      });
      onLightsChange([...lights, created], true);
      onSelectLight(created.id);
      redrawOverlay();
      return;
    }

    if (tool === 'light_select') {
      const lights = doc.lights || [];
      const hitR = Math.max(28, 22 / Math.max(0.05, cameraRef.current.zoom));
      const hit = findTopmostLightAt(lights, rawWorld.x, rawWorld.y, hitR);
      if (hit) {
        onSelectLight(hit.id);
        e.currentTarget.setPointerCapture(e.pointerId);
        lightDragRef.current = {
          lightId: hit.id,
          initialLights: lights,
          pushedUndo: false
        };
      } else {
        onSelectLight(null);
      }
      redrawOverlay();
      return;
    }

    // ── PINCEL DE OBJETOS EN TIEMPO REAL (siembra inmediata al arrastrar; 1 solo paso de deshacer) ──
    if (tool === 'object_brush') {
      const obs = objectBrushSettingsRef.current;
      if (!obs.selectedAssetRefs || obs.selectedAssetRefs.length === 0) {
        onNotice?.('Elige uno o varios objetos en el panel derecho antes de pintar.');
        return;
      }
      const pt = doc.snapToGrid ? resolveInteractivePoint(rawWorld) : rawWorld;
      const layer = getActiveObjectLayer();
      const existing = doc.objects || [];
      onBeforeMutate();
      e.currentTarget.setPointerCapture(e.pointerId);
      const { state, created } = startLiveObjectScatterStroke(pt, layer, obs, existing, {
        dimensionsLookup: lookupObjectDimensions
      });
      const liveObjects = created.length > 0 ? [...existing, ...created] : [...existing];
      objectStrokeRef.current = {
        scatterState: state,
        liveObjects
      };
      if (created.length > 0) {
        onObjectsChange(liveObjects, false);
      }
      redrawOverlay();
      return;
    }

    // ── MODO COLOCAR (Nivel 5 por defecto): clic pone 1 pieza; arrastrar justo al colocar la gira ──
    if (tool === 'object_place') {
      const obs = objectBrushSettingsRef.current;
      if (!obs.selectedAssetRefs || obs.selectedAssetRefs.length === 0) {
        onNotice?.('Elige un objeto en el panel derecho antes de colocarlo.');
        return;
      }
      const pt = doc.snapToGrid ? resolveInteractivePoint(rawWorld) : rawWorld;
      const layer = getActiveObjectLayer();
      const existing = doc.objects || [];
      const created = createPlacedObjectInstance(pt, layer, obs, existing.length, {
        dimensionsLookup: lookupObjectDimensions
      });
      if (!created) return;
      onBeforeMutate();
      e.currentTarget.setPointerCapture(e.pointerId);
      const liveObjects = [...existing, created];
      objectPlaceDragRef.current = {
        objectId: created.id,
        origin: pt,
        liveObjects
      };
      onObjectsChange(liveObjects, false);
      redrawOverlay();
      return;
    }

    // ── SELECCIONAR OBJETOS (clic, caja múltiple, mover, girar con asa, escalar con esquinas) ──
    if (tool === 'object_select') {
      const allObjects = doc.objects || [];
      const activeLayer = getActiveObjectLayer();
      const zoom = Math.max(0.05, cameraRef.current.zoom);
      const handleHitR = Math.max(14, 15 / zoom);

      // 1. Comprobar asas del gizmo para 1 objeto o selección múltiple (N > 1)
      if (selectedObjectIdsRef.current.length > 0) {
        const idSet = new Set(selectedObjectIdsRef.current);
        const selectedList = allObjects.filter((o) => idSet.has(o.id));
        const gizmo = getSelectionGroupGizmoHandles(selectedList, Math.max(36, 36 / zoom));
        if (gizmo) {
          if (Math.hypot(rawWorld.x - gizmo.rotateHandle.x, rawWorld.y - gizmo.rotateHandle.y) <= handleHitR) {
            e.currentTarget.setPointerCapture(e.pointerId);
            objectDragRef.current = {
              mode: 'rotate',
              targetIds: selectedList.map((o) => o.id),
              singleId: selectedList.length === 1 ? selectedList[0].id : undefined,
              startWorldX: rawWorld.x,
              startWorldY: rawWorld.y,
              centerX: gizmo.centerX,
              centerY: gizmo.centerY,
              startAngleRad: Math.atan2(rawWorld.y - gizmo.centerY, rawWorld.x - gizmo.centerX),
              initialObjects: allObjects,
              pushedUndo: false
            };
            return;
          }
          const hitCorner = gizmo.corners.some(
            (c) => Math.hypot(rawWorld.x - c.x, rawWorld.y - c.y) <= handleHitR
          );
          if (hitCorner) {
            e.currentTarget.setPointerCapture(e.pointerId);
            objectDragRef.current = {
              mode: 'scale',
              targetIds: selectedList.map((o) => o.id),
              singleId: selectedList.length === 1 ? selectedList[0].id : undefined,
              startWorldX: rawWorld.x,
              startWorldY: rawWorld.y,
              centerX: gizmo.centerX,
              centerY: gizmo.centerY,
              initialObjects: allObjects,
              initialDist: Math.max(12, Math.hypot(rawWorld.x - gizmo.centerX, rawWorld.y - gizmo.centerY)),
              initialHalfW: gizmo.halfW,
              initialHalfH: gizmo.halfH,
              initialScale: selectedList.length === 1 ? selectedList[0].scale : 1,
              pushedUndo: false
            };
            return;
          }
        }
      }

      // 2. Hit-test sobre objetos del nivel activo
      const hitObj = findTopmostObjectAt(allObjects, rawWorld.x, rawWorld.y, activeLayer);
      if (hitObj) {
        let nextSelectedIds: string[];
        if (e.shiftKey) {
          const already = selectedObjectIdsRef.current.includes(hitObj.id);
          nextSelectedIds = already
            ? selectedObjectIdsRef.current.filter((id) => id !== hitObj.id)
            : [...selectedObjectIdsRef.current, hitObj.id];
        } else if (selectedObjectIdsRef.current.includes(hitObj.id)) {
          nextSelectedIds = [...selectedObjectIdsRef.current];
        } else {
          nextSelectedIds = [hitObj.id];
        }
        onSelectObjects(nextSelectedIds);
        if (nextSelectedIds.length > 0) {
          e.currentTarget.setPointerCapture(e.pointerId);
          objectDragRef.current = {
            mode: 'move',
            targetIds: nextSelectedIds,
            startWorldX: rawWorld.x,
            startWorldY: rawWorld.y,
            initialObjects: allObjects,
            pushedUndo: false
          };
        }
        redrawOverlay();
        return;
      }

      // 3. Clic en vacío -> iniciar caja de selección múltiple
      if (!e.shiftKey) {
        onSelectObjects([]);
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      objectBoxSelectRef.current = {
        x0: rawWorld.x,
        y0: rawWorld.y,
        x1: rawWorld.x,
        y1: rawWorld.y
      };
      redrawOverlay();
      return;
    }

    if (tool === 'terrain_fill') {
      const slotIdx = brushRef.current.activeSlotIndex;
      if (!doc.terrain.slots[slotIdx]?.assetRef) {
        onNotice?.(`Asigna primero una textura a la Ranura ${slotIdx + 1} para rellenar.`);
        return;
      }
      onBeforeMutate();
      fillTerrainMap(doc.terrain, slotIdx);
      onTerrainMutated();
      return;
    }

    if (tool === 'terrain_eyedropper') {
      const { mx, my } = worldToMaskCoords(
        rawWorld.x,
        rawWorld.y,
        doc.cols,
        doc.rows,
        doc.pixelsPerGrid,
        doc.terrain.maskWidth,
        doc.terrain.maskHeight
      );
      onPickTerrainSlot(pickTerrainSlotAt(doc.terrain, mx, my));
      return;
    }

    // ── HABITACIÓN (Nivel 4: suelo + paredes cerradas; sobre imagen base solo paredes de visión + imán media casilla) ──
    if (tool === 'room_rect') {
      if (!doc.baseImage && !wallSettingsRef.current.assetRef && !patternSettingsRef.current.assetRef) {
        onNotice?.('Elige una textura de Pared y/o Suelo en el panel derecho.');
        return;
      }
      const world = doc.baseImage && doc.snapToGrid
        ? snapPointToHalfGrid(rawWorld, doc.pixelsPerGrid)
        : resolveInteractivePoint(rawWorld);
      e.currentTarget.setPointerCapture(e.pointerId);
      rectDraftRef.current = { x0: world.x, y0: world.y, x1: world.x, y1: world.y, target: 'room' };
      redrawOverlay();
      return;
    }

    if (tool === 'room_poly') {
      if (!doc.baseImage && !wallSettingsRef.current.assetRef && !patternSettingsRef.current.assetRef) {
        onNotice?.('Elige una textura de Pared y/o Suelo en el panel derecho.');
        return;
      }
      const prevAnchor =
        roomPolyDraftRef.current.length > 0
          ? roomPolyDraftRef.current[roomPolyDraftRef.current.length - 1]
          : null;
      const world = doc.baseImage && doc.snapToGrid
        ? snapPointToHalfGrid(
            shiftRef.current && prevAnchor ? constrainAngle45(prevAnchor, rawWorld) : rawWorld,
            doc.pixelsPerGrid
          )
        : resolveInteractivePoint(rawWorld, prevAnchor);
      const pts = roomPolyDraftRef.current;

      if (pts.length >= 3) {
        const closeR = Math.max(18, 18 / Math.max(0.05, cameraRef.current.zoom));
        if (Math.hypot(world.x - pts[0].x, world.y - pts[0].y) <= closeR) {
          const ps = patternSettingsRef.current;
          const ws = wallSettingsRef.current;
          const rs = roofSettingsRef.current;
          const built = createRoomFloorAndWalls({
            kind: 'polygon',
            points: pts,
            floorAssetRef: ps.assetRef,
            wallAssetRef: ws.assetRef,
            wallKind: ws.kind ?? 'wall',
            isBaseImageMap: Boolean(doc.baseImage),
            createRoof: roomCreateRoofRef.current,
            roofAssetRef: rs.roofMaterial === 'texture' ? rs.assetRef : null,
            roofFillColor: rs.roofColor || rs.fillColor || '#8a4b36',
            roofStyle: rs.roofStyle ?? 'gable',
            roofMaterial: rs.roofMaterial ?? 'tiles',
            roofColor: rs.roofColor || rs.fillColor || '#8a4b36',
            roofRotationDeg: rs.rotationDeg,
            roofScale: rs.scale,
            roofOpacity: rs.opacity,
            roofCastShadow: rs.castShadow,
            existingRoofsCount: (doc.roofs || []).length,
            floorRotationDeg: ps.rotationDeg,
            floorScale: ps.scale,
            floorSoftEdge: ps.softEdge,
            floorSoftEdgePx: ps.softEdgePx,
            floorOpacity: ps.opacity,
            wallThicknessPx: ws.thicknessPx,
            wallCastShadow: ws.castShadow,
            wallOpacity: ws.opacity,
            existingPatternsCount: doc.floorPatterns.length,
            existingWallsCount: (doc.walls || []).length
          });
          roomPolyDraftRef.current = [];
          if (built) {
            onCreateRoom?.(built.floorPattern, built.wall, built.roof);
            onSelectWall(built.wall.id, null);
          }
          redrawOverlay();
          return;
        }
      }
      roomPolyDraftRef.current = [...pts, world];
      redrawOverlay();
      return;
    }

    // ── PAREDES (funciona con textura o sin textura como pared de solo visión) ──
    if (tool === 'wall_draw') {
      const prevAnchor = wallDraftRef.current.length > 0 ? wallDraftRef.current[wallDraftRef.current.length - 1] : null;
      const world = resolveInteractivePoint(rawWorld, prevAnchor);
      const pts = wallDraftRef.current;

      if (pts.length >= 3) {
        const closeR = Math.max(18, 18 / Math.max(0.05, cameraRef.current.zoom));
        if (Math.hypot(world.x - pts[0].x, world.y - pts[0].y) <= closeR) {
          const existing = doc.walls || [];
          const wallAssetRef = wallSettingsRef.current.assetRef ?? { folderId: '', relativePath: '' };
          const closedWall = createEditorWallShape({
            points: pts,
            closed: true,
            assetRef: wallAssetRef,
            kind: wallSettingsRef.current.kind ?? 'wall',
            thicknessPx: wallSettingsRef.current.thicknessPx,
            castShadow: hasExpectedTextureAsset(wallAssetRef) ? wallSettingsRef.current.castShadow : false,
            opacity: wallSettingsRef.current.opacity,
            zIndex: existing.length
          });
          wallDraftRef.current = [];
          onWallsChange([...existing, closedWall], true);
          onSelectWall(closedWall.id, null);
          redrawOverlay();
          return;
        }
      }
      wallDraftRef.current = [...pts, world];
      redrawOverlay();
      return;
    }

    if (tool === 'wall_rect') {
      const world = resolveInteractivePoint(rawWorld);
      e.currentTarget.setPointerCapture(e.pointerId);
      rectDraftRef.current = { x0: world.x, y0: world.y, x1: world.x, y1: world.y, target: 'wall' };
      redrawOverlay();
      return;
    }

    if (tool === 'wall_select') {
      const wallsList = doc.walls || [];
      if (selectedWallIdRef.current) {
        const sel = wallsList.find((w) => w.id === selectedWallIdRef.current);
        if (sel && tryStartShapeHandleDrag('wall', sel, rawWorld, e.pointerId, e.currentTarget)) {
          return;
        }
      }
      const hit = findTopmostWallAt(wallsList, rawWorld.x, rawWorld.y, Math.max(22, 18 / Math.max(0.05, cameraRef.current.zoom)));
      if (hit) {
        onSelectWall(hit.id, null);
        e.currentTarget.setPointerCapture(e.pointerId);
        shapeDragRef.current = {
          shapeType: 'wall',
          shapeId: hit.id,
          mode: 'move',
          index: -1,
          startWorldX: rawWorld.x,
          startWorldY: rawWorld.y,
          initialShape: hit,
          pushedUndo: false
        };
      } else {
        onSelectWall(null, null);
      }
      return;
    }

    // ── PUERTAS Y VENTANAS (PORTALS) ──────────────────────────────────────────
    if (tool === 'portal_place') {
      // Si el usuario hace clic sobre el extremo de una puerta existente, redimensionarla sin crear otra ni avisar
      const handleHitRadius = Math.max(18, 18 / Math.max(0.05, cameraRef.current.zoom));
      const endpointHit = findPortalEndpointHandleAt(
        doc.portals || [],
        rawWorld.x,
        rawWorld.y,
        handleHitRadius,
        selectedPortalIdRef.current
      );
      if (endpointHit) {
        setNoWallHint(null);
        portalHoverPreviewRef.current = null;
        onSelectPortal(endpointHit.portal.id);
        e.currentTarget.setPointerCapture(e.pointerId);
        portalDragRef.current = {
          mode: 'resize_endpoint',
          endpointIndex: endpointHit.endpointIndex,
          portalId: endpointHit.portal.id,
          initialPortal: endpointHit.portal,
          pushedUndo: false
        };
        redrawOverlay();
        return;
      }

      const ps = portalSettingsRef.current;
      const effectiveWidthPx = resolvePortalWidthPxFromCells(doc.pixelsPerGrid, ps.widthCells);
      const snappedWorld = resolveInteractivePoint(rawWorld);
      const preview = resolvePortalPlacementPreview({
        walls: doc.walls || [],
        rawWorld,
        snappedWorld,
        widthPx: effectiveWidthPx,
        freestanding: ps.freestanding,
        freestandingAngleRad: ((ps.angleDeg || 0) * Math.PI) / 180,
        maxSnapDistancePx: 240
      });

      if (preview.mode === 'no_wall_nearby') {
        // Sin paredes cerca: anclar el aviso junto al cursor con botón "Ir a Paredes" y NO crear nada
        const rect = wrapperRef.current?.getBoundingClientRect();
        if (rect) {
          setNoWallHint({
            x: Math.max(12, Math.min(rect.width - 290, e.clientX - rect.left + 16)),
            y: Math.max(48, Math.min(rect.height - 120, e.clientY - rect.top + 16)),
            pinned: true
          });
        }
        return;
      }

      const existing = doc.portals || [];
      const portalAssetRef = ps.assetRef || { folderId: '', relativePath: '' };
      const created =
        preview.mode === 'freestanding'
          ? createFreestandingPortalShape({
              x: preview.x,
              y: preview.y,
              angleRad: preview.angleRad,
              assetRef: portalAssetRef,
              widthPx: effectiveWidthPx,
              kind: ps.kind,
              isOpen: ps.isOpen,
              flipped180: ps.flipped180,
              zIndex: existing.length
            })
          : createEditorPortalShape({
              snap: preview.snap,
              assetRef: portalAssetRef,
              widthPx: effectiveWidthPx,
              kind: ps.kind,
              isOpen: ps.isOpen,
              flipped180: ps.flipped180,
              zIndex: existing.length
            });
      setNoWallHint(null);
      onPortalsChange([...existing, created], true);
      onSelectPortal(created.id);
      return;
    }

    if (tool === 'portal_select') {
      const handleHitRadius = Math.max(18, 18 / Math.max(0.05, cameraRef.current.zoom));
      const endpointHit = findPortalEndpointHandleAt(
        doc.portals || [],
        rawWorld.x,
        rawWorld.y,
        handleHitRadius,
        selectedPortalIdRef.current
      );
      if (endpointHit) {
        onSelectPortal(endpointHit.portal.id);
        e.currentTarget.setPointerCapture(e.pointerId);
        portalDragRef.current = {
          mode: 'resize_endpoint',
          endpointIndex: endpointHit.endpointIndex,
          portalId: endpointHit.portal.id,
          initialPortal: endpointHit.portal,
          pushedUndo: false
        };
        redrawOverlay();
        return;
      }

      const hit = findTopmostPortalAt(
        doc.portals || [],
        rawWorld.x,
        rawWorld.y,
        Math.max(32, 24 / Math.max(0.05, cameraRef.current.zoom))
      );
      if (hit) {
        onSelectPortal(hit.id);
        e.currentTarget.setPointerCapture(e.pointerId);
        portalDragRef.current = {
          mode: 'move',
          portalId: hit.id,
          initialPortal: hit,
          pushedUndo: false
        };
      } else {
        onSelectPortal(null);
      }
      return;
    }

    // ── PATRONES DE SUELO ─────────────────────────────────────────────────────
    if (tool === 'pattern_rect') {
      if (!patternSettingsRef.current.assetRef) {
        onNotice?.('Elige primero una textura de Patrón de suelo en el explorador.');
        return;
      }
      const world = resolveInteractivePoint(rawWorld);
      e.currentTarget.setPointerCapture(e.pointerId);
      rectDraftRef.current = { x0: world.x, y0: world.y, x1: world.x, y1: world.y, target: 'pattern' };
      redrawOverlay();
      return;
    }

    if (tool === 'pattern_poly') {
      if (!patternSettingsRef.current.assetRef) {
        onNotice?.('Elige primero una textura de Patrón de suelo en el explorador.');
        return;
      }
      const prevAnchor = polyDraftRef.current.length > 0 ? polyDraftRef.current[polyDraftRef.current.length - 1] : null;
      const world = resolveInteractivePoint(rawWorld, prevAnchor);
      const pts = polyDraftRef.current;
      if (pts.length >= 3) {
        const closeRadius = Math.max(18, 16 / Math.max(0.05, cameraRef.current.zoom));
        if (Math.hypot(world.x - pts[0].x, world.y - pts[0].y) <= closeRadius) {
          const newPat = createFloorPatternShape({
            kind: 'polygon',
            points: pts,
            assetRef: patternSettingsRef.current.assetRef,
            rotationDeg: patternSettingsRef.current.rotationDeg,
            scale: patternSettingsRef.current.scale,
            softEdge: patternSettingsRef.current.softEdge,
            softEdgePx: patternSettingsRef.current.softEdgePx,
            opacity: patternSettingsRef.current.opacity,
            zIndex: doc.floorPatterns.length
          });
          polyDraftRef.current = [];
          onFloorPatternsChange([...doc.floorPatterns, newPat], true);
          onSelectPattern(newPat.id);
          redrawOverlay();
          return;
        }
      }
      polyDraftRef.current = [...pts, world];
      redrawOverlay();
      return;
    }

    if (tool === 'pattern_select') {
      if (selectedPatternIdRef.current) {
        const sel = doc.floorPatterns.find((p) => p.id === selectedPatternIdRef.current);
        if (sel && tryStartShapeHandleDrag('pattern', sel, rawWorld, e.pointerId, e.currentTarget)) {
          return;
        }
      }
      const hit = findTopmostFloorPatternAt(doc.floorPatterns, rawWorld.x, rawWorld.y);
      if (hit) {
        onSelectPattern(hit.id);
        e.currentTarget.setPointerCapture(e.pointerId);
        shapeDragRef.current = {
          shapeType: 'pattern',
          shapeId: hit.id,
          mode: 'move',
          index: -1,
          startWorldX: rawWorld.x,
          startWorldY: rawWorld.y,
          initialShape: hit,
          pushedUndo: false
        };
      } else {
        onSelectPattern(null);
      }
      return;
    }

    // ── CAMINOS ───────────────────────────────────────────────────────────────
    if (tool === 'path_draw') {
      if (!pathSettingsRef.current.assetRef) {
        onNotice?.('Elige primero una textura de Caminos en el explorador izquierdo.');
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      pathFreehandRef.current = [resolveInteractivePoint(rawWorld)];
      redrawLivePathPreview();
      redrawOverlay();
      return;
    }

    if (tool === 'path_points') {
      if (!pathSettingsRef.current.assetRef) {
        onNotice?.('Elige primero una textura de Caminos en el explorador izquierdo.');
        return;
      }
      const prevAnchor =
        pathPointsDraftRef.current.length > 0
          ? pathPointsDraftRef.current[pathPointsDraftRef.current.length - 1]
          : null;
      const world = resolveInteractivePoint(rawWorld, prevAnchor);
      pathPointsDraftRef.current = [...pathPointsDraftRef.current, world];
      redrawLivePathPreview();
      redrawOverlay();
      return;
    }

    if (tool === 'path_select') {
      const pathsList = doc.paths || [];
      if (selectedPathIdRef.current) {
        const sel = pathsList.find((p) => p.id === selectedPathIdRef.current);
        if (sel && tryStartShapeHandleDrag('path', sel, rawWorld, e.pointerId, e.currentTarget)) {
          return;
        }
      }
      const hitPath = findTopmostPathAt(
        pathsList,
        rawWorld.x,
        rawWorld.y,
        Math.max(24, 18 / Math.max(0.05, cameraRef.current.zoom))
      );
      if (hitPath) {
        onSelectPath(hitPath.id);
        e.currentTarget.setPointerCapture(e.pointerId);
        shapeDragRef.current = {
          shapeType: 'path',
          shapeId: hitPath.id,
          mode: 'move',
          index: -1,
          startWorldX: rawWorld.x,
          startWorldY: rawWorld.y,
          initialShape: hitPath,
          pushedUndo: false
        };
      } else {
        onSelectPath(null);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (panDragRef.current) {
      const dx = e.clientX - panDragRef.current.startX;
      const dy = e.clientY - panDragRef.current.startY;
      cameraRef.current.x = panDragRef.current.origX + dx;
      cameraRef.current.y = panDragRef.current.origY + dy;
      applyCameraTransform();
      return;
    }

    const rawWorld = screenToWorld(e.clientX, e.clientY);
    const doc = mapDocRef.current;
    const tool = activeToolRef.current;

    // Determinar origen para ángulo Shift 0/45/90° si estamos dibujando punto a punto
    let angleOrigin: EditorPoint2D | null = null;
    if (tool === 'wall_draw' && wallDraftRef.current.length > 0) {
      angleOrigin = wallDraftRef.current[wallDraftRef.current.length - 1];
    } else if (tool === 'room_poly' && roomPolyDraftRef.current.length > 0) {
      angleOrigin = roomPolyDraftRef.current[roomPolyDraftRef.current.length - 1];
    } else if (tool === 'roof_poly' && roofPolyDraftRef.current.length > 0) {
      angleOrigin = roofPolyDraftRef.current[roofPolyDraftRef.current.length - 1];
    } else if (tool === 'pattern_poly' && polyDraftRef.current.length > 0) {
      angleOrigin = polyDraftRef.current[polyDraftRef.current.length - 1];
    } else if (tool === 'path_points' && pathPointsDraftRef.current.length > 0) {
      angleOrigin = pathPointsDraftRef.current[pathPointsDraftRef.current.length - 1];
    }

    const snappedWorld =
      tool === 'terrain_brush' ||
      tool === 'terrain_erase' ||
      tool === 'liquid_brush' ||
      tool === 'floor_brush' ||
      tool === 'floor_tile_brush' ||
      tool === 'cave_brush' ||
      tool === 'cave_erase' ||
      tool === 'portal_place' ||
      tool === 'object_select' ||
      tool === 'universal_select'
        ? rawWorld
        : (tool === 'room_rect' || tool === 'room_poly') && doc.baseImage && doc.snapToGrid
        ? snapPointToHalfGrid(
            shiftRef.current && angleOrigin ? constrainAngle45(angleOrigin, rawWorld) : rawWorld,
            doc.pixelsPerGrid
          )
        : resolveInteractivePoint(rawWorld, angleOrigin, shapeDragRef.current?.shapeId);

    hoverWorldRef.current = snappedWorld;

    if (universalDragRef.current) {
      const drag = universalDragRef.current;
      const dx = rawWorld.x - drag.startWorldX;
      const dy = rawWorld.y - drag.startWorldY;
      const minMoveWorld = 2.5 / Math.max(0.05, cameraRef.current.zoom);
      if (!drag.moved && Math.hypot(dx, dy) < minMoveWorld) {
        return;
      }
      if (!drag.pushedUndo) {
        onBeforeMutate();
        drag.pushedUndo = true;
      }
      drag.moved = true;
      const nextDoc = translateUniversalElement(
        drag.initialDoc,
        drag.ref,
        dx,
        dy,
        drag.initialLiquidBlob
      );
      onReplaceMapEntities?.(nextDoc, drag.ref.kind === 'liquid');
      redrawOverlay();
      return;
    }

    if (liquidPaintingRef.current && doc.liquid) {
      const { mx, my } = worldToLiquidMaskCoords(
        rawWorld.x,
        rawWorld.y,
        doc.cols,
        doc.rows,
        doc.pixelsPerGrid,
        doc.liquid.maskWidth,
        doc.liquid.maskHeight
      );
      const maskPerCell = doc.liquid.maskWidth / Math.max(1, doc.cols);
      const radiusMaskPx = Math.max(1.2, (liquidBrushRef.current.sizeCells * maskPerCell) / 2);
      const dirty = applyLiquidBrushStroke(doc.liquid, {
        x0: liquidPaintingRef.current.lastMx,
        y0: liquidPaintingRef.current.lastMy,
        x1: mx,
        y1: my,
        radiusMaskPx,
        liquidType: liquidBrushRef.current.liquidType,
        hardness: liquidBrushRef.current.hardness,
        opacity: liquidBrushRef.current.opacity,
        mode: liquidPaintingRef.current.mode,
        placement: liquidPaintingRef.current.placement,
        wallSegmentsInMaskCoords: liquidPaintingRef.current.wallSegmentsInMaskCoords
      });
      liquidPaintingRef.current.lastMx = mx;
      liquidPaintingRef.current.lastMy = my;
      if (dirty) {
        liquidPaintingRef.current.dirty = true;
        redrawLiquidSurface(doc.liquid.animateInEditor ? liquidPhaseRef.current : 0);
      }
      redrawOverlay();
      return;
    }

    if (floorBrushPaintingRef.current) {
      const prev = {
        mx: floorBrushPaintingRef.current.lastMx,
        my: floorBrushPaintingRef.current.lastMy
      };
      const strokeMode = floorBrushPaintingRef.current.mode;
      const layerIdx = floorBrushPaintingRef.current.layerIndex;
      applyLiveFloorBrushAt(
        rawWorld.x,
        rawWorld.y,
        prev,
        strokeMode,
        layerIdx >= 0 ? layerIdx : undefined
      ).then((res) => {
        if (res && floorBrushPaintingRef.current) {
          floorBrushPaintingRef.current.lastMx = res.mx;
          floorBrushPaintingRef.current.lastMy = res.my;
          floorBrushPaintingRef.current.layerIndex = res.layerIndex;
          if (res.dirty) floorBrushPaintingRef.current.dirty = true;
        }
      });
      redrawOverlay();
      return;
    }

    if (floorTilePaintingRef.current) {
      const ppg = doc.pixelsPerGrid;
      const col = Math.floor(rawWorld.x / ppg);
      const row = Math.floor(rawWorld.y / ppg);
      const key = `${col},${row}`;
      if (key !== floorTilePaintingRef.current.lastKey) {
        floorTilePaintingRef.current.lastKey = key;
        const currentTiles = doc.floorTiles || [];
        const nextTiles =
          floorTilePaintingRef.current.mode === 'erase'
            ? eraseFloorTileAtCell(currentTiles, col, row)
            : patternSettingsRef.current.assetRef
            ? paintFloorTileAtCell(
                currentTiles,
                col,
                row,
                doc.cols,
                doc.rows,
                patternSettingsRef.current.assetRef,
                {
                  rotationDeg: patternSettingsRef.current.rotationDeg,
                  scale: patternSettingsRef.current.scale,
                  opacity: patternSettingsRef.current.opacity
                }
              )
            : currentTiles;
        onFloorTilesChange(nextTiles, false);
      }
      redrawOverlay();
      return;
    }

    if (roofDragRef.current) {
      const drag = roofDragRef.current;
      if (!drag.pushedUndo) {
        onBeforeMutate();
        drag.pushedUndo = true;
      }
      const dx = rawWorld.x - drag.startWorldX;
      const dy = rawWorld.y - drag.startWorldY;
      const nextRoofs = drag.initialRoofs.map((r) =>
        r.id === drag.roofId ? translateRoofZone(r, dx, dy) : r
      );
      onRoofsChange?.(nextRoofs, false);
      redrawOverlay();
      return;
    }

    if (lightDragRef.current) {
      const drag = lightDragRef.current;
      if (!drag.pushedUndo) {
        onBeforeMutate();
        drag.pushedUndo = true;
      }
      const pt = doc.snapToGrid ? resolveInteractivePoint(rawWorld) : rawWorld;
      const nextLights = setLightPosition(drag.initialLights, drag.lightId, pt.x, pt.y);
      onLightsChange(nextLights, false);
      redrawOverlay();
      return;
    }

    if (objectEraseDragRef.current) {
      const drag = objectEraseDragRef.current;
      const obs = objectBrushSettingsRef.current;
      const layer = getActiveObjectLayer();
      const radiusWorld = Math.max(
        obs.minSpacingPx * 0.45,
        (obs.brushRadiusCells ?? 2.5) * doc.pixelsPerGrid
      );
      const res = eraseObjectsInRadius(drag.liveObjects, rawWorld.x, rawWorld.y, radiusWorld, layer);
      if (res.removedCount > 0) {
        if (!drag.pushedUndo) {
          onBeforeMutate();
          drag.pushedUndo = true;
        }
        drag.liveObjects = res.objects;
        onObjectsChange(res.objects, false);
      }
      redrawOverlay();
      return;
    }

    if (objectStrokeRef.current) {
      const stroke = objectStrokeRef.current;
      const obs = objectBrushSettingsRef.current;
      const layer = getActiveObjectLayer();
      const created = advanceLiveObjectScatterStroke(
        stroke.scatterState,
        rawWorld,
        layer,
        obs,
        stroke.liveObjects,
        { dimensionsLookup: lookupObjectDimensions, pixelsPerGrid: doc.pixelsPerGrid }
      );
      if (created.length > 0) {
        stroke.liveObjects = [...stroke.liveObjects, ...created];
        onObjectsChange(stroke.liveObjects, false);
      }
      redrawOverlay();
      return;
    }

    if (objectPlaceDragRef.current) {
      const place = objectPlaceDragRef.current;
      const dist = Math.hypot(rawWorld.x - place.origin.x, rawWorld.y - place.origin.y);
      if (dist >= 12) {
        const angle = computePlaceRotationAngle(
          place.origin,
          rawWorld,
          shiftRef.current ? Math.PI / 12 : 0
        );
        place.liveObjects = setObjectRotation(place.liveObjects, place.objectId, angle);
        onObjectsChange(place.liveObjects, false);
      }
      redrawOverlay();
      return;
    }

    if (objectBoxSelectRef.current) {
      objectBoxSelectRef.current.x1 = rawWorld.x;
      objectBoxSelectRef.current.y1 = rawWorld.y;
      redrawOverlay();
      return;
    }

    if (objectDragRef.current) {
      const drag = objectDragRef.current;
      if (!drag.pushedUndo) {
        onBeforeMutate();
        drag.pushedUndo = true;
      }
      if (drag.mode === 'move') {
        const dx = rawWorld.x - drag.startWorldX;
        const dy = rawWorld.y - drag.startWorldY;
        const nextObjs = translateObjects(drag.initialObjects, drag.targetIds, dx, dy);
        onObjectsChange(nextObjs, false);
      } else if (drag.mode === 'rotate') {
        const cx = drag.centerX ?? drag.startWorldX;
        const cy = drag.centerY ?? drag.startWorldY;
        const curAngle = Math.atan2(rawWorld.y - cy, rawWorld.x - cx);
        const startAngle = drag.startAngleRad ?? -Math.PI / 2;
        let deltaAngle = curAngle - startAngle;
        if (e.shiftKey || shiftRef.current) {
          deltaAngle = snapAngleToStepRad(deltaAngle, 15);
        }
        const nextObjs = rotateObjectsAroundCenter(drag.initialObjects, drag.targetIds, deltaAngle);
        onObjectsChange(nextObjs, false);
      } else if (drag.mode === 'scale') {
        const cx = drag.centerX ?? drag.startWorldX;
        const cy = drag.centerY ?? drag.startWorldY;
        const keepAspect = Boolean(e.shiftKey || shiftRef.current);
        let factorX: number;
        let factorY: number;

        if (keepAspect) {
          const curDist = Math.max(8, Math.hypot(rawWorld.x - cx, rawWorld.y - cy));
          const ratio = curDist / Math.max(12, drag.initialDist || 64);
          factorX = ratio;
          factorY = ratio;
        } else if (drag.singleId) {
          const base = drag.initialObjects.find((o) => o.id === drag.singleId);
          const rot = base?.rotationRad || 0;
          const cos = Math.cos(-rot);
          const sin = Math.sin(-rot);
          const dx = rawWorld.x - cx;
          const dy = rawWorld.y - cy;
          const localX = Math.abs(dx * cos - dy * sin);
          const localY = Math.abs(dx * sin + dy * cos);
          factorX = localX / Math.max(12, drag.initialHalfW || 64);
          factorY = localY / Math.max(12, drag.initialHalfH || 64);
        } else {
          factorX = Math.abs(rawWorld.x - cx) / Math.max(12, drag.initialHalfW || 64);
          factorY = Math.abs(rawWorld.y - cy) / Math.max(12, drag.initialHalfH || 64);
        }

        const nextObjs = scaleObjectsFromSnapshot(
          drag.initialObjects,
          drag.targetIds,
          factorX,
          factorY,
          keepAspect
        );
        onObjectsChange(nextObjs, false);
      }
      redrawOverlay();
      return;
    }

    if (paintingRef.current) {
      const prev = { mx: paintingRef.current.lastMx, my: paintingRef.current.lastMy };
      const strokeMode = paintingRef.current.mode;
      applyLiveBrushAt(rawWorld.x, rawWorld.y, prev, strokeMode).then((res) => {
        if (res && paintingRef.current) {
          paintingRef.current.lastMx = res.mx;
          paintingRef.current.lastMy = res.my;
          if (res.dirty) paintingRef.current.dirty = true;
        }
      });
      redrawOverlay();
      return;
    }

    if (cavePaintingRef.current && doc.caves) {
      const { mx, my } = worldToCaveMaskCoords(
        rawWorld.x,
        rawWorld.y,
        doc.cols,
        doc.rows,
        doc.pixelsPerGrid,
        doc.caves
      );
      const maskPerCell = doc.caves.maskWidth / Math.max(1, doc.cols);
      const radiusMaskPx = Math.max(1.5, (caveSettingsRef.current.sizeCells * maskPerCell) / 2);
      const changed = applyCaveBrushStroke(doc.caves, {
        x0: cavePaintingRef.current.lastMx,
        y0: cavePaintingRef.current.lastMy,
        x1: mx,
        y1: my,
        radiusMaskPx,
        mode: cavePaintingRef.current.mode
      });
      cavePaintingRef.current.lastMx = mx;
      cavePaintingRef.current.lastMy = my;
      if (changed) {
        cavePaintingRef.current.dirty = true;
        rebuildCaveContoursAndSolids(doc.caves, doc.cols, doc.rows, doc.pixelsPerGrid);
        onCaveMutated();
      }
      redrawOverlay();
      return;
    }

    if (rectDraftRef.current) {
      rectDraftRef.current.x1 = snappedWorld.x;
      rectDraftRef.current.y1 = snappedWorld.y;
      redrawOverlay();
      return;
    }

    if (portalDragRef.current) {
      const drag = portalDragRef.current;
      setNoWallHint(null);
      if (drag.mode === 'resize_endpoint' && drag.endpointIndex !== undefined) {
        if (!drag.pushedUndo) {
          onBeforeMutate();
          drag.pushedUndo = true;
        }
        const resized = resizePortalByEndpointDrag({
          portal: drag.initialPortal,
          endpointIndex: drag.endpointIndex,
          targetWorld: rawWorld,
          walls: doc.walls || [],
          pixelsPerGrid: doc.pixelsPerGrid,
          snapToHalfCell: true
        });
        const nextPortals = (doc.portals || []).map((p) =>
          p.id === drag.portalId ? resized : p
        );
        onPortalsChange(nextPortals, false);
        redrawOverlay();
        return;
      }
      if (isFreestandingPortal(drag.initialPortal)) {
        const freePt = resolveInteractivePoint(rawWorld);
        if (!drag.pushedUndo) {
          onBeforeMutate();
          drag.pushedUndo = true;
        }
        const nextPortals = (doc.portals || []).map((p) =>
          p.id === drag.portalId ? updatePortalProperties(p, { x: freePt.x, y: freePt.y }) : p
        );
        onPortalsChange(nextPortals, false);
        redrawOverlay();
        return;
      }
      const snap = snapPortalToNearestWall(
        doc.walls || [],
        rawWorld.x,
        rawWorld.y,
        drag.initialPortal.widthPx,
        280
      );
      if (snap) {
        if (!drag.pushedUndo) {
          onBeforeMutate();
          drag.pushedUndo = true;
        }
        const nextPortals = (doc.portals || []).map((p) =>
          p.id === drag.portalId
            ? {
                ...p,
                wallId: snap.wallId,
                x: snap.x,
                y: snap.y,
                angleRad: snap.angleRad,
                wallArcPos: snap.wallArcPos,
                bounds: snap.bounds
              }
            : p
        );
        onPortalsChange(nextPortals, false);
      }
      return;
    }

    if (shapeDragRef.current) {
      const drag = shapeDragRef.current;
      if (!drag.pushedUndo) {
        onBeforeMutate();
        drag.pushedUndo = true;
      }

      if (drag.shapeType === 'wall') {
        const initWall = drag.initialShape as EditorWallShape;
        const nextWalls = (doc.walls || []).map((w) => {
          if (w.id !== drag.shapeId) return w;
          if (drag.mode === 'move') {
            return translateEditorWall(
              initWall,
              rawWorld.x - drag.startWorldX,
              rawWorld.y - drag.startWorldY
            );
          }
          if (drag.mode === 'vertex') {
            const prevV = drag.index > 0 ? initWall.points[drag.index - 1] : null;
            const pt = resolveInteractivePoint(rawWorld, prevV, initWall.id);
            return updateEditorWallPoint(initWall, drag.index, pt.x, pt.y);
          }
          if (drag.mode === 'midpoint') {
            return {
              ...initWall,
              segmentCurves: curveSegmentThroughMidpoint(
                initWall.points,
                drag.index,
                initWall.closed,
                rawWorld,
                initWall.segmentCurves
              )
            };
          }
          return {
            ...initWall,
            segmentCurves: updateSegmentCurveHandle(initWall.segmentCurves, drag.index, rawWorld)
          };
        });
        onWallsChange(nextWalls, false);
        return;
      }

      if (drag.shapeType === 'pattern') {
        const initPat = drag.initialShape as FloorPatternShape;
        const nextPatterns = doc.floorPatterns.map((p) => {
          if (p.id !== drag.shapeId) return p;
          if (drag.mode === 'move') {
            return translateFloorPattern(
              initPat,
              rawWorld.x - drag.startWorldX,
              rawWorld.y - drag.startWorldY
            );
          }
          if (drag.mode === 'vertex') {
            const pt = resolveInteractivePoint(rawWorld, null, initPat.id);
            return updateFloorPatternVertex(initPat, drag.index, pt.x, pt.y);
          }
          if (drag.mode === 'midpoint') {
            return {
              ...initPat,
              kind: 'polygon' as const,
              segmentCurves: curveSegmentThroughMidpoint(
                initPat.points,
                drag.index,
                true,
                rawWorld,
                initPat.segmentCurves
              )
            };
          }
          return {
            ...initPat,
            kind: 'polygon' as const,
            segmentCurves: updateSegmentCurveHandle(initPat.segmentCurves, drag.index, rawWorld)
          };
        });
        onFloorPatternsChange(nextPatterns, false);
        return;
      }

      if (drag.shapeType === 'path') {
        const initPath = drag.initialShape as EditorPathShape;
        const nextPaths = (doc.paths || []).map((p) => {
          if (p.id !== drag.shapeId) return p;
          if (drag.mode === 'move') {
            return translateEditorPath(
              initPath,
              rawWorld.x - drag.startWorldX,
              rawWorld.y - drag.startWorldY
            );
          }
          if (drag.mode === 'vertex') {
            const pt = resolveInteractivePoint(rawWorld, null, initPath.id);
            return updateEditorPathPoint(initPath, drag.index, pt.x, pt.y);
          }
          if (drag.mode === 'midpoint') {
            return {
              ...initPath,
              segmentCurves: curveSegmentThroughMidpoint(
                initPath.points,
                drag.index,
                initPath.closed,
                rawWorld,
                initPath.segmentCurves
              )
            };
          }
          return {
            ...initPath,
            segmentCurves: updateSegmentCurveHandle(initPath.segmentCurves, drag.index, rawWorld)
          };
        });
        onPathsChange(nextPaths, false);
        return;
      }
    }

    if (pathFreehandRef.current) {
      const prev = pathFreehandRef.current[pathFreehandRef.current.length - 1];
      if (!prev || Math.hypot(rawWorld.x - prev.x, rawWorld.y - prev.y) >= 10) {
        pathFreehandRef.current.push(rawWorld);
        redrawLivePathPreview();
        redrawOverlay();
      }
      return;
    }

    if (tool === 'portal_place') {
      const handleHitRadius = Math.max(18, 18 / Math.max(0.05, cameraRef.current.zoom));
      const hoveringEndpoint = findPortalEndpointHandleAt(
        doc.portals || [],
        rawWorld.x,
        rawWorld.y,
        handleHitRadius,
        selectedPortalIdRef.current
      );
      if (hoveringEndpoint) {
        portalHoverPreviewRef.current = null;
        setNoWallHint(null);
      } else {
        const ps = portalSettingsRef.current;
        const effectiveWidthPx = resolvePortalWidthPxFromCells(doc.pixelsPerGrid, ps.widthCells);
        const preview = resolvePortalPlacementPreview({
          walls: doc.walls || [],
          rawWorld,
          snappedWorld: ps.freestanding ? resolveInteractivePoint(rawWorld) : rawWorld,
          widthPx: effectiveWidthPx,
          freestanding: ps.freestanding,
          freestandingAngleRad: ((ps.angleDeg || 0) * Math.PI) / 180,
          maxSnapDistancePx: 240
        });
        portalHoverPreviewRef.current = preview;

        if (preview.mode === 'no_wall_nearby') {
          const rect = wrapperRef.current?.getBoundingClientRect();
          if (rect) {
            setNoWallHint((prev) => {
              if (prev?.pinned) return prev;
              return {
                x: Math.max(12, Math.min(rect.width - 290, e.clientX - rect.left + 18)),
                y: Math.max(48, Math.min(rect.height - 120, e.clientY - rect.top + 18)),
                pinned: false
              };
            });
          }
        } else {
          setNoWallHint(null);
        }
      }
    } else {
      portalHoverPreviewRef.current = null;
    }

    if (pathPointsDraftRef.current.length > 0) {
      redrawLivePathPreview();
    }

    redrawOverlay();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (panDragRef.current) {
      panDragRef.current = null;
      setIsPanning(false);
      return;
    }

    if (liquidPaintingRef.current) {
      const hadDirty = liquidPaintingRef.current.dirty;
      liquidPaintingRef.current = null;
      if (hadDirty) onLiquidMutated();
      redrawOverlay();
      return;
    }

    if (floorBrushPaintingRef.current) {
      const hadDirty = floorBrushPaintingRef.current.dirty;
      floorBrushPaintingRef.current = null;
      if (hadDirty) onFloorBrushMutated();
      redrawOverlay();
      return;
    }

    if (floorTilePaintingRef.current) {
      floorTilePaintingRef.current = null;
      redrawOverlay();
      return;
    }

    if (roofDragRef.current) {
      roofDragRef.current = null;
      redrawOverlay();
      return;
    }

    if (universalDragRef.current) {
      const finished = universalDragRef.current;
      universalDragRef.current = null;
      if (finished.moved && finished.ref.kind === 'liquid') {
        const rawWorld = screenToWorld(e.clientX, e.clientY);
        const shifted = findLiquidBlobAtWorldPoint(mapDocRef.current, rawWorld.x, rawWorld.y);
        onSelectLiquidBlob?.(shifted?.id ?? null);
      }
      redrawOverlay();
      return;
    }

    if (lightDragRef.current) {
      lightDragRef.current = null;
      redrawOverlay();
      return;
    }

    if (objectEraseDragRef.current) {
      objectEraseDragRef.current = null;
      redrawOverlay();
      return;
    }

    if (objectStrokeRef.current) {
      objectStrokeRef.current = null;
      redrawOverlay();
      return;
    }

    if (objectPlaceDragRef.current) {
      objectPlaceDragRef.current = null;
      redrawOverlay();
      return;
    }

    if (objectBoxSelectRef.current) {
      const box = objectBoxSelectRef.current;
      objectBoxSelectRef.current = null;
      const boxLayerFilter =
        activeToolRef.current === 'universal_select' ? null : getActiveObjectLayer();
      const boxSpan = Math.hypot(box.x1 - box.x0, box.y1 - box.y0);
      if (boxSpan >= 6) {
        const ids = findObjectsInSelectionBox(
          mapDocRef.current.objects || [],
          box.x0,
          box.y0,
          box.x1,
          box.y1,
          boxLayerFilter
        );
        onSelectObjects(ids);
      } else if (activeToolRef.current === 'object_select') {
        onSelectObjects([]);
      }
      redrawOverlay();
      return;
    }

    if (objectDragRef.current) {
      objectDragRef.current = null;
      redrawOverlay();
      return;
    }

    if (paintingRef.current) {
      const hadDirty = paintingRef.current.dirty;
      paintingRef.current = null;
      if (hadDirty) onTerrainMutated();
      return;
    }

    if (cavePaintingRef.current) {
      const hadDirty = cavePaintingRef.current.dirty;
      cavePaintingRef.current = null;
      if (hadDirty && mapDocRef.current.caves) {
        rebuildCaveContoursAndSolids(
          mapDocRef.current.caves,
          mapDocRef.current.cols,
          mapDocRef.current.rows,
          mapDocRef.current.pixelsPerGrid
        );
        onCaveMutated();
      }
      return;
    }

    if (rectDraftRef.current) {
      const { x0, y0, x1, y1, target } = rectDraftRef.current;
      rectDraftRef.current = null;
      if (Math.abs(x1 - x0) >= 16 && Math.abs(y1 - y0) >= 16) {
        if (target === 'pattern' && patternSettingsRef.current.assetRef) {
          const newPat = createFloorPatternShape({
            kind: 'rectangle',
            points: createRectanglePoints(x0, y0, x1, y1),
            assetRef: patternSettingsRef.current.assetRef,
            rotationDeg: patternSettingsRef.current.rotationDeg,
            scale: patternSettingsRef.current.scale,
            softEdge: patternSettingsRef.current.softEdge,
            softEdgePx: patternSettingsRef.current.softEdgePx,
            opacity: patternSettingsRef.current.opacity,
            zIndex: mapDocRef.current.floorPatterns.length
          });
          onFloorPatternsChange([...mapDocRef.current.floorPatterns, newPat], true);
          onSelectPattern(newPat.id);
        } else if (target === 'wall') {
          const existing = mapDocRef.current.walls || [];
          const wallAssetRef = wallSettingsRef.current.assetRef ?? { folderId: '', relativePath: '' };
          const newWall = createEditorWallShape({
            points: createRectanglePoints(x0, y0, x1, y1),
            closed: true,
            assetRef: wallAssetRef,
            kind: wallSettingsRef.current.kind ?? 'wall',
            thicknessPx: wallSettingsRef.current.thicknessPx,
            castShadow: hasExpectedTextureAsset(wallAssetRef) ? wallSettingsRef.current.castShadow : false,
            opacity: wallSettingsRef.current.opacity,
            zIndex: existing.length
          });
          onWallsChange([...existing, newWall], true);
          onSelectWall(newWall.id, null);
        } else if (target === 'room') {
          const ps = patternSettingsRef.current;
          const ws = wallSettingsRef.current;
          const rs = roofSettingsRef.current;
          const built = createRoomFloorAndWalls({
            kind: 'rectangle',
            points: createRectanglePoints(x0, y0, x1, y1),
            floorAssetRef: ps.assetRef,
            wallAssetRef: ws.assetRef,
            wallKind: ws.kind ?? 'wall',
            isBaseImageMap: Boolean(mapDocRef.current.baseImage),
            createRoof: roomCreateRoofRef.current,
            roofAssetRef: rs.roofMaterial === 'texture' ? rs.assetRef : null,
            roofFillColor: rs.roofColor || rs.fillColor || '#8a4b36',
            roofStyle: rs.roofStyle ?? 'gable',
            roofMaterial: rs.roofMaterial ?? 'tiles',
            roofColor: rs.roofColor || rs.fillColor || '#8a4b36',
            roofRotationDeg: rs.rotationDeg,
            roofScale: rs.scale,
            roofOpacity: rs.opacity,
            roofCastShadow: rs.castShadow,
            existingRoofsCount: (mapDocRef.current.roofs || []).length,
            floorRotationDeg: ps.rotationDeg,
            floorScale: ps.scale,
            floorSoftEdge: ps.softEdge,
            floorSoftEdgePx: ps.softEdgePx,
            floorOpacity: ps.opacity,
            wallThicknessPx: ws.thicknessPx,
            wallCastShadow: ws.castShadow,
            wallOpacity: ws.opacity,
            existingPatternsCount: mapDocRef.current.floorPatterns.length,
            existingWallsCount: (mapDocRef.current.walls || []).length
          });
          if (built) {
            onCreateRoom?.(built.floorPattern, built.wall, built.roof);
            onSelectWall(built.wall.id, null);
          }
        } else if (target === 'roof') {
          const rs = roofSettingsRef.current;
          const useTex = rs.roofMaterial === 'texture' && hasExpectedTextureAsset(rs.assetRef);
          const created = createPolygonRoofZone({
            points: createRectanglePoints(x0, y0, x1, y1),
            assetRef: useTex && rs.assetRef ? rs.assetRef : { folderId: '', relativePath: '' },
            fillColor: useTex ? undefined : rs.roofColor || rs.fillColor || '#8a4b36',
            roofStyle: rs.roofStyle ?? 'gable',
            roofMaterial: rs.roofMaterial ?? 'tiles',
            roofColor: rs.roofColor || rs.fillColor || '#8a4b36',
            rotationDeg: rs.rotationDeg,
            scale: rs.scale,
            opacity: rs.opacity,
            castShadow: rs.castShadow,
            zIndex: (mapDocRef.current.roofs || []).length
          });
          if (created) {
            onRoofsChange?.([...(mapDocRef.current.roofs || []), created], true);
            onSelectRoof?.(created.id);
          }
        } else if (target === 'calibrate') {
          setCalibRect({ x0, y0, x1, y1 });
        }
      }
      redrawOverlay();
      return;
    }

    if (pathFreehandRef.current) {
      const raw = pathFreehandRef.current;
      pathFreehandRef.current = null;
      redrawLivePathPreview();
      const ps = pathSettingsRef.current;
      const simplified = simplifyFreehandPathPoints(
        raw,
        Math.max(24, mapDocRef.current.pixelsPerGrid * 0.16),
        16
      );
      if (ps.assetRef && simplified.length >= 2) {
        const cachedTex = localEditorTextureLoader.getCachedTextureSync(ps.assetRef, 'path');
        const existing = mapDocRef.current.paths || [];
        const newPath = createEditorPathShape({
          points: simplified,
          assetRef: ps.assetRef,
          widthPx: ps.widthPx || cachedTex?.height || DEFAULT_PATH_WIDTH_PX,
          scale: ps.scale,
          flipSide: ps.flipSide,
          closed: ps.closed,
          opacity: ps.opacity,
          zIndex: existing.length
        });
        onPathsChange([...existing, newPath], true);
        onSelectPath(newPath.id);
      }
      redrawOverlay();
      return;
    }

    if (portalDragRef.current) {
      portalDragRef.current = null;
      return;
    }

    if (shapeDragRef.current) {
      shapeDragRef.current = null;
    }
  };

  // Doble clic: cerrar trazo punto a punto O añadir punto en un tramo de la forma seleccionada
  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const tool = activeToolRef.current;
    const doc = mapDocRef.current;

    if (tool === 'pattern_poly' && polyDraftRef.current.length >= 3 && patternSettingsRef.current.assetRef) {
      const pts = [...polyDraftRef.current];
      if (pts.length >= 4 && Math.hypot(pts[pts.length - 1].x - pts[pts.length - 2].x, pts[pts.length - 1].y - pts[pts.length - 2].y) < 12) {
        pts.pop();
      }
      const newPat = createFloorPatternShape({
        kind: 'polygon',
        points: pts,
        assetRef: patternSettingsRef.current.assetRef,
        rotationDeg: patternSettingsRef.current.rotationDeg,
        scale: patternSettingsRef.current.scale,
        softEdge: patternSettingsRef.current.softEdge,
        softEdgePx: patternSettingsRef.current.softEdgePx,
        opacity: patternSettingsRef.current.opacity,
        zIndex: doc.floorPatterns.length
      });
      polyDraftRef.current = [];
      onFloorPatternsChange([...doc.floorPatterns, newPat], true);
      onSelectPattern(newPat.id);
      redrawOverlay();
      return;
    }

    if (tool === 'roof_poly' && roofPolyDraftRef.current.length >= 3) {
      const pts = [...roofPolyDraftRef.current];
      if (
        pts.length >= 4 &&
        Math.hypot(pts[pts.length - 1].x - pts[pts.length - 2].x, pts[pts.length - 1].y - pts[pts.length - 2].y) < 12
      ) {
        pts.pop();
      }
      const rs = roofSettingsRef.current;
      const useTex = rs.roofMaterial === 'texture' && hasExpectedTextureAsset(rs.assetRef);
      const created = createPolygonRoofZone({
        points: pts,
        assetRef: useTex && rs.assetRef ? rs.assetRef : { folderId: '', relativePath: '' },
        fillColor: useTex ? undefined : rs.roofColor || rs.fillColor || '#8a4b36',
        roofStyle: rs.roofStyle ?? 'gable',
        roofMaterial: rs.roofMaterial ?? 'tiles',
        roofColor: rs.roofColor || rs.fillColor || '#8a4b36',
        rotationDeg: rs.rotationDeg,
        scale: rs.scale,
        opacity: rs.opacity,
        castShadow: rs.castShadow,
        zIndex: (doc.roofs || []).length
      });
      roofPolyDraftRef.current = [];
      if (created) {
        onRoofsChange?.([...(doc.roofs || []), created], true);
        onSelectRoof?.(created.id);
      }
      redrawOverlay();
      return;
    }

    if (tool === 'room_poly' && roomPolyDraftRef.current.length >= 3) {
      const pts = [...roomPolyDraftRef.current];
      if (
        pts.length >= 4 &&
        Math.hypot(pts[pts.length - 1].x - pts[pts.length - 2].x, pts[pts.length - 1].y - pts[pts.length - 2].y) < 12
      ) {
        pts.pop();
      }
      const ps = patternSettingsRef.current;
      const ws = wallSettingsRef.current;
      const rs = roofSettingsRef.current;
      const built = createRoomFloorAndWalls({
        kind: 'polygon',
        points: pts,
        floorAssetRef: ps.assetRef,
        wallAssetRef: ws.assetRef,
        wallKind: ws.kind ?? 'wall',
        isBaseImageMap: Boolean(doc.baseImage),
        createRoof: roomCreateRoofRef.current,
        roofAssetRef: rs.roofMaterial === 'texture' ? rs.assetRef : null,
        roofFillColor: rs.roofColor || rs.fillColor || '#8a4b36',
        roofStyle: rs.roofStyle ?? 'gable',
        roofMaterial: rs.roofMaterial ?? 'tiles',
        roofColor: rs.roofColor || rs.fillColor || '#8a4b36',
        roofRotationDeg: rs.rotationDeg,
        roofScale: rs.scale,
        roofOpacity: rs.opacity,
        roofCastShadow: rs.castShadow,
        existingRoofsCount: (doc.roofs || []).length,
        floorRotationDeg: ps.rotationDeg,
        floorScale: ps.scale,
        floorSoftEdge: ps.softEdge,
        floorSoftEdgePx: ps.softEdgePx,
        floorOpacity: ps.opacity,
        wallThicknessPx: ws.thicknessPx,
        wallCastShadow: ws.castShadow,
        wallOpacity: ws.opacity,
        existingPatternsCount: doc.floorPatterns.length,
        existingWallsCount: (doc.walls || []).length
      });
      roomPolyDraftRef.current = [];
      if (built) {
        onCreateRoom?.(built.floorPattern, built.wall, built.roof);
        onSelectWall(built.wall.id, null);
      }
      redrawOverlay();
      return;
    }

    if (tool === 'wall_draw' && wallDraftRef.current.length >= 2) {
      const pts = [...wallDraftRef.current];
      if (pts.length >= 3 && Math.hypot(pts[pts.length - 1].x - pts[pts.length - 2].x, pts[pts.length - 1].y - pts[pts.length - 2].y) < 12) {
        pts.pop();
      }
      const existing = doc.walls || [];
      const wallAssetRef = wallSettingsRef.current.assetRef ?? { folderId: '', relativePath: '' };
      const newWall = createEditorWallShape({
        points: pts,
        closed: false,
        assetRef: wallAssetRef,
        kind: wallSettingsRef.current.kind ?? 'wall',
        thicknessPx: wallSettingsRef.current.thicknessPx,
        castShadow: hasExpectedTextureAsset(wallAssetRef) ? wallSettingsRef.current.castShadow : false,
        opacity: wallSettingsRef.current.opacity,
        zIndex: existing.length
      });
      wallDraftRef.current = [];
      onWallsChange([...existing, newWall], true);
      onSelectWall(newWall.id, null);
      redrawOverlay();
      return;
    }

    if (tool === 'path_points' && pathPointsDraftRef.current.length >= 2 && pathSettingsRef.current.assetRef) {
      const ps = pathSettingsRef.current;
      const pathAssetRef = ps.assetRef;
      if (!pathAssetRef) return;
      const pts = [...pathPointsDraftRef.current];
      if (pts.length >= 3 && Math.hypot(pts[pts.length - 1].x - pts[pts.length - 2].x, pts[pts.length - 1].y - pts[pts.length - 2].y) < 12) {
        pts.pop();
      }
      const cachedTex = localEditorTextureLoader.getCachedTextureSync(pathAssetRef, 'path');
      const existing = doc.paths || [];
      const newPath = createEditorPathShape({
        points: pts,
        assetRef: pathAssetRef,
        widthPx: ps.widthPx || cachedTex?.height || DEFAULT_PATH_WIDTH_PX,
        scale: ps.scale,
        flipSide: ps.flipSide,
        closed: ps.closed,
        opacity: ps.opacity,
        zIndex: existing.length
      });
      pathPointsDraftRef.current = [];
      redrawLivePathPreview();
      onPathsChange([...existing, newPath], true);
      onSelectPath(newPath.id);
      redrawOverlay();
      return;
    }

    // Añadir punto con doble clic sobre un tramo de la forma seleccionada
    const world = screenToWorld(e.clientX, e.clientY);
    const maxDist = Math.max(24, 22 / Math.max(0.05, cameraRef.current.zoom));

    if (tool === 'wall_select' && selectedWallIdRef.current) {
      const w = (doc.walls || []).find((x) => x.id === selectedWallIdRef.current);
      if (w) {
        const hit = findClosestShapeSegment(w.points, w.closed, w.segmentCurves, world.x, world.y, maxDist);
        if (hit) {
          const updated = insertPointOnShapeSegment(w, hit.segIndex, hit.point, hit.t);
          onWallsChange((doc.walls || []).map((x) => (x.id === w.id ? updated : x)), true);
          onSelectWall(w.id, hit.segIndex + 1);
        }
      }
      return;
    }

    if (
      (tool === 'path_select' || tool === 'universal_select') &&
      selectedPathIdRef.current
    ) {
      const p = (doc.paths || []).find((x) => x.id === selectedPathIdRef.current);
      if (p) {
        const hit = findClosestShapeSegment(p.points, p.closed, p.segmentCurves, world.x, world.y, maxDist);
        if (hit) {
          const updated = insertPointOnShapeSegment(p, hit.segIndex, hit.point, hit.t);
          selectedPathVertexRef.current = hit.segIndex + 1;
          onPathsChange((doc.paths || []).map((x) => (x.id === p.id ? updated : x)), true);
        }
      }
      return;
    }

    if (tool === 'pattern_select' && selectedPatternIdRef.current) {
      const pat = doc.floorPatterns.find((x) => x.id === selectedPatternIdRef.current);
      if (pat) {
        const hit = findClosestShapeSegment(pat.points, true, pat.segmentCurves, world.x, world.y, maxDist);
        if (hit) {
          const updated = insertPointOnShapeSegment({ ...pat, closed: true }, hit.segIndex, hit.point, hit.t);
          const cleanPat: FloorPatternShape = {
            ...pat,
            kind: 'polygon',
            points: updated.points,
            segmentCurves: updated.segmentCurves
          };
          onFloorPatternsChange(doc.floorPatterns.map((x) => (x.id === pat.id ? cleanPat : x)), true);
        }
      }
    }
  };

  const adjustZoomBy = (factor: number) => {
    const metrics = getLiveCanvasProjectionMetrics();
    if (!metrics) return;
    const vw = metrics.rendererSize?.width || metrics.rect.width;
    const vh = metrics.rendererSize?.height || metrics.rect.height;
    const cx = vw / 2;
    const cy = vh / 2;
    const oldZoom = cameraRef.current.zoom;
    const newZoom = Math.max(0.05, Math.min(2.5, oldZoom * factor));
    const wx = (cx - cameraRef.current.x) / oldZoom;
    const wy = (cy - cameraRef.current.y) / oldZoom;
    cameraRef.current.zoom = newZoom;
    cameraRef.current.x = cx - wx * newZoom;
    cameraRef.current.y = cy - wy * newZoom;
    applyCameraTransform();
    redrawLineOfSightOverlay();
    redrawOverlay();
  };

  const cursorClass = isPanning
    ? 'cursor-grabbing'
    : spacePressed
    ? 'cursor-grab active:cursor-grabbing'
    : activeTool === 'floor_tile_brush'
    ? 'cursor-cell'
    : activeTool === 'terrain_brush' ||
      activeTool === 'terrain_erase' ||
      activeTool === 'liquid_brush' ||
      activeTool === 'floor_brush' ||
      activeTool === 'cave_brush' ||
      activeTool === 'cave_erase' ||
      activeTool === 'pattern_rect' ||
      activeTool === 'pattern_poly' ||
      activeTool === 'path_draw' ||
      activeTool === 'path_points' ||
      activeTool === 'wall_draw' ||
      activeTool === 'wall_rect' ||
      activeTool === 'room_rect' ||
      activeTool === 'room_poly' ||
      activeTool === 'portal_place' ||
      activeTool === 'object_brush' ||
      activeTool === 'object_place' ||
      activeTool === 'light_place' ||
      activeTool === 'roof_rect' ||
      activeTool === 'roof_poly' ||
      activeTool === 'roof_object_place' ||
      activeTool === 'image_calibrate' ||
      activeTool === 'wall_wand'
    ? 'cursor-crosshair'
    : activeTool === 'terrain_eyedropper' || activeTool === 'terrain_fill'
    ? 'cursor-copy'
    : activeTool.endsWith('_select')
    ? 'cursor-pointer'
    : 'cursor-default';

  return (
    <div
      ref={(node) => {
        wrapperRef.current = node;
        if (canvasWrapperRef) {
          canvasWrapperRef.current = node;
        }
      }}
      style={{ overflowX: 'clip', overscrollBehavior: 'none', touchAction: 'none' }}
      className={`flex-1 min-w-0 h-full relative z-0 isolate overflow-hidden ${
        mapDoc.voidBackground ? 'bg-[#05070d]' : 'bg-slate-950'
      } select-none ${cursorClass}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={() => {
        hoverWorldRef.current = null;
        snapIndicatorRef.current = null;
        portalHoverPreviewRef.current = null;
        setNoWallHint((prev) => (prev?.pinned ? prev : null));
        redrawOverlay();
      }}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
      onAuxClick={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
    >
      <div
        ref={hostRef}
        aria-label="Lienzo PixiJS del editor de mapas"
        className="relative w-full h-full min-w-0 overflow-hidden"
      />

      {/* Info discreta superior */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 pointer-events-none px-3 py-1 rounded-full bg-slate-900/85 border border-slate-700/80 text-[11px] text-slate-300 shadow whitespace-nowrap max-w-[92%] truncate">
        {mapDoc.cols}×{mapDoc.rows} casillas · {mapDoc.pixelsPerGrid} px/casilla · V seleccionar · S imán · F encajar · L visión
      </div>

      {/* Aviso discreto si la página ya estaba ampliada en el visualViewport */}
      {pageZoomedWarning && (
        <div
          role="status"
          className="absolute top-11 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-lg bg-amber-950/95 border border-amber-500/70 text-[11px] text-amber-100 shadow-lg flex items-center gap-2 max-w-[92%]"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>{PAGE_ZOOMED_NOTICE_TEXT}</span>
        </div>
      )}

      {/* Aviso junto al cursor cuando intentas colocar una puerta sin ninguna pared cerca */}
      {activeTool === 'portal_place' && !portalSettings.freestanding && noWallHint && (
        <div
          role="status"
          aria-label="Aviso de puertas sin paredes"
          style={{ left: `${noWallHint.x}px`, top: `${noWallHint.y}px` }}
          onPointerDown={(e) => e.stopPropagation()}
          className={`absolute z-25 max-w-[276px] rounded-xl bg-slate-950/95 border border-cyan-500/75 px-3 py-2.5 shadow-2xl text-xs text-slate-100 space-y-2 ${
            noWallHint.pinned ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <p className="text-[11px] leading-snug text-slate-100 font-medium">
              {NO_WALL_FOR_PORTAL_MESSAGE}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 pointer-events-auto">
            {onSelectTool && (
              <button
                type="button"
                onClick={() => {
                  setNoWallHint(null);
                  onSelectTool('wall_draw');
                }}
                className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold cursor-pointer shadow-sm"
              >
                Ir a Paredes
              </button>
            )}
            {onChangePortalSettings && (
              <button
                type="button"
                onClick={() => {
                  setNoWallHint(null);
                  onChangePortalSettings({ freestanding: true });
                }}
                className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-600 text-cyan-200 text-[10px] font-semibold cursor-pointer"
              >
                Puerta suelta
              </button>
            )}
          </div>
        </div>
      )}

      {/* Aviso grande y claro sobre el lienzo cuando caducó el permiso de alguna carpeta local */}
      {blockedFolders.length > 0 && (
        <div
          role="alert"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute inset-x-6 top-1/2 -translate-y-1/2 mx-auto max-w-lg z-30 rounded-xl bg-slate-950/95 border-2 border-amber-500/85 p-5 shadow-2xl text-slate-100 space-y-3"
        >
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-amber-500/20 border border-amber-500/50 text-amber-300 shrink-0">
              <FolderKey className="w-6 h-6" />
            </div>
            <div className="space-y-1 min-w-0">
              <h3 className="text-sm font-bold text-amber-200">
                Permiso de carpeta local necesario
              </h3>
              {blockedFolders.length === 1 ? (
                <p className="text-xs text-slate-200 leading-relaxed">
                  No tengo permiso para leer la carpeta «<strong>{blockedFolders[0].name}</strong>». Pulsa{' '}
                  <strong>Reconectar</strong> para recargar todas las texturas del mapa al instante.
                </p>
              ) : (
                <p className="text-xs text-slate-200 leading-relaxed">
                  No tengo permiso para leer {blockedFolders.length} carpetas usadas en este mapa. Pulsa{' '}
                  <strong>Reconectar</strong> en cada una para recargar las texturas.
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {blockedFolders.map((folder) => (
              <button
                key={folder.id}
                type="button"
                onClick={() => onReconnectFolder(folder.id)}
                className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5 shadow cursor-pointer transition-colors"
              >
                <FolderKey className="w-4 h-4 shrink-0" />
                <span>
                  {blockedFolders.length === 1
                    ? 'Reconectar'
                    : `Reconectar «${folder.name}»`}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Aviso de archivo de textura concreto faltante (carpeta conectada, archivo movido/borrado) */}
      {blockedFolders.length === 0 && missingTextureFiles.length > 0 && (
        <div
          role="alert"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-12 left-1/2 -translate-x-1/2 z-25 max-w-md w-[90%] rounded-lg bg-rose-950/95 border border-rose-500/80 px-3.5 py-2.5 shadow-xl text-rose-100 text-xs flex items-start justify-between gap-2"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <div className="font-bold">
                {missingTextureFiles.length === 1
                  ? `No se pudo leer la textura «${missingTextureFiles[0].fileName}»`
                  : `No se pudieron leer ${missingTextureFiles.length} texturas`}
              </div>
              <div className="text-[11px] text-rose-200/90 break-words">
                {missingTextureFiles.length === 1
                  ? `Comprueba si el archivo fue movido o borrado en «${missingTextureFiles[0].folderName}».`
                  : missingTextureFiles
                      .slice(0, 4)
                      .map((f) => `«${f.fileName}»`)
                      .join(', ') +
                    (missingTextureFiles.length > 4
                      ? ` y ${missingTextureFiles.length - 4} más.`
                      : '.')}
              </div>
            </div>
          </div>
          {onDismissMissingFiles && (
            <button
              type="button"
              onClick={onDismissMissingFiles}
              aria-label="Cerrar aviso de texturas faltantes"
              className="p-1 rounded hover:bg-rose-900 text-rose-300 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Leyenda cuando "Líneas de visión" está activo */}
      {mapDoc.showLineOfSight && (
        <div className="absolute top-12 left-1/2 -translate-x-1/2 pointer-events-none px-3 py-1 rounded-full bg-slate-950/90 border border-rose-500/60 text-[10px] text-slate-200 flex items-center gap-3 shadow-lg">
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block" /> Sólido
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-500 inline-block" /> Puertas
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-green-400 inline-block" /> Ventanas
          </span>
        </div>
      )}

      {/* Panel flotante de Capas (ojos de visibilidad) + Lista de elementos agrupados por capa */}
      {layersPanelOpen && onToggleLayerVisibility && (
        <div
          role="region"
          aria-label="Panel de capas"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-12 left-3 z-25 w-64 rounded-xl bg-slate-950/95 border border-slate-700 shadow-2xl p-2.5 text-slate-100 space-y-2"
        >
          <div className="flex items-center justify-between gap-1 pb-1.5 border-b border-slate-800">
            <div className="grid grid-cols-2 gap-1 flex-1 bg-slate-900 p-0.5 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  hoveredElementRef.current = null;
                  setLayersPanelTab('layers');
                  redrawOverlay();
                }}
                className={`py-1 px-2 rounded-md text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                  layersPanelTab === 'layers'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Layers className="w-3 h-3" />
                <span>Capas</span>
              </button>
              <button
                type="button"
                onClick={() => setLayersPanelTab('elements')}
                className={`py-1 px-2 rounded-md text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                  layersPanelTab === 'elements'
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <span>Elementos</span>
              </button>
            </div>
            {onToggleLayersPanel && (
              <button
                type="button"
                onClick={() => {
                  hoveredElementRef.current = null;
                  onToggleLayersPanel();
                  redrawOverlay();
                }}
                aria-label="Cerrar panel de capas"
                className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {layersPanelTab === 'elements' ? (
            <EditorElementsListPanel
              mapDoc={mapDoc}
              selectedRef={currentUniversalSelection}
              onHoverElement={(ref) => {
                hoveredElementRef.current = ref;
                redrawOverlay();
              }}
              onSelectAndCenterElement={(item: EditorElementListItem) => {
                selectUniversalRef(item.ref);
                centerCameraOnWorldPoint(item.bounds.centerX, item.bounds.centerY);
              }}
              onDeleteElement={(ref) => {
                onDeleteUniversalElement?.(ref);
              }}
              onClearGroup={(group) => {
                onClearElementGroup?.(group);
              }}
            />
          ) : (
          <div className="space-y-1">
            {getEditorLayersForMap(Boolean(mapDoc.baseImage)).map((layerDef) => {
              const visible = layerVisibility[layerDef.key] !== false;
              return (
                <div
                  key={layerDef.key}
                  className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border text-[11px] ${
                    visible
                      ? 'bg-slate-900/90 border-slate-800 text-slate-100'
                      : 'bg-slate-950/60 border-slate-900 text-slate-500'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => onToggleLayerVisibility(layerDef.key)}
                      aria-pressed={visible}
                      aria-label={`${visible ? 'Ocultar' : 'Mostrar'} capa ${layerDef.label}`}
                      title={layerDef.description}
                      className={`p-1 rounded cursor-pointer transition-colors ${
                        visible
                          ? 'bg-sky-600/25 text-sky-300 hover:bg-sky-600/40'
                          : 'bg-slate-800/80 text-slate-500 hover:text-slate-200'
                      }`}
                    >
                      {visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>
                    <span className="font-semibold truncate">{layerDef.label}</span>
                  </div>
                  {layerDef.key === 'roofs' && onActivateRoofLayer && (
                    <button
                      type="button"
                      onClick={onActivateRoofLayer}
                      className="px-1.5 py-0.5 rounded bg-violet-600/35 hover:bg-violet-600/55 border border-violet-400/60 text-[10px] font-semibold text-violet-100 cursor-pointer shrink-0"
                    >
                      Editar
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          )}
        </div>
      )}

      {/* Barra flotante de Calibrar cuadrícula sobre imagen base */}
      {activeTool === 'image_calibrate' && mapDoc.baseImage && (
        <div
          role="region"
          aria-label="Calibrar cuadrícula de imagen"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-12 left-1/2 -translate-x-1/2 z-25 rounded-xl bg-slate-950/95 border border-amber-500/75 px-3 py-2 shadow-2xl text-slate-100 text-[11px] flex flex-wrap items-center gap-2 max-w-[95%]"
        >
          <span className="font-bold text-amber-300">Calibrar cuadrícula:</span>
          {calibRect ? (
            <>
              <label className="flex items-center gap-1">
                <span className="text-slate-300">Ancho</span>
                <input
                  type="number"
                  aria-label="Casillas de ancho seleccionadas"
                  min={1}
                  max={100}
                  value={calibCols}
                  onChange={(e) => {
                    setCalibCols(Math.max(1, Number(e.target.value) || 1));
                    requestAnimationFrame(() => redrawOverlay());
                  }}
                  className="w-12 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 font-mono text-white"
                />
              </label>
              <span>×</span>
              <label className="flex items-center gap-1">
                <span className="text-slate-300">Alto</span>
                <input
                  type="number"
                  aria-label="Casillas de alto seleccionadas"
                  min={1}
                  max={100}
                  value={calibRows}
                  onChange={(e) => {
                    setCalibRows(Math.max(1, Number(e.target.value) || 1));
                    requestAnimationFrame(() => redrawOverlay());
                  }}
                  className="w-12 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 font-mono text-white"
                />
              </label>
              <span className="text-slate-400">casillas</span>
              <button
                type="button"
                onClick={() => {
                  if (!mapDoc.baseImage || !calibRect) return;
                  const result = computeGridCalibrationFromRect({
                    rect: calibRect,
                    cellCols: calibCols,
                    cellRows: calibRows,
                    imageWidth: mapDoc.baseImage.naturalWidth,
                    imageHeight: mapDoc.baseImage.naturalHeight,
                    currentOffsetX: mapDoc.baseImage.offsetX || 0,
                    currentOffsetY: mapDoc.baseImage.offsetY || 0
                  });
                  onApplyGridCalibration?.(result);
                  setCalibRect(null);
                  redrawOverlay();
                }}
                className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-500 text-white font-bold cursor-pointer"
              >
                Aplicar calibración
              </button>
            </>
          ) : (
            <span className="text-slate-300">
              Arrastra un rectángulo sobre N×M casillas de la imagen
            </span>
          )}

          <div className="flex items-center gap-0.5 pl-1 border-l border-slate-700">
            <span className="text-[10px] text-slate-400 mr-1">Ajuste fino (flechas):</span>
            <button
              type="button"
              onClick={() => onNudgeImageGridOffset?.(-1, 0)}
              aria-label="Mover imagen 1 px a la izquierda"
              className="p-1 rounded bg-slate-800 hover:bg-slate-700 cursor-pointer"
            >
              <ArrowLeft className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onNudgeImageGridOffset?.(0, -1)}
              aria-label="Mover imagen 1 px arriba"
              className="p-1 rounded bg-slate-800 hover:bg-slate-700 cursor-pointer"
            >
              <ArrowUp className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onNudgeImageGridOffset?.(0, 1)}
              aria-label="Mover imagen 1 px abajo"
              className="p-1 rounded bg-slate-800 hover:bg-slate-700 cursor-pointer"
            >
              <ArrowDown className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onNudgeImageGridOffset?.(1, 0)}
              aria-label="Mover imagen 1 px a la derecha"
              className="p-1 rounded bg-slate-800 hover:bg-slate-700 cursor-pointer"
            >
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* Barra flotante de la Varita de paredes y tejados sobre imagen */}
      {activeTool === 'wall_wand' && mapDoc.baseImage && (
        <div
          role="region"
          aria-label="Varita de paredes y tejados"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-12 left-1/2 -translate-x-1/2 z-25 rounded-xl bg-slate-950/95 border border-cyan-500/75 px-3 py-2 shadow-2xl text-slate-100 text-[11px] flex flex-wrap items-center gap-2 max-w-[95%]"
        >
          <div className="flex items-center gap-1.5 font-bold text-cyan-300">
            <Wand2 className="w-3.5 h-3.5" />
            <span>Varita:</span>
          </div>
          <label className="flex items-center gap-1.5" title="Umbral de oscuridad para detectar paredes (percentil de luminancia)">
            <span className="text-slate-300">Oscuridad pared</span>
            <input
              type="range"
              aria-label="Oscuridad de pared"
              min={5}
              max={45}
              step={1}
              value={wandSettings.wallDarknessPercentile}
              onChange={(e) =>
                onChangeWandSettings?.({ wallDarknessPercentile: Number(e.target.value) })
              }
              className="w-20 accent-cyan-400"
            />
            <span className="font-mono text-cyan-200 w-7">
              {wandSettings.wallDarknessPercentile}%
            </span>
          </label>

          <label className="flex items-center gap-1.5" title="Radio de cierre morfológico para sellar puertas y ventanas abiertas">
            <span className="text-slate-300">Cerrar huecos</span>
            <input
              type="range"
              aria-label="Cerrar huecos"
              min={0}
              max={0.8}
              step={0.05}
              value={wandSettings.closeGapsCells}
              onChange={(e) =>
                onChangeWandSettings?.({ closeGapsCells: Number(e.target.value) })
              }
              className="w-20 accent-cyan-400"
            />
            <span className="font-mono text-cyan-200 w-10">
              {wandSettings.closeGapsCells.toFixed(2)} c.
            </span>
          </label>

          <label className="flex items-center gap-1 cursor-pointer select-none" title="Ajusta ángulos a 0/45/90° y vértices a medias casillas">
            <input
              type="checkbox"
              checked={wandSettings.straighten}
              onChange={(e) => onChangeWandSettings?.({ straighten: e.target.checked })}
              className="accent-cyan-400"
            />
            <span className="text-slate-200">Enderezar</span>
          </label>

          <label className="flex items-center gap-1 cursor-pointer select-none" title="Une todas las salas contiguas y genera solo el contorno exterior (ideal para tejados)">
            <input
              type="checkbox"
              checked={wandSettings.wholeHouse}
              onChange={(e) => onChangeWandSettings?.({ wholeHouse: e.target.checked })}
              className="accent-violet-400"
            />
            <span className="text-violet-200 font-semibold">Casa entera</span>
          </label>

          {wandWarning && (
            <div
              role="alert"
              className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-950/90 border border-amber-500/80 text-amber-200 font-semibold"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>{wandWarning}</span>
            </div>
          )}

          {wandContourCount > 0 ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const contours = wandContoursRef.current;
                  if (contours.length === 0) return;
                  const ws = wallSettingsRef.current;
                  const existingWalls = mapDocRef.current.walls || [];
                  const createdWalls = buildWallsFromWandContours(contours, {
                    wallAssetRef: ws.assetRef,
                    thicknessPx: ws.thicknessPx,
                    castShadow: ws.castShadow,
                    opacity: ws.opacity,
                    existingWallsCount: existingWalls.length
                  });
                  if (createdWalls.length > 0) {
                    onWallsChange([...existingWalls, ...createdWalls], true);
                    onNotice?.(
                      createdWalls.length === 1
                        ? 'Pared de visión cerrada creada con la varita (puedes poner puertas encima).'
                        : `${createdWalls.length} paredes cerradas creadas con la varita.`
                    );
                  }
                  clearWandSelection();
                  redrawOverlay();
                }}
                className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer"
              >
                Crear paredes de visión
              </button>
              <button
                type="button"
                onClick={() => {
                  const contours = wandContoursRef.current;
                  if (contours.length === 0) return;
                  const rs = roofSettingsRef.current;
                  const useFlat = Boolean(rs.useFlatColor || !hasExpectedTextureAsset(rs.assetRef));
                  const existingRoofs = mapDocRef.current.roofs || [];
                  const createdRoofs = buildRoofsFromWandContours(contours, {
                    assetRef: !useFlat ? rs.assetRef : null,
                    fillColor: rs.fillColor || '#6b3e2e',
                    rotationDeg: rs.rotationDeg,
                    scale: rs.scale,
                    opacity: rs.opacity,
                    castShadow: rs.castShadow,
                    existingRoofsCount: existingRoofs.length
                  });
                  if (createdRoofs.length > 0) {
                    onRoofsChange?.([...existingRoofs, ...createdRoofs], true);
                    onNotice?.(
                      createdRoofs.length === 1
                        ? 'Tejado creado sobre la zona seleccionada.'
                        : `${createdRoofs.length} tejados creados sobre la zona seleccionada.`
                    );
                  }
                  clearWandSelection();
                  redrawOverlay();
                }}
                className="px-2.5 py-1 rounded-md bg-violet-600 hover:bg-violet-500 text-white font-bold flex items-center gap-1 cursor-pointer"
              >
                <Home className="w-3 h-3" />
                <span>Crear tejado de esta zona</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  clearWandSelection();
                  redrawOverlay();
                }}
                className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                Limpiar
              </button>
            </>
          ) : (
            <span className="text-slate-300">
              Clic dentro de una sala o casa (Shift+clic suma zonas)
            </span>
          )}
        </div>
      )}

      {/* Zona inferior apilada: la píldora de "Primeros pasos" va siempre en una fila superior sin tapar nunca la barra inferior */}
      <div
        className="absolute bottom-3 right-3 left-3 z-20 flex flex-col gap-1.5 pointer-events-none"
      >
        {firstStepsGuide?.visible && blockedFolders.length === 0 && (
          <div
            role="region"
            aria-label="Guía de primeros pasos"
            onPointerDown={(e) => e.stopPropagation()}
            className="pointer-events-auto self-start max-w-[min(380px,100%)] rounded-full bg-slate-950/92 border border-sky-500/45 px-2.5 py-1 shadow-lg text-slate-100 flex items-center gap-1.5 text-[10px]"
          >
            <Sparkles className="w-3 h-3 text-sky-400 shrink-0" />
            <span className="font-mono text-sky-300 font-bold shrink-0">
              {firstStepsGuide.stepNumber}/5
            </span>
            <span className="truncate text-slate-200" title={firstStepsGuide.message}>
              {firstStepsGuide.message}
            </span>
            {onSelectLevel && (
              <button
                type="button"
                onClick={() => onSelectLevel(firstStepsGuide.suggestedLevel)}
                className="px-1.5 py-0.5 rounded-full bg-sky-600/85 hover:bg-sky-500 text-white text-[10px] font-semibold cursor-pointer shrink-0 transition-colors"
              >
                {firstStepsGuide.ctaLabel}
              </button>
            )}
            {onDismissFirstStepsGuide && (
              <button
                type="button"
                onClick={onDismissFirstStepsGuide}
                aria-label="Cerrar guía de primeros pasos"
                title="No mostrar más"
                className="p-0.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {/* Controles inferiores: Seleccionar, Imán, Oscuridad, Visión, Cuadrícula, Rueda/2 dedos, Zoom y Encajar mapa */}
        <div
          className="pointer-events-auto self-end flex flex-wrap items-center gap-1 bg-slate-900/92 border border-slate-700 rounded-lg px-2 py-1.5 shadow-xl text-xs text-slate-200 max-w-full"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {onSelectTool && (
            <button
              type="button"
              onClick={() => onSelectTool('universal_select')}
              aria-pressed={activeTool === 'universal_select'}
              className={`px-2 py-1 rounded flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors ${
                activeTool === 'universal_select'
                  ? 'bg-amber-500/35 text-amber-100 border border-amber-400/80'
                  : 'hover:bg-slate-800 text-slate-300 border border-transparent'
              }`}
              title="Herramienta Seleccionar universal: clic en cualquier elemento para moverlo o Supr para borrarlo (V)"
            >
              <MousePointer2 className="w-3.5 h-3.5" />
              <span>Seleccionar</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleSnap}
            className={`px-2 py-1 rounded flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors ${
              mapDoc.snapToGrid
                ? 'bg-cyan-600/35 text-cyan-200 border border-cyan-400/70'
                : 'hover:bg-slate-800 text-slate-400 border border-transparent'
            }`}
            title="Imán a la cuadrícula y vértices (S)"
          >
            <Magnet className="w-3.5 h-3.5" />
            <span>Imán</span>
          </button>

          <button
            type="button"
            onClick={onTogglePreviewDarkness}
            className={`px-2 py-1 rounded flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors ${
              previewDarkness
                ? 'bg-amber-600/40 text-amber-100 border border-amber-400/80'
                : 'hover:bg-slate-800 text-slate-400 border border-transparent'
            }`}
            title="Oscurecer el mapa para previsualizar cómo iluminan las luces"
          >
            <Moon className="w-3.5 h-3.5" />
            <span>Ver oscuridad</span>
          </button>

          <button
            type="button"
            onClick={onToggleLineOfSight}
            className={`px-2 py-1 rounded flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors ${
              mapDoc.showLineOfSight
                ? 'bg-rose-600/35 text-rose-200 border border-rose-400/70'
                : 'hover:bg-slate-800 text-slate-400 border border-transparent'
            }`}
            title="Vista Líneas de visión: rojo sólido, azul puertas, verde ventanas (L)"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Visión</span>
          </button>

          <button
            type="button"
            onClick={onToggleGrid}
            className={`px-2 py-1 rounded flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors ${
              mapDoc.showGrid
                ? 'bg-sky-600/30 text-sky-200 border border-sky-500/60'
                : 'hover:bg-slate-800 text-slate-400 border border-transparent'
            }`}
            title="Mostrar u ocultar cuadrícula (G)"
          >
            <GridIcon className="w-3.5 h-3.5" />
            <span>Cuadrícula</span>
          </button>

          {mapDoc.showGrid && (
            <div
              className="flex items-center gap-1.5 bg-slate-950/80 border border-slate-700/80 rounded px-1.5 py-0.5 text-[10px]"
              title="Intensidad y color de la cuadrícula (solo vista del editor; no se exporta)"
            >
              <label className="flex items-center gap-1 text-slate-300">
                <span className="hidden 2xl:inline text-slate-400">Intensidad</span>
                <input
                  type="range"
                  aria-label="Intensidad de cuadrícula"
                  min={5}
                  max={100}
                  step={5}
                  value={Math.round(
                    resolveEffectiveEditorGridPreferences(gridPrefs, Boolean(mapDoc.baseImage))
                      .intensity * 100
                  )}
                  onChange={(e) => updateGridPrefs({ intensity: Number(e.target.value) / 100 })}
                  className="w-16 h-1.5 accent-sky-400 cursor-pointer"
                />
                <span className="font-mono text-[10px] text-slate-300 w-7 text-right">
                  {Math.round(
                    resolveEffectiveEditorGridPreferences(gridPrefs, Boolean(mapDoc.baseImage))
                      .intensity * 100
                  )}
                  %
                </span>
              </label>
              <div className="flex items-center gap-0.5 border-l border-slate-700/80 pl-1">
                {(['dark', 'light'] as EditorGridTone[]).map((tone) => (
                  <button
                    key={tone}
                    type="button"
                    onClick={() => updateGridPrefs({ tone })}
                    aria-pressed={gridPrefs.tone === tone}
                    className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                      gridPrefs.tone === tone
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tone === 'dark' ? 'Oscura' : 'Clara'}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="w-[1px] h-4 bg-slate-700 mx-0.5" />

          {/* Ajuste Rueda / dos dedos: Desplazar | Zoom */}
          <div
            className="flex items-center gap-0.5 bg-slate-950/80 border border-slate-700/80 rounded px-1 py-0.5 text-[10px]"
            title="Comportamiento del gesto con dos dedos en trackpad (pellizcar siempre hace zoom)"
          >
            <span className="text-slate-400 px-1 hidden xl:inline">Rueda / dos dedos:</span>
            <button
              type="button"
              onClick={() => onChangeWheelMode('pan')}
              aria-pressed={wheelMode === 'pan'}
              className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                wheelMode === 'pan'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Desplazar
            </button>
            <button
              type="button"
              onClick={() => onChangeWheelMode('zoom')}
              aria-pressed={wheelMode === 'zoom'}
              className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                wheelMode === 'zoom'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Zoom
            </button>
          </div>

          <div className="w-[1px] h-4 bg-slate-700 mx-0.5" />

          <button
            type="button"
            onClick={() => adjustZoomBy(1 / 1.25)}
            className="p-1 rounded hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
            title="Alejar"
            aria-label="Alejar lienzo"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono text-[11px] min-w-[40px] text-center">{zoomPercent}%</span>
          <button
            type="button"
            onClick={() => adjustZoomBy(1.25)}
            className="p-1 rounded hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
            title="Acercar"
            aria-label="Acercar lienzo"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          <div className="w-[1px] h-4 bg-slate-700 mx-0.5" />

          <button
            type="button"
            onClick={triggerFitMapToView}
            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
            title="Encajar mapa en la pantalla (atajo F)"
            aria-label="Encajar mapa"
          >
            <Crosshair className="w-3.5 h-3.5 text-sky-400" />
            <span>Encajar mapa</span>
          </button>
        </div>
      </div>
    </div>
  );
};
