import { create } from 'zustand';
import { debugInitialization } from '@/utils/debugLogger';
import { clamp } from '@/utils/math';
import {
  applyPreset,
  DEFAULT_PRESET,
  GRAPHICS_PRESETS,
  type GraphicsPresetName,
  type GraphicsSettings,
} from '@/data/graphicsSettings';

export type ScreenType = 'main-menu' | 'game' | 'lobby' | 'loading' | 'settings';
export type NotificationType = 'info' | 'warning' | 'error' | 'success';

/** Not every browser has it, and TypeScript does not know it. */
type KeyboardLocker = Navigator & {
  keyboard?: { lock?: (keys: string[]) => Promise<void> };
};

export interface Notification {
  id: string;
  type: NotificationType;
  message: string;
  duration: number;
}

// Debug settings for console logging groups
export interface DebugSettings {
  // Master toggle
  debugEnabled: boolean;
  // Rendering
  debugAnimation: boolean;
  debugMesh: boolean;
  debugTerrain: boolean;
  debugShaders: boolean;
  debugPostProcessing: boolean;
  // Gameplay
  debugBuildingPlacement: boolean;
  debugCombat: boolean;
  debugResources: boolean;
  debugProduction: boolean;
  debugSpawning: boolean;
  // Systems
  debugAI: boolean;
  debugPathfinding: boolean;
  // Assets & Initialization
  debugAssets: boolean;
  debugInitialization: boolean;
  // Audio
  debugAudio: boolean;
  // Networking
  debugNetworking: boolean;
  // Performance
  debugPerformance: boolean;
}

// Performance metrics for display
export interface PerformanceMetrics {
  cpuTime: number; // milliseconds spent in JS/game logic
  gpuTime: number; // estimated GPU time (frame time - cpu time)
  frameTime: number; // total frame time in ms
  triangles: number; // triangles rendered this frame
  drawCalls: number; // draw calls this frame
  renderWidth: number; // actual render width in pixels
  renderHeight: number; // actual render height in pixels
  displayWidth: number; // display/canvas width in pixels
  displayHeight: number; // display/canvas height in pixels
  // GPU indirect rendering status
}

// GPU adapter info for display
export interface GpuInfo {
  name: string; // Device description (e.g., "NVIDIA GeForce RTX 4090")
  vendor: string; // Vendor name (e.g., "nvidia", "amd", "intel")
  architecture: string; // Architecture (e.g., "ampere")
  isIntegrated: boolean; // True if likely an integrated GPU
}

// ============================================
// LOCALSTORAGE PERSISTENCE
// ============================================

const GRAPHICS_SETTINGS_KEY = 'voidstrike_graphics_settings';
const FIRST_STEPS_KEY = 'voidstrike_first_steps_done';
const AUDIO_SETTINGS_KEY = 'voidstrike_audio_settings';
const PILOT_SENSITIVITY_KEY = 'voidstrike_pilot_sensitivity';

interface AudioSettings {
  musicEnabled: boolean;
  soundEnabled: boolean;
  musicVolume: number;
  soundVolume: number;
  voicesEnabled: boolean;
  alertsEnabled: boolean;
  voiceVolume: number;
  alertVolume: number;
}

type SavedAudioState = AudioSettings & { version: number };

/** Raised when settings are added or change their meaning. Older ones are dropped. */
const SETTINGS_VERSION = 5;
const AUDIO_SETTINGS_VERSION = 1;

function rememberFirstSteps(areDone: boolean): void {
  try {
    if (areDone) localStorage.setItem(FIRST_STEPS_KEY, 'true');
    else localStorage.removeItem(FIRST_STEPS_KEY);
  } catch (e) {
    debugInitialization.warn('Failed to remember the first steps:', e);
  }
}

function loadPilotSensitivity(): number {
  if (typeof localStorage === 'undefined') return 1;
  try {
    return clamp(Number(localStorage.getItem(PILOT_SENSITIVITY_KEY)) || 1, 0.2, 3);
  } catch {
    return 1;
  }
}

