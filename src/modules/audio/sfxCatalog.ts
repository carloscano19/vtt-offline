import type { AssetItem } from '../../types/game';
import type { ResolveAttackOutput } from '../dtp/dtpCalculator';

export type SfxCategoryId =
  | 'momentos'
  | 'armas'
  | 'impactos'
  | 'dolor'
  | 'monstruos'
  | 'magia'
  | 'critico'
  | 'fallo';

export interface SfxCategoryMeta {
  id: SfxCategoryId;
  label: string;
  emoji: string;
}

export const SFX_CATEGORIES: readonly SfxCategoryMeta[] = [
  { id: 'momentos', label: 'Momentos épicos', emoji: '🎬' },
  { id: 'armas', label: 'Armas', emoji: '⚔️' },
  { id: 'impactos', label: 'Impactos', emoji: '💥' },
  { id: 'dolor', label: 'Dolor', emoji: '🩸' },
  { id: 'monstruos', label: 'Monstruos', emoji: '👹' },
  { id: 'magia', label: 'Magia', emoji: '✨' },
  { id: 'critico', label: 'Crítico', emoji: '⚡' },
  { id: 'fallo', label: 'Fallo / pifia', emoji: '💨' }
] as const;

export const SFX_CATEGORY_MAP: Record<SfxCategoryId, SfxCategoryMeta> = SFX_CATEGORIES.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<SfxCategoryId, SfxCategoryMeta>
);

/** Límite estricto de 2 MB para efectos de sonido propios subidos por el máster. */
export const SFX_CUSTOM_MAX_BYTES = 2 * 1024 * 1024;
export const SFX_ASSET_TAG = 'sfx';
export const SFX_CATEGORY_TAG_PREFIX = 'sfx-cat:';
export const SFX_HIGH_DAMAGE_THRESHOLD = 15;

export function getSfxCategoryTag(category: SfxCategoryId): string {
  return `${SFX_CATEGORY_TAG_PREFIX}${category}`;
}

export function extractSfxCategoryFromTags(tags?: readonly string[]): SfxCategoryId {
  if (Array.isArray(tags)) {
    for (const tag of tags) {
      if (tag.startsWith(SFX_CATEGORY_TAG_PREFIX)) {
        const candidate = tag.slice(SFX_CATEGORY_TAG_PREFIX.length) as SfxCategoryId;
        if (candidate in SFX_CATEGORY_MAP) {
          return candidate;
        }
      }
    }
  }
  return 'impactos';
}

export function buildCustomSfxTags(category: SfxCategoryId): string[] {
  return [SFX_ASSET_TAG, getSfxCategoryTag(category)];
}

export function isCustomSfxAsset(asset: Pick<AssetItem, 'type' | 'tags'>): boolean {
  return asset.type === 'audio' && Array.isArray(asset.tags) && asset.tags.includes(SFX_ASSET_TAG);
}

const VALID_AUDIO_EXT_RE = /\.(mp3|ogg|wav|flac|m4a|webm)$/i;

export function isSupportedCustomSfxFile(file: { name: string; type?: string }): boolean {
  const isAudioMime = typeof file.type === 'string' && file.type.toLowerCase().startsWith('audio/');
  const isAudioExt = VALID_AUDIO_EXT_RE.test(file.name || '');
  return isAudioMime || isAudioExt;
}

export function validateCustomSfxFile(file: {
  name: string;
  size: number;
  type?: string;
}): { ok: true } | { ok: false; error: string } {
  if (!isSupportedCustomSfxFile(file)) {
    return {
      ok: false,
      error: `Formato no compatible (${file.name}). Usa archivos .mp3, .ogg, .wav, .flac o .m4a.`
    };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      ok: false,
      error: `El archivo "${file.name}" está vacío.`
    };
  }

  if (file.size > SFX_CUSTOM_MAX_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(2);
    return {
      ok: false,
      error: `"${file.name}" ocupa ${mb} MB y supera el límite máximo de 2 MB para efectos de sonido.`
    };
  }

  return { ok: true };
}

