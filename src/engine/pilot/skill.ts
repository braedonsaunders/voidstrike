/**
 * What makes the difference between somebody who steers a unit well and one that is left to
 * itself. Nothing here comes for free: whoever only holds the trigger gets what the unit
 * would have done anyway.
 */

import { deterministicAtan2 } from '@/utils/DeterministicMath';
import { getWay, normalizeAngle, setWay, type Motion, type SteeringKind } from './steering';

/** - head: for whoever aims well. - rear: for whoever gets behind them */
export type WeakSpot = 'head' | 'rear';

export const PRECISE_DAMAGE = 2.2;
export const REAR_DAMAGE = 1.7;
/** Counts as the rear, on both sides of straight behind. In radians. */
const REAR_ANGLE = Math.PI * 0.36;

/** At full focus, shots do this much more. */
export const FOCUS_DAMAGE = 0.6;
/** For a weapon that fires once a second. Faster ones need more hits. */
const FOCUS_PER_HIT = 0.17;
const MISS_COSTS = 2;
const FOCUS_SECONDS = 3.5;
/** Every second after that. */
const FOCUS_FADE = 0.35;

interface Dodge {
  /** Of its usual speed, but never slower than so many meters per second. */
  times: number;
  least: number;
  seconds: number;
  cooldown: number;
}

const DODGES: Record<SteeringKind, Dodge> = {
  walk: { times: 2.6, least: 10, seconds: 0.26, cooldown: 2.4 },
  fly: { times: 2.4, least: 12, seconds: 0.32, cooldown: 2.8 },
  // A boost, which lasts and can be steered
  drive: { times: 1.55, least: 6, seconds: 1.1, cooldown: 4 },
};
/** Nothing hits somebody for this long after a dodge has begun. */
export const EVADE_SECONDS = 0.34;

/** Of those with blades and claws, while they hold them up. */
export const BLOCK_SPEED = 0.6;
export const BLOCK_DAMAGE = 0.35;
/** A block that begins at the last moment lets nothing through. */
export const PARRY_SECONDS = 0.28;
const PARRY_FOCUS = 0.22;

/** Share of its health that a unit gets back for a kill. */
export const KILL_HEAL = 0.16;
const KILL_FOCUS = 0.15;

export interface PilotSkill {
  /** 0-1. Grows with every hit, and shrinks with every miss. */
  focus: number;
  lastHitAt: number;
  /** How often its pilot has asked for a dodge so far. */
  dodges: number;
  /** The same for help from above. */
  calls: number;
  dodgeUntil: number;
  evadeUntil: number;
  dodgeReadyAt: number;
  dodgeX: number;
  dodgeY: number;
  /** Null while it does not block. */
  blockSince: number | null;
  /** Blows that came to nothing. */
  parries: number;
  kills: number;
  /** Who was run over last, and when. */
  rammed: Map<number, number>;
}

/** With blades or claws, which can also be held up. */
export const isMelee = (unit: { projectileType?: string | null }): boolean =>
  unit.projectileType === 'instant_melee';

export const createSkill = (dodges: number, calls = 0): PilotSkill => ({
  focus: 0,
  lastHitAt: 0,
  dodges,
  calls,
  dodgeUntil: 0,
  evadeUntil: 0,
  dodgeReadyAt: 0,
  dodgeX: 0,
  dodgeY: 0,
  blockSince: null,
  parries: 0,
  kills: 0,
  rammed: new Map(),
});

export const getDodge = (kind: SteeringKind): Dodge => DODGES[kind];

/** Which way a dodge goes: where somebody is going, or ahead. */
export function getDodgeDirection(
  input: { moveX: number; moveY: number },
  aheadX: number,
  aheadY: number
): { x: number; y: number } {
  const length = Math.sqrt(input.moveX * input.moveX + input.moveY * input.moveY);
  if (length < 0.1) return { x: aheadX, y: aheadY };
  return { x: input.moveX / length, y: input.moveY / length };
}

/** In meters per second, every second. */
const BOOST_THRUST = 26;

/**
 * Replaces the usual motion. The simulation and the screen both do it this way. Hulls get
 * faster along the way they point.
 */
export function dash(
  motion: Motion,
  kind: SteeringKind,
  speed: number,
  x: number,
  y: number,
  seconds: number
): void {
  const { times, least } = DODGES[kind];
  const pace = Math.max(least, speed * times);
  if (kind === 'drive') {
    const { along, aside } = getWay(motion);
    const isBack = getWay({ ...motion, velocityX: x, velocityY: y }).along < 0;
    const faster = Math.min(pace, Math.max(0, isBack ? -along : along) + BOOST_THRUST * seconds);
    setWay(motion, isBack ? -faster : faster, aside);
    return;
  }
  motion.velocityX = x * pace;
  motion.velocityY = y * pace;
}

const MACHINES_WITH_HEADS = new Set([
  'fabricator',
  'colossus',
  'acolyte',
  'shade',
  'arbiter',
  'aegis',
]);

/** Where to hurt something most. Whoever walks has a head, all other machines an engine. */
export function getWeakSpot(unitId: string, isBiological: boolean): WeakSpot {
  return isBiological || MACHINES_WITH_HEADS.has(unitId) ? 'head' : 'rear';
}

/** Whether `from` is behind something that looks along `rotation`. */
export function isBehind(
  from: { x: number; y: number },
  target: { x: number; y: number; rotation: number }
): boolean {
  const towards = deterministicAtan2(-(from.y - target.y), from.x - target.x);
  return Math.abs(normalizeAngle(towards - target.rotation)) > Math.PI - REAR_ANGLE;
}

export function noteShot(
  skill: PilotSkill,
  hit: 'miss' | 'hit' | 'weak',
  /** Between two shots, in seconds. */
  interval: number,
  gameTime: number
): void {
  const share = FOCUS_PER_HIT * Math.min(2, interval);
  if (hit === 'miss') {
    skill.focus = Math.max(0, skill.focus - share * MISS_COSTS);
    return;
  }
  skill.focus = Math.min(1, skill.focus + share * (hit === 'weak' ? 2 : 1));
  skill.lastHitAt = gameTime;
}

export function noteKill(skill: PilotSkill, gameTime: number): void {
  skill.kills++;
  skill.focus = Math.min(1, skill.focus + KILL_FOCUS);
  skill.lastHitAt = gameTime;
  skill.dodgeReadyAt = Math.min(skill.dodgeReadyAt, gameTime);
}

export function noteParry(skill: PilotSkill, blows: number, gameTime: number): void {
  skill.parries += blows;
  skill.focus = Math.min(1, skill.focus + PARRY_FOCUS);
  skill.lastHitAt = gameTime;
}

export function fadeFocus(skill: PilotSkill, gameTime: number, seconds: number): void {
  if (gameTime - skill.lastHitAt < FOCUS_SECONDS) return;
  skill.focus = Math.max(0, skill.focus - FOCUS_FADE * seconds);
}
