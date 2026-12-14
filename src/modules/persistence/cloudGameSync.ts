import { supabase } from '../supabase/supabaseClient';
import { authManager } from '../auth/authManager';
import { GameState } from '../../types/game';
import { useGameStore } from '../../stores/useGameStore';
import { loadAutoSaveFromDb, saveAutoSaveToDb } from './saveManager';
import { detachCloudMetadata, setStoredActiveCloudGameId } from './cloudSavedGames';
import { normalizeGameState, stripEphemeralGameState } from './normalizer';

export function getGameSaveSignature(game: GameState): string {
  return `${game.id}|${game.updatedAt || 0}|${game.name || ''}|${game.cloudSavedId ?? ''}|${game.entities?.length ?? 0}`;
}

export interface SaveGameCloudOptions {
  explicit?: boolean;
}

class CloudGameSync {
  private saveDebounceTimer: any = null;
  private pendingGameToSave: GameState | null = null;
  private lastSavedSignature = '';

  public markAsSaved(game: GameState): void {
    this.lastSavedSignature = getGameSaveSignature(game);
  }

  public hasChangedSinceLastSave(game: GameState): boolean {
    return getGameSaveSignature(game) !== this.lastSavedSignature;
  }

  /**
   * Guarda la partida actual en la tabla vtt.games (fila con id 'default') para la tele y juego en vivo,
   * y si la propia partida tiene cloudSavedId, actualiza también su fila en vtt.saved_games.
   */
  public async saveGameToCloud(game: GameState, options?: SaveGameCloudOptions): Promise<boolean> {
    if (!supabase || !authManager.isAuthenticated()) {
      return false;
    }

    const user = authManager.getUser();
    if (!user) return false;

    const cleanGame = stripEphemeralGameState(game);

    try {
      // 1. Guardar siempre en vtt.games ('default') para la pantalla de la tele y observadores (sin campos efímeros)
      const { error } = await supabase.from('games').upsert(
        {
          id: 'default',
          user_id: user.id,
          name: cleanGame.name || 'Aventura Principal',
          state: cleanGame,
          updated_at: new Date().toISOString()
        },
        { onConflict: 'id' }
      );

      if (error) {
        console.warn('[cloudGameSync] Error al guardar partida en vtt.games:', error);
      }

      // 2. Actualizar vtt.saved_games SOLO si game.cloudSavedId viene en la propia partida (sin fallback a localStorage)
      const targetCloudId = game.cloudSavedId;
      if (targetCloudId) {
        const isExplicit = Boolean(options?.explicit);
        const newEntityCount = Array.isArray(game.entities) ? game.entities.length : 0;

        // Seguro anti-vaciado: un autoguardado nunca puede dejar con 0 entidades una fila que tenía > 0
        if (!isExplicit && newEntityCount === 0) {
          const { data: existingRow, error: checkError } = await supabase
            .from('saved_games')
            .select('data')
            .eq('id', targetCloudId)
            .maybeSingle();

          if (checkError) {
            console.warn(
              `[cloudGameSync] Seguro anti-vaciado: no se pudo comprobar la fila ${targetCloudId} en saved_games; se cancela el autoguardado vacío.`,
              checkError
            );
            this.markAsSaved(game);
            return !error;
          }

          const existingCount = Array.isArray(existingRow?.data?.entities)
            ? existingRow.data.entities.length
            : 0;

          if (existingCount > 0) {
            console.warn(
              `[cloudGameSync] Seguro anti-vaciado: bloqueado autoguardado con 0 entidades sobre "${targetCloudId}" (actualmente tiene ${existingCount} entidades).`
            );
            this.markAsSaved(game);
            return !error;
          }
        }

        const { error: savedError } = await supabase
          .from('saved_games')
          .update({
            name: cleanGame.name || cleanGame.cloudSavedName || 'Aventura',
            data: {
              ...cleanGame,
              cloudSavedId: targetCloudId,
              cloudSavedName: cleanGame.name || cleanGame.cloudSavedName
            },
            updated_at: new Date().toISOString()
          })
          .eq('id', targetCloudId);

        if (savedError) {
          console.warn('[cloudGameSync] Error al actualizar fila en vtt.saved_games:', savedError);
        }
      }

      this.markAsSaved(game);
      return !error;
    } catch (err) {
      console.warn('[cloudGameSync] Excepción al guardar partida en la nube:', err);
      return false;
    }
  }

  /**
   * Cancela cualquier temporizador o autoguardado pendiente en memoria
   * para evitar carreras de escritura al cerrar o cambiar de partida.
   */
  public cancelPendingAutoSave(): void {
    if (this.saveDebounceTimer) {
      clearTimeout(this.saveDebounceTimer);
      this.saveDebounceTimer = null;
    }
    this.pendingGameToSave = null;
  }

