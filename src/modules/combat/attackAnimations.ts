import type { Entity } from '../../types/entity';
import type { ExploredMultiPolygon } from '../../types/game';
import type { DtpAttackTableKey } from '../dtp/dtpTables';
import type { ResolveAttackOutput } from '../dtp/dtpCalculator';
import type { TokenVisibility } from '../vision/visibilityPolygon';
import { isPointInMultiPolygon } from '../vision/fogRegions';

export type AttackAnimationType = 'sword' | 'mace' | 'fist' | 'arrow' | 'spell';
export type AttackAnimationOutcome = 'miss' | 'hit' | 'crit';
export type AttackSpellVariant = 'fire' | 'ice' | 'lightning' | 'arcane' | 'poison';

export interface AttackAnimationEvent {
  id: string;
  attackerId: string;
  targetId: string;
  type: AttackAnimationType;
  outcome: AttackAnimationOutcome;
  spellVariant?: AttackSpellVariant;
  startedAt: number;
  durationMs: number;
}

export interface AttackAnimationTypeMeta {
  id: AttackAnimationType;
  label: string;
  emoji: string;
}

export const ATTACK_ANIMATION_TYPES: readonly AttackAnimationTypeMeta[] = [
  { id: 'sword', label: 'Espada', emoji: '⚔️' },
  { id: 'mace', label: 'Mazo', emoji: '🔨' },
  { id: 'fist', label: 'Mano / puño', emoji: '👊' },
  { id: 'arrow', label: 'Flecha', emoji: '🏹' },
  { id: 'spell', label: 'Hechizo', emoji: '✨' }
] as const;

export interface AttackSpellVariantMeta {
  id: AttackSpellVariant;
  label: string;
  emoji: string;
  primaryColor: number;
  secondaryColor: number;
  coreColor: number;
}

export const ATTACK_SPELL_VARIANTS: readonly AttackSpellVariantMeta[] = [
  { id: 'fire', label: 'Fuego', emoji: '🔥', primaryColor: 0xf97316, secondaryColor: 0xdc2626, coreColor: 0xfef08a },
  { id: 'ice', label: 'Hielo', emoji: '❄️', primaryColor: 0x38bdf8, secondaryColor: 0x0284c7, coreColor: 0xe0f2fe },
  { id: 'lightning', label: 'Rayo', emoji: '⚡', primaryColor: 0xfacc15, secondaryColor: 0x60a5fa, coreColor: 0xffffff },
  { id: 'arcane', label: 'Arcano', emoji: '✨', primaryColor: 0xc084fc, secondaryColor: 0x7e22ce, coreColor: 0xf5d0fe },
  { id: 'poison', label: 'Veneno', emoji: '☠️', primaryColor: 0x65d638, secondaryColor: 0x15803d, coreColor: 0xd9f99d }
] as const;

export const ATTACK_SPELL_VARIANT_MAP: Record<AttackSpellVariant, AttackSpellVariantMeta> =
  ATTACK_SPELL_VARIANTS.reduce((acc, item) => {
    acc[item.id] = item;
    return acc;
  }, {} as Record<AttackSpellVariant, AttackSpellVariantMeta>);

function normalizeText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Elige automáticamente el tipo de animación según la tabla de ataque DTP (o nombre de tabla):
 * - Filo (wat1, wat3, wat5) -> sword
 * - Contundente (wat2, wat8) -> mace
 * - Proyectil o Arco (wat4) -> arrow
 * - Sin armas o Pelea (wat7, wat6) -> fist
 * - Hechizos / tablas mágicas (wsd o isMagic) -> spell
 */
export function inferAttackAnimationFromTable(
  tableKey?: DtpAttackTableKey | string | null,
  isMagic?: boolean
): AttackAnimationType {
  if (isMagic) return 'spell';
  if (!tableKey) return 'sword';

  const key = normalizeText(String(tableKey));
  if (key === 'wsd' || /\b(hechizo|sortilegio|magia|magico|magica|rayo|bola|fuego|hielo|escarcha)\b/.test(key)) {
    return 'spell';
  }
  if (key === 'wat4' || /\b(proyectil|arco|ballesta|flecha|dardo|honda)\b/.test(key)) {
    return 'arrow';
  }
  if (key === 'wat7' || key === 'wat6' || /\b(sin armas|pelea|mano|manos|puno|puño|patada|agarrar|presa)\b/.test(key)) {
    return 'fist';
  }
  if (key === 'wat2' || key === 'wat8' || /\b(contundente|contundentes|mazo|maza|martillo|garrote|lanzamiento|piedra)\b/.test(key)) {
    return 'mace';
  }
  // wat1 (Filo), wat3 (A 2 manos), wat5 (Garras/dientes) u otros de filo
  return 'sword';
}

