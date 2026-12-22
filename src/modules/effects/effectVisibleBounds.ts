/**
 * effectVisibleBounds.ts — Medición del radio visible real (píxeles con alfa ≥ 0,25)
 * de efectos importados (imagen, GIF o vídeo), ignorando márgenes transparentes.
 *
 * - Dibuja 1 fotograma (imagen) o hasta 5 fotogramas repartidos (vídeo/GIF) en un
 *   canvas pequeño (máx. 256 px por lado) y calcula la unión de cajas envolventes.
 * - Devuelve el radio visible en píxeles locales del asset a escala 1:
 *   `max(anchoCaja, altoCaja) / 2`, reescalado a las dimensiones reales del asset.
 * - Cachea el resultado en memoria por `assetId` y nunca lanza excepciones en caso de fallo.
 */

import { getAsset } from '../../db/dexie';

export const EFFECT_VISIBLE_ALPHA_THRESHOLD = 64; // 0,25 * 255 ≈ 63,75
export const EFFECT_MEASURE_MAX_CANVAS_DIM = 256;
export const EFFECT_MEASURE_SAMPLE_FRAMES = 5;

export interface RgbaFrameSample {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

const visibleRadiusCache = new Map<string, number>();
const pendingMeasurements = new Map<string, Promise<number | null>>();

export function getCachedEffectVisibleRadiusPx(assetId: string): number | null {
  return visibleRadiusCache.get(assetId) ?? null;
}

export function clearEffectVisibleRadiusCache(): void {
  visibleRadiusCache.clear();
  pendingMeasurements.clear();
}

/**
 * Función pura: calcula el radio visible (en píxeles del asset real a escala 1) a partir
 * de uno o varios fotogramas RGBA muestreados, usando la unión de las cajas envolventes
 * de todos los píxeles con alfa ≥ `alphaThreshold` (por defecto 64 ≈ 0,25).
 * No compensa el centro; solo devuelve `max(anchoVisible, altoVisible) / 2`.
 */
export function computeVisibleRadiusFromRgbaFrames(
  frames: readonly RgbaFrameSample[],
  realWidth: number,
  realHeight: number,
  alphaThreshold = EFFECT_VISIBLE_ALPHA_THRESHOLD
): number | null {
  if (!frames || frames.length === 0) return null;
  if (!Number.isFinite(realWidth) || !Number.isFinite(realHeight) || realWidth <= 0 || realHeight <= 0) {
    return null;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;
  let refW = 0;
  let refH = 0;

  for (let f = 0; f < frames.length; f++) {
    const frame = frames[f];
    if (!frame || frame.width <= 0 || frame.height <= 0) continue;
    refW = frame.width;
    refH = frame.height;
    const { data, width, height } = frame;
    for (let y = 0; y < height; y++) {
      const rowOffset = y * width * 4;
      for (let x = 0; x < width; x++) {
        const a = data[rowOffset + x * 4 + 3];
        if (a >= alphaThreshold) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
  }

  if (maxX < minX || maxY < minY || refW <= 0 || refH <= 0) {
    return null;
  }

  const boxWidthReal = (maxX - minX + 1) * (realWidth / refW);
  const boxHeightReal = (maxY - minY + 1) * (realHeight / refH);
  const radius = Math.max(boxWidthReal, boxHeightReal) / 2;
  return Number.isFinite(radius) && radius > 0 ? Number(radius.toFixed(2)) : null;
}

function createSampleCanvas(
  realW: number,
  realH: number
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; sampleW: number; sampleH: number } | null {
  if (typeof document === 'undefined') return null;
  const maxSide = Math.max(realW, realH);
  const scale = maxSide > EFFECT_MEASURE_MAX_CANVAS_DIM ? EFFECT_MEASURE_MAX_CANVAS_DIM / maxSide : 1;
  const sampleW = Math.max(1, Math.round(realW * scale));
  const sampleH = Math.max(1, Math.round(realH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = sampleW;
  canvas.height = sampleH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  return { canvas, ctx, sampleW, sampleH };
}

async function sampleStaticImageBlob(blob: Blob): Promise<number | null> {
  let bitmap: ImageBitmap | null = null;
  let imgEl: HTMLImageElement | null = null;
  let tempUrl: string | null = null;

  try {
    let realW = 0;
    let realH = 0;
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(blob);
      realW = bitmap.width;
      realH = bitmap.height;
    } else if (typeof Image !== 'undefined' && typeof URL?.createObjectURL === 'function') {
      tempUrl = URL.createObjectURL(blob);
      imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image load failed'));
        el.src = tempUrl!;
      });
      realW = imgEl.naturalWidth || imgEl.width;
      realH = imgEl.naturalHeight || imgEl.height;
    } else {
      return null;
    }

    const helper = createSampleCanvas(realW, realH);
    if (!helper) return null;
    helper.ctx.clearRect(0, 0, helper.sampleW, helper.sampleH);
    helper.ctx.drawImage((bitmap || imgEl) as CanvasImageSource, 0, 0, helper.sampleW, helper.sampleH);
    const imgData = helper.ctx.getImageData(0, 0, helper.sampleW, helper.sampleH);
    return computeVisibleRadiusFromRgbaFrames(
      [{ data: imgData.data, width: helper.sampleW, height: helper.sampleH }],
      realW,
      realH
    );
  } finally {
    if (bitmap) {
      try {
        bitmap.close();
      } catch {
        // ignore
      }
    }
    if (tempUrl) {
      try {
        URL.revokeObjectURL(tempUrl);
      } catch {
        // ignore
      }
    }
  }
}

async function sampleVideoBlob(blob: Blob): Promise<number | null> {
  if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') return null;
  const tempUrl = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Video load timeout')), 4000);
      video.onloadeddata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Video load error'));
      };
      video.src = tempUrl;
    });

