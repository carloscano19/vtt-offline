import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Cloud, Disc, Flame, Link2, Search, Sparkles, Volume2, X } from 'lucide-react';
import { getAllAssets, getAsset } from '../../../db/dexie';
import type { AssetItem } from '../../../types/game';
import { useGameStore } from '../../../stores/useGameStore';
import { useUIStore } from '../../../stores/useUIStore';
import { createEffectZoneEntity, roundZoneSquares } from '../../../modules/effects/effectZones';
import {
  createEntityFromThrowImpactPreset,
  THROW_IMPACT_PRESETS,
  type ThrowImpactPresetId
} from '../../../modules/effects/effectAttackEvents';
import {
  computeAutoRemoveAt,
  CUSTOM_EFFECT_DURATION_OPTIONS,
  DEFAULT_THROW_CUSTOM_EFFECT_SFX_ID,
  filterCustomEffectAssets,
  getSessionCustomEffectRadiusSquares,
  loadFirecrackerCustomOverride,
  loadSavedCustomEffectDurationSec,
  loadSavedSoundForCustomEffect,
  normalizeCustomEffectDurationSec,
  placeCustomImpactEffect,
  resolveFirecrackerCustomAsset,
  saveCustomEffectDurationSec,
  saveFirecrackerCustomOverride,
  saveSoundForCustomEffect,
  setSessionCustomEffectRadiusSquares,
  type CustomEffectDurationSec,
  type FirecrackerCustomOverride
} from '../../../modules/effects/customEffectImpact';
import {
  BUILTIN_SFX_LIST,
  isCustomSfxAsset,
  SFX_CATEGORY_MAP
} from '../../../modules/audio/sfxCatalog';
import { VideoThumbnail } from './EffectsTab';

export interface ThrowImpactBarProps {
  worldX: number;
  worldY: number;
  screenX: number;
  screenY: number;
  onClose: () => void;
  /** Opcional (útil para tests SSR): lista precargada de efectos propios. */
  initialCustomEffects?: AssetItem[];
  /** Opcional (útil para tests SSR): abrir directamente el panel "Mi efecto". */
  initialShowMyEffects?: boolean;
}

/**
 * Mini barra flotante junto al punto de impacto de «Lanzamiento».
 * Permite elegir qué había dentro («Humo somnífero», «Petardo», «Cepo de cuerda»),
 * colocar un efecto importado de «Mis Efectos» con sonido («Mi efecto»)
 * o «Solo marcar zona» (círculo con radio y nombre editables).
 */
