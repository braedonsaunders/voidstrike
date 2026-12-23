import { expect, it } from 'vitest';
import { sortByLeadership } from '@/data/selectionLeader';
import type { IEntity } from '@/engine/ecs/IWorldProvider';

const unit = (id: number, unitId: string): IEntity => ({
  id,
  get: <T>(name: string) => (name === 'Unit' ? ({ unitId } as T) : undefined),
  has: (name) => name === 'Unit',
  isDestroyed: () => false,
});

it('lets the most valuable unit speak for the group, and workers only for themselves', () => {
  const group = [unit(1, 'fabricator'), unit(2, 'trooper'), unit(3, 'dreadnought')];
  expect(sortByLeadership(group).map(({ id }) => id)).toEqual([3, 2, 1]);
  expect(sortByLeadership([unit(1, 'fabricator'), unit(2, 'fabricator')])[0].id).toBe(1);
});
