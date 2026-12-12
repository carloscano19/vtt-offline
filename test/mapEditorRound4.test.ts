import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { db, EditorAssetRecord } from '../src/db/dexie';
import {
  clientToCanvasLocal,
  clientToWorldPoint
} from '../src/modules/mapEditor/canvasPointerProjection';
import {
  advanceLiveObjectScatterStroke,
  createSingleObjectInstance,
  DEFAULT_OBJECT_BRUSH_SETTINGS,
  ObjectBrushSettings,
  resolveNativeObjectDisplaySize,
  sampleCenterWeightedPointInCircle,
  scatterObjectsAlongStroke,
  startLiveObjectScatterStroke,
  stepObjectBrushRadiusCells
} from '../src/modules/mapEditor/objectBrushEngine';
import {
  applyLiquidBrushStamp,
  createEmptyLiquidData,
  renderLiquidToRgba
} from '../src/modules/mapEditor/liquidEngine';
import {
  applyFloorBrushStamp,
  createEmptyFloorBrushData,
  ensureFloorBrushLayer,
  hasAnyPaintedFloorArea
} from '../src/modules/mapEditor/floorBrushEngine';
import {
  createAndSaveEditorMap,
  getEditorMap
} from '../src/modules/mapEditor/editorMapStorage';
import {
  buildSyntheticGodotPck,
  makePckVirtualPath,
  parseGodotPckFromBlob,
  parsePckVirtualPath,
  readPckEntryAsBlob
} from '../src/modules/mapEditor/pckPackReader';
import {
  EditorDirectoryHandleLike,
  EditorFileHandleLike,
  indexLocalFolder
} from '../src/modules/mapEditor/localAssetIndexer';
import { localThumbnailService } from '../src/modules/mapEditor/localThumbnailService';
import {
  buildPackFilterOptions,
  filterEditorAssets
} from '../src/modules/mapEditor/editorAssetSearch';

function createDeterministicRng(seed = 12345): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeMockDir(
  name: string,
  children: Array<EditorDirectoryHandleLike | EditorFileHandleLike>
): EditorDirectoryHandleLike {
  const byName = new Map(children.map((c) => [c.name, c]));
  return {
    kind: 'directory',
    name,
    async *values() {
      for (const child of children) yield child;
    },
    async *entries() {
      for (const child of children) yield [child.name, child];
    },
    async getDirectoryHandle(childName: string) {
      const found = byName.get(childName);
      if (!found || found.kind !== 'directory') throw new Error(`Dir not found: ${childName}`);
      return found;
    },
    async getFileHandle(childName: string) {
      const found = byName.get(childName);
      if (!found || found.kind !== 'file') throw new Error(`File not found: ${childName}`);
      return found;
    }
  };
}

function makeMockFileHandle(name: string, bytes: Uint8Array, lastModified = 1700000000000): EditorFileHandleLike {
  const blob = new Blob([bytes]);
  // Adjuntar metadatos File-like (name y lastModified) sobre el Blob real con .slice()
  const fileLike = Object.assign(blob, { name, lastModified });
  return {
    kind: 'file',
    name,
    async getFile() {
      return fileLike as unknown as File;
    }
  };
}

