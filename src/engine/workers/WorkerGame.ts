/**
 * WorkerGame - The authoritative game simulation.
 *
 * Runs in a Web Worker so it is neither throttled in background tabs nor blocked
 * by rendering. It has no browser dependencies of its own: messages leave through
 * an injected callback, which lets the headless simulator and tests run full
 * matches with the same code players use.
 *
 * In multiplayer every client runs this simulation in lockstep, so nothing here
 * may depend on wall-clock time, the local player, load order or async results.
 */

import type { TerritoryArea } from '../systems/TerritorySystem';
import { getFaction } from '@/data/factions';
import { GameCore, type GameConfig } from '../core/GameCore';
import { PerformanceMonitor } from '../core/PerformanceMonitor';
import type { SystemDefinition } from '../core/SystemRegistry';
import type { IGameInstance } from '../core/IGameInstance';
import type { GameStatePort } from '../core/GameStatePort';
import type { GameCommand } from '../core/GameCommand';
import { RESEARCH_DEFINITIONS } from '@/data/research/dominion';
import type { UpgradeEffect } from '@/data/research/dominion';
import type {
  CombatAttackEventData,
  DamageDealtEventData,
  ProjectileSpawnedEventData,
  ProjectileImpactEventData,
  UnitDiedEventData,
  BuildingDestroyedEventData,
  BuildingCompleteEventData,
  AbilityUsedEventData,
} from '../core/GameEvents';
import type { SimulationTerrain } from '@/data/maps/simulationMap';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { LockstepSession, type Departure, type TurnPacket } from '../network/LockstepSession';
import { computeStateChecksum, type StateChecksum } from '../network/stateChecksum';
import { MAX_SUPPLY } from '@/data/gameRules';
import { clamp } from '@/utils/math';

import { Transform } from '../components/Transform';
import { setDefaultRally } from '../economy/defaultRally';
import { RecastNavigation } from '../pathfinding/RecastNavigation';
import { Ability, getRequiredResearch } from '../components/Ability';
import { Wall } from '../components/Wall';
import type { Entity } from '../ecs/Entity';
import { Unit, type QueuedCommand } from '../components/Unit';
import { Building } from '../components/Building';
import { Resource } from '../components/Resource';
import { Health } from '../components/Health';
import { Selectable } from '../components/Selectable';
import { Projectile } from '../components/Projectile';

import { SpawnSystem } from '../systems/SpawnSystem';
import { BuildingPlacementSystem } from '../systems/BuildingPlacementSystem';
import { BuildingMechanicsSystem } from '../systems/BuildingMechanicsSystem';
import { WallSystem } from '../systems/WallSystem';
import { UnitMechanicsSystem } from '../systems/UnitMechanicsSystem';
import { MovementSystem } from '../systems/MovementSystem';
import { CombatSystem } from '../systems/CombatSystem';
import { ProjectileSystem } from '../systems/ProjectileSystem';
import { ProductionSystem } from '../systems/ProductionSystem';
import { ResourceSystem } from '../systems/ResourceSystem';
import { ResearchSystem } from '../systems/ResearchSystem';
import { AbilitySystem } from '../systems/AbilitySystem';
import { EnhancedAISystem } from '../systems/EnhancedAISystem';
import { AIEconomySystem } from '../systems/AIEconomySystem';

import {
  FORWARDED_EVENTS,
  type BuildingRenderState,
  type DebugAction,
  type EnergyRenderState,
  type GameEvent,
  type LockstepConfig,
  type PlayerSlotInfo,
  type ProjectileRenderState,
  type ResourceRenderState,
  type SpawnMapData,
  type UnitRenderState,
  type WorkerPerformanceMetrics,
  type WorkerToMainMessage,
} from './types';

/** How often the loop checks whether a tick is due. */
const LOOP_INTERVAL_MS = 10;

/** Longest wall-clock gap converted into simulation time. */
const MAX_FRAME_MS = 250;

/** Most ticks run per loop, so a slow machine still sends render states. */
const MAX_TICKS_PER_LOOP = 5;

/** Unspent time kept while waiting for other players, in ticks. */
const MAX_STALLED_BACKLOG_TICKS = 3;

const CHECKSUM_INTERVAL_TICKS = 20;
const STALL_NOTICE_MS = 750;
const TURN_REQUEST_INTERVAL_MS = 1000;

const ALMOST_DONE = 0.999;

/** Events only meant for the player they concern. */
const PERSONAL_EVENTS: ReadonlySet<string> = new Set([
  'alert:notEnoughMinerals',
  'alert:notEnoughPlasma',
  'alert:underAttack',
  'production:complete',
  'production:started',
  'rally:set',
  'research:complete',
  'research:started',
  'ui:error',
  'warning:lowMinerals',
  'warning:lowPlasma',
  'warning:supplyBlocked',
]);

/** Enough that the first minute is about decisions, not about waiting. */
const STARTING_WORKER_OFFSETS = [
  { dx: -4, dy: -4 },
  { dx: 0, dy: -4 },
  { dx: 4, dy: -4 },
  { dx: -4, dy: 0 },
  { dx: 4, dy: 0 },
  { dx: 0, dy: 4 },
  { dx: -4, dy: 4 },
  { dx: 4, dy: 4 },
  { dx: -2, dy: -4 },
  { dx: 2, dy: -4 },
  { dx: -2, dy: 4 },
  { dx: 2, dy: 4 },
];

interface PlayerResources {
  minerals: number;
  plasma: number;
  supply: number;
  maxSupply: number;
}

export class WorkerGame extends GameCore {
  private readonly post: (message: WorkerToMainMessage) => void;
  private readonly tickMs: number;

  private loopIntervalId: ReturnType<typeof setInterval> | null = null;
  private lastTickTime = 0;
  private accumulator = 0;
  private speedMultiplier = 1;

  private readonly lockstep: LockstepSession | null;
  private stalledSince: number | null = null;
  private lastTurnRequest = 0;
  private hasReportedStall = false;
  private hasReportedDesync = false;

  private pendingEvents: GameEvent[] = [];
  private readonly playerResources = new Map<string, PlayerResources>();
  private readonly playerResearch = new Map<
    string,
    Map<string, { effects: UpgradeEffect[]; completedAt: number }>
  >();

