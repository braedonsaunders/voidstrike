import type * as THREE from 'three/webgpu';
import { getUnitLook } from '@/data/looks';
import { getAltitude, getModelSize, MODELS } from '@/data/models';
import type { Building } from '@/engine/components/Building';
import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { IEntity } from '@/engine/ecs/IWorldProvider';

/**
 * The middle of a unit or building where it is drawn, which for aircraft is high above where
 * it stands. Returns how large it is, in meters across.
 */
export function getAnchor(
  entity: IEntity,
  getHeightAt: (x: number, y: number) => number,
  point: THREE.Vector3
): number {
  const { x, y } = entity.get<Transform>('Transform')!;
  const unit = entity.get<Unit>('Unit');
  const look = unit && getUnitLook(unit);
  const id = look?.modelId ?? entity.get<Building>('Building')?.buildingId ?? '';
  const { length, width, height } = getModelSize(id);
  const altitude = unit?.isFlying ? getAltitude(id) : (MODELS[id]?.hover ?? 0);
  const scale = look?.scale ?? 1;
  point.set(x, getHeightAt(x, y) + altitude + (look?.raise ?? 0) + height * scale * 0.5, y);
  return ((length + width) / 2) * scale;
}
