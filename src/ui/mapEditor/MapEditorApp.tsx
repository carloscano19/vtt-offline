import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  FilePlus2,
  FolderOpen,
  HardDrive,
  Loader2,
  Map as MapIcon,
  Redo2,
  Undo2
} from 'lucide-react';
import { useUIStore } from '../../stores/useUIStore';
import type { EditorAssetRecord } from '../../db/dexie';
import type { EditorMapRecord, EditorPathShape, FloorPatternShape } from '../../types/mapEditor';
import type { EditorDirectoryHandleLike } from '../../modules/mapEditor/localAssetIndexer';
import { getEffectiveAssetToolType } from '../../modules/mapEditor/editorAssetSearch';
import {
  cloneEditorMapDocument,
  createAndSaveEditorMap,
  deleteEditorMap,
  duplicateEditorMap,
  getEditorMap,
  listEditorMaps,
  saveEditorMap
} from '../../modules/mapEditor/editorMapStorage';
import { EditorHistoryStack } from '../../modules/mapEditor/editorHistory';
import { fillTerrainMap } from '../../modules/mapEditor/terrainBrushEngine';
import { DEFAULT_PATH_WIDTH_PX } from '../../modules/mapEditor/pathSplineEngine';
import { localEditorTextureLoader } from '../../modules/mapEditor/localEditorTextureLoader';
import { LocalAssetExplorer } from './LocalAssetExplorer';
import {
  FloorPatternDraftSettings,
  MapEditorCanvas,
  MapEditorToolId,
  PathDraftSettings,
  TerrainBrushSettings
} from './MapEditorCanvas';
import { MapEditorToolsPanel } from './MapEditorToolsPanel';
import { MyEditorMapsModal, NewEditorMapModal } from './EditorMapsModal';

/**
 * Modo Editor de Mapas a pantalla completa (Fase 1):
 * - Packs locales de Dungeondraft + etiquetas .dungeondraft_tags
 * - Documentos de mapa en Dexie (`editorMaps`) con autoguardado y «Mis mapas»
 * - Lienzo PixiJS con zoom/paneo, cuadrícula activable y Deshacer/Rehacer (Ctrl+Z / Ctrl+Shift+Z)
 * - Pincel de terreno con 8 ranuras y mapas de mezcla suaves por tiles
 * - Patrones de suelo (polígono/rectángulo) con rotación, escala y borde suave opcional
 *
 * Totalmente independiente del tablero de juego y sin ninguna conexión a Supabase.
 */
