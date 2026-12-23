/** How the computer plays the Swarm: many cheap creatures, more bases and constant pressure. */

import { registerFactionAIConfig } from '../aiConfig';
import { createFactionAI } from '../createFactionAI';

registerFactionAIConfig(
  createFactionAI({
    factionId: 'swarm',
    factionName: 'Swarm',
    worker: 'grub',
    base: 'hive',
    baseCost: 350,
    supplyBuilding: 'warren',
    extractor: 'gullet',
    extractorCost: 50,
    barracks: 'spawning_pit',
    tower: 'thornspire',
    buildings: [
      { id: 'spawning_pit', trains: true, workers: 6, minerals: 175, priority: 85 },
      { id: 'evolution_den', armySupply: 6, minerals: 75, priority: 76 },
      {
        id: 'bone_forge',
        trains: true,
        workers: 12,
        after: ['gullet'],
        minerals: 150,
        plasma: 75,
        priority: 74,
      },
      { id: 'spawning_pit', workers: 20, minerals: 175, perBase: 2, total: 7, priority: 59 },
      {
        id: 'aerie',
        trains: true,
        armySupply: 14,
        minerals: 150,
        plasma: 125,
        priority: 67,
      },
      { id: 'bone_forge', workers: 26, minerals: 150, plasma: 100, total: 3, priority: 58 },
      { id: 'aerie', workers: 32, minerals: 150, plasma: 125, total: 2, priority: 57 },
    ],
    upgrades: [
      { id: 'adrenal_glands', armySupply: 8 },
      { id: 'swarm_claws_1', armySupply: 10 },
      { id: 'swarm_hide_1', armySupply: 14 },
      { id: 'burrowing', armySupply: 18 },
      { id: 'swarm_claws_2', armySupply: 24 },
      { id: 'swarm_wings_1', armySupply: 26 },
      { id: 'swarm_hide_2', armySupply: 28 },
      { id: 'swarm_wings_2', armySupply: 36 },
      { id: 'swarm_claws_3', armySupply: 40 },
      { id: 'swarm_hide_3', armySupply: 44 },
    ],
    fleet: {
      dock: {
        id: 'spawnreef',
        workers: 20,
        armySupply: 15,
        after: ['bone_forge'],
        minerals: 175,
        plasma: 75,
        total: 2,
        priority: 77,
      },
      ships: { snapper: 40, razorfin: 35, maw: 35 },
    },
    antiAir: ['spitter', 'gnat', 'hivelord'],
    support: [
      { id: 'matriarch', count: 2, armySupply: 4 },
      { id: 'drifter', count: 1, armySupply: 12 },
    ],
    harassUnits: ['ripper', 'gnat'],
    scoutUnit: 'ripper',
    armies: {
      balanced: [
        { ripper: 60, spitter: 40 },
        { ripper: 35, spitter: 30, bloater: 10, stalker: 10, ravager: 10, gnat: 5 },
        {
          ripper: 25,
          spitter: 25,
          ravager: 15,
          behemoth: 10,
          stalker: 10,
          bloater: 5,
          hivelord: 10,
        },
      ],
      aggressive: [
        { ripper: 80, spitter: 20 },
        { ripper: 45, spitter: 20, bloater: 15, gnat: 15, stalker: 5 },
        { ripper: 35, spitter: 20, bloater: 10, gnat: 15, behemoth: 15, ravager: 5 },
      ],
      heavy: [
        { ripper: 45, spitter: 55 },
        { spitter: 35, ripper: 20, stalker: 20, ravager: 20, gnat: 5 },
        { spitter: 20, behemoth: 20, ravager: 20, hivelord: 15, sporecaster: 10, stalker: 15 },
      ],
    },
  })
);
