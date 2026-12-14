import { UVTTData } from '../../types/uvtt';
import { Entity, MapData, MapWall, MapPortal, MapLight, MapRoof } from '../../types/entity';
import { parseColor, colorToHex } from '../../utils/color';
import { localToWorld } from '../../pixi/utils/coordinates';

export interface ParsedUVTTRoofBlob {
  roofId: string;
  name: string;
  blob: Blob;
  mimeType: string;
}

export interface ParsedUVTTResult {
  imageBlob: Blob;
  mimeType: string;
  pixelsPerGrid: number;
  gridWidth: number;
  gridHeight: number;
  widthPx: number;
  heightPx: number;
  mapData: MapData;
  /** Blobs binarios de cada tejado para guardarlos como assets propios (nunca base64 en mapData). */
  roofImageBlobs?: ParsedUVTTRoofBlob[];
}

/**
 * Detecta el tipo MIME real a partir de los bytes mágicos de la cabecera
 */
export function detectMimeType(bytes: Uint8Array): string {
  if (bytes.length >= 12) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return 'image/png';
    }
    // WebP: RIFF (bytes 0-3) y WEBP (bytes 8-11) - Formato estándar de Dungeondraft
    if (
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    // GIF: GIF87a o GIF89a
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
      return 'image/gif';
    }
  }
  return 'image/webp'; // Fallback prioritario para Universal VTT / Dungeondraft
}

export function base64ToBlob(base64: string, fallbackMime?: string): { blob: Blob; mimeType: string } {
  let cleanBase64 = base64;
  let headerMime: string | undefined;

  if (base64.startsWith('data:')) {
    const parts = base64.split(',');
    const header = parts[0];
    cleanBase64 = parts[1];
    const match = header.match(/:(.*?);/);
    if (match) headerMime = match[1];
  }

  const byteCharacters = atob(cleanBase64);
  const byteArray = new Uint8Array(byteCharacters.length);
  for (let i = 0; i < byteCharacters.length; i++) {
    byteArray[i] = byteCharacters.charCodeAt(i);
  }

  // Detectar MIME por bytes mágicos (más fiable que cabeceras)
  const mimeType = headerMime || detectMimeType(byteArray) || fallbackMime || 'image/webp';
  const blob = new Blob([byteArray], { type: mimeType });

  return { blob, mimeType };
}

