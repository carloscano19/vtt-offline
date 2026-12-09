import React from 'react';
import {
  BrickWall,
  ChevronsLeft,
  ChevronsRight,
  DoorClosed,
  DoorOpen,
  Eraser,
  FlipVertical2,
  Layers,
  Lock,
  MousePointer2,
  Mountain,
  PaintBucket,
  Paintbrush,
  Pentagon,
  Pipette,
  RotateCw,
  Route,
  Scissors,
  Spline,
  Square,
  Trash2,
  Unlock,
  X
} from 'lucide-react';
import type {
  EditorMapRecord,
  EditorPathShape,
  EditorPortalKind,
  EditorPortalShape,
  EditorWallShape,
  FloorPatternShape
} from '../../types/mapEditor';
import type {
  CaveBrushSettings,
  FloorPatternDraftSettings,
  MapEditorToolId,
  PathDraftSettings,
  PortalDraftSettings,
  TerrainBrushSettings,
  WallDraftSettings
} from './MapEditorCanvas';

export interface MapEditorToolsPanelProps {
  mapDoc: EditorMapRecord;
  activeTool: MapEditorToolId;
  onSelectTool: (tool: MapEditorToolId) => void;
  brushSettings: TerrainBrushSettings;
  onChangeBrushSettings: (patch: Partial<TerrainBrushSettings>) => void;
  onSelectTerrainSlot: (slotIndex: number) => void;
  onUpdateSlotScale: (slotIndex: number, scale: number) => void;
  onClearTerrainSlot: (slotIndex: number) => void;
  onFillWholeMapWithActiveSlot: () => void;
  patternSettings: FloorPatternDraftSettings;
  onChangePatternSettings: (patch: Partial<FloorPatternDraftSettings>) => void;
  selectedPatternId: string | null;
  onSelectPattern: (id: string | null) => void;
  onUpdateSelectedPattern: (patch: Partial<FloorPatternShape>) => void;
  onDeletePattern: (id: string) => void;
  pathSettings: PathDraftSettings;
  onChangePathSettings: (patch: Partial<PathDraftSettings>) => void;
  selectedPathId: string | null;
  onSelectPath: (id: string | null) => void;
  onUpdateSelectedPath: (patch: Partial<EditorPathShape>) => void;
  onDeletePath: (id: string) => void;
  wallSettings: WallDraftSettings;
  onChangeWallSettings: (patch: Partial<WallDraftSettings>) => void;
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
  selectedPortalId: string | null;
  onSelectPortal: (id: string | null) => void;
  onUpdateSelectedPortal: (patch: Partial<EditorPortalShape>) => void;
  onDeletePortal: (id: string) => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

type ToolGroupId = 'terrain' | 'pattern' | 'path' | 'wall' | 'cave' | 'portal';

export const MapEditorToolsPanel: React.FC<MapEditorToolsPanelProps> = ({
  mapDoc,
  activeTool,
  onSelectTool,
  brushSettings,
  onChangeBrushSettings,
  onSelectTerrainSlot,
  onUpdateSlotScale,
  onClearTerrainSlot,
  onFillWholeMapWithActiveSlot,
  patternSettings,
  onChangePatternSettings,
  selectedPatternId,
  onSelectPattern,
  onUpdateSelectedPattern,
  onDeletePattern,
  pathSettings,
  onChangePathSettings,
  selectedPathId,
  onSelectPath,
  onUpdateSelectedPath,
  onDeletePath,
  wallSettings,
  onChangeWallSettings,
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
  selectedPortalId,
  onSelectPortal,
  onUpdateSelectedPortal,
  onDeletePortal,
  collapsed = false,
  onToggleCollapse
}) => {
  const toolGroup: ToolGroupId = activeTool.startsWith('terrain_')
    ? 'terrain'
    : activeTool.startsWith('path_')
    ? 'path'
    : activeTool.startsWith('wall_')
    ? 'wall'
    : activeTool.startsWith('cave_')
    ? 'cave'
    : activeTool.startsWith('portal_')
    ? 'portal'
    : 'pattern';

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

  const caveFloorSlotIndex = mapDoc.caves?.floorSlotIndex ?? 0;
  const caveIrregularity = mapDoc.caves?.irregularity ?? 0.55;
  const caveContourCount = mapDoc.caves?.contours?.length ?? 0;
  const caveSolidCount = mapDoc.caves?.solidSegments?.length ?? 0;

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
          Herramientas
        </span>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Herramientas del editor de mapas"
      style={{ overflowX: 'clip', overscrollBehavior: 'none', touchAction: 'pan-y' }}
      className="w-[248px] xl:w-[264px] 2xl:w-[296px] max-w-[32vw] min-w-[220px] h-full bg-slate-900 border-l border-slate-800 flex flex-col overflow-hidden shrink-0 text-xs text-slate-200 select-none"
    >
      {/* Cabecera compacta con botón de plegar (») */}
      {onToggleCollapse && (
        <div className="px-2.5 py-1.5 bg-slate-950 border-b border-slate-800/80 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
            Herramientas
          </span>
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Plegar panel de herramientas (»)"
            aria-label="Plegar panel de herramientas"
            className="p-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
          >
            <ChevronsRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Selector de sección principal (2 filas × 3 columnas): Terreno, Patrones, Caminos, Paredes, Cuevas, Puertas */}
      <div className="p-2 bg-slate-950/90 border-b border-slate-800 grid grid-cols-3 gap-1 shrink-0">
        <button
          type="button"
          onClick={() => {
            if (toolGroup !== 'terrain') onSelectTool('terrain_brush');
          }}
          className={`py-1.5 px-1.5 rounded-lg font-semibold flex items-center justify-center gap-1 text-[11px] cursor-pointer transition-colors ${
            toolGroup === 'terrain'
              ? 'bg-sky-600 text-white shadow'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
          }`}
        >
          <Paintbrush className="w-3.5 h-3.5 shrink-0" />
          <span>Terreno</span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (toolGroup !== 'pattern') onSelectTool('pattern_rect');
          }}
          className={`py-1.5 px-1.5 rounded-lg font-semibold flex items-center justify-center gap-1 text-[11px] cursor-pointer transition-colors ${
            toolGroup === 'pattern'
              ? 'bg-indigo-600 text-white shadow'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
          }`}
        >
          <Layers className="w-3.5 h-3.5 shrink-0" />
          <span>Patrones</span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (toolGroup !== 'path') onSelectTool('path_draw');
          }}
          className={`py-1.5 px-1.5 rounded-lg font-semibold flex items-center justify-center gap-1 text-[11px] cursor-pointer transition-colors ${
            toolGroup === 'path'
              ? 'bg-amber-600 text-white shadow'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
          }`}
        >
          <Route className="w-3.5 h-3.5 shrink-0" />
          <span>Caminos</span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (toolGroup !== 'wall') onSelectTool('wall_draw');
          }}
          className={`py-1.5 px-1.5 rounded-lg font-semibold flex items-center justify-center gap-1 text-[11px] cursor-pointer transition-colors ${
            toolGroup === 'wall'
              ? 'bg-rose-600 text-white shadow'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
          }`}
        >
          <BrickWall className="w-3.5 h-3.5 shrink-0" />
          <span>Paredes</span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (toolGroup !== 'cave') onSelectTool('cave_brush');
          }}
          className={`py-1.5 px-1.5 rounded-lg font-semibold flex items-center justify-center gap-1 text-[11px] cursor-pointer transition-colors ${
            toolGroup === 'cave'
              ? 'bg-emerald-600 text-white shadow'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
          }`}
        >
          <Mountain className="w-3.5 h-3.5 shrink-0" />
          <span>Cuevas</span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (toolGroup !== 'portal') onSelectTool('portal_place');
          }}
          className={`py-1.5 px-1.5 rounded-lg font-semibold flex items-center justify-center gap-1 text-[11px] cursor-pointer transition-colors ${
            toolGroup === 'portal'
              ? 'bg-cyan-600 text-white shadow'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
          }`}
        >
          <DoorOpen className="w-3.5 h-3.5 shrink-0" />
          <span>Puertas</span>
        </button>
      </div>

      <div
        style={{ overflowX: 'clip', overscrollBehavior: 'contain' }}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-3 space-y-4"
      >
        {toolGroup === 'terrain' ? (
          <>
            {/* Modos de herramienta de terreno */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                Herramienta de terreno
              </div>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'terrain_brush', label: 'Pincel', icon: Paintbrush },
                    { id: 'terrain_erase', label: 'Goma', icon: Eraser },
                    { id: 'terrain_fill', label: 'Relleno', icon: PaintBucket },
                    { id: 'terrain_eyedropper', label: 'Gotas', icon: Pipette }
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
                          ? 'bg-sky-600/35 border-sky-400 text-white'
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

            {/* Ajustes del pincel */}
            <div className="space-y-2.5 rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Tamaño del pincel</span>
                  <span className="font-mono text-sky-300">{brushSettings.sizeCells.toFixed(1)} cas.</span>
                </div>
                <input
                  type="range"
                  aria-label="Tamaño del pincel"
                  min={0.5}
                  max={10}
                  step={0.5}
                  value={brushSettings.sizeCells}
                  onChange={(e) => onChangeBrushSettings({ sizeCells: Number(e.target.value) })}
                  className="w-full accent-sky-500"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Dureza del borde</span>
                  <span className="font-mono text-sky-300">
                    {brushSettings.hardness <= 0.25
                      ? 'Suave'
                      : brushSettings.hardness >= 0.8
                      ? 'Duro'
                      : `${Math.round(brushSettings.hardness * 100)}%`}
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Dureza del borde"
                  min={0}
                  max={1}
                  step={0.05}
                  value={brushSettings.hardness}
                  onChange={(e) => onChangeBrushSettings({ hardness: Number(e.target.value) })}
                  className="w-full accent-sky-500"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Opacidad</span>
                  <span className="font-mono text-sky-300">{Math.round(brushSettings.opacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  aria-label="Opacidad del pincel"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={brushSettings.opacity}
                  onChange={(e) => onChangeBrushSettings({ opacity: Number(e.target.value) })}
                  className="w-full accent-sky-500"
                />
              </div>

              <button
                type="button"
                onClick={onFillWholeMapWithActiveSlot}
                className="w-full py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <PaintBucket className="w-3.5 h-3.5 text-sky-400" />
                <span>Rellenar todo con Ranura {brushSettings.activeSlotIndex + 1}</span>
              </button>
            </div>

            {/* 8 Ranuras de terreno */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                  Ranuras de terreno (8)
                </span>
                <span className="text-[10px] text-slate-500">Ranura 1 = Base</span>
              </div>
              <p className="text-[10px] text-slate-400 leading-snug">
                Elige una ranura y haz clic en cualquier textura de <strong>Terreno</strong> del explorador izquierdo para asignarla.
              </p>

              <div className="space-y-1.5">
                {mapDoc.terrain.slots.map((slot) => {
                  const isActive = brushSettings.activeSlotIndex === slot.index;
                  const isBase = slot.index === 0;
                  return (
                    <div
                      key={slot.index}
                      onClick={() => onSelectTerrainSlot(slot.index)}
                      className={`rounded-lg border p-2 space-y-1.5 cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-sky-950/45 border-sky-400'
                          : 'bg-slate-950/75 border-slate-800 hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`w-5 h-5 rounded text-[10px] font-bold flex items-center justify-center shrink-0 ${
                              isActive
                                ? 'bg-sky-600 text-white'
                                : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            {slot.index + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold text-white truncate">
                              {slot.assetRef?.name ||
                                (slot.assetRef?.relativePath.split('/').pop() ??
                                  (isBase ? 'Suelo base (vacía)' : `Ranura ${slot.index + 1} (vacía)`))}
                            </div>
                            {!slot.assetRef ? (
                              <div
                                className={`text-[10px] font-medium ${
                                  isActive ? 'text-sky-300' : 'text-slate-400'
                                }`}
                              >
                                Elige una textura en la izquierda →
                              </div>
                            ) : isBase ? (
                              <div className="text-[9px] text-emerald-400 font-medium">
                                Suelo base (cubre todo el mapa)
                              </div>
                            ) : null}
                          </div>
                        </div>

                        {slot.assetRef && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onClearTerrainSlot(slot.index);
                            }}
                            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-rose-300 cursor-pointer shrink-0"
                            title="Vaciar ranura"
                            aria-label={`Vaciar ranura ${slot.index + 1}`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>

                      {isActive && slot.assetRef && (
                        <div
                          className="flex items-center gap-2 pt-1 border-t border-slate-800/80"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="text-[10px] text-slate-400 shrink-0">Escala</span>
                          <input
                            type="range"
                            min={0.25}
                            max={3}
                            step={0.05}
                            value={slot.scale || 1}
                            onChange={(e) =>
                              onUpdateSlotScale(slot.index, Number(e.target.value))
                            }
                            className="flex-1 accent-sky-500"
                          />
                          <span className="text-[10px] font-mono text-slate-300 w-9 text-right">
                            {(slot.scale || 1).toFixed(2)}×
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        ) : toolGroup === 'pattern' ? (
          <>
            {/* Modos de Patrones de suelo */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                Patrones de suelo
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'pattern_rect', label: 'Rectángulo', icon: Square },
                    { id: 'pattern_poly', label: 'Polígono', icon: Pentagon },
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
                {activeTool === 'pattern_poly'
                  ? 'Clic para vértices (Shift: 0/45/90°, S: imán). Doble clic, Enter o punto verde para cerrar.'
                  : activeTool === 'pattern_rect'
                  ? 'Arrastra para rellenar un rectángulo (S: imán a la cuadrícula).'
                  : 'Arrastra vértices o el punto medio para curvar un tramo. Doble clic en tramo añade punto; clic derecho o Supr lo borra.'}
              </p>
            </div>

            {/* Textura de patrón activa */}
            <div className="rounded-lg bg-slate-950/75 border border-slate-800 p-2.5 space-y-1">
              <div className="text-[10px] font-semibold text-slate-400">Textura de patrón activa</div>
              <div className="text-xs font-semibold text-indigo-200 truncate">
                {selectedPattern?.assetRef?.name ||
                  patternSettings.assetRef?.name ||
                  'Ninguna · Elige un Patrón de suelo a la izquierda'}
              </div>
            </div>

            {/* Propiedades del patrón (seleccionado o nuevo) */}
            <div className="space-y-2.5 rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
              <div className="text-[10px] font-bold text-indigo-300 uppercase">
                {selectedPattern ? 'Editando patrón seleccionado' : 'Ajustes de nuevo patrón'}
              </div>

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
            </div>

            {/* Lista de patrones en el mapa */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                Patrones colocados ({mapDoc.floorPatterns.length})
              </div>
              {mapDoc.floorPatterns.length === 0 ? (
                <p className="text-[10px] text-slate-500">Aún no hay patrones dibujados en este mapa.</p>
              ) : (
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
              )}
            </div>
          </>
        ) : toolGroup === 'path' ? (
          <>
            {/* Modos de herramienta de Caminos */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                Herramienta de caminos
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
              <p className="text-[10px] text-slate-400 leading-snug">
                {activeTool === 'path_draw'
                  ? 'Mantén pulsado y arrastra para dibujar un camino suavizado. Al soltar queda editable.'
                  : activeTool === 'path_points'
                  ? 'Clic punto a punto (Shift: 0/45/90°, S: imán). Doble clic o Enter termina.'
                  : 'Arrastra puntos o el punto medio para curvar. Doble clic en tramo añade punto; clic derecho o Supr lo borra.'}
              </p>
            </div>

            {/* Textura de camino activa */}
            <div className="rounded-lg bg-slate-950/75 border border-slate-800 p-2.5 space-y-1">
              <div className="text-[10px] font-semibold text-slate-400">Textura de camino activa</div>
              <div className="text-xs font-semibold text-amber-200 truncate">
                {selectedPath?.assetRef?.name ||
                  pathSettings.assetRef?.name ||
                  'Ninguna · Elige un asset de Caminos a la izquierda'}
              </div>
            </div>

            {/* Propiedades del camino (seleccionado o nuevo) */}
            <div className="space-y-2.5 rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
              <div className="text-[10px] font-bold text-amber-300 uppercase">
                {selectedPath ? 'Editando camino seleccionado' : 'Ajustes de nuevo camino'}
              </div>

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

              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => updatePathControl({ flipSide: !activePathFlipSide })}
                  className={`flex-1 py-1.5 px-2 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    activePathFlipSide
                      ? 'bg-amber-600/35 border-amber-400 text-amber-100'
                      : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                  }`}
                >
                  <FlipVertical2 className="w-3.5 h-3.5" />
                  <span>Invertir lado</span>
                </button>
              </div>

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

            {/* Lista de caminos colocados */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                Caminos colocados ({pathsList.length})
              </div>
              {pathsList.length === 0 ? (
                <p className="text-[10px] text-slate-500">Aún no hay caminos dibujados en este mapa.</p>
              ) : (
                <div className="space-y-1">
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
                            {p.flipSide ? ' · Invertido' : ''}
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
            </div>
          </>
        ) : toolGroup === 'wall' ? (
          <>
            {/* Modos de herramienta de Paredes */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                Herramienta de paredes
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'wall_draw', label: 'Puntos', icon: BrickWall },
                    { id: 'wall_rect', label: 'Sala', icon: Square },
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
                  ? 'Clic punto a punto (Shift: 0/45/90°, S: imán). Doble clic o Enter termina; clic en el primer punto cierra la sala.'
                  : activeTool === 'wall_rect'
                  ? 'Arrastra para crear una habitación rectangular cerrada al instante.'
                  : 'Arrastra vértices o el punto medio para curvar. Doble clic en tramo añade punto; clic derecho o Supr lo borra.'}
              </p>
            </div>

            {/* Textura de pared activa */}
            <div className="rounded-lg bg-slate-950/75 border border-slate-800 p-2.5 space-y-1">
              <div className="text-[10px] font-semibold text-slate-400">Textura de pared activa</div>
              <div className="text-xs font-semibold text-rose-200 truncate">
                {selectedWall?.assetRef?.name ||
                  wallSettings.assetRef?.name ||
                  'Ninguna · Elige un asset de Paredes a la izquierda'}
              </div>
            </div>

            {/* Propiedades de la pared */}
            <div className="space-y-2.5 rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
              <div className="text-[10px] font-bold text-rose-300 uppercase">
                {selectedWall ? 'Editando pared seleccionada' : 'Ajustes de nueva pared'}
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

            {/* Lista de paredes colocadas */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                Paredes colocadas ({wallsList.length})
              </div>
              {wallsList.length === 0 ? (
                <p className="text-[10px] text-slate-500">Aún no hay paredes dibujadas en este mapa.</p>
              ) : (
                <div className="space-y-1">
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
            </div>
          </>
        ) : toolGroup === 'cave' ? (
          <>
            {/* Modos de herramienta de Cuevas */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                Herramienta de cuevas
              </div>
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
              <p className="text-[10px] text-slate-400 leading-snug">
                {activeTool === 'cave_brush'
                  ? 'Pinta a mano alzada la zona transitable: el contorno se convierte en pared rocosa orgánica con líneas de visión automáticas.'
                  : 'Borra zonas de cueva para tallar columnas, pasillos o reducir cavernas.'}
              </p>
            </div>

            {/* Ajustes del pincel y contorno de cueva */}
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
                      {slot.assetRef?.name ||
                        (slot.index === 0 ? 'Suelo base' : 'Sin textura')}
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
        ) : (
          <>
            {/* Modos de Puertas y ventanas */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                Puertas y ventanas
              </div>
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
              <p className="text-[10px] text-slate-400 leading-snug">
                {activeTool === 'portal_place'
                  ? 'Acerca el cursor a cualquier pared: se imanta automáticamente, corta ese tramo y guarda el portal.'
                  : 'Arrastra un portal para deslizarlo por la pared, gíralo 180° o bórralo (el muro se recompone solo).'}
              </p>
            </div>

            {/* Textura de portal activa */}
            <div className="rounded-lg bg-slate-950/75 border border-slate-800 p-2.5 space-y-1">
              <div className="text-[10px] font-semibold text-slate-400">Textura de portal activa</div>
              <div className="text-xs font-semibold text-cyan-200 truncate">
                {selectedPortal?.assetRef?.name ||
                  portalSettings.assetRef?.name ||
                  'Por defecto · Puedes elegir un asset de Puertas y ventanas a la izquierda'}
              </div>
            </div>

            {/* Propiedades del portal */}
            <div className="space-y-2.5 rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
              <div className="text-[10px] font-bold text-cyan-300 uppercase">
                {selectedPortal ? 'Editando portal seleccionado' : 'Ajustes de nuevo portal'}
              </div>

              {/* Tipo: Puerta / Ventana */}
              <div className="space-y-1">
                <div className="text-[11px] text-slate-300">Tipo</div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => updatePortalControl({ kind: 'door' })}
                    className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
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
                    className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                      activePortalKind === 'window'
                        ? 'bg-emerald-600/40 border-emerald-400 text-white'
                        : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    Ventana
                  </button>
                </div>
                <p className="text-[9px] text-slate-400 leading-snug">
                  {activePortalKind === 'door'
                    ? 'Puerta: cerrada bloquea paso y luz; abierta deja pasar luz y paso.'
                    : 'Ventana: siempre deja pasar luz y visión, pero bloquea el paso.'}
                </p>
              </div>

              {/* Estado inicial: Cerrada / Abierta */}
              <div className="space-y-1">
                <div className="text-[11px] text-slate-300">Estado inicial</div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => updatePortalControl({ isOpen: false })}
                    className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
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
                    className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      activePortalIsOpen
                        ? 'bg-amber-600/40 border-amber-400 text-amber-100'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <DoorOpen className="w-3.5 h-3.5" />
                    <span>Abierta</span>
                  </button>
                </div>
              </div>

              {/* Ancho */}
              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">Ancho</span>
                  <span className="font-mono text-cyan-300">{Math.round(activePortalWidth)} px</span>
                </div>
                <input
                  type="range"
                  aria-label="Ancho del portal"
                  min={64}
                  max={768}
                  step={16}
                  value={activePortalWidth}
                  onChange={(e) => updatePortalControl({ widthPx: Number(e.target.value) })}
                  className="w-full accent-cyan-500"
                />
              </div>

              {/* Girar 180° */}
              <button
                type="button"
                onClick={() => updatePortalControl({ flipped180: !activePortalFlipped })}
                className={`w-full py-1.5 px-2 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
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
                  <span>Borrar portal (cierra el muro)</span>
                </button>
              )}
            </div>

            {/* Lista de portales colocados */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
                Puertas y ventanas ({portalsList.length})
              </div>
              {portalsList.length === 0 ? (
                <p className="text-[10px] text-slate-500">
                  Aún no hay puertas ni ventanas colocadas. Dibuja una pared primero y haz clic sobre ella.
                </p>
              ) : (
                <div className="space-y-1">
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
                            {portal.flipped180 ? ' · 180°' : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeletePortal(portal.id);
                          }}
                          className="p-1 rounded hover:bg-rose-900/70 text-slate-400 hover:text-rose-200 cursor-pointer shrink-0"
                          title="Borrar portal (cierra la pared)"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
