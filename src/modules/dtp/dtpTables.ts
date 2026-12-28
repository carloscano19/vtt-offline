/**
 * dtpTables.ts — Tablas completas del sistema DTP (portadas de roldice)
 * Incluye:
 * - WAT-1 a WAT-8 (armas y ataques físicos)
 * - WSD-1, WSD-2, WSD-3 (sortilegios dirigidos)
 * - CRIT_TABLES (WCT-1..WCT-12: 10 tablas de críticos)
 * - PIFIA_TABLES (WFP-1, WFP-2, WFP-3, WFP-4)
 * - SOCIAL_FAIL_TABLES (WBE2, WBI2)
 * - MANEUVER_TABLE (WM-1)
 * - COFRE_DATA (WCA)
 * - INITIAL_BESTIARY (4 criaturas base de respaldo offline / RLS)
 */

export type DtpArmorKey = 'sa' | 'cuero' | 'cueroEnd' | 'cmalla' | 'coraza' | 'pdur';

export type DtpAttackTableKey =
  | 'wat1'
  | 'wat2'
  | 'wat3'
  | 'wat4'
  | 'wat5'
  | 'wat6'
  | 'wat7'
  | 'wat8'
  | 'wsd';

export type DtpCritLevel = 'T' | 'A' | 'B' | 'C' | 'D' | 'E';

export type DtpCritTableKey =
  | 'tajo'
  | 'impacto'
  | 'aplastamiento'
  | 'perforacion'
  | 'calor'
  | 'frio'
  | 'electricidad'
  | 'desequilibrio'
  | 'presa'
  | 'corrosion';

export type DtpPifiaTableKey = 'empunada' | 'proyectil' | 'hechizo' | 'maniobra';

export type DtpSocialFailTableKey = 'elocuencia' | 'intimidacion';

export const DTP_BE_OPTIONS = [
  '-',
  'Menso',
  'Inútil',
  'Tonto',
  'Normal',
  'Listo',
  'Muy listo',
  'Brillante',
  'Excelso',
  'Cumlaude'
] as const;

export const DTP_BI_OPTIONS = [
  '-',
  'Lucerito',
  'Gallina',
  'Asustadizo',
  'Normal',
  'Intimidante',
  'Muy intimidante',
  'Terrible',
  'Terrorífico',
  'Demoníaco'
] as const;

export type DtpBeOption = (typeof DTP_BE_OPTIONS)[number];
export type DtpBiOption = (typeof DTP_BI_OPTIONS)[number];

export type DtpManeuverDifficultyId =
  | 'rutina'
  | 'muy_facil'
  | 'escasa'
  | 'poca'
  | 'media'
  | 'dificil'
  | 'bastante_dificil'
  | 'muy_dificil'
  | 'extremadamente_dificil'
  | 'dificilisimo'
  | 'locura'
  | 'locura_completa'
  | 'absurdo'
  | 'heroico'
  | 'epico';

export type DtpAttackCell = number | string;
export type DtpAttackRow = readonly [number, number, ...DtpAttackCell[]];
export type DtpRangeTextRow = readonly [number, number, string];

export interface DtpAttackTableMeta {
  key: DtpAttackTableKey;
  name: string;
  shortName: string;
  critType: string;
  critEmoji: string;
  critTables: DtpCritTableKey[];
  data: readonly DtpAttackRow[];
  armorCols: readonly DtpArmorKey[];
  pifiaTable: DtpPifiaTableKey;
  isMagic?: boolean;
  note?: string;
}

export interface DtpCritTable {
  key: DtpCritTableKey;
  name: string;
  rows: readonly DtpRangeTextRow[];
}

export interface DtpPifiaTable {
  key: DtpPifiaTableKey;
  name: string;
  modifiers: readonly { name: string; mod: number }[];
  rows: readonly DtpRangeTextRow[];
}

export interface DtpSocialFailTable {
  key: DtpSocialFailTableKey;
  name: string;
  rows: readonly DtpRangeTextRow[];
}

export interface DtpManeuverRow {
  id: DtpManeuverDifficultyId;
  label: string;
  pifiaBelow: number;
  successMin: number;
  incredibleMin: number;
}

export interface DtpMonsterTier {
  label?: string;
  BO: number | null;
  BD: number | null;
  BL: number | null;
  BM: number | null;
  BDM: number | null;
  MM: number | null;
  BE: string | number | null;
  BI: string | number | null;
  INI?: number | string | null;
  pvMin: number | null;
  pvMax: number | null;
  isIndestructible?: boolean;
  costEnemy?: number | null;
  costPlayer?: number | null;
  costPlayerEffect?: string;
}

export interface DtpMonster {
  id: string;
  name: string;
  img?: string;
  description?: string;
  movement?: string;
  asaltos?: string;
  actions?: string[];
  specials?: string[];
  min: DtpMonsterTier;
  max: DtpMonsterTier;
}

export const PIFIA_THRESHOLD = 19;
export const OPEN_THRESHOLD = 95;
export const MAX_ROLL = 999;

export const CRIT_MODIFIERS: Record<DtpCritLevel, number> = {
  T: -50,
  A: -20,
  B: -10,
  C: 0,
  D: 10,
  E: 20
};

export const ARMOR_NAMES: Record<DtpArmorKey, string> = {
  sa: 'Sin Armadura',
  cuero: 'Cuero',
  cueroEnd: 'Cuero Endurecido',
  cmalla: 'Cota de Malla',
  coraza: 'Coraza',
  pdur: 'Piel Dura / Criatura'
};

export const ARMOR_COLS: {
  standard: readonly DtpArmorKey[];
  wat5: readonly DtpArmorKey[];
  wat6: readonly DtpArmorKey[];
  wsd: readonly DtpArmorKey[];
} = {
  standard: ['pdur', 'coraza', 'cmalla', 'cueroEnd', 'cuero', 'sa'],
  wat5: ['coraza', 'cmalla', 'cueroEnd', 'cuero', 'sa'],
  wat6: ['coraza', 'cmalla', 'cueroEnd', 'cuero', 'sa'],
  wsd: ['pdur', 'coraza', 'cmalla', 'cueroEnd', 'cuero', 'sa']
};

export const BESTIARY_LEVEL_PRESETS: readonly { label: string; shortLabel: string; factor: number }[] = [
  { label: '1. Muy Débil (Nivel Base Mínimo)', shortLabel: 'Muy Débil', factor: 0 },
  { label: '2. Débil (20%)', shortLabel: 'Débil', factor: 0.2 },
  { label: '3. Normal (40%)', shortLabel: 'Normal', factor: 0.4 },
  { label: '4. Fuerte (60%)', shortLabel: 'Fuerte', factor: 0.6 },
  { label: '5. Muy Fuerte (80%)', shortLabel: 'Muy Fuerte', factor: 0.8 },
  { label: '6. Demasiado Fuerte (Nivel Máximo)', shortLabel: 'Demasiado Fuerte', factor: 1.0 }
];

export const WSD1_OPTIONS = {
  tension: [
    { label: 'BOSS', val: -80 },
    { label: 'Middle Boss', val: -50 },
    { label: 'Muy alto', val: -20 },
    { label: 'Alto', val: -10 },
    { label: 'Medio', val: 0 },
    { label: 'Bajo', val: 5 },
    { label: 'Muy bajo', val: 15 }
  ],
  distancia: [
    { label: 'Lejísimos', val: -30 },
    { label: 'Muy lejos', val: -15 },
    { label: 'Lejos', val: -10 },
    { label: 'Dist. media', val: 0 },
    { label: 'Cerca', val: 10 },
    { label: 'Muy cerca', val: 15 },
    { label: 'Adyacente', val: 30 }
  ],
  tamano: [
    { label: 'Enorme', val: 20 },
    { label: 'Muy grande', val: 10 },
    { label: 'Grande', val: 5 },
    { label: 'Medio', val: 0 },
    { label: 'Pequeño', val: -5 },
    { label: 'Muy pequeño', val: -10 },
    { label: 'Ridículo', val: -20 }
  ],
  prep: [
    { label: '0 asaltos', val: -30 },
    { label: '1 asalto', val: -10 },
    { label: '2 asaltos', val: 10 },
    { label: '3 asaltos', val: 30 },
    { label: '4 asaltos', val: 45 },
    { label: '5 asaltos', val: 60 },
    { label: '6 asaltos (sin coste PP)', val: 100 }
  ]
} as const;

export interface Wsd2SpellType {
  id: string;
  label: string;
  critType: string;
  critTables: DtpCritTableKey[];
}

export const WSD2_SPELL_TYPES: readonly Wsd2SpellType[] = [
  { id: 'agua', label: 'Agua', critType: 'Impacto + frío', critTables: ['impacto', 'frio'] },
  { id: 'fuego', label: 'Fuego', critType: 'Impacto + calor', critTables: ['impacto', 'calor'] },
  { id: 'viento', label: 'Viento', critType: 'Impacto', critTables: ['impacto'] },
  { id: 'electrico', label: 'Eléctrico', critType: 'Impacto + electricidad', critTables: ['impacto', 'electricidad'] },
  { id: 'tierra', label: 'Tierra', critType: 'Impacto + aplastamiento', critTables: ['impacto', 'aplastamiento'] },
  { id: 'hielo', label: 'Hielo', critType: 'Impacto + frío', critTables: ['impacto', 'frio'] },
  { id: 'objetos', label: 'Lanz. objetos', critType: 'Impacto (según objeto)', critTables: ['impacto'] }
];

// ────────────────────────────────────────────────────────────────────────────
// WAT-1: ARMAS DE FILO (Pdur | Coraza | C.malla | CueroEnd | Cuero | S/A)
// ────────────────────────────────────────────────────────────────────────────
export const WAT1: readonly DtpAttackRow[] = [
  [1, 19, 'P', 'P', 'P', 'P', 'P', 'P'],
  [20, 50, 0, 0, 0, 0, 0, 0],
  [51, 55, 1, 1, 1, 0, 0, 0],
  [56, 60, 1, 2, 1, 0, 0, 0],
  [61, 65, 2, 2, 2, 0, 0, 0],
  [66, 70, 3, 3, 3, 2, 3, 0],
  [71, 75, 4, 3, 4, 3, 5, 0],
  [76, 80, 5, 4, 5, 5, '7A', 0],
  [81, 85, 6, 5, 6, 6, '9A', '9A'],
  [86, 90, 6, 5, 7, '7A', '10B', '10A'],
  [91, 95, 7, 6, 8, '9A', '12B', '11B'],
  [96, 100, 8, 6, 9, '10B', '13B', '13C'],
  [101, 105, 9, 7, '10A', '11B', '14C', '15C'],
  [106, 110, 10, 8, '11A', '12B', '15C', '17D'],
  [111, 115, '10T', '8A', '12B', '13C', '17C', '19D'],
  [116, 120, '11T', '9A', '13B', '15C', '18D', '20D'],
  [121, 125, '12T', '9A', '13C', '16C', '19D', '21E'],
  [126, 130, '13T', '10B', '14C', '17D', '20D', '23E'],
  [131, 135, '14A', '11B', '15C', '18D', '22D', '25E'],
  [136, 140, '15A', '11C', '16D', '20D', '23E', '27E'],
  [141, 145, '16A', '12D', '17D', '21E', '24E', '28E'],
  [146, 999, '18A', '12E', '18E', '22E', '25E', '30E']
];

