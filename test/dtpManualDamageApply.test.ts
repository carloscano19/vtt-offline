import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import { resolveDamageToApply } from '../src/ui/master/components/dtp/DtpCalculatorPanel';
import { useGameStore } from '../src/stores/useGameStore';
import type { Entity } from '../src/types/entity';

function makeDefenderToken(id: string, pvCurrent: number, pvMax: number): Entity {
  return {
    id,
    type: 'token',
    name: 'Trasgo',
    side: 'enemigo',
    x: 100,
    y: 100,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    statuses: [],
    dtp: {
      pvCurrent,
      pvMax,
      BO: 30,
      BD: 10,
      BL: 0,
      BM: 0,
      BDM: 0,
      MM: 0,
      INI: 5,
      armor: 'cuero'
    }
  };
}

describe('Calculadora D100: casilla editable «PV a aplicar»', () => {
  beforeEach(() => {
    useGameStore.getState().setGame({
      ...useGameStore.getState().game,
      entities: []
    });
  });

  it('valor por defecto igual al calculado (sin edición manual ni botón ↺)', () => {
    const res = resolveDamageToApply(24, null);
    expect(res.effectivePv).toBe(24);
    expect(res.isManualOverride).toBe(false);
    expect(res.displayValue).toBe('24');

    // Si el máster deja la casilla vacía, se usa el calculado
    const emptyRes = resolveDamageToApply(24, '');
    expect(emptyRes.effectivePv).toBe(24);
    expect(emptyRes.isManualOverride).toBe(false);
    expect(emptyRes.displayValue).toBe('');
  });

  it('edición manual aplica exactamente el valor editado (bajar daño para no matar o subir por crítico) y marca override', () => {
    const defender = makeDefenderToken('def_1', 15, 20);
    useGameStore.getState().addEntity(defender);

    // Daño calculado = 24 (mataría al defensor con 15 PV), el máster lo baja a 10
    const lowered = resolveDamageToApply(24, '10');
    expect(lowered.effectivePv).toBe(10);
    expect(lowered.isManualOverride).toBe(true);
    expect(lowered.displayValue).toBe('10');

    useGameStore.getState().adjustTokenPv(defender.id, -lowered.effectivePv);
    const afterLowered = useGameStore.getState().game.entities.find((e) => e.id === defender.id);
    expect(afterLowered?.dtp?.pvCurrent).toBe(5);

    // Subir el total (p. ej. sumando PV de un crítico): 24 -> 32
    const raised = resolveDamageToApply(24, '32');
    expect(raised.effectivePv).toBe(32);
    expect(raised.isManualOverride).toBe(true);

    // Volver al valor calculado (botón ↺ -> null) quita el estado editado
    const reset = resolveDamageToApply(24, null);
    expect(reset.effectivePv).toBe(24);
    expect(reset.isManualOverride).toBe(false);
  });

  it('valor 0 desactiva el botón (effectivePv === 0) y valores negativos se acotan a 0', () => {
    const zero = resolveDamageToApply(18, '0');
    expect(zero.effectivePv).toBe(0);
    expect(zero.isManualOverride).toBe(true);
    expect(zero.effectivePv <= 0).toBe(true); // condición de disabled del botón

    const neg = resolveDamageToApply(18, '-5');
    expect(neg.effectivePv).toBe(0);
    expect(neg.effectivePv <= 0).toBe(true);
  });

  it('se reinicia al cambiar de tirada y elimina código muerto de extraCritPv en DtpCalculatorPanel', () => {
    // Simular cambio de tirada: de 24 PV editados a 10 -> nueva tirada de 14 PV reinicia manualInput a null
    const editedRoll1 = resolveDamageToApply(24, '10');
    expect(editedRoll1.effectivePv).toBe(10);
    expect(editedRoll1.isManualOverride).toBe(true);

    const newRoll2 = resolveDamageToApply(14, null);
    expect(newRoll2.effectivePv).toBe(14);
    expect(newRoll2.isManualOverride).toBe(false);
    expect(newRoll2.displayValue).toBe('14');

    // Comprobar en el código de DtpCalculatorPanel que:
    // 1) No queda código muerto de extraCritPv
    // 2) Existe el efecto de reinicio al cambiar de tirada y tras aplicar daño
    // 3) Aparece el botón ↺ y la casilla sin depender de attackResult.crit
    const src = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/master/components/dtp/DtpCalculatorPanel.tsx'),
      'utf8'
    );
    expect(src).not.toContain('extraCritPv');
    expect(src).toContain('damageRollResetKey');
    expect(src).toContain('setManualPvInput(null)');
    expect(src).toContain('aria-label="PV a aplicar"');
    expect(src).toContain('aria-label="Volver al valor calculado"');
    expect(src).toContain('↺');
  });
});
