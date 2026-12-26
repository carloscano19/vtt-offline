import type { DtpArmorKey, DtpAttackTableKey } from '../modules/dtp/dtpTables';

export type EntityType = 'map' | 'token' | 'object' | 'door' | 'light' | 'wall' | 'effect' | 'zone';

export type TokenSide = 'jugador' | 'enemigo' | 'neutral';
export type TokenDtpRole = 'pnj' | 'objeto';

export const DEFAULT_STATUS_TYPES = [
  'Acelerado',
  'Agarrado',
  'Agotamiento',
  'Asustado',
  'Aturdido',
  'Bendecido',
  'Cegado',
  'Congelado',
  'Derribado',
  'Dormido',
  'Enamorado',
  'Ensordecido',
  'Envenenado',
  'Hechizado',
  'Incapacitado',
  'Inconsciente',
  'Invisible',
  'Paralizado',
  'Petrificado',
  'Quemado',
  'Restringido',
  'Sangrando'
] as const;

export type DefaultStatusType = (typeof DEFAULT_STATUS_TYPES)[number];

export const DEFAULT_STATUS_DESCRIPTIONS: Record<string, string> = {
  Cegado: 'Falla tiradas de ataque basadas en vista; ataques contra él tienen ventaja.',
  Hechizado: 'No puede atacar a quien lo hechizó; quien lo hechizó tiene ventaja en interacción social.',
  Ensordecido: 'Falla pruebas que requieran oído.',
  Asustado: 'Desventaja en pruebas y ataques si la fuente del miedo está a la vista; no puede acercarse.',
  Agarrado: 'Velocidad reducida a 0.',
  Incapacitado: 'No puede realizar acciones ni reacciones.',
  Invisible: 'Imposible de ver sin magia; ventaja en sus ataques y desventaja en ataques recibidos.',
  Paralizado: 'Incapacitado, no puede moverse ni hablar; falla salvaciones de Fuerza y Destreza; ataques a 5 pies son críticos automáticos.',
  Petrificado: 'Transformado en sustancia sólida; incapacitado, resistente a todo daño, inmune a veneno.',
  Envenenado: 'Desventaja en tiradas de ataque y pruebas de característica.',
  Derribado: 'Solo puede arrastrarse; desventaja en ataques propios; ataques a 5 pies tienen ventaja.',
  Restringido: 'Velocidad 0; desventaja en Destreza; ataques contra él tienen ventaja.',
  Aturdido: 'Incapacitado, no puede moverse, habla entrecortado; falla salvaciones de Fuerza y Destreza; ataques contra él tienen ventaja.',
  Inconsciente: 'Incapacitado, cae al suelo; suelta lo que sostiene; falla Fuerza y Destreza; ataques a 5 pies son críticos.',
  Agotamiento: 'Penalizaciones acumulativas a pruebas, velocidad y salvaciones.',
  Congelado: 'Velocidad reducida y vulnerable a impactos físicos.',
  Quemado: 'Sufre daño continuo por fuego al inicio de su turno.',
  Sangrando: 'Pierde puntos de golpe gradualmente cada asalto.',
  Dormido: 'Sumido en un sueño profundo; incapacitado, no puede moverse ni actuar hasta despertar o recibir daño.',
  Enamorado: 'Solo tiene ojos para su amor: no puede atacarle y le sigue si puede',
  Bendecido: 'Bonificador a tiradas de ataque y salvaciones.',
  Acelerado: 'Velocidad duplicada, bonificador a CA y acción adicional.'
};

export type StatusModifierStatKey = 'BO' | 'BD' | 'BL' | 'BM' | 'BDM' | 'MM';

export type TokenStatusModifiers = Partial<Record<StatusModifierStatKey, number>>;

export interface TokenStatus {
  id: string;
  type: string; // DefaultStatusType o personalizado
  turnsRemaining: number | null; // null = indefinido
  visibleToPlayers: boolean;
  /** Modificadores temporales a stats DTP mientras dure el estado (solo máster). */
  modifiers?: TokenStatusModifiers;
}

export interface Point2D {
  x: number;
  y: number;
}

export type MapWallKind = 'wall' | 'low' | 'window';

export interface MapWall {
  p1: Point2D;
  p2: Point2D;
  closed?: boolean;
  /**
   * Tipo de pared (por defecto `'wall'`, retrocompatible):
   * - `'wall'`: bloquea vista, luz y paso.
   * - `'low'` (valla baja/murete) y `'window'` (ventana): NO bloquean vista ni luz, SÍ bloquean el paso.
   */
  kind?: MapWallKind;
}

