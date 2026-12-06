import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// In-memory Supabase Realtime mock bus isolating every channel by exact name
type ChannelListener = { type: 'broadcast' | 'presence'; event: string; cb: (payload: any) => void };
interface MockChannel {
  name: string;
  listeners: ChannelListener[];
  presences: Record<string, any[]>;
  subscribed: boolean;
  sentEvents: Array<{ event: string; payload: any }>;
  on: (type: 'broadcast' | 'presence', filter: { event: string }, cb: (payload: any) => void) => MockChannel;
  subscribe: (cb?: (status: string) => void) => MockChannel;
  track: (data: any) => Promise<void>;
  presenceState: () => Record<string, any[]>;
  send: (msg: { type: string; event: string; payload: any }) => Promise<string>;
  unsubscribe: () => Promise<string>;
}

const channelBus = new Map<string, Set<MockChannel>>();
const allBroadcastLog: Array<{ channel: string; event: string; payload: any }> = [];
const mockLibraryRecords = new Map<string, { id: string; storage_path: string; name: string }>();

function createMockChannel(name: string): MockChannel {
  const ch: MockChannel = {
    name,
    listeners: [],
    presences: {},
    subscribed: false,
    sentEvents: [],
    on(type, filter, cb) {
      this.listeners.push({ type, event: filter.event, cb });
      return this;
    },
    subscribe(cb) {
      this.subscribed = true;
      if (!channelBus.has(name)) channelBus.set(name, new Set());
      channelBus.get(name)!.add(this);
      if (cb) cb('SUBSCRIBED');
      return this;
    },
    async track(data) {
      const peers = channelBus.get(name);
      if (!peers) return;
      const key = `${data?.role || 'client'}_${Math.random().toString(36).slice(2, 6)}`;
      for (const peer of peers) {
        peer.presences[key] = [data];
        peer.listeners
          .filter((l) => l.type === 'presence' && l.event === 'sync')
          .forEach((l) => l.cb({}));
      }
    },
    presenceState() {
      return this.presences;
    },
    async send(msg) {
      this.sentEvents.push({ event: msg.event, payload: msg.payload });
      allBroadcastLog.push({ channel: name, event: msg.event, payload: msg.payload });
      const peers = channelBus.get(name);
      if (peers) {
        for (const peer of peers) {
          if (peer === this) continue; // broadcast.self = false
          peer.listeners
            .filter((l) => l.type === 'broadcast' && l.event === msg.event)
            .forEach((l) => l.cb({ payload: msg.payload }));
        }
      }
      return 'ok';
    },
    async unsubscribe() {
      this.subscribed = false;
      channelBus.get(name)?.delete(this);
      return 'ok';
    }
  };
  return ch;
}

vi.mock('../src/modules/supabase/supabaseClient', () => ({
  isSupabaseConfigured: () => true,
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } })
    },
    channel: (name: string) => createMockChannel(name),
    from: (table: string) => {
      if (table === 'library_assets') {
        return {
          select: () => ({
            eq: (_col: string, id: string) => ({
              maybeSingle: () =>
                Promise.resolve({ data: mockLibraryRecords.get(id) || null, error: null })
            }),
            in: () => Promise.resolve({ data: [], error: null })
          }),
          upsert: (payload: any) => {
            mockLibraryRecords.set(payload.id, {
              id: payload.id,
              storage_path: payload.storage_path,
              name: payload.name
            });
            return Promise.resolve({ error: null });
          }
        };
      }
      return {};
    },
    storage: {
      from: () => ({
        upload: () => Promise.resolve({ error: null }),
        createSignedUrl: (path: string) =>
          Promise.resolve({
            data: { signedUrl: `https://signed.supabase.local/${path}?token=secret_sig` },
            error: null
          })
      })
    }
  }
}));

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>();
  const { createStore } = await import('zustand/vanilla');
  const createImpl = (createState: any) => {
    const api = createStore(createState);
    const useBoundStore: any = (selector?: any) => (selector ? selector(api.getState()) : api.getState());
    Object.assign(useBoundStore, api);
    return useBoundStore;
  };
  return {
    ...actual,
    create: (createState?: any) => (createState ? createImpl(createState) : createImpl)
  };
});

