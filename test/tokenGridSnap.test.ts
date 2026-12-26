import { describe, expect, it } from 'vitest';
import type { Entity } from '../src/types/entity';
import {
  computeTokenArrowStep,
  getTokenGridSnapOffset,
  snapEntityCenterToGrid
} from '../src/pixi/utils/coordinates';
import {
  computeGroupArrowStep,
  computeGroupDragPositions
} from '../src/modules/selection/groupSelection';

function makeToken(id: string, x: number, y: number, scale: number): Entity {
  return {
    id,
    type: 'token',
    name: id,
    x,
    y,
    scaleX: scale,
    scaleY: scale,
    rotation: 0,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    side: 'enemigo'
  };
}

describe('Ajuste a cuadrícula para tokens pares (cruce) e impares (centro de casilla)', () => {
  const G = 70;

  it('getTokenGridSnapOffset y snapEntityCenterToGrid para tamaños 0.5, 1, 1.5, 2, 3, 4', () => {
    // 0.5 -> redondeo 1 (impar) -> centro de casilla (35)
    expect(getTokenGridSnapOffset({ type: 'token', scaleX: 0.5, scaleY: 0.5 }, G)).toBe(35);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, { type: 'token', scaleX: 0.5, scaleY: 0.5 }, G)).toEqual({
      x: 105,
      y: 105
    });

    // 1 -> impar -> centro de casilla (35)
    expect(getTokenGridSnapOffset({ type: 'token', scaleX: 1, scaleY: 1 }, G)).toBe(35);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, { type: 'token', scaleX: 1, scaleY: 1 }, G)).toEqual({
      x: 105,
      y: 105
    });

    // 1.5 -> redondeo 2 (par) -> intersección (0), sin romper
    expect(getTokenGridSnapOffset({ type: 'token', scaleX: 1.5, scaleY: 1.5 }, G)).toBe(0);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, { type: 'token', scaleX: 1.5, scaleY: 1.5 }, G)).toEqual({
      x: 70,
      y: 140
    });

    // 2 -> par -> cruce de casillas (0)
    expect(getTokenGridSnapOffset({ type: 'token', scaleX: 2, scaleY: 2 }, G)).toBe(0);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, { type: 'token', scaleX: 2, scaleY: 2 }, G)).toEqual({
      x: 70,
      y: 140
    });

    // 3 -> impar -> centro de casilla (35)
    expect(getTokenGridSnapOffset({ type: 'token', scaleX: 3, scaleY: 3 }, G)).toBe(35);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, { type: 'token', scaleX: 3, scaleY: 3 }, G)).toEqual({
      x: 105,
      y: 105
    });

    // 4 -> par -> cruce de casillas (0)
    expect(getTokenGridSnapOffset({ type: 'token', scaleX: 4, scaleY: 4 }, G)).toBe(0);
    expect(snapEntityCenterToGrid({ x: 82, y: 120 }, { type: 'token', scaleX: 4, scaleY: 4 }, G)).toEqual({
      x: 70,
      y: 140
    });

    // Escala negativa (espejado) respeta el valor absoluto
    expect(getTokenGridSnapOffset({ type: 'token', scaleX: -2, scaleY: 2 }, G)).toBe(0);
  });

  it('computeGroupDragPositions ajusta un grupo con un token 1×1 (centro) y uno 2×2 (cruce) manteniendo el desplazamiento relativo', () => {
    const tok1x1 = makeToken('t1', 35, 35, 1); // centro de (0,0)
    const tok2x2 = makeToken('t2', 140, 70, 2); // cruce (2,1)

    const initial = [
      { id: 't1', x: tok1x1.x, y: tok1x1.y, type: 'token' as const },
      { id: 't2', x: tok2x2.x, y: tok2x2.y, type: 'token' as const }
    ];

    // Arrastrar ~1 casilla a la derecha y ~1 abajo (74, 68)
    const snapped = computeGroupDragPositions(initial, 't1', 74, 68, {
      applySnap: true,
      snapToGrid: true,
      gridSize: G,
      altKey: false,
      wallsBlockMovement: false,
      allEntities: [tok1x1, tok2x2]
    });

    // 1×1 cae en centro de (1,1) = (105, 105); 2×2 cae en cruce (3,2) = (210, 140)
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

  it('computeGroupArrowStep mueve 1×1 de centro a centro y 2×2 de cruce a cruce', () => {
    const tok1x1 = makeToken('t1', 35, 35, 1);
    const tok2x2 = makeToken('t2', 140, 70, 2);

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

  it('computeTokenArrowStep (un solo token): 2×2 en cruce + flecha derecha va al cruce siguiente; 1×1 igual que antes; Alt da pasos de 1/4 de casilla', () => {
    const tok2x2 = makeToken('big', 140, 70, 2);
    // 2×2 en cruce (140, 70) + flecha derecha -> cruce siguiente (210, 70)
    expect(computeTokenArrowStep(tok2x2, 1, 0, G, true)).toEqual({ x: 210, y: 70 });
    // 2×2 + flecha abajo -> (140, 140)
    expect(computeTokenArrowStep(tok2x2, 0, 1, G, true)).toEqual({ x: 140, y: 140 });

    // 1×1 en centro (35, 35) + flecha derecha -> centro siguiente (105, 35)
    const tok1x1 = makeToken('small', 35, 35, 1);
    expect(computeTokenArrowStep(tok1x1, 1, 0, G, true)).toEqual({ x: 105, y: 35 });

    // Con Alt (shouldSnap = false) -> paso libre de 1/4 de casilla (70 / 4 = 17.5)
    expect(computeTokenArrowStep(tok2x2, 1, 0, G, false)).toEqual({ x: 157.5, y: 70 });
    expect(computeTokenArrowStep(tok1x1, 0, -1, G, false)).toEqual({ x: 35, y: 17.5 });
  });
});
