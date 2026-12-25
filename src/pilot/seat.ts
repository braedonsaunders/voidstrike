import { getModelSize, MODELS } from '@/data/models';
import { getModel } from '@/rendering/models/ModelLibrary';

/** Where somebody sits on a machine or a creature, in the space of its model. */
export interface Seat {
  /** Along its hull, which it turns with. */
  pivot: number;
  /** From there on, along the line of sight. */
  ahead: number;
  height: number;
}

const SLICES = 32;
/** What is this far from the middle, as a share of half the width, is not in the way. */
const MIDDLE = 0.45;
/** How far down one can look before one's own nose is in the way, as a slope. */
const FREE_SLOPE = 0.42;
const CLEARANCE = 0.1;
/** Guns that point at whatever one looks at must not be in the way of it. In meters. */
const ABOVE_GUNS: Record<string, number> = {
  devastator: 0.18,
  devastator_siege: 0.3,
  ravager: 0.2,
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

/** `ahead` is a share of the length. With a turret, one sits on that. */
export function getSeat(modelId: string, ahead: number, turnsWithHull: boolean): Seat {
  const { length, height } = getModelSize(modelId);
  const turret = MODELS[modelId]?.machine?.turret;
  const at = turret ? turret.pivot[0] : ahead * length;
  const profile = getProfile(modelId);
  let top = height;
  if (profile) {
    top = 0;
    for (let slice = 0; slice < SLICES; slice++) {
      const x = ((slice + 0.5) / SLICES - 0.5) * length;
      if (x < at - 0.15 * length) continue;
      top = Math.max(top, profile[slice] - Math.max(0, x - at) * FREE_SLOPE);
    }
  }
  const isFixed = turret !== undefined || turnsWithHull;
  return {
    pivot: isFixed ? at : 0,
    ahead: isFixed ? 0 : at,
    height: top + CLEARANCE + height * 0.06 + (ABOVE_GUNS[modelId] ?? 0),
  };
}
