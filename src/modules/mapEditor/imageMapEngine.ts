/**
 * imageMapEngine.ts — Motor puro para "Mapa desde imagen":
 * 1. Calibrar cuadrícula: a partir de un rectángulo arrastrado sobre N×M casillas de la imagen,
 *    calcula `pixelsPerGrid`, desplazamiento `(offsetX, offsetY)` y `cols × rows` del mapa,
 *    más ajuste fino por píxeles con las flechas del teclado.
 * 2. Varita de paredes: flood-fill por similitud de color (con suma de zonas con Shift+clic),
 *    extracción de contornos cerrados reutilizando Marching Squares + Douglas-Peucker de `caveEngine.ts`,
 *    y generación de paredes de visión cerradas y editables (compatibles con puertas).
 * 3. Tejados sobre imagen: creación de zonas de tejado (`EditorRoofZone`) a partir del mismo
 *    contorno de la varita o de un polígono manual, con textura del pack o color plano.
 *
 * 100 % puro y local (sin red ni servicios externos).
 */

import type {
  EditorAssetRef,
  EditorBaseImage,
  EditorMapRecord,
  EditorPoint2D,
  EditorRoofZone,
  EditorWallShape
} from '../../types/mapEditor';
import {
  extractMarchingSquaresLoops,
  simplifyClosedLoopDouglasPeucker
} from './caveEngine';
import { createPolygonRoofZone } from './roofAndLayersEngine';
import {
  createEditorWallShape,
  syncWallsSolidSegmentsWithPortals
} from './wallAndPortalEngine';
import { computeTerrainMaskDimensions } from './editorMapStorage';
import { createEmptyFloorBrushData } from './floorBrushEngine';
import { computeLiquidMaskDimensions } from './liquidEngine';

export interface GridCalibrationInput {
  /** Rectángulo arrastrado en coordenadas del mundo sobre N×M casillas de la imagen. */
  rect: { x0: number; y0: number; x1: number; y1: number };
  /** Número de casillas horizontales cubiertas por el rectángulo (N >= 1). */
  cellCols: number;
  /** Número de casillas verticales cubiertas por el rectángulo (M >= 1). */
  cellRows: number;
  imageWidth: number;
  imageHeight: number;
  currentOffsetX?: number;
  currentOffsetY?: number;
}