export interface SfxEntry {
  id: string;
  name: string;
  category: SfxCategoryId;
  source: 'builtin' | 'custom';
  /** Ruta pública en public/sfx/... para sonidos incluidos */
  url?: string;
  /** ID del asset en Dexie / Supabase para sonidos propios */
  assetId?: string;
  mimeType?: string;
  keywords?: readonly string[];
}

export const BUILTIN_SFX_LIST: readonly SfxEntry[] = [
  // ── Momentos épicos (9 mezclas de 2–3 s con eco suave) ──────────────────
  {
    id: 'builtin:momento-critico-brutal',
    name: 'Crítico brutal',
    category: 'momentos',
    source: 'builtin',
    url: '/sfx/momentos/momento-critico-brutal.ogg',
    keywords: ['momento', 'epico', 'critico', 'brutal', 'tajo', 'hueso', 'grito']
  },
  {
    id: 'builtin:momento-golpe-demoledor',
    name: 'Golpe demoledor',
    category: 'momentos',
    source: 'builtin',
    url: '/sfx/momentos/momento-golpe-demoledor.ogg',
    keywords: ['momento', 'epico', 'golpe', 'demoledor', 'escudo', 'gemido', 'daño']
  },
  {
    id: 'builtin:momento-desenvainar-cargar',
    name: 'Desenvainar y cargar',
    category: 'momentos',
    source: 'builtin',
    url: '/sfx/momentos/momento-desenvainar-cargar.ogg',
    keywords: ['momento', 'epico', 'desenvainar', 'cargar', 'choque', 'combate']
  },
  {
    id: 'builtin:momento-monstruo-herido',
    name: 'Monstruo herido',
    category: 'momentos',
    source: 'builtin',
    url: '/sfx/momentos/momento-monstruo-herido.ogg',
    keywords: ['momento', 'epico', 'monstruo', 'herido', 'rugido', 'criatura']
  },
  {
    id: 'builtin:momento-hechizo-devastador',
    name: 'Hechizo devastador',
    category: 'momentos',
    source: 'builtin',
    url: '/sfx/momentos/momento-hechizo-devastador.ogg',
    keywords: ['momento', 'epico', 'hechizo', 'devastador', 'magia', 'fuego', 'estallido']
  },
  {
    id: 'builtin:momento-pifia-ridicula',
    name: 'Pifia ridícula',
    category: 'momentos',
    source: 'builtin',
    url: '/sfx/momentos/momento-pifia-ridicula.ogg',
    keywords: ['momento', 'epico', 'pifia', 'ridicula', 'fallo', 'tropiezo']
  },
  {
    id: 'builtin:momento-ataque-bestia',
    name: 'Ataque de bestia',
    category: 'momentos',
    source: 'builtin',
    url: '/sfx/momentos/momento-ataque-bestia.ogg',
    keywords: ['momento', 'epico', 'bestia', 'mordisco', 'gruñido', 'desgarro']
  },
  {
    id: 'builtin:momento-muerte-enemigo',
    name: 'Muerte del enemigo',
    category: 'momentos',
    source: 'builtin',
    url: '/sfx/momentos/momento-muerte-enemigo.ogg',
    keywords: ['momento', 'epico', 'muerte', 'enemigo', 'grito', 'caida', 'remate']
  },
  {
    id: 'builtin:momento-duelo-aceros',
    name: 'Duelo de aceros',
    category: 'momentos',
    source: 'builtin',
    url: '/sfx/momentos/momento-duelo-aceros.ogg',
    keywords: ['momento', 'epico', 'duelo', 'aceros', 'espadas', 'choque']
  },

  // ── Armas (8) ────────────────────────────────────────────────────────────
  {
    id: 'builtin:desenvainar-1',
    name: 'Desenvainar hoja',
    category: 'armas',
    source: 'builtin',
    url: '/sfx/armas/desenvainar-1.ogg',
    keywords: ['desenvainar', 'daga', 'cuchillo', 'acero']
  },
  {
    id: 'builtin:desenvainar-2',
    name: 'Desenvainar espada',
    category: 'armas',
    source: 'builtin',
    url: '/sfx/armas/desenvainar-2.mp3',
    keywords: ['desenvainar', 'espada', 'vaina']
  },
  {
    id: 'builtin:espada-1',
    name: 'Golpe de espada 1',
    category: 'armas',
    source: 'builtin',
    url: '/sfx/armas/espada-1.ogg',
    keywords: ['espada', 'tajo', 'corte', 'arma']
  },
  {
    id: 'builtin:espada-2',
    name: 'Golpe de espada 2',
    category: 'armas',
    source: 'builtin',
    url: '/sfx/armas/espada-2.ogg',
    keywords: ['espada', 'tajo', 'estocada', 'arma']
  },
  {
    id: 'builtin:espada-corte',
    name: 'Corte rápido',
    category: 'armas',
    source: 'builtin',
    url: '/sfx/armas/espada-corte.ogg',
    keywords: ['corte', 'cuchillo', 'daga', 'filo']
  },
  {
    id: 'builtin:choque-1',
    name: 'Choque de espadas 1',
    category: 'armas',
    source: 'builtin',
    url: '/sfx/armas/choque-1.ogg',
    keywords: ['choque', 'parada', 'espada', 'metal']
  },
  {
    id: 'builtin:choque-2',
    name: 'Choque de espadas 2',
    category: 'armas',
    source: 'builtin',
    url: '/sfx/armas/choque-2.ogg',
    keywords: ['choque', 'bloqueo', 'acero']
  },
  {
    id: 'builtin:flecha',
    name: 'Flecha / silbido',
    category: 'armas',
    source: 'builtin',
    url: '/sfx/armas/flecha.mp3',
    keywords: ['flecha', 'arco', 'proyectil', 'silbido']
  },

  // ── Impactos (6) ─────────────────────────────────────────────────────────
  {
    id: 'builtin:golpe-seco-1',
    name: 'Golpe seco fuerte',
    category: 'impactos',
    source: 'builtin',
    url: '/sfx/impactos/golpe-seco-1.ogg',
    keywords: ['golpe', 'impacto', 'puñetazo', 'maza', 'fuerte']
  },
  {
    id: 'builtin:golpe-seco-2',
    name: 'Golpe seco medio',
    category: 'impactos',
    source: 'builtin',
    url: '/sfx/impactos/golpe-seco-2.ogg',
    keywords: ['golpe', 'impacto', 'cuerpo']
  },
  {
    id: 'builtin:golpe-hacha',
    name: 'Golpe de hacha',
    category: 'impactos',
    source: 'builtin',
    url: '/sfx/impactos/golpe-hacha.ogg',
    keywords: ['hacha', 'corte', 'tajo', 'pesado']
  },
  {
    id: 'builtin:hueso-crujido',
    name: 'Crujido de hueso',
    category: 'impactos',
    source: 'builtin',
    url: '/sfx/impactos/hueso-crujido.ogg',
    keywords: ['hueso', 'fractura', 'crujido', 'madera']
  },
  {
    id: 'builtin:escudo-1',
    name: 'Impacto en escudo',
    category: 'impactos',
    source: 'builtin',
    url: '/sfx/impactos/escudo-1.ogg',
    keywords: ['escudo', 'bloqueo', 'armadura', 'placas']
  },
  {
    id: 'builtin:escudo-2',
    name: 'Golpe en armadura',
    category: 'impactos',
    source: 'builtin',
    url: '/sfx/impactos/escudo-2.ogg',
    keywords: ['escudo', 'metal', 'armadura', 'parada']
  },

  // ── Dolor (5) ────────────────────────────────────────────────────────────
  {
    id: 'builtin:grito-1',
    name: 'Grito de dolor',
    category: 'dolor',
    source: 'builtin',
    url: '/sfx/dolor/grito-1.mp3',
    keywords: ['grito', 'dolor', 'herida', 'voz']
  },
  {
    id: 'builtin:grito-2',
    name: 'Grito agónico',
    category: 'dolor',
    source: 'builtin',
    url: '/sfx/dolor/grito-2.mp3',
    keywords: ['grito', 'agonia', 'muerte', 'voz']
  },
  {
    id: 'builtin:gemido-1',
    name: 'Gemido de impacto',
    category: 'dolor',
    source: 'builtin',
    url: '/sfx/dolor/gemido-1.mp3',
    keywords: ['gemido', 'dolor', 'golpe', 'voz']
  },
  {
    id: 'builtin:gemido-2',
    name: 'Quejido seco',
    category: 'dolor',
    source: 'builtin',
    url: '/sfx/dolor/gemido-2.mp3',
    keywords: ['quejido', 'gemido', 'dolor', 'voz']
  },
  {
    id: 'builtin:criatura-herida',
    name: 'Alarido de criatura',
    category: 'dolor',
    source: 'builtin',
    url: '/sfx/dolor/criatura-herida.ogg',
    keywords: ['criatura', 'monstruo', 'herida', 'alarido']
  },

  // ── Monstruos (5) ────────────────────────────────────────────────────────
  {
    id: 'builtin:grunido-bestia',
    name: 'Gruñido de bestia',
    category: 'monstruos',
    source: 'builtin',
    url: '/sfx/monstruos/grunido-bestia.mp3',
    keywords: ['gruñido', 'bestia', 'monstruo', 'gutural']
  },
  {
    id: 'builtin:grunido-ogro',
    name: 'Gruñido de ogro',
    category: 'monstruos',
    source: 'builtin',
    url: '/sfx/monstruos/grunido-ogro.mp3',
    keywords: ['ogro', 'troll', 'gruñido', 'monstruo']
  },
  {
    id: 'builtin:rugido-gigante',
    name: 'Rugido de gigante',
    category: 'monstruos',
    source: 'builtin',
    url: '/sfx/monstruos/rugido-gigante.mp3',
    keywords: ['rugido', 'gigante', 'jefe', 'monstruo']
  },
  {
    id: 'builtin:rugido-bestia',
    name: 'Rugido feroz',
    category: 'monstruos',
    source: 'builtin',
    url: '/sfx/monstruos/rugido-bestia.ogg',
    keywords: ['rugido', 'dragon', 'fiera', 'monstruo']
  },
  {
    id: 'builtin:mordisco',
    name: 'Mordisco',
    category: 'monstruos',
    source: 'builtin',
    url: '/sfx/monstruos/mordisco.mp3',
    keywords: ['mordisco', 'fauces', 'araña', 'lobo']
  },

  // ── Magia (4) ────────────────────────────────────────────────────────────
  {
    id: 'builtin:hechizo-arcano',
    name: 'Conjuro arcano',
    category: 'magia',
    source: 'builtin',
    url: '/sfx/magia/hechizo-arcano.mp3',
    keywords: ['magia', 'hechizo', 'arcano', 'conjuro']
  },
  {
    id: 'builtin:hechizo-energia',
    name: 'Descarga mágica',
    category: 'magia',
    source: 'builtin',
    url: '/sfx/magia/hechizo-energia.ogg',
    keywords: ['magia', 'energia', 'rayo', 'hechizo']
  },
  {
    id: 'builtin:fuego-magico',
    name: 'Llamarada mágica',
    category: 'magia',
    source: 'builtin',
    url: '/sfx/magia/fuego-magico.ogg',
    keywords: ['fuego', 'llama', 'bola', 'magia']
  },
  {
    id: 'builtin:sombra-espectral',
    name: 'Susurro espectral',
    category: 'magia',
    source: 'builtin',
    url: '/sfx/magia/sombra-espectral.mp3',
    keywords: ['sombra', 'espectral', 'oscuro', 'nigromancia']
  },

  // ── Crítico (4) ──────────────────────────────────────────────────────────
  {
    id: 'builtin:critico-tajo',
    name: 'Crítico brutal',
    category: 'critico',
    source: 'builtin',
    url: '/sfx/critico/critico-tajo.ogg',
    keywords: ['critico', 'brutal', 'tajo', 'letal']
  },
  {
    id: 'builtin:critico-choque',
    name: 'Crítico devastador',
    category: 'critico',
    source: 'builtin',
    url: '/sfx/critico/critico-choque.ogg',
    keywords: ['critico', 'choque', 'fuerte']
  },
  {
    id: 'builtin:critico-campana',
    name: 'Impacto crítico',
    category: 'critico',
    source: 'builtin',
    url: '/sfx/critico/critico-campana.ogg',
    keywords: ['critico', 'campana', 'contundente']
  },
  {
    id: 'builtin:critico-estallido',
    name: 'Crítico mágico',
    category: 'critico',
    source: 'builtin',
    url: '/sfx/critico/critico-estallido.ogg',
    keywords: ['critico', 'magico', 'explosion', 'fuego']
  },

  // ── Fallo / pifia (4) ────────────────────────────────────────────────────
  {
    id: 'builtin:fallo-aire-1',
    name: 'Golpe al aire 1',
    category: 'fallo',
    source: 'builtin',
    url: '/sfx/fallo/fallo-aire-1.mp3',
    keywords: ['fallo', 'aire', 'esquiva', 'errado']
  },
  {
    id: 'builtin:fallo-aire-2',
    name: 'Golpe al aire 2',
    category: 'fallo',
    source: 'builtin',
    url: '/sfx/fallo/fallo-aire-2.mp3',
    keywords: ['fallo', 'aire', 'silbido']
  },
  {
    id: 'builtin:pifia-metal',
    name: 'Pifia (arma al suelo)',
    category: 'fallo',
    source: 'builtin',
    url: '/sfx/fallo/pifia-metal.ogg',
    keywords: ['pifia', 'fallo', 'arma', 'caida', 'torpe']
  },
  {
    id: 'builtin:pifia-torpe',
    name: 'Tropiezo / pifia',
    category: 'fallo',
    source: 'builtin',
    url: '/sfx/fallo/pifia-torpe.ogg',
    keywords: ['pifia', 'tropiezo', 'torpe', 'fallo']
  }
];

