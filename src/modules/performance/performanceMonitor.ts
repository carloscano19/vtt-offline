import { GameState, AssetItem } from '../../types/game';
import { Entity } from '../../types/entity';
import { getAsset, saveAsset } from '../../db/dexie';
import { useGameStore } from '../../stores/useGameStore';
import { getAllWallSegments } from '../walls/wallManager';
import { isVideoOrAnimatedAsset, videoManager, type AssetMediaInfo } from '../media/videoManager';
import { getCachedTextureMetrics } from '../../pixi/utils/textureCache';
import {
  isWeatherActive,
  normalizeWeatherConfig,
  WEATHER_PRESET_MAP
} from '../weather/weatherConfig';
import {
  isDeathHeavyFiltersForceDisabled,
  setDeathHeavyFiltersForceDisabled
} from '../../pixi/layers/DeathCinematicsLayer';
import {
  extractAnimatedStatuses,
  type StatusEffectsMetrics
} from '../../pixi/layers/StatusEffectsLayer';
import { resolveTokenDisplayName } from '../../utils/tokenName';

export const TEXTURE_WARNING_BYTES = 16 * 1024 * 1024; // 16 MB
export const PERF_REFRESH_INTERVAL_MS = 2000;
export const LONG_FRAME_THRESHOLD_MS = 100;
export const MAX_LONG_FRAMES = 10;
const TV_FPS_STALE_MS = 6500;

export type FpsHealth = 'green' | 'amber' | 'red';
export type PerfCategory = 'video' | 'texture' | 'light' | 'effect' | 'walls';

export interface LongFrameEntry {
  timestamp: number;
  durationMs: number;
  cause: string;
  source: 'master' | 'tv';
}

export interface FpsSnapshot {
  currentFps: number;
  avgFps: number;
  /** True si document.hidden o el ticker está estrangulado por el navegador (ventana en segundo plano/tapada). */
  throttled?: boolean;
}

export interface TvFpsSnapshot extends FpsSnapshot {
  lastSeenAt: number;
  longFrames?: LongFrameEntry[];
}

export interface PerfRankingItem {
  id: string;
  entityId?: string;
  assetId?: string;
  category: PerfCategory;
  name: string;
  details: string;
  estimatedCost: number;
  warning?: string;
  gpuBytes?: number;
  isOver16Mb?: boolean;
  isHiddenPlaying?: boolean;
  isPaused?: boolean;
  isVisibleToPlayers?: boolean;
  canPauseVideo?: boolean;
  canHide?: boolean;
  canSelect?: boolean;
  canDisableFlicker?: boolean;
  canDisableShadows?: boolean;
  canEnableShadows?: boolean;
  ignoresWalls?: boolean;
  canDownscale?: boolean;
  entityX?: number;
  entityY?: number;
}

export interface ScenePerformanceSummary {
  videos: {
    total: number;
    playing: number;
    hiddenPlaying: number;
    paused: number;
  };
  textures: {
    total: number;
    totalGpuBytes: number;
    over16MbCount: number;
  };
  lights: {
    total: number;
    withShadows: number;
    withCone: number;
    withFlicker: number;
  };
  effects: {
    totalAnimated: number;
    weatherActive: boolean;
    statusEffectsTokens: number;
    statusEffectsParticles: number;
  };
  walls: {
    wallEntities: number;
    doorEntities: number;
    totalSegments: number;
  };
}

export interface ScenePerformanceReport {
  timestamp: number;
  summary: ScenePerformanceSummary;
  items: PerfRankingItem[];
}

export interface AssetPerfMetadata extends AssetMediaInfo {
  width?: number;
  height?: number;
}

export function getFpsHealthColor(fps: number): FpsHealth {
  if (fps >= 50) return 'green';
  if (fps >= 30) return 'amber';
  return 'red';
}

