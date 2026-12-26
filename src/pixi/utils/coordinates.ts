import { Point2D } from '../../types/entity';
import { CameraState } from '../../types/game';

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

/**
 * Devuelve el desplazamiento (en píxeles del mundo) respecto a un cruce de cuadrícula
 * para centrar un token según su tamaño en casillas (`Math.round(Math.max(|scaleX|, |scaleY|))`):
 * - Tamaños pares (2×2, 4×4…): `0` → el centro cae en una intersección de líneas.
 * - Tamaños impares o menores que 1 (0,5×0,5, 1×1, 3×3…): `gridSize / 2` → centro de casilla.
 */
export function getTokenGridSnapOffset(
  entity: { type?: string; scaleX?: number; scaleY?: number } | null | undefined,
  gridSize: number
): number {
  if (gridSize <= 0) return 0;
  const halfGrid = gridSize / 2;
  if (!entity || (entity.type !== undefined && entity.type !== 'token')) {
    return halfGrid;
  }
  const sx = typeof entity.scaleX === 'number' && Number.isFinite(entity.scaleX) ? Math.abs(entity.scaleX) : 1;
  const sy = typeof entity.scaleY === 'number' && Number.isFinite(entity.scaleY) ? Math.abs(entity.scaleY) : 1;
  const sizeInCells = Math.round(Math.max(sx, sy));
  if (sizeInCells >= 2 && sizeInCells % 2 === 0) {
    return 0;
  }
  return halfGrid;
}

/**
 * Ajusta el centro de un token (u otra entidad con ajuste a cuadrícula) respetando
 * el desplazamiento de su tamaño: intersección para tokens pares, centro de casilla para impares.
 */
export function snapEntityCenterToGrid(
  pos: Point2D,
  entity: { type?: string; scaleX?: number; scaleY?: number } | null | undefined,
  gridSize: number
): Point2D {
  if (gridSize <= 0) return pos;
  const offset = getTokenGridSnapOffset(entity, gridSize);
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
  token: { type?: string; x: number; y: number; scaleX?: number; scaleY?: number },
  dx: number,
  dy: number,
  gridSize: number,
  shouldSnap: boolean
): Point2D {
  const safeGrid = gridSize > 0 ? gridSize : 70;
  if (shouldSnap) {
    const base = snapEntityCenterToGrid({ x: token.x, y: token.y }, token, safeGrid);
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
