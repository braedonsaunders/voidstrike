import * as THREE from 'three/webgpu';
import {
  Fn,
  max,
  mix,
  positionWorld,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { MapData } from '@/data/maps';
import { getNoiseTexture } from '../effects/noiseTexture';

/** How far the fog reaches beyond the map, and how far into it. */
const OUTSIDE = 140;
const INSIDE = 9;
/** Sheets of fog on top of each other give it depth. */
const SHEETS = 5;
const SHEET_DISTANCE = 2.6;
/** Below the ground, because the map ends in a chasm that the fog fills. */
const LOWEST_SHEET = -7;
const DARKNESS = 0.16;
/** How much of the light at the bottom of chasms reaches the fog. */
const GLOW = 0.012;

/** The haze of the biome at night: dark, but not black. */
export function getBorderColor(haze: number): THREE.Color {
  return new THREE.Color(haze).multiplyScalar(DARKNESS);
}

/** Banks of drifting fog that hide where the map ends. */
export class TSLMapBorderFog {
  public readonly mesh = new THREE.Group();
  private readonly uTime = uniform(0);
  private readonly geometry: THREE.PlaneGeometry;
  private readonly materials: THREE.Material[] = [];

  constructor(
    { width, height }: MapData,
    haze: number,
    glow: { color: number; brightness: number }
  ) {
    this.geometry = new THREE.PlaneGeometry(width + OUTSIDE * 2, height + OUTSIDE * 2);
    this.geometry.rotateX(-Math.PI / 2);
    const light = new THREE.Color(glow.color).multiplyScalar(glow.brightness * GLOW);
    const color = getBorderColor(haze).add(light);
    for (let sheet = 0; sheet < SHEETS; sheet++) {
      const material = this.createMaterial(width, height, color, sheet);
      const plane = new THREE.Mesh(this.geometry, material);
      plane.position.set(width / 2, LOWEST_SHEET + sheet * SHEET_DISTANCE, height / 2);
      plane.renderOrder = 100 + sheet;
      this.materials.push(material);
      this.mesh.add(plane);
    }
  }

  private createMaterial(
    width: number,
    height: number,
    color: THREE.Color,
    sheet: number
  ): THREE.Material {
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    material.fog = false;
    material.colorNode = Fn(() => {
      const ground = positionWorld.xz;
      const beyond = max(
        max(ground.x.negate(), ground.x.sub(width)),
        max(ground.y.negate(), ground.y.sub(height))
      );
      const drift = vec2(this.uTime.mul(0.006 + sheet * 0.002), this.uTime.mul(0.004));
      const noise = getNoiseTexture();
      const billows = texture(
        noise,
        ground
          .div(95)
          .add(drift)
          .add(sheet * 0.31)
      )
        .r.mul(0.6)
        .add(texture(noise, ground.div(37).sub(drift.mul(1.7))).g.mul(0.4));
      // Higher sheets start farther out, which rounds the bank off
      const edge = beyond.add(billows.sub(0.5).mul(30)).sub(sheet * 2.5);
      const cover = smoothstep(-INSIDE, 14, edge);
      // Seen from a low angle, clouds far out would only be stripes
      const shape = mix(billows, 0.5, smoothstep(12, 60, beyond));
      const light = mix(0.55, 1.5, shape.mul(cover));
      return vec4(vec3(color.r, color.g, color.b).mul(light), cover.mul(0.85));
    }, 'vec4')();
    return material;
  }

  public update(gameTime: number): void {
    this.uTime.value = gameTime;
  }

  public dispose(): void {
    this.geometry.dispose();
    for (const material of this.materials) material.dispose();
  }
}