  /**
   * Realiza un guardado final inmediato de la partida activa actual antes de cambiar o cerrar tablero,
   * cancelando cualquier temporizador pendiente.
   */
  public async flushAndFinalizeActiveCloudGame(): Promise<void> {
    const pending = this.pendingGameToSave;
    this.cancelPendingAutoSave();

    const gameToSave = pending || useGameStore.getState().game;
    if (gameToSave) {
      try {
        await saveAutoSaveToDb(gameToSave);
      } catch (err) {
        console.warn('[cloudGameSync] Error en guardado final Dexie:', err);
      }
      await this.saveGameToCloud(gameToSave);
    }
  }

  /**
   * Cierra el tablero dejando una partida nueva y vacía en Atardecer,
   * sin tocar la biblioteca ni las partidas guardadas.
   */
  public async closeBoard(): Promise<void> {
    // 1. Cancelar autoguardados pendientes
    this.cancelPendingAutoSave();

    // 2. Desvincular partida activa de la nube
    setStoredActiveCloudGameId(null);

    // 3. Resetear juego en memoria (partida limpia en Atardecer, sin metadatos de nube)
    useGameStore.getState().resetGame();
    const cleanGame = detachCloudMetadata(useGameStore.getState().game);
    useGameStore.getState().setGame(cleanGame);

    // 4. Guardar inmediatamente en Dexie y en vtt.games ('default') para la tele
    try {
      await saveAutoSaveToDb(cleanGame);
    } catch (err) {
      console.warn('[cloudGameSync] Error al guardar cleanGame en Dexie:', err);
    }
    await this.saveImmediate(cleanGame);
  }

  /**
   * Programa un autoguardado (Dexie local y nube) con debounce de 1.5s (1–2 s).
   */
  public scheduleAutoSave(game: GameState): void {
    this.pendingGameToSave = game;
    if (this.saveDebounceTimer) {
      clearTimeout(this.saveDebounceTimer);
    }
    this.saveDebounceTimer = setTimeout(async () => {
      this.saveDebounceTimer = null;
      if (this.pendingGameToSave) {
        try {
          await saveAutoSaveToDb(this.pendingGameToSave);
        } catch (err) {
          console.warn('[cloudGameSync] Error en autoguardado Dexie:', err);
        }
        this.saveGameToCloud(this.pendingGameToSave);
      }
    }, 1500);
  }

  /**
   * Fuerza el autoguardado pendiente de inmediato (al soltar o al sincronizar).
   */
  public async flushAutoSave(): Promise<void> {
    if (this.saveDebounceTimer) {
      clearTimeout(this.saveDebounceTimer);
      this.saveDebounceTimer = null;
    }
    if (this.pendingGameToSave) {
      try {
        await saveAutoSaveToDb(this.pendingGameToSave);
      } catch (err) {
        console.warn('[cloudGameSync] Error en flush autoguardado Dexie:', err);
      }
      await this.saveGameToCloud(this.pendingGameToSave);
    }
  }

  /**
   * Guarda inmediatamente sin debounce (útil en beforeunload, pagehide o al importar archivo).
   */
  public async saveImmediate(game: GameState, options?: SaveGameCloudOptions): Promise<boolean> {
    if (this.saveDebounceTimer) {
      clearTimeout(this.saveDebounceTimer);
      this.saveDebounceTimer = null;
    }
    return this.saveGameToCloud(game, options);
  }

  /**
   * Descarga la partida de la nube si existe.
   */
  public async loadGameFromCloud(): Promise<{ game: GameState; updatedAt: number } | null> {
    if (!supabase || !authManager.isAuthenticated()) {
      return null;
    }

    try {
      const { data, error } = await supabase
        .from('games')
        .select('*')
        .eq('id', 'default')
        .maybeSingle();

      if (error || !data || !data.state) {
        return null;
      }

      const updatedAt = data.updated_at ? new Date(data.updated_at).getTime() : 0;
      return {
        game: stripEphemeralGameState(data.state as GameState),
        updatedAt
      };
    } catch (err) {
      console.warn('[cloudGameSync] Error al cargar partida de la nube:', err);
      return null;
    }
  }

  private startupSyncPromise: Promise<void> | null = null;

