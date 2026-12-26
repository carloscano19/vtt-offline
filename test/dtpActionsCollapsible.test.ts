import { beforeEach, describe, expect, it } from 'vitest';
import { useUIStore } from '../src/stores/useUIStore';
import { isMonsterActionSectionHeading } from '../src/ui/master/components/dtp/DtpCalculatorPanel';

describe('CAMBIO 1 — Acciones del atacante plegadas por defecto y subtítulos sin botón', () => {
  beforeEach(() => {
    useUIStore.setState({ dtpActionsExpanded: false });
  });

  it('empieza plegada por defecto, se despliega, recuerda el estado en memoria y cambiar de atacante no la despliega sola', () => {
    expect(useUIStore.getState().dtpActionsExpanded).toBe(false);

    // Cambiar de atacante NO despliega la sección
    useUIStore.getState().setDtpAttackerId('tok-1');
    expect(useUIStore.getState().dtpActionsExpanded).toBe(false);

    // El máster la despliega y el estado se recuerda durante la sesión
    useUIStore.getState().setDtpActionsExpanded(true);
    expect(useUIStore.getState().dtpActionsExpanded).toBe(true);

    // Al cambiar de atacante de nuevo, mantiene su estado recordado
    useUIStore.getState().setDtpAttackerId('tok-2');
    expect(useUIStore.getState().dtpActionsExpanded).toBe(true);

    // Al plegarla de nuevo, vuelve a false
    useUIStore.getState().setDtpActionsExpanded(false);
    expect(useUIStore.getState().dtpActionsExpanded).toBe(false);
  });

  it('la mini calculadora del lateral empieza plegada por defecto (dtpCalculatorOpen = false) y setDtpToolTab la despliega', () => {
    expect(useUIStore.getInitialState().dtpCalculatorOpen).toBe(false);
    useUIStore.setState({ dtpCalculatorOpen: false });
    useUIStore.getState().setDtpToolTab('crits');
    expect(useUIStore.getState().dtpCalculatorOpen).toBe(true);
  });

  it('detecta títulos de sección (sin ataque utilizable) para mostrarlos como subtítulos sin botón', () => {
    expect(isMonsterActionSectionHeading('TÁCTICA Y ATAQUE BÁSICO')).toBe(true);
    expect(isMonsterActionSectionHeading('HABILIDADES ESPECIALES')).toBe(true);
    expect(isMonsterActionSectionHeading('ANTES DE CAER')).toBe(true);

    // Acciones reales con dos puntos o con ataque parseable NO son títulos
    expect(isMonsterActionSectionHeading('Mordisco: BO +75 (Filo)')).toBe(false);
    expect(isMonsterActionSectionHeading('Garra: BO +60, puede derribar')).toBe(false);
    expect(isMonsterActionSectionHeading('Huye cuando baja de 10 PV')).toBe(false);
  });
});
