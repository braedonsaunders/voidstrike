import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cross,
  float,
  mix,
  positionGeometry,
  select,
  smoothstep,
  step,
  uniform,
  uv,
  varying,
  vec3,
  vec4,
} from 'three/tsl';
import { RENDER_ORDER } from '@/data/rendering.config';
import { getRoom, placeEffect } from './effects/sceneDepth';

const START_CAPACITY = 128;
const BAR_HEIGHT = 0.16;
const FLOATS_PER_SLOT = 4;
/** Bars closer than this are drawn smaller, in meters. */
const FULL_SIZE_FROM = 17;
const PATH_WIDTH = 0.11;

/** Instances that are listed again every frame, with two groups of four values each. */
class FrameList {
  public readonly geometry: THREE.InstancedBufferGeometry;
  private first!: THREE.InstancedBufferAttribute;
  private second!: THREE.InstancedBufferAttribute;
  private count = 0;

  constructor(shape: THREE.BufferGeometry) {
    this.geometry = new THREE.InstancedBufferGeometry();
    this.geometry.index = shape.index;
    for (const [name, values] of Object.entries(shape.attributes)) {
      this.geometry.setAttribute(name, values);
    }
    this.allocate(START_CAPACITY);
  }

  private allocate(capacity: number): void {
    const create = (old?: THREE.InstancedBufferAttribute): THREE.InstancedBufferAttribute => {
      const values = new Float32Array(capacity * FLOATS_PER_SLOT);
      if (old) values.set(old.array);
      return new THREE.InstancedBufferAttribute(values, FLOATS_PER_SLOT);
    };
    this.first = create(this.first);
    this.second = create(this.second);
    this.geometry.setAttribute('aFirst', this.first);
    this.geometry.setAttribute('aSecond', this.second);
  }

  public begin(): void {
    this.count = 0;
  }

  public add(...values: [number, number, number, number, number, number, number, number]): void {
    if (this.count === this.first.count) this.allocate(this.count * 2);
    const [a, b, c, d, e, f, g, h] = values;
    this.first.setXYZW(this.count, a, b, c, d);
    this.second.setXYZW(this.count, e, f, g, h);
    this.count++;
  }

  public end(): void {
    this.geometry.instanceCount = this.count;
    if (this.count === 0) return;
    for (const values of [this.first, this.second]) {
      values.clearUpdateRanges();
      values.addUpdateRange(0, this.count * FLOATS_PER_SLOT);
      values.needsUpdate = true;
    }
  }
}

/**
 * EntityOverlays - Rings under what is selected, bars for health and progress, and
 * dashed paths to where units are going.
 *
 * Everything is listed again every frame: `begin`, then whatever is to be shown,
 * then `end`.
 */
