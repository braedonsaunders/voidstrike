import * as THREE from 'three';
import { AssetManager } from '@/assets/AssetManager';

/**
 * Tells which units and buildings the camera can see.
 *
 * Something just outside the view still counts, since its shadow may fall into it.
 */
const SHADOW_MARGIN = 4;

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
  public isVisible(assetId: string, x: number, y: number, z: number): boolean {
    const height = AssetManager.getModelHeight(assetId);
    this.sphere.center.set(x, y + height / 2, z);
    this.sphere.radius =
      Math.max(AssetManager.getCachedVisualRadius(assetId), height / 2) + SHADOW_MARGIN;
    return this.frustum.intersectsSphere(this.sphere);
  }
}
