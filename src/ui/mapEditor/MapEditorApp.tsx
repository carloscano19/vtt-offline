import React from 'react';
import { ArrowLeft, HardDrive, Map as MapIcon } from 'lucide-react';
import { useUIStore } from '../../stores/useUIStore';
import { LocalAssetExplorer } from './LocalAssetExplorer';
import { EmptyEditorCanvas } from './EmptyEditorCanvas';

/**
 * Modo Editor de Mapas a pantalla completa (Fase 0: carpeta de assets local, explorador virtualizado y lienzo con cuadrícula).
 * Totalmente independiente del tablero de juego y sin ninguna conexión a Supabase.
 */
export const MapEditorApp: React.FC = () => {
  const setMapEditorOpen = useUIStore((s) => s.setMapEditorOpen);

  return (
    <div
      role="region"
      aria-label="Editor de mapas"
      className="fixed inset-0 z-50 bg-slate-950 text-slate-100 flex flex-col overflow-hidden"
    >
      {/* Barra superior propia del Editor de Mapas */}
      <header className="h-12 px-4 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0 select-none">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 text-amber-300 font-bold text-sm">
            <MapIcon className="w-4 h-4 shrink-0" />
            <span>Editor de mapas</span>
          </div>

          <div
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/70 border border-emerald-700/60 text-[11px] font-medium text-emerald-300"
            title="Los assets del editor se leen desde carpetas locales de este ordenador y nunca se suben a Supabase ni a la Biblioteca del juego"
          >
            <HardDrive className="w-3.5 h-3.5 shrink-0" />
            <span>Assets locales de este ordenador</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setMapEditorOpen(false)}
          title="Volver al tablero (si hay un indexado activo, continuará en segundo plano)"
          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Volver al tablero</span>
        </button>
      </header>

      {/* Área principal: Explorador local a la izquierda + Lienzo con cuadrícula en el centro */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <LocalAssetExplorer />
        <EmptyEditorCanvas />
      </div>
    </div>
  );
};

export default MapEditorApp;
