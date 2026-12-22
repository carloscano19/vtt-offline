import React, { useState } from 'react';
import { Cloud, Disc, Flame, Link2, X } from 'lucide-react';
import { useGameStore } from '../../../stores/useGameStore';
import { useUIStore } from '../../../stores/useUIStore';
import { createEffectZoneEntity, roundZoneSquares } from '../../../modules/effects/effectZones';
import {
  createEntityFromThrowImpactPreset,
  THROW_IMPACT_PRESETS,
  type ThrowImpactPresetId
} from '../../../modules/effects/effectAttackEvents';

interface ThrowImpactBarProps {
  worldX: number;
  worldY: number;
  screenX: number;
  screenY: number;
  onClose: () => void;
}

/**
 * Mini barra flotante junto al punto de impacto de «Lanzamiento».
 * Permite elegir qué había dentro («Humo somnífero», «Petardo», «Cepo de cuerda»)
 * o «Solo marcar zona» (círculo con radio y nombre editables).
 */
export const ThrowImpactBar: React.FC<ThrowImpactBarProps> = ({
  worldX,
  worldY,
  screenX,
  screenY,
  onClose
}) => {
  const [showPlainZone, setShowPlainZone] = useState(false);
  const [radiusSquares, setRadiusSquares] = useState<number>(2);
  const [zoneName, setZoneName] = useState<string>('Zona de impacto');

  const handleSelectPreset = (presetId: ThrowImpactPresetId) => {
    const store = useGameStore.getState();
    const gridSize = store.game.grid.size || 70;
    const entity = createEntityFromThrowImpactPreset(presetId, worldX, worldY, gridSize);
    store.addEntity(entity);
    const ui = useUIStore.getState();
    ui.selectEntity(entity.id);
    ui.setActiveSidebarTab('properties');
    ui.addToast(`«${entity.name}» colocado en el punto de impacto`, 'success', 2200);
    onClose();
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
      className="absolute -translate-x-1/2 -translate-y-full -mt-3 z-40 bg-slate-950/95 border border-amber-500/60 rounded-xl p-2 shadow-2xl backdrop-blur-sm space-y-2 text-xs text-slate-100 select-none max-w-[440px]"
    >
      <div className="flex items-center gap-1.5 flex-wrap">
        {THROW_IMPACT_PRESETS.map((pr) => (
          <button
            key={pr.id}
            type="button"
            onClick={() => handleSelectPreset(pr.id)}
            className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 hover:border-amber-400/70 text-slate-100 font-semibold flex items-center gap-1 cursor-pointer transition-colors"
            title={`${pr.name} (radio ${pr.rangeSquares} casillas${pr.suggestedStatus ? ` · ${pr.suggestedStatus}` : ''})`}
          >
            {presetIcon(pr.id)}
            <span>{pr.name}</span>
          </button>
        ))}

        <button
          type="button"
          onClick={() => setShowPlainZone((v) => !v)}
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