// ────────────────────────────────────────────────────────────────────────────
// WAT-2: ARMAS CONTUNDENTES
// ────────────────────────────────────────────────────────────────────────────
export const WAT2: readonly DtpAttackRow[] = [
  [1, 19, 'P', 'P', 'P', 'P', 'P', 'P'],
  [20, 35, 0, 0, 0, 0, 0, 0],
  [36, 40, 0, 1, 0, 0, 0, 0],
  [41, 45, 1, 1, 1, 0, 0, 0],
  [46, 50, 1, 2, 2, 0, 0, 0],
  [51, 55, 2, 3, 3, 0, 0, 0],
  [56, 60, 2, 3, 4, 0, 0, 0],
  [61, 65, 3, 4, 5, 0, 0, 0],
  [66, 70, 4, 5, 6, 2, 3, 0],
  [71, 75, 5, 5, 7, 3, 5, 0],
  [76, 80, 6, 6, 8, 4, 6, 0],
  [81, 85, 7, 7, 9, 6, '7A', 6],
  [86, 90, 7, 8, 10, '7A', '8A', 8],
  [91, 95, 8, 8, 11, '8A', '9A', '9A'],
  [96, 100, 9, 9, '12A', '9B', '10B', '10B'],
  [101, 105, 10, 10, '13A', '10B', '11B', '12C'],
  [106, 110, '10T', '10A', '14B', '11B', '12B', '13C'],
  [111, 115, '11T', '11A', '15B', '12C', '13C', '14D'],
  [116, 120, '12T', '12B', '16C', '13C', '14C', '15D'],
  [121, 125, '13T', '13B', '17C', '15C', '15C', '17D'],
  [126, 130, '14T', '13C', '18C', '16C', '16D', '18E'],
  [131, 135, '15A', '14C', '19D', '17D', '17D', '19E'],
  [136, 140, '16A', '15D', '20D', '18D', '18E', '21E'],
  [141, 145, '18A', '16D', '21E', '19E', '19E', '22E'],
  [146, 999, '20A', '16E', '22E', '20E', '20E', '23E']
];

// ────────────────────────────────────────────────────────────────────────────
// WAT-3: ARMAS A 2 MANOS
// ────────────────────────────────────────────────────────────────────────────
export const WAT3: readonly DtpAttackRow[] = [
  [1, 19, 'P', 'P', 'P', 'P', 'P', 'P'],
  [20, 55, 0, 0, 0, 0, 0, 0],
  [56, 60, 0, 2, 0, 0, 0, 0],
  [61, 65, 2, 3, 0, 0, 0, 0],
  [66, 70, 2, 4, 3, 0, 6, 0],
  [71, 75, 4, 5, 5, 2, '8A', 0],
  [76, 80, 5, 6, 7, '4A', '10A', 0],
  [81, 85, 7, 7, 9, '7A', '13B', '10A'],
  [86, 90, 8, 8, 11, '9B', '15B', '13B'],
  [91, 95, 9, 9, '12A', '12B', '17C', '16C'],
  [96, 100, 10, 11, '14A', '14C', '20C', '19D'],
  [101, 105, 11, '12A', '16B', '17C', '22C', '22D'],
  [106, 110, '11T', '13A', '18B', '19C', '24C', '25D'],
  [111, 115, '12T', '14B', '20C', '22C', '27D', '28E'],
  [116, 120, '13T', '15B', '22C', '24D', '29D', '31E'],
  [121, 125, '14T', '16C', '24C', '27D', '31D', '33E'],
  [126, 130, '15T', '17C', '26D', '29D', '33E', '36E'],
  [131, 135, '16A', '19D', '28D', '32E', '36E', '39E'],
  [136, 140, '18A', '20D', '29E', '34E', '38E', '42E'],
  [141, 145, '20A', '21E', '31E', '37E', '40E', '45E'],
  [146, 999, '23A', '22E', '33E', '40E', '43E', '48E']
];

// ────────────────────────────────────────────────────────────────────────────
// WAT-4: PROYECTILES
// ────────────────────────────────────────────────────────────────────────────
export const WAT4: readonly DtpAttackRow[] = [
  [1, 19, 'P', 'P', 'P', 'P', 'P', 'P'],
  [20, 55, 0, 0, 0, 0, 0, 0],
  [56, 60, 0, 1, 0, 0, 0, 0],
  [61, 65, 1, 2, 1, 0, 0, 0],
  [66, 70, 2, 4, 3, 0, 6, 0],
  [71, 75, 3, 5, 5, 2, '7A', '10A'],
  [76, 80, 4, 6, 6, '5A', '9A', '12B'],
  [81, 85, 5, 7, 7, '6A', '10B', '13B'],
  [86, 90, 6, 8, 8, '8B', '12B', '15C'],
  [91, 95, 7, 9, 10, '12B', '14C', '18C'],
  [96, 100, 8, 10, 12, '13C', '16C', '20C'],
  [101, 105, 9, '12A', 13, '15C', '18C', '23D'],
  [106, 110, 10, '13A', 14, '16C', '20C', '26D'],
  [111, 115, 11, '14B', 15, '18C', '22D', '29D'],
  [116, 120, '11T', '15B', 16, '20D', '25D', '31D'],
  [121, 125, '12T', '16C', 18, '22D', '28D', '33E'],
  [126, 130, '14T', '17C', 20, '25D', '31E', '36E'],
  [131, 135, '15T', '18D', 22, '28E', '34E', '39E'],
  [136, 140, '16T', '20D', '24A', '30E', '36E', '42E'],
  [141, 145, '18A', '21E', '26A', '32E', '38E', '44E'],
  [146, 999, '20A', '22E', '28B', '34E', '40E', '46E']
];

// ────────────────────────────────────────────────────────────────────────────
// WAT-5: GARRAS Y DIENTES (Coraza | C.malla | CueroEnd | Cuero | S/A)
// ────────────────────────────────────────────────────────────────────────────
export const WAT5: readonly DtpAttackRow[] = [
  [1, 19, 'P', 'P', 'P', 'P', 'P'],
  [20, 45, 'F', 'F', 'F', 'F', 'F'],
  [46, 50, 0, 0, 0, 0, 1],
  [51, 55, 0, 0, 0, 0, 2],
  [56, 60, 1, 0, 0, 1, 4],
  [61, 65, 1, 1, 1, 2, '5T'],
  [66, 70, 2, 2, 2, 4, '6T'],
  [71, 75, 3, 3, 3, 5, '8T'],
  [76, 80, 4, 4, 5, '7T', '9A'],
  [81, 85, 5, 5, '7T', '9T', '10A'],
  [86, 90, 6, '6T', '8T', '10A', '12A'],
  [91, 95, '6T', '7T', '9A', '11A', '13B'],
  [96, 100, '7T', '8A', '10A', '12A', '14B'],
  [101, 105, '7A', '9A', '11A', '13B', '15B'],
  [106, 110, '8A', '10A', '12B', '15B', '17C'],
  [111, 115, '9A', '11B', '13B', '16C', '19C'],
  [116, 120, '10B', '11B', '14C', '17C', '20D'],
  [121, 125, '14B', '15B', '18C', '20C', '26D'],
  [126, 130, '16B', '18C', '20C', '23D', '28E'],
  [131, 135, '18C', '20C', '22D', '25D', '30E'],
  [136, 140, '20C', '23D', '26D', '30E', '36E'],
  [141, 145, '22D', '25D', '29E', '33E', '38E'],
  [146, 999, '24E', '27E', '32E', '36E', '40E']
];

// ────────────────────────────────────────────────────────────────────────────
// WAT-6: AGARRAR Y DESEQUILIBRAR (Coraza | C.malla | CueroEnd | Cuero | S/A)
// ────────────────────────────────────────────────────────────────────────────
export const WAT6: readonly DtpAttackRow[] = [
  [1, 2, 'P', 'P', 'P', 'P', 'P'],
  [3, 19, 'P', 'P', 'P', 'P', 'P'],
  [20, 45, 'F', 'F', 'F', 'F', 'F'],
  [46, 50, 0, 0, 0, 0, 0],
  [51, 55, 0, 0, 0, 0, 0],
  [56, 60, 1, 0, 0, 0, 0],
  [61, 65, 1, 0, 0, 0, 1],
  [66, 70, '2T', 1, 0, 1, 1],
  [71, 75, '2A', '2T', 1, 3, 2],
  [76, 80, '3A', '3T', 2, '4T', 4],
  [81, 85, '3A', '4A', '4T', '6T', 5],
  [86, 90, '4A', '4A', '5T', '7T', '7T'],
  [91, 95, '4A', '5A', '6T', '8A', '8T'],
  [96, 100, '5B', '6A', '7A', '9A', '10T'],
  [101, 105, '5B', '7A', '8A', '10A', '11A'],
  [106, 110, '6C', '8B', '10A', '12B', '14A'],
  [111, 115, '7C', '9C', '11B', '13B', '15A'],
  [116, 120, '8C', '10C', '12B', '14C', '16B'],
  [121, 125, '10D', '11C', '14B', '16C', '18B'],
  [126, 130, '11D', '13D', '16C', '18C', '20B'],
  [131, 135, '12D', '15D', '18C', '20D', '22C'],
  [136, 140, '14E', '19D', '22C', '26D', '28C'],
  [141, 145, '16E', '21E', '25D', '28D', '30C'],
  [146, 999, '18E', '23E', '27E', '30E', '33D']
];

// ────────────────────────────────────────────────────────────────────────────
// WAT-7: SIN ARMAS (MANOS / PIES)
// ────────────────────────────────────────────────────────────────────────────
export const WAT7: readonly DtpAttackRow[] = [
  [1, 19, 'P', 'P', 'P', 'P', 'P', 'P'],
  [20, 35, 'F', 'F', 'F', 'F', 'F', 'F'],
  [36, 40, 'F', 0, 0, 0, 0, 0],
  [41, 45, 'F', 0, 0, 0, 0, 0],
  [46, 50, 'F', 0, 0, 0, 0, 0],
  [51, 55, 0, 0, 0, 0, 0, 0],
  [56, 60, 0, 0, 0, 0, 0, 0],
  [61, 65, 0, 1, 0, 0, 0, 0],
  [66, 70, 0, 1, 1, 0, 0, 0],
  [71, 75, 1, 1, 1, 0, 0, 0],
  [76, 80, 1, 2, 2, 1, 2, 0],
  [81, 85, 1, 2, 2, 2, 3, 5],
  [86, 90, 2, 3, 3, 4, 5, 7],
  [91, 95, 2, 3, 4, 5, 7, 8],
  [96, 100, 2, 4, 4, 6, '8A', '9A'],
  [101, 105, 3, 4, 5, '7A', '9A', '10A'],
  [106, 110, 3, 5, 5, '8A', '10B', '12B'],
  [111, 115, 4, 6, 6, '9B', '11B', '13B'],
  [116, 120, 5, 6, 7, '10B', '13C', '14C'],
  [121, 125, 5, 7, '8A', '11C', '14C', '15C'],
  [126, 130, 6, 8, '9A', '12C', '15C', '17D'],
  [131, 135, 6, '8A', '10A', '13D', '16D', '18D'],
  [136, 140, 7, '9A', '11A', '14D', '17D', '19D'],
  [141, 145, '8T', '9A', '12B', '15D', '18D', '20E'],
  [146, 999, '9A', '10B', '13B', '16E', '19E', '22E']
];

