/**
 * AIBuildOrderExecutor - Build order execution and macro rule management
 *
 * Handles:
 * - Build order step execution (buildings, units, research)
 * - Data-driven macro rule evaluation and execution
 * - Building placement and addon construction
 * - Unit training
 * - Research initiation
 *
 * Integrates PositionalAnalysis primitive for strategic building placement:
 * - Uses analyzed expansion locations near mineral clusters
 * - Places defensive buildings near choke points
 * - Considers terrain when placing buildings
 *
 * Uses the data-driven FactionAIConfig for all production decisions.
 */

import { findMissingBuilding } from '../../economy/requirements';
import { isBase } from '@/data/factions';
import { Transform } from '../../components/Transform';
import { Unit } from '../../components/Unit';
import { Building } from '../../components/Building';
import { Health } from '../../components/Health';
import { Selectable } from '../../components/Selectable';
import { isEnemy } from '../../combat/TargetAcquisition';
import { Ability, DOMINION_ABILITIES } from '../../components/Ability';
import { Resource } from '../../components/Resource';
import type { IGameInstance } from '../../core/IGameInstance';
import { RecastNavigation } from '../../pathfinding/RecastNavigation';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { canTrain, getTrainingSupply } from '@/engine/economy/training';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { getBuildingSite } from '@/data/maps/coast';
import { RESEARCH_DEFINITIONS } from '@/data/research/dominion';
import { debugAI } from '@/utils/debugLogger';
import type { AICoordinator, AIPlayer } from './AICoordinator';
import { AIEconomyManager } from './AIEconomyManager';
import {
  type MacroAction,
  type MacroRule,
  type AIStateSnapshot,
  type CompositionGoal,
  evaluateRule,
} from '@/data/ai/aiConfig';
import type { BuildOrderStep } from '@/data/ai/buildOrders';
import { analyzeThreatGaps } from '../AIMicroSystem';
import {
  deterministicDistance as distance,
  deterministicMagnitude,
  deterministicSin,
  deterministicCos,
} from '@/utils/DeterministicMath';

// Build order index for when we've finished the build order
const _BUILD_ORDER_COMPLETE = 999;

/** Space kept free around resources so workers can come and go. */
const MINING_LANE_CLEARANCE = 6;

/** Space kept free in front of ramps. */
const RAMP_CLEARANCE = 4;

/** How far from a base to look for a building site. */
const MAX_BASE_RADIUS = 40;
/** The same for docks, which have less of a choice. */
const MAX_SHORE_DISTANCE = 56;
/** Room between buildings that have to share a power field or a patch of growth. */
const TIGHT_SPACING = 2;

/** Units waiting in line would only tie up minerals. */
const MAX_QUEUE = 2;
/** How long to wait for the money for a unit. */
const MAX_SAVING_TICKS = 200;
/** With more minerals than this, the AI trains several units at once. */
const RICH = 400;
const MOST_ORDERS = 3;
/** With this much supply, supply buildings are put up side by side. */
const SUPPLY_PER_SITE = 90;

/** Workers per base at which the AI starts saving for another one. */
const EXPANSION_WORKERS = 16;

export class AIBuildOrderExecutor {
  private game: IGameInstance;
  private coordinator: AICoordinator;
  private economyManager: AIEconomyManager | null = null;

  constructor(game: IGameInstance, coordinator: AICoordinator) {
    this.game = game;
    this.coordinator = coordinator;
  }

  private get world() {
    return this.game.world;
  }

  public setEconomyManager(economyManager: AIEconomyManager): void {
    this.economyManager = economyManager;
  }

  /**
   * Get the composition goals for this AI, respecting personality-specific overrides.
   */
  private getCompositionGoals(ai: AIPlayer): CompositionGoal[] {
    const config = ai.config!;
    const personalityGoals = config.tactical.personalityCompositionGoals;
    if (personalityGoals && personalityGoals[ai.personality]) {
      return personalityGoals[ai.personality]!;
    }
    return config.tactical.compositionGoals;
  }

  private getEconomyManager(): AIEconomyManager {
    if (!this.economyManager) {
      // Lazy init - get from coordinator if needed
      this.economyManager = new AIEconomyManager(this.game, this.coordinator);
    }
    return this.economyManager;
  }

  // === Build Order Execution ===

  /**
   * Execute the next step in the build order.
   */
  public executeBuildOrder(ai: AIPlayer): void {
    if (ai.buildOrderIndex >= ai.buildOrder.length) {
      return;
    }

    const step = ai.buildOrder[ai.buildOrderIndex];
    const currentTick = this.game.getCurrentTick();
    const shouldLog = currentTick % 100 === 0;

    // Check supply condition (BuildOrderStep uses 'supply' property)
    if (step.supply !== undefined && ai.supply < step.supply) {
      if (shouldLog) {
        debugAI.log(
          `[AIBuildOrder] ${ai.playerId}: Waiting for supply ${ai.supply}/${step.supply} for step ${ai.buildOrderIndex}: ${step.type} ${step.id}`
        );
      }
      return;
    }

    // For building steps, check if requirements are met before attempting
    // Don't count "waiting for requirements" as a failure
    if (step.type === 'building') {
      const buildingDef = BUILDING_DEFINITIONS[step.id];
      if (buildingDef?.requirements && buildingDef.requirements.length > 0) {
        for (const reqBuildingId of buildingDef.requirements) {
          if (!this.hasCompleteBuildingOfType(ai, reqBuildingId)) {
            if (shouldLog) {
              debugAI.log(
                `[AIBuildOrder] ${ai.playerId}: Waiting for requirement ${reqBuildingId} for building ${step.id}`
              );
            }
            return;
          }
        }
      }
    }

    // For unit steps, check if we have a production building
    if (step.type === 'unit') {
      if (!this.hasProductionBuildingForUnit(ai, step.id)) {
        // No production building yet - wait, don't count as failure
        if (shouldLog) {
          debugAI.log(
            `[AIBuildOrder] ${ai.playerId}: No production building for ${step.id}, waiting...`
          );
        }
        return;
      }
    }

    // Check resources and supply before attempting (avoid counting as failure)
    if (step.type === 'building') {
      const buildingDef = BUILDING_DEFINITIONS[step.id];
      if (
        buildingDef &&
        (ai.minerals < buildingDef.mineralCost || ai.plasma < buildingDef.plasmaCost)
      ) {
        if (shouldLog) {
          debugAI.log(
            `[AIBuildOrder] ${ai.playerId}: Waiting for resources for ${step.id} (need ${buildingDef.mineralCost}M/${buildingDef.plasmaCost}G, have ${Math.floor(ai.minerals)}M/${Math.floor(ai.plasma)}G)`
          );
        }
        return;
      }
    }

    if (step.type === 'unit') {
      const unitDef = UNIT_DEFINITIONS[step.id];
      if (unitDef) {
        if (ai.minerals < unitDef.mineralCost || ai.plasma < unitDef.plasmaCost) {
          if (shouldLog) {
            debugAI.log(
              `[AIBuildOrder] ${ai.playerId}: Waiting for resources for ${step.id} (need ${unitDef.mineralCost}M/${unitDef.plasmaCost}G, have ${Math.floor(ai.minerals)}M/${Math.floor(ai.plasma)}G)`
            );
          }
          return;
        }
        if (ai.supply + getTrainingSupply(unitDef) > ai.maxSupply) {
          if (shouldLog) {
            debugAI.log(
              `[AIBuildOrder] ${ai.playerId}: Waiting for supply for ${step.id} (${ai.supply}+${unitDef.supplyCost} > ${ai.maxSupply})`
            );
          }
          return;
        }
      }
    }

    if (step.type === 'research') {
      const researchDef = RESEARCH_DEFINITIONS[step.id];
      if (ai.researchInProgress.has(step.id)) {
        if (shouldLog) {
          debugAI.log(`[AIBuildOrder] ${ai.playerId}: Research already in progress: ${step.id}`);
        }
        return;
      }
      if (
        researchDef &&
        (ai.minerals < researchDef.mineralCost || ai.plasma < researchDef.plasmaCost)
      ) {
        if (shouldLog) {
          debugAI.log(
            `[AIBuildOrder] ${ai.playerId}: Waiting for resources for research ${step.id} (need ${researchDef.mineralCost}M/${researchDef.plasmaCost}G, have ${Math.floor(ai.minerals)}M/${Math.floor(ai.plasma)}G)`
          );
        }
        return;
      }
    }

    // Execute the step
    const success = this.executeBuildOrderStep(ai, step);

    if (success) {
      ai.buildOrderIndex++;
      ai.buildOrderFailureCount = 0;
      // Always log successful steps
      debugAI.log(
        `[AIBuildOrder] ${ai.playerId}: Build order step ${ai.buildOrderIndex}/${ai.buildOrder.length} complete: ${step.type} ${step.id || ''}`
      );
    } else {
      ai.buildOrderFailureCount++;
      if (shouldLog) {
        debugAI.log(
          `[AIBuildOrder] ${ai.playerId}: Step ${ai.buildOrderIndex} failed (${ai.buildOrderFailureCount}/10): ${step.type} ${step.id}, minerals=${Math.floor(ai.minerals)}`
        );
      }
      if (ai.buildOrderFailureCount > 10) {
        // Skip problematic step after too many failures
        debugAI.warn(
          `[AIBuildOrder] ${ai.playerId}: Skipping stuck build order step: ${step.type} ${step.id || ''}`
        );
        ai.buildOrderIndex++;
        ai.buildOrderFailureCount = 0;
      }
    }
  }

