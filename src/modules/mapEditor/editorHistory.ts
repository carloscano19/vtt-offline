/**
 * editorHistory.ts — Pila pura de Deshacer / Rehacer (Ctrl+Z / Ctrl+Shift+Z)
 * para el Editor de Mapas (terreno + patrones de suelo).
 */

import type {
  EditorBaseImage,
  EditorCaveData,
  EditorFloorBrushData,
  EditorFloorTileCell,
  EditorLightSource,
  EditorLiquidData,
  EditorMapTerrainData,
  EditorObjectInstance,
  EditorPathShape,
  EditorPortalShape,
  EditorRoofZone,
  EditorWallShape,
  FloorPatternShape
} from '../../types/mapEditor';
import {
  cloneEditorBaseImage,
  cloneEditorCaveData,
  cloneEditorFloorTiles,
  cloneEditorLights,
  cloneEditorObjects,
  cloneEditorPaths,
  cloneEditorPortals,
  cloneEditorRoofs,
  cloneEditorWalls,
  cloneFloorPatterns,
  cloneTerrainData
} from './editorMapStorage';
import { cloneFloorBrushData } from './floorBrushEngine';
import { cloneLiquidData } from './liquidEngine';

export interface EditorDocumentSnapshot {
  cols?: number;
  rows?: number;
  pixelsPerGrid?: number;
  voidBackground?: boolean;
  cropToContentOnExport?: boolean;
  baseImage?: EditorBaseImage;
  terrain: EditorMapTerrainData;
  floorBrush?: EditorFloorBrushData;
  liquid?: EditorLiquidData;
  floorPatterns: FloorPatternShape[];
  floorTiles?: EditorFloorTileCell[];
  paths?: EditorPathShape[];
  walls?: EditorWallShape[];
  caves?: EditorCaveData;
  portals?: EditorPortalShape[];
  objects?: EditorObjectInstance[];
  roofs?: EditorRoofZone[];
  lights?: EditorLightSource[];
}

export function cloneEditorSnapshot(snap: EditorDocumentSnapshot): EditorDocumentSnapshot {
  const cols = snap.cols ?? 30;
  const rows = snap.rows ?? 20;
  return {
    ...(snap.cols !== undefined ? { cols: snap.cols } : {}),
    ...(snap.rows !== undefined ? { rows: snap.rows } : {}),
    ...(snap.pixelsPerGrid !== undefined ? { pixelsPerGrid: snap.pixelsPerGrid } : {}),
    ...(snap.voidBackground !== undefined ? { voidBackground: snap.voidBackground } : {}),
    ...(snap.cropToContentOnExport !== undefined
      ? { cropToContentOnExport: snap.cropToContentOnExport }
      : {}),
    ...(snap.baseImage ? { baseImage: cloneEditorBaseImage(snap.baseImage) } : {}),
    terrain: cloneTerrainData(snap.terrain),
    ...(snap.floorBrush ? { floorBrush: cloneFloorBrushData(snap.floorBrush, cols, rows) } : {}),
    ...(snap.liquid ? { liquid: cloneLiquidData(snap.liquid, cols, rows) } : {}),
    floorPatterns: cloneFloorPatterns(snap.floorPatterns),
    floorTiles: cloneEditorFloorTiles(snap.floorTiles),
    paths: cloneEditorPaths(snap.paths),
    walls: cloneEditorWalls(snap.walls),
    caves: snap.caves ? cloneEditorCaveData(snap.caves, cols, rows) : undefined,
    portals: cloneEditorPortals(snap.portals),
    objects: cloneEditorObjects(snap.objects),
    roofs: cloneEditorRoofs(snap.roofs),
    lights: cloneEditorLights(snap.lights)
  };
}

export class EditorHistoryStack {
  private past: EditorDocumentSnapshot[] = [];
  private future: EditorDocumentSnapshot[] = [];
  private maxEntries: number;

  constructor(maxEntries = 40) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  public push(beforeState: EditorDocumentSnapshot): void {
    this.past.push(cloneEditorSnapshot(beforeState));
    if (this.past.length > this.maxEntries) {
      this.past.shift();
    }
    this.future = [];
  }

  public canUndo(): boolean {
    return this.past.length > 0;
  }

  public canRedo(): boolean {
    return this.future.length > 0;
  }

  public getUndoCount(): number {
    return this.past.length;
  }

  public getRedoCount(): number {
    return this.future.length;
  }

  public undo(currentState: EditorDocumentSnapshot): EditorDocumentSnapshot | null {
    const previous = this.past.pop();
    if (!previous) return null;
    this.future.push(cloneEditorSnapshot(currentState));
    return cloneEditorSnapshot(previous);
  }

  public redo(currentState: EditorDocumentSnapshot): EditorDocumentSnapshot | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(cloneEditorSnapshot(currentState));
    return cloneEditorSnapshot(next);
  }

  public clear(): void {
    this.past = [];
    this.future = [];
  }
}
