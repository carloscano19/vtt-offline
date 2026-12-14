import { supabase, isSupabaseConfigured } from '../supabase/supabaseClient';
import { getAsset } from '../../db/dexie';
import { authManager } from '../auth/authManager';

export type PrivateMessageStatus = 'sent' | 'delivered' | 'read';

export interface PrivateMessage {
  id: string;
  playerKey: string;
  sender: 'master' | 'player';
  senderName: string;
  text: string;
  imageUrl?: string;
  imageName?: string;
  timestamp: number;
  status: PrivateMessageStatus;
}

export interface PlayerSecretRecord {
  playerKey: string;
  playerName: string;
  secret: string;
  createdAt: number;
}

export interface SavedPersonalPlayerSession {
  roomCode: string;
  secret: string;
  playerName?: string;
  tokenName?: string;
  messagesOnly?: boolean;
  savedAt: number;
}

export type PrivateWireEvent =
  | {
      type: 'PM_MASTER_HELLO';
      playerName: string;
      tokenName?: string;
      timestamp: number;
    }
  | {
      type: 'PM_PLAYER_HELLO';
      playerName?: string;
      timestamp: number;
    }
  | {
      type: 'PM_TEXT';
      id: string;
      sender: 'master' | 'player';
      senderName: string;
      text: string;
      imageUrl?: string;
      imageName?: string;
      timestamp: number;
    }
  | {
      type: 'PM_DELIVERED';
      messageId: string;
      timestamp: number;
    }
  | {
      type: 'PM_READ';
      messageId: string;
      timestamp: number;
    }
  | {
      type: 'PM_REVOKED';
      timestamp: number;
    };

export interface MasterPrivateSnapshot {
  roomCode: string | null;
  connectedPlayerKeys: string[];
  messagesByPlayer: Record<string, PrivateMessage[]>;
  unreadByPlayer: Record<string, number>;
  totalUnread: number;
}

export interface PlayerPrivateSnapshot {
  status: 'disconnected' | 'connecting' | 'connected' | 'revoked';
  roomCode: string | null;
  playerName: string | null;
  tokenName: string | null;
  messages: PrivateMessage[];
  activeAlertMessage: PrivateMessage | null;
}

const MASTER_SECRETS_STORAGE_KEY = 'vtt_master_player_secrets_v1';
const PLAYER_SESSION_STORAGE_KEY = 'vtt_player_personal_session_v1';
const MASTER_ROOM_CODE_STORAGE_KEY = 'vtt_master_persistent_room_code_v1';
const PM_BROADCAST_EVENT = 'vtt_pm';

export function normalizePlayerKey(name: string): string {
  return (name || '').trim().toLowerCase();
}

/**
 * Genera un secreto aleatorio criptográficamente seguro de 32 caracteres URL-safe (192 bits de entropía).
 * Nunca debe viajar por el canal común de la sala.
 */
