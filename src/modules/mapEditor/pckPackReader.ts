/**
 * pckPackReader.ts — Lector puro y bajo demanda de archivos `.dungeondraft_pack` (formato Godot PCK v1 y v2).
 *
 * - Solo lee la cabecera y la tabla de archivos mediante `Blob.slice(...)` (nunca carga el pack entero en RAM).
 * - Extrae cada imagen, `pack.json` o `data/*.dungeondraft_tags` bajo demanda con `File.slice(offset, offset + size)`.
 * - 100 % local, sin dependencias externas ni red/Supabase.
 */

export const GODOT_PCK_MAGIC = 0x43504447; // "GDPC" en little-endian
export const PCK_VIRTUAL_PATH_SEP = '!';

export interface PckFileEntry {
  /** Ruta cruda almacenada en el PCK (p. ej. `res://packs/fa/textures/objects/rock.webp`). */
  rawPath: string;
  /** Ruta normalizada lista para clasificar (`textures/objects/rock.webp`, `data/default.dungeondraft_tags`, `pack.json`). */
  normalizedPath: string;
  /** Desplazamiento absoluto en bytes dentro del archivo `.dungeondraft_pack`. */
  offset: number;
  /** Tamaño exacto del archivo incrustado en bytes. */
  size: number;
}

export interface ParsedGodotPckIndex {
  formatVersion: number;
  godotVersion: [number, number, number];
  entries: PckFileEntry[];
  byNormalizedPath: Map<string, PckFileEntry>;
}

export interface BlobSliceLike {
  readonly size: number;
  slice(start?: number, end?: number, contentType?: string): Blob;
}

export function isDungeondraftPackFileName(fileName: string): boolean {
  return fileName.toLowerCase().endsWith('.dungeondraft_pack');
}

export function makePckVirtualPath(pckRelativePath: string, internalNormalizedPath: string): string {
  const cleanPck = pckRelativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const cleanInner = internalNormalizedPath.replace(/\\/g, '/').replace(/^\/+/, '');
  return `${cleanPck}${PCK_VIRTUAL_PATH_SEP}${cleanInner}`;
}

export function parsePckVirtualPath(
  relativePath: string
): { pckRelativePath: string; internalPath: string } | null {
  const idx = relativePath.indexOf(PCK_VIRTUAL_PATH_SEP);
  if (idx <= 0) return null;
  const pckRelativePath = relativePath.slice(0, idx);
  const internalPath = relativePath.slice(idx + 1);
  if (!isDungeondraftPackFileName(pckRelativePath) || !internalPath) return null;
  return { pckRelativePath, internalPath };
}

export function isPckVirtualPath(relativePath: string): boolean {
  return parsePckVirtualPath(relativePath) !== null;
}

/**
 * Normaliza rutas internas de un PCK de Dungeondraft:
 * - Quita `res://`, `./`, `/` iniciales y convierte `\` en `/`.
 * - Quita el prefijo `packs/<id>/` habitual en `.dungeondraft_pack` para que queden rutas
 *   idénticas a las de un pack desempaquetado (`textures/...`, `data/...`, `pack.json`).
 */
