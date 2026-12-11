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
  EditorWallShape,
  FloorPatternShape
} from '../../types/mapEditor';
import { createFloorPatternShape } from './floorPatternHelpers';
import {
  createEditorWallShape,
  DEFAULT_WALL_THICKNESS_PX
} from './wallAndPortalEngine';

export interface CreateRoomOptions {
  kind: 'rectangle' | 'polygon';
  points: readonly EditorPoint2D[];
  floorAssetRef: EditorAssetRef | null;
  wallAssetRef: EditorAssetRef | null;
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
}

function hasValidRef(ref: EditorAssetRef | null | undefined): ref is EditorAssetRef {
  return Boolean(ref && ref.folderId?.trim() && ref.relativePath?.trim());
}

/**
 * Construye en una sola operación el suelo y las paredes cerradas de una Habitación.
 * Devuelve `null` si hay menos de 3 vértices.
 */
export function createRoomFloorAndWalls(options: CreateRoomOptions): CreatedRoomResult | null {
  const pts = options.points || [];
  if (pts.length < 3) return null;

  const cleanPoints = pts.map((p) => ({ x: p.x, y: p.y }));

  const floorPattern: FloorPatternShape | null = hasValidRef(options.floorAssetRef)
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

  const wallAssetRef: EditorAssetRef = hasValidRef(options.wallAssetRef)
    ? options.wallAssetRef
    : { folderId: '', relativePath: '' };

  const wall = createEditorWallShape({
    points: cleanPoints,
    closed: true,
    assetRef: wallAssetRef,
    thicknessPx: options.wallThicknessPx ?? DEFAULT_WALL_THICKNESS_PX,
    castShadow: options.wallCastShadow ?? true,
    opacity: options.wallOpacity ?? 1,
    zIndex: options.existingWallsCount ?? 0
  });

  return { floorPattern, wall };
}
