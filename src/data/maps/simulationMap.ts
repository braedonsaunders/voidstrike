/**
 * Map data consumed by the game simulation.
 *
 * Everything that affects gameplay is derived from `MapData` here, never from
 * rendering state. Render-side values depend on which models have loaded and
 * would differ between clients, desynchronizing multiplayer matches.
 */

import { DECORATIONS } from '@/data/rendering.config';
import type { MapCell, MapData, MapDecoration, WatchTower } from './MapTypes';
import type { NavigationBlocker } from './navmesh/generateWalkableNavmeshGeometry';

export interface SimulationResource {
  type: 'mineral' | 'plasma';
  x: number;
  y: number;
  amount?: number;
}

/** Terrain and static obstacles, everything required to build navigation. */
export interface SimulationTerrain {
  width: number;
  height: number;
  terrain: MapCell[][];
  blockers: NavigationBlocker[];
}

/** Starting layout: spawns, resources and vision objectives. */
export interface SimulationLayout {
  width: number;
  height: number;
  name: string;
  spawns: Array<{ playerSlot: number; x: number; y: number }>;
  resources: SimulationResource[];
  /** Where a base belongs at each resource cluster. */
  baseLocations: Array<{ x: number; y: number }>;
  watchTowers: WatchTower[];
}

const ROCK_BASE_RADIUS: Record<string, number> = {
  rocks_large: 2.0,
  rocks_small: 1.2,
  rock_single: 0.8,
};

/**
 * Collision radius of a decoration, or 0 if units can walk through it.
 */
export function getDecorationCollisionRadius(decoration: MapDecoration): number {
  const scale = decoration.scale ?? 1;
  if (decoration.type.includes('rock')) {
    return (ROCK_BASE_RADIUS[decoration.type] ?? 1.0) * scale;
  }
  if (decoration.type.includes('tree')) {
    return DECORATIONS.TREE_COLLISION_RADIUS * scale;
  }
  return 0;
}

export function getDecorationBlockers(
  decorations: readonly MapDecoration[] | undefined
): NavigationBlocker[] {
  const blockers: NavigationBlocker[] = [];
  for (const decoration of decorations ?? []) {
    const radius = getDecorationCollisionRadius(decoration);
    if (radius > 0) blockers.push({ x: decoration.x, y: decoration.y, radius });
  }
  return blockers;
}

export function getSimulationTerrain(
  map: Pick<MapData, 'width' | 'height' | 'terrain' | 'decorations'>
): SimulationTerrain {
  return {
    width: map.width,
    height: map.height,
    terrain: map.terrain,
    blockers: getDecorationBlockers(map.decorations),
  };
}

export function getSimulationLayout(map: MapData): SimulationLayout {
  const resources: SimulationResource[] = [];
  for (const expansion of map.expansions) {
    for (const { x, y, amount } of expansion.minerals) {
      resources.push({ type: 'mineral', x, y, amount });
    }
    for (const { x, y, amount } of expansion.plasma) {
      resources.push({ type: 'plasma', x, y, amount });
    }
  }

  return {
    width: map.width,
    height: map.height,
    name: map.name,
    spawns: map.spawns.map(({ playerSlot, x, y }) => ({ playerSlot, x, y })),
    resources,
    baseLocations: map.expansions.map(({ x, y }) => ({ x, y })),
    watchTowers: map.watchTowers,
  };
}
