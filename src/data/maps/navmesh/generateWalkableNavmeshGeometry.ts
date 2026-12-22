/**
 * Walkable geometry for ground navmesh generation.
 *
 * Produces one quad per walkable cell. Vertices are never shared between cells
 * separated by a cliff, so the vertical gap itself is what blocks movement:
 * Recast refuses to link spans whose heights differ by more than the climb limit.
 *
 * The output depends only on map data, so every client in a multiplayer match,
 * the editor and the headless simulator all build an identical navmesh.
 */

import { elevationToHeight, WALKABLE_CLIMB_ELEVATION } from '@/data/pathfinding.config';
import { TERRAIN_FEATURE_CONFIG, type MapCell } from '../MapTypes';

/** Circular area that ground units cannot enter (rocks, tree trunks). */
export interface NavigationBlocker {
  x: number;
  y: number;
  radius: number;
}

export interface WalkableNavmeshGeometryOptions {
  terrain: MapCell[][];
  width: number;
  height: number;
  /** Static obstacles baked into the mesh as holes. */
  blockers?: readonly NavigationBlocker[];
}

export interface WalkableNavmeshGeometryResult {
  positions: Float32Array;
  indices: Uint32Array;
  /** Surface height at each grid vertex, (width + 1) * (height + 1) entries. */
  navMeshHeightMap: Float32Array;
}

const NEIGHBORS_4 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

const NEIGHBORS_8 = [
  ...NEIGHBORS_4,
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

export function isTerrainCellWalkable(cell: MapCell | undefined): boolean {
  if (!cell || cell.terrain === 'unwalkable') return false;
  return TERRAIN_FEATURE_CONFIG[cell.feature || 'none'].walkable;
}

/** One byte per cell: 1 where ground units can stand. */
export function buildWalkableMask(
  terrain: MapCell[][],
  width: number,
  height: number,
  blockers: readonly NavigationBlocker[]
): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (isTerrainCellWalkable(terrain[y][x])) mask[y * width + x] = 1;
    }
  }

  for (const { x: bx, y: by, radius } of blockers) {
    const radiusSq = radius * radius;
    const minX = Math.max(0, Math.floor(bx - radius));
    const maxX = Math.min(width - 1, Math.floor(bx + radius));
    const minY = Math.max(0, Math.floor(by - radius));
    const maxY = Math.min(height - 1, Math.floor(by + radius));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = x + 0.5 - bx;
        const dy = y + 0.5 - by;
        if (dx * dx + dy * dy <= radiusSq) mask[y * width + x] = 0;
      }
    }
  }

  return mask;
}

/**
 * Elevation per cell, with unusable ramps repaired.
 *
 * Ramps painted by hand in the editor can be a flat block of `ramp` cells next
 * to a plateau. Each connected ramp area that offers no way up from the lowest to
 * the highest ground it touches is re-sloped between them, weighted by walking
 * distance to each. Steep sides alone are fine: they are walls next to the ramp.
 */
export function buildCellElevations(terrain: MapCell[][], width: number, height: number): Float32Array {
  const elevations = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) elevations[y * width + x] = terrain[y][x].elevation;
  }

  const visited = new Uint8Array(width * height);
  for (let start = 0; start < visited.length; start++) {
    if (visited[start] || terrain[(start / width) | 0][start % width].terrain !== 'ramp') continue;

    const area: number[] = [start];
    const boundary = new Map<number, number[]>();
    let low = Infinity;
    let high = -Infinity;
    visited[start] = 1;

    for (let i = 0; i < area.length; i++) {
      const cell = area[i];
      const x = cell % width;
      const y = (cell / width) | 0;
      for (const [dx, dy] of NEIGHBORS_4) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const next = ny * width + nx;
        const isRamp = terrain[ny][nx].terrain === 'ramp';
        if (!isRamp && !isTerrainCellWalkable(terrain[ny][nx])) continue;

        if (isRamp) {
          if (!visited[next]) {
            visited[next] = 1;
            area.push(next);
          }
        } else {
          const elevation = elevations[next];
          low = Math.min(low, elevation);
          high = Math.max(high, elevation);
          const cells = boundary.get(elevation);
          if (cells) cells.push(cell);
          else boundary.set(elevation, [cell]);
        }
      }
    }

    if (low >= high) continue;
    if (hasWayUp(elevations, width, new Set(area), boundary.get(low)!, low, high)) continue;

    const areaIndex = new Map(area.map((cell, index) => [cell, index]));
    const distanceFrom = (seeds: number[]): Float32Array => {
      const distances = new Float32Array(area.length).fill(Infinity);
      const queue: number[] = [];
      for (const seed of seeds) {
        const index = areaIndex.get(seed)!;
        if (distances[index] === Infinity) {
          distances[index] = 1;
          queue.push(seed);
        }
      }
      for (let i = 0; i < queue.length; i++) {
        const cell = queue[i];
        const next = distances[areaIndex.get(cell)!] + 1;
        const x = cell % width;
        for (const [dx, dy] of NEIGHBORS_4) {
          if (x + dx < 0 || x + dx >= width) continue;
          const index = areaIndex.get(cell + dx + dy * width);
          if (index === undefined || distances[index] <= next) continue;
          distances[index] = next;
          queue.push(area[index]);
        }
      }
      return distances;
    };

    const toLow = distanceFrom(boundary.get(low)!);
    const toHigh = distanceFrom(boundary.get(high)!);
    for (let i = 0; i < area.length; i++) {
      elevations[area[i]] = low + ((high - low) * toLow[i]) / (toLow[i] + toHigh[i]);
    }
  }

  return elevations;
}

