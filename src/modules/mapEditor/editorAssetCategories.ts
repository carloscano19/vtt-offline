/**
 * editorAssetCategories.ts — Deducción de categoría, subcarpeta, nombre limpio y etiquetas
 * a partir de rutas relativas de packs locales (Forgotten Adventures, 2MTT, Crosshead, etc.).
 *
 * 100% local y puro (sin red, sin Supabase).
 */

import type { EditorAssetCategory, EditorAssetToolType } from '../../db/dexie';

export const EDITOR_ASSET_TOOL_TYPES: readonly EditorAssetToolType[] = [
  'terrain',
  'pattern',
  'wall',
  'portal',
  'path',
  'tileset',
  'object'
];

export const TOOL_TYPE_LABELS_ES: Record<EditorAssetToolType, string> = {
  terrain: 'Terreno',
  pattern: 'Patrón de suelo',
  wall: 'Paredes',
  portal: 'Puertas y ventanas',
  path: 'Caminos',
  tileset: 'Losetas',
  object: 'Objetos'
};

const DUNGEONDRAFT_FOLDER_TO_TOOL: Record<string, EditorAssetToolType> = {
  terrain: 'terrain',
  patterns: 'pattern',
  walls: 'wall',
  portals: 'portal',
  paths: 'path',
  tilesets: 'tileset',
  objects: 'object'
};

const DUNGEONDRAFT_META_TAGS = new Set([
  'colorable',
  'all',
  'default',
  'custom',
  'misc',
  'miscellaneous'
]);

export interface DungeondraftTagLookup {
  /** Mapa de ruta relativa normalizada (en minúsculas, sin '/' inicial) -> etiquetas originales de Dungeondraft. */
  byPath: Map<string, string[]>;
  /** Mapa de etiqueta normalizada -> nombres de sets a los que pertenece (p. ej. "Tavern"). */
  setsByTag: Map<string, string[]>;
  /** Número total de archivos .dungeondraft_tags leídos. */
  filesLoaded: number;
}

export function createEmptyDungeondraftTagLookup(): DungeondraftTagLookup {
  return {
    byPath: new Map(),
    setsByTag: new Map(),
    filesLoaded: 0
  };
}

export function normalizeDungeondraftRelPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/')
    .trim()
    .toLowerCase();
}

/**
 * Parsea el contenido JSON de un archivo `data/*.dungeondraft_tags` (formato Dungeondraft / Forgotten Adventures)
 * y lo fusiona en `target`. Soporta packs en la raíz o anidados dentro de una subcarpeta (`packPrefix`).
 */
export function parseDungeondraftTagsJson(
  jsonText: string,
  packPrefix = '',
  target: DungeondraftTagLookup = createEmptyDungeondraftTagLookup()
): DungeondraftTagLookup {
  let parsed: any;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return target;
  }
  if (!parsed || typeof parsed !== 'object') return target;

  const normPrefix = normalizeDungeondraftRelPath(packPrefix);

  if (parsed.sets && typeof parsed.sets === 'object') {
    for (const [setName, rawTagList] of Object.entries(parsed.sets)) {
      if (!Array.isArray(rawTagList)) continue;
      const cleanSet = String(setName).trim();
      if (!cleanSet) continue;
      for (const rawTag of rawTagList) {
        const tagKey = normalizeSearchString(String(rawTag || '').trim());
        if (!tagKey) continue;
        const existing = target.setsByTag.get(tagKey) || [];
        if (!existing.includes(cleanSet)) {
          existing.push(cleanSet);
          target.setsByTag.set(tagKey, existing);
        }
      }
    }
  }

  if (parsed.tags && typeof parsed.tags === 'object') {
    for (const [tagName, rawPaths] of Object.entries(parsed.tags)) {
      if (!Array.isArray(rawPaths)) continue;
      const cleanTag = String(tagName).trim();
      if (!cleanTag) continue;

      for (const rawPath of rawPaths) {
        if (typeof rawPath !== 'string') continue;
        const normItem = normalizeDungeondraftRelPath(rawPath);
        if (!normItem) continue;

        const fullKey = normPrefix ? `${normPrefix}/${normItem}` : normItem;
        const list = target.byPath.get(fullKey) || [];
        if (!list.includes(cleanTag)) {
          list.push(cleanTag);
          target.byPath.set(fullKey, list);
        }
      }
    }
  }

  target.filesLoaded += 1;
  return target;
}

