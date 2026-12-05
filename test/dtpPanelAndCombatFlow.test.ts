import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import { useGameStore } from '../src/stores/useGameStore';
import { useUIStore } from '../src/stores/useUIStore';
import { Entity } from '../src/types/entity';
import { INITIAL_BESTIARY } from '../src/modules/dtp/dtpTables';
import { resolveAttack, resolveCritical, resolveFumble } from '../src/modules/dtp/dtpCalculator';
import { createTokenDtpFromMonster } from '../src/modules/dtp/tokenDtpHelpers';

function makeToken(overrides: Partial<Entity> = {}): Entity {
  return {
    id: 'tok_default',
    type: 'token',
    name: 'Token',
    x: 140,
    y: 140,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 10,
    visibleToPlayers: true,
    locked: false,
    side: 'jugador',
    ...overrides
  };
}

describe('Bloque 8.3 — Panel lateral DTP, flujo de ataque y aislamiento Máster vs TV/Remotos', () => {
  beforeEach(() => {
    useGameStore.getState().resetGame();
    useUIStore.setState({
      dtpPanelOpen: false,
      dtpCalculatorOpen: false,
      dtpToolTab: 'bestiary',
      dtpAttackerId: null,
      dtpDefenderId: null,
      dtpTargetingAttackerId: null,
      dtpFocusNonce: 0,
      selectedEntityIds: []
    });
  });

  it('1. Flujo de ataque: elegir atacante -> ⚔️ Atacar -> clic en objetivo abre el panel, autocompleta datos y enfoca la 1ª tirada', () => {
    const trasgo = INITIAL_BESTIARY.find((m) => m.id === 'trasgo')!;
    const { dtp: trasgoDtp, movementSquares } = createTokenDtpFromMonster(trasgo, 0.4);

    const pj = makeToken({
      id: 'pj_1',
      name: 'Boromir',
      side: 'jugador',
      dtp: {
        pvCurrent: 100,
        pvMax: 100,
        ppCurrent: 10,
        ppMax: 10,
        BO: 65,
        BD: 35,
        BL: 30,
        BM: 0,
        BDM: 20,
        MM: 25,
        INI: 10,
        armor: 'cmalla',
        defaultAttackType: 'wat1'
      }
    });
    const enemy = makeToken({
      id: 'enemy_1',
      name: 'Trasgo 1',
      side: 'enemigo',
      movementBudget: movementSquares ?? 7,
      dtp: trasgoDtp
    });

    useGameStore.getState().addEntity(pj);
    useGameStore.getState().addEntity(enemy);

    // 1. El máster pulsa ⚔️ Atacar sobre el Trasgo
    useUIStore.getState().startDtpAttackTargeting(enemy.id);
    expect(useUIStore.getState().dtpTargetingAttackerId).toBe(enemy.id);
    expect(useUIStore.getState().activeTool).toBe('select');

    // 2. El máster hace clic sobre el PJ objetivo en el tablero
    useUIStore.getState().selectDtpCombatPair(enemy.id, pj.id);
    const ui = useUIStore.getState();
    expect(ui.dtpTargetingAttackerId).toBeNull();
    expect(ui.dtpAttackerId).toBe(enemy.id);
    expect(ui.dtpDefenderId).toBe(pj.id);
    expect(ui.dtpPanelOpen).toBe(true);
    expect(ui.dtpCalculatorOpen).toBe(true);
    expect(ui.dtpToolTab).toBe('attack');
    expect(ui.dtpFocusNonce).toBeGreaterThan(0);

    // 3. Resolución real con dados físicos (97 + 40 = 137 tirada abierta) + BO del Trasgo (54) - BD de Boromir (35) = 156 en WAT-5 vs Cota de malla
    const res = resolveAttack({
      tableKey: enemy.dtp!.defaultAttackType!,
      armorKey: pj.dtp!.armor,
      rolls: [97, 40],
      bonus1: enemy.dtp!.BO,
      penalty1: pj.dtp!.BD
    });
    expect(res.finalRoll).toBe(156);
    expect(res.type).toBe('critical');
    expect(res.pv).toBe(27);
    expect(res.crit).toBe('E');

    // 4. Crítico inline con d100 físico (ej: 70 + 20 por crítico E = 90 -> Destripado en Tajo)
    const crit = resolveCritical('tajo', 70, res.crit);
    expect(crit.finalRoll).toBe(90);
    expect(crit.text).toContain('Destripado');
  });

  it('2. Modo PJ "Total ya sumado" con casilla manual Pifia (dado <=19) y ataque mágico con BDM y doble crítico', () => {
    // Modo total sumado normal (125 contra BD 25 en cuero -> 100 -> 13B en WAT-1)
    const hitRes = resolveAttack({
      tableKey: 'wat1',
      armorKey: 'cuero',
      directTotal: 125,
      directIsPifia: false,
      penalty1: 25
    });
    expect(hitRes.finalRoll).toBe(100);
    expect(hitRes.pv).toBe(13);
    expect(hitRes.crit).toBe('B');

    // Modo total sumado marcando manualmente la casilla "Pifia (dado <=19)"
    const manualPifia = resolveAttack({
      tableKey: 'wat1',
      armorKey: 'cuero',
      directTotal: 80,
      directIsPifia: true,
      penalty1: 25
    });
    expect(manualPifia.type).toBe('pifia');
    expect(manualPifia.pifiaTable).toBe('empunada');
    const fumbleText = resolveFumble(manualPifia.pifiaTable, 40, -10);
    expect(fumbleText.finalRoll).toBe(30);
    expect(fumbleText.text).toContain('Mala continuación');

    // Ataque mágico (WSD fuego) usando BDM del defensor -> doble crítico Impacto + Calor
    const magicRes = resolveAttack({
      tableKey: 'wsd',
      armorKey: 'sa',
      rolls: [88],
      bonus1: 45,
      penalty1: 15, // BDM
      magicMods: { tension: 0, distancia: 10, tamano: 0, prep: -30, spellTypeId: 'fuego' }
    });
    expect(magicRes.finalRoll).toBe(98);
    expect(magicRes.crit).toBe('C');
    expect(magicRes.critTables).toEqual(['impacto', 'calor']);
    expect(resolveCritical(magicRes.critTables[0], 55, magicRes.crit).tableTitle).toContain('Impacto');
    expect(resolveCritical(magicRes.critTables[1], 55, magicRes.crit).tableTitle).toContain('Calor');
  });

  it('3. Aplicar daño al objetivo con Deshacer (Ctrl+Z) y llegada a 0 PV + añadir estado rápido', () => {
    useGameStore.getState().addEntity(
      makeToken({
        id: 'enemy_orc',
        name: 'Orco',
        side: 'enemigo',
        dtp: {
          pvCurrent: 18,
          pvMax: 40,
          BO: 50,
          BD: 30,
          BL: 20,
          BM: 0,
          BDM: 20,
          MM: 20,
          INI: 5,
          armor: 'cuero'
        }
      })
    );
    useGameStore.setState({ past: [], future: [] });

    // Aplicar -18 PV -> llega a 0 PV (resalta el botón 💀 Matar)
    useGameStore.getState().adjustTokenPv('enemy_orc', -18);
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'enemy_orc')?.dtp?.pvCurrent).toBe(0);
    expect(useGameStore.getState().canUndo()).toBe(true);

    // Deshacer (Ctrl+Z) restaura exactamente los 18 PV anteriores
    useGameStore.getState().undo();
    expect(useGameStore.getState().game.entities.find((e) => e.id === 'enemy_orc')?.dtp?.pvCurrent).toBe(18);

    // Añadir estado rápido Sangrando desde el resultado
    useGameStore.getState().addTokenStatus('enemy_orc', {
      type: 'Sangrando',
      turnsRemaining: null,
      visibleToPlayers: true
    });
    const statuses = useGameStore.getState().game.entities.find((e) => e.id === 'enemy_orc')?.statuses || [];
    expect(statuses.some((s) => s.type === 'Sangrando')).toBe(true);
  });

  it('4. Aislamiento de vistas: DtpCombatSidebar aparece SOLO en MasterApp y NUNCA en PlayersApp ni RemotePlayerApp', () => {
    const root = process.cwd();
    const masterSrc = fs.readFileSync(path.join(root, 'src/ui/master/MasterApp.tsx'), 'utf8');
    const playersSrc = fs.readFileSync(path.join(root, 'src/ui/players/PlayersApp.tsx'), 'utf8');
    const remoteSrc = fs.readFileSync(path.join(root, 'src/ui/remote/RemotePlayerApp.tsx'), 'utf8');
    const calcSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpCalculatorPanel.tsx'),
      'utf8'
    );

    // MasterApp monta el panel izquierdo DTP
    expect(masterSrc).toContain('DtpCombatSidebar');

    // PlayersApp (TV) y RemotePlayerApp (remotos) NO importan ni renderizan nada del panel DTP
    expect(playersSrc).not.toContain('DtpCombatSidebar');
    expect(playersSrc).not.toContain('DtpCalculatorPanel');
    expect(remoteSrc).not.toContain('DtpCombatSidebar');
    expect(remoteSrc).not.toContain('DtpCalculatorPanel');

    // La calculadora D100 es exclusivamente para dados físicos (sin botón de tirar dado) y tiene la casilla de Pifia manual + aviso RLS
    expect(calcSrc).not.toContain('rollOpenDice');
    expect(calcSrc).not.toContain('btn-roll');
    expect(calcSrc).not.toContain('Tirar dado');
    expect(calcSrc).toContain('Pifia (dado ≤19)');
    expect(calcSrc).toContain('rlsBlocked');
  });
});
