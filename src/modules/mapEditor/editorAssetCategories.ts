/**
 * editorAssetCategories.ts — Deducción de categoría, subcarpeta, nombre limpio y etiquetas
 * a partir de rutas relativas de packs locales (Forgotten Adventures, 2MTT, Crosshead, etc.).
 *
 * 100% local y puro (sin red, sin Supabase).
 */

import type { EditorAssetCategory } from '../../db/dexie';

export const EDITOR_ASSET_CATEGORIES: readonly EditorAssetCategory[] = [
  'Terrain',
  'Water',
  'Walls',
  'Structures',
  'Furniture',
  'Nature',
  'Effects',
  'Other'
];

export const CATEGORY_LABELS_ES: Record<EditorAssetCategory, string> = {
  Terrain: 'Terreno (Terrain)',
  Water: 'Agua (Water)',
  Walls: 'Paredes (Walls)',
  Structures: 'Estructuras (Structures)',
  Furniture: 'Mobiliario y props (Furniture)',
  Nature: 'Naturaleza (Nature)',
  Effects: 'Efectos y luz (Effects)',
  Other: 'Otros'
};

const SUPPORTED_IMAGE_EXT_RE = /\.(png|webp|jpe?g)$/i;

export function isSupportedEditorImageFile(fileName: string): boolean {
  if (!fileName || fileName.startsWith('.') || fileName.startsWith('._')) return false;
  return SUPPORTED_IMAGE_EXT_RE.test(fileName);
}

export function getNormalizedImageExtension(fileName: string): 'png' | 'webp' | 'jpg' | null {
  const m = fileName.match(SUPPORTED_IMAGE_EXT_RE);
  if (!m) return null;
  const ext = m[1].toLowerCase();
  if (ext === 'png') return 'png';
  if (ext === 'webp') return 'webp';
  return 'jpg';
}

