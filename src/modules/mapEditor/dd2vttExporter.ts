/**
 * dd2vttExporter.ts — Exportador Universal VTT (`.dd2vtt`) 100 % compatible con `uvttParser.ts`:
 * - Renderiza todas las capas visibles del mapa EXCEPTO tejados (imagen base o terreno,
 *   líquidos, objetos exteriores, suelos, cuevas, paredes con textura, portales, objetos interiores y caminos).
 * - Respeta "Recortar al contenido" (activo por defecto en mazmorras).
 * - Genera `line_of_sight`, `portals`, `lights` (mediante `toDd2vttLights`) y el campo de extensión
 *   opcional `roofs: [{ id, name, contour (en casillas), image (PNG base64 recortado) }]`.
 *
 * 100 % local (sin red ni servicios en la nube).
 */

import type {
  EditorAssetRef,
  EditorLayerVisibility,
  EditorMapRecord,
  EditorObjectInstance,
  EditorPoint2D,
  EditorRoofZone,
  SolidSegment
} from '../../types/mapEditor';
import type { UVTTData, UVTTPortal, UVTTRoof, UVTTWallKindExt } from '../../types/uvtt';
import type { EditorDirectoryHandleLike } from './localAssetIndexer';
import { localThumbnailService } from './localThumbnailService';
import {
  computeMapLineOfSightOverlay,
  computePortalSpriteLayout,
  DEFAULT_WALL_THICKNESS_PX,
  isFreestandingPortal,
  splitWallPolylineByPortals
} from './wallAndPortalEngine';
import { toDd2vttLights } from './lightEngine';
import { cropEditorMapToContent } from './mapResizeEngine';
import {
  hasPaintedLiquidPixels,
  LIQUID_TYPES,
  LiquidTextureSampler,
  renderLiquidToRgba
} from './liquidEngine';
import { DEFAULT_LAYER_VISIBILITY } from './roofAndLayersEngine';
import { renderGeneratedRoofToCanvas } from './roofGeneratorEngine';
import { expandShapeToPolyline } from './shapeEditingEngine';
import { getPolygonBounds } from './floorPatternHelpers';
import {
  applyToneToRgbaBuffer,
  getObjectEffectiveScaleY,
  hasCustomObjectTone
} from './objectBrushEngine';
import { samplePathSpline } from './pathSplineEngine';

export const DD2VTT_MAX_RECOMMENDED_BYTES = 40 * 1024 * 1024; // 40 MB

export type ExportQualityPreset = 'original' | 256 | 128 | 100;

export interface Dd2vttSizeEstimate {
  cols: number;
  rows: number;
  pixelsPerGrid: number;
  widthPx: number;
  heightPx: number;
  estimatedBytes: number;
  estimatedMb: number;
  exceeds40Mb: boolean;
}

export interface BuildDd2vttDocumentOptions {
  /** Base64 de la imagen principal ya renderizada (sin cabecera data:... o con ella). */
  imageBase64: string;
  /** Resolución objetivo en px/casilla para `resolution.pixels_per_grid`. */
  exportPixelsPerGrid?: number;
  /** Imágenes PNG base64 de cada tejado indexadas por `roof.id` (opcional). */
  roofImagesById?: Readonly<Record<string, string>>;
  /** Aplicar recorte al contenido (por defecto respeta `doc.cropToContentOnExport ?? doc.voidBackground`). */
  cropToContent?: boolean;
  /** Visibilidad de capas (si `roofs === false`, no incluye tejados). */
  layerVisibility?: EditorLayerVisibility;
}

export interface RenderDd2vttExportOptions {
  exportPixelsPerGrid: number;
  folderHandles: Record<string, EditorDirectoryHandleLike | undefined>;
  layerVisibility?: EditorLayerVisibility;
  cropToContent?: boolean;
}

