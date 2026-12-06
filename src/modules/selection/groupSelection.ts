import { Entity, Point2D, getDefaultSnapToGrid } from '../../types/entity';
import { GridConfig } from '../../types/game';
import { snapPointToGrid } from '../../pixi/utils/coordinates';
import { isMovementBlockedByWall } from '../walls/wallManager';

export interface GroupEntityInitial {
  id: string;
  x: number;
  y: number;
  type: Entity['type'];
}

/**
 * Devuelve los IDs de las entidades cuyo centro cae dentro del rectángulo de selección [start, end].
 * Los mapas, las paredes y las entidades bloqueadas nunca entran en la selección por caja.
 */
export function selectEntitiesInMarquee(
  entities: Entity[],
  start: Point2D,
  end: Point2D
): string[] {
  const minX = Math.min(start.x, end.x);
  const maxX = Math.max(start.x, end.x);
  const minY = Math.min(start.y, end.y);
  const maxY = Math.max(start.y, end.y);

  const selected: string[] = [];
  for (const ent of entities) {
    if (ent.locked) continue;
    if (ent.type === 'map' || ent.type === 'wall') continue;
    if (ent.x >= minX && ent.x <= maxX && ent.y >= minY && ent.y <= maxY) {
      selected.push(ent.id);
    }
  }
  return selected;
}

/**
 * Calcula las posiciones de un grupo durante o al finalizar un arrastre manteniendo
 * exactamente la formación relativa de todas las entidades respecto al líder.
 */
export function computeGroupDragPositions(
  groupInitial: GroupEntityInitial[],
  leaderId: string,
  dx: number,
  dy: number,
  options: {
    applySnap: boolean;
    snapToGrid: boolean;
    gridSize: number;
    altKey: boolean;
    wallsBlockMovement: boolean;
    allEntities: Entity[];
  }
): Array<{ id: string; x: number; y: number }> {
  const leaderInit = groupInitial.find((g) => g.id === leaderId) || groupInitial[0];
  if (!leaderInit) return [];

  let effDx = dx;
  let effDy = dy;

  if (options.applySnap && options.snapToGrid && !options.altKey && options.gridSize > 0) {
    const leaderEntity = options.allEntities.find((e) => e.id === leaderInit.id);
    const shouldSnap = leaderEntity ? getDefaultSnapToGrid(leaderEntity) : true;
    if (shouldSnap) {
      const halfGrid = options.gridSize / 2;
      const rawX = leaderInit.x + dx;
      const rawY = leaderInit.y + dy;
      const snapped = snapPointToGrid({ x: rawX - halfGrid, y: rawY - halfGrid }, options.gridSize);
      const finalLeaderX = snapped.x + halfGrid;
      const finalLeaderY = snapped.y + halfGrid;
      effDx = finalLeaderX - leaderInit.x;
      effDy = finalLeaderY - leaderInit.y;
    }
  }

  return groupInitial.map((item) => {
    let targetX = item.x + effDx;
    let targetY = item.y + effDy;

    if (options.applySnap && options.wallsBlockMovement && item.type === 'token') {
      if (isMovementBlockedByWall({ x: item.x, y: item.y }, { x: targetX, y: targetY }, options.allEntities)) {
        targetX = item.x;
        targetY = item.y;
      }
    }

    return { id: item.id, x: targetX, y: targetY };
  });
}

/**
 * Calcula un paso con teclas de flecha para un grupo de entidades seleccionadas no bloqueadas,
 * preservando su formación relativa.
 */
export function computeGroupArrowStep(
  selectedEntities: Entity[],
  dxSteps: number,
  dySteps: number,
  grid: GridConfig,
  allEntities: Entity[],
  altKey: boolean
): Array<{ id: string; x: number; y: number }> {
  const movable = selectedEntities.filter(
    (ent) => !ent.locked && ent.type !== 'wall' && ent.type !== 'map'
  );
  if (movable.length === 0) return [];

  const leader = movable[0];
  const gridSize = grid.size > 0 ? grid.size : 70;
  const shouldSnap = grid.snapToGrid && getDefaultSnapToGrid(leader) && !altKey;

  let effDx = 0;
  let effDy = 0;
  if (shouldSnap) {
    const currCellX = Math.floor(leader.x / gridSize) * gridSize + gridSize / 2;
    const currCellY = Math.floor(leader.y / gridSize) * gridSize + gridSize / 2;
    effDx = currCellX + dxSteps * gridSize - leader.x;
    effDy = currCellY + dySteps * gridSize - leader.y;
  } else {
    const quarterGrid = gridSize / 4;
    effDx = dxSteps * quarterGrid;
    effDy = dySteps * quarterGrid;
  }

  const wallsBlock = Boolean(grid.wallsBlockMovement);
  const results: Array<{ id: string; x: number; y: number }> = [];

  for (const ent of movable) {
    const targetX = ent.x + effDx;
    const targetY = ent.y + effDy;
    if (wallsBlock && ent.type === 'token') {
      if (isMovementBlockedByWall({ x: ent.x, y: ent.y }, { x: targetX, y: targetY }, allEntities)) {
        continue;
      }
    }
    results.push({ id: ent.id, x: targetX, y: targetY });
  }

  return results;
}
