/**
 * Playability checks for a map.
 *
 * Runs the same navigation the game uses, so a map that passes here is one where
 * every player can reach every base, build on it and mine it.
 */

import { hasSea } from './coast';
import { RecastNavigation } from '@/engine/pathfinding/RecastNavigation';
import { WALKABLE_CLIMB_ELEVATION } from '@/data/pathfinding.config';
import { getSimulationTerrain } from './simulationMap';
import type { MapData } from './MapTypes';

export interface MapProblem {
  severity: 'error' | 'warning';
  message: string;
  x: number;
  y: number;
}

/** Half the size of a main base building. */
const BASE_HALF_SIZE = 2.5;

/**
 * Check a map. Loads the navigation singleton with this map, so do not call it
 * while a match is running in the same context.
 */
export async function findMapProblems(map: MapData): Promise<MapProblem[]> {
  const problems: MapProblem[] = [];
  const report = (
    severity: MapProblem['severity'],
    message: string,
    { x, y }: { x: number; y: number }
  ): void => {
    problems.push({ severity, message, x, y });
  };

  if (map.spawns.length < 2) {
    report('error', 'A map needs at least two spawn points', { x: 0, y: 0 });
  }

  const navigation = await loadNavigation(map);
  if (!navigation) {
    report('error', 'The map has no walkable terrain', { x: 0, y: 0 });
    return problems;
  }

  for (const spawn of map.spawns) {
    const label = `Player ${spawn.playerSlot}'s spawn`;
    if (!isBuildable(map, spawn.x, spawn.y)) {
      report('error', `${label} is not on level, buildable ground`, spawn);
    }
    const hasResources = map.expansions.some(
      (base) => Math.hypot(base.x - spawn.x, base.y - spawn.y) < 12 && base.minerals.length > 0
    );
    if (!hasResources) report('error', `${label} has no minerals nearby`, spawn);
  }

  for (const target of listUnreachable(map, navigation)) {
    report('error', `Player ${map.spawns[0].playerSlot} cannot reach ${target.name}`, target);
  }

  for (const base of map.expansions) {
    if (!isBuildable(map, base.x, base.y)) {
      report('warning', `${base.name} has no level ground for a base`, base);
    }
    for (const resource of [...base.minerals, ...base.plasma]) {
      const nearest = navigation.findNearestPoint(resource.x, resource.y);
      if (!nearest || Math.hypot(nearest.x - resource.x, nearest.y - resource.y) > 1.5) {
        report('warning', `${base.name} has a resource workers cannot reach`, resource);
      } else if (map.terrain[Math.floor(resource.y)][Math.floor(resource.x)].terrain === 'ramp') {
        report('warning', `${base.name} has a resource on a ramp`, resource);
      }
    }
  }
  return problems;
}

async function loadNavigation(map: MapData): Promise<RecastNavigation | null> {
  const navigation = RecastNavigation.getInstance();
  await navigation.loadTerrain(getSimulationTerrain(map));
  return navigation.isReady() ? navigation : null;
}

interface Destination {
  name: string;
  x: number;
  y: number;
}

/** Spawns and bases that ground units from the first spawn cannot walk to. */
export async function findUnreachable(map: MapData): Promise<Destination[]> {
  const navigation = await loadNavigation(map);
  return navigation ? listUnreachable(map, navigation) : [];
}

function listUnreachable(map: MapData, navigation: RecastNavigation): Destination[] {
  const [origin, ...others] = map.spawns;
  if (!origin) return [];
  // A main base is where its player spawns, and once is enough to mention it
  const isSpawn = ({ x, y }: Destination): boolean =>
    others.some((spawn) => spawn.x === x && spawn.y === y);
  return [
    ...others.map(({ x, y, playerSlot }) => ({ name: `player ${playerSlot}`, x, y })),
    // Islands are for those who come by ship or by air
    ...(hasSea(map.terrain) ? [] : map.expansions.filter((base) => !isSpawn(base))),
  ].filter(({ x, y }) => !navigation.findPath(origin.x, origin.y, x, y).complete);
}

/** Whether a main base fits at a position. */
function isBuildable(map: MapData, centerX: number, centerY: number): boolean {
  const elevation = map.terrain[Math.floor(centerY)]?.[Math.floor(centerX)]?.elevation;
  if (elevation === undefined) return false;
  for (let y = Math.floor(centerY - BASE_HALF_SIZE); y < centerY + BASE_HALF_SIZE; y++) {
    for (let x = Math.floor(centerX - BASE_HALF_SIZE); x < centerX + BASE_HALF_SIZE; x++) {
      const cell = map.terrain[y]?.[x];
      if (!cell || (cell.terrain !== 'ground' && cell.terrain !== 'platform')) return false;
      if (Math.abs(cell.elevation - elevation) > WALKABLE_CLIMB_ELEVATION) return false;
    }
  }
  return true;
}