  /**
   * Check if we have a completed production building that can train the specified unit.
   */
  private hasProductionBuildingForUnit(ai: AIPlayer, unitType: string): boolean {
    const buildings = this.coordinator.getCachedBuildings();
    const currentTick = this.game.getCurrentTick();
    const shouldLog = currentTick % 200 === 0;

    // Debug: log what we're looking for
    if (shouldLog && buildings.length === 0) {
      debugAI.warn(`[AIBuildOrder] ${ai.playerId}: No cached buildings found for production check`);
    }

    for (const entity of buildings) {
      const selectable = entity.get<Selectable>('Selectable');
      const building = entity.get<Building>('Building');
      const health = entity.get<Health>('Health');

      if (!selectable || !building || !health) continue;
      if (selectable.playerId !== ai.playerId) {
        if (shouldLog) {
          debugAI.log(
            `[AIBuildOrder] Building ${entity.id} (${building.buildingId}) belongs to ${selectable.playerId}, not ${ai.playerId}`
          );
        }
        continue;
      }
      if (health.isDead()) continue;
      if (!building.isComplete()) {
        if (shouldLog) {
          debugAI.log(
            `[AIBuildOrder] Building ${entity.id} (${building.buildingId}) not complete: state=${building.state}, progress=${building.buildProgress}`
          );
        }
        continue;
      }
      if (!canTrain(building, unitType)) {
        if (shouldLog) {
          debugAI.log(
            `[AIBuildOrder] Building ${entity.id} (${building.buildingId}) can't produce ${unitType}, canProduce=[${building.canProduce.join(',')}]`
          );
        }
        continue;
      }

      return true;
    }

    if (shouldLog) {
      debugAI.warn(
        `[AIBuildOrder] ${ai.playerId}: No production building found for ${unitType}. Total buildings checked: ${buildings.length}`
      );
    }
    return false;
  }

  private executeBuildOrderStep(ai: AIPlayer, step: BuildOrderStep): boolean {
    // BuildOrderStep uses 'id' for the target, and 'type' values: 'unit', 'building', 'research', 'ability'
    switch (step.type) {
      case 'building':
        return this.tryBuildBuilding(ai, step.id);
      case 'unit':
        return this.tryTrainUnit(ai, step.id);
      case 'research':
        return this.tryStartResearch(ai, step.id);
      case 'ability':
        return this.tryUseAbility(ai, step.id);
      default:
        debugAI.log(`[AIBuildOrder] ${ai.playerId}: Unknown build order step type: ${step.type}`);
        return true;
    }
  }

  // === Macro Rule Execution ===

  /**
   * Execute data-driven macro rules for continuous production.
   */
  public doMacro(ai: AIPlayer): void {
    const currentTick = this.game.getCurrentTick();
    const config = ai.config!;

    // Create state snapshot for rule evaluation
    const snapshot = this.coordinator.createStateSnapshot(ai, currentTick);

    // Counter-building logic for harder difficulties
    const diffConfig = config.difficultyConfig[ai.difficulty];
    if (diffConfig.counterBuildingEnabled) {
      this.handleCounterBuilding(ai, snapshot);
    }

    // Sort rules by priority (higher first)
    const sortedRules = [...config.macroRules].sort((a, b) => b.priority - a.priority);

    // Pass 1: Execute non-train rules immediately (supply, buildings, expand, research)
    // These keep their priority-based first-match behavior
    for (const rule of sortedRules) {
      if (rule.difficulties && !rule.difficulties.includes(ai.difficulty)) continue;

      const lastExecution = ai.macroRuleCooldowns.get(rule.id) || 0;
      if (currentTick - lastExecution < rule.cooldownTicks) continue;

      if (!evaluateRule(rule, snapshot)) continue;

      if (rule.action.type !== 'train') {
        const success = this.executeRuleAction(ai, rule.action, snapshot);
        if (success) {
          ai.macroRuleCooldowns.set(rule.id, currentTick);
          if (rule.action.type === 'build') {
            break; // One build per tick
          }
        }
        continue;
      }
    }

    if (this.isSavingForExpansion(ai)) {
      this.tryExpand(ai);
      return;
    }

    this.trainUnits(ai, sortedRules, snapshot);
  }