export const MapEditorApp: React.FC = () => {
  const setMapEditorOpen = useUIStore((s) => s.setMapEditorOpen);

  const [mapDoc, setMapDoc] = useState<EditorMapRecord | null>(null);
  const [savedMaps, setSavedMaps] = useState<EditorMapRecord[]>([]);
  const [terrainRevision, setTerrainRevision] = useState(0);
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');
  const [notice, setNotice] = useState<string | null>(null);

  const [newMapModalOpen, setNewMapModalOpen] = useState(false);
  const [myMapsModalOpen, setMyMapsModalOpen] = useState(false);

  const [folderHandles, setFolderHandles] = useState<
    Record<string, EditorDirectoryHandleLike | undefined>
  >({});

  const [activeTool, setActiveTool] = useState<MapEditorToolId>('terrain_brush');
  const [brushSettings, setBrushSettings] = useState<TerrainBrushSettings>({
    activeSlotIndex: 0,
    sizeCells: 2.5,
    hardness: 0.35,
    opacity: 0.85
  });
  const [patternSettings, setPatternSettings] = useState<FloorPatternDraftSettings>({
    assetRef: null,
    rotationDeg: 0,
    scale: 1,
    softEdge: false,
    softEdgePx: 24,
    opacity: 1
  });
  const [pathSettings, setPathSettings] = useState<PathDraftSettings>({
    assetRef: null,
    widthPx: DEFAULT_PATH_WIDTH_PX,
    scale: 1,
    flipSide: false,
    closed: false,
    opacity: 1
  });
  const [selectedPatternId, setSelectedPatternId] = useState<string | null>(null);
  const [selectedPathId, setSelectedPathId] = useState<string | null>(null);

  const historyRef = useRef<EditorHistoryStack>(new EditorHistoryStack(40));
  const [historyVersion, setHistoryVersion] = useState(0);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mapDocRef = useRef<EditorMapRecord | null>(null);
  mapDocRef.current = mapDoc;

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const refreshSavedMapsList = useCallback(async () => {
    const list = await listEditorMaps();
    setSavedMaps(list);
    return list;
  }, []);

  const flushAutosaveNow = useCallback(async (docOverride?: EditorMapRecord | null) => {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    const target = docOverride ?? mapDocRef.current;
    if (!target) return;
    setSaveState('saving');
    try {
      await saveEditorMap(target);
      await refreshSavedMapsList();
    } finally {
      setSaveState('saved');
    }
  }, [refreshSavedMapsList]);

  const scheduleAutosave = useCallback(
    (nextDoc: EditorMapRecord) => {
      setSaveState('saving');
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
      }
      autosaveTimerRef.current = setTimeout(() => {
        autosaveTimerRef.current = null;
        saveEditorMap(nextDoc)
          .then(() => refreshSavedMapsList())
          .finally(() => setSaveState('saved'));
      }, 650);
    },
    [refreshSavedMapsList]
  );

  // Cargar el último mapa abierto o crear uno inicial de 30×20 a 256 px/casilla
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const list = await listEditorMaps();
      if (cancelled) return;
      if (list.length > 0) {
        setSavedMaps(list);
        setMapDoc(cloneEditorMapDocument(list[0]));
      } else {
        const created = await createAndSaveEditorMap({ name: 'Mi primer mapa' });
        if (cancelled) return;
        setSavedMaps([created]);
        setMapDoc(created);
      }
      historyRef.current.clear();
      setHistoryVersion((v) => v + 1);
    })();

    return () => {
      cancelled = true;
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
        if (mapDocRef.current) {
          saveEditorMap(mapDocRef.current).catch(() => {});
        }
      }
    };
  }, []);

  const pushUndoSnapshot = useCallback(() => {
    const curr = mapDocRef.current;
    if (!curr) return;
    historyRef.current.push({
      terrain: curr.terrain,
      floorPatterns: curr.floorPatterns,
      paths: curr.paths || []
    });
    setHistoryVersion((v) => v + 1);
  }, []);

  const handleUndo = useCallback(() => {
    const curr = mapDocRef.current;
    if (!curr || !historyRef.current.canUndo()) return;
    const restored = historyRef.current.undo({
      terrain: curr.terrain,
      floorPatterns: curr.floorPatterns,
      paths: curr.paths || []
    });
    if (!restored) return;
    const nextDoc: EditorMapRecord = {
      ...curr,
      terrain: restored.terrain,
      floorPatterns: restored.floorPatterns,
      paths: restored.paths || []
    };
    setMapDoc(nextDoc);
    setTerrainRevision((r) => r + 1);
    setHistoryVersion((v) => v + 1);
    scheduleAutosave(nextDoc);
  }, [scheduleAutosave]);

  const handleRedo = useCallback(() => {
    const curr = mapDocRef.current;
    if (!curr || !historyRef.current.canRedo()) return;
    const restored = historyRef.current.redo({
      terrain: curr.terrain,
      floorPatterns: curr.floorPatterns,
      paths: curr.paths || []
    });
    if (!restored) return;
    const nextDoc: EditorMapRecord = {
      ...curr,
      terrain: restored.terrain,
      floorPatterns: restored.floorPatterns,
      paths: restored.paths || []
    };
    setMapDoc(nextDoc);
    setTerrainRevision((r) => r + 1);
    setHistoryVersion((v) => v + 1);
    scheduleAutosave(nextDoc);
  }, [scheduleAutosave]);

  // Atajos globales Ctrl+Z / Ctrl+Shift+Z (y Cmd en macOS)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      const isMod = e.ctrlKey || e.metaKey;
      if (!isMod) return;
      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if (key === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  const handleCreateNewMap = async (opts: {
    name: string;
    cols: number;
    rows: number;
    pixelsPerGrid: number;
  }) => {
    await flushAutosaveNow();
    const created = await createAndSaveEditorMap(opts);
    historyRef.current.clear();
    setHistoryVersion((v) => v + 1);
    setSelectedPatternId(null);
    setSelectedPathId(null);
    setMapDoc(created);
    setTerrainRevision((r) => r + 1);
    setNewMapModalOpen(false);
    await refreshSavedMapsList();
    showNotice(`Mapa «${created.name}» creado (${created.cols}×${created.rows}).`);
  };

  const handleOpenMap = async (id: string) => {
    await flushAutosaveNow();
    const loaded = await getEditorMap(id);
    if (!loaded) return;
    historyRef.current.clear();
    setHistoryVersion((v) => v + 1);
    setSelectedPatternId(null);
    setSelectedPathId(null);
    setMapDoc(loaded);
    setTerrainRevision((r) => r + 1);
  };

  const handleDuplicateMap = async (id: string) => {
    await flushAutosaveNow();
    const copy = await duplicateEditorMap(id);
    if (!copy) return;
    await refreshSavedMapsList();
    showNotice(`Mapa duplicado como «${copy.name}».`);
  };

  const handleDeleteMap = async (id: string) => {
    await deleteEditorMap(id);
    const remaining = await refreshSavedMapsList();
    if (mapDocRef.current?.id === id) {
      historyRef.current.clear();
      setHistoryVersion((v) => v + 1);
      setSelectedPatternId(null);
      setSelectedPathId(null);
      if (remaining.length > 0) {
        setMapDoc(cloneEditorMapDocument(remaining[0]));
      } else {
        const fresh = await createAndSaveEditorMap({ name: 'Mi primer mapa' });
        setSavedMaps([fresh]);
        setMapDoc(fresh);
      }
      setTerrainRevision((r) => r + 1);
    }
  };

  const handleRenameMap = (newName: string) => {
    if (!mapDoc) return;
    const nextDoc = { ...mapDoc, name: newName };
    setMapDoc(nextDoc);
    scheduleAutosave(nextDoc);
  };

  const handleToggleGrid = useCallback(() => {
    setMapDoc((curr) => {
      if (!curr) return curr;
      const next = { ...curr, showGrid: !curr.showGrid };
      scheduleAutosave(next);
      return next;
    });
  }, [scheduleAutosave]);

  const handleTerrainMutated = useCallback(() => {
    const curr = mapDocRef.current;
    if (!curr) return;
    setTerrainRevision((r) => r + 1);
    scheduleAutosave(curr);
  }, [scheduleAutosave]);

  const handleUpdateSlotScale = (slotIndex: number, scale: number) => {
    if (!mapDoc) return;
    const nextSlots = mapDoc.terrain.slots.map((s) =>
      s.index === slotIndex ? { ...s, scale } : s
    );
    const nextDoc: EditorMapRecord = {
      ...mapDoc,
      terrain: { ...mapDoc.terrain, slots: nextSlots }
    };
    setMapDoc(nextDoc);
    setTerrainRevision((r) => r + 1);
    scheduleAutosave(nextDoc);
  };

  const handleClearTerrainSlot = (slotIndex: number) => {
    if (!mapDoc) return;
    pushUndoSnapshot();
    const nextBlendMaps = { ...mapDoc.terrain.blendMaps };
    if (slotIndex >= 1) {
      delete nextBlendMaps[slotIndex];
    }
    const nextSlots = mapDoc.terrain.slots.map((s) =>
      s.index === slotIndex ? { ...s, assetRef: null } : s
    );
    const nextDoc: EditorMapRecord = {
      ...mapDoc,
      terrain: { ...mapDoc.terrain, slots: nextSlots, blendMaps: nextBlendMaps }
    };
    setMapDoc(nextDoc);
    setTerrainRevision((r) => r + 1);
    scheduleAutosave(nextDoc);
  };

  const handleFillWholeMapWithActiveSlot = () => {
    if (!mapDoc) return;
    const idx = brushSettings.activeSlotIndex;
    if (!mapDoc.terrain.slots[idx]?.assetRef) {
      showNotice(`Asigna primero una textura a la Ranura ${idx + 1}.`);
      return;
    }
    pushUndoSnapshot();
    fillTerrainMap(mapDoc.terrain, idx);
    setTerrainRevision((r) => r + 1);
    scheduleAutosave(mapDoc);
    showNotice(`Mapa rellenado con la Ranura ${idx + 1}.`);
  };

  const handleFloorPatternsChange = useCallback(
    (nextPatterns: FloorPatternShape[], recordUndo = true) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      if (recordUndo) {
        pushUndoSnapshot();
      }
      const nextDoc: EditorMapRecord = {
        ...curr,
        floorPatterns: nextPatterns
      };
      setMapDoc(nextDoc);
      scheduleAutosave(nextDoc);
    },
    [pushUndoSnapshot, scheduleAutosave]
  );

  const handleUpdateSelectedPattern = (patch: Partial<FloorPatternShape>) => {
    if (!mapDoc || !selectedPatternId) return;
    pushUndoSnapshot();
    const nextPatterns = mapDoc.floorPatterns.map((p) =>
      p.id === selectedPatternId ? { ...p, ...patch } : p
    );
    const nextDoc: EditorMapRecord = { ...mapDoc, floorPatterns: nextPatterns };
    setMapDoc(nextDoc);
    scheduleAutosave(nextDoc);
  };

  const handleDeletePattern = (id: string) => {
    if (!mapDoc) return;
    pushUndoSnapshot();
    const nextPatterns = mapDoc.floorPatterns.filter((p) => p.id !== id);
    if (selectedPatternId === id) setSelectedPatternId(null);
    const nextDoc: EditorMapRecord = { ...mapDoc, floorPatterns: nextPatterns };
    setMapDoc(nextDoc);
    scheduleAutosave(nextDoc);
  };

  const handlePathsChange = useCallback(
    (nextPaths: EditorPathShape[], recordUndo = true) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      if (recordUndo) {
        pushUndoSnapshot();
      }
      const nextDoc: EditorMapRecord = {
        ...curr,
        paths: nextPaths
      };
      setMapDoc(nextDoc);
      scheduleAutosave(nextDoc);
    },
    [pushUndoSnapshot, scheduleAutosave]
  );

  const handleUpdateSelectedPath = (patch: Partial<EditorPathShape>) => {
    if (!mapDoc || !selectedPathId) return;
    pushUndoSnapshot();
    const nextPaths = (mapDoc.paths || []).map((p) =>
      p.id === selectedPathId ? { ...p, ...patch } : p
    );
    const nextDoc: EditorMapRecord = { ...mapDoc, paths: nextPaths };
    setMapDoc(nextDoc);
    scheduleAutosave(nextDoc);
  };

  const handleDeletePath = (id: string) => {
    if (!mapDoc) return;
    pushUndoSnapshot();
    const nextPaths = (mapDoc.paths || []).filter((p) => p.id !== id);
    if (selectedPathId === id) setSelectedPathId(null);
    const nextDoc: EditorMapRecord = { ...mapDoc, paths: nextPaths };
    setMapDoc(nextDoc);
    scheduleAutosave(nextDoc);
  };

  // Asignación rápida de assets del explorador local a Terreno, Patrones de suelo o Caminos
  const handleActivateAssetForTool = useCallback(
    (asset: EditorAssetRecord) => {
      const curr = mapDocRef.current;
      if (!curr) return;
      const toolType = getEffectiveAssetToolType(asset);
      const assetRef = {
        folderId: asset.folderId,
        relativePath: asset.relativePath,
        name: asset.cleanName
      };

      if (toolType === 'path') {
        const naturalWidth = asset.height && asset.height > 0 ? asset.height : DEFAULT_PATH_WIDTH_PX;
        setPathSettings((prev) => ({ ...prev, assetRef, widthPx: naturalWidth }));
        // Precargar textura y ajustar widthPx a su alto real si aún no estaba indexada la altura
        localEditorTextureLoader
          .loadPathTexture(assetRef, folderHandles)
          .then((tex) => {
            if (tex && tex.height > 0 && !asset.height) {
              setPathSettings((prev) =>
                prev.assetRef?.relativePath === assetRef.relativePath
                  ? { ...prev, widthPx: tex.height }
                  : prev
              );
            }
          })
          .catch(() => {});

        if (selectedPathId) {
          pushUndoSnapshot();
          const nextPaths = (curr.paths || []).map((p) =>
            p.id === selectedPathId ? { ...p, assetRef } : p
          );
          const nextDoc = { ...curr, paths: nextPaths };
          setMapDoc(nextDoc);
          scheduleAutosave(nextDoc);
        }
        if (!activeTool.startsWith('path_')) {
          setActiveTool('path_draw');
        }
        showNotice(`Camino «${asset.cleanName}» seleccionado.`);
        return;
      }

      if (toolType === 'terrain' || (activeTool.startsWith('terrain_') && toolType === 'pattern')) {
        const slotIndex = brushSettings.activeSlotIndex;
        pushUndoSnapshot();
        const nextSlots = curr.terrain.slots.map((s) =>
          s.index === slotIndex ? { ...s, assetRef } : s
        );
        const nextDoc: EditorMapRecord = {
          ...curr,
          terrain: { ...curr.terrain, slots: nextSlots }
        };
        setMapDoc(nextDoc);
        setTerrainRevision((r) => r + 1);
        scheduleAutosave(nextDoc);
        if (!activeTool.startsWith('terrain_')) {
          setActiveTool('terrain_brush');
        }
        showNotice(`«${asset.cleanName}» asignado a Ranura ${slotIndex + 1}.`);
        return;
      }

      if (toolType === 'pattern') {
        setPatternSettings((prev) => ({ ...prev, assetRef }));
        if (selectedPatternId) {
          const nextPatterns = curr.floorPatterns.map((p) =>
            p.id === selectedPatternId ? { ...p, assetRef } : p
          );
          pushUndoSnapshot();
          const nextDoc = { ...curr, floorPatterns: nextPatterns };
          setMapDoc(nextDoc);
          scheduleAutosave(nextDoc);
        }
        if (!activeTool.startsWith('pattern_')) {
          setActiveTool('pattern_rect');
        }
        showNotice(`Patrón «${asset.cleanName}» seleccionado.`);
      }
    },
    [
      activeTool,
      brushSettings.activeSlotIndex,
      folderHandles,
      selectedPatternId,
      selectedPathId,
      pushUndoSnapshot,
      scheduleAutosave,
      showNotice
    ]
  );

  // Forzar lectura de canUndo/canRedo ligada a historyVersion
  const canUndo = historyVersion >= 0 && historyRef.current.canUndo();
  const canRedo = historyVersion >= 0 && historyRef.current.canRedo();

  const activateButtonLabel = activeTool.startsWith('terrain_')
    ? `Asignar a Ranura ${brushSettings.activeSlotIndex + 1}`
    : activeTool.startsWith('path_')
    ? 'Usar como textura de camino'
    : 'Usar como textura de patrón';

  return (
    <div
      role="region"
      aria-label="Editor de mapas"
      className="fixed inset-0 z-50 bg-slate-950 text-slate-100 flex flex-col overflow-hidden"
    >
      {/* Barra superior propia del Editor de Mapas */}
      <header className="h-12 px-3 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0 select-none">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-1.5 text-amber-300 font-bold text-sm shrink-0">
            <MapIcon className="w-4 h-4 shrink-0" />
            <span className="hidden md:inline">Editor de mapas</span>
          </div>

          <div
            className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/70 border border-emerald-700/60 text-[11px] font-medium text-emerald-300 shrink-0"
            title="Los assets del editor se leen desde carpetas locales de este ordenador y nunca se suben a Supabase ni a la Biblioteca del juego"
          >
            <HardDrive className="w-3.5 h-3.5 shrink-0" />
            <span>Assets locales de este ordenador</span>
          </div>

          {/* Nombre del mapa activo + Nuevo mapa + Mis mapas */}
          {mapDoc && (
            <input
              type="text"
              aria-label="Nombre del mapa actual"
              value={mapDoc.name}
              onChange={(e) => handleRenameMap(e.target.value)}
              className="w-40 sm:w-52 bg-slate-950/90 border border-slate-700 rounded-md px-2 py-1 text-xs font-semibold text-white focus:outline-none focus:border-sky-500"
            />
          )}

          <button
            type="button"
            onClick={() => setNewMapModalOpen(true)}
            className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            <span>Nuevo mapa</span>
          </button>

          <button
            type="button"
            onClick={() => {
              refreshSavedMapsList();
              setMyMapsModalOpen(true);
            }}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
            <span>Mis mapas ({savedMaps.length})</span>
          </button>
        </div>

        {/* Deshacer / Rehacer + autoguardado + Volver al tablero */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center gap-1 mr-1">
            <button
              type="button"
              disabled={!canUndo}
              onClick={handleUndo}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed text-slate-200 cursor-pointer"
              title="Deshacer (Ctrl+Z)"
              aria-label="Deshacer"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={handleRedo}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed text-slate-200 cursor-pointer"
              title="Rehacer (Ctrl+Shift+Z)"
              aria-label="Rehacer"
            >
              <Redo2 className="w-4 h-4" />
            </button>
          </div>

          <span className="hidden lg:inline-flex items-center gap-1 text-[11px] text-slate-400 px-2">
            {saveState === 'saving' ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin text-sky-400" />
                <span>Guardando…</span>
              </>
            ) : (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                <span>Guardado</span>
              </>
            )}
          </span>

          <button
            type="button"
            onClick={async () => {
              await flushAutosaveNow();
              setMapEditorOpen(false);
            }}
            title="Volver al tablero (si hay un indexado activo, continuará en segundo plano)"
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Volver al tablero</span>
          </button>
        </div>
      </header>

      {/* Aviso breve flotante */}
      {notice && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-[75] px-3 py-1.5 rounded-lg bg-slate-900/95 border border-sky-500/60 text-xs text-sky-100 shadow-xl pointer-events-none">
          {notice}
        </div>
      )}

      {/* Área principal: Explorador local + Lienzo PixiJS + Panel de herramientas */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <LocalAssetExplorer
          onFolderHandlesChange={setFolderHandles}
          onActivateAssetForTool={handleActivateAssetForTool}
          activateButtonLabel={activateButtonLabel}
        />

        {mapDoc ? (
          <MapEditorCanvas
            mapDoc={mapDoc}
            terrainRevision={terrainRevision}
            folderHandles={folderHandles}
            activeTool={activeTool}
            brushSettings={brushSettings}
            patternSettings={patternSettings}
            pathSettings={pathSettings}
            selectedPatternId={selectedPatternId}
            selectedPathId={selectedPathId}
            onSelectPattern={setSelectedPatternId}
            onSelectPath={setSelectedPathId}
            onPickTerrainSlot={(slotIndex) => {
              setBrushSettings((prev) => ({ ...prev, activeSlotIndex: slotIndex }));
              setActiveTool('terrain_brush');
              showNotice(`Cuentagotas: Ranura ${slotIndex + 1} seleccionada.`);
            }}
            onBeforeMutate={pushUndoSnapshot}
            onTerrainMutated={handleTerrainMutated}
            onFloorPatternsChange={handleFloorPatternsChange}
            onPathsChange={handlePathsChange}
            onToggleGrid={handleToggleGrid}
            onNotice={showNotice}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center text-xs text-slate-400">
            Cargando documento de mapa…
          </div>
        )}

        {mapDoc && (
          <MapEditorToolsPanel
            mapDoc={mapDoc}
            activeTool={activeTool}
            onSelectTool={setActiveTool}
            brushSettings={brushSettings}
            onChangeBrushSettings={(patch) =>
              setBrushSettings((prev) => ({ ...prev, ...patch }))
            }
            onUpdateSlotScale={handleUpdateSlotScale}
            onClearTerrainSlot={handleClearTerrainSlot}
            onFillWholeMapWithActiveSlot={handleFillWholeMapWithActiveSlot}
            patternSettings={patternSettings}
            onChangePatternSettings={(patch) =>
              setPatternSettings((prev) => ({ ...prev, ...patch }))
            }
            selectedPatternId={selectedPatternId}
            onSelectPattern={setSelectedPatternId}
            onUpdateSelectedPattern={handleUpdateSelectedPattern}
            onDeletePattern={handleDeletePattern}
            pathSettings={pathSettings}
            onChangePathSettings={(patch) =>
              setPathSettings((prev) => ({ ...prev, ...patch }))
            }
            selectedPathId={selectedPathId}
            onSelectPath={setSelectedPathId}
            onUpdateSelectedPath={handleUpdateSelectedPath}
            onDeletePath={handleDeletePath}
          />
        )}
      </div>

      {/* Modales Nuevo mapa y Mis mapas */}
      <NewEditorMapModal
        isOpen={newMapModalOpen}
        onClose={() => setNewMapModalOpen(false)}
        onCreate={handleCreateNewMap}
      />
      <MyEditorMapsModal
        isOpen={myMapsModalOpen}
        maps={savedMaps}
        activeMapId={mapDoc?.id || null}
        onClose={() => setMyMapsModalOpen(false)}
        onOpenMap={handleOpenMap}
        onDuplicateMap={handleDuplicateMap}
        onDeleteMap={handleDeleteMap}
        onRequestNewMap={() => setNewMapModalOpen(true)}
      />
    </div>
  );
};

export default MapEditorApp;
