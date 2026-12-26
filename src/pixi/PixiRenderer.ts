import { Application, Container, Graphics, Rectangle, Renderer } from 'pixi.js';
import { ShockwaveFilter } from 'pixi-filters';
import { GameState, RulerState } from '../types/game';
import { Point2D } from '../types/entity';
import { MapsLayer } from './layers/MapsLayer';
import {
  collectOpenRoofWorldPolygons,
  mergeRevealedWithAlwaysVisibleRoofs,
  RoofsLayer,
  type MasterRoofViewMode
} from './layers/RoofsLayer';
import { EffectZonesLayer } from './layers/EffectZonesLayer';
import { DebugVttLayer } from './layers/DebugVttLayer';
import { GridLayer } from './layers/GridLayer';
import { TokensLayer } from './layers/TokensLayer';
import { RulerLayer } from './layers/RulerLayer';
import { GizmoLayer } from './layers/GizmoLayer';
import { WallsLayer } from './layers/WallsLayer';
import { DoorsLayer } from './layers/DoorsLayer';
import { FogLayer } from './layers/FogLayer';
import { FogToolLayer } from './layers/FogToolLayer';
import { AmbientLayer } from './layers/AmbientLayer';
import { WeatherLayer } from './layers/WeatherLayer';
import { LightsLayer } from './layers/LightsLayer';
import { EffectsLayer } from './layers/EffectsLayer';
import { DeathCinematicsLayer } from './layers/DeathCinematicsLayer';
import { StatusEffectsLayer } from './layers/StatusEffectsLayer';
import { AttackAnimationsLayer } from './layers/AttackAnimationsLayer';
import { attackAnimationBus } from '../modules/combat/attackAnimations';
import { SnowballLayer } from './layers/SnowballLayer';
import { snowballBus } from '../modules/effects/snowballEffect';
import { EffectAttacksLayer } from './layers/EffectAttacksLayer';
import { effectAttackBus } from '../modules/effects/effectAttackEvents';
import { sfxManager } from '../modules/audio/sfxManager';
import type { StatusAnimationIntensity } from '../types/game';
import { MovementPathLayer } from './layers/MovementPathLayer';
import { PlayerFrameLayout } from './layers/PlayerFrameLayout';
import {
  computeEffectivePlayerView,
  type ScreenClipRect
} from '../modules/camera/playerFrameUtils';
import { visionManager } from '../modules/vision/visionManager';
import { lightManager, LightVisibility } from '../modules/lights/lightManager';
import { AmbientConfig, CameraState, WeatherConfig } from '../types/game';
import {
  isWeatherActive,
  loadMasterShowWeather,
  MASTER_WEATHER_VISIBILITY_EVENT
} from '../modules/weather/weatherConfig';
import {
  computeActiveMapBounds,
  computeViewportWorldBounds
} from './utils/worldBounds';
import { detectMaxTextureSize, onTextureInvalidated, setMaxTextureSize } from './utils/textureCache';
import { performanceMonitor } from '../modules/performance/performanceMonitor';

/**
 * Calcula el rectángulo de todo el viewport visible en coordenadas LOCALES de worldContainer (= mundo),
 * de modo que al aplicar ShockwaveFilter sobre worldContainer se siga dibujando TODO el mapa
 * sin recortar ni oscurecer nada fuera del radio de la onda.
 */
export function computeViewportWorldFilterArea(
  worldX: number,
  worldY: number,
  zoom: number,
  screenW: number,
  screenH: number
): Rectangle {
  const safeZoom = Math.max(0.05, zoom);
  return new Rectangle(
    -worldX / safeZoom,
    -worldY / safeZoom,
    Math.max(1, screenW / safeZoom),
    Math.max(1, screenH / safeZoom)
  );
}

export class PixiRenderer {
  public app!: Application;
  public worldContainer!: Container;

  public mapsLayer!: MapsLayer;
  public roofsLayer!: RoofsLayer;
  public effectZonesLayer!: EffectZonesLayer;
  public roofsAboveFogLayer!: Container;
  public debugVttLayer!: DebugVttLayer;
  public gridLayer!: GridLayer;
  public doorsLayer!: DoorsLayer;
  public playfieldLayer!: Container;
  public tokensLayer!: TokensLayer;
  public ambientLayer!: AmbientLayer;
  public highlightLayer!: Container;
  public fogLayer!: FogLayer;
  public weatherLayer!: WeatherLayer;
  public effectsLayer!: EffectsLayer;
  public statusEffectsLayer!: StatusEffectsLayer;
  public statusPillsLayer!: Container;
  public attackAnimationsLayer!: AttackAnimationsLayer;
  public deathCinematicsLayer!: DeathCinematicsLayer;
  public snowballLayer!: SnowballLayer;
  public effectAttacksLayer!: EffectAttacksLayer;
  public lightsLayer!: LightsLayer;
  public wallsLayer!: WallsLayer;
  public rulerLayer!: RulerLayer;
  public gizmoLayer!: GizmoLayer;
  public playerFrameLayout!: PlayerFrameLayout;
  public movementPathLayer!: MovementPathLayer;
  public fogToolLayer!: FogToolLayer;

  private isMaster: boolean;
  public isInitialized = false;
  public isDestroyed = false;
  private initPromise: Promise<void> | null = null;
  private unsubTextureInvalidated: (() => void) | null = null;

  // Cache para el ticker de animación
  private lastGridSize = 70;
  private lastEntities: any[] = [];
  private lastWeather: WeatherConfig | null = null;
  private unsubMasterWeatherVis: (() => void) | null = null;
  private lastCamera: CameraState | null = null;
  private lastAmbient: AmbientConfig | null = null;
  private lastLights: LightVisibility[] | null = null;
  private lastVisibilities: any[] | null = null;
  private lastWorldBounds: { x: number; y: number; width: number; height: number } | null = null;
  private lastSelectedIds: string[] = [];
  private crossVisionThrottleTimer = 0;
  private lastFogEnabled = false;
  private lastIsPlayerPreview = false;
  private lastMasterRoofViewMode: MasterRoofViewMode = 'transparent';
  private lastPlayerRoofsMode: 'auto' | 'hide_all' | 'show_all' = 'auto';
  private lastOpenRoofPolygons: Point2D[][] = [];
  private lastFogExplored: any[] = [];
  private lastFogRevealed: any[] = [];
  private lastRememberExplored = false;
  private lastShowFarLightsInLoS = false;
  private lastShowDebugOverlay = true;

