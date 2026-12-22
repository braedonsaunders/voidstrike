import type { ProductionQueueItem } from '@/engine/components/Building';
import { getRenderStateAdapter } from '@/engine/workers';
import type { WallRenderState } from '@/engine/workers/types';
import {
  BUILDING_DEFINITIONS,
  PRODUCTION_MODULE_UNITS,
  RESEARCH_MODULE_UNITS,
} from '@/data/buildings/dominion';
import { WALL_UPGRADE_DEFINITIONS, type WallUpgradeType } from '@/data/buildings/walls';
import { RESEARCH_DEFINITIONS } from '@/data/research/dominion';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { getTrainingSupply } from '@/engine/economy/training';
import { getLocalPlayerId } from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';
import { getAttackTypeText } from '@/utils/attackType';
import {
  canAfford,
  getAbilityCommands,
  getCompletedBuildings,
  issueCommand,
  type CommandContext,
} from './context';
import type { CommandButtonData } from './types';

interface BuildingComponent {
  buildingId: string;
  state: string;
  canProduce: string[];
  canResearch: string[];
  canUpgradeTo: string[];
  canLiftOff: boolean;
  canHaveAddon: boolean;
  canLower: boolean;
  isLowered: boolean;
  isBunker: boolean;
  passengers: string[];
  productionQueue: ProductionQueueItem[];
  isComplete(): boolean;
  hasAddon(): boolean;
  hasTechLab(): boolean;
  hasReactor(): boolean;
}

export function getBuildingCommands(context: CommandContext): CommandButtonData[] {
  const { entity, selectedIds } = context;
  const building = entity.get<BuildingComponent>('Building')!;

  switch (building.state) {
    case 'waiting_for_worker':
    case 'constructing':
    case 'paused':
      return [
        {
          id: 'demolish',
          label: 'Cancel',
          shortcut: 'X',
          action: () => issueCommand({ type: 'DEMOLISH', entityIds: selectedIds }),
          tooltip: 'Cancel construction for a 75% refund',
        },
      ];
    case 'flying':
      return [
        {
          id: 'land',
          label: 'Land',
          shortcut: 'L',
          action: () => useGameStore.getState().setLandingMode(true, entity.id),
          tooltip: 'Choose where to land',
        },
      ];
    case 'complete':
      break;
    default:
      return [];
  }

  const isBusy = building.productionQueue.length > 0;
  const commands = [
    ...getTrainingCommands(context, building),
    ...getResearchCommands(context, building),
    ...getUpgradeCommands(context, building),
    ...getAddonCommands(context, building),
    ...getAbilityCommands(context),
    ...getWallCommands(context),
  ];

  if (building.isBunker) {
    commands.push({
      id: 'ability_unload',
      label: 'Unload',
      shortcut: 'U',
      isDisabled: building.passengers.length === 0,
      action: () => issueCommand({ type: 'UNLOAD_BUNKER', entityIds: [], bunkerId: entity.id }),
      tooltip: 'Send everyone outside. Right-click a Garrison with infantry to go in',
    });
  }

  if (building.canLower) {
    commands.push({
      id: building.isLowered ? 'raise' : 'lower',
      label: building.isLowered ? 'Raise' : 'Lower',
      shortcut: 'R',
      action: () => {
        for (const id of selectedIds) {
          issueCommand({ type: 'SUPPLY_DEPOT_LOWER', entityIds: [id] });
        }
      },
      tooltip: building.isLowered
        ? 'Raise it to block the way'
        : 'Lower it so units can walk across',
    });
  }

  if (building.canProduce.length > 0) {
    commands.push({
      id: 'rally',
      label: 'Rally',
      shortcut: 'R',
      action: () => useGameStore.getState().setRallyPointMode(true),
      tooltip: 'Choose where new units go',
    });
  }

  if (building.canLiftOff) {
    commands.push({
      id: 'liftoff',
      label: 'Lift Off',
      shortcut: 'L',
      isDisabled: isBusy,
      action: () =>
        issueCommand({ type: 'LIFTOFF', entityIds: [entity.id], buildingId: entity.id }),
      tooltip: isBusy ? 'Cannot lift off while working' : 'Lift off to move somewhere else',
    });
  }

  commands.push({
    id: 'demolish',
    label: 'Demolish',
    shortcut: 'Delete',
    action: () => issueCommand({ type: 'DEMOLISH', entityIds: selectedIds }),
    tooltip: 'Tear it down for a 50% refund',
  });
  return commands;
}

