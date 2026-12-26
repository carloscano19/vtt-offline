import { Point2D } from '../../types/entity';
import { CameraState } from '../../types/game';
import { tokenFootprintRegistry, FootprintDimensions } from './tokenFootprintRegistry';

/**
 * Convierte coordenadas de pantalla (píxeles de ventana) a coordenadas del mundo (lienzo infinito)
 */
export function screenToWorld(screenPos: Point2D, camera: CameraState, canvasWidth: number, canvasHeight: number): Point2D {
  const centerX = canvasWidth / 2;
  const centerY = canvasHeight / 2;

  // En Pixi el mundo está centrado y desplazado por camera.x, camera.y y escalado por camera.zoom
  const worldX = (screenPos.x - centerX) / camera.zoom + camera.x;
  const worldY = (screenPos.y - centerY) / camera.zoom + camera.y;

  return { x: worldX, y: worldY };
}

/**
 * Convierte coordenadas del mundo a coordenadas de pantalla
 */
export function worldToScreen(worldPos: Point2D, camera: CameraState, canvasWidth: number, canvasHeight: number): Point2D {
  const centerX = canvasWidth / 2;
  const centerY = canvasHeight / 2;

  const screenX = (worldPos.x - camera.x) * camera.zoom + centerX;
  const screenY = (worldPos.y - camera.y) * camera.zoom + centerY;

  return { x: screenX, y: screenY };
}

/**
 * Ajusta un punto a la intersección de cuadrícula más cercana
 */
export function snapPointToGrid(pos: Point2D, gridSize: number): Point2D {
  if (gridSize <= 0) return pos;
  return {
    x: Math.round(pos.x / gridSize) * gridSize,
    y: Math.round(pos.y / gridSize) * gridSize
  };
}

export interface TokenSnapEntityRef {
  id?: string;
  type?: string;
  assetId?: string;
  scaleX?: number;
  scaleY?: number;
}

export interface TokenSnapSizeOptions {
  /** Tamaño explícito en casillas (p. ej. al colocar plantilla de PJ o drop conocido) */
  sizeInCells?: number;
  /** Huella explícita en píxeles del mundo (ancho/alto reales del sprite ya escalado) */
  footprintPx?: FootprintDimensions;
  /** Dimensiones naturales del asset en píxeles (se multiplican por |scaleX|/|scaleY|) */
  assetDimensions?: FootprintDimensions;
}

/**
 * Calcula el tamaño real de un token en casillas a partir de su huella en píxeles del mundo
 * (`Math.round(Math.max(width, height) / gridSize)`).
 */
export function computeTokenSizeInCells(
  footprint: FootprintDimensions | null | undefined,
  gridSize: number
): number {
  if (gridSize <= 0 || !footprint) return 1;
  const w = typeof footprint.width === 'number' && Number.isFinite(footprint.width) ? Math.abs(footprint.width) : 0;
  const h = typeof footprint.height === 'number' && Number.isFinite(footprint.height) ? Math.abs(footprint.height) : 0;
  const maxDim = Math.max(w, h);
  if (maxDim <= 0) return 1;
  return Math.round(maxDim / gridSize);
}

/**
 * Resuelve el tamaño real en casillas de un token consultando por orden:
 * 1) `options.sizeInCells` o `options.footprintPx` explícitos,
 * 2) `options.assetDimensions` × `|scale|`,
 * 3) huella renderizada en `tokenFootprintRegistry` por `entity.id` (actualizada por TokensLayer),
 * 4) dimensiones naturales en `tokenFootprintRegistry` por `entity.assetId` (de Dexie / textura),
 * 5) fallback seguro de 1 casilla si el asset aún no se ha cargado.
 */
export function resolveTokenSizeInCells(
  entity: TokenSnapEntityRef | null | undefined,
  gridSize: number,
  options?: TokenSnapSizeOptions
): number {
  if (gridSize <= 0) return 1;
  if (entity && entity.type !== undefined && entity.type !== 'token') {
    return 1;
  }

  if (typeof options?.sizeInCells === 'number' && Number.isFinite(options.sizeInCells)) {
    return Math.round(Math.abs(options.sizeInCells));
  }

  if (options?.footprintPx && (options.footprintPx.width > 0 || options.footprintPx.height > 0)) {
    return computeTokenSizeInCells(options.footprintPx, gridSize);
  }

  const sx = typeof entity?.scaleX === 'number' && Number.isFinite(entity.scaleX) ? Math.abs(entity.scaleX) : 1;
  const sy = typeof entity?.scaleY === 'number' && Number.isFinite(entity.scaleY) ? Math.abs(entity.scaleY) : 1;

  if (options?.assetDimensions && (options.assetDimensions.width > 0 || options.assetDimensions.height > 0)) {
    return computeTokenSizeInCells(
      {
        width: options.assetDimensions.width * sx,
        height: options.assetDimensions.height * sy
      },
      gridSize
    );
  }

  if (entity?.id) {
    const liveFootprint = tokenFootprintRegistry.resolveEntityFootprint(entity.id, entity.scaleX, entity.scaleY);
    if (liveFootprint) {
      return computeTokenSizeInCells(liveFootprint, gridSize);
    }
  }

  if (entity?.assetId) {
    const assetDims = tokenFootprintRegistry.getAssetDimensions(entity.assetId);
    if (assetDims) {
      return computeTokenSizeInCells(
        {
          width: assetDims.width * sx,
          height: assetDims.height * sy
        },
        gridSize
      );
    }
  }

  // Fallback seguro si el asset todavía no ha cargado ni tiene dimensiones en caché
  return 1;
}

