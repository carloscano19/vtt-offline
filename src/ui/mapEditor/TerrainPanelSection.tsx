import React, { useEffect, useMemo, useState } from 'react';
import {
  Eraser,
  Image as ImageIcon,
  Moon,
  PaintBucket,
  Paintbrush,
  Pipette,
  RefreshCw,
  Search,
  X
} from 'lucide-react';
import type { EditorAssetRecord } from '../../db/dexie';
import type { EditorAssetRef, EditorMapRecord } from '../../types/mapEditor';
import type { EditorDirectoryHandleLike } from '../../modules/mapEditor/localAssetIndexer';
import {
  localThumbnailService,
  ResolvedThumbnail
} from '../../modules/mapEditor/localThumbnailService';
import {
  buildPackFilterOptions,
  buildToolSubfilters,
  filterEditorAssets,
  getEffectiveAssetPackName
} from '../../modules/mapEditor/editorAssetSearch';
import {
  getTerrainWorkflowGuide,
  resolveTerrainSlotCardClick
} from '../../modules/mapEditor/terrainPanelHelpers';
import type { MapEditorToolId, TerrainBrushSettings } from './MapEditorCanvas';

export interface TerrainPanelSectionProps {
  mapDoc: EditorMapRecord;
  activeTool: MapEditorToolId;
  onSelectTool: (tool: MapEditorToolId) => void;
  brushSettings: TerrainBrushSettings;
  onChangeBrushSettings: (patch: Partial<TerrainBrushSettings>) => void;
  onSelectTerrainSlot: (slotIndex: number) => void;
  onAssignAssetToSlot: (slotIndex: number, asset: EditorAssetRecord) => void;
  onUpdateSlotScale: (slotIndex: number, scale: number) => void;
  onClearTerrainSlot: (slotIndex: number) => void;
  onFillWholeMapWithActiveSlot: () => void;
  onToggleVoidBackground?: (enabled: boolean) => void;
  onToggleCropToContentOnExport?: (enabled: boolean) => void;
  terrainAssets: readonly EditorAssetRecord[];
  folderHandles: Readonly<Record<string, EditorDirectoryHandleLike | undefined>>;
}

