/** What the display of whoever steers a unit tells about it, and about what they look at. */

import { getPilotView } from '@/data/pilotViews';
import type { Building } from '@/engine/components/Building';
import type { Health } from '@/engine/components/Health';
import type { Unit } from '@/engine/components/Unit';
import type { IEntity, IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { getLocalPlayerId, isHostilePlayer } from '@/store/gameSetupStore';
import type { PilotStatus, PilotTarget } from '@/store/pilotStore';
import { describeAbilities, getUse, type Abilities } from './pilotActions';
import { getOwner, getReach, isMelee } from './pilotEntities';

/** Enough to draw a bar, without a new one for every scratch. */
const round = (share: number): number => Math.round(share * 100) / 100;

export function describeStatus(entity: IEntity, unit: Unit, charge: number): PilotStatus {
  const health = entity.get<Health>('Health')!;
  const ability = entity.get<Abilities>('Ability');
  const { isVehicle } = getPilotView(unit.unitId, unit.unitId, unit.isFlying);
  return {
    name: unit.name,
    unitId: unit.unitId,
    faction: unit.faction,
    health: Math.ceil(health.current),
    maxHealth: health.max,
    shield: Math.ceil(health.shield),
    maxShield: health.maxShield,
    energy: Math.floor(ability?.energy ?? 0),
    maxEnergy: ability?.maxEnergy ?? 0,
    damage: unit.attackDamage,
    range: getReach(unit),
    isMelee: isMelee(unit),
    isFlying: unit.isFlying,
    isVehicle,
    abilities: describeAbilities(entity),
    charge: round(charge),
  };
}

export function describeTarget(
  world: IWorldProvider,
  self: IEntity,
  target: IEntity,
  canBeHit: boolean
): Omit<PilotTarget, 'canSwap'> | null {
  const playerId = getLocalPlayerId();
  // Those who only watch take the side of whoever's eyes they look through
  const use = playerId === null ? null : getUse(world, self, target, playerId);
  const other = target.get<Unit>('Unit') ?? target.get<Building>('Building');
  const health = target.get<Health>('Health');
  const action = use?.label ?? null;
  if (!other || !health) {
    const resource = target.get<{ resourceType: string; amount: number; maxAmount: number }>(
      'Resource'
    );
    if (!resource) return null;
    return {
      entityId: target.id,
      name: resource.resourceType === 'minerals' ? 'Minerals' : 'Plasma geyser',
      kind: 'resource',
      health: round(resource.amount / Math.max(1, resource.maxAmount)),
      shield: null,
      isInReach: use !== null,
      action,
    };
  }
  const owner = getOwner(target);
  const isEnemy =
    owner !== undefined && (playerId === null ? owner !== getOwner(self) : isHostilePlayer(owner));
  return {
    entityId: target.id,
    name: other.name,
    kind: isEnemy ? 'enemy' : 'friend',
    health: round(health.current / health.max),
    shield: health.maxShield ? round(health.shield / health.maxShield) : null,
    isInReach: isEnemy ? canBeHit : use !== null,
    action,
  };
}
