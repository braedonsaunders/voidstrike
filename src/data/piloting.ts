/** How units handle for whoever takes control of one. The simulation reads this too. */

import type { Drive, SteeringKind, SteeringSpec } from '@/engine/pilot/steering';

interface Handling {
  kind: SteeringKind;
  /**
   * How many times as fast as usual somebody drives it. From above, units have to stay
   * together. Behind the wheel, the same speed is no fun.
   */
  haste: number;
  /** In meters per second, every second. Null for that of the unit. */
  acceleration: number | null;
  drive: Drive | null;
}

const vehicle = (haste: number, acceleration: number, drive: Drive): Handling => ({
  kind: 'drive',
  haste,
  acceleration,
  drive,
});

/** Turn on the spot and never slide. */
const tracks = (turnRate: number): Drive => ({
  turnRate,
  turnThrust: turnRate * 5,
  pivot: 0.9,
  grip: 11,
  slide: 3.5,
  brakes: 17,
  reverse: 0.6,
  hasWheels: false,
});
/** Have to roll to turn, and drift around corners. */
const wheels = (turnRate: number): Drive => ({
  turnRate,
  turnThrust: turnRate * 7,
  pivot: 0,
  grip: 6,
  slide: 1.9,
  brakes: 28,
  reverse: 0.5,
  hasWheels: true,
});
/** Float above the ground, and swing out wide. */
const cushion = (turnRate: number): Drive => ({
  turnRate,
  turnThrust: turnRate * 5,
  pivot: 0.8,
  grip: 3.2,
  slide: 1.2,
  brakes: 15,
  reverse: 0.7,
  hasWheels: false,
});
/** Need speed to turn, and take their time with everything. */
const keel = (turnRate: number, brakes: number): Drive => ({
  turnRate,
  turnThrust: turnRate * 2.6,
  pivot: 0.4,
  grip: 2.4,
  slide: 1,
  brakes,
  reverse: 0.5,
  hasWheels: false,
});

const HANDLING: Record<string, Handling> = {
  scorcher: vehicle(1.8, 13, wheels(2.7)),
  devastator: vehicle(1.7, 5.5, tracks(1.6)),
  lancer: vehicle(1.8, 9, cushion(2.3)),
  monolith: vehicle(1.7, 3.6, cushion(1.3)),

  mariner: vehicle(1.5, 5, keel(1.9, 7)),
  stingray: vehicle(1.5, 8, keel(1.9, 9)),
  corsair: vehicle(1.6, 4.2, keel(1.2, 5)),
  leviathan: vehicle(1.6, 2, keel(0.7, 2.6)),
  hunter: vehicle(1.6, 3.6, keel(1.2, 4.5)),
  kraken: vehicle(1.6, 5, keel(1.4, 6)),
  skimmer: vehicle(1.55, 9.5, cushion(2.2)),
  prism: vehicle(1.6, 4.2, keel(1.2, 5)),
  citadel: vehicle(1.6, 2, keel(0.7, 2.6)),
  snapper: vehicle(1.5, 10, keel(2.5, 12)),
  razorfin: vehicle(1.6, 6, keel(1.6, 7)),
  maw: vehicle(1.6, 2.6, keel(0.9, 3.2)),
};

const WALKING: Handling = { kind: 'walk', haste: 1, acceleration: null, drive: null };
const FLYING: Handling = { kind: 'fly', haste: 2, acceleration: null, drive: null };

/**
 * Turrets take their time to come around, in radians per second. All others shoot wherever
 * somebody looks.
 */
const TURRETS: Record<string, number> = { scorcher: 7, devastator: 2.3, devastator_siege: 1.7 };

/** By model, since a turret can change with the mode. Infinity if nothing has to turn. */
export const getTurretSpeed = (modelId: string): number => TURRETS[modelId] ?? Infinity;

/**
 * How hard something hits those it runs over, for every meter per second. Everybody lighter
 * than a machine should better get out of the way.
 */
