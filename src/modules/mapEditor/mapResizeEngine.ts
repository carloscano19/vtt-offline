/**
 * mapResizeEngine.ts — Presets de tamaño de mapa, redimensionado por lados sin desplazar
 * el contenido ya dibujado, y «Recortar al contenido» con margen en casillas.
 *
 * 100 % puro y local (sin DOM, PixiJS ni Supabase).
 */

import type {
  EditorFloorBrushData,
  EditorLiquidData,
  EditorLiquidType,
  EditorMapRecord,
  EditorPoint2D,
  SegmentCurveControl
} from '../../types/mapEditor';
import {
  cloneEditorMapDocument,
  computeTerrainMaskDimensions
} from './editorMapStorage';
import {
  computeLiquidMaskDimensions,
  LIQUID_TYPES
} from './liquidEngine';
import { getObjectHalfExtents } from './objectBrushEngine';

export interface MapSizePreset {
  id: 'casa' | 'mazmorra' | 'exterior';
  label: string;
  cols: number;
  rows: number;
  voidBackground: boolean;
  description: string;
}

export const MAP_SIZE_PRESETS: readonly MapSizePreset[] = [
  {
    id: 'casa',
    label: 'Casa',
    cols: 15,
    rows: 10,
    voidBackground: false,
    description: 'Posada, cabaña o interior compacto'
  },
  {
    id: 'mazmorra',
    label: 'Mazmorra',
    cols: 28,
    rows: 18,
    voidBackground: true,
    description: 'Fondo vacío negro para pintar salas'
  },
  {
    id: 'exterior',
    label: 'Exterior',
    cols: 30,
    rows: 20,
    voidBackground: false,
    description: 'Bosque, camino o campo abierto'
  }
];

export interface ResizeSidesDelta {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}

export interface ContentBoundsCells {
  minCol: number;
  minRow: number;
  maxCol: number;
  maxRow: number;
}

const MIN_MAP_CELLS = 4;
const MAX_MAP_CELLS = 200;

function shiftPoint(pt: EditorPoint2D, dx: number, dy: number): EditorPoint2D {
  return { x: pt.x + dx, y: pt.y + dy };
}

