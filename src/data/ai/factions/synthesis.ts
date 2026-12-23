/** How the computer plays the Synthesis: few units, all of them expensive, with shields that come back. */

import { registerFactionAIConfig } from '../aiConfig';
import { createFactionAI } from '../createFactionAI';

registerFactionAIConfig(
  createFactionAI({
    factionId: 'synthesis',
    factionName: 'Synthesis',
    worker: 'attendant',
    base: 'sanctum',
    baseCost: 400,
    supplyBuilding: 'conduit',
    extractor: 'siphon',
    extractorCost: 75,
    barracks: 'gateway',
    tower: 'obelisk',
    buildings: [
      { id: 'gateway', trains: true, workers: 6, minerals: 175, priority: 85 },
      {
        id: 'foundry',
        trains: true,
        workers: 12,
        after: ['siphon'],
        minerals: 150,
        plasma: 75,
        priority: 78,
      },
      { id: 'archive', armySupply: 8, minerals: 150, priority: 74 },
      { id: 'gateway', workers: 14, minerals: 175, perBase: 2, total: 5, priority: 70 },
      { id: 'reliquary', armySupply: 10, minerals: 150, plasma: 100, priority: 68 },
      {
        id: 'starforge',
        trains: true,
        armySupply: 14,
        minerals: 150,
        plasma: 150,
        priority: 67,
      },
      { id: 'foundry', workers: 24, minerals: 150, plasma: 100, total: 3, priority: 64 },
      { id: 'starforge', workers: 30, minerals: 150, plasma: 150, total: 2, priority: 61 },
    ],
    upgrades: [
      { id: 'syn_weapons_1', armySupply: 10 },
      { id: 'syn_armor_1', armySupply: 14 },
      { id: 'storm_mastery', armySupply: 16 },
      { id: 'phase_step_training', armySupply: 20 },
      { id: 'syn_weapons_2', armySupply: 24 },
      { id: 'syn_armor_2', armySupply: 28 },
      { id: 'syn_hulls_1', armySupply: 30 },
      { id: 'seraph_engines', armySupply: 32 },
      { id: 'syn_weapons_3', armySupply: 38 },
      { id: 'syn_armor_3', armySupply: 42 },
      { id: 'syn_hulls_2', armySupply: 44 },
    ],
    fleet: {
      dock: {
        id: 'tidegate',
        workers: 20,
        armySupply: 15,
        after: ['foundry'],
        minerals: 175,
        plasma: 100,
        total: 2,
        priority: 77,
      },
      ships: { skimmer: 30, prism: 30, citadel: 40 },
    },
    antiAir: ['sentinel', 'seraph', 'arbiter', 'eclipse', 'halo', 'empyrean'],
    support: [
      { id: 'wisp', count: 1, armySupply: 12 },
      { id: 'arbiter', count: 2, armySupply: 14 },
    ],
    harassUnits: ['shade', 'seraph', 'lancer'],
    scoutUnit: 'acolyte',
    armies: {
      balanced: [
        { acolyte: 55, sentinel: 45 },
        { acolyte: 25, sentinel: 30, lancer: 15, aegis: 15, arbiter: 10, seraph: 5 },
        {
          sentinel: 20,
          aegis: 20,
          acolyte: 15,
          lancer: 5,
          monolith: 10,
          arbiter: 10,
          eclipse: 5,
          halo: 5,
          empyrean: 10,
        },
      ],
      aggressive: [
        { acolyte: 70, sentinel: 30 },
        { acolyte: 35, sentinel: 25, shade: 15, lancer: 15, seraph: 10 },
        { acolyte: 25, sentinel: 20, lancer: 15, shade: 10, aegis: 10, seraph: 10, eclipse: 10 },
      ],
      heavy: [
        { acolyte: 40, sentinel: 60 },
        { sentinel: 35, lancer: 20, aegis: 20, acolyte: 15, arbiter: 10 },
        { aegis: 20, monolith: 15, halo: 15, empyrean: 15, eclipse: 5, sentinel: 20, arbiter: 10 },
      ],
    },
  })
);
