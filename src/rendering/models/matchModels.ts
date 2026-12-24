import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { getFaction } from '@/data/factions';
import type { MapData } from '@/data/maps';
import { getExtraModels } from '@/data/looks';
import { MODELS } from '@/data/models';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';

export interface MatchModels {
  /** What can be seen within the first minutes. The match waits for these. */
  opening: string[];
  /** The rest, which can arrive while everybody is still building their base. */
  later: string[];
}

function hasWater({ terrain }: MapData): boolean {
  return terrain.some((row) => row.some(({ feature }) => feature?.startsWith('water')));
}

/** Models that a match needs. The definitions have to be loaded. */
export function getMatchModels(races: Iterable<string>, map: MapData | null): MatchModels {
  const opening = new Set(['minerals', 'plasma']);
  for (const { type } of map?.decorations ?? []) opening.add(type);
  if (map?.watchTowers.length) opening.add('alien_tower');

  const played = new Set(races);
  for (const race of played) {
    const { roles, buildMenu } = getFaction(race);
    for (const id of [...Object.values(roles), ...buildMenu.basic]) {
      opening.add(id);
      for (const unit of BUILDING_DEFINITIONS[id]?.canProduce ?? []) opening.add(unit);
    }
  }

  const later: string[] = [];
  const needsShips = map !== null && hasWater(map);
  for (const { id, faction, isNaval, transformModes } of Object.values(UNIT_DEFINITIONS)) {
    if (played.has(faction) && (needsShips || !isNaval)) {
      later.push(id, ...getExtraModels(id, transformModes));
    }
  }
  for (const definition of Object.values(BUILDING_DEFINITIONS)) {
    const { id, faction, requiresDeepWater, requiresWaterAdjacent } = definition;
    const isOnWater = requiresDeepWater || requiresWaterAdjacent;
    if (played.has(faction) && (needsShips || !isOnWater)) later.push(id);
  }
  return {
    opening: [...opening].filter((id) => id in MODELS),
    later: [...new Set(later)].filter((id) => id in MODELS && !opening.has(id)),
  };
}
