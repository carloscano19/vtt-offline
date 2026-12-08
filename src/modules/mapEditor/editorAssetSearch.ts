/**
 * editorAssetSearch.ts — Árbol de categorías y búsqueda instantánea sobre assets locales del editor.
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

export interface EditorAssetFilterOptions {
  query?: string;
  category?: EditorAssetCategory | 'All';
  toolType?: EditorAssetToolType | 'All';
  folderPath?: string | null;
  folderId?: string | null;
  mode?: 'all' | 'favorites' | 'recent';
  recentLimit?: number;
}

export function getEffectiveAssetToolType(asset: EditorAssetRecord): EditorAssetToolType {
  return asset.toolType || inferFallbackToolType(asset.category, asset.relativePath);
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
 * Construye el árbol de categorías y sus subcarpetas con conteos.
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
 * Filtra assets locales por modo (todos / favoritos / recientes), carpeta, categoría, subcarpeta
 * y consulta de texto multi-palabra (sobre nombre limpio, ruta relativa, categoría y etiquetas).
 */
export function filterEditorAssets(
  assets: readonly EditorAssetRecord[],
  options: EditorAssetFilterOptions = {}
): EditorAssetRecord[] {
  const {
    query = '',
    category = 'All',
    toolType = 'All',
    folderPath = null,
    folderId = null,
    mode = 'all',
    recentLimit = 200
  } = options;

  const trimmedQuery = normalizeSearchString(query.trim());
  const queryTokens = trimmedQuery ? trimmedQuery.split(/\s+/).filter(Boolean) : [];

  const filtered: EditorAssetRecord[] = [];

  for (const asset of assets) {
    if (folderId && asset.folderId !== folderId) continue;
    if (mode === 'favorites' && !asset.isFavorite) continue;
    if (mode === 'recent' && !asset.lastUsedAt) continue;
    if (category && category !== 'All' && asset.category !== category) continue;
    if (toolType && toolType !== 'All' && getEffectiveAssetToolType(asset) !== toolType) continue;
    if (folderPath && asset.folderPath !== folderPath) continue;

    if (queryTokens.length > 0) {
      const ddTagsStr = Array.isArray(asset.ddTags) ? asset.ddTags.join(' ') : '';
      const haystack = normalizeSearchString(
        `${asset.cleanName} ${asset.relativePath} ${asset.category} ${asset.subcategory} ${ddTagsStr} ${asset.tags.join(' ')}`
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
