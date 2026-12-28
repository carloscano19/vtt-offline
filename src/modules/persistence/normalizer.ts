import { Entity, getDefaultSnapToGrid } from '../../types/entity';
import {
  GameState,
  TokenSpotlightState,
  DeathAnimationEvent,
  DeathCinematicType,
  PartyMemberStatus
} from '../../types/game';
import { normalizeTokenDtp } from '../dtp/tokenDtpHelpers';
import { normalizeStatusModifiers } from '../dtp/statusModifiers';
import { safeClip } from '../vision/safeClip';
import { parseColor, colorToHex } from '../../utils/color';
import { fitMapInViewport, isPlayerCameraOutOfBounds } from '../camera/cameraUtils';
import { normalizePlayerFrame } from '../camera/playerFrameUtils';
import { normalizeWeatherConfig } from '../weather/weatherConfig';
import { DEATH_CINEMATICS } from '../combat/deathCinematics';
import {
  clampSpotlightPan,
  clampSpotlightZoom,
  normalizeRelativeSpotlightRotation,
  SPOTLIGHT_ZOOM_MIN
} from '../settings/spotlightOrientation';

const VALID_DEATH_TYPES = new Set<DeathCinematicType>(
  DEATH_CINEMATICS.map((item) => item.type)
);

/**
 * Elimina los campos temporales/efímeros del estado antes de guardarlo en Dexie,
 * Supabase (saved_games / games) o archivos .vttsave / .vtt.
 */
export function stripEphemeralGameState(state: GameState): GameState {
  const {
    spotlight: _spotlight,
    deathAnimations: _deathAnimations,
    partyStatus: _partyStatus,
    playersScreenBlackout: _playersScreenBlackout,
    ...persisted
  } = state;
  return persisted;
}

function normalizePartyStatus(raw: PartyMemberStatus[] | undefined): PartyMemberStatus[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: PartyMemberStatus[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string') continue;
    if (typeof item.pvMax !== 'number' || !Number.isFinite(item.pvMax) || item.pvMax <= 0) continue;
    const pvMax = Math.max(1, Math.round(item.pvMax));
    const pvCurrent = Math.max(
      0,
      Math.min(pvMax, Math.round(typeof item.pvCurrent === 'number' && Number.isFinite(item.pvCurrent) ? item.pvCurrent : 0))
    );
    const clean: PartyMemberStatus = {
      id: item.id,
      name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Token sin nombre',
      pvCurrent,
      pvMax
    };
    if (typeof item.assetId === 'string' && item.assetId) {
      clean.assetId = item.assetId;
    }
    if (typeof item.ppMax === 'number' && Number.isFinite(item.ppMax) && item.ppMax > 0) {
      const ppMax = Math.max(1, Math.round(item.ppMax));
      const ppCurrent = Math.max(
        0,
        Math.min(ppMax, Math.round(typeof item.ppCurrent === 'number' && Number.isFinite(item.ppCurrent) ? item.ppCurrent : ppMax))
      );
      clean.ppCurrent = ppCurrent;
      clean.ppMax = ppMax;
    }
    if (typeof item.arrows === 'number' && Number.isFinite(item.arrows)) {
      clean.arrows = Math.max(0, Math.round(item.arrows));
    }
    if (typeof item.coins === 'number' && Number.isFinite(item.coins)) {
      clean.coins = Math.max(0, Math.round(item.coins));
    }
    out.push(clean);
  }
  return out;
}

function normalizeDeathAnimations(raw: DeathAnimationEvent[] | undefined): DeathAnimationEvent[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (ev): ev is DeathAnimationEvent =>
      Boolean(ev) &&
      typeof ev.id === 'string' &&
      typeof ev.entityId === 'string' &&
      typeof ev.x === 'number' &&
      Number.isFinite(ev.x) &&
      typeof ev.y === 'number' &&
      Number.isFinite(ev.y) &&
      typeof ev.radius === 'number' &&
      Number.isFinite(ev.radius) &&
      VALID_DEATH_TYPES.has(ev.type) &&
      typeof ev.startedAt === 'number' &&
      typeof ev.durationMs === 'number' &&
      ev.durationMs > 0
  );
}

