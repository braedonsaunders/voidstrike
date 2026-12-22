import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getCommandPicture, showsModel } from '@/components/ui/GameIcon';
import { DOMINION_ABILITIES } from '@/engine/components/Ability';
import { RACES } from '@/data/races';
import { RESEARCH_DEFINITIONS } from '@/data/research/dominion';

const COMMANDS = [
  ...['move', 'stop', 'hold', 'attack', 'patrol', 'repair', 'auto_repair', 'rally', 'demolish'],
  ...['back', 'liftoff', 'land', 'build_basic', 'build_advanced', 'build_walls'],
];

describe('pictures of orders', () => {
  const ids = [
    ...COMMANDS,
    ...Object.keys(DOMINION_ABILITIES).map((id) => `ability_${id}`),
    ...Object.keys(RESEARCH_DEFINITIONS).map((id) => `research_${id}`),
  ].filter((id) => !showsModel(id));

  it('knows abilities and research', () => expect(ids.length).toBeGreaterThan(60));

  it.each(ids)('%s has its own', (id) => {
    const picture = getCommandPicture(id);
    expect(picture).not.toBe('research');
    expect(existsSync(`public/icons/commands/${picture}.webp`), picture).toBe(true);
  });

  it.each(RACES.map(({ id }) => id))('%s has its console and window', (race) => {
    for (const part of ['left', 'middle', 'right', 'window']) {
      expect(existsSync(`public/ui/${race}_${part}.webp`), part).toBe(true);
    }
  });
});
