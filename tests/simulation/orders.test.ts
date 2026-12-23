import { beforeEach, describe, expect, it } from 'vitest';
import type { Building } from '@/engine/components/Building';
import type { Health } from '@/engine/components/Health';
import type { Selectable } from '@/engine/components/Selectable';
import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { Entity } from '@/engine/ecs/Entity';
import { createSandbox, type Sandbox } from './headlessMatch';

const ME = 'player1';
const ENEMY = 'player2';

let box: Sandbox;
beforeEach(async () => {
  box = await createSandbox();
});

const at = (entity: Entity): Transform => entity.get<Transform>('Transform')!;
const minerals = (playerId: string): number => box.game.statePort.getMinerals(playerId);
const own = (playerId: string, component: string): Entity[] =>
  [...box.game.world.getEntitiesWith(component, 'Selectable')].filter(
    (entity) => entity.get<Selectable>('Selectable')!.playerId === playerId
  );

describe('moving', () => {
  it('goes around a building instead of through it', () => {
    const { x, y } = box.arena;
    box.spawnBuilding('headquarters', ME);
    const walker = box.spawnUnit('trooper', ME, -8, 0);
    box.order(ME, { type: 'MOVE', entityIds: [walker.id], targetPosition: { x: x + 8, y } });

    for (let i = 0; i < 200; i++) {
      box.seconds(0.05);
      const isInside = Math.abs(at(walker).x - x) < 2.4 && Math.abs(at(walker).y - y) < 2.4;
      expect(isInside).toBe(false);
    }
    expect(Math.hypot(at(walker).x - (x + 8), at(walker).y - y)).toBeLessThan(1.5);
  });

  it('obeys queued orders one after the other', () => {
    const { x, y } = box.arena;
    const walker = box.spawnUnit('trooper', ME);
    const go = (dx: number, queue: boolean) =>
      box.order(ME, {
        type: 'MOVE',
        entityIds: [walker.id],
        targetPosition: { x: x + dx, y },
        queue,
      });
    go(6, false);
    go(-6, true);
    let furthest = -Infinity;
    for (let i = 0; i < 160; i++) {
      box.seconds(0.05);
      furthest = Math.max(furthest, at(walker).x);
    }
    expect(furthest).toBeGreaterThan(x + 4.5);
    expect(at(walker).x).toBeLessThan(x - 4.5);
  });

  it('ignores orders for units of somebody else', () => {
    const walker = box.spawnUnit('trooper', ENEMY);
    const before = at(walker).x;
    box.order(ME, {
      type: 'MOVE',
      entityIds: [walker.id],
      targetPosition: { x: before + 10, y: at(walker).y },
    });
    box.seconds(2);
    expect(Math.abs(at(walker).x - before)).toBeLessThan(0.5);
  });
});

describe('orders one after the other', () => {
  it.each(['MOVE', 'ATTACK_MOVE'] as const)(
    '%s starts even with nothing to do before',
    async (type) => {
      const yard = await createSandbox();
      const soldier = yard.spawnUnit('trooper', 'player1');
      yard.seconds(1);
      const at = soldier.get<Transform>('Transform')!;
      const places = [6, 12].map((x) => ({ x: yard.arena.x + x, y: yard.arena.y }));
      for (const targetPosition of places) {
        yard.order('player1', { type, entityIds: [soldier.id], targetPosition, queue: true });
      }
      yard.seconds(2);
      expect(at.x).toBeGreaterThan(yard.arena.x + 3);
      yard.seconds(4);
      expect(Math.abs(at.x - places[1].x)).toBeLessThan(1.5);
    }
  );

  it('a patrol after a walk goes back and forth', async () => {
    const yard = await createSandbox();
    const soldier = yard.spawnUnit('trooper', 'player1');
    const at = soldier.get<Transform>('Transform')!;
    const to = (x: number) => ({ x: yard.arena.x + x, y: yard.arena.y });
    const entityIds = [soldier.id];
    yard.order('player1', { type: 'MOVE', entityIds, targetPosition: to(4) });
    yard.order('player1', { type: 'PATROL', entityIds, targetPosition: to(12), queue: true });
    const seen: number[] = [];
    for (let i = 0; i < 24; i++) {
      yard.seconds(0.5);
      seen.push(at.x - yard.arena.x);
    }
    const far = seen.findIndex((x) => x > 10.5);
    expect(far).toBeGreaterThan(0);
    expect(seen.slice(far).some((x) => x < 6)).toBe(true);
  });
});

