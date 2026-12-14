/**
 * roofGeneratorEngine.ts — Generador procedural de tejados arquitectónicos para el Editor de Mapas:
 * - Estilos:
 *   · `gable` (Dos aguas): cumbrera a lo largo del eje largo, dos faldones con distinto sombreado.
 *   · `hip` (Cuatro aguas): 4 faldones con cumbrera y limatesas; para polígonos convexos no rectangulares,
 *     cuatro aguas aproximado hacia el centro; para polígonos no convexos, cae a `flat`.
 *   · `flat` (Plano): cubierta plana con alero oscuro.
 * - Materiales procedurales (sin depender de assets):
 *   · `tiles` (Teja), `slate` (Pizarra), `thatch` (Paja), `wood` (Madera),
 *     con filas orientadas paralelas al alero en cada cara.
 *   · `texture` (Textura del pack): usa cualquier textura de terreno o patrón con sombreado direccional por cara.
 * - Luz fija desde arriba a la izquierda (`(-0.707, -0.707)`), cumbrera y limatesas marcadas y contorno oscuro en el alero.
 *
 * 100 % local (geometría pura + Canvas 2D reutilizado tanto en el lienzo como en la exportación `.dd2vtt`).
 */

import type {
  EditorPoint2D,
  EditorRoofMaterial,
  EditorRoofStyle,
  EditorRoofZone
} from '../../types/mapEditor';

export const ROOF_STYLE_OPTIONS: readonly {
  id: EditorRoofStyle;
  label: string;
  description: string;
}[] = [
  { id: 'gable', label: 'Dos aguas', description: 'Cumbrera a lo largo del lado largo' },
  { id: 'hip', label: 'Cuatro aguas', description: 'Faldones en todos los lados con limatesas' },
  { id: 'flat', label: 'Plano', description: 'Cubierta plana con contorno de alero' }
];

export const ROOF_MATERIAL_OPTIONS: readonly {
  id: EditorRoofMaterial;
  label: string;
  defaultColor: string;
}[] = [
  { id: 'tiles', label: 'Teja', defaultColor: '#b84a2d' },
  { id: 'slate', label: 'Pizarra', defaultColor: '#475569' },
  { id: 'thatch', label: 'Paja', defaultColor: '#c4a259' },
  { id: 'wood', label: 'Madera', defaultColor: '#7c5338' },
  { id: 'texture', label: 'Textura pack', defaultColor: '#8b5e3c' }
];

export const DEFAULT_ROOF_COLOR_BY_MATERIAL: Readonly<Record<EditorRoofMaterial, string>> = {
  tiles: '#b84a2d',
  slate: '#475569',
  thatch: '#c4a259',
  wood: '#7c5338',
  texture: '#8b5e3c'
};

export interface RoofFace {
  /** Polígono cerrado de la cara en coordenadas del mundo (px). */
  polygon: EditorPoint2D[];
  /** Vector unitario paralelo al alero (borde exterior) de esta cara. */
  eaveDir: EditorPoint2D;
  /** Vector unitario normal saliente (en el plano XY, perpendicular al alero apuntando hacia fuera). */
  outwardNormal: EditorPoint2D;
  /** Factor de brillo direccional [0.76 .. 1.24] según luz fija desde arriba-izquierda. */
  shadeFactor: number;
}

export interface RoofGeometry {
  effectiveStyle: EditorRoofStyle;
  faces: RoofFace[];
  /** Segmentos de cumbrera (ridge) marcados. */
  ridgeSegments: [EditorPoint2D, EditorPoint2D][];
  /** Segmentos de limatesas (hips) marcados. */
  hipSegments: [EditorPoint2D, EditorPoint2D][];
  /** Contorno cerrado del alero (eave). */
  eaveContour: EditorPoint2D[];
}

/** Luz direccional fija desde arriba a la izquierda. */
const TOP_LEFT_LIGHT_DIR: Readonly<EditorPoint2D> = {
  x: -Math.SQRT1_2,
  y: -Math.SQRT1_2
};

function normalize2D(x: number, y: number): EditorPoint2D {
  const len = Math.hypot(x, y);
  if (len < 1e-8) return { x: 1, y: 0 };
  return { x: x / len, y: y / len };
}

function midpoint(a: EditorPoint2D, b: EditorPoint2D): EditorPoint2D {
  return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
}

