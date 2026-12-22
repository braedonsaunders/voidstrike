'use client';

import { useCallback, useEffect, memo } from 'react';
import { useGameStore } from '@/store/gameStore';
import { useUIStore, isAnyMenuOpen, GameOverlayType } from '@/store/uiStore';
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
const OVERLAY_LEGENDS: Record<Exclude<GameOverlayType, 'none'>, { title: string; items: Array<{ color: string; label: string }> }> = {
  elevation: {
    title: 'Elevation Overlay',
    items: [
      { color: 'bg-yellow-400', label: 'High Ground' },
      { color: 'bg-blue-400', label: 'Mid Ground' },
      { color: 'bg-green-700', label: 'Low Ground' },
    ],
  },
  threat: {
    title: 'Threat Overlay',
    items: [
      { color: 'bg-red-600', label: 'Enemy Attack Range' },
      { color: 'bg-red-900', label: 'Multiple Threats' },
    ],
  },
  navmesh: {
    title: 'Navmesh Overlay',
    items: [
      { color: 'bg-green-500', label: 'Connected (Pathable)' },
      { color: 'bg-cyan-400', label: 'Connected Ramp' },
      { color: 'bg-yellow-500', label: 'Disconnected Region' },
      { color: 'bg-fuchsia-500', label: 'Disconnected Ramp' },
      { color: 'bg-red-500', label: 'Not on Navmesh' },
      { color: 'bg-gray-600', label: 'Unwalkable' },
    ],
  },
  resource: {
    title: 'Resource Overlay',
    items: [
      { color: 'bg-blue-400', label: 'Minerals' },
      { color: 'bg-green-400', label: 'Gas' },
    ],
  },
  buildable: {
    title: 'Buildable Overlay',
    items: [
      { color: 'bg-green-500', label: 'Buildable' },
      { color: 'bg-red-500', label: 'Not Buildable' },
    ],
  },
};

