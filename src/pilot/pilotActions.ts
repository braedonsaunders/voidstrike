/** What somebody who steers a unit can do besides walking and shooting. */

import type { AbilityState } from '@/engine/components/Ability';
import type { Building } from '@/engine/components/Building';
import type { Health } from '@/engine/components/Health';
import type { Selectable } from '@/engine/components/Selectable';
import type { Unit } from '@/engine/components/Unit';
import type { GameCommand } from '@/engine/core/GameCommand';
import type { IEntity, IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { getGatherTarget } from '@/engine/input/handlers/orderTargets';
import { isHostilePlayer } from '@/store/gameSetupStore';
import type { PilotAbility } from '@/store/pilotStore';

/** What the render state knows of it. */
export interface Abilities {
  energy: number;
  maxEnergy: number;
  getAbilityList(): AbilityState[];
  isUnlocked(id: string): boolean;
  canUseAbility(id: string): boolean;
}

export type Order = Omit<GameCommand, 'tick' | 'playerId'>;

/** What there is to do with somebody or something in the crosshairs, if anything. */
export function getUse(
  world: IWorldProvider,
  self: IEntity,
  target: IEntity,
  playerId: string
): { label: string; order: Order } | null {
  const unit = self.get<Unit>('Unit');
  if (!unit) return null;
  const entityIds = [self.id];
  const resource = getGatherTarget(world, target, playerId);
  if (resource !== null) {
    if (!unit.isWorker) return null;
    return { label: 'Gather', order: { type: 'GATHER', entityIds, targetEntityId: resource } };
  }
  const owner = target.get<Selectable>('Selectable')?.playerId;
  const health = target.get<Health>('Health');
  if (owner !== playerId || !health || health.current <= 0) return null;

  const building = target.get<Building>('Building');
  const other = target.get<Unit>('Unit');
  if (building && !building.isComplete() && !building.isFlying && unit.isWorker) {
    return {
      label: 'Build',
      order: { type: 'RESUME_CONSTRUCTION', entityIds, targetEntityId: target.id },
    };
  }
  if (building?.isBunker && building.isComplete() && unit.isBiological && !unit.isWorker) {
    return { label: 'Get in', order: { type: 'LOAD_BUNKER', entityIds, bunkerId: target.id } };
  }
  if (other?.isTransport && !unit.isFlying && !unit.isNaval) {
    return { label: 'Get in', order: { type: 'LOAD', entityIds, transportId: target.id } };
  }
  if (unit.isTransport && other && !other.isFlying && !other.isNaval) {
    return {
      label: 'Pick up',
      order: { type: 'LOAD', entityIds: [target.id], transportId: self.id },
    };
  }
  const isRepairable = building !== undefined || other?.isMechanical === true;
  if (unit.canRepair && isRepairable && health.current < health.max) {
    return { label: 'Repair', order: { type: 'REPAIR', entityIds, targetEntityId: target.id } };
  }
  return null;
}

/** In the order of the keys that use them. */
export function getActiveAbilities(self: IEntity): AbilityState[] {
  const list = self.get<Abilities>('Ability')?.getAbilityList() ?? [];
  return list.filter(({ definition }) => !definition.isPassive);
}

export function describeAbilities(self: IEntity): PilotAbility[] {
  const ability = self.get<Abilities>('Ability');
  const isHidden = self.get<Unit>('Unit')?.isCloaked ?? false;
  return getActiveAbilities(self).map(({ definition, currentCooldown }) => {
    const { id, name, energyCost } = definition;
    const isToggle = id === 'submerge' || id === 'burrow' || id === 'cloak';
    const isComingOut = isHidden && isToggle;
    return {
      id,
      name: isComingOut ? (id === 'cloak' ? 'Decloak' : 'Surface') : name,
      cooldown: Math.ceil(currentCooldown * 10) / 10,
      longestCooldown: definition.cooldown,
      energyCost,
      isUnlocked: ability?.isUnlocked(id) ?? false,
      isReady: isComingOut || (ability?.canUseAbility(id) ?? false),
    };
  });
}

/** What pressing the key of an ability does, or why it does nothing. */
export function castAbility(
  self: IEntity,
  index: number,
  aim: { entity: IEntity | null; ground: { x: number; y: number } }
): Order | string | null {
  const known = getActiveAbilities(self)[index];
  const state = describeAbilities(self)[index];
  if (!known || !state) return null;
  const { id, targetType, range } = known.definition;
  if (!state.isUnlocked) return `${state.name} has to be researched first`;
  if (state.cooldown > 0 && !state.isReady) return `${state.name}: ${Math.ceil(state.cooldown)} s`;
  if (!state.isReady) return 'Not enough energy';

  const order: Order = { type: 'ABILITY', entityIds: [self.id], abilityId: id };
  if (targetType === 'none' || targetType === 'self') return order;
  if (targetType === 'point') {
    // As far as it goes in that direction, rather than not at all
    const at = self.get<{ x: number; y: number }>('Transform')!;
    const [dx, dy] = [aim.ground.x - at.x, aim.ground.y - at.y];
    const away = Math.hypot(dx, dy);
    const share = range > 0 && away > range ? range / away : 1;
    return { ...order, targetPosition: { x: at.x + dx * share, y: at.y + dy * share } };
  }
  const owner = aim.entity?.get<Selectable>('Selectable')?.playerId;
  const wantsEnemy = targetType === 'unit';
  if (!aim.entity || !owner || isHostilePlayer(owner) !== wantsEnemy) {
    return wantsEnemy ? 'Aim at an enemy' : 'Aim at a friend';
  }
  return { ...order, targetEntityId: aim.entity.id };
}