  private selectedEntityIds: ReadonlySet<number> = new Set();
  private readonly rememberedBuildings = new Map<number, BuildingRenderState>();
  private sentFogVersion = -1;
  private isSpectating = false;
  private hasSpawnedEntities = false;
  private readonly invinciblePlayers = new Set<string>();
  private readonly fastBuilders = new Set<string>();
  private readonly freeBuilders = new Set<string>();

  /**
   * Worker-specific GameStatePort implementation.
   * Uses internal playerResources map for resource management.
   */
  public statePort: GameStatePort = {
    getSelectedUnits: () => [...this.selectedEntityIds],
    getControlGroup: () => [],
    getMinerals: (playerId?: string) =>
      this.isFreeBuilder(playerId) ? Infinity : this.getPlayerResourceState(playerId).minerals,
    getPlasma: (playerId?: string) =>
      this.isFreeBuilder(playerId) ? Infinity : this.getPlayerResourceState(playerId).plasma,
    getSupply: (playerId?: string) => this.getPlayerResourceState(playerId).supply,
    getMaxSupply: (playerId?: string) => this.getPlayerResourceState(playerId).maxSupply,
    hasResearch: (playerId: string, upgradeId: string) => {
      return this.playerResearch.get(playerId)?.has(upgradeId) ?? false;
    },
    addResearch: (
      playerId: string,
      upgradeId: string,
      effects: UpgradeEffect[],
      completedAt: number
    ) => {
      if (!this.playerResearch.has(playerId)) {
        this.playerResearch.set(playerId, new Map());
      }
      this.playerResearch.get(playerId)!.set(upgradeId, { effects, completedAt });
    },
    // Selection and control groups belong to the main thread
    selectUnits: () => {},
    setControlGroup: () => {},
    addResources: (minerals: number, plasma: number, playerId?: string) => {
      if (this.isFreeBuilder(playerId) && (minerals < 0 || plasma < 0)) return;
      const current = this.getPlayerResourceState(playerId);
      current.minerals = Math.max(0, current.minerals + minerals);
      current.plasma = Math.max(0, current.plasma + plasma);
      this.playerResources.set(this.resolvePlayerId(playerId), current);
    },
    setResources: (minerals: number, plasma: number, playerId?: string) => {
      const current = this.getPlayerResourceState(playerId);
      current.minerals = Math.max(0, minerals);
      current.plasma = Math.max(0, plasma);
      this.playerResources.set(this.resolvePlayerId(playerId), current);
    },
    // Recounted from the world every tick; these keep it exact within a tick
    addSupply: (delta: number, playerId?: string) => {
      const current = this.getPlayerResourceState(playerId);
      current.supply = Math.max(0, current.supply + delta);
    },
    addMaxSupply: (delta: number, playerId?: string) => {
      const current = this.getPlayerResourceState(playerId);
      current.maxSupply = clamp(current.maxSupply + delta, 0, MAX_SUPPLY);
    },
  };

  private resolvePlayerId(playerId?: string): string {
    return playerId ?? this.config.playerId;
  }

  private isFreeBuilder(playerId?: string): boolean {
    return this.freeBuilders.size > 0 && this.freeBuilders.has(this.resolvePlayerId(playerId));
  }

  private getPlayerResourceState(playerId?: string): {
    minerals: number;
    plasma: number;
    supply: number;
    maxSupply: number;
  } {
    const resolvedPlayerId = this.resolvePlayerId(playerId);
    let resources = this.playerResources.get(resolvedPlayerId);
    if (!resources) {
      resources = {
        minerals: 0,
        plasma: 0,
        supply: 0,
        maxSupply: 0,
      };
      this.playerResources.set(resolvedPlayerId, resources);
    }
    return resources;
  }

  private performanceCollectionEnabled = false;
  private perfMetricsInterval: ReturnType<typeof setInterval> | null = null;
  private lastTickDuration = 0;

  constructor(
    config: GameConfig,
    post: (message: WorkerToMainMessage) => void,
    lockstepConfig?: LockstepConfig
  ) {
    super(config);
    this.post = post;
    this.tickMs = 1000 / config.tickRate;
    this.lockstep = lockstepConfig
      ? new LockstepSession({
          localPlayerId: config.playerId,
          playerIds: lockstepConfig.playerIds,
          inputDelay: lockstepConfig.inputDelay,
          send: (packet) => this.post({ type: 'turn', packet }),
        })
      : null;

    this.setupEventListeners();
    this.initializeSystems();
  }

  // ============================================================================
  // SYSTEM DEFINITIONS (worker excludes Selection + Audio)
  // ============================================================================