  // Referencias del último sync completo para activar fast-path cuando solo cambia la cámara
  private hasCompletedFirstSync = false;
  private lastSyncEntitiesRef: any = null;
  private lastSyncFogRef: any = null;
  private lastSyncAmbientRef: any = null;
  private lastSyncGridRef: any = null;
  private lastSyncWeatherRef: any = null;
  private lastSyncRulerRef: any = null;
  private lastSyncSelectedIdsRef: any = null;
  private lastSyncDraftWallPointsRef: any = null;
  private lastSyncShowPlayerFrame = true;
  private lastSyncActiveTool = 'select';
  private lastSyncFogDragRectRef: any = null;
  private lastSyncTokenNameVis: any = null;
  private lastSyncTokenStatusPos: any = null;
  private lastSyncStatusAnimsEnabled = true;
  private lastSyncStatusAnimsIntensity: StatusAnimationIntensity = 'medium';
  private lastSyncAttackAnimsEnabled = true;
  private unsubAttackAnim: (() => void) | null = null;
  private unsubSnowball: (() => void) | null = null;
  private unsubEffectAttack: (() => void) | null = null;
  private lastSyncDeathAnimationsRef: any = null;
  private lastSyncOnlineRoomOpen = false;
  private lastSyncScreenW = 0;
  private lastSyncScreenH = 0;
  private baseWorldX = 0;
  private baseWorldY = 0;
  private hadDeathCameraShake = false;
  private hadDeathLightFlash = false;
  private shockwaveFilter: ShockwaveFilter | null = null;
  private deathScreenOverlay: Graphics | null = null;
  private playerFrameMaskOverlay: Graphics | null = null;

  constructor(isMaster: boolean) {
    this.isMaster = isMaster;
  }