export function generatePlayerSecret(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const bytes = new Uint8Array(32);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/**
 * Construye el nombre del canal privado exclusivo para un jugador.
 * Solo el máster y el dispositivo con `secret` conocen este identificador.
 */
export function buildPrivateChannelName(roomCode: string, secret: string): string {
  return `vtt_pm_${roomCode}_${secret}`;
}

/**
 * Construye el enlace personal del jugador para QR / compartir:
 * - Solo mensajes (por defecto): `?play=CÓDIGO&p=<secreto>&m=1`
 * - Jugador remoto (con mapa):   `?play=CÓDIGO&p=<secreto>`
 */
export function buildPersonalPlayerUrl(
  origin: string,
  roomCode: string,
  secret: string,
  messagesOnly = true
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const base = `${cleanOrigin}/?play=${encodeURIComponent(roomCode)}&p=${encodeURIComponent(secret)}`;
  return messagesOnly ? `${base}&m=1` : base;
}

export type AppResolvedRoute =
  | { mode: 'master' }
  | { mode: 'tv' }
  | { mode: 'messages_only'; roomCode: string; secret: string }
  | { mode: 'remote_map'; roomCode: string; secret?: string };

/**
 * Resuelve qué aplicación montar según los parámetros de URL y la sesión personal guardada en localStorage.
 * En modo `messages_only` (&m=1 o recordado en el móvil) NO se monta ni PixiJS ni el mapa.
 */
export function resolvePlayerRouteFromUrlAndStorage(
  search: string,
  savedSession: SavedPersonalPlayerSession | null
): AppResolvedRoute {
  const params = new URLSearchParams(search || '');
  const windowType = params.get('window');
  if (windowType === 'players') {
    return { mode: 'tv' };
  }

  const playCode = params.get('play')?.trim() || '';
  const secretParam = params.get('p')?.trim() || '';
  const mParam = params.get('m')?.trim() || '';

  if (playCode) {
    const matchingSaved = savedSession && savedSession.roomCode === playCode ? savedSession : null;
    const effectiveSecret = secretParam || matchingSaved?.secret || '';

    // Si la URL trae &m=1 -> solo mensajes; si trae &p=... sin &m=1 -> jugador remoto con mapa;
    // si solo trae ?play=CÓDIGO sin &p ni &m -> respeta la preferencia recordada si coincide la sala.
    const wantMessagesOnly =
      mParam === '1'
        ? true
        : mParam === '0' || Boolean(secretParam)
        ? false
        : Boolean(matchingSaved?.messagesOnly);

    if (wantMessagesOnly && effectiveSecret) {
      return { mode: 'messages_only', roomCode: playCode, secret: effectiveSecret };
    }
    return {
      mode: 'remote_map',
      roomCode: playCode,
      secret: effectiveSecret || undefined
    };
  }

  // Sin parámetros URL (p.ej. al reabrir la PWA desde la pantalla de inicio del móvil)
  if (savedSession && savedSession.roomCode && savedSession.secret) {
    if (savedSession.messagesOnly) {
      return {
        mode: 'messages_only',
        roomCode: savedSession.roomCode,
        secret: savedSession.secret
      };
    }
    return {
      mode: 'remote_map',
      roomCode: savedSession.roomCode,
      secret: savedSession.secret
    };
  }

  return { mode: 'master' };
}

// ---------------------------------------------------------------------------
// Persistencia LOCAL del código de sala persistente del máster (solo localStorage del máster)
// ---------------------------------------------------------------------------
export function getSavedMasterRoomCode(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const val = localStorage.getItem(MASTER_ROOM_CODE_STORAGE_KEY);
    return val && val.trim().length >= 8 ? val.trim() : null;
  } catch {
    return null;
  }
}

export function saveMasterRoomCode(code: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(MASTER_ROOM_CODE_STORAGE_KEY, code);
  } catch {}
}

// ---------------------------------------------------------------------------
// Persistencia LOCAL de la sesión personal en el móvil del jugador
// ---------------------------------------------------------------------------
export function loadPersonalPlayerSession(): SavedPersonalPlayerSession | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(PLAYER_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedPersonalPlayerSession;
    if (!parsed || typeof parsed.roomCode !== 'string' || typeof parsed.secret !== 'string') {
      return null;
    }
    if (!parsed.roomCode.trim() || !parsed.secret.trim()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function savePersonalPlayerSession(session: SavedPersonalPlayerSession): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(PLAYER_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {}
}

export function clearPersonalPlayerSession(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(PLAYER_SESSION_STORAGE_KEY);
  } catch {}
}

// ---------------------------------------------------------------------------
// Sonido + vibración de aviso de mensaje privado (Web Audio procedural + navigator.vibrate)
// ---------------------------------------------------------------------------
let sharedAlertAudioCtx: AudioContext | null = null;

function getOrCreateAlertAudioCtx(): AudioContext | null {
  try {
    const AudioCtx =
      typeof window !== 'undefined'
        ? (window.AudioContext || (window as any).webkitAudioContext)
        : undefined;
    if (!AudioCtx) return null;
    if (!sharedAlertAudioCtx || sharedAlertAudioCtx.state === 'closed') {
      sharedAlertAudioCtx = new AudioCtx();
    }
    if (sharedAlertAudioCtx.state === 'suspended') {
      sharedAlertAudioCtx.resume().catch(() => {});
    }
    return sharedAlertAudioCtx;
  } catch {
    return null;
  }
}

/**
 * Desbloquea el audio en navegadores móviles (iOS Safari / Android Chrome) tras pulsar "Activar sonido".
 */
export function unlockPrivateMessageAudio(): boolean {
  const ctx = getOrCreateAlertAudioCtx();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    // Breve tono suave de confirmación para que el jugador sepa que el sonido quedó activo
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.07, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.18);
    return true;
  } catch {
    return false;
  }
}

export function playPrivateMessageAlert(options: { vibrate?: boolean; subtle?: boolean } = {}): void {
  const { vibrate = true, subtle = false } = options;

  if (vibrate && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(subtle ? [80] : [180, 80, 180]);
    } catch {}
  }

  try {
    const ctx = getOrCreateAlertAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = subtle ? [587.33, 880] : [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(subtle ? 0.08 : 0.16, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.36);
    });
  } catch {}
}