// Simple localStorage polyfill for Node test environment
const memoryStorage = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => (memoryStorage.has(k) ? memoryStorage.get(k)! : null),
    setItem: (k: string, v: string) => {
      memoryStorage.set(k, String(v));
    },
    removeItem: (k: string) => {
      memoryStorage.delete(k);
    },
    clear: () => {
      memoryStorage.clear();
    }
  },
  configurable: true
});

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import QRCode from 'qrcode';
import { Sprite } from 'pixi.js';
import { db } from '../src/db/dexie';
import { useGameStore } from '../src/stores/useGameStore';
import { useUIStore } from '../src/stores/useUIStore';
import {
  buildPersonalPlayerUrl,
  buildPrivateChannelName,
  clearPersonalPlayerSession,
  loadPersonalPlayerSession,
  normalizePlayerKey,
  privateMessagingManager,
  resolvePlayerRouteFromUrlAndStorage,
  savePersonalPlayerSession
} from '../src/modules/online/privateMessagingManager';
import {
  computeDownscaledTextureDimensions,
  createTextureFromImageElement,
  detectMaxTextureSize
} from '../src/pixi/utils/textureCache';
import { filterStateForRemote, onlineRoomManager } from '../src/modules/online/onlineRoomManager';
import { filterStateForPlayers } from '../src/modules/sync/syncChannel';
import { saveAutoSaveToDb, saveGameToDb } from '../src/modules/persistence/saveManager';
import { exportVttSave } from '../src/modules/persistence/exporter';
import { TopToolbar } from '../src/ui/master/components/TopToolbar';
import { DtpCombatSidebar } from '../src/ui/master/components/dtp/DtpCombatSidebar';
import { RemotePrivateMessageLayer } from '../src/ui/remote/RemotePrivateMessageLayer';
import { MessagesOnlyPlayerApp } from '../src/ui/remote/MessagesOnlyPlayerApp';
import { PlayersApp } from '../src/ui/players/PlayersApp';

