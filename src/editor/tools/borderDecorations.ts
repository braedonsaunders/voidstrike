/** Rows of rocks, crystals or trees along the edges of a map. */

import { BIOME_TREES } from '@/data/maps/MapTypes';
import { SeededRandom } from '@/utils/math';
import type { EditorMapData, EditorObject } from '../config/EditorConfig';
import { createObjectId, isBase } from '../objects';

export const BORDER_STYLES = [
  { value: 'rocks', label: 'Rocks' },
  { value: 'crystals', label: 'Crystals' },
  { value: 'trees', label: 'Trees' },
  { value: 'dead_trees', label: 'Dead trees' },
  { value: 'alien', label: 'Alien' },
  { value: 'mixed', label: 'Mixed' },
] as const;

export type BorderStyle = (typeof BORDER_STYLES)[number]['value'];

export interface BorderSettings {
  style: BorderStyle;
  /** Decorations per cell of the outline, from 0 to 1. */
  density: number;
  scale: number;
}

const MODELS: Record<Exclude<BorderStyle, 'trees'>, readonly string[]> = {
  rocks: ['rocks_large', 'rocks_small', 'rock_single'],
  crystals: ['crystal_formation'],
  dead_trees: ['tree_dead'],
  alien: ['tree_alien', 'crystal_formation'],
  mixed: ['rocks_large', 'rocks_small', 'crystal_formation', 'tree_dead'],
};

/** Large decorations at the very edge, smaller ones further in. */
const ROWS = [
  { inset: 4, jitter: 4, scale: 1, density: 1 },
  { inset: 10, jitter: 3, scale: 0.6, density: 0.7 },
];
const BASE_CLEARANCE = 20;

export function addBorderDecorations(
  original: EditorMapData,
  { style, density, scale }: BorderSettings
): EditorMapData {
  const map = removeBorderDecorations(original);
  const random = new SeededRandom(Date.now());
  const bases = map.objects.filter(isBase);
  const models = style === 'trees' ? BIOME_TREES[original.biomeId] : MODELS[style];
  const added: EditorObject[] = [];

  for (const row of ROWS) {
    const width = map.width - row.inset * 2;
    const height = map.height - row.inset * 2;
    const outline = 2 * (width + height);
    const count = Math.floor(outline * density * row.density * 0.5);
    for (let i = 0; i < count; i++) {
      const edge = pointOnRectangle((i / count) * outline, width, height);
      const x = row.inset + edge.x + (random.next() - 0.5) * row.jitter;
      const y = row.inset + edge.y + (random.next() - 0.5) * row.jitter;
      if (bases.some((base) => Math.hypot(base.x - x, base.y - y) < BASE_CLEARANCE)) continue;
      added.push({
        id: createObjectId(),
        type: `decoration_${models[random.nextInt(0, models.length - 1)]}`,
        x,
        y,
        properties: {
          scale: scale * row.scale * (0.7 + random.next() * 0.6),
          rotation: random.next() * Math.PI * 2,
          isBorder: true,
        },
      });
    }
  }
  return { ...map, objects: [...map.objects, ...added] };
}

/** Removes what `addBorderDecorations` added, leaving everything placed by hand. */
export function removeBorderDecorations(map: EditorMapData): EditorMapData {
  const objects = map.objects.filter(({ properties }) => !properties?.isBorder);
  return objects.length === map.objects.length ? map : { ...map, objects };
}

function pointOnRectangle(
  distance: number,
  width: number,
  height: number
): { x: number; y: number } {
  if (distance < width) return { x: distance, y: 0 };
  if (distance < width + height) return { x: width, y: distance - width };
  if (distance < 2 * width + height) return { x: 2 * width + height - distance, y: height };
  return { x: 0, y: 2 * (width + height) - distance };
}