  protected getSystemDefinitions(): SystemDefinition[] {
    return [
      // SPAWN LAYER
      {
        name: 'SpawnSystem',
        dependencies: [] as string[],
        factory: () => new SpawnSystem(this as IGameInstance),
      },

      // PLACEMENT LAYER
      {
        name: 'BuildingPlacementSystem',
        dependencies: [] as string[],
        factory: () => new BuildingPlacementSystem(this as IGameInstance),
      },
      {
        name: 'TerritorySystem',
        dependencies: ['BuildingPlacementSystem'],
        factory: () => this.territorySystem,
      },
      {
        name: 'PathfindingSystem',
        dependencies: ['BuildingPlacementSystem'],
        factory: () => this.pathfindingSystem,
      },

      // MECHANICS LAYER
      {
        name: 'BuildingMechanicsSystem',
        dependencies: ['BuildingPlacementSystem'],
        factory: () => new BuildingMechanicsSystem(this as IGameInstance),
      },
      {
        name: 'WallSystem',
        dependencies: ['BuildingPlacementSystem'],
        factory: () => new WallSystem(this as IGameInstance),
      },
      {
        name: 'UnitMechanicsSystem',
        dependencies: [] as string[],
        factory: () => new UnitMechanicsSystem(this as IGameInstance),
      },

      // MOVEMENT LAYER
      {
        name: 'MovementSystem',
        dependencies: ['PathfindingSystem', 'UnitMechanicsSystem'],
        factory: () => new MovementSystem(this as IGameInstance),
      },

      // VISION LAYER
      {
        name: 'VisionSystem',
        dependencies: ['MovementSystem'],
        factory: () => this.visionSystem,
      },

      // COMBAT LAYER
      {
        name: 'CombatSystem',
        dependencies: ['MovementSystem', 'VisionSystem'],
        factory: () => new CombatSystem(this as IGameInstance),
      },
      {
        name: 'ProjectileSystem',
        dependencies: ['CombatSystem'],
        factory: () => new ProjectileSystem(this as IGameInstance),
      },
      {
        name: 'AbilitySystem',
        dependencies: ['CombatSystem'],
        factory: () => new AbilitySystem(this as IGameInstance),
      },

      // ECONOMY LAYER
      {
        name: 'ResourceSystem',
        dependencies: ['MovementSystem'],
        factory: () => new ResourceSystem(this as IGameInstance),
      },
      {
        name: 'ProductionSystem',
        dependencies: ['ResourceSystem'],
        factory: () => new ProductionSystem(this as IGameInstance),
      },
      {
        name: 'ResearchSystem',
        dependencies: ['ProductionSystem'],
        factory: () => new ResearchSystem(this as IGameInstance),
      },

      // AI LAYER (conditional)
      ...(this.config.aiEnabled
        ? [
            {
              name: 'EnhancedAISystem',
              dependencies: ['CombatSystem', 'ResourceSystem'],
              factory: () => new EnhancedAISystem(this as IGameInstance),
            },
            {
              name: 'AIEconomySystem',
              dependencies: ['EnhancedAISystem'],
              factory: () => new AIEconomySystem(this as IGameInstance),
            },
            {
              name: 'AIMicroSystem',
              dependencies: ['EnhancedAISystem', 'CombatSystem'],
              factory: () => this.aiMicroSystem,
            },
          ]
        : []),

      // META LAYER
      {
        name: 'GameStateSystem',
        dependencies: ['CombatSystem', 'ProductionSystem', 'ResourceSystem'],
        factory: () => this.gameStateSystem,
      },
    ];
  }

  // ============================================================================
  // EVENTS
  // ============================================================================

  private setupEventListeners(): void {
    // Combat events
    this.eventBus.on('combat:attack', (data: CombatAttackEventData) => {
      this.pendingEvents.push({
        type: 'combat:attack',
        attackerId: data.attackerId || 'unknown',
        attackerEntityId: data.attackerEntityId,
        // The combat system uses the same objects for every attack of a tick
        attackerPos: data.attackerPos && { ...data.attackerPos },
        targetPos: data.targetPos && { ...data.targetPos },
        targetId: data.targetId,
        targetUnitType: data.targetUnitType,
        damage: data.damage,
        damageType: data.damageType,
        attackerIsFlying: data.attackerIsFlying ?? false,
        targetIsFlying: data.targetIsFlying ?? false,
        attackerFaction: data.attackerFaction ?? 'dominion',
        isMiss: data.isMiss,
        isInstant: data.isInstant,
      });
    });

    // Damage dealt events (for UI damage numbers)
    this.eventBus.on('damage:dealt', (data: DamageDealtEventData) => {
      this.pendingEvents.push({
        type: 'damage:dealt',
        attackerEntityId: data.attackerEntityId,
        targetId: data.targetId,
        damage: data.damage,
        targetPos: data.targetPos,
        targetHeight: data.targetHeight,
        isKillingBlow: data.isKillingBlow,
        isCritical: data.isCritical,
        isRammed: data.isRammed,
        targetIsFlying: data.targetIsFlying,
        targetUnitType: data.targetUnitType,
        targetPlayerId: data.targetPlayerId,
      });
    });

    // Projectile events
    this.eventBus.on('projectile:spawned', (data: ProjectileSpawnedEventData) => {
      this.pendingEvents.push({
        type: 'projectile:spawned',
        entityId: data.entityId,
        sourceEntityId: data.sourceEntityId,
        startPos: data.startPos,
        targetPos: data.targetPos,
        projectileType: data.projectileType,
        faction: data.faction ?? 'dominion',
        trailType: data.trailType,
      });
    });

    this.eventBus.on('projectile:impact', (data: ProjectileImpactEventData) => {
      this.pendingEvents.push({
        type: 'projectile:impact',
        entityId: data.entityId,
        position: data.position,
        damageType: data.damageType,
        splashRadius: data.splashRadius ?? 0,
        faction: data.faction ?? 'dominion',
      });
    });

    // Unit events
    this.eventBus.on('unit:died', (data: UnitDiedEventData) => {
      this.pendingEvents.push({
        type: 'unit:died',
        entityId: data.entityId,
        playerId: data.playerId,
        position: data.position ?? { x: 0, y: 0 },
        isFlying: data.isFlying ?? false,
        unitType: data.unitType ?? 'unknown',
        faction: data.faction ?? 'dominion',
      });
    });

    // Building events
    this.eventBus.on('building:destroyed', (data: BuildingDestroyedEventData) => {
      this.pendingEvents.push({
        type: 'building:destroyed',
        entityId: data.entityId,
        playerId: data.playerId,
        buildingType: data.buildingType,
        position: data.position,
        faction: data.faction ?? 'dominion',
      });
    });

    this.eventBus.on('building:complete', (data: BuildingCompleteEventData) => {
      this.pendingEvents.push({
        type: 'building:complete',
        entityId: data.entityId,
        buildingType: data.buildingType,
        playerId: data.playerId,
        position: data.position,
      });
    });

    this.eventBus.on('ability:used', (data: AbilityUsedEventData) => {
      const caster = this.world.getEntity(data.casterId);
      this.pendingEvents.push({
        type: 'ability:used',
        abilityId: data.abilityId,
        casterId: data.casterId,
        casterType:
          caster?.get<Unit>('Unit')?.unitId ?? caster?.get<Building>('Building')?.buildingId ?? '',
        position: data.casterPos ?? { x: 0, y: 0 },
        targetId: data.targetEntityId,
        targetPosition: data.targetPos,
      });
    });

    // God mode also covers anything built or trained after it was enabled
    const protectNew = ({ entityId, playerId }: { entityId: number; playerId: string }): void => {
      if (!this.invinciblePlayers.has(playerId)) return;
      const health = this.world.getEntity(entityId)?.get<Health>('Health');
      if (health) health.isInvincible = true;
    };
    this.eventBus.on('unit:spawned', protectNew);
    this.eventBus.on('building:placed', protectNew);

    for (const name of FORWARDED_EVENTS) {
      this.eventBus.on(name, (data?: { playerId?: string }) => {
        // Alerts and errors about someone else's orders are none of our business
        const isPersonal = PERSONAL_EVENTS.has(name);
        if (isPersonal && data?.playerId && data.playerId !== this.config.playerId) return;
        // Some systems reuse one payload object, so capture it as it is now
        this.pendingEvents.push({ type: 'forwarded', name, data: structuredClone(data ?? {}) });
      });
    }
  }