describe('economy', () => {
  it('gives the money back when the builder is sent elsewhere before it got there', () => {
    const { x, y } = box.arena;
    const worker = box.spawnUnit('fabricator', ME, -12, 0);
    const before = minerals(ME);
    box.game.eventBus.emit('building:place', {
      buildingType: 'supply_cache',
      position: { x: x + 8, y },
      playerId: ME,
      workerIds: [worker.id],
    });
    box.seconds(0.5);
    const isPlan = (entity: Entity): boolean =>
      entity.get<Building>('Building')!.state === 'waiting_for_worker';
    expect(own(ME, 'Building').filter(isPlan)).toHaveLength(1);
    expect(minerals(ME)).toBeLessThan(before);

    // Too far away for anybody to take over
    box.order(ME, {
      type: 'MOVE',
      entityIds: [worker.id],
      targetPosition: { x: x - 14, y },
    });
    box.seconds(8);
    expect(own(ME, 'Building').filter(isPlan)).toHaveLength(0);
    expect(minerals(ME)).toBeGreaterThanOrEqual(before);
  });

  it('charges whoever trains the unit', () => {
    const [mine, theirs] = [minerals(ME), minerals(ENEMY)];
    const bay = box.spawnBuilding('infantry_bay', ENEMY);
    box.spawnBuilding('supply_cache', ENEMY, 8, 0);
    box.order(ENEMY, { type: 'TRAIN', entityIds: [bay.id], unitType: 'trooper' });
    box.seconds(40);
    expect(minerals(ME)).toBe(mine);
    expect(minerals(ENEMY)).toBeLessThan(theirs);
    const trained = own(ENEMY, 'Unit').filter(
      (entity) => entity.get<Unit>('Unit')!.unitId === 'trooper'
    );
    expect(trained).toHaveLength(1);
  });

  it('gives the money back when training is called off', () => {
    const before = minerals(ME);
    const bay = box.spawnBuilding('infantry_bay', ME);
    box.order(ME, { type: 'TRAIN', entityIds: [bay.id], unitType: 'trooper' });
    expect(minerals(ME)).toBeLessThan(before);
    box.order(ME, {
      type: 'CANCEL_PRODUCTION',
      entityIds: [bay.id],
      buildingId: bay.id,
      queueIndex: 0,
    });
    expect(minerals(ME)).toBe(before);
  });

  it('a worker puts up a building and is free again', () => {
    const { x, y } = box.arena;
    const before = minerals(ME);
    const worker = box.spawnUnit('fabricator', ME, 6, 0);
    box.order(ME, {
      type: 'BUILD',
      entityIds: [worker.id],
      buildingType: 'supply_cache',
      targetPosition: { x, y },
    });
    box.seconds(45);
    const caches = own(ME, 'Building').filter(
      (entity) => entity.get<Building>('Building')!.buildingId === 'supply_cache'
    );
    expect(caches).toHaveLength(1);
    expect(caches[0].get<Building>('Building')!.state).toBe('complete');
    expect(minerals(ME)).toBeLessThan(before);
    expect(worker.get<Unit>('Unit')!.state).toBe('idle');
  });
});

