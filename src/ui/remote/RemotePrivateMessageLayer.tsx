import React, { useEffect, useRef, useState } from 'react';
import {
  Mail,
  Send,
  CheckCircle2,
  X,
  Lock,
  Map as MapIcon,
  LogOut,
  Wifi,
  WifiOff,
  ShieldAlert
} from 'lucide-react';
import {
  privateMessagingManager,
  type PlayerPrivateSnapshot
} from '../../modules/online/privateMessagingManager';

interface RemotePrivateMessageLayerProps {
  snapshot: PlayerPrivateSnapshot;
  playerName: string;
  messagesOnly: boolean;
  onToggleMessagesOnly: (next: boolean) => void;
  onUnlinkSession: () => void;
  showDrawer: boolean;
  onCloseDrawer: () => void;
}

export const RemotePrivateMessageLayer: React.FC<RemotePrivateMessageLayerProps> = ({
  snapshot,
  playerName,
  messagesOnly,
  onToggleMessagesOnly,
  onUnlinkSession,
  showDrawer,
  onCloseDrawer
}) => {
  const [replyText, setReplyText] = useState('');
  const [alertReplyText, setAlertReplyText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [zoomedImageUrl, setZoomedImageUrl] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if ((messagesOnly || showDrawer) && listEndRef.current) {
      listEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messagesOnly, showDrawer, snapshot.messages.length]);

  const formatTime = (ts: number) =>
    new Date(ts).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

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
      await privateMessagingManager.sendPlayerReply(textToSend, playerName);
      clearFn();
    } catch (err: any) {
      setErrorText(err?.message || 'No se pudo enviar la respuesta.');
    } finally {
      setIsSending(false);
    }
  };

  // Pantalla de enlace revocado por el máster
  if (snapshot.status === 'revoked') {
    return (
      <div className="fixed inset-0 z-[120] bg-slate-950 flex items-center justify-center p-6 select-none">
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
            onClick={onUnlinkSession}
            className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-semibold cursor-pointer"
          >
            Entendido
          </button>
        </div>
      </div>
    );
  }

  const renderMessageHistory = () => (
    <div className="flex-1 overflow-y-auto p-4 space-y-3 select-text">
      {snapshot.messages.length === 0 ? (
        <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 px-4 py-10 space-y-2.5">
          <Mail className="w-10 h-10 text-slate-700" />
          <p className="text-sm font-medium text-slate-400">
            Sin mensajes privados todavía
          </p>
          <p className="text-xs text-slate-500 max-w-xs leading-relaxed">
            Cuando el máster te envíe un secreto, aparecerá aquí a pantalla completa con sonido y vibración. También puedes escribirle abajo en privado.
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
                  {isFromMaster ? '🔒 Máster (privado)' : 'Tú'}
                </div>
                {msg.imageUrl && (
                  <button
                    type="button"
                    onClick={() => setZoomedImageUrl(msg.imageUrl!)}
                    className="block w-full overflow-hidden rounded-lg border border-white/15 bg-black/40 cursor-pointer"
                  >
                    <img
                      src={msg.imageUrl}
                      alt={msg.imageName || 'Imagen privada'}
                      className="max-h-56 w-auto object-contain mx-auto"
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
    </div>
  );

  const renderReplyComposer = () => (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        handleSendReply(replyText, () => setReplyText(''));
      }}
      className="p-3 border-t border-slate-800 bg-slate-950/90 space-y-1.5"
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
          className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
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
  );

  return (
    <>
      {/* 1. MODO "SOLO MENSAJES" PARA MÓVIL EN MESA */}
      {messagesOnly && (
        <div className="fixed inset-0 z-40 bg-slate-950 text-slate-100 flex flex-col select-none">
          <header className="px-4 py-3 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {snapshot.status === 'connected' ? (
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                ) : snapshot.status === 'connecting' ? (
                  <Wifi className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
                ) : (
                  <WifiOff className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <h1 className="text-base font-bold text-white truncate">
                  {snapshot.playerName || playerName || 'Jugador'}
                </h1>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {snapshot.tokenName ? `PJ: ${snapshot.tokenName} · ` : ''}
                Modo solo mensajes
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onToggleMessagesOnly(false)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                title="Cambiar a la vista del mapa"
              >
                <MapIcon className="w-3.5 h-3.5" />
                <span>Ver mapa</span>
              </button>
              <button
                type="button"
                onClick={onUnlinkSession}
                className="p-2 rounded-lg bg-slate-800 hover:bg-rose-950 border border-slate-700 text-slate-400 hover:text-rose-300 cursor-pointer"
                title="Desvincular este dispositivo"
                aria-label="Desvincular este dispositivo"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </header>

          {renderMessageHistory()}
          {renderReplyComposer()}
        </div>
      )}

      {/* 2. PANEL DESPLEGABLE DE HISTORIAL (EN MODO MAPA) */}
      {!messagesOnly && showDrawer && (
        <div
          className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-xs flex justify-end select-none"
          onClick={onCloseDrawer}
        >
          <div
            className="w-full max-w-md h-full bg-slate-900 border-l border-slate-700 shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Lock className="w-4 h-4 text-indigo-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-white truncate">
                    Mensajes privados
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Solo entre el máster y tú · No se guardan
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onCloseDrawer();
                    onToggleMessagesOnly(true);
                  }}
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-indigo-300 text-[11px] font-semibold cursor-pointer"
                  title="Ocultar el mapa y dejar la pantalla limpia solo para mensajes"
                >
                  Solo mensajes
                </button>
                <button
                  type="button"
                  onClick={onCloseDrawer}
                  className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                  aria-label="Cerrar historial"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {renderMessageHistory()}
            {renderReplyComposer()}
          </div>
        </div>
      )}

      {/* 3. ALERTA A PANTALLA COMPLETA AL RECIBIR MENSAJE PRIVADO DEL MÁSTER */}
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
              {/* Botón principal "Entendido" (confirma Leído al máster) */}
              <button
                type="button"
                onClick={handleAcknowledge}
                className="w-full py-3.5 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.99] text-white font-bold text-base shadow-lg flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-5 h-5" />
                <span>Entendido</span>
              </button>

              {/* Respuesta rápida en privado al máster */}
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

      {/* 4. Visor ampliado de imagen adjunta */}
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
    </>
  );
};
