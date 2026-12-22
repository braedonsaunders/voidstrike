import type { GameCommand } from '@/engine/core/GameCommand';
import type { AbilityState } from '@/engine/components/Ability';
import type { IEntity } from '@/engine/ecs/IWorldProvider';
import { getRenderStateAdapter, getWorkerBridge } from '@/engine/workers';
import { getLocalPlayerId } from '@/store/gameSetupStore';
import { useGameStore } from '@/store/gameStore';
import type { CommandButtonData } from './types';

export interface PlayerFunds {
  minerals: number;
  plasma: number;
  supply: number;
  maxSupply: number;
}

export interface CommandContext extends PlayerFunds {
  /** The entity the commands are for; other selected entities follow along. */
  entity: IEntity;
  selectedIds: number[];
}

export function issueCommand(command: Omit<GameCommand, 'tick' | 'playerId'>): void {
  const bridge = getWorkerBridge();
  const playerId = getLocalPlayerId();
  if (!bridge || !playerId) return;
  bridge.issueCommand({ ...command, tick: bridge.currentTick, playerId });
}

export function canAfford(
  funds: PlayerFunds,
  cost: { mineralCost: number; plasmaCost: number }
): boolean {
  return funds.minerals >= cost.mineralCost && funds.plasma >= cost.plasmaCost;
}

/** Building types the local player has finished. */
export function getCompletedBuildings(): Set<string> {
  const playerId = getLocalPlayerId();
  const completed = new Set<string>();
  for (const entity of getRenderStateAdapter().getEntitiesWith('Building')) {
    const building = entity.get<{ buildingId: string; playerId: string; isComplete(): boolean }>(
      'Building'
    );
    if (building?.playerId === playerId && building.isComplete()) {
      completed.add(building.buildingId);
    }
  }
  return completed;
}

interface AbilityComponent {
  energy: number;
  getAbilityList(): AbilityState[];
  isUnlocked(id: string): boolean;
  canUseAbility(id: string): boolean;
}

/** Toggles are named after what pressing them does next. */
function getAbilityLabel({ id, name }: { id: string; name: string }, isHidden: boolean): string {
  if (!isHidden) return name;
  if (id === 'cloak') return 'Decloak';
  return id === 'submerge' || id === 'burrow' ? 'Surface' : name;
}

/** Buttons for everything an entity can actively use. */
export function getAbilityCommands({ entity, selectedIds }: CommandContext): CommandButtonData[] {
  const ability = entity.get<AbilityComponent>('Ability');
  if (!ability) return [];
  const isHidden = entity.get<{ isCloaked: boolean }>('Unit')?.isCloaked ?? false;

  return ability
    .getAbilityList()
    .filter(({ definition }) => !definition.isPassive)
    .map(({ definition, currentCooldown }) => {
      const { id, energyCost, description, targetType, hotkey } = definition;
      const name = getAbilityLabel(definition, isHidden);
      const notes: string[] = [];
      if (energyCost > 0) notes.push(`${energyCost} energy`);
      if (!ability.isUnlocked(id)) notes.push('Requires research');
      else if (currentCooldown > 0) notes.push(`Ready in ${Math.ceil(currentCooldown)}s`);
      else if (ability.energy < energyCost) notes.push('Not enough energy');

      return {
        id: `ability_${id}`,
        label: name,
        shortcut: hotkey,
        tooltip: notes.length > 0 ? `${description} (${notes.join(', ')})` : description,
        isDisabled: !ability.canUseAbility(id),
        action: () => {
          if (targetType === 'self' || targetType === 'none') {
            issueCommand({ type: 'ABILITY', entityIds: selectedIds, abilityId: id });
          } else {
            useGameStore.getState().setAbilityTargetMode(id);
          }
        },
      };
    });
}