export function normalizePckInternalPath(rawPath: string): string {
  let clean = rawPath.replace(/\0+$/g, '').trim().replace(/\\/g, '/');
  clean = clean.replace(/^res:\/\//i, '');
  clean = clean.replace(/^\.\/+/, '').replace(/^\/+/, '');
  // En los packs de Dungeondraft los archivos suelen ir bajo `packs/<pack_id>/textures/...`
  const packsMatch = /^packs\/[^/]+\/(.+)$/i.exec(clean);
  if (packsMatch && packsMatch[1]) {
    clean = packsMatch[1];
  }
  return clean;
}

export function inferMimeTypeFromPath(pathStr: string): string {
  const lower = pathStr.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.json') || lower.endsWith('.dungeondraft_tags')) return 'application/json';
  return 'application/octet-stream';
}

export function parsePackJsonName(jsonText: string): string | null {
  try {
    const parsed = JSON.parse(jsonText);
    if (parsed && typeof parsed === 'object' && typeof parsed.name === 'string') {
      const trimmed = parsed.name.trim();
      if (trimmed) return trimmed;
    }
  } catch {
    // ignore malformed pack.json
  }
  return null;
}

export function cleanPackNameFromFileName(fileName: string): string {
  return fileName
    .replace(/\.dungeondraft_pack$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function readUint64LE(view: DataView, byteOffset: number): number {
  const lo = view.getUint32(byteOffset, true);
  const hi = view.getUint32(byteOffset + 4, true);
  return lo + hi * 4294967296;
}

function writeUint64LE(view: DataView, byteOffset: number, value: number): void {
  const hi = Math.floor(value / 4294967296);
  const lo = value - hi * 4294967296;
  view.setUint32(byteOffset, lo >>> 0, true);
  view.setUint32(byteOffset + 4, hi >>> 0, true);
}

async function readBlobSliceBuffer(
  blob: BlobSliceLike,
  start: number,
  end: number
): Promise<ArrayBuffer> {
  const clampedStart = Math.max(0, Math.min(blob.size, start));
  const clampedEnd = Math.max(clampedStart, Math.min(blob.size, end));
  const sliced = blob.slice(clampedStart, clampedEnd);
  if (typeof sliced.arrayBuffer === 'function') {
    return sliced.arrayBuffer();
  }
  return new Response(sliced).arrayBuffer();
}

/**
 * Parsea únicamente la cabecera y el índice de archivos de un `.dungeondraft_pack` (Godot PCK v1 o v2)
 * usando lecturas parciales `blob.slice(...)` sin cargar las imágenes en memoria.
 */
export async function parseGodotPckFromBlob(
  blob: BlobSliceLike
): Promise<ParsedGodotPckIndex | null> {
  if (!blob || blob.size < 88) return null;

  const headerBuf = await readBlobSliceBuffer(blob, 0, Math.min(blob.size, 128));
  if (headerBuf.byteLength < 88) return null;
  const hView = new DataView(headerBuf);

  const magic = hView.getUint32(0, true);
  if (magic !== GODOT_PCK_MAGIC) return null;

  const formatVersion = hView.getUint32(4, true);
  const godotMajor = hView.getUint32(8, true);
  const godotMinor = hView.getUint32(12, true);
  const godotPatch = hView.getUint32(16, true);

  let fileBaseOffset = 0;
  let fileCount = 0;
  let tableStart = 88;
  const isV2 = formatVersion >= 2;

  if (isV2) {
    if (headerBuf.byteLength < 100) return null;
    // offset 20: flags (u32), offset 24: fileBaseOffset (u64), offset 32..95: 16 reserved u32, offset 96: fileCount
    fileBaseOffset = readUint64LE(hView, 24);
    fileCount = hView.getUint32(96, true);
    tableStart = 100;
  } else {
    // v1: offset 20..83: 16 reserved u32, offset 84: fileCount
    fileCount = hView.getUint32(84, true);
    tableStart = 88;
  }

  // Cota de seguridad ante cabeceras corruptas
  if (fileCount > 500_000) return null;

  const entries: PckFileEntry[] = [];
  const byNormalizedPath = new Map<string, PckFileEntry>();
  if (fileCount === 0) {
    return {
      formatVersion,
      godotVersion: [godotMajor, godotMinor, godotPatch],
      entries,
      byNormalizedPath
    };
  }

  const decoder = new TextDecoder('utf-8');
  const entryMetaBytes = isV2 ? 36 : 32; // offset(8) + size(8) + md5(16) + [flags(4) en v2]

  // Leemos la tabla en bloques progresivos (p. ej. 256 KB por bloque) para soportar packs gigantes sin copiar el fichero entero
  const CHUNK_SIZE = 262_144;
  let fileCursor = tableStart;
  let chunkBase = tableStart;
  let chunkBytes = new Uint8Array(
    await readBlobSliceBuffer(blob, chunkBase, Math.min(blob.size, chunkBase + CHUNK_SIZE))
  );
  let chunkView = new DataView(chunkBytes.buffer, chunkBytes.byteOffset, chunkBytes.byteLength);

  const ensureBytes = async (needed: number): Promise<boolean> => {
    const localOffset = fileCursor - chunkBase;
    if (localOffset + needed <= chunkBytes.byteLength) return true;
    if (fileCursor + needed > blob.size) return false;
    chunkBase = fileCursor;
    const readLen = Math.max(CHUNK_SIZE, needed + 1024);
    chunkBytes = new Uint8Array(
      await readBlobSliceBuffer(blob, chunkBase, Math.min(blob.size, chunkBase + readLen))
    );
    chunkView = new DataView(chunkBytes.buffer, chunkBytes.byteOffset, chunkBytes.byteLength);
    return chunkBytes.byteLength >= needed;
  };

  for (let i = 0; i < fileCount; i++) {
    if (!(await ensureBytes(4))) break;
    const pathLen = chunkView.getUint32(fileCursor - chunkBase, true);
    if (pathLen > 4096) break;
    fileCursor += 4;

    if (!(await ensureBytes(pathLen + entryMetaBytes))) break;
    const localPos = fileCursor - chunkBase;
    const rawPathBytes = chunkBytes.subarray(localPos, localPos + pathLen);
    const rawPath = decoder.decode(rawPathBytes).replace(/\0+$/g, '');
    const metaPos = localPos + pathLen;
    const relOffset = readUint64LE(chunkView, metaPos);
    const size = readUint64LE(chunkView, metaPos + 8);
    fileCursor += pathLen + entryMetaBytes;

    const absOffset = isV2 ? fileBaseOffset + relOffset : relOffset;
    if (absOffset < 0 || size < 0 || absOffset + size > blob.size) {
      continue;
    }

    const normalizedPath = normalizePckInternalPath(rawPath);
    if (!normalizedPath) continue;

    const entry: PckFileEntry = {
      rawPath,
      normalizedPath,
      offset: absOffset,
      size
    };
    entries.push(entry);
    byNormalizedPath.set(normalizedPath, entry);
  }

  return {
    formatVersion,
    godotVersion: [godotMajor, godotMinor, godotPatch],
    entries,
    byNormalizedPath
  };
}

/**
 * Extrae una entrada concreta de un `.dungeondraft_pack` bajo demanda usando `File.slice`.
 */
export function readPckEntryAsBlob(pckBlob: BlobSliceLike, entry: PckFileEntry): Blob {
  const mime = inferMimeTypeFromPath(entry.normalizedPath);
  return pckBlob.slice(entry.offset, entry.offset + entry.size, mime);
}

export async function readPckEntryAsText(pckBlob: BlobSliceLike, entry: PckFileEntry): Promise<string> {
  const slice = readPckEntryAsBlob(pckBlob, entry);
  if (typeof slice.text === 'function') {
    return slice.text();
  }
  const buf = await new Response(slice).arrayBuffer();
  return new TextDecoder('utf-8').decode(buf);
}

// Caché LRU en memoria de índices PCK ya parseados (clave = folderId::pckPath::size::lastModified)
const MAX_CACHED_PCK_INDEXES = 24;
const pckIndexCache = new Map<string, ParsedGodotPckIndex>();

export async function getOrParseCachedPckIndex(
  cacheKey: string,
  pckBlob: BlobSliceLike
): Promise<ParsedGodotPckIndex | null> {
  const hit = pckIndexCache.get(cacheKey);
  if (hit) {
    pckIndexCache.delete(cacheKey);
    pckIndexCache.set(cacheKey, hit);
    return hit;
  }
  const parsed = await parseGodotPckFromBlob(pckBlob);
  if (!parsed) return null;
  pckIndexCache.set(cacheKey, parsed);
  while (pckIndexCache.size > MAX_CACHED_PCK_INDEXES) {
    const oldest = pckIndexCache.keys().next().value;
    if (!oldest) break;
    pckIndexCache.delete(oldest);
  }
  return parsed;
}

export function clearPckIndexCache(folderId?: string): void {
  if (!folderId) {
    pckIndexCache.clear();
    return;
  }
  const prefix = `${folderId}::`;
  for (const key of Array.from(pckIndexCache.keys())) {
    if (key.startsWith(prefix)) pckIndexCache.delete(key);
  }
}

/**
 * Construye un buffer binario Godot PCK válido (v1 o v2) en memoria.
 * Útil para pruebas deterministas sin depender de packs externos.
 */
export function buildSyntheticGodotPck(
  files: ReadonlyArray<{ path: string; data: Uint8Array }>,
  version: 1 | 2 = 1
): Uint8Array {
  const encoder = new TextEncoder();
  const isV2 = version >= 2;
  const headerSize = isV2 ? 100 : 88;
  const metaSize = isV2 ? 36 : 32;

  const encodedFiles = files.map((f) => {
    const raw = encoder.encode(f.path);
    // Godot alinea pathLen a múltiplos de 4 con relleno nulo
    const paddedLen = Math.ceil((raw.byteLength + 1) / 4) * 4;
    const pathBuf = new Uint8Array(paddedLen);
    pathBuf.set(raw);
    return { pathBuf, data: f.data };
  });

  let tableSize = 0;
  for (const ef of encodedFiles) {
    tableSize += 4 + ef.pathBuf.byteLength + metaSize;
  }

  // Alinear inicio de datos a 16 bytes
  const dataStart = Math.ceil((headerSize + tableSize) / 16) * 16;
  let totalDataSize = 0;
  for (const ef of encodedFiles) {
    totalDataSize += ef.data.byteLength;
  }

  const out = new Uint8Array(dataStart + totalDataSize);
  const view = new DataView(out.buffer);

  view.setUint32(0, GODOT_PCK_MAGIC, true);
  view.setUint32(4, version, true);
  view.setUint32(8, isV2 ? 4 : 3, true);
  view.setUint32(12, isV2 ? 2 : 5, true);
  view.setUint32(16, 0, true);

  if (isV2) {
    view.setUint32(20, 0, true); // flags
    writeUint64LE(view, 24, dataStart); // fileBaseOffset
    view.setUint32(96, encodedFiles.length, true);
  } else {
    view.setUint32(84, encodedFiles.length, true);
  }

  let tableCursor = headerSize;
  let dataCursor = dataStart;

  for (const ef of encodedFiles) {
    view.setUint32(tableCursor, ef.pathBuf.byteLength, true);
    tableCursor += 4;
    out.set(ef.pathBuf, tableCursor);
    tableCursor += ef.pathBuf.byteLength;

    const storedOffset = isV2 ? dataCursor - dataStart : dataCursor;
    writeUint64LE(view, tableCursor, storedOffset);
    writeUint64LE(view, tableCursor + 8, ef.data.byteLength);
    // 16 bytes md5 quedan en cero
    tableCursor += metaSize;

    out.set(ef.data, dataCursor);
    dataCursor += ef.data.byteLength;
  }

  return out;
}
