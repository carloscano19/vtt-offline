import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../src/db/dexie';
import {
  BESTIARY_TOKEN_MAX_DIM_PX,
  buildBestiaryTokenImagePatch,
  computeScaledTokenDimensions,
  ensureBestiaryMonsterImageAsset,
  getBestiaryAssetTag,
  resolveBestiaryImageUrl
} from '../src/modules/dtp/bestiaryImageAsset';
import { resolveActiveBestiaryMonster } from '../src/ui/master/components/dtp/DtpCalculatorPanel';
import { INITIAL_BESTIARY, type DtpMonster } from '../src/modules/dtp/dtpTables';
import { searchBestiary } from '../src/modules/dtp/bestiaryService';
import { isInternalMetadataTag } from '../src/modules/sync/assetProtection';
import { useGameStore } from '../src/stores/useGameStore';
import { normalizeGameState } from '../src/modules/persistence/normalizer';

describe('Bestiario: importar, optimizar y reutilizar imagen al soltar criatura en el mapa', () => {
  beforeEach(async () => {
    await db.assets.clear();
    useGameStore.getState().setGame(
      normalizeGameState({
        id: 'game_bestiary_img',
        name: 'Test Bestiario Imagen',
        entities: []
      })
    );
  });

  it('1. Resuelve URLs absolutas, sin protocolo, rutas de Supabase Storage y rutas relativas', () => {
    expect(resolveBestiaryImageUrl('https://cdn.example.com/goblin.png')).toBe(
      'https://cdn.example.com/goblin.png'
    );
    expect(resolveBestiaryImageUrl('//cdn.example.com/goblin.png')).toBe(
      'https://cdn.example.com/goblin.png'
    );
    expect(resolveBestiaryImageUrl('data:image/png;base64,AAAA')).toBe(
      'data:image/png;base64,AAAA'
    );
    expect(
      resolveBestiaryImageUrl('/storage/v1/object/public/bestiary/orco.webp', {
        supabaseUrl: 'https://abc.supabase.co/'
      })
    ).toBe('https://abc.supabase.co/storage/v1/object/public/bestiary/orco.webp');
    expect(
      resolveBestiaryImageUrl('images/troll.png', {
        baseHref: 'https://vtt.example.com/app/index.html'
      })
    ).toBe('https://vtt.example.com/app/images/troll.png');
    expect(resolveBestiaryImageUrl('')).toBeNull();
    expect(resolveBestiaryImageUrl(undefined)).toBeNull();
  });

  it('2. Escala dimensiones a un máximo de 512 px por el lado largo sin ampliar imágenes pequeñas', () => {
    expect(BESTIARY_TOKEN_MAX_DIM_PX).toBe(512);
    expect(computeScaledTokenDimensions(2048, 1024)).toEqual({ width: 512, height: 256 });
    expect(computeScaledTokenDimensions(1000, 2000)).toEqual({ width: 256, height: 512 });
    expect(computeScaledTokenDimensions(512, 512)).toEqual({ width: 512, height: 512 });
    expect(computeScaledTokenDimensions(300, 200)).toEqual({ width: 300, height: 200 });
  });

  it('3. Soltar criatura con img descarga, reduce tamaño, guarda en Dexie con tag __bestiary:<id>, encola cloudSync y reutiliza la 2ª vez', async () => {
    const rawBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const reducedBlob = new Blob([new Uint8Array([9, 10, 11])], { type: 'image/webp' });

    const fetchMock = vi.fn(async () => ({
      ok: true,
      blob: async () => new Blob([rawBytes], { type: 'image/png' })
    })) as unknown as typeof fetch;

    const processMock = vi.fn(async () => ({
      blob: reducedBlob,
      width: 512,
      height: 384,
      mimeType: 'image/webp'
    }));

    const enqueueMock = vi.fn();

    const monster = {
      id: 'orco_guerrero',
      name: 'Orco Guerrero',
      img: 'https://roldice.example.com/monsters/orco.png'
    };

    // Primera vez: descarga, reduce y guarda
    const first = await ensureBestiaryMonsterImageAsset(monster, {
      fetchFn: fetchMock,
      processBlob: processMock,
      enqueueCloudUpload: enqueueMock
    });

    expect(first).not.toBeNull();
    expect(first!.reused).toBe(false);
    expect(first!.width).toBe(512);
    expect(first!.height).toBe(384);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(processMock).toHaveBeenCalledTimes(1);
    expect(enqueueMock).toHaveBeenCalledTimes(1);

    // Verificar asset guardado en Dexie con dimensiones reducidas y etiqueta interna __bestiary:<id>
    const storedAssets = await db.assets.toArray();
    expect(storedAssets).toHaveLength(1);
    expect(storedAssets[0].id).toBe(first!.assetId);
    expect(storedAssets[0].width).toBe(512);
    expect(storedAssets[0].height).toBe(384);
    expect(storedAssets[0].mimeType).toBe('image/webp');
    expect(storedAssets[0].tags).toContain(getBestiaryAssetTag('orco_guerrero'));
    expect(isInternalMetadataTag(getBestiaryAssetTag('orco_guerrero'))).toBe(true);

    // Asignar al token recién soltado (flujo no bloqueante)
    useGameStore.getState().addEntity({
      id: 'enemy_1',
      type: 'token',
      name: 'Orco Guerrero',
      x: 100,
      y: 100,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      side: 'enemigo'
    });
    useGameStore.getState().updateEntity('enemy_1', { assetId: first!.assetId }, true);
    expect(useGameStore.getState().game.entities[0].assetId).toBe(first!.assetId);

    // Segunda vez: reutiliza el mismo asset SIN volver a descargar ni duplicar
    const second = await ensureBestiaryMonsterImageAsset(monster, {
      fetchFn: fetchMock,
      processBlob: processMock,
      enqueueCloudUpload: enqueueMock
    });

    expect(second).not.toBeNull();
    expect(second!.reused).toBe(true);
    expect(second!.assetId).toBe(first!.assetId);
    expect(fetchMock).toHaveBeenCalledTimes(1); // No volvió a llamar a fetch
    expect(enqueueMock).toHaveBeenCalledTimes(1); // No volvió a encolar subida
    expect(await db.assets.count()).toBe(1); // Sin duplicados
  });

  it('4. Sin img o con fallo de descarga (CORS/404/red) devuelve null sin lanzar ni ensuciar Dexie', async () => {
    const noImgRes = await ensureBestiaryMonsterImageAsset({
      id: 'goblin_sin_img',
      name: 'Goblin',
      img: undefined
    });
    expect(noImgRes).toBeNull();

    const failingFetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch (CORS)');
    }) as unknown as typeof fetch;

    const corsRes = await ensureBestiaryMonsterImageAsset(
      {
        id: 'troll_cors',
        name: 'Troll',
        img: 'https://blocked.example.com/troll.png'
      },
      { fetchFn: failingFetch }
    );
    expect(corsRes).toBeNull();

    const notFoundFetch = vi.fn(async () => ({
      ok: false,
      status: 404,
      blob: async () => new Blob([])
    })) as unknown as typeof fetch;

    const notFoundRes = await ensureBestiaryMonsterImageAsset(
      {
        id: 'troll_404',
        name: 'Troll 404',
        img: 'https://roldice.example.com/missing.png'
      },
      { fetchFn: notFoundFetch }
    );
    expect(notFoundRes).toBeNull();
    expect(await db.assets.count()).toBe(0);
  });

  it('5. (a) Al cargar la imagen de 512×384 en una cuadrícula de 70 px, el token se escala a 1 casilla (scale = gridSize / max(w, h))', () => {
    useGameStore.getState().setGame(
      normalizeGameState({
        id: 'game_scale_bestiary',
        name: 'Escala Bestiario',
        grid: { size: 70, enabled: true, color: '#ffffff', opacity: 0.25, snap: true },
        entities: []
      })
    );

    useGameStore.getState().addEntity({
      id: 'enemy_scale_1',
      type: 'token',
      name: 'Orco',
      x: 105,
      y: 105,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      side: 'enemigo'
    });

    const current = useGameStore.getState().game.entities[0];
    const patch = buildBestiaryTokenImagePatch({
      currentEntity: current,
      assetId: 'asset_orco_512',
      width: 512,
      height: 384,
      gridSize: 70
    });

    expect(patch.assetId).toBe('asset_orco_512');
    expect(patch.scaleX).toBeCloseTo(70 / 512, 6);
    expect(patch.scaleY).toBeCloseTo(70 / 512, 6);

    // Aplicar en una sola llamada a updateEntity
    useGameStore.getState().updateEntity('enemy_scale_1', patch, true);
    const updated = useGameStore.getState().game.entities[0];
    expect(updated.assetId).toBe('asset_orco_512');
    expect(updated.scaleX * 512).toBeCloseTo(70, 4); // Ocupa exactamente 1 casilla
    expect(updated.scaleY * 512).toBeCloseTo(70, 4);
  });

  it('6. (b) Si el máster cambió la escala manualmente mientras cargaba la imagen, no se pisa', () => {
    const manualEntity = { scaleX: 2.5, scaleY: 2.5 };
    const patch = buildBestiaryTokenImagePatch({
      currentEntity: manualEntity,
      assetId: 'asset_orco_512',
      width: 512,
      height: 512,
      gridSize: 70
    });

    expect(patch).toEqual({ assetId: 'asset_orco_512' });
    expect(patch.scaleX).toBeUndefined();
    expect(patch.scaleY).toBeUndefined();
  });

  it('7. (c, d, e) Buscador del bestiario: selecciona el 1.er resultado si el actual queda fuera, conserva sin resultados y al limpiar, y Enter selecciona el 1.er resultado', () => {
    const gnomo: DtpMonster = {
      ...INITIAL_BESTIARY[0],
      id: 'gnomo',
      name: 'Gnomo'
    };
    const allMonsters: DtpMonster[] = [...INITIAL_BESTIARY, gnomo];
    const trasgoId = INITIAL_BESTIARY[0].id; // 'trasgo'

    // (c) Al buscar "gnom" mientras selectedMonsterId es 'trasgo', activeMonster pasa a ser Gnomo
    const filteredGnom = searchBestiary(allMonsters, 'gnom');
    expect(filteredGnom.map((m) => m.id)).toEqual(['gnomo']);
    const activeAfterSearch = resolveActiveBestiaryMonster({
      allMonsters,
      filteredMonsters: filteredGnom,
      selectedMonsterId: trasgoId,
      query: 'gnom'
    });
    expect(activeAfterSearch?.id).toBe('gnomo');

    // Al borrar el texto del buscador tras sincronizarse selectedMonsterId = 'gnomo', conserva Gnomo
    const activeAfterClear = resolveActiveBestiaryMonster({
      allMonsters,
      filteredMonsters: allMonsters,
      selectedMonsterId: 'gnomo',
      query: ''
    });
    expect(activeAfterClear?.id).toBe('gnomo');

    // (e) Sin resultados: no cambia la selección actual
    const filteredEmpty = searchBestiary(allMonsters, 'criatura_inexistente_xyz');
    expect(filteredEmpty).toHaveLength(0);
    const activeWhenEmpty = resolveActiveBestiaryMonster({
      allMonsters,
      filteredMonsters: filteredEmpty,
      selectedMonsterId: 'gnomo',
      query: 'criatura_inexistente_xyz'
    });
    expect(activeWhenEmpty?.id).toBe('gnomo');

    // (d) Verificar en el código del componente que Enter en el buscador selecciona filteredMonsters[0]
    // y que useEffect sincroniza selectedMonsterId cuando el actual no está en filteredMonsters
    const panelSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/ui/master/components/dtp/DtpCalculatorPanel.tsx'),
      'utf8'
    );
    expect(panelSrc).toContain("e.key === 'Enter' && filteredMonsters.length > 0");
    expect(panelSrc).toContain('setSelectedMonsterId(filteredMonsters[0].id)');
    expect(panelSrc).toContain('buildBestiaryTokenImagePatch');
  });
});