export const BUILTIN_SFX_BY_ID: Readonly<Record<string, SfxEntry>> = BUILTIN_SFX_LIST.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<string, SfxEntry>
);

export function customAssetToSfxEntry(asset: AssetItem): SfxEntry {
  return {
    id: asset.id,
    name: asset.name,
    category: extractSfxCategoryFromTags(asset.tags),
    source: 'custom',
    assetId: asset.id,
    mimeType: asset.mimeType,
    keywords: [asset.name.toLowerCase(), 'propio', 'personalizado']
  };
}

export function filterSfxEntries(
  entries: readonly SfxEntry[],
  query: string,
  category?: SfxCategoryId | 'all'
): SfxEntry[] {
  const q = query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (category && category !== 'all' && entry.category !== category) {
      return false;
    }
    if (!q) return true;
    if (entry.name.toLowerCase().includes(q)) return true;
    const catLabel = SFX_CATEGORY_MAP[entry.category]?.label.toLowerCase() ?? '';
    if (catLabel.includes(q)) return true;
    if (entry.keywords?.some((kw) => kw.toLowerCase().includes(q))) return true;
    return false;
  });
}

export interface SuggestedSfxButton {
  label: string;
  sfx: SfxEntry;
}

export type SfxAttackResultInput = Pick<ResolveAttackOutput, 'type' | 'pv' | 'crit' | 'isMagic'>;

