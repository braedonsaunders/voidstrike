/**
 * Navigable geometry for naval units: one quad per deep-water cell.
 * Shallow water is wading terrain for ground units and is not navigable.
 */

import { elevationToHeight } from '@/data/pathfinding.config';
import { deterministicDistance } from '@/utils/DeterministicMath';
import type { MapCell } from '../MapTypes';
import type { NavigationBlocker } from './generateWalkableNavmeshGeometry';

/** Between a rock and the middle of a ship, in meters. */
export const REEF_CLEARANCE = 1.6;

export interface WaterNavmeshGeometryOptions {
  terrain: MapCell[][];
  width: number;
  height: number;
  /** Rocks in the water. */
  blockers?: readonly NavigationBlocker[];
}

export function generateWaterNavmeshGeometry({
  terrain,
  width,
  height,
  blockers = [],
}: WaterNavmeshGeometryOptions): { positions: Float32Array; indices: Uint32Array } {
  const positions: number[] = [];
  const indices: number[] = [];
  const reefs = new Set<number>();
  for (const { x, y, radius } of blockers) {
    const reach = Math.ceil(radius + REEF_CLEARANCE);
    for (let row = Math.floor(y) - reach; row <= y + reach; row++) {
      for (let column = Math.floor(x) - reach; column <= x + reach; column++) {
        const gap = deterministicDistance(column + 0.5, row + 0.5, x, y);
        if (gap < radius + REEF_CLEARANCE) reefs.add(row * width + column);
      }
    }
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = terrain[y][x];
      if (cell.feature !== 'water_deep' || reefs.has(y * width + x)) continue;

      const vertex = positions.length / 3;
      const surface = elevationToHeight(cell.elevation);
      positions.push(x, surface, y, x, surface, y + 1, x + 1, surface, y, x + 1, surface, y + 1);
      indices.push(vertex, vertex + 1, vertex + 2, vertex + 2, vertex + 1, vertex + 3);
    }
  }

  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}
