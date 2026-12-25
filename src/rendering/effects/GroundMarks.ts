import * as THREE from 'three/webgpu';
import {
  Fn,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cross,
  float,
  mix,
  normalize,
  positionGeometry,
  select,
  smoothstep,
  sqrt,
  texture,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { RENDER_ORDER } from '@/data/rendering.config';
import { getNoiseTexture } from './noiseTexture';
import { RingBuffer } from './RingBuffer';
import { getRoom, placeEffect } from './sceneDepth';

const CAPACITY = 1500;
const SLOTS = 4;
/** Marks lie this far above the ground, so that they do not sink into it. */
const LIFT = 0.08;

const EMBERS = new THREE.Color(0xff6a20);
const NO_GLOW = new THREE.Color(0);
const SOOT = vec3(0.012, 0.01, 0.009);
const BLOOD = vec3(0.045, 0.006, 0.01);

const SHAPE = { ring: 0, scorch: 1, target: 2 } as const;

export interface RingOptions {
  color: THREE.Color;
  /** Radius when it appears and when it is gone. */
  from: number;
  to: number;
  seconds: number;
  /** Warnings blink, and faster towards the end. */
  isWarning?: boolean;
  /** Dashed, for the places units are sent to. */
  isTarget?: boolean;
  /** Of an explosion. On water, there are real ones. */
  isWave?: boolean;
}

/**
 * GroundMarks - Scorch marks, shockwaves, and rings that show where something
 * is going to happen. One draw call for all of them.
 */
export class GroundMarks {
  private readonly buffer: RingBuffer;
  private readonly mesh: THREE.Mesh;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly getHeightAt: (x: number, y: number) => number,
    /** Nothing stays on water. Tells whether there is any, and makes it splash. */
    private readonly splash: (x: number, y: number, radius: number) => boolean = () => false
  ) {
    this.buffer = new RingBuffer(new THREE.PlaneGeometry(2, 2), CAPACITY, SLOTS);
    this.mesh = new THREE.Mesh(this.buffer.geometry, createMaterial(this.buffer));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = RENDER_ORDER.GROUND_DECAL;
    scene.add(this.mesh);
  }

  /** `height` lifts the ring off the ground, for flying units. */
  public addRing(x: number, y: number, options: RingOptions, height = 0): void {
    const { color, from, to, seconds, isWarning, isTarget, isWave } = options;
    if (isWave && height === 0 && this.splash(x, y, 0)) return;
    const shape = isTarget ? SHAPE.target : SHAPE.ring;
    this.add(x, y, height, seconds, from, to, shape, isWarning ? 1 : 0, color);
  }

  /** Burnt ground that glows for a moment and fades over the seconds given. */
  public addScorch(
    x: number,
    y: number,
    radius: number,
    seconds: number,
    glow: THREE.Color = EMBERS
  ): void {
    if (this.splash(x, y, radius)) return;
    this.add(x, y, 0, seconds, radius, radius, SHAPE.scorch, 0, glow);
  }

  /** What is left of a creature. */
  public addBlood(x: number, y: number, radius: number, seconds: number): void {
    if (this.splash(x, y, radius)) return;
    this.add(x, y, 0, seconds, radius, radius, SHAPE.scorch, 0, NO_GLOW, 1);
  }

  private add(
    x: number,
    y: number,
    height: number,
    seconds: number,
    from: number,
    to: number,
    shape: number,
    blink: number,
    color: THREE.Color,
    blood = 0
  ): void {
    const { getHeightAt } = this;
    // Marks lean with the slope they are on
    const step = Math.max(0.5, Math.min(to, 2));
    const slopeX = (getHeightAt(x + step, y) - getHeightAt(x - step, y)) / (2 * step);
    const slopeY = (getHeightAt(x, y + step) - getHeightAt(x, y - step)) / (2 * step);
    const isFlying = height > 0;
    this.buffer.add([
      x,
      getHeightAt(x, y) + height + LIFT,
      y,
      this.buffer.time,
      isFlying ? 0 : slopeX,
      isFlying ? 0 : slopeY,
      seconds,
      shape,
      from,
      to,
      blink,
      Math.random(),
      color.r,
      color.g,
      color.b,
      blood,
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
  const [birth, ground, size, tint] = buffer.slots;
  const age = buffer.uTime.sub(birth.w);
  const progress = age.div(ground.z);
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
    const radius = mix(size.x, size.y, sqrt(progress.clamp(0, 1)));
    const alongX = normalize(vec3(1, ground.x, 0));
    const alongZ = normalize(vec3(0, ground.y, 1));
    const lift = normalize(cross(alongZ, alongX)).mul(0.02);
    const corner = positionGeometry.xy.mul(radius);
    const world = birth.xyz.add(alongX.mul(corner.x)).add(alongZ.mul(corner.y)).add(lift);
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(world, 1));
    return placeEffect(select(isAlive, clip, vec4(0, 0, -2, 1)));
  }, 'vec4')();

  const vProgress = varying(progress);
  const vAge = varying(age);
  const vGround = varying(ground);
  const vSize = varying(size);
  const vTint = varying(tint);

  material.fragmentNode = Fn(() => {
    const point = uv().sub(0.5).mul(2).toVar();
    const distance = point.length().toVar();
    const shape = vGround.w;
    const fade = vProgress.oneMinus();

    const blink = vAge.mul(vProgress.mul(20).add(6)).sin().mul(0.4).add(0.5);
    const strength = select(vSize.z.greaterThan(0.5), blink, fade);
    const band = smoothstep(0.86, 0.93, distance).mul(smoothstep(1, 0.95, distance));
    const inner = smoothstep(0.2, 1, distance)
      .mul(smoothstep(1, 0.98, distance))
      .mul(0.12);
    const ring = band.add(inner);
    const dashes = smoothstep(-0.2, 0.2, point.y.atan(point.x).mul(4).add(vAge.mul(3)).sin());
    const target = band.mul(dashes).add(smoothstep(0.16, 0.1, distance));

    const noise = texture(
      getNoiseTexture(),
      uv()
        .mul(0.6)
        .add(vec2(vSize.w, vSize.w.mul(7)))
    );
    const burnt = smoothstep(1, 0.35, distance.add(noise.r.sub(0.5).mul(0.9))).toVar();
    const embers = smoothstep(0.62, 0.8, noise.g)
      .mul(burnt)
      .mul(smoothstep(2.5, 0, vAge));

    const isScorch = shape.equal(SHAPE.scorch);
    const line = select(shape.equal(SHAPE.target), target, ring).mul(strength);
    const light = select(isScorch, embers.mul(4), line.mul(2.2));
    const cover = select(isScorch, burnt.mul(smoothstep(1, 0.6, vProgress)).mul(0.75), float(0));
    // The ground is never quite flat, so marks may lie a little below it
    const isSeen = smoothstep(-0.45, -0.3, getRoom());
    const stain = mix(SOOT, BLOOD, vTint.w);
    return vec4(stain.mul(cover).add(vTint.rgb.mul(light)), cover).mul(isSeen);
  }, 'vec4')();
  return material;
}
