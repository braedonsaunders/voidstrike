'use client';

import { Check, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, memo } from 'react';
import { useGameStore } from '@/store/gameStore';
import { useUIStore, isAnyMenuOpen, GAME_OVERLAYS, type GameOverlayType } from '@/store/uiStore';
import { useGameSetupStore } from '@/store/gameSetupStore';
import { useMultiplayerStore } from '@/store/multiplayerStore';
import { getWorkerBridge } from '@/engine/workers';
import { ConnectionIndicator } from './MultiplayerOverlay';
import { setEdgeScrollEnabled } from '@/store/cameraStore';
import { Minimap } from './Minimap';
import { ResourcePanel } from './ResourcePanel';
import { SelectionPanel } from './SelectionPanel';
import { CommandCard } from './CommandCard';
import { TechTreePanel } from './TechTreePanel';
import { IdleWorkerButton } from './IdleWorkerButton';
import { KeyboardShortcutsPanel } from './KeyboardShortcutsPanel';
import { PlayerStatusPanel } from './PlayerStatusPanel';
import { SoundOptionsPanel } from './SoundOptionsPanel';
import { PerformancePanel } from './PerformancePanel';
import { BattleSimulatorPanel } from './BattleSimulatorPanel';
import { ConsolePanel } from './ConsolePanel';

// Legend configuration for each overlay type
const OVERLAY_LEGENDS: Record<
  Exclude<GameOverlayType, 'none'>,
  { name: string; items: Array<{ color: string; label: string }> }
> = {
  elevation: {
    name: 'Elevation',
    items: [
      { color: 'bg-yellow-400', label: 'High ground' },
      { color: 'bg-blue-400', label: 'Middle ground' },
      { color: 'bg-green-700', label: 'Low ground' },
    ],
  },
  threat: {
    name: 'Threat',
    items: [
      { color: 'bg-red-600', label: 'In range of an enemy' },
      { color: 'bg-red-400', label: 'In range of several' },
    ],
  },
  navmesh: {
    name: 'Walkable ground',
    items: [
      { color: 'bg-green-500', label: 'Reachable' },
      { color: 'bg-cyan-400', label: 'Reachable ramp' },
      { color: 'bg-yellow-500', label: 'Cut off' },
      { color: 'bg-fuchsia-500', label: 'Cut-off ramp' },
      { color: 'bg-red-500', label: 'Too narrow' },
      { color: 'bg-gray-600', label: 'Blocked' },
    ],
  },
  resource: {
    name: 'Resources',
    items: [
      { color: 'bg-blue-400', label: 'Minerals' },
      { color: 'bg-green-400', label: 'Plasma' },
    ],
  },
  buildable: {
    name: 'Building sites',
    items: [
      { color: 'bg-green-500', label: 'Buildable' },
      { color: 'bg-red-500', label: 'Not buildable' },
    ],
  },
};

const OVERLAYS = GAME_OVERLAYS.filter((overlay) => overlay !== 'none');

// Overlay Legend Component
const OverlayLegend = memo(function OverlayLegend({
  overlayType,
}: {
  overlayType: Exclude<GameOverlayType, 'none'>;
}) {
  const legend = OVERLAY_LEGENDS[overlayType];
  if (!legend) return null;

  return (
    <div className="bg-void-900/90 border border-void-700 rounded-lg p-3 shadow-lg backdrop-blur-xs min-w-48">
      <h3 className="text-sm font-display text-void-200 mb-2 pb-1 border-b border-void-700">
        {legend.name}
      </h3>
      <div className="space-y-1">
        {legend.items.map((item, index) => (
          <div key={index} className="flex items-center gap-2 text-xs text-void-300">
            <div className={`w-3 h-3 rounded-xs ${item.color}`} />
            <span>{item.label}</span>
          </div>
        ))}
      </div>
      <div className="mt-2 pt-1 border-t border-void-700 text-xs text-void-400">
        Press O to cycle
      </div>
    </div>
  );
});

function surrender(playerId: string): void {
  const bridge = getWorkerBridge();
  bridge?.issueCommand({
    tick: bridge.currentTick,
    playerId,
    type: 'SURRENDER',
    entityIds: [],
  });
}

