/**
 * The races a player can choose, for screens that come before a match has loaded
 * its definitions. The rest is in public/data/factions.
 */
export interface Race {
  id: string;
  name: string;
  /** What makes it different, in one sentence. */
  description: string;
  /** The unit that stands for it. */
  icon: string;
}

export const DEFAULT_RACE = 'dominion';

export const RACES: readonly Race[] = [
  {
    id: 'dominion',
    name: 'Dominion',
    description: 'Tanks, bunkers and walls. Buildings can lift off and move, and workers repair.',
    icon: 'trooper',
  },
  {
    id: 'synthesis',
    name: 'Synthesis',
    description:
      'Few, strong machines with shields. Buildings arrive by themselves, but need power.',
    icon: 'acolyte',
  },
  {
    id: 'swarm',
    name: 'Swarm',
    description: 'Cheap creatures that heal and run faster on their own living ground.',
    icon: 'ripper',
  },
];

export const isRace = (id: unknown): id is string => RACES.some((race) => race.id === id);
