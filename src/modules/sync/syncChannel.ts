import { GameState, RulerState, CameraState } from '../../types/game';
import { DiceRollResult } from '../../types/dice';
import type { AttackAnimationEvent } from '../combat/attackAnimations';
import type { SnowballEvent } from '../effects/snowballEffect';
import type { EffectAttackEvent } from '../effects/effectAttackEvents';
import { onlineRoomManager } from '../online/onlineRoomManager';
import { buildPartyStatusSummary } from '../combat/partyStatus';

export type SyncMessage =
  | { type: 'STATE_SYNC'; state: GameState; appVersion?: string; appBuildTime?: number }
  | { type: 'ENTITY_POS_SYNC'; id: string; x: number; y: number }
  | { type: 'ENTITIES_POS_SYNC'; positions: Array<{ id: string; x: number; y: number }> }
  | { type: 'RULER_SYNC'; ruler: RulerState }
  | { type: 'CAMERA_SYNC'; camera: CameraState }
  | { type: 'PLAYER_CAMERA_CHANGED'; camera: CameraState }
  | { type: 'VIEWPORT_SYNC'; width: number; height: number; appVersion?: string; appBuildTime?: number }
  | { type: 'PLAYER_VERSION_REPORT'; appVersion: string; appBuildTime: number }
  | { type: 'REQUEST_CURRENT_STATE' }
  | { type: 'ASSET_DOWNLOADED'; assetId: string }
  | { type: 'APP_RELOAD_REQUEST'; version?: string }
  | { type: 'DICE_ROLL_SYNC'; roll: DiceRollResult }
  | { type: 'ATTACK_ANIMATION'; event: AttackAnimationEvent }
  | { type: 'SNOWBALL_ROLL'; event: SnowballEvent }
  | { type: 'EFFECT_ATTACK'; event: EffectAttackEvent }
  | { type: 'TURN_ENDED_NOTICE'; message: string }
  | {
      type: 'TV_PERF_REPORT';
      currentFps: number;
      avgFps: number;
      timestamp: number;
      throttled?: boolean;
      longFrames?: Array<{ timestamp: number; durationMs: number; cause: string; source: 'master' | 'tv' }>;
    }
  | { type: 'MASTER_HELLO'; id: string }
  | { type: 'MASTER_PRESENT'; id: string }
  | { type: 'MASTER_TAKEOVER'; id: string }
  | { type: 'MASTER_CLOSED'; id: string };

const CHANNEL_NAME = 'vtt_offline_sync_channel';

/**
 * Filtra el estado antes de enviarlo a la pantalla de jugadores (TV):
 * - Si la vista ampliada (spotlight) solo está abierta en el máster, no se envía a la TV.
 * - Elimina `entity.dtp` de todas las entidades (estadísticas DTP son exclusivas del máster).
 * - Genera un resumen `partyStatus` exclusivamente con PV/PP de los PJ visibles (si la opción está activa).
 * - Filtra animaciones de muerte de tokens ocultos.
 */
export function filterStateForPlayers(state: GameState): GameState {
  const partyStatus = buildPartyStatusSummary(state);
  const sanitizedEntities = (state.entities || []).map((ent) => {
    if (!('dtp' in ent)) return ent;
    const { dtp: _dtp, ...rest } = ent;
    return rest;
  });

  return {
    ...state,
    entities: sanitizedEntities,
    partyStatus,
    spotlight: state.spotlight?.showOnPlayers ? { ...state.spotlight } : null,
    deathAnimations: Array.isArray(state.deathAnimations)
      ? state.deathAnimations.filter((ev) => ev.visibleToPlayers !== false)
      : []
  };
}