// ────────────────────────────────────────────────────────────────────────────
// WAT-8: LANZAMIENTO DE OBJETOS
// ────────────────────────────────────────────────────────────────────────────
export const WAT8: readonly DtpAttackRow[] = [
  [1, 19, 'P', 'P', 'P', 'P', 'P', 'P'],
  [20, 35, 'F', 0, 0, 0, 0, 'P'],
  [36, 40, 'F', 0, 0, 0, 0, 0],
  [41, 45, 'F', 0, 0, 0, 0, 0],
  [46, 50, 0, 1, 0, 0, 0, 0],
  [51, 55, 0, 1, 1, 0, 0, 0],
  [56, 60, 0, 2, 1, 0, 0, 0],
  [61, 70, 0, 2, 2, 0, 0, 0],
  [71, 75, 1, 3, 2, 2, 3, 0],
  [76, 80, 1, 3, 3, 3, 4, 6],
  [81, 85, 1, 4, 3, 4, 5, 7],
  [86, 90, 2, 5, 4, 5, 6, 8],
  [91, 95, 2, 5, 5, 6, 7, 9],
  [96, 100, 2, 6, 6, 7, '7A', '10A'],
  [101, 105, 3, 6, 7, '8A', '8A', '11B'],
  [106, 110, 3, 7, 8, '9A', '10B', '12B'],
  [111, 115, 4, 7, 9, '10B', '11B', '12C'],
  [116, 120, 5, 8, '10A', '12B', '12C', '13C'],
  [121, 125, 5, '8A', '11A', '13C', '14C', '15D'],
  [126, 130, 6, '9A', '12B', '13C', '15D', '16D'],
  [131, 135, 6, '9A', '12B', '15D', '16D', '18D'],
  [136, 140, 7, '10B', '13C', '15D', '18D', '20E'],
  [141, 145, '8T', '10C', '13D', '17E', '20E', '22E'],
  [146, 999, '9A', '11D', '14E', '18E', '22E', '24E']
];

// ────────────────────────────────────────────────────────────────────────────
// WSD-3: TABLA DE SORTILEGIOS DIRIGIDOS
// ────────────────────────────────────────────────────────────────────────────
export const WSD3: readonly DtpAttackRow[] = [
  [1, 19, 'P', 'P', 'P', 'P', 'P', 'P'],
  [20, 20, 0, 2, 1, 0, 0, 1],
  [21, 24, 0, 2, 1, 0, 0, 1],
  [25, 28, 0, 3, 2, 1, 0, 2],
  [29, 32, 0, 4, 3, 2, 1, 3],
  [33, 36, 0, '5A', 4, 3, 2, 4],
  [37, 40, 0, '6A', '5A', 4, 3, 5],
  [41, 44, 1, '7A', '6A', '5A', 4, 6],
  [45, 48, 1, '8A', '7A', '6A', 5, '7A'],
  [49, 52, 1, '9A', '8A', '7A', '6A', '8A'],
  [53, 56, 2, '10B', '9A', '8A', '7A', '9A'],
  [57, 60, 2, '11B', '10B', '9A', '8A', '10B'],
  [61, 64, 3, '12B', '11B', '10B', '9A', '11B'],
  [65, 68, 3, '12B', '11B', '10B', '10A', '12B'],
  [69, 72, 4, '13B', '12B', '11B', '11A', '13B'],
  [73, 76, 4, '13C', '12C', '11B', '11B', '14C'],
  [77, 80, '5A', '14C', '12C', '12C', '12B', '15C'],
  [81, 84, '6A', '14C', '13C', '12C', '12B', '16C'],
  [85, 88, '7A', '15C', '14C', '13C', '13B', '17C'],
  [89, 92, '8A', '15D', '14D', '13C', '13B', '18C'],
  [93, 96, '9A', '16D', '15D', '14D', '14C', '19C'],
  [97, 99, '10B', '16D', '15D', '14D', '14C', '19C'],
  [100, 103, '11B', '18D', '16D', '15D', '14D', '20C'],
  [104, 107, '12B', '19D', '16D', '15D', '15D', '21D'],
  [108, 110, '12B', '20D', '18D', '16D', '15D', '22D'],
  [111, 113, '13B', '22D', '19D', '16D', '16D', '24D'],
  [114, 116, '13C', '23D', '20D', '18D', '17D', '25D'],
  [117, 118, '14C', '24D', '22D', '19D', '18D', '28D'],
  [119, 119, '14C', '25D', '23D', '19D', '19D', '29D'],
  [120, 999, '15C', '25D', '23D', '20D', '20D', '30D']
];

export const TABLE_META: Record<DtpAttackTableKey, DtpAttackTableMeta> = {
  wat1: {
    key: 'wat1',
    name: 'WAT-1 · Armas de Filo',
    shortName: 'Armas de Filo',
    critType: 'Tajo',
    critEmoji: '🗡️',
    critTables: ['tajo'],
    data: WAT1,
    armorCols: ARMOR_COLS.standard,
    pifiaTable: 'empunada'
  },
  wat2: {
    key: 'wat2',
    name: 'WAT-2 · Armas Contundentes',
    shortName: 'Contundentes',
    critType: 'Impacto / Aplastamiento',
    critEmoji: '🔨',
    critTables: ['impacto', 'aplastamiento'],
    data: WAT2,
    armorCols: ARMOR_COLS.standard,
    pifiaTable: 'empunada'
  },
  wat3: {
    key: 'wat3',
    name: 'WAT-3 · Armas a 2 Manos',
    shortName: 'A 2 Manos',
    critType: 'Tajo / Aplastamiento',
    critEmoji: '⚔️',
    critTables: ['tajo', 'aplastamiento'],
    data: WAT3,
    armorCols: ARMOR_COLS.standard,
    pifiaTable: 'empunada'
  },
  wat4: {
    key: 'wat4',
    name: 'WAT-4 · Proyectiles',
    shortName: 'Proyectiles',
    critType: 'Perforación',
    critEmoji: '🏹',
    critTables: ['perforacion'],
    data: WAT4,
    armorCols: ARMOR_COLS.standard,
    pifiaTable: 'proyectil'
  },
  wat5: {
    key: 'wat5',
    name: 'WAT-5 · Garras y Dientes',
    shortName: 'Garras / Dientes',
    critType: 'Tajo / Perforación',
    critEmoji: '🐾',
    critTables: ['tajo', 'perforacion'],
    data: WAT5,
    armorCols: ARMOR_COLS.wat5,
    pifiaTable: 'empunada',
    note: 'Sin columna Piel Dura. Seleccionar armadura sin Pdur.'
  },
  wat6: {
    key: 'wat6',
    name: 'WAT-6 · Agarrar / Desequilibrar',
    shortName: 'Agarrar',
    critType: 'Desequilibrio / Presa',
    critEmoji: '🤼',
    critTables: ['desequilibrio', 'presa'],
    data: WAT6,
    armorCols: ARMOR_COLS.wat6,
    pifiaTable: 'empunada',
    note: 'Sin columna Piel Dura. Pifia en 01-02.'
  },
  wat7: {
    key: 'wat7',
    name: 'WAT-7 · Sin Armas (Manos/Pies)',
    shortName: 'Manos / Pies',
    critType: 'Impacto',
    critEmoji: '👊',
    critTables: ['impacto'],
    data: WAT7,
    armorCols: ARMOR_COLS.standard,
    pifiaTable: 'empunada'
  },
  wat8: {
    key: 'wat8',
    name: 'WAT-8 · Lanzamiento de Objetos',
    shortName: 'Lanzamiento',
    critType: 'Impacto / Aplastamiento',
    critEmoji: '🪨',
    critTables: ['impacto', 'aplastamiento'],
    data: WAT8,
    armorCols: ARMOR_COLS.standard,
    pifiaTable: 'proyectil',
    note: 'No suma BL sino MM + adolescencia de lanzamiento.'
  },
  wsd: {
    key: 'wsd',
    name: 'WSD · Sortilegios Dirigidos',
    shortName: 'Sortilegios',
    critType: 'Según tipo de hechizo (WSD-2)',
    critEmoji: '✨',
    critTables: ['impacto', 'frio'],
    data: WSD3,
    armorCols: ARMOR_COLS.wsd,
    pifiaTable: 'hechizo',
    isMagic: true,
    note: 'Suma BM atacante − BDM defensor + modificadores WSD-1 a la tirada. Pifia en ≤19 → tabla WFP-3.'
  }
};