  public async init(canvas: HTMLCanvasElement, resizeTo: HTMLElement) {
    if (this.isDestroyed) return;

    const initialRect = resizeTo.getBoundingClientRect();
    const initialW = Math.max(1, Math.round(initialRect.width || resizeTo.clientWidth || window.innerWidth));
    const initialH = Math.max(1, Math.round(initialRect.height || resizeTo.clientHeight || window.innerHeight));

    this.app = new Application();
    this.initPromise = (async () => {
      await this.app.init({
        canvas,
        width: initialW,
        height: initialH,
        backgroundColor: 0x090d16,
        antialias: true,
        resolution: window.devicePixelRatio || 1,
        autoDensity: true
      });

      if (this.isDestroyed) {
        try {
          if (this.app.renderer) {
            this.app.destroy({ removeView: false, releaseGlobalResources: false }, { children: true });
          }
        } catch (e) {
          console.warn('[PixiRenderer] Limpieza tras destrucción temprana:', e);
        }
        return;
      }

      this.worldContainer = new Container();
      this.worldContainer.label = 'WorldContainer';
      this.app.stage.addChild(this.worldContainer);

      // Detectar y registrar el límite MAX_TEXTURE_SIZE de este dispositivo (móvil, tele y máster)
      setMaxTextureSize(detectMaxTextureSize(this.app.renderer));

      // 1. Capa de Mapas
      this.mapsLayer = new MapsLayer(this.isMaster);
      this.mapsLayer.label = 'MapsLayer';
      this.worldContainer.addChild(this.mapsLayer);

      // 2. Capa de Depuración UVTT (Paredes, Portales, Luces - Solo Máster)
      this.debugVttLayer = new DebugVttLayer(this.isMaster);
      this.debugVttLayer.label = 'DebugVttLayer';
      this.worldContainer.addChild(this.debugVttLayer);

      // 3. Capa de Cuadrícula
      this.gridLayer = new GridLayer();
      this.gridLayer.label = 'GridLayer';
      this.worldContainer.addChild(this.gridLayer);

      // 4. Capa de Puertas (animadas con bisagra)
      this.doorsLayer = new DoorsLayer(this.isMaster);
      this.doorsLayer.label = 'DoorsLayer';
      this.worldContainer.addChild(this.doorsLayer);

      // 4b. Capa de Tejados ocultables (encima del mapa y por debajo de las fichas; solo actúa si hay roofs)
      this.roofsLayer = new RoofsLayer(this.isMaster);
      this.roofsLayer.label = 'RoofsLayer';
      this.worldContainer.addChild(this.roofsLayer);

      // 4c. Capa de Zonas de efecto (círculo o cono, debajo de las fichas y de la niebla)
      this.effectZonesLayer = new EffectZonesLayer(this.isMaster);
      this.effectZonesLayer.label = 'EffectZonesLayer';
      this.worldContainer.addChild(this.effectZonesLayer);

      // 5. Capa compartida de tablero (Tokens, Objetos, Efectos y Trampas ordenados por zIndex real)
      this.playfieldLayer = new Container();
      this.playfieldLayer.label = 'PlayfieldLayer';
      this.playfieldLayer.sortableChildren = true;
      this.worldContainer.addChild(this.playfieldLayer);

      // 5a. Gestor de Tokens y Objetos (sus nodos viven en playfieldLayer o highlightLayer)
      this.tokensLayer = new TokensLayer(this.isMaster);
      this.tokensLayer.label = 'TokensLayer';
      this.tokensLayer.setPlayfieldLayer(this.playfieldLayer);
      this.worldContainer.addChild(this.tokensLayer);

      // 5b. Gestor de Efectos Procedurales Animados y Trampas (sus nodos viven en playfieldLayer o highlightLayer)
      this.effectsLayer = new EffectsLayer(this.isMaster);
      this.effectsLayer.label = 'EffectsLayer';
      this.effectsLayer.setPlayfieldLayer(this.playfieldLayer);
      this.worldContainer.addChild(this.effectsLayer);

      // 5c. Capa de Camino de Movimiento y Presupuesto por Turno
      this.movementPathLayer = new MovementPathLayer(this.isMaster);
      this.movementPathLayer.label = 'MovementPathLayer';
      this.worldContainer.addChild(this.movementPathLayer);

      // 6. Capa de Luz Ambiental Global y Luces Dinámicas (Vectorial)
      this.ambientLayer = new AmbientLayer(this.isMaster);
      this.ambientLayer.label = 'AmbientLayer';
      this.worldContainer.addChild(this.ambientLayer);

      // 6b. Capa de Entidades Resaltadas en la Oscuridad (por encima de AmbientLayer, bajo FogLayer)
      this.highlightLayer = new Container();
      this.highlightLayer.label = 'HighlightLayer';
      this.highlightLayer.sortableChildren = true;
      this.worldContainer.addChild(this.highlightLayer);

      this.tokensLayer.setHighlightLayer(this.highlightLayer);
      this.effectsLayer.setHighlightLayer(this.highlightLayer);

      // 6b2. Capa de Efectos Animados de Estado sobre tokens (encima de tokens, debajo de píldoras y niebla)
      this.statusEffectsLayer = new StatusEffectsLayer(this.isMaster);
      this.statusEffectsLayer.label = 'StatusEffectsLayer';
      this.worldContainer.addChild(this.statusEffectsLayer);

      // 6b3. Capa de Píldoras de Estado (siempre POR ENCIMA de StatusEffectsLayer y manchas, bajo FogLayer)
      this.statusPillsLayer = new Container();
      this.statusPillsLayer.label = 'StatusPillsLayer';
      this.statusPillsLayer.sortableChildren = true;
      this.worldContainer.addChild(this.statusPillsLayer);
      this.tokensLayer.setStatusPillsLayer(this.statusPillsLayer);

      // 6b4. Capa de Animaciones de Ataque con sonido sincronizado (máster y remotos suenan; TV sin audio)
      const isRemotePlayerWindow =
        !this.isMaster && typeof window !== 'undefined' && window.location.search.includes('play=');
      const attackSoundHandler =
        this.isMaster || isRemotePlayerWindow
          ? (soundId: string) => {
              sfxManager.playLocal(soundId).catch(() => {});
            }
          : undefined;
      this.attackAnimationsLayer = new AttackAnimationsLayer(this.isMaster, attackSoundHandler);
      this.attackAnimationsLayer.label = 'AttackAnimationsLayer';
      this.worldContainer.addChild(this.attackAnimationsLayer);

      this.unsubAttackAnim = attackAnimationBus.subscribe((event) => {
        if (this.isDestroyed || !this.attackAnimationsLayer) return;
        this.attackAnimationsLayer.trigger(
          event,
          this.lastEntities,
          this.lastVisibilities ?? [],
          this.lastIsPlayerPreview,
          this.lastFogEnabled,
          this.lastGridSize || 70,
          this.fogLayer?.getVisibleRegion(),
          this.tokensLayer
        );
      });

      // 6c. Capa de Cinemáticas de Muerte (por encima de tokens/ambiente, bajo FogLayer)
      this.deathCinematicsLayer = new DeathCinematicsLayer(this.isMaster);
      this.deathCinematicsLayer.label = 'DeathCinematicsLayer';
      this.worldContainer.addChild(this.deathCinematicsLayer);

      // 6c2. Capa de «Bola de nieve rodando» (efímera: por encima de fichas y por debajo de niebla y tejados)
      const effectAttackSoundHandler = (soundId: string) => {
        sfxManager.playLocal(soundId).catch(() => {});
      };
      this.snowballLayer = new SnowballLayer(this.isMaster, effectAttackSoundHandler);
      this.snowballLayer.label = 'SnowballLayer';
      this.worldContainer.addChild(this.snowballLayer);
      this.unsubSnowball = snowballBus.subscribe((event) => {
        if (this.isDestroyed || !this.snowballLayer) return;
        this.snowballLayer.trigger(event);
      });

      this.effectAttacksLayer = new EffectAttacksLayer(this.isMaster, effectAttackSoundHandler);
      this.effectAttacksLayer.label = 'EffectAttacksLayer';
      this.worldContainer.addChild(this.effectAttacksLayer);
      this.unsubEffectAttack = effectAttackBus.subscribe((event) => {
        if (this.isDestroyed || !this.effectAttacksLayer) return;
        this.effectAttacksLayer.trigger(event);
      });

      // 6d. Capa de Clima (9 climas procedurales por debajo de FogLayer y recortados por visión/explorado con niebla)
      this.weatherLayer = new WeatherLayer();
      this.weatherLayer.label = 'WeatherLayer';
      if (this.isMaster) {
        this.weatherLayer.setLocalEnabled(loadMasterShowWeather());
        const onMasterWeatherVis = (ev: Event) => {
          const detail = (ev as CustomEvent<{ show?: boolean }>)?.detail;
          const nextShow = typeof detail?.show === 'boolean' ? detail.show : loadMasterShowWeather();
          this.weatherLayer?.setLocalEnabled(nextShow);
        };
        window.addEventListener(MASTER_WEATHER_VISIBILITY_EVENT, onMasterWeatherVis);
        this.unsubMasterWeatherVis = () =>
          window.removeEventListener(MASTER_WEATHER_VISIBILITY_EVENT, onMasterWeatherVis);
      }
      this.worldContainer.addChild(this.weatherLayer);

      // 7. Capa de Niebla de Guerra (Fog of War)
      this.fogLayer = new FogLayer(this.isMaster);
      this.fogLayer.label = 'FogLayer';
      this.worldContainer.addChild(this.fogLayer);

      // 7b. Capa de Tejados por encima de la niebla (TV/jugadores con niebla activa: tejados vistos o explorados)
      this.roofsAboveFogLayer = new Container();
      this.roofsAboveFogLayer.label = 'RoofsAboveFogLayer';
      this.roofsAboveFogLayer.sortableChildren = true;
      this.worldContainer.addChild(this.roofsAboveFogLayer);
      this.roofsLayer.setAboveFogLayer(this.roofsAboveFogLayer);

      // 9. Capa de Iconos de Luz (Solo Máster)
      this.lightsLayer = new LightsLayer(this.isMaster);
      this.lightsLayer.label = 'LightsLayer';
      this.worldContainer.addChild(this.lightsLayer);

      // 10. Capa de Paredes Invisibles Dibujadas (Solo Máster)
      this.wallsLayer = new WallsLayer(this.isMaster);
      this.wallsLayer.label = 'WallsLayer';
      this.worldContainer.addChild(this.wallsLayer);

      // 11. Capa de Regla
      this.rulerLayer = new RulerLayer(this.isMaster);
      this.rulerLayer.label = 'RulerLayer';
      this.worldContainer.addChild(this.rulerLayer);

      // 12. Capa de Gizmos de transformación (Solo Máster)
      this.gizmoLayer = new GizmoLayer(this.isMaster);
      this.gizmoLayer.label = 'GizmoLayer';
      this.gizmoLayer.setTokensLayer(this.tokensLayer);
      this.gizmoLayer.setEffectsLayer(this.effectsLayer);
      this.worldContainer.addChild(this.gizmoLayer);

      // 13. Marco de TV de jugadores (Solo Máster)
      this.playerFrameLayout = new PlayerFrameLayout(this.isMaster);
      this.playerFrameLayout.label = 'PlayerFrameLayout';
      this.worldContainer.addChild(this.playerFrameLayout);

      // 14. Capa de herramientas de niebla (Solo Máster)
      this.fogToolLayer = new FogToolLayer(this.isMaster);
      this.fogToolLayer.label = 'FogToolLayer';
      this.worldContainer.addChild(this.fogToolLayer);

      // 15. Overlay de pantalla efímero para flash/viñeta sutil durante impactos de muerte
      this.deathScreenOverlay = new Graphics();
      this.deathScreenOverlay.label = 'DeathScreenOverlay';
      this.deathScreenOverlay.visible = false;
      this.app.stage.addChild(this.deathScreenOverlay);

      // 16. Máscara negra anti-spoiler fuera del marco rectangular de la TV (TV, remotos y Vista jugadores)
      this.playerFrameMaskOverlay = new Graphics();
      this.playerFrameMaskOverlay.label = 'PlayerFrameMaskOverlay';
      this.playerFrameMaskOverlay.visible = false;
      this.app.stage.addChild(this.playerFrameMaskOverlay);

      // Bucle de animación suave en Ticker (60 fps)
      this.app.ticker.add((ticker) => {
        performanceMonitor.recordFrame();
        const deltaSec = ticker.deltaMS / 1000;
        const currentGridSize = this.lastGridSize || 70;
        this.tokensLayer?.animate(deltaSec, currentGridSize);
        this.mapsLayer?.animate(deltaSec, currentGridSize);

        if (this.lastEntities && this.lastCamera) {
          this.effectsLayer?.update(
            this.lastEntities,
            this.lastCamera,
            this.app.screen.width,
            this.app.screen.height,
            deltaSec,
            this.lastIsPlayerPreview,
            this.lastFogEnabled,
            this.fogLayer?.getVisibleRegion()
          );
        }

        if (this.lastWeather && this.lastCamera) {
          if (isWeatherActive(this.lastWeather)) {
            const clipWeatherToFog = this.lastFogEnabled && (!this.isMaster || this.lastIsPlayerPreview);
            const openRoofs = this.lastOpenRoofPolygons;
            this.weatherLayer?.update(
              this.lastWeather,
              this.lastCamera,
              this.app.screen.width,
              this.app.screen.height,
              deltaSec,
              clipWeatherToFog || openRoofs.length > 0
                ? {
                    clipToFog: clipWeatherToFog,
                    visibleRegion: clipWeatherToFog ? this.fogLayer?.getVisibleRegion() : undefined,
                    exploredRegion: clipWeatherToFog ? this.lastFogExplored : undefined,
                    rememberExplored: clipWeatherToFog ? this.lastRememberExplored : false,
                    excludedWorldPolygons: openRoofs
                  }
                : undefined
            );
          }
        }

        this.ambientLayer?.tick(deltaSec);
        this.statusEffectsLayer?.tick(deltaSec, this.tokensLayer);
        this.attackAnimationsLayer?.tick(deltaSec, this.tokensLayer);
        this.snowballLayer?.tick(
          deltaSec,
          Date.now(),
          this.lastIsPlayerPreview,
          this.lastFogEnabled,
          this.fogLayer?.getVisibleRegion()
        );
        this.effectAttacksLayer?.tick(Date.now(), this.lastEntities);
        if (this.isMaster && this.statusEffectsLayer) {
          performanceMonitor.setLiveStatusEffectsMetrics(this.statusEffectsLayer.getMetrics());
        }
        const currentZoom = Math.max(0.05, this.lastCamera?.zoom || 1);
        this.deathCinematicsLayer?.tick(deltaSec, this.tokensLayer, {
          worldX: this.baseWorldX,
          worldY: this.baseWorldY,
          zoom: currentZoom,
          screenW: this.app.screen.width,
          screenH: this.app.screen.height
        });

        // Efectos épicos efímeros durante cinemáticas de muerte y ataques (temblor, ShockwaveFilter, luz y viñeta)
        if (this.worldContainer && (this.deathCinematicsLayer || this.attackAnimationsLayer)) {
          // 1. Temblor de cámara combinado (desactivado en ataques por debajo de 30 FPS)
          const deathShake = this.deathCinematicsLayer?.getCameraShakeOffset() ?? { x: 0, y: 0 };
          const attackShake = this.attackAnimationsLayer?.getCameraShakeOffset() ?? { x: 0, y: 0 };
          const shakeX = deathShake.x + attackShake.x;
          const shakeY = deathShake.y + attackShake.y;
          if (shakeX !== 0 || shakeY !== 0) {
            this.worldContainer.x = this.baseWorldX + shakeX;
            this.worldContainer.y = this.baseWorldY + shakeY;
            this.hadDeathCameraShake = true;
          } else if (this.hadDeathCameraShake) {
            this.worldContainer.x = this.baseWorldX;
            this.worldContainer.y = this.baseWorldY;
            this.hadDeathCameraShake = false;
          }

          // 2. Onda expansiva que deforma el mapa (ShockwaveFilter) solo mientras dura el impacto y si FPS >= 30
          const waves = this.deathCinematicsLayer.getActiveShockwaves();
          if (waves.length > 0) {
            const w = waves[0];
            if (!this.shockwaveFilter) {
              try {
                this.shockwaveFilter = new ShockwaveFilter({
                  center: { x: 0, y: 0 },
                  amplitude: w.amplitude,
                  wavelength: w.wavelength,
                  brightness: w.brightness,
                  speed: w.speed,
                  radius: w.worldRadius * currentZoom,
                  time: w.time
                });
              } catch {
                this.shockwaveFilter = null;
              }
            }
            this.statusEffectsLayer?.clearAll(this.tokensLayer);
    if (this.isMaster) {
      performanceMonitor.setLiveStatusEffectsMetrics(null);
    }

    if (this.shockwaveFilter) {
              const screenX = this.worldContainer.x + w.worldX * currentZoom;
              const screenY = this.worldContainer.y + w.worldY * currentZoom;
              const screenRadius = Math.max(60, w.worldRadius * currentZoom);

              // filterArea cubre TODO el viewport visible (en coords locales de worldContainer)
              // para que el resto del mapa jamás se oculte ni se oscurezca;
              // el shader de ShockwaveFilter solo deforma dentro de `radius` alrededor de `center`
              // y devuelve intactos todos los píxeles de fuera.
              this.shockwaveFilter.center = { x: screenX, y: screenY };
              this.shockwaveFilter.time = w.time;
              this.shockwaveFilter.amplitude = w.amplitude * Math.min(1.5, currentZoom);
              this.shockwaveFilter.wavelength = Math.max(36, w.wavelength * currentZoom);
              this.shockwaveFilter.brightness = 1.0 + Math.min(0.15, Math.max(0, w.brightness - 1));
              this.shockwaveFilter.speed = Math.max(120, w.speed * currentZoom);
              this.shockwaveFilter.radius = screenRadius;

              this.worldContainer.filterArea = computeViewportWorldFilterArea(
                this.worldContainer.x,
                this.worldContainer.y,
                currentZoom,
                this.app.screen.width,
                this.app.screen.height
              );
              if (!this.worldContainer.filters || this.worldContainer.filters.length === 0) {
                this.worldContainer.filters = [this.shockwaveFilter];
              }
            }
          } else if (this.worldContainer.filters && this.worldContainer.filters.length > 0) {
            this.worldContainer.filters = null;
            this.worldContainer.filterArea = null as any;
          }

          // 3. Destello breve de luz dinámica (~0.32 s) integrado en AmbientLayer (respeta niebla en la tele)
          const deathLights = this.deathCinematicsLayer.getActiveDeathLights(currentGridSize);
          if (deathLights.length > 0 && this.lastAmbient && this.lastWorldBounds && this.ambientLayer) {
            const visibleDeathLights = !this.isMaster || this.lastIsPlayerPreview
              ? deathLights.filter((dl) => dl.visibleToPlayers !== false)
              : deathLights;
            if (visibleDeathLights.length > 0) {
              this.ambientLayer.update(
                this.lastAmbient,
                [...(this.lastLights || []), ...visibleDeathLights],
                this.lastWorldBounds,
                deltaSec,
                this.lastVisibilities || []
              );
              this.hadDeathLightFlash = true;
            }
          } else if (this.hadDeathLightFlash && this.lastAmbient && this.lastWorldBounds && this.ambientLayer) {
            this.ambientLayer.update(
              this.lastAmbient,
              this.lastLights || [],
              this.lastWorldBounds,
              deltaSec,
              this.lastVisibilities || []
            );
            this.hadDeathLightFlash = false;
          }

          // 4. Flash y viñeta de pantalla sutil en el impacto
          if (this.deathScreenOverlay) {
            const flashState = this.deathCinematicsLayer.getScreenFlashState();
            if (flashState && (flashState.flashAlpha > 0.005 || flashState.vignetteAlpha > 0.005)) {
              const sw = this.app.screen.width;
              const sh = this.app.screen.height;
              const border = Math.max(24, Math.min(sw, sh) * 0.08);
              this.deathScreenOverlay.clear();
              if (flashState.flashAlpha > 0.005) {
                this.deathScreenOverlay.rect(0, 0, sw, sh);
                this.deathScreenOverlay.fill({ color: flashState.color, alpha: flashState.flashAlpha });
              }
              if (flashState.vignetteAlpha > 0.005) {
                // Viñeta sutil en los 4 bordes de pantalla
                this.deathScreenOverlay.rect(0, 0, sw, border);
                this.deathScreenOverlay.rect(0, sh - border, sw, border);
                this.deathScreenOverlay.rect(0, border, border, Math.max(0, sh - border * 2));
                this.deathScreenOverlay.rect(sw - border, border, border, Math.max(0, sh - border * 2));
                this.deathScreenOverlay.fill({ color: flashState.color, alpha: flashState.vignetteAlpha });
              }
              this.deathScreenOverlay.visible = true;
            } else if (this.deathScreenOverlay.visible) {
              this.deathScreenOverlay.clear();
              this.deathScreenOverlay.visible = false;
            }
          }
        }

        let doorVisionChanged = false;
        if (this.lastEntities && this.lastGridSize) {
          doorVisionChanged = Boolean(
            this.doorsLayer?.update(
              this.lastEntities,
              this.isMaster ? this.lastSelectedIds : [],
              this.lastGridSize,
              deltaSec
            )
          );
        }

        if (!this.isMaster) {
          this.tokensLayer?.tick(deltaSec);
        }

        // Recálculo de visión al completarse la apertura/cierre de una puerta (sin necesidad de volver a seleccionar el PJ)
        // o limitado a 10 Hz para cruces giratorias activas.
        const hasSpinningCross = this.lastEntities?.some(
          (e) => e.type === 'effect' && e.effect?.preset === 'cross_revolving_door' && !e.effect.crossPaused
        );

        let shouldRecomputeDynamicVision = doorVisionChanged;
        if (!shouldRecomputeDynamicVision && hasSpinningCross) {
          this.crossVisionThrottleTimer += deltaSec;
          if (this.crossVisionThrottleTimer >= 0.1) {
            this.crossVisionThrottleTimer = 0;
            shouldRecomputeDynamicVision = true;
          }
        }

        if (shouldRecomputeDynamicVision && this.lastEntities && this.lastCamera && this.app && this.app.renderer) {
          this.recomputeVisionAndDependentLayers(deltaSec);
        }
      });

      this.unsubTextureInvalidated = onTextureInvalidated((assetId) => {
        this.mapsLayer?.reloadAsset(assetId);
        this.tokensLayer?.reloadAsset(assetId);
        this.effectsLayer?.reloadAsset(assetId);
      });

      this.isInitialized = true;

      // Si el contenedor cambió de tamaño mientras app.init() terminaba, ajustar al instante
      const postRect = resizeTo.getBoundingClientRect();
      const postW = Math.max(1, Math.round(postRect.width || resizeTo.clientWidth || initialW));
      const postH = Math.max(1, Math.round(postRect.height || resizeTo.clientHeight || initialH));
      if (this.app.renderer && (this.app.screen.width !== postW || this.app.screen.height !== postH)) {
        this.app.renderer.resize(postW, postH);
      }
    })();

    await this.initPromise;
  }