  /**
   * Train the unit the army needs most. Rather than spend everything on whatever is
   * cheap, wait a while for the one that was chosen.
   */
  private trainUnits(ai: AIPlayer, rules: MacroRule[], snapshot: AIStateSnapshot): void {
    const { currentTick } = snapshot;
    const candidates: { unitId: string; ruleId: string; score: number }[] = [];
    const add = (unitId: string, ruleId: string, weight: number): void => {
      const score = this.scoreUnitForProduction(ai, unitId, weight);
      if (score > 0) candidates.push({ unitId, ruleId, score });
    };
    for (const rule of rules) {
      const { id, action, priority, cooldownTicks } = rule;
      if (action.type !== 'train') continue;
      if (currentTick - (ai.macroRuleCooldowns.get(id) ?? 0) < cooldownTicks) continue;
      if (!evaluateRule(rule, snapshot)) continue;
      if (action.targetId) add(action.targetId, id, priority);
      for (const option of action.options ?? [])
        add(option.id, id, option.weight * (priority / 40));
    }

    const orders = ai.difficulty === 'easy' ? 1 : MOST_ORDERS;
    for (let order = 0; order < orders; order++) {
      if (!this.trainNext(ai, candidates, currentTick) || ai.minerals < RICH) return;
    }
  }

  /** Whether there may be something left to train another unit with. */
  private trainNext(
    ai: AIPlayer,
    candidates: readonly { unitId: string; ruleId: string; score: number }[],
    currentTick: number
  ): boolean {
    const train = ({ unitId, ruleId }: { unitId: string; ruleId: string }): boolean => {
      if (!this.tryTrainUnit(ai, unitId)) return false;
      ai.macroRuleCooldowns.set(ruleId, currentTick);
      return true;
    };
    // Everything else depends on workers
    const { worker } = ai.config!.roles;
    const workers = candidates.find(({ unitId }) => unitId === worker);
    if (workers && this.canAffordUnit(ai, worker)) {
      return train(workers);
    }

    const wanted = candidates.find(({ unitId }) => unitId === ai.savingFor?.unitId);
    if (wanted && currentTick < ai.savingFor!.untilTick) {
      if (this.canAffordUnit(ai, wanted.unitId)) {
        ai.savingFor = null;
        return train(wanted);
      }
      // What it does not need may go into something else
      const { mineralCost, plasmaCost } = UNIT_DEFINITIONS[wanted.unitId];
      const spare = candidates
        .filter(({ unitId }) => {
          const unit = UNIT_DEFINITIONS[unitId];
          return (
            unit.mineralCost <= ai.minerals - mineralCost &&
            unit.plasmaCost <= Math.max(0, ai.plasma - plasmaCost)
          );
        })
        .sort((a, b) => b.score - a.score)[0];
      return spare !== undefined && train(spare);
    }
    const hasGivenUp = ai.savingFor !== null;
    ai.savingFor = null;

    const best = candidates
      .filter(({ unitId }) => unitId !== worker)
      .filter(({ unitId }) => !hasGivenUp || this.canAffordUnit(ai, unitId))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    let roll =
      this.coordinator.getRandom(ai.playerId).next() * best.reduce((sum, c) => sum + c.score, 0);
    const chosen = best.find(({ score }) => (roll -= score) <= 0) ?? best[0];
    if (!chosen) return false;
    if (this.canAffordUnit(ai, chosen.unitId)) return train(chosen);
    ai.savingFor = { unitId: chosen.unitId, untilTick: currentTick + MAX_SAVING_TICKS };
    return ai.minerals >= RICH;
  }

  private handleCounterBuilding(ai: AIPlayer, snapshot: AIStateSnapshot): void {
    // Check for urgent anti-air needs
    const threatGaps = analyzeThreatGaps(this.world, ai.playerId, ai.teamId);
    if (threatGaps.uncounterableAirThreats > 0 && !snapshot.hasAntiAir) {
      // Prioritize anti-air production
      ai.config!.roles.antiAir.some((unitId) => this.tryTrainUnit(ai, unitId));
    }
  }

  private executeRuleAction(
    ai: AIPlayer,
    action: MacroAction,
    _snapshot: AIStateSnapshot
  ): boolean {
    switch (action.type) {
      case 'train':
        if (action.targetId) {
          // Pre-check resources before attempting to train
          if (!this.canAffordUnit(ai, action.targetId)) {
            return false;
          }
          return this.tryTrainUnit(ai, action.targetId);
        } else if (action.options) {
          // Filter options to only those we can afford, then do weighted random selection
          const affordableOptions = action.options.filter((opt) => this.canAffordUnit(ai, opt.id));
          if (affordableOptions.length === 0) {
            return false;
          }
          const totalWeight = affordableOptions.reduce(
            (sum: number, opt: { id: string; weight: number }) => sum + opt.weight,
            0
          );
          let random = this.coordinator.getRandom(ai.playerId).next() * totalWeight;
          for (const option of affordableOptions) {
            random -= option.weight;
            if (random <= 0) {
              return this.tryTrainUnit(ai, option.id);
            }
          }
        }
        return false;

      case 'build':
        // Check if this is a research_module addon build
        if (action.targetId === 'research_module') {
          return this.tryBuildAddon(ai, action.targetId);
        }
        return this.tryBuildBuilding(ai, action.targetId!);

      case 'expand':
        return this.tryExpand(ai);

      case 'research':
        return this.tryStartResearch(ai, action.targetId!);

      default:
        return false;
    }
  }

  // === Building Construction ===

