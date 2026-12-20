import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Edit2, Plus, RefreshCw, Trash2, Users } from 'lucide-react';
import { getAsset } from '../../../db/dexie';
import { useGameStore } from '../../../stores/useGameStore';
import { useUIStore } from '../../../stores/useUIStore';
import {
  buildPlayerCharacterTemplateFromBoardEntity,
  deletePlayerCharacterTemplate,
  findMatchingBoardPjForTemplate,
  listPlayerCharacters,
  onPlayerCharactersChanged,
  placePlayerCharacterTemplateOnBoard,
  savePlayerCharacterTemplate,
  type PlayerCharacterTemplate
} from '../../../modules/party/playerCharactersService';
import { PlayerCharacterTemplateEditorModal } from './PlayerCharacterTemplateEditorModal';

const TemplateAvatar: React.FC<{ assetId?: string; name: string }> = ({ assetId, name }) => {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!assetId) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    getAsset(assetId)
      .then((asset) => {
        if (cancelled || !asset?.blob) return;
        objectUrl = URL.createObjectURL(asset.blob);
        setUrl(objectUrl);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {}
      }
    };
  }, [assetId]);

  if (url) {
    return (
      <img
        src={url}
        alt={name}
        draggable={false}
        className="w-8 h-8 rounded-full object-cover border border-emerald-500/70 bg-slate-950 shrink-0"
      />
    );
  }
  return (
    <div className="w-8 h-8 rounded-full border border-emerald-500/60 bg-slate-800 flex items-center justify-center text-xs font-bold text-emerald-200 shrink-0">
      {(name || '?').slice(0, 1).toUpperCase()}
    </div>
  );
};

/**
 * Sección "Personajes del grupo" dentro de la Biblioteca del máster.
 * Permite arrastrar o colocar plantillas de PJ ya configuradas como jugador,
 * actualizarlas desde el tablero y borrarlas.
 */
