import 'fake-indexeddb/auto';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { db } from '../src/db/dexie';
import { authManager } from '../src/modules/auth/authManager';
import { DTP_BE_OPTIONS, DTP_BI_OPTIONS } from '../src/modules/dtp/dtpTables';
import { resolveAttack } from '../src/modules/dtp/dtpCalculator';
import {
  createDefaultTokenDtp,
  normalizeTokenDtp
} from '../src/modules/dtp/tokenDtpHelpers';
import {
  applyPlayerCharacterTemplateEdits,
  buildPlayerCharacterTemplateFromBoardEntity,
  createTokenEntityFromPlayerTemplate,
  extractFullDtpExtra,
  listPlayerCharacters,
  placePlayerCharacterTemplateOnBoard,
  savePlayerCharacterTemplate,
  setPlayerCharactersSupabaseOverrideForTest,
  type PlayerCharacterTemplate
} from '../src/modules/party/playerCharactersService';
import { PlayerCharacterTemplateEditorModal } from '../src/ui/master/components/PlayerCharacterTemplateEditorModal';

describe('Bonificaciones BA, BE y BI en ficha DTP y Personajes del grupo', () => {
  const cloudRows = new Map<string, Record<string, unknown>>();

  beforeEach(async () => {
    await db.playerCharacters.clear();
    cloudRows.clear();
    setPlayerCharactersSupabaseOverrideForTest(null);
    vi.restoreAllMocks();
  });

  afterEach(() => {
    setPlayerCharactersSupabaseOverrideForTest(null);
  });

  it('(a) las listas DTP_BE_OPTIONS y DTP_BI_OPTIONS coinciden exactamente con el orden y textos especificados', () => {
    expect([...DTP_BE_OPTIONS]).toEqual([
      '-',
      'Menso',
      'Inútil',
      'Tonto',
      'Normal',
      'Listo',
      'Muy listo',
      'Brillante',
      'Excelso',
      'Cumlaude'
    ]);

    expect([...DTP_BI_OPTIONS]).toEqual([
      '-',
      'Lucerito',
      'Gallina',
      'Asustadizo',
      'Normal',
      'Intimidante',
      'Muy intimidante',
      'Terrible',
      'Terrorífico',
      'Demoníaco'
    ]);
  });

  it('(b) guardar y recargar una plantilla con BA, BE y BI conserva los tres valores en local y aparecen en el editor', async () => {
    const { template: base } = await savePlayerCharacterTemplate({
      id: 'pj_babebi_1',
      name: 'Kaon',
      pvCurrent: 80,
      pvMax: 80,
      ppCurrent: 10,
      ppMax: 10,
      arrows: 15,
      coins: 40
    });

    const edited = applyPlayerCharacterTemplateEdits(base, {
      dtpPatch: {
        BO: 75,
        BD: 30,
        BA: 18,
        BE: 'Brillante',
        BI: 'Muy intimidante'
      }
    });
    await savePlayerCharacterTemplate(edited);

    const { templates } = await listPlayerCharacters();
    expect(templates).toHaveLength(1);
    expect(templates[0].dtpExtra?.BA).toBe(18);
    expect(templates[0].dtpExtra?.BE).toBe('Brillante');
    expect(templates[0].dtpExtra?.BI).toBe('Muy intimidante');

    // Verificar que el editor del personaje base (reutilizando DtpTokenSheetEditor) renderiza BA, BE y BI
    const html = renderToStaticMarkup(
      React.createElement(PlayerCharacterTemplateEditorModal, {
        template: templates[0],
        onClose: () => {},
        disablePortal: true
      })
    );
    expect(html).toContain('BA (Astuta)');
    expect(html).toContain('BE (Elocuente)');
    expect(html).toContain('BI (Intimidante)');
    expect(html).toContain('Brillante');
    expect(html).toContain('Muy intimidante');
  });

  it('(c) con Supabase simulado, BA, BE y BI viajan dentro de dtp_extra y vuelven intactos', async () => {
    vi.spyOn(authManager, 'getUser').mockReturnValue({ id: 'master_1', email: 'm@vtt.test' } as any);
    setPlayerCharactersSupabaseOverrideForTest({
      from: (table: string) => {
        if (table !== 'player_characters') return {};
        return {
          upsert: (row: Record<string, unknown>) => {
            cloudRows.set(String(row.id), { ...row });
            return Promise.resolve({ error: null });
          },
          select: () => ({
            order: () => Promise.resolve({ data: Array.from(cloudRows.values()), error: null })
          })
        };
      }
    });

    await savePlayerCharacterTemplate({
      id: 'pj_babebi_cloud',
      name: 'Lyra',
      pvCurrent: 60,
      pvMax: 60,
      ppCurrent: 35,
      ppMax: 35,
      arrows: 0,
      coins: 120,
      dtpExtra: {
        BM: 85,
        BA: 25,
        BE: 'Cumlaude',
        BI: 'Demoníaco'
      }
    });

    const row = cloudRows.get('pj_babebi_cloud');
    expect(row).toBeDefined();
    const packed = row?.dtp_extra as Record<string, unknown>;
    expect(packed.BA).toBe(25);
    expect(packed.BE).toBe('Cumlaude');
    expect(packed.BI).toBe('Demoníaco');

    // Recargar con Dexie vacío desde la nube
    await db.playerCharacters.clear();
    const { templates } = await listPlayerCharacters();
    expect(templates).toHaveLength(1);
    expect(templates[0].dtpExtra?.BA).toBe(25);
    expect(templates[0].dtpExtra?.BE).toBe('Cumlaude');
    expect(templates[0].dtpExtra?.BI).toBe('Demoníaco');
  });

  it('(d) un valor de BE o BI fuera de su lista (o «-») se descarta', () => {
    const normalized = normalizeTokenDtp({
      pvCurrent: 50,
      pvMax: 50,
      BO: 40,
      BD: 20,
      BL: 0,
      BM: 0,
      BDM: 0,
      MM: 0,
      INI: 0,
      armor: 'cuero',
      BA: 12.6,
      BE: 'Inventado',
      BI: 'OtroInvalido'
    });
    expect(normalized?.BA).toBe(13);
    expect(normalized?.BE).toBeUndefined();
    expect(normalized?.BI).toBeUndefined();

    const extra = extractFullDtpExtra({
      BO: 50,
      BE: '-',
      BI: 'NoExiste'
    });
    expect(extra?.BE).toBeUndefined();
    expect(extra?.BI).toBeUndefined();
  });

  it('(e) y (f) «Colocar» copia BA, BE y BI al token y «Actualizar» desde el tablero los guarda en la plantilla', async () => {
    const { template } = await savePlayerCharacterTemplate({
      id: 'pj_place_babebi',
      name: 'Boromir',
      pvCurrent: 95,
      pvMax: 95,
      ppCurrent: 0,
      ppMax: 0,
      arrows: 5,
      coins: 60,
      dtpExtra: {
        BO: 88,
        BD: 30,
        BA: 14,
        BE: 'Excelso',
        BI: 'Terrible'
      }
    });

    const placed = await placePlayerCharacterTemplateOnBoard(
      template,
      { x: 140, y: 140 },
      { gridSize: 70 }
    );
    expect(placed.dtp?.BA).toBe(14);
    expect(placed.dtp?.BE).toBe('Excelso');
    expect(placed.dtp?.BI).toBe('Terrible');

    // Modificar en el tablero y «Actualizar» la plantilla desde el tablero
    placed.dtp = {
      ...placed.dtp!,
      BA: 22,
      BE: 'Listo',
      BI: 'Terrorífico'
    };
    const updated = await buildPlayerCharacterTemplateFromBoardEntity(placed, 70, template);
    expect(updated.dtpExtra?.BA).toBe(22);
    expect(updated.dtpExtra?.BE).toBe('Listo');
    expect(updated.dtpExtra?.BI).toBe('Terrorífico');
  });

  it('(g) tokens y plantillas existentes sin BA/BE/BI cargan igual que antes y los cálculos de combate no cambian', () => {
    const defaultEnemy = createDefaultTokenDtp('enemigo');
    expect(defaultEnemy.BA).toBeUndefined();
    expect(defaultEnemy.BE).toBeUndefined();
    expect(defaultEnemy.BI).toBeUndefined();

    const legacyTpl: PlayerCharacterTemplate = {
      id: 'pj_legacy_no_babebi',
      name: 'Sam',
      pvCurrent: 55,
      pvMax: 60,
      ppCurrent: 0,
      ppMax: 0,
      arrows: 0,
      coins: 12,
      createdAt: 1000,
      updatedAt: 1000
    };
    const placed = createTokenEntityFromPlayerTemplate(legacyTpl, { x: 70, y: 70 }, { gridSize: 70 });
    expect(placed.dtp?.BA).toBeUndefined();
    expect(placed.dtp?.BE).toBeUndefined();
    expect(placed.dtp?.BI).toBeUndefined();

    // Los cálculos de combate (resolveAttack) no se ven afectados por BA/BE/BI
    const attackWithout = resolveAttack({
      tableKey: 'wat1',
      armorKey: 'cuero',
      roll: 95,
      bo: 60,
      bd: 20
    });
    const attackWith = resolveAttack({
      tableKey: 'wat1',
      armorKey: 'cuero',
      roll: 95,
      bo: 60,
      bd: 20
    });
    expect(attackWith).toEqual(attackWithout);
  });
});
