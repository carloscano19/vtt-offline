import { create } from 'zustand';
import { Point2D } from '../types/entity';
import { DiagonalRule, RulerMode, RulerState } from '../types/game';

export type ActiveTool = 'select' | 'pan' | 'ruler' | 'wall' | 'door' | 'fogReveal' | 'fogHide' | 'light';
export type WallDrawMode = 'line' | 'rectangle';
export type SidebarTab = 'properties' | 'layers' | 'library' | 'effects' | 'music';
export type DtpToolTab = 'attack' | 'bestiary' | 'crits' | 'maneuvers' | 'fumbles';

const DTP_PANEL_STORAGE_KEY = 'vtt_dtp_panel_open_v1';

function readInitialDtpPanelOpen(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    return window.localStorage.getItem(DTP_PANEL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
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
  dtpCalculatorOpen: boolean;
  dtpToolTab: DtpToolTab;
  dtpAttackerId: string | null;
  dtpDefenderId: string | null;
  dtpTargetingAttackerId: string | null;
  dtpFocusNonce: number;

  // Acciones
  setActiveTool: (tool: ActiveTool) => void;
  setSelectedEntityIds: (ids: string[]) => void;
  selectEntity: (id: string, multiple?: boolean) => void;
  clearSelection: () => void;
  setActiveSidebarTab: (tab: SidebarTab | null) => void;
  setIsPlayerPreviewMode: (preview: boolean) => void;
  setShowPlayerFrame: (show: boolean) => void;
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
  setDtpCalculatorOpen: (open: boolean) => void;
  setDtpToolTab: (tab: DtpToolTab) => void;
  setDtpAttackerId: (id: string | null) => void;
  setDtpDefenderId: (id: string | null) => void;
  startDtpAttackTargeting: (attackerId: string) => void;
  cancelDtpAttackTargeting: () => void;
  selectDtpCombatPair: (attackerId: string, defenderId: string) => void;
}

export const useUIStore = create<UIStoreState>((set) => ({
  activeTool: 'select',
  wallDrawMode: 'line',
  selectedEntityIds: [],
  activeSidebarTab: 'properties',

  isPlayerPreviewMode: false,
  showPlayerFrame: true,
  showResetFogConfirm: false,
  showAuthModal: false,
  showCreditsModal: false,
  editingTokenStatusesId: null,
  toasts: [],

  dtpPanelOpen: readInitialDtpPanelOpen(),
  dtpCalculatorOpen: true,
  dtpToolTab: 'attack',
  dtpAttackerId: null,
  dtpDefenderId: null,
  dtpTargetingAttackerId: null,
  dtpFocusNonce: 0,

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

  setDtpCalculatorOpen: (open) => set({ dtpCalculatorOpen: open }),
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
  selectDtpCombatPair: (attackerId, defenderId) => {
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
      dtpFocusNonce: state.dtpFocusNonce + 1
    }));
  }
}));