export interface GridCalibrationResult {
  pixelsPerGrid: number;
  offsetX: number;
  offsetY: number;
  cols: number;
  rows: number;
  deltaOffsetX: number;
  deltaOffsetY: number;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Normaliza el desplazamiento de la imagen al intervalo `(-pixelsPerGrid / 2, pixelsPerGrid / 2]`
 * de forma que `(coordPx + offset) ≡ 0 (mod pixelsPerGrid)` con el menor desplazamiento posible,
 * evitando franjas vacías a la izquierda o arriba.
 */
function normalizeSignedGridOffset(coordPx: number, pixelsPerGrid: number): number {
  const rem = ((coordPx % pixelsPerGrid) + pixelsPerGrid) % pixelsPerGrid;
  const signed = rem <= pixelsPerGrid * 0.5 ? -rem : pixelsPerGrid - rem;
  return Math.abs(signed) < 0.01 ? 0 : round2(signed);
}

/**
 * Calcula `pixelsPerGrid`, el desplazamiento de la imagen `(offsetX, offsetY)` y las dimensiones
 * `cols × rows` del mapa para que las líneas de la cuadrícula del editor (`k * pixelsPerGrid`)
 * coincidan exactamente con la cuadrícula dibujada en la imagen sin añadir filas ni columnas vacías.
 *
 * Si `ancho_imagen / px` está a menos del 2 % de un entero, ajusta `pixelsPerGrid` a
 * `ancho_imagen / cols` exacto (y análogamente con el alto si el ancho no cuadró).
 */
export function computeGridCalibrationFromRect(
  input: GridCalibrationInput
): GridCalibrationResult {
  const safeCols = Math.max(1, Math.round(Number(input.cellCols) || 1));
  const safeRows = Math.max(1, Math.round(Number(input.cellRows) || 1));
  const curOffX = Number(input.currentOffsetX) || 0;
  const curOffY = Number(input.currentOffsetY) || 0;

  const rectLeftWorld = Math.min(input.rect.x0, input.rect.x1);
  const rectTopWorld = Math.min(input.rect.y0, input.rect.y1);
  const rectW = Math.max(8, Math.abs(input.rect.x1 - input.rect.x0));
  const rectH = Math.max(8, Math.abs(input.rect.y1 - input.rect.y0));

  // Coordenadas del borde superior-izquierdo del rectángulo dentro de la propia imagen (en px de imagen)
  const imgRectLeft = rectLeftWorld - curOffX;
  const imgRectTop = rectTopWorld - curOffY;

  const pxPerCellX = rectW / safeCols;
  const pxPerCellY = rectH / safeRows;
  const rawPpg = Math.max(16, Math.min(1024, (pxPerCellX + pxPerCellY) * 0.5));

  const imgW = Math.max(16, Number(input.imageWidth) || 256);
  const imgH = Math.max(16, Number(input.imageHeight) || 256);

  // Si ancho_imagen / rawPpg está a menos del 2 % de un entero, ajustar px/casilla a ancho_imagen / cols exacto
  const exactCols = imgW / rawPpg;
  const roundedCols = Math.max(1, Math.round(exactCols));
  const exactRows = imgH / rawPpg;
  const roundedRows = Math.max(1, Math.round(exactRows));

  let pixelsPerGrid = round2(rawPpg);
  if (Math.abs(exactCols - roundedCols) / roundedCols <= 0.02) {
    pixelsPerGrid = Math.max(16, Math.min(1024, round2(imgW / roundedCols)));
  } else if (Math.abs(exactRows - roundedRows) / roundedRows <= 0.02) {
    pixelsPerGrid = Math.max(16, Math.min(1024, round2(imgH / roundedRows)));
  }

  const cols = Math.max(1, Math.round(imgW / pixelsPerGrid));
  const rows = Math.max(1, Math.round(imgH / pixelsPerGrid));

  const offsetX = normalizeSignedGridOffset(imgRectLeft, pixelsPerGrid);
  const offsetY = normalizeSignedGridOffset(imgRectTop, pixelsPerGrid);

  return {
    pixelsPerGrid,
    offsetX,
    offsetY,
    cols,
    rows,
    deltaOffsetX: round2(offsetX - curOffX),
    deltaOffsetY: round2(offsetY - curOffY)
  };
}

/**
 * Ajuste fino con flechas del teclado (±dx, ±dy en píxeles) del desplazamiento de la imagen base.
 */
export function nudgeBaseImageGridOffset(params: {
  offsetX: number;
  offsetY: number;
  dx: number;
  dy: number;
  imageWidth: number;
  imageHeight: number;
  pixelsPerGrid: number;
}): { offsetX: number; offsetY: number; cols: number; rows: number } {
  const ppg = Math.max(16, params.pixelsPerGrid || 256);
  const rawOffsetX = (Number(params.offsetX) || 0) + (Number(params.dx) || 0);
  const rawOffsetY = (Number(params.offsetY) || 0) + (Number(params.dy) || 0);
  const offsetX = round2(rawOffsetX);
  const offsetY = round2(rawOffsetY);
  const cols = Math.max(1, Math.round(params.imageWidth / ppg));
  const rows = Math.max(1, Math.round(params.imageHeight / ppg));
  return { offsetX, offsetY, cols, rows };
}

/**
 * Aplica el resultado de calibración o ajuste fino al documento del mapa, desplazando también
 * los elementos vectoriales ya trazados sobre la imagen para que sigan alineados con ella.
 */
export function applyCalibrationToEditorMap(
  doc: EditorMapRecord,
  patch: {
    pixelsPerGrid: number;
    offsetX: number;
    offsetY: number;
    cols: number;
    rows: number;
  }
): EditorMapRecord {
  if (!doc.baseImage) return doc;
  const dx = patch.offsetX - (doc.baseImage.offsetX || 0);
  const dy = patch.offsetY - (doc.baseImage.offsetY || 0);

  const shiftPt = (p: EditorPoint2D): EditorPoint2D => ({ x: p.x + dx, y: p.y + dy });
  const nextBaseImage: EditorBaseImage = {
    ...doc.baseImage,
    offsetX: patch.offsetX,
    offsetY: patch.offsetY
  };

  const shiftedPortals = (doc.portals || []).map((p) => ({
    ...p,
    x: p.x + dx,
    y: p.y + dy,
    bounds: [shiftPt(p.bounds[0]), shiftPt(p.bounds[1])] as [EditorPoint2D, EditorPoint2D]
  }));

  const rawWalls = (doc.walls || []).map((w) => {
    const nextCurves = w.segmentCurves
      ? Object.fromEntries(
          Object.entries(w.segmentCurves).map(([k, v]) => [k, { cp: shiftPt(v.cp) }])
        )
      : undefined;
    return {
      ...w,
      points: w.points.map(shiftPt),
      ...(nextCurves ? { segmentCurves: nextCurves } : {})
    };
  });
  const shiftedWalls = syncWallsSolidSegmentsWithPortals(rawWalls, shiftedPortals);

  const colsChanged = patch.cols !== doc.cols || patch.rows !== doc.rows;
  const terrainDims = colsChanged
    ? computeTerrainMaskDimensions(patch.cols, patch.rows)
    : { maskWidth: doc.terrain.maskWidth, maskHeight: doc.terrain.maskHeight };
  const floorEmpty = colsChanged ? createEmptyFloorBrushData(patch.cols, patch.rows) : null;
  const liqDims = colsChanged
    ? computeLiquidMaskDimensions(patch.cols, patch.rows)
    : {
        maskWidth: doc.liquid?.maskWidth ?? 480,
        maskHeight: doc.liquid?.maskHeight ?? 320
      };

  return {
    ...doc,
    cols: patch.cols,
    rows: patch.rows,
    pixelsPerGrid: patch.pixelsPerGrid,
    baseImage: nextBaseImage,
    terrain: colsChanged
      ? {
          slots: doc.terrain.slots,
          maskWidth: terrainDims.maskWidth,
          maskHeight: terrainDims.maskHeight,
          blendMaps: {}
        }
      : doc.terrain,
    floorBrush: floorEmpty ? floorEmpty : doc.floorBrush,
    liquid: colsChanged
      ? {
          maskWidth: liqDims.maskWidth,
          maskHeight: liqDims.maskHeight,
          masks: {},
          animateInEditor: doc.liquid?.animateInEditor !== false
        }
      : doc.liquid,
    floorPatterns: (doc.floorPatterns || []).map((pat) => ({
      ...pat,
      points: pat.points.map(shiftPt)
    })),
    paths: (doc.paths || []).map((pathItem) => ({
      ...pathItem,
      points: pathItem.points.map(shiftPt)
    })),
    walls: shiftedWalls,
    portals: shiftedPortals,
    objects: (doc.objects || []).map((obj) => ({
      ...obj,
      x: obj.x + dx,
      y: obj.y + dy
    })),
    roofs: (doc.roofs || []).map((roof) => ({
      ...roof,
      ...(roof.x !== undefined ? { x: roof.x + dx } : {}),
      ...(roof.y !== undefined ? { y: roof.y + dy } : {}),
      contour: roof.contour.map(shiftPt)
    })),
    lights: (doc.lights || []).map((l) => ({
      ...l,
      x: l.x + dx,
      y: l.y + dy
    })),
    updatedAt: Date.now()
  };
}

export interface WandFloodFillParams {
  rgbaData: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  seedX: number;
  seedY: number;
  /** Tolerancia de similitud de color por canal RGB (0 = exacto .. 255 = todo). Por defecto 30. */
  tolerance: number;
  /** Máscara previa (mismas dimensiones) para sumar zonas con Shift+clic cuando `append === true`. */
  existingMask?: Uint8Array | null;
  append?: boolean;
  /** Rellena motas aisladas de 1 px dentro de la zona inundada para evitar micro-agujeros. */
  closePinholes?: boolean;
}

export interface WandFloodFillResult {
  mask: Uint8Array;
  width: number;
  height: number;
  filledPixels: number;
}

/**
 * Relleno por similitud de color (BFS 4-conexo sobre buffer RGBA) desde `(seedX, seedY)`.
 * Si `append === true`, une la nueva región con `existingMask` (Shift+clic suma zonas).
 */
export function floodFillColorSimilarity(params: WandFloodFillParams): WandFloodFillResult {
  const { rgbaData, width, height } = params;
  const total = Math.max(0, width * height);
  if (width < 2 || height < 2 || rgbaData.length < total * 4) {
    return { mask: new Uint8Array(total), width, height, filledPixels: 0 };
  }

  const sx = Math.max(0, Math.min(width - 1, Math.floor(params.seedX)));
  const sy = Math.max(0, Math.min(height - 1, Math.floor(params.seedY)));
  const tol = Math.max(0, Math.min(255, Number.isFinite(params.tolerance) ? params.tolerance : 30));

  const seedOff = (sy * width + sx) * 4;
  const r0 = rgbaData[seedOff];
  const g0 = rgbaData[seedOff + 1];
  const b0 = rgbaData[seedOff + 2];
  const a0 = rgbaData[seedOff + 3];

  const flooded = new Uint8Array(total);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const startIdx = sy * width + sx;
  visited[startIdx] = 1;
  flooded[startIdx] = 255;
  queue[tail++] = startIdx;

  const matchesSeed = (idx: number): boolean => {
    const off = idx * 4;
    const dr = Math.abs(rgbaData[off] - r0);
    if (dr > tol) return false;
    const dg = Math.abs(rgbaData[off + 1] - g0);
    if (dg > tol) return false;
    const db = Math.abs(rgbaData[off + 2] - b0);
    if (db > tol) return false;
    const da = Math.abs(rgbaData[off + 3] - a0);
    return da <= Math.max(32, tol * 2);
  };

  while (head < tail) {
    const curr = queue[head++];
    const cy = Math.floor(curr / width);
    const cx = curr - cy * width;

    if (cx > 0) {
      const left = curr - 1;
      if (!visited[left]) {
        visited[left] = 1;
        if (matchesSeed(left)) {
          flooded[left] = 255;
          queue[tail++] = left;
        }
      }
    }
    if (cx < width - 1) {
      const right = curr + 1;
      if (!visited[right]) {
        visited[right] = 1;
        if (matchesSeed(right)) {
          flooded[right] = 255;
          queue[tail++] = right;
        }
      }
    }
    if (cy > 0) {
      const up = curr - width;
      if (!visited[up]) {
        visited[up] = 1;
        if (matchesSeed(up)) {
          flooded[up] = 255;
          queue[tail++] = up;
        }
      }
    }
    if (cy < height - 1) {
      const down = curr + width;
      if (!visited[down]) {
        visited[down] = 1;
        if (matchesSeed(down)) {
          flooded[down] = 255;
          queue[tail++] = down;
        }
      }
    }
  }

  // Cerrar motas de ruido de 1 px rodeadas por completo de píxeles seleccionados
  if (params.closePinholes !== false) {
    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = row + x;
        if (flooded[idx] === 0) {
          const neighbors =
            (flooded[idx - 1] ? 1 : 0) +
            (flooded[idx + 1] ? 1 : 0) +
            (flooded[idx - width] ? 1 : 0) +
            (flooded[idx + width] ? 1 : 0);
          if (neighbors >= 3) {
            flooded[idx] = 255;
          }
        }
      }
    }
  }

  // Si Shift+clic (`append`), unir con la máscara previa
  if (params.append && params.existingMask && params.existingMask.length === total) {
    for (let i = 0; i < total; i++) {
      if (params.existingMask[i] >= 128) {
        flooded[i] = 255;
      }
    }
  }

  let filledPixels = 0;
  for (let i = 0; i < total; i++) {
    if (flooded[i] >= 128) filledPixels++;
  }

  return { mask: flooded, width, height, filledPixels };
}

