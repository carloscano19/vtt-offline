import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>();
  const { createStore } = await import('zustand/vanilla');
  const createImpl = (createState: any) => {
    const api = createStore(createState);
    const useBoundStore: any = (selector?: any) => (selector ? selector(api.getState()) : api.getState());
    Object.assign(useBoundStore, api);
    return useBoundStore;
  };
  return {
    ...actual,
    create: (createState?: any) => (createState ? createImpl(createState) : createImpl)
  };
});

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  isRoofHiddenForEntities,
  mergeRevealedWithAlwaysVisibleRoofs,
  normalizeRoofPlayerVisibility
} from '../src/pixi/layers/RoofsLayer';
import { FogLayer } from '../src/pixi/layers/FogLayer';
import { normalizeGameState } from '../src/modules/persistence/normalizer';
import { useGameStore } from '../src/stores/useGameStore';
import { PartyStatusHud } from '../src/ui/players/PartyStatusHud';
import { db } from '../src/db/dexie';
import {
  buildPlayerCharacterTemplateFromEntity,
  createTokenEntityFromPlayerTemplate,
  listPlayerCharacters,
  savePlayerCharacterTemplate,
  setPlayerCharactersSupabaseOverrideForTest
} from '../src/modules/party/playerCharactersService';
import { authManager } from '../src/modules/auth/authManager';
import type { Entity } from '../src/types/entity';
import type { ExploredMultiPolygon } from '../src/types/game';

