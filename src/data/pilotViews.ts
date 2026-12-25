/** What the world looks like for whoever takes control of a unit. */

import { getAltitude, getModelSize, MODELS } from './models';
import { getHandling } from './piloting';
import { UNIT_DEFINITIONS } from './units/dominion';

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
  /**
   * Driven from behind only. On a hull that turns below them, nobody could tell with their
   * own eyes where they are going.
   */
  isVehicle: boolean;
  /**
   * From outside: how far the camera is behind and above it, and how late it follows, in
   * seconds. Vehicles pull away from it when they get faster.
   */
  chase: { back: number; up: number; side: number; lag: number };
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

/** Where on their back the eyes of creatures are, as a share of their length. */
const USUAL_SEAT = -0.05;
const FLYING_SEAT = 0.22;

/** Above its feet. Over the shoulder of a person, and high enough over a beast to see its prey. */
function getChaseHeight(height: number, isFlying: boolean): number {
  if (isFlying) return 0.5 + height * 0.9;
  return height < 2 ? 0.35 + height : 0.6 + height * 1.35;
}

export function getPilotView(unitId: string, modelId: string, isFlying: boolean): PilotView {
  const { length, width, height } = getModelSize(modelId);
  const size = Math.max(length, width, height);
  const lift = isFlying ? 0 : Math.max(0, MODELS[modelId]?.hover ?? 0);
  // Machines that have got up onto their legs are not held by anybody
  const hands = modelId === unitId ? (HANDS[unitId] ?? null) : null;
  const isBiological = UNIT_DEFINITIONS[unitId]?.isBiological === true;
  const isVehicle = !isBiological && !hands && getHandling(unitId, isFlying).kind !== 'walk';
  return {
    isVehicle,
    eyes: hands ? lift + height * 0.9 : null,
    ahead: hands ? 0.08 : isFlying ? FLYING_SEAT : USUAL_SEAT,
    hands,
    chase: isVehicle
      ? { back: 2.4 + size * 1.15, up: 0.85 + lift + height * 1.05, side: 0, lag: 0.075 }
      : {
          back: 1.5 + size * (isFlying ? 1.15 : 1.05),
          up: lift + getChaseHeight(height, isFlying),
          side: size < 2 ? 0.55 : 0,
          lag: 0.035,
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