  // ============================================================================
  // SETUP
  // ============================================================================

  /** Build navigation and placement data. Must finish before entities spawn. */
  public async loadTerrain(map: SimulationTerrain): Promise<void> {
    this.setTerrain(map);
    await this.pathfindingSystem.loadTerrain(map);
  }

  // ============================================================================
  // GAME LOOP
  // ============================================================================

  public start(): void {
    if (this.state === 'running') return;
    const isFirstStart = this.state === 'initializing';

    this.state = 'running';
    this.lastTickTime = performance.now();
    this.accumulator = 0;
    this.loopIntervalId = setInterval(() => this.runLoop(), LOOP_INTERVAL_MS);
    if (isFirstStart) this.lockstep?.begin();
  }

  public stop(): void {
    this.state = 'paused';
    if (this.loopIntervalId !== null) {
      clearInterval(this.loopIntervalId);
      this.loopIntervalId = null;
    }
    this.sendRenderState();
  }

  public setGameSpeed(multiplier: number): void {
    this.speedMultiplier = clamp(multiplier, 0.1, 10);
  }

  private runLoop(): void {
    if (this.state !== 'running') return;

    const now = performance.now();
    this.accumulator += Math.min(now - this.lastTickTime, MAX_FRAME_MS) * this.speedMultiplier;
    this.lastTickTime = now;

    let ticks = 0;
    while (this.accumulator >= this.tickMs && ticks < MAX_TICKS_PER_LOOP) {
      if (this.lockstep && !this.lockstep.canAdvance()) {
        this.handleStall(now);
        break;
      }
      this.clearStall();
      this.step();
      this.accumulator -= this.tickMs;
      ticks++;
    }

    // Drop time the machine cannot make up instead of falling further behind
    this.accumulator = Math.min(this.accumulator, this.tickMs * MAX_TICKS_PER_LOOP);

    if (ticks > 0) {
      this.sendRenderState();
      this.sendEvents();
    }
  }

  /**
   * Advance the simulation by exactly one tick.
   */
  public step(): void {
    const commands = this.lockstep?.advance();
    this.currentTick++;
    this.world.setCurrentTick(this.currentTick);
    for (const command of commands ?? []) this.processCommand(command);

    const tickStart = this.performanceCollectionEnabled ? performance.now() : 0;
    this.world.update(this.tickMs);
    if (this.performanceCollectionEnabled) this.lastTickDuration = performance.now() - tickStart;

    if (this.fastBuilders.size > 0) this.rushProduction();
    this.updateSupply();
    if (this.lockstep && this.currentTick % CHECKSUM_INTERVAL_TICKS === 0) {
      this.lockstep.recordChecksum(this.computeChecksum().value);
      this.reportDesync(this.lockstep.verifyPendingChecksums());
    }
  }

  // ============================================================================
  // COMMANDS
  // ============================================================================

  /** Accept a command from the local player. */
  public issueCommand(command: GameCommand): void {
    if (this.lockstep) {
      this.lockstep.queueCommand(command);
      return;
    }
    command.tick = this.currentTick;
    this.processCommand(command);
  }

  // ============================================================================
  // MULTIPLAYER
  // ============================================================================

  public receiveTurn(packet: TurnPacket): void {
    if (!this.lockstep) return;
    this.reportDesync(this.lockstep.receive(packet));
    // Resume at once rather than waiting for the next loop
    if (this.stalledSince !== null && this.lockstep.canAdvance()) this.runLoop();
  }

  public resendTurns(fromTick: number): void {
    for (const packet of this.lockstep?.getTurnsFrom(fromTick) ?? []) {
      this.post({ type: 'turn', packet });
    }
  }

  public setInputDelay(ticks: number): void {
    this.lockstep?.setInputDelay(ticks);
  }

  /**
   * Continue without a player who left. The host picks the tick and announces
   * it; other clients apply the tick they are given.
   */
  public removePlayer(playerId: string, atTick?: number): void {
    if (!this.lockstep) return;
    const departureTick = atTick ?? this.lockstep.getDepartureTick(playerId);
    if (departureTick === null) return;
    if (atTick === undefined) this.post({ type: 'playerLeft', playerId, atTick: departureTick });
    this.lockstep.removePlayer(playerId, departureTick);
  }

  /** Tell a new host everything that arrived here before the last one left. */
  public shareKnownTurns(): void {
    if (!this.lockstep) return;
    this.post({
      type: 'knownTurns',
      packets: this.lockstep.getKnownTurns(),
      departures: this.lockstep.getDepartures(),
    });
  }

  public learnTurns(packets: TurnPacket[], departures: Departure[]): void {
    for (const packet of packets) this.receiveTurn(packet);
    for (const { playerId, atTick } of departures) this.lockstep?.removePlayer(playerId, atTick);
  }

  /**
   * Bring everybody to the same state after a change of the host, and go on without those
   * who are gone. Only the new host does this, who knows what all of the others know by now.
   */
  public finishHandover(gone: string[]): void {
    if (!this.lockstep) return;
    for (const packet of this.lockstep.getKnownTurns()) this.post({ type: 'turn', packet });
    for (const departure of this.lockstep.getDepartures()) {
      this.post({ type: 'playerLeft', ...departure });
    }
    for (const playerId of gone) this.removePlayer(playerId);
  }

