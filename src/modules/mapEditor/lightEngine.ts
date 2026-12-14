/**
 * lightEngine.ts — Motor puro de Luces (Nivel 7):
 * - Colocación, selección, movimiento, edición y borrado de fuentes de luz.
 * - Raycasting 2D bloqueado por paredes de visión, cuevas y puertas cerradas (`blocksLight`).
 * - Conversión exacta al formato `lights` de Universal VTT (`.dd2vtt`).
 *
 * 100 % puro y local (sin DOM, PixiJS ni Supabase).
 */

import type {
  Dd2vttLightEntry,
  EditorLightSource,
  EditorMapRecord,
  EditorPoint2D,
  SolidSegment
} from '../../types/mapEditor';
import { computeMapLineOfSightOverlay } from './wallAndPortalEngine';

export interface LightPreset {
  id: string;
  label: string;
  color: string;
  brightRadiusCells: number;
  dimRadiusCells: number;
  intensity: number;
  flicker: boolean;
}

export const LIGHT_PRESETS: readonly LightPreset[] = [
  {
    id: 'torch',
    label: 'Antorcha',
    color: '#ff9e3d',
    brightRadiusCells: 3,
    dimRadiusCells: 6,
    intensity: 1,
    flicker: true
  },
  {
    id: 'candle',
    label: 'Vela',
    color: '#ffd27d',
    brightRadiusCells: 1.5,
    dimRadiusCells: 3,
    intensity: 0.75,
    flicker: true
  },
  {
    id: 'lantern',
    label: 'Lámpara',
    color: '#fff1c1',
    brightRadiusCells: 4,
    dimRadiusCells: 7,
    intensity: 1.05,
    flicker: false
  },
  {
    id: 'arcane',
    label: 'Arcano',
    color: '#60a5fa',
    brightRadiusCells: 3,
    dimRadiusCells: 6,
    intensity: 0.95,
    flicker: false
  },
  {
    id: 'fire',
    label: 'Brasero',
    color: '#fb7185',
    brightRadiusCells: 3.5,
    dimRadiusCells: 6.5,
    intensity: 1.15,
    flicker: true
  },
  {
    id: 'toxic',
    label: 'Ácido',
    color: '#84cc16',
    brightRadiusCells: 2.5,
    dimRadiusCells: 5,
    intensity: 0.9,
    flicker: false
  }
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function sanitizeLightHexColor(color: string | undefined): string {
  if (!color || typeof color !== 'string') return '#ff9e3d';
  const clean = color.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{8}$/.test(clean)) {
    return `#${clean.slice(2).toLowerCase()}`;
  }
  return '#ff9e3d';
}

export function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = sanitizeLightHexColor(hex).slice(1);
  const r = Number.parseInt(clean.slice(0, 2), 16) || 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) || 158;
  const b = Number.parseInt(clean.slice(4, 6), 16) || 61;
  return [r, g, b];
}

/**
 * Convierte `#rrggbb` al formato ARGB de 8 dígitos hex sin `#` usado por `.dd2vtt` (p. ej. `"ffff9e3d"`).
 */
export function hexColorToDd2vttArgb(hex: string): string {
  const clean = sanitizeLightHexColor(hex).slice(1);
  return `ff${clean}`;
}