/** Infere una variante de color de hechizo si hay pista textual (por defecto 'arcane'). */
export function inferSpellVariantFromHint(hint?: string | null): AttackSpellVariant {
  if (!hint) return 'arcane';
  const norm = normalizeText(hint);
  if (/\b(fuego|llama|llamarada|bola|calor|quemadura|infierno)\b/.test(norm)) return 'fire';
  if (/\b(hielo|frio|escarcha|congel|nieve|ventisca)\b/.test(norm)) return 'ice';
  if (/\b(rayo|relampago|trueno|electric|choque)\b/.test(norm)) return 'lightning';
  if (/\b(veneno|acido|toxico|toxina|ponzona|plaga)\b/.test(norm)) return 'poison';
  return 'arcane';
}

/** Convierte un resultado de la calculadora DTP en 'miss' | 'hit' | 'crit'. */
export function inferAttackOutcomeFromResult(
  result?: Pick<ResolveAttackOutput, 'type' | 'pv' | 'crit'> | null
): AttackAnimationOutcome {
  if (!result) return 'hit';
  if (result.crit) return 'crit';
  if (result.type === 'pifia' || result.type === 'fail' || result.pv <= 0) return 'miss';
  return 'hit';
}

/**
 * Duración total en milisegundos de cada animación (siempre entre 600 y 1500 ms).
 */
export function getAttackAnimationDurationMs(
  type: AttackAnimationType,
  outcome: AttackAnimationOutcome
): number {
  const table: Record<AttackAnimationType, Record<AttackAnimationOutcome, number>> = {
    sword: { miss: 680, hit: 800, crit: 1120 },
    mace: { miss: 780, hit: 940, crit: 1280 },
    fist: { miss: 620, hit: 700, crit: 980 },
    arrow: { miss: 880, hit: 920, crit: 1200 },
    spell: { miss: 960, hit: 1140, crit: 1440 }
  };
  return table[type][outcome];
}

export interface AttackAnimationSoundPlan {
  launchSoundId?: string;
  impactSoundId: string;
  /** Fracción del progreso [0..1] en la que suena el impacto sincronizado. */
  impactProgress: number;
}

/**
 * Plan de sonidos sincronizados con la biblioteca actual de public/sfx/.
 * - Crítico -> Momento épico
 * - Fallo -> aire o pifia
 * - Flecha -> flecha al salir + impacto al llegar
 */
export function getAttackAnimationSoundPlan(
  type: AttackAnimationType,
  outcome: AttackAnimationOutcome,
  spellVariant: AttackSpellVariant = 'arcane'
): AttackAnimationSoundPlan {
  const impactProgressByType: Record<AttackAnimationType, number> = {
    sword: 0.36,
    mace: 0.48,
    fist: 0.32,
    arrow: 0.56,
    spell: 0.56
  };
  const impactProgress = impactProgressByType[type];

  if (outcome === 'miss') {
    if (type === 'arrow') {
      return {
        launchSoundId: 'builtin:flecha',
        impactSoundId: 'builtin:pifia-torpe',
        impactProgress: 0.62
      };
    }
    if (type === 'mace') {
      return {
        impactSoundId: 'builtin:pifia-torpe',
        impactProgress: 0.5
      };
    }
    return {
      impactSoundId: type === 'fist' ? 'builtin:fallo-aire-2' : 'builtin:fallo-aire-1',
      impactProgress
    };
  }

  if (outcome === 'crit') {
    if (type === 'spell') {
      return {
        launchSoundId: 'builtin:hechizo-arcano',
        impactSoundId: 'builtin:momento-hechizo-devastador',
        impactProgress
      };
    }
    if (type === 'mace') {
      return {
        impactSoundId: 'builtin:momento-golpe-demoledor',
        impactProgress
      };
    }
    if (type === 'arrow') {
      return {
        launchSoundId: 'builtin:flecha',
        impactSoundId: 'builtin:momento-critico-brutal',
        impactProgress
      };
    }
    return {
      impactSoundId: 'builtin:momento-critico-brutal',
      impactProgress
    };
  }

  // Impacto normal ('hit')
  switch (type) {
    case 'sword':
      return { impactSoundId: 'builtin:espada-1', impactProgress };
    case 'mace':
      return { impactSoundId: 'builtin:golpe-seco-1', impactProgress };
    case 'fist':
      return { impactSoundId: 'builtin:golpe-seco-2', impactProgress };
    case 'arrow':
      return {
        launchSoundId: 'builtin:flecha',
        impactSoundId: 'builtin:golpe-seco-2',
        impactProgress
      };
    case 'spell': {
      const spellImpact =
        spellVariant === 'fire'
          ? 'builtin:fuego-magico'
          : spellVariant === 'lightning'
          ? 'builtin:hechizo-energia'
          : 'builtin:hechizo-arcano';
      return { impactSoundId: spellImpact, impactProgress };
    }
  }
}