class SyncManager {
  private channel: BroadcastChannel | null = null;
  private stateListeners: Set<(state: GameState) => void> = new Set();
  private entityPosListeners: Set<(pos: { id: string; x: number; y: number }) => void> = new Set();
  private entitiesPosListeners: Set<(positions: Array<{ id: string; x: number; y: number }>) => void> = new Set();
  private rulerListeners: Set<(ruler: RulerState) => void> = new Set();
  private cameraListeners: Set<(camera: CameraState) => void> = new Set();
  private playerCameraChangedListeners: Set<(camera: CameraState) => void> = new Set();
  private viewportListeners: Set<(vp: { width: number; height: number }) => void> = new Set();
  private requestStateListeners: Set<() => void> = new Set();
  private assetDownloadedListeners: Set<(assetId: string) => void> = new Set();
  private appReloadListeners: Set<() => void> = new Set();
  private playerVersionListeners: Set<(info: { appVersion: string; appBuildTime: number }) => void> = new Set();
  private diceRollListeners: Set<(roll: DiceRollResult) => void> = new Set();
  private attackAnimationListeners: Set<(event: AttackAnimationEvent) => void> = new Set();
  private snowballListeners: Set<(event: SnowballEvent) => void> = new Set();
  private effectAttackListeners: Set<(event: EffectAttackEvent) => void> = new Set();
  private turnEndedNoticeListeners: Set<(message: string) => void> = new Set();
  private tvPerfListeners: Set<
    (report: {
      currentFps: number;
      avgFps: number;
      timestamp: number;
      throttled?: boolean;
      longFrames?: Array<{ timestamp: number; durationMs: number; cause: string; source: 'master' | 'tv' }>;
    }) => void
  > = new Set();
  private isDraggingActive = false;

  // Control de pestaña máster única
  private readonly tabId = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  private isMasterWindow = false;
  private canEmit = true; // Por defecto true para pantallas de jugadores (viewport, requests)
  private hasConflictState = false;
  private conflictListeners: Set<(conflict: boolean) => void> = new Set();
  private controlListeners: Set<(hasControl: boolean) => void> = new Set();
  private electionTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(CHANNEL_NAME);
      this.channel.onmessage = (event: MessageEvent<SyncMessage>) => {
        const msg = event.data;
        if (!msg || !msg.type) return;

        switch (msg.type) {
          case 'MASTER_HELLO':
            // Si otra pestaña máster acaba de arrancar y yo tengo el control, respondo que estoy activo
            if (this.isMasterWindow && this.canEmit && msg.id !== this.tabId) {
              this.post({ type: 'MASTER_PRESENT', id: this.tabId });
            }
            break;

          case 'MASTER_PRESENT':
            // Recibido por la nueva pestaña: ya hay otro máster activo
            if (this.isMasterWindow && msg.id !== this.tabId) {
              if (this.electionTimer) {
                clearTimeout(this.electionTimer);
                this.electionTimer = null;
              }
              this.canEmit = false;
              this.setConflict(true);
              this.notifyControl(false);
            }
            break;

          case 'MASTER_TAKEOVER':
            // Otra pestaña ha tomado el control expresamente
            if (this.isMasterWindow && msg.id !== this.tabId) {
              this.canEmit = false;
              this.setConflict(true);
              this.notifyControl(false);
            }
            break;

          case 'MASTER_CLOSED':
            // La pestaña activa se cerró. Mantenemos el aviso sin tomar el control automáticamente;
            // el usuario tomará el control explícitamente pulsando "Usar esta".
            break;

          case 'STATE_SYNC':
            this.stateListeners.forEach((listener) => listener(msg.state));
            break;
          case 'ENTITY_POS_SYNC':
            this.entityPosListeners.forEach((listener) => listener({ id: msg.id, x: msg.x, y: msg.y }));
            break;
          case 'ENTITIES_POS_SYNC':
            this.entitiesPosListeners.forEach((listener) => listener(msg.positions));
            break;
          case 'RULER_SYNC':
            this.rulerListeners.forEach((listener) => listener(msg.ruler));
            break;
          case 'CAMERA_SYNC':
            this.cameraListeners.forEach((listener) => listener(msg.camera));
            break;
          case 'PLAYER_CAMERA_CHANGED':
            this.playerCameraChangedListeners.forEach((listener) => listener(msg.camera));
            break;
          case 'VIEWPORT_SYNC':
            this.viewportListeners.forEach((listener) => listener({ width: msg.width, height: msg.height }));
            if (typeof msg.appBuildTime === 'number' && msg.appVersion) {
              const info = { appVersion: msg.appVersion, appBuildTime: msg.appBuildTime };
              this.playerVersionListeners.forEach((listener) => listener(info));
            }
            break;
          case 'PLAYER_VERSION_REPORT':
            this.playerVersionListeners.forEach((listener) => listener({ appVersion: msg.appVersion, appBuildTime: msg.appBuildTime }));
            break;
          case 'REQUEST_CURRENT_STATE':
            this.requestStateListeners.forEach((listener) => listener());
            break;
          case 'ASSET_DOWNLOADED':
            this.assetDownloadedListeners.forEach((listener) => listener(msg.assetId));
            break;
          case 'APP_RELOAD_REQUEST':
            this.appReloadListeners.forEach((listener) => listener());
            break;
          case 'DICE_ROLL_SYNC':
            this.diceRollListeners.forEach((listener) => listener(msg.roll));
            break;
          case 'ATTACK_ANIMATION':
            if (msg.event) {
              this.attackAnimationListeners.forEach((listener) => listener(msg.event));
            }
            break;
          case 'SNOWBALL_ROLL':
            if (msg.event) {
              this.snowballListeners.forEach((listener) => listener(msg.event));
            }
            break;
          case 'EFFECT_ATTACK':
            if (msg.event) {
              this.effectAttackListeners.forEach((listener) => listener(msg.event));
            }
            break;
          case 'TURN_ENDED_NOTICE':
            this.turnEndedNoticeListeners.forEach((listener) => listener(msg.message));
            break;
          case 'TV_PERF_REPORT':
            this.tvPerfListeners.forEach((listener) =>
              listener({
                currentFps: msg.currentFps,
                avgFps: msg.avgFps,
                timestamp: msg.timestamp,
                throttled: msg.throttled,
                longFrames: msg.longFrames
              })
            );
            break;
        }
      };

