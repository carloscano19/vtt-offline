/**
 * globalEditorSearch.ts — Buscador global del Editor de Mapas (atajo Ctrl/Cmd+K):
 * Busca simultáneamente en:
 * - Pincel de líquido (agua, lava, ácido, arenas movedizas)
 * - Terrenos (Nivel 1)
 * - Patrones de suelo (Nivel 3)
 * - Caminos (Nivel 6)
 * - Objetos (Nivel 2 exterior / Nivel 5 interior)
 * - Paredes y puertas/ventanas (Nivel 4)
 * - Presets de luz (Nivel 7)
 *
 * Incluye un diccionario ampliable de sinónimos español ↔ inglés y agrupa los
 * resultados por "cómo se usa" para saltar al nivel, herramienta y asset exactos.
 *
 * 100 % puro y local (sin red ni servicios en la nube).
 */

import type { EditorAssetRecord } from '../../db/dexie';
import type { EditorLevelId, EditorLiquidType } from '../../types/mapEditor';
import type { MapEditorToolId } from '../../ui/mapEditor/MapEditorCanvas';
import { normalizeSearchString } from './editorAssetCategories';
import { getEffectiveAssetPackName, getEffectiveAssetToolType } from './editorAssetSearch';
import { isExteriorPropAsset, isInteriorPropAsset } from './editorLevels';
import { LIQUID_PRESETS, LIQUID_TYPES } from './liquidEngine';

export type GlobalSearchGroupKey =
  | 'liquid'
  | 'terrain'
  | 'floor'
  | 'path'
  | 'object'
  | 'wall_portal'
  | 'light';

export interface EditorLightPreset {
  id: string;
  label: string;
  description: string;
  keywords: string[];
  color: string;
  brightRadiusCells: number;
  dimRadiusCells: number;
  intensity: number;
  flicker: boolean;
  shadows: boolean;
}

export const EDITOR_LIGHT_PRESETS: readonly EditorLightPreset[] = [
  {
    id: 'light_torch',
    label: 'Antorcha',
    description: 'Luz cálida con parpadeo (3 / 6 casillas)',
    keywords: ['antorcha', 'torch', 'sconce', 'fuego', 'fire', 'llama', 'luz', 'light'],
    color: '#ff9e3d',
    brightRadiusCells: 3,
    dimRadiusCells: 6,
    intensity: 1,
    flicker: true,
    shadows: true
  },
  {
    id: 'light_campfire',
    label: 'Hoguera',
    description: 'Fuego intenso con parpadeo amplio (4 / 8 casillas)',
    keywords: ['hoguera', 'campfire', 'fuego', 'fire', 'campamento', 'brasero', 'brazier', 'luz'],
    color: '#ff7326',
    brightRadiusCells: 4,
    dimRadiusCells: 8,
    intensity: 1.1,
    flicker: true,
    shadows: true
  },
  {
    id: 'light_lantern',
    label: 'Farol / Lámpara',
    description: 'Luz cálida estable sin parpadeo (4 / 8 casillas)',
    keywords: ['farol', 'lampara', 'lantern', 'lamp', 'luz', 'light', 'interior'],
    color: '#ffd27d',
    brightRadiusCells: 4,
    dimRadiusCells: 8,
    intensity: 0.95,
    flicker: false,
    shadows: true
  },
  {
    id: 'light_candle',
    label: 'Vela',
    description: 'Luz íntima suave con parpadeo (1,5 / 3 casillas)',
    keywords: ['vela', 'candle', 'candelabro', 'luz', 'light'],
    color: '#ffbe6b',
    brightRadiusCells: 1.5,
    dimRadiusCells: 3,
    intensity: 0.75,
    flicker: true,
    shadows: true
  },
  {
    id: 'light_arcane',
    label: 'Luz arcana',
    description: 'Resplandor mágico azulado (3 / 6 casillas)',
    keywords: ['arcana', 'magia', 'magic', 'arcane', 'cristal', 'crystal', 'runa', 'luz', 'light'],
    color: '#60a5fa',
    brightRadiusCells: 3,
    dimRadiusCells: 6,
    intensity: 0.95,
    flicker: false,
    shadows: true
  },
  {
    id: 'light_moonlight',
    label: 'Luz lunar',
    description: 'Claridad fría amplia para exteriores nocturnos (5 / 10 casillas)',
    keywords: ['luna', 'lunar', 'moon', 'moonlight', 'noche', 'night', 'exterior', 'luz', 'light'],
    color: '#93c5fd',
    brightRadiusCells: 5,
    dimRadiusCells: 10,
    intensity: 0.65,
    flicker: false,
    shadows: true
  }
];

