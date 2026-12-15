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

/** Control de curva Bézier cuadrática para un tramo (índice i -> i+1). */
export interface SegmentCurveControl {
  cp: EditorPoint2D;
}

/** Segmento sólido que bloquea luz y visión (formato listo para exportar a .dd2vtt line_of_sight). */
export interface SolidSegment {
  p1: EditorPoint2D;
  p2: EditorPoint2D;
}

export type FloorPatternShapeKind = 'polygon' | 'rectangle';

export interface FloorPatternShape {
  id: string;
  kind: FloorPatternShapeKind;
  /** Vértices en coordenadas del mundo (px). Para rectángulo: 4 esquinas en orden horario. */
  points: EditorPoint2D[];
  segmentCurves?: Record<number, SegmentCurveControl>;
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
  segmentCurves?: Record<number, SegmentCurveControl>;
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

export type EditorWallKind = 'wall' | 'low' | 'window';

export interface EditorWallShape {
  id: string;
  /** Vértices de la pared en coordenadas del mundo (px). */
  points: EditorPoint2D[];
  /** Tramos curvados como Bézier cuadrática, indexados por el índice del tramo (0..n-1). */
  segmentCurves?: Record<number, SegmentCurveControl>;
  closed: boolean;
  assetRef: EditorAssetRef;
  /** Tipo de pared (por defecto `'wall'`). `'low'` y `'window'` bloquean paso pero no vista ni luz. */
  kind?: EditorWallKind;
  /** Grosor de la pared en px del mundo (por defecto 48 px). */
  thicknessPx: number;
  /** Sombra suave proyectada hacia el suelo (activable). */
  castShadow: boolean;
  opacity: number;
  /** Segmentos sólidos que bloquean luz y visión (aproximados en curvas), listos para .dd2vtt. */
  solidSegments?: SolidSegment[];
  zIndex: number;
}

export interface EditorCaveData {
  maskWidth: number;
  maskHeight: number;
  /** Máscara de área transitable (0 = exterior sólido, 255 = suelo transitable de cueva). */
  mask: Uint8Array | null;
  /** Ranura de terreno (0..7) usada como textura de suelo dentro de la cueva. */
  floorSlotIndex: number;
  /** Referencia opcional directa de suelo si se elige aparte. */
  floorAssetRef: EditorAssetRef | null;
  /** Semilla determinista para el borde irregular orgánico. */
  noiseSeed: number;
  /** Intensidad de irregularidad orgánica (0..1). */
  irregularity: number;
  /** Contornos cerrados orgánicos extraídos de la máscara. */
  contours: EditorPoint2D[][];
  /** Segmentos sólidos generados por los contornos de la cueva (bloquean luz y visión). */
  solidSegments: SolidSegment[];
}

export type EditorPortalKind = 'door' | 'window';

export interface EditorPortalShape {
  id: string;
  /** ID de la pared anfitriona, o `null` si es una puerta suelta (sin pared). */
  wallId: string | null;
  /** True si es una puerta/portal libre colocada sin pared anfitriona. */
  freestanding?: boolean;
  x: number;
  y: number;
  angleRad: number;
  /** Posición de arco a lo largo de la pared (px) para cortar y recomponer la pared con precisión. */
  wallArcPos: number;
  widthPx: number;
  kind: EditorPortalKind;
  isOpen: boolean;
  flipped180: boolean;
  assetRef: EditorAssetRef;
  /** Extremos del portal [p1, p2] listos para exportar a .dd2vtt portals. */
  bounds: [EditorPoint2D, EditorPoint2D];
  /** True si bloquea luz (puerta cerrada); false si deja pasar luz (puerta abierta o ventana). */
  blocksLight: boolean;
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

export type EditorLevelId = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type EditorObjectLayer = 'exterior' | 'interior';

export interface EditorObjectInstance {
  id: string;
  /** 'exterior' = Nivel 2 (por debajo de paredes); 'interior' = Nivel 5 (por encima de suelos). */
  layer: EditorObjectLayer;
  assetRef: EditorAssetRef;
  x: number;
  y: number;
  /** Ancho base del sprite en píxeles de mundo (por defecto ~256 px o el tamaño natural). */
  baseWidthPx: number;
  baseHeightPx: number;
  /** Factor de escala horizontal / uniforme (> 0). */
  scale: number;
  /** Escala vertical independiente opcional (cuando se escala sin Shift; si se omite, equivale a `scale`). */
  scaleY?: number;
  rotationRad: number;
  flipX: boolean;
  flipY: boolean;
  castShadow: boolean;
  opacity: number;
  /** Ajuste de tono en grados (-180..180, por defecto 0). */
  hueDeg?: number;
  /** Ajuste de brillo relativo (-60..60 %, por defecto 0). */
  brightnessPct?: number;
  /** Ajuste de saturación relativa (-100..100 %, por defecto 0). */
  saturationPct?: number;
  zIndex: number;
}

export interface EditorFloorTileCell {
  col: number;
  row: number;
  assetRef: EditorAssetRef;
  rotationDeg: number;
  scale: number;
  opacity: number;
}

export interface EditorFloorBrushLayer {
  id: string;
  assetRef: EditorAssetRef;
  scale: number;
  /** Máscara de opacidad (0..255 por píxel de máscara) pintada con bordes suaves encima del terreno. */
  mask: Uint8Array;
}

export interface EditorFloorBrushData {
  maskWidth: number;
  maskHeight: number;
  layers: EditorFloorBrushLayer[];
}

export type EditorLiquidType = 'water' | 'lava' | 'acid' | 'quicksand';

export type EditorLiquidFillMode = 'color' | 'texture';

export type EditorLiquidPlacement = 'below_floor' | 'above_floor';

export interface EditorLiquidData {
  maskWidth: number;
  maskHeight: number;
  /** Máscaras de opacidad (0..255 por píxel) por tipo de líquido (bajo el suelo: ríos bajo puentes). */
  masks: Partial<Record<EditorLiquidType, Uint8Array>>;
  /** Máscaras de líquido pintadas SOBRE el suelo (charcos, sangre, etc. encima de madera/baldosas). */
  aboveFloorMasks?: Partial<Record<EditorLiquidType, Uint8Array>>;
  /** Modo de relleno por tipo de líquido: 'color' (por defecto) o 'texture'. */
  fillModes?: Partial<Record<EditorLiquidType, EditorLiquidFillMode>>;
  /** Textura de terreno o patrón elegida para rellenar cada tipo de líquido cuando fillMode === 'texture'. */
  textureRefs?: Partial<Record<EditorLiquidType, EditorAssetRef | null>>;
  /** Animación suave de ondas/brillo en el editor (al exportar se renderiza estático). */
  animateInEditor: boolean;
}

export interface EditorLightSource {
  id: string;
  /** Posición en coordenadas del mundo (px). En .dd2vtt se exporta como position = { x/ppg, y/ppg }. */
  x: number;
  y: number;
  /** Color hexadecimal #rrggbb (p. ej. '#ffae42'). */
  color: string;
  /** Radio de luz brillante en casillas. */
  brightRadiusCells: number;
  /** Radio total de penumbra en casillas (>= brightRadiusCells; equivale a `range` en .dd2vtt). */
  dimRadiusCells: number;
  /** Intensidad (0.1..2.0, por defecto 1.0). */
  intensity: number;
  /** Parpadeo suave tipo antorcha opcional. */
  flicker: boolean;
  /** Si es true (por defecto), las paredes de visión y puertas cerradas bloquean esta luz. */
  shadows: boolean;
  label?: string;
}

/** Entrada estándar del campo `lights` del formato Universal VTT (.dd2vtt). */
export interface Dd2vttLightEntry {
  position: { x: number; y: number };
  range: number;
  bright_range?: number;
  intensity: number;
  color: string;
  shadows: boolean;
  flicker?: boolean;
}

export type EditorLayerVisibilityKey =
  | 'image'
  | 'terrain'
  | 'floors'
  | 'objects'
  | 'walls'
  | 'roofs'
  | 'lights';

export type EditorLayerVisibility = Record<EditorLayerVisibilityKey, boolean>;

export interface EditorBaseImage {
  /** Archivo local guardado en IndexedDB junto al documento del mapa (nunca se sube a servicios externos). */
  blob?: Blob;
  /** Data URL opcional de respaldo para serialización o tests sin File API. */
  dataUrl?: string;
  fileName: string;
  mimeType: string;
  naturalWidth: number;
  naturalHeight: number;
  /** Desplazamiento en píxeles de mundo del origen (0,0) de la imagen para alinear su cuadrícula con la del editor. */
  offsetX: number;
  offsetY: number;
  /** Escala no uniforme opcional para igualar casillas rectangulares de imágenes a casillas cuadradas (por defecto 1). */
  scaleX?: number;
  scaleY?: number;
  opacity: number;
}

export type EditorRoofKind = 'polygon' | 'object';

export type EditorRoofStyle = 'gable' | 'hip' | 'flat';

export type EditorRoofMaterial = 'tiles' | 'slate' | 'thatch' | 'wood' | 'texture';

export interface EditorRoofZone {
  id: string;
  name: string;
  kind: EditorRoofKind;
  /** Contorno cerrado en coordenadas del mundo (px) para ocultar el tejado en el VTT al entrar una ficha o pulsar botón. */
  contour: EditorPoint2D[];
  assetRef: EditorAssetRef;
  /** Color plano opcional (p. ej. `#6b3e2e`) cuando no se usa textura del pack o sobre mapas desde imagen. */
  fillColor?: string;
  /** Estilo arquitectónico del generador de tejados ('gable' = dos aguas, 'hip' = cuatro aguas, 'flat' = plano). */
  roofStyle?: EditorRoofStyle;
  /** Material del generador ('tiles' = teja, 'slate' = pizarra, 'thatch' = paja, 'wood' = madera, 'texture' = textura del pack). */
  roofMaterial?: EditorRoofMaterial;
  /** Tono / color base del tejado generado (#rrggbb). */
  roofColor?: string;
  /** Propiedades cuando `kind === 'object'`. */
  x?: number;
  y?: number;
  baseWidthPx?: number;
  baseHeightPx?: number;
  rotationRad?: number;
  flipX?: boolean;
  /** Propiedades cuando `kind === 'polygon'`. */
  rotationDeg?: number;
  scale: number;
  opacity: number;
  castShadow: boolean;
  zIndex: number;
}

export interface EditorMapRecord {
  id: string;
  name: string;
  cols: number;
  rows: number;
  pixelsPerGrid: number; // Estándar 256 px/casilla (Dungeondraft / .dd2vtt) o calibrado desde imagen
  showGrid: boolean;
  snapToGrid?: boolean;
  showLineOfSight?: boolean;
  /** Si es true, el fondo del mapa es vacío negro (ideal para mazmorras cuyas salas se pintan en Nivel 3/4). */
  voidBackground?: boolean;
  /** Recortar al contenido al exportar (activa por defecto en mazmorras con fondo vacío). */
  cropToContentOnExport?: boolean;
  /** Capa base "Imagen" opcional cuando el mapa se crea "Desde imagen" local (PNG/JPG/WEBP). */
  baseImage?: EditorBaseImage;
  terrain: EditorMapTerrainData;
  /** Capas pintadas a mano alzada con el Pincel de Suelos del Nivel 3 (bordes suaves encima del terreno). */
  floorBrush?: EditorFloorBrushData;
  /** Líquidos generados proceduralmente (agua, lava, ácido, arenas movedizas) del Nivel 6. */
  liquid?: EditorLiquidData;
  floorPatterns: FloorPatternShape[];
  /** Casillas rellenadas con el pincel por casillas del Nivel 3 (Suelos). */
  floorTiles?: EditorFloorTileCell[];
  paths?: EditorPathShape[];
  walls?: EditorWallShape[];
  caves?: EditorCaveData;
  portals?: EditorPortalShape[];
  /** Objetos del Nivel 2 (exterior) y Nivel 5 (interior). */
  objects?: EditorObjectInstance[];
  /** Capa de tejados ocultables con contorno cerrado (objetos o texturas). */
  roofs?: EditorRoofZone[];
  /** Fuentes de luz del Nivel 7 (compatibles con .dd2vtt `lights`). */
  lights?: EditorLightSource[];
  /** ID del asset en la Biblioteca del VTT si este mapa ya se envió con «Jugar este mapa». */
  exportedLibraryAssetId?: string;
  createdAt: number;
  updatedAt: number;
}
