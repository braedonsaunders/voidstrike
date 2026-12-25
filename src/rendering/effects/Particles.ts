import * as THREE from 'three/webgpu';
import {
  Fn,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cross,
  exp,
  float,
  fract,
  max,
  mix,
  normalize,
  positionGeometry,
  select,
  smoothstep,
  sqrt,
  step,
  texture,
  uv,
  varying,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { RENDER_ORDER } from '@/data/rendering.config';
import { getNoiseTexture } from './noiseTexture';
import { PARTICLE_LOOKS, type ParticleLook, type ParticleType } from './particleLooks';
import { RingBuffer } from './RingBuffer';
import { getRoom, placeEffect } from './sceneDepth';

const CAPACITY = 24000;
const SLOTS = 6;

const DOWN_THE_BARREL = 0.001;

const random = (min: number, max: number): number => min + Math.random() * (max - min);

export interface EmitOptions {
  /** Where particles head, on average. Upwards if left out. */
  direction?: THREE.Vector3;
  /** 0 sends all of them in the same direction, 1 sends them everywhere. */
  spread?: number;
  /** Multiplies the size and speed. */
  scale?: number;
  /** Particles start within this distance of the position. */
  radius?: number;
  /** Replaces the colors of the look. */
  color?: THREE.Color;
}

const _direction = new THREE.Vector3();
const _start = new THREE.Color();
const _end = new THREE.Color();

/**
 * Particles - Fire, smoke, sparks, debris, tracers and beams.
 *
 * All of them are one draw call. The processor writes a particle once, when it
 * is emitted; the graphics card works out its flight, color and shape.
 */
export class Particles {
  private readonly buffer: RingBuffer;
  private readonly mesh: THREE.Mesh;
  private amount = 1;

  constructor(
    private readonly scene: THREE.Scene,
    sunDirection: THREE.Vector3
  ) {
    const quad = new THREE.PlaneGeometry(1, 1);
    this.buffer = new RingBuffer(quad, CAPACITY, SLOTS);
    this.mesh = new THREE.Mesh(this.buffer.geometry, createMaterial(this.buffer, sunDirection));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = RENDER_ORDER.GLOW;
    scene.add(this.mesh);
  }

  /** `amount` is relative to the usual number of particles. */
  public setAmount(amount: number): void {
    this.amount = amount;
  }

  public emit(
    type: ParticleType,
    position: THREE.Vector3,
    count: number,
    { direction, spread = 1, scale = 1, radius = 0, color }: EmitOptions = {}
  ): void {
    const look = PARTICLE_LOOKS[type];
    const wanted = count * this.amount;
    // A fraction of a particle is a chance of one
    const total = Math.floor(wanted) + (Math.random() < wanted % 1 ? 1 : 0);
    for (let i = 0; i < total; i++) {
      _direction.randomDirection();
      if (direction) {
        _direction.multiplyScalar(spread).add(direction);
      } else {
        _direction.y = Math.abs(_direction.y);
      }
      _direction.normalize().multiplyScalar(random(...look.speed) * scale);
      this.add(
        look,
        position.x + random(-radius, radius),
        position.y + random(0, radius),
        position.z + random(-radius, radius),
        _direction,
        random(...look.lifetime),
        random(...look.size) * scale,
        look.stretch,
        color
      );
    }
  }

  /** A streak that flies from one place to another. Returns how long it takes, in seconds. */
  public emitTracer(
    from: THREE.Vector3,
    to: THREE.Vector3,
    speed: number,
    color: THREE.Color,
    scale = 1
  ): number {
    const look = PARTICLE_LOOKS.tracer;
    _direction.subVectors(to, from);
    const seconds = _direction.length() / speed;
    _direction.setLength(speed);
    this.add(
      look,
      from.x,
      from.y,
      from.z,
      _direction,
      seconds,
      scale * look.size[0],
      look.stretch,
      color
    );
    return seconds;
  }

  /** A straight ray that lights up and fades. */
  public emitBeam(
    from: THREE.Vector3,
    to: THREE.Vector3,
    width: number,
    color: THREE.Color,
    seconds = PARTICLE_LOOKS.beam.lifetime[0]
  ): void {
    const look = PARTICLE_LOOKS.beam;
    _direction.subVectors(to, from);
    const length = _direction.length();
    // Beams stand still, but their direction is taken from their speed
    _direction.setLength(DOWN_THE_BARREL);
    this.add(
      look,
      (from.x + to.x) / 2,
      (from.y + to.y) / 2,
      (from.z + to.z) / 2,
      _direction,
      seconds,
      width,
      length / width,
      color
    );
  }

  private add(
    look: ParticleLook,
    x: number,
    y: number,
    z: number,
    velocity: THREE.Vector3,
    lifetime: number,
    size: number,
    stretch: number,
    color?: THREE.Color
  ): void {
    const start = color ? _start.copy(color).multiplyScalar(look.glow) : look.start;
    const end = color ? _end.copy(color).multiplyScalar(look.glow * 0.4) : look.end;
    const { shape, growth, gravity, drag, opacity, additive } = look;
    this.buffer.add([
      x,
      y,
      z,
      this.buffer.time,
      velocity.x,
      velocity.y,
      velocity.z,
      lifetime,
      size,
      size * growth,
      gravity,
      drag,
      start.r,
      start.g,
      start.b,
      shape,
      end.r,
      end.g,
      end.b,
      Math.random(),
      stretch,
      opacity,
      additive,
      0,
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

/** Size of a particle as a share of how far away it is. */
const LARGEST = 0.42;
/** Fades towards the eyes between these distances, in meters. Never in the view from above. */
const CLOSE_UP = [0.4, 3.2] as const;

function createMaterial(buffer: RingBuffer, sunDirection: THREE.Vector3): THREE.Material {
  const [birth, motion, body, start, end, extra] = buffer.slots;
  const age = buffer.uTime.sub(birth.w).toVar();
  const lifetime = motion.w;
  const progress = age.div(lifetime);
  const isAlive = progress.greaterThanEqual(0).and(progress.lessThan(1));

  const material = new THREE.NodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.side = THREE.DoubleSide;
  material.fog = false;
  // Colors come with their opacity applied, which lets fire add light while smoke covers it up
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.OneFactor;
  material.blendDst = THREE.OneMinusSrcAlphaFactor;

  material.vertexNode = Fn(() => {
    const drag = max(body.w, 0.001);
    const slowdown = exp(drag.mul(age).negate()).toVar();
    const travelled = motion.xyz.mul(slowdown.oneMinus().div(drag));
    const fall = vec3(0, body.z.mul(age).mul(age).mul(0.5), 0);
    const center = birth.xyz.add(travelled).add(fall).toVar();

    // Quick at first, like anything that expands into air
    const size = mix(body.x, body.y, sqrt(progress.clamp(0, 1))).toVar();
    // For those who stand next to it, no single spark may fill the view
    const away = cameraPosition.sub(center).length();
    size.assign(size.min(away.mul(LARGEST)));
    varyingProperty('float', 'vParticleDistance').assign(away);
    const corner = positionGeometry.xy;

    const angle = end.w
      .mul(Math.PI * 2)
      .add(end.w.sub(0.5).mul(age).mul(1.4))
      .toVar();
    const turned = vec2(
      corner.x.mul(angle.cos()).sub(corner.y.mul(angle.sin())),
      corner.x.mul(angle.sin()).add(corner.y.mul(angle.cos()))
    );
    const facing = cameraViewMatrix.mul(vec4(center, 1)).toVar();
    facing.addAssign(vec4(turned.mul(size), 0, 0));

    // Sparks and tracers are drawn along their way instead
    const heading = motion.xyz.mul(slowdown).add(vec3(0, body.z.mul(age), 0));
    const along = normalize(heading.add(vec3(0, 1e-6, 0))).toVar();
    const across = normalize(cross(along, cameraPosition.sub(center)));
    const streak = center
      .add(along.mul(corner.y).mul(size).mul(extra.x))
      .add(across.mul(corner.x).mul(size));

    const inView = select(extra.x.greaterThan(1), cameraViewMatrix.mul(vec4(streak, 1)), facing);
    // Dead particles end up behind the camera
    return placeEffect(select(isAlive, cameraProjectionMatrix.mul(inView), vec4(0, 0, -2, 1)));
  }, 'vec4')();

  const vProgress = varying(progress);
  const vStart = varying(start);
  const vEnd = varying(end);
  const vExtra = varying(extra);
  const vAway = varyingProperty('float', 'vParticleDistance');
  const noise = getNoiseTexture();
  const sun = vec3(...sunDirection.toArray());

  material.fragmentNode = Fn(() => {
    const fromCenter = uv().sub(0.5).mul(2).toVar();
    const distance = fromCenter.length().toVar();
    const seed = fract(vEnd.w.mul(vec2(17.3, 41.7)));
    const shape = vStart.w;

    // Clouds dissolve from the edges as they age
    const swirl = texture(noise, uv().mul(0.42).add(seed)).r;
    const wisps = texture(
      noise,
      uv()
        .mul(1.1)
        .sub(seed)
        .add(vec2(0, vProgress.mul(-0.3)))
    ).g;
    const density = swirl.mul(0.6).add(wisps.mul(0.6)).toVar();
    const threshold = mix(float(0.12), float(0.7), vProgress.mul(vProgress));
    const cloud = smoothstep(
      threshold,
      threshold.add(0.6),
      density.mul(smoothstep(1, 0.1, distance)).mul(1.5)
    );
    const spot = smoothstep(1, 0, distance).pow(2);
    const chunk = step(distance.add(density.mul(0.5)), 0.85);

    const isCloud = shape.lessThan(0.5);
    const isChunk = shape.greaterThan(1.5);
    const mask = select(isCloud, cloud, select(isChunk, chunk, spot)).toVar();
    const fade = smoothstep(1, 0.55, vProgress).mul(smoothstep(0, 0.04, vProgress));
    const alpha = mask
      .mul(select(isCloud, fade.mul(0.5).add(0.5), fade))
      .mul(vExtra.y)
      .toVar();

    // The hottest parts of a fire are in the middle, where it is dense
    const heat = vProgress.add(distance.mul(0.35)).sub(density.sub(0.5).mul(1.3)).clamp(0, 1);
    const color = mix(vStart.rgb, vEnd.rgb, select(isCloud, heat, vProgress)).toVar();
    const bulge = normalize(vec3(fromCenter.x, fromCenter.y, 0.6).add(density.sub(0.5)));
    const lit = bulge.y.mul(sun.y).add(bulge.x.mul(sun.x)).mul(0.5).add(0.65);
    color.mulAssign(mix(lit, float(1), vExtra.z));

    // Clouds sink into what they touch instead of being cut off by it
    const softness = select(isCloud, float(0.9), float(0.12));
    const soft = alpha.mul(smoothstep(0, softness, getRoom().add(softness.mul(0.25))));
    // Right in front of the eyes, light would leave nothing else to be seen
    const near = smoothstep(CLOSE_UP[0], CLOSE_UP[1], vAway);
    const dimmed = mix(float(1), near.mul(0.88).add(0.12), vExtra.z).mul(near.mul(0.5).add(0.5));
    return vec4(color.mul(soft), soft.mul(vExtra.z.oneMinus())).mul(dimmed);
  }, 'vec4')();
  return material;
}