/**
 * Diccionario ampliable de sinónimos español ↔ inglés para el buscador global.
 * Cada fila es un grupo equivalente: buscar cualquier término del grupo encuentra también los demás.
 */
export const EDITOR_SEARCH_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['agua', 'water', 'river', 'lake', 'pond', 'stream', 'rio', 'lago', 'estanque', 'arroyo', 'charco', 'mar', 'sea'],
  ['lava', 'magma', 'volcan', 'volcano', 'fuego', 'fire', 'flame', 'llama', 'brasa'],
  ['acido', 'acid', 'veneno', 'poison', 'slime', 'pantano', 'swamp', 'toxina'],
  ['arena', 'sand', 'quicksand', 'arenas', 'movedizas', 'desierto', 'desert', 'playa', 'beach', 'duna'],
  ['arbol', 'arboles', 'tree', 'trees', 'oak', 'pine', 'roble', 'pino', 'bosque', 'forest', 'tronco', 'stump', 'log'],
  ['roca', 'rocas', 'rock', 'rocks', 'stone', 'stones', 'boulder', 'piedra', 'piedras', 'penasco', 'cliff', 'acantilado'],
  ['arbusto', 'arbustos', 'bush', 'bushes', 'shrub', 'matorral', 'seto', 'foliage', 'planta', 'plant', 'fern', 'helecho'],
  ['seta', 'setas', 'hongo', 'mushroom', 'mushrooms', 'fungi'],
  ['flor', 'flores', 'flower', 'flowers'],
  ['hierba', 'cesped', 'prado', 'grass', 'meadow', 'turf', 'moss', 'musgo'],
  ['tierra', 'barro', 'lodo', 'dirt', 'mud', 'soil', 'earth', 'gravel', 'grava'],
  ['nieve', 'hielo', 'escarcha', 'snow', 'ice', 'frost', 'glacier'],
  ['puerta', 'puertas', 'porton', 'door', 'doors', 'gate', 'gates', 'portal', 'entrada'],
  ['ventana', 'ventanas', 'vidriera', 'window', 'windows', 'stained'],
  ['pared', 'paredes', 'muro', 'muros', 'tabique', 'wall', 'walls', 'brick', 'ladrillo'],
  ['camino', 'caminos', 'sendero', 'carretera', 'calzada', 'path', 'paths', 'road', 'trail', 'track'],
  ['valla', 'cerca', 'reja', 'fence', 'railing', 'palisade', 'empalizada'],
  ['puente', 'bridge', 'pasarela'],
  ['escalera', 'escaleras', 'stairs', 'staircase', 'ladder', 'steps'],
  ['suelo', 'suelos', 'piso', 'floor', 'floors', 'tile', 'tiles', 'baldosa', 'baldosas', 'losa', 'flagstone', 'cobble', 'adoquin'],
  ['madera', 'tablon', 'tablones', 'wood', 'wooden', 'plank', 'planks', 'timber', 'parquet'],
  ['mesa', 'mesas', 'escritorio', 'table', 'tables', 'desk', 'counter', 'barra'],
  ['silla', 'sillas', 'taburete', 'banco', 'chair', 'chairs', 'stool', 'bench', 'seat'],
  ['cama', 'camas', 'litera', 'bed', 'beds', 'mattress', 'cot'],
  ['cofre', 'cofres', 'baul', 'chest', 'chests', 'trunk', 'treasure', 'tesoro'],
  ['alfombra', 'alfombras', 'tapiz', 'rug', 'rugs', 'carpet', 'tapestry'],
  ['barril', 'barriles', 'tonel', 'barrel', 'barrels', 'keg', 'cask'],
  ['caja', 'cajas', 'crate', 'crates', 'box', 'boxes'],
  ['estanteria', 'libreria', 'libro', 'libros', 'bookshelf', 'bookcase', 'shelf', 'book', 'books'],
  ['armario', 'cabinet', 'wardrobe', 'cupboard', 'drawer'],
  ['antorcha', 'antorchas', 'torch', 'torches', 'sconce', 'brazier', 'brasero'],
  ['luz', 'luces', 'lampara', 'farol', 'vela', 'light', 'lights', 'lamp', 'lantern', 'candle', 'hoguera', 'campfire'],
  ['tejado', 'tejados', 'teja', 'roof', 'roofs', 'shingle', 'thatch'],
  ['trono', 'throne', 'altar', 'statue', 'estatua', 'tumba', 'tomb', 'grave'],
  ['carro', 'carreta', 'cart', 'wagon', 'boat', 'barco', 'bote'],
  ['tienda', 'campamento', 'tent', 'camp'],
  ['caldero', 'fragua', 'yunque', 'cauldron', 'forge', 'anvil'],
  ['cuerda', 'cadena', 'rope', 'chain'],
  ['ruina', 'ruinas', 'escombros', 'ruins', 'rubble', 'debris']
];

