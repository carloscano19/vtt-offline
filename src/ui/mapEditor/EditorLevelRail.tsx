import React, { useState } from 'react';
import {
  Armchair,
  BrickWall,
  FolderOpen,
  Home,
  Layers,
  MousePointer2,
  Paintbrush,
  Route,
  Sun,
  Trees
} from 'lucide-react';
import type { EditorLevelId } from '../../types/mapEditor';
import { EDITOR_LEVELS, EditorLevelDefinition } from '../../modules/mapEditor/editorLevels';

export interface EditorLevelRailProps {
  activeLevel: EditorLevelId;
  onSelectLevel: (level: EditorLevelId) => void;
  universalSelectActive?: boolean;
  onActivateUniversalSelect?: () => void;
  roofModeActive?: boolean;
  onActivateRoofLayer?: () => void;
  advancedLibraryOpen: boolean;
  onToggleAdvancedLibrary: () => void;
  indexedAssetCount: number;
  hasPermissionWarning?: boolean;
}

const LEVEL_ICONS: Record<EditorLevelId, React.ComponentType<{ className?: string }>> = {
  1: Paintbrush,
  2: Trees,
  3: Layers,
  4: BrickWall,
  5: Armchair,
  6: Route,
  7: Sun
};

const LEVEL_ACTIVE_STYLES: Record<EditorLevelId, string> = {
  1: 'bg-sky-600/35 border-sky-400 text-white shadow-md ring-1 ring-sky-400/50',
  2: 'bg-emerald-600/35 border-emerald-400 text-white shadow-md ring-1 ring-emerald-400/50',
  3: 'bg-indigo-600/35 border-indigo-400 text-white shadow-md ring-1 ring-indigo-400/50',
  4: 'bg-rose-600/35 border-rose-400 text-white shadow-md ring-1 ring-rose-400/50',
  5: 'bg-amber-600/35 border-amber-400 text-white shadow-md ring-1 ring-amber-400/50',
  6: 'bg-cyan-600/35 border-cyan-400 text-white shadow-md ring-1 ring-cyan-400/50',
  7: 'bg-yellow-600/30 border-yellow-400 text-yellow-100 shadow-md ring-1 ring-yellow-400/40'
};