export interface RenderedDd2vttExportResult {
  uvttData: UVTTData;
  jsonString: string;
  actualBytes: number;
  cols: number;
  rows: number;
  pixelsPerGrid: number;
  widthPx: number;
  heightPx: number;
  wallSegmentCount: number;
  portalCount: number;
  lightCount: number;
  roofCount: number;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function hasValidAssetRef(ref: EditorAssetRef | null | undefined): ref is EditorAssetRef {
  return Boolean(ref && ref.folderId?.trim() && ref.relativePath?.trim());
}

/**
 * Devuelve la resolución por defecto para exportar:
 * - Si hay imagen base, usa su resolución calibrada original (`doc.pixelsPerGrid`).
 * - Si es un mapa dibujado desde cero, usa `128` px/casilla.
 */
export function getDefaultExportPixelsPerGrid(doc: EditorMapRecord): number {
  if (doc.baseImage) {
    return Math.max(16, Math.round(doc.pixelsPerGrid * 100) / 100);
  }
  return 128;
}

/**
 * Aplica el recorte al contenido si está activado en el documento o en las opciones.
 */
export function prepareMapDocForExport(
  doc: EditorMapRecord,
  cropToContent?: boolean
): EditorMapRecord {
  const shouldCrop =
    cropToContent !== undefined
      ? cropToContent
      : Boolean(doc.cropToContentOnExport ?? doc.voidBackground);
  if (!shouldCrop || doc.baseImage) return doc;
  return cropEditorMapToContent(doc, 1) ?? doc;
}

/**
 * Estima el tamaño del archivo `.dd2vtt` resultante para el selector de calidad (avisando si > 40 MB).
 */
export function estimateDd2vttExportBytes(
  doc: EditorMapRecord,
  targetPixelsPerGrid: number,
  cropToContent?: boolean
): Dd2vttSizeEstimate {
  const effective = prepareMapDocForExport(doc, cropToContent);
  const ppg = Math.max(16, targetPixelsPerGrid || 128);
  const widthPx = Math.max(16, Math.round(effective.cols * ppg));
  const heightPx = Math.max(16, Math.round(effective.rows * ppg));
  const pixels = widthPx * heightPx;

  // WebP calidad 0.88 suele ocupar ~0.28–0.42 bytes/px en mapas detallados; +33 % de sobrecoste Base64
  const bytesPerPx = effective.voidBackground ? 0.22 : 0.36;
  const mainImageBytes = Math.round(pixels * bytesPerPx * 1.34);

  // Estimación de tejados PNG base64 (si existen)
  let roofsBytes = 0;
  for (const roof of effective.roofs || []) {
    if (!roof.contour || roof.contour.length < 3) continue;
    const b = getPolygonBounds(roof.contour);
    const scale = ppg / Math.max(1, effective.pixelsPerGrid);
    const rw = Math.max(8, Math.round(b.width * scale));
    const rh = Math.max(8, Math.round(b.height * scale));
    roofsBytes += Math.round(rw * rh * 0.45 * 1.34);
  }

  const vectorJsonBytes =
    2048 +
    (effective.walls?.length || 0) * 600 +
    (effective.portals?.length || 0) * 260 +
    (effective.lights?.length || 0) * 180;

  const estimatedBytes = mainImageBytes + roofsBytes + vectorJsonBytes;
  const estimatedMb = Math.round((estimatedBytes / (1024 * 1024)) * 10) / 10;

  return {
    cols: effective.cols,
    rows: effective.rows,
    pixelsPerGrid: ppg,
    widthPx,
    heightPx,
    estimatedBytes,
    estimatedMb,
    exceeds40Mb: estimatedBytes > DD2VTT_MAX_RECOMMENDED_BYTES
  };
}

/**
 * Agrupa segmentos sólidos contiguos en polilíneas compactas en coordenadas de casillas UVTT.
 */
function chainSolidSegmentsToUvttPolylines(
  segments: readonly SolidSegment[],
  docPixelsPerGrid: number
): EditorPoint2D[][] {
  const ppg = Math.max(1, docPixelsPerGrid);
  const polylines: EditorPoint2D[][] = [];
  const eps = 1e-2;

  for (const seg of segments) {
    const a: EditorPoint2D = { x: round4(seg.p1.x / ppg), y: round4(seg.p1.y / ppg) };
    const b: EditorPoint2D = { x: round4(seg.p2.x / ppg), y: round4(seg.p2.y / ppg) };
    if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-4) continue;

    const lastPoly = polylines[polylines.length - 1];
    if (lastPoly && lastPoly.length >= 2) {
      const tail = lastPoly[lastPoly.length - 1];
      if (Math.hypot(tail.x - a.x, tail.y - a.y) <= eps / ppg + 1e-3) {
        lastPoly.push(b);
        continue;
      }
    }
    polylines.push([a, b]);
  }
  return polylines;
}

/**
 * Construye el objeto `UVTTData` (`.dd2vtt` v0.3) puro a partir de un `EditorMapRecord`
 * y las imágenes base64 ya renderizadas. 100 % compatible con `parseUVTT`.
 */
export function buildDd2vttDocument(
  doc: EditorMapRecord,
  options: BuildDd2vttDocumentOptions
): UVTTData {
  const effective = prepareMapDocForExport(doc, options.cropToContent);
  const docPpg = Math.max(1, effective.pixelsPerGrid);
  const exportPpg = Math.max(16, options.exportPixelsPerGrid ?? getDefaultExportPixelsPerGrid(effective));
  const vis = options.layerVisibility ?? DEFAULT_LAYER_VISIBILITY;

  // 1. line_of_sight (solo paredes 'wall' y cuevas) + wall_kinds_ext ('low' y 'window')
  const losOverlay = computeMapLineOfSightOverlay({
    walls: vis.walls !== false ? effective.walls || [] : [],
    caves: vis.walls !== false ? effective.caves : undefined,
    portals: vis.walls !== false ? effective.portals || [] : []
  });
  const lineOfSight = chainSolidSegmentsToUvttPolylines(losOverlay.solidSegments, docPpg);
  const wallKindsExt: UVTTWallKindExt[] = [
    ...losOverlay.lowWallSegments.map((seg) => ({
      p1: { x: round4(seg.p1.x / docPpg), y: round4(seg.p1.y / docPpg) },
      p2: { x: round4(seg.p2.x / docPpg), y: round4(seg.p2.y / docPpg) },
      kind: 'low' as const
    })),
    ...losOverlay.windowWallSegments.map((seg) => ({
      p1: { x: round4(seg.p1.x / docPpg), y: round4(seg.p1.y / docPpg) },
      p2: { x: round4(seg.p2.x / docPpg), y: round4(seg.p2.y / docPpg) },
      kind: 'window' as const
    }))
  ];

  // 2. portals (puertas y ventanas: cerradas por defecto, bounds y rotation en coordenadas UVTT)
  const portals: UVTTPortal[] = (vis.walls !== false ? effective.portals || [] : []).map((p) => ({
    position: {
      x: round4(p.x / docPpg),
      y: round4(p.y / docPpg)
    },
    bounds: [
      { x: round4(p.bounds[0].x / docPpg), y: round4(p.bounds[0].y / docPpg) },
      { x: round4(p.bounds[1].x / docPpg), y: round4(p.bounds[1].y / docPpg) }
    ],
    rotation: round4(p.angleRad),
    closed: !p.isOpen,
    ...(isFreestandingPortal(p) ? { freestanding: true } : {})
  }));

  // 3. lights (reutilizando `toDd2vttLights`)
  const lights =
    vis.lights !== false ? toDd2vttLights(effective.lights || [], docPpg) : [];

  // 4. roofs (campo de extensión opcional, omitido si no hay tejados visibles)
  const roofs: UVTTRoof[] = [];
  if (vis.roofs !== false && Array.isArray(effective.roofs) && effective.roofs.length > 0) {
    for (let i = 0; i < effective.roofs.length; i++) {
      const roof = effective.roofs[i];
      if (!roof.contour || roof.contour.length < 3) continue;
      const img = options.roofImagesById?.[roof.id];
      if (!img) continue;
      roofs.push({
        id: roof.id,
        name: roof.name || `Tejado ${i + 1}`,
        contour: roof.contour.map((pt) => ({
          x: round4(pt.x / docPpg),
          y: round4(pt.y / docPpg)
        })),
        image: stripDataUrlPrefix(img)
      });
    }
  }

  return {
    format: 0.3,
    resolution: {
      map_origin: { x: 0, y: 0 },
      map_size: { x: effective.cols, y: effective.rows },
      pixels_per_grid: exportPpg
    },
    image: stripDataUrlPrefix(options.imageBase64),
    line_of_sight: lineOfSight,
    objects_line_of_sight: [],
    portals,
    lights,
    ...(roofs.length > 0 ? { roofs } : {}),
    ...(wallKindsExt.length > 0 ? { wall_kinds_ext: wallKindsExt } : {})
  };
}

