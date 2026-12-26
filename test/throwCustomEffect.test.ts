import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Entity } from '../src/types/entity';
import type { AssetItem } from '../src/types/game';
import {
  buildCustomImpactEffectEntity,
  computeAutoRemoveAt,
  DEFAULT_THROW_CUSTOM_EFFECT_SFX_ID,
  loadFirecrackerCustomOverride,
  loadSavedCustomEffectDurationSec,
  loadSavedSoundForCustomEffect,
  partitionAutoRemoveEffects,
  placeCustomImpactEffect,
  resetSessionCustomEffectRadiusSquares,
  resolveFirecrackerCustomAsset,
  saveCustomEffectDurationSec,
  saveFirecrackerCustomOverride,
  saveSoundForCustomEffect
} from '../src/modules/effects/customEffectImpact';
import { useGameStore } from '../src/stores/useGameStore';
import { ThrowImpactBar } from '../src/ui/master/components/ThrowImpactBar';

function makeLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    }
  };
}

function makeCustomEffectAsset(id: string, name: string): AssetItem {
  return {
    id,
    name,
    type: 'video',
    mimeType: 'video/webm',
    blob: new Blob(['fake'], { type: 'video/webm' }),
    width: 400,
    height: 400,
    createdAt: 1000,
    tags: ['effect', 'category:fire', 'emits_light', 'light_color:#ff6600', 'light_radius:3']
  };
}

