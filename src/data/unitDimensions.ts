/**
 * Sizes that decide how units fight and make room for each other.
 *
 * They are deliberately independent of the models, so that new artwork cannot
 * change how the game plays.
 */

/** Meters around a unit that others keep out of. */
const COLLISION_RADII: Record<string, number> = {
  fabricator: 0.6,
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

  attendant: 0.6,
  acolyte: 0.6,
  sentinel: 0.8,
  shade: 0.6,
  arbiter: 0.6,
  aegis: 1.1,
  lancer: 1.1,
  monolith: 1.3,
  wisp: 0.5,
  seraph: 1.2,
  halo: 2.2,
  eclipse: 1.4,
  empyrean: 2.8,
  skimmer: 0.9,
  prism: 1.6,
  citadel: 2.3,

  grub: 0.65,
  ripper: 0.5,
  spitter: 0.7,
  bloater: 0.6,
  stalker: 0.9,
  ravager: 1,
  behemoth: 1.4,
  matriarch: 1,
  drifter: 0.9,
  gnat: 0.9,
  sporecaster: 1.3,
  hivelord: 2.2,
  snapper: 0.7,
  razorfin: 1.5,
  maw: 2.3,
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
