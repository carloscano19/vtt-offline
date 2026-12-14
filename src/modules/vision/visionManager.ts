import { Entity, Point2D } from '../../types/entity';
import { getAllWallSegments, WallSegment } from '../walls/wallManager';
import { computeVisibilityPolygon, clipPolygonToCone, unionVisibilityPolygons, TokenVisibility } from './visibilityPolygon';
import { syncChannel } from '../sync/syncChannel';
import { doorAnimationManager } from '../doors/doorAnimationManager';
import { getCrossTrapAngle } from '../traps/crossTrapManager';

interface CachedTokenPoly {
  key: string;
  brightPolygon: Point2D[];
  totalPolygon: Point2D[];
  losPolygon: Point2D[];
}

export class VisionManager {
  private lastCacheKey: string = '';
  private cachedVisibilities: TokenVisibility[] = [];
  private perTokenCache: Map<string, CachedTokenPoly> = new Map();
  private lastDragCalcTime: number = 0;

  private generateWallPart(entities: Entity[]): string {
    return entities
      .filter((e) => e.type === 'wall' || e.type === 'door' || e.type === 'map' || (e.type === 'effect' && e.effect?.preset === 'cross_revolving_door'))
      .map((e) => {
        if (e.type === 'effect' && e.effect?.preset === 'cross_revolving_door') {
          const currentAngle = getCrossTrapAngle(e);
          return `xrd:${e.id}:${Math.round(e.x)}:${Math.round(e.y)}:${currentAngle.toFixed(2)}`;
        }
        if (e.type === 'door') {
          return `d:${e.id}:${doorAnimationManager.isFullyOpen(e.id, Boolean(e.door?.isOpen))}:${e.door?.isLocked}:${Math.round(e.door?.p1.x || 0)}:${Math.round(e.door?.p1.y || 0)}:${Math.round(e.door?.p2.x || 0)}:${Math.round(e.door?.p2.y || 0)}:${e.mapId || ''}`;
        }
        if (e.type === 'wall') {
          const pts = e.points ? e.points.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join('_') : '';
          return `w:${e.id}:${Math.round(e.x)}:${Math.round(e.y)}:${Boolean(e.closed)}:${e.mapId || ''}:${pts}`;
        }
        if (e.type === 'map') {
          return `m:${e.id}:${Math.round(e.x)}:${Math.round(e.y)}:${e.scaleX}:${e.rotation}`;
        }
        return '';
      })
      .join(';');
  }

  /**
   * Genera una clave de estado basada en posiciones y configuraciones relevantes.
   * Si no ha cambiado nada, reutiliza la visibilidad calculada sin coste por frame.
   */
  private generateStateKey(entities: Entity[], gridSize: number, wallPart: string): string {
    const relevantTokens = entities.filter(
      (e) => e.type === 'token' && e.side === 'jugador' && e.vision?.active && e.visibleToPlayers !== false
    );

    const tokenPart = relevantTokens
      .map((t) => {
        const b = t.vision?.brightRangeInSquares ?? t.vision?.rangeInSquares ?? 4;
        const d = t.vision?.dimRangeInSquares ?? 2;
        const shape = t.vision?.shape ?? 'circle';
        const coneAngle = t.vision?.coneAngle ?? 60;
        const dirOffset = t.vision?.directionOffset ?? 0;
        const rot = Math.round((t.rotation || 0) * 100) / 100;
        const scale = Math.round((t.scaleX || 1) * 100) / 100;
        const illum = t.vision?.illuminates !== false ? 1 : 0;
        return `${t.id}:${Math.round(t.x)}:${Math.round(t.y)}:${b}:${d}:${t.vision?.hardness}:${shape}:${coneAngle}:${dirOffset}:${rot}:${scale}:${illum}`;
      })
      .join('|');

    return `${gridSize}__${tokenPart}__${wallPart}`;
  }

