import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { getMapById } from '@/data/maps';
import { getSimulationTerrain } from '@/data/maps/simulationMap';
import { RecastNavigation } from '@/engine/pathfinding/RecastNavigation';

function maxLateralDeviation(path: Array<{ x: number; y: number }>, expectedY: number): number {
  return path.reduce((maxDeviation, point) => {
    return Math.max(maxDeviation, Math.abs(point.y - expectedY));
  }, 0);
}

describe('Recast dynamic obstacle elevation', () => {
  beforeAll(async () => {
    await RecastNavigation.initWasm();
  });

  afterEach(() => {
    RecastNavigation.resetInstance();
  });

  it('reroutes around elevated building obstacles on crystal caverns', async () => {
    const map = getMapById('crystal_caverns');
    expect(map).toBeDefined();

    const recast = RecastNavigation.getInstance();
    await recast.loadTerrain(getSimulationTerrain(map!));

    const start = { x: 39, y: 39 };
    const end = { x: 59, y: 39 };

    const directPath = recast.findPath(start.x, start.y, end.x, end.y);
    expect(directPath.found).toBe(true);

    recast.addObstacle(1, 43, 39, 5, 5);

    const reroutedPath = recast.findPath(start.x, start.y, end.x, end.y);
    expect(reroutedPath.found).toBe(true);
    expect(reroutedPath.path.length).toBeGreaterThan(directPath.path.length);
    expect(maxLateralDeviation(reroutedPath.path, end.y)).toBeGreaterThan(
      maxLateralDeviation(directPath.path, end.y) + 1
    );
  });
});
