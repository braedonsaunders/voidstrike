import { getModelSize, MODELS } from '@/data/models';
import { getModel } from '@/rendering/models/ModelLibrary';

/** Where somebody sits on a machine or a creature, in the space of its model. */
export interface Seat {
  /** Along its hull, which it turns with. */
  pivot: number;
  /** From there on, along the line of sight. */
  ahead: number;
  height: number;
  /** What it must be possible to see past. */
  outline: Outline | null;
  /** Of the model, for the outline. */
  scale: number;
}

/** The own back and nose, as seen from the seat. */
export interface Outline {
  /** Along the hull, how far ahead of the seat and how far below the eyes, in meters. */
  points: readonly { ahead: number; below: number }[];
  halfWidth: number;
  /** Points wherever one looks, like a turret. */
  isAimed: boolean;
}

const SLICES = 32;
/** What is this far from the middle, as a share of half the width, is not in the way. */
const MIDDLE = 0.45;
/** How far down one can look before one's own nose is in the way, as a slope. */
const FREE_SLOPE = 0.42;
const CLEARANCE = 0.1;
/** What is above this slope can be seen at the lower edge of the view. */
const SEEN_SLOPE = 0.5;
const FURTHEST_BACK = -0.45;
/** Heads are lower than backs, as a share of the height. */
const CREATURE_NOSE = 0.75;
/** A little more than that, so that one's own nose stays in view at the lower edge. */
const NOSE_ANGLE = 0.36;
const STEEPEST = 1.5;
/** Looking down this far, in radians, one bends forward as far as it takes. */
const FULL_LEAN_PITCH = 0.4;
/** Creatures stretch and rear up, compared to how their models stand. */
const STRETCH = 1.12;
/** Guns that point at whatever one looks at must not be in the way of it. In meters. */
const ABOVE_GUNS: Record<string, number> = {
  devastator: 0.18,
  devastator_siege: 0.3,
  ravager: 0.45,
  maw: 0.75,
  razorfin: 0.35,
  matriarch: 0.35,
  skimmer: 0.12,
};

const profiles = new Map<string, Float32Array>();

/** The highest point of a model in every slice of its length. */
function getProfile(modelId: string): Float32Array | null {
  const known = profiles.get(modelId);
  if (known) return known;
  const model = getModel(modelId);
  // Poses change where the vertices of those with a skeleton are
  if (!model || model.animation) return null;
  const { length, width } = getModelSize(modelId);
  const profile = new Float32Array(SLICES);
  const positions = model.levels[1].geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    if (Math.abs(positions.getZ(i)) > (width / 2) * MIDDLE) continue;
    const share = positions.getX(i) / length + 0.5;
    const slice = Math.min(SLICES - 1, Math.max(0, Math.floor(share * SLICES)));
    profile[slice] = Math.max(profile[slice], positions.getY(i));
  }
  profiles.set(modelId, profile);
  return profile;
}

/**
 * How far to bend forward to see past oneself. The further one looks down, the more of
 * one's own back would be in the way. `turn` is from the hull to the line of sight.
 */
export function getLean({ outline, scale }: Seat, pitch: number, turn: number): number {
  if (!outline || pitch >= 0) return 0;
  const slope = Math.tan(Math.min(STEEPEST, NOSE_ANGLE - pitch));
  const along = outline.isAimed ? 1 : Math.cos(turn);
  const across = outline.isAimed ? 0 : Math.abs(Math.sin(turn)) * outline.halfWidth;
  let lean = 0;
  for (const { ahead, below } of outline.points) {
    lean = Math.max(lean, ahead * along + across - below / slope);
  }
  // Gradually, or the view would jump when it crosses the horizon
  const share = Math.min(1, -pitch / FULL_LEAN_PITCH);
  return lean * scale * share * share * (3 - 2 * share);
}

const seats = new Map<string, Seat>();

/** `ahead` is a share of the length. With a turret, one sits on that. */
export function getSeat(modelId: string, ahead: number, turnsWithHull: boolean): Seat {
  const key = `${modelId} ${ahead} ${turnsWithHull} ${getModel(modelId) !== undefined}`;
  let seat = seats.get(key);
  if (!seat) seats.set(key, (seat = findSeat(modelId, ahead, turnsWithHull)));
  return seat;
}

/** Eyes above whatever is ahead of them, for somebody who sits `at` along the hull. */
function getEyes(modelId: string, at: number, profile: Float32Array | null): number {
  const { length, height } = getModelSize(modelId);
  let top = height;
  if (profile) {
    top = 0;
    for (let slice = 0; slice < SLICES; slice++) {
      const x = ((slice + 0.5) / SLICES - 0.5) * length;
      if (x < at - 0.15 * length) continue;
      top = Math.max(top, profile[slice] - Math.max(0, x - at) * FREE_SLOPE);
    }
  }
  return top + CLEARANCE + height * 0.06 + (ABOVE_GUNS[modelId] ?? 0);
}

/** Whether one's own nose reaches into the view when looking straight ahead. */
function canSeeNose(modelId: string, at: number, profile: Float32Array | null): boolean {
  const { length, height } = getModelSize(modelId);
  const eyes = getEyes(modelId, at, profile);
  for (let slice = 0; slice < SLICES; slice++) {
    const away = ((slice + 0.5) / SLICES - 0.5) * length - at;
    const top = profile ? profile[slice] : height * CREATURE_NOSE;
    if (away > 0 && top > 0 && (eyes - top) / away < SEEN_SLOPE) return true;
  }
  return false;
}

function findSeat(modelId: string, ahead: number, turnsWithHull: boolean): Seat {
  const { length, width, height } = getModelSize(modelId);
  const turret = MODELS[modelId]?.machine?.turret;
  const profile = getProfile(modelId);
  let at = turret ? turret.pivot[0] : ahead * length;
  // In the air there is nothing else that tells what one is flying
  if (MODELS[modelId]?.altitude !== undefined) {
    while (at > FURTHEST_BACK * length && !canSeeNose(modelId, at, profile)) at -= length / SLICES;
  }
  const eyes = getEyes(modelId, at, profile);
  const isFixed = turret !== undefined || turnsWithHull;
  const stretch = profile ? 1 : STRETCH;
  const points = Array.from({ length: SLICES }, (_, slice) => ({
    ahead: ((slice + 0.5) / SLICES - 0.5) * length * stretch - at,
    below: Math.max(0.05, eyes - (profile ? profile[slice] : height)),
  }));
  return {
    pivot: isFixed ? at : 0,
    ahead: isFixed ? 0 : at,
    height: eyes,
    outline: { points, halfWidth: (width / 2) * MIDDLE, isAimed: turret !== undefined },
    scale: 1,
  };
}
