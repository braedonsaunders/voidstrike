/**
 * What every model is and how it behaves. Sizes come from the model files: the
 * art pipeline writes them to modelSizes.json when it exports a model.
 *
 * Has to stay free of three.js, since the simulation reads it too.
 */

import clipSpeeds from './clipSpeeds.json';
import sizes from './modelSizes.json';

export interface ModelSize {
  /** In meters. Models stand on the ground and face +X. */
  length: number;
  width: number;
  height: number;
}

export type ModelKind = 'units' | 'buildings' | 'resources' | 'decorations';

export type TrailType = 'dust' | 'exhaust' | 'thruster' | 'vapor' | 'wake' | 'bubbles';

/** Something a unit leaves behind while it moves or hovers. */
export interface UnitTrail {
  type: TrailType;
  /** As shares of the model's length, height and width, from the middle of its base. */
  points: readonly [x: number, y: number, z: number][];
  perSecond: number;
  scale: number;
  /** Also while the unit stands still. */
  isConstant?: boolean;
}

/** How a creature moves. Lengths are in meters, places are shares of its size. */
export interface Gait {
  legs?: {
    /** Height at which legs begin. */
    hips: number;
    /** How far from the middle legs are, as a share of half the width. */
    inner: number;
    stride: number;
    lift: number;
    pairs?: number;
  };
  /** Moves up and down by `beat` meters per meter, outside of the share `from` of its width. */
  wings?: { from: number; beat: number };
  tentacles?: { below: number; drift: number };
  /** The share `from` of its length, counted from the back. */
  tail?: { from: number; beat: number };
  /**
   * The whole body snakes, up to `beat` meters at the end of the tail. Fish do that from
   * side to side, whales up and down.
   */
  swim?: { beat: number; isWhale?: boolean };
  /** For wings and tails, and for swimming on the spot. */
  beatsPerSecond?: number;
}

/** Parts of a machine that move. Places are in meters, `above` is a share of the height. */
export interface Machine {
  /** Turns towards whatever it shoots at. */
  turret?: {
    above: number;
    pivot: readonly [x: number, z: number];
    /** Distance from the pivot at which the barrel begins. */
    barrelFrom: number;
    /** The model has its barrel at the back. */
    facesBack?: boolean;
    /** Where shots leave it, in meters: how far from the pivot, and above its feet. */
    muzzle?: { reach: number; up: number };
  };
  /** Keeps turning, like a radar dish. Masts further from the pivot than `reach` stand still. */
  spin?: {
    above: number;
    pivot: readonly [x: number, z: number];
    reach: number;
    turnsPerSecond: number;
  };
  wheels?: { axles: readonly number[]; height: number; radius: number; inner: number };
}

export interface ModelSpec {
  kind: ModelKind;
  /** Brightness of lamps and other glowing parts. */
  glow?: number;
  pulse?: { amount: number; speed: number };
  translucency?: number;
  /** Multiplies the colors of the texture. */
  tint?: number;
  /** How far the wind bends it, in meters at a height of ten meters. */
  sway?: number;
  /** A lamp at this share of the height that lights the surroundings. */
  lamp?: { color: number; intensity: number; distance: number; at: number };
  trails?: readonly UnitTrail[];
  /** Height at which flying units fly. */
  altitude?: number;
  /** Floats this far above the ground without being an aircraft. */
  hover?: number;
  gait?: Gait;
  machine?: Machine;
  /** Living buildings swell by this share of their size. */
  breath?: number;
}

const both = (x: number, y: number, z: number): [number, number, number][] => [
  [x, y, z],
  [x, y, -z],
];
const jet = (points: [number, number, number][], scale: number): UnitTrail[] => [
  { type: 'thruster', points, perSecond: 40, scale, isConstant: true },
  { type: 'vapor', points, perSecond: 9, scale },
];
const wake = (scale: number): UnitTrail[] => [
  { type: 'wake', points: both(-0.45, 0.02, 0.25), perSecond: 14, scale },
];

export const DEFAULT_ALTITUDE = 8;

