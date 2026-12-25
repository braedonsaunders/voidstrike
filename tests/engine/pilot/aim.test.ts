import { describe, expect, it } from 'vitest';
import type { IEntity, IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { aim, slideAlong, type AimResult } from '@/engine/pilot/aim';

type Parts = Record<string, unknown>;

function create(id: number, parts: Parts): IEntity {
  return {
    id,
    get: <T>(name: string) => parts[name] as T | undefined,
    has: (name: string) => name in parts,
    isDestroyed: () => false,
  };
}

const soldier = (id: number, x: number, y: number, playerId = 'enemy'): IEntity =>
  create(id, {
    Transform: { x, y },
    Unit: { unitId: 'trooper', isFlying: false, state: 'idle' },
    Health: { current: 50, max: 50 },
    Selectable: { playerId },
  });
const house = (id: number, x: number, y: number, playerId = 'enemy'): IEntity =>
  create(id, {
    Transform: { x, y },
    Building: { buildingId: 'infantry_bay', width: 2, height: 2 },
    Health: { current: 400, max: 400 },
    Selectable: { playerId },
  });

function createWorld(entities: IEntity[]): IWorldProvider {
  return {
    getEntitiesWith: (...types: string[]) =>
      entities.filter((entity) => types.every((type) => entity.has(type))),
    getEntity: (id: number) => entities.find((entity) => entity.id === id) ?? null,
  } as unknown as IWorldProvider;
}

const FLAT = (): number => 0;
const EYES = { x: 0, y: 1.2, z: 0 };

function look(
  entities: IEntity[],
  to: { x: number; y: number; z: number },
  more: { meleeReach?: number; getHeightAt?: (x: number, y: number) => number } = {}
): AimResult {
  const length = Math.hypot(to.x, to.y, to.z);
  const direction = { x: to.x / length, y: to.y / length, z: to.z / length };
  return aim(createWorld(entities), EYES, direction, more.getHeightAt ?? FLAT, {
    ownId: 1,
    isHostile: (entity) => entity.get<{ playerId: string }>('Selectable')?.playerId === 'enemy',
    isHidden: () => false,
    meleeReach: more.meleeReach ?? null,
  });
}

describe('what is in the crosshairs', () => {
  it('is the first enemy in the way', () => {
    const { entity, distance } = look([soldier(2, 10, 0), soldier(3, 20, 0)], {
      x: 1,
      y: -0.04,
      z: 0,
    });
    expect(entity?.id).toBe(2);
    expect(distance).toBeCloseTo(10, 0);
  });

  it('is an enemy behind a friend, since nobody hits their own', () => {
    const ahead = { x: 1, y: -0.04, z: 0 };
    const friend = soldier(2, 5, 0, 'me');
    expect(look([friend, soldier(3, 12, 0)], ahead).entity?.id).toBe(3);
    // But alone, one can still tell who that is
    expect(look([friend], ahead).entity?.id).toBe(2);
  });

  it('is nobody behind a building or a hill', () => {
    const enemy = soldier(3, 12, 0);
    const ahead = { x: 1, y: -0.04, z: 0 };
    expect(look([house(2, 6, 0, 'me'), enemy], ahead).entity?.id).toBe(2);
    const hill = (x: number): number => (x > 4 && x < 8 ? 5 : 0);
    const { entity, ground } = look([enemy], ahead, { getHeightAt: hill });
    expect(entity).toBeNull();
    expect(ground.x).toBeCloseTo(4, 0);
  });

  it('is an enemy at the foot of the cliff that somebody stands on', () => {
    const cliff = (x: number): number => (x < 1.5 ? 0 : -3);
    const down = { x: 5, y: -3.6, z: 0 };
    expect(look([soldier(2, 5, 0)], down, { getHeightAt: cliff }).entity?.id).toBe(2);
  });

  it('forgives a hand that shakes, but not one that points elsewhere', () => {
    const enemy = soldier(2, 15, 0);
    const width = 0.55;
    expect(look([enemy], { x: 15, y: -0.6, z: width + 0.2 }).entity?.id).toBe(2);
    expect(look([enemy], { x: 15, y: -0.6, z: 3 }).entity).toBeNull();
  });

  it('is whoever stands in front of somebody with blades', () => {
    const enemy = soldier(2, 1.4, 0.5);
    expect(look([enemy], { x: 1, y: 0.4, z: 0 }).entity).toBeNull();
    expect(look([enemy], { x: 1, y: 0.4, z: 0 }, { meleeReach: 1.6 }).entity?.id).toBe(2);
    expect(look([enemy], { x: -1, y: 0, z: 0 }, { meleeReach: 1.6 }).entity).toBeNull();
  });

  it('is a place on the ground if there is nobody', () => {
    const { ground, entity } = look([], { x: 1, y: -0.2, z: 0 });
    expect(entity).toBeNull();
    expect(ground.x).toBeCloseTo(6, 1);
  });
});

describe('walking into things', () => {
  it('slides along a building instead of getting stuck', () => {
    const world = createWorld([house(2, 3, 0)]);
    const step = { x: 0.2, y: 0.2 };
    slideAlong(world, FLAT, 0.4, 1.55, 0, step);
    expect(step).toEqual({ x: 0, y: 0.2 });
  });

  it('stops at a cliff, and lets somebody out who is inside of something', () => {
    const world = createWorld([house(2, 3, 0)]);
    const cliff = { x: 0.2, y: 0 };
    slideAlong(world, (x) => (x > 0.3 ? 4 : 0), 0.4, 0, 0, cliff);
    expect(cliff.x).toBe(0);
    const out = { x: -0.2, y: 0 };
    slideAlong(world, FLAT, 0.4, 2.2, 0, out);
    expect(out.x).toBe(-0.2);
  });
});
