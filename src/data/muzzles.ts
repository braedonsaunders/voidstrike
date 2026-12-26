/** Where shots leave a weapon. */

import type { UnitLook } from './looks';
import { MODELS } from './models';

export interface Muzzle {
  /** In meters from the middle of the model, or from the pivot of its turret. */
  ahead: number;
  /** Above its feet. */
  up: number;
  /** To the right. */
  aside?: number;
  /** There is another one on the left. They take turns. */
  isPair?: boolean;
  /** Both fire at once, with a lot of fire and smoke. */
  isSalvo?: boolean;
}

/**
 * Measured on the models, soldiers while they aim. Whoever strikes with claws and blades has
 * none. By model, since many units look different in another mode.
 */
export const MUZZLES: Readonly<Record<string, Muzzle>> = {
  trooper: { ahead: 0.84, up: 0.96, aside: 0.16 },
  breacher: { ahead: 1.15, up: 1.32, aside: 0.2 },
  vanguard: { ahead: 0.79, up: 1.01, aside: 0.18 },
  operative: { ahead: 1.11, up: 0.98, aside: 0.15 },
  colossus: { ahead: 1.96, up: 2.21, aside: 0.92, isPair: true },
  colossus_payload: { ahead: 1.65, up: 3.1, aside: 0.51, isPair: true, isSalvo: true },
  scorcher: { ahead: 0.56, up: 1.42 },
  devastator: { ahead: 2, up: 1.3 },
  devastator_siege: { ahead: 2.28, up: 1.42 },
  valkyrie: { ahead: 0.1, up: 0.08, aside: 0.9, isPair: true },
  specter: { ahead: 1.18, up: 0.15, aside: 0.31, isPair: true },
  dreadnought: { ahead: 3.7, up: 0.79, aside: 0.26, isPair: true },
  stingray: { ahead: 0.12, up: 0.83 },
  corsair: { ahead: 2.02, up: 1, aside: 0.1, isPair: true },
  leviathan: { ahead: 2.43, up: 1.5, aside: 0.78, isPair: true },
  hunter: { ahead: 2.3, up: 0.61, aside: 0.28, isPair: true },
  kraken: { ahead: 0.3, up: 1.03 },

  sentinel: { ahead: 0.94, up: 0.86, aside: 0.62, isPair: true },
  arbiter: { ahead: 0.52, up: 1.47, aside: 0.08 },
  aegis: { ahead: 1.43, up: 1.86, aside: 0.88, isPair: true },
  lancer: { ahead: 1.55, up: 0.36 },
  monolith: { ahead: 1.75, up: 1.52 },
  seraph: { ahead: 1.63, up: 0.17 },
  halo: { ahead: 3.44, up: 2.1 },
  skimmer: { ahead: 0.64, up: 0.85, aside: 0.23, isPair: true },
  prism: { ahead: -0.67, up: 2.95 },
  citadel: { ahead: 2.55, up: 2.15, aside: 0.15, isPair: true },
  eclipse: { ahead: 2, up: 1.08 },
  empyrean: { ahead: 4.62, up: 0.92 },

  spitter: { ahead: 1.1, up: 1.12, aside: -0.11 },
  stalker: { ahead: 1.3, up: 0.6 },
  ravager: { ahead: 1.45, up: 1.64, aside: -0.05 },
  matriarch: { ahead: 0.8, up: 2.05 },
  gnat: { ahead: 0.92, up: 0.4 },
  sporecaster: { ahead: 1.25, up: 1.1 },
  hivelord: { ahead: 3.85, up: 3.6 },
  snapper: { ahead: 1.15, up: 0.57 },
  razorfin: { ahead: 2.5, up: 0.8, aside: -0.3 },
  maw: { ahead: 3.8, up: 2, aside: -0.34 },

  bastion: { ahead: 1.42, up: 2.8, aside: 0.44, isPair: true },
  garrison: { ahead: 1.2, up: 1.1 },
  defense_turret: { ahead: 0.67, up: 1.58, aside: 0.5, isPair: true },
  offshore_platform_armed: { ahead: 1.44, up: 1.57, aside: 0.17, isPair: true },
  obelisk: { ahead: 0, up: 2.9 },
  thornspire: { ahead: 0.8, up: 1.55 },
};

/** What about a look decides where its weapon is. */
type Stance = Pick<UnitLook, 'modelId' | 'scale' | 'raise' | 'pitch'>;

/**
 * The end of the barrel of something that stands at the origin, or null without a weapon to
 * see. Both angles are like `Transform.rotation`, and `z` is the y of the map. Turrets point
 * along `gun`, all others are as fixed to the hull as their weapons. `side` is -1 for the
 * weapon on the left.
 */
export function getMuzzle(
  { modelId, scale, raise, pitch }: Stance,
  hull: number,
  gun: number,
  side = 1
): { x: number; y: number; z: number } | null {
  const muzzle = MUZZLES[modelId];
  if (!muzzle) return null;
  const turret = MODELS[modelId]?.machine?.turret;
  const [pivotX, pivotZ] = turret?.pivot ?? [0, 0];
  const heading = turret ? gun : hull;
  const aside = (muzzle.aside ?? 0) * (muzzle.isPair ? side : 1) * scale;
  const ahead = (muzzle.ahead * Math.cos(pitch) - muzzle.up * Math.sin(pitch)) * scale;
  const up = (muzzle.ahead * Math.sin(pitch) + muzzle.up * Math.cos(pitch)) * scale;
  const [px, pz] = [pivotX * scale, pivotZ * scale];
  return {
    x:
      px * Math.cos(hull) +
      pz * Math.sin(hull) +
      ahead * Math.cos(heading) +
      aside * Math.sin(heading),
    y: up + raise,
    z:
      pz * Math.cos(hull) -
      px * Math.sin(hull) -
      ahead * Math.sin(heading) +
      aside * Math.cos(heading),
  };
}
