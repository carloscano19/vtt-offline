import 'fake-indexeddb/auto';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db, saveAsset } from '../src/db/dexie';
import { cloudSync } from '../src/modules/sync/cloudSync';
import { authManager } from '../src/modules/auth/authManager';
import {
  buildLocalOnlyAssetList,
  filterLocalOnlyAssets,
  getUploadableLocalOnlyIds
} from '../src/modules/sync/cloudStorageCleanup';
import { computeBlobSha256, makeContentHashTag } from '../src/modules/storage/assetContentHash';
import { useUIStore } from '../src/stores/useUIStore';
import { CloudStorageCleanupModal } from '../src/ui/master/components/CloudStorageCleanupModal';
import type { AssetItem } from '../src/types/game';

const cloudRows = new Map<string, any>();
const storageBlobs = new Map<string, Blob>();
const failingUploadIds = new Set<string>();

vi.mock('../src/modules/supabase/supabaseClient', () => {
  return {
    isSupabaseConfigured: () => true,
    supabase: {
      auth: {
        getSession: () => Promise.resolve({ data: { session: null }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } })
      },
      from: (table: string) => {
        if (table === 'library_assets') {
          return {
            select: (_fields?: string) => ({
              eq: (col: string, val: any) => ({
                contains: (tagCol: string, tagVals: string[]) => ({
                  limit: (_n: number) => {
                    const matched = Array.from(cloudRows.values()).filter((row) => {
                      if (row[col] !== val) return false;
                      const tags: string[] = Array.isArray(row[tagCol]) ? row[tagCol] : [];
                      return tagVals.every((t) => tags.includes(t));
                    });
                    return Promise.resolve({ data: matched, error: null });
                  }
                })
              }),
              in: (_col: string, ids: string[]) => {
                const found = ids.map((id) => cloudRows.get(id)).filter(Boolean);
                return Promise.resolve({ data: found, error: null });
              }
            }),
            upsert: (payload: any) => {
              cloudRows.set(payload.id, { ...payload });
              return Promise.resolve({ data: payload, error: null });
            }
          };
        }
        return {
          select: () => ({ in: () => Promise.resolve({ data: [], error: null }) })
        };
      },
      storage: {
        from: (bucket: string) => {
          if (bucket === 'vtt-assets') {
            return {
              upload: (path: string, blob: Blob) => {
                for (const badId of failingUploadIds) {
                  if (path.includes(badId)) {
                    return Promise.resolve({
                      data: null,
                      error: { message: 'Error simulado de red 500' }
                    });
                  }
                }
                storageBlobs.set(path, blob);
                return Promise.resolve({ data: { path }, error: null });
              },
              download: (path: string) => {
                const blob = storageBlobs.get(path);
                if (!blob) return Promise.resolve({ data: null, error: new Error('Not found') });
                return Promise.resolve({ data: blob, error: null });
              }
            };
          }
          return {
            upload: () => Promise.resolve({ data: null, error: null }),
            download: () => Promise.resolve({ data: null, error: null })
          };
        }
      }
    }
  };
});

