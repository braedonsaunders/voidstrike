import * as THREE from 'three/webgpu';
import {
  Fn,
  float,
  hash,
  instanceIndex,
  mix,
  positionView,
  sin,
  smoothstep,
  time,
  uniform,
  uv,
  vec3,
} from 'three/tsl';
import type { WeatherType } from './Biomes';

interface WeatherLook {
  count: number;
  color: number;
  /** Above 1 it glows. */
  brightness: number;
  size: number;
  /** Meters per second. */
  velocity: [x: number, y: number, z: number];
  /** How far particles sway, in meters. */
  sway: number;
  opacity: number;
  /** How often particles blink, per second. */
  flicker: number;
}

const LOOKS: Record<Exclude<WeatherType, 'none'>, WeatherLook> = {
  snow: {
    count: 3000,
    color: 0xffffff,
    brightness: 0.9,
    size: 0.11,
    velocity: [1.2, -2.6, 0.5],
    sway: 0.6,
    opacity: 0.8,
    flicker: 0,
  },
  dust: {
    count: 900,
    color: 0xe8cfa0,
    brightness: 0.7,
    size: 0.09,
    velocity: [3.2, 0.1, 1.1],
    sway: 0.9,
    opacity: 0.35,
    flicker: 0,
  },
  embers: {
    count: 1400,
    color: 0xff7a2a,
    brightness: 6,
    size: 0.07,
    velocity: [0.7, 1.5, 0.3],
    sway: 0.8,
    opacity: 0.95,
    flicker: 1.3,
  },
  spores: {
    count: 1200,
    color: 0xd8f0a0,
    brightness: 1.2,
    size: 0.07,
    velocity: [0.3, 0.18, 0.2],
    sway: 1.2,
    opacity: 0.55,
    flicker: 0.15,
  },
  fireflies: {
    count: 500,
    color: 0xffe28a,
    brightness: 2.2,
    size: 0.06,
    velocity: [0.2, 0.05, 0.25],
    sway: 1.8,
    opacity: 0.7,
    flicker: 0.4,
  },
};

/** The particles fill a box that follows the camera. */
const BOX = new THREE.Vector3(110, 26, 110);

/**
 * Weather - Snow, embers, pollen and dust in the air.
 *
 * Positions follow from the time alone, so the graphics card does everything.
 */
export class Weather {
  public readonly sprites: THREE.Sprite;
  private readonly uFocus = uniform(new THREE.Vector3());
  private readonly look: WeatherLook;

  constructor(type: Exclude<WeatherType, 'none'>) {
    this.look = LOOKS[type];
    const { color, brightness, size, velocity, sway, opacity, flicker } = this.look;
    const { r, g, b } = new THREE.Color(color).multiplyScalar(brightness);
    const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
    const seed = vec3(
      hash(instanceIndex),
      hash(float(instanceIndex).add(7919)),
      hash(float(instanceIndex).add(15485))
    );

    const box = vec3(BOX.x, BOX.y, BOX.z);
    material.positionNode = Fn(() => {
      const phase = seed.mul(Math.PI * 2);
      const swaying = sin(time.mul(seed.yzx.mul(0.6).add(0.4)).add(phase)).mul(sway);
      const moved = seed
        .mul(box)
        .add(vec3(...velocity).mul(time))
        .add(swaying);
      const origin = this.uFocus.sub(vec3(BOX.x * 0.5, BOX.y * 0.1, BOX.z * 0.5));
      // Leaving the box on one side means entering it on the other
      return moved.sub(origin).div(box).fract().mul(box).add(origin);
    }, 'vec3')();
    material.scaleNode = seed.x.mul(0.8).add(0.6).mul(size);
    material.colorNode = vec3(r, g, b);

    const blink = flicker
      ? mix(
          float(0.15),
          float(1),
          sin(time.mul(flicker * Math.PI * 2).add(seed.z.mul(40)))
            .mul(0.5)
            .add(0.5)
        )
      : float(1);
    const round = smoothstep(0.5, 0.1, uv().sub(0.5).length());
    // Right in front of the camera they would be as large as houses
    const distance = positionView.z.negate();
    material.opacityNode = round
      .mul(opacity)
      .mul(blink)
      .mul(smoothstep(6, 16, distance));

    this.sprites = new THREE.Sprite(material);
    this.sprites.count = this.look.count;
    this.sprites.frustumCulled = false;
    this.sprites.renderOrder = 80;
  }

  /** `amount` is relative to the usual number of particles. */
  public setAmount(amount: number): void {
    this.sprites.count = Math.round(this.look.count * amount);
    this.sprites.visible = this.sprites.count > 0;
  }

  public update(focus: THREE.Vector3): void {
    this.uFocus.value.copy(focus);
  }

  public dispose(): void {
    this.sprites.removeFromParent();
    this.sprites.material.dispose();
  }
}
