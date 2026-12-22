/** Finding out what is under the mouse pointer. */

import type { Building } from '../components/Building';
import type { Health } from '../components/Health';
import type { Selectable } from '../components/Selectable';
import type { Transform } from '../components/Transform';
import type { IEntity, IWorldProvider } from '../ecs/IWorldProvider';
import { AssetManager } from '@/assets/AssetManager';

export interface ScreenProjection {
  toScreen: (x: number, y: number, height: number) => { x: number; y: number } | null;
  heightAt: (x: number, y: number) => number;
}

/** Small units stay clickable from far away. */
const MIN_UNIT_RADIUS_PX = 16;
const UNIT_SLACK = 1.25;
const RESOURCE_RADIUS = 1.3;

interface Target {
  rank: number;
  radius: number;
  height: number;
  minPixels: number;
}

/** Units come before the buildings they stand in front of, and those before resources. */
function describe(entity: IEntity): Target | null {
  const lift = entity.get<Selectable>('Selectable')?.visualHeight ?? 0;

  const unit = entity.get<{ unitId: string }>('Unit');
  if (unit) {
    const radius = Math.max(0.6, AssetManager.getCachedVisualRadius(unit.unitId)) * UNIT_SLACK;
    const height = lift + AssetManager.getModelHeight(unit.unitId) / 2;
    return { rank: 3, radius, height, minPixels: MIN_UNIT_RADIUS_PX };
  }
  const building = entity.get<Building>('Building');
  if (building) {
    const radius = Math.max(building.width, building.height) * 0.6;
    const height = lift + AssetManager.getModelHeight(building.buildingId) / 3;
    return { rank: 2, radius, height, minPixels: 0 };
  }
  if (entity.has('Resource')) {
    return { rank: 1, radius: RESOURCE_RADIUS, height: 0.5, minPixels: MIN_UNIT_RADIUS_PX };
  }
  return null;
}

/** The entity shown at a point on the screen, or null. */
export function pickEntity(
  world: IWorldProvider,
  screenX: number,
  screenY: number,
  { toScreen, heightAt }: ScreenProjection,
  accept: (entity: IEntity) => boolean = () => true
): IEntity | null {
  let best: { entity: IEntity; rank: number; closeness: number } | null = null;

  for (const entity of world.getEntitiesWith('Transform')) {
    const target = describe(entity);
    if (!target || (best && target.rank < best.rank)) continue;
    if (entity.get<Health>('Health')?.isDead() || !accept(entity)) continue;

    const { x, y } = entity.get<Transform>('Transform')!;
    const height = heightAt(x, y) + target.height;
    const center = toScreen(x, y, height);
    const edge = toScreen(x + target.radius, y, height);
    if (!center || !edge) continue;

    const radius = Math.max(target.minPixels, Math.hypot(edge.x - center.x, edge.y - center.y));
    const closeness = Math.hypot(center.x - screenX, center.y - screenY) / radius;
    if (closeness > 1) continue;
    if (!best || target.rank > best.rank || closeness < best.closeness) {
      best = { entity, rank: target.rank, closeness };
    }
  }
  return best?.entity ?? null;
}