  /**
   * Redimensiona explícitamente el renderer de PixiJS cuando cambia el contenedor
   * (por ejemplo, al abrir o cerrar paneles laterales) y re-ancla la cámara al centro.
   */
  public resize(width: number, height: number): boolean {
    if (!this.isInitialized || this.isDestroyed || !this.app || !this.app.renderer) {
      return false;
    }

    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    performanceMonitor.setViewportSize(w, h);

    if (this.app.screen.width === w && this.app.screen.height === h) {
      return false;
    }

    this.app.renderer.resize(w, h);

    if (this.worldContainer && this.lastCamera) {
      const zoom = Math.max(0.05, this.lastCamera.zoom);
      this.baseWorldX = w / 2 - this.lastCamera.x * zoom;
      this.baseWorldY = h / 2 - this.lastCamera.y * zoom;
      this.worldContainer.x = this.baseWorldX;
      this.worldContainer.y = this.baseWorldY;
    }

    return true;
  }

  /**
   * Resalta un token en el tablero cuando el máster pasa el ratón por su tarjeta del panel DTP.
   */
  public setHoveredEntityId(entityId: string | null): void {
    if (!this.isInitialized || this.isDestroyed || !this.tokensLayer) return;
    this.tokensLayer.setHoveredEntityId(this.isMaster ? entityId : null);
  }

