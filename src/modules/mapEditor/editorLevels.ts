/**
 * editorLevels.ts — Definición de los 7 niveles de trabajo de abajo arriba del Editor de Mapas:
 *   1 Terreno · 2 Atrezzo exterior · 3 Suelos · 4 Paredes y puertas · 5 Atrezzo interior · 6 Caminos y agua · 7 Luces
 *
 * Incluye:
 * - Atajos 1–7 y mapeo herramienta ↔ nivel.
 * - Orden canónico de dibujado en el lienzo PixiJS.
 * - Filtro inteligente de objetos de Atrezzo exterior (naturaleza) vs Atrezzo interior (mobiliario).
 * - Guía de primeros pasos progresiva para mapas vacíos (cerrable y persistida en localStorage).
 *
 * 100 % puro y local (sin red ni Supabase).
 */

import type { EditorAssetRecord, EditorAssetToolType } from '../../db/dexie';
import type { EditorLevelId, EditorMapRecord, EditorObjectLayer } from '../../types/mapEditor';
import type { MapEditorToolId } from '../../ui/mapEditor/MapEditorCanvas';
import { normalizeSearchString } from './editorAssetCategories';
import { hasPaintedFloorBrushPixels } from './floorBrushEngine';

export interface EditorLevelDefinition {
  id: EditorLevelId;
  shortName: string;
  title: string;
  helpLine: string;
  defaultTool: MapEditorToolId;
  assetToolType: EditorAssetToolType | null;
  comingSoon?: boolean;
}

export const EDITOR_LEVELS: readonly EditorLevelDefinition[] = [
  {
    id: 1,
    shortName: 'Terreno',
    title: '1. Terreno',
    helpLine: 'Pinta la base del mapa: hierba, roca, arena…',
    defaultTool: 'terrain_brush',
    assetToolType: 'terrain'
  },
  {
    id: 2,
    shortName: 'Exterior',
    title: '2. Atrezzo exterior',
    helpLine: 'Siembra árboles, rocas, arbustos, setas y naturaleza',
    defaultTool: 'object_brush',
    assetToolType: 'object'
  },
  {
    id: 3,
    shortName: 'Suelos',
    title: '3. Suelos',
    helpLine: 'Pinta suelos con bordes suaves, rectángulos o formas libres (baldosas, tablones…)',
    defaultTool: 'floor_brush',
    assetToolType: 'pattern'
  },
  {
    id: 4,
    shortName: 'Paredes',
    title: '4. Paredes y puertas',
    helpLine: 'Dibuja paredes, salas, cuevas, puertas y ventanas',
    defaultTool: 'wall_draw',
    assetToolType: 'wall'
  },
  {
    id: 5,
    shortName: 'Interior',
    title: '5. Atrezzo interior',
    helpLine: 'Amuebla habitaciones: mesas, sillas, alfombras, cofres…',
    defaultTool: 'object_place',
    assetToolType: 'object'
  },
  {
    id: 6,
    shortName: 'Caminos y agua',
    title: '6. Caminos y agua',
    helpLine: 'Traza caminos, senderos y cursos de agua',
    defaultTool: 'path_draw',
    assetToolType: 'path'
  },
  {
    id: 7,
    shortName: 'Luces',
    title: '7. Luces',
    helpLine: 'Coloca antorchas, lámparas y luces dinámicas bloqueadas por las paredes',
    defaultTool: 'light_place',
    assetToolType: null
  }
];

/**
 * Orden estricto de dibujado de abajo arriba en PixiJS:
 * terreno -> atrezzo exterior -> suelos -> paredes y puertas -> atrezzo interior -> caminos
 */
export const CANVAS_DRAW_LAYER_ORDER = [
  'terrain',
  'exterior_objects',
  'floors',
  'walls_and_portals',
  'interior_objects',
  'paths'
] as const;

export type CanvasDrawLayerId = (typeof CANVAS_DRAW_LAYER_ORDER)[number];

export function getLevelDefinition(level: EditorLevelId): EditorLevelDefinition {
  return EDITOR_LEVELS.find((l) => l.id === level) || EDITOR_LEVELS[0];
}

