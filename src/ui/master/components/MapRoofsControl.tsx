import React, { useState } from 'react';
import { Eye, EyeOff, Home, X } from 'lucide-react';
import { useGameStore } from '../../../stores/useGameStore';
import {
  hasPlayerTokenInsideRoof,
  hasPlayerVisionInsideRoof
} from '../../../pixi/layers/RoofsLayer';

/**
 * Botón flotante para el máster cuando el mapa activo trae "roofs" (.dd2vtt con tejados).
 * Permite mostrar u ocultar cada tejado a mano (sincronizado automáticamente con las pantallas de jugadores).
 * Si ningún mapa en el tablero tiene tejados, no renderiza nada.
 */
export const MapRoofsControl: React.FC = () => {
  const entities = useGameStore((s) => s.game.entities);
  const gridSize = useGameStore((s) => s.game.grid.size);
  const updateEntity = useGameStore((s) => s.updateEntity);
  const [open, setOpen] = useState(false);

  const mapsWithRoofs = entities.filter(
    (e) => e.type === 'map' && Array.isArray(e.mapData?.roofs) && e.mapData!.roofs!.length > 0
  );

  if (mapsWithRoofs.length === 0) return null;

  const totalRoofs = mapsWithRoofs.reduce(
    (acc, m) => acc + (m.mapData?.roofs?.length || 0),
    0
  );

  const toggleRoofManual = (mapId: string, roofId: string) => {
    const mapEnt = mapsWithRoofs.find((m) => m.id === mapId);
    if (!mapEnt?.mapData?.roofs) return;
    const nextRoofs = mapEnt.mapData.roofs.map((r) =>
      r.id === roofId ? { ...r, manualHidden: !r.manualHidden } : r
    );
    updateEntity(mapId, {
      mapData: {
        ...mapEnt.mapData,
        roofs: nextRoofs
      }
    });
  };

  return (
    <div className="absolute top-3 left-3 z-25 pointer-events-auto select-none">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title="Mostrar u ocultar tejados del mapa manualmente"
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
          className="mt-1.5 w-64 rounded-xl bg-slate-950/95 border border-slate-700 shadow-2xl p-2.5 space-y-2 text-xs text-slate-100"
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

          <div className="space-y-1 max-h-60 overflow-y-auto pr-0.5">
            {mapsWithRoofs.map((mapEnt) =>
              mapEnt.mapData!.roofs!.map((roof, idx) => {
                const insideByPj = hasPlayerTokenInsideRoof(mapEnt, roof, entities);
                const seenByPj =
                  !insideByPj && hasPlayerVisionInsideRoof(mapEnt, roof, entities, undefined, gridSize);
                const autoHiddenByPj = insideByPj || seenByPj;
                const isHidden = Boolean(roof.manualHidden) || autoHiddenByPj;
                return (
                  <div
                    key={`${mapEnt.id}:${roof.id}`}
                    className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border ${
                      isHidden
                        ? 'bg-slate-900/50 border-slate-800/80 text-slate-400'
                        : 'bg-slate-900 border-slate-700 text-slate-100'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold truncate">
                        {roof.name || `Tejado ${idx + 1}`}
                      </div>
                      {autoHiddenByPj && !roof.manualHidden && (
                        <div className="text-[9px] text-emerald-400">
                          {insideByPj
                            ? 'Oculto automáticamente (PJ dentro)'
                            : 'Oculto automáticamente (visto por PJ)'}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleRoofManual(mapEnt.id, roof.id)}
                      aria-pressed={!roof.manualHidden}
                      title={
                        roof.manualHidden
                          ? 'Mostrar tejado (salvo si entra un PJ)'
                          : 'Ocultar tejado manualmente'
                      }
                      className={`p-1 rounded cursor-pointer shrink-0 transition-colors ${
                        roof.manualHidden
                          ? 'bg-slate-800 text-slate-500 hover:text-white'
                          : 'bg-violet-600/35 text-violet-200 hover:bg-violet-600/55'
                      }`}
                    >
                      {roof.manualHidden ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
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
