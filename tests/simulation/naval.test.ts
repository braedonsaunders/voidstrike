import { describe, expect, it } from 'vitest';
import { findLaunchPoint, isSea } from '@/data/maps/coast';
import { Building } from '@/engine/components/Building';
import { Selectable } from '@/engine/components/Selectable';
import { Transform } from '@/engine/components/Transform';
import { Unit } from '@/engine/components/Unit';
import { aiSlots, createHeadlessMatch, createSandbox, runTicks } from './headlessMatch';

const MAP = 'tidefall';
/** Off the coast of the first player, and off the coast of the second. */
const HERE = { x: 88, y: 96 };
const THERE = { x: 186, y: 88 };

describe('ships', () => {
  it('sail across the sea, but not onto the land', async () => {
    const { game, arena, spawnUnit, order, seconds } = await createSandbox(MAP);
    const terrain = game.getTerrainGrid()!;
    const ship = spawnUnit('stingray', 'player1', HERE.x - arena.x, HERE.y - arena.y);
    const at = ship.get<Transform>('Transform')!;
    const sailTo = (targetPosition: { x: number; y: number }, time: number): void => {
      order('player1', { type: 'MOVE', entityIds: [ship.id], targetPosition });
      for (let i = 0; i < time; i++) {
        seconds(1);
        expect(isSea(terrain, at.x, at.y)).toBe(true);
      }
    };
    sailTo(THERE, 25);
    expect(Math.hypot(at.x - THERE.x, at.y - THERE.y)).toBeLessThan(2);
    // The island in the middle
    sailTo({ x: 140, y: 140 }, 20);
  });
});

describe('docks', () => {
  it('only fit on the coast, and platforms only into the sea', async () => {
    const { game } = await createSandbox(MAP);
    const terrain = game.getTerrainGrid()!;
    const fits = (site: 'ground' | 'coast' | 'sea', x: number, y: number): boolean =>
      game.isValidBuildingPlacement(x, y, 4, 4, undefined, true, site);
    let shore: { x: number; y: number } | null = null;
    for (let i = 60; i < 100 && !shore; i++) if (fits('coast', i, i)) shore = { x: i, y: i };
    expect(shore).not.toBeNull();
    const launch = findLaunchPoint(terrain, { ...shore!, width: 4, height: 4 })!;
    expect(isSea(terrain, launch.x, launch.y)).toBe(true);

    // Close to the main base, far from any water
    expect(fits('ground', 48, 46)).toBe(true);
    expect(fits('coast', 48, 46)).toBe(false);
    expect(fits('sea', shore!.x, shore!.y)).toBe(false);
    expect(fits('sea', HERE.x, HERE.y)).toBe(true);
    expect(fits('ground', HERE.x, HERE.y)).toBe(false);
  });
});

describe('the computer', () => {
  it('builds a dock on the shore and puts ships to sea', async () => {
    const { game } = await createHeadlessMatch({
      map: MAP,
      slots: aiSlots(2, 'hard'),
      victoryConditions: false,
      startingResources: { minerals: 4000, plasma: 3000 },
    });
    const terrain = game.getTerrainGrid()!;
    runTicks(game, 20 * 60 * 7);
    const docks = game.world
      .getEntitiesWith('Building', 'Selectable', 'Transform')
      .filter((entity) => entity.get<Building>('Building')!.buildingId === 'drydock');
    expect(docks.length).toBeGreaterThan(0);
    const ships = game.world
      .getEntitiesWith('Unit', 'Selectable', 'Transform')
      .filter((entity) => entity.get<Unit>('Unit')!.isNaval);
    expect(ships.length).toBeGreaterThan(0);
    for (const ship of ships) {
      const { x, y } = ship.get<Transform>('Transform')!;
      expect(isSea(terrain, x, y)).toBe(true);
      expect(ship.get<Selectable>('Selectable')!.playerId).toMatch(/^player/);
    }
  }, 60_000);
});
