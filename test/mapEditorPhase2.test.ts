import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../src/db/dexie';
import {
  createAndSaveEditorMap,
  duplicateEditorMap,
  getEditorMap,
  saveEditorMap
} from '../src/modules/mapEditor/editorMapStorage';
import { EditorHistoryStack } from '../src/modules/mapEditor/editorHistory';
import { createRectanglePoints } from '../src/modules/mapEditor/floorPatternHelpers';
import { samplePathSpline } from '../src/modules/mapEditor/pathSplineEngine';
import {
  collectOtherShapeVertices,
  constrainAngle45,
  curveSegmentThroughMidpoint,
  evalQuadBezier,
  expandShapeToPolyline,
  getSegmentVisualMidpoint,
  insertPointOnShapeSegment,
  removePointFromShape,
  snapPointToGridAndShapes,
  toggleShapeClosedState,
  updateSegmentCurveHandle
} from '../src/modules/mapEditor/shapeEditingEngine';
import {
  buildWallRibbonMeshes,
  computeMapLineOfSightOverlay,
  computeWallSolidSegments,
  createEditorPortalShape,
  createEditorWallShape,
  reprojectPortalsAfterWallEdit,
  snapPortalToNearestWall,
  splitWallAtPoint,
  syncWallsSolidSegmentsWithPortals,
  updatePortalProperties
} from '../src/modules/mapEditor/wallAndPortalEngine';
import {
  applyCaveBrushStroke,
  rebuildCaveContoursAndSolids,
  worldToCaveMaskCoords
} from '../src/modules/mapEditor/caveEngine';

const SAMPLE_WALL_REF = {
  folderId: 'folder_fa',
  relativePath: 'textures/walls/Stone_Wall_01.webp',
  name: 'Stone Wall 01'
};

const SAMPLE_PORTAL_REF = {
  folderId: 'folder_fa',
  relativePath: 'textures/portals/Wooden_Door_01.png',
  name: 'Wooden Door 01'
};

const SAMPLE_WINDOW_REF = {
  folderId: 'folder_fa',
  relativePath: 'textures/portals/Glass_Window_01.png',
  name: 'Glass Window 01'
};

