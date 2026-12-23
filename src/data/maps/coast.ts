/**
 * Where the sea is, for buildings and units that need it. The simulation and the screen
 * both ask this, from the same terrain.
 */

import type { MapCell } from './MapTypes';

type Terrain = readonly (readonly Pick<MapCell, 'feature' | 'terrain' | 'elevation'>[])[];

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

/** Which way docks can face: down the screen, right, left and up. */
const HEADINGS = [
  [0, 1],
  [1, 0],
  [-1, 0],
  [0, -1],
] as const;
/** This much of a dock may stand on the beach, in meters from its back. */
const ON_THE_BEACH = 2;
/** The beach has to begin this close behind a dock, for whoever builds it. */
const GANGWAY = 2;
/** How far the beach may rise above the water, as elevation. Higher shores are cliffs. */
const HIGHEST_BANK = 45;
/** Open water that ships need in front of a dock, and how far it is worth looking. */
const FAIRWAY = 6;
const HORIZON = 24;

/**
 * How a dock would stand in the water at a place, with its back to the beach and its
 * front to the open sea, or null if it does not fit there. The rotation is that of its
 * `Transform`.
 */
export function getDock(
  terrain: Terrain,
  { x, y, width, height }: { x: number; y: number; width: number; height: number }
): { rotation: number } | null {
  if (!isSea(terrain, x, y)) return null;
  const surface = terrain[Math.floor(y)][Math.floor(x)].elevation;
  let best: { rotation: number; view: number } | null = null;
  for (const [dx, dy] of HEADINGS) {
    const reach = (dx === 0 ? height : width) / 2;
    const side = (dx === 0 ? width : height) / 2;
    /** One tile, counted from the middle of the dock forward and sideways. */
    const at = (ahead: number, aside: number): [number, number] => [
      x + dx * ahead - dy * aside,
      y + dy * ahead + dx * aside,
    ];
    const isAll = (
      from: number,
      to: number,
      halfWidth: number,
      check: (x: number, y: number) => boolean
    ): boolean => {
      for (let ahead = from + 0.5; ahead < to; ahead++) {
        for (let aside = 0.5 - halfWidth; aside < halfWidth; aside++) {
          if (!check(...at(ahead, aside))) return false;
        }
      }
      return true;
    };
    const isWater = (tileX: number, tileY: number): boolean => isSea(terrain, tileX, tileY);
    const isBeach = (tileX: number, tileY: number): boolean => {
      const cell = terrain[Math.floor(tileY)]?.[Math.floor(tileX)];
      return cell?.terrain === 'ground' && cell.elevation - surface <= HIGHEST_BANK;
    };

    if (!isAll(ON_THE_BEACH - reach, reach + FAIRWAY, side, isWater)) continue;
    if (!isAll(-reach, ON_THE_BEACH - reach, side, (a, b) => isWater(a, b) || isBeach(a, b))) {
      continue;
    }
    const isAfloat = isAll(-reach - GANGWAY, ON_THE_BEACH - reach, 1, (a, b) => !isBeach(a, b));
    if (isAfloat) continue;

    let view = FAIRWAY;
    while (view < HORIZON && isAll(reach + view, reach + view + 1, 1, isWater)) view++;
    if (!best || view > best.view) best = { rotation: Math.atan2(-dy, dx), view };
  }
  return best && { rotation: best.rotation };
}

/** The rotation of a new building's `Transform`. Only docks turn, towards the sea. */
export function getBuildingRotation(
  terrain: Terrain | null,
  building: Parameters<typeof getBuildingSite>[0] & { width: number; height: number },
  x: number,
  y: number
): number {
  if (!terrain || getBuildingSite(building) !== 'coast') return 0;
  const { width, height } = building;
  return getDock(terrain, { x, y, width, height })?.rotation ?? 0;
}

/** A point straight ahead of a dock, some meters from its middle. */
export function getAheadOfDock(
  { x, y, rotation }: { x: number; y: number; rotation: number },
  distance: number
): { x: number; y: number } {
  // Docks only face along the grid, so this is exact on every computer
  return {
    x: x + Math.round(Math.cos(rotation)) * distance,
    y: y - Math.round(Math.sin(rotation)) * distance,
  };
}

/** The closest place where a dock fits, for a player who points roughly at the shore. */
export function findDockNear(
  terrain: Terrain,
  { x, y, width, height }: { x: number; y: number; width: number; height: number },
  maxDistance: number
): { x: number; y: number } | null {
  let best: { x: number; y: number; distance: number } | null = null;
  for (let dy = -maxDistance; dy <= maxDistance; dy++) {
    for (let dx = -maxDistance; dx <= maxDistance; dx++) {
      const distance = dx * dx + dy * dy;
      if (distance > maxDistance ** 2 || (best && distance >= best.distance)) continue;
      const spot = { x: x + dx, y: y + dy };
      if (getDock(terrain, { ...spot, width, height })) best = { ...spot, distance };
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
