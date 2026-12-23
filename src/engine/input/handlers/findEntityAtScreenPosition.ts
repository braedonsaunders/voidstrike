import type { IEntity, IWorldProvider } from '@/engine/ecs/IWorldProvider';
import type { RTSCamera } from '@/rendering/Camera';
import { pickEntity } from '../picking';

export function findEntityAtScreenPosition(
  world: IWorldProvider | null | undefined,
  screenX: number,
  screenY: number,
  camera: RTSCamera | null | undefined,
  accept?: (entity: IEntity) => boolean
): IEntity | null {
  if (!world || !camera) return null;
  const heightAt = camera.getTerrainHeightFunction();
  const projection = {
    toScreen: (x: number, y: number, height: number) => camera.worldToScreen(x, y, height),
    heightAt: (x: number, y: number) => heightAt?.(x, y) ?? 0,
  };
  return pickEntity(world, screenX, screenY, projection, accept);
}
