import React, { useEffect, useMemo, useState, useRef } from 'react';
import {
  getAllAssets,
  updateAssetName,
  saveAsset,
  saveAssetWithDedupInfo
} from '../../../db/dexie';
import { AssetItem, GameState } from '../../../types/game';
import { useGameStore } from '../../../stores/useGameStore';
import { Search, Upload, Trash2, Edit2, Check, Plus, Film, Cloud, CloudOff, RefreshCw, AlertTriangle, KeyRound, Volume2, Play, Eye, EyeOff } from 'lucide-react';
import { buildLightEntityFromMapLight, parseUVTT } from '../../../modules/import/uvttParser';
import {
  isRoofAssetTags,
  migrateLegacyBase64RoofsInMapData,
  persistParsedUvttRoofAssets
} from '../../../modules/import/roofAssets';
import { prepareBoardEntitiesForPlacedMap } from '../../../modules/import/mapEditorToLibraryBridge';
import { Entity } from '../../../types/entity';
import { parseColor, colorToHex } from '../../../utils/color';
import { cloudSync, formatStorageBytes, SyncStatus } from '../../../modules/sync/cloudSync';
import {
  fetchOtherSavedGamesForLibrary,
  formatCloudAssetDate,
  getAssetCleanupCategory,
  onCloudStorageChanged,
  toggleAssetKeepProtection
} from '../../../modules/sync/cloudStorageCleanup';
import {
  buildLibraryAssetUsageIndex,
  countAssetsByNormalizedName,
  getEntityWorldCenter,
  isInternalMetadataTag,
  resolveAssetProtection
} from '../../../modules/sync/assetProtection';
import { authManager } from '../../../modules/auth/authManager';
import { AuthModal } from './AuthModal';
import { StorageIndicator } from './StorageIndicator';
import { PlayerCharactersSection } from './PlayerCharactersSection';
import { getMediaDimensions, persistAssetDimensions } from '../../../utils/mediaDimensions';
import { cleanTokenName } from '../../../utils/tokenName';
import { snapEntityCenterToGrid } from '../../../pixi/utils/coordinates';
import { tokenFootprintRegistry } from '../../../pixi/utils/tokenFootprintRegistry';
import { findBestiaryMatchForTokenName, loadBestiary } from '../../../modules/dtp/bestiaryService';
import { useUIStore } from '../../../stores/useUIStore';
import { shouldTrimAsset, trimTokenImage } from '../../../utils/tokenImageTrimmer';
import {
  SFX_CATEGORIES,
  SfxCategoryId,
  extractSfxCategoryFromTags,
  isCustomSfxAsset
} from '../../../modules/audio/sfxCatalog';
import { sfxManager } from '../../../modules/audio/sfxManager';
import { setCustomSfxAssetCategory, uploadCustomSfxAsset } from '../../../modules/audio/sfxUpload';
import { CustomSfxUploadModal } from './CustomSfxUploadModal';
import {
  loadMasterSectionExpanded,
  resolveSpoilerListVisibility,
  saveMasterSectionExpanded
} from '../../../modules/settings/masterSpoilerGuard';

export type LibraryTypeFilter = 'all' | 'map' | 'image' | 'video' | 'audio';

export const LIBRARY_TYPE_FILTER_OPTIONS: ReadonlyArray<{
  id: LibraryTypeFilter;
  label: string;
}> = [
  { id: 'all', label: 'Todo' },
  { id: 'map', label: 'Mapas' },
  { id: 'image', label: 'Imágenes/tokens' },
  { id: 'video', label: 'Vídeos' },
  { id: 'audio', label: 'Audio' }
];

export function countLibraryAssetsByType(
  assets: readonly AssetItem[]
): Record<LibraryTypeFilter, number> {
  const counts: Record<LibraryTypeFilter, number> = {
    all: assets.length,
    map: 0,
    image: 0,
    video: 0,
    audio: 0
  };
  for (const asset of assets) {
    const cat = getAssetCleanupCategory(asset.type, asset.mimeType);
    counts[cat] += 1;
  }
  return counts;
}

export function filterLibraryAssets(
  assets: readonly AssetItem[],
  typeFilter: LibraryTypeFilter,
  searchQuery: string
): AssetItem[] {
  const q = searchQuery.trim().toLowerCase();
  return assets.filter((asset) => {
    if (typeFilter !== 'all') {
      const cat = getAssetCleanupCategory(asset.type, asset.mimeType);
      if (cat !== typeFilter) return false;
    }
    if (!q) return true;
    if ((asset.name || '').toLowerCase().includes(q)) return true;
    if (
      Array.isArray(asset.tags) &&
      asset.tags.some((t) => !isInternalMetadataTag(t) && t.toLowerCase().includes(q))
    ) {
      return true;
    }
    return false;
  });
}

export interface LibraryTabProps {
  /** Opcional (útil para tests SSR): lista inicial de assets sin esperar a IndexedDB. */
  initialAssets?: AssetItem[];
  /** Opcional (útil para tests SSR): otras partidas guardadas precargadas. */
  initialOtherSavedGames?: Array<{ name: string; game: Partial<GameState> }>;
  /** Opcional (útil para tests SSR): forzar estado inicial desplegado/plegado. */
  initialExpanded?: boolean;
  /** Opcional (útil para tests SSR): texto de búsqueda inicial. */
  initialSearchQuery?: string;
  /** Opcional (útil para tests SSR): filtro por tipo inicial. */
  initialTypeFilter?: LibraryTypeFilter;
  /** Opcional (útil para tests SSR): forzar si los mapas están revelados en vista "Todo". */
  initialMapsRevealed?: boolean;
}

