'use client';

import { memo, useEffect, useState, type ReactNode } from 'react';
import { getWorkerBridge } from '@/engine/workers';
import { useGameSetupStore } from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';
import { useMultiplayerStore } from '@/store/multiplayerStore';
import { GAME_OVERLAYS, useUIStore } from '@/store/uiStore';
import { BaseModal } from './BaseModal';

type Page = 'main' | 'view' | 'tools' | 'surrender' | 'leave';

const TITLES: Record<Page, string> = {
  main: 'Menu',
  view: 'View',
  tools: 'Tools',
  surrender: 'Surrender?',
  leave: 'Leave the match?',
};

function surrender(playerId: string): void {
  const bridge = getWorkerBridge();
  bridge?.issueCommand({
    tick: bridge.currentTick,
    playerId,
    type: 'SURRENDER',
    entityIds: [],
  });
}

function MenuButton({
  onClick,
  children,
  value,
  isDanger = false,
}: {
  onClick: () => void;
  children: ReactNode;
  /** What is set at the moment. */
  value?: string;
  isDanger?: boolean;
}) {
  return (
    <button onClick={onClick} className={`menu-button ${isDanger ? 'menu-button-danger' : ''}`}>
      <span>{children}</span>
      {value !== undefined && <span className="text-[12px] opacity-60">{value}</span>}
    </button>
  );
}

const onOff = (isOn: boolean): string => (isOn ? 'On' : 'Off');

/** The menu in the middle of the match. Against the computer, time stands still behind it. */
export const GameMenu = memo(function GameMenu() {
  const isOpen = useUIStore((state) => state.showOptionsMenu);
  const [page, setPage] = useState<Page>('main');
  const isMultiplayer = useMultiplayerStore((state) => state.isMultiplayer);
  const isBattleSimulator = useGameSetupStore((state) => state.isBattleSimulator);
  const isEditorPreview = useGameSetupStore((state) => state.isEditorPreview);
  const localPlayerId = useGameSetupStore((state) => state.localPlayerId);
  const ui = useUIStore();

  // Holds the match while the menu is open, unless it was paused anyway
  const isPausing = isOpen && !isMultiplayer && !isBattleSimulator;
  useEffect(() => {
    if (!isPausing || useGameStore.getState().isPaused) return;
    useGameStore.getState().togglePause();
    return () => {
      if (useGameStore.getState().isPaused) useGameStore.getState().togglePause();
    };
  }, [isPausing]);

  const close = (): void => {
    setPage('main');
    ui.setShowOptionsMenu(false);
  };
  const openAfterwards = (open: () => void) => () => {
    close();
    open();
  };

  const { activeOverlay } = ui.overlaySettings;
  const pages: Record<Page, ReactNode> = {
    main: (
      <>
        <MenuButton onClick={close}>Back to the match</MenuButton>
        <MenuButton onClick={openAfterwards(ui.toggleGraphicsOptions)}>Graphics</MenuButton>
        <MenuButton onClick={openAfterwards(ui.toggleSoundOptions)}>Sound</MenuButton>
        <MenuButton
          onClick={openAfterwards(() => useGameStore.getState().setShowKeyboardShortcuts(true))}
        >
          Controls
        </MenuButton>
        <MenuButton onClick={openAfterwards(() => useGameStore.getState().setShowTechTree(true))}>
          Tech tree
        </MenuButton>
        <MenuButton onClick={() => setPage('view')}>View</MenuButton>
        <MenuButton onClick={() => setPage('tools')}>Tools</MenuButton>
        {isEditorPreview && (
          <MenuButton onClick={() => (window.location.href = '/game/setup/editor')}>
            Back to the editor
          </MenuButton>
        )}
        {!isBattleSimulator && localPlayerId && (
          <MenuButton isDanger onClick={() => setPage('surrender')}>
            Surrender
          </MenuButton>
        )}
        <MenuButton isDanger onClick={() => setPage('leave')}>
          Leave
        </MenuButton>
      </>
    ),
    view: (
      <>
        <MenuButton onClick={ui.toggleFullscreen} value={onOff(ui.isFullscreen)}>
          Full screen
        </MenuButton>
        <MenuButton
          onClick={() => ui.setShowPlayerStatus(!ui.showPlayerStatus)}
          value={onOff(ui.showPlayerStatus)}
        >
          Players
        </MenuButton>
        {!isBattleSimulator && localPlayerId && (
          <MenuButton
            onClick={() => ui.setShowFirstSteps(!ui.showFirstSteps)}
            value={onOff(ui.showFirstSteps)}
          >
            First steps
          </MenuButton>
        )}
        {GAME_OVERLAYS.filter((overlay) => overlay !== 'none').map((overlay) => (
          <MenuButton
            key={overlay}
            onClick={() => ui.toggleOverlay(overlay)}
            value={onOff(activeOverlay === overlay)}
          >
            {OVERLAY_NAMES[overlay]}
          </MenuButton>
        ))}
        <MenuButton onClick={() => setPage('main')}>Back</MenuButton>
      </>
    ),
    tools: (
      <>
        <MenuButton onClick={openAfterwards(ui.togglePerformancePanel)}>Performance</MenuButton>
        <MenuButton onClick={openAfterwards(ui.toggleDebugMenu)}>Debug settings</MenuButton>
        {!isMultiplayer && (
          <MenuButton
            onClick={openAfterwards(() => {
              if (!ui.consoleEnabled) ui.setConsoleEnabled(true);
              ui.toggleConsole();
            })}
          >
            Console
          </MenuButton>
        )}
        <MenuButton onClick={() => setPage('main')}>Back</MenuButton>
      </>
    ),
    surrender: (
      <>
        <p className="pb-2 text-center text-sm opacity-70">Your opponents win the match.</p>
        <MenuButton isDanger onClick={openAfterwards(() => surrender(localPlayerId!))}>
          Surrender
        </MenuButton>
        <MenuButton onClick={() => setPage('main')}>Keep fighting</MenuButton>
      </>
    ),
    leave: (
      <>
        <p className="pb-2 text-center text-sm opacity-70">It cannot be continued later.</p>
        <MenuButton isDanger onClick={() => (window.location.href = '/')}>
          Leave
        </MenuButton>
        <MenuButton onClick={() => setPage('main')}>Stay</MenuButton>
      </>
    ),
  };

  return (
    <BaseModal
      title={TITLES[page]}
      isOpen={isOpen}
      onClose={close}
      width="400px"
      closeKeys={['F10']}
    >
      <div className="flex flex-col gap-2">{pages[page]}</div>
    </BaseModal>
  );
});

const OVERLAY_NAMES: Record<string, string> = {
  elevation: 'Show heights',
  threat: 'Show threats',
  navmesh: 'Show walkable ground',
  resource: 'Show resources',
  buildable: 'Show building sites',
};
