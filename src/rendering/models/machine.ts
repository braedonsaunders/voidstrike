import * as THREE from 'three/webgpu';
import { positionGeometry, smoothstep, step, vec2, vec4 } from 'three/tsl';
import type { Machine, ModelSize } from '@/data/models';

type Float = THREE.Node<'float'>;
type Vec4 = THREE.Node<'vec4'>;

/** Turns a point or direction around an upright axis, by `angle` where `share` is 1. */
function turn(value: Vec4, [x, z]: readonly [number, number], angle: Float, share: Float): Vec4 {
  // Directions have no place, so the pivot must not move them
  const pivotX = value.w.mul(x);
  const pivotZ = value.w.mul(z);
  const [dx, dz] = [value.x.sub(pivotX), value.z.sub(pivotZ)];
  const [cos, sin] = [angle.mul(share).cos(), angle.mul(share).sin()];
  return vec4(
    dx.mul(cos).add(dz.mul(sin)).add(pivotX),
    value.y,
    dz.mul(cos).sub(dx.mul(sin)).add(pivotZ),
    value.w
  );
}

/**
 * Moves the parts of a machine: turrets, wheels and dishes. The models are of one
 * piece, but parts can be told apart by where they are. `value` is a position or,
 * with 0 as its last component, a direction. See `MachinePlayer` for `play`.
 */
export function moveMachine(
  value: Vec4,
  play: Vec4,
  time: Float,
  { turret, spin, wheels }: Machine,
  { height }: ModelSize
): Vec4 {
  const { x, y, z } = positionGeometry;
  let moved = value;
  if (wheels) {
    for (const axle of wheels.axles) {
      const away = vec2(x.sub(axle), y.sub(wheels.height)).length();
      const isWheel = step(away, wheels.radius).mul(step(wheels.inner, z.abs()));
      const angle = play.z.div(wheels.radius).negate().mul(isWheel);
      const dx = moved.x.sub(moved.w.mul(axle));
      const dy = moved.y.sub(moved.w.mul(wheels.height));
      const [cos, sin] = [angle.cos(), angle.sin()];
      moved = vec4(
        dx.mul(cos).sub(dy.mul(sin)).add(moved.w.mul(axle)),
        dx.mul(sin).add(dy.mul(cos)).add(moved.w.mul(wheels.height)),
        moved.z,
        moved.w
      ).toVar();
    }
  }
  if (spin) {
    const away = vec2(x.sub(spin.pivot[0]), z.sub(spin.pivot[1])).length();
    const isPart = step(spin.above * height, y).mul(step(away, spin.reach));
    moved = turn(moved, spin.pivot, time.mul(spin.turnsPerSecond * Math.PI * 2), isPart).toVar();
  }
  if (turret) {
    const isPart = step(turret.above * height, y);
    const forward = turret.facesBack ? -1 : 1;
    // The barrel slides back into the turret with every shot
    const along = x.sub(turret.pivot[0]).mul(forward);
    const kick = smoothstep(turret.barrelFrom, turret.barrelFrom + 0.2, along)
      .mul(isPart)
      .mul(play.y)
      .mul(-0.22 * forward);
    moved = vec4(moved.x.add(kick.mul(moved.w)), moved.yzw).toVar();
    moved = turn(moved, turret.pivot, play.x, isPart).toVar();
  }
  return moved;
}

/** Radians per second. */
const TURRET_SPEED = 4.5;
/** How long a turret keeps pointing at what it shot at. */
const AIM_SECONDS = 1.6;
const RECOIL_SECONDS = 0.16;

export function getAngleBetween(from: number, to: number): number {
  const difference = (to - from) % (Math.PI * 2);
  if (difference > Math.PI) return difference - Math.PI * 2;
  if (difference < -Math.PI) return difference + Math.PI * 2;
  return difference;
}

/** Where the turret and the wheels of one machine are. */
export class MachinePlayer {
  private yaw = 0;
  private aim = 0;
  private aimedFor = Infinity;
  private travelled = 0;
  /** 1 at the moment of a shot. */
  public recoil = 0;

  constructor(private readonly turnOffset = 0) {}

  /** `angle` is a direction in the world, like the heading of units. */
  public shootAt(angle: number): void {
    this.aimAt(angle);
    this.recoil = 1;
  }

  /** Somebody steers it, and it points where they look. */
  public aimAt(angle: number): void {
    this.aim = angle;
    this.aimedFor = 0;
  }

  public update(deltaSeconds: number, heading: number, speed: number): void {
    this.aimedFor += deltaSeconds;
    this.recoil *= Math.exp(-deltaSeconds / RECOIL_SECONDS);
    this.travelled += speed * deltaSeconds;
    const wanted = this.aimedFor < AIM_SECONDS ? this.aim - heading + this.turnOffset : 0;
    const step = TURRET_SPEED * deltaSeconds;
    this.yaw += THREE.MathUtils.clamp(getAngleBetween(this.yaw, wanted), -step, step);
  }

  /** Turret, recoil, and how far the wheels have rolled. */
  public write(target: Float32Array, offset: number): void {
    target[offset] = this.yaw;
    target[offset + 1] = this.recoil;
    target[offset + 2] = this.travelled;
    target[offset + 3] = 0;
  }
}
