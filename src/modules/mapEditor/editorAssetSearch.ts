/**
 * editorAssetSearch.ts — Árbol de categorías y búsqueda instantánea sobre assets locales del editor.
 *
 * Funciones puras y rápidas pensadas para escalar a decenas de miles de registros en memoria.
 */

import type { EditorAssetCategory, EditorAssetRecord } from '../../db/dexie';
import { EDITOR_ASSET_CATEGORIES, normalizeSearchString } from './editorAssetCategories';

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

export interface EditorAssetFilterOptions {
  query?: string;
  category?: EditorAssetCategory | 'All';
  folderPath?: string | null;
  folderId?: string | null;
  mode?: 'all' | 'favorites' | 'recent';
  recentLimit?: number;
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
    if (folderPath && asset.folderPath !== folderPath) continue;

    if (queryTokens.length > 0) {
      const haystack = normalizeSearchString(
        `${asset.cleanName} ${asset.relativePath} ${asset.category} ${asset.tags.join(' ')}`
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
