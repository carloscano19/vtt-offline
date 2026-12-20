import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import {
  CloudAssetUsageEntry,
  filterCloudAssetUsage,
  getSelectableUnusedIds,
  matchesCloudAssetSearch,
  normalizeCloudSearchText
} from '../src/modules/sync/cloudStorageCleanup';
import { CloudStorageCleanupModal } from '../src/ui/master/components/CloudStorageCleanupModal';

const MB = 1024 * 1024;

function makeEntry(overrides: Partial<CloudAssetUsageEntry> & { id: string; name: string }): CloudAssetUsageEntry {
  return {
    type: 'image',
    mimeType: 'image/png',
    cleanupCategory: 'image',
    sizeBytes: 1 * MB,
    dateIso: '2026-12-18T10:00:00.000Z',
    tags: [],
    storagePath: `shared/image/${overrides.id}.png`,
    inUse: false,
    usedIn: [],
    usedInSourceIds: [],
    isProtected: false,
    protectionMode: 'none',
    protectionReason: null,
    autoProtectionReasons: [],
    ...overrides
  };
}

const SAMPLE_ITEMS: CloudAssetUsageEntry[] = [
  makeEntry({
    id: 'kaon_pj',
    name: 'Kaón el Explorador',
    type: 'image',
    cleanupCategory: 'image',
    sizeBytes: 2 * MB,
    tags: ['héroe', '__sha256:abcdef1234567890'],
    inUse: true,
    usedIn: ['Crónicas de Kulkatar'],
    usedInSourceIds: ['game_1'],
    isProtected: true,
    protectionMode: 'auto',
    protectionReason: 'Token de jugador',
    autoProtectionReasons: ['Token de jugador']
  }),
  makeEntry({
    id: 'mapa_kulkatar',
    name: 'av47_map_entradakulkatar',
    type: 'map',
    mimeType: 'image/webp',
    cleanupCategory: 'map',
    sizeBytes: 11.7 * MB,
    inUse: false,
    isProtected: false
  }),
  makeEntry({
    id: 'mapa_posada',
    name: 'Posada del Dragón',
    type: 'map',
    mimeType: 'image/png',
    cleanupCategory: 'map',
    sizeBytes: 8 * MB,
    tags: ['taberna'],
    inUse: false,
    isProtected: true,
    protectionMode: 'manual',
    protectionReason: 'Protegido manualmente'
  }),
  makeEntry({
    id: 'audio_trueno',
    name: 'Tormenta eléctrica',
    type: 'audio',
    mimeType: 'audio/mpeg',
    cleanupCategory: 'audio',
    sizeBytes: 0.8 * MB,
    tags: ['ambiente'],
    inUse: false,
    isProtected: false
  }),
  makeEntry({
    id: 'video_portal',
    name: 'Portal arcano',
    type: 'video',
    mimeType: 'video/webm',
    cleanupCategory: 'video',
    sizeBytes: 6.5 * MB,
    inUse: true,
    usedIn: ['Asedio de Mória'],
    usedInSourceIds: ['game_2'],
    isProtected: false
  })
];

