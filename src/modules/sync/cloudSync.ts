import { supabase } from '../supabase/supabaseClient';
import { authManager } from '../auth/authManager';
import {
  db,
  saveAsset,
  findEquivalentLocalAsset,
  deleteAsset as deleteLocalAsset,
  getAllAssets,
  getAsset
} from '../../db/dexie';
import { AssetItem, AssetType, GameState } from '../../types/game';
import { invalidateCachedTexture } from '../../pixi/utils/textureCache';
import {
  areAssetDimensionsEquivalentForDedup,
  areMapGeometriesEquivalentForDedup,
  computeBlobSha256,
  computeMapDataDedupHash,
  extractContentHashFromTags,
  makeContentHashTag,
  withContentHashTag,
  withMapGeometryTag
} from '../storage/assetContentHash';
import { syncChannel } from './syncChannel';
import { useGameStore } from '../../stores/useGameStore';
import { useUIStore } from '../../stores/useUIStore';
import { cloudGameSync } from '../persistence/cloudGameSync';

export type SyncState = 'synced' | 'syncing' | 'offline' | 'unauthenticated' | 'error';

export interface FailedUploadRecord {
  id: string;
  message: string;
  failedAt: number;
}

export interface SyncStatus {
  state: SyncState;
  pendingCount: number;
  failedCount: number;
  message?: string;
}

export type SyncListener = (status: SyncStatus) => void;

interface CloudAssetRecord {
  id: string;
  user_id: string;
  name: string;
  type: AssetType;
  mime_type: string;
  size: number;
  tags?: string[];
  storage_path: string;
  chroma_key?: any;
  width?: number | null;
  height?: number | null;
  created_at?: string;
  updated_at?: string;
}

const QUEUE_STORAGE_KEY = 'vtt_cloud_upload_queue_v1';
const FAILED_UPLOADS_STORAGE_KEY = 'vtt_cloud_failed_uploads_v1';

class CloudSyncManager {
  private listeners: Set<SyncListener> = new Set();
  private isSyncing = false;
  private currentProcessPromise: Promise<void> | null = null;
  private uploadQueue: string[] = []; // IDs de assets pendientes de subir
  private failedUploads: Record<string, FailedUploadRecord> = {}; // Último fallo por assetId
  private currentState: SyncState = 'unauthenticated';
  private currentMessage = '';
  private missingNotices: string[] = [];

