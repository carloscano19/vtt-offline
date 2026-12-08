import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Application,
  Container,
  Graphics,
  Mesh,
  MeshGeometry,
  Sprite,
  Texture,
  TilingSprite
} from 'pixi.js';
import { Crosshair, Grid as GridIcon, ZoomIn, ZoomOut } from 'lucide-react';
import type {
  EditorAssetRef,
  EditorMapRecord,
  EditorPathShape,
  EditorPoint2D,
  FloorPatternShape
} from '../../types/mapEditor';
import type { EditorDirectoryHandleLike } from '../../modules/mapEditor/localAssetIndexer';
import { MAX_TERRAIN_SLOTS } from '../../modules/mapEditor/editorMapStorage';
import {
  applyTerrainBrushStamp,
  applyTerrainBrushStroke,
  DirtyMaskRect,
  fillTerrainMap,
  pickTerrainSlotAt,
  worldToMaskCoords
} from '../../modules/mapEditor/terrainBrushEngine';
import {
  createFloorPatternShape,
  createRectanglePoints,
  findTopmostFloorPatternAt,
  getPolygonBounds,
  translateFloorPattern,
  updateFloorPatternVertex
} from '../../modules/mapEditor/floorPatternHelpers';
import {
  buildPathRibbonMeshData,
  createEditorPathShape,
  DEFAULT_PATH_WIDTH_PX,
  findTopmostPathAt,
  samplePathSpline,
  simplifyFreehandPathPoints,
  translateEditorPath,
  updateEditorPathPoint
} from '../../modules/mapEditor/pathSplineEngine';
import { localEditorTextureLoader } from '../../modules/mapEditor/localEditorTextureLoader';

export type MapEditorToolId =
  | 'terrain_brush'
  | 'terrain_erase'
  | 'terrain_fill'
  | 'terrain_eyedropper'
  | 'pattern_rect'
  | 'pattern_poly'
  | 'pattern_select'
  | 'path_draw'
  | 'path_points'
  | 'path_select';

export interface PathDraftSettings {
  assetRef: EditorAssetRef | null;
  widthPx: number;
  scale: number;
  flipSide: boolean;
  closed: boolean;
  opacity: number;
}

export interface TerrainBrushSettings {
  activeSlotIndex: number;
  /** Diámetro del pincel en casillas (ej. 2.5 casillas). */
  sizeCells: number;
  /** Dureza [0 = suave .. 1 = duro]. */
  hardness: number;
  /** Opacidad [0.1 .. 1]. */
  opacity: number;
}

export interface FloorPatternDraftSettings {
  assetRef: EditorAssetRef | null;
  rotationDeg: number;
  scale: number;
  softEdge: boolean;
  softEdgePx: number;
  opacity: number;
}

export interface MapEditorCanvasProps {
  mapDoc: EditorMapRecord;
  /** Contador que incrementa cuando cambia el terreno desde fuera (undo/redo, abrir mapa, asignar textura, relleno). */
  terrainRevision: number;
  folderHandles: Record<string, EditorDirectoryHandleLike | undefined>;
  activeTool: MapEditorToolId;
  brushSettings: TerrainBrushSettings;
  patternSettings: FloorPatternDraftSettings;
  pathSettings: PathDraftSettings;
  selectedPatternId: string | null;
  selectedPathId: string | null;
  onSelectPattern: (id: string | null) => void;
  onSelectPath: (id: string | null) => void;
  onPickTerrainSlot: (slotIndex: number) => void;
  onBeforeMutate: () => void;
  onTerrainMutated: () => void;
  onFloorPatternsChange: (nextPatterns: FloorPatternShape[], recordUndo?: boolean) => void;
  onPathsChange: (nextPaths: EditorPathShape[], recordUndo?: boolean) => void;
  onToggleGrid: () => void;
  onNotice?: (message: string) => void;
}

const CHUNK_CELLS = 10;
const SOFT_MASK_MAX_DIM = 512;

interface MaskChunkRuntime {
  cx: number;
  cy: number;
  maskX0: number;
  maskY0: number;
  maskW: number;
  maskH: number;
  worldX: number;
  worldY: number;
  worldW: number;
  worldH: number;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  imageData: ImageData;
  texture: Texture;
  container: Container;
  tilingSprite: TilingSprite;
  maskSprite: Sprite;
}

interface SlotChunkGridRuntime {
  slotIndex: number;
  container: Container;
  chunks: MaskChunkRuntime[];
}