describe('Sincronización visible, fallos no fatales y «Solo en local»', () => {
  beforeEach(async () => {
    await db.assets.clear();
    cloudRows.clear();
    storageBlobs.clear();
    failingUploadIds.clear();
    cloudSync.clearAllFailedUploads();
    useUIStore.setState({ toasts: [] });

    Object.defineProperty(globalThis.navigator, 'onLine', {
      value: true,
      configurable: true,
      writable: true
    });
    vi.spyOn(authManager, 'isAuthenticated').mockReturnValue(true);
    vi.spyOn(authManager, 'getUser').mockReturnValue({ id: 'master_1', email: 'm@vtt.test' } as any);
  });

  it('(a), (b) y (e) un fallo de subida no aborta la cola, marca el asset fallido («1 sin subir») y al reintentar se resuelve', async () => {
    const assetFail: AssetItem = {
      id: 'tok_kaon_fail',
      name: 'Kaon',
      type: 'image',
      mimeType: 'image/png',
      blob: new Blob(['KAON_BYTES'], { type: 'image/png' }),
      createdAt: 1000,
      width: 256,
      height: 256
    };
    const assetOk: AssetItem = {
      id: 'tok_other_ok',
      name: 'Lobo',
      type: 'image',
      mimeType: 'image/png',
      blob: new Blob(['LOBO_BYTES'], { type: 'image/png' }),
      createdAt: 1001,
      width: 256,
      height: 256
    };

    await saveAsset(assetFail);
    await saveAsset(assetOk);

    // El primero falla, el segundo debe subirse igualmente (no abortar la cola)
    failingUploadIds.add('tok_kaon_fail');
    cloudSync.enqueueUpload(assetFail.id);
    cloudSync.enqueueUpload(assetOk.id);
    await cloudSync.processQueue();

    // El segundo subió bien; el primero quedó marcado como fallido con su mensaje
    expect(cloudRows.has('tok_other_ok')).toBe(true);
    expect(cloudRows.has('tok_kaon_fail')).toBe(false);

    const failedRec = cloudSync.getFailedUpload('tok_kaon_fail');
    expect(failedRec).not.toBeNull();
    expect(failedRec?.message).toContain('Kaon');
    expect(failedRec?.message).toContain('Error simulado de red 500');

    // Estado de sincronización: aviso "1 sin subir" y NO vuelve a synced
    const statusAfterFail = cloudSync.getStatus();
    expect(statusAfterFail.state).toBe('error');
    expect(statusAfterFail.failedCount).toBe(1);
    expect(statusAfterFail.message).toContain('1 sin subir');

    // (b) Reintentar al pulsar "Subir" cuando se resuelve el problema
    failingUploadIds.delete('tok_kaon_fail');
    await cloudSync.retryUpload('tok_kaon_fail');

    expect(cloudRows.has('tok_kaon_fail')).toBe(true);
    expect(cloudSync.getFailedUpload('tok_kaon_fail')).toBeNull();

    // (e) El estado "N sin subir" desaparece y vuelve a synced
    const statusResolved = cloudSync.getStatus();
    expect(statusResolved.state).toBe('synced');
    expect(statusResolved.failedCount).toBe(0);
  });

  it('(c) y (d) «Solo en local» distingue pendiente, fallido y equivalente, y «Subir todos los pendientes» excluye equivalentes', async () => {
    const equivBlob = new Blob(['SAME_TOKEN_BYTES'], { type: 'image/png' });
    const equivSha = await computeBlobSha256(equivBlob);

    const localAssets: AssetItem[] = [
      {
        id: 'loc_pending',
        name: 'Espada nueva',
        type: 'image',
        mimeType: 'image/png',
        blob: new Blob(['PENDING_BYTES'], { type: 'image/png' }),
        createdAt: 1000,
        width: 128,
        height: 128
      },
      {
        id: 'loc_failed',
        name: 'Kaón',
        type: 'image',
        mimeType: 'image/png',
        blob: new Blob(['FAILED_BYTES'], { type: 'image/png' }),
        createdAt: 1001,
        width: 256,
        height: 256
      },
      {
        id: 'loc_equiv',
        name: 'kaon_local',
        type: 'image',
        mimeType: 'image/png',
        blob: equivBlob,
        contentHash: equivSha,
        createdAt: 1002,
        width: 256,
        height: 256
      },
      {
        id: 'already_in_cloud',
        name: 'Sincronizado',
        type: 'image',
        mimeType: 'image/png',
        blob: new Blob(['SYNCED_BYTES'], { type: 'image/png' }),
        createdAt: 1003,
        width: 256,
        height: 256
      }
    ];

    const cloudList = [
      {
        id: 'already_in_cloud',
        name: 'Sincronizado',
        type: 'image',
        mime_type: 'image/png',
        size: 12,
        width: 256,
        height: 256,
        tags: []
      },
      {
        id: 'cloud_kaon_orig',
        name: 'Kaon PJ Oficial',
        type: 'image',
        mime_type: 'image/png',
        size: equivBlob.size,
        width: 256,
        height: 256,
        tags: [makeContentHashTag(equivSha)]
      }
    ];

    const failedMap = {
      loc_failed: { id: 'loc_failed', message: 'Timeout de red', failedAt: 5000 }
    };

    const localOnly = await buildLocalOnlyAssetList(localAssets, cloudList, failedMap);
    expect(localOnly).toHaveLength(3);

    const byId = new Map(localOnly.map((i) => [i.id, i]));
    expect(byId.get('loc_pending')?.status).toBe('pending');
    expect(byId.get('loc_failed')?.status).toBe('failed');
    expect(byId.get('loc_failed')?.errorMessage).toBe('Timeout de red');
    expect(byId.get('loc_equiv')?.status).toBe('equivalent');
    expect(byId.get('loc_equiv')?.equivalentCloudName).toBe('Kaon PJ Oficial');

    // El buscador del modal filtra también la lista "Solo en local" (sin tildes ni mayúsculas)
    expect(filterLocalOnlyAssets(localOnly, 'all', 'kaon').map((i) => i.id)).toEqual([
      'loc_failed',
      'loc_equiv'
    ]);

    // (d) "Subir todos los pendientes" SOLO incluye pendientes y fallidos, NUNCA equivalentes
    expect(getUploadableLocalOnlyIds(localOnly, 'all', '')).toEqual(['loc_failed', 'loc_pending']);
    expect(getUploadableLocalOnlyIds(localOnly, 'all', 'kaon')).toEqual(['loc_failed']);

    // Render SSR del modal en la vista "Solo en local"
    const html = renderToStaticMarkup(
      React.createElement(CloudStorageCleanupModal, {
        isOpen: true,
        onClose: () => {},
        initialItems: [],
        initialLocalOnlyItems: localOnly,
        initialFilter: 'local_only',
        disablePortal: true
      })
    );
    expect(html).toContain('Solo en local (3)');
    expect(html).toContain('Pendiente de subir');
    expect(html).toContain('Falló: Timeout de red');
    expect(html).toContain('Ya está en la nube como &quot;Kaon PJ Oficial&quot;');
    expect(html).toContain('Subir todos los pendientes (2)');
  });

  it('(f) el toast de enlace al deduplicar en la nube aparece solo cuando los nombres difieren', async () => {
    const sharedBlob = new Blob(['SHARED_TOKEN_CONTENT'], { type: 'image/png' });
    const sha = await computeBlobSha256(sharedBlob);

    cloudRows.set('cloud_existing_1', {
      id: 'cloud_existing_1',
      name: 'Kaon PJ Oficial',
      type: 'image',
      mime_type: 'image/png',
      size: sharedBlob.size,
      width: 256,
      height: 256,
      tags: [makeContentHashTag(sha)],
      storage_path: 'shared/image/cloud_existing_1.png'
    });

    // 1. Nombre local distinto -> debe mostrar el toast exacto
    await saveAsset({
      id: 'local_diff_name',
      name: 'kaon',
      type: 'image',
      mimeType: 'image/png',
      blob: sharedBlob,
      createdAt: 1000,
      width: 256,
      height: 256
    });
    cloudSync.enqueueUpload('local_diff_name');
    await cloudSync.processQueue();

    const toastsAfterDiff = useUIStore.getState().toasts;
    expect(
      toastsAfterDiff.some(
        (t) =>
          t.message ===
          '"kaon" ya existía en la nube como "Kaon PJ Oficial"; se ha enlazado sin duplicar'
      )
    ).toBe(true);

    // 2. Nombre local idéntico -> NO debe mostrar ese toast
    useUIStore.setState({ toasts: [] });
    await db.assets.clear();
    await saveAsset({
      id: 'local_same_name',
      name: 'Kaon PJ Oficial',
      type: 'image',
      mimeType: 'image/png',
      blob: sharedBlob,
      createdAt: 2000,
      width: 256,
      height: 256
    });
    cloudSync.enqueueUpload('local_same_name');
    await cloudSync.processQueue();

    const toastsAfterSame = useUIStore.getState().toasts;
    expect(
      toastsAfterSame.some((t) => t.message.includes('se ha enlazado sin duplicar'))
    ).toBe(false);
  });
});
