import { Texture } from 'pixi.js';
import { getAsset } from '../../db/dexie';
import { applyChromaKeyToImageData } from '../filters/chromaKey';
import { EntityChromaKey } from '../../types/entity';

export interface AssetMediaInfo {
  type?: string | null;
  mimeType?: string | null;
  name?: string | null;
}

/**
 * Devuelve true si el asset corresponde a un vídeo (WebM, MP4, MOV) o a un GIF animado.
 */
export function isVideoOrAnimatedAsset(asset?: AssetMediaInfo | null): boolean {
  if (!asset) return false;
  const type = (asset.type || '').toLowerCase();
  if (type === 'video' || type === 'gif') return true;
  const mime = (asset.mimeType || '').toLowerCase();
  if (mime.startsWith('video/') || mime === 'image/gif') return true;
  const name = asset.name || '';
  return /\.(webm|mp4|mov|gif)$/i.test(name);
}

interface VideoInstance {
  video: HTMLVideoElement;
  texture: Texture;
  assetId: string;
  blobUrl: string;
  canvas?: HTMLCanvasElement;
  ctx?: CanvasRenderingContext2D | null;
  chromaKey?: EntityChromaKey;
  targetScale: number; // 1.0 down to 0.25 si el frame excede 8ms
  rvfcHandle?: number;
  isProcessing: boolean;
  destroyed: boolean;
}

export interface VideoRuntimeMetrics {
  width: number;
  height: number;
  fps: number;
  paused: boolean;
}

class VideoManager {
  private instances = new Map<string, VideoInstance>();
  private loadingPromises = new Map<string, Promise<{ texture: Texture; video: HTMLVideoElement } | null>>();
  private activeEntityVideos = new Set<string>(); // IDs de entidades que están usando vídeo
  private entityAssetIds = new Map<string, string>(); // entityId -> assetId
  private pausedEntityIds = new Set<string>(); // IDs pausados manualmente o por Modo ligero
  private videoFrameSamples = new Map<string, { frames: number; timeMs: number; fps: number }>();
  private warningListeners = new Set<(showWarning: boolean, count: number) => void>();

  constructor() {
    this.setupGlobalResumeListeners();
  }

  private isAssetFullyPaused(assetId: string): boolean {
    let uses = 0;
    let paused = 0;
    for (const [entId, aId] of this.entityAssetIds.entries()) {
      if (aId === assetId && this.activeEntityVideos.has(entId)) {
        uses++;
        if (this.pausedEntityIds.has(entId)) paused++;
      }
    }
    return uses > 0 && paused === uses;
  }

