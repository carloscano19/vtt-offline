import { getAsset, saveAsset } from '../../db/dexie';
import { onlineRoomManager } from '../online/onlineRoomManager';
import { BUILTIN_SFX_BY_ID } from './sfxCatalog';

export const SFX_VOLUME_STORAGE_KEY = 'vtt_sfx_volume_v1';
export const SFX_RECENTS_STORAGE_KEY = 'vtt_sfx_recents_v1';
export const DEFAULT_SFX_VOLUME = 0.75;
export const MAX_RECENT_SFX = 5;

export interface SfxPlayPayload {
  soundId: string;
  volume: number;
  /** URL firmada opcional cuando se trata de un sonido propio subido a la nube */
  signedUrl?: string;
  mimeType?: string;
  name?: string;
  playedAt: number;
}

type SfxStateListener = () => void;

export function clampSfxVolume(vol: number): number {
  if (!Number.isFinite(vol)) return DEFAULT_SFX_VOLUME;
  return Math.max(0, Math.min(1, Math.round(vol * 100) / 100));
}

class SfxManager {
  private volume: number = DEFAULT_SFX_VOLUME;
  private recentIds: string[] = [];
  private listeners = new Set<SfxStateListener>();

  constructor() {
    this.volume = this.loadVolume();
    this.recentIds = this.loadRecents();
  }

  private loadVolume(): number {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(SFX_VOLUME_STORAGE_KEY);
        if (raw !== null && raw !== '') {
          return clampSfxVolume(Number(raw));
        }
      }
    } catch {
      // localStorage no disponible
    }
    return DEFAULT_SFX_VOLUME;
  }

  private loadRecents(): string[] {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(SFX_RECENTS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            return parsed.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, MAX_RECENT_SFX);
          }
        }
      }
    } catch {
      // ignore
    }
    return [];
  }

  private notify() {
    this.listeners.forEach((cb) => cb());
  }

  public subscribe(listener: SfxStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getVolume(): number {
    return this.volume;
  }

  public setVolume(vol: number): void {
    const next = clampSfxVolume(vol);
    this.volume = next;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SFX_VOLUME_STORAGE_KEY, String(next));
      }
    } catch {
      // ignore
    }
    this.notify();
  }

  public getRecentIds(): string[] {
    return [...this.recentIds];
  }

  public recordRecent(soundId: string): string[] {
    if (!soundId) return this.getRecentIds();
    const next = [soundId, ...this.recentIds.filter((id) => id !== soundId)].slice(0, MAX_RECENT_SFX);
    this.recentIds = next;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SFX_RECENTS_STORAGE_KEY, JSON.stringify(next));
      }
    } catch {
      // ignore
    }
    this.notify();
    return [...next];
  }

  /**
   * Reproduce un efecto de sonido localmente en este navegador.
   * - Si es un sonido incluido (`builtin:*`), lo carga desde `/sfx/...`.
   * - Si es un sonido propio, lo busca en Dexie y, si falta (jugador remoto), usa la URL firmada y lo cachea.
   */
  public async playLocal(
    soundId: string,
    options?: { volume?: number; signedUrl?: string; mimeType?: string; name?: string }
  ): Promise<boolean> {
    if (typeof Audio === 'undefined') return false;
    const effectiveVolume = clampSfxVolume(options?.volume ?? this.volume);
    if (effectiveVolume <= 0) return true;

    const builtin = BUILTIN_SFX_BY_ID[soundId];
    if (builtin?.url) {
      return this.playAudioUrl(builtin.url, effectiveVolume, false);
    }

    // Sonido propio: intentar primero desde Dexie
    try {
      const localAsset = await getAsset(soundId);
      if (localAsset?.blob && localAsset.blob.size > 0) {
        const objUrl = URL.createObjectURL(localAsset.blob);
        return this.playAudioUrl(objUrl, effectiveVolume, true);
      }
    } catch {
      // continuar hacia URL firmada
    }

    // Fallback remoto: descargar desde URL firmada, cachear en Dexie y reproducir
    if (options?.signedUrl) {
      try {
        const res = await fetch(options.signedUrl);
        if (res.ok) {
          const blob = await res.blob();
          if (blob.size > 0) {
            saveAsset({
              id: soundId,
              name: options.name || soundId,
              type: 'audio',
              mimeType: options.mimeType || blob.type || 'audio/mpeg',
              blob,
              createdAt: Date.now()
            }).catch(() => {});
            const objUrl = URL.createObjectURL(blob);
            return this.playAudioUrl(objUrl, effectiveVolume, true);
          }
        }
      } catch {
        // último recurso: reproducir directamente la URL firmada
      }
      return this.playAudioUrl(options.signedUrl, effectiveVolume, false);
    }

    return false;
  }

  private playAudioUrl(url: string, volume: number, revokeAfter: boolean): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      try {
        const audio = new Audio(url);
        audio.volume = clampSfxVolume(volume);
        const cleanup = () => {
          if (revokeAfter) {
            try {
              URL.revokeObjectURL(url);
            } catch {
              // ignore
            }
          }
        };
        audio.addEventListener('ended', cleanup, { once: true });
        audio.addEventListener('error', cleanup, { once: true });
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .then(() => resolve(true))
            .catch(() => {
              cleanup();
              resolve(false);
            });
        } else {
          resolve(true);
        }
      } catch {
        if (revokeAfter) {
          try {
            URL.revokeObjectURL(url);
          } catch {
            // ignore
          }
        }
        resolve(false);
      }
    });
  }

  /**
   * Dispara un efecto de sonido desde el máster:
   * - Lo guarda en "Recientes" (últimos 5).
   * - Suena localmente en el máster.
   * - Si hay sala online abierta, lo envía SOLO a los jugadores remotos mediante un evento efímero `SFX_PLAY`.
   * - NUNCA lo envía por `syncChannel` (la TV comparte altavoces con el máster) ni modifica `GameState`.
   */
  public async playAsMaster(soundId: string, volumeOverride?: number): Promise<void> {
    if (!soundId) return;
    const vol = clampSfxVolume(volumeOverride ?? this.volume);
    this.recordRecent(soundId);

    const localPlay = this.playLocal(soundId, { volume: vol });
    const remoteBroadcast = onlineRoomManager.isRoomActive()
      ? onlineRoomManager.broadcastSfxPlay(soundId, vol)
      : Promise.resolve();

    await Promise.allSettled([localPlay, remoteBroadcast]);
  }

  /**
   * Reproduce un efecto recibido por un jugador remoto desde el evento efímero `SFX_PLAY`.
   */
  public async playFromRemoteEvent(payload: SfxPlayPayload): Promise<boolean> {
    if (!payload || !payload.soundId) return false;
    return this.playLocal(payload.soundId, {
      volume: clampSfxVolume(payload.volume),
      signedUrl: payload.signedUrl,
      mimeType: payload.mimeType,
      name: payload.name
    });
  }
}

export const sfxManager = new SfxManager();
