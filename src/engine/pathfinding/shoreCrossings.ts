/** Where units that can swim and walk get from one to the other. */

import type { MapCell } from '@/data/maps';
import { deterministicDistance as distance } from '@/utils/DeterministicMath';

interface Point {
  x: number;
  y: number;
}

/** A place on the water and the one on the beach next to it. */
export interface ShoreCrossing {
  water: Point;
  ground: Point;
}

/** As elevation. Higher shores are cliffs. */
const HIGHEST_BANK = 45;
/** Units keep away from the edge on both sides, which leaves a gap this wide at most. */
const WIDEST_GAP = 5;
/** Crossings closer to each other than this do not help anybody. */
const SPACING = 4;
const DIRECTIONS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

export function findShoreCrossings(
  terrain: readonly (readonly MapCell[])[],
  isWalkable: (x: number, y: number, surface: 'ground' | 'water') => boolean
): ShoreCrossing[] {
  const crossings: ShoreCrossing[] = [];
  const taken = new Set<string>();
  for (let row = 1; row < terrain.length; row++) {
    for (let column = 1; column < terrain[row].length; column++) {
      if (terrain[row][column].feature !== 'water_deep') continue;
      const patch = `${Math.floor(column / SPACING)},${Math.floor(row / SPACING)}`;
      if (taken.has(patch)) continue;
      const water = { x: column + 0.5, y: row + 0.5 };
      const ground = findBeach(terrain, water, isWalkable);
      if (!ground || !isWalkable(water.x, water.y, 'water')) continue;
      taken.add(patch);
      crossings.push({ water, ground });
    }
  }
  return crossings;
}

function findBeach(
  terrain: readonly (readonly MapCell[])[],
  { x, y }: Point,
  isWalkable: (x: number, y: number, surface: 'ground' | 'water') => boolean
): Point | null {
  const cellAt = (cx: number, cy: number): MapCell | undefined =>
    terrain[Math.floor(cy)]?.[Math.floor(cx)];
  const surface = cellAt(x, y)!.elevation;
  for (const [dx, dy] of DIRECTIONS) {
    for (let step = 1; step <= WIDEST_GAP; step++) {
      const spot = { x: x + dx * step, y: y + dy * step };
      const cell = cellAt(spot.x, spot.y);
      if (!cell || cell.elevation - surface > HIGHEST_BANK) break;
      if (cell.feature !== 'water_deep' && isWalkable(spot.x, spot.y, 'ground')) return spot;
    }
  }
  return null;
}

/** How many of the most promising crossings are looked at. */
const CANDIDATES = 6;

/** The crossings that promise the shortest way between two places. */
export function getBestCrossings(
  crossings: readonly ShoreCrossing[],
  start: Point,
  end: Point,
  from: 'ground' | 'water'
): ShoreCrossing[] {
  const to = from === 'water' ? 'ground' : 'water';
  return crossings
    .map((crossing, index) => {
      const { [from]: near, [to]: far } = crossing;
      const length =
        distance(start.x, start.y, near.x, near.y) + distance(far.x, far.y, end.x, end.y);
      return { crossing, length, index };
    })
    .sort((a, b) => a.length - b.length || a.index - b.index)
    .slice(0, CANDIDATES)
    .map(({ crossing }) => crossing);
}
