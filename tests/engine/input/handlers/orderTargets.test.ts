import { afterEach, describe, expect, it } from 'vitest';
import { findOrderTarget } from '@/engine/input/handlers/orderTargets';
import { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import type { RenderState } from '@/engine/workers/types';
import type { RTSCamera } from '@/rendering/Camera';

const ME = 'player1';
const PATCH = { id: 50, resourceType: 'minerals', x: 10, y: 10, z: 0, amount: 1500 };

/** Ten pixels per meter, seen from straight above. */
const camera = {
  getTerrainHeightFunction: () => () => 0,
  worldToScreen: (x: number, y: number) => ({ x: x * 10, y: y * 10 }),
} as unknown as RTSCamera;

const unit = (id: number, unitId: string, x: number, y: number, more = {}): object => ({
  id,
  unitId,
  playerId: ME,
  state: 'idle',
  x,
  y,
  z: 0,
  health: 40,
  maxHealth: 40,
  shield: 0,
  maxShield: 0,
  isMining: false,
  gatherTargetId: null,
  ...more,
});

const building = (id: number, buildingId: string, x: number, y: number, more = {}): object => ({
  ...unit(id, '', x, y),
  buildingId,
  state: 'complete',
  buildProgress: 1,
  isFlying: false,
  isLowered: false,
  currentAddon: null,
  health: 400,
  maxHealth: 400,
  ...more,
});

/** Goes through what the screen really reads, because that is where minerals were missing. */
function click(
  units: object[],
  x: number,
  y: number,
  selected: number[],
  buildings: object[] = []
): number | undefined {
  RenderStateWorldAdapter.resetInstance();
  const world = RenderStateWorldAdapter.getInstance();
  world.updateFromRenderState({
    tick: 1,
    units,
    buildings,
    resources: [PATCH],
    projectiles: [],
  } as unknown as RenderState);
  return findOrderTarget(world, { x: x * 10, y: y * 10 }, camera, selected, ME)?.id;
}

describe('findOrderTarget', () => {
  afterEach(() => RenderStateWorldAdapter.resetInstance());

  it('finds minerals', () => {
    expect(click([unit(1, 'fabricator', 30, 30)], 10, 10, [1])).toBe(PATCH.id);
  });

  it('is not distracted by own units in front of them', () => {
    const workers = [unit(1, 'fabricator', 10.2, 10), unit(2, 'fabricator', 9.8, 10)];
    expect(click(workers, 10, 10, [1])).toBe(PATCH.id);
    expect(click(workers, 10, 10, [1, 2])).toBe(PATCH.id);
  });

  it('takes a click on somebody who is mining for the minerals', () => {
    const miner = unit(2, 'fabricator', 12, 11.5, { state: 'gathering', gatherTargetId: PATCH.id });
    expect(click([unit(1, 'fabricator', 30, 30), miner], 12, 11.5, [1])).toBe(PATCH.id);
  });

  it('still finds enemies, transports to board and what needs repair', () => {
    const me = unit(1, 'fabricator', 30, 30);
    const enemy = unit(2, 'trooper', 20, 20, { playerId: 'player2' });
    expect(click([me, enemy], 20, 20, [1])).toBe(2);
    expect(click([me, unit(3, 'lifter', 20, 20, { isFlying: true })], 20, 20, [1])).toBe(3);
    expect(click([me, unit(4, 'devastator', 20, 20, { health: 9 })], 20, 20, [1])).toBe(4);
    expect(click([me, unit(5, 'devastator', 20, 20)], 20, 20, [1])).toBeUndefined();
  });

  it('looks past own buildings that nobody can do anything for', () => {
    const me = unit(1, 'fabricator', 30, 30);
    const base = building(9, 'headquarters', 11, 11);
    expect(click([me], 10, 10, [1], [base])).toBe(PATCH.id);
    // Also for the place where new workers go
    expect(click([me], 10, 10, [9], [base])).toBe(PATCH.id);
    const damaged = building(9, 'headquarters', 11, 11, { health: 100 });
    expect(click([me], 11, 11, [1], [damaged])).toBe(9);
    const plan = building(8, 'supply_cache', 20, 20, { state: 'paused' });
    expect(click([me], 20, 20, [1], [plan])).toBe(8);
    const garrison = building(7, 'garrison', 20, 20);
    expect(click([unit(2, 'trooper', 30, 30)], 20, 20, [2], [garrison])).toBe(7);
    expect(click([me], 20, 20, [1], [garrison])).toBeUndefined();
  });
});