function isPointInRing(x: number, y: number, ring: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isPointInMulti(x: number, y: number, multi: ExploredMultiPolygon): boolean {
  for (const poly of multi) {
    if (!poly[0] || !isPointInRing(x, y, poly[0])) continue;
    let inHole = false;
    for (let h = 1; h < poly.length; h++) {
      if (isPointInRing(x, y, poly[h])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

function makeHouseMap(playerVisibility: 'global' | 'revealed' | 'revealed_always' | 'revealed_fog' | 'always_covered'): Entity {
  return {
    id: 'map-house',
    type: 'map',
    name: 'Aldea',
    assetId: 'asset-map-house',
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 0,
    visibleToPlayers: true,
    mapData: {
      gridWidth: 12,
      gridHeight: 8,
      pixelsPerGrid: 100,
      walls: [
        { p1: { x: 400, y: 200 }, p2: { x: 700, y: 200 } },
        { p1: { x: 700, y: 200 }, p2: { x: 700, y: 500 } },
        { p1: { x: 700, y: 500 }, p2: { x: 400, y: 500 } },
        { p1: { x: 400, y: 500 }, p2: { x: 400, y: 200 } }
      ],
      portals: [],
      lights: [],
      roofs: [
        {
          id: 'roof-1',
          name: 'Taberna',
          contour: [
            { x: 400, y: 200 },
            { x: 700, y: 200 },
            { x: 700, y: 500 },
            { x: 400, y: 500 }
          ],
          imageAssetId: 'asset-roof-1',
          playerVisibility
        }
      ]
    }
  };
}

describe('Mejoras: modos de tejados por casa, PartyStatusHud horizontal y Personajes del grupo', () => {
  beforeEach(async () => {
    await db.playerCharacters.clear();
    useGameStore.getState().resetGame();
  });

  afterEach(async () => {
    setPlayerCharactersSupabaseOverrideForTest(undefined);
    await db.playerCharacters.clear();
    vi.restoreAllMocks();
  });

  it('1. Migra el valor legado "revealed" a "revealed_fog" en normalizeRoofPlayerVisibility y normalizeGameState', () => {
    expect(normalizeRoofPlayerVisibility({ playerVisibility: 'revealed' })).toBe('revealed_fog');
    expect(normalizeRoofPlayerVisibility({ manualHidden: true })).toBe('revealed_fog');

    const mapLegacy = makeHouseMap('revealed');
    const game = { ...useGameStore.getState().game, entities: [mapLegacy] };
    const normalized = normalizeGameState(game);
    expect(normalized.entities[0].mapData!.roofs![0].playerVisibility).toBe('revealed_fog');
  });

  it('2. "Quitado – interior siempre visible" (revealed_always) quita el tejado y despeja la niebla dentro sin PJ cerca', () => {
    const mapEnt = makeHouseMap('revealed_always');
    const roof = mapEnt.mapData!.roofs![0];

    // Tejado oculto aunque no haya ningún PJ en el tablero
    expect(isRoofHiddenForEntities(mapEnt, roof, [mapEnt], [], 100, 'auto')).toBe(true);

    // La niebla se despeja dentro del contorno [400..700, 200..500] sin PJ cerca
    const effectiveRevealed = mergeRevealedWithAlwaysVisibleRoofs([], [mapEnt], 'auto');
    const fogLayer = new FogLayer(false);
    fogLayer.update(
      {} as any,
      true,
      false,
      [],
      [],
      { x: 0, y: 0, width: 1200, height: 800 },
      100,
      effectiveRevealed,
      false
    );

    expect(isPointInMulti(550, 350, fogLayer.getVisibleRegion())).toBe(true);
    expect(isPointInMulti(100, 100, fogLayer.getVisibleRegion())).toBe(false);
  });

  it('3. "Quitado – interior al entrar o mirar" (revealed_fog) oculta el tejado pero respeta la niebla sin PJ cerca', () => {
    const mapEnt = makeHouseMap('revealed_fog');
    const roof = mapEnt.mapData!.roofs![0];

    expect(isRoofHiddenForEntities(mapEnt, roof, [mapEnt], [], 100, 'auto')).toBe(true);

    const effectiveRevealed = mergeRevealedWithAlwaysVisibleRoofs([], [mapEnt], 'auto');
    expect(effectiveRevealed).toHaveLength(0);

    const fogLayer = new FogLayer(false);
    fogLayer.update(
      {} as any,
      true,
      false,
      [],
      [],
      { x: 0, y: 0, width: 1200, height: 800 },
      100,
      effectiveRevealed,
      false
    );

    // Sin PJ cerca, el interior sigue cubierto por niebla
    expect(isPointInMulti(550, 350, fogLayer.getVisibleRegion())).toBe(false);
  });

  it('4. PartyStatusHud se muestra en fila horizontal y siempre pinta PV, PP 0/0, flechas 0 y monedas 0 cuando faltan', () => {
    useGameStore.setState((s) => ({
      game: {
        ...s.game,
        showPartyStatusToPlayers: true,
        partyStatus: [
          {
            id: 'pj-guerrero',
            name: 'Boromir',
            pvCurrent: 50,
            pvMax: 100
            // Sin ppMax, sin arrows, sin coins
          }
        ]
      }
    }));

    const html = renderToStaticMarkup(React.createElement(PartyStatusHud));
    expect(html).toContain('flex-wrap');
    expect(html).toContain('Boromir');
    expect(html).toContain('PV 50/100');
    expect(html).toContain('PP 0/0');
    expect(html).toContain('🏹 0');
    expect(html).toContain('🪙 0');
  });

  it('5. Colocar un PJ desde plantilla crea una ficha con bando jugador y todos sus valores', async () => {
    setPlayerCharactersSupabaseOverrideForTest(null);

    const boardPj: Entity = {
      id: 'pj-board-1',
      type: 'token',
      name: 'Legolas',
      assetId: 'asset-legolas',
      side: 'jugador',
      x: 200,
      y: 200,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 20,
      visibleToPlayers: true,
      vision: {
        active: true,
        brightRangeInSquares: 8,
        dimRangeInSquares: 4,
        hardness: 0.5,
        shape: 'circle',
        illuminates: true
      },
      dtp: {
        pvCurrent: 64,
        pvMax: 80,
        ppCurrent: 12,
        ppMax: 20,
        arrows: 24,
        coins: 150,
        BO: 65,
        BD: 35,
        BL: 0,
        BM: 0,
        BDM: 0,
        MM: 10,
        INI: 18,
        armor: 'cuero'
      }
    };

    const tpl = buildPlayerCharacterTemplateFromEntity(boardPj);
    const saved = await savePlayerCharacterTemplate(tpl);
    expect(saved.cloudTableMissing).toBe(false);

    const placed = createTokenEntityFromPlayerTemplate(saved.template, { x: 450, y: 350 });
    expect(placed.type).toBe('token');
    expect(placed.side).toBe('jugador');
    expect(placed.name).toBe('Legolas');
    expect(placed.assetId).toBe('asset-legolas');
    expect(placed.x).toBe(450);
    expect(placed.y).toBe(350);
    expect(placed.dtp?.pvCurrent).toBe(64);
    expect(placed.dtp?.pvMax).toBe(80);
    expect(placed.dtp?.ppCurrent).toBe(12);
    expect(placed.dtp?.ppMax).toBe(20);
    expect(placed.dtp?.arrows).toBe(24);
    expect(placed.dtp?.coins).toBe(150);
    expect(placed.vision?.brightRangeInSquares).toBe(8);
    expect(placed.vision?.dimRangeInSquares).toBe(4);
  });

  it('6. Si la tabla vtt.player_characters no existe aún en Supabase, funciona con fallback local y sin errores', async () => {
    const missingTableErr = {
      code: '42P01',
      message: 'relation "vtt.player_characters" does not exist'
    };
    const fakeSupabase = {
      from: () => ({
        select: () => ({
          order: async () => ({ data: null, error: missingTableErr })
        }),
        upsert: async () => ({ error: missingTableErr }),
        delete: () => ({
          eq: async () => ({ error: missingTableErr })
        })
      })
    };
    setPlayerCharactersSupabaseOverrideForTest(fakeSupabase);
    vi.spyOn(authManager, 'getUser').mockReturnValue({ id: 'user-1' } as any);

    const saveRes = await savePlayerCharacterTemplate({
      name: 'Gimli',
      pvCurrent: 95,
      pvMax: 110,
      ppCurrent: 0,
      ppMax: 0,
      arrows: 0,
      coins: 300
    });
    expect(saveRes.cloudTableMissing).toBe(true);

    const listRes = await listPlayerCharacters();
    expect(listRes.cloudTableMissing).toBe(true);
    expect(listRes.templates).toHaveLength(1);
    expect(listRes.templates[0].name).toBe('Gimli');
    expect(listRes.templates[0].coins).toBe(300);
  });
});