    const realW = video.videoWidth;
    const realH = video.videoHeight;
    if (realW <= 0 || realH <= 0) return null;

    const helper = createSampleCanvas(realW, realH);
    if (!helper) return null;

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const timestamps =
      duration > 0.1
        ? Array.from({ length: EFFECT_MEASURE_SAMPLE_FRAMES }, (_, idx) =>
            duration * (0.08 + (idx / Math.max(1, EFFECT_MEASURE_SAMPLE_FRAMES - 1)) * 0.84)
          )
        : [0];

    const frames: RgbaFrameSample[] = [];
    for (const ts of timestamps) {
      if (duration > 0.1) {
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 600);
          video.onseeked = () => {
            window.clearTimeout(timer);
            resolve();
          };
          try {
            video.currentTime = ts;
          } catch {
            window.clearTimeout(timer);
            resolve();
          }
        });
      }
      helper.ctx.clearRect(0, 0, helper.sampleW, helper.sampleH);
      helper.ctx.drawImage(video, 0, 0, helper.sampleW, helper.sampleH);
      const imgData = helper.ctx.getImageData(0, 0, helper.sampleW, helper.sampleH);
      frames.push({
        data: new Uint8ClampedArray(imgData.data),
        width: helper.sampleW,
        height: helper.sampleH
      });
    }

    return computeVisibleRadiusFromRgbaFrames(frames, realW, realH);
  } finally {
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // ignore
    }
    try {
      URL.revokeObjectURL(tempUrl);
    } catch {
      // ignore
    }
  }
}

/**
 * Mide el radio visible real (píxeles locales del asset a escala 1, alfa ≥ 0,25)
 * de un efecto importado (imagen, GIF o vídeo), usando caché en memoria por `assetId`.
 * Devuelve `null` si el asset no existe o falla la decodificación (fallback seguro).
 */
export async function measureEffectVisibleRadiusPx(assetId: string): Promise<number | null> {
  if (!assetId) return null;
  const cached = visibleRadiusCache.get(assetId);
  if (cached !== undefined) return cached;

  const inFlight = pendingMeasurements.get(assetId);
  if (inFlight) return inFlight;

  const task = (async (): Promise<number | null> => {
    try {
      const asset = await getAsset(assetId);
      if (!asset?.blob) return null;

      const isVideo =
        asset.type === 'video' || (asset.mimeType && asset.mimeType.startsWith('video/'));
      const radius = isVideo
        ? await sampleVideoBlob(asset.blob)
        : await sampleStaticImageBlob(asset.blob);

      if (radius !== null && Number.isFinite(radius) && radius > 0) {
        visibleRadiusCache.set(assetId, radius);
        return radius;
      }
      return null;
    } catch {
      return null;
    } finally {
      pendingMeasurements.delete(assetId);
    }
  })();

  pendingMeasurements.set(assetId, task);
  return task;
}
