import React, { useEffect, useMemo, useState } from 'react';
import { Home, X } from 'lucide-react';
import { useGameStore } from '../../../stores/useGameStore';
import { useUIStore, type MasterRoofViewMode } from '../../../stores/useUIStore';
import {
  hasPlayerTokenInsideRoof,
  hasPlayerVisionInsideRoof,
  normalizeRoofPlayerVisibility,
  resolveEffectiveRoofPlayerMode
} from '../../../pixi/layers/RoofsLayer';
import { visionManager } from '../../../modules/vision/visionManager';
import type { PlayerRoofsMode } from '../../../types/game';
import type { RoofPlayerVisibilityMode } from '../../../types/entity';

const PLAYER_ROOFS_GLOBAL_OPTIONS: ReadonlyArray<{
  value: PlayerRoofsMode;
  label: string;
  hint: string;
}> = [
  { value: 'auto', label: 'Automático', hint: 'Se ocultan al entrar o ver el interior' },
  { value: 'hide_all', label: 'Ocultar todos', hint: 'Los jugadores ven el interior de todas las casas' },
  { value: 'show_all', label: 'Mostrar siempre', hint: 'Nunca se quitan para los jugadores' }
];

const INDIVIDUAL_ROOF_OPTIONS: ReadonlyArray<{
  value: 'global' | 'revealed_always' | 'revealed_fog' | 'always_covered';
  label: string;
  description: string;
}> = [
  {
    value: 'global',
    label: 'Según el global',
    description: 'Sigue el ajuste global elegido arriba.'
  },
  {
    value: 'revealed_always',
    label: 'Quitado – interior siempre visible',
    description: 'Sin tejado y sin niebla dentro: los jugadores ven siempre el interior con luz normal.'
  },
  {
    value: 'revealed_fog',
    label: 'Quitado – interior al entrar o mirar',
    description: 'Sin tejado, pero el interior sigue la niebla normal hasta que un PJ entra o mira.'
  },
  {
    value: 'always_covered',
    label: 'Siempre tapado',
    description: 'El tejado nunca se quita para los jugadores aunque entren o miren dentro.'
  }
];

const INDIVIDUAL_ROOF_DESC_MAP = new Map(
  INDIVIDUAL_ROOF_OPTIONS.map((opt) => [opt.value, opt.description])
);

const MASTER_ROOF_MODE_OPTIONS: ReadonlyArray<{
  value: MasterRoofViewMode;
  label: string;
  hint: string;
}> = [
  { value: 'transparent', label: 'Transparente', hint: '35 % (por defecto)' },
  { value: 'opaque', label: 'Opaco', hint: 'Como jugadores' },
  { value: 'hidden', label: 'Ocultos', hint: 'Solo en tu pantalla' }
];

const MASTER_ROOF_MODE_TOAST_LABELS: Record<MasterRoofViewMode, string> = {
  transparent: 'Tejados en vista máster: Transparentes (35 %)',
  opaque: 'Tejados en vista máster: Opacos (como jugadores)',
  hidden: 'Tejados en vista máster: Ocultos (solo en tu pantalla)'
};

/**
 * Botón flotante para el máster cuando el mapa activo trae "roofs" (.dd2vtt con tejados).
 * - Incluye el interruptor LOCAL "Ver a través de tejados" (Transparente / Opaco / Ocultos, atajo Shift+T),
 *   que solo afecta a la pantalla del máster y nunca se sincroniza con TV ni remotos.
 * - Mantiene el botón manual de mostrar/ocultar cada tejado para todos los jugadores.
 * Si ningún mapa en el tablero tiene tejados, no renderiza nada.
 */
