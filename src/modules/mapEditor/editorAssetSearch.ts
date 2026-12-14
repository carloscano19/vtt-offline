/**
 * editorAssetSearch.ts — Filtros unificados por tipo de herramienta, subcategorías/etiquetas
 * y búsqueda instantánea sobre assets locales del editor.
 *
 * Funciones puras y rápidas pensadas para escalar a decenas de miles de registros en memoria.
 */

import type {
  EditorAssetCategory,
  EditorAssetRecord,
  EditorAssetToolType
} from '../../db/dexie';
import {
  EDITOR_ASSET_CATEGORIES,
  EDITOR_ASSET_TOOL_TYPES,
  inferFallbackToolType,
  normalizeSearchString
} from './editorAssetCategories';

export interface CategorySubfolderNode {
  folderPath: string;
  label: string;
  count: number;
}

export interface CategoryTreeNode {
  category: EditorAssetCategory;
  count: number;
  subfolders: CategorySubfolderNode[];
}

export interface ToolTypeCountNode {
  toolType: EditorAssetToolType;
  count: number;
}

export interface ToolSubfilterNode {
  key: string;
  label: string;
  count: number;
}

export interface PackFilterOption {
  name: string;
  count: number;
}

export interface EditorAssetFilterOptions {
  query?: string;
  category?: EditorAssetCategory | 'All';
  toolType?: EditorAssetToolType | 'All';
  subfilterKey?: string | null;
  packName?: string | null;
  folderNamesById?: Readonly<Record<string, string | undefined>>;
  folderPath?: string | null;
  folderId?: string | null;
  mode?: 'all' | 'favorites' | 'recent';
  recentLimit?: number;
}

const GENERIC_SUBFILTER_KEYS = new Set([
  'textures',
  'texture',
  'terrain',
  'terrains',
  'pattern',
  'patterns',
  'path',
  'paths',
  'wall',
  'walls',
  'portal',
  'portals',
  'tileset',
  'tilesets',
  'object',
  'objects',
  'default',
  'misc',
  'miscellaneous',
  'other',
  'general',
  'all',
  'colorable',
  'custom',
  'assets',
  'asset',
  'fa',
  'dungeondraft',
  'dd',
  'pack',
  'packs'
]);

const SUBFILTER_TRANSLATIONS_ES: Record<string, string> = {
  rug: 'Alfombras',
  rugs: 'Alfombras',
  carpet: 'Alfombras',
  carpets: 'Alfombras',
  fence: 'Vallas',
  fences: 'Vallas',
  rope: 'Cuerdas',
  ropes: 'Cuerdas',
  chain: 'Cadenas',
  chains: 'Cadenas',
  cliff: 'Acantilados',
  cliffs: 'Acantilados',
  road: 'Carreteras',
  roads: 'Carreteras',
  river: 'Ríos',
  rivers: 'Ríos',
  stream: 'Arroyos',
  streams: 'Arroyos',
  bridge: 'Puentes',
  bridges: 'Puentes',
  stair: 'Escaleras',
  stairs: 'Escaleras',
  door: 'Puertas',
  doors: 'Puertas',
  window: 'Ventanas',
  windows: 'Ventanas',
  gate: 'Portones',
  gates: 'Portones',
  grass: 'Hierba',
  stone: 'Piedra',
  stones: 'Piedras',
  rock: 'Rocas',
  rocks: 'Rocas',
  wood: 'Madera',
  wooden: 'Madera',
  plank: 'Tablones',
  planks: 'Tablones',
  brick: 'Ladrillos',
  bricks: 'Ladrillos',
  cobble: 'Adoquín',
  cobblestone: 'Adoquín',
  tile: 'Baldosas',
  tiles: 'Baldosas',
  floor: 'Suelos',
  floors: 'Suelos',
  water: 'Agua',
  snow: 'Nieve',
  ice: 'Hielo',
  sand: 'Arena',
  dirt: 'Tierra',
  mud: 'Barro',
  lava: 'Lava',
  moss: 'Musgo',
  cave: 'Cueva',
  caves: 'Cuevas',
  hedge: 'Setos',
  hedges: 'Setos',
  foliage: 'Vegetación',
  plant: 'Plantas',
  plants: 'Plantas',
  tree: 'Árboles',
  trees: 'Árboles',
  nature: 'Naturaleza',
  furniture: 'Muebles',
  tavern: 'Taberna',
  dungeon: 'Mazmorra',
  camp: 'Campamento',
  market: 'Mercado',
  lighting: 'Iluminación',
  light: 'Iluminación',
  lights: 'Iluminación',
  debris: 'Escombros',
  ruins: 'Ruinas',
  track: 'Vías',
  tracks: 'Vías',
  rail: 'Raíles',
  rails: 'Raíles',
  curb: 'Bordillos',
  curbs: 'Bordillos',
  shadow: 'Sombras',
  shadows: 'Sombras',
  blood: 'Sangre',
  metal: 'Metal',
  iron: 'Hierro'
};

