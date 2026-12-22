import { describe, expect, it } from 'vitest';
import { getAllMaps, mapDataToJson } from '@/data/maps';
import { VOIDSTRIKE_EDITOR_CONFIG as config } from '@/editor/configs/voidstrike';
import { createBlankMap, parseMapFile, resizeMap, toEditorMap, toGameMap } from '@/editor/mapData';
import { getResources, moveObject, placeObject, setObjectProperty } from '@/editor/objects';

// The battle arena has no bases, and cannot be opened in the editor
const maps = getAllMaps().filter(({ isSpecialMode }) => !isSpecialMode);
const getType = (id: string) => config.objectTypes.find((type) => type.id === id)!;

describe('opening and saving maps', () => {
  it.each(maps.map((map) => [map.name, map] as const))(
    'keeps everything about %s',
    (_name, map) => {
      const result = toGameMap(toEditorMap(map));
      expect(result.terrain).toBe(map.terrain);
      expect(result.watchTowers).toEqual(map.watchTowers);
      expect(result.decorations).toEqual(map.decorations ?? []);
      expect(result.spawns.map(({ x, y, playerSlot }) => ({ x, y, playerSlot }))).toEqual(
        map.spawns.map(({ x, y, playerSlot }) => ({ x, y, playerSlot }))
      );
      expect(result.expansions.map(({ minerals, plasma }) => ({ minerals, plasma }))).toEqual(
        map.expansions.map(({ minerals, plasma }) => ({ minerals, plasma }))
      );
    }
  );

  it('reads its own exports', () => {
    const [map] = maps;
    const parsed = parseMapFile(JSON.parse(JSON.stringify(mapDataToJson(map))));
    expect(parsed.name).toBe(map.name);
    expect(parsed.objects.length).toBeGreaterThan(0);
  });

  it('reads files from the first version of the editor', () => {
    const cell = { elevation: 60, feature: 'none', walkable: true };
    const parsed = parseMapFile({
      id: 'old',
      name: 'Old',
      width: 2,
      height: 1,
      biomeId: 'desert',
      objects: [],
      terrain: [[{ ...cell, isRamp: true }, { ...cell, walkable: false }]],
    });
    expect(parsed.terrain[0].map(({ terrain }) => terrain)).toEqual(['ramp', 'unwalkable']);
  });

  it.each([[null], [{}], [[1, 2]], [{ terrain: [], objects: [] }]])('rejects %j', (file) => {
    expect(() => parseMapFile(file)).toThrow('not a VOIDSTRIKE map');
  });

  it('keeps objects on the map when it shrinks', () => {
    const map = placeObject(createBlankMap(), getType('natural'), { x: 120, y: 20 }, 'none');
    expect(resizeMap(map, 100, 100).objects).toHaveLength(0);
    expect(resizeMap(map, 200, 100).terrain[99]).toHaveLength(200);
  });
});

describe('placing objects', () => {
  it('numbers mirrored bases and gives each its own resources', () => {
    const map = placeObject(createBlankMap(), getType('main_base'), { x: 30, y: 30 }, 'rotate');
    const { spawns, expansions, maxPlayers } = toGameMap(map);
    expect(spawns.map(({ playerSlot, x, y }) => [playerSlot, x, y])).toEqual([
      [1, 30, 30],
      [2, 98, 98],
    ]);
    expect(maxPlayers).toBe(2);
    expect(expansions.every(({ minerals, plasma }) => minerals.length === 8 && plasma.length === 2)).toBe(
      true
    );
    // Behind the bases, away from the middle of the map
    expect(expansions[0].minerals.every(({ x, y }) => x + y < 60)).toBe(true);
    expect(expansions[1].minerals.every(({ x, y }) => x + y > 196)).toBe(true);
  });

  it('moves resources along with their base', () => {
    const map = placeObject(createBlankMap(), getType('gold'), { x: 40, y: 40 }, 'none');
    const [before] = map.objects;
    const [after] = moveObject(map, before.id, 50, 35).objects;
    getResources(before).minerals.forEach(({ x, y }, i) => {
      expect(getResources(after).minerals[i]).toMatchObject({ x: x + 10, y: y - 5 });
    });
  });

  it('swaps players when one takes the place of another', () => {
    const map = placeObject(createBlankMap(), getType('main_base'), { x: 30, y: 30 }, 'x');
    const [first, second] = setObjectProperty(map, map.objects[0].id, 'playerSlot', 2).objects;
    expect(first.properties?.playerSlot).toBe(2);
    expect(second.properties?.playerSlot).toBe(1);
  });
});
