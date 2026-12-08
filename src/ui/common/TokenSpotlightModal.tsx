import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X, Tv, EyeOff, Loader2, ZoomIn, RotateCw, RotateCcw, Minus, Plus } from 'lucide-react';
import { useGameStore } from '../../stores/useGameStore';
import { getAsset } from '../../db/dexie';
import { syncChannel } from '../../modules/sync/syncChannel';
import { applyChromaKeyToImageData } from '../../modules/filters/chromaKey';
import {
  clampSpotlightZoom,
  getEffectiveSpotlightRotation,
  getEffectiveSpotlightZoom,
  getMasterSpotlightDefaultRotation,
  SPOTLIGHT_ZOOM_MAX,
  SPOTLIGHT_ZOOM_MIN,
  SPOTLIGHT_ZOOM_STEP,
  SPOTLIGHT_ZOOM_WHEEL_STEP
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
  // Zoom y desplazamiento (paneo) exclusivos del máster (siempre vuelven a 100 % al abrir)
  const [masterZoom, setMasterZoom] = useState<number>(SPOTLIGHT_ZOOM_MIN);
  const [masterPan, setMasterPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const isVisible = Boolean(
    spotlight &&
      (isMaster ||
        (spotlight.showOnPlayers &&
          !(allowLocalDismiss && dismissedOpenedAt === spotlight.openedAt)))
  );

  // Al abrir una vista ampliada en el máster, inicializar orientación por defecto (180°) y zoom 100 %
  useEffect(() => {
    if (!isVisible || !isMaster) return;
    setMasterRotationDeg(getMasterSpotlightDefaultRotation());
    setMasterZoom(SPOTLIGHT_ZOOM_MIN);
    setMasterPan({ x: 0, y: 0 });
    setIsPanning(false);
    panDragRef.current = null;
  }, [isVisible, isMaster, spotlight?.openedAt]);

  const handleRotateMaster = useCallback(() => {
    if (!isMaster) return;
    setMasterRotationDeg((deg) => deg + 90);
  }, [isMaster]);

  const applyMasterZoomDelta = useCallback(
    (delta: number) => {
      if (!isMaster) return;
      setMasterZoom((prev) => {
        const next = clampSpotlightZoom(prev + delta);
        if (next <= SPOTLIGHT_ZOOM_MIN) {
          setMasterPan({ x: 0, y: 0 });
        }
        return next;
      });
    },
    [isMaster]
  );

  const handleResetMasterZoom = useCallback(() => {
    if (!isMaster) return;
    setMasterZoom(SPOTLIGHT_ZOOM_MIN);
    setMasterPan({ x: 0, y: 0 });
    setIsPanning(false);
    panDragRef.current = null;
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

  // Tecla Escape para cerrar; tecla R para girar 90° y + / − / 0 para zoom (solo máster)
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

      if (!isMaster || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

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

      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        e.stopPropagation();
        handleRotateMaster();
      } else if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
        e.preventDefault();
        e.stopPropagation();
        applyMasterZoomDelta(SPOTLIGHT_ZOOM_STEP);
      } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        e.stopPropagation();
        applyMasterZoomDelta(-SPOTLIGHT_ZOOM_STEP);
      } else if (e.key === '0') {
        e.preventDefault();
        e.stopPropagation();
        handleResetMasterZoom();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [
    isVisible,
    isMaster,
    allowLocalDismiss,
    spotlight,
    closeSpotlight,
    handleRotateMaster,
    applyMasterZoomDelta,
    handleResetMasterZoom
  ]);

  if (!isVisible || !spotlight) {
    return null;
  }

  const shouldShowName = isMaster || (tokenNameVisibility === 'all' && !entityHideName);
  const displayName = spotlight.name?.trim();
  const effectiveRotation = getEffectiveSpotlightRotation(isMaster, masterRotationDeg);
  const appliedTransformDeg = isMaster ? masterRotationDeg : 0;
  const effectiveZoom = getEffectiveSpotlightZoom(isMaster, masterZoom);
  const zoomPercent = Math.round(effectiveZoom * 100);
  const appliedPanX = isMaster && effectiveZoom > SPOTLIGHT_ZOOM_MIN ? masterPan.x : 0;
  const appliedPanY = isMaster && effectiveZoom > SPOTLIGHT_ZOOM_MIN ? masterPan.y : 0;
  const isSideways = effectiveRotation === 90 || effectiveRotation === 270;
  const mediaSizeClass = isSideways
    ? 'max-w-[70vh] max-h-[70vw] object-contain rounded-xl drop-shadow-[0_14px_45px_rgba(0,0,0,0.85)]'
    : 'max-w-[84vw] max-h-[74vh] object-contain rounded-xl drop-shadow-[0_14px_45px_rgba(0,0,0,0.85)]';

  const handleWheelZoom = (e: React.WheelEvent) => {
    if (!isMaster) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? SPOTLIGHT_ZOOM_WHEEL_STEP : -SPOTLIGHT_ZOOM_WHEEL_STEP;
    applyMasterZoomDelta(delta);
  };

  const handleContentPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isMaster || effectiveZoom <= SPOTLIGHT_ZOOM_MIN || e.button !== 0) return;
    e.stopPropagation();
    panDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: masterPan.x,
      origY: masterPan.y,
      moved: false
    };
    setIsPanning(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture not supported
    }
  };

  const handleContentPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = panDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
      drag.moved = true;
    }
    setMasterPan({ x: drag.origX + dx, y: drag.origY + dy });
  };

  const handleContentPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = panDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    panDragRef.current = null;
    setIsPanning(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  };

  const handleBackdropClick = () => {
    if (isMaster) {
      closeSpotlight();
    } else if (allowLocalDismiss) {
      setDismissedOpenedAt(spotlight.openedAt);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center p-6 select-none animate-in fade-in duration-150 overflow-hidden"
      onClick={handleBackdropClick}
      onWheel={handleWheelZoom}
      role="dialog"
      aria-modal="true"
      aria-label={displayName ? `Vista ampliada de ${displayName}` : 'Vista ampliada'}
    >
      {/* Barra superior (controles del Máster o cierre local de jugador remoto) */}
      {isMaster ? (
        <div
          className="absolute top-4 inset-x-4 z-20 flex flex-wrap items-center justify-between gap-3 pointer-events-none"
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

          <div className="pointer-events-auto flex flex-wrap items-center gap-2">
            {/* Controles de zoom (solo máster) */}
            <div className="flex items-center rounded-lg bg-slate-900/95 border border-slate-600 shadow-xl overflow-hidden">
              <button
                type="button"
                disabled={effectiveZoom <= SPOTLIGHT_ZOOM_MIN}
                onClick={() => applyMasterZoomDelta(-SPOTLIGHT_ZOOM_STEP)}
                className="px-2.5 py-2 text-xs font-bold text-slate-100 hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer flex items-center"
                title="Alejar (tecla −)"
                aria-label="Alejar vista ampliada"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span
                className="px-2 text-xs font-mono font-semibold text-sky-300 min-w-[52px] text-center border-x border-slate-700/80"
                title="Zoom actual (solo pantalla del máster)"
              >
                {zoomPercent} %
              </span>
              <button
                type="button"
                disabled={effectiveZoom >= SPOTLIGHT_ZOOM_MAX}
                onClick={() => applyMasterZoomDelta(SPOTLIGHT_ZOOM_STEP)}
                className="px-2.5 py-2 text-xs font-bold text-slate-100 hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer flex items-center"
                title="Acercar (tecla +)"
                aria-label="Acercar vista ampliada"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={effectiveZoom <= SPOTLIGHT_ZOOM_MIN && appliedPanX === 0 && appliedPanY === 0}
                onClick={handleResetMasterZoom}
                className="px-2 py-2 text-xs text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed border-l border-slate-700/80 transition-colors cursor-pointer flex items-center gap-1"
                title="Volver al tamaño normal (100 % · tecla 0)"
                aria-label="Volver al tamaño normal"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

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

      {/* Contenedor central de la imagen / vídeo + nombre (gira y hace zoom solo en máster) */}
      <div
        data-spotlight-content="true"
        data-spotlight-rotation={effectiveRotation}
        data-spotlight-zoom={zoomPercent}
        style={
          isMaster
            ? {
                transform: `translate3d(${appliedPanX}px, ${appliedPanY}px, 0) scale(${effectiveZoom}) rotate(${appliedTransformDeg}deg)`
              }
            : { transform: 'translate3d(0px, 0px, 0) scale(1) rotate(0deg)' }
        }
        className={`flex flex-col items-center justify-center max-w-[88vw] max-h-[82vh] gap-4 ${
          isPanning ? 'transition-none cursor-grabbing' : 'transition-transform duration-300 ease-out'
        } ${isMaster && effectiveZoom > SPOTLIGHT_ZOOM_MIN && !isPanning ? 'cursor-grab' : ''}`}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={handleContentPointerDown}
        onPointerMove={handleContentPointerMove}
        onPointerUp={handleContentPointerUp}
        onPointerCancel={handleContentPointerUp}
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