function stripDataUrlPrefix(b64: string): string {
  const idx = b64.indexOf(',');
  return b64.startsWith('data:') && idx >= 0 ? b64.slice(idx + 1) : b64;
}

async function blobToCanvasImage(blob: Blob): Promise<HTMLImageElement | ImageBitmap | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob);
    } catch {
      // fallback a HTMLImageElement
    }
  }
  if (typeof Image === 'undefined' || typeof URL === 'undefined') return null;
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadLocalAssetImage(
  ref: EditorAssetRef | null | undefined,
  folderHandles: Record<string, EditorDirectoryHandleLike | undefined>,
  cache: Map<string, HTMLImageElement | ImageBitmap | null>
): Promise<HTMLImageElement | ImageBitmap | null> {
  if (!hasValidAssetRef(ref)) return null;
  const key = `${ref.folderId}::${ref.relativePath}`;
  if (cache.has(key)) return cache.get(key) ?? null;

  const handle = folderHandles[ref.folderId];
  if (!handle) {
    cache.set(key, null);
    return null;
  }
  try {
    const file = await localThumbnailService.resolveFileBlob(
      ref.folderId,
      handle,
      ref.relativePath
    );
    if (!file) {
      cache.set(key, null);
      return null;
    }
    const img = await blobToCanvasImage(file);
    cache.set(key, img);
    return img;
  } catch {
    cache.set(key, null);
    return null;
  }
}

function fillTiledPattern(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | ImageBitmap,
  x: number,
  y: number,
  w: number,
  h: number,
  tileScale: number,
  rotationDeg = 0
): void {
  const pat = ctx.createPattern(img as CanvasImageSource, 'repeat');
  if (!pat) return;
  if (typeof DOMMatrix !== 'undefined' && typeof pat.setTransform === 'function') {
    const mat = new DOMMatrix()
      .rotate(rotationDeg)
      .scale(Math.max(0.05, tileScale), Math.max(0.05, tileScale));
    pat.setTransform(mat);
  }
  ctx.fillStyle = pat;
  ctx.fillRect(x, y, w, h);
}

function drawMaskedTiledLayer(
  mainCtx: CanvasRenderingContext2D,
  img: HTMLImageElement | ImageBitmap,
  mask: Uint8Array,
  maskW: number,
  maskH: number,
  outW: number,
  outH: number,
  tileScale: number
): void {
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = maskW;
  maskCanvas.height = maskH;
  const mCtx = maskCanvas.getContext('2d');
  if (!mCtx) return;
  const mData = mCtx.createImageData(maskW, maskH);
  for (let i = 0; i < mask.length; i++) {
    const off = i * 4;
    mData.data[off] = 255;
    mData.data[off + 1] = 255;
    mData.data[off + 2] = 255;
    mData.data[off + 3] = mask[i];
  }
  mCtx.putImageData(mData, 0, 0);

  const layerCanvas = document.createElement('canvas');
  layerCanvas.width = outW;
  layerCanvas.height = outH;
  const lCtx = layerCanvas.getContext('2d');
  if (!lCtx) return;
  fillTiledPattern(lCtx, img, 0, 0, outW, outH, tileScale, 0);
  lCtx.globalCompositeOperation = 'destination-in';
  lCtx.imageSmoothingEnabled = true;
  lCtx.drawImage(maskCanvas, 0, 0, outW, outH);

  mainCtx.drawImage(layerCanvas, 0, 0);
}

/**
 * Dibuja una polilínea texturizada orientada a lo largo de la curva (cinta continua tipo PixiJS Mesh UV),
 * evitando troceados o huecos en caminos de losas/tablones y paredes con textura.
 */
