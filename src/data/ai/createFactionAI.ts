/**
 * Builds the AI of a race from a short description of how it plays: what it
 * builds and when, what it upgrades, and which army it wants.
 */

import type {
  AIPersonality,
  CompositionGoal,
  FactionAIConfig,
  MacroRule,
  RuleCondition,
} from './aiConfig';
import type { BuildOrderStep } from './buildOrders';
import { SHARED_FACTION_AI, SHARED_TACTICS } from './shared';

type Army = Record<string, number>;

/** The army wanted in the first minutes, in the middle of a match and after that. */
type ArmyPlan = [opening: Army, midgame: Army, lategame: Army];

interface BuildingPlan {
  id: string;
  /** Whether it trains part of the army. */
  trains?: boolean;
  /** Workers and army supply to have first. */
  workers?: number;
  armySupply?: number;
  /** Buildings to have first, besides what the definition requires. */
  after?: string[];
  minerals: number;
  plasma?: number;
  /** How many to have per base, and in total. */
  perBase?: number;
  total?: number;
  priority: number;
}

interface FactionPlan {
  factionId: string;
  factionName: string;
  worker: string;
  base: string;
  baseCost: number;
  supplyBuilding: string;
  extractor: string;
  extractorCost: number;
  /** The first building that trains an army. */
  barracks: string;
  /** Everything else worth building. */
  buildings: BuildingPlan[];
  /** A tower to build when a rush is coming. */
  tower: string;
  upgrades: { id: string; armySupply: number }[];
  /** Units that can shoot at aircraft, cheapest first. */
  antiAir: string[];
  /** Units that only a few are needed of. */
  support: { id: string; count: number; armySupply: number }[];
  harassUnits: string[];
  scoutUnit: string;
  armies: Record<'balanced' | 'aggressive' | 'heavy', ArmyPlan>;
  /** Where ships come from, and how much each kind is wanted. Only for maps with a sea. */
  fleet?: { dock: BuildingPlan; ships: Record<string, number> };
}

/** Ticks at which the opening and the midgame end. */
const PHASES = [2200, 5200];
const MIN_ARMY_SUPPLY = [6, 15, 30];

/** Any more would only be missing from the army. */
const MOST_WORKERS = 60;

const NOT_EASY: MacroRule['difficulties'] = ['medium', 'hard', 'very_hard', 'insane'];

const count = (
  targetId: string,
  operator: RuleCondition['operator'],
  value: number
): RuleCondition => ({ type: 'buildingCount', targetId, operator, value });

const atLeast = (type: RuleCondition['type'], value: number): RuleCondition => ({
  type,
  operator: '>=',
  value,
});

function getArmyGoals(plan: ArmyPlan): CompositionGoal[] {
  return plan.map((composition, phase) => ({
    timeRange: [PHASES[phase - 1] ?? 0, PHASES[phase] ?? Infinity],
    composition,
    minArmySupply: MIN_ARMY_SUPPLY[phase],
  }));
}