/**
 * Devuelve el desplazamiento (en píxeles del mundo) respecto a un cruce de cuadrícula
 * para centrar un token según su tamaño real en casillas o su huella en píxeles del mundo:
 * - Tamaños pares (2×2, 4×4…): `0` → el centro cae en una intersección de líneas.
 * - Tamaños impares o menores que 1 (0,5×0,5, 1×1, 3×3…): `gridSize / 2` → centro de casilla.
 */
export function getTokenGridSnapOffset(
  sizeOrFootprint: number | FootprintDimensions | null | undefined,
  gridSize: number
): number {
  if (gridSize <= 0) return 0;
  const halfGrid = gridSize / 2;
  if (sizeOrFootprint === null || sizeOrFootprint === undefined) {
    return halfGrid;
  }

  let sizeInCells: number;
  if (typeof sizeOrFootprint === 'number') {
    if (!Number.isFinite(sizeOrFootprint)) return halfGrid;
    sizeInCells = Math.round(Math.abs(sizeOrFootprint));
  } else {
    sizeInCells = computeTokenSizeInCells(sizeOrFootprint, gridSize);
  }

  if (sizeInCells >= 2 && sizeInCells % 2 === 0) {
    return 0;
  }
  return halfGrid;
}

/**
 * Ajusta el centro de un token (u otra entidad con ajuste a cuadrícula) respetando
 * el desplazamiento de su tamaño real en casillas: intersección para tokens pares,
 * centro de casilla para impares.
 */
export function snapEntityCenterToGrid(
  pos: Point2D,
  entity: TokenSnapEntityRef | null | undefined,
  gridSize: number,
  options?: TokenSnapSizeOptions
): Point2D {
  if (gridSize <= 0) return pos;
  const isNonToken = Boolean(entity && entity.type !== undefined && entity.type !== 'token');
  const sizeInCells = isNonToken ? 1 : resolveTokenSizeInCells(entity, gridSize, options);
  const offset = getTokenGridSnapOffset(sizeInCells, gridSize);
  const snapped = snapPointToGrid({ x: pos.x - offset, y: pos.y - offset }, gridSize);
  return {
    x: snapped.x + offset,
    y: snapped.y + offset
  };
}

/**
 * Calcula la posición destino de un token al moverlo con teclas de flecha:
 * - Con `shouldSnap`: alinea primero el token a su posición de cuadrícula correcta
 *   (cruce para tokens pares 2×2/4×4…, centro de casilla para impares 1×1/3×3…) y suma 1 casilla.
 * - Sin `shouldSnap` (Alt o snap desactivado): desplaza un cuarto de casilla.
 */
export function computeTokenArrowStep(
  token: TokenSnapEntityRef & { x: number; y: number },
  dx: number,
  dy: number,
  gridSize: number,
  shouldSnap: boolean,
  options?: TokenSnapSizeOptions
): Point2D {
  const safeGrid = gridSize > 0 ? gridSize : 70;
  if (shouldSnap) {
    const base = snapEntityCenterToGrid({ x: token.x, y: token.y }, token, safeGrid, options);
    return {
      x: base.x + dx * safeGrid,
      y: base.y + dy * safeGrid
    };
  }
  const quarterGrid = safeGrid / 4;
  return {
    x: token.x + dx * quarterGrid,
    y: token.y + dy * quarterGrid
  };
}

/**
 * Ajusta un punto a la intersección o punto medio de casilla más cercano (pasos de gridSize / 2),
 * con respecto a un origen opcional (ej: la posición del mapa).
 */
export function snapPointToGridOrMidpoint(
  pos: Point2D,
  gridSize: number,
  origin: Point2D = { x: 0, y: 0 }
): Point2D {
  if (gridSize <= 0) return pos;
  const step = gridSize / 2;
  const relX = pos.x - origin.x;
  const relY = pos.y - origin.y;
  return {
    x: origin.x + Math.round(relX / step) * step,
    y: origin.y + Math.round(relY / step) * step
  };
}

/**
 * Transforma un punto local de una entidad (ej: pared de mapa) a coordenadas globales del mundo
 */
export function localToWorld(
  localPoint: Point2D,
  entityPos: Point2D,
  rotation: number,
  scaleX: number,
  scaleY: number
): Point2D {
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);

  const scaledX = localPoint.x * scaleX;
  const scaledY = localPoint.y * scaleY;

  const rotatedX = scaledX * cos - scaledY * sin;
  const rotatedY = scaledX * sin + scaledY * cos;

  return {
    x: entityPos.x + rotatedX,
    y: entityPos.y + rotatedY
  };
}

/**
 * Transforma un punto de coordenadas globales del mundo a coordenadas locales de una entidad/mapa
 */
export function worldToLocal(
  worldPoint: Point2D,
  entityPos: Point2D,
  rotation: number,
  scaleX: number,
  scaleY: number
): Point2D {
  const dx = worldPoint.x - entityPos.x;
  const dy = worldPoint.y - entityPos.y;

  const cos = Math.cos(-rotation);
  const sin = Math.sin(-rotation);

  const unrotatedX = dx * cos - dy * sin;
  const unrotatedY = dx * sin + dy * cos;

  return {
    x: scaleX !== 0 ? unrotatedX / scaleX : unrotatedX,
    y: scaleY !== 0 ? unrotatedY / scaleY : unrotatedY
  };
}