/**
 * Detecta si una ruta pertenece a un pack desempaquetado de Dungeondraft (`textures/<tipo>/...`).
 */
export function detectDungeondraftToolType(
  relativePath: string
): { toolType: EditorAssetToolType; ddFolderName: string; subPathAfterType: string[] } | null {
  const normalizedPath = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalizedPath.split('/').filter(Boolean);
  const dirSegments = parts.slice(0, -1);

  for (let i = 0; i < dirSegments.length - 1; i++) {
    if (dirSegments[i].toLowerCase() === 'textures') {
      const nextSeg = dirSegments[i + 1].toLowerCase();
      const mapped = DUNGEONDRAFT_FOLDER_TO_TOOL[nextSeg];
      if (mapped) {
        return {
          toolType: mapped,
          ddFolderName: nextSeg,
          subPathAfterType: dirSegments.slice(i + 2)
        };
      }
    }
  }
  return null;
}

export function inferFallbackToolType(
  category: EditorAssetCategory,
  relativePath: string
): EditorAssetToolType {
  const lower = normalizeSearchString(relativePath);
  if (category === 'Walls') return 'wall';
  if (category === 'Terrain' || category === 'Water') {
    if (/\b(pattern|patterns|parquet|planks|tiles|baldosas|tablones)\b/.test(lower)) {
      return 'pattern';
    }
    if (/\b(path|paths|road|roads|camino|caminos)\b/.test(lower)) {
      return 'path';
    }
    return 'terrain';
  }
  if (category === 'Structures') {
    if (/\b(door|doors|portal|portals|window|windows|puerta|ventana)\b/.test(lower)) {
      return 'portal';
    }
    if (/\b(tileset|tilesets|loseta|losetas)\b/.test(lower)) {
      return 'tileset';
    }
    return 'object';
  }
  return 'object';
}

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
  toolType: EditorAssetToolType;
  subcategory: string;
  folderPath: string;
  cleanName: string;
  tags: string[];
  ddTags: string[];
  isDungeondraft: boolean;
}

/**
 * Deduce tipo de herramienta, categoría, subcarpeta, nombre limpio y etiquetas
 * a partir de una ruta relativa y (opcionalmente) el índice de `.dungeondraft_tags`.
 *
 * - Si la ruta tiene estructura de pack de Dungeondraft (`textures/<tipo>/...`), clasifica
 *   por tipo de herramienta (`terrain`, `pattern`, `wall`, `portal`, `path`, `tileset`, `object`)
 *   y enriquece con etiquetas y subcategorías de `data/*.dungeondraft_tags`.
 * - Para carpetas que no sean de Dungeondraft, mantiene intacta la deducción por palabras clave.
 */
