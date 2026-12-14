/**
 * caveEngine.ts — Motor puro de Cuevas orgánicas estilo Dungeondraft:
 * - Pincel de cueva (pinta área transitable) y goma de cueva (recorta).
 * - Extracción de contornos cerrados mediante Marching Squares.
 * - Perturbación orgánica determinista (ruido suave) para paredes de roca irregulares.
 * - Generación automática de segmentos sólidos (`line_of_sight`) para luz y visión.
 */

import type {
  EditorCaveData,
  EditorPoint2D,
  SolidSegment
} from '../../types/mapEditor';

export interface CaveBrushParams {
  cx: number;
  cy: number;
  radiusMaskPx: number;
  mode: 'paint' | 'erase';
}

export interface CaveStrokeParams {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  radiusMaskPx: number;
  mode: 'paint' | 'erase';
}

export function worldToCaveMaskCoords(
  worldX: number,
  worldY: number,
  cols: number,
  rows: number,
  pixelsPerGrid: number,
  cave: Pick<EditorCaveData, 'maskWidth' | 'maskHeight'>
): { mx: number; my: number } {
  const mapW = Math.max(1, cols * pixelsPerGrid);
  const mapH = Math.max(1, rows * pixelsPerGrid);
  return {
    mx: (worldX / mapW) * cave.maskWidth,
    my: (worldY / mapH) * cave.maskHeight
  };
}

export function ensureCaveMask(cave: EditorCaveData): Uint8Array {
  const total = Math.max(1, cave.maskWidth * cave.maskHeight);
  if (!cave.mask || cave.mask.length !== total) {
    cave.mask = new Uint8Array(total);
  }
  return cave.mask;
}

/**
 * Ruido 2D determinista suave en [-1, 1] para bordes rocosos orgánicos.
 */
function deterministicOrganicNoise(x: number, y: number, seed: number): number {
  const s1 = Math.sin(x * 0.017 + y * 0.013 + seed * 0.37);
  const s2 = Math.cos(x * 0.031 - y * 0.027 + seed * 0.71);
  const s3 = Math.sin((x + y) * 0.009 - seed * 0.19);
  return (s1 * 0.5 + s2 * 0.32 + s3 * 0.18);
}

/**
 * Aplica una huella del pincel o goma de cueva sobre `cave.mask`.
 */
export function applyCaveBrushStamp(
  cave: EditorCaveData,
  params: CaveBrushParams
): boolean {
  const { maskWidth, maskHeight } = cave;
  if (maskWidth < 4 || maskHeight < 4) return false;
  if (params.mode === 'erase' && !cave.mask) return false;

  const mask = ensureCaveMask(cave);
  const radius = Math.max(1.2, params.radiusMaskPx);
  const fillVal = params.mode === 'paint' ? 255 : 0;

  // Mantener 1 píxel de borde a 0 para garantizar contornos cerrados en Marching Squares
  const minX = Math.max(1, Math.floor(params.cx - radius * 1.15));
  const maxX = Math.min(maskWidth - 2, Math.ceil(params.cx + radius * 1.15));
  const minY = Math.max(1, Math.floor(params.cy - radius * 1.15));
  const maxY = Math.min(maskHeight - 2, Math.ceil(params.cy + radius * 1.15));

  if (minX > maxX || minY > maxY) return false;

  const irregularity = Math.max(0, Math.min(1, cave.irregularity ?? 0.55));
  let modified = false;

  for (let y = minY; y <= maxY; y++) {
    const dy = y + 0.5 - params.cy;
    const rowOff = y * maskWidth;
    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - params.cx;
      const dist = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      // Ligera modulación orgánica del radio del pincel para evitar círculos rígidos
      const wobble =
        1 +
        irregularity *
          0.14 *
          (Math.sin(angle * 3 + cave.noiseSeed * 0.1) * 0.6 +
            Math.cos(angle * 5 - (params.cx + params.cy) * 0.08) * 0.4);
      if (dist <= radius * wobble) {
        const idx = rowOff + x;
        if (mask[idx] !== fillVal) {
          mask[idx] = fillVal;
          modified = true;
        }
      }
    }
  }

  return modified;
}

export function applyCaveBrushStroke(
  cave: EditorCaveData,
  params: CaveStrokeParams
): boolean {
  const dx = params.x1 - params.x0;
  const dy = params.y1 - params.y0;
  const dist = Math.hypot(dx, dy);
  const spacing = Math.max(1, params.radiusMaskPx * 0.35);
  const steps = Math.max(1, Math.ceil(dist / spacing));

  let anyModified = false;
  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 1 : i / steps;
    const changed = applyCaveBrushStamp(cave, {
      cx: params.x0 + dx * t,
      cy: params.y0 + dy * t,
      radiusMaskPx: params.radiusMaskPx,
      mode: params.mode
    });
    if (changed) anyModified = true;
  }
  return anyModified;
}

