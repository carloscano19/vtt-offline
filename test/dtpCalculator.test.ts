import { describe, it, expect, beforeEach, vi } from 'vitest';

type BestiaryQueryResponse = { data: any; error: any };
let nextBestiaryResponse: BestiaryQueryResponse = { data: [], error: null };
let supabaseConfiguredMock = true;
const schemaCalls: string[] = [];
const fromCalls: string[] = [];
const writeAttemptSpy = vi.fn();

vi.mock('../src/modules/supabase/supabaseClient', () => {
  const makeTableApi = () => ({
    select: () => Promise.resolve(nextBestiaryResponse),
    insert: (...args: any[]) => {
      writeAttemptSpy('insert', ...args);
      throw new Error('public.bestiary es solo lectura');
    },
    upsert: (...args: any[]) => {
      writeAttemptSpy('upsert', ...args);
      throw new Error('public.bestiary es solo lectura');
    },
    update: (...args: any[]) => {
      writeAttemptSpy('update', ...args);
      throw new Error('public.bestiary es solo lectura');
    },
    delete: (...args: any[]) => {
      writeAttemptSpy('delete', ...args);
      throw new Error('public.bestiary es solo lectura');
    }
  });

  return {
    isSupabaseConfigured: () => supabaseConfiguredMock,
    supabase: {
      schema: (schemaName: string) => {
        schemaCalls.push(schemaName);
        return {
          from: (tableName: string) => {
            fromCalls.push(tableName);
            return makeTableApi();
          }
        };
      }
    }
  };
});

import {
  CRIT_TABLES,
  INITIAL_BESTIARY,
  MANEUVER_TABLE,
  PIFIA_TABLES,
  SOCIAL_FAIL_TABLES,
  TABLE_META
} from '../src/modules/dtp/dtpTables';
import {
  bestiaryLerp,
  computeOpenDiceTotal,
  getAttackResult,
  getMagicModTotal,
  interpolateMonsterStats,
  resolveAttack,
  resolveCritical,
  resolveFumble,
  resolveManeuver,
  resolveSocialFail
} from '../src/modules/dtp/dtpCalculator';
import {
  clearBestiaryCache,
  loadBestiary,
  searchBestiary
} from '../src/modules/dtp/bestiaryService';