export function drawTexturedRibbonPolyline(
  ctx: CanvasRenderingContext2D,
  points: readonly EditorPoint2D[],
  closed: boolean,
  img: CanvasImageSource,
  widthPx: number,
  scale: number,
  opacity: number,
  options?: {
    flipSide?: boolean;
    castShadow?: boolean;
  }
): void {
  if (points.length < 2) return;

  const pts: EditorPoint2D[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = { x: points[i].x * scale, y: points[i].y * scale };
    if (pts.length === 0 || Math.hypot(p.x - pts[pts.length - 1].x, p.y - pts[pts.length - 1].y) > 0.25) {
      pts.push(p);
    }
  }
  if (closed && pts.length >= 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) > 0.25) {
      pts.push({ x: first.x, y: first.y });
    }
  }
  if (pts.length < 2) return;

  const ribbonH = Math.max(2, widthPx * scale);
  const halfH = ribbonH * 0.5;
  const rawW =
    'naturalWidth' in img
      ? (img as HTMLImageElement).naturalWidth
      : 'width' in img
        ? Number((img as HTMLCanvasElement | ImageBitmap).width)
        : 256;
  const rawH =
    'naturalHeight' in img
      ? (img as HTMLImageElement).naturalHeight
      : 'height' in img
        ? Number((img as HTMLCanvasElement | ImageBitmap).height)
        : 256;
  const texW = Math.max(1, rawW || 256);
  const texH = Math.max(1, rawH || 256);
  const tileW = Math.max(2, texW * (ribbonH / texH));
  const flipY = options?.flipSide ? -1 : 1;

  // Sombra suave proyectada hacia el suelo (para paredes)
  if (options?.castShadow) {
    ctx.save();
    ctx.globalAlpha = opacity * 0.34;
    ctx.strokeStyle = '#020617';
    ctx.lineWidth = ribbonH * 1.12;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const sOff = Math.max(2, 10 * scale);
    ctx.moveTo(pts[0].x + sOff, pts[0].y + sOff * 1.15);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x + sOff, pts[i].y + sOff * 1.15);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Calcular normales en cada vértice con mitre acotado (esquinas limpias sin picos ni huecos)
  const n = pts.length;
  const leftPts: EditorPoint2D[] = new Array(n);
  const rightPts: EditorPoint2D[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const prev = i > 0 ? pts[i - 1] : closed ? pts[n - 2] : pts[i];
    const next = i < n - 1 ? pts[i + 1] : closed ? pts[1] : pts[i];

    const d1x = pts[i].x - prev.x;
    const d1y = pts[i].y - prev.y;
    const l1 = Math.hypot(d1x, d1y);
    const d2x = next.x - pts[i].x;
    const d2y = next.y - pts[i].y;
    const l2 = Math.hypot(d2x, d2y);

    let nx = 0;
    let ny = -1;
    let miterLen = halfH;

    if (l1 > 1e-4 && l2 > 1e-4) {
      const n1x = -d1y / l1;
      const n1y = d1x / l1;
      const n2x = -d2y / l2;
      const n2y = d2x / l2;
      const bx = n1x + n2x;
      const by = n1y + n2y;
      const bl = Math.hypot(bx, by);
      if (bl > 1e-4) {
        nx = bx / bl;
        ny = by / bl;
        const dot = Math.max(0.45, nx * n1x + ny * n1y);
        miterLen = Math.min(halfH * 1.75, halfH / dot);
      } else {
        nx = n1x;
        ny = n1y;
      }
    } else if (l2 > 1e-4) {
      nx = -d2y / l2;
      ny = d2x / l2;
    } else if (l1 > 1e-4) {
      nx = -d1y / l1;
      ny = d1x / l1;
    }

    leftPts[i] = { x: pts[i].x + nx * miterLen, y: pts[i].y + ny * miterLen };
    rightPts[i] = { x: pts[i].x - nx * miterLen, y: pts[i].y - ny * miterLen };
  }

  ctx.save();
  ctx.globalAlpha = opacity;

  let arcLen = 0;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 0.25) continue;
    const angle = Math.atan2(dy, dx);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(leftPts[i].x, leftPts[i].y);
    ctx.lineTo(leftPts[i + 1].x, leftPts[i + 1].y);
    ctx.lineTo(rightPts[i + 1].x, rightPts[i + 1].y);
    ctx.lineTo(rightPts[i].x, rightPts[i].y);
    ctx.closePath();
    ctx.clip();

    ctx.translate(p0.x, p0.y);
    ctx.rotate(angle);
    if (flipY < 0) {
      ctx.scale(1, -1);
    }

    // Dibujar teselas continuas a lo largo del tramo con margen suficiente para cubrir el mitre
    const padX = Math.max(halfH * 1.8, 4);
    const startOffset = ((arcLen % tileW) + tileW) % tileW;
    let drawX = -startOffset;
    while (drawX > -padX) {
      drawX -= tileW;
    }
    const endX = segLen + padX;
    while (drawX < endX) {
      ctx.drawImage(img, drawX, -halfH, tileW + 0.5, ribbonH);
      drawX += tileW;
    }

    ctx.restore();
    arcLen += segLen;
  }

  ctx.restore();
}