export const EditorLevelRail: React.FC<EditorLevelRailProps> = ({
  activeLevel,
  onSelectLevel,
  universalSelectActive = false,
  onActivateUniversalSelect,
  roofModeActive = false,
  onActivateRoofLayer,
  advancedLibraryOpen,
  onToggleAdvancedLibrary,
  indexedAssetCount,
  hasPermissionWarning = false
}) => {
  const [hoveredLevel, setHoveredLevel] = useState<EditorLevelDefinition | null>(null);

  return (
    <nav
      aria-label="Niveles del editor de mapas"
      style={{ overflowX: 'clip', overscrollBehavior: 'none', touchAction: 'pan-y' }}
      className="w-[78px] h-full bg-slate-950 border-r border-slate-800 flex flex-col justify-between py-2 px-1.5 shrink-0 select-none relative z-20"
    >
      {/* Herramienta Seleccionar universal (V) + 7 Niveles ordenados de abajo arriba (atajos 1–7) */}
      <div className="flex flex-col gap-1 overflow-y-auto overflow-x-hidden">
        {onActivateUniversalSelect && (
          <button
            type="button"
            onClick={onActivateUniversalSelect}
            title="Seleccionar universal (tecla V) — Haz clic en cualquier elemento para seleccionarlo, moverlo o borrarlo con Supr"
            aria-pressed={universalSelectActive}
            aria-label="Seleccionar universal (tecla V)"
            className={`relative w-full py-2 px-1 mb-0.5 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
              universalSelectActive
                ? 'bg-amber-500/35 border-amber-400 text-white shadow-md ring-1 ring-amber-400/50'
                : 'bg-slate-900/80 border-slate-800/90 text-slate-300 hover:text-white hover:border-slate-600 hover:bg-slate-800/80'
            }`}
          >
            <span
              className={`absolute top-1 left-1 text-[9px] font-bold font-mono leading-none px-1 py-0.5 rounded ${
                universalSelectActive ? 'bg-white/25 text-white' : 'bg-slate-950/90 text-amber-400'
              }`}
            >
              V
            </span>
            <MousePointer2 className="w-4 h-4 shrink-0 mt-1" />
            <span className="text-[10px] font-semibold leading-tight text-center truncate w-full">
              Seleccionar
            </span>
          </button>
        )}

        {EDITOR_LEVELS.map((lvl) => {
          const Icon = LEVEL_ICONS[lvl.id];
          const isActive = !roofModeActive && !universalSelectActive && activeLevel === lvl.id;
          return (
            <button
              key={lvl.id}
              type="button"
              onClick={() => onSelectLevel(lvl.id)}
              onMouseEnter={() => setHoveredLevel(lvl)}
              onMouseLeave={() => setHoveredLevel((curr) => (curr?.id === lvl.id ? null : curr))}
              title={`${lvl.title} (tecla ${lvl.id}) — ${lvl.helpLine}`}
              aria-current={isActive ? 'step' : undefined}
              aria-label={`Nivel ${lvl.id}: ${lvl.title}`}
              className={`relative w-full py-2 px-1 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                isActive
                  ? LEVEL_ACTIVE_STYLES[lvl.id]
                  : lvl.comingSoon
                  ? 'bg-slate-900/40 border-slate-800/70 text-slate-500 hover:text-slate-300 hover:border-slate-700'
                  : 'bg-slate-900/75 border-slate-800/90 text-slate-400 hover:text-white hover:border-slate-600 hover:bg-slate-800/80'
              }`}
            >
              {/* Número de nivel (atajo 1–7) */}
              <span
                className={`absolute top-1 left-1 text-[9px] font-bold font-mono leading-none px-1 py-0.5 rounded ${
                  isActive ? 'bg-white/20 text-white' : 'bg-slate-950/90 text-slate-500'
                }`}
              >
                {lvl.id}
              </span>

              <Icon className="w-5 h-5 shrink-0 mt-1" />
              <span className="text-[10px] font-semibold leading-[1.1] text-center break-words w-full">
                {lvl.shortName}
              </span>
            </button>
          );
        })}

        {/* Capa dedicada Tejados (por encima de paredes y objetos, con contorno ocultable) */}
        {onActivateRoofLayer && (
          <button
            type="button"
            onClick={onActivateRoofLayer}
            title="Capa Tejados — Coloca tejados u objetos de cubierta con contorno ocultable"
            aria-pressed={roofModeActive}
            aria-label="Capa Tejados"
            className={`relative w-full py-2 px-1 mt-0.5 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
              roofModeActive
                ? 'bg-violet-600/40 border-violet-400 text-white shadow-md ring-1 ring-violet-400/50'
                : 'bg-slate-900/75 border-slate-800/90 text-slate-400 hover:text-white hover:border-slate-600 hover:bg-slate-800/80'
            }`}
          >
            <Home className="w-5 h-5 shrink-0" />
            <span className="text-[10px] font-semibold leading-tight text-center truncate w-full">
              Tejados
            </span>
          </button>
        )}
      </div>

      {/* Botón inferior: Biblioteca avanzada (abre el explorador completo plegable) */}
      <div className="pt-2 mt-1 border-t border-slate-800 shrink-0">
        <button
          type="button"
          onClick={onToggleAdvancedLibrary}
          title="Abrir o cerrar la Biblioteca avanzada (carpetas locales, búsqueda global, favoritos)"
          aria-expanded={advancedLibraryOpen}
          className={`relative w-full py-2 px-1 rounded-xl border flex flex-col items-center justify-center gap-1 text-[9px] font-semibold leading-tight text-center transition-colors cursor-pointer ${
            advancedLibraryOpen
              ? 'bg-emerald-600/30 border-emerald-400 text-emerald-100'
              : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
          }`}
        >
          {hasPermissionWarning && (
            <span
              className="absolute top-1 right-1 w-2 h-2 rounded-full bg-amber-400 animate-pulse"
              title="Hay carpetas locales pendientes de reconectar"
            />
          )}
          <FolderOpen className="w-4 h-4 shrink-0 text-emerald-400" />
          <span>Biblioteca avanzada</span>
          {indexedAssetCount > 0 && (
            <span className="text-[8px] font-mono text-slate-400">
              {indexedAssetCount.toLocaleString('es-ES')}
            </span>
          )}
        </button>
      </div>

      {/* Línea de ayuda flotante al pasar el ratón por cualquier nivel */}
      {hoveredLevel && (
        <div
          role="tooltip"
          className="fixed left-[86px] bottom-16 z-[70] max-w-xs px-3 py-2 rounded-xl bg-slate-950/95 border border-slate-700 shadow-2xl pointer-events-none space-y-0.5"
        >
          <div className="text-[11px] font-bold text-white flex items-center justify-between gap-2">
            <span>{hoveredLevel.title}</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-sky-300">
              Tecla {hoveredLevel.id}
            </span>
          </div>
          <p className="text-[11px] text-slate-300 leading-snug">{hoveredLevel.helpLine}</p>
        </div>
      )}
    </nav>
  );
};
