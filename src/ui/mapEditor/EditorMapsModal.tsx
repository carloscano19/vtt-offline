import React, { useEffect, useState } from 'react';
import { Copy, FilePlus2, FolderOpen, Map as MapIcon, Trash2, X } from 'lucide-react';
import type { EditorMapRecord } from '../../types/mapEditor';
import {
  DEFAULT_MAP_COLS,
  DEFAULT_MAP_ROWS,
  DEFAULT_PIXELS_PER_GRID
} from '../../modules/mapEditor/editorMapStorage';

export interface NewMapModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (opts: { name: string; cols: number; rows: number; pixelsPerGrid: number }) => void;
}

export const NewEditorMapModal: React.FC<NewMapModalProps> = ({ isOpen, onClose, onCreate }) => {
  const [name, setName] = useState('Nuevo mapa');
  const [cols, setCols] = useState(DEFAULT_MAP_COLS);
  const [rows, setRows] = useState(DEFAULT_MAP_ROWS);
  const [pixelsPerGrid, setPixelsPerGrid] = useState(DEFAULT_PIXELS_PER_GRID);

  useEffect(() => {
    if (!isOpen) return;
    setName('Nuevo mapa');
    setCols(DEFAULT_MAP_COLS);
    setRows(DEFAULT_MAP_ROWS);
    setPixelsPerGrid(DEFAULT_PIXELS_PER_GRID);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onCreate({
      name: name.trim() || 'Mapa sin título',
      cols: Math.max(4, Math.min(200, Number(cols) || DEFAULT_MAP_COLS)),
      rows: Math.max(4, Math.min(200, Number(rows) || DEFAULT_MAP_ROWS)),
      pixelsPerGrid: Math.max(64, Math.min(512, Number(pixelsPerGrid) || DEFAULT_PIXELS_PER_GRID))
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Nuevo mapa"
      className="fixed inset-0 z-[80] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 select-none"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-hidden text-slate-100"
      >
        <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm text-amber-300">
            <FilePlus2 className="w-4 h-4" />
            <span>Nuevo mapa</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          <div className="space-y-1">
            <label htmlFor="new-map-name" className="block font-semibold text-slate-300">
              Nombre del mapa
            </label>
            <input
              id="new-map-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. Posada del Roble"
              autoFocus
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="new-map-cols" className="block font-semibold text-slate-300">
                Ancho (casillas)
              </label>
              <input
                id="new-map-cols"
                type="number"
                min={4}
                max={200}
                value={cols}
                onChange={(e) => setCols(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono focus:outline-none focus:border-sky-500"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="new-map-rows" className="block font-semibold text-slate-300">
                Alto (casillas)
              </label>
              <input
                id="new-map-rows"
                type="number"
                min={4}
                max={200}
                value={rows}
                onChange={(e) => setRows(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="new-map-ppg" className="block font-semibold text-slate-300">
              Resolución (px por casilla)
            </label>
            <select
              id="new-map-ppg"
              value={pixelsPerGrid}
              onChange={(e) => setPixelsPerGrid(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono focus:outline-none focus:border-sky-500 cursor-pointer"
            >
              <option value={256}>256 px/casilla (Estándar Dungeondraft / .dd2vtt)</option>
              <option value={140}>140 px/casilla (Ligero)</option>
              <option value={128}>128 px/casilla (Compacto)</option>
            </select>
            <p className="text-[11px] text-slate-400">
              Tamaño total del lienzo: {(cols || 30) * (pixelsPerGrid || 256)} ×{' '}
              {(rows || 20) * (pixelsPerGrid || 256)} px. Se guarda solo en este ordenador.
            </p>
          </div>
        </div>

        <div className="px-4 py-3 bg-slate-950/90 border-t border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold text-xs cursor-pointer"
          >
            Crear mapa
          </button>
        </div>
      </form>
    </div>
  );
};

export interface MyMapsModalProps {
  isOpen: boolean;
  maps: EditorMapRecord[];
  activeMapId: string | null;
  onClose: () => void;
  onOpenMap: (id: string) => void;
  onDuplicateMap: (id: string) => void;
  onDeleteMap: (id: string) => void;
  onRequestNewMap: () => void;
}

export const MyEditorMapsModal: React.FC<MyMapsModalProps> = ({
  isOpen,
  maps,
  activeMapId,
  onClose,
  onOpenMap,
  onDuplicateMap,
  onDeleteMap,
  onRequestNewMap
}) => {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) setConfirmDeleteId(null);
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mis mapas"
      className="fixed inset-0 z-[80] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 select-none"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[82vh] bg-slate-900 border border-slate-700 rounded-xl shadow-2xl flex flex-col overflow-hidden text-slate-100"
      >
        <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-sm text-sky-300">
            <FolderOpen className="w-4 h-4" />
            <span>Mis mapas ({maps.length})</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onRequestNewMap();
              }}
              className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span>Nuevo mapa</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Cerrar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
          {maps.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400 space-y-2">
              <MapIcon className="w-8 h-8 mx-auto text-slate-600" />
              <p>Aún no tienes mapas guardados en este ordenador.</p>
            </div>
          ) : (
            maps.map((m) => {
              const isActive = m.id === activeMapId;
              const updatedStr = new Date(m.updatedAt).toLocaleString('es-ES', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
              });

              return (
                <div
                  key={m.id}
                  className={`rounded-lg border p-3 flex flex-col gap-2 ${
                    isActive
                      ? 'bg-sky-950/35 border-sky-500/60'
                      : 'bg-slate-950/75 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white truncate">{m.name}</span>
                        {isActive && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-950 border border-emerald-600/60 text-[10px] font-semibold text-emerald-300">
                            Abierto
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                        {m.cols}×{m.rows} casillas · {m.pixelsPerGrid} px/casilla · {m.floorPatterns.length} patrón(es) · {updatedStr}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isActive && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenMap(m.id);
                            onClose();
                          }}
                          className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold cursor-pointer"
                        >
                          Abrir
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDuplicateMap(m.id)}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1 cursor-pointer"
                        title="Duplicar mapa"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Duplicar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDeleteId((curr) => (curr === m.id ? null : m.id))
                        }
                        className="p-1.5 rounded bg-slate-800 hover:bg-rose-900/80 text-slate-400 hover:text-rose-200 cursor-pointer"
                        title="Borrar mapa"
                        aria-label={`Borrar ${m.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {confirmDeleteId === m.id && (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800 text-[11px] text-rose-200">
                      <span>¿Borrar definitivamente «{m.name}»?</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onDeleteMap(m.id);
                          }}
                          className="px-2.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
                        >
                          Sí, borrar
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