  private handleStall(now: number): void {
    this.accumulator = Math.min(this.accumulator, this.tickMs * MAX_STALLED_BACKLOG_TICKS);
    this.stalledSince ??= now;
    if (now - this.stalledSince < STALL_NOTICE_MS) return;

    if (!this.hasReportedStall) {
      this.hasReportedStall = true;
      this.post({ type: 'waitingFor', playerIds: this.lockstep!.getWaitingFor() });
    }
    if (now - this.lastTurnRequest >= TURN_REQUEST_INTERVAL_MS) {
      this.lastTurnRequest = now;
      this.post({ type: 'requestTurns', fromTick: this.currentTick + 1 });
    }
  }

  private clearStall(): void {
    if (this.stalledSince === null) return;
    this.stalledSince = null;
    if (this.hasReportedStall) {
      this.hasReportedStall = false;
      this.post({ type: 'waitingFor', playerIds: [] });
    }
  }

  private reportDesync(mismatch: { tick: number; playerId: string } | null): void {
    if (!mismatch || this.hasReportedDesync) return;
    this.hasReportedDesync = true;
    this.post({ type: 'desync', tick: mismatch.tick, playerId: mismatch.playerId });
  }

  public computeChecksum(): StateChecksum {
    return computeStateChecksum(this.world, this.playerResources);
  }

  // ============================================================================
  // PLAYER RESOURCES
  // ============================================================================

  /**
   * Recount supply from what exists: living units, units in production and
   * completed supply structures.
   */
  private updateSupply(): void {
    for (const resources of this.playerResources.values()) {
      resources.supply = 0;
      resources.maxSupply = 0;
    }

    for (const entity of this.world.getEntitiesWith('Unit', 'Selectable')) {
      const unit = entity.get<Unit>('Unit')!;
      if (unit.state === 'dead') continue;
      const resources = this.getPlayerResourceState(entity.get<Selectable>('Selectable')!.playerId);
      resources.supply += UNIT_DEFINITIONS[unit.unitId]?.supplyCost ?? 0;
    }

    for (const entity of this.world.getEntitiesWith('Building', 'Selectable')) {
      const building = entity.get<Building>('Building')!;
      if (building.state === 'destroyed') continue;
      const resources = this.getPlayerResourceState(entity.get<Selectable>('Selectable')!.playerId);
      if (building.isOperational()) resources.maxSupply += building.supplyProvided;
      for (const item of building.productionQueue) {
        if (item.supplyAllocated) resources.supply += item.supplyCost;
      }
    }

    for (const resources of this.playerResources.values()) {
      resources.maxSupply = Math.min(resources.maxSupply, MAX_SUPPLY);
    }
  }

  // ============================================================================
  // RENDER STATE
  // ============================================================================

  /** Publish the current state without advancing, for changes made while paused. */
  public forceRenderStateUpdate(): void {
    this.updateSupply();
    this.visionSystem.recompute();
    this.sendRenderState();
    this.sendEvents();
  }

  /** From now on, whoever is at the screen only watches. Has no effect on the match. */
  public startSpectating(): void {
    this.isSpectating = true;
    this.forceRenderStateUpdate();
  }

  /** Those who watch see everything. Nobody explores the map for them. */
  private hasFog(): boolean {
    const isWatching = this.isSpectating || !this.playerTeams.has(this.config.playerId);
    return this.config.fogOfWar && !isWatching;
  }

  private isHiddenByFog(ownerId: string, x: number, y: number): boolean {
    if (!this.hasFog() || this.isFriendly(ownerId)) return false;
    return !this.visionSystem.isVisible(x, y);
  }

  /** Whether the local player sees everything about a player's units. */
  private isFriendly(ownerId: string): boolean {
    const viewer = this.config.playerId;
    if (ownerId === viewer || this.isSpectating || !this.playerTeams.has(viewer)) return true;
    const team = this.getPlayerTeam(viewer);
    return team !== 0 && team === this.getPlayerTeam(ownerId);
  }

  private sendRenderState(): void {
    const fogVersion = this.visionSystem.getVersion();
    const hasNewFog = fogVersion !== this.sentFogVersion;
    const hasFog = this.hasFog();
    this.sentFogVersion = hasFog ? fogVersion : -1;

    this.post({
      type: 'renderState',
      state: {
        tick: this.currentTick,
        gameTime: this.getGameTime(),
        gameState: this.state,
        units: this.collectUnitRenderState(),
        buildings: this.collectBuildingRenderState(),
        resources: this.collectResourceRenderState(),
        projectiles: this.collectProjectileRenderState(),
        watchTowers: this.visionSystem.getWatchTowers(),
        territory: this.collectTerritory(),
        fog: !hasFog ? null : hasNewFog ? this.visionSystem.copyGrid() : undefined,
        playerResources: this.playerResources,
      },
    });
  }

  private collectTerritory(): TerritoryArea[] {
    return [...this.territorySystem.getAreas()]
      .filter(({ playerId, x, y }) => !this.isHiddenByFog(playerId, x, y))
      .map((area) => ({ ...area }));
  }

  private getTimeLeft(visitor: { expiresAt: number | null; lifespan: number }): number | undefined {
    if (visitor.expiresAt === null || visitor.lifespan <= 0) return undefined;
    return clamp((visitor.expiresAt - this.getGameTime()) / visitor.lifespan, 0, 1);
  }