export type DoorType = 'normal' | 'revolving' | 'sliding';
export type SlidingMaterial = 'wood' | 'stone' | 'bars';

export interface DoorState {
  isOpen: boolean;
  isLocked: boolean;
  length?: number; // Largo total de la puerta en píxeles (fuente única de largo)
  isHingeInverted?: boolean; // true si la bisagra está en el extremo opuesto
  p1: Point2D; // Bisagra o inicio del segmento de la puerta
  p2: Point2D; // Fin del segmento de la puerta
  openAngle?: number; // Ángulo de apertura en radianes (default Math.PI / 2)
  type?: DoorType; // 'normal' (default), 'revolving', 'sliding'
  slidingMaterial?: SlidingMaterial; // 'wood' (default), 'stone', 'bars'
}

/**
 * Recalcula los extremos p1 (bisagra) y p2 (libre) a partir de posición, largo y rotación.
 */
export function recalculateDoorEndpoints(
  x: number,
  y: number,
  rotation: number,
  length: number,
  isHingeInverted: boolean = false
): { p1: Point2D; p2: Point2D } {
  const halfL = length / 2;
  const cosR = Math.cos(rotation);
  const sinR = Math.sin(rotation);
  if (isHingeInverted) {
    return {
      p1: { x: x + halfL * cosR, y: y + halfL * sinR },
      p2: { x: x - halfL * cosR, y: y - halfL * sinR }
    };
  }
  return {
    p1: { x: x - halfL * cosR, y: y - halfL * sinR },
    p2: { x: x + halfL * cosR, y: y + halfL * sinR }
  };
}

/**
 * Rota la puerta alrededor de su bisagra (p1) manteniendo p1 fija en el espacio local.
 * Devuelve el nuevo centro (x, y), rotación y los nuevos endpoints p1 (idéntico) y p2.
 */
export function rotateDoorAroundHinge(
  p1: Point2D,
  newRotation: number,
  length: number,
  isHingeInverted: boolean = false
): { x: number; y: number; rotation: number; p1: Point2D; p2: Point2D } {
  const halfL = length / 2;
  const cosR = Math.cos(newRotation);
  const sinR = Math.sin(newRotation);

  const x = isHingeInverted ? p1.x - halfL * cosR : p1.x + halfL * cosR;
  const y = isHingeInverted ? p1.y - halfL * sinR : p1.y + halfL * sinR;

  const endpoints = recalculateDoorEndpoints(x, y, newRotation, length, isHingeInverted);
  return {
    x,
    y,
    rotation: newRotation,
    p1: { ...p1 },
    p2: endpoints.p2
  };
}

export interface MapPortal {
  position: Point2D;
  bounds: [Point2D, Point2D];
  rotation: number;
  closed: boolean;
  freestanding?: boolean;
  locked?: boolean;
}

export interface MapLight {
  position: Point2D;
  range: number;
  /** Radio de luz brillante en píxeles locales del mapa (si viene especificado en el .dd2vtt). */
  brightRange?: number;
  color: string;
  intensity: number;
  shadows?: boolean;
  flicker?: boolean;
  shape?: 'circle' | 'cone';
  coneAngle?: number;
  directionOffset?: number;
  rotation?: number;
}

export type RoofPlayerVisibilityMode =
  | 'global'
  | 'revealed_always'
  | 'revealed_fog'
  | 'always_covered'
  /** @deprecated Migrado automáticamente a `'revealed_fog'`. */
  | 'revealed';

export interface MapRoof {
  id: string;
  name?: string;
  /** Contorno cerrado del tejado en píxeles locales del mapa. */
  contour: Point2D[];
  /** ID del asset en la Biblioteca (Dexie / Supabase) con el PNG recortado del tejado. */
  imageAssetId?: string;
  /**
   * Campo legado (solo para migrar mapas antiguos importados antes de extraer tejados a assets).
   * Nunca debe quedar poblado en el estado activo de la partida ni enviarse por Realtime.
   */
  image?: string;
  /** Si el máster ocultó manualmente este tejado (legado, equivale a `playerVisibility: 'revealed'`). */
  manualHidden?: boolean;
  /**
   * Modo individual del tejado para jugadores (prevalece sobre `playerRoofsMode`):
   * - `'global'` (por defecto): sigue el modo global.
   * - `'revealed'`: los jugadores ven siempre el interior.
   * - `'always_covered'`: no se quita aunque entren o vean dentro.
   */
  playerVisibility?: RoofPlayerVisibilityMode;
}