describe('Bloque 8.1 — Motor DTP (dtpCalculator) frente a casos conocidos de roldice', () => {
  it('1. Tablas físicas WAT-1..WAT-8 coinciden exactamente con roldice (daño, críticos, fallos y fallback Pdur)', () => {
    // WAT-1 Armas de Filo
    expect(getAttackResult('wat1', 'sa', 50)).toMatchObject({ type: 'hit', pv: 0, crit: null });
    expect(getAttackResult('wat1', 'cuero', 78)).toMatchObject({ type: 'critical', pv: 7, crit: 'A' });
    expect(getAttackResult('wat1', 'sa', 98)).toMatchObject({ type: 'critical', pv: 13, crit: 'C' });
    expect(getAttackResult('wat1', 'pdur', 112)).toMatchObject({ type: 'critical', pv: 10, crit: 'T' });
    expect(getAttackResult('wat1', 'sa', 200)).toMatchObject({ type: 'critical', pv: 30, crit: 'E' });

    // WAT-2 Contundentes
    expect(getAttackResult('wat2', 'coraza', 38)).toMatchObject({ type: 'hit', pv: 1, crit: null });
    expect(getAttackResult('wat2', 'cmalla', 96)).toMatchObject({ type: 'critical', pv: 12, crit: 'A' });
    expect(getAttackResult('wat2', 'sa', 128)).toMatchObject({ type: 'critical', pv: 18, crit: 'E' });

    // WAT-3 A 2 manos
    expect(getAttackResult('wat3', 'cuero', 72)).toMatchObject({ type: 'critical', pv: 8, crit: 'A' });
    expect(getAttackResult('wat3', 'sa', 146)).toMatchObject({ type: 'critical', pv: 48, crit: 'E' });

    // WAT-4 Proyectiles
    expect(getAttackResult('wat4', 'sa', 73)).toMatchObject({ type: 'critical', pv: 10, crit: 'A' });
    expect(getAttackResult('wat4', 'cmalla', 138)).toMatchObject({ type: 'critical', pv: 24, crit: 'A' });

    // WAT-5 Garras y dientes (sin Pdur -> fallback a Coraza, zona 20-45 = 'F')
    expect(getAttackResult('wat5', 'sa', 30)).toMatchObject({ type: 'fail', pv: 0, crit: null });
    expect(getAttackResult('wat5', 'sa', 63)).toMatchObject({ type: 'critical', pv: 5, crit: 'T' });
    expect(getAttackResult('wat5', 'pdur', 108)).toEqual(getAttackResult('wat5', 'coraza', 108));
    expect(getAttackResult('wat5', 'pdur', 108)).toMatchObject({ type: 'critical', pv: 8, crit: 'A' });

    // WAT-6 Agarrar (sin Pdur -> fallback a Coraza)
    expect(getAttackResult('wat6', 'pdur', 72)).toEqual(getAttackResult('wat6', 'coraza', 72));
    expect(getAttackResult('wat6', 'pdur', 72)).toMatchObject({ type: 'critical', pv: 2, crit: 'A' });

    // WAT-7 Sin armas y WAT-8 Lanzamiento
    expect(getAttackResult('wat7', 'sa', 98)).toMatchObject({ type: 'critical', pv: 9, crit: 'A' });
    expect(getAttackResult('wat8', 'cueroEnd', 102)).toMatchObject({ type: 'critical', pv: 8, crit: 'A' });
  });

  it('2. Sortilegios dirigidos WSD-1 / WSD-2 / WSD-3 replican roldice (incluyendo doble crítico elemental)', () => {
    // Modificadores WSD-1 por defecto en roldice: tension 0 + distancia 0 + tamano 0 + prep -30 = -30
    expect(getMagicModTotal()).toBe(-30);
    // 2 asaltos (+10) + cerca (+10) + grande (+5) + tensión alta (-10) = +15
    expect(getMagicModTotal({ tension: -10, distancia: 10, tamano: 5, prep: 10 })).toBe(15);

    // WSD-3: dado 65 + BM 40 + WSD1 (-30) - BDM 15 = 60 vs Coraza -> 11B
    const fireAttack = resolveAttack({
      tableKey: 'wsd',
      armorKey: 'coraza',
      rolls: [65],
      bonus1: 40,
      penalty1: 15,
      magicMods: { tension: 0, distancia: 0, tamano: 0, prep: -30, spellTypeId: 'fuego' }
    });
    expect(fireAttack.finalRoll).toBe(60);
    expect(fireAttack.type).toBe('critical');
    expect(fireAttack.pv).toBe(11);
    expect(fireAttack.crit).toBe('B');
    expect(fireAttack.critMod).toBe(-10);
    expect(fireAttack.critTypeLabel).toBe('Impacto + calor');
    expect(fireAttack.critTables).toEqual(['impacto', 'calor']);
    expect(fireAttack.pifiaTable).toBe('hechizo');
  });

  it('3. Tiradas abiertas (95+), regla de pifia (<=19 dado puro vs penalizado) y modo total directo PJ', () => {
    // Tirada abierta 97 + 96 + 42 = 235
    const open = computeOpenDiceTotal([97, 96, 42]);
    expect(open.total).toBe(235);
    expect(open.canRollSecond).toBe(true);
    expect(open.canRollThird).toBe(true);
    expect(open.parts).toEqual([
      { value: 97, isOpen: true },
      { value: 96, isOpen: true },
      { value: 42, isOpen: false }
    ]);

    // Dado puro 19 -> Pifia automática aunque tenga +120 de BO
    const rawPifia = resolveAttack({
      tableKey: 'wat1',
      armorKey: 'sa',
      rolls: [19],
      bonus1: 120,
      penalty1: 0
    });
    expect(rawPifia.type).toBe('pifia');
    expect(rawPifia.pv).toBe(0);
    expect(rawPifia.pifiaTable).toBe('empunada');

    // Regla clave de roldice/index.html: dado puro 25 (>19) con penalizador fuerte cae en finalRoll=10 (zona P) -> ES FALLO SIMPLE, NO PIFIA
    const penalizedMiss = resolveAttack({
      tableKey: 'wat1',
      armorKey: 'coraza',
      rolls: [25],
      bonus1: 0,
      penalty1: 15
    });
    expect(penalizedMiss.finalRoll).toBe(10);
    expect(penalizedMiss.type).toBe('fail');
    expect(penalizedMiss.pv).toBe(0);

    // Modo rápido PJ: total ya sumado (dado + BO = 120) contra BD 20 de un enemigo en cuero -> finalRoll 100 -> 13B en WAT-1
    const directPc = resolveAttack({
      tableKey: 'wat1',
      armorKey: 'cuero',
      directTotal: 120,
      bonus1: 999, // ignorado porque el BO ya está incluido en directTotal
      bonus2: 0,
      penalty1: 20
    });
    expect(directPc.isDirectTotal).toBe(true);
    expect(directPc.finalRoll).toBe(100);
    expect(directPc.type).toBe('critical');
    expect(directPc.pv).toBe(13);
    expect(directPc.crit).toBe('B');
  });

  it('4. Críticos (10 tablas WCT), Pifias (WFP-1..4 incluyendo WFP-3 hechizos), Sociales (WBE2/WBI2) y Maniobras (WM-1)', () => {
    expect(Object.keys(CRIT_TABLES)).toHaveLength(10);
    expect(Object.keys(PIFIA_TABLES)).toHaveLength(4);
    expect(Object.keys(SOCIAL_FAIL_TABLES)).toHaveLength(2);
    expect(MANEUVER_TABLE).toHaveLength(15);
    expect(Object.keys(TABLE_META)).toHaveLength(9);

    // Crítico T (-50): tirada 40 - 50 = -10 -> cae en ≤5
    const critT = resolveCritical('tajo', 40, 'T');
    expect(critT.finalRoll).toBe(-10);
    expect(critT.text).toContain('Sin cortes');

    // Crítico C (0) en Tajo con 90 exacto -> Destripado
    const critC90 = resolveCritical('tajo', 90, 'C');
    expect(critC90.finalRoll).toBe(90);
    expect(critC90.range).toBe('90');
    expect(critC90.text).toContain('Destripado');

    // Crítico E (+20) en Calor con 100 -> 120 -> cabeza
    const critE120 = resolveCritical('calor', 100, 'E');
    expect(critE120.finalRoll).toBe(120);
    expect(critE120.text).toContain('¿Llevas cabeza?');

    // Pifia de hechizo WFP-3 con 80 + mod 0
    const fumbleSpell = resolveFumble('hechizo', 80, 0);
    expect(fumbleSpell.tableTitle).toContain('WFP-3');
    expect(fumbleSpell.text).toContain('El hechizo se interioriza');

    // Pifia de proyectil WFP-2 con 100 + ballesta (+20) = 120
    const fumbleProj = resolveFumble('proyectil', 100, 20);
    expect(fumbleProj.finalRoll).toBe(120);
    expect(fumbleProj.text).toContain('clavas un pie al suelo');

    // Fallo social Elocuencia WBE2 con 80
    const socialFail = resolveSocialFail('elocuencia', 80);
    expect(socialFail.tableTitle).toContain('WBE2');
    expect(socialFail.text).toContain('se convierte en un chiste');

    // Maniobras WM-1: Dificultad media (pifia <19, éxito 56, increíble 120+)
    expect(resolveManeuver('media', 15, 50).outcome).toBe('pifia'); // dado puro <= 19
    expect(resolveManeuver('media', 30, 15).outcome).toBe('fail'); // 45 < 56
    expect(resolveManeuver('media', 45, 20).outcome).toBe('success'); // 65 >= 56
    expect(resolveManeuver('media', 95, 30).outcome).toBe('incredible'); // 125 >= 120
  });

  it('5. Interpolación de monstruos (bestiaryLerp / interpolateMonsterStats) coincide con roldice', () => {
    const trasgo = INITIAL_BESTIARY.find((m) => m.id === 'trasgo')!;
    const ogro = INITIAL_BESTIARY.find((m) => m.id === 'ogro')!;
    const estatua = INITIAL_BESTIARY.find((m) => m.id === 'estatua_fuego')!;

    // Nivel Normal (0.4) en Trasgo: BO 10 + (120-10)*0.4 = 54, BD 15 + 100*0.4 = 55, BL 20 + 120*0.4 = 68, BDM 10 + 80*0.4 = 42
    const trasgoNormal = interpolateMonsterStats(trasgo, 0.4);
    expect(trasgoNormal.BO).toBe(54);
    expect(trasgoNormal.BD).toBe(55);
    expect(trasgoNormal.BL).toBe(68);
    expect(trasgoNormal.BDM).toBe(42);
    expect(trasgoNormal.MM).toBe(39);
    expect(trasgoNormal.BE).toBe('Muy listo'); // factor <= 0.5
    expect(trasgoNormal.BI).toBe('Intimidante');
    expect(trasgoNormal.pvMin).toBe(2);
    expect(trasgoNormal.pvMax).toBe(3);
    expect(trasgoNormal.movementSquares).toBe(7);
    expect(trasgoNormal.suggestedAttackType).toBe('wat5'); // garras y dientes

    // Nivel Muy Fuerte (0.8) en Ogro: factor > 0.5 elige textos de max
    const ogroFuerte = interpolateMonsterStats(ogro, 0.8);
    expect(ogroFuerte.BO).toBe(bestiaryLerp(45, 220, 0.8)); // 185
    expect(ogroFuerte.BE).toBe('Normal');
    expect(ogroFuerte.BI).toBe('Terrorífico');
    expect(ogroFuerte.costPlayerEffect).toBe('1d6 pv');
    expect(ogroFuerte.movementSquares).toBe(8);
    expect(ogroFuerte.suggestedAttackType).toBe('wat2');

    // Estatua indestructible
    const estatuaStats = interpolateMonsterStats(estatua, 0.4);
    expect(estatuaStats.isIndestructible).toBe(true);
    expect(estatuaStats.BO).toBeNull();
    expect(estatuaStats.BL).toBe(68);
    expect(estatuaStats.INI).toBe('*');
    expect(estatuaStats.movementSquares).toBe(0);
    expect(estatuaStats.suggestedAttackType).toBe('wsd');
  });
});

