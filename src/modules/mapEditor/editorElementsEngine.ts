/**
 * editorElementsEngine.ts — Motor puro para:
 * - Lista de elementos agrupados por capa (objetos, caminos, paredes, puertas, líquidos, luces, tejados),
 *   con centrado de cámara, resaltado al pasar el ratón, borrado individual y vaciado de capa completa.
 * - Herramienta Seleccionar universal (tecla V): hit-test con prioridad estricta de capa superior a inferior,
 *   movimiento (incluido traslado de manchas individuales de líquido) y borrado con Supr.
 *
 * 100 % puro y local (sin DOM, PixiJS ni red).
 */

import type {
  EditorLayerVisibility,
  EditorLiquidData,
  EditorLiquidType,
  EditorMapRecord,
  EditorPoint2D
} from '../../types/mapEditor';
import {
  cloneLiquidData,
  createEmptyLiquidData,
  LIQUID_PRESETS,
  LIQUID_TYPES
} from './liquidEngine';
import {
  deleteObjectsByIds,
  findTopmostObjectAt,
  getObjectHalfExtents,
  translateObjects
} from './objectBrushEngine';
import {
  findTopmostPathAt,
  translateEditorPath
} from './pathSplineEngine';
import {
  findTopmostPortalAt,
  findTopmostWallAt,
  isFreestandingPortal,
  reprojectPortalsAfterWallEdit,
  snapPortalToNearestWall,
  syncWallsSolidSegmentsWithPortals,
  translateEditorWall,
  updatePortalProperties
} from './wallAndPortalEngine';
import {
  deleteLightById,
  findTopmostLightAt,
  setLightPosition
} from './lightEngine';
import {
  deleteRoofZoneById,
  findTopmostRoofAt,
  translateRoofZone
} from './roofAndLayersEngine';
import { DEFAULT_LAYER_VISIBILITY } from './roofAndLayersEngine';

export type EditorElementGroupKey =
  | 'objects'
  | 'paths'
  | 'walls'
  | 'portals'
  | 'liquids'
  | 'lights'
  | 'roofs';

export type UniversalElementKind =
  | 'object'
  | 'path'
  | 'wall'
  | 'portal'
  | 'liquid'
  | 'light'
  | 'roof';

export interface ElementWorldBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  centerX: number;
  centerY: number;
}

export interface UniversalElementRef {
  kind: UniversalElementKind;
  id: string;
}

export interface LiquidBlobComponent {
  id: string; // `liquid:<type>:<index>`
  liquidType: EditorLiquidType;
  label: string;
  pixelIndices: Int32Array;
  pixelValues: Uint8Array;
  maskWidth: number;
  maskHeight: number;
  bounds: ElementWorldBounds;
}

export interface EditorElementListItem {
  ref: UniversalElementRef;
  group: EditorElementGroupKey;
  label: string;
  subtitle: string;
  bounds: ElementWorldBounds;
}

export interface EditorElementGroupSection {
  key: EditorElementGroupKey;
  label: string;
  items: EditorElementListItem[];
}

export const EDITOR_ELEMENT_GROUPS_META: ReadonlyArray<{
  key: EditorElementGroupKey;
  label: string;
}> = [
  { key: 'objects', label: 'Objetos' },
  { key: 'paths', label: 'Caminos' },
  { key: 'walls', label: 'Paredes' },
  { key: 'portals', label: 'Puertas y ventanas' },
  { key: 'liquids', label: 'Líquidos' },
  { key: 'lights', label: 'Luces' },
  { key: 'roofs', label: 'Tejados' }
];

