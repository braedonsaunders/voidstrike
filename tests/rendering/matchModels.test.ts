import { describe, expect, it } from 'vitest';
import { getMapById } from '@/data/maps';
import { RACES } from '@/data/races';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { getMatchModels } from '@/rendering/models/matchModels';

const map = getMapById('crystal_caverns')!;

describe('models of a match', () => {
  it.each(RACES.map(({ id }) => id))(
    '%s has all of its land and air units sooner or later',
    (race) => {
      const { opening, later } = getMatchModels([race], map);
      for (const { id, faction, isNaval, isWorker } of Object.values(UNIT_DEFINITIONS)) {
        if (faction !== race || isNaval) continue;
        expect([...opening, ...later], id).toContain(id);
        if (isWorker) expect(opening, id).toContain(id);
      }
      expect(opening.filter((id) => later.includes(id))).toEqual([]);
      expect(opening.length).toBeLessThan(35);
    }
  );

  it('has what units turn into, and the drone that comes from orbit', () => {
    const { opening, later } = getMatchModels(['dominion'], map);
    for (const id of ['devastator_siege', 'colossus_payload', 'overseer']) {
      expect([...opening, ...later]).toContain(id);
    }
    expect(new Set(later).size).toBe(later.length);
  });

  it('brings ships only where there is water', () => {
    expect(getMatchModels(['dominion'], map).later).not.toContain('leviathan');
    const terrain = [[{ ...map.terrain[0][0], feature: 'water_deep' as const }]];
    expect(getMatchModels(['dominion'], { ...map, terrain }).later).toContain('leviathan');
  });

  it('leaves out who does not play', () => {
    const { opening, later } = getMatchModels(['swarm'], map);
    expect([...opening, ...later]).not.toContain('trooper');
  });
});