describe('Editor de Mapas — Fase 2: Formas comunes, Paredes, Cuevas, Puertas/Ventanas y Líneas de visión', () => {
  beforeEach(async () => {
    await db.editorMaps.clear();
  });

  it('1. Imán a la cuadrícula (esquinas, centros de lado, centros de casilla y vértices de otras formas) + ángulos 0°/45°/90° con Shift', () => {
    const ppg = 256;
    const otherPoints = collectOtherShapeVertices(
      {
        walls: [
          {
            id: 'w1',
            points: [
              { x: 100, y: 100 },
              { x: 600, y: 100 }
            ]
          }
        ]
      },
      'w2'
    );

    // Imán a esquina de cuadrícula (256, 256)
    const snapCorner = snapPointToGridAndShapes(
      { x: 263, y: 249 },
      {
        enabled: true,
        pixelsPerGrid: ppg,
        vertexSnapRadiusPx: 30,
        otherPoints
      }
    );
    expect(snapCorner.kind).toBe('corner');
    expect({ x: snapCorner.x, y: snapCorner.y }).toEqual({ x: 256, y: 256 });

    // Imán a centro de lado horizontal (384, 256)
    const snapEdge = snapPointToGridAndShapes(
      { x: 380, y: 260 },
      {
        enabled: true,
        pixelsPerGrid: ppg,
        vertexSnapRadiusPx: 30
      }
    );
    expect(snapEdge.kind).toBe('edge_mid');
    expect({ x: snapEdge.x, y: snapEdge.y }).toEqual({ x: 384, y: 256 });

    // Imán a centro de casilla (128, 128)
    const snapCenter = snapPointToGridAndShapes(
      { x: 132, y: 122 },
      {
        enabled: true,
        pixelsPerGrid: ppg,
        vertexSnapRadiusPx: 30
      }
    );
    expect(snapCenter.kind).toBe('cell_center');
    expect({ x: snapCenter.x, y: snapCenter.y }).toEqual({ x: 128, y: 128 });

    // Prioridad a vértice de otra forma (100, 100)
    const snapVertex = snapPointToGridAndShapes(
      { x: 105, y: 104 },
      {
        enabled: true,
        pixelsPerGrid: ppg,
        vertexSnapRadiusPx: 30,
        otherPoints
      }
    );
    expect(snapVertex.kind).toBe('vertex');
    expect({ x: snapVertex.x, y: snapVertex.y }).toEqual({ x: 100, y: 100 });

    // Imán desactivado devuelve el punto sin alterar
    const noSnap = snapPointToGridAndShapes(
      { x: 263, y: 249 },
      {
        enabled: false,
        pixelsPerGrid: ppg
      }
    );
    expect(noSnap.kind).toBe('none');
    expect({ x: noSnap.x, y: noSnap.y }).toEqual({ x: 263, y: 249 });

    // Shift: restringir a ángulos de 0°, 45°, 90°
    const anchor = { x: 200, y: 200 };
    const horiz = constrainAngle45(anchor, { x: 400, y: 215 });
    expect(Math.abs(horiz.y - 200)).toBeLessThan(0.01);
    expect(horiz.x).toBeGreaterThan(390);

    const diag = constrainAngle45(anchor, { x: 350, y: 340 });
    expect(Math.abs(diag.x - 200 - (diag.y - 200))).toBeLessThan(0.01);

    const vert = constrainAngle45(anchor, { x: 210, y: 450 });
    expect(Math.abs(vert.x - 200)).toBeLessThan(0.01);
    expect(vert.y).toBeGreaterThan(440);
  });

  it('2. Herramientas de forma comunes: curvar tramo por punto medio, añadir/quitar puntos, abrir/cerrar y dividir pared', () => {
    const wall = createEditorWallShape({
      points: [
        { x: 0, y: 200 },
        { x: 400, y: 200 },
        { x: 400, y: 600 }
      ],
      closed: false,
      assetRef: SAMPLE_WALL_REF
    });

    // Curvar el tramo 0 arrastrando su punto medio a (200, 50)
    const curves0 = curveSegmentThroughMidpoint(wall.points, 0, wall.closed, { x: 200, y: 50 }, wall.segmentCurves);
    const curved = { ...wall, segmentCurves: curves0 };
    expect(curved.segmentCurves?.[0]).toBeDefined();

    // El punto visual medio de la curva debe coincidir con (200, 50)
    const mid = getSegmentVisualMidpoint(curved.points, 0, curved.closed, curved.segmentCurves);
    expect(mid!.x).toBeCloseTo(200, 2);
    expect(mid!.y).toBeCloseTo(50, 2);

    // Mover el tirador Bézier directamente
    const tweakedCurves = updateSegmentCurveHandle(curved.segmentCurves, 0, { x: 200, y: -200 });
    const tweaked = { ...curved, segmentCurves: tweakedCurves };
    const midAfterHandle = evalQuadBezier(
      tweaked.points[0],
      tweaked.segmentCurves![0].cp,
      tweaked.points[1],
      0.5
    );
    expect(midAfterHandle.y).toBeCloseTo(0, 2);

    // Expansión a polilínea muestrea el tramo curvo en múltiples puntos
    const expanded = expandShapeToPolyline(tweaked.points, tweaked.closed, tweaked.segmentCurves, 12);
    expect(expanded.length).toBeGreaterThan(12);

    // Añadir punto en el tramo curvo (subdivisión de Casteljau conserva ambos subtramos curvos)
    const inserted = insertPointOnShapeSegment(curved, 0, mid!, 0.5);
    expect(inserted.points).toHaveLength(4);
    expect(inserted.points[1].x).toBeCloseTo(200, 1);
    expect(inserted.points[1].y).toBeCloseTo(50, 1);
    expect(inserted.segmentCurves?.[0]).toBeDefined();
    expect(inserted.segmentCurves?.[1]).toBeDefined();

    // Quitar punto #1 deja 3 puntos de nuevo
    const removed = removePointFromShape(inserted, 1, 2);
    expect(removed.points).toHaveLength(3);

    // Cerrar y abrir forma
    const closedWall = toggleShapeClosedState(wall);
    expect(closedWall.closed).toBe(true);
    const reopenedWall = toggleShapeClosedState(closedWall);
    expect(reopenedWall.closed).toBe(false);

    // Dividir pared abierta por vértice interior #1 -> 2 paredes independientes
    const splitOpen = splitWallAtPoint(wall, 1);
    expect(splitOpen).not.toBeNull();
    expect(splitOpen).toHaveLength(2);
    expect(splitOpen![0].points).toEqual([
      { x: 0, y: 200 },
      { x: 400, y: 200 }
    ]);
    expect(splitOpen![1].points).toEqual([
      { x: 400, y: 200 },
      { x: 400, y: 600 }
    ]);

    // Dividir pared cerrada por un vértice -> se abre por ese vértice
    const splitClosed = splitWallAtPoint(closedWall, 1);
    expect(splitClosed).not.toBeNull();
    expect(splitClosed).toHaveLength(1);
    expect(splitClosed![0].closed).toBe(false);
    expect(splitClosed![0].points[0]).toEqual({ x: 400, y: 200 });

    // También los caminos respetan segmentCurves al muestrear el spline
    const curvedPathSample = samplePathSpline(
      [
        { x: 0, y: 0 },
        { x: 400, y: 0 }
      ],
      10,
      false,
      { 0: { cp: { x: 200, y: -200 } } }
    );
    expect(curvedPathSample.some((pt) => pt.y < -80)).toBe(true);
  });

  it('3. Paredes: rectas, sala rectangular y curvas Bézier generan solidSegments precisos y cinta con esquinas limpias', () => {
    // Sala rectangular cerrada
    const roomPts = createRectanglePoints({ x: 256, y: 256 }, { x: 1024, y: 768 });
    const roomWall = createEditorWallShape({
      points: roomPts,
      closed: true,
      assetRef: SAMPLE_WALL_REF,
      thicknessPx: 48,
      castShadow: true
    });
    expect(roomWall.solidSegments).toHaveLength(4);

    // Malla de cinta con esquinas limpias y sombra activada
    const meshes = buildWallRibbonMeshes(roomWall, [], 512, 64);
    expect(meshes).toHaveLength(1);
    expect(meshes[0].positions.length).toBeGreaterThan(16);
    expect(meshes[0].indices.length).toBeGreaterThanOrEqual(24);
    expect(roomWall.castShadow).toBe(true);

    // Pared con tramo curvo: los segmentos sólidos aproximan la curva en varios subtramos
    const baseWall = createEditorWallShape({
      points: [
        { x: 0, y: 0 },
        { x: 600, y: 0 }
      ],
      closed: false,
      assetRef: SAMPLE_WALL_REF
    });
    const curvedWall = {
      ...baseWall,
      segmentCurves: curveSegmentThroughMidpoint(baseWall.points, 0, false, { x: 300, y: 180 })
    };
    const curvedSolids = computeWallSolidSegments(curvedWall, []);
    expect(curvedSolids.length).toBeGreaterThanOrEqual(8);
    // Algún segmento sólido pasa cerca del vértice de la curva (y ~ 180)
    expect(curvedSolids.some((s) => s.p1.y > 160 || s.p2.y > 160)).toBe(true);
  });

  it('4. Cuevas orgánicas: pintar crea contorno irregular y segmentos sólidos automáticos; borrar recorta/limpia', async () => {
    const doc = await createAndSaveEditorMap({ name: 'Caverna', cols: 20, rows: 15, pixelsPerGrid: 256 });
    const cave = doc.caves!;

    const p0 = worldToCaveMaskCoords(1200, 1200, doc.cols, doc.rows, doc.pixelsPerGrid, cave);
    const p1 = worldToCaveMaskCoords(2400, 1400, doc.cols, doc.rows, doc.pixelsPerGrid, cave);
    const radiusMaskPx = ((2.5 * doc.pixelsPerGrid * 0.5) / (doc.cols * doc.pixelsPerGrid)) * cave.maskWidth;

    const painted = applyCaveBrushStroke(cave, {
      x0: p0.mx,
      y0: p0.my,
      x1: p1.mx,
      y1: p1.my,
      radiusMaskPx,
      mode: 'paint'
    });
    expect(painted).toBe(true);

    const rebuilt = rebuildCaveContoursAndSolids(cave, doc.cols, doc.rows, doc.pixelsPerGrid);
    expect(rebuilt.contours.length).toBeGreaterThanOrEqual(1);
    expect(rebuilt.solidSegments.length).toBeGreaterThanOrEqual(6);
    expect(rebuilt.contours[0].length).toBeGreaterThanOrEqual(6);

    // Borrar toda el área pintada con la goma de cueva limpia contornos y segmentos sólidos
    applyCaveBrushStroke(cave, {
      x0: p0.mx,
      y0: p0.my,
      x1: p1.mx,
      y1: p1.my,
      radiusMaskPx: radiusMaskPx * 2.5,
      mode: 'erase'
    });
    const afterErase = rebuildCaveContoursAndSolids(cave, doc.cols, doc.rows, doc.pixelsPerGrid);
    expect(afterErase.contours).toHaveLength(0);
    expect(afterErase.solidSegments).toHaveLength(0);
  });

  it('5. Puertas y ventanas: imantan a la pared, cortan el tramo sólido, lo recomponen al borrar y diferencian luz (puerta vs ventana)', () => {
    const wall = createEditorWallShape({
      points: [
        { x: 0, y: 512 },
        { x: 1024, y: 512 }
      ],
      closed: false,
      assetRef: SAMPLE_WALL_REF
    });
    expect(wall.solidSegments).toHaveLength(1);
    expect(wall.solidSegments![0].p1).toEqual({ x: 0, y: 512 });
    expect(wall.solidSegments![0].p2).toEqual({ x: 1024, y: 512 });

    // Imantar puerta cerca del centro de la pared (512, 530)
    const snap = snapPortalToNearestWall([wall], 512, 530, 256, 120);
    expect(snap).not.toBeNull();
    expect(snap!.wallId).toBe(wall.id);
    expect(snap!.x).toBeCloseTo(512, 1);
    expect(snap!.y).toBeCloseTo(512, 1);
    expect(Math.abs(snap!.angleRad)).toBeLessThan(0.01);

    // Crear puerta cerrada de 256 px de ancho -> corta la pared en [0..384] y [640..1024]
    const door = createEditorPortalShape({
      snap: snap!,
      kind: 'door',
      assetRef: SAMPLE_PORTAL_REF,
      widthPx: 256,
      isOpen: false,
      flipped180: false
    });
    expect(door.bounds[0].x).toBeCloseTo(384, 1);
    expect(door.bounds[1].x).toBeCloseTo(640, 1);
    expect(door.blocksLight).toBe(true);

    const [cutWall] = syncWallsSolidSegmentsWithPortals([wall], [door]);
    expect(cutWall.solidSegments).toHaveLength(2);
    expect(cutWall.solidSegments![0].p1.x).toBeCloseTo(0, 1);
    expect(cutWall.solidSegments![0].p2.x).toBeCloseTo(384, 1);
    expect(cutWall.solidSegments![1].p1.x).toBeCloseTo(640, 1);
    expect(cutWall.solidSegments![1].p2.x).toBeCloseTo(1024, 1);

    // También la cinta visual de la pared se parte en 2 mallas alrededor de la puerta
    const cutMeshes = buildWallRibbonMeshes(cutWall, [door], 512, 64);
    expect(cutMeshes).toHaveLength(2);

    // Colocar además una ventana en x=832 (ancho 128 px) -> corta el segundo tramo en [640..768] y [896..1024]
    const winSnap = snapPortalToNearestWall([wall], 832, 512, 128, 120)!;
    const win = createEditorPortalShape({
      snap: winSnap,
      kind: 'window',
      assetRef: SAMPLE_WINDOW_REF,
      widthPx: 128,
      isOpen: false,
      flipped180: false
    });
    expect(win.blocksLight).toBe(false);

    const [doubleCutWall] = syncWallsSolidSegmentsWithPortals([wall], [door, win]);
    expect(doubleCutWall.solidSegments).toHaveLength(3);

    // Vista Líneas de visión: rojo = sólidos, azul = puertas, verde claro = ventanas
    const losOverlay = computeMapLineOfSightOverlay({
      walls: [doubleCutWall],
      portals: [door, win]
    });
    expect(losOverlay.solidSegments).toHaveLength(3);
    expect(losOverlay.doors).toHaveLength(1);
    expect(losOverlay.doors[0].blocksLight).toBe(true); // puerta cerrada bloquea luz
    expect(losOverlay.windows).toHaveLength(1);
    expect(losOverlay.windows[0].blocksLight).toBe(false); // ventana deja pasar luz

    // Abrir puerta + girar 180° -> ya no bloquea luz y mantiene bounds
    const openedDoor = updatePortalProperties(door, { isOpen: true, flipped180: true });
    expect(openedDoor.flipped180).toBe(true);
    const losOpened = computeMapLineOfSightOverlay({
      walls: [doubleCutWall],
      portals: [openedDoor, win]
    });
    expect(losOpened.doors[0].blocksLight).toBe(false);

    // Editar pared (moverla verticalmente +100 px) reproyecta los portales sobre la nueva pared
    const movedWall = {
      ...wall,
      points: [
        { x: 0, y: 612 },
        { x: 1024, y: 612 }
      ]
    };
    const reprojected = reprojectPortalsAfterWallEdit([movedWall], [openedDoor]);
    expect(reprojected[0].y).toBeCloseTo(612, 1);

    // BORRAR todos los portales -> la pared se recompone/cierra automáticamente a 1 tramo completo
    const [healedWall] = syncWallsSolidSegmentsWithPortals([wall], []);
    expect(healedWall.solidSegments).toHaveLength(1);
    expect(healedWall.solidSegments![0].p1).toEqual({ x: 0, y: 512 });
    expect(healedWall.solidSegments![0].p2).toEqual({ x: 1024, y: 512 });
  });

  it('6. Persistencia en Dexie (editorMaps) y Deshacer/Rehacer con paredes, cuevas, portales y tramos curvos', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const doc = await createAndSaveEditorMap({ name: 'Mazmorra Fase 2', cols: 24, rows: 16 });
      const history = new EditorHistoryStack(30);

      // 1. Añadir pared con un tramo curvo
      let wall = createEditorWallShape({
        points: [
          { x: 256, y: 256 },
          { x: 1280, y: 256 },
          { x: 1280, y: 1024 }
        ],
        closed: false,
        assetRef: SAMPLE_WALL_REF,
        thicknessPx: 56,
        castShadow: true
      });
      wall = {
        ...wall,
        segmentCurves: curveSegmentThroughMidpoint(wall.points, 0, false, { x: 768, y: 128 })
      };
      wall = { ...wall, solidSegments: computeWallSolidSegments(wall, []) };

      history.push({
        terrain: doc.terrain,
        floorPatterns: doc.floorPatterns,
        paths: doc.paths,
        walls: doc.walls,
        caves: doc.caves,
        portals: doc.portals
      });
      doc.walls = [wall];

      // 2. Colocar puerta en el tramo recto (x=1280, y=640)
      const doorSnap = snapPortalToNearestWall(doc.walls, 1280, 640, 256, 120)!;
      const door = createEditorPortalShape({
        snap: doorSnap,
        kind: 'door',
        assetRef: SAMPLE_PORTAL_REF,
        widthPx: 256,
        isOpen: false,
        flipped180: false
      });

      history.push({
        terrain: doc.terrain,
        floorPatterns: doc.floorPatterns,
        paths: doc.paths,
        walls: doc.walls,
        caves: doc.caves,
        portals: doc.portals
      });
      doc.portals = [door];
      doc.walls = syncWallsSolidSegmentsWithPortals(doc.walls, doc.portals);

      // 3. Pintar cueva
      const cPt = worldToCaveMaskCoords(2200, 2000, doc.cols, doc.rows, doc.pixelsPerGrid, doc.caves!);
      applyCaveBrushStroke(doc.caves!, {
        x0: cPt.mx,
        y0: cPt.my,
        x1: cPt.mx + 15,
        y1: cPt.my + 8,
        radiusMaskPx: 14,
        mode: 'paint'
      });
      rebuildCaveContoursAndSolids(doc.caves!, doc.cols, doc.rows, doc.pixelsPerGrid);
      doc.snapToGrid = false;
      doc.showLineOfSight = true;

      await saveEditorMap(doc);

      // Reabrir desde Dexie y comprobar todos los campos de Fase 2
      const reopened = await getEditorMap(doc.id);
      expect(reopened).toBeDefined();
      expect(reopened!.walls).toHaveLength(1);
      expect(reopened!.walls![0].segmentCurves?.[0]).toBeDefined();
      expect(reopened!.walls![0].solidSegments!.length).toBeGreaterThan(2);
      expect(reopened!.portals).toHaveLength(1);
      expect(reopened!.portals![0].kind).toBe('door');
      expect(reopened!.portals![0].bounds).toHaveLength(2);
      expect(reopened!.caves!.contours.length).toBeGreaterThanOrEqual(1);
      expect(reopened!.caves!.solidSegments.length).toBeGreaterThanOrEqual(4);
      expect(reopened!.snapToGrid).toBe(false);
      expect(reopened!.showLineOfSight).toBe(true);

      // Duplicar mapa clona todo de forma independiente
      const dup = await duplicateEditorMap(doc.id);
      expect(dup!.walls).toHaveLength(1);
      expect(dup!.portals).toHaveLength(1);
      expect(dup!.caves!.solidSegments.length).toBe(reopened!.caves!.solidSegments.length);

      // Undo: quitar puerta restaura pared intacta y 0 portales
      const u1 = history.undo({
        terrain: doc.terrain,
        floorPatterns: doc.floorPatterns,
        paths: doc.paths,
        walls: doc.walls,
        caves: doc.caves,
        portals: doc.portals
      })!;
      expect(u1.portals).toHaveLength(0);
      expect(u1.walls).toHaveLength(1);

      // Redo: vuelve a colocar la puerta y cortar la pared
      const r1 = history.redo({
        terrain: u1.terrain,
        floorPatterns: u1.floorPatterns,
        paths: u1.paths,
        walls: u1.walls,
        caves: u1.caves,
        portals: u1.portals
      })!;
      expect(r1.portals).toHaveLength(1);
      expect(r1.walls![0].solidSegments!.length).toBeGreaterThan(u1.walls![0].solidSegments!.length);

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('7. Aislamiento total (sin Supabase ni Biblioteca del juego), rueda { passive: false } y controles de Fase 2 presentes', () => {
    const root = process.cwd();
    const filesToCheck = [
      'src/types/mapEditor.ts',
      'src/modules/mapEditor/shapeEditingEngine.ts',
      'src/modules/mapEditor/wallAndPortalEngine.ts',
      'src/modules/mapEditor/caveEngine.ts',
      'src/modules/mapEditor/editorMapStorage.ts',
      'src/modules/mapEditor/editorHistory.ts',
      'src/ui/mapEditor/MapEditorCanvas.tsx',
      'src/ui/mapEditor/MapEditorToolsPanel.tsx',
      'src/ui/mapEditor/MapEditorApp.tsx'
    ];

    for (const rel of filesToCheck) {
      const src = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(src, `${rel} no debe tocar Supabase ni la tabla de Biblioteca del juego`).not.toMatch(
        /supabaseClient|from\s+['"].*cloudSync|from\s+['"].*cloudGameSync|db\.assets\b/
      );
    }

    const canvasSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorCanvas.tsx'), 'utf8');
    const panelSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorToolsPanel.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorApp.tsx'), 'utf8');

    // Rueda registrada con { passive: false } para evitar aviso en consola
    expect(canvasSrc).toMatch(/addEventListener\(['"]wheel['"],\s*onWheel,\s*\{\s*passive:\s*false\s*\}/);

    // Controles clave de Fase 2 en UI
    expect(panelSrc).toContain('Paredes');
    expect(panelSrc).toContain('Cuevas');
    expect(panelSrc).toContain('Puertas');
    expect(panelSrc).toContain('Ventana');
    expect(panelSrc).toContain('Girar 180°');
    expect(panelSrc).toContain('Sombra suave al suelo');
    expect(panelSrc).toContain('Dividir pared');
    expect(appSrc).toContain('Líneas de visión');
    expect(appSrc).toContain('Imán');
  });
});
