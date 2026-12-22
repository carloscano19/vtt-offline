import React, { useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, Link2Off, ShieldAlert, Trash2, Users } from 'lucide-react';
import { useGameStore } from '../../../stores/useGameStore';
import { useUIStore } from '../../../stores/useUIStore';
import { DEFAULT_STATUS_TYPES, type EffectZoneShape, type Entity } from '../../../types/entity';
import {
  findTokensInsideEffectZone,
  formatZoneMeasure,
  normalizeDegrees,
  roundZoneSquares
} from '../../../modules/effects/effectZones';
import { resolveTokenDisplayName } from '../../../utils/tokenName';

const ZONE_COLOR_SWATCHES = [
  '#38bdf8', // azul hielo
  '#f97316', // naranja fuego
  '#a855f7', // morado arcano
  '#22c55e', // verde veneno/ácido
  '#94a3b8', // gris humo/niebla
  '#ef4444'  // rojo peligro
];

const SORTED_STATUS_TYPES = [...DEFAULT_STATUS_TYPES].sort((a, b) =>
  a.localeCompare(b, 'es', { sensitivity: 'base' })
);

interface EffectZonePropertiesPanelProps {
  zoneEntity: Entity;
}

export const EffectZonePropertiesPanel: React.FC<EffectZonePropertiesPanelProps> = ({
  zoneEntity
}) => {
  const entities = useGameStore((s) => s.game.entities);
  const gridSize = useGameStore((s) => s.game.grid.size || 70);
  const updateEntity = useGameStore((s) => s.updateEntity);
  const removeEntities = useGameStore((s) => s.removeEntities);
  const addTokenStatus = useGameStore((s) => s.addTokenStatus);
  const adjustTokenPv = useGameStore((s) => s.adjustTokenPv);
  const addToast = useUIStore((s) => s.addToast);
  const clearSelection = useUIStore((s) => s.clearSelection);

  const zone = zoneEntity.zone;

  const affectedTokens = useMemo(
    () => (zone ? findTokensInsideEffectZone(zoneEntity, entities, gridSize) : []),
    [zoneEntity, zone, entities, gridSize]
  );

  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [selectedStatus, setSelectedStatus] = useState<string>(
    zone?.suggestedStatus && SORTED_STATUS_TYPES.includes(zone.suggestedStatus as any)
      ? zone.suggestedStatus
      : 'Dormido'
  );
  const [damageInput, setDamageInput] = useState<string>('');

  // Sincronizar checkboxes al cambiar de zona o de tokens afectados
  useEffect(() => {
    setCheckedIds(affectedTokens.map((t) => t.id));
  }, [zoneEntity.id, affectedTokens.map((t) => t.id).join(',')]);

  // Preseleccionar estado sugerido si la zona trae uno (p. ej. al lanzar un cono)
  useEffect(() => {
    if (zone?.suggestedStatus && SORTED_STATUS_TYPES.includes(zone.suggestedStatus as any)) {
      setSelectedStatus(zone.suggestedStatus);
    }
  }, [zoneEntity.id, zone?.suggestedStatus]);

  if (!zone) return null;

  const attachedEffect = zone.attachedEffectId
    ? entities.find((e) => e.id === zone.attachedEffectId && e.type === 'effect')
    : undefined;

  const patchZone = (partialZone: Partial<NonNullable<Entity['zone']>>, extra?: Partial<Entity>) => {
    const nextZone = { ...zone, ...partialZone };
    const nextName =
      partialZone.label !== undefined
        ? partialZone.label.trim() || (nextZone.shape === 'cone' ? 'Zona de cono' : 'Zona de efecto')
        : zoneEntity.name;
    updateEntity(
      zoneEntity.id,
      {
        ...extra,
        name: nextName,
        zone: nextZone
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

  return (
    <div className="space-y-3">
      {/* Cabecera + medida */}
      <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-sky-300 uppercase tracking-wider">
            Zona de efecto
          </span>
          <span className="text-[11px] font-mono text-amber-300">
            {formatZoneMeasure(zone)}
          </span>
        </div>

        {/* Forma */}
        <div className="grid grid-cols-2 gap-1.5">
          {(['circle', 'cone'] as EffectZoneShape[]).map((sh) => (
            <button
              key={sh}
              type="button"
              onClick={() => patchZone({ shape: sh })}
              className={`py-1.5 px-2 rounded text-xs font-semibold border transition-colors cursor-pointer ${
                zone.shape === sh
                  ? 'bg-sky-600/80 border-sky-400 text-white'
                  : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
              }`}
            >
              {sh === 'circle' ? 'Círculo' : 'Cono'}
            </button>
          ))}
        </div>

        {/* Etiqueta / Nombre */}
        <div>
          <label className="block text-[10px] text-slate-400 mb-1">Etiqueta / Nombre</label>
          <input
            type="text"
            placeholder="Ej. Humo somnífero"
            value={zone.label ?? ''}
            onChange={(e) => patchZone({ label: e.target.value })}
            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-sky-500"
          />
        </div>

        {/* Medidas según forma */}
        {zone.shape === 'circle' ? (
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-slate-300">Radio (casillas)</span>
              <span className="font-mono text-sky-300">{zone.radiusSquares}</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="range"
                aria-label="Radio de zona en casillas"
                min={0.5}
                max={15}
                step={0.5}
                value={zone.radiusSquares}
                onChange={(e) =>
                  patchZone({ radiusSquares: roundZoneSquares(parseFloat(e.target.value)) })
                }
                className="flex-1 accent-sky-500 cursor-pointer"
              />
              <input
                type="number"
                min={0.5}
                max={30}
                step={0.5}
                value={zone.radiusSquares}
                onChange={(e) =>
                  patchZone({ radiusSquares: roundZoneSquares(parseFloat(e.target.value)) })
                }
                className="w-16 bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs font-mono text-white text-center"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <div>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="text-slate-300">Largo (casillas)</span>
                <span className="font-mono text-sky-300">{zone.lengthSquares}</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  aria-label="Largo del cono en casillas"
                  min={0.5}
                  max={15}
                  step={0.5}
                  value={zone.lengthSquares}
                  onChange={(e) =>
                    patchZone({ lengthSquares: roundZoneSquares(parseFloat(e.target.value)) })
                  }
                  className="flex-1 accent-sky-500 cursor-pointer"
                />
                <input
                  type="number"
                  min={0.5}
                  max={30}
                  step={0.5}
                  value={zone.lengthSquares}
                  onChange={(e) =>
                    patchZone({ lengthSquares: roundZoneSquares(parseFloat(e.target.value)) })
                  }
                  className="w-16 bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs font-mono text-white text-center"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Apertura (°)</label>
                <input
                  type="number"
                  aria-label="Apertura del cono en grados"
                  min={10}
                  max={360}
                  step={5}
                  value={zone.angleDeg}
                  onChange={(e) => {
                    const n = parseFloat(e.target.value);
                    if (Number.isFinite(n)) {
                      patchZone({ angleDeg: Math.max(10, Math.min(360, Math.round(n))) });
                    }
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Dirección (°)</label>
                <input
                  type="number"
                  aria-label="Dirección del cono en grados"
                  min={0}
                  max={359}
                  step={15}
                  value={Math.round(zone.directionDeg)}
                  onChange={(e) => {
                    const n = parseFloat(e.target.value);
                    if (Number.isFinite(n)) {
                      patchZone({ directionDeg: normalizeDegrees(n) });
                    }
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-white"
                />
              </div>
            </div>
          </div>
        )}

        {/* Color */}
        <div className="space-y-1">
          <span className="block text-[10px] text-slate-400">Color</span>
          <div className="flex items-center gap-1.5 flex-wrap">
            {ZONE_COLOR_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => patchZone({ color: hex })}
                className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                  zone.color.toLowerCase() === hex ? 'border-white scale-110' : 'border-slate-700'
                }`}
                style={{ backgroundColor: hex }}
                title={hex}
              />
            ))}
            <input
              type="color"
              aria-label="Color de zona"
              value={zone.color}
              onChange={(e) => patchZone({ color: e.target.value })}
              className="w-6 h-6 bg-transparent border border-slate-700 rounded cursor-pointer"
            />
          </div>
        </div>

        {/* Visible para jugadores */}
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800">
          <button
            type="button"
            onClick={() =>
              updateEntity(zoneEntity.id, { visibleToPlayers: !zoneEntity.visibleToPlayers }, true)
            }
            className={`flex-1 py-1.5 px-2.5 rounded text-xs font-semibold border flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              zoneEntity.visibleToPlayers
                ? 'bg-emerald-950/60 border-emerald-600/60 text-emerald-200 hover:bg-emerald-900/60'
                : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            {zoneEntity.visibleToPlayers ? (
              <>
                <Eye className="w-3.5 h-3.5" />
                <span>Visible para jugadores</span>
              </>
            ) : (
              <>
                <EyeOff className="w-3.5 h-3.5" />
                <span>Oculta para jugadores</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              removeEntities([zoneEntity.id]);
              clearSelection();
            }}
            className="p-1.5 rounded bg-rose-950/70 hover:bg-rose-800 border border-rose-700/60 text-rose-200 cursor-pointer"
            title="Borrar zona"
            aria-label="Borrar zona"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>

        {/* Efecto enganchado */}
        {attachedEffect && (
          <div className="flex items-center justify-between gap-2 text-[11px] bg-indigo-950/40 border border-indigo-700/50 rounded px-2 py-1.5 text-indigo-200">
            <span className="truncate">Enganchada a: {attachedEffect.name}</span>
            <button
              type="button"
              onClick={() => patchZone({ attachedEffectId: undefined })}
              className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 shrink-0 cursor-pointer"
              title="Desvincular del efecto"
            >
              <Link2Off className="w-3 h-3" />
              <span>Soltar</span>
            </button>
          </div>
        )}
      </div>

      {/* Panel «Afectados» */}
      <div className="p-2.5 rounded-lg bg-slate-950/80 border border-amber-700/40 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" />
            <span>Afectados ({affectedTokens.length})</span>
          </span>
          {affectedTokens.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setCheckedIds((prev) =>
                  prev.length === affectedTokens.length ? [] : affectedTokens.map((t) => t.id)
                )
              }
              className="text-[10px] text-sky-300 hover:text-sky-200 cursor-pointer"
            >
              {checkedIds.length === affectedTokens.length ? 'Desmarcar' : 'Marcar todos'}
            </button>
          )}
        </div>

        {affectedTokens.length === 0 ? (
          <p className="text-[11px] text-slate-400">
            No hay fichas cuyo centro caiga dentro de esta zona.
          </p>
        ) : (
          <>
            <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
              {affectedTokens.map((tok) => {
                const checked = checkedIds.includes(tok.id);
                const label = resolveTokenDisplayName(tok.name);
                return (
                  <label
                    key={tok.id}
                    className={`flex items-center justify-between gap-2 px-2 py-1 rounded border text-xs cursor-pointer ${
                      checked
                        ? 'bg-amber-950/35 border-amber-600/50 text-white'
                        : 'bg-slate-900/60 border-slate-800 text-slate-400'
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

            {/* Aplicar estado */}
            <div className="flex items-center gap-1.5 pt-1 border-t border-slate-800">
              <select
                aria-label="Estado a aplicar a afectados"
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100"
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

            {/* Aplicar daño */}
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                aria-label="Daño a aplicar a afectados"
                min={1}
                placeholder="Daño (PV)"
                value={damageInput}
                onChange={(e) => setDamageInput(e.target.value)}
                className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-white"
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
    </div>
  );
};
