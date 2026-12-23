import type * as THREE from 'three/webgpu';
import { instancedBufferAttribute } from 'three/tsl';

/**
 * Four consecutive values of every instance, as a vector for shaders.
 *
 * Not a "dynamic" attribute, although the values change: three.js sends the whole
 * buffer of those to the graphics card in every frame that has nothing new.
 */
export function interleavedAttribute(
  buffer: THREE.InstancedInterleavedBuffer,
  offset: number
): THREE.Node<'vec4'> {
  return instancedBufferAttribute<'vec4'>(buffer, 'vec4', buffer.stride, offset);
}
