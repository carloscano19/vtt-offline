import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { X, Copy, Check, RefreshCw, QrCode, Globe, ShieldCheck, AlertTriangle } from 'lucide-react';
import { useUIStore } from '../../../stores/useUIStore';
import { useGameStore } from '../../../stores/useGameStore';
import { onlineRoomManager } from '../../../modules/online/onlineRoomManager';
import {
  buildPersonalPlayerUrl,
  getSavedMasterRoomCode,
  normalizePlayerKey,
  privateMessagingManager,
  saveMasterRoomCode
} from '../../../modules/online/privateMessagingManager';

export const PlayerLinkQrModal: React.FC = () => {
  const target = useUIStore((s) => s.playerLinkModalTarget);
  const closeModal = useUIStore((s) => s.closePlayerLinkModal);
  const addToast = useUIStore((s) => s.addToast);

  const [roomCode, setRoomCode] = useState<string | null>(onlineRoomManager.getRoomCode());
  const [secret, setSecret] = useState<string>('');
  const [messagesOnly, setMessagesOnly] = useState<boolean>(true); // Por defecto: "Solo mensajes" (&m=1)
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [isConnected, setIsConnected] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isOpeningRoom, setIsOpeningRoom] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setErrorMsg(null);
    setConfirmRegenerate(false);
    setMessagesOnly(true);
    const activeCode = onlineRoomManager.getRoomCode();
    setRoomCode(activeCode);

    const rec = privateMessagingManager.getOrCreatePlayerSecret(target.playerName);
    setSecret(rec.secret);

    if (activeCode) {
      privateMessagingManager.syncMasterChannels(activeCode, [
        { playerName: target.playerName, tokenName: target.tokenName }
      ]);
    }

    const playerKey = normalizePlayerKey(target.playerName);
    const unsub = privateMessagingManager.onMasterUpdate((snap) => {
      setIsConnected(snap.connectedPlayerKeys.includes(playerKey));
      if (snap.roomCode) setRoomCode(snap.roomCode);
    });

    const unsubStatus = onlineRoomManager.onConnectionStatus(() => {
      setRoomCode(onlineRoomManager.getRoomCode());
    });

    return () => {
      unsub();
      unsubStatus();
    };
  }, [target]);

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://vtt-offline.vercel.app';
  const personalUrl =
    roomCode && secret ? buildPersonalPlayerUrl(origin, roomCode, secret, messagesOnly) : '';

  useEffect(() => {
    if (!personalUrl) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(personalUrl, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' }
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [personalUrl]);

  if (!target) return null;

  const handleOpenRoomNow = async () => {
    setIsOpeningRoom(true);
    setErrorMsg(null);
    try {
      const saved = getSavedMasterRoomCode() || undefined;
      const code = await onlineRoomManager.openRoom(saved);
      saveMasterRoomCode(code);
      useGameStore.getState().setOnlineRoomOpen(true);
      onlineRoomManager.broadcastState(useGameStore.getState().game, true);
      setRoomCode(code);
      privateMessagingManager.syncMasterChannels(code, [
        { playerName: target.playerName, tokenName: target.tokenName }
      ]);
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo abrir la Sala Online.');
    } finally {
      setIsOpeningRoom(false);
    }
  };

  const handleCopy = async () => {
    if (!personalUrl) return;
    try {
      await navigator.clipboard.writeText(personalUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      addToast('No se pudo copiar automáticamente; selecciónalo manualmente.', 'warning', 3000);
    }
  };

  const handleRegenerate = async () => {
    setIsRegenerating(true);
    setErrorMsg(null);
    try {
      const fresh = await privateMessagingManager.regeneratePlayerSecret(
        target.playerName,
        target.tokenName
      );
      setSecret(fresh.secret);
      setConfirmRegenerate(false);
      addToast(`Enlace regenerado para ${target.playerName}. El anterior queda invalidado.`, 'info', 3500);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error al regenerar el enlace.');
    } finally {
      setIsRegenerating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/75 backdrop-blur-xs flex items-center justify-center z-[70] p-4 select-none"
      onClick={closeModal}
    >
      <div
        className="bg-slate-900 border border-slate-700 rounded-xl p-5 max-w-md w-full shadow-2xl text-slate-200 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2 min-w-0">
            <QrCode className="w-5 h-5 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white truncate">
                Enlace del jugador · {target.playerName}
              </h2>
              {target.tokenName && (
                <p className="text-[11px] text-slate-400 truncate">Personaje: {target.tokenName}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="text-slate-400 hover:text-white p-1 rounded hover:bg-slate-800 cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Estado de conexión */}
        <div className="flex items-center justify-between bg-slate-950/70 border border-slate-800 rounded-lg px-3 py-2 text-xs">
          <span className="text-slate-400">Estado del móvil</span>
          <span className="flex items-center gap-1.5 font-semibold">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isConnected ? 'bg-emerald-400 shadow-sm shadow-emerald-400/70' : 'bg-slate-600'
              }`}
            />
            <span className={isConnected ? 'text-emerald-300' : 'text-slate-400'}>
              {isConnected ? 'Conectado en privado' : 'Desconectado'}
            </span>
          </span>
        </div>

        {errorMsg && (
          <div className="bg-rose-950/70 border border-rose-600/60 rounded-lg p-2.5 text-xs text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {!roomCode ? (
          <div className="space-y-3 text-center py-3">
            <p className="text-xs text-slate-300 leading-relaxed">
              Para generar el QR y el enlace personal de <strong>{target.playerName}</strong>, primero debes abrir la Sala Online.
            </p>
            <button
              type="button"
              onClick={handleOpenRoomNow}
              disabled={isOpeningRoom}
              className="w-full py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <Globe className="w-4 h-4" />
              <span>{isOpeningRoom ? 'Abriendo Sala Online...' : 'Abrir Sala Online ahora'}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Selector de tipo de enlace: Solo mensajes (por defecto, &m=1) o Jugador remoto (con mapa) */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-400">Tipo de enlace para el móvil:</label>
              <div className="grid grid-cols-2 gap-1.5 bg-slate-950 p-1 rounded-lg border border-slate-800">
                <button
                  type="button"
                  onClick={() => setMessagesOnly(true)}
                  className={`py-2 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    messagesOnly
                      ? 'bg-indigo-600 text-white shadow'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                  }`}
                >
                  Solo mensajes
                </button>
                <button
                  type="button"
                  onClick={() => setMessagesOnly(false)}
                  className={`py-2 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    !messagesOnly
                      ? 'bg-sky-600 text-white shadow'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                  }`}
                >
                  Jugador remoto (con mapa)
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                {messagesOnly
                  ? 'Enlace con &m=1: pantalla limpia tipo chat para móviles en la mesa, sin cargar el mapa.'
                  : 'Vista completa con mapa interactivo, dados y mensajes privados.'}
              </p>
            </div>

            {/* Código QR */}
            <div className="flex flex-col items-center">
              <div className="bg-white p-3 rounded-xl shadow-lg">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={`Código QR personal de ${target.playerName}`}
                    className="w-52 h-52 block"
                  />
                ) : (
                  <div className="w-52 h-52 flex items-center justify-center text-slate-500 text-xs">
                    Generando QR...
                  </div>
                )}
              </div>
              <p className="text-[11px] text-slate-400 mt-2 text-center">
                Escanea con el móvil de <strong>{target.playerName}</strong>. El móvil guardará su acceso y se reconectará solo al reabrir la app.
              </p>
            </div>

            {/* Enlace personal copiable */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-400">Enlace personal (solo para este jugador):</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={personalUrl}
                  aria-label="Enlace personal del jugador"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-[11px] text-sky-300 font-mono select-all focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleCopy}
                  className="px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shrink-0 flex items-center gap-1.5 cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copiado' : 'Copiar'}</span>
                </button>
              </div>
            </div>

            {/* Nota de privacidad */}
            <div className="bg-emerald-950/30 border border-emerald-800/50 rounded-lg p-2.5 text-[11px] text-emerald-200/90 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>
                Este enlace incluye un secreto privado exclusivo. Nunca se envía por el canal común ni se ve en la tele ni en otros jugadores.
              </span>
            </div>

            {/* Regenerar enlace (invalida el anterior) */}
            <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-2">
              {!confirmRegenerate ? (
                <button
                  type="button"
                  onClick={() => setConfirmRegenerate(true)}
                  className="px-3 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/80 border border-rose-700/60 text-rose-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  title="Crea un secreto nuevo e invalida el enlace anterior (por ejemplo, si se pierde un móvil)"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Regenerar enlace</span>
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleRegenerate}
                    disabled={isRegenerating}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                  >
                    {isRegenerating ? 'Regenerando...' : 'Sí, invalidar el anterior'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRegenerate(false)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={closeModal}
                className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
