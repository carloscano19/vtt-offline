import React, { useRef, useState, useEffect } from 'react';
import {
  MousePointer,
  Hand,
  Ruler,
  Upload,
  Grid as GridIcon,
  FolderOpen,
  Save,
  Tv,
  Monitor,
  Eye,
  EyeOff,
  Undo2,
  Redo2,
  Layers,
  Settings2,
  BrickWall,
  DoorClosed,
  Cloud,
  CloudOff,
  RotateCcw,
  Scan,
  Maximize,
  History,
  Flame,
  Sun,
  Sunrise,
  Sunset,
  Moon,
  CloudRain,
  CloudSnow,
  Wind,
  AlertTriangle,
  ChevronDown,
  PanelRight,
  KeyRound,
  SkipForward,
  Globe,
  Dices,
  Pause,
  Play,
  Map as MapIcon,
  Users
} from 'lucide-react';
import { OnlineRoomModal } from './OnlineRoomModal';
import {
  buildWeatherPresetConfig,
  loadMasterShowWeather,
  normalizeWeatherConfig,
  saveMasterShowWeather,
  WEATHER_PRESETS
} from '../../../modules/weather/weatherConfig';
import { DicePanel } from '../../dice/DicePanel';
import { onlineRoomManager } from '../../../modules/online/onlineRoomManager';
import { useUIStore, ActiveTool } from '../../../stores/useUIStore';
import { useGameStore } from '../../../stores/useGameStore';
import { buildLightEntityFromMapLight, parseUVTT } from '../../../modules/import/uvttParser';
import { persistParsedUvttRoofAssets } from '../../../modules/import/roofAssets';
import { saveAssetWithDedupInfo } from '../../../db/dexie';
import { AssetItem, AmbientPreset } from '../../../types/game';
import { Entity } from '../../../types/entity';
import { videoManager } from '../../../modules/media/videoManager';
import { cloudSync } from '../../../modules/sync/cloudSync';
import { authManager } from '../../../modules/auth/authManager';
import { parseColor, colorToHex } from '../../../utils/color';
import { fitMapInViewport } from '../../../modules/camera/cameraUtils';
import { shouldTrimAsset, trimTokenImage } from '../../../utils/tokenImageTrimmer';
import { getMediaDimensions } from '../../../utils/mediaDimensions';
import { cleanTokenName, resolveTokenDisplayName } from '../../../utils/tokenName';
import { getAllAssets } from '../../../db/dexie';
import { privateMessagingManager } from '../../../modules/online/privateMessagingManager';
import {
  getFpsHealthColor,
  PERF_REFRESH_INTERVAL_MS,
  performanceMonitor
} from '../../../modules/performance/performanceMonitor';
import { syncChannel } from '../../../modules/sync/syncChannel';
import { EyeDropperButton } from '../../common/EyeDropperButton';

interface TopToolbarProps {
  onOpenGridModal: () => void;
  onOpenRulerModal: () => void;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({ onOpenGridModal, onOpenRulerModal }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeTool = useUIStore((s) => s.activeTool);
  const setActiveTool = useUIStore((s) => s.setActiveTool);
  const wallDrawMode = useUIStore((s) => s.wallDrawMode);
  const setWallDrawMode = useUIStore((s) => s.setWallDrawMode);
  const activeSidebarTab = useUIStore((s) => s.activeSidebarTab);
  const setActiveSidebarTab = useUIStore((s) => s.setActiveSidebarTab);
  const showDebugVttOverlay = useUIStore((s) => s.showDebugVttOverlay);
  const setShowDebugVttOverlay = useUIStore((s) => s.setShowDebugVttOverlay);
  const setShowSaveLoadModal = useUIStore((s) => s.setShowSaveLoadModal);
  const setShowDisplaysModal = useUIStore((s) => s.setShowDisplaysModal);
  const setShowAuthModal = useUIStore((s) => s.setShowAuthModal);
  const isPlayerPreviewMode = useUIStore((s) => s.isPlayerPreviewMode);
  const setIsPlayerPreviewMode = useUIStore((s) => s.setIsPlayerPreviewMode);
  const showPlayerFrame = useUIStore((s) => s.showPlayerFrame);
  const setShowPlayerFrame = useUIStore((s) => s.setShowPlayerFrame);
  const showResetFogConfirm = useUIStore((s) => s.showResetFogConfirm);
  const setShowResetFogConfirm = useUIStore((s) => s.setShowResetFogConfirm);
  const openPrivateMessagesModal = useUIStore((s) => s.openPrivateMessagesModal);
  const showPerformancePanel = useUIStore((s) => s.showPerformancePanel);
  const togglePerformancePanel = useUIStore((s) => s.togglePerformancePanel);
  const mapEditorOpen = useUIStore((s) => s.mapEditorOpen);
  const setMapEditorOpen = useUIStore((s) => s.setMapEditorOpen);
  const [toolbarFps, setToolbarFps] = useState<number>(() => performanceMonitor.getLocalFps().currentFps);
  const [lightModeActive, setLightModeActive] = useState<boolean>(() => performanceMonitor.isLightModeEnabled());
  const [privateUnreadCount, setPrivateUnreadCount] = useState(
    () => privateMessagingManager.getMasterSnapshot().totalUnread
  );

  useEffect(() => {
    const timer = setInterval(() => {
      const snap = performanceMonitor.sampleLocalFps();
      setToolbarFps(snap.currentFps);
    }, PERF_REFRESH_INTERVAL_MS);
    const unsubLight = performanceMonitor.onLightModeChange((active) => setLightModeActive(active));
    return () => {
      clearInterval(timer);
      unsubLight();
    };
  }, []);

  useEffect(() => {
    return privateMessagingManager.onMasterUpdate((snap) => {
      setPrivateUnreadCount(snap.totalUnread);
    });
  }, []);

  const [isCloudConnected, setIsCloudConnected] = useState(authManager.isAuthenticated());
  useEffect(() => {
    return authManager.onAuthStateChange((user) => {
      setIsCloudConnected(!!user);
    });
  }, []);

  const [showOnlineRoomModal, setShowOnlineRoomModal] = useState(false);
  const [showDicePanel, setShowDicePanel] = useState(false);
  const [isRoomActive, setIsRoomActive] = useState(onlineRoomManager.isRoomActive());
  const [connectedPlayerCount, setConnectedPlayerCount] = useState(0);

  useEffect(() => {
    const unsubStatus = onlineRoomManager.onConnectionStatus(() => {
      setIsRoomActive(onlineRoomManager.isRoomActive());
    });
    const unsubUsers = onlineRoomManager.onConnectedUsers((users) => {
      setConnectedPlayerCount(users.filter((u) => u.role === 'player').length);
      setIsRoomActive(onlineRoomManager.isRoomActive());
    });
    return () => {
      unsubStatus();
      unsubUsers();
    };
  }, []);

  const game = useGameStore((s) => s.game);
  const addEntity = useGameStore((s) => s.addEntity);
  const setMasterCamera = useGameStore((s) => s.setMasterCamera);
  const setPlayerCamera = useGameStore((s) => s.setPlayerCamera);
  const resetPlayerFrame = useGameStore((s) => s.resetPlayerFrame);
  const sendMasterCameraToPlayers = useGameStore((s) => s.sendMasterCameraToPlayers);
  const setFollowMasterCamera = useGameStore((s) => s.setFollowMasterCamera);
  const setShowPartyStatusToPlayers = useGameStore((s) => s.setShowPartyStatusToPlayers);
  const showPartyStatusToPlayers = game.showPartyStatusToPlayers !== false;
  const setFogConfig = useGameStore((s) => s.setFogConfig);
  const resetFogExploration = useGameStore((s) => s.resetFogExploration);
  const revealAllMapSnapshot = useGameStore((s) => s.revealAllMapSnapshot);
  const revealAllMap = useGameStore((s) => s.revealAllMap);
  const setPlayersScreenBlackout = useGameStore((s) => s.setPlayersScreenBlackout);
  const playersScreenBlackout = Boolean(game.playersScreenBlackout);
  const undoRevealAllMap = useGameStore((s) => s.undoRevealAllMap);
  const setAmbientConfig = useGameStore((s) => s.setAmbientConfig);
  const setWeatherConfig = useGameStore((s) => s.setWeatherConfig);
  const nextTurn = useGameStore((s) => s.nextTurn);
  const setRemotePlayersFrozen = useGameStore((s) => s.setRemotePlayersFrozen);
  const selectEntity = useUIStore((s) => s.selectEntity);
  const addToast = useUIStore((s) => s.addToast);
  const undo = useGameStore((s) => s.undo);
  const redo = useGameStore((s) => s.redo);
  const canUndo = useGameStore((s) => s.canUndo());
  const canRedo = useGameStore((s) => s.canRedo());

  const handleNextTurn = () => {
    const expired = nextTurn();
    if (expired.length > 0) {
      for (const msg of expired) {
        addToast(msg, 'warning', 4500);
      }
    } else {
      addToast(`Turno ${game.turnCounter || 1}`, 'info', 2000);
    }
  };

  const [showFogMenu, setShowFogMenu] = useState(false);
  const [showAmbientMenu, setShowAmbientMenu] = useState(false);
  const [showTvMenu, setShowTvMenu] = useState(false);
  const [showWeatherOnMaster, setShowWeatherOnMaster] = useState<boolean>(() =>
    loadMasterShowWeather()
  );
  const [showVideoMenu, setShowVideoMenu] = useState(false);
  const [videoWarning, setVideoWarning] = useState(videoManager.getActiveVideoCount() > 6);
  const [activeVideoCount, setActiveVideoCount] = useState(videoManager.getActiveVideoCount());
  const [activeVideoIds, setActiveVideoIds] = useState<string[]>(() => videoManager.getActiveVideoEntityIds());
  const [assetNamesById, setAssetNamesById] = useState<Record<string, string>>({});

  const fogMenuRef = useRef<HTMLDivElement>(null);
  const ambientMenuRef = useRef<HTMLDivElement>(null);
  const tvMenuRef = useRef<HTMLDivElement>(null);
  const videoMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (fogMenuRef.current && !fogMenuRef.current.contains(target)) {
        setShowFogMenu(false);
      }
      if (ambientMenuRef.current && !ambientMenuRef.current.contains(target)) {
        setShowAmbientMenu(false);
      }
      if (tvMenuRef.current && !tvMenuRef.current.contains(target)) {
        setShowTvMenu(false);
      }
      if (videoMenuRef.current && !videoMenuRef.current.contains(target)) {
        setShowVideoMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    return videoManager.onWarningChange((show: boolean, count: number) => {
      setVideoWarning(show);
      setActiveVideoCount(count);
      setActiveVideoIds(videoManager.getActiveVideoEntityIds());
      if (!show) setShowVideoMenu(false);
    });
  }, []);

