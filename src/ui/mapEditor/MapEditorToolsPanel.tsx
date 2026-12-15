import React from 'react';
import {
  BrickWall,
  ChevronsLeft,
  ChevronsRight,
  DoorClosed,
  DoorOpen,
  Droplets,
  Eraser,
  FlipVertical2,
  Grid as GridIcon,
  Home,
  Lock,
  Moon,
  MousePointer2,
  Mountain,
  Paintbrush,
  Pentagon,
  RotateCw,
  Route,
  Scissors,
  Spline,
  Square,
  Sun,
  Trash2,
  Unlock,
  Wand2
} from 'lucide-react';
import type { EditorAssetRecord } from '../../db/dexie';
import type {
  EditorLevelId,
  EditorLightSource,
  EditorLiquidFillMode,
  EditorLiquidType,
  EditorMapRecord,
  EditorPathShape,
  EditorPortalKind,
  EditorPortalShape,
  EditorRoofZone,
  EditorWallShape,
  FloorPatternShape
} from '../../types/mapEditor';
import type { EditorDirectoryHandleLike } from '../../modules/mapEditor/localAssetIndexer';
import { isFreestandingPortal } from '../../modules/mapEditor/wallAndPortalEngine';
import {
  formatGridDetectionLabel,
  type AutoGridDetectionResult
} from '../../modules/mapEditor/imageMapEngine';
import { getLevelDefinition } from '../../modules/mapEditor/editorLevels';
import {
  OBJECT_TONE_PRESETS,
  type ObjectBrushSettings,
  type ObjectToneValues
} from '../../modules/mapEditor/objectBrushEngine';
import { LIGHT_PRESETS } from '../../modules/mapEditor/lightEngine';
import {
  DEFAULT_ROOF_COLOR_BY_MATERIAL,
  ROOF_COLOR_SWATCHES_BY_MATERIAL,
  ROOF_MATERIAL_OPTIONS,
  ROOF_STYLE_OPTIONS
} from '../../modules/mapEditor/roofGeneratorEngine';
import {
  hasPaintedLiquidPixels,
  LIQUID_PRESETS,
  LIQUID_TYPES
} from '../../modules/mapEditor/liquidEngine';
import type {
  CaveBrushSettings,
  FloorBrushSettings,
  FloorPatternDraftSettings,
  LightDraftSettings,
  LiquidBrushSettings,
  MapEditorToolId,
  PathDraftSettings,
  PortalDraftSettings,
  RoofDraftSettings,
  TerrainBrushSettings,
  WallDraftSettings
} from './MapEditorCanvas';
import { TerrainPanelSection } from './TerrainPanelSection';
import { ContextualAssetGrid } from './ContextualAssetGrid';
import { ObjectBrushPanelSection } from './ObjectBrushPanelSection';

