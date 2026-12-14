import { Point2D } from './entity';

export interface UVTTPortal {
  position: Point2D;
  bounds: [Point2D, Point2D];
  rotation: number;
  closed: boolean;
  freestanding?: boolean;
}

export interface UVTTLight {
  position: Point2D;
  range: number;
  /** Extensión opcional del editor: radio de luz brillante en casillas (<= range). */
  bright_range?: number;
  color: string;
  intensity: number;
  shadows?: boolean;
  /** Extensión opcional del editor: parpadeo tipo antorcha. */
  flicker?: boolean;
}

export interface UVTTResolution {
  map_origin: Point2D;
  map_size: Point2D;
  pixels_per_grid: number;
}

export interface UVTTRoof {
  id?: string;
  name?: string;
  /** Contorno cerrado del tejado en coordenadas de casillas UVTT. */
  contour: Point2D[];
  /** PNG en base64 (o data URL) del tejado recortado a su bounding box. */
  image: string;
}

export interface UVTTWallKindExt {
  p1: Point2D;
  p2: Point2D;
  kind: 'low' | 'window';
}

export interface UVTTData {
  format: number;
  resolution: UVTTResolution;
  image: string; // Base64
  line_of_sight?: Point2D[][];
  objects_line_of_sight?: Point2D[][];
  portals?: UVTTPortal[];
  lights?: UVTTLight[];
  /** Campo de extensión opcional para tejados ocultables (ignorado por otros VTT). */
  roofs?: UVTTRoof[];
  /**
   * Campo de extensión opcional para paredes que bloquean el paso pero NO la vista ni la luz
   * (`'low'` = valla baja/murete, `'window'` = ventana), en coordenadas de casillas UVTT.
   */
  wall_kinds_ext?: UVTTWallKindExt[];
}
