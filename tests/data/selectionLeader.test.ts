import { expect, it } from 'vitest';
import { getNextLeadingKind, sortByLeadership } from '@/data/selectionLeader';
import type { IEntity } from '@/engine/ecs/IWorldProvider';

const unit = (id: number, unitId: string, timeLeft: number | null = null): IEntity => ({
  id,
  get: <T>(name: string) => (name === 'Unit' ? ({ unitId, timeLeft } as T) : undefined),
  has: (name) => name === 'Unit',
  isDestroyed: () => false,
});

it('lets the most valuable unit speak for the group, and workers only for themselves', () => {
  const group = [unit(1, 'fabricator'), unit(2, 'trooper'), unit(3, 'dreadnought')];
  expect(sortByLeadership(group).map(({ id }) => id)).toEqual([3, 2, 1]);
  expect(sortByLeadership([unit(1, 'fabricator'), unit(2, 'fabricator')])[0].id).toBe(1);
});

it('never lets a drone that only mines speak for workers who can build', () => {
  expect(sortByLeadership([unit(1, 'fabricator', 0.5), unit(2, 'fabricator')])[0].id).toBe(2);
});

it('hands the lead from one kind to the next, and starts again after the last', () => {
  const group = [unit(1, 'trooper'), unit(2, 'dreadnought'), unit(3, 'trooper'), unit(4, 'lifter')];
  const seen: (string | null)[] = [];
  let kind: string | null = null;
  for (let press = 0; press < 3; press++) {
    kind = getNextLeadingKind(group, kind, 1);
    seen.push(kind);
  }
  expect(seen).toEqual(['lifter', 'trooper', 'dreadnought']);
  expect(getNextLeadingKind(group, null, -1)).toBe('trooper');
  expect(sortByLeadership(group, 'trooper').map(({ id }) => id)).toEqual([1, 3, 2, 4]);
  // Somebody who is not there any more does not lead
  expect(sortByLeadership(group, 'operative')[0].id).toBe(2);
});