// Overlay Legend Component
const OverlayLegend = memo(function OverlayLegend({ overlayType }: { overlayType: Exclude<GameOverlayType, 'none'> }) {
  const legend = OVERLAY_LEGENDS[overlayType];
  if (!legend) return null;

  return (
    <div className="bg-void-900/90 border border-void-700 rounded-lg p-3 shadow-lg backdrop-blur-sm min-w-48">
      <h3 className="text-sm font-display text-void-200 mb-2 pb-1 border-b border-void-700">
        {legend.title}
      </h3>
      <div className="space-y-1">
        {legend.items.map((item, index) => (
          <div key={index} className="flex items-center gap-2 text-xs text-void-300">
            <div className={`w-3 h-3 rounded-sm ${item.color}`} />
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
  const { isPaused, togglePause, setShowTechTree, setShowKeyboardShortcuts, showKeyboardShortcuts, showTechTree, isGameReady } = useGameStore();
  const {
    toggleGraphicsOptions, showGraphicsOptions,
    toggleSoundOptions, showSoundOptions,
    toggleDebugMenu, showDebugMenu,
    togglePerformancePanel, showPerformancePanel,
    isFullscreen, toggleFullscreen, setFullscreen,
    overlaySettings, toggleOverlay,
    // Centralized menu state
    showOptionsMenu, setShowOptionsMenu,
    showOverlayMenu, setShowOverlayMenu,
    showPlayerStatus, setShowPlayerStatus,
    // Debug console
    consoleEnabled, setConsoleEnabled, showConsole, toggleConsole,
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
              <div className="absolute right-0 top-full mt-1 bg-void-900 border border-void-700 rounded shadow-lg z-50 min-w-[160px]">
                {/* GAME section */}
                <div className="px-3 py-1 text-[10px] font-medium text-void-400 uppercase tracking-wider">Game</div>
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
                <div className="px-3 py-1 text-[10px] font-medium text-void-400 uppercase tracking-wider">Display</div>
                <button
                  onClick={toggleFullscreen}
                  className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors flex justify-between items-center"
                >
                  <span>Fullscreen</span>
                  <span className={isFullscreen ? 'text-green-400' : 'text-void-400'}>{isFullscreen ? 'ON' : 'OFF'}</span>
                </button>
                <button
                  onClick={() => setShowPlayerStatus(!showPlayerStatus)}
                  className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors flex justify-between items-center"
                >
                  <span>Players</span>
                  <span className={showPlayerStatus ? 'text-green-400' : 'text-void-400'}>{showPlayerStatus ? 'ON' : 'OFF'}</span>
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
                        <span className="text-green-400 text-xs px-1.5 py-0.5 bg-green-900/50 rounded">
                          {overlaySettings.activeOverlay === 'elevation' ? 'ELV' :
                           overlaySettings.activeOverlay === 'threat' ? 'THR' :
                           overlaySettings.activeOverlay === 'navmesh' ? 'NAV' :
                           overlaySettings.activeOverlay === 'resource' ? 'RES' :
                           overlaySettings.activeOverlay === 'buildable' ? 'BLD' : ''}
                        </span>
                      )}
                      <span className="text-void-400">▸</span>
                    </span>
                  </button>
                  {showOverlayMenu && (
                    <div className="absolute right-full top-0 mr-1 bg-void-900 border border-void-700 rounded shadow-lg z-50 min-w-[180px]">
                      <button
                        onClick={() => {
                          toggleOverlay('elevation');
                          setShowOverlayMenu(false);
                        }}
                        className={`w-full px-4 py-1.5 text-left text-sm hover:bg-void-800 transition-colors flex justify-between items-center ${
                          overlaySettings.activeOverlay === 'elevation' ? 'text-cyan-400' : 'text-void-200'
                        }`}
                      >
                        <span>Elevation</span>
                        {overlaySettings.activeOverlay === 'elevation' && <span>ON</span>}
                      </button>
                      <button
                        onClick={() => {
                          toggleOverlay('threat');
                          setShowOverlayMenu(false);
                        }}
                        className={`w-full px-4 py-1.5 text-left text-sm hover:bg-void-800 transition-colors flex justify-between items-center ${
                          overlaySettings.activeOverlay === 'threat' ? 'text-red-400' : 'text-void-200'
                        }`}
                      >
                        <span>Threat</span>
                        {overlaySettings.activeOverlay === 'threat' && <span>ON</span>}
                      </button>
                      <button
                        onClick={() => {
                          toggleOverlay('navmesh');
                          setShowOverlayMenu(false);
                        }}
                        className={`w-full px-4 py-1.5 text-left text-sm hover:bg-void-800 transition-colors flex justify-between items-center ${
                          overlaySettings.activeOverlay === 'navmesh' ? 'text-purple-400' : 'text-void-200'
                        }`}
                      >
                        <span>Navmesh</span>
                        {overlaySettings.activeOverlay === 'navmesh' && <span>ON</span>}
                      </button>
                      <button
                        onClick={() => {
                          toggleOverlay('resource');
                          setShowOverlayMenu(false);
                        }}
                        className={`w-full px-4 py-1.5 text-left text-sm hover:bg-void-800 transition-colors flex justify-between items-center ${
                          overlaySettings.activeOverlay === 'resource' ? 'text-blue-400' : 'text-void-200'
                        }`}
                      >
                        <span>Resources</span>
                        {overlaySettings.activeOverlay === 'resource' && <span>ON</span>}
                      </button>
                      <button
                        onClick={() => {
                          toggleOverlay('buildable');
                          setShowOverlayMenu(false);
                        }}
                        className={`w-full px-4 py-1.5 text-left text-sm hover:bg-void-800 transition-colors flex justify-between items-center ${
                          overlaySettings.activeOverlay === 'buildable' ? 'text-green-400' : 'text-void-200'
                        }`}
                      >
                        <span>Buildable</span>
                        {overlaySettings.activeOverlay === 'buildable' && <span>ON</span>}
                      </button>
                      <div className="border-t border-void-700 my-1" />
                      <div className="px-4 py-1 text-xs text-void-400">
                        Press O to cycle
                      </div>
                    </div>
                  )}
                </div>

                {/* SETTINGS section */}
                <div className="border-t border-void-700 mt-1" />
                <div className="px-3 py-1 text-[10px] font-medium text-void-400 uppercase tracking-wider">Settings</div>
                <button
                  onClick={() => {
                    setShowOptionsMenu(false);
                    toggleGraphicsOptions();
                  }}
                  className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors flex justify-between items-center"
                >
                  <span>Graphics</span>
                  <span className={showGraphicsOptions ? 'text-green-400' : 'text-void-400'}>{showGraphicsOptions ? 'OPEN' : ''}</span>
                </button>
                <button
                  onClick={() => {
                    setShowOptionsMenu(false);
                    toggleSoundOptions();
                  }}
                  className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors flex justify-between items-center"
                >
                  <span>Sound</span>
                  <span className={showSoundOptions ? 'text-green-400' : 'text-void-400'}>{showSoundOptions ? 'OPEN' : ''}</span>
                </button>

                {/* REFERENCE section */}
                <div className="border-t border-void-700 mt-1" />
                <div className="px-3 py-1 text-[10px] font-medium text-void-400 uppercase tracking-wider">Reference</div>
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
                <div className="px-3 py-1 text-[10px] font-medium text-void-400 uppercase tracking-wider">Debug</div>
                <button
                  onClick={() => {
                    setShowOptionsMenu(false);
                    togglePerformancePanel();
                  }}
                  className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors flex justify-between items-center"
                >
                  <span>Performance</span>
                  <span className={showPerformancePanel ? 'text-green-400' : 'text-void-400'}>{showPerformancePanel ? 'OPEN' : ''}</span>
                </button>
                <button
                  onClick={() => {
                    setShowOptionsMenu(false);
                    toggleDebugMenu();
                  }}
                  className="w-full px-4 py-1.5 text-left text-sm text-void-200 hover:bg-void-800 transition-colors flex justify-between items-center"
                >
                  <span>Debug Panel</span>
                  <span className={showDebugMenu ? 'text-green-400' : 'text-void-400'}>{showDebugMenu ? 'OPEN' : ''}</span>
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
                    <span className={showConsole ? 'text-green-400' : consoleEnabled ? 'text-yellow-400' : 'text-void-400'}>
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
        <div className="pointer-events-auto" onMouseEnter={handleUIMouseEnter} onMouseLeave={handleUIMouseLeave}>
          <Minimap />
        </div>

        {/* Selection panel - allow drag selection through but enable clicks on panel content */}
        <div className="flex-1 mx-4 pointer-events-auto">
          <SelectionPanel />
        </div>

        {/* Command card - disable edge scroll when hovering */}
        <div className="pointer-events-auto" onMouseEnter={handleUIMouseEnter} onMouseLeave={handleUIMouseLeave}>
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
            <button
              onClick={togglePause}
              className="game-button-primary text-lg px-8 py-3"
            >
              Resume Game
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
