import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getFirstSteps, OPENINGS, SOLDIERS_WANTED, type Progress } from '@/data/firstSteps';
import { RACES } from '@/data/races';

interface Building {
  canProduce?: string[];
  supplyProvided?: number;
}

const read = <T>(race: string, kind: string): Record<string, T> =>
  JSON.parse(readFileSync(`public/data/factions/${race}/${kind}.json`, 'utf8'));

const progress = (counts: Record<string, number>, hasAttacked = false): Progress => ({
  counts: new Map(Object.entries(counts)),
  startingWorkers: 12,
  hasAttacked,
  hasTakenControl: hasAttacked,
});

describe.each(RACES.map(({ id }) => id))('first steps of the %s', (race) => {
  const opening = OPENINGS[race];
  const steps = getFirstSteps(race, (id) => id);

  it('names buildings and units that exist and belong together', () => {
    const buildings = read<Building>(race, 'buildings');
    const units = read<object>(race, 'units');
    expect(units).toHaveProperty(opening.worker);
    expect(buildings[opening.base].canProduce).toContain(opening.worker);
    expect(buildings[opening.barracks].canProduce).toContain(opening.soldier);
    expect(buildings[opening.supply].supplyProvided).toBeGreaterThan(0);
    expect(buildings).toHaveProperty(opening.extractor);
  });

  it('has nothing done at the start of a match', () => {
    const start = progress({ [opening.base]: 1, [opening.worker]: 12 });
    expect(steps.some(({ isDone }) => isDone(start))).toBe(false);
  });

  it('has all of it done after a good opening', () => {
    const { base, worker, supply, barracks, soldier, extractor } = opening;
    const counts = {
      [base]: 1,
      [worker]: 16,
      [supply]: 1,
      [barracks]: 1,
      [soldier]: SOLDIERS_WANTED,
      [extractor]: 1,
    };
    expect(steps.every(({ isDone }) => isDone(progress(counts, true)))).toBe(true);
  });
});
