import { trainsWorkers } from '@/data/factions';
import { getAheadOfDock } from '@/data/maps/coast';
import type { World } from '../ecs/World';
import type { Building } from '../components/Building';
import { Resource } from '../components/Resource';
import { Transform } from '../components/Transform';
import { deterministicDistance as distance } from '@/utils/DeterministicMath';

/** Minerals further away than this belong to another base. */
const MAX_MINERAL_DISTANCE = 16;
const RALLY_GAP = 3;
/** From the front of a dock to where its ships wait. */
const ROADSTEAD = 6;

/**
 * Point a new building's units somewhere useful: bases send workers straight to
 * their minerals, everything else gathers its units next to the building.
 */
export function setDefaultRally(world: World, building: Building, position: Transform): void {
  const { x, y } = position;
  if (building.requiresWaterAdjacent) {
    const { x: outX, y: outY } = getAheadOfDock(position, building.width / 2 + ROADSTEAD);
    building.setRallyPoint(outX, outY);
    return;
  }
  if (trainsWorkers(building)) {
    let nearest: { id: number; x: number; y: number; gap: number } | null = null;
    for (const entity of world.getEntitiesWith('Resource', 'Transform')) {
      const resource = entity.get<Resource>('Resource')!;
      if (resource.resourceType !== 'minerals' || resource.isDepleted()) continue;
      const patch = entity.get<Transform>('Transform')!;
      const gap = distance(x, y, patch.x, patch.y);
      if (gap <= MAX_MINERAL_DISTANCE && (!nearest || gap < nearest.gap)) {
        nearest = { id: entity.id, x: patch.x, y: patch.y, gap };
      }
    }
    if (nearest) {
      building.setRallyPoint(nearest.x, nearest.y, nearest.id);
      return;
    }
  }
  building.setRallyPoint(x + building.width / 2 + RALLY_GAP, y);
}
