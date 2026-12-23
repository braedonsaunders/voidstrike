import { beforeAll, describe, expect, it } from 'vitest';
import type { Building } from '@/engine/components/Building';
import type { Health } from '@/engine/components/Health';
import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { Wall } from '@/engine/components/Wall';
import { createSandbox, type Sandbox } from './headlessMatch';

function line(sandbox: Sandbox, from: number, to: number, dy = 0) {
  return Array.from({ length: to - from + 1 }, (_, i) => ({
    x: Math.round(sandbox.arena.x) + from + i,
    y: Math.round(sandbox.arena.y) + dy,
  }));
}

function walls(sandbox: Sandbox) {
  return [...sandbox.game.world.getEntitiesWith('Wall', 'Building')];
}

describe('walls', () => {
  let sandbox: Sandbox;
  beforeAll(async () => {
    sandbox = await createSandbox();
  });

  it('a couple of workers finish a whole line on their own', () => {
    const builders = [-2, 2].map((dx) => sandbox.spawnUnit('fabricator', 'player1', dx, 5));
    const bystander = sandbox.spawnUnit('fabricator', 'player1', 0, 6);
    sandbox.order('player1', {
      type: 'BUILD_WALL',
      entityIds: builders.map(({ id }) => id),
      buildingType: 'wall_segment',
      wallSegments: line(sandbox, -6, 6),
    });
    sandbox.seconds(1);
    expect(walls(sandbox)).toHaveLength(13);
    expect(bystander.get<Unit>('Unit')!.state).toBe('idle');

    sandbox.seconds(60);
    const states = walls(sandbox).map((wall) => wall.get<Building>('Building')!.state);
    expect(states).toEqual(Array(13).fill('complete'));
    for (const builder of builders) expect(builder.get<Unit>('Unit')!.state).toBe('idle');
  });

  it('a gate lets its owner through and nobody else', async () => {
    const yard = await createSandbox();
    const x = Math.round(yard.arena.x);
    const y = Math.round(yard.arena.y);
    // A closed yard with a gate at the bottom
    for (let i = -5; i <= 5; i++) {
      for (const [dx, dy] of [
        [i, -5],
        [i, 5],
        [-5, i],
        [5, i],
      ]) {
        const isCornerTwice = Math.abs(dx) === 5 && Math.abs(dy) === 5 && Math.abs(i) !== 5;
        if (isCornerTwice) continue;
        yard.spawnBuilding(dx === 0 && dy === 5 ? 'wall_gate' : 'wall_segment', 'player1', dx, dy);
      }
    }
    const resident = yard.spawnUnit('trooper', 'player1', 0, 0);
    const intruder = yard.spawnUnit('fabricator', 'player2', 0, 12);
    resident.get<Unit>('Unit')!.canAttackGround = false;
    yard.seconds(1);

    yard.order('player2', {
      type: 'MOVE',
      entityIds: [intruder.id],
      targetPosition: { x, y },
    });
    yard.seconds(10);
    const caller = intruder.get<Transform>('Transform')!;
    expect(Math.max(Math.abs(caller.x - x), Math.abs(caller.y - y))).toBeGreaterThan(5);

    yard.order('player1', {
      type: 'MOVE',
      entityIds: [resident.id],
      targetPosition: { x: x + 9, y: y - 3 },
    });
    yard.seconds(12);
    const outside = resident.get<Transform>('Transform')!;
    expect(outside.x).toBeGreaterThan(x + 7);

    yard.seconds(5);
    const gate = walls(yard).find((wall) => wall.get<Wall>('Wall')!.isGate)!;
    expect(gate.get<Wall>('Wall')!.isPassable()).toBe(false);
  });

  it('keeps those inside who are locked in', async () => {
    const jail = await createSandbox();
    for (let x = -4; x <= 4; x++) {
      for (let y = -4; y <= 4; y++) {
        if (Math.max(Math.abs(x), Math.abs(y)) < 4) continue;
        jail.spawnBuilding(x === -4 && y === 0 ? 'wall_gate' : 'wall_segment', 'player1', x, y);
      }
    }
    const inmate = jail.spawnUnit('trooper', 'player1');
    const gate = walls(jail).find((wall) => wall.get<Wall>('Wall')!.isGate)!;
    jail.order('player1', { type: 'GATE_LOCK', entityIds: [gate.id] });
    const { x, y } = jail.arena;
    jail.order('player1', {
      type: 'MOVE',
      entityIds: [inmate.id],
      targetPosition: { x: x - 9, y },
    });
    jail.seconds(12);
    const at = inmate.get<Transform>('Transform')!;
    expect(Math.max(Math.abs(at.x - x), Math.abs(at.y - y))).toBeLessThan(4);
  });

  it('a shield generator absorbs damage and recovers', async () => {
    const range = await createSandbox();
    const wall = range.spawnBuilding('wall_segment', 'player1');
    range.game.statePort.addResearch('player1', 'wall_shielded', [], 0);
    range.order('player1', {
      type: 'WALL_UPGRADE',
      entityIds: [wall.id],
      upgradeType: 'shielded',
    });
    range.seconds(10);
    const health = wall.get<Health>('Health')!;
    expect(health.shield).toBe(200);
    health.applyDamageRaw(150, range.game.getGameTime());
    expect(health.current).toBe(health.max);
    range.seconds(20);
    expect(health.shield).toBeGreaterThan(100);
  });
});
