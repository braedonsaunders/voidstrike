/**
 * Movement System - RTS-Style Clumping & Formations
 *
 * Moves units along navmesh paths, with steering forces for local spacing.
 * Implements RTS-style "magic box" detection for clump vs formation behavior:
 * - Target OUTSIDE selection bounding box → units converge to same point (clump)
 * - Target INSIDE bounding box → units preserve relative spacing (formation nudge)
 *
 * Also supports explicit formation commands using data-driven formations.
 *
 * This system is a thin wrapper around the modular movement subsystems:
 * - FlockingBehavior: Boids-style steering (separation, cohesion, alignment)
 * - PathfindingMovement: Path requests and terrain-constrained movement
 * - FormationMovement: Magic box detection and group formations
 * - MovementOrchestrator: Main coordinator that ties everything together
 */

import { System } from '../ecs/System';
import type { IGameInstance } from '../core/IGameInstance';
import { MovementOrchestrator } from './movement/MovementOrchestrator';

export class MovementSystem extends System {
  public readonly name = 'MovementSystem';
  // Priority is set by SystemRegistry based on dependencies (runs after PathfindingSystem, UnitMechanicsSystem)

  private orchestrator: MovementOrchestrator;

  constructor(game: IGameInstance) {
    super(game);
    this.orchestrator = new MovementOrchestrator(game, game.world);
    this.orchestrator.setupEventListeners();
  }

  /**
   * Called when the world is initialized/re-initialized
   */
  public init(world: import('../ecs/World').World): void {
    super.init(world);
    this.orchestrator.setWorld(world);
  }

  /**
   * Main update loop - delegates to MovementOrchestrator
   */
  public update(deltaTime: number): void {
    const entities = this.world.getEntitiesWith('Transform', 'Unit', 'Velocity');
    this.orchestrator.update(deltaTime, entities);
  }
}
