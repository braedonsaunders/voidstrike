import type { Building } from '../components/Building';
import type { Selectable } from '../components/Selectable';
import type { World } from '../ecs/World';

/** The first of these buildings that a player has not finished, or null when all of them stand. */
export function findMissingBuilding(
  world: World,
  playerId: string,
  requirements: readonly string[] | undefined
): string | null {
  if (!requirements || requirements.length === 0) return null;
  const finished = new Set<string>();
  for (const entity of world.getEntitiesWith('Building', 'Selectable')) {
    const building = entity.get<Building>('Building')!;
    if (entity.get<Selectable>('Selectable')!.playerId !== playerId) continue;
    if (building.isComplete()) finished.add(building.buildingId);
  }
  return requirements.find((id) => !finished.has(id)) ?? null;
}
