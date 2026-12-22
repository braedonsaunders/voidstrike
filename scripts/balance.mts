/**
 * Lets the computer play every race against every other one and counts who wins.
 *
 * Usage: npx tsx scripts/balance.mts [difficulty] [minutes] [pairing]
 *
 * A pairing looks like "swarm,dominion". Without one, all of them are played.
 */

import { ALL_MAPS } from '../src/data/maps';
import { RACES } from '../src/data/races';
import { Selectable } from '../src/engine/components/Selectable';
import { Unit } from '../src/engine/components/Unit';
import type { AIDifficultyLevel } from '../src/engine/workers/types';
import { aiSlots, createHeadlessMatch } from '../tests/simulation/headlessMatch';

const [, , difficulty = 'hard', minutes = '25', pairing] = process.argv;
const TICKS_PER_MINUTE = 20 * 60;

interface Result {
  winner: number | null;
  minutes: number;
}

async function play(mapId: string, races: readonly string[]): Promise<Result> {
  const slots = aiSlots(2, difficulty as AIDifficultyLevel);
  const { game, events } = await createHeadlessMatch({
    map: mapId,
    slots: slots.map((slot, index) => ({ ...slot, faction: races[index] })),
  });
  const limit = Number(minutes) * TICKS_PER_MINUTE;
  for (let tick = 0; tick < limit; tick++) {
    game.step();
    const end = events.find(({ name }) => name === 'game:victory');
    if (end) {
      return {
        winner: slots.findIndex(({ id }) => id === end.data.winner),
        minutes: tick / TICKS_PER_MINUTE,
      };
    }
  }
  // Out of time: whoever has more than twice as much on the field
  const supply = slots.map(({ id }) =>
    [...game.world.getEntitiesWith('Unit', 'Selectable')]
      .filter((entity) => entity.get<Selectable>('Selectable')!.playerId === id)
      .reduce((sum, entity) => sum + (entity.get<Unit>('Unit')!.isWorker ? 0.3 : 1), 0)
  );
  const leader = supply[0] > supply[1] * 2 ? 0 : supply[1] > supply[0] * 2 ? 1 : null;
  return { winner: leader, minutes: Number(minutes) };
}

const maps = Object.values(ALL_MAPS)
  .filter(({ playerCount, id }) => playerCount >= 2 && id !== 'battle_arena')
  .map(({ id }) => id);
const ids = RACES.map(({ id }) => id);
const pairings = pairing
  ? [pairing.split(',')]
  : ids.flatMap((a, index) => ids.slice(index + 1).map((b) => [a, b]));

for (const [a, b] of pairings) {
  const wins = [0, 0];
  let draws = 0;
  const lengths: number[] = [];
  for (const map of maps) {
    // Once from each side, so that the map does not decide
    for (const isSwapped of [false, true]) {
      const { winner, minutes: length } = await play(map, isSwapped ? [b, a] : [a, b]);
      if (winner === null) draws++;
      else wins[isSwapped ? 1 - winner : winner]++;
      lengths.push(length);
    }
  }
  const average = lengths.reduce((sum, length) => sum + length, 0) / lengths.length;
  console.log(`${a} ${wins[0]} : ${wins[1]} ${b}, ${draws} open, ${average.toFixed(1)} min`);
}
process.exit(0);