export function translateSubfilterLabelEs(rawLabel: string): string {
  const cleaned = rawLabel
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const norm = normalizeSearchString(cleaned);
  if (SUBFILTER_TRANSLATIONS_ES[norm]) {
    return SUBFILTER_TRANSLATIONS_ES[norm];
  }
  // Capitalizar primera letra manteniendo resto legible
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/**
 * Extrae las subcategorías y etiquetas útiles de un asset (desde subcarpetas y `.dungeondraft_tags`)
 * descartando carpetas genéricas como `textures`, `paths`, `terrain`, etc.
 */
export function extractAssetSubfilters(asset: EditorAssetRecord): Array<{ key: string; label: string }> {
  const found = new Map<string, string>();
  const addCandidate = (raw: string | undefined | null) => {
    if (!raw) return;
    const cleaned = raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned || cleaned.length < 2) return;
    const norm = normalizeSearchString(cleaned);
    if (!norm || GENERIC_SUBFILTER_KEYS.has(norm) || /^\d+$/.test(norm)) return;
    const label = translateSubfilterLabelEs(cleaned);
    const labelKey = normalizeSearchString(label);
    if (!found.has(labelKey)) {
      found.set(labelKey, label);
    }
  };

  // 1. Subcarpetas reales en relativePath (ignorando el archivo final y carpetas raíz de pack/tool)
  const relSegments = (asset.relativePath || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean);
  if (relSegments.length >= 2) {
    const dirSegments = relSegments.slice(0, -1);
    const texIdx = dirSegments.findIndex((s) => normalizeSearchString(s) === 'textures');
    const usefulDirs = texIdx >= 0 ? dirSegments.slice(texIdx + 2) : dirSegments;
    for (const seg of usefulDirs) {
      addCandidate(seg);
    }
  }

  // 2. Subcategoría deducida
  addCandidate(asset.subcategory);

  // 3. Etiquetas oficiales de `.dungeondraft_tags`
  if (Array.isArray(asset.ddTags)) {
    for (const tag of asset.ddTags) {
      addCandidate(tag);
    }
  }

  // 4. Si no había ni subcarpeta ni ddTags (packs planos o sueltos), aprovechar etiquetas semánticas conocidas
  if (found.size === 0 && Array.isArray(asset.tags)) {
    for (const tag of asset.tags) {
      const norm = normalizeSearchString(tag);
      if (SUBFILTER_TRANSLATIONS_ES[norm]) {
        addCandidate(tag);
      }
    }
  }

  return Array.from(found.entries()).map(([key, label]) => ({ key, label }));
}

export function getEffectiveAssetToolType(asset: EditorAssetRecord): EditorAssetToolType {
  return asset.toolType || inferFallbackToolType(asset.category, asset.relativePath);
}

