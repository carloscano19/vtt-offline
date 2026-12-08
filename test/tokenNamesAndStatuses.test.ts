import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Container } from 'pixi.js';
import { normalizeGameState, normalizeEntity } from '../src/modules/persistence/normalizer';
import { useGameStore } from '../src/stores/useGameStore';
import { TokensLayer, STATUS_COLORS, STATUS_DEFAULT_CUSTOM_COLOR, getStatusFillColor } from '../src/pixi/layers/TokensLayer';
import { StatusEffectsLayer } from '../src/pixi/layers/StatusEffectsLayer';
import { Entity } from '../src/types/entity';

describe('Token Names and Compact Statuses (Bloque 6)', () => {
  it('normalizes tokenNameVisibility to master_only by default', () => {
    const raw: any = {
      id: 'g1',
      name: 'Game',
      entities: []
    };
    const normalized = normalizeGameState(raw);
    expect(normalized.tokenNameVisibility).toBe('master_only');
  });

  it('preserves hideName on normalized entities', () => {
    const rawEntity: any = {
      id: 'tok1',
      type: 'token',
      name: 'Goblin',
      x: 100,
      y: 100,
      hideName: true
    };
    const norm = normalizeEntity(rawEntity);
    expect(norm.hideName).toBe(true);
  });

  it('updates tokenNameVisibility in game store', () => {
    const store = useGameStore.getState();
    store.setTokenNameVisibility('all');
    expect(useGameStore.getState().game.tokenNameVisibility).toBe('all');
    store.setTokenNameVisibility('none');
    expect(useGameStore.getState().game.tokenNameVisibility).toBe('none');
    store.setTokenNameVisibility('master_only');
    expect(useGameStore.getState().game.tokenNameVisibility).toBe('master_only');
  });

  it('respects tokenNameVisibility and hideName in TokensLayer', async () => {
    const masterLayer = new TokensLayer(true);
    const playerLayer = new TokensLayer(false);

    const goblin: Entity = {
      id: 'goblin1',
      type: 'token',
      name: 'Goblin Oculto',
      x: 100,
      y: 100,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      locked: false,
      hideName: false
    };

    // 1. Con master_only (defecto)
    masterLayer.setTokenNameVisibility('master_only');
    await masterLayer.syncEntities([goblin], [], [], false, false, 70, 1, null);
    let masterContainer = (masterLayer as any).containerMap.get('goblin1');
    let nameText = masterContainer?.children.find((c: any) => c.text === 'Goblin Oculto');
    expect(nameText?.visible).toBe(true);

    playerLayer.setTokenNameVisibility('master_only');
    await playerLayer.syncEntities([goblin], [], [], false, false, 70, 1, null);
    let playerContainer = (playerLayer as any).containerMap.get('goblin1');
    nameText = playerContainer?.children.find((c: any) => c.text === 'Goblin Oculto');
    expect(nameText?.visible).toBe(false);

    // 2. Con 'all'
    playerLayer.setTokenNameVisibility('all');
    await playerLayer.syncEntities([goblin], [], [], false, false, 70, 1, null);
    playerContainer = (playerLayer as any).containerMap.get('goblin1');
    nameText = playerContainer?.children.find((c: any) => c.text === 'Goblin Oculto');
    expect(nameText?.visible).toBe(true);

    // 3. Con 'none'
    masterLayer.setTokenNameVisibility('none');
    await masterLayer.syncEntities([goblin], [], [], false, false, 70, 1, null);
    masterContainer = (masterLayer as any).containerMap.get('goblin1');
    nameText = masterContainer?.children.find((c: any) => c.text === 'Goblin Oculto');
    expect(nameText?.visible).toBe(false);

    // 4. Con hideName: true, nunca se muestra aunque sea 'all'
    const secretGoblin: Entity = { ...goblin, hideName: true };
    playerLayer.setTokenNameVisibility('all');
    await playerLayer.syncEntities([secretGoblin], [], [], false, false, 70, 1, null);
    playerContainer = (playerLayer as any).containerMap.get('goblin1');
    nameText = playerContainer?.children.find((c: any) => c.text === 'Goblin Oculto');
    expect(nameText?.visible).toBe(false);
  });

  it('renders one pill per status with distinct colors by type', async () => {
    const layer = new TokensLayer(true);
    const tokenWithStatuses: Entity = {
      id: 't_stat',
      type: 'token',
      name: 'Hero',
      x: 50,
      y: 50,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      locked: false,
      statuses: [
        { id: 's1', type: 'Aturdido', turnsRemaining: 3, visibleToPlayers: true },
        { id: 's2', type: 'Envenenado', turnsRemaining: 2, visibleToPlayers: true }
      ]
    };

    await layer.syncEntities([tokenWithStatuses], [], [], false, false, 70, 1, null);
    const cont = (layer as any).containerMap.get('t_stat');
    const statusesCont = cont?.children.find((c: any) => c.label === 'statuses');
    expect(statusesCont).toBeDefined();
    expect(statusesCont?.visible).toBe(true);

    // Una píldora por estado, cada una con su propio color
    const visiblePills = statusesCont.children.filter((c: any) => c.visible);
    expect(visiblePills.length).toBe(2);

    const pill1Text = visiblePills[0].children.find((c: any) => c.text !== undefined) as any;
    const pill2Text = visiblePills[1].children.find((c: any) => c.text !== undefined) as any;
    expect(pill1Text?.text).toBe('Atur 3');
    expect(pill2Text?.text).toBe('Env 2');

    // Dos estados distintos tienen colores distintos
    expect(visiblePills[0]._fillColor).toBe(STATUS_COLORS.Aturdido);
    expect(visiblePills[1]._fillColor).toBe(STATUS_COLORS.Envenenado);
    expect(visiblePills[0]._fillColor).not.toBe(visiblePills[1]._fillColor);

    // Verificar paleta diferenciada y gris para personalizados
    expect(getStatusFillColor('Sangrando')).toBe(STATUS_COLORS.Sangrando);
    expect(getStatusFillColor('Congelado')).toBe(STATUS_COLORS.Congelado);
    expect(getStatusFillColor('Quemado')).toBe(STATUS_COLORS.Quemado);
    expect(getStatusFillColor('Bendecido')).toBe(STATUS_COLORS.Bendecido);
    expect(getStatusFillColor('EstadoPersonalizado')).toBe(STATUS_DEFAULT_CUSTOM_COLOR);
    expect(new Set([
      getStatusFillColor('Sangrando'),
      getStatusFillColor('Envenenado'),
      getStatusFillColor('Aturdido'),
      getStatusFillColor('Congelado'),
      getStatusFillColor('Quemado'),
      getStatusFillColor('Bendecido'),
      getStatusFillColor('Personalizado')
    ]).size).toBe(7);
  });

  it('normalizes tokenStatusPosition to center by default and updates in store', () => {
    const raw: any = { id: 'g_st', name: 'Game', entities: [] };
    expect(normalizeGameState(raw).tokenStatusPosition).toBe('center');
    expect(normalizeGameState({ ...raw, tokenStatusPosition: 'above' }).tokenStatusPosition).toBe('above');

    const store = useGameStore.getState();
    store.setTokenStatusPosition('above');
    expect(useGameStore.getState().game.tokenStatusPosition).toBe('above');
    store.setTokenStatusPosition('center');
    expect(useGameStore.getState().game.tokenStatusPosition).toBe('center');
  });

  it('renders compact centered statuses in 3 tiers top-to-bottom (top, middle, bottom), switches to above reusing cached GPU nodes', async () => {
    const layer = new TokensLayer(true);
    const token: Entity = {
      id: 't_stat_large',
      type: 'token',
      name: 'Paladín',
      x: 100,
      y: 100,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      locked: false,
      statuses: [
        { id: 's1', type: 'Sangrando', turnsRemaining: 3, visibleToPlayers: true }
      ]
    };

    // 1. Por defecto ('center'): píldora ~20 % más compacta (13 px en grid 70, zoom 1) en el tercio superior
    await layer.syncEntities([token], [], [], false, false, 70, 1, null);
    const statusesCont = layer.getStatusPillsContainer('t_stat_large') as any;
    expect(statusesCont.x).toBe(0);
    expect(statusesCont.y).toBe(0);

    const badgeItem = statusesCont.children[0];
    const bgRef = badgeItem.children[0];
    const textRef = badgeItem.children[1];
    expect(textRef.style.fontSize).toBeGreaterThanOrEqual(12);
    expect(textRef.style.fontSize).toBeLessThanOrEqual(14);
    // 1.er estado: en el tercio superior (y < 0)
    expect(badgeItem.y).toBeLessThan(-15);

    // 2. Cambiar a 'above' ("Arriba del token"): sube encima del token y reutiliza el mismo Text/Graphics sin fugas
    layer.setTokenStatusPosition('above');
    await layer.syncEntities([token], [], [], false, false, 70, 1, null);
    expect(statusesCont.y).toBeLessThan(-30);
    expect(statusesCont.children[0]).toBe(badgeItem);
    expect(statusesCont.children[0].children[0]).toBe(bgRef);
    expect(statusesCont.children[0].children[1]).toBe(textRef);

    // 3. Con 3 estados distintos en modo 'center': niveles 1 (arriba), 2 (medio) y 3 (abajo) en orden de llegada
    layer.setTokenStatusPosition('center');
    const multiStatusToken: Entity = {
      ...token,
      statuses: [
        { id: 's1', type: 'Sangrando', turnsRemaining: 3, visibleToPlayers: true },
        { id: 's2', type: 'Congelado', turnsRemaining: 1, visibleToPlayers: true },
        { id: 's3', type: 'MiEstadoCustom', turnsRemaining: 4, visibleToPlayers: true }
      ]
    };
    await layer.syncEntities([multiStatusToken], [], [], false, false, 70, 1, null);
    expect(statusesCont.x).toBe(0);
    expect(statusesCont.y).toBe(0);

    const visible3 = statusesCont.children.filter((c: any) => c.visible);
    expect(visible3.length).toBe(3);
    // Primera píldora reutiliza los mismos nodos GPU creados al principio
    expect(visible3[0]).toBe(badgeItem);
    expect(visible3[0].children[1]).toBe(textRef);
    expect(visible3[0]._fillColor).toBe(STATUS_COLORS.Sangrando);
    expect(visible3[1]._fillColor).toBe(STATUS_COLORS.Congelado);
    expect(visible3[2]._fillColor).toBe(STATUS_DEFAULT_CUSTOM_COLOR);

    // Nivel 1 (1.er estado) arriba, Nivel 2 en el centro, Nivel 3 abajo (y1 < y2 < y3)
    expect(visible3[0].y).toBeLessThan(visible3[1].y);
    expect(visible3[1].y).toBeLessThan(visible3[2].y);
    expect(visible3[0].y).toBeLessThan(-15);
    expect(visible3[2].y).toBeGreaterThan(0);

    // Si baja de 3 a 1 estado, las píldoras sobrantes se ocultan (sin destruir ni recrear en cada sync)
    await layer.syncEntities([token], [], [], false, false, 70, 1, null);
    expect(statusesCont.children.filter((c: any) => c.visible).length).toBe(1);
    expect(statusesCont.children[0]).toBe(badgeItem);
  });

  it('caps centered pills at 3 tiers and appends "+N" on the bottom (3rd) pill from the 4th status onward while respecting above mode', async () => {
    const layer = new TokensLayer(true);
    const fiveStatusToken: Entity = {
      id: 't_stat_overflow',
      type: 'token',
      name: 'Mago',
      x: 120,
      y: 120,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      locked: false,
      statuses: [
        { id: 's1', type: 'Sangrando', turnsRemaining: 2, visibleToPlayers: true },
        { id: 's2', type: 'Congelado', turnsRemaining: 3, visibleToPlayers: true },
        { id: 's3', type: 'Quemado', turnsRemaining: 4, visibleToPlayers: true },
        { id: 's4', type: 'Envenenado', turnsRemaining: 5, visibleToPlayers: true },
        { id: 's5', type: 'Dormido', turnsRemaining: null, visibleToPlayers: true }
      ]
    };

    // Con 5 estados en 'center': solo 3 píldoras de arriba abajo; la píldora de abajo muestra "Quem +2"
    await layer.syncEntities([fiveStatusToken], [], [], false, false, 70, 1, null);
    const statusesCont = layer.getStatusPillsContainer('t_stat_overflow') as any;
    const visibleCentered = statusesCont.children.filter((c: any) => c.visible);
    expect(visibleCentered.length).toBe(3);

    const t1 = visibleCentered[0].children.find((c: any) => c.text !== undefined) as any;
    const t2 = visibleCentered[1].children.find((c: any) => c.text !== undefined) as any;
    const t3 = visibleCentered[2].children.find((c: any) => c.text !== undefined) as any;
    expect(t1?.text).toBe('Sangr 2');
    expect(t2?.text).toBe('Cong 3');
    expect(t3?.text).toBe('Quem +2');
    // "+2" está en la píldora de abajo (mayor Y que las otras dos)
    expect(visibleCentered[0].y).toBeLessThan(visibleCentered[1].y);
    expect(visibleCentered[1].y).toBeLessThan(visibleCentered[2].y);
    expect(visibleCentered[2].y).toBeGreaterThan(0);

    // Con 4 estados: la píldora de abajo muestra "Quem +1"
    const fourStatusToken: Entity = {
      ...fiveStatusToken,
      statuses: fiveStatusToken.statuses!.slice(0, 4)
    };
    await layer.syncEntities([fourStatusToken], [], [], false, false, 70, 1, null);
    const visibleFour = statusesCont.children.filter((c: any) => c.visible);
    expect(visibleFour.length).toBe(3);
    expect((visibleFour[2].children.find((c: any) => c.text !== undefined) as any)?.text).toBe('Quem +1');
    expect(visibleFour[2].y).toBeGreaterThan(visibleFour[1].y);

    // En modo 'above' ("estados encima del token"): respeta la opción mostrando todas las píldoras arriba
    layer.setTokenStatusPosition('above');
    await layer.syncEntities([fiveStatusToken], [], [], false, false, 70, 1, null);
    const visibleAbove = statusesCont.children.filter((c: any) => c.visible);
    expect(visibleAbove.length).toBe(5);
    expect(statusesCont.y).toBeLessThan(-30);
  });

  it('mounts status pills in a dedicated layer above StatusEffectsLayer that follows token position, visibility and cleanup', async () => {
    // 1. Verificar el orden real en PixiRenderer.ts: statusPillsLayer se añade después de statusEffectsLayer y antes de fogLayer
    const rendererSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pixi/PixiRenderer.ts'),
      'utf-8'
    );
    const idxEffects = rendererSource.indexOf('this.worldContainer.addChild(this.statusEffectsLayer)');
    const idxPills = rendererSource.indexOf('this.worldContainer.addChild(this.statusPillsLayer)');
    const idxFog = rendererSource.indexOf('this.worldContainer.addChild(this.fogLayer)');
    expect(idxEffects).toBeGreaterThan(-1);
    expect(idxPills).toBeGreaterThan(idxEffects);
    expect(idxFog).toBeGreaterThan(idxPills);
    expect(rendererSource).toContain('this.tokensLayer.setStatusPillsLayer(this.statusPillsLayer)');

    // 2. Comprobar jerarquía PixiJS en vivo: píldoras en statusPillsLayer (por encima de statusEffectsLayer)
    const world = new Container();
    const tokensLayer = new TokensLayer(true);
    const statusEffectsLayer = new StatusEffectsLayer(true);
    const statusPillsLayer = new Container();
    world.addChild(tokensLayer);
    world.addChild(statusEffectsLayer);
    world.addChild(statusPillsLayer);
    tokensLayer.setStatusPillsLayer(statusPillsLayer);

    expect(world.getChildIndex(statusPillsLayer)).toBeGreaterThan(world.getChildIndex(statusEffectsLayer));

    const tok: Entity = {
      id: 't_overlay',
      type: 'token',
      name: 'Guerrero',
      x: 220,
      y: 340,
      rotation: 0.4,
      scaleX: 1,
      scaleY: 1,
      zIndex: 15,
      visibleToPlayers: true,
      locked: false,
      statuses: [
        { id: 's1', type: 'Sangrando', turnsRemaining: 2, visibleToPlayers: true }
      ]
    };

    await tokensLayer.syncEntities([tok], [], [], false, false, 70, 1, null);
    const pillsCont = tokensLayer.getStatusPillsContainer('t_overlay')!;
    expect(pillsCont).toBeDefined();
    expect(pillsCont.parent).toBe(statusPillsLayer);
    expect(pillsCont.visible).toBe(true);
    expect(pillsCont.x).toBe(220);
    expect(pillsCont.y).toBe(340);

    // Sigue al token al moverlo
    await tokensLayer.syncEntities([{ ...tok, x: 410, y: 185 }], [], [], false, false, 70, 1, null);
    expect(pillsCont.x).toBe(410);
    expect(pillsCont.y).toBe(185);

    // En modo 'above' sube por encima del borde superior del token en coordenadas del mundo
    tokensLayer.setTokenStatusPosition('above');
    await tokensLayer.syncEntities([{ ...tok, x: 410, y: 185 }], [], [], false, false, 70, 1, null);
    expect(pillsCont.x).toBe(410);
    expect(pillsCont.y).toBeLessThan(185 - 30);

    // Al ocultar el token en vista previa de jugadores, también se ocultan las píldoras
    await tokensLayer.syncEntities([{ ...tok, visibleToPlayers: false }], [], [], true, false, 70, 1, null);
    expect(tokensLayer.getStatusPillsContainer('t_overlay')).toBeNull();
    expect(statusPillsLayer.children.length).toBe(0);
  });
});