function areFirstStepsDone(): boolean {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return true;
  try {
    return localStorage.getItem(FIRST_STEPS_KEY) !== null;
  } catch {
    return true;
  }
}

function saveGraphicsSettings(settings: GraphicsSettings): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      GRAPHICS_SETTINGS_KEY,
      JSON.stringify({ version: SETTINGS_VERSION, settings })
    );
  } catch (e) {
    debugInitialization.warn('Failed to save graphics settings:', e);
  }
}

/** The graphics settings this player chose, or null if they never did. */
export function loadGraphicsSettings(): GraphicsSettings | null {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return null;
  try {
    const saved = JSON.parse(localStorage.getItem(GRAPHICS_SETTINGS_KEY) ?? 'null') as {
      version: number;
      settings: GraphicsSettings;
    } | null;
    if (saved?.version !== SETTINGS_VERSION) return null;
    return { ...GRAPHICS_PRESETS[DEFAULT_PRESET], ...saved.settings };
  } catch (e) {
    debugInitialization.warn('Failed to load graphics settings:', e);
    return null;
  }
}

// ============================================
// LOCALSTORAGE PERSISTENCE (Audio Settings)
// ============================================

function saveAudioSettings(settings: AudioSettings): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    const saved: SavedAudioState = {
      musicEnabled: settings.musicEnabled,
      soundEnabled: settings.soundEnabled,
      musicVolume: settings.musicVolume,
      soundVolume: settings.soundVolume,
      voicesEnabled: settings.voicesEnabled,
      alertsEnabled: settings.alertsEnabled,
      voiceVolume: settings.voiceVolume,
      alertVolume: settings.alertVolume,
      version: AUDIO_SETTINGS_VERSION,
    };
    localStorage.setItem(AUDIO_SETTINGS_KEY, JSON.stringify(saved));
  } catch (e) {
    debugInitialization.warn('Failed to save audio settings:', e);
  }
}

function loadAudioSettings(): SavedAudioState | null {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return null;
  try {
    const saved = localStorage.getItem(AUDIO_SETTINGS_KEY);
    if (!saved) return null;

    const state = JSON.parse(saved) as SavedAudioState;

    // Version check for future migrations
    if (state.version !== AUDIO_SETTINGS_VERSION) {
      debugInitialization.log('[Audio] Settings version mismatch, using defaults');
      return null;
    }

    return state;
  } catch (e) {
    debugInitialization.warn('Failed to load audio settings:', e);
    return null;
  }
}

// Load audio settings at module initialization
const savedAudioSettings = loadAudioSettings();

// ============================================
// SESSIONSTORAGE PERSISTENCE (Debug Settings)
// ============================================

const DEBUG_SETTINGS_KEY = 'voidstrike_debug_settings';