  private collectUnitRenderState(): UnitRenderState[] {
    const states: UnitRenderState[] = [];
    const viewer = this.config.playerId;

    for (const entity of this.world.getEntitiesWith('Transform', 'Unit', 'Health', 'Selectable')) {
      const transform = entity.get<Transform>('Transform')!;
      const unit = entity.get<Unit>('Unit')!;
      const health = entity.get<Health>('Health')!;
      const selectable = entity.get<Selectable>('Selectable')!;
      const { playerId } = selectable;

      if (unit.state === 'loaded') continue;
      if (this.isHiddenByFog(playerId, transform.x, transform.y)) continue;
      if (!this.isFriendly(playerId) && !unit.isVisibleTo(viewer)) continue;

      states.push({
        id: entity.id,
        x: transform.x,
        y: transform.y,
        z: transform.z,
        rotation: transform.rotation,
        prevX: transform.prevX,
        prevY: transform.prevY,
        prevZ: transform.prevZ,
        prevRotation: transform.prevRotation,
        unitId: unit.unitId,
        playerId,
        state: unit.state,
        currentMode: unit.currentMode,
        isFlying: unit.isFlying,
        isSubmerged: unit.isSubmerged,
        isCloaked: unit.isCloaked,
        isDisabled: unit.isDisabled(),
        isStimmed: unit.hasBuff('stim'),
        health: health.current,
        maxHealth: health.max,
        shield: health.shield,
        maxShield: health.maxShield,
        isMining: unit.isMining,
        isRepairing: unit.isRepairing,
        carryingMinerals: unit.carryingMinerals,
        carryingPlasma: unit.carryingPlasma,
        gatherTargetId: unit.gatherTargetId,
        attackRange: unit.attackRange,
        selectionRadius: selectable.selectionRadius,
        buffs: unit.activeBuffs.size > 0 ? [...unit.activeBuffs.keys()] : undefined,
        healTargetId: unit.healTargetId !== null && unit.isHealing ? unit.healTargetId : undefined,
        pilot: unit.pilot
          ? {
              sequence: unit.pilot.sequence,
              facing: unit.pilot.facing,
              focus: unit.skill?.focus ?? 0,
              parries: unit.skill?.parries ?? 0,
              kills: unit.skill?.kills ?? 0,
              charge: this.support.get(playerId),
              isBlocking: unit.skill !== null && unit.skill.blockSince !== null,
              isDodging: health.isEvading,
            }
          : undefined,
        repairTargetId: unit.isRepairing ? (unit.repairTargetId ?? undefined) : undefined,
        passengerCount: this.countPassengers(unit.loadedUnits, playerId),
        timeLeft: this.getTimeLeft(unit),
        details: this.selectedEntityIds.has(entity.id)
          ? {
              armor: health.getArmor(),
              attackDamage: unit.attackDamage,
              attackSpeed: unit.getEffectiveAttackSpeed(),
              speed: unit.getEffectiveSpeedForDomain(),
              targetX: unit.targetX,
              targetY: unit.targetY,
              commandQueue: unit.commandQueue.map((order: QueuedCommand) => ({
                type: order.type,
                targetX: order.targetX,
                targetY: order.targetY,
                targetEntityId: order.targetEntityId,
              })),
              transformProgress: unit.transformProgress,
              autocastRepair: unit.autocastRepair,
              passengers: this.getPassengerTypes(unit.loadedUnits),
              energy: this.collectEnergy(entity, unit.unitId, playerId),
            }
          : undefined,
      });
    }

    return states;
  }

  private countPassengers(entityIds: readonly number[], playerId: string): number | undefined {
    return entityIds.length > 0 && this.isFriendly(playerId) ? entityIds.length : undefined;
  }

  private getPassengerTypes(unitIds: number[]): string[] {
    return unitIds.flatMap((id) => this.world.getEntity(id)?.get<Unit>('Unit')?.unitId ?? []);
  }

  private collectEnergy(
    entity: Entity,
    typeId: string,
    playerId: string
  ): EnergyRenderState | null {
    const ability = entity.get<Ability>('Ability');
    if (!ability) return null;
    return {
      current: ability.energy,
      max: ability.maxEnergy,
      abilities: ability.getAbilityList().map(({ definition, currentCooldown }) => {
        const research = getRequiredResearch(definition, typeId);
        return {
          id: definition.id,
          cooldown: currentCooldown,
          isUnlocked:
            !research ||
            !this.config.lockedAbilities ||
            this.statePort.hasResearch(playerId, research),
        };
      }),
    };
  }

  private collectBuildingRenderState(): BuildingRenderState[] {
    const states: BuildingRenderState[] = [];

    for (const entity of this.world.getEntitiesWith(
      'Transform',
      'Building',
      'Health',
      'Selectable'
    )) {
      const transform = entity.get<Transform>('Transform')!;
      const building = entity.get<Building>('Building')!;
      const health = entity.get<Health>('Health')!;
      const selectable = entity.get<Selectable>('Selectable')!;
      const wall = entity.get<Wall>('Wall');
      const { playerId } = selectable;
      if (this.isHiddenByFog(playerId, transform.x, transform.y)) continue;

      // Of their own buildings, players always see what is being made
      const hasDetails =
        this.selectedEntityIds.has(entity.id) ||
        (building.productionQueue.length > 0 && this.isFriendly(playerId));
      const state: BuildingRenderState = {
        id: entity.id,
        x: transform.x,
        y: transform.y,
        z: transform.z,
        rotation: transform.rotation,
        buildingId: building.buildingId,
        playerId,
        state: building.state,
        buildProgress: building.buildProgress,
        health: health.current,
        maxHealth: health.max,
        shield: health.shield,
        maxShield: health.maxShield,
        isFlying: building.isFlying,
        liftProgress: building.liftProgress,
        currentAddon: building.currentAddon,
        isLowered: building.isLowered,
        isProducing: building.productionQueue.length > 0,
        attackRange: building.attackRange,
        selectionRadius: selectable.selectionRadius,
        isBoosted: this.getGameTime() < building.boostedUntil || undefined,
        hasBonusSupply: building.hasBonusSupply || undefined,
        passengerCount: this.countPassengers(building.garrisonedUnits, playerId),
        timeLeft: this.getTimeLeft(building),
        wall: wall && {
          isGate: wall.isGate,
          gateState: wall.gateState,
          gateOpenProgress: wall.gateOpenProgress,
          appliedUpgrade: wall.appliedUpgrade,
          upgradeInProgress: wall.upgradeInProgress,
          upgradeProgress: wall.upgradeProgress,
        },
        details: hasDetails
          ? {
              armor: health.getArmor(),
              attackDamage: building.attackDamage,
              attackSpeed: building.attackSpeed,
              rallyX: building.rallyX,
              rallyY: building.rallyY,
              productionQueue: building.productionQueue.map((item) => ({ ...item })),
              supplyProvided: building.supplyProvided,
              passengers: this.getPassengerTypes(building.garrisonedUnits),
              energy: this.collectEnergy(entity, building.buildingId, playerId),
            }
          : undefined,
      };
      states.push(state);
      if (!this.isFriendly(playerId)) this.rememberedBuildings.set(entity.id, state);
    }

    this.addRememberedBuildings(states);
    return states;
  }

