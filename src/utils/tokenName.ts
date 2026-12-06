const MEDIA_EXT_RE = /\.(png|jpe?g|webp|gif|svg|bmp|avif|ico|tiff?|mp4|webm|mov|uvtt|dd2vtt|df2vtt)$/i;

const TRAILING_NOISE_SUFFIXES: RegExp[] = [
  /[\s_-]*removebg[\s_-]*preview$/i,
  /[\s_-]*removebg$/i,
  /[\s_-]*no[\s_-]*bg$/i,
  /[\s_-]*bg[\s_-]*removed$/i,
  /[\s_-]*transparent$/i,
  /[\s_-]*cutout$/i,
  /[\s_-]*preview$/i
];

const WHATSAPP_AND_CAPTURE_PATTERNS: RegExp[] = [
  // WhatsApp en inglés y español (con fecha/hora/hash opcionales)
  /(?<![A-Za-z0-9])WhatsApp[\s_-]+(?:Image|Video)(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9])(?:Imagen|V[ií]deo)[\s_-]+de[\s_-]+WhatsApp(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9])(?:IMG|VID|PTT|AUD)[-_]\d{8}[-_]WA\d+(?![A-Za-z0-9])/gi,
  // Capturas de pantalla
  /(?<![A-Za-z0-9])Captura[\s_-]+de[\s_-]+pantalla(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9])Screen[\s_-]*Shot(?![A-Za-z0-9])/gi,
  // Cámaras de móviles / DSLR: IMG_1234, PXL_20260412_183045123.PORTRAIT, DSC01234, MVIMG_...
  /(?<![A-Za-z0-9])(?:IMG|PXL|DSC[NF]?|DCIM|MVIMG|VID|MOV|MVI|PHOTO|SAM|CAM)[-_]?\d+(?:[-_.]\d+)*(?:\.(?:PORTRAIT|MP|RAW|NIGHT|BURST\d*|COVER|HDR))?(?![A-Za-z0-9])/gi
];

const DATE_AND_TIME_PATTERNS: RegExp[] = [
  // Horas con conector ("at 18.30.45", "at 6.30.45 PM", "a las 18.30.45")
  /(?<![A-Za-z0-9])(?:at|a[\s_-]+las)[\s_-]+\d{1,2}[.:_-]\d{2}(?:[.:_-]\d{2})?(?:[\s_-]*(?:AM|PM|a\.?\s*m\.?|p\.?\s*m\.?))?(?![A-Za-z0-9])/gi,
  // Fechas YYYY-MM-DD / YYYY_MM_DD / YYYY.MM.DD y DD-MM-YYYY
  /(?<![A-Za-z0-9])(?:19|20)\d{2}[-_./]\d{1,2}[-_./]\d{1,2}(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9])\d{1,2}[-_./]\d{1,2}[-_./](?:19|20)\d{2}(?![A-Za-z0-9])/g,
  // Fechas compactas YYYYMMDD con hora opcional YYYYMMDD_HHMMSS(mmm)
  /(?<![A-Za-z0-9])(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:[-_T]?\d{6,9})?(?![A-Za-z0-9])/g,
  // Horas sueltas (18.30.45, 18:30:45, 6.30.45 PM, 18:30, 18-30-45)
  /(?<![A-Za-z0-9])\d{1,2}[.:]\d{2}[.:]\d{2}(?:[\s_-]*(?:AM|PM))?(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9])\d{1,2}:\d{2}(?:[\s_-]*(?:AM|PM))?(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9])(?:[01]\d|2[0-3])[-_][0-5]\d[-_][0-5]\d(?![A-Za-z0-9])/g
];

const ONLY_COPY_RE = /^(\(copia\)(?:\s*\(copia\))*)$/i;

/**
 * Limpia el nombre de un token nuevo procedente de un archivo o asset:
 * - Quita extensiones de imagen/vídeo (.png, .webp, .jpg, etc.).
 * - Quita sufijos habituales de recorte de fondo (como "-removebg-preview").
 * - Quita patrones de WhatsApp, cámaras ("IMG_1234", "PXL_…"), capturas, fechas y horas.
 * - Reemplaza guiones y guiones bajos por espacios y compacta espacios sobrantes.
 * - Si no queda nada útil, devuelve "Token".
 */
