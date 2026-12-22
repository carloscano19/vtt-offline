import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useGameStore } from '../../stores/useGameStore';
import { PixiCanvas } from '../../pixi/PixiCanvas';
import { CanvasErrorBoundary } from '../common/CanvasErrorBoundary';
import { onlineRoomManager } from '../../modules/online/onlineRoomManager';
import { audioManager } from '../../modules/audio/audioManager';
import { sfxManager } from '../../modules/audio/sfxManager';
import { attackAnimationBus } from '../../modules/combat/attackAnimations';
import { snowballBus } from '../../modules/effects/snowballEffect';
import { effectAttackBus } from '../../modules/effects/effectAttackEvents';
import { movementManager } from '../../modules/movement/movementManager';
import { movementSound } from '../../modules/movement/movementSound';
import { DicePanel } from '../dice/DicePanel';
import { DiceRollOverlay } from '../dice/DiceRollOverlay';
import { TokenSpotlightModal } from '../common/TokenSpotlightModal';
import { PartyStatusHud } from '../players/PartyStatusHud';
import { RemotePrivateMessageLayer } from './RemotePrivateMessageLayer';
import {
  clearPersonalPlayerSession,
  loadPersonalPlayerSession,
  privateMessagingManager,
  savePersonalPlayerSession,
  type PlayerPrivateSnapshot
} from '../../modules/online/privateMessagingManager';
import { Maximize2, Minimize2, Volume2, VolumeX, Crosshair, User, AlertCircle, Wifi, WifiOff, Dices, Pause, CheckCircle2, Mail, MessageSquare } from 'lucide-react';

interface RemotePlayerAppProps {
  roomCode: string;
  initialSecret?: string;
}

