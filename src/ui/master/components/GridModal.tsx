import React, { useState } from 'react';
import { useGameStore } from '../../../stores/useGameStore';
import { X, Grid } from 'lucide-react';
import { getZoomSensitivity, setZoomSensitivity } from '../../../modules/settings/zoomSensitivity';
import {
  getMasterSpotlightDefaultRotation,
  setMasterSpotlightDefaultRotation,
  SpotlightRotation
} from '../../../modules/settings/spotlightOrientation';
import { EyeDropperButton } from '../../common/EyeDropperButton';
import {
  DeathPreferences,
  DeathRemainsMode,
  GraveVariantPreference,
  loadDeathPreferences,
  saveDeathPreferences
} from '../../../modules/combat/deathCinematics';

interface GridModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const GridModal: React.FC<GridModalProps> = ({ isOpen, onClose }) => {
  const grid = useGameStore((s) => s.game.grid);
  const setGridConfig = useGameStore((s) => s.setGridConfig);
  const tokenNameVisibility = useGameStore((s) => s.game.tokenNameVisibility ?? 'master_only');
  const setTokenNameVisibility = useGameStore((s) => s.setTokenNameVisibility);
  const tokenStatusPosition = useGameStore((s) => s.game.tokenStatusPosition ?? 'center');
  const setTokenStatusPosition = useGameStore((s) => s.setTokenStatusPosition);
  const showPartyStatusToPlayers = useGameStore((s) => s.game.showPartyStatusToPlayers !== false);
  const setShowPartyStatusToPlayers = useGameStore((s) => s.setShowPartyStatusToPlayers);
  const statusAnimationsEnabled = useGameStore((s) => s.game.statusAnimationsEnabled !== false);
  const setStatusAnimationsEnabled = useGameStore((s) => s.setStatusAnimationsEnabled);
  const statusAnimationsIntensity = useGameStore((s) => s.game.statusAnimationsIntensity ?? 'medium');
  const setStatusAnimationsIntensity = useGameStore((s) => s.setStatusAnimationsIntensity);
  const attackAnimationsEnabled = useGameStore((s) => s.game.attackAnimationsEnabled !== false);
  const setAttackAnimationsEnabled = useGameStore((s) => s.setAttackAnimationsEnabled);
  const [zoomSensitivity, setZoomSensState] = useState(() => getZoomSensitivity());
  const [spotlightRotation, setSpotlightRotationState] = useState<SpotlightRotation>(() =>
    getMasterSpotlightDefaultRotation()
  );
  const [deathPrefs, setDeathPrefs] = useState<DeathPreferences>(() => loadDeathPreferences());
  const updateDeathPrefs = (partial: Partial<DeathPreferences>) => {
    setDeathPrefs(saveDeathPreferences(partial));
  };

  const handleSensitivityChange = (val: number) => {
    setZoomSensState(val);
    setZoomSensitivity(val);
  };

  const handleSpotlightRotationChange = (val: SpotlightRotation) => {
    setSpotlightRotationState(val);
    setMasterSpotlightDefaultRotation(val);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 select-none p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-lg shadow-2xl w-96 max-h-[90vh] overflow-y-auto p-5 text-slate-200 space-y-4">
        {/* Cabecera */}
        <div className="flex items-center justify-between border-b border-slate-700/80 pb-3">
          <div className="flex items-center gap-2">
            <Grid className="w-5 h-5 text-sky-400" />
            <h3 className="font-semibold text-sm text-white">Configuración de Cuadrícula</h3>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tamaño de casilla */}
        <div className="space-y-1.5">
          <div className="flex justify-between text-xs">
            <span className="text-slate-400">Tamaño de casilla</span>
            <span className="font-mono text-sky-400 font-medium">{grid.size} px</span>
          </div>
          <input
            type="range"
            min="25"
            max="200"
            value={grid.size}
            onChange={(e) => setGridConfig({ size: parseInt(e.target.value) || 70 })}
            className="w-full accent-sky-500 cursor-pointer"
          />
          <p className="text-[10px] text-slate-500">
            Al cambiar el tamaño, todos los mapas se reescalan automáticamente para mantenerse alineados.
          </p>
        </div>