export function normalizeSearchString(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Limpia el nombre de archivo de un asset de mapa para mostrarlo de forma legible.
 * Ejemplo: "Stone_Wall_Corner_01_200ppi.webp" -> "Stone Wall Corner 01".
 */
export function cleanEditorAssetName(fileName: string): string {
  let name = fileName.replace(SUPPORTED_IMAGE_EXT_RE, '').trim();
  // Quitar sufijos frecuentes de resolución / variante técnica al final
  name = name.replace(/[\s_-]*(?:\d{2,4}ppi|\d{2,4}dpi|\d{2,4}px)$/i, '');
  name = name
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return name || fileName;
}

interface CategoryRule {
  category: EditorAssetCategory;
  keywords: readonly string[];
}

// Orden de prioridad: categorías más específicas primero para desambiguar rutas como
// "Terrain/Water/River.png" (-> Water) o "Structures/Walls/Stone_Wall.png" (-> Walls).
const CATEGORY_RULES: readonly CategoryRule[] = [
  {
    category: 'Water',
    keywords: [
      'water',
      'agua',
      'river',
      'rio',
      'lake',
      'lago',
      'pond',
      'ocean',
      'sea',
      'mar',
      'stream',
      'waterfall',
      'cascada',
      'swamp',
      'marsh',
      'pantano',
      'lava',
      'magma',
      'puddle',
      'charco',
      'shore',
      'beach',
      'playa',
      'coast',
      'costa',
      'pool',
      'fountain',
      'fuente',
      'ice',
      'hielo',
      'sewer',
      'canal'
    ]
  },
  {
    category: 'Walls',
    keywords: [
      'wall',
      'walls',
      'pared',
      'paredes',
      'muro',
      'muros',
      'fence',
      'fences',
      'valla',
      'gate',
      'gates',
      'palisade',
      'parapet',
      'rampart',
      'barrier',
      'hedge',
      'archway',
      'doorway',
      'cliffwall',
      'muralla'
    ]
  },
  {
    category: 'Furniture',
    keywords: [
      'furniture',
      'mobiliario',
      'mueble',
      'muebles',
      'prop',
      'props',
      'clutter',
      'decor',
      'decoration',
      'interior',
      'interiors',
      'table',
      'tables',
      'mesa',
      'chair',
      'chairs',
      'silla',
      'bed',
      'beds',
      'cama',
      'chest',
      'cofre',
      'crate',
      'caja',
      'barrel',
      'barril',
      'bookshelf',
      'bookcase',
      'shelf',
      'shelves',
      'estanteria',
      'throne',
      'trono',
      'altar',
      'desk',
      'bench',
      'banco',
      'rug',
      'carpet',
      'alfombra',
      'tapestry',
      'banner',
      'fireplace',
      'hearth',
      'chimenea',
      'kitchen',
      'cocina',
      'forge',
      'forja',
      'anvil',
      'alchemy',
      'alquimia',
      'library',
      'biblioteca',
      'tavern',
      'taberna',
      'loot',
      'treasure',
      'tesoro',
      'weapon',
      'weapons',
      'armor',
      'food',
      'book',
      'books',
      'candle',
      'torch',
      'brazier',
      'lantern',
      'lamp',
      'chandelier',
      'cage',
      'torture',
      'statue',
      'estatua',
      'item',
      'items',
      'object',
      'objects'
    ]
  },
  {
    category: 'Structures',
    keywords: [
      'structure',
      'structures',
      'estructura',
      'estructuras',
      'building',
      'buildings',
      'edificio',
      'edificios',
      'roof',
      'roofs',
      'tejado',
      'house',
      'houses',
      'casa',
      'castle',
      'castillo',
      'tower',
      'torre',
      'bridge',
      'bridges',
      'puente',
      'stair',
      'stairs',
      'staircase',
      'escalera',
      'ladder',
      'pillar',
      'pillars',
      'column',
      'columns',
      'columna',
      'ruin',
      'ruins',
      'ruinas',
      'dungeon',
      'mazmorra',
      'crypt',
      'cripta',
      'temple',
      'templo',
      'camp',
      'tent',
      'tents',
      'tienda',
      'ship',
      'ships',
      'boat',
      'barco',
      'wagon',
      'cart',
      'carro',
      'dock',
      'docks',
      'pier',
      'muelle',
      'door',
      'doors',
      'puerta',
      'window',
      'windows',
      'ventana',
      'well',
      'pozo',
      'city',
      'ciudad',
      'town',
      'village',
      'pueblo',
      'portal'
    ]
  },
  {
    category: 'Nature',
    keywords: [
      'nature',
      'naturaleza',
      'tree',
      'trees',
      'arbol',
      'arboles',
      'bush',
      'bushes',
      'arbusto',
      'foliage',
      'follaje',
      'plant',
      'plants',
      'planta',
      'flower',
      'flowers',
      'flor',
      'mushroom',
      'mushrooms',
      'fungi',
      'seta',
      'moss',
      'musgo',
      'vine',
      'vines',
      'log',
      'stump',
      'branch',
      'leaf',
      'leaves',
      'forest',
      'bosque',
      'jungle',
      'selva',
      'flora',
      'cactus',
      'crystal',
      'crystals',
      'cristal',
      'stalagmite',
      'stalactite',
      'bone',
      'bones',
      'hueso',
      'web',
      'cobweb',
      'telarana',
      'rock',
      'rocks',
      'boulder',
      'roca',
      'rocas',
      'stone_pile',
      'rubble',
      'escombros',
      'cliff',
      'acantilado'
    ]
  },
  {
    category: 'Effects',
    keywords: [
      'effect',
      'effects',
      'efecto',
      'efectos',
      'shadow',
      'shadows',
      'sombra',
      'glow',
      'lighting',
      'light',
      'lights',
      'luz',
      'overlay',
      'fog',
      'mist',
      'niebla',
      'smoke',
      'humo',
      'fire',
      'fuego',
      'flame',
      'magic',
      'magia',
      'rune',
      'runes',
      'runa',
      'blood',
      'sangre',
      'splatter',
      'decal',
      'decals',
      'aura',
      'spell',
      'spells',
      'fx',
      'vfx'
    ]
  },
  {
    category: 'Terrain',
    keywords: [
      'terrain',
      'terreno',
      'ground',
      'suelo',
      'floor',
      'floors',
      'piso',
      'grass',
      'hierba',
      'cesped',
      'dirt',
      'tierra',
      'mud',
      'barro',
      'sand',
      'arena',
      'desert',
      'desierto',
      'snow',
      'nieve',
      'cave',
      'caves',
      'cavern',
      'cueva',
      'cuevas',
      'road',
      'roads',
      'path',
      'paths',
      'camino',
      'cobble',
      'cobblestone',
      'tile',
      'tiles',
      'texture',
      'textures',
      'textura',
      'stone',
      'piedra',
      'wood_floor',
      'planks',
      'parquet',
      'elevation',
      'mountain',
      'hill',
      'outdoor',
      'exterior'
    ]
  }
];

const TAG_STOPWORDS = new Set([
  'fa',
  'assets',
  'asset',
  'pack',
  'packs',
  'png',
  'webp',
  'jpg',
  'jpeg',
  '200ppi',
  '140ppi',
  '100ppi',
  '70ppi',
  'hd',
  'hq',
  'v1',
  'v2',
  'v3',
  'a',
  'b',
  'c',
  'd',
  'the',
  'and',
  'of',
  'de',
  'la',
  'el',
  'los',
  'las',
  'y',
  'en'
]);

function tokenizeSegment(segment: string): string[] {
  const norm = normalizeSearchString(segment);
  return norm
    .split(/[^a-z0-9]+/g)
    .filter((tok) => tok.length >= 2 && !/^\d+$/.test(tok) && !TAG_STOPWORDS.has(tok));
}

function matchCategoryInTokens(tokens: readonly string[]): EditorAssetCategory | null {
  const tokenSet = new Set(tokens);
  for (const rule of CATEGORY_RULES) {
    for (const kw of rule.keywords) {
      if (tokenSet.has(kw)) {
        return rule.category;
      }
    }
  }
  // Segunda pasada por subcadena dentro de tokens compuestos (ej. "stonewall", "waterfalls")
  for (const rule of CATEGORY_RULES) {
    for (const kw of rule.keywords) {
      if (kw.length < 4) continue;
      if (tokens.some((t) => t.includes(kw))) {
        return rule.category;
      }
    }
  }
  return null;
}

export interface DeducedAssetMetadata {
  category: EditorAssetCategory;
  subcategory: string;
  folderPath: string;
  cleanName: string;
  tags: string[];
}

/**
 * Deduce categoría, subcarpeta, nombre limpio y etiquetas a partir de una ruta relativa.
 * Ejemplo: "Forgotten_Adventures/Terrain/Water/River_Bend_01.webp"
 */
export function deduceCategoryAndTags(relativePath: string): DeducedAssetMetadata {
  const normalizedPath = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalizedPath.split('/').filter(Boolean);
  const fileName = parts[parts.length - 1] || normalizedPath;
  const dirSegments = parts.slice(0, -1);

  const folderPath = dirSegments.join('/');
  const subcategory =
    dirSegments.length > 0 ? cleanEditorAssetName(dirSegments[dirSegments.length - 1]) : '';
  const cleanName = cleanEditorAssetName(fileName);

  // Deducción de categoría: revisamos carpetas de más específica (más profunda) a raíz,
  // y si ninguna carpeta coincide, probamos el propio nombre del archivo.
  let category: EditorAssetCategory = 'Other';
  for (let i = dirSegments.length - 1; i >= 0; i--) {
    const matched = matchCategoryInTokens(tokenizeSegment(dirSegments[i]));
    if (matched) {
      category = matched;
      break;
    }
  }
  if (category === 'Other') {
    const fromFile = matchCategoryInTokens(tokenizeSegment(cleanName));
    if (fromFile) {
      category = fromFile;
    }
  }

  // Construir conjunto de etiquetas a partir de carpetas + nombre + categoría
  const tagSet = new Set<string>();
  tagSet.add(category.toLowerCase());
  for (const seg of dirSegments) {
    for (const tok of tokenizeSegment(seg)) {
      tagSet.add(tok);
    }
  }
  for (const tok of tokenizeSegment(cleanName)) {
    tagSet.add(tok);
  }

  return {
    category,
    subcategory,
    folderPath,
    cleanName,
    tags: Array.from(tagSet)
  };
}