const RAMS: Record<string, number> = { scorcher: 3.4, devastator: 13, lancer: 5, monolith: 15 };
export const RAM = { slowest: 2.6, keeps: 0.96, pauseSeconds: 0.7 };
export const getRamForce = (unitId: string): number => RAMS[unitId] ?? 0;

/** Those on foot cannot run while they shoot. */
export const FIRING_SPEED = 0.7;
/** After a shot, for this long. */
export const FIRING_SECONDS = 0.45;
/** Shots at somebody who is moving are still good this far beyond the range, in meters. */
export const RANGE_TOLERANCE = 0.75;

/** Blades reach a little further with somebody's own eyes on the target. In meters. */
const MELEE_BONUS = 0.7;
/**
 * Units open fire from up close, where every shot counts. A person can aim at what is much
 * further away, but the shots that get there have lost most of their force.
 */
const LONG_SHOT = { times: 1.7, plus: 7, damage: 0.4 };

/** With heroes in a match: what a unit steered in person does and takes, compared with others. */
export const HERO = { damage: 2, damageTaken: 0.5 };

/** How far whoever steers a unit can hit something with it. */
export function getPilotReach(attackRange: number, isMelee: boolean): number {
  return isMelee ? attackRange + MELEE_BONUS : attackRange * LONG_SHOT.times + LONG_SHOT.plus;
}

/** The share of its damage that a shot does at this distance. */
export function getShotStrength(away: number, attackRange: number, isMelee: boolean): number {
  const beyond = away - attackRange - RANGE_TOLERANCE;
  if (isMelee || beyond <= 0) return 1;
  const most = getPilotReach(attackRange, isMelee) - attackRange;
  return 1 - Math.min(1, beyond / most) * (1 - LONG_SHOT.damage);
}

/**
 * How many times as often a weapon fires in somebody's hands, each time with as much less
 * force. From above, one shot a second looks right. Behind a rifle it is no fun, and there
 * would be nothing to follow a target with.
 */
const RATES: Record<string, number> = {
  fabricator: 2,
  trooper: 6,
  vanguard: 6,
  breacher: 2.5,
  scorcher: 5,
  colossus: 4,
  valkyrie: 2,
  specter: 5,
  stingray: 5,
  spitter: 2.5,
  stalker: 2,
  gnat: 3,
  hivelord: 2,
  snapper: 2.5,
  sentinel: 3,
  arbiter: 2,
  aegis: 3,
  seraph: 5,
  halo: 3,
  eclipse: 2,
  skimmer: 5,
};
const MELEE_RATE = 2.4;
/** The simulation cannot do anything more often. In seconds. */
const SHORTEST_INTERVAL = 0.15;

/** Seconds between two shots by hand, and the share of the usual damage that each one does. */
export function getPilotFire(
  unitId: string,
  attackSpeed: number,
  isMelee: boolean
): { interval: number; share: number } {
  const usual = 1 / Math.max(0.1, attackSpeed);
  const rate = RATES[unitId] ?? (isMelee ? MELEE_RATE : 1);
  // On the beat of the simulation, or it would sometimes wait for the next one
  const wanted = Math.max(Math.min(SHORTEST_INTERVAL, usual), usual / rate);
  const interval = Math.max(1, Math.round(wanted * 20)) / 20;
  return { interval, share: interval / usual };
}

export function getHandling(unitId: string, isFlying: boolean): Handling {
  return HANDLING[unitId] ?? (isFlying ? FLYING : WALKING);
}

/** How a unit moves by hand, that would usually go this fast. */
export function getSteering(
  unitId: string,
  isFlying: boolean,
  speed: number,
  acceleration: number
): SteeringSpec {
  const handling = getHandling(unitId, isFlying);
  return {
    kind: handling.kind,
    speed: speed * handling.haste,
    acceleration: handling.acceleration ?? acceleration * handling.haste,
    drive: handling.drive,
  };
}
