import * as THREE from 'three/webgpu';
import { useUIStore } from '@/store/uiStore';
import type { DetailLevel } from './ModelLibrary';

/** Distances up to which the two better versions of a model are used, for a lens of 60 degrees. */
const LIMITS = [15, 46] as const;
/** How much farther than a limit something has to be before its model changes back. */
const HYSTERESIS = 0.1;

/** A narrow lens brings things closer without the camera moving. */
export function getMagnification(camera: THREE.Camera): number {
  if (!(camera instanceof THREE.PerspectiveCamera)) return 1;
  return Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.tan(Math.PI / 6);
}

/** Picks a simpler version of a model the farther away an entity is. */
export class LodSelector {
  private readonly current = new Map<number, DetailLevel>();

  public select(
    camera: THREE.Camera,
    entityId: number,
    x: number,
    height: number,
    z: number
  ): DetailLevel {
    const { position } = camera;
    const distance =
      (Math.hypot(x - position.x, height - position.y, z - position.z) * getMagnification(camera)) /
      useUIStore.getState().graphicsSettings.detailDistance;
    let level: number = this.current.get(entityId) ?? 0;
    while (level < 2 && distance > LIMITS[level] * (1 + HYSTERESIS)) level++;
    while (level > 0 && distance < LIMITS[level - 1] * (1 - HYSTERESIS)) level--;
    this.current.set(entityId, level as DetailLevel);
    return level as DetailLevel;
  }

  public forget(entityId: number): void {
    this.current.delete(entityId);
  }
}
