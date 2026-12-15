/**
 * editorMapStorage.ts — Creación, persistencia local en Dexie (`db.editorMaps`),
 * duplicado y borrado de documentos de mapa del Editor de Mapas.
 *
 * IMPORTANTE:
 * - Las referencias a assets se guardan exclusivamente por `{ folderId, relativePath }`, nunca copiando imágenes.
 * - 100 % local en IndexedDB (nunca toca Supabase ni la Biblioteca del juego).
 */

import { db, EditorMapRecord } from '../../db/dexie';
import {
  cloneFloorBrushData,
  createEmptyFloorBrushData
} from './floorBrushEngine';
import {
  cloneLiquidData,
  createEmptyLiquidData
} from './liquidEngine';
import { sanitizeLightHexColor } from './lightEngine';
import type {
  EditorAssetRef,
  EditorBaseImage,
  EditorCaveData,
  EditorFloorTileCell,
  EditorLightSource,
  EditorMapTerrainData,
  EditorObjectInstance,
  EditorPathShape,
  EditorPortalShape,
  EditorRoofZone,
  EditorTerrainSlot,
  EditorWallShape,
  FloorPatternShape,
  SegmentCurveControl
} from '../../types/mapEditor';

export const DEFAULT_MAP_COLS = 30;
export const DEFAULT_MAP_ROWS = 20;
export const DEFAULT_PIXELS_PER_GRID = 256;
export const MAX_TERRAIN_SLOTS = 8;
export const TERRAIN_MASK_PX_PER_CELL = 24;
export const MAX_TERRAIN_MASK_DIM = 2048;

export function computeTerrainMaskDimensions(
  cols: number,
  rows: number
): { maskWidth: number; maskHeight: number } {
  const safeCols = Math.max(4, Math.min(200, Math.round(cols || DEFAULT_MAP_COLS)));
  const safeRows = Math.max(4, Math.min(200, Math.round(rows || DEFAULT_MAP_ROWS)));
  let maskWidth = safeCols * TERRAIN_MASK_PX_PER_CELL;
  let maskHeight = safeRows * TERRAIN_MASK_PX_PER_CELL;

  const maxDim = Math.max(maskWidth, maskHeight);
  if (maxDim > MAX_TERRAIN_MASK_DIM) {
    const scale = MAX_TERRAIN_MASK_DIM / maxDim;
    maskWidth = Math.max(32, Math.round(maskWidth * scale));
    maskHeight = Math.max(32, Math.round(maskHeight * scale));
  }

  return { maskWidth, maskHeight };
}

export function createEmptyTerrainSlots(): EditorTerrainSlot[] {
  return Array.from({ length: MAX_TERRAIN_SLOTS }, (_, index) => ({
    index,
    assetRef: null,
    scale: 1
  }));
}

export function sanitizeAssetRef(ref: EditorAssetRef | null | undefined): EditorAssetRef | null {
  if (!ref || typeof ref.folderId !== 'string' || typeof ref.relativePath !== 'string') {
    return null;
  }
  const folderId = ref.folderId.trim();
  const relativePath = ref.relativePath.trim();
  if (!folderId || !relativePath) return null;
  const clean: EditorAssetRef = { folderId, relativePath };
  if (typeof ref.name === 'string' && ref.name.trim()) {
    clean.name = ref.name.trim();
  }
  return clean;
}

export function cloneTerrainData(terrain: EditorMapTerrainData): EditorMapTerrainData {
  const blendMaps: Record<number, Uint8Array> = {};
  if (terrain.blendMaps) {
    for (const [key, buf] of Object.entries(terrain.blendMaps)) {
      const slotIdx = Number(key);
      if (Number.isInteger(slotIdx) && slotIdx >= 1 && slotIdx < MAX_TERRAIN_SLOTS && buf) {
        blendMaps[slotIdx] = new Uint8Array(buf);
      }
    }
  }

  const slots: EditorTerrainSlot[] = Array.from({ length: MAX_TERRAIN_SLOTS }, (_, index) => {
    const src = terrain.slots?.[index];
    return {
      index,
      assetRef: sanitizeAssetRef(src?.assetRef),
      scale: Number.isFinite(src?.scale) && src!.scale > 0 ? src!.scale : 1
    };
  });

  return {
    slots,
    maskWidth: terrain.maskWidth,
    maskHeight: terrain.maskHeight,
    blendMaps
  };
}