// Tabla Marching Squares (16 casos) — cada par [eA, eB] conecta puntos medios de aristas:
// 0 = Norte (top), 1 = Este (right), 2 = Sur (bottom), 3 = Oeste (left)
// Bits: 8 = TL, 4 = TR, 2 = BR, 1 = BL
const MARCHING_SQUARES_EDGES: readonly (readonly [number, number][])[] = [
  [], // 0
  [[3, 2]], // 1: BL
  [[2, 1]], // 2: BR
  [[3, 1]], // 3: BL+BR
  [[1, 0]], // 4: TR
  [[3, 0], [1, 2]], // 5: TR+BL (saddle)
  [[2, 0]], // 6: TR+BR
  [[3, 0]], // 7: TR+BR+BL
  [[0, 3]], // 8: TL
  [[0, 2]], // 9: TL+BL
  [[0, 1], [2, 3]], // 10: TL+BR (saddle)
  [[0, 1]], // 11: TL+BL+BR
  [[1, 3]], // 12: TL+TR
  [[1, 2]], // 13: TL+TR+BL
  [[2, 3]], // 14: TL+TR+BR
  [] // 15: all inside
];

function edgePoint(cx: number, cy: number, edge: number): [number, number] {
  switch (edge) {
    case 0:
      return [cx + 0.5, cy];
    case 1:
      return [cx + 1, cy + 0.5];
    case 2:
      return [cx + 0.5, cy + 1];
    default:
      return [cx, cy + 0.5];
  }
}

function pointKey(x: number, y: number): string {
  return `${Math.round(x * 2)},${Math.round(y * 2)}`;
}

export function simplifyClosedLoopDouglasPeucker(
  pts: readonly EditorPoint2D[],
  tolPx: number
): EditorPoint2D[] {
  if (pts.length <= 4) return pts.map((p) => ({ ...p }));
  const tolSq = tolPx * tolPx;

  const distSqSeg = (p: EditorPoint2D, a: EditorPoint2D, b: EditorPoint2D) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
    const cx = a.x + dx * t;
    const cy = a.y + dy * t;
    return (p.x - cx) ** 2 + (p.y - cy) ** 2;
  };

  const rdp = (slice: readonly EditorPoint2D[]): EditorPoint2D[] => {
    if (slice.length <= 2) return slice.map((p) => ({ ...p }));
    let maxD = -1;
    let idx = 0;
    const a = slice[0];
    const b = slice[slice.length - 1];
    for (let i = 1; i < slice.length - 1; i++) {
      const d = distSqSeg(slice[i], a, b);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > tolSq) {
      const left = rdp(slice.slice(0, idx + 1));
      const right = rdp(slice.slice(idx));
      return [...left.slice(0, -1), ...right];
    }
    return [a, b];
  };

  // Partir el bucle cerrado por el vértice más lejano al punto 0 para aplicar RDP limpiamente
  let farIdx = Math.floor(pts.length / 2);
  let farDist = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = (pts[i].x - pts[0].x) ** 2 + (pts[i].y - pts[0].y) ** 2;
    if (d > farDist) {
      farDist = d;
      farIdx = i;
    }
  }
  const half1 = rdp(pts.slice(0, farIdx + 1));
  const half2 = rdp([...pts.slice(farIdx), pts[0]]);
  const combined = [...half1.slice(0, -1), ...half2.slice(0, -1)];
  return combined.length >= 3 ? combined : pts.slice(0, 3).map((p) => ({ ...p }));
}

/**
 * Extrae bucles cerrados de una máscara binaria mediante Marching Squares (en coordenadas de píxeles de la máscara).
 * Reutilizado tanto por las Cuevas orgánicas como por "Crear paredes alrededor" de edificios/objetos.
 */
export function extractMarchingSquaresLoops(
  mask: Uint8Array,
  maskWidth: number,
  maskHeight: number,
  threshold = 128
): EditorPoint2D[][] {
  if (!mask || maskWidth < 2 || maskHeight < 2 || mask.length !== maskWidth * maskHeight) {
    return [];
  }

  // 1. Recopilar aristas dirigidas de Marching Squares
  const adjacency = new Map<string, Array<{ x: number; y: number; toKey: string; used: boolean }>>();

  for (let y = 0; y < maskHeight - 1; y++) {
    const row0 = y * maskWidth;
    const row1 = (y + 1) * maskWidth;
    for (let x = 0; x < maskWidth - 1; x++) {
      const tl = mask[row0 + x] >= threshold ? 8 : 0;
      const tr = mask[row0 + x + 1] >= threshold ? 4 : 0;
      const br = mask[row1 + x + 1] >= threshold ? 2 : 0;
      const bl = mask[row1 + x] >= threshold ? 1 : 0;
      const code = tl | tr | br | bl;
      const pairs = MARCHING_SQUARES_EDGES[code];
      if (!pairs || pairs.length === 0) continue;

      for (const [e0, e1] of pairs) {
        const [x0, y0] = edgePoint(x, y, e0);
        const [x1, y1] = edgePoint(x, y, e1);
        const k0 = pointKey(x0, y0);
        const k1 = pointKey(x1, y1);
        let list = adjacency.get(k0);
        if (!list) {
          list = [];
          adjacency.set(k0, list);
        }
        list.push({ x: x1, y: y1, toKey: k1, used: false });
      }
    }
  }

  // 2. Encadenar aristas en bucles cerrados
  const rawLoops: EditorPoint2D[][] = [];

  for (const [startKey, edges] of adjacency.entries()) {
    for (const firstEdge of edges) {
      if (firstEdge.used) continue;
      firstEdge.used = true;
      const loop: EditorPoint2D[] = [{ x: firstEdge.x, y: firstEdge.y }];
      let currKey = firstEdge.toKey;
      let guard = 0;

      while (currKey !== startKey && guard < 20000) {
        guard++;
        const nextList = adjacency.get(currKey);
        if (!nextList) break;
        const nextEdge = nextList.find((e) => !e.used);
        if (!nextEdge) break;
        nextEdge.used = true;
        loop.push({ x: nextEdge.x, y: nextEdge.y });
        currKey = nextEdge.toKey;
      }

      if (loop.length >= 4) {
        rawLoops.push(loop);
      }
    }
  }

  return rawLoops;
}

