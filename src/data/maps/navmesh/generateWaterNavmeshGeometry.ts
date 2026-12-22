/**
 * Navigable geometry for naval units: one quad per deep-water cell.
 * Shallow water is wading terrain for ground units and is not navigable.
 */

import { elevationToHeight } from '@/data/pathfinding.config';
import type { MapCell } from '../MapTypes';

export interface WaterNavmeshGeometryOptions {
  terrain: MapCell[][];
  width: number;
  height: number;
}

export function generateWaterNavmeshGeometry({
  terrain,
  width,
  height,
}: WaterNavmeshGeometryOptions): { positions: Float32Array; indices: Uint32Array } {
  const positions: number[] = [];
  const indices: number[] = [];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = terrain[y][x];
      if (cell.feature !== 'water_deep') continue;

      const vertex = positions.length / 3;
      const surface = elevationToHeight(cell.elevation);
      positions.push(x, surface, y, x, surface, y + 1, x + 1, surface, y, x + 1, surface, y + 1);
      indices.push(vertex, vertex + 1, vertex + 2, vertex + 2, vertex + 1, vertex + 3);
    }
  }

  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}
