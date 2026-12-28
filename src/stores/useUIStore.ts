import { create } from 'zustand';
import { Point2D } from '../types/entity';
import type {
  AttackAnimationOutcome,
  AttackAnimationType,
  AttackSpellVariant
} from '../modules/combat/attackAnimations';
import { DiagonalRule, RulerMode, RulerState } from '../types/game';
import type { DtpMonster } from '../modules/dtp/dtpTables';

import {
  clampSnowballSpeed,
  SNOWBALL_DEFAULT_SPEED
} from '../modules/effects/snowballEffect';
import type { ConePresetId, ThrowProjectileType } from '../modules/effects/effectAttackEvents';

export type ActiveTool = 'select' | 'pan' | 'ruler' | 'wall' | 'door' | 'fogReveal' | 'fogHide' | 'light' | 'snowballPath' | 'throwAttack' | 'coneAttack';
export type WallDrawMode = 'line' | 'rectangle';
export type SidebarTab = 'properties' | 'layers' | 'library' | 'effects' | 'music';
export type DtpToolTab = 'attack' | 'bestiary' | 'crits' | 'maneuvers' | 'fumbles' | 'social';

export interface DtpCalculatorPrefill {
  bonusStat: 'BO' | 'BL' | 'BM';
  extraBonus: number;
  extraDefense?: number;
}
export type MasterRoofViewMode = 'transparent' | 'opaque' | 'hidden';

const DTP_PANEL_STORAGE_KEY = 'vtt_dtp_panel_open_v1';
export const DTP_PANEL_WIDTH_STORAGE_KEY = 'vtt_dtp_panel_width_v1';
export const MASTER_ROOF_VIEW_STORAGE_KEY = 'vtt_master_roof_view_mode_v1';
export const DEFAULT_DTP_PANEL_WIDTH = 420;
export const MIN_DTP_PANEL_WIDTH = 340;
export const MAX_DTP_PANEL_WIDTH = 760;

export function clampDtpPanelWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_DTP_PANEL_WIDTH;
  const maxAllowed =
    typeof window !== 'undefined' && window.innerWidth > 0
      ? Math.max(MIN_DTP_PANEL_WIDTH, Math.min(MAX_DTP_PANEL_WIDTH, window.innerWidth - 380))
      : MAX_DTP_PANEL_WIDTH;
  return Math.max(MIN_DTP_PANEL_WIDTH, Math.min(maxAllowed, Math.round(width)));
}

