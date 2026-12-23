import { describe, expect, it, vi } from 'vitest';
import { findDockNear, getAheadOfDock, getDock, isSea } from '@/data/maps/coast';
import { Building } from '@/engine/components/Building';
import { Health } from '@/engine/components/Health';
import { Selectable } from '@/engine/components/Selectable';
import { Transform } from '@/engine/components/Transform';
import { Unit } from '@/engine/components/Unit';
import { aiSlots, createHeadlessMatch, createSandbox, humanSlots, runTicks } from './headlessMatch';

const MAP = 'tidefall';

// Half a minute of a match takes a while on a busy computer
vi.setConfig({ testTimeout: 60_000 });
/** Of a dock, in meters. */
const SIZE = 6;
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

  it.each(['kraken', 'lancer'])('%s goes from the land into the sea and back', async (id) => {
    const { game, arena, spawnUnit, order, seconds } = await createSandbox(MAP);
    const beach = { x: 80, y: 70 };
    const swimmer = spawnUnit(id, 'player1', beach.x - arena.x, beach.y - arena.y);
    const at = swimmer.get<Transform>('Transform')!;
    for (const targetPosition of [{ x: 95, y: 105 }, HERE, beach]) {
      order('player1', { type: 'MOVE', entityIds: [swimmer.id], targetPosition });
      seconds(14);
      expect(Math.hypot(at.x - targetPosition.x, at.y - targetPosition.y)).toBeLessThan(2);
      expect(isSea(game.getTerrainGrid()!, at.x, at.y)).toBe(targetPosition !== beach);
    }
  });

  it('fetch soldiers from the beach', async () => {
    const { arena, spawnUnit, order, seconds } = await createSandbox(MAP);
    const kraken = spawnUnit('kraken', 'player1', HERE.x - arena.x, HERE.y + 6 - arena.y);
    const squad = [0, 1].map((i) =>
      spawnUnit('trooper', 'player1', 78 + i - arena.x, 72 - arena.y)
    );
    order('player1', {
      type: 'LOAD',
      entityIds: squad.map(({ id }) => id),
      transportId: kraken.id,
    });
    seconds(20);
    expect(kraken.get<Unit>('Unit')!.loadedUnits).toHaveLength(2);
  });

  it('are shot at from the beach, but not chased out to sea', async () => {
    const { arena, spawnUnit, order, seconds } = await createSandbox(MAP);
    const at = (x: number, y: number) => [x - arena.x, y - arena.y] as const;
    const life = (entity: ReturnType<typeof spawnUnit>) => entity.get<Health>('Health')!.current;
    // Close to the shore, in sight of whoever walks along it
    const near = spawnUnit('mariner', 'player2', ...at(86.5, 82));
    const far = spawnUnit('mariner', 'player2', ...at(94, 100));
    const [before, untouched] = [life(near), life(far)];
    const squad = ['trooper', 'ripper'].map((id) => spawnUnit(id, 'player1', ...at(72, 72)));
    order('player1', {
      type: 'ATTACK_MOVE',
      entityIds: squad.map(({ id }) => id),
      targetPosition: { x: 100, y: 72 },
    });
    seconds(12);
    expect(life(near)).toBeLessThan(before);
    seconds(14);
    expect(life(far)).toBe(untouched);
    for (const soldier of squad) {
      expect(soldier.get<Transform>('Transform')!.x).toBeGreaterThan(94);
    }
  });

  it('leave soldiers on the beach that are sent after them', async () => {
    const { game, arena, spawnUnit, order, seconds } = await createSandbox(MAP);
    const soldier = spawnUnit('trooper', 'player1', 80 - arena.x, 66 - arena.y);
    const at = soldier.get<Transform>('Transform')!;
    order('player1', {
      type: 'MOVE',
      entityIds: [soldier.id],
      targetPosition: { x: 95, y: 105 },
    });
    seconds(12);
    expect(at.y).toBeGreaterThan(78);
    expect(isSea(game.getTerrainGrid()!, at.x, at.y)).toBe(false);
  });
});