export class EntityOverlays {
  private readonly rings = new FrameList(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2));
  private readonly bars = new FrameList(new THREE.PlaneGeometry(1, 1));
  private readonly paths = new FrameList(new THREE.PlaneGeometry(1, 1));
  private readonly meshes: THREE.Mesh[];
  private readonly uTime = uniform(0);

  constructor(private readonly scene: THREE.Scene) {
    const ringMesh = new THREE.Mesh(this.rings.geometry, this.createRingMaterial());
    ringMesh.renderOrder = RENDER_ORDER.GROUND_EFFECT;
    const barMesh = new THREE.Mesh(this.bars.geometry, createBarMaterial());
    barMesh.renderOrder = RENDER_ORDER.UI;
    const pathMesh = new THREE.Mesh(this.paths.geometry, this.createPathMaterial());
    pathMesh.renderOrder = RENDER_ORDER.GLOW;
    this.meshes = [ringMesh, barMesh, pathMesh];
    for (const mesh of this.meshes) mesh.frustumCulled = false;
    scene.add(...this.meshes);
  }

  public begin(deltaSeconds: number): void {
    this.uTime.value += deltaSeconds;
    this.rings.begin();
    this.bars.begin();
    this.paths.begin();
  }

  public addRing(
    x: number,
    height: number,
    z: number,
    radius: number,
    { r, g, b }: THREE.Color
  ): void {
    this.rings.add(x, height, z, radius, r, g, b, 0);
  }

  /** `fill` is 0-1. */
  public addBar(
    x: number,
    height: number,
    z: number,
    width: number,
    fill: number,
    { r, g, b }: THREE.Color
  ): void {
    this.bars.add(x, height, z, width, r, g, b, fill);
  }

  /** A straight piece of a path. Dashes run from its start to its end. */
  public addPath(from: THREE.Vector3, to: THREE.Vector3, color: THREE.Color): void {
    this.paths.add(from.x, from.y, from.z, color.getHex(), to.x, to.y, to.z, 0);
  }

  public end(): void {
    this.rings.end();
    this.bars.end();
    this.paths.end();
  }

  private createRingMaterial(): THREE.Material {
    const place = attribute<'vec4'>('aFirst', 'vec4');
    const tint = varying(attribute<'vec4'>('aSecond', 'vec4'));
    const vRadius = varying(place.w);
    const material = new THREE.NodeMaterial();
    material.transparent = true;
    material.depthWrite = false;
    material.fog = false;
    material.vertexNode = Fn(() => {
      const world = place.xyz.add(positionGeometry.mul(place.w));
      return placeEffect(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(world, 1)));
    }, 'vec4')();
    material.fragmentNode = Fn(() => {
      const point = uv().sub(0.5).mul(2).toVar();
      const distance = point.length().mul(vRadius).toVar();
      // The line is as thick for a soldier as it is for a building
      const line = smoothstep(vRadius.sub(0.13), vRadius.sub(0.09), distance).mul(
        smoothstep(vRadius, vRadius.sub(0.04), distance)
      );
      const angle = point.y.atan(point.x);
      const segments = smoothstep(-0.75, -0.55, angle.mul(4).add(this.uTime.mul(0.7)).sin());
      const inner = smoothstep(vRadius.mul(0.55), vRadius, distance)
        .mul(step(distance, vRadius.sub(0.09)))
        .mul(0.05);
      const alpha = line
        .mul(segments)
        .add(inner)
        .mul(smoothstep(-0.45, -0.3, getRoom()));
      return vec4(tint.rgb.mul(mix(float(0.7), float(1.6), line)), alpha.mul(0.95));
    }, 'vec4')();
    return material;
  }

  private createPathMaterial(): THREE.Material {
    const from = attribute<'vec4'>('aFirst', 'vec4');
    const to = attribute<'vec4'>('aSecond', 'vec4');
    const way = to.xyz.sub(from.xyz);
    const length = way.length().max(0.001);
    // Six hexadecimal digits still fit into the number exactly
    const hex = from.w;
    const channels = vec3(hex.div(65536).floor(), hex.div(256).floor().mod(256), hex.mod(256)).div(
      255
    );
    const vColor = varying(channels);
    const vAlong = varying(positionGeometry.x.add(0.5).mul(length));

    const material = new THREE.NodeMaterial();
    material.transparent = true;
    material.depthWrite = false;
    material.fog = false;
    material.side = THREE.DoubleSide;
    material.vertexNode = Fn(() => {
      const along = way.div(length);
      const middle = from.xyz.add(way.mul(positionGeometry.x.add(0.5)));
      const across = cross(along, cameraPosition.sub(middle)).normalize();
      const world = middle.add(across.mul(positionGeometry.y).mul(PATH_WIDTH));
      return placeEffect(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(world, 1)));
    }, 'vec4')();
    material.fragmentNode = Fn(() => {
      const dash = smoothstep(0.42, 0.36, vAlong.sub(this.uTime.mul(1.6)).fract().sub(0.5).abs());
      const soft = smoothstep(0.5, 0.2, uv().y.sub(0.5).abs());
      return vec4(
        vColor.pow(2.2).mul(1.1),
        dash
          .mul(soft)
          .mul(0.6)
          .mul(smoothstep(-0.3, 0, getRoom()))
      );
    }, 'vec4')();
    return material;
  }

  public dispose(): void {
    for (const mesh of this.meshes) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }
}

function createBarMaterial(): THREE.Material {
  const place = attribute<'vec4'>('aFirst', 'vec4');
  const look = varying(attribute<'vec4'>('aSecond', 'vec4'));
  const vWidth = varying(place.w);
  const material = new THREE.NodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.depthTest = false;
  material.fog = false;
  material.vertexNode = Fn(() => {
    const center = cameraViewMatrix.mul(vec4(place.xyz, 1)).toVar();
    // From above, all are further away than this. Up close they would cover half of the view
    const corner = positionGeometry.xy.mul(center.z.negate().div(FULL_SIZE_FROM).min(1));
    center.x.addAssign(corner.x.mul(place.w));
    center.y.addAssign(corner.y.mul(BAR_HEIGHT));
    return cameraProjectionMatrix.mul(center);
  }, 'vec4')();
  material.fragmentNode = Fn(() => {
    const border = float(0.03);
    const x = uv().x.mul(vWidth);
    const y = uv().y.mul(BAR_HEIGHT);
    const isInside = step(border, x)
      .mul(step(x, vWidth.sub(border)))
      .mul(step(border, y))
      .mul(step(y, float(BAR_HEIGHT).sub(border)));
    const isFilled = step(uv().x, look.w).mul(isInside);
    // Ticks make it easier to compare how much is left
    const tick = smoothstep(0.03, 0.05, x.div(0.3).fract());
    const shine = mix(float(0.75), float(1.15), uv().y);
    const filled = look.rgb.mul(shine).mul(mix(float(0.6), float(1), tick));
    const empty = vec3(0.015, 0.017, 0.02);
    return vec4(select(isFilled.greaterThan(0.5), filled, empty), mix(float(0.7), 1, isFilled));
  }, 'vec4')();
  return material;
}
