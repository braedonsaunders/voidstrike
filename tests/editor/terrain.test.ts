import { describe, expect, it } from 'vitest';
import { MAX_RAMP_ELEVATION_PER_CELL } from '@/data/pathfinding.config';
import { createBlankMap } from '@/editor/mapData';
import {
  applyUpdates,
  connectedArea,
  disc,
  ellipse,
  mirrorPoint,
  paint,
  polygon,
  raise,
  ramp,
  rectangle,
  snapLine,
  strokePath,
  withSymmetry,
} from '@/editor/tools/terrain';

const map = createBlankMap(64, 64);
const at = (x: number, y: number) => ({ x, y });

describe('shapes', () => {
  it('starts at a single cell', () => {
    expect(disc(at(5, 5), 0)).toEqual([at(5, 5)]);
    expect(rectangle(at(3, 4), at(3, 4))).toEqual([at(3, 4)]);
    expect(ellipse(at(3, 4), at(3, 4))).toEqual([at(3, 4)]);
  });

  it('leaves no gaps in a fast stroke', () => {
    const cells = new Set(strokePath(at(2, 2), at(40, 21), 1).map(({ x, y }) => `${x},${y}`));
    for (let x = 2; x <= 40; x++) expect(cells.has(`${x},${Math.round(2 + (x - 2) / 2)}`)).toBe(true);
  });

  it('fills polygons', () => {
    const cells = polygon([at(0, 0), at(10, 0), at(10, 10), at(0, 10)]);
    expect(cells).toHaveLength(11 * 11);
  });

  it('snaps to straight and diagonal lines', () => {
    expect(snapLine(at(10, 10), at(30, 13), 'orthogonal')).toEqual(at(30, 10));
    expect(snapLine(at(10, 10), at(30, 28), '45deg')).toEqual(at(29, 29));
  });
});

describe('painting', () => {
  it('blocks deep water and clears it again', () => {
    const wet = applyUpdates(map, paint(map, disc(at(30, 30), 3), { feature: 'water_deep' }));
    expect(wet.terrain[30][30]).toMatchObject({ terrain: 'unwalkable', elevation: 140 });
    const dry = applyUpdates(wet, paint(wet, disc(at(30, 30), 3), { feature: 'none', elevation: 60 }));
    expect(dry.terrain[30][30]).toMatchObject({ terrain: 'ground', feature: 'none', elevation: 60 });
  });

  it('shares the rows it did not touch, and never changes the original', () => {
    const edited = applyUpdates(map, paint(map, [at(9, 9)], { feature: 'mud' }));
    expect(edited.terrain[9]).not.toBe(map.terrain[9]);
    expect(edited.terrain[10]).toBe(map.terrain[10]);
    expect(map.terrain[9][9].feature).toBe('none');
  });

  it('keeps ramps walkable under a road', () => {
    const high = applyUpdates(map, paint(map, rectangle(at(30, 10), at(50, 50)), { feature: 'none', elevation: 220 }));
    const ramped = applyUpdates(high, ramp(high, at(25, 30), at(33, 30), 6));
    const paved = applyUpdates(ramped, paint(ramped, disc(at(29, 30), 1), { feature: 'road' }));
    expect(paved.terrain[30][29]).toMatchObject({ terrain: 'ramp', feature: 'road' });
  });

  it('never makes a ramp too steep to climb', () => {
    const high = applyUpdates(map, paint(map, rectangle(at(30, 10), at(50, 50)), { feature: 'none', elevation: 255 }));
    const cells = ramp(high, at(29, 30), at(30, 30), 4).filter(({ y }) => y === 30);
    for (let i = 1; i < cells.length; i++) {
      const step = Math.abs(cells[i].cell.elevation! - cells[i - 1].cell.elevation!);
      expect(step).toBeLessThanOrEqual(MAX_RAMP_ELEVATION_PER_CELL);
    }
  });

  it('keeps heights in range', () => {
    let hill = map;
    for (let i = 0; i < 50; i++) hill = applyUpdates(hill, raise(hill, at(30, 30), 4, 20));
    expect(hill.terrain[30][30].elevation).toBe(255);
  });

  it('fills only what is connected', () => {
    // The cliff around a new map separates it from nothing else
    expect(connectedArea(map, at(30, 30))).toHaveLength(52 * 52);
  });
});

describe('symmetry', () => {
  it.each([
    ['x', 1],
    ['rotate', 1],
    ['both', 3],
    ['radial4', 3],
    ['radial8', 7],
  ] as const)('%s adds %i copies', (mode, count) => {
    const copies = mirrorPoint(at(10, 20), mode, 64, 64).map(({ x, y }) => `${x},${y}`);
    expect(new Set(copies).size).toBe(count);
  });

  it('mirrors cells onto cells', () => {
    const updates = withSymmetry(map, paint(map, [at(0, 0)], { feature: 'mud' }), 'rotate');
    expect(updates.map(({ x, y }) => at(x, y))).toEqual([at(63, 63), at(0, 0)]);
  });
});