      if (typeof window !== 'undefined') {
        window.addEventListener('beforeunload', () => {
          if (this.isMasterWindow && this.canEmit) {
            this.post({ type: 'MASTER_CLOSED', id: this.tabId });
          }
        });
      }
    }
  }

  private post(msg: SyncMessage) {
    try {
      this.channel?.postMessage(msg);
    } catch (err) {
      console.error('[SyncManager] Error al enviar mensaje:', err);
    }
  }

  private setConflict(conflict: boolean) {
    if (this.hasConflictState === conflict) return;
    this.hasConflictState = conflict;
    this.conflictListeners.forEach((l) => l(conflict));
  }

  private notifyControl(hasControl: boolean) {
    this.controlListeners.forEach((l) => l(hasControl));
  }

  /**
   * Arranca la detección de máster único al inicializar MasterApp.
   * Anuncia su presencia y espera una respuesta breve antes de tomar el control.
   */
  public startMasterElection(): void {
    this.isMasterWindow = true;
    if (!this.channel) {
      this.canEmit = true;
      this.setConflict(false);
      this.notifyControl(true);
      return;
    }

    // Inicialmente no emite hasta confirmar que no hay conflicto
    this.canEmit = false;
    this.setConflict(false);
    this.notifyControl(false);

    this.post({ type: 'MASTER_HELLO', id: this.tabId });

    // Si nadie responde en 300 ms, somos la única pestaña activa y tomamos el control
    this.electionTimer = setTimeout(() => {
      this.electionTimer = null;
      this.canEmit = true;
      this.setConflict(false);
      this.notifyControl(true);
    }, 300);
  }

  /**
   * Fuerza la toma de control de esta pestaña sobre las demás.
   */
  public takeControl(): void {
    if (this.electionTimer) {
      clearTimeout(this.electionTimer);
      this.electionTimer = null;
    }
    this.canEmit = true;
    this.setConflict(false);
    this.post({ type: 'MASTER_TAKEOVER', id: this.tabId });
    this.notifyControl(true);
  }

  public hasControl(): boolean {
    return this.canEmit;
  }

  public hasConflict(): boolean {
    return this.hasConflictState;
  }

  public onConflict(callback: (conflict: boolean) => void): () => void {
    this.conflictListeners.add(callback);
    return () => this.conflictListeners.delete(callback);
  }

  public onControl(callback: (hasControl: boolean) => void): () => void {
    this.controlListeners.add(callback);
    return () => this.controlListeners.delete(callback);
  }

  public setDraggingActive(active: boolean) {
    this.isDraggingActive = active;
  }

  public isDragging(): boolean {
    return this.isDraggingActive;
  }

  public sendState(state: GameState, force = false) {
    if (!this.canEmit) return;
    // Durante el arrastre, no enviar STATE_SYNC completo para no saturar la tele ni forzar re-cálculos pesados
    if (this.isDraggingActive && !force) return;

    if (this.channel) {
      try {
        const version = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : undefined;
        const buildTime = typeof __APP_BUILD_TIME__ !== 'undefined' ? Number(__APP_BUILD_TIME__) : undefined;
        const playerState = filterStateForPlayers(state);
        this.channel.postMessage({
          type: 'STATE_SYNC',
          state: {
            ...playerState,
            appVersion: playerState.appVersion || version,
            appBuildTime: playerState.appBuildTime || buildTime
          },
          appVersion: version,
          appBuildTime: buildTime
        });
      } catch (err) {
        console.error('[SyncManager] Error al enviar STATE_SYNC:', err);
      }
    }

    if (onlineRoomManager.isRoomActive()) {
      onlineRoomManager.broadcastState(state, force);
    }
  }

  public sendEntityPos(id: string, x: number, y: number) {
    if (!this.canEmit) return;
    if (this.channel) {
      try {
        this.channel.postMessage({ type: 'ENTITY_POS_SYNC', id, x, y });
      } catch (err) {
        console.error('[SyncManager] Error al enviar ENTITY_POS_SYNC:', err);
      }
    }

    if (onlineRoomManager.isRoomActive()) {
      onlineRoomManager.broadcastEntityPos(id, x, y);
    }
  }

  public onEntityPos(callback: (pos: { id: string; x: number; y: number }) => void): () => void {
    this.entityPosListeners.add(callback);
    return () => this.entityPosListeners.delete(callback);
  }

  public sendEntitiesPos(positions: Array<{ id: string; x: number; y: number }>) {
    if (!this.canEmit || positions.length === 0) return;
    if (this.channel) {
      try {
        this.channel.postMessage({ type: 'ENTITIES_POS_SYNC', positions });
      } catch (err) {
        console.error('[SyncManager] Error al enviar ENTITIES_POS_SYNC:', err);
      }
    }

    if (onlineRoomManager.isRoomActive()) {
      for (const pos of positions) {
        onlineRoomManager.broadcastEntityPos(pos.id, pos.x, pos.y);
      }
    }
  }

  public onEntitiesPos(callback: (positions: Array<{ id: string; x: number; y: number }>) => void): () => void {
    this.entitiesPosListeners.add(callback);
    return () => this.entitiesPosListeners.delete(callback);
  }

  public sendRuler(ruler: RulerState) {
    if (!this.canEmit) return;
    if (this.channel) {
      try {
        this.channel.postMessage({ type: 'RULER_SYNC', ruler });
      } catch (err) {
        console.error('[SyncManager] Error al enviar RULER_SYNC:', err);
      }
    }
  }

  public sendCamera(camera: CameraState) {
    if (!this.canEmit) return;
    if (this.channel) {
      try {
        this.channel.postMessage({ type: 'CAMERA_SYNC', camera });
      } catch (err) {
        console.error('[SyncManager] Error al enviar CAMERA_SYNC:', err);
      }
    }
  }

  public requestCurrentState() {
    if (this.channel) {
      try {
        this.channel.postMessage({ type: 'REQUEST_CURRENT_STATE' });
      } catch (err) {
        console.error('[SyncManager] Error al enviar REQUEST_CURRENT_STATE:', err);
      }
    }
  }

  public onState(callback: (state: GameState) => void): () => void {
    this.stateListeners.add(callback);
    return () => this.stateListeners.delete(callback);
  }

  public onRuler(callback: (ruler: RulerState) => void): () => void {
    this.rulerListeners.add(callback);
    return () => this.rulerListeners.delete(callback);
  }

  public onCamera(callback: (camera: CameraState) => void): () => void {
    this.cameraListeners.add(callback);
    return () => this.cameraListeners.delete(callback);
  }

  public sendPlayerCameraChanged(camera: CameraState) {
    if (this.channel) {
      try {
        this.channel.postMessage({ type: 'PLAYER_CAMERA_CHANGED', camera });
      } catch (err) {
        console.error('[SyncManager] Error al enviar PLAYER_CAMERA_CHANGED:', err);
      }
    }
  }

  public onPlayerCameraChanged(callback: (camera: CameraState) => void): () => void {
    this.playerCameraChangedListeners.add(callback);
    return () => this.playerCameraChangedListeners.delete(callback);
  }

  public sendViewport(width: number, height: number, appVersion?: string, appBuildTime?: number) {
    if (this.channel) {
      try {
        const v = appVersion ?? (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : undefined);
        const bt = appBuildTime ?? (typeof __APP_BUILD_TIME__ !== 'undefined' ? Number(__APP_BUILD_TIME__) : undefined);
        this.channel.postMessage({ type: 'VIEWPORT_SYNC', width, height, appVersion: v, appBuildTime: bt });
      } catch (err) {
        console.error('[SyncManager] Error al enviar VIEWPORT_SYNC:', err);
      }
    }
  }

  public sendPlayerVersion(appVersion: string, appBuildTime: number) {
    if (this.channel) {
      try {
        this.channel.postMessage({ type: 'PLAYER_VERSION_REPORT', appVersion, appBuildTime });
      } catch (err) {
        console.error('[SyncManager] Error al enviar PLAYER_VERSION_REPORT:', err);
      }
    }
  }

  public onPlayerVersion(callback: (info: { appVersion: string; appBuildTime: number }) => void): () => void {
    this.playerVersionListeners.add(callback);
    return () => this.playerVersionListeners.delete(callback);
  }

  public onRequestState(callback: () => void): () => void {
    this.requestStateListeners.add(callback);
    return () => this.requestStateListeners.delete(callback);
  }

  public onViewport(callback: (vp: { width: number; height: number }) => void): () => void {
    this.viewportListeners.add(callback);
    return () => this.viewportListeners.delete(callback);
  }

  public sendAssetDownloaded(assetId: string) {
    if (this.channel) {
      try {
        this.channel.postMessage({ type: 'ASSET_DOWNLOADED', assetId });
      } catch (err) {
        console.error('[SyncManager] Error al enviar ASSET_DOWNLOADED:', err);
      }
    }
  }

  public onAssetDownloaded(callback: (assetId: string) => void): () => void {
    this.assetDownloadedListeners.add(callback);
    return () => this.assetDownloadedListeners.delete(callback);
  }

  public sendAppReload(version?: string) {
    if (this.channel) {
      try {
        this.channel.postMessage({ type: 'APP_RELOAD_REQUEST', version });
      } catch (err) {
        console.error('[SyncManager] Error al enviar APP_RELOAD_REQUEST:', err);
      }
    }
  }

  public onAppReload(callback: () => void): () => void {
    this.appReloadListeners.add(callback);
    return () => this.appReloadListeners.delete(callback);
  }

  public sendDiceRoll(roll: DiceRollResult) {
    if (!this.canEmit) return;
    this.post({ type: 'DICE_ROLL_SYNC', roll });
  }

  public onDiceRoll(callback: (roll: DiceRollResult) => void): () => void {
    this.diceRollListeners.add(callback);
    return () => this.diceRollListeners.delete(callback);
  }

  /**
   * Envía un evento efímero `ATTACK_ANIMATION` a la TV (y a los jugadores remotos si hay sala abierta).
   * Nunca se guarda en GameState ni en la partida.
   */
  public sendAttackAnimation(event: AttackAnimationEvent) {
    if (!this.canEmit) return;
    this.post({ type: 'ATTACK_ANIMATION', event });
    if (onlineRoomManager.isRoomActive()) {
      onlineRoomManager.broadcastAttackAnimation(event).catch(() => {});
    }
  }

  public onAttackAnimation(callback: (event: AttackAnimationEvent) => void): () => void {
    this.attackAnimationListeners.add(callback);
    return () => this.attackAnimationListeners.delete(callback);
  }

  /**
   * Envía un evento efímero `SNOWBALL_ROLL` a la TV y a los jugadores remotos.
   * Nunca se guarda en GameState ni en la partida.
   */
  public sendSnowballEvent(event: SnowballEvent) {
    if (!this.canEmit) return;
    this.post({ type: 'SNOWBALL_ROLL', event });
    if (onlineRoomManager.isRoomActive()) {
      onlineRoomManager.broadcastSnowballEvent(event).catch(() => {});
    }
  }

  public onSnowballEvent(callback: (event: SnowballEvent) => void): () => void {
    this.snowballListeners.add(callback);
    return () => this.snowballListeners.delete(callback);
  }

  /**
   * Envía un evento efímero `EFFECT_ATTACK` (Lanzamiento / Cono) a la TV y a los remotos.
   * Nunca se guarda en GameState ni en la partida.
   */
  public sendEffectAttackEvent(event: EffectAttackEvent) {
    if (!this.canEmit) return;
    this.post({ type: 'EFFECT_ATTACK', event });
    if (onlineRoomManager.isRoomActive()) {
      onlineRoomManager.broadcastEffectAttackEvent(event).catch(() => {});
    }
  }

  public onEffectAttackEvent(callback: (event: EffectAttackEvent) => void): () => void {
    this.effectAttackListeners.add(callback);
    return () => this.effectAttackListeners.delete(callback);
  }

  public sendTurnEndedNotice(message: string) {
    if (!this.canEmit) return;
    this.post({ type: 'TURN_ENDED_NOTICE', message });
  }

  public onTurnEndedNotice(callback: (message: string) => void): () => void {
    this.turnEndedNoticeListeners.add(callback);
    return () => this.turnEndedNoticeListeners.delete(callback);
  }

  public sendTvPerfReport(
    currentFps: number,
    avgFps: number,
    throttled?: boolean,
    longFrames?: Array<{ timestamp: number; durationMs: number; cause: string; source: 'master' | 'tv' }>
  ) {
    if (this.channel) {
      try {
        this.channel.postMessage({
          type: 'TV_PERF_REPORT',
          currentFps,
          avgFps,
          throttled: Boolean(throttled),
          longFrames,
          timestamp: Date.now()
        });
      } catch {}
    }
  }

  public onTvPerfReport(
    callback: (report: {
      currentFps: number;
      avgFps: number;
      timestamp: number;
      throttled?: boolean;
      longFrames?: Array<{ timestamp: number; durationMs: number; cause: string; source: 'master' | 'tv' }>;
    }) => void
  ): () => void {
    this.tvPerfListeners.add(callback);
    return () => this.tvPerfListeners.delete(callback);
  }
}

export const syncChannel = new SyncManager();