describe('Bloque 8.1 — bestiaryService (solo lectura en public.bestiary + fallback RLS)', () => {
  beforeEach(() => {
    clearBestiaryCache();
    schemaCalls.length = 0;
    fromCalls.length = 0;
    writeAttemptSpy.mockClear();
    supabaseConfiguredMock = true;
    nextBestiaryResponse = { data: [], error: null };
  });

  it('1. Lee public.bestiary en modo solo lectura, fusiona con INITIAL_BESTIARY y nunca intenta escribir', async () => {
    nextBestiaryResponse = {
      data: [
        {
          id: 'orco_guerrero',
          name: 'Orco Guerrero',
          data: {
            id: 'orco_guerrero',
            name: 'Orco Guerrero',
            movement: '6 pasos por turno.',
            actions: ['Hacha de filo (tajo).'],
            min: { BO: 30, BD: 25, BL: 15, BM: 0, BDM: 15, MM: 20, BE: 'Torpe', BI: 'Fiero', INI: 5, pvMin: 2, pvMax: 3 },
            max: { BO: 150, BD: 120, BL: 90, BM: 0, BDM: 80, MM: 70, BE: 'Normal', BI: 'Terrible', INI: 25, pvMin: 4, pvMax: 5 }
          }
        }
      ],
      error: null
    };

    const res = await loadBestiary({ forceRefresh: true });
    expect(schemaCalls).toEqual(['public']);
    expect(fromCalls).toEqual(['bestiary']);
    expect(writeAttemptSpy).not.toHaveBeenCalled();
    expect(res.source).toBe('supabase');
    expect(res.rlsBlocked).toBe(false);
    expect(res.monsters.some((m) => m.id === 'orco_guerrero')).toBe(true);
    expect(res.monsters.some((m) => m.id === 'trasgo')).toBe(true);

    // Búsqueda insensible a acentos
    expect(searchBestiary(res.monsters, 'dragon')).toHaveLength(0);
    expect(searchBestiary(res.monsters, 'orco')).toHaveLength(1);
    expect(searchBestiary(res.monsters, 'gelatinoso')).toHaveLength(1);
  });

  it('2. Si RLS devuelve error 42501 / permiso denegado, usa INITIAL_BESTIARY y marca rlsBlocked=true sin tocar public', async () => {
    nextBestiaryResponse = {
      data: null,
      error: { code: '42501', message: 'permission denied for table bestiary' }
    };

    const res = await loadBestiary({ forceRefresh: true });
    expect(res.source).toBe('fallback');
    expect(res.rlsBlocked).toBe(true);
    expect(res.warning).toContain('RLS');
    expect(res.monsters.length).toBe(INITIAL_BESTIARY.length);
    expect(writeAttemptSpy).not.toHaveBeenCalled();
  });

  it('3. Si public.bestiary devuelve 0 filas (posible bloqueo silencioso RLS), cae a INITIAL_BESTIARY con aviso', async () => {
    nextBestiaryResponse = { data: [], error: null };

    const res = await loadBestiary({ forceRefresh: true });
    expect(res.source).toBe('fallback');
    expect(res.rlsBlocked).toBe(true);
    expect(res.warning).toContain('0 filas');
    expect(res.monsters.length).toBe(INITIAL_BESTIARY.length);
  });
});