// ────────────────────────────────────────────────────────────────────────────
// TABLAS DE CRÍTICOS (WCT-1 a WCT-12)
// ────────────────────────────────────────────────────────────────────────────
export const CRIT_TABLES: Record<DtpCritTableKey, DtpCritTable> = {
  tajo: {
    key: 'tajo',
    name: 'WCT-6 · Críticos de Tajo',
    rows: [
      [-49, 5, 'Sin cortes, 0 pv extra.'],
      [6, 20, 'Herida leve en la pantorrilla, 1pv/a.'],
      [21, 35, 'Corte en la parte superior de la pierna, 5 pv. Sin grebas, 2 pv/a.'],
      [36, 49, 'Herida leve en el pecho, 3pv, 1pv/a y -5 ACT hasta final de la lucha.'],
      [50, 50, 'Cortada la mano secundaria, 12 pv.'],
      [51, 65, 'Herida leve en el antebrazo, 4pv y 2pv/a hasta recibir cura.'],
      [66, 79, 'Herida moderada en el muslo. 6 pv y 2 pv/a hasta final de la lucha. Aturdido 2 as. y -10 ACT 10 minutos. 50 % de probabilidad de que el arma se rompa.'],
      [80, 80, 'Un tajo en el cuello secciona la arteria carótida. Cuello roto. Muere tras 2 as. de intensa agonía. Aplicar tratamiento supone MM media y 3v20.'],
      [81, 86, 'Tajo en músculos y tendones del brazo primario. Si no se llevan grebas, brazo inutilizado durante toda la partida, 10 pv.'],
      [87, 89, 'Un ojo ensartado, 10 pv y aturdido 1 asalto. Si llevas casco, salvas el ojo, pero se rompen casco y arma atacante.'],
      [90, 90, 'Destripado. Muerte instantánea, 25 % de probabilidad de que el arma se quede atascada en el contrincante 2 asaltos.'],
      [91, 96, 'Inconsciente 6 horas por un tajo en un lado de la cabeza. 15 pv. El yelmo lo evita pero se rompe. Reanimar supone al menos 4 v20.'],
      [97, 99, 'Pierna izquierda cortada bajo la rodilla. 20 pv y 10 pv/a hasta recibir cura. Cae y se desmaya. MM reducida a 0 para siempre.'],
      [100, 100, 'Tajo abierto en el costado. Inconsciente y muerte en 3 asaltos por daños masivos.'],
      [101, 106, 'Grave tajo en el abdomen, 10 pv y 8pv/a hasta recibir cura. Aturdido 4 asaltos.'],
      [107, 109, 'Brazo primario cortado, saliendo despedido haciendo un C de impacto al PJ más cercano. 20 pv.'],
      [110, 110, 'Corazón empalado. Muerte instantánea, 75 % de probabilidad de que el arma se rompa.'],
      [111, 116, 'Mano primaria cortada, 12 pv/a hasta recibir cura. Aturdido 6 asaltos. El tratamiento para salvar la mano implica MM difícil y 6v20.'],
      [117, 119, 'Tajo en la espina dorsal. Colapso inmediato y parálisis de cintura para abajo durante 1 hora.'],
      [120, 999, 'El filo pasa como un cuchillo en mantequilla por el cuello. La cabeza sale despedida aplicando un C de impacto al PJ más cercano.']
    ]
  },
  impacto: {
    key: 'impacto',
    name: 'WCT-4 · Críticos de Impacto',
    rows: [
      [-49, 5, 'Ni un rasguño, 0 pv.'],
      [6, 20, 'Golpe sesgado, 5 pv.'],
      [21, 35, 'Golpe tambaleante en el costado, 10 pv y aturdido 1 asalto.'],
      [36, 49, 'Golpe fuerte en el hombro, gira y retrocede 3 cuadros. 12 pv y aturdido 2 asaltos.'],
      [50, 50, 'Porrazo en el brazo del escudo, que se rompe. Si no lleva escudo, brazo inmovilizado 10 minutos.'],
      [51, 65, 'Golpe en la pierna. Derribado, 8 pv y grebas rotas si lleva.'],
      [66, 79, 'Golpe en las costillas. 15 pv y dificultad para respirar, -20 MM durante 10 minutos cronometrados.'],
      [80, 80, 'Golpe a la cabeza. 20 pv y casco roto. Sin casco, secuelas internas que reducen la INT a 0 para siempre.'],
      [81, 86, 'Golpe en la parte superior de la pierna. 15 y -10 ACT hasta fin de combate. Sin grebas, MM a la mitad hasta fin de partida. 50 % de probabilidad de que el arma se rompa.'],
      [87, 89, 'Impacto en el cuello. 12 pv, aturdido 5 asaltos y sin habla toda la partida. Si no lleva armadura, pérdida de habla permanente.'],
      [90, 90, 'Golpe en la sien. 20 minutos paralizado de cuello para abajo.'],
      [91, 96, 'Rodilla dislocada por el golpe, 15 pv y -15 ACT hasta final de mapa.'],
      [97, 99, 'Impacto en el abdomen, 18 pv y 8 asaltos aturdido. Sin armadura, muerte en 6 asaltos salvo recibir, al menos, 2 v20.'],
      [100, 100, 'La cabeza se convierte en una pelota de baseball, que sale despedida haciendo un C de impacto al PJ más cercano.'],
      [101, 106, 'Golpe a la mandíbula, que se rompe. No podrá hablar ni tomar pociones durante 30 minutos. 75% de que el arma se rompa con el golpe.'],
      [107, 109, 'Hueso clavado en órgano interno por fuerte golpe. Muerte en 6 asaltos si no restablece sus PV a 100.'],
      [110, 110, 'Pecho destrozado. Estallan pulmones y corazón. Muerte instantánea que lo deja todo hecho un asco... El inventario revienta también.'],
      [111, 116, 'Gira sobre sí mismo por el impacto, cae al suelo y se rompe los 2 brazos. -40 ACT toda la partida (salvo sello de regeneración).'],
      [117, 119, 'El porrazo destroza el cráneo en miles de partículas. Muerte instantánea y el arma homicida destruída.'],
      [120, 999, 'El porrazo aniquila todo el esqueleto. El blanco queda reducido a una pulpa gelatinosa (y su inventario también).']
    ]
  },
  aplastamiento: {
    key: 'aplastamiento',
    name: 'WCT-5 · Críticos de Aplastamiento',
    rows: [
      [-49, 5, 'Ni un rasguño, 0 pv.'],
      [6, 20, 'Fractura leve en las costillas, 5 pv y -5 ACT hasta fin de combate.'],
      [21, 35, 'Golpe en el costado, 4 pv y -40 ACT hasta el siguiente asalto.'],
      [36, 49, 'Golpe en el antebrazo, 5 pv y 2 asaltos aturdido. 50% de probabilidad de que el arma atacante se rompa.'],
      [50, 50, 'Golpe duro al brazo secundario. Si lleva escudo se rompe; si no, brazo inútil 30 minutos.'],
      [51, 65, 'Golpe al hombro del brazo secundario, que rompe el escudo o lo que lleve. Si no lleva escudo, hombro roto y brazo inutilizado hasta el final de la lucha.'],
      [66, 79, 'Hueso de la pierna roto, 12 pv y -40 ACT durante 30 minutos. Aturdido 2 asaltos. 50% de probabilidad de que el arma se rompa.'],
      [80, 80, 'Golpe en la frente, 30 pv y un ojo destruído, que reduce PRE a la mitad. Aturdido el resto del combate. Si llevas casco, evitas el daño, se rompe y 20 pv.'],
      [81, 86, 'El golpe aplasta el brazo principal, que queda inutilizado hasta recibir, al menos, 2 v20. 8pv y aturdido 2 asaltos.'],
      [87, 89, 'Rodilla hecha trizas, 9 pv y -60 MM hasta recibir una RE o cura mágica. 70 % de probabilidad de que el arma se rompa.'],
      [90, 90, 'Vértebras del cuello aplastadas. Paralizado de hombros hacia abajo 30 minutos. 25 pv y 1 asalto inconsciente.'],
      [91, 96, 'Craneo aplastado que reduce tu INT a la mitad. Se evita llevando casco, pero se rompe.'],
      [97, 99, 'Golpe tremendo al pecho hace que las costillas perforen los pulmones. Cae y muere en 6 as. salvo recibir, al menos, 3 v20.'],
      [100, 100, 'Golpe en la mandíbula, que se hunde hasta el cerebro. Muerte instantánea.'],
      [101, 106, 'El golpe rompe la cadera, 15 pv y -50 ACT; aún curado, arrastrará un -25 ACT toda la partida.'],
      [107, 109, 'Un golpe en el cuello aplasta la garganta. Dificultad para respirar y -30 ACT 30 minutos, 25 pv.'],
      [110, 110, 'Cadera aplastada, 35 pv y aturdido 2 asaltos. Activo los siguientes 4 asaltos; después muere por fallo interno salvo recibir, al menos, 60 pv en pociones.'],
      [111, 116, 'Brazo principal aplastado y fino como el papel. Brazo inutilizado (obviamente), 20 pv y aturdido 2 asatos. Se rompe el arma.'],
      [117, 119, 'Una presión brutal aplasta la cavidad torácica. 25 pv. Cae y muere en 3 asaltos salvo restaurar sus pv a 100.'],
      [120, 999, 'Presión insoportable en el pecho. El corazón queda destruído y el sujeto muere en el acto. Buen trabajo.']
    ]
  },
  perforacion: {
    key: 'perforacion',
    name: 'WCT-7 · Críticos de Perforación',
    rows: [
      [-49, 5, 'Golpe oblicuo sin daño extra.'],
      [6, 20, 'Pinchazo leve, 3 pv.'],
      [21, 35, 'Pinchazo en el muslo. 3 pv. Si no lleva armadura, 3 pv/a hasta fin de lucha.'],
      [36, 49, 'Herida leve en el antebrazo, 2 pv y aturdido 1 asalto.'],
      [50, 50, 'Diana en el centro de la mano secundaria, que queda inutilizada, 15 pv.'],
      [51, 65, 'Impacto en un lado del pecho, 5 pv y 1pv/a. Aturdido 1 asalto.'],
      [66, 79, 'Impacto en la parte superior de la pierna. Tendones desgarrados, 8 pv y -25 ACT 20 minutos.'],
      [80, 80, 'Impacto en el cuello, nervios y vasos sanguíneos seccionados. Muerte por fallo en el corazón. Cae dejando un gran charco de sangre.'],
      [81, 86, 'Perforado el brazo primaro, 12 pv y aturdido 3 asaltos. -15 ACT hasta recibir, al menos, 3 v20.'],
      [87, 89, 'Rodilla perforada. Derribado y aturdido 3 asaltos. -20 MM para siempre; 50% de probabilidad de que el arma (no arco) se rompa.'],
      [90, 90, 'Impacto en los pulmones. Cae y queda inconsciente; muerte en 2 asaltos si no recibe, al menos, 80 pv en pociones o cura mágica.'],
      [91, 96, 'Impacto en un lado de la cabeza. Inconsciente 6 horas y después muere. El casco evita esto, pero se rompe, y 15 pv.'],
      [97, 99, 'El proyectil entra por el ano. El fuerte grito de dolor infringe a todos los presentes un B de desequilibrio. 25 pv y 20 minutos sin poder andar.'],
      [100, 100, 'El proyectil entra por el ojo. Muerte instantánea, una auténtica diana.'],
      [101, 106, 'Herida grave en el abdomen. 10 pv y aturdido 4 asaltos. 6 pv/a y -20 ACT hasta recibir, al menos, 3 v20.'],
      [107, 109, 'Estocada que revienta la mano primaria. Mano inutilizada, 25 pv y aturdido 2 asaltos.'],
      [110, 110, 'Estocada que atraviesa el corazón. Retrocede girando sobre sí mismo 3 cuadros hasta fallecer. 70 % de que el arma (no arco) se rompa.'],
      [111, 116, 'Estocada en la pierna, tendón tocado. Derribado y aturdido 2 asaltos. Las secuelas dejan -20 MM toda la partida.'],
      [117, 119, 'Impacto en el vientre, 9 pv, derribado. Muere en 6 asaltos de intensa agonía si no recibe, al menos, 80 pv en pociones (o cura mágica).'],
      [120, 999, 'Atravesado de oreja a oreja. BULL.']
    ]
  },
  calor: {
    key: 'calor',
    name: 'WCT-1 · Críticos de Calor',
    rows: [
      [-49, 5, 'Aire caliente, 0 pv.'],
      [6, 20, 'Fuerte calor con poco efecto, 3 pv.'],
      [21, 35, 'Quemadura leve, 8 pv.'],
      [36, 49, 'Cegado 3 asaltos por humo ardiente. 12 pv.'],
      [50, 50, 'Mano secundaria carbonizada. 15 pv.'],
      [51, 58, 'La ropa comienza a arder y tarda 2 as. en apagarse. 8pv/a.'],
      [59, 65, 'Un fuerte fogonazo carboniza el arma que lleves equipada. 10 pv.'],
      [66, 79, 'Derribado por tremendo impacto. Se te cae el arma, y destruída la defensa que tengas en las piernas. 12 pv.'],
      [80, 80, 'Impacto en la cabeza. Rostro quemado. Pierdes tu casco; si no llevas, inconsciente y 15 pv/a hasta recibir curación.'],
      [81, 86, 'El fuego se apodera de la espalda. Pierdes un objeto de defensa aleatorio de la ficha. 2pv/a hasta recibir curación.'],
      [87, 89, 'Cegado hasta terminar el combate por un tremendo fogonazo. Pierdes tu casco. Si no llevas casco, 25 pv.'],
      [90, 90, 'Impacto directo en el pecho, 20 pv. Pierdes tu armadura, y si no llevas, otros 20 pv e inconsciente 2 asaltos.'],
      [91, 96, 'Tu casco se rompe. Si no llevas casco, pierdes un ojo y tu PRE se ve reducida a la mitad para siempre. Aturdido 3 asaltos.'],
      [97, 99, 'El fuego se apodera de una pierna. Si no llevas grebas, que se rompen, una pierna prácticamente inutilizada, lo que reduce tu MM a la mitad para siempre.'],
      [100, 100, 'Impacto en el cuello que funde las vértebras y pega la piel a la ropa. Paralizado de cuello para abajo durante 30 minutos cronometrados. 35 pv.'],
      [101, 106, 'Impacto en una pierna, 15 pv. Si no llevas grebas, -70 act durante 10 minutos.'],
      [107, 109, 'Impacto en la cabeza. Si no llevas casco, que se rompe, cegado durante 30 minutos cronometrados. 20 pv y aturdido 3 asaltos.'],
      [110, 110, 'Cintura carbonizada. El sujeto queda partido por la mitad, y todos sus objetos son destruídos. Se evita llevando armadura pero esta, junto con todo el inventario, queda carbonizada.'],
      [111, 116, 'Mano dominante carbonizada. 20 pv y aturdido 3 asaltos.'],
      [117, 119, 'El fuego se apodera del cuerpo. Todo el inventario destruído y muerte en 6 asaltos salvo que se apague el fuego. 25 pv.'],
      [120, 999, '¿Llevas cabeza? Pues ya no la llevas. Si llevas casco sobrevives, pero se rompe y pierdes la mitad de tus PV redondeando hacia arriba. -80 ACT. durante una hora cronometrada.']
    ]
  },
  frio: {
    key: 'frio',
    name: 'WCT-2 · Críticos de Frío',
    rows: [
      [-49, 5, 'Fresca brisa, 0 pv.'],
      [6, 20, 'Golpe frío y seco, 1 asalto aturdido.'],
      [21, 35, 'Congelación leve. 1 asalto congelado.'],
      [36, 49, 'Mucho frío, 10 pv.'],
      [50, 50, 'Mano secundaria cristalizada. Después explota de forma muy bonita. 15 pv.'],
      [51, 58, 'Fuerte ráfaga helada, congelado 3 asaltos. 8 pv por asalto congelado.'],
      [59, 65, 'Fuerte viento helado rompe el arma que lleves equipada. 10 pv.'],
      [66, 79, 'Derribado por tremendo impacto. Se te cae el arma, y destruída la defensa que tengas en las piernas. 12 pv.'],
      [80, 80, 'Impacto en la cabeza. Pierdes la nariz, así como el olfato. Pierdes tu casco, que evita la pérdida de la nariz. 12 pv.'],
      [81, 86, 'Congelado 3 asaltos de cuello para abajo. Pierdes un objeto aleatorio de ataque o defensa. 15 pv.'],
      [87, 89, 'Ambos brazos congelados durante 1d4 asaltos + 1. Se rompe todo lo que lleves en las manos. 20 pv.'],
      [90, 90, 'Impacto directo en el pecho, 20 pv. Pierdes tu armadura, y si no llevas, otros 20 pv y congelado 3 asaltos.'],
      [91, 96, 'Tu casco se rompe. Si no llevas casco, pierdes un ojo y tu PRE se ve reducida a la mitad para siempre. Aturdido 3 asaltos.'],
      [97, 99, 'El frío se apodera de tu mano dominante. El fuerte trauma reduce la movilidad de esa mano a la mitad durante toda la partida.'],
      [100, 100, 'Impacto en el cuello que congela la espina dorsal. Congelado de cuello para abajo durante 30 minutos cronometrados. 30 pv.'],
      [101, 106, 'Impacto en una pierna, 15 pv. Si no llevas grebas, -70 act durante 10 minutos.'],
      [107, 109, 'Impacto directo. Si no llevas armadura, que se rompe, congelado 30 minutos cronometrados. 20 pv.'],
      [110, 110, 'Congelación total. Todos los objetos del inventario destruídos. Se evita llevando armadura, pero se rompe junto con todo el inventario.'],
      [111, 116, 'Mano dominante cristalizada. 20 pv y aturdido 3 asaltos. Mano inservible.'],
      [117, 119, 'Torrente sanguíneo congelado. Todo el inventario destruído y muerte en 6 asaltos salvo que se le aplique calor.'],
      [120, 999, '¿Llevas cabeza? Pues ya no la llevas. Si llevas casco sobrevives, pero se rompe y pierdes la mitad de tus PV redondeando hacia arriba. -80 a la actividad durante una hora cronometrada.']
    ]
  },
  electricidad: {
    key: 'electricidad',
    name: 'WCT-3 · Críticos de Electricidad',
    rows: [
      [-49, 5, 'Pelos de punta. 0 pv.'],
      [6, 20, 'Pequeña descarga. Si lleva cota de malla, aturdido 1 asalto.'],
      [21, 35, 'Explosión de luz. Cegado 1 asalto.'],
      [36, 49, 'Descarga moderada. 6 pv. Si lleva cota de malla aturdido 2 asaltos.'],
      [50, 50, 'La descarga destruye los tendones del brazo secundario, que queda inservible.'],
      [51, 65, 'Descarga potente, 9 pv y 10 a la actividad 3 asaltos.'],
      [66, 79, 'Impacto en el brazo secundario, que queda inservible 30 minutos.'],
      [80, 80, 'Impacto en el costado que colapsa el sistema nervioso. -60 a la actividad durante una hora cronometrada. Si lleva armadura evita el daño, pero se rompe.'],
      [81, 86, 'Golpe en el brazo del arma, que se rompe estallando en mil pedazos, haciendo un C de impacto a todo PJ o PNJ cercano.'],
      [87, 89, 'Completamente cubierto por electricidad. Cae en shock y muere en 5 asaltos si no recibe cura. Durante 30 minutos, todo PJ o PNJ que toque recibirá un C de elect.'],
      [90, 90, 'Impacto en la cabeza. Muerte directa si no lleva casco. Si lleva, se rompe y -50 a la actividad toda la partida.'],
      [91, 96, 'Impacto en el pecho. Si lleva cota de malla, se funde con el torso y no se la podrá quitar. Si no, inconsciente 6 horas o hasta recibir tratamiento.'],
      [97, 99, 'El fuerte impacto destroza 2 armas o defensas al azar de tu inventario.'],
      [100, 100, 'El sistema nervioso actúa como superconductor. La inmediata muerte proporciona a los presentes un espectáculo de luces.'],
      [101, 106, 'Impacto en la cara. Pierde la nariz y el olfato. Si llevas casco se evita, pero se rompe y quedas cegado 3 asaltos.'],
      [107, 109, 'Ambos brazos paralizados por el shock durante una hora. Además, se rompe todo lo que llevara en las manos.'],
      [110, 110, 'La cabeza ya no está disponible para su uso. Humo y ozono rodean el cuerpo sin vida.'],
      [111, 116, 'El brazo dominante queda destruído por dentro. Inservible para siempre.'],
      [117, 119, 'El impacto parte por la mitad al sujeto. La descarga se extiende e infringe un A de elect. a los que estén en un radio de 3 cuadros.'],
      [120, 999, 'La descarga deshace la estructura celular. Todo el cuerpo se convierte en polvo.']
    ]
  },
  desequilibrio: {
    key: 'desequilibrio',
    name: 'WCT-8 · Críticos de Desequilibrio',
    rows: [
      [-49, 5, 'Demasiado débil.'],
      [6, 20, 'Golpe leve al brazo, 2 pv y -5 ACT durante 2 asaltos.'],
      [21, 35, 'Golpe leve en la pierna. 4 pv; si no lleva grebas, aturdido 1 asalto.'],
      [36, 49, 'Golpe al brazo secundario, que rompe lo que lleves. 5 pv y -10 ACT 2 asaltos.'],
      [50, 50, 'La caída rompe el brazo secundario, así como lo que lleve equipado en él. Brazo inútil 30 minutos.'],
      [51, 65, 'Golpetazo en el pecho, reculando 1 cuadro. -10 ACT 3 asaltos.'],
      [66, 79, 'Golpe en el codo primario. Brazo dormido 3 asaltos y al suelo lo que lleve en él.'],
      [80, 80, 'Brutal golpe en la cadera. Blanco derribado. Una pierna inutilizada toda la partida con -60 MM.'],
      [81, 86, 'Golpe en el costado. Desplazado 2 cuadros. Se le cae todo lo que lleve en las manos y aturdido 2 asaltos.'],
      [87, 89, 'El tropiezo le hace caer en una posición embarazosa. Sus compañeros pierden su siguiente asalto por un ataque de risa.'],
      [90, 90, 'Golpe en la espalda te hace volar 3 cuadros hacia delante. Grave daño, paralizado de cintura para abajo 30 minutos.'],
      [91, 96, 'Duro golpe en la cabeza. Rebota 3 cuadros hacia atrás y aturdido 6 asaltos. Si no lleva casco, inconsciente 15 minutos.'],
      [97, 99, 'Golpe terrible al caer de rodillas. El arma sale disparada infringiendo el crítico correspondiente a su compañero más cercano, 15 pv.'],
      [100, 100, 'Golpetazo en el pecho. Desplazado 3 cuadros lateralmente. Cae y se rompe ambos brazos. -30 ACT hasta final de la partida.'],
      [101, 106, 'El golpe rompe una pierna, 12 pv y -50 ACT hasta recibir al menos 3 v20.'],
      [107, 109, 'Golpe a la cabeza. Despedido 3 cuadros hacia atrás, 12 pv, aturdido 3 asaltos y casco roto si tuviera.'],
      [110, 110, 'Golpe salvaje en la cabeza. Cae y muere en 6 asaltos si no recibe, al menos, 120 pv (o 2 curas mágicas). Tendrá toda la partida -20 ACT por terrible dolor de cabeza.'],
      [111, 116, 'Tremendo golpe lateral. Rompe su brazo primario y lo que lleve equipado en él. -20 con ese brazo 30 minutos.'],
      [117, 119, 'La caída aparatosa hace que se rompan tus 2 brazos y un arma y defensa al azar. 20 pv, aturdido 3 asaltos y -40 ACT 30 minutos.'],
      [120, 999, 'Horrible golpe en la sien. Desplazado 6 cuadros hacia atrás. Muerte instantánea, nada bonito.']
    ]
  },
  presa: {
    key: 'presa',
    name: 'WCT-9 · Críticos de Presa',
    rows: [
      [-49, 5, 'Sin agarre.'],
      [6, 20, 'Golpe superficial, 2 pv.'],
      [21, 35, 'Ataque rechazado, 3pv y aturdido 1 asalto.'],
      [36, 49, 'Presa en la pierna, se suelta pero queda aturdido 2 asaltos.'],
      [50, 50, 'Brazo secundario atrapado y torcido. Se rompe el equipo de ese brazo, 12 pv.'],
      [51, 65, 'Brazo secundario atrapado durante 1d4 asaltos. Pierdes el equipo en ese brazo.'],
      [66, 79, 'Atrapado el brazo primario, -25 ACT 3 asaltos.'],
      [80, 80, 'Ambas piernas trabadas, cae y se hace un C de impacto. Inconsciente 2 asaltos.'],
      [81, 86, 'Brazo del arma inmovilizado, ligamentos y lo que lleve en ese brazo y mano rotos. -40 ACT 10 minutos.'],
      [87, 89, 'Completamente atrapado e inmovilizado durante 2 asaltos.'],
      [90, 90, 'Peligrosa presa en el cuello. Inconsciente 1d4 asaltos. -60 ACT 3 asaltos tras despertar.'],
      [91, 96, 'Presa en la cabeza, aturdido 4 asaltos. Casco roto; si no lleva casco, 25 pv inconsciente 3 asaltos.'],
      [97, 99, 'Ambos brazos atrapados y pegados al pecho. Si lleva algo en los brazos se rompe. -75 ACT mientras dura la presa.'],
      [100, 100, 'Estrangulado. Cambiará de color durante 3 asaltos hasta morado profundo. Para librarse debe superar MM difícil, que le dejará -50 ACT 30 minutos.'],
      [101, 106, 'Costillas fisuradas por presa en el pecho. Aturdido 3 asaltos y -10 ACT hasta final de mapa.'],
      [107, 109, 'La presa rompe por varias partes el brazo principal, rompiendo lo que lleve equipado. -15 ACT hasta final de partida.'],
      [110, 110, 'La presa rompe todo el inventario del personaje, 20 pv.'],
      [111, 116, 'Pie trabajo, tropieza, cae y se le rompe el arma equipada. Recibe además un D de aplastamiento.'],
      [117, 119, 'Tropieza por tener las piernas trabadas, y queda paralizado de cintura para abajo durante 30 minutos. 30 pv.'],
      [120, 999, 'Tráquea aplastada. Muerte inmediata por traumatismo y asfixia.']
    ]
  },
  corrosion: {
    key: 'corrosion',
    name: 'WCT-12 · Críticos de Corrosión',
    rows: [
      [-49, 5, 'Demasiado débil.'],
      [6, 20, 'Quemadura leve sin consecuencias. 3 PV.'],
      [21, 35, 'El ácido te salpica un poco a la cara, 2PV y un asalto aturdido.'],
      [36, 49, 'El ácido te da de lleno en el brazo secundario y rompe lo que lleves. Si no, 12 pv.'],
      [50, 50, 'El brazo secundario se disuelve parcialmente. Rompe lo que lleves en él, y brazo inservible toda la partida.'],
      [51, 65, 'Salpicón de ácido que hace que te gires, salpicando al PJ más cercano en 4 cuadros con un A de corrosión.'],
      [66, 79, 'El ácido quema parte de la cadera y un equipo al azar. -50 MM toda la partida o hasta descanso largo.'],
      [80, 80, 'El ácido disuelve tus partes pudendas. Despídete de toda acción sexual para siempre... 20 PV.'],
      [81, 86, 'Explosión de ácido que te infringe 10pv y 1d4 críticos B de perforación.'],
      [87, 89, 'Un chorro a presión de ácido entra por el ano y desestabiliza tu sistema intestinal. Durante toda la partida, cada 4 turnos tendrás que perder ese turno haciendo de vientre de malas maneras.'],
      [90, 90, 'El ácido te alcanza la cara, disolviendo toda la piel de nariz y boca. 25 PV y tu PRS (presencia) se reduce a -20 para siempre, salvo para intimidar, donde sumará +20 en su BE. El casco evita todo, pero se rompe.'],
      [91, 96, 'El ácido cae en los brazos. 20 pv y destruido todo lo que lleves equipado en ellos. Además, tus brazos quedarán dañados, con -30 durante toda la partida.'],
      [97, 99, 'El ácido alcanza las piernas. 25 pv y destruida toda la defensa en ellas. El fuerte dolor te infringe un B de desequlibrio. Además, tendrás -30 a cualquier MM atlética durante una hora.'],
      [100, 100, 'El fuerte tóxico penetra hasta el pecho y disuelve en segundos corazón, pulmones y otros órganos. Muerte instantánea que lo deja todo hecho unos zorros.'],
      [101, 106, 'El ácido disuelve el brazo secundario, 25 pv y 2 asaltos inconsciente.'],
      [107, 109, 'Tremendo salpicón que destruye 1d6 de tarjetas de tu inventario. 15 pv.'],
      [110, 110, 'Todo tu inventario se volatiliza por el fuerte ácido. Recibes además un C de calor por la fuerte corrosión. 30 pv y 3 asaltos aturdido. Buena suerte...'],
      [111, 116, 'El ácido llega a las orejas y al oído, dañando los tímpanos. Recibes un C de desequilibrio por el shock, y a partir de ahora tu percepción será nula. Además, tu MM se ve reducida en -30 para siempre.'],
      [117, 119, 'La explosión de ácido alcanza tus dos brazos, que desaparecen como si fueran de arena, junto con todo lo que llevaras en ellos. Aturdido 3 asaltos, y te vas divertir mucho a partir de ahora...'],
      [120, 999, 'Tu cuerpo se convierte, junto a todo tu inventario, en una pulpa gelatinosa en cuestión de segundos. En el charco aún se distinguen los dos ojos, que parecen mirar con cara de no saber qué ha pasado...']
    ]
  }
};