export interface MapData {
  pixelsPerGrid: number;
  gridWidth: number;
  gridHeight: number;
  walls: MapWall[];
  portals: MapPortal[];
  lights: MapLight[];
  roofs?: MapRoof[];
}

export interface EntityFilters {
  hue: number;        // Grados 0-360
  saturation: number; // 0 a 2 (1 = normal)
  brightness: number; // 0 a 2 (1 = normal)
}

export type AnimationPivot = 'center' | 'top' | 'bottom' | 'left' | 'right';
export type SwayMode = 'translate' | 'pendulum';

export interface EntityAnimations {
  pivot?: AnimationPivot; // 'center' por defecto
  rotation?: {
    enabled: boolean;
    speed: number; // vueltas por segundo (v/s)
    direction?: 'cw' | 'ccw';
    isVps?: boolean;
    startTime?: number; // timestamp en ms para sincronización compartida
    paused?: boolean;
  };
  shake?: {
    enabled: boolean;
    intensity: number;
    speed: number;
  };
  sway?: {
    enabled: boolean;
    mode?: SwayMode; // 'translate' (por defecto) o 'pendulum'
    distanceInSquares: number; // Distancia en casillas (para modo translate)
    angle?: number; // Ángulo de oscilación en grados (10° a 90°, default 30° para modo pendulum)
    speed: number;
    direction: number | string; // Dirección en grados (0 = horizontal, 90 = vertical)
  };
  bounce?: {
    enabled: boolean;
    speed: number;
    amplitude: number;
  };
}

/**
 * Calcula la posición del centro (x, y) y la rotación total de una entidad para que rote
 * alrededor de un punto de giro específico (center, top, bottom, left, right).
 */
export function computePivotTransform(
  baseX: number,
  baseY: number,
  baseRot: number,
  extraRot: number,
  width: number,
  height: number,
  pivot: AnimationPivot = 'center'
): { x: number; y: number; rotation: number } {
  let localPx = 0;
  let localPy = 0;
  const halfW = width / 2;
  const halfH = height / 2;
  switch (pivot) {
    case 'top':
      localPy = -halfH;
      break;
    case 'bottom':
      localPy = halfH;
      break;
    case 'left':
      localPx = -halfW;
      break;
    case 'right':
      localPx = halfW;
      break;
    case 'center':
    default:
      break;
  }

  const cosBase = Math.cos(baseRot);
  const sinBase = Math.sin(baseRot);
  const Px = baseX + (cosBase * localPx - sinBase * localPy);
  const Py = baseY + (sinBase * localPx + cosBase * localPy);

  const totalRot = baseRot + extraRot;
  const cosTotal = Math.cos(totalRot);
  const sinTotal = Math.sin(totalRot);

  const x = Px - (cosTotal * localPx - sinTotal * localPy);
  const y = Py - (sinTotal * localPx + cosTotal * localPy);

  return { x, y, rotation: totalRot };
}

export interface LightConfig {
  enabled?: boolean; // Activa/desactiva la emisión de luz (especialmente para tokens)
  color: string; // Hex e.g. '#ffaa44'
  intensity: number; // 0 a 100 (%)
  brightRadiusInSquares: number; // Radio de luz clara en casillas (default 4)
  dimRadiusInSquares: number; // Radio de luz tenue en casillas adicionales (default 2)
  edgeHardness: number; // 0.0 (suave) a 1.0 (nítido) (default 0.5)
  flicker: boolean; // Parpadeo estilo antorcha
  castShadows?: boolean; // Si true (por defecto), proyecta sombras con paredes/puertas; si false, ahorra raycasting
  shape?: 'circle' | 'cone'; // Forma de la luz (default 'circle')
  coneAngle?: number; // Apertura en grados (10 a 180, default 60)
  directionOffset?: number; // Desfase de dirección en grados (0 a 360, default 0)
}

export interface EntityChromaKey {
  enabled: boolean;
  color: string;
  tolerance: number; // 0 a 100 (%)
  active?: boolean;  // Alias retrocompatible
}

export interface TokenVision {
  active: boolean;
  brightRangeInSquares: number; // Alcance claro en casillas (default 4; 0 = ilimitado)
  dimRangeInSquares: number;    // Alcance tenue en casillas adicionales (default 2)
  rangeInSquares?: number;      // Deprecado, para compatibilidad con versiones anteriores
  hardness?: number;
  shape?: 'circle' | 'cone';    // Forma de la visión (default 'circle')
  coneAngle?: number;           // Apertura en grados (10 a 180, default 60)
  directionOffset?: number;     // Desfase de dirección en grados (0 a 360, default 0)
  illuminates?: boolean;        // "Ilumina su entorno", activada por defecto (true)
}

