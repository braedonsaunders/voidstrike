import * as THREE from 'three/webgpu';
import { float, vec2, vec3 } from 'three/tsl';

/** Gravity makes long waves run faster than short ones. In meters per second squared. */
const GRAVITY = 9.8;

interface Wave {
  /** In meters. */
  length: number;
  height: number;
  /** Where it runs to, in radians. */
  heading: number;
}

/** From several directions, so that no pattern repeats before anybody's eyes. */
const WAVES: readonly Wave[] = [
  { length: 19, height: 0.085, heading: 0.35 },
  { length: 12.3, height: 0.06, heading: 1.15 },
  { length: 7.9, height: 0.04, heading: -0.35 },
  { length: 5.1, height: 0.024, heading: 0.8 },
];

const TERMS = WAVES.map(({ length, height, heading }) => {
  const k = (2 * Math.PI) / length;
  return {
    x: Math.cos(heading) * k,
    y: Math.sin(heading) * k,
    speed: Math.sqrt(GRAVITY * k),
    height,
  };
});

/** Waves lose their height this far from the shore, in meters. */
export const CALM_SHORE = 6;

export interface Swell {
  /** Above the water at rest. */
  height: number;
  slopeX: number;
  slopeY: number;
}

/** Where the water is, for whatever floats on it. The same as in the shader. */
export function getSwell(x: number, y: number, time: number, share: number, target: Swell): Swell {
  target.height = target.slopeX = target.slopeY = 0;
  for (const wave of TERMS) {
    const phase = x * wave.x + y * wave.y - time * wave.speed;
    const slope = Math.cos(phase) * wave.height * share;
    target.height += Math.sin(phase) * wave.height * share;
    target.slopeX += slope * wave.x;
    target.slopeY += slope * wave.y;
  }
  return target;
}

/** Height and both slopes, at a place on the ground. */
export function getSwellNode(
  ground: THREE.Node<'vec2'>,
  time: THREE.Node<'float'>,
  share: THREE.Node<'float'>
): THREE.Node<'vec3'> {
  let total: THREE.Node<'vec3'> = vec3(0);
  for (const { x, y, speed, height } of TERMS) {
    const phase = ground.dot(vec2(x, y)).sub(time.mul(speed));
    const slope = phase.cos().mul(height);
    total = total.add(vec3(phase.sin().mul(height), slope.mul(x), slope.mul(y)));
  }
  return total.mul(float(share));
}
