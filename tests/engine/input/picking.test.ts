import { describe, expect, it } from 'vitest';
import { pickEntity } from '@/engine/input/picking';
import type { IEntity, IWorldProvider } from '@/engine/ecs/IWorldProvider';

/** Ten pixels per meter, seen from straight above. */
const VIEW = {
  toScreen: (x: number, y: number) => ({ x: x * 10, y: y * 10 }),
  heightAt: () => 0,
};

function entity(id: number, x: number, y: number, components: Record<string, object>): IEntity {
  const all: Record<string, object> = {
    Transform: { x, y },
    Health: { isDead: () => false },
    Selectable: { playerId: 'player1', visualHeight: 0 },
    ...components,
  };
  return { id, get: (name: string) => all[name], has: (name: string) => name in all } as never;
}

const world = (...entities: IEntity[]): IWorldProvider =>
  ({ getEntitiesWith: () => entities }) as never;

const hq = entity(1, 50, 50, { Building: { buildingId: 'headquarters', width: 5, height: 5 } });
const trooper = entity(2, 51, 51, { Unit: { unitId: 'trooper' } });
const minerals = entity(3, 60, 50, { Resource: {} });

/** From above and in front, like in the game. */
const TILTED = {
  toScreen: (x: number, y: number, height: number) => ({ x: x * 40, y: y * 30 - height * 45 }),
  heightAt: () => 0,
};

describe('pickEntity', () => {
  it('takes the gate where its roof shows between two walls', () => {
    const part = (id: number, y: number, buildingId: string) =>
      entity(id, 10, y, { Building: { buildingId, width: 1, height: 1 } });
    const row = world(
      part(1, 9, 'wall_segment'),
      part(2, 10, 'wall_gate'),
      part(3, 11, 'wall_segment')
    );
    const roof = TILTED.toScreen(10, 9.8, 2.6);
    expect(pickEntity(row, roof.x, roof.y, TILTED)?.id).toBe(2);
  });

  it('takes a building in the air where it is drawn', () => {
    const forge = entity(1, 10, 10, {
      Building: { buildingId: 'forge', width: 3, height: 3 },
      Selectable: { playerId: 'player1', visualHeight: 4.5 },
    });
    const at = (height: number) => TILTED.toScreen(10, 10, height);
    expect(pickEntity(world(forge), at(5).x, at(5).y, TILTED)?.id).toBe(1);
    expect(pickEntity(world(forge), at(0).x, at(0).y, TILTED)).toBeNull();
  });

  it('prefers a unit to the building behind it', () => {
    expect(pickEntity(world(hq, trooper), 510, 510, VIEW)?.id).toBe(2);
    expect(pickEntity(world(trooper, hq), 480, 480, VIEW)?.id).toBe(1);
  });

  it('finds nothing on open ground', () => {
    expect(pickEntity(world(hq, trooper, minerals), 300, 300, VIEW)).toBeNull();
  });

  it('takes the closest of several units', () => {
    const other = entity(4, 52, 51, { Unit: { unitId: 'trooper' } });
    expect(pickEntity(world(trooper, other), 519, 510, VIEW)?.id).toBe(4);
  });

  it('skips the dead and whatever the caller does not want', () => {
    const corpse = entity(5, 51, 51, {
      Unit: { unitId: 'trooper' },
      Health: { isDead: () => true },
    });
    expect(pickEntity(world(corpse), 510, 510, VIEW)).toBeNull();
    expect(pickEntity(world(trooper), 510, 510, VIEW, () => false)).toBeNull();
    expect(pickEntity(world(minerals), 600, 500, VIEW)?.id).toBe(3);
  });
});