describe('Buscador en el modal «Qué ocupa espacio» (CloudStorageCleanupModal)', () => {
  it('(a) busca sin distinguir tildes ni mayúsculas por nombre, por etiqueta visible y por «En uso en»', () => {
    expect(normalizeCloudSearchText('Kaón')).toBe('kaon');

    // Por nombre sin tildes ni mayúsculas: "kaon" encuentra "Kaón el Explorador"
    expect(filterCloudAssetUsage(SAMPLE_ITEMS, 'all', 'all', 'kaon').map((i) => i.id)).toEqual([
      'kaon_pj'
    ]);
    expect(filterCloudAssetUsage(SAMPLE_ITEMS, 'all', 'all', 'DRAGON').map((i) => i.id)).toEqual([
      'mapa_posada'
    ]);

    // Por etiqueta visible (tag normal o etiqueta de protección "token de jugador")
    expect(
      filterCloudAssetUsage(SAMPLE_ITEMS, 'all', 'all', 'token de jugador').map((i) => i.id)
    ).toEqual(['kaon_pj']);
    expect(filterCloudAssetUsage(SAMPLE_ITEMS, 'all', 'all', 'heroe').map((i) => i.id)).toEqual([
      'kaon_pj'
    ]);
    expect(filterCloudAssetUsage(SAMPLE_ITEMS, 'all', 'all', 'taberna').map((i) => i.id)).toEqual([
      'mapa_posada'
    ]);

    // No debe coincidir con tags internos (__sha256:...)
    expect(matchesCloudAssetSearch(SAMPLE_ITEMS[0], '__sha256')).toBe(false);

    // Por texto de «En uso en» (nombre de la partida, sin tildes)
    expect(filterCloudAssetUsage(SAMPLE_ITEMS, 'all', 'all', 'moria').map((i) => i.id)).toEqual([
      'video_portal'
    ]);
    expect(
      filterCloudAssetUsage(SAMPLE_ITEMS, 'all', 'all', 'cronicas de kulkatar').map((i) => i.id)
    ).toEqual(['kaon_pj']);
  });

  it('(b) combina búsqueda con los filtros «Sin usar», «Más de 5 MB» y tipo a la vez', () => {
    // "kulkatar" aparece en kaon_pj (en uso, image, 2 MB) y en mapa_kulkatar (sin usar, map, 11.7 MB)
    expect(filterCloudAssetUsage(SAMPLE_ITEMS, 'all', 'all', 'kulkatar').map((i) => i.id)).toEqual([
      'kaon_pj',
      'mapa_kulkatar'
    ]);

    // Combinado con "Sin usar"
    expect(
      filterCloudAssetUsage(SAMPLE_ITEMS, 'unused', 'all', 'kulkatar').map((i) => i.id)
    ).toEqual(['mapa_kulkatar']);

    // Combinado con "Más de 5 MB" y tipo "map"
    expect(
      filterCloudAssetUsage(SAMPLE_ITEMS, 'over_5mb', 'map', 'kulkatar').map((i) => i.id)
    ).toEqual(['mapa_kulkatar']);

    // Combinado con tipo "audio" -> ninguno de los kulkatar es audio
    expect(filterCloudAssetUsage(SAMPLE_ITEMS, 'all', 'audio', 'kulkatar')).toEqual([]);
  });

  it('(c) y (e) «Seleccionar sin usar» con búsqueda activa selecciona solo los visibles y nunca protegidos ni en uso', () => {
    // Sin búsqueda: los seleccionables son mapa_kulkatar y audio_trueno (kaon_pj y video_portal están en uso; mapa_posada está protegido)
    expect(getSelectableUnusedIds(SAMPLE_ITEMS, 'all', 'all', '')).toEqual([
      'mapa_kulkatar',
      'audio_trueno'
    ]);

    // Con búsqueda "tormenta": solo selecciona audio_trueno, nunca mapa_kulkatar que está oculto
    expect(getSelectableUnusedIds(SAMPLE_ITEMS, 'all', 'all', 'tormenta')).toEqual(['audio_trueno']);

    // Con búsqueda "dragon" (mapa_posada está protegido) -> no selecciona nada
    expect(getSelectableUnusedIds(SAMPLE_ITEMS, 'all', 'all', 'dragon')).toEqual([]);

    // Con búsqueda "moria" (video_portal está en uso) -> no selecciona nada
    expect(getSelectableUnusedIds(SAMPLE_ITEMS, 'all', 'all', 'moria')).toEqual([]);
  });

  it('(d) el contador de Seleccionados incluye los ocultos por la búsqueda y los chips cuentan sobre el total de la nube', () => {
    const html = renderToStaticMarkup(
      React.createElement(CloudStorageCleanupModal, {
        isOpen: true,
        onClose: () => {},
        initialItems: SAMPLE_ITEMS,
        initialSearchQuery: 'tormenta',
        initialSelectedIds: ['mapa_kulkatar', 'audio_trueno'],
        disablePortal: true
      })
    );

    // Aunque la búsqueda solo muestra 1 resultado ("Tormenta eléctrica"), Seleccionados muestra 2 (total real)
    expect(html).toContain('1 resultado');
    expect(html).toContain('Seleccionados:');
    expect(html).toContain('>2<');
    // El botón "Seleccionar sin usar" solo cuenta los visibles con la búsqueda actual (1)
    expect(html).toContain('Seleccionar sin usar (1)');
    // Los contadores de los chips siguen contando sobre el total de la nube (5)
    expect(html).toContain('Todo (5)');
    expect(html).toContain('Sin usar (3)');
    expect(html).toContain('Mapas (2)');
    expect(html).toContain('Buscar por nombre…');
  });

  it('(f) muestra el mensaje claro de sin resultados cuando nada coincide en la nube', () => {
    const html = renderToStaticMarkup(
      React.createElement(CloudStorageCleanupModal, {
        isOpen: true,
        onClose: () => {},
        initialItems: SAMPLE_ITEMS,
        initialSearchQuery: 'CastilloInexistente',
        disablePortal: true
      })
    );

    expect(html).toContain('0 resultados');
    expect(html).toContain('Nada coincide con &quot;CastilloInexistente&quot; en la nube');
  });
});