export function formatMegabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB`;
}

function getFallbackNameForType(type: Entity['type']): string {
  switch (type) {
    case 'map':
      return 'Mapa sin nombre';
    case 'object':
      return 'Objeto sin nombre';
    case 'effect':
      return 'Efecto sin nombre';
    case 'door':
      return 'Puerta sin nombre';
    case 'light':
      return 'Luz sin nombre';
    case 'wall':
      return 'Pared sin nombre';
    default:
      return 'Token sin nombre';
  }
}

function isEntityLightActive(e: Entity): boolean {
  if (!e.light) return false;
  if (e.light.enabled === false) return false;
  if (e.type === 'light') return true;
  if (e.type === 'effect') return Boolean(e.effect?.emitsLight);
  if (e.type === 'token') return e.light.enabled === true;
  return false;
}

function getContinuousAnimationLabels(e: Entity): string[] {
  const labels: string[] = [];
  if (e.type === 'effect' && e.effect?.preset === 'cross_revolving_door' && !e.effect.crossPaused) {
    labels.push('Trampa giratoria (recalcula visión)');
  }
  if (e.animations?.rotation?.enabled && !e.animations.rotation.paused) {
    labels.push('Rotación continua');
  }
  if (e.animations?.sway?.enabled) {
    labels.push(e.animations.sway.mode === 'pendulum' ? 'Péndulo' : 'Vaivén');
  }
  if (e.animations?.shake?.enabled) {
    labels.push('Temblor');
  }
  if (e.animations?.bounce?.enabled) {
    labels.push('Rebote');
  }
  const preset = e.effect?.preset;
  if (
    e.type === 'effect' &&
    !e.assetId &&
    preset &&
    preset !== 'cross_revolving_door' &&
    !preset.startsWith('death_')
  ) {
    labels.push(`Partículas (${preset})`);
  }
  return labels;
}

/**
 * Analiza el estado actual de la escena y devuelve un ranking ordenado por coste estimado.
 * Diseñada para ejecutarse bajo demanda cada 2 s solo cuando el panel Rendimiento está abierto.
 */
export function analyzeScenePerformance(
  game: GameState,
  assetsById: Record<string, AssetPerfMetadata> = {}
): ScenePerformanceReport {
  const entities = game.entities || [];
  const gridSize = game.grid?.size || 70;
  const items: PerfRankingItem[] = [];

  const summary: ScenePerformanceSummary = {
    videos: { total: 0, playing: 0, hiddenPlaying: 0, paused: 0 },
    textures: { total: 0, totalGpuBytes: 0, over16MbCount: 0 },
    lights: { total: 0, withShadows: 0, withCone: 0, withFlicker: 0 },
    effects: { totalAnimated: 0, weatherActive: false, statusEffectsTokens: 0, statusEffectsParticles: 0 },
    walls: { wallEntities: 0, doorEntities: 0, totalSegments: 0 }
  };

  for (const ent of entities) {
    const asset = ent.assetId ? assetsById[ent.assetId] : undefined;
    const displayName = resolveTokenDisplayName(
      ent.name,
      asset?.name,
      getFallbackNameForType(ent.type)
    );
    const isHidden = ent.visibleToPlayers === false;

    // 1. Vídeos y GIFs animados
    const cachedTex = ent.assetId ? getCachedTextureMetrics(ent.assetId, ent.chromaKey) : null;
    const isVideoAsset = isVideoOrAnimatedAsset(asset) || Boolean(cachedTex?.isAnimatedGif);

    if (ent.assetId && isVideoAsset) {
      const vidMetrics = videoManager.getVideoMetrics(ent.assetId, ent.id);
      const isPaused = Boolean(videoManager.isEntityVideoPaused(ent.id) || vidMetrics?.paused);
      const width = vidMetrics?.width || cachedTex?.pixelWidth || asset?.width || 0;
      const height = vidMetrics?.height || cachedTex?.pixelHeight || asset?.height || 0;
      const fps = isPaused
        ? 0
        : vidMetrics?.fps ?? (cachedTex?.isAnimatedGif ? cachedTex.gifFps : 24);
      const isHiddenPlaying = isHidden && !isPaused;

      summary.videos.total++;
      if (isPaused) {
        summary.videos.paused++;
      } else {
        summary.videos.playing++;
        if (isHiddenPlaying) summary.videos.hiddenPlaying++;
      }

      const megapixels = Math.max(0.25, (width * height) / 1_000_000 || 0.9);
      const baseCost = isPaused ? 6 : 28 + megapixels * 22 + fps * 0.6 + (isHiddenPlaying ? 18 : 0);
      const resLabel = width > 0 && height > 0 ? `${width}×${height}` : 'Resolución sin leer';
      const detailParts = [
        resLabel,
        isPaused ? 'Pausado' : `${fps} fps`,
        isHiddenPlaying ? 'Oculto pero reproduciéndose' : isHidden ? 'Oculto' : 'Visible'
      ];

      items.push({
        id: `video_${ent.id}`,
        entityId: ent.id,
        assetId: ent.assetId,
        category: 'video',
        name: displayName,
        details: detailParts.join(' · '),
        estimatedCost: Math.round(baseCost),
        warning: isHiddenPlaying ? 'Oculto reproduciéndose' : undefined,
        isHiddenPlaying,
        isPaused,
        isVisibleToPlayers: !isHidden,
        canPauseVideo: true,
        canHide: true,
        canSelect: true,
        canDownscale: width >= 256 || height >= 256 || (width === 0 && asset?.type === 'video'),
        entityX: ent.x,
        entityY: ent.y
      });
    } else if (ent.assetId) {
      // 2. Texturas estáticas (mapas, tokens, objetos, efectos de imagen)
      const pixelW = cachedTex?.pixelWidth || asset?.width || 0;
      const pixelH = cachedTex?.pixelHeight || asset?.height || 0;
      const gpuBytes = cachedTex?.estimatedBytes || pixelW * pixelH * 4;
      const isOver16Mb = gpuBytes > TEXTURE_WARNING_BYTES;

      if (gpuBytes > 0) {
        summary.textures.total++;
        summary.textures.totalGpuBytes += gpuBytes;
        if (isOver16Mb) summary.textures.over16MbCount++;

        const gpuMb = gpuBytes / (1024 * 1024);
        const cost = Math.round(gpuMb * 2.1 + (isOver16Mb ? 20 : 0));

        items.push({
          id: `tex_${ent.id}`,
          entityId: ent.id,
          assetId: ent.assetId,
          category: 'texture',
          name: displayName,
          details: `${pixelW}×${pixelH} · ${formatMegabytes(gpuBytes)} GPU`,
          estimatedCost: cost,
          warning: isOver16Mb ? '> 16 MB GPU' : undefined,
          gpuBytes,
          isOver16Mb,
          isVisibleToPlayers: !isHidden,
          canHide: true,
          canSelect: true,
          canDownscale: pixelW >= 256 || pixelH >= 256,
          entityX: ent.x,
          entityY: ent.y
        });
      }
    }

    // 3. Luces activas
    if (isEntityLightActive(ent) && ent.light) {
      const cfg = ent.light;
      const hasShadows = cfg.castShadows !== false;
      const hasCone = cfg.shape === 'cone';
      const hasFlicker = Boolean(cfg.flicker);
      const scaleMult =
        ent.type === 'effect'
          ? Math.max(0.2, (Math.abs(ent.scaleX || 1) + Math.abs(ent.scaleY || 1)) / 2)
          : 1;
      const radiusSquares = Math.round(
        ((cfg.brightRadiusInSquares ?? 4) + (cfg.dimRadiusInSquares ?? 2)) * scaleMult * 10
      ) / 10;

      summary.lights.total++;
      if (hasShadows) summary.lights.withShadows++;
      if (hasCone) summary.lights.withCone++;
      if (hasFlicker) summary.lights.withFlicker++;

      const cost =
        8 +
        (hasShadows ? 22 : 0) +
        (hasFlicker ? 16 : 0) +
        (hasCone ? 8 : 0) +
        Math.min(25, radiusSquares * 1.4);

      const traits: string[] = [`Radio ${radiusSquares} cas.`];
      if (hasShadows) traits.push('Sombras');
      if (hasCone) traits.push(`Cono ${cfg.coneAngle ?? 60}°`);
      if (hasFlicker) traits.push('Parpadeo');

      items.push({
        id: `light_${ent.id}`,
        entityId: ent.id,
        category: 'light',
        name: displayName,
        details: traits.join(' · '),
        estimatedCost: Math.round(cost),
        warning: hasShadows && hasFlicker ? 'Sombras + parpadeo' : undefined,
        isVisibleToPlayers: !isHidden,
        canHide: true,
        canSelect: true,
        canDisableFlicker: hasFlicker,
        canDisableShadows: hasShadows,
        canEnableShadows: !hasShadows,
        ignoresWalls: !hasShadows,
        entityX: ent.x,
        entityY: ent.y
      });
    }

    // 4. Efectos con partículas o animación continua
    const animLabels = getContinuousAnimationLabels(ent);
    if (animLabels.length > 0) {
      summary.effects.totalAnimated++;
      const isSpinningTrap =
        ent.type === 'effect' && ent.effect?.preset === 'cross_revolving_door' && !ent.effect.crossPaused;
      const cost = isSpinningTrap ? 48 : 16 + animLabels.length * 8;
      items.push({
        id: `fx_${ent.id}`,
        entityId: ent.id,
        category: 'effect',
        name: displayName,
        details: animLabels.join(' · '),
        estimatedCost: Math.round(cost),
        warning: isSpinningTrap ? 'Recalcula visión 10×/s' : undefined,
        isVisibleToPlayers: !isHidden,
        canHide: true,
        canSelect: true,
        entityX: ent.x,
        entityY: ent.y
      });
    }

    if (ent.type === 'wall') summary.walls.wallEntities++;
    if (ent.type === 'door') summary.walls.doorEntities++;
  }

  // 4b. Clima global activo
  const wNorm = normalizeWeatherConfig(game.weather);
  if (isWeatherActive(wNorm) && wNorm.type && wNorm.type !== 'none') {
    const meta = WEATHER_PRESET_MAP[wNorm.type];
    const intensityPct = Math.round(wNorm.intensity ?? 60);
    const weatherCost = Math.round(14 + (intensityPct / 100) * 26);
    summary.effects.weatherActive = true;
    items.push({
      id: 'weather_global',
      category: 'effect',
      name: 'Clima global',
      details: `${meta.label} ${intensityPct}%`,
      estimatedCost: weatherCost,
      warning: weatherCost >= 32 ? 'Partículas continuas' : undefined
    });
  }

  // 4c. Efectos animados de estado sobre tokens ("Efectos de estado")
  const liveStatusMetrics = performanceMonitor.getLiveStatusEffectsMetrics();
  const statusAnimsEnabled = game.statusAnimationsEnabled !== false;
  let tokensWithAnimatedStatus = 0;
  let totalAnimatedStatusCount = 0;
  for (const ent of entities) {
    const activeKinds = extractAnimatedStatuses(ent, false);
    if (activeKinds.length > 0) {
      tokensWithAnimatedStatus++;
      totalAnimatedStatusCount += activeKinds.length;
    }
  }
  const activeTokens = liveStatusMetrics ? liveStatusMetrics.activeTokens : tokensWithAnimatedStatus;
  const activeParticles = liveStatusMetrics
    ? liveStatusMetrics.activeParticles
    : statusAnimsEnabled
    ? Math.min(300, totalAnimatedStatusCount * 8)
    : 0;
  summary.effects.statusEffectsTokens = activeTokens;
  summary.effects.statusEffectsParticles = activeParticles;

  if (tokensWithAnimatedStatus > 0 || activeParticles > 0) {
    const qualityLabel = !statusAnimsEnabled
      ? 'Desactivado'
      : liveStatusMetrics?.qualityTier === 'tint_only'
      ? 'Solo tinte (<20 fps)'
      : liveStatusMetrics?.qualityTier === 'half'
      ? 'Mitad (<30 fps)'
      : `Intensidad ${
          game.statusAnimationsIntensity === 'low'
            ? 'baja'
            : game.statusAnimationsIntensity === 'high'
            ? 'alta'
            : 'media'
        }`;
    const poolInfo = liveStatusMetrics ? ` · Pool: ${liveStatusMetrics.pooledSprites}` : '';
    const statusCost = statusAnimsEnabled ? Math.round(4 + activeParticles * 0.16) : 0;
    items.push({
      id: 'status_effects_global',
      category: 'effect',
      name: 'Efectos de estado',
      details: `${activeTokens} tokens · ${activeParticles} partículas · ${qualityLabel}${poolInfo}`,
      estimatedCost: statusCost,
      warning: activeParticles >= 220 ? 'Muchas partículas de estado activas' : undefined
    });
  }

  // 5. Paredes y puertas (segmentos que afectan al cálculo de visión y sombras)
  const allSegments = getAllWallSegments(entities);
  summary.walls.totalSegments = allSegments.length;
  if (allSegments.length > 0) {
    items.push({
      id: 'walls_segments_summary',
      category: 'walls',
      name: 'Paredes y puertas (visión/sombras)',
      details: `${allSegments.length} segmentos · ${summary.walls.wallEntities} paredes · ${summary.walls.doorEntities} puertas (cuadrícula ${gridSize} px)`,
      estimatedCost: Math.round(allSegments.length * 0.45),
      warning: allSegments.length > 120 ? 'Muchos segmentos para raycasting' : undefined
    });
  }

  items.sort((a, b) => b.estimatedCost - a.estimatedCost);

  return {
    timestamp: Date.now(),
    summary,
    items
  };
}

/**
 * Genera una versión a la mitad de resolución en la Biblioteca (Dexie) para una entidad
 * con textura o vídeo y la asigna compensando `scaleX`/`scaleY` con soporte de Deshacer (Ctrl+Z).
 */
export async function reduceEntityAssetResolution(entityId: string): Promise<{
  newAssetId: string;
  newWidth: number;
  newHeight: number;
}> {
  const store = useGameStore.getState();
  const entity = store.game.entities.find((e) => e.id === entityId);
  if (!entity || !entity.assetId) {
    throw new Error('La entidad no tiene un asset asociado.');
  }

  const asset = await getAsset(entity.assetId);
  if (!asset || !asset.blob) {
    throw new Error('No se encontró el archivo original en la Biblioteca.');
  }

  const isVideo = asset.type === 'video' || asset.mimeType.startsWith('video/');
  let newBlob: Blob;
  let newMime = asset.mimeType;
  let origW = asset.width || 0;
  let origH = asset.height || 0;
  let targetW = 0;
  let targetH = 0;

  if (isVideo) {
    // Transcodificar vídeo a la mitad de resolución usando canvas + MediaRecorder
    if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
      throw new Error('Este navegador no soporta reducir vídeos al vuelo.');
    }
    const url = URL.createObjectURL(asset.blob);
    try {
      const video = document.createElement('video');
      video.src = url;
      video.muted = true;
      video.playsInline = true;
      await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(new Error('No se pudo leer el vídeo original.'));
        setTimeout(() => resolve(), 3000);
      });

      origW = video.videoWidth || origW || 640;
      origH = video.videoHeight || origH || 360;
      targetW = Math.max(64, Math.round(origW / 2));
      targetH = Math.max(64, Math.round(origH / 2));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx || typeof (canvas as any).captureStream !== 'function') {
        throw new Error('No se pudo inicializar el lienzo de captura de vídeo.');
      }

      const stream: MediaStream = (canvas as any).captureStream(24);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : MediaRecorder.isTypeSupported('video/webm')
        ? 'video/webm'
        : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const donePromise = new Promise<Blob>((resolve, reject) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
        recorder.onerror = () => reject(new Error('Error grabando el vídeo reducido.'));
      });

      const maxMs = Math.min(6000, Math.max(1200, (Number.isFinite(video.duration) && video.duration > 0 ? video.duration * 1000 : 3000)));
      video.currentTime = 0;
      recorder.start();
      await video.play().catch(() => {});

      const startedAt = performance.now();
      let stopped = false;
      const pump = () => {
        if (stopped) return;
        ctx.drawImage(video, 0, 0, targetW, targetH);
        if (video.ended || performance.now() - startedAt >= maxMs) {
          stopped = true;
          video.pause();
          if (recorder.state !== 'inactive') recorder.stop();
          return;
        }
        requestAnimationFrame(pump);
      };
      requestAnimationFrame(pump);

      newBlob = await donePromise;
      newMime = 'video/webm';
    } finally {
      URL.revokeObjectURL(url);
    }
  } else {
    // Imagen estática (PNG, JPG, WebP)
    if (typeof document === 'undefined') {
      throw new Error('Canvas no disponible para reducir imagen.');
    }
    const url = URL.createObjectURL(asset.blob);
    try {
      const img = new Image();
      img.src = url;
      if (typeof img.decode === 'function') {
        await img.decode();
      } else {
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('No se pudo decodificar la imagen.'));
        });
      }

      origW = img.naturalWidth || img.width || origW;
      origH = img.naturalHeight || img.height || origH;
      if (origW < 64 || origH < 64) {
        throw new Error('La imagen ya tiene una resolución muy baja.');
      }
      targetW = Math.max(32, Math.round(origW / 2));
      targetH = Math.max(32, Math.round(origH / 2));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No se pudo crear contexto 2D.');
      ctx.imageSmoothingEnabled = true;
      try {
        ctx.imageSmoothingQuality = 'high';
      } catch {}
      ctx.drawImage(img, 0, 0, targetW, targetH);

      const outMime = asset.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
      newBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => {
            if (b) resolve(b);
            else reject(new Error('No se pudo exportar la imagen reducida.'));
          },
          outMime,
          0.86
        );
      });
      newMime = newBlob.type || outMime;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const baseName = asset.name.replace(/\s*\(50%\)$/i, '').trim();
  const newAsset: AssetItem = {
    id: `${asset.id}_half_${Date.now().toString(36)}`,
    name: `${baseName} (50%)`,
    type: asset.type,
    mimeType: newMime,
    blob: newBlob,
    width: targetW,
    height: targetH,
    tags: Array.from(new Set([...(asset.tags || []), 'optimizado'])),
    createdAt: Date.now()
  };

  await saveAsset(newAsset);

  // Compensar la escala en el mundo para que la entidad ocupe exactamente el mismo tamaño
  // (y con saveHistory = true para que Ctrl+Z deshaga el cambio completo de una vez)
  const scaleFactorX = origW > 0 && targetW > 0 ? origW / targetW : 2;
  const scaleFactorY = origH > 0 && targetH > 0 ? origH / targetH : 2;
  useGameStore.getState().updateEntity(
    entityId,
    {
      assetId: newAsset.id,
      scaleX: (entity.scaleX || 1) * scaleFactorX,
      scaleY: (entity.scaleY || 1) * scaleFactorY
    },
    true
  );

  return { newAssetId: newAsset.id, newWidth: targetW, newHeight: targetH };
}

interface LightModeMemory {
  active: boolean;
  pausedVideoEntityIds: string[];
  disabledFlickerLightIds: string[];
}

class PerformanceMonitor {
  private frameCount = 0;
  private lastSampleMs = 0;
  private lastFrameMs = 0;
  private wasHiddenOnLastFrame = false;
  private currentFps = 60;
  private avgFps = 60;
  private throttled = false;
  private recentSamples: number[] = [];
  private tvFps: TvFpsSnapshot | null = null;
  private lastViewport = { width: 1280, height: 720 };
  private pendingFrameCauses = new Set<string>();
  private longFrames: LongFrameEntry[] = [];
  private localSource: 'master' | 'tv' = 'master';

  private lightMode: LightModeMemory = {
    active: false,
    pausedVideoEntityIds: [],
    disabledFlickerLightIds: []
  };
  private lightModeListeners = new Set<(active: boolean) => void>();
  private liveStatusEffectsMetrics: StatusEffectsMetrics | null = null;

  public setLocalSource(source: 'master' | 'tv'): void {
    this.localSource = source;
  }

  public setLiveStatusEffectsMetrics(metrics: StatusEffectsMetrics | null): void {
    this.liveStatusEffectsMetrics = metrics;
  }

  public getLiveStatusEffectsMetrics(): StatusEffectsMetrics | null {
    return this.liveStatusEffectsMetrics;
  }

  /**
   * Registra trabajo pesado ejecutado durante el fotograma actual (máscaras de tejados, FogLayer,
   * syncEntities completo, BroadcastChannel, Supabase, subida de texturas…) para atribuir causa
   * si el fotograma supera `LONG_FRAME_THRESHOLD_MS` (100 ms).
   */
  public noteFrameWork(cause: string): void {
    if (cause) {
      this.pendingFrameCauses.add(cause);
    }
  }

  private isDocumentHidden(): boolean {
    return typeof document !== 'undefined' && Boolean(document.hidden);
  }

  /**
   * Llamada ligera en el ticker de PixiJS: contabiliza el frame y detecta fotogramas largos (> 100 ms)
   * ignorando pausas reales por pestaña oculta (`document.hidden`).
   */
  public recordFrame(
    nowMs: number = typeof performance !== 'undefined' ? performance.now() : Date.now(),
    hiddenOverride?: boolean
  ): void {
    const isHidden = hiddenOverride ?? this.isDocumentHidden();
    if (isHidden) {
      this.wasHiddenOnLastFrame = true;
      this.throttled = true;
      this.lastFrameMs = nowMs;
      this.pendingFrameCauses.clear();
      return;
    }

    if (this.wasHiddenOnLastFrame) {
      // Primer frame al volver de segundo plano: no registrar un falso fotograma largo
      this.wasHiddenOnLastFrame = false;
      this.throttled = false;
      this.lastFrameMs = nowMs;
      this.pendingFrameCauses.clear();
      this.frameCount++;
      return;
    }

    if (this.lastFrameMs > 0) {
      const dt = nowMs - this.lastFrameMs;
      if (dt > LONG_FRAME_THRESHOLD_MS) {
        const cause =
          this.pendingFrameCauses.size > 0
            ? Array.from(this.pendingFrameCauses).join(' + ')
            : dt > 700
              ? 'Pausa del navegador / GC o ventana tapada'
              : 'GC / pausa del hilo principal';
        this.longFrames.push({
          timestamp: Date.now(),
          durationMs: Math.round(dt),
          cause,
          source: this.localSource
        });
        if (this.longFrames.length > MAX_LONG_FRAMES) {
          this.longFrames.shift();
        }
      }
    }

    this.lastFrameMs = nowMs;
    this.pendingFrameCauses.clear();
    this.frameCount++;
  }

  public getLongFrames(): LongFrameEntry[] {
    return [...this.longFrames];
  }

  public getCombinedLongFrames(): LongFrameEntry[] {
    const combined = [...this.longFrames, ...(this.tvFps?.longFrames || [])];
    combined.sort((a, b) => b.timestamp - a.timestamp);
    return combined.slice(0, MAX_LONG_FRAMES);
  }

  public clearLongFrames(): void {
    this.longFrames = [];
  }

  public setViewportSize(width: number, height: number): void {
    if (width > 0 && height > 0) {
      this.lastViewport = { width, height };
    }
  }

  public getViewportSize(): { width: number; height: number } {
    return this.lastViewport;
  }

  /**
   * Muestrea los FPS actuales y medios (pensado para llamarse cada 2 segundos).
   * Si la ventana está en segundo plano o estrangulada por el navegador (`document.hidden` o ≤ 3 frames en ≥ 1,5 s),
   * marca `throttled: true` y NO contamina la media con 0–1 fps.
   */
  public sampleLocalFps(
    nowMs: number = typeof performance !== 'undefined' ? performance.now() : Date.now(),
    hiddenOverride?: boolean
  ): FpsSnapshot {
    const isHidden = hiddenOverride ?? this.isDocumentHidden();
    if (isHidden) {
      this.throttled = true;
      this.wasHiddenOnLastFrame = true;
      this.frameCount = 0;
      this.lastSampleMs = nowMs;
      return { currentFps: this.currentFps, avgFps: this.avgFps, throttled: true };
    }

    if (this.lastSampleMs === 0) {
      this.lastSampleMs = nowMs;
      this.frameCount = 0;
      return { currentFps: this.currentFps, avgFps: this.avgFps, throttled: false };
    }

    const elapsed = nowMs - this.lastSampleMs;
    // Evitar que dos temporizadores (TopToolbar y PerformancePanel) se pisen reiniciando frameCount
    if (elapsed < 900) {
      return { currentFps: this.currentFps, avgFps: this.avgFps, throttled: this.throttled };
    }

    // Si el navegador ha estrangulado el ticker (ventana tapada en macOS / segundo plano: <= 3 frames en >= 1.5 s)
    if (elapsed >= 1500 && this.frameCount <= 3) {
      this.throttled = true;
      this.frameCount = 0;
      this.lastSampleMs = nowMs;
      return { currentFps: this.currentFps, avgFps: this.avgFps, throttled: true };
    }

    const fps = Math.max(0, Math.min(240, Math.round((this.frameCount * 1000) / elapsed)));
    this.throttled = false;
    this.currentFps = fps;
    this.frameCount = 0;
    this.lastSampleMs = nowMs;
    this.recentSamples.push(fps);
    if (this.recentSamples.length > 15) {
      this.recentSamples.shift();
    }
    const sum = this.recentSamples.reduce((acc, v) => acc + v, 0);
    this.avgFps = Math.round(sum / this.recentSamples.length);

    return { currentFps: this.currentFps, avgFps: this.avgFps, throttled: false };
  }

  public getLocalFps(): FpsSnapshot {
    return { currentFps: this.currentFps, avgFps: this.avgFps, throttled: this.throttled };
  }

  public reportTvFps(
    currentFps: number,
    avgFps: number,
    timestamp: number = Date.now(),
    throttled?: boolean,
    longFrames?: LongFrameEntry[]
  ): void {
    const snap: TvFpsSnapshot = {
      currentFps: Math.max(0, Math.round(currentFps)),
      avgFps: Math.max(0, Math.round(avgFps)),
      lastSeenAt: timestamp
    };
    if (throttled) {
      snap.throttled = true;
    }
    const resolvedLongs = Array.isArray(longFrames)
      ? longFrames.slice(-MAX_LONG_FRAMES)
      : this.tvFps?.longFrames;
    if (resolvedLongs && resolvedLongs.length > 0) {
      snap.longFrames = resolvedLongs;
    }
    this.tvFps = snap;
  }

  public getTvFps(nowMs: number = Date.now()): TvFpsSnapshot | null {
    if (!this.tvFps) return null;
    if (nowMs - this.tvFps.lastSeenAt > TV_FPS_STALE_MS) {
      return null;
    }
    return this.tvFps;
  }

  // -------------------------------------------------------------------------
  // Modo ligero (reversible)
  // -------------------------------------------------------------------------
  public isLightModeEnabled(): boolean {
    return this.lightMode.active;
  }

  public onLightModeChange(cb: (active: boolean) => void): () => void {
    this.lightModeListeners.add(cb);
    return () => this.lightModeListeners.delete(cb);
  }

  private emitLightMode(): void {
    this.lightModeListeners.forEach((cb) => cb(this.lightMode.active));
  }

  /**
   * Activa o desactiva "Modo ligero" de golpe:
   * - Pausa vídeos ocultos o fuera de la vista del máster.
   * - Quita el parpadeo de las luces.
   * - Desactiva bloom y deformación (ShockwaveFilter) de las cinemáticas de muerte.
   * Al desactivarlo, restaura lo que pausó/desactivó.
   */
  public setLightMode(
    enabled: boolean,
    assetsById: Record<string, AssetPerfMetadata> = {}
  ): { pausedVideos: number; calmedLights: number; heavyFiltersDisabled: boolean } {
    const store = useGameStore.getState();
    const entities = store.game.entities;

    if (enabled) {
      const cam = store.game.masterCamera;
      const zoom = Math.max(0.05, cam.zoom || 1);
      const halfW = this.lastViewport.width / zoom / 2 + 120;
      const halfH = this.lastViewport.height / zoom / 2 + 120;
      const minX = cam.x - halfW;
      const maxX = cam.x + halfW;
      const minY = cam.y - halfH;
      const maxY = cam.y + halfH;

      const pausedVideoEntityIds: string[] = [];
      const disabledFlickerLightIds: string[] = [];

      for (const ent of entities) {
        // 1. Pausar vídeos/GIFs ocultos o fuera de la vista
        const asset = ent.assetId ? assetsById[ent.assetId] : undefined;
        const cached = ent.assetId ? getCachedTextureMetrics(ent.assetId, ent.chromaKey) : null;
        const isVideo =
          Boolean(ent.assetId) &&
          (isVideoOrAnimatedAsset(asset) ||
            Boolean(cached?.isAnimatedGif) ||
            videoManager.getActiveVideoEntityIds().includes(ent.id));

        if (isVideo && !videoManager.isEntityVideoPaused(ent.id)) {
          const isHidden = ent.visibleToPlayers === false;
          const isOffscreen = ent.x < minX || ent.x > maxX || ent.y < minY || ent.y > maxY;
          if (isHidden || isOffscreen) {
            videoManager.pauseEntityVideo(ent.id, ent.assetId);
            pausedVideoEntityIds.push(ent.id);
          }
        }

        // 2. Quitar parpadeo de luces
        if (isEntityLightActive(ent) && ent.light?.flicker) {
          disabledFlickerLightIds.push(ent.id);
        }
      }

      if (disabledFlickerLightIds.length > 0) {
        const flickerSet = new Set(disabledFlickerLightIds);
        const targets = entities.filter((e) => flickerSet.has(e.id) && e.light);
        targets.forEach((e, idx) => {
          store.updateEntity(
            e.id,
            { light: { ...e.light!, flicker: false } },
            idx === 0
          );
        });
      }

      // 3. Desactivar bloom y deformación ShockwaveFilter en muertes
      setDeathHeavyFiltersForceDisabled(true);

      this.lightMode = {
        active: true,
        pausedVideoEntityIds,
        disabledFlickerLightIds
      };
      this.emitLightMode();
      return {
        pausedVideos: pausedVideoEntityIds.length,
        calmedLights: disabledFlickerLightIds.length,
        heavyFiltersDisabled: isDeathHeavyFiltersForceDisabled()
      };
    }

    // Desactivar Modo ligero y restaurar
    const toResume = [...this.lightMode.pausedVideoEntityIds];
    const toRestoreFlicker = [...this.lightMode.disabledFlickerLightIds];

    for (const id of toResume) {
      videoManager.resumeEntityVideo(id);
    }

    if (toRestoreFlicker.length > 0) {
      const restoreSet = new Set(toRestoreFlicker);
      const targets = entities.filter((e) => restoreSet.has(e.id) && e.light);
      targets.forEach((e, idx) => {
        store.updateEntity(
          e.id,
          { light: { ...e.light!, flicker: true } },
          idx === 0
        );
      });
    }

    setDeathHeavyFiltersForceDisabled(false);

    this.lightMode = {
      active: false,
      pausedVideoEntityIds: [],
      disabledFlickerLightIds: []
    };
    this.emitLightMode();
    return {
      pausedVideos: 0,
      calmedLights: 0,
      heavyFiltersDisabled: isDeathHeavyFiltersForceDisabled()
    };
  }

  public resetForTests(): void {
    this.frameCount = 0;
    this.lastSampleMs = 0;
    this.currentFps = 60;
    this.avgFps = 60;
    this.recentSamples = [];
    this.tvFps = null;
    this.lightMode = {
      active: false,
      pausedVideoEntityIds: [],
      disabledFlickerLightIds: []
    };
    setDeathHeavyFiltersForceDisabled(false);
  }
}

export const performanceMonitor = new PerformanceMonitor();