function polygonSignedArea(pts: readonly EditorPoint2D[]): number {
  let area2 = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    area2 += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  }
  return area2 * 0.5;
}

function polygonCentroid(pts: readonly EditorPoint2D[]): EditorPoint2D {
  let sx = 0;
  let sy = 0;
  for (const p of pts) {
    sx += p.x;
    sy += p.y;
  }
  const n = Math.max(1, pts.length);
  return { x: sx / n, y: sy / n };
}

/**
 * Comprueba si un polígono simple es convexo (todos los productos cruzados tienen el mismo signo).
 */
export function isPolygonConvex(pts: readonly EditorPoint2D[]): boolean {
  const n = pts.length;
  if (n < 3) return false;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const c = pts[(i + 2) % n];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-4) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return sign !== 0;
}

function computeShadeFactor(outwardNormal: EditorPoint2D): number {
  const ndotl = outwardNormal.x * TOP_LEFT_LIGHT_DIR.x + outwardNormal.y * TOP_LEFT_LIGHT_DIR.y;
  return Math.round((1.0 + ndotl * 0.24) * 1000) / 1000;
}

function outwardNormalForEdge(
  a: EditorPoint2D,
  b: EditorPoint2D,
  interiorRef: EditorPoint2D
): { eaveDir: EditorPoint2D; outwardNormal: EditorPoint2D } {
  const eaveDir = normalize2D(b.x - a.x, b.y - a.y);
  // Dos candidatos perpendiculares al alero
  const n1 = { x: eaveDir.y, y: -eaveDir.x };
  const mid = midpoint(a, b);
  const toInteriorX = interiorRef.x - mid.x;
  const toInteriorY = interiorRef.y - mid.y;
  // La normal saliente apunta en sentido CONTRARIO al interior
  const dot = n1.x * toInteriorX + n1.y * toInteriorY;
  const outwardNormal = dot <= 0 ? n1 : { x: -n1.x, y: -n1.y };
  return { eaveDir, outwardNormal };
}

/**
 * Detecta si un contorno de 4 vértices es un rectángulo (eje-alineado o rotado, tolerancia ~10°).
 * Devuelve las 4 esquinas ordenadas `[c00, c10, c11, c01]` donde `c00 -> c10` es el LADO LARGO.
 */
function detectOrientedRectangle(
  pts: readonly EditorPoint2D[]
): {
  c00: EditorPoint2D;
  c10: EditorPoint2D;
  c11: EditorPoint2D;
  c01: EditorPoint2D;
  longLen: number;
  shortLen: number;
  longDir: EditorPoint2D;
} | null {
  if (pts.length !== 4) return null;
  const e0 = { x: pts[1].x - pts[0].x, y: pts[1].y - pts[0].y };
  const e1 = { x: pts[2].x - pts[1].x, y: pts[2].y - pts[1].y };
  const e2 = { x: pts[3].x - pts[2].x, y: pts[3].y - pts[2].y };
  const e3 = { x: pts[0].x - pts[3].x, y: pts[0].y - pts[3].y };

  const l0 = Math.hypot(e0.x, e0.y);
  const l1 = Math.hypot(e1.x, e1.y);
  const l2 = Math.hypot(e2.x, e2.y);
  const l3 = Math.hypot(e3.x, e3.y);
  if (l0 < 4 || l1 < 4 || l2 < 4 || l3 < 4) return null;

  // Comprobar perpendicularidad en las 4 esquinas (|cos| < 0.18 ≈ 10°)
  const cos0 = Math.abs((e0.x * e1.x + e0.y * e1.y) / (l0 * l1));
  const cos1 = Math.abs((e1.x * e2.x + e1.y * e2.y) / (l1 * l2));
  const cos2 = Math.abs((e2.x * e3.x + e2.y * e3.y) / (l2 * l3));
  const cos3 = Math.abs((e3.x * e0.x + e3.y * e0.y) / (l3 * l0));
  if (cos0 > 0.18 || cos1 > 0.18 || cos2 > 0.18 || cos3 > 0.18) return null;

  if (l0 >= l1) {
    return {
      c00: pts[0],
      c10: pts[1],
      c11: pts[2],
      c01: pts[3],
      longLen: (l0 + l2) * 0.5,
      shortLen: (l1 + l3) * 0.5,
      longDir: normalize2D(e0.x, e0.y)
    };
  }
  return {
    c00: pts[1],
    c10: pts[2],
    c11: pts[3],
    c01: pts[0],
    longLen: (l1 + l3) * 0.5,
    shortLen: (l0 + l2) * 0.5,
    longDir: normalize2D(e1.x, e1.y)
  };
}