export const MODELS: Record<string, ModelSpec> = {
  fabricator: { kind: 'units' },
  trooper: { kind: 'units' },
  breacher: { kind: 'units' },
  vanguard: { kind: 'units' },
  operative: { kind: 'units' },
  colossus: {
    kind: 'units',
    trails: [{ type: 'dust', points: both(0, 0, 0.25), perSecond: 4, scale: 1 }],
  },
  colossus_payload: { kind: 'units' },
  scorcher: {
    kind: 'units',
    machine: {
      turret: {
        above: 0.782,
        pivot: [-0.515, 0],
        barrelFrom: 0.1,
        muzzle: { reach: 0.56, up: 1.42 },
      },
      wheels: { axles: [-0.725, 0.655], height: 0.36, radius: 0.38, inner: 0.405 },
    },
    trails: [{ type: 'dust', points: both(-0.4, 0.03, 0.35), perSecond: 12, scale: 0.9 }],
  },
  devastator: {
    kind: 'units',
    machine: {
      turret: { above: 0.499, pivot: [-0.42, 0], barrelFrom: 0.72, muzzle: { reach: 2, up: 1.3 } },
    },
    trails: [
      { type: 'dust', points: both(-0.42, 0.03, 0.36), perSecond: 9, scale: 1.2 },
      { type: 'exhaust', points: both(-0.5, 0.32, 0.17), perSecond: 3, scale: 0.5 },
    ],
  },
  devastator_siege: {
    kind: 'units',
    machine: {
      turret: {
        above: 0.499,
        pivot: [-0.56, 0],
        barrelFrom: 0.72,
        muzzle: { reach: 2.28, up: 1.42 },
      },
    },
  },
  kraken: { kind: 'units', hover: -0.32, trails: wake(1.2) },
  valkyrie: { kind: 'units', altitude: 4, trails: jet(both(-0.48, 0.28, 0.073), 0.7) },
  lifter: {
    kind: 'units',
    altitude: 3,
    trails: [
      {
        type: 'thruster',
        points: [...both(-0.08, 0.36, 0.29), ...both(-0.43, 0.37, 0.22)],
        perSecond: 22,
        scale: 0.7,
        isConstant: true,
      },
    ],
  },
  specter: { kind: 'units', altitude: 4, trails: jet(both(-0.48, 0.33, 0.113), 0.7) },
  overseer: { kind: 'units', altitude: 3, pulse: { amount: 0.4, speed: 0.6 } },
  dreadnought: {
    kind: 'units',
    altitude: 5,
    trails: jet([...both(-0.49, 0.3, 0.256), ...both(-0.49, 0.3, 0.107)], 1),
  },
  mariner: { kind: 'units', hover: -0.2, trails: wake(0.8) },
  stingray: { kind: 'units', hover: -0.22, trails: wake(1) },
  corsair: {
    kind: 'units',
    hover: -0.38,
    trails: [
      ...wake(1.2),
      { type: 'exhaust', points: [[-0.19, 0.5, 0]], perSecond: 3, scale: 0.8 },
    ],
  },
  leviathan: {
    kind: 'units',
    hover: -0.55,
    trails: [
      ...wake(1.7),
      { type: 'exhaust', points: [[-0.23, 0.55, 0]], perSecond: 4, scale: 1.2 },
    ],
  },
  hunter: {
    kind: 'units',
    hover: -0.75,
    trails: [{ type: 'bubbles', points: [[-0.48, 0.3, 0]], perSecond: 10, scale: 0.7 }],
  },

  attendant: { kind: 'units', hover: 0.25 },
  acolyte: { kind: 'units' },
  sentinel: { kind: 'units', hover: 0.2 },
  shade: { kind: 'units' },
  arbiter: { kind: 'units' },
  aegis: {
    kind: 'units',
    trails: [{ type: 'dust', points: both(0, 0, 0.25), perSecond: 4, scale: 1 }],
  },
  lancer: {
    kind: 'units',
    hover: 0.45,
    trails: [{ type: 'dust', points: both(-0.3, 0.02, 0.35), perSecond: 7, scale: 0.9 }],
  },
  monolith: {
    kind: 'units',
    hover: 0.5,
    pulse: { amount: 0.35, speed: 0.4 },
    // All of it turns, until its eye looks at the target
    machine: {
      turret: { above: 0.001, pivot: [0, 0], barrelFrom: 9, muzzle: { reach: 1.75, up: 1.52 } },
    },
  },
  wisp: { kind: 'units', altitude: 2.6, pulse: { amount: 0.4, speed: 0.6 } },
  skimmer: { kind: 'units', hover: 0.05, trails: wake(0.9) },
  prism: { kind: 'units', hover: -0.22, pulse: { amount: 0.4, speed: 0.5 }, trails: wake(1.3) },
  citadel: { kind: 'units', hover: -0.45, pulse: { amount: 0.2, speed: 0.3 }, trails: wake(1.9) },
  seraph: { kind: 'units', altitude: 4, trails: jet(both(-0.44, 0.6, 0.08), 0.6) },
  eclipse: {
    kind: 'units',
    altitude: 4.2,
    pulse: { amount: 0.4, speed: 0.5 },
    trails: jet(both(-0.42, 0.5, 0.1), 0.55),
  },
  empyrean: {
    kind: 'units',
    altitude: 5.6,
    pulse: { amount: 0.25, speed: 0.35 },
    trails: jet([...both(-0.47, 0.27, 0.1), [-0.47, 0.27, 0]], 0.95),
  },
  halo: {
    kind: 'units',
    altitude: 5,
    pulse: { amount: 0.25, speed: 0.4 },
    trails: jet(both(-0.48, 0.5, 0.06), 0.85),
  },

  grub: {
    kind: 'units',
    gait: { legs: { hips: 0.35, inner: 0.45, stride: 0.22, lift: 0.14 } },
  },
  ripper: {
    kind: 'units',
    gait: { legs: { hips: 0.55, inner: 0.25, stride: 0.42, lift: 0.3 } },
  },
  spitter: {
    kind: 'units',
    gait: { legs: { hips: 0.45, inner: 0.35, stride: 0.38, lift: 0.25 } },
  },
  bloater: {
    kind: 'units',
    glow: 6,
    pulse: { amount: 0.35, speed: 1.2 },
    gait: { legs: { hips: 0.4, inner: 0.45, stride: 0.26, lift: 0.18 } },
  },
  stalker: {
    kind: 'units',
    gait: { legs: { hips: 0.4, inner: 0.4, stride: 0.32, lift: 0.22, pairs: 4 } },
  },
  ravager: {
    kind: 'units',
    gait: { legs: { hips: 0.42, inner: 0.45, stride: 0.42, lift: 0.26 } },
  },
  behemoth: {
    kind: 'units',
    gait: { legs: { hips: 0.42, inner: 0.3, stride: 0.6, lift: 0.4 } },
    trails: [{ type: 'dust', points: both(0, 0, 0.3), perSecond: 6, scale: 1.3 }],
  },
  matriarch: {
    kind: 'units',
    gait: { legs: { hips: 0.4, inner: 0.35, stride: 0.34, lift: 0.22, pairs: 3 } },
  },
  snapper: {
    kind: 'units',
    hover: -0.45,
    gait: { swim: { beat: 0.4 }, beatsPerSecond: 0.9 },
    trails: [{ type: 'wake', points: [[-0.3, 0.45, 0]], perSecond: 12, scale: 0.7 }],
  },
  razorfin: {
    kind: 'units',
    hover: -0.8,
    gait: { swim: { beat: 0.8 }, beatsPerSecond: 0.5 },
    trails: [{ type: 'wake', points: both(-0.2, 0.4, 0.12), perSecond: 14, scale: 1.1 }],
  },
  maw: {
    kind: 'units',
    hover: -1.3,
    gait: { swim: { beat: 0.7, isWhale: true }, beatsPerSecond: 0.25 },
    pulse: { amount: 0.3, speed: 0.4 },
    trails: [{ type: 'wake', points: both(-0.25, 0.4, 0.2), perSecond: 16, scale: 1.8 }],
  },

  drifter: {
    kind: 'units',
    altitude: 2.6,
    gait: { tentacles: { below: 0.65, drift: 0.22 }, beatsPerSecond: 0.4 },
  },
  gnat: {
    kind: 'units',
    altitude: 3.5,
    gait: { wings: { from: 0.2, beat: 0.6 }, beatsPerSecond: 5 },
  },
  sporecaster: {
    kind: 'units',
    altitude: 4,
    gait: {
      tentacles: { below: 0.5, drift: 0.2 },
      wings: { from: 0.4, beat: 0.18 },
      beatsPerSecond: 0.7,
    },
  },
  hivelord: {
    kind: 'units',
    altitude: 5,
    gait: {
      wings: { from: 0.3, beat: 0.4 },
      tail: { from: 0.6, beat: 1.6 },
      beatsPerSecond: 0.45,
    },
  },

  headquarters: {
    kind: 'buildings',
    machine: { spin: { above: 0.86, pivot: [-1.62, 0], reach: 0.47, turnsPerSecond: 0.12 } },
  },
  orbital_station: {
    kind: 'buildings',
    pulse: { amount: 0.35, speed: 0.4 },
    machine: { spin: { above: 0.558, pivot: [0, 0], reach: 1.05, turnsPerSecond: 0.08 } },
  },
  bastion: {
    kind: 'buildings',
    machine: {
      turret: { above: 0.67, pivot: [0, 0], barrelFrom: 0.6, facesBack: true },
    },
  },
  supply_cache: { kind: 'buildings' },
  extractor: { kind: 'buildings' },
  infantry_bay: { kind: 'buildings' },
  tech_center: { kind: 'buildings', pulse: { amount: 0.2, speed: 0.3 } },
  garrison: { kind: 'buildings' },
  forge: { kind: 'buildings' },
  arsenal: { kind: 'buildings' },
  hangar: { kind: 'buildings' },
  drydock: { kind: 'buildings' },
  power_core: {
    kind: 'buildings',
    glow: 5,
    pulse: { amount: 0.4, speed: 0.5 },
    lamp: { color: 0xffa040, intensity: 60, distance: 12, at: 0.48 },
  },
  ops_center: {
    kind: 'buildings',
    pulse: { amount: 0.3, speed: 0.4 },
    machine: { spin: { above: 0.553, pivot: [0, 0], reach: 0.6, turnsPerSecond: 0.1 } },
  },
  radar_array: {
    kind: 'buildings',
    machine: { spin: { above: 0.802, pivot: [0, 0], reach: 2, turnsPerSecond: 0.2 } },
  },
  defense_turret: {
    kind: 'buildings',
    machine: { turret: { above: 0.2, pivot: [0, 0], barrelFrom: 1 } },
  },
  research_module: { kind: 'buildings' },
  production_module: { kind: 'buildings' },
  wall_segment: { kind: 'buildings' },
  wall_gate: { kind: 'buildings' },
  offshore_platform: { kind: 'buildings' },
  offshore_platform_armed: {
    kind: 'buildings',
    machine: {
      turret: { above: 0.642, pivot: [0, 0], barrelFrom: 0.5, facesBack: true },
    },
  },

  sanctum: {
    kind: 'buildings',
    pulse: { amount: 0.3, speed: 0.3 },
    lamp: { color: 0x40ffe0, intensity: 50, distance: 13, at: 0.7 },
  },
  conduit: {
    kind: 'buildings',
    pulse: { amount: 0.35, speed: 0.4 },
    lamp: { color: 0x40ffe0, intensity: 22, distance: 8, at: 0.8 },
  },
  siphon: { kind: 'buildings' },
  gateway: {
    kind: 'buildings',
    pulse: { amount: 0.35, speed: 0.5 },
    lamp: { color: 0x40ffe0, intensity: 30, distance: 9, at: 0.5 },
  },
  archive: { kind: 'buildings', pulse: { amount: 0.25, speed: 0.3 } },
  foundry: { kind: 'buildings' },
  obelisk: { kind: 'buildings', pulse: { amount: 0.35, speed: 0.6 } },
  reliquary: { kind: 'buildings', pulse: { amount: 0.35, speed: 0.25 } },
  tidegate: { kind: 'buildings', pulse: { amount: 0.3, speed: 0.4 } },
  starforge: { kind: 'buildings', pulse: { amount: 0.25, speed: 0.4 } },

  hive: {
    kind: 'buildings',
    breath: 0.025,
    pulse: { amount: 0.35, speed: 0.35 },
    lamp: { color: 0xc8ff40, intensity: 45, distance: 13, at: 0.95 },
  },
  warren: { kind: 'buildings', breath: 0.03 },
  gullet: { kind: 'buildings', breath: 0.05 },
  spawning_pit: {
    kind: 'buildings',
    breath: 0.025,
    pulse: { amount: 0.3, speed: 0.5 },
    lamp: { color: 0xc8ff40, intensity: 25, distance: 8, at: 0.7 },
  },
  evolution_den: { kind: 'buildings', breath: 0.035, pulse: { amount: 0.4, speed: 0.4 } },
  bone_forge: { kind: 'buildings', breath: 0.02 },
  spawnreef: { kind: 'buildings', breath: 0.025, pulse: { amount: 0.35, speed: 0.35 } },
  aerie: { kind: 'buildings', breath: 0.02, pulse: { amount: 0.3, speed: 0.35 } },
  thornspire: { kind: 'buildings', breath: 0.04 },
  tendril: { kind: 'buildings', breath: 0.05, pulse: { amount: 0.4, speed: 0.5 } },

  minerals: {
    kind: 'resources',
    glow: 0.3,
    tint: 0x4fb4ff,
    translucency: 0.12,
    lamp: { color: 0x2f8cff, intensity: 2.5, distance: 7, at: 0.5 },
  },
  plasma: {
    kind: 'resources',
    glow: 4,
    pulse: { amount: 0.35, speed: 0.35 },
    lamp: { color: 0x60ff50, intensity: 14, distance: 9, at: 1 },
  },

  alien_tower: {
    kind: 'decorations',
    glow: 6,
    pulse: { amount: 0.3, speed: 0.5 },
    lamp: { color: 0xff7a30, intensity: 160, distance: 22, at: 0.85 },
  },
  rocks_large: { kind: 'decorations' },
  rocks_small: { kind: 'decorations' },
  rock_single: { kind: 'decorations' },
  tree_pine_tall: { kind: 'decorations', sway: 0.22, translucency: 0.06 },
  tree_dead: { kind: 'decorations', sway: 0.1 },
  tree_broadleaf: { kind: 'decorations', sway: 0.2, translucency: 0.08 },
  tree_palm: { kind: 'decorations', sway: 0.35, translucency: 0.08 },
  tree_alien: {
    kind: 'decorations',
    glow: 1.1,
    sway: 0.12,
    pulse: { amount: 0.25, speed: 0.15 },
    lamp: { color: 0x40e0d0, intensity: 30, distance: 10, at: 0.7 },
  },
  tree_mushroom: {
    kind: 'decorations',
    glow: 3,
    sway: 0.05,
    pulse: { amount: 0.25, speed: 0.12 },
    lamp: { color: 0x40e0d0, intensity: 30, distance: 9, at: 0.5 },
  },
  crystal_formation: {
    kind: 'decorations',
    glow: 0.6,
    translucency: 0.3,
    lamp: { color: 0xb060ff, intensity: 30, distance: 9, at: 0.5 },
  },
  shrub: { kind: 'decorations', sway: 0.6, translucency: 0.08 },
  debris: { kind: 'decorations' },
  ruined_wall: { kind: 'decorations' },
};

