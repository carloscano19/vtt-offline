import type { Entity } from '../../types/entity';
import type { AssetItem } from '../../types/game';
import { computeEffectScaleForZoneRadius, roundZoneSquares } from './effectZones';
import { measureEffectVisibleRadiusPx } from './effectVisibleBounds';
import { sfxManager } from '../audio/sfxManager';

export const DEFAULT_THROW_CUSTOM_EFFECT_SFX_ID = 'builtin:critico-estallido';
export const THROW_CUSTOM_SFX_STORAGE_KEY = 'vtt_throw_custom_effect_sfx_v1';
export const THROW_FIRECRACKER_OVERRIDE_STORAGE_KEY = 'vtt_throw_impact_custom_asset_v1';
export const THROW_CUSTOM_DURATION_STORAGE_KEY = 'vtt_throw_custom_effect_duration_v1';

export type CustomEffectDurationSec = 0 | 3 | 5 | 10;

export const CUSTOM_EFFECT_DURATION_OPTIONS: ReadonlyArray<{
  value: CustomEffectDurationSec;
  label: string;
}> = [
  { value: 0, label: 'Hasta borrar' },
  { value: 3, label: '3 s' },
  { value: 5, label: '5 s' },
  { value: 10, label: '10 s' }
];

export function normalizeCustomEffectDurationSec(raw: unknown): CustomEffectDurationSec {
  const n = Number(raw);
  if (n === 3 || n === 5 || n === 10) return n;
  return 0;
}

export function loadSavedCustomEffectDurationSec(): CustomEffectDurationSec {
  if (typeof window === 'undefined' || !window.localStorage) return 0;
  try {
    return normalizeCustomEffectDurationSec(
      window.localStorage.getItem(THROW_CUSTOM_DURATION_STORAGE_KEY)
    );
  } catch {
    return 0;
  }
}

export function saveCustomEffectDurationSec(
  sec: CustomEffectDurationSec
): CustomEffectDurationSec {
  const clean = normalizeCustomEffectDurationSec(sec);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(THROW_CUSTOM_DURATION_STORAGE_KEY, String(clean));
    } catch {
      // ignore
    }
  }
  return clean;
}

export function computeAutoRemoveAt(
  durationSec: CustomEffectDurationSec,
  now: number = Date.now()
): number | undefined {
  return durationSec > 0 ? now + durationSec * 1000 : undefined;
}

/**
 * Clasifica los efectos con `effect.autoRemoveAt`:
 * - `expiredIds`: ya vencidos (`autoRemoveAt <= now`), listos para borrar de inmediato.
 * - `nextPendingAt`: marca temporal más próxima aún pendiente (o `null` si no hay ninguno).
 */
export function partitionAutoRemoveEffects(
  entities: readonly Entity[],
  now: number = Date.now()
): { expiredIds: string[]; nextPendingAt: number | null } {
  const expiredIds: string[] = [];
  let nextPendingAt: number | null = null;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (e.type !== 'effect') continue;
    const at = e.effect?.autoRemoveAt;
    if (typeof at !== 'number' || !Number.isFinite(at)) continue;
    if (at <= now) {
      expiredIds.push(e.id);
    } else if (nextPendingAt === null || at < nextPendingAt) {
      nextPendingAt = at;
    }
  }
  return { expiredIds, nextPendingAt };
}

export interface FirecrackerCustomOverride {
  assetId: string;
  assetName: string;
  rangeSquares: number;
  soundId: string;
  durationSec?: CustomEffectDurationSec;
}

export function loadFirecrackerCustomOverride(): FirecrackerCustomOverride | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(THROW_FIRECRACKER_OVERRIDE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.assetId !== 'string' || !parsed.assetId.trim()) {
      return null;
    }
    return {
      assetId: parsed.assetId,
      assetName: typeof parsed.assetName === 'string' && parsed.assetName.trim() ? parsed.assetName : 'Efecto',
      rangeSquares: roundZoneSquares(
        typeof parsed.rangeSquares === 'number' ? parsed.rangeSquares : 2,
        0.5,
        20
      ),
      soundId:
        typeof parsed.soundId === 'string'
          ? parsed.soundId
          : DEFAULT_THROW_CUSTOM_EFFECT_SFX_ID,
      durationSec: normalizeCustomEffectDurationSec(parsed.durationSec)
    };
  } catch {
    return null;
  }
}

