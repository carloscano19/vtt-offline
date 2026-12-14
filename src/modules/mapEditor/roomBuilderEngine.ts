/**
 * roomBuilderEngine.ts — Motor puro de la herramienta "Habitación" (Nivel 4):
 * Crea de golpe, a partir de un rectángulo o polígono cerrado:
 * - El suelo (FloorPatternShape) con la textura de suelo activa.
 * - Las paredes cerradas alrededor (EditorWallShape con closed: true y solidSegments
 *   que bloquean luz y visión, listas para recibir puertas con portal_place).
 *
 * 100 % puro y local (sin DOM, PixiJS ni Supabase).
 */

import type {
  EditorAssetRef,
  EditorPoint2D,
  EditorRoofMaterial,
  EditorRoofStyle,
  EditorRoofZone,
  EditorWallKind,
  EditorWallShape,
  FloorPatternShape
} from '../../types/mapEditor';
import { createFloorPatternShape } from './floorPatternHelpers';
import { createPolygonRoofZone } from './roofAndLayersEngine';
import {
  createEditorWallShape,
  DEFAULT_WALL_THICKNESS_PX
} from './wallAndPortalEngine';

export interface CreateRoomOptions {
  kind: 'rectangle' | 'polygon';
  points: readonly EditorPoint2D[];
  floorAssetRef: EditorAssetRef | null;
  wallAssetRef: EditorAssetRef | null;
  wallKind?: EditorWallKind;
  /** Cuando el mapa tiene imagen base, Sala crea SOLO paredes de visión (sin suelo). */
  isBaseImageMap?: boolean;
  /** Si es true, crea también una zona de tejado ocultable con el mismo contorno. */
  createRoof?: boolean;
  roofAssetRef?: EditorAssetRef | null;
  roofFillColor?: string;
  roofStyle?: EditorRoofStyle;
  roofMaterial?: EditorRoofMaterial;
  roofColor?: string;
  roofRotationDeg?: number;
  roofScale?: number;
  roofOpacity?: number;
  roofCastShadow?: boolean;
  existingRoofsCount?: number;
  floorRotationDeg?: number;
  floorScale?: number;
  floorSoftEdge?: boolean;
  floorSoftEdgePx?: number;
  floorOpacity?: number;
  wallThicknessPx?: number;
  wallCastShadow?: boolean;
  wallOpacity?: number;
  existingPatternsCount?: number;
  existingWallsCount?: number;
}

export interface CreatedRoomResult {
  floorPattern: FloorPatternShape | null;
  wall: EditorWallShape;
  roof: EditorRoofZone | null;
}

function hasValidRef(ref: EditorAssetRef | null | undefined): ref is EditorAssetRef {
  return Boolean(ref && ref.folderId?.trim() && ref.relativePath?.trim());
}

/**
 * Ajusta un punto al imán de media casilla (`pixelsPerGrid * 0.5`), usado por Sala sobre imagen.
 */
export function snapPointToHalfGrid(
  point: EditorPoint2D,
  pixelsPerGrid: number
): EditorPoint2D {
  const half = Math.max(4, (pixelsPerGrid || 80) * 0.5);
  return {
    x: Math.round(point.x / half) * half,
    y: Math.round(point.y / half) * half
  };
}

/**
 * Construye en una sola operación el suelo (salvo en mapas con imagen base), las paredes cerradas
 * de visión y opcionalmente un tejado ocultable con el mismo contorno.
 * Devuelve `null` si hay menos de 3 vértices.
 */
export function createRoomFloorAndWalls(options: CreateRoomOptions): CreatedRoomResult | null {
  const pts = options.points || [];
  if (pts.length < 3) return null;

  const cleanPoints = pts.map((p) => ({ x: p.x, y: p.y }));
  const onBaseImage = Boolean(options.isBaseImageMap);

  const floorPattern: FloorPatternShape | null =
    !onBaseImage && hasValidRef(options.floorAssetRef)
      ? createFloorPatternShape({
          kind: options.kind,
          points: cleanPoints,
          assetRef: options.floorAssetRef,
          rotationDeg: options.floorRotationDeg ?? 0,
          scale: options.floorScale ?? 1,
          softEdge: Boolean(options.floorSoftEdge),
          softEdgePx: options.floorSoftEdgePx ?? 24,
          opacity: options.floorOpacity ?? 1,
          zIndex: options.existingPatternsCount ?? 0
        })
      : null;

  const wallAssetRef: EditorAssetRef =
    !onBaseImage && hasValidRef(options.wallAssetRef)
      ? options.wallAssetRef
      : { folderId: '', relativePath: '' };

  const wall = createEditorWallShape({
    points: cleanPoints,
    closed: true,
    assetRef: wallAssetRef,
    kind: options.wallKind ?? 'wall',
    thicknessPx: onBaseImage
      ? Math.min(20, options.wallThicknessPx ?? 18)
      : options.wallThicknessPx ?? DEFAULT_WALL_THICKNESS_PX,
    castShadow: onBaseImage ? false : options.wallCastShadow ?? true,
    opacity: onBaseImage ? 0.45 : options.wallOpacity ?? 1,
    zIndex: options.existingWallsCount ?? 0
  });

  let roof: EditorRoofZone | null = null;
  if (options.createRoof) {
    const useRoofTex =
      (options.roofMaterial === 'texture' || !options.roofMaterial) &&
      hasValidRef(options.roofAssetRef);
    roof = createPolygonRoofZone({
      points: cleanPoints,
      assetRef: useRoofTex ? options.roofAssetRef! : { folderId: '', relativePath: '' },
      fillColor: useRoofTex ? undefined : options.roofFillColor || '#b84a2d',
      roofStyle: options.roofStyle ?? 'gable',
      roofMaterial: options.roofMaterial ?? (useRoofTex ? 'texture' : 'tiles'),
      roofColor: options.roofColor || options.roofFillColor || '#b84a2d',
      rotationDeg: options.roofRotationDeg ?? 0,
      scale: options.roofScale ?? 1,
      opacity: options.roofOpacity ?? 1,
      castShadow: options.roofCastShadow !== false,
      zIndex: options.existingRoofsCount ?? 0
    });
  }

  return { floorPattern, wall, roof };
}
