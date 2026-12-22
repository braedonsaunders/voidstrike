export type BiomeType =
  'grassland' | 'desert' | 'frozen' | 'volcanic' | 'void' | 'jungle' | 'ocean';

export type WeatherType = 'none' | 'dust' | 'snow' | 'embers' | 'spores' | 'fireflies';

export interface BiomeLight {
  /** Points at the sun. Low suns cast long shadows. */
  sunDirection: [x: number, y: number, z: number];
  sunColor: number;
  sunIntensity: number;
  skyColor: number;
  horizonColor: number;
  /** Light reflected up from the ground. */
  groundColor: number;
  skyIntensity: number;
  /** How dark the shadows of clouds are, 0-1. */
  cloudShade: number;
}

export interface BiomeConfig {
  name: string;
  light: BiomeLight;
  haze: { color: number; near: number; far: number };
  /** What glows at the bottom of chasms. */
  chasm: { color: number; brightness: number };
  liquid: 'water' | 'lava' | 'void';
  /** Colors of water where it is shallow and where it is deep. */
  waterColors: [shallow: number, deep: number];
  weather: WeatherType;
}

export const BIOMES: Record<BiomeType, BiomeConfig> = {
  grassland: {
    name: 'Grassland',
    light: {
      sunDirection: [0.55, 0.75, 0.4],
      sunColor: 0xfff0d6,
      sunIntensity: 3.6,
      skyColor: 0x4f8fd6,
      horizonColor: 0xbfd6ea,
      groundColor: 0x4a5236,
      skyIntensity: 1.12,
      cloudShade: 0.45,
    },
    haze: { color: 0xa9c3d8, near: 95, far: 270 },
    chasm: { color: 0x6f9fc0, brightness: 0.12 },
    liquid: 'water',
    waterColors: [0x2f8f8c, 0x0a2f45],
    weather: 'fireflies',
  },
  desert: {
    name: 'Desert',
    light: {
      sunDirection: [0.65, 0.6, 0.35],
      sunColor: 0xffe3b8,
      sunIntensity: 4,
      skyColor: 0x6f9fce,
      horizonColor: 0xe8d3b0,
      groundColor: 0x8a6a44,
      skyIntensity: 0.98,
      cloudShade: 0.25,
    },
    haze: { color: 0xdcc6a2, near: 100, far: 290 },
    chasm: { color: 0xb07840, brightness: 0.14 },
    liquid: 'water',
    waterColors: [0x3a9a86, 0x0f4a4c],
    weather: 'dust',
  },
  frozen: {
    name: 'Frozen Wastes',
    light: {
      sunDirection: [0.6, 0.55, 0.45],
      sunColor: 0xfff2e2,
      sunIntensity: 3,
      skyColor: 0x5b8fc9,
      horizonColor: 0xcfdeec,
      groundColor: 0x8fa3b8,
      skyIntensity: 1.05,
      cloudShade: 0.4,
    },
    haze: { color: 0xc3d3e2, near: 90, far: 240 },
    chasm: { color: 0x4a9ad0, brightness: 0.28 },
    liquid: 'water',
    waterColors: [0x4f9fb4, 0x143c58],
    weather: 'snow',
  },
  volcanic: {
    name: 'Volcanic',
    light: {
      sunDirection: [0.6, 0.6, 0.4],
      sunColor: 0xffe4d0,
      sunIntensity: 4.4,
      skyColor: 0x6a5a62,
      horizonColor: 0xc07850,
      groundColor: 0x6a3420,
      skyIntensity: 1.62,
      cloudShade: 0.5,
    },
    haze: { color: 0x4a2b24, near: 80, far: 230 },
    chasm: { color: 0xff4a14, brightness: 2.4 },
    liquid: 'lava',
    waterColors: [0xff5a14, 0x7a1602],
    weather: 'embers',
  },
  void: {
    name: 'Void',
    light: {
      sunDirection: [0.5, 0.7, 0.5],
      sunColor: 0xe2d8ff,
      sunIntensity: 3.8,
      skyColor: 0x4a3a98,
      horizonColor: 0x8a68d8,
      groundColor: 0x3a2860,
      skyIntensity: 1.88,
      cloudShade: 0.35,
    },
    haze: { color: 0x1d1238, near: 80, far: 220 },
    chasm: { color: 0x7a40ff, brightness: 1.8 },
    liquid: 'void',
    waterColors: [0x7a48e8, 0x1c0a48],
    weather: 'none',
  },
  jungle: {
    name: 'Jungle',
    light: {
      sunDirection: [0.5, 0.8, 0.35],
      sunColor: 0xfff0cc,
      sunIntensity: 3.6,
      skyColor: 0x5f9cb8,
      horizonColor: 0xb9d2b4,
      groundColor: 0x34462a,
      skyIntensity: 1.2,
      cloudShade: 0.5,
    },
    haze: { color: 0x9db89c, near: 85, far: 240 },
    chasm: { color: 0x5aa088, brightness: 0.14 },
    liquid: 'water',
    waterColors: [0x4d8468, 0x12342c],
    weather: 'spores',
  },
  ocean: {
    name: 'Ocean',
    light: {
      sunDirection: [0.55, 0.7, 0.45],
      sunColor: 0xfff0d8,
      sunIntensity: 3.8,
      skyColor: 0x3f8edb,
      horizonColor: 0xb8d8ee,
      groundColor: 0x6a705a,
      skyIntensity: 1.12,
      cloudShade: 0.4,
    },
    haze: { color: 0xa6c8de, near: 100, far: 280 },
    chasm: { color: 0x4aa0c8, brightness: 0.2 },
    liquid: 'water',
    waterColors: [0x2fa3a4, 0x07304f],
    weather: 'none',
  },
};