export const RemotePlayerApp: React.FC<RemotePlayerAppProps> = ({ roomCode, initialSecret }) => {
  const setGame = useGameStore((s) => s.setGame);
  const setPlayerCamera = useGameStore((s) => s.setPlayerCamera);
  const playerCamera = useGameStore((s) => s.game.playerCamera);
  const entities = useGameStore((s) => s.game.entities);
  const music = useGameStore((s) => s.game.music);
  const remotePlayersFrozen = useGameStore((s) => s.game.remotePlayersFrozen);
  const playersScreenBlackout = useGameStore((s) => Boolean(s.game.playersScreenBlackout));

  // Resolver secreto personal (de la URL ?p=... o de localStorage si coincide con la sala)
  const [personalSecret, setPersonalSecret] = useState<string | null>(() => {
    const saved = loadPersonalPlayerSession();
    if (initialSecret && initialSecret.trim()) {
      return initialSecret.trim();
    }
    if (saved && saved.roomCode === roomCode && saved.secret) {
      return saved.secret;
    }
    return null;
  });

  // En RemotePlayerApp ("Jugador remoto (con mapa)"), la preferencia guardada es con mapa (messagesOnly: false)
  // salvo que el usuario cambie explícitamente a solo mensajes desde dentro de la app.
  const [messagesOnly, setMessagesOnly] = useState<boolean>(false);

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
  const [nameInput, setNameInput] = useState(savedName);
  // Si el móvil entra con su enlace personal (?play=CÓDIGO&p=SECRETO), entra automáticamente sin pedir nombre
  const [isJoined, setIsJoined] = useState(Boolean(savedName || personalSecret));

  const [pmSnapshot, setPmSnapshot] = useState<PlayerPrivateSnapshot>(() =>
    privateMessagingManager.getPlayerSnapshot()
  );
  const [showPmDrawer, setShowPmDrawer] = useState(false);

  const [connectionStatus, setConnectionStatus] = useState<'connected' | 'connecting' | 'disconnected'>('connecting');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);
  const [showDicePanel, setShowDicePanel] = useState(false);

  const hasCenteredInitiallyRef = useRef(false);

  // Guardar enlace personal en localStorage al recibirlo para reconexión automática al reabrir la app
  useEffect(() => {
    if (!personalSecret) return;
    const prev = loadPersonalPlayerSession();
    savePersonalPlayerSession({
      roomCode,
      secret: personalSecret,
      playerName: savedName || prev?.playerName,
      tokenName: pmSnapshot.tokenName || prev?.tokenName,
      messagesOnly,
      savedAt: Date.now()
    });
  }, [roomCode, personalSecret, savedName, messagesOnly, pmSnapshot.tokenName]);

  // Conectar al canal privado exclusivo de este jugador (si tiene enlace personal)
  useEffect(() => {
    if (!personalSecret) return;

    const unsub = privateMessagingManager.onPlayerUpdate((snap) => {
      setPmSnapshot(snap);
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
        setNameInput(snap.playerName);
        setIsJoined(true);
      }
    });

    privateMessagingManager
      .connectPlayerPrivateChannel(roomCode, personalSecret, savedName || undefined)
      .catch(() => {});

    return () => {
      unsub();
      privateMessagingManager.disconnectPlayerPrivateChannel();
    };
  }, [roomCode, personalSecret]);

  const handleToggleMessagesOnly = (next: boolean) => {
    setMessagesOnly(next);
    try {
      localStorage.setItem('vtt_remote_messages_only', next ? '1' : '0');
    } catch {}
    if (personalSecret) {
      const prev = loadPersonalPlayerSession();
      savePersonalPlayerSession({
        roomCode,
        secret: personalSecret,
        playerName: savedName || prev?.playerName,
        tokenName: pmSnapshot.tokenName || prev?.tokenName,
        messagesOnly: next,
        savedAt: Date.now()
      });
    }
  };

  const handleUnlinkSession = () => {
    clearPersonalPlayerSession();
    privateMessagingManager.disconnectPlayerPrivateChannel();
    onlineRoomManager.closeRoom();
    setPersonalSecret(null);
    setMessagesOnly(false);
    try {
      localStorage.removeItem('vtt_remote_messages_only');
      if (typeof window !== 'undefined' && window.location.search) {
        window.history.replaceState({}, '', '/');
        window.location.reload();
      }
    } catch {}
  };

  // Guardar nombre y conectar
  const handleJoin = (e?: React.FormEvent, startMessagesOnly?: boolean) => {
    if (e) e.preventDefault();
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    try {
      localStorage.setItem('vtt_remote_player_name', trimmed);
    } catch {}
    if (typeof startMessagesOnly === 'boolean') {
      handleToggleMessagesOnly(startMessagesOnly);
    }
    setSavedName(trimmed);
    setIsJoined(true);
  };

  // Conectar a la sala online común (solo cuando NO estamos en modo "solo mensajes" con canal privado)
  useEffect(() => {
    if (!isJoined) return;
    if (messagesOnly && personalSecret) {
      // En modo "solo mensajes" en móvil, no hace falta cargar el mapa ni el canal común
      onlineRoomManager.closeRoom();
      return;
    }
    const effectiveName = (savedName || pmSnapshot.playerName || 'Jugador').trim();
    if (!effectiveName) return;

    onlineRoomManager.connectAsPlayer(roomCode, effectiveName).catch((err) => {
      console.error('[RemotePlayerApp] Error al conectar a la sala:', err);
      setWarningMessage('No se pudo conectar a la sala. Comprueba el código o la conexión.');
    });

    const cleanupStatus = onlineRoomManager.onConnectionStatus((status) => {
      setConnectionStatus(status);
    });

    const cleanupWarning = onlineRoomManager.onWarning((msg) => {
      setWarningMessage(msg);
      setTimeout(() => setWarningMessage(null), 5000);
    });

    const cleanupState = onlineRoomManager.onState((incomingState) => {
      setGame(incomingState);

      // Centrado inicial de cámara (en el token controlado o marco de la tele)
      if (!hasCenteredInitiallyRef.current) {
        hasCenteredInitiallyRef.current = true;
        const myToken = incomingState.entities?.find(
          (ent) => ent.type === 'token' && ent.controlledBy && ent.controlledBy.toLowerCase() === effectiveName.toLowerCase()
        );
        if (myToken) {
          setPlayerCamera({ x: myToken.x, y: myToken.y, zoom: playerCamera.zoom || 1 });
        } else if (incomingState.playerCamera) {
          setPlayerCamera(incomingState.playerCamera);
        }
      }
    });

    const cleanupPos = onlineRoomManager.onEntityPos(({ id, x, y }) => {
      useGameStore.getState().updateEntity(id, { x, y }, false);
    });

    const cleanupSfx = onlineRoomManager.onSfxPlay((payload) => {
      sfxManager.playFromRemoteEvent(payload).catch(() => {});
    });

    const cleanupAttackAnim = onlineRoomManager.onAttackAnimation((event) => {
      attackAnimationBus.emit(event);
    });

    const cleanupSnowball = onlineRoomManager.onSnowballEvent((event) => {
      snowballBus.emit(event);
    });

    const cleanupEffectAttack = onlineRoomManager.onEffectAttackEvent((event) => {
      effectAttackBus.emit(event);
    });

    return () => {
      cleanupStatus();
      cleanupWarning();
      cleanupState();
      cleanupPos();
      cleanupSfx();
      cleanupAttackAnim();
      cleanupSnowball();
      cleanupEffectAttack();
      onlineRoomManager.closeRoom();
    };
  }, [isJoined, savedName, pmSnapshot.playerName, roomCode, messagesOnly, personalSecret, setGame, setPlayerCamera]);

  // Sincronizar música
  useEffect(() => {
    if (soundEnabled && music) {
      audioManager.sync(music);
    }
  }, [soundEnabled, music]);

  const myToken = entities.find(
    (ent) => ent.type === 'token' && ent.controlledBy && ent.controlledBy.trim().toLowerCase() === savedName.trim().toLowerCase()
  );
  const isTurnEnded = Boolean(myToken?.movementState?.turnEnded);

  // Centrar cámara en el token del jugador
  const centerOnMyToken = useCallback(() => {
    if (!savedName) return;
    if (myToken) {
      setPlayerCamera({ x: myToken.x, y: myToken.y });
    } else {
      // Si aún no tiene token asignado, centrar en encuadre de la tele
      setPlayerCamera({ x: playerCamera.x, y: playerCamera.y });
    }
  }, [myToken, savedName, playerCamera, setPlayerCamera]);

  const toggleSound = () => {
    if (!soundEnabled) {
      setSoundEnabled(true);
      audioManager.init();
      if (music) audioManager.sync(music);
    } else {
      setSoundEnabled(false);
      if (music) audioManager.sync({ ...music, isPlaying: false });
    }
  };

  // Control por teclado para mover el token asignado (flechas, diagonales y Retroceso para deshacer)
  useEffect(() => {
    if (!isJoined || !savedName) return;

    const cleanupError = movementManager.onError((reason) => {
      setWarningMessage(reason);
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const isArrow = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key);
      const isDiagonal = [
        'Numpad7',
        'Numpad9',
        'Numpad1',
        'Numpad3',
        'Numpad8',
        'Numpad2',
        'Numpad4',
        'Numpad6',
        'KeyQ',
        'KeyE',
        'KeyZ',
        'KeyC'
      ].includes(e.code);
      const isUndo = e.key === 'Backspace';
      const isEnter = e.key === 'Enter';

      if (!isArrow && !isDiagonal && !isUndo && !isEnter) return;

      const currentGame = useGameStore.getState().game;

      if (currentGame.remotePlayersFrozen) {
        e.preventDefault();
        setWarningMessage('La partida está en pausa por el máster');
        movementSound.playWallBump();
        return;
      }

      const currentToken = currentGame.entities.find(
        (ent) =>
          ent.type === 'token' &&
          ent.controlledBy &&
          ent.controlledBy.trim().toLowerCase() === savedName.trim().toLowerCase()
      );

      if (!currentToken) {
        e.preventDefault();
        setWarningMessage('No tienes ningún token asignado en la mesa');
        return;
      }

      if (isEnter) {
        e.preventDefault();
        if (currentToken.movementState?.turnEnded) {
          setWarningMessage('Ya has terminado tu turno. Espera al máster');
          return;
        }
        movementManager.requestEndTurn(savedName);
        return;
      }

      if (currentToken.movementState?.turnEnded) {
        e.preventDefault();
        setWarningMessage('Turno terminado. Espera a que el máster inicie el siguiente');
        movementSound.playWallBump();
        return;
      }

      if (isUndo) {
        e.preventDefault();
        movementManager.requestUndo(currentToken.id, savedName);
        return;
      }

      e.preventDefault();

      let dx = 0;
      let dy = 0;

      if (e.key === 'ArrowUp') dy -= 1;
      if (e.key === 'ArrowDown') dy += 1;
      if (e.key === 'ArrowLeft') dx -= 1;
      if (e.key === 'ArrowRight') dx += 1;

      // Diagonales y teclado numérico (D&D 5e: 1 casilla)
      if (e.code === 'Numpad7' || e.code === 'KeyQ') {
        dx = -1;
        dy = -1;
      }
      if (e.code === 'Numpad9' || e.code === 'KeyE') {
        dx = 1;
        dy = -1;
      }
      if (e.code === 'Numpad1' || e.code === 'KeyZ') {
        dx = -1;
        dy = 1;
      }
      if (e.code === 'Numpad3' || e.code === 'KeyC') {
        dx = 1;
        dy = 1;
      }
      if (e.code === 'Numpad8') {
        dx = 0;
        dy = -1;
      }
      if (e.code === 'Numpad2') {
        dx = 0;
        dy = 1;
      }
      if (e.code === 'Numpad4') {
        dx = -1;
        dy = 0;
      }
      if (e.code === 'Numpad6') {
        dx = 1;
        dy = 0;
      }

      if (dx === 0 && dy === 0) return;

      const budget = typeof currentToken.movementBudget === 'number' ? currentToken.movementBudget : 7;
      const remaining = typeof currentToken.movementState?.remaining === 'number'
        ? currentToken.movementState.remaining
        : budget;

      if (remaining <= 0) {
        setWarningMessage('Sin casillas de movimiento restantes en este turno');
        movementSound.playWallBump();
        return;
      }

      movementManager.requestStep(currentToken.id, dx, dy, savedName);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      cleanupError();
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isJoined, savedName]);

  // Auto-descartar avisos flotantes a los 3.5 segundos
  useEffect(() => {
    if (!warningMessage) return;
    const t = setTimeout(() => {
      setWarningMessage(null);
    }, 3500);
    return () => clearTimeout(t);
  }, [warningMessage]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {}
  };

  // Pantalla de bienvenida / introducción de nombre
  if (!isJoined) {
    return (
      <div className="w-screen h-screen bg-slate-950 flex items-center justify-center p-4 select-none">
        <form
          onSubmit={handleJoin}
          className="bg-slate-900 border border-slate-700/80 rounded-xl p-6 max-w-md w-full shadow-2xl space-y-5 text-slate-200"
        >
          <div className="flex items-center gap-3 text-sky-400">
            <User className="w-6 h-6" />
            <h1 className="text-lg font-bold">Unirse a la partida</h1>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Te estás conectando a la sala en directo de tu máster. Introduce tu nombre para identificarte en la mesa.
          </p>
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300">Tu nombre o personaje:</label>
            <input
              type="text"
              autoFocus
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Ej. Zeyr, Aragorn, etc."
              maxLength={30}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500 transition-colors"
            />
          </div>
          <div className="pt-2">
            <button
              type="submit"
              disabled={!nameInput.trim()}
              className="w-full py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 font-semibold text-sm text-white shadow-lg transition-all active:scale-98 cursor-pointer"
            >
              Entrar al tablero
            </button>
          </div>
        </form>
      </div>
    );
  }

  // Modo "solo mensajes" para el móvil en mesa: pantalla limpia sin mapa ni PixiJS
  if (isJoined && messagesOnly) {
    return (
      <RemotePrivateMessageLayer
        snapshot={pmSnapshot}
        playerName={savedName || pmSnapshot.playerName || 'Jugador'}
        messagesOnly={true}
        onToggleMessagesOnly={handleToggleMessagesOnly}
        onUnlinkSession={handleUnlinkSession}
        showDrawer={false}
        onCloseDrawer={() => setShowPmDrawer(false)}
      />
    );
  }

  return (
    <div className="w-screen h-screen bg-slate-950 overflow-hidden relative select-none">
      <CanvasErrorBoundary fallbackTitle="Error en el tablero remoto">
        <PixiCanvas isMaster={false} />
      </CanvasErrorBoundary>

      {/* Barra superior de estado y controles */}
      <div className="absolute top-3 left-3 right-14 flex flex-wrap items-center gap-2 z-50 pointer-events-auto">
        {/* Indicador de conexión */}
        <div className="bg-slate-900/90 border border-slate-700/70 rounded-lg px-3 py-1.5 shadow-lg backdrop-blur-xs flex items-center gap-2 text-xs">
          {connectionStatus === 'connected' ? (
            <>
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-emerald-300 font-medium">{savedName}</span>
            </>
          ) : connectionStatus === 'connecting' ? (
            <>
              <Wifi className="w-3.5 h-3.5 text-amber-400 animate-spin" />
              <span className="text-amber-300">Conectando...</span>
            </>
          ) : (
            <>
              <WifiOff className="w-3.5 h-3.5 text-rose-400" />
              <span className="text-rose-300">Desconectado</span>
            </>
          )}
        </div>

        {/* Indicador de Pausa si el máster ha congelado la partida */}
        {remotePlayersFrozen && (
          <div className="bg-rose-950/90 border border-rose-500/80 rounded-lg px-3 py-1.5 shadow-lg backdrop-blur-xs flex items-center gap-1.5 text-xs text-rose-200 animate-pulse font-semibold">
            <Pause className="w-3.5 h-3.5 text-rose-400" />
            <span>Pausado por el máster</span>
          </div>
        )}

        {/* Botón "Centrar en mi ficha" */}
        <button
          onClick={centerOnMyToken}
          className="bg-slate-900/90 hover:bg-slate-800 border border-slate-700/70 text-slate-200 hover:text-white px-3 py-1.5 rounded-lg shadow-lg backdrop-blur-xs text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer"
          title="Centrar la cámara en tu token o en el mapa"
        >
          <Crosshair className="w-3.5 h-3.5 text-sky-400" />
          <span className="hidden sm:inline">Centrar en mi ficha</span>
        </button>

        {/* Botón Terminar Turno */}
        {myToken && (
          <button
            onClick={() => {
              if (!isTurnEnded) {
                movementManager.requestEndTurn(savedName);
              }
            }}
            disabled={isTurnEnded}
            className={`px-3 py-1.5 rounded-lg shadow-lg backdrop-blur-xs text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer border ${
              isTurnEnded
                ? 'bg-slate-800/80 border-slate-700/60 text-slate-400 cursor-not-allowed opacity-80'
                : 'bg-amber-600 hover:bg-amber-500 border-amber-400 text-white active:scale-95 shadow-amber-900/40'
            }`}
            title={isTurnEnded ? 'Turno terminado: espera al máster' : 'Terminar turno (Intro)'}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{isTurnEnded ? 'Turno terminado: espera al máster' : 'Terminar turno'}</span>
          </button>
        )}

        {/* Botón de Sonido / Autoplay */}
        <button
          onClick={toggleSound}
          className={`px-3 py-1.5 rounded-lg shadow-lg backdrop-blur-xs text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer border ${
            soundEnabled
              ? 'bg-emerald-950/80 hover:bg-emerald-900 border-emerald-600/70 text-emerald-300'
              : 'bg-slate-900/90 hover:bg-slate-800 border-slate-700/70 text-slate-300'
          }`}
          title={soundEnabled ? 'Silenciar música' : 'Activar sonido (música de la mesa)'}
        >
          {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
          <span>{soundEnabled ? 'Sonido activo' : 'Activar sonido'}</span>
        </button>

        {/* Botón Tirar Dados */}
        <button
          onClick={() => setShowDicePanel(true)}
          className="bg-slate-900/90 hover:bg-slate-800 border border-slate-700/70 text-slate-200 hover:text-white px-3 py-1.5 rounded-lg shadow-lg backdrop-blur-xs text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer"
          title="Tirar dados (d4, d6, d8, d10, d12, d20, d100)"
        >
          <Dices className="w-3.5 h-3.5 text-sky-400" />
          <span className="hidden sm:inline">Dados</span>
        </button>

        {/* Botones de mensajes privados y modo "Solo mensajes" para móvil */}
        {personalSecret && (
          <>
            <button
              type="button"
              onClick={() => setShowPmDrawer(true)}
              className="relative bg-indigo-950/90 hover:bg-indigo-900 border border-indigo-500/70 text-indigo-200 hover:text-white px-3 py-1.5 rounded-lg shadow-lg backdrop-blur-xs text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
              title="Ver historial de mensajes privados y contestar al máster"
            >
              <Mail className="w-3.5 h-3.5 text-indigo-300" />
              <span>Mensajes</span>
              {pmSnapshot.messages.length > 0 && (
                <span className="px-1.5 rounded-full bg-indigo-500 text-white text-[10px] font-bold">
                  {pmSnapshot.messages.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleToggleMessagesOnly(true)}
              className="bg-slate-900/90 hover:bg-slate-800 border border-slate-700/70 text-slate-200 hover:text-white px-2.5 py-1.5 rounded-lg shadow-lg backdrop-blur-xs text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer"
              title="Modo solo mensajes (pantalla limpia para el móvil en mesa, sin mapa)"
            >
              <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
              <span>Solo mensajes</span>
            </button>
          </>
        )}
      </div>

      {/* Botón Pantalla Completa (arriba a la derecha) */}
      <button
        onClick={toggleFullscreen}
        className="absolute top-3 right-3 p-2 bg-slate-900/70 hover:bg-slate-900 text-slate-300 hover:text-white rounded-lg border border-slate-700/60 shadow-lg backdrop-blur-xs transition-opacity opacity-40 hover:opacity-100 z-50 flex items-center gap-1.5 text-xs cursor-pointer"
        title="Alternar Pantalla Completa (F11)"
      >
        {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
      </button>

      {/* Avisos flotantes */}
      {warningMessage && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 bg-rose-950/90 border border-rose-500/70 text-rose-200 px-4 py-2 rounded-lg shadow-2xl text-xs flex items-center gap-2 z-50 backdrop-blur-xs animate-in fade-in">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{warningMessage}</span>
        </div>
      )}

      {/* Panel compacto de estado del grupo (solo PJ visibles; nunca en modo solo mensajes) */}
      <PartyStatusHud />

      {/* Overlay de dados rodando en la esquina inferior derecha */}
      <DiceRollOverlay />

      {/* Vista ampliada de token proyectada por el máster (con cierre local opcional) */}
      <TokenSpotlightModal isMaster={false} allowLocalDismiss={true} />

      {/* Panel de lanzamiento de dados */}
      <DicePanel
        isOpen={showDicePanel}
        onClose={() => setShowDicePanel(false)}
        isMaster={false}
        playerName={savedName || pmSnapshot.playerName || 'Jugador'}
      />

      {/* Mensajes privados (alerta pantalla completa + historial + revocación) */}
      {personalSecret && (
        <RemotePrivateMessageLayer
          snapshot={pmSnapshot}
          playerName={savedName || pmSnapshot.playerName || 'Jugador'}
          messagesOnly={false}
          onToggleMessagesOnly={handleToggleMessagesOnly}
          onUnlinkSession={handleUnlinkSession}
          showDrawer={showPmDrawer}
          onCloseDrawer={() => setShowPmDrawer(false)}
        />
      )}

      {/* Cubierta negra temporal ("Ocultar todo" del máster) con transición suave de 0,2 s */}
      <div
        data-testid="remote-blackout-curtain"
        aria-hidden={!playersScreenBlackout}
        className={`fixed inset-0 bg-black z-[90] transition-opacity duration-200 ${
          playersScreenBlackout
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none'
        }`}
      />
    </div>
  );
};
