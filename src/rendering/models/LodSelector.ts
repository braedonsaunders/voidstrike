import * as THREE from 'three/webgpu';
import { getModelSize } from '@/data/models';
import { useUIStore } from '@/store/uiStore';
import type { DetailLevel } from './ModelLibrary';

/** Distances up to which the two better versions of a model are used, for a lens of 60 degrees. */
const LIMITS = [15, 46] as const;
/** In meters. What is smaller gets by with less detail at the same distance. */
const REFERENCE_SIZE = 3.2;
const SMALLEST_FACTOR = 0.45;
/** With few details, no more than this many get the best version of their model. */
const MOST_DETAILED = 6;
/** How much farther than a limit something has to be before its model changes back. */
const HYSTERESIS = 0.1;

/** A narrow lens brings things closer without the camera moving. */
export function getMagnification(camera: THREE.Camera): number {
  if (!(camera instanceof THREE.PerspectiveCamera)) return 1;
  return Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.tan(Math.PI / 6);
}

function getSizeFactor(modelId: string): number {
  const { length, width, height } = getModelSize(modelId);
  const size = Math.max(length, width, height);
  return THREE.MathUtils.clamp(size / REFERENCE_SIZE, SMALLEST_FACTOR, 1.5);
}

/** Picks a simpler version of a model the farther away an entity is. */
export class LodSelector {
  private readonly current = new Map<number, DetailLevel>();
  /** How many have got the best version in this frame. */
  private detailed = 0;

  /** Call before a frame. */
  public begin(): void {
    this.detailed = 0;
  }

  public select(
    camera: THREE.Camera,
    entityId: number,
    modelId: string,
    x: number,
    height: number,
    z: number
  ): DetailLevel {
    const { position } = camera;
    const { detailDistance } = useUIStore.getState().graphicsSettings;
    const distance =
      (Math.hypot(x - position.x, height - position.y, z - position.z) * getMagnification(camera)) /
      detailDistance /
      getSizeFactor(modelId);
    let level: number = this.current.get(entityId) ?? 0;
    while (level < 2 && distance > LIMITS[level] * (1 + HYSTERESIS)) level++;
    while (level > 0 && distance < LIMITS[level - 1] * (1 - HYSTERESIS)) level--;
    this.current.set(entityId, level as DetailLevel);
    // In the middle of a crowd, everybody is close
    if (level === 0 && detailDistance < 1 && ++this.detailed > MOST_DETAILED) return 1;
    return level as DetailLevel;
  }

  public forget(entityId: number): void {
    this.current.delete(entityId);
  }
}