  constructor() {
    this.loadQueueFromStorage();
    this.loadFailedUploadsFromStorage();

    // Escuchar eventos de red del navegador
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        console.log('[cloudSync] Conexión recuperada. Procesando cola...');
        this.processQueue();
      });
      window.addEventListener('offline', () => {
        console.log('[cloudSync] Sin conexión a internet.');
        this.updateStatus('offline', this.uploadQueue.length, 'Sin conexión a internet');
      });
    }

    // Escuchar cambios de sesión
    authManager.onAuthStateChange((user) => {
      if (user) {
        if (!navigator.onLine) {
          this.updateStatus('offline', this.uploadQueue.length, 'Sin conexión');
        } else {
          this.updateStatus('syncing', 0, 'Sincronizando biblioteca...');
          this.syncOnLogin().catch((err) => {
            console.error('[cloudSync] Error en syncOnLogin:', err);
            this.updateStatus('error', 0, err.message);
          });
        }
      } else {
        this.updateStatus('unauthenticated', 0, 'Inicia sesión para guardar tu biblioteca en la nube');
      }
    });
  }

  public getStatus(): SyncStatus {
    return {
      state: this.currentState,
      pendingCount: this.uploadQueue.length,
      failedCount: this.getFailedCount(),
      message: this.currentMessage
    };
  }

  public getFailedUploads(): Record<string, FailedUploadRecord> {
    return { ...this.failedUploads };
  }

  public getFailedUpload(assetId: string): FailedUploadRecord | null {
    return this.failedUploads[assetId] ?? null;
  }

  public getFailedCount(): number {
    return Object.keys(this.failedUploads).length;
  }

  public getUploadQueueIds(): string[] {
    return [...this.uploadQueue];
  }

  public clearFailedUpload(assetId: string): void {
    if (!this.failedUploads[assetId]) return;
    delete this.failedUploads[assetId];
    this.saveFailedUploadsToStorage();
    if (!this.isSyncing && this.uploadQueue.length === 0 && authManager.isAuthenticated()) {
      this.resolveIdleStatus();
    } else {
      this.updateStatus(this.currentState, this.uploadQueue.length, this.currentMessage);
    }
  }

  public clearAllFailedUploads(): void {
    this.failedUploads = {};
    this.saveFailedUploadsToStorage();
    if (!this.isSyncing && this.uploadQueue.length === 0 && authManager.isAuthenticated()) {
      this.resolveIdleStatus();
    }
  }

  public async retryUpload(assetId: string): Promise<void> {
    if (!assetId) return;
    if (this.failedUploads[assetId]) {
      delete this.failedUploads[assetId];
      this.saveFailedUploadsToStorage();
    }
    if (!this.uploadQueue.includes(assetId)) {
      this.uploadQueue.push(assetId);
      this.saveQueueToStorage();
    }
    await this.processQueue();
  }

  public async retryUploads(assetIds: readonly string[]): Promise<void> {
    let changed = false;
    for (const id of assetIds) {
      if (!id) continue;
      if (this.failedUploads[id]) {
        delete this.failedUploads[id];
        changed = true;
      }
      if (!this.uploadQueue.includes(id)) {
        this.uploadQueue.push(id);
      }
    }
    if (changed) this.saveFailedUploadsToStorage();
    this.saveQueueToStorage();
    await this.processQueue();
  }

  private recordFailedUpload(assetId: string, message: string): void {
    this.failedUploads[assetId] = {
      id: assetId,
      message,
      failedAt: Date.now()
    };
    this.saveFailedUploadsToStorage();
  }

  private resolveIdleStatus(): void {
    const failedList = Object.values(this.failedUploads);
    if (failedList.length > 0) {
      failedList.sort((a, b) => b.failedAt - a.failedAt);
      const latest = failedList[0];
      const msg = `${failedList.length} sin subir · ${latest.message}`;
      this.updateStatus('error', this.uploadQueue.length, msg);
    } else {
      this.updateStatus('synced', 0, 'Biblioteca sincronizada');
    }
  }

  public onStatusChange(listener: SyncListener): () => void {
    this.listeners.add(listener);
    listener(this.getStatus());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private updateStatus(state: SyncState, pendingCount: number, message?: string) {
    this.currentState = state;
    this.currentMessage = message || '';
    const status: SyncStatus = {
      state,
      pendingCount,
      failedCount: this.getFailedCount(),
      message: this.currentMessage
    };
    for (const listener of this.listeners) {
      try {
        listener(status);
      } catch (err) {
        console.error('[cloudSync] Error en listener de sync:', err);
      }
    }
  }

  private loadFailedUploadsFromStorage() {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(FAILED_UPLOADS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            this.failedUploads = parsed;
          }
        }
      }
    } catch {
      this.failedUploads = {};
    }
  }

  private saveFailedUploadsToStorage() {
    try {
      if (typeof localStorage !== 'undefined') {
        const keys = Object.keys(this.failedUploads);
        if (keys.length === 0) {
          localStorage.removeItem(FAILED_UPLOADS_STORAGE_KEY);
        } else {
          localStorage.setItem(FAILED_UPLOADS_STORAGE_KEY, JSON.stringify(this.failedUploads));
        }
      }
    } catch (err) {
      console.warn('[cloudSync] Error guardando fallos en localStorage:', err);
    }
  }

  private loadQueueFromStorage() {
    try {
      if (typeof localStorage !== 'undefined') {
        const saved = localStorage.getItem(QUEUE_STORAGE_KEY);
        if (saved) {
          this.uploadQueue = JSON.parse(saved);
        }
      }
    } catch {
      this.uploadQueue = [];
    }
  }

  private saveQueueToStorage() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(this.uploadQueue));
      }
    } catch (err) {
      console.warn('[cloudSync] Error al guardar cola en localStorage:', err);
    }
  }

  /**
   * Determina si un tipo de asset debe subirse a la nube.
   * Todos los assets de la biblioteca (mapas, tokens, objetos, efectos y audio) se sincronizan a la nube.
   */
  public isCloudEligible(_type: AssetType): boolean {
    return true;
  }

  /**
   * Encola un asset local para subirlo a la nube
   */
  public enqueueUpload(assetId: string) {
    if (!this.uploadQueue.includes(assetId)) {
      this.uploadQueue.push(assetId);
      this.saveQueueToStorage();
    }
    this.processQueue();
  }

  /**
   * Procesa la cola de subida pendiente a Supabase
   */
  public async processQueue(): Promise<void> {
    if (this.currentProcessPromise) {
      return this.currentProcessPromise;
    }
    if (!authManager.isAuthenticated() || !supabase) {
      this.updateStatus('unauthenticated', 0, 'Inicia sesión para guardar tu biblioteca en la nube');
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.updateStatus('offline', this.uploadQueue.length, 'Sin conexión');
      return;
    }

    if (this.uploadQueue.length === 0) {
      this.resolveIdleStatus();
      return;
    }

    this.isSyncing = true;
    this.currentProcessPromise = this._processQueueInternal().finally(() => {
      this.isSyncing = false;
      this.currentProcessPromise = null;
    });

    return this.currentProcessPromise;
  }

  private async _processQueueInternal(): Promise<void> {
    this.updateStatus('syncing', this.uploadQueue.length, `Subiendo ${this.uploadQueue.length} elementos...`);

    const user = authManager.getUser();
    if (!user || !supabase) {
      return;
    }

    try {
      while (this.uploadQueue.length > 0) {
        if (!navigator.onLine) {
          this.updateStatus('offline', this.uploadQueue.length, 'Sin conexión');
          break;
        }

        const assetId = this.uploadQueue[0];
        const asset = await db.assets.get(assetId);

        if (!asset) {
          // El asset ya no existe localmente, quitarlo de la cola y de fallos
          this.uploadQueue.shift();
          this.saveQueueToStorage();
          if (this.failedUploads[assetId]) {
            delete this.failedUploads[assetId];
            this.saveFailedUploadsToStorage();
          }
          continue;
        }

        try {
          // Calcular SHA-256 si aún no está en el asset local (se guarda en contentHash local y como __sha256: en tags de la nube)
          let contentHash = asset.contentHash || extractContentHashFromTags(asset.tags) || undefined;
          if (!contentHash && asset.blob) {
            try {
              contentHash = await computeBlobSha256(asset.blob);
              asset.contentHash = contentHash;
              await db.assets.update(asset.id, { contentHash });
            } catch {
              contentHash = undefined;
            }
          }

          const mapGeoHash =
            asset.type === 'map' && asset.mapData ? computeMapDataDedupHash(asset.mapData) : null;

          // Comprobar si ya existe en la nube una fila equivalente (mismo type, SHA-256, dimensiones y geometría de mapa)
          const fileExt = asset.mimeType?.split('/')[1] || 'bin';
          let storagePath = `shared/${asset.type}/${asset.id}.${fileExt}`;
          let reuseCloudBlob = false;
          let matchedEquivalentCloudId: string | null = null;
          let matchedEquivalentCloudName: string | null = null;

          if (contentHash) {
            try {
              const hashTag = makeContentHashTag(contentHash);
              const { data: existingCloud } = await supabase
                .from('library_assets')
                .select('id, name, storage_path, width, height, tags')
                .eq('type', asset.type)
                .contains('tags', [hashTag])
                .limit(20);

              if (Array.isArray(existingCloud) && existingCloud.length > 0) {
                for (const row of existingCloud as Array<Partial<CloudAssetRecord>>) {
                  if (!row?.id) continue;
                  if (row.id === asset.id) {
                    if (row.storage_path) {
                      storagePath = row.storage_path;
                      reuseCloudBlob = true;
                    }
                    continue;
                  }
                  const dimsMatch = areAssetDimensionsEquivalentForDedup(
                    asset.width,
                    asset.height,
                    row.width,
                    row.height
                  );
                  const geoMatch =
                    asset.type !== 'map' ||
                    areMapGeometriesEquivalentForDedup(
                      asset.mapData,
                      asset.tags,
                      undefined,
                      row.tags
                    );
                  if (dimsMatch && geoMatch) {
                    matchedEquivalentCloudId = row.id;
                    matchedEquivalentCloudName = row.name ?? null;
                    break;
                  }
                  if (!reuseCloudBlob && row.storage_path) {
                    storagePath = row.storage_path;
                    reuseCloudBlob = true;
                  }
                }
              }
            } catch {
              // Si falla la consulta de deduplicación en la nube, subir con normalidad
            }
          }

          // Si ya existe una fila equivalente en la nube, NO crear fila nueva: reasignar el asset local a ese ID y sacarlo de la cola
          if (matchedEquivalentCloudId) {
            await this.repointLocalAssetToCloudId(
              asset,
              matchedEquivalentCloudId,
              contentHash,
              mapGeoHash,
              matchedEquivalentCloudName
            );
            if (this.failedUploads[assetId]) {
              delete this.failedUploads[assetId];
              this.saveFailedUploadsToStorage();
            }
            this.uploadQueue.shift();
            this.saveQueueToStorage();
            this.updateStatus(
              'syncing',
              this.uploadQueue.length,
              this.uploadQueue.length > 0
                ? `Subiendo elementos (${this.uploadQueue.length} restantes)...`
                : 'Biblioteca sincronizada'
            );
            continue;
          }

          const isExceedingSize = asset.blob && asset.blob.size > 50 * 1024 * 1024;
          if (isExceedingSize) {
            const sizeMb = ((asset.blob?.size || 0) / (1024 * 1024)).toFixed(1);
            const errorMsg = `«${asset.name}» supera el límite de 50 MB de Supabase (${sizeMb} MB)`;
            this.recordFailedUpload(assetId, errorMsg);
            this.uploadQueue.shift();
            this.saveQueueToStorage();
            try {
              useUIStore.getState().addToast(errorMsg, 'warning', 6000);
            } catch {}
            continue;
          }

          // Subir blob a Storage solo si no existe ya un blob idéntico en la nube
          if (!reuseCloudBlob) {
            const { error: storageError } = await supabase.storage
              .from('vtt-assets')
              .upload(storagePath, asset.blob, {
                contentType: asset.mimeType || 'application/octet-stream',
                upsert: true
              });

            if (storageError) {
              console.error(`[cloudSync] Error al subir asset ${asset.id} a Storage:`, storageError);
              const isSizeError =
                (asset.blob && asset.blob.size > 50 * 1024 * 1024) ||
                storageError.message?.toLowerCase().includes('payload too large') ||
                storageError.message?.toLowerCase().includes('exceeded') ||
                storageError.message?.toLowerCase().includes('entity too large') ||
                (storageError as any).statusCode === '413' ||
                (storageError as any).status === 413;

              const errorMsg = isSizeError
                ? `«${asset.name}» supera el límite de 50 MB de Supabase`
                : `Error al subir «${asset.name}»: ${storageError.message || 'Error de almacenamiento'}`;

              this.recordFailedUpload(assetId, errorMsg);
              this.uploadQueue.shift();
              this.saveQueueToStorage();
              try {
                useUIStore.getState().addToast(errorMsg, 'warning', 6000);
              } catch {}
              continue;
            }
          }

          // Registrar o actualizar metadatos en tabla vtt.library_assets
          let cloudTags = contentHash ? withContentHashTag(asset.tags, contentHash) : (asset.tags || []);
          if (mapGeoHash) {
            cloudTags = withMapGeometryTag(cloudTags, mapGeoHash);
          }
          const payload: Partial<CloudAssetRecord> = {
            id: asset.id,
            user_id: user.id,
            name: asset.name,
            type: asset.type,
            mime_type: asset.mimeType,
            size: Math.max(0, Math.round(asset.blob.size || 0)),
            tags: cloudTags,
            storage_path: storagePath,
            width:
              typeof asset.width === 'number' && Number.isFinite(asset.width)
                ? Math.round(asset.width)
                : null,
            height:
              typeof asset.height === 'number' && Number.isFinite(asset.height)
                ? Math.round(asset.height)
                : null,
            updated_at: new Date().toISOString()
          };

          const { error: dbError } = await supabase
            .from('library_assets')
            .upsert(payload, { onConflict: 'id' });

          if (dbError) {
            console.error(`[cloudSync] Error al guardar metadatos de ${asset.id}:`, dbError);
            const errorMsg = `Error al sincronizar «${asset.name}»: ${dbError.message || 'Error en metadatos'}`;
            this.recordFailedUpload(assetId, errorMsg);
            this.uploadQueue.shift();
            this.saveQueueToStorage();
            try {
              useUIStore.getState().addToast(errorMsg, 'warning', 6000);
            } catch {}
            continue;
          }

          // Subida exitosa: limpiar fallo previo si existía y sacar de la cola
          if (this.failedUploads[assetId]) {
            delete this.failedUploads[assetId];
            this.saveFailedUploadsToStorage();
          }
          this.uploadQueue.shift();
          this.saveQueueToStorage();
          this.updateStatus(
            'syncing',
            this.uploadQueue.length,
            `Subiendo elementos (${this.uploadQueue.length} restantes)...`
          );
        } catch (itemErr: any) {
          console.error(`[cloudSync] Error inesperado subiendo ${assetId}:`, itemErr);
          const errorMsg = `Error al subir «${asset.name}»: ${itemErr?.message || String(itemErr)}`;
          this.recordFailedUpload(assetId, errorMsg);
          this.uploadQueue.shift();
          this.saveQueueToStorage();
          try {
            useUIStore.getState().addToast(errorMsg, 'warning', 6000);
          } catch {}
          continue;
        }
      }

      this.resolveIdleStatus();
    } catch (err: any) {
      console.error('[cloudSync] Error procesando cola de subida:', err);
      const errMsg = err?.message || String(err);
      this.updateStatus('error', this.uploadQueue.length, errMsg);
      try {
        useUIStore.getState().addToast(errMsg, 'warning', 6000);
      } catch {}
    }
  }

  /**
   * Cuando la nube ya contiene una fila equivalente (`targetCloudId`), reasigna el asset local
   * (y cualquier referencia en el tablero abierto, editorMaps o playerCharacters) al ID existente
   * sin crear una fila nueva en `vtt.library_assets`.
   */
  private async repointLocalAssetToCloudId(
    localAsset: AssetItem,
    targetCloudId: string,
    contentHash?: string,
    mapGeoHash?: string | null,
    targetCloudName?: string | null
  ): Promise<void> {
    const oldId = localAsset.id;
    if (!oldId || oldId === targetCloudId) return;

    try {
      const existingTarget = await db.assets.get(targetCloudId);
      if (existingTarget) {
        // Ya existe en local bajo targetCloudId: enriquecer mapData/tags si faltaban y borrar el duplicado oldId
        const patch: Partial<AssetItem> = {};
        if (contentHash && !existingTarget.contentHash) {
          patch.contentHash = contentHash;
        }
        if (localAsset.type === 'map' && localAsset.mapData && !existingTarget.mapData) {
          patch.mapData = localAsset.mapData;
          if (mapGeoHash) {
            patch.tags = withMapGeometryTag(existingTarget.tags, mapGeoHash);
          }
        }
        if (Object.keys(patch).length > 0) {
          await db.assets.update(targetCloudId, patch);
        }
        await db.assets.delete(oldId);
      } else {
        const nextTags = mapGeoHash ? withMapGeometryTag(localAsset.tags, mapGeoHash) : localAsset.tags;
        await db.assets.put({
          ...localAsset,
          id: targetCloudId,
          ...(contentHash ? { contentHash } : {}),
          ...(nextTags ? { tags: nextTags } : {})
        });
        await db.assets.delete(oldId);
      }

      // Reapuntar referencias en la partida abierta
      const gameStore = useGameStore.getState();
      const entities = gameStore.game?.entities || [];
      for (const ent of entities) {
        if (ent.assetId === oldId) {
          gameStore.updateEntity(ent.id, { assetId: targetCloudId }, false);
        }
      }

      // Reapuntar exportedLibraryAssetId en editorMaps
      try {
        const editorMaps = await db.editorMaps.toArray();
        for (const em of editorMaps) {
          if (em.exportedLibraryAssetId === oldId) {
            await db.editorMaps.update(em.id, { exportedLibraryAssetId: targetCloudId });
          }
        }
      } catch {
        // ignore
      }

      // Reapuntar plantillas de personajes del grupo
      try {
        const pcs = await db.playerCharacters.toArray();
        for (const pc of pcs) {
          if (pc.assetId === oldId) {
            await db.playerCharacters.update(pc.id, { assetId: targetCloudId });
          }
        }
      } catch {
        // ignore
      }

      invalidateCachedTexture(oldId);
      invalidateCachedTexture(targetCloudId);

      // Avisar al usuario únicamente si el nombre en la nube difiere del nombre local
      const localName = (localAsset.name || '').trim();
      const cloudName = (targetCloudName || '').trim();
      if (localName && cloudName && localName !== cloudName) {
        try {
          useUIStore
            .getState()
            .addToast(
              `"${localName}" ya existía en la nube como "${cloudName}"; se ha enlazado sin duplicar`,
              'info',
              4500
            );
        } catch {}
      }
    } catch (err) {
      console.warn(`[cloudSync] Error reasignando asset local ${oldId} -> ${targetCloudId}:`, err);
    }
  }

  /**
   * Descarga un lote de assets de la nube con concurrencia limitada (por defecto 4).
   */
  public async downloadBatchWithConcurrency(
    items: CloudAssetRecord[],
    concurrency = 4,
    onItemDone?: (item: CloudAssetRecord) => void
  ): Promise<number> {
    if (!supabase || items.length === 0) return 0;
    let nextIndex = 0;
    let successCount = 0;

    const worker = async () => {
      while (nextIndex < items.length) {
        const idx = nextIndex++;
        const cloudItem = items[idx];

        try {
          const cloudHash = extractContentHashFromTags(cloudItem.tags) || undefined;
          if (cloudHash) {
            const equivalentLocal = await findEquivalentLocalAsset(
              {
                id: cloudItem.id,
                type: cloudItem.type,
                width: cloudItem.width || undefined,
                height: cloudItem.height || undefined,
                tags: cloudItem.tags || []
              },
              cloudHash
            );
            if (equivalentLocal) {
              // Ya existe un asset local equivalente: no descargar ni crear duplicado local
              continue;
            }
          }

          const { data: blobData, error: downloadError } = await supabase!.storage
            .from('vtt-assets')
            .download(cloudItem.storage_path);

          if (downloadError || !blobData) {
            console.warn(`[cloudSync] No se pudo descargar archivo para ${cloudItem.id}:`, downloadError);
          } else {
            const newLocalAsset: AssetItem = {
              id: cloudItem.id,
              name: cloudItem.name,
              type: cloudItem.type,
              mimeType: cloudItem.mime_type,
              blob: blobData,
              ...(cloudHash ? { contentHash: cloudHash } : {}),
              tags: cloudItem.tags || [],
              createdAt: cloudItem.created_at ? new Date(cloudItem.created_at).getTime() : Date.now(),
              width: cloudItem.width || undefined,
              height: cloudItem.height || undefined
            };

            const savedId = await saveAsset(newLocalAsset, { skipDeduplication: true });
            invalidateCachedTexture(savedId);
            syncChannel.sendAssetDownloaded(savedId);
            successCount++;
          }
        } catch (dlErr) {
          console.error(`[cloudSync] Error descargando ${cloudItem.id}:`, dlErr);
        } finally {
          if (onItemDone) {
            onItemDone(cloudItem);
          }
        }
      }
    };

    const pool = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
    await Promise.all(pool);
    return successCount;
  }

  /**
   * Asegura que los assets referenciados en una partida estén descargados en local (Dexie).
   * Si faltan en Dexie pero existen en library_assets de Supabase, los descarga concurrentemente.
   * Si faltan tanto en Dexie como en library_assets, muestra un aviso por cada uno:
   * "Falta la imagen de «nombre»: vuelve a importarla"
   */
  public async ensureGameAssets(game: GameState): Promise<{ downloaded: number; missing: string[] }> {
    if (!game) return { downloaded: 0, missing: [] };

    // 1. Recopilar todos los assetIds y sus nombres asociados en la partida
    const assetNameMap = new Map<string, string>();
    for (const ent of game.entities || []) {
      if (ent.assetId) {
        if (!assetNameMap.has(ent.assetId)) {
          const fallbackName = ent.type === 'map' ? 'Mapa' : (ent.type === 'token' ? 'Token' : 'Objeto');
          assetNameMap.set(ent.assetId, ent.name?.trim() || fallbackName);
        }
      }
    }
    for (const track of game.music?.playlist || []) {
      if (track.assetId && !assetNameMap.has(track.assetId)) {
        assetNameMap.set(track.assetId, track.name?.trim() || 'Pista de audio');
      }
    }

    if (assetNameMap.size === 0) {
      return { downloaded: 0, missing: [] };
    }

    // 2. Comprobar cuáles faltan en Dexie
    const missingAssetIds: string[] = [];
    for (const assetId of assetNameMap.keys()) {
      try {
        const local = await db.assets.get(assetId);
        if (!local || !local.blob || local.blob.size === 0) {
          missingAssetIds.push(assetId);
        }
      } catch {
        missingAssetIds.push(assetId);
      }
    }

    if (missingAssetIds.length === 0) {
      return { downloaded: 0, missing: [] };
    }

    // 3. Consultar library_assets en Supabase para los que faltan
    let cloudItems: CloudAssetRecord[] = [];
    if (supabase && authManager.isAuthenticated()) {
      try {
        const { data, error } = await supabase
          .from('library_assets')
          .select('*')
          .in('id', missingAssetIds);

        if (!error && data) {
          cloudItems = data as CloudAssetRecord[];
        }
      } catch (err) {
        console.warn('[cloudSync] Error consultando library_assets en ensureGameAssets:', err);
      }
    }

    const foundCloudIds = new Set(cloudItems.map((c) => c.id));
    const completelyMissingIds = missingAssetIds.filter((id) => !foundCloudIds.has(id));

    // 4. Descargar los que están en library_assets con concurrencia
    let downloadedCount = 0;
    if (cloudItems.length > 0) {
      downloadedCount = await this.downloadBatchWithConcurrency(cloudItems, 4);
    }

    // 5. Para los que faltan tanto en Dexie como en library_assets, mostrar aviso:
    // "Falta la imagen de «nombre»: vuelve a importarla"
    for (const missingId of completelyMissingIds) {
      const name = assetNameMap.get(missingId) || 'objeto';
      const msg = `Falta la imagen de «${name}»: vuelve a importarla`;
      this.missingNotices.push(msg);
      try {
        useUIStore.getState().addToast(msg, 'warning', 6000);
      } catch {}
    }

    return {
      downloaded: downloadedCount,
      missing: completelyMissingIds
    };
  }

  public getMissingNotices(): string[] {
    return [...this.missingNotices];
  }

  public clearMissingNotices(): void {
    this.missingNotices = [];
  }

  /**
   * Sincronización al iniciar sesión o cambiar de dispositivo:
   * 1. Espera a que la sincronización de la aventura activa termine para conocer su estado real.
   * 2. Consulta library_assets en la nube y compara con IndexedDB.
   * 3. Descarga primero los assets que usa la partida abierta (mapas, tokens, efectos y música activa).
   * 4. Descarga el resto de la biblioteca a continuación con concurrencia de 4.
   * 5. Sube los elementos locales reutilizables que no estén aún en la nube.
   */
  public async syncOnLogin(): Promise<void> {
    if (!supabase || !authManager.isAuthenticated()) return;
    const user = authManager.getUser();
    if (!user) return;

    this.updateStatus('syncing', 0, 'Sincronizando biblioteca de la nube...');

    try {
      // Asegurarse de que la partida real (de la nube o local) ya ha sido cargada en el store
      await cloudGameSync.waitForStartupSync();

      // 1. Obtener lista de todos los assets en la biblioteca compartida
      const { data: cloudAssets, error } = await supabase
        .from('library_assets')
        .select('*');

      if (error) {
        throw error;
      }

      const cloudList = (cloudAssets || []) as CloudAssetRecord[];
      const localAssets = await getAllAssets();
      const localMap = new Map(localAssets.map((a) => [a.id, a]));

      // 2. Extraer los assetIds que realmente utiliza la partida abierta actualmente
      const currentGame = useGameStore.getState().game;
      const priorityAssetIds = new Set<string>();

      if (currentGame) {
        // Entidades (mapas, tokens, objetos, efectos)
        for (const ent of currentGame.entities || []) {
          if (ent.assetId) {
            priorityAssetIds.add(ent.assetId);
          }
        }
        // Música que suene activamente
        if (currentGame.music?.isPlaying && currentGame.music.currentTrackId) {
          const activeTrack = currentGame.music.playlist?.find(
            (t) => t.id === currentGame.music.currentTrackId
          );
          if (activeTrack?.assetId) {
            priorityAssetIds.add(activeTrack.assetId);
          }
        }
      }

      // Separar los faltantes en prioritarios (partida abierta) y resto de biblioteca
      const missingAssets = cloudList.filter((c) => !localMap.has(c.id));
      const priorityItems = missingAssets.filter((c) => priorityAssetIds.has(c.id));
      const remainingItems = missingAssets.filter((c) => !priorityAssetIds.has(c.id));
      const totalMissing = missingAssets.length;
      let downloadedCount = 0;

      // Fase 1: Descargar primero con concurrencia 4 los assets de la partida abierta
      if (priorityItems.length > 0) {
        this.updateStatus(
          'syncing',
          totalMissing - downloadedCount,
          `Cargando assets de la partida (${priorityItems.length} restantes)...`
        );

        await this.downloadBatchWithConcurrency(priorityItems, 4, (item) => {
          downloadedCount++;
          this.updateStatus(
            'syncing',
            totalMissing - downloadedCount,
            `Descargando "${item.name}"...`
          );
        });
      }

      // Fase 2: Descargar el resto de la biblioteca con concurrencia 4
      if (remainingItems.length > 0) {
        this.updateStatus(
          'syncing',
          totalMissing - downloadedCount,
          `Sincronizando biblioteca (${remainingItems.length} restantes)...`
        );

        await this.downloadBatchWithConcurrency(remainingItems, 4, (item) => {
          downloadedCount++;
          this.updateStatus(
            'syncing',
            totalMissing - downloadedCount,
            `Descargando "${item.name}"...`
          );
        });
      }

      // 2b. Sincronizar metadatos de tags (p. ej. marca 📌 Conservar) en assets ya descargados localmente
      for (const cloudItem of cloudList) {
        const local = localMap.get(cloudItem.id);
        if (!local || this.uploadQueue.includes(cloudItem.id)) continue;
        const cloudTags = Array.isArray(cloudItem.tags) ? cloudItem.tags : [];
        const localTags = Array.isArray(local.tags) ? local.tags : [];
        if (
          cloudTags.length !== localTags.length ||
          cloudTags.some((t, idx) => t !== localTags[idx])
        ) {
          try {
            await db.assets.update(cloudItem.id, { tags: cloudTags });
          } catch {
            // ignore metadata merge error
          }
        }
      }

      // 3. Encolar los elementos locales que no están en la nube
      const cloudIds = new Set(cloudList.map((c) => c.id));
      for (const local of localAssets) {
        if (this.isCloudEligible(local.type) && !cloudIds.has(local.id)) {
          if (!this.uploadQueue.includes(local.id)) {
            this.uploadQueue.push(local.id);
          }
        }
      }
      this.saveQueueToStorage();

      // Limpiar fallos de assets que ya existen en la nube o ya no están en local
      const localIds = new Set(localAssets.map((a) => a.id));
      let failedChanged = false;
      for (const failedId of Object.keys(this.failedUploads)) {
        if (cloudIds.has(failedId) || !localIds.has(failedId)) {
          delete this.failedUploads[failedId];
          failedChanged = true;
        }
      }
      if (failedChanged) this.saveFailedUploadsToStorage();

      // Procesar la cola si hay elementos locales por subir
      if (this.uploadQueue.length > 0) {
        await this.processQueue();
      } else {
        this.resolveIdleStatus();
      }
    } catch (err: any) {
      console.error('[cloudSync] Error durante syncOnLogin:', err);
      this.updateStatus('error', this.uploadQueue.length, err?.message || 'Error de sincronización');
    }
  }

  /**
   * Actualiza los tags (metadatos como 📌 Conservar o categoría SFX) en Dexie local
   * y los sincroniza inmediatamente con `vtt.library_assets.tags` en la nube sin resubir el archivo.
   */
  public async syncAssetTags(assetId: string, tags: string[]): Promise<void> {
    const cleanTags = Array.from(new Set(tags.filter((t) => typeof t === 'string' && t.length > 0)));
    try {
      const local = await db.assets.get(assetId);
      if (local) {
        await db.assets.update(assetId, { tags: cleanTags });
      }
    } catch (localErr) {
      console.warn(`[cloudSync] Error actualizando tags locales de ${assetId}:`, localErr);
    }

    if (supabase && authManager.isAuthenticated()) {
      try {
        const { error } = await supabase
          .from('library_assets')
          .update({
            tags: cleanTags,
            updated_at: new Date().toISOString()
          })
          .eq('id', assetId);
        if (error) {
          console.warn(`[cloudSync] Error sincronizando tags de ${assetId} en la nube:`, error);
        }
      } catch (cloudErr) {
        console.warn(`[cloudSync] Error de red sincronizando tags de ${assetId}:`, cloudErr);
      }
    }
  }

  /**
   * Elimina un asset tanto en local como en la nube.
   * Si es un mapa con tejados vinculados (`mapData.roofs[].imageAssetId` o etiqueta `roof-of:<id>`),
   * borra también en cascada los assets de sus tejados.
   */
  public async deleteAssetComplete(assetId: string): Promise<void> {
    // 0. Si es un mapa, localizar sus assets de tejado antes de borrarlo
    const linkedRoofAssetIds = new Set<string>();
    try {
      const localAsset = await getAsset(assetId);
      if (localAsset?.type === 'map') {
        if (Array.isArray(localAsset.mapData?.roofs)) {
          for (const roof of localAsset.mapData.roofs) {
            if (roof.imageAssetId) linkedRoofAssetIds.add(roof.imageAssetId);
          }
        }
        const roofTag = `roof-of:${assetId}`;
        const allLocal = await getAllAssets();
        for (const candidate of allLocal) {
          if (candidate.tags?.includes(roofTag)) {
            linkedRoofAssetIds.add(candidate.id);
          }
        }
        linkedRoofAssetIds.delete(assetId);
      }
    } catch {
      // ignore lookup error
    }

    // 1. Quitar de la cola de subida si estaba pendiente y limpiar fallo registrado
    this.uploadQueue = this.uploadQueue.filter((id) => id !== assetId);
    this.saveQueueToStorage();
    this.clearFailedUpload(assetId);

    // 2. Borrar de IndexedDB local
    await deleteLocalAsset(assetId);

    // 3. Si hay sesión activa en Supabase, borrar de la nube respetando storage_path compartidos
    if (supabase && authManager.isAuthenticated()) {
      try {
        const { data } = await supabase
          .from('library_assets')
          .select('storage_path')
          .eq('id', assetId)
          .maybeSingle();

        // Borrar primero la fila en base de datos para poder comprobar si queda alguna otra referencia al mismo archivo
        await supabase
          .from('library_assets')
          .delete()
          .eq('id', assetId);

        if (data?.storage_path) {
          await this.removeStoragePathsIfUnused([data.storage_path]);
        }
      } catch (cloudErr) {
        console.warn(`[cloudSync] Error al borrar de la nube el asset ${assetId}:`, cloudErr);
      }
    }

    // 4. Borrar en cascada los assets de tejados asociados a este mapa
    for (const roofAssetId of linkedRoofAssetIds) {
      await this.deleteAssetComplete(roofAssetId);
    }
  }

  /**
   * Elimina de Supabase Storage únicamente los `storage_path` que ya no están referenciados
   * por ninguna fila en `library_assets` (seguro con deduplicación SHA-256).
   */
  public async removeStoragePathsIfUnused(storagePaths: readonly string[]): Promise<string[]> {
    if (!supabase || !authManager.isAuthenticated()) return [];
    const uniquePaths = Array.from(
      new Set(
        storagePaths
          .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      )
    );
    if (uniquePaths.length === 0) return [];

    const { data: stillUsedRows, error } = await supabase
      .from('library_assets')
      .select('storage_path')
      .in('storage_path', uniquePaths);

    // Si falla la comprobación, no borrar de Storage por seguridad
    if (error) {
      console.warn('[cloudSync] No se pudieron comprobar referencias de storage_path; se omite storage.remove:', error);
      return [];
    }

    const stillUsedSet = new Set<string>(
      (stillUsedRows || [])
        .map((r: { storage_path?: string | null }) => r.storage_path)
        .filter((p): p is string => Boolean(p))
    );

    const safeToRemove = uniquePaths.filter((p) => !stillUsedSet.has(p));
    if (safeToRemove.length > 0) {
      await supabase.storage.from('vtt-assets').remove(safeToRemove);
    }
    return safeToRemove;
  }

  /**
   * Consulta el almacenamiento total consumido en la nube (límite 1 GB en tier gratuito de Supabase)
   */
  public async getStorageUsage(): Promise<{ usedBytes: number; totalBytes: number; percentage: number }> {
    const totalBytes = 1024 * 1024 * 1024; // 1 GB
    let usedBytes = 0;

    if (supabase && authManager.isAuthenticated()) {
      try {
        const { data, error } = await supabase.rpc('get_storage_usage');
        if (!error && typeof data === 'number') {
          usedBytes = data;
        } else {
          const { data: assets } = await supabase.from('library_assets').select('size');
          if (assets) {
            usedBytes = assets.reduce((acc: number, curr: any) => acc + (curr.size || 0), 0);
          }
        }
      } catch (err) {
        console.warn('[cloudSync] Error al obtener uso de almacenamiento:', err);
      }
    }

    if (usedBytes === 0) {
      try {
        const localAssets = await getAllAssets();
        usedBytes = localAssets.reduce((acc, curr) => acc + (curr.blob?.size || 0), 0);
      } catch {
        // fallback
      }
    }

    const percentage = Math.min(100, Math.round((usedBytes / totalBytes) * 1000) / 10);
    return {
      usedBytes,
      totalBytes,
      percentage
    };
  }
}

export function formatStorageBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const cloudSync = new CloudSyncManager();
