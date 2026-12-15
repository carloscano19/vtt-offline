import React, { useEffect, useState } from 'react';
import { Copy, Crop, FilePlus2, FolderOpen, Image as ImageIcon, Map as MapIcon, Maximize2, Trash2, Upload, X } from 'lucide-react';
import type { EditorBaseImage, EditorMapRecord } from '../../types/mapEditor';
import {
  DEFAULT_MAP_COLS,
  DEFAULT_MAP_ROWS,
  DEFAULT_PIXELS_PER_GRID
} from '../../modules/mapEditor/editorMapStorage';
import {
  MAP_SIZE_PRESETS,
  ResizeSidesDelta
} from '../../modules/mapEditor/mapResizeEngine';

import {
  computeGridCalibrationFromDimensions,
  detectGridFromImageSource,
  formatGridDetectionLabel,
  type AutoGridDetectionResult
} from '../../modules/mapEditor/imageMapEngine';

export interface NewMapModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (opts: {
    name: string;
    cols: number;
    rows: number;
    pixelsPerGrid: number;
    voidBackground?: boolean;
    baseImage?: EditorBaseImage;
    autoGridDetection?: AutoGridDetectionResult | null;
  }) => void;
}

export const NewEditorMapModal: React.FC<NewMapModalProps> = ({ isOpen, onClose, onCreate }) => {
  const [creationMode, setCreationMode] = useState<'blank' | 'from_image'>('blank');
  const [name, setName] = useState('Nuevo mapa');
  const [presetId, setPresetId] = useState<'casa' | 'mazmorra' | 'exterior' | 'custom'>('exterior');
  const [cols, setCols] = useState(DEFAULT_MAP_COLS);
  const [rows, setRows] = useState(DEFAULT_MAP_ROWS);
  const [pixelsPerGrid, setPixelsPerGrid] = useState(DEFAULT_PIXELS_PER_GRID);
  const [voidBackground, setVoidBackground] = useState(false);

  const [pickedImage, setPickedImage] = useState<{
    file: File;
    previewUrl: string;
    naturalWidth: number;
    naturalHeight: number;
    offsetX: number;
    offsetY: number;
    scaleX?: number;
    scaleY?: number;
  } | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [detectingGrid, setDetectingGrid] = useState(false);
  const [detectedGrid, setDetectedGrid] = useState<AutoGridDetectionResult | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setCreationMode('blank');
    setName('Nuevo mapa');
    setPresetId('exterior');
    setCols(DEFAULT_MAP_COLS);
    setRows(DEFAULT_MAP_ROWS);
    setPixelsPerGrid(DEFAULT_PIXELS_PER_GRID);
    setVoidBackground(false);
    setPickedImage((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    setImageError(null);
    setDetectingGrid(false);
    setDetectedGrid(null);
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (pickedImage?.previewUrl) {
        try {
          URL.revokeObjectURL(pickedImage.previewUrl);
        } catch {
          // ignore
        }
      }
    };
  }, [pickedImage]);

  if (!isOpen) return null;

  const applyPreset = (id: 'casa' | 'mazmorra' | 'exterior' | 'custom') => {
    setPresetId(id);
    if (id === 'custom') return;
    const found = MAP_SIZE_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setCols(found.cols);
    setRows(found.rows);
    setVoidBackground(found.voidBackground);
  };

  const handleImageFileSelect = async (file: File | null | undefined) => {
    if (!file) return;
    const mime = (file.type || '').toLowerCase();
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(mime) && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
      setImageError('Elige una imagen PNG, JPG o WEBP local.');
      return;
    }
    setImageError(null);
    const previewUrl = URL.createObjectURL(file);
    try {
      let naturalWidth = 0;
      let naturalHeight = 0;
      if (typeof createImageBitmap === 'function') {
        const bmp = await createImageBitmap(file);
        naturalWidth = bmp.width;
        naturalHeight = bmp.height;
        bmp.close();
      } else {
        await new Promise<void>((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            naturalWidth = img.naturalWidth || img.width;
            naturalHeight = img.naturalHeight || img.height;
            resolve();
          };
          img.onerror = () => reject(new Error('Image load failed'));
          img.src = previewUrl;
        });
      }
      if (naturalWidth < 16 || naturalHeight < 16) {
        URL.revokeObjectURL(previewUrl);
        setImageError('La imagen es demasiado pequeña.');
        return;
      }
      // Estimar valores iniciales mientras corre la detección automática
      const estPpg = Math.max(48, Math.min(256, Math.round(naturalWidth / 24)));
      const estCols = Math.max(1, Math.round(naturalWidth / estPpg));
      const estRows = Math.max(1, Math.round(naturalHeight / estPpg));
      setPickedImage((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return { file, previewUrl, naturalWidth, naturalHeight, offsetX: 0, offsetY: 0 };
      });
      setPixelsPerGrid(estPpg);
      setCols(estCols);
      setRows(estRows);
      setDetectedGrid(null);
      const baseName = file.name.replace(/\.(png|jpe?g|webp)$/i, '').replace(/[_-]+/g, ' ').trim();
      if (baseName && (name === 'Nuevo mapa' || !name.trim())) {
        setName(baseName);
      }

      // Detección automática de cuadrícula 100 % local
      setDetectingGrid(true);
      try {
        const autoRes = await detectGridFromImageSource(file);
        if (autoRes) {
          setDetectedGrid(autoRes);
          if (autoRes.confidence === 'high' || autoRes.confidence === 'medium') {
            setCols(autoRes.cols);
            setRows(autoRes.rows);
            setPixelsPerGrid(autoRes.pixelsPerGrid);
            setPickedImage((prev) =>
              prev && prev.file === file
                ? {
                    ...prev,
                    offsetX: autoRes.offsetX,
                    offsetY: autoRes.offsetY,
                    scaleX: autoRes.scaleX ?? 1,
                    scaleY: autoRes.scaleY ?? 1
                  }
                : prev
            );
          }
        }
      } finally {
        setDetectingGrid(false);
      }
    } catch {
      URL.revokeObjectURL(previewUrl);
      setImageError('No se pudo decodificar la imagen seleccionada.');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (creationMode === 'from_image') {
      if (!pickedImage) {
        setImageError('Selecciona primero una imagen local (PNG, JPG o WEBP).');
        return;
      }
      const safeCols = Math.max(1, Math.round(Number(cols) || 24));
      const safeRows = Math.max(1, Math.round(Number(rows) || 16));
      // Si el usuario editó manualmente las casillas (Plan B) o no hubo detección válida,
      // recalcular pxX/pxY y escala por ejes para igualar casillas cuadradas.
      const matchesDetected =
        detectedGrid &&
        detectedGrid.cols === safeCols &&
        detectedGrid.rows === safeRows;
      const planB = computeGridCalibrationFromDimensions({
        cols: safeCols,
        rows: safeRows,
        imageWidth: pickedImage.naturalWidth,
        imageHeight: pickedImage.naturalHeight
      });
      const ppg = matchesDetected
        ? detectedGrid.pixelsPerGrid
        : planB.pixelsPerGrid;
      const finalScaleX = matchesDetected
        ? (pickedImage.scaleX ?? detectedGrid.scaleX ?? 1)
        : (planB.scaleX ?? 1);
      const finalScaleY = matchesDetected
        ? (pickedImage.scaleY ?? detectedGrid.scaleY ?? 1)
        : (planB.scaleY ?? 1);
      onCreate({
        name: name.trim() || 'Mapa desde imagen',
        cols: safeCols,
        rows: safeRows,
        pixelsPerGrid: ppg,
        voidBackground: false,
        baseImage: {
          blob: pickedImage.file,
          fileName: pickedImage.file.name,
          mimeType: pickedImage.file.type || 'image/png',
          naturalWidth: pickedImage.naturalWidth,
          naturalHeight: pickedImage.naturalHeight,
          offsetX: matchesDetected ? pickedImage.offsetX || 0 : 0,
          offsetY: matchesDetected ? pickedImage.offsetY || 0 : 0,
          scaleX: finalScaleX,
          scaleY: finalScaleY,
          opacity: 1
        },
        autoGridDetection: matchesDetected ? detectedGrid : null
      });
      return;
    }

    onCreate({
      name: name.trim() || 'Mapa sin título',
      cols: Math.max(4, Math.min(200, Number(cols) || DEFAULT_MAP_COLS)),
      rows: Math.max(4, Math.min(200, Number(rows) || DEFAULT_MAP_ROWS)),
      pixelsPerGrid: Math.max(64, Math.min(512, Number(pixelsPerGrid) || DEFAULT_PIXELS_PER_GRID)),
      voidBackground
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Nuevo mapa"
      className="fixed inset-0 z-[80] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 select-none"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-hidden text-slate-100"
      >
        <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm text-amber-300">
            <FilePlus2 className="w-4 h-4" />
            <span>Nuevo mapa</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          {/* Selector de origen: En blanco / Plantilla vs Desde imagen local */}
          <div className="grid grid-cols-2 gap-1.5 bg-slate-950 p-1 rounded-lg border border-slate-800">
            <button
              type="button"
              onClick={() => setCreationMode('blank')}
              className={`py-1.5 px-2 rounded-md font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                creationMode === 'blank'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>En blanco / Plantilla</span>
            </button>
            <button
              type="button"
              onClick={() => setCreationMode('from_image')}
              className={`py-1.5 px-2 rounded-md font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                creationMode === 'from_image'
                  ? 'bg-amber-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>Desde imagen</span>
            </button>
          </div>

          <div className="space-y-1">
            <label htmlFor="new-map-name" className="block font-semibold text-slate-300">
              Nombre del mapa
            </label>
            <input
              id="new-map-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. Posada del Roble"
              autoFocus
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-sky-500"
            />
          </div>

          {creationMode === 'from_image' ? (
            <div className="space-y-2.5">
              <label className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-700 hover:border-amber-400 bg-slate-950/75 p-4 cursor-pointer transition-colors text-center">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                  className="hidden"
                  onChange={(e) => handleImageFileSelect(e.target.files?.[0])}
                />
                {pickedImage ? (
                  <div className="space-y-1.5 w-full">
                    <img
                      src={pickedImage.previewUrl}
                      alt="Vista previa del mapa"
                      className="max-h-36 mx-auto rounded border border-slate-700 object-contain"
                    />
                    <div className="text-[11px] font-semibold text-amber-200 truncate">
                      {pickedImage.file.name}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">
                      {pickedImage.naturalWidth} × {pickedImage.naturalHeight} px · clic para cambiar
                    </div>
                  </div>
                ) : (
                  <>
                    <Upload className="w-6 h-6 text-amber-400" />
                    <div className="font-semibold text-slate-200">
                      Seleccionar imagen local (PNG, JPG o WEBP)
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Solo se guarda en tu navegador como capa base «Imagen» (no se sube a ningún servidor).
                    </div>
                  </>
                )}
              </label>

              {imageError && (
                <div className="rounded-lg bg-rose-950/80 border border-rose-500/70 px-2.5 py-1.5 text-[11px] text-rose-200">
                  {imageError}
                </div>
              )}

              {pickedImage && (
                <div className="rounded-lg bg-slate-950/85 border border-slate-800 p-2.5 space-y-2">
                  {detectingGrid ? (
                    <div className="text-[11px] text-amber-300 font-semibold animate-pulse">
                      Detectando cuadrícula automáticamente…
                    </div>
                  ) : detectedGrid && (detectedGrid.confidence === 'high' || detectedGrid.confidence === 'medium') ? (
                    <div className="rounded-md bg-emerald-950/60 border border-emerald-500/60 px-2.5 py-1.5 text-[11px] text-emerald-200 flex items-center justify-between gap-2">
                      <span>
                        <strong>{formatGridDetectionLabel(detectedGrid)} ✓</strong>
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-900/80 text-emerald-200 shrink-0">
                        {detectedGrid.confidence === 'high' ? 'Confianza alta' : 'Confianza media'}
                      </span>
                    </div>
                  ) : detectedGrid ? (
                    <div className="rounded-md bg-amber-950/60 border border-amber-500/60 px-2.5 py-1.5 text-[11px] text-amber-200">
                      Confianza baja al detectar la cuadrícula. Indica las casillas totales de la imagen:
                    </div>
                  ) : null}

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-0.5">
                      <span className="block text-[10px] text-slate-300 font-semibold">
                        Casillas de ancho
                      </span>
                      <input
                        type="number"
                        aria-label="Casillas de ancho de la imagen"
                        min={1}
                        max={200}
                        value={cols}
                        onChange={(e) => {
                          const nextCols = Math.max(1, Math.round(Number(e.target.value) || 1));
                          const estPpg = pickedImage.naturalWidth / nextCols;
                          const nextRows = Math.max(1, Math.round(pickedImage.naturalHeight / estPpg));
                          const res = computeGridCalibrationFromDimensions({
                            cols: nextCols,
                            rows: nextRows,
                            imageWidth: pickedImage.naturalWidth,
                            imageHeight: pickedImage.naturalHeight
                          });
                          setCols(res.cols);
                          setRows(res.rows);
                          setPixelsPerGrid(res.pixelsPerGrid);
                          setPickedImage((prev) => (prev ? { ...prev, offsetX: 0, offsetY: 0 } : prev));
                        }}
                        className="w-full bg-slate-900 border border-slate-700 rounded-md px-2 py-1 text-white font-mono"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="block text-[10px] text-slate-300 font-semibold">
                        Casillas de alto
                      </span>
                      <input
                        type="number"
                        aria-label="Casillas de alto de la imagen"
                        min={1}
                        max={200}
                        value={rows}
                        onChange={(e) => {
                          const nextRows = Math.max(1, Math.round(Number(e.target.value) || 1));
                          const res = computeGridCalibrationFromDimensions({
                            cols,
                            rows: nextRows,
                            imageWidth: pickedImage.naturalWidth,
                            imageHeight: pickedImage.naturalHeight
                          });
                          setRows(res.rows);
                          setPixelsPerGrid(res.pixelsPerGrid);
                          setPickedImage((prev) => (prev ? { ...prev, offsetX: 0, offsetY: 0 } : prev));
                        }}
                        className="w-full bg-slate-900 border border-slate-700 rounded-md px-2 py-1 text-white font-mono"
                      />
                    </label>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>
                      Tamaño de casilla:{' '}
                      <strong className="font-mono text-amber-300">
                        {String(Math.round(pixelsPerGrid * 100) / 100).replace('.', ',')} px
                      </strong>
                    </span>
                    <span>Podrás aceptarlo o ajustarlo al abrir</span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
          {/* Presets rápidos de tamaño */}
          <div className="space-y-1.5">
            <span className="block font-semibold text-slate-300">Plantilla de tamaño</span>
            <div className="grid grid-cols-2 gap-1.5">
              {MAP_SIZE_PRESETS.map((preset) => {
                const active = presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset.id)}
                    className={`px-2.5 py-2 rounded-lg border text-left cursor-pointer transition-colors ${
                      active
                        ? 'bg-sky-600/35 border-sky-400 text-white'
                        : 'bg-slate-950/80 border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 font-bold text-[11px]">
                      <span>{preset.label}</span>
                      <span className="font-mono text-[10px] text-sky-300">
                        {preset.cols}×{preset.rows}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">{preset.description}</div>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => applyPreset('custom')}
                className={`px-2.5 py-2 rounded-lg border text-left cursor-pointer transition-colors ${
                  presetId === 'custom'
                    ? 'bg-sky-600/35 border-sky-400 text-white'
                    : 'bg-slate-950/80 border-slate-800 text-slate-300 hover:border-slate-600'
                }`}
              >
                <div className="font-bold text-[11px]">Personalizado</div>
                <div className="text-[10px] text-slate-400 truncate">Elige ancho y alto a mano</div>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="new-map-cols" className="block font-semibold text-slate-300">
                Ancho (casillas)
              </label>
              <input
                id="new-map-cols"
                type="number"
                min={4}
                max={200}
                value={cols}
                onChange={(e) => {
                  setCols(Number(e.target.value));
                  setPresetId('custom');
                }}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono focus:outline-none focus:border-sky-500"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="new-map-rows" className="block font-semibold text-slate-300">
                Alto (casillas)
              </label>
              <input
                id="new-map-rows"
                type="number"
                min={4}
                max={200}
                value={rows}
                onChange={(e) => {
                  setRows(Number(e.target.value));
                  setPresetId('custom');
                }}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer pt-0.5">
            <input
              type="checkbox"
              checked={voidBackground}
              onChange={(e) => setVoidBackground(e.target.checked)}
              className="accent-sky-500 w-3.5 h-3.5"
            />
            <span>Fondo vacío (negro) para mazmorras</span>
          </label>

          <div className="space-y-1">
            <label htmlFor="new-map-ppg" className="block font-semibold text-slate-300">
              Resolución (px por casilla)
            </label>
            <select
              id="new-map-ppg"
              value={pixelsPerGrid}
              onChange={(e) => setPixelsPerGrid(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono focus:outline-none focus:border-sky-500 cursor-pointer"
            >
              <option value={256}>256 px/casilla (Estándar Dungeondraft / .dd2vtt)</option>
              <option value={140}>140 px/casilla (Ligero)</option>
              <option value={128}>128 px/casilla (Compacto)</option>
            </select>
            <p className="text-[11px] text-slate-400">
              Tamaño total del lienzo: {(cols || 30) * (pixelsPerGrid || 256)} ×{' '}
              {(rows || 20) * (pixelsPerGrid || 256)} px. Se guarda solo en este ordenador.
            </p>
          </div>
            </>
          )}
        </div>

        <div className="px-4 py-3 bg-slate-950/90 border-t border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold text-xs cursor-pointer"
          >
            Crear mapa
          </button>
        </div>
      </form>
    </div>
  );
};

export interface MyMapsModalProps {
  isOpen: boolean;
  maps: EditorMapRecord[];
  activeMapId: string | null;
  onClose: () => void;
  onOpenMap: (id: string) => void;
  onDuplicateMap: (id: string) => void;
  onDeleteMap: (id: string) => void;
  onRequestNewMap: () => void;
}

export const MyEditorMapsModal: React.FC<MyMapsModalProps> = ({
  isOpen,
  maps,
  activeMapId,
  onClose,
  onOpenMap,
  onDuplicateMap,
  onDeleteMap,
  onRequestNewMap
}) => {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) setConfirmDeleteId(null);
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mis mapas"
      className="fixed inset-0 z-[80] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 select-none"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[82vh] bg-slate-900 border border-slate-700 rounded-xl shadow-2xl flex flex-col overflow-hidden text-slate-100"
      >
        <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-sm text-sky-300">
            <FolderOpen className="w-4 h-4" />
            <span>Mis mapas ({maps.length})</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onRequestNewMap();
              }}
              className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span>Nuevo mapa</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Cerrar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
          {maps.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400 space-y-2">
              <MapIcon className="w-8 h-8 mx-auto text-slate-600" />
              <p>Aún no tienes mapas guardados en este ordenador.</p>
            </div>
          ) : (
            maps.map((m) => {
              const isActive = m.id === activeMapId;
              const updatedStr = new Date(m.updatedAt).toLocaleString('es-ES', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
              });

              return (
                <div
                  key={m.id}
                  className={`rounded-lg border p-3 flex flex-col gap-2 ${
                    isActive
                      ? 'bg-sky-950/35 border-sky-500/60'
                      : 'bg-slate-950/75 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white truncate">{m.name}</span>
                        {isActive && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-950 border border-emerald-600/60 text-[10px] font-semibold text-emerald-300">
                            Abierto
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                        {m.cols}×{m.rows} casillas · {m.pixelsPerGrid} px/casilla · {m.floorPatterns.length} patrón(es) · {updatedStr}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isActive && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenMap(m.id);
                            onClose();
                          }}
                          className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer"
                        >
                          Abrir
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDuplicateMap(m.id)}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1 cursor-pointer"
                        title="Duplicar mapa"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Duplicar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDeleteId((curr) => (curr === m.id ? null : m.id))
                        }
                        className="p-1.5 rounded bg-slate-800 hover:bg-rose-900/80 text-slate-400 hover:text-rose-200 cursor-pointer"
                        title="Borrar mapa"
                        aria-label={`Borrar ${m.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {confirmDeleteId === m.id && (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800 text-[11px] text-rose-200">
                      <span>¿Borrar definitivamente «{m.name}»?</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onDeleteMap(m.id);
                          }}
                          className="px-2.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
                        >
                          Sí, borrar
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

export interface MapSizeModalProps {
  isOpen: boolean;
  cols: number;
  rows: number;
  pixelsPerGrid: number;
  onClose: () => void;
  onResizeBySides: (deltas: ResizeSidesDelta) => void;
  onCropToContent: () => void;
}

export const MapSizeModal: React.FC<MapSizeModalProps> = ({
  isOpen,
  cols,
  rows,
  pixelsPerGrid,
  onClose,
  onResizeBySides,
  onCropToContent
}) => {
  const [top, setTop] = useState(0);
  const [bottom, setBottom] = useState(0);
  const [left, setLeft] = useState(0);
  const [right, setRight] = useState(0);

  useEffect(() => {
    if (!isOpen) return;
    setTop(0);
    setBottom(0);
    setLeft(0);
    setRight(0);
  }, [isOpen]);

  if (!isOpen) return null;

  const nextCols = Math.max(4, Math.min(200, cols + left + right));
  const nextRows = Math.max(4, Math.min(200, rows + top + bottom));
  const hasChanges = top !== 0 || bottom !== 0 || left !== 0 || right !== 0;

  const renderSideInput = (
    id: string,
    label: string,
    value: number,
    setValue: (v: number) => void
  ) => (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-[11px] font-semibold text-slate-300 text-center">
        {label}
      </label>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setValue(value - 1)}
          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold cursor-pointer"
          aria-label={`Quitar 1 casilla en ${label}`}
        >
          −
        </button>
        <input
          id={id}
          type="number"
          min={-100}
          max={100}
          value={value}
          onChange={(e) => setValue(Math.round(Number(e.target.value) || 0))}
          className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-center text-white font-mono text-xs focus:outline-none focus:border-sky-500"
        />
        <button
          type="button"
          onClick={() => setValue(value + 1)}
          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold cursor-pointer"
          aria-label={`Añadir 1 casilla en ${label}`}
        >
          +
        </button>
      </div>
    </div>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Tamaño del mapa"
      className="fixed inset-0 z-[80] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 select-none"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-hidden text-slate-100"
      >
        <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm text-sky-300">
            <Maximize2 className="w-4 h-4" />
            <span>Tamaño del mapa</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs">
          <p className="text-[11px] text-slate-300 leading-snug">
            Añade (+N) o quita (−N) casillas por cada lado. Todo lo que ya has dibujado permanece en su sitio sin moverse.
          </p>

          <div className="grid grid-cols-3 gap-2 items-center">
            <div />
            {renderSideInput('resize-top', 'Arriba', top, setTop)}
            <div />
            {renderSideInput('resize-left', 'Izquierda', left, setLeft)}
            <div className="rounded-lg bg-slate-950 border border-slate-800 p-2 text-center space-y-0.5">
              <div className="text-[10px] text-slate-400">Actual</div>
              <div className="font-mono font-bold text-slate-200">
                {cols}×{rows}
              </div>
              <div className="text-[10px] text-sky-300 font-mono">
                → {nextCols}×{nextRows}
              </div>
            </div>
            {renderSideInput('resize-right', 'Derecha', right, setRight)}
            <div />
            {renderSideInput('resize-bottom', 'Abajo', bottom, setBottom)}
            <div />
          </div>

          <div className="text-[11px] text-slate-400 text-center">
            Nuevo lienzo: {nextCols * pixelsPerGrid} × {nextRows * pixelsPerGrid} px ({pixelsPerGrid} px/casilla)
          </div>

          <div className="pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => {
                onCropToContent();
                onClose();
              }}
              className="w-full py-2 px-3 rounded-lg bg-amber-600/25 hover:bg-amber-600/40 border border-amber-500/60 text-amber-200 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Crop className="w-3.5 h-3.5" />
              <span>Recortar al contenido (1 casilla de margen)</span>
            </button>
          </div>
        </div>

        <div className="px-4 py-3 bg-slate-950/90 border-t border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!hasChanges}
            onClick={() => {
              onResizeBySides({ top, bottom, left, right });
              onClose();
            }}
            className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold text-xs cursor-pointer"
          >
            Aplicar tamaño
          </button>
        </div>
      </div>
    </div>
  );
};
