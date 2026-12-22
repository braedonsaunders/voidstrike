import type * as THREE from 'three/webgpu';
import { instancedDynamicBufferAttribute } from 'three/tsl';

/** Four consecutive values of every instance, as a vector for shaders. */
export function interleavedAttribute(
  buffer: THREE.InstancedInterleavedBuffer,
  offset: number
): THREE.Node<'vec4'> {
  return instancedDynamicBufferAttribute<'vec4'>(buffer, 'vec4', buffer.stride, offset);
}
