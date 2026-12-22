import { beforeEach, describe, expect, it } from 'vitest';
import {
  computeEffectScaleForZoneRadius,
  computeZoneRadiusFromEffectScale,
  createEffectZoneEntity,
  findTokensInsideEffectRange,
  findTokensInsideEffectZone,
  formatZoneMeasure,
  getEffectRangeSquares,
  getEffectVisualBaseRadiusPx,
  isPointInsideEffectZone
} from '../src/modules/effects/effectZones';
import { EffectZonesLayer } from '../src/pixi/layers/EffectZonesLayer';
import { GizmoLayer } from '../src/pixi/layers/GizmoLayer';
import { findEntityAtPosition, TYPE_PRIORITY } from '../src/pixi/utils/hitTesting';
import { normalizeEntity, normalizeGameState } from '../src/modules/persistence/normalizer';
import { useGameStore } from '../src/stores/useGameStore';
import type { Entity } from '../src/types/entity';

const GRID = 100;

function makeToken(id: string, x: number, y: number, name = id): Entity {
  return normalizeEntity({
    id,
    type: 'token',
    name,
    x,
    y,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    side: 'enemigo'
  });
}

describe('Cambio 1: Zona de efecto (círculo y cono) y detección de afectados', () => {
  beforeEach(() => {
    useGameStore.getState().setGame(
      normalizeGameState({
        id: 'game_zones',
        name: 'Test Zonas',
        grid: { size: GRID, enabled: true, color: '#ffffff', opacity: 0.25, snap: true },
        entities: []
      })
    );
  });

  it('1. Crea zonas de círculo y cono con medidas redondeadas a 0,5 y formato legible en pies', () => {
    const circle = createEffectZoneEntity({
      shape: 'circle',
      x: 300,
      y: 300,
      radiusSquares: 3,
      color: '#94a3b8',
      label: 'Humo somnífero'
    });
    expect(circle.type).toBe('zone');
    expect(circle.visibleToPlayers).toBe(true);
    expect(circle.zone?.shape).toBe('circle');
    expect(circle.zone?.radiusSquares).toBe(3);
    expect(formatZoneMeasure(circle.zone!)).toBe('Radio 3 casillas · 15 pies');

    const cone = createEffectZoneEntity({
      shape: 'cone',
      x: 100,
      y: 100,
      lengthSquares: 4.3, // se redondea a 4,5
      angleDeg: 60,
      directionDeg: 45,
      color: '#38bdf8',
      label: 'Grito helado'
    });
    expect(cone.zone?.shape).toBe('cone');
    expect(cone.zone?.lengthSquares).toBe(4.5);
    expect(formatZoneMeasure(cone.zone!)).toBe('Cono 4,5 casillas · 23 pies · 60°');
  });

  it('2. Detecta tokens dentro de círculo y cono (incluyendo límite exacto del cono y cruce por 0°/360°)', () => {
    const circle = createEffectZoneEntity({
      shape: 'circle',
      x: 500,
      y: 500,
      radiusSquares: 2 // 200 px
    });

    const tIn = makeToken('t_in', 600, 500); // dist 100 <= 200
    const tEdge = makeToken('t_edge', 700, 500); // dist 200 <= 200
    const tOut = makeToken('t_out', 705, 500); // dist 205 > 200

    const affectedCircle = findTokensInsideEffectZone(circle, [tIn, tEdge, tOut], GRID);
    expect(affectedCircle.map((t) => t.id)).toEqual(['t_in', 't_edge']);

    // Cono apuntando a 0° (derecha), largo 4 casillas (400 px), apertura 60° (-30° .. +30°)
    const cone = createEffectZoneEntity({
      shape: 'cone',
      x: 200,
      y: 200,
      lengthSquares: 4,
      angleDeg: 60,
      directionDeg: 0
    });

    const tAxis = makeToken('t_axis', 500, 200); // 0°, dist 300 -> dentro
    // Exactamente en el límite de +30° a dist 200: dx = 200*cos(30°)=173.205, dy = 200*sin(30°)=100
    const tLimit = makeToken('t_limit', 200 + 200 * Math.cos(Math.PI / 6), 200 + 100);
    // Fuera del ángulo (+35°)
    const tOutAngle = makeToken(
      't_out_angle',
      200 + 200 * Math.cos((35 * Math.PI) / 180),
      200 + 200 * Math.sin((35 * Math.PI) / 180)
    );
    // Dentro del ángulo pero fuera del largo (dist 420 > 400)
    const tOutLen = makeToken('t_out_len', 620, 200);
    // Detrás del origen
    const tBehind = makeToken('t_behind', 150, 200);

    expect(isPointInsideEffectZone(tLimit.x, tLimit.y, cone, GRID)).toBe(true);
    expect(isPointInsideEffectZone(tOutAngle.x, tOutAngle.y, cone, GRID)).toBe(false);
    expect(isPointInsideEffectZone(tOutLen.x, tOutLen.y, cone, GRID)).toBe(false);
    expect(isPointInsideEffectZone(tBehind.x, tBehind.y, cone, GRID)).toBe(false);

    const affectedCone = findTokensInsideEffectZone(
      cone,
      [tAxis, tLimit, tOutAngle, tOutLen, tBehind],
      GRID
    );
    expect(affectedCone.map((t) => t.id)).toEqual(['t_axis', 't_limit']);
  });

  it('3. Visibilidad para jugadores en EffectZonesLayer (oculta si visibleToPlayers=false en TV/jugadores)', () => {
    const hiddenZone = createEffectZoneEntity({
      id: 'z_hidden',
      shape: 'circle',
      x: 300,
      y: 300,
      radiusSquares: 2,
      visibleToPlayers: false
    });

    const masterLayer = new EffectZonesLayer(true);
    const playerLayer = new EffectZonesLayer(false);

    masterLayer.syncEntities([hiddenZone], GRID, [], false);
    playerLayer.syncEntities([hiddenZone], GRID, [], false);

    // En máster es visible (semitransparente) y en jugadores está oculta
    expect(masterLayer.children[0].visible).toBe(true);
    expect(masterLayer.children[0].alpha).toBeLessThan(1);
    expect(playerLayer.children[0].visible).toBe(false);

    // Al activar visibleToPlayers vuelve a ser visible para jugadores
    const visibleZone = { ...hiddenZone, visibleToPlayers: true };
    playerLayer.syncEntities([visibleZone], GRID, [], false);
    expect(playerLayer.children[0].visible).toBe(true);

    masterLayer.dispose();
    playerLayer.dispose();
  });

  it('4. Zona enganchada a un efecto: sincroniza radio ↔ escala y movimiento en ambos sentidos', () => {
    const fogEffect: Entity = {
      id: 'eff_fog_1',
      type: 'effect',
      name: 'Niebla baja',
      x: 400,
      y: 400,
      rotation: 0,
      scaleX: 2,
      scaleY: 2,
      zIndex: 25,
      visibleToPlayers: true,
      effect: {
        preset: 'fog_low',
        color: '#cbd5e1',
        intensity: 1,
        emitsLight: false,
        lightRadius: 0
      }
    };

    const zone = createEffectZoneEntity({
      id: 'zone_fog_1',
      shape: 'circle',
      x: 400,
      y: 400,
      radiusSquares: 2,
      attachedEffectId: fogEffect.id
    });

    const store = useGameStore.getState();
    store.addEntity(fogEffect);
    store.addEntity(zone);

    // 4a. Cambiar radio de la zona a 3 casillas (300 px) → escala del efecto se ajusta a 300 / baseRadius(45)
    const expectedScale = computeEffectScaleForZoneRadius(fogEffect, 3, GRID);
    expect(expectedScale).toBeCloseTo(300 / getEffectVisualBaseRadiusPx(fogEffect), 3);

    store.updateEntity(zone.id, { zone: { ...zone.zone!, radiusSquares: 3 } }, true);
    let effAfter = useGameStore.getState().game.entities.find((e) => e.id === fogEffect.id)!;
    expect(effAfter.scaleX).toBeCloseTo(expectedScale, 3);
    expect(effAfter.scaleY).toBeCloseTo(expectedScale, 3);

    // 4b. Mover el efecto → la zona se mueve con él
    store.updateEntity(fogEffect.id, { x: 650, y: 720 }, true);
    let zoneAfter = useGameStore.getState().game.entities.find((e) => e.id === zone.id)!;
    expect(zoneAfter.x).toBe(650);
    expect(zoneAfter.y).toBe(720);

    // 4c. Cambiar tamaño del efecto manualmente con tiradores → actualiza radio de la zona
    const scaleFor5Sq = computeEffectScaleForZoneRadius(fogEffect, 5, GRID);
    store.updateEntity(fogEffect.id, { scaleX: scaleFor5Sq, scaleY: scaleFor5Sq }, true);
    zoneAfter = useGameStore.getState().game.entities.find((e) => e.id === zone.id)!;
    expect(zoneAfter.zone?.radiusSquares).toBe(
      computeZoneRadiusFromEffectScale({ ...fogEffect, scaleX: scaleFor5Sq, scaleY: scaleFor5Sq }, GRID)
    );
    expect(zoneAfter.zone?.radiusSquares).toBe(5);
  });

  it('5. Persistencia: guardar y cargar conserva todas las propiedades de la zona (retrocompatible)', () => {
    const zone = createEffectZoneEntity({
      id: 'zone_persist',
      shape: 'cone',
      x: 250,
      y: 350,
      lengthSquares: 4.5,
      angleDeg: 75,
      directionDeg: 135,
      color: '#f97316',
      label: 'Aliento de fuego',
      visibleToPlayers: true,
      suggestedStatus: 'Quemado'
    });

    const raw = normalizeGameState({
      id: 'game_persist_zone',
      name: 'Partida con zonas',
      entities: [zone]
    });
    const roundTrip = normalizeGameState(JSON.parse(JSON.stringify(raw)));
    const loaded = roundTrip.entities.find((e) => e.id === 'zone_persist')!;

    expect(loaded.type).toBe('zone');
    expect(loaded.visibleToPlayers).toBe(true);
    expect(loaded.zone?.shape).toBe('cone');
    expect(loaded.zone?.lengthSquares).toBe(4.5);
    expect(loaded.zone?.angleDeg).toBe(75);
    expect(loaded.zone?.directionDeg).toBe(135);
    expect(loaded.zone?.color).toBe('#f97316');
    expect(loaded.zone?.label).toBe('Aliento de fuego');
    expect(loaded.zone?.suggestedStatus).toBe('Quemado');
  });

  it('6. Alcance directo en efecto (rangeSquares): poner alcance 3 ajusta escala, Afectados usa ese alcance y partidas antiguas cargan bien', () => {
    // Partida antigua sin rangeSquares carga sin errores
    const legacyEffect: Entity = {
      id: 'eff_legacy_fog',
      type: 'effect',
      name: 'Niebla antigua',
      x: 500,
      y: 500,
      rotation: 0,
      scaleX: 2,
      scaleY: 2,
      zIndex: 25,
      visibleToPlayers: true,
      effect: {
        preset: 'fog_low',
        color: '#cbd5e1',
        intensity: 80,
        speed: 1,
        emitsLight: false,
        baseLightRadius: 0
      }
    };
    const loadedLegacy = normalizeGameState({
      id: 'g_legacy',
      name: 'Partida antigua',
      entities: [legacyEffect]
    });
    expect(loadedLegacy.entities[0].effect?.rangeSquares).toBeUndefined();

    // Poner alcance 3 casillas en el efecto ajusta la escala y guarda rangeSquares
    const store = useGameStore.getState();
    store.addEntity(legacyEffect);
    const expectedScale = computeEffectScaleForZoneRadius(legacyEffect, 3, GRID);
    store.updateEntity(
      legacyEffect.id,
      {
        scaleX: expectedScale,
        scaleY: expectedScale,
        effect: { ...legacyEffect.effect!, rangeSquares: 3 }
      },
      true
    );

    const updatedEff = useGameStore.getState().game.entities.find((e) => e.id === legacyEffect.id)!;
    expect(updatedEff.effect?.rangeSquares).toBe(3);
    expect(updatedEff.scaleX).toBeCloseTo(300 / getEffectVisualBaseRadiusPx(legacyEffect), 3);

    // Afectados usa ese alcance (3 casillas = 300 px)
    const tokInside = makeToken('tok_in', 750, 500); // dist 250 <= 300
    const tokOutside = makeToken('tok_out', 850, 500); // dist 350 > 300
    const affected = findTokensInsideEffectRange(updatedEff, [updatedEff, tokInside, tokOutside], GRID);
    expect(affected.map((t) => t.id)).toEqual(['tok_in']);
  });

  it('7. Borrar un efecto elimina sus zonas legacy enganchadas y en hit-testing la zona tiene prioridad sobre efectos', () => {
    const eff: Entity = {
      id: 'eff_del',
      type: 'effect',
      name: 'Humo',
      x: 300,
      y: 300,
      rotation: 0,
      scaleX: 2,
      scaleY: 2,
      zIndex: 25,
      visibleToPlayers: true,
      effect: {
        preset: 'smoke_dense',
        color: '#334155',
        intensity: 80,
        speed: 1,
        emitsLight: false,
        baseLightRadius: 0
      }
    };
    const attachedZone = createEffectZoneEntity({
      id: 'zone_attached_del',
      shape: 'circle',
      x: 300,
      y: 300,
      radiusSquares: 2,
      attachedEffectId: eff.id
    });
    const looseZone = createEffectZoneEntity({
      id: 'zone_loose',
      shape: 'circle',
      x: 300,
      y: 300,
      radiusSquares: 2
    });

    // Hit-testing: zona suelta tiene prioridad sobre efectos para poder seleccionarla y borrarla
    expect(TYPE_PRIORITY.zone).toBeGreaterThan(TYPE_PRIORITY.effect);
    const hit = findEntityAtPosition([eff, looseZone], { x: 300, y: 300 }, 1);
    expect(hit?.id).toBe('zone_loose');

    // Borrar el efecto borra también su zona enganchada, pero mantiene la zona suelta
    const store = useGameStore.getState();
    store.addEntity(eff);
    store.addEntity(attachedZone);
    store.addEntity(looseZone);
    store.removeEntities([eff.id]);

    const remainingIds = useGameStore.getState().game.entities.map((e) => e.id);
    expect(remainingIds).not.toContain(eff.id);
    expect(remainingIds).not.toContain(attachedZone.id);
    expect(remainingIds).toContain(looseZone.id);
  });

  it('8. Efecto importado (assetId): alcance por defecto 2, no cambia escala y escalar a mano no recalcula rangeSquares; procedural sí', () => {
    const importedEff: Entity = {
      id: 'eff_imported',
      type: 'effect',
      name: 'Fuego importado',
      assetId: 'asset_fire_jb2a',
      x: 400,
      y: 400,
      rotation: 0,
      scaleX: 1.2,
      scaleY: 1.2,
      zIndex: 25,
      visibleToPlayers: true,
      effect: {
        preset: 'fire_small',
        color: '#ffffff',
        intensity: 100,
        speed: 1,
        emitsLight: false,
        baseLightRadius: 0
      }
    };

    // Por defecto devuelve 2 casillas sin deducir de la escala
    expect(getEffectRangeSquares(importedEff, GRID)).toBe(2);

    const store = useGameStore.getState();
    store.addEntity(importedEff);

    // Cambiar rangeSquares a 3 en un efecto importado NO toca scaleX/scaleY
    store.updateEntity(
      importedEff.id,
      { effect: { ...importedEff.effect!, rangeSquares: 3 } },
      true
    );
    let curr = useGameStore.getState().game.entities.find((e) => e.id === importedEff.id)!;
    expect(curr.effect?.rangeSquares).toBe(3);
    expect(curr.scaleX).toBe(1.2);
    expect(curr.scaleY).toBe(1.2);

    // Escalar manualmente el efecto importado NO recalcula rangeSquares
    store.updateEntity(importedEff.id, { scaleX: 2.8, scaleY: 2.8 }, true);
    curr = useGameStore.getState().game.entities.find((e) => e.id === importedEff.id)!;
    expect(curr.scaleX).toBe(2.8);
    expect(curr.effect?.rangeSquares).toBe(3);

    // En cambio, un efecto procedural SÍ actualiza rangeSquares al escalarse manualmente
    const procEff: Entity = {
      id: 'eff_proc',
      type: 'effect',
      name: 'Niebla procedural',
      x: 200,
      y: 200,
      rotation: 0,
      scaleX: 2,
      scaleY: 2,
      zIndex: 25,
      visibleToPlayers: true,
      effect: {
        preset: 'fog_low',
        color: '#cbd5e1',
        intensity: 80,
        speed: 1,
        emitsLight: false,
        baseLightRadius: 0,
        rangeSquares: 2
      }
    };
    store.addEntity(procEff);
    const scale4 = computeEffectScaleForZoneRadius(procEff, 4, GRID);
    store.updateEntity(procEff.id, { scaleX: scale4, scaleY: scale4 }, true);
    const currProc = useGameStore.getState().game.entities.find((e) => e.id === procEff.id)!;
    expect(currProc.effect?.rangeSquares).toBe(4);
  });

  it('9. Aro de alcance en GizmoLayer: con escala 0,17 y rangeSquares 5 está centrado en (x, y) y mide 5 * gridSize', () => {
    const eff: Entity = {
      id: 'eff_ring_test',
      type: 'effect',
      name: 'Fuego escalado',
      x: 640,
      y: 420,
      rotation: 0.7,
      scaleX: 0.17,
      scaleY: 0.17,
      zIndex: 25,
      visibleToPlayers: true,
      effect: {
        preset: 'fire_large',
        color: '#ff7700',
        intensity: 80,
        speed: 1,
        emitsLight: false,
        baseLightRadius: 0,
        rangeSquares: 5
      }
    };

    const gizmo = new GizmoLayer(true);
    gizmo.update([eff], [eff], 1, GRID);

    // coneGfx (primer hijo) está en coordenadas del mundo sin la transformación del efecto
    const coneGfx = gizmo.children[0] as any;
    expect(coneGfx.x).toBe(0);
    expect(coneGfx.y).toBe(0);
    expect(coneGfx.scale.x).toBe(1);
    expect(coneGfx.scale.y).toBe(1);

    const bounds = coneGfx.getLocalBounds();
    const expectedRadius = 5 * GRID; // 500 px
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;
    const measuredRadiusX = (bounds.maxX - bounds.minX) / 2;
    const measuredRadiusY = (bounds.maxY - bounds.minY) / 2;

    expect(centerX).toBeCloseTo(eff.x, 0);
    expect(centerY).toBeCloseTo(eff.y, 0);
    expect(measuredRadiusX).toBeGreaterThan(expectedRadius - 5);
    expect(measuredRadiusX).toBeLessThan(expectedRadius + 5);
    expect(measuredRadiusY).toBeGreaterThan(expectedRadius - 5);
    expect(measuredRadiusY).toBeLessThan(expectedRadius + 5);
  });
});
