/**
 * terrainBrushEngine.ts — Motor puro del pincel de terreno (hasta 8 ranuras con mapa de mezcla por ranura).
 *
 * - Ranura 0 (Ranura 1 en UI): suelo base que cubre todo el mapa.
 * - Ranuras 1..7 (Ranuras 2..8 en UI): cada una guarda un `Uint8Array` de pesos 0..255.
 * - Soporta pincel (tamaño, dureza suave/dura, opacidad), goma (vuelve a la base),
 *   relleno de todo el mapa y cuentagotas.
 * - Devuelve el rectángulo sucio (`DirtyMaskRect`) para subir a GPU solo los tiles modificados.
 */

import type { EditorMapTerrainData } from '../../types/mapEditor';
import { MAX_TERRAIN_SLOTS } from './editorMapStorage';

export interface DirtyMaskRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface TerrainBrushStampParams {
  /** Centro del pincel en coordenadas de píxeles de máscara [0..maskWidth, 0..maskHeight]. */
  cx: number;
  cy: number;
  /** Radio del pincel en píxeles de máscara. */
  radiusMaskPx: number;
  /** Ranura de terreno (0..7). 0 = suelo base. */
  slotIndex: number;
  /** Dureza del borde [0 = muy suave .. 1 = duro]. */
  hardness: number;
  /** Opacidad del trazo [0.05 .. 1]. */
  opacity: number;
  /** 'paint' pinta con slotIndex; 'erase' borra cualquier ranura hacia la base (0). */
  mode: 'paint' | 'erase';
}

export interface TerrainBrushStrokeParams extends Omit<TerrainBrushStampParams, 'cx' | 'cy'> {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function worldToMaskCoords(
  worldX: number,
  worldY: number,
  cols: number,
  rows: number,
  pixelsPerGrid: number,
  maskWidth: number,
  maskHeight: number
): { mx: number; my: number } {
  const mapW = Math.max(1, cols * pixelsPerGrid);
  const mapH = Math.max(1, rows * pixelsPerGrid);
  return {
    mx: (worldX / mapW) * maskWidth,
    my: (worldY / mapH) * maskHeight
  };
}

export function ensureTerrainBlendMap(
  terrain: EditorMapTerrainData,
  slotIndex: number
): Uint8Array {
  const totalPixels = Math.max(1, terrain.maskWidth * terrain.maskHeight);
  let buf = terrain.blendMaps[slotIndex];
  if (!buf || buf.length !== totalPixels) {
    buf = new Uint8Array(totalPixels);
    terrain.blendMaps[slotIndex] = buf;
  }
  return buf;
}

function mergeDirtyRect(
  a: DirtyMaskRect | null,
  b: DirtyMaskRect | null
): DirtyMaskRect | null {
  if (!a) return b;
  if (!b) return a;
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY)
  };
}

/**
 * Aplica una huella circular del pincel o goma de terreno sobre `terrain.blendMaps`.
 */
export function applyTerrainBrushStamp(
  terrain: EditorMapTerrainData,
  params: TerrainBrushStampParams
): DirtyMaskRect | null {
  const { maskWidth, maskHeight } = terrain;
  if (maskWidth <= 0 || maskHeight <= 0) return null;

  const radius = Math.max(0.75, params.radiusMaskPx);
  const hardness = Math.max(0, Math.min(1, params.hardness));
  const opacity = Math.max(0.01, Math.min(1, params.opacity));
  const slotIndex = Math.max(0, Math.min(MAX_TERRAIN_SLOTS - 1, Math.round(params.slotIndex)));
  const isEraseToBase = params.mode === 'erase' || slotIndex === 0;

  const minX = Math.max(0, Math.floor(params.cx - radius));
  const maxX = Math.min(maskWidth - 1, Math.ceil(params.cx + radius));
  const minY = Math.max(0, Math.floor(params.cy - radius));
  const maxY = Math.min(maskHeight - 1, Math.ceil(params.cy + radius));

  if (minX > maxX || minY > maxY) return null;

  const innerR = radius * (0.04 + hardness * 0.88);
  const featherSpan = Math.max(0.0001, radius - innerR);

  const targetBuf = !isEraseToBase ? ensureTerrainBlendMap(terrain, slotIndex) : null;

  // Ranuras superiores a atenuar (si borramos hacia base: todas 1..7; si pintamos ranura k: las j > k)
  const higherBufs: Uint8Array[] = [];
  const startHigher = isEraseToBase ? 1 : slotIndex + 1;
  for (let j = startHigher; j < MAX_TERRAIN_SLOTS; j++) {
    const b = terrain.blendMaps[j];
    if (b && b.length === maskWidth * maskHeight) {
      higherBufs.push(b);
    }
  }

  let modified = false;

  for (let y = minY; y <= maxY; y++) {
    const dy = y + 0.5 - params.cy;
    const dy2 = dy * dy;
    const rowOffset = y * maskWidth;

    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - params.cx;
      const dist = Math.sqrt(dx * dx + dy2);
      if (dist > radius) continue;

      let falloff = 1;
      if (dist > innerR) {
        const t = Math.min(1, (dist - innerR) / featherSpan);
        // Smoothstep cúbico para bordes suaves orgánicos
        falloff = 1 - t * t * (3 - 2 * t);
      }

      const strength = falloff * opacity;
      if (strength <= 0.001) continue;

      const idx = rowOffset + x;

      if (targetBuf) {
        const cur = targetBuf[idx];
        if (cur < 255) {
          const delta = Math.max(strength >= 0.03 ? 1 : 0, Math.round((255 - cur) * strength));
          const next = Math.min(255, cur + delta);
          if (next !== cur) {
            targetBuf[idx] = next;
            modified = true;
          }
        }
      }

      for (let h = 0; h < higherBufs.length; h++) {
        const hb = higherBufs[h];
        const curH = hb[idx];
        if (curH > 0) {
          const drop = Math.max(strength >= 0.03 ? 1 : 0, Math.round(curH * strength));
          const nextH = Math.max(0, curH - drop);
          if (nextH !== curH) {
            hb[idx] = nextH;
            modified = true;
          }
        }
      }
    }
  }

  return modified ? { minX, minY, maxX, maxY } : null;
}