  /**
   * Try to build a building.
   */
  public tryBuildBuilding(ai: AIPlayer, buildingType: string): boolean {
    const config = ai.config!;
    const buildingDef = BUILDING_DEFINITIONS[buildingType];
    const currentTick = this.game.getCurrentTick();
    const shouldLog = currentTick % 100 === 0;

    if (!buildingDef) {
      debugAI.warn(
        `[AIBuildOrder] ${ai.playerId}: tryBuildBuilding failed - unknown building type: ${buildingType}`
      );
      return false;
    }

    if (ai.minerals < buildingDef.mineralCost || ai.plasma < buildingDef.plasmaCost) {
      if (shouldLog) {
        debugAI.log(
          `[AIBuildOrder] ${ai.playerId}: tryBuildBuilding - insufficient resources for ${buildingType} (need ${buildingDef.mineralCost}M/${buildingDef.plasmaCost}G, have ${Math.floor(ai.minerals)}M/${Math.floor(ai.plasma)}G)`
        );
      }
      return false;
    }

    const upgraded = this.coordinator
      .getCachedBuildings()
      .find(
        (entity) =>
          entity.get<Selectable>('Selectable')!.playerId === ai.playerId &&
          entity.get<Building>('Building')!.canUpgradeTo.includes(buildingType) &&
          entity.get<Building>('Building')!.isComplete()
      );
    if (upgraded) {
      const isBusy = upgraded
        .get<Building>('Building')!
        .productionQueue.some(({ type }) => type === 'upgrade');
      if (isBusy) return false;
      this.game.issueAICommand({
        tick: currentTick,
        playerId: ai.playerId,
        type: 'UPGRADE_BUILDING',
        entityIds: [upgraded.id],
        upgradeTo: buildingType,
      });
      return true;
    }

    // Prevent building if we already have one of this type under construction
    // This avoids duplicate build orders for the same building type
    const inProgressCount = ai.buildingsInProgress.get(buildingType) || 0;
    const isSupply = buildingType === config.roles.supplyBuilding;
    const mostAtOnce = isSupply ? 1 + Math.floor(ai.maxSupply / SUPPLY_PER_SITE) : 1;
    if (inProgressCount >= mostAtOnce) {
      if (shouldLog) {
        debugAI.log(
          `[AIBuildOrder] ${ai.playerId}: tryBuildBuilding - ${buildingType} already in progress (${inProgressCount})`
        );
      }
      return false;
    }

    // Check building requirements BEFORE attempting placement
    // This prevents invalid build attempts and resource churn
    if (buildingDef.requirements && buildingDef.requirements.length > 0) {
      for (const reqBuildingId of buildingDef.requirements) {
        const requiredCount = ai.buildingCounts.get(reqBuildingId) || 0;
        // We need at least one COMPLETE building of the required type
        // Check if we have the building and it's complete
        if (requiredCount === 0 || !this.hasCompleteBuildingOfType(ai, reqBuildingId)) {
          if (shouldLog) {
            debugAI.log(
              `[AIBuildOrder] ${ai.playerId}: tryBuildBuilding - ${buildingType} requires completed ${reqBuildingId}`
            );
          }
          return false;
        }
      }
    }

    const basePos = this.coordinator.findAIBase(ai);
    if (!basePos) {
      // This is a critical error - AI has no base
      debugAI.error(
        `[AIBuildOrder] ${ai.playerId}: tryBuildBuilding CRITICAL - cannot find AI base!`
      );
      return false;
    }

    const economyManager = this.getEconomyManager();
    const workerId = economyManager.findAvailableWorkerNotBuilding(ai.playerId);
    if (workerId === null) {
      if (shouldLog) {
        debugAI.log(
          `[AIBuildOrder] ${ai.playerId}: tryBuildBuilding - no available worker for ${buildingType}`
        );
      }
      return false;
    }

    let buildPos: { x: number; y: number } | null = null;

    // Special handling for extractors - must be placed on plasma geysers
    if (buildingType === config.roles.gasExtractor) {
      buildPos = economyManager.findAvailablePlasmaGeyser(ai, basePos);
      if (!buildPos) {
        if (shouldLog) {
          debugAI.log(
            `[AIBuildOrder] ${ai.playerId}: tryBuildBuilding - no available plasma geyser near base`
          );
        }
        return false;
      }
    } else {
      buildPos = this.findBuildingSpot(
        ai.playerId,
        basePos,
        buildingDef.width,
        buildingDef.height,
        workerId,
        buildingType
      );
      if (!buildPos) {
        if (shouldLog) {
          debugAI.log(
            `[AIBuildOrder] ${ai.playerId}: tryBuildBuilding - no valid building spot for ${buildingType}`
          );
        }
        return false;
      }
    }

    // Resources are deducted in BuildingPlacementSystem after placement validation
    this.game.eventBus.emit('building:place', {
      buildingType,
      position: buildPos,
      playerId: ai.playerId,
      workerIds: [], // Whoever is closest
    });

    debugAI.log(
      `[AIBuildOrder] ${ai.playerId}: Placed ${buildingType} at (${buildPos.x.toFixed(1)}, ${buildPos.y.toFixed(1)}) with worker ${workerId}`
    );

    return true;
  }

  /**
   * Find a suitable spot to place a building.
   * Uses PositionalAnalysis for strategic placement when applicable.
   * Defensive buildings are placed near choke points for better defense.
   * AI buildings are placed with extra spacing for unit pathing.
   */
  private findBuildingSpot(
    playerId: string,
    basePos: { x: number; y: number },
    width: number,
    height: number,
    excludeEntityId?: number,
    buildingType?: string
  ): { x: number; y: number } | null {
    const positionalAnalysis = this.coordinator.getPositionalAnalysis();
    const AI_BUILDING_SPACING = 3;

    // Determine if this building produces units (needs spawn corridor clearance)
    const buildingDef = buildingType ? BUILDING_DEFINITIONS[buildingType] : undefined;
    const isProductionBuilding = (buildingDef?.canProduce?.length ?? 0) > 0;
    const needed = buildingDef?.needsTerritory;
    const isCovered = ({ x, y }: { x: number; y: number }): boolean =>
      !needed || this.game.territorySystem.isCovered(needed, x, y, playerId);

    if (buildingDef && getBuildingSite(buildingDef) === 'coast') {
      return this.findCoastalSpot(playerId, buildingDef, isCovered, excludeEntityId);
    }

    // Defenses belong near chokes
    const isDefensiveBuilding = (buildingDef?.attackDamage ?? 0) > 0 || buildingDef?.isBunker;

    if (isDefensiveBuilding) {
      // Try to place near a choke point for strategic defense
      const chokePoints = positionalAnalysis.getChokePoints();
      for (const choke of chokePoints) {
        // Only consider chokes within reasonable range of base
        const distToBase = deterministicMagnitude(choke.x - basePos.x, choke.y - basePos.y);
        if (distToBase > 40) continue;

        // Try positions near the choke point
        for (let offset = 2; offset <= 8; offset += 2) {
          for (let angle = 0; angle < 8; angle++) {
            const theta = (angle * Math.PI * 2) / 8;
            // Snap to grid to match handleBuildingPlace snapping
            const pos = {
              x: Math.round(choke.x + deterministicCos(theta) * offset),
              y: Math.round(choke.y + deterministicSin(theta) * offset),
            };

            if (!isCovered(pos)) continue;
            if (
              !this.game.isValidBuildingPlacement(
                pos.x,
                pos.y,
                width,
                height,
                excludeEntityId,
                true
              )
            ) {
              continue;
            }
            if (
              this.hasAdequateBuildingSpacing(
                pos.x,
                pos.y,
                width,
                height,
                AI_BUILDING_SPACING,
                isProductionBuilding
              )
            ) {
              debugAI.log(
                `[AIBuildOrder] Placing ${buildingType} near choke point at (${pos.x.toFixed(0)}, ${pos.y.toFixed(0)})`
              );
              return pos;
            }
          }
        }
      }
    }

    // Buildings that depend on an area can only go where the race already has one
    const centers = needed
      ? this.coordinator.getTerritoryCenters(playerId, needed)
      : [{ ...basePos, radius: MAX_BASE_RADIUS }];
    const spacing = needed ? TIGHT_SPACING : AI_BUILDING_SPACING;
    const random = this.coordinator.getRandom(playerId);

    for (const center of centers) {
      const offsets: Array<{ x: number; y: number }> = [];
      const step = needed ? 1.5 : 2;
      for (let radius = needed ? 3 : 5; radius <= center.radius; radius += step) {
        const angleCount = radius <= 12 ? 8 : radius <= 24 ? 12 : 16;
        for (let angle = 0; angle < angleCount; angle++) {
          const theta = (angle * Math.PI * 2) / angleCount + random.next() * 0.3;
          const x = Math.round(deterministicCos(theta) * radius);
          const y = Math.round(deterministicSin(theta) * radius);
          offsets.push({ x, y });
        }
      }

      // Shuffle in chunks for variety while preferring closer positions
      const chunkSize = 24;
      for (let chunkStart = 0; chunkStart < offsets.length; chunkStart += chunkSize) {
        const chunkEnd = Math.min(chunkStart + chunkSize, offsets.length);
        for (let i = chunkEnd - 1; i > chunkStart; i--) {
          const j = chunkStart + Math.floor(random.next() * (i - chunkStart + 1));
          [offsets[i], offsets[j]] = [offsets[j], offsets[i]];
        }
      }

      for (const offset of offsets) {
        // Snap to grid to match handleBuildingPlace snapping
        const pos = { x: Math.round(center.x + offset.x), y: Math.round(center.y + offset.y) };
        if (!isCovered(pos)) continue;
        if (
          this.game.isValidBuildingPlacement(pos.x, pos.y, width, height, excludeEntityId, true) &&
          this.hasAdequateBuildingSpacing(
            pos.x,
            pos.y,
            width,
            height,
            spacing,
            isProductionBuilding
          )
        ) {
          return pos;
        }
      }
    }
    return null;
  }