  /**
   * Enemy buildings stay on screen as they were last seen, until the player
   * looks at the spot again and finds out what became of them.
   */
  private addRememberedBuildings(states: BuildingRenderState[]): void {
    const shown = new Set(states.map(({ id }) => id));
    for (const [id, remembered] of this.rememberedBuildings) {
      if (shown.has(id)) continue;
      if (this.isHiddenByFog(remembered.playerId, remembered.x, remembered.y)) {
        states.push({ ...remembered, details: undefined });
      } else {
        this.rememberedBuildings.delete(id);
      }
    }
  }

  private collectResourceRenderState(): ResourceRenderState[] {
    return this.world.getEntitiesWith('Transform', 'Resource').map((entity) => {
      const { x, y, z } = entity.get<Transform>('Transform')!;
      const resource = entity.get<Resource>('Resource')!;
      return {
        id: entity.id,
        x,
        y,
        z,
        resourceType: resource.resourceType,
        amount: resource.amount,
        maxAmount: resource.maxAmount,
        gathererCount: resource.getCurrentGatherers(),
        hasExtractor: resource.hasExtractor(),
      };
    });
  }

  private collectProjectileRenderState(): ProjectileRenderState[] {
    const states: ProjectileRenderState[] = [];
    for (const entity of this.world.getEntitiesWith('Transform', 'Projectile')) {
      const transform = entity.get<Transform>('Transform')!;
      const projectile = entity.get<Projectile>('Projectile')!;
      if (projectile.hasImpacted) continue;
      if (this.isHiddenByFog(projectile.sourcePlayerId, transform.x, transform.y)) continue;
      states.push({
        id: entity.id,
        x: transform.x,
        y: transform.y,
        z: transform.z,
        prevX: transform.prevX,
        prevY: transform.prevY,
        prevZ: transform.prevZ,
        projectileType: projectile.projectileId,
        faction: projectile.sourceFaction ?? 'dominion',
      });
    }
    return states;
  }

  private sendEvents(): void {
    if (this.pendingEvents.length === 0) return;
    this.post({ type: 'events', events: this.pendingEvents });
    this.pendingEvents = [];
  }

  /** Selected entities are published with extra details for the UI. */
  public setSelection(entityIds: number[]): void {
    this.selectedEntityIds = new Set(entityIds);
    // Show the details at once when no tick is about to publish them
    if (this.state !== 'running') this.sendRenderState();
  }

  // ============================================================================
  // PERFORMANCE COLLECTION
  // ============================================================================

  /**
   * Enable or disable performance metrics collection.
   * When enabled, starts a 10Hz interval to send metrics to main thread.
   * When disabled, all timing overhead is eliminated.
   */
  public setPerformanceCollection(enabled: boolean): void {
    if (this.performanceCollectionEnabled === enabled) return;

    this.performanceCollectionEnabled = enabled;
    PerformanceMonitor.setCollecting(enabled);

    if (enabled) {
      // Start 10Hz metrics reporting (100ms interval)
      this.perfMetricsInterval = setInterval(() => this.sendPerformanceMetrics(), 100);
    } else {
      // Stop metrics reporting
      if (this.perfMetricsInterval !== null) {
        clearInterval(this.perfMetricsInterval);
        this.perfMetricsInterval = null;
      }
      // Clear cached data
      this.lastTickDuration = 0;
    }
  }

  /**
   * Collect and send performance metrics to main thread.
   * Called at 10Hz when collection is enabled.
   */
  private sendPerformanceMetrics(): void {
    if (!this.performanceCollectionEnabled) return;

    // Get system timings from PerformanceMonitor
    const systemTimings = PerformanceMonitor.getSystemTimings();
    const timingTuples: Array<[string, number]> = systemTimings.map((t) => [t.name, t.duration]);

    // Get entity counts (O(1) - just reading lengths)
    const units = this.world.getEntitiesWith('Unit').length;
    const buildings = this.world.getEntitiesWith('Building').length;
    const resources = this.world.getEntitiesWith('Resource').length;
    const projectiles = this.world.getEntitiesWith('Projectile').length;

    const metrics: WorkerPerformanceMetrics = {
      tickTime: this.lastTickDuration,
      systemTimings: timingTuples,
      entityCounts: [units, buildings, resources, projectiles],
    };

    this.post({ type: 'performanceMetrics', metrics } satisfies WorkerToMainMessage);
  }

  // ============================================================================
  // ENTITY SPAWNING
  // ============================================================================

  public spawnInitialEntities(mapData: SpawnMapData): void {
    if (this.hasSpawnedEntities) return;
    this.hasSpawnedEntities = true;
    this.baseLocations = mapData.baseLocations;

    for (const { type, x, y, amount } of mapData.resources) {
      this.world
        .createEntity()
        .add(new Transform(x, y, this.getTerrainHeightAt(x, y)))
        .add(
          new Resource(
            type === 'mineral' ? 'minerals' : 'plasma',
            amount ?? (type === 'mineral' ? 1500 : 2500)
          )
        );
    }

    const slots = mapData.playerSlots.filter((slot) => slot.type !== 'empty');
    // Register everyone first so team lookups work while bases spawn
    for (const slot of slots) this.playerTeams.set(slot.id, slot.team ?? 0);

    const freeSpawns = [...mapData.spawns];
    for (const slot of slots) {
      const slotNumber = parseInt(slot.id.replace('player', ''), 10);
      const preferred = freeSpawns.findIndex((spawn) => spawn.playerSlot === slotNumber);
      const [spawn] = freeSpawns.splice(Math.max(preferred, 0), 1);
      if (!spawn) {
        console.warn(`[WorkerGame] No spawn point left for ${slot.id}`);
        this.playerTeams.delete(slot.id);
        continue;
      }

      this.playerResources.set(slot.id, {
        ...mapData.startingResources,
        supply: 0,
        maxSupply: 0,
      });
      this.spawnBase(slot.id, slot.faction, spawn.x, spawn.y);
      if (slot.type === 'ai') this.registerAI(slot);
    }

    this.territorySystem.finishGrowth();
    this.visionSystem.initializeMap(mapData.watchTowers);
    this.visionSystem.recompute();
    this.eventBus.emit('game:entitiesSpawned', { mapName: mapData.name });
    this.updateSupply();
    this.sendRenderState();
  }