/**
 * Devuelve el nombre de pack visible de un asset (desde `pack.json`, nombre de `.dungeondraft_pack`,
 * subcarpeta o carpeta conectada).
 */
export function getEffectiveAssetPackName(
  asset: Pick<EditorAssetRecord, 'packName' | 'relativePath' | 'folderId'>,
  folderNamesById?: Readonly<Record<string, string | undefined>>
): string {
  if (asset.packName && asset.packName.trim()) {
    return asset.packName.trim();
  }
  const rel = (asset.relativePath || '').replace(/\\/g, '/');
  const bangIdx = rel.indexOf('!');
  if (bangIdx > 0) {
    const pckPart = rel.slice(0, bangIdx).split('/').pop() || '';
    const cleaned = pckPart
      .replace(/\.dungeondraft_pack$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned) return cleaned;
  }
  const folderName = folderNamesById?.[asset.folderId]?.trim();
  if (folderName) return folderName;

  const firstSeg = rel.split('/').filter(Boolean)[0] || '';
  if (firstSeg && firstSeg.toLowerCase() !== 'textures' && firstSeg.toLowerCase() !== 'data') {
    return firstSeg;
  }
  return 'Pack local';
}

/**
 * Construye la lista ordenada de packs disponibles y su número de assets para el desplegable "Pack: Todos / ...".
 */
