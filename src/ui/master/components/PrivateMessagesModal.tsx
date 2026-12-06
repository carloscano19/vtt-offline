import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Mail,
  Send,
  Image as ImageIcon,
  QrCode,
  Check,
  CheckCheck,
  Clock,
  Globe,
  ShieldCheck,
  Search,
  Trash2
} from 'lucide-react';
import { useUIStore } from '../../../stores/useUIStore';
import { useGameStore } from '../../../stores/useGameStore';
import { onlineRoomManager, type RemoteUser } from '../../../modules/online/onlineRoomManager';
import {
  getSavedMasterRoomCode,
  normalizePlayerKey,
  privateMessagingManager,
  saveMasterRoomCode,
  type MasterPrivateSnapshot
} from '../../../modules/online/privateMessagingManager';
import { getAllAssets } from '../../../db/dexie';
import type { AssetItem } from '../../../types/game';
import { resolveTokenDisplayName } from '../../../utils/tokenName';

interface RecipientItem {
  playerKey: string;
  playerName: string;
  tokenNames: string[];
  isConnectedPrivately: boolean;
  isInRoomPresence: boolean;
  unread: number;
}

export const PrivateMessagesModal: React.FC = () => {
  const isOpen = useUIStore((s) => s.showPrivateMessagesModal);
  const initialTarget = useUIStore((s) => s.privateMessageTargetPlayer);
  const closeModal = useUIStore((s) => s.closePrivateMessagesModal);
  const openPlayerLinkModal = useUIStore((s) => s.openPlayerLinkModal);
  const addToast = useUIStore((s) => s.addToast);

  const entities = useGameStore((s) => s.game.entities);

  const [snapshot, setSnapshot] = useState<MasterPrivateSnapshot>(() =>
    privateMessagingManager.getMasterSnapshot()
  );
  const [roomCode, setRoomCode] = useState<string | null>(() => onlineRoomManager.getRoomCode());
  const [roomUsers, setRoomUsers] = useState<RemoteUser[]>(() =>
    onlineRoomManager.getConnectedUsers()
  );
  const [selectedPlayerKey, setSelectedPlayerKey] = useState<string>('');
  const [messageText, setMessageText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isOpeningRoom, setIsOpeningRoom] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  // Selector de imagen adjunta desde la Biblioteca
  const [showAssetPicker, setShowAssetPicker] = useState(false);
  const [libraryImages, setLibraryImages] = useState<AssetItem[]>([]);
  const [assetSearch, setAssetSearch] = useState('');
  const [selectedAsset, setSelectedAsset] = useState<AssetItem | null>(null);
  const [selectedAssetPreviewUrl, setSelectedAssetPreviewUrl] = useState<string | null>(null);

  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setRoomCode(onlineRoomManager.getRoomCode());
    setSendError(null);

    const unsubPm = privateMessagingManager.onMasterUpdate((snap) => {
      setSnapshot(snap);
      if (snap.roomCode) setRoomCode(snap.roomCode);
    });
    const unsubUsers = onlineRoomManager.onConnectedUsers((users) => {
      setRoomUsers(users);
      setRoomCode(onlineRoomManager.getRoomCode());
    });
    const unsubStatus = onlineRoomManager.onConnectionStatus(() => {
      setRoomCode(onlineRoomManager.getRoomCode());
    });

    return () => {
      unsubPm();
      unsubUsers();
      unsubStatus();
    };
  }, [isOpen]);

  // Construir lista de destinatarios: PJs con "Controlado por" + jugadores en sala
  const recipients = useMemo<RecipientItem[]>(() => {
    const map = new Map<string, RecipientItem>();

    // 1. Jugadores asignados en tokens ("Controlado por")
    for (const ent of entities) {
      if (ent.type !== 'token') continue;
      const ctrl = typeof ent.controlledBy === 'string' ? ent.controlledBy.trim() : '';
      if (!ctrl) continue;
      const key = normalizePlayerKey(ctrl);
      const tokenLabel = resolveTokenDisplayName(ent.name);
      const existing = map.get(key);
      if (existing) {
        if (!existing.tokenNames.includes(tokenLabel)) {
          existing.tokenNames.push(tokenLabel);
        }
      } else {
        map.set(key, {
          playerKey: key,
          playerName: ctrl,
          tokenNames: [tokenLabel],
          isConnectedPrivately: snapshot.connectedPlayerKeys.includes(key),
          isInRoomPresence: false,
          unread: snapshot.unreadByPlayer[key] || 0
        });
      }
    }

    // 2. Jugadores conectados por presencia en la sala común
    for (const u of roomUsers) {
      if (u.role !== 'player') continue;
      const name = (u.name || '').trim();
      if (!name) continue;
      const key = normalizePlayerKey(name);
      const existing = map.get(key);
      if (existing) {
        existing.isInRoomPresence = true;
      } else {
        map.set(key, {
          playerKey: key,
          playerName: name,
          tokenNames: [],
          isConnectedPrivately: snapshot.connectedPlayerKeys.includes(key),
          isInRoomPresence: true,
          unread: snapshot.unreadByPlayer[key] || 0
        });
      }
    }

    // 3. Si el destino inicial (por ejemplo desde tarjeta de PJ) aún no estaba en el mapa
    if (initialTarget && initialTarget.trim()) {
      const key = normalizePlayerKey(initialTarget);
      if (!map.has(key)) {
        map.set(key, {
          playerKey: key,
          playerName: initialTarget.trim(),
          tokenNames: [],
          isConnectedPrivately: snapshot.connectedPlayerKeys.includes(key),
          isInRoomPresence: false,
          unread: snapshot.unreadByPlayer[key] || 0
        });
      }
    }

    // Ordenar: conectados en privado primero, luego con mensajes sin leer, luego alfabético
    return Array.from(map.values()).sort((a, b) => {
      if (a.isConnectedPrivately !== b.isConnectedPrivately) {
        return a.isConnectedPrivately ? -1 : 1;
      }
      if (a.unread !== b.unread) return b.unread - a.unread;
      return a.playerName.localeCompare(b.playerName, 'es');
    });
  }, [entities, roomUsers, snapshot.connectedPlayerKeys, snapshot.unreadByPlayer, initialTarget]);

  // Seleccionar destinatario inicial al abrir
  useEffect(() => {
    if (!isOpen) return;
    if (initialTarget && initialTarget.trim()) {
      const targetKey = normalizePlayerKey(initialTarget);
      setSelectedPlayerKey(targetKey);
      privateMessagingManager.markPlayerRepliesRead(initialTarget);
      return;
    }
    if (!selectedPlayerKey && recipients.length > 0) {
      setSelectedPlayerKey(recipients[0].playerKey);
      privateMessagingManager.markPlayerRepliesRead(recipients[0].playerName);
    }
  }, [isOpen, initialTarget, recipients.length]);

  const activeRecipient = recipients.find((r) => r.playerKey === selectedPlayerKey) || null;
  const activeMessages = activeRecipient
    ? snapshot.messagesByPlayer[activeRecipient.playerKey] || []
    : [];

  // Marcar respuestas como leídas al abrir o cambiar de hilo
  useEffect(() => {
    if (isOpen && activeRecipient && activeRecipient.unread > 0) {
      privateMessagingManager.markPlayerRepliesRead(activeRecipient.playerName);
    }
  }, [isOpen, activeRecipient?.playerKey, activeRecipient?.unread]);

  // Scroll automático al último mensaje
  useEffect(() => {
    if (isOpen && threadEndRef.current) {
      threadEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [isOpen, activeMessages.length]);

  // Cargar imágenes de la Biblioteca cuando se abre el selector de adjunto
  useEffect(() => {
    if (!showAssetPicker) return;
    let cancelled = false;
    getAllAssets()
      .then((all) => {
        if (cancelled) return;
        const imgs = all.filter(
          (a) =>
            a.mimeType?.startsWith('image/') ||
            /\.(png|jpe?g|webp|gif|svg)$/i.test(a.name || '')
        );
        setLibraryImages(imgs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showAssetPicker]);

  // ObjectURL temporal para la vista previa de la imagen adjunta
  useEffect(() => {
    if (!selectedAsset?.blob) {
      setSelectedAssetPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedAsset.blob);
    setSelectedAssetPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedAsset]);

  if (!isOpen) return null;

  const filteredAssets = libraryImages.filter((a) => {
    if (!assetSearch.trim()) return true;
    const q = assetSearch.trim().toLowerCase();
    return (
      a.name.toLowerCase().includes(q) ||
      (a.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  });

  const handleOpenRoomNow = async () => {
    setIsOpeningRoom(true);
    setSendError(null);
    try {
      const saved = getSavedMasterRoomCode() || undefined;
      const code = await onlineRoomManager.openRoom(saved);
      saveMasterRoomCode(code);
      useGameStore.getState().setOnlineRoomOpen(true);
      onlineRoomManager.broadcastState(useGameStore.getState().game, true);
      setRoomCode(code);
      privateMessagingManager.syncMasterChannels(
        code,
        recipients.map((r) => ({ playerName: r.playerName, tokenName: r.tokenNames[0] }))
      );
    } catch (err: any) {
      setSendError(err?.message || 'No se pudo abrir la Sala Online.');
    } finally {
      setIsOpeningRoom(false);
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeRecipient) return;
    if (!messageText.trim() && !selectedAsset) return;

    setIsSending(true);
    setSendError(null);
    try {
      await privateMessagingManager.sendMasterMessage(
        activeRecipient.playerName,
        messageText,
        selectedAsset
          ? { assetId: selectedAsset.id, imageName: selectedAsset.name }
          : undefined,
        activeRecipient.tokenNames[0]
      );
      setMessageText('');
      setSelectedAsset(null);
      setShowAssetPicker(false);
    } catch (err: any) {
      const msg = err?.message || 'Error al enviar el mensaje privado.';
      setSendError(msg);
      addToast(msg, 'warning', 3500);
    } finally {
      setIsSending(false);
    }
  };

  const formatTime = (ts: number) =>
    new Date(ts).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

  return (
    <div
      className="fixed inset-0 bg-black/75 backdrop-blur-xs flex items-center justify-center z-[60] p-4 select-none"
      onClick={closeModal}
    >
      <div
        className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-3xl h-[80vh] max-h-[680px] shadow-2xl text-slate-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera */}
        <div className="px-4 py-3 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Mail className="w-5 h-5 text-indigo-400" />
            <div>
              <h2 className="text-sm font-bold text-white leading-tight">
                Mensajes privados a jugadores
              </h2>
              <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>Canal secreto por jugador · Solo temporal de la sesión (no se guarda)</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 cursor-pointer"
            aria-label="Cerrar mensajes privados"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Aviso si la Sala Online no está abierta */}
        {!roomCode && (
          <div className="px-4 py-2.5 bg-amber-950/60 border-b border-amber-700/50 flex items-center justify-between gap-3 text-xs">
            <span className="text-amber-200">
              La Sala Online está cerrada. Ábrela para activar los canales privados con los móviles de tus jugadores.
            </span>
            <button
              type="button"
              onClick={handleOpenRoomNow}
              disabled={isOpeningRoom}
              className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold shrink-0 flex items-center gap-1.5 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{isOpeningRoom ? 'Abriendo...' : 'Abrir Sala Online'}</span>
            </button>
          </div>
        )}

        {/* Cuerpo: lista izquierda + chat derecha */}
        <div className="flex-1 flex min-h-0">
          {/* Lista de destinatarios */}
          <aside className="w-60 shrink-0 border-r border-slate-800 bg-slate-950/50 flex flex-col">
            <div className="px-3 py-2 border-b border-slate-800/80 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Destinatarios ({recipients.length})
            </div>

            {recipients.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 leading-relaxed">
                Asigna un jugador en <strong>«Controlado por»</strong> en cualquier PJ (en Propiedades) para generar su enlace QR y enviarle mensajes secretos.
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
                {recipients.map((rec) => {
                  const isSelected = rec.playerKey === activeRecipient?.playerKey;
                  return (
                    <div
                      key={rec.playerKey}
                      onClick={() => {
                        setSelectedPlayerKey(rec.playerKey);
                        privateMessagingManager.markPlayerRepliesRead(rec.playerName);
                      }}
                      className={`px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-indigo-950/70 border-l-2 border-indigo-400 text-white'
                          : 'hover:bg-slate-800/60 text-slate-300'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                              rec.isConnectedPrivately
                                ? 'bg-emerald-400 shadow-xs shadow-emerald-400/70'
                                : 'bg-slate-600'
                            }`}
                            title={
                              rec.isConnectedPrivately
                                ? 'Conectado en su canal privado'
                                : 'Móvil desconectado'
                            }
                          />
                          <span className="text-xs font-bold truncate">{rec.playerName}</span>
                        </div>
                        {rec.tokenNames.length > 0 && (
                          <div className="text-[10px] text-slate-400 truncate pl-4 mt-0.5">
                            PJ: {rec.tokenNames.join(', ')}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {rec.unread > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-emerald-500 text-slate-950 text-[10px] font-bold">
                            {rec.unread}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openPlayerLinkModal(rec.playerName, rec.tokenNames[0]);
                          }}
                          className="p-1.5 rounded bg-slate-800 hover:bg-sky-600 text-slate-300 hover:text-white cursor-pointer"
                          title={`Enlace del jugador y QR de ${rec.playerName}`}
                          aria-label={`Enlace del jugador de ${rec.playerName}`}
                        >
                          <QrCode className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </aside>

          {/* Conversación privada activa */}
          <section className="flex-1 flex flex-col min-w-0 bg-slate-900/40">
            {!activeRecipient ? (
              <div className="flex-1 flex items-center justify-center p-6 text-center text-slate-500 text-xs">
                Elige un jugador de la izquierda para escribirle en privado.
              </div>
            ) : (
              <>
                {/* Cabecera del destinatario */}
                <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-900/80">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                        activeRecipient.isConnectedPrivately ? 'bg-emerald-400' : 'bg-slate-600'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate">
                        {activeRecipient.playerName}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {activeRecipient.isConnectedPrivately
                          ? 'Conectado · Recibirá el mensaje al instante'
                          : 'Desconectado · Comparte su QR personal para conectar su móvil'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      openPlayerLinkModal(activeRecipient.playerName, activeRecipient.tokenNames[0])
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-sky-600 border border-slate-700 text-xs text-slate-200 hover:text-white flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>Enlace del jugador</span>
                  </button>
                </div>

                {/* Historial de la sesión */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3 select-text">
                  {activeMessages.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 text-xs space-y-2 py-8">
                      <Mail className="w-8 h-8 text-slate-700" />
                      <p>
                        Aún no hay mensajes en esta sesión con <strong>{activeRecipient.playerName}</strong>.
                      </p>
                      <p className="text-[11px] text-slate-600 max-w-xs">
                        Solo {activeRecipient.playerName} verá lo que envíes aquí. Nunca aparece en la tele ni en los demás móviles.
                      </p>
                    </div>
                  ) : (
                    activeMessages.map((msg) => {
                      const isMasterMsg = msg.sender === 'master';
                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${isMasterMsg ? 'items-end' : 'items-start'}`}
                        >
                          <div
                            className={`max-w-[82%] rounded-xl px-3.5 py-2.5 text-sm shadow-sm space-y-2 ${
                              isMasterMsg
                                ? 'bg-indigo-600/90 text-white rounded-br-xs'
                                : 'bg-slate-800 border border-emerald-700/50 text-slate-100 rounded-bl-xs'
                            }`}
                          >
                            {!isMasterMsg && (
                              <div className="text-[10px] font-bold text-emerald-300 uppercase tracking-wide">
                                {msg.senderName}
                              </div>
                            )}
                            {msg.imageUrl && (
                              <a
                                href={msg.imageUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="block overflow-hidden rounded-lg border border-white/15 bg-black/30"
                              >
                                <img
                                  src={msg.imageUrl}
                                  alt={msg.imageName || 'Imagen adjunta'}
                                  className="max-h-52 w-auto object-contain mx-auto"
                                />
                              </a>
                            )}
                            {msg.text && (
                              <p className="whitespace-pre-wrap break-words leading-relaxed">
                                {msg.text}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 mt-1 px-1 text-[10px] text-slate-400">
                            <span>{formatTime(msg.timestamp)}</span>
                            {isMasterMsg && (
                              <span className="flex items-center gap-0.5 font-medium">
                                {msg.status === 'read' ? (
                                  <>
                                    <CheckCheck className="w-3.5 h-3.5 text-emerald-400" />
                                    <span className="text-emerald-300">Leído</span>
                                  </>
                                ) : msg.status === 'delivered' ? (
                                  <>
                                    <CheckCheck className="w-3.5 h-3.5 text-sky-400" />
                                    <span className="text-sky-300">Entregado</span>
                                  </>
                                ) : (
                                  <>
                                    <Clock className="w-3 h-3 text-slate-500" />
                                    <span>Enviado</span>
                                  </>
                                )}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={threadEndRef} />
                </div>

                {/* Selector desplegable de imagen desde Biblioteca */}
                {showAssetPicker && (
                  <div className="border-t border-slate-800 bg-slate-950 p-3 space-y-2 max-h-56 flex flex-col">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-300">
                        Adjuntar imagen de la Biblioteca (URL firmada)
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowAssetPicker(false)}
                        className="text-slate-400 hover:text-white text-xs px-1.5 cursor-pointer"
                      >
                        Cerrar
                      </button>
                    </div>
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
                      <input
                        type="text"
                        value={assetSearch}
                        onChange={(e) => setAssetSearch(e.target.value)}
                        placeholder="Buscar imagen en la biblioteca..."
                        className="w-full bg-slate-900 border border-slate-700 rounded-md pl-8 pr-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                    <div className="flex-1 overflow-y-auto grid grid-cols-3 gap-1.5 pr-1">
                      {filteredAssets.length === 0 ? (
                        <div className="col-span-3 text-center text-slate-500 text-xs py-3">
                          No hay imágenes que coincidan en la Biblioteca.
                        </div>
                      ) : (
                        filteredAssets.slice(0, 30).map((asset) => (
                          <button
                            key={asset.id}
                            type="button"
                            onClick={() => {
                              setSelectedAsset(asset);
                              setShowAssetPicker(false);
                            }}
                            className="p-1.5 rounded border border-slate-800 hover:border-sky-500 bg-slate-900 text-left text-[11px] text-slate-300 truncate cursor-pointer flex items-center gap-1.5"
                            title={asset.name}
                          >
                            <ImageIcon className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                            <span className="truncate">{asset.name}</span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* Compositor de mensaje */}
                <form
                  onSubmit={handleSend}
                  className="p-3 border-t border-slate-800 bg-slate-950/80 space-y-2"
                >
                  {sendError && (
                    <div className="text-[11px] text-rose-300 bg-rose-950/60 border border-rose-700/60 rounded px-2.5 py-1.5">
                      {sendError}
                    </div>
                  )}

                  {selectedAsset && (
                    <div className="flex items-center justify-between gap-2 bg-slate-900 border border-sky-700/60 rounded-lg px-2.5 py-1.5 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        {selectedAssetPreviewUrl && (
                          <img
                            src={selectedAssetPreviewUrl}
                            alt={selectedAsset.name}
                            className="w-8 h-8 rounded object-cover shrink-0 bg-slate-950"
                          />
                        )}
                        <span className="truncate text-sky-200 font-medium">
                          {selectedAsset.name}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedAsset(null)}
                        className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                        title="Quitar imagen adjunta"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <div className="flex items-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAssetPicker((prev) => !prev)}
                      className={`p-2.5 rounded-lg border transition-colors shrink-0 cursor-pointer ${
                        showAssetPicker || selectedAsset
                          ? 'bg-sky-600/30 border-sky-500 text-sky-300'
                          : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                      }`}
                      title="Adjuntar imagen de la Biblioteca"
                      aria-label="Adjuntar imagen de la Biblioteca"
                    >
                      <ImageIcon className="w-4 h-4" />
                    </button>

                    <textarea
                      rows={2}
                      value={messageText}
                      onChange={(e) => setMessageText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleSend();
                        }
                      }}
                      placeholder={`Escribe un mensaje secreto solo para ${activeRecipient.playerName}...`}
                      className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 resize-none"
                    />

                    <button
                      type="submit"
                      disabled={isSending || !roomCode || (!messageText.trim() && !selectedAsset)}
                      className="px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white font-semibold text-xs flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      {isSending ? <Check className="w-4 h-4 animate-pulse" /> : <Send className="w-4 h-4" />}
                      <span>{isSending ? 'Enviando...' : 'Enviar'}</span>
                    </button>
                  </div>
                </form>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