describe('docks', () => {
  it('stand in the water with their back to the beach', async () => {
    const { game, map } = await createSandbox(MAP);
    const terrain = game.getTerrainGrid()!;
    const fits = (site: 'ground' | 'coast' | 'sea', x: number, y: number): boolean =>
      game.isValidBuildingPlacement(x, y, SIZE, SIZE, undefined, true, site);

    // Every player has room for several at home
    for (const { x, y } of map.spawns) {
      let count = 0;
      for (let dy = -60; dy <= 60; dy += SIZE) {
        for (let dx = -60; dx <= 60; dx += SIZE) {
          if (findDockNear(terrain, { x: x + dx, y: y + dy, width: SIZE, height: SIZE }, 3))
            count++;
        }
      }
      expect(count).toBeGreaterThanOrEqual(4);
    }

    const shore = findDockNear(terrain, { x: 78, y: 80, width: SIZE, height: SIZE }, 12)!;
    const { rotation } = getDock(terrain, { ...shore, width: SIZE, height: SIZE })!;
    for (let ahead = 0; ahead < 9; ahead++) {
      const { x, y } = getAheadOfDock({ ...shore, rotation }, ahead);
      expect(isSea(terrain, x, y)).toBe(true);
    }

    // Close to the main base, far from any water
    expect(fits('ground', 48, 46)).toBe(true);
    expect(fits('coast', 48, 46)).toBe(false);
    // Out at sea
    expect(fits('coast', HERE.x + 20, HERE.y + 20)).toBe(false);
    expect(fits('sea', HERE.x, HERE.y)).toBe(true);
    expect(fits('ground', HERE.x, HERE.y)).toBe(false);
  });

  it('are built from the shore, and their ships sail out of the front', async () => {
    const { game, arena, spawnUnit, spawnBuilding, order, seconds } = await createSandbox(MAP);
    const terrain = game.getTerrainGrid()!;
    const all = (kind: 'Building' | 'Unit', id: string) =>
      game.world
        .getEntitiesWith(kind, 'Transform')
        .filter((entity) =>
          kind === 'Building'
            ? entity.get<Building>('Building')!.buildingId === id
            : entity.get<Unit>('Unit')!.unitId === id
        );
    spawnBuilding('forge', 'player1');
    spawnBuilding('supply_cache', 'player1', 8, 0);
    for (const near of [
      { x: 78, y: 80 },
      { x: 60, y: 96 },
      { x: 96, y: 66 },
    ]) {
      const spot = findDockNear(terrain, { ...near, width: SIZE, height: SIZE }, 14)!;
      const built = all('Building', 'drydock').length;
      const worker = spawnUnit(
        'fabricator',
        'player1',
        spot.x - 14 - arena.x,
        spot.y - 14 - arena.y
      );
      order('player1', {
        type: 'BUILD',
        entityIds: [worker.id],
        buildingType: 'drydock',
        targetPosition: spot,
      });
      seconds(60);
      const dock = all('Building', 'drydock')[built];
      expect(dock?.get<Building>('Building')!.state).toBe('complete');
      const place = dock.get<Transform>('Transform')!;

      const afloat = all('Unit', 'stingray').length;
      order('player1', { type: 'TRAIN', entityIds: [dock.id], unitType: 'stingray' });
      for (let i = 0; i < 100 && all('Unit', 'stingray').length === afloat; i++) seconds(0.25);
      const ship = all('Unit', 'stingray')[afloat].get<Transform>('Transform')!;
      const from = Math.hypot(ship.x - place.x, ship.y - place.y);
      expect(from).toBeLessThan(4);
      let [lastX, lastY] = [ship.x, ship.y];
      for (let i = 0; i < 160; i++) {
        seconds(0.05);
        // It sails, it does not jump
        expect(Math.hypot(ship.x - lastX, ship.y - lastY)).toBeLessThan(0.6);
        [lastX, lastY] = [ship.x, ship.y];
        expect(isSea(terrain, ship.x, ship.y)).toBe(true);
      }
      const rally = getAheadOfDock(place, SIZE / 2 + 6);
      expect(Math.hypot(ship.x - rally.x, ship.y - rally.y)).toBeLessThan(2);
    }
  }, 60_000);
});

describe('the computer', () => {
  it.each([
    ['dominion', 'drydock'],
    ['synthesis', 'tidegate'],
    ['swarm', 'spawnreef'],
  ])(
    'builds a dock for the %s and puts ships to sea',
    async (faction, dock) => {
      const { game } = await createHeadlessMatch({
        map: MAP,
        // One who does nothing, so that there is peace to build
        slots: [{ ...aiSlots(1, 'hard')[0], faction }, humanSlots(2)[1]],
        victoryConditions: false,
        startingResources: { minerals: 4000, plasma: 3000 },
      });
      const terrain = game.getTerrainGrid()!;
      runTicks(game, 20 * 60 * 10);
      const docks = game.world
        .getEntitiesWith('Building', 'Selectable', 'Transform')
        .filter((entity) => entity.get<Building>('Building')!.buildingId === dock);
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
    },
    60_000
  );
});