const SYNONYM_LOOKUP: ReadonlyMap<string, readonly string[]> = (() => {
  const map = new Map<string, Set<string>>();
  for (const group of EDITOR_SEARCH_SYNONYM_GROUPS) {
    const normalized = group.map((w) => normalizeSearchString(w)).filter(Boolean);
    for (const term of normalized) {
      let bucket = map.get(term);
      if (!bucket) {
        bucket = new Set<string>();
        map.set(term, bucket);
      }
      for (const peer of normalized) {
        bucket.add(peer);
      }
    }
  }
  const out = new Map<string, readonly string[]>();
  for (const [k, set] of map.entries()) {
    out.set(k, Array.from(set));
  }
  return out;
})();

/**
 * Expande un término de búsqueda normalizado a todos sus sinónimos ES↔EN.
 * Soporta también prefijos de palabras clave (p. ej. "arb" expande a "arbol"/"tree" si >= 3 letras).
 */
export function expandSearchTokenWithSynonyms(rawToken: string): string[] {
  const token = normalizeSearchString(rawToken);
  if (!token) return [];

  const expanded = new Set<string>([token]);
  const direct = SYNONYM_LOOKUP.get(token);
  if (direct) {
    for (const syn of direct) expanded.add(syn);
  }

  // Coincidencia de prefijo para palabras de >= 3 caracteres (p. ej. "anto" -> "antorcha"/"torch")
  if (token.length >= 3) {
    for (const [key, syns] of SYNONYM_LOOKUP.entries()) {
      if (key.startsWith(token) || (token.length >= 4 && token.startsWith(key) && key.length >= 4)) {
        for (const syn of syns) expanded.add(syn);
      }
    }
  }

  return Array.from(expanded);
}

export interface GlobalSearchResultItem {
  id: string;
  group: GlobalSearchGroupKey;
  label: string;
  subtitle: string;
  targetLevel: EditorLevelId;
  targetTool: MapEditorToolId;
  score: number;
  swatchHex?: string;
  asset?: EditorAssetRecord;
  liquidType?: EditorLiquidType;
  lightPreset?: EditorLightPreset;
}

export interface GlobalSearchResultGroup {
  key: GlobalSearchGroupKey;
  label: string;
  items: GlobalSearchResultItem[];
}

export const GLOBAL_SEARCH_GROUP_META: ReadonlyArray<{
  key: GlobalSearchGroupKey;
  label: string;
}> = [
  { key: 'liquid', label: 'Pincel de líquido' },
  { key: 'terrain', label: 'Terreno' },
  { key: 'floor', label: 'Suelo' },
  { key: 'path', label: 'Camino' },
  { key: 'object', label: 'Objeto' },
  { key: 'wall_portal', label: 'Pared/Puerta' },
  { key: 'light', label: 'Luz' }
];

