import * as THREE from 'three/webgpu';
import {
  Fn,
  dot,
  float,
  max,
  mix,
  mx_fractal_noise_float,
  normalWorldGeometry,
  pow,
  smoothstep,
  vec3,
  vec4,
} from 'three/tsl';
import type { BiomeLight } from './Biomes';

const SIMPLE_GRAY = 0.6;
const SIMPLE_STRENGTH = 1.75;

const toVec3 = ({ r, g, b }: THREE.Color): THREE.Node<'vec3'> => vec3(r, g, b);

/**
 * The light that comes from everywhere but the sun, and what metal reflects.
 *
 * Paints a sky with a bright horizon, clouds and a glow around the sun, and
 * turns it into an environment map.
 */
export class SkyLight {
  private readonly target: THREE.RenderTarget;
  /** Takes the place of the painted sky where that would cost too much. */
  private readonly simple: THREE.HemisphereLight;

  constructor(
    renderer: THREE.WebGPURenderer,
    private readonly scene: THREE.Scene,
    light: BiomeLight
  ) {
    const sunDirection = vec3(...new THREE.Vector3(...light.sunDirection).normalize().toArray());
    const zenith = toVec3(new THREE.Color(light.skyColor));
    const horizon = toVec3(new THREE.Color(light.horizonColor));
    const ground = toVec3(new THREE.Color(light.groundColor));
    const sun = toVec3(new THREE.Color(light.sunColor));

    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
    material.colorNode = Fn(() => {
      const direction = normalWorldGeometry.negate().normalize().toVar();
      const height = direction.y;
      const above = mix(horizon, zenith, pow(max(height, 0), float(0.45)));
      const cloud = smoothstep(
        -0.1,
        0.5,
        mx_fractal_noise_float(direction.xz.div(max(height, 0.08)).mul(0.7), 4)
      ).mul(smoothstep(0.02, 0.3, height));
      const sky = mix(above, horizon.mul(1.5), cloud.mul(0.55)).toVar();
      const towardsSun = max(dot(direction, sunDirection), 0);
      sky.addAssign(sun.mul(pow(towardsSun, float(24)).mul(1.5)));
      sky.addAssign(sun.mul(pow(towardsSun, float(400)).mul(14)));
      return vec4(mix(ground, sky, smoothstep(-0.06, 0.04, height)), 1);
    }, 'vec4')();

    const sky = new THREE.Scene();
    const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 64, 32), material);
    sky.add(dome);
    const generator = new THREE.PMREMGenerator(renderer);
    this.target = generator.fromScene(sky, 0.01, 0.1, 100);
    generator.dispose();
    dome.geometry.dispose();
    material.dispose();

    scene.environmentIntensity = light.skyIntensity;
    // Measured to look the same on the ground, without anything to be reflected
    const overhead = new THREE.Color(light.horizonColor).lerp(new THREE.Color(light.skyColor), 0.5);
    const { r, g, b } = overhead;
    const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    overhead.lerp(new THREE.Color(gray, gray, gray), SIMPLE_GRAY);
    this.simple = new THREE.HemisphereLight(
      overhead,
      light.groundColor,
      light.skyIntensity * SIMPLE_STRENGTH
    );
    this.setDetail(true);
  }

  public setDetail(isFull: boolean): void {
    this.scene.environment = isFull ? this.target.texture : null;
    if (isFull) this.simple.removeFromParent();
    else this.scene.add(this.simple);
  }

  /** For what is drawn somewhere else in the same light. */
  public get texture(): THREE.Texture {
    return this.target.texture;
  }

  public dispose(): void {
    this.simple.removeFromParent();
    this.simple.dispose();
    this.target.dispose();
  }
}