async function renderSingleRoofCroppedPngBase64(
  roof: EditorRoofZone,
  scale: number,
  pixelsPerGrid: number,
  folderHandles: Record<string, EditorDirectoryHandleLike | undefined>,
  imageCache: Map<string, HTMLImageElement | ImageBitmap | null>
): Promise<string | null> {
  if (!roof.contour || roof.contour.length < 3) return null;
  const bounds = getPolygonBounds(roof.contour);
  const wPx = Math.max(8, Math.ceil(bounds.width * scale));
  const hPx = Math.max(8, Math.ceil(bounds.height * scale));

  if (roof.kind === 'object' && hasValidAssetRef(roof.assetRef)) {
    const canvas = document.createElement('canvas');
    canvas.width = wPx;
    canvas.height = hPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, wPx, hPx);
    ctx.save();
    ctx.globalAlpha = roof.opacity ?? 1;
    const img = await loadLocalAssetImage(roof.assetRef, folderHandles, imageCache);
    if (img) {
      const cx = ((roof.x ?? bounds.minX + bounds.width * 0.5) - bounds.minX) * scale;
      const cy = ((roof.y ?? bounds.minY + bounds.height * 0.5) - bounds.minY) * scale;
      const dw = (roof.baseWidthPx || bounds.width) * (roof.scale || 1) * scale;
      const dh = (roof.baseHeightPx || bounds.height) * (roof.scale || 1) * scale;
      ctx.translate(cx, cy);
      ctx.rotate(roof.rotationRad || 0);
      ctx.drawImage(img as CanvasImageSource, -dw * 0.5, -dh * 0.5, dw, dh);
      ctx.restore();
      return stripDataUrlPrefix(canvas.toDataURL('image/png'));
    }
    ctx.restore();
  }

  // Tejado poligonal: hornear con el generador de tejados (Dos aguas / Cuatro aguas / Plano + material o textura)
  const texImg =
    (roof.roofMaterial === 'texture' || (!roof.roofMaterial && hasValidAssetRef(roof.assetRef))) &&
    hasValidAssetRef(roof.assetRef)
      ? await loadLocalAssetImage(roof.assetRef, folderHandles, imageCache)
      : null;

  const generated = renderGeneratedRoofToCanvas(
    {
      ...roof,
      roofMaterial: roof.roofMaterial ?? (texImg ? 'texture' : 'tiles'),
      roofStyle: roof.roofStyle ?? (roof.roofMaterial ? 'gable' : 'flat')
    },
    {
      pixelsPerGrid,
      scale,
      packTexture: (texImg as CanvasImageSource | null) ?? null
    }
  );
  if (generated) {
    return stripDataUrlPrefix(generated.canvas.toDataURL('image/png'));
  }

  const canvas = document.createElement('canvas');
  canvas.width = wPx;
  canvas.height = hPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, wPx, hPx);
  ctx.save();
  ctx.globalAlpha = roof.opacity ?? 1;
  ctx.beginPath();
  roof.contour.forEach((pt, idx) => {
    const lx = (pt.x - bounds.minX) * scale;
    const ly = (pt.y - bounds.minY) * scale;
    if (idx === 0) ctx.moveTo(lx, ly);
    else ctx.lineTo(lx, ly);
  });
  ctx.closePath();
  ctx.clip();
  if (texImg) {
    fillTiledPattern(
      ctx,
      texImg,
      0,
      0,
      wPx,
      hPx,
      (roof.scale || 1) * scale,
      roof.rotationDeg || 0
    );
  } else {
    ctx.fillStyle = roof.fillColor || '#6b3e2e';
    ctx.fillRect(0, 0, wPx, hPx);
  }

  // Borde sutil para dar relieve al tejado recortado
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
  ctx.lineWidth = Math.max(1.5, 3 * scale);
  ctx.stroke();
  ctx.restore();

  return stripDataUrlPrefix(canvas.toDataURL('image/png'));
}

function encodeCanvasBestFormatBase64(canvas: HTMLCanvasElement): string {
  const webp = canvas.toDataURL('image/webp', 0.88);
  if (webp.startsWith('data:image/webp')) {
    return stripDataUrlPrefix(webp);
  }
  return stripDataUrlPrefix(canvas.toDataURL('image/png'));
}

/**
 * Renderiza el mapa completo (todas las capas visibles menos tejados) y cada tejado recortado
 * en PNG base64, y devuelve el `.dd2vtt` listo para descargar o añadir a la Biblioteca del VTT.
 */
/**
 * Dibuja un objeto del editor en el canvas de exportación `.dd2vtt`,
 * horneando su escala (X/Y), rotación, espejo y ajuste de tono (hue/brillo/saturación).
 */
export function drawEditorObjectOnExportCanvas(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  obj: EditorObjectInstance,
  exportScale: number
): void {
  const dw = Math.max(1, obj.baseWidthPx * obj.scale * exportScale);
  const dh = Math.max(1, obj.baseHeightPx * getObjectEffectiveScaleY(obj) * exportScale);

  let sourceToDraw: CanvasImageSource = img;
  if (hasCustomObjectTone(obj) && typeof document !== 'undefined') {
    const tw = Math.max(1, Math.min(2048, Math.round(dw)));
    const th = Math.max(1, Math.min(2048, Math.round(dh)));
    const tintCanvas = document.createElement('canvas');
    tintCanvas.width = tw;
    tintCanvas.height = th;
    const tCtx = tintCanvas.getContext('2d');
    if (tCtx) {
      tCtx.drawImage(img, 0, 0, tw, th);
      try {
        const imgData = tCtx.getImageData(0, 0, tw, th);
        applyToneToRgbaBuffer(imgData.data, obj);
        tCtx.putImageData(imgData, 0, 0);
        sourceToDraw = tintCanvas;
      } catch {
        // Si getImageData falla (p. ej. canvas tainted), dibujar imagen original
      }
    }
  }

  ctx.save();
  ctx.globalAlpha = obj.opacity ?? 1;
  ctx.translate(obj.x * exportScale, obj.y * exportScale);
  ctx.rotate(obj.rotationRad || 0);
  ctx.scale(obj.flipX ? -1 : 1, obj.flipY ? -1 : 1);
  ctx.drawImage(sourceToDraw, -dw * 0.5, -dh * 0.5, dw, dh);
  ctx.restore();
}