  /**
   * Check if a building position has adequate spacing from other buildings.
   * Used by AI to ensure units can walk between buildings.
   * Enforces extra spacing on the +X side of production buildings to keep
   * the unit spawn/rally corridor clear.
   */
  /** The shore closest to one of the bases, for a dock. */
  private findCoastalSpot(
    playerId: string,
    { width, height }: { width: number; height: number },
    isCovered: (spot: { x: number; y: number }) => boolean,
    excludeEntityId?: number
  ): { x: number; y: number } | null {
    const ai = this.coordinator.getAIPlayer(playerId);
    if (!ai) return null;
    for (const base of this.coordinator.getAIBasePositions(ai)) {
      for (let radius = 8; radius <= MAX_SHORE_DISTANCE; radius += 2) {
        const angles = Math.round(radius * 1.5);
        for (let i = 0; i < angles; i++) {
          const theta = (i * Math.PI * 2) / angles;
          const x = Math.round(base.x + deterministicCos(theta) * radius);
          const y = Math.round(base.y + deterministicSin(theta) * radius);
          const isFree = this.game.isValidBuildingPlacement(
            x,
            y,
            width,
            height,
            excludeEntityId,
            true,
            'coast'
          );
          if (
            isFree &&
            isCovered({ x, y }) &&
            this.hasAdequateBuildingSpacing(x, y, width, height, 2, true)
          ) {
            return { x, y };
          }
        }
      }
    }
    return null;
  }

  private hasAdequateBuildingSpacing(
    centerX: number,
    centerY: number,
    width: number,
    height: number,
    spacing: number,
    isProductionBuilding: boolean = false
  ): boolean {
    const halfW = width / 2;
    const halfH = height / 2;
    // Extra clearance on the +X side of production buildings for spawn/rally corridor
    const PRODUCTION_CORRIDOR_EXTRA = 2;

    if (this.blocksWorkersOrRamp(centerX, centerY, halfW, halfH)) return false;

    // Query nearby buildings with extra padding for spacing check
    const queryPadding = spacing + PRODUCTION_CORRIDOR_EXTRA + 10;
    const nearbyBuildingIds = this.game.world.buildingGrid.queryRect(
      centerX - halfW - queryPadding,
      centerY - halfH - queryPadding,
      centerX + halfW + queryPadding,
      centerY + halfH + queryPadding
    );

    for (const buildingId of nearbyBuildingIds) {
      const entity = this.game.world.getEntity(buildingId);
      if (!entity) continue;

      const transform = entity.get<Transform>('Transform');
      const building = entity.get<Building>('Building');
      if (!transform || !building) continue;

      // Skip flying buildings
      if (
        building.isFlying ||
        building.state === 'lifting' ||
        building.state === 'flying' ||
        building.state === 'landing'
      ) {
        continue;
      }

      const existingHalfW = building.width / 2;
      const existingHalfH = building.height / 2;
      const rawDx = centerX - transform.x;
      const rawDy = centerY - transform.y;
      const dx = Math.abs(rawDx);
      const dy = Math.abs(rawDy);

      let requiredDx = halfW + existingHalfW + spacing;
      const requiredDy = halfH + existingHalfH + spacing;

      // Protect production building spawn corridors on the +X side.
      // Units spawn at width/2+1 and rally at width/2+3 from the building center.
      const existingIsProduction = building.canProduce.length > 0;
      if (existingIsProduction && rawDx > 0) {
        // New building is to the right of an existing production building
        requiredDx += PRODUCTION_CORRIDOR_EXTRA;
      }
      if (isProductionBuilding && rawDx < 0) {
        // New production building has an existing building to its right (blocking its spawn)
        requiredDx += PRODUCTION_CORRIDOR_EXTRA;
      }

      if (dx < requiredDx && dy < requiredDy) {
        return false;
      }
    }

    return true;
  }

  /**
   * Whether a footprint would sit in a mining path or in front of a ramp.
   */
  private blocksWorkersOrRamp(x: number, y: number, halfW: number, halfH: number): boolean {
    for (const entity of this.coordinator.getCachedResources()) {
      const resource = entity.get<Transform>('Transform')!;
      if (
        Math.abs(resource.x - x) < halfW + MINING_LANE_CLEARANCE &&
        Math.abs(resource.y - y) < halfH + MINING_LANE_CLEARANCE
      ) {
        return true;
      }
    }

    const reachX = Math.ceil(halfW + RAMP_CLEARANCE);
    const reachY = Math.ceil(halfH + RAMP_CLEARANCE);
    for (let dy = -reachY; dy <= reachY; dy += 2) {
      for (let dx = -reachX; dx <= reachX; dx += 2) {
        if (this.game.getTerrainAt(x + dx, y + dy)?.terrain === 'ramp') return true;
      }
    }
    return false;
  }

  // === Addon Construction ===

  /**
   * Try to build an addon on an existing building.
   */
  public tryBuildAddon(ai: AIPlayer, addonType: string): boolean {
    const buildings = this.coordinator.getCachedBuildings();

    const addonDef = BUILDING_DEFINITIONS[addonType];
    if (!addonDef) {
      debugAI.log(`[AIBuildOrder] ${ai.playerId}: Unknown addon type: ${addonType}`);
      return false;
    }

    // Check resources first
    if (ai.minerals < addonDef.mineralCost || ai.plasma < addonDef.plasmaCost) {
      return false;
    }

    // Find a building that can have an addon
    // The newest first: that is where the most expensive units come from
    for (const entity of [...buildings].reverse()) {
      const selectable = entity.get<Selectable>('Selectable')!;
      const building = entity.get<Building>('Building')!;

      if (selectable.playerId !== ai.playerId) continue;
      if (!building.isComplete()) continue;
      if (!building.canHaveAddon) continue;
      if (building.hasAddon()) continue;

      // Found a valid building - emit event (resources deducted on placement)
      this.game.eventBus.emit('building:build_addon', {
        buildingId: entity.id,
        addonType,
        playerId: ai.playerId,
      });

      debugAI.log(
        `[AIBuildOrder] ${ai.playerId}: Building addon ${addonType} on building ${entity.id}`
      );
      return true;
    }

    return false;
  }

  // === Unit Training ===

