import { expect, it } from 'vitest';
import { Health } from '@/engine/components/Health';
import { Transform } from '@/engine/components/Transform';
import { createSandbox } from './headlessMatch';

it.each([
  ['halo', 'hivelord'],
  ['halo', 'dreadnought'],
  ['dreadnought', 'hivelord'],
  ['empyrean', 'dreadnought'],
])('a fight between %s and %s in the air is fought to the end', async (a, b) => {
  const { spawnUnit, order, seconds } = await createSandbox();
  const ships = [spawnUnit(a, 'player1', -9), spawnUnit(b, 'player2', 9)];
  const spots = ships.map((ship) => {
    const { x, y } = ship.get<Transform>('Transform')!;
    return { x, y };
  });
  ships.forEach((ship, i) => {
    const targetPosition = spots[1 - i];
    order(`player${i + 1}`, { type: 'ATTACK_MOVE', entityIds: [ship.id], targetPosition });
  });
  seconds(50);
  // They used to fly past each other, and to forget about the enemy when they arrived
  const alive = ships.filter((ship) => (ship.get<Health>('Health')?.current ?? 0) > 0);
  expect(alive.length).toBeLessThan(2);
});

it('capital ships still shoot at what they pass on a move order', async () => {
  const { game, spawnUnit, order, seconds, arena } = await createSandbox();
  const ship = spawnUnit('dreadnought', 'player1', -12);
  spawnUnit('hivelord', 'player2', 0);
  let shots = 0;
  game.eventBus.on('combat:attack', (attack: { attackerEntityId?: number }) => {
    if (attack.attackerEntityId === ship.id) shots++;
  });
  const targetPosition = { x: arena.x + 14, y: arena.y };
  order('player1', { type: 'MOVE', entityIds: [ship.id], targetPosition });
  seconds(12);
  expect(shots).toBeGreaterThan(2);
  expect(ship.get<Transform>('Transform')!.x).toBeGreaterThan(arena.x + 8);
});
