/**
 * assetContentHash.ts — Cálculo determinista de SHA-256 sobre Blobs y helpers de deduplicación
 * para evitar duplicados de mapas, tejados e imágenes tanto en local (Dexie) como en Supabase.
 *
 * El hash se persiste en `asset.contentHash` (local) y como tag interno `__sha256:<hex>` en
 * `asset.tags`, compatible al 100 % con `library_assets.tags text[]` sin migración SQL.
 */

import type { MapData } from '../../types/entity';

export const ASSET_CONTENT_HASH_TAG_PREFIX = '__sha256:';
export const MAP_GEOMETRY_HASH_TAG_PREFIX = '__mapgeo:';

export function makeContentHashTag(hash: string): string {
  return `${ASSET_CONTENT_HASH_TAG_PREFIX}${hash.toLowerCase()}`;
}

export function extractContentHashFromTags(tags?: readonly string[] | null): string | null {
  if (!Array.isArray(tags)) return null;
  for (const tag of tags) {
    if (typeof tag === 'string' && tag.startsWith(ASSET_CONTENT_HASH_TAG_PREFIX)) {
      const hex = tag.slice(ASSET_CONTENT_HASH_TAG_PREFIX.length).trim().toLowerCase();
      if (hex.length >= 16) return hex;
    }
  }
  return null;
}

export function withContentHashTag(
  tags: readonly string[] | undefined | null,
  hash: string
): string[] {
  const cleanTag = makeContentHashTag(hash);
  const filtered = Array.isArray(tags)
    ? tags.filter((t) => !t.startsWith(ASSET_CONTENT_HASH_TAG_PREFIX))
    : [];
  return [...filtered, cleanTag];
}

export function makeMapGeometryTag(geoHash: string): string {
  return `${MAP_GEOMETRY_HASH_TAG_PREFIX}${geoHash.toLowerCase()}`;
}

export function extractMapGeometryHashFromTags(tags?: readonly string[] | null): string | null {
  if (!Array.isArray(tags)) return null;
  for (const tag of tags) {
    if (typeof tag === 'string' && tag.startsWith(MAP_GEOMETRY_HASH_TAG_PREFIX)) {
      const hex = tag.slice(MAP_GEOMETRY_HASH_TAG_PREFIX.length).trim().toLowerCase();
      if (hex.length >= 8) return hex;
    }
  }
  return null;
}