export function resolveLevelFromShortcutKey(key: string): EditorLevelId | null {
  if (key >= '1' && key <= '7') {
    return Number(key) as EditorLevelId;
  }
  return null;
}

export type BrushEraserToggleResult =
  | { kind: 'switch_tool'; nextTool: MapEditorToolId }
  | { kind: 'set_floor_mode'; nextMode: 'paint' | 'erase' }
  | { kind: 'set_liquid_mode'; nextMode: 'paint' | 'erase' }
  | { kind: 'set_object_mode'; nextMode: 'paint' | 'erase' }
  | null;

/**
 * Resuelve qué hace la tecla `E` al alternar Pincel / Goma en todos los pinceles:
 * terreno, suelos, líquidos, objetos (modo Sembrar) y cuevas.
 */
export function resolveBrushEraserToggle(
  activeTool: MapEditorToolId,
  modes: {
    floorMode?: 'paint' | 'erase';
    liquidMode?: 'paint' | 'erase';
    objectMode?: 'paint' | 'erase';
  }
): BrushEraserToggleResult {
  if (activeTool === 'terrain_brush') return { kind: 'switch_tool', nextTool: 'terrain_erase' };
  if (activeTool === 'terrain_erase') return { kind: 'switch_tool', nextTool: 'terrain_brush' };
  if (activeTool === 'cave_brush') return { kind: 'switch_tool', nextTool: 'cave_erase' };
  if (activeTool === 'cave_erase') return { kind: 'switch_tool', nextTool: 'cave_brush' };
  if (activeTool === 'floor_brush') {
    return {
      kind: 'set_floor_mode',
      nextMode: modes.floorMode === 'erase' ? 'paint' : 'erase'
    };
  }
  if (activeTool === 'liquid_brush') {
    return {
      kind: 'set_liquid_mode',
      nextMode: modes.liquidMode === 'erase' ? 'paint' : 'erase'
    };
  }
  if (activeTool === 'object_brush') {
    return {
      kind: 'set_object_mode',
      nextMode: modes.objectMode === 'erase' ? 'paint' : 'erase'
    };
  }
  return null;
}

export function getObjectLayerForLevel(level: EditorLevelId): EditorObjectLayer {
  return level === 2 ? 'exterior' : 'interior';
}

export function getLevelForTool(
  tool: MapEditorToolId,
  currentLevel: EditorLevelId = 1
): EditorLevelId {
  if (tool.startsWith('terrain_')) return 1;
  if (tool === 'object_brush' || tool === 'object_place' || tool === 'object_select') {
    return currentLevel === 2 ? 2 : 5;
  }
  if (tool === 'floor_brush' || tool === 'floor_tile_brush' || tool.startsWith('pattern_')) return 3;
  if (
    tool.startsWith('wall_') ||
    tool.startsWith('room_') ||
    tool.startsWith('portal_') ||
    tool.startsWith('cave_')
  )
    return 4;
  if (tool.startsWith('path_') || tool === 'liquid_brush') return 6;
  if (tool === 'light_place' || tool === 'light_select' || tool === 'lights_placeholder') return 7;
  return currentLevel;
}

const EXTERIOR_PROP_KEYWORDS = [
  'tree',
  'trees',
  'arbol',
  'arboles',
  'rock',
  'rocks',
  'roca',
  'rocas',
  'boulder',
  'stone',
  'stones',
  'mushroom',
  'mushrooms',
  'seta',
  'setas',
  'fungi',
  'bush',
  'bushes',
  'shrub',
  'arbusto',
  'arbustos',
  'foliage',
  'plant',
  'plants',
  'planta',
  'plantas',
  'grass',
  'hierba',
  'fern',
  'leaf',
  'leaves',
  'hoja',
  'hojas',
  'stump',
  'log',
  'branch',
  'tronco',
  'flora',
  'nature',
  'naturaleza',
  'forest',
  'bosque',
  'flower',
  'flowers',
  'flor',
  'flores',
  'vine',
  'vines',
  'moss',
  'musgo',
  'cactus',
  'cliff',
  'water',
  'pond',
  'campfire',
  'tent',
  'camp',
  'ruins',
  'ruina',
  'rubble',
  'debris',
  'grave',
  'tomb',
  'statue'
];

