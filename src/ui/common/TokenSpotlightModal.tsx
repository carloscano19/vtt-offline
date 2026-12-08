import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X, Tv, EyeOff, Loader2, ZoomIn, RotateCw } from 'lucide-react';
import { useGameStore } from '../../stores/useGameStore';
import { getAsset } from '../../db/dexie';
import { syncChannel } from '../../modules/sync/syncChannel';
import { applyChromaKeyToImageData } from '../../modules/filters/chromaKey';
import {
  getEffectiveSpotlightRotation,
  getMasterSpotlightDefaultRotation
} from '../../modules/settings/spotlightOrientation';
import type { EntityChromaKey } from '../../types/entity';

interface TokenSpotlightModalProps {
  isMaster: boolean;
  allowLocalDismiss?: boolean;
}

interface LoadedMedia {
  url: string;
  isVideo: boolean;
  needsLiveVideoChroma: boolean;
}

export const TokenSpotlightModal: React.FC<TokenSpotlightModalProps> = ({
  isMaster,
  allowLocalDismiss = false
}) => {
  const spotlight = useGameStore((s) => s.game.spotlight);
  const tokenNameVisibility = useGameStore((s) => s.game.tokenNameVisibility ?? 'master_only');
  const entityHideName = useGameStore((s) => {
    if (!s.game.spotlight) return false;
    const ent = s.game.entities.find((e) => e.id === s.game.spotlight?.entityId);
    return Boolean(ent?.hideName);
  });
  const setSpotlightShowOnPlayers = useGameStore((s) => s.setSpotlightShowOnPlayers);
  const closeSpotlight = useGameStore((s) => s.closeSpotlight);

  const [dismissedOpenedAt, setDismissedOpenedAt] = useState<number | null>(null);
  const [reloadCounter, setReloadCounter] = useState(0);
  const [media, setMedia] = useState<LoadedMedia | null>(null);
  const [loading, setLoading] = useState(false);
  // Ángulo acumulado solo en el máster para que la transición de 270° -> 0° gire suavemente hacia delante (+90°)
  const [masterRotationDeg, setMasterRotationDeg] = useState<number>(() =>
    isMaster ? getMasterSpotlightDefaultRotation() : 0
  );

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const isVisible = Boolean(
    spotlight &&
      (isMaster ||
        (spotlight.showOnPlayers &&
          !(allowLocalDismiss && dismissedOpenedAt === spotlight.openedAt)))
  );

  // Al abrir una vista ampliada en el máster, inicializar con la orientación por defecto (180° por defecto)
  useEffect(() => {
    if (!isVisible || !isMaster) return;
    setMasterRotationDeg(getMasterSpotlightDefaultRotation());
  }, [isVisible, isMaster, spotlight?.openedAt]);

  const handleRotateMaster = useCallback(() => {
    if (!isMaster) return;
    setMasterRotationDeg((deg) => deg + 90);
  }, [isMaster]);

  // Escuchar descargas de assets en segundo plano (TV y jugadores remotos)
  useEffect(() => {
    if (!spotlight?.assetId) return;
    const targetAssetId = spotlight.assetId;

    const cleanupSync = syncChannel.onAssetDownloaded((assetId) => {
      if (assetId === targetAssetId) {
        setReloadCounter((c) => c + 1);
      }
    });

    const handleCustomAsset = (e: Event) => {
      const detail = (e as CustomEvent<{ assetId?: string }>).detail;
      if (detail?.assetId === targetAssetId) {
        setReloadCounter((c) => c + 1);
      }
    };

    window.addEventListener('vtt:asset-downloaded', handleCustomAsset);
    return () => {
      cleanupSync();
      window.removeEventListener('vtt:asset-downloaded', handleCustomAsset);
    };
  }, [spotlight?.assetId]);

  // Cargar media del asset desde Dexie (respetando vídeo, GIF y Chroma Key)
  const ckEnabled = Boolean(spotlight?.chromaKey?.enabled);
  const ckColor = spotlight?.chromaKey?.color || '#00ff00';
  const ckTolerance = spotlight?.chromaKey?.tolerance ?? 15;

  useEffect(() => {
    if (!isVisible || !spotlight?.assetId) {
      setMedia(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const createdUrls: string[] = [];

    const registerUrl = (blob: Blob): string => {
      const url = URL.createObjectURL(blob);
      createdUrls.push(url);
      return url;
    };

    const load = async () => {
      setLoading(true);
      try {
        const asset = await getAsset(spotlight.assetId);
        if (cancelled) return;
        if (!asset || !asset.blob) {
          setMedia(null);
          setLoading(false);
          return;
        }

        const isVideo = asset.type === 'video' || asset.mimeType.startsWith('video/');
        const isGif = asset.type === 'gif' || asset.mimeType === 'image/gif';

        if (isVideo) {
          const url = registerUrl(asset.blob);
          setMedia({
            url,
            isVideo: true,
            needsLiveVideoChroma: ckEnabled
          });
          setLoading(false);
          return;
        }

        // Imagen estática con Chroma Key: procesar en canvas una sola vez
        if (!isGif && ckEnabled) {
          const rawUrl = registerUrl(asset.blob);
          const img = new Image();
          img.src = rawUrl;
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = (err) => reject(err);
          });
          if (cancelled) return;

          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          if (w > 0 && h > 0) {
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, 0, 0, w, h);
              const imgData = ctx.getImageData(0, 0, w, h);
              applyChromaKeyToImageData(imgData, ckColor, ckTolerance);
              ctx.putImageData(imgData, 0, 0);
              const processedBlob = await new Promise<Blob | null>((resolve) =>
                canvas.toBlob((b) => resolve(b), 'image/png')
              );
              if (!cancelled && processedBlob) {
                const processedUrl = registerUrl(processedBlob);
                setMedia({
                  url: processedUrl,
                  isVideo: false,
                  needsLiveVideoChroma: false
                });
                setLoading(false);
                return;
              }
            }
          }
        }

        const url = registerUrl(asset.blob);
        setMedia({
          url,
          isVideo: false,
          needsLiveVideoChroma: false
        });
        setLoading(false);
      } catch (err) {
        console.warn('[TokenSpotlightModal] Error al cargar imagen ampliada:', err);
        if (!cancelled) {
          setMedia(null);
          setLoading(false);
        }
      }
    };

    load();

    return () => {
      cancelled = true;
      for (const u of createdUrls) {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore
        }
      }
    };
  }, [isVisible, spotlight?.assetId, ckEnabled, ckColor, ckTolerance, reloadCounter]);

  // Renderizado en vivo con Chroma Key para vídeos
  useEffect(() => {
    if (!isVisible || !media?.isVideo || !media.needsLiveVideoChroma) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    const ck: EntityChromaKey = {
      enabled: true,
      color: ckColor,
      tolerance: ckTolerance
    };

    let rafId = 0;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const renderFrame = () => {
      if (ctx && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        applyChromaKeyToImageData(imgData, ck.color, ck.tolerance);
        ctx.putImageData(imgData, 0, 0);
      }
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [isVisible, media, ckColor, ckTolerance]);

  // Tecla Escape para cerrar y tecla R para girar 90° (solo máster)
  useEffect(() => {
    if (!isVisible || !spotlight) return;
    if (!isMaster && !allowLocalDismiss) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (isMaster) {
          closeSpotlight();
        } else if (allowLocalDismiss) {
          setDismissedOpenedAt(spotlight.openedAt);
        }
        return;
      }

      if (
        isMaster &&
        (e.key === 'r' || e.key === 'R') &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        handleRotateMaster();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isVisible, isMaster, allowLocalDismiss, spotlight, closeSpotlight, handleRotateMaster]);

  if (!isVisible || !spotlight) {
    return null;
  }

  const shouldShowName = isMaster || (tokenNameVisibility === 'all' && !entityHideName);
  const displayName = spotlight.name?.trim();
  const effectiveRotation = getEffectiveSpotlightRotation(isMaster, masterRotationDeg);
  const appliedTransformDeg = isMaster ? masterRotationDeg : 0;
  const isSideways = effectiveRotation === 90 || effectiveRotation === 270;
  const mediaSizeClass = isSideways
    ? 'max-w-[70vh] max-h-[70vw] object-contain rounded-xl drop-shadow-[0_14px_45px_rgba(0,0,0,0.85)]'
    : 'max-w-[84vw] max-h-[74vh] object-contain rounded-xl drop-shadow-[0_14px_45px_rgba(0,0,0,0.85)]';

  const handleBackdropClick = () => {
    if (isMaster) {
      closeSpotlight();
    } else if (allowLocalDismiss) {
      setDismissedOpenedAt(spotlight.openedAt);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center p-6 select-none animate-in fade-in duration-150"
      onClick={handleBackdropClick}
      role="dialog"
      aria-modal="true"
      aria-label={displayName ? `Vista ampliada de ${displayName}` : 'Vista ampliada'}
    >
      {/* Barra superior (controles del Máster o cierre local de jugador remoto) */}
      {isMaster ? (
        <div
          className="absolute top-4 inset-x-4 flex flex-wrap items-center justify-between gap-3 pointer-events-none"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="pointer-events-auto flex items-center gap-2 bg-slate-900/90 border border-slate-700/80 rounded-full px-3.5 py-1.5 shadow-xl backdrop-blur-md text-xs">
            <ZoomIn className="w-3.5 h-3.5 text-sky-400" />
            <span className="font-semibold text-slate-200">Vista ampliada</span>
            <span className="h-3.5 w-px bg-slate-700" />
            {spotlight.showOnPlayers ? (
              <span className="flex items-center gap-1.5 text-emerald-300 font-medium">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                Visible en TV / Jugadores
              </span>
            ) : (
              <span className="text-slate-400">Solo visible en Máster</span>
            )}
          </div>

          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              onClick={handleRotateMaster}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 bg-slate-900/95 hover:bg-slate-800 border border-slate-600 text-slate-100 shadow-xl transition-colors cursor-pointer"
              title={`Girar 90° solo en pantalla del máster (atajo: R) · Actual: ${effectiveRotation}°`}
              aria-label="Girar vista ampliada"
            >
              <RotateCw className="w-4 h-4 text-sky-400" />
              <span>Girar</span>
              <span className="text-[10px] font-mono text-slate-400 ml-0.5">
                ({effectiveRotation}° · R)
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSpotlightShowOnPlayers(!spotlight.showOnPlayers)}
              className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 border shadow-xl transition-all cursor-pointer ${
                spotlight.showOnPlayers
                  ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400/70 text-white shadow-emerald-950/50'
                  : 'bg-sky-600 hover:bg-sky-500 border-sky-400/70 text-white shadow-sky-950/50'
              }`}
              title={
                spotlight.showOnPlayers
                  ? 'Ocultar esta vista en la TV y jugadores remotos'
                  : 'Proyectar esta vista ampliada en la TV y jugadores remotos'
              }
            >
              {spotlight.showOnPlayers ? (
                <>
                  <EyeOff className="w-4 h-4" />
                  <span>Ocultar de TV / Jugadores</span>
                </>
              ) : (
                <>
                  <Tv className="w-4 h-4" />
                  <span>Mostrar en TV / Jugadores</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={closeSpotlight}
              className="px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 bg-slate-900/95 hover:bg-slate-800 border border-slate-600 text-slate-100 shadow-xl transition-colors cursor-pointer"
              title="Cerrar vista ampliada (Esc)"
            >
              <X className="w-4 h-4" />
              <span>Cerrar</span>
              <span className="text-[10px] font-mono text-slate-400 ml-0.5">(Esc)</span>
            </button>
          </div>
        </div>
      ) : allowLocalDismiss ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setDismissedOpenedAt(spotlight.openedAt);
          }}
          className="absolute top-4 right-4 px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-slate-200 hover:text-white shadow-xl backdrop-blur-md transition-colors cursor-pointer"
          title="Ocultar localmente (Esc)"
        >
          <X className="w-4 h-4" />
          <span>Cerrar vista</span>
        </button>
      ) : null}

      {/* Contenedor central de la imagen / vídeo + nombre (gira junto con la imagen solo en máster) */}
      <div
        data-spotlight-content="true"
        data-spotlight-rotation={effectiveRotation}
        style={
          isMaster
            ? { transform: `rotate(${appliedTransformDeg}deg)` }
            : { transform: 'rotate(0deg)' }
        }
        className="flex flex-col items-center justify-center max-w-[88vw] max-h-[82vh] gap-4 transition-transform duration-300 ease-out"
        onClick={(e) => e.stopPropagation()}
      >
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 text-slate-300 py-16">
            <Loader2 className="w-8 h-8 animate-spin text-sky-400" />
            <span className="text-xs">Cargando imagen...</span>
          </div>
        ) : media ? (
          media.isVideo ? (
            media.needsLiveVideoChroma ? (
              <>
                <video
                  ref={videoRef}
                  src={media.url}
                  autoPlay
                  loop
                  muted
                  playsInline
                  className="hidden"
                />
                <canvas
                  ref={canvasRef}
                  className={mediaSizeClass}
                />
              </>
            ) : (
              <video
                src={media.url}
                autoPlay
                loop
                muted
                playsInline
                className={mediaSizeClass}
              />
            )
          ) : (
            <img
              src={media.url}
              alt={shouldShowName && displayName ? displayName : 'Token ampliado'}
              className={mediaSizeClass}
              draggable={false}
            />
          )
        ) : (
          <div className="bg-slate-900/90 border border-slate-700 rounded-xl px-6 py-8 text-center text-slate-300 text-sm">
            No se encontró la imagen del elemento.
          </div>
        )}

        {/* Pie con nombre del token (gira solidariamente con la imagen) */}
        {shouldShowName && displayName && (
          <div className="px-5 py-2 rounded-full bg-slate-900/90 border border-slate-700/80 text-white text-base font-bold tracking-wide shadow-2xl backdrop-blur-md">
            {displayName}
          </div>
        )}
      </div>
    </div>
  );
};
