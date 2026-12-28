import { beforeEach, describe, expect, it } from 'vitest';
import { useUIStore } from '../src/stores/useUIStore';

describe('CAMBIO 1 — Precarga (prefill) de un solo uso en la calculadora DTP', () => {
  beforeEach(() => {
    useUIStore.setState({
      dtpPanelOpen: false,
      dtpCalculatorOpen: false,
      dtpAttackerId: null,
      dtpDefenderId: null,
      dtpTargetingAttackerId: null,
      dtpCalculatorPrefill: null
    });
  });

  it('selectDtpCombatPair guarda el prefill y consumeDtpCalculatorPrefill lo consume una sola vez', () => {
    useUIStore.getState().selectDtpCombatPair('att-1', 'def-1', {
      bonusStat: 'BM',
      extraBonus: 15
    });

    expect(useUIStore.getState().dtpPanelOpen).toBe(true);
    expect(useUIStore.getState().dtpCalculatorOpen).toBe(true);
    expect(useUIStore.getState().dtpAttackerId).toBe('att-1');
    expect(useUIStore.getState().dtpDefenderId).toBe('def-1');
    expect(useUIStore.getState().dtpCalculatorPrefill).toEqual({
      bonusStat: 'BM',
      extraBonus: 15
    });

    // Primera consumición devuelve el prefill y lo borra del store
    const first = useUIStore.getState().consumeDtpCalculatorPrefill();
    expect(first).toEqual({ bonusStat: 'BM', extraBonus: 15 });
    expect(useUIStore.getState().dtpCalculatorPrefill).toBeNull();

    // Segunda consumición devuelve null (un solo uso)
    const second = useUIStore.getState().consumeDtpCalculatorPrefill();
    expect(second).toBeNull();
  });

  it('sin prefill, selectDtpCombatPair se comporta exactamente igual que antes', () => {
    useUIStore.getState().selectDtpCombatPair('att-2', 'def-2');
    expect(useUIStore.getState().dtpAttackerId).toBe('att-2');
    expect(useUIStore.getState().dtpDefenderId).toBe('def-2');
    expect(useUIStore.getState().dtpPanelOpen).toBe(true);
    expect(useUIStore.getState().dtpCalculatorPrefill).toBeNull();
    expect(useUIStore.getState().consumeDtpCalculatorPrefill()).toBeNull();
  });
});
