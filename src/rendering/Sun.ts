import * as THREE from 'three/webgpu';
import { positionWorld, smoothstep, texture, time, uniform, vec2, float } from 'three/tsl';
import type { GraphicsQuality } from '@/data/graphicsSettings';
import type { BiomeLight } from './Biomes';
import { getNoiseTexture } from './effects/noiseTexture';
import { SHADOW_LAYER } from './layers';

interface ShadowQuality {
  mapSize: number;
  /** Softness of the edges, in texels. */
  radius: number;
  /** Shadows are drawn again after this many frames, or when the view moves. */
  interval: number;
  /** Farthest distance from the middle of the view that still gets shadows, in meters. */
  maxExtent: number;
}

const SHADOW_QUALITY: Record<Exclude<GraphicsQuality, 'off'>, ShadowQuality> = {
  low: { mapSize: 1024, radius: 1, interval: 3, maxExtent: 45 },
  medium: { mapSize: 2048, radius: 1.5, interval: 2, maxExtent: 65 },
  high: { mapSize: 3072, radius: 2, interval: 1, maxExtent: 90 },
  ultra: { mapSize: 4096, radius: 2.5, interval: 1, maxExtent: 120 },
};

/** Below 1, so that units can still be made out in the shade. */
const SHADOW_STRENGTH = 0.86;
const SUN_DISTANCE = 120;
/** Extents are rounded up to a multiple of this, so that zooming does not make shadows swim. */
const EXTENT_STEP = 8;
/** The covered area is a little larger than the view, for shadows that reach into it. */
const EXTENT_MARGIN = 6;

/** Of the picture they come from, which repeats. In meters. */
const CLOUD_SIZE = 520;
const CLOUD_SPEED = 0.0016;

export interface ViewBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * Sun - The main light, its shadows, and the shadows of drifting clouds.
 *
 * A strategy game only ever shows a patch of ground from above, so the whole
 * shadow map is spent on exactly that patch.
 */
export class Sun {
  public readonly light: THREE.DirectionalLight;
  private readonly direction: THREE.Vector3;
  private readonly toLight = new THREE.Matrix4();
  private readonly fromLight = new THREE.Matrix4();
  private quality: ShadowQuality | null = null;
  private frame = 0;
  private extent = 0;
  private readonly center = new THREE.Vector3(Infinity, 0, 0);

  constructor(scene: THREE.Scene, settings: BiomeLight) {
    this.direction = new THREE.Vector3(...settings.sunDirection).normalize();
    this.light = new THREE.DirectionalLight(settings.sunColor, settings.sunIntensity);
    this.light.castShadow = true;
    this.light.shadow.autoUpdate = false;
    this.light.shadow.camera.layers.enable(SHADOW_LAYER);
    this.light.shadow.intensity = SHADOW_STRENGTH;
    this.light.shadow.bias = -0.0004;
    this.light.position.copy(this.direction).multiplyScalar(SUN_DISTANCE);

    // Shadows of clouds passing by, which break up large areas of even ground
    const drift = vec2(time.mul(CLOUD_SPEED), time.mul(CLOUD_SPEED * 0.6));
    const clouds = texture(getNoiseTexture(), positionWorld.xz.div(CLOUD_SIZE).add(drift)).level(
      float(0)
    ).r;
    const shade = smoothstep(0.5, 0.86, clouds).mul(settings.cloudShade);
    const color = uniform(this.light.color).mul(uniform(settings.sunIntensity));
    (this.light as THREE.DirectionalLight & { colorNode: THREE.Node }).colorNode = color.mul(
      float(1).sub(shade)
    );

    this.toLight.lookAt(this.direction, new THREE.Vector3(), THREE.Object3D.DEFAULT_UP);
    this.toLight.invert();
    this.fromLight.copy(this.toLight).invert();
    scene.add(this.light, this.light.target);
  }

  public getDirection(): THREE.Vector3 {
    return this.direction;
  }

  public setShadowQuality(quality: GraphicsQuality): void {
    this.quality = quality === 'off' ? null : SHADOW_QUALITY[quality];
    this.light.castShadow = this.quality !== null;
    if (!this.quality) return;
    const { shadow } = this.light;
    shadow.radius = this.quality.radius;
    shadow.mapSize.setScalar(this.quality.mapSize);
    this.extent = 0;
  }

  /** Point the shadow map at the visible ground, or the part of it around the focus. */
  public update(view: ViewBounds, focus: THREE.Vector3): void {
    if (!this.quality) return;
    const { mapSize, maxExtent, interval } = this.quality;
    // The view can reach to the horizon
    const minX = Math.max(view.minX, focus.x - maxExtent);
    const maxX = Math.min(view.maxX, focus.x + maxExtent);
    const minZ = Math.max(view.minZ, focus.z - maxExtent);
    const maxZ = Math.min(view.maxZ, focus.z + maxExtent);
    const halfDiagonal = Math.hypot(maxX - minX, maxZ - minZ) / 2;
    const wanted = Math.min(maxExtent, halfDiagonal + EXTENT_MARGIN);
    const extent = Math.ceil(wanted / EXTENT_STEP) * EXTENT_STEP;

    // Moving by whole texels keeps the edges of shadows still while the camera moves
    const texel = (extent * 2) / mapSize;
    const center = new THREE.Vector3((minX + maxX) / 2, focus.y, (minZ + maxZ) / 2);
    center.applyMatrix4(this.toLight);
    center.x = Math.round(center.x / texel) * texel;
    center.y = Math.round(center.y / texel) * texel;
    center.applyMatrix4(this.fromLight);

    const { shadow } = this.light;
    const isNewView = extent !== this.extent || center.distanceToSquared(this.center) > 1e-6;
    if (extent !== this.extent) {
      this.extent = extent;
      const { camera } = shadow;
      camera.left = camera.bottom = -extent;
      camera.right = camera.top = extent;
      camera.near = 1;
      camera.far = SUN_DISTANCE + extent * 2;
      camera.updateProjectionMatrix();
      // One texel off the surface stops it from shading itself
      shadow.normalBias = texel * 1.2;
    }
    if (isNewView) {
      this.center.copy(center);
      this.light.target.position.copy(center);
      this.light.position.copy(center).addScaledVector(this.direction, SUN_DISTANCE);
      this.light.target.updateMatrixWorld();
      this.light.updateMatrixWorld();
    }
    this.frame++;
    if (isNewView || this.frame % interval === 0) shadow.needsUpdate = true;
  }

  public dispose(): void {
    this.light.removeFromParent();
    this.light.target.removeFromParent();
    this.light.dispose();
  }
}
