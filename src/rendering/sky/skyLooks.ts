import type { BiomeType } from '../Biomes';

type Direction = readonly [x: number, y: number, z: number];

export interface PlanetLook {
  /** Where it stands. Up is y. */
  at: Direction;
  /** Its radius, as a share of the distance: 0.1 is about six degrees. */
  size: number;
  dark: number;
  bright: number;
  ring?: number;
  /** How much of it can be seen through the air, 0-1. */
  strength: number;
}

/** What a sky is painted with. Colors are those of the light, not of a picture of it. */
export interface SkyLook {
  sun: { at: Direction; color: number; strength: number; glow: number };
  zenith: number;
  horizon: number;
  /** Where the ground ends in the distance. */
  haze: number;
  /** Of all of the above. */
  brightness: number;
  clouds: { cover: number; light: number; shade: number; opacity: number; streaks: number };
  stars: number;
  planets: readonly PlanetLook[];
  mountains: { far: number; near: number; height: number; snow: number };
  /** Curtains of light, or clouds between the stars. */
  veil?: { color: number; second: number; strength: number; isNebula: boolean };
}

export const SKIES: Record<BiomeType, SkyLook> = {
  grassland: {
    sun: { at: [0.55, 0.5, 0.4], color: 0xfff0d0, strength: 14, glow: 0.7 },
    zenith: 0x2f6fc4,
    horizon: 0xb4d3ec,
    haze: 0xb7cfe0,
    brightness: 1.05,
    clouds: { cover: 0.5, light: 0xffffff, shade: 0x8499b4, opacity: 0.92, streaks: 0.15 },
    stars: 0,
    planets: [
      { at: [-0.75, 0.42, -0.6], size: 0.13, dark: 0x8fb4d8, bright: 0xf2efe8, strength: 0.62 },
      { at: [-0.35, 0.62, -0.8], size: 0.028, dark: 0x9fbedb, bright: 0xffffff, strength: 0.5 },
    ],
    mountains: { far: 0x8fadc4, near: 0x587a6c, height: 1, snow: 0.35 },
  },
  desert: {
    sun: { at: [0.65, 0.42, 0.35], color: 0xffdfa8, strength: 16, glow: 1.1 },
    zenith: 0x4a83bd,
    horizon: 0xf0d3a4,
    haze: 0xe6cda6,
    brightness: 1.05,
    clouds: { cover: 0.24, light: 0xfff2dc, shade: 0xc9a47c, opacity: 0.7, streaks: 0.85 },
    stars: 0,
    planets: [
      {
        at: [-0.7, 0.34, -0.5],
        size: 0.2,
        dark: 0xc08a5c,
        bright: 0xf7dfb8,
        ring: 0xe8cda0,
        strength: 0.6,
      },
    ],
    mountains: { far: 0xc99f76, near: 0x9a6844, height: 0.75, snow: 0 },
  },
  frozen: {
    sun: { at: [0.6, 0.3, 0.45], color: 0xffe6cc, strength: 13, glow: 0.9 },
    zenith: 0x24508e,
    horizon: 0xc2d8ec,
    haze: 0xcad9e7,
    brightness: 1,
    clouds: { cover: 0.32, light: 0xffffff, shade: 0x8fa6c4, opacity: 0.8, streaks: 0.6 },
    stars: 0.25,
    planets: [
      { at: [-0.6, 0.38, -0.75], size: 0.1, dark: 0x5f86b8, bright: 0xe6f2ff, strength: 0.5 },
    ],
    mountains: { far: 0xa9c0d8, near: 0x7d9ab8, height: 1.7, snow: 1 },
    veil: { color: 0x3cf0b0, second: 0x5a7cff, strength: 0.5, isNebula: false },
  },
  volcanic: {
    sun: { at: [0.6, 0.2, 0.4], color: 0xff9a50, strength: 9, glow: 1.2 },
    zenith: 0x2a2430,
    horizon: 0x85584a,
    haze: 0x5a3f37,
    brightness: 0.95,
    clouds: { cover: 0.62, light: 0xa4735f, shade: 0x2a2226, opacity: 0.85, streaks: 0.45 },
    stars: 0.35,
    planets: [
      {
        at: [-0.5, 0.42, -0.8],
        size: 0.15,
        dark: 0x4a1c14,
        bright: 0xe89058,
        ring: 0xb06a40,
        strength: 0.75,
      },
    ],
    mountains: { far: 0x4a1e16, near: 0x1e100e, height: 1.5, snow: 0 },
  },
  void: {
    sun: { at: [0.5, 0.45, 0.5], color: 0xd8ccff, strength: 9, glow: 0.8 },
    zenith: 0x06030f,
    horizon: 0x33265e,
    haze: 0x29204c,
    brightness: 1.1,
    clouds: { cover: 0.12, light: 0x7a58c8, shade: 0x1a1038, opacity: 0.5, streaks: 0.9 },
    stars: 1,
    planets: [
      { at: [-0.65, 0.42, -0.62], size: 0.24, dark: 0x1c1040, bright: 0xa884ff, strength: 0.95 },
      { at: [0.1, 0.6, -0.8], size: 0.045, dark: 0x30205c, bright: 0xffc8f0, strength: 0.95 },
    ],
    mountains: { far: 0x2c1a58, near: 0x140b2c, height: 1.6, snow: 0 },
    veil: { color: 0x8a3cff, second: 0x2a6cff, strength: 0.8, isNebula: true },
  },
  jungle: {
    sun: { at: [0.5, 0.55, 0.35], color: 0xfff0c0, strength: 13, glow: 1 },
    zenith: 0x3c86a4,
    horizon: 0xc6dcb4,
    haze: 0xb2c9a8,
    brightness: 1,
    clouds: { cover: 0.56, light: 0xfffbe8, shade: 0x86a08c, opacity: 0.85, streaks: 0.25 },
    stars: 0,
    planets: [
      {
        at: [-0.7, 0.45, -0.55],
        size: 0.19,
        dark: 0x6f9c98,
        bright: 0xf6f0d0,
        ring: 0xdce4c4,
        strength: 0.62,
      },
    ],
    mountains: { far: 0x83a58c, near: 0x456a4c, height: 1.25, snow: 0 },
  },
  ocean: {
    sun: { at: [0.55, 0.42, 0.45], color: 0xffecc8, strength: 15, glow: 0.9 },
    zenith: 0x1f66bd,
    horizon: 0xaed6ef,
    haze: 0xb0d0e2,
    brightness: 1.05,
    clouds: { cover: 0.48, light: 0xffffff, shade: 0x86a2c0, opacity: 0.92, streaks: 0.1 },
    stars: 0,
    planets: [
      { at: [-0.68, 0.36, -0.62], size: 0.16, dark: 0x7cabd6, bright: 0xf6f1e6, strength: 0.62 },
      { at: [-0.2, 0.55, -0.85], size: 0.03, dark: 0x8cb8dc, bright: 0xffffff, strength: 0.55 },
    ],
    mountains: { far: 0x8fb4cc, near: 0x5f8494, height: 0.6, snow: 0 },
  },
};
