/** How the computer plays the Dominion: infantry first, then tanks and aircraft from the same few buildings. */

import { registerFactionAIConfig } from '../aiConfig';
import { createFactionAI } from '../createFactionAI';

registerFactionAIConfig(
  createFactionAI({
    factionId: 'dominion',
    factionName: 'Dominion',
    worker: 'fabricator',
    base: 'headquarters',
    baseCost: 400,
    supplyBuilding: 'supply_cache',
    extractor: 'extractor',
    extractorCost: 75,
    barracks: 'infantry_bay',
    tower: 'garrison',
    buildings: [
      { id: 'infantry_bay', trains: true, workers: 6, minerals: 150, priority: 85 },
      { id: 'infantry_bay', workers: 11, minerals: 150, perBase: 2, total: 6, priority: 82 },
      { id: 'research_module', armySupply: 3, minerals: 50, plasma: 25, priority: 79 },
      {
        id: 'forge',
        trains: true,
        workers: 15,
        after: ['extractor'],
        minerals: 150,
        plasma: 75,
        priority: 78,
      },
      { id: 'tech_center', armySupply: 8, minerals: 125, priority: 74 },
      {
        id: 'research_module',
        armySupply: 8,
        after: ['forge'],
        minerals: 50,
        plasma: 25,
        perBase: 2,
        total: 4,
        priority: 69,
      },
      { id: 'hangar', trains: true, armySupply: 14, minerals: 150, plasma: 100, priority: 67 },
      { id: 'arsenal', armySupply: 20, minerals: 150, plasma: 100, priority: 66 },
      { id: 'forge', workers: 24, minerals: 150, plasma: 100, total: 2, priority: 64 },
      { id: 'hangar', workers: 30, minerals: 150, plasma: 100, total: 2, priority: 61 },
    ],
    upgrades: [
      { id: 'combat_stim', armySupply: 10 },
      { id: 'infantry_weapons_1', armySupply: 12 },
      { id: 'combat_shield', armySupply: 14 },
      { id: 'infantry_armor_1', armySupply: 16 },
      { id: 'bombardment_systems', armySupply: 18 },
      { id: 'vehicle_weapons_1', armySupply: 22 },
      { id: 'concussive_shells', armySupply: 22 },
      { id: 'infantry_weapons_2', armySupply: 26 },
      { id: 'vehicle_armor_1', armySupply: 28 },
      { id: 'ship_weapons_1', armySupply: 28 },
      { id: 'cloaking_field', armySupply: 30 },
      { id: 'infantry_armor_2', armySupply: 30 },
      { id: 'ship_armor_1', armySupply: 34 },
      { id: 'vehicle_weapons_2', armySupply: 36 },
      { id: 'infantry_weapons_3', armySupply: 42 },
      { id: 'vehicle_armor_2', armySupply: 44 },
      { id: 'infantry_armor_3', armySupply: 46 },
      { id: 'vehicle_weapons_3', armySupply: 50 },
    ],
    antiAir: ['trooper', 'breacher', 'valkyrie', 'colossus'],
    support: [
      { id: 'lifter', count: 2, armySupply: 14 },
      { id: 'overseer', count: 1, armySupply: 16 },
      { id: 'operative', count: 1, armySupply: 20 },
    ],
    harassUnits: ['scorcher', 'vanguard', 'valkyrie', 'specter'],
    scoutUnit: 'trooper',
    armies: {
      balanced: [
        { trooper: 55, breacher: 35, scorcher: 10 },
        { trooper: 40, breacher: 15, scorcher: 15, devastator: 15, valkyrie: 10, colossus: 5 },
        { trooper: 30, devastator: 20, colossus: 20, valkyrie: 10, breacher: 10, dreadnought: 10 },
      ],
      aggressive: [
        { trooper: 60, breacher: 20, scorcher: 20 },
        { trooper: 45, breacher: 20, scorcher: 15, valkyrie: 10, specter: 10 },
        { trooper: 30, scorcher: 20, specter: 20, colossus: 20, valkyrie: 10 },
      ],
      heavy: [
        { trooper: 50, breacher: 25, devastator: 25 },
        { trooper: 30, devastator: 25, colossus: 20, breacher: 15, valkyrie: 10 },
        { colossus: 30, devastator: 20, trooper: 20, dreadnought: 20, valkyrie: 10 },
      ],
    },
  })
);