export function buildPackFilterOptions(
  assets: readonly EditorAssetRecord[],
  folderNamesById?: Readonly<Record<string, string | undefined>>
): PackFilterOption[] {
  const counts = new Map<string, number>();
  for (const asset of assets) {
    const name = getEffectiveAssetPackName(asset, folderNamesById);
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
}

/**
 * Construye conteos por tipo de herramienta (Terreno, Patrón de suelo, Paredes, Puertas, Caminos, Losetas, Objetos).
 */
export function buildToolTypeCounts(assets: readonly EditorAssetRecord[]): ToolTypeCountNode[] {
  const counts = new Map<EditorAssetToolType, number>();
  for (const t of EDITOR_ASSET_TOOL_TYPES) counts.set(t, 0);
  for (const asset of assets) {
    const t = getEffectiveAssetToolType(asset);
    counts.set(t, (counts.get(t) || 0) + 1);
  }
  return EDITOR_ASSET_TOOL_TYPES.map((toolType) => ({
    toolType,
    count: counts.get(toolType) || 0
  }));
}

/**
 * Construye la lista de subcategorías y etiquetas disponibles para un tipo de herramienta concreto
 * (o para todos si `toolType === 'All'`), sacadas de las subcarpetas y de `.dungeondraft_tags`.
 */
export function buildToolSubfilters(
  assets: readonly EditorAssetRecord[],
  toolType: EditorAssetToolType | 'All'
): ToolSubfilterNode[] {
  const buckets = new Map<string, { label: string; count: number }>();

  for (const asset of assets) {
    if (toolType !== 'All' && getEffectiveAssetToolType(asset) !== toolType) continue;
    const subs = extractAssetSubfilters(asset);
    for (const s of subs) {
      const prev = buckets.get(s.key);
      if (prev) {
        prev.count += 1;
      } else {
        buckets.set(s.key, { label: s.label, count: 1 });
      }
    }
  }

  return Array.from(buckets.entries())
    .map(([key, info]) => ({ key, label: info.label, count: info.count }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.label.localeCompare(b.label, 'es', { sensitivity: 'base' });
    });
}

/**
 * Construye el árbol de categorías y sus subcarpetas con conteos (conservado para compatibilidad de índice).
 */
export function buildCategoryTree(assets: readonly EditorAssetRecord[]): CategoryTreeNode[] {
  const byCategory = new Map<
    EditorAssetCategory,
    { count: number; subfolders: Map<string, { label: string; count: number }> }
  >();

  for (const cat of EDITOR_ASSET_CATEGORIES) {
    byCategory.set(cat, { count: 0, subfolders: new Map() });
  }

  for (const asset of assets) {
    const bucket = byCategory.get(asset.category) || byCategory.get('Other')!;
    bucket.count += 1;

    if (asset.folderPath) {
      const sub = bucket.subfolders.get(asset.folderPath);
      if (sub) {
        sub.count += 1;
      } else {
        const parts = asset.folderPath.split('/');
        const label = asset.subcategory || parts[parts.length - 1] || asset.folderPath;
        bucket.subfolders.set(asset.folderPath, { label, count: 1 });
      }
    }
  }

  const result: CategoryTreeNode[] = [];
  for (const cat of EDITOR_ASSET_CATEGORIES) {
    const bucket = byCategory.get(cat)!;
    if (bucket.count === 0) continue;
    const subfolders: CategorySubfolderNode[] = Array.from(bucket.subfolders.entries())
      .map(([folderPath, info]) => ({
        folderPath,
        label: info.label,
        count: info.count
      }))
      .sort((a, b) => a.label.localeCompare(b.label, 'es', { sensitivity: 'base' }));

    result.push({
      category: cat,
      count: bucket.count,
      subfolders
    });
  }

  return result;
}

/**
 * Filtra assets locales por modo (todos / favoritos / recientes), carpeta, tipo de herramienta,
 * subcategoría/etiqueta (o categoría/subcarpeta) y consulta de texto multi-palabra.
 */
export function filterEditorAssets(
  assets: readonly EditorAssetRecord[],
  options: EditorAssetFilterOptions = {}
): EditorAssetRecord[] {
  const {
    query = '',
    category = 'All',
    toolType = 'All',
    subfilterKey = null,
    packName = null,
    folderNamesById,
    folderPath = null,
    folderId = null,
    mode = 'all',
    recentLimit = 200
  } = options;

  const trimmedQuery = normalizeSearchString(query.trim());
  const queryTokens = trimmedQuery ? trimmedQuery.split(/\s+/).filter(Boolean) : [];
  const normSubfilter = subfilterKey ? normalizeSearchString(subfilterKey) : null;
  const targetPack = packName ? packName.trim() : null;

  const filtered: EditorAssetRecord[] = [];

  for (const asset of assets) {
    if (folderId && asset.folderId !== folderId) continue;
    if (targetPack && getEffectiveAssetPackName(asset, folderNamesById) !== targetPack) continue;
    if (mode === 'favorites' && !asset.isFavorite) continue;
    if (mode === 'recent' && !asset.lastUsedAt) continue;
    if (category && category !== 'All' && asset.category !== category) continue;
    if (toolType && toolType !== 'All' && getEffectiveAssetToolType(asset) !== toolType) continue;
    if (folderPath && asset.folderPath !== folderPath) continue;

    if (normSubfilter) {
      const subs = extractAssetSubfilters(asset);
      if (!subs.some((s) => s.key === normSubfilter)) continue;
    }

    if (queryTokens.length > 0) {
      const ddTagsStr = Array.isArray(asset.ddTags) ? asset.ddTags.join(' ') : '';
      const haystack = normalizeSearchString(
        `${asset.cleanName} ${asset.relativePath} ${asset.category} ${asset.subcategory} ${asset.packName || ''} ${ddTagsStr} ${asset.tags.join(' ')}`
      );
      let allMatch = true;
      for (const tok of queryTokens) {
        if (!haystack.includes(tok)) {
          allMatch = false;
          break;
        }
      }
      if (!allMatch) continue;
    }

    filtered.push(asset);
  }

  if (mode === 'recent') {
    filtered.sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
    return filtered.slice(0, recentLimit);
  }

  filtered.sort((a, b) =>
    a.cleanName.localeCompare(b.cleanName, 'es', { sensitivity: 'base', numeric: true })
  );
  return filtered;
}