export function deduceCategoryAndTags(
  relativePath: string,
  ddTagLookup?: DungeondraftTagLookup | null
): DeducedAssetMetadata {
  const normalizedPath = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalizedPath.split('/').filter(Boolean);
  const fileName = parts[parts.length - 1] || normalizedPath;
  const dirSegments = parts.slice(0, -1);

  const folderPath = dirSegments.join('/');
  let subcategory =
    dirSegments.length > 0 ? cleanEditorAssetName(dirSegments[dirSegments.length - 1]) : '';
  const cleanName = cleanEditorAssetName(fileName);

  const ddMatch = detectDungeondraftToolType(normalizedPath);
  const ddTags: string[] = [];
  const ddSetNames: string[] = [];

  if (ddTagLookup && ddTagLookup.byPath.size > 0) {
    const normFull = normalizeDungeondraftRelPath(normalizedPath);
    const direct = ddTagLookup.byPath.get(normFull);
    if (direct) {
      for (const t of direct) {
        if (!ddTags.includes(t)) ddTags.push(t);
      }
    } else {
      // Fallback: intentar a partir de "textures/..." por si el pack estaba envuelto en otra carpeta
      const texIdx = normFull.indexOf('textures/');
      if (texIdx > 0) {
        const fromTextures = ddTagLookup.byPath.get(normFull.slice(texIdx));
        if (fromTextures) {
          for (const t of fromTextures) {
            if (!ddTags.includes(t)) ddTags.push(t);
          }
        }
      }
    }

    for (const tag of ddTags) {
      const sets = ddTagLookup.setsByTag.get(normalizeSearchString(tag));
      if (sets) {
        for (const s of sets) {
          if (!ddSetNames.includes(s)) ddSetNames.push(s);
        }
      }
    }
  }

  let category: EditorAssetCategory = 'Other';
  let toolType: EditorAssetToolType;

  if (ddMatch) {
    toolType = ddMatch.toolType;
    switch (ddMatch.toolType) {
      case 'terrain':
      case 'pattern':
      case 'path':
        category = 'Terrain';
        break;
      case 'wall':
        category = 'Walls';
        break;
      case 'portal':
      case 'tileset':
        category = 'Structures';
        break;
      case 'object': {
        // Para objetos de Dungeondraft deducir categoría semántica usando subcarpetas, ddTags y nombre
        for (let i = ddMatch.subPathAfterType.length - 1; i >= 0; i--) {
          const matched = matchCategoryInTokens(tokenizeSegment(ddMatch.subPathAfterType[i]));
          if (matched) {
            category = matched;
            break;
          }
        }
        if (category === 'Other' && ddTags.length > 0) {
          for (const tag of ddTags) {
            const matched = matchCategoryInTokens(tokenizeSegment(tag));
            if (matched) {
              category = matched;
              break;
            }
          }
        }
        if (category === 'Other') {
          const fromFile = matchCategoryInTokens(tokenizeSegment(cleanName));
          category = fromFile || 'Furniture';
        }
        break;
      }
    }

    // Subcategoría enriquecida para packs Dungeondraft:
    // si no hay subcarpeta específica debajo de textures/<tipo>, usar la primera etiqueta útil de .dungeondraft_tags
    if (ddMatch.subPathAfterType.length > 0) {
      subcategory = cleanEditorAssetName(
        ddMatch.subPathAfterType[ddMatch.subPathAfterType.length - 1]
      );
    } else if (ddTags.length > 0) {
      const meaningfulTag =
        ddTags.find((t) => !DUNGEONDRAFT_META_TAGS.has(normalizeSearchString(t))) || ddTags[0];
      subcategory = cleanEditorAssetName(meaningfulTag);
    } else {
      subcategory = TOOL_TYPE_LABELS_ES[ddMatch.toolType];
    }
  } else {
    // Deducción original intacta para carpetas que NO son packs de Dungeondraft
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
    toolType = inferFallbackToolType(category, normalizedPath);
  }

  // Construir conjunto de etiquetas a partir de carpetas + nombre + categoría + tipo + .dungeondraft_tags
  const tagSet = new Set<string>();
  tagSet.add(category.toLowerCase());
  tagSet.add(toolType);
  for (const seg of dirSegments) {
    for (const tok of tokenizeSegment(seg)) {
      tagSet.add(tok);
    }
  }
  for (const tok of tokenizeSegment(cleanName)) {
    tagSet.add(tok);
  }
  for (const ddTag of ddTags) {
    const normTag = normalizeSearchString(ddTag).trim();
    if (normTag) tagSet.add(normTag);
    for (const tok of tokenizeSegment(ddTag)) {
      tagSet.add(tok);
    }
  }
  for (const setName of ddSetNames) {
    const normSet = normalizeSearchString(setName).trim();
    if (normSet) tagSet.add(normSet);
  }

  return {
    category,
    toolType,
    subcategory,
    folderPath,
    cleanName,
    tags: Array.from(tagSet),
    ddTags,
    isDungeondraft: Boolean(ddMatch)
  };
}