  /**
   * Escucha eventos globales de interacción y cambio de visibilidad de pestaña para
   * reactivar vídeos pausados automáticamente por las políticas del navegador.
   */
  private setupGlobalResumeListeners() {
    if (typeof window === 'undefined') return;

    const resumeAll = () => {
      for (const inst of this.instances.values()) {
        if (!inst.destroyed && inst.video) {
          if (inst.video.paused && !this.isAssetFullyPaused(inst.assetId)) {
            inst.video.play().catch(() => {});
          }
        }
      }
    };

    const unlockAndResume = () => {
      resumeAll();
      window.removeEventListener('pointerdown', unlockAndResume);
      window.removeEventListener('keydown', unlockAndResume);
    };

    window.addEventListener('pointerdown', unlockAndResume, { passive: true });
    window.addEventListener('keydown', unlockAndResume, { passive: true });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        resumeAll();
      }
    });
  }

  public onWarningChange(listener: (showWarning: boolean, count: number) => void): () => void {
    this.warningListeners.add(listener);
    return () => this.warningListeners.delete(listener);
  }

  private notifyWarning() {
    const count = this.getActiveVideoCount();
    const show = count > 6;
    for (const listener of this.warningListeners) {
      listener(show, count);
    }
  }

  public registerActiveEntityVideo(entityId: string, assetId?: string) {
    if (assetId) {
      this.entityAssetIds.set(entityId, assetId);
    }
    if (!this.activeEntityVideos.has(entityId)) {
      this.activeEntityVideos.add(entityId);
      this.notifyWarning();
    }
  }

  public unregisterActiveEntityVideo(entityId: string) {
    this.entityAssetIds.delete(entityId);
    this.pausedEntityIds.delete(entityId);
    if (this.activeEntityVideos.has(entityId)) {
      this.activeEntityVideos.delete(entityId);
      this.notifyWarning();
    }
  }

  public syncActiveEntityVideo(entityId: string, isPlaying: boolean, assetId?: string) {
    if (isPlaying) {
      this.registerActiveEntityVideo(entityId, assetId);
    } else {
      this.unregisterActiveEntityVideo(entityId);
    }
  }

  public pauseEntityVideo(entityId: string, assetId?: string) {
    if (assetId) this.entityAssetIds.set(entityId, assetId);
    if (!this.pausedEntityIds.has(entityId)) {
      this.pausedEntityIds.add(entityId);
      const targetAsset = assetId || this.entityAssetIds.get(entityId);
      if (targetAsset) {
        this.applyPauseStateForAsset(targetAsset);
      }
      this.notifyWarning();
    }
  }

  public resumeEntityVideo(entityId: string, assetId?: string) {
    if (assetId) this.entityAssetIds.set(entityId, assetId);
    if (this.pausedEntityIds.has(entityId)) {
      this.pausedEntityIds.delete(entityId);
      const targetAsset = assetId || this.entityAssetIds.get(entityId);
      if (targetAsset) {
        this.applyPauseStateForAsset(targetAsset);
      }
      this.notifyWarning();
    }
  }

  public isEntityVideoPaused(entityId: string): boolean {
    return this.pausedEntityIds.has(entityId);
  }

  private applyPauseStateForAsset(assetId: string) {
    const shouldPause = this.isAssetFullyPaused(assetId);
    for (const inst of this.instances.values()) {
      if (inst.assetId === assetId && !inst.destroyed && inst.video) {
        try {
          if (shouldPause) {
            inst.video.pause();
          } else if (inst.video.paused) {
            inst.video.play().catch(() => {});
          }
        } catch {}
      }
    }
  }

  public getVideoMetrics(assetId?: string | null, entityId?: string): VideoRuntimeMetrics | null {
    if (!assetId) return null;
    for (const inst of this.instances.values()) {
      if (inst.assetId === assetId && !inst.destroyed && inst.video) {
        const vid = inst.video;
        const paused = Boolean(vid.paused || (entityId && this.pausedEntityIds.has(entityId)));
        let fps = paused ? 0 : 30;
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const quality = typeof (vid as any).getVideoPlaybackQuality === 'function'
          ? (vid as any).getVideoPlaybackQuality()
          : null;
        if (quality && typeof quality.totalVideoFrames === 'number') {
          const prev = this.videoFrameSamples.get(assetId);
          if (prev && now > prev.timeMs + 250) {
            const deltaFrames = quality.totalVideoFrames - prev.frames;
            const deltaSec = (now - prev.timeMs) / 1000;
            const measured = deltaSec > 0 && deltaFrames >= 0 ? Math.round(deltaFrames / deltaSec) : prev.fps;
            fps = paused ? 0 : Math.max(0, Math.min(120, measured));
            this.videoFrameSamples.set(assetId, { frames: quality.totalVideoFrames, timeMs: now, fps });
          } else if (prev) {
            fps = paused ? 0 : prev.fps;
          } else {
            this.videoFrameSamples.set(assetId, { frames: quality.totalVideoFrames, timeMs: now, fps });
          }
        }
        return {
          width: vid.videoWidth || 0,
          height: vid.videoHeight || 0,
          fps,
          paused
        };
      }
    }
    return null;
  }

  public getActiveVideoCount(): number {
    let playing = 0;
    for (const id of this.activeEntityVideos) {
      if (!this.pausedEntityIds.has(id)) playing++;
    }
    return playing;
  }

  public getActiveVideoEntityIds(): string[] {
    return Array.from(this.activeEntityVideos).filter((id) => !this.pausedEntityIds.has(id));
  }

  public clearActiveEntityVideos() {
    const hadAny = this.activeEntityVideos.size > 0 || this.pausedEntityIds.size > 0;
    this.activeEntityVideos.clear();
    this.entityAssetIds.clear();
    this.pausedEntityIds.clear();
    this.videoFrameSamples.clear();
    if (hadAny) {
      this.notifyWarning();
    }
  }

  private getInstanceKey(assetId: string, chromaKey?: EntityChromaKey): string {
    if (chromaKey && chromaKey.enabled) {
      return `${assetId}_ck_${chromaKey.color}_${chromaKey.tolerance}`;
    }
    return assetId;
  }

  /**
   * Invalida y libera una instancia de vídeo cuando su asset se actualiza o descarga de la nube.
   */
  public invalidateAsset(assetId: string) {
    for (const [key, inst] of this.instances.entries()) {
      if (inst.assetId === assetId) {
        inst.destroyed = true;
        try {
          inst.video.pause();
          inst.video.src = '';
          inst.video.load();
        } catch {}
        try {
          URL.revokeObjectURL(inst.blobUrl);
        } catch {}
        this.instances.delete(key);
      }
    }
    for (const key of Array.from(this.loadingPromises.keys())) {
      if (key === assetId || key.startsWith(`${assetId}_ck_`)) {
        this.loadingPromises.delete(key);
      }
    }
  }

  /**
   * Obtiene o inicializa un elemento de vídeo HTML5 y su textura Pixi en bucle.
   * Si chromaKey está habilitado:
   *  - Dibuja cada frame a un canvas reducido (máximo 1024 px de lado).
   *  - Aplica applyChromaKeyToImageData con suavizado de bordes.
   *  - Actualiza la textura Pixi desde el canvas.
   *  - Usa requestVideoFrameCallback si está disponible (o fallback a requestAnimationFrame).
   *  - Si el coste por frame supera los 8 ms, reduce targetScale automáticamente.
   */
  public async getVideoTexture(
    assetId: string,
    chromaKey?: EntityChromaKey
  ): Promise<{ texture: Texture; video: HTMLVideoElement } | null> {
    const key = this.getInstanceKey(assetId, chromaKey);
    if (this.instances.has(key)) {
      const inst = this.instances.get(key)!;
      if (!inst.destroyed && inst.video) {
        if (inst.video.paused) {
          inst.video.play().catch(() => {});
        }
        return { texture: inst.texture, video: inst.video };
      }
    }

    if (this.loadingPromises.has(key)) {
      return this.loadingPromises.get(key)!;
    }

    const loadPromise = (async () => {
      try {
        const asset = await getAsset(assetId);
        if (!asset || !asset.blob) return null;

        const blobUrl = URL.createObjectURL(asset.blob);
        const video = document.createElement('video');
        video.src = blobUrl;
        video.crossOrigin = 'anonymous';
        video.loop = true;
        video.muted = true;
        video.playsInline = true;
        video.autoplay = true;

        await new Promise<void>((resolve) => {
          video.onloadeddata = () => resolve();
          video.onerror = () => resolve();
          // Timeout defensivo
          setTimeout(resolve, 2000);
        });

        try {
          await video.play();
        } catch {
          // Ignorar si el navegador bloquea autoplay hasta interacción
        }

        // Caso 1: Vídeo normal sin Chroma Key
        if (!chromaKey || !chromaKey.enabled) {
          const texture = Texture.from(video);
          const inst: VideoInstance = {
            video,
            texture,
            assetId,
            blobUrl,
            targetScale: 1.0,
            isProcessing: false,
            destroyed: false
          };
          this.instances.set(key, inst);
          return { texture, video };
        }

        // Caso 2: Vídeo con Chroma Key mediante Canvas
        const vidW = video.videoWidth || 640;
        const vidH = video.videoHeight || 360;
        const maxSide = Math.max(vidW, vidH);
        const initialScale = maxSide > 1024 ? 1024 / maxSide : 1.0;

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vidW * initialScale));
        canvas.height = Math.max(1, Math.round(vidH * initialScale));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return null;

        const texture = Texture.from(canvas);

        const inst: VideoInstance = {
          video,
          texture,
          assetId,
          blobUrl,
          canvas,
          ctx,
          chromaKey,
          targetScale: initialScale,
          isProcessing: false,
          destroyed: false
        };

        this.instances.set(key, inst);

        // Bucle de procesamiento de frames con requestVideoFrameCallback o rAF
        const processFrame = () => {
          if (inst.destroyed) return;

          if (!video.paused && !video.ended && video.readyState >= 2) {
            const start = performance.now();
            const curW = inst.canvas!.width;
            const curH = inst.canvas!.height;

            // Dibujar frame actual
            inst.ctx!.drawImage(video, 0, 0, curW, curH);
            const imgData = inst.ctx!.getImageData(0, 0, curW, curH);

            // Procesar chroma key con suavizado de bordes
            applyChromaKeyToImageData(imgData, inst.chromaKey!.color, inst.chromaKey!.tolerance);
            inst.ctx!.putImageData(imgData, 0, 0);

            // Actualizar textura en Pixi
            inst.texture.source.update();

            const duration = performance.now() - start;

            // Si tarda más de 8ms, reducir resolución automáticamente para mantener 60 fps
            if (duration > 8 && inst.targetScale > 0.25) {
              inst.targetScale = Math.max(0.25, inst.targetScale * 0.85);
              const newW = Math.max(1, Math.round(vidW * inst.targetScale));
              const newH = Math.max(1, Math.round(vidH * inst.targetScale));
              inst.canvas!.width = newW;
              inst.canvas!.height = newH;
            }
          }

          if ('requestVideoFrameCallback' in video) {
            (video as any).requestVideoFrameCallback(processFrame);
          } else {
            requestAnimationFrame(processFrame);
          }
        };

        if ('requestVideoFrameCallback' in video) {
          (video as any).requestVideoFrameCallback(processFrame);
        } else {
          requestAnimationFrame(processFrame);
        }

        return { texture, video };
      } finally {
        this.loadingPromises.delete(key);
      }
    })();

    this.loadingPromises.set(key, loadPromise);
    return loadPromise;
  }

  /**
   * Reinicia el vídeo desde el segundo 0, lo reproduce una vez y ejecuta onEnded al terminar.
   */
  public restartAndPlayOnce(assetId: string, onEnded?: () => void) {
    let handled = false;

    for (const inst of this.instances.values()) {
      if (inst.assetId === assetId && !inst.destroyed && inst.video) {
        handled = true;
        const vid = inst.video;
        vid.loop = false;
        try {
          vid.currentTime = 0;
        } catch {}

        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          vid.removeEventListener('ended', finish);
          vid.loop = true;
          onEnded?.();
        };

        vid.addEventListener('ended', finish, { once: true });

        const duration = vid.duration && Number.isFinite(vid.duration) && vid.duration > 0
          ? vid.duration
          : 2.5;
        setTimeout(finish, Math.ceil(duration * 1000) + 200);

        vid.play().catch(() => {});
      }
    }

    if (!handled && onEnded) {
      // Si aún no está instanciado, esperar brevemente y llamar callback para no colgarse
      setTimeout(onEnded, 2500);
    }
  }
}

export const videoManager = new VideoManager();

