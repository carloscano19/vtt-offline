import { describe, expect, it, vi } from 'vitest';
import {
  Application,
  BufferImageSource,
  Container,
  Graphics,
  Sprite,
  Texture,
  TilingSprite
} from 'pixi.js';
import {
  destroyPixiApplicationSafe,
  destroyTextureSafe,
  isSharedSingletonTexture
} from '../src/pixi/utils/safeDestroy';

describe('safeDestroy — protección de singletons y recursos globales de PixiJS v8', () => {
  it('destroyTextureSafe nunca destruye Texture.WHITE, Texture.EMPTY ni wrappers que compartan su source', () => {
    expect(isSharedSingletonTexture(Texture.WHITE)).toBe(true);
    expect(isSharedSingletonTexture(Texture.EMPTY)).toBe(true);

    const whiteWrapper = new Texture({ source: Texture.WHITE.source });
    expect(isSharedSingletonTexture(whiteWrapper)).toBe(true);

    destroyTextureSafe(Texture.WHITE, true);
    destroyTextureSafe(Texture.EMPTY, true);
    destroyTextureSafe(whiteWrapper, true);
    destroyTextureSafe(null, true);
    destroyTextureSafe(undefined, true);

    expect(Texture.WHITE.destroyed).toBe(false);
    expect(Texture.WHITE.source.destroyed).toBe(false);
    expect(Texture.EMPTY.destroyed).toBe(false);
    expect(Texture.EMPTY.source.destroyed).toBe(false);
  });

  it('destroyTextureSafe sí destruye texturas propias creadas por el editor', () => {
    const customSource = new BufferImageSource({
      resource: new Uint8Array([255, 0, 0, 255]),
      width: 1,
      height: 1
    });
    const customTexture = new Texture({ source: customSource });

    expect(isSharedSingletonTexture(customTexture)).toBe(false);
    expect(customTexture.destroyed).toBe(false);
    expect(customTexture.source.destroyed).toBe(false);

    destroyTextureSafe(customTexture, true);

    expect(customTexture.destroyed).toBe(true);
    expect(customSource.destroyed).toBe(true);
  });

  it('3 ciclos de montar y desmontar el editor con destroyPixiApplicationSafe mantienen vivos Texture.WHITE/EMPTY y nunca pasan releaseGlobalResources: true', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      for (let cycle = 0; cycle < 3; cycle++) {
        // Escena equivalente a MapEditorCanvas: TilingSprite con Texture.WHITE, Sprite con Texture.EMPTY y textura propia
        const stage = new Container();
        const brushPreview = new TilingSprite({
          texture: Texture.WHITE,
          width: 64,
          height: 64
        });
        const emptySprite = new Sprite(Texture.EMPTY);
        const maskGfx = new Graphics();
        const ownSource = new BufferImageSource({
          resource: new Uint8Array([0, 255, 0, 255]),
          width: 1,
          height: 1
        });
        const ownTexture = new Texture({ source: ownSource });
        const ownSprite = new Sprite(ownTexture);

        stage.addChild(brushPreview, emptySprite, maskGfx, ownSprite);

        const rendererDestroyCalls: unknown[] = [];
        const fakeApp = {
          stage,
          renderer: {
            destroy: (opts: unknown) => {
              rendererDestroyCalls.push(opts);
            }
          },
          destroy: (
            rendererOpts?: { removeView?: boolean; releaseGlobalResources?: boolean } | boolean,
            stageOpts?: { children?: boolean; texture?: boolean; textureSource?: boolean } | boolean
          ) => {
            stage.destroy(stageOpts);
            fakeApp.renderer.destroy(rendererOpts);
          }
        } as unknown as Application;

        // Limpieza como al pulsar "Volver" en el Editor de mapas
        destroyTextureSafe(ownTexture, true);
        destroyTextureSafe(Texture.WHITE, true);
        destroyPixiApplicationSafe(fakeApp, true);

        // 1. La textura propia se liberó
        expect(ownTexture.destroyed).toBe(true);
        expect(ownSource.destroyed).toBe(true);

        // 2. El renderer recibió releaseGlobalResources: false (nunca boolean `true` que dispara GlobalResourceRegistry.release)
        expect(rendererDestroyCalls).toHaveLength(1);
        expect(rendererDestroyCalls[0]).toEqual({
          removeView: true,
          releaseGlobalResources: false
        });

        // 3. Los singletons globales siguen intactos para el tablero principal
        expect(Texture.WHITE.destroyed).toBe(false);
        expect(Texture.WHITE.source.destroyed).toBe(false);
        expect(Texture.EMPTY.destroyed).toBe(false);
        expect(Texture.EMPTY.source.destroyed).toBe(false);
      }

      // Ningún aviso [BindGroup] durante los 3 ciclos
      const bindGroupWarnings = warnSpy.mock.calls.filter((args) =>
        args.some((a) => typeof a === 'string' && a.includes('[BindGroup]'))
      );
      expect(bindGroupWarnings).toHaveLength(0);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
