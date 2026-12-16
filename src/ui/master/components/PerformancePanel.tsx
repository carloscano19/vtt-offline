import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  X,
  Film,
  Image as ImageIcon,
  Flame,
  Sparkles,
  BrickWall,
  Pause,
  Play,
  Eye,
  EyeOff,
  Crosshair,
  Zap,
  SunDim,
  Minimize2,
  Tv,
  Monitor,
  AlertTriangle
} from 'lucide-react';
import { useUIStore } from '../../../stores/useUIStore';
import { useGameStore } from '../../../stores/useGameStore';
import { db } from '../../../db/dexie';
import { videoManager } from '../../../modules/media/videoManager';
import {
  analyzeScenePerformance,
  formatMegabytes,
  getFpsHealthColor,
  PERF_REFRESH_INTERVAL_MS,
  performanceMonitor,
  reduceEntityAssetResolution,
  type AssetPerfMetadata,
  type FpsHealth,
  type FpsSnapshot,
  type LongFrameEntry,
  type PerfCategory,
  type PerfRankingItem,
  type ScenePerformanceReport,
  type TvFpsSnapshot
} from '../../../modules/performance/performanceMonitor';

function healthTextClass(health: FpsHealth): string {
  if (health === 'green') return 'text-emerald-400';
  if (health === 'amber') return 'text-amber-400';
  return 'text-rose-400';
}

function healthBadgeClass(health: FpsHealth): string {
  if (health === 'green') return 'bg-emerald-950/70 border-emerald-500/60 text-emerald-300';
  if (health === 'amber') return 'bg-amber-950/70 border-amber-500/60 text-amber-300';
  return 'bg-rose-950/70 border-rose-500/60 text-rose-300';
}

function getCategoryIcon(cat: PerfCategory) {
  switch (cat) {
    case 'video':
      return <Film className="w-4 h-4 text-amber-400 shrink-0" />;
    case 'texture':
      return <ImageIcon className="w-4 h-4 text-sky-400 shrink-0" />;
    case 'light':
      return <Flame className="w-4 h-4 text-orange-400 shrink-0" />;
    case 'effect':
      return <Sparkles className="w-4 h-4 text-purple-400 shrink-0" />;
    case 'walls':
      return <BrickWall className="w-4 h-4 text-rose-400 shrink-0" />;
  }
}