function getTrainingCommands(
  context: CommandContext,
  building: BuildingComponent
): CommandButtonData[] {
  const { buildingId } = building;
  const advanced = new Set(RESEARCH_MODULE_UNITS[buildingId] ?? []);
  const doubled = new Set(PRODUCTION_MODULE_UNITS[buildingId] ?? []);
  const completed = getCompletedBuildings();

  return [...new Set([...building.canProduce, ...advanced])].flatMap((unitId) => {
    const definition = UNIT_DEFINITIONS[unitId];
    if (!definition) return [];

    const needsModule = advanced.has(unitId) && !building.hasTechLab();
    const missing = (definition.requirements ?? []).filter((id) => !completed.has(id));
    const supply = getTrainingSupply(definition);
    const hasSupply = context.supply + supply <= context.maxSupply;
    const notes = needsModule
      ? ' (Requires: Research Module)'
      : missing.length > 0
        ? ` (Requires: ${missing.map((id) => BUILDING_DEFINITIONS[id].name).join(', ')})`
        : !hasSupply
          ? ' (Need more supply)'
          : building.hasReactor() && doubled.has(unitId)
            ? ' (Trains two at a time)'
            : '';

    return [
      {
        id: `train_${unitId}`,
        label: definition.name,
        shortcut: definition.name.charAt(0),
        isDisabled:
          needsModule || missing.length > 0 || !hasSupply || !canAfford(context, definition),
        action: () =>
          issueCommand({ type: 'TRAIN', entityIds: context.selectedIds, unitType: unitId }),
        tooltip: `${definition.description ?? definition.name} [${getAttackTypeText(definition)}]${notes}`,
        cost: {
          minerals: definition.mineralCost,
          plasma: definition.plasmaCost,
          supply,
        },
      },
    ];
  });
}

/** Research at this building or its Research Module that is not finished or started yet. */
function getResearchCommands(
  context: CommandContext,
  building: BuildingComponent
): CommandButtonData[] {
  if (building.canResearch.length === 0) return [];
  const playerId = getLocalPlayerId() ?? '';
  const { hasResearch } = useGameStore.getState();
  const completed = getCompletedBuildings();
  const inProgress = getResearchInProgress();
  const isBusy = building.productionQueue.some(({ type }) => type === 'upgrade');

  return building.canResearch.flatMap((id) => {
    const upgrade = RESEARCH_DEFINITIONS[id];
    if (!upgrade || hasResearch(playerId, id) || inProgress.has(id)) return [];

    const requirements = upgrade.requirements ?? [];
    // Later levels take over the slot once the previous one is done
    if (requirements.some((r) => RESEARCH_DEFINITIONS[r] && !hasResearch(playerId, r))) return [];
    const missing = requirements.filter((r) => BUILDING_DEFINITIONS[r] && !completed.has(r));

    return [
      {
        id: `research_${id}`,
        label: upgrade.name,
        shortcut: upgrade.name.charAt(0),
        isDisabled: isBusy || missing.length > 0 || !canAfford(context, upgrade),
        action: () =>
          issueCommand({ type: 'RESEARCH', entityIds: context.selectedIds, upgradeId: id }),
        tooltip:
          upgrade.description +
          (missing.length > 0
            ? ` (Requires: ${missing.map((m) => BUILDING_DEFINITIONS[m].name).join(', ')})`
            : isBusy
              ? ' (Already researching)'
              : ''),
        cost: { minerals: upgrade.mineralCost, plasma: upgrade.plasmaCost },
      },
    ];
  });
}

/** Research queued at any selected building; the simulation rejects duplicates elsewhere. */
function getResearchInProgress(): Set<string> {
  const world = getRenderStateAdapter();
  const inProgress = new Set<string>();
  for (const id of useGameStore.getState().selectedUnits) {
    const building = world.getEntity(id)?.get<BuildingComponent>('Building');
    for (const item of building?.productionQueue ?? []) {
      if (item.type === 'upgrade') inProgress.add(item.id);
    }
  }
  return inProgress;
}