/**
 * Construye la geometría de caras, cumbrera y limatesas para cualquier contorno y estilo de tejado.
 * - Rectángulos:
 *   · `gable`: dos aguas con cumbrera a lo largo del lado largo.
 *   · `hip`: cuatro aguas con cumbrera centrada y 4 limatesas.
 *   · `flat`: una sola cara plana.
 * - Polígonos convexos no rectangulares:
 *   · `gable` / `hip`: cuatro aguas aproximado (caras desde cada borde hacia el centroide).
 *   · `flat`: plano.
 * - Polígonos no convexos: cae automáticamente a `flat`.
 */
export function buildRoofGeometry(
  rawContour: readonly EditorPoint2D[],
  requestedStyle: EditorRoofStyle = 'gable'
): RoofGeometry {
  const contour = rawContour.map((p) => ({ x: p.x, y: p.y }));
  if (contour.length < 3) {
    return {
      effectiveStyle: 'flat',
      faces: [],
      ridgeSegments: [],
      hipSegments: [],
      eaveContour: contour
    };
  }

  // Asegurar orientación consistente (horaria en coordenadas de pantalla Y-abajo)
  const ordered = polygonSignedArea(contour) < 0 ? [...contour].reverse() : contour;
  const center = polygonCentroid(ordered);

  const convex = isPolygonConvex(ordered);
  if (requestedStyle === 'flat' || !convex) {
    const eaveDir = normalize2D(ordered[1].x - ordered[0].x, ordered[1].y - ordered[0].y);
    return {
      effectiveStyle: 'flat',
      faces: [
        {
          polygon: ordered,
          eaveDir,
          outwardNormal: { x: 0, y: 0 },
          shadeFactor: 1
        }
      ],
      ridgeSegments: [],
      hipSegments: [],
      eaveContour: ordered
    };
  }

  const rect = detectOrientedRectangle(ordered);
  if (rect) {
    const { c00, c10, c11, c01, longLen, shortLen, longDir } = rect;
    const midStart = midpoint(c00, c01);
    const midEnd = midpoint(c10, c11);

    if (requestedStyle === 'gable') {
      const f1Info = outwardNormalForEdge(c00, c10, center);
      const f2Info = outwardNormalForEdge(c11, c01, center);
      return {
        effectiveStyle: 'gable',
        faces: [
          {
            polygon: [c00, c10, midEnd, midStart],
            eaveDir: f1Info.eaveDir,
            outwardNormal: f1Info.outwardNormal,
            shadeFactor: computeShadeFactor(f1Info.outwardNormal)
          },
          {
            polygon: [c11, c01, midStart, midEnd],
            eaveDir: f2Info.eaveDir,
            outwardNormal: f2Info.outwardNormal,
            shadeFactor: computeShadeFactor(f2Info.outwardNormal)
          }
        ],
        ridgeSegments: [[midStart, midEnd]],
        hipSegments: [],
        eaveContour: ordered
      };
    }

    // Estilo 'hip' (Cuatro aguas en rectángulo)
    const isNearlySquare = longLen <= shortLen * 1.08;
    const inset = isNearlySquare ? longLen * 0.5 : Math.min(shortLen * 0.48, longLen * 0.36);
    const r0: EditorPoint2D = isNearlySquare
      ? center
      : { x: midStart.x + longDir.x * inset, y: midStart.y + longDir.y * inset };
    const r1: EditorPoint2D = isNearlySquare
      ? center
      : { x: midEnd.x - longDir.x * inset, y: midEnd.y - longDir.y * inset };

    const sideA = outwardNormalForEdge(c00, c10, center);
    const sideB = outwardNormalForEdge(c11, c01, center);
    const endA = outwardNormalForEdge(c01, c00, center);
    const endB = outwardNormalForEdge(c10, c11, center);

    const faces: RoofFace[] = [
      {
        polygon: isNearlySquare ? [c00, c10, center] : [c00, c10, r1, r0],
        eaveDir: sideA.eaveDir,
        outwardNormal: sideA.outwardNormal,
        shadeFactor: computeShadeFactor(sideA.outwardNormal)
      },
      {
        polygon: isNearlySquare ? [c11, c01, center] : [c11, c01, r0, r1],
        eaveDir: sideB.eaveDir,
        outwardNormal: sideB.outwardNormal,
        shadeFactor: computeShadeFactor(sideB.outwardNormal)
      },
      {
        polygon: [c01, c00, r0],
        eaveDir: endA.eaveDir,
        outwardNormal: endA.outwardNormal,
        shadeFactor: computeShadeFactor(endA.outwardNormal)
      },
      {
        polygon: [c10, c11, r1],
        eaveDir: endB.eaveDir,
        outwardNormal: endB.outwardNormal,
        shadeFactor: computeShadeFactor(endB.outwardNormal)
      }
    ];

    return {
      effectiveStyle: 'hip',
      faces,
      ridgeSegments: isNearlySquare ? [] : [[r0, r1]],
      hipSegments: [
        [c00, r0],
        [c01, r0],
        [c10, r1],
        [c11, r1]
      ],
      eaveContour: ordered
    };
  }

  // Polígono convexo no rectangular -> cuatro aguas aproximado (caras desde cada borde hacia el centroide)
  const faces: RoofFace[] = [];
  const hipSegments: [EditorPoint2D, EditorPoint2D][] = [];
  for (let i = 0; i < ordered.length; i++) {
    const a = ordered[i];
    const b = ordered[(i + 1) % ordered.length];
    const info = outwardNormalForEdge(a, b, center);
    faces.push({
      polygon: [a, b, center],
      eaveDir: info.eaveDir,
      outwardNormal: info.outwardNormal,
      shadeFactor: computeShadeFactor(info.outwardNormal)
    });
    hipSegments.push([a, center]);
  }

  return {
    effectiveStyle: 'hip',
    faces,
    ridgeSegments: [],
    hipSegments,
    eaveContour: ordered
  };
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#b84a2d').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      Number.parseInt(clean.slice(0, 2), 16),
      Number.parseInt(clean.slice(2, 4), 16),
      Number.parseInt(clean.slice(4, 6), 16)
    ];
  }
  return [184, 74, 45];
}