const INTERIOR_PROP_KEYWORDS = [
  'chair',
  'chairs',
  'silla',
  'sillas',
  'stool',
  'bench',
  'banco',
  'table',
  'tables',
  'mesa',
  'mesas',
  'desk',
  'rug',
  'rugs',
  'carpet',
  'alfombra',
  'alfombras',
  'chest',
  'chests',
  'cofre',
  'cofres',
  'bed',
  'beds',
  'cama',
  'camas',
  'shelf',
  'bookshelf',
  'bookcase',
  'estanteria',
  'book',
  'books',
  'libro',
  'barrel',
  'barrels',
  'barril',
  'crate',
  'crates',
  'caja',
  'furniture',
  'mueble',
  'muebles',
  'tavern',
  'taberna',
  'inn',
  'kitchen',
  'cocina',
  'throne',
  'trono',
  'altar',
  'cabinet',
  'wardrobe',
  'armario',
  'candle',
  'torch',
  'lamp',
  'brazier',
  'lantern',
  'carpet',
  'tapestry',
  'banner',
  'curtain',
  'bottle',
  'mug',
  'plate',
  'potion',
  'anvil',
  'forge',
  'cauldron',
  'cage',
  'weapon',
  'armor',
  'shield',
  'pillow',
  'couch',
  'sofa'
];

function buildAssetKeywordHaystack(asset: EditorAssetRecord): string {
  const ddTags = Array.isArray(asset.ddTags) ? asset.ddTags.join(' ') : '';
  return normalizeSearchString(
    `${asset.cleanName} ${asset.relativePath} ${asset.category} ${asset.subcategory} ${ddTags} ${(asset.tags || []).join(' ')}`
  );
}

function matchesAnyKeyword(haystack: string, keywords: readonly string[]): boolean {
  const padded = ` ${haystack.replace(/[^a-z0-9]+/g, ' ')} `;
  for (const kw of keywords) {
    if (padded.includes(` ${kw} `)) return true;
  }
  return false;
}

export function isExteriorPropAsset(asset: EditorAssetRecord): boolean {
  if (asset.category === 'Nature') return true;
  const hay = buildAssetKeywordHaystack(asset);
  return matchesAnyKeyword(hay, EXTERIOR_PROP_KEYWORDS);
}

export function isInteriorPropAsset(asset: EditorAssetRecord): boolean {
  if (asset.category === 'Furniture') {
    const hay = buildAssetKeywordHaystack(asset);
    if (matchesAnyKeyword(hay, EXTERIOR_PROP_KEYWORDS) && !matchesAnyKeyword(hay, INTERIOR_PROP_KEYWORDS)) {
      return false;
    }
    return true;
  }
  const hay = buildAssetKeywordHaystack(asset);
  return matchesAnyKeyword(hay, INTERIOR_PROP_KEYWORDS);
}

/**
 * Filtra los assets de tipo Objetos para el filtro por defecto del nivel:
 * - Nivel 2 (`'exterior'`): naturaleza (árboles, rocas, setas, arbustos…).
 * - Nivel 5 (`'interior'`): mobiliario (sillas, mesas, alfombras, cofres…).
 * Si el pack no tiene coincidencias en el subconjunto (pack muy pequeño), devuelve todos para no dejarlo vacío.
 */
export function filterObjectsForPropLevel(
  objectAssets: readonly EditorAssetRecord[],
  layer: EditorObjectLayer,
  includeAllOverride = false
): { assets: EditorAssetRecord[]; isFilteredSubset: boolean; subsetCount: number } {
  if (includeAllOverride) {
    return {
      assets: [...objectAssets],
      isFilteredSubset: false,
      subsetCount: objectAssets.length
    };
  }
  const predicate = layer === 'exterior' ? isExteriorPropAsset : isInteriorPropAsset;
  const matched = objectAssets.filter(predicate);
  if (matched.length === 0) {
    return {
      assets: [...objectAssets],
      isFilteredSubset: false,
      subsetCount: 0
    };
  }
  return {
    assets: matched,
    isFilteredSubset: true,
    subsetCount: matched.length
  };
}