export function createEditorLight(options: {
  x: number;
  y: number;
  color?: string;
  brightRadiusCells?: number;
  dimRadiusCells?: number;
  intensity?: number;
  flicker?: boolean;
  shadows?: boolean;
  label?: string;
}): EditorLightSource {
  const bright = clamp(Number.isFinite(options.brightRadiusCells) ? options.brightRadiusCells! : 3, 0.25, 30);
  const dimRaw = Number.isFinite(options.dimRadiusCells) ? options.dimRadiusCells! : 6;
  const dim = clamp(Math.max(bright, dimRaw), bright, 40);

  return {
    id: `ed_light_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    x: options.x,
    y: options.y,
    color: sanitizeLightHexColor(options.color),
    brightRadiusCells: bright,
    dimRadiusCells: dim,
    intensity: clamp(Number.isFinite(options.intensity) ? options.intensity! : 1, 0.1, 2),
    flicker: Boolean(options.flicker),
    shadows: options.shadows !== false,
    ...(options.label ? { label: options.label } : {})
  };
}

export function findTopmostLightAt(
  lights: readonly EditorLightSource[],
  worldX: number,
  worldY: number,
  hitRadiusPx = 42
): EditorLightSource | null {
  const rSq = hitRadiusPx * hitRadiusPx;
  for (let i = lights.length - 1; i >= 0; i--) {
    const l = lights[i];
    const dx = worldX - l.x;
    const dy = worldY - l.y;
    if (dx * dx + dy * dy <= rSq) {
      return l;
    }
  }
  return null;
}

export function setLightPosition(
  lights: readonly EditorLightSource[],
  id: string,
  x: number,
  y: number
): EditorLightSource[] {
  return lights.map((l) => (l.id === id ? { ...l, x, y } : l));
}

export function updateLightProperties(
  lights: readonly EditorLightSource[],
  id: string,
  patch: Partial<EditorLightSource>
): EditorLightSource[] {
  return lights.map((l) => {
    if (l.id !== id) return l;
    const nextBright = clamp(
      patch.brightRadiusCells !== undefined ? patch.brightRadiusCells : l.brightRadiusCells,
      0.25,
      30
    );
    const nextDimCandidate =
      patch.dimRadiusCells !== undefined ? patch.dimRadiusCells : l.dimRadiusCells;
    const nextDim = clamp(Math.max(nextBright, nextDimCandidate), nextBright, 40);
    return {
      ...l,
      ...patch,
      color: patch.color !== undefined ? sanitizeLightHexColor(patch.color) : l.color,
      brightRadiusCells: nextBright,
      dimRadiusCells: nextDim,
      intensity:
        patch.intensity !== undefined ? clamp(patch.intensity, 0.1, 2) : l.intensity
    };
  });
}

export function deleteLightById(
  lights: readonly EditorLightSource[],
  id: string
): EditorLightSource[] {
  return lights.filter((l) => l.id !== id);
}

/**
 * Recopila todos los segmentos que bloquean luz en el mapa actual:
 * paredes sólidas, contornos de cueva y puertas cerradas (`blocksLight === true`).
 * Ventanas y puertas abiertas dejan pasar la luz.
 */
export function collectLightBlockerSegments(
  doc: Pick<EditorMapRecord, 'walls' | 'caves' | 'portals'>
): SolidSegment[] {
  const los = computeMapLineOfSightOverlay(doc);
  const blockers: SolidSegment[] = [...los.solidSegments];
  for (const door of los.doors) {
    if (door.blocksLight) {
      blockers.push({ p1: door.bounds[0], p2: door.bounds[1] });
    }
  }
  return blockers;
}

/**
 * Intersección rayo (ox, oy) + t*(dx, dy) con segmento [a, b].
 * Devuelve la distancia `t` en [0, maxDist] o `null` si no intersecta.
 */
function raySegmentDistance(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  maxDist: number,
  a: EditorPoint2D,
  b: EditorPoint2D
): number | null {
  const sx = b.x - a.x;
  const sy = b.y - a.y;
  const denom = dx * sy - dy * sx;
  if (Math.abs(denom) < 1e-9) return null;
  const qpx = a.x - ox;
  const qpy = a.y - oy;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * dy - qpy * dx) / denom;
  if (t >= 0 && t <= maxDist && u >= -1e-6 && u <= 1 + 1e-6) {
    return t;
  }
  return null;
}

/**
 * Calcula el polígono de visibilidad 2D de una luz desde `origin` hasta `maxRadiusPx`,
 * recortado con precisión por todos los segmentos bloqueadores (paredes, cuevas, puertas cerradas).
 */
export function computeLightVisibilityPolygon(
  origin: EditorPoint2D,
  maxRadiusPx: number,
  blockers: readonly SolidSegment[],
  circleSegments = 48
): EditorPoint2D[] {
  const radius = Math.max(8, maxRadiusPx);
  const ox = origin.x;
  const oy = origin.y;

  // Filtrar solo segmentos cuya caja envolvente se solapa con el alcance de la luz
  const nearby: SolidSegment[] = [];
  const minX = ox - radius;
  const maxX = ox + radius;
  const minY = oy - radius;
  const maxY = oy + radius;

  for (const seg of blockers) {
    const sMinX = Math.min(seg.p1.x, seg.p2.x);
    const sMaxX = Math.max(seg.p1.x, seg.p2.x);
    const sMinY = Math.min(seg.p1.y, seg.p2.y);
    const sMaxY = Math.max(seg.p1.y, seg.p2.y);
    if (sMaxX < minX || sMinX > maxX || sMaxY < minY || sMinY > maxY) continue;
    nearby.push(seg);
  }

  // Reunir ángulos de muestreo: círculo base + vértices de segmentos cercanos (±epsilon)
  const angles: number[] = [];
  const baseSteps = Math.max(16, circleSegments);
  for (let i = 0; i < baseSteps; i++) {
    angles.push(-Math.PI + (i / baseSteps) * Math.PI * 2);
  }

  const eps = 1e-4;
  for (const seg of nearby) {
    for (const pt of [seg.p1, seg.p2]) {
      const a = Math.atan2(pt.y - oy, pt.x - ox);
      angles.push(a - eps, a, a + eps);
    }
  }

  angles.sort((a, b) => a - b);

  // Deduplicar ángulos casi idénticos y lanzar rayos
  const poly: EditorPoint2D[] = [];
  let prevAngle = -Infinity;
  for (let i = 0; i < angles.length; i++) {
    const angle = angles[i];
    if (angle - prevAngle < 1e-5) continue;
    prevAngle = angle;

    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let bestDist = radius;

    for (let j = 0; j < nearby.length; j++) {
      const hit = raySegmentDistance(ox, oy, dx, dy, bestDist, nearby[j].p1, nearby[j].p2);
      if (hit !== null && hit < bestDist) {
        bestDist = hit;
      }
    }

    poly.push({
      x: ox + dx * bestDist,
      y: oy + dy * bestDist
    });
  }

  return poly;
}

/**
 * Comprueba si `target` está iluminado por `light` (dentro de su radio de penumbra
 * y sin ninguna pared bloqueando la línea directa entre la luz y `target`).
 */
export function isPointLitByLight(
  target: EditorPoint2D,
  light: EditorLightSource,
  pixelsPerGrid: number,
  blockers: readonly SolidSegment[]
): boolean {
  const maxR = Math.max(light.brightRadiusCells, light.dimRadiusCells) * pixelsPerGrid;
  const dx = target.x - light.x;
  const dy = target.y - light.y;
  const dist = Math.hypot(dx, dy);
  if (dist > maxR) return false;
  if (dist < 1e-3 || light.shadows === false) return true;

  const ux = dx / dist;
  const uy = dy / dist;
  for (const seg of blockers) {
    const hit = raySegmentDistance(light.x, light.y, ux, uy, dist - 1e-2, seg.p1, seg.p2);
    if (hit !== null && hit > 1e-2) {
      return false;
    }
  }
  return true;
}

/**
 * Convierte las luces del editor al formato exacto del campo `lights` de Universal VTT (`.dd2vtt`).
 */
export function toDd2vttLights(
  lights: readonly EditorLightSource[],
  pixelsPerGrid: number
): Dd2vttLightEntry[] {
  const ppg = Math.max(1, pixelsPerGrid);
  return (lights || []).map((l) => {
    const bright = Math.max(0, Number(l.brightRadiusCells) || 0);
    const total = Math.max(bright, Number(l.dimRadiusCells) || bright);
    return {
      position: {
        x: Number((l.x / ppg).toFixed(4)),
        y: Number((l.y / ppg).toFixed(4))
      },
      range: Number(total.toFixed(3)),
      bright_range: Number(bright.toFixed(3)),
      intensity: Number(clamp(l.intensity, 0.1, 2).toFixed(3)),
      color: hexColorToDd2vttArgb(l.color),
      shadows: l.shadows !== false,
      ...(l.flicker ? { flicker: true } : {})
    };
  });
}

/**
 * Factor de parpadeo suave determinista para antorchas en el editor (entre ~0.91 y ~1.06).
 */
export function computeLightFlickerFactor(lightId: string, timeSec: number): number {
  let hash = 0;
  for (let i = 0; i < lightId.length; i++) {
    hash = (hash * 31 + lightId.charCodeAt(i)) | 0;
  }
  const offset = (Math.abs(hash) % 100) * 0.13;
  const w1 = Math.sin(timeSec * 6.4 + offset) * 0.045;
  const w2 = Math.cos(timeSec * 11.3 + offset * 1.7) * 0.028;
  return 0.985 + w1 + w2;
}