  /**
   * Try to train a unit.
   */
  public tryTrainUnit(ai: AIPlayer, unitType: string): boolean {
    const unitDef = UNIT_DEFINITIONS[unitType];
    if (!unitDef) {
      debugAI.warn(
        `[AIBuildOrder] ${ai.playerId}: tryTrainUnit failed - unknown unit type: ${unitType}`
      );
      return false;
    }

    const currentTick = this.game.getCurrentTick();
    const shouldLog = currentTick % 100 === 0;

    if (ai.minerals < unitDef.mineralCost || ai.plasma < unitDef.plasmaCost) {
      if (shouldLog) {
        debugAI.warn(
          `[AIBuildOrder] ${ai.playerId}: INSUFFICIENT RESOURCES for ${unitType} (need ${unitDef.mineralCost}M/${unitDef.plasmaCost}G, have ${Math.floor(ai.minerals)}M/${Math.floor(ai.plasma)}G)`
        );
      }
      return false;
    }
    if (ai.supply + getTrainingSupply(unitDef) > ai.maxSupply) {
      if (shouldLog) {
        debugAI.warn(
          `[AIBuildOrder] ${ai.playerId}: SUPPLY BLOCKED for ${unitType} (${ai.supply}+${unitDef.supplyCost} > ${ai.maxSupply})`
        );
      }
      return false;
    }

    const building = this.findProducer(ai, unitType);
    if (!building) return false;
    ai.minerals -= unitDef.mineralCost;
    ai.plasma -= unitDef.plasmaCost;
    ai.supply += getTrainingSupply(unitDef);
    building.addToProductionQueue('unit', unitType, unitDef.buildTime, getTrainingSupply(unitDef));
    return true;
  }

  /**
   * Check if the AI can afford to train a unit (resources and supply).
   * Used as a pre-check before attempting training to reduce log spam.
   */
  private canAffordUnit(ai: AIPlayer, unitType: string): boolean {
    const unitDef = UNIT_DEFINITIONS[unitType];
    if (!unitDef) return false;

    if (ai.minerals < unitDef.mineralCost || ai.plasma < unitDef.plasmaCost) {
      return false;
    }
    if (ai.supply + getTrainingSupply(unitDef) > ai.maxSupply) {
      return false;
    }
    return true;
  }

  /** The building with the least to do that can train a unit, if there is one with room. */
  private findProducer(ai: AIPlayer, unitType: string): Building | null {
    const { requirements } = UNIT_DEFINITIONS[unitType];
    if (findMissingBuilding(this.world, ai.playerId, requirements)) return null;

    let best: { building: Building; load: number } | null = null;
    for (const entity of this.world.getEntitiesWith('Building', 'Selectable')) {
      if (entity.get<Selectable>('Selectable')!.playerId !== ai.playerId) continue;
      const building = entity.get<Building>('Building')!;
      if (!building.isComplete() || !canTrain(building, unitType)) continue;
      // Buildings with a Research Module are kept free for the units that need one
      const isWasteful = building.hasTechLab() && building.canProduce.includes(unitType);
      const load = building.productionQueue.length + (isWasteful ? 1 : 0);
      if (load < MAX_QUEUE && (!best || load < best.load)) best = { building, load };
    }
    return best?.building ?? null;
  }

  /** How much a unit is wanted right now: more the fewer there are compared to the plan. */
  private scoreUnitForProduction(ai: AIPlayer, unitId: string, weight: number): number {
    if (!this.findProducer(ai, unitId)) return 0;
    const currentTick = this.game.getCurrentTick();
    const goal = this.getCompositionGoals(ai).find(
      ({ timeRange: [from, to] }) => currentTick >= from && currentTick < to
    );
    // Ships are no part of the army that is planned. They come first until there is a fleet
    // to go with it.
    if (UNIT_DEFINITIONS[unitId].isNaval) {
      return weight * Math.max(0.5, 3.5 - (7 * ai.fleetSupply) / Math.max(ai.armySupply, 1));
    }
    const total = [...ai.armyComposition].reduce(
      (sum, [id, count]) => sum + (UNIT_DEFINITIONS[id]?.isNaval ? 0 : count),
      0
    );
    if (!goal || total === 0) return weight;

    const target = goal.composition[unitId] ?? 0;
    if (target === 0) return weight * 0.3;
    const share = ((ai.armyComposition.get(unitId) ?? 0) / total) * 100;
    // Twice as wanted when there are none, half as much at twice the share
    return weight * Math.max(0.2, 2 - 0.75 * (share / target));
  }

  /**
   * Check if the AI has at least one COMPLETE building of the specified type.
   * Building counts include incomplete buildings, so we need to verify completion state.
   */
  private hasCompleteBuildingOfType(ai: AIPlayer, buildingId: string): boolean {
    const buildings = this.coordinator.getCachedBuildings();

    for (const entity of buildings) {
      const selectable = entity.get<Selectable>('Selectable')!;
      const building = entity.get<Building>('Building')!;
      const health = entity.get<Health>('Health')!;

      if (selectable.playerId !== ai.playerId) continue;
      if (health.isDead()) continue;
      if (building.buildingId !== buildingId) continue;

      if (building.isComplete()) {
        return true;
      }
    }

    return false;
  }

  // === Research ===

  /**
   * Try to start a research upgrade at an appropriate building.
   */
  public tryStartResearch(ai: AIPlayer, researchId: string): boolean {
    const research = RESEARCH_DEFINITIONS[researchId];
    if (!research) {
      debugAI.log(`[AIBuildOrder] ${ai.playerId}: Unknown research: ${researchId}`);
      return false;
    }

    // Check if already researched
    if (ai.completedResearch.has(researchId)) {
      debugAI.log(`[AIBuildOrder] ${ai.playerId}: Research already complete: ${researchId}`);
      return true; // Return true to advance build order
    }

    // Check if already in progress
    if (ai.researchInProgress.has(researchId)) {
      return false;
    }

    // Check resources
    if (ai.minerals < research.mineralCost || ai.plasma < research.plasmaCost) {
      return false;
    }

    // Check requirements
    if (research.requirements) {
      for (const req of research.requirements) {
        // Check if requirement is a building
        if (BUILDING_DEFINITIONS[req]) {
          if (!ai.buildingCounts.has(req) || ai.buildingCounts.get(req)! === 0) {
            debugAI.log(
              `[AIBuildOrder] ${ai.playerId}: Research ${researchId} requires building: ${req}`
            );
            return false;
          }
        } else {
          // Requirement is another research
          if (!ai.completedResearch.has(req)) {
            debugAI.log(
              `[AIBuildOrder] ${ai.playerId}: Research ${researchId} requires research: ${req}`
            );
            return false;
          }
        }
      }
    }

    // Find a building that can perform this research
    const researchBuilding = this.findBuildingForResearch(ai, researchId);
    if (!researchBuilding) {
      debugAI.log(
        `[AIBuildOrder] ${ai.playerId}: No building available for research: ${researchId}`
      );
      return false;
    }

    // Deduct resources
    ai.minerals -= research.mineralCost;
    ai.plasma -= research.plasmaCost;

    // Track research in progress
    ai.researchInProgress.set(researchId, researchBuilding);

    // Emit research command
    this.game.eventBus.emit('command:research', {
      entityIds: [researchBuilding],
      upgradeId: researchId,
    });

    debugAI.log(
      `[AIBuildOrder] ${ai.playerId}: Started research: ${researchId} at building ${researchBuilding}`
    );
    return true;
  }

