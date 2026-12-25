/** What a new player learns in their first match, told with the names of their race. */

/** The buildings and units with which a race starts out. */
export interface Opening {
  base: string;
  worker: string;
  supply: string;
  barracks: string;
  soldier: string;
  extractor: string;
  /** What is special about building as this race. */
  placement: string;
}

export const OPENINGS: Record<string, Opening> = {
  dominion: {
    base: 'headquarters',
    worker: 'fabricator',
    supply: 'supply_cache',
    barracks: 'infantry_bay',
    soldier: 'trooper',
    extractor: 'extractor',
    placement: 'The worker stays until it is finished.',
  },
  synthesis: {
    base: 'sanctum',
    worker: 'attendant',
    supply: 'conduit',
    barracks: 'gateway',
    soldier: 'acolyte',
    extractor: 'siphon',
    placement: 'It needs a place with power, near the Sanctum or a Conduit.',
  },
  swarm: {
    base: 'hive',
    worker: 'grub',
    supply: 'warren',
    barracks: 'spawning_pit',
    soldier: 'ripper',
    extractor: 'gullet',
    placement: 'It needs living ground, and the Grub turns into it.',
  },
};

/** What the player has, for telling what they have done. */
export interface Progress {
  /** How many there are of each unit and building, by id. Unfinished buildings count. */
  counts: ReadonlyMap<string, number>;
  startingWorkers: number;
  hasAttacked: boolean;
  /** Whether they have been in one of their units. */
  hasTakenControl: boolean;
}

export interface FirstStep {
  title: string;
  /** How to do it. */
  how: string;
  isDone: (progress: Progress) => boolean;
}

export const SOLDIERS_WANTED = 8;

const withArticle = (name: string): string => `${/^[AEIOU]/.test(name) ? 'an' : 'a'} ${name}`;

export function getFirstSteps(race: string, getName: (id: string) => string): FirstStep[] {
  const { placement, ...ids } = OPENINGS[race];
  const { base, worker, supply, barracks, soldier, extractor } = ids;
  const has =
    (id: string, count = 1) =>
    ({ counts }: Progress): boolean =>
      (counts.get(id) ?? 0) >= count;
  return [
    {
      title: `Train ${withArticle(getName(worker))}`,
      how: `Click your ${getName(base)}, then the ${getName(worker)} at the bottom right. More workers bring more minerals.`,
      isDone: ({ counts, startingWorkers }) => (counts.get(worker) ?? 0) > startingWorkers,
    },
    {
      title: `Build ${withArticle(getName(supply))}`,
      how: `Click ${withArticle(getName(worker))}, choose Build and pick a place. It feeds a larger army. ${placement}`,
      isDone: has(supply),
    },
    {
      title: `Build ${withArticle(getName(barracks))}`,
      how: `The same way, as soon as you have the minerals. This is where your army comes from.`,
      isDone: has(barracks),
    },
    {
      title: `Train ${SOLDIERS_WANTED} ${getName(soldier)}s`,
      how: `Click the ${getName(barracks)} and order several at once. Right-click the ground to choose where they gather.`,
      isDone: has(soldier, SOLDIERS_WANTED),
    },
    {
      title: `Put ${withArticle(getName(extractor))} on a geyser`,
      how: `Green smoke marks a geyser. Its plasma pays for stronger units and research.`,
      isDone: has(extractor),
    },
    {
      title: 'Attack',
      how: `Draw a box around your army, press A and click where the enemy is. They fight whoever they meet on the way.`,
      isDone: ({ hasAttacked }) => hasAttacked,
    },
    {
      title: 'Fight in person',
      how: `Select any unit and press Enter to see with its eyes. W A S D moves, the mouse aims and fires, and Esc brings you back up.`,
      isDone: ({ hasTakenControl }) => hasTakenControl,
    },
  ];
}