function getUpgradeCommands(
  context: CommandContext,
  building: BuildingComponent
): CommandButtonData[] {
  const isBusy = building.productionQueue.length > 0;
  return building.canUpgradeTo.flatMap((id) => {
    const definition = BUILDING_DEFINITIONS[id];
    if (!definition) return [];
    return [
      {
        id: `upgrade_${id}`,
        label: definition.name,
        shortcut: definition.name.charAt(0),
        isDisabled: isBusy || !canAfford(context, definition),
        action: () =>
          issueCommand({
            type: 'UPGRADE_BUILDING',
            entityIds: context.selectedIds,
            upgradeTo: id,
          }),
        tooltip:
          (definition.description ?? `Upgrade to ${definition.name}`) +
          (isBusy ? ' (Finish or cancel the current work first)' : ''),
        cost: { minerals: definition.mineralCost, plasma: definition.plasmaCost },
      },
    ];
  });
}

function getAddonCommands(
  context: CommandContext,
  building: BuildingComponent
): CommandButtonData[] {
  if (!building.canHaveAddon || building.hasAddon()) return [];
  return ['research_module', 'production_module'].map((id) => {
    const definition = BUILDING_DEFINITIONS[id];
    return {
      id: `build_${id}`,
      label: definition.name,
      shortcut: definition.name.charAt(0),
      isDisabled: !canAfford(context, definition),
      action: () =>
        issueCommand({
          type: 'BUILD_ADDON',
          entityIds: [context.entity.id],
          buildingId: context.entity.id,
          addonType: id,
        }),
      tooltip: definition.description,
      cost: { minerals: definition.mineralCost, plasma: definition.plasmaCost },
    };
  });
}

function getWallCommands(context: CommandContext): CommandButtonData[] {
  const { entity, selectedIds } = context;
  const wall = entity.get<WallRenderState>('Wall');
  if (!wall) return [];

  if (wall.isGate) {
    const isOpen = wall.gateOpenProgress > 0.5;
    const isLocked = wall.gateState === 'locked';
    const commands: CommandButtonData[] = [
      {
        id: isOpen ? 'close' : 'open',
        label: isOpen ? 'Close' : 'Open',
        shortcut: 'G',
        action: () => issueCommand({ type: 'GATE_TOGGLE', entityIds: selectedIds }),
        tooltip: isOpen ? 'Close the gate' : 'Keep the gate open',
      },
      {
        id: isLocked ? 'unlock' : 'lock',
        label: isLocked ? 'Unlock' : 'Lock',
        shortcut: 'L',
        action: () => issueCommand({ type: 'GATE_LOCK', entityIds: selectedIds }),
        tooltip: isLocked ? 'Unlock the gate' : 'Keep the gate shut for everyone',
      },
    ];
    if (wall.gateState !== 'auto') {
      commands.push({
        id: 'auto',
        label: 'Auto',
        shortcut: 'A',
        action: () => issueCommand({ type: 'GATE_AUTO', entityIds: selectedIds }),
        tooltip: 'Open by itself for your own units',
      });
    }
    return commands;
  }

  if (wall.appliedUpgrade || wall.upgradeInProgress) return [];
  const playerId = getLocalPlayerId() ?? '';
  const { hasResearch } = useGameStore.getState();
  return (Object.keys(WALL_UPGRADE_DEFINITIONS) as WallUpgradeType[]).map((type) => {
    const { name, description, applyCost } = WALL_UPGRADE_DEFINITIONS[type];
    const isUnlocked = hasResearch(playerId, `wall_${type}`);
    return {
      id: `wall_upgrade_${type}`,
      label: name,
      shortcut: name.charAt(0),
      isDisabled:
        !isUnlocked || context.minerals < applyCost.minerals || context.plasma < applyCost.plasma,
      action: () =>
        issueCommand({ type: 'WALL_UPGRADE', entityIds: selectedIds, upgradeType: type }),
      tooltip: description + (isUnlocked ? '' : ' (Requires: research at the Tech Center)'),
      cost: applyCost,
    };
  });
}
