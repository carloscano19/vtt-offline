import { describe, it, expect, beforeEach } from 'vitest';
import { Container } from 'pixi.js';
import fs from 'fs';
import path from 'path';
import { TokensLayer } from '../src/pixi/layers/TokensLayer';
import { EffectsLayer } from '../src/pixi/layers/EffectsLayer';
import { findEntityAtPosition } from '../src/pixi/utils/hitTesting';
import { useGameStore } from '../src/stores/useGameStore';
import { Entity } from '../src/types/entity';
import { CameraState, ExploredMultiPolygon } from '../src/types/game';

function makeToken(overrides: Partial<Entity> & { id: string }): Entity {
  return {
    type: 'token',
    side: 'jugador',
    name: overrides.id,
    x: 100,
    y: 100,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    locked: false,
    visibleToPlayers: true,
    ...overrides
  };
}

function makeTrapEffect(overrides: Partial<Entity> & { id: string }): Entity {
  return {
    type: 'effect',
    name: overrides.id,
    x: 100,
    y: 100,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 25,
    locked: false,
    visibleToPlayers: true,
    opacity: 1,
    effect: {
      preset: 'spike_trap',
      color: '#cbd5e1',
      intensity: 1,
      speed: 1,
      radius: 40
    },
    ...overrides
  };
}

