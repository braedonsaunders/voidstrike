/**
 * Play an AI match headlessly and print a timeline.
 *
 * Usage: npx tsx scripts/simulate.mts <map> [minutes] [difficulty] [players]
 *
 * Players is a number or a list of races, like "synthesis,swarm".
 */

import { aiSlots, createHeadlessMatch } from '../tests/simulation/headlessMatch';
import type { AIDifficultyLevel } from '../src/engine/workers/types';
import { isBase } from '../src/data/factions';
import { Building } from '../src/engine/components/Building';
import { Selectable } from '../src/engine/components/Selectable';
import { Transform } from '../src/engine/components/Transform';
import { Unit } from '../src/engine/components/Unit';
import { EnhancedAISystem } from '../src/engine/systems/EnhancedAISystem';

const [, , mapId = 'crystal_caverns', minutes = '20', difficulty = 'medium', players] =
  process.argv;

const races = players && Number.isNaN(Number(players)) ? players.split(',') : null;
const slots = aiSlots(races?.length ?? (Number(players) || 2), difficulty as AIDifficultyLevel);

const start = performance.now();
const { game, map, events } = await createHeadlessMatch({
  map: mapId,
  slots: players
    ? races
      ? races.map((faction, i) => ({ ...slots[i], faction }))
      : slots
    : undefined,
});
if (!players) console.log(`${map.playerCount} AI players`);
console.log(`Loaded ${mapId} in ${(performance.now() - start).toFixed(0)}ms`);

const homes = new Map<string, { x: number; y: number }>();
for (const entity of game.world.getEntitiesWith('Building', 'Selectable', 'Transform')) {
  const { x, y } = entity.get<Transform>('Transform')!;
  homes.set(entity.get<Selectable>('Selectable')!.playerId, { x, y });
}

function summarize(): string {
  const ai = game.world.getSystem(EnhancedAISystem)!;
  return game
    .getPlayerIds()
    .map((playerId) => {
      let workers = 0;
      let army = 0;
      let away = 0;
      const home = homes.get(playerId)!;
      for (const entity of game.world.getEntitiesWith('Unit', 'Selectable', 'Transform')) {
        if (entity.get<Selectable>('Selectable')!.playerId !== playerId) continue;
        if (entity.get<Unit>('Unit')!.isWorker) {
          workers++;
          continue;
        }
        army++;
        const { x, y } = entity.get<Transform>('Transform')!;
        if (Math.hypot(x - home.x, y - home.y) > 40) away++;
      }
      let buildings = 0;
      let bases = 0;
      for (const entity of game.world.getEntitiesWith('Building', 'Selectable')) {
        if (entity.get<Selectable>('Selectable')!.playerId !== playerId) continue;
        buildings++;
        const { buildingId } = entity.get<Building>('Building')!;
        if (isBase(buildingId)) bases++;
      }
      const state = ai.getAIPlayer(playerId);
      return `${playerId.replace('player', 'P')} w${workers} a${army}(${away} out) b${buildings}/${bases} $${Math.round(state?.minerals ?? 0)}/${Math.round(state?.plasma ?? 0)} ${state?.state ?? '-'}`;
    })
    .join(' | ');
}

const ticksPerMinute = 20 * 60;
const totalTicks = Number(minutes) * ticksPerMinute;
let worstTick = 0;
const simStart = performance.now();

for (let tick = 1; tick <= totalTicks; tick++) {
  const tickStart = performance.now();
  game.step();
  worstTick = Math.max(worstTick, performance.now() - tickStart);

  if (tick % ticksPerMinute === 0) {
    const elapsed = performance.now() - simStart;
    console.log(
      `${String(tick / ticksPerMinute).padStart(2)}:00 [${(elapsed / tick).toFixed(2)}ms/tick max ${worstTick.toFixed(0)}] ${summarize()}`
    );
    worstTick = 0;
  }
  const end = events.find(({ name }) => name === 'game:victory' || name === 'game:draw');
  if (end) {
    console.log(
      `${end.name} at ${(end.tick / ticksPerMinute).toFixed(1)} min: winner=${end.data.winner} ${end.data.reason ?? ''}`
    );
    break;
  }
}

for (const { tick, name, data } of events) {
  if (name === 'game:playerEliminated' || name === 'research:complete') {
    console.log(
      `  ${(tick / ticksPerMinute).toFixed(1)} ${name} ${data.playerId} ${data.upgradeId ?? ''}`
    );
  }
}
for (const playerId of game.getPlayerIds()) {
  const count = new Map<string, number>();
  for (const type of ['Unit', 'Building'] as const) {
    for (const entity of game.world.getEntitiesWith(type, 'Selectable')) {
      if (entity.get<Selectable>('Selectable')!.playerId !== playerId) continue;
      const id = entity.get<Unit>('Unit')?.unitId ?? entity.get<Building>('Building')!.buildingId;
      count.set(id, (count.get(id) ?? 0) + 1);
    }
  }
  console.log(playerId, [...count].map(([id, n]) => `${n} ${id}`).join(', '));
}
console.log('checksum', game.computeChecksum().value.toString(16));
process.exit(0);