describe('changing plans', () => {
  it('takes a worker who only helps out to a building of their own', async () => {
    const site = await createSandbox();
    site.game.statePort.addResources(1000, 0, 'player1');
    const [builder, helper] = [0, 1].map((y) => site.spawnUnit('fabricator', 'player1', 0, y));
    const build = (worker: Entity, x: number): void =>
      site.order('player1', {
        type: 'BUILD',
        entityIds: [worker.id],
        buildingType: 'supply_cache',
        targetPosition: { x: site.arena.x + x, y: site.arena.y },
      });
    build(builder, 3);
    site.seconds(2);
    // Somebody who has nothing to do takes over what was left behind
    site.order('player1', {
      type: 'MOVE',
      entityIds: [builder.id],
      targetPosition: { x: site.arena.x + 14, y: site.arena.y },
    });
    site.seconds(3);
    expect(helper.get<Unit>('Unit')!.isHelperWorker).toBe(true);
    build(helper, -4);
    site.seconds(4);
    const [first, second] = [builder, helper].map(
      (worker) => worker.get<Unit>('Unit')!.constructingBuildingId
    );
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
  });

  it('gives most of the price of a building back, however little of it stands', async () => {
    const site = await createSandbox();
    const minerals = (): number => site.game.statePort.getMinerals('player1');
    const [worker] = [site.spawnUnit('fabricator', 'player1')];
    site.game.statePort.addResources(1000, 0, 'player1');
    const before = minerals();
    const { x, y } = site.arena;
    site.order('player1', {
      type: 'BUILD',
      entityIds: [worker.id],
      buildingType: 'supply_cache',
      targetPosition: { x: x + 3, y },
    });
    site.seconds(3);
    const cache = site.game.world
      .getEntitiesWith('Building')
      .find((e) => e.get<Building>('Building')!.buildingId === 'supply_cache')!;
    expect(cache.get<Building>('Building')!.state).toBe('constructing');
    expect(minerals()).toBe(before - 100);
    site.order('player1', { type: 'DEMOLISH', entityIds: [cache.id] });
    site.seconds(0.5);
    expect(minerals()).toBe(before - 25);
  });
});

describe('fighting', () => {
  it('goes on until somebody has won, whatever the distance they stop at', async () => {
    // Just out of range, and in range of where they were a moment ago
    for (const distance of [9.1, 9.3, 9.6, 9.9]) {
      const duel = await createSandbox();
      const one = duel.spawnUnit('trooper', 'player1', 0);
      const other = duel.spawnUnit('trooper', 'player2', 8.5);
      duel.order('player1', { type: 'ATTACK', entityIds: [one.id], targetEntityId: other.id });
      duel.seconds(2);
      const [here, there] = [one, other].map((unit) => unit.get<Transform>('Transform')!);
      there.x = here.x + distance;
      duel.seconds(30);
      expect([one, other].filter((unit) => !unit.isDestroyed()).length).toBeLessThan(2);
    }
  });

  it('attack-moving troops find and kill an enemy', () => {
    const { x, y } = box.arena;
    const squad = [0, 1, 2, 3].map((i) => box.spawnUnit('trooper', ME, -14, i * 1.5));
    const victim = box.spawnUnit('fabricator', ENEMY, 4, 0);
    box.order(ME, {
      type: 'ATTACK_MOVE',
      entityIds: squad.map(({ id }) => id),
      targetPosition: { x: x + 10, y },
    });
    box.seconds(20);
    expect(victim.isDestroyed() || victim.get<Health>('Health')!.isDead()).toBe(true);
  });

  it('shells do not hurt your own side', () => {
    const tank = box.spawnUnit('devastator', ME, -5, 0);
    const friend = box.spawnUnit('breacher', ME, 1.5, 1);
    const target = box.spawnBuilding('supply_cache', ENEMY, 3, 0);
    box.order(ME, { type: 'ATTACK', entityIds: [tank.id], targetEntityId: target.id });
    box.seconds(6);
    expect(target.isDestroyed() || target.get<Health>('Health')!.current < 400).toBe(true);
    const health = friend.get<Health>('Health')!;
    expect(health.current).toBe(health.max);
  });
});