  private updatePlayerFrameMaskOverlay(
    clipRect: ScreenClipRect | null,
    screenW: number,
    screenH: number
  ) {
    if (!this.playerFrameMaskOverlay) return;
    this.playerFrameMaskOverlay.clear();
    if (!clipRect) {
      this.playerFrameMaskOverlay.visible = false;
      return;
    }

    const left = Math.max(0, Math.floor(clipRect.x));
    const top = Math.max(0, Math.floor(clipRect.y));
    const right = Math.min(screenW, Math.ceil(clipRect.x + clipRect.width));
    const bottom = Math.min(screenH, Math.ceil(clipRect.y + clipRect.height));

    if (top > 0) {
      this.playerFrameMaskOverlay.rect(0, 0, screenW, top);
    }
    if (bottom < screenH) {
      this.playerFrameMaskOverlay.rect(0, bottom, screenW, screenH - bottom);
    }
    if (left > 0) {
      this.playerFrameMaskOverlay.rect(0, top, left, Math.max(0, bottom - top));
    }
    if (right < screenW) {
      this.playerFrameMaskOverlay.rect(right, top, screenW - right, Math.max(0, bottom - top));
    }
    this.playerFrameMaskOverlay.fill({ color: 0x000000, alpha: 1 });
    this.playerFrameMaskOverlay.visible = true;
  }