function normalizeSpotlight(raw: TokenSpotlightState | null | undefined): TokenSpotlightState | null {
  if (!raw || typeof raw !== 'object' || !raw.entityId || !raw.assetId) {
    return null;
  }
  const zoom = clampSpotlightZoom(typeof raw.zoom === 'number' ? raw.zoom : SPOTLIGHT_ZOOM_MIN);
  const panX = zoom > SPOTLIGHT_ZOOM_MIN && typeof raw.panX === 'number' ? clampSpotlightPan(raw.panX) : 0;
  const panY = zoom > SPOTLIGHT_ZOOM_MIN && typeof raw.panY === 'number' ? clampSpotlightPan(raw.panY) : 0;
  const relativeRotation = normalizeRelativeSpotlightRotation(raw.relativeRotation ?? 0);
  return {
    entityId: String(raw.entityId),
    assetId: String(raw.assetId),
    name: typeof raw.name === 'string' ? raw.name : '',
    showOnPlayers: Boolean(raw.showOnPlayers),
    chromaKey: raw.chromaKey ? { ...raw.chromaKey } : undefined,
    openedAt: typeof raw.openedAt === 'number' && Number.isFinite(raw.openedAt) ? raw.openedAt : Date.now(),
    zoom,
    panX,
    panY,
    relativeRotation
  };
}

/**
 * Normaliza una entidad individual.
 * Todo token sin campo vision recibe:
 * vision = { active: side === 'jugador', rangeInSquares: 12, hardness: 0.5 }
 */
