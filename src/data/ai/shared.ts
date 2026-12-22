import type { AIDifficulty, FactionAIConfig, TacticalConfig, ThreatWeights } from './aiConfig';

/** How strong each difficulty is, whatever it plays. */
const DIFFICULTY_CONFIG: FactionAIConfig['difficultyConfig'] = {
  easy: {
    actionDelayTicks: 60,
    targetWorkers: 16,
    maxBases: 2,
    miningSpeedMultiplier: 1.0,
    buildSpeedMultiplier: 1.0,
    scoutingEnabled: false,
    counterBuildingEnabled: false,
    microEnabled: false,
    harassmentEnabled: false,
    expansionCooldown: 600,
    attackCooldown: 200,
    scoutCooldown: 0,
    harassCooldown: 0,
    minWorkersForExpansion: 14,
    minArmyForExpansion: 8,
  },
  medium: {
    actionDelayTicks: 40,
    targetWorkers: 22,
    maxBases: 3,
    miningSpeedMultiplier: 1.0,
    buildSpeedMultiplier: 1.0,
    scoutingEnabled: true,
    counterBuildingEnabled: false,
    microEnabled: false,
    harassmentEnabled: false,
    expansionCooldown: 500,
    attackCooldown: 150,
    scoutCooldown: 400,
    harassCooldown: 0,
    minWorkersForExpansion: 12,
    minArmyForExpansion: 6,
  },
  hard: {
    actionDelayTicks: 20,
    targetWorkers: 28,
    maxBases: 4,
    miningSpeedMultiplier: 1.0,
    buildSpeedMultiplier: 1.0,
    scoutingEnabled: true,
    counterBuildingEnabled: true,
    microEnabled: true,
    harassmentEnabled: true,
    expansionCooldown: 400,
    attackCooldown: 100,
    scoutCooldown: 300,
    harassCooldown: 300,
    minWorkersForExpansion: 8,
    minArmyForExpansion: 2,
  },
  very_hard: {
    actionDelayTicks: 15,
    targetWorkers: 32,
    maxBases: 5,
    miningSpeedMultiplier: 1.25,
    buildSpeedMultiplier: 1.1,
    scoutingEnabled: true,
    counterBuildingEnabled: true,
    microEnabled: true,
    harassmentEnabled: true,
    expansionCooldown: 350,
    attackCooldown: 80,
    scoutCooldown: 200,
    harassCooldown: 200,
    minWorkersForExpansion: 6,
    minArmyForExpansion: 0,
  },
  insane: {
    actionDelayTicks: 10,
    targetWorkers: 40,
    maxBases: 6,
    miningSpeedMultiplier: 1.5,
    buildSpeedMultiplier: 1.3,
    scoutingEnabled: true,
    counterBuildingEnabled: true,
    microEnabled: true,
    harassmentEnabled: true,
    expansionCooldown: 250,
    attackCooldown: 40,
    scoutCooldown: 150,
    harassCooldown: 150,
    minWorkersForExpansion: 4,
    minArmyForExpansion: 0,
  },
};

/** What every race's AI has in common. */
export const SHARED_FACTION_AI: Pick<FactionAIConfig, 'difficultyConfig' | 'economy'> = {
  difficultyConfig: DIFFICULTY_CONFIG,
  // Two per mineral patch
  economy: { optimalWorkersPerBase: 16 },
};

/** Army supply at which to attack, and the share of the army that stays at home. */
export const SHARED_TACTICS: Pick<TacticalConfig, 'attackThresholds' | 'defenseRatio'> = {
  attackThresholds: { easy: 15, medium: 12, hard: 10, very_hard: 8, insane: 6 },
  defenseRatio: { easy: 0.5, medium: 0.4, hard: 0.3, very_hard: 0.25, insane: 0.2 },
};

const THREAT_WEIGHTS: ThreatWeights = {
  damage: 1,
  priority: 0.8,
  distance: 1.2,
  health: 0.5,
};

/** Settings for how AI units fight, in ticks and shares of health. */
export const SHARED_AI = {
  micro: { updateInterval: 8, threatUpdateInterval: 10, focusFireThreshold: 0.7 },
  threatWeights: THREAT_WEIGHTS,
};

export const AI_DIFFICULTIES: readonly AIDifficulty[] = [
  'easy',
  'medium',
  'hard',
  'very_hard',
  'insane',
];
