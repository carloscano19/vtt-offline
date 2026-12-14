import React, { useMemo, useState } from 'react';
import { BrickWall, Copy, Crosshair, Eraser, MousePointer2, Paintbrush, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import type { EditorAssetRecord } from '../../db/dexie';
import type {
  EditorObjectInstance,
  EditorObjectLayer
} from '../../types/mapEditor';
import type { EditorDirectoryHandleLike } from '../../modules/mapEditor/localAssetIndexer';
import { filterObjectsForPropLevel } from '../../modules/mapEditor/editorLevels';
import {
  OBJECT_TONE_PRESETS,
  type ObjectBrushSettings,
  type ObjectToneValues
} from '../../modules/mapEditor/objectBrushEngine';
import type { MapEditorToolId } from './MapEditorCanvas';
import { ContextualAssetGrid } from './ContextualAssetGrid';

export interface ObjectBrushPanelSectionProps {
  layer: EditorObjectLayer;
  activeTool: MapEditorToolId;
  onSelectTool: (tool: MapEditorToolId) => void;
  objectAssets: readonly EditorAssetRecord[];
  folderHandles: Readonly<Record<string, EditorDirectoryHandleLike | undefined>>;
  settings: ObjectBrushSettings;
  onChangeSettings: (patch: Partial<ObjectBrushSettings>) => void;
  onPickObjectAsset: (asset: EditorAssetRecord, shiftKey: boolean) => void;
  layerObjects: readonly EditorObjectInstance[];
  selectedObjectIds: readonly string[];
  onRotateSelectedObjects: (deltaDeg: number) => void;
  onScaleSelectedObject: (scale: number) => void;
  onChangeSelectedObjectsTone?: (patch: Partial<ObjectToneValues>) => void;
  onResetSelectedObjectsTone?: () => void;
  onToggleSelectedObjectsShadow: (castShadow: boolean) => void;
  onDuplicateSelectedObjects: () => void;
  onDeleteSelectedObjects: () => void;
  onCreateWallsAroundSelectedObject?: () => void;
  onOpenAdvancedLibrary: () => void;
}

export const ObjectBrushPanelSection: React.FC<ObjectBrushPanelSectionProps> = ({
  layer,
  activeTool,
  onSelectTool,
  objectAssets,
  folderHandles,
  settings,
  onChangeSettings,
  onPickObjectAsset,
  layerObjects,
  selectedObjectIds,
  onRotateSelectedObjects,
  onScaleSelectedObject,
  onChangeSelectedObjectsTone,
  onResetSelectedObjectsTone,
  onToggleSelectedObjectsShadow,
  onDuplicateSelectedObjects,
  onDeleteSelectedObjects,
  onCreateWallsAroundSelectedObject,
  onOpenAdvancedLibrary
}) => {
  const [showAllObjects, setShowAllObjects] = useState(false);

  const filteredByLevel = useMemo(
    () => filterObjectsForPropLevel(objectAssets, layer, showAllObjects),
    [objectAssets, layer, showAllObjects]
  );

  const selectedObjects = useMemo(() => {
    const idSet = new Set(selectedObjectIds);
    return layerObjects.filter((o) => idSet.has(o.id));
  }, [layerObjects, selectedObjectIds]);

  const singleSelected = selectedObjects.length === 1 ? selectedObjects[0] : null;
  const isExterior = layer === 'exterior';

  return (
    <>
      {/* 1. Arriba: Rejilla de objetos del nivel con buscador, subcategorías y multiselección Shift */}
      <ContextualAssetGrid
        title={isExterior ? 'Objetos · Exterior' : 'Objetos · Interior'}
        assets={filteredByLevel.assets}
        toolType="object"
        folderHandles={folderHandles}
        selectedRefs={settings.selectedAssetRefs}
        multiSelect
        onSelectAsset={onPickObjectAsset}
        onOpenAdvancedLibrary={onOpenAdvancedLibrary}
        emptyHint={
          isExterior
            ? 'No hay objetos cargados todavía. Conecta tu pack de assets (textures/objects) en Biblioteca avanzada.'
            : 'No hay mobiliario cargado todavía. Conecta tu pack de assets (textures/objects) en Biblioteca avanzada.'
        }
        subsetToggle={
          objectAssets.length > 0
            ? {
                subsetLabel: isExterior ? 'Naturaleza' : 'Mobiliario',
                allLabel: `Todos (${objectAssets.length})`,
                showingAll: showAllObjects,
                onToggleShowAll: setShowAllObjects
              }
            : undefined
        }
        maxHeightClass="max-h-56"
      />

      {/* 2. Modos: en Interior (Nivel 5) el principal es "Colocar" y "Sembrar" secundario; en Exterior el principal es "Sembrar" */}
      <div className="space-y-1.5">
        <div className="grid grid-cols-3 gap-1">
          {isExterior ? (
            <>
              <button
                type="button"
                onClick={() => onSelectTool('object_brush')}
                className={`py-1.5 px-1.5 rounded-lg border flex items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                  activeTool === 'object_brush'
                    ? 'bg-emerald-600/35 border-emerald-400 text-white'
                    : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                }`}
                title="Sembrar objetos en tiempo real al arrastrar"
              >
                <Paintbrush className="w-3.5 h-3.5 shrink-0" />
                <span>Sembrar</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectTool('object_place')}
                className={`py-1.5 px-1.5 rounded-lg border flex items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                  activeTool === 'object_place'
                    ? 'bg-teal-600/35 border-teal-400 text-white'
                    : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                }`}
                title="Colocar 1 pieza y girar arrastrando"
              >
                <Crosshair className="w-3.5 h-3.5 shrink-0" />
                <span>Colocar</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onSelectTool('object_place')}
                className={`py-1.5 px-1.5 rounded-lg border flex items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                  activeTool === 'object_place'
                    ? 'bg-teal-600/35 border-teal-400 text-white'
                    : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                }`}
                title="Colocar 1 pieza; mantén pulsado y arrastra para girarla"
              >
                <Crosshair className="w-3.5 h-3.5 shrink-0" />
                <span>Colocar</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectTool('object_brush')}
                className={`py-1.5 px-1.5 rounded-lg border flex items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                  activeTool === 'object_brush'
                    ? 'bg-emerald-600/35 border-emerald-400 text-white'
                    : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                }`}
                title="Sembrar escombros, velas o varios objetos al arrastrar"
              >
                <Paintbrush className="w-3.5 h-3.5 shrink-0" />
                <span>Sembrar</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => onSelectTool('object_select')}
            className={`py-1.5 px-1.5 rounded-lg border flex items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
              activeTool === 'object_select'
                ? 'bg-sky-600/35 border-sky-400 text-white'
                : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
            }`}
          >
            <MousePointer2 className="w-3.5 h-3.5 shrink-0" />
            <span>Editar</span>
          </button>
        </div>
        {activeTool === 'object_brush' && (
          <div className="grid grid-cols-2 gap-1 pt-0.5">
            <button
              type="button"
              onClick={() => onChangeSettings({ mode: 'paint' })}
              className={`py-1.5 px-2 rounded-lg border flex items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                (settings.mode ?? 'paint') === 'paint'
                  ? 'bg-emerald-600/40 border-emerald-400 text-white'
                  : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
              }`}
              title="Pincel de siembra (tecla E alterna con Goma)"
            >
              <Paintbrush className="w-3.5 h-3.5 shrink-0" />
              <span>Pincel</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeSettings({ mode: 'erase' })}
              className={`py-1.5 px-2 rounded-lg border flex items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                settings.mode === 'erase'
                  ? 'bg-rose-600/45 border-rose-400 text-white'
                  : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
              }`}
              title="Goma de objetos en el radio del pincel (tecla E alterna)"
            >
              <Eraser className="w-3.5 h-3.5 shrink-0" />
              <span>Goma (E)</span>
            </button>
          </div>
        )}
        <p className="text-[10px] text-slate-400 leading-snug">
          {activeTool === 'object_place'
            ? 'Clic coloca 1 pieza a tamaño nativo · Mantén pulsado y arrastra al colocar para girarla.'
            : activeTool === 'object_brush'
            ? settings.mode === 'erase'
              ? 'Modo Goma: clic o arrastra para borrar objetos dentro del círculo · Tecla E vuelve a Pincel.'
              : 'Clic coloca 1 objeto · Arrastra para sembrar grupos dentro del círculo · Tecla E alterna Goma · [ / ] radio.'
            : 'Clic o arrastra una caja para seleccionar · Q/E giran · Ctrl+D duplica · Supr borra.'}
        </p>
      </div>

      {/* 3. Controles según modo: Pincel o Selección (funciona en Editar y en Seleccionar V, individual o múltiple) */}
      {(activeTool === 'object_select' || activeTool === 'universal_select') &&
      selectedObjects.length > 0 ? (
        <div className="space-y-2.5 rounded-lg bg-slate-950/75 border border-sky-500/50 p-2.5">
          <div className="text-[10px] font-bold text-sky-300 uppercase">
            {selectedObjects.length === 1
              ? `Objeto seleccionado: ${singleSelected?.assetRef.name || 'Objeto'}`
              : `${selectedObjects.length} objetos seleccionados`}
          </div>

          {/* Giro rápido (Q / E) y tirador de rotación (Shift = 15°) */}
          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-300">Girar (Q / E · Shift = 15°)</span>
              {singleSelected && (
                <span className="font-mono text-sky-300">
                  {Math.round((((singleSelected.rotationRad * 180) / Math.PI) % 360 + 360) % 360)}°
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1">
              {([-15, 15, 90] as const).map((deg) => (
                <button
                  key={deg}
                  type="button"
                  onClick={() => onRotateSelectedObjects(deg)}
                  className="py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-semibold text-slate-200 flex items-center justify-center gap-0.5 cursor-pointer"
                >
                  <RotateCw className="w-3 h-3" />
                  <span>{deg > 0 ? `+${deg}°` : `${deg}°`}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Escala (deslizador + campo numérico; funciona para 1 o varios objetos) */}
          {(() => {
            const refObj = singleSelected ?? selectedObjects[0];
            const currentScale = refObj ? Math.round(refObj.scale * 100) / 100 : 1;
            return (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-300">Escala (Shift = proporción)</span>
                  <input
                    type="number"
                    aria-label="Escala numérica del objeto seleccionado"
                    min={0.15}
                    max={6}
                    step={0.05}
                    value={currentScale}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val) && val >= 0.15) {
                        onScaleSelectedObject(val);
                      }
                    }}
                    className="w-16 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 font-mono text-[11px] text-sky-300 text-right focus:outline-none focus:border-sky-400"
                  />
                </div>
                <input
                  type="range"
                  aria-label="Escala del objeto seleccionado"
                  min={0.2}
                  max={4}
                  step={0.05}
                  value={Math.min(4, Math.max(0.2, currentScale))}
                  onChange={(e) => onScaleSelectedObject(Number(e.target.value))}
                  className="w-full accent-sky-500"
                />
              </div>
            );
          })()}

          {/* Tono, Brillo y Saturación (individual o en grupo) + muestras rápidas */}
          {onChangeSelectedObjectsTone && (() => {
            const refObj = singleSelected ?? selectedObjects[0];
            const hueDeg = refObj?.hueDeg ?? 0;
            const brightnessPct = refObj?.brightnessPct ?? 0;
            const saturationPct = refObj?.saturationPct ?? 0;
            return (
              <div className="space-y-2 pt-2 border-t border-slate-800/90">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-amber-300 uppercase">Tono</span>
                  {onResetSelectedObjectsTone && (
                    <button
                      type="button"
                      onClick={onResetSelectedObjectsTone}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer"
                      title="Restablecer tono, brillo y saturación a valores normales"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      <span>Restablecer</span>
                    </button>
                  )}
                </div>

                {/* Muestras rápidas */}
                <div className="flex flex-wrap gap-1">
                  {OBJECT_TONE_PRESETS.map((preset) => {
                    const isActive =
                      hueDeg === preset.hueDeg &&
                      brightnessPct === preset.brightnessPct &&
                      saturationPct === preset.saturationPct;
                    return (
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
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-amber-600/45 border-amber-400 text-white'
                            : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                {/* Deslizador Tono (hue) */}
                <div className="space-y-0.5">
                  <div className="flex justify-between text-[10px]">
                    <span className="text-slate-300">Tono (Hue)</span>
                    <span className="font-mono text-amber-300">
                      {hueDeg > 0 ? `+${hueDeg}°` : `${hueDeg}°`}
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Tono del objeto seleccionado"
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

                {/* Deslizador Brillo */}
                <div className="space-y-0.5">
                  <div className="flex justify-between text-[10px]">
                    <span className="text-slate-300">Brillo</span>
                    <span className="font-mono text-amber-300">
                      {brightnessPct > 0 ? `+${brightnessPct}%` : `${brightnessPct}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Brillo del objeto seleccionado"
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

                {/* Deslizador Saturación */}
                <div className="space-y-0.5">
                  <div className="flex justify-between text-[10px]">
                    <span className="text-slate-300">Saturación</span>
                    <span className="font-mono text-amber-300">
                      {saturationPct > 0 ? `+${saturationPct}%` : `${saturationPct}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Saturación del objeto seleccionado"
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
            );
          })()}

          {/* Sombra suave */}
          <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={selectedObjects.every((o) => o.castShadow)}
              onChange={(e) => onToggleSelectedObjectsShadow(e.target.checked)}
              className="accent-sky-500 w-3.5 h-3.5"
            />
            <span>Sombra suave</span>
          </label>

          {/* PRIORIDAD: Crear paredes alrededor del edificio/objeto desde su canal alfa */}
          {singleSelected && onCreateWallsAroundSelectedObject && (
            <button
              type="button"
              onClick={onCreateWallsAroundSelectedObject}
              className="w-full py-2 px-2.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 shadow cursor-pointer transition-colors"
              title="Genera paredes de visión editables siguiendo el contorno de la imagen del objeto (compatibles con puertas)"
            >
              <BrickWall className="w-3.5 h-3.5 shrink-0" />
              <span>Crear paredes alrededor</span>
            </button>
          )}

          {/* Duplicar (Ctrl+D) y Borrar (Supr) */}
          <div className="grid grid-cols-2 gap-1.5 pt-1">
            <button
              type="button"
              onClick={onDuplicateSelectedObjects}
              className="py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
              title="Duplicar selección (Ctrl+D)"
            >
              <Copy className="w-3.5 h-3.5 text-sky-400" />
              <span>Duplicar</span>
            </button>
            <button
              type="button"
              onClick={onDeleteSelectedObjects}
              className="py-1.5 px-2 rounded-lg bg-rose-900/75 hover:bg-rose-800 border border-rose-600/60 text-rose-100 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
              title="Borrar selección (Supr)"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Borrar</span>
            </button>
          </div>
        </div>
      ) : activeTool === 'object_place' ? (
        <div className="space-y-2.5 rounded-lg bg-slate-950/75 border border-slate-800 p-2.5">
          <div className="text-[10px] font-bold text-teal-300 uppercase">
            Ajustes de colocación
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-300">Tamaño base</span>
              <span className="font-mono text-teal-300">{settings.baseScale.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              aria-label="Tamaño base del objeto"
              min={0.25}
              max={2.5}
              step={0.05}
              value={settings.baseScale}
              onChange={(e) => onChangeSettings({ baseScale: Number(e.target.value) })}
              className="w-full accent-teal-500"
            />
          </div>
          <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer pt-1 border-t border-slate-800/80">
            <input
              type="checkbox"
              checked={settings.castShadow}
              onChange={(e) => onChangeSettings({ castShadow: e.target.checked })}
              className="accent-teal-500 w-3.5 h-3.5"
            />
            <span>Sombra suave</span>
          </label>
        </div>
      ) : (
        <div className="space-y-2.5 rounded-lg bg-slate-950/75 border border-slate-800 p-2.5">
          <div className="text-[10px] font-bold text-emerald-300 uppercase">
            Ajustes del pincel de siembra
          </div>

          {/* Radio del círculo de siembra ([ / ]) */}
          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-300">Radio del pincel ([ / ])</span>
              <span className="font-mono text-emerald-300">
                {(settings.brushRadiusCells ?? 2.5).toFixed(1)} cas.
              </span>
            </div>
            <input
              type="range"
              aria-label="Radio del pincel de siembra"
              min={0.5}
              max={8}
              step={0.5}
              value={settings.brushRadiusCells ?? 2.5}
              onChange={(e) => onChangeSettings({ brushRadiusCells: Number(e.target.value) })}
              className="w-full accent-emerald-500"
            />
          </div>

          {/* Densidad */}
          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-300">Densidad</span>
              <span className="font-mono text-emerald-300">{settings.density.toFixed(1)}×</span>
            </div>
            <input
              type="range"
              aria-label="Densidad de objetos"
              min={0.3}
              max={3}
              step={0.1}
              value={settings.density}
              onChange={(e) => onChangeSettings({ density: Number(e.target.value) })}
              className="w-full accent-emerald-500"
            />
          </div>

          {/* Separación mínima */}
          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-300">Separación mínima</span>
              <span className="font-mono text-emerald-300">{Math.round(settings.minSpacingPx)} px</span>
            </div>
            <input
              type="range"
              aria-label="Separación mínima entre objetos"
              min={40}
              max={480}
              step={10}
              value={settings.minSpacingPx}
              onChange={(e) => onChangeSettings({ minSpacingPx: Number(e.target.value) })}
              className="w-full accent-emerald-500"
            />
          </div>

          {/* Escala base + Variación de tamaño (±%) */}
          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-300">Tamaño base</span>
              <span className="font-mono text-emerald-300">{settings.baseScale.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              aria-label="Tamaño base del objeto"
              min={0.25}
              max={2.5}
              step={0.05}
              value={settings.baseScale}
              onChange={(e) => onChangeSettings({ baseScale: Number(e.target.value) })}
              className="w-full accent-emerald-500"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-300">Variación de tamaño</span>
              <span className="font-mono text-emerald-300">±{Math.round(settings.sizeVariationPct)}%</span>
            </div>
            <input
              type="range"
              aria-label="Variación de tamaño"
              min={0}
              max={50}
              step={5}
              value={settings.sizeVariationPct}
              onChange={(e) => onChangeSettings({ sizeVariationPct: Number(e.target.value) })}
              className="w-full accent-emerald-500"
            />
          </div>

          {/* Variación de tono al sembrar (0-100 %) */}
          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-300">Variación de tono</span>
              <span className="font-mono text-emerald-300">
                {Math.round(settings.toneVariationPct ?? 15)}%
              </span>
            </div>
            <input
              type="range"
              aria-label="Variación de tono al sembrar"
              min={0}
              max={100}
              step={5}
              value={settings.toneVariationPct ?? 15}
              onChange={(e) => onChangeSettings({ toneVariationPct: Number(e.target.value) })}
              className="w-full accent-emerald-500"
            />
          </div>

          {/* Toggles: Giro aleatorio, Espejo aleatorio y Sombra suave */}
          <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
            <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.randomRotation}
                onChange={(e) => onChangeSettings({ randomRotation: e.target.checked })}
                className="accent-emerald-500 w-3.5 h-3.5"
              />
              <span>Giro aleatorio</span>
            </label>
            <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.randomFlip}
                onChange={(e) => onChangeSettings({ randomFlip: e.target.checked })}
                className="accent-emerald-500 w-3.5 h-3.5"
              />
              <span>Espejo aleatorio</span>
            </label>
            <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.castShadow}
                onChange={(e) => onChangeSettings({ castShadow: e.target.checked })}
                className="accent-emerald-500 w-3.5 h-3.5"
              />
              <span>Sombra suave</span>
            </label>
          </div>
        </div>
      )}

      {/* Contador de objetos colocados en este nivel */}
      <div className="text-[10px] text-slate-400 flex items-center justify-between px-1">
        <span>
          {isExterior ? 'Atrezzo exterior' : 'Atrezzo interior'}:{' '}
          <strong className="text-slate-200">{layerObjects.length}</strong> objetos
        </span>
      </div>
    </>
  );
};
