/**
 * roofAndLayersEngine.ts — Motor puro de la capa "Tejados" (con contorno cerrado ocultable)
 * y del Panel de visibilidad de capas del Editor de Mapas.
 *
 * - Cada tejado (objeto o zona con textura) guarda su `contour` cerrado en coordenadas del mundo
 *   para que el VTT pueda ocultarlo con un botón o automáticamente cuando una ficha entra.
 * - Control de visibilidad independiente para: terreno, suelos, objetos, paredes, tejados y luces.
 *
 * 100 % puro y local (sin DOM, PixiJS ni Supabase).
 */

import type {
  EditorAssetRef,
  EditorLayerVisibility,
  EditorLayerVisibilityKey,
  EditorPoint2D,
  EditorRoofMaterial,
  EditorRoofStyle,
  EditorRoofZone
} from '../../types/mapEditor';

export interface EditorLayerDescriptor {
  key: EditorLayerVisibilityKey;
  label: string;
  description: string;
}

export const BASE_IMAGE_LAYER_DESCRIPTOR: EditorLayerDescriptor = {
  key: 'image',
  label: 'Imagen',
  description: 'Imagen base local calibrada bajo todos los niveles'
};

export const EDITOR_LAYERS_LIST: readonly EditorLayerDescriptor[] = [
  { key: 'terrain', label: 'Terreno', description: 'Terreno base, mezclas y líquidos' },
  { key: 'floors', label: 'Suelos', description: 'Pincel de suelos, patrones y casillas' },
  { key: 'objects', label: 'Objetos', description: 'Atrezzo exterior e interior' },
  { key: 'walls', label: 'Paredes', description: 'Paredes, cuevas, puertas y ventanas' },
  { key: 'roofs', label: 'Tejados', description: 'Tejados y cubiertas con contorno ocultable' },
  { key: 'lights', label: 'Luces', description: 'Fuentes de luz y previsualización de oscuridad' }
];

export function getEditorLayersForMap(hasBaseImage: boolean): readonly EditorLayerDescriptor[] {
  return hasBaseImage ? [BASE_IMAGE_LAYER_DESCRIPTOR, ...EDITOR_LAYERS_LIST] : EDITOR_LAYERS_LIST;
}

export const DEFAULT_LAYER_VISIBILITY: EditorLayerVisibility = {
  image: true,
  terrain: true,
  floors: true,
  objects: true,
  walls: true,
  roofs: true,
  lights: true
};

export function toggleLayerVisibility(
  current: EditorLayerVisibility,
  key: EditorLayerVisibilityKey
): EditorLayerVisibility {
  return {
    ...current,
    [key]: !current[key]
  };
}

export function setLayerVisibility(
  current: EditorLayerVisibility,
  key: EditorLayerVisibilityKey,
  visible: boolean
): EditorLayerVisibility {
  if (current[key] === visible) return current;
  return {
    ...current,
    [key]: visible
  };
}

/**
 * Calcula los 4 vértices en coordenadas del mundo del contorno cerrado de un tejado de tipo objeto.
 */
export function computeObjectRoofContour(
  x: number,
  y: number,
  baseWidthPx: number,
  baseHeightPx: number,
  scale = 1,
  rotationRad = 0
): EditorPoint2D[] {
  const halfW = Math.max(16, (baseWidthPx * Math.max(0.1, scale)) / 2);
  const halfH = Math.max(16, (baseHeightPx * Math.max(0.1, scale)) / 2);
  const cos = Math.cos(rotationRad);
  const sin = Math.sin(rotationRad);
  const toWorld = (lx: number, ly: number): EditorPoint2D => ({
    x: x + lx * cos - ly * sin,
    y: y + lx * sin + ly * cos
  });
  return [
    toWorld(-halfW, -halfH),
    toWorld(halfW, -halfH),
    toWorld(halfW, halfH),
    toWorld(-halfW, halfH)
  ];
}

