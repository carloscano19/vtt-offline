import { describe, expect, it } from 'vitest';
import {
  createSnowballEvent,
  SNOWBALL_SFX
} from '../src/modules/effects/snowballEffect';
import { SnowballLayer } from '../src/pixi/layers/SnowballLayer';

describe('Cambio 3: Sonido en la Bola de nieve', () => {
  it('1. Constante SNOWBALL_SFX define los sonidos de salida e impacto', () => {
    expect(SNOWBALL_SFX.launch).toBe('builtin:fallo-aire-1');
    expect(SNOWBALL_SFX.impact).toBe('builtin:golpe-seco-2');
  });

  it('2. Suena 1 vez al lanzar y 1 vez al impactar (incluso con múltiples ticks o trigger repetido)', () => {
    const played: string[] = [];
    const layer = new SnowballLayer(true, (id) => played.push(id));

    // Trayecto de 2 casillas (200 px) a 2 casillas/s sin aceleración -> tarda 1000 ms en rodar
    const ev = createSnowballEvent(
      [
        { x: 0, y: 0 },
        { x: 200, y: 0 }
      ],
      2,
      true,
      100,
      10_000
    );

    layer.trigger(ev);
    // Un trigger repetido del mismo evento no duplica el sonido de salida
    layer.trigger(ev);
    expect(played).toEqual(['builtin:fallo-aire-1']);

    // Durante el rodado no suena impacto aún
    layer.tick(0.016, 10_500);
    expect(played).toEqual(['builtin:fallo-aire-1']);

    // Al entrar en fase burst (t = 11_050 ms) suena impacto exactamente 1 vez
    layer.tick(0.016, 11_050);
    layer.tick(0.016, 11_150);
    layer.tick(0.016, 11_250);
    expect(played).toEqual(['builtin:fallo-aire-1', 'builtin:golpe-seco-2']);
  });

  it('3. No rompe si falta el sonido o el reproductor lanza error', () => {
    const layer = new SnowballLayer(false, () => {
      throw new Error('Audio unavailable');
    });

    const ev = createSnowballEvent(
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 }
      ],
      2,
      true,
      100,
      5000
    );

    expect(() => {
      layer.trigger(ev);
      layer.tick(0.016, 5200);
      layer.tick(0.016, 5600);
    }).not.toThrow();
  });
});
