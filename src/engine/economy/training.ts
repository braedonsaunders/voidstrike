import { RESEARCH_MODULE_UNITS } from '@/data/buildings/dominion';
import type { UnitDefinition } from '../components/unit/types';
import type { Building } from '../components/Building';

/** Supply it takes to train a unit, including everything that hatches together with it. */
export function getTrainingSupply({ supplyCost, broodSize = 1 }: UnitDefinition): number {
  return supplyCost * broodSize;
}

/** Whether a building trains a unit, by itself or with the Research Module it has. */
export function canTrain(building: Building, unitId: string): boolean {
  if (building.canProduce.includes(unitId)) return true;
  return (
    building.hasTechLab() && (RESEARCH_MODULE_UNITS[building.buildingId] ?? []).includes(unitId)
  );
}