function polygonSignedArea(pts: readonly EditorPoint2D[]): number {
  let area = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

function deduplicateCloseVertices(pts: readonly EditorPoint2D[], minDistPx: number): EditorPoint2D[] {
  if (pts.length <= 3) return pts.map((p) => ({ x: p.x, y: p.y }));
  const out: EditorPoint2D[] = [];
  for (const pt of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= minDistPx) {
      out.push({ x: pt.x, y: pt.y });
    }
  }
  if (
    out.length > 3 &&
    Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) < minDistPx
  ) {
    out.pop();
  }
  return out;
}

export interface ExtractWandContoursParams {
  mask: Uint8Array;
  maskWidth: number;
  maskHeight: number;
  imageNaturalWidth: number;
  imageNaturalHeight: number;
  imageOffsetX?: number;
  imageOffsetY?: number;
  simplifyTolerancePx?: number;
  minAreaWorldPx2?: number;
}

/**
 * Extrae los contornos cerrados en coordenadas del mundo a partir de la máscara de la varita
 * reutilizando Marching Squares y Douglas-Peucker de `caveEngine.ts`.
 */
export function extractWandWorldContours(params: ExtractWandContoursParams): EditorPoint2D[][] {
  const { mask, maskWidth, maskHeight } = params;
  if (!mask || maskWidth < 2 || maskHeight < 2 || mask.length !== maskWidth * maskHeight) {
    return [];
  }

  // Padding de 1 px vacío alrededor para cerrar contornos aunque la sala toque el borde de la imagen
  const paddedW = maskWidth + 2;
  const paddedH = maskHeight + 2;
  const padded = new Uint8Array(paddedW * paddedH);
  let activeCount = 0;

  for (let y = 0; y < maskHeight; y++) {
    const srcRow = y * maskWidth;
    const dstRow = (y + 1) * paddedW + 1;
    for (let x = 0; x < maskWidth; x++) {
      if (mask[srcRow + x] >= 128) {
        padded[dstRow + x] = 255;
        activeCount++;
      }
    }
  }

  if (activeCount < 4) return [];

  const rawLoops = extractMarchingSquaresLoops(padded, paddedW, paddedH, 128);
  if (rawLoops.length === 0) return [];

  const natW = Math.max(2, params.imageNaturalWidth || maskWidth);
  const natH = Math.max(2, params.imageNaturalHeight || maskHeight);
  const offX = Number(params.imageOffsetX) || 0;
  const offY = Number(params.imageOffsetY) || 0;
  const scaleX = natW / maskWidth;
  const scaleY = natH / maskHeight;
  const tolPx = params.simplifyTolerancePx ?? Math.max(3, Math.min(18, Math.max(scaleX, scaleY) * 2.2));
  const minArea = params.minAreaWorldPx2 ?? 100;

  const contours: Array<{ loop: EditorPoint2D[]; area: number }> = [];
  for (const rawLoop of rawLoops) {
    const worldLoop = rawLoop.map((p) => ({
      x: offX + (p.x - 0.5) * scaleX,
      y: offY + (p.y - 0.5) * scaleY
    }));
    const area = Math.abs(polygonSignedArea(worldLoop));
    if (area < minArea) continue;
    const simplified = deduplicateCloseVertices(
      simplifyClosedLoopDouglasPeucker(worldLoop, tolPx),
      Math.max(2, tolPx * 0.45)
    );
    if (simplified.length >= 3) {
      contours.push({ loop: simplified, area });
    }
  }

  contours.sort((a, b) => b.area - a.area);
  return contours.map((c) => c.loop);
}