function scoreCandidateText(
  normalizedTitle: string,
  normalizedHaystack: string,
  queryTokens: readonly string[],
  expandedTokenGroups: readonly (readonly string[])[]
): number {
  let totalScore = 0;

  for (let i = 0; i < queryTokens.length; i++) {
    const rawTok = queryTokens[i];
    const synonyms = expandedTokenGroups[i];
    let bestForToken = 0;

    if (normalizedTitle === rawTok) {
      bestForToken = 120;
    } else if (normalizedTitle.startsWith(rawTok)) {
      bestForToken = 95;
    } else if (normalizedTitle.includes(rawTok)) {
      bestForToken = 80;
    } else if (normalizedHaystack.includes(rawTok)) {
      bestForToken = 65;
    }

    if (bestForToken === 0) {
      for (const syn of synonyms) {
        if (syn === rawTok) continue;
        if (normalizedTitle === syn) {
          bestForToken = Math.max(bestForToken, 78);
        } else if (normalizedTitle.startsWith(syn)) {
          bestForToken = Math.max(bestForToken, 68);
        } else if (
          normalizedTitle.includes(` ${syn}`) ||
          normalizedTitle.includes(`_${syn}`)
        ) {
          bestForToken = Math.max(bestForToken, 58);
        } else if (normalizedTitle.includes(syn)) {
          bestForToken = Math.max(bestForToken, 50);
        } else if (normalizedHaystack.includes(syn)) {
          bestForToken = Math.max(bestForToken, 42);
        }
      }
    }

    if (bestForToken === 0) {
      return 0; // Todos los tokens deben coincidir (AND)
    }
    totalScore += bestForToken;
  }

  return totalScore;
}

/**
 * Ejecuta la búsqueda global sobre líquidos, luces y todos los assets locales indexados,
 * devolviendo los resultados agrupados por "cómo se usa".
 */