interface MasterChannelEntry {
  playerKey: string;
  playerName: string;
  tokenName?: string;
  secret: string;
  channelName: string;
  channel: any;
}

class PrivateMessagingManager {
  // Secretos de jugadores (solo en el lado del máster, guardados en localStorage del máster)
  private secretsMap = new Map<string, PlayerSecretRecord>();
  private secretsLoaded = false;

  // Estado del máster (temporal de sesión: NUNCA se persiste en GameState ni en nube)
  private masterRoomCode: string | null = null;
  private masterChannels = new Map<string, MasterChannelEntry>();
  private connectedPlayerKeys = new Set<string>();
  private masterMessages = new Map<string, PrivateMessage[]>();
  private masterUnread = new Map<string, number>();
  private masterListeners = new Set<(snap: MasterPrivateSnapshot) => void>();
  private masterReplyListeners = new Set<(msg: PrivateMessage) => void>();
  private signedPrivateAssets = new Map<string, { url: string; name: string; expiresAt: number }>();

  // Estado del jugador remoto (temporal de sesión)
  private playerChannel: any = null;
  private playerRoomCode: string | null = null;
  private playerSecret: string | null = null;
  private playerStatus: 'disconnected' | 'connecting' | 'connected' | 'revoked' = 'disconnected';
  private playerResolvedName: string | null = null;
  private playerTokenName: string | null = null;
  private playerMessages: PrivateMessage[] = [];
  private playerActiveAlert: PrivateMessage | null = null;
  private playerListeners = new Set<(snap: PlayerPrivateSnapshot) => void>();
  private playerIncomingListeners = new Set<(msg: PrivateMessage) => void>();
  private clientId = `pm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  // -------------------------------------------------------------------------
  // Gestión de secretos por jugador (solo Máster)
  // -------------------------------------------------------------------------
  private ensureSecretsLoaded(): void {
    if (this.secretsLoaded) return;
    this.secretsLoaded = true;
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(MASTER_SECRETS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, PlayerSecretRecord>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, rec] of Object.entries(parsed)) {
          if (rec && typeof rec.secret === 'string' && rec.secret.length >= 16) {
            this.secretsMap.set(normalizePlayerKey(k), {
              playerKey: normalizePlayerKey(k),
              playerName: rec.playerName || k,
              secret: rec.secret,
              createdAt: rec.createdAt || Date.now()
            });
          }
        }
      }
    } catch {}
  }

  private persistSecrets(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const obj: Record<string, PlayerSecretRecord> = {};
      for (const [k, v] of this.secretsMap.entries()) {
        obj[k] = v;
      }
      localStorage.setItem(MASTER_SECRETS_STORAGE_KEY, JSON.stringify(obj));
    } catch {}
  }

  public getPlayerSecret(playerName: string): PlayerSecretRecord | null {
    this.ensureSecretsLoaded();
    const key = normalizePlayerKey(playerName);
    if (!key) return null;
    return this.secretsMap.get(key) || null;
  }

  public getOrCreatePlayerSecret(playerName: string): PlayerSecretRecord {
    this.ensureSecretsLoaded();
    const trimmed = playerName.trim();
    const key = normalizePlayerKey(trimmed);
    const existing = this.secretsMap.get(key);
    if (existing) {
      if (trimmed && existing.playerName !== trimmed) {
        existing.playerName = trimmed;
        this.persistSecrets();
      }
      return existing;
    }
    const created: PlayerSecretRecord = {
      playerKey: key,
      playerName: trimmed || 'Jugador',
      secret: generatePlayerSecret(),
      createdAt: Date.now()
    };
    this.secretsMap.set(key, created);
    this.persistSecrets();
    return created;
  }

  /**
   * Regenera el secreto de un jugador, invalida y cierra el canal privado anterior
   * (avisando al móvil antiguo para que limpie su sesión) y abre el nuevo canal si la sala está activa.
   */
  public async regeneratePlayerSecret(
    playerName: string,
    tokenName?: string
  ): Promise<PlayerSecretRecord> {
    this.ensureSecretsLoaded();
    const trimmed = playerName.trim();
    const key = normalizePlayerKey(trimmed);

    // 1. Cerrar e invalidar el canal anterior si existía
    const oldEntry = this.masterChannels.get(key);
    if (oldEntry) {
      try {
        await oldEntry.channel.send({
          type: 'broadcast',
          event: PM_BROADCAST_EVENT,
          payload: { type: 'PM_REVOKED', timestamp: Date.now() } satisfies PrivateWireEvent
        });
      } catch {}
      try {
        await oldEntry.channel.unsubscribe();
      } catch {}
      this.masterChannels.delete(key);
    }

    this.connectedPlayerKeys.delete(key);

    // 2. Generar nuevo secreto criptográfico
    const fresh: PlayerSecretRecord = {
      playerKey: key,
      playerName: trimmed || oldEntry?.playerName || 'Jugador',
      secret: generatePlayerSecret(),
      createdAt: Date.now()
    };
    this.secretsMap.set(key, fresh);
    this.persistSecrets();

    // 3. Si la sala está abierta, suscribir al nuevo canal inmediatamente
    if (this.masterRoomCode) {
      this.ensureMasterChannel(this.masterRoomCode, fresh, tokenName ?? oldEntry?.tokenName);
    }

    this.emitMasterSnapshot();
    return fresh;
  }

  // -------------------------------------------------------------------------
  // MÁSTER: Suscripción a canales privados por jugador
  // -------------------------------------------------------------------------
  public onMasterUpdate(cb: (snap: MasterPrivateSnapshot) => void): () => void {
    this.masterListeners.add(cb);
    cb(this.getMasterSnapshot());
    return () => this.masterListeners.delete(cb);
  }

  public onMasterIncomingReply(cb: (msg: PrivateMessage) => void): () => void {
    this.masterReplyListeners.add(cb);
    return () => this.masterReplyListeners.delete(cb);
  }

  public getMasterSnapshot(): MasterPrivateSnapshot {
    const messagesByPlayer: Record<string, PrivateMessage[]> = {};
    for (const [k, list] of this.masterMessages.entries()) {
      messagesByPlayer[k] = [...list];
    }
    const unreadByPlayer: Record<string, number> = {};
    let totalUnread = 0;
    for (const [k, count] of this.masterUnread.entries()) {
      if (count > 0) {
        unreadByPlayer[k] = count;
        totalUnread += count;
      }
    }
    return {
      roomCode: this.masterRoomCode,
      connectedPlayerKeys: Array.from(this.connectedPlayerKeys),
      messagesByPlayer,
      unreadByPlayer,
      totalUnread
    };
  }

  private emitMasterSnapshot(): void {
    const snap = this.getMasterSnapshot();
    this.masterListeners.forEach((cb) => cb(snap));
  }

  public isPlayerConnectedPrivately(playerName: string): boolean {
    const key = normalizePlayerKey(playerName);
    return key ? this.connectedPlayerKeys.has(key) : false;
  }

  public syncMasterChannels(
    roomCode: string | null,
    players: Array<{ playerName: string; tokenName?: string }>
  ): void {
    this.ensureSecretsLoaded();

    if (!roomCode) {
      this.closeAllMasterChannels();
      return;
    }

    if (this.masterRoomCode && this.masterRoomCode !== roomCode) {
      this.closeAllMasterChannels();
    }
    this.masterRoomCode = roomCode;

    if (!isSupabaseConfigured() || !supabase) {
      this.emitMasterSnapshot();
      return;
    }

    for (const p of players) {
      const trimmed = (p.playerName || '').trim();
      if (!trimmed) continue;
      const secretRec = this.getOrCreatePlayerSecret(trimmed);
      this.ensureMasterChannel(roomCode, secretRec, p.tokenName);
    }

    this.emitMasterSnapshot();
  }

  private ensureMasterChannel(
    roomCode: string,
    secretRec: PlayerSecretRecord,
    tokenName?: string
  ): MasterChannelEntry | null {
    if (!isSupabaseConfigured() || !supabase) return null;
    const channelName = buildPrivateChannelName(roomCode, secretRec.secret);
    const existing = this.masterChannels.get(secretRec.playerKey);
    if (existing && existing.channelName === channelName) {
      existing.playerName = secretRec.playerName;
      if (tokenName) existing.tokenName = tokenName;
      return existing;
    }

    if (existing) {
      try {
        existing.channel.unsubscribe();
      } catch {}
      this.masterChannels.delete(secretRec.playerKey);
    }

    const channel = supabase.channel(channelName, {
      config: {
        broadcast: { ack: false, self: false },
        presence: { key: `master_${this.clientId}` }
      }
    });

    const entry: MasterChannelEntry = {
      playerKey: secretRec.playerKey,
      playerName: secretRec.playerName,
      tokenName,
      secret: secretRec.secret,
      channelName,
      channel
    };

    channel
      .on('presence', { event: 'sync' }, () => {
        this.refreshMasterChannelPresence(entry);
      })
      .on('broadcast', { event: PM_BROADCAST_EVENT }, (envelope: { payload: PrivateWireEvent }) => {
        if (envelope?.payload) {
          this.handleMasterWireEvent(entry, envelope.payload);
        }
      })
      .subscribe(async (status: string) => {
        if (status === 'SUBSCRIBED') {
          try {
            await channel.track({ role: 'master', joinedAt: Date.now() });
          } catch {}
          this.refreshMasterChannelPresence(entry);
        }
      });

    this.masterChannels.set(secretRec.playerKey, entry);
    return entry;
  }

  private refreshMasterChannelPresence(entry: MasterChannelEntry): void {
    try {
      const state = entry.channel.presenceState?.() || {};
      let hasPlayer = false;
      for (const key of Object.keys(state)) {
        const list = state[key];
        if (Array.isArray(list) && list.some((p: any) => p?.role === 'player')) {
          hasPlayer = true;
          break;
        }
      }
      if (hasPlayer) {
        this.connectedPlayerKeys.add(entry.playerKey);
      } else {
        this.connectedPlayerKeys.delete(entry.playerKey);
      }
      this.emitMasterSnapshot();
    } catch {}
  }

  private handleMasterWireEvent(entry: MasterChannelEntry, evt: PrivateWireEvent): void {
    if (evt.type === 'PM_PLAYER_HELLO') {
      this.connectedPlayerKeys.add(entry.playerKey);
      // Responder al jugador con su nombre/PJ asignado por el canal privado
      entry.channel
        .send({
          type: 'broadcast',
          event: PM_BROADCAST_EVENT,
          payload: {
            type: 'PM_MASTER_HELLO',
            playerName: entry.playerName,
            tokenName: entry.tokenName,
            timestamp: Date.now()
          } satisfies PrivateWireEvent
        })
        .catch(() => {});
      this.emitMasterSnapshot();
      return;
    }

    if (evt.type === 'PM_DELIVERED') {
      const list = this.masterMessages.get(entry.playerKey);
      if (list) {
        const msg = list.find((m) => m.id === evt.messageId);
        if (msg && msg.status === 'sent') {
          msg.status = 'delivered';
          this.emitMasterSnapshot();
        }
      }
      return;
    }

    if (evt.type === 'PM_READ') {
      const list = this.masterMessages.get(entry.playerKey);
      if (list) {
        const msg = list.find((m) => m.id === evt.messageId);
        if (msg) {
          msg.status = 'read';
          this.emitMasterSnapshot();
        }
      }
      return;
    }

    if (evt.type === 'PM_TEXT' && evt.sender === 'player') {
      const list = this.masterMessages.get(entry.playerKey) || [];
      if (list.some((m) => m.id === evt.id)) return;
      const incoming: PrivateMessage = {
        id: evt.id,
        playerKey: entry.playerKey,
        sender: 'player',
        senderName: evt.senderName || entry.playerName,
        text: evt.text,
        imageUrl: evt.imageUrl,
        imageName: evt.imageName,
        timestamp: evt.timestamp || Date.now(),
        status: 'delivered'
      };
      list.push(incoming);
      this.masterMessages.set(entry.playerKey, list);
      this.masterUnread.set(entry.playerKey, (this.masterUnread.get(entry.playerKey) || 0) + 1);
      playPrivateMessageAlert({ vibrate: false, subtle: true });
      this.masterReplyListeners.forEach((cb) => cb(incoming));
      this.emitMasterSnapshot();
    }
  }

  /**
   * Obtiene (o sube si solo está en Dexie) una URL firmada temporal de Supabase Storage
   * para adjuntar una imagen de la Biblioteca en un mensaje privado.
   */
  public async signLibraryAssetForPrivateMessage(
    assetId: string
  ): Promise<{ url: string; name: string } | null> {
    if (!assetId || !isSupabaseConfigured() || !supabase) return null;

    const now = Date.now();
    const cached = this.signedPrivateAssets.get(assetId);
    if (cached && cached.expiresAt > now + 30 * 60 * 1000) {
      return { url: cached.url, name: cached.name };
    }

    // 1. Comprobar si ya existe en library_assets
    let storagePath: string | null = null;
    let assetName = 'Imagen';

    const { data: existing } = await supabase
      .from('library_assets')
      .select('storage_path, name')
      .eq('id', assetId)
      .maybeSingle();

    if (existing?.storage_path) {
      storagePath = existing.storage_path;
      assetName = existing.name || assetName;
    } else {
      // 2. Si solo está en local (Dexie), subirlo al bucket vtt-assets como hace cloudSync
      const localAsset = await getAsset(assetId);
      if (!localAsset || !localAsset.blob) return null;
      assetName = localAsset.name || assetName;
      const fileExt = localAsset.mimeType?.split('/')[1] || 'png';
      const targetPath = `shared/${localAsset.type}/${localAsset.id}.${fileExt}`;

      const { error: uploadErr } = await supabase.storage
        .from('vtt-assets')
        .upload(targetPath, localAsset.blob, {
          contentType: localAsset.mimeType || 'image/png',
          upsert: true
        });
      if (uploadErr) {
        throw new Error(`No se pudo subir la imagen adjunta: ${uploadErr.message}`);
      }

      const user = authManager.getUser();
      if (user) {
        await supabase.from('library_assets').upsert(
          {
            id: localAsset.id,
            user_id: user.id,
            name: localAsset.name,
            type: localAsset.type,
            mime_type: localAsset.mimeType,
            size: Math.max(0, Math.round(localAsset.blob.size || 0)),
            tags: localAsset.tags || [],
            storage_path: targetPath,
            width:
              typeof localAsset.width === 'number' && Number.isFinite(localAsset.width)
                ? Math.round(localAsset.width)
                : null,
            height:
              typeof localAsset.height === 'number' && Number.isFinite(localAsset.height)
                ? Math.round(localAsset.height)
                : null,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'id' }
        );
      }
      storagePath = targetPath;
    }

    if (!storagePath) return null;

    const { data: signedData, error: signError } = await supabase.storage
      .from('vtt-assets')
      .createSignedUrl(storagePath, 12 * 3600);

    if (signError || !signedData?.signedUrl) {
      throw new Error('No se pudo generar la URL firmada de la imagen.');
    }

    this.signedPrivateAssets.set(assetId, {
      url: signedData.signedUrl,
      name: assetName,
      expiresAt: now + 11.5 * 3600 * 1000
    });

    return { url: signedData.signedUrl, name: assetName };
  }

  /**
   * Envía un mensaje privado EXCLUSIVAMENTE por el canal secreto de ese jugador.
   * Nunca pasa por el canal común de la sala ni se guarda en GameState.
   */
  public async sendMasterMessage(
    playerName: string,
    text: string,
    attachment?: { assetId?: string; imageUrl?: string; imageName?: string },
    tokenName?: string
  ): Promise<PrivateMessage> {
    if (!this.masterRoomCode) {
      throw new Error('Abre la Sala Online antes de enviar mensajes privados.');
    }
    const cleanText = text.trim();
    if (!cleanText && !attachment?.assetId && !attachment?.imageUrl) {
      throw new Error('Escribe un mensaje o adjunta una imagen.');
    }

    const secretRec = this.getOrCreatePlayerSecret(playerName);
    const entry = this.ensureMasterChannel(this.masterRoomCode, secretRec, tokenName);
    if (!entry) {
      throw new Error('Supabase Realtime no está disponible.');
    }

    let imageUrl = attachment?.imageUrl;
    let imageName = attachment?.imageName;

    if (!imageUrl && attachment?.assetId) {
      const signed = await this.signLibraryAssetForPrivateMessage(attachment.assetId);
      if (!signed) {
        throw new Error('No se pudo preparar la imagen adjunta desde la Biblioteca.');
      }
      imageUrl = signed.url;
      imageName = attachment.imageName || signed.name;
    }

    const msg: PrivateMessage = {
      id: `pm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      playerKey: entry.playerKey,
      sender: 'master',
      senderName: 'Máster',
      text: cleanText,
      imageUrl,
      imageName,
      timestamp: Date.now(),
      status: 'sent'
    };

    const list = this.masterMessages.get(entry.playerKey) || [];
    list.push(msg);
    this.masterMessages.set(entry.playerKey, list);
    this.emitMasterSnapshot();

    await entry.channel.send({
      type: 'broadcast',
      event: PM_BROADCAST_EVENT,
      payload: {
        type: 'PM_TEXT',
        id: msg.id,
        sender: 'master',
        senderName: 'Máster',
        text: msg.text,
        imageUrl: msg.imageUrl,
        imageName: msg.imageName,
        timestamp: msg.timestamp
      } satisfies PrivateWireEvent
    });

    return msg;
  }

  public markPlayerRepliesRead(playerName: string): void {
    const key = normalizePlayerKey(playerName);
    if (this.masterUnread.get(key)) {
      this.masterUnread.set(key, 0);
      this.emitMasterSnapshot();
    }
  }

  public closeAllMasterChannels(): void {
    for (const entry of this.masterChannels.values()) {
      try {
        entry.channel.unsubscribe();
      } catch {}
    }
    this.masterChannels.clear();
    this.connectedPlayerKeys.clear();
    this.masterRoomCode = null;
    this.emitMasterSnapshot();
  }

  // -------------------------------------------------------------------------
  // JUGADOR REMOTO: Conexión exclusiva a su canal privado
  // -------------------------------------------------------------------------
  public onPlayerUpdate(cb: (snap: PlayerPrivateSnapshot) => void): () => void {
    this.playerListeners.add(cb);
    cb(this.getPlayerSnapshot());
    return () => this.playerListeners.delete(cb);
  }

  public onPlayerIncomingMessage(cb: (msg: PrivateMessage) => void): () => void {
    this.playerIncomingListeners.add(cb);
    return () => this.playerIncomingListeners.delete(cb);
  }

  public getPlayerSnapshot(): PlayerPrivateSnapshot {
    return {
      status: this.playerStatus,
      roomCode: this.playerRoomCode,
      playerName: this.playerResolvedName,
      tokenName: this.playerTokenName,
      messages: [...this.playerMessages],
      activeAlertMessage: this.playerActiveAlert
    };
  }

  private emitPlayerSnapshot(): void {
    const snap = this.getPlayerSnapshot();
    this.playerListeners.forEach((cb) => cb(snap));
  }

  public async connectPlayerPrivateChannel(
    roomCode: string,
    secret: string,
    fallbackPlayerName?: string
  ): Promise<void> {
    if (!roomCode || !secret || !isSupabaseConfigured() || !supabase) return;

    const channelName = buildPrivateChannelName(roomCode, secret);
    if (
      this.playerChannel &&
      this.playerRoomCode === roomCode &&
      this.playerSecret === secret &&
      this.playerStatus !== 'revoked'
    ) {
      return;
    }

    await this.disconnectPlayerPrivateChannel();

    this.playerRoomCode = roomCode;
    this.playerSecret = secret;
    this.playerStatus = 'connecting';
    if (fallbackPlayerName && !this.playerResolvedName) {
      this.playerResolvedName = fallbackPlayerName;
    }
    this.emitPlayerSnapshot();

    const channel = supabase.channel(channelName, {
      config: {
        broadcast: { ack: false, self: false },
        presence: { key: `player_${this.clientId}` }
      }
    });

    this.playerChannel = channel;

    channel
      .on('broadcast', { event: PM_BROADCAST_EVENT }, (envelope: { payload: PrivateWireEvent }) => {
        if (envelope?.payload) {
          this.handlePlayerWireEvent(envelope.payload);
        }
      })
      .subscribe(async (status: string) => {
        if (this.playerChannel !== channel) return;
        if (status === 'SUBSCRIBED') {
          this.playerStatus = 'connected';
          try {
            await channel.track({
              role: 'player',
              playerName: this.playerResolvedName || fallbackPlayerName || 'Jugador',
              joinedAt: Date.now()
            });
          } catch {}
          try {
            await channel.send({
              type: 'broadcast',
              event: PM_BROADCAST_EVENT,
              payload: {
                type: 'PM_PLAYER_HELLO',
                playerName: this.playerResolvedName || fallbackPlayerName || undefined,
                timestamp: Date.now()
              } satisfies PrivateWireEvent
            });
          } catch {}
          this.emitPlayerSnapshot();
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR') {
          if (this.playerStatus !== 'revoked') {
            this.playerStatus = 'disconnected';
            this.emitPlayerSnapshot();
          }
        }
      });
  }

  private handlePlayerWireEvent(evt: PrivateWireEvent): void {
    if (evt.type === 'PM_MASTER_HELLO') {
      this.playerResolvedName = evt.playerName || this.playerResolvedName;
      this.playerTokenName = evt.tokenName || this.playerTokenName;
      if (this.playerRoomCode && this.playerSecret) {
        const prev = loadPersonalPlayerSession();
        savePersonalPlayerSession({
          roomCode: this.playerRoomCode,
          secret: this.playerSecret,
          playerName: this.playerResolvedName || prev?.playerName,
          tokenName: this.playerTokenName || prev?.tokenName,
          messagesOnly: prev?.messagesOnly,
          savedAt: Date.now()
        });
      }
      this.emitPlayerSnapshot();
      return;
    }

    if (evt.type === 'PM_REVOKED') {
      clearPersonalPlayerSession();
      this.playerStatus = 'revoked';
      this.playerActiveAlert = null;
      const ch = this.playerChannel;
      this.playerChannel = null;
      this.playerSecret = null;
      if (ch) {
        try {
          ch.unsubscribe();
        } catch {}
      }
      this.emitPlayerSnapshot();
      return;
    }

    if (evt.type === 'PM_TEXT' && evt.sender === 'master') {
      if (this.playerMessages.some((m) => m.id === evt.id)) return;
      const incoming: PrivateMessage = {
        id: evt.id,
        playerKey: normalizePlayerKey(this.playerResolvedName || 'yo'),
        sender: 'master',
        senderName: evt.senderName || 'Máster',
        text: evt.text,
        imageUrl: evt.imageUrl,
        imageName: evt.imageName,
        timestamp: evt.timestamp || Date.now(),
        status: 'delivered'
      };
      this.playerMessages.push(incoming);
      this.playerActiveAlert = incoming;

      // Confirmar entrega inmediata por el canal privado
      if (this.playerChannel) {
        this.playerChannel
          .send({
            type: 'broadcast',
            event: PM_BROADCAST_EVENT,
            payload: {
              type: 'PM_DELIVERED',
              messageId: incoming.id,
              timestamp: Date.now()
            } satisfies PrivateWireEvent
          })
          .catch(() => {});
      }

      playPrivateMessageAlert({ vibrate: true, subtle: false });
      this.playerIncomingListeners.forEach((cb) => cb(incoming));
      this.emitPlayerSnapshot();
    }
  }

  public async acknowledgePlayerMessageRead(messageId: string): Promise<void> {
    const msg = this.playerMessages.find((m) => m.id === messageId);
    if (msg) {
      msg.status = 'read';
    }
    if (this.playerActiveAlert?.id === messageId) {
      this.playerActiveAlert = null;
    }
    if (this.playerChannel) {
      try {
        await this.playerChannel.send({
          type: 'broadcast',
          event: PM_BROADCAST_EVENT,
          payload: {
            type: 'PM_READ',
            messageId,
            timestamp: Date.now()
          } satisfies PrivateWireEvent
        });
      } catch {}
    }
    this.emitPlayerSnapshot();
  }

  public async sendPlayerReply(text: string, playerName?: string): Promise<PrivateMessage> {
    const cleanText = text.trim();
    if (!cleanText) {
      throw new Error('Escribe una respuesta.');
    }
    if (!this.playerChannel) {
      throw new Error('No estás conectado a tu canal privado.');
    }

    // Si hay un mensaje pendiente en alerta, marcarlo como leído al contestar
    if (this.playerActiveAlert) {
      await this.acknowledgePlayerMessageRead(this.playerActiveAlert.id);
    }

    const senderName = (playerName || this.playerResolvedName || 'Jugador').trim();
    const msg: PrivateMessage = {
      id: `pm_reply_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      playerKey: normalizePlayerKey(senderName),
      sender: 'player',
      senderName,
      text: cleanText,
      timestamp: Date.now(),
      status: 'sent'
    };

    this.playerMessages.push(msg);
    this.emitPlayerSnapshot();

    await this.playerChannel.send({
      type: 'broadcast',
      event: PM_BROADCAST_EVENT,
      payload: {
        type: 'PM_TEXT',
        id: msg.id,
        sender: 'player',
        senderName,
        text: msg.text,
        timestamp: msg.timestamp
      } satisfies PrivateWireEvent
    });

    return msg;
  }

  public async disconnectPlayerPrivateChannel(): Promise<void> {
    if (this.playerChannel) {
      try {
        await this.playerChannel.unsubscribe();
      } catch {}
    }
    this.playerChannel = null;
    this.playerRoomCode = null;
    this.playerSecret = null;
    this.playerStatus = 'disconnected';
    this.emitPlayerSnapshot();
  }

  /** Limpieza completa para tests */
  public resetForTests(): void {
    this.closeAllMasterChannels();
    if (this.playerChannel) {
      try {
        this.playerChannel.unsubscribe();
      } catch {}
    }
    this.playerChannel = null;
    this.playerRoomCode = null;
    this.playerSecret = null;
    this.playerStatus = 'disconnected';
    this.playerResolvedName = null;
    this.playerTokenName = null;
    this.playerMessages = [];
    this.playerActiveAlert = null;
    this.masterMessages.clear();
    this.masterUnread.clear();
    this.secretsMap.clear();
    this.secretsLoaded = false;
    this.signedPrivateAssets.clear();
  }
}

export const privateMessagingManager = new PrivateMessagingManager();