/**
 * Construye paredes de visión cerradas y editables (`EditorWallShape[]`) a partir de los contornos
 * extraídos por la varita mágica (totalmente compatibles con puertas `portal_place`).
 */
export function buildWallsFromWandContours(
  contours: readonly EditorPoint2D[][],
  options?: {
    wallAssetRef?: EditorAssetRef | null;
    thicknessPx?: number;
    castShadow?: boolean;
    opacity?: number;
    existingWallsCount?: number;
  }
): EditorWallShape[] {
  const hasTex = Boolean(
    options?.wallAssetRef &&
      options.wallAssetRef.folderId?.trim() &&
      options.wallAssetRef.relativePath?.trim()
  );
  const assetRef: EditorAssetRef = hasTex
    ? {
        folderId: options!.wallAssetRef!.folderId,
        relativePath: options!.wallAssetRef!.relativePath,
        ...(options!.wallAssetRef!.name ? { name: options!.wallAssetRef!.name } : {})
      }
    : { folderId: '', relativePath: '' };

  const thicknessPx = options?.thicknessPx ?? 20;
  const castShadow = options?.castShadow ?? false;
  const opacity = options?.opacity ?? (hasTex ? 0.9 : 0.45);
  const baseZ = options?.existingWallsCount ?? 0;

  const walls: EditorWallShape[] = [];
  for (const contour of contours) {
    if (!contour || contour.length < 3) continue;
    walls.push(
      createEditorWallShape({
        points: contour,
        closed: true,
        assetRef,
        thicknessPx,
        castShadow,
        opacity,
        zIndex: baseZ + walls.length
      })
    );
  }
  return walls;
}

