import React, { useEffect, useRef, useState } from 'react';
import { Play, Square, Upload, Volume2, Scissors, Sparkles, X, Loader2 } from 'lucide-react';
import {
  SFX_CATEGORIES,
  SFX_CUSTOM_MAX_BYTES,
  SfxCategoryId
} from '../../../modules/audio/sfxCatalog';
import {
  DEFAULT_SFX_MAX_DURATION_SEC,
  DecodedAudioPcm,
  ProcessedSfxResult,
  decodeAudioBlobToPcm,
  encodePcmToMp3Blob,
  normalizeVolumePcm,
  sliceDurationPcm,
  trimSilencePcm
} from '../../../modules/audio/sfxProcessor';
import { uploadCustomSfxAsset } from '../../../modules/audio/sfxUpload';

export interface CustomSfxUploadModalProps {
  file: File | null;
  initialCategory: SfxCategoryId;
  onClose: () => void;
  onUploaded: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const CustomSfxUploadModal: React.FC<CustomSfxUploadModalProps> = ({
  file,
  initialCategory,
  onClose,
  onUploaded
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<SfxCategoryId>(initialCategory);
  const [trimSilence, setTrimSilence] = useState(true);
  const [normalizeVolume, setNormalizeVolume] = useState(true);
  const [limitDuration, setLimitDuration] = useState(false);
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(DEFAULT_SFX_MAX_DURATION_SEC);

  const [decodedPcm, setDecodedPcm] = useState<DecodedAudioPcm | null>(null);
  const [processed, setProcessed] = useState<ProcessedSfxResult | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const stopPreview = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    setIsPlaying(false);
  };

  // Decodificar al abrir con un archivo nuevo
  useEffect(() => {
    stopPreview();
    if (!file) {
      setDecodedPcm(null);
      setProcessed(null);
      setError(null);
      return;
    }

    let cancelled = false;
    setName(file.name.replace(/\.[^/.]+$/, '') || 'Sonido');
    setCategory(initialCategory);
    setTrimSilence(true);
    setNormalizeVolume(true);
    setError(null);
    setDecodedPcm(null);
    setProcessed(null);
    setIsBusy(true);

    decodeAudioBlobToPcm(file)
      .then((pcm) => {
        if (cancelled) return;
        setDecodedPcm(pcm);
        const autoCap = pcm.durationSec > DEFAULT_SFX_MAX_DURATION_SEC;
        setLimitDuration(autoCap);
        setStartSec(0);
        setEndSec(
          autoCap
            ? DEFAULT_SFX_MAX_DURATION_SEC
            : Math.round(pcm.durationSec * 10) / 10
        );
      })
      .catch(() => {
        if (cancelled) return;
        setError(
          'No se pudo decodificar este audio para editarlo. Si ya es MP3/OGG menor de 2 MB puedes subirlo directamente.'
        );
      })
      .finally(() => {
        if (!cancelled) setIsBusy(false);
      });

    return () => {
      cancelled = true;
      stopPreview();
    };
  }, [file, initialCategory]);

  // Reprocesar y comprimir a MP3 cada vez que cambian los ajustes
  useEffect(() => {
    if (!file || !decodedPcm) return;
    let cancelled = false;
    stopPreview();
    setIsBusy(true);
    setError(null);

    const timer = window.setTimeout(async () => {
      try {
        let pcm: DecodedAudioPcm = decodedPcm;
        if (trimSilence) {
          pcm = trimSilencePcm(pcm);
        }
        if (limitDuration) {
          const safeStart = Math.max(0, Math.min(pcm.durationSec - 0.1, startSec));
          const safeEnd = Math.max(safeStart + 0.1, Math.min(pcm.durationSec, endSec));
          pcm = sliceDurationPcm(pcm, safeStart, safeEnd);
        }
        if (normalizeVolume) {
          pcm = normalizeVolumePcm(pcm);
        }

        const encoded = await encodePcmToMp3Blob(pcm, SFX_CUSTOM_MAX_BYTES);
        if (cancelled) return;

        const baseName = (name || file.name.replace(/\.[^/.]+$/, '') || 'sonido').trim();
        setProcessed({
          blob: encoded.blob,
          fileName: `${baseName}.mp3`,
          mimeType: 'audio/mpeg',
          originalSizeBytes: file.size,
          processedSizeBytes: encoded.blob.size,
          originalDurationSec: decodedPcm.durationSec,
          processedDurationSec: pcm.durationSec,
          wasCompressed: true,
          bitrateKbps: encoded.bitrateKbps
        });
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Error al procesar el sonido.');
        }
      } finally {
        if (!cancelled) setIsBusy(false);
      }
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [file, decodedPcm, trimSilence, normalizeVolume, limitDuration, startSec, endSec]);

  // Limpiar objectURL al cerrar o actualizar resultado
  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, [processed]);

  if (!file) return null;

  const handleTogglePlay = () => {
    if (isPlaying) {
      stopPreview();
      return;
    }
    const blobToPlay = processed?.blob ?? file;
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    const url = URL.createObjectURL(blobToPlay);
    previewUrlRef.current = url;
    const audio = new Audio(url);
    audioRef.current = audio;
    audio.onended = () => setIsPlaying(false);
    audio.onerror = () => setIsPlaying(false);
    setIsPlaying(true);
    audio.play().catch(() => setIsPlaying(false));
  };

  const handleUpload = async () => {
    stopPreview();
    setIsUploading(true);
    setError(null);
    try {
      const cleanBaseName = (name.trim() || file.name.replace(/\.[^/.]+$/, '') || 'Sonido');
      const blobToUpload = processed?.blob ?? file;
      const finalFileName = processed ? `${cleanBaseName}.mp3` : `${cleanBaseName}${file.name.match(/\.[^/.]+$/)?.[0] || '.mp3'}`;
      const res = await uploadCustomSfxAsset(blobToUpload, category, finalFileName, {
        alreadyProcessed: Boolean(processed)
      });
      if (!res.ok) {
        setError(res.error || 'No se pudo subir el efecto de sonido.');
        return;
      }
      onUploaded();
      onClose();
    } finally {
      setIsUploading(false);
    }
  };

  const maxDurAvailable = decodedPcm ? Math.max(0.2, Math.round(decodedPcm.durationSec * 10) / 10) : DEFAULT_SFX_MAX_DURATION_SEC;
  const tooBigAfterProcess = processed ? processed.processedSizeBytes > SFX_CUSTOM_MAX_BYTES : file.size > SFX_CUSTOM_MAX_BYTES;

  return (
    <div
      className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center z-50 p-4 select-none"
      onClick={() => {
        stopPreview();
        onClose();
      }}
    >
      <div
        className="bg-slate-900 border border-slate-700 rounded-xl p-4 max-w-md w-full shadow-2xl text-slate-200 space-y-3.5"
        onClick={(e) => e.stopPropagation()}
        data-testid="custom-sfx-upload-modal"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
          <div className="flex items-center gap-2 text-sky-300 font-bold text-sm">
            <Volume2 className="w-4 h-4 text-sky-400" />
            <span>Preparar y subir sonido propio</span>
          </div>
          <button
            type="button"
            onClick={() => {
              stopPreview();
              onClose();
            }}
            className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Nombre y categoría */}
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label htmlFor="custom-sfx-name" className="text-[11px] text-slate-400 block">
              Nombre
            </label>
            <input
              id="custom-sfx-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-xs text-white focus:outline-none focus:border-sky-500"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="custom-sfx-category" className="text-[11px] text-slate-400 block">
              Categoría
            </label>
            <select
              id="custom-sfx-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as SfxCategoryId)}
              className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-xs text-white focus:outline-none focus:border-sky-500 cursor-pointer"
            >
              {SFX_CATEGORIES.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.emoji} {cat.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Opciones de procesamiento automático */}
        <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-2.5 space-y-2">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Original: <strong className="text-slate-200">{formatBytes(file.size)}</strong></span>
            {decodedPcm && (
              <span>Duración: <strong className="text-slate-200">{decodedPcm.durationSec.toFixed(2)} s</strong></span>
            )}
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={trimSilence}
              onChange={(e) => setTrimSilence(e.target.checked)}
              className="accent-sky-500 cursor-pointer"
            />
            <Scissors className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span>Recortar silencio inicial y final</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={normalizeVolume}
              onChange={(e) => setNormalizeVolume(e.target.checked)}
              className="accent-sky-500 cursor-pointer"
            />
            <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>Normalizar volumen (~−16 dB, pico −1 dB)</span>
          </label>

          {/* Recorte de duración (máx. 6 s u otro rango) */}
          <div className="pt-1 border-t border-slate-800/80 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={limitDuration}
                  onChange={(e) => setLimitDuration(e.target.checked)}
                  className="accent-sky-500 cursor-pointer"
                />
                <span>Recortar duración</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  setLimitDuration(true);
                  setStartSec(0);
                  setEndSec(Math.min(DEFAULT_SFX_MAX_DURATION_SEC, maxDurAvailable));
                }}
                className="px-2 py-0.5 rounded text-[10px] bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 cursor-pointer"
              >
                Máx. {DEFAULT_SFX_MAX_DURATION_SEC} s
              </button>
            </div>