  /**
   * Sincronización al arrancar o al iniciar sesión:
   * La fila vtt.games ('default') queda solo para tele y observadores; el máster nunca restaura desde 'default'
   * ni asigna storedCloudId.
   * - Si el autoguardado local tiene cloudSavedId, lee esa fila de saved_games y se queda con la más reciente.
   * - Si no tiene cloudSavedId, usa el autoguardado local tal cual.
   * - Si no hay nada, deja el tablero vacío sin escribir nada en la nube.
   */
  public async syncOnStartupOrLogin(): Promise<void> {
    if (!supabase || !authManager.isAuthenticated()) {
      return;
    }

    if (this.startupSyncPromise) {
      return this.startupSyncPromise;
    }

    this.startupSyncPromise = (async () => {
      try {
        const localAuto = await loadAutoSaveFromDb();

        if (!localAuto) {
          this.markAsSaved(useGameStore.getState().game);
          return;
        }

        if (localAuto.cloudSavedId) {
          const cloudId = localAuto.cloudSavedId;
          const { data: row, error } = await supabase
            .from('saved_games')
            .select('id, name, owner, data, updated_at')
            .eq('id', cloudId)
            .maybeSingle();

          const localUpdatedAt = localAuto.updatedAt || 0;

          if (!error && row && row.data) {
            const rowUpdatedAt = row.updated_at ? new Date(row.updated_at).getTime() : 0;
            const dataUpdatedAt = typeof row.data.updatedAt === 'number' ? row.data.updatedAt : 0;
            const cloudUpdatedAt = Math.max(rowUpdatedAt, dataUpdatedAt);

            if (cloudUpdatedAt > localUpdatedAt) {
              console.log('[cloudGameSync] Restaurando versión más reciente desde saved_games...');
              const restoredGame = stripEphemeralGameState(normalizeGameState(row.data));
              restoredGame.cloudSavedId = row.id;
              restoredGame.cloudSavedName = row.name;
              restoredGame.cloudSavedOwner = row.owner;
              restoredGame.updatedAt = cloudUpdatedAt;

              setStoredActiveCloudGameId(restoredGame.cloudSavedId ?? null);
              useGameStore.getState().setGame(restoredGame);
              await saveAutoSaveToDb(restoredGame);
              this.markAsSaved(restoredGame);

              const { cloudSync } = await import('../sync/cloudSync');
              await cloudSync.ensureGameAssets(restoredGame);
              return;
            }

            // La versión local es igual o más reciente que saved_games
            setStoredActiveCloudGameId(cloudId);
            useGameStore.getState().setGame(localAuto);
            if (localUpdatedAt > cloudUpdatedAt) {
              console.log('[cloudGameSync] Subiendo versión local más reciente a saved_games...');
              await this.saveGameToCloud(localAuto);
            } else {
              this.markAsSaved(localAuto);
            }
            return;
          }

          // No se encontró fila en saved_games o hubo error al consultar: mantener local sin machacar nube
          setStoredActiveCloudGameId(cloudId);
          useGameStore.getState().setGame(localAuto);
          this.markAsSaved(localAuto);
          return;
        }

        // Autoguardado local sin cloudSavedId: usar tal cual sin escribir en la nube
        useGameStore.getState().setGame(localAuto);
        this.markAsSaved(localAuto);
      } catch (err) {
        console.warn('[cloudGameSync] Error en syncOnStartupOrLogin:', err);
      } finally {
        this.startupSyncPromise = null;
      }
    })();

    return this.startupSyncPromise;
  }

  /**
   * Espera a que termine la sincronización de arranque si está en curso
   */
  public async waitForStartupSync(): Promise<void> {
    if (this.startupSyncPromise) {
      await this.startupSyncPromise;
    }
  }

  /**
   * Borra la partida de la nube y los mapas asociados (tabla vtt.games y vtt.library_assets tipo 'map').
   */
  public async clearCloudAdventure(): Promise<void> {
    if (!supabase || !authManager.isAuthenticated()) {
      return;
    }

    try {
      // 1. Borrar fila de la partida en vtt.games
      await supabase.from('games').delete().eq('id', 'default');

      // 2. Obtener mapas de la biblioteca para borrar sus archivos en el bucket vtt-assets
      const { data: mapAssets } = await supabase
        .from('library_assets')
        .select('id, storage_path')
        .eq('type', 'map');

      if (mapAssets && mapAssets.length > 0) {
        const paths = mapAssets.map((m) => m.storage_path).filter((p): p is string => Boolean(p));
        await supabase.from('library_assets').delete().eq('type', 'map');
        if (paths.length > 0) {
          const { cloudSync } = await import('../sync/cloudSync');
          await cloudSync.removeStoragePathsIfUnused(paths);
        }
      }
    } catch (err) {
      console.warn('[cloudGameSync] Error al borrar aventura de la nube:', err);
    }
  }
}

export const cloudGameSync = new CloudGameSync();