export function cleanTokenName(rawName: string): string {
  if (!rawName || typeof rawName !== 'string') return 'Token';

  let name = rawName.trim();

  // Quitar extensiones de archivo al final (soporta dobles extensiones tipo .png.webp)
  let prev = '';
  while (name !== prev) {
    prev = name;
    name = name.replace(MEDIA_EXT_RE, '').trim();
  }

  // Quitar sufijos tipo "-removebg-preview", "_removebg", "-preview", etc.
  // (también si llevan un contador de copia al final tipo " (1)" tras el sufijo)
  prev = '';
  while (name !== prev) {
    prev = name;
    // Separar un posible sufijo numérico de copia "(1)" temporalmente para detectar "-removebg-preview (1)"
    const copyMatch = name.match(/(\s*\(\d+\))$/);
    const baseWithoutCopy = copyMatch ? name.slice(0, -copyMatch[0].length) : name;
    let stripped = baseWithoutCopy;
    for (const suffixRe of TRAILING_NOISE_SUFFIXES) {
      stripped = stripped.replace(suffixRe, '');
    }
    if (stripped !== baseWithoutCopy) {
      name = stripped.trim();
    } else {
      for (const suffixRe of TRAILING_NOISE_SUFFIXES) {
        name = name.replace(suffixRe, '');
      }
      name = name.trim();
    }
  }

  // Quitar nombres automáticos de WhatsApp, cámaras y capturas
  let strippedAutoNoise = false;
  for (const pat of WHATSAPP_AND_CAPTURE_PATTERNS) {
    const next = name.replace(pat, ' ');
    if (next !== name) {
      strippedAutoNoise = true;
      name = next;
    }
  }

  // Quitar fechas y horas
  for (const pat of DATE_AND_TIME_PATTERNS) {
    const next = name.replace(pat, ' ');
    if (next !== name) {
      strippedAutoNoise = true;
      name = next;
    }
  }

  // Si se limpió ruido de WhatsApp/cámara, quitar también hashes hexadecimales de 8 chars y conectores/AM/PM sueltos
  if (strippedAutoNoise) {
    name = name
      .replace(/(?:^|[\s_-])[0-9a-f]{8}(?=$|[\s_-])/gi, ' ')
      .replace(/\b(?:at|a\s+las|AM|PM|WA\d+)\b/gi, ' ')
      .replace(/\(\s*\d+\s*\)/g, ' ');
  }

  // Reemplazar guiones y guiones bajos por espacios, quitar puntuación huérfana y compactar espacios
  name = name
    .replace(/[-_]+/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,;:!?()]+|[\s.,;:!?]+$/g, '')
    .trim();

  // Si no queda ninguna letra (solo números, símbolos o vacío), no hay nombre útil -> "Token"
  if (!name || !/\p{L}/u.test(name)) {
    return 'Token';
  }

  return name;
}

/**
 * Devuelve el nombre visible para una tarjeta o fila de capa:
 * 1. `entityName` si no está vacío ni es únicamente "(copia)".
 * 2. Si está vacío o es solo "(copia)", usa `cleanTokenName(assetName)` (añadiendo " (copia)" si era solo "(copia)").
 * 3. En último caso, `fallback` ("Token sin nombre" por defecto, más " (copia)" si era solo "(copia)").
 */
export function resolveTokenDisplayName(
  entityName?: string | null,
  assetName?: string | null,
  fallback = 'Token sin nombre'
): string {
  const trimmed = typeof entityName === 'string' ? entityName.trim() : '';
  const copyOnlyMatch = trimmed ? trimmed.match(ONLY_COPY_RE) : null;

  if (trimmed.length > 0 && !copyOnlyMatch) {
    return trimmed;
  }

  const copySuffix = copyOnlyMatch ? ` ${copyOnlyMatch[1]}` : '';

  if (typeof assetName === 'string' && assetName.trim().length > 0) {
    const cleaned = cleanTokenName(assetName);
    if (cleaned && cleaned.trim().length > 0 && cleaned !== 'Token') {
      return `${cleaned}${copySuffix}`;
    }
    if (cleaned === 'Token' && /\btoken\b/i.test(assetName)) {
      return `Token${copySuffix}`;
    }
  }

  return `${fallback}${copySuffix}`;
}
