'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGameStore } from '@/store/gameStore';
import { getLocalPlayerId } from '@/store/gameSetupStore';
import { getRenderStateAdapter, getWorkerBridge } from '@/engine/workers';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { getKind, sortByLeadership } from '@/data/selectionLeader';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { CommandTooltip } from '@/components/ui/CommandTooltip';
import { GameIcon } from '@/components/ui/GameIcon';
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

interface Menu {
  mode: MenuMode;
  selection: number[];
  leadingKind: string | null;
}

const MENU_TITLES: Record<Exclude<MenuMode, 'main'>, string> = {
  build_basic: 'Basic Structures',
  build_advanced: 'Advanced Structures',
  build_walls: 'Walls & Gates',
};

function getCommands(
  context: Omit<CommandContext, 'entity'>,
  menuMode: MenuMode,
  setMenuMode: (mode: MenuMode) => void,
  leadingKind: string | null
): CommandButtonData[] {
  const world = getRenderStateAdapter();
  const playerId = getLocalPlayerId();
  const selected = context.selectedIds.flatMap((id) => world.getEntity(id) ?? []);
  for (const entity of sortByLeadership(selected, leadingKind)) {
    // Only what the player owns takes orders
    if (entity.get<{ playerId: string }>('Selectable')?.playerId !== playerId) continue;
    const commands = entity.has('Unit')
      ? getUnitCommands({ ...context, entity }, menuMode, setMenuMode)
      : getBuildingCommands({ ...context, entity });
    return assignShortcuts(commands.slice(0, COMMAND_SLOTS));
  }
  return [];
}

/** Whether some of the abilities of the selection are not known yet. */
function isAwaitingAbilities(): boolean {
  const world = getRenderStateAdapter();
  return useGameStore.getState().selectedUnits.some((id) => {
    const entity = world.getEntity(id);
    const kind = entity && getKind(entity);
    if (!kind || entity.has('Ability')) return false;
    const { abilities = [] } = UNIT_DEFINITIONS[kind] ?? BUILDING_DEFINITIONS[kind] ?? {};
    return abilities.length > 0;
  });
}

/** The grid of orders available to the current selection. */
export const CommandCard = memo(function CommandCard() {
  const selectedIds = useGameStore((state) => state.selectedUnits);
  const minerals = useGameStore((state) => state.minerals);
  const plasma = useGameStore((state) => state.plasma);
  const supply = useGameStore((state) => state.supply);
  const maxSupply = useGameStore((state) => state.maxSupply);

  const leadingKind = useGameStore((state) => state.leadingKind);

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu>({ mode: 'main', selection: selectedIds, leadingKind });
  // Submenus close by themselves when something else is selected
  const menuMode =
    menu.selection === selectedIds && menu.leadingKind === leadingKind ? menu.mode : 'main';
  const latestMenu = useRef(menu);
  const setMenuMode = useCallback((mode: MenuMode) => {
    const { selectedUnits: selection, leadingKind } = useGameStore.getState();
    latestMenu.current = { mode, selection, leadingKind };
    setMenu(latestMenu.current);
  }, []);
  /** What the card offers at this very moment, for fingers that are faster than the screen. */
  const readCommands = useCallback((): CommandButtonData[] => {
    const { selectedUnits, leadingKind, ...funds } = useGameStore.getState();
    const { mode, selection, leadingKind: leader } = latestMenu.current;
    const isOpen = selection === selectedUnits && leader === leadingKind;
    const context = { ...funds, selectedIds: selectedUnits };
    return getCommands(context, isOpen ? mode : 'main', setMenuMode, leadingKind);
  }, [setMenuMode]);

  const [refreshCount, setRefreshCount] = useState(0);
  useEffect(() => {
    if (selectedIds.length === 0) return;
    const interval = setInterval(() => setRefreshCount((count) => count + 1), REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [selectedIds]);

  const commands = useMemo(() => {
    void refreshCount;
    const context = { selectedIds, minerals, plasma, supply, maxSupply };
    return getCommands(context, menuMode, setMenuMode, leadingKind);
  }, [
    selectedIds,
    minerals,
    plasma,
    supply,
    maxSupply,
    menuMode,
    setMenuMode,
    leadingKind,
    refreshCount,
  ]);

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

  useCommandShortcuts(readCommands, isAwaitingAbilities, explainDisabled);

  const hovered = commands.find(({ id }) => id === hoveredId);

  return (
    <div className="relative h-full p-[5px]">
      {menuMode !== 'main' && (
        <div className="console-readout absolute -top-[26px] right-3 font-display text-[11px]">
          {MENU_TITLES[menuMode]}
        </div>
      )}

      <CommandGrid commands={commands} onHover={setHoveredId} onDisabledClick={explainDisabled} />

      {hovered && (
        <div className="pointer-events-none absolute bottom-[calc(100%+46px)] right-0 z-50">
          <CommandTooltip
            icon={<GameIcon id={hovered.icon ?? hovered.id} className="h-11 w-11" />}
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
