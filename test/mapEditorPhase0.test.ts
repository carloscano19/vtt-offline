import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db } from '../src/db/dexie';
import {
  cleanEditorAssetName,
  deduceCategoryAndTags,
  isSupportedEditorImageFile
} from '../src/modules/mapEditor/editorAssetCategories';
import {
  addLocalAssetFolder,
  EditorDirectoryHandleLike,
  EditorFileHandleLike,
  indexLocalFolder,
  localIndexingManager,
  markEditorAssetRecentlyUsed,
  reconcileInterruptedFolders,
  removeLocalAssetFolder,
  toggleEditorAssetFavorite
} from '../src/modules/mapEditor/localAssetIndexer';
import {
  buildCategoryTree,
  filterEditorAssets
} from '../src/modules/mapEditor/editorAssetSearch';

type MockNode =
  | { kind: 'file'; size: number; lastModified: number }
  | { kind: 'dir'; children: Record<string, MockNode> };

class MockFileHandle implements EditorFileHandleLike {
  readonly kind = 'file' as const;
  readonly name: string;
  private readonly size: number;
  private readonly lastModified: number;

  constructor(name: string, size: number, lastModified: number) {
    this.name = name;
    this.size = size;
    this.lastModified = lastModified;
  }

  async getFile() {
    return {
      name: this.name,
      size: this.size,
      lastModified: this.lastModified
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
        yield new MockFileHandle(childName, node.size, node.lastModified);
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
    return new MockFileHandle(childName, node.size, node.lastModified);
  }

  async queryPermission(): Promise<'granted'> {
    return 'granted';
  }

  async requestPermission(): Promise<'granted'> {
    return 'granted';
  }
}

function createMockDirectoryHandle(
  name: string,
  tree: Record<string, MockNode>
): EditorDirectoryHandleLike {
  return new MockDirectoryHandle(name, tree);
}

describe('Editor de Mapas — Fase 0: Carpeta local, indexado incremental y explorador', () => {
  beforeEach(async () => {
    await db.editorAssets.clear();
    await db.editorFolders.clear();
    await db.editorThumbnails.clear();
  });

  it('1. Deducción de categorías, nombres limpios y etiquetas desde rutas estilo Forgotten Adventures', () => {
    expect(isSupportedEditorImageFile('Oak_Table.png')).toBe(true);
    expect(isSupportedEditorImageFile('Cave_Floor.WEBP')).toBe(true);
    expect(isSupportedEditorImageFile('Road_01.jpg')).toBe(true);
    expect(isSupportedEditorImageFile('Road_02.jpeg')).toBe(true);
    expect(isSupportedEditorImageFile('.DS_Store')).toBe(false);
    expect(isSupportedEditorImageFile('._Oak_Table.png')).toBe(false);
    expect(isSupportedEditorImageFile('readme.txt')).toBe(false);
    expect(isSupportedEditorImageFile('ambient.mp3')).toBe(false);

    expect(cleanEditorAssetName('Stone_Wall_Corner_01_200ppi.webp')).toBe('Stone Wall Corner 01');

    const cave = deduceCategoryAndTags('Forgotten_Adventures/Terrain/Caves/Cave_Floor_01_200ppi.webp');
    expect(cave.category).toBe('Terrain');
    expect(cave.subcategory).toBe('Caves');
    expect(cave.cleanName).toBe('Cave Floor 01');
    expect(cave.tags).toEqual(expect.arrayContaining(['terrain', 'caves', 'cave', 'floor']));

    // Subcarpeta específica prevalece sobre carpeta padre genérica
    const water = deduceCategoryAndTags('Forgotten_Adventures/Terrain/Water/River_Bend_02.png');
    expect(water.category).toBe('Water');
    expect(water.tags).toContain('river');

    const wall = deduceCategoryAndTags('Forgotten_Adventures/Structures/Walls/Stone_Wall_A.png');
    expect(wall.category).toBe('Walls');

    const bridge = deduceCategoryAndTags('Forgotten_Adventures/Structures/Bridges/Wood_Bridge_01.jpg');
    expect(bridge.category).toBe('Structures');

    const table = deduceCategoryAndTags('Forgotten_Adventures/Furniture/Tables/Oak_Table_Round.png');
    expect(table.category).toBe('Furniture');

    const tree = deduceCategoryAndTags('Forgotten_Adventures/Nature/Trees/Pine_Tree_03.webp');
    expect(tree.category).toBe('Nature');

    const shadow = deduceCategoryAndTags('Forgotten_Adventures/Effects/Shadows/Tree_Shadow.png');
    expect(shadow.category).toBe('Effects');
  });

  it('2. Indexado recursivo de carpetas simuladas, soporte de cancelación y preservación de tablas existentes de Dexie', async () => {
    // Asegurar que la Biblioteca del juego (db.assets) existe y no se ve alterada
    await db.assets.put({
      id: 'game_lib_asset_1',
      name: 'Mapa de partida.png',
      type: 'map',
      mimeType: 'image/png',
      blob: new Blob(['x'], { type: 'image/png' }),
      tags: [],
      createdAt: Date.now()
    });

    const tree: Record<string, MockNode> = {
      Terrain: {
        kind: 'dir',
        children: {
          'Grass_01.webp': { kind: 'file', size: 120_000, lastModified: 1000 },
          Water: {
            kind: 'dir',
            children: {
              'River_Tile.png': { kind: 'file', size: 250_000, lastModified: 1001 }
            }
          }
        }
      },
      Furniture: {
        kind: 'dir',
        children: {
          Tables: {
            kind: 'dir',
            children: {
              'Tavern_Table.png': { kind: 'file', size: 80_000, lastModified: 1002 },
              'notes.txt': { kind: 'file', size: 500, lastModified: 1002 }
            }
          }
        }
      },
      Walls: {
        kind: 'dir',
        children: {
          'Stone_Wall_01.jpg': { kind: 'file', size: 90_000, lastModified: 1003 }
        }
      },
      '.DS_Store': { kind: 'file', size: 4096, lastModified: 1000 }
    };

    const handle = createMockDirectoryHandle('Forgotten_Adventures', tree);
    const folder = await addLocalAssetFolder(handle);
    const progressEvents: number[] = [];

    const res = await indexLocalFolder(
      { id: folder.id, name: folder.name, handle },
      {
        yieldBetweenBatches: false,
        onProgress: (p) => progressEvents.push(p.scannedFiles)
      }
    );

    expect(res.cancelled).toBe(false);
    expect(res.scannedFiles).toBe(4);
    expect(res.indexedNew).toBe(4);
    expect(res.updated).toBe(0);
    expect(res.skippedUnchanged).toBe(0);
    expect(res.removed).toBe(0);
    expect(res.totalBytes).toBe(120_000 + 250_000 + 80_000 + 90_000);
    expect(progressEvents.length).toBeGreaterThan(0);

    const indexed = await db.editorAssets.toArray();
    expect(indexed).toHaveLength(4);
    expect(indexed.find((a) => a.fileName === 'River_Tile.png')?.category).toBe('Water');
    expect(indexed.find((a) => a.fileName === 'Tavern_Table.png')?.category).toBe('Furniture');
    expect(indexed.find((a) => a.fileName === 'Stone_Wall_01.jpg')?.category).toBe('Walls');
    expect(indexed.find((a) => a.fileName === 'Grass_01.webp')?.category).toBe('Terrain');

    // Comprobar cancelación con AbortController
    const abortCtrl = new AbortController();
    abortCtrl.abort();
    const cancelledRes = await indexLocalFolder(
      { id: folder.id, name: folder.name, handle },
      { signal: abortCtrl.signal, yieldBetweenBatches: false }
    );
    expect(cancelledRes.cancelled).toBe(true);
    // Cancelar NO borra el índice previo
    expect(await db.editorAssets.count()).toBe(4);

    // La tabla existente `assets` del juego sigue intacta
    expect(await db.assets.get('game_lib_asset_1')).toBeDefined();
    await db.assets.delete('game_lib_asset_1');
  });

  it('3. Reindexado incremental: omite sin cambios, actualiza modificados (invalidando miniatura), añade nuevos y elimina borrados conservando favoritos', async () => {
    const initialTree: Record<string, MockNode> = {
      Nature: {
        kind: 'dir',
        children: {
          'Oak_Tree.png': { kind: 'file', size: 100_000, lastModified: 2000 },
          'Bush_Old.png': { kind: 'file', size: 50_000, lastModified: 2001 }
        }
      },
      Structures: {
        kind: 'dir',
        children: {
          'Tower_Roof.webp': { kind: 'file', size: 300_000, lastModified: 2002 }
        }
      }
    };

    const handle1 = createMockDirectoryHandle('Pack_FA', initialTree);
    const folder = await addLocalAssetFolder(handle1);
    await indexLocalFolder({ id: folder.id, name: folder.name, handle: handle1 }, { yieldBetweenBatches: false });

    const allBefore = await db.editorAssets.toArray();
    const oak = allBefore.find((a) => a.fileName === 'Oak_Tree.png')!;
    const roof = allBefore.find((a) => a.fileName === 'Tower_Roof.webp')!;
    const bush = allBefore.find((a) => a.fileName === 'Bush_Old.png')!;

    // Marcar favorito y reciente en Oak_Tree + cachear miniatura para Tower_Roof y Bush_Old
    await toggleEditorAssetFavorite(oak.id);
    await markEditorAssetRecentlyUsed(oak.id, 999_999);
    await toggleEditorAssetFavorite(roof.id);
    await db.editorThumbnails.bulkPut([
      {
        assetId: roof.id,
        blob: new Blob(['old-thumb']),
        width: 128,
        height: 128,
        sourceWidth: 512,
        sourceHeight: 512,
        lastModified: 2002,
        updatedAt: Date.now()
      },
      {
        assetId: bush.id,
        blob: new Blob(['bush-thumb']),
        width: 128,
        height: 128,
        sourceWidth: 256,
        sourceHeight: 256,
        lastModified: 2001,
        updatedAt: Date.now()
      }
    ]);

    // Segunda pasada: Oak_Tree sin cambios, Tower_Roof modificado, Bush_Old eliminado, Pine_New añadido
    const updatedTree: Record<string, MockNode> = {
      Nature: {
        kind: 'dir',
        children: {
          'Oak_Tree.png': { kind: 'file', size: 100_000, lastModified: 2000 },
          'Pine_New.webp': { kind: 'file', size: 110_000, lastModified: 3000 }
        }
      },
      Structures: {
        kind: 'dir',
        children: {
          'Tower_Roof.webp': { kind: 'file', size: 320_000, lastModified: 3005 }
        }
      }
    };

    const handle2 = createMockDirectoryHandle('Pack_FA', updatedTree);
    const res2 = await indexLocalFolder(
      { id: folder.id, name: folder.name, handle: handle2 },
      { yieldBetweenBatches: false }
    );

    expect(res2.skippedUnchanged).toBe(1); // Oak_Tree
    expect(res2.updated).toBe(1); // Tower_Roof
    expect(res2.indexedNew).toBe(1); // Pine_New
    expect(res2.removed).toBe(1); // Bush_Old
    expect(res2.totalAssets).toBe(3);

    const oakAfter = await db.editorAssets.get(oak.id);
    expect(oakAfter?.isFavorite).toBe(true);
    expect(oakAfter?.lastUsedAt).toBe(999_999);

    const roofAfter = await db.editorAssets.get(roof.id);
    expect(roofAfter?.sizeBytes).toBe(320_000);
    expect(roofAfter?.isFavorite).toBe(true); // Conserva favorito tras actualización
    // Miniatura obsoleta invalidada al cambiar el archivo
    expect(await db.editorThumbnails.get(roof.id)).toBeUndefined();
    // Archivo eliminado y su miniatura limpiados
    expect(await db.editorAssets.get(bush.id)).toBeUndefined();
    expect(await db.editorThumbnails.get(bush.id)).toBeUndefined();

    // Desconectar carpeta limpia sus assets del índice
    await removeLocalAssetFolder(folder.id);
    expect(await db.editorAssets.count()).toBe(0);
    expect(await db.editorFolders.count()).toBe(0);
  });

  it('4. Búsqueda instantánea, árbol de categorías, favoritos y usados recientemente', async () => {
    const tree: Record<string, MockNode> = {
      Furniture: {
        kind: 'dir',
        children: {
          Tables: {
            kind: 'dir',
            children: {
              'Oak_Tavern_Table.png': { kind: 'file', size: 40_000, lastModified: 100 },
              'Round_Wood_Table.png': { kind: 'file', size: 42_000, lastModified: 100 }
            }
          },
          Chairs: {
            kind: 'dir',
            children: {
              'Wooden_Chair.png': { kind: 'file', size: 15_000, lastModified: 100 }
            }
          }
        }
      },
      Terrain: {
        kind: 'dir',
        children: {
          Water: {
            kind: 'dir',
            children: {
              'Waterfall_Foam.webp': { kind: 'file', size: 95_000, lastModified: 100 }
            }
          }
        }
      }
    };

    const handle = createMockDirectoryHandle('FA', tree);
    const folder = await addLocalAssetFolder(handle);
    await indexLocalFolder({ id: folder.id, name: folder.name, handle }, { yieldBetweenBatches: false });

    const all = await db.editorAssets.toArray();
    const oakTable = all.find((a) => a.fileName === 'Oak_Tavern_Table.png')!;
    const waterfall = all.find((a) => a.fileName === 'Waterfall_Foam.webp')!;

    await toggleEditorAssetFavorite(oakTable.id);
    await markEditorAssetRecentlyUsed(oakTable.id, 1000);
    await markEditorAssetRecentlyUsed(waterfall.id, 2000);

    const refreshed = await db.editorAssets.toArray();

    // Árbol de categorías
    const catTree = buildCategoryTree(refreshed);
    const furnitureNode = catTree.find((n) => n.category === 'Furniture')!;
    expect(furnitureNode.count).toBe(3);
    expect(furnitureNode.subfolders.map((s) => s.label)).toEqual(['Chairs', 'Tables']);
    expect(catTree.find((n) => n.category === 'Water')?.count).toBe(1);

    // Búsqueda multi-palabra
    const searchRes = filterEditorAssets(refreshed, { query: 'tavern table' });
    expect(searchRes.map((a) => a.fileName)).toEqual(['Oak_Tavern_Table.png']);

    // Filtro por subcarpeta
    const chairsRes = filterEditorAssets(refreshed, {
      category: 'Furniture',
      folderPath: 'Furniture/Chairs'
    });
    expect(chairsRes.map((a) => a.fileName)).toEqual(['Wooden_Chair.png']);

    // Favoritos
    const favRes = filterEditorAssets(refreshed, { mode: 'favorites' });
    expect(favRes.map((a) => a.id)).toEqual([oakTable.id]);

    // Recientes ordenados del más reciente al más antiguo
    const recentRes = filterEditorAssets(refreshed, { mode: 'recent' });
    expect(recentRes.map((a) => a.id)).toEqual([waterfall.id, oakTable.id]);
  });

  it('5. Nunca llama a Supabase ni toca la Biblioteca del juego y cumple los textos/requisitos de UI de Fase 0', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    try {
      const handle = createMockDirectoryHandle('LocalPack', {
        Terrain: {
          kind: 'dir',
          children: { 'Dirt_01.png': { kind: 'file', size: 10_000, lastModified: 1 } }
        }
      });
      const folder = await addLocalAssetFolder(handle);
      await indexLocalFolder({ id: folder.id, name: folder.name, handle }, { yieldBetweenBatches: false });

      // Cero peticiones de red / Supabase durante todo el flujo
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }

    // Verificación estática: ningún archivo del Editor de Mapas importa Supabase ni cloudSync ni db.assets
    const root = process.cwd();
    const editorFiles = [
      'src/modules/mapEditor/editorAssetCategories.ts',
      'src/modules/mapEditor/localAssetIndexer.ts',
      'src/modules/mapEditor/editorAssetSearch.ts',
      'src/modules/mapEditor/localThumbnailService.ts',
      'src/ui/mapEditor/MapEditorApp.tsx',
      'src/ui/mapEditor/LocalAssetExplorer.tsx',
      'src/ui/mapEditor/VirtualizedAssetGrid.tsx',
      'src/ui/mapEditor/EmptyEditorCanvas.tsx'
    ];

    for (const rel of editorFiles) {
      const src = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(src).not.toMatch(/supabaseClient|from\s+['"].*cloudSync|from\s+['"].*cloudGameSync|db\.assets\b/);
    }

    const toolbarSrc = fs.readFileSync(path.join(root, 'src/ui/master/components/TopToolbar.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorApp.tsx'), 'utf8');
    const explorerSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/LocalAssetExplorer.tsx'), 'utf8');
    const gridSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/VirtualizedAssetGrid.tsx'), 'utf8');

    expect(toolbarSrc).toContain('Editor de mapas');
    expect(appSrc).toContain('Volver al tablero');
    expect(appSrc).toContain('Assets locales de este ordenador');
    expect(explorerSrc).toContain('Assets locales de este ordenador');
    expect(explorerSrc).toContain('El editor necesita Chrome o Edge');
    expect(explorerSrc).toContain('Añadir carpeta de assets');
    expect(explorerSrc).toContain('Reconectar carpeta');
    expect(explorerSrc).toContain('Cancelar');
    expect(gridSrc).toContain('data-virtualized-grid="true"');
  });

  it('6. Resultados progresivos: tras cada lote se actualizan editorAssets, árbol de categorías y contador/bytes de la carpeta', async () => {
    const terrainChildren: Record<string, MockNode> = {};
    const furnitureChildren: Record<string, MockNode> = {};
    const natureChildren: Record<string, MockNode> = {};

    for (let i = 1; i <= 50; i++) {
      terrainChildren[`Floor_${i}.webp`] = { kind: 'file', size: 10_000, lastModified: 1000 + i };
      furnitureChildren[`Chair_${i}.png`] = { kind: 'file', size: 20_000, lastModified: 2000 + i };
    }
    for (let i = 1; i <= 30; i++) {
      natureChildren[`Tree_${i}.png`] = { kind: 'file', size: 30_000, lastModified: 3000 + i };
    }

    const handle = createMockDirectoryHandle('Pack_Grande', {
      Terrain: { kind: 'dir', children: terrainChildren },
      Furniture: { kind: 'dir', children: furnitureChildren },
      Nature: { kind: 'dir', children: natureChildren }
    });

    const folder = await addLocalAssetFolder(handle);
    const batchSnapshots: Array<{
      batchSize: number;
      folderCount: number;
      folderBytes: number;
      dbCount: number;
      categoriesCount: number;
    }> = [];
    const accumulated: Map<string, any> = new Map();

    const res = await indexLocalFolder(
      { id: folder.id, name: folder.name, handle },
      {
        yieldBetweenBatches: false,
        firstBatchSize: 30,
        batchSize: 50,
        onBatchFlushed: (ev) => {
          for (const rec of ev.upsertedRecords) {
            accumulated.set(rec.id, rec);
          }
          batchSnapshots.push({
            batchSize: ev.upsertedRecords.length,
            folderCount: ev.assetCount,
            folderBytes: ev.totalBytes,
            dbCount: accumulated.size,
            categoriesCount: buildCategoryTree(Array.from(accumulated.values())).length
          });
        }
      }
    );

    expect(res.cancelled).toBe(false);
    expect(res.totalAssets).toBe(130);
    // Deben haberse emitido 3 lotes progresivos: 30 -> 80 -> 130
    expect(batchSnapshots.map((s) => s.folderCount)).toEqual([30, 80, 130]);
    expect(batchSnapshots[0].folderBytes).toBeGreaterThan(0);
    expect(batchSnapshots[1].folderBytes).toBeGreaterThan(batchSnapshots[0].folderBytes);
    expect(batchSnapshots[2].folderBytes).toBeGreaterThan(batchSnapshots[1].folderBytes);
    expect(batchSnapshots[2].categoriesCount).toBe(3);

    const savedFolder = await db.editorFolders.get(folder.id);
    expect(savedFolder?.indexStatus).toBe('complete');
    expect(savedFolder?.assetCount).toBe(130);
    expect(savedFolder?.totalBytes).toBe(50 * 10_000 + 50 * 20_000 + 30 * 30_000);
  });

  it('7. Indexado interrumpido (cancelar / cierre de pestaña) marca incomplete, permite Continuar indexado incremental y sigue en segundo plano al volver al tablero', async () => {
    // 7a. Interrupción tras el primer lote -> queda 'incomplete' y se reanuda incrementalmente
    const files100: Record<string, MockNode> = {};
    for (let i = 1; i <= 100; i++) {
      files100[`Tile_${i}.png`] = { kind: 'file', size: 5_000, lastModified: 5000 + i };
    }
    const handle = createMockDirectoryHandle('Pack_Interrumpido', {
      Terrain: { kind: 'dir', children: files100 }
    });
    const folder = await addLocalAssetFolder(handle);

    const abortCtrl = new AbortController();
    const partialRes = await indexLocalFolder(
      { id: folder.id, name: folder.name, handle },
      {
        signal: abortCtrl.signal,
        yieldBetweenBatches: false,
        firstBatchSize: 30,
        batchSize: 50,
        onBatchFlushed: (ev) => {
          if (ev.assetCount >= 30) {
            abortCtrl.abort();
          }
        }
      }
    );

    expect(partialRes.cancelled).toBe(true);
    expect(partialRes.totalAssets).toBe(30);

    const folderAfterCancel = await db.editorFolders.get(folder.id);
    expect(folderAfterCancel?.indexStatus).toBe('incomplete');
    expect(folderAfterCancel?.assetCount).toBe(30);
    expect(folderAfterCancel?.totalBytes).toBe(30 * 5_000);

    // "Continuar indexado" usa reindexado incremental: omite los 30 guardados y añade los 70 restantes
    const resumedRes = await indexLocalFolder(
      { id: folder.id, name: folder.name, handle },
      { yieldBetweenBatches: false, firstBatchSize: 30, batchSize: 50 }
    );
    expect(resumedRes.cancelled).toBe(false);
    expect(resumedRes.skippedUnchanged).toBe(30);
    expect(resumedRes.indexedNew).toBe(70);
    expect(resumedRes.totalAssets).toBe(100);
    expect((await db.editorFolders.get(folder.id))?.indexStatus).toBe('complete');

    // 7b. Cierre/recarga de pestaña a mitad: carpeta queda en 'indexing' en IndexedDB sin trabajo activo
    await db.editorFolders.update(folder.id, {
      indexStatus: 'indexing',
      assetCount: 0,
      totalBytes: 0
    });
    const reconciled = await reconcileInterruptedFolders(new Set());
    const recFolder = reconciled.find((f) => f.id === folder.id)!;
    expect(recFolder.indexStatus).toBe('incomplete');
    expect(recFolder.assetCount).toBe(100);
    expect(recFolder.totalBytes).toBe(100 * 5_000);

    // 7c. Al salir al tablero ("Volver al tablero"), el explorador se desuscribe pero el indexado sigue en segundo plano
    const bgFiles: Record<string, MockNode> = {};
    for (let i = 1; i <= 60; i++) {
      bgFiles[`Prop_${i}.webp`] = { kind: 'file', size: 8_000, lastModified: 8000 + i };
    }
    const bgHandle = createMockDirectoryHandle('Pack_SegundoPlano', {
      Furniture: { kind: 'dir', children: bgFiles }
    });
    const bgFolder = await addLocalAssetFolder(bgHandle);

    const unsub = localIndexingManager.subscribe({
      onProgress: () => {}
    });
    const bgPromise = localIndexingManager.startFolderIndex(
      { id: bgFolder.id, name: bgFolder.name, handle: bgHandle },
      { firstBatchSize: 20, batchSize: 20 }
    );
    // Simular desmontaje de LocalAssetExplorer al pulsar "Volver al tablero"
    unsub();

    const bgResult = await bgPromise;
    expect(bgResult.cancelled).toBe(false);
    expect(bgResult.totalAssets).toBe(60);
    expect((await db.editorFolders.get(bgFolder.id))?.indexStatus).toBe('complete');

    // 7d. Verificación de textos de UI requeridos
    const explorerSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/ui/mapEditor/LocalAssetExplorer.tsx'),
      'utf8'
    );
    expect(explorerSrc).toContain('Indexado incompleto:');
    expect(explorerSrc).toContain('Continuar indexado');
    expect(explorerSrc).toContain('onBatchFlushed');
    expect(explorerSrc).toContain('reconcileInterruptedFolders');
    expect(explorerSrc).toContain('el indexado sigue en segundo plano');
  });
});
