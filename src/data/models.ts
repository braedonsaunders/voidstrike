/**
 * What every model is and how it behaves. Sizes come from the model files: the
 * art pipeline writes them to modelSizes.json when it exports a model.
 *
 * Has to stay free of three.js, since the simulation reads it too.
 */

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
  scorcher: {
    kind: 'units',
    trails: [{ type: 'dust', points: both(-0.4, 0.03, 0.35), perSecond: 12, scale: 0.9 }],
  },
  devastator: {
    kind: 'units',
    trails: [
      { type: 'dust', points: both(-0.42, 0.03, 0.36), perSecond: 9, scale: 1.2 },
      { type: 'exhaust', points: [[-0.48, 0.45, 0]], perSecond: 5, scale: 0.6 },
    ],
  },
  kraken: { kind: 'units', trails: wake(1.2) },
  valkyrie: { kind: 'units', altitude: 8, trails: jet(both(-0.46, 0.5, 0.12), 0.7) },
  lifter: {
    kind: 'units',
    altitude: 6,
    trails: [
      {
        type: 'thruster',
        points: [...both(0.22, 0.25, 0.42), ...both(-0.28, 0.25, 0.42)],
        perSecond: 22,
        scale: 0.7,
        isConstant: true,
      },
    ],
  },
  specter: { kind: 'units', altitude: 8, trails: jet(both(-0.46, 0.5, 0.1), 0.7) },
  overseer: { kind: 'units', altitude: 6, pulse: { amount: 0.4, speed: 0.6 } },
  dreadnought: {
    kind: 'units',
    altitude: 10,
    trails: jet([...both(-0.48, 0.45, 0.28), ...both(-0.48, 0.45, 0.1)], 1.5),
  },
  mariner: { kind: 'units', trails: wake(0.8) },
  stingray: { kind: 'units', trails: wake(1) },
  corsair: {
    kind: 'units',
    trails: [
      ...wake(1.2),
      { type: 'exhaust', points: [[-0.1, 0.95, 0]], perSecond: 3, scale: 0.8 },
    ],
  },
  leviathan: {
    kind: 'units',
    trails: [...wake(1.7), { type: 'exhaust', points: [[-0.1, 0.9, 0]], perSecond: 4, scale: 1.2 }],
  },
  hunter: {
    kind: 'units',
    trails: [{ type: 'bubbles', points: [[-0.48, 0.3, 0]], perSecond: 10, scale: 0.7 }],
  },

  headquarters: { kind: 'buildings' },
  orbital_station: { kind: 'buildings', pulse: { amount: 0.35, speed: 0.4 } },
  bastion: { kind: 'buildings' },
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
    lamp: { color: 0xffa040, intensity: 60, distance: 12, at: 0.6 },
  },
  ops_center: { kind: 'buildings', pulse: { amount: 0.3, speed: 0.4 } },
  radar_array: { kind: 'buildings' },
  defense_turret: { kind: 'buildings' },
  research_module: { kind: 'buildings' },
  production_module: { kind: 'buildings' },
  wall_segment: { kind: 'buildings' },
  wall_gate: { kind: 'buildings' },
  offshore_platform: { kind: 'buildings' },
  offshore_platform_armed: { kind: 'buildings' },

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

/** Half of the longer side, seen from above. */
export function getModelRadius(id: string): number {
  const { length, width } = getModelSize(id);
  return Math.max(length, width) / 2;
}

/** How high a flying unit flies. Only means something for units that do. */
export function getAltitude(unitId: string): number {
  return MODELS[unitId]?.altitude ?? DEFAULT_ALTITUDE;
}