export type AttackVisibilityMode = 'full' | 'impact_only' | 'none';

function isPointInPolygon(point: { x: number; y: number }, vs: Array<{ x: number; y: number }>): boolean {
  const x = point.x;
  const y = point.y;
  let inside = false;
  for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
    const xi = vs[i].x;
    const yi = vs[i].y;
    const xj = vs[j].x;
    const yj = vs[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isAttackEntityVisibleToPlayers(
  entity: Entity | undefined | null,
  fogEnabled: boolean,
  visibilities: TokenVisibility[] = [],
  totalVisibleRegion?: ExploredMultiPolygon
): boolean {
  if (!entity || entity.type !== 'token') return false;
  if (entity.visibleToPlayers === false) return false;
  if (!fogEnabled) return true;
  if (entity.side === 'jugador' && Boolean(entity.vision?.active)) return true;

  const pt = { x: entity.x, y: entity.y };
  if (totalVisibleRegion && totalVisibleRegion.length > 0) {
    return isPointInMultiPolygon(pt, totalVisibleRegion);
  }
  return visibilities.some((v) => isPointInPolygon(pt, v.polygon));
}

/**
 * Determina qué parte de la animación puede ver el espectador actual:
 * - Máster: siempre 'full'
 * - TV / jugadores remotos:
 *   - si el objetivo está oculto o bajo niebla -> 'none'
 *   - si ambos son visibles -> 'full'
 *   - si el atacante está oculto y el objetivo es visible -> 'impact_only' (solo impacto en el objetivo)
 */
export function resolveAttackVisibilityMode(
  attacker: Entity | undefined | null,
  target: Entity | undefined | null,
  evaluatePlayerVisibility: boolean,
  fogEnabled: boolean,
  visibilities: TokenVisibility[] = [],
  totalVisibleRegion?: ExploredMultiPolygon
): AttackVisibilityMode {
  if (!target) return 'none';
  if (!evaluatePlayerVisibility) {
    return attacker ? 'full' : 'impact_only';
  }

  const targetVisible = isAttackEntityVisibleToPlayers(target, fogEnabled, visibilities, totalVisibleRegion);
  if (!targetVisible) return 'none';

  const attackerVisible = isAttackEntityVisibleToPlayers(attacker, fogEnabled, visibilities, totalVisibleRegion);
  return attackerVisible ? 'full' : 'impact_only';
}

export function createAttackAnimationEvent(params: {
  attackerId: string;
  targetId: string;
  type: AttackAnimationType;
  outcome: AttackAnimationOutcome;
  spellVariant?: AttackSpellVariant;
}): AttackAnimationEvent {
  return {
    id: `atk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    attackerId: params.attackerId,
    targetId: params.targetId,
    type: params.type,
    outcome: params.outcome,
    spellVariant: params.type === 'spell' ? params.spellVariant ?? 'arcane' : undefined,
    startedAt: Date.now(),
    durationMs: getAttackAnimationDurationMs(params.type, params.outcome)
  };
}

/**
 * Bus efímero local en memoria para entregar eventos de animación de ataque al PixiRenderer
 * sin almacenarlos jamás en GameState ni en la partida guardada.
 */
class AttackAnimationBus {
  private listeners = new Set<(event: AttackAnimationEvent) => void>();

  public emit(event: AttackAnimationEvent): void {
    this.listeners.forEach((cb) => {
      try {
        cb(event);
      } catch (err) {
        console.warn('[AttackAnimationBus] Error en listener:', err);
      }
    });
  }

  public subscribe(cb: (event: AttackAnimationEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}

export const attackAnimationBus = new AttackAnimationBus();