function saveDebugSettings(settings: DebugSettings): void {
  if (typeof window === 'undefined' || typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(DEBUG_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Silently fail - debug settings not critical
  }
}

function loadDebugSettings(): DebugSettings | null {
  if (typeof window === 'undefined' || typeof sessionStorage === 'undefined') return null;
  try {
    const saved = sessionStorage.getItem(DEBUG_SETTINGS_KEY);
    if (!saved) return null;
    return JSON.parse(saved) as DebugSettings;
  } catch {
    return null;
  }
}

// Load debug settings at module initialization (before store is created)
const savedDebugSettings = loadDebugSettings();

// ============================================
// UI STATE TYPES
// ============================================

/** Information that can be painted onto the ground, in the order the O key shows it. */
export const GAME_OVERLAYS = [
  'none',
  'elevation',
  'threat',
  'navmesh',
  'resource',
  'buildable',
] as const;

export type GameOverlayType = (typeof GAME_OVERLAYS)[number];

// Overlay settings
export interface OverlaySettings {
  activeOverlay: GameOverlayType;
  // Real-time overlay states (hold-to-show)
  showAttackRange: boolean;
  showVisionRange: boolean;
}

export interface UIState {
  // Screen management
  currentScreen: ScreenType;
  previousScreen: ScreenType | null;

  // Modal/overlay state
  isModalOpen: boolean;
  modalContent: React.ReactNode | null;

  // HUD menu state (centralized for edge scroll control)
  showOptionsMenu: boolean;
  showOverlayMenu: boolean;
  showPlayerStatus: boolean;
  /** Tasks for a first match, until all have been done. */
  showFirstSteps: boolean;

  // Notifications
  notifications: Notification[];

  // Tooltip
  tooltipContent: string | null;
  tooltipPosition: { x: number; y: number } | null;

  // Context menu
  contextMenuOpen: boolean;
  contextMenuPosition: { x: number; y: number } | null;
  contextMenuItems: Array<{ label: string; action: () => void }>;

  // Settings
  soundEnabled: boolean;
  musicEnabled: boolean;
  soundVolume: number;
  musicVolume: number;
  // Granular audio settings
  voicesEnabled: boolean;
  alertsEnabled: boolean;
  voiceVolume: number;
  alertVolume: number;
  /** Of the mouse, for looking around as one of the units. */
  pilotSensitivity: number;
  showFPS: boolean;
  showPing: boolean;

  // Graphics settings
  graphicsSettings: GraphicsSettings;
  showGraphicsOptions: boolean;
  gpuInfo: GpuInfo | null;

  // Sound settings
  showSoundOptions: boolean;

  // Fullscreen
  isFullscreen: boolean;

  // Debug settings
  debugSettings: DebugSettings;
  showDebugMenu: boolean;

  // Performance panel
  showPerformancePanel: boolean;

  // Debug console
  consoleEnabled: boolean;
  showConsole: boolean;

  // Overlay settings for strategic view
  overlaySettings: OverlaySettings;

  // Performance metrics (updated from render loop)
  performanceMetrics: PerformanceMetrics;

  // Actions
  setScreen: (screen: ScreenType) => void;
  goBack: () => void;
  openModal: (content: React.ReactNode) => void;
  closeModal: () => void;
  addNotification: (type: NotificationType, message: string, duration?: number) => void;
  removeNotification: (id: string) => void;
  showTooltip: (content: string, x: number, y: number) => void;
  hideTooltip: () => void;
  openContextMenu: (
    x: number,
    y: number,
    items: Array<{ label: string; action: () => void }>
  ) => void;
  closeContextMenu: () => void;
  toggleSound: () => void;
  toggleMusic: () => void;
  setSoundVolume: (volume: number) => void;
  setMusicVolume: (volume: number) => void;
  // Granular audio actions
  toggleVoices: () => void;
  toggleAlerts: () => void;
  setVoiceVolume: (volume: number) => void;
  setAlertVolume: (volume: number) => void;
  setPilotSensitivity: (sensitivity: number) => void;
  toggleFPS: () => void;
  togglePing: () => void;
  // Graphics settings actions
  toggleGraphicsOptions: () => void;
  setGraphicsSettings: (changes: Partial<GraphicsSettings>) => void;
  applyGraphicsPreset: (preset: GraphicsPresetName) => void;
  /** Changes the preset without remembering it as something the player has chosen. */
  suggestGraphics: (preset: GraphicsPresetName) => void;
  setGpuInfo: (info: GpuInfo | null) => void;
  // Sound settings actions
  toggleSoundOptions: () => void;
  // Fullscreen actions
  toggleFullscreen: () => void;
  setFullscreen: (isFullscreen: boolean) => void;
  // Debug settings actions
  toggleDebugMenu: () => void;
  toggleDebugSetting: (key: keyof DebugSettings) => void;
  setAllDebugSettings: (enabled: boolean) => void;
  // Performance panel actions
  togglePerformancePanel: () => void;
  // Debug console actions
  setConsoleEnabled: (enabled: boolean) => void;
  toggleConsole: () => void;
  setShowConsole: (show: boolean) => void;
  // HUD menu actions
  setShowOptionsMenu: (show: boolean) => void;
  setShowOverlayMenu: (show: boolean) => void;
  setShowPlayerStatus: (show: boolean) => void;
  setShowFirstSteps: (show: boolean) => void;
  closeAllMenus: () => void;
  // Overlay settings actions
  setActiveOverlay: (overlay: GameOverlayType) => void;
  toggleOverlay: (overlay: GameOverlayType) => void;
  /** Shows the next overlay, or none after the last one. */
  cycleOverlay: () => void;
  // Real-time overlay actions (RTS-style hold-to-show)
  setShowAttackRange: (show: boolean) => void;
  setShowVisionRange: (show: boolean) => void;
  // Performance metrics action
  updatePerformanceMetrics: (metrics: Partial<PerformanceMetrics>) => void;
}

export const useUIStore = create<UIState>((set, get) => ({
  currentScreen: 'main-menu',
  previousScreen: null,
  isModalOpen: false,
  modalContent: null,
  // HUD menu state
  showOptionsMenu: false,
  showOverlayMenu: false,
  showPlayerStatus: false,
  showFirstSteps: !areFirstStepsDone(),
  notifications: [],
  tooltipContent: null,
  tooltipPosition: null,
  contextMenuOpen: false,
  contextMenuPosition: null,
  contextMenuItems: [],
  // Audio settings - load from localStorage if available
  soundEnabled: savedAudioSettings?.soundEnabled ?? true,
  musicEnabled: savedAudioSettings?.musicEnabled ?? true,
  soundVolume: savedAudioSettings?.soundVolume ?? 0.7,
  musicVolume: savedAudioSettings?.musicVolume ?? 0.25,
  // Granular audio defaults
  voicesEnabled: savedAudioSettings?.voicesEnabled ?? true,
  alertsEnabled: savedAudioSettings?.alertsEnabled ?? true,
  voiceVolume: savedAudioSettings?.voiceVolume ?? 0.7,
  alertVolume: savedAudioSettings?.alertVolume ?? 0.8,
  pilotSensitivity: loadPilotSensitivity(),
  showFPS: false,
  showPing: true,
  showGraphicsOptions: false,
  gpuInfo: null,
  showSoundOptions: false,
  isFullscreen: false,
  graphicsSettings: loadGraphicsSettings() ?? GRAPHICS_PRESETS[DEFAULT_PRESET],
  showDebugMenu: false,
  showPerformancePanel: false,
  consoleEnabled: false,
  showConsole: false,
  overlaySettings: {
    activeOverlay: 'none',
    showAttackRange: false,
    showVisionRange: false,
  },
  performanceMetrics: {
    cpuTime: 0,
    gpuTime: 0,
    frameTime: 0,
    triangles: 0,
    drawCalls: 0,
    renderWidth: 0,
    renderHeight: 0,
    displayWidth: 0,
    displayHeight: 0,
  },
  debugSettings: savedDebugSettings ?? {
    debugEnabled: false,
    // Rendering
    debugAnimation: false,
    debugMesh: false,
    debugTerrain: false,
    debugShaders: false,
    debugPostProcessing: false,
    // Gameplay
    debugBuildingPlacement: false,
    debugCombat: false,
    debugResources: false,
    debugProduction: false,
    debugSpawning: false,
    // Systems
    debugAI: false,
    debugPathfinding: false,
    // Assets & Initialization
    debugAssets: false,
    debugInitialization: false,
    // Audio
    debugAudio: false,
    // Networking
    debugNetworking: false,
    // Performance
    debugPerformance: false,
  },

  setScreen: (screen) =>
    set((state) => ({
      previousScreen: state.currentScreen,
      currentScreen: screen,
    })),

  goBack: () =>
    set((state) => ({
      currentScreen: state.previousScreen || 'main-menu',
      previousScreen: null,
    })),

  openModal: (content) => set({ isModalOpen: true, modalContent: content }),

  closeModal: () => set({ isModalOpen: false, modalContent: null }),

  addNotification: (type, message, duration = 5000) => {
    const id = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const notification: Notification = { id, type, message, duration };

    set((state) => ({
      notifications: [...state.notifications, notification],
    }));

    // Auto-remove after duration
    if (duration > 0) {
      setTimeout(() => {
        get().removeNotification(id);
      }, duration);
    }
  },

  removeNotification: (id) =>
    set((state) => ({
      notifications: state.notifications.filter((n) => n.id !== id),
    })),

  showTooltip: (content, x, y) =>
    set({
      tooltipContent: content,
      tooltipPosition: { x, y },
    }),

  hideTooltip: () =>
    set({
      tooltipContent: null,
      tooltipPosition: null,
    }),

  openContextMenu: (x, y, items) =>
    set({
      contextMenuOpen: true,
      contextMenuPosition: { x, y },
      contextMenuItems: items,
    }),

  closeContextMenu: () =>
    set({
      contextMenuOpen: false,
      contextMenuPosition: null,
      contextMenuItems: [],
    }),

  toggleSound: () => {
    set((state) => ({ soundEnabled: !state.soundEnabled }));
    saveAudioSettings(get());
  },

  toggleMusic: () => {
    set((state) => ({ musicEnabled: !state.musicEnabled }));
    saveAudioSettings(get());
  },

  setSoundVolume: (volume) => {
    set({ soundVolume: clamp(volume, 0, 1) });
    saveAudioSettings(get());
  },

  setMusicVolume: (volume) => {
    set({ musicVolume: clamp(volume, 0, 1) });
    saveAudioSettings(get());
  },

  // Granular audio actions
  toggleVoices: () => {
    set((state) => ({ voicesEnabled: !state.voicesEnabled }));
    saveAudioSettings(get());
  },

  toggleAlerts: () => {
    set((state) => ({ alertsEnabled: !state.alertsEnabled }));
    saveAudioSettings(get());
  },

  setVoiceVolume: (volume) => {
    set({ voiceVolume: clamp(volume, 0, 1) });
    saveAudioSettings(get());
  },

  setAlertVolume: (volume) => {
    set({ alertVolume: clamp(volume, 0, 1) });
    saveAudioSettings(get());
  },

  setPilotSensitivity: (sensitivity) => {
    const pilotSensitivity = Math.round(clamp(sensitivity, 0.2, 3) * 10) / 10;
    set({ pilotSensitivity });
    try {
      localStorage.setItem(PILOT_SENSITIVITY_KEY, String(pilotSensitivity));
    } catch {
      // It is the usual one again next time
    }
  },

  toggleFPS: () => set((state) => ({ showFPS: !state.showFPS })),

  togglePing: () => set((state) => ({ showPing: !state.showPing })),

  toggleGraphicsOptions: () =>
    set((state) => ({ showGraphicsOptions: !state.showGraphicsOptions })),

  setGpuInfo: (info) => set({ gpuInfo: info }),

  setGraphicsSettings: (changes) => {
    set((state) => ({ graphicsSettings: { ...state.graphicsSettings, ...changes } }));
    saveGraphicsSettings(get().graphicsSettings);
  },

  applyGraphicsPreset: (preset) => {
    set((state) => ({ graphicsSettings: applyPreset(state.graphicsSettings, preset) }));
    saveGraphicsSettings(get().graphicsSettings);
  },

  suggestGraphics: (preset) =>
    set((state) => ({ graphicsSettings: applyPreset(state.graphicsSettings, preset) })),

  toggleSoundOptions: () => set((state) => ({ showSoundOptions: !state.showSoundOptions })),

  toggleFullscreen: () => {
    if (typeof document !== 'undefined') {
      if (!document.fullscreenElement) {
        document.documentElement
          .requestFullscreen()
          // Escape cancels orders. Where the browser allows it, only holding it leaves
          .then(() => (navigator as KeyboardLocker).keyboard?.lock?.(['Escape']))
          .catch(() => {
            // Fullscreen request failed - possibly not allowed
          });
      } else {
        document.exitFullscreen().catch(() => {
          // Exit fullscreen failed
        });
      }
    }
  },

  setFullscreen: (isFullscreen) => set({ isFullscreen }),

  toggleDebugMenu: () => set((state) => ({ showDebugMenu: !state.showDebugMenu })),

  togglePerformancePanel: () =>
    set((state) => ({ showPerformancePanel: !state.showPerformancePanel })),

  // Debug console actions
  setConsoleEnabled: (enabled: boolean) => set({ consoleEnabled: enabled }),
  toggleConsole: () =>
    set((state) => ({ showConsole: state.consoleEnabled && !state.showConsole })),
  setShowConsole: (show: boolean) =>
    set((state) => ({ showConsole: state.consoleEnabled && show })),

  // HUD menu actions
  setShowOptionsMenu: (show: boolean) => set({ showOptionsMenu: show }),
  setShowOverlayMenu: (show: boolean) => set({ showOverlayMenu: show }),
  setShowPlayerStatus: (show: boolean) => set({ showPlayerStatus: show }),
  setShowFirstSteps: (show: boolean) => {
    rememberFirstSteps(!show);
    set({ showFirstSteps: show });
  },
  closeAllMenus: () =>
    set({
      showOptionsMenu: false,
      showOverlayMenu: false,
      showPlayerStatus: false,
      showGraphicsOptions: false,
      showSoundOptions: false,
      showPerformancePanel: false,
      showDebugMenu: false,
      showConsole: false,
    }),

  toggleDebugSetting: (key) => {
    set((state) => ({
      debugSettings: {
        ...state.debugSettings,
        [key]: !state.debugSettings[key],
      },
    }));
    // Persist to sessionStorage
    saveDebugSettings(get().debugSettings);
  },

  setAllDebugSettings: (enabled) => {
    set(() => ({
      debugSettings: {
        debugEnabled: enabled,
        debugAnimation: enabled,
        debugMesh: enabled,
        debugTerrain: enabled,
        debugShaders: enabled,
        debugPostProcessing: enabled,
        debugBuildingPlacement: enabled,
        debugCombat: enabled,
        debugResources: enabled,
        debugProduction: enabled,
        debugSpawning: enabled,
        debugAI: enabled,
        debugPathfinding: enabled,
        debugAssets: enabled,
        debugInitialization: enabled,
        debugAudio: enabled,
        debugNetworking: enabled,
        debugPerformance: enabled,
      },
    }));
    // Persist to sessionStorage
    saveDebugSettings(get().debugSettings);
  },

  // Overlay settings actions
  setActiveOverlay: (overlay) =>
    set((state) => ({
      overlaySettings: { ...state.overlaySettings, activeOverlay: overlay },
    })),

  toggleOverlay: (overlay) =>
    set((state) => ({
      overlaySettings: {
        ...state.overlaySettings,
        activeOverlay: state.overlaySettings.activeOverlay === overlay ? 'none' : overlay,
      },
    })),

  cycleOverlay: () => {
    const { overlaySettings, setActiveOverlay } = get();
    const next = GAME_OVERLAYS.indexOf(overlaySettings.activeOverlay) + 1;
    setActiveOverlay(GAME_OVERLAYS[next % GAME_OVERLAYS.length]);
  },

  // Real-time overlay actions (RTS-style hold-to-show)
  setShowAttackRange: (show) =>
    set((state) => ({
      overlaySettings: { ...state.overlaySettings, showAttackRange: show },
    })),

  setShowVisionRange: (show) =>
    set((state) => ({
      overlaySettings: { ...state.overlaySettings, showVisionRange: show },
    })),

  updatePerformanceMetrics: (metrics) =>
    set((state) => ({
      performanceMetrics: { ...state.performanceMetrics, ...metrics },
    })),
}));

/**
 * Selector to check if any menu/panel is open that should disable edge scrolling.
 * This provides a single source of truth for edge scroll control.
 */
export const isAnyMenuOpen = (state: UIState): boolean => {
  return (
    state.showOptionsMenu ||
    state.showOverlayMenu ||
    state.showPlayerStatus ||
    state.showGraphicsOptions ||
    state.showSoundOptions ||
    state.showPerformancePanel ||
    state.showDebugMenu ||
    state.showConsole
  );
};