export function shadeRgb(
  rgb: [number, number, number],
  factor: number
): [number, number, number] {
  return [
    Math.max(0, Math.min(255, Math.round(rgb[0] * factor))),
    Math.max(0, Math.min(255, Math.round(rgb[1] * factor))),
    Math.max(0, Math.min(255, Math.round(rgb[2] * factor)))
  ];
}

function rgbToCss(rgb: [number, number, number], alpha = 1): string {
  return alpha >= 0.999
    ? `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`
    : `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`;
}

/** Hash determinista rápido [0..1] para variación sutil de tejas/pizarras/tablas. */
function hash2i(ix: number, iy: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export interface RenderGeneratedRoofOptions {
  pixelsPerGrid: number;
  /** Factor de escala mundo -> canvas (por defecto 1). */
  scale?: number;
  /** Imagen ya cargada si `roofMaterial === 'texture'`. */
  packTexture?: CanvasImageSource | null;
}

/**
 * Renderiza un tejado generado (Dos aguas / Cuatro aguas / Plano + Teja / Pizarra / Paja / Madera / Textura)
 * en un Canvas 2D recortado al bounding box del contorno.
 * Se usa tanto para el lienzo PixiJS del editor como para hornear el PNG al exportar a `.dd2vtt`.
 */
export function renderGeneratedRoofToCanvas(
  roof: Pick<
    EditorRoofZone,
    'contour' | 'roofStyle' | 'roofMaterial' | 'roofColor' | 'fillColor' | 'scale' | 'opacity'
  >,
  options: RenderGeneratedRoofOptions
): { canvas: HTMLCanvasElement; minX: number; minY: number; widthWorld: number; heightWorld: number } | null {
  if (typeof document === 'undefined' || !roof.contour || roof.contour.length < 3) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of roof.contour) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  const widthWorld = Math.max(8, maxX - minX);
  const heightWorld = Math.max(8, maxY - minY);

  const scale = Math.max(0.05, options.scale ?? 1);
  const cw = Math.max(16, Math.round(widthWorld * scale));
  const ch = Math.max(16, Math.round(heightWorld * scale));

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const style: EditorRoofStyle = roof.roofStyle ?? 'gable';
  const material: EditorRoofMaterial = roof.roofMaterial ?? 'tiles';
  const baseHex =
    roof.roofColor ||
    roof.fillColor ||
    DEFAULT_ROOF_COLOR_BY_MATERIAL[material] ||
    '#b84a2d';
  const baseRgb = hexToRgb(baseHex);
  const geom = buildRoofGeometry(roof.contour, style);

  const toCanvas = (pt: EditorPoint2D): EditorPoint2D => ({
    x: (pt.x - minX) * scale,
    y: (pt.y - minY) * scale
  });

  const cellPx = Math.max(18, (options.pixelsPerGrid || 128) * scale * (roof.scale || 1));

  ctx.save();
  ctx.globalAlpha = roof.opacity ?? 1;

  // 1. Dibujar cada cara con su material orientado paralelo al alero + sombreado direccional
  for (const face of geom.faces) {
    if (face.polygon.length < 3) continue;
    const cPoly = face.polygon.map(toCanvas);

    ctx.save();
    ctx.beginPath();
    cPoly.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.clip();

    const faceRgb = shadeRgb(baseRgb, face.shadeFactor);
    ctx.fillStyle = rgbToCss(faceRgb);
    ctx.fillRect(0, 0, cw, ch);

    // Transformar al sistema local de la cara (eje X paralelo al alero `eaveDir`)
    const angle = Math.atan2(face.eaveDir.y, face.eaveDir.x);
    const origin = cPoly[0];

    // Calcular extensión de la cara en coordenadas locales de la cara
    const cosA = Math.cos(-angle);
    const sinA = Math.sin(-angle);
    let lMinX = Infinity;
    let lMaxX = -Infinity;
    let lMinY = Infinity;
    let lMaxY = -Infinity;
    for (const p of cPoly) {
      const dx = p.x - origin.x;
      const dy = p.y - origin.y;
      const lx = dx * cosA - dy * sinA;
      const ly = dx * sinA + dy * cosA;
      if (lx < lMinX) lMinX = lx;
      if (lx > lMaxX) lMaxX = lx;
      if (ly < lMinY) lMinY = ly;
      if (ly > lMaxY) lMaxY = ly;
    }

    ctx.translate(origin.x, origin.y);
    ctx.rotate(angle);

    if (material === 'texture' && options.packTexture) {
      const pattern = ctx.createPattern(options.packTexture, 'repeat');
      if (pattern) {
        if (typeof DOMMatrix !== 'undefined' && typeof pattern.setTransform === 'function') {
          const mat = new DOMMatrix().scale(scale * (roof.scale || 1));
          pattern.setTransform(mat);
        }
        ctx.fillStyle = pattern;
        ctx.fillRect(lMinX - 8, lMinY - 8, lMaxX - lMinX + 16, lMaxY - lMinY + 16);
      }
      // Sombreado direccional por cara sobre la textura del pack
      const delta = face.shadeFactor - 1;
      if (delta > 0.01) {
        ctx.fillStyle = `rgba(255,250,235,${Math.min(0.32, delta * 0.95)})`;
        ctx.fillRect(lMinX - 8, lMinY - 8, lMaxX - lMinX + 16, lMaxY - lMinY + 16);
      } else if (delta < -0.01) {
        ctx.fillStyle = `rgba(10,18,35,${Math.min(0.45, Math.abs(delta) * 1.35)})`;
        ctx.fillRect(lMinX - 8, lMinY - 8, lMaxX - lMinX + 16, lMaxY - lMinY + 16);
      }
    } else if (material === 'tiles') {
      // Teja: filas solapadas paralelas al alero con arcos y sombra inferior
      const rowH = Math.max(7, cellPx * 0.22);
      const tileW = Math.max(8, rowH * 1.15);
      const startRow = Math.floor(lMinY / rowH) - 1;
      const endRow = Math.ceil(lMaxY / rowH) + 1;
      const startCol = Math.floor(lMinX / tileW) - 1;
      const endCol = Math.ceil(lMaxX / tileW) + 1;

      for (let r = startRow; r <= endRow; r++) {
        const y = r * rowH;
        const xShift = (r & 1) ? tileW * 0.5 : 0;
        for (let c = startCol; c <= endCol; c++) {
          const x = c * tileW + xShift;
          const jitter = 0.91 + hash2i(c, r) * 0.18;
          const tRgb = shadeRgb(faceRgb, jitter);
          ctx.fillStyle = rgbToCss(tRgb);
          ctx.beginPath();
          ctx.rect(x, y, tileW, rowH * 0.72);
          ctx.arc(x + tileW * 0.5, y + rowH * 0.72, tileW * 0.5, 0, Math.PI);
          ctx.fill();
        }
        // Línea de sombra horizontal bajo cada hilada de tejas
        ctx.strokeStyle = rgbToCss(shadeRgb(faceRgb, 0.52), 0.75);
        ctx.lineWidth = Math.max(1, rowH * 0.14);
        ctx.beginPath();
        ctx.moveTo(lMinX - 8, y + rowH);
        ctx.lineTo(lMaxX + 8, y + rowH);
        ctx.stroke();
      }
    } else if (material === 'slate') {
      // Pizarra: hiladas rectangulares escalonadas paralelas al alero con bisel claro y juntas oscuras
      const rowH = Math.max(7, cellPx * 0.24);
      const tileW = Math.max(10, rowH * 1.55);
      const startRow = Math.floor(lMinY / rowH) - 1;
      const endRow = Math.ceil(lMaxY / rowH) + 1;
      const startCol = Math.floor(lMinX / tileW) - 1;
      const endCol = Math.ceil(lMaxX / tileW) + 1;

      for (let r = startRow; r <= endRow; r++) {
        const y = r * rowH;
        const xShift = (r & 1) ? tileW * 0.5 : 0;
        for (let c = startCol; c <= endCol; c++) {
          const x = c * tileW + xShift;
          const jitter = 0.88 + hash2i(c, r) * 0.24;
          ctx.fillStyle = rgbToCss(shadeRgb(faceRgb, jitter));
          ctx.fillRect(x + 0.5, y + 0.5, tileW - 1, rowH - 1);
          // Borde claro superior
          ctx.strokeStyle = rgbToCss(shadeRgb(faceRgb, 1.24), 0.45);
          ctx.lineWidth = Math.max(0.8, rowH * 0.08);
          ctx.beginPath();
          ctx.moveTo(x + 1, y + 1);
          ctx.lineTo(x + tileW - 1, y + 1);
          ctx.stroke();
          // Junta vertical oscura
          ctx.strokeStyle = rgbToCss(shadeRgb(faceRgb, 0.42), 0.8);
          ctx.lineWidth = Math.max(0.9, rowH * 0.1);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x, y + rowH);
          ctx.stroke();
        }
        // Junta horizontal de hilada
        ctx.strokeStyle = rgbToCss(shadeRgb(faceRgb, 0.38), 0.85);
        ctx.lineWidth = Math.max(1, rowH * 0.13);
        ctx.beginPath();
        ctx.moveTo(lMinX - 8, y + rowH);
        ctx.lineTo(lMaxX + 8, y + rowH);
        ctx.stroke();
      }
    } else if (material === 'thatch') {
      // Paja: capas paralelas al alero con haces orgánicos en dirección de la pendiente
      const tierH = Math.max(9, cellPx * 0.32);
      const strandStep = Math.max(3, cellPx * 0.07);
      const startRow = Math.floor(lMinY / tierH) - 1;
      const endRow = Math.ceil(lMaxY / tierH) + 1;
      const startCol = Math.floor(lMinX / strandStep) - 1;
      const endCol = Math.ceil(lMaxX / strandStep) + 1;

      for (let r = startRow; r <= endRow; r++) {
        const y = r * tierH;
        for (let c = startCol; c <= endCol; c++) {
          const x = c * strandStep;
          const rnd = hash2i(c, r);
          const jitter = 0.82 + rnd * 0.34;
          const len = tierH * (0.75 + hash2i(c + 17, r) * 0.45);
          ctx.strokeStyle = rgbToCss(shadeRgb(faceRgb, jitter), 0.85);
          ctx.lineWidth = Math.max(1.1, strandStep * 0.6);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + (rnd - 0.5) * strandStep * 0.9, y + len);
          ctx.stroke();
        }
        // Sombra suave entre capas de paja paralelas al alero
        ctx.strokeStyle = rgbToCss(shadeRgb(faceRgb, 0.58), 0.5);
        ctx.lineWidth = Math.max(1.2, tierH * 0.12);
        ctx.beginPath();
        ctx.moveTo(lMinX - 8, y + tierH);
        ctx.lineTo(lMaxX + 8, y + tierH);
        ctx.stroke();
      }
    } else if (material === 'wood') {
      // Madera: tablones / tejuelas paralelos al alero con vetas y juntas
      const plankH = Math.max(8, cellPx * 0.25);
      const plankW = Math.max(16, plankH * 2.4);
      const startRow = Math.floor(lMinY / plankH) - 1;
      const endRow = Math.ceil(lMaxY / plankH) + 1;
      const startCol = Math.floor(lMinX / plankW) - 1;
      const endCol = Math.ceil(lMaxX / plankW) + 1;

      for (let r = startRow; r <= endRow; r++) {
        const y = r * plankH;
        const xShift = (r & 1) ? plankW * 0.45 : 0;
        for (let c = startCol; c <= endCol; c++) {
          const x = c * plankW + xShift;
          const jitter = 0.86 + hash2i(c, r) * 0.28;
          ctx.fillStyle = rgbToCss(shadeRgb(faceRgb, jitter));
          ctx.fillRect(x, y, plankW, plankH);
          // Veta sutil longitudinal
          ctx.strokeStyle = rgbToCss(shadeRgb(faceRgb, jitter * 0.76), 0.45);
          ctx.lineWidth = Math.max(0.8, plankH * 0.08);
          ctx.beginPath();
          ctx.moveTo(x + 2, y + plankH * 0.42);
          ctx.lineTo(x + plankW - 2, y + plankH * 0.48);
          ctx.stroke();
          // Junta vertical
          ctx.strokeStyle = rgbToCss(shadeRgb(faceRgb, 0.42), 0.78);
          ctx.lineWidth = Math.max(1, plankH * 0.1);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x, y + plankH);
          ctx.stroke();
        }
        // Junta horizontal paralela al alero
        ctx.strokeStyle = rgbToCss(shadeRgb(faceRgb, 0.4), 0.82);
        ctx.lineWidth = Math.max(1, plankH * 0.12);
        ctx.beginPath();
        ctx.moveTo(lMinX - 8, y + plankH);
        ctx.lineTo(lMaxX + 8, y + plankH);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  // 2. Limatesas (hipSegments) marcadas
  const hipLineW = Math.max(2.5, cellPx * 0.09);
  for (const [p1, p2] of geom.hipSegments) {
    const a = toCanvas(p1);
    const b = toCanvas(p2);
    ctx.strokeStyle = rgbToCss(shadeRgb(baseRgb, 0.35), 0.92);
    ctx.lineWidth = hipLineW + 1.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();

    ctx.strokeStyle = rgbToCss(shadeRgb(baseRgb, 0.95), 0.95);
    ctx.lineWidth = Math.max(1.5, hipLineW * 0.55);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  // 3. Cumbrera (ridgeSegments) bien marcada con sombra y caballete
  const ridgeW = Math.max(4, cellPx * 0.14);
  for (const [p1, p2] of geom.ridgeSegments) {
    const a = toCanvas(p1);
    const b = toCanvas(p2);
    // Sombra bajo la cumbrera
    ctx.strokeStyle = 'rgba(10, 14, 24, 0.55)';
    ctx.lineWidth = ridgeW + 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(a.x + 1.5, a.y + 1.5);
    ctx.lineTo(b.x + 1.5, b.y + 1.5);
    ctx.stroke();

    // Caballete principal
    ctx.strokeStyle = rgbToCss(shadeRgb(baseRgb, 0.62));
    ctx.lineWidth = ridgeW;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();

    // Brillo superior-izquierdo de la cumbrera
    ctx.strokeStyle = rgbToCss(shadeRgb(baseRgb, 1.28), 0.85);
    ctx.lineWidth = Math.max(1.5, ridgeW * 0.36);
    ctx.beginPath();
    ctx.moveTo(a.x - 0.8, a.y - 0.8);
    ctx.lineTo(b.x - 0.8, b.y - 0.8);
    ctx.stroke();
  }

  // 4. Contorno oscuro en el alero (eaveContour)
  if (geom.eaveContour.length >= 3) {
    const cEave = geom.eaveContour.map(toCanvas);
    ctx.beginPath();
    cEave.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.lineWidth = Math.max(2.5, cellPx * 0.08);
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  ctx.restore();

  return { canvas, minX, minY, widthWorld, heightWorld };
}
