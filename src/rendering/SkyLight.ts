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

const toVec3 = ({ r, g, b }: THREE.Color): THREE.Node<'vec3'> => vec3(r, g, b);

/**
 * The light that comes from everywhere but the sun, and what metal reflects.
 *
 * Paints a sky with a bright horizon, clouds and a glow around the sun, and
 * turns it into an environment map.
 */
export class SkyLight {
  private readonly target: THREE.RenderTarget;

  constructor(renderer: THREE.WebGPURenderer, scene: THREE.Scene, light: BiomeLight) {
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

    scene.environment = this.target.texture;
    scene.environmentIntensity = light.skyIntensity;
  }

  public dispose(): void {
    this.target.dispose();
  }
}