export const MapRoofsControl: React.FC = () => {
  const entities = useGameStore((s) => s.game.entities);
  const gridSize = useGameStore((s) => s.game.grid.size);
  const playerRoofsMode = useGameStore((s) => s.game.playerRoofsMode ?? 'auto');
  const setPlayerRoofsMode = useGameStore((s) => s.setPlayerRoofsMode);
  const setRoofPlayerVisibility = useGameStore((s) => s.setRoofPlayerVisibility);
  const masterRoofViewMode = useUIStore((s) => s.masterRoofViewMode);
  const setMasterRoofViewMode = useUIStore((s) => s.setMasterRoofViewMode);
  const cycleMasterRoofViewMode = useUIStore((s) => s.cycleMasterRoofViewMode);
  const addToast = useUIStore((s) => s.addToast);
  const [open, setOpen] = useState(false);

  const mapsWithRoofs = useMemo(
    () =>
      entities.filter(
        (e) => e.type === 'map' && Array.isArray(e.mapData?.roofs) && e.mapData!.roofs!.length > 0
      ),
    [entities]
  );

  // Atajo de teclado local del máster: Shift+T cicla Transparente -> Opaco -> Ocultos
  useEffect(() => {
    if (mapsWithRoofs.length === 0) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key !== 't' && e.key !== 'T') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      const next = cycleMasterRoofViewMode();
      addToast(MASTER_ROOF_MODE_TOAST_LABELS[next], 'info', 2200);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mapsWithRoofs.length, cycleMasterRoofViewMode, addToast]);

  // Calcular polígonos de visión una sola vez cuando el panel está abierto (evita N recálculos con muchos tejados)
  const visibilities = useMemo(() => {
    if (!open || mapsWithRoofs.length === 0) return undefined;
    return visionManager.getTokensVisibility(entities, gridSize);
  }, [open, mapsWithRoofs.length, entities, gridSize]);

  if (mapsWithRoofs.length === 0) return null;

  const totalRoofs = mapsWithRoofs.reduce(
    (acc, m) => acc + (m.mapData?.roofs?.length || 0),
    0
  );

  return (
    <div className="absolute top-3 left-3 z-25 pointer-events-auto select-none">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title="Mostrar u ocultar tejados del mapa manualmente (Shift+T cambia vista local del máster)"
        className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 shadow-lg cursor-pointer transition-colors ${
          open
            ? 'bg-violet-600 border-violet-400 text-white'
            : 'bg-slate-900/92 hover:bg-slate-800 border-slate-700 text-violet-200'
        }`}
      >
        <Home className="w-3.5 h-3.5 shrink-0" />
        <span>Tejados ({totalRoofs})</span>
      </button>

      {open && (
        <div
          role="region"
          aria-label="Control de tejados del mapa"
          className="mt-1.5 w-72 rounded-xl bg-slate-950/95 border border-slate-700 shadow-2xl p-2.5 space-y-2.5 text-xs text-slate-100"
        >
          <div className="flex items-center justify-between pb-1 border-b border-slate-800">
            <span className="font-bold text-violet-300 flex items-center gap-1.5">
              <Home className="w-3.5 h-3.5" />
              Tejados del mapa
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Cerrar panel de tejados"
              className="p-0.5 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Interruptor LOCAL del máster: Ver a través de tejados */}
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-200">
                Ver a través de tejados
              </span>
              <span
                className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300"
                title="Atajo de teclado para alternar"
              >
                Shift+T
              </span>
            </div>
            <div
              role="radiogroup"
              aria-label="Ver a través de tejados"
              className="grid grid-cols-3 gap-1"
            >
              {MASTER_ROOF_MODE_OPTIONS.map((opt) => {
                const active = masterRoofViewMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    title={opt.hint}
                    onClick={() => setMasterRoofViewMode(opt.value)}
                    className={`px-1.5 py-1 rounded-md border text-[10px] font-semibold cursor-pointer transition-colors ${
                      active
                        ? 'bg-violet-600/85 border-violet-400 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[9px] text-slate-400 leading-tight">
              Solo en tu pantalla (TV y remotos siguen opacos).
            </p>
          </div>

          {/* Control GLOBAL sincronizado: Tejados para jugadores */}
          <div className="rounded-lg bg-slate-900/80 border border-slate-800 p-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-amber-200">
                Tejados para jugadores
              </span>
              <span className="text-[9px] text-slate-400">TV y remotos</span>
            </div>
            <div
              role="radiogroup"
              aria-label="Tejados para jugadores"
              className="grid grid-cols-3 gap-1"
            >
              {PLAYER_ROOFS_GLOBAL_OPTIONS.map((opt) => {
                const active = playerRoofsMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    title={opt.hint}
                    onClick={() => setPlayerRoofsMode(opt.value)}
                    className={`px-1 py-1 rounded-md border text-[10px] font-semibold cursor-pointer transition-colors leading-tight ${
                      active
                        ? 'bg-amber-600/85 border-amber-400 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
            {mapsWithRoofs.map((mapEnt) =>
              mapEnt.mapData!.roofs!.map((roof, idx) => {
                const indivMode = normalizeRoofPlayerVisibility(roof);
                const effectiveMode = resolveEffectiveRoofPlayerMode(roof, playerRoofsMode);
                const insideByPj =
                  effectiveMode === 'auto' && hasPlayerTokenInsideRoof(mapEnt, roof, entities);
                const seenByPj =
                  effectiveMode === 'auto' &&
                  !insideByPj &&
                  hasPlayerVisionInsideRoof(mapEnt, roof, entities, visibilities, gridSize);
                const isHidden =
                  effectiveMode === 'revealed_always' ||
                  effectiveMode === 'revealed_fog' ||
                  (effectiveMode === 'auto' && (insideByPj || seenByPj));
                const helperText =
                  indivMode === 'global'
                    ? playerRoofsMode === 'hide_all'
                      ? 'Global: sin tejado; el interior sigue la niebla normal.'
                      : playerRoofsMode === 'show_all'
                        ? 'Global: el tejado permanece siempre tapado.'
                        : 'Global: se quita automáticamente si un PJ entra o ve el interior.'
                    : INDIVIDUAL_ROOF_DESC_MAP.get(indivMode) || '';
                return (
                  <div
                    key={`${mapEnt.id}:${roof.id}`}
                    className={`space-y-1 px-2 py-1.5 rounded-lg border ${
                      isHidden
                        ? 'bg-slate-900/50 border-slate-800/80 text-slate-300'
                        : 'bg-slate-900 border-slate-700 text-slate-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[11px] font-semibold truncate">
                        {roof.name || `Tejado ${idx + 1}`}
                      </div>
                      <span className="text-[9px] font-mono shrink-0 text-slate-400">
                        {effectiveMode === 'revealed_always'
                          ? 'Sin tejado ni niebla'
                          : effectiveMode === 'revealed_fog'
                            ? 'Sin tejado (con niebla)'
                            : effectiveMode === 'always_covered'
                              ? 'Tapado'
                              : insideByPj
                                ? 'PJ dentro'
                                : seenByPj
                                  ? 'Visto por PJ'
                                  : 'Auto'}
                      </span>
                    </div>
                    <select
                      aria-label={`Visibilidad de ${roof.name || `Tejado ${idx + 1}`}`}
                      value={indivMode}
                      onChange={(e) =>
                        setRoofPlayerVisibility(
                          mapEnt.id,
                          roof.id,
                          e.target.value as RoofPlayerVisibilityMode
                        )
                      }
                      className="w-full bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-[10px] text-slate-200 focus:outline-none focus:border-violet-500 cursor-pointer"
                    >
                      {INDIVIDUAL_ROOF_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <p className="text-[9px] text-slate-400 leading-snug">{helperText}</p>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