describe('Bloque 3 — Orden real de capas entre tokens y trampas/efectos', () => {
  const camera: CameraState = { x: 100, y: 100, zoom: 1 };
  const visibleSquare: ExploredMultiPolygon = [
    [[[-200, -200], [400, -200], [400, 400], [-200, 400]]]
  ];

  beforeEach(() => {
    useGameStore.getState().resetGame();
  });

  it('1. bringEntityToFront y sendEntityToBack ordenan realmente un PJ por encima o debajo de una trampa en playfieldLayer y en clics', () => {
    const playfield = new Container();
    playfield.sortableChildren = true;

    const tokensLayer = new TokensLayer(true);
    const effectsLayer = new EffectsLayer(true);
    tokensLayer.setPlayfieldLayer(playfield);
    effectsLayer.setPlayfieldLayer(playfield);

    const store = useGameStore.getState();
    store.addEntity(makeToken({ id: 'pj_1', name: 'Guerrero', zIndex: 10 }));
    store.addEntity(makeTrapEffect({ id: 'trap_1', name: 'Pinchos', zIndex: 25 }));

    const syncBoth = () => {
      const ents = useGameStore.getState().game.entities;
      tokensLayer.syncEntities(ents, [], [], false, false, 70, 1);
      effectsLayer.update(ents, camera, 1920, 1080, 0.016, false, false, undefined);
      playfield.sortChildren();
      return ents;
    };

    // Inicialmente la trampa (z=25) está encima del PJ (z=10)
    let ents = syncBoth();
    expect(playfield.children.length).toBe(2);
    expect(playfield.children[0].zIndex).toBe(10);
    expect(playfield.children[1].zIndex).toBe(25);
    expect(findEntityAtPosition(ents, { x: 100, y: 100 }, 1)?.id).toBe('trap_1');

    // Traer el PJ arriba: ahora PJ queda por encima de la trampa visualmente y gana el clic
    useGameStore.getState().bringEntityToFront('pj_1');
    ents = syncBoth();
    const pjAfterUp = ents.find((e) => e.id === 'pj_1')!;
    const trapAfterUp = ents.find((e) => e.id === 'trap_1')!;
    expect(pjAfterUp.zIndex!).toBeGreaterThan(trapAfterUp.zIndex!);
    expect(playfield.children[1].label).toBe('pj_1');
    expect(findEntityAtPosition(ents, { x: 100, y: 100 }, 1)?.id).toBe('pj_1');

    // Enviar el PJ abajo: vuelve debajo de la trampa (pero zIndex >= 1, encima de mapas z=0)
    useGameStore.getState().sendEntityToBack('pj_1');
    ents = syncBoth();
    const pjAfterDown = ents.find((e) => e.id === 'pj_1')!;
    expect(pjAfterDown.zIndex!).toBeGreaterThanOrEqual(1);
    expect(pjAfterDown.zIndex!).toBeLessThan(ents.find((e) => e.id === 'trap_1')!.zIndex!);
    expect(playfield.children[0].label).toBe('pj_1');
    expect(findEntityAtPosition(ents, { x: 100, y: 100 }, 1)?.id).toBe('trap_1');

    // Deshacer (undo) restaura el estado anterior (PJ arriba de nuevo)
    useGameStore.getState().undo();
    ents = syncBoth();
    expect(playfield.children[1].label).toBe('pj_1');
  });

  it('2. La pantalla de la tele (isMaster=false) respeta exactamente el mismo orden zIndex entre tokens y trampas', () => {
    const tvPlayfield = new Container();
    tvPlayfield.sortableChildren = true;

    const tvTokensLayer = new TokensLayer(false);
    const tvEffectsLayer = new EffectsLayer(false);
    tvTokensLayer.setPlayfieldLayer(tvPlayfield);
    tvEffectsLayer.setPlayfieldLayer(tvPlayfield);

    const pjAbove = makeToken({ id: 'tv_pj', zIndex: 30, visibleToPlayers: true });
    const trapBelow = makeTrapEffect({ id: 'tv_trap', zIndex: 15, visibleToPlayers: true });

    tvTokensLayer.syncEntities([pjAbove, trapBelow], [], [], false, true, 70, 1, visibleSquare);
    tvEffectsLayer.update([pjAbove, trapBelow], camera, 1920, 1080, 0.016, false, true, visibleSquare);
    tvPlayfield.sortChildren();

    expect(tvPlayfield.children.length).toBe(2);
    expect(tvPlayfield.children[0].zIndex).toBe(15);
    expect(tvPlayfield.children[1].label).toBe('tv_pj');
    expect(tvPlayfield.children[1].zIndex).toBe(30);
  });

  it('3. La capa de resaltado (highlightInDarkness) sigue moviendo tokens y efectos a highlightLayer y regresándolos a playfieldLayer', () => {
    const playfield = new Container();
    playfield.sortableChildren = true;
    const highlight = new Container();
    highlight.sortableChildren = true;

    const tokensLayer = new TokensLayer(true);
    const effectsLayer = new EffectsLayer(true);
    tokensLayer.setPlayfieldLayer(playfield);
    tokensLayer.setHighlightLayer(highlight);
    effectsLayer.setPlayfieldLayer(playfield);
    effectsLayer.setHighlightLayer(highlight);

    const pj = makeToken({ id: 'hl_pj', zIndex: 30, highlightInDarkness: true });
    const fire = makeTrapEffect({ id: 'hl_fire', zIndex: 20, highlightInDarkness: true });

    tokensLayer.syncEntities([pj, fire], [], [], false, false, 70, 1);
    effectsLayer.update([pj, fire], camera, 1920, 1080, 0.016, false, false, undefined);
    highlight.sortChildren();

    expect(playfield.children.length).toBe(0);
    expect(highlight.children.length).toBe(2);
    // También respetan zIndex dentro de highlightLayer
    expect(highlight.children[0].zIndex).toBe(20);
    expect(highlight.children[1].label).toBe('hl_pj');

    // Al desactivar highlightInDarkness en el PJ, vuelve a playfieldLayer
    const pjNormal = { ...pj, highlightInDarkness: false };
    tokensLayer.syncEntities([pjNormal, fire], [], [], false, false, 70, 1);
    expect(playfield.children.length).toBe(1);
    expect(playfield.children[0].label).toBe('hl_pj');
    expect(highlight.children.length).toBe(1);
  });

  it('4. Tokens ocultos (visibleToPlayers=false) siguen ocultos en la tele y translúcidos en el máster', () => {
    const masterPlayfield = new Container();
    const tvPlayfield = new Container();

    const masterTokens = new TokensLayer(true);
    const tvTokens = new TokensLayer(false);
    masterTokens.setPlayfieldLayer(masterPlayfield);
    tvTokens.setPlayfieldLayer(tvPlayfield);

    const hiddenGoblin = makeToken({
      id: 'hidden_goblin',
      side: 'enemigo',
      visibleToPlayers: false,
      zIndex: 20
    });

    masterTokens.syncEntities([hiddenGoblin], [], [], false, false, 70, 1);
    tvTokens.syncEntities([hiddenGoblin], [], [], false, false, 70, 1);

    // En máster: visible con alpha 0.45
    expect(masterPlayfield.children.length).toBe(1);
    expect(masterPlayfield.children[0].visible).toBe(true);
    expect(masterPlayfield.children[0].alpha).toBeCloseTo(0.45, 2);

    // En la tele: oculto completamente
    expect(tvPlayfield.children.length).toBe(0);
  });

  it('5. La niebla (FogLayer) sigue por encima de playfieldLayer, ambientLayer y highlightLayer, y oculta entidades fuera de visión', () => {
    // 5a. Verificar el orden de montaje en PixiRenderer.ts: PlayfieldLayer < AmbientLayer < HighlightLayer < FogLayer
    const rendererSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/pixi/PixiRenderer.ts'),
      'utf-8'
    );
    const idxPlayfield = rendererSrc.indexOf('this.worldContainer.addChild(this.playfieldLayer)');
    const idxAmbient = rendererSrc.indexOf('this.worldContainer.addChild(this.ambientLayer)');
    const idxHighlight = rendererSrc.indexOf('this.worldContainer.addChild(this.highlightLayer)');
    const idxFog = rendererSrc.indexOf('this.worldContainer.addChild(this.fogLayer)');

    expect(idxPlayfield).toBeGreaterThan(-1);
    expect(idxAmbient).toBeGreaterThan(idxPlayfield);
    expect(idxHighlight).toBeGreaterThan(idxAmbient);
    expect(idxFog).toBeGreaterThan(idxHighlight);

    // 5b. En pantalla de jugadores con niebla activa, un enemigo y una trampa fuera de visibleSquare quedan ocultos
    const tvPlayfield = new Container();
    const tvTokens = new TokensLayer(false);
    const tvEffects = new EffectsLayer(false);
    tvTokens.setPlayfieldLayer(tvPlayfield);
    tvEffects.setPlayfieldLayer(tvPlayfield);

    const farEnemy = makeToken({ id: 'far_enemy', side: 'enemigo', x: 900, y: 900, visibleToPlayers: true });
    const farTrap = makeTrapEffect({ id: 'far_trap', x: 900, y: 900, visibleToPlayers: true });

    tvTokens.syncEntities([farEnemy, farTrap], [], [], false, true, 70, 1, visibleSquare);
    for (let i = 0; i < 60; i++) {
      tvEffects.update([farEnemy, farTrap], camera, 1920, 1080, 0.016, false, true, visibleSquare);
    }

    // El enemigo fuera de la niebla no se muestra
    const enemyNode = tvPlayfield.children.find((c) => c.label === 'far_enemy');
    expect(enemyNode).toBeUndefined();
    // La trampa fuera de la niebla queda invisible
    const trapNode = tvPlayfield.children.find((c) => (c as any).entityId === 'far_trap');
    expect(trapNode?.visible).toBe(false);
  });
});
