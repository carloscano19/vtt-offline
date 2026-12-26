import { beforeEach, describe, expect, it } from 'vitest';
import type { Entity } from '../src/types/entity';
import {
  computeTokenArrowStep,
  computeTokenSizeInCells,
  getTokenGridSnapOffset,
  resolveTokenSizeInCells,
  snapEntityCenterToGrid
} from '../src/pixi/utils/coordinates';
import { tokenFootprintRegistry } from '../src/pixi/utils/tokenFootprintRegistry';
import {
  computeGroupArrowStep,
  computeGroupDragPositions
} from '../src/modules/selection/groupSelection';
import { createTokenEntityFromPlayerTemplate } from '../src/modules/party/playerCharactersService';
import type { PlayerCharacterTemplate } from '../src/types/party';

const G = 70;

/**
 * Crea un token con escala realista: `scale = (cells * gridSize) / max(assetW, assetH)`
 * y opcionalmente registra su huella renderizada (como hace TokensLayer) o sus dimensiones de asset.
 */
function makeRealisticToken(params: {
  id: string;
  x: number;
  y: number;
  cells: number;
  assetW?: number;
  assetH?: number;
  assetId?: string;
  gridSize?: number;
  registerMode?: 'entity' | 'asset' | 'none';
  flipX?: boolean;
}): Entity {
  const gridSize = params.gridSize ?? G;
  const assetW = params.assetW ?? 512;
  const assetH = params.assetH ?? 512;
  const maxDim = Math.max(assetW, assetH);
  const absScale = (params.cells * gridSize) / maxDim;
  const scaleX = params.flipX ? -absScale : absScale;
  const scaleY = absScale;
  const assetId = params.assetId ?? `asset_${params.id}`;

  const mode = params.registerMode ?? 'entity';
  if (mode === 'entity') {
    tokenFootprintRegistry.setEntityFootprint(params.id, {
      width: assetW * absScale,
      height: assetH * absScale,
      baseWidth: assetW,
      baseHeight: assetH,
      scaleX,
      scaleY
    });
    tokenFootprintRegistry.setAssetDimensions(assetId, assetW, assetH);
  } else if (mode === 'asset') {
    tokenFootprintRegistry.setAssetDimensions(assetId, assetW, assetH);
  }

  return {
    id: params.id,
    type: 'token',
    name: params.id,
    assetId,
    x: params.x,
    y: params.y,
    scaleX,
    scaleY,
    rotation: 0,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    side: 'enemigo'
  };
}

