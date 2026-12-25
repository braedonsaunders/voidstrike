'use client';

import { Maximize, Minimize } from 'lucide-react';
import { useEffect, memo } from 'react';
import { useGameStore } from '@/store/gameStore';
import { useUIStore, isAnyMenuOpen, type GameOverlayType } from '@/store/uiStore';
import { useGameSetupStore } from '@/store/gameSetupStore';
import { useMultiplayerStore } from '@/store/multiplayerStore';
import { ConnectionIndicator } from './MultiplayerOverlay';
import { setEdgeScrollEnabled } from '@/store/cameraStore';
import { usePilotStore } from '@/store/pilotStore';
import { PilotHUD } from './pilot/PilotHUD';
import { ResourcePanel } from './ResourcePanel';
import { GameConsole } from './console/GameConsole';
import { FirstSteps } from './FirstSteps';
import { GameMenu } from './GameMenu';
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

/** What is laid over the battlefield: the console, resources, and panels when they are wanted. */
export const HUD = memo(function HUD() {
  const isPaused = useGameStore((state) => state.isPaused);
  const isGameReady = useGameStore((state) => state.isGameReady);
  const showKeyboardShortcuts = useGameStore((state) => state.showKeyboardShortcuts);
  const showTechTree = useGameStore((state) => state.showTechTree);
  const showOptionsMenu = useUIStore((state) => state.showOptionsMenu);
  const setShowOptionsMenu = useUIStore((state) => state.setShowOptionsMenu);
  const showPlayerStatus = useUIStore((state) => state.showPlayerStatus);
  const showFirstSteps = useUIStore((state) => state.showFirstSteps);
  const activeOverlay = useUIStore((state) => state.overlaySettings.activeOverlay);
  const consoleEnabled = useUIStore((state) => state.consoleEnabled);
  const isFullscreen = useUIStore((state) => state.isFullscreen);
  const toggleFullscreen = useUIStore((state) => state.toggleFullscreen);
  const setFullscreen = useUIStore((state) => state.setFullscreen);
  const isPiloting = usePilotStore(({ phase }) => phase !== 'off' && phase !== 'leaving');
  const anyMenuOpen = useUIStore(isAnyMenuOpen);
  const isBattleSimulator = useGameSetupStore((state) => state.isBattleSimulator);
  const isMultiplayer = useMultiplayerStore((state) => state.isMultiplayer);

  // The view must not run away while the mouse is busy with a menu
  useEffect(() => {
    setEdgeScrollEnabled(!isPaused && !anyMenuOpen && !showKeyboardShortcuts && !showTechTree);
  }, [isPaused, anyMenuOpen, showKeyboardShortcuts, showTechTree]);

  useEffect(() => {
    const update = (): void => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', update);
    update();
    return () => document.removeEventListener('fullscreenchange', update);
  }, [setFullscreen]);

  useEffect(() => {
    const openMenu = (event: KeyboardEvent): void => {
      if (event.key !== 'F10') return;
      event.preventDefault();
      setShowOptionsMenu(true);
    };
    window.addEventListener('keydown', openMenu);
    return () => window.removeEventListener('keydown', openMenu);
  }, [setShowOptionsMenu]);

  // Prevents a flash while the match loads
  if (!isGameReady) return null;

  return (
    <div className="pointer-events-none absolute inset-0">
      {!isPiloting && <GameConsole />}
      <PilotHUD />

      <div className="absolute inset-x-0 top-0 flex items-start justify-between p-2">
        <div
          className={`pointer-events-auto flex items-center gap-2 ${isPiloting ? 'invisible' : ''}`}
        >
          <button
            onClick={() => setShowOptionsMenu(true)}
            className="menu-button !px-4 !py-1.5 !text-[13px]"
            title="F10"
          >
            Menu
          </button>
          <button
            onClick={toggleFullscreen}
            className="menu-button !p-2"
            aria-label={isFullscreen ? 'Leave full screen' : 'Full screen'}
            title={isFullscreen ? 'Leave full screen' : 'Full screen'}
          >
            {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
          </button>
          <IdleWorkerButton />
          <ConnectionIndicator />
        </div>
        {!isBattleSimulator && (
          <div className={isPiloting ? 'mr-[4%] mt-[1.6%]' : ''}>
            <ResourcePanel />
          </div>
        )}
      </div>

      {showPlayerStatus && (
        <div className="pointer-events-auto absolute right-2 top-12">
          <PlayerStatusPanel />
        </div>
      )}
      <div className="pointer-events-auto absolute left-2 top-14 flex flex-col items-start gap-2">
        {showFirstSteps && !isBattleSimulator && (
          // Not taken away, or it would forget what has been done
          <div hidden={isPiloting}>
            <FirstSteps />
          </div>
        )}
        {activeOverlay !== 'none' && <OverlayLegend overlayType={activeOverlay} />}
      </div>

      {isBattleSimulator && !isPiloting && <BattleSimulatorPanel />}
      <GameMenu />
      <TechTreePanel />
      <KeyboardShortcutsPanel />
      <SoundOptionsPanel />
      <PerformancePanel />
      {!isMultiplayer && consoleEnabled && <ConsolePanel />}

      {isPaused && !isBattleSimulator && !showOptionsMenu && (
        <div className="pointer-events-auto absolute inset-0 flex flex-col items-center justify-center gap-5 bg-black/50">
          <h2 className="console-readout font-display text-5xl font-semibold tracking-[0.3em]">
            PAUSED
          </h2>
          <button
            onClick={() => useGameStore.getState().togglePause()}
            className="menu-button !px-10"
          >
            Continue
          </button>
        </div>
      )}
    </div>
  );
});