/**
 * Construye zonas de tejado ocultables (`EditorRoofZone[]`) a partir de los contornos
 * de la varita mágica, usando una textura de tejado del pack o un color plano (`fillColor`).
 */
export function buildRoofsFromWandContours(
  contours: readonly EditorPoint2D[][],
  options?: {
    assetRef?: EditorAssetRef | null;
    fillColor?: string;
    name?: string;
    rotationDeg?: number;
    scale?: number;
    opacity?: number;
    castShadow?: boolean;
    existingRoofsCount?: number;
  }
): EditorRoofZone[] {
  const hasTex = Boolean(
    options?.assetRef &&
      options.assetRef.folderId?.trim() &&
      options.assetRef.relativePath?.trim()
  );
  const assetRef: EditorAssetRef = hasTex
    ? {
        folderId: options!.assetRef!.folderId,
        relativePath: options!.assetRef!.relativePath,
        ...(options!.assetRef!.name ? { name: options!.assetRef!.name } : {})
      }
    : { folderId: '', relativePath: '' };

  const fillColor = options?.fillColor?.trim() || '#6b3e2e';
  const baseZ = options?.existingRoofsCount ?? 0;
  const roofs: EditorRoofZone[] = [];

  for (let i = 0; i < contours.length; i++) {
    const contour = contours[i];
    if (!contour || contour.length < 3) continue;
    const created = createPolygonRoofZone({
      points: contour,
      assetRef,
      fillColor: hasTex ? options?.fillColor : fillColor,
      name:
        options?.name ||
        (contours.length > 1 ? `Tejado ${baseZ + i + 1}` : assetRef.name || 'Tejado'),
      rotationDeg: options?.rotationDeg ?? 0,
      scale: options?.scale ?? 1,
      opacity: options?.opacity ?? 1,
      castShadow: options?.castShadow !== false,
      zIndex: baseZ + roofs.length
    });
    if (created) {
      roofs.push(created);
    }
  }

  return roofs;
}
