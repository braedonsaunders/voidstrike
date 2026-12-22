/**
 * Vitest Test Setup
 *
 * This file initializes the DefinitionRegistry with data from JSON files
 * before any tests run. This ensures that proxy objects like UNIT_DEFINITIONS,
 * BUILDING_DEFINITIONS, etc. work correctly in tests.
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import { DefinitionRegistry } from '@/engine/definitions/DefinitionRegistry';
import type {
  UnitDefinition,
  BuildingDefinition,
  ResearchDefinition,
  AbilityDefinition,
  WallUpgradeDefinition,
  FactionManifest,
  UnitCategory,
} from '@/engine/definitions/types';

/**
 * Load JSON file from the public/data directory
 */
function loadJSON<T>(relativePath: string): T {
  const absolutePath = resolve(__dirname, '..', 'public', 'data', relativePath);
  const content = readFileSync(absolutePath, 'utf-8');
  return JSON.parse(content) as T;
}

/**
 * Initialize the DefinitionRegistry with test data from JSON files
 */
function initializeTestDefinitions(): void {
  // Skip if already initialized
  if (DefinitionRegistry.isInitialized()) {
    return;
  }

  const { factions } = loadJSON<{ factions: string[] }>('game.json');
  for (const id of factions) {
    const load = <T>(file: string): T => loadJSON<T>(`factions/${id}/${file}`);
    const manifest = load<FactionManifest>('manifest.json');
    const buildings = load<Record<string, BuildingDefinition>>(manifest.buildingsFile);
    const { researchModule = {}, productionModule = {} } = manifest.addonUnits ?? {};

    DefinitionRegistry.registerFaction(id, {
      manifest,
      units: load<Record<string, UnitDefinition>>(manifest.unitsFile),
      buildings,
      research: load<Record<string, ResearchDefinition>>(manifest.researchFile),
      abilities: load<Record<string, AbilityDefinition>>(manifest.abilitiesFile),
      walls: Object.fromEntries(
        Object.entries(buildings).filter(([, building]) => 'isWall' in building && building.isWall)
      ) as Record<string, BuildingDefinition & { isWall: true }>,
      wallUpgrades: manifest.wallUpgradesFile
        ? load<Record<string, WallUpgradeDefinition>>(manifest.wallUpgradesFile)
        : undefined,
      unitTypes: (manifest.unitTypes ?? {}) as Record<string, UnitCategory>,
      addonUnits: { researchModule, productionModule },
    });
  }
}

// Initialize definitions when this module is loaded
initializeTestDefinitions();

// Export for use in individual tests if needed
export { initializeTestDefinitions };