describe('Ajuste a cuadrícula basado en huella real en casillas (tokens pares en cruce, impares en centro)', () => {
  beforeEach(() => {
    tokenFootprintRegistry.clear();
  });

  it('getTokenGridSnapOffset acepta tamaño en casillas o huella en píxeles (0.5, 1, 2, 3, 4)', () => {
    // Por tamaño en casillas
    expect(getTokenGridSnapOffset(0.5, G)).toBe(35);
    expect(getTokenGridSnapOffset(1, G)).toBe(35);
    expect(getTokenGridSnapOffset(2, G)).toBe(0);
    expect(getTokenGridSnapOffset(3, G)).toBe(35);
    expect(getTokenGridSnapOffset(4, G)).toBe(0);

    // Por huella en píxeles del mundo
    expect(getTokenGridSnapOffset({ width: 35, height: 35 }, G)).toBe(35);
    expect(getTokenGridSnapOffset({ width: 70, height: 70 }, G)).toBe(35);
    expect(getTokenGridSnapOffset({ width: 140, height: 140 }, G)).toBe(0);
    expect(getTokenGridSnapOffset({ width: 210, height: 210 }, G)).toBe(35);
    expect(getTokenGridSnapOffset({ width: 280, height: 280 }, G)).toBe(0);

    // Fallback seguro si no hay dato
    expect(getTokenGridSnapOffset(null, G)).toBe(35);
    expect(getTokenGridSnapOffset(undefined, G)).toBe(35);
  });

  it('snapEntityCenterToGrid con escalas realistas (imagen 512×512 y 1024×1024) para 1×1, 2×2, 3×3 y 4×4', () => {
    // 1×1 con 512 px -> scale ≈ 0.1367 -> centro de casilla (105, 105)
    const tok1 = makeRealisticToken({ id: 'tok1', x: 82, y: 120, cells: 1, assetW: 512, assetH: 512 });
    expect(tok1.scaleX).toBeCloseTo(70 / 512, 6);
    expect(resolveTokenSizeInCells(tok1, G)).toBe(1);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, tok1, G)).toEqual({ x: 105, y: 105 });

    // 2×2 con 512 px -> scale ≈ 0.2734 -> cruce de casillas (70, 140)
    const tok2 = makeRealisticToken({ id: 'tok2', x: 82, y: 120, cells: 2, assetW: 512, assetH: 512 });
    expect(tok2.scaleX).toBeCloseTo(140 / 512, 6);
    expect(resolveTokenSizeInCells(tok2, G)).toBe(2);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, tok2, G)).toEqual({ x: 70, y: 140 });

    // 3×3 con 1024 px -> scale ≈ 0.2051 -> centro de casilla (105, 105)
    const tok3 = makeRealisticToken({ id: 'tok3', x: 82, y: 120, cells: 3, assetW: 1024, assetH: 1024 });
    expect(resolveTokenSizeInCells(tok3, G)).toBe(3);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, tok3, G)).toEqual({ x: 105, y: 105 });

    // 4×4 con 1024 px -> scale ≈ 0.2734 -> cruce de casillas (70, 140)
    const tok4 = makeRealisticToken({ id: 'tok4', x: 82, y: 120, cells: 4, assetW: 1024, assetH: 1024 });
    expect(resolveTokenSizeInCells(tok4, G)).toBe(4);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, tok4, G)).toEqual({ x: 70, y: 140 });

    // Token 2×2 espejado (scaleX negativo) sigue cayendo en cruce
    const tok2Flip = makeRealisticToken({
      id: 'tok2_flip',
      x: 82,
      y: 120,
      cells: 2,
      assetW: 512,
      assetH: 512,
      flipX: true
    });
    expect(resolveTokenSizeInCells(tok2Flip, G)).toBe(2);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, tok2Flip, G)).toEqual({ x: 70, y: 140 });
  });

  it('misma ficha visual (2×2) en dos tamaños de imagen distintos (256 px vs 1024 px) ajusta exactamente al mismo cruce', () => {
    const tokSmallImg = makeRealisticToken({
      id: 'ogro_256',
      x: 82,
      y: 120,
      cells: 2,
      assetW: 256,
      assetH: 256
    });
    const tokLargeImg = makeRealisticToken({
      id: 'ogro_1024',
      x: 82,
      y: 120,
      cells: 2,
      assetW: 1024,
      assetH: 1024
    });

    // Sus scaleX son 4 veces distintas, pero su huella visual es idéntica (140×140 px = 2×2 casillas)
    expect(tokSmallImg.scaleX).toBeCloseTo(tokLargeImg.scaleX * 4, 6);
    expect(resolveTokenSizeInCells(tokSmallImg, G)).toBe(2);
    expect(resolveTokenSizeInCells(tokLargeImg, G)).toBe(2);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, tokSmallImg, G)).toEqual({ x: 70, y: 140 });
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, tokLargeImg, G)).toEqual({ x: 70, y: 140 });
  });

  it('resuelve también solo desde caché de dimensiones de asset (antes de renderizar sprite) y usa fallback 1 casilla si no ha cargado', () => {
    // Asset conocido en caché pero entidad todavía sin sprite renderizado
    const tokAssetOnly = makeRealisticToken({
      id: 'dragon_pending_sprite',
      x: 82,
      y: 120,
      cells: 4,
      assetW: 1024,
      assetH: 768,
      registerMode: 'asset'
    });
    expect(resolveTokenSizeInCells(tokAssetOnly, G)).toBe(4);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, tokAssetOnly, G)).toEqual({ x: 70, y: 140 });

    // Sin caché de entidad ni de asset (asset aún no cargado) -> fallback seguro de 1 casilla (centro)
    const tokUnloaded = makeRealisticToken({
      id: 'unloaded_token',
      x: 82,
      y: 120,
      cells: 2,
      assetW: 512,
      assetH: 512,
      registerMode: 'none'
    });
    expect(resolveTokenSizeInCells(tokUnloaded, G)).toBe(1);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, tokUnloaded, G)).toEqual({ x: 105, y: 105 });
  });

  it('si un token cambia de escala antes del próximo render de TokensLayer, recalcula su huella al vuelo con baseWidth/baseHeight', () => {
    const tok = makeRealisticToken({
      id: 'resizable_tok',
      x: 82,
      y: 120,
      cells: 1,
      assetW: 512,
      assetH: 512,
      registerMode: 'entity'
    });
    expect(resolveTokenSizeInCells(tok, G)).toBe(1);

    // El usuario escala el token a 2×2 con el gizmo antes del siguiente frame
    const scaledTo2x2: Entity = {
      ...tok,
      scaleX: (2 * G) / 512,
      scaleY: (2 * G) / 512
    };
    expect(resolveTokenSizeInCells(scaledTo2x2, G)).toBe(2);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, scaledTo2x2, G)).toEqual({ x: 70, y: 140 });
  });

  it('computeGroupDragPositions ajusta un grupo con un token 1×1 (512 px) y uno 2×2 (1024 px) manteniendo la formación', () => {
    const tok1x1 = makeRealisticToken({ id: 't1', x: 35, y: 35, cells: 1, assetW: 512, assetH: 512 });
    const tok2x2 = makeRealisticToken({ id: 't2', x: 140, y: 70, cells: 2, assetW: 1024, assetH: 1024 });

    const initial = [
      { id: 't1', x: tok1x1.x, y: tok1x1.y, type: 'token' as const },
      { id: 't2', x: tok2x2.x, y: tok2x2.y, type: 'token' as const }
    ];

    const snapped = computeGroupDragPositions(initial, 't1', 74, 68, {
      applySnap: true,
      snapToGrid: true,
      gridSize: G,
      altKey: false,
      wallsBlockMovement: false,
      allEntities: [tok1x1, tok2x2]
    });

    expect(snapped).toEqual([
      { id: 't1', x: 105, y: 105 },
      { id: 't2', x: 210, y: 140 }
    ]);

    // Con Alt pulsado, no hay ajuste a cuadrícula
    const free = computeGroupDragPositions(initial, 't1', 74, 68, {
      applySnap: true,
      snapToGrid: true,
      gridSize: G,
      altKey: true,
      wallsBlockMovement: false,
      allEntities: [tok1x1, tok2x2]
    });
    expect(free).toEqual([
      { id: 't1', x: 109, y: 103 },
      { id: 't2', x: 214, y: 138 }
    ]);
  });

  it('computeGroupArrowStep mueve 1×1 (512 px) de centro a centro y 2×2 (1024 px) de cruce a cruce', () => {
    const tok1x1 = makeRealisticToken({ id: 't1', x: 35, y: 35, cells: 1, assetW: 512, assetH: 512 });
    const tok2x2 = makeRealisticToken({ id: 't2', x: 140, y: 70, cells: 2, assetW: 1024, assetH: 1024 });

    const moved = computeGroupArrowStep(
      [tok1x1, tok2x2],
      1,
      0,
      { visible: true, size: G, color: '#ffffff', opacity: 0.3, snapToGrid: true },
      [tok1x1, tok2x2],
      false
    );

    expect(moved).toEqual([
      { id: 't1', x: 105, y: 35 },
      { id: 't2', x: 210, y: 70 }
    ]);
  });

  it('computeTokenArrowStep (un solo token con imagen 512/1024 px): 2×2 y 4×4 en cruce, 1×1 y 3×3 en centro, Alt libre', () => {
    const tok2x2 = makeRealisticToken({ id: 'big2', x: 140, y: 70, cells: 2, assetW: 512, assetH: 512 });
    expect(computeTokenArrowStep(tok2x2, 1, 0, G, true)).toEqual({ x: 210, y: 70 });
    expect(computeTokenArrowStep(tok2x2, 0, 1, G, true)).toEqual({ x: 140, y: 140 });

    const tok4x4 = makeRealisticToken({ id: 'big4', x: 140, y: 140, cells: 4, assetW: 1024, assetH: 1024 });
    expect(computeTokenArrowStep(tok4x4, 1, 0, G, true)).toEqual({ x: 210, y: 140 });

    const tok1x1 = makeRealisticToken({ id: 'small1', x: 35, y: 35, cells: 1, assetW: 512, assetH: 512 });
    expect(computeTokenArrowStep(tok1x1, 1, 0, G, true)).toEqual({ x: 105, y: 35 });

    const tok3x3 = makeRealisticToken({ id: 'big3', x: 105, y: 105, cells: 3, assetW: 512, assetH: 512 });
    expect(computeTokenArrowStep(tok3x3, 1, 0, G, true)).toEqual({ x: 175, y: 105 });

    // Con Alt (shouldSnap = false) -> paso libre de 1/4 de casilla
    expect(computeTokenArrowStep(tok2x2, 1, 0, G, false)).toEqual({ x: 157.5, y: 70 });
    expect(computeTokenArrowStep(tok1x1, 0, -1, G, false)).toEqual({ x: 35, y: 17.5 });
  });

  it('colocación de plantilla de PJ 2×2 (imagen 512 px) ajusta al cruce y registra dimensiones del asset', () => {
    const tpl: PlayerCharacterTemplate = {
      id: 'pj_ogro',
      name: 'Ogro aliado',
      assetId: 'asset_ogro_512',
      sizeInCells: 2,
      pvCurrent: 40,
      pvMax: 40,
      ppCurrent: 0,
      ppMax: 0,
      arrows: 0,
      coins: 0,
      createdAt: 1,
      updatedAt: 1
    };

    const placed = createTokenEntityFromPlayerTemplate(tpl, { x: 82, y: 120 }, {
      gridSize: G,
      assetDimensions: { width: 512, height: 512 },
      snapToGridCellCenter: true
    });

    expect(placed.scaleX).toBeCloseTo((2 * G) / 512, 6);
    expect(placed.x).toBe(70);
    expect(placed.y).toBe(140);
    expect(computeTokenSizeInCells({ width: 512 * placed.scaleX, height: 512 * placed.scaleY }, G)).toBe(2);
    // Y al moverlo luego con flechas, sigue en cruce usando la caché de dimensiones del asset
    expect(computeTokenArrowStep(placed, 1, 0, G, true)).toEqual({ x: 140, y: 140 });
  });
});