/**
 * Aplica un trazo continuo de pincel entre (x0, y0) y (x1, y1) con espaciado suave.
 */
export function applyTerrainBrushStroke(
  terrain: EditorMapTerrainData,
  params: TerrainBrushStrokeParams
): DirtyMaskRect | null {
  const dx = params.x1 - params.x0;
  const dy = params.y1 - params.y0;
  const dist = Math.hypot(dx, dy);
  const spacing = Math.max(1, params.radiusMaskPx * 0.28);
  const steps = Math.max(1, Math.ceil(dist / spacing));

  let dirty: DirtyMaskRect | null = null;
  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 1 : i / steps;
    const rect = applyTerrainBrushStamp(terrain, {
      cx: params.x0 + dx * t,
      cy: params.y0 + dy * t,
      radiusMaskPx: params.radiusMaskPx,
      slotIndex: params.slotIndex,
      hardness: params.hardness,
      opacity: params.opacity,
      mode: params.mode
    });
    dirty = mergeDirtyRect(dirty, rect);
  }
  return dirty;
}

/**
 * Rellena todo el mapa con una ranura de terreno:
 * - Ranura 0 (base): limpia todas las capas superiores 1..7.
 * - Ranura k (1..7): rellena su mapa de mezcla a 255 y limpia el resto de capas superiores.
 */
export function fillTerrainMap(
  terrain: EditorMapTerrainData,
  slotIndex: number
): DirtyMaskRect {
  const clamped = Math.max(0, Math.min(MAX_TERRAIN_SLOTS - 1, Math.round(slotIndex)));
  terrain.blendMaps = {};

  if (clamped >= 1) {
    const buf = ensureTerrainBlendMap(terrain, clamped);
    buf.fill(255);
  }

  return {
    minX: 0,
    minY: 0,
    maxX: Math.max(0, terrain.maskWidth - 1),
    maxY: Math.max(0, terrain.maskHeight - 1)
  };
}

/**
 * Cuentagotas de terreno: devuelve el índice de la ranura visible (0..7) en (maskX, maskY).
 */
export function pickTerrainSlotAt(
  terrain: EditorMapTerrainData,
  maskX: number,
  maskY: number
): number {
  const x = Math.max(0, Math.min(terrain.maskWidth - 1, Math.floor(maskX)));
  const y = Math.max(0, Math.min(terrain.maskHeight - 1, Math.floor(maskY)));
  const idx = y * terrain.maskWidth + x;

  // Buscar de la capa superior (7) hacia abajo (1) la primera con peso dominante
  let bestSlot = 0;
  let bestWeight = 24;

  for (let s = MAX_TERRAIN_SLOTS - 1; s >= 1; s--) {
    const buf = terrain.blendMaps[s];
    if (!buf || idx >= buf.length) continue;
    const w = buf[idx];
    if (w >= 96) {
      return s;
    }
    if (w > bestWeight) {
      bestWeight = w;
      bestSlot = s;
    }
  }

  return bestSlot;
}