// PERF: Wrap HUD in memo to prevent unnecessary re-renders when parent state changes
export const HUD = memo(function HUD() {
  const {
    isPaused,
    togglePause,
    setShowTechTree,
    setShowKeyboardShortcuts,
    showKeyboardShortcuts,
    showTechTree,
    isGameReady,
  } = useGameStore();
  const {
    toggleGraphicsOptions,
    showGraphicsOptions,
    toggleSoundOptions,
    showSoundOptions,
    toggleDebugMenu,
    showDebugMenu,
    togglePerformancePanel,
    showPerformancePanel,
    isFullscreen,
    toggleFullscreen,
    setFullscreen,
    overlaySettings,
    toggleOverlay,
    // Centralized menu state
    showOptionsMenu,
    setShowOptionsMenu,
    showOverlayMenu,
    setShowOverlayMenu,
    showPlayerStatus,
    setShowPlayerStatus,
    // Debug console
    consoleEnabled,
    setConsoleEnabled,
    showConsole,
    toggleConsole,
  } = useUIStore();
  const isBattleSimulator = useGameSetupStore((state) => state.isBattleSimulator);
  const isEditorPreview = useGameSetupStore((state) => state.isEditorPreview);
  const localPlayerId = useGameSetupStore((state) => state.localPlayerId);
  const isMultiplayer = useMultiplayerStore((state) => state.isMultiplayer);

  // Single source of truth for whether any menu is open (for edge scroll control)
  const anyMenuOpen = useUIStore(isAnyMenuOpen);
  const anyModalOpen = showKeyboardShortcuts || showTechTree;

  // Disable edge scrolling when mouse is over UI elements
  // IMPORTANT: All hooks must be called before any early returns to comply with React's rules of hooks
  const handleUIMouseEnter = useCallback(() => {
    setEdgeScrollEnabled(false);
  }, []);

  const handleUIMouseLeave = useCallback(() => {
    setEdgeScrollEnabled(true);
  }, []);

  // CENTRALIZED edge scroll control - single source of truth
  // Disable edge scrolling when game is paused OR any menu/modal is open
  useEffect(() => {
    const shouldDisableEdgeScroll = isPaused || anyMenuOpen || anyModalOpen;
    setEdgeScrollEnabled(!shouldDisableEdgeScroll);
  }, [isPaused, anyMenuOpen, anyModalOpen]);

  // Sync fullscreen state with browser
  useEffect(() => {
    const handleFullscreenChange = () => {
      setFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    setFullscreen(!!document.fullscreenElement);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, [setFullscreen]);

  // Don't render HUD until game is ready (prevents flash during loading)
  // This early return is placed AFTER all hooks to comply with React's rules of hooks
  if (!isGameReady) {
    return null;
  }

  return (
    <div className="absolute inset-0 pointer-events-none">
      {/* Top bar */}
      <div className="absolute top-0 left-0 right-0 flex justify-between items-start p-2 pointer-events-auto">
        {/* Resources (includes game time) - hidden in simulator mode */}
        {!isBattleSimulator && <ResourcePanel />}
        {isBattleSimulator && <div />}

        {/* Menu buttons */}
        <div
          className="flex gap-2 items-center"
          onMouseEnter={handleUIMouseEnter}
          onMouseLeave={handleUIMouseLeave}
        >
          <ConnectionIndicator />
          <IdleWorkerButton />
          <div className="relative">
            <button
              onClick={() => {
                // Close any open option panels first
                if (showGraphicsOptions) toggleGraphicsOptions();
                if (showSoundOptions) toggleSoundOptions();
                if (showPerformancePanel) togglePerformancePanel();
                if (showDebugMenu) toggleDebugMenu();
                // Then toggle the main options menu
                setShowOptionsMenu(!showOptionsMenu);
                setShowOverlayMenu(false);
              }}
              className="game-button text-sm"
            >
              Options
            </button>
            {showOptionsMenu && (
              <div className="absolute right-0 top-full mt-1 bg-void-900 border border-void-700 rounded-sm shadow-lg z-50 min-w-[160px]">
                {/* GAME section */}
                <div className="px-3 py-1 text-[11px] font-medium text-void-400 uppercase tracking-wider">
                  Game
                </div>
                {!isMultiplayer && (
                  <button
                    onClick={() => {
                      setShowOptionsMenu(false);
                      togglePause();
                    }}
                    className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors"
                  >
                    {isPaused ? 'Resume' : 'Pause'}
                  </button>
                )}
                {!isBattleSimulator && localPlayerId && (
                  <button
                    onClick={() => {
                      setShowOptionsMenu(false);
                      if (confirm('Surrender this match?')) surrender(localPlayerId);
                    }}
                    className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors"
                  >
                    Surrender
                  </button>
                )}
                {isEditorPreview && (
                  <button
                    onClick={() => {
                      window.location.href = '/game/setup/editor';
                    }}
                    className="w-full px-4 py-1.5 text-left text-sm text-cyan-400 hover:bg-void-800 transition-colors"
                  >
                    Back to Editor
                  </button>
                )}
                <button
                  onClick={() => {
                    if (confirm('Return to main menu? Progress will be lost.')) {
                      window.location.href = '/';
                    }
                  }}
                  className="w-full px-4 py-1.5 text-left text-sm text-red-400 hover:bg-void-800 transition-colors"
                >
                  Exit to Menu
                </button>

                {/* DISPLAY section */}
                <div className="border-t border-void-700 mt-1" />
                <div className="px-3 py-1 text-[11px] font-medium text-void-400 uppercase tracking-wider">
                  Display
                </div>
                <button
                  onClick={toggleFullscreen}
                  className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors flex justify-between items-center"
                >
                  <span>Fullscreen</span>
                  <span className={isFullscreen ? 'text-green-400' : 'text-void-400'}>
                    {isFullscreen ? 'ON' : 'OFF'}
                  </span>
                </button>
                <button
                  onClick={() => setShowPlayerStatus(!showPlayerStatus)}
                  className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors flex justify-between items-center"
                >
                  <span>Players</span>
                  <span className={showPlayerStatus ? 'text-green-400' : 'text-void-400'}>
                    {showPlayerStatus ? 'ON' : 'OFF'}
                  </span>
                </button>
                {/* Overlays submenu */}
                <div className="relative">
                  <button
                    onClick={() => setShowOverlayMenu(!showOverlayMenu)}
                    className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors flex justify-between items-center"
                  >
                    <span>Overlays</span>
                    <span className="flex items-center gap-1">
                      {overlaySettings.activeOverlay !== 'none' && (
                        <span className="text-green-400 text-xs">
                          {OVERLAY_LEGENDS[overlaySettings.activeOverlay].name}
                        </span>
                      )}
                      <ChevronRight className="h-3 w-3 text-void-400" />
                    </span>
                  </button>
                  {showOverlayMenu && (
                    <div className="absolute right-full top-0 mr-1 bg-void-900 border border-void-700 rounded-sm shadow-lg z-50 min-w-[180px]">
                      {OVERLAYS.map((overlay) => {
                        const isActive = overlaySettings.activeOverlay === overlay;
                        return (
                          <button
                            key={overlay}
                            aria-pressed={isActive}
                            onClick={() => {
                              toggleOverlay(overlay);
                              setShowOverlayMenu(false);
                            }}
                            className={`flex w-full items-center justify-between px-4 py-1.5 text-left text-sm transition-colors hover:bg-void-800 ${
                              isActive ? 'text-green-400' : 'text-void-200'
                            }`}
                          >
                            {OVERLAY_LEGENDS[overlay].name}
                            {isActive && <Check className="h-3.5 w-3.5" />}
                          </button>
                        );
                      })}
                      <div className="border-t border-void-700 my-1" />
                      <div className="px-4 py-1 text-xs text-void-400">Press O to cycle</div>
                    </div>
                  )}
                </div>

                {/* SETTINGS section */}
                <div className="border-t border-void-700 mt-1" />
                <div className="px-3 py-1 text-[11px] font-medium text-void-400 uppercase tracking-wider">
                  Settings
                </div>
                <button
                  onClick={() => {
                    setShowOptionsMenu(false);
                    toggleGraphicsOptions();
                  }}
                  className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors flex justify-between items-center"
                >
                  <span>Graphics</span>
                  <span className={showGraphicsOptions ? 'text-green-400' : 'text-void-400'}>
                    {showGraphicsOptions ? 'OPEN' : ''}
                  </span>
                </button>
                <button
                  onClick={() => {
                    setShowOptionsMenu(false);
                    toggleSoundOptions();
                  }}
                  className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors flex justify-between items-center"
                >
                  <span>Sound</span>
                  <span className={showSoundOptions ? 'text-green-400' : 'text-void-400'}>
                    {showSoundOptions ? 'OPEN' : ''}
                  </span>
                </button>

                {/* REFERENCE section */}
                <div className="border-t border-void-700 mt-1" />
                <div className="px-3 py-1 text-[11px] font-medium text-void-400 uppercase tracking-wider">
                  Reference
                </div>
                <button
                  onClick={() => {
                    setShowOptionsMenu(false);
                    setShowKeyboardShortcuts(true);
                  }}
                  className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors"
                >
                  Controls
                </button>
                <button
                  onClick={() => {
                    setShowOptionsMenu(false);
                    setShowTechTree(true);
                  }}
                  className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors"
                >
                  Tech Tree
                </button>

                {/* DEBUG section */}
                <div className="border-t border-void-700 mt-1" />
                <div className="px-3 py-1 text-[11px] font-medium text-void-400 uppercase tracking-wider">
                  Debug
                </div>
                <button
                  onClick={() => {
                    setShowOptionsMenu(false);
                    togglePerformancePanel();
                  }}
                  className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors flex justify-between items-center"
                >
                  <span>Performance</span>
                  <span className={showPerformancePanel ? 'text-green-400' : 'text-void-400'}>
                    {showPerformancePanel ? 'OPEN' : ''}
                  </span>
                </button>
                <button
                  onClick={() => {
                    setShowOptionsMenu(false);
                    toggleDebugMenu();
                  }}
                  className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors flex justify-between items-center"
                >
                  <span>Debug Panel</span>
                  <span className={showDebugMenu ? 'text-green-400' : 'text-void-400'}>
                    {showDebugMenu ? 'OPEN' : ''}
                  </span>
                </button>
                {/* Console - only available in single player */}
                {!isMultiplayer && (
                  <button
                    onClick={() => {
                      if (!consoleEnabled) {
                        setConsoleEnabled(true);
                        toggleConsole();
                      } else {
                        toggleConsole();
                      }
                      setShowOptionsMenu(false);
                    }}
                    className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors flex justify-between items-center"
                  >
                    <span>Console</span>
                    <span
                      className={
                        showConsole
                          ? 'text-green-400'
                          : consoleEnabled
                            ? 'text-yellow-400'
                            : 'text-void-400'
                      }
                    >
                      {showConsole ? 'OPEN' : consoleEnabled ? 'ON' : ''}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom bar - pointer-events-none to allow drag selection through empty areas */}
      <div className="absolute bottom-0 left-0 right-0 flex justify-between items-end p-2 pointer-events-none">
        {/* Minimap - disable edge scroll when hovering */}
        <div
          className="pointer-events-auto"
          onMouseEnter={handleUIMouseEnter}
          onMouseLeave={handleUIMouseLeave}
        >
          <Minimap />
        </div>

        {/* Selection panel - allow drag selection through but enable clicks on panel content */}
        <div className="mx-4 min-w-0 max-w-3xl flex-1 pointer-events-auto">
          <SelectionPanel />
        </div>

        {/* Command card - disable edge scroll when hovering */}
        <div
          className="pointer-events-auto"
          onMouseEnter={handleUIMouseEnter}
          onMouseLeave={handleUIMouseLeave}
        >
          <CommandCard />
        </div>
      </div>

      {/* Player Status Panel - top right (toggleable) */}
      {showPlayerStatus && (
        <div className="absolute top-12 right-2 pointer-events-auto">
          <PlayerStatusPanel />
        </div>
      )}

      {/* Overlay Legend - shows when an overlay is active */}
      {overlaySettings.activeOverlay !== 'none' && (
        <div className="absolute top-12 left-2 pointer-events-auto">
          <OverlayLegend overlayType={overlaySettings.activeOverlay} />
        </div>
      )}

      {/* Battle Simulator Panel */}
      {isBattleSimulator && <BattleSimulatorPanel />}

      {/* Tech Tree Modal */}
      <TechTreePanel />

      {/* Keyboard Shortcuts Modal */}
      <KeyboardShortcutsPanel />

      {/* Sound Options Panel */}
      <SoundOptionsPanel />

      {/* Performance Panel */}
      <PerformancePanel />

      {/* Debug Console - only available in single player */}
      {!isMultiplayer && consoleEnabled && <ConsolePanel />}

      {/* Pause overlay */}
      {isPaused && !isBattleSimulator && (
        <div className="absolute inset-0 bg-black/50 flex items-center justify-center pointer-events-auto">
          <div className="text-center">
            <h2 className="font-display text-4xl text-void-300 mb-4">PAUSED</h2>
            <button onClick={togglePause} className="game-button-primary text-lg px-8 py-3">
              Resume Game
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
