import { describe, expect, it } from 'vitest';
import { getEdgeDistances } from '@/rendering/edgeDistances';
import { findReachableCells } from '@/rendering/reachableCells';

describe('getEdgeDistances', () => {
  it('grows towards the middle of an area and is 0 outside', () => {
    const distances = getEdgeDistances(6, 6, (x, y) => x >= 1 && x < 5 && y >= 1 && y < 5);
    const at = (x: number, y: number): number => distances[y * 7 + x];
    expect(at(0, 0)).toBe(0);
    expect(at(1, 3)).toBe(0);
    expect(at(2, 3)).toBe(1);
    expect(at(3, 3)).toBe(2);
  });

  it('does not count the border of the map as an edge', () => {
    const distances = getEdgeDistances(5, 2, (x) => x < 4);
    expect(distances[0]).toBe(4);
  });
});

describe('findReachableCells', () => {
  it('marks the largest connected area', () => {
    const walkable = Uint8Array.from([1, 1, 0, 1, 1, 1, 0, 0, 1, 0, 0, 1]);
    expect([...findReachableCells(walkable, 4)]).toEqual([1, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0]);
  });

  it('connects cells that only touch at a corner', () => {
    expect([...findReachableCells(Uint8Array.from([1, 0, 0, 1]), 2)]).toEqual([1, 0, 0, 1]);
  });

  it('copes with a map without walkable ground', () => {
    expect([...findReachableCells(new Uint8Array(4), 2)]).toEqual([0, 0, 0, 0]);
  });
});