  /**
   * Find a building that can perform the specified research.
   */
  private findBuildingForResearch(ai: AIPlayer, researchId: string): number | null {
    for (const entity of this.coordinator.getCachedBuildings()) {
      const building = entity.get<Building>('Building')!;
      if (entity.get<Selectable>('Selectable')!.playerId !== ai.playerId) continue;
      if (entity.get<Health>('Health')!.isDead() || !building.isComplete()) continue;
      if (!building.canResearch.includes(researchId)) continue;
      if (building.productionQueue.some((item) => item.type === 'upgrade')) continue;
      return entity.id;
    }
    return null;
  }

  // === Ability Execution ===

  /**
   * Try to use an ability as part of a build order step.
   * Supports scanner_sweep, mule, and supply_drop abilities.
   */
  public tryUseAbility(ai: AIPlayer, abilityId: string): boolean {
    const abilityDef = DOMINION_ABILITIES[abilityId];
    if (!abilityDef) {
      debugAI.warn(`[AIBuildOrder] ${ai.playerId}: Unknown ability: ${abilityId}`);
      return false;
    }

    // Find a caster entity that can use this ability
    const caster = this.findAbilityCaster(ai, abilityId);
    if (!caster) {
      debugAI.log(`[AIBuildOrder] ${ai.playerId}: No caster available for ability: ${abilityId}`);
      return false;
    }

    // Determine target based on ability type
    const target = this.determineAbilityTarget(ai, abilityId, abilityDef.targetType, caster);
    if (!target && (abilityDef.targetType === 'point' || abilityDef.targetType === 'unit')) {
      debugAI.log(`[AIBuildOrder] ${ai.playerId}: No valid target for ability: ${abilityId}`);
      return false;
    }

    // Emit the ability command
    this.game.eventBus.emit('command:ability', {
      entityIds: [caster.entityId],
      abilityId,
      targetPosition: target?.position,
      targetEntityId: target?.entityId,
    });

    debugAI.log(
      `[AIBuildOrder] ${ai.playerId}: Used ability ${abilityId} from entity ${caster.entityId}`
    );
    return true;
  }

  /**
   * Find an entity that can cast the specified ability.
   * Returns the entity ID and its position.
   */
  private findAbilityCaster(
    ai: AIPlayer,
    abilityId: string
  ): { entityId: number; position: { x: number; y: number } } | null {
    // Check buildings first (for abilities like scanner_sweep, mule, supply_drop from command center)
    const buildings = this.coordinator.getCachedBuildings();
    for (const entity of buildings) {
      const selectable = entity.get<Selectable>('Selectable')!;
      const building = entity.get<Building>('Building')!;
      const health = entity.get<Health>('Health')!;
      const ability = entity.get<Ability>('Ability');
      const transform = entity.get<Transform>('Transform');

      if (selectable.playerId !== ai.playerId) continue;
      if (health.isDead()) continue;
      if (!building.isComplete()) continue;
      if (!ability || !transform) continue;

      // Check if this entity has the ability and can use it
      if (ability.canUseAbility(abilityId)) {
        return {
          entityId: entity.id,
          position: { x: transform.x, y: transform.y },
        };
      }
    }

    // Check units (for abilities like stim, siege mode, etc.)
    const units = this.world.getEntitiesWith(
      'Unit',
      'Transform',
      'Selectable',
      'Ability',
      'Health'
    );
    for (const entity of units) {
      const selectable = entity.get<Selectable>('Selectable')!;
      const health = entity.get<Health>('Health')!;
      const ability = entity.get<Ability>('Ability')!;
      const transform = entity.get<Transform>('Transform')!;

      if (selectable.playerId !== ai.playerId) continue;
      if (health.isDead()) continue;

      if (ability.canUseAbility(abilityId)) {
        return {
          entityId: entity.id,
          position: { x: transform.x, y: transform.y },
        };
      }
    }

    return null;
  }

  /**
   * Determine the target for an ability based on its target type.
   */
  private determineAbilityTarget(
    ai: AIPlayer,
    abilityId: string,
    targetType: string,
    caster: { entityId: number; position: { x: number; y: number } }
  ): { position?: { x: number; y: number }; entityId?: number } | null {
    switch (targetType) {
      case 'none':
      case 'self':
        // Self-cast abilities don't need a target
        return {};

      case 'point':
        return this.determinePointTarget(ai, abilityId, caster);

      case 'unit':
      case 'ally':
        return this.determineUnitTarget(ai, abilityId, targetType);

      default:
        return null;
    }
  }

  /**
   * Determine a point target for abilities like scanner_sweep, mule.
   */
  private determinePointTarget(
    ai: AIPlayer,
    abilityId: string,
    caster: { entityId: number; position: { x: number; y: number } }
  ): { position: { x: number; y: number } } | null {
    switch (abilityId) {
      case 'scanner_sweep': {
        // Target enemy base if known, otherwise scout unexplored areas
        if (ai.enemyBaseLocation) {
          // Add some randomness to avoid always scanning the exact same spot
          const random = this.coordinator.getRandom(ai.playerId);
          const offsetX = (random.next() - 0.5) * 10;
          const offsetY = (random.next() - 0.5) * 10;
          return {
            position: {
              x: ai.enemyBaseLocation.x + offsetX,
              y: ai.enemyBaseLocation.y + offsetY,
            },
          };
        }
        // No enemy base known - scan center of map or last contact location
        return {
          position: {
            x: this.game.config.mapWidth / 2,
            y: this.game.config.mapHeight / 2,
          },
        };
      }

      case 'mule': {
        // Target a mineral patch near a base
        const mineralTarget = this.findMineralPatchNearBase(ai);
        if (mineralTarget) {
          return { position: mineralTarget };
        }
        // Fallback to near the caster
        return { position: caster.position };
      }

      case 'nuke':
      case 'emp_round': {
        // Target enemy army concentration
        if (ai.enemyBaseLocation) {
          return { position: ai.enemyBaseLocation };
        }
        return null;
      }

      default:
        // Generic point ability - target near caster
        return { position: caster.position };
    }
  }

  /**
   * Determine a unit target for abilities like supply_drop.
   */
  private determineUnitTarget(
    ai: AIPlayer,
    abilityId: string,
    _targetType: string
  ): { entityId: number } | null {
    switch (abilityId) {
      case 'supply_drop': {
        // Find an incomplete supply_cache
        const buildings = this.coordinator.getCachedBuildings();
        for (const entity of buildings) {
          const selectable = entity.get<Selectable>('Selectable')!;
          const building = entity.get<Building>('Building')!;
          const health = entity.get<Health>('Health')!;

          if (selectable.playerId !== ai.playerId) continue;
          if (health.isDead()) continue;
          if (building.buildingId !== ai.config!.roles.supplyBuilding) continue;
          if (building.state !== 'constructing') continue;

          return { entityId: entity.id };
        }
        return null;
      }

      case 'snipe':
      case 'power_cannon': {
        // Target high-value enemy units
        const units = this.world.getEntitiesWith('Unit', 'Transform', 'Selectable', 'Health');
        let bestTarget: { entityId: number; value: number } | null = null;

        for (const entity of units) {
          const selectable = entity.get<Selectable>('Selectable')!;
          const health = entity.get<Health>('Health')!;
          const unit = entity.get<Unit>('Unit')!;

          if (!isEnemy(ai.playerId, ai.teamId, selectable.playerId, selectable.teamId)) continue;
          if (health.isDead()) continue;

          // For snipe, prefer biological targets
          if (abilityId === 'snipe' && !unit.isBiological) continue;

          const value = health.max + unit.attackDamage * 10;
          if (!bestTarget || value > bestTarget.value) {
            bestTarget = { entityId: entity.id, value };
          }
        }
        return bestTarget ? { entityId: bestTarget.entityId } : null;
      }

      default:
        return null;
    }
  }

