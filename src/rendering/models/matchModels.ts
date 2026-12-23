import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import type { MapData } from '@/data/maps';
import { MODELS } from '@/data/models';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';

/** Models that a match needs before it starts. The definitions have to be loaded. */
export function getMatchModels(races: Iterable<string>, map: MapData | null): string[] {
  const played = new Set(races);
  const ids = new Set(['minerals', 'plasma']);
  for (const [id, { faction }] of Object.entries({
    ...UNIT_DEFINITIONS,
    ...BUILDING_DEFINITIONS,
  })) {
    if (played.has(faction)) ids.add(id);
  }
  for (const { type } of map?.decorations ?? []) ids.add(type);
  if (map?.watchTowers.length) ids.add('alien_tower');
  return [...ids].filter((id) => id in MODELS);
}