// ────────────────────────────────────────────────────────────────────────────
// TABLAS DE PIFIAS (WFP-1, WFP-2, WFP-3, WFP-4)
// ────────────────────────────────────────────────────────────────────────────
export const PIFIA_TABLES: Record<DtpPifiaTableKey, DtpPifiaTable> = {
  empunada: {
    key: 'empunada',
    name: 'WFP-1 · Pifias de Armas Empuñadas',
    modifiers: [
      { name: 'Arma contundente', mod: -20 },
      { name: 'Arma de filo', mod: -10 },
      { name: 'Arma a 2 manos', mod: 0 },
      { name: 'Arma de asta', mod: 10 },
      { name: 'Montado', mod: 20 }
    ],
    rows: [
      [-49, 5, 'Pierdes el control. No haces nada más este asalto.'],
      [6, 20, 'Resbalas, si tu arma es de una sola mano y no mágica, se rompe.'],
      [21, 35, 'Mala continuación. Pierdes tu oportunidad y 2 pv.'],
      [36, 50, 'Se te cae el arma. 2 asaltos en cogerla o 1 en desenvainar otra.'],
      [51, 65, 'Pierdes el hilo y te das cuenta de que tienes que relajarte. -40 a la actividad durante 2 asaltos.'],
      [66, 79, 'Tropiezas. La falta de estilo te deja aturdido 2 asaltos. Tu arma se rompe. Con suerte sobrevivirás.'],
      [80, 80, 'Movimiento increíblemente inepto. Te haces a tí mismo un crítico B en la tabla correspondiente. Si el oponente está usando un arma de tajo, tu arma se rompe.'],
      [81, 86, 'Con los nervios te muerdes la lengua. Aturdido 2 asaltos.'],
      [87, 89, 'Pierdes el control de tu arma y de la realidad. Aturdido 3 asaltos.'],
      [90, 90, 'Mala maniobra. Rompes tu arma y te automutilas con un crítico C en la tabla correspondiente.'],
      [91, 96, 'Increíble maniobra. Cualquier combatiente de tu bando cercano recibe un crítico B de tajo.'],
      [97, 99, 'Tropiezas con un objeto imaginario. 5 pv y aturdido 3 asaltos.'],
      [100, 100, 'El peor movimiento visto. -60 a la actividad por tirón en la ingle. El enemigo queda 2 asaltos aturdido por un ataque de risa.'],
      [101, 106, 'Te caes en un aparente intento de suicidio. Aturdido 3 asaltos. Tu arma se rompe.'],
      [107, 109, 'Rompes tu arma por inepto. Aturdido 3 asaltos.'],
      [110, 110, 'Tropiezas y clavas la punta de tu arma en el suelo. 3 asaltos aturdido. Si vas montado, saltas 9 m. y crítico C de aplastamiento.'],
      [111, 116, 'Sin saber cómo, el ataque dirigido al rival lo diriges a tí mismo, cortando o aplastando tu mano secundaria. 20 pv.'],
      [117, 119, 'De forma incomprensible, cortas o revientes tu propia mano principal. 25 pv y 3 asaltos aturdido. Buena suerte...'],
      [120, 999, 'Te caes de tu montura, y si no tienes parecerá lo mismo. Te infringes a tí mismo un crítico D de aplastamiento en la tabla correspondiente.']
    ]
  },
  proyectil: {
    key: 'proyectil',
    name: 'WFP-2 · Pifias de Armas de Proyectil',
    modifiers: [
      { name: 'Arrojadizo', mod: -20 },
      { name: 'Arco corto', mod: -10 },
      { name: 'Arco largo', mod: 0 },
      { name: 'Ballesta', mod: 20 },
      { name: 'Trabuquete', mod: 20 }
    ],
    rows: [
      [-49, 5, 'Pierdes el control. No haces nada más este asalto.'],
      [6, 20, 'Eres tan manazas que no aciertas a recargar. Pierdes este asalto.'],
      [21, 35, 'Pifia con la munición. Pierdes este asalto y -50 a la actividad el siguiente.'],
      [36, 50, 'Se te rompe la munición. -30 a la actividad durante 3 asaltos.'],
      [51, 65, 'Se te cae la munición. Aturdido este asalto y el siguiente intentando decidir si la recuperas.'],
      [66, 79, 'Te haces un lío con el arma, que acaba rota en el suelo. Aturdido 2 asaltos.'],
      [80, 80, 'Falta de criterio. Pierdes 5 pv. Si no usas una ballesta, se te escapa una flecha, te arrancas una oreja y pierdes 2pv/a. Además tu arma se rompe. Espectacular.'],
      [81, 86, 'Se rompe la cuerda de tu arma. Tardarás 2 asaltos en recuperarla.'],
      [87, 89, 'Pifia con la munición al recargar. Esparces tu munición en una superficie de 3m. Tardas 2 asaltos en recuperla.'],
      [90, 90, 'Tu arma se hace añicos. Aturdido 4 asaltos en combate. Que tengas suerte...'],
      [91, 96, 'Maniobra maestra. El proyectil alcanza a tu compañero más cercano infringiéndole un crítico C de perforación.'],
      [97, 99, 'Usas el arma como batuta. Se te resbala y al intentar recogerla va a parar a un metro y medio delante de ti. Inviertes un asalto en recogerla.'],
      [100, 100, 'Se te resbala la munición a disparar. El proyectil te atraviesa la mano que queda inservible. -30 a la actividad.'],
      [101, 106, 'Resbalas y caes al suelo, rompiendo tu arma. Aturdido 3 asaltos.'],
      [107, 109, 'El proyectil te corta en 2 el ojo al disparar. 5 pv y PRE reducida a la mitad para siempre. Suerte.'],
      [110, 110, 'La punta del arma se engancha en el objeto más próximo y se rompe. Si es aplicable, el objeto recibe un crítico A de perforación.'],
      [111, 116, 'Se dispara el seguro al alzar tu arma, haciéndote a tí mismo un C de perforación.'],
      [117, 119, 'Mientras sueñas despierto, pones la mano delante del pivote al disparar. Tendones desgarrados y mano principal inservible. Gran jugada.'],
      [120, 999, 'Resbalas y te clavas un pie al suelo con un pivote. 10 pv y 2 asaltos sin poder moverte del sitio. Tu arma se rompe al liberarte.']
    ]
  },
  hechizo: {
    key: 'hechizo',
    name: 'WFP-3 · Fallos de Hechizos',
    modifiers: [
      { name: 'Tensión muy alta', mod: -10 },
      { name: 'Tensión alta', mod: -5 },
      { name: 'Tensión media', mod: 0 },
      { name: 'Tensión baja', mod: 5 },
      { name: 'Tensión muy baja', mod: 15 }
    ],
    rows: [
      [-49, 5, 'Pérdida de concentración. Pierdes el hechizo, pero no los PP.'],
      [6, 20, 'La cabeza en otro sitio. 1 asalto sin preparar ni lanzar hechizos.'],
      [21, 35, 'Indecisión por lapsus mental. El hechizo se retrasa un asalto.'],
      [36, 50, 'Serio lapsus, pierdes el hechizo, no los PP. -30 activ. 3 asaltos.'],
      [51, 65, 'Agotamiento moderado. Pierdes el hechizo y los PP. Aturdido 1 asalto.'],
      [66, 79, 'Miedo en el subconsciente. Pierdes el hechizo y los PP. Aturdido 2 asaltos.'],
      [80, 80, 'El hechizo se interioriza. 15 pv. Caes al suelo recibiendo el daño y críticos pertinentes de tu propio hechizo.'],
      [81, 86, 'Serio agotamiento. Se pierde el hechizo, pero no los PP. No podrás lanzar hechizos durante 10 minutos (cronometrados).'],
      [87, 89, 'Interiorizas el hechizo, que sobrecarga los sentidos. 20 pv. Ciego y sordo durante 2 asaltos.'],
      [90, 90, 'La tensión causa una apoplejía leve. 20 pv. Durante media hora (cronometrada) no podrás lanzar hechizos.'],
      [91, 96, 'La severa tensión ocasiona un fallo. 5 pv. Aturdido 3 asaltos.'],
      [97, 99, 'La esencia del blanco hace que el hechizo rebote. Te infringes a ti mismo el sortilegio tirando en la tabla sin aplicar crítico.'],
      [100, 100, 'Crisis de identidad. Pierdes la capacidad de lanzar hechizos durante toda la partida.'],
      [101, 106, 'La extrema presión mental produce un rebote. Derribado, 10 pv. Aturdido 6 asaltos.'],
      [107, 109, 'Interiorizas el hechizo, 25 pv y no podrás lanzar más hechizos hasta terminar el combate. Aturdido 3 asaltos.'],
      [110, 110, 'Grave apoplejía por la tensión. Paralizado de cintura para abajo toda la partida, 15 pv.'],
      [111, 116, 'El hechizo se pierde y alcanza a tu compañero más cercano, que recibe el ataque sin modificadores. Aturdido 3 asaltos.'],
      [117, 119, 'El hechizo se pierde y alcanza a tu compañero más cercano, que recibe el ataque sin modificadores. No podrás lanzar más ese hechizo esta partida.'],
      [120, 999, 'Colapso mental. El hechizo se lanza en dirección opuesta a la pretendida. Pierdes toda la capacidad de realizar hechizos para siempre.']
    ]
  },
  maniobra: {
    key: 'maniobra',
    name: 'WFP-4 · Fallos de Maniobras de Movimiento y Ataques sin Armas',
    modifiers: [
      { name: 'Rutinaria', mod: -50 },
      { name: 'Muy fácil', mod: -35 },
      { name: 'Fácil', mod: -20 },
      { name: 'Dificultad media', mod: -10 },
      { name: 'Difícil', mod: 0 },
      { name: 'Muy difícil', mod: 5 },
      { name: 'Extrem. difícil', mod: 10 },
      { name: 'Locura completa', mod: 15 },
      { name: 'Absurdo', mod: 20 }
    ],
    rows: [
      [-49, 5, 'Dudas y no aciertas a actuar.'],
      [6, 20, 'Tienes segundas intenciones y decides esperar un asalto.'],
      [21, 35, 'Resbalas. -20 a la actividad durante 2 asaltos.'],
      [36, 50, 'Tropiezas. -30 a la actividad durante 2 asaltos.'],
      [51, 65, 'Tropiezas con tu dedo gordo. 3pv y -10 a la actividad durante 3 asaltos.'],
      [66, 79, 'Resbalas. 75 % de probabilidad de caer y recibir 10 pv. Aturdido 2 asaltos.'],
      [80, 80, 'Te rompes el tobillo por varias partes. 5pv y -10 MM perenne.'],
      [81, 86, 'Te caes. 3pv y -20 a la actividad hasta recibir tratamiento. Aturdido 3 asaltos.'],
      [87, 89, 'Te tuerces el tobillo, desgarrándote algunos tendones. 7 pv y -20 a la actividad hasta recibir cura. Aturdido 1 asalto.'],
      [90, 90, 'Te rompes la pierna al caer. 8 pv. -20 a la MM por secuelas físicas. Aturdido 3 asaltos.'],
      [91, 96, 'Te rompes la muñeca al caer. 12 pv y -20 a la actividad hasta ser curado. Aturdido 2 asaltos.'],
      [97, 99, 'Tu brazo principal se rompe al caer sobre él con todo tu peso. 14 pv y -30 a cualquier actividad de forma permanente.'],
      [100, 100, 'En un intento de frenar tu caída, te rompes ambos brazos. 30 pv. Aturdido 3 asaltos y -60 a la actividad hasta recibir cura.'],
      [101, 106, 'Al caer, tu pierna se tuerce y se rompe. 15 pv y -50 a la actividad hasta recibir cura. Aturdido 3 asaltos.'],
      [107, 109, 'Tu rodilla choca al caer y se hace añicos. 10 pv y -80 a la actividad hasta ser curado. Aturdido 3 asaltos.'],
      [110, 110, 'Caes y la conmoción te provoca una semana de coma. Aplicar curación los 2 primeros asaltos supone una MM difícil.'],
      [111, 116, 'Caes y aterrizas sobre la parte baja de la espina dorsal. Paralizado de cintura para abajo. 30 pv.'],
      [117, 119, 'Caes y quedas paralizado de cuello para abajo. 20 pv.'],
      [120, 999, 'Tu caída se convierte en un picado. Te abres el cráneo y mueres.']
    ]
  }
};