export function withMapGeometryTag(
  tags: readonly string[] | undefined | null,
  geoHash: string | null | undefined
): string[] {
  const filtered = Array.isArray(tags)
    ? tags.filter((t) => !t.startsWith(MAP_GEOMETRY_HASH_TAG_PREFIX))
    : [];
  if (!geoHash) return filtered;
  return [...filtered, makeMapGeometryTag(geoHash)];
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

// Implementación pura de SHA-256 (FIPS 180-4) como respaldo cuando `crypto.subtle` no está disponible
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function sha256Fallback(data: Uint8Array): Uint8Array {
  const len = data.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

async function readBlobAsUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    const buf = await blob.arrayBuffer();
    return new Uint8Array(buf);
  }
  if (typeof Response !== 'undefined') {
    const buf = await new Response(blob).arrayBuffer();
    return new Uint8Array(buf);
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        resolve(new Uint8Array(0));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('No se pudo leer el blob'));
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * Calcula el hash SHA-256 (64 caracteres hex en minúsculas) del contenido binario de un Blob.
 */
export async function computeBlobSha256(blob: Blob): Promise<string> {
  const bytes = await readBlobAsUint8Array(blob);
  try {
    const subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : undefined;
    if (subtle && typeof subtle.digest === 'function') {
      // Copiar a un ArrayBuffer estándar para compatibilidad estricta con BufferSource
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const digest = await subtle.digest('SHA-256', copy.buffer);
      return bytesToHex(new Uint8Array(digest));
    }
  } catch {
    // Fallback JS puro
  }
  return bytesToHex(sha256Fallback(bytes));
}

function buildMapDataDedupSignature(mapData?: MapData): string {
  if (!mapData) return '';
  const wallsSig = (mapData.walls || [])
    .map(
      (w) =>
        `${Math.round(w.p1.x)},${Math.round(w.p1.y)}:${Math.round(w.p2.x)},${Math.round(w.p2.y)}:${w.kind ?? 'wall'}`
    )
    .join(';');
  const portalsSig = (mapData.portals || [])
    .map(
      (p) =>
        `${Math.round(p.position.x)},${Math.round(p.position.y)}:${p.closed ? 1 : 0}`
    )
    .join(';');
  const lightsSig = (mapData.lights || [])
    .map((l) => `${Math.round(l.position.x)},${Math.round(l.position.y)}:${l.range}:${l.color}`)
    .join(';');
  const roofsSig = (mapData.roofs || [])
    .map((r) => {
      const pts = (r.contour || []).map((pt) => `${Math.round(pt.x)},${Math.round(pt.y)}`).join(',');
      return `${r.name || ''}[${pts}]`;
    })
    .join(';');
  return `${mapData.pixelsPerGrid}|${mapData.gridWidth}x${mapData.gridHeight}|w:${wallsSig}|p:${portalsSig}|l:${lightsSig}|r:${roofsSig}`;
}

/**
 * Calcula un hash determinista corto (16 hex) de la geometría de un `MapData`
 * (paredes, portales, luces, tejados, rejilla) para persistirlo en `tags` como `__mapgeo:<hex>`
 * y poder comparar mapas equivalentes en Supabase sin migración SQL.
 */
export function computeMapDataDedupHash(mapData?: MapData): string | null {
  if (!mapData) return null;
  const sig = buildMapDataDedupSignature(mapData);
  const bytes = new TextEncoder().encode(sig);
  return bytesToHex(sha256Fallback(bytes)).slice(0, 16);
}

/**
 * Comprueba si dos `MapData` son estructuralmente equivalentes para deduplicar mapas idénticos
 * sin colisionar mapas que comparten la misma imagen base pero tienen paredes/tejados distintos.
 */
export function areMapDataEquivalentForDedup(a?: MapData, b?: MapData): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return buildMapDataDedupSignature(a) === buildMapDataDedupSignature(b);
}

/**
 * Compara la equivalencia geométrica de dos mapas usando `mapData` si está presente y,
 * en su ausencia (p. ej. registros de `vtt.library_assets` o assets restaurados de la nube),
 * el tag interno `__mapgeo:<hex>`.
 */
export function areMapGeometriesEquivalentForDedup(
  aMapData?: MapData,
  aTags?: readonly string[] | null,
  bMapData?: MapData,
  bTags?: readonly string[] | null
): boolean {
  if (aMapData && bMapData) {
    return areMapDataEquivalentForDedup(aMapData, bMapData);
  }
  const hashA = aMapData ? computeMapDataDedupHash(aMapData) : extractMapGeometryHashFromTags(aTags);
  const hashB = bMapData ? computeMapDataDedupHash(bMapData) : extractMapGeometryHashFromTags(bTags);
  if (!hashA && !hashB) return true;
  if (!hashA || !hashB) return false;
  return hashA === hashB;
}

/**
 * Comprueba si las dimensiones de dos assets son compatibles para deduplicación
 * (si ambos tienen width y height explícitos, deben coincidir tras redondear).
 */
export function areAssetDimensionsEquivalentForDedup(
  widthA?: number | null,
  heightA?: number | null,
  widthB?: number | null,
  heightB?: number | null
): boolean {
  const hasA = typeof widthA === 'number' && widthA > 0 && typeof heightA === 'number' && heightA > 0;
  const hasB = typeof widthB === 'number' && widthB > 0 && typeof heightB === 'number' && heightB > 0;
  if (!hasA || !hasB) return true;
  return Math.round(widthA) === Math.round(widthB) && Math.round(heightA) === Math.round(heightB);
}
