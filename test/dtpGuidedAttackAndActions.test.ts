import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Entity } from '../src/types/entity';
import { useUIStore } from '../src/stores/useUIStore';
import {
  DEFAULT_GUIDED_BONUS_LABELS,
  computeGuidedAttackDefense,
  computeGuidedAttackSummary,
  inferGuidedAttackBonusStat
} from '../src/ui/master/components/dtp/DtpGuidedAttackModal';
import {
  DtpMonsterActionsList,
  hasTokenBestiaryActions
} from '../src/ui/master/components/dtp/DtpMonsterActionsList';
import { SOCIAL_CLASH_TABLES } from '../src/modules/dtp/dtpTables';
import { resolveSocialFailWithRivalModifier } from '../src/ui/master/components/dtp/DtpCalculatorPanel';

function makeToken(id: string, name: string, dtp?: Entity['dtp']): Entity {
  return {
    id,
    type: 'token',
    name,
    side: 'enemigo',
    x: 100,
    y: 100,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    dtp
  };
}

describe('CAMBIO 1 — Precarga (prefill) de un solo uso en la calculadora DTP', () => {
  beforeEach(() => {
    useUIStore.setState({
      dtpPanelOpen: false,
      dtpCalculatorOpen: false,
      dtpCalculatorModalOpen: false,
      dtpAttackerId: null,
      dtpDefenderId: null,
      dtpTargetingAttackerId: null,
      dtpGuidedAttackPair: null,
      dtpCalculatorPrefill: null
    });
  });

  it('openDtpCombatPairInModal abre la calculadora GRANDE sin abrir el panel izquierdo ni la mini calculadora y guarda prefill de un solo uso', () => {
    const prevNonce = useUIStore.getState().dtpFocusNonce;
    useUIStore.getState().openDtpCombatPairInModal('att-1', 'def-1', {
      bonusStat: 'BM',
      extraBonus: 15,
      extraDefense: 25
    });

    const st = useUIStore.getState();
    expect(st.dtpCalculatorModalOpen).toBe(true);
    expect(st.dtpPanelOpen).toBe(false);
    expect(st.dtpCalculatorOpen).toBe(false);
    expect(st.dtpToolTab).toBe('attack');
    expect(st.dtpAttackerId).toBe('att-1');
    expect(st.dtpDefenderId).toBe('def-1');
    expect(st.dtpFocusNonce).toBe(prevNonce + 1);
    expect(st.dtpCalculatorPrefill).toEqual({
      bonusStat: 'BM',
      extraBonus: 15,
      extraDefense: 25
    });

    // Primera consumición devuelve el prefill y lo borra del store
    const first = useUIStore.getState().consumeDtpCalculatorPrefill();
    expect(first).toEqual({ bonusStat: 'BM', extraBonus: 15, extraDefense: 25 });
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

describe('CAMBIO 2 — Pop-up de ataque guiado (DtpGuidedAttackModal)', () => {
  beforeEach(() => {
    useUIStore.setState({
      dtpPanelOpen: false,
      dtpCalculatorOpen: false,
      dtpAttackerId: null,
      dtpDefenderId: null,
      dtpTargetingAttackerId: null,
      dtpGuidedAttackPair: null,
      dtpCalculatorPrefill: null
    });
  });

  it('elige el tipo por defecto correctamente (BO, BL cuando BO=0 o proyectiles, BM para magia)', () => {
    expect(
      inferGuidedAttackBonusStat({
        pvCurrent: 30,
        pvMax: 30,
        BO: 65,
        BD: 30,
        BL: 20,
        BM: 0,
        BDM: 10,
        MM: 0,
        INI: 10,
        armor: 'cuero',
        defaultAttackType: 'wat1'
      })
    ).toBe('BO');

    expect(
      inferGuidedAttackBonusStat({
        pvCurrent: 30,
        pvMax: 30,
        BO: 0,
        BD: 30,
        BL: 55,
        BM: 0,
        BDM: 10,
        MM: 0,
        INI: 10,
        armor: 'cuero'
      })
    ).toBe('BL');

    expect(
      inferGuidedAttackBonusStat({
        pvCurrent: 30,
        pvMax: 30,
        BO: 10,
        BD: 25,
        BL: 0,
        BM: 70,
        BDM: 40,
        MM: 0,
        INI: 10,
        armor: 'sa',
        defaultAttackType: 'wsd'
      })
    ).toBe('BM');
  });

  it('BM usa BDM efectiva del objetivo y BO/BL usan BD efectiva', () => {
    const defender = makeToken('def', 'Mago enemigo', {
      pvCurrent: 25,
      pvMax: 25,
      BO: 20,
      BD: 45,
      BL: 10,
      BM: 60,
      BDM: 75,
      MM: 0,
      INI: 5,
      armor: 'sa'
    });

    expect(computeGuidedAttackDefense(defender, 'BO')).toEqual({ label: 'BD', value: 45 });
    expect(computeGuidedAttackDefense(defender, 'BL')).toEqual({ label: 'BD', value: 45 });
    expect(computeGuidedAttackDefense(defender, 'BM')).toEqual({ label: 'BDM', value: 75 });
  });

  it('el total suma base más los 3 bonus de ataque, y la defensa suma BD/BDM base más los 3 bonus de defensa para P2', () => {
    const res1 = computeGuidedAttackSummary({
      baseValue: 65,
      originalBaseValue: 65,
      bonuses: [10, 5, -3],
      defenseBase: 45,
      defenseBonuses: [5, 15, 0]
    });
    expect(res1.bonusSum).toBe(12);
    expect(res1.total).toBe(77);
    expect(res1.extraBonusForPrefill).toBe(12);
    expect(res1.defenseBonusSum).toBe(20);
    expect(res1.defenseTotal).toBe(65);
    expect(res1.extraDefenseForPrefill).toBe(20);

    // Si el máster edita la base de ataque (65 -> 75, +10) y la BD base (30 -> 40, +10) + bonus defensa 5 -> extraDefense = 15
    const res2 = computeGuidedAttackSummary({
      baseValue: 75,
      originalBaseValue: 65,
      bonuses: [5, 0, 0],
      defenseBase: 40,
      originalDefenseBase: 30,
      defenseBonuses: [0, 10, -5]
    });
    expect(res2.total).toBe(80);
    expect(res2.extraBonusForPrefill).toBe(15);
    expect(res2.defenseBonusSum).toBe(5);
    expect(res2.defenseTotal).toBe(45);
    expect(res2.extraDefenseForPrefill).toBe(15);
  });

  it('openDtpGuidedAttack no abre el panel izquierdo y closeDtpGuidedAttack (Cancelar/Esc) cancela sin abrirlo', () => {
    useUIStore.getState().startDtpAttackTargeting('att-1');
    expect(useUIStore.getState().dtpTargetingAttackerId).toBe('att-1');

    useUIStore.getState().openDtpGuidedAttack('att-1', 'def-1');
    expect(useUIStore.getState().dtpGuidedAttackPair).toEqual({
      attackerId: 'att-1',
      defenderId: 'def-1'
    });
    expect(useUIStore.getState().dtpTargetingAttackerId).toBeNull();
    expect(useUIStore.getState().dtpPanelOpen).toBe(false);
    expect(useUIStore.getState().dtpCalculatorOpen).toBe(false);

    // Cancelar / Esc cierra el pop-up y sigue sin abrir el panel izquierdo
    useUIStore.getState().closeDtpGuidedAttack();
    expect(useUIStore.getState().dtpGuidedAttackPair).toBeNull();
    expect(useUIStore.getState().dtpTargetingAttackerId).toBeNull();
    expect(useUIStore.getState().dtpPanelOpen).toBe(false);
  });

  it('las etiquetas por defecto de los bonus son neutras (Bonus 1, Bonus 2, Bonus 3)', () => {
    expect(DEFAULT_GUIDED_BONUS_LABELS).toEqual(['Bonus 1', 'Bonus 2', 'Bonus 3']);
  });
});

describe('CAMBIO 3 — Icono de habilidades y lista compartida (DtpMonsterActionsList)', () => {
  it('hasTokenBestiaryActions devuelve true solo si el token tiene acciones/especiales/resistencia en ficha DTP', () => {
    const withoutDtp = makeToken('t-nodtp', 'Aldeano');
    expect(hasTokenBestiaryActions(withoutDtp)).toBe(false);

    const emptyDtp = makeToken('t-empty', 'Guardia', {
      pvCurrent: 30,
      pvMax: 30,
      BO: 50,
      BD: 30,
      BL: 0,
      BM: 0,
      BDM: 10,
      MM: 0,
      INI: 5,
      armor: 'cuero',
      actions: []
    });
    expect(hasTokenBestiaryActions(emptyDtp)).toBe(false);

    const withActions = makeToken('t-acts', 'Yeti', {
      pvCurrent: 80,
      pvMax: 80,
      BO: 85,
      BD: 45,
      BL: 0,
      BM: 0,
      BDM: 25,
      MM: 0,
      INI: 12,
      armor: 'cueroEnd',
      actions: ['TÁCTICA Y ATAQUE BÁSICO', 'Zarpazo: +85 Filo']
    });
    expect(hasTokenBestiaryActions(withActions)).toBe(true);
  });

  it('DtpMonsterActionsList renderiza subtítulos de sección con isMonsterActionSectionHeading y las acciones', () => {
    const html = renderToStaticMarkup(
      React.createElement(DtpMonsterActionsList, {
        actions: ['HABILIDADES ESPECIALES', 'Grito helado: congela en cono de 3 casillas']
      })
    );
    expect(html).toContain('data-action-heading="0"');
    expect(html).toContain('HABILIDADES ESPECIALES');
    expect(html).toContain('Grito helado: congela en cono de 3 casillas');
  });
});

describe('CAMBIO 5 — Tablas sociales WBE y WBI (SOCIAL_CLASH_TABLES)', () => {
  it('WBE y WBI tienen 9 filas × 8 columnas, celdas de referencia exactas y los mismos valores por posición', () => {
    const { wbe, wbi } = SOCIAL_CLASH_TABLES;

    expect(wbe.columns).toHaveLength(8);
    expect(wbe.rows).toHaveLength(9);
    expect(wbi.columns).toHaveLength(8);
    expect(wbi.rows).toHaveLength(9);

    for (let r = 0; r < 9; r++) {
      expect(wbe.rows[r].values).toHaveLength(8);
      expect(wbi.rows[r].values).toHaveLength(8);
      // Ambas matrices comparten exactamente los mismos valores por posición
      expect(wbi.rows[r].values).toEqual(wbe.rows[r].values);
    }

    // Celdas de comprobación en WBE:
    const idxNormalRow = wbe.rows.findIndex((r) => r.label.startsWith('Normal'));
    const idxListoCol = wbe.columns.indexOf('Listo');
    expect(wbe.rows[idxNormalRow].values[idxListoCol]).toBe('80');

    const idxExcelsoRow = wbe.rows.findIndex((r) => r.label.startsWith('Excelso'));
    const idxInutilCol = wbe.columns.indexOf('Inútil');
    expect(wbe.rows[idxExcelsoRow].values[idxInutilCol]).toBe('Siempre');

    const idxListoRow = wbe.rows.findIndex((r) => r.label.startsWith('Listo'));
    const idxCumlaudeCol = wbe.columns.indexOf('Cumlaude');
    expect(wbe.rows[idxListoRow].values[idxCumlaudeCol]).toBe('230');

    const idxMensoRow = wbe.rows.findIndex((r) => r.label.startsWith('Menso'));
    expect(wbe.rows[idxMensoRow].values[idxCumlaudeCol]).toBe('No puede');
  });

  it('WBE2/WBI2: tirada d100 + modificador de rival resalta la fila correcta y formatea el resumen', () => {
    // Tirada 45 con Normal (0) -> 40–59
    const rNormal = resolveSocialFailWithRivalModifier('elocuencia', 45, 0);
    expect(rNormal.adjustedRoll).toBe(45);
    expect(rNormal.rangeLabel).toBe('40–59');
    expect(rNormal.rowIndex).toBe(1);

    // Tirada 45 con rival débil (+20) -> 65 -> 61–79
    const rWeak = resolveSocialFailWithRivalModifier('elocuencia', 45, 20);
    expect(rWeak.adjustedRoll).toBe(65);
    expect(rWeak.rangeLabel).toBe('61–79');
    expect(rWeak.rowIndex).toBe(3);
    expect(rWeak.summaryLine).toBe('Tirada 45 + 20 = 65 → 61–79');

    // Tirada 45 con rival fuerte (-10) -> 35 -> 10–39
    const rStrong = resolveSocialFailWithRivalModifier('intimidacion', 45, -10);
    expect(rStrong.adjustedRoll).toBe(35);
    expect(rStrong.rangeLabel).toBe('10–39');
    expect(rStrong.rowIndex).toBe(0);

    // Tirada 100 con rival débil (+20) -> acotado a 100 -> última fila (100)
    const rCap = resolveSocialFailWithRivalModifier('intimidacion', 100, 20);
    expect(rCap.adjustedRoll).toBe(100);
    expect(rCap.rangeLabel).toBe('100');
    expect(rCap.rowIndex).toBe(6);
  });
});