  /**
   * Find a mineral patch near one of the AI's bases.
   */
  private findMineralPatchNearBase(ai: AIPlayer): { x: number; y: number } | null {
    const basePos = this.coordinator.findAIBase(ai);
    if (!basePos) return null;

    const resources = this.coordinator.getCachedResources();
    let closestMineral: { x: number; y: number; dist: number } | null = null;

    for (const entity of resources) {
      const resource = entity.get<Resource>('Resource');
      const transform = entity.get<Transform>('Transform');

      if (!resource || !transform) continue;
      if (resource.resourceType !== 'minerals') continue;
      if (resource.isDepleted()) continue;

      const dist = distance(basePos.x, basePos.y, transform.x, transform.y);

      // Only consider minerals within reasonable range of base
      if (dist > 25) continue;

      if (!closestMineral || dist < closestMineral.dist) {
        closestMineral = { x: transform.x, y: transform.y, dist };
      }
    }

    return closestMineral ? { x: closestMineral.x, y: closestMineral.y } : null;
  }

  // === Expansion ===

  /**
   * Try to expand to a new base location.
   */
  public tryExpand(ai: AIPlayer): boolean {
    const config = ai.config!;
    const diffConfig = config.difficultyConfig[ai.difficulty];

    // Check if we've hit the max bases for this difficulty
    const currentBases = this.coordinator.countMiningBases(ai);
    if (currentBases >= diffConfig.maxBases) {
      return false;
    }

    const expansionType = config.roles.mainBase;
    const buildingDef = BUILDING_DEFINITIONS[expansionType];
    if (!buildingDef) {
      return false;
    }

    // Check resources
    if (ai.minerals < buildingDef.mineralCost || ai.plasma < buildingDef.plasmaCost) {
      return false;
    }

    // Prevent expanding if we already have an expansion under construction
    const inProgressCount = ai.buildingsInProgress.get(expansionType) || 0;
    if (inProgressCount > 0) {
      debugAI.log(
        `[AIBuildOrder] ${ai.playerId}: tryExpand - ${expansionType} already in progress`
      );
      return false;
    }

    // Find expansion location
    const expansionLocation = this.findExpansionLocation(ai);
    if (!expansionLocation) {
      debugAI.log(`[AIBuildOrder] ${ai.playerId}: No expansion location found`);
      return false;
    }

    const economyManager = this.getEconomyManager();
    const workerId = economyManager.findAvailableWorkerNotBuilding(ai.playerId);
    if (workerId === null) {
      return false;
    }

    // Resources are deducted in BuildingPlacementSystem after placement validation
    this.game.eventBus.emit('building:place', {
      buildingType: expansionType,
      position: expansionLocation,
      playerId: ai.playerId,
      workerIds: [], // Whoever is closest
    });

    debugAI.log(
      `[AIBuildOrder] ${ai.playerId}: Expanding to (${expansionLocation.x.toFixed(1)}, ${expansionLocation.y.toFixed(1)})`
    );
    return true;
  }

  /**
   * Closest base location that is free, safe from enemies and still has minerals.
   */
  public findExpansionLocation(ai: AIPlayer): { x: number; y: number } | null {
    const ownBases = this.coordinator.getAIBasePositions(ai);
    if (ownBases.length === 0) return null;

    const occupied: Array<{ x: number; y: number }> = [];
    const enemies: Array<{ x: number; y: number }> = [];
    for (const entity of this.coordinator.getCachedBuildingsWithTransform()) {
      const building = entity.get<Building>('Building')!;
      const selectable = entity.get<Selectable>('Selectable')!;
      if (building.state === 'destroyed') continue;
      const { x, y } = entity.get<Transform>('Transform')!;
      if (isBase(building.buildingId)) occupied.push({ x, y });
      if (isEnemy(ai.playerId, ai.teamId, selectable.playerId, selectable.teamId)) {
        enemies.push({ x, y });
      }
    }

    const isNear = (
      points: ReadonlyArray<{ x: number; y: number }>,
      x: number,
      y: number,
      radius: number
    ): boolean => points.some((point) => deterministicMagnitude(point.x - x, point.y - y) < radius);

    const minerals = this.coordinator
      .getCachedResources()
      .filter((entity) => {
        const resource = entity.get<Resource>('Resource')!;
        return resource.resourceType === 'minerals' && !resource.isDepleted();
      })
      .map((entity) => entity.get<Transform>('Transform')!);

    const { width, height } = BUILDING_DEFINITIONS[ai.config!.roles.mainBase];
    const candidates = this.game
      .getBaseLocations()
      .filter(
        ({ x, y }) =>
          !isNear(occupied, x, y, 12) && !isNear(enemies, x, y, 35) && isNear(minerals, x, y, 15)
      )
      .map((location) => ({
        location,
        distance: Math.min(
          ...ownBases.map((base) =>
            deterministicMagnitude(base.x - location.x, base.y - location.y)
          )
        ),
      }))
      .sort((a, b) => a.distance - b.distance);

    const navigation = RecastNavigation.getInstance();
    const [home] = ownBases;
    // Islands are for those who can get there
    const canWalkTo = ({ x, y }: { x: number; y: number }): boolean =>
      navigation.findPath(home.x, home.y, x, y).complete;
    for (const { location } of candidates) {
      const { x, y } = location;
      if (!this.game.isValidBuildingPlacement(x, y, width, height, undefined, true)) continue;
      if (canWalkTo(location)) return location;
    }
    return null;
  }

  /** Whether there are hardly any minerals left to mine from the bases it has. */
  public needsNewHome(ai: AIPlayer): boolean {
    if (ai.state === 'defending' || ai.workerCount === 0) return false;
    if ((ai.buildingsInProgress.get(ai.config!.roles.mainBase) ?? 0) > 0) return false;
    return this.coordinator.countMiningBases(ai) === 0 && this.findExpansionLocation(ai) !== null;
  }

  /**
   * Whether the AI should bank minerals for its next base instead of spending
   * them. Without this, unit production always wins and it never expands.
   */
  private isSavingForExpansion(ai: AIPlayer): boolean {
    const { roles, difficultyConfig } = ai.config!;
    const settings = difficultyConfig[ai.difficulty];
    const bases = this.coordinator.countMiningBases(ai);

    if (bases >= settings.maxBases || ai.state === 'defending') return false;
    if ((ai.buildingsInProgress.get(roles.mainBase) ?? 0) > 0) return false;
    if (ai.armySupply < settings.minArmyForExpansion * bases) return false;
    if (ai.workerCount < Math.max(settings.minWorkersForExpansion, EXPANSION_WORKERS * bases)) {
      return false;
    }
    return this.findExpansionLocation(ai) !== null;
  }
}