export async function renderEditorMapForDd2vttExport(
  doc: EditorMapRecord,
  options: RenderDd2vttExportOptions
): Promise<RenderedDd2vttExportResult> {
  const effective = prepareMapDocForExport(doc, options.cropToContent);
  const vis = options.layerVisibility ?? DEFAULT_LAYER_VISIBILITY;
  const exportPpg = Math.max(16, options.exportPixelsPerGrid || getDefaultExportPixelsPerGrid(effective));
  const scale = exportPpg / Math.max(1, effective.pixelsPerGrid);
  const outW = Math.max(16, Math.round(effective.cols * exportPpg));
  const outH = Math.max(16, Math.round(effective.rows * exportPpg));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo crear el lienzo 2D para exportar el mapa.');
  }

  const imageCache = new Map<string, HTMLImageElement | ImageBitmap | null>();

  // 0. Fondo base
  ctx.fillStyle = effective.voidBackground ? '#05070d' : '#1e293b';
  ctx.fillRect(0, 0, outW, outH);

  // 1. Imagen base (si existe y su capa está visible; respeta escala no uniforme si se igualaron casillas)
  if (effective.baseImage?.blob && vis.image !== false) {
    const baseImg = await blobToCanvasImage(effective.baseImage.blob);
    if (baseImg) {
      const baseSx =
        typeof effective.baseImage.scaleX === 'number' &&
        Number.isFinite(effective.baseImage.scaleX) &&
        effective.baseImage.scaleX > 0
          ? effective.baseImage.scaleX
          : 1;
      const baseSy =
        typeof effective.baseImage.scaleY === 'number' &&
        Number.isFinite(effective.baseImage.scaleY) &&
        effective.baseImage.scaleY > 0
          ? effective.baseImage.scaleY
          : 1;
      ctx.drawImage(
        baseImg as CanvasImageSource,
        (effective.baseImage.offsetX || 0) * scale,
        (effective.baseImage.offsetY || 0) * scale,
        effective.baseImage.naturalWidth * baseSx * scale,
        effective.baseImage.naturalHeight * baseSy * scale
      );
    }
  }

  // 2. Terreno (ranura base + ranuras de mezcla 1..7)
  if (!effective.voidBackground && vis.terrain !== false) {
    const baseSlot = effective.terrain.slots[0];
    if (hasValidAssetRef(baseSlot?.assetRef)) {
      const baseTex = await loadLocalAssetImage(baseSlot.assetRef, options.folderHandles, imageCache);
      if (baseTex) {
        fillTiledPattern(ctx, baseTex, 0, 0, outW, outH, (baseSlot.scale || 1) * scale, 0);
      }
    }
    for (let s = 1; s < effective.terrain.slots.length; s++) {
      const slot = effective.terrain.slots[s];
      const blend = effective.terrain.blendMaps[s];
      if (!blend || !hasValidAssetRef(slot?.assetRef)) continue;
      const slotTex = await loadLocalAssetImage(slot.assetRef, options.folderHandles, imageCache);
      if (slotTex) {
        drawMaskedTiledLayer(
          ctx,
          slotTex,
          blend,
          effective.terrain.maskWidth,
          effective.terrain.maskHeight,
          outW,
          outH,
          (slot.scale || 1) * scale
        );
      }
    }
  }

  // Pre-cargar texturas de líquidos una sola vez para reutilizarlas tanto bajo como sobre el suelo
  const liquidTextures: Partial<Record<import('../../types/mapEditor').EditorLiquidType, LiquidTextureSampler>> = {};
  if (effective.liquid?.fillModes && effective.liquid?.textureRefs && hasPaintedLiquidPixels(effective.liquid)) {
    const liq = effective.liquid;
    for (const lt of LIQUID_TYPES) {
      if (liq.fillModes![lt] !== 'texture') continue;
      const ref = liq.textureRefs![lt];
      if (!ref) continue;
      const img = await loadLocalAssetImage(ref, options.folderHandles, imageCache);
      if (!img) continue;
      const nw = 'naturalWidth' in img ? img.naturalWidth || img.width : img.width;
      const nh = 'naturalHeight' in img ? img.naturalHeight || img.height : img.height;
      if (nw <= 0 || nh <= 0) continue;
      const tScale = Math.min(1, 256 / Math.max(nw, nh));
      const tw = Math.max(8, Math.round(nw * tScale));
      const th = Math.max(8, Math.round(nh * tScale));
      const tCanvas = document.createElement('canvas');
      tCanvas.width = tw;
      tCanvas.height = th;
      const tCtx = tCanvas.getContext('2d', { willReadFrequently: true });
      if (tCtx) {
        tCtx.drawImage(img, 0, 0, tw, th);
        const tData = tCtx.getImageData(0, 0, tw, th);
        liquidTextures[lt] = { rgba: tData.data, width: tw, height: th };
      }
    }
  }

  // 3. Líquidos bajo el suelo (imagen estática phase = 0: ríos bajo puentes y suelos de tablones)
  if (vis.terrain !== false && effective.liquid && hasPaintedLiquidPixels(effective.liquid, 'below_floor')) {
    const liq = effective.liquid;
    const rgba = renderLiquidToRgba(liq, undefined, 0, {
      maskPxPerCell: liq.maskWidth / Math.max(1, effective.cols),
      textures: liquidTextures,
      placement: 'below_floor'
    });
    const lCanvas = document.createElement('canvas');
    lCanvas.width = liq.maskWidth;
    lCanvas.height = liq.maskHeight;
    const lCtx = lCanvas.getContext('2d');
    if (lCtx) {
      const imgData = lCtx.createImageData(liq.maskWidth, liq.maskHeight);
      imgData.data.set(rgba);
      lCtx.putImageData(imgData, 0, 0);
      ctx.drawImage(lCanvas, 0, 0, outW, outH);
    }
  }

  // 4. Objetos exteriores (Nivel 2, debajo de paredes)
  if (vis.objects !== false) {
    const extObjs = (effective.objects || []).filter((o) => o.layer === 'exterior');
    for (const obj of extObjs) {
      const img = await loadLocalAssetImage(obj.assetRef, options.folderHandles, imageCache);
      if (!img) continue;
      drawEditorObjectOnExportCanvas(ctx, img as CanvasImageSource, obj, scale);
    }
  }

  // 5. Suelos (pincel de suelos, casillas y patrones poligonales)
  if (vis.floors !== false) {
    if (effective.floorBrush?.layers?.length) {
      for (const layerItem of effective.floorBrush.layers) {
        const tex = await loadLocalAssetImage(layerItem.assetRef, options.folderHandles, imageCache);
        if (tex) {
          drawMaskedTiledLayer(
            ctx,
            tex,
            layerItem.mask,
            effective.floorBrush.maskWidth,
            effective.floorBrush.maskHeight,
            outW,
            outH,
            (layerItem.scale || 1) * scale
          );
        }
      }
    }

    for (const tile of effective.floorTiles || []) {
      const tex = await loadLocalAssetImage(tile.assetRef, options.folderHandles, imageCache);
      if (!tex) continue;
      ctx.save();
      ctx.globalAlpha = tile.opacity ?? 1;
      const tx = tile.col * effective.pixelsPerGrid * scale;
      const ty = tile.row * effective.pixelsPerGrid * scale;
      const ts = effective.pixelsPerGrid * scale;
      ctx.beginPath();
      ctx.rect(tx, ty, ts, ts);
      ctx.clip();
      fillTiledPattern(ctx, tex, tx, ty, ts, ts, (tile.scale || 1) * scale, tile.rotationDeg || 0);
      ctx.restore();
    }

    for (const pat of effective.floorPatterns || []) {
      if (!pat.points || pat.points.length < 3) continue;
      const tex = await loadLocalAssetImage(pat.assetRef, options.folderHandles, imageCache);
      if (!tex) continue;
      const poly = expandShapeToPolyline(pat.points, true, pat.segmentCurves, 12);
      const b = getPolygonBounds(poly);
      ctx.save();
      ctx.globalAlpha = pat.opacity ?? 1;
      ctx.beginPath();
      poly.forEach((pt, i) => {
        if (i === 0) ctx.moveTo(pt.x * scale, pt.y * scale);
        else ctx.lineTo(pt.x * scale, pt.y * scale);
      });
      ctx.closePath();
      ctx.clip();
      fillTiledPattern(
        ctx,
        tex,
        b.minX * scale,
        b.minY * scale,
        b.width * scale,
        b.height * scale,
        (pat.scale || 1) * scale,
        pat.rotationDeg || 0
      );
      ctx.restore();
    }
  }

  // 5b. Líquidos sobre el suelo (charcos o sangre encima de madera/baldosas)
  if (vis.terrain !== false && effective.liquid && hasPaintedLiquidPixels(effective.liquid, 'above_floor')) {
    const liq = effective.liquid;
    const rgba = renderLiquidToRgba(liq, undefined, 0, {
      maskPxPerCell: liq.maskWidth / Math.max(1, effective.cols),
      textures: liquidTextures,
      placement: 'above_floor'
    });
    const lCanvas = document.createElement('canvas');
    lCanvas.width = liq.maskWidth;
    lCanvas.height = liq.maskHeight;
    const lCtx = lCanvas.getContext('2d');
    if (lCtx) {
      const imgData = lCtx.createImageData(liq.maskWidth, liq.maskHeight);
      imgData.data.set(rgba);
      lCtx.putImageData(imgData, 0, 0);
      ctx.drawImage(lCanvas, 0, 0, outW, outH);
    }
  }

  // 6. Cuevas
  if (vis.walls !== false && effective.caves?.contours?.length) {
    const cave = effective.caves;
    const slotRef = effective.terrain.slots[cave.floorSlotIndex]?.assetRef || null;
    const floorTex = await loadLocalAssetImage(
      cave.floorAssetRef || slotRef,
      options.folderHandles,
      imageCache
    );
    for (const loop of cave.contours) {
      if (loop.length < 3) continue;
      ctx.save();
      ctx.beginPath();
      loop.forEach((pt, i) => {
        if (i === 0) ctx.moveTo(pt.x * scale, pt.y * scale);
        else ctx.lineTo(pt.x * scale, pt.y * scale);
      });
      ctx.closePath();
      ctx.strokeStyle = '#1c1917';
      ctx.lineWidth = Math.max(4, effective.pixelsPerGrid * 0.24 * scale);
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.clip();
      if (floorTex) {
        fillTiledPattern(ctx, floorTex, 0, 0, outW, outH, scale, 0);
      } else {
        ctx.fillStyle = '#44403c';
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // 7. Paredes con textura (cortadas en huecos de puertas/ventanas y con sombra suave, igual que en el editor)
  if (vis.walls !== false) {
    const portalsForWalls = effective.portals || [];
    for (const wall of effective.walls || []) {
      if (!wall.points || wall.points.length < 2 || !hasValidAssetRef(wall.assetRef)) continue;
      const tex = await loadLocalAssetImage(wall.assetRef, options.folderHandles, imageCache);
      if (!tex) continue;
      const subPolylines = splitWallPolylineByPortals(wall, portalsForWalls, 12);
      const isIntactClosed = wall.closed && subPolylines.length === 1;
      for (const poly of subPolylines) {
        if (poly.length < 2) continue;
        drawTexturedRibbonPolyline(
          ctx,
          poly,
          isIntactClosed,
          tex as CanvasImageSource,
          wall.thicknessPx || DEFAULT_WALL_THICKNESS_PX,
          scale,
          wall.opacity ?? 1,
          { castShadow: wall.castShadow !== false }
        );
      }
    }

    // 8. Portales con textura
    for (const portal of effective.portals || []) {
      if (!hasValidAssetRef(portal.assetRef)) continue;
      const tex = await loadLocalAssetImage(portal.assetRef, options.folderHandles, imageCache);
      if (!tex) continue;
      const hostWall = (effective.walls || []).find((w) => w.id === portal.wallId);
      const texW = 'naturalWidth' in tex ? tex.naturalWidth : tex.width;
      const texH = 'naturalHeight' in tex ? tex.naturalHeight : tex.height;
      const layout = computePortalSpriteLayout(
        portal,
        texW,
        texH,
        hostWall?.thicknessPx || DEFAULT_WALL_THICKNESS_PX
      );
      ctx.save();
      ctx.translate(portal.x * scale, portal.y * scale);
      ctx.rotate(layout.rotationRad);
      ctx.drawImage(
        tex as CanvasImageSource,
        (-layout.width * scale) / 2,
        (-layout.height * scale) / 2,
        layout.width * scale,
        layout.height * scale
      );
      ctx.restore();
    }
  }

  // 9. Objetos interiores (Nivel 5)
  if (vis.objects !== false) {
    const intObjs = (effective.objects || []).filter((o) => o.layer === 'interior');
    for (const obj of intObjs) {
      const img = await loadLocalAssetImage(obj.assetRef, options.folderHandles, imageCache);
      if (!img) continue;
      drawEditorObjectOnExportCanvas(ctx, img as CanvasImageSource, obj, scale);
    }
  }

  // 10. Caminos (Nivel 6: cinta texturizada orientada a lo largo de la curva, idéntica al editor)
  for (const pathItem of effective.paths || []) {
    if (!pathItem.points || pathItem.points.length < 2) continue;
    const tex = await loadLocalAssetImage(pathItem.assetRef, options.folderHandles, imageCache);
    if (!tex) continue;
    const sampled = pathItem.segmentCurves
      ? expandShapeToPolyline(pathItem.points, pathItem.closed, pathItem.segmentCurves, 12)
      : samplePathSpline(pathItem.points, 10, pathItem.closed);
    drawTexturedRibbonPolyline(
      ctx,
      sampled,
      Boolean(pathItem.closed),
      tex as CanvasImageSource,
      (pathItem.widthPx || 128) * (pathItem.scale || 1),
      scale,
      pathItem.opacity ?? 1,
      { flipSide: Boolean(pathItem.flipSide) }
    );
  }

  // 11. Renderizar tejados recortados en PNG base64 por separado (NO van en la imagen principal)
  const roofImagesById: Record<string, string> = {};
  if (vis.roofs !== false) {
    for (const roof of effective.roofs || []) {
      const pngB64 = await renderSingleRoofCroppedPngBase64(
        roof,
        scale,
        effective.pixelsPerGrid,
        options.folderHandles,
        imageCache
      );
      if (pngB64) {
        roofImagesById[roof.id] = pngB64;
      }
    }
  }

  const mainImageBase64 = encodeCanvasBestFormatBase64(canvas);
  const uvttData = buildDd2vttDocument(effective, {
    imageBase64: mainImageBase64,
    exportPixelsPerGrid: exportPpg,
    roofImagesById,
    cropToContent: false, // ya se recortó en `effective`
    layerVisibility: vis
  });

  const jsonString = JSON.stringify(uvttData);
  const actualBytes = new Blob([jsonString]).size;

  return {
    uvttData,
    jsonString,
    actualBytes,
    cols: effective.cols,
    rows: effective.rows,
    pixelsPerGrid: exportPpg,
    widthPx: outW,
    heightPx: outH,
    wallSegmentCount: (uvttData.line_of_sight || []).reduce((acc, p) => acc + Math.max(0, p.length - 1), 0),
    portalCount: uvttData.portals?.length || 0,
    lightCount: uvttData.lights?.length || 0,
    roofCount: uvttData.roofs?.length || 0
  };
}

/**
 * Descarga un archivo `.dd2vtt` en local en el navegador.
 */
export function downloadDd2vttFile(jsonString: string, mapName: string): void {
  const safeName = (mapName || 'mapa')
    .trim()
    .replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ_\-\s]/g, '')
    .replace(/\s+/g, '_') || 'mapa';
  const blob = new Blob([jsonString], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.dd2vtt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
