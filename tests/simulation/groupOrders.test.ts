import { describe, expect, it } from 'vitest';
import { Resource } from '@/engine/components/Resource';
import { Selectable } from '@/engine/components/Selectable';
import { Transform } from '@/engine/components/Transform';
import { Unit } from '@/engine/components/Unit';
import type { Entity } from '@/engine/ecs/Entity';
import { createHeadlessMatch, createSandbox, humanSlots, runTicks } from './headlessMatch';

const at = (entity: Entity): Transform => entity.get<Transform>('Transform')!;
const unitOf = (entity: Entity): Unit => entity.get<Unit>('Unit')!;

/** The smallest gap between two of them, as a share of the room they need. */
function getClosest(units: readonly Entity[]): number {
  let closest = Infinity;
  units.forEach((a, i) => {
    for (const b of units.slice(i + 1)) {
      const needed = unitOf(a).collisionRadius + unitOf(b).collisionRadius;
      closest = Math.min(closest, at(a).distanceTo(at(b)) / needed);
    }
  });
  return closest;
}

describe('a group that is sent somewhere', () => {
  it.each([
    ['fabricator', 12],
    ['trooper', 24],
    ['devastator', 8],
    ['valkyrie', 8],
    ['halo', 4],
  ] as const)('%s: %i of them stand next to each other', async (id, count) => {
    const { spawnUnit, order, seconds, arena } = await createSandbox();
    const units = Array.from({ length: count }, (_, i) =>
      spawnUnit(id, 'player1', -11 + (i % 6) * 1.6, Math.floor(i / 6) * 1.6 - 3)
    );
    const target = { x: arena.x + 9, y: arena.y };
    const entityIds = units.map((unit) => unit.id);
    order('player1', { type: 'MOVE', entityIds, targetPosition: target });
    seconds(16);

    expect(getClosest(units)).toBeGreaterThan(0.85);
    expect(units.map((unit) => unitOf(unit).state)).toEqual(units.map(() => 'idle'));
    const x = units.reduce((sum, unit) => sum + at(unit).x, 0) / count;
    const y = units.reduce((sum, unit) => sum + at(unit).y, 0) / count;
    expect(Math.hypot(x - target.x, y - target.y)).toBeLessThan(
      1 + unitOf(units[0]).collisionRadius
    );
  });

  it('comes apart when it starts on a single spot', async () => {
    const { spawnUnit, seconds } = await createSandbox();
    const units = Array.from({ length: 6 }, () => spawnUnit('trooper', 'player1'));
    seconds(4);
    expect(getClosest(units)).toBeGreaterThan(0.85);
  });
});

describe('workers', () => {
  it('spread over the minerals, and make room for each other there', async () => {
    const { game } = await createHeadlessMatch({
      map: 'tidefall',
      slots: humanSlots(2),
      victoryConditions: false,
    });
    const workers = game.world
      .getEntitiesWith('Unit', 'Selectable')
      .filter((entity) => entity.get<Selectable>('Selectable')!.playerId === 'player1');
    const entityIds = workers.map(({ id }) => id);
    const minerals = game.world
      .getEntitiesWith('Resource', 'Transform')
      .filter((entity) => entity.get<Resource>('Resource')!.resourceType === 'minerals')
      .sort((a, b) => at(a).distanceTo(at(workers[0])) - at(b).distanceTo(at(workers[0])));
    const send = (command: object): void =>
      game.processCommand({
        tick: game.getCurrentTick(),
        playerId: 'player1',
        entityIds,
        ...command,
      } as never);

    send({ type: 'MOVE', targetPosition: { x: at(workers[0]).x + 14, y: at(workers[0]).y + 10 } });
    runTicks(game, 160);
    expect(getClosest(workers)).toBeGreaterThan(0.85);

    send({ type: 'GATHER', targetEntityId: minerals[0].id });
    expect(new Set(workers.map((worker) => unitOf(worker).gatherTargetId)).size).toBeGreaterThan(6);
    runTicks(game, 200);
    const miners = workers.filter((worker) => unitOf(worker).isMining);
    expect(miners.length).toBeGreaterThan(4);
  });
});