export const PlayerCharactersSection: React.FC = () => {
  const [templates, setTemplates] = useState<PlayerCharacterTemplate[]>([]);
  const [cloudTableMissing, setCloudTableMissing] = useState(false);
  const [isOpen, setIsOpen] = useState(true);
  const [editingTemplate, setEditingTemplate] = useState<PlayerCharacterTemplate | null>(null);

  const entities = useGameStore((s) => s.game.entities);
  const masterCamera = useGameStore((s) => s.game.masterCamera);
  const gridSize = useGameStore((s) => s.game.grid.size || 70);
  const addEntity = useGameStore((s) => s.addEntity);
  const selectEntity = useUIStore((s) => s.selectEntity);
  const addToast = useUIStore((s) => s.addToast);

  const loadTemplates = useCallback(async () => {
    const res = await listPlayerCharacters();
    setTemplates(res.templates);
    setCloudTableMissing(res.cloudTableMissing);
  }, []);

  useEffect(() => {
    void loadTemplates();
    return onPlayerCharactersChanged(() => {
      void loadTemplates();
    });
  }, [loadTemplates]);

  const handlePlaceTemplate = async (tpl: PlayerCharacterTemplate) => {
    const entity = await placePlayerCharacterTemplateOnBoard(
      tpl,
      { x: masterCamera.x, y: masterCamera.y },
      { gridSize, snapToGridCellCenter: true }
    );
    addEntity(entity);
    selectEntity(entity.id);
    addToast(`PJ colocado en el tablero: ${tpl.name}`, 'success', 2000);
  };

  const handleUpdateFromBoard = async (tpl: PlayerCharacterTemplate) => {
    const match = findMatchingBoardPjForTemplate(entities, tpl);
    if (!match) {
      addToast(`No hay ninguna ficha de "${tpl.name}" en el tablero`, 'info', 2500);
      return;
    }
    const updated = await buildPlayerCharacterTemplateFromBoardEntity(match, gridSize, tpl);
    const res = await savePlayerCharacterTemplate(updated);
    setCloudTableMissing(res.cloudTableMissing);
    addToast(`Plantilla "${tpl.name}" actualizada desde el tablero`, 'success', 2200);
  };

  const handleDelete = async (tpl: PlayerCharacterTemplate) => {
    const res = await deletePlayerCharacterTemplate(tpl.id);
    setCloudTableMissing(res.cloudTableMissing);
    addToast(`Plantilla eliminada: ${tpl.name}`, 'info', 2000);
  };

  return (
    <div className="rounded-lg border border-emerald-700/50 bg-slate-900/75 p-2 space-y-2">
      <button
        type="button"
        onClick={() => setIsOpen((o) => !o)}
        className="w-full flex items-center justify-between text-left cursor-pointer"
      >
        <span className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5" />
          <span>Personajes del grupo ({templates.length})</span>
        </span>
        <span className="text-[10px] text-slate-400">{isOpen ? 'Ocultar' : 'Mostrar'}</span>
      </button>

      {isOpen && (
        <div className="space-y-1.5">
          {cloudTableMissing && (
            <div className="rounded border border-amber-500/50 bg-amber-950/50 px-2 py-1.5 text-[10px] text-amber-200 flex items-start gap-1.5 leading-snug">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>
                Guardado en local: falta crear la tabla <code className="font-mono">vtt.player_characters</code> en Supabase (migración 006).
              </span>
            </div>
          )}

          {templates.length === 0 ? (
            <p className="text-[11px] text-slate-400 leading-snug px-0.5">
              Sin plantillas aún. Selecciona un PJ en el tablero y pulsa «Guardar en Personajes del grupo».
            </p>
          ) : (
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
              {templates.map((tpl) => {
                const boardMatch = findMatchingBoardPjForTemplate(entities, tpl);
                return (
                  <div
                    key={tpl.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(
                        'application/vtt-player-character',
                        JSON.stringify(tpl)
                      );
                    }}
                    className="rounded-md border border-slate-700/80 bg-slate-950/75 hover:border-emerald-500/60 p-1.5 space-y-1 cursor-grab active:cursor-grabbing transition-colors"
                    title="Arrastra al tablero o pulsa Colocar para añadir este PJ ya configurado"
                  >
                    <div className="flex items-center gap-2">
                      <TemplateAvatar assetId={tpl.assetId} name={tpl.name} />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-white truncate">{tpl.name}</div>
                        <div className="text-[10px] font-mono text-slate-300 flex flex-wrap items-center gap-x-2">
                          <span className="text-emerald-300">PV {tpl.pvCurrent}/{tpl.pvMax}</span>
                          <span className="text-sky-300">PP {tpl.ppCurrent}/{tpl.ppMax}</span>
                          <span>🏹 {tpl.arrows}</span>
                          <span>🪙 {tpl.coins}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 pt-0.5">
                      <button
                        type="button"
                        onClick={() => void handlePlaceTemplate(tpl)}
                        className="flex-1 px-2 py-1 rounded bg-emerald-600/80 hover:bg-emerald-500 text-white text-[10px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Colocar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingTemplate(tpl)}
                        title={`Editar ficha completa del personaje base ${tpl.name}`}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-emerald-200 text-[10px] font-medium flex items-center gap-1 cursor-pointer"
                      >
                        <Edit2 className="w-3 h-3" />
                        <span>Editar</span>
                      </button>
                      <button
                        type="button"
                        disabled={!boardMatch}
                        onClick={() => void handleUpdateFromBoard(tpl)}
                        title={
                          boardMatch
                            ? `Actualizar plantilla con los valores actuales de ${boardMatch.name} en el tablero`
                            : 'Coloca este PJ en el tablero para poder actualizarlo desde ahí'
                        }
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-sky-200 text-[10px] font-medium flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Actualizar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(tpl)}
                        title={`Eliminar plantilla ${tpl.name}`}
                        className="p-1 rounded bg-slate-800 hover:bg-rose-900/70 text-slate-400 hover:text-rose-200 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <PlayerCharacterTemplateEditorModal
        template={editingTemplate}
        onClose={() => setEditingTemplate(null)}
        onSaved={(_saved, missing) => setCloudTableMissing(missing)}
      />
    </div>
  );
};
