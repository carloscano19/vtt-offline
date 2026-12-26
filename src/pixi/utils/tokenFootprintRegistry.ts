export interface FootprintDimensions {
  width: number;
  height: number;
}

export interface TokenFootprintEntry {
  /** Huella en píxeles del mundo (ancho/alto reales del sprite con escala aplicada) */
  width: number;
  height: number;
  /** Dimensiones base del sprite/textura sin escala */
  baseWidth?: number;
  baseHeight?: number;
  /** Escala con la que se calculó width/height */
  scaleX?: number;
  scaleY?: number;
}

const entityFootprints = new Map<string, TokenFootprintEntry>();
const assetDimensions = new Map<string, FootprintDimensions>();

function isPositiveFinite(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val > 0;
}

/**
 * Registro síncrono de huellas en píxeles del mundo por entidad y dimensiones naturales por assetId.
 * Lo actualizan TokensLayer al renderizar sprites y Dexie/mediaDimensions al leer/persistir assets,
 * para que las funciones síncronas de ajuste a cuadrícula conozcan el tamaño real en casillas
 * sin depender de `scaleX` (que depende de la resolución de la imagen).
 */
export const tokenFootprintRegistry = {
  setEntityFootprint(entityId: string, entry: TokenFootprintEntry): void {
    if (!entityId) return;
    if (!isPositiveFinite(entry.width) && !isPositiveFinite(entry.height)) return;
    entityFootprints.set(entityId, {
      width: isPositiveFinite(entry.width) ? entry.width : 0,
      height: isPositiveFinite(entry.height) ? entry.height : 0,
      ...(isPositiveFinite(entry.baseWidth) ? { baseWidth: entry.baseWidth } : {}),
      ...(isPositiveFinite(entry.baseHeight) ? { baseHeight: entry.baseHeight } : {}),
      ...(typeof entry.scaleX === 'number' && Number.isFinite(entry.scaleX) ? { scaleX: entry.scaleX } : {}),
      ...(typeof entry.scaleY === 'number' && Number.isFinite(entry.scaleY) ? { scaleY: entry.scaleY } : {})
    });
  },

  getEntityFootprint(entityId: string): TokenFootprintEntry | undefined {
    if (!entityId) return undefined;
    return entityFootprints.get(entityId);
  },

  deleteEntityFootprint(entityId: string): void {
    if (!entityId) return;
    entityFootprints.delete(entityId);
  },

  /**
   * Resuelve la huella en píxeles del mundo para una entidad registrada.
   * Si conocemos las dimensiones base y la escala actual cambió antes del próximo render,
   * recalcula la huella al vuelo con la escala actual.
   */
  resolveEntityFootprint(
    entityId: string,
    currentScaleX?: number,
    currentScaleY?: number
  ): FootprintDimensions | null {
    const entry = entityFootprints.get(entityId);
    if (!entry) return null;

    if (
      isPositiveFinite(entry.baseWidth) &&
      isPositiveFinite(entry.baseHeight) &&
      typeof currentScaleX === 'number' &&
      Number.isFinite(currentScaleX) &&
      typeof currentScaleY === 'number' &&
      Number.isFinite(currentScaleY)
    ) {
      const scaleChanged =
        entry.scaleX === undefined ||
        entry.scaleY === undefined ||
        Math.abs(Math.abs(currentScaleX) - Math.abs(entry.scaleX)) > 1e-6 ||
        Math.abs(Math.abs(currentScaleY) - Math.abs(entry.scaleY)) > 1e-6;
      if (scaleChanged) {
        return {
          width: entry.baseWidth * Math.abs(currentScaleX),
          height: entry.baseHeight * Math.abs(currentScaleY)
        };
      }
    }

    if (entry.width > 0 || entry.height > 0) {
      return { width: entry.width, height: entry.height };
    }
    return null;
  },

  setAssetDimensions(assetId: string, width: number, height: number): void {
    if (!assetId) return;
    if (!isPositiveFinite(width) || !isPositiveFinite(height)) return;
    assetDimensions.set(assetId, { width, height });
  },

  getAssetDimensions(assetId: string): FootprintDimensions | undefined {
    if (!assetId) return undefined;
    return assetDimensions.get(assetId);
  },

  deleteAssetDimensions(assetId: string): void {
    if (!assetId) return;
    assetDimensions.delete(assetId);
  },

  clear(): void {
    entityFootprints.clear();
    assetDimensions.clear();
  }
};
