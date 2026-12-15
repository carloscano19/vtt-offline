import { Texture } from 'pixi.js';

export type DeathParticleTextureKey =
  | 'softGlow'
  | 'bloodDrop'
  | 'splinter'
  | 'ashFlake'
  | 'iceShard'
  | 'smokePuff'
  | 'sparkStreak'
  | 'acidBlob'
  | 'irregularStain'
  | 'sleepZ'
  | 'stunStar'
  | 'loveHeart'
  | 'poisonBubble'
  | 'frostCrystal'
  | 'frostRim'
  | 'flameTongue'
  | 'slashArc'
  | 'impactLines'
  | 'arrowShaft'
  | 'maceHead'
  | 'groundCrack'
  | 'swordBlade'
  | 'slashTrail'
  | 'cutLine'
  | 'fistPunch'
  | 'impactStar';

const textureCache = new Map<DeathParticleTextureKey, Texture>();

function createCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  return { canvas, ctx };
}

function drawOrganicPolygon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  lobes: Array<{ freq: number; amp: number; phase: number }>,
  steps = 36
): void {
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    let mod = 1;
    for (const l of lobes) {
      mod += Math.sin(a * l.freq + l.phase) * l.amp;
    }
    const x = cx + Math.cos(a) * rx * mod;
    const y = cy + Math.sin(a) * ry * mod;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function buildSoftGlowTexture(): Texture {
  const pair = createCanvas(64, 64);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 31);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.24, 'rgba(255,255,255,0.68)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.22)');
  grad.addColorStop(0.82, 'rgba(255,255,255,0.04)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return Texture.from(canvas);
}

function buildBloodDropTexture(): Texture {
  const pair = createCanvas(48, 32);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  // Gota alargada orgánica con cola fina y borde ligeramente difuminado
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(4, 16);
  ctx.bezierCurveTo(13, 11, 23, 5, 34, 7);
  ctx.bezierCurveTo(43, 9, 45, 22, 35, 25);
  ctx.bezierCurveTo(24, 27, 13, 20, 4, 16);
  ctx.closePath();
  const grad = ctx.createRadialGradient(31, 15, 2, 26, 16, 22);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.68, 'rgba(255,255,255,0.92)');
  grad.addColorStop(0.92, 'rgba(255,255,255,0.38)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
  return Texture.from(canvas);
}

function buildSplinterTexture(): Texture {
  const pair = createCanvas(48, 20);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  // Astilla irregular (hueso astillado o escombro afilado) con bordes suaves
  ctx.beginPath();
  ctx.moveTo(3, 10);
  ctx.lineTo(13, 5);
  ctx.lineTo(27, 4);
  ctx.lineTo(44, 8);
  ctx.lineTo(46, 11);
  ctx.lineTo(34, 15);
  ctx.lineTo(17, 16);
  ctx.lineTo(7, 13);
  ctx.closePath();
  const grad = ctx.createLinearGradient(3, 4, 46, 16);
  grad.addColorStop(0, 'rgba(235,235,235,0.82)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.98)');
  grad.addColorStop(1, 'rgba(210,210,210,0.85)');
  ctx.fillStyle = grad;
  ctx.fill();
  return Texture.from(canvas);
}

function buildAshFlakeTexture(): Texture {
  const pair = createCanvas(36, 36);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  drawOrganicPolygon(
    ctx,
    18,
    18,
    12,
    9,
    [
      { freq: 3, amp: 0.22, phase: 0.4 },
      { freq: 5, amp: 0.14, phase: 1.9 },
      { freq: 7, amp: 0.08, phase: 0.2 }
    ],
    28
  );
  const grad = ctx.createRadialGradient(17, 17, 1, 18, 18, 16);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.58, 'rgba(255,255,255,0.68)');
  grad.addColorStop(0.88, 'rgba(255,255,255,0.2)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fill();
  return Texture.from(canvas);
}

function buildIceShardTexture(): Texture {
  const pair = createCanvas(48, 28);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  // Fragmento de hielo facetado e irregular
  ctx.beginPath();
  ctx.moveTo(45, 13);
  ctx.lineTo(29, 4);
  ctx.lineTo(14, 7);
  ctx.lineTo(3, 15);
  ctx.lineTo(16, 22);
  ctx.lineTo(32, 23);
  ctx.closePath();
  const grad = ctx.createLinearGradient(4, 4, 44, 24);
  grad.addColorStop(0, 'rgba(235,245,255,0.75)');
  grad.addColorStop(0.42, 'rgba(255,255,255,0.98)');
  grad.addColorStop(0.75, 'rgba(215,235,250,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0.65)');
  ctx.fillStyle = grad;
  ctx.fill();

  // Arista interna de brillo cristalino
  ctx.beginPath();
  ctx.moveTo(10, 14);
  ctx.lineTo(29, 9);
  ctx.lineTo(41, 13);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  return Texture.from(canvas);
}

