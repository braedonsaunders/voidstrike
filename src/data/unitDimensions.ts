/**
 * Sizes that decide how units fight and make room for each other.
 *
 * They are deliberately independent of the models, so that new artwork cannot
 * change how the game plays.
 */

/** Meters around a unit that others keep out of. */
const COLLISION_RADII: Record<string, number> = {
  fabricator: 0.5,
  trooper: 0.5,
  breacher: 0.7,
  vanguard: 0.5,
  operative: 0.5,
  scorcher: 0.8,
  devastator: 1.3,
  colossus: 1.1,
  valkyrie: 1.3,
  lifter: 1.4,
  specter: 1.4,
  overseer: 0.8,
  dreadnought: 2.4,
  mariner: 0.8,
  stingray: 1.2,
  corsair: 1.5,
  leviathan: 2.2,
  hunter: 1.5,
  kraken: 1.5,
};

/** Attack ranges are measured from this far away from the middle of a unit. */
const MIN_COMBAT_RADIUS = 2;

/** Null for units that go by the defaults of the collision settings. */
export function getCollisionRadius(unitId: string): number | null {
  return COLLISION_RADII[unitId] ?? null;
}

export function getCombatRadius(collisionRadius: number): number {
  return Math.max(collisionRadius, MIN_COMBAT_RADIUS);
}
