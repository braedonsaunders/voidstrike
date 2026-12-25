/**
 * GameCore - Abstract base class for game instances
 *
 * Provides shared game logic used by both:
 * - Game.ts (main thread: selection, audio, UI)
 * - WorkerGame (web worker: simulation, AI, anti-throttling)
 *
 * This eliminates code duplication and ensures terrain validation,
 * building placement, and command processing stay synchronized.
 */

import { PilotSupport } from '../pilot/support';
import { getDock, isSea, type BuildingSite } from '@/data/maps/coast';
import { TerritorySystem } from '../systems/TerritorySystem';
import { World } from '../ecs/World';
import { EventBus } from '../core/EventBus';
import { SystemRegistry, SystemDefinition } from '../core/SystemRegistry';
import { initializeDefinitions, definitionsReady } from '../definitions';
import type { IGameInstance } from './IGameInstance';
import type { System } from '../ecs/System';
import type { GameStatePort } from './GameStatePort';

// Systems with direct references
import { VisionSystem } from '../systems/VisionSystem';
import { GameStateSystem } from '../systems/GameStateSystem';
import { PathfindingSystem } from '../systems/PathfindingSystem';
import { AIMicroSystem } from '../systems/AIMicroSystem';
import { ProjectileSystem } from '../systems/ProjectileSystem';

// Components for validation
import { Transform } from '../components/Transform';
import { Building } from '../components/Building';

import { validateEntity } from '@/utils/EntityValidator';
import type { SimulationTerrain } from '@/data/maps/simulationMap';
import type { NavigationBlocker } from '@/data/maps/navmesh/generateWalkableNavmeshGeometry';
import type { MapCell } from '@/data/maps/MapTypes';
import { Selectable } from '../components/Selectable';
import { dispatchCommand, type GameCommand } from './GameCommand';

export type GameState = 'initializing' | 'running' | 'paused' | 'ended';

export type TerrainCell = MapCell;

export interface GameConfig {
  mapWidth: number;
  mapHeight: number;
  tickRate: number;
  isMultiplayer: boolean;
  playerId: string;
  aiEnabled: boolean;
  aiDifficulty: 'easy' | 'medium' | 'hard' | 'insane';
  fogOfWar: boolean;
  /** Units that somebody steers in person are stronger than the others. */
  heroes: boolean;
  /** End the match when one alliance remains. Off for sandbox modes. */
  victoryConditions: boolean;
  /** Whether abilities have to be researched. Off where nobody can research anything. */
  lockedAbilities: boolean;
}

export const DEFAULT_CONFIG: GameConfig = {
  mapWidth: 128,
  mapHeight: 128,
  tickRate: 20,
  isMultiplayer: false,
  playerId: 'player1',
  aiEnabled: true,
  aiDifficulty: 'medium',
  fogOfWar: true,
  heroes: false,
  victoryConditions: true,
  lockedAbilities: true,
};

/**
 * Abstract base class providing shared game logic.
 * Subclasses implement thread-specific behavior (main thread vs worker).
 * Implements IGameInstance interface for use with systems.
 */
export abstract class GameCore implements IGameInstance {
  // ============================================================================
  // CORE SYSTEMS (shared between main thread and worker)
  // ============================================================================

  public world: World;
  public eventBus: EventBus;
  public config: GameConfig;
  public readonly support = new PilotSupport();

  // Direct system references - initialized in constructor before initializeSystems()
  public visionSystem: VisionSystem;
  public gameStateSystem: GameStateSystem;
  public pathfindingSystem: PathfindingSystem;
  public readonly territorySystem: TerritorySystem;
  public aiMicroSystem: AIMicroSystem;

  /**
   * State port for resource/selection management.
   * Abstract because implementation differs:
   * - Game: ZustandStateAdapter for UI integration
   * - WorkerGame: Internal implementation using playerResources
   */
  public abstract statePort: GameStatePort;

  // System assigned during initializeSystems()
  protected _projectileSystem: ProjectileSystem | null = null;

  /**
   * Get the ProjectileSystem instance.
   * @throws Error if accessed before system initialization
   */
  public get projectileSystem(): ProjectileSystem {
    if (!this._projectileSystem) {
      throw new Error('[GameCore] ProjectileSystem accessed before initialization');
    }
    return this._projectileSystem;
  }