        {/* Color y Opacidad */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs text-slate-400 block">Color de línea</label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={grid.color}
                onChange={(e) => setGridConfig({ color: e.target.value })}
                className="w-8 h-8 rounded border border-slate-700 cursor-pointer bg-transparent"
              />
              <EyeDropperButton onColorSelect={(color) => setGridConfig({ color })} />
              <span className="text-xs font-mono">{grid.color}</span>
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-xs text-slate-400">
              <span>Opacidad</span>
              <span className="font-mono">{Math.round(grid.opacity * 100)}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={grid.opacity}
              onChange={(e) => setGridConfig({ opacity: parseFloat(e.target.value) })}
              className="w-full accent-sky-500 cursor-pointer mt-2"
            />
          </div>
        </div>

        {/* Interruptor destacado de Ajuste a Cuadrícula (Snap) */}
        <div className={`p-3 rounded-lg border transition-all ${
          grid.snapToGrid 
            ? 'bg-sky-950/40 border-sky-500/50 shadow-sm shadow-sky-950/30' 
            : 'bg-slate-800/40 border-slate-700/60'
        }`}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-white">Ajustar a la cuadrícula (Snap)</span>
                <span className={`px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider rounded ${
                  grid.snapToGrid 
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30' 
                    : 'bg-slate-700/60 text-slate-400 border border-slate-600/40'
                }`}>
                  {grid.snapToGrid ? 'Activo' : 'Desactivado'}
                </span>
              </div>
              <p className="text-[10px] text-slate-400 mt-1 leading-snug">
                Alinea fichas y puertas al soltar. Mantén <span className="font-semibold text-sky-300 bg-slate-800 px-1 py-0.5 rounded border border-slate-600/60">Alt</span> al soltar para colocar sin ajuste.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={grid.snapToGrid}
              onClick={() => setGridConfig({ snapToGrid: !grid.snapToGrid })}
              className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                grid.snapToGrid ? 'bg-sky-500' : 'bg-slate-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                  grid.snapToGrid ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Interruptor Visibilidad de Líneas */}
        <div className="pt-1">
          <label className="flex items-center justify-between text-xs cursor-pointer p-1.5 rounded hover:bg-slate-800/40">
            <span className="text-slate-300">Mostrar líneas de cuadrícula</span>
            <input
              type="checkbox"
              checked={grid.visible}
              onChange={(e) => setGridConfig({ visible: e.target.checked })}
              className="w-4 h-4 accent-sky-500 cursor-pointer"
            />
          </label>
        </div>

        {/* Casilla: Las paredes bloquean el movimiento */}
        <div className="pt-1">
          <label className="flex items-center justify-between text-xs cursor-pointer p-1.5 rounded hover:bg-slate-800/40">
            <div>
              <span className="text-slate-300 font-medium block">Las paredes bloquean el movimiento</span>
              <span className="text-[10px] text-slate-500 block">Impide atravesar muros con flechas o al arrastrar (desactivado por defecto)</span>
            </div>
            <input
              type="checkbox"
              checked={grid.wallsBlockMovement ?? false}
              onChange={(e) => setGridConfig({ wallsBlockMovement: e.target.checked })}
              className="w-4 h-4 accent-sky-500 cursor-pointer ml-3 shrink-0"
            />
          </label>
        </div>

        {/* Nombres de los tokens */}
        <div className="pt-2 border-t border-slate-700/80 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300 font-medium">Nombres de los tokens</span>
          </div>
          <select
            value={tokenNameVisibility}
            onChange={(e) => setTokenNameVisibility(e.target.value as any)}
            className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-sky-500 cursor-pointer"
          >
            <option value="all">Todos (visibles en todas las pantallas)</option>
            <option value="master_only">Solo máster (por defecto)</option>
            <option value="none">Ninguno (ocultos en todas las pantallas)</option>
          </select>
          <p className="text-[10px] text-slate-500">
            Controla qué pantallas muestran los nombres de los tokens sobre el tablero.
          </p>
        </div>

        {/* Posición de estados en los tokens */}
        <div className="pt-2 border-t border-slate-700/80 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300 font-medium">Estados sobre los tokens</span>
          </div>
          <select
            value={tokenStatusPosition}
            onChange={(e) => setTokenStatusPosition(e.target.value as any)}
            className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-sky-500 cursor-pointer"
          >
            <option value="center">Sobre el token (grande, por defecto)</option>
            <option value="above">Arriba del token</option>
          </select>
          <p className="text-[10px] text-slate-500">
            Muestra los estados grandes en el centro del token para verlos bien en pantalla o TV, o arriba del borde.
          </p>
        </div>

        {/* Animaciones de estado sobre tokens */}
        <div className="pt-2 border-t border-slate-700/80 space-y-2">
          <label className="flex items-center justify-between text-xs cursor-pointer p-1.5 rounded hover:bg-slate-800/40">
            <div>
              <span className="text-slate-300 font-medium block">Animaciones de estado</span>
              <span className="text-[10px] text-slate-500 block">
                Efectos visuales en bucle sobre tokens (Aturdido, Congelado, Dormido, Enamorado, Envenenado, Quemado, Sangrando).
              </span>
            </div>
            <input
              type="checkbox"
              aria-label="Animaciones de estado"
              checked={statusAnimationsEnabled}
              onChange={(e) => setStatusAnimationsEnabled(e.target.checked)}
              className="w-4 h-4 accent-sky-500 cursor-pointer ml-3 shrink-0"
            />
          </label>
          <div className="space-y-1 px-1.5">
            <label
              htmlFor="status-animations-intensity"
              className="text-[11px] text-slate-400 block"
            >
              Intensidad de animaciones de estado
            </label>
            <select
              id="status-animations-intensity"
              aria-label="Intensidad de animaciones de estado"
              value={statusAnimationsIntensity}
              disabled={!statusAnimationsEnabled}
              onChange={(e) => setStatusAnimationsIntensity(e.target.value as 'low' | 'medium' | 'high')}
              className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-sky-500 disabled:opacity-45 cursor-pointer"
            >
              <option value="low">Baja</option>
              <option value="medium">Media (por defecto)</option>
              <option value="high">Alta</option>
            </select>
          </div>
          <label className="flex items-center justify-between text-xs cursor-pointer p-1.5 rounded hover:bg-slate-800/40">
            <div>
              <span className="text-slate-300 font-medium block">Animaciones de ataque</span>
              <span className="text-[10px] text-slate-500 block">
                Efectos visuales con sonido (espada, mazo, puño, flecha y hechizo) al pulsar Animar ataque.
              </span>
            </div>
            <input
              type="checkbox"
              aria-label="Animaciones de ataque"
              checked={attackAnimationsEnabled}
              onChange={(e) => setAttackAnimationsEnabled(e.target.checked)}
              className="w-4 h-4 accent-sky-500 cursor-pointer ml-3 shrink-0"
            />
          </label>
          <div className="pt-1.5 px-1.5 space-y-1.5">
            <span className="text-slate-300 font-medium text-xs block">Restos al morir</span>
            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
              <span>Enemigos</span>
              <div className="flex items-center gap-0.5 bg-slate-950/80 border border-slate-700/80 rounded p-0.5">
                {([
                  ['blood', 'Sangre'],
                  ['grave', 'Tumba'],
                  ['none', 'Nada']
                ] as [DeathRemainsMode, string][]).map(([mode, lbl]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => updateDeathPrefs({ enemyRemains: mode })}
                    aria-pressed={deathPrefs.enemyRemains === mode}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                      deathPrefs.enemyRemains === mode
                        ? 'bg-rose-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            {deathPrefs.enemyRemains === 'grave' && (
              <div className="flex items-center justify-between gap-2 pl-3 text-[10px] text-slate-400">
                <span>Tipo de tumba</span>
                <div className="flex items-center gap-0.5 bg-slate-950/80 border border-slate-700/80 rounded p-0.5">
                  {([
                    ['cross', 'Cruz'],
                    ['headstone', 'Lápida'],
                    ['mixed', 'Variado']
                  ] as [GraveVariantPreference, string][]).map(([variant, lbl]) => (
                    <button
                      key={variant}
                      type="button"
                      onClick={() => updateDeathPrefs({ enemyGraveVariant: variant })}
                      aria-pressed={deathPrefs.enemyGraveVariant === variant}
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                        deathPrefs.enemyGraveVariant === variant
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
              <span>PJ</span>
              <div className="flex items-center gap-0.5 bg-slate-950/80 border border-slate-700/80 rounded p-0.5">
                {([
                  ['blood', 'Sangre'],
                  ['grave', 'Tumba'],
                  ['none', 'Nada']
                ] as [DeathRemainsMode, string][]).map(([mode, lbl]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => updateDeathPrefs({ playerRemains: mode })}
                    aria-pressed={deathPrefs.playerRemains === mode}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                      deathPrefs.playerRemains === mode
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            {deathPrefs.playerRemains === 'grave' && (
              <div className="flex items-center justify-between gap-2 pl-3 text-[10px] text-slate-400">
                <span>Tipo de tumba</span>
                <div className="flex items-center gap-0.5 bg-slate-950/80 border border-slate-700/80 rounded p-0.5">
                  {([
                    ['cross', 'Cruz'],
                    ['headstone', 'Lápida'],
                    ['mixed', 'Variado']
                  ] as [GraveVariantPreference, string][]).map(([variant, lbl]) => (
                    <button
                      key={variant}
                      type="button"
                      onClick={() => updateDeathPrefs({ playerGraveVariant: variant })}
                      aria-pressed={deathPrefs.playerGraveVariant === variant}
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                        deathPrefs.playerGraveVariant === variant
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
        </div>

        {/* Estado del grupo en TV y jugadores remotos */}
        <div className="pt-2 border-t border-slate-700/80">
          <label className="flex items-center justify-between text-xs cursor-pointer p-1.5 rounded hover:bg-slate-800/40">
            <div>
              <span className="text-slate-300 font-medium block">Mostrar estado del grupo a los jugadores</span>
              <span className="text-[10px] text-slate-500 block">
                Muestra en TV y jugadores remotos un panel compacto con los PV y PP de los PJ visibles (nunca enemigos ni stats).
              </span>
            </div>
            <input
              type="checkbox"
              checked={showPartyStatusToPlayers}
              onChange={(e) => setShowPartyStatusToPlayers(e.target.checked)}
              className="w-4 h-4 accent-sky-500 cursor-pointer ml-3 shrink-0"
            />
          </label>
        </div>

        {/* Vista ampliada: orientación por defecto (solo máster) */}
        <div className="pt-2 border-t border-slate-700/80 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="spotlight-default-orientation" className="text-slate-300 font-medium">
              Vista ampliada: orientación por defecto
            </label>
          </div>
          <select
            id="spotlight-default-orientation"
            aria-label="Vista ampliada: orientación por defecto"
            value={spotlightRotation}
            onChange={(e) =>
              handleSpotlightRotationChange(Number(e.target.value) as SpotlightRotation)
            }
            className="w-full bg-slate-800 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-sky-500 cursor-pointer"
          >
            <option value={0}>0° (Derecha)</option>
            <option value={90}>90°</option>
            <option value={180}>180° (Boca abajo para jugadores enfrente, por defecto)</option>
            <option value={270}>270°</option>
          </select>
          <p className="text-[10px] text-slate-500">
            Orientación inicial en la pantalla del máster. Al abrir, la TV y los jugadores la ven derecha (0°) y siguen tus giros si la proyectas.
          </p>
        </div>

        {/* Sensibilidad del zoom */}
        <div className="space-y-1.5 pt-2 border-t border-slate-700/80">
          <div className="flex justify-between text-xs">
            <span className="text-slate-300">Sensibilidad del zoom</span>
            <span className="font-mono text-sky-400 font-medium">{zoomSensitivity.toFixed(2)}×</span>
          </div>
          <input
            type="range"
            min="0.25"
            max="2"
            step="0.05"
            value={zoomSensitivity}
            onChange={(e) => handleSensitivityChange(parseFloat(e.target.value) || 1)}
            className="w-full accent-sky-500 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] text-slate-500">
            <span>0.25× (Suave)</span>
            <span>1.00× (Por defecto)</span>
            <span>2.00× (Rápido)</span>
          </div>
        </div>

        {/* Botón cerrar */}
        <div className="pt-2">
          <button
            onClick={onClose}
            className="w-full py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded font-medium text-xs transition-colors"
          >
            Aceptar
          </button>
        </div>
      </div>
    </div>
  );
};
