/**
 * AI Build Orders - Data-Driven AI Strategy System
 *
 * This file defines build orders for AI players at different difficulty levels.
 * Build orders are faction-specific, allowing different races to have unique strategies.
 *
 * To create a new faction's AI:
 * 1. Add a new entry to FACTION_BUILD_ORDERS
 * 2. Define build orders for each difficulty level
 * 3. The AI system will automatically use them
 */

import { DOMINION_BUILD_ORDERS } from './factions/dominionBuildOrders';
import { SWARM_BUILD_ORDERS } from './factions/swarmBuildOrders';
import { SYNTHESIS_BUILD_ORDERS } from './factions/synthesisBuildOrders';

// ==================== BUILD ORDER TYPES ====================

export type BuildOrderStepType = 'unit' | 'building' | 'research' | 'ability';

// Condition can be a named string identifier OR a function for flexibility
export type BuildOrderCondition = string | ((ai: unknown) => boolean);

export interface BuildOrderStep {
  type: BuildOrderStepType;
  id: string; // Unit, building, or research ID
  supply?: number; // Execute at this supply count
  time?: number; // Execute at this game time (seconds)
  condition?: BuildOrderCondition; // Named condition or callback function
  priority?: number; // Override default priority (higher = more important)
  count?: number; // Build this many (default: 1)
  comment?: string; // Documentation for this step
}

export interface BuildOrder {
  id: string;
  name: string;
  description: string;
  faction: string;
  difficulty: AIDifficulty;
  style: BuildOrderStyle;
  steps: BuildOrderStep[];
  // Transition rules
  transitionTo?: string; // Build order ID to switch to after completion
  transitionCondition?: string;
}

export type AIDifficulty = 'easy' | 'medium' | 'hard' | 'very_hard' | 'insane';
export type BuildOrderStyle =
  'economic' | 'aggressive' | 'defensive' | 'balanced' | 'rush' | 'turtle';

// ==================== FACTION BUILD ORDERS ====================

/**
 * Build orders organized by faction, then by difficulty.
 * Each faction can have multiple build orders per difficulty for variety.
 */
export const FACTION_BUILD_ORDERS: Record<string, Record<AIDifficulty, BuildOrder[]>> = {
  dominion: DOMINION_BUILD_ORDERS,
  synthesis: SYNTHESIS_BUILD_ORDERS,
  swarm: SWARM_BUILD_ORDERS,
};

// ==================== HELPER FUNCTIONS ====================

/**
 * Get build orders for a faction and difficulty.
 */
export function getBuildOrders(faction: string, difficulty: AIDifficulty): BuildOrder[] {
  return FACTION_BUILD_ORDERS[faction]?.[difficulty] ?? [];
}

/**
 * Get a random build order for a faction and difficulty.
 */
export function getRandomBuildOrder(
  faction: string,
  difficulty: AIDifficulty,
  random: { next: () => number }
): BuildOrder | null {
  const orders = getBuildOrders(faction, difficulty);
  if (orders.length === 0) return null;
  const index = Math.floor(random.next() * orders.length);
  return orders[index];
}

/** Map AI personality to preferred build order style */
const PERSONALITY_STYLE_MAP: Record<string, BuildOrderStyle> = {
  aggressive: 'aggressive',
  defensive: 'defensive',
  economic: 'economic',
  balanced: 'balanced',
  cheese: 'rush',
  turtle: 'turtle',
};

/**
 * Get a random build order, preferring ones that match the AI personality style.
 * Falls back to any available build order if no style match exists.
 */
export function getRandomBuildOrderForPersonality(
  faction: string,
  difficulty: AIDifficulty,
  personality: string,
  random: { next: () => number }
): BuildOrder | null {
  const orders = getBuildOrders(faction, difficulty);
  if (orders.length === 0) return null;

  const preferredStyle = PERSONALITY_STYLE_MAP[personality];
  if (preferredStyle) {
    const matching = orders.filter((o) => o.style === preferredStyle);
    if (matching.length > 0) {
      const index = Math.floor(random.next() * matching.length);
      return matching[index];
    }
  }

  // No exact match: pick any order randomly
  const index = Math.floor(random.next() * orders.length);
  return orders[index];
}

/**
 * Get all registered faction IDs that have build orders.
 */
export function getFactionsWithBuildOrders(): string[] {
  return Object.keys(FACTION_BUILD_ORDERS);
}

/**
 * Validate that a build order references valid units/buildings.
 * Useful for development/testing.
 */
export function validateBuildOrder(
  buildOrder: BuildOrder,
  validUnitIds: Set<string>,
  validBuildingIds: Set<string>,
  validResearchIds: Set<string>
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  for (const step of buildOrder.steps) {
    switch (step.type) {
      case 'unit':
        if (!validUnitIds.has(step.id)) {
          errors.push(`Unknown unit: ${step.id}`);
        }
        break;
      case 'building':
        if (!validBuildingIds.has(step.id)) {
          errors.push(`Unknown building: ${step.id}`);
        }
        break;
      case 'research':
        if (!validResearchIds.has(step.id)) {
          errors.push(`Unknown research: ${step.id}`);
        }
        break;
    }
  }

  return { valid: errors.length === 0, errors };
}
