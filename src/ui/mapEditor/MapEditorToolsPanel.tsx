import React from 'react';
import {
  Eraser,
  FlipVertical2,
  Layers,
  MousePointer2,
  PaintBucket,
  Paintbrush,
  Pentagon,
  Pipette,
  Route,
  Spline,
  Square,
  Trash2,
  X
} from 'lucide-react';
import type { EditorMapRecord, EditorPathShape, FloorPatternShape } from '../../types/mapEditor';
import type {
  FloorPatternDraftSettings,
  MapEditorToolId,
  PathDraftSettings,
  TerrainBrushSettings
} from './MapEditorCanvas';

export interface MapEditorToolsPanelProps {
  mapDoc: EditorMapRecord;
  activeTool: MapEditorToolId;
  onSelectTool: (tool: MapEditorToolId) => void;
  brushSettings: TerrainBrushSettings;
  onChangeBrushSettings: (patch: Partial<TerrainBrushSettings>) => void;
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
}

export const MapEditorToolsPanel: React.FC<MapEditorToolsPanelProps> = ({
  mapDoc,
  activeTool,
  onSelectTool,
  brushSettings,
  onChangeBrushSettings,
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
  onDeletePath
}) => {
  const toolGroup: 'terrain' | 'pattern' | 'path' = activeTool.startsWith('terrain_')
    ? 'terrain'
    : activeTool.startsWith('path_')
    ? 'path'
    : 'pattern';

  const selectedPattern = selectedPatternId
    ? mapDoc.floorPatterns.find((p) => p.id === selectedPatternId) || null
    : null;
  const pathsList = mapDoc.paths || [];
  const selectedPath = selectedPathId
    ? pathsList.find((p) => p.id === selectedPathId) || null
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

  return (
    <aside
      aria-label="Herramientas del editor de mapas"
      className="w-[290px] max-w-[34vw] min-w-[250px] h-full bg-slate-900 border-l border-slate-800 flex flex-col overflow-hidden shrink-0 text-xs text-slate-200 select-none"
    >
      {/* Selector de sección principal: Terreno / Patrones / Caminos */}
      <div className="p-2 bg-slate-950/90 border-b border-slate-800 grid grid-cols-3 gap-1">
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
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-4">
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
                      onClick={() => onChangeBrushSettings({ activeSlotIndex: slot.index })}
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
                                  (isBase ? 'Suelo base (sin textura)' : 'Ranura vacía'))}
                            </div>
                            {isBase && (
                              <div className="text-[9px] text-emerald-400 font-medium">
                                Suelo base (cubre todo el mapa)
                              </div>
                            )}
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
                  ? 'Haz clic para añadir vértices. Doble clic, Enter o clic en el punto verde para cerrar (Esc cancela).'
                  : activeTool === 'pattern_rect'
                  ? 'Arrastra en el lienzo para rellenar un rectángulo con la textura de patrón elegida.'
                  : 'Haz clic en un patrón para seleccionarlo, moverlo o arrastrar sus vértices.'}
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
        ) : (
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
                  ? 'Haz clic punto a punto; cierra con doble clic o Enter (Esc cancela).'
                  : 'Haz clic en un camino para seleccionarlo, arrastrar sus puntos de control o moverlo.'}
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
        )}
      </div>
    </aside>
  );
};