export function parseUVTT(jsonString: string): ParsedUVTTResult {
  const data: UVTTData = JSON.parse(jsonString);

  if (!data.resolution) {
    throw new Error('El archivo UVTT no contiene el bloque de resolución requerido.');
  }

  const { map_origin, map_size, pixels_per_grid } = data.resolution;
  const originX = map_origin?.x ?? 0;
  const originY = map_origin?.y ?? 0;
  const ppg = pixels_per_grid || 70;

  const gridWidth = map_size?.x ?? 10;
  const gridHeight = map_size?.y ?? 10;
  // Las dimensiones de la imagen en píxeles siempre son enteras (aunque pixels_per_grid tenga decimales, p. ej. 88.45)
  const widthPx = Math.max(1, Math.round(gridWidth * ppg));
  const heightPx = Math.max(1, Math.round(gridHeight * ppg));

  // Convertir paredes (line_of_sight y objects_line_of_sight) a píxeles locales del mapa
  const walls: MapWall[] = [];

  const processLineSegments = (segments?: Array<Array<{ x: number; y: number }>>) => {
    if (!segments || !Array.isArray(segments)) return;
    for (const poly of segments) {
      if (!Array.isArray(poly) || poly.length < 2) continue;
      for (let i = 0; i < poly.length - 1; i++) {
        const ptA = poly[i];
        const ptB = poly[i + 1];
        walls.push({
          p1: {
            x: (ptA.x - originX) * ppg,
            y: (ptA.y - originY) * ppg
          },
          p2: {
            x: (ptB.x - originX) * ppg,
            y: (ptB.y - originY) * ppg
          }
        });
      }
    }
  };

  processLineSegments(data.line_of_sight);
  processLineSegments(data.objects_line_of_sight);

  // Extensión opcional: paredes que bloquean el paso pero NO la vista ni la luz ('low' | 'window')
  if (Array.isArray(data.wall_kinds_ext)) {
    for (const entry of data.wall_kinds_ext) {
      if (!entry || !entry.p1 || !entry.p2) continue;
      const kind = entry.kind === 'low' || entry.kind === 'window' ? entry.kind : null;
      if (!kind) continue;
      walls.push({
        p1: {
          x: (entry.p1.x - originX) * ppg,
          y: (entry.p1.y - originY) * ppg
        },
        p2: {
          x: (entry.p2.x - originX) * ppg,
          y: (entry.p2.y - originY) * ppg
        },
        kind
      });
    }
  }

  // Convertir portales a coordenadas locales en píxeles
  const portals: MapPortal[] = [];
  if (Array.isArray(data.portals)) {
    for (const portal of data.portals) {
      if (!portal.bounds || portal.bounds.length < 2) continue;
      portals.push({
        position: {
          x: (portal.position.x - originX) * ppg,
          y: (portal.position.y - originY) * ppg
        },
        bounds: [
          {
            x: (portal.bounds[0].x - originX) * ppg,
            y: (portal.bounds[0].y - originY) * ppg
          },
          {
            x: (portal.bounds[1].x - originX) * ppg,
            y: (portal.bounds[1].y - originY) * ppg
          }
        ],
        rotation: portal.rotation ?? 0,
        closed: portal.closed ?? true,
        freestanding: portal.freestanding
      });
    }
  }

  // Convertir luces a coordenadas locales en píxeles
  const lights: MapLight[] = [];
  if (Array.isArray(data.lights)) {
    for (const light of data.lights) {
      const parsedColor = parseColor(light.color, 0xffffff);
      const normalizedColor = colorToHex(parsedColor.rgb);
      const rawIntensity = light.intensity ?? 1;
      const intensity = rawIntensity * parsedColor.alpha;
      const rangePx = Math.max(0, (light.range ?? 1) * ppg);
      const brightRangePx =
        typeof light.bright_range === 'number' && Number.isFinite(light.bright_range)
          ? Math.max(0, Math.min(rangePx, light.bright_range * ppg))
          : undefined;
      lights.push({
        position: {
          x: (light.position.x - originX) * ppg,
          y: (light.position.y - originY) * ppg
        },
        range: rangePx,
        ...(brightRangePx !== undefined ? { brightRange: brightRangePx } : {}),
        color: normalizedColor,
        intensity,
        shadows: light.shadows,
        ...(light.flicker ? { flicker: true } : {})
      });
    }
  }

  // Campo de extensión opcional "roofs": tejados ocultables recortados en PNG base64.
  // Se extraen como blobs binarios (`roofImageBlobs`) para guardarlos como assets propios;
  // en `mapData.roofs` NO se deja base64.
  const roofs: MapRoof[] = [];
  const roofImageBlobs: ParsedUVTTRoofBlob[] = [];
  if (Array.isArray(data.roofs)) {
    for (let rIdx = 0; rIdx < data.roofs.length; rIdx++) {
      const roof = data.roofs[rIdx];
      if (!roof || !Array.isArray(roof.contour) || roof.contour.length < 3 || !roof.image) {
        continue;
      }
      const roofId = roof.id || `roof_${rIdx}`;
      const roofName = roof.name || `Tejado ${rIdx + 1}`;
      const { blob: roofBlob, mimeType: roofMime } = base64ToBlob(roof.image, 'image/png');
      roofImageBlobs.push({
        roofId,
        name: roofName,
        blob: roofBlob,
        mimeType: roofMime
      });
      roofs.push({
        id: roofId,
        name: roofName,
        contour: roof.contour.map((pt) => ({
          x: (pt.x - originX) * ppg,
          y: (pt.y - originY) * ppg
        })),
        manualHidden: false
      });
    }
  }

  const { blob: imageBlob, mimeType } = base64ToBlob(data.image, 'image/webp');

  const mapData: MapData = {
    pixelsPerGrid: ppg,
    gridWidth,
    gridHeight,
    walls,
    portals,
    lights,
    ...(roofs.length > 0 ? { roofs } : {})
  };

  return {
    imageBlob,
    mimeType,
    pixelsPerGrid: ppg,
    gridWidth,
    gridHeight,
    widthPx,
    heightPx,
    mapData,
    ...(roofImageBlobs.length > 0 ? { roofImageBlobs } : {})
  };
}