/** Miniatura cacheada para una tarjeta de ranura o celda de la rejilla inline de Terreno. */
const TerrainAssetThumb: React.FC<{
  asset: EditorAssetRecord | null;
  folderHandle: EditorDirectoryHandleLike | undefined;
  alt: string;
  className?: string;
}> = React.memo(({ asset, folderHandle, alt, className = 'w-full h-full object-cover' }) => {
  const [thumb, setThumb] = useState<ResolvedThumbnail | null>(() =>
    asset ? localThumbnailService.getCachedThumbnailSync(asset.id) : null
  );

  useEffect(() => {
    if (!asset) {
      setThumb(null);
      return;
    }
    let cancelled = false;
    const cached = localThumbnailService.getCachedThumbnailSync(asset.id);
    if (cached) {
      setThumb(cached);
      return;
    }
    setThumb(null);
    localThumbnailService
      .getOrCreateThumbnail(asset, folderHandle)
      .then((res) => {
        if (!cancelled && res) setThumb(res);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [asset, folderHandle]);

  if (!thumb) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-900 text-slate-500">
        <ImageIcon className="w-5 h-5 opacity-60" />
      </div>
    );
  }

  return <img src={thumb.url} alt={alt} loading="lazy" decoding="async" draggable={false} className={className} />;
});

function findMatchingTerrainAsset(
  ref: EditorAssetRef | null | undefined,
  terrainAssets: readonly EditorAssetRecord[]
): EditorAssetRecord | null {
  if (!ref || !ref.folderId || !ref.relativePath) return null;
  return (
    terrainAssets.find(
      (a) => a.folderId === ref.folderId && a.relativePath === ref.relativePath
    ) || null
  );
}

export const TerrainPanelSection: React.FC<TerrainPanelSectionProps> = ({
  mapDoc,
  activeTool,
  onSelectTool,
  brushSettings,
  onChangeBrushSettings,
  onSelectTerrainSlot,
  onAssignAssetToSlot,
  onUpdateSlotScale,
  onClearTerrainSlot,
  onFillWholeMapWithActiveSlot,
  onToggleVoidBackground,
  onToggleCropToContentOnExport,
  terrainAssets,
  folderHandles
}) => {
  const [openPickerSlot, setOpenPickerSlot] = useState<number | null>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerSubfilter, setPickerSubfilter] = useState<string | null>(null);
  const [pickerPack, setPickerPack] = useState<string | null>(null);

  const guide = useMemo(
    () => getTerrainWorkflowGuide(mapDoc.terrain.slots, brushSettings.activeSlotIndex),
    [mapDoc.terrain.slots, brushSettings.activeSlotIndex]
  );

  const packOptions = useMemo(() => buildPackFilterOptions(terrainAssets), [terrainAssets]);

  const packScopedTerrainAssets = useMemo(
    () =>
      pickerPack
        ? terrainAssets.filter((a) => getEffectiveAssetPackName(a) === pickerPack)
        : terrainAssets,
    [terrainAssets, pickerPack]
  );

  const subfilters = useMemo(
    () => buildToolSubfilters(packScopedTerrainAssets, 'terrain'),
    [packScopedTerrainAssets]
  );

  const filteredPickerAssets = useMemo(
    () =>
      filterEditorAssets(terrainAssets, {
        query: pickerQuery,
        toolType: 'terrain',
        subfilterKey: pickerSubfilter,
        packName: pickerPack
      }),
    [terrainAssets, pickerQuery, pickerSubfilter, pickerPack]
  );

  const isBaseSelected = brushSettings.activeSlotIndex === 0;
  const activeSlot = mapDoc.terrain.slots[brushSettings.activeSlotIndex];

  const handleSlotCardClick = (slotIndex: number) => {
    const outcome = resolveTerrainSlotCardClick(mapDoc.terrain.slots, slotIndex, openPickerSlot);
    onSelectTerrainSlot(outcome.nextActiveSlotIndex);
    setOpenPickerSlot(outcome.openPickerForSlot);
    if (outcome.openPickerForSlot !== null) {
      setPickerQuery('');
      setPickerSubfilter(null);
    }
    if (outcome.activateBrushTool && activeTool !== 'terrain_brush') {
      onSelectTool('terrain_brush');
    }
  };

  const handlePickTextureForSlot = (slotIndex: number, asset: EditorAssetRecord) => {
    onAssignAssetToSlot(slotIndex, asset);
    setOpenPickerSlot(null);
  };

  return (
    <>
      {/* 4. AYUDA VISIBLE paso a paso según el estado */}
      <div
        role="note"
        aria-label="Guía rápida de terreno"
        className="rounded-lg bg-sky-950/55 border border-sky-700/60 p-2 space-y-1 text-[10px] leading-snug"
      >
        <div className="font-semibold text-sky-100">
          <span className={guide.currentStep === 1 ? 'text-amber-300 underline' : 'text-sky-200/80'}>
            1. Elige un suelo base
          </span>
          <span className="text-slate-500 mx-1">→</span>
          <span className={guide.currentStep === 2 ? 'text-amber-300 underline' : 'text-sky-200/80'}>
            2. Elige otra textura en la ranura 2
          </span>
          <span className="text-slate-500 mx-1">→</span>
          <span className={guide.currentStep === 3 ? 'text-emerald-300 underline' : 'text-sky-200/80'}>
            3. Pinta arrastrando sobre el mapa
          </span>
        </div>
        <div className="text-slate-300">{guide.actionHint}</div>
      </div>

      {/* 3. ACCIÓN PRINCIPAL: en Suelo base -> botón grande "Rellenar todo" + opción "Vacío (negro)" para mazmorras */}
      {isBaseSelected ? (
        <div className="space-y-2 rounded-lg bg-slate-950/75 border border-slate-800 p-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-emerald-300 uppercase tracking-wide">
              Suelo base (Ranura 1)
            </span>
            <span className="text-[10px] text-slate-400">
              {mapDoc.voidBackground ? 'Vacío negro' : 'Cubre todo el mapa'}
            </span>
          </div>
          <button
            type="button"
            onClick={onFillWholeMapWithActiveSlot}
            className="w-full py-2 px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow cursor-pointer transition-colors"
          >
            <PaintBucket className="w-4 h-4" />
            <span>Rellenar todo</span>
          </button>

          {onToggleVoidBackground && (
            <button
              type="button"
              onClick={() => onToggleVoidBackground(!mapDoc.voidBackground)}
              aria-pressed={Boolean(mapDoc.voidBackground)}
              className={`w-full py-1.5 px-2.5 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                mapDoc.voidBackground
                  ? 'bg-slate-800 border-amber-400 text-amber-200 shadow'
                  : 'bg-slate-950 hover:bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
              }`}
              title="Modo mazmorra: todo lo no pintado es negro sin borde y la cuadrícula solo aparece sobre suelo pintado"
            >
              <Moon className="w-3.5 h-3.5 shrink-0" />
              <span>
                {mapDoc.voidBackground
                  ? 'Modo mazmorra (Vacío negro) activo'
                  : 'Modo mazmorra: Vacío (negro)'}
              </span>
            </button>
          )}

          {onToggleCropToContentOnExport && (
            <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer pt-0.5">
              <input
                type="checkbox"
                checked={Boolean(mapDoc.cropToContentOnExport ?? mapDoc.voidBackground)}
                onChange={(e) => onToggleCropToContentOnExport(e.target.checked)}
                className="accent-amber-500 w-3.5 h-3.5"
              />
              <span>Recortar al contenido al exportar</span>
            </label>
          )}

          <p className="text-[10px] text-slate-400 leading-snug">
            {mapDoc.voidBackground
              ? 'Modo mazmorra: el fondo es negro. Pinta el suelo de cada sala en el nivel 3 o crea habitaciones en el nivel 4.'
              : 'Para pintar caminos de tierra, hierba o agua sobre este suelo, selecciona la Ranura 2 abajo.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5 rounded-lg bg-slate-950/70 border border-slate-800 p-2.5">
          {/* Modos de herramienta de terreno */}
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                { id: 'terrain_brush', label: 'Pincel', title: 'Pincel de terreno (E alterna con Goma)', icon: Paintbrush },
                { id: 'terrain_erase', label: 'Goma (E)', title: 'Goma: vuelve al suelo base (tecla E alterna)', icon: Eraser },
                { id: 'terrain_fill', label: 'Relleno', title: 'Rellenar todo el mapa', icon: PaintBucket },
                { id: 'terrain_eyedropper', label: 'Gotas', title: 'Cuentagotas de ranura', icon: Pipette }
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = activeTool === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.title}
                  onClick={() => onSelectTool(item.id)}
                  className={`py-1.5 px-1 rounded-lg border flex flex-col items-center gap-0.5 text-[10px] font-semibold cursor-pointer transition-colors ${
                    active
                      ? item.id === 'terrain_erase'
                        ? 'bg-rose-600/40 border-rose-400 text-white'
                        : 'bg-sky-600/35 border-sky-400 text-white'
                      : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-300">
                Tamaño <span className="text-[10px] text-slate-500">([ / ])</span>
              </span>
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
            disabled={!activeSlot?.assetRef}
            className="w-full py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-[11px] font-semibold text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <PaintBucket className="w-3.5 h-3.5 text-sky-400" />
            <span>Rellenar todo con Ranura {brushSettings.activeSlotIndex + 1}</span>
          </button>
        </div>
      )}

      {/* 1 y 2. RANURAS CON MINIATURA GRANDE + REJILLA INLINE DE TEXTURAS DE TERRENO */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">
            Ranuras de terreno (8)
          </span>
          <span className="text-[10px] text-slate-500">{terrainAssets.length} texturas</span>
        </div>

        <div className="space-y-2">
          {mapDoc.terrain.slots.map((slot) => {
            const isActive = brushSettings.activeSlotIndex === slot.index;
            const isBase = slot.index === 0;
            const isPickerOpen = openPickerSlot === slot.index;
            const matchedAsset = findMatchingTerrainAsset(slot.assetRef, terrainAssets);
            const slotHandle = slot.assetRef ? folderHandles[slot.assetRef.folderId] : undefined;

            return (
              <div key={slot.index} className="space-y-1.5">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => handleSlotCardClick(slot.index)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSlotCardClick(slot.index);
                    }
                  }}
                  aria-label={
                    isBase
                      ? `Ranura 1 Suelo base${slot.assetRef?.name ? `: ${slot.assetRef.name}` : ' (vacía)'}`
                      : `Ranura ${slot.index + 1}${slot.assetRef?.name ? `: ${slot.assetRef.name}` : ' (vacía)'}`
                  }
                  className={`rounded-xl border-2 p-2 space-y-1.5 cursor-pointer transition-all ${
                    isActive
                      ? 'bg-sky-950/60 border-sky-400 ring-2 ring-sky-400/35 shadow-md'
                      : 'bg-slate-950/80 border-slate-800 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    {/* Miniatura grande 52×52 px */}
                    <div
                      className={`w-13 h-13 rounded-lg overflow-hidden shrink-0 border flex items-center justify-center relative ${
                        isActive ? 'border-sky-400' : 'border-slate-700'
                      } ${slot.assetRef ? 'bg-slate-900' : 'bg-slate-900/70 border-dashed'}`}
                    >
                      {slot.assetRef ? (
                        <TerrainAssetThumb
                          asset={matchedAsset}
                          folderHandle={slotHandle}
                          alt={slot.assetRef.name || `Ranura ${slot.index + 1}`}
                        />
                      ) : (
                        <span className="text-[10px] font-bold text-slate-500">+{slot.index + 1}</span>
                      )}
                      <span
                        className={`absolute top-0.5 left-0.5 px-1 rounded text-[9px] font-bold leading-tight ${
                          isActive ? 'bg-sky-600 text-white' : 'bg-slate-950/85 text-slate-200'
                        }`}
                      >
                        {slot.index + 1}
                      </span>
                    </div>

                    {/* Nombre + etiqueta Suelo base + botón Cambiar */}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-1 min-w-0">
                        {isBase && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-600/30 border border-emerald-500/60 text-emerald-200 text-[9px] font-bold uppercase shrink-0">
                            Suelo base
                          </span>
                        )}
                        <span className="text-[11px] font-semibold text-white truncate">
                          {slot.assetRef?.name ||
                            (slot.assetRef?.relativePath.split('/').pop() ??
                              (isBase ? 'Sin textura' : `Ranura ${slot.index + 1}`))}
                        </span>
                      </div>

                      {!slot.assetRef ? (
                        <div
                          className={`text-[10px] font-medium ${
                            isActive || isPickerOpen ? 'text-sky-300' : 'text-slate-400'
                          }`}
                        >
                          {isPickerOpen ? 'Elige una textura abajo ↓' : 'Pulsa para elegir textura'}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectTerrainSlot(slot.index);
                              setOpenPickerSlot((curr) => (curr === slot.index ? null : slot.index));
                              setPickerQuery('');
                              setPickerSubfilter(null);
                            }}
                            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-semibold text-sky-200 flex items-center gap-1 cursor-pointer"
                          >
                            <RefreshCw className="w-2.5 h-2.5" />
                            <span>Cambiar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onClearTerrainSlot(slot.index)}
                            className="p-1 rounded hover:bg-rose-900/70 text-slate-400 hover:text-rose-200 cursor-pointer"
                            title="Vaciar ranura"
                            aria-label={`Vaciar ranura ${slot.index + 1}`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Escala de la textura en la ranura activa */}
                  {isActive && slot.assetRef && (
                    <div
                      className="flex items-center gap-2 pt-1.5 border-t border-slate-800/80"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="text-[10px] text-slate-400 shrink-0">Escala</span>
                      <input
                        type="range"
                        aria-label={`Escala de la ranura ${slot.index + 1}`}
                        min={0.25}
                        max={3}
                        step={0.05}
                        value={slot.scale || 1}
                        onChange={(e) => onUpdateSlotScale(slot.index, Number(e.target.value))}
                        className="flex-1 accent-sky-500"
                      />
                      <span className="text-[10px] font-mono text-slate-300 w-9 text-right">
                        {(slot.scale || 1).toFixed(2)}×
                      </span>
                    </div>
                  )}
                </div>

                {/* REJILLA INLINE DE TODAS LAS TEXTURAS DE TERRENO (justo debajo de esta ranura) */}
                {isPickerOpen && (
                  <div
                    role="region"
                    aria-label={`Selector de texturas de Terreno para Ranura ${slot.index + 1}`}
                    className="rounded-xl bg-slate-950 border border-sky-500/70 p-2 space-y-2 shadow-xl"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold text-sky-300 uppercase">
                        Elige textura · {isBase ? 'Suelo base' : `Ranura ${slot.index + 1}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => setOpenPickerSlot(null)}
                        aria-label="Cerrar selector de terreno"
                        className="p-0.5 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Filtro por pack */}
                    {packOptions.length > 0 && (
                      <div className="flex items-center gap-1.5 text-[10px]">
                        <span className="text-slate-400 font-semibold shrink-0">Pack:</span>
                        <select
                          aria-label="Filtrar terreno por pack"
                          value={pickerPack || ''}
                          onChange={(e) => {
                            setPickerPack(e.target.value || null);
                            setPickerSubfilter(null);
                          }}
                          className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded-md px-1.5 py-1 text-[10px] text-slate-200 focus:outline-none focus:border-sky-500 cursor-pointer"
                        >
                          <option value="">Todos ({terrainAssets.length})</option>
                          {packOptions.map((pack) => (
                            <option key={pack.name} value={pack.name}>
                              {pack.name} ({pack.count})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {/* Buscador */}
                    <div className="relative">
                      <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        aria-label="Buscar textura de terreno"
                        placeholder="Buscar hierba, tierra, roca, arena..."
                        value={pickerQuery}
                        onChange={(e) => setPickerQuery(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-md pl-7 pr-6 py-1 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                      />
                      {pickerQuery && (
                        <button
                          type="button"
                          onClick={() => setPickerQuery('')}
                          aria-label="Limpiar búsqueda de terreno"
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    {/* Chips de subcategorías (hierba, tierra, roca, arena, nieve, agua...) */}
                    {subfilters.length > 0 && (
                      <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto overflow-x-hidden">
                        <button
                          type="button"
                          onClick={() => setPickerSubfilter(null)}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                            pickerSubfilter === null
                              ? 'bg-sky-600 text-white'
                              : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
                          }`}
                        >
                          Todas ({terrainAssets.length})
                        </button>
                        {subfilters.slice(0, 24).map((sub) => (
                          <button
                            key={sub.key}
                            type="button"
                            onClick={() =>
                              setPickerSubfilter((curr) => (curr === sub.key ? null : sub.key))
                            }
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                              pickerSubfilter === sub.key
                                ? 'bg-amber-600 text-white'
                                : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white'
                            }`}
                          >
                            {sub.label} ({sub.count})
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Rejilla de miniaturas */}
                    {terrainAssets.length === 0 ? (
                      <div className="py-4 px-2 text-center text-[11px] text-slate-400">
                        No hay texturas de Terreno indexadas todavía. Conecta una carpeta de assets en el panel izquierdo.
                      </div>
                    ) : filteredPickerAssets.length === 0 ? (
                      <div className="py-3 text-center text-[11px] text-slate-400">
                        Sin resultados para «{pickerQuery}».
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-1.5 max-h-56 overflow-y-auto overflow-x-hidden overscroll-contain pr-0.5">
                        {filteredPickerAssets.map((asset) => {
                          const isCurrent =
                            slot.assetRef?.folderId === asset.folderId &&
                            slot.assetRef?.relativePath === asset.relativePath;
                          return (
                            <button
                              key={asset.id}
                              type="button"
                              onClick={() => handlePickTextureForSlot(slot.index, asset)}
                              title={asset.cleanName}
                              className={`rounded-lg overflow-hidden border flex flex-col bg-slate-900 text-left cursor-pointer transition-all ${
                                isCurrent
                                  ? 'border-sky-400 ring-2 ring-sky-400/50'
                                  : 'border-slate-800 hover:border-sky-400/80'
                              }`}
                            >
                              <div className="w-full aspect-square overflow-hidden bg-slate-950">
                                <TerrainAssetThumb
                                  asset={asset}
                                  folderHandle={folderHandles[asset.folderId]}
                                  alt={asset.cleanName}
                                />
                              </div>
                              <div className="px-1 py-0.5 text-[9px] text-slate-200 truncate w-full">
                                {asset.cleanName}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
};
