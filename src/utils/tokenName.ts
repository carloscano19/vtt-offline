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

/**
 * Limpia el nombre de un token nuevo procedente de un archivo o asset:
 * - Quita extensiones de imagen/vídeo (.png, .webp, .jpg, etc.).
 * - Quita sufijos habituales de recorte de fondo (como "-removebg-preview").
 * - Reemplaza guiones y guiones bajos por espacios y compacta espacios sobrantes.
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

  // Reemplazar guiones y guiones bajos por espacios y normalizar espacios repetidos
  name = name.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();

  return name || 'Token';
}

/**
 * Devuelve el nombre visible para una tarjeta de token:
 * 1. `entityName` si no está vacío.
 * 2. Si está vacío, `cleanTokenName(assetName)` si hay nombre de asset.
 * 3. En último caso, "Token sin nombre".
 */
export function resolveTokenDisplayName(
  entityName?: string | null,
  assetName?: string | null
): string {
  if (typeof entityName === 'string' && entityName.trim().length > 0) {
    return entityName.trim();
  }
  if (typeof assetName === 'string' && assetName.trim().length > 0) {
    const cleaned = cleanTokenName(assetName);
    if (cleaned && cleaned.trim().length > 0 && cleaned !== 'Token') {
      return cleaned;
    }
    if (cleaned === 'Token' && /\btoken\b/i.test(assetName)) {
      return 'Token';
    }
  }
  return 'Token sin nombre';
}
