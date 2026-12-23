/** What a click means for the units that are selected. */

import { isExtractor } from '@/data/factions';
import type { Building } from '@/engine/components/Building';
import type { Health } from '@/engine/components/Health';
import type { Selectable } from '@/engine/components/Selectable';
import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { IEntity, IWorldProvider } from '@/engine/ecs/IWorldProvider';
import type { RTSCamera } from '@/rendering/Camera';
import { findEntityAtScreenPosition } from './findEntityAtScreenPosition';

/**
 * Whether an order can be about something. The player's own units often stand in front of
 * what is meant, like workers at the minerals, and only count if the selected ones can board,
 * carry or repair them. Neither do the player's buildings that nobody can do anything for.
 */
function createOrderFilter(
  world: IWorldProvider,
  selectedIds: readonly number[],
  playerId: string
): (entity: IEntity) => boolean {
  const selected = selectedIds.flatMap((id) => world.getEntity(id)?.get<Unit>('Unit') ?? []);
  const canBoard = selected.some(({ isFlying, isNaval }) => !isFlying && !isNaval);
  const canRepair = selected.some((unit) => unit.canRepair);
  const hasWorkers = selected.some((unit) => unit.isWorker);
  const hasInfantry = selected.some((unit) => unit.isBiological && !unit.isWorker);
  const areTransports = selected.length > 0 && selected.every((unit) => unit.isTransport);
  return (entity) => {
    if (entity.get<Selectable>('Selectable')?.playerId !== playerId) return true;
    if (selectedIds.includes(entity.id)) return false;
    const health = entity.get<Health>('Health');
    const isDamaged = !!health && health.current < health.max;
    const building = entity.get<Building>('Building');
    if (building) {
      // Also for the place that new workers are sent to
      if (isExtractor(building.buildingId)) return true;
      if (!building.isComplete()) return hasWorkers;
      return (isDamaged && canRepair) || (building.isBunker && hasInfantry);
    }
    const unit = entity.get<Unit>('Unit');
    if (!unit) return true;
    if (unit.isTransport && canBoard) return true;
    if (areTransports && !unit.isTransport && !unit.isFlying && !unit.isNaval) return true;
    return isDamaged && !!unit.isMechanical && canRepair;
  };
}

/** Workers closer than this to their minerals are at them, in meters. */
const AT_THE_MINERALS = 4.5;

/** What the selected units are sent to by a click, or null for the ground. */
export function findOrderTarget(
  world: IWorldProvider,
  position: { x: number; y: number },
  camera: RTSCamera,
  selectedIds: readonly number[],
  playerId: string
): IEntity | null {
  const { x, y } = position;
  const accept = createOrderFilter(world, selectedIds, playerId);
  const target = findEntityAtScreenPosition(world, x, y, camera, accept);
  if (target) return target;
  // Whoever points at somebody who is busy at the minerals means those
  const worker = findEntityAtScreenPosition(world, x, y, camera);
  const unit = worker?.get<Unit>('Unit');
  if (!worker || unit?.state !== 'gathering' || unit.gatherTargetId === null) return null;
  const patch = world.getEntity(unit.gatherTargetId) ?? null;
  const [at, place] = [worker, patch].map((entity) => entity?.get<Transform>('Transform'));
  const isThere = !!at && !!place && Math.hypot(at.x - place.x, at.y - place.y) < AT_THE_MINERALS;
  return isThere ? patch : null;
}

/** The minerals or the geyser that workers sent to something would work at, or null. */
export function getGatherTarget(
  world: IWorldProvider,
  target: IEntity,
  playerId: string
): number | null {
  if (target.has('Resource')) return target.id;

  const building = target.get<Building>('Building');
  if (!building || !isExtractor(building.buildingId) || !building.isComplete()) return null;
  if (target.get<Selectable>('Selectable')?.playerId !== playerId) return null;
  const { x, y } = target.get<Transform>('Transform')!;
  const geyser = world.getEntitiesWith('Resource').find((entity) => {
    const position = entity.get<Transform>('Transform');
    return position && Math.abs(position.x - x) < 1.5 && Math.abs(position.y - y) < 1.5;
  });
  return geyser?.id ?? null;
}