export const PerformancePanel: React.FC = () => {
  const isOpen = useUIStore((s) => s.showPerformancePanel);
  const setShowPerformancePanel = useUIStore((s) => s.setShowPerformancePanel);
  const selectEntity = useUIStore((s) => s.selectEntity);
  const addToast = useUIStore((s) => s.addToast);

  const [masterFps, setMasterFps] = useState<FpsSnapshot>(() => performanceMonitor.getLocalFps());
  const [tvFps, setTvFps] = useState<TvFpsSnapshot | null>(() => performanceMonitor.getTvFps());
  const [longFrames, setLongFrames] = useState<LongFrameEntry[]>(() => performanceMonitor.getCombinedLongFrames());
  const [report, setReport] = useState<ScenePerformanceReport | null>(null);
  const [assetsById, setAssetsById] = useState<Record<string, AssetPerfMetadata>>({});
  const assetMetaCacheRef = useRef<Record<string, AssetPerfMetadata>>({});
  const [lightMode, setLightMode] = useState<boolean>(() => performanceMonitor.isLightModeEnabled());
  const [categoryFilter, setCategoryFilter] = useState<'all' | PerfCategory>('all');
  const [reducingEntityId, setReducingEntityId] = useState<string | null>(null);
  const [confirmIgnoreWallsId, setConfirmIgnoreWallsId] = useState<string | null>(null);

  const refreshReport = useCallback(async () => {
    const fps = performanceMonitor.sampleLocalFps();
    setMasterFps(fps);
    setTvFps(performanceMonitor.getTvFps());
    setLongFrames(performanceMonitor.getCombinedLongFrames());
    setLightMode(performanceMonitor.isLightModeEnabled());

    const currentGame = useGameStore.getState().game;

    // Cargar metadatos ÚNICAMENTE de los assetIds presentes en la escena que aún no estén cacheados
    // (evita leer todos los blobs de IndexedDB cada 2 s, que provocaba tirones de GC/IDB de 1-2 s).
    const neededIds = new Set<string>();
    for (const ent of currentGame.entities) {
      if (ent.assetId && !assetMetaCacheRef.current[ent.assetId]) {
        neededIds.add(ent.assetId);
      }
    }
    if (neededIds.size > 0) {
      try {
        const fetched = await db.assets.bulkGet(Array.from(neededIds));
        const nextCache = { ...assetMetaCacheRef.current };
        for (const a of fetched) {
          if (!a) continue;
          nextCache[a.id] = {
            name: a.name,
            type: a.type,
            mimeType: a.mimeType,
            width: a.width,
            height: a.height
          };
        }
        assetMetaCacheRef.current = nextCache;
        setAssetsById(nextCache);
      } catch {
        // ignore
      }
    }

    setReport(analyzeScenePerformance(currentGame, assetMetaCacheRef.current));
  }, []);

  // Refresco estrictamente cada 2 segundos solo mientras el panel está abierto (nada por frame)
  useEffect(() => {
    if (!isOpen) return;
    refreshReport();
    const timer = setInterval(() => {
      refreshReport();
    }, PERF_REFRESH_INTERVAL_MS);

    const unsubLightMode = performanceMonitor.onLightModeChange((active) => {
      setLightMode(active);
    });

    return () => {
      clearInterval(timer);
      unsubLightMode();
    };
  }, [isOpen, refreshReport]);

  if (!isOpen) return null;

  const masterHealth = getFpsHealthColor(masterFps.currentFps);
  const tvHealth = tvFps ? getFpsHealthColor(tvFps.currentFps) : null;

  const visibleItems = (report?.items || []).filter(
    (item) => categoryFilter === 'all' || item.category === categoryFilter
  );

  const handleToggleLightMode = () => {
    const next = !lightMode;
    const res = performanceMonitor.setLightMode(next, assetsById);
    setLightMode(next);
    if (next) {
      addToast(
        `Modo ligero activado (${res.pausedVideos} vídeos pausados, ${res.calmedLights} luces sin parpadeo, sin bloom/onda en muertes)`,
        'info',
        4500
      );
    } else {
      addToast('Modo ligero desactivado: efectos y vídeos restaurados', 'info', 3000);
    }
    refreshReport();
  };

  const handleToggleVideoPause = (item: PerfRankingItem) => {
    if (!item.entityId) return;
    if (item.isPaused) {
      videoManager.resumeEntityVideo(item.entityId, item.assetId);
      addToast(`Vídeo reanudado: ${item.name}`, 'info', 2000);
    } else {
      videoManager.pauseEntityVideo(item.entityId, item.assetId);
      addToast(`Vídeo pausado: ${item.name}`, 'info', 2000);
    }
    refreshReport();
  };

  const handleToggleHide = (item: PerfRankingItem) => {
    if (!item.entityId) return;
    useGameStore.getState().toggleEntityVisibility(item.entityId);
    refreshReport();
  };

  const handleSelectAndCenter = (item: PerfRankingItem) => {
    if (!item.entityId) return;
    selectEntity(item.entityId);
    if (typeof item.entityX === 'number' && typeof item.entityY === 'number') {
      useGameStore.getState().setMasterCamera({ x: item.entityX, y: item.entityY });
    }
  };

  const handleDisableFlicker = (item: PerfRankingItem) => {
    if (!item.entityId) return;
    const ent = useGameStore.getState().game.entities.find((e) => e.id === item.entityId);
    if (!ent?.light) return;
    useGameStore.getState().updateEntity(
      ent.id,
      { light: { ...ent.light, flicker: false } },
      true
    );
    addToast(`Parpadeo quitado en ${item.name} (Ctrl+Z para deshacer)`, 'info', 2500);
    refreshReport();
  };

  const handleConfirmIgnoreWalls = (item: PerfRankingItem) => {
    if (!item.entityId) return;
    const ent = useGameStore.getState().game.entities.find((e) => e.id === item.entityId);
    if (!ent?.light) return;
    useGameStore.getState().updateEntity(
      ent.id,
      { light: { ...ent.light, castShadows: false } },
      true
    );
    setConfirmIgnoreWallsId(null);
    addToast(`${item.name} ahora atraviesa paredes (Ctrl+Z para deshacer)`, 'info', 2500);
    refreshReport();
  };

  const handleRestoreRespectWalls = (item: PerfRankingItem) => {
    if (!item.entityId) return;
    const ent = useGameStore.getState().game.entities.find((e) => e.id === item.entityId);
    if (!ent?.light) return;
    useGameStore.getState().updateEntity(
      ent.id,
      { light: { ...ent.light, castShadows: true } },
      true
    );
    setConfirmIgnoreWallsId(null);
    addToast(`${item.name} vuelve a respetar paredes (Ctrl+Z para deshacer)`, 'info', 2500);
    refreshReport();
  };

  const handleDownscale = async (item: PerfRankingItem) => {
    if (!item.entityId || reducingEntityId) return;
    setReducingEntityId(item.entityId);
    try {
      const res = await reduceEntityAssetResolution(item.entityId);
      addToast(
        `«${item.name}» reducido a ${res.newWidth}×${res.newHeight} en la Biblioteca (Ctrl+Z para deshacer)`,
        'success',
        4000
      );
      await refreshReport();
    } catch (err: any) {
      addToast(err?.message || 'No se pudo reducir la resolución.', 'warning', 3500);
    } finally {
      setReducingEntityId(null);
    }
  };

  const summary = report?.summary;

  return (
    <div
      role="dialog"
      aria-label="Panel de Rendimiento"
      className="fixed top-14 right-4 z-[55] w-[540px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-5rem)] bg-slate-900/98 border border-slate-700 rounded-xl shadow-2xl text-slate-200 flex flex-col overflow-hidden select-none backdrop-blur-md"
    >
      {/* Cabecera */}
      <div className="px-4 py-3 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-sky-400" />
          <h2 className="text-sm font-bold text-white">Rendimiento de la escena</h2>
          <span className="text-[10px] text-slate-500 font-mono">refresco cada 2 s</span>
        </div>
        <button
          type="button"
          onClick={() => setShowPerformancePanel(false)}
          className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          aria-label="Cerrar panel de rendimiento"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Métricas FPS (Máster + Tele) y Botón "Modo ligero" */}
      <div className="p-3 border-b border-slate-800 bg-slate-950/40 space-y-2.5">
        <div className="grid grid-cols-2 gap-2">
          {/* Máster FPS */}
          <div
            className={`rounded-lg border px-3 py-2 flex items-center justify-between ${
              masterFps.throttled
                ? 'bg-slate-900/80 border-slate-600 text-slate-300'
                : healthBadgeClass(masterHealth)
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Monitor className="w-4 h-4 opacity-80 shrink-0" />
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-wider opacity-80 font-semibold">Máster</div>
                <div className="text-[11px] opacity-85 truncate">
                  {masterFps.throttled ? 'Ventana en segundo plano o tapada' : `Media: ${masterFps.avgFps} fps`}
                </div>
              </div>
            </div>
            {masterFps.throttled ? (
              <span className="text-[10px] font-mono text-slate-400 shrink-0 ml-1">en pausa</span>
            ) : (
              <div className={`text-xl font-black font-mono ${healthTextClass(masterHealth)}`}>
                {masterFps.currentFps}
                <span className="text-[10px] font-semibold ml-0.5">fps</span>
              </div>
            )}
          </div>

          {/* Tele FPS */}
          {tvFps && tvHealth ? (
            <div
              className={`rounded-lg border px-3 py-2 flex items-center justify-between ${
                tvFps.throttled
                  ? 'bg-slate-900/80 border-slate-600 text-slate-300'
                  : healthBadgeClass(tvHealth)
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Tv className="w-4 h-4 opacity-80 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider opacity-80 font-semibold">Tele (TV)</div>
                  <div className="text-[11px] opacity-85 truncate">
                    {tvFps.throttled ? 'Ventana en segundo plano o tapada' : `Media: ${tvFps.avgFps} fps`}
                  </div>
                </div>
              </div>
              {tvFps.throttled ? (
                <span className="text-[10px] font-mono text-slate-400 shrink-0 ml-1">en pausa</span>
              ) : (
                <div className={`text-xl font-black font-mono ${healthTextClass(tvHealth)}`}>
                  {tvFps.currentFps}
                  <span className="text-[10px] font-semibold ml-0.5">fps</span>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 flex items-center justify-between text-slate-500">
              <div className="flex items-center gap-2">
                <Tv className="w-4 h-4 opacity-60" />
                <div>
                  <div className="text-[10px] uppercase tracking-wider font-semibold">Tele (TV)</div>
                  <div className="text-[11px]">Ventana cerrada</div>
                </div>
              </div>
              <span className="text-xs font-mono">—</span>
            </div>
          )}
        </div>

        {/* Registro de fotogramas largos (> 100 ms) */}
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-2 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
              Fotogramas largos (&gt; 100 ms) · últimos {longFrames.length}/10
            </span>
            {longFrames.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  performanceMonitor.clearLongFrames();
                  setLongFrames([]);
                }}
                className="text-[10px] text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Limpiar
              </button>
            )}
          </div>
          {longFrames.length === 0 ? (
            <div className="text-[11px] text-emerald-400/90">Sin tirones detectados</div>
          ) : (
            <ul className="space-y-0.5 max-h-24 overflow-y-auto pr-1 text-[10px] font-mono">
              {longFrames.map((lf, idx) => (
                <li
                  key={`${lf.timestamp}-${idx}`}
                  className="flex items-center justify-between gap-2 text-slate-300"
                >
                  <span className="truncate">
                    <span className={lf.source === 'tv' ? 'text-sky-400' : 'text-amber-300'}>
                      [{lf.source === 'tv' ? 'TV' : 'Máster'}]
                    </span>{' '}
                    {lf.cause}
                  </span>
                  <span className="text-rose-400 font-bold shrink-0">{lf.durationMs} ms</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Botón "Modo ligero" */}
        <button
          type="button"
          onClick={handleToggleLightMode}
          className={`w-full py-2 px-3 rounded-lg border text-xs font-bold flex items-center justify-between transition-all cursor-pointer ${
            lightMode
              ? 'bg-emerald-600/25 border-emerald-400 text-emerald-200 shadow-sm'
              : 'bg-slate-800/90 hover:bg-slate-700 border-slate-600 text-slate-200'
          }`}
          title="Pausa vídeos ocultos o fuera de la vista, quita el parpadeo de luces y desactiva bloom/deformación en muertes"
        >
          <span className="flex items-center gap-2">
            <Zap className={`w-4 h-4 ${lightMode ? 'text-emerald-300' : 'text-amber-400'}`} />
            <span>Modo ligero</span>
          </span>
          <span className="text-[11px] font-mono">
            {lightMode ? 'ACTIVO (clic para restaurar)' : 'Activar optimización rápida'}
          </span>
        </button>

        {/* Resumen rápido por categoría */}
        {summary && (
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`px-2 py-1 rounded border cursor-pointer ${
                categoryFilter === 'all'
                  ? 'bg-sky-600/30 border-sky-500 text-sky-200 font-semibold'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              Todo ({report?.items.length || 0})
            </button>
            <button
              type="button"
              onClick={() => setCategoryFilter('video')}
              className={`px-2 py-1 rounded border cursor-pointer ${
                categoryFilter === 'video'
                  ? 'bg-amber-600/30 border-amber-500 text-amber-200 font-semibold'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              🎞 Vídeos {summary.videos.playing}/{summary.videos.total}
            </button>
            <button
              type="button"
              onClick={() => setCategoryFilter('texture')}
              className={`px-2 py-1 rounded border cursor-pointer ${
                categoryFilter === 'texture'
                  ? 'bg-sky-600/30 border-sky-500 text-sky-200 font-semibold'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              🖼 {formatMegabytes(summary.textures.totalGpuBytes)}
              {summary.textures.over16MbCount > 0 ? ` (${summary.textures.over16MbCount} >16MB)` : ''}
            </button>
            <button
              type="button"
              onClick={() => setCategoryFilter('light')}
              className={`px-2 py-1 rounded border cursor-pointer ${
                categoryFilter === 'light'
                  ? 'bg-orange-600/30 border-orange-500 text-orange-200 font-semibold'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              💡 {summary.lights.total} ({summary.lights.withShadows} somb. · {summary.lights.withCone} cono · {summary.lights.withFlicker} parp.)
            </button>
            <button
              type="button"
              onClick={() => setCategoryFilter('effect')}
              className={`px-2 py-1 rounded border cursor-pointer ${
                categoryFilter === 'effect'
                  ? 'bg-purple-600/30 border-purple-500 text-purple-200 font-semibold'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              ✨ Efectos {summary.effects.totalAnimated + (summary.effects.weatherActive ? 1 : 0) + (summary.effects.statusEffectsTokens > 0 ? 1 : 0)}
              {summary.effects.statusEffectsTokens > 0
                ? ` · Efectos de estado: ${summary.effects.statusEffectsParticles} part.`
                : ''}
            </button>
            <button
              type="button"
              onClick={() => setCategoryFilter('walls')}
              className={`px-2 py-1 rounded border cursor-pointer ${
                categoryFilter === 'walls'
                  ? 'bg-rose-600/30 border-rose-500 text-rose-200 font-semibold'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              🧱 {summary.walls.totalSegments} seg.
            </button>
          </div>
        )}
      </div>

      {/* Ranking ordenado por coste estimado */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {visibleItems.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">
            No hay elementos pesados en esta categoría.
          </div>
        ) : (
          visibleItems.map((item) => {
            const isReducing = reducingEntityId === item.entityId;
            return (
              <div
                key={item.id}
                className={`rounded-lg border p-2.5 space-y-2 ${
                  item.isOver16Mb || item.isHiddenPlaying
                    ? 'bg-amber-950/25 border-amber-600/50'
                    : 'bg-slate-950/60 border-slate-800'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <div className="mt-0.5">{getCategoryIcon(item.category)}</div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold text-white truncate max-w-[260px]" title={item.name}>
                          {item.name}
                        </span>
                        {item.ignoresWalls && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-950/80 border border-sky-500/60 text-sky-300 text-[10px] font-semibold">
                            Atraviesa paredes
                          </span>
                        )}
                        {item.warning && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-950/80 border border-amber-500/60 text-amber-300 text-[10px] font-semibold">
                            <AlertTriangle className="w-3 h-3" />
                            {item.warning}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">{item.details}</div>
                    </div>
                  </div>
                  <span
                    className="shrink-0 px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] font-mono text-slate-300"
                    title="Coste estimado relativo"
                  >
                    coste {item.estimatedCost}
                  </span>
                </div>

                {/* Acciones rápidas contextuales */}
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {item.canPauseVideo && (
                    <button
                      type="button"
                      onClick={() => handleToggleVideoPause(item)}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-amber-200 flex items-center gap-1 cursor-pointer"
                    >
                      {item.isPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                      <span>{item.isPaused ? 'Reanudar' : 'Pausar vídeo'}</span>
                    </button>
                  )}

                  {item.canHide && (
                    <button
                      type="button"
                      onClick={() => handleToggleHide(item)}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-200 flex items-center gap-1 cursor-pointer"
                    >
                      {item.isVisibleToPlayers ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      <span>{item.isVisibleToPlayers ? 'Ocultar' : 'Mostrar'}</span>
                    </button>
                  )}

                  {item.canSelect && (
                    <button
                      type="button"
                      onClick={() => handleSelectAndCenter(item)}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-sky-700/80 border border-slate-700 text-[11px] text-sky-200 flex items-center gap-1 cursor-pointer"
                    >
                      <Crosshair className="w-3 h-3" />
                      <span>Seleccionar y centrar</span>
                    </button>
                  )}

                  {item.canDisableFlicker && (
                    <button
                      type="button"
                      onClick={() => handleDisableFlicker(item)}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-orange-900/70 border border-slate-700 text-[11px] text-orange-200 flex items-center gap-1 cursor-pointer"
                    >
                      <SunDim className="w-3 h-3" />
                      <span>Quitar parpadeo</span>
                    </button>
                  )}

                  {item.canDisableShadows && confirmIgnoreWallsId !== item.id && (
                    <button
                      type="button"
                      onClick={() => setConfirmIgnoreWallsId(item.id)}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-orange-900/70 border border-slate-700 text-[11px] text-orange-200 flex items-center gap-1 cursor-pointer"
                    >
                      <EyeOff className="w-3 h-3" />
                      <span>Ignorar paredes (más ligera)</span>
                    </button>
                  )}

                  {item.canEnableShadows && (
                    <button
                      type="button"
                      onClick={() => handleRestoreRespectWalls(item)}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-sky-800/80 border border-sky-700/60 text-[11px] text-sky-200 flex items-center gap-1 cursor-pointer"
                    >
                      <BrickWall className="w-3 h-3" />
                      <span>Volver a respetar paredes</span>
                    </button>
                  )}

                  {item.canDownscale && (
                    <button
                      type="button"
                      disabled={Boolean(reducingEntityId)}
                      onClick={() => handleDownscale(item)}
                      className="px-2 py-1 rounded bg-indigo-950/80 hover:bg-indigo-800/80 disabled:opacity-40 border border-indigo-600/60 text-[11px] text-indigo-200 flex items-center gap-1 cursor-pointer"
                      title="Genera una versión a la mitad de tamaño en la Biblioteca y la aplica a esta entidad (reversible con Ctrl+Z)"
                    >
                      <Minimize2 className="w-3 h-3" />
                      <span>{isReducing ? 'Reduciendo...' : 'Reducir resolución'}</span>
                    </button>
                  )}
                </div>

                {confirmIgnoreWallsId === item.id && (
                  <div className="rounded-md bg-amber-950/70 border border-amber-500/60 px-2.5 py-2 flex items-center justify-between gap-2 text-[11px] text-amber-100">
                    <span>Esta luz atravesará paredes y puertas. ¿Seguro?</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleConfirmIgnoreWalls(item)}
                        className="px-2 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-semibold cursor-pointer"
                      >
                        Sí
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmIgnoreWallsId(null)}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                      >
                        Cancelar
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
  );
};
