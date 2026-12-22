import { describe, expect, it } from 'vitest';
import { getAllMaps } from '@/data/maps';
import { mapDataToJson } from '@/data/maps/serialization/serialize';
import { jsonToMapData } from '@/data/maps/serialization/deserialize';
import { findMapProblems } from '@/data/maps/validation';

const maps = getAllMaps().filter(({ isSpecialMode }) => !isSpecialMode);

describe('built-in maps', () => {
  it.each(maps.map((map) => [map.name, map] as const))('%s is playable', async (_name, map) => {
    expect(await findMapProblems(map)).toEqual([]);
  });

  it.each(maps.map((map) => [map.name, map] as const))(
    '%s survives being saved and loaded',
    (_name, map) => {
      const json = mapDataToJson(map);
      expect(mapDataToJson(jsonToMapData(JSON.parse(JSON.stringify(json))))).toEqual(json);
    }
  );
});
