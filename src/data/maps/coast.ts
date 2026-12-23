/**
 * Where the sea is, for buildings and units that need it. The simulation and the screen
 * both ask this, from the same terrain.
 */

import type { MapCell } from './MapTypes';

type Terrain = readonly (readonly Pick<MapCell, 'feature'>[])[];

/** What a building stands on. */
export type BuildingSite = 'ground' | 'coast' | 'sea';

export function getBuildingSite(building: {
  requiresWaterAdjacent?: boolean;
  requiresDeepWater?: boolean;
}): BuildingSite {
  if (building.requiresDeepWater) return 'sea';
  return building.requiresWaterAdjacent ? 'coast' : 'ground';
}

/** In square meters. Smaller waters are ponds, in which a ship would be stuck. */
const SMALLEST_SEA = 600;
/** How far from a dock the water may begin, in meters. */
const LAUNCH_REACH = 3;

/** Which cells of each terrain belong to a sea. Terrain never changes during a match. */
const seas = new WeakMap<Terrain, Uint8Array>();

function findSea(terrain: Terrain): Uint8Array {
  const known = seas.get(terrain);
  if (known) return known;
  const height = terrain.length;
  const width = terrain[0]?.length ?? 0;
  const sea = new Uint8Array(width * height);
  const isVisited = new Uint8Array(width * height);
  for (let first = 0; first < sea.length; first++) {
    if (isVisited[first] || !isDeep(terrain, first % width, Math.floor(first / width))) continue;
    const water = [first];
    isVisited[first] = 1;
    for (let i = 0; i < water.length; i++) {
      const x = water[i] % width;
      const y = Math.floor(water[i] / width);
      for (const [nx, ny] of [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ]) {
        const next = ny * width + nx;
        if (!isDeep(terrain, nx, ny) || isVisited[next]) continue;
        isVisited[next] = 1;
        water.push(next);
      }
    }
    if (water.length >= SMALLEST_SEA) for (const cell of water) sea[cell] = 1;
  }
  seas.set(terrain, sea);
  return sea;
}

const isDeep = (terrain: Terrain, x: number, y: number): boolean =>
  terrain[y]?.[x]?.feature === 'water_deep';

export function isSea(terrain: Terrain, x: number, y: number): boolean {
  const [column, row] = [Math.floor(x), Math.floor(y)];
  const width = terrain[0]?.length ?? 0;
  if (column < 0 || row < 0 || column >= width || row >= terrain.length) return false;
  return findSea(terrain)[row * width + column] === 1;
}

export const hasSea = (terrain: Terrain): boolean => findSea(terrain).includes(1);

/**
 * Where ships leave a dock: the closest open water next to it, or null if it does not
 * stand on a coast.
 */
export function findLaunchPoint(
  terrain: Terrain,
  { x, y, width, height }: { x: number; y: number; width: number; height: number }
): { x: number; y: number } | null {
  const [reachX, reachY] = [width / 2 + LAUNCH_REACH, height / 2 + LAUNCH_REACH];
  let best: { x: number; y: number; distance: number } | null = null;
  for (let row = Math.floor(y - reachY); row <= y + reachY; row++) {
    for (let column = Math.floor(x - reachX); column <= x + reachX; column++) {
      const spot = { x: column + 0.5, y: row + 0.5 };
      const distance = (spot.x - x) ** 2 + (spot.y - y) ** 2;
      if (best && distance >= best.distance) continue;
      if (isOpenSea(terrain, spot.x, spot.y)) best = { ...spot, distance };
    }
  }
  return best && { x: best.x, y: best.y };
}

/** Room for a ship, and not just the edge of the water. */
function isOpenSea(terrain: Terrain, x: number, y: number): boolean {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) if (!isSea(terrain, x + dx, y + dy)) return false;
  }
  return true;
}

/** The closest open water to a point, up to a distance, or null if there is none. */
export function findNearestSea(
  terrain: Terrain,
  x: number,
  y: number,
  maxDistance: number
): { x: number; y: number; distance: number } | null {
  for (let radius = 0; radius <= maxDistance; radius++) {
    let best: { x: number; y: number; distance: number } | null = null;
    for (let dy = -radius; dy <= radius; dy++) {
      // Only the edge of the square: everything within has been looked at
      const step = Math.abs(dy) === radius ? 1 : Math.max(1, radius * 2);
      for (let dx = -radius; dx <= radius; dx += step) {
        const spot = { x: Math.floor(x + dx) + 0.5, y: Math.floor(y + dy) + 0.5 };
        const distance = Math.sqrt((spot.x - x) ** 2 + (spot.y - y) ** 2);
        if (best && distance >= best.distance) continue;
        if (isOpenSea(terrain, spot.x, spot.y)) best = { ...spot, distance };
      }
    }
    if (best) return best.distance <= maxDistance ? best : null;
  }
  return null;
}
