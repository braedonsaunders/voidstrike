import { describe, expect, it } from 'vitest';
import type { MapBlueprint } from '@/data/maps/core/ElevationMap';
import { findMapProblems } from '@/data/maps/validation';
import { buildMap, type MapGenerationSettings } from '@/editor/services/LLMMapGenerator';

const settings: MapGenerationSettings = {
  playerCount: 2,
  mapSize: 'small',
  biome: 'grassland',
  theme: '',
  includeWater: false,
  includeForests: false,
  islandMap: false,
  borderStyle: 'rocks',
};

describe('maps from a language model', () => {
  it('are playable even when the model forgot the ramps', async () => {
    const blueprint: MapBlueprint = {
      meta: { id: 'sloppy', name: 'Sloppy', players: 2 },
      canvas: { width: 128, height: 128, biome: 'grassland' },
      paint: [
        { cmd: 'fill', elevation: 60 },
        { cmd: 'plateau', x: 28, y: 28, radius: 20, elevation: 220 },
        { cmd: 'plateau', x: 100, y: 100, radius: 20, elevation: 220 },
        { cmd: 'border', thickness: 8 },
      ],
      bases: [
        { x: 28, y: 28, type: 'main', playerSlot: 1, mineralDirection: 'up_left' },
        { x: 100, y: 100, type: 'main', playerSlot: 2, mineralDirection: 'down_right' },
        { x: 64, y: 30, type: 'natural', mineralDirection: 'up' },
        { x: 64, y: 98, type: 'natural', mineralDirection: 'down' },
      ],
      watchTowers: [{ x: 64, y: 64, vision: 20 }],
    } as MapBlueprint;

    const map = await buildMap(blueprint, settings);
    const problems = await findMapProblems(map);
    expect(problems.filter(({ severity }) => severity === 'error')).toEqual([]);
    expect(map.spawns).toHaveLength(2);
  });
});