            {limitDuration && (
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <div className="space-y-0.5">
                  <label className="text-[10px] text-slate-400">Inicio (s)</label>
                  <input
                    type="number"
                    min={0}
                    max={Math.max(0, endSec - 0.1)}
                    step={0.1}
                    value={startSec}
                    onChange={(e) => setStartSec(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-white"
                  />
                </div>
                <div className="space-y-0.5">
                  <label className="text-[10px] text-slate-400">Fin (s)</label>
                  <input
                    type="number"
                    min={Math.min(maxDurAvailable, startSec + 0.1)}
                    max={maxDurAvailable}
                    step={0.1}
                    value={endSec}
                    onChange={(e) =>
                      setEndSec(
                        Math.max(startSec + 0.1, Math.min(maxDurAvailable, Number(e.target.value) || DEFAULT_SFX_MAX_DURATION_SEC))
                      )
                    }
                    className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-white"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Resumen del resultado y escucha previa */}
        <div className="flex items-center justify-between gap-2 bg-slate-800/70 border border-slate-700 rounded-lg p-2.5">
          <button
            type="button"
            onClick={handleTogglePlay}
            disabled={isBusy}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            {isBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : isPlaying ? (
              <Square className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" />
            )}
            <span>{isPlaying ? 'Detener' : 'Escuchar antes de subir'}</span>
          </button>

          <div className="text-right text-[11px] leading-tight">
            {isBusy ? (
              <span className="text-slate-400">Procesando MP3…</span>
            ) : processed ? (
              <>
                <div className={tooBigAfterProcess ? 'text-rose-400 font-semibold' : 'text-emerald-400 font-semibold'}>
                  MP3 · {formatBytes(processed.processedSizeBytes)}
                  {processed.bitrateKbps ? ` (${processed.bitrateKbps} kbps)` : ''}
                </div>
                <div className="text-slate-400 text-[10px]">
                  {processed.processedDurationSec.toFixed(2)} s listo para subir
                </div>
              </>
            ) : (
              <span className="text-slate-400">{formatBytes(file.size)}</span>
            )}
          </div>
        </div>

        {error && (
          <div className="text-[11px] text-rose-300 bg-rose-950/70 border border-rose-500/50 rounded px-2.5 py-1.5">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              stopPreview();
              onClose();
            }}
            className="px-3 py-1.5 rounded-lg text-xs text-slate-300 bg-slate-800 hover:bg-slate-700 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleUpload}
            disabled={isBusy || isUploading || tooBigAfterProcess}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-sky-600 hover:bg-sky-500 disabled:opacity-45 flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{isUploading ? 'Subiendo…' : 'Subir sonido'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
