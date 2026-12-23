import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import type { IEntity } from '@/engine/ecs/IWorldProvider';

function getWeight(entity: IEntity): number {
  const unitId = entity.get<{ unitId: string }>('Unit')?.unitId;
  // Buildings and resources are never selected together with units
  if (!unitId) return 0;
  const { isWorker, mineralCost = 0, plasmaCost = 0 } = UNIT_DEFINITIONS[unitId] ?? {};
  return isWorker ? 1 : 2 + mineralCost + plasmaCost * 1.5;
}

/**
 * Who speaks for a group: its most valuable unit, and a worker only among workers.
 * The portrait shows it, and the orders on offer are the ones it understands.
 */
export function sortByLeadership(entities: readonly IEntity[]): IEntity[] {
  return [...entities].sort((a, b) => getWeight(b) - getWeight(a));
}