  /**
   * Calcula o recupera de la caché los polígonos de visión de todos los tokens de jugador activos.
   */
  public getTokensVisibility(entities: Entity[], gridSize: number): TokenVisibility[] {
    if (syncChannel.isDragging() && this.cachedVisibilities.length > 0) {
      const now = performance.now();
      if (now - this.lastDragCalcTime < 33) {
        return this.cachedVisibilities;
      }
      this.lastDragCalcTime = now;
    }

    const wallPart = this.generateWallPart(entities);
    const stateKey = this.generateStateKey(entities, gridSize, wallPart);
    if (stateKey === this.lastCacheKey && this.cachedVisibilities.length > 0) {
      return this.cachedVisibilities;
    }

    const playerVisionTokens = entities.filter(
      (e) => e.type === 'token' && e.side === 'jugador' && e.vision?.active && e.visibleToPlayers !== false
    );

    if (playerVisionTokens.length === 0) {
      this.lastCacheKey = stateKey;
      this.cachedVisibilities = [];
      this.perTokenCache.clear();
      return [];
    }

    let wallSegments: ReturnType<typeof getAllWallSegments> | null = null;
    const getSegments = () => {
      if (!wallSegments) wallSegments = getAllWallSegments(entities, undefined, { purpose: 'vision' });
      return wallSegments;
    };

    const visibilities: TokenVisibility[] = [];
    const activeIds = new Set<string>();

    for (const token of playerVisionTokens) {
      activeIds.add(token.id);
      const brightSquares = token.vision?.brightRangeInSquares ?? token.vision?.rangeInSquares ?? 4;
      const dimSquares = token.vision?.dimRangeInSquares ?? (token.vision?.rangeInSquares !== undefined ? 0 : 2);
      const hardness = token.vision?.hardness ?? 0.5;
      const center: Point2D = { x: token.x, y: token.y };

      const shape = token.vision?.shape ?? 'circle';
      const coneAngle = token.vision?.coneAngle ?? 60;
      const directionOffset = token.vision?.directionOffset ?? 0;
      const rotation = token.rotation ?? 0;

      const brightRangePx = brightSquares === 0 ? 0 : brightSquares * gridSize;
      const totalRangePx = brightSquares === 0 ? 0 : (dimSquares > 0 ? (brightSquares + dimSquares) * gridSize : brightRangePx);

      const scale = Math.round((token.scaleX || 1) * 100) / 100;
      const tokenKey = `${Math.round(center.x)}:${Math.round(center.y)}:${brightRangePx}:${totalRangePx}:${shape}:${coneAngle}:${directionOffset}:${Math.round(rotation * 100) / 100}:${scale}__${wallPart}`;
      const cached = this.perTokenCache.get(token.id);

      let brightPolygon: Point2D[];
      let totalPolygon: Point2D[];
      let losPolygon: Point2D[];

      if (cached && cached.key === tokenKey) {
        brightPolygon = cached.brightPolygon;
        totalPolygon = cached.totalPolygon;
        losPolygon = cached.losPolygon;
      } else {
        const segments = getSegments();
        if (brightSquares === 0) {
          brightPolygon = computeVisibilityPolygon(center, 0, segments);
          totalPolygon = brightPolygon;
          losPolygon = totalPolygon;
        } else {
          brightPolygon = computeVisibilityPolygon(center, brightRangePx, segments);
          totalPolygon = dimSquares > 0 ? computeVisibilityPolygon(center, totalRangePx, segments) : brightPolygon;
          losPolygon = computeVisibilityPolygon(center, 0, segments);
        }

        if (shape === 'cone') {
          brightPolygon = clipPolygonToCone(brightPolygon, center, brightRangePx, rotation, coneAngle, directionOffset);
          totalPolygon = clipPolygonToCone(totalPolygon, center, totalRangePx, rotation, coneAngle, directionOffset);
          losPolygon = clipPolygonToCone(losPolygon, center, 5000, rotation, coneAngle, directionOffset);

          // El token con visión en cono debe verse a sí mismo:
          // Unir siempre un círculo pequeño alrededor del token (radio = mitad de su tamaño + 0,25 casillas, recortado por paredes)
          const tokenSizePx = Math.max(0.2, Math.abs(token.scaleX || 1)) * gridSize;
          const selfRadiusPx = (tokenSizePx / 2) + 0.25 * gridSize;
          const selfPolygon = computeVisibilityPolygon(center, selfRadiusPx, segments);

          brightPolygon = unionVisibilityPolygons(brightPolygon, selfPolygon);
          totalPolygon = unionVisibilityPolygons(totalPolygon, selfPolygon);
          losPolygon = unionVisibilityPolygons(losPolygon, selfPolygon);
        }

        this.perTokenCache.set(token.id, {
          key: tokenKey,
          brightPolygon,
          totalPolygon,
          losPolygon
        });
      }

      visibilities.push({
        tokenId: token.id,
        center,
        brightPolygon,
        totalPolygon,
        polygon: totalPolygon,
        losPolygon,
        brightRangePx,
        totalRangePx,
        rangePx: totalRangePx,
        hardness,
        shape,
        coneAngle,
        directionOffset,
        rotation,
        illuminates: token.vision?.illuminates !== false
      });
    }

    if (this.perTokenCache.size > activeIds.size * 2) {
      for (const id of this.perTokenCache.keys()) {
        if (!activeIds.has(id)) this.perTokenCache.delete(id);
      }
    }

    this.lastCacheKey = stateKey;
    this.cachedVisibilities = visibilities;
    return visibilities;
  }
}

export const visionManager = new VisionManager();
