import * as THREE from 'three/webgpu';
import { float, positionGeometry, select, smoothstep, vec3 } from 'three/tsl';
import type { Gait, ModelSize } from '@/data/models';

/**
 * How creatures move. They have no skeleton: the graphics card swings whatever
 * hangs below the hips, beats wings and lets tentacles drift, all from four
 * numbers per creature. See `GaitPlayer` for what they are.
 */
export function deformCreature(
  position: THREE.Node<'vec3'>,
  play: THREE.Node<'vec4'>,
  gait: Gait,
  { length, width, height }: ModelSize
): THREE.Node<'vec3'> {
  const { x, y, z } = positionGeometry;
  const [phase, effort, lunge, idle] = [play.x, play.y, play.z, play.w];
  const share = y.div(height);
  const side: THREE.Node<'float'> = select(z.greaterThan(0), float(1), float(0));
  let offset: THREE.Node<'vec3'> = vec3(
    0,
    idle
      .sin()
      .mul(0.014 * height)
      .mul(share.saturate()),
    0
  );
  let limb: THREE.Node<'float'> = float(0);

  if (gait.legs) {
    const { hips, inner, stride, lift, pairs = 2 } = gait.legs;
    // The belly hangs low too, but between the legs
    limb = smoothstep(hips, hips * 0.35, share).mul(
      smoothstep((inner * width) / 4, (inner * width) / 2, z.abs())
    );
    // Legs that are next to each other never move together
    const step =
      pairs === 2
        ? select(x.greaterThan(0), float(Math.PI), float(0))
        : x.div(length).mul(Math.PI * pairs);
    const angle = phase.add(step).add(side.mul(Math.PI)).toVar();
    const reach = limb.mul(effort);
    offset = offset.add(vec3(angle.sin().mul(stride), angle.cos().max(0).mul(lift), 0).mul(reach));
    const sway = phase
      .mul(2)
      .sin()
      .mul(lift * 0.22);
    offset = offset.add(vec3(0, sway.mul(effort).mul(limb.oneMinus()), 0));
  }
  if (gait.wings) {
    const { from, beat } = gait.wings;
    const tip = z
      .abs()
      .sub((from * width) / 2)
      .max(0)
      .toVar();
    offset = offset.add(vec3(0, phase.sin().mul(beat).mul(tip), 0));
  }
  if (gait.tentacles) {
    const { below, drift } = gait.tentacles;
    const depth = smoothstep(below, 0, share);
    const wave = idle
      .mul(1.3)
      .add(y.mul(5 / height))
      .add(z.mul(2));
    offset = offset.add(vec3(wave.sin(), 0, wave.mul(0.8).cos()).mul(depth).mul(drift));
  }
  if (gait.tail) {
    const { from, beat } = gait.tail;
    const back = float(from - 0.5)
      .sub(x.div(length))
      .max(0)
      .toVar();
    offset = offset.add(vec3(0, phase.sub(back.mul(5)).sin().mul(back).mul(beat), 0));
  }

  if (gait.swim) {
    const { beat, isWhale } = gait.swim;
    // The head hardly moves, and every part follows the one in front of it
    const back = float(0.5).sub(x.div(length)).saturate().toVar();
    const wave = phase
      .sub(back.mul(4))
      .sin()
      .mul(back.mul(back))
      .mul(beat)
      .mul(effort.mul(0.6).add(0.4));
    offset = offset.add(isWhale ? vec3(0, wave, 0) : vec3(0, 0, wave));
  }

  // Throws itself forward to bite, with its feet on the ground
  const body = limb.oneMinus().mul(lunge);
  offset = offset.add(vec3(body.mul(0.16 * length), body.mul(x).mul(-0.16), 0));
  return position.add(offset);
}

const FOLLOW_SECONDS = 0.12;
const IDLE_PER_SECOND = 2.2;
const BITE_SECONDS = 0.45;

/** Where a creature is in its movements. */
export class GaitPlayer {
  private phase: number;
  private effort = 0;
  private bite = 1;
  private idle: number;

  constructor(
    private readonly gait: Gait,
    /** So that a brood does not move in step. */
    offset: number
  ) {
    this.phase = offset * 2 * Math.PI;
    this.idle = offset * 2 * Math.PI;
  }

  public update(deltaSeconds: number, speed: number, attacksPerSecond: number): void {
    const { legs, swim, beatsPerSecond = 1 } = this.gait;
    // Feet stay where they touch the ground for half of each step
    if (legs) this.phase += (speed * deltaSeconds * Math.PI) / (2 * legs.stride);
    else {
      const haste = swim ? 1 + speed * 0.3 : 1;
      this.phase += deltaSeconds * 2 * Math.PI * beatsPerSecond * haste;
    }
    this.idle += deltaSeconds * IDLE_PER_SECOND;
    const target = Math.min(1, speed / 1.2);
    this.effort += (target - this.effort) * (1 - Math.exp(-deltaSeconds / FOLLOW_SECONDS));

    this.bite += deltaSeconds / BITE_SECONDS;
    if (attacksPerSecond > 0 && this.bite > 1 / (attacksPerSecond * BITE_SECONDS)) this.bite = 0;
  }

  /** Bites at once, for somebody who does not wait for its turn. */
  public strike(): void {
    this.bite = 0;
  }

  /** Step, how much it moves its legs, how far it lunges, and breath. */
  public write(target: Float32Array, offset: number): void {
    target[offset] = this.phase;
    target[offset + 1] = this.effort;
    target[offset + 2] = this.bite < 1 ? Math.sin(this.bite * Math.PI) ** 2 : 0;
    target[offset + 3] = this.idle;
  }
}
