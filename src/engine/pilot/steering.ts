/**
 * How a unit moves that somebody steers in person.
 *
 * The simulation and the screen of whoever steers use the same rules: the screen cannot wait
 * for an answer, so it works out by itself where the unit will be.
 */

import {
  deterministicCos,
  deterministicMagnitude,
  deterministicSin,
} from '@/utils/DeterministicMath';

/**
 * - walk: goes in any direction and looks where it aims
 * - drive: has a throttle and a rudder, weight and grip, and aims somewhere else
 * - fly: the same as walking, but takes time to get going and to stop
 */
export type SteeringKind = 'walk' | 'drive' | 'fly';

/** What makes a tank feel different from a buggy, and both from a ship. */
export interface Drive {
  /** In radians per second, and how quickly it gets there. */
  turnRate: number;
  turnThrust: number;
  /** Share of the turn rate without moving: 1 for tracks, 0 for wheels. */
  pivot: number;
  /** How fast sliding sideways ends, per second, and the same with the handbrake on. */
  grip: number;
  slide: number;
  /** In meters per second, every second. */
  brakes: number;
  /** Backs up at this share of its speed. */
  reverse: number;
  /** Going backwards, the wheel turns it the other way. */
  hasWheels: boolean;
}

export interface SteeringSpec {
  kind: SteeringKind;
  /** In meters per second. */
  speed: number;
  acceleration: number;
  drive: Drive | null;
}

/** What whoever steers wants. */
export interface PilotInput {
  /** Where to go, as a direction on the ground no longer than 1. Not for those that drive. */
  moveX: number;
  moveY: number;
  /** For those that drive: -1 to 1, with 1 for ahead and for right. */
  throttle: number;
  rudder: number;
  isBraking: boolean;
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
  /** The same for help from above. */
  calls: number;
  /** Counts up, so that the screen knows what the simulation has heard of. */
  sequence: number;
}

/** The part of it that moves somebody. */
export type Course = Pick<
  PilotInput,
  'moveX' | 'moveY' | 'facing' | 'throttle' | 'rudder' | 'isBraking'
>;

export interface Motion {
  velocityX: number;
  velocityY: number;
  rotation: number;
  /** How fast the hull turns, in radians per second. */
  spin: number;
}

/** Aircraft that are steered in person answer faster than those sent across the map. */
const PILOT_THRUST = 2.4;
/** Engines pull this much harder from a standstill, and less and less towards full speed. */
const LAUNCH = { first: 1.5, last: 0.7 };
/** Share of the acceleration that slows down whoever takes their foot off. */
const COASTING = 0.42;
/** What the handbrake does to the speed, as a share of the brakes. Less with a foot down. */
const HANDBRAKE = 0.35;
const HANDBRAKE_DRIFT = 0.1;
/** Turns are tighter with it, and wider at full speed. */
const HANDBRAKE_TURN = 1.35;
const FAST_TURN = 0.68;
/** Share of the speed from which on a rudder works as it should. */
const FULL_RUDDER = 0.3;
/** Of what sliding takes away, this much goes on ahead. */
const CARRIED = 0.92;
/** The simulation takes larger steps than screens. Both add up the same small ones. */
const DRIVE_STEP = 1 / 60;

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
export function steer(motion: Motion, course: Course, spec: SteeringSpec, seconds: number): void {
  if (spec.drive) {
    const steps = Math.max(1, Math.round(seconds / DRIVE_STEP));
    for (let i = 0; i < steps; i++) drive(motion, course, spec, spec.drive, seconds / steps);
    return;
  }
  const most = spec.acceleration * (spec.kind === 'fly' ? PILOT_THRUST : 1) * seconds;
  approach(motion, course.moveX * spec.speed, course.moveY * spec.speed, most);
  motion.rotation = course.facing;
}

/** Speed along a hull and to its right. */
export function getWay({ velocityX, velocityY, rotation }: Motion): {
  along: number;
  aside: number;
} {
  const [x, y] = [deterministicCos(rotation), -deterministicSin(rotation)];
  return { along: velocityX * x + velocityY * y, aside: velocityY * x - velocityX * y };
}

