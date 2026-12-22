import type { Building } from '@/engine/components/Building';
import { DefinitionRegistry } from '@/engine/definitions/DefinitionRegistry';
import type { FactionManifest } from '@/engine/definitions/types';
import { BUILDING_DEFINITIONS } from './buildings/dominion';

export function getFaction(factionId: string): FactionManifest {
  return DefinitionRegistry.getManifest(factionId);
}

export function getFactions(): FactionManifest[] {
  return DefinitionRegistry.getManifests();
}

/** Bases take in resources and train workers. */
export function isBase(buildingId: string): boolean {
  return BUILDING_DEFINITIONS[buildingId]?.isBase === true;
}

export function isExtractor(buildingId: string): boolean {
  return BUILDING_DEFINITIONS[buildingId]?.isExtractor === true;
}

export function trainsWorkers({ faction, canProduce }: Pick<Building, 'faction' | 'canProduce'>) {
  return canProduce.includes(getFaction(faction).roles.worker);
}