// ────────────────────────────────────────────────────────────────────────────
// TABLAS SOCIALES DE ENFRENTAMIENTO: ELOCUENCIA (WBE) E INTIMIDACIÓN (WBI)
// ────────────────────────────────────────────────────────────────────────────
export type DtpSocialClashTableKey = 'wbe' | 'wbi';

export interface DtpSocialClashRow {
  label: string;
  values: readonly string[];
}

export interface DtpSocialClashTable {
  key: DtpSocialClashTableKey;
  title: string;
  cornerHeader: string;
  columns: readonly string[];
  rows: readonly DtpSocialClashRow[];
  note: string;
}

const SOCIAL_CLASH_MATRIX_VALUES: readonly (readonly string[])[] = [
  ['70', '85', '95', '110', 'No puede*', 'No puede*', 'No puede*', 'No puede'],
  ['60', '75', '85', '95', '110', 'No puede*', 'No puede*', 'No puede*'],
  ['50', '65', '75', '90', '100', '115', 'No puede*', 'No puede*'],
  ['40', '55', '65', '80', '95', '105', '125', 'No puede*'],
  ['35', '45', '55', '70', '85', '95', '110', '230'],
  ['30', '40', '50', '60', '75', '90', '100', '210'],
  ['20', '30', '40', '50', '70', '85', '90', '190'],
  ['Siempre', '20', '30', '40', '60', '70', '80', '170'],
  ['Siempre', 'Siempre', '20', '30', '40', '50', '60', '-']
];