export function saveFirecrackerCustomOverride(
  override: FirecrackerCustomOverride | null
): FirecrackerCustomOverride | null {
  if (typeof window === 'undefined' || !window.localStorage) return override;
  try {
    if (!override) {
      window.localStorage.removeItem(THROW_FIRECRACKER_OVERRIDE_STORAGE_KEY);
      return null;
    }
    const clean: FirecrackerCustomOverride = {
      assetId: override.assetId,
      assetName: override.assetName,
      rangeSquares: roundZoneSquares(override.rangeSquares, 0.5, 20),
      soundId: override.soundId,
      durationSec: normalizeCustomEffectDurationSec(override.durationSec)
    };
    window.localStorage.setItem(THROW_FIRECRACKER_OVERRIDE_STORAGE_KEY, JSON.stringify(clean));
    return clean;
  } catch {
    return override;
  }
}

/**
 * Resuelve el override de "Petardo": si el asset guardado existe en Dexie devuelve `{ asset, override }`;
 * si el asset fue borrado limpia la preferencia y devuelve `null` para caer sin error al fuego procedural.
 */
export async function resolveFirecrackerCustomAsset(
  getAssetById: (id: string) => Promise<AssetItem | undefined>
): Promise<{ asset: AssetItem; override: FirecrackerCustomOverride } | null> {
  const override = loadFirecrackerCustomOverride();
  if (!override) return null;
  try {
    const asset = await getAssetById(override.assetId);
    if (!asset) {
      saveFirecrackerCustomOverride(null);
      return null;
    }
    return { asset, override };
  } catch {
    saveFirecrackerCustomOverride(null);
    return null;
  }
}

let sessionCustomEffectRadiusSquares = 2;

export function getSessionCustomEffectRadiusSquares(): number {
  return sessionCustomEffectRadiusSquares;
}

export function setSessionCustomEffectRadiusSquares(radius: number): number {
  const next = roundZoneSquares(radius, 0.5, 20);
  sessionCustomEffectRadiusSquares = next;
  return next;
}

export function resetSessionCustomEffectRadiusSquares(): void {
  sessionCustomEffectRadiusSquares = 2;
}

/**
 * Filtra los assets de "Mis Efectos" con el mismo criterio exacto que `EffectsTab.tsx`.
 */
export function filterCustomEffectAssets(allAssets: readonly AssetItem[]): AssetItem[] {
  return allAssets.filter(
    (a) => a.tags?.includes('effect') || a.tags?.some((t) => t.startsWith('category:'))
  );
}

/**
 * Extrae metadatos de un efecto importado con la misma lógica exacta que `EffectsTab.tsx`.
 */
export function parseCustomEffectMetadata(asset: AssetItem): {
  category: 'lights' | 'fire' | 'smoke' | 'arcane';
  emitsLight: boolean;
  color: string;
  baseLightRadius: number;
  flicker: boolean;
  origin: string | null;
} {
  const tags = asset.tags || [];
  const catTag = tags.find((t) => t.startsWith('category:'));
  const category = (catTag ? catTag.replace('category:', '') : 'fire') as
    | 'lights'
    | 'fire'
    | 'smoke'
    | 'arcane';
  const emitsLight = tags.includes('emits_light') || category === 'lights' || category === 'fire';
  const colTag = tags.find((t) => t.startsWith('light_color:'));
  const color = colTag ? colTag.replace('light_color:', '') : '#ff9a3c';
  const radTag = tags.find((t) => t.startsWith('light_radius:'));
  const baseLightRadius = radTag ? parseInt(radTag.replace('light_radius:', ''), 10) || 4 : 4;
  const flicker = tags.includes('flicker') || category === 'lights' || category === 'fire';
  const originTag = tags.find((t) => t.startsWith('source:'));
  const origin = originTag ? originTag.replace('source:', '') : null;
  return { category, emitsLight, color, baseLightRadius, flicker, origin };
}