export interface FirstStepsGuideState {
  visible: boolean;
  stepNumber: number;
  suggestedLevel: EditorLevelId;
  message: string;
  ctaLabel: string;
}

export const FIRST_STEPS_STORAGE_KEY = 'vtt_map_editor_first_steps_dismissed';

export function loadFirstStepsDismissed(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(FIRST_STEPS_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveFirstStepsDismissed(dismissed: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      if (dismissed) localStorage.setItem(FIRST_STEPS_STORAGE_KEY, '1');
      else localStorage.removeItem(FIRST_STEPS_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Guía de primeros pasos progresiva para un mapa vacío:
 * 1. Sin terreno base -> sugiere Nivel 1: "Empieza por el nivel 1: elige un terreno base y pulsa Rellenar todo".
 * 2. Ya tiene terreno base, sin suelos ni paredes ni objetos -> sugiere Nivel 2 (Atrezzo exterior) o Nivel 3 (Suelos).
 * 3. Ya tiene suelos/exterior pero sin paredes -> sugiere Nivel 4 (Paredes y puertas).
 * 4. Ya tiene paredes pero sin mobiliario interior -> sugiere Nivel 5 (Atrezzo interior).
 * 5. Ya tiene interior pero sin caminos -> sugiere Nivel 6 (Agua y caminos).
 * 6. Cuando ya completó los pasos básicos -> se oculta sola.
 */
export function computeFirstStepsGuide(
  doc: EditorMapRecord | null,
  dismissed: boolean
): FirstStepsGuideState | null {
  if (dismissed || !doc) return null;

  const hasBaseTerrain = Boolean(doc.terrain?.slots?.[0]?.assetRef) || Boolean(doc.voidBackground);
  const hasExteriorObjects = (doc.objects || []).some((o) => o.layer === 'exterior');
  const hasFloors =
    (doc.floorPatterns?.length || 0) > 0 ||
    (doc.floorTiles?.length || 0) > 0 ||
    hasPaintedFloorBrushPixels(doc.floorBrush);
  const hasWalls = (doc.walls?.length || 0) > 0 || (doc.caves?.contours?.length || 0) > 0;
  const hasInteriorObjects = (doc.objects || []).some((o) => o.layer === 'interior');
  const hasPaths = (doc.paths?.length || 0) > 0;

  if (!hasBaseTerrain) {
    return {
      visible: true,
      stepNumber: 1,
      suggestedLevel: 1,
      message: 'Empieza por el nivel 1: elige un terreno base y pulsa Rellenar todo',
      ctaLabel: 'Ir al nivel 1'
    };
  }

  if (!hasExteriorObjects && !hasFloors && !hasWalls) {
    return {
      visible: true,
      stepNumber: 2,
      suggestedLevel: 2,
      message: '¡Bien! Ahora pasa al nivel 2 para sembrar árboles y rocas, o al nivel 3 para suelos',
      ctaLabel: 'Ir al nivel 2'
    };
  }

  if (!hasWalls) {
    return {
      visible: true,
      stepNumber: 3,
      suggestedLevel: 4,
      message: 'Siguiente paso: nivel 4 para levantar paredes, cuevas y puertas',
      ctaLabel: 'Ir al nivel 4'
    };
  }

  if (!hasInteriorObjects) {
    return {
      visible: true,
      stepNumber: 4,
      suggestedLevel: 5,
      message: 'Ahora amuebla el interior en el nivel 5 (mesas, sillas, cofres…)',
      ctaLabel: 'Ir al nivel 5'
    };
  }

  if (!hasPaths) {
    return {
      visible: true,
      stepNumber: 5,
      suggestedLevel: 6,
      message: 'Último toque: añade caminos y senderos en el nivel 6',
      ctaLabel: 'Ir al nivel 6'
    };
  }

  return null;
}
