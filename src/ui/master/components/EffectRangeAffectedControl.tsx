import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ShieldAlert, Users } from 'lucide-react';
import { useGameStore } from '../../../stores/useGameStore';
import { useUIStore } from '../../../stores/useUIStore';
import { DEFAULT_STATUS_TYPES, type Entity } from '../../../types/entity';
import {
  computeEffectScaleForZoneRadius,
  computeZoneRadiusFromEffectScale,
  FEET_PER_SQUARE,
  findTokensInsideEffectRange,
  formatSquaresEs,
  getEffectRangeSquares,
  getSuggestedStatusForEffectPreset,
  roundZoneSquares
} from '../../../modules/effects/effectZones';
import { measureEffectVisibleRadiusPx } from '../../../modules/effects/effectVisibleBounds';
import { resolveTokenDisplayName } from '../../../utils/tokenName';

const SORTED_STATUS_TYPES = [...DEFAULT_STATUS_TYPES].sort((a, b) =>
  a.localeCompare(b, 'es', { sensitivity: 'base' })
);

interface EffectRangeAffectedControlProps {
  effectEntity: Entity;
}

/**
 * Control directo de «Alcance (casillas)» y panel «Afectados» dentro de las propiedades
 * de cualquier efecto (niebla, fuego, humo…), sin crear ninguna entidad zona aparte.
 */
