/** Whether attackers get close enough to targets on the other side of a shore. */

import { getCombatRadius } from '@/data/unitDimensions';
import { isSea } from '@/data/maps/coast';
import { deterministicDistance } from '@/utils/DeterministicMath';
import type { Unit } from '../components/Unit';
import type { IGameInstance } from '../core/IGameInstance';
import { getRecastNavigation } from '../pathfinding/RecastNavigation';

/**
 * Soldiers do not hunt ships that are far out, nor do ships hunt what stands inland:
 * they would only get stuck at the shore.
 */
export function canGetInRange(
  game: IGameInstance,
  attacker: Unit,
  target: { x: number; y: number },
  targetRadius: number
): boolean {
  const { movementDomain: domain, isFlying, collisionRadius, attackRange } = attacker;
  if (isFlying || domain === 'air' || domain === 'amphibious') return true;
  const terrain = game.getTerrainGrid();
  if (!terrain || isSea(terrain, target.x, target.y) === (domain === 'water')) return true;

  const recast = getRecastNavigation();
  if (!recast.isReady()) return true;
  const reach = attackRange + getCombatRadius(collisionRadius) + targetRadius;
  const closest = recast.findNearestPoint(target.x, target.y, domain, reach);
  return (
    closest !== null && deterministicDistance(closest.x, closest.y, target.x, target.y) <= reach
  );
}