export function createPolygonRoofZone(options: {
  points: readonly EditorPoint2D[];
  assetRef: EditorAssetRef;
  fillColor?: string;
  roofStyle?: EditorRoofStyle;
  roofMaterial?: EditorRoofMaterial;
  roofColor?: string;
  name?: string;
  rotationDeg?: number;
  scale?: number;
  opacity?: number;
  castShadow?: boolean;
  zIndex?: number;
}): EditorRoofZone | null {
  if (!options.points || options.points.length < 3) return null;
  const contour = options.points.map((p) => ({ x: p.x, y: p.y }));
  const hasTextureRef = Boolean(options.assetRef.folderId && options.assetRef.relativePath);
  const resolvedMaterial: EditorRoofMaterial =
    options.roofMaterial ?? (hasTextureRef ? 'texture' : 'tiles');
  const resolvedStyle: EditorRoofStyle = options.roofStyle ?? 'gable';
  return {
    id: `ed_roof_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: options.name?.trim() || options.assetRef.name || 'Tejado',
    kind: 'polygon',
    contour,
    assetRef: {
      folderId: options.assetRef.folderId,
      relativePath: options.assetRef.relativePath,
      ...(options.assetRef.name ? { name: options.assetRef.name } : {})
    },
    ...(options.fillColor?.trim() ? { fillColor: options.fillColor.trim() } : {}),
    roofStyle: resolvedStyle,
    roofMaterial: resolvedMaterial,
    ...(options.roofColor?.trim() ? { roofColor: options.roofColor.trim() } : {}),
    rotationDeg: Number.isFinite(options.rotationDeg) ? options.rotationDeg! : 0,
    scale: Number.isFinite(options.scale) && options.scale! > 0 ? options.scale! : 1,
    opacity: Number.isFinite(options.opacity) ? Math.max(0.15, Math.min(1, options.opacity!)) : 1,
    castShadow: options.castShadow !== false,
    zIndex: options.zIndex ?? 0
  };
}

export function createObjectRoofZone(options: {
  x: number;
  y: number;
  baseWidthPx: number;
  baseHeightPx: number;
  assetRef: EditorAssetRef;
  name?: string;
  scale?: number;
  rotationRad?: number;
  flipX?: boolean;
  opacity?: number;
  castShadow?: boolean;
  zIndex?: number;
}): EditorRoofZone {
  const scale = Number.isFinite(options.scale) && options.scale! > 0 ? options.scale! : 1;
  const rotationRad = Number.isFinite(options.rotationRad) ? options.rotationRad! : 0;
  const baseW = Math.max(32, options.baseWidthPx || 256);
  const baseH = Math.max(32, options.baseHeightPx || 256);
  const contour = computeObjectRoofContour(options.x, options.y, baseW, baseH, scale, rotationRad);

  return {
    id: `ed_roof_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: options.name?.trim() || options.assetRef.name || 'Tejado',
    kind: 'object',
    contour,
    assetRef: {
      folderId: options.assetRef.folderId,
      relativePath: options.assetRef.relativePath,
      ...(options.assetRef.name ? { name: options.assetRef.name } : {})
    },
    x: options.x,
    y: options.y,
    baseWidthPx: baseW,
    baseHeightPx: baseH,
    rotationRad,
    flipX: Boolean(options.flipX),
    scale,
    opacity: Number.isFinite(options.opacity) ? Math.max(0.15, Math.min(1, options.opacity!)) : 1,
    castShadow: options.castShadow !== false,
    zIndex: options.zIndex ?? 0
  };
}

/**
 * Ray-casting punto-en-polígono: devuelve `true` si una ficha en `point` está dentro
 * del contorno de un tejado (listo para auto-ocultar tejados en el VTT).
 */
export function isPointInsideRoofContour(
  point: EditorPoint2D,
  contour: readonly EditorPoint2D[]
): boolean {
  if (!contour || contour.length < 3) return false;
  let inside = false;
  const n = contour.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = contour[i].x;
    const yi = contour[i].y;
    const xj = contour[j].x;
    const yj = contour[j].y;
    const intersect =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function findTopmostRoofAt(
  roofs: readonly EditorRoofZone[],
  worldX: number,
  worldY: number
): EditorRoofZone | null {
  for (let i = roofs.length - 1; i >= 0; i--) {
    if (isPointInsideRoofContour({ x: worldX, y: worldY }, roofs[i].contour)) {
      return roofs[i];
    }
  }
  return null;
}

export function translateRoofZone(
  roof: EditorRoofZone,
  dx: number,
  dy: number
): EditorRoofZone {
  return {
    ...roof,
    ...(roof.x !== undefined ? { x: roof.x + dx } : {}),
    ...(roof.y !== undefined ? { y: roof.y + dy } : {}),
    contour: roof.contour.map((pt) => ({ x: pt.x + dx, y: pt.y + dy }))
  };
}

export function updateRoofZoneProperties(
  roof: EditorRoofZone,
  patch: Partial<EditorRoofZone>
): EditorRoofZone {
  const next: EditorRoofZone = { ...roof, ...patch };
  if (
    next.kind === 'object' &&
    next.x !== undefined &&
    next.y !== undefined &&
    next.baseWidthPx !== undefined &&
    next.baseHeightPx !== undefined
  ) {
    next.contour = computeObjectRoofContour(
      next.x,
      next.y,
      next.baseWidthPx,
      next.baseHeightPx,
      next.scale,
      next.rotationRad || 0
    );
  }
  return next;
}

export function deleteRoofZoneById(
  roofs: readonly EditorRoofZone[],
  id: string
): EditorRoofZone[] {
  return roofs.filter((r) => r.id !== id);
}
