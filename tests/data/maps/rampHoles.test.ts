import { describe, expect, it } from 'vitest';
import { getAllMaps } from '@/data/maps/json';
import type { MapCell } from '@/data/maps/MapTypes';
import { fillRampHoles } from '@/data/maps/serialization/deserialize';

const cell = (terrain: MapCell['terrain'], elevation: number): MapCell => ({
  terrain,
  elevation,
  feature: 'none',
  textureId: 0,
});

describe('ramps', () => {
  it('fills single cells that were left out of a ramp', () => {
    const terrain = [
      [cell('ramp', 200), cell('ramp', 190), cell('ramp', 180)],
      [cell('ramp', 190), cell('ground', 220), cell('ramp', 170)],
      [cell('ramp', 180), cell('ramp', 170), cell('ramp', 160)],
    ];
    fillRampHoles(terrain);
    expect(terrain[1][1]).toMatchObject({ terrain: 'ramp', elevation: 180 });
  });

  it('leaves the ground beside a ramp alone', () => {
    const terrain = [
      [cell('ramp', 200), cell('ground', 220)],
      [cell('ramp', 190), cell('ground', 220)],
    ];
    fillRampHoles(terrain);
    expect(terrain[0][1]).toMatchObject({ terrain: 'ground', elevation: 220 });
  });

  it('have no cells sticking out on any built-in map', () => {
    for (const { name, terrain } of getAllMaps()) {
      terrain.forEach((row, y) =>
        row.forEach((here, x) => {
          const around = [row[x - 1], row[x + 1], terrain[y - 1]?.[x], terrain[y + 1]?.[x]];
          if (!around.every((neighbor) => neighbor?.terrain === 'ramp')) return;
          const highest = Math.max(...around.map(({ elevation }) => elevation));
          const lowest = Math.min(...around.map(({ elevation }) => elevation));
          expect(here.terrain, `${name} at ${x}, ${y}`).toBe('ramp');
          expect(here.elevation, `${name} at ${x}, ${y}`).toBeLessThanOrEqual(highest);
          expect(here.elevation, `${name} at ${x}, ${y}`).toBeGreaterThanOrEqual(lowest);
        })
      );
    }
  });
});
