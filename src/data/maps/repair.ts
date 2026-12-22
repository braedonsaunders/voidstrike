/**
 * Fixes for maps that are not playable yet: bases on uneven ground, and bases
 * nobody can walk to.
 */

import { WALKABLE_CLIMB_ELEVATION } from '@/data/pathfinding.config';
import { TERRAIN_FEATURE_CONFIG, type MapCell, type MapData } from './MapTypes';
import { buildCellElevations, buildWalkableMask } from './navmesh/generateWalkableNavmeshGeometry';
import { getDecorationBlockers } from './simulationMap';
import { findUnreachable } from './validation';

/** Ground levelled around a base, enough for the building and its resources. */
const BASE_SITE_RADIUS = 14;
/** The part of a base site that decides whether it needs levelling. */
const BASE_CORE_RADIUS = 4;
const RAMP_HALF_WIDTH = 4;
/** Elevation gained per cell, gentle enough to read as a ramp. */
const RAMP_STEEPNESS = 10;

const NEIGHBORS_8 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

export interface MapRepair {
  map: MapData;
  /** What was changed, for showing to the map maker. */
  changes: string[];
}

/**
 * Returns a playable version of the map. Like checking a map, this loads the
 * navigation singleton, so do not call it while a match is running.
 */
export async function repairMap(original: MapData): Promise<MapRepair> {
  const map: MapData = { ...original, terrain: original.terrain.map((row) => [...row]) };
  const changes: string[] = [];

  for (const base of map.expansions) {
    if (levelBaseSite(map, base)) changes.push(`Levelled the ground at ${base.name}`);
  }

  const paths = await openPaths(map);
  if (paths > 0) changes.push(`Opened ${paths} ${paths === 1 ? 'path' : 'paths'} between bases`);
  return { map, changes };
}

/** Connect every base to the first spawn, always bridging the smallest gap next. */
async function openPaths(map: MapData): Promise<number> {
  const [start] = map.spawns;
  if (!start) return 0;
  // Each path connects at least one more base, though a wide gap can take a few
  const limit = map.expansions.length * 2;
  for (let paths = 0; paths < limit; paths++) {
    const cutOff = await findUnreachable(map);
    if (cutOff.length === 0) return paths;
    // Ground that looks connected but is not must be too tight to pass
    const gap = findGap(map, start, cutOff, 1) ?? findGap(map, start, cutOff, 2);
    if (!gap) return paths;
    cutRamp(map, gap.from, gap.to);
  }
  return limit;
}

interface Point {
  x: number;
  y: number;
}

/** The ground as the game's navigation sees it. */
interface Ground {
  width: number;
  height: number;
  elevations: Float32Array;
  /** Cells with nothing in the way for some distance around. */
  open: Uint8Array;
}

function setCell(map: MapData, x: number, y: number, change: Partial<MapCell>): void {
  map.terrain[y][x] = { ...map.terrain[y][x], ...change };
}

function forEachCellInDisc(
  map: MapData,
  { x, y }: Point,
  radius: number,
  visit: (cellX: number, cellY: number) => void
): void {
  for (let cellY = Math.max(0, Math.floor(y - radius)); cellY <= y + radius; cellY++) {
    for (let cellX = Math.max(0, Math.floor(x - radius)); cellX <= x + radius; cellX++) {
      if (cellX >= map.width || cellY >= map.height) continue;
      if (Math.hypot(cellX + 0.5 - x, cellY + 0.5 - y) <= radius) visit(cellX, cellY);
    }
  }
}

function levelBaseSite(map: MapData, base: Point): boolean {
  const center = map.terrain[Math.floor(base.y)]?.[Math.floor(base.x)];
  if (!center) return false;

  let isUneven = false;
  forEachCellInDisc(map, base, BASE_CORE_RADIUS, (x, y) => {
    const cell = map.terrain[y][x];
    const isBuildable = cell.terrain === 'ground' || cell.terrain === 'platform';
    const isLevel = Math.abs(cell.elevation - center.elevation) <= WALKABLE_CLIMB_ELEVATION;
    if (!isBuildable || !isLevel || !TERRAIN_FEATURE_CONFIG[cell.feature].buildable) isUneven = true;
  });
  if (!isUneven) return false;

  forEachCellInDisc(map, base, BASE_SITE_RADIUS, (x, y) =>
    setCell(map, x, y, { terrain: 'ground', feature: 'none', elevation: center.elevation })
  );
  return true;
}

/**
 * The shortest hop from ground reachable from `start` to ground around a target
 * that is not, or null when everything is connected.
 */