function readSoundMap(): Record<string, string> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(THROW_CUSTOM_SFX_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Devuelve el sonido guardado en localStorage para un efecto (`assetId`),
 * o `DEFAULT_THROW_CUSTOM_EFFECT_SFX_ID` si nunca se guardó.
 * Cadena vacía `''` significa «Sin sonido».
 */
export function loadSavedSoundForCustomEffect(assetId?: string | null): string {
  if (!assetId) return DEFAULT_THROW_CUSTOM_EFFECT_SFX_ID;
  const map = readSoundMap();
  return typeof map[assetId] === 'string' ? map[assetId] : DEFAULT_THROW_CUSTOM_EFFECT_SFX_ID;
}

export function saveSoundForCustomEffect(assetId: string, soundId: string): void {
  if (!assetId || typeof window === 'undefined' || !window.localStorage) return;
  try {
    const map = readSoundMap();
    map[assetId] = soundId;
    window.localStorage.setItem(THROW_CUSTOM_SFX_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Construye una entidad de efecto importado (`preset: 'custom'`) lista para colocar
 * en `(worldX, worldY)` con su `rangeSquares` y escala ajustada al radio visible real.
 */
export function buildCustomImpactEffectEntity(params: {
  asset: AssetItem;
  worldX: number;
  worldY: number;
  gridSize: number;
  rangeSquares: number;
  measuredVisibleRadiusPx?: number | null;
  autoRemoveAt?: number;
}): Entity {
  const { asset, worldX, worldY, gridSize, measuredVisibleRadiusPx, autoRemoveAt } = params;
  const safeGrid = gridSize > 0 ? gridSize : 70;
  const rangeSquares = roundZoneSquares(params.rangeSquares, 0.5, 20);
  const meta = parseCustomEffectMetadata(asset);

  const hasMeasured =
    typeof measuredVisibleRadiusPx === 'number' &&
    Number.isFinite(measuredVisibleRadiusPx) &&
    measuredVisibleRadiusPx > 0;

  const baseCandidate = {
    assetId: asset.id,
    width: asset.width,
    height: asset.height,
    effect: {
      preset: 'custom' as const,
      category: meta.category,
      color: meta.color,
      intensity: 80,
      speed: 1.0,
      emitsLight: meta.emitsLight,
      baseLightRadius: meta.baseLightRadius,
      rangeSquares,
      ...(hasMeasured ? { visualBaseRadiusPx: measuredVisibleRadiusPx } : {}),
      ...(typeof autoRemoveAt === 'number' && Number.isFinite(autoRemoveAt)
        ? { autoRemoveAt }
        : {})
    }
  };

  let scale: number;
  if (hasMeasured) {
    scale = computeEffectScaleForZoneRadius(baseCandidate, rangeSquares, safeGrid);
  } else {
    const maxDim = Math.max(asset.width || 0, asset.height || 0);
    scale = maxDim > 0 ? parseFloat((safeGrid / maxDim).toFixed(3)) : 1.0;
  }

  return {
    id: `effect_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    type: 'effect',
    name: asset.name,
    assetId: asset.id,
    x: worldX,
    y: worldY,
    rotation: 0,
    scaleX: scale,
    scaleY: scale,
    zIndex: 25,
    visibleToPlayers: true,
    locked: false,
    effect: baseCandidate.effect,
    light: meta.emitsLight
      ? {
          color: meta.color,
          intensity: 80,
          brightRadiusInSquares: meta.baseLightRadius,
          dimRadiusInSquares: 2,
          edgeHardness: 0.5,
          flicker: meta.flicker
        }
      : undefined
  };
}

/**
 * Mide el radio visible real, crea la entidad en el tablero (sin crear zona aparte)
 * y dispara el sonido una sola vez (máster + remotos vía `sfxManager.playAsMaster`, sin doble en TV).
 */
export async function placeCustomImpactEffect(params: {
  asset: AssetItem;
  worldX: number;
  worldY: number;
  gridSize: number;
  rangeSquares: number;
  soundId: string;
  autoRemoveAt?: number;
  addEntity: (entity: Entity) => void;
  selectEntity: (id: string) => void;
  setActiveSidebarTab: (tab: 'properties') => void;
  addToast: (msg: string, type?: 'info' | 'success' | 'warning', durationMs?: number) => void;
  measureVisibleRadius?: (assetId: string) => Promise<number | null>;
  playSound?: (soundId: string) => Promise<void> | void;
}): Promise<Entity> {
  const measureFn = params.measureVisibleRadius ?? measureEffectVisibleRadiusPx;
  let measuredRadius: number | null = null;
  try {
    measuredRadius = await measureFn(params.asset.id);
  } catch {
    measuredRadius = null;
  }

  const entity = buildCustomImpactEffectEntity({
    asset: params.asset,
    worldX: params.worldX,
    worldY: params.worldY,
    gridSize: params.gridSize,
    rangeSquares: params.rangeSquares,
    measuredVisibleRadiusPx: measuredRadius,
    autoRemoveAt: params.autoRemoveAt
  });

  params.addEntity(entity);
  params.selectEntity(entity.id);
  params.setActiveSidebarTab('properties');
  params.addToast(`«${entity.name}» colocado en el punto de impacto`, 'success', 2200);

  const cleanSoundId = (params.soundId || '').trim();
  if (cleanSoundId) {
    const playFn = params.playSound ?? ((id: string) => sfxManager.playAsMaster(id));
    void Promise.resolve(playFn(cleanSoundId)).catch(() => {});
  }

  return entity;
}