export function normalizeEntity(entity: Entity): Entity {
  if (entity.type === 'zone') {
    const rawZone = entity.zone;
    const shape = rawZone?.shape === 'cone' ? 'cone' : 'circle';
    const radiusSquares =
      typeof rawZone?.radiusSquares === 'number' && Number.isFinite(rawZone.radiusSquares)
        ? Math.max(0.5, Math.round(rawZone.radiusSquares * 2) / 2)
        : 2;
    const lengthSquares =
      typeof rawZone?.lengthSquares === 'number' && Number.isFinite(rawZone.lengthSquares)
        ? Math.max(0.5, Math.round(rawZone.lengthSquares * 2) / 2)
        : 4;
    const angleDeg =
      typeof rawZone?.angleDeg === 'number' && Number.isFinite(rawZone.angleDeg)
        ? Math.max(5, Math.min(360, Math.round(rawZone.angleDeg)))
        : 60;
    const directionDeg =
      typeof rawZone?.directionDeg === 'number' && Number.isFinite(rawZone.directionDeg)
        ? ((rawZone.directionDeg % 360) + 360) % 360
        : (((entity.rotation || 0) * 180) / Math.PI + 360) % 360;
    const color =
      typeof rawZone?.color === 'string' && rawZone.color.trim().length > 0
        ? rawZone.color.trim()
        : '#38bdf8';
    const label =
      typeof rawZone?.label === 'string' && rawZone.label.trim().length > 0
        ? rawZone.label.trim()
        : undefined;
    const attachedEffectId =
      typeof rawZone?.attachedEffectId === 'string' && rawZone.attachedEffectId.trim().length > 0
        ? rawZone.attachedEffectId.trim()
        : undefined;
    const suggestedStatus =
      typeof rawZone?.suggestedStatus === 'string' && rawZone.suggestedStatus.trim().length > 0
        ? rawZone.suggestedStatus.trim()
        : undefined;

    entity = {
      ...entity,
      rotation: shape === 'cone' ? (directionDeg * Math.PI) / 180 : 0,
      scaleX: 1,
      scaleY: 1,
      visibleToPlayers: entity.visibleToPlayers ?? true,
      zone: {
        shape,
        radiusSquares,
        lengthSquares,
        angleDeg,
        directionDeg,
        color,
        ...(label ? { label } : {}),
        ...(attachedEffectId ? { attachedEffectId } : {}),
        ...(suggestedStatus ? { suggestedStatus } : {})
      }
    };
  }

  if (entity.type === 'token') {
    const side = entity.side || 'jugador';
    if (!entity.vision) {
      entity = {
        ...entity,
        side,
        vision: {
          active: side === 'jugador',
          brightRangeInSquares: 4,
          dimRangeInSquares: 2,
          hardness: 0.5,
          shape: 'circle',
          coneAngle: 60,
          directionOffset: 0,
          illuminates: true
        }
      };
    } else {
      // Migrar tokens antiguos con rangeInSquares único
      const hasBright = entity.vision.brightRangeInSquares !== undefined;
      const oldRange = entity.vision.rangeInSquares;
      const brightRangeInSquares = hasBright
        ? entity.vision.brightRangeInSquares
        : oldRange !== undefined
        ? oldRange
        : 4;
      const dimRangeInSquares = entity.vision.dimRangeInSquares !== undefined
        ? entity.vision.dimRangeInSquares
        : hasBright
        ? 2
        : 0;

      entity = {
        ...entity,
        side,
        vision: {
          ...entity.vision,
          brightRangeInSquares,
          dimRangeInSquares,
          shape: entity.vision.shape === 'cone' ? 'cone' : 'circle',
          coneAngle: typeof entity.vision.coneAngle === 'number' ? Math.max(10, Math.min(180, entity.vision.coneAngle)) : 60,
          directionOffset: typeof entity.vision.directionOffset === 'number' ? ((entity.vision.directionOffset % 360) + 360) % 360 : 0,
          illuminates: entity.vision.illuminates !== false
        }
      };
    }

    const statuses = Array.isArray(entity.statuses)
      ? entity.statuses.map((s) => {
          const cleanModifiers = normalizeStatusModifiers(s.modifiers);
          const { modifiers: _oldMods, ...rest } = s;
          return {
            ...rest,
            visibleToPlayers: s.visibleToPlayers !== false,
            turnsRemaining: typeof s.turnsRemaining === 'number' ? s.turnsRemaining : null,
            ...(cleanModifiers ? { modifiers: cleanModifiers } : {})
          };
        })
      : [];

    entity = {
      ...entity,
      statuses
    };

    if (entity.dtp !== undefined) {
      const normalizedDtp = normalizeTokenDtp(entity.dtp);
      if (normalizedDtp) {
        entity = { ...entity, dtp: normalizedDtp };
      } else {
        const { dtp: _removed, ...withoutDtp } = entity;
        entity = withoutDtp;
      }
    }

    // Normalizar dtpRole (solo aplica a tokens con side === 'neutral')
    if (entity.dtpRole !== undefined) {
      if (entity.side === 'neutral' && (entity.dtpRole === 'pnj' || entity.dtpRole === 'objeto')) {
        // válido: conservar tal cual
      } else {
        const { dtpRole: _removedRole, ...withoutRole } = entity;
        entity = withoutRole;
      }
    }

    if (!entity.light) {
      entity = {
        ...entity,
        light: {
          enabled: false,
          color: '#fbbf24',
          intensity: 80,
          brightRadiusInSquares: 4,
          dimRadiusInSquares: 2,
          edgeHardness: 0.5,
          flicker: false,
          shape: 'circle',
          coneAngle: 60,
          directionOffset: 0
        }
      };
    }
  }
  // Normalizar animaciones si existen
  const rawAnim: any = entity.animations || (entity as any).animation;
  if (rawAnim) {
    let sway = rawAnim.sway;
    if (sway) {
      let dir = sway.direction;
      if (typeof dir === 'string') {
        dir = dir.toLowerCase() === 'vertical' ? 90 : 0;
      } else if (typeof dir !== 'number' || !Number.isFinite(dir)) {
        dir = 0;
      }
      sway = {
        enabled: Boolean(sway.enabled),
        distanceInSquares: Math.max(0, Number(sway.distanceInSquares) || 1),
        speed: Math.max(0.1, Number(sway.speed) || 1),
        direction: dir
      };
    }
    let rotAnim = rawAnim.rotation;
    if (rotAnim && typeof rotAnim === 'object') {
      let speed = typeof rotAnim.speed === 'number' && Number.isFinite(rotAnim.speed) ? rotAnim.speed : 0.2;
      if (!rotAnim.isVps) {
        // Migrar valores antiguos (donde speed era multiplicador y producía old_speed * 0.05 rad/s)
        // para conservar la misma velocidad real en vueltas/segundo: (old_speed * 0.05) / (2 * Math.PI)
        speed = (speed * 0.05) / (2 * Math.PI);
      }
      rotAnim = {
        enabled: Boolean(rotAnim.enabled),
        speed,
        direction: rotAnim.direction === 'ccw' ? 'ccw' : 'cw',
        isVps: true
      };
    }
    entity = {
      ...entity,
      animations: {
        ...rawAnim,
        rotation: rotAnim,
        sway
      }
    };
    if ('animation' in entity) {
      delete (entity as any).animation;
    }
  }

  // Normalizar Chroma Key si existe en cualquier entidad
  if (entity.chromaKey) {
    const rawCk: any = entity.chromaKey;
    const enabled = rawCk.enabled ?? rawCk.active ?? false;
    let tol = rawCk.tolerance ?? 15;
    // Si la tolerancia viene en rango 0.0 - 1.0 (antiguo), convertir a 0 - 100
    if (typeof tol === 'number' && tol > 0 && tol <= 1) {
      tol = Math.round(tol * 100);
    }
    entity = {
      ...entity,
      chromaKey: {
        enabled,
        color: rawCk.color || '#00ff00',
        tolerance: Math.max(0, Math.min(100, tol))
      }
    };
  }

  // Normalizar color de luz si existe en la entidad (tokens, efectos o luces)
  if (entity.light) {
    const parsed = parseColor(entity.light.color, 0xffaa44);
    entity = {
      ...entity,
      light: {
        ...entity.light,
        color: colorToHex(parsed.rgb)
      }
    };
  }

  // Normalizar luces dentro de un mapa importado
  if (entity.type === 'map' && entity.mapData?.lights) {
    const normalizedLights = entity.mapData.lights.map((lgt) => {
      const parsed = parseColor(lgt.color, 0xffffff);
      return {
        ...lgt,
        color: colorToHex(parsed.rgb),
        shape: lgt.shape === 'cone' ? ('cone' as const) : ('circle' as const),
        coneAngle: typeof lgt.coneAngle === 'number' ? Math.max(10, Math.min(180, lgt.coneAngle)) : 60,
        directionOffset: typeof lgt.directionOffset === 'number' ? ((lgt.directionOffset % 360) + 360) % 360 : 0,
        rotation: typeof lgt.rotation === 'number' ? lgt.rotation : 0
      };
    });
    entity = {
      ...entity,
      mapData: {
        ...entity.mapData,
        lights: normalizedLights
      }
    };
  }

  if (entity.type === 'light' && !entity.light) {
    entity = {
      ...entity,
      light: {
        enabled: true,
        color: '#ffaa44',
        intensity: 100,
        brightRadiusInSquares: 4,
        dimRadiusInSquares: 2,
        edgeHardness: 0.5,
        flicker: false,
        shape: 'circle',
        coneAngle: 60,
        directionOffset: 0
      }
    };
  }

  if (entity.light) {
    const parsed = parseColor(entity.light?.color, 0xffaa44);
    const defaultEnabled = entity.type === 'token' ? false : true;
    entity = {
      ...entity,
      light: {
        enabled: typeof entity.light.enabled === 'boolean' ? entity.light.enabled : defaultEnabled,
        color: colorToHex(parsed.rgb),
        intensity: entity.light.intensity ?? 100,
        brightRadiusInSquares: entity.light.brightRadiusInSquares ?? 4,
        dimRadiusInSquares: entity.light.dimRadiusInSquares ?? 2,
        edgeHardness: entity.light.edgeHardness ?? 0.5,
        flicker: entity.light.flicker ?? false,
        castShadows: entity.light.castShadows !== false,
        shape: entity.light.shape === 'cone' ? ('cone' as const) : ('circle' as const),
        coneAngle: typeof entity.light.coneAngle === 'number' ? Math.max(10, Math.min(180, entity.light.coneAngle)) : 60,
        directionOffset: typeof entity.light.directionOffset === 'number' ? ((entity.light.directionOffset % 360) + 360) % 360 : 0
      }
    };
  }

  if (entity.type === 'light') {
    return {
      ...entity,
      visibleToPlayers: entity.visibleToPlayers ?? true,
      locked: entity.locked ?? false
    };
  }

  // Normalizar puertas (migración de puertas antiguas sin length ni centro)
  if (entity.type === 'door' && entity.door) {
    const door = entity.door;
    let length = door.length;
    let x = entity.x;
    let y = entity.y;
    let rot = entity.rotation ?? 0;

    if (length === undefined || length <= 0) {
      const p1 = door.p1 || { x: -35, y: 0 };
      const p2 = door.p2 || { x: 35, y: 0 };
      length = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      rot = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      x = (p1.x + p2.x) / 2;
      y = (p1.y + p2.y) / 2;
    }

    entity = {
      ...entity,
      x,
      y,
      rotation: rot,
      scaleX: 1,
      scaleY: 1,
      door: {
        ...door,
        length: Math.max(1, length),
        isOpen: door.isOpen ?? false,
        isLocked: door.isLocked ?? false,
        openAngle: door.openAngle ?? Math.PI / 2,
        type: door.type === 'revolving' || door.type === 'sliding' ? door.type : 'normal',
        slidingMaterial: door.slidingMaterial === 'stone' || door.slidingMaterial === 'bars' ? door.slidingMaterial : 'wood'
      }
    };
  }

  // Normalizar movimiento y control para tokens:
  // Solo se asigna movementBudget y movementState si tiene controlledBy asignado.
  // Limpia esos campos en los tokens que no tengan controlledBy al cargar partidas existentes.
  if (entity.type === 'token') {
    const controlledBy = typeof entity.controlledBy === 'string' && entity.controlledBy.trim()
      ? entity.controlledBy.trim()
      : undefined;

    if (controlledBy) {
      const budget = typeof entity.movementBudget === 'number' && entity.movementBudget >= 0 ? entity.movementBudget : 7;
      const remaining = typeof entity.movementState?.remaining === 'number' ? entity.movementState.remaining : budget;
      const path = Array.isArray(entity.movementState?.path) ? entity.movementState.path : [];
      const turnEnded = Boolean(entity.movementState?.turnEnded);
      entity = {
        ...entity,
        controlledBy,
        movementBudget: budget,
        movementState: {
          remaining,
          path,
          turnEnded
        }
      };
    } else {
      const clean = { ...entity };
      delete clean.controlledBy;
      const isLegacyUncontrolledMovement = !entity.dtp && entity.movementState !== undefined;
      delete clean.movementState;
      if (
        isLegacyUncontrolledMovement ||
        typeof clean.movementBudget !== 'number' ||
        !Number.isFinite(clean.movementBudget) ||
        clean.movementBudget < 0
      ) {
        delete clean.movementBudget;
      }
      entity = clean;
    }

    // Normalizar anillo de bando para tokens:
    // Las partidas existentes se actualizan al cargar: los tokens Neutrales pierden el anillo, los demás lo conservan.
    // Si el usuario lo cambió a mano (showRingCustom: true), se respeta su preferencia.
    const showRingCustom = Boolean(entity.showRingCustom);
    const showRing = showRingCustom
      ? Boolean(entity.showRing)
      : entity.side === 'jugador' || entity.side === 'enemigo';

    entity = {
      ...entity,
      showRing,
      showRingCustom: showRingCustom ? true : undefined
    };
  }

  // Normalizar opacidad (0.0 a 1.0, por defecto 1.0 si es undefined o NaN)
  const rawOpacity = typeof entity.opacity === 'number' && Number.isFinite(entity.opacity) ? entity.opacity : 1.0;
  const validShowAnimations = ['fade', 'pop', 'flash', 'fall'];
  const showAnimation = entity.showAnimation && validShowAnimations.includes(entity.showAnimation)
    ? entity.showAnimation
    : undefined;

  entity = {
    ...entity,
    opacity: Math.max(0, Math.min(1, rawOpacity)),
    snapToGrid: getDefaultSnapToGrid(entity),
    showAnimation,
    playOnceOnShow: entity.playOnceOnShow ? true : undefined,
    hideName: entity.hideName ? true : undefined
  };

  return entity;
}