  public sync(
    game: GameState,
    ruler: RulerState,
    selectedIds: string[] = [],
    showDebugOverlay = true,
    activeDraftWallPoints: Point2D[] = [],
    isPlayerPreview = false,
    showPlayerFrame = true,
    activeTool = 'select',
    fogDragRect: { start: Point2D; current: Point2D } | null = null
  ) {
    if (!this.isInitialized || this.isDestroyed || !this.app || !this.app.renderer) return;

    const width = this.app.screen.width;
    const height = this.app.screen.height;
    const effectivePlayerView =
      !this.isMaster || isPlayerPreview
        ? computeEffectivePlayerView(game.playerCamera, width, height, game.playerFrame)
        : null;
    const camera = effectivePlayerView ? effectivePlayerView.camera : game.masterCamera;
    this.updatePlayerFrameMaskOverlay(effectivePlayerView?.clipScreenRect ?? null, width, height);

    // Actualizar transformaciones de la cámara en el contenedor del mundo
    const prevCamera = this.lastCamera;
    const zoom = Math.max(0.05, camera.zoom);
    this.worldContainer.scale.set(zoom);
    this.baseWorldX = width / 2 - camera.x * zoom;
    this.baseWorldY = height / 2 - camera.y * zoom;
    const deathShake = this.deathCinematicsLayer?.getCameraShakeOffset();
    const attackShake = this.attackAnimationsLayer?.getCameraShakeOffset();
    this.worldContainer.x = this.baseWorldX + (deathShake?.x ?? 0) + (attackShake?.x ?? 0);
    this.worldContainer.y = this.baseWorldY + (deathShake?.y ?? 0) + (attackShake?.y ?? 0);

    const isRoomOpen = Boolean(
      game.onlineRoomOpen ||
      (typeof window !== 'undefined' && window.location.search.includes('play='))
    );
    const tokenNameVis = game.tokenNameVisibility || 'master_only';
    const tokenStatusPos = game.tokenStatusPosition === 'above' ? 'above' : 'center';
    const statusAnimsEnabled = game.statusAnimationsEnabled !== false;
    const statusAnimsIntensity: StatusAnimationIntensity =
      game.statusAnimationsIntensity === 'low' || game.statusAnimationsIntensity === 'high'
        ? game.statusAnimationsIntensity
        : 'medium';
    const attackAnimsEnabled = game.attackAnimationsEnabled !== false;

    // Fast-path de cámara: si únicamente cambió la cámara (pan/zoom o marco de TV) sin cambios en
    // entidades, niebla, luces, herramientas ni selección, evitamos recomputar visión/luces/niebla.
    const isCameraOnlyChange =
      this.hasCompletedFirstSync &&
      game.entities === this.lastSyncEntitiesRef &&
      game.fog === this.lastSyncFogRef &&
      game.ambient === this.lastSyncAmbientRef &&
      game.grid === this.lastSyncGridRef &&
      game.weather === this.lastSyncWeatherRef &&
      ruler === this.lastSyncRulerRef &&
      selectedIds === this.lastSyncSelectedIdsRef &&
      showDebugOverlay === this.lastShowDebugOverlay &&
      activeDraftWallPoints === this.lastSyncDraftWallPointsRef &&
      isPlayerPreview === this.lastIsPlayerPreview &&
      showPlayerFrame === this.lastSyncShowPlayerFrame &&
      activeTool === this.lastSyncActiveTool &&
      fogDragRect === this.lastSyncFogDragRectRef &&
      tokenNameVis === this.lastSyncTokenNameVis &&
      tokenStatusPos === this.lastSyncTokenStatusPos &&
      statusAnimsEnabled === this.lastSyncStatusAnimsEnabled &&
      statusAnimsIntensity === this.lastSyncStatusAnimsIntensity &&
      attackAnimsEnabled === this.lastSyncAttackAnimsEnabled &&
      (game.playerRoofsMode ?? 'auto') === this.lastPlayerRoofsMode &&
      game.deathAnimations === this.lastSyncDeathAnimationsRef &&
      isRoomOpen === this.lastSyncOnlineRoomOpen &&
      width === this.lastSyncScreenW &&
      height === this.lastSyncScreenH;

    if (isCameraOnlyChange) {
      const prevZoom = prevCamera ? Math.max(0.05, prevCamera.zoom) : zoom;
      const zoomChanged = Math.abs(zoom - prevZoom) > 1e-6;
      const gridSize = this.lastGridSize || game.grid.size || 70;
      const clipGrid = (!this.isMaster || isPlayerPreview) && game.fog.enabled;

      this.lastCamera = camera;
      this.gridLayer.update(game.grid, camera, width, height, clipGrid ? this.lastWorldBounds ?? undefined : undefined);
      this.playerFrameLayout.update(
        game.playerCamera,
        game.playerViewport,
        showPlayerFrame && !isPlayerPreview,
        game.playerFrame
      );
      if (this.weatherLayer && isWeatherActive(game.weather)) {
        this.weatherLayer.syncCameraTransform(camera, width, height);
      }

      if (zoomChanged) {
        this.tokensLayer.syncEntities(
          game.entities,
          selectedIds,
          this.lastVisibilities || [],
          isPlayerPreview,
          game.fog.enabled,
          gridSize,
          camera.zoom,
          this.fogLayer.getVisibleRegion()
        );
        this.movementPathLayer.update(game.entities, game.grid.size, camera.zoom, isRoomOpen);
        this.rulerLayer.update(ruler, game.grid.size, camera.zoom);
        const selectedEntities = game.entities.filter((e) => selectedIds.includes(e.id));
        this.gizmoLayer.update(isPlayerPreview ? [] : selectedEntities, game.entities, camera.zoom, gridSize);
      }
      return;
    }

    // 1. Calcular o recuperar polígonos de visión de tokens de jugador
    performanceMonitor.noteFrameWork('syncEntities completo');
    const gridSize = game.grid.size || 70;
    const visibilities = visionManager.getTokensVisibility(game.entities, gridSize);

    // Calcular límites envolventes exactos de los mapas actualmente presentes en el tablero
    // (null si no hay mapas -> AmbientLayer no dibuja ningún rectángulo oscuro/marrón)
    const mapBounds = computeActiveMapBounds(game.entities);
    const fogBounds = mapBounds ?? (game.fog.enabled ? computeViewportWorldBounds(camera, width, height) : null);

    const lights = lightManager.getLightsVisibility(game.entities, gridSize);

    this.lastGridSize = gridSize;
    this.lastEntities = game.entities;
    this.lastWeather = game.weather;
    this.lastCamera = camera;
    this.lastAmbient = game.ambient;
    this.lastLights = lights;
    this.lastVisibilities = visibilities;
    this.lastWorldBounds = mapBounds;
    this.lastSelectedIds = selectedIds;
    this.lastFogEnabled = game.fog.enabled;
    this.lastIsPlayerPreview = isPlayerPreview;
    this.lastFogExplored = game.fog.explored ?? [];
    this.lastFogRevealed = game.fog.revealed ?? [];
    this.lastRememberExplored = game.fog.rememberExplored ?? false;
    this.lastShowFarLightsInLoS = game.fog.showFarLightsInLoS ?? false;
    this.lastPlayerRoofsMode = game.playerRoofsMode ?? 'auto';
    this.lastShowDebugOverlay = showDebugOverlay;
    this.lastOpenRoofPolygons = collectOpenRoofWorldPolygons(
      game.entities,
      this.lastPlayerRoofsMode,
      !this.isMaster || isPlayerPreview
    );

    const effectiveRevealed = mergeRevealedWithAlwaysVisibleRoofs(
      game.fog.revealed ?? [],
      game.entities,
      this.lastPlayerRoofsMode
    );

    // Sincronizar capas
    this.mapsLayer.syncEntities(game.entities);
    this.effectZonesLayer?.syncEntities(game.entities, gridSize, selectedIds, isPlayerPreview);
    this.roofsLayer?.syncEntities(
      game.entities,
      visibilities,
      gridSize,
      isPlayerPreview,
      this.isMaster ? this.lastMasterRoofViewMode : 'opaque',
      {
        fogEnabled: game.fog.enabled,
        explored: game.fog.explored ?? [],
        revealed: effectiveRevealed,
        rememberExplored: game.fog.rememberExplored ?? false,
        playerRoofsMode: this.lastPlayerRoofsMode
      }
    );
    this.debugVttLayer.update(game.entities, showDebugOverlay && !isPlayerPreview);

    // Vista de jugadores con niebla: la cuadrícula queda por debajo de la niebla y
    // se dibuja solo dentro de los límites del mapa para no proyectar líneas en el vacío.
    const clipGrid = (!this.isMaster || isPlayerPreview) && game.fog.enabled;
    this.gridLayer.update(game.grid, camera, width, height, clipGrid && mapBounds ? mapBounds : undefined);
    this.doorsLayer.update(game.entities, selectedIds, gridSize);
    this.fogLayer.update(
      this.app.renderer as Renderer,
      game.fog.enabled,
      isPlayerPreview,
      visibilities,
      game.fog.explored ?? [],
      fogBounds,
      gridSize,
      effectiveRevealed,
      game.fog.rememberExplored ?? false,
      lights,
      game.fog.showFarLightsInLoS ?? false
    );
    this.tokensLayer.setTokenNameVisibility(tokenNameVis);
    this.tokensLayer.setTokenStatusPosition(tokenStatusPos);
    this.tokensLayer.syncEntities(
      game.entities,
      selectedIds,
      visibilities,
      isPlayerPreview,
      game.fog.enabled,
      gridSize,
      camera.zoom,
      this.fogLayer.getVisibleRegion()
    );
    this.effectsLayer.update(
      game.entities,
      camera,
      width,
      height,
      0.016,
      isPlayerPreview,
      game.fog.enabled,
      this.fogLayer.getVisibleRegion()
    );
    this.statusEffectsLayer?.setSettings(statusAnimsEnabled, statusAnimsIntensity);
    this.statusEffectsLayer?.sync(
      game.entities,
      visibilities,
      isPlayerPreview,
      game.fog.enabled,
      gridSize,
      this.fogLayer.getVisibleRegion(),
      this.tokensLayer
    );
    this.attackAnimationsLayer?.setEnabled(attackAnimsEnabled);
    if (this.isMaster && this.statusEffectsLayer) {
      performanceMonitor.setLiveStatusEffectsMetrics(this.statusEffectsLayer.getMetrics());
    }
    this.deathCinematicsLayer?.sync(game.deathAnimations ?? [], isPlayerPreview);
    this.ambientLayer.update(game.ambient, lights, mapBounds, 0.016, visibilities);
    const clipWeatherToFog = game.fog.enabled && (!this.isMaster || isPlayerPreview);
    this.weatherLayer.update(
      game.weather,
      camera,
      width,
      height,
      0.016,
      clipWeatherToFog
        ? {
            clipToFog: true,
            visibleRegion: this.fogLayer.getVisibleRegion(),
            exploredRegion: game.fog.explored ?? [],
            rememberExplored: game.fog.rememberExplored ?? false
          }
        : undefined
    );
    this.movementPathLayer.update(game.entities, game.grid.size, camera.zoom, isRoomOpen);
    this.lightsLayer.update(game.entities, selectedIds, isPlayerPreview);
    this.wallsLayer.update(game.entities, selectedIds, activeDraftWallPoints);
    this.rulerLayer.update(ruler, game.grid.size, camera.zoom);

    const selectedEntities = game.entities.filter((e) => selectedIds.includes(e.id));
    this.gizmoLayer.update(isPlayerPreview ? [] : selectedEntities, game.entities, camera.zoom, gridSize);

    // Marco verde de la pantalla de jugadores
    this.playerFrameLayout.update(
      game.playerCamera,
      game.playerViewport,
      showPlayerFrame && !isPlayerPreview,
      game.playerFrame
    );

    // Capa de herramientas de niebla (solo Máster)
    this.fogToolLayer.update(activeTool, game.fog.revealed ?? [], fogDragRect, isPlayerPreview);

    // Guardar referencias del último sync completo para habilitar fast-path de cámara
    this.hasCompletedFirstSync = true;
    this.lastSyncEntitiesRef = game.entities;
    this.lastSyncFogRef = game.fog;
    this.lastSyncAmbientRef = game.ambient;
    this.lastSyncGridRef = game.grid;
    this.lastSyncWeatherRef = game.weather;
    this.lastSyncRulerRef = ruler;
    this.lastSyncSelectedIdsRef = selectedIds;
    this.lastSyncDraftWallPointsRef = activeDraftWallPoints;
    this.lastSyncShowPlayerFrame = showPlayerFrame;
    this.lastSyncActiveTool = activeTool;
    this.lastSyncFogDragRectRef = fogDragRect;
    this.lastSyncTokenNameVis = tokenNameVis;
    this.lastSyncTokenStatusPos = tokenStatusPos;
    this.lastSyncStatusAnimsEnabled = statusAnimsEnabled;
    this.lastSyncStatusAnimsIntensity = statusAnimsIntensity;
    this.lastSyncAttackAnimsEnabled = attackAnimsEnabled;
    this.lastSyncDeathAnimationsRef = game.deathAnimations;
    this.lastSyncOnlineRoomOpen = isRoomOpen;
    this.lastSyncScreenW = width;
    this.lastSyncScreenH = height;
  }

