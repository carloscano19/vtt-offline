import React, { useEffect, useRef, useState } from 'react';
import {
  Mail,
  Send,
  CheckCircle2,
  X,
  Lock,
  ShieldAlert
} from 'lucide-react';
import {
  clearPersonalPlayerSession,
  loadPersonalPlayerSession,
  privateMessagingManager,
  savePersonalPlayerSession,
  unlockPrivateMessageAudio,
  type PlayerPrivateSnapshot
} from '../../modules/online/privateMessagingManager';

interface MessagesOnlyPlayerAppProps {
  roomCode: string;
  secret: string;
}

/**
 * Vista móvil "Solo mensajes" (?play=CÓDIGO&p=SECRETO&m=1).
 * NO importa ni monta PixiJS, mapa, ni controles de dados/cámara/centrar.
 * Pantalla limpia tipo chat a pantalla completa para jugadores sentados a la mesa.
 */
export const MessagesOnlyPlayerApp: React.FC<MessagesOnlyPlayerAppProps> = ({
  roomCode,
  secret
}) => {
  const [snapshot, setSnapshot] = useState<PlayerPrivateSnapshot>(() =>
    privateMessagingManager.getPlayerSnapshot()
  );
  const [savedName, setSavedName] = useState<string>(() => {
    const saved = loadPersonalPlayerSession();
    if (saved && saved.roomCode === roomCode && saved.playerName) {
      return saved.playerName;
    }
    try {
      return localStorage.getItem('vtt_remote_player_name') || '';
    } catch {
      return '';
    }
  });
  const [soundActivated, setSoundActivated] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [alertReplyText, setAlertReplyText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [zoomedImageUrl, setZoomedImageUrl] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const listEndRef = useRef<HTMLDivElement | null>(null);

  // Recordar en localStorage este móvil en modo "solo mensajes"
  useEffect(() => {
    const prev = loadPersonalPlayerSession();
    savePersonalPlayerSession({
      roomCode,
      secret,
      playerName: savedName || prev?.playerName,
      tokenName: snapshot.tokenName || prev?.tokenName,
      messagesOnly: true,
      savedAt: Date.now()
    });
  }, [roomCode, secret, savedName, snapshot.tokenName]);

  // Conectar exclusivamente al canal privado del jugador
  useEffect(() => {
    const unsub = privateMessagingManager.onPlayerUpdate((snap) => {
      setSnapshot(snap);
      if (snap.playerName && snap.playerName.trim()) {
        setSavedName((prev) => {
          if (prev !== snap.playerName) {
            try {
              localStorage.setItem('vtt_remote_player_name', snap.playerName!);
            } catch {}
            return snap.playerName!;
          }
          return prev;
        });
      }
    });

    privateMessagingManager
      .connectPlayerPrivateChannel(roomCode, secret, savedName || undefined)
      .catch(() => {});

    return () => {
      unsub();
      privateMessagingManager.disconnectPlayerPrivateChannel();
    };
  }, [roomCode, secret]);

  useEffect(() => {
    if (listEndRef.current) {
      listEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [snapshot.messages.length]);

  const displayName = snapshot.playerName || savedName || 'Jugador';

  const formatTime = (ts: number) =>
    new Date(ts).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

  const handleActivateSound = () => {
    unlockPrivateMessageAudio();
    setSoundActivated(true);
  };

  const handleAcknowledge = async () => {
    if (!snapshot.activeAlertMessage) return;
    await privateMessagingManager.acknowledgePlayerMessageRead(snapshot.activeAlertMessage.id);
    setAlertReplyText('');
  };

  const handleSendReply = async (textToSend: string, clearFn: () => void) => {
    if (!textToSend.trim()) return;
    setIsSending(true);
    setErrorText(null);
    try {
      await privateMessagingManager.sendPlayerReply(textToSend, displayName);
      clearFn();
    } catch (err: any) {
      setErrorText(err?.message || 'No se pudo enviar la respuesta.');
    } finally {
      setIsSending(false);
    }
  };

  const handleClearRevoked = () => {
    clearPersonalPlayerSession();
    privateMessagingManager.disconnectPlayerPrivateChannel();
    try {
      if (typeof window !== 'undefined' && window.location.search) {
        window.history.replaceState({}, '', '/');
        window.location.reload();
      }
    } catch {}
  };

  // Enlace revocado por el máster
  if (snapshot.status === 'revoked') {
    return (
      <div className="fixed inset-0 bg-slate-950 flex items-center justify-center p-6 select-none">
        <div className="bg-slate-900 border border-rose-600/70 rounded-2xl p-6 max-w-sm w-full text-center space-y-4 shadow-2xl">
          <div className="w-14 h-14 rounded-full bg-rose-950/80 border border-rose-500/60 flex items-center justify-center mx-auto text-rose-400">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold text-white">Enlace invalidado</h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            El máster ha regenerado tu enlace personal. Escanea el nuevo código QR del máster para volver a conectarte.
          </p>
          <button
            type="button"
            onClick={handleClearRevoked}
            className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-semibold cursor-pointer"
          >
            Entendido
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="messages-only-view"
      className="fixed inset-0 bg-slate-950 text-slate-100 flex flex-col select-none"
    >
      {/* Cabecera limpia: nombre del jugador + punto de conectado + único botón pequeño "🔔 Activar sonido" hasta activarlo */}
      <header className="px-4 py-3 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              snapshot.status === 'connected'
                ? 'bg-emerald-400 shadow-xs shadow-emerald-400/70'
                : snapshot.status === 'connecting'
                ? 'bg-amber-400 animate-pulse'
                : 'bg-rose-500'
            }`}
            title={
              snapshot.status === 'connected'
                ? 'Conectado'
                : snapshot.status === 'connecting'
                ? 'Conectando...'
                : 'Desconectado'
            }
          />
          <div className="min-w-0">
            <h1 className="text-base font-bold text-white truncate leading-tight">
              {displayName}
            </h1>
            {snapshot.tokenName && (
              <p className="text-[11px] text-slate-400 truncate">{snapshot.tokenName}</p>
            )}
          </div>
        </div>

        {!soundActivated && (
          <button
            type="button"
            onClick={handleActivateSound}
            className="px-2.5 py-1.5 rounded-lg bg-amber-950/80 hover:bg-amber-900/80 border border-amber-500/70 text-amber-200 text-xs font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
            title="Activar sonido para avisos de mensajes del máster"
          >
            <span>🔔 Activar sonido</span>
          </button>
        )}
      </header>

      {/* Lista de mensajes de la sesión (con imágenes ampliables) */}
      <main className="flex-1 overflow-y-auto p-4 space-y-3 select-text">
        {snapshot.messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 px-4 py-10 space-y-2.5">
            <Mail className="w-10 h-10 text-slate-700" />
            <p className="text-sm font-medium text-slate-400">
              Esperando mensajes del máster
            </p>
            <p className="text-xs text-slate-500 max-w-xs leading-relaxed">
              Los mensajes secretos del máster aparecerán aquí con aviso a pantalla completa.
            </p>
          </div>
        ) : (
          snapshot.messages.map((msg) => {
            const isFromMaster = msg.sender === 'master';
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isFromMaster ? 'items-start' : 'items-end'}`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm shadow space-y-2 ${
                    isFromMaster
                      ? 'bg-indigo-950/90 border border-indigo-500/50 text-slate-100 rounded-bl-xs'
                      : 'bg-emerald-700/90 text-white rounded-br-xs'
                  }`}
                >
                  <div className="text-[10px] font-bold uppercase tracking-wide opacity-80">
                    {isFromMaster ? 'Máster' : 'Tú'}
                  </div>
                  {msg.imageUrl && (
                    <button
                      type="button"
                      onClick={() => setZoomedImageUrl(msg.imageUrl!)}
                      className="block w-full overflow-hidden rounded-lg border border-white/15 bg-black/40 cursor-pointer"
                      title="Pulsa para ampliar la imagen"
                    >
                      <img
                        src={msg.imageUrl}
                        alt={msg.imageName || 'Imagen del máster'}
                        className="max-h-60 w-auto object-contain mx-auto"
                      />
                    </button>
                  )}
                  {msg.text && (
                    <p className="whitespace-pre-wrap break-words leading-relaxed text-[15px]">
                      {msg.text}
                    </p>
                  )}
                </div>
                <span className="text-[10px] text-slate-500 mt-1 px-1">
                  {formatTime(msg.timestamp)}
                </span>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </main>

      {/* Campo inferior para contestar en privado al máster */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSendReply(replyText, () => setReplyText(''));
        }}
        className="p-3 border-t border-slate-800 bg-slate-900/95 space-y-1.5 shrink-0"
      >
        {errorText && (
          <div className="text-xs text-rose-300 bg-rose-950/60 border border-rose-700/60 rounded px-2.5 py-1">
            {errorText}
          </div>
        )}
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder="Responder en privado al máster..."
            disabled={snapshot.status !== 'connected'}
            className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={isSending || snapshot.status !== 'connected' || !replyText.trim()}
            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold text-sm flex items-center gap-1.5 shrink-0 cursor-pointer"
            aria-label="Enviar respuesta privada"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </form>

      {/* Aviso a pantalla completa al llegar un mensaje nuevo */}
      {snapshot.activeAlertMessage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mensaje privado del máster"
          className="fixed inset-0 z-[100] bg-slate-950/96 backdrop-blur-md flex flex-col items-center justify-center p-5 select-none"
        >
          <div className="w-full max-w-lg bg-slate-900 border-2 border-indigo-500/80 rounded-2xl shadow-2xl shadow-indigo-950/80 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-3.5 bg-indigo-950/80 border-b border-indigo-500/40 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-indigo-200 font-bold text-sm">
                <Lock className="w-4 h-4 text-indigo-400" />
                <span>Mensaje privado del Máster</span>
              </div>
              <span className="text-[11px] text-indigo-300/80 font-mono">
                {formatTime(snapshot.activeAlertMessage.timestamp)}
              </span>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 select-text">
              {snapshot.activeAlertMessage.imageUrl && (
                <button
                  type="button"
                  onClick={() => setZoomedImageUrl(snapshot.activeAlertMessage!.imageUrl!)}
                  className="block w-full overflow-hidden rounded-xl border border-indigo-400/30 bg-black/40 cursor-pointer"
                >
                  <img
                    src={snapshot.activeAlertMessage.imageUrl}
                    alt={snapshot.activeAlertMessage.imageName || 'Imagen secreta'}
                    className="max-h-72 w-auto object-contain mx-auto"
                  />
                </button>
              )}

              {snapshot.activeAlertMessage.text && (
                <p className="text-lg sm:text-xl text-white font-medium leading-relaxed whitespace-pre-wrap break-words">
                  {snapshot.activeAlertMessage.text}
                </p>
              )}
            </div>

            <div className="p-4 border-t border-slate-800 bg-slate-950/80 space-y-3">
              <button
                type="button"
                onClick={handleAcknowledge}
                className="w-full py-3.5 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.99] text-white font-bold text-base shadow-lg flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-5 h-5" />
                <span>Entendido</span>
              </button>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSendReply(alertReplyText, () => setAlertReplyText(''));
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={alertReplyText}
                  onChange={(e) => setAlertReplyText(e.target.value)}
                  placeholder="Responder en privado al máster..."
                  className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="submit"
                  disabled={isSending || !alertReplyText.trim()}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold text-sm flex items-center gap-1 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>Enviar</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Visor ampliado de imagen */}
      {zoomedImageUrl && (
        <div
          className="fixed inset-0 z-[130] bg-black/92 flex items-center justify-center p-4 cursor-pointer"
          onClick={() => setZoomedImageUrl(null)}
        >
          <img
            src={zoomedImageUrl}
            alt="Imagen ampliada"
            className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
          />
          <button
            type="button"
            onClick={() => setZoomedImageUrl(null)}
            className="absolute top-4 right-4 p-2 rounded-full bg-slate-900/90 text-white border border-slate-700 cursor-pointer"
            aria-label="Cerrar imagen"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      )}
    </div>
  );
};
