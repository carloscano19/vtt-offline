import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetItem } from '../src/types/game';
import {
  loadMasterSectionExpanded,
  MASTER_SPOILER_STORAGE_KEY,
  resetNonPersistentSpoilerPrefs,
  resolveSpoilerListVisibility,
  saveMasterSectionExpanded
} from '../src/modules/settings/masterSpoilerGuard';
import { LibraryTab } from '../src/ui/master/components/LibraryTab';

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

function makeAsset(id: string, name: string, type: AssetItem['type'] = 'image'): AssetItem {
  return {
    id,
    name,
    type,
    mimeType: 'image/png',
    blob: new Blob(['fake'], { type: 'image/png' }),
    width: 128,
    height: 128,
    createdAt: Date.now()
  };
}

describe('Anti-spoiler del panel del máster (Biblioteca, Bestiario y listas de tokens)', () => {
  beforeEach(() => {
    resetNonPersistentSpoilerPrefs();
    const mockLS = makeLocalStorageMock();
    vi.stubGlobal('window', {
      localStorage: mockLS,
      addEventListener: () => {},
      removeEventListener: () => {}
    });
    vi.stubGlobal('URL', {
      createObjectURL: () => 'blob:mock-url',
      revokeObjectURL: () => {}
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('biblioteca, bestiario y lista de entidades/tokens empiezan plegadas por defecto', () => {
    expect(loadMasterSectionExpanded('library')).toBe(false);
    expect(loadMasterSectionExpanded('library-maps')).toBe(false);
    expect(loadMasterSectionExpanded('bestiary')).toBe(false);
    expect(loadMasterSectionExpanded('layers')).toBe(false);
  });

  it('resolveSpoilerListVisibility: búsqueda muestra solo coincidencias sin desplegar el resto', () => {
    // Plegada y sin búsqueda -> oculta
    expect(resolveSpoilerListVisibility(false, '')).toEqual({
      showItems: false,
      isSearchOnlyPreview: false
    });
    expect(resolveSpoilerListVisibility(false, '   ')).toEqual({
      showItems: false,
      isSearchOnlyPreview: false
    });

    // Plegada y con búsqueda -> muestra coincidencias sin desplegar la sección
    expect(resolveSpoilerListVisibility(false, 'goblin')).toEqual({
      showItems: true,
      isSearchOnlyPreview: true
    });

    // Desplegada -> muestra todo
    expect(resolveSpoilerListVisibility(true, '')).toEqual({
      showItems: true,
      isSearchOnlyPreview: false
    });
  });

  it('Mostrar y Ocultar guardan y recuerdan la preferencia de forma independiente por sección', () => {
    expect(saveMasterSectionExpanded('library', true)).toBe(true);
    expect(loadMasterSectionExpanded('library')).toBe(true);
    // El bestiario sigue plegado
    expect(loadMasterSectionExpanded('bestiary')).toBe(false);

    expect(saveMasterSectionExpanded('bestiary', true)).toBe(true);
    expect(loadMasterSectionExpanded('bestiary')).toBe(true);

    // Ocultar biblioteca vuelve a guardarla plegada
    expect(saveMasterSectionExpanded('library', false)).toBe(false);
    expect(loadMasterSectionExpanded('library')).toBe(false);
    expect(loadMasterSectionExpanded('bestiary')).toBe(true);

    const raw = window.localStorage.getItem(MASTER_SPOILER_STORAGE_KEY);
    expect(raw).toContain('"library":false');
    expect(raw).toContain('"bestiary":true');
  });

  it('LibraryTab SSR: plegada por defecto, buscador muestra solo coincidencias, y al recordar desplegada muestra Ocultar', () => {
    const assets: AssetItem[] = [
      makeAsset('asset_secret_boss', 'Dragón Rojo Secreto'),
      makeAsset('asset_goblin', 'Goblin Explorador')
    ];

    // 1. Por defecto: plegada (ni Dragón ni Goblin aparecen en el HTML, aparece "Mostrar biblioteca")
    const collapsedHtml = renderToStaticMarkup(
      React.createElement(LibraryTab, { initialAssets: assets })
    );
    expect(collapsedHtml).toContain('Mostrar biblioteca');
    expect(collapsedHtml).toContain('Buscar en biblioteca...');
    expect(collapsedHtml).not.toContain('Dragón Rojo Secreto');
    expect(collapsedHtml).not.toContain('Goblin Explorador');

    // 2. Plegada + búsqueda "Goblin": muestra SOLO Goblin Explorador, NO Dragón Rojo Secreto
    const searchHtml = renderToStaticMarkup(
      React.createElement(LibraryTab, {
        initialAssets: assets,
        initialSearchQuery: 'Goblin'
      })
    );
    expect(searchHtml).toContain('Goblin Explorador');
    expect(searchHtml).not.toContain('Dragón Rojo Secreto');
    expect(searchHtml).toContain('Mostrando solo coincidencias');
    expect(searchHtml).toContain('Mostrar biblioteca');

    // 3. Con preferencia guardada como desplegada: muestra todos los assets y el botón "Ocultar"
    saveMasterSectionExpanded('library', true);
    const expandedHtml = renderToStaticMarkup(
      React.createElement(LibraryTab, { initialAssets: assets })
    );
    expect(expandedHtml).toContain('Dragón Rojo Secreto');
    expect(expandedHtml).toContain('Goblin Explorador');
    expect(expandedHtml).toContain('Ocultar');
  });

  it('Bestiario (DtpCalculatorPanel y DtpBestiaryLinkerModal) y Capas (LayersTab) aplican el plegado anti-spoiler', () => {
    const files = [
      'src/ui/master/components/dtp/DtpCalculatorPanel.tsx',
      'src/ui/master/components/dtp/DtpBestiaryLinkerModal.tsx',
      'src/ui/master/components/LayersTab.tsx'
    ];
    for (const rel of files) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
      expect(src).toContain('loadMasterSectionExpanded');
      expect(src).toContain('saveMasterSectionExpanded');
      expect(src).toContain('resolveSpoilerListVisibility');
      expect(src).toContain('Mostrar todo');
      expect(src).toContain('Ocultar');
    }
  });

  it('library-maps no persiste en localStorage y vuelve a oculto al recargar', () => {
    expect(loadMasterSectionExpanded('library-maps')).toBe(false);
    expect(saveMasterSectionExpanded('library-maps', true)).toBe(true);
    expect(loadMasterSectionExpanded('library-maps')).toBe(true);

    // Nunca se guarda en localStorage
    const raw = window.localStorage.getItem(MASTER_SPOILER_STORAGE_KEY);
    expect(raw === null || !raw.includes('library-maps')).toBe(true);

    // Al simular recarga de página, vuelve a oculto (false)
    resetNonPersistentSpoilerPrefs();
    expect(loadMasterSectionExpanded('library-maps')).toBe(false);
  });

  it('Biblioteca en vista "Todo": oculta mapas aunque esté desplegada y no crea objectURL de mapas ocultos; muestra con búsqueda, filtro Mapas o Mostrar mapas', () => {
    const createObjectUrlSpy = vi.fn(() => 'blob:mock-url');
    vi.stubGlobal('URL', {
      createObjectURL: createObjectUrlSpy,
      revokeObjectURL: () => {}
    });

    const tokenGoblin = makeAsset('tok_goblin', 'Goblin Explorador', 'image');
    const mapCripta = makeAsset('map_cripta', 'Cripta del Lich', 'map');
    const mapTorre = makeAsset('map_torre', 'Torre Secreta', 'map');
    const assets: AssetItem[] = [tokenGoblin, mapCripta, mapTorre];

    // Biblioteca desplegada (guardada en localStorage), vista "Todo":
    // los tokens sí salen, los mapas NO salen y no se llama createObjectURL para sus blobs.
    saveMasterSectionExpanded('library', true);
    const allExpandedHtml = renderToStaticMarkup(
      React.createElement(LibraryTab, { initialAssets: assets })
    );
    expect(allExpandedHtml).toContain('Goblin Explorador');
    expect(allExpandedHtml).not.toContain('Cripta del Lich');
    expect(allExpandedHtml).not.toContain('Torre Secreta');
    expect(allExpandedHtml).toContain('Mapas ocultos para evitar spoilers (2)');
    expect(allExpandedHtml).toContain('Mostrar mapas');
    // Solo se creó objectURL para el token (1), nunca para los 2 mapas ocultos
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(createObjectUrlSpy).toHaveBeenCalledWith(tokenGoblin.blob);

    // Con búsqueda por nombre ("Cripta"): el mapa coincidente SÍ aparece
    createObjectUrlSpy.mockClear();
    const searchMapHtml = renderToStaticMarkup(
      React.createElement(LibraryTab, {
        initialAssets: assets,
        initialSearchQuery: 'Cripta'
      })
    );
    expect(searchMapHtml).toContain('Cripta del Lich');
    expect(searchMapHtml).not.toContain('Torre Secreta');
    expect(searchMapHtml).not.toContain('Mapas ocultos para evitar spoilers');

    // Con filtro de tipo "Mapas": aparecen los mapas
    const mapFilterHtml = renderToStaticMarkup(
      React.createElement(LibraryTab, {
        initialAssets: assets,
        initialTypeFilter: 'map'
      })
    );
    expect(mapFilterHtml).toContain('Cripta del Lich');
    expect(mapFilterHtml).toContain('Torre Secreta');
    expect(mapFilterHtml).not.toContain('Goblin Explorador');
    expect(mapFilterHtml).not.toContain('Mapas ocultos para evitar spoilers');

    // Al pulsar "Mostrar mapas" en esta sesión (library-maps = true): aparecen todos en vista "Todo"
    saveMasterSectionExpanded('library-maps', true);
    const revealedHtml = renderToStaticMarkup(
      React.createElement(LibraryTab, { initialAssets: assets })
    );
    expect(revealedHtml).toContain('Goblin Explorador');
    expect(revealedHtml).toContain('Cripta del Lich');
    expect(revealedHtml).toContain('Torre Secreta');

    // Tras recargar la página (resetNonPersistentSpoilerPrefs), la biblioteca sigue desplegada
    // pero los mapas vuelven a estar ocultos
    resetNonPersistentSpoilerPrefs();
    const afterReloadHtml = renderToStaticMarkup(
      React.createElement(LibraryTab, { initialAssets: assets })
    );
    expect(afterReloadHtml).toContain('Goblin Explorador');
    expect(afterReloadHtml).not.toContain('Cripta del Lich');
    expect(afterReloadHtml).toContain('Mapas ocultos para evitar spoilers (2)');
  });
});
