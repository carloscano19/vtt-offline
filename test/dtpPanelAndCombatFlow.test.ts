import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useGameStore } from '../src/stores/useGameStore';
import {
  useUIStore,
  DEFAULT_DTP_PANEL_WIDTH,
  DTP_PANEL_WIDTH_STORAGE_KEY,
  clampDtpPanelWidth,
  readInitialDtpPanelWidth
} from '../src/stores/useUIStore';
import { Entity } from '../src/types/entity';
import { INITIAL_BESTIARY, DtpMonster } from '../src/modules/dtp/dtpTables';
import { findBestiaryMatchForTokenName } from '../src/modules/dtp/bestiaryService';
import {
  extractStatusesFromEffectText,
  findRangeRowIndex,
  formatDtpRange,
  inferDefaultAttackType,
  interpolateMonsterStats,
  parseMonsterActionAttack,
  resolveAttack,
  resolveCritical,
  resolveFumble
} from '../src/modules/dtp/dtpCalculator';
import { createTokenDtpFromMonster } from '../src/modules/dtp/tokenDtpHelpers';
import { PixiRenderer } from '../src/pixi/PixiRenderer';
import { screenToWorld, worldToScreen } from '../src/pixi/utils/coordinates';
import { findEntityAtPosition } from '../src/pixi/utils/hitTesting';
import { cleanTokenName, resolveTokenDisplayName } from '../src/utils/tokenName';
import { normalizeEntity, normalizeGameState } from '../src/modules/persistence/normalizer';
import { isPureToken, partitionDtpTokens } from '../src/ui/master/components/dtp/DtpCombatSidebar';
import {
  buildDtpCombatantOptions,
  formatDtpCombatantDisplayName
} from '../src/ui/master/components/dtp/DtpCalculatorPanel';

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

  it('5. Panel DTP abierto: redimensionar renderer al hueco libre, clic selecciona el token (no el mapa) y arrastrar lo mueve', () => {
    // Simular apertura del panel DTP izquierdo: el canvas pasa de left=40, width=1000 a left=356, width=684
    const renderer = new PixiRenderer(true);
    const screen = { width: 1000, height: 800 };
    const resizeSpy = vi.fn((w: number, h: number) => {
      screen.width = w;
      screen.height = h;
    });
    const camera = { x: 100, y: 50, zoom: 1.25 };

    (renderer as any).isInitialized = true;
    (renderer as any).app = {
      screen,
      renderer: { resize: resizeSpy }
    };
    (renderer as any).worldContainer = {
      x: 1000 / 2 - camera.x * camera.zoom,
      y: 800 / 2 - camera.y * camera.zoom
    };
    (renderer as any).lastCamera = camera;

    // Al abrir el panel DTP izquierdo, ResizeObserver llama a renderer.resize(684, 800)
    const didResize = renderer.resize(684, 800);
    expect(didResize).toBe(true);
    expect(resizeSpy).toHaveBeenCalledWith(684, 800);
    expect(screen.width).toBe(684);
    expect(screen.height).toBe(800);
    expect((renderer as any).worldContainer.x).toBeCloseTo(684 / 2 - camera.x * camera.zoom, 5);
    expect((renderer as any).worldContainer.y).toBeCloseTo(800 / 2 - camera.y * camera.zoom, 5);

    // Escena con un mapa grande de fondo y un token encima
    const mapEntity: Entity = {
      id: 'map_bg',
      type: 'map',
      name: 'Mazmorra',
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 0,
      visibleToPlayers: true,
      locked: false,
      mapData: { resolution: { map_size: { x: 20, y: 20 }, pixels_per_grid: 70 } }
    };
    const tokenEntity = makeToken({
      id: 'tok_hero',
      name: 'Guerrero',
      x: 175,
      y: 105,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10
    });
    useGameStore.getState().addEntity(mapEntity);
    useGameStore.getState().addEntity(tokenEntity);
    useUIStore.getState().setDtpPanelOpen(true);

    // Rectángulo vivo del <canvas> con el panel izquierdo abierto (left=356, width=684)
    const liveCanvasRect = { left: 356, top: 56, width: 684, height: 800 };

    // Posición en pantalla donde Pixi dibuja el token tras redimensionar
    const drawnScreenPos = {
      x: (renderer as any).worldContainer.x + tokenEntity.x * camera.zoom,
      y: (renderer as any).worldContainer.y + tokenEntity.y * camera.zoom
    };
    const expectedScreenPos = worldToScreen(
      { x: tokenEntity.x, y: tokenEntity.y },
      camera,
      liveCanvasRect.width,
      liveCanvasRect.height
    );
    expect(drawnScreenPos.x).toBeCloseTo(expectedScreenPos.x, 5);
    expect(drawnScreenPos.y).toBeCloseTo(expectedScreenPos.y, 5);

    // Clic del usuario sobre el token en coordenadas de ventana (clientX / clientY)
    const clickClientX = liveCanvasRect.left + drawnScreenPos.x;
    const clickClientY = liveCanvasRect.top + drawnScreenPos.y;
    const localPointer = {
      x: clickClientX - liveCanvasRect.left,
      y: clickClientY - liveCanvasRect.top
    };
    const clickWorld = screenToWorld(localPointer, camera, liveCanvasRect.width, liveCanvasRect.height);

    // Hit-test debe devolver el token y NO el mapa de fondo
    const getBounds = (ent: Entity) =>
      ent.type === 'map' ? { width: 1400, height: 1400 } : { width: 70, height: 70 };
    const hit = findEntityAtPosition(
      useGameStore.getState().game.entities,
      clickWorld,
      camera.zoom,
      getBounds
    );
    expect(hit?.id).toBe('tok_hero');

    // Regresión: si el renderer NO se hubiera redimensionado (1000 px en lugar de 684 px),
    // ese mismo píxel visual habría caído fuera del token y habría seleccionado el mapa
    const buggyDrawnScreenX = 1000 / 2 - camera.x * camera.zoom + tokenEntity.x * camera.zoom;
    const buggyClickWorld = screenToWorld(
      { x: buggyDrawnScreenX, y: drawnScreenPos.y },
      camera,
      liveCanvasRect.width,
      liveCanvasRect.height
    );
    const buggyHit = findEntityAtPosition(
      useGameStore.getState().game.entities,
      buggyClickWorld,
      camera.zoom,
      getBounds
    );
    expect(buggyHit?.id).toBe('map_bg');

    useUIStore.getState().selectEntity(hit!.id);
    expect(useUIStore.getState().selectedEntityIds).toEqual(['tok_hero']);

    // Arrastrar 100px a la derecha y 50px abajo en pantalla mueve el token exactamente (100/zoom, 50/zoom)
    const dragEndWorld = screenToWorld(
      { x: localPointer.x + 100, y: localPointer.y + 50 },
      camera,
      liveCanvasRect.width,
      liveCanvasRect.height
    );
    const dx = dragEndWorld.x - clickWorld.x;
    const dy = dragEndWorld.y - clickWorld.y;
    useGameStore.getState().updateEntity(
      tokenEntity.id,
      { x: tokenEntity.x + dx, y: tokenEntity.y + dy },
      true
    );

    const moved = useGameStore.getState().game.entities.find((e) => e.id === 'tok_hero')!;
    expect(moved.x).toBeCloseTo(tokenEntity.x + 100 / camera.zoom, 5);
    expect(moved.y).toBeCloseTo(tokenEntity.y + 50 / camera.zoom, 5);

    // Verificar en código fuente que PixiCanvas usa ResizeObserver -> renderer.resize() y getBoundingClientRect() en vivo
    const canvasSrc = fs.readFileSync(path.join(process.cwd(), 'src/pixi/PixiCanvas.tsx'), 'utf8');
    expect(canvasSrc).toContain('ResizeObserver');
    expect(canvasSrc).toContain('rendererRef.current?.resize(width, height)');
    expect(canvasSrc).toContain('el.getBoundingClientRect()');
  });

  it('6. Limpieza de nombres de tokens nuevos (extensión, -removebg-preview, guiones y guiones bajos)', () => {
    expect(cleanTokenName('goblin_arquero-removebg-preview.png')).toBe('goblin arquero');
    expect(cleanTokenName('Guerrero-Enano-removebg-preview (1).webp')).toBe('Guerrero Enano');
    expect(cleanTokenName('orco_jefe_nobg.jpg')).toBe('orco jefe');
    expect(cleanTokenName('mago--oscuro__nivel_3.jpeg')).toBe('mago oscuro nivel 3');
    expect(cleanTokenName('-removebg-preview.png')).toBe('Token');
    expect(cleanTokenName('   ')).toBe('Token');
  });

  it('7. Usabilidad del panel DTP: sin valores inventados, etiquetas Vida (PV)/Poder (PP), tooltips, Otros (sin bando) y guía de 3 pasos', () => {
    const root = process.cwd();
    const sidebarSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpCombatSidebar.tsx'),
      'utf8'
    );
    const editorSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpTokenSheetEditor.tsx'),
      'utf8'
    );
    const calcSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpCalculatorPanel.tsx'),
      'utf8'
    );

    // No inventa valores por defecto para tokens sin ficha al renderizar ni en el editor
    // (createDefaultTokenDtp solo se usa explícitamente al pulsar «Hacer PNJ» o «Crear ficha básica»)
    expect(editorSrc).not.toContain('createDefaultTokenDtp');
    expect(sidebarSrc).toContain('Sin ficha');
    expect(sidebarSrc).toContain('Rellenar ficha');
    expect(sidebarSrc).toContain('Vincular al bestiario');

    // Etiquetas claras
    expect(sidebarSrc).toContain('Vida (PV)');
    expect(sidebarSrc).toContain('Poder (PP)');

    // Tooltips exactos en los iconos y botón contextual "🎯 Atacar a este" (sin botón fijo del escudo)
    expect(sidebarSrc).toContain('title="Atacar con este"');
    expect(sidebarSrc).not.toContain('title="Recibe el ataque"');
    expect(sidebarSrc).toContain('🎯 Atacar a este');
    expect(sidebarSrc).toContain('title="Editar ficha"');
    expect(sidebarSrc).toContain('title="Ver acciones"');
    expect(sidebarSrc).toContain('title="Matar"');

    // Sección Otros (sin clasificar) con botones de cambio rápido
    expect(sidebarSrc).toContain('Otros (sin clasificar)');
    expect(sidebarSrc).toContain('Hacer enemigo');
    expect(sidebarSrc).toContain('Hacer PJ');
    expect(sidebarSrc).toContain('Hacer PNJ');
    expect(sidebarSrc).toContain('Es un objeto');

    // Guía de 3 pasos en la calculadora de ataque
    expect(calcSrc).toContain('1. Elige quién ataca');
    expect(calcSrc).toContain('2. Elige el objetivo');
    expect(calcSrc).toContain('3. Teclea el dado');
  });

  it('8. Coincidencia automática con el bestiario y vinculación de neutrales/enemigos rellenando todos los stats y pasando a Enemigo', () => {
    const spiderMonster: DtpMonster = {
      id: 'arana_gigante',
      name: 'Araña Gigante',
      min: {
        BO: 35,
        BD: 25,
        BL: 20,
        BM: 0,
        BDM: 15,
        MM: 25,
        BE: null,
        BI: null,
        pvMin: 2,
        pvMax: 2,
        INI: 10
      },
      max: {
        BO: 75,
        BD: 55,
        BL: 40,
        BM: 10,
        BDM: 35,
        MM: 45,
        BE: null,
        BI: null,
        pvMin: 4,
        pvMax: 4,
        INI: 25
      },
      actions: ['Mordisco venenoso (d100 veneno)', 'Telaraña inmovilizadora']
    };
    const monsters = [...INITIAL_BESTIARY, spiderMonster];

    // Coincidencias por nombre de token (insensible a acentos, plurales, numeración)
    expect(findBestiaryMatchForTokenName('araña', monsters)?.id).toBe('arana_gigante');
    expect(findBestiaryMatchForTokenName('Araña 2', monsters)?.id).toBe('arana_gigante');
    expect(findBestiaryMatchForTokenName('trasgo arquero', monsters)?.id).toBe('trasgo');
    expect(findBestiaryMatchForTokenName('Guardia desconocido', monsters)).toBeNull();

    // Token neutral sin ficha vinculado al bestiario -> rellena BO/BD/BL/BM/BDM/MM/PV/armadura/acciones y pasa a Enemigo
    const neutralTok = makeToken({
      id: 'tok_arana',
      name: 'araña',
      side: 'neutral',
      dtp: undefined
    });
    useGameStore.getState().addEntity(neutralTok);
    useGameStore.setState({ past: [], future: [] });

    useGameStore.getState().linkTokenToBestiaryMonster('tok_arana', spiderMonster, 0.5, {
      makeEnemy: true,
      syncMovementBudget: true
    });

    const linked = useGameStore.getState().game.entities.find((e) => e.id === 'tok_arana')!;
    expect(linked.side).toBe('enemigo');
    expect(linked.dtp).toBeDefined();
    expect(linked.dtp?.BO).toBe(55);
    expect(linked.dtp?.BD).toBe(40);
    expect(linked.dtp?.BL).toBe(30);
    expect(linked.dtp?.BM).toBe(5);
    expect(linked.dtp?.BDM).toBe(25);
    expect(linked.dtp?.MM).toBe(35);
    expect(linked.dtp?.pvMax).toBe(60);
    expect(linked.dtp?.pvCurrent).toBe(60);
    expect(linked.dtp?.armor).toBe('cuero');
    expect(linked.dtp?.actions).toEqual(['Mordisco venenoso (d100 veneno)', 'Telaraña inmovilizadora']);

    // Un solo paso de Deshacer revierte tanto la ficha como el cambio de bando
    useGameStore.getState().undo();
    const reverted = useGameStore.getState().game.entities.find((e) => e.id === 'tok_arana')!;
    expect(reverted.side).toBe('neutral');
    expect(reverted.dtp).toBeUndefined();
  });

  it('9. Ancho del panel DTP (420 px por defecto, redimensionable con persistencia en localStorage)', () => {
    expect(DEFAULT_DTP_PANEL_WIDTH).toBe(420);
    expect(clampDtpPanelWidth(200)).toBe(340);
    expect(clampDtpPanelWidth(9999)).toBeLessThanOrEqual(760);

    // Simular localStorage en entorno Node
    const storageMap = new Map<string, string>();
    const prevWindow = (globalThis as any).window;
    (globalThis as any).window = {
      innerWidth: 1600,
      localStorage: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, v),
        removeItem: (k: string) => storageMap.delete(k)
      }
    };

    try {
      expect(readInitialDtpPanelWidth()).toBe(420);
      useUIStore.getState().setDtpPanelWidth(510);
      expect(useUIStore.getState().dtpPanelWidth).toBe(510);
      expect(storageMap.get(DTP_PANEL_WIDTH_STORAGE_KEY)).toBe('510');
      expect(readInitialDtpPanelWidth()).toBe(510);
    } finally {
      (globalThis as any).window = prevWindow;
    }
  });

  it('10. Bestiario visible arriba del panel, buscador prefiltrado, aviso al soltar desde Biblioteca y calculadora en grande (solo Máster)', () => {
    const root = process.cwd();
    const sidebarSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpCombatSidebar.tsx'),
      'utf8'
    );
    const linkerSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpBestiaryLinkerModal.tsx'),
      'utf8'
    );
    const promptSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpBestiaryPromptBanner.tsx'),
      'utf8'
    );
    const modalSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpCalculatorModal.tsx'),
      'utf8'
    );
    const librarySrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/LibraryTab.tsx'),
      'utf8'
    );
    const canvasSrc = fs.readFileSync(path.join(root, 'src/pixi/PixiCanvas.tsx'), 'utf8');
    const playersSrc = fs.readFileSync(path.join(root, 'src/ui/players/PlayersApp.tsx'), 'utf8');
    const remoteSrc = fs.readFileSync(path.join(root, 'src/ui/remote/RemotePlayerApp.tsx'), 'utf8');

    // Indicador de origen del bestiario arriba del panel
    expect(sidebarSrc).toContain('Bestiario: Supabase (');
    expect(sidebarSrc).toContain('no se pudo leer Supabase');

    // Tamaño del panel, tirador de redimensionado, letra 15-16 px y sin mini calculadora embebida
    expect(sidebarSrc).toContain('cursor-col-resize');
    expect(sidebarSrc).toContain('text-[16px]');
    expect(sidebarSrc).toContain('text-[15px]');
    expect(sidebarSrc).not.toContain('<DtpCalculatorPanel');

    // Buscador de criaturas prefiltrado con deslizador de nivel
    expect(linkerSrc).toContain('setQuery(initialQuery)');
    expect(linkerSrc).toContain('makeEnemy: true');
    expect(linkerSrc).toContain('type="range"');

    // Aviso Sí/No al soltar o añadir desde la Biblioteca
    expect(promptSrc).toContain('¿Vincular con «');
    expect(promptSrc).toContain('del bestiario?');
    expect(librarySrc).toContain('findBestiaryMatchForTokenName');
    expect(canvasSrc).toContain('findBestiaryMatchForTokenName');

    // Ventana flotante amplia con botón de cerrar y aislamiento de TV / Remotos
    expect(modalSrc).toContain('Cerrar');
    expect(playersSrc).not.toContain('DtpCalculatorModal');
    expect(playersSrc).not.toContain('DtpBestiaryLinkerModal');
    expect(remoteSrc).not.toContain('DtpCalculatorModal');
    expect(remoteSrc).not.toContain('DtpBestiaryLinkerModal');
  });

  it('11. Nombres de tarjeta: nombre del token, fallback a asset limpio con cleanTokenName y "Token sin nombre"', () => {
    expect(resolveTokenDisplayName('Boromir', 'guerrero-removebg-preview.png')).toBe('Boromir');
    expect(resolveTokenDisplayName('', 'arana_grande-removebg-preview.png')).toBe('arana grande');
    expect(resolveTokenDisplayName('   ', 'Goblin-Arquero.webp')).toBe('Goblin Arquero');
    expect(resolveTokenDisplayName('', '')).toBe('Token sin nombre');
    expect(resolveTokenDisplayName(undefined, null)).toBe('Token sin nombre');
  });

  it('12. Tabla de ataque por defecto: nunca Sortilegios si BM = 0 (ej. Araña Grande), solo lanzadoras con BM > 0 y conjuros', () => {
    const aranaGrande: DtpMonster = {
      id: 'arana_grande',
      name: 'Araña Grande',
      min: {
        BO: 50,
        BD: 30,
        BL: 45,
        BM: 0,
        BDM: 20,
        MM: 30,
        BE: null,
        BI: null,
        pvMin: 2,
        pvMax: 3,
        INI: 10
      },
      max: {
        BO: 80,
        BD: 55,
        BL: 70,
        BM: 0,
        BDM: 35,
        MM: 45,
        BE: null,
        BI: null,
        pvMin: 4,
        pvMax: 5,
        INI: 20
      },
      actions: [
        'Garras y Mandíbulas (BO +70, daño de veneno y resistencia a la magia)',
        'Red de Telaraña (BL +65, atrapa al objetivo)'
      ]
    };

    const stats = interpolateMonsterStats(aranaGrande, 0.5);
    expect(stats.BM).toBe(0);
    expect(stats.suggestedAttackType).not.toBe('wsd');
    expect(stats.suggestedAttackType).toBe('wat5');

    // Con BM = 0 incluso si el texto mencionara "hechizo", no elige Sortilegios
    expect(inferDefaultAttackType(['Inmune a hechizo, muerde con garras'], 0)).toBe('wat5');
    // Solo si BM > 0 Y tiene acciones de conjuro elige Sortilegios
    expect(inferDefaultAttackType(['Lanza bolas de fuego y sortilegios'], 55)).toBe('wsd');
    // Si BM > 0 pero solo ataca con espada, sigue siendo físico
    expect(inferDefaultAttackType(['Espada larga (BO +60, Corte)'], 40)).toBe('wat1');
  });

  it('13. Acciones clicables: parseMonsterActionAttack extrae stat (BO/BL/BM), bonus numérico y tabla de daño', () => {
    expect(parseMonsterActionAttack('Garras y Mandíbulas (BO +70, daño de Corte)')).toEqual({
      stat: 'BO',
      bonus: 70,
      tableKey: 'wat1'
    });
    expect(parseMonsterActionAttack('Garras y Mandíbulas (BO +70)')).toEqual({
      stat: 'BO',
      bonus: 70,
      tableKey: 'wat5'
    });
    expect(parseMonsterActionAttack('Red de Telaraña (BL +65, inmoviliza)')).toEqual({
      stat: 'BL',
      bonus: 65,
      tableKey: 'wat6'
    });
    expect(parseMonsterActionAttack('Porra pesada (BO +55, golpe contundente)')).toEqual({
      stat: 'BO',
      bonus: 55,
      tableKey: 'wat2'
    });
    expect(parseMonsterActionAttack('Rayo arcano (BM +60)')).toEqual({
      stat: 'BM',
      bonus: 60,
      tableKey: 'wsd'
    });
    // Si no se puede deducir la tabla, devuelve tableKey: null para dejar la tabla actual
    expect(parseMonsterActionAttack('Embestida misteriosa (BO +45)')).toEqual({
      stat: 'BO',
      bonus: 45,
      tableKey: null
    });
    // Sin bonus numérico explícito no es botón clicable
    expect(parseMonsterActionAttack('Puede trepar por techos y paredes sin penalización')).toBeNull();
  });

  it('14. Relación tarjeta ↔ mapa, Otros plegada por defecto solo con tokens, y aviso de token sin ficha en calculadora', () => {
    const root = process.cwd();
    const sidebarSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpCombatSidebar.tsx'),
      'utf8'
    );
    const calcSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpCalculatorPanel.tsx'),
      'utf8'
    );
    const tokensLayerSrc = fs.readFileSync(
      path.join(root, 'src/pixi/layers/TokensLayer.ts'),
      'utf8'
    );

    // Otros (sin bando) plegada por defecto y filtrando solo tokens puros
    expect(sidebarSrc).toContain('useState(false)');
    expect(sidebarSrc).toContain('function isPureToken(');

    // Hover en tarjeta resalta en mapa y clic centra cámara + selecciona
    expect(sidebarSrc).toContain('setHoveredDtpEntityId(');
    expect(sidebarSrc).toContain('setMasterCamera({ x: ent.x, y: ent.y })');
    expect(tokensLayerSrc).toContain('setHoveredEntityId(');

    // Acciones clicables, cambio de tabla -> BDM/BD y aviso sin ficha con Rellenar ficha y campos rápidos
    expect(calcSrc).toContain('parseMonsterActionAttack');
    expect(calcSrc).toContain('handleSelectTable');
    expect(calcSrc).toContain('no tiene ficha: su BD y armadura cuentan como 0');
    expect(calcSrc).toContain('Rellenar ficha');
  });

  it('15. Regresión normalizer (entity.light en tokens): PJ en Personajes, enemigo en Enemigos y neutral en Otros sin descartarlos', () => {
    // Crear tokens con la misma forma real de la app (pasados por normalizeEntity / normalizeGameState)
    const pjRaw = makeToken({ id: 'real_pj', name: 'Aragorn', side: 'jugador' });
    const enemyRaw = makeToken({ id: 'real_enemy', name: 'Araña Grande', side: 'enemigo' });
    const neutralRaw = makeToken({ id: 'real_neutral', name: 'Aldeano', side: 'neutral' });
    const mapRaw: Entity = {
      id: 'real_map',
      type: 'map',
      name: 'Cueva',
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 0,
      visibleToPlayers: true,
      locked: false
    };
    const objRaw: Entity = {
      id: 'real_obj',
      type: 'object',
      name: 'Cofre',
      x: 70,
      y: 70,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 5,
      visibleToPlayers: true,
      locked: false
    };
    const effectRaw: Entity = {
      id: 'real_fx',
      type: 'effect',
      name: 'Fuego',
      x: 140,
      y: 70,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 15,
      visibleToPlayers: true,
      locked: false
    };
    const lightRaw: Entity = {
      id: 'real_light',
      type: 'light',
      name: 'Antorcha',
      x: 210,
      y: 70,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 45,
      visibleToPlayers: true,
      locked: false
    };
    const doorRaw: Entity = {
      id: 'real_door',
      type: 'door',
      name: 'Puerta 1',
      x: 280,
      y: 70,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 40,
      visibleToPlayers: true,
      locked: false
    };
    const wallRaw: Entity = {
      id: 'real_wall',
      type: 'wall',
      name: 'Pared',
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 50,
      visibleToPlayers: false,
      locked: false,
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 }
      ]
    };

    const normalizedGame = normalizeGameState({
      ...useGameStore.getState().game,
      entities: [pjRaw, enemyRaw, neutralRaw, mapRaw, objRaw, effectRaw, lightRaw, doorRaw, wallRaw]
    });

    // Confirmar que el normalizer añade `light` por defecto a TODOS los tokens (la causa de la regresión)
    const normalizedPj = normalizedGame.entities.find((e) => e.id === 'real_pj')!;
    const normalizedEnemy = normalizedGame.entities.find((e) => e.id === 'real_enemy')!;
    const normalizedNeutral = normalizedGame.entities.find((e) => e.id === 'real_neutral')!;
    expect(normalizedPj.light).toBeDefined();
    expect(normalizedEnemy.light).toBeDefined();
    expect(normalizedNeutral.light).toBeDefined();

    // También al pasar por normalizeEntity / addEntity
    expect(isPureToken(normalizeEntity(pjRaw))).toBe(true);
    expect(isPureToken(normalizeEntity(objRaw))).toBe(false);
    expect(isPureToken(normalizeEntity(effectRaw))).toBe(false);
    expect(isPureToken(normalizeEntity(mapRaw))).toBe(false);

    // Partición exacta: PJ en Personajes, enemigo en Enemigos, neutral en Otros; resto excluidos
    const { pjs, enemies, others } = partitionDtpTokens(normalizedGame.entities);
    expect(pjs.map((e) => e.id)).toEqual(['real_pj']);
    expect(enemies.map((e) => e.id)).toEqual(['real_enemy']);
    expect(others.map((e) => e.id)).toEqual(['real_neutral']);
  });

  it('16. Acciones del enemigo uniformes en tarjetas con botón "Usar (BO/BL/BM +N)" y tablas completas interactivas con override del máster', () => {
    // Helpers de tabla completa y extracción de estados desde fila activa / elegida por el máster
    const tajoRows = [
      [-49, 5, 'Demasiado débil.'],
      [6, 20, 'Corte superficial, 3 PV y sangrando 1 pv/asalto.'],
      [21, 50, 'Aturdido 2 asaltos y derribado al suelo.'],
      [51, 999, 'Inconsciente 3 asaltos y quemado.']
    ] as const;

    expect(findRangeRowIndex(tajoRows, 12)).toBe(1);
    expect(findRangeRowIndex(tajoRows, 40)).toBe(2);
    expect(formatDtpRange(-49, 5)).toBe('≤5');
    expect(formatDtpRange(6, 20)).toBe('6–20');
    expect(formatDtpRange(50, 50)).toBe('50');
    expect(formatDtpRange(120, 999)).toBe('120+');

    expect(extractStatusesFromEffectText(tajoRows[1][2])).toContain('Sangrando');
    expect(extractStatusesFromEffectText(tajoRows[2][2])).toEqual(
      expect.arrayContaining(['Aturdido', 'Derribado'])
    );
    expect(extractStatusesFromEffectText(tajoRows[3][2])).toEqual(
      expect.arrayContaining(['Inconsciente', 'Quemado'])
    );

    const root = process.cwd();
    const calcSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpCalculatorPanel.tsx'),
      'utf8'
    );
    const tableSrc = fs.readFileSync(
      path.join(root, 'src/ui/master/components/dtp/DtpInteractiveTable.tsx'),
      'utf8'
    );

    // 1. Acciones del enemigo: todas en el mismo formato de tarjeta + botón Usar (STAT +N)
    expect(calcSrc).toContain('data-action-card={idx}');
    expect(calcSrc).toContain('Usar ({parsed.stat}');

    // 2. Tablas completas interactivas con auto-scroll, fila elegida por el máster y Volver a la calculada
    expect(tableSrc).toContain("scrollIntoView({ block: 'center', behavior: 'smooth' })");
    expect(tableSrc).toContain('Elegida por el máster');
    expect(tableSrc).toContain('Volver a la calculada');
    expect(calcSrc).toContain('<DtpInteractiveTable');
    expect(calcSrc).toContain('WM-1 · Tabla completa de Maniobras');
    expect(calcSrc).toContain('PIFIA_TABLES[fumbleTableKey].rows');
    expect(calcSrc).not.toContain('Social (WBE2/WBI2)');
  });

  it('17. Desplegables Atacante/Objetivo: optgroups ordenados, nombres limpiados con asset y cleanTokenName, numeración de sin nombre, solo tokens y resaltado al pasar ratón', () => {
    // Limpieza al mostrar sin alterar el nombre guardado
    expect(formatDtpCombatantDisplayName('arañas-removebg-preview', 'arañas-removebg-preview.png')).toBe('arañas');
    expect(formatDtpCombatantDisplayName('', 'goblin_arquero-removebg-preview.webp')).toBe('goblin arquero');
    expect(formatDtpCombatantDisplayName('Aragorn', 'otro.png')).toBe('Aragorn');
    expect(formatDtpCombatantDisplayName('', undefined)).toBe('Token sin nombre');

    const spiderSaved = makeToken({
      id: 'en_spider',
      name: 'arañas-removebg-preview',
      side: 'enemigo',
      assetId: 'asset_spider'
    });

    const entities: Entity[] = [
      makeToken({ id: 'pj_legolas', name: 'Legolas', side: 'jugador' }),
      makeToken({ id: 'pj_aragorn', name: 'Aragorn', side: 'jugador' }),
      spiderSaved,
      makeToken({ id: 'en_orco', name: '', side: 'enemigo', assetId: 'asset_orco' }),
      makeToken({ id: 'oth_aldeano', name: 'Aldeano', side: 'neutral' }),
      makeToken({ id: 'oth_unnamed_a', name: '', side: 'neutral' }),
      makeToken({ id: 'oth_unnamed_b', name: '   ', side: 'neutral' }),
      // Entidades que NO son token (objetos, decoración, efectos, mapas): excluidas de "Otros"
      {
        id: 'obj_mesa',
        type: 'object',
        name: 'Mesa',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        zIndex: 5,
        visibleToPlayers: true,
        locked: false
      },
      {
        id: 'fx_fuego',
        type: 'effect',
        name: 'Antorcha',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        zIndex: 5,
        visibleToPlayers: true,
        locked: false
      },
      {
        id: 'map_bg',
        type: 'map',
        name: 'Taberna',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        zIndex: 0,
        visibleToPlayers: true,
        locked: false
      }
    ];

    const groups = buildDtpCombatantOptions(entities, {
      asset_spider: 'arañas-removebg-preview.png',
      asset_orco: 'Orco_Guerrero-removebg-preview.png'
    });

    // 1. PJs ordenados alfabéticamente
    expect(groups.pjs.map((o) => o.label)).toEqual(['Aragorn', 'Legolas']);

    // 2. Enemigos: nombre antiguo limpiado + nombre resuelto desde asset, en orden alfabético
    expect(groups.enemies.map((o) => o.label)).toEqual(['arañas', 'Orco Guerrero']);
    // El nombre guardado en la entidad no se muta
    expect(spiderSaved.name).toBe('arañas-removebg-preview');

    // 3. Otros (sin bando): solo tokens (sin objetos ni efectos ni mapas) y sin nombre numerados
    expect(groups.others.map((o) => o.id)).toEqual(['oth_aldeano', 'oth_unnamed_a', 'oth_unnamed_b']);
    expect(groups.others.map((o) => o.label)).toEqual([
      'Aldeano',
      'Token sin nombre 1',
      'Token sin nombre 2'
    ]);

    // Si solo queda 1 token sin nombre, no necesita numeración
    const singleUnnamed = buildDtpCombatantOptions([makeToken({ id: 'solo', name: '', side: 'neutral' })], {});
    expect(singleUnnamed.others.map((o) => o.label)).toEqual(['Token sin nombre']);

    // 4. Verificación en DtpCalculatorPanel.tsx: optgroups exactos y resaltado en mapa al pasar el ratón
    const calcSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/ui/master/components/dtp/DtpCalculatorPanel.tsx'),
      'utf8'
    );
    expect(calcSrc).toContain('<optgroup label="Personajes (PJ)">');
    expect(calcSrc).toContain('<optgroup label="Enemigos">');
    expect(calcSrc).toContain('<optgroup label="Otros (sin bando)">');
    expect(calcSrc).toContain('onMouseEnter={() => setHoveredDtpEntityId(opt.id)}');
    expect(calcSrc).toContain('onMouseLeave={() => setHoveredDtpEntityId(null)}');
  });
});