function buildSmokePuffTexture(): Texture {
  const pair = createCanvas(64, 64);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  // Nube orgánica formada por varios lóbulos difuminados (sin contorno circular)
  const puffs = [
    { x: 30, y: 31, r: 22, a: 0.54 },
    { x: 22, y: 27, r: 17, a: 0.42 },
    { x: 40, y: 28, r: 18, a: 0.42 },
    { x: 26, y: 39, r: 17, a: 0.38 },
    { x: 38, y: 38, r: 16, a: 0.35 },
    { x: 31, y: 21, r: 15, a: 0.35 }
  ];
  for (const p of puffs) {
    const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
    grad.addColorStop(0, `rgba(255,255,255,${p.a})`);
    grad.addColorStop(0.55, `rgba(255,255,255,${(p.a * 0.42).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  return Texture.from(canvas);
}

function buildSparkStreakTexture(): Texture {
  const pair = createCanvas(64, 16);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  const grad = ctx.createLinearGradient(0, 8, 64, 8);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  grad.addColorStop(0.78, 'rgba(255,255,255,1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(2, 8);
  ctx.quadraticCurveTo(36, 3, 62, 8);
  ctx.quadraticCurveTo(36, 13, 2, 8);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
  return Texture.from(canvas);
}

function buildAcidBlobTexture(): Texture {
  const pair = createCanvas(40, 40);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  drawOrganicPolygon(
    ctx,
    20,
    20,
    13,
    12,
    [
      { freq: 3, amp: 0.16, phase: 1.1 },
      { freq: 4, amp: 0.11, phase: 2.4 }
    ],
    28
  );
  const grad = ctx.createRadialGradient(17, 16, 2, 20, 20, 16);
  grad.addColorStop(0, 'rgba(255,255,255,0.92)');
  grad.addColorStop(0.65, 'rgba(255,255,255,0.72)');
  grad.addColorStop(0.92, 'rgba(255,255,255,0.22)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fill();
  return Texture.from(canvas);
}

function buildIrregularStainTexture(): Texture {
  const pair = createCanvas(64, 64);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  drawOrganicPolygon(
    ctx,
    32,
    32,
    22,
    18,
    [
      { freq: 3, amp: 0.2, phase: 0.7 },
      { freq: 5, amp: 0.13, phase: 2.1 },
      { freq: 7, amp: 0.08, phase: 0.3 }
    ],
    40
  );
  const grad = ctx.createRadialGradient(31, 31, 3, 32, 32, 28);
  grad.addColorStop(0, 'rgba(255,255,255,0.92)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.72)');
  grad.addColorStop(0.86, 'rgba(255,255,255,0.25)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fill();
  return Texture.from(canvas);
}

function buildSleepZTexture(): Texture {
  const pair = createCanvas(64, 64);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  ctx.save();
  ctx.font = '900 44px ui-sans-serif, system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // Contorno suave oscuro para contraste sobre mapas claros y oscuros
  ctx.shadowColor = 'rgba(15,23,60,0.75)';
  ctx.shadowBlur = 5;
  ctx.strokeStyle = 'rgba(20,25,62,0.92)';
  ctx.lineWidth = 7;
  ctx.strokeText('Z', 32, 34);
  ctx.shadowColor = 'rgba(255,255,255,0.55)';
  ctx.shadowBlur = 4;
  ctx.fillStyle = 'rgba(255,255,255,0.99)';
  ctx.fillText('Z', 32, 34);
  ctx.restore();
  return Texture.from(canvas);
}

function buildStunStarTexture(): Texture {
  const pair = createCanvas(64, 64);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  const cx = 32;
  const cy = 32;

  // Halo suave dorado-blanco de fondo sin borde duro
  const halo = ctx.createRadialGradient(cx, cy, 2, cx, cy, 30);
  halo.addColorStop(0, 'rgba(255,255,255,0.72)');
  halo.addColorStop(0.58, 'rgba(255,240,180,0.24)');
  halo.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 64, 64);

  // Estrella grande de 5 puntas (ocupa casi todo el canvas para lectura clara a 100%)
  ctx.save();
  ctx.beginPath();
  const spikes = 5;
  const outerR = 26;
  const innerR = 11.5;
  for (let i = 0; i < spikes * 2; i++) {
    const rad = i % 2 === 0 ? outerR : innerR;
    const ang = (i * Math.PI) / spikes - Math.PI / 2;
    const x = cx + Math.cos(ang) * rad;
    const y = cy + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(60,30,0,0.75)';
  ctx.shadowBlur = 4;
  ctx.strokeStyle = 'rgba(92,48,0,0.85)';
  ctx.lineWidth = 3.2;
  ctx.stroke();

  const starGrad = ctx.createRadialGradient(cx - 3, cy - 3, 2, cx, cy, outerR);
  starGrad.addColorStop(0, 'rgba(255,255,255,1)');
  starGrad.addColorStop(0.55, 'rgba(255,252,230,0.98)');
  starGrad.addColorStop(1, 'rgba(255,236,160,0.95)');
  ctx.fillStyle = starGrad;
  ctx.fill();
  ctx.restore();
  return Texture.from(canvas);
}

function buildPoisonBubbleTexture(): Texture {
  const pair = createCanvas(64, 64);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  const cx = 32;
  const cy = 32;

  // Sombra sutil exterior para destacar en mapas claros
  const shadow = ctx.createRadialGradient(cx, cy, 18, cx, cy, 29);
  shadow.addColorStop(0, 'rgba(18,45,10,0.45)');
  shadow.addColorStop(0.75, 'rgba(18,45,10,0.18)');
  shadow.addColorStop(1, 'rgba(18,45,10,0)');
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.arc(cx, cy, 29, 0, Math.PI * 2);
  ctx.fill();

  // Burbuja orgánica translúcida con borde brillante suave y volumen visible
  const grad = ctx.createRadialGradient(cx - 5, cy - 5, 3, cx, cy, 25);
  grad.addColorStop(0, 'rgba(255,255,255,0.42)');
  grad.addColorStop(0.58, 'rgba(255,255,255,0.52)');
  grad.addColorStop(0.82, 'rgba(255,255,255,0.96)');
  grad.addColorStop(0.95, 'rgba(255,255,255,0.42)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, 25, 0, Math.PI * 2);
  ctx.fill();

  // Reflejo especular nítido superior izquierdo
  const spec = ctx.createRadialGradient(23, 21, 1, 23, 21, 7.5);
  spec.addColorStop(0, 'rgba(255,255,255,1)');
  spec.addColorStop(0.55, 'rgba(255,255,255,0.55)');
  spec.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = spec;
  ctx.beginPath();
  ctx.arc(23, 21, 7.5, 0, Math.PI * 2);
  ctx.fill();

  return Texture.from(canvas);
}

function buildFrostCrystalTexture(): Texture {
  const pair = createCanvas(64, 64);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  const cx = 32;
  const cy = 32;

  // Resplandor central helado suave
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, 26);
  glow.addColorStop(0, 'rgba(255,255,255,0.95)');
  glow.addColorStop(0.42, 'rgba(215,242,255,0.48)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 64, 64);

  // 6 puntas cristalinas bien definidas con ramificaciones
  ctx.strokeStyle = 'rgba(255,255,255,0.98)';
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const len = 23;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
    ctx.stroke();

    const midX = cx + Math.cos(a) * 14;
    const midY = cy + Math.sin(a) * 14;
    ctx.lineWidth = 1.8;
    for (const side of [-0.65, 0.65]) {
      ctx.beginPath();
      ctx.moveTo(midX, midY);
      ctx.lineTo(midX + Math.cos(a + side) * 7, midY + Math.sin(a + side) * 7);
      ctx.stroke();
    }
  }
  return Texture.from(canvas);
}

function buildFrostRimTexture(): Texture {
  const pair = createCanvas(64, 64);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  const cx = 32;
  const cy = 32;

  // Halo helado exterior suave
  const outer = ctx.createRadialGradient(cx, cy, 4, cx, cy, 30);
  outer.addColorStop(0, 'rgba(235,248,255,0.88)');
  outer.addColorStop(0.55, 'rgba(145,215,255,0.52)');
  outer.addColorStop(0.85, 'rgba(110,195,255,0.18)');
  outer.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = outer;
  ctx.fillRect(0, 0, 64, 64);

  // Escarcha irregular cristalina (polígono orgánico con facetas agudas)
  drawOrganicPolygon(
    ctx,
    cx,
    cy,
    20,
    15,
    [
      { freq: 3, amp: 0.24, phase: 0.3 },
      { freq: 5, amp: 0.2, phase: 1.4 },
      { freq: 7, amp: 0.14, phase: 2.6 }
    ],
    32
  );
  const iceGrad = ctx.createRadialGradient(cx - 2, cy - 2, 2, cx, cy, 24);
  iceGrad.addColorStop(0, 'rgba(255,255,255,0.98)');
  iceGrad.addColorStop(0.55, 'rgba(215,244,255,0.86)');
  iceGrad.addColorStop(0.88, 'rgba(140,212,255,0.45)');
  iceGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = iceGrad;
  ctx.fill();

  // Aristas cristalinas internas
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.35;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * 16, cy + Math.sin(a) * 12);
    ctx.stroke();
  }
  return Texture.from(canvas);
}

function buildFlameTongueTexture(): Texture {
  const pair = createCanvas(64, 96);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;

  // Halo cálido exterior difuminado (borde suave sin contorno geométrico)
  const glow = ctx.createRadialGradient(32, 62, 4, 32, 54, 36);
  glow.addColorStop(0, 'rgba(255,140,25,0.62)');
  glow.addColorStop(0.55, 'rgba(225,70,12,0.3)');
  glow.addColorStop(1, 'rgba(200,40,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 64, 96);

  // Cuerpo exterior de la lengua de fuego (forma orgánica asimétrica)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(32, 6);
  ctx.bezierCurveTo(42, 24, 54, 42, 52, 64);
  ctx.bezierCurveTo(50, 82, 42, 88, 32, 88);
  ctx.bezierCurveTo(21, 88, 12, 81, 12, 63);
  ctx.bezierCurveTo(11, 44, 24, 28, 32, 6);
  ctx.closePath();
  const outerGrad = ctx.createLinearGradient(32, 8, 32, 88);
  outerGrad.addColorStop(0, 'rgba(255,170,35,0.12)');
  outerGrad.addColorStop(0.28, 'rgba(245,98,18,0.92)');
  outerGrad.addColorStop(0.7, 'rgba(255,136,24,0.96)');
  outerGrad.addColorStop(0.94, 'rgba(200,52,10,0.68)');
  outerGrad.addColorStop(1, 'rgba(180,35,5,0)');
  ctx.fillStyle = outerGrad;
  ctx.fill();

  // Núcleo interior brillante amarillo-blanco
  ctx.beginPath();
  ctx.moveTo(32, 26);
  ctx.bezierCurveTo(40, 42, 44, 56, 42, 70);
  ctx.bezierCurveTo(40, 80, 36, 83, 32, 83);
  ctx.bezierCurveTo(27, 83, 22, 78, 22, 68);
  ctx.bezierCurveTo(21, 54, 26, 42, 32, 26);
  ctx.closePath();
  const innerGrad = ctx.createLinearGradient(32, 26, 32, 83);
  innerGrad.addColorStop(0, 'rgba(255,230,115,0.35)');
  innerGrad.addColorStop(0.35, 'rgba(255,235,145,0.95)');
  innerGrad.addColorStop(0.75, 'rgba(255,250,210,0.98)');
  innerGrad.addColorStop(1, 'rgba(255,180,60,0.1)');
  ctx.fillStyle = innerGrad;
  ctx.fill();
  ctx.restore();

  return Texture.from(canvas);
}

function buildSlashArcTexture(): Texture {
  const pair = createCanvas(96, 96);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  ctx.save();
  // Arco de tajo curvo con bordes suaves y núcleo brillante ahusado en los extremos
  ctx.beginPath();
  ctx.arc(44, 52, 36, -Math.PI * 0.78, Math.PI * 0.22, false);
  ctx.arc(38, 56, 25, Math.PI * 0.22, -Math.PI * 0.78, true);
  ctx.closePath();
  const grad = ctx.createRadialGradient(54, 38, 4, 48, 48, 42);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(255,250,235,0.92)');
  grad.addColorStop(0.8, 'rgba(220,235,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.shadowColor = 'rgba(255,255,255,0.75)';
  ctx.shadowBlur = 7;
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
  return Texture.from(canvas);
}

function buildImpactLinesTexture(): Texture {
  const pair = createCanvas(96, 96);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  const cx = 48;
  const cy = 48;
  ctx.save();
  // Halo cinético central difuminado
  const core = ctx.createRadialGradient(cx, cy, 1, cx, cy, 22);
  core.addColorStop(0, 'rgba(255,255,255,0.92)');
  core.addColorStop(0.45, 'rgba(255,255,255,0.35)');
  core.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, 96, 96);

  // Líneas cinéticas radiales asimétricas con puntas afiladas
  const rays = 10;
  for (let i = 0; i < rays; i++) {
    const a = (i / rays) * Math.PI * 2 + (i % 2 === 0 ? 0.08 : -0.06);
    const inner = 11 + (i % 3) * 3;
    const outer = 34 + (i % 2) * 10;
    const perp = a + Math.PI / 2;
    const halfW = i % 2 === 0 ? 2.6 : 1.7;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(
      cx + Math.cos(a) * (inner + (outer - inner) * 0.45) + Math.cos(perp) * halfW,
      cy + Math.sin(a) * (inner + (outer - inner) * 0.45) + Math.sin(perp) * halfW
    );
    ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
    ctx.lineTo(
      cx + Math.cos(a) * (inner + (outer - inner) * 0.45) - Math.cos(perp) * halfW,
      cy + Math.sin(a) * (inner + (outer - inner) * 0.45) - Math.sin(perp) * halfW
    );
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fill();
  }
  ctx.restore();
  return Texture.from(canvas);
}

function buildArrowShaftTexture(): Texture {
  const pair = createCanvas(96, 24);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  ctx.save();
  // Emplumado trasero suave
  ctx.fillStyle = 'rgba(235,225,205,0.92)';
  ctx.beginPath();
  ctx.moveTo(6, 12);
  ctx.lineTo(22, 4);
  ctx.lineTo(28, 11);
  ctx.lineTo(6, 12);
  ctx.lineTo(22, 20);
  ctx.lineTo(28, 13);
  ctx.closePath();
  ctx.fill();

  // Astil de madera con brillo suave
  const shaftGrad = ctx.createLinearGradient(10, 10, 76, 14);
  shaftGrad.addColorStop(0, 'rgba(185,140,85,0.95)');
  shaftGrad.addColorStop(0.5, 'rgba(220,175,115,0.98)');
  shaftGrad.addColorStop(1, 'rgba(170,125,75,0.95)');
  ctx.fillStyle = shaftGrad;
  ctx.fillRect(10, 10.5, 64, 3);

  // Punta metálica brillante
  const tipGrad = ctx.createLinearGradient(70, 6, 94, 12);
  tipGrad.addColorStop(0, 'rgba(210,220,235,0.96)');
  tipGrad.addColorStop(0.6, 'rgba(255,255,255,1)');
  tipGrad.addColorStop(1, 'rgba(235,245,255,0.95)');
  ctx.beginPath();
  ctx.moveTo(94, 12);
  ctx.lineTo(72, 6);
  ctx.lineTo(76, 12);
  ctx.lineTo(72, 18);
  ctx.closePath();
  ctx.fillStyle = tipGrad;
  ctx.fill();
  ctx.restore();
  return Texture.from(canvas);
}

function buildMaceHeadTexture(): Texture {
  const pair = createCanvas(64, 96);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  ctx.save();
  // Mango robusto vertical
  const handleGrad = ctx.createLinearGradient(28, 36, 36, 90);
  handleGrad.addColorStop(0, 'rgba(155,112,72,0.96)');
  handleGrad.addColorStop(0.6, 'rgba(120,82,48,0.96)');
  handleGrad.addColorStop(1, 'rgba(88,56,32,0.92)');
  ctx.fillStyle = handleGrad;
  ctx.fillRect(29, 34, 6, 56);

  // Cabeza de mazo/martillo de guerra con brillo metálico y sombras suaves
  ctx.shadowColor = 'rgba(15,15,20,0.65)';
  ctx.shadowBlur = 5;
  const headGrad = ctx.createLinearGradient(10, 12, 54, 42);
  headGrad.addColorStop(0, 'rgba(145,155,170,0.95)');
  headGrad.addColorStop(0.45, 'rgba(235,242,250,0.99)');
  headGrad.addColorStop(0.85, 'rgba(110,120,136,0.96)');
  headGrad.addColorStop(1, 'rgba(75,85,100,0.95)');
  ctx.fillStyle = headGrad;
  ctx.beginPath();
  ctx.moveTo(14, 14);
  ctx.lineTo(50, 14);
  ctx.lineTo(54, 26);
  ctx.lineTo(50, 38);
  ctx.lineTo(14, 38);
  ctx.lineTo(10, 26);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  return Texture.from(canvas);
}

function buildGroundCrackTexture(): Texture {
  const pair = createCanvas(96, 96);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  const cx = 48;
  const cy = 48;
  ctx.save();
  // Cráter de sombra suave en el centro
  const crater = ctx.createRadialGradient(cx, cy, 2, cx, cy, 26);
  crater.addColorStop(0, 'rgba(255,255,255,0.72)');
  crater.addColorStop(0.55, 'rgba(255,255,255,0.28)');
  crater.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = crater;
  ctx.fillRect(0, 0, 96, 96);

  // Grietas irregulares ramificadas
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const branches = [
    [0.2, 38],
    [1.15, 34],
    [2.1, 40],
    [3.05, 35],
    [4.05, 38],
    [5.1, 33]
  ];
  for (const [ang, len] of branches) {
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    const midX = cx + Math.cos(ang + 0.14) * (len * 0.52);
    const midY = cy + Math.sin(ang + 0.14) * (len * 0.52);
    const endX = cx + Math.cos(ang - 0.08) * len;
    const endY = cy + Math.sin(ang - 0.08) * len;
    ctx.lineTo(midX, midY);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    // Ramificación fina secundaria
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(midX, midY);
    ctx.lineTo(midX + Math.cos(ang + 0.65) * 12, midY + Math.sin(ang + 0.65) * 12);
    ctx.stroke();
  }
  ctx.restore();
  return Texture.from(canvas);
}

function buildSwordBladeTexture(): Texture {
  const pair = createCanvas(48, 128);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  ctx.save();

  // Sombra sutil exterior para legibilidad sobre cualquier mapa
  ctx.shadowColor = 'rgba(10,14,22,0.55)';
  ctx.shadowBlur = 3;

  // Hoja metálica apuntando hacia ARRIBA (-Y): punta en y=6, base en y=90
  ctx.beginPath();
  ctx.moveTo(24, 5);
  ctx.lineTo(31, 22);
  ctx.lineTo(29.5, 90);
  ctx.lineTo(18.5, 90);
  ctx.lineTo(17, 22);
  ctx.closePath();

  const bladeGrad = ctx.createLinearGradient(16, 48, 32, 48);
  bladeGrad.addColorStop(0, '#5a6472');
  bladeGrad.addColorStop(0.32, '#8b96a6');
  bladeGrad.addColorStop(0.54, '#eef4fb');
  bladeGrad.addColorStop(0.84, '#b8c4d4');
  bladeGrad.addColorStop(1, '#f8fbff');
  ctx.fillStyle = bladeGrad;
  ctx.fill();

  // Contorno acero oscuro de la hoja
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(20,26,36,0.92)';
  ctx.lineWidth = 1.8;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Filo claro brillante en el borde cortante derecho y arista central
  ctx.beginPath();
  ctx.moveTo(24, 7);
  ctx.lineTo(30.2, 22);
  ctx.lineTo(28.8, 88);
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(24, 14);
  ctx.lineTo(24, 86);
  ctx.strokeStyle = 'rgba(65,75,90,0.6)';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Guarda (cruceta) oscura metálica
  const guardGrad = ctx.createLinearGradient(8, 88, 40, 96);
  guardGrad.addColorStop(0, '#1f2530');
  guardGrad.addColorStop(0.5, '#4b5563');
  guardGrad.addColorStop(1, '#181c24');
  ctx.fillStyle = guardGrad;
  ctx.beginPath();
  ctx.moveTo(8, 89);
  ctx.lineTo(40, 89);
  ctx.lineTo(38, 95);
  ctx.lineTo(10, 95);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(10,12,18,0.92)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Empuñadura oscura envuelta en cuero
  ctx.fillStyle = '#291e1a';
  ctx.fillRect(20.5, 95, 7, 21);
  ctx.strokeStyle = 'rgba(15,10,8,0.92)';
  ctx.lineWidth = 1.3;
  ctx.strokeRect(20.5, 95, 7, 21);

  // Líneas de agarre sutiles
  ctx.strokeStyle = 'rgba(92,70,58,0.65)';
  ctx.lineWidth = 1;
  for (let y = 99; y <= 112; y += 4.5) {
    ctx.beginPath();
    ctx.moveTo(21, y);
    ctx.lineTo(27, y + 1.5);
    ctx.stroke();
  }

  // Pomo oscuro con reflejo metálico
  ctx.beginPath();
  ctx.arc(24, 119, 5.2, 0, Math.PI * 2);
  const pommelGrad = ctx.createRadialGradient(22.5, 117.5, 0.8, 24, 119, 5.2);
  pommelGrad.addColorStop(0, '#64748b');
  pommelGrad.addColorStop(0.65, '#334155');
  pommelGrad.addColorStop(1, '#0f172a');
  ctx.fillStyle = pommelGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(10,12,18,0.92)';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  ctx.restore();
  return Texture.from(canvas);
}

function buildSlashTrailTexture(): Texture {
  const pair = createCanvas(128, 128);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  const cx = 64;
  const cy = 64;
  ctx.save();

  // Media luna fina plateada/blanca que sigue un arco de ~115° centrado en +X (0 rad)
  // Más marcada en la punta delantera (+55°) y ahusada hasta desaparecer en la cola (-60°)
  const startA = -Math.PI * 0.34;
  const endA = Math.PI * 0.31;
  const steps = 40;
  const outerPts: Array<[number, number]> = [];
  const innerPts: Array<[number, number]> = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps; // 0 = cola fina, 1 = punta delantera
    const a = startA + (endA - startA) * t;
    // Perfil de grosor fino en media luna (máx ~8px en t=0.72, 0 en extremos)
    const thickness = Math.sin(Math.pow(t, 0.72) * Math.PI) * 8.5;
    const outerR = 52;
    const innerR = outerR - thickness;
    outerPts.push([cx + Math.cos(a) * outerR, cy + Math.sin(a) * outerR]);
    innerPts.push([cx + Math.cos(a) * innerR, cy + Math.sin(a) * innerR]);
  }

  ctx.beginPath();
  ctx.moveTo(outerPts[0][0], outerPts[0][1]);
  for (let i = 1; i < outerPts.length; i++) {
    ctx.lineTo(outerPts[i][0], outerPts[i][1]);
  }
  for (let i = innerPts.length - 1; i >= 0; i--) {
    ctx.lineTo(innerPts[i][0], innerPts[i][1]);
  }
  ctx.closePath();

  // Degradado a lo largo de la estela: transparente en la cola -> plateado/blanco brillante cerca de la hoja
  const trailGrad = ctx.createLinearGradient(
    cx + Math.cos(startA) * 50,
    cy + Math.sin(startA) * 50,
    cx + Math.cos(endA) * 50,
    cy + Math.sin(endA) * 50
  );
  trailGrad.addColorStop(0, 'rgba(226,232,240,0)');
  trailGrad.addColorStop(0.32, 'rgba(226,232,240,0.42)');
  trailGrad.addColorStop(0.75, 'rgba(248,250,252,0.88)');
  trailGrad.addColorStop(1, 'rgba(255,255,255,0.28)');

  ctx.shadowColor = 'rgba(226,232,240,0.5)';
  ctx.shadowBlur = 4;
  ctx.fillStyle = trailGrad;
  ctx.fill();

  // Hilo central muy fino de brillo plateado
  ctx.shadowBlur = 0;
  ctx.beginPath();
  for (let i = Math.floor(steps * 0.2); i <= steps - 2; i++) {
    const t = i / steps;
    const a = startA + (endA - startA) * t;
    const r = 49.5;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === Math.floor(steps * 0.2)) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.82)';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.stroke();

  ctx.restore();
  return Texture.from(canvas);
}

function buildCutLineTexture(): Texture {
  const pair = createCanvas(96, 20);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  ctx.save();

  // Corte fino y ahusado en los extremos con ligera curvatura orgánica
  ctx.beginPath();
  ctx.moveTo(4, 10.5);
  ctx.quadraticCurveTo(48, 4.5, 92, 9.5);
  ctx.quadraticCurveTo(48, 15.2, 4, 10.5);
  ctx.closePath();

  const grad = ctx.createLinearGradient(4, 10, 92, 10);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.88)');
  grad.addColorStop(0.5, 'rgba(255,255,255,1)');
  grad.addColorStop(0.82, 'rgba(255,255,255,0.88)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');

  ctx.shadowColor = 'rgba(20,0,0,0.45)';
  ctx.shadowBlur = 2.5;
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
  return Texture.from(canvas);
}

function buildFistPunchTexture(): Texture {
  const pair = createCanvas(96, 96);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  ctx.save();

  const outlineColor = '#241610';

  // Sombra suave exterior para legibilidad sobre cualquier mapa
  ctx.shadowColor = 'rgba(15,10,8,0.45)';
  ctx.shadowBlur = 4;

  // Muñeca / antebrazo corto a la izquierda (el puño golpea hacia +X)
  const skinGrad = ctx.createLinearGradient(16, 24, 82, 74);
  skinGrad.addColorStop(0, '#e6be9a');
  skinGrad.addColorStop(0.45, '#d29e78');
  skinGrad.addColorStop(1, '#9f6c4c');

  ctx.fillStyle = skinGrad;
  ctx.strokeStyle = outlineColor;
  ctx.lineWidth = 3.6;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Silueta principal del puño cerrado (muñeca + dorso + nudillos a la derecha)
  ctx.beginPath();
  ctx.moveTo(12, 36);
  ctx.lineTo(30, 33);
  ctx.quadraticCurveTo(42, 22, 60, 22);
  ctx.quadraticCurveTo(78, 22, 82, 34);
  ctx.quadraticCurveTo(86, 48, 82, 62);
  ctx.quadraticCurveTo(78, 74, 58, 74);
  ctx.quadraticCurveTo(41, 74, 30, 64);
  ctx.lineTo(12, 61);
  ctx.quadraticCurveTo(9, 48, 12, 36);
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.stroke();

  // Dedos doblados (4 segmentos claros en la cara frontal del puño)
  const fingers = [
    { y: 24, h: 12.5, xEnd: 81 },
    { y: 36.5, h: 12.5, xEnd: 84 },
    { y: 49, h: 12, xEnd: 82 },
    { y: 61, h: 11.5, xEnd: 77 }
  ];
  for (const f of fingers) {
    const fGrad = ctx.createLinearGradient(52, f.y, f.xEnd, f.y + f.h);
    fGrad.addColorStop(0, '#e3b892');
    fGrad.addColorStop(0.65, '#cb9670');
    fGrad.addColorStop(1, '#9c6848');
    ctx.fillStyle = fGrad;
    ctx.beginPath();
    ctx.roundRect(52, f.y, f.xEnd - 52, f.h, 5.5);
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = outlineColor;
    ctx.stroke();
  }

  // Pulgar doblado cruzando la parte inferior-media del puño
  const thumbGrad = ctx.createLinearGradient(36, 54, 68, 74);
  thumbGrad.addColorStop(0, '#e8c19e');
  thumbGrad.addColorStop(0.65, '#c9936d');
  thumbGrad.addColorStop(1, '#986444');
  ctx.fillStyle = thumbGrad;
  ctx.beginPath();
  ctx.moveTo(35, 62);
  ctx.quadraticCurveTo(44, 52, 64, 55);
  ctx.quadraticCurveTo(72, 57, 70, 65);
  ctx.quadraticCurveTo(68, 73, 52, 73);
  ctx.quadraticCurveTo(40, 72, 35, 62);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 2.8;
  ctx.strokeStyle = outlineColor;
  ctx.stroke();

  // Pequeño reflejo de luz en el dorso para dar volumen
  ctx.fillStyle = 'rgba(255,244,230,0.34)';
  ctx.beginPath();
  ctx.ellipse(42, 36, 10, 5.5, -0.18, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
  return Texture.from(canvas);
}

function buildImpactStarTexture(): Texture {
  const pair = createCanvas(64, 64);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  const cx = 32;
  const cy = 32;
  ctx.save();

  // Estrella irregular blanca de impacto (7 puntas asimétricas nítidas)
  const radii = [29, 10.5, 22, 9.5, 27, 11, 24, 9, 28, 10.5, 21, 9.5, 26, 10];
  ctx.beginPath();
  for (let i = 0; i < radii.length; i++) {
    const a = (i / radii.length) * Math.PI * 2 - Math.PI / 2 + (i % 2 === 0 ? 0.04 : -0.03);
    const r = radii[i];
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();

  // Contorno suave oscuro-gris muy sutil para que la estrella blanca destaque en mapas claros
  ctx.shadowColor = 'rgba(15,23,42,0.45)';
  ctx.shadowBlur = 3.5;
  ctx.strokeStyle = 'rgba(30,41,59,0.52)';
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'miter';
  ctx.stroke();

  ctx.shadowBlur = 0;
  const starGrad = ctx.createRadialGradient(cx, cy, 1, cx, cy, 28);
  starGrad.addColorStop(0, 'rgba(255,255,255,1)');
  starGrad.addColorStop(0.68, 'rgba(248,250,252,0.98)');
  starGrad.addColorStop(1, 'rgba(226,232,240,0.88)');
  ctx.fillStyle = starGrad;
  ctx.fill();

  ctx.restore();
  return Texture.from(canvas);
}

function buildLoveHeartTexture(): Texture {
  const size = 64;
  const res = createCanvas(size, size);
  if (!res) return Texture.WHITE;
  const { canvas, ctx } = res;
  const cx = size / 2;

  ctx.save();
  ctx.beginPath();
  // Corazón clásico con curvas suaves centrado en 64×64
  ctx.moveTo(cx, 54);
  ctx.bezierCurveTo(cx - 26, 38, 6, 22, 14, 12);
  ctx.bezierCurveTo(20, 5, 30, 8, cx, 18);
  ctx.bezierCurveTo(34, 8, 44, 5, 50, 12);
  ctx.bezierCurveTo(58, 22, cx + 26, 38, cx, 54);
  ctx.closePath();

  // Contorno oscuro bien definido para lectura clara sobre cualquier mapa
  ctx.strokeStyle = 'rgba(30, 10, 20, 0.92)';
  ctx.lineWidth = 4.2;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Relleno blanco/claro teñible con PixiJS sprite.tint en rosa/rojo
  const grad = ctx.createRadialGradient(cx - 8, 20, 2, cx, 30, 28);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.65, 'rgba(255,235,244,0.98)');
  grad.addColorStop(1, 'rgba(244,200,220,0.95)');
  ctx.fillStyle = grad;
  ctx.fill();

  // Pequeño brillo especular superior izquierdo
  ctx.beginPath();
  ctx.ellipse(22, 18, 4.5, 2.5, -0.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fill();

  ctx.restore();
  return Texture.from(canvas);
}

export function getDeathParticleTexture(key: DeathParticleTextureKey): Texture {
  const cached = textureCache.get(key);
  if (cached) return cached;

  let tex: Texture;
  switch (key) {
    case 'softGlow':
      tex = buildSoftGlowTexture();
      break;
    case 'bloodDrop':
      tex = buildBloodDropTexture();
      break;
    case 'splinter':
      tex = buildSplinterTexture();
      break;
    case 'ashFlake':
      tex = buildAshFlakeTexture();
      break;
    case 'iceShard':
      tex = buildIceShardTexture();
      break;
    case 'smokePuff':
      tex = buildSmokePuffTexture();
      break;
    case 'sparkStreak':
      tex = buildSparkStreakTexture();
      break;
    case 'acidBlob':
      tex = buildAcidBlobTexture();
      break;
    case 'irregularStain':
      tex = buildIrregularStainTexture();
      break;
    case 'sleepZ':
      tex = buildSleepZTexture();
      break;
    case 'stunStar':
      tex = buildStunStarTexture();
      break;
    case 'loveHeart':
      tex = buildLoveHeartTexture();
      break;
    case 'poisonBubble':
      tex = buildPoisonBubbleTexture();
      break;
    case 'frostCrystal':
      tex = buildFrostCrystalTexture();
      break;
    case 'frostRim':
      tex = buildFrostRimTexture();
      break;
    case 'flameTongue':
      tex = buildFlameTongueTexture();
      break;
    case 'slashArc':
      tex = buildSlashArcTexture();
      break;
    case 'impactLines':
      tex = buildImpactLinesTexture();
      break;
    case 'arrowShaft':
      tex = buildArrowShaftTexture();
      break;
    case 'maceHead':
      tex = buildMaceHeadTexture();
      break;
    case 'groundCrack':
      tex = buildGroundCrackTexture();
      break;
    case 'swordBlade':
      tex = buildSwordBladeTexture();
      break;
    case 'slashTrail':
      tex = buildSlashTrailTexture();
      break;
    case 'cutLine':
      tex = buildCutLineTexture();
      break;
    case 'fistPunch':
      tex = buildFistPunchTexture();
      break;
    case 'impactStar':
      tex = buildImpactStarTexture();
      break;
  }

  textureCache.set(key, tex);
  return tex;
}
