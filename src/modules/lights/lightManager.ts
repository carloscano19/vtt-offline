import { Entity, Point2D } from '../../types/entity';
import { getAllWallSegments } from '../walls/wallManager';
import { computeVisibilityPolygon, clipPolygonToCone } from '../vision/visibilityPolygon';
import { parseColor, colorToHex } from '../../utils/color';
import { doorAnimationManager } from '../doors/doorAnimationManager';
import { getCrossTrapAngle } from '../traps/crossTrapManager';

export interface LightVisibility {
  lightId: string;
  center: Point2D;
  color: string;
  intensity: number; // Normalizado 0.0 a 1.0
  brightPolygon: Point2D[];
  totalPolygon: Point2D[];
  brightRangePx: number;
  totalRangePx: number;
  edgeHardness: number;
  flicker: boolean;
  shape?: 'circle' | 'cone';
  coneAngle?: number;
  directionOffset?: number;
  rotation?: number;
  visibleToPlayers?: boolean;
}

interface CachedLightPoly {
  key: string;
  brightPolygon: Point2D[];
  totalPolygon: Point2D[];
}

function makeNoShadowCirclePolygon(center: Point2D, radius: number, segments = 32): Point2D[] {
  if (radius <= 0) return [];
  const pts: Point2D[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push({ x: center.x + Math.cos(a) * radius, y: center.y + Math.sin(a) * radius });
  }
  return pts;
}

export class LightManager {
  private lastCacheKey: string = '';
  private cachedLights: LightVisibility[] = [];
  private perLightCache: Map<string, CachedLightPoly> = new Map();

  /**
   * Genera la firma de estado de las paredes y mapas que bloquean la luz.
   */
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

  private isLightActive(e: Entity): boolean {
    if (!e.light) return false;
    if (e.light.enabled === false) return false;
    if (e.type === 'light') return true;
    if (e.type === 'effect') return !!e.effect?.emitsLight;
    if (e.type === 'token') return e.light.enabled === true;
    return false;
  }

  /**
   * Genera una clave de estado para invalidar la caché de polígonos de luz
   * SOLO cuando cambian posiciones, radios de luz o paredes/puertas/mapas.
   * El parpadeo visual (flicker) NO invalida la geometría.
   */
  private generateStateKey(entities: Entity[], gridSize: number, wallPart: string): string {
    const lightEntities = entities.filter((e) => this.isLightActive(e));

    const lightPart = lightEntities
      .map((l) => {
        const c = l.light!;
        const shape = c.shape ?? 'circle';
        const coneAngle = c.coneAngle ?? 60;
        const dirOffset = c.directionOffset ?? 0;
        const rot = Math.round((l.rotation || 0) * 100) / 100;
        const vis = l.visibleToPlayers !== false ? 1 : 0;
        const shadows = c.castShadows !== false ? 1 : 0;
        return `${l.id}:${Math.round(l.x)}:${Math.round(l.y)}:${l.scaleX}:${l.scaleY}:${c.brightRadiusInSquares}:${c.dimRadiusInSquares}:${c.color}:${c.intensity}:${c.edgeHardness}:${shape}:${coneAngle}:${dirOffset}:${rot}:${vis}:${shadows}`;
      })
      .join('|');

    return `${gridSize}__${lightPart}__${wallPart}`;
  }

