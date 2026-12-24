import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import type { IEntity } from '@/engine/ecs/IWorldProvider';

function getWeight(entity: IEntity): number {
  const unit = entity.get<{ unitId: string; timeLeft?: number | null }>('Unit');
  // Buildings and resources are never selected together with units
  if (!unit) return 0;
  // Drones that were dropped only mine
  if (typeof unit.timeLeft === 'number') return 0.5;
  const { isWorker, mineralCost = 0, plasmaCost = 0 } = UNIT_DEFINITIONS[unit.unitId] ?? {};
  return isWorker ? 1 : 2 + mineralCost + plasmaCost * 1.5;
}

/** What an entity is, for telling the parts of a mixed group apart. */
export function getKind(entity: IEntity): string | undefined {
  return (
    entity.get<{ unitId: string }>('Unit')?.unitId ??
    entity.get<{ buildingId: string }>('Building')?.buildingId
  );
}

/**
 * Who speaks for a group: the kind that the player picked with Tab, or else its most
 * valuable unit, and a worker only among workers. The portrait shows it, and the orders
 * on offer are the ones it understands.
 */
export function sortByLeadership(
  entities: readonly IEntity[],
  leadingKind: string | null = null
): IEntity[] {
  const isLeading = (entity: IEntity): number =>
    leadingKind !== null && getKind(entity) === leadingKind ? 1 : 0;
  return [...entities].sort((a, b) => isLeading(b) - isLeading(a) || getWeight(b) - getWeight(a));
}

/** Who speaks for the group after pressing Tab, or before with a step of -1. */
export function getNextLeadingKind(
  entities: readonly IEntity[],
  leadingKind: string | null,
  step: 1 | -1
): string | null {
  const kinds = [...new Set(sortByLeadership(entities).flatMap((e) => getKind(e) ?? []))];
  if (kinds.length < 2) return leadingKind;
  const current = Math.max(0, kinds.indexOf(leadingKind ?? ''));
  return kinds[(current + step + kinds.length) % kinds.length];
}
