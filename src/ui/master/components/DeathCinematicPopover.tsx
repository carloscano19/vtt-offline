import React, { useEffect, useState } from 'react';
import { Skull, Volume2, VolumeX } from 'lucide-react';
import {
  DEATH_CINEMATICS,
  DeathPreferences,
  DeathRemainsMode,
  GraveVariantPreference,
  loadDeathPreferences,
  resolveDeathRemainsForEntity,
  saveDeathPreferences
} from '../../../modules/combat/deathCinematics';
import { useGameStore } from '../../../stores/useGameStore';
import { useUIStore } from '../../../stores/useUIStore';
import type { DeathCinematicType } from '../../../types/game';

interface DeathCinematicPopoverProps {
  entityId: string;
  entityName?: string;
  radius?: number;
  onClose: () => void;
  /** 'above' | 'below' | 'inline' controla el posicionamiento del menú */
  placement?: 'above' | 'below' | 'inline';
}

export const DeathCinematicPopover: React.FC<DeathCinematicPopoverProps> = ({
  entityId,
  entityName,
  radius,
  onClose,
  placement = 'below'
}) => {
  const killTokenWithCinematic = useGameStore((s) => s.killTokenWithCinematic);
  const targetEntity = useGameStore((s) => s.game.entities.find((e) => e.id === entityId));
  const addToast = useUIStore((s) => s.addToast);
  const [prefs, setPrefs] = useState<DeathPreferences>(() => loadDeathPreferences());

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc, true);
    return () => window.removeEventListener('keydown', handleEsc, true);
  }, [onClose]);

  const updatePref = (partial: Partial<DeathPreferences>) => {
    const next = saveDeathPreferences(partial);
    setPrefs(next);
  };

  const handleSelectCinematic = (type: DeathCinematicType, label: string) => {
    const remainsMode = resolveDeathRemainsForEntity(targetEntity, prefs);
    killTokenWithCinematic(entityId, type, {
      removeToken: prefs.removeToken,
      leaveDecal: remainsMode === 'blood',
      remainsMode,
      soundEnabled: prefs.soundEnabled,
      cameraShake: prefs.cameraShake,
      radius
    });
    addToast(`${entityName || 'Token'}: ${label} (Ctrl+Z para deshacer)`, 'info', 2500);
    onClose();
  };

  const positionClass =
    placement === 'inline'
      ? 'w-full'
      : placement === 'above'
      ? 'absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-60 z-50'
      : 'absolute top-full left-1/2 -translate-x-1/2 mt-2 w-60 z-50';

  return (
    <div
      className={`${positionClass} bg-slate-900/95 border border-rose-500/40 rounded-lg p-2 shadow-2xl backdrop-blur-md text-slate-200 select-none animate-in fade-in zoom-in-95 duration-150`}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation();
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation();
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between px-1 pb-1.5 mb-1.5 border-b border-slate-700/70">
        <div className="flex items-center gap-1.5 text-[11px] font-bold text-rose-300 uppercase tracking-wide">
          <Skull className="w-3.5 h-3.5 text-rose-400" />
          <span>Cinemática de muerte</span>
        </div>
        <button
          type="button"
          onClick={() => updatePref({ soundEnabled: !prefs.soundEnabled })}
          className={`p-1 rounded transition-colors ${
            prefs.soundEnabled
              ? 'text-emerald-400 hover:bg-slate-800'
              : 'text-slate-500 hover:text-slate-300 hover:bg-slate-800'
          }`}
          title={prefs.soundEnabled ? 'Sonido activado' : 'Sonido silenciado'}
        >
          {prefs.soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
        </button>
      </div>

      <div className="space-y-1 max-h-64 overflow-y-auto pr-0.5">
        {DEATH_CINEMATICS.map((item) => (
          <button
            key={item.type}
            type="button"
            onClick={() => handleSelectCinematic(item.type, item.label)}
            className="w-full text-left px-2 py-1.5 rounded-md bg-slate-800/70 hover:bg-rose-950/60 border border-slate-700/60 hover:border-rose-500/50 transition-colors flex items-center gap-2 group cursor-pointer"
          >
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0 ring-2 ring-slate-900"
              style={{ backgroundColor: item.accentHex }}
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-100 group-hover:text-white leading-tight truncate">
                {item.label}
              </div>
              <div className="text-[10px] text-slate-400 leading-tight truncate">
                {item.description}
              </div>
            </div>
          </button>
        ))}
      </div>

      <div className="mt-2 pt-2 border-t border-slate-700/70 space-y-1.5 px-1">
        <label className="flex items-center justify-between gap-2 text-[11px] text-slate-300 cursor-pointer hover:text-white">
          <span>Eliminar token al terminar</span>
          <input
            type="checkbox"
            checked={prefs.removeToken}
            onChange={(e) => updatePref({ removeToken: e.target.checked })}
            className="w-3.5 h-3.5 accent-rose-500 cursor-pointer"
          />
        </label>
        <div className="space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            Restos al morir
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
            <span className="shrink-0">Enemigos</span>
            <div className="flex items-center gap-0.5 bg-slate-950/80 border border-slate-700/80 rounded p-0.5">
              {([
                ['blood', 'Sangre'],
                ['grave', 'Tumba'],
                ['none', 'Nada']
              ] as [DeathRemainsMode, string][]).map(([mode, lbl]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => updatePref({ enemyRemains: mode })}
                  aria-pressed={prefs.enemyRemains === mode}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                    prefs.enemyRemains === mode
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
          {prefs.enemyRemains === 'grave' && (
            <div className="flex items-center justify-between gap-2 pl-2 text-[10px] text-slate-400">
              <span className="shrink-0">Tipo de tumba</span>
              <div className="flex items-center gap-0.5 bg-slate-950/80 border border-slate-700/80 rounded p-0.5">
                {([
                  ['cross', 'Cruz'],
                  ['headstone', 'Lápida'],
                  ['mixed', 'Variado']
                ] as [GraveVariantPreference, string][]).map(([variant, lbl]) => (
                  <button
                    key={variant}
                    type="button"
                    onClick={() => updatePref({ enemyGraveVariant: variant })}
                    aria-pressed={prefs.enemyGraveVariant === variant}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                      prefs.enemyGraveVariant === variant
                        ? 'bg-rose-600/85 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
            <span className="shrink-0">PJ</span>
            <div className="flex items-center gap-0.5 bg-slate-950/80 border border-slate-700/80 rounded p-0.5">
              {([
                ['blood', 'Sangre'],
                ['grave', 'Tumba'],
                ['none', 'Nada']
              ] as [DeathRemainsMode, string][]).map(([mode, lbl]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => updatePref({ playerRemains: mode })}
                  aria-pressed={prefs.playerRemains === mode}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                    prefs.playerRemains === mode
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
          {prefs.playerRemains === 'grave' && (
            <div className="flex items-center justify-between gap-2 pl-2 text-[10px] text-slate-400">
              <span className="shrink-0">Tipo de tumba</span>
              <div className="flex items-center gap-0.5 bg-slate-950/80 border border-slate-700/80 rounded p-0.5">
                {([
                  ['cross', 'Cruz'],
                  ['headstone', 'Lápida'],
                  ['mixed', 'Variado']
                ] as [GraveVariantPreference, string][]).map(([variant, lbl]) => (
                  <button
                    key={variant}
                    type="button"
                    onClick={() => updatePref({ playerGraveVariant: variant })}
                    aria-pressed={prefs.playerGraveVariant === variant}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                      prefs.playerGraveVariant === variant
                        ? 'bg-sky-600/85 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <label className="flex items-center justify-between gap-2 text-[11px] text-slate-300 cursor-pointer hover:text-white">
          <span>Temblor de cámara</span>
          <input
            type="checkbox"
            checked={prefs.cameraShake}
            onChange={(e) => updatePref({ cameraShake: e.target.checked })}
            className="w-3.5 h-3.5 accent-rose-500 cursor-pointer"
          />
        </label>
      </div>
    </div>
  );
};