const WBE_ROW_LABELS: readonly string[] = [
  'Menso (no PJs)',
  'Inútil (CAR 30 o <)',
  'Tonto (CAR 31-44)',
  'Normal (CAR 45-60)',
  'Listo (CAR 61-84)',
  'Muy listo (CAR 85-104)',
  'Brillante (CAR 105-134)',
  'Excelso (CAR 135+)',
  'Cumlaude (No PJs)'
];

const WBI_ROW_LABELS: readonly string[] = [
  'Lucerito (no PJs)',
  'Gallina (COA 30 o <)',
  'Asustadizo (COA 31-44)',
  'Normal (COA 45-60)',
  'Intimidante (COA 61-84)',
  'Muy intimid. (COA 85-104)',
  'Terrible (COA 105-134)',
  'Terrorífico (COA 135+)',
  'Demoníaco (No PJs)'
];

export const SOCIAL_FAIL_MODIFIERS_NOTE =
  'Modificadores: +20 si es contra lucerito, gallina, asustadizo, menso, inútil o tonto. -10 si es contra terrible, terrorífico, demoníaco, brillante, excelso o cumlaude.';

export const SOCIAL_CLASH_TABLES: Record<DtpSocialClashTableKey, DtpSocialClashTable> = {
  wbe: {
    key: 'wbe',
    title: 'WBE · Tabla Elocuente',
    cornerHeader: 'BE del PJ ↓ / Rival →',
    columns: ['Inútil', 'Tonto', 'Normal', 'Listo', 'Muy listo', 'Brillante', 'Excelso', 'Cumlaude'],
    rows: WBE_ROW_LABELS.map((label, i) => ({
      label,
      values: SOCIAL_CLASH_MATRIX_VALUES[i]
    })),
    note: 'El PJ tendrá una BE dada por su tirada en d100 de CAR. La BE no es un +X numérico, sino un nivel de aptitud permanente. Para tener éxito hay que alcanzar el número indicado en la tabla. La tabla podrá ser orgánica en todo momento. En casos extremos el PJ podrá subir un nivel de BE permanentemente. *«No se puede» no implica que el PJ no intente tirar, pero sufrirá las consecuencias.'
  },
  wbi: {
    key: 'wbi',
    title: 'WBI · Tabla Intimidante',
    cornerHeader: 'BI del PJ ↓ / Rival →',
    columns: ['Gallina', 'Asustad.', 'Normal', 'Intimidante', 'Muy intim.', 'Terrible', 'Terrorífico', 'Demoníac.'],
    rows: WBI_ROW_LABELS.map((label, i) => ({
      label,
      values: SOCIAL_CLASH_MATRIX_VALUES[i]
    })),
    note: 'El PJ tendrá una BI dada por su tirada en d100 de COA. La BI no es un +X numérico, sino un nivel de aptitud permanente. Para tener éxito hay que alcanzar el número indicado en la tabla. La tabla podrá ser orgánica en todo momento. En casos extremos el PJ podrá subir un nivel de BI permanentemente. *«No se puede» no implica que el PJ no intente tirar, pero sufrirá las consecuencias.'
  }
};

// ────────────────────────────────────────────────────────────────────────────
// FALLOS SOCIALES: ELOCUENCIA (WBE2) E INTIMIDACIÓN (WBI2)
// ────────────────────────────────────────────────────────────────────────────
export const SOCIAL_FAIL_TABLES: Record<DtpSocialFailTableKey, DtpSocialFailTable> = {
  elocuencia: {
    key: 'elocuencia',
    name: 'WBE2 · Tabla de Fallos en Elocuencia',
    rows: [
      [10, 39, 'Balbuceas y tu acción no surte efecto.'],
      [40, 59, 'Sea lo que sea lo que intentabas, ha superado tu coeficiente mental. Tu BE se reduce un nivel si lo vuelves a intentar.'],
      [60, 60, 'Lamentable discurso. No podrás volver a usar BE con este objetivo esta partida.'],
      [61, 79, 'Te muerdes la lengua mientras hablas. Pierdes 1d10 pv y tu BE se reduce un nivel si lo vuelves a intentar.'],
      [80, 80, 'Tu discurso se convierte en un chiste. No solo no tienes éxito, sino que tus compañeros obtienen -20 a la actividad durante 15 minutos por la vergüenza tras tu bochornosa actuación.'],
      [81, 99, 'Tu cerebro se funde. Tu BE baja 2 niveles durante esta partida y no podrás volver a usar BE con este objetivo esta partida.'],
      [100, 100, 'Varias neuronas se sueltan... No podrás usar tu BE durante esta partida, y durante 10 minutos ni siquiera podrás hablar.']
    ]
  },
  intimidacion: {
    key: 'intimidacion',
    name: 'WBI2 · Tabla de Fallos en Intimidación',
    rows: [
      [10, 39, 'Balbuceas y tu acción no surte efecto.'],
      [40, 59, 'Sea lo que sea lo que intentabas, has conseguido lo opuesto. La BI del objetivo sube un nivel para todo el mundo.'],
      [60, 60, 'Lamentable discurso. No podrás volver a usar BI con este objetivo esta partida.'],
      [61, 79, 'Te muerdes la lengua mientras hablas. Pierdes 1d10 pv y tu BI se reduce un nivel si lo vuelves a intentar.'],
      [80, 80, 'Tu discurso se convierte en un chiste. No solo no tienes éxito, sino que tus compañeros obtienen -20 a la actividad durante 15 minutos por la vergüenza tras tu bochornosa actuación.'],
      [81, 99, 'Te acabas asustando a tí mismo... Tu BI baja 2 niveles esta partida y no podrás intimidar al objetivo esta partida.'],
      [100, 100, 'Varias neuronas se sueltan... No podrás usar tu BI durante esta partida, y durante 10 minutos ni siquiera podrás hablar.']
    ]
  }
};

