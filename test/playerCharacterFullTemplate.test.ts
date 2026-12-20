import 'fake-indexeddb/auto';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { db, saveAsset } from '../src/db/dexie';
import { authManager } from '../src/modules/auth/authManager';
import {
  applyPlayerCharacterTemplateEdits,
  buildPlayerCharacterTemplateFromBoardEntity,
  createTokenEntityFromPlayerTemplate,
  listPlayerCharacters,
  placePlayerCharacterTemplateOnBoard,
  savePlayerCharacterTemplate,
  setPlayerCharactersSupabaseOverrideForTest,
  type PlayerCharacterTemplate
} from '../src/modules/party/playerCharactersService';
import { useGameStore } from '../src/stores/useGameStore';
import { PlayerCharacterTemplateEditorModal } from '../src/ui/master/components/PlayerCharacterTemplateEditorModal';

describe('Personajes del grupo: ficha completa y editor de plantilla', () => {
  const cloudRows = new Map<string, Record<string, unknown>>();

  beforeEach(async () => {
    await db.playerCharacters.clear();
    await db.assets.clear();
    cloudRows.clear();
    setPlayerCharactersSupabaseOverrideForTest(null);
    vi.restoreAllMocks();
  });

  afterEach(() => {
    setPlayerCharactersSupabaseOverrideForTest(null);
  });

  it('(a) una plantilla antigua sin ficha completa se coloca igual que antes con valores por defecto', () => {
    const legacyTpl: PlayerCharacterTemplate = {
      id: 'pj_legacy_1',
      name: 'Aragorn',
      pvCurrent: 72,
      pvMax: 80,
      ppCurrent: 10,
      ppMax: 15,
      arrows: 12,
      coins: 45,
      createdAt: 1000,
      updatedAt: 1000
    };

    const ent = createTokenEntityFromPlayerTemplate(
      legacyTpl,
      { x: 140, y: 210 },
      { gridSize: 70, assetDimensions: { width: 280, height: 280 } }
    );

    expect(ent.side).toBe('jugador');
    expect(ent.name).toBe('Aragorn');
    expect(ent.scaleX).toBeCloseTo(70 / 280, 4);
    expect(ent.dtp?.pvCurrent).toBe(72);
    expect(ent.dtp?.pvMax).toBe(80);
    expect(ent.dtp?.ppCurrent).toBe(10);
    expect(ent.dtp?.ppMax).toBe(15);
    expect(ent.dtp?.arrows).toBe(12);
    expect(ent.dtp?.coins).toBe(45);
    expect(ent.dtp?.armor).toBe('cuero');
    expect(ent.vision?.active).toBe(true);
  });

  it('(b) editar la plantilla y guardar la ficha completa persiste en local al recargar', async () => {
    const { template: base } = await savePlayerCharacterTemplate({
      id: 'pj_kaon',
      name: 'Kaon',
      pvCurrent: 50,
      pvMax: 50,
      ppCurrent: 0,
      ppMax: 0,
      arrows: 0,
      coins: 0
    });

    const edited = applyPlayerCharacterTemplateEdits(base, {
      name: 'Kaon el Montaraz',
      sizeInCells: 1.5,
      showRing: true,
      vision: {
        active: true,
        brightRangeInSquares: 8,
        dimRangeInSquares: 4,
        shape: 'circle',
        illuminates: true
      },
      filters: {
        brightness: 1.1,
        saturation: 0.95,
        hue: 10
      },
      dtpPatch: {
        pvCurrent: 92,
        pvMax: 95,
        ppCurrent: 18,
        ppMax: 24,
        arrows: 20,
        coins: 130,
        BO: 85,
        BD: 32,
        BL: 78,
        BM: 15,
        BDM: 20,
        MM: 12,
        INI: 14,
        armor: 'cmalla',
        defaultAttackType: 'wat3',
        actions: ['Arco largo +78', 'Espada bastarda +85'],
        specials: ['Rastrear en bosque'],
        resistanceLabel: 'Resistencia al frío +20',
        isIndestructible: false,
        manualStatsEdited: true,
        notes: 'Lleva capa élfica y raciones para 5 días.'
      }
    });

    await savePlayerCharacterTemplate(edited);

    // Recargar desde Dexie local
    const { templates } = await listPlayerCharacters();
    expect(templates).toHaveLength(1);
    const loaded = templates[0];
    expect(loaded.name).toBe('Kaon el Montaraz');
    expect(loaded.sizeInCells).toBe(1.5);
    expect(loaded.pvCurrent).toBe(92);
    expect(loaded.pvMax).toBe(95);
    expect(loaded.ppCurrent).toBe(18);
    expect(loaded.ppMax).toBe(24);
    expect(loaded.arrows).toBe(20);
    expect(loaded.coins).toBe(130);
    expect(loaded.vision?.brightRangeInSquares).toBe(8);
    expect(loaded.filters?.brightness).toBe(1.1);
    expect(loaded.dtpExtra?.BO).toBe(85);
    expect(loaded.dtpExtra?.BD).toBe(32);
    expect(loaded.dtpExtra?.BL).toBe(78);
    expect(loaded.dtpExtra?.INI).toBe(14);
    expect(loaded.dtpExtra?.armor).toBe('cmalla');
    expect(loaded.dtpExtra?.defaultAttackType).toBe('wat3');
    expect(loaded.dtpExtra?.actions).toEqual(['Arco largo +78', 'Espada bastarda +85']);
    expect(loaded.dtpExtra?.specials).toEqual(['Rastrear en bosque']);
    expect(loaded.dtpExtra?.resistanceLabel).toBe('Resistencia al frío +20');
    expect(loaded.dtpExtra?.notes).toBe('Lleva capa élfica y raciones para 5 días.');
  });

  it('(c) con Supabase simulado, la ficha completa viaja dentro de dtp_extra y vuelve intacta', async () => {
    vi.spyOn(authManager, 'getUser').mockReturnValue({ id: 'master_1', email: 'm@vtt.test' } as any);

    const mockSupabase = {
      from: (table: string) => {
        if (table === 'player_characters') {
          return {
            upsert: (row: Record<string, unknown>) => {
              cloudRows.set(String(row.id), { ...row });
              return Promise.resolve({ error: null });
            },
            select: () => ({
              order: () =>
                Promise.resolve({
                  data: Array.from(cloudRows.values()),
                  error: null
                })
            }),
            delete: () => ({
              eq: (_col: string, id: string) => {
                cloudRows.delete(id);
                return Promise.resolve({ error: null });
              }
            })
          };
        }
        return {};
      }
    };
    setPlayerCharactersSupabaseOverrideForTest(mockSupabase);

    await savePlayerCharacterTemplate({
      id: 'pj_cloud_full',
      name: 'Lyra',
      pvCurrent: 64,
      pvMax: 64,
      ppCurrent: 40,
      ppMax: 40,
      arrows: 0,
      coins: 210,
      sizeInCells: 1,
      filters: { brightness: 1.05, saturation: 1.15, hue: 0 },
      dtpExtra: {
        BO: 40,
        BD: 28,
        BL: 35,
        BM: 92,
        BDM: 45,
        MM: 5,
        INI: 11,
        armor: 'sa',
        defaultAttackType: 'wsd',
        actions: ['Rayo arcano +92'],
        specials: ['Escudo de maná'],
        resistanceLabel: 'Resistencia mágica +30',
        notes: 'Hechicera de la Torre Blanca'
      }
    });

    // Verificar que la fila enviada a vtt.player_characters empaqueta todo en dtp_extra
    const storedRow = cloudRows.get('pj_cloud_full');
    expect(storedRow).toBeDefined();
    const dtpExtraCol = storedRow?.dtp_extra as Record<string, unknown>;
    expect(dtpExtraCol.BM).toBe(92);
    expect(dtpExtraCol.actions).toEqual(['Rayo arcano +92']);
    expect(dtpExtraCol.specials).toEqual(['Escudo de maná']);
    expect(dtpExtraCol.resistanceLabel).toBe('Resistencia mágica +30');
    expect(dtpExtraCol.notes).toBe('Hechicera de la Torre Blanca');

    // Simular otro dispositivo (Dexie vacío) y recargar desde la nube
    await db.playerCharacters.clear();
    const { templates, cloudTableMissing } = await listPlayerCharacters();
    expect(cloudTableMissing).toBe(false);
    expect(templates).toHaveLength(1);
    const restored = templates[0];
    expect(restored.dtpExtra?.BM).toBe(92);
    expect(restored.dtpExtra?.actions).toEqual(['Rayo arcano +92']);
    expect(restored.dtpExtra?.specials).toEqual(['Escudo de maná']);
    expect(restored.dtpExtra?.resistanceLabel).toBe('Resistencia mágica +30');
    expect(restored.dtpExtra?.notes).toBe('Hechicera de la Torre Blanca');
    expect(restored.filters?.saturation).toBe(1.15);
  });

  it('(d) «Colocar» copia la ficha completa y respeta el tamaño en casillas según pixelsPerGrid', async () => {
    await saveAsset({
      id: 'asset_kaon_256',
      name: 'kaon',
      type: 'image',
      mimeType: 'image/png',
      blob: new Blob(['PNG'], { type: 'image/png' }),
      width: 256,
      height: 256,
      createdAt: 1000
    });

    const { template } = await savePlayerCharacterTemplate({
      id: 'pj_place_full',
      name: 'Kaon',
      assetId: 'asset_kaon_256',
      pvCurrent: 88,
      pvMax: 90,
      ppCurrent: 12,
      ppMax: 15,
      arrows: 18,
      coins: 75,
      sizeInCells: 2,
      dtpExtra: {
        BO: 95,
        BD: 35,
        BL: 80,
        BM: 10,
        BDM: 25,
        MM: 15,
        INI: 16,
        armor: 'coraza',
        defaultAttackType: 'wat2',
        actions: ['Mandoble +95'],
        specials: ['Carga brutal'],
        notes: 'Veterano del Norte'
      }
    });

    const placed = await placePlayerCharacterTemplateOnBoard(
      template,
      { x: 240, y: 160 },
      { gridSize: 80, snapToGridCellCenter: true }
    );

    // 2 casillas × 80 px = 160 px sobre imagen de 256 px -> scale = 160 / 256 = 0.625
    expect(placed.scaleX).toBeCloseTo(160 / 256, 4);
    expect(placed.scaleY).toBeCloseTo(160 / 256, 4);
    expect(placed.dtp?.BO).toBe(95);
    expect(placed.dtp?.armor).toBe('coraza');
    expect(placed.dtp?.defaultAttackType).toBe('wat2');
    expect(placed.dtp?.actions).toEqual(['Mandoble +95']);
    expect(placed.dtp?.specials).toEqual(['Carga brutal']);
    expect(placed.dtp?.notes).toBe('Veterano del Norte');
  });

  it('(e) «Actualizar» desde el tablero guarda también la ficha DTP completa', async () => {
    const { template: orig } = await savePlayerCharacterTemplate({
      id: 'pj_update_test',
      name: 'Gimli',
      pvCurrent: 80,
      pvMax: 80,
      ppCurrent: 0,
      ppMax: 0,
      arrows: 0,
      coins: 10
    });

    const boardEntity = createTokenEntityFromPlayerTemplate(orig, { x: 100, y: 100 }, { gridSize: 70 });
    boardEntity.dtp = {
      ...boardEntity.dtp!,
      pvCurrent: 95,
      pvMax: 110,
      BO: 102,
      BD: 40,
      armor: 'pdur',
      actions: ['Hacha doble +102'],
      specials: ['Furia enana'],
      resistanceLabel: 'Resistencia al veneno +25',
      notes: 'Hacha rúnica de Moria'
    };

    const updated = await buildPlayerCharacterTemplateFromBoardEntity(boardEntity, 70, orig);
    expect(updated.pvMax).toBe(110);
    expect(updated.dtpExtra?.BO).toBe(102);
    expect(updated.dtpExtra?.armor).toBe('pdur');
    expect(updated.dtpExtra?.actions).toEqual(['Hacha doble +102']);
    expect(updated.dtpExtra?.specials).toEqual(['Furia enana']);
    expect(updated.dtpExtra?.resistanceLabel).toBe('Resistencia al veneno +25');
    expect(updated.dtpExtra?.notes).toBe('Hacha rúnica de Moria');
  });

  it('(f) y (g) el editor renderiza la ficha completa, cancelar no modifica la plantilla y editar un token colocado no cambia la plantilla', async () => {
    const { template } = await savePlayerCharacterTemplate({
      id: 'pj_isolated',
      name: 'Legolas',
      pvCurrent: 70,
      pvMax: 70,
      ppCurrent: 10,
      ppMax: 10,
      arrows: 30,
      coins: 50,
      dtpExtra: {
        BO: 90,
        BD: 45,
        BL: 110,
        armor: 'cuero',
        notes: 'Arco de Galadhrim'
      }
    });

    // Render SSR del modal reutilizando DtpTokenSheetEditor (sin mutar la plantilla al abrir/cancelar)
    const html = renderToStaticMarkup(
      React.createElement(PlayerCharacterTemplateEditorModal, {
        template,
        onClose: () => {},
        disablePortal: true
      })
    );
    expect(html).toContain('Editar personaje base · Legolas');
    expect(html).toContain('Ficha DTP completa');
    expect(html).toContain('Arco de Galadhrim');
    expect(html).toContain('Cancelar');
    expect(html).toContain('Guardar personaje');

    // Cancelar (no llamar a save) mantiene intacta la plantilla en Dexie
    const afterCancel = await db.playerCharacters.get('pj_isolated');
    expect(afterCancel?.pvMax).toBe(70);
    expect(afterCancel?.dtpExtra?.BL).toBe(110);

    // (g) Colocar el token en el tablero y editarlo en combate NO cambia la plantilla base
    const placed = createTokenEntityFromPlayerTemplate(template, { x: 70, y: 70 }, { gridSize: 70 });
    useGameStore.getState().addEntity(placed);
    useGameStore.getState().patchTokenDtp(placed.id, {
      pvCurrent: 12,
      arrows: 3,
      BO: 50,
      notes: 'Herido en combate'
    });

    const boardAfter = useGameStore.getState().game.entities.find((e) => e.id === placed.id);
    expect(boardAfter?.dtp?.pvCurrent).toBe(12);
    expect(boardAfter?.dtp?.arrows).toBe(3);

    const templateAfterBoardEdit = await db.playerCharacters.get('pj_isolated');
    expect(templateAfterBoardEdit?.pvCurrent).toBe(70);
    expect(templateAfterBoardEdit?.arrows).toBe(30);
    expect(templateAfterBoardEdit?.dtpExtra?.BO).toBe(90);
    expect(templateAfterBoardEdit?.dtpExtra?.notes).toBe('Arco de Galadhrim');
  });
});