/**
 * Normaliza el estado completo de una partida al cargar o importar.
 * - Asegura que fog tenga enabled, rememberExplored, explored y revealed válidos.
 * - Asegura que ambient, weather y music tengan estructuras válidas.
 * - Normaliza todas las entidades (tokens sin vision reciben vision adecuada, luces reciben lightConfig).
 */
export function normalizeGameState(game: GameState): GameState {
  const currentGridSize = (game.grid?.size && game.grid.size > 0) ? game.grid.size : 70;
  const rawEntities = game.entities || [];
  const doorEntities = rawEntities.filter((e) => e.type === 'door' && e.door);

  const normalizedEntities = rawEntities.map((ent) => {
    let nEnt = normalizeEntity(ent);
    if (nEnt.type === 'map' && nEnt.mapData?.pixelsPerGrid && nEnt.mapData.pixelsPerGrid > 0) {
      const expectedScale = currentGridSize / nEnt.mapData.pixelsPerGrid;
      if (Math.abs(nEnt.scaleX - expectedScale) > 0.001 || Math.abs(nEnt.scaleY - expectedScale) > 0.001) {
        nEnt = {
          ...nEnt,
          scaleX: expectedScale,
          scaleY: expectedScale
        };
      }
    }

    // Si es un mapa con portales y hay entidades puerta con su mapId cuyos p1/p2 coinciden con los bounds del portal (tolerancia 1px),
    // elimina esos portales del mapa para evitar paredes duplicadas en getAllWallSegments
    if (nEnt.type === 'map' && nEnt.mapData?.portals && nEnt.mapData.portals.length > 0) {
      const doorsForMap = doorEntities.filter((d) => d.mapId === nEnt.id && d.door);
      if (doorsForMap.length > 0) {
        const remainingPortals = nEnt.mapData.portals.filter((portal) => {
          if (!portal.bounds || portal.bounds.length < 2) return false;
          const b0 = portal.bounds[0];
          const b1 = portal.bounds[1];
          const hasMatchingDoor = doorsForMap.some((d) => {
            const p1 = d.door!.p1;
            const p2 = d.door!.p2;
            const direct = Math.hypot(p1.x - b0.x, p1.y - b0.y) <= 1 && Math.hypot(p2.x - b1.x, p2.y - b1.y) <= 1;
            const invert = Math.hypot(p1.x - b1.x, p1.y - b1.y) <= 1 && Math.hypot(p2.x - b0.x, p2.y - b0.y) <= 1;
            return direct || invert;
          });
          return !hasMatchingDoor;
        });

        nEnt = {
          ...nEnt,
          mapData: {
            ...nEnt.mapData,
            portals: remainingPortals
          }
        };
      }
    }

    // Migrar `roof.playerVisibility === 'revealed'` (legado) a `'revealed_fog'`
    if (nEnt.type === 'map' && Array.isArray(nEnt.mapData?.roofs) && nEnt.mapData.roofs.length > 0) {
      const needsRoofMigration = nEnt.mapData.roofs.some((r) => r.playerVisibility === 'revealed');
      if (needsRoofMigration) {
        nEnt = {
          ...nEnt,
          mapData: {
            ...nEnt.mapData,
            roofs: nEnt.mapData.roofs.map((r) =>
              r.playerVisibility === 'revealed'
                ? { ...r, playerVisibility: 'revealed_fog' as const }
                : r
            )
          }
        };
      }
    }

    return nEnt;
  });

  return {
      ...game,
      fog: {
        enabled: game.fog?.enabled ?? true,
        rememberExplored: game.fog?.rememberExplored ?? false,
        showFarLightsInLoS: game.fog?.showFarLightsInLoS ?? false,
        explored: (() => {
          const exp = game.fog?.explored;
          if (!exp || !Array.isArray(exp)) return [];
          if (!safeClip.validate(exp)) {
            const sanitized = safeClip.sanitize(exp);
            if (safeClip.validate(sanitized)) {
              console.warn('[normalizer] game.fog.explored corrupto fue reparado.');
              return sanitized;
            }
            console.warn('[normalizer] game.fog.explored corrupto e irrecuperable. Se reinicia a vacío.');
            return [];
          }
          return exp;
        })(),
        revealed: (() => {
          const rev = game.fog?.revealed;
          if (!rev || !Array.isArray(rev)) return [];
          if (!safeClip.validate(rev)) {
            const sanitized = safeClip.sanitize(rev);
            if (safeClip.validate(sanitized)) {
              console.warn('[normalizer] game.fog.revealed corrupto fue reparado.');
              return sanitized;
            }
            console.warn('[normalizer] game.fog.revealed corrupto e irrecuperable. Se reinicia a vacío.');
            return [];
          }
          return rev;
        })()
      },
      ambient: game.ambient ? {
        ...game.ambient,
        color: colorToHex(parseColor(game.ambient.color, 0xffffff).rgb)
      } : {
        preset: 'dusk',
        color: '#c84224',
        intensity: 60
      },
      grid: game.grid ? {
        ...game.grid,
        color: colorToHex(parseColor(game.grid.color, 0xffffff).rgb),
        wallsBlockMovement: Boolean(game.grid.wallsBlockMovement ?? false)
      } : {
        size: 70,
        color: '#ffffff',
        opacity: 0.25,
        visible: true,
        snapToGrid: true,
        wallsBlockMovement: false
      },
      weather: normalizeWeatherConfig(game.weather),
      music: {
        playlist: game.music?.playlist ?? [],
        currentTrackId: game.music?.currentTrackId ?? null,
        isPlaying: false, // Siempre pausado al iniciar
        volume: game.music?.volume ?? 0.8,
        loopTrack: game.music?.loopTrack ?? false
      },
      entities: normalizedEntities,
      playerCamera: (() => {
        let cam = game.playerCamera || { x: 0, y: 0, zoom: 1 };
        if (isPlayerCameraOutOfBounds(cam, normalizedEntities)) {
          const fitted = fitMapInViewport(normalizedEntities, game.playerViewport || { width: 1920, height: 1080 });
          if (fitted) {
            cam = fitted;
          }
        }
        return cam;
      })(),
      playerFrame: normalizePlayerFrame((game as any).playerFrame),
      tokenNameVisibility: (game.tokenNameVisibility === 'all' || game.tokenNameVisibility === 'none')
        ? game.tokenNameVisibility
        : 'master_only',
      playerRoofsMode:
        game.playerRoofsMode === 'hide_all' || game.playerRoofsMode === 'show_all'
          ? game.playerRoofsMode
          : 'auto',
      tokenStatusPosition: game.tokenStatusPosition === 'above' ? 'above' : 'center',
      showPartyStatusToPlayers: game.showPartyStatusToPlayers !== false,
      statusAnimationsEnabled: game.statusAnimationsEnabled !== false,
      statusAnimationsIntensity:
        game.statusAnimationsIntensity === 'low' || game.statusAnimationsIntensity === 'high'
          ? game.statusAnimationsIntensity
          : 'medium',
      attackAnimationsEnabled: game.attackAnimationsEnabled !== false,
      statusUsageCounts: (() => {
        const raw = (game as any).statusUsageCounts;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
        const clean: Record<string, number> = {};
        for (const [k, v] of Object.entries(raw)) {
          const key = typeof k === 'string' ? k.trim() : '';
          const num = Number(v);
          if (key && Number.isFinite(num) && num > 0) {
            clean[key] = Math.floor(num);
          }
        }
        return clean;
      })(),
      partyStatus: normalizePartyStatus(game.partyStatus),
      cloudSavedId: game.cloudSavedId ?? null,
      cloudSavedName: game.cloudSavedName ?? null,
      cloudSavedOwner: game.cloudSavedOwner ?? null,
      remotePlayersFrozen: Boolean(game.remotePlayersFrozen ?? false),
      onlineRoomOpen: Boolean(game.onlineRoomOpen ?? false),
      spotlight: normalizeSpotlight(game.spotlight),
      deathAnimations: normalizeDeathAnimations(game.deathAnimations),
      ...(game.playersScreenBlackout ? { playersScreenBlackout: true } : {})
    };
}