// ────────────────────────────────────────────────────────────────────────────
// WM-1 · TABLA DE DIFICULTADES DE MANIOBRA (MM)
// ────────────────────────────────────────────────────────────────────────────
export const MANEUVER_TABLE: readonly DtpManeuverRow[] = [
  { id: 'rutina', label: 'Rutina', pifiaBelow: 19, successMin: 20, incredibleMin: 80 },
  { id: 'muy_facil', label: 'Muy fácil', pifiaBelow: 19, successMin: 22, incredibleMin: 90 },
  { id: 'escasa', label: 'Escasa dificultad', pifiaBelow: 19, successMin: 35, incredibleMin: 100 },
  { id: 'poca', label: 'Poca dificultad', pifiaBelow: 19, successMin: 45, incredibleMin: 110 },
  { id: 'media', label: 'Dificultad media', pifiaBelow: 19, successMin: 56, incredibleMin: 120 },
  { id: 'dificil', label: 'Difícil', pifiaBelow: 19, successMin: 66, incredibleMin: 130 },
  { id: 'bastante_dificil', label: 'Bastante difícil', pifiaBelow: 25, successMin: 76, incredibleMin: 150 },
  { id: 'muy_dificil', label: 'Muy difícil', pifiaBelow: 25, successMin: 86, incredibleMin: 175 },
  { id: 'extremadamente_dificil', label: 'Extremadam. difícil', pifiaBelow: 45, successMin: 96, incredibleMin: 200 },
  { id: 'dificilisimo', label: 'Dificilísimo', pifiaBelow: 65, successMin: 106, incredibleMin: 220 },
  { id: 'locura', label: 'Locura', pifiaBelow: 85, successMin: 126, incredibleMin: 250 },
  { id: 'locura_completa', label: 'Locura completa', pifiaBelow: 100, successMin: 156, incredibleMin: 275 },
  { id: 'absurdo', label: 'Absurdo', pifiaBelow: 165, successMin: 176, incredibleMin: 325 },
  { id: 'heroico', label: 'Heróico', pifiaBelow: 199, successMin: 200, incredibleMin: 360 },
  { id: 'epico', label: 'Épico', pifiaBelow: 249, successMin: 250, incredibleMin: 400 }
];

// ────────────────────────────────────────────────────────────────────────────
// COFRE ALEATORIO (WCA)
// ────────────────────────────────────────────────────────────────────────────
export const COFRE_DATA = {
  general: [
    { roll: '0', result: 'Arma legendaria al azar' },
    { roll: '9', result: 'Espada o cuero a elegir' },
    { roll: '1-2', result: '1d4+1 pociones v20' },
    { roll: '3-4-5', result: 'Arma (tira en subtabla de armas)' },
    { roll: '6-7-8', result: 'Defensa (tira en subtabla de defensas)' }
  ],
  armas: [
    { roll: '1-4', result: 'Espada' },
    { roll: '5-6-7', result: 'Arco' },
    { roll: '8-9-10', result: 'Bastón' }
  ],
  defensas: [
    { roll: '1-2', result: 'Escudo' },
    { roll: '3-4', result: 'Casco' },
    { roll: '5-6', result: 'Armadura (tira en subtabla de armaduras)' },
    { roll: '7-8', result: 'Grebas' },
    { roll: '9-0', result: 'Brazales' }
  ],
  armaduras: [
    { roll: '1-2-3', result: 'Cuero' },
    { roll: '4-5-6', result: 'Cuero endurecido' },
    { roll: '7-8', result: 'Cota de malla' },
    { roll: '9-0', result: 'Coraza' }
  ]
} as const;

// ────────────────────────────────────────────────────────────────────────────
// BESTIARIO BASE (respaldo offline / RLS, idéntico a roldice INITIAL_BESTIARY)
// ────────────────────────────────────────────────────────────────────────────
export const INITIAL_BESTIARY: readonly DtpMonster[] = [
  {
    id: 'trasgo',
    name: 'Trasgo',
    img: './imagenes bestiario/trasgo.jpeg',
    description: 'Sucios y rastreros, intentarán siempre engañar o atacar por sorpresa. Ocupan un cuadro en el tablero.',
    movement: '7 pasos por turno.',
    actions: [
      'Ataque tajo (ataque específico).',
      'Ataque con garras y dientes.'
    ],
    min: {
      label: 'Nivel 1 (Débil)',
      BO: 10,
      BD: 15,
      BL: 20,
      BM: 0,
      BDM: 10,
      MM: 15,
      BE: 'Muy listo',
      BI: 'Intimidante',
      INI: 0,
      pvMin: 1,
      pvMax: 2,
      costEnemy: 80,
      costPlayer: 30,
      costPlayerEffect: '1d20 pv'
    },
    max: {
      label: 'Demasiado Fuerte',
      BO: 120,
      BD: 115,
      BL: 140,
      BM: 0,
      BDM: 90,
      MM: 75,
      BE: 'Brillante',
      BI: 'Terrible',
      INI: 0,
      pvMin: 3,
      pvMax: 4,
      costEnemy: 40,
      costPlayer: 50,
      costPlayerEffect: '1d10 pv'
    }
  },
  {
    id: 'estatua_fuego',
    name: 'Estatua de Ojos de Fuego',
    img: './imagenes bestiario/Estatua de ojos de fuego.jpeg',
    description: 'Estatuas malditas con un antiguo hechizo de magia de sangre. No están vivas, pero reaccionarán ante la presencia visual de un PJ. Ocupan entre 1 y 4 cuadros en el tablero y no se mueven.',
    movement: 'Sin movimiento (0 pasos por turno).',
    actions: [
      'Lanzarán, cada turno (hasta 6 turnos máximo según d6), 2 bolas de fuego, una con cada ojo, utilizando BL. Si hacen daño, harán mínimo un A de calor. Si llegan a crítico en la tabla, lo harán de impacto y de su elemento.',
      '* Atacarán siempre a final de turno, tras los PJ y enemigos con INI.',
      '** Son indestructibles, pero se han documentado casos en los que se ha podido tapar su visión o protegerse con objetos indestructibles.',
      'Sin coste de oportunidad.'
    ],
    min: {
      label: 'Nivel 1',
      BO: null,
      BD: null,
      BL: 20,
      BM: null,
      BDM: null,
      MM: null,
      BE: '-',
      BI: '-',
      INI: '*',
      pvMin: null,
      pvMax: null,
      isIndestructible: true,
      costEnemy: null,
      costPlayer: null,
      costPlayerEffect: ''
    },
    max: {
      label: 'Demasiado Fuerte',
      BO: null,
      BD: null,
      BL: 140,
      BM: null,
      BDM: null,
      MM: null,
      BE: '-',
      BI: '-',
      INI: '*',
      pvMin: null,
      pvMax: null,
      isIndestructible: true,
      costEnemy: null,
      costPlayer: null,
      costPlayerEffect: ''
    }
  },
  {
    id: 'cubo_gelatinoso',
    name: 'Cubo Gelatinoso',
    img: './imagenes bestiario/cubo gelatinoso.jpeg',
    description: 'Temibles criaturas que engullirán a su paso todo cuanto encuentren. Son invisibles, pero los elementos a medio digerir pueden dar una pista a los aventureros de su posición. Ocupan 4 cuadros en el tablero.',
    movement: '2 pasos por turno, siempre al final del turno.',
    actions: [
      'Cuando son invisibles (sin nada a medio digerir), el PJ deberá superar una tirada de BA (percepción) a estimar según la situación.',
      'Inmune a todo salvo a ataques muy fuertes de frío, que los congelan 1d4 turnos.',
      'No pueden avanzar entre el fuego, el agua, o espacios pequeños. Tampoco pueden trepar.',
      'Si se le arroja un objeto de inventario (arma o defensa), usará este turno y el siguiente digiriendo.',
      'Si atrapa a un PJ, cada turno preso perderá un equipo al azar y recibirá un crítico B de corrosión.',
      'Salir del cubo, cada turno, requiere una MM de entre 85 y 150 según la situación.'
    ],
    min: {
      label: 'Nivel Base',
      BO: null,
      BD: null,
      BL: null,
      BM: null,
      BDM: null,
      MM: 15,
      BE: '-',
      BI: 'Terrible',
      INI: 0,
      pvMin: 3,
      pvMax: 4,
      costEnemy: 70,
      costPlayer: 40,
      costPlayerEffect: 'Especial'
    },
    max: {
      label: 'Demasiado Fuerte',
      BO: null,
      BD: null,
      BL: null,
      BM: null,
      BDM: null,
      MM: 50,
      BE: '-',
      BI: 'Demoníaco',
      INI: 0,
      pvMin: 6,
      pvMax: 8,
      costEnemy: 40,
      costPlayer: 60,
      costPlayerEffect: 'Especial'
    }
  },
  {
    id: 'ogro',
    name: 'Ogros',
    img: './imagenes bestiario/ogros.jpeg',
    description: 'Ocupan 4 cuadros en el tablero.',
    movement: '8 pasos por turno.',
    actions: [
      'Ataque contundente (incluso con las manos desnudas).',
      'Aporrear: Si el PJ no supera una MM por determinar, lo agarrará de una pierna y lo golpeará 3 veces contra el suelo. Cada golpe supone 1 crítico B de impacto. Si el PJ saca 40 o menos en d100, perderá 1d4 objetos del inventario que saldrán despedidos.'
    ],
    min: {
      label: 'Nivel Débil (1)',
      BO: 45,
      BD: 55,
      BL: 20,
      BM: 0,
      BDM: 30,
      MM: 10,
      BE: 'Inútil',
      BI: 'Intimidante',
      INI: 0,
      pvMin: 2,
      pvMax: 3,
      costEnemy: 65,
      costPlayer: 45,
      costPlayerEffect: '1d10 pv'
    },
    max: {
      label: 'Demasiado Fuerte',
      BO: 220,
      BD: 225,
      BL: 240,
      BM: 0,
      BDM: 190,
      MM: 75,
      BE: 'Normal',
      BI: 'Terrorífico',
      INI: 0,
      pvMin: 5,
      pvMax: 6,
      costEnemy: 30,
      costPlayer: 85,
      costPlayerEffect: '1d6 pv'
    }
  }
];
