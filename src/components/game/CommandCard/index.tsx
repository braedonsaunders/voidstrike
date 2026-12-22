'use client';

import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useGameStore } from '@/store/gameStore';
import { getLocalPlayerId } from '@/store/gameSetupStore';
import { getRenderStateAdapter, getWorkerBridge } from '@/engine/workers';
import { CommandTooltip } from '@/components/ui/CommandTooltip';
import { getCommandIcon } from '@/utils/commandIcons';
import { CommandGrid } from './CommandGrid';
import { getBuildingCommands } from './buildingCommands';
import { COMMAND_SLOTS } from './constants';
import type { CommandContext } from './context';
import { getDisabledCommandFeedback } from './getDisabledCommandFeedback';
import { assignShortcuts } from './shortcuts';
import type { CommandButtonData, MenuMode } from './types';
import { getUnitCommands } from './unitCommands';
import { useCommandShortcuts } from './useCommandShortcuts';

/** Cooldowns, energy and queues change on their own, so the card looks again regularly. */
const REFRESH_INTERVAL_MS = 200;

const MENU_TITLES: Record<Exclude<MenuMode, 'main'>, string> = {
  build_basic: 'Basic Structures',
  build_advanced: 'Advanced Structures',
  build_walls: 'Walls & Gates',
};

function getCommands(
  context: Omit<CommandContext, 'entity'>,
  menuMode: MenuMode,
  setMenuMode: (mode: MenuMode) => void
): CommandButtonData[] {
  const world = getRenderStateAdapter();
  const playerId = getLocalPlayerId();
  for (const id of context.selectedIds) {
    const entity = world.getEntity(id);
    // Only what the player owns takes orders
    if (!entity || entity.get<{ playerId: string }>('Selectable')?.playerId !== playerId) continue;
    const commands = entity.has('Unit')
      ? getUnitCommands({ ...context, entity }, menuMode, setMenuMode)
      : getBuildingCommands({ ...context, entity });
    return assignShortcuts(commands.slice(0, COMMAND_SLOTS));
  }
  return [];
}

/** The grid of orders available to the current selection. */
export const CommandCard = memo(function CommandCard() {
  const selectedIds = useGameStore((state) => state.selectedUnits);
  const minerals = useGameStore((state) => state.minerals);
  const plasma = useGameStore((state) => state.plasma);
  const supply = useGameStore((state) => state.supply);
  const maxSupply = useGameStore((state) => state.maxSupply);

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ mode: MenuMode; selection: number[] }>({
    mode: 'main',
    selection: selectedIds,
  });
  // Submenus close by themselves when something else is selected
  const menuMode = menu.selection === selectedIds ? menu.mode : 'main';
  const setMenuMode = useCallback(
    (mode: MenuMode) => setMenu({ mode, selection: selectedIds }),
    [selectedIds]
  );

  const [refreshCount, setRefreshCount] = useState(0);
  useEffect(() => {
    if (selectedIds.length === 0) return;
    const interval = setInterval(() => setRefreshCount((count) => count + 1), REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [selectedIds]);

  const commands = useMemo(() => {
    void refreshCount;
    return getCommands(
      { selectedIds, minerals, plasma, supply, maxSupply },
      menuMode,
      setMenuMode
    );
  }, [selectedIds, minerals, plasma, supply, maxSupply, menuMode, setMenuMode, refreshCount]);

  const explainDisabled = useCallback(
    (command: CommandButtonData) => {
      const bridge = getWorkerBridge();
      if (!bridge) return;
      const feedback = getDisabledCommandFeedback(command, {
        minerals,
        plasma,
        supply,
        maxSupply,
      });
      if (feedback.audioEvent) bridge.eventBus.emit(feedback.audioEvent, {});
      if (feedback.uiError) bridge.eventBus.emit('ui:error', { message: feedback.uiError });
    },
    [minerals, plasma, supply, maxSupply]
  );

  useCommandShortcuts(commands, explainDisabled);

  if (commands.length === 0) {
    return (
      <div className="w-80 h-52 bg-black/80 border border-void-700/50 rounded-lg backdrop-blur-sm" />
    );
  }

  const hovered = commands.find(({ id }) => id === hoveredId);

  return (
    <div className="relative">
      {menuMode !== 'main' && (
        <div className="absolute -top-6 left-0 text-xs text-void-400">{MENU_TITLES[menuMode]}</div>
      )}

      <div className="w-80 h-52 bg-black/80 border border-void-700/50 rounded-lg p-2 backdrop-blur-sm">
        <CommandGrid
          commands={commands}
          onHover={setHoveredId}
          onDisabledClick={explainDisabled}
        />
      </div>

      {hovered && (
        <div className="absolute bottom-full right-0 mb-2 z-50 pointer-events-none">
          <CommandTooltip
            icon={getCommandIcon(hovered.id)}
            label={hovered.label}
            shortcut={hovered.shortcut}
            description={hovered.tooltip}
            cost={hovered.cost}
            currentMinerals={minerals}
            currentPlasma={plasma}
            currentSupply={supply}
            maxSupply={maxSupply}
          />
        </div>
      )}
    </div>
  );
});
