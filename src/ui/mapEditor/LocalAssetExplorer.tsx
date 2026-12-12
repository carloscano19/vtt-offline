import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Clock,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Play,
  RefreshCw,
  Search,
  Star,
  Trash2,
  X
} from 'lucide-react';
import {
  db,
  EditorAssetRecord,
  EditorAssetToolType,
  EditorFolderRecord
} from '../../db/dexie';
import { TOOL_TYPE_LABELS_ES } from '../../modules/mapEditor/editorAssetCategories';
import {
  addLocalAssetFolder,
  EDITOR_INDEX_SCHEMA_VERSION,
  EditorDirectoryHandleLike,
  FolderPermissionState,
  IndexProgress,
  isFileSystemAccessSupported,
  localIndexingManager,
  markEditorAssetRecentlyUsed,
  pickLocalAssetFolder,
  queryFolderPermission,
  reconcileInterruptedFolders,
  removeLocalAssetFolder,
  requestFolderPermission,
  toggleEditorAssetFavorite
} from '../../modules/mapEditor/localAssetIndexer';
import {
  buildPackFilterOptions,
  buildToolSubfilters,
  buildToolTypeCounts,
  filterEditorAssets,
  getEffectiveAssetPackName,
  getEffectiveAssetToolType
} from '../../modules/mapEditor/editorAssetSearch';
import {
  getExplorerContextBanner,
  getExplorerToolFilterForActiveTool
} from '../../modules/mapEditor/editorAssetActivation';
import type { MapEditorToolId } from './MapEditorCanvas';
import {
  FullAssetPreview,
  localThumbnailService
} from '../../modules/mapEditor/localThumbnailService';
import type { EditorFolderStatusInfo } from '../../modules/mapEditor/editorTextureHealth';
import { VirtualizedAssetGrid } from './VirtualizedAssetGrid';

