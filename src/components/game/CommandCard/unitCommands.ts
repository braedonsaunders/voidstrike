import { InputManager } from '@/engine/input/InputManager';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { WALL_DEFINITIONS } from '@/data/buildings/walls';
import { useGameStore, type CommandTargetMode } from '@/store/gameStore';
import type { FactionManifest } from '@/engine/definitions/types';
import { getFaction } from '@/data/factions';
import { WALL_BUILDINGS } from './constants';
import {
  canAfford,
  getAbilityCommands,
  getCompletedBuildings,
  issueCommand,
  type CommandContext,
} from './context';
import type { CommandButtonData, MenuMode } from './types';

interface UnitComponent {
  faction: string;
  isWorker: boolean;
  canRepair: boolean;
  autocastRepair: boolean;
}

function getBuildings(menuMode: Exclude<MenuMode, 'main'>, race: FactionManifest): string[] {
  if (menuMode === 'build_walls') return WALL_BUILDINGS;
  return menuMode === 'build_basic' ? race.buildMenu.basic : race.buildMenu.advanced;
}

export function getUnitCommands(
  context: CommandContext,
  menuMode: MenuMode,
  setMenuMode: (mode: MenuMode) => void
): CommandButtonData[] {
  const { entity, selectedIds } = context;
  if (menuMode !== 'main') return getBuildMenu(context, menuMode, setMenuMode);

  const unit = entity.get<UnitComponent>('Unit')!;
  const target = (mode: CommandTargetMode) => () =>
    useGameStore.getState().setCommandTargetMode(mode);

  const commands: CommandButtonData[] = [
    {
      id: 'move',
      label: 'Move',
      shortcut: 'M',
      action: target('move'),
      tooltip: 'Go to a point, ignoring enemies on the way',
    },
    {
      id: 'stop',
      label: 'Stop',
      shortcut: 'S',
      action: () => issueCommand({ type: 'STOP', entityIds: selectedIds }),
      tooltip: 'Stop the current action',
    },
    {
      id: 'hold',
      label: 'Hold',
      shortcut: 'H',
      action: () => issueCommand({ type: 'HOLD', entityIds: selectedIds }),
      tooltip: 'Stay here and only attack what comes in range',
    },
    {
      id: 'attack',
      label: 'Attack',
      shortcut: 'A',
      action: target('attack'),
      tooltip: 'Advance to a point and fight everything on the way',
    },
    {
      id: 'patrol',
      label: 'Patrol',
      shortcut: 'P',
      action: target('patrol'),
      tooltip: 'Walk back and forth between here and a point',
    },
    ...getAbilityCommands(context),
  ];

  if (unit.canRepair) {
    commands.push(
      {
        id: 'repair',
        label: 'Repair',
        shortcut: 'R',
        action: () => useGameStore.getState().setRepairMode(true),
        tooltip: 'Repair a building or mechanical unit',
      },
      {
        id: 'auto_repair',
        label: unit.autocastRepair ? 'Auto: On' : 'Auto: Off',
        shortcut: 'T',
        action: () => {
          for (const id of selectedIds) {
            issueCommand({
              type: 'SET_AUTOCAST',
              entityIds: [id],
              abilityId: 'repair',
              autocastEnabled: !unit.autocastRepair,
            });
          }
        },
        tooltip: 'Repair damaged machines and buildings nearby while idle',
      }
    );
  }

  const race = getFaction(unit.faction);
  if (unit.isWorker) {
    commands.push(
      {
        id: 'build_basic',
        icon: race.roles.supply,
        label: 'Build',
        shortcut: 'B',
        action: () => setMenuMode('build_basic'),
        tooltip: 'Basic structures',
      },
      {
        id: 'build_advanced',
        icon: race.buildMenu.advanced[0],
        label: 'Advanced',
        shortcut: 'V',
        action: () => setMenuMode('build_advanced'),
        tooltip: 'Advanced structures',
      }
    );
    if (race.hasWalls) {
      commands.push({
        id: 'build_walls',
        label: 'Walls',
        shortcut: 'W',
        action: () => setMenuMode('build_walls'),
        tooltip: 'Walls and gates',
      });
    }
  }
  return commands;
}

function getBuildMenu(
  context: CommandContext,
  menuMode: Exclude<MenuMode, 'main'>,
  setMenuMode: (mode: MenuMode) => void
): CommandButtonData[] {
  const completed = getCompletedBuildings();

  const race = getFaction(context.entity.get<UnitComponent>('Unit')!.faction);
  const buildings = getBuildings(menuMode, race).flatMap((id): CommandButtonData[] => {
    const definition = BUILDING_DEFINITIONS[id] ?? WALL_DEFINITIONS[id];
    if (!definition) return [];

    const isWall = 'isWall' in definition && definition.isWall === true;
    const missing = (definition.requirements ?? []).filter((required) => !completed.has(required));
    const requirement =
      missing.length > 0
        ? ` (Requires: ${missing.map((m) => BUILDING_DEFINITIONS[m]?.name ?? m).join(', ')})`
        : '';

    return [
      {
        id: `build_${id}`,
        label: definition.name,
        shortcut: definition.name.charAt(0),
        tooltip:
          (definition.description ?? `Build ${definition.name}`) +
          (isWall ? ' (Click and drag to draw a line)' : '') +
          requirement,
        isDisabled: missing.length > 0 || !canAfford(context, definition),
        cost: { minerals: definition.mineralCost, plasma: definition.plasmaCost },
        action: () => {
          const store = useGameStore.getState();
          if (isWall) store.setWallPlacementMode(true, id);
          else store.setBuildingMode(id);
          InputManager.getInstanceSync()?.setContext(isWall ? 'wall' : 'building');
        },
      },
    ];
  });

  return [
    ...buildings,
    {
      id: 'back',
      label: 'Back',
      shortcut: 'Esc',
      action: () => setMenuMode('main'),
      tooltip: 'Return to the main commands',
    },
  ];
}