function computePointsBounds(points: readonly EditorPoint2D[], pad = 16): ElementWorldBounds {
  if (!points || points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, centerX: 0, centerY: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  return {
    minX: minX - pad,
    minY: minY - pad,
    maxX: maxX + pad,
    maxY: maxY + pad,
    centerX: (minX + maxX) * 0.5,
    centerY: (minY + maxY) * 0.5
  };
}

/**
 * Extrae las manchas conexas individuales ("manchas de líquido") pintadas en `doc.liquid`
 * para poder listarlas, resaltarlas, seleccionarlas, moverlas o borrarlas de forma independiente.
 */
export function extractLiquidBlobComponents(
  doc: Pick<EditorMapRecord, 'liquid' | 'cols' | 'rows' | 'pixelsPerGrid'>
): LiquidBlobComponent[] {
  const liq = doc.liquid;
  if (!liq || !liq.masks || liq.maskWidth <= 0 || liq.maskHeight <= 0) return [];

  const mw = liq.maskWidth;
  const mh = liq.maskHeight;
  const total = mw * mh;
  const mapW = Math.max(1, doc.cols * doc.pixelsPerGrid);
  const mapH = Math.max(1, doc.rows * doc.pixelsPerGrid);
  const sx = mapW / mw;
  const sy = mapH / mh;
  const THRESHOLD = 64;

  const blobs: LiquidBlobComponent[] = [];
  const queue = new Int32Array(total);

  for (const type of LIQUID_TYPES) {
    const mask = liq.masks[type];
    if (!mask || mask.length !== total) continue;

    const visited = new Uint8Array(total);
    const rawComponents: Array<{
      indices: number[];
      minMx: number;
      minMy: number;
      maxMx: number;
      maxMy: number;
    }> = [];

    for (let start = 0; start < total; start++) {
      if (visited[start] || mask[start] < THRESHOLD) continue;
      visited[start] = 1;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;

      const indices: number[] = [];
      let minMx = mw;
      let minMy = mh;
      let maxMx = 0;
      let maxMy = 0;

      while (head < tail) {
        const curr = queue[head++];
        indices.push(curr);
        const cy = Math.floor(curr / mw);
        const cx = curr - cy * mw;
        if (cx < minMx) minMx = cx;
        if (cy < minMy) minMy = cy;
        if (cx > maxMx) maxMx = cx;
        if (cy > maxMy) maxMy = cy;

        if (cx > 0) {
          const left = curr - 1;
          if (!visited[left] && mask[left] >= THRESHOLD) {
            visited[left] = 1;
            queue[tail++] = left;
          }
        }
        if (cx < mw - 1) {
          const right = curr + 1;
          if (!visited[right] && mask[right] >= THRESHOLD) {
            visited[right] = 1;
            queue[tail++] = right;
          }
        }
        if (cy > 0) {
          const up = curr - mw;
          if (!visited[up] && mask[up] >= THRESHOLD) {
            visited[up] = 1;
            queue[tail++] = up;
          }
        }
        if (cy < mh - 1) {
          const down = curr + mw;
          if (!visited[down] && mask[down] >= THRESHOLD) {
            visited[down] = 1;
            queue[tail++] = down;
          }
        }
      }

      if (indices.length >= 3) {
        rawComponents.push({ indices, minMx, minMy, maxMx, maxMy });
      }
    }

    rawComponents.sort((a, b) => (a.minMy !== b.minMy ? a.minMy - b.minMy : a.minMx - b.minMx));

    const typeLabel = LIQUID_PRESETS[type].label;
    rawComponents.forEach((comp, idx) => {
      const pixelIndices = new Int32Array(comp.indices.length);
      const pixelValues = new Uint8Array(comp.indices.length);
      for (let i = 0; i < comp.indices.length; i++) {
        const pIdx = comp.indices[i];
        pixelIndices[i] = pIdx;
        pixelValues[i] = mask[pIdx];
      }
      const minX = comp.minMx * sx;
      const minY = comp.minMy * sy;
      const maxX = (comp.maxMx + 1) * sx;
      const maxY = (comp.maxMy + 1) * sy;
      blobs.push({
        id: `liquid:${type}:${idx}`,
        liquidType: type,
        label: `${typeLabel} #${idx + 1}`,
        pixelIndices,
        pixelValues,
        maskWidth: mw,
        maskHeight: mh,
        bounds: {
          minX,
          minY,
          maxX,
          maxY,
          centerX: (minX + maxX) * 0.5,
          centerY: (minY + maxY) * 0.5
        }
      });
    });
  }

  return blobs;
}

export function findLiquidBlobAtWorldPoint(
  doc: Pick<EditorMapRecord, 'liquid' | 'cols' | 'rows' | 'pixelsPerGrid'>,
  worldX: number,
  worldY: number,
  precomputedBlobs?: readonly LiquidBlobComponent[]
): LiquidBlobComponent | null {
  const liq = doc.liquid;
  if (!liq || !liq.masks || liq.maskWidth <= 0 || liq.maskHeight <= 0) return null;
  const mapW = Math.max(1, doc.cols * doc.pixelsPerGrid);
  const mapH = Math.max(1, doc.rows * doc.pixelsPerGrid);
  const mx = Math.floor((worldX / mapW) * liq.maskWidth);
  const my = Math.floor((worldY / mapH) * liq.maskHeight);
  if (mx < 0 || my < 0 || mx >= liq.maskWidth || my >= liq.maskHeight) return null;

  const targetIdx = my * liq.maskWidth + mx;
  const blobs = precomputedBlobs ?? extractLiquidBlobComponents(doc);
  for (let i = blobs.length - 1; i >= 0; i--) {
    const blob = blobs[i];
    const buf = liq.masks[blob.liquidType];
    if (!buf || buf[targetIdx] < 64) continue;
    for (let k = 0; k < blob.pixelIndices.length; k++) {
      if (blob.pixelIndices[k] === targetIdx) return blob;
    }
  }
  return null;
}

export function translateLiquidBlobInData(
  baseLiquid: EditorLiquidData,
  blob: LiquidBlobComponent,
  dxWorld: number,
  dyWorld: number,
  cols: number,
  rows: number,
  pixelsPerGrid: number
): EditorLiquidData {
  const cloned = cloneLiquidData(baseLiquid, cols, rows);
  const mask = cloned.masks[blob.liquidType];
  if (!mask) return cloned;

  const mapW = Math.max(1, cols * pixelsPerGrid);
  const mapH = Math.max(1, rows * pixelsPerGrid);
  const dmx = Math.round((dxWorld / mapW) * cloned.maskWidth);
  const dmy = Math.round((dyWorld / mapH) * cloned.maskHeight);
  if (dmx === 0 && dmy === 0) return cloned;

  const mw = cloned.maskWidth;
  const mh = cloned.maskHeight;

  // 1. Limpiar píxeles originales de esta mancha
  for (let i = 0; i < blob.pixelIndices.length; i++) {
    mask[blob.pixelIndices[i]] = 0;
  }

  // 2. Escribir píxeles desplazados dentro de los límites de la máscara
  for (let i = 0; i < blob.pixelIndices.length; i++) {
    const origIdx = blob.pixelIndices[i];
    const oy = Math.floor(origIdx / mw);
    const ox = origIdx - oy * mw;
    const nx = ox + dmx;
    const ny = oy + dmy;
    if (nx >= 0 && ny >= 0 && nx < mw && ny < mh) {
      const dstIdx = ny * mw + nx;
      if (blob.pixelValues[i] > mask[dstIdx]) {
        mask[dstIdx] = blob.pixelValues[i];
      }
    }
  }

  return cloned;
}

export function deleteLiquidBlobFromData(
  baseLiquid: EditorLiquidData,
  blob: LiquidBlobComponent,
  cols: number,
  rows: number
): EditorLiquidData {
  const cloned = cloneLiquidData(baseLiquid, cols, rows);
  const mask = cloned.masks[blob.liquidType];
  if (!mask) return cloned;
  for (let i = 0; i < blob.pixelIndices.length; i++) {
    mask[blob.pixelIndices[i]] = 0;
  }
  return cloned;
}

/**
 * Construye las 7 secciones agrupadas para el panel "Lista de elementos" (desde Capas).
 */
export function buildEditorElementsByLayer(
  doc: EditorMapRecord
): EditorElementGroupSection[] {
  const objectsItems: EditorElementListItem[] = (doc.objects || []).map((obj, idx) => {
    const { halfW, halfH } = getObjectHalfExtents(obj);
    return {
      ref: { kind: 'object', id: obj.id },
      group: 'objects',
      label: obj.assetRef.name || `Objeto ${idx + 1}`,
      subtitle: obj.layer === 'exterior' ? 'Exterior' : 'Interior',
      bounds: {
        minX: obj.x - halfW,
        minY: obj.y - halfH,
        maxX: obj.x + halfW,
        maxY: obj.y + halfH,
        centerX: obj.x,
        centerY: obj.y
      }
    };
  });

  const pathsItems: EditorElementListItem[] = (doc.paths || []).map((p, idx) => ({
    ref: { kind: 'path', id: p.id },
    group: 'paths',
    label: p.assetRef.name || `Camino ${idx + 1}`,
    subtitle: `${p.points.length} puntos`,
    bounds: computePointsBounds(p.points, Math.max(16, (p.widthPx || 128) * 0.5))
  }));

  const wallsItems: EditorElementListItem[] = (doc.walls || []).map((w, idx) => ({
    ref: { kind: 'wall', id: w.id },
    group: 'walls',
    label: w.assetRef.name || `Pared ${idx + 1}`,
    subtitle: `${w.closed ? 'Cerrada' : 'Abierta'} · ${w.points.length} v.`,
    bounds: computePointsBounds(w.points, Math.max(16, w.thicknessPx * 0.5))
  }));

  const portalsItems: EditorElementListItem[] = (doc.portals || []).map((p, idx) => {
    const half = Math.max(24, p.widthPx * 0.5);
    return {
      ref: { kind: 'portal', id: p.id },
      group: 'portals',
      label: p.assetRef.name || `${p.kind === 'window' ? 'Ventana' : 'Puerta'} ${idx + 1}`,
      subtitle: p.kind === 'window' ? 'Ventana' : p.isOpen ? 'Puerta abierta' : 'Puerta cerrada',
      bounds: {
        minX: p.x - half,
        minY: p.y - half,
        maxX: p.x + half,
        maxY: p.y + half,
        centerX: p.x,
        centerY: p.y
      }
    };
  });

  const liquidBlobs = extractLiquidBlobComponents(doc);
  const liquidsItems: EditorElementListItem[] = liquidBlobs.map((blob) => ({
    ref: { kind: 'liquid', id: blob.id },
    group: 'liquids',
    label: blob.label,
    subtitle: LIQUID_PRESETS[blob.liquidType].label,
    bounds: blob.bounds
  }));

  const lightsItems: EditorElementListItem[] = (doc.lights || []).map((l, idx) => {
    const r = Math.max(32, l.brightRadiusCells * doc.pixelsPerGrid * 0.35);
    return {
      ref: { kind: 'light', id: l.id },
      group: 'lights',
      label: l.label || `${l.flicker ? 'Antorcha' : 'Luz'} ${idx + 1}`,
      subtitle: `${l.brightRadiusCells}/${l.dimRadiusCells} cas.`,
      bounds: {
        minX: l.x - r,
        minY: l.y - r,
        maxX: l.x + r,
        maxY: l.y + r,
        centerX: l.x,
        centerY: l.y
      }
    };
  });

  const roofsItems: EditorElementListItem[] = (doc.roofs || []).map((r, idx) => ({
    ref: { kind: 'roof', id: r.id },
    group: 'roofs',
    label: r.name || `Tejado ${idx + 1}`,
    subtitle: r.kind === 'object' ? 'Objeto tejado' : r.fillColor ? 'Color plano' : 'Zona textura',
    bounds: computePointsBounds(r.contour, 12)
  }));

  const byKey: Record<EditorElementGroupKey, EditorElementListItem[]> = {
    objects: objectsItems,
    paths: pathsItems,
    walls: wallsItems,
    portals: portalsItems,
    liquids: liquidsItems,
    lights: lightsItems,
    roofs: roofsItems
  };

  return EDITOR_ELEMENT_GROUPS_META.map((meta) => ({
    key: meta.key,
    label: meta.label,
    items: byKey[meta.key]
  }));
}

export function getElementBoundsInMap(
  doc: EditorMapRecord,
  ref: UniversalElementRef | null | undefined
): ElementWorldBounds | null {
  if (!ref) return null;
  const groups = buildEditorElementsByLayer(doc);
  for (const g of groups) {
    const found = g.items.find((it) => it.ref.kind === ref.kind && it.ref.id === ref.id);
    if (found) return found.bounds;
  }
  return null;
}

/**
 * Hit-test de la herramienta Seleccionar universal (tecla V) con prioridad estricta
 * desde la capa más alta visible hacia la más baja:
 * 1. Luces -> 2. Tejados -> 3. Caminos -> 4. Objetos interiores ->
 * 5. Puertas/ventanas -> 6. Paredes -> 7. Objetos exteriores -> 8. Manchas de líquido.
 */
export function hitTestUniversalElement(
  doc: EditorMapRecord,
  worldX: number,
  worldY: number,
  zoom = 1,
  layerVisibility: EditorLayerVisibility = DEFAULT_LAYER_VISIBILITY
): UniversalElementRef | null {
  const safeZoom = Math.max(0.05, zoom);

  // 1. Luces (capa superior)
  if (layerVisibility.lights !== false && (doc.lights || []).length > 0) {
    const hitLight = findTopmostLightAt(
      doc.lights || [],
      worldX,
      worldY,
      Math.max(28, 22 / safeZoom)
    );
    if (hitLight) return { kind: 'light', id: hitLight.id };
  }

  // 2. Tejados
  if (layerVisibility.roofs !== false && (doc.roofs || []).length > 0) {
    const hitRoof = findTopmostRoofAt(doc.roofs || [], worldX, worldY);
    if (hitRoof) return { kind: 'roof', id: hitRoof.id };
  }

  // 3. Caminos (se dibujan por encima de objetos interiores)
  if ((doc.paths || []).length > 0) {
    const hitPath = findTopmostPathAt(
      doc.paths || [],
      worldX,
      worldY,
      Math.max(24, 18 / safeZoom)
    );
    if (hitPath) return { kind: 'path', id: hitPath.id };
  }

  // 4. Objetos interiores (Nivel 5)
  if (layerVisibility.objects !== false && (doc.objects || []).length > 0) {
    const hitInteriorObj = findTopmostObjectAt(doc.objects || [], worldX, worldY, 'interior');
    if (hitInteriorObj) return { kind: 'object', id: hitInteriorObj.id };
  }

  // 5. Puertas y ventanas (se comprueban antes que la pared que las aloja)
  if (layerVisibility.walls !== false && (doc.portals || []).length > 0) {
    const hitPortal = findTopmostPortalAt(
      doc.portals || [],
      worldX,
      worldY,
      Math.max(32, 24 / safeZoom)
    );
    if (hitPortal) return { kind: 'portal', id: hitPortal.id };
  }

  // 6. Paredes
  if (layerVisibility.walls !== false && (doc.walls || []).length > 0) {
    const hitWall = findTopmostWallAt(
      doc.walls || [],
      worldX,
      worldY,
      Math.max(26, 20 / safeZoom)
    );
    if (hitWall) return { kind: 'wall', id: hitWall.id };
  }

  // 7. Objetos exteriores (Nivel 2, debajo de paredes)
  if (layerVisibility.objects !== false && (doc.objects || []).length > 0) {
    const hitExteriorObj = findTopmostObjectAt(doc.objects || [], worldX, worldY, 'exterior');
    if (hitExteriorObj) return { kind: 'object', id: hitExteriorObj.id };
  }

  // 8. Manchas de líquido (capa de terreno/agua)
  if (layerVisibility.terrain !== false && doc.liquid) {
    const hitLiquid = findLiquidBlobAtWorldPoint(doc, worldX, worldY);
    if (hitLiquid) return { kind: 'liquid', id: hitLiquid.id };
  }

  return null;
}

/**
 * Traslada cualquier elemento seleccionado por `(dx, dy)` desde un estado base `initialDoc`.
 */
export function translateUniversalElement(
  initialDoc: EditorMapRecord,
  ref: UniversalElementRef,
  dx: number,
  dy: number,
  initialLiquidBlob?: LiquidBlobComponent | null
): EditorMapRecord {
  switch (ref.kind) {
    case 'object':
      return {
        ...initialDoc,
        objects: translateObjects(initialDoc.objects || [], [ref.id], dx, dy),
        updatedAt: Date.now()
      };
    case 'path':
      return {
        ...initialDoc,
        paths: (initialDoc.paths || []).map((p) =>
          p.id === ref.id ? translateEditorPath(p, dx, dy) : p
        ),
        updatedAt: Date.now()
      };
    case 'wall': {
      const movedWalls = (initialDoc.walls || []).map((w) =>
        w.id === ref.id ? translateEditorWall(w, dx, dy) : w
      );
      const syncedPortals = reprojectPortalsAfterWallEdit(movedWalls, initialDoc.portals || []);
      const finalWalls = syncWallsSolidSegmentsWithPortals(movedWalls, syncedPortals);
      return {
        ...initialDoc,
        walls: finalWalls,
        portals: syncedPortals,
        updatedAt: Date.now()
      };
    }
    case 'portal': {
      const target = (initialDoc.portals || []).find((p) => p.id === ref.id);
      if (!target) return initialDoc;
      const nx = target.x + dx;
      const ny = target.y + dy;
      let nextPortals = initialDoc.portals || [];
      if (isFreestandingPortal(target)) {
        nextPortals = nextPortals.map((p) =>
          p.id === ref.id ? updatePortalProperties(p, { x: nx, y: ny }) : p
        );
      } else {
        const snap = snapPortalToNearestWall(
          initialDoc.walls || [],
          nx,
          ny,
          target.widthPx,
          280
        );
        if (snap) {
          nextPortals = nextPortals.map((p) =>
            p.id === ref.id
              ? {
                  ...p,
                  wallId: snap.wallId,
                  wallArcPos: snap.wallArcPos,
                  x: snap.x,
                  y: snap.y,
                  angleRad: snap.angleRad,
                  bounds: snap.bounds
                }
              : p
          );
        }
      }
      const syncedWalls = syncWallsSolidSegmentsWithPortals(initialDoc.walls || [], nextPortals);
      return {
        ...initialDoc,
        portals: nextPortals,
        walls: syncedWalls,
        updatedAt: Date.now()
      };
    }
    case 'light': {
      const light = (initialDoc.lights || []).find((l) => l.id === ref.id);
      if (!light) return initialDoc;
      return {
        ...initialDoc,
        lights: setLightPosition(initialDoc.lights || [], ref.id, light.x + dx, light.y + dy),
        updatedAt: Date.now()
      };
    }
    case 'roof':
      return {
        ...initialDoc,
        roofs: (initialDoc.roofs || []).map((r) =>
          r.id === ref.id ? translateRoofZone(r, dx, dy) : r
        ),
        updatedAt: Date.now()
      };
    case 'liquid': {
      if (!initialDoc.liquid) return initialDoc;
      const blob =
        initialLiquidBlob ??
        extractLiquidBlobComponents(initialDoc).find((b) => b.id === ref.id) ??
        null;
      if (!blob) return initialDoc;
      return {
        ...initialDoc,
        liquid: translateLiquidBlobInData(
          initialDoc.liquid,
          blob,
          dx,
          dy,
          initialDoc.cols,
          initialDoc.rows,
          initialDoc.pixelsPerGrid
        ),
        updatedAt: Date.now()
      };
    }
  }
}

/**
 * Borra un único elemento del mapa (desde la papelera de la Lista de elementos o con Supr en Selección universal).
 */
export function deleteUniversalElementFromMap(
  doc: EditorMapRecord,
  ref: UniversalElementRef
): EditorMapRecord {
  switch (ref.kind) {
    case 'object':
      return {
        ...doc,
        objects: deleteObjectsByIds(doc.objects || [], [ref.id]),
        updatedAt: Date.now()
      };
    case 'path':
      return {
        ...doc,
        paths: (doc.paths || []).filter((p) => p.id !== ref.id),
        updatedAt: Date.now()
      };
    case 'wall': {
      const nextWalls = (doc.walls || []).filter((w) => w.id !== ref.id);
      const nextPortals = reprojectPortalsAfterWallEdit(nextWalls, doc.portals || []);
      return {
        ...doc,
        walls: syncWallsSolidSegmentsWithPortals(nextWalls, nextPortals),
        portals: nextPortals,
        updatedAt: Date.now()
      };
    }
    case 'portal': {
      const nextPortals = (doc.portals || []).filter((p) => p.id !== ref.id);
      return {
        ...doc,
        portals: nextPortals,
        walls: syncWallsSolidSegmentsWithPortals(doc.walls || [], nextPortals),
        updatedAt: Date.now()
      };
    }
    case 'light':
      return {
        ...doc,
        lights: deleteLightById(doc.lights || [], ref.id),
        updatedAt: Date.now()
      };
    case 'roof':
      return {
        ...doc,
        roofs: deleteRoofZoneById(doc.roofs || [], ref.id),
        updatedAt: Date.now()
      };
    case 'liquid': {
      if (!doc.liquid) return doc;
      const blob = extractLiquidBlobComponents(doc).find((b) => b.id === ref.id);
      if (!blob) return doc;
      return {
        ...doc,
        liquid: deleteLiquidBlobFromData(doc.liquid, blob, doc.cols, doc.rows),
        updatedAt: Date.now()
      };
    }
  }
}

/**
 * Vacía todos los elementos de un grupo completo ("Borrar todo de esta capa" tras confirmación).
 */
export function clearAllElementsInGroup(
  doc: EditorMapRecord,
  group: EditorElementGroupKey
): EditorMapRecord {
  switch (group) {
    case 'objects':
      return { ...doc, objects: [], updatedAt: Date.now() };
    case 'paths':
      return { ...doc, paths: [], updatedAt: Date.now() };
    case 'walls': {
      const freestandingPortals = (doc.portals || []).filter((p) => isFreestandingPortal(p));
      return {
        ...doc,
        walls: [],
        portals: freestandingPortals,
        updatedAt: Date.now()
      };
    }
    case 'portals':
      return {
        ...doc,
        portals: [],
        walls: syncWallsSolidSegmentsWithPortals(doc.walls || [], []),
        updatedAt: Date.now()
      };
    case 'liquids':
      return {
        ...doc,
        liquid: createEmptyLiquidData(doc.cols, doc.rows),
        updatedAt: Date.now()
      };
    case 'lights':
      return { ...doc, lights: [], updatedAt: Date.now() };
    case 'roofs':
      return { ...doc, roofs: [], updatedAt: Date.now() };
  }
}
