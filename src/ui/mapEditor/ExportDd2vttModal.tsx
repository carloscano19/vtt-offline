import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, Loader2, Play, X } from 'lucide-react';
import type { EditorLayerVisibility, EditorMapRecord } from '../../types/mapEditor';
import type { EditorDirectoryHandleLike } from '../../modules/mapEditor/localAssetIndexer';
import {
  downloadDd2vttFile,
  estimateDd2vttExportBytes,
  ExportQualityPreset,
  getDefaultExportPixelsPerGrid,
  renderEditorMapForDd2vttExport,
  RenderedDd2vttExportResult
} from '../../modules/mapEditor/dd2vttExporter';

export interface ExportDd2vttModalProps {
  isOpen: boolean;
  mapDoc: EditorMapRecord;
  folderHandles: Record<string, EditorDirectoryHandleLike | undefined>;
  layerVisibility: EditorLayerVisibility;
  onClose: () => void;
  onPlayMapExported?: (
    exported: RenderedDd2vttExportResult,
    mode: 'check' | 'replace' | 'copy'
  ) => Promise<{ status: 'conflict'; existingName: string } | { status: 'ok'; assetId: string }>;
  onNotice?: (message: string) => void;
}

export const ExportDd2vttModal: React.FC<ExportDd2vttModalProps> = ({
  isOpen,
  mapDoc,
  folderHandles,
  layerVisibility,
  onClose,
  onPlayMapExported,
  onNotice
}) => {
  const hasBaseImage = Boolean(mapDoc.baseImage);
  const [quality, setQuality] = useState<ExportQualityPreset>(() =>
    hasBaseImage ? 'original' : 128
  );
  const [busyMode, setBusyMode] = useState<'download' | 'play' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingConflict, setPendingConflict] = useState<{
    existingName: string;
    exported: RenderedDd2vttExportResult;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setQuality(mapDoc.baseImage ? 'original' : 128);
      setErrorMsg(null);
      setPendingConflict(null);
      setBusyMode(null);
    }
  }, [isOpen, mapDoc.id, mapDoc.baseImage]);

  const targetPpg =
    quality === 'original' ? getDefaultExportPixelsPerGrid(mapDoc) : quality;

  const estimate = useMemo(
    () => estimateDd2vttExportBytes(mapDoc, targetPpg),
    [mapDoc, targetPpg]
  );

  if (!isOpen) return null;

  const handleDownload = async () => {
    setBusyMode('download');
    setErrorMsg(null);
    try {
      const exported = await renderEditorMapForDd2vttExport(mapDoc, {
        exportPixelsPerGrid: targetPpg,
        folderHandles,
        layerVisibility
      });
      downloadDd2vttFile(exported.jsonString, mapDoc.name);
      const mb = (exported.actualBytes / (1024 * 1024)).toFixed(1);
      onNotice?.(`Archivo .dd2vtt descargado (${mb} MB).`);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al exportar .dd2vtt');
    } finally {
      setBusyMode(null);
    }
  };

  const handlePlay = async () => {
    if (!onPlayMapExported) return;
    setBusyMode('play');
    setErrorMsg(null);
    try {
      const exported = await renderEditorMapForDd2vttExport(mapDoc, {
        exportPixelsPerGrid: targetPpg,
        folderHandles,
        layerVisibility
      });
      const res = await onPlayMapExported(exported, 'check');
      if (res.status === 'conflict') {
        setPendingConflict({ existingName: res.existingName, exported });
      } else {
        onClose();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al enviar el mapa a la Biblioteca');
    } finally {
      setBusyMode(null);
    }
  };

  const handleResolveConflict = async (mode: 'replace' | 'copy') => {
    if (!onPlayMapExported || !pendingConflict) return;
    setBusyMode('play');
    try {
      await onPlayMapExported(pendingConflict.exported, mode);
      setPendingConflict(null);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al guardar el mapa en la Biblioteca');
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Exportar mapa a .dd2vtt"
      onClick={onClose}
      className="fixed inset-0 z-[95] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden text-slate-100"
      >
        <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-white">Exportar mapa (.dd2vtt)</h2>
            <p className="text-[11px] text-slate-400 truncate max-w-[320px]">{mapDoc.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana de exportación"
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs">
          {/* Selector de calidad (px/casilla) + tamaño estimado */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-200">Calidad (px por casilla)</span>
              <span
                className={`font-mono font-bold px-2 py-0.5 rounded ${
                  estimate.exceeds40Mb
                    ? 'bg-rose-950/90 border border-rose-500/70 text-rose-200'
                    : 'bg-slate-950 border border-slate-700 text-sky-300'
                }`}
              >
                ~{estimate.estimatedMb.toFixed(1)} MB
              </span>
            </div>

            <div className={`grid gap-1.5 ${hasBaseImage ? 'grid-cols-4' : 'grid-cols-3'}`}>
              {hasBaseImage && (
                <button
                  type="button"
                  onClick={() => setQuality('original')}
                  className={`py-2 px-1.5 rounded-lg border text-center cursor-pointer transition-colors ${
                    quality === 'original'
                      ? 'bg-sky-600/35 border-sky-400 text-white font-bold'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <div className="text-[11px]">Original</div>
                  <div className="text-[9px] font-mono text-slate-400">
                    {Math.round(mapDoc.pixelsPerGrid * 10) / 10} px
                  </div>
                </button>
              )}
              {([256, 128, 100] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setQuality(preset)}
                  className={`py-2 px-1.5 rounded-lg border text-center cursor-pointer transition-colors ${
                    quality === preset
                      ? 'bg-sky-600/35 border-sky-400 text-white font-bold'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <div className="text-[11px]">{preset} px</div>
                  <div className="text-[9px] text-slate-400">
                    {preset === 256 ? 'Ultra' : preset === 128 ? 'Equilibrada' : 'Ligera'}
                  </div>
                </button>
              ))}
            </div>

            <div className="text-[11px] text-slate-400 flex items-center justify-between">
              <span>
                Salida: {estimate.cols}×{estimate.rows} casillas ({estimate.widthPx}×{estimate.heightPx} px)
              </span>
              {(mapDoc.cropToContentOnExport ?? mapDoc.voidBackground) && !mapDoc.baseImage && (
                <span className="text-emerald-300 font-semibold">Recortado al contenido</span>
              )}
            </div>
          </div>

          {estimate.exceeds40Mb && (
            <div
              role="alert"
              className="rounded-lg bg-amber-950/80 border border-amber-500/70 p-2.5 flex items-start gap-2 text-amber-100 text-[11px]"
            >
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                El archivo estimado supera los <strong>40 MB</strong>. Baja la calidad a 128 o 100 px/casilla para que cargue más rápido en la TV y en los móviles.
              </span>
            </div>
          )}

          {/* Resumen de elementos incluidos */}
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 grid grid-cols-2 gap-2 text-[11px]">
            <div className="flex justify-between">
              <span className="text-slate-400">Paredes de visión:</span>
              <span className="font-mono font-bold text-slate-100">{mapDoc.walls?.length || 0}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Puertas / ventanas:</span>
              <span className="font-mono font-bold text-slate-100">{mapDoc.portals?.length || 0}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Luces:</span>
              <span className="font-mono font-bold text-slate-100">{mapDoc.lights?.length || 0}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Tejados ocultables:</span>
              <span className="font-mono font-bold text-violet-300">{mapDoc.roofs?.length || 0}</span>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-lg bg-rose-950/80 border border-rose-500/70 p-2 text-[11px] text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* Aviso de mapa ya exportado a la Biblioteca */}
          {pendingConflict ? (
            <div className="rounded-xl bg-amber-950/70 border border-amber-500/70 p-3 space-y-2.5">
              <div className="text-xs font-bold text-amber-200">
                Este mapa ya está en la Biblioteca («{pendingConflict.existingName}»)
              </div>
              <p className="text-[11px] text-amber-100/90">
                ¿Quieres reemplazar el mapa existente con esta nueva versión o guardar una copia aparte?
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyMode !== null}
                  onClick={() => handleResolveConflict('replace')}
                  className="flex-1 py-1.5 px-2.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  Reemplazar
                </button>
                <button
                  type="button"
                  disabled={busyMode !== null}
                  onClick={() => handleResolveConflict('copy')}
                  className="flex-1 py-1.5 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  Crear copia
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={busyMode !== null}
                onClick={handleDownload}
                className="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {busyMode === 'download' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4 text-sky-400" />
                )}
                <span>Descargar .dd2vtt</span>
              </button>

              {onPlayMapExported && (
                <button
                  type="button"
                  disabled={busyMode !== null}
                  onClick={handlePlay}
                  className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {busyMode === 'play' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4 fill-current" />
                  )}
                  <span>Jugar este mapa</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
