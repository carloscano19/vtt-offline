import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db } from '../src/db/dexie';
import {
  deduceCategoryAndTags,
  parseDungeondraftTagsJson
} from '../src/modules/mapEditor/editorAssetCategories';
import {
  buildToolTypeCounts,
  filterEditorAssets
} from '../src/modules/mapEditor/editorAssetSearch';
import {
  addLocalAssetFolder,
  EDITOR_INDEX_SCHEMA_VERSION,
  EditorDirectoryHandleLike,
  EditorFileHandleLike,
  indexLocalFolder,
  toggleEditorAssetFavorite
} from '../src/modules/mapEditor/localAssetIndexer';
import {
  createAndSaveEditorMap,
  DEFAULT_MAP_COLS,
  DEFAULT_MAP_ROWS,
  DEFAULT_PIXELS_PER_GRID,
  deleteEditorMap,
  duplicateEditorMap,
  getEditorMap,
  listEditorMaps,
  MAX_TERRAIN_SLOTS,
  saveEditorMap
} from '../src/modules/mapEditor/editorMapStorage';
import { EditorHistoryStack } from '../src/modules/mapEditor/editorHistory';
import {
  applyTerrainBrushStamp,
  applyTerrainBrushStroke,
  fillTerrainMap,
  pickTerrainSlotAt,
  worldToMaskCoords
} from '../src/modules/mapEditor/terrainBrushEngine';
import {
  createFloorPatternShape,
  createRectanglePoints,
  findTopmostFloorPatternAt,
  translateFloorPattern,
  updateFloorPatternVertex
} from '../src/modules/mapEditor/floorPatternHelpers';

type MockNode =
  | { kind: 'file'; size: number; lastModified: number; content?: string }
  | { kind: 'dir'; children: Record<string, MockNode> };

class MockFileHandle implements EditorFileHandleLike {
  readonly kind = 'file' as const;
  readonly name: string;
  private readonly size: number;
  private readonly lastModified: number;
  private readonly content?: string;

  constructor(name: string, size: number, lastModified: number, content?: string) {
    this.name = name;
    this.size = size;
    this.lastModified = lastModified;
    this.content = content;
  }

  async getFile() {
    const textContent = this.content ?? '';
    return {
      name: this.name,
      size: this.size,
      lastModified: this.lastModified,
      text: async () => textContent
    };
  }
}

class MockDirectoryHandle implements EditorDirectoryHandleLike {
  readonly kind = 'directory' as const;
  readonly name: string;
  private readonly children: Record<string, MockNode>;

  constructor(name: string, children: Record<string, MockNode>) {
    this.name = name;
    this.children = children;
  }

  async *values(): AsyncGenerator<EditorDirectoryHandleLike | EditorFileHandleLike> {
    for (const [childName, node] of Object.entries(this.children)) {
      if (node.kind === 'dir') {
        yield new MockDirectoryHandle(childName, node.children);
      } else {
        yield new MockFileHandle(childName, node.size, node.lastModified, node.content);
      }
    }
  }

  async getDirectoryHandle(childName: string): Promise<EditorDirectoryHandleLike> {
    const node = this.children[childName];
    if (!node || node.kind !== 'dir') throw new Error(`Dir not found: ${childName}`);
    return new MockDirectoryHandle(childName, node.children);
  }

  async getFileHandle(childName: string): Promise<EditorFileHandleLike> {
    const node = this.children[childName];
    if (!node || node.kind !== 'file') throw new Error(`File not found: ${childName}`);
    return new MockFileHandle(childName, node.size, node.lastModified, node.content);
  }

  async queryPermission(): Promise<'granted'> {
    return 'granted';
  }

  async requestPermission(): Promise<'granted'> {
    return 'granted';
  }
}

function makeMockDir(name: string, tree: Record<string, MockNode>): EditorDirectoryHandleLike {
  return new MockDirectoryHandle(name, tree);
}

