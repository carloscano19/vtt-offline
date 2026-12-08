import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_STATUS_TYPES, type Entity } from '../src/types/entity';
import {
  buildAvailableStatusNames,
  compareStatusesEs,
  filterStatusNames,
  getFrequentStatuses,
  hasExactStatusMatch,
  sortStatusNamesEs
} from '../src/modules/combat/statusSorting';
import { useGameStore } from '../src/stores/useGameStore';
import { normalizeGameState } from '../src/modules/persistence/normalizer';

function makeToken(id: string, statuses: Array<{ id: string; type: string }> = []): Entity {
  return {
    id,
    type: 'token',
    name: `Token ${id}`,
    x: 100,
    y: 100,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    statuses: statuses.map((s) => ({
      id: s.id,
      type: s.type,
      turnsRemaining: 2,
      visibleToPlayers: true
    }))
  };
}

describe('Ordenación alfabética en español, buscador y frecuentes de estados', () => {
  beforeEach(() => {
    useGameStore.getState().resetGame();
  });

  it('1. Ordena alfabéticamente en español ignorando tildes ("Ácido" y "Él" no quedan al final)', () => {
    const unsorted = [
      'Sangrando',
      'Él',
      'Agarrado',
      'Ácido',
      'Dormido',
      'Envenenado',
      'Acelerado',
      'Óxido',
      'Quemado'
    ];
    const sorted = sortStatusNamesEs(unsorted);

    // "Ácido" debe ir entre "Acelerado" y "Agarrado", jamás al final
    expect(sorted.indexOf('Ácido')).toBeGreaterThan(sorted.indexOf('Acelerado'));
    expect(sorted.indexOf('Ácido')).toBeLessThan(sorted.indexOf('Agarrado'));

    // "Él" debe ir después de "Dormido" y antes de "Envenenado", jamás al final
    expect(sorted.indexOf('Él')).toBeGreaterThan(sorted.indexOf('Dormido'));
    expect(sorted.indexOf('Él')).toBeLessThan(sorted.indexOf('Envenenado'));

    // "Óxido" debe ir después de "Envenenado" y antes de "Quemado"
    expect(sorted.indexOf('Óxido')).toBeGreaterThan(sorted.indexOf('Envenenado'));
    expect(sorted.indexOf('Óxido')).toBeLessThan(sorted.indexOf('Quemado'));

    // DEFAULT_STATUS_TYPES ya viene ordenado alfabéticamente en español e incluye "Dormido"
    const defaultCopy = [...DEFAULT_STATUS_TYPES];
    expect(defaultCopy).toContain('Dormido');
    expect(defaultCopy).toEqual([...defaultCopy].sort(compareStatusesEs));
  });

  it('2. Incluye estados personalizados de la partida ordenados junto a los predefinidos', () => {
    const tokens = [
      makeToken('t1', [
        { id: 's1', type: 'Ácido' },
        { id: 's2', type: 'Él' }
      ])
    ];
    const all = buildAvailableStatusNames(tokens, { Éxtasis: 2, Dormido: 1 });
    expect(all).toContain('Dormido');
    expect(all).toContain('Ácido');
    expect(all).toContain('Él');
    expect(all).toContain('Éxtasis');
    expect(all.indexOf('Ácido')).toBeLessThan(all.indexOf('Agarrado'));
    expect(all.indexOf('Él')).toBeLessThan(all.indexOf('Envenenado'));
    expect(all.indexOf('Éxtasis')).toBeGreaterThan(all.indexOf('Envenenado'));
    expect(all.indexOf('Éxtasis')).toBeLessThan(all.indexOf('Hechizado'));
  });

  it('3. El buscador filtra por prefijo y subcadena ignorando tildes y mayúsculas', () => {
    const list = buildAvailableStatusNames([makeToken('t1', [{ id: 's1', type: 'Ácido' }, { id: 's2', type: 'Épico' }])], {});

    // Escribir "que" devuelve "Quemado" como primera coincidencia
    const queResults = filterStatusNames(list, 'que');
    expect(queResults[0]).toBe('Quemado');

    // Escribir "acido" sin tilde encuentra "Ácido"
    expect(filterStatusNames(list, 'acido')).toContain('Ácido');
    expect(hasExactStatusMatch(list, 'acido')).toBe(true);
    expect(hasExactStatusMatch(list, 'Nuevo estado raro')).toBe(false);

    // Escribir "dorm" encuentra "Dormido"
    expect(filterStatusNames(list, 'dorm')).toEqual(['Dormido']);

    // Escribir "epi" sin tilde encuentra "Épico"
    expect(filterStatusNames(list, 'epi')).toContain('Épico');
  });

  it('4. Frecuentes devuelve los 6 estados más usados en la partida y se actualiza al añadir estados', () => {
    const store = useGameStore.getState();
    store.addEntity(makeToken('hero_1'));

    // Añadir varios estados con distintas frecuencias
    for (let i = 0; i < 4; i++) {
      useGameStore.getState().addTokenStatus('hero_1', { type: 'Quemado', turnsRemaining: 2, visibleToPlayers: true });
    }
    for (let i = 0; i < 3; i++) {
      useGameStore.getState().addTokenStatus('hero_1', { type: 'Ácido', turnsRemaining: 1, visibleToPlayers: true });
    }
    for (let i = 0; i < 2; i++) {
      useGameStore.getState().addTokenStatus('hero_1', { type: 'Dormido', turnsRemaining: 3, visibleToPlayers: true });
    }

    const state = useGameStore.getState().game;
    expect(state.statusUsageCounts?.Quemado).toBe(4);
    expect(state.statusUsageCounts?.['Ácido']).toBe(3);
    expect(state.statusUsageCounts?.Dormido).toBe(2);

    const top6 = getFrequentStatuses(state.statusUsageCounts, state.entities, 6);
    expect(top6).toHaveLength(6);
    expect(top6.slice(0, 3)).toEqual(['Quemado', 'Ácido', 'Dormido']);

    // Retrocompatibilidad al normalizar una partida antigua sin statusUsageCounts
    const normalizedLegacy = normalizeGameState({
      id: 'legacy_usage',
      name: 'Antigua',
      entities: []
    });
    expect(normalizedLegacy.statusUsageCounts).toEqual({});
  });

  it('5. TokenStatusesModal usa buscador navegable con flechas/Enter + fila de frecuentes, y DtpCalculatorPanel ordena en español', () => {
    const modalSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/ui/master/components/TokenStatusesModal.tsx'),
      'utf-8'
    );
    expect(modalSource).toContain('role="combobox"');
    expect(modalSource).toContain('frequent-statuses-row');
    expect(modalSource).toContain("e.key === 'ArrowDown'");
    expect(modalSource).toContain("e.key === 'ArrowUp'");
    expect(modalSource).toContain("e.key === 'Enter'");
    expect(modalSource).not.toContain('<select');

    const dtpSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/ui/master/components/dtp/DtpCalculatorPanel.tsx'),
      'utf-8'
    );
    expect(dtpSource).toContain('sortStatusNamesEs');
    expect(dtpSource).toContain("'Dormido'");
  });
});