describe('Parte B — Mensajes privados del máster a un jugador y enlaces personales QR', () => {
  beforeEach(async () => {
    memoryStorage.clear();
    channelBus.clear();
    allBroadcastLog.length = 0;
    mockLibraryRecords.clear();
    privateMessagingManager.resetForTests();
    await onlineRoomManager.closeRoom();
    await db.savedGames.clear();
    await db.autoSave.clear();
    await db.assets.clear();
    useGameStore.getState().resetGame();
  });

  afterEach(async () => {
    privateMessagingManager.resetForTests();
    await onlineRoomManager.closeRoom();
  });

  it('1. Privacidad estricta: el mensaje privado solo llega al jugador elegido (nunca al canal común ni a otros jugadores) y confirma Entregado -> Leído + respuesta privada', async () => {
    const roomCode = await onlineRoomManager.openRoom('sala_privada_01');
    privateMessagingManager.syncMasterChannels(roomCode, [
      { playerName: 'Ana', tokenName: 'Aragorn' },
      { playerName: 'Luis', tokenName: 'Legolas' }
    ]);

    const anaRec = privateMessagingManager.getPlayerSecret('Ana')!;
    const luisRec = privateMessagingManager.getPlayerSecret('Luis')!;
    expect(anaRec.secret).toHaveLength(32);
    expect(luisRec.secret).toHaveLength(32);
    expect(anaRec.secret).not.toBe(luisRec.secret);

    // Simular un cliente "Luis" escuchando en su propio canal privado + un cliente en el canal común de la sala
    const luisReceived: any[] = [];
    const commonRoomReceived: any[] = [];
    const luisChannel = createMockChannel(buildPrivateChannelName(roomCode, luisRec.secret));
    luisChannel.on('broadcast', { event: 'vtt_pm' }, (env) => luisReceived.push(env.payload));
    luisChannel.subscribe();

    const commonWatcher = createMockChannel(`vtt_room_${roomCode}`);
    commonWatcher.on('broadcast', { event: 'vtt_msg' }, (env) => commonRoomReceived.push(env.payload));
    commonWatcher.on('broadcast', { event: 'vtt_pm' }, (env) => commonRoomReceived.push(env.payload));
    commonWatcher.subscribe();

    // Conectar el móvil real de Ana a su canal privado
    await privateMessagingManager.connectPlayerPrivateChannel(roomCode, anaRec.secret);

    // El máster ve a Ana conectada (punto verde) y a Luis desconectado
    expect(privateMessagingManager.isPlayerConnectedPrivately('Ana')).toBe(true);
    expect(privateMessagingManager.isPlayerConnectedPrivately('Luis')).toBe(false);
    // Ana recibió su identidad asignada (Aragorn) desde el máster
    expect(privateMessagingManager.getPlayerSnapshot().playerName).toBe('Ana');
    expect(privateMessagingManager.getPlayerSnapshot().tokenName).toBe('Aragorn');

    // Preparar imagen adjunta de la Biblioteca (URL firmada)
    mockLibraryRecords.set('img_mapa_secreto', {
      id: 'img_mapa_secreto',
      storage_path: 'shared/object/img_mapa_secreto.png',
      name: 'Nota secreta.png'
    });

    // Máster envía mensaje privado + imagen SOLO a Ana
    const sentMsg = await privateMessagingManager.sendMasterMessage(
      'Ana',
      'Encuentras un pasadizo secreto detrás del cuadro.',
      { assetId: 'img_mapa_secreto' },
      'Aragorn'
    );

    // 1) Ana lo recibe en pantalla completa + imagen firmada
    const anaSnap = privateMessagingManager.getPlayerSnapshot();
    expect(anaSnap.messages).toHaveLength(1);
    expect(anaSnap.activeAlertMessage?.id).toBe(sentMsg.id);
    expect(anaSnap.activeAlertMessage?.text).toBe('Encuentras un pasadizo secreto detrás del cuadro.');
    expect(anaSnap.activeAlertMessage?.imageUrl).toContain('https://signed.supabase.local/shared/object/img_mapa_secreto.png');

    // 2) Confirmación automática "Entregado" al máster
    const masterSnapAfterDelivery = privateMessagingManager.getMasterSnapshot();
    expect(masterSnapAfterDelivery.messagesByPlayer[normalizePlayerKey('Ana')][0].status).toBe('delivered');

    // 3) Ana pulsa "Entendido" -> confirmación "Leído" al máster
    await privateMessagingManager.acknowledgePlayerMessageRead(sentMsg.id);
    expect(privateMessagingManager.getPlayerSnapshot().activeAlertMessage).toBeNull();
    expect(
      privateMessagingManager.getMasterSnapshot().messagesByPlayer[normalizePlayerKey('Ana')][0].status
    ).toBe('read');

    // 4) Ana responde en privado al máster
    await privateMessagingManager.sendPlayerReply('Entro en silencio sin avisar al grupo.', 'Ana');
    const masterAfterReply = privateMessagingManager.getMasterSnapshot();
    const anaThread = masterAfterReply.messagesByPlayer[normalizePlayerKey('Ana')];
    expect(anaThread).toHaveLength(2);
    expect(anaThread[1].sender).toBe('player');
    expect(anaThread[1].text).toBe('Entro en silencio sin avisar al grupo.');
    expect(masterAfterReply.totalUnread).toBe(1);

    // 5) PRIVACIDAD: Luis y el canal común de la sala NO recibieron absolutamente nada ni ningún secreto
    expect(luisReceived).toHaveLength(0);
    expect(commonRoomReceived).toHaveLength(0);
    const commonRoomEvents = allBroadcastLog.filter((e) => e.channel === `vtt_room_${roomCode}`);
    for (const ev of commonRoomEvents) {
      const serialized = JSON.stringify(ev);
      expect(serialized).not.toContain(anaRec.secret);
      expect(serialized).not.toContain(luisRec.secret);
      expect(serialized).not.toContain('pasadizo secreto');
    }
  });

  it('2. Enlace personal (?play=CÓDIGO&p=SECRETO), código QR, persistencia móvil y "Regenerar enlace" invalida el anterior', async () => {
    const roomCode = await onlineRoomManager.openRoom('sala_qr_99');
    privateMessagingManager.syncMasterChannels(roomCode, [{ playerName: 'Clara', tokenName: 'Elara' }]);

    const oldRec = privateMessagingManager.getPlayerSecret('Clara')!;
    // Por defecto genera enlace "Solo mensajes" con &m=1; con false genera "Jugador remoto (con mapa)"
    const urlMessagesOnly = buildPersonalPlayerUrl('https://mi-vtt.example', roomCode, oldRec.secret);
    expect(urlMessagesOnly).toBe(`https://mi-vtt.example/?play=${roomCode}&p=${oldRec.secret}&m=1`);
    const urlWithMap = buildPersonalPlayerUrl('https://mi-vtt.example', roomCode, oldRec.secret, false);
    expect(urlWithMap).toBe(`https://mi-vtt.example/?play=${roomCode}&p=${oldRec.secret}`);

    // El QR se genera correctamente en formato DataURL PNG
    const qrDataUrl = await QRCode.toDataURL(urlMessagesOnly);
    expect(qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);

    // El móvil guarda sesión personal + modo solo mensajes en localStorage
    savePersonalPlayerSession({
      roomCode,
      secret: oldRec.secret,
      playerName: 'Clara',
      messagesOnly: true,
      savedAt: Date.now()
    });
    expect(loadPersonalPlayerSession()?.secret).toBe(oldRec.secret);
    expect(loadPersonalPlayerSession()?.messagesOnly).toBe(true);

    // Conectar el móvil antiguo
    await privateMessagingManager.connectPlayerPrivateChannel(roomCode, oldRec.secret);
    expect(privateMessagingManager.isPlayerConnectedPrivately('Clara')).toBe(true);

    // Espía en el canal antiguo para comprobar que tras regenerar NO llegan mensajes futuros
    const oldChannelLeak: any[] = [];
    const oldSpy = createMockChannel(buildPrivateChannelName(roomCode, oldRec.secret));
    oldSpy.on('broadcast', { event: 'vtt_pm' }, (env) => oldChannelLeak.push(env.payload));
    oldSpy.subscribe();

    // Máster regenera el enlace de Clara (ej. móvil perdido)
    const newRec = await privateMessagingManager.regeneratePlayerSecret('Clara', 'Elara');
    expect(newRec.secret).not.toBe(oldRec.secret);

    // El móvil antiguo recibió PM_REVOKED, limpió localStorage y quedó revocado
    expect(privateMessagingManager.getPlayerSnapshot().status).toBe('revoked');
    expect(loadPersonalPlayerSession()).toBeNull();
    expect(privateMessagingManager.isPlayerConnectedPrivately('Clara')).toBe(false);

    // Nuevo mensaje del máster a Clara va por el canal NUEVO y jamás al antiguo
    oldChannelLeak.length = 0;
    await privateMessagingManager.sendMasterMessage('Clara', 'Solo para tu nuevo móvil');
    expect(oldChannelLeak).toHaveLength(0);
    clearPersonalPlayerSession();
  });

  it('3. Los mensajes privados y secretos NUNCA aparecen en PlayersApp (TV), GameState, Dexie ni exportación .vtt', async () => {
    const roomCode = await onlineRoomManager.openRoom('sala_efimera_07');
    useGameStore.getState().addEntity({
      id: 'pj_1',
      type: 'token',
      side: 'jugador',
      name: 'Boromir',
      controlledBy: 'Carlos',
      x: 200,
      y: 200,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      locked: false
    });

    privateMessagingManager.syncMasterChannels(roomCode, [{ playerName: 'Carlos', tokenName: 'Boromir' }]);
    const rec = privateMessagingManager.getPlayerSecret('Carlos')!;
    const secretText = 'SECRETO_ULTRA_CONFIDENCIAL_999';
    await privateMessagingManager.sendMasterMessage('Carlos', secretText);

    const masterState = useGameStore.getState().game;
    const tvState = filterStateForPlayers(masterState);
    const remoteState = filterStateForRemote(masterState);

    for (const serialized of [
      JSON.stringify(masterState),
      JSON.stringify(tvState),
      JSON.stringify(remoteState)
    ]) {
      expect(serialized).not.toContain(secretText);
      expect(serialized).not.toContain(rec.secret);
    }

    // Tampoco aparece al guardar en Dexie ni al exportar .vtt
    await saveAutoSaveToDb(masterState);
    await saveGameToDb(masterState);
    const autoRow = await db.autoSave.get('current');
    const savedRow = await db.savedGames.get(masterState.id);
    expect(JSON.stringify(autoRow)).not.toContain(secretText);
    expect(JSON.stringify(autoRow)).not.toContain(rec.secret);
    expect(JSON.stringify(savedRow)).not.toContain(secretText);
    expect(JSON.stringify(savedRow)).not.toContain(rec.secret);

    const vttBlob = await exportVttSave(masterState);
    const vttText = await vttBlob.text();
    expect(vttText).not.toContain(secretText);
    expect(vttText).not.toContain(rec.secret);

    // En PlayersApp (TV) tampoco se renderiza ningún mensaje privado ni botón de mensajes
    (globalThis as any).document = {
      fullscreenElement: null,
      addEventListener: () => {},
      removeEventListener: () => {}
    };
    const tvHtml = renderToStaticMarkup(React.createElement(PlayersApp));
    expect(tvHtml).not.toContain(secretText);
    expect(tvHtml).not.toContain('Mensaje privado del Máster');
    delete (globalThis as any).document;
  });

  it('4. UI: botón "✉ Mensaje" en barra superior, "Enlace del jugador" en tarjeta PJ, alerta pantalla completa y modo "Solo mensajes"', () => {
    useGameStore.getState().addEntity({
      id: 'pj_ui_1',
      type: 'token',
      side: 'jugador',
      name: 'Aldous',
      controlledBy: 'Elena',
      x: 120,
      y: 120,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      zIndex: 10,
      visibleToPlayers: true,
      locked: false
    });
    useUIStore.setState({ dtpPanelOpen: true });

    const toolbarHtml = renderToStaticMarkup(
      React.createElement(TopToolbar, { onOpenGridModal: () => {}, onOpenRulerModal: () => {} })
    );
    expect(toolbarHtml).toContain('Mensaje');

    const sidebarHtml = renderToStaticMarkup(React.createElement(DtpCombatSidebar));
    expect(sidebarHtml).toContain('Enviar mensaje privado');
    expect(sidebarHtml).toContain('Enlace del jugador de Elena');

    // Vista móvil: alerta a pantalla completa + modo "Solo mensajes"
    const mobileHtml = renderToStaticMarkup(
      React.createElement(RemotePrivateMessageLayer, {
        snapshot: {
          status: 'connected',
          roomCode: 'sala_ui',
          playerName: 'Elena',
          tokenName: 'Aldous',
          messages: [
            {
              id: 'm1',
              playerKey: 'elena',
              sender: 'master',
              senderName: 'Máster',
              text: 'Oyes pasos tras la puerta norte.',
              timestamp: Date.now(),
              status: 'delivered'
            }
          ],
          activeAlertMessage: {
            id: 'm1',
            playerKey: 'elena',
            sender: 'master',
            senderName: 'Máster',
            text: 'Oyes pasos tras la puerta norte.',
            timestamp: Date.now(),
            status: 'delivered'
          }
        },
        playerName: 'Elena',
        messagesOnly: true,
        onToggleMessagesOnly: () => {},
        onUnlinkSession: () => {},
        showDrawer: false,
        onCloseDrawer: () => {}
      })
    );
    expect(mobileHtml).toContain('Modo solo mensajes');
    expect(mobileHtml).toContain('Ver mapa');
    expect(mobileHtml).toContain('Mensaje privado del Máster');
    expect(mobileHtml).toContain('Oyes pasos tras la puerta norte.');
    expect(mobileHtml).toContain('Entendido');
  });

  it('5. Modo "Solo mensajes" (&m=1) NO monta PixiJS ni el mapa ni botones de dados/cámara/centrar y el móvil recuerda el modo', () => {
    // 1. Resolución de rutas: &m=1 -> messages_only; sin &m=1 -> remote_map; reabrir PWA sin URL recuerda messagesOnly
    expect(resolvePlayerRouteFromUrlAndStorage('?play=SALA42&p=SECRET99&m=1', null)).toEqual({
      mode: 'messages_only',
      roomCode: 'SALA42',
      secret: 'SECRET99'
    });
    expect(resolvePlayerRouteFromUrlAndStorage('?play=SALA42&p=SECRET99', null)).toEqual({
      mode: 'remote_map',
      roomCode: 'SALA42',
      secret: 'SECRET99'
    });
    expect(
      resolvePlayerRouteFromUrlAndStorage('', {
        roomCode: 'SALA42',
        secret: 'SECRET99',
        playerName: 'Elena',
        messagesOnly: true,
        savedAt: Date.now()
      })
    ).toEqual({
      mode: 'messages_only',
      roomCode: 'SALA42',
      secret: 'SECRET99'
    });

    // 2. Verificar que MessagesOnlyPlayerApp no importa ni PixiCanvas ni pixi.js ni DicePanel ni onlineRoomManager
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src/ui/remote/MessagesOnlyPlayerApp.tsx'),
      'utf8'
    );
    expect(src).not.toContain('PixiCanvas');
    expect(src).not.toContain('pixi.js');
    expect(src).not.toContain('DicePanel');
    expect(src).not.toContain('onlineRoomManager');

    // 3. Renderizado limpio tipo chat: nombre, punto de conectado, "🔔 Activar sonido", lista y campo de respuesta; SIN mapa/canvas/dados/centrar
    const html = renderToStaticMarkup(
      React.createElement(MessagesOnlyPlayerApp, { roomCode: 'SALA42', secret: 'SECRET99' })
    );
    expect(html).toContain('data-testid="messages-only-view"');
    expect(html).toContain('🔔 Activar sonido');
    expect(html).toContain('Responder en privado al máster...');
    expect(html).not.toContain('<canvas');
    expect(html).not.toContain('Centrar en mi ficha');
    expect(html).not.toContain('Dados');
    expect(html).not.toContain('Ver mapa');
  });

  it('6. Textura de mapa más grande que MAX_TEXTURE_SIZE se reduce al vuelo sin cambiar su escala en el mundo', () => {
    // 1. Detección de MAX_TEXTURE_SIZE desde WebGL, WebGPU y fallback
    expect(
      detectMaxTextureSize({
        gl: { MAX_TEXTURE_SIZE: 0x0d33, getParameter: (p: number) => (p === 0x0d33 ? 4096 : 0) }
      })
    ).toBe(4096);
    expect(
      detectMaxTextureSize({
        gpu: { device: { limits: { maxTextureDimension2D: 8192 } } }
      })
    ).toBe(8192);
    expect(detectMaxTextureSize(null)).toBe(4096);

    // 2. Plan de reducción manteniendo proporción
    const planNormal = computeDownscaledTextureDimensions(2048, 1536, 4096);
    expect(planNormal).toEqual({
      needsDownscale: false,
      targetWidth: 2048,
      targetHeight: 1536,
      resolution: 1
    });

    const planBig = computeDownscaledTextureDimensions(8192, 6144, 4096);
    expect(planBig.needsDownscale).toBe(true);
    expect(planBig.targetWidth).toBe(4096);
    expect(planBig.targetHeight).toBe(3072);
    expect(planBig.resolution).toBeCloseTo(0.5, 6);

    // 3. Crear textura PixiJS real (con canvas mock) para un mapa 6000x4500 en un móvil con límite 4096
    const drawImageSpy = vi.fn();
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        drawImage: drawImageSpy
      })
    };
    const prevDocument = (globalThis as any).document;
    (globalThis as any).document = {
      createElement: (tag: string) => (tag === 'canvas' ? fakeCanvas : {})
    };

    try {
      const texture = createTextureFromImageElement(
        { naturalWidth: 6000, naturalHeight: 4500, width: 6000, height: 4500 },
        undefined,
        4096
      );

      // El tamaño real en GPU (pixelWidth / pixelHeight) no supera 4096
      expect(drawImageSpy).toHaveBeenCalledTimes(1);
      expect(texture.source.pixelWidth).toBe(4096);
      expect(texture.source.pixelHeight).toBe(3072);
      expect(texture.source.pixelWidth).toBeLessThanOrEqual(4096);
      expect(texture.source.pixelHeight).toBeLessThanOrEqual(4096);

      // Pero el tamaño lógico en el mundo sigue siendo exactamente 6000x4500 (sin mover paredes ni cuadrícula)
      expect(texture.width).toBeCloseTo(6000, 1);
      expect(texture.height).toBeCloseTo(4500, 1);

      const mapSprite = new Sprite(texture);
      mapSprite.scale.set(1, 1);
      expect(mapSprite.width).toBeCloseTo(6000, 1);
      expect(mapSprite.height).toBeCloseTo(4500, 1);
    } finally {
      if (prevDocument === undefined) {
        delete (globalThis as any).document;
      } else {
        (globalThis as any).document = prevDocument;
      }
    }
  });
});