  /**
   * Obtiene los polígonos de iluminación de todas las entidades de tipo luz activas.
   * Reutiliza en caché individualmente los polígonos de las luces estáticas que no se mueven.
   */
  public getLightsVisibility(entities: Entity[], gridSize: number): LightVisibility[] {
    const effectiveGridSize = gridSize > 0 ? gridSize : 70;
    const wallPart = this.generateWallPart(entities);
    const stateKey = this.generateStateKey(entities, effectiveGridSize, wallPart);
    if (stateKey === this.lastCacheKey && this.cachedLights.length > 0) {
      return this.cachedLights;
    }

    const lightEntities = entities.filter((e) => this.isLightActive(e));

    if (lightEntities.length === 0) {
      this.lastCacheKey = stateKey;
      this.cachedLights = [];
      this.perLightCache.clear();
      return [];
    }

    let wallSegments: ReturnType<typeof getAllWallSegments> | null = null;
    const getSegments = () => {
      if (!wallSegments) wallSegments = getAllWallSegments(entities, undefined, { purpose: 'light' });
      return wallSegments;
    };

    const visibilities: LightVisibility[] = [];
    const activeIds = new Set<string>();

    for (const lightEnt of lightEntities) {
      activeIds.add(lightEnt.id);
      const cfg = lightEnt.light!;
      const center: Point2D = { x: lightEnt.x, y: lightEnt.y };
      const scaleMultiplier = lightEnt.type === 'effect' ? Math.max(0.2, (Math.abs(lightEnt.scaleX || 1) + Math.abs(lightEnt.scaleY || 1)) / 2) : 1;
      const brightSquares = (cfg.brightRadiusInSquares ?? 4) * scaleMultiplier;
      const dimSquares = (cfg.dimRadiusInSquares ?? 2) * scaleMultiplier;
      const brightRangePx = Math.max(0, brightSquares * effectiveGridSize);
      const totalRangePx = Math.max(brightRangePx, (brightSquares + dimSquares) * effectiveGridSize);

      const shape = cfg.shape ?? 'circle';
      const coneAngle = cfg.coneAngle ?? 60;
      const directionOffset = cfg.directionOffset ?? 0;
      const rotation = lightEnt.rotation ?? 0;
      const castShadows = cfg.castShadows !== false;

      const lightKey = `${Math.round(center.x)}:${Math.round(center.y)}:${brightRangePx}:${totalRangePx}:${shape}:${coneAngle}:${directionOffset}:${Math.round(rotation * 100) / 100}:${castShadows ? 1 : 0}__${castShadows ? wallPart : 'noshadow'}`;
      const cached = this.perLightCache.get(lightEnt.id);

      let brightPolygon: Point2D[];
      let totalPolygon: Point2D[];

      if (cached && cached.key === lightKey) {
        brightPolygon = cached.brightPolygon;
        totalPolygon = cached.totalPolygon;
      } else {
        if (castShadows) {
          const segments = getSegments();
          if (brightRangePx > 0) {
            brightPolygon = computeVisibilityPolygon(center, brightRangePx, segments);
          } else {
            brightPolygon = [];
          }

          if (totalRangePx > 0) {
            totalPolygon = computeVisibilityPolygon(center, totalRangePx, segments);
          } else {
            totalPolygon = brightPolygon;
          }
        } else {
          brightPolygon = brightRangePx > 0 ? makeNoShadowCirclePolygon(center, brightRangePx) : [];
          totalPolygon = totalRangePx > 0 ? makeNoShadowCirclePolygon(center, totalRangePx) : brightPolygon;
        }

        if (shape === 'cone') {
          if (brightPolygon.length >= 3) {
            brightPolygon = clipPolygonToCone(brightPolygon, center, brightRangePx, rotation, coneAngle, directionOffset);
          }
          if (totalPolygon.length >= 3) {
            totalPolygon = clipPolygonToCone(totalPolygon, center, totalRangePx, rotation, coneAngle, directionOffset);
          }
        }

        this.perLightCache.set(lightEnt.id, {
          key: lightKey,
          brightPolygon,
          totalPolygon
        });
      }

      visibilities.push({
        lightId: lightEnt.id,
        center,
        color: colorToHex(parseColor(cfg.color, 0xffaa44).rgb),
        intensity: Math.max(0, Math.min(100, cfg.intensity ?? 100)) / 100,
        brightPolygon,
        totalPolygon,
        brightRangePx,
        totalRangePx,
        edgeHardness: cfg.edgeHardness ?? 0.5,
        flicker: !!cfg.flicker,
        shape,
        coneAngle,
        directionOffset,
        rotation,
        visibleToPlayers: lightEnt.visibleToPlayers !== false
      });
    }

    // Limpiar luces eliminadas de la caché si supera un límite
    if (this.perLightCache.size > activeIds.size * 2) {
      for (const id of this.perLightCache.keys()) {
        if (!activeIds.has(id)) this.perLightCache.delete(id);
      }
    }

    this.lastCacheKey = stateKey;
    this.cachedLights = visibilities;
    return visibilities;
  }
}

export const lightManager = new LightManager();
