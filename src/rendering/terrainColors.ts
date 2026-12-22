/**
 * Flat colors for maps seen from above: the minimap, lobby thumbnails and the
 * map editor.
 */

import type { MapCell, MapData } from '@/data/maps/MapTypes';
import type { BiomeType } from './Biomes';

export type RGB = [number, number, number];

const DEEP_WATER: RGB = [24, 58, 96];
const SHALLOW_WATER: RGB = [48, 104, 140];
const LIGHT_FOREST: RGB = [52, 92, 50];
const DENSE_FOREST: RGB = [34, 62, 38];
const MUD: RGB = [92, 72, 48];
const ROAD: RGB = [150, 142, 128];
const VOID: RGB = [10, 8, 18];
const PLATFORM: RGB = [120, 122, 132];

const GROUND_COLORS: Record<BiomeType, TerrainPalette> = {
  grassland: { ground: [92, 110, 58], cliff: [110, 106, 98] },
  desert: { ground: [196, 163, 112], cliff: [139, 96, 66] },
  frozen: { ground: [200, 216, 232], cliff: [120, 136, 160] },
  volcanic: { ground: [70, 60, 54], cliff: [58, 48, 46] },
  void: { ground: [58, 46, 92], cliff: [46, 34, 72] },
  jungle: { ground: [66, 92, 44], cliff: [90, 96, 74] },
  ocean: { ground: [206, 190, 150], cliff: [122, 134, 138] },
};

/** Brightness given to the strongest channel of dark ground colors. */
const MIN_BRIGHTNESS = 150;

const FEATURE_COLORS: Partial<Record<string, RGB>> = {
  water_deep: DEEP_WATER,
  water_shallow: SHALLOW_WATER,
  forest_light: LIGHT_FOREST,
  forest_dense: DENSE_FOREST,
  mud: MUD,
  road: ROAD,
  void: VOID,
};

export interface TerrainPalette {
  ground: RGB;
  cliff: RGB;
}

/** Dark biomes are lifted, or the map would be unreadable at this size. */
function brighten(rgb: RGB): RGB {
  const boost = Math.max(1, MIN_BRIGHTNESS / Math.max(...rgb));
  return rgb.map((channel) => channel * boost) as RGB;
}

export function getTerrainPalette(biome: MapData['biome'] | undefined): TerrainPalette {
  const { ground, cliff } = GROUND_COLORS[biome ?? 'grassland'];
  return {
    ground: brighten(ground),
    cliff: brighten(cliff).map((channel) => channel * 0.45) as RGB,
  };
}

/** Writes one opaque RGBA pixel, brighter where the ground is higher. */
export function writeCellColor(
  pixels: Uint8Array | Uint8ClampedArray,
  offset: number,
  cell: MapCell,
  palette: TerrainPalette
): void {
  const feature = cell.feature ?? 'none';
  const base =
    FEATURE_COLORS[feature] ??
    (cell.terrain === 'unwalkable'
      ? palette.cliff
      : cell.terrain === 'platform'
        ? PLATFORM
        : palette.ground);
  const light = feature.startsWith('water')
    ? 1
    : 0.4 + (cell.elevation / 255) * 0.75 + (cell.terrain === 'ramp' ? 0.12 : 0);
  for (let channel = 0; channel < 3; channel++) {
    pixels[offset + channel] = Math.min(255, base[channel] * light);
  }
  pixels[offset + 3] = 255;
}

/** One pixel per map cell. */
export function drawTerrain(
  map: Pick<MapData, 'width' | 'height' | 'terrain' | 'biome'>
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = map.width;
  canvas.height = map.height;
  const context = canvas.getContext('2d')!;
  const image = context.createImageData(map.width, map.height);
  const palette = getTerrainPalette(map.biome);
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      writeCellColor(image.data, (y * map.width + x) * 4, map.terrain[y][x], palette);
    }
  }
  context.putImageData(image, 0, 0);
  return canvas;
}
