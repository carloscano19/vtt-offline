import { Entity, EntityChromaKey, Point2D, MapData } from './entity';

export interface GridConfig {
  size: number; // Pixeles por casilla (ancho y alto de celda cuadrada)
  color: string; // Color hex (ej: #ffffff)
  opacity: number; // 0.0 a 1.0
  visible: boolean;
  snapToGrid: boolean;
  wallsBlockMovement?: boolean; // false por defecto (los tokens pueden atravesar paredes libremente)
}

export type RulerMode = 'straight' | 'radial';
export type DiagonalRule = '5e' | 'alternate' | 'real'; // 5e: todas 1; alternate: 1-2-1-2; real: distancia euclídea continua

export interface RulerState {
  active: boolean;
  mode: RulerMode;
  diagonalRule: DiagonalRule;
  startPos: Point2D | null;
  currentPos: Point2D | null;
  visibleToPlayers: boolean;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

export interface CombatState {
  active: boolean;
  order: string[]; // Lista de ids de tokens en orden de iniciativa
  currentTurnIndex: number;
  round: number;
}

export interface MusicTrack {
  id: string;
  name: string;
  assetId: string;
}

export interface MusicState {
  playlist: MusicTrack[];
  currentTrackId: string | null;
  isPlaying: boolean;
  volume: number;
  loopTrack: boolean;
}

export type AmbientPreset = 'dawn' | 'noon' | 'dusk' | 'night' | 'custom';

export interface AmbientConfig {
  preset: AmbientPreset;
  color: string; // Hex color
  intensity: number; // 0 a 100 (% de oscuridad: 0% = pleno día, 100% = noche cerrada)
}

export type WeatherType =
  | 'none'
  | 'rain'
  | 'storm'
  | 'snow'
  | 'snowstorm'
  | 'blizzard'
  | 'sandstorm'
  | 'volcano'
  | 'fog'
  | 'hail';

export interface WeatherConfig {
  /** Tipo de clima global activo ('none' = apagado). */
  type?: WeatherType;
  /** Cantidad de partículas (0 a 100 %). 0 = sin partículas. */
  intensity?: number;
  /** Opacidad global del efecto climático (0 a 100 %). */
  opacity?: number;
  /** Multiplicador de velocidad (0.25 a 2.5; 1 = normal). */
  speed?: number;
  /** Dirección del viento en grados (0 = derecha, 90 = abajo, 180 = izquierda, 270 = arriba). */
  windDirection?: number;
  /** Sonido de trueno opcional en Tormenta (usa librería SFX si existe). */
  thunderSound?: boolean;
  // Campos heredados mantenidos por retrocompatibilidad con partidas antiguas
  rain: { enabled: boolean; intensity: number; direction: number };
  snow: { enabled: boolean; intensity: number };
  wind: { enabled: boolean; intensity: number; direction: number };
}

/** Multipolígono en coordenadas del mundo: lista de polígonos, cada uno con anillo exterior + huecos (formato polygon-clipping). */
export type ExploredMultiPolygon = [number, number][][][];

export interface FogConfig {
  enabled: boolean; // Niebla activa o desactivada para jugadores
  rememberExplored?: boolean; // Recordar zonas exploradas (default: false)
  explored: ExploredMultiPolygon; // Memoria de exploración acumulada de tokens
  revealed?: ExploredMultiPolygon; // Zonas reveladas manualmente con la herramienta
  showFarLightsInLoS?: boolean; // Las luces lejanas se ven si hay línea de visión (default: false)
}

export interface PlayerViewport {
  width: number;
  height: number;
}

export interface PlayerFrameSize {
  /** Ancho del marco personalizado de la TV en unidades del mundo. */
  w: number;
  /** Alto del marco personalizado de la TV en unidades del mundo. */
  h: number;
}

export type TokenNameVisibility = 'all' | 'master_only' | 'none';
export type TokenStatusPosition = 'center' | 'above';
export type StatusAnimationIntensity = 'low' | 'medium' | 'high';

export interface TokenSpotlightState {
  entityId: string;
  assetId: string;
  name: string;
  showOnPlayers: boolean;
  chromaKey?: EntityChromaKey;
  openedAt: number;
  /** Zoom sincronizado (1 = 100 %, hasta 4 = 400 %). */
  zoom?: number;
  /** Desplazamiento horizontal relativo al ancho de la imagen (fracción, p. ej. 0.25 = 25 %). */
  panX?: number;
  /** Desplazamiento vertical relativo al alto de la imagen (fracción, p. ej. -0.15 = -15 %). */
  panY?: number;
  /** Giro relativo respecto a la orientación por defecto del máster (0, 90, 180, 270). */
  relativeRotation?: 0 | 90 | 180 | 270;
}

/** Modo global de visibilidad de tejados para los jugadores (sincronizado con TV y remotos, guardado en la partida). */
export type PlayerRoofsMode = 'auto' | 'hide_all' | 'show_all';

/** Resumen estrictamente filtrado para mostrar PV/PP (y opcionalmente flechas/monedas) de los PJ visibles a TV y jugadores remotos. */
export interface PartyMemberStatus {
  id: string;
  name: string;
  assetId?: string;
  pvCurrent: number;
  pvMax: number;
  ppCurrent?: number;
  ppMax?: number;
  arrows?: number;
  coins?: number;
}

export type DeathCinematicType =
  | 'blood_explosion'
  | 'bone_explosion'
  | 'turn_to_dust'
  | 'incinerate'
  | 'spectral_fade'
  | 'freeze_shatter'
  | 'lightning_strike'
  | 'acid_dissolve'
  | 'void_consume';

export interface DeathAnimationEvent {
  id: string;
  entityId: string;
  x: number;
  y: number;
  radius: number;
  type: DeathCinematicType;
  startedAt: number;
  durationMs: number;
  visibleToPlayers?: boolean;
  /** Si es false, desactiva el temblor de cámara en máster y TV (por defecto true). */
  cameraShake?: boolean;
  /** Si es false, no hace fundido previo del rastro en el suelo durante la cinemática. */
  leaveDecal?: boolean;
}

export interface GameState {
  id: string;
  name: string;
  turnCounter: number;
  grid: GridConfig;
  entities: Entity[];
  playerCamera: CameraState;
  masterCamera: CameraState;
  followMasterCamera: boolean;
  fog: FogConfig;
  playerViewport?: PlayerViewport;
  /** Marco rectangular personalizado de la TV en unidades del mundo (opcional; si falta usa playerViewport/zoom). */
  playerFrame?: PlayerFrameSize;
  ambient: AmbientConfig;
  weather: WeatherConfig;
  combat: CombatState;
  music: MusicState;
  tokenNameVisibility?: TokenNameVisibility;
  tokenStatusPosition?: TokenStatusPosition;
  /** Mostrar el panel compacto de estado del grupo (PV/PP de PJs visibles) en TV y jugadores remotos (default true). */
  showPartyStatusToPlayers?: boolean;
  /** Modo global de tejados para jugadores: automático / ocultar todos / mostrar siempre (default 'auto'). */
  playerRoofsMode?: PlayerRoofsMode;
  /** Cubierta negra temporal en la pantalla de jugadores/TV/remotos (efímero: nunca se persiste al guardar). */
  playersScreenBlackout?: boolean;
  /** Activar animaciones visuales en bucle sobre tokens con estados (default true). */
  statusAnimationsEnabled?: boolean;
  /** Intensidad de partículas de las animaciones de estado (default 'medium'). */
  statusAnimationsIntensity?: StatusAnimationIntensity;
  /** Activar animaciones de ataque con sonido (default true). */
  attackAnimationsEnabled?: boolean;
  /** Contador de frecuencia de uso por nombre de estado en esta partida (para fila de frecuentes). */
  statusUsageCounts?: Record<string, number>;
  createdAt: number;
  updatedAt: number;
  appVersion?: string;
  appBuildTime?: number;
  cloudSavedId?: string | null;
  cloudSavedName?: string | null;
  cloudSavedOwner?: string | null;
  remotePlayersFrozen?: boolean;
  onlineRoomOpen?: boolean;
  /** Estado temporal de vista ampliada de un token/objeto (no se persiste en Dexie, saved_games ni .vttsave). */
  spotlight?: TokenSpotlightState | null;
  /** Eventos temporales de cinemáticas de muerte (no se persisten en Dexie, saved_games ni .vttsave). */
  deathAnimations?: DeathAnimationEvent[];
  /** Resumen derivado temporal de PV/PP solo para PJ visibles enviado a TV y jugadores (no se persiste). */
  partyStatus?: PartyMemberStatus[];
}

export type AssetType = 'image' | 'gif' | 'video' | 'map' | 'audio';

export interface AssetItem {
  id: string;
  name: string;
  type: AssetType;
  mimeType: string;
  blob: Blob;
  /** Hash SHA-256 hex del contenido del blob para evitar duplicados en local y en la nube. */
  contentHash?: string;
  tags?: string[];
  createdAt: number;
  width?: number;
  height?: number;
  mapData?: MapData;
}