function formatBytesHuman(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export interface LocalAssetExplorerProps {
  /** Notifica los handles de carpetas con permiso 'granted' al lienzo del editor. */
  onFolderHandlesChange?: (handles: Record<string, EditorDirectoryHandleLike | undefined>) => void;
  /** Notifica el estado de permisos y nombre de todas las carpetas locales guardadas. */
  onFolderStatusesChange?: (statuses: Record<string, EditorFolderStatusInfo>) => void;
  /** Notifica los assets locales indexados para selectores inline (p. ej. panel de Terreno). */
  onIndexedAssetsChange?: (assets: EditorAssetRecord[]) => void;
  /** Permite al lienzo disparar la reconexión de una carpeta concreta sin salir del mapa. */
  reconnectFolderRef?: React.MutableRefObject<((folderId: string) => Promise<boolean>) | null>;
  /** Se invoca tras conceder permiso a una carpeta para recargar texturas del mapa al instante. */
  onFolderReconnected?: (folderId: string) => void;
  /** Callback cuando el usuario selecciona o pulsa "Usar" en un asset para la herramienta activa. */
  onActivateAssetForTool?: (asset: EditorAssetRecord) => void;
  /** Etiqueta contextual del botón rápido de uso (ej. "Asignar a Ranura 1" o "Usar como Patrón"). */
  activateButtonLabel?: string | null;
  /** Herramienta activa en el editor: el explorador se filtra automáticamente a su tipo. */
  activeTool?: MapEditorToolId;
  /** Ranura activa de terreno (0..7) para la etiqueta contextual. */
  activeTerrainSlotIndex?: number;
  /** Ranura de suelo interior de cueva (0..7) para la etiqueta contextual en Cuevas. */
  caveFloorSlotIndex?: number;
  /** Se incrementa al cambiar de pestaña/herramienta o pulsar una ranura para reaplicar el filtro automático. */
  toolSyncVersion?: number;
  /** Permite plegar el explorador en pantallas de portátil (1280 px). */
  collapsed?: boolean;
  /** En el diseño por niveles, cuando está cerrado no ocupa ancho pero mantiene handles e índice activos. */
  hideWhenCollapsed?: boolean;
  onToggleCollapse?: () => void;
}

export const LocalAssetExplorer: React.FC<LocalAssetExplorerProps> = ({
  onFolderHandlesChange,
  onFolderStatusesChange,
  onIndexedAssetsChange,
  reconnectFolderRef,
  onFolderReconnected,
  onActivateAssetForTool,
  activateButtonLabel,
  activeTool = 'terrain_brush',
  activeTerrainSlotIndex = 0,
  caveFloorSlotIndex = 0,
  toolSyncVersion = 0,
  collapsed = false,
  hideWhenCollapsed = false,
  onToggleCollapse
}) => {
  const fsSupported = isFileSystemAccessSupported();

  const [folders, setFolders] = useState<EditorFolderRecord[]>([]);
  const [permissions, setPermissions] = useState<Record<string, FolderPermissionState>>({});
  const [assets, setAssets] = useState<EditorAssetRecord[]>([]);
  const [loadingDb, setLoadingDb] = useState(true);

  const [indexProgress, setIndexProgress] = useState<IndexProgress | null>(() =>
    localIndexingManager.getActiveProgress()
  );
  const [confirmRemoveFolderId, setConfirmRemoveFolderId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Un solo sistema de filtros: tipo de herramienta (mandado por la herramienta activa) + subcategorías/etiquetas
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'all' | 'favorites' | 'recent'>('all');
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [selectedPackName, setSelectedPackName] = useState<string | null>(null);
  const [selectedToolType, setSelectedToolType] = useState<EditorAssetToolType | 'All'>(() =>
    getExplorerToolFilterForActiveTool(activeTool)
  );
  const [selectedSubfilterKey, setSelectedSubfilterKey] = useState<string | null>(null);
  const [subfiltersOpen, setSubfiltersOpen] = useState(true);

  const syncedToolType = getExplorerToolFilterForActiveTool(activeTool);

  // La herramienta manda sobre el explorador: cada cambio de herramienta o ranura reaplica el filtro automáticamente
  useEffect(() => {
    setSelectedToolType(syncedToolType);
    setSelectedSubfilterKey(null);
  }, [syncedToolType, toolSyncVersion]);

  // Asset seleccionado y vista previa grande
  const [selectedAsset, setSelectedAsset] = useState<EditorAssetRecord | null>(null);
  const [fullPreview, setFullPreview] = useState<FullAssetPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const folderHandles = useMemo(() => {
    const map: Record<string, EditorDirectoryHandleLike | undefined> = {};
    for (const f of folders) {
      map[f.id] = f.handle as unknown as EditorDirectoryHandleLike;
    }
    return map;
  }, [folders]);

  useEffect(() => {
    if (!onFolderHandlesChange) return;
    const grantedOnly: Record<string, EditorDirectoryHandleLike | undefined> = {};
    for (const f of folders) {
      if (permissions[f.id] === 'granted') {
        grantedOnly[f.id] = f.handle as unknown as EditorDirectoryHandleLike;
      }
    }
    onFolderHandlesChange(grantedOnly);
  }, [folders, permissions, onFolderHandlesChange]);

  useEffect(() => {
    if (!onFolderStatusesChange) return;
    const statuses: Record<string, EditorFolderStatusInfo> = {};
    for (const f of folders) {
      statuses[f.id] = {
        id: f.id,
        name: f.name,
        permission: permissions[f.id] || 'prompt'
      };
    }
    onFolderStatusesChange(statuses);
  }, [folders, permissions, onFolderStatusesChange]);

  useEffect(() => {
    onIndexedAssetsChange?.(assets);
  }, [assets, onIndexedAssetsChange]);

  const reloadFromIndexedDb = useCallback(async () => {
    const [folderList, assetList] = await Promise.all([
      reconcileInterruptedFolders(localIndexingManager.getActiveFolderIds()),
      db.editorAssets.toArray()
    ]);
    setFolders(folderList);
    setAssets(assetList);

    const perms: Record<string, FolderPermissionState> = {};
    await Promise.all(
      folderList.map(async (f) => {
        perms[f.id] = await queryFolderPermission(f.handle as unknown as EditorDirectoryHandleLike);
      })
    );
    setPermissions(perms);
    setLoadingDb(false);

    // Reindexar automáticamente carpetas existentes de esquema anterior (Fase 0 -> packs Dungeondraft) si tienen permiso
    if (!localIndexingManager.isIndexing()) {
      const stale = folderList.find(
        (f) =>
          (f.indexSchemaVersion ?? 1) < EDITOR_INDEX_SCHEMA_VERSION &&
          perms[f.id] === 'granted' &&
          f.handle
      );
      if (stale) {
        localIndexingManager
          .startFolderIndex({
            id: stale.id,
            name: stale.name,
            handle: stale.handle as unknown as EditorDirectoryHandleLike
          })
          .catch(() => {});
      }
    }
  }, []);

  // Al montar: cargar datos locales y suscribirse al gestor en segundo plano.
  // Al desmontar ("Volver al tablero"), SOLO nos desuscribimos: el indexado continúa en segundo plano.
  useEffect(() => {
    reloadFromIndexedDb();

    const unsub = localIndexingManager.subscribe({
      onProgress: (progress) => {
        setIndexProgress(progress);
        if (progress) {
          setFolders((prev) =>
            prev.map((f) =>
              f.id === progress.folderId
                ? {
                    ...f,
                    assetCount: progress.savedAssetCount,
                    totalBytes: progress.savedTotalBytes,
                    indexStatus: 'indexing'
                  }
                : f
            )
          );
        }
      },
      onBatchFlushed: (event) => {
        // Actualizar resultados progresivamente tras cada lote sin esperar al final
        setAssets((prev) => {
          if (event.upsertedRecords.length === 0) return prev;
          const byId = new Map(prev.map((a) => [a.id, a]));
          for (const rec of event.upsertedRecords) {
            byId.set(rec.id, rec);
          }
          return Array.from(byId.values());
        });
        setFolders((prev) =>
          prev.map((f) =>
            f.id === event.folderId
              ? {
                  ...f,
                  assetCount: event.assetCount,
                  totalBytes: event.totalBytes,
                  indexStatus: 'indexing'
                }
              : f
          )
        );
      },
      onCompleted: (folderName, res) => {
        reloadFromIndexedDb();
        if (res.cancelled) {
          setStatusMessage(
            `Indexado de «${folderName}» detenido: ${res.totalAssets.toLocaleString('es-ES')} archivos guardados. Puedes continuarlo cuando quieras.`
          );
        } else {
          setStatusMessage(
            `«${folderName}»: ${res.totalAssets.toLocaleString('es-ES')} assets (${res.indexedNew} nuevos, ${res.updated} actualizados, ${res.skippedUnchanged} sin cambios${
              res.removed > 0 ? `, ${res.removed} eliminados` : ''
            }).`
          );
        }
      },
      onError: (folderName, errorMessage) => {
        reloadFromIndexedDb();
        setStatusMessage(`Error al indexar «${folderName}»: ${errorMessage}`);
      }
    });

    return () => {
      unsub();
    };
  }, [reloadFromIndexedDb]);

  // Cargar vista previa grande con dimensiones exactas al seleccionar un asset
  useEffect(() => {
    let cancelled = false;
    let activePreview: FullAssetPreview | null = null;

    if (!selectedAsset) {
      setFullPreview(null);
      setPreviewLoading(false);
      return;
    }

    const perm = permissions[selectedAsset.folderId];
    const handle = perm === 'granted' ? folderHandles[selectedAsset.folderId] : undefined;

    if (!handle) {
      setFullPreview(null);
      setPreviewLoading(false);
      return;
    }

    setPreviewLoading(true);
    localThumbnailService
      .loadFullPreview(selectedAsset, handle)
      .then((res) => {
        if (cancelled) {
          res?.revoke();
          return;
        }
        activePreview = res;
        setFullPreview(res);
        if (res && res.width > 0 && res.height > 0 && (!selectedAsset.width || !selectedAsset.height)) {
          setAssets((prev) =>
            prev.map((a) =>
              a.id === selectedAsset.id ? { ...a, width: res.width, height: res.height } : a
            )
          );
          setSelectedAsset((prev) =>
            prev && prev.id === selectedAsset.id
              ? { ...prev, width: res.width, height: res.height }
              : prev
          );
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
      activePreview?.revoke();
    };
  }, [selectedAsset?.id, permissions, folderHandles]);

  const startFolderIndex = useCallback((folder: EditorFolderRecord) => {
    setStatusMessage(null);
    localIndexingManager
      .startFolderIndex({
        id: folder.id,
        name: folder.name,
        handle: folder.handle as unknown as EditorDirectoryHandleLike
      })
      .catch(() => {
        // Error ya notificado vía listener onError
      });
  }, []);

  const handleAddFolder = async () => {
    setStatusMessage(null);
    try {
      const handle = await pickLocalAssetFolder();
      if (!handle) return;
      const folder = await addLocalAssetFolder(handle);
      setPermissions((prev) => ({ ...prev, [folder.id]: 'granted' }));
      await reloadFromIndexedDb();
      startFolderIndex(folder);
    } catch (err: any) {
      setStatusMessage(err?.message || 'No se pudo conectar la carpeta local.');
    }
  };

  const handleReconnectFolder = useCallback(
    async (folder: EditorFolderRecord): Promise<boolean> => {
      const state = await requestFolderPermission(
        folder.handle as unknown as EditorDirectoryHandleLike
      );
      setPermissions((prev) => ({ ...prev, [folder.id]: state }));
      if (state === 'granted') {
        localThumbnailService.clearFolderCache(folder.id);
        setStatusMessage(`Carpeta «${folder.name}» reconectada.`);
        onFolderReconnected?.(folder.id);
        return true;
      } else {
        setStatusMessage(`Permiso denegado para «${folder.name}».`);
        return false;
      }
    },
    [onFolderReconnected]
  );

  useEffect(() => {
    if (!reconnectFolderRef) return;
    reconnectFolderRef.current = async (folderId: string) => {
      const target = folders.find((f) => f.id === folderId);
      if (!target) return false;
      return handleReconnectFolder(target);
    };
    return () => {
      if (reconnectFolderRef) {
        reconnectFolderRef.current = null;
      }
    };
  }, [reconnectFolderRef, folders, handleReconnectFolder]);

  const handleReindexOrContinueFolder = async (folder: EditorFolderRecord) => {
    let perm = permissions[folder.id];
    if (perm !== 'granted') {
      perm = await requestFolderPermission(folder.handle as unknown as EditorDirectoryHandleLike);
      setPermissions((prev) => ({ ...prev, [folder.id]: perm }));
      if (perm !== 'granted') {
        setStatusMessage(`Necesitas reconectar «${folder.name}» para continuar el indexado.`);
        return;
      }
      localThumbnailService.clearFolderCache(folder.id);
    }
    startFolderIndex(folder);
  };

  const handleRemoveFolder = async (folder: EditorFolderRecord) => {
    if (localIndexingManager.isFolderIndexing(folder.id)) {
      localIndexingManager.cancelActiveIndex();
    }
    await removeLocalAssetFolder(folder.id);
    localThumbnailService.clearFolderCache(folder.id);
    setConfirmRemoveFolderId(null);
    if (selectedFolderId === folder.id) setSelectedFolderId(null);
    if (selectedAsset?.folderId === folder.id) setSelectedAsset(null);
    await reloadFromIndexedDb();
    setStatusMessage(`Carpeta «${folder.name}» desconectada del editor (tus archivos en disco no se han tocado).`);
  };

  const handleSelectAsset = useCallback(
    (asset: EditorAssetRecord) => {
      const now = Date.now();
      setSelectedAsset({ ...asset, lastUsedAt: now });
      markEditorAssetRecentlyUsed(asset.id, now).catch(() => {});
      setAssets((prev) => prev.map((a) => (a.id === asset.id ? { ...a, lastUsedAt: now } : a)));
      onActivateAssetForTool?.(asset);
    },
    [onActivateAssetForTool]
  );

  const handleToggleFavorite = useCallback((asset: EditorAssetRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    toggleEditorAssetFavorite(asset.id)
      .then((nextFav) => {
        setAssets((prev) => prev.map((a) => (a.id === asset.id ? { ...a, isFavorite: nextFav } : a)));
        setSelectedAsset((prev) =>
          prev && prev.id === asset.id ? { ...prev, isFavorite: nextFav } : prev
        );
      })
      .catch(() => {});
  }, []);

  const folderNamesById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const f of folders) map[f.id] = f.name;
    return map;
  }, [folders]);

  const folderScopedAssets = useMemo(
    () => (selectedFolderId ? assets.filter((a) => a.folderId === selectedFolderId) : assets),
    [assets, selectedFolderId]
  );

  const packOptions = useMemo(
    () => buildPackFilterOptions(folderScopedAssets, folderNamesById),
    [folderScopedAssets, folderNamesById]
  );

  const packScopedAssets = useMemo(
    () =>
      selectedPackName
        ? folderScopedAssets.filter(
            (a) => getEffectiveAssetPackName(a, folderNamesById) === selectedPackName
          )
        : folderScopedAssets,
    [folderScopedAssets, selectedPackName, folderNamesById]
  );

  const toolTypeCounts = useMemo(
    () => buildToolTypeCounts(packScopedAssets),
    [packScopedAssets]
  );

  const toolSubfilters = useMemo(
    () => buildToolSubfilters(packScopedAssets, selectedToolType),
    [packScopedAssets, selectedToolType]
  );

  const activeSubfilterLabel = useMemo(
    () => toolSubfilters.find((s) => s.key === selectedSubfilterKey)?.label || null,
    [toolSubfilters, selectedSubfilterKey]
  );

  const contextBanner = useMemo(
    () =>
      getExplorerContextBanner({
        activeTool,
        activeTerrainSlotIndex,
        caveFloorSlotIndex,
        selectedToolType
      }),
    [activeTool, activeTerrainSlotIndex, caveFloorSlotIndex, selectedToolType]
  );

  const filteredAssets = useMemo(
    () =>
      filterEditorAssets(assets, {
        query,
        toolType: selectedToolType,
        subfilterKey: selectedSubfilterKey,
        packName: selectedPackName,
        folderNamesById,
        folderId: selectedFolderId,
        mode
      }),
    [assets, query, selectedToolType, selectedSubfilterKey, selectedPackName, folderNamesById, selectedFolderId, mode]
  );

  const favoriteCount = useMemo(() => assets.filter((a) => a.isFavorite).length, [assets]);
  const recentCount = useMemo(() => assets.filter((a) => Boolean(a.lastUsedAt)).length, [assets]);

  const selectedFolderNeedsReconnect = Boolean(
    selectedAsset && permissions[selectedAsset.folderId] !== 'granted'
  );
  const selectedCachedThumb = selectedAsset
    ? localThumbnailService.getCachedThumbnailSync(selectedAsset.id)
    : null;

  if (collapsed) {
    if (hideWhenCollapsed) {
      return null;
    }
    return (
      <aside
        aria-label="Explorador de assets locales (plegado)"
        style={{ overflowX: 'clip', overscrollBehavior: 'none', touchAction: 'pan-y' }}
        className="w-9 h-full bg-slate-900 border-r border-slate-800 flex flex-col items-center py-2.5 gap-3 shrink-0 select-none overflow-hidden"
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Desplegar explorador de assets (»)"
          aria-label="Desplegar explorador de assets"
          className="w-7 h-7 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
        >
          <ChevronsRight className="w-4 h-4" />
        </button>
        <span
          className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase"
          style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
        >
          Assets ({assets.length})
        </span>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Explorador de assets locales"
      style={{ overflowX: 'clip', overscrollBehavior: 'none', touchAction: 'pan-y' }}
      className="w-[272px] xl:w-[292px] 2xl:w-[340px] max-w-[34vw] min-w-[230px] h-full bg-slate-900 border-r border-slate-800 flex flex-col overflow-hidden shrink-0"
    >
      {/* Cabecera de almacenamiento estrictamente local */}
      <div className="px-2.5 py-2 bg-slate-950/90 border-b border-slate-800 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300 min-w-0">
            <HardDrive className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate" title="Assets locales de este ordenador">
              Assets locales de este ordenador
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span className="text-[10px] font-mono text-slate-400">
              {assets.length.toLocaleString('es-ES')}
            </span>
            {onToggleCollapse && (
              <button
                type="button"
                onClick={onToggleCollapse}
                title="Plegar panel de assets («)"
                aria-label="Plegar panel de assets"
                className="p-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white cursor-pointer"
              >
                <ChevronsLeft className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <p className="text-[10px] text-slate-400 leading-snug">
          Se leen directamente de tus carpetas locales. No se suben a Supabase ni se mezclan con la Biblioteca de partidas.
        </p>

        {/* Aviso en navegadores sin File System Access API (Safari / Firefox) */}
        {!fsSupported ? (
          <div
            role="alert"
            className="rounded-lg bg-rose-950/75 border border-rose-500/70 p-2.5 flex items-start gap-2 text-xs text-rose-100"
          >
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">El editor necesita Chrome o Edge</div>
              <p className="text-[11px] text-rose-200/90 mt-0.5">
                Tu navegador no soporta la File System Access API (showDirectoryPicker) necesaria para leer packs locales grandes sin subirlos a la nube.
              </p>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={Boolean(indexProgress)}
            onClick={handleAddFolder}
            className="w-full py-2 px-3 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors shadow cursor-pointer"
          >
            <FolderPlus className="w-4 h-4" />
            <span>Añadir carpeta de assets</span>
          </button>
        )}

        {/* Lista de carpetas conectadas */}
        {folders.length > 0 && (
          <div className="space-y-1.5 max-h-44 overflow-y-auto pt-0.5">
            {folders.map((folder) => {
              const perm = permissions[folder.id] || 'prompt';
              const isSelectedFolder = selectedFolderId === folder.id;
              const isThisIndexing = indexProgress?.folderId === folder.id;
              const isIncomplete = !isThisIndexing && folder.indexStatus === 'incomplete';

              return (
                <div
                  key={folder.id}
                  className={`rounded-lg border px-2 py-1.5 text-[11px] space-y-1.5 ${
                    isSelectedFolder
                      ? 'bg-sky-950/40 border-sky-500/60'
                      : isIncomplete
                      ? 'bg-amber-950/25 border-amber-600/50'
                      : 'bg-slate-900/90 border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFolderId((curr) => (curr === folder.id ? null : folder.id));
                        setSelectedSubfilterKey(null);
                      }}
                      className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
                      title="Filtrar por esta carpeta"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="font-semibold text-slate-100 truncate">{folder.name}</span>
                    </button>
                    <span className="text-[10px] font-mono text-slate-300 shrink-0">
                      {folder.assetCount.toLocaleString('es-ES')} · {formatBytesHuman(folder.totalBytes)}
                    </span>
                  </div>

                  {/* Aviso de indexado interrumpido + botón Continuar indexado */}
                  {isIncomplete && (
                    <div className="flex items-center justify-between gap-2 rounded bg-amber-950/70 border border-amber-500/50 px-2 py-1 text-[10px] text-amber-200">
                      <span className="font-semibold truncate">
                        Indexado incompleto: {folder.assetCount.toLocaleString('es-ES')} archivos
                      </span>
                      <button
                        type="button"
                        disabled={Boolean(indexProgress)}
                        onClick={() => handleReindexOrContinueFolder(folder)}
                        className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <Play className="w-2.5 h-2.5 fill-current" />
                        <span>Continuar indexado</span>
                      </button>
                    </div>
                  )}

                  {/* Botón Reconectar carpeta en su propia fila para verse entero siempre, incluso con panel estrecho */}
                  {!isThisIndexing && perm !== 'granted' && (
                    <button
                      type="button"
                      onClick={() => handleReconnectFolder(folder)}
                      className="w-full py-1 px-2 rounded bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer shadow-sm"
                    >
                      <span>Reconectar carpeta</span>
                    </button>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-1">
                    {isThisIndexing ? (
                      <span className="text-[10px] text-sky-300 font-medium animate-pulse">
                        ● Indexando…
                      </span>
                    ) : perm !== 'granted' ? (
                      <span className="text-[10px] text-amber-300 font-medium">
                        ● Sin permiso
                      </span>
                    ) : (
                      <span className="text-[10px] text-emerald-400 font-medium">● Conectada</span>
                    )}

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={Boolean(indexProgress)}
                        onClick={() => handleReindexOrContinueFolder(folder)}
                        className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-300 text-[10px] flex items-center gap-1 cursor-pointer"
                        title="Reindexado incremental (solo nuevos o modificados)"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Reindexar</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(indexProgress) && !isThisIndexing}
                        onClick={() =>
                          setConfirmRemoveFolderId((curr) => (curr === folder.id ? null : folder.id))
                        }
                        className="p-1 rounded bg-slate-800 hover:bg-rose-900/70 disabled:opacity-40 text-slate-400 hover:text-rose-200 cursor-pointer"
                        title="Desconectar carpeta del índice"
                        aria-label={`Quitar carpeta ${folder.name}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {confirmRemoveFolderId === folder.id && (
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800 text-[10px] text-amber-200">
                      <span>¿Quitar del índice? (No borra archivos reales)</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveFolderId(null)}
                          className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 cursor-pointer"
                        >
                          No
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveFolder(folder)}
                          className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-semibold cursor-pointer"
                        >
                          Sí, quitar
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Progreso de indexado en segundo plano + botón Cancelar */}
        {indexProgress && (
          <div className="rounded-lg bg-sky-950/50 border border-sky-500/50 p-2 space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-sky-200 truncate">
                Indexando «{indexProgress.folderName}»…
              </span>
              <button
                type="button"
                onClick={() => localIndexingManager.cancelActiveIndex()}
                className="px-2 py-0.5 rounded bg-rose-700 hover:bg-rose-600 text-white text-[10px] font-semibold cursor-pointer shrink-0"
              >
                Cancelar
              </button>
            </div>
            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div className="h-full w-full bg-sky-500 animate-pulse" />
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-300 font-mono">
              <span>Leídos: {indexProgress.scannedFiles.toLocaleString('es-ES')}</span>
              <span>
                Guardados: {indexProgress.savedAssetCount.toLocaleString('es-ES')} · +{indexProgress.indexedNew} nuevos
              </span>
            </div>
            <div className="text-[10px] text-sky-300/80">
              Si vuelves al tablero, el indexado sigue en segundo plano.
            </div>
            {indexProgress.currentPath && (
              <div className="text-[10px] text-slate-400 truncate" title={indexProgress.currentPath}>
                {indexProgress.currentPath}
              </div>
            )}
          </div>
        )}

        {statusMessage && !indexProgress && (
          <div className="rounded bg-slate-900 border border-slate-700 px-2 py-1 text-[10px] text-slate-300 flex items-center justify-between gap-2">
            <span className="truncate" title={statusMessage}>
              {statusMessage}
            </span>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="text-slate-500 hover:text-white shrink-0 cursor-pointer"
              aria-label="Cerrar aviso"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>

      {/* Buscador instantáneo y pestañas Todos / Favoritos / Recientes */}
      <div className="px-3 py-2 bg-slate-900 border-b border-slate-800 space-y-2 shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            aria-label="Buscar assets locales"
            placeholder="Buscar por nombre, carpeta o etiqueta..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-8 pr-7 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Limpiar búsqueda"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1 text-[11px]">
          <button
            type="button"
            onClick={() => setMode('all')}
            className={`py-1 px-2 rounded-md font-semibold transition-colors cursor-pointer ${
              mode === 'all'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
            }`}
          >
            Todos
          </button>
          <button
            type="button"
            onClick={() => setMode('favorites')}
            className={`py-1 px-2 rounded-md font-semibold transition-colors flex items-center justify-center gap-1 cursor-pointer ${
              mode === 'favorites'
                ? 'bg-amber-600 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
            }`}
          >
            <Star className="w-3 h-3" />
            <span>Favoritos ({favoriteCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('recent')}
            className={`py-1 px-2 rounded-md font-semibold transition-colors flex items-center justify-center gap-1 cursor-pointer ${
              mode === 'recent'
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
            }`}
          >
            <Clock className="w-3 h-3" />
            <span>Recientes ({recentCount})</span>
          </button>
        </div>
      </div>

      {/* Banda contextual: la herramienta activa manda sobre el explorador */}
      <div className="px-2.5 py-1.5 bg-sky-950/60 border-b border-sky-800/60 flex items-center justify-between gap-2 text-[11px] shrink-0">
        <span className="font-semibold text-sky-100 leading-snug min-w-0">
          {contextBanner}
        </span>
        {selectedToolType !== 'All' ? (
          <button
            type="button"
            onClick={() => {
              setSelectedToolType('All');
              setSelectedSubfilterKey(null);
            }}
            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-semibold text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Ver todo
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setSelectedToolType(syncedToolType);
              setSelectedSubfilterKey(null);
            }}
            className="px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-500 text-[10px] font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            Solo {TOOL_TYPE_LABELS_ES[syncedToolType]}
          </button>
        )}
      </div>

      {/* Filtro único: 1) Tipo de herramienta arriba */}
      {folderScopedAssets.length > 0 && (
        <div className="px-2.5 py-1.5 bg-slate-950/60 border-b border-slate-800 flex flex-wrap gap-1 text-[10px] shrink-0">
          <button
            type="button"
            onClick={() => {
              setSelectedToolType('All');
              setSelectedSubfilterKey(null);
            }}
            className={`px-2 py-0.5 rounded-full font-semibold cursor-pointer transition-colors ${
              selectedToolType === 'All'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-800/90 hover:bg-slate-700 text-slate-300'
            }`}
          >
            Ver todo
          </button>
          {toolTypeCounts
            .filter((n) => n.count > 0)
            .map((node) => (
              <button
                key={node.toolType}
                type="button"
                onClick={() => {
                  setSelectedToolType((curr) => (curr === node.toolType ? 'All' : node.toolType));
                  setSelectedSubfilterKey(null);
                }}
                className={`px-2 py-0.5 rounded-full font-semibold cursor-pointer transition-colors ${
                  selectedToolType === node.toolType
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-800/90 hover:bg-slate-700 text-slate-300'
                }`}
              >
                {TOOL_TYPE_LABELS_ES[node.toolType]} ({node.count})
              </button>
            ))}
        </div>
      )}

      {/* Filtro por pack (FA Starter, DnDungeon...) para no mezclar estilos */}
      {packOptions.length > 0 && (
        <div className="px-2.5 py-1.5 border-b border-slate-800 bg-slate-950/60 flex items-center gap-1.5 text-[10px] shrink-0">
          <span className="text-slate-400 font-semibold shrink-0">Pack:</span>
          <select
            aria-label="Filtrar Biblioteca avanzada por pack"
            value={selectedPackName || ''}
            onChange={(e) => {
              setSelectedPackName(e.target.value || null);
              setSelectedSubfilterKey(null);
            }}
            className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded-md px-1.5 py-1 text-[10px] text-slate-200 focus:outline-none focus:border-sky-500 cursor-pointer"
          >
            <option value="">Todos ({folderScopedAssets.length})</option>
            {packOptions.map((pack) => (
              <option key={pack.name} value={pack.name}>
                {pack.name} ({pack.count})
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Filtro único: 2) Subcategorías y etiquetas del tipo seleccionado (de carpetas y .dungeondraft_tags) */}
      {toolSubfilters.length > 0 && (
        <div className="border-b border-slate-800 bg-slate-950/45 shrink-0">
          <button
            type="button"
            onClick={() => setSubfiltersOpen((v) => !v)}
            className="w-full px-2.5 py-1 flex items-center justify-between text-[10px] font-semibold text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <span>
              Subcategorías y etiquetas ({toolSubfilters.length})
            </span>
            {subfiltersOpen ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>

          {subfiltersOpen && (
            <div className="px-2.5 pb-2 max-h-24 overflow-y-auto overflow-x-hidden flex flex-wrap gap-1 text-[10px]">
              <button
                type="button"
                onClick={() => setSelectedSubfilterKey(null)}
                className={`px-2 py-0.5 rounded-md font-medium cursor-pointer transition-colors ${
                  selectedSubfilterKey === null
                    ? 'bg-sky-600/35 border border-sky-400/70 text-sky-100'
                    : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                }`}
              >
                Todas
              </button>
              {toolSubfilters.slice(0, 48).map((sub) => {
                const active = selectedSubfilterKey === sub.key;
                return (
                  <button
                    key={sub.key}
                    type="button"
                    onClick={() => setSelectedSubfilterKey((curr) => (curr === sub.key ? null : sub.key))}
                    className={`px-2 py-0.5 rounded-md font-medium cursor-pointer transition-colors ${
                      active
                        ? 'bg-amber-600/40 border border-amber-400 text-amber-100'
                        : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white hover:border-slate-600'
                    }`}
                  >
                    {sub.label} <span className="opacity-70 font-mono">{sub.count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Contador de resultados limpio (sin mezclar categorías obsoletas) */}
      <div className="px-2.5 py-1 bg-slate-950/70 border-b border-slate-800/80 flex items-center justify-between text-[10px] text-slate-400 shrink-0">
        <span className="truncate">
          <strong className="text-slate-200 font-mono">{filteredAssets.length.toLocaleString('es-ES')}</strong>
          {selectedToolType !== 'All' ? ` · ${TOOL_TYPE_LABELS_ES[selectedToolType]}` : ' assets'}
          {activeSubfilterLabel ? ` · ${activeSubfilterLabel}` : ''}
        </span>
        {(selectedSubfilterKey || selectedFolderId || query) && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setSelectedSubfilterKey(null);
              setSelectedFolderId(null);
            }}
            className="text-sky-400 hover:text-sky-300 cursor-pointer shrink-0 ml-2"
          >
            Limpiar
          </button>
        )}
      </div>

      {/* Cuadrícula virtualizada de miniaturas */}
      {loadingDb ? (
        <div className="flex-1 flex items-center justify-center text-xs text-slate-400">
          Cargando índice local…
        </div>
      ) : filteredAssets.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-xs text-slate-400 space-y-2">
          <FolderOpen className="w-8 h-8 text-slate-600" />
          {indexProgress ? (
            <>
              <p className="font-semibold text-sky-300">
                Indexando «{indexProgress.folderName}»…
              </p>
              <p className="text-[11px] text-slate-400">
                Los assets aparecerán aquí automáticamente en cuanto se guarde el primer lote.
              </p>
            </>
          ) : folders.length === 0 ? (
            <>
              <p className="font-semibold text-slate-300">Aún no hay carpetas conectadas</p>
              <p className="text-[11px] text-slate-500">
                Pulsa «Añadir carpeta de assets» para indexar tus packs locales (Forgotten Adventures, etc.) sin subir nada a la nube.
              </p>
            </>
          ) : assets.length === 0 ? (
            <>
              <p className="font-semibold text-slate-300">Aún no hay imágenes indexadas</p>
              <p className="text-[11px] text-slate-500">
                Pulsa «Continuar indexado» o «Reindexar» en la carpeta conectada para cargar sus imágenes.
              </p>
            </>
          ) : (
            <p>Ningún asset coincide con los filtros actuales.</p>
          )}
        </div>
      ) : (
        <VirtualizedAssetGrid
          assets={filteredAssets}
          folderHandles={folderHandles}
          folderPermissions={permissions}
          selectedAssetId={selectedAsset?.id || null}
          onSelectAsset={handleSelectAsset}
          onToggleFavorite={handleToggleFavorite}
        />
      )}

      {/* Vista previa grande con dimensiones */}
      {selectedAsset && (
        <div className="border-t border-slate-700 bg-slate-950 p-3 space-y-2 shrink-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-bold text-white truncate" title={selectedAsset.cleanName}>
                {selectedAsset.cleanName}
              </div>
              <div className="text-[10px] text-slate-400 truncate" title={selectedAsset.relativePath}>
                {selectedAsset.relativePath}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={(e) => handleToggleFavorite(selectedAsset, e)}
                className={`p-1 rounded cursor-pointer ${
                  selectedAsset.isFavorite
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:text-amber-300'
                }`}
                title="Favorito"
              >
                <Star className={`w-3.5 h-3.5 ${selectedAsset.isFavorite ? 'fill-current' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setSelectedAsset(null)}
                className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Cerrar vista previa"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div
            className="h-44 rounded-lg border border-slate-800 flex items-center justify-center p-2 overflow-hidden relative"
            style={{
              backgroundImage:
                'linear-gradient(45deg, #1e293b 25%, transparent 25%), linear-gradient(-45deg, #1e293b 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1e293b 75%), linear-gradient(-45deg, transparent 75%, #1e293b 75%)',
              backgroundSize: '16px 16px',
              backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
              backgroundColor: '#0f172a'
            }}
          >
            {previewLoading ? (
              <span className="text-[11px] text-slate-400">Cargando vista previa…</span>
            ) : fullPreview ? (
              <img
                src={fullPreview.url}
                alt={selectedAsset.cleanName}
                className="max-w-full max-h-full object-contain"
              />
            ) : selectedCachedThumb ? (
              <img
                src={selectedCachedThumb.url}
                alt={selectedAsset.cleanName}
                className="max-w-full max-h-full object-contain opacity-85"
              />
            ) : (
              <span className="text-[11px] text-slate-400">
                {selectedFolderNeedsReconnect
                  ? 'Reconecta la carpeta para ver la imagen a tamaño completo'
                  : 'Sin vista previa disponible'}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-300">
            <span>
              Dimensiones:{' '}
              <strong className="text-white">
                {fullPreview?.width || selectedAsset.width
                  ? `${fullPreview?.width || selectedAsset.width} × ${fullPreview?.height || selectedAsset.height} px`
                  : '—'}
              </strong>
            </span>
            <span>
              Tamaño: <strong className="text-white">{formatBytesHuman(selectedAsset.sizeBytes)}</strong>
            </span>
            <div className="flex items-center gap-1">
              <span className="px-1.5 py-0.5 rounded bg-indigo-950 border border-indigo-600/60 text-indigo-200 font-sans font-semibold">
                {TOOL_TYPE_LABELS_ES[getEffectiveAssetToolType(selectedAsset)]}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 font-sans font-semibold">
                {selectedAsset.category}
              </span>
            </div>
          </div>

          {onActivateAssetForTool && activateButtonLabel && (
            <button
              type="button"
              onClick={() => onActivateAssetForTool(selectedAsset)}
              className="w-full py-1 px-2 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold cursor-pointer"
            >
              {activateButtonLabel}
            </button>
          )}

          {selectedAsset.tags.length > 0 && (
            <div className="flex flex-wrap gap-1 max-h-12 overflow-y-auto">
              {selectedAsset.tags.slice(0, 12).map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setQuery(tag)}
                  className="px-1.5 py-0.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[10px] text-slate-400 hover:text-sky-300 cursor-pointer"
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