export function setWay(motion: Motion, along: number, aside: number): void {
  const [x, y] = [deterministicCos(motion.rotation), -deterministicSin(motion.rotation)];
  motion.velocityX = x * along - y * aside;
  motion.velocityY = y * along + x * aside;
}

function drive(
  motion: Motion,
  { throttle, rudder, isBraking }: Course,
  { speed, acceleration }: SteeringSpec,
  hull: Drive,
  seconds: number
): void {
  let { along, aside } = getWay(motion);
  const before = deterministicMagnitude(along, aside);
  const share = Math.min(1, Math.abs(along) / Math.max(0.1, speed));

  const wanted = throttle * speed * (throttle < 0 ? hull.reverse : 1);
  let push = acceleration * COASTING;
  if (isBraking) push = hull.brakes * (wanted * along > 0 ? HANDBRAKE_DRIFT : HANDBRAKE);
  else if (wanted * along < 0) push = hull.brakes;
  else if (Math.abs(wanted) > Math.abs(along)) {
    push = acceleration * (LAUNCH.first + (LAUNCH.last - LAUNCH.first) * share);
  }
  const change = (isBraking ? 0 : wanted) - along;
  along += Math.max(-push * seconds, Math.min(push * seconds, change));

  // Tires bite and turn the way it slides into the way it points
  const pace = deterministicMagnitude(along, aside);
  aside /= 1 + (isBraking ? hull.slide : hull.grip) * seconds;
  const straight = Math.sqrt(Math.max(0, pace * pace - aside * aside));
  const kept = Math.abs(along) + (straight - Math.abs(along)) * CARRIED;
  if (Math.abs(along) > 0.3) along = along < 0 ? -kept : kept;
  // Corners must not make anybody faster
  const [now, most] = [deterministicMagnitude(along, aside), Math.max(speed, before)];
  if (now > most) [along, aside] = [(along * most) / now, (aside * most) / now];
  setWay(motion, along, aside);

  const way = hull.pivot + (1 - hull.pivot) * Math.min(1, share / FULL_RUDDER);
  const haste = 1 + (FAST_TURN - 1) * share;
  const side = hull.hasWheels && along < -0.2 ? 1 : -1;
  const turn = rudder * side * hull.turnRate * way * haste * (isBraking ? HANDBRAKE_TURN : 1);
  const twist = hull.turnThrust * seconds;
  motion.spin += Math.max(-twist, Math.min(twist, turn - motion.spin));
  motion.rotation = normalizeAngle(motion.rotation + motion.spin * seconds);
}

/** Something was in the way: only this share of the last step was possible. */
export function bump(motion: Motion, share: number): void {
  motion.velocityX *= share;
  motion.velocityY *= share;
}

const limit = (value: number): number => Math.max(-1, Math.min(1, value));

/** Other players could send anything. Null if it makes no sense. */
export function sanitizeInput(input: PilotInput): PilotInput | null {
  const { moveX, moveY, throttle, rudder, facing, aimX, aimY, sequence, targetId } = input;
  const dodges = Number.isSafeInteger(input.dodges) ? input.dodges : 0;
  const calls = Number.isSafeInteger(input.calls) ? input.calls : 0;
  const numbers = [moveX, moveY, throttle, rudder, facing, aimX, aimY, sequence];
  if (!numbers.every(Number.isFinite)) return null;
  const length = deterministicMagnitude(moveX, moveY);
  const share = length > 1 ? 1 / length : 1;
  return {
    moveX: moveX * share,
    moveY: moveY * share,
    throttle: limit(throttle),
    rudder: limit(rudder),
    isBraking: input.isBraking === true,
    facing: normalizeAngle(facing % (Math.PI * 2)),
    isFiring: input.isFiring === true,
    targetId: Number.isInteger(targetId) ? targetId : null,
    aimX,
    aimY,
    isPrecise: input.isPrecise === true,
    isBlocking: input.isBlocking === true,
    dodges,
    calls,
    sequence,
  };
}
