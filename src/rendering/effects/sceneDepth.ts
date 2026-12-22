import * as THREE from 'three/webgpu';
import {
  cameraFar,
  cameraNear,
  perspectiveDepthToViewZ,
  screenUV,
  texture,
  varyingProperty,
} from 'three/tsl';

const depth = texture(new THREE.DepthTexture(1, 1));

/** Has to be the depth of the solid part of the picture that effects are laid over. */
export function setSceneDepth(source: THREE.Texture): void {
  depth.value = source;
}

const vDistance = varyingProperty('float', 'vEffectDistance');

/** Vertex shaders of effects return their position through this, for `getRoom` to work. */
export function placeEffect(clipPosition: THREE.Node<'vec4'>): THREE.Node<'vec4'> {
  const position = clipPosition.toVar();
  vDistance.assign(position.w);
  return position;
}

/**
 * Meters between an effect and the surface behind it, or less than 0 where the
 * surface is in front. Effects are drawn on their own, so nothing else hides them.
 */
export function getRoom(): THREE.Node<'float'> {
  const surface = perspectiveDepthToViewZ(depth.sample(screenUV).r, cameraNear, cameraFar);
  return surface.negate().sub(vDistance);
}
