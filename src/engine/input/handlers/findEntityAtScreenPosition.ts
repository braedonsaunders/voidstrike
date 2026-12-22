import type { IEntity, IWorldProvider } from '@/engine/ecs/IWorldProvider';
import type { RTSCamera } from '@/rendering/Camera';
import { pickEntity } from '../picking';

export function findEntityAtScreenPosition(
  world: IWorldProvider | null | undefined,
  screenX: number,
  screenY: number,
  camera: RTSCamera | null | undefined
): IEntity | null {
  if (!world || !camera) return null;
  const heightAt = camera.getTerrainHeightFunction();
  return pickEntity(world, screenX, screenY, {
    toScreen: (x, y, height) => camera.worldToScreen(x, y, height),
    heightAt: (x, y) => heightAt?.(x, y) ?? 0,
  });
}