  // ============================================================================
  // PLAYER TEAM DATA
  // ============================================================================

  /** Player team assignments (0 = FFA, 1-4 = team alliance) */
  protected playerTeams: Map<string, number> = new Map();

  // ============================================================================
  // TERRAIN DATA
  // ============================================================================

  protected terrainGrid: TerrainCell[][] | null = null;
  protected navigationBlockers: NavigationBlocker[] = [];
  protected baseLocations: ReadonlyArray<{ x: number; y: number }> = [];

  // ============================================================================
  // GAME STATE
  // ============================================================================

  protected state: GameState = 'initializing';
  protected currentTick = 0;

  // ============================================================================
  // CONSTRUCTOR
  // ============================================================================

  constructor(config: Partial<GameConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };

    // Ensure definitions are loaded
    // Callers should await initializeDefinitions() before creating GameCore
    if (!definitionsReady()) {
      console.warn(
        '[GameCore] Definitions not initialized before GameCore creation. Starting async load...'
      );
      // Fire off async load, but this may cause race conditions
      initializeDefinitions();
    }

    // Initialize ECS World with map dimensions
    this.world = new World(this.config.mapWidth, this.config.mapHeight);
    this.eventBus = new EventBus();

    // Pre-create systems that need direct references
    // Cast to IGameInstance since GameCore implements the interface
    this.visionSystem = new VisionSystem(this as IGameInstance);
    this.gameStateSystem = new GameStateSystem(this as IGameInstance);
    this.territorySystem = new TerritorySystem(this as unknown as IGameInstance);
    this.pathfindingSystem = new PathfindingSystem(
      this as IGameInstance,
      this.config.mapWidth,
      this.config.mapHeight
    );
    this.aiMicroSystem = new AIMicroSystem(this as IGameInstance);
  }

  // ============================================================================
  // ABSTRACT METHODS (implemented by subclasses)
  // ============================================================================

  /**
   * Get system definitions for this game instance.
   * Main thread includes SelectionSystem + AudioSystem.
   * Worker excludes them (not available in worker context).
   */
  protected abstract getSystemDefinitions(): SystemDefinition[];

  /**
   * Start the game loop.
   */
  public abstract start(): void;

  /**
   * Stop the game.
   */
  public abstract stop(): void;

  // ============================================================================
  // SYSTEM INITIALIZATION (shared logic)
  // ============================================================================

  /**
   * Initialize systems using dependency-based ordering.
   * Subclasses can override to add thread-specific setup.
   */
  protected initializeSystems(): void {
    const registry = new SystemRegistry();
    registry.registerAll(this.getSystemDefinitions());

    // Validate dependencies at startup
    const errors = registry.validate();
    if (errors.length > 0) {
      console.error('[GameCore] System dependency errors:', errors);
      throw new Error(`Invalid system dependencies:\n${errors.join('\n')}`);
    }

    // Create systems in dependency order
    const systems = registry.createSystems(this as IGameInstance);

    // Add all systems to world and capture references
    for (const system of systems) {
      this.world.addSystem(system);
      this.onSystemCreated(system);
    }
  }

  /**
   * Hook for subclasses to capture system references.
   * Called for each system after creation.
   */
  protected onSystemCreated(system: System): void {
    if (system.name === 'ProjectileSystem') {
      this._projectileSystem = system as ProjectileSystem;
    }
  }

  // ============================================================================
  // TERRAIN METHODS (shared implementation)
  // ============================================================================

  /**
   * Get the terrain grid (read-only access for systems)
   */
  public getTerrainGrid(): TerrainCell[][] | null {
    return this.terrainGrid;
  }

  /**
   * Get terrain cell at a specific world position
   */
  public getTerrainAt(worldX: number, worldY: number): TerrainCell | null {
    if (!this.terrainGrid || this.terrainGrid.length === 0) return null;

    const gridX = Math.floor(worldX);
    const gridY = Math.floor(worldY);

    const firstRow = this.terrainGrid[0];
    if (
      !firstRow ||
      gridY < 0 ||
      gridY >= this.terrainGrid.length ||
      gridX < 0 ||
      gridX >= firstRow.length
    ) {
      return null;
    }

    return this.terrainGrid[gridY][gridX];
  }

  /**
   * Get terrain height at a specific world position.
   * Converts elevation (0-255) to world height units.
   * Returns 0 if terrain data is not available.
   */
  public getTerrainHeightAt(worldX: number, worldY: number): number {
    const cell = this.getTerrainAt(worldX, worldY);
    if (!cell) return 0;

    // Convert elevation to height using same formula as Terrain.ts
    // elevation * 0.04 gives range 0 to ~10.2 units
    return cell.elevation * 0.04;
  }

  /** Where a base belongs at each resource cluster on the map. */
  public getBaseLocations(): ReadonlyArray<{ x: number; y: number }> {
    return this.baseLocations;
  }

  /**
   * Set the terrain and static obstacles used for placement validation.
   */
  public setTerrain(map: Pick<SimulationTerrain, 'terrain' | 'blockers'>): void {
    this.terrainGrid = map.terrain;
    this.navigationBlockers = map.blockers;
  }

  // ============================================================================
  // BUILDING PLACEMENT VALIDATION (shared implementation)
  // ============================================================================

  /**
   * Check if a building position overlaps with decorations (rocks, trees)
   */
  public isPositionClearOfDecorations(
    centerX: number,
    centerY: number,
    width: number,
    height: number
  ): boolean {
    const halfW = width / 2 + 0.5;
    const halfH = height / 2 + 0.5;

    for (const blocker of this.navigationBlockers) {
      const dx = Math.abs(centerX - blocker.x);
      const dy = Math.abs(centerY - blocker.y);

      if (dx < halfW + blocker.radius && dy < halfH + blocker.radius) {
        return false;
      }
    }

    return true;
  }

  /**
   * Check if terrain is valid for building placement.
   * Returns true if all tiles are buildable ground at the same elevation, or if all are
   * open sea for what stands in it. Docks need the sea in front and the beach behind.
   */
  public isValidTerrainForBuilding(
    centerX: number,
    centerY: number,
    width: number,
    height: number,
    site: BuildingSite = 'ground'
  ): boolean {
    if (!this.terrainGrid) {
      // No terrain data - allow placement (legacy behavior)
      return true;
    }

    if (site === 'coast') {
      return getDock(this.terrainGrid, { x: centerX, y: centerY, width, height }) !== null;
    }

    const halfWidth = width / 2;
    const halfHeight = height / 2;
    let requiredElevation: number | null = null;

    const firstRow = this.terrainGrid[0];
    if (!firstRow) return false;

    for (let dy = -Math.floor(halfHeight); dy < Math.ceil(halfHeight); dy++) {
      for (let dx = -Math.floor(halfWidth); dx < Math.ceil(halfWidth); dx++) {
        const tileX = Math.floor(centerX + dx);
        const tileY = Math.floor(centerY + dy);

        if (
          tileY < 0 ||
          tileY >= this.terrainGrid.length ||
          tileX < 0 ||
          tileX >= firstRow.length
        ) {
          return false;
        }

        const cell = this.terrainGrid[tileY][tileX];

        if (site === 'sea') {
          if (!isSea(this.terrainGrid, tileX, tileY)) return false;
          continue;
        }
        if (cell.terrain !== 'ground' && cell.terrain !== 'platform') {
          return false;
        }

        if (requiredElevation === null) {
          requiredElevation = cell.elevation;
        } else if (cell.elevation !== requiredElevation) {
          return false;
        }
      }
    }

    return true;
  }

  /**
   * Check if a building can be placed at the given position.
   * Performs all validation: terrain, buildings, resources, units, and decorations.
   */
  public isValidBuildingPlacement(
    centerX: number,
    centerY: number,
    width: number,
    height: number,
    excludeEntityId?: number,
    skipUnitCheck: boolean = false,
    site: BuildingSite = 'ground'
  ): boolean {
    const halfW = width / 2;
    const halfH = height / 2;

    // Check map bounds
    if (
      centerX - halfW < 0 ||
      centerY - halfH < 0 ||
      centerX + halfW > this.config.mapWidth ||
      centerY + halfH > this.config.mapHeight
    ) {
      return false;
    }

    // Check terrain validity
    if (!this.isValidTerrainForBuilding(centerX, centerY, width, height, site)) {
      return false;
    }

    // Check for overlapping buildings using spatial grid
    const queryPadding = 10;
    const nearbyBuildingIds = this.world.buildingGrid.queryRect(
      centerX - halfW - queryPadding,
      centerY - halfH - queryPadding,
      centerX + halfW + queryPadding,
      centerY + halfH + queryPadding
    );

    for (const buildingId of nearbyBuildingIds) {
      const entity = this.world.getEntity(buildingId);
      if (
        !validateEntity(
          entity,
          buildingId,
          'GameCore.isValidBuildingPlacement:building',
          this.currentTick
        )
      )
        continue;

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
      const dx = Math.abs(centerX - transform.x);
      const dy = Math.abs(centerY - transform.y);

      if (dx < halfW + existingHalfW && dy < halfH + existingHalfH) {
        return false;
      }
    }

    // Check for overlapping resources
    const resources = this.world.getEntitiesWith('Resource', 'Transform');
    for (const entity of resources) {
      const transform = entity.get<Transform>('Transform');
      if (!transform) continue;

      const dx = Math.abs(centerX - transform.x);
      const dy = Math.abs(centerY - transform.y);

      if (dx < halfW + 1.5 && dy < halfH + 1.5) {
        return false;
      }
    }

    // Check for overlapping units
    if (!skipUnitCheck) {
      const nearbyUnitIds = this.world.unitGrid.queryRect(
        centerX - halfW - 2,
        centerY - halfH - 2,
        centerX + halfW + 2,
        centerY + halfH + 2
      );

      for (const unitId of nearbyUnitIds) {
        if (excludeEntityId !== undefined && unitId === excludeEntityId) {
          continue;
        }

        const entity = this.world.getEntity(unitId);
        if (
          !validateEntity(
            entity,
            unitId,
            'GameCore.isValidBuildingPlacement:unit',
            this.currentTick
          )
        )
          continue;

        const transform = entity.get<Transform>('Transform');
        if (!transform) continue;

        const dx = Math.abs(centerX - transform.x);
        const dy = Math.abs(centerY - transform.y);

        if (dx < halfW + 0.5 && dy < halfH + 0.5) {
          return false;
        }
      }
    }

    // Check for overlapping decorations
    if (!this.isPositionClearOfDecorations(centerX, centerY, width, height)) {
      return false;
    }

    return true;
  }

  // ============================================================================
  // GAME STATE METHODS (shared implementation)
  // ============================================================================

  public getState(): GameState {
    return this.state;
  }

  public getCurrentTick(): number {
    return this.currentTick;
  }

  public getGameTime(): number {
    return this.currentTick / this.config.tickRate;
  }

  /**
   * Check if the game is running in multiplayer mode.
   * Used by systems like AIMicroSystem to disable certain behaviors.
   */
  public isInMultiplayerMode(): boolean {
    return this.config.isMultiplayer;
  }

  /**
   * Get the team ID for a player.
   * Returns 0 (FFA) if the player has no team assignment.
   * Used by SpawnSystem and BuildingPlacementSystem to set teamId on new entities.
   */
  public getPlayerTeam(playerId: string): number {
    return this.playerTeams.get(playerId) ?? 0;
  }

  /** IDs of every player taking part in the match, in slot order. */
  public getPlayerIds(): string[] {
    return [...this.playerTeams.keys()];
  }

  /**
   * Set the team ID for a player.
   * Called during entity spawning to register team assignments.
   */
  public setPlayerTeam(playerId: string, teamId: number): void {
    this.playerTeams.set(playerId, teamId);
  }

  // ============================================================================
  // COMMAND PROCESSING (shared implementation)
  // ============================================================================

  /**
   * Execute an AI command on the current tick. AI logic runs identically on
   * every client, so its commands are never sent over the network.
   */
  public issueAICommand(command: GameCommand): void {
    command.tick = this.currentTick;
    this.processCommand(command);
  }

  /** Dispatch a command to the systems that handle it. */
  public processCommand(command: GameCommand): void {
    const { playerId } = command;
    const isOwn = (id: number | undefined): boolean =>
      id === undefined ||
      this.world.getEntity(id)?.get<Selectable>('Selectable')?.playerId === playerId;

    // Players may only give orders to what they own
    if (![command.buildingId, command.transportId, command.bunkerId].every(isOwn)) return;
    const entityIds = command.entityIds.filter(isOwn);
    if (entityIds.length === 0 && command.entityIds.length > 0) return;
    dispatchCommand(this.eventBus, { ...command, entityIds });
  }
}
