/**
 * editorMapStorage.ts — Creación, persistencia local en Dexie (`db.editorMaps`),
 * duplicado y borrado de documentos de mapa del Editor de Mapas.
 *
 * IMPORTANTE:
 * - Las referencias a assets se guardan exclusivamente por `{ folderId, relativePath }`, nunca copiando imágenes.
 * - 100 % local en IndexedDB (nunca toca Supabase ni la Biblioteca del juego).
 */

import { db, EditorMapRecord } from '../../db/dexie';
import type {
  EditorAssetRef,
  EditorMapTerrainData,
  EditorPathShape,
  EditorTerrainSlot,
  FloorPatternShape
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

export function cloneFloorPatterns(patterns: readonly FloorPatternShape[]): FloorPatternShape[] {
  return (patterns || []).map((p) => ({
    id: p.id,
    kind: p.kind === 'rectangle' ? 'rectangle' : 'polygon',
    points: (p.points || []).map((pt) => ({ x: Number(pt.x) || 0, y: Number(pt.y) || 0 })),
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
    assetRef: sanitizeAssetRef(p.assetRef) || { folderId: '', relativePath: '' },
    widthPx: Number.isFinite(p.widthPx) && p.widthPx > 0 ? p.widthPx : DEFAULT_PIXELS_PER_GRID,
    scale: Number.isFinite(p.scale) && p.scale > 0 ? p.scale : 1,
    flipSide: Boolean(p.flipSide),
    closed: Boolean(p.closed),
    opacity: Number.isFinite(p.opacity) ? Math.max(0.05, Math.min(1, p.opacity)) : 1,
    zIndex: Number.isFinite(p.zIndex) ? p.zIndex : 0
  }));
}

export function cloneEditorMapDocument(doc: EditorMapRecord): EditorMapRecord {
  return {
    id: doc.id,
    name: doc.name,
    cols: doc.cols,
    rows: doc.rows,
    pixelsPerGrid: doc.pixelsPerGrid,
    showGrid: doc.showGrid,
    terrain: cloneTerrainData(doc.terrain),
    floorPatterns: cloneFloorPatterns(doc.floorPatterns),
    paths: cloneEditorPaths(doc.paths),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt
  };
}

export interface CreateEditorMapOptions {
  name?: string;
  cols?: number;
  rows?: number;
  pixelsPerGrid?: number;
}

export function createEditorMapDocument(options: CreateEditorMapOptions = {}): EditorMapRecord {
  const now = Date.now();
  const cols = Math.max(4, Math.min(200, Math.round(options.cols ?? DEFAULT_MAP_COLS)));
  const rows = Math.max(4, Math.min(200, Math.round(options.rows ?? DEFAULT_MAP_ROWS)));
  const pixelsPerGrid = Math.max(
    64,
    Math.min(512, Math.round(options.pixelsPerGrid ?? DEFAULT_PIXELS_PER_GRID))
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
    terrain: {
      slots: createEmptyTerrainSlots(),
      maskWidth,
      maskHeight,
      blendMaps: {}
    },
    floorPatterns: [],
    paths: [],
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
  copy.createdAt = now;
  copy.updatedAt = now;

  await db.editorMaps.put(copy);
  return copy;
}

export async function deleteEditorMap(id: string): Promise<void> {
  await db.editorMaps.delete(id);
}