  private registerAI(slot: Pick<PlayerSlotInfo, 'id' | 'faction' | 'aiDifficulty'>): void {
    this.world
      .getSystem(EnhancedAISystem)
      ?.registerAI(
        slot.id,
        slot.faction,
        slot.aiDifficulty ?? 'medium',
        'balanced',
        this.getPlayerTeam(slot.id)
      );
  }

  private spawnBase(playerId: string, faction: string, x: number, y: number): void {
    const { roles } = getFaction(faction);
    this.eventBus.emit('building:spawn', {
      buildingType: roles.base,
      x,
      y,
      playerId,
      completed: true,
    });

    for (const { dx, dy } of STARTING_WORKER_OFFSETS) {
      this.eventBus.emit('unit:spawn', {
        unitType: roles.worker,
        x: x + dx,
        y: y + dy,
        playerId,
        autoGather: true,
      });
    }

    const base = this.world
      .getEntitiesWith('Building', 'Selectable', 'Transform')
      .find((entity) => entity.get<Selectable>('Selectable')!.playerId === playerId)!;
    setDefaultRally(this.world, base.get<Building>('Building')!, base.get<Transform>('Transform')!);
  }

  // ============================================================================
  // SANDBOX AND CONSOLE
  // ============================================================================

  public spawnUnit(unitType: string, x: number, y: number, playerId: string): void {
    if (this.lockstep) return;
    const definition = UNIT_DEFINITIONS[unitType];
    if (!definition) return;

    // Put it on the closest ground, or water, it can stand on
    const domain = definition.isFlying ? 'air' : (definition.movementDomain ?? 'ground');
    const spot =
      domain === 'air' ? { x, y } : RecastNavigation.getInstance().findNearestPoint(x, y, domain);
    if (!spot) {
      this.eventBus.emit('ui:error', { message: `${definition.name} cannot be placed here` });
      return;
    }
    this.eventBus.emit('unit:spawn', { unitType, x: spot.x, y: spot.y, playerId });
    this.forceRenderStateUpdate();
  }

  public destroyEntity(entityId: number): void {
    if (this.lockstep) return;
    this.eventBus.emit('entity:destroy', { entityId });
    this.forceRenderStateUpdate();
  }

  /** Apply a console action. Ignored in multiplayer, where it would desync. */
  public applyDebugAction(action: DebugAction): void {
    if (this.lockstep) return;

    switch (action.kind) {
      case 'addResources':
        this.statePort.addResources(action.minerals, action.plasma, action.playerId);
        break;
      case 'setResources':
        this.statePort.setResources(action.minerals, action.plasma, action.playerId);
        break;
      case 'spawnBuilding':
        this.eventBus.emit('building:spawn', { ...action, completed: true });
        break;
      case 'kill':
        for (const entityId of action.entityIds) this.damageEntity(entityId, Infinity);
        break;
      case 'damage':
        this.damageEntity(action.entityId, action.amount);
        break;
      case 'heal': {
        const health = this.world.getEntity(action.entityId)?.get<Health>('Health');
        if (health) {
          health.current = Math.min(health.max, health.current + (action.amount ?? health.max));
        }
        break;
      }
      case 'teleport': {
        const transform = this.world.getEntity(action.entityId)?.get<Transform>('Transform');
        transform?.setPosition(action.x, action.y);
        transform?.syncPrevious();
        break;
      }
      case 'completeResearch':
        for (const { id, name } of Object.values(RESEARCH_DEFINITIONS)) {
          if (this.statePort.hasResearch(action.playerId, id)) continue;
          this.eventBus.emit('research:complete', {
            upgradeId: id,
            researchName: name,
            playerId: action.playerId,
          });
        }
        break;
      case 'setGodMode':
        if (action.enabled) this.invinciblePlayers.add(action.playerId);
        else this.invinciblePlayers.delete(action.playerId);
        this.applyInvincibility(action.playerId, action.enabled);
        break;
      case 'setFastBuild':
        setMembership(this.fastBuilders, action.playerId, action.enabled);
        break;
      case 'setFreeBuild':
        setMembership(this.freeBuilders, action.playerId, action.enabled);
        break;
      case 'setAIEnabled':
        this.world.getSystem(EnhancedAISystem)?.setEnabled(action.enabled);
        break;
      case 'setFogOfWar':
        this.config.fogOfWar = action.enabled;
        break;
      case 'defeatPlayer':
        this.eventBus.emit('player:surrender', { playerId: action.playerId });
        break;
    }
    this.forceRenderStateUpdate();
  }

  /** Bring everything under construction to its last moment, so it finishes as usual. */
  private rushProduction(): void {
    for (const entity of this.world.getEntitiesWith('Building', 'Selectable')) {
      if (!this.fastBuilders.has(entity.get<Selectable>('Selectable')!.playerId)) continue;
      const building = entity.get<Building>('Building')!;
      if (building.state === 'constructing') {
        building.buildProgress = Math.max(building.buildProgress, ALMOST_DONE);
      }
      const [item] = building.productionQueue;
      if (item) item.progress = Math.max(item.progress, ALMOST_DONE);
    }
  }

  private damageEntity(entityId: number, amount: number): void {
    const health = this.world.getEntity(entityId)?.get<Health>('Health');
    if (health && !health.isInvincible) health.current = Math.max(0, health.current - amount);
  }

  private applyInvincibility(playerId: string, isInvincible: boolean): void {
    for (const entity of this.world.getEntitiesWith('Health', 'Selectable')) {
      if (entity.get<Selectable>('Selectable')!.playerId !== playerId) continue;
      entity.get<Health>('Health')!.isInvincible = isInvincible;
    }
  }
}

function setMembership<T>(set: Set<T>, item: T, isMember: boolean): void {
  if (isMember) set.add(item);
  else set.delete(item);
}