  /**
   * Recalcula visión, luces, niebla, tejados, tokens, efectos y clima para TODOS los PJ
   * cuando cambia una puerta animada (apertura/cierre) o una cruz giratoria, sin depender de qué ficha esté seleccionada.
   */
  private recomputeVisionAndDependentLayers(deltaSec: number): void {
    if (!this.lastEntities || !this.lastCamera || !this.app || !this.app.renderer) return;
    const currentGrid = this.lastGridSize || 70;
    const width = this.app.screen.width;
    const height = this.app.screen.height;
    const isPlayerPrev = this.lastIsPlayerPreview ?? false;
    const fogEn = this.lastFogEnabled ?? false;

    const visibilities = visionManager.getTokensVisibility(this.lastEntities, currentGrid);
    const lights = lightManager.getLightsVisibility(this.lastEntities, currentGrid);
    this.lastVisibilities = visibilities;
    this.lastLights = lights;

    const fogBounds =
      this.lastWorldBounds ??
      (fogEn ? computeViewportWorldBounds(this.lastCamera, width, height) : null);

    const effectiveRevealed = mergeRevealedWithAlwaysVisibleRoofs(
      this.lastFogRevealed ?? [],
      this.lastEntities,
      this.lastPlayerRoofsMode
    );

    if (this.fogLayer) {
      this.fogLayer.update(
        this.app.renderer as Renderer,
        fogEn,
        isPlayerPrev,
        visibilities,
        this.lastFogExplored ?? [],
        fogBounds,
        currentGrid,
        effectiveRevealed,
        this.lastRememberExplored ?? false,
        lights,
        this.lastShowFarLightsInLoS ?? false
      );
    }

    this.roofsLayer?.syncEntities(
      this.lastEntities,
      visibilities,
      currentGrid,
      isPlayerPrev,
      this.isMaster ? this.lastMasterRoofViewMode : 'opaque',
      {
        fogEnabled: fogEn,
        explored: this.lastFogExplored ?? [],
        revealed: effectiveRevealed,
        rememberExplored: this.lastRememberExplored ?? false,
        playerRoofsMode: this.lastPlayerRoofsMode
      }
    );

    if (this.lastAmbient) {
      this.ambientLayer?.update(
        this.lastAmbient,
        lights,
        this.lastWorldBounds,
        deltaSec,
        visibilities
      );
    }

    const visibleRegion = this.fogLayer?.getVisibleRegion();
    this.tokensLayer?.syncEntities(
      this.lastEntities,
      this.lastSelectedIds,
      visibilities,
      isPlayerPrev,
      fogEn,
      currentGrid,
      this.lastCamera.zoom,
      visibleRegion
    );
    this.effectsLayer?.update(
      this.lastEntities,
      this.lastCamera,
      width,
      height,
      deltaSec,
      isPlayerPrev,
      fogEn,
      visibleRegion
    );
    this.statusEffectsLayer?.sync(
      this.lastEntities,
      visibilities,
      isPlayerPrev,
      fogEn,
      currentGrid,
      visibleRegion,
      this.tokensLayer
    );

    if (this.lastWeather && isWeatherActive(this.lastWeather)) {
      const clipWeatherToFog = fogEn && (!this.isMaster || isPlayerPrev);
      this.weatherLayer?.update(
        this.lastWeather,
        this.lastCamera,
        width,
        height,
        deltaSec,
        clipWeatherToFog
          ? {
              clipToFog: true,
              visibleRegion,
              exploredRegion: this.lastFogExplored ?? [],
              rememberExplored: this.lastRememberExplored ?? false
            }
          : undefined
      );
    }

    if (this.lastShowDebugOverlay && !isPlayerPrev) {
      this.debugVttLayer?.update(this.lastEntities, true);
    }
  }