export interface MapEditorToolsPanelProps {
  activeLevel: EditorLevelId;
  mapDoc: EditorMapRecord;
  activeTool: MapEditorToolId;
  onSelectTool: (tool: MapEditorToolId) => void;
  onOpenAdvancedLibrary: () => void;
  // Assets indexados por tipo para los selectores contextuales del panel derecho
  terrainAssets: readonly EditorAssetRecord[];
  patternAssets: readonly EditorAssetRecord[];
  wallAssets: readonly EditorAssetRecord[];
  portalAssets: readonly EditorAssetRecord[];
  pathAssets: readonly EditorAssetRecord[];
  objectAssets: readonly EditorAssetRecord[];
  folderHandles: Readonly<Record<string, EditorDirectoryHandleLike | undefined>>;
  // Nivel 1: Terreno
  brushSettings: TerrainBrushSettings;
  onChangeBrushSettings: (patch: Partial<TerrainBrushSettings>) => void;
  onSelectTerrainSlot: (slotIndex: number) => void;
  onAssignTerrainAssetToSlot: (slotIndex: number, asset: EditorAssetRecord) => void;
  onUpdateSlotScale: (slotIndex: number, scale: number) => void;
  onClearTerrainSlot: (slotIndex: number) => void;
  onFillWholeMapWithActiveSlot: () => void;
  onToggleVoidBackground?: (enabled: boolean) => void;
  onToggleCropToContentOnExport?: (enabled: boolean) => void;
  // Niveles 2 y 5: Pincel de Objetos
  objectBrushSettings: ObjectBrushSettings;
  onChangeObjectBrushSettings: (patch: Partial<ObjectBrushSettings>) => void;
  onPickObjectAsset: (asset: EditorAssetRecord, shiftKey: boolean) => void;
  selectedObjectIds: readonly string[];
  onRotateSelectedObjects: (deltaDeg: number) => void;
  onScaleSelectedObject: (scale: number) => void;
  onChangeSelectedObjectsTone?: (patch: Partial<ObjectToneValues>) => void;
  onResetSelectedObjectsTone?: () => void;
  onToggleSelectedObjectsShadow: (castShadow: boolean) => void;
  onDuplicateSelectedObjects: () => void;
  onDeleteSelectedObjects: () => void;
  onCreateWallsAroundSelectedObject?: () => void;
  // Nivel 3: Suelos (Pincel libre principal + Patrones rectángulo/forma libre + Casillas)
  floorBrushSettings: FloorBrushSettings;
  onChangeFloorBrushSettings: (patch: Partial<FloorBrushSettings>) => void;
  onClearFloorBrush: () => void;
  patternSettings: FloorPatternDraftSettings;
  onChangePatternSettings: (patch: Partial<FloorPatternDraftSettings>) => void;
  onPickPatternAsset: (asset: EditorAssetRecord) => void;
  selectedPatternId: string | null;
  onSelectPattern: (id: string | null) => void;
  onUpdateSelectedPattern: (patch: Partial<FloorPatternShape>) => void;
  onDeletePattern: (id: string) => void;
  onClearFloorTiles: () => void;
  // Nivel 4: Paredes, Puertas y Cuevas
  wallSettings: WallDraftSettings;
  onChangeWallSettings: (patch: Partial<WallDraftSettings>) => void;
  onPickWallAsset: (asset: EditorAssetRecord) => void;
  selectedWallId: string | null;
  selectedWallVertexIndex: number | null;
  onSelectWall: (id: string | null, vertexIndex?: number | null) => void;
  onUpdateSelectedWall: (patch: Partial<EditorWallShape>) => void;
  onToggleSelectedWallClosed: () => void;
  onSplitSelectedWall: () => void;
  onDeleteWall: (id: string) => void;
  caveSettings: CaveBrushSettings;
  onChangeCaveSettings: (patch: Partial<CaveBrushSettings>) => void;
  onUpdateCaveFloorSlot: (slotIndex: number) => void;
  onUpdateCaveIrregularity: (irregularity: number) => void;
  onClearCave: () => void;
  portalSettings: PortalDraftSettings;
  onChangePortalSettings: (patch: Partial<PortalDraftSettings>) => void;
  onPickPortalAsset: (asset: EditorAssetRecord) => void;
  selectedPortalId: string | null;
  onSelectPortal: (id: string | null) => void;
  onUpdateSelectedPortal: (patch: Partial<EditorPortalShape>) => void;
  onDeletePortal: (id: string) => void;
  // Nivel 6: Agua, líquidos y Caminos
  liquidBrushSettings: LiquidBrushSettings;
  onChangeLiquidBrushSettings: (patch: Partial<LiquidBrushSettings>) => void;
  onChangeLiquidFillMode?: (liquidType: EditorLiquidType, fillMode: EditorLiquidFillMode) => void;
  onPickLiquidTextureAsset?: (liquidType: EditorLiquidType, asset: EditorAssetRecord) => void;
  onToggleLiquidAnimate: (animate: boolean) => void;
  onClearLiquid: () => void;
  pathSettings: PathDraftSettings;
  onChangePathSettings: (patch: Partial<PathDraftSettings>) => void;
  onPickPathAsset: (asset: EditorAssetRecord) => void;
  selectedPathId: string | null;
  onSelectPath: (id: string | null) => void;
  onUpdateSelectedPath: (patch: Partial<EditorPathShape>) => void;
  onDeletePath: (id: string) => void;
  // Nivel 7: Luces
  lightSettings: LightDraftSettings;
  onChangeLightSettings: (patch: Partial<LightDraftSettings>) => void;
  selectedLightId: string | null;
  onSelectLight: (id: string | null) => void;
  onUpdateSelectedLight: (patch: Partial<EditorLightSource>) => void;
  onDeleteLight: (id: string) => void;
  previewDarkness: boolean;
  onTogglePreviewDarkness: () => void;
  // Capa Tejados
  roofModeActive?: boolean;
  roofSettings?: RoofDraftSettings;
  onChangeRoofSettings?: (patch: Partial<RoofDraftSettings>) => void;
  onPickRoofTextureAsset?: (asset: EditorAssetRecord) => void;
  onPickRoofObjectAsset?: (asset: EditorAssetRecord) => void;
  selectedRoofId?: string | null;
  onSelectRoof?: (id: string | null) => void;
  onUpdateSelectedRoof?: (patch: Partial<EditorRoofZone>) => void;
  onDeleteRoof?: (id: string) => void;
  selectedLiquidBlobId?: string | null;
  onDeleteSelectedUniversal?: () => void;
  roomCreateRoof?: boolean;
  onToggleRoomCreateRoof?: (enabled: boolean) => void;
  // Capa base Imagen: detección automática y Plan B sin arrastrar
  autoGridDetection?: AutoGridDetectionResult | null;
  detectingBaseGrid?: boolean;
  onAutoDetectBaseImageGrid?: () => void;
  onAcceptAutoGridDetection?: () => void;
  onDismissAutoGridDetection?: () => void;
  onApplyGridDimensions?: (cols: number, rows: number) => void;
  onNudgeImageGridOffset?: (dx: number, dy: number) => void;
  // Plegado
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

export const MapEditorToolsPanel: React.FC<MapEditorToolsPanelProps> = ({
  activeLevel,
  mapDoc,
  activeTool,
  onSelectTool,
  onOpenAdvancedLibrary,
  terrainAssets,
  patternAssets,
  wallAssets,
  portalAssets,
  pathAssets,
  objectAssets,
  folderHandles,
  brushSettings,
  onChangeBrushSettings,
  onSelectTerrainSlot,
  onAssignTerrainAssetToSlot,
  onUpdateSlotScale,
  onClearTerrainSlot,
  onFillWholeMapWithActiveSlot,
  onToggleVoidBackground,
  onToggleCropToContentOnExport,
  objectBrushSettings,
  onChangeObjectBrushSettings,
  onPickObjectAsset,
  selectedObjectIds,
  onRotateSelectedObjects,
  onScaleSelectedObject,
  onChangeSelectedObjectsTone,
  onResetSelectedObjectsTone,
  onToggleSelectedObjectsShadow,
  onDuplicateSelectedObjects,
  onDeleteSelectedObjects,
  onCreateWallsAroundSelectedObject,
  floorBrushSettings,
  onChangeFloorBrushSettings,
  onClearFloorBrush,
  patternSettings,
  onChangePatternSettings,
  onPickPatternAsset,
  selectedPatternId,
  onSelectPattern,
  onUpdateSelectedPattern,
  onDeletePattern,
  onClearFloorTiles,
  wallSettings,
  onChangeWallSettings,
  onPickWallAsset,
  selectedWallId,
  selectedWallVertexIndex,
  onSelectWall,
  onUpdateSelectedWall,
  onToggleSelectedWallClosed,
  onSplitSelectedWall,
  onDeleteWall,
  caveSettings,
  onChangeCaveSettings,
  onUpdateCaveFloorSlot,
  onUpdateCaveIrregularity,
  onClearCave,
  portalSettings,
  onChangePortalSettings,
  onPickPortalAsset,
  selectedPortalId,
  onSelectPortal,
  onUpdateSelectedPortal,
  onDeletePortal,
  liquidBrushSettings,
  onChangeLiquidBrushSettings,
  onChangeLiquidFillMode,
  onPickLiquidTextureAsset,
  onToggleLiquidAnimate,
  onClearLiquid,
  pathSettings,
  onChangePathSettings,
  onPickPathAsset,
  selectedPathId,
  onSelectPath,
  onUpdateSelectedPath,
  onDeletePath,
  lightSettings,
  onChangeLightSettings,
  selectedLightId,
  onSelectLight,
  onUpdateSelectedLight,
  onDeleteLight,
  previewDarkness,
  onTogglePreviewDarkness,
  roofModeActive = false,
  roofSettings,
  onChangeRoofSettings,
  onPickRoofTextureAsset,
  onPickRoofObjectAsset,
  selectedRoofId = null,
  onSelectRoof,
  onUpdateSelectedRoof,
  onDeleteRoof,
  selectedLiquidBlobId = null,
  onDeleteSelectedUniversal,
  roomCreateRoof = false,
  onToggleRoomCreateRoof,
  autoGridDetection = null,
  detectingBaseGrid = false,
  onAutoDetectBaseImageGrid,
  onAcceptAutoGridDetection,
  onDismissAutoGridDetection,
  onApplyGridDimensions,
  onNudgeImageGridOffset,
  collapsed = false,
  onToggleCollapse
}) => {
  const [planBCols, setPlanBCols] = React.useState<number>(mapDoc.cols);
  const [planBRows, setPlanBRows] = React.useState<number>(mapDoc.rows);
  const [showAdvancedCalib, setShowAdvancedCalib] = React.useState<boolean>(false);

  React.useEffect(() => {
    setPlanBCols(mapDoc.cols);
    setPlanBRows(mapDoc.rows);
  }, [mapDoc.id, mapDoc.cols, mapDoc.rows]);
  const levelDef = getLevelDefinition(activeLevel);

  const selectedPattern = selectedPatternId
    ? mapDoc.floorPatterns.find((p) => p.id === selectedPatternId) || null
    : null;
  const pathsList = mapDoc.paths || [];
  const selectedPath = selectedPathId
    ? pathsList.find((p) => p.id === selectedPathId) || null
    : null;
  const wallsList = mapDoc.walls || [];
  const selectedWall = selectedWallId
    ? wallsList.find((w) => w.id === selectedWallId) || null
    : null;
  const portalsList = mapDoc.portals || [];
  const selectedPortal = selectedPortalId
    ? portalsList.find((p) => p.id === selectedPortalId) || null
    : null;
  const lightsList = mapDoc.lights || [];
  const selectedLight = selectedLightId
    ? lightsList.find((l) => l.id === selectedLightId) || null
    : null;
  const roofsList = mapDoc.roofs || [];
  const selectedRoof = selectedRoofId
    ? roofsList.find((r) => r.id === selectedRoofId) || null
    : null;
  const floorTilesCount = mapDoc.floorTiles?.length ?? 0;

  const activeRotation = selectedPattern ? selectedPattern.rotationDeg : patternSettings.rotationDeg;
  const activeScale = selectedPattern ? selectedPattern.scale : patternSettings.scale;
  const activeOpacity = selectedPattern ? selectedPattern.opacity : patternSettings.opacity;
  const activeSoftEdge = selectedPattern ? selectedPattern.softEdge : patternSettings.softEdge;
  const activeSoftEdgePx = selectedPattern ? selectedPattern.softEdgePx : patternSettings.softEdgePx;

  const activePathWidth = selectedPath ? selectedPath.widthPx : pathSettings.widthPx;
  const activePathScale = selectedPath ? selectedPath.scale : pathSettings.scale;
  const activePathFlipSide = selectedPath ? selectedPath.flipSide : pathSettings.flipSide;
  const activePathClosed = selectedPath ? selectedPath.closed : pathSettings.closed;
  const activePathOpacity = selectedPath ? selectedPath.opacity : pathSettings.opacity;

  const activeWallThickness = selectedWall ? selectedWall.thicknessPx : wallSettings.thicknessPx;
  const activeWallCastShadow = selectedWall ? selectedWall.castShadow : wallSettings.castShadow;
  const activeWallOpacity = selectedWall ? selectedWall.opacity : wallSettings.opacity;

  const activePortalKind: EditorPortalKind = selectedPortal ? selectedPortal.kind : portalSettings.kind;
  const activePortalWidth = selectedPortal ? selectedPortal.widthPx : portalSettings.widthPx;
  const activePortalIsOpen = selectedPortal ? selectedPortal.isOpen : portalSettings.isOpen;
  const activePortalFlipped = selectedPortal ? selectedPortal.flipped180 : portalSettings.flipped180;
  const activePortalFreestanding = selectedPortal
    ? isFreestandingPortal(selectedPortal)
    : portalSettings.freestanding;
  const activePortalAngleDeg = selectedPortal
    ? Math.round((((selectedPortal.angleRad * 180) / Math.PI) % 360 + 360) % 360)
    : Math.round(((portalSettings.angleDeg % 360) + 360) % 360);

  const caveFloorSlotIndex = mapDoc.caves?.floorSlotIndex ?? 0;
  const caveIrregularity = mapDoc.caves?.irregularity ?? 0.55;
  const caveContourCount = mapDoc.caves?.contours?.length ?? 0;
  const caveSolidCount = mapDoc.caves?.solidSegments?.length ?? 0;

  // Subpestaña activa dentro del Nivel 4 (Habitación, Paredes, Puertas, Cuevas)
  const level4Subtab: 'room' | 'wall' | 'portal' | 'cave' = activeTool.startsWith('room_')
    ? 'room'
    : activeTool.startsWith('portal_')
    ? 'portal'
    : activeTool.startsWith('cave_')
    ? 'cave'
    : 'wall';

  const updatePatternControl = (patch: Partial<FloorPatternDraftSettings>) => {
    if (selectedPattern) {
      onUpdateSelectedPattern(patch as Partial<FloorPatternShape>);
    } else {
      onChangePatternSettings(patch);
    }
  };

  const updatePathControl = (patch: Partial<PathDraftSettings>) => {
    if (selectedPath) {
      onUpdateSelectedPath(patch as Partial<EditorPathShape>);
    } else {
      onChangePathSettings(patch);
    }
  };

  const updateWallControl = (patch: Partial<WallDraftSettings>) => {
    if (selectedWall) {
      onUpdateSelectedWall(patch as Partial<EditorWallShape>);
    } else {
      onChangeWallSettings(patch);
    }
  };

  const updatePortalControl = (patch: Partial<PortalDraftSettings>) => {
    if (selectedPortal) {
      onUpdateSelectedPortal(patch as Partial<EditorPortalShape>);
    } else {
      onChangePortalSettings(patch);
    }
  };

  const activeLightColor = selectedLight ? selectedLight.color : lightSettings.color;
  const activeLightBright = selectedLight ? selectedLight.brightRadiusCells : lightSettings.brightRadiusCells;
  const activeLightDim = selectedLight ? selectedLight.dimRadiusCells : lightSettings.dimRadiusCells;
  const activeLightIntensity = selectedLight ? selectedLight.intensity : lightSettings.intensity;
  const activeLightFlicker = selectedLight ? selectedLight.flicker : lightSettings.flicker;
  const activeLightShadows = selectedLight ? selectedLight.shadows : lightSettings.shadows;

  const updateLightControl = (patch: Partial<LightDraftSettings>) => {
    if (selectedLight) {
      onUpdateSelectedLight(patch);
    } else {
      onChangeLightSettings(patch);
    }
  };

  const canSplitWall =
    selectedWall !== null &&
    selectedWallVertexIndex !== null &&
    ((selectedWall.closed && selectedWall.points.length >= 3) ||
      (!selectedWall.closed &&
        selectedWallVertexIndex > 0 &&
        selectedWallVertexIndex < selectedWall.points.length - 1));

  if (collapsed) {
    return (
      <aside
        aria-label="Herramientas del editor de mapas (plegado)"
        style={{ overflowX: 'clip', overscrollBehavior: 'none', touchAction: 'pan-y' }}
        className="w-9 h-full bg-slate-900 border-l border-slate-800 flex flex-col items-center py-2.5 gap-3 shrink-0 select-none overflow-hidden"
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Desplegar panel de herramientas («)"
          aria-label="Desplegar panel de herramientas"
          className="w-7 h-7 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
        >
          <ChevronsLeft className="w-4 h-4" />
        </button>
        <span
          className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase"
          style={{ writingMode: 'vertical-rl' }}
        >
          {levelDef.title}
        </span>
      </aside>
    );
  }

  const allObjects = mapDoc.objects || [];

  return (
    <aside
      aria-label={`Panel del nivel ${levelDef.title}`}
      style={{ overflowX: 'clip', overscrollBehavior: 'none', touchAction: 'pan-y' }}
      className="relative z-10 isolate w-[268px] xl:w-[292px] 2xl:w-[320px] max-w-[28vw] min-w-[228px] h-full bg-slate-900 border-l border-slate-800 flex flex-col overflow-hidden shrink-0 text-xs text-slate-200 select-none"
    >
      {/* Cabecera contextual del nivel activo o capa Tejados */}
      <div className="px-3 py-2 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="text-xs font-bold text-white truncate">
            {roofModeActive ? 'Capa: Tejados' : levelDef.title}
          </div>
          <div className="text-[10px] text-slate-400 truncate">
            {roofModeActive
              ? 'Objetos o zonas con textura cuyo contorno se ocultará al entrar en el VTT'
              : levelDef.helpLine}
          </div>
        </div>
        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Plegar panel de herramientas (»)"
            aria-label="Plegar panel de herramientas"
            className="p-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            <ChevronsRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Contenido estrictamente contextual del nivel activo (o capa Tejados) */}
      <div
        style={{ overscrollBehavior: 'contain' }}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-3 space-y-3.5"
      >
        {/* Herramientas rápidas de Imagen Base: Detección automática + Plan B (casillas) + Avanzado */}
        {mapDoc.baseImage && (
          <div className="rounded-xl bg-amber-950/35 border border-amber-500/50 p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-bold text-amber-300 uppercase tracking-wide">
                Capa base: Imagen
              </span>
              <span className="font-mono text-slate-300">
                {mapDoc.cols}×{mapDoc.rows} · {String(Math.round(mapDoc.pixelsPerGrid * 100) / 100).replace('.', ',')} px
              </span>
            </div>

            {/* Botón principal: Detectar cuadrícula automáticamente */}
            <button
              type="button"
              disabled={detectingBaseGrid}
              onClick={() => onAutoDetectBaseImageGrid?.()}
              className="w-full py-1.5 px-2.5 rounded-lg border bg-amber-600 hover:bg-amber-500 disabled:opacity-60 border-amber-300 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors shadow"
              title="Analiza la imagen para detectar automáticamente el tamaño y posición de la cuadrícula"
            >
              <GridIcon className="w-3.5 h-3.5 shrink-0" />
              <span>{detectingBaseGrid ? 'Detectando cuadrícula…' : 'Detectar cuadrícula'}</span>
            </button>

            {/* Resultado de la detección automática */}
            {autoGridDetection && (
              autoGridDetection.confidence === 'low' ? (
                <div className="rounded-lg bg-amber-950/80 border border-amber-400/60 p-2 text-[10px] text-amber-200 space-y-1">
                  <div className="font-bold">Confianza baja al detectar la cuadrícula</div>
                  <div className="text-slate-300">
                    Indica debajo cuántas casillas de ancho y alto tiene la imagen completa.
                  </div>
                </div>
              ) : (
                <div className="rounded-lg bg-emerald-950/70 border border-emerald-500/60 p-2 text-[10px] text-emerald-100 space-y-1.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-bold">
                      {formatGridDetectionLabel(autoGridDetection)} ✓
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-900/90 text-[9px] text-emerald-200 shrink-0">
                      {autoGridDetection.confidence === 'high' ? 'Alta' : 'Media'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => onAcceptAutoGridDetection?.()}
                      className="py-1 px-2 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
                    >
                      Aceptar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onDismissAutoGridDetection?.();
                        setShowAdvancedCalib(true);
                      }}
                      className="py-1 px-2 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-semibold cursor-pointer"
                    >
                      Ajustar
                    </button>
                  </div>
                </div>
              )
            )}

            {/* Plan B sin arrastrar: Casillas de ancho y alto de la imagen completa */}
            <div className="rounded-lg bg-slate-950/75 border border-slate-800 p-2 space-y-1.5">
              <div className="text-[10px] font-semibold text-slate-300">
                Ajuste directo por casillas (sin arrastrar)
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <label className="space-y-0.5">
                  <span className="block text-[9px] text-slate-400">Casillas de ancho</span>
                  <input
                    type="number"
                    aria-label="Casillas de ancho"
                    min={1}
                    max={300}
                    value={planBCols}
                    onChange={(e) => {
                      const nextCols = Math.max(1, Math.round(Number(e.target.value) || 1));
                      setPlanBCols(nextCols);
                      if (mapDoc.baseImage) {
                        const estRows = Math.max(
                          1,
                          Math.round(mapDoc.baseImage.naturalHeight / (mapDoc.baseImage.naturalWidth / nextCols))
                        );
                        setPlanBRows(estRows);
                      }
                    }}
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] font-mono text-white"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="block text-[9px] text-slate-400">Casillas de alto</span>
                  <input
                    type="number"
                    aria-label="Casillas de alto"
                    min={1}
                    max={300}
                    value={planBRows}
                    onChange={(e) => setPlanBRows(Math.max(1, Math.round(Number(e.target.value) || 1)))}
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] font-mono text-white"
                  />
                </label>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[9px] font-mono text-slate-400">
                  {String(
                    Math.round((mapDoc.baseImage.naturalWidth / Math.max(1, planBCols)) * 100) / 100
                  ).replace('.', ',')}{' '}
                  px/cas. · sin desplazamiento
                </span>
                <button
                  type="button"
                  onClick={() => onApplyGridDimensions?.(planBCols, planBRows)}
                  className="px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-bold cursor-pointer"
                >
                  Aplicar
                </button>
              </div>
            </div>

