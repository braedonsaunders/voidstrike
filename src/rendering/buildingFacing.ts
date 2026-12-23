import * as THREE from 'three/webgpu';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { getBuildingSite } from '@/data/maps/coast';

const UP = new THREE.Vector3(0, 1, 0);

/** Models face +X. Their fronts look better towards the camera. */
export const BUILDING_HEADING = -Math.PI / 2;
export const FACING = new THREE.Quaternion().setFromAxisAngle(UP, BUILDING_HEADING);

const _facing = new THREE.Quaternion();

/** Docks look out to sea, all others towards the camera. Valid until the next call. */
export function getFacing(buildingId: string, rotation: number): THREE.Quaternion {
  const definition = BUILDING_DEFINITIONS[buildingId];
  if (!definition || getBuildingSite(definition) !== 'coast') return FACING;
  return _facing.setFromAxisAngle(UP, rotation);
}
