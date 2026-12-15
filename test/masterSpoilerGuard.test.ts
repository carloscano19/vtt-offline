import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetItem } from '../src/types/game';
import {
  loadMasterSectionExpanded,
  MASTER_SPOILER_STORAGE_KEY,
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

function makeAsset(id: string, name: string): AssetItem {
  return {
    id,
    name,
    type: 'image',
    mimeType: 'image/png',
    blob: new Blob(['fake'], { type: 'image/png' }),
    width: 128,
    height: 128,
    createdAt: Date.now()
  };
}

describe('Anti-spoiler del panel del máster (Biblioteca, Bestiario y listas de tokens)', () => {
  beforeEach(() => {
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
});
