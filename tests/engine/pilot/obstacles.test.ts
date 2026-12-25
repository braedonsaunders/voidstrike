import { describe, expect, it } from 'vitest';
import type { MapCell, MapDecoration } from '@/data/maps/MapTypes';
import { Obstacles } from '@/pilot/Obstacles';

/** Land up to x = 20, and deep water from there on. */
const terrain = Array.from({ length: 40 }, () =>
  Array.from({ length: 40 }, (_, x) => ({ feature: x < 20 ? 'none' : 'water_deep' }) as MapCell)
);
const decorations: MapDecoration[] = [{ type: 'rocks_large', x: 10, y: 10, scale: 1 }];
const obstacles = new Obstacles({ terrain, decorations }, () => 0);

function go(domain: 'ground' | 'water' | 'air', x: number, y: number, dx: number, dy: number) {
  const at = { x, y };
  for (let i = 0; i < 100; i++) {
    const step = { x: dx, y: dy };
    obstacles.slideAround(at.x, at.y, step, domain);
    at.x += step.x;
    at.y += step.y;
    if (domain === 'ground') expect(Math.hypot(at.x - 10, at.y - 10)).toBeGreaterThan(2.4);
  }
  return at;
}

describe('what a steered unit runs into before the simulation says so', () => {
  it('leads around rocks, and lets aircraft pass', () => {
    const around = go('ground', 5, 9, 0.1, 0);
    expect(around.x).toBeGreaterThan(12);
    expect(around.y).toBeLessThan(8);
    expect(go('air', 5, 9, 0.1, 0).y).toBe(9);
  });

  it('tells how far a camera can get from a rock, and that it sees over it from above', () => {
    const back = { x: -1, y: 0, z: 0 };
    expect(obstacles.getClearance({ x: 14, y: 1, z: 10 }, back, 9)).toBeCloseTo(2);
    expect(obstacles.getClearance({ x: 14, y: 6, z: 10 }, back, 9)).toBe(9);
    expect(obstacles.getClearance({ x: 6, y: 1, z: 10 }, back, 9)).toBe(9);
  });

  it('keeps tanks on land and ships in the water, but lets them go along the shore', () => {
    expect(go('ground', 15, 20, 0.1, 0.05)).toMatchObject({ y: expect.closeTo(25) });
    expect(go('ground', 15, 20, 0.1, 0.05).x).toBeLessThan(19.6);
    expect(go('water', 25, 20, -0.1, 0).x).toBeGreaterThan(20.4);
  });
});
