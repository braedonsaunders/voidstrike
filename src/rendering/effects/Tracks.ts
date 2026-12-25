import * as THREE from 'three/webgpu';
import {
  Fn,
  cameraProjectionMatrix,
  cameraViewMatrix,
  float,
  positionGeometry,
  select,
  smoothstep,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { RENDER_ORDER } from '@/data/rendering.config';
import { RingBuffer } from './RingBuffer';
import { getRoom, placeEffect } from './sceneDepth';

const CAPACITY = 5000;
const SLOTS = 3;
const LIFT = 0.05;
const SECONDS = 26;

/** What somebody leaves in the ground: chains, one foot, or toes with claws. */
export const TRACK = { chain: 0, foot: 1, claw: 2 } as const;

/** Tracks - Where everybody has walked and driven, for a while. One draw call. */
export class Tracks {
  private readonly buffer: RingBuffer;
  private readonly mesh: THREE.Mesh;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly getHeightAt: (x: number, y: number) => number
  ) {
    this.buffer = new RingBuffer(new THREE.PlaneGeometry(1, 1), CAPACITY, SLOTS);
    this.mesh = new THREE.Mesh(this.buffer.geometry, createMaterial(this.buffer));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = RENDER_ORDER.GROUND_DECAL - 1;
    scene.add(this.mesh);
  }

  /** `strength` is how dark it is at first, 0-1. Sizes are in meters. */
  public add(
    x: number,
    y: number,
    rotation: number,
    kind: number,
    length: number,
    width: number,
    strength: number
  ): void {
    const { getHeightAt } = this;
    const step = 0.4;
    const slopeX = (getHeightAt(x + step, y) - getHeightAt(x - step, y)) / (2 * step);
    const slopeY = (getHeightAt(x, y + step) - getHeightAt(x, y - step)) / (2 * step);
    // Nobody leaves tracks on a cliff
    if (Math.abs(slopeX) + Math.abs(slopeY) > 1.2) return;
    this.buffer.add([
      x,
      getHeightAt(x, y) + LIFT,
      y,
      this.buffer.time,
      slopeX,
      slopeY,
      rotation,
      kind,
      length,
      width,
      strength,
      Math.random(),
    ]);
  }

  public update(deltaSeconds: number): void {
    this.buffer.update(deltaSeconds);
  }

  public dispose(): void {
    this.scene.remove(this.mesh);
    this.buffer.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

function createMaterial(buffer: RingBuffer): THREE.Material {
  const [birth, ground, size] = buffer.slots;
  const progress = buffer.uTime.sub(birth.w).div(SECONDS);
  const isAlive = progress.greaterThanEqual(0).and(progress.lessThan(1));

  const material = new THREE.NodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.fog = false;
  material.side = THREE.DoubleSide;
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.OneFactor;
  material.blendDst = THREE.OneMinusSrcAlphaFactor;

  material.vertexNode = Fn(() => {
    const along = vec2(ground.z.cos(), ground.z.sin().negate());
    const corner = along
      .mul(positionGeometry.x.mul(size.x))
      .add(vec2(along.y.negate(), along.x).mul(positionGeometry.y.mul(size.y)));
    const rise = corner.dot(ground.xy);
    const world = birth.xyz.add(vec3(corner.x, rise, corner.y));
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(world, 1));
    return placeEffect(select(isAlive, clip, vec4(0, 0, -2, 1)));
  }, 'vec4')();

  const vKind = varying(ground.w);
  const vStrength = varying(size.z.mul(smoothstep(1, 0.45, progress)));
  const vLength = varying(size.x);

  material.fragmentNode = Fn(() => {
    const at = uv().sub(0.5).mul(2).toVar();
    const across = at.y.abs();
    const links = at.x.mul(vLength).mul(13).sin().mul(0.5).add(0.5);
    const chain = smoothstep(0.5, 0.56, across)
      .mul(smoothstep(1, 0.94, across))
      .mul(links.mul(0.7).add(0.3))
      .mul(smoothstep(1, 0.8, at.x.abs()));
    const blob = (x: number, y: number, a: number, b: number): THREE.Node<'float'> =>
      smoothstep(1, 0.55, at.sub(vec2(x, y)).div(vec2(a, b)).length());
    const foot = blob(0.32, 0, 0.62, 0.8).max(blob(-0.62, 0, 0.34, 0.62));
    const claw = blob(0.35, 0, 0.6, 0.2)
      .max(blob(0.2, 0.55, 0.5, 0.2))
      .max(blob(0.2, -0.55, 0.5, 0.2))
      .max(blob(-0.45, 0, 0.42, 0.42));
    const shape = select(vKind.lessThan(0.5), chain, select(vKind.lessThan(1.5), foot, claw));
    // Whoever stands in front of it hides it
    const isSeen = smoothstep(-0.4, -0.25, getRoom());
    const cover = shape.mul(vStrength).mul(isSeen);
    return vec4(vec3(0.05, 0.038, 0.028).mul(cover), cover.mul(float(1)));
  }, 'vec4')();
  return material;
}