export const EffectRangeAffectedControl: React.FC<EffectRangeAffectedControlProps> = ({
  effectEntity
}) => {
  const entities = useGameStore((s) => s.game.entities);
  const gridSize = useGameStore((s) => s.game.grid.size || 70);
  const updateEntity = useGameStore((s) => s.updateEntity);
  const addTokenStatus = useGameStore((s) => s.addTokenStatus);
  const adjustTokenPv = useGameStore((s) => s.adjustTokenPv);
  const addToast = useUIStore((s) => s.addToast);

  const effect = effectEntity.effect;
  const currentRange = useMemo(
    () => getEffectRangeSquares(effectEntity, gridSize),
    [effectEntity, gridSize]
  );

  const affectedTokens = useMemo(
    () => findTokensInsideEffectRange(effectEntity, entities, gridSize),
    [effectEntity, entities, gridSize]
  );

  const [affectedOpen, setAffectedOpen] = useState(() => Boolean(effect?.rangeSquares));
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [selectedStatus, setSelectedStatus] = useState<string>(() =>
    effect?.suggestedStatus || getSuggestedStatusForEffectPreset(effect?.preset)
  );
  const [damageInput, setDamageInput] = useState('');

  useEffect(() => {
    setCheckedIds(affectedTokens.map((t) => t.id));
  }, [effectEntity.id, affectedTokens.map((t) => t.id).join(',')]);

  useEffect(() => {
    setSelectedStatus(effect?.suggestedStatus || getSuggestedStatusForEffectPreset(effect?.preset));
    if (effect?.rangeSquares) {
      setAffectedOpen(true);
    }
  }, [effectEntity.id, effect?.preset, effect?.suggestedStatus, effect?.rangeSquares]);

  // Medición en segundo plano del radio visible real en efectos importados (sin bloquear la UI)
  useEffect(() => {
    const assetId = effectEntity.assetId;
    if (!assetId || !effect || effect.visualBaseRadiusPx) return;
    let cancelled = false;
    void measureEffectVisibleRadiusPx(assetId).then((measuredRadius) => {
      if (cancelled || !measuredRadius || measuredRadius <= 0) return;
      const store = useGameStore.getState();
      const latest = store.game.entities.find((e) => e.id === effectEntity.id);
      if (!latest || latest.type !== 'effect' || !latest.effect) return;
      const gSize = store.game.grid.size || gridSize || 70;
      const enriched = {
        ...latest,
        effect: { ...latest.effect, visualBaseRadiusPx: measuredRadius }
      };
      if (latest.effect.rangeSquares && latest.effect.rangeSquares > 0) {
        const nextScale = computeEffectScaleForZoneRadius(enriched, latest.effect.rangeSquares, gSize);
        store.updateEntity(
          latest.id,
          {
            scaleX: nextScale,
            scaleY: nextScale,
            effect: enriched.effect
          },
          false
        );
      } else {
        const nextRange = computeZoneRadiusFromEffectScale(enriched, gSize);
        store.updateEntity(
          latest.id,
          {
            effect: { ...enriched.effect, rangeSquares: nextRange }
          },
          false
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [effectEntity.id, effectEntity.assetId, effect?.visualBaseRadiusPx, gridSize]);

  if (!effect) return null;

  const handleRangeChange = (rawVal: number) => {
    const nextRange = roundZoneSquares(rawVal);
    const nextScale = computeEffectScaleForZoneRadius(effectEntity, nextRange, gridSize);
    updateEntity(
      effectEntity.id,
      {
        scaleX: nextScale,
        scaleY: nextScale,
        effect: {
          ...effect,
          rangeSquares: nextRange
        }
      },
      true
    );
  };

  const toggleChecked = (id: string) => {
    setCheckedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleApplyStatus = () => {
    const targets = affectedTokens.filter((t) => checkedIds.includes(t.id));
    if (targets.length === 0) return;
    for (const tok of targets) {
      addTokenStatus(tok.id, {
        type: selectedStatus,
        turnsRemaining: null,
        visibleToPlayers: true
      });
    }
    addToast(
      `Estado «${selectedStatus}» aplicado a ${targets.length} ficha${targets.length === 1 ? '' : 's'}`,
      'success',
      2200
    );
  };

  const handleApplyDamage = () => {
    const dmg = parseInt(damageInput, 10);
    if (!Number.isFinite(dmg) || dmg <= 0) return;
    const targets = affectedTokens.filter((t) => checkedIds.includes(t.id));
    if (targets.length === 0) return;
    for (const tok of targets) {
      if (tok.dtp) {
        adjustTokenPv(tok.id, -dmg);
      } else if (tok.hp) {
        updateEntity(
          tok.id,
          { hp: { ...tok.hp, current: Math.max(0, tok.hp.current - dmg) } },
          true
        );
      } else {
        adjustTokenPv(tok.id, -dmg);
      }
    }
    addToast(
      `−${dmg} PV aplicado a ${targets.length} ficha${targets.length === 1 ? '' : 's'}`,
      'info',
      2200
    );
    setDamageInput('');
  };

  const feet = Math.round(currentRange * FEET_PER_SQUARE);

  return (
    <div className="space-y-2 p-2 rounded-lg bg-slate-900/75 border border-slate-700/80">
      {/* Campo Alcance (casillas) */}
      <div>
        <div className="flex items-center justify-between text-[11px] mb-1">
          <span className="text-slate-300 font-semibold">Alcance (casillas)</span>
          <span className="font-mono text-amber-300">
            Radio {formatSquaresEs(currentRange)} · {feet} pies
          </span>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="range"
            aria-label="Alcance del efecto en casillas"
            min={0.5}
            max={15}
            step={0.5}
            value={currentRange}
            onChange={(e) => handleRangeChange(parseFloat(e.target.value))}
            className="flex-1 accent-amber-500 cursor-pointer"
          />
          <input
            type="number"
            aria-label="Alcance numérico en casillas"
            min={0.5}
            max={30}
            step={0.5}
            value={currentRange}
            onChange={(e) => handleRangeChange(parseFloat(e.target.value))}
            className="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-xs font-mono text-white text-center"
          />
        </div>
      </div>

      {/* Botón desplegable «Afectados» */}
      <button
        type="button"
        onClick={() => setAffectedOpen((v) => !v)}
        className="w-full py-1.5 px-2 rounded bg-amber-950/50 hover:bg-amber-900/50 border border-amber-600/50 text-amber-200 text-xs font-semibold flex items-center justify-between cursor-pointer transition-colors"
      >
        <span className="flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-amber-300" />
          <span>Afectados ({affectedTokens.length})</span>
        </span>
        {affectedOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
      </button>

      {affectedOpen && (
        <div className="space-y-2 pt-1 border-t border-slate-800">
          {affectedTokens.length === 0 ? (
            <p className="text-[11px] text-slate-400">
              No hay fichas dentro del alcance ({formatSquaresEs(currentRange)} casillas).
            </p>
          ) : (
            <>
              <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
                {affectedTokens.map((tok) => {
                  const checked = checkedIds.includes(tok.id);
                  const label = resolveTokenDisplayName(tok.name);
                  return (
                    <label
                      key={tok.id}
                      className={`flex items-center justify-between gap-2 px-2 py-1 rounded border text-xs cursor-pointer ${
                        checked
                          ? 'bg-amber-950/35 border-amber-600/50 text-white'
                          : 'bg-slate-950/60 border-slate-800 text-slate-400'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleChecked(tok.id)}
                          className="accent-amber-500 cursor-pointer"
                        />
                        <span className="truncate font-medium">{label}</span>
                      </span>
                      {tok.dtp && (
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          PV {tok.dtp.pvCurrent}/{tok.dtp.pvMax}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Estado a aplicar a afectados del efecto"
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value)}
                  className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100"
                >
                  {SORTED_STATUS_TYPES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={checkedIds.length === 0}
                  onClick={handleApplyStatus}
                  className="px-2.5 py-1 rounded bg-violet-700 hover:bg-violet-600 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Estado</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  aria-label="Daño a aplicar a afectados del efecto"
                  min={1}
                  placeholder="Daño (PV)"
                  value={damageInput}
                  onChange={(e) => setDamageInput(e.target.value)}
                  className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-white"
                />
                <button
                  type="button"
                  disabled={checkedIds.length === 0 || !damageInput || parseInt(damageInput, 10) <= 0}
                  onClick={handleApplyDamage}
                  className="px-2.5 py-1 rounded bg-rose-700 hover:bg-rose-600 disabled:opacity-40 text-white text-xs font-semibold shrink-0 cursor-pointer"
                >
                  Aplicar daño
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