  public setMasterRoofViewMode(mode: MasterRoofViewMode): void {
    const effectiveMode: MasterRoofViewMode = this.isMaster ? mode : 'opaque';
    this.lastMasterRoofViewMode = effectiveMode;
    this.roofsLayer?.setMasterRoofViewMode(effectiveMode);
  }

  public updateSnowballDraftPath(points: Point2D[], cursorWorldPos: Point2D | null, gridSize?: number): void {
    if (!this.isInitialized || this.isDestroyed || !this.snowballLayer) return;
    this.snowballLayer.updateDraftPath(points, cursorWorldPos, gridSize || this.lastGridSize || 70);
  }

  public updateThrowPreview(from: Point2D | null, to: Point2D | null, gridSize?: number): void {
    if (!this.isInitialized || this.isDestroyed || !this.effectAttacksLayer) return;
    this.effectAttacksLayer.setThrowPreview(from, to, gridSize || this.lastGridSize || 70);
  }

  public updateConePreview(
    preview: {
      origin: Point2D;
      directionDeg: number;
      lengthSquares: number;
      angleDeg: number;
      color: string;
      gridSize: number;
      highlightedTokens: Point2D[];
    } | null
  ): void {
    if (!this.isInitialized || this.isDestroyed || !this.effectAttacksLayer) return;
    this.effectAttacksLayer.setConePreview(preview);
  }

  public async destroy() {
    if (this.isDestroyed) return;
    this.isDestroyed = true;

    if (this.unsubTextureInvalidated) {
      this.unsubTextureInvalidated();
      this.unsubTextureInvalidated = null;
    }
    if (this.unsubAttackAnim) {
      this.unsubAttackAnim();
      this.unsubAttackAnim = null;
    }
    if (this.unsubSnowball) {
      this.unsubSnowball();
      this.unsubSnowball = null;
    }
    if (this.unsubEffectAttack) {
      this.unsubEffectAttack();
      this.unsubEffectAttack = null;
    }
    if (this.unsubMasterWeatherVis) {
      this.unsubMasterWeatherVis();
      this.unsubMasterWeatherVis = null;
    }

    if (this.initPromise) {
      try {
        await this.initPromise;
      } catch {}
    }

    this.statusEffectsLayer?.clearAll(this.tokensLayer);
    this.attackAnimationsLayer?.clearAll(this.tokensLayer);
    this.snowballLayer?.clearAll();
    this.effectAttacksLayer?.clearAll();
    this.roofsLayer?.dispose();
    this.effectZonesLayer?.dispose();
    if (this.isMaster) {
      performanceMonitor.setLiveStatusEffectsMetrics(null);
    }

    if (this.shockwaveFilter) {
      try {
        this.shockwaveFilter.destroy();
      } catch {}
      this.shockwaveFilter = null;
    }

    if (this.app && this.app.renderer) {
      try {
        this.app.destroy({ removeView: false, releaseGlobalResources: false }, { children: true });
      } catch (err) {
        console.warn('[PixiRenderer] Error durante destroy:', err);
      }
    }
  }
}