export function searchGlobalEditorCatalog(
  query: string,
  assets: readonly EditorAssetRecord[],
  options?: { maxPerGroup?: number }
): GlobalSearchResultGroup[] {
  const maxPerGroup = Math.max(1, options?.maxPerGroup ?? 12);
  const normalizedQuery = normalizeSearchString(query);
  const queryTokens = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : [];
  const expandedGroups = queryTokens.map((t) => expandSearchTokenWithSynonyms(t));

  const buckets: Record<GlobalSearchGroupKey, GlobalSearchResultItem[]> = {
    liquid: [],
    terrain: [],
    floor: [],
    path: [],
    object: [],
    wall_portal: [],
    light: []
  };

  // 1. Pincel de líquido (agua, lava, ácido, arenas movedizas)
  const liquidExtraKeywords: Record<EditorLiquidType, string> = {
    water: 'agua water river lake pond stream rio lago estanque arroyo liquido liquid',
    lava: 'lava magma volcan fuego fire flame liquido liquid',
    acid: 'acido acid veneno poison slime pantano liquido liquid',
    quicksand: 'arenas movedizas arena sand quicksand desierto liquido liquid'
  };
  for (const liqType of LIQUID_TYPES) {
    const preset = LIQUID_PRESETS[liqType];
    const normTitle = normalizeSearchString(preset.label);
    const normHay = normalizeSearchString(
      `${preset.label} ${preset.description} ${liquidExtraKeywords[liqType]}`
    );
    const score =
      queryTokens.length === 0
        ? 50
        : scoreCandidateText(normTitle, normHay, queryTokens, expandedGroups);
    if (score > 0) {
      buckets.liquid.push({
        id: `liquid:${liqType}`,
        group: 'liquid',
        label: preset.label,
        subtitle: 'Nivel 6 · Pincel de líquido',
        targetLevel: 6,
        targetTool: 'liquid_brush',
        score,
        swatchHex: preset.swatchHex,
        liquidType: liqType
      });
    }
  }

  // 2. Presets de Luz (Nivel 7)
  for (const lightPreset of EDITOR_LIGHT_PRESETS) {
    const normTitle = normalizeSearchString(lightPreset.label);
    const normHay = normalizeSearchString(
      `${lightPreset.label} ${lightPreset.description} ${lightPreset.keywords.join(' ')}`
    );
    const score =
      queryTokens.length === 0
        ? 45
        : scoreCandidateText(normTitle, normHay, queryTokens, expandedGroups);
    if (score > 0) {
      buckets.light.push({
        id: lightPreset.id,
        group: 'light',
        label: lightPreset.label,
        subtitle: `Nivel 7 · ${lightPreset.description}`,
        targetLevel: 7,
        targetTool: 'light_place',
        score,
        swatchHex: lightPreset.color,
        lightPreset
      });
    }
  }

  // 3. Assets locales indexados (Terreno, Suelo/Patrones, Caminos, Objetos, Paredes/Puertas)
  for (const asset of assets) {
    const toolType = getEffectiveAssetToolType(asset);
    if (toolType === 'tileset') continue;

    const normTitle = normalizeSearchString(asset.cleanName);
    const packName = getEffectiveAssetPackName(asset);
    const normHay = normalizeSearchString(
      `${asset.cleanName} ${asset.relativePath} ${asset.category} ${asset.subcategory} ${(asset.ddTags || []).join(' ')} ${(asset.tags || []).join(' ')} ${packName}`
    );

    const score =
      queryTokens.length === 0
        ? asset.isFavorite
          ? 60
          : asset.lastUsedAt
          ? 45
          : 20
        : scoreCandidateText(normTitle, normHay, queryTokens, expandedGroups);

    if (score <= 0) continue;

    let group: GlobalSearchGroupKey;
    let targetLevel: EditorLevelId;
    let targetTool: MapEditorToolId;
    let usageLabel: string;

    if (toolType === 'terrain') {
      group = 'terrain';
      targetLevel = 1;
      targetTool = 'terrain_brush';
      usageLabel = 'Nivel 1 · Terreno';
    } else if (toolType === 'pattern') {
      group = 'floor';
      targetLevel = 3;
      targetTool = 'floor_brush';
      usageLabel = 'Nivel 3 · Pincel de suelo';
    } else if (toolType === 'path') {
      group = 'path';
      targetLevel = 6;
      targetTool = 'path_draw';
      usageLabel = 'Nivel 6 · Camino';
    } else if (toolType === 'wall') {
      group = 'wall_portal';
      targetLevel = 4;
      targetTool = 'wall_draw';
      usageLabel = 'Nivel 4 · Pared';
    } else if (toolType === 'portal') {
      group = 'wall_portal';
      targetLevel = 4;
      targetTool = 'portal_place';
      usageLabel = 'Nivel 4 · Puerta/Ventana';
    } else {
      // Objeto: detectar si es exterior (Nivel 2) o interior (Nivel 5)
      group = 'object';
      const isInterior = isInteriorPropAsset(asset) && !isExteriorPropAsset(asset);
      targetLevel = isInterior ? 5 : 2;
      targetTool = isInterior ? 'object_place' : 'object_brush';
      usageLabel = isInterior ? 'Nivel 5 · Atrezzo interior' : 'Nivel 2 · Atrezzo exterior';
    }

    buckets[group].push({
      id: `asset:${asset.id}`,
      group,
      label: asset.cleanName,
      subtitle: packName ? `${usageLabel} · ${packName}` : usageLabel,
      targetLevel,
      targetTool,
      score: score + (asset.isFavorite ? 5 : 0),
      asset
    });
  }

  const resultGroups = GLOBAL_SEARCH_GROUP_META.map((meta) => {
    const sorted = buckets[meta.key]
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.label.localeCompare(b.label, 'es')))
      .slice(0, maxPerGroup);
    return {
      key: meta.key,
      label: meta.label,
      items: sorted
    };
  }).filter((g) => g.items.length > 0);

  if (queryTokens.length > 0) {
    resultGroups.sort((a, b) => (b.items[0]?.score ?? 0) - (a.items[0]?.score ?? 0));
  }

  return resultGroups;
}