/** Whether a ramp can be climbed from the low ground at its foot to the high ground. */
function hasWayUp(
  elevations: Float32Array,
  width: number,
  area: ReadonlySet<number>,
  foot: readonly number[],
  low: number,
  high: number
): boolean {
  const canStep = (from: number, to: number): boolean =>
    Math.abs(from - to) <= WALKABLE_CLIMB_ELEVATION;
  // A unit needs more than a single cell to walk on
  const hasRoom = (cell: number): boolean =>
    NEIGHBORS_8.every(([dx, dy]) =>
      canStep(elevations[cell], elevations[cell + dx + dy * width] ?? Infinity)
    );
  const queue = foot.filter((cell) => canStep(elevations[cell], low) && hasRoom(cell));
  const seen = new Set(queue);
  for (let i = 0; i < queue.length; i++) {
    const cell = queue[i];
    for (const [dx, dy] of NEIGHBORS_4) {
      const next = cell + dx + dy * width;
      if (!canStep(elevations[cell], elevations[next])) continue;
      if (!area.has(next)) {
        if (elevations[next] === high) return true;
      } else if (!seen.has(next) && hasRoom(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

/**
 * Sample the navmesh surface height with bilinear interpolation.
 */
export function sampleNavMeshHeightMap(
  navMeshHeightMap: Float32Array,
  width: number,
  height: number,
  worldX: number,
  worldY: number
): number {
  if (worldX < 0 || worldX > width || worldY < 0 || worldY > height) return 0;

  const gridWidth = width + 1;
  const x0 = Math.floor(worldX);
  const y0 = Math.floor(worldY);
  const x1 = Math.min(x0 + 1, width);
  const y1 = Math.min(y0 + 1, height);
  const fx = worldX - x0;
  const fy = worldY - y0;

  const h00 = navMeshHeightMap[y0 * gridWidth + x0];
  const h10 = navMeshHeightMap[y0 * gridWidth + x1];
  const h01 = navMeshHeightMap[y1 * gridWidth + x0];
  const h11 = navMeshHeightMap[y1 * gridWidth + x1];

  return h00 * (1 - fx) * (1 - fy) + h10 * fx * (1 - fy) + h01 * (1 - fx) * fy + h11 * fx * fy;
}

export function generateWalkableNavmeshGeometry(
  options: WalkableNavmeshGeometryOptions
): WalkableNavmeshGeometryResult {
  const { terrain, width, height, blockers = [] } = options;
  const mask = buildWalkableMask(terrain, width, height, blockers);
  const elevations = buildCellElevations(terrain, width, height);

  /**
   * Height of a vertex as seen from one cell: the mean of the walkable cells
   * around it that this cell can step to. Cells across a cliff are excluded.
   */
  const vertexHeight = (cellElevation: number, vx: number, vy: number): number => {
    let sum = 0;
    let count = 0;
    for (let cy = vy - 1; cy <= vy; cy++) {
      if (cy < 0 || cy >= height) continue;
      for (let cx = vx - 1; cx <= vx; cx++) {
        if (cx < 0 || cx >= width) continue;
        const index = cy * width + cx;
        if (!mask[index]) continue;
        if (Math.abs(elevations[index] - cellElevation) > WALKABLE_CLIMB_ELEVATION) continue;
        sum += elevations[index];
        count++;
      }
    }
    return elevationToHeight(count > 0 ? sum / count : cellElevation);
  };

  let walkableCount = 0;
  for (let i = 0; i < mask.length; i++) walkableCount += mask[i];

  const positions = new Float32Array(walkableCount * 12);
  const indices = new Uint32Array(walkableCount * 6);
  let vertex = 0;
  let positionOffset = 0;
  let indexOffset = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = y * width + x;
      if (!mask[cell]) continue;

      const elevation = elevations[cell];
      positions[positionOffset++] = x;
      positions[positionOffset++] = vertexHeight(elevation, x, y);
      positions[positionOffset++] = y;
      positions[positionOffset++] = x;
      positions[positionOffset++] = vertexHeight(elevation, x, y + 1);
      positions[positionOffset++] = y + 1;
      positions[positionOffset++] = x + 1;
      positions[positionOffset++] = vertexHeight(elevation, x + 1, y);
      positions[positionOffset++] = y;
      positions[positionOffset++] = x + 1;
      positions[positionOffset++] = vertexHeight(elevation, x + 1, y + 1);
      positions[positionOffset++] = y + 1;

      indices[indexOffset++] = vertex;
      indices[indexOffset++] = vertex + 1;
      indices[indexOffset++] = vertex + 2;
      indices[indexOffset++] = vertex + 2;
      indices[indexOffset++] = vertex + 1;
      indices[indexOffset++] = vertex + 3;
      vertex += 4;
    }
  }

  // Single-valued height map for query hints. Blocked cells still contribute so
  // positions over a rock or cliff edge resolve to the surrounding ground level.
  const navMeshHeightMap = new Float32Array((width + 1) * (height + 1));
  for (let vy = 0; vy <= height; vy++) {
    for (let vx = 0; vx <= width; vx++) {
      let walkableSum = 0;
      let walkable = 0;
      let sum = 0;
      let count = 0;
      for (let cy = vy - 1; cy <= vy; cy++) {
        if (cy < 0 || cy >= height) continue;
        for (let cx = vx - 1; cx <= vx; cx++) {
          if (cx < 0 || cx >= width) continue;
          const index = cy * width + cx;
          sum += elevations[index];
          count++;
          if (mask[index]) {
            walkableSum += elevations[index];
            walkable++;
          }
        }
      }
      navMeshHeightMap[vy * (width + 1) + vx] = elevationToHeight(
        walkable > 0 ? walkableSum / walkable : sum / count
      );
    }
  }

  return { positions, indices, navMeshHeightMap };
}