function shiftSegmentCurves(
  curves: Record<number, SegmentCurveControl> | undefined,
  dx: number,
  dy: number
): Record<number, SegmentCurveControl> | undefined {
  if (!curves) return undefined;
  const out: Record<number, SegmentCurveControl> = {};
  for (const [k, v] of Object.entries(curves)) {
    if (v?.cp) {
      out[Number(k)] = { cp: shiftPoint(v.cp, dx, dy) };
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Remapea una máscara raster (terreno, pincel de suelos o cuevas) al nuevo tamaño de mapa
 * manteniendo exactamente la posición de lo pintado respecto al contenido (offset `effLeft`, `effTop` en casillas).
 */
function remapMaskForResize(
  oldBuf: Uint8Array,
  oldMaskW: number,
  oldMaskH: number,
  oldCols: number,
  oldRows: number,
  newMaskW: number,
  newMaskH: number,
  newCols: number,
  newRows: number,
  effLeft: number,
  effTop: number
): Uint8Array {
  const next = new Uint8Array(newMaskW * newMaskH);
  if (oldMaskW <= 0 || oldMaskH <= 0 || oldBuf.length !== oldMaskW * oldMaskH) {
    return next;
  }

  for (let ny = 0; ny < newMaskH; ny++) {
    const newCellY = ((ny + 0.5) / newMaskH) * newRows;
    const oldCellY = newCellY - effTop;
    if (oldCellY < 0 || oldCellY >= oldRows) continue;
    const oy = Math.min(oldMaskH - 1, Math.max(0, Math.floor((oldCellY / oldRows) * oldMaskH)));
    const srcRow = oy * oldMaskW;
    const dstRow = ny * newMaskW;

    for (let nx = 0; nx < newMaskW; nx++) {
      const newCellX = ((nx + 0.5) / newMaskW) * newCols;
      const oldCellX = newCellX - effLeft;
      if (oldCellX < 0 || oldCellX >= oldCols) continue;
      const ox = Math.min(oldMaskW - 1, Math.max(0, Math.floor((oldCellX / oldCols) * oldMaskW)));
      next[dstRow + nx] = oldBuf[srcRow + ox];
    }
  }

  return next;
}

/**
 * Añade o quita casillas por cada lado (`top`, `bottom`, `left`, `right`) sin mover visualmente
 * el contenido ya dibujado: todas las coordenadas vectoriales y máscaras raster se desplazan
 * exactamente `(+left * pixelsPerGrid, +top * pixelsPerGrid)`.
 */
export function resizeEditorMapBySides(
  doc: EditorMapRecord,
  deltas: ResizeSidesDelta
): EditorMapRecord {
  const reqLeft = Math.round(deltas.left ?? 0);
  const reqRight = Math.round(deltas.right ?? 0);
  const reqTop = Math.round(deltas.top ?? 0);
  const reqBottom = Math.round(deltas.bottom ?? 0);

  if (reqLeft === 0 && reqRight === 0 && reqTop === 0 && reqBottom === 0) {
    return cloneEditorMapDocument(doc);
  }

  const oldCols = doc.cols;
  const oldRows = doc.rows;
  const newCols = Math.max(MIN_MAP_CELLS, Math.min(MAX_MAP_CELLS, oldCols + reqLeft + reqRight));
  const newRows = Math.max(MIN_MAP_CELLS, Math.min(MAX_MAP_CELLS, oldRows + reqTop + reqBottom));

  // Ajustar left/top efectivos si hubo clamping por mínimo/máximo
  const totalDeltaCols = newCols - oldCols;
  const effLeft =
    reqLeft + reqRight === totalDeltaCols
      ? reqLeft
      : Math.max(-oldCols + MIN_MAP_CELLS, Math.min(totalDeltaCols, reqLeft));
  const totalDeltaRows = newRows - oldRows;
  const effTop =
    reqTop + reqBottom === totalDeltaRows
      ? reqTop
      : Math.max(-oldRows + MIN_MAP_CELLS, Math.min(totalDeltaRows, reqTop));

  const ppg = doc.pixelsPerGrid;
  const dx = effLeft * ppg;
  const dy = effTop * ppg;

  const cloned = cloneEditorMapDocument(doc);
  cloned.cols = newCols;
  cloned.rows = newRows;

  // 1. Remapear máscaras de Terreno
  const { maskWidth: newTerrainW, maskHeight: newTerrainH } = computeTerrainMaskDimensions(
    newCols,
    newRows
  );
  const oldTerrainW = cloned.terrain.maskWidth;
  const oldTerrainH = cloned.terrain.maskHeight;
  const nextBlendMaps: Record<number, Uint8Array> = {};
  for (const [slotKey, buf] of Object.entries(cloned.terrain.blendMaps || {})) {
    if (!buf) continue;
    nextBlendMaps[Number(slotKey)] = remapMaskForResize(
      buf,
      oldTerrainW,
      oldTerrainH,
      oldCols,
      oldRows,
      newTerrainW,
      newTerrainH,
      newCols,
      newRows,
      effLeft,
      effTop
    );
  }
  cloned.terrain = {
    ...cloned.terrain,
    maskWidth: newTerrainW,
    maskHeight: newTerrainH,
    blendMaps: nextBlendMaps
  };

  // 2. Remapear máscaras del Pincel libre de Suelos
  if (cloned.floorBrush) {
    const oldFbW = cloned.floorBrush.maskWidth;
    const oldFbH = cloned.floorBrush.maskHeight;
    const nextFb: EditorFloorBrushData = {
      maskWidth: newTerrainW,
      maskHeight: newTerrainH,
      layers: (cloned.floorBrush.layers || []).map((layer) => ({
        ...layer,
        mask: remapMaskForResize(
          layer.mask,
          oldFbW,
          oldFbH,
          oldCols,
          oldRows,
          newTerrainW,
          newTerrainH,
          newCols,
          newRows,
          effLeft,
          effTop
        )
      }))
    };
    cloned.floorBrush = nextFb;
  }

  // 2b. Remapear máscaras de Líquidos
  if (cloned.liquid) {
    const { maskWidth: newLiqW, maskHeight: newLiqH } = computeLiquidMaskDimensions(newCols, newRows);
    const oldLiqW = cloned.liquid.maskWidth;
    const oldLiqH = cloned.liquid.maskHeight;
    const nextMasks: Partial<Record<EditorLiquidType, Uint8Array>> = {};
    for (const t of LIQUID_TYPES) {
      const buf = cloned.liquid.masks?.[t];
      if (!buf) continue;
      nextMasks[t] = remapMaskForResize(
        buf,
        oldLiqW,
        oldLiqH,
        oldCols,
        oldRows,
        newLiqW,
        newLiqH,
        newCols,
        newRows,
        effLeft,
        effTop
      );
    }
    const nextLiquid: EditorLiquidData = {
      maskWidth: newLiqW,
      maskHeight: newLiqH,
      masks: nextMasks,
      animateInEditor: cloned.liquid.animateInEditor
    };
    cloned.liquid = nextLiquid;
  }

  // 3. Desplazar Patrones de suelo
  cloned.floorPatterns = (cloned.floorPatterns || []).map((pat) => ({
    ...pat,
    points: pat.points.map((pt) => shiftPoint(pt, dx, dy)),
    ...(pat.segmentCurves ? { segmentCurves: shiftSegmentCurves(pat.segmentCurves, dx, dy) } : {})
  }));

  // 4. Desplazar Casillas de suelo (filtrando las que queden fuera de los nuevos límites)
  cloned.floorTiles = (cloned.floorTiles || [])
    .map((tile) => ({
      ...tile,
      col: tile.col + effLeft,
      row: tile.row + effTop
    }))
    .filter((tile) => tile.col >= 0 && tile.row >= 0 && tile.col < newCols && tile.row < newRows);

  // 5. Desplazar Caminos
  cloned.paths = (cloned.paths || []).map((p) => ({
    ...p,
    points: p.points.map((pt) => shiftPoint(pt, dx, dy)),
    ...(p.segmentCurves ? { segmentCurves: shiftSegmentCurves(p.segmentCurves, dx, dy) } : {})
  }));

  // 6. Desplazar Paredes + solidSegments
  cloned.walls = (cloned.walls || []).map((w) => ({
    ...w,
    points: w.points.map((pt) => shiftPoint(pt, dx, dy)),
    ...(w.segmentCurves ? { segmentCurves: shiftSegmentCurves(w.segmentCurves, dx, dy) } : {}),
    ...(w.solidSegments
      ? {
          solidSegments: w.solidSegments.map((seg) => ({
            p1: shiftPoint(seg.p1, dx, dy),
            p2: shiftPoint(seg.p2, dx, dy)
          }))
        }
      : {})
  }));

  // 7. Desplazar Portales
  cloned.portals = (cloned.portals || []).map((portal) => ({
    ...portal,
    x: portal.x + dx,
    y: portal.y + dy,
    bounds: [shiftPoint(portal.bounds[0], dx, dy), shiftPoint(portal.bounds[1], dx, dy)]
  }));

  // 8. Desplazar Objetos (exterior e interior) y Luces
  cloned.objects = (cloned.objects || []).map((obj) => ({
    ...obj,
    x: obj.x + dx,
    y: obj.y + dy
  }));

  cloned.lights = (cloned.lights || []).map((l) => ({
    ...l,
    x: l.x + dx,
    y: l.y + dy
  }));

  cloned.roofs = (cloned.roofs || []).map((r) => ({
    ...r,
    ...(r.x !== undefined ? { x: r.x + dx } : {}),
    ...(r.y !== undefined ? { y: r.y + dy } : {}),
    contour: (r.contour || []).map((pt) => shiftPoint(pt, dx, dy))
  }));

  // 9. Desplazar y remapear Cuevas
  if (cloned.caves) {
    const newCaveW = Math.max(32, Math.min(768, Math.round(newCols * 12)));
    const newCaveH = Math.max(32, Math.min(768, Math.round(newRows * 12)));
    cloned.caves = {
      ...cloned.caves,
      maskWidth: newCaveW,
      maskHeight: newCaveH,
      mask: cloned.caves.mask
        ? remapMaskForResize(
            cloned.caves.mask,
            cloned.caves.maskWidth,
            cloned.caves.maskHeight,
            oldCols,
            oldRows,
            newCaveW,
            newCaveH,
            newCols,
            newRows,
            effLeft,
            effTop
          )
        : null,
      contours: (cloned.caves.contours || []).map((loop) =>
        loop.map((pt) => shiftPoint(pt, dx, dy))
      ),
      solidSegments: (cloned.caves.solidSegments || []).map((seg) => ({
        p1: shiftPoint(seg.p1, dx, dy),
        p2: shiftPoint(seg.p2, dx, dy)
      }))
    };
  }

  return cloned;
}

/**
 * Calcula los límites en casillas [minCol..maxCol] × [minRow..maxRow] que envuelven
 * todo el contenido dibujado en el mapa. Devuelve `null` si el mapa está vacío.
 */
export function computeMapContentBoundsCells(doc: EditorMapRecord): ContentBoundsCells | null {
  const ppg = Math.max(1, doc.pixelsPerGrid);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const includeWorldPoint = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  const includeWorldBox = (x0: number, y0: number, x1: number, y1: number) => {
    includeWorldPoint(x0, y0);
    includeWorldPoint(x1, y1);
  };

  for (const pat of doc.floorPatterns || []) {
    for (const pt of pat.points || []) includeWorldPoint(pt.x, pt.y);
    if (pat.segmentCurves) {
      for (const c of Object.values(pat.segmentCurves)) includeWorldPoint(c.cp.x, c.cp.y);
    }
  }

  for (const tile of doc.floorTiles || []) {
    includeWorldBox(tile.col * ppg, tile.row * ppg, (tile.col + 1) * ppg, (tile.row + 1) * ppg);
  }

  for (const w of doc.walls || []) {
    for (const pt of w.points || []) includeWorldPoint(pt.x, pt.y);
    if (w.segmentCurves) {
      for (const c of Object.values(w.segmentCurves)) includeWorldPoint(c.cp.x, c.cp.y);
    }
  }

  for (const p of doc.paths || []) {
    const pad = Math.max(0, (p.widthPx * (p.scale || 1)) / 2);
    for (const pt of p.points || []) {
      includeWorldBox(pt.x - pad, pt.y - pad, pt.x + pad, pt.y + pad);
    }
  }

  for (const portal of doc.portals || []) {
    includeWorldPoint(portal.x, portal.y);
    if (portal.bounds) {
      includeWorldPoint(portal.bounds[0].x, portal.bounds[0].y);
      includeWorldPoint(portal.bounds[1].x, portal.bounds[1].y);
    }
  }

  for (const obj of doc.objects || []) {
    const { halfW, halfH } = getObjectHalfExtents(obj);
    const radius = Math.hypot(halfW, halfH);
    includeWorldBox(obj.x - radius, obj.y - radius, obj.x + radius, obj.y + radius);
  }

  for (const l of doc.lights || []) {
    includeWorldPoint(l.x, l.y);
  }

  for (const r of doc.roofs || []) {
    for (const pt of r.contour || []) {
      includeWorldPoint(pt.x, pt.y);
    }
  }

  for (const loop of doc.caves?.contours || []) {
    for (const pt of loop) includeWorldPoint(pt.x, pt.y);
  }

  // Incluir píxeles pintados en ranuras de terreno 1..7 (excluyendo ranura base 0)
  const includeMask = (buf: Uint8Array | undefined, maskW: number, maskH: number) => {
    if (!buf || maskW <= 0 || maskH <= 0 || buf.length !== maskW * maskH) return;
    const mapW = doc.cols * ppg;
    const mapH = doc.rows * ppg;
    let mMinX = maskW;
    let mMaxX = -1;
    let mMinY = maskH;
    let mMaxY = -1;
    for (let y = 0; y < maskH; y++) {
      const rowOff = y * maskW;
      for (let x = 0; x < maskW; x++) {
        if (buf[rowOff + x] > 8) {
          if (x < mMinX) mMinX = x;
          if (x > mMaxX) mMaxX = x;
          if (y < mMinY) mMinY = y;
          if (y > mMaxY) mMaxY = y;
        }
      }
    }
    if (mMaxX >= mMinX && mMaxY >= mMinY) {
      includeWorldBox(
        (mMinX / maskW) * mapW,
        (mMinY / maskH) * mapH,
        ((mMaxX + 1) / maskW) * mapW,
        ((mMaxY + 1) / maskH) * mapH
      );
    }
  };

  for (const buf of Object.values(doc.terrain?.blendMaps || {})) {
    includeMask(buf, doc.terrain.maskWidth, doc.terrain.maskHeight);
  }
  for (const layer of doc.floorBrush?.layers || []) {
    includeMask(layer.mask, doc.floorBrush!.maskWidth, doc.floorBrush!.maskHeight);
  }
  if (doc.liquid) {
    for (const t of LIQUID_TYPES) {
      const buf = doc.liquid.masks?.[t];
      if (buf) includeMask(buf, doc.liquid.maskWidth, doc.liquid.maskHeight);
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    return null;
  }

  const minCol = Math.max(0, Math.min(doc.cols - 1, Math.floor(minX / ppg)));
  const minRow = Math.max(0, Math.min(doc.rows - 1, Math.floor(minY / ppg)));
  const maxCol = Math.max(minCol, Math.min(doc.cols - 1, Math.ceil(maxX / ppg) - 1));
  const maxRow = Math.max(minRow, Math.min(doc.rows - 1, Math.ceil(maxY / ppg) - 1));

  return { minCol, minRow, maxCol, maxRow };
}

/**
 * Recorta (o ajusta) el mapa al contenido ya dibujado dejando `marginCells` casillas
 * de margen por cada lado (por defecto 1 casilla), sin desplazar el contenido entre sí.
 */
export function cropEditorMapToContent(
  doc: EditorMapRecord,
  marginCells = 1
): EditorMapRecord | null {
  const bounds = computeMapContentBoundsCells(doc);
  if (!bounds) return null;

  const margin = Math.max(0, Math.round(marginCells));
  let targetMinCol = bounds.minCol - margin;
  let targetMaxCol = bounds.maxCol + margin;
  let targetMinRow = bounds.minRow - margin;
  let targetMaxRow = bounds.maxRow + margin;

  // Garantizar al menos MIN_MAP_CELLS casillas en cada eje
  while (targetMaxCol - targetMinCol + 1 < MIN_MAP_CELLS) {
    targetMaxCol++;
    if (targetMaxCol - targetMinCol + 1 < MIN_MAP_CELLS) targetMinCol--;
  }
  while (targetMaxRow - targetMinRow + 1 < MIN_MAP_CELLS) {
    targetMaxRow++;
    if (targetMaxRow - targetMinRow + 1 < MIN_MAP_CELLS) targetMinRow--;
  }

  const leftDelta = -targetMinCol;
  const rightDelta = targetMaxCol - (doc.cols - 1);
  const topDelta = -targetMinRow;
  const bottomDelta = targetMaxRow - (doc.rows - 1);

  return resizeEditorMapBySides(doc, {
    left: leftDelta,
    right: rightDelta,
    top: topDelta,
    bottom: bottomDelta
  });
}