describe('Editor de Mapas — Fase 1: Dungeondraft, documentos de mapa, terreno, patrones y deshacer/rehacer', () => {
  beforeEach(async () => {
    await db.editorAssets.clear();
    await db.editorFolders.clear();
    await db.editorThumbnails.clear();
    await db.editorMaps.clear();
  });

  it('1. Clasifica packs de Dungeondraft por tipo de herramienta, lee data/*.dungeondraft_tags y reindexa existentes conservando favoritos/miniaturas', async () => {
    const ddTagsJson = JSON.stringify({
      tags: {
        Colorable: ['textures/objects/tavern_table_01.png'],
        Furniture: ['textures/objects/tavern_table_01.png'],
        Tables: ['textures/objects/tavern_table_01.png'],
        Foliage: ['textures/objects/oak_tree_01.webp']
      },
      sets: {
        Tavern: ['Furniture', 'Tables'],
        Forest: ['Foliage']
      }
    });

    const packTree: Record<string, MockNode> = {
      data: {
        kind: 'dir',
        children: {
          'default.dungeondraft_tags': {
            kind: 'file',
            size: ddTagsJson.length,
            lastModified: 1000,
            content: ddTagsJson
          }
        }
      },
      textures: {
        kind: 'dir',
        children: {
          terrain: {
            kind: 'dir',
            children: {
              'Grass_Lush_01.webp': { kind: 'file', size: 220_000, lastModified: 1001 }
            }
          },
          patterns: {
            kind: 'dir',
            children: {
              'Wood_Planks_01.webp': { kind: 'file', size: 180_000, lastModified: 1002 }
            }
          },
          walls: {
            kind: 'dir',
            children: {
              'Stone_Wall_01.png': { kind: 'file', size: 95_000, lastModified: 1003 }
            }
          },
          portals: {
            kind: 'dir',
            children: {
              'Oak_Door_01.png': { kind: 'file', size: 65_000, lastModified: 1004 }
            }
          },
          paths: {
            kind: 'dir',
            children: {
              'Cobble_Road_01.png': { kind: 'file', size: 140_000, lastModified: 1005 }
            }
          },
          tilesets: {
            kind: 'dir',
            children: {
              'Dungeon_Tile_01.png': { kind: 'file', size: 110_000, lastModified: 1006 }
            }
          },
          objects: {
            kind: 'dir',
            children: {
              'tavern_table_01.png': { kind: 'file', size: 55_000, lastModified: 1007 },
              'oak_tree_01.webp': { kind: 'file', size: 90_000, lastModified: 1008 }
            }
          }
        }
      }
    };

    const handle = makeMockDir('FA_Dungeondraft_Pack', packTree);
    const folder = await addLocalAssetFolder(handle);
    const res = await indexLocalFolder(
      { id: folder.id, name: folder.name, handle },
      { yieldBetweenBatches: false }
    );

    expect(res.totalAssets).toBe(8);
    const savedFolder = await db.editorFolders.get(folder.id);
    expect(savedFolder?.isDungeondraftPack).toBe(true);
    expect(savedFolder?.indexSchemaVersion).toBe(EDITOR_INDEX_SCHEMA_VERSION);

    const indexed = await db.editorAssets.toArray();
    const byFile = new Map(indexed.map((a) => [a.fileName, a]));

    // Clasificación exacta por tipo de herramienta Dungeondraft
    expect(byFile.get('Grass_Lush_01.webp')?.toolType).toBe('terrain');
    expect(byFile.get('Wood_Planks_01.webp')?.toolType).toBe('pattern');
    expect(byFile.get('Stone_Wall_01.png')?.toolType).toBe('wall');
    expect(byFile.get('Oak_Door_01.png')?.toolType).toBe('portal');
    expect(byFile.get('Cobble_Road_01.png')?.toolType).toBe('path');
    expect(byFile.get('Dungeon_Tile_01.png')?.toolType).toBe('tileset');
    expect(byFile.get('tavern_table_01.png')?.toolType).toBe('object');
    expect(byFile.get('oak_tree_01.webp')?.toolType).toBe('object');

    // Etiquetas y subcategoría leídas de data/default.dungeondraft_tags (incluyendo sets)
    const tableAsset = byFile.get('tavern_table_01.png')!;
    expect(tableAsset.ddTags).toEqual(expect.arrayContaining(['Colorable', 'Furniture', 'Tables']));
    expect(tableAsset.tags).toEqual(expect.arrayContaining(['furniture', 'tables', 'tavern', 'colorable']));
    // Subcategoría ignora el meta-tag "Colorable" y elige "Furniture"
    expect(tableAsset.subcategory).toBe('Furniture');

    const treeAsset = byFile.get('oak_tree_01.webp')!;
    expect(treeAsset.tags).toEqual(expect.arrayContaining(['foliage', 'forest']));
    expect(treeAsset.category).toBe('Nature');

    // Conteos y filtro por tipo de herramienta
    const toolCounts = buildToolTypeCounts(indexed);
    expect(toolCounts.find((n) => n.toolType === 'terrain')?.count).toBe(1);
    expect(toolCounts.find((n) => n.toolType === 'pattern')?.count).toBe(1);
    expect(toolCounts.find((n) => n.toolType === 'object')?.count).toBe(2);

    const onlyPatterns = filterEditorAssets(indexed, { toolType: 'pattern' });
    expect(onlyPatterns.map((a) => a.fileName)).toEqual(['Wood_Planks_01.webp']);
    const searchByDdSet = filterEditorAssets(indexed, { query: 'tavern' });
    expect(searchByDdSet.map((a) => a.fileName)).toEqual(['tavern_table_01.png']);

    // Deducción intacta para rutas que NO son packs de Dungeondraft
    const nonDd = deduceCategoryAndTags('2MinuteTabletop/Nature/Trees/Birch_Tree.png');
    expect(nonDd.isDungeondraft).toBe(false);
    expect(nonDd.category).toBe('Nature');
    expect(nonDd.toolType).toBe('object');

    // Reindexar una carpeta existente de esquema antiguo (v1) reclasifica sin perder favoritos ni miniaturas
    await toggleEditorAssetFavorite(tableAsset.id);
    await db.editorThumbnails.put({
      assetId: tableAsset.id,
      blob: new Blob(['thumb']),
      width: 128,
      height: 128,
      sourceWidth: 256,
      sourceHeight: 256,
      lastModified: 1007,
      updatedAt: Date.now()
    });
    await db.editorAssets.update(tableAsset.id, { toolType: undefined, ddTags: undefined });
    await db.editorFolders.update(folder.id, { indexSchemaVersion: 1 });

    const reindexRes = await indexLocalFolder(
      { id: folder.id, name: folder.name, handle },
      { yieldBetweenBatches: false }
    );
    expect(reindexRes.updated).toBe(8);
    const reindexedTable = await db.editorAssets.get(tableAsset.id);
    expect(reindexedTable?.toolType).toBe('object');
    expect(reindexedTable?.ddTags).toContain('Tables');
    expect(reindexedTable?.isFavorite).toBe(true);
    // Miniatura intacta porque el archivo en disco no cambió
    expect(await db.editorThumbnails.get(tableAsset.id)).toBeDefined();

    // Parser directo también tolera rutas con barra inicial o JSON inválido sin lanzar
    const lookup = parseDungeondraftTagsJson(
      JSON.stringify({ tags: { Props: ['/textures/objects/barrel.png'] } })
    );
    expect(lookup.byPath.get('textures/objects/barrel.png')).toEqual(['Props']);
    expect(() => parseDungeondraftTagsJson('{json roto')).not.toThrow();
  });

  it('2. Documento de mapa en Dexie (editorMaps): crear (30×20 a 256 px), guardar, abrir, duplicar y borrar guardando solo referencias', async () => {
    const created = await createAndSaveEditorMap({ name: 'Posada del Roble' });
    expect(created.name).toBe('Posada del Roble');
    expect(created.cols).toBe(DEFAULT_MAP_COLS);
    expect(created.rows).toBe(DEFAULT_MAP_ROWS);
    expect(created.pixelsPerGrid).toBe(DEFAULT_PIXELS_PER_GRID);
    expect(created.terrain.slots).toHaveLength(MAX_TERRAIN_SLOTS);

    // Asignar textura por carpeta + ruta relativa (nunca copiando blobs) y pintar un trazo + añadir patrón
    created.terrain.slots[0].assetRef = {
      folderId: 'ed_folder_1',
      relativePath: 'textures/terrain/Grass_01.webp',
      name: 'Grass 01'
    };
    created.terrain.slots[1].assetRef = {
      folderId: 'ed_folder_1',
      relativePath: 'textures/terrain/Dirt_01.webp',
      name: 'Dirt 01'
    };
    applyTerrainBrushStamp(created.terrain, {
      cx: 60,
      cy: 60,
      radiusMaskPx: 20,
      slotIndex: 1,
      hardness: 0.5,
      opacity: 1,
      mode: 'paint'
    });
    created.floorPatterns.push(
      createFloorPatternShape({
        kind: 'rectangle',
        points: createRectanglePoints(256, 256, 1024, 768),
        assetRef: {
          folderId: 'ed_folder_1',
          relativePath: 'textures/patterns/Wood_Planks.webp',
          name: 'Wood Planks'
        },
        rotationDeg: 90,
        scale: 1.25,
        softEdge: true
      })
    );

    await saveEditorMap(created);

    // Abrir desde Dexie y comprobar integridad + ausencia total de blobs en las referencias
    const reopened = await getEditorMap(created.id);
    expect(reopened).toBeDefined();
    expect(reopened!.terrain.slots[0].assetRef).toEqual({
      folderId: 'ed_folder_1',
      relativePath: 'textures/terrain/Grass_01.webp',
      name: 'Grass 01'
    });
    expect(Object.keys(reopened!.terrain.slots[0].assetRef!)).toEqual([
      'folderId',
      'relativePath',
      'name'
    ]);
    expect(reopened!.terrain.blendMaps[1]).toBeInstanceOf(Uint8Array);
    expect(reopened!.floorPatterns).toHaveLength(1);
    expect(reopened!.floorPatterns[0].rotationDeg).toBe(90);
    expect(reopened!.floorPatterns[0].softEdge).toBe(true);

    // Duplicar mapa: crea copia independiente con nuevos buffers Uint8Array
    const copy = await duplicateEditorMap(created.id);
    expect(copy).not.toBeNull();
    expect(copy!.id).not.toBe(created.id);
    expect(copy!.name).toBe('Posada del Roble (copia)');
    expect(copy!.floorPatterns).toHaveLength(1);
    expect(copy!.terrain.blendMaps[1]).toEqual(reopened!.terrain.blendMaps[1]);

    // Modificar la copia NO altera el original
    fillTerrainMap(copy!.terrain, 0);
    await saveEditorMap(copy!);
    const originalStillIntact = await getEditorMap(created.id);
    expect(originalStillIntact!.terrain.blendMaps[1]).toBeDefined();

    // Listar y borrar
    const list = await listEditorMaps();
    expect(list).toHaveLength(2);
    await deleteEditorMap(copy!.id);
    expect(await listEditorMaps()).toHaveLength(1);
  });

  it('3. Ranuras y pincel de terreno: pintar, dureza suave/dura, opacidad, goma, relleno y cuentagotas modifican el mapa de mezcla correcto', async () => {
    const doc = await createAndSaveEditorMap({ name: 'Prueba Terreno', cols: 20, rows: 15 });
    const { terrain } = doc;
    const { maskWidth, maskHeight } = terrain;

    const centerIdx = (y: number, x: number) => y * maskWidth + x;

    // Pintar con Ranura 2 (index 1) con borde duro en (100, 100)
    const dirtyHard = applyTerrainBrushStamp(terrain, {
      cx: 100,
      cy: 100,
      radiusMaskPx: 20,
      slotIndex: 1,
      hardness: 1,
      opacity: 1,
      mode: 'paint'
    });
    expect(dirtyHard).not.toBeNull();
    expect(terrain.blendMaps[1]).toBeDefined();
    expect(terrain.blendMaps[2]).toBeUndefined();
    expect(terrain.blendMaps[1][centerIdx(100, 100)]).toBe(255);
    // Cerca del borde (r=16 < 20) con dureza 1 sigue sólido
    expect(terrain.blendMaps[1][centerIdx(100, 116)]).toBe(255);

    // Pintar con Ranura 3 (index 2) con borde suave (hardness 0) en (220, 100): centro alto, borde suave degradado
    applyTerrainBrushStamp(terrain, {
      cx: 220,
      cy: 100,
      radiusMaskPx: 24,
      slotIndex: 2,
      hardness: 0,
      opacity: 1,
      mode: 'paint'
    });
    const softCenter = terrain.blendMaps[2][centerIdx(100, 220)];
    const softEdge = terrain.blendMaps[2][centerIdx(100, 238)];
    expect(softCenter).toBe(255);
    expect(softEdge).toBeGreaterThan(0);
    expect(softEdge).toBeLessThan(140);

    // Cuentagotas detecta correctamente ranura 1, ranura 2 y base 0
    expect(pickTerrainSlotAt(terrain, 100, 100)).toBe(1);
    expect(pickTerrainSlotAt(terrain, 220, 100)).toBe(2);
    expect(pickTerrainSlotAt(terrain, 10, 10)).toBe(0);

    // Pintar Ranura 2 (index 1) ENCIMA de Ranura 3 (index 2) atenúa la capa superior (index 2) para revelar Ranura 2
    applyTerrainBrushStroke(terrain, {
      x0: 215,
      y0: 100,
      x1: 225,
      y1: 100,
      radiusMaskPx: 14,
      slotIndex: 1,
      hardness: 1,
      opacity: 1,
      mode: 'paint'
    });
    expect(terrain.blendMaps[1][centerIdx(100, 220)]).toBe(255);
    expect(terrain.blendMaps[2][centerIdx(100, 220)]).toBe(0);
    expect(pickTerrainSlotAt(terrain, 220, 100)).toBe(1);

    // Goma devuelve a la ranura base (index 0)
    applyTerrainBrushStamp(terrain, {
      cx: 100,
      cy: 100,
      radiusMaskPx: 22,
      slotIndex: 1,
      hardness: 1,
      opacity: 1,
      mode: 'erase'
    });
    expect(terrain.blendMaps[1][centerIdx(100, 100)]).toBe(0);
    expect(pickTerrainSlotAt(terrain, 100, 100)).toBe(0);

    // Relleno con Ranura 5 (index 4) cubre todo el mapa
    fillTerrainMap(terrain, 4);
    expect(terrain.blendMaps[4]?.length).toBe(maskWidth * maskHeight);
    expect(terrain.blendMaps[4][0]).toBe(255);
    expect(terrain.blendMaps[4][maskWidth * maskHeight - 1]).toBe(255);
    expect(terrain.blendMaps[1]).toBeUndefined();
    expect(pickTerrainSlotAt(terrain, 10, 10)).toBe(4);

    // Relleno con Ranura base (index 0) limpia todas las mezclas superiores
    fillTerrainMap(terrain, 0);
    expect(Object.keys(terrain.blendMaps)).toHaveLength(0);
    expect(pickTerrainSlotAt(terrain, 10, 10)).toBe(0);

    // Conversión mundo -> máscara
    const mc = worldToMaskCoords(
      (doc.cols * doc.pixelsPerGrid) / 2,
      (doc.rows * doc.pixelsPerGrid) / 2,
      doc.cols,
      doc.rows,
      doc.pixelsPerGrid,
      maskWidth,
      maskHeight
    );
    expect(mc.mx).toBeCloseTo(maskWidth / 2, 3);
    expect(mc.my).toBeCloseTo(maskHeight / 2, 3);
  });

  it('4. Patrones de suelo (rectángulo/polígono) y pila Deshacer/Rehacer (terreno + patrones)', async () => {
    const doc = await createAndSaveEditorMap({ name: 'Historial', cols: 16, rows: 12 });
    const history = new EditorHistoryStack(30);

    // Estado 0: mapa vacío
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(false);

    // Acción 1: pintar terreno en ranura 1
    history.push({ terrain: doc.terrain, floorPatterns: doc.floorPatterns });
    applyTerrainBrushStamp(doc.terrain, {
      cx: 50,
      cy: 50,
      radiusMaskPx: 15,
      slotIndex: 1,
      hardness: 1,
      opacity: 1,
      mode: 'paint'
    });
    expect(pickTerrainSlotAt(doc.terrain, 50, 50)).toBe(1);

    // Acción 2: añadir patrón rectángulo y luego editarlo (mover y arrastrar vértice)
    history.push({ terrain: doc.terrain, floorPatterns: doc.floorPatterns });
    const rectPat = createFloorPatternShape({
      kind: 'rectangle',
      points: createRectanglePoints(100, 100, 500, 400),
      assetRef: { folderId: 'f1', relativePath: 'textures/patterns/tiles.webp', name: 'Tiles' },
      rotationDeg: 45,
      scale: 1.5,
      softEdge: true
    });
    doc.floorPatterns = [rectPat];

    expect(findTopmostFloorPatternAt(doc.floorPatterns, 250, 250)?.id).toBe(rectPat.id);
    expect(findTopmostFloorPatternAt(doc.floorPatterns, 20, 20)).toBeNull();

    // Mover y editar vértice manteniendo geometría rectangular
    const moved = translateFloorPattern(rectPat, 50, 50);
    expect(moved.points[0]).toEqual({ x: 150, y: 150 });
    const resized = updateFloorPatternVertex(moved, 2, 700, 600);
    expect(resized.points).toEqual(createRectanglePoints(150, 150, 700, 600));

    // Acción 3: añadir patrón polígono
    history.push({ terrain: doc.terrain, floorPatterns: doc.floorPatterns });
    const polyPat = createFloorPatternShape({
      kind: 'polygon',
      points: [
        { x: 600, y: 100 },
        { x: 900, y: 150 },
        { x: 800, y: 450 }
      ],
      assetRef: { folderId: 'f1', relativePath: 'textures/patterns/planks.webp', name: 'Planks' }
    });
    doc.floorPatterns = [rectPat, polyPat];
    expect(doc.floorPatterns).toHaveLength(2);

    // Deshacer acción 3 -> vuelve a 1 patrón
    const u1 = history.undo({ terrain: doc.terrain, floorPatterns: doc.floorPatterns })!;
    doc.terrain = u1.terrain;
    doc.floorPatterns = u1.floorPatterns;
    expect(doc.floorPatterns).toHaveLength(1);
    expect(pickTerrainSlotAt(doc.terrain, 50, 50)).toBe(1);

    // Deshacer acción 2 -> vuelve a 0 patrones (terreno sigue pintado)
    const u2 = history.undo({ terrain: doc.terrain, floorPatterns: doc.floorPatterns })!;
    doc.terrain = u2.terrain;
    doc.floorPatterns = u2.floorPatterns;
    expect(doc.floorPatterns).toHaveLength(0);
    expect(pickTerrainSlotAt(doc.terrain, 50, 50)).toBe(1);

    // Deshacer acción 1 -> terreno vuelve a estar limpio (ranura base 0)
    const u3 = history.undo({ terrain: doc.terrain, floorPatterns: doc.floorPatterns })!;
    doc.terrain = u3.terrain;
    doc.floorPatterns = u3.floorPatterns;
    expect(pickTerrainSlotAt(doc.terrain, 50, 50)).toBe(0);
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(true);

    // Rehacer las 3 acciones restaura terreno y los 2 patrones
    const r1 = history.redo({ terrain: doc.terrain, floorPatterns: doc.floorPatterns })!;
    doc.terrain = r1.terrain;
    doc.floorPatterns = r1.floorPatterns;
    expect(pickTerrainSlotAt(doc.terrain, 50, 50)).toBe(1);

    const r2 = history.redo({ terrain: doc.terrain, floorPatterns: doc.floorPatterns })!;
    doc.terrain = r2.terrain;
    doc.floorPatterns = r2.floorPatterns;
    expect(doc.floorPatterns).toHaveLength(1);

    const r3 = history.redo({ terrain: doc.terrain, floorPatterns: doc.floorPatterns })!;
    doc.terrain = r3.terrain;
    doc.floorPatterns = r3.floorPatterns;
    expect(doc.floorPatterns).toHaveLength(2);
    expect(history.canRedo()).toBe(false);
  });

  it('5. Nada se sube a Supabase ni toca db.assets en toda la Fase 1 y la UI expone todos los controles', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    try {
      const doc = await createAndSaveEditorMap({ name: 'Solo local' });
      fillTerrainMap(doc.terrain, 1);
      await saveEditorMap(doc);
      await duplicateEditorMap(doc.id);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(await db.assets.count()).toBe(0);
    } finally {
      fetchSpy.mockRestore();
    }

    const root = process.cwd();
    const allEditorFiles = [
      'src/types/mapEditor.ts',
      'src/modules/mapEditor/editorAssetCategories.ts',
      'src/modules/mapEditor/editorAssetSearch.ts',
      'src/modules/mapEditor/localAssetIndexer.ts',
      'src/modules/mapEditor/localThumbnailService.ts',
      'src/modules/mapEditor/editorMapStorage.ts',
      'src/modules/mapEditor/editorHistory.ts',
      'src/modules/mapEditor/terrainBrushEngine.ts',
      'src/modules/mapEditor/floorPatternHelpers.ts',
      'src/modules/mapEditor/localEditorTextureLoader.ts',
      'src/ui/mapEditor/MapEditorApp.tsx',
      'src/ui/mapEditor/MapEditorCanvas.tsx',
      'src/ui/mapEditor/MapEditorToolsPanel.tsx',
      'src/ui/mapEditor/TerrainPanelSection.tsx',
      'src/ui/mapEditor/EditorMapsModal.tsx',
      'src/ui/mapEditor/LocalAssetExplorer.tsx',
      'src/ui/mapEditor/VirtualizedAssetGrid.tsx',
      'src/ui/mapEditor/EmptyEditorCanvas.tsx'
    ];

    for (const rel of allEditorFiles) {
      const src = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(src).not.toMatch(/supabaseClient|from\s+['"].*cloudSync|from\s+['"].*cloudGameSync|db\.assets\b/);
    }

    const appSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorApp.tsx'), 'utf8');
    const panelSrc =
      fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorToolsPanel.tsx'), 'utf8') +
      '\n' +
      fs.readFileSync(path.join(root, 'src/ui/mapEditor/TerrainPanelSection.tsx'), 'utf8');
    const canvasSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorCanvas.tsx'), 'utf8');

    expect(appSrc).toContain('Nuevo mapa');
    expect(appSrc).toContain('Mis mapas');
    expect(appSrc).toContain('Ctrl+Z');
    expect(appSrc).toContain('Ctrl+Shift+Z');
    expect(panelSrc).toContain('Ranuras de terreno (8)');
    expect(panelSrc).toContain('Patrones de suelo');
    expect(panelSrc).toContain('Borde suave');
    expect(canvasSrc).toContain('Cuadrícula');
    expect(canvasSrc).toContain('TilingSprite');
  });
});