function cloneSegmentCurves(
  curves?: Record<number, SegmentCurveControl>
): Record<number, SegmentCurveControl> | undefined {
  if (!curves) return undefined;
  const out: Record<number, SegmentCurveControl> = {};
  for (const [k, v] of Object.entries(curves)) {
    const idx = Number(k);
    if (Number.isInteger(idx) && v?.cp) {
      out[idx] = { cp: { x: Number(v.cp.x) || 0, y: Number(v.cp.y) || 0 } };
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function cloneFloorPatterns(patterns: readonly FloorPatternShape[]): FloorPatternShape[] {
  return (patterns || []).map((p) => ({
    id: p.id,
    kind: p.kind === 'rectangle' ? 'rectangle' : 'polygon',
    points: (p.points || []).map((pt) => ({ x: Number(pt.x) || 0, y: Number(pt.y) || 0 })),
    ...(p.segmentCurves ? { segmentCurves: cloneSegmentCurves(p.segmentCurves) } : {}),
    assetRef: sanitizeAssetRef(p.assetRef) || { folderId: '', relativePath: '' },
    rotationDeg: Number.isFinite(p.rotationDeg) ? p.rotationDeg : 0,
    scale: Number.isFinite(p.scale) && p.scale > 0 ? p.scale : 1,
    softEdge: Boolean(p.softEdge),
    softEdgePx: Number.isFinite(p.softEdgePx) && p.softEdgePx >= 0 ? p.softEdgePx : 24,
    opacity: Number.isFinite(p.opacity) ? Math.max(0.05, Math.min(1, p.opacity)) : 1,
    zIndex: Number.isFinite(p.zIndex) ? p.zIndex : 0
  }));
}

export function cloneEditorPaths(paths: readonly EditorPathShape[] | undefined): EditorPathShape[] {
  return (paths || []).map((p) => ({
    id: p.id,
    points: (p.points || []).map((pt) => ({ x: Number(pt.x) || 0, y: Number(pt.y) || 0 })),
    ...(p.segmentCurves ? { segmentCurves: cloneSegmentCurves(p.segmentCurves) } : {}),
    assetRef: sanitizeAssetRef(p.assetRef) || { folderId: '', relativePath: '' },
    widthPx: Number.isFinite(p.widthPx) && p.widthPx > 0 ? p.widthPx : DEFAULT_PIXELS_PER_GRID,
    scale: Number.isFinite(p.scale) && p.scale > 0 ? p.scale : 1,
    flipSide: Boolean(p.flipSide),
    closed: Boolean(p.closed),
    opacity: Number.isFinite(p.opacity) ? Math.max(0.05, Math.min(1, p.opacity)) : 1,
    zIndex: Number.isFinite(p.zIndex) ? p.zIndex : 0
  }));
}

export function cloneEditorWalls(walls: readonly EditorWallShape[] | undefined): EditorWallShape[] {
  return (walls || []).map((w) => ({
    id: w.id,
    points: (w.points || []).map((pt) => ({ x: Number(pt.x) || 0, y: Number(pt.y) || 0 })),
    ...(w.segmentCurves ? { segmentCurves: cloneSegmentCurves(w.segmentCurves) } : {}),
    closed: Boolean(w.closed),
    assetRef: sanitizeAssetRef(w.assetRef) || { folderId: '', relativePath: '' },
    thicknessPx: Number.isFinite(w.thicknessPx) && w.thicknessPx > 0 ? w.thicknessPx : 48,
    castShadow: w.castShadow !== false,
    opacity: Number.isFinite(w.opacity) ? Math.max(0.05, Math.min(1, w.opacity)) : 1,
    ...(Array.isArray(w.solidSegments)
      ? {
          solidSegments: w.solidSegments.map((s) => ({
            p1: { x: Number(s.p1.x) || 0, y: Number(s.p1.y) || 0 },
            p2: { x: Number(s.p2.x) || 0, y: Number(s.p2.y) || 0 }
          }))
        }
      : {}),
    zIndex: Number.isFinite(w.zIndex) ? w.zIndex : 0
  }));
}

export function createEmptyCaveData(cols: number, rows: number): EditorCaveData {
  const maskWidth = Math.max(32, Math.min(768, Math.round(cols * 12)));
  const maskHeight = Math.max(32, Math.min(768, Math.round(rows * 12)));
  return {
    maskWidth,
    maskHeight,
    mask: null,
    floorSlotIndex: 0,
    floorAssetRef: null,
    noiseSeed: 1337,
    irregularity: 0.55,
    contours: [],
    solidSegments: []
  };
}

export function cloneEditorCaveData(
  cave: EditorCaveData | undefined,
  cols: number,
  rows: number
): EditorCaveData {
  if (!cave) return createEmptyCaveData(cols, rows);
  return {
    maskWidth: cave.maskWidth || Math.max(32, Math.round(cols * 12)),
    maskHeight: cave.maskHeight || Math.max(32, Math.round(rows * 12)),
    mask: cave.mask ? new Uint8Array(cave.mask) : null,
    floorSlotIndex: Number.isInteger(cave.floorSlotIndex) ? cave.floorSlotIndex : 0,
    floorAssetRef: sanitizeAssetRef(cave.floorAssetRef),
    noiseSeed: Number.isFinite(cave.noiseSeed) ? cave.noiseSeed : 1337,
    irregularity: Number.isFinite(cave.irregularity)
      ? Math.max(0, Math.min(1, cave.irregularity))
      : 0.55,
    contours: (cave.contours || []).map((loop) =>
      loop.map((pt) => ({ x: Number(pt.x) || 0, y: Number(pt.y) || 0 }))
    ),
    solidSegments: (cave.solidSegments || []).map((s) => ({
      p1: { x: Number(s.p1.x) || 0, y: Number(s.p1.y) || 0 },
      p2: { x: Number(s.p2.x) || 0, y: Number(s.p2.y) || 0 }
    }))
  };
}

export function cloneEditorPortals(
  portals: readonly EditorPortalShape[] | undefined
): EditorPortalShape[] {
  return (portals || []).map((p) => {
    const kind = p.kind === 'window' ? 'window' : 'door';
    const isOpen = Boolean(p.isOpen);
    const freestanding = Boolean(p.freestanding || !p.wallId);
    return {
      id: p.id,
      wallId: freestanding ? null : String(p.wallId),
      freestanding,
      x: Number(p.x) || 0,
      y: Number(p.y) || 0,
      angleRad: Number(p.angleRad) || 0,
      wallArcPos: Number(p.wallArcPos) || 0,
      widthPx: Number.isFinite(p.widthPx) && p.widthPx > 0 ? p.widthPx : DEFAULT_PIXELS_PER_GRID,
      kind,
      isOpen,
      flipped180: Boolean(p.flipped180),
      assetRef: sanitizeAssetRef(p.assetRef) || { folderId: '', relativePath: '' },
      bounds: [
        { x: Number(p.bounds?.[0]?.x) || 0, y: Number(p.bounds?.[0]?.y) || 0 },
        { x: Number(p.bounds?.[1]?.x) || 0, y: Number(p.bounds?.[1]?.y) || 0 }
      ],
      blocksLight: kind === 'door' && !isOpen,
      zIndex: Number.isFinite(p.zIndex) ? p.zIndex : 0
    };
  });
}

export function cloneEditorFloorTiles(
  tiles: readonly EditorFloorTileCell[] | undefined
): EditorFloorTileCell[] {
  return (tiles || []).map((t) => ({
    col: Math.max(0, Math.round(Number(t.col) || 0)),
    row: Math.max(0, Math.round(Number(t.row) || 0)),
    assetRef: sanitizeAssetRef(t.assetRef) || { folderId: '', relativePath: '' },
    rotationDeg: Number.isFinite(t.rotationDeg) ? t.rotationDeg : 0,
    scale: Number.isFinite(t.scale) && t.scale > 0 ? t.scale : 1,
    opacity: Number.isFinite(t.opacity) ? Math.max(0.05, Math.min(1, t.opacity)) : 1
  }));
}

export function cloneEditorObjects(
  objects: readonly EditorObjectInstance[] | undefined
): EditorObjectInstance[] {
  return (objects || []).map((o) => {
    const scale = Number.isFinite(o.scale) && o.scale > 0 ? o.scale : 1;
    const hasCustomScaleY =
      typeof o.scaleY === 'number' && Number.isFinite(o.scaleY) && o.scaleY > 0 && Math.abs(o.scaleY - scale) > 1e-4;
    const hueDeg =
      typeof o.hueDeg === 'number' && Number.isFinite(o.hueDeg)
        ? Math.max(-180, Math.min(180, Math.round(o.hueDeg)))
        : 0;
    const brightnessPct =
      typeof o.brightnessPct === 'number' && Number.isFinite(o.brightnessPct)
        ? Math.max(-60, Math.min(60, Math.round(o.brightnessPct)))
        : 0;
    const saturationPct =
      typeof o.saturationPct === 'number' && Number.isFinite(o.saturationPct)
        ? Math.max(-100, Math.min(100, Math.round(o.saturationPct)))
        : 0;
    return {
      id: o.id,
      layer: o.layer === 'exterior' ? 'exterior' : 'interior',
      assetRef: sanitizeAssetRef(o.assetRef) || { folderId: '', relativePath: '' },
      x: Number(o.x) || 0,
      y: Number(o.y) || 0,
      baseWidthPx: Number.isFinite(o.baseWidthPx) && o.baseWidthPx > 0 ? o.baseWidthPx : DEFAULT_PIXELS_PER_GRID,
      baseHeightPx: Number.isFinite(o.baseHeightPx) && o.baseHeightPx > 0 ? o.baseHeightPx : DEFAULT_PIXELS_PER_GRID,
      scale,
      ...(hasCustomScaleY ? { scaleY: o.scaleY } : {}),
      rotationRad: Number.isFinite(o.rotationRad) ? o.rotationRad : 0,
      flipX: Boolean(o.flipX),
      flipY: Boolean(o.flipY),
      castShadow: o.castShadow !== false,
      opacity: Number.isFinite(o.opacity) ? Math.max(0.05, Math.min(1, o.opacity)) : 1,
      ...(hueDeg !== 0 ? { hueDeg } : {}),
      ...(brightnessPct !== 0 ? { brightnessPct } : {}),
      ...(saturationPct !== 0 ? { saturationPct } : {}),
      zIndex: Number.isFinite(o.zIndex) ? o.zIndex : 0
    };
  });
}

export function cloneEditorBaseImage(
  baseImage: EditorBaseImage | undefined
): EditorBaseImage | undefined {
  if (!baseImage) return undefined;
  return {
    ...(baseImage.blob ? { blob: baseImage.blob } : {}),
    ...(baseImage.dataUrl ? { dataUrl: baseImage.dataUrl } : {}),
    fileName: baseImage.fileName || 'mapa.png',
    mimeType: baseImage.mimeType || 'image/png',
    naturalWidth: Math.max(1, Number(baseImage.naturalWidth) || 256),
    naturalHeight: Math.max(1, Number(baseImage.naturalHeight) || 256),
    offsetX: Number(baseImage.offsetX) || 0,
    offsetY: Number(baseImage.offsetY) || 0,
    opacity: Number.isFinite(baseImage.opacity)
      ? Math.max(0.05, Math.min(1, baseImage.opacity))
      : 1
  };
}

export function cloneEditorRoofs(
  roofs: readonly EditorRoofZone[] | undefined
): EditorRoofZone[] {
  return (roofs || []).map((r) => ({
    id: r.id,
    name: r.name || 'Tejado',
    kind: r.kind === 'object' ? 'object' : 'polygon',
    contour: (r.contour || []).map((pt) => ({ x: Number(pt.x) || 0, y: Number(pt.y) || 0 })),
    assetRef: sanitizeAssetRef(r.assetRef) || { folderId: '', relativePath: '' },
    ...(r.fillColor ? { fillColor: r.fillColor } : {}),
    ...(r.x !== undefined ? { x: Number(r.x) || 0 } : {}),
    ...(r.y !== undefined ? { y: Number(r.y) || 0 } : {}),
    ...(r.baseWidthPx !== undefined ? { baseWidthPx: Number(r.baseWidthPx) || DEFAULT_PIXELS_PER_GRID } : {}),
    ...(r.baseHeightPx !== undefined ? { baseHeightPx: Number(r.baseHeightPx) || DEFAULT_PIXELS_PER_GRID } : {}),
    ...(r.rotationRad !== undefined ? { rotationRad: Number(r.rotationRad) || 0 } : {}),
    ...(r.flipX !== undefined ? { flipX: Boolean(r.flipX) } : {}),
    ...(r.rotationDeg !== undefined ? { rotationDeg: Number(r.rotationDeg) || 0 } : {}),
    scale: Number.isFinite(r.scale) && r.scale > 0 ? r.scale : 1,
    opacity: Number.isFinite(r.opacity) ? Math.max(0.15, Math.min(1, r.opacity)) : 1,
    castShadow: r.castShadow !== false,
    zIndex: Number.isFinite(r.zIndex) ? r.zIndex : 0
  }));
}

export function cloneEditorLights(
  lights: readonly EditorLightSource[] | undefined
): EditorLightSource[] {
  return (lights || []).map((l) => {
    const bright = Number.isFinite(l.brightRadiusCells) && l.brightRadiusCells > 0 ? l.brightRadiusCells : 3;
    const dim = Number.isFinite(l.dimRadiusCells) && l.dimRadiusCells >= bright ? l.dimRadiusCells : Math.max(bright, 6);
    return {
      id: l.id,
      x: Number(l.x) || 0,
      y: Number(l.y) || 0,
      color: sanitizeLightHexColor(l.color),
      brightRadiusCells: bright,
      dimRadiusCells: dim,
      intensity: Number.isFinite(l.intensity) ? Math.max(0.1, Math.min(2, l.intensity)) : 1,
      flicker: Boolean(l.flicker),
      shadows: l.shadows !== false,
      ...(l.label ? { label: l.label } : {})
    };
  });
}

export function cloneEditorMapDocument(doc: EditorMapRecord): EditorMapRecord {
  return {
    id: doc.id,
    name: doc.name,
    cols: doc.cols,
    rows: doc.rows,
    pixelsPerGrid: doc.pixelsPerGrid,
    showGrid: doc.showGrid,
    snapToGrid: Boolean(doc.snapToGrid),
    showLineOfSight: Boolean(doc.showLineOfSight),
    voidBackground: Boolean(doc.voidBackground),
    cropToContentOnExport:
      doc.cropToContentOnExport !== undefined
        ? Boolean(doc.cropToContentOnExport)
        : Boolean(doc.voidBackground),
    ...(doc.baseImage ? { baseImage: cloneEditorBaseImage(doc.baseImage) } : {}),
    terrain: cloneTerrainData(doc.terrain),
    floorBrush: cloneFloorBrushData(doc.floorBrush, doc.cols, doc.rows),
    liquid: cloneLiquidData(doc.liquid, doc.cols, doc.rows),
    floorPatterns: cloneFloorPatterns(doc.floorPatterns),
    floorTiles: cloneEditorFloorTiles(doc.floorTiles),
    paths: cloneEditorPaths(doc.paths),
    walls: cloneEditorWalls(doc.walls),
    caves: cloneEditorCaveData(doc.caves, doc.cols, doc.rows),
    portals: cloneEditorPortals(doc.portals),
    objects: cloneEditorObjects(doc.objects),
    roofs: cloneEditorRoofs(doc.roofs),
    lights: cloneEditorLights(doc.lights),
    ...(doc.exportedLibraryAssetId ? { exportedLibraryAssetId: doc.exportedLibraryAssetId } : {}),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt
  };
}

export interface CreateEditorMapOptions {
  name?: string;
  cols?: number;
  rows?: number;
  pixelsPerGrid?: number;
  voidBackground?: boolean;
  cropToContentOnExport?: boolean;
  baseImage?: EditorBaseImage;
}

export function createEditorMapDocument(options: CreateEditorMapOptions = {}): EditorMapRecord {
  const now = Date.now();
  const cols = Math.max(1, Math.min(300, Math.round(options.cols ?? DEFAULT_MAP_COLS)));
  const rows = Math.max(1, Math.min(300, Math.round(options.rows ?? DEFAULT_MAP_ROWS)));
  const pixelsPerGrid = Math.max(
    16,
    Math.min(1024, Math.round((options.pixelsPerGrid ?? DEFAULT_PIXELS_PER_GRID) * 100) / 100)
  );
  const { maskWidth, maskHeight } = computeTerrainMaskDimensions(cols, rows);
  const name = (options.name || '').trim() || 'Mapa sin título';

  return {
    id: `ed_map_${now}_${Math.random().toString(36).slice(2, 8)}`,
    name,
    cols,
    rows,
    pixelsPerGrid,
    showGrid: true,
    snapToGrid: false,
    showLineOfSight: false,
    voidBackground: Boolean(options.voidBackground),
    cropToContentOnExport:
      options.cropToContentOnExport !== undefined
        ? Boolean(options.cropToContentOnExport)
        : Boolean(options.voidBackground),
    ...(options.baseImage ? { baseImage: cloneEditorBaseImage(options.baseImage) } : {}),
    terrain: {
      slots: createEmptyTerrainSlots(),
      maskWidth,
      maskHeight,
      blendMaps: {}
    },
    floorBrush: createEmptyFloorBrushData(cols, rows),
    liquid: createEmptyLiquidData(cols, rows),
    floorPatterns: [],
    floorTiles: [],
    paths: [],
    walls: [],
    caves: createEmptyCaveData(cols, rows),
    portals: [],
    objects: [],
    roofs: [],
    lights: [],
    createdAt: now,
    updatedAt: now
  };
}

export async function createAndSaveEditorMap(
  options: CreateEditorMapOptions = {}
): Promise<EditorMapRecord> {
  const doc = createEditorMapDocument(options);
  await db.editorMaps.put(doc);
  return doc;
}

export async function saveEditorMap(doc: EditorMapRecord): Promise<EditorMapRecord> {
  const sanitized: EditorMapRecord = {
    ...cloneEditorMapDocument(doc),
    name: (doc.name || '').trim() || 'Mapa sin título',
    updatedAt: Date.now()
  };
  await db.editorMaps.put(sanitized);
  return sanitized;
}

export async function getEditorMap(id: string): Promise<EditorMapRecord | undefined> {
  const found = await db.editorMaps.get(id);
  return found ? cloneEditorMapDocument(found) : undefined;
}

export async function listEditorMaps(): Promise<EditorMapRecord[]> {
  return db.editorMaps.orderBy('updatedAt').reverse().toArray();
}

export async function duplicateEditorMap(
  id: string,
  overrideName?: string
): Promise<EditorMapRecord | null> {
  const original = await db.editorMaps.get(id);
  if (!original) return null;

  const now = Date.now();
  const copy = cloneEditorMapDocument(original);
  copy.id = `ed_map_${now}_${Math.random().toString(36).slice(2, 8)}`;
  copy.name = (overrideName || '').trim() || `${original.name} (copia)`;
  delete copy.exportedLibraryAssetId;
  copy.createdAt = now;
  copy.updatedAt = now;

  await db.editorMaps.put(copy);
  return copy;
}

export async function deleteEditorMap(id: string): Promise<void> {
  await db.editorMaps.delete(id);
}

/**
 * Limpia `exportedLibraryAssetId` en todos los mapas del editor que apunten a alguno de los
 * assets de Biblioteca borrados, evitando referencias obsoletas al volver a pulsar "Jugar este mapa".
 */
export async function clearExportedLibraryAssetReferences(
  assetIds: readonly string[]
): Promise<number> {
  if (!assetIds || assetIds.length === 0) return 0;
  const targetSet = new Set(assetIds.filter(Boolean));
  if (targetSet.size === 0) return 0;
  let cleared = 0;
  try {
    const all = await db.editorMaps.toArray();
    for (const em of all) {
      if (em.exportedLibraryAssetId && targetSet.has(em.exportedLibraryAssetId)) {
        await db.editorMaps.update(em.id, { exportedLibraryAssetId: undefined });
        cleared++;
      }
    }
  } catch {
    // ignore
  }
  return cleared;
}