describe('COMMIT 1 — Lanzamiento: Mi efecto (importado) con sonido', () => {
  beforeEach(() => {
    resetSessionCustomEffectRadiusSquares();
    vi.stubGlobal('window', {
      localStorage: makeLocalStorageMock()
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('crea la entidad custom correcta (assetId, preset custom, rangeSquares, escala por radio visible), no crea zona y reproduce el sonido una sola vez', async () => {
    const asset = makeCustomEffectAsset('fx-exp-1', 'explosion 01 orange');
    const added: Entity[] = [];
    const selectEntity = vi.fn();
    const setActiveSidebarTab = vi.fn();
    const addToast = vi.fn();
    const playSound = vi.fn();

    // Radio visible medido = 70 px; radio deseado = 2 casillas con gridSize = 70 -> 140 px -> escala = 2.0
    const created = await placeCustomImpactEffect({
      asset,
      worldX: 350,
      worldY: 210,
      gridSize: 70,
      rangeSquares: 2,
      soundId: DEFAULT_THROW_CUSTOM_EFFECT_SFX_ID,
      addEntity: (e) => added.push(e),
      selectEntity,
      setActiveSidebarTab,
      addToast,
      measureVisibleRadius: async () => 70,
      playSound
    });

    // Solo se crea 1 entidad (efecto), NUNCA una zona aparte
    expect(added).toHaveLength(1);
    expect(created.type).toBe('effect');
    expect(created.assetId).toBe('fx-exp-1');
    expect(created.x).toBe(350);
    expect(created.y).toBe(210);
    expect(created.zIndex).toBe(25);
    expect(created.visibleToPlayers).toBe(true);
    expect(created.effect?.preset).toBe('custom');
    expect(created.effect?.rangeSquares).toBe(2);
    expect(created.effect?.visualBaseRadiusPx).toBe(70);
    expect(created.scaleX).toBeCloseTo(2, 3);
    expect(created.scaleY).toBeCloseTo(2, 3);
    expect(created.effect?.category).toBe('fire');
    expect(created.effect?.color).toBe('#ff6600');
    expect(created.effect?.emitsLight).toBe(true);
    expect(created.effect?.baseLightRadius).toBe(3);

    expect(selectEntity).toHaveBeenCalledWith(created.id);
    expect(setActiveSidebarTab).toHaveBeenCalledWith('properties');
    expect(addToast).toHaveBeenCalledTimes(1);
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound).toHaveBeenCalledWith('builtin:critico-estallido');
  });

  it('con sonido "Sin sonido" ("") no reproduce nada, y recuerda la preferencia por assetId en localStorage', async () => {
    const asset = makeCustomEffectAsset('fx-exp-2', 'humo magico');
    const playSound = vi.fn();

    expect(loadSavedSoundForCustomEffect('fx-exp-2')).toBe('builtin:critico-estallido');
    saveSoundForCustomEffect('fx-exp-2', '');
    expect(loadSavedSoundForCustomEffect('fx-exp-2')).toBe('');

    // Fallback de escala cuando measureVisibleRadius devuelve null -> gridSize / max(w, h) = 70 / 400 = 0.175
    const created = await placeCustomImpactEffect({
      asset,
      worldX: 100,
      worldY: 100,
      gridSize: 70,
      rangeSquares: 3,
      soundId: '',
      addEntity: () => {},
      selectEntity: () => {},
      setActiveSidebarTab: () => {},
      addToast: () => {},
      measureVisibleRadius: async () => null,
      playSound
    });

    expect(created.scaleX).toBeCloseTo(0.175, 3);
    expect(playSound).not.toHaveBeenCalled();
  });

  it('ThrowImpactBar sin efectos subidos muestra el mensaje vacío "No tienes efectos subidos todavía"', () => {
    const html = renderToStaticMarkup(
      React.createElement(ThrowImpactBar, {
        worldX: 100,
        worldY: 100,
        screenX: 200,
        screenY: 200,
        onClose: () => {},
        initialCustomEffects: [],
        initialShowMyEffects: true
      })
    );
    expect(html).toContain('Mi efecto');
    expect(html).toContain('No tienes efectos subidos todavía');
  });

  it('COMMIT 2 — Usar como Petardo: guarda y resuelve override, limpia si el asset fue borrado y permite quitarlo', async () => {
    const asset = makeCustomEffectAsset('fx-petardo', 'explosion 01 orange');

    // Sin override guardado
    expect(loadFirecrackerCustomOverride()).toBeNull();
    expect(await resolveFirecrackerCustomAsset(async () => asset)).toBeNull();

    // Guardar como Petardo
    saveFirecrackerCustomOverride({
      assetId: asset.id,
      assetName: asset.name,
      rangeSquares: 2.5,
      soundId: 'builtin:critico-estallido'
    });
    expect(loadFirecrackerCustomOverride()).toEqual({
      assetId: 'fx-petardo',
      assetName: 'explosion 01 orange',
      rangeSquares: 2.5,
      soundId: 'builtin:critico-estallido',
      durationSec: 0
    });

    // Con asset existente: resuelve y se muestra en el botón Petardo con opción Quitar
    const resolved = await resolveFirecrackerCustomAsset(async (id) =>
      id === asset.id ? asset : undefined
    );
    expect(resolved?.asset.id).toBe('fx-petardo');
    const barHtml = renderToStaticMarkup(
      React.createElement(ThrowImpactBar, {
        worldX: 100,
        worldY: 100,
        screenX: 200,
        screenY: 200,
        onClose: () => {},
        initialCustomEffects: [asset],
        initialShowMyEffects: true
      })
    );
    expect(barHtml).toContain('Petardo (explosion 01 orange)');
    expect(barHtml).toContain('Quitar');

    // Si el asset fue borrado: devuelve null sin error y limpia el override
    const missing = await resolveFirecrackerCustomAsset(async () => undefined);
    expect(missing).toBeNull();
    expect(loadFirecrackerCustomOverride()).toBeNull();

    // Quitar manualmente también vuelve a null
    saveFirecrackerCustomOverride({
      assetId: asset.id,
      assetName: asset.name,
      rangeSquares: 2,
      soundId: ''
    });
    saveFirecrackerCustomOverride(null);
    expect(loadFirecrackerCustomOverride()).toBeNull();
  });

  it('COMMIT 3 — Duración "Se quita solo": borra al vencer, conserva "Hasta borrar" y limpia vencidos al cargar', () => {
    const asset = makeCustomEffectAsset('fx-temp', 'explosion 01 orange');

    // Preferencia de duración: por defecto 0 ("Hasta borrar") y recuerda la última elección
    expect(loadSavedCustomEffectDurationSec()).toBe(0);
    saveCustomEffectDurationSec(5);
    expect(loadSavedCustomEffectDurationSec()).toBe(5);

    const t0 = 1_700_000_000_000;
    const tempEffect = buildCustomImpactEffectEntity({
      asset,
      worldX: 200,
      worldY: 200,
      gridSize: 70,
      rangeSquares: 2,
      measuredVisibleRadiusPx: 70,
      autoRemoveAt: computeAutoRemoveAt(3, t0) // vence en t0 + 3000
    });
    const permanentEffect = buildCustomImpactEffectEntity({
      asset,
      worldX: 300,
      worldY: 300,
      gridSize: 70,
      rangeSquares: 2,
      measuredVisibleRadiusPx: 70,
      autoRemoveAt: computeAutoRemoveAt(0, t0) // "Hasta borrar" -> undefined
    });
    const alreadyExpiredOnLoad = buildCustomImpactEffectEntity({
      asset,
      worldX: 400,
      worldY: 400,
      gridSize: 70,
      rangeSquares: 2,
      measuredVisibleRadiusPx: 70,
      autoRemoveAt: t0 - 5000 // ya vencido al cargar la partida
    });

    expect(permanentEffect.effect?.autoRemoveAt).toBeUndefined();
    expect(tempEffect.effect?.autoRemoveAt).toBe(t0 + 3000);

    // Cargar los 3 en el store
    const prevState = useGameStore.getState();
    useGameStore.setState({
      game: {
        ...prevState.game,
        entities: [tempEffect, permanentEffect, alreadyExpiredOnLoad]
      },
      past: [],
      future: []
    });

    // Al cargar en t0: el vencido se detecta y elimina; el de 3 s queda pendiente en t0 + 3000
    const partAtLoad = partitionAutoRemoveEffects(useGameStore.getState().game.entities, t0);
    expect(partAtLoad.expiredIds).toEqual([alreadyExpiredOnLoad.id]);
    expect(partAtLoad.nextPendingAt).toBe(t0 + 3000);

    const removedAtLoad = useGameStore.getState().removeExpiredAutoEffects(t0);
    expect(removedAtLoad).toEqual([alreadyExpiredOnLoad.id]);
    expect(useGameStore.getState().game.entities.map((e) => e.id)).toEqual([
      tempEffect.id,
      permanentEffect.id
    ]);

    // En t0 + 2999 aún sigue vivo
    expect(useGameStore.getState().removeExpiredAutoEffects(t0 + 2999)).toEqual([]);
    expect(useGameStore.getState().game.entities).toHaveLength(2);

    // En t0 + 3000 se elimina el temporal; el "Hasta borrar" permanece intacto
    const removedAt3s = useGameStore.getState().removeExpiredAutoEffects(t0 + 3000);
    expect(removedAt3s).toEqual([tempEffect.id]);
    expect(useGameStore.getState().game.entities.map((e) => e.id)).toEqual([permanentEffect.id]);

    // Incluso mucho después, "Hasta borrar" nunca se elimina solo
    expect(useGameStore.getState().removeExpiredAutoEffects(t0 + 999_999)).toEqual([]);
    expect(useGameStore.getState().game.entities.map((e) => e.id)).toEqual([permanentEffect.id]);
  });
});
