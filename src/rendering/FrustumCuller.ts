import * as THREE from 'three/webgpu';
import { getModelRadius, getModelSize } from '@/data/models';

/** Something just outside the view still counts, since its shadow may fall into it. */
const SHADOW_MARGIN = 4;

/** Tells which units and buildings the camera can see. */
export class FrustumCuller {
  private readonly frustum = new THREE.Frustum();
  private readonly projection = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere();

  /** Take over the camera's view. Call once per frame, before any queries. */
  public update(camera: THREE.Camera): void {
    camera.updateMatrixWorld();
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projection, camera.coordinateSystem);
  }

  /** Whether a model standing at this point is in view. Uses Three.js axes (y is up). */
  public isVisible(modelId: string, x: number, y: number, z: number): boolean {
    const { height } = getModelSize(modelId);
    this.sphere.center.set(x, y + height / 2, z);
    this.sphere.radius = Math.max(getModelRadius(modelId), height / 2) + SHADOW_MARGIN;
    return this.frustum.intersectsSphere(this.sphere);
  }
}
