/** What the world looks like for whoever takes control of a unit. */

import { getAltitude, getModelSize, MODELS } from './models';

/** How somebody sees their own hands, and what is in them. */
export interface HandsView {
  /**
   * - rifle: one weapon, held in both hands
   * - arms: cannons where others have arms, seen from where the head is
   * - fists: bare hands, or blades of light that come out of them
   */
  kind: 'rifle' | 'arms' | 'fists';
  /** To the right, up and ahead, in meters: of the weapon, the head, or the right hand. */
  offset: readonly [number, number, number];
  /** The same while aiming, with the height of the sights instead of the middle. */
  aimed: readonly [number, number, number];
  /** Looks through a scope instead of past the weapon. */
  hasScope?: boolean;
  /** Color of the blades, and how fists strike. */
  blade?: number;
  strike?: 'slash' | 'thrust';
}

export interface PilotView {
  /** Eyes above the ground, or above where it flies, in meters. Null if above the model. */
  eyes: number | null;
  /** How far ahead of its middle, as a share of its length if the eyes are above the model. */
  ahead: number;
  hands: HandsView | null;
  /** From outside: how far behind and above its middle the camera is. */
  chase: { back: number; up: number; side: number };
  /** Vertical, in degrees. */
  fov: number;
  /** Limits for looking up and down, in radians. */
  lowest: number;
  highest: number;
  /** Swings of the head with every step, as a share of the usual. */
  bob: number;
  /** Steps per meter. */
  stride: number;
}

const WIDE = 66;
const rifle = (offset: HandsView['offset'], more: Partial<HandsView> = {}): HandsView => ({
  kind: 'rifle',
  offset,
  aimed: [0, -0.016, offset[2] - 0.1],
  ...more,
});
const fists = (more: Partial<HandsView>): HandsView => {
  const offset = [0.25, -0.25, 0.52] as const;
  return { kind: 'fists', offset, aimed: offset, ...more };
};
const CANNONS: HandsView = { kind: 'arms', offset: [0, 0.2, 0.1], aimed: [0, 0.14, 0.2] };

/** Those with hands. Everybody else sees their own back or nose instead. */
const HANDS: Record<string, HandsView> = {
  trooper: rifle([0.14, -0.155, 0.56]),
  breacher: rifle([0.18, -0.25, 0.62], { aimed: [0.02, -0.07, 0.56] }),
  vanguard: rifle([0.14, -0.155, 0.56]),
  operative: rifle([0.15, -0.21, 0.6], { hasScope: true }),
  colossus: CANNONS,
  aegis: CANNONS,
  fabricator: fists({ strike: 'thrust' }),
  acolyte: fists({ strike: 'slash', blade: 0x58fff0 }),
  shade: fists({ strike: 'slash', blade: 0xa27aff }),
  arbiter: fists({ strike: 'thrust' }),
};

/** Where on their back the eyes of others are, as a share of their length. */
const SEATS: Record<string, number> = { valkyrie: 0.2, lifter: 0.28, dreadnought: 0.3 };
const USUAL_SEAT = -0.05;
const COCKPIT = 0.22;

export function getPilotView(unitId: string, modelId: string, isFlying: boolean): PilotView {
  const { length, width, height } = getModelSize(modelId);
  const size = Math.max(length, width, height);
  const lift = isFlying ? 0 : Math.max(0, MODELS[modelId]?.hover ?? 0);
  // Machines that have got up onto their legs are not held by anybody
  const hands = modelId === unitId ? (HANDS[unitId] ?? null) : null;
  return {
    eyes: hands ? lift + height * 0.9 : null,
    ahead: hands ? 0.08 : (SEATS[modelId] ?? (isFlying ? COCKPIT : USUAL_SEAT)),
    hands,
    chase: {
      back: 1.5 + size * (isFlying ? 1.15 : 1.05),
      up: 0.5 + lift + height * (isFlying ? 0.9 : 1.1),
      side: size < 2 ? 0.55 : 0,
    },
    fov: WIDE,
    lowest: isFlying ? -1.35 : -1.2,
    highest: 1.3,
    bob: isFlying ? 0 : Math.min(1.4, 0.55 + height * 0.25),
    stride: 1 / Math.max(0.9, height * 1.05),
  };
}

/** Height above the ground of somebody's feet. */
export function getPilotAltitude(modelId: string, isFlying: boolean): number {
  return isFlying ? getAltitude(modelId) : 0;
}