export const ThrowImpactBar: React.FC<ThrowImpactBarProps> = ({
  worldX,
  worldY,
  screenX,
  screenY,
  onClose,
  initialCustomEffects,
  initialShowMyEffects = false
}) => {
  const [showPlainZone, setShowPlainZone] = useState(false);
  const [showMyEffects, setShowMyEffects] = useState(initialShowMyEffects);
  const [radiusSquares, setRadiusSquares] = useState<number>(2);
  const [zoneName, setZoneName] = useState<string>('Zona de impacto');

  // Estado del panel «Mi efecto»
  const [customEffects, setCustomEffects] = useState<AssetItem[]>(() => initialCustomEffects ?? []);
  const [customSfxAssets, setCustomSfxAssets] = useState<AssetItem[]>([]);
  const [effectUrls, setEffectUrls] = useState<Map<string, string>>(() => new Map());
  const [effectSearch, setEffectSearch] = useState('');
  const [customRadiusSquares, setCustomRadiusSquares] = useState<number>(() =>
    getSessionCustomEffectRadiusSquares()
  );
  const [selectedSoundId, setSelectedSoundId] = useState<string>(
    DEFAULT_THROW_CUSTOM_EFFECT_SFX_ID
  );
  const [hoveredOrSelectedAssetId, setHoveredOrSelectedAssetId] = useState<string | null>(null);
  const [isPlacingCustom, setIsPlacingCustom] = useState(false);
  const [firecrackerOverride, setFirecrackerOverride] = useState<FirecrackerCustomOverride | null>(
    () => loadFirecrackerCustomOverride()
  );
  const [customDurationSec, setCustomDurationSec] = useState<CustomEffectDurationSec>(() =>
    loadSavedCustomEffectDurationSec()
  );

  // Cargar "Mis Efectos" y "Sonido propio" cuando se abre el panel "Mi efecto"
  useEffect(() => {
    if (!showMyEffects || initialCustomEffects) return;
    let cancelled = false;
    const createdUrls = new Map<string, string>();

    getAllAssets()
      .then((all) => {
        if (cancelled) return;
        const effects = filterCustomEffectAssets(all);
        const sfx = all.filter((a) => isCustomSfxAsset(a));
        setCustomEffects(effects);
        setCustomSfxAssets(sfx);
        for (const a of effects) {
          if (a.blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            createdUrls.set(a.id, URL.createObjectURL(a.blob));
          }
        }
        setEffectUrls(new Map(createdUrls));
        if (effects.length > 0) {
          setSelectedSoundId(loadSavedSoundForCustomEffect(effects[0].id));
          setHoveredOrSelectedAssetId(effects[0].id);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        createdUrls.forEach((u) => URL.revokeObjectURL(u));
      }
    };
  }, [showMyEffects, initialCustomEffects]);

  const filteredCustomEffects = useMemo(() => {
    const q = effectSearch.trim().toLowerCase();
    if (!q) return customEffects;
    return customEffects.filter((a) => (a.name || '').toLowerCase().includes(q));
  }, [customEffects, effectSearch]);

  const handleSelectPreset = async (presetId: ThrowImpactPresetId) => {
    const store = useGameStore.getState();
    const ui = useUIStore.getState();
    const gridSize = store.game.grid.size || 70;

    if (presetId === 'firecracker' && firecrackerOverride) {
      const resolved = await resolveFirecrackerCustomAsset((id) => getAsset(id));
      if (resolved) {
        const durSec = normalizeCustomEffectDurationSec(resolved.override.durationSec);
        await placeCustomImpactEffect({
          asset: resolved.asset,
          worldX,
          worldY,
          gridSize,
          rangeSquares: resolved.override.rangeSquares,
          soundId: resolved.override.soundId,
          autoRemoveAt: computeAutoRemoveAt(durSec),
          addEntity: store.addEntity,
          selectEntity: ui.selectEntity,
          setActiveSidebarTab: ui.setActiveSidebarTab,
          addToast: ui.addToast
        });
        onClose();
        return;
      }
      // Asset borrado: volver al fuego procedural sin error
      setFirecrackerOverride(null);
    }

    const entity = createEntityFromThrowImpactPreset(presetId, worldX, worldY, gridSize);
    store.addEntity(entity);
    ui.selectEntity(entity.id);
    ui.setActiveSidebarTab('properties');
    ui.addToast(`«${entity.name}» colocado en el punto de impacto`, 'success', 2200);
    onClose();
  };

  const handleSetAsFirecracker = (asset: AssetItem) => {
    const soundToUse =
      hoveredOrSelectedAssetId === asset.id
        ? selectedSoundId
        : loadSavedSoundForCustomEffect(asset.id);
    saveSoundForCustomEffect(asset.id, soundToUse);
    setSessionCustomEffectRadiusSquares(customRadiusSquares);
    const saved = saveFirecrackerCustomOverride({
      assetId: asset.id,
      assetName: asset.name,
      rangeSquares: customRadiusSquares,
      soundId: soundToUse,
      durationSec: customDurationSec
    });
    setFirecrackerOverride(saved);
    useUIStore
      .getState()
      .addToast(`Petardo usará «${asset.name}» (radio ${customRadiusSquares})`, 'info', 2400);
  };

  const handleClearFirecrackerOverride = () => {
    saveFirecrackerCustomOverride(null);
    setFirecrackerOverride(null);
    useUIStore.getState().addToast('Petardo restablecido al fuego procedural', 'info', 2000);
  };

  const handlePlaceCustomEffect = async (asset: AssetItem) => {
    if (isPlacingCustom) return;
    setIsPlacingCustom(true);
    try {
      const soundToUse =
        hoveredOrSelectedAssetId === asset.id
          ? selectedSoundId
          : loadSavedSoundForCustomEffect(asset.id);
      saveSoundForCustomEffect(asset.id, soundToUse);
      setSessionCustomEffectRadiusSquares(customRadiusSquares);

      const store = useGameStore.getState();
      const ui = useUIStore.getState();
      await placeCustomImpactEffect({
        asset,
        worldX,
        worldY,
        gridSize: store.game.grid.size || 70,
        rangeSquares: customRadiusSquares,
        soundId: soundToUse,
        autoRemoveAt: computeAutoRemoveAt(customDurationSec),
        addEntity: store.addEntity,
        selectEntity: ui.selectEntity,
        setActiveSidebarTab: ui.setActiveSidebarTab,
        addToast: ui.addToast
      });
      onClose();
    } finally {
      setIsPlacingCustom(false);
    }
  };

  const handleCreatePlainZone = () => {
    const store = useGameStore.getState();
    const zoneEnt = createEffectZoneEntity({
      shape: 'circle',
      x: worldX,
      y: worldY,
      radiusSquares: roundZoneSquares(radiusSquares),
      color: '#38bdf8',
      label: zoneName.trim() || 'Zona de impacto',
      visibleToPlayers: true
    });
    store.addEntity(zoneEnt);
    const ui = useUIStore.getState();
    ui.selectEntity(zoneEnt.id);
    ui.setActiveSidebarTab('properties');
    ui.addToast(`Zona «${zoneEnt.name}» creada`, 'success', 2000);
    onClose();
  };

  const presetIcon = (id: ThrowImpactPresetId) => {
    if (id === 'sleep_smoke') return <Cloud className="w-3.5 h-3.5 text-emerald-300 shrink-0" />;
    if (id === 'firecracker') return <Flame className="w-3.5 h-3.5 text-orange-300 shrink-0" />;
    return <Link2 className="w-3.5 h-3.5 text-amber-300 shrink-0" />;
  };

  return (
    <div
      data-testid="throw-impact-bar"
      style={{
        left: `${Math.max(12, screenX)}px`,
        top: `${Math.max(12, screenY)}px`
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute -translate-x-1/2 -translate-y-full -mt-3 z-40 bg-slate-950/95 border border-amber-500/60 rounded-xl p-2 shadow-2xl backdrop-blur-sm space-y-2 text-xs text-slate-100 select-none max-w-[480px]"
    >
      <div className="flex items-center gap-1.5 flex-wrap">
        {THROW_IMPACT_PRESETS.map((pr) => {
          const isCustomFirecracker = pr.id === 'firecracker' && Boolean(firecrackerOverride);
          return (
            <div key={pr.id} className="inline-flex items-center">
              <button
                type="button"
                onClick={() => void handleSelectPreset(pr.id)}
                className={`px-2 py-1 border text-slate-100 font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  isCustomFirecracker
                    ? 'rounded-l-lg bg-orange-950/70 hover:bg-orange-900/70 border-orange-500/70'
                    : 'rounded-lg bg-slate-900 hover:bg-slate-800 border-slate-700 hover:border-amber-400/70'
                }`}
                title={
                  isCustomFirecracker
                    ? `Petardo personalizado: «${firecrackerOverride!.assetName}» (radio ${firecrackerOverride!.rangeSquares})`
                    : `${pr.name} (radio ${pr.rangeSquares} casillas${pr.suggestedStatus ? ` · ${pr.suggestedStatus}` : ''})`
                }
              >
                {presetIcon(pr.id)}
                <span>
                  {isCustomFirecracker
                    ? `${pr.name} (${firecrackerOverride!.assetName})`
                    : pr.name}
                </span>
              </button>
              {isCustomFirecracker && (
                <button
                  type="button"
                  onClick={handleClearFirecrackerOverride}
                  className="px-1.5 py-1 rounded-r-lg bg-slate-900 hover:bg-rose-900/70 border border-l-0 border-orange-500/70 text-[10px] text-orange-200 hover:text-white cursor-pointer"
                  title="Quitar efecto personalizado y volver al fuego procedural"
                >
                  Quitar
                </button>
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => {
            setShowMyEffects((v) => !v);
            setShowPlainZone(false);
          }}
          className={`px-2 py-1 rounded-lg border font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
            showMyEffects
              ? 'bg-amber-600 border-amber-400 text-white'
              : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-amber-200'
          }`}
          title="Colocar uno de tus efectos subidos (Mis Efectos) con sonido en el punto de impacto"
        >
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>Mi efecto</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setShowPlainZone((v) => !v);
            setShowMyEffects(false);
          }}
          className={`px-2 py-1 rounded-lg border font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
            showPlainZone
              ? 'bg-sky-700 border-sky-400 text-white'
              : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-sky-200'
          }`}
        >
          <Disc className="w-3.5 h-3.5 shrink-0" />
          <span>Solo marcar zona</span>
        </button>

        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer ml-auto"
          title="Cerrar"
          aria-label="Cerrar"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {showMyEffects && (
        <div
          data-testid="throw-my-effects-panel"
          className="pt-2 border-t border-slate-800 space-y-2 w-[380px] max-w-[85vw]"
        >
          {/* Radio + Sonido */}
          <div className="flex items-center gap-2 flex-wrap">
            <label className="flex items-center gap-1 text-[11px] text-slate-300 shrink-0">
              <span>Radio (casillas)</span>
              <input
                type="number"
                aria-label="Radio del efecto (casillas)"
                min={0.5}
                max={20}
                step={0.5}
                value={customRadiusSquares}
                onChange={(e) => {
                  const next = setSessionCustomEffectRadiusSquares(parseFloat(e.target.value));
                  setCustomRadiusSquares(next);
                }}
                className="w-14 bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs font-mono text-white text-center"
              />
            </label>

            <label className="flex items-center gap-1 text-[11px] text-slate-300 flex-1 min-w-[160px]">
              <Volume2 className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span>Sonido</span>
              <select
                aria-label="Sonido del efecto"
                value={selectedSoundId}
                onChange={(e) => {
                  const nextSound = e.target.value;
                  setSelectedSoundId(nextSound);
                  if (hoveredOrSelectedAssetId) {
                    saveSoundForCustomEffect(hoveredOrSelectedAssetId, nextSound);
                  }
                }}
                className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-[11px] text-white cursor-pointer"
              >
                <option value="">Sin sonido</option>
                {BUILTIN_SFX_LIST.map((s) => (
                  <option key={s.id} value={s.id}>
                    {SFX_CATEGORY_MAP[s.category]?.emoji ?? '🔊'} {s.name}
                  </option>
                ))}
                {customSfxAssets.length > 0 && (
                  <optgroup label="Sonido propio">
                    {customSfxAssets.map((a) => (
                      <option key={a.id} value={a.id}>
                        🔊 {a.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
          </div>

          {/* Duración opcional ("Se quita solo") */}
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-300 w-full">
              <Clock className="w-3.5 h-3.5 text-sky-300 shrink-0" />
              <span>Duración</span>
              <select
                aria-label="Duración del efecto"
                value={String(customDurationSec)}
                onChange={(e) => {
                  const next = saveCustomEffectDurationSec(
                    normalizeCustomEffectDurationSec(e.target.value)
                  );
                  setCustomDurationSec(next);
                }}
                className="flex-1 bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-[11px] text-white cursor-pointer"
              >
                {CUSTOM_EFFECT_DURATION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={String(opt.value)}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Buscador si hay más de 8 efectos */}
          {customEffects.length > 8 && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                aria-label="Buscar en Mis Efectos"
                placeholder="Buscar efecto…"
                value={effectSearch}
                onChange={(e) => setEffectSearch(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded pl-7 pr-2 py-1 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>
          )}

          {/* Rejilla de Mis Efectos */}
          {customEffects.length === 0 ? (
            <div className="p-3 rounded-lg bg-slate-900/70 border border-slate-800 text-center text-[11px] text-slate-400">
              No tienes efectos subidos todavía
            </div>
          ) : filteredCustomEffects.length === 0 ? (
            <div className="p-3 rounded-lg bg-slate-900/70 border border-slate-800 text-center text-[11px] text-slate-400">
              Sin coincidencias para «{effectSearch.trim()}».
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5 max-h-52 overflow-y-auto pr-0.5">
              {filteredCustomEffects.map((asset) => {
                const previewUrl = effectUrls.get(asset.id);
                const isVideo = asset.type === 'video' || (asset.mimeType || '').startsWith('video/');
                const isAssignedFirecracker = firecrackerOverride?.assetId === asset.id;
                return (
                  <div
                    key={asset.id}
                    onMouseEnter={() => {
                      setHoveredOrSelectedAssetId(asset.id);
                      setSelectedSoundId(loadSavedSoundForCustomEffect(asset.id));
                    }}
                    className={`rounded-lg bg-slate-900 border overflow-hidden flex flex-col transition-colors ${
                      isAssignedFirecracker
                        ? 'border-orange-400 ring-1 ring-orange-400/50'
                        : 'border-slate-700 hover:border-amber-400'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={isPlacingCustom}
                      onClick={() => void handlePlaceCustomEffect(asset)}
                      className="group text-left cursor-pointer disabled:opacity-50"
                      title={`Colocar «${asset.name}» aquí`}
                    >
                      <div className="w-full h-14 bg-slate-950 flex items-center justify-center overflow-hidden">
                        {previewUrl ? (
                          isVideo ? (
                            <VideoThumbnail src={previewUrl} alt={asset.name} />
                          ) : (
                            <img
                              src={previewUrl}
                              alt={asset.name}
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                            />
                          )
                        ) : (
                          <Sparkles className="w-5 h-5 text-amber-400/60" />
                        )}
                      </div>
                      <div className="px-1.5 pt-1 text-[10px] text-slate-200 truncate font-medium">
                        {asset.name}
                      </div>
                    </button>
                    <div className="px-1 py-1 mt-auto">
                      <button
                        type="button"
                        onClick={() =>
                          isAssignedFirecracker
                            ? handleClearFirecrackerOverride()
                            : handleSetAsFirecracker(asset)
                        }
                        className={`w-full py-0.5 px-1 rounded text-[9px] font-semibold cursor-pointer transition-colors truncate ${
                          isAssignedFirecracker
                            ? 'bg-orange-600 hover:bg-rose-700 text-white'
                            : 'bg-slate-800 hover:bg-orange-700/80 text-orange-200'
                        }`}
                        title={
                          isAssignedFirecracker
                            ? 'Quitar como Petardo (volver al fuego procedural)'
                            : 'Usar este efecto al pulsar Petardo'
                        }
                      >
                        {isAssignedFirecracker ? 'Quitar Petardo' : 'Usar como Petardo'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {showPlainZone && (
        <div className="flex items-center gap-1.5 pt-1.5 border-t border-slate-800">
          <input
            type="text"
            aria-label="Nombre de la zona"
            placeholder="Nombre…"
            value={zoneName}
            onChange={(e) => setZoneName(e.target.value)}
            className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-amber-400"
          />
          <label className="flex items-center gap-1 text-[11px] text-slate-300 shrink-0">
            <span>Radio</span>
            <input
              type="number"
              aria-label="Radio en casillas"
              min={0.5}
              max={20}
              step={0.5}
              value={radiusSquares}
              onChange={(e) => setRadiusSquares(roundZoneSquares(parseFloat(e.target.value)))}
              className="w-14 bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs font-mono text-white text-center"
            />
          </label>
          <button
            type="button"
            onClick={handleCreatePlainZone}
            className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold cursor-pointer shrink-0"
          >
            Crear zona
          </button>
        </div>
      )}
    </div>
  );
};
