import * as THREE from 'three/webgpu';
import { positionPrevious } from 'three/tsl';

/**
 * Whether this pass writes how far everything moved since the previous frame. The
 * temporal filter needs that to find what a pixel showed before.
 */
export function needsMotion(builder: THREE.NodeBuilder): boolean {
  return (builder as unknown as { needsPreviousData: () => boolean }).needsPreviousData();
}

/** For things that shaders put into the world, where they then stay. */
export class SteadyMaterial extends THREE.MeshStandardNodeMaterial {
  public override setupPosition(builder: THREE.NodeBuilder): THREE.Node<'vec3'> {
    const position = super.setupPosition(builder) as THREE.Node<'vec3'>;
    if (needsMotion(builder)) positionPrevious.assign(position);
    return position;
  }
}