export interface TokenHp {
  current: number;
  max: number;
  visibleToPlayers: boolean;
}

export interface TokenDtpStats {
  monsterId?: string;
  levelRatio?: number; // 0 (min/débil) a 1 (max/demasiado fuerte)
  pvCurrent: number;
  pvMax: number;
  ppCurrent?: number;
  ppMax?: number;
  /** Flechas disponibles del PJ (entero ≥ 0, opcional). */
  arrows?: number;
  /** Monedas del PJ (entero ≥ 0, opcional). */
  coins?: number;
  BO: number;
  BD: number;
  BL: number;
  BM: number;
  BDM: number;
  MM: number;
  INI: number;
  /** Bonificación astuta (informativa, opcional). */
  BA?: number;
  /** Bonificación elocuente (lista DTP_BE_OPTIONS, informativa, opcional). */
  BE?: string;
  /** Bonificación intimidante (lista DTP_BI_OPTIONS, informativa, opcional). */
  BI?: string;
  armor: DtpArmorKey;
  defaultAttackType?: DtpAttackTableKey;
  actions?: string[];
  specials?: string[];
  resistanceLabel?: string;
  isIndestructible?: boolean;
  manualStatsEdited?: boolean;
  notes?: string;
}

export type EffectPresetId =
  | 'torch'
  | 'campfire'
  | 'brazier'
  | 'lantern'
  | 'candle'
  | 'fire_small'
  | 'fire_large'
  | 'fire_magic'
  | 'smoke_light'
  | 'smoke_dense'
  | 'fog_low'
  | 'magic_seal'
  | 'portal'
  | 'lightning'
  | 'ice_zone'
  | 'blade_pendulum'
  | 'saw_blade'
  | 'spike_trap'
  | 'cross_revolving_door'
  | 'death_blood_pool'
  | 'death_bone_pile'
  | 'death_ash_pile'
  | 'death_scorch_mark'
  | 'death_spectral_residue'
  | 'death_ice_shards'
  | 'death_lightning_crater'
  | 'death_acid_pool'
  | 'death_void_rift'
  | 'death_grave'
  | 'custom';

export interface EffectConfig {
  preset: EffectPresetId;
  category?: 'lights' | 'fire' | 'smoke' | 'arcane' | 'traps' | 'decals';
  color: string;           // Hex principal (ej: '#ff7700')
  secondaryColor?: string; // Hex secundario opcional
  intensity: number;       // 0 a 100 (%)
  speed: number;           // 0.1 a 3.0 (1.0 = normal)
  emitsLight: boolean;     // Emite luz dinámica con el sistema de iluminación existente
  baseLightRadius: number; // Radio de luz base en casillas (se escala con la entidad)

  // Configuración de trampas
  trapLength?: number;     // Longitud en casillas (péndulo / carril de sierra, default 2 o 3)
  trapAngle?: number;      // Ángulo de oscilación para péndulo (10° a 90°, default 45°)
  hasRail?: boolean;       // Si la sierra giratoria tiene carril lineal
  hasBlood?: boolean;      // Mancha de sangre en trampa de pinchos
  spikesOut?: boolean;     // Estado de pinchos
  soundEnabled?: boolean;  // Sonido de trampa activado (default true)
  trapTriggerTime?: number;// Marca temporal de activación sincronizada
  trapMaterial?: 'wood' | 'stone'; // Para cruz giratoria (madera o piedra)
  trapGridSize?: number;   // Tamaño en casillas para trampa (default 3x3 para cruz)
  crossSpeed?: number;     // Segundos por vuelta para rotación continua (default 6)
  /** Alcance visual y de área de efecto en casillas (paso 0,5; opcional, retrocompatible). */
  rangeSquares?: number;
  /** Radio visible real medido del asset importado a escala 1 (px, ignorando margen transparente). */
  visualBaseRadiusPx?: number;
  /** Marca temporal (ms) a partir de la cual el máster elimina automáticamente el efecto (opcional). */
  autoRemoveAt?: number;
  /** Estado sugerido para preseleccionar en el panel «Afectados» del efecto (opcional). */
  suggestedStatus?: string;
  crossDirection?: 'cw' | 'ccw'; // Sentido de rotación continua (default 'cw')
  crossPaused?: boolean;   // Si la rotación continua está en pausa (default false)
  crossStartTime?: number; // Marca de tiempo compartida para sincronización