/**
 * Convierte una luz parseada de un mapa UVTT (`MapLight`) en una entidad `light` del VTT,
 * conservando exactamente su posición en mundo (escalada y rotada con el mapa), radio brillante/penumbra
 * en casillas (sin redondeos destructivos), color, intensidad, parpadeo y sombras.
 */
export function buildLightEntityFromMapLight(
  lgt: MapLight,
  index: number,
  mapEntity: Pick<Entity, 'id' | 'x' | 'y' | 'rotation' | 'scaleX' | 'scaleY'>,
  pixelsPerGrid: number
): Entity {
  const ppg = pixelsPerGrid > 0 ? pixelsPerGrid : 70;
  const totalRangeInSquares = Math.max(0.25, Number((lgt.range / ppg).toFixed(3)));
  const brightRadiusInSquares =
    typeof lgt.brightRange === 'number' && Number.isFinite(lgt.brightRange)
      ? Math.max(0, Math.min(totalRangeInSquares, Number((lgt.brightRange / ppg).toFixed(3))))
      : Number((totalRangeInSquares * 0.6).toFixed(3));
  const dimRadiusInSquares = Math.max(
    0,
    Number((totalRangeInSquares - brightRadiusInSquares).toFixed(3))
  );

  const parsedLightColor = parseColor(lgt.color, 0xffaa44);
  const lightColor = colorToHex(parsedLightColor.rgb);
  const baseIntensity = lgt.intensity ?? 1;
  const intensity = Math.min(
    100,
    Math.max(10, Math.round(baseIntensity * parsedLightColor.alpha * 100))
  );

  const worldPos = localToWorld(
    lgt.position,
    { x: mapEntity.x, y: mapEntity.y },
    mapEntity.rotation || 0,
    mapEntity.scaleX || 1,
    mapEntity.scaleY || 1
  );

  return {
    id: `light_${Date.now()}_${index}_${Math.random().toString(36).substring(2, 6)}`,
    type: 'light',
    name: `Luz ${index + 1}`,
    x: worldPos.x,
    y: worldPos.y,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 45,
    visibleToPlayers: true,
    locked: false,
    mapId: mapEntity.id,
    light: {
      color: lightColor,
      intensity,
      brightRadiusInSquares,
      dimRadiusInSquares,
      edgeHardness: 0.5,
      flicker: Boolean(lgt.flicker),
      castShadows: lgt.shadows !== false,
      shape: lgt.shape ?? 'circle',
      coneAngle: lgt.coneAngle ?? 60,
      directionOffset: lgt.directionOffset ?? 0
    }
  };
}

/**
 * Cuenta los portales/puertas reales de un mapa en el tablero:
 * al colocar un mapa .dd2vtt en el tablero sus portales se convierten en entidades `door`
 * vinculadas por `mapId` (vaciando `mapData.portals` para no duplicar bloqueadores),
 * así que el contador suma las entidades `door` del mapa más los portales legacy en `mapData.portals`.
 */
export function countMapPortalsAndDoors(
  mapEntity: Pick<Entity, 'id' | 'mapData'>,
  allEntities: readonly Entity[]
): number {
  const linkedDoors = allEntities.filter(
    (e) => e.type === 'door' && e.mapId === mapEntity.id
  ).length;
  const rawPortals = mapEntity.mapData?.portals?.length || 0;
  return linkedDoors + rawPortals;
}
