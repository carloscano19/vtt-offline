import type { Entity } from '../../types/entity';
import type { CameraState } from '../../types/game';

export interface WorldBoundsRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Calcula los límites envolventes EXACTOS de los mapas actualmente colocados en el tablero
 * (sin márgenes sobrantes ni rectángulos fijos obsoletos).
 * Devuelve `null` si no hay ningún mapa en el tablero.
 */
export function computeActiveMapBounds(entities: readonly Entity[]): WorldBoundsRect | null {
  const allMaps = entities.filter((e) => e.type === 'map');
  if (allMaps.length === 0) return null;

  const playerVisibleMaps = allMaps.filter((e) => e.visibleToPlayers !== false);
  const targetMaps = playerVisibleMaps.length > 0 ? playerVisibleMaps : allMaps;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const m of targetMaps) {
    const sx = Math.abs(Number.isFinite(m.scaleX) && m.scaleX !== 0 ? m.scaleX : 1);
    const sy = Math.abs(Number.isFinite(m.scaleY) && m.scaleY !== 0 ? m.scaleY : 1);
    const baseW =
      m.mapData && m.mapData.gridWidth > 0 && m.mapData.pixelsPerGrid > 0
        ? m.mapData.gridWidth * m.mapData.pixelsPerGrid
        : 700;
    const baseH =
      m.mapData && m.mapData.gridHeight > 0 && m.mapData.pixelsPerGrid > 0
        ? m.mapData.gridHeight * m.mapData.pixelsPerGrid
        : 700;
    const w = baseW * sx;
    const h = baseH * sy;
    const x0 = Number.isFinite(m.x) ? m.x : 0;
    const y0 = Number.isFinite(m.y) ? m.y : 0;

    if (x0 < minX) minX = x0;
    if (y0 < minY) minY = y0;
    if (x0 + w > maxX) maxX = x0 + w;
    if (y0 + h > maxY) maxY = y0 + h;
  }

  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(maxY) ||
    maxX <= minX ||
    maxY <= minY
  ) {
    return null;
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY
  };
}

/**
 * Calcula los límites visibles actuales de la cámara en coordenadas del mundo
 * (usado como respaldo de niebla si no hay ningún mapa en el tablero).
 */
export function computeViewportWorldBounds(
  camera: CameraState,
  viewportWidth: number,
  viewportHeight: number
): WorldBoundsRect {
  const zoom = Math.max(0.05, Number.isFinite(camera?.zoom) ? camera.zoom : 1);
  const w = Math.max(100, (viewportWidth > 0 ? viewportWidth : 1920) / zoom);
  const h = Math.max(100, (viewportHeight > 0 ? viewportHeight : 1080) / zoom);
  const x = (Number.isFinite(camera?.x) ? camera.x : 0) - w / 2;
  const y = (Number.isFinite(camera?.y) ? camera.y : 0) - h / 2;
  return { x, y, width: w, height: h };
}