function readInitialDtpPanelOpen(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    return window.localStorage.getItem(DTP_PANEL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function readInitialDtpPanelWidth(): number {
  if (typeof window === 'undefined' || !window.localStorage) return DEFAULT_DTP_PANEL_WIDTH;
  try {
    const raw = window.localStorage.getItem(DTP_PANEL_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_DTP_PANEL_WIDTH;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampDtpPanelWidth(parsed) : DEFAULT_DTP_PANEL_WIDTH;
  } catch {
    return DEFAULT_DTP_PANEL_WIDTH;
  }
}

export function readInitialMasterRoofViewMode(): MasterRoofViewMode {
  if (typeof window === 'undefined' || !window.localStorage) return 'transparent';
  try {
    const raw = window.localStorage.getItem(MASTER_ROOF_VIEW_STORAGE_KEY);
    if (raw === 'transparent' || raw === 'opaque' || raw === 'hidden') {
      return raw;
    }
    return 'transparent';
  } catch {
    return 'transparent';
  }
}

export interface DtpBestiaryPrompt {
  entityId: string;
  entityName: string;
  monster: DtpMonster;
}

export interface ToastNotification {
  id: string;
  message: string;
  type?: 'info' | 'success' | 'warning';
  action?: {
    label: string;
    onClick: () => void;
  };
}

interface UIStoreState {
  activeTool: ActiveTool;
  wallDrawMode: WallDrawMode;
  selectedEntityIds: string[];
  activeSidebarTab: SidebarTab | null;

  // Modos de visualización
  isPlayerPreviewMode: boolean; // Vista jugadores en la pantalla del máster
  showPlayerFrame: boolean; // Marco TV verde discontinuo
  /** Preferencia LOCAL del máster para ver a través de tejados (nunca se sincroniza con TV ni remotos). */
  masterRoofViewMode: MasterRoofViewMode;

  // Regla
  ruler: RulerState & { measuring: boolean };

  // Modales y overlays
  showDebugVttOverlay: boolean;
  showSaveLoadModal: boolean;
  showDisplaysModal: boolean;
  showResetFogConfirm: boolean;
  showAuthModal: boolean;
  showCreditsModal: boolean;
  editingTokenStatusesId: string | null;
  toasts: ToastNotification[];

  // Panel lateral izquierdo DTP (solo máster)
  dtpPanelOpen: boolean;
  dtpPanelWidth: number;
  dtpCalculatorOpen: boolean;
  dtpCalculatorModalOpen: boolean;
  dtpCalculatorModalTemporarilyHidden: boolean;
  /** Estado plegado/desplegado de "Acciones de {atacante}" en la calculadora D100 (solo en memoria de sesión). */
  dtpActionsExpanded: boolean;
  attackAnimTargeting: {
    attackerId: string;
    type: AttackAnimationType;
    outcome: AttackAnimationOutcome;
    spellVariant: AttackSpellVariant;
  } | null;
  dtpToolTab: DtpToolTab;
  dtpAttackerId: string | null;
  dtpDefenderId: string | null;
  dtpTargetingAttackerId: string | null;
  dtpGuidedAttackPair: { attackerId: string; defenderId: string } | null;
  dtpTokenActionsEntityId: string | null;
  dtpCalculatorPrefill: DtpCalculatorPrefill | null;
  dtpFocusNonce: number;
  dtpBestiaryLinkerTokenId: string | null;
  dtpBestiaryPrompt: DtpBestiaryPrompt | null;
  hoveredDtpEntityId: string | null;

  // Mensajes privados y enlace QR personal por jugador (solo máster)
  showPrivateMessagesModal: boolean;
  privateMessageTargetPlayer: string | null;
  playerLinkModalTarget: { playerName: string; tokenName?: string } | null;

  // Panel de Rendimiento (solo máster)
  showPerformancePanel: boolean;

  // Editor de mapas local (solo máster)
  mapEditorOpen: boolean;
  /** Contador local del máster para forzar el remontaje de PixiCanvas tras cerrar el editor o recuperar WebGL. */
  boardRenderKey: number;

  // Efecto efímero «Bola de nieve rodando» (solo memoria local, nunca persistido en partida)
  lastSnowballPath: Point2D[] | null;
  snowballSpeedCellsPerSec: number;
  snowballNoAcceleration: boolean;

  // Herramienta «Lanzamiento» (Ataques con efecto)
  throwProjectile: ThrowProjectileType;
  throwImpactPrompt: { x: number; y: number } | null;
  setThrowProjectile: (p: ThrowProjectileType) => void;
  setThrowImpactPrompt: (pos: { x: number; y: number } | null) => void;

  // Herramienta «Cono» (Ataques con efecto)
  conePreset: ConePresetId;
  coneLengthSquares: number;
  coneAngleDeg: number;
  coneLeaveZone: boolean;
  setConePreset: (p: ConePresetId) => void;
  setConeLengthSquares: (len: number) => void;
  setConeAngleDeg: (deg: number) => void;
  setConeLeaveZone: (leave: boolean) => void;

  // Acciones
  setActiveTool: (tool: ActiveTool) => void;
  setSelectedEntityIds: (ids: string[]) => void;
  selectEntity: (id: string, multiple?: boolean) => void;
  clearSelection: () => void;
  setActiveSidebarTab: (tab: SidebarTab | null) => void;
  setIsPlayerPreviewMode: (preview: boolean) => void;
  setShowPlayerFrame: (show: boolean) => void;
  setMasterRoofViewMode: (mode: MasterRoofViewMode) => void;
  cycleMasterRoofViewMode: () => MasterRoofViewMode;
  setShowResetFogConfirm: (show: boolean) => void;

  setRulerMode: (mode: RulerMode) => void;
  setRulerDiagonalRule: (rule: DiagonalRule) => void;
  setRulerVisibleToPlayers: (visible: boolean) => void;
  startRulerMeasure: (pos: Point2D) => void;
  updateRulerMeasure: (pos: Point2D) => void;
  endRulerMeasure: () => void;
  clearRuler: () => void;

  setShowDebugVttOverlay: (show: boolean) => void;
  setShowSaveLoadModal: (show: boolean) => void;
  setShowDisplaysModal: (show: boolean) => void;
  setShowAuthModal: (show: boolean) => void;
  setShowCreditsModal: (show: boolean) => void;
  setEditingTokenStatusesId: (id: string | null) => void;
  setWallDrawMode: (mode: WallDrawMode) => void;
  addToast: (
    message: string,
    type?: 'info' | 'success' | 'warning',
    durationMs?: number,
    action?: { label: string; onClick: () => void }
  ) => void;
  removeToast: (id: string) => void;

  // Acciones DTP (solo máster)
  setDtpPanelOpen: (open: boolean) => void;
  setDtpPanelWidth: (width: number) => void;
  setDtpCalculatorOpen: (open: boolean) => void;
  setDtpCalculatorModalOpen: (open: boolean) => void;
  setDtpActionsExpanded: (open: boolean) => void;
  temporarilyHideDtpCalculatorModal: (durationMs: number) => void;
  restoreDtpCalculatorModal: () => void;
  startAttackAnimTargeting: (
    attackerId: string,
    type?: AttackAnimationType,
    outcome?: AttackAnimationOutcome,
    spellVariant?: AttackSpellVariant
  ) => void;
  updateAttackAnimTargeting: (
    partial: Partial<{
      type: AttackAnimationType;
      outcome: AttackAnimationOutcome;
      spellVariant: AttackSpellVariant;
    }>
  ) => void;
  cancelAttackAnimTargeting: () => void;
  setDtpToolTab: (tab: DtpToolTab) => void;
  setDtpAttackerId: (id: string | null) => void;
  setDtpDefenderId: (id: string | null) => void;
  startDtpAttackTargeting: (attackerId: string) => void;
  cancelDtpAttackTargeting: () => void;
  openDtpGuidedAttack: (attackerId: string, defenderId: string) => void;
  closeDtpGuidedAttack: () => void;
  openDtpTokenActionsModal: (entityId: string) => void;
  closeDtpTokenActionsModal: () => void;
  selectDtpCombatPair: (
    attackerId: string,
    defenderId: string,
    prefill?: DtpCalculatorPrefill | null
  ) => void;
  openDtpCombatPairInModal: (
    attackerId: string,
    defenderId: string,
    prefill?: DtpCalculatorPrefill | null
  ) => void;
  setDtpCalculatorPrefill: (prefill: DtpCalculatorPrefill | null) => void;
  consumeDtpCalculatorPrefill: () => DtpCalculatorPrefill | null;
  openDtpBestiaryLinker: (tokenId: string) => void;
  closeDtpBestiaryLinker: () => void;
  setDtpBestiaryPrompt: (prompt: DtpBestiaryPrompt | null) => void;
  dismissDtpBestiaryPrompt: () => void;
  setHoveredDtpEntityId: (id: string | null) => void;
  openPrivateMessagesModal: (playerName?: string | null) => void;
  closePrivateMessagesModal: () => void;
  openPlayerLinkModal: (playerName: string, tokenName?: string) => void;
  closePlayerLinkModal: () => void;
  setShowPerformancePanel: (show: boolean) => void;
  togglePerformancePanel: () => void;
  setMapEditorOpen: (open: boolean) => void;
  bumpBoardRenderKey: () => void;
  setLastSnowballPath: (path: Point2D[] | null) => void;
  setSnowballSpeedCellsPerSec: (speed: number) => void;
  setSnowballNoAcceleration: (noAccel: boolean) => void;
}

let dtpModalTempHideTimer: ReturnType<typeof setTimeout> | null = null;

export const useUIStore = create<UIStoreState>((set) => ({
  activeTool: 'select',
  wallDrawMode: 'line',
  selectedEntityIds: [],
  activeSidebarTab: 'properties',

  isPlayerPreviewMode: false,
  showPlayerFrame: true,
  masterRoofViewMode: readInitialMasterRoofViewMode(),
  showResetFogConfirm: false,
  showAuthModal: false,
  showCreditsModal: false,
  editingTokenStatusesId: null,
  toasts: [],

  dtpPanelOpen: readInitialDtpPanelOpen(),
  dtpPanelWidth: readInitialDtpPanelWidth(),
  dtpCalculatorOpen: false,
  dtpCalculatorModalOpen: false,
  dtpCalculatorModalTemporarilyHidden: false,
  dtpActionsExpanded: false,
  attackAnimTargeting: null,
  dtpToolTab: 'attack',
  dtpAttackerId: null,
  dtpDefenderId: null,
  dtpTargetingAttackerId: null,
  dtpGuidedAttackPair: null,
  dtpTokenActionsEntityId: null,
  dtpCalculatorPrefill: null,
  dtpFocusNonce: 0,
  dtpBestiaryLinkerTokenId: null,
  dtpBestiaryPrompt: null,
  hoveredDtpEntityId: null,
  showPrivateMessagesModal: false,
  privateMessageTargetPlayer: null,
  playerLinkModalTarget: null,
  showPerformancePanel: false,
  mapEditorOpen: false,
  boardRenderKey: 0,

  lastSnowballPath: null,
  snowballSpeedCellsPerSec: SNOWBALL_DEFAULT_SPEED,
  snowballNoAcceleration: false,

  throwProjectile: 'box',
  throwImpactPrompt: null,
  setThrowProjectile: (p) => set({ throwProjectile: p }),
  setThrowImpactPrompt: (pos) => set({ throwImpactPrompt: pos }),

  conePreset: 'frost_shout',
  coneLengthSquares: 4,
  coneAngleDeg: 60,
  coneLeaveZone: true,
  setConePreset: (p) => set({ conePreset: p }),
  setConeLengthSquares: (len) => set({ coneLengthSquares: Math.max(0.5, Math.round(len * 2) / 2) }),
  setConeAngleDeg: (deg) => set({ coneAngleDeg: Math.max(10, Math.min(360, Math.round(deg))) }),
  setConeLeaveZone: (leave) => set({ coneLeaveZone: leave }),

  ruler: {
    active: false,
    measuring: false,
    mode: 'straight',
    diagonalRule: '5e',
    startPos: null,
    currentPos: null,
    visibleToPlayers: false
  },

  showDebugVttOverlay: true,
  showSaveLoadModal: false,
  showDisplaysModal: false,

  setActiveTool: (tool) => {
    set((state) => ({
      activeTool: tool,
      ruler: {
        ...state.ruler,
        active: tool === 'ruler',
        measuring: false,
        startPos: null,
        currentPos: null
      }
    }));
  },

  setWallDrawMode: (mode) => set({ wallDrawMode: mode }),

  setSelectedEntityIds: (ids) => set({ selectedEntityIds: ids }),

  selectEntity: (id, multiple = false) => {
    set((state) => {
      if (multiple) {
        const exists = state.selectedEntityIds.includes(id);
        return {
          selectedEntityIds: exists
            ? state.selectedEntityIds.filter((item) => item !== id)
            : [...state.selectedEntityIds, id]
        };
      }
      return { selectedEntityIds: [id] };
    });
  },

  clearSelection: () => set({ selectedEntityIds: [] }),

  setActiveSidebarTab: (tab) => set({ activeSidebarTab: tab }),

  setRulerMode: (mode) =>
    set((state) => ({
      ruler: { ...state.ruler, mode }
    })),

  setRulerDiagonalRule: (diagonalRule) =>
    set((state) => ({
      ruler: { ...state.ruler, diagonalRule }
    })),

  setRulerVisibleToPlayers: (visibleToPlayers) =>
    set((state) => ({
      ruler: { ...state.ruler, visibleToPlayers }
    })),

  startRulerMeasure: (pos) =>
    set((state) => ({
      ruler: {
        ...state.ruler,
        active: true,
        measuring: true,
        startPos: pos,
        currentPos: pos
      }
    })),

  updateRulerMeasure: (pos) =>
    set((state) => {
      if (!state.ruler.measuring) return state;
      return {
        ruler: {
          ...state.ruler,
          currentPos: pos
        }
      };
    }),

  endRulerMeasure: () =>
    set((state) => ({
      ruler: {
        ...state.ruler,
        measuring: false
      }
    })),

  clearRuler: () =>
    set((state) => ({
      ruler: {
        ...state.ruler,
        startPos: null,
        currentPos: null,
        measuring: false
      }
    })),

  setShowDebugVttOverlay: (show) => set({ showDebugVttOverlay: show }),
  setShowSaveLoadModal: (show) => set({ showSaveLoadModal: show }),
  setShowDisplaysModal: (show) => set({ showDisplaysModal: show }),
  setShowAuthModal: (show) => set({ showAuthModal: show }),
  setShowCreditsModal: (show) => set({ showCreditsModal: show }),
  setShowResetFogConfirm: (show) => set({ showResetFogConfirm: show }),
  setIsPlayerPreviewMode: (isPlayerPreviewMode) => set({ isPlayerPreviewMode }),
  setShowPlayerFrame: (showPlayerFrame) => set({ showPlayerFrame }),
  setEditingTokenStatusesId: (editingTokenStatusesId) => set({ editingTokenStatusesId }),
  addToast: (message, type = 'info', durationMs = 3500, action) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    set((state) => ({
      toasts: [...state.toasts, { id, message, type, action }]
    }));
    if (durationMs > 0) {
      setTimeout(() => {
        set((state) => ({
          toasts: state.toasts.filter((t) => t.id !== id)
        }));
      }, durationMs);
    }
  },
  removeToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id)
    })),

  setDtpPanelOpen: (open) => {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(DTP_PANEL_STORAGE_KEY, open ? '1' : '0');
      } catch {
        // ignore
      }
    }
    set({ dtpPanelOpen: open });
  },

  setDtpPanelWidth: (width) => {
    const clamped = clampDtpPanelWidth(width);
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(DTP_PANEL_WIDTH_STORAGE_KEY, String(clamped));
      } catch {
        // ignore
      }
    }
    set({ dtpPanelWidth: clamped });
  },

  setDtpCalculatorOpen: (open) => set({ dtpCalculatorOpen: open }),
  setDtpCalculatorModalOpen: (open) =>
    set({
      dtpCalculatorModalOpen: open,
      dtpCalculatorModalTemporarilyHidden: open ? false : false
    }),
  setDtpActionsExpanded: (open) => set({ dtpActionsExpanded: Boolean(open) }),
  temporarilyHideDtpCalculatorModal: (durationMs) => {
    if (dtpModalTempHideTimer !== null) {
      clearTimeout(dtpModalTempHideTimer);
      dtpModalTempHideTimer = null;
    }
    set({ dtpCalculatorModalTemporarilyHidden: true });
    const safeMs = Math.max(200, Math.min(4000, Math.round(durationMs)));
    dtpModalTempHideTimer = setTimeout(() => {
      dtpModalTempHideTimer = null;
      set({ dtpCalculatorModalTemporarilyHidden: false });
    }, safeMs);
  },
  restoreDtpCalculatorModal: () => {
    if (dtpModalTempHideTimer !== null) {
      clearTimeout(dtpModalTempHideTimer);
      dtpModalTempHideTimer = null;
    }
    set({ dtpCalculatorModalTemporarilyHidden: false });
  },
  startAttackAnimTargeting: (attackerId, type = 'sword', outcome = 'hit', spellVariant = 'arcane') =>
    set({
      activeTool: 'select',
      dtpTargetingAttackerId: null,
      attackAnimTargeting: { attackerId, type, outcome, spellVariant }
    }),
  updateAttackAnimTargeting: (partial) =>
    set((state) => ({
      attackAnimTargeting: state.attackAnimTargeting
        ? { ...state.attackAnimTargeting, ...partial }
        : null
    })),
  cancelAttackAnimTargeting: () => set({ attackAnimTargeting: null }),
  setDtpToolTab: (tab) => set({ dtpToolTab: tab, dtpCalculatorOpen: true }),
  setDtpAttackerId: (id) =>
    set((state) => ({
      dtpAttackerId: id,
      dtpPanelOpen: true,
      dtpCalculatorOpen: true,
      dtpToolTab: 'attack',
      dtpFocusNonce: state.dtpFocusNonce + 1
    })),
  setDtpDefenderId: (id) =>
    set((state) => ({
      dtpDefenderId: id,
      dtpPanelOpen: true,
      dtpCalculatorOpen: true,
      dtpToolTab: 'attack',
      dtpFocusNonce: state.dtpFocusNonce + 1
    })),
  startDtpAttackTargeting: (attackerId) =>
    set({
      activeTool: 'select',
      dtpTargetingAttackerId: attackerId,
      dtpAttackerId: attackerId
    }),
  cancelDtpAttackTargeting: () => set({ dtpTargetingAttackerId: null }),
  openDtpGuidedAttack: (attackerId, defenderId) =>
    set({
      dtpTargetingAttackerId: null,
      dtpGuidedAttackPair: { attackerId, defenderId }
    }),
  closeDtpGuidedAttack: () =>
    set({
      dtpGuidedAttackPair: null,
      dtpTargetingAttackerId: null
    }),
  openDtpTokenActionsModal: (entityId) => set({ dtpTokenActionsEntityId: entityId }),
  closeDtpTokenActionsModal: () => set({ dtpTokenActionsEntityId: null }),
  selectDtpCombatPair: (attackerId, defenderId, prefill) => {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(DTP_PANEL_STORAGE_KEY, '1');
      } catch {
        // ignore
      }
    }
    set((state) => ({
      dtpTargetingAttackerId: null,
      dtpAttackerId: attackerId,
      dtpDefenderId: defenderId,
      dtpPanelOpen: true,
      dtpCalculatorOpen: true,
      dtpToolTab: 'attack',
      ...(prefill !== undefined ? { dtpCalculatorPrefill: prefill } : {}),
      dtpFocusNonce: state.dtpFocusNonce + 1
    }));
  },
  openDtpCombatPairInModal: (attackerId, defenderId, prefill) => {
    set((state) => ({
      dtpTargetingAttackerId: null,
      dtpGuidedAttackPair: null,
      dtpAttackerId: attackerId,
      dtpDefenderId: defenderId,
      dtpToolTab: 'attack',
      dtpCalculatorModalOpen: true,
      dtpCalculatorModalTemporarilyHidden: false,
      ...(prefill !== undefined ? { dtpCalculatorPrefill: prefill } : {}),
      dtpFocusNonce: state.dtpFocusNonce + 1
    }));
  },
  setDtpCalculatorPrefill: (prefill) => set({ dtpCalculatorPrefill: prefill }),
  consumeDtpCalculatorPrefill: () => {
    let consumed: DtpCalculatorPrefill | null = null;
    set((state) => {
      consumed = state.dtpCalculatorPrefill;
      if (!consumed) return state;
      return { dtpCalculatorPrefill: null };
    });
    return consumed;
  },
  openDtpBestiaryLinker: (tokenId) => set({ dtpBestiaryLinkerTokenId: tokenId }),
  closeDtpBestiaryLinker: () => set({ dtpBestiaryLinkerTokenId: null }),
  setDtpBestiaryPrompt: (prompt) => set({ dtpBestiaryPrompt: prompt }),
  dismissDtpBestiaryPrompt: () => set({ dtpBestiaryPrompt: null }),
  setHoveredDtpEntityId: (id) => set({ hoveredDtpEntityId: id }),
  openPrivateMessagesModal: (playerName = null) =>
    set({
      showPrivateMessagesModal: true,
      privateMessageTargetPlayer: playerName
    }),
  closePrivateMessagesModal: () => set({ showPrivateMessagesModal: false }),
  openPlayerLinkModal: (playerName, tokenName) =>
    set({
      playerLinkModalTarget: { playerName, tokenName }
    }),
  closePlayerLinkModal: () => set({ playerLinkModalTarget: null }),
  setShowPerformancePanel: (show) => set({ showPerformancePanel: show }),
  togglePerformancePanel: () => set((state) => ({ showPerformancePanel: !state.showPerformancePanel })),
  setMapEditorOpen: (open) =>
    set((state) => ({
      mapEditorOpen: open,
      boardRenderKey:
        state.mapEditorOpen && !open ? state.boardRenderKey + 1 : state.boardRenderKey
    })),
  bumpBoardRenderKey: () =>
    set((state) => ({ boardRenderKey: state.boardRenderKey + 1 })),
  setMasterRoofViewMode: (mode) => {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(MASTER_ROOF_VIEW_STORAGE_KEY, mode);
      } catch {
        // ignore
      }
    }
    set({ masterRoofViewMode: mode });
  },
  setLastSnowballPath: (path) =>
    set({ lastSnowballPath: path && path.length >= 2 ? path.map((p) => ({ x: p.x, y: p.y })) : null }),
  setSnowballSpeedCellsPerSec: (speed) => set({ snowballSpeedCellsPerSec: clampSnowballSpeed(speed) }),
  setSnowballNoAcceleration: (noAccel) => set({ snowballNoAcceleration: Boolean(noAccel) }),
  cycleMasterRoofViewMode: () => {
    let next: MasterRoofViewMode = 'transparent';
    set((state) => {
      next =
        state.masterRoofViewMode === 'transparent'
          ? 'opaque'
          : state.masterRoofViewMode === 'opaque'
            ? 'hidden'
            : 'transparent';
      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          window.localStorage.setItem(MASTER_ROOF_VIEW_STORAGE_KEY, next);
        } catch {
          // ignore
        }
      }
      return { masterRoofViewMode: next };
    });
    return next;
  }
}));