describe('Editor de Mapas — Ronda 4 (Cursor alineado, Siembra radial, Escala 1:1, Agua natural, Mazmorra real, PCK .dungeondraft_pack y Filtro por pack)', () => {
  beforeEach(async () => {
    await db.editorMaps.clear();
    await db.editorFolders.clear();
    await db.editorAssets.clear();
    await db.editorThumbnails.clear();
    localThumbnailService.clearMemoryCache();
  });

  afterEach(async () => {
    await db.editorMaps.clear();
    await db.editorFolders.clear();
    await db.editorAssets.clear();
    await db.editorThumbnails.clear();
    localThumbnailService.clearMemoryCache();
    vi.restoreAllMocks();
  });

  it('1. BUG cursor/pincel: clientToWorldPoint mantiene alineación exacta al abrir la Biblioteca avanzada o redimensionar el lienzo', () => {
    const camera = { x: 120, y: 80, zoom: 0.5 };

    // Estado A: Biblioteca avanzada cerrada (canvas ocupa x=64..1064, ancho 1000 px)
    const rectClosed = { left: 64, top: 48, width: 1000, height: 700 };
    const worldBefore = clientToWorldPoint(464, 248, rectClosed, camera, {
      width: 1000,
      height: 700
    });
    // local=(400, 200) -> world=((400-120)/0.5, (200-80)/0.5) = (560, 240)
    expect(worldBefore).toEqual({ x: 560, y: 240 });

    // Estado B: Biblioteca avanzada abierta (+280 px a la izquierda -> canvas ahora en x=344..1064, ancho CSS 720 px)
    // Simulamos incluso el fotograma intermedio donde el renderer Pixi todavía reporta 1000 px antes de app.resize():
    const rectOpen = { left: 344, top: 48, width: 720, height: 700 };
    // Un punto visual situado al 40 % del ancho del canvas (344 + 0.4 * 720 = 632) corresponde a localX = 400 del renderer
    const localMidFrame = clientToCanvasLocal(632, 248, rectOpen, {
      width: 1000,
      height: 700
    });
    expect(localMidFrame.x).toBeCloseTo(400, 4);
    expect(localMidFrame.y).toBeCloseTo(200, 4);
    const worldMidFrame = clientToWorldPoint(632, 248, rectOpen, camera, {
      width: 1000,
      height: 700
    });
    expect(worldMidFrame.x).toBeCloseTo(560, 4);
    expect(worldMidFrame.y).toBeCloseTo(240, 4);

    // Estado C: Tras ResizeObserver -> app.resize() sincroniza renderer a 720x700; apuntar al mismo mundo (560, 240)
    // está en local=(400, 200) -> clientX = 344 + 400 = 744
    const worldAfterResize = clientToWorldPoint(744, 248, rectOpen, camera, {
      width: 720,
      height: 700
    });
    expect(worldAfterResize.x).toBeCloseTo(560, 4);
    expect(worldAfterResize.y).toBeCloseTo(240, 4);

    // Verificar que MapEditorCanvas conecta ResizeObserver y usa clientToWorldPoint en vivo
    const canvasSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/ui/mapEditor/MapEditorCanvas.tsx'),
      'utf8'
    );
    expect(canvasSrc).toContain('ResizeObserver');
    expect(canvasSrc).toContain('clientToWorldPoint');
    expect(canvasSrc).toContain('getBoundingClientRect()');
  });

  it('2. Pincel de siembra con radio: reparte objetos por todo el círculo (más denso en el centro), respeta separación mínima y clic simple coloca 1', () => {
    const rng = createDeterministicRng(2026);
    const radiusPx = 500;
    let innerCount = 0;
    let outerCount = 0;
    const samples = 2000;

    for (let i = 0; i < samples; i++) {
      const pt = sampleCenterWeightedPointInCircle({ x: 1000, y: 1000 }, radiusPx, rng);
      const dist = Math.hypot(pt.x - 1000, pt.y - 1000);
      expect(dist).toBeLessThanOrEqual(radiusPx + 1e-6);
      if (dist <= radiusPx * 0.5) innerCount += 1;
      else outerCount += 1;
    }
    // El círculo interior (25 % del área) tiene mayor densidad por unidad de área que el anillo exterior (75 % del área)
    const innerDensity = innerCount / 0.25;
    const outerDensity = outerCount / 0.75;
    expect(innerDensity).toBeGreaterThan(outerDensity * 2);

    // Clic simple sin arrastrar pone exactamente 1 objeto
    const ref = { folderId: 'pack_fa', relativePath: 'textures/objects/tree_01.webp', name: 'Tree' };
    const settings: ObjectBrushSettings = {
      ...DEFAULT_OBJECT_BRUSH_SETTINGS,
      selectedAssetRefs: [ref],
      brushRadiusCells: 3, // 3 * 256 = 768 px de radio
      density: 1.8,
      minSpacingPx: 140
    };
    const started = startLiveObjectScatterStroke({ x: 1000, y: 1000 }, 'exterior', settings, [], {
      rng: createDeterministicRng(55)
    });
    expect(started.created).toHaveLength(1);

    // Arrastrar horizontalmente en Y=1000 reparte objetos también muy por encima y debajo de Y=1000 (grupos naturales, no una fila)
    const stroke = [
      { x: 1000, y: 1000 },
      { x: 1500, y: 1000 },
      { x: 2000, y: 1000 }
    ];
    const scattered = scatterObjectsAlongStroke(stroke, 'exterior', settings, [], {
      rng: createDeterministicRng(88),
      pixelsPerGrid: 256
    });
    expect(scattered.length).toBeGreaterThanOrEqual(8);

    const maxVerticalSpread = Math.max(...scattered.map((o) => Math.abs(o.y - 1000)));
    expect(maxVerticalSpread).toBeGreaterThan(220); // dispersión real en 2D dentro del círculo

    // Separación mínima respetada entre todos los pares
    for (let i = 0; i < scattered.length; i++) {
      for (let j = i + 1; j < scattered.length; j++) {
        const d = Math.hypot(scattered[i].x - scattered[j].x, scattered[i].y - scattered[j].y);
        expect(d).toBeGreaterThanOrEqual(settings.minSpacingPx - 1e-3);
      }
    }

    // Avance en tiempo real también siembra dentro del círculo
    const liveAdded = advanceLiveObjectScatterStroke(
      started.state,
      { x: 1800, y: 1000 },
      'exterior',
      settings,
      started.created,
      { rng: createDeterministicRng(77), pixelsPerGrid: 256 }
    );
    expect(liveAdded.length).toBeGreaterThan(0);

    // Teclas [ y ] ajustan el radio del pincel de siembra
    expect(stepObjectBrushRadiusCells(2.5, ']')).toBe(3);
    expect(stepObjectBrushRadiusCells(2.5, '[')).toBe(2);
  });

  it('3. Escala nativa 1:1 de objetos: 1 px de imagen = 1 px de mapa (nunca usa dimensiones de miniatura 128 px ni bloquea a 256 px)', () => {
    const rockRef = {
      folderId: 'pack_fa',
      relativePath: 'textures/objects/boulder_large.webp',
      name: 'Boulder Large'
    };
    const settings: ObjectBrushSettings = {
      ...DEFAULT_OBJECT_BRUSH_SETTINGS,
      selectedAssetRefs: [rockRef],
      baseScale: 1,
      sizeVariationPct: 0,
      randomRotation: false,
      randomFlip: false
    };

    // Caso A: creado cuando ya se conocen las dimensiones nativas (p. ej. 640x480 a 256 px/casilla)
    const objKnown = createSingleObjectInstance({ x: 500, y: 500 }, 'exterior', settings, 0, {
      dimensionsLookup: () => ({ width: 640, height: 480 })
    })!;
    expect(objKnown.baseWidthPx).toBe(640);
    expect(objKnown.baseHeightPx).toBe(480);
    expect(objKnown.scale).toBe(1);

    // Caso B: creado antes de cargar la textura (fallback 256x256) -> al llegar la textura real de 768x512,
    // resolveNativeObjectDisplaySize renderiza exactamente 768x512 a escala 1 (1 px imagen = 1 px mapa)
    const objPreLoad = createSingleObjectInstance({ x: 500, y: 500 }, 'exterior', settings, 1)!;
    const resolved = resolveNativeObjectDisplaySize(objPreLoad, { width: 768, height: 512 });
    expect(resolved.baseWidthPx).toBe(768);
    expect(resolved.baseHeightPx).toBe(512);
    expect(resolved.displayWidthPx).toBe(768);
    expect(resolved.displayHeightPx).toBe(512);

    // Escala 1.5x escala proporcionalmente las dimensiones nativas
    const resolvedScaled = resolveNativeObjectDisplaySize(
      { ...objPreLoad, scale: 1.5 },
      { width: 512, height: 256 }
    );
    expect(resolvedScaled.displayWidthPx).toBe(768);
    expect(resolvedScaled.displayHeightPx).toBe(384);
  });

  it('4. Agua natural y Modo mazmorra real: agua semitransparente sin neón ni puntos blancos; mazmorra activa recortar al exportar y detecta suelo pintado', async () => {
    // 4a. Agua natural: orilla semitransparente (< 65 % opacidad), centro más oscuro y opaco, sin píxeles blancos neón
    const liq = createEmptyLiquidData(10, 10);
    applyLiquidBrushStamp(liq, {
      cx: 80,
      cy: 80,
      radiusMaskPx: 28,
      liquidType: 'water',
      hardness: 0.25,
      opacity: 0.9,
      mode: 'paint'
    });
    const rgba = renderLiquidToRgba(liq, undefined, 0);
    const centerOff = (80 * liq.maskWidth + 80) * 4;
    const shoreOff = (80 * liq.maskWidth + 104) * 4;

    expect(rgba[shoreOff + 3]).toBeGreaterThan(0);
    expect(rgba[shoreOff + 3]).toBeLessThan(165); // orilla realmente semitransparente
    expect(rgba[centerOff + 3]).toBeGreaterThan(rgba[shoreOff + 3]);

    // Ningún píxel del agua debe ser un punto blanco/neón brillante (R > 190 y G > 210 y B > 220)
    let neonWhiteDots = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 3] > 0 && rgba[i] > 190 && rgba[i + 1] > 210 && rgba[i + 2] > 220) {
        neonWhiteDots += 1;
      }
    }
    expect(neonWhiteDots).toBe(0);

    // 4b. Modo mazmorra real: activa `cropToContentOnExport` por defecto y persiste en Dexie
    const dungeon = await createAndSaveEditorMap({
      name: 'Cripta Oscura',
      cols: 28,
      rows: 18,
      voidBackground: true
    });
    expect(dungeon.voidBackground).toBe(true);
    expect(dungeon.cropToContentOnExport).toBe(true);
    expect(hasAnyPaintedFloorArea(dungeon)).toBe(false); // sin suelo pintado -> cuadrícula oculta

    // Al pintar suelo en la mazmorra, hasAnyPaintedFloorArea pasa a true para mostrar la cuadrícula solo sobre ese suelo
    const fb = createEmptyFloorBrushData(dungeon.cols, dungeon.rows);
    const layerIdx = ensureFloorBrushLayer(fb, {
      folderId: 'f1',
      relativePath: 'textures/patterns/stone.png'
    });
    applyFloorBrushStamp(fb, {
      cx: 50,
      cy: 50,
      radiusMaskPx: 12,
      layerIndex: layerIdx,
      hardness: 0.5,
      opacity: 1,
      mode: 'paint'
    });
    expect(hasAnyPaintedFloorArea({ ...dungeon, floorBrush: fb })).toBe(true);

    const reloaded = await getEditorMap(dungeon.id);
    expect(reloaded?.cropToContentOnExport).toBe(true);

    // Un mapa exterior (no mazmorra) tiene cropToContentOnExport = false por defecto
    const exterior = await createAndSaveEditorMap({
      name: 'Bosque',
      cols: 30,
      rows: 20,
      voidBackground: false
    });
    expect(exterior.cropToContentOnExport).toBe(false);
  });

  it('5. Parseo directo de `.dungeondraft_pack` (Godot PCK v1 y v2): indexado sin desempaquetar, etiquetas, pack.json y lectura por File.slice', async () => {
    const encoder = new TextEncoder();
    const rockBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66]);
    const grassBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xaa, 0xbb]);
    const packJsonBytes = encoder.encode(
      JSON.stringify({ name: 'FA Starter Pack', author: 'Forgotten Adventures' })
    );
    const tagsJsonBytes = encoder.encode(
      JSON.stringify({
        tags: {
          Rocks: ['textures/objects/nature/boulder_01.webp']
        }
      })
    );

    // 5a. Verificar parseo binario Godot PCK v1 y v2
    for (const ver of [1, 2] as const) {
      const pckBuf = buildSyntheticGodotPck(
        [
          { path: 'res://packs/fa_starter/pack.json', data: packJsonBytes },
          { path: 'res://packs/fa_starter/data/default.dungeondraft_tags', data: tagsJsonBytes },
          { path: 'res://packs/fa_starter/textures/objects/nature/boulder_01.webp', data: rockBytes },
          { path: 'res://packs/fa_starter/textures/terrain/forest_grass.png', data: grassBytes }
        ],
        ver
      );
      const pckBlob = new Blob([pckBuf]);
      const parsed = await parseGodotPckFromBlob(pckBlob);
      expect(parsed).not.toBeNull();
      expect(parsed!.formatVersion).toBe(ver);
      expect(parsed!.entries).toHaveLength(4);

      const rockEntry = parsed!.byNormalizedPath.get('textures/objects/nature/boulder_01.webp');
      expect(rockEntry).toBeDefined();
      const extractedBlob = readPckEntryAsBlob(pckBlob, rockEntry!);
      const extractedBytes = new Uint8Array(await extractedBlob.arrayBuffer());
      expect(Array.from(extractedBytes)).toEqual(Array.from(rockBytes));
    }

    // 5b. Indexar una carpeta local que contiene un `.dungeondraft_pack` sin desempaquetar + otra carpeta desempaquetada
    const pckBytesV1 = buildSyntheticGodotPck(
      [
        { path: 'res://packs/fa_starter/pack.json', data: packJsonBytes },
        { path: 'res://packs/fa_starter/data/default.dungeondraft_tags', data: tagsJsonBytes },
        { path: 'res://packs/fa_starter/textures/objects/nature/boulder_01.webp', data: rockBytes },
        { path: 'res://packs/fa_starter/textures/terrain/forest_grass.png', data: grassBytes }
      ],
      1
    );

    const dnPackJson = encoder.encode(JSON.stringify({ name: 'DnDungeon Essentials' }));
    const rootDir = makeMockDir('MisPacks', [
      makeMockFileHandle('FA_Starter.dungeondraft_pack', pckBytesV1),
      makeMockDir('DnDungeon', [
        makeMockFileHandle('pack.json', dnPackJson),
        makeMockDir('textures', [
          makeMockDir('objects', [makeMockFileHandle('torch_wall.png', grassBytes)])
        ])
      ])
    ]);

    const folderId = 'ed_folder_pck_test';
    await db.editorFolders.put({
      id: folderId,
      name: 'MisPacks',
      handle: { name: 'MisPacks' } as unknown as FileSystemDirectoryHandle,
      addedAt: Date.now(),
      lastIndexedAt: null,
      assetCount: 0,
      totalBytes: 0,
      indexStatus: 'idle'
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const result = await indexLocalFolder(
      { id: folderId, name: 'MisPacks', handle: rootDir },
      { yieldBetweenBatches: false }
    );
    expect(result.cancelled).toBe(false);
    expect(result.totalAssets).toBe(3); // 2 del PCK + 1 de DnDungeon
    expect(fetchSpy).not.toHaveBeenCalled();

    const savedAssets = await db.editorAssets.where('folderId').equals(folderId).toArray();
    const rockAsset = savedAssets.find((a) => a.fileName === 'boulder_01.webp');
    const grassAsset = savedAssets.find((a) => a.fileName === 'forest_grass.png');
    const torchAsset = savedAssets.find((a) => a.fileName === 'torch_wall.png');

    expect(rockAsset).toBeDefined();
    expect(rockAsset!.toolType).toBe('object');
    expect(rockAsset!.packName).toBe('FA Starter Pack');
    expect(rockAsset!.ddTags).toContain('Rocks');
    expect(parsePckVirtualPath(rockAsset!.relativePath)).toEqual({
      pckRelativePath: 'FA_Starter.dungeondraft_pack',
      internalPath: 'textures/objects/nature/boulder_01.webp'
    });
    expect(rockAsset!.relativePath).toBe(
      makePckVirtualPath('FA_Starter.dungeondraft_pack', 'textures/objects/nature/boulder_01.webp')
    );

    expect(grassAsset?.toolType).toBe('terrain');
    expect(grassAsset?.packName).toBe('FA Starter Pack');
    expect(torchAsset?.toolType).toBe('object');
    expect(torchAsset?.packName).toBe('DnDungeon Essentials');

    // Leer el asset de dentro del PCK bajo demanda mediante localThumbnailService.resolveFileBlob
    const resolvedRockBlob = await localThumbnailService.resolveFileBlob(
      folderId,
      rootDir,
      rockAsset!.relativePath
    );
    expect(resolvedRockBlob).not.toBeNull();
    const resolvedBytes = new Uint8Array(await resolvedRockBlob!.arrayBuffer());
    expect(Array.from(resolvedBytes)).toEqual(Array.from(rockBytes));
  });

  it('6. Filtro por pack en paneles de assets: separa estilos (FA Starter vs DnDungeon) y verificación de aislamiento sin Supabase', () => {
    const makeAsset = (
      id: string,
      cleanName: string,
      packName: string,
      relativePath: string
    ): EditorAssetRecord => ({
      id,
      folderId: 'folder_1',
      relativePath,
      fileName: `${cleanName}.webp`,
      cleanName,
      extension: 'webp',
      sizeBytes: 1024,
      lastModified: 1000,
      category: 'Props',
      toolType: 'object',
      subcategory: 'Objects',
      folderPath: 'textures/objects',
      tags: ['objects'],
      packName,
      isFavorite: false,
      lastUsedAt: null,
      indexedAt: 1000
    });

    const pool: EditorAssetRecord[] = [
      makeAsset('a1', 'Rock 01', 'FA Starter', 'FA_Starter.dungeondraft_pack!textures/objects/rock_01.webp'),
      makeAsset('a2', 'Tree 01', 'FA Starter', 'FA_Starter.dungeondraft_pack!textures/objects/tree_01.webp'),
      makeAsset('a3', 'Altar 01', 'DnDungeon', 'DnDungeon/textures/objects/altar_01.webp')
    ];

    const options = buildPackFilterOptions(pool);
    expect(options).toEqual([
      { name: 'DnDungeon', count: 1 },
      { name: 'FA Starter', count: 2 }
    ]);

    const onlyFa = filterEditorAssets(pool, { toolType: 'object', packName: 'FA Starter' });
    expect(onlyFa.map((a) => a.cleanName)).toEqual(['Rock 01', 'Tree 01']);

    const onlyDn = filterEditorAssets(pool, { toolType: 'object', packName: 'DnDungeon' });
    expect(onlyDn.map((a) => a.cleanName)).toEqual(['Altar 01']);

    const allPacks = filterEditorAssets(pool, { toolType: 'object', packName: null });
    expect(allPacks).toHaveLength(3);

    // Verificar que los nuevos archivos no importan ni llaman a Supabase ni tocan la Biblioteca del juego
    for (const relFile of [
      'src/modules/mapEditor/canvasPointerProjection.ts',
      'src/modules/mapEditor/pckPackReader.ts',
      'src/ui/mapEditor/MapEditorCanvas.tsx',
      'src/ui/mapEditor/ContextualAssetGrid.tsx'
    ]) {
      const src = fs.readFileSync(path.resolve(process.cwd(), relFile), 'utf8');
      expect(src).not.toMatch(/from\s+['"][^'"]*(supabase|cloudSync)[^'"]*['"]/i);
      expect(src).not.toMatch(/\b(supabase|cloudSync)\.[a-zA-Z_]|uploadAsset\s*\(/i);
      expect(src).not.toContain('db.assets');
    }
  });
});