/**
 * Extrae los contornos orgánicos cerrados de `cave.mask` mediante Marching Squares,
 * aplica suavizado + ruido orgánico rocoso y actualiza `cave.contours` y `cave.solidSegments`.
 */
export function rebuildCaveContoursAndSolids(
  cave: EditorCaveData,
  cols: number,
  rows: number,
  pixelsPerGrid: number
): { contours: EditorPoint2D[][]; solidSegments: SolidSegment[] } {
  const { maskWidth, maskHeight, mask } = cave;
  if (!mask || mask.length !== maskWidth * maskHeight) {
    cave.contours = [];
    cave.solidSegments = [];
    return { contours: [], solidSegments: [] };
  }

  // Verificar rápidamente si hay algún píxel pintado
  let hasAny = false;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] >= 128) {
      hasAny = true;
      break;
    }
  }
  if (!hasAny) {
    cave.mask = null;
    cave.contours = [];
    cave.solidSegments = [];
    return { contours: [], solidSegments: [] };
  }

  const mapW = Math.max(1, cols * pixelsPerGrid);
  const mapH = Math.max(1, rows * pixelsPerGrid);
  const scaleX = mapW / maskWidth;
  const scaleY = mapH / maskHeight;

  const maskLoops = extractMarchingSquaresLoops(mask, maskWidth, maskHeight, 128);
  const rawLoops: EditorPoint2D[][] = maskLoops.map((loop) =>
    loop.map((pt) => ({ x: pt.x * scaleX, y: pt.y * scaleY }))
  );

  // 3. Suavizado + perturbación orgánica rocosa + simplificación
  const irregularity = Math.max(0, Math.min(1, cave.irregularity ?? 0.55));
  const noiseAmpPx = pixelsPerGrid * 0.11 * irregularity;
  const simplifyTolPx = Math.max(8, pixelsPerGrid * 0.065);

  const finalContours: EditorPoint2D[][] = [];
  const solidSegments: SolidSegment[] = [];

  for (const loop of rawLoops) {
    const n = loop.length;
    // Un paso de suavizado laplaciano para eliminar escalones de rejilla
    const smoothed: EditorPoint2D[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const prev = loop[(i - 1 + n) % n];
      const curr = loop[i];
      const next = loop[(i + 1) % n];
      smoothed[i] = {
        x: prev.x * 0.25 + curr.x * 0.5 + next.x * 0.25,
        y: prev.y * 0.25 + curr.y * 0.5 + next.y * 0.25
      };
    }

    // Perturbación orgánica determinista a lo largo de la normal local
    const organic: EditorPoint2D[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const prev = smoothed[(i - 1 + n) % n];
      const curr = smoothed[i];
      const next = smoothed[(i + 1) % n];
      const tx = next.x - prev.x;
      const ty = next.y - prev.y;
      const tLen = Math.hypot(tx, ty) || 1;
      const nx = -ty / tLen;
      const ny = tx / tLen;
      const offset = deterministicOrganicNoise(curr.x, curr.y, cave.noiseSeed) * noiseAmpPx;
      organic[i] = {
        x: Math.max(0, Math.min(mapW, curr.x + nx * offset)),
        y: Math.max(0, Math.min(mapH, curr.y + ny * offset))
      };
    }

    const simplified = simplifyClosedLoopDouglasPeucker(organic, simplifyTolPx);
    if (simplified.length < 3) continue;

    finalContours.push(simplified);

    // Segmentos sólidos cerrados del contorno de cueva
    for (let i = 0; i < simplified.length; i++) {
      const a = simplified[i];
      const b = simplified[(i + 1) % simplified.length];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1) continue;
      solidSegments.push({
        p1: { x: a.x, y: a.y },
        p2: { x: b.x, y: b.y }
      });
    }
  }

  cave.contours = finalContours;
  cave.solidSegments = solidSegments;
  return { contours: finalContours, solidSegments };
}