            {/* Opciones avanzadas plegables: arrastre de rectángulo + ajuste fino + varita experimental */}
            <div>
              <button
                type="button"
                onClick={() => setShowAdvancedCalib((v) => !v)}
                className="text-[10px] text-slate-400 hover:text-amber-300 underline cursor-pointer"
              >
                {showAdvancedCalib ? 'Ocultar opciones avanzadas ▲' : 'Opciones avanzadas (arrastre, flechas, varita) ▼'}
              </button>
              {showAdvancedCalib && (
                <div className="mt-1.5 space-y-1.5">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectTool('image_calibrate')}
                      className={`py-1.5 px-2 rounded-lg border text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                        activeTool === 'image_calibrate'
                          ? 'bg-amber-600 border-amber-300 text-white shadow'
                          : 'bg-slate-950/80 border-slate-700 text-amber-200 hover:border-amber-400'
                      }`}
                      title="Arrastra un rectángulo sobre N×M casillas de la imagen para encajar la cuadrícula"
                    >
                      <GridIcon className="w-3.5 h-3.5 shrink-0" />
                      <span>Calibrar arrastrando</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectTool('wall_wand')}
                      className={`py-1.5 px-2 rounded-lg border text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                        activeTool === 'wall_wand'
                          ? 'bg-cyan-600 border-cyan-300 text-white shadow'
                          : 'bg-slate-950/80 border-slate-700 text-cyan-200 hover:border-cyan-400'
                      }`}
                      title="Experimental: clic dentro de una sala para detectar paredes"
                    >
                      <Wand2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Varita (exp.)</span>
                    </button>
                  </div>
                  {onNudgeImageGridOffset && (
                    <div className="flex items-center justify-between text-[10px] text-slate-400 bg-slate-950/60 rounded px-2 py-1">
                      <span>Ajuste fino (1 px):</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onNudgeImageGridOffset(-1, 0)}
                          aria-label="Mover imagen 1 px izquierda"
                          className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-white cursor-pointer"
                        >
                          ←
                        </button>
                        <button
                          type="button"
                          onClick={() => onNudgeImageGridOffset(0, -1)}
                          aria-label="Mover imagen 1 px arriba"
                          className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-white cursor-pointer"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          onClick={() => onNudgeImageGridOffset(0, 1)}
                          aria-label="Mover imagen 1 px abajo"
                          className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-white cursor-pointer"
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          onClick={() => onNudgeImageGridOffset(1, 0)}
                          aria-label="Mover imagen 1 px derecha"
                          className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-white cursor-pointer"
                        >
                          →
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTool === 'universal_select' && selectedObjectIds.length > 0 && activeLevel !== 2 && activeLevel !== 5 && (() => {
          const idSet = new Set(selectedObjectIds);
          const selObjs = allObjects.filter((o) => idSet.has(o.id));
          if (selObjs.length === 0) return null;
          const refObj = selObjs[0];
          const currentScale = Math.round(refObj.scale * 100) / 100;
          const hueDeg = refObj.hueDeg ?? 0;
          const brightnessPct = refObj.brightnessPct ?? 0;
          const saturationPct = refObj.saturationPct ?? 0;
          return (
            <div className="rounded-xl bg-slate-950/85 border border-sky-500/50 p-2.5 space-y-2 text-[11px]">
              <div className="text-[10px] font-bold text-sky-300 uppercase">
                {selObjs.length === 1
                  ? `Objeto: ${refObj.assetRef.name || 'Objeto'}`
                  : `${selObjs.length} objetos seleccionados`}
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-300">Escala</span>
                <input
                  type="number"
                  aria-label="Escala numérica de selección universal"
                  min={0.15}
                  max={6}
                  step={0.05}
                  value={currentScale}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val) && val >= 0.15) onScaleSelectedObject(val);
                  }}
                  className="w-16 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 font-mono text-sky-300 text-right"
                />
              </div>
              {onChangeSelectedObjectsTone && (
                <div className="space-y-1.5 pt-1 border-t border-slate-800">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-amber-300 uppercase">Tono</span>
                    {onResetSelectedObjectsTone && (
                      <button
                        type="button"
                        onClick={onResetSelectedObjectsTone}
                        className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] text-slate-300 cursor-pointer"
                      >
                        Restablecer
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {OBJECT_TONE_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          onChangeSelectedObjectsTone({
                            hueDeg: preset.hueDeg,
                            brightnessPct: preset.brightnessPct,
                            saturationPct: preset.saturationPct
                          })
                        }
                        className="px-1.5 py-0.5 rounded border bg-slate-900 border-slate-700 hover:border-amber-400 text-[10px] text-slate-200 cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <div className="space-y-0.5">
                    <div className="flex justify-between text-[10px]">
                      <span className="text-slate-300">Tono</span>
                      <span className="font-mono text-amber-300">{hueDeg}°</span>
                    </div>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={2}
                      value={hueDeg}
                      onChange={(e) =>
                        onChangeSelectedObjectsTone({ hueDeg: Number(e.target.value) })
                      }
                      className="w-full accent-amber-500"
                    />
                  </div>
                  <div className="space-y-0.5">
                    <div className="flex justify-between text-[10px]">
                      <span className="text-slate-300">Brillo</span>
                      <span className="font-mono text-amber-300">{brightnessPct}%</span>
                    </div>
                    <input
                      type="range"
                      min={-60}
                      max={60}
                      step={2}
                      value={brightnessPct}
                      onChange={(e) =>
                        onChangeSelectedObjectsTone({ brightnessPct: Number(e.target.value) })
                      }
                      className="w-full accent-amber-500"
                    />
                  </div>
                  <div className="space-y-0.5">
                    <div className="flex justify-between text-[10px]">
                      <span className="text-slate-300">Saturación</span>
                      <span className="font-mono text-amber-300">{saturationPct}%</span>
                    </div>
                    <input
                      type="range"
                      min={-100}
                      max={100}
                      step={2}
                      value={saturationPct}
                      onChange={(e) =>
                        onChangeSelectedObjectsTone({ saturationPct: Number(e.target.value) })
                      }
                      className="w-full accent-amber-500"
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {activeTool === 'universal_select' && (
          <div className="rounded-xl bg-amber-950/35 border border-amber-400/50 p-2.5 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-200">
              <MousePointer2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Seleccionar universal (V)</span>
            </div>
            <p className="text-[10px] text-slate-300 leading-snug">
              Haz clic en cualquier elemento visible (luz, tejado, camino, objeto, puerta, pared o mancha de líquido) para seleccionarlo y arrastrarlo. Prioridad desde la capa más alta.
            </p>
            {(selectedRoof ||
              selectedLight ||
              selectedPath ||
              selectedObjectIds.length > 0 ||
              selectedPortal ||
              selectedWall ||
              selectedLiquidBlobId) ? (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-amber-500/30">
                <span className="text-[11px] font-semibold text-white truncate">
                  {selectedRoof
                    ? `Tejado: ${selectedRoof.name || 'Zona'}`
                    : selectedLight
                    ? `Luz: ${selectedLight.label || 'Fuente de luz'}`
                    : selectedPath
                    ? `Camino: ${selectedPath.assetRef.name || 'Camino'}`
                    : selectedObjectIds.length > 0
                    ? `Objeto (${selectedObjectIds.length})`
                    : selectedPortal
                    ? `${selectedPortal.kind === 'window' ? 'Ventana' : 'Puerta'}`
                    : selectedWall
                    ? `Pared: ${selectedWall.assetRef.name || 'Tramo'}`
                    : 'Mancha de líquido'}
                </span>
                {onDeleteSelectedUniversal && (
                  <button
                    type="button"
                    onClick={onDeleteSelectedUniversal}
                    className="px-2 py-1 rounded bg-rose-600/80 hover:bg-rose-500 text-white text-[10px] font-bold cursor-pointer shrink-0"
                  >
                    Borrar (Supr)
                  </button>
                )}
              </div>
            ) : (
              <div className="text-[10px] text-amber-300/80 italic">
                Ningún elemento seleccionado
              </div>
            )}
          </div>
        )}

        {roofModeActive && roofSettings && onChangeRoofSettings ? (
          <>
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-violet-300 uppercase tracking-wide">
                Tejados ocultables
              </div>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'roof_rect', label: 'Rect.', icon: Square },
                    { id: 'roof_poly', label: 'Políg.', icon: Pentagon },
                    { id: 'roof_object_place', label: 'Objeto', icon: Home },
                    { id: 'roof_select', label: 'Editar', icon: MousePointer2 }
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = activeTool === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectTool(item.id)}
                      className={`py-1.5 px-1 rounded-lg border flex flex-col items-center gap-0.5 text-[10px] font-semibold cursor-pointer transition-colors ${
                        active
                          ? 'bg-violet-600/45 border-violet-400 text-white'
                          : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] text-slate-400 leading-snug">
                {activeTool === 'roof_object_place'
                  ? 'Elige un objeto de tejado y haz clic para colocarlo (guarda su contorno cerrado automáticamente).'
                  : activeTool === 'roof_rect'
                  ? 'Arrastra un rectángulo sobre el edificio para taparlo con una textura de tejado.'
                  : activeTool === 'roof_poly'
                  ? 'Marca los vértices del tejado y cierra en el 1.er punto (o doble clic / Enter).'
                  : 'Haz clic para seleccionar un tejado, arrástralo para moverlo o pulsa Supr para borrarlo.'}
              </p>
            </div>

            {activeTool === 'roof_object_place' ? (
              <ContextualAssetGrid
                title="Objetos de tejado"
                assets={objectAssets}
                toolType="object"
                folderHandles={folderHandles}
                selectedRefs={roofSettings.objectAssetRef ? [roofSettings.objectAssetRef] : []}
                onSelectAsset={(asset) => onPickRoofObjectAsset?.(asset)}
                onOpenAdvancedLibrary={onOpenAdvancedLibrary}
                emptyHint="Conecta tu pack de objetos en Biblioteca avanzada para colocar tejados."
                maxHeightClass="max-h-48"
              />
            ) : (
              <>
                {(() => {
                  const activeRoofStyle = selectedRoof?.roofStyle ?? roofSettings.roofStyle ?? 'gable';
                  const activeRoofMaterial =
                    selectedRoof?.roofMaterial ?? roofSettings.roofMaterial ?? 'tiles';
                  const activeRoofColor =
                    selectedRoof?.roofColor ||
                    selectedRoof?.fillColor ||
                    roofSettings.roofColor ||
                    DEFAULT_ROOF_COLOR_BY_MATERIAL[activeRoofMaterial];
                  const roofPackTextureAssets = [...terrainAssets, ...patternAssets];

                  return (
                    <>
                      <div className="rounded-lg bg-slate-950/75 border border-slate-800 p-2.5 space-y-2.5">
                        {/* Estilo: Dos aguas / Cuatro aguas / Plano */}
                        <div className="space-y-1">
                          <div className="text-[10px] font-bold text-violet-300 uppercase tracking-wide">
                            Estilo del tejado
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {ROOF_STYLE_OPTIONS.map((st) => {
                              const active = activeRoofStyle === st.id;
                              return (
                                <button
                                  key={st.id}
                                  type="button"
                                  title={st.description}
                                  onClick={() => {
                                    if (selectedRoof && onUpdateSelectedRoof) {
                                      onUpdateSelectedRoof({ roofStyle: st.id });
                                    }
                                    onChangeRoofSettings({ roofStyle: st.id });
                                  }}
                                  className={`py-1.5 px-1 rounded-md border text-[10px] font-semibold cursor-pointer transition-colors ${
                                    active
                                      ? 'bg-violet-600/45 border-violet-400 text-white'
                                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                                  }`}
                                >
                                  {st.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Material: Teja / Pizarra / Paja / Madera / Textura pack (con wrap para no recortar) */}
                        <div className="space-y-1">
                          <div className="text-[10px] font-bold text-violet-300 uppercase tracking-wide">
                            Material
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {ROOF_MATERIAL_OPTIONS.map((mat) => {
                              const active = activeRoofMaterial === mat.id;
                              return (
                                <button
                                  key={mat.id}
                                  type="button"
                                  onClick={() => {
                                    const nextColor = DEFAULT_ROOF_COLOR_BY_MATERIAL[mat.id];
                                    if (selectedRoof && onUpdateSelectedRoof) {
                                      onUpdateSelectedRoof({
                                        roofMaterial: mat.id,
                                        roofColor: nextColor,
                                        fillColor: mat.id === 'texture' ? undefined : nextColor
                                      });
                                    }
                                    onChangeRoofSettings({
                                      roofMaterial: mat.id,
                                      roofColor: nextColor,
                                      fillColor: nextColor,
                                      useFlatColor: mat.id !== 'texture'
                                    });
                                  }}
                                  className={`py-1 px-2 rounded-md border text-[10px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                                    active
                                      ? 'bg-violet-600/45 border-violet-400 text-white'
                                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                                  }`}
                                >
                                  <span
                                    className="w-2.5 h-2.5 rounded-full border border-white/30 shrink-0"
                                    style={{ backgroundColor: mat.defaultColor }}
                                  />
                                  <span>{mat.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Selector de color / tono (5-6 muestras apagadas por material + selector libre) */}
                        {activeRoofMaterial !== 'texture' && (
                          <div className="space-y-1 pt-0.5">
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="text-slate-300 font-semibold">Color / tono</span>
                              <span className="font-mono text-[9px] text-slate-400">
                                {activeRoofColor.toLowerCase()}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {(ROOF_COLOR_SWATCHES_BY_MATERIAL[activeRoofMaterial] || []).map(
                                (sw) => (
                                  <button
                                    key={sw.hex}
                                    type="button"
                                    title={sw.label}
                                    onClick={() => {
                                      if (selectedRoof && onUpdateSelectedRoof) {
                                        onUpdateSelectedRoof({
                                          roofColor: sw.hex,
                                          fillColor: sw.hex
                                        });
                                      }
                                      onChangeRoofSettings({
                                        roofColor: sw.hex,
                                        fillColor: sw.hex
                                      });
                                    }}
                                    style={{ backgroundColor: sw.hex }}
                                    aria-label={`${sw.label} (${sw.hex})`}
                                    className={`w-5 h-5 rounded-full border cursor-pointer shrink-0 transition-transform ${
                                      activeRoofColor.toLowerCase() === sw.hex.toLowerCase()
                                        ? 'border-white ring-2 ring-violet-400 scale-110'
                                        : 'border-slate-500 hover:border-white'
                                    }`}
                                  />
                                )
                              )}
                              <input
                                type="color"
                                aria-label="Selector libre de color del tejado"
                                title="Elegir color personalizado"
                                value={activeRoofColor.slice(0, 7)}
                                onChange={(e) => {
                                  if (selectedRoof && onUpdateSelectedRoof) {
                                    onUpdateSelectedRoof({
                                      roofColor: e.target.value,
                                      fillColor: e.target.value
                                    });
                                  }
                                  onChangeRoofSettings({
                                    roofColor: e.target.value,
                                    fillColor: e.target.value
                                  });
                                }}
                                className="w-7 h-5 rounded border border-slate-600 bg-slate-900 cursor-pointer shrink-0"
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      {activeRoofMaterial === 'texture' && (
                        <ContextualAssetGrid
                          title="Textura del pack (Terreno / Patrón)"
                          assets={roofPackTextureAssets}
                          toolType="pattern"
                          folderHandles={folderHandles}
                          selectedRefs={
                            selectedRoof?.assetRef
                              ? [selectedRoof.assetRef]
                              : roofSettings.assetRef
                              ? [roofSettings.assetRef]
                              : []
                          }
                          onSelectAsset={(asset) => {
                            if (selectedRoof && onUpdateSelectedRoof) {
                              onUpdateSelectedRoof({
                                roofMaterial: 'texture',
                                assetRef: {
                                  folderId: asset.folderId,
                                  relativePath: asset.relativePath,
                                  name: asset.cleanName
                                },
                                fillColor: undefined
                              });
                            }
                            onPickRoofTextureAsset?.(asset);
                            onChangeRoofSettings({ roofMaterial: 'texture', useFlatColor: false });
                          }}
                          onOpenAdvancedLibrary={onOpenAdvancedLibrary}
                          emptyHint="Conecta un pack con texturas de Terreno o Patrones."
                          maxHeightClass="max-h-44"
                        />
                      )}
                    </>
                  );
                })()}
              </>
            )}

            <div className="space-y-2.5 rounded-lg bg-slate-950/75 border border-slate-800 p-2.5">
              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Escala</span>
                  <span className="font-mono text-violet-300">
                    {(selectedRoof ? selectedRoof.scale : roofSettings.scale).toFixed(2)}×
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Escala del tejado"
                  min={0.25}
                  max={4}
                  step={0.05}
                  value={selectedRoof ? selectedRoof.scale : roofSettings.scale}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (selectedRoof && onUpdateSelectedRoof) onUpdateSelectedRoof({ scale: val });
                    else onChangeRoofSettings({ scale: val });
                  }}
                  className="w-full accent-violet-500"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Opacidad</span>
                  <span className="font-mono text-violet-300">
                    {Math.round((selectedRoof ? selectedRoof.opacity : roofSettings.opacity) * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Opacidad del tejado"
                  min={0.2}
                  max={1}
                  step={0.05}
                  value={selectedRoof ? selectedRoof.opacity : roofSettings.opacity}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (selectedRoof && onUpdateSelectedRoof) onUpdateSelectedRoof({ opacity: val });
                    else onChangeRoofSettings({ opacity: val });
                  }}
                  className="w-full accent-violet-500"
                />
              </div>

              <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedRoof ? selectedRoof.castShadow : roofSettings.castShadow}
                  onChange={(e) => {
                    const val = e.target.checked;
                    if (selectedRoof && onUpdateSelectedRoof) onUpdateSelectedRoof({ castShadow: val });
                    else onChangeRoofSettings({ castShadow: val });
                  }}
                  className="accent-violet-500 w-3.5 h-3.5"
                />
                <span>Sombra proyectada</span>
              </label>

              {selectedRoof && onDeleteRoof && (
                <button
                  type="button"
                  onClick={() => onDeleteRoof(selectedRoof.id)}
                  className="w-full py-1.5 px-2 rounded-lg bg-rose-900/75 hover:bg-rose-800 border border-rose-600/60 text-rose-100 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Borrar tejado seleccionado</span>
                </button>
              )}
            </div>

            {roofsList.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                  Tejados ({roofsList.length})
                </div>
                {roofsList.map((roof, idx) => {
                  const isSel = roof.id === selectedRoofId;
                  return (
                    <div
                      key={roof.id}
                      onClick={() => {
                        onSelectTool('roof_select');
                        onSelectRoof?.(roof.id);
                      }}
                      className={`px-2 py-1.5 rounded-lg border flex items-center justify-between gap-2 cursor-pointer ${
                        isSel
                          ? 'bg-violet-950/65 border-violet-400 text-white'
                          : 'bg-slate-950/75 border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold truncate">
                          {idx + 1}. {roof.name}
                        </div>
                        <div className="text-[9px] text-slate-400">
                          {roof.kind === 'object' ? 'Objeto tejado' : 'Zona tejado'} · contorno {roof.contour.length} v.
                        </div>
                      </div>
                      {onDeleteRoof && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteRoof(roof.id);
                          }}
                          className="p-1 rounded hover:bg-rose-900/70 text-slate-400 hover:text-rose-200 cursor-pointer shrink-0"
                          title="Borrar tejado"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : activeLevel === 1 ? (
          <TerrainPanelSection
            mapDoc={mapDoc}
            activeTool={activeTool}
            onSelectTool={onSelectTool}
            brushSettings={brushSettings}
            onChangeBrushSettings={onChangeBrushSettings}
            onSelectTerrainSlot={onSelectTerrainSlot}
            onAssignAssetToSlot={onAssignTerrainAssetToSlot}
            onUpdateSlotScale={onUpdateSlotScale}
            onClearTerrainSlot={onClearTerrainSlot}
            onFillWholeMapWithActiveSlot={onFillWholeMapWithActiveSlot}
            onToggleVoidBackground={onToggleVoidBackground}
            onToggleCropToContentOnExport={onToggleCropToContentOnExport}
            terrainAssets={terrainAssets}
            folderHandles={folderHandles}
          />
        ) : activeLevel === 2 ? (
          <ObjectBrushPanelSection
            layer="exterior"
            activeTool={activeTool}
            onSelectTool={onSelectTool}
            objectAssets={objectAssets}
            folderHandles={folderHandles}
            settings={objectBrushSettings}
            onChangeSettings={onChangeObjectBrushSettings}
            onPickObjectAsset={onPickObjectAsset}
            layerObjects={allObjects.filter((o) => o.layer === 'exterior')}
            selectedObjectIds={selectedObjectIds}
            onRotateSelectedObjects={onRotateSelectedObjects}
            onScaleSelectedObject={onScaleSelectedObject}
            onChangeSelectedObjectsTone={onChangeSelectedObjectsTone}
            onResetSelectedObjectsTone={onResetSelectedObjectsTone}
            onToggleSelectedObjectsShadow={onToggleSelectedObjectsShadow}
            onDuplicateSelectedObjects={onDuplicateSelectedObjects}
            onDeleteSelectedObjects={onDeleteSelectedObjects}
            onCreateWallsAroundSelectedObject={onCreateWallsAroundSelectedObject}
            onOpenAdvancedLibrary={onOpenAdvancedLibrary}
          />
        ) : activeLevel === 3 ? (
          <>
            {/* Arriba: texturas de Suelos / Patrones */}
            <ContextualAssetGrid
              title="Texturas de suelos"
              assets={patternAssets}
              toolType="pattern"
              folderHandles={folderHandles}
              selectedRefs={
                selectedPattern?.assetRef
                  ? [selectedPattern.assetRef]
                  : patternSettings.assetRef
                  ? [patternSettings.assetRef]
                  : []
              }
              onSelectAsset={(asset) => onPickPatternAsset(asset)}
              onOpenAdvancedLibrary={onOpenAdvancedLibrary}
              emptyHint="No hay texturas de Patrones de suelo cargadas todavía."
            />

            {/* Modos de Suelos: Pincel libre principal + Rectángulo, Forma libre, Casillas y Editar */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                Patrones de suelo
              </div>
              <button
                type="button"
                onClick={() => onSelectTool('floor_brush')}
                className={`w-full py-2 px-2.5 rounded-lg border flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer transition-colors ${
                  activeTool === 'floor_brush'
                    ? 'bg-indigo-600/45 border-indigo-400 text-white shadow'
                    : 'bg-slate-950/75 border-slate-700 text-slate-300 hover:text-white hover:border-slate-500'
                }`}
              >
                <Paintbrush className="w-3.5 h-3.5" />
                <span>Pincel de suelos (principal)</span>
              </button>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'pattern_rect', label: 'Rect.', icon: Square },
                    { id: 'pattern_poly', label: 'Libre', icon: Pentagon },
                    { id: 'floor_tile_brush', label: 'Casillas', icon: GridIcon },
                    { id: 'pattern_select', label: 'Editar', icon: MousePointer2 }
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = activeTool === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectTool(item.id)}
                      className={`py-1.5 px-1 rounded-lg border flex flex-col items-center gap-0.5 text-[10px] font-semibold cursor-pointer transition-colors ${
                        active
                          ? 'bg-indigo-600/40 border-indigo-400 text-white'
                          : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[10px] text-slate-400 leading-snug">
                {activeTool === 'floor_brush'
                  ? 'Arrastra para pintar suelo con bordes suaves sobre el terreno · Clic derecho o Alt borra · [ y ] tamaño.'
                  : activeTool === 'floor_tile_brush'
                  ? 'Arrastra para rellenar casillas completas de la cuadrícula · Clic derecho o Alt borra casillas.'
                  : activeTool === 'pattern_poly'
                  ? 'Clic para vértices (Shift: 0/45/90°, S: imán). Doble clic o Enter cierra.'
                  : activeTool === 'pattern_rect'
                  ? 'Arrastra para rellenar un rectángulo viendo la textura en vivo (S: imán a la cuadrícula).'
                  : 'Arrastra vértices o el punto medio para curvar. Doble clic añade punto; clic derecho o Supr lo borra.'}
              </p>
            </div>

            {/* Controles del Pincel libre de Suelos */}
            {activeTool === 'floor_brush' ? (
              <div className="space-y-2.5 rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => onChangeFloorBrushSettings({ mode: 'paint' })}
                    className={`py-1.5 px-2 rounded-lg border flex items-center justify-center gap-1.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                      (floorBrushSettings.mode ?? 'paint') === 'paint'
                        ? 'bg-indigo-600/45 border-indigo-400 text-white'
                        : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                    }`}
                    title="Pintar suelo (tecla E alterna con Goma)"
                  >
                    <Paintbrush className="w-3.5 h-3.5 shrink-0" />
                    <span>Pincel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeFloorBrushSettings({ mode: 'erase' })}
                    className={`py-1.5 px-2 rounded-lg border flex items-center justify-center gap-1.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                      floorBrushSettings.mode === 'erase'
                        ? 'bg-rose-600/45 border-rose-400 text-white'
                        : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                    }`}
                    title="Goma de suelos (tecla E alterna con Pincel)"
                  >
                    <Eraser className="w-3.5 h-3.5 shrink-0" />
                    <span>Goma (E)</span>
                  </button>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-300">Tamaño ([ / ])</span>
                    <span className="font-mono text-indigo-300">
                      {floorBrushSettings.sizeCells.toFixed(1)} cas.
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Tamaño del pincel de suelos"
                    min={0.5}
                    max={8}
                    step={0.25}
                    value={floorBrushSettings.sizeCells}
                    onChange={(e) =>
                      onChangeFloorBrushSettings({ sizeCells: Number(e.target.value) })
                    }
                    className="w-full accent-indigo-500"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-300">Suavidad / dureza</span>
                    <span className="font-mono text-indigo-300">
                      {Math.round(floorBrushSettings.hardness * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Dureza del pincel de suelos"
                    min={0}
                    max={1}
                    step={0.05}
                    value={floorBrushSettings.hardness}
                    onChange={(e) =>
                      onChangeFloorBrushSettings({ hardness: Number(e.target.value) })
                    }
                    className="w-full accent-indigo-500"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-300">Opacidad</span>
                    <span className="font-mono text-indigo-300">
                      {Math.round(floorBrushSettings.opacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Opacidad del pincel de suelos"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={floorBrushSettings.opacity}
                    onChange={(e) =>
                      onChangeFloorBrushSettings({ opacity: Number(e.target.value) })
                    }
                    className="w-full accent-indigo-500"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-300">Escala de textura</span>
                    <span className="font-mono text-indigo-300">{activeScale.toFixed(2)}×</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Escala del pincel de suelos"
                    min={0.25}
                    max={4}
                    step={0.05}
                    value={activeScale}
                    onChange={(e) => updatePatternControl({ scale: Number(e.target.value) })}
                    className="w-full accent-indigo-500"
                  />
                </div>

                {(mapDoc.floorBrush?.layers?.length ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={onClearFloorBrush}
                    className="w-full py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-rose-900/70 border border-slate-700 text-slate-200 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-rose-300" />
                    <span>Limpiar pincel de suelos</span>
                  </button>
                )}
              </div>
            ) : (
            /* Propiedades del suelo / patrón (Rectángulo, Forma libre, Casillas o Editar) */
            <div className="space-y-2.5 rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Rotación</span>
                  <span className="font-mono text-indigo-300">{Math.round(activeRotation)}°</span>
                </div>
                <input
                  type="range"
                  aria-label="Rotación del patrón"
                  min={0}
                  max={360}
                  step={5}
                  value={activeRotation}
                  onChange={(e) => updatePatternControl({ rotationDeg: Number(e.target.value) })}
                  className="w-full accent-indigo-500"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Escala</span>
                  <span className="font-mono text-indigo-300">{activeScale.toFixed(2)}×</span>
                </div>
                <input
                  type="range"
                  aria-label="Escala del patrón"
                  min={0.25}
                  max={4}
                  step={0.05}
                  value={activeScale}
                  onChange={(e) => updatePatternControl({ scale: Number(e.target.value) })}
                  className="w-full accent-indigo-500"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Opacidad</span>
                  <span className="font-mono text-indigo-300">{Math.round(activeOpacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  aria-label="Opacidad del patrón"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={activeOpacity}
                  onChange={(e) => updatePatternControl({ opacity: Number(e.target.value) })}
                  className="w-full accent-indigo-500"
                />
              </div>

              {activeTool !== 'floor_tile_brush' && (
                <>
                  <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={activeSoftEdge}
                      onChange={(e) => updatePatternControl({ softEdge: e.target.checked })}
                      className="accent-indigo-500 w-3.5 h-3.5"
                    />
                    <span>Borde suave</span>
                  </label>

                  {activeSoftEdge && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px]">
                        <span className="text-slate-400">Suavizado del borde</span>
                        <span className="font-mono text-indigo-300">{Math.round(activeSoftEdgePx)} px</span>
                      </div>
                      <input
                        type="range"
                        min={6}
                        max={80}
                        step={2}
                        value={activeSoftEdgePx}
                        onChange={(e) => updatePatternControl({ softEdgePx: Number(e.target.value) })}
                        className="w-full accent-indigo-500"
                      />
                    </div>
                  )}
                </>
              )}

              {selectedPattern && (
                <button
                  type="button"
                  onClick={() => onDeletePattern(selectedPattern.id)}
                  className="w-full py-1.5 px-2 rounded-lg bg-rose-900/70 hover:bg-rose-800 border border-rose-600/60 text-rose-100 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Borrar patrón seleccionado</span>
                </button>
              )}

              {floorTilesCount > 0 && (
                <button
                  type="button"
                  onClick={onClearFloorTiles}
                  className="w-full py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-rose-900/70 border border-slate-700 text-slate-200 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 text-rose-300" />
                  <span>Limpiar casillas pintadas ({floorTilesCount})</span>
                </button>
              )}
            </div>
            )}

            {/* Lista de patrones colocados */}
            {mapDoc.floorPatterns.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                  Patrones colocados ({mapDoc.floorPatterns.length})
                </div>
                <div className="space-y-1">
                  {mapDoc.floorPatterns.map((pat, idx) => {
                    const isSel = pat.id === selectedPatternId;
                    return (
                      <div
                        key={pat.id}
                        onClick={() => {
                          onSelectTool('pattern_select');
                          onSelectPattern(pat.id);
                        }}
                        className={`px-2 py-1.5 rounded-lg border flex items-center justify-between gap-2 cursor-pointer ${
                          isSel
                            ? 'bg-indigo-950/60 border-indigo-400 text-white'
                            : 'bg-slate-950/75 border-slate-800 text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold truncate">
                            {idx + 1}. {pat.assetRef.name || pat.assetRef.relativePath.split('/').pop()}
                          </div>
                          <div className="text-[9px] text-slate-400">
                            {pat.kind === 'rectangle' ? 'Rectángulo' : `Polígono (${pat.points.length} v.)`}
                            {pat.softEdge ? ' · Borde suave' : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeletePattern(pat.id);
                          }}
                          className="p-1 rounded hover:bg-rose-900/70 text-slate-400 hover:text-rose-200 cursor-pointer shrink-0"
                          title="Borrar patrón"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : activeLevel === 4 ? (
          <>
            {/* 4 pestañas pequeñas dentro del Nivel 4: Habitación · Paredes · Puertas · Cuevas */}
            <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-slate-950 border border-slate-800">
              <button
                type="button"
                onClick={() => {
                  if (level4Subtab !== 'room') onSelectTool('room_rect');
                }}
                className={`py-1.5 px-0.5 rounded-md text-[10px] font-semibold flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  level4Subtab === 'room'
                    ? 'bg-amber-600 text-white shadow'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
                title="Crea de golpe el suelo y las paredes cerradas de una habitación"
              >
                <Home className="w-3.5 h-3.5" />
                <span>Habitación</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (level4Subtab !== 'wall') onSelectTool('wall_draw');
                }}
                className={`py-1.5 px-0.5 rounded-md text-[10px] font-semibold flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  level4Subtab === 'wall'
                    ? 'bg-rose-600 text-white shadow'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                <BrickWall className="w-3.5 h-3.5" />
                <span>Paredes</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (level4Subtab !== 'portal') onSelectTool('portal_place');
                }}
                className={`py-1.5 px-0.5 rounded-md text-[10px] font-semibold flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  level4Subtab === 'portal'
                    ? 'bg-cyan-600 text-white shadow'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                <DoorOpen className="w-3.5 h-3.5" />
                <span>Puertas</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (level4Subtab !== 'cave') onSelectTool('cave_brush');
                }}
                className={`py-1.5 px-0.5 rounded-md text-[10px] font-semibold flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  level4Subtab === 'cave'
                    ? 'bg-emerald-600 text-white shadow'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                <Mountain className="w-3.5 h-3.5" />
                <span>Cuevas</span>
              </button>
            </div>

            {level4Subtab === 'room' ? (
              <>
                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        { id: 'room_rect', label: 'Rectángulo', icon: Square },
                        { id: 'room_poly', label: 'Polígono', icon: Pentagon }
                      ] as const
                    ).map((item) => {
                      const Icon = item.icon;
                      const active = activeTool === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => onSelectTool(item.id)}
                          className={`py-1.5 px-2 rounded-lg border flex items-center justify-center gap-1.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                            active
                              ? 'bg-amber-600/40 border-amber-400 text-white'
                              : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[10px] text-slate-400 leading-snug">
                    {mapDoc.baseImage
                      ? 'Sobre imagen base: crea solo paredes de visión (sin suelo) con imán a media casilla.'
                      : activeTool === 'room_rect'
                      ? 'Arrastra para crear de golpe suelo + 4 paredes cerradas con visión bloqueada (S: imán a cuadrícula).'
                      : 'Haz clic en los vértices y cierra en el 1.er punto (o doble clic / Enter) para crear suelo + paredes cerradas.'}
                  </p>
                  {onToggleRoomCreateRoof && (
                    <div className="space-y-1.5 rounded-lg bg-violet-950/40 border border-violet-500/40 p-2">
                      <label className="flex items-center gap-2 text-[11px] text-violet-100 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={roomCreateRoof}
                          onChange={(e) => onToggleRoomCreateRoof(e.target.checked)}
                          className="accent-violet-400"
                        />
                        <span>Crear también tejado con esta forma</span>
                      </label>
                      {roomCreateRoof && roofSettings && onChangeRoofSettings && (() => {
                        const roomMat = roofSettings.roofMaterial ?? 'tiles';
                        const roomColor =
                          roofSettings.roofColor ||
                          roofSettings.fillColor ||
                          DEFAULT_ROOF_COLOR_BY_MATERIAL[roomMat];
                        return (
                          <div className="space-y-1.5 pt-1 border-t border-violet-500/30">
                            <div className="flex flex-wrap gap-1">
                              {ROOF_STYLE_OPTIONS.map((st) => (
                                <button
                                  key={st.id}
                                  type="button"
                                  onClick={() => onChangeRoofSettings({ roofStyle: st.id })}
                                  className={`py-1 px-2 rounded border text-[10px] font-semibold cursor-pointer ${
                                    (roofSettings.roofStyle ?? 'gable') === st.id
                                      ? 'bg-violet-600 border-violet-300 text-white'
                                      : 'bg-slate-900/80 border-slate-700 text-slate-300 hover:text-white'
                                  }`}
                                >
                                  {st.label}
                                </button>
                              ))}
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {ROOF_MATERIAL_OPTIONS.map((mat) => (
                                <button
                                  key={mat.id}
                                  type="button"
                                  title={mat.label}
                                  onClick={() =>
                                    onChangeRoofSettings({
                                      roofMaterial: mat.id,
                                      roofColor: DEFAULT_ROOF_COLOR_BY_MATERIAL[mat.id],
                                      fillColor: DEFAULT_ROOF_COLOR_BY_MATERIAL[mat.id]
                                    })
                                  }
                                  className={`py-1 px-2 rounded border text-[10px] font-semibold flex items-center gap-1 cursor-pointer ${
                                    roomMat === mat.id
                                      ? 'bg-violet-600 border-violet-300 text-white'
                                      : 'bg-slate-900/80 border-slate-700 text-slate-300 hover:text-white'
                                  }`}
                                >
                                  <span
                                    className="w-2 h-2 rounded-full border border-white/30 shrink-0"
                                    style={{ backgroundColor: mat.defaultColor }}
                                  />
                                  <span>{mat.label}</span>
                                </button>
                              ))}
                            </div>
                            {roomMat !== 'texture' && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                {(ROOF_COLOR_SWATCHES_BY_MATERIAL[roomMat] || []).map((sw) => (
                                  <button
                                    key={sw.hex}
                                    type="button"
                                    title={sw.label}
                                    aria-label={`Color tejado sala ${sw.label}`}
                                    onClick={() =>
                                      onChangeRoofSettings({ roofColor: sw.hex, fillColor: sw.hex })
                                    }
                                    style={{ backgroundColor: sw.hex }}
                                    className={`w-4 h-4 rounded-full border cursor-pointer shrink-0 ${
                                      roomColor.toLowerCase() === sw.hex.toLowerCase()
                                        ? 'border-white ring-2 ring-violet-400'
                                        : 'border-slate-500 hover:border-white'
                                    }`}
                                  />
                                ))}
                                <input
                                  type="color"
                                  aria-label="Color libre del tejado de la sala"
                                  title="Elegir color personalizado"
                                  value={roomColor.slice(0, 7)}
                                  onChange={(e) =>
                                    onChangeRoofSettings({
                                      roofColor: e.target.value,
                                      fillColor: e.target.value
                                    })
                                  }
                                  className="w-6 h-5 rounded border border-slate-600 bg-slate-900 cursor-pointer shrink-0"
                                />
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>

                {!mapDoc.baseImage && (
                  <>
                    <ContextualAssetGrid
                      title="Pared de la habitación"
                      assets={wallAssets}
                      toolType="wall"
                      folderHandles={folderHandles}
                      selectedRefs={wallSettings.assetRef ? [wallSettings.assetRef] : []}
                      onSelectAsset={(asset) => onPickWallAsset(asset)}
                      onOpenAdvancedLibrary={onOpenAdvancedLibrary}
                      emptyHint="Elige una textura de Pared."
                      maxHeightClass="max-h-36"
                    />

                    <ContextualAssetGrid
                      title="Suelo de la habitación"
                      assets={patternAssets}
                      toolType="pattern"
                      folderHandles={folderHandles}
                      selectedRefs={patternSettings.assetRef ? [patternSettings.assetRef] : []}
                      onSelectAsset={(asset) => onPickPatternAsset(asset)}
                      onOpenAdvancedLibrary={onOpenAdvancedLibrary}
                      emptyHint="Elige una textura de Suelo (opcional)."
                      maxHeightClass="max-h-36"
                    />
                  </>
                )}

                <div className="space-y-2 rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-300">Tipo de pared</div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: 'wall', label: 'Muro', hint: '———', title: 'Muro alto: bloquea vista, luz y paso' },
                          { id: 'low', label: 'Valla baja', hint: '- - -', title: 'NO bloquea vista ni luz, SÍ bloquea el paso' },
                          { id: 'window', label: 'Ventana', hint: '· · ·', title: 'NO bloquea vista ni luz, SÍ bloquea el paso' }
                        ] as const
                      ).map((opt) => {
                        const active = (wallSettings.kind ?? 'wall') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            title={opt.title}
                            onClick={() => onChangeWallSettings({ kind: opt.id })}
                            className={`py-1.5 px-1 rounded-lg border text-center cursor-pointer transition-colors ${
                              active
                                ? opt.id === 'low'
                                  ? 'bg-amber-600/40 border-amber-400 text-white'
                                  : opt.id === 'window'
                                  ? 'bg-sky-600/40 border-sky-400 text-white'
                                  : 'bg-rose-600/40 border-rose-400 text-white'
                                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                            }`}
                          >
                            <div className="text-[10px] font-bold leading-tight">{opt.label}</div>
                            <div className="text-[9px] font-mono opacity-80">{opt.hint}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-300">Grosor de pared</span>
                      <span className="font-mono text-amber-300">{Math.round(wallSettings.thicknessPx)} px</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Grosor de pared de la habitación"
                      min={16}
                      max={128}
                      step={4}
                      value={wallSettings.thicknessPx}
                      onChange={(e) => onChangeWallSettings({ thicknessPx: Number(e.target.value) })}
                      className="w-full accent-amber-500"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={wallSettings.castShadow}
                      onChange={(e) => onChangeWallSettings({ castShadow: e.target.checked })}
                      className="accent-amber-500 w-3.5 h-3.5"
                    />
                    <span>Sombra suave al suelo</span>
                  </label>
                </div>
              </>
            ) : level4Subtab === 'wall' ? (
              <>
                {/* Opción Sin textura (solo visión) — seleccionada por defecto en mapas con imagen base */}
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onChangeWallSettings({ assetRef: null });
                      if (selectedWall) {
                        onUpdateSelectedWall({
                          assetRef: { folderId: '', relativePath: '' },
                          castShadow: false
                        });
                      }
                    }}
                    aria-pressed={
                      selectedWall
                        ? !(selectedWall.assetRef?.folderId && selectedWall.assetRef?.relativePath)
                        : !wallSettings.assetRef
                    }
                    className={`w-full px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center justify-between cursor-pointer transition-colors ${
                      (selectedWall
                        ? !(selectedWall.assetRef?.folderId && selectedWall.assetRef?.relativePath)
                        : !wallSettings.assetRef)
                        ? 'bg-rose-600/25 border-rose-400/80 text-rose-100'
                        : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <span>
                      Sin textura (solo visión)
                      {(selectedWall
                        ? !(selectedWall.assetRef?.folderId && selectedWall.assetRef?.relativePath)
                        : !wallSettings.assetRef)
                        ? ' ✓'
                        : ''}
                    </span>
                    <span className="text-[9px] text-slate-400">Invisible al exportar</span>
                  </button>
                </div>

                <ContextualAssetGrid
                  title={
                    mapDoc.baseImage
                      ? 'Texturas de paredes (opcional)'
                      : 'Texturas de paredes'
                  }
                  assets={wallAssets}
                  toolType="wall"
                  folderHandles={folderHandles}
                  selectedRefs={
                    selectedWall?.assetRef?.folderId && selectedWall?.assetRef?.relativePath
                      ? [selectedWall.assetRef]
                      : wallSettings.assetRef
                      ? [wallSettings.assetRef]
                      : []
                  }
                  onSelectAsset={(asset) => onPickWallAsset(asset)}
                  onOpenAdvancedLibrary={onOpenAdvancedLibrary}
                  emptyHint={
                    mapDoc.baseImage
                      ? 'En mapas desde imagen no necesitas textura: traza directamente paredes de visión.'
                      : 'Sin texturas cargadas: puedes trazar paredes de solo visión igualmente.'
                  }
                  maxHeightClass={mapDoc.baseImage ? 'max-h-32' : 'max-h-48'}
                />

                <div className="space-y-1.5">
                  <div className={`grid ${mapDoc.baseImage ? 'grid-cols-4' : 'grid-cols-3'} gap-1`}>
                    {(
                      [
                        { id: 'wall_draw', label: 'Puntos', icon: BrickWall },
                        { id: 'wall_rect', label: 'Sala', icon: Square },
                        ...(mapDoc.baseImage
                          ? ([{ id: 'wall_wand', label: 'Varita', icon: Wand2 }] as const)
                          : []),
                        { id: 'wall_select', label: 'Editar', icon: MousePointer2 }
                      ] as const
                    ).map((item) => {
                      const Icon = item.icon;
                      const active = activeTool === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => onSelectTool(item.id)}
                          className={`py-1.5 px-1 rounded-lg border flex flex-col items-center gap-0.5 text-[10px] font-semibold cursor-pointer transition-colors ${
                            active
                              ? 'bg-rose-600/35 border-rose-400 text-white'
                              : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[10px] text-slate-400 leading-snug">
                    {activeTool === 'wall_draw'
                      ? 'Clic punto a punto (Shift: 0/45/90°, S: imán). Doble clic o Enter termina.'
                      : activeTool === 'wall_rect'
                      ? 'Arrastra para crear una habitación rectangular cerrada.'
                      : 'Arrastra vértices o el punto medio para curvar. Doble clic añade punto.'}
                  </p>
                </div>

                <div className="space-y-2.5 rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300 font-semibold">Tipo de pared</span>
                      <span className="text-[10px] text-slate-400">
                        {(selectedWall?.kind ?? wallSettings.kind ?? 'wall') === 'wall'
                          ? 'Vista + luz + paso'
                          : 'Solo paso (sin vista/luz)'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: 'wall', label: 'Muro', hint: '———', title: 'Muro alto: bloquea vista, luz y paso' },
                          { id: 'low', label: 'Valla baja', hint: '- - -', title: 'Valla baja / murete: NO bloquea vista ni luz, SÍ bloquea el paso' },
                          { id: 'window', label: 'Ventana', hint: '· · ·', title: 'Ventana: NO bloquea vista ni luz, SÍ bloquea el paso' }
                        ] as const
                      ).map((opt) => {
                        const currentKind = selectedWall?.kind ?? wallSettings.kind ?? 'wall';
                        const active = currentKind === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            title={opt.title}
                            onClick={() => updateWallControl({ kind: opt.id })}
                            className={`py-1.5 px-1 rounded-lg border text-center cursor-pointer transition-colors ${
                              active
                                ? opt.id === 'low'
                                  ? 'bg-amber-600/40 border-amber-400 text-white'
                                  : opt.id === 'window'
                                  ? 'bg-sky-600/40 border-sky-400 text-white'
                                  : 'bg-rose-600/40 border-rose-400 text-white'
                                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                            }`}
                          >
                            <div className="text-[10px] font-bold leading-tight">{opt.label}</div>
                            <div className="text-[9px] font-mono opacity-80">{opt.hint}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-300">Grosor</span>
                      <span className="font-mono text-rose-300">{Math.round(activeWallThickness)} px</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Grosor de la pared"
                      min={16}
                      max={160}
                      step={4}
                      value={activeWallThickness}
                      onChange={(e) => updateWallControl({ thicknessPx: Number(e.target.value) })}
                      className="w-full accent-rose-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-300">Opacidad</span>
                      <span className="font-mono text-rose-300">{Math.round(activeWallOpacity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Opacidad de la pared"
                      min={0.2}
                      max={1}
                      step={0.05}
                      value={activeWallOpacity}
                      onChange={(e) => updateWallControl({ opacity: Number(e.target.value) })}
                      className="w-full accent-rose-500"
                    />
                  </div>

                  <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={activeWallCastShadow}
                      onChange={(e) => updateWallControl({ castShadow: e.target.checked })}
                      className="accent-rose-500 w-3.5 h-3.5"
                    />
                    <span>Sombra suave al suelo</span>
                  </label>

                  {selectedWall && (
                    <div className="space-y-1.5 pt-1 border-t border-slate-800">
                      <button
                        type="button"
                        onClick={onToggleSelectedWallClosed}
                        className="w-full py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        {selectedWall.closed ? (
                          <>
                            <Unlock className="w-3.5 h-3.5 text-amber-300" />
                            <span>Abrir forma</span>
                          </>
                        ) : (
                          <>
                            <Lock className="w-3.5 h-3.5 text-emerald-300" />
                            <span>Cerrar forma</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={!canSplitWall}
                        onClick={onSplitSelectedWall}
                        title="Haz clic en un vértice de la pared para poder dividirla por ese punto"
                        className="w-full py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-700 text-slate-100 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Scissors className="w-3.5 h-3.5 text-sky-300" />
                        <span>
                          {selectedWallVertexIndex !== null
                            ? `Dividir pared en vértice #${selectedWallVertexIndex + 1}`
                            : 'Dividir pared (selecciona un vértice)'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteWall(selectedWall.id)}
                        className="w-full py-1.5 px-2 rounded-lg bg-rose-900/70 hover:bg-rose-800 border border-rose-600/60 text-rose-100 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Borrar pared seleccionada</span>
                      </button>
                    </div>
                  )}
                </div>

                {wallsList.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                      Paredes ({wallsList.length})
                    </div>
                    {wallsList.map((w, idx) => {
                      const isSel = w.id === selectedWallId;
                      return (
                        <div
                          key={w.id}
                          onClick={() => {
                            onSelectTool('wall_select');
                            onSelectWall(w.id, null);
                          }}
                          className={`px-2 py-1.5 rounded-lg border flex items-center justify-between gap-2 cursor-pointer ${
                            isSel
                              ? 'bg-rose-950/60 border-rose-400 text-white'
                              : 'bg-slate-950/75 border-slate-800 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold truncate">
                              {idx + 1}. {w.assetRef?.name || 'Pared sin textura'}
                            </div>
                            <div className="text-[9px] text-slate-400">
                              {w.points.length} pts · {w.closed ? 'Cerrada' : 'Abierta'} ·{' '}
                              {w.solidSegments?.length ?? 0} seg. LoS
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteWall(w.id);
                            }}
                            className="p-1 rounded hover:bg-rose-900/70 text-slate-400 hover:text-rose-200 cursor-pointer shrink-0"
                            title="Borrar pared"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : level4Subtab === 'portal' ? (
              <>
                <ContextualAssetGrid
                  title="Puertas y ventanas"
                  assets={portalAssets}
                  toolType="portal"
                  folderHandles={folderHandles}
                  selectedRefs={
                    selectedPortal?.assetRef?.relativePath
                      ? [selectedPortal.assetRef]
                      : portalSettings.assetRef
                      ? [portalSettings.assetRef]
                      : []
                  }
                  onSelectAsset={(asset) => onPickPortalAsset(asset)}
                  onOpenAdvancedLibrary={onOpenAdvancedLibrary}
                  emptyHint="No hay texturas de Puertas y ventanas cargadas todavía."
                  maxHeightClass="max-h-48"
                />

                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        { id: 'portal_place', label: 'Colocar', icon: DoorOpen },
                        { id: 'portal_select', label: 'Editar', icon: MousePointer2 }
                      ] as const
                    ).map((item) => {
                      const Icon = item.icon;
                      const active = activeTool === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => onSelectTool(item.id)}
                          className={`py-1.5 px-1 rounded-lg border flex flex-col items-center gap-0.5 text-[10px] font-semibold cursor-pointer transition-colors ${
                            active
                              ? 'bg-cyan-600/35 border-cyan-400 text-white'
                              : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Opción Puerta suelta (sin pared) */}
                  <label className="flex items-start gap-2 rounded-lg bg-slate-950/80 border border-slate-800 hover:border-cyan-500/60 px-2.5 py-2 text-[11px] text-slate-100 cursor-pointer transition-colors">
                    <input
                      type="checkbox"
                      checked={portalSettings.freestanding}
                      onChange={(e) => onChangePortalSettings({ freestanding: e.target.checked })}
                      className="accent-cyan-500 w-3.5 h-3.5 mt-0.5 shrink-0"
                    />
                    <span className="leading-snug">
                      <strong className="block text-cyan-200">Puerta suelta (sin pared)</strong>
                      <span className="text-[10px] text-slate-400">
                        Coloca un portal libre en cualquier punto con giro libre (se exporta al VTT).
                      </span>
                    </span>
                  </label>

                  {wallsList.length === 0 && !portalSettings.freestanding && (
                    <div className="rounded-lg bg-amber-950/50 border border-amber-500/60 p-2 space-y-1.5 text-[10px] text-amber-100">
                      <p className="leading-snug">
                        Este mapa aún no tiene paredes. Dibuja una pared primero o activa <strong>Puerta suelta</strong>.
                      </p>
                      <button
                        type="button"
                        onClick={() => onSelectTool('wall_draw')}
                        className="w-full py-1 px-2 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <BrickWall className="w-3.5 h-3.5" />
                        <span>Ir a Paredes</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="space-y-2.5 rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => updatePortalControl({ kind: 'door' })}
                      className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                        activePortalKind === 'door'
                          ? 'bg-sky-600/40 border-sky-400 text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      Puerta
                    </button>
                    <button
                      type="button"
                      onClick={() => updatePortalControl({ kind: 'window' })}
                      className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                        activePortalKind === 'window'
                          ? 'bg-emerald-600/40 border-emerald-400 text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      Ventana
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => updatePortalControl({ isOpen: false })}
                      className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                        !activePortalIsOpen
                          ? 'bg-slate-700 border-slate-400 text-white'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <DoorClosed className="w-3.5 h-3.5" />
                      <span>Cerrada</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => updatePortalControl({ isOpen: true })}
                      className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                        activePortalIsOpen
                          ? 'bg-amber-600/40 border-amber-400 text-amber-100'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <DoorOpen className="w-3.5 h-3.5" />
                      <span>Abierta</span>
                    </button>
                  </div>

                  {(() => {
                    const ppg = Math.max(16, mapDoc.pixelsPerGrid || 256);
                    const activePortalWidthCells = selectedPortal
                      ? Math.round((selectedPortal.widthPx / ppg) * 100) / 100
                      : Math.round((portalSettings.widthCells ?? 1) * 100) / 100;
                    const activePortalWidthPxEffective = Math.round(activePortalWidthCells * ppg * 100) / 100;
                    const applyPortalWidthCells = (rawCells: number) => {
                      const clampedCells = Math.max(0.5, Math.min(12, Math.round(rawCells * 2) / 2));
                      const nextPx = Math.round(clampedCells * ppg * 100) / 100;
                      if (selectedPortal) {
                        onUpdateSelectedPortal({ widthPx: nextPx });
                      } else {
                        onChangePortalSettings({ widthCells: clampedCells, widthPx: nextPx });
                      }
                    };
                    return (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <label htmlFor="portal-width-cells-input" className="text-slate-300">
                            Ancho (casillas)
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              id="portal-width-cells-input"
                              type="number"
                              aria-label="Ancho (casillas)"
                              min={0.5}
                              max={12}
                              step={0.5}
                              value={activePortalWidthCells}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val) && val >= 0.5) {
                                  applyPortalWidthCells(val);
                                }
                              }}
                              className="w-16 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-right font-mono text-cyan-300"
                            />
                            <span className="font-mono text-[10px] text-slate-400">
                              ({Math.round(activePortalWidthPxEffective)} px)
                            </span>
                          </div>
                        </div>
                        <input
                          type="range"
                          aria-label="Deslizador de ancho del portal en casillas"
                          min={0.5}
                          max={6}
                          step={0.5}
                          value={Math.min(6, Math.max(0.5, activePortalWidthCells))}
                          onChange={(e) => applyPortalWidthCells(Number(e.target.value))}
                          className="w-full accent-cyan-500"
                        />
                        <p className="text-[10px] text-slate-400 leading-snug">
                          Por defecto 1 casilla · Arrastra los extremos de la puerta para cambiar el ancho (imán a ½ casilla).
                        </p>
                      </div>
                    );
                  })()}

                  {activePortalFreestanding && (
                    <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-slate-300">
                          Ángulo <span className="text-[10px] text-slate-500">(Q / E / R)</span>
                        </span>
                        <span className="font-mono text-cyan-300">{activePortalAngleDeg}°</span>
                      </div>
                      <input
                        type="range"
                        aria-label="Ángulo de la puerta suelta"
                        min={0}
                        max={360}
                        step={5}
                        value={activePortalAngleDeg}
                        onChange={(e) => {
                          const deg = Number(e.target.value);
                          if (selectedPortal) {
                            onUpdateSelectedPortal({ angleRad: (deg * Math.PI) / 180 });
                          } else {
                            onChangePortalSettings({ angleDeg: deg });
                          }
                        }}
                        className="w-full accent-cyan-500"
                      />
                      <div className="grid grid-cols-3 gap-1">
                        {([-45, 45, 90] as const).map((delta) => (
                          <button
                            key={delta}
                            type="button"
                            onClick={() => {
                              const nextDeg = (((activePortalAngleDeg + delta) % 360) + 360) % 360;
                              if (selectedPortal) {
                                onUpdateSelectedPortal({ angleRad: (nextDeg * Math.PI) / 180 });
                              } else {
                                onChangePortalSettings({ angleDeg: nextDeg });
                              }
                            }}
                            className="py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-semibold text-slate-200 cursor-pointer"
                          >
                            {delta > 0 ? `+${delta}°` : `${delta}°`}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => updatePortalControl({ flipped180: !activePortalFlipped })}
                    className={`w-full py-1.5 px-2 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                      activePortalFlipped
                        ? 'bg-cyan-600/35 border-cyan-400 text-cyan-100'
                        : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                    }`}
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Girar 180°</span>
                  </button>

                  {selectedPortal && (
                    <button
                      type="button"
                      onClick={() => onDeletePortal(selectedPortal.id)}
                      className="w-full py-1.5 px-2 rounded-lg bg-rose-900/70 hover:bg-rose-800 border border-rose-600/60 text-rose-100 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        {isFreestandingPortal(selectedPortal)
                          ? 'Borrar puerta suelta'
                          : 'Borrar portal (cierra el muro)'}
                      </span>
                    </button>
                  )}
                </div>

                {portalsList.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                      Portales ({portalsList.length})
                    </div>
                    {portalsList.map((portal, idx) => {
                      const isSel = portal.id === selectedPortalId;
                      return (
                        <div
                          key={portal.id}
                          onClick={() => {
                            onSelectTool('portal_select');
                            onSelectPortal(portal.id);
                          }}
                          className={`px-2 py-1.5 rounded-lg border flex items-center justify-between gap-2 cursor-pointer ${
                            isSel
                              ? 'bg-cyan-950/60 border-cyan-400 text-white'
                              : 'bg-slate-950/75 border-slate-800 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold truncate">
                              {idx + 1}. {portal.kind === 'door' ? 'Puerta' : 'Ventana'}
                              {portal.assetRef?.name ? ` · ${portal.assetRef.name}` : ''}
                            </div>
                            <div className="text-[9px] text-slate-400">
                              {portal.isOpen ? 'Abierta' : 'Cerrada'} · {Math.round(portal.widthPx)} px
                              {isFreestandingPortal(portal) ? ' · Suelta' : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeletePortal(portal.id);
                            }}
                            className="p-1 rounded hover:bg-rose-900/70 text-slate-400 hover:text-rose-200 cursor-pointer shrink-0"
                            title="Borrar portal"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <>
                {/* Cuevas dentro del Nivel 4 */}
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      { id: 'cave_brush', label: 'Pincel cueva', icon: Mountain },
                      { id: 'cave_erase', label: 'Goma cueva', icon: Eraser }
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = activeTool === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectTool(item.id)}
                        className={`py-1.5 px-1 rounded-lg border flex flex-col items-center gap-0.5 text-[10px] font-semibold cursor-pointer transition-colors ${
                          active
                            ? 'bg-emerald-600/35 border-emerald-400 text-white'
                            : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-2.5 rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-300">Tamaño del pincel</span>
                      <span className="font-mono text-emerald-300">{caveSettings.sizeCells.toFixed(1)} cas.</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Tamaño del pincel de cueva"
                      min={0.5}
                      max={10}
                      step={0.5}
                      value={caveSettings.sizeCells}
                      onChange={(e) => onChangeCaveSettings({ sizeCells: Number(e.target.value) })}
                      className="w-full accent-emerald-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-300" htmlFor="cave-floor-slot-select">
                      Suelo interior de cueva
                    </label>
                    <select
                      id="cave-floor-slot-select"
                      value={caveFloorSlotIndex}
                      onChange={(e) => onUpdateCaveFloorSlot(Number(e.target.value))}
                      className="w-full rounded-md bg-slate-900 border border-slate-700 px-2 py-1 text-[11px] text-slate-100 focus:outline-none focus:border-emerald-500"
                    >
                      {mapDoc.terrain.slots.map((slot) => (
                        <option key={slot.index} value={slot.index}>
                          Ranura {slot.index + 1}:{' '}
                          {slot.assetRef?.name || (slot.index === 0 ? 'Suelo base' : 'Sin textura')}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-300">Irregularidad rocosa</span>
                      <span className="font-mono text-emerald-300">{Math.round(caveIrregularity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Irregularidad rocosa de la cueva"
                      min={0}
                      max={1}
                      step={0.05}
                      value={caveIrregularity}
                      onChange={(e) => onUpdateCaveIrregularity(Number(e.target.value))}
                      className="w-full accent-emerald-500"
                    />
                  </div>

                  <div className="rounded bg-slate-900/90 border border-slate-800 px-2 py-1.5 text-[10px] text-slate-300 flex items-center justify-between">
                    <span>Contornos: <strong>{caveContourCount}</strong></span>
                    <span>Segmentos LoS: <strong className="text-rose-300">{caveSolidCount}</strong></span>
                  </div>

                  {caveContourCount > 0 && (
                    <button
                      type="button"
                      onClick={onClearCave}
                      className="w-full py-1.5 px-2 rounded-lg bg-rose-900/70 hover:bg-rose-800 border border-rose-600/60 text-rose-100 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Limpiar toda la cueva</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        ) : activeLevel === 5 ? (
          <ObjectBrushPanelSection
            layer="interior"
            activeTool={activeTool}
            onSelectTool={onSelectTool}
            objectAssets={objectAssets}
            folderHandles={folderHandles}
            settings={objectBrushSettings}
            onChangeSettings={onChangeObjectBrushSettings}
            onPickObjectAsset={onPickObjectAsset}
            layerObjects={allObjects.filter((o) => o.layer === 'interior')}
            selectedObjectIds={selectedObjectIds}
            onRotateSelectedObjects={onRotateSelectedObjects}
            onScaleSelectedObject={onScaleSelectedObject}
            onChangeSelectedObjectsTone={onChangeSelectedObjectsTone}
            onResetSelectedObjectsTone={onResetSelectedObjectsTone}
            onToggleSelectedObjectsShadow={onToggleSelectedObjectsShadow}
            onDuplicateSelectedObjects={onDuplicateSelectedObjects}
            onDeleteSelectedObjects={onDeleteSelectedObjects}
            onCreateWallsAroundSelectedObject={onCreateWallsAroundSelectedObject}
            onOpenAdvancedLibrary={onOpenAdvancedLibrary}
          />
        ) : activeLevel === 6 ? (
          <>
            {/* Subpestañas del Nivel 6: Agua y líquidos · Caminos */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-950 border border-slate-800">
              <button
                type="button"
                onClick={() => onSelectTool('liquid_brush')}
                className={`py-1.5 px-2 rounded-md text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  activeTool === 'liquid_brush'
                    ? 'bg-cyan-600 text-white shadow'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                <Droplets className="w-3.5 h-3.5" />
                <span>Agua y líquidos</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!activeTool.startsWith('path_')) onSelectTool('path_draw');
                }}
                className={`py-1.5 px-2 rounded-md text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  activeTool !== 'liquid_brush'
                    ? 'bg-amber-600 text-white shadow'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                <Route className="w-3.5 h-3.5" />
                <span>Caminos</span>
              </button>
            </div>

            {activeTool === 'liquid_brush' ? (
              <>
                {/* Selector de tipo de líquido */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-cyan-300 uppercase tracking-wide">
                    Tipo de líquido
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {LIQUID_TYPES.map((lt) => {
                      const preset = LIQUID_PRESETS[lt];
                      const active = liquidBrushSettings.liquidType === lt;
                      return (
                        <button
                          key={lt}
                          type="button"
                          onClick={() => onChangeLiquidBrushSettings({ liquidType: lt })}
                          className={`p-2 rounded-lg border text-left cursor-pointer transition-colors ${
                            active
                              ? 'bg-cyan-950/60 border-cyan-400 text-white shadow'
                              : 'bg-slate-950/80 border-slate-800 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-bold text-[11px]">
                            <span
                              className="w-3 h-3 rounded-full border border-white/40 shrink-0"
                              style={{ backgroundColor: preset.swatchHex }}
                            />
                            <span className="truncate">{preset.label}</span>
                          </div>
                          <div className="text-[9px] text-slate-400 leading-tight mt-0.5 line-clamp-2">
                            {preset.description}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[10px] text-slate-400 leading-snug">
                    Arrastra para pintar ríos, lagos o fosos en tiempo real · Tecla E alterna Goma · [ y ] tamaño.
                  </p>
                </div>

                {/* Opción Relleno: Color / Textura (terreno o patrón manteniendo borde nítido, orilla y franja clara) */}
                {(() => {
                  const activeLt = liquidBrushSettings.liquidType;
                  const activeFillMode: EditorLiquidFillMode =
                    mapDoc.liquid?.fillModes?.[activeLt] ?? 'color';
                  const activeTexRef = mapDoc.liquid?.textureRefs?.[activeLt] ?? null;
                  const liquidTextureCandidates = [...terrainAssets, ...patternAssets];
                  return (
                    <div className="space-y-2 rounded-lg bg-slate-950/75 border border-slate-800 p-2.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-slate-300">Relleno</span>
                        <div className="grid grid-cols-2 gap-1 bg-slate-900 p-0.5 rounded-md border border-slate-700">
                          <button
                            type="button"
                            onClick={() => onChangeLiquidFillMode?.(activeLt, 'color')}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-colors ${
                              activeFillMode === 'color'
                                ? 'bg-cyan-600 text-white'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            Color
                          </button>
                          <button
                            type="button"
                            onClick={() => onChangeLiquidFillMode?.(activeLt, 'texture')}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-colors ${
                              activeFillMode === 'texture'
                                ? 'bg-cyan-600 text-white'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            Textura
                          </button>
                        </div>
                      </div>
                      {activeFillMode === 'texture' && (
                        <div className="space-y-1.5">
                          <p className="text-[10px] text-slate-400 leading-snug">
                            Elige cualquier textura de terreno o patrón; conserva el borde nítido, la orilla oscura y la franja clara.
                          </p>
                          <ContextualAssetGrid
                            title="Textura de relleno (Terreno / Patrón)"
                            assets={liquidTextureCandidates}
                            toolType="terrain"
                            folderHandles={folderHandles}
                            selectedRefs={activeTexRef ? [activeTexRef] : []}
                            onSelectAsset={(asset) => onPickLiquidTextureAsset?.(activeLt, asset)}
                            onOpenAdvancedLibrary={onOpenAdvancedLibrary}
                            emptyHint="Conecta un pack con texturas de Terreno o Patrones en Biblioteca avanzada."
                            maxHeightClass="max-h-44"
                          />
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Controles del pincel de líquidos */}
                <div className="space-y-2.5 rounded-lg bg-slate-950/75 border border-slate-800 p-2.5">
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => onChangeLiquidBrushSettings({ mode: 'paint' })}
                      className={`py-1.5 px-2 rounded-lg border flex items-center justify-center gap-1.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                        (liquidBrushSettings.mode ?? 'paint') === 'paint'
                          ? 'bg-cyan-600/45 border-cyan-400 text-white'
                          : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                      }`}
                      title="Pintar líquido (tecla E alterna con Goma)"
                    >
                      <Paintbrush className="w-3.5 h-3.5 shrink-0" />
                      <span>Pincel</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeLiquidBrushSettings({ mode: 'erase' })}
                      className={`py-1.5 px-2 rounded-lg border flex items-center justify-center gap-1.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                        liquidBrushSettings.mode === 'erase'
                          ? 'bg-rose-600/45 border-rose-400 text-white'
                          : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                      }`}
                      title="Goma de líquidos (tecla E alterna con Pincel)"
                    >
                      <Eraser className="w-3.5 h-3.5 shrink-0" />
                      <span>Goma (E)</span>
                    </button>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-300">Tamaño ([ / ])</span>
                      <span className="font-mono text-cyan-300">
                        {liquidBrushSettings.sizeCells.toFixed(1)} cas.
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label="Tamaño del pincel de líquidos"
                      min={0.5}
                      max={8}
                      step={0.25}
                      value={liquidBrushSettings.sizeCells}
                      onChange={(e) =>
                        onChangeLiquidBrushSettings({ sizeCells: Number(e.target.value) })
                      }
                      className="w-full accent-cyan-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-300">Suavidad / orilla</span>
                      <span className="font-mono text-cyan-300">
                        {Math.round(liquidBrushSettings.hardness * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label="Suavidad del pincel de líquidos"
                      min={0}
                      max={1}
                      step={0.05}
                      value={liquidBrushSettings.hardness}
                      onChange={(e) =>
                        onChangeLiquidBrushSettings({ hardness: Number(e.target.value) })
                      }
                      className="w-full accent-cyan-500"
                    />
                  </div>

                  {/* Capa del líquido: Bajo el suelo (río bajo puente) o Sobre el suelo (charco sobre madera) */}
                  <div className="space-y-1 pt-1 border-t border-slate-800/80">
                    <div className="text-[11px] font-semibold text-slate-300">Capa del líquido</div>
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => onChangeLiquidBrushSettings({ placement: 'below_floor' })}
                        className={`py-1 px-1.5 rounded-md border text-[10px] font-semibold cursor-pointer transition-colors ${
                          (liquidBrushSettings.placement ?? 'below_floor') === 'below_floor'
                            ? 'bg-cyan-600/45 border-cyan-400 text-white'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                        }`}
                        title="El líquido se dibuja debajo de suelos y puentes (ideal para ríos y fosos)"
                      >
                        Bajo el suelo
                      </button>
                      <button
                        type="button"
                        onClick={() => onChangeLiquidBrushSettings({ placement: 'above_floor' })}
                        className={`py-1 px-1.5 rounded-md border text-[10px] font-semibold cursor-pointer transition-colors ${
                          liquidBrushSettings.placement === 'above_floor'
                            ? 'bg-cyan-600/45 border-cyan-400 text-white'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                        }`}
                        title="El líquido se dibuja encima de los suelos pintados (ideal para charcos o sangre sobre madera)"
                      >
                        Sobre el suelo
                      </button>
                    </div>
                  </div>

                  {/* Interruptor Respetar paredes */}
                  <label
                    className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer pt-1 border-t border-slate-800/80"
                    title="Recorta el pincel de líquido en las paredes de visión para no traspasar muros"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(liquidBrushSettings.respectWalls)}
                      onChange={(e) =>
                        onChangeLiquidBrushSettings({ respectWalls: e.target.checked })
                      }
                      className="accent-cyan-500 w-3.5 h-3.5"
                    />
                    <span>Respetar paredes</span>
                  </label>

                  <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer pt-1 border-t border-slate-800/80">
                    <input
                      type="checkbox"
                      checked={mapDoc.liquid?.animateInEditor !== false}
                      onChange={(e) => onToggleLiquidAnimate(e.target.checked)}
                      className="accent-cyan-500 w-3.5 h-3.5"
                    />
                    <span>Animación suave en el editor (exporta estático)</span>
                  </label>

                  {hasPaintedLiquidPixels(mapDoc.liquid) && (
                    <button
                      type="button"
                      onClick={onClearLiquid}
                      className="w-full py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-rose-900/70 border border-slate-700 text-slate-200 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-rose-300" />
                      <span>Limpiar todos los líquidos</span>
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
            <ContextualAssetGrid
              title="Texturas de caminos"
              assets={pathAssets}
              toolType="path"
              folderHandles={folderHandles}
              selectedRefs={
                selectedPath?.assetRef
                  ? [selectedPath.assetRef]
                  : pathSettings.assetRef
                  ? [pathSettings.assetRef]
                  : []
              }
              onSelectAsset={(asset) => onPickPathAsset(asset)}
              onOpenAdvancedLibrary={onOpenAdvancedLibrary}
              emptyHint="No hay texturas de Caminos cargadas todavía."
              maxHeightClass="max-h-48"
            />

            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                Caminos
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'path_draw', label: 'Arrastrar', icon: Route },
                    { id: 'path_points', label: 'Puntos', icon: Spline },
                    { id: 'path_select', label: 'Editar', icon: MousePointer2 }
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = activeTool === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectTool(item.id)}
                      className={`py-1.5 px-1 rounded-lg border flex flex-col items-center gap-0.5 text-[10px] font-semibold cursor-pointer transition-colors ${
                        active
                          ? 'bg-amber-600/35 border-amber-400 text-white'
                          : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5 rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Ancho base</span>
                  <span className="font-mono text-amber-300">{Math.round(activePathWidth)} px</span>
                </div>
                <input
                  type="range"
                  aria-label="Ancho del camino"
                  min={32}
                  max={1024}
                  step={8}
                  value={activePathWidth}
                  onChange={(e) => updatePathControl({ widthPx: Number(e.target.value) })}
                  className="w-full accent-amber-500"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Escala</span>
                  <span className="font-mono text-amber-300">
                    {activePathScale.toFixed(2)}× ({Math.round(activePathWidth * activePathScale)} px)
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Escala del camino"
                  min={0.25}
                  max={4}
                  step={0.05}
                  value={activePathScale}
                  onChange={(e) => updatePathControl({ scale: Number(e.target.value) })}
                  className="w-full accent-amber-500"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Opacidad</span>
                  <span className="font-mono text-amber-300">{Math.round(activePathOpacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  aria-label="Opacidad del camino"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={activePathOpacity}
                  onChange={(e) => updatePathControl({ opacity: Number(e.target.value) })}
                  className="w-full accent-amber-500"
                />
              </div>

              <button
                type="button"
                onClick={() => updatePathControl({ flipSide: !activePathFlipSide })}
                className={`w-full py-1.5 px-2 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  activePathFlipSide
                    ? 'bg-amber-600/35 border-amber-400 text-amber-100'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                }`}
              >
                <FlipVertical2 className="w-3.5 h-3.5" />
                <span>Invertir lado</span>
              </button>

              <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activePathClosed}
                  onChange={(e) => updatePathControl({ closed: e.target.checked })}
                  className="accent-amber-500 w-3.5 h-3.5"
                />
                <span>Cerrar en bucle</span>
              </label>

              {selectedPath && (
                <button
                  type="button"
                  onClick={() => onDeletePath(selectedPath.id)}
                  className="w-full py-1.5 px-2 rounded-lg bg-rose-900/70 hover:bg-rose-800 border border-rose-600/60 text-rose-100 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Borrar camino seleccionado</span>
                </button>
              )}
            </div>

            {pathsList.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                  Caminos ({pathsList.length})
                </div>
                {pathsList.map((p, idx) => {
                  const isSel = p.id === selectedPathId;
                  return (
                    <div
                      key={p.id}
                      onClick={() => {
                        onSelectTool('path_select');
                        onSelectPath(p.id);
                      }}
                      className={`px-2 py-1.5 rounded-lg border flex items-center justify-between gap-2 cursor-pointer ${
                        isSel
                          ? 'bg-amber-950/60 border-amber-400 text-white'
                          : 'bg-slate-950/75 border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold truncate">
                          {idx + 1}. {p.assetRef.name || p.assetRef.relativePath.split('/').pop()}
                        </div>
                        <div className="text-[9px] text-slate-400">
                          {p.points.length} pts · {Math.round(p.widthPx * p.scale)} px
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeletePath(p.id);
                        }}
                        className="p-1 rounded hover:bg-rose-900/70 text-slate-400 hover:text-rose-200 cursor-pointer shrink-0"
                        title="Borrar camino"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
              </>
            )}
          </>
        ) : (
          /* Nivel 7: Luces dinámicas bloqueadas por paredes + Ver oscuridad (.dd2vtt) */
          <>
            {/* Botón grande "Ver oscuridad" para previsualizar la iluminación real */}
            <button
              type="button"
              onClick={onTogglePreviewDarkness}
              aria-pressed={previewDarkness}
              className={`w-full py-2.5 px-3 rounded-lg border text-xs font-bold flex items-center justify-center gap-2 shadow cursor-pointer transition-colors ${
                previewDarkness
                  ? 'bg-amber-600 border-amber-300 text-white'
                  : 'bg-slate-950 hover:bg-slate-800 border-amber-500/60 text-amber-200'
              }`}
            >
              <Moon className="w-4 h-4" />
              <span>{previewDarkness ? 'Ver oscuridad: ACTIVO' : 'Ver oscuridad'}</span>
            </button>

            {/* Modos: Colocar luz / Editar y mover */}
            <div className="space-y-1.5">
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => onSelectTool('light_place')}
                  className={`py-1.5 px-2 rounded-lg border flex items-center justify-center gap-1.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                    activeTool === 'light_place'
                      ? 'bg-amber-600/40 border-amber-400 text-white'
                      : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" />
                  <span>Colocar luz</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTool('light_select')}
                  className={`py-1.5 px-2 rounded-lg border flex items-center justify-center gap-1.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                    activeTool === 'light_select'
                      ? 'bg-sky-600/40 border-sky-400 text-white'
                      : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                  }`}
                >
                  <MousePointer2 className="w-3.5 h-3.5" />
                  <span>Mover / Editar</span>
                </button>
              </div>
              <p className="text-[10px] text-slate-400 leading-snug">
                {activeTool === 'light_place'
                  ? 'Un clic coloca una luz · Las paredes de visión bloquean la luz automáticamente.'
                  : 'Haz clic para seleccionar una luz, arrástrala para moverla o pulsa Supr para borrarla.'}
              </p>
            </div>

            {/* Presets rápidos de luz */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                Presets de luz
              </div>
              <div className="grid grid-cols-3 gap-1">
                {LIGHT_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      updateLightControl({
                        color: preset.color,
                        brightRadiusCells: preset.brightRadiusCells,
                        dimRadiusCells: preset.dimRadiusCells,
                        intensity: preset.intensity,
                        flicker: preset.flicker
                      })
                    }
                    className="px-1.5 py-1.5 rounded-lg bg-slate-950/80 hover:bg-slate-800 border border-slate-800 hover:border-slate-600 text-[10px] font-semibold text-slate-200 flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-white/40 shrink-0"
                      style={{ backgroundColor: preset.color }}
                    />
                    <span className="truncate">{preset.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Propiedades de la luz activa o seleccionada */}
            <div className="space-y-2.5 rounded-lg bg-slate-950/75 border border-slate-800 p-2.5">
              <div className="text-[10px] font-bold text-amber-300 uppercase">
                {selectedLight ? 'Luz seleccionada' : 'Ajustes de nueva luz'}
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-300">Color</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] text-slate-400">{activeLightColor}</span>
                  <input
                    type="color"
                    aria-label="Color de la luz"
                    value={activeLightColor}
                    onChange={(e) => updateLightControl({ color: e.target.value })}
                    className="w-7 h-6 rounded border border-slate-700 bg-transparent cursor-pointer"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Luz brillante</span>
                  <span className="font-mono text-amber-300">{activeLightBright.toFixed(1)} cas.</span>
                </div>
                <input
                  type="range"
                  aria-label="Radio de luz brillante"
                  min={0.5}
                  max={15}
                  step={0.5}
                  value={activeLightBright}
                  onChange={(e) => {
                    const nextBright = Number(e.target.value);
                    updateLightControl({
                      brightRadiusCells: nextBright,
                      dimRadiusCells: Math.max(nextBright, activeLightDim)
                    });
                  }}
                  className="w-full accent-amber-500"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Penumbra (alcance)</span>
                  <span className="font-mono text-amber-300">{activeLightDim.toFixed(1)} cas.</span>
                </div>
                <input
                  type="range"
                  aria-label="Radio de penumbra"
                  min={0.5}
                  max={25}
                  step={0.5}
                  value={activeLightDim}
                  onChange={(e) =>
                    updateLightControl({
                      dimRadiusCells: Math.max(activeLightBright, Number(e.target.value))
                    })
                  }
                  className="w-full accent-amber-500"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Intensidad</span>
                  <span className="font-mono text-amber-300">{Math.round(activeLightIntensity * 100)}%</span>
                </div>
                <input
                  type="range"
                  aria-label="Intensidad de la luz"
                  min={0.1}
                  max={2}
                  step={0.05}
                  value={activeLightIntensity}
                  onChange={(e) => updateLightControl({ intensity: Number(e.target.value) })}
                  className="w-full accent-amber-500"
                />
              </div>

              <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
                <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activeLightFlicker}
                    onChange={(e) => updateLightControl({ flicker: e.target.checked })}
                    className="accent-amber-500 w-3.5 h-3.5"
                  />
                  <span>Parpadeo suave (antorcha)</span>
                </label>
                <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activeLightShadows}
                    onChange={(e) => updateLightControl({ shadows: e.target.checked })}
                    className="accent-amber-500 w-3.5 h-3.5"
                  />
                  <span>Bloqueada por paredes (.dd2vtt shadows)</span>
                </label>
              </div>

              {selectedLight && (
                <button
                  type="button"
                  onClick={() => onDeleteLight(selectedLight.id)}
                  className="w-full py-1.5 px-2 rounded-lg bg-rose-900/75 hover:bg-rose-800 border border-rose-600/60 text-rose-100 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Borrar luz seleccionada</span>
                </button>
              )}
            </div>

            {/* Lista de luces colocadas */}
            {lightsList.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                  Luces en el mapa ({lightsList.length})
                </div>
                {lightsList.map((l, idx) => {
                  const isSel = l.id === selectedLightId;
                  return (
                    <div
                      key={l.id}
                      onClick={() => {
                        onSelectTool('light_select');
                        onSelectLight(l.id);
                      }}
                      className={`px-2 py-1.5 rounded-lg border flex items-center justify-between gap-2 cursor-pointer ${
                        isSel
                          ? 'bg-amber-950/60 border-amber-400 text-white'
                          : 'bg-slate-950/75 border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-3 h-3 rounded-full border border-white/40 shrink-0"
                          style={{ backgroundColor: l.color }}
                        />
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold truncate">
                            Luz {idx + 1} {l.flicker ? '· 🔥' : ''}
                          </div>
                          <div className="text-[9px] text-slate-400">
                            {l.brightRadiusCells.toFixed(1)}/{l.dimRadiusCells.toFixed(1)} cas. · {Math.round(l.intensity * 100)}%
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteLight(l.id);
                        }}
                        className="p-1 rounded hover:bg-rose-900/70 text-slate-400 hover:text-rose-200 cursor-pointer shrink-0"
                        title="Borrar luz"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