function getEconomyRules(plan: FactionPlan): MacroRule[] {
  const { worker, supplyBuilding, extractor, extractorCost, barracks, baseCost } = plan;
  const supplyRule = (id: string, priority: number, ratio: number, cooldownTicks: number) => ({
    id,
    name: 'Build supply',
    priority,
    conditions: [atLeast('supplyRatio', ratio), atLeast('minerals', 100)],
    action: { type: 'build' as const, targetId: supplyBuilding },
    cooldownTicks,
  });
  const trainWorker = { type: 'train' as const, targetId: worker };

  return [
    supplyRule('supply_emergency', 150, 0.85, 15),
    supplyRule('supply_early', 100, 0.7, 40),
    {
      id: 'workers_emergency',
      name: 'Replace lost workers',
      priority: 120,
      conditions: [
        atLeast('workerReplacementPriority', 0.5),
        { type: 'workers', operator: '<', value: MOST_WORKERS },
        atLeast('minerals', 50),
        { type: 'supplyRatio', operator: '<', value: 0.98 },
      ],
      action: trainWorker,
      cooldownTicks: 10,
    },
    {
      id: 'workers',
      name: 'Train workers',
      priority: 95,
      conditions: [
        { type: 'workerSaturation', operator: '<', value: 1.2 },
        { type: 'workers', operator: '<', value: MOST_WORKERS },
        atLeast('minerals', 50),
        { type: 'supplyRatio', operator: '<', value: 0.9 },
      ],
      action: trainWorker,
      cooldownTicks: 25,
    },
    {
      id: 'extractor_first',
      name: 'First extractor',
      priority: 80,
      conditions: [
        atLeast('workers', 8),
        count(extractor, '==', 0),
        atLeast('minerals', extractorCost),
      ],
      action: { type: 'build', targetId: extractor },
      cooldownTicks: 60,
    },
    {
      id: 'extractor_more',
      name: 'Two extractors per base',
      priority: 72,
      conditions: [
        atLeast('workers', 18),
        count(barracks, '>=', 1),
        {
          ...count(extractor, '<', 2),
          compareRef: 'bases',
          compareMultiplier: 2,
        },
        atLeast('minerals', extractorCost),
      ],
      action: { type: 'build', targetId: extractor },
      cooldownTicks: 150,
    },
    {
      id: 'expand_depleted',
      name: 'Expand when minerals run out',
      priority: 65,
      conditions: [atLeast('depletedPatchesNearBases', 3), atLeast('minerals', baseCost)],
      action: { type: 'expand' },
      cooldownTicks: 600,
    },
    {
      id: 'expand_saturated',
      name: 'Expand when there are enough workers',
      priority: 60,
      conditions: [
        atLeast('workerSaturation', 0.8),
        atLeast('minerals', baseCost),
        atLeast('armySupply', 4),
      ],
      action: { type: 'expand' },
      cooldownTicks: 800,
    },
    {
      id: 'expand_timed',
      name: 'Expand after a while',
      priority: 55,
      conditions: [
        atLeast('gameTime', 2000),
        atLeast('minerals', baseCost),
        { type: 'bases', operator: '<', value: 3 },
      ],
      action: { type: 'expand' },
      cooldownTicks: 1000,
      difficulties: NOT_EASY,
    },
    {
      id: 'expand_economic',
      name: 'Expand early',
      priority: 62,
      conditions: [
        atLeast('workers', 12),
        atLeast('minerals', baseCost),
        { type: 'bases', operator: '<', value: 3 },
        atLeast('gameTime', 1200),
      ],
      action: { type: 'expand' },
      cooldownTicks: 500,
      personalities: ['economic'],
    },
  ];
}

function getBuildingRule(plan: BuildingPlan): MacroRule {
  const { id, workers = 0, armySupply = 0, after = [], minerals, plasma = 0 } = plan;
  const { perBase = 1, total = 1, priority } = plan;
  return {
    id: `build_${id}_${priority}`,
    name: `Build ${id}`,
    priority,
    conditions: [
      atLeast('workers', workers),
      atLeast('armySupply', armySupply),
      atLeast('minerals', minerals),
      atLeast('plasma', plasma),
      ...after.map((required) => count(required, '>=', 1)),
      count(id, '<', total),
      { ...count(id, '<', perBase), compareRef: 'bases', compareMultiplier: perBase },
    ],
    action: { type: 'build', targetId: id },
    cooldownTicks: 150,
  };
}

function getBuildingRules({ buildings, tower }: FactionPlan): MacroRule[] {
  const rules = buildings.map(getBuildingRule);
  rules.push({
    id: 'counter_rush_defense',
    name: 'Defend against a rush',
    priority: 92,
    conditions: [
      { type: 'enemyStrategy', operator: '==', value: 'rush' },
      count(tower, '<', 2),
      atLeast('minerals', 125),
    ],
    action: { type: 'build', targetId: tower },
    cooldownTicks: 200,
    difficulties: ['hard', 'very_hard', 'insane'],
  });
  return rules;
}

