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
  | 'poisonBubble'
  | 'frostCrystal';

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
    { x: 30, y: 31, r: 21, a: 0.44 },
    { x: 22, y: 27, r: 16, a: 0.34 },
    { x: 40, y: 28, r: 17, a: 0.34 },
    { x: 26, y: 39, r: 16, a: 0.3 },
    { x: 38, y: 38, r: 15, a: 0.28 },
    { x: 31, y: 21, r: 14, a: 0.28 }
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
  const pair = createCanvas(48, 48);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  ctx.save();
  ctx.shadowColor = 'rgba(255,255,255,0.65)';
  ctx.shadowBlur = 6;
  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  ctx.font = 'bold 30px ui-sans-serif, system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Z', 24, 25);
  ctx.restore();
  return Texture.from(canvas);
}

function buildStunStarTexture(): Texture {
  const pair = createCanvas(48, 48);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  const cx = 24;
  const cy = 24;

  // Halo suave de fondo sin borde duro
  const halo = ctx.createRadialGradient(cx, cy, 1, cx, cy, 20);
  halo.addColorStop(0, 'rgba(255,255,255,0.65)');
  halo.addColorStop(0.55, 'rgba(255,255,255,0.18)');
  halo.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 48, 48);

  // Estrella de 5 puntas ligeramente redondeada
  ctx.beginPath();
  const spikes = 5;
  const outerR = 14;
  const innerR = 6;
  for (let i = 0; i < spikes * 2; i++) {
    const rad = i % 2 === 0 ? outerR : innerR;
    const ang = (i * Math.PI) / spikes - Math.PI / 2;
    const x = cx + Math.cos(ang) * rad;
    const y = cy + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  ctx.fill();
  return Texture.from(canvas);
}

function buildPoisonBubbleTexture(): Texture {
  const pair = createCanvas(48, 48);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  const cx = 24;
  const cy = 24;

  // Burbuja translúcida con borde suave difuminado (sin línea geométrica dura)
  const grad = ctx.createRadialGradient(cx - 3, cy - 3, 2, cx, cy, 18);
  grad.addColorStop(0, 'rgba(255,255,255,0.22)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.34)');
  grad.addColorStop(0.8, 'rgba(255,255,255,0.82)');
  grad.addColorStop(0.94, 'rgba(255,255,255,0.3)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, 18, 0, Math.PI * 2);
  ctx.fill();

  // Reflejo especular suave en esquina superior izquierda
  const spec = ctx.createRadialGradient(18, 17, 0.5, 18, 17, 5);
  spec.addColorStop(0, 'rgba(255,255,255,0.95)');
  spec.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = spec;
  ctx.beginPath();
  ctx.arc(18, 17, 5, 0, Math.PI * 2);
  ctx.fill();

  return Texture.from(canvas);
}

function buildFrostCrystalTexture(): Texture {
  const pair = createCanvas(48, 48);
  if (!pair) return Texture.WHITE;
  const { canvas, ctx } = pair;
  const cx = 24;
  const cy = 24;

  // Resplandor central helado suave
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, 18);
  glow.addColorStop(0, 'rgba(255,255,255,0.85)');
  glow.addColorStop(0.45, 'rgba(255,255,255,0.28)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 48, 48);

  // 6 puntas cristalinas finas con pequeñas ramificaciones
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const len = 15;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
    ctx.stroke();

    const midX = cx + Math.cos(a) * 9;
    const midY = cy + Math.sin(a) * 9;
    ctx.lineWidth = 1.2;
    for (const side of [-0.65, 0.65]) {
      ctx.beginPath();
      ctx.moveTo(midX, midY);
      ctx.lineTo(midX + Math.cos(a + side) * 4.5, midY + Math.sin(a + side) * 4.5);
      ctx.stroke();
    }
  }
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
    case 'poisonBubble':
      tex = buildPoisonBubbleTexture();
      break;
    case 'frostCrystal':
      tex = buildFrostCrystalTexture();
      break;
  }

  textureCache.set(key, tex);
  return tex;
}