const UNKNOWN_SIZE: ModelSize = { length: 1, width: 1, height: 1.5 };

export function getModelSize(id: string): ModelSize {
  return (sizes as Record<string, ModelSize>)[id] ?? UNKNOWN_SIZE;
}

/** Faster than this many times its walking pace, a soldier runs. */
export const RUN_FROM = 1.9;

/** How fast the ground passes under the feet in each clip, in meters per second. */
export function getClipSpeeds(id: string): { walk: number; run: number } {
  return (clipSpeeds as Record<string, { walk: number; run: number }>)[id] ?? { walk: 1.5, run: 3 };
}

/**
 * Where shots leave the turret of a model that stands at the origin, or null if they leave
 * somewhere else. The angles are like `Transform.rotation`, and `z` is the y of the map.
 */
export function getTurretMuzzle(
  modelId: string,
  hull: number,
  gun: number
): { x: number; y: number; z: number } | null {
  const turret = MODELS[modelId]?.machine?.turret;
  if (!turret?.muzzle) return null;
  const [ahead, aside] = turret.pivot;
  const { reach, up } = turret.muzzle;
  return {
    x: ahead * Math.cos(hull) + aside * Math.sin(hull) + reach * Math.cos(gun),
    y: up,
    z: aside * Math.cos(hull) - ahead * Math.sin(hull) - reach * Math.sin(gun),
  };
}

/** Half of the longer side, seen from above. */
export function getModelRadius(id: string): number {
  const { length, width } = getModelSize(id);
  return Math.max(length, width) / 2;
}

/** How high buildings that have lifted off fly. */
export const FLYING_BUILDING_HEIGHT = 4.5;

/** How high a flying unit flies. Only means something for units that do. */
export function getAltitude(unitId: string): number {
  return MODELS[unitId]?.altitude ?? DEFAULT_ALTITUDE;
}
