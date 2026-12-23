/**
 * Building placement checks for the placement preview.
 *
 * The simulation has the final say; this answers the same question from what the
 * player can see, so the preview turns red before they click.
 */

import type { BuildingSite } from '@/data/maps/coast';
import type { GameCore } from '../core/GameCore';
import type { IWorldProvider } from '../ecs/IWorldProvider';

/** Resources keep this much ground around them free. */
const RESOURCE_CLEARANCE = 1.5;

interface Footprint {
  x: number;
  y: number;
}

export function canPlaceBuilding(
  game: GameCore,
  world: IWorldProvider,
  x: number,
  y: number,
  width: number,
  height: number,
  site?: BuildingSite
): boolean {
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  if (!game.isValidTerrainForBuilding(x, y, width, height, site)) return false;
  if (!game.isPositionClearOfDecorations(x, y, width, height)) return false;

  for (const entity of world.getEntitiesWith('Building', 'Transform')) {
    const other = entity.get<{ width: number; height: number; isFlying: boolean }>('Building');
    const position = entity.get<Footprint>('Transform');
    if (!other || !position || other.isFlying) continue;
    if (
      Math.abs(x - position.x) < halfWidth + other.width / 2 &&
      Math.abs(y - position.y) < halfHeight + other.height / 2
    ) {
      return false;
    }
  }

  for (const entity of world.getEntitiesWith('Resource', 'Transform')) {
    const position = entity.get<Footprint>('Transform');
    if (!position) continue;
    if (
      Math.abs(x - position.x) < halfWidth + RESOURCE_CLEARANCE &&
      Math.abs(y - position.y) < halfHeight + RESOURCE_CLEARANCE
    ) {
      return false;
    }
  }
  return true;
}
