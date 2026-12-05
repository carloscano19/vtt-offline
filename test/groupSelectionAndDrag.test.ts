import { describe, it, expect, beforeEach } from 'vitest';
import {
  selectEntitiesInMarquee,
  computeGroupDragPositions,
  computeGroupArrowStep
} from '../src/modules/selection/groupSelection';
import { useGameStore } from '../src/stores/useGameStore';
import { syncChannel } from '../src/modules/sync/syncChannel';
import { Entity } from '../src/types/entity';

function makeEntity(overrides: Partial<Entity> & { id: string }): Entity {
  return {
    type: 'token',
    side: 'jugador',
    name: overrides.id,
    x: 105,
    y: 105,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    locked: false,
    visibleToPlayers: true,
    ...overrides
  };
}

describe('Bloque 5 — Selección múltiple y movimiento en grupo', () => {
  beforeEach(() => {
    useGameStore.getState().resetGame();
  });

  it('1. selectEntitiesInMarquee selecciona tokens/objetos dentro de la caja y excluye mapas, paredes y bloqueados', () => {
    const entities: Entity[] = [
      makeEntity({ id: 'tok_1', type: 'token', x: 100, y: 100, locked: false }),
      makeEntity({ id: 'tok_2', type: 'token', x: 200, y: 180, locked: false }),
      makeEntity({ id: 'obj_1', type: 'object', x: 150, y: 150, locked: false }),
      makeEntity({ id: 'tok_locked', type: 'token', x: 120, y: 120, locked: true }),
      makeEntity({ id: 'map_1', type: 'map', x: 100, y: 100, locked: false }),
      makeEntity({ id: 'wall_1', type: 'wall', x: 140, y: 140, locked: false }),
      makeEntity({ id: 'tok_outside', type: 'token', x: 500, y: 500, locked: false })
    ];

    // Funciona aunque el usuario arrastre de abajo-derecha hacia arriba-izquierda
    const selected = selectEntitiesInMarquee(entities, { x: 250, y: 250 }, { x: 50, y: 50 });
    expect(selected).toEqual(['tok_1', 'tok_2', 'obj_1']);
    expect(selected).not.toContain('tok_locked');
    expect(selected).not.toContain('map_1');
    expect(selected).not.toContain('wall_1');
    expect(selected).not.toContain('tok_outside');
  });

  it('2. computeGroupDragPositions mantiene exactamente la formación relativa al arrastrar y hacer snap', () => {
    const t1 = makeEntity({ id: 't1', x: 35, y: 35 }); // centro celda (0, 0) en grid 70
    const t2 = makeEntity({ id: 't2', x: 105, y: 35 }); // 1 casilla a la derecha (+70, 0)
    const t3 = makeEntity({ id: 't3', x: 35, y: 175 }); // 2 casillas abajo (0, +140)
    const all = [t1, t2, t3];

    const initial = all.map((e) => ({ id: e.id, x: e.x, y: e.y, type: e.type }));

    // Durante arrastre libre (+80, +60) sin snap todavía
    const mid = computeGroupDragPositions(initial, 't1', 80, 60, {
      applySnap: false,
      snapToGrid: true,
      gridSize: 70,
      altKey: false,
      wallsBlockMovement: false,
      allEntities: all
    });
    expect(mid[1].x - mid[0].x).toBe(70);
    expect(mid[1].y - mid[0].y).toBe(0);
    expect(mid[2].x - mid[0].x).toBe(0);
    expect(mid[2].y - mid[0].y).toBe(140);

    // Al soltar con snap: t1 salta de (35+80=115, 35+60=95) al centro de celda (105, 105) -> delta (+70, +70)
    const final = computeGroupDragPositions(initial, 't1', 80, 60, {
      applySnap: true,
      snapToGrid: true,
      gridSize: 70,
      altKey: false,
      wallsBlockMovement: false,
      allEntities: all
    });

    expect(final[0]).toEqual({ id: 't1', x: 105, y: 105 });
    expect(final[1]).toEqual({ id: 't2', x: 175, y: 105 });
    expect(final[2]).toEqual({ id: 't3', x: 105, y: 245 });
  });

  it('3. Un solo paso de Deshacer (undo) revierte el movimiento de todo el grupo tras arrastre', () => {
    const store = useGameStore.getState();
    const t1 = makeEntity({ id: 'g1', x: 35, y: 35 });
    const t2 = makeEntity({ id: 'g2', x: 105, y: 35 });
    const t3 = makeEntity({ id: 'g3', x: 175, y: 35 });
    store.addEntity(t1);
    store.addEntity(t2);
    store.addEntity(t3);

    const historyBeforeDrag = useGameStore.getState().game.entities;
    const pastLenBefore = useGameStore.getState().past.length;

    // Simular varios frames intermedios durante el arrastre (recordHistory = false)
    useGameStore.getState().updateEntitiesBatch(
      [
        { id: 'g1', partial: { x: 60, y: 80 } },
        { id: 'g2', partial: { x: 130, y: 80 } },
        { id: 'g3', partial: { x: 200, y: 80 } }
      ],
      false
    );
    expect(useGameStore.getState().past.length).toBe(pastLenBefore);

    // Al soltar: 1 único snapshot con historyBeforeDrag
    useGameStore.getState().updateEntitiesBatch(
      [
        { id: 'g1', partial: { x: 105, y: 105 } },
        { id: 'g2', partial: { x: 175, y: 105 } },
        { id: 'g3', partial: { x: 245, y: 105 } }
      ],
      true,
      historyBeforeDrag
    );

    expect(useGameStore.getState().past.length).toBe(pastLenBefore + 1);
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'g1')?.x).toBe(105);
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'g3')?.x).toBe(245);

    // 1 solo undo devuelve los 3 tokens exactamente a su posición original
    useGameStore.getState().undo();
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'g1')).toMatchObject({ x: 35, y: 35 });
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'g2')).toMatchObject({ x: 105, y: 35 });
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'g3')).toMatchObject({ x: 175, y: 35 });
  });

  it('4. computeGroupArrowStep mueve todo el grupo con flechas preservando la formación e ignorando bloqueados', () => {
    const t1 = makeEntity({ id: 'a1', x: 35, y: 35, locked: false });
    const t2 = makeEntity({ id: 'a2', x: 105, y: 105, locked: false });
    const tLocked = makeEntity({ id: 'a_lock', x: 175, y: 35, locked: true });
    const grid = useGameStore.getState().game.grid;

    const moved = computeGroupArrowStep([t1, t2, tLocked], 1, 0, grid, [t1, t2, tLocked], false);
    expect(moved).toEqual([
      { id: 'a1', x: 105, y: 35 },
      { id: 'a2', x: 175, y: 105 }
    ]);
  });

  it('5. syncChannel.sendEntitiesPos transmite posiciones de todo el grupo en vivo hacia la tele', async () => {
    const peer = new BroadcastChannel('vtt_offline_sync_channel');
    let received: any = null;
    peer.onmessage = (e) => {
      received = e.data;
    };

    const batch = [
      { id: 't1', x: 140, y: 210 },
      { id: 't2', x: 210, y: 210 }
    ];
    syncChannel.sendEntitiesPos(batch);

    await new Promise((r) => setTimeout(r, 20));
    expect(received).toEqual({
      type: 'ENTITIES_POS_SYNC',
      positions: batch
    });

    // Verificar también el listener onEntitiesPos
    let listenerReceived: any = null;
    const unsub = syncChannel.onEntitiesPos((positions) => {
      listenerReceived = positions;
    });

    peer.postMessage({ type: 'ENTITIES_POS_SYNC', positions: batch });
    await new Promise((r) => setTimeout(r, 20));
    expect(listenerReceived).toEqual(batch);

    unsub();
    peer.close();
  });
});
