/** How units handle for whoever takes control of one. The simulation reads this too. */

import type { SteeringKind } from '@/engine/pilot/steering';

interface Handling {
  kind: SteeringKind;
  /** In radians per second. */
  turnRate: number;
  /** Hulls do not jump to full speed. In meters per second, every second. */
  acceleration?: number;
}

const HANDLING: Record<string, Handling> = {
  scorcher: { kind: 'drive', turnRate: 3.4, acceleration: 14 },
  devastator: { kind: 'drive', turnRate: 1.9, acceleration: 7 },
  lancer: { kind: 'drive', turnRate: 2.8, acceleration: 9 },
  monolith: { kind: 'drive', turnRate: 1.4, acceleration: 4 },

  mariner: { kind: 'drive', turnRate: 2.2, acceleration: 5 },
  stingray: { kind: 'drive', turnRate: 2.2, acceleration: 7 },
  corsair: { kind: 'drive', turnRate: 1.5, acceleration: 4 },
  leviathan: { kind: 'drive', turnRate: 0.9, acceleration: 2 },
  hunter: { kind: 'drive', turnRate: 1.5, acceleration: 3.5 },
  kraken: { kind: 'drive', turnRate: 1.7, acceleration: 5 },
  skimmer: { kind: 'drive', turnRate: 2.6, acceleration: 8 },
  prism: { kind: 'drive', turnRate: 1.5, acceleration: 4 },
  citadel: { kind: 'drive', turnRate: 0.9, acceleration: 2 },
  snapper: { kind: 'drive', turnRate: 2.8, acceleration: 9 },
  razorfin: { kind: 'drive', turnRate: 1.9, acceleration: 6 },
  maw: { kind: 'drive', turnRate: 1.1, acceleration: 2.5 },
};

const WALKING: Handling = { kind: 'walk', turnRate: Infinity };
const FLYING: Handling = { kind: 'fly', turnRate: Infinity };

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