  useEffect(() => {
    if (!showVideoMenu) return;
    let cancelled = false;
    getAllAssets()
      .then((assets) => {
        if (cancelled) return;
        const map: Record<string, string> = {};
        for (const a of assets) map[a.id] = a.name;
        setAssetNamesById(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showVideoMenu, activeVideoCount]);

  const handleToolChange = (tool: ActiveTool) => {
    setActiveTool(tool);
    if (tool === 'ruler') {
      onOpenRulerModal();
    } else if (tool === 'wall') {
      addToast('Arrastra para crear una pared · Shift: recta · Cmd+Z: deshacer', 'info', 3500);
    }
  };

  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const name = file.name;
      const lowerName = name.toLowerCase();

      try {
        if (lowerName.endsWith('.uvtt') || lowerName.endsWith('.dd2vtt') || lowerName.endsWith('.df2vtt')) {
          // Importar mapa UVTT
          const text = await file.text();
          const parsed = parseUVTT(text);

          const assetId = `map_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
          const mapName = name.replace(/\.[^/.]+$/, '');
          const mapDataWithRoofAssets = await persistParsedUvttRoofAssets(
            assetId,
            mapName,
            parsed
          );
          parsed.mapData = mapDataWithRoofAssets;
          const asset: AssetItem = {
            id: assetId,
            name: mapName,
            type: 'map',
            mimeType: parsed.mimeType,
            blob: parsed.imageBlob,
            createdAt: Date.now(),
            width: parsed.widthPx,
            height: parsed.heightPx,
            mapData: mapDataWithRoofAssets
          };

          const savedAsset = await saveAssetWithDedupInfo(asset);
          if (!savedAsset.deduplicated) {
            cloudSync.enqueueUpload(savedAsset.id);
          }

          // Posicionamiento de mapa nuevo:
          // Colocar en el centro de la vista actual del máster
          const existingMaps = game.entities.filter((e) => e.type === 'map');
          const currentGridSize = existingMaps.length === 0 ? parsed.pixelsPerGrid : (game.grid.size || parsed.pixelsPerGrid || 70);
          const scale = existingMaps.length === 0 ? 1 : (currentGridSize / parsed.pixelsPerGrid);
          const mapW = parsed.widthPx * scale;
          const mapH = parsed.heightPx * scale;

          let mapX = game.masterCamera.x - mapW / 2;
          let mapY = game.masterCamera.y - mapH / 2;
          if (currentGridSize > 0) {
            mapX = Math.round(mapX / currentGridSize) * currentGridSize;
            mapY = Math.round(mapY / currentGridSize) * currentGridSize;
          }

          // Si se solapa con algún mapa existente, desplazar a la derecha del mapa más a la derecha + 2 casillas
          const isOverlapping = existingMaps.some((m) => {
            const mW = (m.mapData?.gridWidth ?? 10) * (m.mapData?.pixelsPerGrid ?? 70) * m.scaleX;
            const mH = (m.mapData?.gridHeight ?? 10) * (m.mapData?.pixelsPerGrid ?? 70) * m.scaleY;
            return !(mapX + mapW <= m.x || mapX >= m.x + mW || mapY + mapH <= m.y || mapY >= m.y + mH);
          });

          if (isOverlapping && existingMaps.length > 0) {
            let maxRight = -Infinity;
            let refY = mapY;
            for (const m of existingMaps) {
              const mW = (m.mapData?.gridWidth ?? 10) * (m.mapData?.pixelsPerGrid ?? 70) * m.scaleX;
              const right = m.x + mW;
              if (right > maxRight) {
                maxRight = right;
                refY = m.y;
              }
            }
            mapX = Math.round((maxRight + currentGridSize * 2) / currentGridSize) * currentGridSize;
            mapY = Math.round(refY / currentGridSize) * currentGridSize;
          }

          const rawPortals = parsed.mapData?.portals || [];
          const hasPortals = rawPortals.length > 0;
          const entityMapData = parsed.mapData
            ? { ...parsed.mapData, portals: [] }
            : undefined;

          const entity: Entity = {
            id: `entity_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            type: 'map',
            name: asset.name,
            assetId: asset.id,
            x: mapX,
            y: mapY,
            rotation: 0,
            scaleX: scale,
            scaleY: scale,
            zIndex: 0,
            visibleToPlayers: true, // Mapas visibles para jugadores por defecto
            locked: false,
            mapData: entityMapData
          };

          addEntity(entity);

          // Convertir portales UVTT en entidades de puerta interactivas vinculadas al mapa
          if (hasPortals) {
            for (let pIdx = 0; pIdx < rawPortals.length; pIdx++) {
              const portal = rawPortals[pIdx];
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
                  mapId: entity.id,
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
            parsed.mapData.portals = [];
          }

          // Convertir luces UVTT en entidades de luz interactivas (con posición escalada y radios exactos)
          if (parsed.mapData.lights && parsed.mapData.lights.length > 0) {
            const ppg = parsed.mapData.pixelsPerGrid || 70;
            for (let lIdx = 0; lIdx < parsed.mapData.lights.length; lIdx++) {
              const lgt = parsed.mapData.lights[lIdx];
              const lightEntity = buildLightEntityFromMapLight(lgt, lIdx, entity, ppg);
              addEntity(lightEntity);
            }
          }
        } else if (
          file.type.includes('audio') ||
          lowerName.endsWith('.mp3') ||
          lowerName.endsWith('.ogg') ||
          lowerName.endsWith('.wav')
        ) {
          // Archivo de audio para música
          const assetId = `audio_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
          const asset: AssetItem = {
            id: assetId,
            name: name.replace(/\.[^/.]+$/, ''),
            type: 'audio',
            mimeType: file.type || 'audio/mpeg',
            blob: file,
            createdAt: Date.now()
          };
          const savedAsset = await saveAssetWithDedupInfo(asset);
          if (!savedAsset.deduplicated) {
            cloudSync.enqueueUpload(savedAsset.id);
          }
          useGameStore.getState().addMusicTrack({
            id: `track_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            name: asset.name,
            assetId: asset.id
          });
        } else {
          // Imagen, GIF o Video (Token/Objeto)
          let type: 'image' | 'gif' | 'video' = 'image';
          if (file.type.includes('gif') || lowerName.endsWith('.gif')) {
            type = 'gif';
          } else if (file.type.includes('video') || lowerName.endsWith('.mp4') || lowerName.endsWith('.webm')) {
            type = 'video';
          }

          let finalBlob: Blob = file;
          let mimeType = file.type || 'image/png';
          let natW = 70;
          let natH = 70;

          // Si es PNG, WebP o GIF estático, recortar márgenes transparentes a un cuadrado centrado con 4 % de margen
          const canTrim = await shouldTrimAsset(file, file.type, name);
          if (canTrim) {
            const trimmed = await trimTokenImage(file);
            if (trimmed) {
              finalBlob = trimmed.blob;
              natW = trimmed.width;
              natH = trimmed.height;
              mimeType = 'image/png';
              type = 'image';
            }
          }

          if (natW === 70 && natH === 70) {
            try {
              const dims = await getMediaDimensions(finalBlob);
              if (dims) {
                natW = dims.width;
                natH = dims.height;
              }
            } catch {
              // Fallback
            }
          }

          const assetId = `asset_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
          const asset: AssetItem = {
            id: assetId,
            name: name.replace(/\.[^/.]+$/, ''),
            type,
            mimeType,
            blob: finalBlob,
            createdAt: Date.now(),
            width: natW,
            height: natH
          };

          const savedAsset = await saveAssetWithDedupInfo(asset);
          if (!savedAsset.deduplicated) {
            cloudSync.enqueueUpload(savedAsset.id);
          }

          // Escalar automáticamente para que su lado mayor ocupe exactamente 1 casilla (grid.size)
          const currentGridSize = game.grid.size || 70;
          const maxDim = Math.max(natW, natH);
          const tokenScale = maxDim > 0 ? currentGridSize / maxDim : 1;

          // Centrar en una casilla de la cuadrícula en la vista actual
          const halfGrid = currentGridSize / 2;
          const centeredX = Math.floor(game.masterCamera.x / currentGridSize) * currentGridSize + halfGrid;
          const centeredY = Math.floor(game.masterCamera.y / currentGridSize) * currentGridSize + halfGrid;

          const entity: Entity = {
            id: `entity_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            type: 'token',
            name: cleanTokenName(asset.name),
            assetId: asset.id,
            x: centeredX,
            y: centeredY,
            rotation: 0,
            scaleX: tokenScale,
            scaleY: tokenScale,
            zIndex: 10,
            visibleToPlayers: false, // Tokens ocultos para jugadores por defecto
            locked: false,
            side: 'neutral',
            vision: {
              active: false,
              brightRangeInSquares: 6,
              dimRangeInSquares: 2,
              hardness: 0.5,
              illuminates: true
            },
            statuses: []
          };

          addEntity(entity);
        }
      } catch (err) {
        console.error(`Error al importar archivo ${name}:`, err);
        alert(`Error al importar ${name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  return (
    <header className="h-14 bg-slate-900 border-b border-slate-700/80 px-4 flex items-center justify-between text-slate-200 select-none shadow-md z-30">
      {/* Input oculto para importación de archivos */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".uvtt,.dd2vtt,.df2vtt,.png,.jpg,.jpeg,.webp,.gif,.mp4,.webm"
        className="hidden"
        onChange={handleFileSelected}
      />

      {/* Herramientas principales de interacción */}
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => handleToolChange('select')}
          className={`btn-icon ${activeTool === 'select' ? 'active' : ''}`}
          title="Seleccionar y transformar tokens, mapas u objetos (V)"
        >
          <MousePointer className="w-5 h-5" />
        </button>

        <button
          onClick={() => handleToolChange('pan')}
          className={`btn-icon ${activeTool === 'pan' ? 'active' : ''}`}
          title="Mover vista / Paneo (H o mantener Espacio y arrastrar)"
        >
          <Hand className="w-5 h-5" />
        </button>

        <button
          onClick={() => handleToolChange('ruler')}
          className={`btn-icon ${activeTool === 'ruler' ? 'active' : ''}`}
          title="Regla de distancia (M): medir distancias entre puntos"
        >
          <Ruler className="w-5 h-5" />
        </button>

        <div className="flex items-center">
          <button
            onClick={() => handleToolChange('wall')}
            className={`btn-icon ${activeTool === 'wall' ? 'active' : ''}`}
            title="Pared invisible (W): arrastra para crear una pared, Shift para línea recta/cuadrado, Cmd+Z para deshacer"
          >
            <BrickWall className="w-5 h-5" />
          </button>
          {activeTool === 'wall' && (
            <div className="flex items-center bg-slate-800/90 rounded p-0.5 border border-slate-700/80 ml-1 text-xs animate-in fade-in zoom-in-95 duration-100">
              <button
                type="button"
                onClick={() => setWallDrawMode('line')}
                className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                  wallDrawMode === 'line'
                    ? 'bg-sky-500 text-white shadow-xs'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Modo Línea: arrastra para crear un tramo recto de pared"
              >
                Línea
              </button>
              <button
                type="button"
                onClick={() => setWallDrawMode('rectangle')}
                className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                  wallDrawMode === 'rectangle'
                    ? 'bg-sky-500 text-white shadow-xs'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Modo Rectángulo: arrastra una caja para crear 4 paredes cerradas"
              >
                Rectángulo
              </button>
            </div>
          )}
        </div>

        <button
          onClick={() => handleToolChange('door')}
          className={`btn-icon ${activeTool === 'door' ? 'active' : ''}`}
          title="Puerta interactiva (D): haz clic en punto inicial y clic en punto final"
        >
          <DoorClosed className="w-5 h-5" />
        </button>

        <button
          onClick={() => handleToolChange('light')}
          className={`btn-icon ${activeTool === 'light' ? 'active' : ''}`}
          title="Luz / Antorcha (L): haz clic en el tablero para colocar un punto de luz"
        >
          <Flame className="w-5 h-5 text-amber-400" />
        </button>

        <div className="w-[1px] h-6 bg-slate-700 mx-1" />

        <button
          onClick={onOpenGridModal}
          className={`btn-icon relative ${game.grid.snapToGrid ? 'text-sky-400 bg-slate-800/60' : 'text-slate-300 hover:text-white'}`}
          title={`Ajustes de cuadrícula (G): ${game.grid.snapToGrid ? 'Snap ACTIVO (Mantén Alt para soltar libre)' : 'Snap DESACTIVADO'}`}
        >
          <GridIcon className="w-5 h-5" />
          {game.grid.snapToGrid && (
            <span className="absolute bottom-1 right-1 w-1.5 h-1.5 rounded-full bg-sky-400 ring-1 ring-slate-900" />
          )}
        </button>

        <button
          onClick={handleImportClick}
          className="btn-icon text-slate-300 hover:text-white"
          title="Importar mapas (.uvtt, .dd2vtt, .df2vtt), tokens, imágenes, GIFs o vídeos"
        >
          <Upload className="w-5 h-5" />
        </button>

        <button
          onClick={() => setShowSaveLoadModal(true)}
          className="btn-icon text-slate-300 hover:text-white"
          title="Guardar / Cargar Partida (Cmd/Ctrl+S): guardar en navegador o descargar archivo .vttsave"
        >
          <Save className="w-5 h-5" />
        </button>

        {game.cloudSavedName && (
          <button
            onClick={() => setShowSaveLoadModal(true)}
            className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 bg-sky-950/80 hover:bg-sky-900 border border-sky-500/50 rounded-full text-xs text-sky-200 transition-colors shadow-xs"
            title={`Partida en la nube: "${game.cloudSavedName}"${game.cloudSavedOwner ? ` (${game.cloudSavedOwner})` : ''} - Clic para gestionar partidas`}
          >
            <Cloud className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="font-medium truncate max-w-[150px]">{game.cloudSavedName}</span>
          </button>
        )}

        <button
          onClick={() => setShowAuthModal(true)}
          className={`btn-icon transition-colors ${
            isCloudConnected ? 'text-sky-400 hover:text-sky-300' : 'text-slate-400 hover:text-white'
          }`}
          title={
            isCloudConnected
              ? 'Nube y almacenamiento: ver espacio usado o Salir'
              : 'Clave de la mesa: Conectar partida y biblioteca a la nube'
          }
        >
          {isCloudConnected ? <Cloud className="w-5 h-5" /> : <KeyRound className="w-5 h-5" />}
        </button>

        <button
          onClick={() => setShowOnlineRoomModal(true)}
          className={`btn-icon relative transition-colors ${
            isRoomActive ? 'text-emerald-400 hover:text-emerald-300' : 'text-slate-400 hover:text-white'
          }`}
          title={
            isRoomActive
              ? `Sala online activa (${connectedPlayerCount} jugadores conectados)`
              : 'Sala online: crear sala para jugadores a distancia'
          }
        >
          <Globe className="w-5 h-5" />
          {isRoomActive && (
            <span className="absolute bottom-1 right-1 w-2 h-2 rounded-full bg-emerald-400 ring-1 ring-slate-900 animate-pulse" />
          )}
        </button>

        <button
          onClick={() => setShowDicePanel(true)}
          className="btn-icon text-slate-400 hover:text-white transition-colors"
          title="Tirar dados (d4, d6, d8, d10, d12, d20, d100)"
        >
          <Dices className="w-5 h-5" />
        </button>

        <div className="w-[1px] h-6 bg-slate-700 mx-1" />

        <button
          onClick={undo}
          disabled={!canUndo}
          className={`btn-icon ${!canUndo ? 'opacity-30 cursor-not-allowed' : 'text-slate-300 hover:text-white'}`}
          title="Deshacer la última acción (Cmd/Ctrl+Z)"
        >
          <Undo2 className="w-4 h-4" />
        </button>

        <button
          onClick={redo}
          disabled={!canRedo}
          className={`btn-icon ${!canRedo ? 'opacity-30 cursor-not-allowed' : 'text-slate-300 hover:text-white'}`}
          title="Rehacer la última acción deshecha (Cmd/Ctrl+Y o Cmd+Shift+Z)"
        >
          <Redo2 className="w-4 h-4" />
        </button>
      </div>

      {/* Controles centrales: Siguiente turno y 3 Menús desplegables (Niebla, Ambiente, Pantalla TV) */}
      <div className="flex items-center gap-2">
        {/* Botón Siguiente turno */}
        <button
          type="button"
          onClick={handleNextTurn}
          className="px-2.5 py-1.5 rounded text-xs font-semibold flex items-center gap-1.5 border border-amber-600/60 bg-amber-950/40 hover:bg-amber-900/60 text-amber-300 shadow-sm transition-all active:scale-95 cursor-pointer"
          title={`Siguiente turno (Turno actual: ${game.turnCounter || 1}). Avanza combate restando 1 turno a estados temporales de todos los tokens.`}
        >
          <SkipForward className="w-4 h-4 text-amber-400" />
          <span className="hidden md:inline">Siguiente turno</span>
          <span className="font-mono text-[11px] px-1 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
            T{game.turnCounter || 1}
          </span>
        </button>

        {/* Botón Pausa de jugadores remotos */}
        <button
          type="button"
          onClick={() => {
            const nextFrozen = !game.remotePlayersFrozen;
            setRemotePlayersFrozen(nextFrozen);
            addToast(
              nextFrozen ? 'Jugadores remotos en pausa (congelados)' : 'Partida reanudada',
              nextFrozen ? 'warning' : 'info',
              2500
            );
          }}
          className={`px-2.5 py-1.5 rounded text-xs font-semibold flex items-center gap-1.5 border transition-all active:scale-95 cursor-pointer ${
            game.remotePlayersFrozen
              ? 'bg-rose-950/80 border-rose-500 text-rose-200 shadow-md ring-1 ring-rose-500/60 animate-pulse'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
          }`}
          title={
            game.remotePlayersFrozen
              ? 'Partida en pausa: los jugadores remotos no pueden mover tokens ni tirar dados (clic para reanudar)'
              : 'Pausar jugadores remotos: congela movimiento y dados de jugadores a distancia'
          }
        >
          {game.remotePlayersFrozen ? <Play className="w-4 h-4 text-rose-300" /> : <Pause className="w-4 h-4 text-slate-400" />}
          <span className="hidden md:inline">{game.remotePlayersFrozen ? 'Pausado' : 'Pausa'}</span>
        </button>

        {/* Botón Mensaje privado a jugador */}
        <button
          type="button"
          onClick={() => openPrivateMessagesModal(null)}
          className={`relative px-2.5 py-1.5 rounded text-xs font-semibold flex items-center gap-1.5 border transition-all active:scale-95 cursor-pointer ${
            privateUnreadCount > 0
              ? 'bg-indigo-600/80 hover:bg-indigo-500 text-white border-indigo-400 shadow-sm'
              : 'bg-slate-800 hover:bg-slate-700 text-indigo-300 border-slate-700'
          }`}
          title="Enviar un mensaje privado a un jugador (solo lo recibe su móvil, nunca la tele ni otros jugadores)"
        >
          <span aria-hidden="true">✉</span>
          <span className="hidden md:inline">Mensaje</span>
          {privateUnreadCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-emerald-400 text-slate-950 text-[10px] font-extrabold leading-tight">
              {privateUnreadCount}
            </span>
          )}
        </button>

        <div className="w-[1px] h-6 bg-slate-700/80 mx-0.5" />

        {/* 1. Menú desplegable "Niebla" */}
        <div className="relative" ref={fogMenuRef}>
          <button
            onClick={() => {
              setShowFogMenu(!showFogMenu);
              setShowAmbientMenu(false);
              setShowTvMenu(false);
            }}
            className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 border transition-all ${
              game.fog.enabled
                ? 'bg-indigo-600/30 text-indigo-200 border-indigo-500/70 shadow-sm'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
            }`}
            title="Opciones de niebla de guerra: activar, recordar explorado, revelar/ocultar zona, vista de jugadores y reiniciar"
          >
            {game.fog.enabled ? <Cloud className="w-4 h-4 text-indigo-400" /> : <CloudOff className="w-4 h-4 text-slate-400" />}
            <span className="hidden xl:inline">Niebla</span>
            <ChevronDown className="w-3 h-3 text-slate-400 ml-0.5" />
          </button>

          {showFogMenu && (
            <div className="absolute top-full mt-1.5 left-0 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-2.5 z-50 w-60 space-y-2 text-xs">
              <div className="font-semibold text-slate-300 border-b border-slate-800 pb-1 flex items-center justify-between">
                <span>Niebla de guerra</span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${game.fog.enabled ? 'bg-indigo-900 text-indigo-300' : 'bg-slate-800 text-slate-400'}`}>
                  {game.fog.enabled ? 'ACTIVA' : 'OFF'}
                </span>
              </div>

              {/* Activar / Desactivar niebla */}
              <button
                onClick={() => setFogConfig({ enabled: !game.fog.enabled })}
                className={`w-full p-2 rounded flex items-center justify-between border transition-all ${
                  game.fog.enabled
                    ? 'bg-indigo-600/30 border-indigo-500 text-indigo-200'
                    : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
                title="Activar o desactivar niebla en la pantalla de jugadores"
              >
                <span className="flex items-center gap-2">
                  {game.fog.enabled ? <Cloud className="w-4 h-4 text-indigo-400" /> : <CloudOff className="w-4 h-4 text-slate-400" />}
                  <span>Activar niebla</span>
                </span>
                <span className="font-mono text-xs font-bold">{game.fog.enabled ? 'SÍ' : 'NO'}</span>
              </button>

              {/* Recordar explorado */}
              <button
                onClick={() => setFogConfig({ rememberExplored: !game.fog.rememberExplored })}
                className={`w-full p-2 rounded flex items-center justify-between border transition-all ${
                  game.fog.rememberExplored
                    ? 'bg-sky-950/80 border-sky-500 text-sky-200'
                    : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
                title="Recordar zonas exploradas: si está activo, las zonas que el token deja de ver se mantienen en gris oscuro. Si está desactivado, vuelven a negro total."
              >
                <span className="flex items-center gap-2">
                  <History className="w-4 h-4 text-sky-400" />
                  <span>Recordar explorado</span>
                </span>
                <span className="font-mono text-xs font-bold">{game.fog.rememberExplored ? 'SÍ' : 'NO'}</span>
              </button>

              {/* Las luces lejanas se ven si hay línea de visión */}
              <button
                onClick={() => setFogConfig({ showFarLightsInLoS: !game.fog.showFarLightsInLoS })}
                className={`w-full p-2 rounded flex items-center justify-between border transition-all text-left ${
                  game.fog.showFarLightsInLoS
                    ? 'bg-amber-950/80 border-amber-500 text-amber-200'
                    : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
                title="Las luces lejanas se ven si hay línea de visión: si está activo, las fuentes de luz lejanas en línea de visión de los tokens revelan la niebla a su alrededor. Si está desactivado, solo la visión propia de los tokens y las zonas reveladas disipan la niebla."
              >
                <span className="flex items-center gap-2 pr-2">
                  <Flame className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="text-xs">Las luces lejanas se ven si hay línea de visión</span>
                </span>
                <span className="font-mono text-xs font-bold shrink-0">{game.fog.showFarLightsInLoS ? 'SÍ' : 'NO'}</span>
              </button>

              <div className="border-t border-slate-800 my-1" />

              {/* Herramientas de Revelar y Ocultar zona */}
              <div className="text-[11px] text-slate-400 font-medium px-0.5">Herramientas de mapa</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => {
                    handleToolChange('fogReveal');
                    setShowFogMenu(false);
                  }}
                  className={`p-2 rounded flex items-center justify-center gap-1.5 border transition-all text-xs ${
                    activeTool === 'fogReveal'
                      ? 'bg-amber-600/30 text-amber-300 border-amber-500 shadow-sm'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  }`}
                  title="Revelar zona: arrastra un rectángulo en el tablero para descubrir esa área"
                >
                  <Eye className="w-3.5 h-3.5 text-amber-400" />
                  <span>Revelar zona</span>
                </button>

                <button
                  onClick={() => {
                    handleToolChange('fogHide');
                    setShowFogMenu(false);
                  }}
                  className={`p-2 rounded flex items-center justify-center gap-1.5 border transition-all text-xs ${
                    activeTool === 'fogHide'
                      ? 'bg-indigo-600/30 text-indigo-300 border-indigo-500 shadow-sm'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  }`}
                  title="Ocultar zona: arrastra un rectángulo en el tablero para volver a tapar esa área con niebla"
                >
                  <EyeOff className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Ocultar zona</span>
                </button>
              </div>

              <div className="border-t border-slate-800 my-1" />

              {/* Vista previa de jugadores */}
              <button
                onClick={() => {
                  setIsPlayerPreviewMode(!isPlayerPreviewMode);
                  setShowFogMenu(false);
                }}
                className={`w-full p-2 rounded flex items-center justify-between border transition-all ${
                  isPlayerPreviewMode
                    ? 'bg-purple-600/30 border-purple-500 text-purple-200'
                    : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                }`}
                title="Previsualiza exactamente lo que ven los jugadores en su pantalla (con niebla de guerra activa)"
              >
                <span className="flex items-center gap-2">
                  <Eye className="w-4 h-4 text-purple-400" />
                  <span>Vista jugadores</span>
                </span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded ${isPlayerPreviewMode ? 'bg-purple-900 text-purple-200 font-bold' : 'bg-slate-700 text-slate-400'}`}>
                  {isPlayerPreviewMode ? 'ACTIVA' : 'NORMAL'}
                </span>
              </button>

              {/* Ocultar todo / Volver a mostrar (cubierta negra temporal para jugadores/TV/remotos) */}
              {playersScreenBlackout ? (
                <button
                  type="button"
                  onClick={() => {
                    setPlayersScreenBlackout(false);
                    addToast('Pantalla de jugadores restaurada', 'info', 2000);
                    setShowFogMenu(false);
                  }}
                  className="w-full p-2 rounded flex items-center justify-center gap-2 border bg-amber-600/25 hover:bg-amber-600/40 border-amber-500 text-amber-200 font-semibold transition-all cursor-pointer"
                  title="Quita la cubierta negra y vuelve a mostrar el tablero a los jugadores"
                >
                  <Eye className="w-4 h-4 text-amber-300" />
                  <span>Volver a mostrar</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setPlayersScreenBlackout(true);
                    addToast('Pantalla de jugadores oculta en negro (el máster sigue viendo el mapa)', 'info', 2600);
                    setShowFogMenu(false);
                  }}
                  className="w-full p-2 rounded flex items-center justify-center gap-2 border bg-slate-950 hover:bg-slate-800 border-rose-700/70 text-rose-200 font-semibold transition-all cursor-pointer"
                  title="Pone en negro la pantalla de jugadores, TV y remotos sin tocar la niebla ni los tejados"
                >
                  <EyeOff className="w-4 h-4 text-rose-400" />
                  <span>Ocultar todo</span>
                </button>
              )}

              {/* Revelar todo el mapa / Deshacer revelado */}
              {revealAllMapSnapshot ? (
                <button
                  onClick={() => {
                    undoRevealAllMap();
                    addToast('Revelado deshecho: niebla y tejados restaurados', 'info', 2500);
                    setShowFogMenu(false);
                  }}
                  className="w-full p-2 rounded flex items-center justify-center gap-2 border bg-amber-600/25 hover:bg-amber-600/40 border-amber-500 text-amber-200 font-semibold transition-all cursor-pointer"
                  title="Restaura exactamente la niebla, el explorado y los modos de tejado anteriores"
                >
                  <Undo2 className="w-4 h-4 text-amber-300" />
                  <span>Deshacer revelado</span>
                </button>
              ) : (
                <button
                  onClick={() => {
                    revealAllMap();
                    addToast('Mapa revelado: niebla desactivada y todos los tejados ocultos', 'info', 2800);
                    setShowFogMenu(false);
                  }}
                  className="w-full p-2 rounded flex items-center justify-center gap-2 border bg-emerald-950/60 hover:bg-emerald-900/70 border-emerald-600/60 text-emerald-200 font-semibold transition-all cursor-pointer"
                  title="Quita la niebla y oculta todos los tejados para los jugadores de golpe (puedes deshacerlo)"
                >
                  <Eye className="w-4 h-4 text-emerald-400" />
                  <span>Revelar todo el mapa</span>
                </button>
              )}

              {/* Reiniciar niebla */}
              <button
                onClick={() => {
                  setShowResetFogConfirm(true);
                  setShowFogMenu(false);
                }}
                className="w-full p-2 rounded flex items-center gap-2 text-rose-300 hover:text-rose-200 bg-rose-950/30 hover:bg-rose-900/40 border border-rose-900/60 transition-colors"
                title="Reiniciar niebla: vuelve a oscurecer todo el mapa salvo la visión actual de los tokens"
              >
                <RotateCcw className="w-4 h-4 text-rose-400" />
                <span>Reiniciar niebla...</span>
              </button>
            </div>
          )}
        </div>

        {/* Indicador rojo visible en la barra superior mientras la pantalla de jugadores está oculta */}
        {playersScreenBlackout && (
          <button
            type="button"
            onClick={() => {
              setPlayersScreenBlackout(false);
              addToast('Pantalla de jugadores restaurada', 'info', 2000);
            }}
            className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 border border-rose-400 text-white text-[11px] font-bold tracking-wider uppercase flex items-center gap-1.5 shadow-md shadow-rose-950/60 animate-pulse cursor-pointer shrink-0"
            title="La pantalla de jugadores/TV/remotos está en negro. Haz clic para volver a mostrar."
          >
            <EyeOff className="w-3.5 h-3.5" />
            <span>PANTALLA OCULTA</span>
          </button>
        )}

        {/* 2. Menú desplegable "Ambiente" (Luz global y Clima) */}
        <div className="relative" ref={ambientMenuRef}>
          <button
            onClick={() => {
              setShowAmbientMenu(!showAmbientMenu);
              setShowFogMenu(false);
              setShowTvMenu(false);
            }}
            className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded text-xs font-medium flex items-center gap-1.5 text-amber-300"
            title="Luz ambiental global y efectos de clima"
          >
            {game.ambient.preset === 'dawn' ? (
              <Sunrise className="w-4 h-4 text-amber-400" />
            ) : game.ambient.preset === 'noon' ? (
              <Sun className="w-4 h-4 text-yellow-300" />
            ) : game.ambient.preset === 'dusk' ? (
              <Sunset className="w-4 h-4 text-orange-400" />
            ) : game.ambient.preset === 'night' ? (
              <Moon className="w-4 h-4 text-indigo-400" />
            ) : (
              <Sun className="w-4 h-4 text-sky-300" />
            )}
            <span className="hidden xl:inline capitalize">
              {game.ambient.preset === 'dawn'
                ? 'Amanecer'
                : game.ambient.preset === 'noon'
                ? 'Mediodía'
                : game.ambient.preset === 'dusk'
                ? 'Atardecer'
                : game.ambient.preset === 'night'
                ? 'Noche'
                : 'Personalizado'}
            </span>
            <ChevronDown className="w-3 h-3 text-slate-400 ml-0.5" />
          </button>

          {showAmbientMenu && (
            <div className="absolute top-full mt-1.5 left-0 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-3 z-50 w-72 space-y-3 text-xs max-h-[85vh] overflow-y-auto">
              <div className="font-semibold text-slate-300 border-b border-slate-800 pb-1">Luz ambiental global</div>
              <div className="grid grid-cols-2 gap-1.5">
                {[
                  { id: 'dawn', label: 'Amanecer', icon: Sunrise, color: '#ff9d55', intensity: 20 },
                  { id: 'noon', label: 'Mediodía', icon: Sun, color: '#ffffff', intensity: 0 },
                  { id: 'dusk', label: 'Atardecer', icon: Sunset, color: '#c84224', intensity: 60 },
                  { id: 'night', label: 'Noche', icon: Moon, color: '#091124', intensity: 85 }
                ].map((p) => {
                  const Icon = p.icon;
                  const isSelected = game.ambient.preset === p.id;
                  return (
                    <button
                      key={p.id}
                      onClick={() => {
                        setAmbientConfig({
                          preset: p.id as AmbientPreset,
                          color: p.color,
                          intensity: p.intensity
                        });
                      }}
                      className={`p-1.5 rounded flex items-center gap-1.5 border transition-all ${
                        isSelected
                          ? 'bg-sky-950/80 border-sky-500 text-sky-200 shadow-sm'
                          : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{p.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Personalizado */}
              <div className="pt-2 border-t border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Personalizado</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={game.ambient.color || '#c84224'}
                      onChange={(e) =>
                        setAmbientConfig({
                          preset: 'custom',
                          color: e.target.value,
                          intensity: game.ambient.intensity ?? 60
                        })
                      }
                      className="w-6 h-6 rounded cursor-pointer border border-slate-600 bg-transparent"
                    />
                    <EyeDropperButton
                      onColorSelect={(color) =>
                        setAmbientConfig({
                          preset: 'custom',
                          color,
                          intensity: game.ambient.intensity ?? 60
                        })
                      }
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Intensidad ({game.ambient.intensity ?? 0}%)</span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={game.ambient.intensity ?? 0}
                    onChange={(e) =>
                      setAmbientConfig({
                        preset: 'custom',
                        color: game.ambient.color || '#c84224',
                        intensity: parseInt(e.target.value) || 0
                      })
                    }
                    className="w-24 accent-sky-500 cursor-pointer"
                  />
                </div>
              </div>

              {/* Clima global del mapa (9 tipos procedurales + controles) */}
              {(() => {
                const weatherNorm = normalizeWeatherConfig(game.weather);
                const activeType = weatherNorm.type ?? 'none';
                const isActive = activeType !== 'none';
                const intensity = weatherNorm.intensity ?? 60;
                const opacity = weatherNorm.opacity ?? 85;
                const speed = weatherNorm.speed ?? 1;
                const windDir = weatherNorm.windDirection ?? 100;
                const compass =
                  windDir >= 337 || windDir < 23
                    ? 'E'
                    : windDir < 68
                      ? 'SE'
                      : windDir < 113
                        ? 'S'
                        : windDir < 158
                          ? 'SO'
                          : windDir < 203
                            ? 'O'
                            : windDir < 248
                              ? 'NO'
                              : windDir < 293
                                ? 'N'
                                : 'NE';

                return (
                  <div className="pt-2 border-t border-slate-800 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-300">Clima global</span>
                      {isActive && (
                        <button
                          type="button"
                          onClick={() => setWeatherConfig(buildWeatherPresetConfig('none'))}
                          className="px-2 py-0.5 rounded bg-rose-900/70 hover:bg-rose-800 border border-rose-500/60 text-rose-100 text-[10px] font-semibold cursor-pointer"
                        >
                          Apagar clima
                        </button>
                      )}
                    </div>

                    {/* Selector de tipo de clima */}
                    <div className="grid grid-cols-3 gap-1">
                      {WEATHER_PRESETS.map((preset) => {
                        const selected = activeType === preset.type;
                        return (
                          <button
                            key={preset.type}
                            type="button"
                            onClick={() => setWeatherConfig(buildWeatherPresetConfig(preset.type))}
                            aria-pressed={selected}
                            className={`px-1.5 py-1 rounded border text-[10px] font-medium flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                              selected
                                ? 'bg-sky-600/35 border-sky-400 text-white'
                                : 'bg-slate-800/70 border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:text-white'
                            }`}
                            title={preset.label}
                          >
                            <span className="text-sm leading-none">{preset.emoji}</span>
                            <span className="truncate max-w-full leading-tight">{preset.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Controles de clima activo */}
                    {isActive && (
                      <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
                        <div>
                          <div className="flex justify-between text-[11px] text-slate-400">
                            <span>Intensidad</span>
                            <span className="font-mono text-slate-200">{intensity}%</span>
                          </div>
                          <input
                            type="range"
                            aria-label="Intensidad del clima"
                            min={0}
                            max={100}
                            step={5}
                            value={intensity}
                            onChange={(e) =>
                              setWeatherConfig({ intensity: Number(e.target.value) })
                            }
                            className="w-full accent-sky-500 cursor-pointer"
                          />
                        </div>

                        <div>
                          <div className="flex justify-between text-[11px] text-slate-400">
                            <span>Opacidad</span>
                            <span className="font-mono text-slate-200">{opacity}%</span>
                          </div>
                          <input
                            type="range"
                            aria-label="Opacidad del clima"
                            min={0}
                            max={100}
                            step={5}
                            value={opacity}
                            onChange={(e) =>
                              setWeatherConfig({ opacity: Number(e.target.value) })
                            }
                            className="w-full accent-sky-500 cursor-pointer"
                          />
                        </div>

                        <div>
                          <div className="flex justify-between text-[11px] text-slate-400">
                            <span>Velocidad</span>
                            <span className="font-mono text-slate-200">{speed.toFixed(2)}×</span>
                          </div>
                          <input
                            type="range"
                            aria-label="Velocidad del clima"
                            min={0.25}
                            max={2.5}
                            step={0.05}
                            value={speed}
                            onChange={(e) =>
                              setWeatherConfig({ speed: parseFloat(e.target.value) })
                            }
                            className="w-full accent-sky-500 cursor-pointer"
                          />
                        </div>

                        <div>
                          <div className="flex justify-between text-[11px] text-slate-400">
                            <span>Dirección del viento</span>
                            <span className="font-mono text-slate-200">
                              {windDir}° ({compass})
                            </span>
                          </div>
                          <input
                            type="range"
                            aria-label="Dirección del viento"
                            min={0}
                            max={360}
                            step={5}
                            value={windDir}
                            onChange={(e) =>
                              setWeatherConfig({ windDirection: Number(e.target.value) })
                            }
                            className="w-full accent-sky-500 cursor-pointer"
                          />
                        </div>

                        {activeType === 'storm' && (
                          <label className="flex items-center justify-between text-[11px] text-slate-300 cursor-pointer pt-0.5">
                            <span>Sonido de trueno (SFX)</span>
                            <input
                              type="checkbox"
                              checked={weatherNorm.thunderSound !== false}
                              onChange={(e) =>
                                setWeatherConfig({ thunderSound: e.target.checked })
                              }
                              className="accent-sky-500 cursor-pointer"
                            />
                          </label>
                        )}
                      </div>
                    )}

                    {/* Preferencia local del máster: no afecta a TV ni remotos */}
                    <label className="flex items-center justify-between text-[11px] text-slate-300 cursor-pointer pt-1.5 border-t border-slate-800/80">
                      <span>Ver clima en mi pantalla</span>
                      <input
                        type="checkbox"
                        aria-label="Ver clima en mi pantalla"
                        checked={showWeatherOnMaster}
                        onChange={(e) => {
                          const next = saveMasterShowWeather(e.target.checked);
                          setShowWeatherOnMaster(next);
                        }}
                        className="accent-sky-500 cursor-pointer"
                      />
                    </label>
                  </div>
                );
              })()}
            </div>
          )}
        </div>

        {/* 3. Menú desplegable "Pantalla TV" */}
        <div className="relative" ref={tvMenuRef}>
          <button
            onClick={() => {
              setShowTvMenu(!showTvMenu);
              setShowFogMenu(false);
              setShowAmbientMenu(false);
            }}
            className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded text-xs font-medium flex items-center gap-1.5 text-emerald-400"
            title="Opciones de pantalla de jugadores / TV"
          >
            <Tv className="w-4 h-4 text-emerald-400" />
            <span className="hidden xl:inline">Pantalla TV</span>
            <ChevronDown className="w-3 h-3 text-slate-400 ml-0.5" />
          </button>

          {showTvMenu && (
            <div className="absolute top-full mt-1.5 left-0 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-2.5 z-50 w-64 space-y-2 text-xs">
              <div className="font-semibold text-slate-300 border-b border-slate-800 pb-1">
                Pantalla de jugadores (TV)
              </div>

              <button
                onClick={() => {
                  setShowDisplaysModal(true);
                  setShowTvMenu(false);
                }}
                className="w-full p-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded flex items-center gap-2 text-slate-200 transition-colors"
                title="Abrir o gestionar la pantalla de jugadores para monitor o TV"
              >
                <Monitor className="w-4 h-4 text-emerald-400" />
                <span className="font-medium">Abrir pantalla TV...</span>
              </button>

              <button
                onClick={() => setShowPlayerFrame(!showPlayerFrame)}
                className={`w-full p-2 rounded flex items-center justify-between border transition-all ${
                  showPlayerFrame
                    ? 'bg-emerald-950/80 border-emerald-500 text-emerald-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
                title="Mostrar u ocultar en el tablero el marco verde discontinuo que representa la pantalla de los jugadores (TV)"
              >
                <span className="flex items-center gap-2">
                  <Scan className="w-4 h-4 text-emerald-400" />
                  <span>Marco TV en tablero</span>
                </span>
                <span className="font-mono text-xs font-bold">{showPlayerFrame ? 'SÍ' : 'NO'}</span>
              </button>

              <button
                type="button"
                disabled={!game.playerFrame}
                onClick={() => {
                  resetPlayerFrame();
                  setShowTvMenu(false);
                }}
                className={`w-full p-2 rounded flex items-center gap-2 border transition-colors ${
                  game.playerFrame
                    ? 'bg-emerald-950/70 hover:bg-emerald-900/70 border-emerald-500/70 text-emerald-200 cursor-pointer'
                    : 'bg-slate-800/50 border-slate-700/60 text-slate-500 cursor-not-allowed'
                }`}
                title="Devuelve el marco de la TV a la proporción completa de la pantalla (sin recorte negro)"
              >
                <RotateCcw className="w-4 h-4 shrink-0" />
                <span>Restablecer marco</span>
              </button>

              <button
                onClick={() => {
                  const fitted = fitMapInViewport(game.entities, game.playerViewport);
                  if (fitted) {
                    setPlayerCamera(fitted);
                    syncChannel.sendCamera(fitted);
                  }
                  setShowTvMenu(false);
                }}
                className="w-full p-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded flex items-center gap-2 text-emerald-300 transition-colors"
                title="Ajusta la posición y zoom de la pantalla de jugadores para mostrar el mapa entero"
              >
                <Maximize className="w-4 h-4 text-emerald-400" />
                <span>Encuadrar mapa en TV</span>
              </button>

              <button
                onClick={() => {
                  sendMasterCameraToPlayers();
                  setShowTvMenu(false);
                }}
                className="w-full p-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded flex items-center gap-2 text-sky-300 transition-colors"
                title="Alinea la posición y zoom de la pantalla de jugadores con la tuya"
              >
                <Tv className="w-4 h-4 text-sky-400" />
                <span>Enviar vista a jugadores</span>
              </button>

              <button
                onClick={() => setFollowMasterCamera(!game.followMasterCamera)}
                className={`w-full p-2 rounded flex items-center justify-between border transition-all ${
                  game.followMasterCamera
                    ? 'bg-sky-950/80 border-sky-500 text-sky-200'
                    : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
                title="Cuando está activo, cualquier movimiento o zoom de tu cámara se refleja instantáneamente en la pantalla de jugadores"
              >
                <span className="flex items-center gap-2">
                  <Tv className="w-4 h-4 text-sky-400" />
                  <span>Seguir mi cámara</span>
                </span>
                <span className="font-mono text-xs font-bold">{game.followMasterCamera ? 'SÍ' : 'NO'}</span>
              </button>
            </div>
          )}
        </div>
        {/* 3b. Botón rápido para mostrar/ocultar datos del grupo (PV/PP) en la TV / jugadores */}
        <button
          type="button"
          onClick={() => setShowPartyStatusToPlayers(!showPartyStatusToPlayers)}
          aria-pressed={showPartyStatusToPlayers}
          aria-label="Ocultar/Mostrar datos del grupo en la TV"
          title="Ocultar/Mostrar datos del grupo en la TV"
          className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 border transition-all cursor-pointer ${
            showPartyStatusToPlayers
              ? 'bg-emerald-950/85 hover:bg-emerald-900/80 border-emerald-500 text-emerald-300 shadow-sm'
              : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-400 hover:text-slate-200'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" />
          <span className="hidden xl:inline">Grupo</span>
        </button>

        {/* 4. Entrada al Editor de mapas (pantalla completa, assets locales) */}
        <button
          type="button"
          onClick={() => setMapEditorOpen(true)}
          className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 border transition-all cursor-pointer ${
            mapEditorOpen
              ? 'bg-amber-600 text-white border-amber-400 shadow-sm'
              : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-amber-300'
          }`}
          title="Abrir Editor de mapas (assets locales de este ordenador)"
        >
          <MapIcon className="w-4 h-4 shrink-0" />
          <span className="hidden xl:inline">Editor de mapas</span>
        </button>
      </div>

      {/* Controles de la derecha: medidor de rendimiento, aviso de vídeos, depuración UVTT y botón del panel lateral */}
      <div className="flex items-center gap-2">
        {(() => {
          const health = getFpsHealthColor(toolbarFps);
          const dotColor =
            health === 'green'
              ? 'bg-emerald-400'
              : health === 'amber'
              ? 'bg-amber-400'
              : 'bg-rose-500 animate-pulse';
          const textColor =
            health === 'green'
              ? 'text-emerald-300'
              : health === 'amber'
              ? 'text-amber-300'
              : 'text-rose-300';
          return (
            <button
              type="button"
              onClick={togglePerformancePanel}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-mono font-semibold border transition-all cursor-pointer ${
                showPerformancePanel
                  ? 'bg-sky-600/30 border-sky-400 text-white shadow-sm'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
              }`}
              title="Abrir panel de Rendimiento (FPS de máster y tele, ranking de carga y Modo ligero)"
              aria-label="Rendimiento"
            >
              <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
              <span className={textColor}>{toolbarFps}</span>
              <span className="text-[10px] text-slate-400 hidden xl:inline">FPS</span>
              {lightModeActive && (
                <span className="text-[10px] text-emerald-300" title="Modo ligero activo">
                  ⚡
                </span>
              )}
            </button>
          );
        })()}

        {videoWarning && (
          <div className="relative" ref={videoMenuRef}>
            <button
              type="button"
              onClick={() => setShowVideoMenu((prev) => !prev)}
              className="flex items-center gap-1.5 px-2.5 py-1 bg-amber-950/80 hover:bg-amber-900/80 border border-amber-500/80 text-amber-300 rounded text-xs cursor-pointer transition-colors"
              title={`Hay ${activeVideoCount} vídeos reproduciéndose simultáneamente. Pulsa para ver la lista y seleccionarlos.`}
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden xl:inline">&gt;6 vídeos ({activeVideoCount})</span>
              <span className="xl:hidden">{activeVideoCount}🎞</span>
            </button>

            {showVideoMenu && (
              <div className="absolute right-0 mt-1.5 w-72 bg-slate-900 border border-amber-500/60 rounded-lg shadow-2xl z-50 overflow-hidden text-xs">
                <div className="px-3 py-2 bg-amber-950/50 border-b border-slate-700/80 flex items-center justify-between">
                  <span className="font-semibold text-amber-200">
                    🎞 Vídeos en reproducción ({activeVideoCount})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowVideoMenu(false)}
                    className="text-slate-400 hover:text-white text-[11px] px-1"
                    title="Cerrar lista"
                  >
                    ✕
                  </button>
                </div>
                <div className="max-h-64 overflow-y-auto divide-y divide-slate-800/80">
                  {activeVideoIds
                    .map((id) => game.entities.find((e) => e.id === id))
                    .filter((e): e is NonNullable<typeof e> => Boolean(e))
                    .map((ent) => {
                      const label = resolveTokenDisplayName(
                        ent.name,
                        ent.assetId ? assetNamesById[ent.assetId] : undefined
                      );
                      const isHidden = ent.visibleToPlayers === false;
                      return (
                        <button
                          key={ent.id}
                          type="button"
                          onClick={() => {
                            selectEntity(ent.id);
                            setMasterCamera({ x: ent.x, y: ent.y });
                            setShowVideoMenu(false);
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-slate-800 flex items-center justify-between gap-2 transition-colors"
                          title={`Seleccionar y centrar en ${label}`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <span className="shrink-0">🎞</span>
                            <span className="truncate text-slate-200 font-medium">{label}</span>
                          </span>
                          <span
                            className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              isHidden
                                ? 'bg-slate-800 text-amber-300 border border-amber-500/40'
                                : 'bg-emerald-950/70 text-emerald-300 border border-emerald-700/50'
                            }`}
                          >
                            {isHidden ? 'Oculto' : 'Visible'}
                          </span>
                        </button>
                      );
                    })}
                </div>
              </div>
            )}
          </div>
        )}

        <button
          onClick={() => setShowDebugVttOverlay(!showDebugVttOverlay)}
          className={`btn-icon ${showDebugVttOverlay ? 'text-sky-400' : 'text-slate-500'}`}
          title={showDebugVttOverlay ? 'Paredes y luces UVTT visibles en máster' : 'Paredes y luces UVTT ocultas'}
        >
          {showDebugVttOverlay ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
          <span className="hidden xl:inline text-xs ml-1 font-mono">UVTT</span>
        </button>

        <div className="w-[1px] h-6 bg-slate-700 mx-1" />

        <button
          onClick={() => setActiveSidebarTab(activeSidebarTab ? null : 'properties')}
          className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 border transition-all ${
            activeSidebarTab
              ? 'bg-sky-600 text-white border-sky-400 shadow-sm'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
          }`}
          title={activeSidebarTab ? 'Ocultar panel lateral' : 'Mostrar panel lateral (Propiedades, Capas, Biblioteca, Música)'}
        >
          <PanelRight className="w-4 h-4" />
          <span className="hidden xl:inline">{activeSidebarTab ? 'Ocultar panel' : 'Panel lateral'}</span>
        </button>
      </div>

      {/* Modal de confirmación para reiniciar niebla (sin window.confirm) */}
      {showResetFogConfirm && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-lg p-5 max-w-sm w-full shadow-2xl text-slate-200 space-y-4">
            <div className="flex items-center gap-2.5 text-amber-400 font-bold text-sm">
              <RotateCcw className="w-5 h-5" />
              <span>Reiniciar Niebla de Guerra</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              ¿Estás seguro de que deseas reiniciar la exploración de la niebla? Todas las zonas previamente descubiertas volverán a quedar en completa oscuridad para los jugadores.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                onClick={() => setShowResetFogConfirm(false)}
                className="px-3 py-1.5 rounded text-xs font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 transition-colors"
              >
                Cancelar
              </button>
              <button
                onClick={() => {
                  resetFogExploration();
                  setShowResetFogConfirm(false);
                }}
                className="px-3 py-1.5 rounded text-xs font-medium text-white bg-red-600 hover:bg-red-500 shadow transition-colors"
              >
                Sí, reiniciar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Sala Online */}
      <OnlineRoomModal
        isOpen={showOnlineRoomModal}
        onClose={() => setShowOnlineRoomModal(false)}
      />

      {/* Panel de Dados */}
      <DicePanel
        isOpen={showDicePanel}
        onClose={() => setShowDicePanel(false)}
        isMaster={true}
        playerName="Máster"
      />
    </header>
  );
};