function getArmyRules({ antiAir, support, armies, barracks }: FactionPlan): MacroRule[] {
  const weights = new Map<string, number>();
  for (const army of Object.values(armies).flat()) {
    for (const [id, share] of Object.entries(army)) {
      weights.set(id, Math.max(weights.get(id) ?? 0, share));
    }
  }
  const antiAirRule = (id: string, priority: number, trigger: RuleCondition): MacroRule => ({
    id,
    name: 'Train units against aircraft',
    priority,
    conditions: [trigger, { type: 'hasAntiAir', operator: '==', value: false }],
    action: { type: 'train', options: antiAir.map((unit) => ({ id: unit, weight: 10 })) },
    cooldownTicks: 10,
  });

  return [
    antiAirRule('counter_air', 95, { type: 'enemyAirUnits', operator: '>', value: 0 }),
    antiAirRule('counter_air_tech', 90, { type: 'enemyHasAirTech', operator: '==', value: true }),
    ...support.map(({ id, count: limit, armySupply }): MacroRule => ({
      id: `train_${id}`,
      name: `Train ${id}`,
      priority: 75,
      conditions: [
        { type: 'unitCount', targetId: id, operator: '<', value: limit },
        atLeast('armySupply', armySupply),
      ],
      action: { type: 'train', targetId: id },
      cooldownTicks: 80,
      difficulties: NOT_EASY,
    })),
    {
      id: 'train_army',
      name: 'Train the army',
      priority: 48,
      conditions: [count(barracks, '>=', 1), atLeast('minerals', 50)],
      action: {
        type: 'train',
        options: [...weights].map(([id, share]) => ({ id, weight: 2 + share / 10 })),
      },
      cooldownTicks: 10,
    },
  ];
}

function getFleetRules({ fleet }: FactionPlan): MacroRule[] {
  if (!fleet) return [];
  const { dock, ships } = fleet;
  const hasSea: RuleCondition = { type: 'hasSea', operator: '==', value: true };
  const build = getBuildingRule(dock);
  return [
    { ...build, conditions: [hasSea, ...build.conditions] },
    {
      id: 'train_fleet',
      name: 'Train ships',
      priority: 58,
      conditions: [
        hasSea,
        count(dock.id, '>=', 1),
        // The army comes first, but not without company
        {
          type: 'fleetSupply',
          operator: '<',
          value: 0,
          compareRef: 'armySupply',
          compareMultiplier: 1.4,
        },
        atLeast('minerals', 100),
      ],
      action: {
        type: 'train',
        options: Object.entries(ships).map(([id, share]) => ({ id, weight: 2 + share / 10 })),
      },
      cooldownTicks: 10,
    },
  ];
}

function getUpgradeRules({ upgrades }: FactionPlan): MacroRule[] {
  return upgrades.map(({ id, armySupply }, index) => ({
    id: `research_${id}`,
    name: `Research ${id}`,
    priority: 59 - index * 0.1,
    conditions: [atLeast('armySupply', armySupply), atLeast('plasma', 50)],
    action: { type: 'research', targetId: id },
    cooldownTicks: 100,
    difficulties: NOT_EASY,
  }));
}

export function createFactionAI(plan: FactionPlan): FactionAIConfig {
  const balanced = getArmyGoals(plan.armies.balanced);
  const aggressive = getArmyGoals(plan.armies.aggressive);
  const heavy = getArmyGoals(plan.armies.heavy);
  const goals: Record<AIPersonality, CompositionGoal[]> = {
    balanced,
    economic: balanced,
    aggressive,
    cheese: aggressive,
    defensive: heavy,
    turtle: heavy,
  };

  return {
    ...SHARED_FACTION_AI,
    factionId: plan.factionId,
    factionName: plan.factionName,
    roles: {
      worker: plan.worker,
      mainBase: plan.base,
      supplyBuilding: plan.supplyBuilding,
      gasExtractor: plan.extractor,
      antiAir: plan.antiAir,
    },
    productionBuildings: [...new Set(plan.buildings.filter((b) => b.trains).map((b) => b.id))],
    macroRules: [
      ...getEconomyRules(plan),
      ...getBuildingRules(plan),
      ...getArmyRules(plan),
      ...getFleetRules(plan),
      ...getUpgradeRules(plan),
    ],
    tactical: {
      ...SHARED_TACTICS,
      compositionGoals: balanced,
      personalityCompositionGoals: goals,
      harassUnits: plan.harassUnits,
      scoutUnit: plan.scoutUnit,
    },
    buildOrdersRef: plan.factionId,
  };
}

/**
 * Turns a list of IDs into the steps of a build order. A pair waits until the
 * given supply is reached.
 */
export function createSteps(
  units: ReadonlySet<string>,
  steps: readonly (string | [id: string, supply: number])[]
): BuildOrderStep[] {
  return steps.map((step) => {
    const [id, supply] = typeof step === 'string' ? [step, undefined] : step;
    return { type: units.has(id) ? 'unit' : 'building', id, supply };
  });
}
