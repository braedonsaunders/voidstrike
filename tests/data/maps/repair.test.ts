import { describe, expect, it } from 'vitest';
import { getAllMaps, type MapCell, type MapData } from '@/data/maps';
import { repairMap } from '@/data/maps/repair';
import { findMapProblems } from '@/data/maps/validation';
import { createBaseResources, DIR } from '@/data/maps/MapTypes';

const SIZE = 96;

/** Two bases on level ground, with room to put something between them. */
function createMap(getCell: (x: number, y: number) => Partial<MapCell>): MapData {
  const bases = [
    { x: 24, y: 48, direction: DIR.LEFT },
    { x: 72, y: 48, direction: DIR.RIGHT },
  ];
  return {
    id: 'test',
    name: 'Test',
    author: '',
    description: '',
    width: SIZE,
    height: SIZE,
    biome: 'grassland',
    playerCount: 2,
    maxPlayers: 2,
    isRanked: false,
    terrain: Array.from({ length: SIZE }, (_, y) =>
      Array.from({ length: SIZE }, (_, x) => ({
        terrain: 'ground',
        elevation: 140,
        feature: 'none',
        textureId: 0,
        ...getCell(x, y),
      }))
    ),
    spawns: bases.map(({ x, y }, i) => ({ x, y, playerSlot: i + 1, rotation: 0 })),
    expansions: bases.map(({ x, y, direction }, i) => ({
      name: `Main P${i + 1}`,
      x,
      y,
      ...createBaseResources(x, y, direction),
      isMain: true,
    })),
    watchTowers: [],
    ramps: [],
    decorations: [],
  };
}

describe('repairMap', () => {
  it('leaves a playable map alone', async () => {
    const map = createMap(() => ({}));
    const { map: repaired, changes } = await repairMap(map);
    expect(changes).toEqual([]);
    expect(repaired.terrain).toEqual(map.terrain);
  });

  it.each([
    ['a cliff', (x: number) => (x >= 48 ? { elevation: 240 } : {})],
    [
      'a chasm',
      (x: number) =>
        x > 44 && x < 52 ? ({ terrain: 'unwalkable', feature: 'void' } as const) : {},
    ],
  ])('opens a path across %s', async (_name, getCell) => {
    const map = createMap(getCell);
    const errors = (await findMapProblems(map)).filter(({ severity }) => severity === 'error');
    expect(errors.length).toBeGreaterThan(0);

    const { map: repaired, changes } = await repairMap(map);
    expect(changes).toEqual(['Opened 1 path between bases']);
    expect(await findMapProblems(repaired)).toEqual([]);
  });

  it('levels a base built on a slope', async () => {
    const map = createMap((x) => (x < 40 ? { terrain: 'ramp', elevation: 60 + x * 2 } : {}));
    const { map: repaired } = await repairMap(map);
    expect(await findMapProblems(repaired)).toEqual([]);
  });

  it('finds nothing to do on the maps that come with the game', async () => {
    for (const map of getAllMaps().filter(({ isSpecialMode }) => !isSpecialMode)) {
      expect((await repairMap(map)).changes, map.name).toEqual([]);
    }
    // Every map in one test, which busy machines need a while for
  }, 30_000);
});