export const LibraryTab: React.FC<LibraryTabProps> = ({
  initialAssets,
  initialOtherSavedGames,
  initialExpanded,
  initialSearchQuery,
  initialTypeFilter,
  initialMapsRevealed
}) => {
  const [assets, setAssets] = useState<AssetItem[]>(() => initialAssets ?? []);
  const [otherSavedGames, setOtherSavedGames] = useState<
    Array<{ name: string; game: Partial<GameState> }>
  >(() => initialOtherSavedGames ?? []);
  const [togglingPinId, setTogglingPinId] = useState<string | null>(null);
  const focusCycleRef = useRef<Record<string, number>>({});
  const [searchQuery, setSearchQuery] = useState(() => initialSearchQuery ?? '');
  const [typeFilter, setTypeFilter] = useState<LibraryTypeFilter>(() => initialTypeFilter ?? 'all');
  const [isLibraryExpanded, setIsLibraryExpanded] = useState<boolean>(() =>
    typeof initialExpanded === 'boolean' ? initialExpanded : loadMasterSectionExpanded('library')
  );
  const toggleLibraryExpanded = (next: boolean) => {
    setIsLibraryExpanded(saveMasterSectionExpanded('library', next));
  };
  const [areLibraryMapsRevealed, setAreLibraryMapsRevealed] = useState<boolean>(() =>
    typeof initialMapsRevealed === 'boolean'
      ? initialMapsRevealed
      : loadMasterSectionExpanded('library-maps')
  );
  const toggleLibraryMapsRevealed = (next: boolean) => {
    setAreLibraryMapsRevealed(saveMasterSectionExpanded('library-maps', next));
  };
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [syncStatus, setSyncStatus] = useState<SyncStatus>(cloudSync.getStatus());
  const [currentUser, setCurrentUser] = useState(authManager.getUser());
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [assetToDelete, setAssetToDelete] = useState<AssetItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [newSfxCategory, setNewSfxCategory] = useState<SfxCategoryId>('momentos');
  const [pendingSfxFile, setPendingSfxFile] = useState<File | null>(null);
  const sfxFileInputRef = useRef<HTMLInputElement>(null);

  const game = useGameStore((s) => s.game);
  const addEntity = useGameStore((s) => s.addEntity);
  const setMasterCamera = useGameStore((s) => s.setMasterCamera);
  const selectEntity = useUIStore((s) => s.selectEntity);

  const loadAssets = async () => {
    const rawList = await getAllAssets();
    // Excluir assets con la etiqueta effect, category:* o map-roof (sub-assets de tejados de mapas)
    const list = rawList.filter(
      (a) =>
        !a.tags?.includes('effect') &&
        !a.tags?.some((t) => t.startsWith('category:')) &&
        !isRoofAssetTags(a.tags)
    );
    setAssets(list);
  };

  const loadOtherSavedGames = async () => {
    try {
      const others = await fetchOtherSavedGamesForLibrary(game.id, game.cloudSavedId);
      setOtherSavedGames(others);
    } catch {
      // ignore read errors
    }
  };

  useEffect(() => {
    if (initialAssets) return;
    loadAssets();
  }, []);

  useEffect(() => {
    if (initialOtherSavedGames) return;
    loadOtherSavedGames();
  }, [game.id, game.cloudSavedId, currentUser]);

  useEffect(() => {
    const unbindSync = cloudSync.onStatusChange((status) => {
      setSyncStatus(status);
    });
    const unbindAuth = authManager.onAuthStateChange((user) => {
      setCurrentUser(user);
      if (!initialAssets) loadAssets();
      if (!initialOtherSavedGames) loadOtherSavedGames();
    });
    const unbindStorage = onCloudStorageChanged(() => {
      if (!initialAssets) loadAssets();
      if (!initialOtherSavedGames) loadOtherSavedGames();
    });
    return () => {
      unbindSync();
      unbindAuth();
      unbindStorage();
    };
  }, []);

  const usageIndex = useMemo(
    () => buildLibraryAssetUsageIndex(game, otherSavedGames),
    [game, otherSavedGames]
  );

  const duplicateNameCounts = useMemo(
    () => countAssetsByNormalizedName(assets),
    [assets]
  );

  const typeCounts = useMemo(() => countLibraryAssetsByType(assets), [assets]);

  const handleFocusOnBoard = (asset: AssetItem, boardEntityIds: string[]) => {
    if (boardEntityIds.length === 0) return;
    const prevIdx = focusCycleRef.current[asset.id] ?? -1;
    const nextIdx = (prevIdx + 1) % boardEntityIds.length;
    focusCycleRef.current[asset.id] = nextIdx;

    const targetId = boardEntityIds[nextIdx];
    const ent = game.entities.find((e) => e.id === targetId);
    if (!ent) return;

    selectEntity(ent.id);
    const center = getEntityWorldCenter(ent, asset);
    setMasterCamera({ x: center.x, y: center.y });
  };

  const handleTogglePin = async (
    asset: AssetItem,
    protectionMode: 'manual' | 'auto' | 'none',
    hasAutoReason: boolean
  ) => {
    if (togglingPinId) return;
    setTogglingPinId(asset.id);
    try {
      const nextTags = await toggleAssetKeepProtection(
        asset.id,
        asset.tags,
        protectionMode,
        hasAutoReason
      );
      setAssets((prev) =>
        prev.map((a) => (a.id === asset.id ? { ...a, tags: nextTags } : a))
      );
    } finally {
      setTogglingPinId(null);
    }
  };

  const handleStartEdit = (asset: AssetItem) => {
    setEditingId(asset.id);
    setEditName(asset.name);
  };

  const handleSaveEdit = async (id: string) => {
    if (editName.trim()) {
      await updateAssetName(id, editName.trim());
      await loadAssets();
    }
    setEditingId(null);
  };

  const handleConfirmDelete = async () => {
    if (!assetToDelete) return;
    setIsDeleting(true);
    try {
      await cloudSync.deleteAssetComplete(assetToDelete.id);
      await loadAssets();
      setAssetToDelete(null);
    } catch (err) {
      console.error('Error al borrar asset:', err);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleAddToBoard = async (asset: AssetItem) => {
    const isMap = asset.type === 'map';
    if (isMap && asset.mapData?.roofs?.some((r) => typeof r.image === 'string' && r.image.length > 0)) {
      const migrated = await migrateLegacyBase64RoofsInMapData(asset.id, asset.name, asset.mapData);
      if (migrated.migrated && migrated.mapData) {
        asset = { ...asset, mapData: migrated.mapData };
        await saveAsset(asset);
      }
    }
    const currentGridSize = game.grid.size || 70;

    let posX = game.masterCamera.x;
    let posY = game.masterCamera.y;
    let scale = 1;

    if (isMap) {
      const existingMaps = game.entities.filter((e) => e.type === 'map');
      const ppg = (asset as any).mapData?.pixelsPerGrid || (asset.width ? asset.width / 10 : 70);
      const effectiveGridSize = existingMaps.length === 0 ? ppg : currentGridSize;
      scale = existingMaps.length === 0 ? 1 : effectiveGridSize / ppg;
      const mapW = (asset.width || 1000) * scale;
      const mapH = (asset.height || 1000) * scale;

      posX = game.masterCamera.x - mapW / 2;
      posY = game.masterCamera.y - mapH / 2;
      if (effectiveGridSize > 0) {
        posX = Math.round(posX / effectiveGridSize) * effectiveGridSize;
        posY = Math.round(posY / effectiveGridSize) * effectiveGridSize;
      }

      const isOverlapping = existingMaps.some((m) => {
        const mW = (m.mapData?.gridWidth ?? 10) * (m.mapData?.pixelsPerGrid ?? 70) * m.scaleX;
        const mH = (m.mapData?.gridHeight ?? 10) * (m.mapData?.pixelsPerGrid ?? 70) * m.scaleY;
        return !(posX + mapW <= m.x || posX >= m.x + mW || posY + mapH <= m.y || posY >= m.y + mH);
      });

      if (isOverlapping && existingMaps.length > 0) {
        let maxRight = -Infinity;
        let refY = posY;
        for (const m of existingMaps) {
          const mW = (m.mapData?.gridWidth ?? 10) * (m.mapData?.pixelsPerGrid ?? 70) * m.scaleX;
          const right = m.x + mW;
          if (right > maxRight) {
            maxRight = right;
            refY = m.y;
          }
        }
        posX = Math.round((maxRight + currentGridSize * 2) / effectiveGridSize) * effectiveGridSize;
        posY = Math.round(refY / effectiveGridSize) * effectiveGridSize;
      }
    } else {
      // Token: lado mayor ocupa 1 casilla y centrado en la cuadrícula
      let assetW = asset.width;
      let assetH = asset.height;
      if ((!assetW || !assetH) && asset.blob) {
        const dims = await getMediaDimensions(asset.blob);
        if (dims) {
          assetW = dims.width;
          assetH = dims.height;
          persistAssetDimensions(asset.id, dims.width, dims.height);
        }
      }
      const maxDim = Math.max(assetW || 70, assetH || 70);
      scale = maxDim > 0 ? currentGridSize / maxDim : 1;
      if (assetW && assetH) {
        tokenFootprintRegistry.setAssetDimensions(asset.id, assetW, assetH);
      }
      const snappedPos = snapEntityCenterToGrid(
        { x: game.masterCamera.x, y: game.masterCamera.y },
        { type: 'token', assetId: asset.id, scaleX: scale, scaleY: scale },
        currentGridSize,
        { sizeInCells: 1 }
      );
      posX = snappedPos.x;
      posY = snappedPos.y;
    }

    const newEntity: Entity = {
      id: `entity_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      type: isMap ? 'map' : 'token',
      name: isMap ? asset.name : cleanTokenName(asset.name),
      assetId: asset.id,
      x: posX,
      y: posY,
      rotation: 0,
      scaleX: scale,
      scaleY: scale,
      zIndex: isMap ? 0 : 10,
      visibleToPlayers: isMap, // Mapas visibles, tokens ocultos por defecto
      locked: false,
      mapData: isMap && asset.mapData?.portals && asset.mapData.portals.length > 0
        ? { ...asset.mapData, portals: [] }
        : asset.mapData,
      side: isMap ? undefined : 'neutral',
      vision: isMap ? undefined : { active: false, brightRangeInSquares: 6, dimRangeInSquares: 2, hardness: 0.5, illuminates: true },
      statuses: []
    };

    if (isMap) {
      const prepared = prepareBoardEntitiesForPlacedMap({
        existingEntities: game.entities,
        newMapEntity: newEntity,
        placedAsset: asset,
        allAssets: assets
      });
      const updateEntity = useGameStore.getState().updateEntity;
      for (const upd of prepared.cleanedExistingMapUpdates) {
        updateEntity(upd.id, { mapData: upd.mapData });
      }
      addEntity(prepared.newMapEntity);
    } else {
      addEntity(newEntity);
    }

    // Si el token añadido desde la Biblioteca coincide con una criatura del bestiario, sugerir vinculación
    if (!isMap) {
      loadBestiary()
        .then((res) => {
          const match = findBestiaryMatchForTokenName(newEntity.name, res.monsters);
          if (match) {
            useUIStore.getState().setDtpBestiaryPrompt({
              entityId: newEntity.id,
              entityName: newEntity.name,
              monster: match
            });
          }
        })
        .catch(() => {});
    }

    // Convertir portales UVTT en puertas interactivas
    if (isMap && asset.mapData?.portals && asset.mapData.portals.length > 0) {
      for (let pIdx = 0; pIdx < asset.mapData.portals.length; pIdx++) {
        const portal = asset.mapData.portals[pIdx];
        if (portal.bounds && portal.bounds.length >= 2) {
          const b0 = portal.bounds[0];
          const b1 = portal.bounds[1];
          const length = Math.hypot(b1.x - b0.x, b1.y - b0.y);
          const rot = Math.atan2(b1.y - b0.y, b1.x - b0.x);
          const centerX = (b0.x + b1.x) / 2;
          const centerY = (b0.y + b1.y) / 2;

          const doorEntity: Entity = {
            id: `door_${Date.now()}_${pIdx}_${Math.random().toString(36).substring(2, 6)}`,
            type: 'door',
            name: `Puerta ${pIdx + 1}`,
            x: centerX,
            y: centerY,
            rotation: rot,
            scaleX: 1,
            scaleY: 1,
            zIndex: 40,
            visibleToPlayers: true,
            locked: false,
            mapId: newEntity.id,
            door: {
              isOpen: !portal.closed,
              isLocked: !!portal.locked,
              length: length,
              p1: b0,
              p2: b1,
              openAngle: Math.PI / 2
            }
          };
          addEntity(doorEntity);
        }
      }
    }

    // Convertir luces UVTT en entidades de luz interactivas (con posición escalada y radios exactos)
    if (isMap && asset.mapData?.lights && asset.mapData.lights.length > 0) {
      const ppg = asset.mapData.pixelsPerGrid || 70;
      for (let lIdx = 0; lIdx < asset.mapData.lights.length; lIdx++) {
        const lgt = asset.mapData.lights[lIdx];
        const lightEntity = buildLightEntityFromMapLight(lgt, lIdx, newEntity, ppg);
        addEntity(lightEntity);
      }
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploadError(null);

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const name = file.name;
      const lower = name.toLowerCase();

      try {
        if (
          file.type.startsWith('audio/') ||
          lower.endsWith('.mp3') ||
          lower.endsWith('.ogg') ||
          lower.endsWith('.wav') ||
          lower.endsWith('.flac') ||
          lower.endsWith('.m4a')
        ) {
          // Si viene un único audio, abrir la vista previa con recorte, normalización y escucha previa
          if (files.length === 1) {
            setPendingSfxFile(file);
            break;
          }
          const res = await uploadCustomSfxAsset(file, newSfxCategory, name);
          if (!res.ok && res.error) {
            setUploadError(res.error);
          }
        } else if (lower.endsWith('.uvtt') || lower.endsWith('.dd2vtt') || lower.endsWith('.df2vtt')) {
          const text = await file.text();
          const parsed = parseUVTT(text);
          const mapAssetId = `map_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
          const mapName = name.replace(/\.[^/.]+$/, '');
          const mapDataWithRoofAssets = await persistParsedUvttRoofAssets(
            mapAssetId,
            mapName,
            parsed
          );
          const asset: AssetItem = {
            id: mapAssetId,
            name: mapName,
            type: 'map',
            mimeType: parsed.mimeType,
            blob: parsed.imageBlob,
            createdAt: Date.now(),
            width: parsed.widthPx,
            height: parsed.heightPx,
            mapData: mapDataWithRoofAssets
          };
          const savedMap = await saveAssetWithDedupInfo(asset);
          if (!savedMap.deduplicated) {
            cloudSync.enqueueUpload(savedMap.id);
          } else {
            useUIStore
              .getState()
              .addToast(`«${mapName}» ya existía en la Biblioteca: reutilizado sin duplicar.`, 'info', 3000);
          }
        } else {
          let type: 'image' | 'gif' | 'video' = 'image';
          if (file.type.includes('gif') || lower.endsWith('.gif')) type = 'gif';
          if (file.type.includes('video') || lower.endsWith('.mp4') || lower.endsWith('.webm')) type = 'video';

          let finalBlob: Blob = file;
          let mimeType = file.type || 'image/png';
          let width: number | undefined;
          let height: number | undefined;

          // Si es PNG, WebP o GIF estático, recortar márgenes transparentes a un cuadrado centrado con 4 % de margen
          const canTrim = await shouldTrimAsset(file, file.type, name);
          if (canTrim) {
            const trimmed = await trimTokenImage(file);
            if (trimmed) {
              finalBlob = trimmed.blob;
              width = trimmed.width;
              height = trimmed.height;
              mimeType = 'image/png';
              type = 'image';
            }
          }

          if (!width || !height) {
            try {
              const dims = await getMediaDimensions(finalBlob);
              if (dims) {
                width = dims.width;
                height = dims.height;
              }
            } catch {
              // Si falla la decodificación previa, continuar
            }
          }

          const asset: AssetItem = {
            id: `asset_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            name: name.replace(/\.[^/.]+$/, ''),
            type,
            mimeType,
            blob: finalBlob,
            createdAt: Date.now(),
            width,
            height
          };
          const saved = await saveAssetWithDedupInfo(asset);
          if (!saved.deduplicated) {
            if (cloudSync.isCloudEligible(type)) {
              cloudSync.enqueueUpload(saved.id);
            }
          } else {
            useUIStore
              .getState()
              .addToast(`«${asset.name}» ya existía en la Biblioteca: reutilizado sin duplicar.`, 'info', 3000);
          }
        }
      } catch (err) {
        console.error('Error al subir asset:', err);
      }
    }

    await loadAssets();
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (sfxFileInputRef.current) sfxFileInputRef.current.value = '';
  };

  const handleChangeSfxCategory = async (assetId: string, cat: SfxCategoryId) => {
    await setCustomSfxAssetCategory(assetId, cat);
    await loadAssets();
  };

  return (
    <div className="p-3 text-xs text-slate-200 overflow-y-auto max-h-full space-y-3">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".uvtt,.dd2vtt,.df2vtt,.png,.jpg,.jpeg,.webp,.gif,.mp4,.webm,.mp3,.ogg,.wav,.flac,.m4a"
        className="hidden"
        onChange={handleFileUpload}
      />
      <input
        ref={sfxFileInputRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.ogg,.wav,.flac,.m4a"
        className="hidden"
        onChange={handleFileUpload}
      />

      {/* Estado de sincronización en la nube y botón de Auth */}
      <div className="p-2 bg-slate-800/90 border border-slate-700 rounded-lg flex items-center justify-between text-xs shadow-sm">
        <div className="flex items-center gap-1.5 min-w-0">
          {!currentUser ? (
            <span className="text-slate-400 text-[11px] flex items-center gap-1">
              <CloudOff className="w-3.5 h-3.5 text-slate-500" />
              <span>Biblioteca local</span>
            </span>
          ) : syncStatus.state === 'synced' && syncStatus.failedCount === 0 ? (
            <span className="flex items-center gap-1 text-emerald-400 font-medium text-[11px]">
              <Cloud className="w-3.5 h-3.5 text-emerald-400" />
              <span>Sincronizada</span>
            </span>
          ) : syncStatus.state === 'syncing' ? (
            <span className="flex items-center gap-1 text-amber-300 font-medium text-[11px] animate-pulse">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-400" />
              <span>Subiendo ({syncStatus.pendingCount})...</span>
            </span>
          ) : syncStatus.state === 'offline' ? (
            <span className="flex items-center gap-1 text-slate-400 font-medium text-[11px]">
              <CloudOff className="w-3.5 h-3.5" />
              <span>Sin conexión</span>
            </span>
          ) : syncStatus.failedCount > 0 ? (
            <span
              className="flex items-center gap-1 text-amber-300 font-semibold text-[11px] truncate max-w-[170px]"
              title={syncStatus.message}
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
              <span className="truncate">{syncStatus.failedCount} sin subir</span>
            </span>
          ) : (
            <span className="flex items-center gap-1 text-rose-400 font-medium text-[11px] truncate max-w-[170px]" title={syncStatus.message}>
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
              <span className="truncate">{syncStatus.message || 'Error sync'}</span>
            </span>
          )}
        </div>

        <button
          onClick={() => setIsAuthModalOpen(true)}
          className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1.5 transition-all ${
            currentUser
              ? 'bg-slate-750 hover:bg-slate-700 text-sky-300 border border-slate-600 truncate max-w-[150px]'
              : 'bg-sky-600 hover:bg-sky-500 text-white shadow-sm font-semibold'
          }`}
          title={currentUser ? 'Mesa conectada a la nube (clic para ver detalles)' : 'Introduce la clave de la mesa para conectar con la nube'}
        >
          {currentUser ? <Cloud className="w-3.5 h-3.5 text-sky-400" /> : <KeyRound className="w-3.5 h-3.5" />}
          <span className="truncate">
            {currentUser ? 'Conectada' : 'Clave mesa'}
          </span>
        </button>
      </div>

      {/* Indicador de almacenamiento en la biblioteca */}
      <StorageIndicator />

      {/* Plantillas compartidas de Personajes del grupo */}
      <PlayerCharactersSection />

      {/* Buscador en tiempo real y botón de subir */}
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar en biblioteca..."
            className="w-full bg-slate-800 border border-slate-700 rounded pl-8 pr-2 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
          />
        </div>
        {isLibraryExpanded && (
          <button
            type="button"
            onClick={() => toggleLibraryExpanded(false)}
            className="px-2 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded border border-slate-600/80 text-[11px] font-medium flex items-center gap-1 cursor-pointer shrink-0"
            title="Ocultar cuadrícula de biblioteca (anti-spoiler)"
          >
            <EyeOff className="w-3.5 h-3.5" />
            <span>Ocultar</span>
          </button>
        )}
        <button
          onClick={() => fileInputRef.current?.click()}
          className="p-1.5 bg-sky-700 hover:bg-sky-600 text-white rounded border border-sky-500 shadow-sm cursor-pointer"
          title="Añadir imágenes, mapas, vídeos o sonidos a la biblioteca"
        >
          <Upload className="w-4 h-4" />
        </button>
      </div>

      {/* Subida rápida de efectos de sonido propios (límite 2 MB) con categoría */}
      <div className="p-2 rounded-lg bg-slate-800/70 border border-slate-700/80 space-y-1.5">
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[10px] font-semibold text-sky-300 flex items-center gap-1">
            <Volume2 className="w-3.5 h-3.5" />
            <span>Sonido propio (.mp3/.ogg/.wav/.flac · auto &lt; 2 MB)</span>
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Categoría para nuevos efectos de sonido"
            value={newSfxCategory}
            onChange={(e) => setNewSfxCategory(e.target.value as SfxCategoryId)}
            className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-[11px] text-slate-200 focus:outline-none focus:border-sky-500 cursor-pointer"
          >
            {SFX_CATEGORIES.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.emoji} {cat.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => sfxFileInputRef.current?.click()}
            className="px-2 py-1 rounded bg-indigo-700 hover:bg-indigo-600 border border-indigo-500/70 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
            title="Subir efecto de sonido (.mp3, .ogg, .wav, .flac; comprime y normaliza automáticamente)"
          >
            <Upload className="w-3 h-3" />
            <span>Subir SFX</span>
          </button>
        </div>
        {uploadError && (
          <div className="text-[10px] text-rose-300 bg-rose-950/70 border border-rose-500/50 rounded px-2 py-1 flex items-center justify-between gap-1.5">
            <span>{uploadError}</span>
            <button
              type="button"
              onClick={() => setUploadError(null)}
              className="text-rose-200 hover:text-white font-bold cursor-pointer"
              aria-label="Cerrar aviso"
            >
              ×
            </button>
          </div>
        )}
      </div>

      {/* Filtro por tipo de asset */}
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filtrar biblioteca por tipo">
        {LIBRARY_TYPE_FILTER_OPTIONS.map((opt) => {
          const isActive = typeFilter === opt.id;
          const count = typeCounts[opt.id];
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => setTypeFilter(opt.id)}
              className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer border ${
                isActive
                  ? 'bg-sky-600 text-white border-sky-400 shadow-sm'
                  : 'bg-slate-800/80 hover:bg-slate-700 text-slate-300 border-slate-700/80'
              }`}
            >
              <span>{opt.label}</span>
              <span
                className={`text-[10px] font-mono px-1 rounded ${
                  isActive ? 'bg-sky-900/60 text-sky-100' : 'bg-slate-900/70 text-slate-400'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Cuadrícula de assets con miniaturas (plegada por defecto anti-spoiler) */}
      {(() => {
        const hasActiveTypeFilter = typeFilter !== 'all';
        const baseVisibility = resolveSpoilerListVisibility(isLibraryExpanded, searchQuery);
        const showItems = baseVisibility.showItems || hasActiveTypeFilter;
        const isSearchOnlyPreview = baseVisibility.isSearchOnlyPreview && !hasActiveTypeFilter;
        const q = searchQuery.trim().toLowerCase();
        const matchedAssets = filterLibraryAssets(assets, typeFilter, searchQuery);
        // En vistas "Todo" y "Mapas" sin búsqueda activa, ocultar los mapas por defecto (anti-spoilers)
        // para no revelar mapas futuros ni crear URLs de miniatura hasta que se pidan explícitamente.
        const isMapCapableFilter = typeFilter === 'all' || typeFilter === 'map';
        const shouldHideMaps =
          isMapCapableFilter && q.length === 0 && !areLibraryMapsRevealed;
        const hiddenMapsCount = shouldHideMaps
          ? matchedAssets.filter((a) => getAssetCleanupCategory(a.type, a.mimeType) === 'map').length
          : 0;
        const visibleAssets = shouldHideMaps
          ? matchedAssets.filter((a) => getAssetCleanupCategory(a.type, a.mimeType) !== 'map')
          : matchedAssets;

        if (!showItems) {
          return (
            <div className="p-4 rounded-lg bg-slate-800/60 border border-slate-700/80 text-center space-y-2.5">
              <p className="text-[11px] text-slate-400">
                Biblioteca oculta para evitar spoilers. Escribe en el buscador, elige un tipo o despliega todo.
              </p>
              <button
                type="button"
                onClick={() => toggleLibraryExpanded(true)}
                className="w-full py-2 px-3 rounded-lg bg-sky-700 hover:bg-sky-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5 border border-sky-500/70 shadow-sm cursor-pointer transition-colors"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Mostrar biblioteca</span>
                {assets.length > 0 && (
                  <span className="text-[10px] font-mono bg-sky-950/60 px-1.5 py-0.5 rounded">
                    {assets.length}
                  </span>
                )}
              </button>
            </div>
          );
        }

        if (visibleAssets.length === 0 && hiddenMapsCount === 0) {
          const activeFilterLabel =
            LIBRARY_TYPE_FILTER_OPTIONS.find((o) => o.id === typeFilter)?.label || '';
          return (
            <div className="p-6 text-center text-slate-500">
              <p>
                {q && hasActiveTypeFilter
                  ? `Sin coincidencias en ${activeFilterLabel} para «${searchQuery.trim()}».`
                  : q
                    ? `Sin coincidencias para «${searchQuery.trim()}».`
                    : hasActiveTypeFilter
                      ? `No hay elementos de tipo ${activeFilterLabel} en la biblioteca.`
                      : 'No hay elementos en la biblioteca.'}
              </p>
              {!q && !hasActiveTypeFilter && (
                <p className="text-[11px] mt-1 text-slate-600">Sube imágenes, mapas o vídeos para empezar.</p>
              )}
            </div>
          );
        }

        return (
          <div className="space-y-2">
            {isSearchOnlyPreview && (
              <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-slate-800/80 border border-slate-700/80 text-[10px] text-slate-300">
                <span>
                  Mostrando solo coincidencias ({visibleAssets.length})
                </span>
                <button
                  type="button"
                  onClick={() => toggleLibraryExpanded(true)}
                  className="text-sky-300 hover:text-sky-200 font-semibold cursor-pointer"
                >
                  Mostrar biblioteca
                </button>
              </div>
            )}
            {hiddenMapsCount > 0 && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-slate-800/75 border border-slate-700/80 text-[11px] text-slate-300">
                <span className="text-slate-400">
                  Mapas ocultos para evitar spoilers ({hiddenMapsCount})
                </span>
                <button
                  type="button"
                  onClick={() => toggleLibraryMapsRevealed(true)}
                  className="px-2 py-1 rounded bg-sky-700/80 hover:bg-sky-600 text-white text-[11px] font-semibold border border-sky-500/60 cursor-pointer shrink-0 transition-colors"
                >
                  Mostrar mapas
                </button>
              </div>
            )}
            {!shouldHideMaps &&
              isMapCapableFilter &&
              q.length === 0 &&
              typeCounts.map > 0 && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-800/60 border border-slate-700/70 text-[10px] text-slate-300">
                  <span className="text-slate-400">
                    Mapas visibles en esta sesión ({typeCounts.map})
                  </span>
                  <button
                    type="button"
                    onClick={() => toggleLibraryMapsRevealed(false)}
                    className="text-sky-300 hover:text-sky-200 font-semibold cursor-pointer shrink-0"
                  >
                    Ocultar mapas
                  </button>
                </div>
              )}
            {visibleAssets.length > 0 && (
            <div className="grid grid-cols-2 gap-2">
              {visibleAssets.map((asset) => {
            const isAudio = asset.type === 'audio';
            const isSfx = isCustomSfxAsset(asset);
            const objectUrl = !isAudio && asset.type !== 'video' ? URL.createObjectURL(asset.blob) : '';
            const isEditing = editingId === asset.id;
            const usage = usageIndex.get(asset.id);
            const protection = resolveAssetProtection(asset.tags, usage?.autoProtection || null);
            const hasDuplicateName =
              (duplicateNameCounts.get((asset.name || '').trim().toLowerCase()) || 0) > 1;
            const isPinBusy = togglingPinId === asset.id;

            return (
              <div
                key={asset.id}
                draggable={!isAudio}
                onDragStart={(e) => {
                  if (isAudio) return;
                  e.dataTransfer.setData(
                    'application/vtt-asset',
                    JSON.stringify({
                      id: asset.id,
                      name: asset.name,
                      type: asset.type,
                      width: asset.width,
                      height: asset.height,
                      mapData: (asset as any).mapData
                    })
                  );
                }}
                className={`group relative bg-slate-800/90 hover:bg-slate-750 border rounded overflow-hidden flex flex-col transition-all shadow ${
                  protection.isProtected
                    ? 'border-indigo-500/70 hover:border-indigo-400'
                    : 'border-slate-700 hover:border-sky-500/80'
                } ${isAudio ? '' : 'cursor-grab active:cursor-grabbing'}`}
              >
                {/* Miniatura */}
                <div className="w-full h-24 bg-slate-900/80 flex items-center justify-center overflow-hidden relative">
                  {isAudio ? (
                    <div className="flex flex-col items-center justify-center gap-1.5 px-2 w-full">
                      <button
                        type="button"
                        onClick={() => sfxManager.playLocal(asset.id)}
                        className="w-9 h-9 rounded-full bg-indigo-600/90 hover:bg-indigo-500 text-white flex items-center justify-center shadow cursor-pointer transition-transform active:scale-95"
                        title={`Escuchar "${asset.name}"`}
                      >
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </button>
                      {isSfx && (
                        <select
                          aria-label={`Categoría de ${asset.name}`}
                          value={extractSfxCategoryFromTags(asset.tags)}
                          onChange={(e) =>
                            handleChangeSfxCategory(asset.id, e.target.value as SfxCategoryId)
                          }
                          onClick={(e) => e.stopPropagation()}
                          className="w-full bg-slate-950/90 border border-slate-700 rounded px-1 py-0.5 text-[10px] text-slate-200 cursor-pointer"
                        >
                          {SFX_CATEGORIES.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {cat.emoji} {cat.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  ) : asset.type === 'video' ? (
                    <div className="flex flex-col items-center text-slate-400">
                      <Film className="w-8 h-8 opacity-60" />
                      <span className="text-[10px] mt-1">Vídeo</span>
                    </div>
                  ) : (
                    <img
                      src={objectUrl}
                      alt={asset.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                      onLoad={() => URL.revokeObjectURL(objectUrl)}
                    />
                  )}

                  {/* Badge de tipo */}
                  <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase bg-slate-900/80 text-sky-300 border border-slate-700">
                    {isSfx ? 'SFX' : asset.type}
                  </span>

                  {/* Botón chincheta 📌 Conservar / Protegido */}
                  <button
                    type="button"
                    disabled={isPinBusy}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleTogglePin(
                        asset,
                        protection.mode,
                        protection.autoReasons.length > 0
                      );
                    }}
                    aria-label={
                      protection.isProtected
                        ? `Quitar protección a ${asset.name}`
                        : `Marcar ${asset.name} para conservar`
                    }
                    title={
                      protection.mode === 'auto'
                        ? `📌 auto (${protection.reason}) · Clic para quitar protección automática`
                        : protection.mode === 'manual'
                        ? '📌 Protegido (Conservar) · Clic para desmarcar'
                        : 'Marcar con 📌 para conservar (nunca se borra en limpiezas)'
                    }
                    className={`absolute top-1 right-1 px-1 py-0.5 rounded text-[9px] font-semibold border transition-all cursor-pointer flex items-center gap-0.5 ${
                      protection.mode === 'manual'
                        ? 'bg-indigo-600/90 border-indigo-400 text-white shadow'
                        : protection.mode === 'auto'
                        ? 'bg-sky-700/90 border-sky-400 text-white shadow'
                        : 'bg-slate-900/75 border-slate-700 text-slate-400 opacity-70 group-hover:opacity-100 hover:text-white hover:border-slate-500'
                    }`}
                  >
                    <span>{isPinBusy ? '…' : '📌'}</span>
                    {protection.mode === 'auto' && <span>auto</span>}
                  </button>

                  {/* Etiqueta "En el tablero" (verde, clicable) o "En otra partida" (gris) */}
                  {usage?.onBoard ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleFocusOnBoard(asset, usage.boardEntityIds);
                      }}
                      title={
                        usage.boardEntityIds.length > 0
                          ? 'Clic para seleccionar y centrar en el tablero'
                          : 'Usado en la partida actual'
                      }
                      className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded text-[9px] font-semibold bg-emerald-700/95 hover:bg-emerald-600 text-emerald-50 border border-emerald-400/70 shadow cursor-pointer"
                    >
                      En el tablero
                    </button>
                  ) : usage?.inOtherGame ? (
                    <span
                      title={`Usado en: ${usage.otherGameNames.join(', ')}`}
                      className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded text-[9px] font-semibold bg-slate-700/90 text-slate-200 border border-slate-500/70 shadow"
                    >
                      En otra partida
                    </span>
                  ) : null}

                  {/* Botón rápido Añadir (solo imágenes/mapas/vídeos) */}
                  {!isAudio && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleAddToBoard(asset);
                      }}
                      className="absolute bottom-1 right-1 p-1 bg-sky-600 hover:bg-sky-500 text-white rounded shadow opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                      title="Añadir al tablero"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Pie con nombre, metadatos de duplicados / motivo auto y acciones */}
                <div className="p-1.5 bg-slate-800 space-y-0.5">
                  <div className="flex items-center justify-between gap-1">
                    {isEditing ? (
                      <div className="flex items-center gap-1 w-full" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full bg-slate-900 border border-sky-500 rounded px-1 py-0.5 text-[11px] text-white"
                          autoFocus
                        />
                        <button
                          onClick={() => handleSaveEdit(asset.id)}
                          className="text-emerald-400 hover:text-emerald-300 p-0.5"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <span className="truncate font-medium text-[11px] text-slate-200" title={asset.name}>
                          {asset.name}
                        </span>
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={() => handleStartEdit(asset)}
                            className="p-1 text-slate-400 hover:text-sky-300 cursor-pointer"
                            title="Renombrar"
                          >
                            <Edit2 className="w-2.5 h-2.5" />
                          </button>
                          <button
                            disabled={protection.isProtected}
                            onClick={() => {
                              if (!protection.isProtected) setAssetToDelete(asset);
                            }}
                            className="p-1 text-slate-400 hover:text-red-400 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                            title={
                              protection.isProtected
                                ? 'Protegido: quita 📌 para eliminar'
                                : 'Eliminar de biblioteca'
                            }
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>

                  {protection.mode === 'auto' && protection.reason && (
                    <div
                      className="text-[9px] text-sky-300/90 truncate"
                      title={`📌 auto: ${protection.reason}`}
                    >
                      📌 auto · {protection.reason}
                    </div>
                  )}

                  {hasDuplicateName && (
                    <div
                      className="text-[9px] text-slate-400 font-mono truncate"
                      data-testid="duplicate-asset-meta"
                    >
                      {formatStorageBytes(asset.blob?.size || 0)} ·{' '}
                      {formatCloudAssetDate(
                        asset.createdAt ? new Date(asset.createdAt).toISOString() : null
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
            </div>
            )}
          </div>
        );
      })()}

      {/* Modal de autenticación */}
      <AuthModal isOpen={isAuthModalOpen} onClose={() => setIsAuthModalOpen(false)} />

      {/* Modal de confirmación para eliminar asset (sin window.confirm) */}
      {assetToDelete && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center z-50 p-4 select-none animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-xl p-5 max-w-sm w-full shadow-2xl text-slate-200 space-y-4">
            <div className="flex items-center gap-2.5 text-rose-400 font-bold text-sm">
              <Trash2 className="w-4 h-4 text-rose-400" />
              <span>Eliminar de la biblioteca</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              ¿Estás seguro de que deseas eliminar <strong className="text-white">"{assetToDelete.name}"</strong>?
              {currentUser && assetToDelete.type !== 'map' && (
                <span className="block mt-1 text-slate-400 text-[11px]">
                  Se eliminará tanto de este navegador como de tu almacenamiento en la nube.
                </span>
              )}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setAssetToDelete(null)}
                disabled={isDeleting}
                className="px-3 py-1.5 rounded text-xs font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-750 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="px-3 py-1.5 rounded text-xs font-semibold text-white bg-red-600 hover:bg-red-500 shadow transition-colors"
              >
                {isDeleting ? 'Eliminando...' : 'Sí, eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}
      <CustomSfxUploadModal
        file={pendingSfxFile}
        initialCategory={newSfxCategory}
        onClose={() => setPendingSfxFile(null)}
        onUploaded={() => {
          loadAssets();
        }}
      />
    </div>
  );
};
