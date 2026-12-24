import { beforeEach, describe, expect, it } from 'vitest';
import { Ability } from '@/engine/components/Ability';
import { Building } from '@/engine/components/Building';
import { Health } from '@/engine/components/Health';
import type { BuildingRenderState, UnitRenderState } from '@/engine/workers/types';
import { createSandbox, type Sandbox } from './headlessMatch';

const ME = 'player1';

let box: Sandbox;
beforeEach(async () => {
  box = await createSandbox();
});

/** What the screen gets to know. */
const seen = <T extends { id: number }>(kind: 'Unit' | 'Building', id: number): T => {
  const collect: () => T[] = Reflect.get(box.game, `collect${kind}RenderState`);
  return collect.call(box.game).find((state) => state.id === id)!;
};

describe('players can see what an order has done', () => {
  it('a drone takes a moment to come down, and the time it has left is shown', () => {
    const station = box.spawnBuilding('orbital_station', ME);
    station.get<Ability>('Ability')!.energy = 200;
    const before = new Set(box.game.world.getEntitiesWith('Unit').map(({ id }) => id));
    const drones = () => box.game.world.getEntitiesWith('Unit').filter(({ id }) => !before.has(id));
    const effects: string[] = [];
    box.game.eventBus.on('ability:effect', ({ type }: { type: string }) => effects.push(type));
    box.order(ME, {
      type: 'ABILITY',
      entityIds: [station.id],
      abilityId: 'mule',
      targetPosition: { x: box.arena.x + 8, y: box.arena.y },
    });
    box.seconds(0.4);
    expect(effects).toEqual(['mule_drop_launch']);
    expect(drones()).toHaveLength(0);
    box.seconds(1);
    expect(effects).toContain('mule_drop');
    expect(drones()).toHaveLength(1);
    const { timeLeft } = seen<UnitRenderState>('Unit', drones()[0].id);
    expect(timeLeft).toBeGreaterThan(0.9);
    expect(timeLeft).toBeLessThan(1);

    let isGone = false;
    box.game.eventBus.on('unit:expired', () => (isGone = true));
    box.seconds(66);
    expect(isGone).toBe(true);
    expect(drones()).toHaveLength(0);
  });

  it('stimmed soldiers and crews are part of what is drawn', () => {
    const trooper = box.spawnUnit('trooper', ME, -4);
    expect(seen<UnitRenderState>('Unit', trooper.id).buffs).toBeUndefined();
    const garrison = box.spawnBuilding('garrison', ME);
    expect(seen<BuildingRenderState>('Building', garrison.id).passengerCount).toBeUndefined();
    box.order(ME, { type: 'LOAD_BUNKER', entityIds: [trooper.id], bunkerId: garrison.id });
    box.seconds(4);
    expect(garrison.get<Building>('Building')!.garrisonedUnits).toHaveLength(1);
    expect(seen<BuildingRenderState>('Building', garrison.id).passengerCount).toBe(1);
  });

  it('whoever repairs shows where', () => {
    const worker = box.spawnUnit('fabricator', ME, -4);
    const cache = box.spawnBuilding('supply_cache', ME);
    cache.get<Health>('Health')!.current = 100;
    box.order(ME, { type: 'REPAIR', entityIds: [worker.id], targetEntityId: cache.id });
    box.seconds(3);
    expect(seen<UnitRenderState>('Unit', worker.id).repairTargetId).toBe(cache.id);
  });
});