function createSoftPolygonMaskTexture(
  points: readonly EditorPoint2D[],
  minX: number,
  minY: number,
  width: number,
  height: number,
  softEdgePx: number
): { texture: Texture; padWorld: number } | null {
  if (typeof document === 'undefined' || width <= 0 || height <= 0) return null;
  const padWorld = Math.max(8, softEdgePx * 1.5);
  const fullW = width + padWorld * 2;
  const fullH = height + padWorld * 2;
  const scale = Math.min(1, SOFT_MASK_MAX_DIM / Math.max(fullW, fullH));
  const cw = Math.max(16, Math.round(fullW * scale));
  const ch = Math.max(16, Math.round(fullH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, cw, ch);
  const blurPx = Math.max(1, softEdgePx * scale * 0.65);

  ctx.save();
  try {
    ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
  } catch {
    // fallback si ctx.filter no está disponible
  }
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  points.forEach((pt, idx) => {
    const px = (pt.x - (minX - padWorld)) * scale;
    const py = (pt.y - (minY - padWorld)) * scale;
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  return {
    texture: Texture.from(canvas),
    padWorld
  };
}

export const MapEditorCanvas: React.FC<MapEditorCanvasProps> = ({
  mapDoc,
  terrainRevision,
  folderHandles,
  activeTool,
  brushSettings,
  patternSettings,
  pathSettings,
  selectedPatternId,
  selectedPathId,
  onSelectPattern,
  onSelectPath,
  onPickTerrainSlot,
  onBeforeMutate,
  onTerrainMutated,
  onFloorPatternsChange,
  onPathsChange,
  onToggleGrid,
  onNotice
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const appRef = useRef<Application | null>(null);
  const worldRef = useRef<Container | null>(null);
  const mapBgRef = useRef<Graphics | null>(null);
  const terrainLayerRef = useRef<Container | null>(null);
  const baseTerrainSpriteRef = useRef<TilingSprite | null>(null);
  const slotGridsRef = useRef<Map<number, SlotChunkGridRuntime>>(new Map());
  const patternsLayerRef = useRef<Container | null>(null);
  const pathsLayerRef = useRef<Container | null>(null);
  const pathLiveLayerRef = useRef<Container | null>(null);
  const patternTempTexturesRef = useRef<Texture[]>([]);
  const gridGfxRef = useRef<Graphics | null>(null);
  const overlayGfxRef = useRef<Graphics | null>(null);

  const [pixiReady, setPixiReady] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(15);
  const [spacePressed, setSpacePressed] = useState(false);

  const cameraRef = useRef({ x: 0, y: 0, zoom: 0.15 });
  const spaceRef = useRef(false);
  const mapDocRef = useRef(mapDoc);
  mapDocRef.current = mapDoc;
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const brushRef = useRef(brushSettings);
  brushRef.current = brushSettings;
  const patternSettingsRef = useRef(patternSettings);
  patternSettingsRef.current = patternSettings;
  const pathSettingsRef = useRef(pathSettings);
  pathSettingsRef.current = pathSettings;
  const selectedPatternIdRef = useRef(selectedPatternId);
  selectedPatternIdRef.current = selectedPatternId;
  const selectedPathIdRef = useRef(selectedPathId);
  selectedPathIdRef.current = selectedPathId;
  const folderHandlesRef = useRef(folderHandles);
  folderHandlesRef.current = folderHandles;

  // Estado de interacción de puntero
  const panDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const paintingRef = useRef<{ lastMx: number; lastMy: number; dirty: boolean } | null>(null);
  const rectDraftRef = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const polyDraftRef = useRef<EditorPoint2D[]>([]);
  const pathFreehandRef = useRef<EditorPoint2D[] | null>(null);
  const pathPointsDraftRef = useRef<EditorPoint2D[]>([]);
  const patternDragRef = useRef<{
    patternId: string;
    mode: 'move' | 'vertex';
    vertexIndex: number;
    startWorldX: number;
    startWorldY: number;
    initialPattern: FloorPatternShape;
    pushedUndo: boolean;
  } | null>(null);
  const pathDragRef = useRef<{
    pathId: string;
    mode: 'move' | 'point';
    pointIndex: number;
    startWorldX: number;
    startWorldY: number;
    initialPath: EditorPathShape;
    pushedUndo: boolean;
  } | null>(null);
  const hoverWorldRef = useRef<EditorPoint2D | null>(null);

  const applyCameraTransform = useCallback(() => {
    const world = worldRef.current;
    if (!world) return;
    world.position.set(cameraRef.current.x, cameraRef.current.y);
    world.scale.set(cameraRef.current.zoom);
    setZoomPercent(Math.round(cameraRef.current.zoom * 100));
  }, []);

  const fitMapToView = useCallback(() => {
    const host = hostRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const vw = Math.max(200, rect.width);
    const vh = Math.max(200, rect.height);
    const doc = mapDocRef.current;
    const mapW = doc.cols * doc.pixelsPerGrid;
    const mapH = doc.rows * doc.pixelsPerGrid;
    const zoom = Math.max(0.05, Math.min(1.5, Math.min((vw - 64) / mapW, (vh - 64) / mapH)));
    cameraRef.current = {
      zoom,
      x: (vw - mapW * zoom) / 2,
      y: (vh - mapH * zoom) / 2
    };
    applyCameraTransform();
  }, [applyCameraTransform]);

  const screenToWorld = useCallback((clientX: number, clientY: number): EditorPoint2D => {
    const host = hostRef.current;
    if (!host) return { x: 0, y: 0 };
    const rect = host.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const cam = cameraRef.current;
    return {
      x: (sx - cam.x) / cam.zoom,
      y: (sy - cam.y) / cam.zoom
    };
  }, []);

  const disposeSlotGrids = useCallback(() => {
    for (const grid of slotGridsRef.current.values()) {
      for (const ch of grid.chunks) {
        try {
          ch.texture.destroy(true);
        } catch {
          // ignore
        }
      }
      grid.container.destroy({ children: true });
    }
    slotGridsRef.current.clear();
  }, []);

  // Subir únicamente el rectángulo sucio de la máscara a los chunks GPU afectados
  const uploadMaskDirtyRectForSlot = useCallback(
    (slotIndex: number, dirty: DirtyMaskRect | null) => {
      const grid = slotGridsRef.current.get(slotIndex);
      if (!grid) return;
      const terrain = mapDocRef.current.terrain;
      const buf = terrain.blendMaps[slotIndex];
      const { maskWidth } = terrain;

      for (const ch of grid.chunks) {
        const x0 = dirty ? Math.max(ch.maskX0, dirty.minX) : ch.maskX0;
        const y0 = dirty ? Math.max(ch.maskY0, dirty.minY) : ch.maskY0;
        const x1 = dirty ? Math.min(ch.maskX0 + ch.maskW - 1, dirty.maxX) : ch.maskX0 + ch.maskW - 1;
        const y1 = dirty ? Math.min(ch.maskY0 + ch.maskH - 1, dirty.maxY) : ch.maskY0 + ch.maskH - 1;

        if (x0 > x1 || y0 > y1) continue;

        const data = ch.imageData.data;
        if (!buf) {
          data.fill(0);
          ch.ctx.putImageData(ch.imageData, 0, 0);
          ch.texture.source.update();
          continue;
        }

        for (let my = y0; my <= y1; my++) {
          const srcRow = my * maskWidth;
          const dstRow = (my - ch.maskY0) * ch.maskW;
          for (let mx = x0; mx <= x1; mx++) {
            const w = buf[srcRow + mx] || 0;
            const p = (dstRow + (mx - ch.maskX0)) * 4;
            // Blanco premultiplicado por alfa para SpriteMask suave en PixiJS v8
            data[p] = w;
            data[p + 1] = w;
            data[p + 2] = w;
            data[p + 3] = w;
          }
        }

        ch.ctx.putImageData(
          ch.imageData,
          0,
          0,
          x0 - ch.maskX0,
          y0 - ch.maskY0,
          x1 - x0 + 1,
          y1 - y0 + 1
        );
        ch.texture.source.update();
      }
    },
    []
  );

  // Construye (o reutiliza) la rejilla de chunks de máscara para una ranura de terreno 1..7
  const ensureSlotChunkGrid = useCallback(
    (slotIndex: number, tex: Texture, tileScale: number) => {
      const terrainLayer = terrainLayerRef.current;
      if (!terrainLayer) return null;

      const existing = slotGridsRef.current.get(slotIndex);
      if (existing) {
        for (const ch of existing.chunks) {
          ch.tilingSprite.texture = tex;
          ch.tilingSprite.tileScale.set(tileScale);
        }
        return existing;
      }

      const doc = mapDocRef.current;
      const { cols, rows, pixelsPerGrid, terrain } = doc;
      const { maskWidth, maskHeight } = terrain;
      const mapW = cols * pixelsPerGrid;
      const mapH = rows * pixelsPerGrid;

      const numChunksX = Math.max(1, Math.ceil(cols / CHUNK_CELLS));
      const numChunksY = Math.max(1, Math.ceil(rows / CHUNK_CELLS));

      const slotContainer = new Container();
      slotContainer.label = `TerrainSlot_${slotIndex}`;
      slotContainer.zIndex = slotIndex;

      const chunks: MaskChunkRuntime[] = [];

      for (let cy = 0; cy < numChunksY; cy++) {
        const cellY0 = cy * CHUNK_CELLS;
        const cellY1 = Math.min(rows, (cy + 1) * CHUNK_CELLS);
        const maskY0 = Math.floor((cellY0 / rows) * maskHeight);
        const maskY1 = Math.ceil((cellY1 / rows) * maskHeight);
        const maskH = Math.max(1, maskY1 - maskY0);
        const worldY = (maskY0 / maskHeight) * mapH;
        const worldH = (maskH / maskHeight) * mapH;

        for (let cx = 0; cx < numChunksX; cx++) {
          const cellX0 = cx * CHUNK_CELLS;
          const cellX1 = Math.min(cols, (cx + 1) * CHUNK_CELLS);
          const maskX0 = Math.floor((cellX0 / cols) * maskWidth);
          const maskX1 = Math.ceil((cellX1 / cols) * maskWidth);
          const maskW = Math.max(1, maskX1 - maskX0);
          const worldX = (maskX0 / maskWidth) * mapW;
          const worldW = (maskW / maskWidth) * mapW;

          const canvas = document.createElement('canvas');
          canvas.width = maskW;
          canvas.height = maskH;
          const ctx = canvas.getContext('2d')!;
          const imageData = ctx.createImageData(maskW, maskH);
          const maskTexture = Texture.from(canvas);
          try {
            maskTexture.source.style.scaleMode = 'linear';
          } catch {
            // ignore
          }

          const chunkContainer = new Container();
          chunkContainer.position.set(worldX, worldY);

          const tilingSprite = new TilingSprite({
            texture: tex,
            width: worldW,
            height: worldH
          });
          tilingSprite.tileScale.set(tileScale);
          // Desfase exacto para mosaico continuo sin costuras entre chunks
          tilingSprite.tilePosition.set(-worldX, -worldY);

          const maskSprite = new Sprite(maskTexture);
          maskSprite.width = worldW;
          maskSprite.height = worldH;

          chunkContainer.addChild(tilingSprite);
          chunkContainer.addChild(maskSprite);
          tilingSprite.mask = maskSprite;
          slotContainer.addChild(chunkContainer);

          chunks.push({
            cx,
            cy,
            maskX0,
            maskY0,
            maskW,
            maskH,
            worldX,
            worldY,
            worldW,
            worldH,
            canvas,
            ctx,
            imageData,
            texture: maskTexture,
            container: chunkContainer,
            tilingSprite,
            maskSprite
          });
        }
      }

      terrainLayer.addChild(slotContainer);
      terrainLayer.sortChildren();

      const runtime: SlotChunkGridRuntime = {
        slotIndex,
        container: slotContainer,
        chunks
      };
      slotGridsRef.current.set(slotIndex, runtime);
      return runtime;
    },
    []
  );

  // Redibujar vista previa viva de malla de camino mientras se arrastra o se colocan puntos
  const redrawLivePathPreview = useCallback(() => {
    const liveLayer = pathLiveLayerRef.current;
    if (!liveLayer) return;
    liveLayer.removeChildren().forEach((c) => c.destroy({ children: true }));

    const settings = pathSettingsRef.current;
    if (!settings.assetRef) return;

    let previewPoints: EditorPoint2D[] | null = null;
    if (pathFreehandRef.current && pathFreehandRef.current.length >= 2) {
      previewPoints = simplifyFreehandPathPoints(pathFreehandRef.current, 24, 14);
    } else if (pathPointsDraftRef.current.length >= 1) {
      previewPoints = hoverWorldRef.current
        ? [...pathPointsDraftRef.current, hoverWorldRef.current]
        : [...pathPointsDraftRef.current];
    }
    if (!previewPoints || previewPoints.length < 2) return;

    const cachedTex = localEditorTextureLoader.getCachedTextureSync(settings.assetRef, 'path');
    if (!cachedTex) {
      localEditorTextureLoader
        .loadPathTexture(settings.assetRef, folderHandlesRef.current)
        .catch(() => {});
      return;
    }

    const ribbon = buildPathRibbonMeshData(previewPoints, {
      widthPx: settings.widthPx || cachedTex.height || DEFAULT_PATH_WIDTH_PX,
      scale: settings.scale || 1,
      textureWidth: cachedTex.width || 1024,
      textureHeight: cachedTex.height || DEFAULT_PATH_WIDTH_PX,
      flipSide: settings.flipSide,
      closed: false,
      samplesPerSegment: 10
    });
    if (!ribbon) return;

    const geometry = new MeshGeometry({
      positions: ribbon.positions,
      uvs: ribbon.uvs,
      indices: ribbon.indices
    });
    const mesh = new Mesh({ geometry, texture: cachedTex });
    mesh.alpha = Math.min(0.92, settings.opacity ?? 1);
    liveLayer.addChild(mesh);
  }, []);

  // Redibujar overlay interactivo (pincel, selección de patrón/camino, borradores)
  const redrawOverlay = useCallback(() => {
    const g = overlayGfxRef.current;
    if (!g) return;
    g.clear();

    const doc = mapDocRef.current;
    const zoom = Math.max(0.05, cameraRef.current.zoom);
    const invStroke = Math.max(1.5, 2 / zoom);

    // 1. Patrón seleccionado: contorno y manejadores de vértices
    if (selectedPatternIdRef.current) {
      const sel = doc.floorPatterns.find((p) => p.id === selectedPatternIdRef.current);
      if (sel && sel.points.length >= 3) {
        g.moveTo(sel.points[0].x, sel.points[0].y);
        for (let i = 1; i < sel.points.length; i++) {
          g.lineTo(sel.points[i].x, sel.points[i].y);
        }
        g.closePath();
        g.stroke({ color: 0x38bdf8, width: invStroke * 1.2, alpha: 0.95 });

        const handleSize = Math.max(6, 7 / zoom);
        for (const pt of sel.points) {
          g.rect(pt.x - handleSize, pt.y - handleSize, handleSize * 2, handleSize * 2);
          g.fill({ color: 0x0f172a, alpha: 0.95 });
          g.stroke({ color: 0x38bdf8, width: invStroke });
        }
      }
    }

    // 1b. Camino seleccionado: guía de spline + puntos de control arrastrables
    if (selectedPathIdRef.current) {
      const selPath = (doc.paths || []).find((p) => p.id === selectedPathIdRef.current);
      if (selPath && selPath.points.length >= 2) {
        const sampled = samplePathSpline(selPath.points, 12, selPath.closed);
        if (sampled.length >= 2) {
          g.moveTo(sampled[0].x, sampled[0].y);
          for (let i = 1; i < sampled.length; i++) {
            g.lineTo(sampled[i].x, sampled[i].y);
          }
          g.stroke({ color: 0xf59e0b, width: invStroke * 1.25, alpha: 0.9 });
        }

        const ptRadius = Math.max(6, 7.5 / zoom);
        selPath.points.forEach((pt, idx) => {
          g.circle(pt.x, pt.y, ptRadius);
          g.fill({ color: idx === 0 ? 0x10b981 : 0x0f172a, alpha: 0.95 });
          g.stroke({ color: 0xf59e0b, width: invStroke * 1.1 });
        });
      }
    }

    // 2. Borrador de rectángulo de patrón
    if (rectDraftRef.current) {
      const { x0, y0, x1, y1 } = rectDraftRef.current;
      const pts = createRectanglePoints(x0, y0, x1, y1);
      g.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
      g.closePath();
      g.fill({ color: 0x38bdf8, alpha: 0.16 });
      g.stroke({ color: 0x38bdf8, width: invStroke * 1.2 });
    }

    // 3. Borrador de polígono de patrón
    const polyPts = polyDraftRef.current;
    if (polyPts.length > 0) {
      g.moveTo(polyPts[0].x, polyPts[0].y);
      for (let i = 1; i < polyPts.length; i++) {
        g.lineTo(polyPts[i].x, polyPts[i].y);
      }
      if (hoverWorldRef.current) {
        g.lineTo(hoverWorldRef.current.x, hoverWorldRef.current.y);
      }
      g.stroke({ color: 0xfbbf24, width: invStroke * 1.2 });

      const vSize = Math.max(5, 6 / zoom);
      polyPts.forEach((pt, idx) => {
        g.circle(pt.x, pt.y, idx === 0 ? vSize * 1.25 : vSize);
        g.fill({ color: idx === 0 ? 0x10b981 : 0xfbbf24, alpha: 0.95 });
      });
    }

    // 3b. Borrador de camino (arrastre libre o punto a punto)
    const freePts = pathFreehandRef.current;
    if (freePts && freePts.length >= 2) {
      g.moveTo(freePts[0].x, freePts[0].y);
      for (let i = 1; i < freePts.length; i++) {
        g.lineTo(freePts[i].x, freePts[i].y);
      }
      g.stroke({ color: 0xf59e0b, width: invStroke * 1.2, alpha: 0.85 });
    }

    const pDraft = pathPointsDraftRef.current;
    if (pDraft.length > 0) {
      const previewPts = hoverWorldRef.current ? [...pDraft, hoverWorldRef.current] : pDraft;
      const sampled = previewPts.length >= 2 ? samplePathSpline(previewPts, 10, false) : [];
      if (sampled.length >= 2) {
        g.moveTo(sampled[0].x, sampled[0].y);
        for (let i = 1; i < sampled.length; i++) {
          g.lineTo(sampled[i].x, sampled[i].y);
        }
        g.stroke({ color: 0xf59e0b, width: invStroke * 1.2, alpha: 0.9 });
      }
      const ptR = Math.max(5, 6.5 / zoom);
      pDraft.forEach((pt, idx) => {
        g.circle(pt.x, pt.y, idx === 0 ? ptR * 1.15 : ptR);
        g.fill({ color: idx === 0 ? 0x10b981 : 0xf59e0b, alpha: 0.95 });
      });
    }

    // 4. Cursor del pincel / goma de terreno
    const tool = activeToolRef.current;
    if (
      hoverWorldRef.current &&
      !spaceRef.current &&
      (tool === 'terrain_brush' || tool === 'terrain_erase')
    ) {
      const radiusWorld = (brushRef.current.sizeCells * doc.pixelsPerGrid) / 2;
      const innerR = radiusWorld * (0.04 + brushRef.current.hardness * 0.88);
      const color = tool === 'terrain_erase' ? 0xfb7185 : 0x38bdf8;
      g.circle(hoverWorldRef.current.x, hoverWorldRef.current.y, radiusWorld);
      g.stroke({ color, width: invStroke, alpha: 0.9 });
      if (innerR > 4 && brushRef.current.hardness < 0.95) {
        g.circle(hoverWorldRef.current.x, hoverWorldRef.current.y, innerR);
        g.stroke({ color, width: invStroke * 0.7, alpha: 0.4 });
      }
    }
  }, []);

  // Inicializar aplicación PixiJS v8 una sola vez
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let destroyed = false;

    const app = new Application();

    app
      .init({
        resizeTo: host,
        backgroundColor: 0x0b1120,
        antialias: true,
        autoDensity: true,
        resolution: Math.min(2, window.devicePixelRatio || 1)
      })
      .then(() => {
        if (destroyed) {
          try {
            app.destroy(true);
          } catch {
            // ignore
          }
          return;
        }

        host.innerHTML = '';
        host.appendChild(app.canvas);
        app.canvas.style.display = 'block';
        app.canvas.style.width = '100%';
        app.canvas.style.height = '100%';

        const world = new Container();
        world.label = 'MapEditorWorld';

        const mapBg = new Graphics();
        const terrainLayer = new Container();
        terrainLayer.label = 'TerrainLayer';
        terrainLayer.sortableChildren = true;

        const patternsLayer = new Container();
        patternsLayer.label = 'FloorPatternsLayer';

        const pathsLayer = new Container();
        pathsLayer.label = 'PathsLayer';

        const pathLiveLayer = new Container();
        pathLiveLayer.label = 'PathLivePreviewLayer';

        const gridGfx = new Graphics();
        const overlayGfx = new Graphics();

        world.addChild(mapBg);
        world.addChild(terrainLayer);
        world.addChild(patternsLayer);
        world.addChild(pathsLayer);
        world.addChild(pathLiveLayer);
        world.addChild(gridGfx);
        world.addChild(overlayGfx);

        app.stage.addChild(world);

        appRef.current = app;
        worldRef.current = world;
        mapBgRef.current = mapBg;
        terrainLayerRef.current = terrainLayer;
        patternsLayerRef.current = patternsLayer;
        pathsLayerRef.current = pathsLayer;
        pathLiveLayerRef.current = pathLiveLayer;
        gridGfxRef.current = gridGfx;
        overlayGfxRef.current = overlayGfx;

        setPixiReady(true);
        fitMapToView();
      })
      .catch((err) => {
        console.error('[MapEditorCanvas] Error iniciando PixiJS:', err);
      });

    return () => {
      destroyed = true;
      disposeSlotGrids();
      for (const t of patternTempTexturesRef.current) {
        try {
          t.destroy(true);
        } catch {
          // ignore
        }
      }
      patternTempTexturesRef.current = [];
      if (appRef.current) {
        try {
          appRef.current.destroy(true);
        } catch {
          // ignore
        }
        appRef.current = null;
      }
      setPixiReady(false);
    };
  }, [disposeSlotGrids, fitMapToView]);

  // Al cambiar de mapa o dimensiones: reconstruir fondo, cuadrícula y reencuadrar
  useEffect(() => {
    if (!pixiReady) return;
    disposeSlotGrids();
    if (baseTerrainSpriteRef.current) {
      baseTerrainSpriteRef.current.destroy();
      baseTerrainSpriteRef.current = null;
    }
    fitMapToView();
  }, [pixiReady, mapDoc.id, mapDoc.cols, mapDoc.rows, mapDoc.pixelsPerGrid, disposeSlotGrids, fitMapToView]);

  // Dibujar fondo del tamaño del mapa y cuadrícula activable
  useEffect(() => {
    if (!pixiReady || !mapBgRef.current || !gridGfxRef.current) return;
    const mapW = mapDoc.cols * mapDoc.pixelsPerGrid;
    const mapH = mapDoc.rows * mapDoc.pixelsPerGrid;

    const bg = mapBgRef.current;
    bg.clear();
    // Sombra suave detrás del mapa
    bg.rect(18, 18, mapW, mapH);
    bg.fill({ color: 0x020617, alpha: 0.65 });
    // Superficie base del mapa
    bg.rect(0, 0, mapW, mapH);
    bg.fill({ color: 0x1e293b, alpha: 1 });
    bg.stroke({ color: 0x475569, width: 6, alpha: 0.9 });

    const grid = gridGfxRef.current;
    grid.clear();
    grid.visible = mapDoc.showGrid;
    if (mapDoc.showGrid) {
      const step = mapDoc.pixelsPerGrid;
      for (let c = 1; c < mapDoc.cols; c++) {
        const x = c * step;
        grid.moveTo(x, 0);
        grid.lineTo(x, mapH);
        grid.stroke({
          color: c % 5 === 0 ? 0xe2e8f0 : 0x94a3b8,
          width: c % 5 === 0 ? 3 : 1.5,
          alpha: c % 5 === 0 ? 0.35 : 0.2
        });
      }
      for (let r = 1; r < mapDoc.rows; r++) {
        const y = r * step;
        grid.moveTo(0, y);
        grid.lineTo(mapW, y);
        grid.stroke({
          color: r % 5 === 0 ? 0xe2e8f0 : 0x94a3b8,
          width: r % 5 === 0 ? 3 : 1.5,
          alpha: r % 5 === 0 ? 0.35 : 0.2
        });
      }
    }
  }, [pixiReady, mapDoc.cols, mapDoc.rows, mapDoc.pixelsPerGrid, mapDoc.showGrid]);

  // Sincronizar capas de terreno (ranura 0 base + ranuras 1..7 con chunks de máscara)
  useEffect(() => {
    if (!pixiReady || !terrainLayerRef.current) return;
    let cancelled = false;
    const doc = mapDoc;
    const mapW = doc.cols * doc.pixelsPerGrid;
    const mapH = doc.rows * doc.pixelsPerGrid;

    const syncTerrain = async () => {
      // Ranura 0: suelo base que cubre todo el mapa
      const baseSlot = doc.terrain.slots[0];
      if (baseSlot?.assetRef) {
        const tex = await localEditorTextureLoader.loadSeamlessTexture(
          baseSlot.assetRef,
          folderHandlesRef.current
        );
        if (cancelled || !terrainLayerRef.current) return;
        if (tex) {
          if (!baseTerrainSpriteRef.current) {
            const spr = new TilingSprite({ texture: tex, width: mapW, height: mapH });
            spr.zIndex = 0;
            terrainLayerRef.current.addChild(spr);
            baseTerrainSpriteRef.current = spr;
          }
          baseTerrainSpriteRef.current.texture = tex;
          baseTerrainSpriteRef.current.width = mapW;
          baseTerrainSpriteRef.current.height = mapH;
          baseTerrainSpriteRef.current.tileScale.set(baseSlot.scale || 1);
          baseTerrainSpriteRef.current.visible = true;
          terrainLayerRef.current.sortChildren();
        }
      } else if (baseTerrainSpriteRef.current) {
        baseTerrainSpriteRef.current.visible = false;
      }

      // Ranuras 1..7: mosaicos con chunks de máscara alfa
      for (let s = 1; s < MAX_TERRAIN_SLOTS; s++) {
        const slot = doc.terrain.slots[s];
        const hasBlend = Boolean(doc.terrain.blendMaps[s]);

        if (!slot?.assetRef || !hasBlend) {
          const existing = slotGridsRef.current.get(s);
          if (existing) {
            existing.container.visible = false;
          }
          continue;
        }

        const tex = await localEditorTextureLoader.loadSeamlessTexture(
          slot.assetRef,
          folderHandlesRef.current
        );
        if (cancelled) return;
        if (!tex) continue;

        const grid = ensureSlotChunkGrid(s, tex, slot.scale || 1);
        if (grid) {
          grid.container.visible = true;
          uploadMaskDirtyRectForSlot(s, null);
        }
      }
    };

    syncTerrain();
    return () => {
      cancelled = true;
    };
  }, [pixiReady, mapDoc, terrainRevision, folderHandles, ensureSlotChunkGrid, uploadMaskDirtyRectForSlot]);

  // Sincronizar Patrones de suelo (polígonos y rectángulos con rotación, escala y borde suave opcional)
  useEffect(() => {
    if (!pixiReady || !patternsLayerRef.current) return;
    let cancelled = false;

    const rebuildPatterns = async () => {
      const layer = patternsLayerRef.current;
      if (!layer) return;

      // Limpiar capa previa y texturas temporales de máscara suave
      layer.removeChildren().forEach((child) => child.destroy({ children: true }));
      for (const t of patternTempTexturesRef.current) {
        try {
          t.destroy(true);
        } catch {
          // ignore
        }
      }
      patternTempTexturesRef.current = [];

      for (const pat of mapDoc.floorPatterns) {
        if (!pat.points || pat.points.length < 3) continue;
        const tex = await localEditorTextureLoader.loadSeamlessTexture(
          pat.assetRef,
          folderHandlesRef.current
        );
        if (cancelled || !patternsLayerRef.current) return;

        const bounds = getPolygonBounds(pat.points);
        if (bounds.width < 2 || bounds.height < 2) continue;

        const container = new Container();
        container.label = `FloorPattern_${pat.id}`;

        const pad = pat.softEdge ? Math.max(8, pat.softEdgePx * 1.5) : 0;
        const fillW = bounds.width + pad * 2;
        const fillH = bounds.height + pad * 2;

        if (tex) {
          const tiling = new TilingSprite({
            texture: tex,
            width: fillW,
            height: fillH
          });
          tiling.position.set(bounds.minX - pad, bounds.minY - pad);
          tiling.tileScale.set(pat.scale || 1);
          tiling.tileRotation = ((pat.rotationDeg || 0) * Math.PI) / 180;
          tiling.alpha = pat.opacity ?? 1;
          container.addChild(tiling);

          if (pat.softEdge && pat.softEdgePx > 0) {
            const softMask = createSoftPolygonMaskTexture(
              pat.points,
              bounds.minX,
              bounds.minY,
              bounds.width,
              bounds.height,
              pat.softEdgePx
            );
            if (softMask) {
              patternTempTexturesRef.current.push(softMask.texture);
              const maskSprite = new Sprite(softMask.texture);
              maskSprite.position.set(bounds.minX - softMask.padWorld, bounds.minY - softMask.padWorld);
              maskSprite.width = bounds.width + softMask.padWorld * 2;
              maskSprite.height = bounds.height + softMask.padWorld * 2;
              container.addChild(maskSprite);
              tiling.mask = maskSprite;
            }
          } else {
            const maskGfx = new Graphics();
            maskGfx.moveTo(pat.points[0].x, pat.points[0].y);
            for (let i = 1; i < pat.points.length; i++) {
              maskGfx.lineTo(pat.points[i].x, pat.points[i].y);
            }
            maskGfx.closePath();
            maskGfx.fill({ color: 0xffffff });
            container.addChild(maskGfx);
            tiling.mask = maskGfx;
          }
        } else {
          // Placeholder visible si la carpeta necesita reconexión
          const fallback = new Graphics();
          fallback.moveTo(pat.points[0].x, pat.points[0].y);
          for (let i = 1; i < pat.points.length; i++) {
            fallback.lineTo(pat.points[i].x, pat.points[i].y);
          }
          fallback.closePath();
          fallback.fill({ color: 0x475569, alpha: 0.45 });
          fallback.stroke({ color: 0x94a3b8, width: 3 });
          container.addChild(fallback);
        }

        patternsLayerRef.current.addChild(container);
      }

      redrawOverlay();
    };

    rebuildPatterns();
    return () => {
      cancelled = true;
    };
  }, [pixiReady, mapDoc.floorPatterns, folderHandles, redrawOverlay]);

  // Sincronizar Caminos (mallas continuas de cinta deformadas a lo largo de la spline)
  useEffect(() => {
    if (!pixiReady || !pathsLayerRef.current) return;
    let cancelled = false;

    const rebuildPaths = async () => {
      const layer = pathsLayerRef.current;
      if (!layer) return;
      layer.removeChildren().forEach((child) => child.destroy({ children: true }));

      const pathsList = mapDoc.paths || [];
      for (const pathItem of pathsList) {
        if (!pathItem.points || pathItem.points.length < 2) continue;
        const tex = await localEditorTextureLoader.loadPathTexture(
          pathItem.assetRef,
          folderHandlesRef.current
        );
        if (cancelled || !pathsLayerRef.current) return;

        const ribbon = buildPathRibbonMeshData(pathItem.points, {
          widthPx: pathItem.widthPx || tex?.height || DEFAULT_PATH_WIDTH_PX,
          scale: pathItem.scale || 1,
          textureWidth: tex?.width || 1024,
          textureHeight: tex?.height || pathItem.widthPx || DEFAULT_PATH_WIDTH_PX,
          flipSide: pathItem.flipSide,
          closed: pathItem.closed,
          samplesPerSegment: 14
        });
        if (!ribbon) continue;

        if (tex) {
          const geometry = new MeshGeometry({
            positions: ribbon.positions,
            uvs: ribbon.uvs,
            indices: ribbon.indices
          });
          const mesh = new Mesh({ geometry, texture: tex });
          mesh.alpha = pathItem.opacity ?? 1;
          pathsLayerRef.current.addChild(mesh);
        } else {
          const fallback = new Graphics();
          const pts = ribbon.sampledPoints;
          if (pts.length >= 2) {
            fallback.moveTo(pts[0].x, pts[0].y);
            for (let i = 1; i < pts.length; i++) fallback.lineTo(pts[i].x, pts[i].y);
            fallback.stroke({
              color: 0xd97706,
              width: ribbon.effectiveWidthPx * 0.5,
              alpha: 0.45,
              cap: 'round',
              join: 'round'
            });
          }
          pathsLayerRef.current.addChild(fallback);
        }
      }

      redrawOverlay();
    };

    rebuildPaths();
    return () => {
      cancelled = true;
    };
  }, [pixiReady, mapDoc.paths, folderHandles, redrawOverlay]);

  useEffect(() => {
    redrawOverlay();
  }, [selectedPatternId, selectedPathId, activeTool, brushSettings, redrawOverlay]);

  // Teclado: Espacio (pan), Enter (cerrar polígono), Escape (cancelar polígono), Suprimir (borrar patrón seleccionado)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }

      if (e.code === 'Space') {
        if (!spaceRef.current) {
          spaceRef.current = true;
          setSpacePressed(true);
          redrawOverlay();
        }
        e.preventDefault();
        return;
      }

      if (e.key === 'g' || e.key === 'G') {
        onToggleGrid();
        return;
      }

      if (e.key === 'Escape') {
        if (polyDraftRef.current.length > 0) {
          polyDraftRef.current = [];
          redrawOverlay();
          return;
        }
        if (pathPointsDraftRef.current.length > 0 || pathFreehandRef.current) {
          pathPointsDraftRef.current = [];
          pathFreehandRef.current = null;
          redrawLivePathPreview();
          redrawOverlay();
          return;
        }
      }

      if (e.key === 'Enter') {
        if (polyDraftRef.current.length >= 3) {
          const assetRef = patternSettingsRef.current.assetRef;
          if (assetRef) {
            const newPat = createFloorPatternShape({
              kind: 'polygon',
              points: polyDraftRef.current,
              assetRef,
              rotationDeg: patternSettingsRef.current.rotationDeg,
              scale: patternSettingsRef.current.scale,
              softEdge: patternSettingsRef.current.softEdge,
              softEdgePx: patternSettingsRef.current.softEdgePx,
              opacity: patternSettingsRef.current.opacity,
              zIndex: mapDocRef.current.floorPatterns.length
            });
            polyDraftRef.current = [];
            onFloorPatternsChange([...mapDocRef.current.floorPatterns, newPat], true);
            onSelectPattern(newPat.id);
            redrawOverlay();
          }
          return;
        }
        if (pathPointsDraftRef.current.length >= 2) {
          const ps = pathSettingsRef.current;
          if (ps.assetRef) {
            const cachedTex = localEditorTextureLoader.getCachedTextureSync(ps.assetRef, 'path');
            const existing = mapDocRef.current.paths || [];
            const newPath = createEditorPathShape({
              points: pathPointsDraftRef.current,
              assetRef: ps.assetRef,
              widthPx: ps.widthPx || cachedTex?.height || DEFAULT_PATH_WIDTH_PX,
              scale: ps.scale,
              flipSide: ps.flipSide,
              closed: ps.closed,
              opacity: ps.opacity,
              zIndex: existing.length
            });
            pathPointsDraftRef.current = [];
            redrawLivePathPreview();
            onPathsChange([...existing, newPath], true);
            onSelectPath(newPath.id);
            redrawOverlay();
          }
          return;
        }
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedPatternIdRef.current && activeToolRef.current === 'pattern_select') {
          const idToRemove = selectedPatternIdRef.current;
          const next = mapDocRef.current.floorPatterns.filter((p) => p.id !== idToRemove);
          if (next.length !== mapDocRef.current.floorPatterns.length) {
            onSelectPattern(null);
            onFloorPatternsChange(next, true);
          }
          return;
        }
        if (selectedPathIdRef.current && activeToolRef.current === 'path_select') {
          const idToRemove = selectedPathIdRef.current;
          const existing = mapDocRef.current.paths || [];
          const next = existing.filter((p) => p.id !== idToRemove);
          if (next.length !== existing.length) {
            onSelectPath(null);
            onPathsChange(next, true);
          }
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceRef.current = false;
        setSpacePressed(false);
        redrawOverlay();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    onFloorPatternsChange,
    onPathsChange,
    onSelectPattern,
    onSelectPath,
    onToggleGrid,
    redrawLivePathPreview,
    redrawOverlay
  ]);

  const applyLiveBrushAt = useCallback(
    async (wx: number, wy: number, prevMask: { mx: number; my: number } | null) => {
      const doc = mapDocRef.current;
      const tool = activeToolRef.current;
      const mode: 'paint' | 'erase' = tool === 'terrain_erase' ? 'erase' : 'paint';
      const slotIndex = mode === 'erase' ? 0 : brushRef.current.activeSlotIndex;

      // Asegurar que la ranura activa tenga su rejilla GPU lista si es > 0
      if (mode === 'paint' && slotIndex >= 1) {
        const slot = doc.terrain.slots[slotIndex];
        if (!slot?.assetRef) {
          onNotice?.(`Asigna primero una textura de Terreno a la Ranura ${slotIndex + 1}.`);
          return null;
        }
        const tex = await localEditorTextureLoader.loadSeamlessTexture(
          slot.assetRef,
          folderHandlesRef.current
        );
        if (tex) {
          const g = ensureSlotChunkGrid(slotIndex, tex, slot.scale || 1);
          if (g) g.container.visible = true;
        }
      }

      const { mx, my } = worldToMaskCoords(
        wx,
        wy,
        doc.cols,
        doc.rows,
        doc.pixelsPerGrid,
        doc.terrain.maskWidth,
        doc.terrain.maskHeight
      );
      const maskPerCell = doc.terrain.maskWidth / Math.max(1, doc.cols);
      const radiusMaskPx = Math.max(1, (brushRef.current.sizeCells * maskPerCell) / 2);

      const dirty = prevMask
        ? applyTerrainBrushStroke(doc.terrain, {
            x0: prevMask.mx,
            y0: prevMask.my,
            x1: mx,
            y1: my,
            radiusMaskPx,
            slotIndex,
            hardness: brushRef.current.hardness,
            opacity: brushRef.current.opacity,
            mode
          })
        : applyTerrainBrushStamp(doc.terrain, {
            cx: mx,
            cy: my,
            radiusMaskPx,
            slotIndex,
            hardness: brushRef.current.hardness,
            opacity: brushRef.current.opacity,
            mode
          });

      if (dirty) {
        const startSlot = mode === 'erase' || slotIndex === 0 ? 1 : slotIndex;
        for (let s = startSlot; s < MAX_TERRAIN_SLOTS; s++) {
          if (slotGridsRef.current.has(s)) {
            uploadMaskDirtyRectForSlot(s, dirty);
          }
        }
      }

      return { mx, my, dirty: Boolean(dirty) };
    },
    [ensureSlotChunkGrid, onNotice, uploadMaskDirtyRectForSlot]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Botón central o Espacio + arrastrar -> desplazamiento de cámara
    if (e.button === 1 || (e.button === 0 && spaceRef.current)) {
      e.preventDefault();
      panDragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origX: cameraRef.current.x,
        origY: cameraRef.current.y
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (e.button !== 0) return;
    const world = screenToWorld(e.clientX, e.clientY);
    const doc = mapDocRef.current;
    const tool = activeToolRef.current;

    if (tool === 'terrain_brush' || tool === 'terrain_erase') {
      if (tool === 'terrain_brush' && !doc.terrain.slots[brushRef.current.activeSlotIndex]?.assetRef) {
        onNotice?.(
          `Selecciona una textura de Terreno en el explorador para la Ranura ${brushRef.current.activeSlotIndex + 1}.`
        );
        return;
      }
      onBeforeMutate();
      e.currentTarget.setPointerCapture(e.pointerId);
      const { mx, my } = worldToMaskCoords(
        world.x,
        world.y,
        doc.cols,
        doc.rows,
        doc.pixelsPerGrid,
        doc.terrain.maskWidth,
        doc.terrain.maskHeight
      );
      paintingRef.current = { lastMx: mx, lastMy: my, dirty: false };
      applyLiveBrushAt(world.x, world.y, null).then((res) => {
        if (res && paintingRef.current) {
          paintingRef.current.lastMx = res.mx;
          paintingRef.current.lastMy = res.my;
          if (res.dirty) paintingRef.current.dirty = true;
        }
      });
      return;
    }

    if (tool === 'terrain_fill') {
      const slotIdx = brushRef.current.activeSlotIndex;
      if (!doc.terrain.slots[slotIdx]?.assetRef) {
        onNotice?.(`Asigna primero una textura a la Ranura ${slotIdx + 1} para rellenar.`);
        return;
      }
      onBeforeMutate();
      fillTerrainMap(doc.terrain, slotIdx);
      onTerrainMutated();
      return;
    }

    if (tool === 'terrain_eyedropper') {
      const { mx, my } = worldToMaskCoords(
        world.x,
        world.y,
        doc.cols,
        doc.rows,
        doc.pixelsPerGrid,
        doc.terrain.maskWidth,
        doc.terrain.maskHeight
      );
      const picked = pickTerrainSlotAt(doc.terrain, mx, my);
      onPickTerrainSlot(picked);
      return;
    }

    if (tool === 'pattern_rect') {
      if (!patternSettingsRef.current.assetRef) {
        onNotice?.('Elige primero una textura de Patrón de suelo en el explorador.');
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      rectDraftRef.current = { x0: world.x, y0: world.y, x1: world.x, y1: world.y };
      redrawOverlay();
      return;
    }

    if (tool === 'pattern_poly') {
      if (!patternSettingsRef.current.assetRef) {
        onNotice?.('Elige primero una textura de Patrón de suelo en el explorador.');
        return;
      }
      const pts = polyDraftRef.current;
      // Si hace clic cerca del primer vértice con >= 3 puntos, cerrar polígono
      if (pts.length >= 3) {
        const closeRadius = Math.max(18, 16 / Math.max(0.05, cameraRef.current.zoom));
        if (Math.hypot(world.x - pts[0].x, world.y - pts[0].y) <= closeRadius) {
          const newPat = createFloorPatternShape({
            kind: 'polygon',
            points: pts,
            assetRef: patternSettingsRef.current.assetRef,
            rotationDeg: patternSettingsRef.current.rotationDeg,
            scale: patternSettingsRef.current.scale,
            softEdge: patternSettingsRef.current.softEdge,
            softEdgePx: patternSettingsRef.current.softEdgePx,
            opacity: patternSettingsRef.current.opacity,
            zIndex: doc.floorPatterns.length
          });
          polyDraftRef.current = [];
          onFloorPatternsChange([...doc.floorPatterns, newPat], true);
          onSelectPattern(newPat.id);
          redrawOverlay();
          return;
        }
      }
      polyDraftRef.current = [...pts, world];
      redrawOverlay();
      return;
    }

    if (tool === 'path_draw') {
      if (!pathSettingsRef.current.assetRef) {
        onNotice?.('Elige primero una textura de Caminos en el explorador izquierdo.');
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      pathFreehandRef.current = [world];
      redrawLivePathPreview();
      redrawOverlay();
      return;
    }

    if (tool === 'path_points') {
      if (!pathSettingsRef.current.assetRef) {
        onNotice?.('Elige primero una textura de Caminos en el explorador izquierdo.');
        return;
      }
      pathPointsDraftRef.current = [...pathPointsDraftRef.current, world];
      redrawLivePathPreview();
      redrawOverlay();
      return;
    }

    if (tool === 'path_select') {
      const zoom = Math.max(0.05, cameraRef.current.zoom);
      const handleHitRadius = Math.max(14, 14 / zoom);
      const pathsList = doc.paths || [];

      if (selectedPathIdRef.current) {
        const selPath = pathsList.find((p) => p.id === selectedPathIdRef.current);
        if (selPath) {
          const ptIdx = selPath.points.findIndex(
            (pt) => Math.hypot(pt.x - world.x, pt.y - world.y) <= handleHitRadius
          );
          if (ptIdx >= 0) {
            e.currentTarget.setPointerCapture(e.pointerId);
            pathDragRef.current = {
              pathId: selPath.id,
              mode: 'point',
              pointIndex: ptIdx,
              startWorldX: world.x,
              startWorldY: world.y,
              initialPath: selPath,
              pushedUndo: false
            };
            return;
          }
        }
      }

      const hitPath = findTopmostPathAt(pathsList, world.x, world.y, Math.max(24, 18 / zoom));
      if (hitPath) {
        onSelectPath(hitPath.id);
        e.currentTarget.setPointerCapture(e.pointerId);
        pathDragRef.current = {
          pathId: hitPath.id,
          mode: 'move',
          pointIndex: -1,
          startWorldX: world.x,
          startWorldY: world.y,
          initialPath: hitPath,
          pushedUndo: false
        };
      } else {
        onSelectPath(null);
      }
      return;
    }

    if (tool === 'pattern_select') {
      const zoom = Math.max(0.05, cameraRef.current.zoom);
      const handleHitRadius = Math.max(12, 12 / zoom);

      // 1. Comprobar si pincha un vértice del patrón seleccionado
      if (selectedPatternIdRef.current) {
        const sel = doc.floorPatterns.find((p) => p.id === selectedPatternIdRef.current);
        if (sel) {
          const vIdx = sel.points.findIndex(
            (pt) => Math.hypot(pt.x - world.x, pt.y - world.y) <= handleHitRadius
          );
          if (vIdx >= 0) {
            e.currentTarget.setPointerCapture(e.pointerId);
            patternDragRef.current = {
              patternId: sel.id,
              mode: 'vertex',
              vertexIndex: vIdx,
              startWorldX: world.x,
              startWorldY: world.y,
              initialPattern: sel,
              pushedUndo: false
            };
            return;
          }
        }
      }

      // 2. Comprobar si pincha dentro de un patrón existente
      const hit = findTopmostFloorPatternAt(doc.floorPatterns, world.x, world.y);
      if (hit) {
        onSelectPattern(hit.id);
        e.currentTarget.setPointerCapture(e.pointerId);
        patternDragRef.current = {
          patternId: hit.id,
          mode: 'move',
          vertexIndex: -1,
          startWorldX: world.x,
          startWorldY: world.y,
          initialPattern: hit,
          pushedUndo: false
        };
      } else {
        onSelectPattern(null);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (panDragRef.current) {
      const dx = e.clientX - panDragRef.current.startX;
      const dy = e.clientY - panDragRef.current.startY;
      cameraRef.current.x = panDragRef.current.origX + dx;
      cameraRef.current.y = panDragRef.current.origY + dy;
      applyCameraTransform();
      return;
    }

    const world = screenToWorld(e.clientX, e.clientY);
    hoverWorldRef.current = world;

    if (paintingRef.current) {
      const prev = { mx: paintingRef.current.lastMx, my: paintingRef.current.lastMy };
      applyLiveBrushAt(world.x, world.y, prev).then((res) => {
        if (res && paintingRef.current) {
          paintingRef.current.lastMx = res.mx;
          paintingRef.current.lastMy = res.my;
          if (res.dirty) paintingRef.current.dirty = true;
        }
      });
      redrawOverlay();
      return;
    }

    if (rectDraftRef.current) {
      rectDraftRef.current.x1 = world.x;
      rectDraftRef.current.y1 = world.y;
      redrawOverlay();
      return;
    }

    if (patternDragRef.current) {
      const drag = patternDragRef.current;
      if (!drag.pushedUndo) {
        onBeforeMutate();
        drag.pushedUndo = true;
      }
      const nextPatterns = mapDocRef.current.floorPatterns.map((p) => {
        if (p.id !== drag.patternId) return p;
        if (drag.mode === 'vertex') {
          return updateFloorPatternVertex(drag.initialPattern, drag.vertexIndex, world.x, world.y);
        }
        return translateFloorPattern(
          drag.initialPattern,
          world.x - drag.startWorldX,
          world.y - drag.startWorldY
        );
      });
      onFloorPatternsChange(nextPatterns, false);
      return;
    }

    if (pathFreehandRef.current) {
      const prev = pathFreehandRef.current[pathFreehandRef.current.length - 1];
      if (!prev || Math.hypot(world.x - prev.x, world.y - prev.y) >= 10) {
        pathFreehandRef.current.push(world);
        redrawLivePathPreview();
        redrawOverlay();
      }
      return;
    }

    if (pathDragRef.current) {
      const drag = pathDragRef.current;
      if (!drag.pushedUndo) {
        onBeforeMutate();
        drag.pushedUndo = true;
      }
      const nextPaths = (mapDocRef.current.paths || []).map((p) => {
        if (p.id !== drag.pathId) return p;
        if (drag.mode === 'point') {
          return updateEditorPathPoint(drag.initialPath, drag.pointIndex, world.x, world.y);
        }
        return translateEditorPath(
          drag.initialPath,
          world.x - drag.startWorldX,
          world.y - drag.startWorldY
        );
      });
      onPathsChange(nextPaths, false);
      return;
    }

    if (pathPointsDraftRef.current.length > 0) {
      redrawLivePathPreview();
    }

    redrawOverlay();
  };

  const handlePointerUp = () => {
    if (panDragRef.current) {
      panDragRef.current = null;
      return;
    }

    if (paintingRef.current) {
      const hadDirty = paintingRef.current.dirty;
      paintingRef.current = null;
      if (hadDirty) {
        onTerrainMutated();
      }
      return;
    }

    if (rectDraftRef.current) {
      const { x0, y0, x1, y1 } = rectDraftRef.current;
      rectDraftRef.current = null;
      const assetRef = patternSettingsRef.current.assetRef;
      if (assetRef && Math.abs(x1 - x0) >= 16 && Math.abs(y1 - y0) >= 16) {
        const newPat = createFloorPatternShape({
          kind: 'rectangle',
          points: createRectanglePoints(x0, y0, x1, y1),
          assetRef,
          rotationDeg: patternSettingsRef.current.rotationDeg,
          scale: patternSettingsRef.current.scale,
          softEdge: patternSettingsRef.current.softEdge,
          softEdgePx: patternSettingsRef.current.softEdgePx,
          opacity: patternSettingsRef.current.opacity,
          zIndex: mapDocRef.current.floorPatterns.length
        });
        onFloorPatternsChange([...mapDocRef.current.floorPatterns, newPat], true);
        onSelectPattern(newPat.id);
      }
      redrawOverlay();
      return;
    }

    if (pathFreehandRef.current) {
      const raw = pathFreehandRef.current;
      pathFreehandRef.current = null;
      redrawLivePathPreview();
      const ps = pathSettingsRef.current;
      const simplified = simplifyFreehandPathPoints(
        raw,
        Math.max(24, mapDocRef.current.pixelsPerGrid * 0.16),
        16
      );
      if (ps.assetRef && simplified.length >= 2) {
        const cachedTex = localEditorTextureLoader.getCachedTextureSync(ps.assetRef, 'path');
        const existing = mapDocRef.current.paths || [];
        const newPath = createEditorPathShape({
          points: simplified,
          assetRef: ps.assetRef,
          widthPx: ps.widthPx || cachedTex?.height || DEFAULT_PATH_WIDTH_PX,
          scale: ps.scale,
          flipSide: ps.flipSide,
          closed: ps.closed,
          opacity: ps.opacity,
          zIndex: existing.length
        });
        onPathsChange([...existing, newPath], true);
        onSelectPath(newPath.id);
      }
      redrawOverlay();
      return;
    }

    if (pathDragRef.current) {
      pathDragRef.current = null;
      return;
    }

    if (patternDragRef.current) {
      patternDragRef.current = null;
    }
  };

  const handleDoubleClick = () => {
    if (activeToolRef.current === 'pattern_poly' && polyDraftRef.current.length >= 3) {
      const assetRef = patternSettingsRef.current.assetRef;
      if (!assetRef) return;
      const newPat = createFloorPatternShape({
        kind: 'polygon',
        points: polyDraftRef.current,
        assetRef,
        rotationDeg: patternSettingsRef.current.rotationDeg,
        scale: patternSettingsRef.current.scale,
        softEdge: patternSettingsRef.current.softEdge,
        softEdgePx: patternSettingsRef.current.softEdgePx,
        opacity: patternSettingsRef.current.opacity,
        zIndex: mapDocRef.current.floorPatterns.length
      });
      polyDraftRef.current = [];
      onFloorPatternsChange([...mapDocRef.current.floorPatterns, newPat], true);
      onSelectPattern(newPat.id);
      redrawOverlay();
      return;
    }

    if (activeToolRef.current === 'path_points' && pathPointsDraftRef.current.length >= 2) {
      const ps = pathSettingsRef.current;
      if (!ps.assetRef) return;
      const pts = [...pathPointsDraftRef.current];
      if (pts.length >= 3) {
        const last = pts[pts.length - 1];
        const prev = pts[pts.length - 2];
        if (Math.hypot(last.x - prev.x, last.y - prev.y) < 12) {
          pts.pop();
        }
      }
      const cachedTex = localEditorTextureLoader.getCachedTextureSync(ps.assetRef, 'path');
      const existing = mapDocRef.current.paths || [];
      const newPath = createEditorPathShape({
        points: pts,
        assetRef: ps.assetRef,
        widthPx: ps.widthPx || cachedTex?.height || DEFAULT_PATH_WIDTH_PX,
        scale: ps.scale,
        flipSide: ps.flipSide,
        closed: ps.closed,
        opacity: ps.opacity,
        zIndex: existing.length
      });
      pathPointsDraftRef.current = [];
      redrawLivePathPreview();
      onPathsChange([...existing, newPath], true);
      onSelectPath(newPath.id);
      redrawOverlay();
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const host = hostRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const oldZoom = cameraRef.current.zoom;
    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    const newZoom = Math.max(0.05, Math.min(2.5, oldZoom * factor));
    const worldX = (sx - cameraRef.current.x) / oldZoom;
    const worldY = (sy - cameraRef.current.y) / oldZoom;

    cameraRef.current.zoom = newZoom;
    cameraRef.current.x = sx - worldX * newZoom;
    cameraRef.current.y = sy - worldY * newZoom;
    applyCameraTransform();
    redrawOverlay();
  };

  const adjustZoomBy = (factor: number) => {
    const host = hostRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const oldZoom = cameraRef.current.zoom;
    const newZoom = Math.max(0.05, Math.min(2.5, oldZoom * factor));
    const wx = (cx - cameraRef.current.x) / oldZoom;
    const wy = (cy - cameraRef.current.y) / oldZoom;
    cameraRef.current.zoom = newZoom;
    cameraRef.current.x = cx - wx * newZoom;
    cameraRef.current.y = cy - wy * newZoom;
    applyCameraTransform();
    redrawOverlay();
  };

  const cursorClass = spacePressed
    ? 'cursor-grab active:cursor-grabbing'
    : activeTool === 'terrain_brush' || activeTool === 'terrain_erase'
    ? 'cursor-crosshair'
    : activeTool === 'terrain_eyedropper' || activeTool === 'terrain_fill'
    ? 'cursor-copy'
    : activeTool === 'pattern_rect' ||
      activeTool === 'pattern_poly' ||
      activeTool === 'path_draw' ||
      activeTool === 'path_points'
    ? 'cursor-crosshair'
    : 'cursor-default';

  return (
    <div
      className={`flex-1 min-w-0 h-full relative overflow-hidden bg-slate-950 select-none ${cursorClass}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={() => {
        hoverWorldRef.current = null;
        redrawOverlay();
      }}
      onDoubleClick={handleDoubleClick}
      onWheel={handleWheel}
      onAuxClick={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
    >
      <div
        ref={hostRef}
        aria-label="Lienzo PixiJS del editor de mapas"
        className="w-full h-full"
      />

      {/* Info discreta superior */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 pointer-events-none px-3 py-1 rounded-full bg-slate-900/85 border border-slate-700/80 text-[11px] text-slate-300 shadow">
        {mapDoc.cols}×{mapDoc.rows} casillas · {mapDoc.pixelsPerGrid} px/casilla · Espacio+arrastrar o botón central para mover · Rueda para zoom
      </div>

      {/* Controles inferiores de cuadrícula y zoom */}
      <div
        className="absolute bottom-4 right-4 flex items-center gap-1.5 bg-slate-900/90 border border-slate-700 rounded-lg px-2 py-1.5 shadow-xl text-xs text-slate-200"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onToggleGrid}
          className={`px-2 py-1 rounded flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors ${
            mapDoc.showGrid
              ? 'bg-sky-600/30 text-sky-200 border border-sky-500/60'
              : 'hover:bg-slate-800 text-slate-400 border border-transparent'
          }`}
          title="Mostrar u ocultar cuadrícula (G)"
        >
          <GridIcon className="w-3.5 h-3.5" />
          <span>Cuadrícula</span>
        </button>
        <div className="w-[1px] h-4 bg-slate-700 mx-0.5" />
        <button
          type="button"
          onClick={() => adjustZoomBy(1 / 1.25)}
          className="p-1 rounded hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
          title="Alejar"
          aria-label="Alejar lienzo"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <span className="font-mono text-[11px] min-w-[44px] text-center">{zoomPercent}%</span>
        <button
          type="button"
          onClick={() => adjustZoomBy(1.25)}
          className="p-1 rounded hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
          title="Acercar"
          aria-label="Acercar lienzo"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <div className="w-[1px] h-4 bg-slate-700 mx-0.5" />
        <button
          type="button"
          onClick={fitMapToView}
          className="p-1 rounded hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
          title="Ajustar mapa a la pantalla"
          aria-label="Ajustar mapa a la pantalla"
        >
          <Crosshair className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