  // Configuración de tumba al morir (death_grave)
  graveVariant?: 'cross' | 'headstone'; // Variante visual: cruz de madera o lápida de piedra
  createdAt?: number;      // Marca temporal de creación para reproducir la animación de aparición (~0,8 s)
}

export type ShowAnimationType = 'fade' | 'pop' | 'flash' | 'fall';

export type EffectZoneShape = 'circle' | 'cone';

export interface EffectZoneConfig {
  shape: EffectZoneShape;
  /** Radio en casillas para shape === 'circle' (paso 0,5). */
  radiusSquares: number;
  /** Largo en casillas para shape === 'cone' (paso 0,5). */
  lengthSquares: number;
  /** Apertura en grados para shape === 'cone' (ej. 60). */
  angleDeg: number;
  /** Dirección en grados para shape === 'cone' (0 = derecha, 90 = abajo). */
  directionDeg: number;
  /** Color hexadecimal (ej. '#38bdf8'). */
  color: string;
  /** Etiqueta de texto opcional (ej. "Humo somnífero"). */
  label?: string;
  /** ID de un efecto enganchado opcionalmente a esta zona. */
  attachedEffectId?: string;
  /** Estado sugerido para preseleccionar en el panel «Afectados». */
  suggestedStatus?: string;
}

export interface Entity {
  id: string;
  type: EntityType;
  name: string;
  assetId?: string; // Referencia a la biblioteca Dexie (opcional para paredes dibujadas)

  // Transformaciones espaciales en el mundo (píxeles globales)
  x: number;
  y: number;
  rotation: number; // en radianes
  scaleX: number;
  scaleY: number;
  zIndex: number;

  // Control de visibilidad, bloqueo y opacidad
  visibleToPlayers: boolean;
  showAnimation?: ShowAnimationType; // 'fade' (default), 'pop', 'flash', 'fall'
  playOnceOnShow?: boolean;          // Para vídeos: reproducir una vez al mostrar y auto-ocultar
  locked: boolean;
  opacity?: number; // 0.0 a 1.0 (1.0 = 100% opaco por defecto)
  snapToGrid?: boolean; // Ajuste individual a la cuadrícula (true para personajes, false para objetos/luces/efectos)
  hideName?: boolean;   // Ocultar nombre del token en el tablero

  // Datos específicos de mapa (coordenadas relativas locales)
  mapData?: MapData;

  // Datos específicos de pared dibujada ('wall')
  points?: Point2D[];
  closed?: boolean;
  mapId?: string; // ID del mapa al que está anclada (si se dibujó sobre él)

  // Datos específicos de puerta dibujada ('door')
  door?: DoorState;

  // Fase 2: Visión
  vision?: TokenVision;

  // Fase 3: Filtros, animaciones, chroma y luces
  filters?: EntityFilters;
  animations?: EntityAnimations;
  chromaKey?: EntityChromaKey;
  light?: LightConfig;

  // Efectos procedurales animados (Fase Efectos)
  effect?: EffectConfig;

  // Zona de efecto (círculo o cono, solo para type === 'zone')
  zone?: EffectZoneConfig;

  // Fase 4: Tokens y combate
  side?: TokenSide;
  /** Clasificación opcional de tokens neutros en la columna DTP del máster ('pnj' | 'objeto'). */
  dtpRole?: TokenDtpRole;
  showRing?: boolean; // Control opcional del anillo de bando
  showRingCustom?: boolean; // Si el usuario ha ajustado manualmente el anillo
  highlightInDarkness?: boolean; // Si la entidad se dibuja por encima de la oscuridad ambiental
  statuses?: TokenStatus[];
  hp?: TokenHp;
  /** Ficha de combate DTP (solo máster; se filtra antes de enviar a TV y jugadores remotos). */
  dtp?: TokenDtpStats;

  // Control de jugador remoto y movimiento limitado
  controlledBy?: string;
  movementBudget?: number;
  movementState?: {
    remaining: number;
    path: Point2D[];
    turnEnded?: boolean;
  };
}

/**
 * Determina si una entidad debe ajustarse a la cuadrícula por defecto:
 * - Tokens con bando ('jugador', 'enemigo', 'neutral'): true
 * - Objetos (type 'object' o tokens sin bando), efectos y luces: false
 */
export function getDefaultSnapToGrid(entity: { type?: string; side?: string; snapToGrid?: boolean }): boolean {
  if (typeof entity.snapToGrid === 'boolean') {
    return entity.snapToGrid;
  }
  if (entity.type === 'token' && (entity.side === 'jugador' || entity.side === 'enemigo' || entity.side === 'neutral')) {
    return true;
  }
  return false;
}
