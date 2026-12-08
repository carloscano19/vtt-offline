import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db } from '../src/db/dexie';
import {
  createAndSaveEditorMap,
  duplicateEditorMap,
  getEditorMap,
  saveEditorMap
} from '../src/modules/mapEditor/editorMapStorage';
import { EditorHistoryStack } from '../src/modules/mapEditor/editorHistory';
import {
  buildPathRibbonMeshData,
  createEditorPathShape,
  findTopmostPathAt,
  samplePathSpline,
  simplifyFreehandPathPoints,
  translateEditorPath,
  updateEditorPathPoint
} from '../src/modules/mapEditor/pathSplineEngine';

describe('Editor de Mapas — Herramienta de Caminos (paths)', () => {
  beforeEach(async () => {
    await db.editorMaps.clear();
  });

  it('1. Crear camino arrastrando (simplificación + spline suave + malla de cinta continua con UVs e inversión de lado)', () => {
    // Simular un trazo denso arrastrado a mano alzada en forma de S (60 muestras)
    const rawDrag: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < 60; i++) {
      const t = i / 59;
      rawDrag.push({
        x: 200 + t * 2400,
        y: 800 + Math.sin(t * Math.PI * 2) * 320
      });
    }

    const controlPoints = simplifyFreehandPathPoints(rawDrag, 40, 16);
    // Reduce 60 muestras densas a un conjunto limpio y editable de puntos de control
    expect(controlPoints.length).toBeGreaterThanOrEqual(4);
    expect(controlPoints.length).toBeLessThan(20);
    expect(controlPoints[0]).toEqual(rawDrag[0]);
    expect(controlPoints[controlPoints.length - 1]).toEqual(rawDrag[rawDrag.length - 1]);

    const draggedPath = createEditorPathShape({
      points: controlPoints,
      assetRef: {
        folderId: 'folder_fa',
        relativePath: 'textures/paths/Cobble_Road_01.webp',
        name: 'Cobble Road 01'
      },
      widthPx: 256, // alto natural de la textura
      scale: 1,
      flipSide: false
    });

    // Generar malla de cinta continua deformada a lo largo de la curva
    const ribbon = buildPathRibbonMeshData(draggedPath.points, {
      widthPx: draggedPath.widthPx,
      scale: draggedPath.scale,
      textureWidth: 1024,
      textureHeight: 256,
      flipSide: false
    });
    expect(ribbon).not.toBeNull();
    expect(ribbon!.effectiveWidthPx).toBe(256);
    expect(ribbon!.totalLength).toBeGreaterThan(2400);
    // La coordenada U crece de 0 hasta totalLength / 1024 (> 2 repeticiones continuas a lo largo de la curva)
    expect(ribbon!.uvs[0]).toBe(0);
    const lastU = ribbon!.uvs[ribbon!.uvs.length - 2];
    expect(lastU).toBeGreaterThan(2.3);
    // V izquierdo = 0, V derecho = 1
    expect(ribbon!.uvs[1]).toBe(0);
    expect(ribbon!.uvs[3]).toBe(1);
    // Geometría triangular válida
    expect(ribbon!.indices.length).toBe((ribbon!.sampledPoints.length - 1) * 6);

    // Escala 1.5x ajusta el ancho efectivo a 384 px
    const scaledRibbon = buildPathRibbonMeshData(draggedPath.points, {
      widthPx: draggedPath.widthPx,
      scale: 1.5,
      textureWidth: 1024,
      textureHeight: 256,
      flipSide: true
    });
    expect(scaledRibbon!.effectiveWidthPx).toBe(384);
    // Invertir lado (flipSide = true) intercambia V: izquierdo = 1, derecho = 0
    expect(scaledRibbon!.uvs[1]).toBe(1);
    expect(scaledRibbon!.uvs[3]).toBe(0);
  });

  it('2. Crear camino punto a punto, seleccionar, editar puntos de control, ancho, escala, textura, invertir lado y borrar', () => {
    const pointByPoint = createEditorPathShape({
      points: [
        { x: 300, y: 300 },
        { x: 900, y: 450 },
        { x: 1500, y: 300 },
        { x: 2000, y: 700 }
      ],
      assetRef: {
        folderId: 'folder_fa',
        relativePath: 'textures/paths/Cliff_Edge_01.png',
        name: 'Cliff Edge 01'
      },
      widthPx: 192,
      scale: 1,
      flipSide: false
    });

    // Spline suave pasa por los puntos de control y genera muestras intermedias
    const sampled = samplePathSpline(pointByPoint.points, 12, false);
    expect(sampled.length).toBeGreaterThan(30);

    // Hit-test selecciona el camino al hacer clic sobre la curva y devuelve null lejos
    expect(findTopmostPathAt([pointByPoint], 900, 460)?.id).toBe(pointByPoint.id);
    expect(findTopmostPathAt([pointByPoint], 900, 1200)).toBeNull();

    // Mover punto de control #1
    const movedPoint = updateEditorPathPoint(pointByPoint, 1, 900, 800);
    expect(movedPoint.points[1]).toEqual({ x: 900, y: 800 });
    expect(findTopmostPathAt([movedPoint], 900, 800)?.id).toBe(pointByPoint.id);

    // Trasladar camino completo
    const translated = translateEditorPath(movedPoint, 100, -50);
    expect(translated.points[0]).toEqual({ x: 400, y: 250 });

    // Cambiar ancho, escala, textura e invertir lado
    const edited = {
      ...translated,
      widthPx: 320,
      scale: 1.25,
      flipSide: true,
      assetRef: {
        folderId: 'folder_fa',
        relativePath: 'textures/paths/Stone_Path_02.webp',
        name: 'Stone Path 02'
      }
    };
    const editedRibbon = buildPathRibbonMeshData(edited.points, {
      widthPx: edited.widthPx,
      scale: edited.scale,
      textureWidth: 1024,
      textureHeight: 320,
      flipSide: edited.flipSide
    });
    expect(editedRibbon!.effectiveWidthPx).toBe(400);
    expect(editedRibbon!.uvs[1]).toBe(1);
    expect(editedRibbon!.uvs[3]).toBe(0);

    // Borrar camino
    const afterDelete = [edited].filter((p) => p.id !== edited.id);
    expect(afterDelete).toHaveLength(0);
  });

  it('3. Deshacer y rehacer caminos (crear, mover punto, cambiar ancho/invertir y borrar)', async () => {
    const doc = await createAndSaveEditorMap({ name: 'Mapa con caminos' });
    const history = new EditorHistoryStack(30);

    const pathA = createEditorPathShape({
      points: [
        { x: 200, y: 200 },
        { x: 700, y: 500 },
        { x: 1200, y: 250 }
      ],
      assetRef: { folderId: 'f1', relativePath: 'textures/paths/dirt.webp', name: 'Dirt' },
      widthPx: 256,
      scale: 1
    });

    // 1. Añadir camino
    history.push({ terrain: doc.terrain, floorPatterns: doc.floorPatterns, paths: doc.paths });
    doc.paths = [pathA];
    expect(doc.paths).toHaveLength(1);

    // 2. Mover punto de control y cambiar ancho + invertir lado
    history.push({ terrain: doc.terrain, floorPatterns: doc.floorPatterns, paths: doc.paths });
    doc.paths = [
      {
        ...updateEditorPathPoint(pathA, 1, 700, 900),
        widthPx: 384,
        flipSide: true
      }
    ];
    expect(doc.paths[0].points[1].y).toBe(900);
    expect(doc.paths[0].widthPx).toBe(384);
    expect(doc.paths[0].flipSide).toBe(true);

    // 3. Borrar camino
    history.push({ terrain: doc.terrain, floorPatterns: doc.floorPatterns, paths: doc.paths });
    doc.paths = [];
    expect(doc.paths).toHaveLength(0);

    // Deshacer borrado -> reaparece editado
    const u1 = history.undo({ terrain: doc.terrain, floorPatterns: doc.floorPatterns, paths: doc.paths })!;
    doc.paths = u1.paths || [];
    expect(doc.paths).toHaveLength(1);
    expect(doc.paths[0].widthPx).toBe(384);
    expect(doc.paths[0].flipSide).toBe(true);
    expect(doc.paths[0].points[1].y).toBe(900);

    // Deshacer edición -> vuelve a 256 px, flipSide false y punto original (700, 500)
    const u2 = history.undo({ terrain: doc.terrain, floorPatterns: doc.floorPatterns, paths: doc.paths })!;
    doc.paths = u2.paths || [];
    expect(doc.paths[0].widthPx).toBe(256);
    expect(doc.paths[0].flipSide).toBe(false);
    expect(doc.paths[0].points[1].y).toBe(500);

    // Deshacer creación -> 0 caminos
    const u3 = history.undo({ terrain: doc.terrain, floorPatterns: doc.floorPatterns, paths: doc.paths })!;
    doc.paths = u3.paths || [];
    expect(doc.paths).toHaveLength(0);

    // Rehacer creación + edición -> restaura estado editado
    const r1 = history.redo({ terrain: doc.terrain, floorPatterns: doc.floorPatterns, paths: doc.paths })!;
    doc.paths = r1.paths || [];
    expect(doc.paths).toHaveLength(1);

    const r2 = history.redo({ terrain: doc.terrain, floorPatterns: doc.floorPatterns, paths: doc.paths })!;
    doc.paths = r2.paths || [];
    expect(doc.paths[0].widthPx).toBe(384);
    expect(doc.paths[0].flipSide).toBe(true);
    expect(doc.paths[0].points[1].y).toBe(900);
  });

  it('4. Persistencia en Dexie (editorMaps): guarda, recupera al abrir el mapa, duplica sin copiar imágenes y sin llamadas a Supabase', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const created = await createAndSaveEditorMap({ name: 'Ruta de la Montaña' });
      created.paths = [
        createEditorPathShape({
          points: [
            { x: 120, y: 240 },
            { x: 640, y: 520 },
            { x: 1400, y: 380 }
          ],
          assetRef: {
            folderId: 'ed_folder_local',
            relativePath: 'textures/paths/Mountain_Trail.webp',
            name: 'Mountain Trail'
          },
          widthPx: 220,
          scale: 1.4,
          flipSide: true,
          closed: false,
          opacity: 0.9
        })
      ];

      await saveEditorMap(created);

      // Reabrir desde Dexie
      const reopened = await getEditorMap(created.id);
      expect(reopened).toBeDefined();
      expect(reopened!.paths).toHaveLength(1);
      const savedPath = reopened!.paths![0];
      expect(savedPath.assetRef).toEqual({
        folderId: 'ed_folder_local',
        relativePath: 'textures/paths/Mountain_Trail.webp',
        name: 'Mountain Trail'
      });
      expect(savedPath.points).toEqual([
        { x: 120, y: 240 },
        { x: 640, y: 520 },
        { x: 1400, y: 380 }
      ]);
      expect(savedPath.widthPx).toBe(220);
      expect(savedPath.scale).toBe(1.4);
      expect(savedPath.flipSide).toBe(true);
      expect(savedPath.opacity).toBe(0.9);

      // Duplicar mapa copia los caminos de forma independiente
      const copy = await duplicateEditorMap(created.id);
      expect(copy!.paths).toHaveLength(1);
      copy!.paths![0].points[0].x = 999;
      await saveEditorMap(copy!);
      const originalCheck = await getEditorMap(created.id);
      expect(originalCheck!.paths![0].points[0].x).toBe(120);

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }

    // Verificación estática de UI y aislamiento local
    const root = process.cwd();
    const splineSrc = fs.readFileSync(
      path.join(root, 'src/modules/mapEditor/pathSplineEngine.ts'),
      'utf8'
    );
    const panelSrc = fs.readFileSync(
      path.join(root, 'src/ui/mapEditor/MapEditorToolsPanel.tsx'),
      'utf8'
    );
    const canvasSrc = fs.readFileSync(
      path.join(root, 'src/ui/mapEditor/MapEditorCanvas.tsx'),
      'utf8'
    );

    expect(splineSrc).not.toMatch(/supabaseClient|from\s+['"].*cloudSync|db\.assets\b/);
    expect(panelSrc).toContain('Caminos');
    expect(panelSrc).toContain('Arrastrar');
    expect(panelSrc).toContain('Puntos');
    expect(panelSrc).toContain('Invertir lado');
    expect(panelSrc).toContain('Ancho base');
    expect(canvasSrc).toContain('MeshGeometry');
    expect(canvasSrc).toContain('buildPathRibbonMeshData');
  });
});
