/**
 * types/mapEditor.ts — Tipos del Editor de Mapas (100 % local, sin Supabase).
 */

export type EditorAssetToolType =
  | 'terrain'
  | 'pattern'
  | 'wall'
  | 'portal'
  | 'path'
  | 'tileset'
  | 'object';

export interface EditorAssetRef {
  folderId: string;
  relativePath: string;
  name?: string;
}

export interface EditorTerrainSlot {
  index: number; // 0..7 (0 = Ranura 1 base que cubre todo el mapa)
  assetRef: EditorAssetRef | null;
  scale: number; // Escala de mosaico (1 = tamaño natural)
}

export interface EditorPoint2D {
  x: number;
  y: number;
}

export type FloorPatternShapeKind = 'polygon' | 'rectangle';

export interface FloorPatternShape {
  id: string;
  kind: FloorPatternShapeKind;
  /** Vértices en coordenadas del mundo (px). Para rectángulo: 4 esquinas en orden horario. */
  points: EditorPoint2D[];
  assetRef: EditorAssetRef;
  rotationDeg: number;
  scale: number;
  softEdge: boolean;
  softEdgePx: number;
  opacity: number;
  zIndex: number;
}

export interface EditorPathShape {
  id: string;
  /** Puntos de control de la spline en coordenadas del mundo (px). */
  points: EditorPoint2D[];
  assetRef: EditorAssetRef;
  /** Ancho base del camino en px del mundo (por defecto = alto natural de la textura). */
  widthPx: number;
  /** Escala multiplicadora del ancho y repetición longitudinal (0.25..4, por defecto 1). */
  scale: number;
  /** Invierte los lados de la textura a lo ancho (V: 0 <-> 1, útil para bordes asimétricos). */
  flipSide: boolean;
  /** Si es true, la curva cierra en bucle. */
  closed: boolean;
  opacity: number;
  zIndex: number;
}

export interface EditorMapTerrainData {
  slots: EditorTerrainSlot[]; // Exactamente 8 ranuras (0..7)
  maskWidth: number;
  maskHeight: number;
  /**
   * Mapas de mezcla (0..255 por píxel de máscara) indexados por ranura (1..7).
   * La ranura 0 es la base que cubre todo el mapa.
   */
  blendMaps: Record<number, Uint8Array>;
}

export interface EditorMapRecord {
  id: string;
  name: string;
  cols: number;
  rows: number;
  pixelsPerGrid: number; // Estándar 256 px/casilla (Dungeondraft / .dd2vtt)
  showGrid: boolean;
  terrain: EditorMapTerrainData;
  floorPatterns: FloorPatternShape[];
  paths?: EditorPathShape[];
  createdAt: number;
  updatedAt: number;
}