function findGap(
  map: MapData,
  start: Point,
  targets: readonly Point[],
  clearance: number
): { from: Point; to: Point } | null {
  const { width, height } = map;
  const ground = surveyGround(map, clearance);
  const reached = flood(ground, start);
  const isWanted = new Uint8Array(width * height);
  const isReached = new Uint8Array(width * height);
  for (const cell of reached) isReached[cell] = 1;
  for (const target of targets) {
    const nearest = findNearestOpen(ground, target);
    if (nearest === -1 || isReached[nearest] || isWanted[nearest]) continue;
    for (const cell of flood(ground, target)) isWanted[cell] = 1;
  }

  // Spreads out from everything reached at once, ignoring obstacles
  const origin = new Int32Array(width * height).fill(-1);
  const queue = reached;
  for (const cell of queue) origin[cell] = cell;

  for (let i = 0; i < queue.length; i++) {
    const cell = queue[i];
    if (isWanted[cell]) {
      const from = origin[cell];
      return {
        from: { x: from % width, y: Math.floor(from / width) },
        to: { x: cell % width, y: Math.floor(cell / width) },
      };
    }
    const x = cell % width;
    const y = Math.floor(cell / width);
    for (const [dx, dy] of NEIGHBORS_8) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const next = ny * width + nx;
      if (origin[next] !== -1) continue;
      origin[next] = origin[cell];
      queue.push(next);
    }
  }
  return null;
}

function surveyGround(
  { width, height, terrain, decorations }: MapData,
  clearance: number
): Ground {
  const elevations = buildCellElevations(terrain, width, height);
  const walkable = buildWalkableMask(terrain, width, height, getDecorationBlockers(decorations));
  let open = walkable;
  for (let step = 0; step < clearance; step++) {
    const wider = open;
    open = new Uint8Array(width * height);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const cell = y * width + x;
        if (!wider[cell]) continue;
        const hasRoom = NEIGHBORS_8.every(([dx, dy]) => {
          const neighbor = cell + dy * width + dx;
          const climb = Math.abs(elevations[neighbor] - elevations[cell]);
          return wider[neighbor] && climb <= WALKABLE_CLIMB_ELEVATION;
        });
        if (hasRoom) open[cell] = 1;
      }
    }
  }
  return { width, height, elevations, open };
}

/** Every open cell connected to a position. */
function flood(ground: Ground, position: Point): number[] {
  const { width, height, open } = ground;
  const start = findNearestOpen(ground, position);
  if (start === -1) return [];

  const seen = new Uint8Array(width * height);
  const cells = [start];
  seen[start] = 1;
  for (let i = 0; i < cells.length; i++) {
    for (const step of [1, -1, width, -width]) {
      const next = cells[i] + step;
      // The border is never open, so this cannot wrap around to the next row
      if (seen[next] || !open[next]) continue;
      seen[next] = 1;
      cells.push(next);
    }
  }
  return cells;
}

function findNearestOpen({ width, height, open }: Ground, position: Point): number {
  const x = Math.floor(position.x);
  const y = Math.floor(position.y);
  for (let radius = 0; radius <= BASE_SITE_RADIUS; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        if (open[ny * width + nx]) return ny * width + nx;
      }
    }
  }
  return -1;
}

/** Cut a ramp between two cells, longer than the gap when the climb needs it. */
function cutRamp(map: MapData, from: Point, to: Point): void {
  const fromElevation = map.terrain[from.y][from.x].elevation;
  const toElevation = map.terrain[to.y][to.x].elevation;
  const gap = Math.max(1, Math.hypot(to.x - from.x, to.y - from.y));
  const directionX = (to.x - from.x) / gap;
  const directionY = (to.y - from.y) / gap;
  const length = Math.max(gap, Math.abs(toElevation - fromElevation) / RAMP_STEEPNESS);
  const startX = from.x - (directionX * (length - gap)) / 2;
  const startY = from.y - (directionY * (length - gap)) / 2;

  const reach = length / 2 + RAMP_HALF_WIDTH;
  const center = { x: startX + (directionX * length) / 2, y: startY + (directionY * length) / 2 };
  const isOnRamp = (x: number, y: number, margin: number): boolean => {
    const along = (x - startX) * directionX + (y - startY) * directionY;
    const across = Math.abs((x - startX) * directionY - (y - startY) * directionX);
    return along >= -margin && along <= length + margin && across <= RAMP_HALF_WIDTH + margin;
  };

  forEachCellInDisc(map, center, reach, (x, y) => {
    if (!isOnRamp(x, y, 0.5)) return;
    const along = (x - startX) * directionX + (y - startY) * directionY;
    const progress = Math.min(1, Math.max(0, along / length));
    setCell(map, x, y, {
      terrain: 'ramp',
      feature: 'none',
      elevation: Math.round(fromElevation + (toElevation - fromElevation) * progress),
    });
  });
  map.decorations = map.decorations?.filter(({ x, y }) => !isOnRamp(x, y, 3));
}
