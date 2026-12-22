/**
 * Graphics settings and the presets players choose from.
 *
 * Every strength and amount can be 0, which switches the effect off and skips
 * its cost, so there are no separate on/off settings.
 */

export type GraphicsPresetName = 'low' | 'medium' | 'high' | 'ultra';
export type GraphicsQuality = 'off' | 'low' | 'medium' | 'high' | 'ultra';

export interface GraphicsSettings {
  /** Share of the width and height that is drawn. Temporal upscaling rebuilds the rest. */
  renderScale: number;
  /** Upper limit for the pixel density of the screen. */
  maxPixelRatio: number;
  /** Frames per second, or 0 for no limit. */
  maxFPS: number;
  /** Temporal anti-aliasing and upscaling. */
  antiAliasing: boolean;
  sharpness: number;

  shadows: GraphicsQuality;
  /** Darkens creases and contact points. */
  ambientOcclusion: boolean;
  /** Light bouncing between surfaces. Includes ambient occlusion. */
  globalIllumination: boolean;
  /** Screen space reflections on metal and water. */
  reflections: boolean;
  /** How many explosions, muzzle flashes and lamps light their surroundings at once. */
  dynamicLights: number;
  bloom: number;
  /** Distance haze. */
  haze: number;

  /** Scales the distances at which models switch to simpler versions. */
  detailDistance: number;
  /** Grass and pebbles on the ground, 0-1. */
  groundCover: number;
  /** Amount of smoke, sparks and weather, 0-2. */
  particles: number;

  exposure: number;
  saturation: number;
  contrast: number;
  vignette: number;
}

const COMMON = {
  maxFPS: 0,
  exposure: 1,
  saturation: 1,
  contrast: 1,
} satisfies Partial<GraphicsSettings>;

export const GRAPHICS_PRESETS: Record<GraphicsPresetName, GraphicsSettings> = {
  low: {
    ...COMMON,
    renderScale: 0.6,
    maxPixelRatio: 1,
    antiAliasing: true,
    sharpness: 0.4,
    shadows: 'low',
    ambientOcclusion: false,
    globalIllumination: false,
    reflections: false,
    dynamicLights: 0,
    bloom: 0,
    haze: 1,
    detailDistance: 0.5,
    groundCover: 0,
    particles: 0.5,
    vignette: 0,
  },
  medium: {
    ...COMMON,
    renderScale: 0.67,
    maxPixelRatio: 1.5,
    antiAliasing: true,
    sharpness: 0.35,
    shadows: 'high',
    ambientOcclusion: true,
    globalIllumination: false,
    reflections: false,
    dynamicLights: 24,
    bloom: 0.3,
    haze: 1,
    detailDistance: 1,
    groundCover: 0.75,
    particles: 1,
    vignette: 0.25,
  },
  high: {
    ...COMMON,
    renderScale: 0.85,
    maxPixelRatio: 2,
    antiAliasing: true,
    sharpness: 0.3,
    shadows: 'ultra',
    ambientOcclusion: true,
    globalIllumination: true,
    reflections: false,
    dynamicLights: 48,
    bloom: 0.3,
    haze: 1,
    detailDistance: 1.6,
    groundCover: 1,
    particles: 1.2,
    vignette: 0.25,
  },
  ultra: {
    ...COMMON,
    renderScale: 1,
    maxPixelRatio: 2,
    antiAliasing: true,
    sharpness: 0.25,
    shadows: 'ultra',
    ambientOcclusion: true,
    globalIllumination: true,
    reflections: true,
    dynamicLights: 64,
    bloom: 0.35,
    haze: 1,
    detailDistance: 2,
    groundCover: 1,
    particles: 1.5,
    vignette: 0.25,
  },
};

export const PRESET_DESCRIPTIONS: Record<GraphicsPresetName, string> = {
  low: 'For older laptops and phones',
  medium: 'For most laptops',
  high: 'Light that bounces, for gaming computers and newer Macs',
  ultra: 'Adds reflections and full resolution, for fast graphics cards',
};

export const DEFAULT_PRESET: GraphicsPresetName = 'high';

/** Settings that depend on taste or the display, which a change of preset leaves alone. */
const PERSONAL_SETTINGS = [
  'maxFPS',
  'exposure',
  'saturation',
  'contrast',
] as const satisfies readonly (keyof GraphicsSettings)[];

export function applyPreset(
  settings: GraphicsSettings,
  preset: GraphicsPresetName
): GraphicsSettings {
  const personal = Object.fromEntries(PERSONAL_SETTINGS.map((key) => [key, settings[key]]));
  return { ...GRAPHICS_PRESETS[preset], ...personal };
}

/** The preset these settings amount to, or null if the player changed something. */
export function findPreset(settings: GraphicsSettings): GraphicsPresetName | null {
  const names = Object.keys(GRAPHICS_PRESETS) as GraphicsPresetName[];
  return (
    names.find((name) => {
      const preset = applyPreset(settings, name);
      return (Object.keys(preset) as (keyof GraphicsSettings)[]).every(
        (key) => preset[key] === settings[key]
      );
    }) ?? null
  );
}
