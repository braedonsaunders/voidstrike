/**
 * How a unit moves that somebody steers in person.
 *
 * The simulation and the screen of whoever steers use the same rules: the screen cannot wait
 * for an answer, so it works out by itself where the unit will be.
 */

import {
  deterministicAtan2,
  deterministicCos,
  deterministicMagnitude,
  deterministicSin,
} from '@/utils/DeterministicMath';

/**
 * - walk: goes in any direction and looks where it aims
 * - drive: has to turn its hull first, and backs up rather than turning around
 * - fly: the same as walking, but takes time to get going and to stop
 */
export type SteeringKind = 'walk' | 'drive' | 'fly';

export interface SteeringSpec {
  kind: SteeringKind;
  /** In meters per second. */
  speed: number;
  acceleration: number;
  /** In radians per second, for those that drive. */
  turnRate: number;
}

/** What whoever steers wants. */
export interface PilotInput {
  /** Where to go, as a direction on the ground no longer than 1. */
  moveX: number;
  moveY: number;
  /** Where to look and aim, as an angle like `Transform.rotation`. */
  facing: number;
  isFiring: boolean;
  /** Who is in the crosshairs. */
  targetId: number | null;
  /** The place in the crosshairs. */
  aimX: number;
  aimY: number;
  /** Whether the crosshairs are on its head. */
  isPrecise: boolean;
  /** Holds up blades or claws. */
  isBlocking: boolean;
  /** How often somebody has asked for a dodge. */
  dodges: number;
  /** Counts up, so that the screen knows what the simulation has heard of. */
  sequence: number;
}

export interface Motion {
  velocityX: number;
  velocityY: number;
  rotation: number;
}

/** Aircraft that are steered in person answer faster than those sent across the map. */
const PILOT_THRUST = 2.4;
/** Below this share of a full turn away from it, driving ahead is quicker than backing up. */
const REVERSE_FROM = Math.PI * 0.62;
/** Backing up is slower. */
const REVERSE_SPEED = 0.6;

export function normalizeAngle(angle: number): number {
  let result = angle;
  while (result > Math.PI) result -= Math.PI * 2;
  while (result < -Math.PI) result += Math.PI * 2;
  return result;
}

/** Changes a speed towards another one, by a limited amount. */
function approach(motion: Motion, x: number, y: number, most: number): void {
  const dx = x - motion.velocityX;
  const dy = y - motion.velocityY;
  const distance = deterministicMagnitude(dx, dy);
  const share = distance <= most ? 1 : most / distance;
  motion.velocityX += dx * share;
  motion.velocityY += dy * share;
}

/** Moves on by one step. Where that leads to is up to whoever asks. */
export function steer(
  motion: Motion,
  input: Pick<PilotInput, 'moveX' | 'moveY' | 'facing'>,
  spec: SteeringSpec,
  seconds: number
): void {
  const { moveX, moveY } = input;
  if (spec.kind !== 'drive') {
    const thrust = spec.kind === 'fly' ? PILOT_THRUST : 1;
    approach(motion, moveX * spec.speed, moveY * spec.speed, spec.acceleration * thrust * seconds);
    motion.rotation = input.facing;
    return;
  }

  const wanted = deterministicMagnitude(moveX, moveY);
  let speed = 0;
  if (wanted > 0.01) {
    let off = normalizeAngle(deterministicAtan2(-moveY, moveX) - motion.rotation);
    const isReversing = Math.abs(off) > REVERSE_FROM;
    if (isReversing) off = normalizeAngle(off + Math.PI);
    const turn = Math.min(Math.abs(off), spec.turnRate * seconds);
    motion.rotation = normalizeAngle(motion.rotation + (off < 0 ? -turn : turn));
    const grip = Math.max(0, deterministicCos(Math.abs(off) - turn));
    speed = spec.speed * wanted * grip * (isReversing ? -REVERSE_SPEED : 1);
  }
  // Tracks and keels do not slide sideways
  const forwardX = deterministicCos(motion.rotation);
  const forwardY = -deterministicSin(motion.rotation);
  const current = motion.velocityX * forwardX + motion.velocityY * forwardY;
  const most = spec.acceleration * seconds;
  const change = Math.max(-most, Math.min(most, speed - current));
  motion.velocityX = forwardX * (current + change);
  motion.velocityY = forwardY * (current + change);
}

/** Other players could send anything. Null if it makes no sense. */
export function sanitizeInput(input: PilotInput): PilotInput | null {
  const { moveX, moveY, facing, aimX, aimY, sequence, targetId } = input;
  const dodges = Number.isSafeInteger(input.dodges) ? input.dodges : 0;
  if (![moveX, moveY, facing, aimX, aimY, sequence].every(Number.isFinite)) return null;
  const length = deterministicMagnitude(moveX, moveY);
  const share = length > 1 ? 1 / length : 1;
  return {
    moveX: moveX * share,
    moveY: moveY * share,
    facing: normalizeAngle(facing % (Math.PI * 2)),
    isFiring: input.isFiring === true,
    targetId: Number.isInteger(targetId) ? targetId : null,
    aimX,
    aimY,
    isPrecise: input.isPrecise === true,
    isBlocking: input.isBlocking === true,
    dodges,
    sequence,
  };
}