/**
 * Propone 3–4 botones rápidos de sonido según el resultado del ataque DTP.
 * Solo sugiere: nunca dispara sonido automáticamente.
 */
export function getSuggestedSfxForAttackResult(
  result: SfxAttackResultInput | null | undefined,
  catalog: readonly SfxEntry[] = BUILTIN_SFX_LIST
): SuggestedSfxButton[] {
  const byId = new Map<string, SfxEntry>();
  for (const item of catalog) {
    byId.set(item.id, item);
  }
  const pick = (id: string, fallbackCat?: SfxCategoryId): SfxEntry | undefined => {
    const direct = byId.get(id) ?? BUILTIN_SFX_BY_ID[id];
    if (direct) return direct;
    if (fallbackCat) {
      return catalog.find((e) => e.category === fallbackCat);
    }
    return undefined;
  };

  const makeList = (specs: Array<{ label: string; id: string; cat: SfxCategoryId }>): SuggestedSfxButton[] => {
    const out: SuggestedSfxButton[] = [];
    for (const s of specs) {
      const sfx = pick(s.id, s.cat);
      if (sfx) out.push({ label: s.label, sfx });
    }
    return out;
  };

  if (!result) {
    return makeList([
      { label: 'Cargar', id: 'builtin:momento-desenvainar-cargar', cat: 'momentos' },
      { label: 'Duelo', id: 'builtin:momento-duelo-aceros', cat: 'momentos' },
      { label: 'Espada', id: 'builtin:espada-1', cat: 'armas' }
    ]);
  }

  // 1. Pifia (priorizando Momento épico)
  if (result.type === 'pifia') {
    return makeList([
      { label: 'Fallo', id: 'builtin:momento-pifia-ridicula', cat: 'momentos' },
      { label: 'Arma al suelo', id: 'builtin:pifia-metal', cat: 'fallo' },
      { label: 'Tropiezo', id: 'builtin:pifia-torpe', cat: 'fallo' }
    ]);
  }

  // 2. Crítico (priorizando Momentos épicos)
  if (result.crit) {
    return makeList([
      {
        label: 'Crítico',
        id: result.isMagic ? 'builtin:momento-hechizo-devastador' : 'builtin:momento-critico-brutal',
        cat: 'momentos'
      },
      { label: 'Muerte', id: 'builtin:momento-muerte-enemigo', cat: 'momentos' },
      { label: 'Grito', id: 'builtin:grito-1', cat: 'dolor' },
      {
        label: result.isMagic ? 'Magia' : 'Hueso',
        id: result.isMagic ? 'builtin:fuego-magico' : 'builtin:hueso-crujido',
        cat: result.isMagic ? 'magia' : 'impactos'
      }
    ]);
  }

  // 3. Fallo / sin daño
  if (result.type === 'fail' || result.pv <= 0) {
    return makeList([
      { label: 'Choque/escudo', id: 'builtin:escudo-1', cat: 'impactos' },
      { label: 'Duelo', id: 'builtin:momento-duelo-aceros', cat: 'momentos' },
      { label: 'Al aire', id: 'builtin:fallo-aire-1', cat: 'fallo' }
    ]);
  }

  // 4. Daño alto (>= 15 PV, priorizando Momentos épicos)
  if (result.pv >= SFX_HIGH_DAMAGE_THRESHOLD) {
    return makeList([
      {
        label: 'Golpe',
        id: result.isMagic ? 'builtin:momento-hechizo-devastador' : 'builtin:momento-golpe-demoledor',
        cat: 'momentos'
      },
      { label: 'Monstruo', id: 'builtin:momento-monstruo-herido', cat: 'momentos' },
      { label: 'Gemido', id: 'builtin:gemido-1', cat: 'dolor' },
      { label: 'Bestia', id: 'builtin:momento-ataque-bestia', cat: 'momentos' }
    ]);
  }

  // 5. Daño normal / leve (1–14 PV)
  return makeList([
    {
      label: result.isMagic ? 'Hechizo' : 'Espada',
      id: result.isMagic ? 'builtin:hechizo-arcano' : 'builtin:espada-2',
      cat: result.isMagic ? 'magia' : 'armas'
    },
    { label: 'Golpe', id: 'builtin:golpe-seco-2', cat: 'impactos' },
    { label: 'Quejido', id: 'builtin:gemido-2', cat: 'dolor' }
  ]);
}
