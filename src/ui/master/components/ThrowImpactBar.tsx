import React, { useState } from 'react';
import { Disc, X } from 'lucide-react';
import { useGameStore } from '../../../stores/useGameStore';
import { useUIStore } from '../../../stores/useUIStore';
import { createEffectZoneEntity, roundZoneSquares } from '../../../modules/effects/effectZones';

interface ThrowImpactBarProps {
  worldX: number;
  worldY: number;
  screenX: number;
  screenY: number;
  onClose: () => void;
}

/**
 * Mini barra flotante junto al punto de impacto de «Lanzamiento».
 * Permite crear una zona de efecto circular (radio editable, nombre editable) o cerrar.
 * No crea ningún efecto automáticamente.
 */
export const ThrowImpactBar: React.FC<ThrowImpactBarProps> = ({
  worldX,
  worldY,
  screenX,
  screenY,
  onClose
}) => {
  const [radiusSquares, setRadiusSquares] = useState<number>(2);
  const [zoneName, setZoneName] = useState<string>('Zona de impacto');

  const handleCreateZone = () => {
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

  return (
    <div
      data-testid="throw-impact-bar"
      style={{
        left: `${Math.max(12, screenX)}px`,
        top: `${Math.max(12, screenY)}px`
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute -translate-x-1/2 -translate-y-full -mt-3 z-40 bg-slate-950/95 border border-amber-500/60 rounded-xl p-2 shadow-2xl backdrop-blur-sm flex items-center gap-2 text-xs text-slate-100 select-none"
    >
      <input
        type="text"
        aria-label="Nombre de la zona"
        placeholder="Nombre…"
        value={zoneName}
        onChange={(e) => setZoneName(e.target.value)}
        className="w-32 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-amber-400"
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
        onClick={handleCreateZone}
        className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold flex items-center gap-1 cursor-pointer shrink-0"
      >
        <Disc className="w-3.5 h-3.5" />
        <span>Crear zona aquí</span>
      </button>
      <button
        type="button"
        onClick={onClose}
        className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
        title="Cerrar"
        aria-label="Cerrar"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
