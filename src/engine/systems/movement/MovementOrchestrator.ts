/**
 * MovementOrchestrator - Coordinates all movement subsystems
 *
 * Main coordinator for RTS unit movement. Brings together:
 * - FlockingBehavior: Boids-style steering (separation, cohesion, alignment)
 * - PathfindingMovement: Path requests and terrain-constrained movement
 * - FormationMovement: Magic box detection and group formations
 *
 * Also handles:
 * - Spatial grid updates for neighbor queries
 * - Attack-move and patrol commands
 * - Idle unit repulsion
 * - Entity caching for performance
 */

import type { Entity } from '../../ecs/Entity';
import { Transform } from '../../components/Transform';
import { Health } from '../../components/Health';
import { Unit } from '../../components/Unit';
import { Velocity } from '../../components/Velocity';
import { Selectable } from '../../components/Selectable';
import type { IGameInstance } from '../../core/IGameInstance';
import { World } from '../../ecs/World';
import { PooledVector2 } from '@/utils/VectorPool';
import { getRecastNavigation, type RecastNavigation } from '../../pathfinding/RecastNavigation';
import { debugPerformance, debugResources } from '@/utils/debugLogger';
import {
  deterministicAtan2,
  deterministicCos,
  deterministicMagnitude,
  deterministicNormalizeWithMagnitude,
  deterministicSin,
} from '@/utils/DeterministicMath';
import { stateToEnum } from '../../core/SpatialGrid';
import { collisionConfig } from '@/data/collisionConfig';
import { getCombatRadius } from '@/data/unitDimensions';
import {
  TRULY_IDLE_THRESHOLD_TICKS,
  TRULY_IDLE_PROCESS_INTERVAL,
  UNIT_TURN_RATE,
  ATTACK_STANDOFF_MULTIPLIER,
} from '@/data/movement.config';

/**
 * Velocity deadzone - velocities below this magnitude are zeroed.
 * Prevents residual forces (separation nudges, smoothing artifacts) from
 * producing micro-movements that trigger walk animation on stationary units.
 */
const VELOCITY_DEADZONE = 0.05;

/** How far an attack target may move before its attackers find a new path. */
const ATTACK_REPATH_DISTANCE = 2;
/** Distance at which a unit counts as landed on the other side of a shore */
const LANDING_THRESHOLD = 0.3;
/** What a unit can do without being let go by whoever steers it. */
const PILOT_ACTIONS: ReadonlySet<GameCommandType> = new Set([
  'ABILITY',
  'TRANSFORM',
  'CLOAK',
  'UNLOAD',
  'SET_AUTOCAST',
]);
/** How many times faster than usual units accelerate during a speed boost */
const BOOST_THRUST = 3;
/** Whoever drives into something and gets less far than this looks for a way past it. */
const STUCK = 0.55;
/** Which ways they try, in radians to the left, and what it does to their speed and hull. */
const GLANCES = [0.5, -0.5, 1, -1, 1.45, -1.45];
/** They stay with the side they are already turning to, or they would go back and forth. */
const SAME_SIDE = 0.35;
/** Of all that move on the ground, in meters. */
const LARGEST_HULL = 2.4;
const GLANCE_KEEPS = 0.94;
const GLANCE_TURN = 0.22;
import { isEnemy } from '../../combat/TargetAcquisition';
import { validateEntityAlive } from '@/utils/EntityValidator';

import {
  FIRING_SECONDS,
  FIRING_SPEED,
  getHandling,
  getRamForce,
  getSteering,
  HERO,
  RAM,
} from '@/data/piloting';
import type { GameCommand, GameCommandType } from '../../core/GameCommand';
import {
  BLOCK_DAMAGE,
  BLOCK_SPEED,
  createSkill,
  dash,
  EVADE_SECONDS,
  fadeFocus,
  getDodge,
  getDodgeDirection,
  isMelee,
  noteParry,
  PARRY_SECONDS,
} from '../../pilot/skill';
import { keepOffResources } from '../../pilot/aim';
import { deflect, findContact, isLighter } from '../../pilot/hulls';
import { SUPPORT_REACH } from '../../pilot/support';
import {
  bump,
  getWay,
  normalizeAngle,
  sanitizeInput,
  steer,
  type Motion,
  type PilotInput,
} from '../../pilot/steering';
import { FlockingBehavior, FlockingEntityCache, FlockingSpatialGrid } from './FlockingBehavior';
import { PathfindingMovement } from './PathfindingMovement';
import { FormationMovement, PathRequestCallback } from './FormationMovement';
import { getGroupDestinations, type Traveler } from './groupDestinations';
import { UnitSpacing } from './UnitSpacing';

// Static temp vectors for steering behaviors
const tempSeparation: PooledVector2 = { x: 0, y: 0 };
const tempCohesion: PooledVector2 = { x: 0, y: 0 };
const tempAlignment: PooledVector2 = { x: 0, y: 0 };
const tempPhysicsPush: PooledVector2 = { x: 0, y: 0 };
const tempStuckNudge: PooledVector2 = { x: 0, y: 0 };

/**
 * MovementOrchestrator - Main coordinator for all movement systems
 */
export class MovementOrchestrator {
  // Sub-modules
  private flocking: FlockingBehavior;
  private pathfinding: PathfindingMovement;
  private formation: FormationMovement;
  private readonly spacing = new UnitSpacing();

  // Core references
  private game: IGameInstance;
  private world: World;
  private recast: RecastNavigation;

  // Movement parameters
  private arrivalThreshold = 0.8;
  private decelerationThreshold = 2.0;

  // PERF: Truly idle tracking - units that have been stationary for many ticks
  // These units get processed at much lower frequency
  private trulyIdleTicks: Map<number, number> = new Map();
  private lastIdlePosition: Map<number, { x: number; y: number }> = new Map();

  // Attack range hysteresis: track which units were in attack range last frame.
  // Prevents oscillation between in-range (zero forces) and out-of-range (full forces)
  // at the attack range boundary, which caused gradual outward drift.
  private wasInAttackRange: Set<number> = new Set();

  // PERF: Dirty flag for separation - only recalculate when neighbors changed
  private unitMovedThisTick: Set<number> = new Set();

  // PERF: Player ID to numeric index mapping for SpatialGrid
  private playerIdToIndex: Map<string, number> = new Map();
  private nextPlayerIndex: number = 1;

  // PERF: Cached entity data to avoid repeated lookups in single frame
  private frameEntityCache: Map<number, { transform: Transform; unit: Unit; velocity: Velocity }> =
    new Map();

  // Current tick for caching
  private currentTick: number = 0;

  constructor(game: IGameInstance, world: World) {
    this.game = game;
    this.world = world;
    this.recast = getRecastNavigation();

    // Initialize sub-modules
    this.flocking = new FlockingBehavior();
    this.pathfinding = new PathfindingMovement(this.recast, game);

    // Create path request callback that forwards to pathfinding module
    const pathRequestCallback: PathRequestCallback = (entityId, targetX, targetY, force) => {
      return this.pathfinding.requestPathWithCooldown(entityId, targetX, targetY, force);
    };

    this.formation = new FormationMovement(world, pathRequestCallback);
  }

  /**
   * Set world reference (needed after world re-initialization)
   */
  public setWorld(world: World): void {
    this.world = world;
    this.formation.setWorld(world);
  }

  /**
   * Setup event listeners for movement commands
   */
  public setupEventListeners(): void {
    this.game.eventBus.on('command:move', this.formation.handleMoveCommand.bind(this.formation));
    this.game.eventBus.on('command:attackMove', this.handleAttackMoveCommand.bind(this));
    this.game.eventBus.on('command:pilot', this.handlePilotCommand.bind(this));
    this.game.eventBus.on('command:received', this.releasePilot.bind(this));
    this.game.eventBus.on('command:patrol', this.handlePatrolCommand.bind(this));
    this.game.eventBus.on(
      'command:formation',
      this.formation.handleFormationCommand.bind(this.formation)
    );

    // Clean up tracking data when units die to prevent memory leaks
    this.game.eventBus.on('unit:died', (data: { entityId: number }) => {
      this.cleanupUnitTracking(data.entityId);
    });
    this.game.eventBus.on('unit:destroyed', (data: { entityId: number }) => {
      this.cleanupUnitTracking(data.entityId);
    });
  }

  /**
   * Clean up all tracking data for a unit
   */
  public cleanupUnitTracking(entityId: number): void {
    this.flocking.cleanupUnit(entityId);
    this.pathfinding.cleanupUnit(entityId);
    this.trulyIdleTicks.delete(entityId);
    this.lastIdlePosition.delete(entityId);
    this.unitMovedThisTick.delete(entityId);
    this.wasInAttackRange.delete(entityId);
    this.frameEntityCache.delete(entityId);
  }

  /**
   * Get numeric player index for SpatialGrid storage
   */
  private getPlayerIndex(playerId: string): number {
    let index = this.playerIdToIndex.get(playerId);
    if (index === undefined) {
      index = this.nextPlayerIndex++;
      this.playerIdToIndex.set(playerId, index);
    }
    return index;
  }

  // ==================== COMMAND HANDLERS ====================

  /**
   * Handle attack-move command
   */
  private handleAttackMoveCommand(data: {
    entityIds: number[];
    targetPosition: { x: number; y: number };
    queue?: boolean;
  }): void {
    const { entityIds, targetPosition, queue } = data;
    const travelers: Traveler[] = [];
    for (const id of entityIds) {
      const entity = this.world.getEntity(id);
      if (!validateEntityAlive(entity, id, 'MovementOrchestrator:handleAttackMoveCommand')) {
        continue;
      }
      const unit = entity.get<Unit>('Unit');
      const transform = entity.get<Transform>('Transform');
      if (unit && transform) travelers.push({ id, unit, transform });
    }
    const destinations = getGroupDestinations(travelers, targetPosition, this.recast);

    for (const { id: entityId, unit } of travelers) {
      const validatedTarget = destinations.get(entityId);
      if (!validatedTarget) continue;

      if (queue) {
        unit.queueCommand({
          type: 'attackmove',
          targetX: validatedTarget.x,
          targetY: validatedTarget.y,
        });
      } else {
        unit.setAttackMoveTarget(validatedTarget.x, validatedTarget.y);
        unit.path = [];
        unit.pathIndex = 0;
        this.pathfinding.requestPathWithCooldown(
          entityId,
          validatedTarget.x,
          validatedTarget.y,
          true
        );
      }
    }
  }

  /**
   * Handle patrol command
   */
  private handlePatrolCommand(data: {
    entityIds: number[];
    targetPosition: { x: number; y: number };
    queue?: boolean;
  }): void {
    const { entityIds, targetPosition, queue } = data;

    for (const entityId of entityIds) {
      const entity = this.world.getEntity(entityId);
      if (!validateEntityAlive(entity, entityId, 'MovementOrchestrator:handlePatrolCommand'))
        continue;

      const unit = entity.get<Unit>('Unit');
      const transform = entity.get<Transform>('Transform');
      if (!unit || !transform) continue;

      // Validate target for unit's movement domain (prevents boats on land, etc.)
      const validatedTarget = this.recast.findDestination(
        targetPosition.x,
        targetPosition.y,
        unit.movementDomain
      );
      if (!validatedTarget) continue;

      if (queue) {
        unit.queueCommand({
          type: 'patrol',
          targetX: validatedTarget.x,
          targetY: validatedTarget.y,
        });
      } else {
        unit.setPatrol(transform.x, transform.y, validatedTarget.x, validatedTarget.y);
        this.pathfinding.requestPathWithCooldown(
          entityId,
          validatedTarget.x,
          validatedTarget.y,
          true
        );
        // Set initial rotation to face target direction
        transform.rotation = deterministicAtan2(
          -(validatedTarget.y - transform.y),
          validatedTarget.x - transform.x
        );
      }
    }
  }

  // ==================== STEERED IN PERSON ====================

  private handlePilotCommand({ entityIds, pilot }: GameCommand): void {
    // One at a time, whatever the other side sends
    const entity = this.world.getEntity(entityIds[0]);
    const unit = entity?.get<Unit>('Unit');
    if (!unit || unit.state === 'dead') return;
    if (!pilot) {
      if (unit.pilot) this.letGo(entity!, unit);
      return;
    }
    const input = sanitizeInput(pilot);
    if (!input || unit.state === 'loaded') return;
    if (!unit.pilot) {
      if (unit.isWorker) unit.leaveConstruction();
      unit.clearRepairTarget();
      unit.clearHealTarget();
      unit.boardingTargetId = null;
      unit.gatherTargetId = null;
      if (unit.state === 'transforming') unit.clearPath();
      else unit.stop();
      unit.skill = createSkill(input.dodges, input.calls);
    }
    unit.pilot = input;
  }

  /** Any order hands the unit back, except for what a pilot does as well. */
  private releasePilot({ type, entityIds }: GameCommand): void {
    if (PILOT_ACTIONS.has(type)) return;
    for (const id of entityIds) {
      const entity = this.world.getEntity(id);
      const unit = entity?.get<Unit>('Unit');
      if (entity && unit?.pilot) this.letGo(entity, unit);
    }
  }

  private letGo(entity: Entity, unit: Unit): void {
    unit.pilot = null;
    unit.skill = null;
    unit.spin = 0;
    const health = entity.get<Health>('Health')!;
    health.damageTaken = 1;
    health.isEvading = false;
    health.evaded = 0;
    if (unit.state !== 'transforming' && unit.state !== 'loaded') unit.stop();
  }

  /** Dodges and blocks, and how much of a blow gets through. */
  private exercise(
    entityId: number,
    transform: Transform,
    unit: Unit,
    pilot: PilotInput,
    dt: number
  ): void {
    const { skill } = unit;
    const health = this.world.getEntity(entityId)?.get<Health>('Health');
    if (!skill || !health) return;
    const now = this.game.getGameTime();
    fadeFocus(skill, now, dt);

    if (pilot.dodges > skill.dodges && now >= skill.dodgeReadyAt && !unit.isDisabled()) {
      const { kind } = getHandling(unit.unitId, unit.isFlying);
      const { seconds, cooldown } = getDodge(kind);
      const ahead = kind === 'drive' ? transform.rotation : pilot.facing;
      const [x, y] = [deterministicCos(ahead), -deterministicSin(ahead)];
      // Hulls only go where they point
      const isBack = pilot.throttle < 0;
      const way =
        kind === 'drive'
          ? { x: isBack ? -x : x, y: isBack ? -y : y }
          : getDodgeDirection(pilot, x, y);
      skill.dodgeX = way.x;
      skill.dodgeY = way.y;
      skill.dodgeUntil = now + seconds;
      skill.evadeUntil = now + EVADE_SECONDS;
      skill.dodgeReadyAt = now + cooldown;
    }
    skill.dodges = pilot.dodges;
    if (pilot.calls > skill.calls) this.callSupport(entityId, unit, transform, pilot);
    skill.calls = pilot.calls;

    const isBlocking = pilot.isBlocking && isMelee(unit);
    if (!isBlocking) skill.blockSince = null;
    else skill.blockSince ??= now;
    const isParrying = skill.blockSince !== null && now - skill.blockSince < PARRY_SECONDS;
    if (health.evaded > 0) {
      if (isParrying) noteParry(skill, health.evaded, now);
      health.evaded = 0;
    }
    health.isEvading = now < skill.evadeUntil || isParrying;
    health.damageTaken =
      (this.game.config.heroes ? HERO.damageTaken : 1) * (isBlocking ? BLOCK_DAMAGE : 1);
  }

  private callSupport(
    entityId: number,
    { faction }: Unit,
    { x, y }: Transform,
    { aimX, aimY }: PilotInput
  ): void {
    const owner = this.world.getEntity(entityId)?.get<Selectable>('Selectable')?.playerId;
    if (!owner || !this.game.support.spend(owner)) return;
    const away = deterministicMagnitude(aimX - x, aimY - y);
    const share = away > SUPPORT_REACH ? SUPPORT_REACH / away : 1;
    const position = { x: x + (aimX - x) * share, y: y + (aimY - y) * share };
    this.game.eventBus.emit('pilot:support', { entityId, playerId: owner, faction, position });
  }

  /** Goes where somebody steers it, as far as the ground allows. */
  private processPilotedUnit(
    entityId: number,
    transform: Transform,
    unit: Unit,
    velocity: Velocity,
    pilot: PilotInput,
    dt: number
  ): void {
    this.exercise(entityId, transform, unit, pilot, dt);
    const { skill } = unit;
    const isBlocking = skill !== null && skill.blockSince !== null;
    const { kind } = getHandling(unit.unitId, unit.isFlying);
    const sinceShot = this.game.getGameTime() - unit.lastAttackTime;
    const isShooting = unit.lastAttackTime > 0 && sinceShot < FIRING_SECONDS;
    const isSlowed = isShooting && kind === 'walk' && !unit.canAttackWhileMoving;
    const speed =
      unit.getEffectiveSpeedForDomain() *
      this.pathfinding.getTerrainSpeedModifier(transform.x, transform.y, unit) *
      (isSlowed ? FIRING_SPEED : 1) *
      (isBlocking ? BLOCK_SPEED : 1);
    const motion = {
      velocityX: velocity.x,
      velocityY: velocity.y,
      rotation: transform.rotation,
      spin: unit.spin,
    };
    const spec = getSteering(unit.unitId, unit.isFlying, speed, unit.acceleration);
    steer(motion, pilot, spec, dt);
    if (skill && this.game.getGameTime() < skill.dodgeUntil) {
      dash(motion, kind, spec.speed, skill.dodgeX, skill.dodgeY, dt);
    }
    velocity.x = motion.velocityX;
    velocity.y = motion.velocityY;
    transform.rotation = motion.rotation;
    unit.spin = motion.spin;

    unit.path = [];
    unit.pathIndex = 0;
    unit.targetX = null;
    unit.targetY = null;
    const pace = deterministicMagnitude(velocity.x, velocity.y);
    unit.currentSpeed = pace;
    if (pace > VELOCITY_DEADZONE) {
      unit.state = 'moving';
      if (kind === 'drive') {
        this.driveOn(transform, unit, motion, dt);
        this.shove(entityId, transform, unit, motion);
        unit.spin = motion.spin;
        this.ram(entityId, transform, unit, motion, pace);
        velocity.x = motion.velocityX;
        velocity.y = motion.velocityY;
      } else {
        this.pathfinding.applyMovement(transform, unit, velocity.x * dt, velocity.y * dt);
      }
      this.unitMovedThisTick.add(entityId);
      this.trulyIdleTicks.set(entityId, 0);
    } else {
      velocity.zero();
      unit.state = isShooting ? 'attacking' : 'idle';
      transform.syncPrevious();
    }
  }

  /** Moves a hull on. What is in its way costs speed, but it glances off and does not stick. */
  private driveOn(transform: Transform, unit: Unit, motion: Motion, dt: number): void {
    const { x, y } = transform;
    const { velocityX, velocityY } = motion;
    const wanted = deterministicMagnitude(velocityX, velocityY) * dt;
    const resources = this.world
      .getEntitiesWith('Resource', 'Transform')
      .map((entity) => entity.get<Transform>('Transform')!);
    const go = (vx: number, vy: number): number => {
      transform.x = x;
      transform.y = y;
      this.pathfinding.applyMovement(transform, unit, vx * dt, vy * dt);
      if (!unit.isNaval) keepOffResources(resources, { x, y }, transform, unit.collisionRadius);
      return deterministicMagnitude(transform.x - x, transform.y - y) / wanted;
    };
    const share = go(velocityX, velocityY);
    // Rounding is not a wall
    if (share > 0.9) return;
    if (share > STUCK) {
      bump(motion, share);
      return;
    }
    let best = { share, turn: 0, score: share + 0.05 };
    for (const turn of GLANCES) {
      const [cos, sin] = [deterministicCos(turn), deterministicSin(turn)];
      const reached = go(velocityX * cos + velocityY * sin, velocityY * cos - velocityX * sin);
      const score = reached + (turn * motion.spin > 0 ? SAME_SIDE : 0);
      if (reached > share && score > best.score) best = { share: reached, turn, score };
    }
    const [cos, sin] = [deterministicCos(best.turn), deterministicSin(best.turn)];
    motion.velocityX = velocityX * cos + velocityY * sin;
    motion.velocityY = velocityY * cos - velocityX * sin;
    go(motion.velocityX, motion.velocityY);
    bump(motion, best.share * (best.turn === 0 ? 1 : GLANCE_KEEPS));
    const isBack = getWay({ ...motion, velocityX, velocityY }).along < 0;
    if (isBack || best.turn === 0) return;
    transform.rotation = normalizeAngle(transform.rotation + best.turn * GLANCE_TURN);
    motion.spin = best.turn;
  }

  /** Pushes others aside, and is stopped by those who are as heavy. */
  private shove(entityId: number, transform: Transform, unit: Unit, motion: Motion): void {
    const reach = unit.collisionRadius + LARGEST_HULL;
    const close = this.world.unitGrid.queryRadius(transform.x, transform.y, reach);
    const side = this.world.getEntity(entityId)?.get<Selectable>('Selectable');
    for (const id of [...close].sort((a, b) => a - b)) {
      const entity = this.world.getEntity(id);
      const other = entity?.get<Unit>('Unit');
      const at = entity?.get<Transform>('Transform');
      const owner = entity?.get<Selectable>('Selectable');
      if (id === entityId || !other || !at || !owner || !side) continue;
      if (other.isFlying || other.state === 'loaded' || other.state === 'dead') continue;
      // Those are run over
      const isHostile = isEnemy(side.playerId, side.teamId, owner.playerId, owner.teamId);
      if (isHostile && isLighter(other.collisionRadius, unit.collisionRadius)) continue;
      const contact = findContact(
        { x: transform.x, y: transform.y, radius: unit.collisionRadius },
        { x: at.x, y: at.y, radius: other.collisionRadius }
      );
      if (!contact) continue;
      const { awayX, awayY } = contact;
      const canGiveWay = other.canMoveInCurrentMode() && other.state !== 'transforming';
      const [own, others] = canGiveWay
        ? [contact.own, contact.other]
        : [contact.own + contact.other, 0];
      if (others > 0) this.pathfinding.applyMovement(at, other, awayX * others, awayY * others);
      if (own <= 0) continue;
      this.pathfinding.applyMovement(transform, unit, -awayX * own, -awayY * own);
      const velocity = { x: motion.velocityX, y: motion.velocityY };
      deflect(velocity, contact);
      motion.velocityX = velocity.x;
      motion.velocityY = velocity.y;
    }
  }

  /** Runs over whoever is lighter and does not get out of the way. */
  private ram(
    entityId: number,
    transform: Transform,
    unit: Unit,
    motion: Motion,
    pace: number
  ): void {
    const force = getRamForce(unit.unitId);
    const own = this.world.getEntity(entityId)?.get<Selectable>('Selectable');
    if (force === 0 || pace < RAM.slowest || !own || !unit.skill) return;
    const now = this.game.getGameTime();
    const reach = unit.collisionRadius + 0.4;
    const close = this.world.unitGrid.queryRadius(transform.x, transform.y, reach);
    // The grid keeps no order that all players share
    for (const id of [...close].sort((a, b) => a - b)) {
      const victim = this.world.getEntity(id);
      const other = victim?.get<Unit>('Unit');
      const at = victim?.get<Transform>('Transform');
      const health = victim?.get<Health>('Health');
      const owner = victim?.get<Selectable>('Selectable');
      if (!other || !at || !health || !owner || health.isDead() || other.isFlying) continue;
      if (!isEnemy(own.playerId, own.teamId, owner.playerId, owner.teamId)) continue;
      if (other.state === 'loaded' || !isLighter(other.collisionRadius, unit.collisionRadius))
        continue;
      // Those behind it have been missed already
      const ahead =
        (at.x - transform.x) * motion.velocityX + (at.y - transform.y) * motion.velocityY;
      if (ahead < 0 || now - (unit.skill.rammed.get(id) ?? -Infinity) < RAM.pauseSeconds) continue;
      unit.skill.rammed.set(id, now);
      const damage = Math.round(force * pace * (this.game.config.heroes ? HERO.damage : 1));
      health.takeDamage(damage, now, own.playerId, entityId);
      bump(motion, RAM.keeps);
      this.game.eventBus.emit('damage:dealt', {
        attackerEntityId: entityId,
        targetId: id,
        damage,
        targetPos: { x: at.x, y: at.y },
        targetIsFlying: false,
        targetUnitType: other.unitId,
        targetPlayerId: owner.playerId,
        isKillingBlow: health.isDead(),
        isRammed: true,
      });
    }
  }

  // ==================== MAIN UPDATE ====================

  /**
   * Main update loop - coordinates all movement subsystems
   */
  public update(deltaTime: number, entities: Entity[]): void {
    const updateStart = performance.now();
    const dt = deltaTime / 1000;

    // Track current tick for caching
    this.currentTick = this.game.getCurrentTick();
    this.flocking.setCurrentTick(this.currentTick);

    // Invalidate caches at start of frame
    this.unitMovedThisTick.clear();
    this.frameEntityCache.clear();

    // PERF OPTIMIZATION: Merged single pass for spatial grid update and entity caching
    this.updateSpatialGrid(entities);

    // Process each entity
    for (const entity of entities) {
      this.processEntity(entity, dt);
    }
    this.spacing.update(this.frameEntityCache, this.world.unitGrid, dt, (id, body, dx, dy) => {
      this.pathfinding.applyMovement(body.transform, body.unit, dx, dy);
      this.unitMovedThisTick.add(id);
    });

    const updateElapsed = performance.now() - updateStart;
    if (updateElapsed > 16) {
      debugPerformance.warn(
        `[MovementOrchestrator] UPDATE: ${entities.length} entities took ${updateElapsed.toFixed(1)}ms`
      );
    }
  }

  /**
   * Update spatial grid with entity positions
   */
  private updateSpatialGrid(entities: Entity[]): void {
    for (const entity of entities) {
      const transform = entity.get<Transform>('Transform');
      const unit = entity.get<Unit>('Unit');
      const velocity = entity.get<Velocity>('Velocity');
      if (!transform || !unit || !velocity) continue;

      // Cache entity data for this frame
      this.frameEntityCache.set(entity.id, { transform, unit, velocity });

      if (unit.state === 'dead' || unit.state === 'loaded') {
        this.world.unitGrid.remove(entity.id);
        continue;
      }

      const selectable = entity.get<Selectable>('Selectable');
      // Units advancing on enemies do not yield to physics push and keep seeking targets
      const hasActiveAttackCommand =
        unit.isInAssaultMode ||
        unit.state === 'attackmoving' ||
        (unit.state === 'attacking' && unit.targetEntityId !== null);

      this.world.unitGrid.updateFull(
        entity.id,
        transform.x,
        transform.y,
        unit.collisionRadius,
        unit.isFlying,
        stateToEnum(unit.state),
        selectable ? this.getPlayerIndex(selectable.playerId) : 0,
        unit.collisionRadius,
        unit.isWorker,
        unit.maxSpeed,
        hasActiveAttackCommand
      );
    }
  }

  /** Go on with what was lined up with Shift. Returns false if there is nothing left. */
  private startNextCommand(entityId: number, transform: Transform, unit: Unit): boolean {
    const [next] = unit.commandQueue;
    // Back and forth between there and where it is now
    if (next?.type === 'patrol' && unit.state !== 'patrolling') {
      unit.patrolPoints = [{ x: transform.x, y: transform.y }];
    }
    if (!unit.executeNextCommand()) return false;
    if (unit.targetX !== null && unit.targetY !== null) {
      unit.path = [];
      unit.pathIndex = 0;
      this.pathfinding.requestPathWithCooldown(entityId, unit.targetX, unit.targetY, true);
    }
    return true;
  }

  /** Keep an immobile unit where it is, turning to face what it is shooting at. */
  private holdInPlace(transform: Transform, unit: Unit, velocity: Velocity): void {
    velocity.zero();
    unit.currentSpeed = 0;
    transform.syncPrevious();
    // Orders to go somewhere mean nothing to a deployed unit
    if (
      !unit.canMoveInCurrentMode() &&
      (unit.state === 'moving' || unit.state === 'attackmoving')
    ) {
      unit.clearTarget();
    }
    if (unit.targetEntityId === null || unit.isDisabled()) return;
    const target = this.world.getEntity(unit.targetEntityId)?.get<Transform>('Transform');
    if (target) {
      transform.rotation = deterministicAtan2(-(target.y - transform.y), target.x - transform.x);
    }
  }

  /**
   * Process a single entity's movement
   */
  private processEntity(entity: Entity, dt: number): void {
    const cached = this.frameEntityCache.get(entity.id);
    if (!cached) return;

    const { transform, unit, velocity } = cached;

    // Store previous rotation for render interpolation
    transform.prevRotation = transform.rotation;

    // Handle dead units
    if (unit.state === 'dead') {
      velocity.zero();
      transform.syncPrevious();
      this.world.unitGrid.remove(entity.id);
      return;
    }

    // Passengers are carried by their container
    if (unit.state === 'loaded') {
      velocity.zero();
      return;
    }

    if (unit.state === 'transforming' || unit.isDisabled() || !unit.canMoveInCurrentMode()) {
      this.holdInPlace(transform, unit, velocity);
      // Hulls stay as they are while their gun turns
      const isHull = getHandling(unit.unitId, unit.isFlying).kind === 'drive';
      if (unit.pilot && !unit.isDisabled() && !isHull) transform.rotation = unit.pilot.facing;
      return;
    }

    if (unit.pilot) {
      this.processPilotedUnit(entity.id, transform, unit, velocity, unit.pilot, dt);
      return;
    }

    const canMove =
      unit.state === 'moving' ||
      unit.state === 'attackmoving' ||
      unit.state === 'attacking' ||
      unit.state === 'gathering' ||
      unit.state === 'patrolling' ||
      unit.state === 'building';

    if (!canMove) {
      // Orders can be lined up for units that have nothing to do yet
      if (unit.state === 'idle' && this.startNextCommand(entity.id, transform, unit)) return;
      this.processIdleUnit(entity.id, transform, unit, velocity, dt);
      return;
    }

    // Debug gathering workers
    if (unit.state === 'gathering' && this.currentTick % 100 === 0 && entity.id % 5 === 0) {
      const selectable = entity.get<Selectable>('Selectable');
      debugResources.log(
        `[MovementOrchestrator] ${selectable?.playerId} gathering worker ${entity.id}: targetX=${unit.targetX?.toFixed(1)}, targetY=${unit.targetY?.toFixed(1)}, pos=(${transform.x.toFixed(1)}, ${transform.y.toFixed(1)}), speed=${unit.currentSpeed.toFixed(2)}, maxSpeed=${unit.maxSpeed}`
      );
    }

    // Get current target
    let targetX: number | null = null;
    let targetY: number | null = null;

    if (unit.path.length > 0 && unit.pathIndex < unit.path.length) {
      const waypoint = unit.path[unit.pathIndex];
      targetX = waypoint.x;
      targetY = waypoint.y;
    } else if (unit.targetX !== null && unit.targetY !== null) {
      targetX = unit.targetX;
      targetY = unit.targetY;

      if (!unit.isFlying) {
        const directDx = unit.targetX - transform.x;
        const directDy = unit.targetY - transform.y;
        const directDistanceSq = directDx * directDx + directDy * directDy;

        const needsPath =
          unit.state === 'moving' ||
          unit.state === 'attackmoving' ||
          unit.state === 'gathering' ||
          unit.state === 'building';
        if (directDistanceSq > 9 && needsPath) {
          this.pathfinding.requestPathWithCooldown(entity.id, unit.targetX, unit.targetY);
        }
      }
    }

    // Handle attacking state
    if (unit.state === 'attacking' && unit.targetEntityId !== null) {
      const result = this.processAttackingUnit(entity.id, transform, unit, velocity, dt);
      if (result.handled) {
        if (result.skipMovement) return;
        const next = this.approachAttackTarget(entity.id, unit, result.targetX!, result.targetY!);
        targetX = next.x;
        targetY = next.y;
      } else {
        if (!this.startNextCommand(entity.id, transform, unit)) unit.clearTarget();
        velocity.zero();
        transform.syncPrevious();
        return;
      }
    }

    if (targetX === null || targetY === null) {
      if (!this.startNextCommand(entity.id, transform, unit)) {
        unit.currentSpeed = Math.max(0, unit.currentSpeed - unit.deceleration * dt);
      }
      velocity.zero();
      transform.syncPrevious();
      return;
    }

    const dx = targetX - transform.x;
    const dy = targetY - transform.y;
    const distance = deterministicMagnitude(dx, dy);

    // Check arrival
    // Whoever turns away right before the landing is still on the other side
    const isLanding = unit.path[unit.pathIndex]?.isAshore === true;
    if (distance < (isLanding ? LANDING_THRESHOLD : this.arrivalThreshold)) {
      if (this.handleArrival(entity.id, transform, unit, velocity, dt)) {
        return;
      }
    }

    // Calculate and apply velocity
    this.calculateAndApplyVelocity(
      entity.id,
      transform,
      unit,
      velocity,
      dt,
      targetX,
      targetY,
      dx,
      dy,
      distance
    );
  }

  /**
   * Process an idle/non-moving unit
   */
  private processIdleUnit(
    entityId: number,
    transform: Transform,
    unit: Unit,
    velocity: Velocity,
    dt: number
  ): void {
    if (unit.currentSpeed > 0) {
      unit.currentSpeed = Math.max(0, unit.currentSpeed - unit.deceleration * dt);
    }

    // IDLE REPULSION: Apply separation forces to idle units
    // Skip units near friendly combat, in assault mode, or recently in combat.
    // The lastNearCombatTick check closes the positive feedback loop: without it,
    // units that drift slightly outside combat awareness immediately get full idle
    // repulsion, which pushes them further away, causing accelerating drift.
    const RECENT_COMBAT_WINDOW = 200; // ~10 seconds at 20 ticks/sec
    const wasRecentlyInCombat =
      unit.lastNearCombatTick > 0 &&
      this.currentTick - unit.lastNearCombatTick < RECENT_COMBAT_WINDOW;
    if (
      unit.state === 'idle' &&
      !unit.isFlying &&
      !unit.isNearFriendlyCombat &&
      !unit.isInAssaultMode &&
      !wasRecentlyInCombat
    ) {
      const lastPos = this.lastIdlePosition.get(entityId);
      const currentIdleTicks = this.trulyIdleTicks.get(entityId) || 0;

      if (lastPos) {
        const movedDist = Math.abs(transform.x - lastPos.x) + Math.abs(transform.y - lastPos.y);
        if (movedDist < 0.01) {
          this.trulyIdleTicks.set(entityId, currentIdleTicks + 1);
        } else {
          this.trulyIdleTicks.set(entityId, 0);
          this.unitMovedThisTick.add(entityId);
        }
      }
      this.lastIdlePosition.set(entityId, { x: transform.x, y: transform.y });

      // PERF: Skip truly idle units except at reduced frequency
      const isTrulyIdle = currentIdleTicks >= TRULY_IDLE_THRESHOLD_TICKS;
      if (isTrulyIdle && this.currentTick % TRULY_IDLE_PROCESS_INTERVAL !== 0) {
        velocity.zero();
        transform.syncPrevious();
        return;
      }

      this.flocking.calculateSeparationForce(
        entityId,
        transform,
        unit,
        tempSeparation,
        Infinity,
        this.world.unitGrid as unknown as FlockingSpatialGrid
      );
      const sepMagSq = tempSeparation.x * tempSeparation.x + tempSeparation.y * tempSeparation.y;

      if (sepMagSq > collisionConfig.idleSeparationThreshold) {
        const {
          nx: sepNx,
          ny: sepNy,
          magnitude: sepMag,
        } = deterministicNormalizeWithMagnitude(tempSeparation.x, tempSeparation.y);
        const idleRepelSpeed = Math.min(
          unit.maxSpeed * collisionConfig.idleRepelSpeedMultiplier,
          sepMag * collisionConfig.separationStrengthIdle * 0.5
        );
        velocity.x = sepNx * idleRepelSpeed;
        velocity.y = sepNy * idleRepelSpeed;

        // Update rotation
        const targetRotation = deterministicAtan2(-velocity.y, velocity.x);
        const rotationDiff = targetRotation - transform.rotation;
        let normalizedDiff = rotationDiff;
        while (normalizedDiff > Math.PI) normalizedDiff -= Math.PI * 2;
        while (normalizedDiff < -Math.PI) normalizedDiff += Math.PI * 2;
        const turnRate = UNIT_TURN_RATE * dt;
        if (Math.abs(normalizedDiff) < turnRate) {
          transform.rotation = targetRotation;
        } else {
          transform.rotation += Math.sign(normalizedDiff) * turnRate;
        }

        this.pathfinding.applyMovement(transform, unit, velocity.x * dt, velocity.y * dt);
        this.unitMovedThisTick.add(entityId);
        this.trulyIdleTicks.set(entityId, 0);

        // Zero velocity after position update - idle separation is a position
        // adjustment, not intentional movement.
        velocity.zero();
        transform.syncPrevious();
        return;
      }
    }

    velocity.zero();
    transform.syncPrevious();
  }

  /**
   * Process unit in attacking state
   */
  private processAttackingUnit(
    entityId: number,
    transform: Transform,
    unit: Unit,
    velocity: Velocity,
    dt: number
  ): { handled: boolean; skipMovement: boolean; targetX: number | null; targetY: number | null } {
    const targetEntity = this.world.getEntity(unit.targetEntityId!);
    // Validate target exists and is not destroyed
    if (
      !validateEntityAlive(
        targetEntity,
        unit.targetEntityId!,
        'MovementOrchestrator:processAttackingUnit'
      )
    ) {
      return { handled: false, skipMovement: false, targetX: null, targetY: null };
    }

    const targetTransform = targetEntity.get<Transform>('Transform');
    const targetBuilding =
      targetEntity.get<import('../../components/Building').Building>('Building');
    const targetUnit = targetEntity.get<Unit>('Unit');
    if (!targetTransform) {
      return { handled: false, skipMovement: false, targetX: null, targetY: null };
    }

    let effectiveDistance: number;
    let attackTargetX = targetTransform.x;
    let attackTargetY = targetTransform.y;
    let needsToEscape = false;

    const attackerRadius = getCombatRadius(unit.collisionRadius);

    if (targetBuilding) {
      const halfW = targetBuilding.width / 2;
      const halfH = targetBuilding.height / 2;
      const clampedX = Math.max(
        targetTransform.x - halfW,
        Math.min(transform.x, targetTransform.x + halfW)
      );
      const clampedY = Math.max(
        targetTransform.y - halfH,
        Math.min(transform.y, targetTransform.y + halfH)
      );
      const edgeDx = transform.x - clampedX;
      const edgeDy = transform.y - clampedY;
      const edgeDist = deterministicMagnitude(edgeDx, edgeDy);
      effectiveDistance = Math.max(0, edgeDist - attackerRadius);

      const standOffDistance = unit.attackRange * ATTACK_STANDOFF_MULTIPLIER;
      const minSafeDistance = attackerRadius + 0.5;

      if (effectiveDistance > minSafeDistance && edgeDist > 0.01) {
        const dirX = edgeDx / edgeDist;
        const dirY = edgeDy / edgeDist;
        attackTargetX = clampedX + dirX * standOffDistance;
        attackTargetY = clampedY + dirY * standOffDistance;
      } else {
        needsToEscape = true;
        const awayDx = transform.x - targetTransform.x;
        const awayDy = transform.y - targetTransform.y;
        const {
          nx: awayNx,
          ny: awayNy,
          magnitude: awayDist,
        } = deterministicNormalizeWithMagnitude(awayDx, awayDy);
        if (awayDist > 0.1) {
          const escapeDistance = Math.max(halfW, halfH) + standOffDistance + 0.5;
          attackTargetX = targetTransform.x + awayNx * escapeDistance;
          attackTargetY = targetTransform.y + awayNy * escapeDistance;
        } else {
          attackTargetX = targetTransform.x + halfW + standOffDistance + 0.5;
          attackTargetY = targetTransform.y;
        }
      }
    } else {
      const centerDistance = transform.distanceTo(targetTransform);
      const targetRadius = targetUnit ? getCombatRadius(targetUnit.collisionRadius) : 0.5;
      effectiveDistance = Math.max(0, centerDistance - attackerRadius - targetRadius);
    }

    // Attack range hysteresis: once a unit is in range, require it to move further
    // out before switching back to out-of-range. This prevents oscillation at the
    // boundary where units flip between in-range (zero forces) and out-of-range
    // (full movement forces) every frame, causing gradual outward drift.
    // Only while the weapon reloads, though: whoever is ready has to get into range, or
    // two units would face each other forever without a shot.
    const ATTACK_RANGE_HYSTERESIS = 1.0;
    const isReloading = !unit.canAttack(this.game.getGameTime());
    const wasInRange = isReloading && this.wasInAttackRange.has(entityId);
    const rangeThreshold = wasInRange
      ? unit.attackRange + ATTACK_RANGE_HYSTERESIS
      : unit.attackRange;

    if (effectiveDistance > rangeThreshold || needsToEscape) {
      this.wasInAttackRange.delete(entityId);
      return { handled: true, skipMovement: false, targetX: attackTargetX, targetY: attackTargetY };
    } else {
      this.wasInAttackRange.add(entityId);

      // SC2-style: in-range attacking units are locked in place. Face target and fire.
      // No separation forces — only hard collision resolution prevents true overlap.
      // Previous soft combat separation (even at low strength) accumulated over time
      // and caused units to slowly spread apart during prolonged engagements.
      transform.rotation = deterministicAtan2(
        -(targetTransform.y - transform.y),
        targetTransform.x - transform.x
      );

      // Hard collision resolution still runs via resolveHardBuildingCollision in the
      // main movement path. For in-range attackers we skip all soft forces entirely.

      velocity.zero();
      transform.syncPrevious();

      unit.currentSpeed = Math.max(0, unit.currentSpeed - unit.deceleration * dt);
      return { handled: true, skipMovement: true, targetX: null, targetY: null };
    }
  }

  /**
   * Next position to steer toward while closing on an attack target. Follows a
   * path around obstacles and refreshes it when the target moves away from it.
   */
  private approachAttackTarget(
    entityId: number,
    unit: Unit,
    x: number,
    y: number
  ): { x: number; y: number } {
    if (unit.isFlying) return { x, y };

    const end = unit.path[unit.path.length - 1];
    if (!end) {
      this.pathfinding.requestPathWithCooldown(entityId, x, y);
    } else if (deterministicMagnitude(end.x - x, end.y - y) > ATTACK_REPATH_DISTANCE) {
      this.pathfinding.requestPathWithCooldown(entityId, x, y);
    }
    return unit.path[unit.pathIndex] ?? { x, y };
  }

  /**
   * Handle unit arrival at destination
   *
   * RTS-STYLE: Attack-move units that arrive at their destination don't go fully idle.
   * Instead they stay in "assault mode" - idle but aggressively scanning for enemies.
   * This prevents units from standing around in enemy bases doing nothing.
   */
  private handleArrival(
    entityId: number,
    transform: Transform,
    unit: Unit,
    velocity: Velocity,
    _dt: number
  ): boolean {
    if (unit.path.length > 0 && unit.pathIndex < unit.path.length - 1) {
      unit.pathIndex++;
      return false;
    } else if (unit.state === 'attacking') {
      // The path only leads up to the target. Combat range decides when to stop.
      unit.path = [];
      unit.pathIndex = 0;
      return false;
    } else if (unit.state === 'patrolling') {
      unit.nextPatrolPoint();
      unit.path = [];
      unit.pathIndex = 0;
      if (unit.targetX !== null && unit.targetY !== null) {
        this.pathfinding.requestPathWithCooldown(entityId, unit.targetX, unit.targetY, true);
      }
      return false;
    } else if (unit.state === 'attackmoving') {
      // RTS-STYLE: Attack-move arrived at destination
      // Don't go fully idle - stay in assault mode, keep scanning for enemies
      unit.targetX = null;
      unit.targetY = null;
      unit.path = [];
      unit.pathIndex = 0;
      unit.state = 'idle';
      // Assault mode is preserved! Unit will keep scanning for targets in CombatSystem
      // The isInAssaultMode flag was set when setAttackMoveTarget() was called
      velocity.zero();
      transform.syncPrevious();
      return true;
    } else {
      if (unit.state === 'gathering') {
        const isCarryingResources = unit.carryingMinerals > 0 || unit.carryingPlasma > 0;
        if (!isCarryingResources) {
          unit.targetX = null;
          unit.targetY = null;
          velocity.zero();
          transform.syncPrevious();
          return true;
        }
        velocity.zero();
        transform.syncPrevious();
        return true;
      }

      if (unit.state === 'building') {
        unit.targetX = null;
        unit.targetY = null;
        unit.currentSpeed = 0;
        velocity.zero();
        transform.syncPrevious();
        return true;
      }

      if (!this.startNextCommand(entityId, transform, unit)) {
        unit.clearTarget();
      }
      velocity.zero();
      transform.syncPrevious();
      return true;
    }
  }

  /**
   * Calculate and apply velocity for a moving unit
   */
  private calculateAndApplyVelocity(
    entityId: number,
    transform: Transform,
    unit: Unit,
    velocity: Velocity,
    dt: number,
    targetX: number,
    targetY: number,
    dx: number,
    dy: number,
    distance: number
  ): void {
    // Calculate speed
    const maxSpeed = unit.getEffectiveSpeedForDomain();
    let targetSpeed = maxSpeed;
    const terrainSpeedMod = this.pathfinding.getTerrainSpeedModifier(
      transform.x,
      transform.y,
      unit
    );
    targetSpeed *= terrainSpeedMod;

    if (distance < this.decelerationThreshold) {
      targetSpeed = targetSpeed * (distance / this.decelerationThreshold);
      targetSpeed = Math.max(targetSpeed, maxSpeed * terrainSpeedMod * 0.3);
    }

    // Acceleration
    if (unit.currentSpeed < targetSpeed) {
      // Aircraft take seconds to get going, which is longer than most boosts last
      const thrust = maxSpeed > unit.maxSpeed ? BOOST_THRUST : 1;
      unit.currentSpeed = Math.min(
        targetSpeed,
        unit.currentSpeed + unit.acceleration * thrust * dt
      );
    } else if (unit.currentSpeed > targetSpeed) {
      unit.currentSpeed = Math.max(targetSpeed, unit.currentSpeed - unit.deceleration * dt);
    }

    // Calculate velocity
    let finalVx = 0;
    let finalVy = 0;

    const entityCache: FlockingEntityCache = {
      get: (id: number) => this.frameEntityCache.get(id),
    };
    const unitGrid = this.world.unitGrid as unknown as FlockingSpatialGrid;

    // Shared state used by both base velocity and flocking force phases
    const isInCombatState =
      unit.state === 'attackmoving' ||
      unit.state === 'attacking' ||
      unit.isInAssaultMode ||
      unit.isNearFriendlyCombat;
    const distToFinalTarget =
      unit.targetX !== null && unit.targetY !== null
        ? deterministicMagnitude(unit.targetX - transform.x, unit.targetY - transform.y)
        : distance;

    // Steer straight at the next waypoint. The path already goes around obstacles.
    if (distance > 0.01) {
      finalVx = (dx / distance) * unit.currentSpeed;
      finalVy = (dy / distance) * unit.currentSpeed;
    }

    if (!unit.isFlying) {
      this.flocking.preBatchNeighbors(entityId, transform, unit, unitGrid);
      this.flocking.calculateSeparationForce(
        entityId,
        transform,
        unit,
        tempSeparation,
        distToFinalTarget,
        unitGrid
      );

      const isArriving =
        distToFinalTarget < collisionConfig.arrivalSpreadRadius && !isInCombatState;
      const separationScale = isArriving ? collisionConfig.arrivalSpreadStrength : 1;
      finalVx += tempSeparation.x * separationScale;
      finalVy += tempSeparation.y * separationScale;

      // Formation movement only. Attacking units have a specific target: cohesion
      // would pull them back toward the friendly center of mass and alignment can
      // oppose their approach vector.
      if (unit.state === 'moving' || unit.state === 'patrolling') {
        this.flocking.calculateCohesionForce(entityId, transform, unit, tempCohesion, unitGrid);
        this.flocking.calculateAlignmentForce(
          entityId,
          transform,
          unit,
          velocity,
          tempAlignment,
          unitGrid,
          entityCache
        );
        finalVx += tempCohesion.x + tempAlignment.x;
        finalVy += tempCohesion.y + tempAlignment.y;
      }
    } else {
      // Flying units: separation only with reduced multiplier
      this.flocking.calculateSeparationForce(
        entityId,
        transform,
        unit,
        tempSeparation,
        distToFinalTarget,
        unitGrid
      );
      finalVx += tempSeparation.x * collisionConfig.flyingSeparationMultiplier;
      finalVy += tempSeparation.y * collisionConfig.flyingSeparationMultiplier;
    }

    // Physics pushing
    if (!unit.isFlying) {
      this.flocking.calculatePhysicsPush(entityId, transform, unit, tempPhysicsPush, unitGrid);
      finalVx += tempPhysicsPush.x;
      finalVy += tempPhysicsPush.y;
    }

    // Velocity smoothing
    const smoothed = this.flocking.smoothVelocity(
      entityId,
      finalVx,
      finalVy,
      velocity.x,
      velocity.y
    );
    finalVx = smoothed.vx;
    finalVy = smoothed.vy;

    // Stuck detection
    const currentVelMag = deterministicMagnitude(finalVx, finalVy);
    if (distance > this.arrivalThreshold) {
      this.flocking.handleStuckDetection(
        entityId,
        transform,
        unit,
        currentVelMag,
        distance,
        tempStuckNudge
      );
      finalVx += tempStuckNudge.x;
      finalVy += tempStuckNudge.y;
    }

    // Combat units closing on a target must never drift backward.
    // Separation and physics push from packed allies can overpower the
    // approach velocity, especially for units at the back of a group.
    // Remove any velocity component opposing the target direction — the
    // unit can still slide perpendicular to spread around obstacles.
    if (isInCombatState && distance > this.arrivalThreshold) {
      const dot = finalVx * dx + finalVy * dy;
      if (dot < 0) {
        const invDistSq = 1 / (distance * distance);
        const backwardScale = dot * invDistSq;
        finalVx -= backwardScale * dx;
        finalVy -= backwardScale * dy;
      }
    }

    // Velocity deadzone: zero out micro-velocities from residual forces
    const finalMag = deterministicMagnitude(finalVx, finalVy);
    if (finalMag < VELOCITY_DEADZONE) {
      finalVx = 0;
      finalVy = 0;
    }

    // Apply velocity
    velocity.x = finalVx;
    velocity.y = finalVy;

    // Update rotation
    const targetRotation = deterministicAtan2(-dy, dx);
    const rotationDiff = targetRotation - transform.rotation;
    let normalizedDiff = rotationDiff;
    while (normalizedDiff > Math.PI) normalizedDiff -= Math.PI * 2;
    while (normalizedDiff < -Math.PI) normalizedDiff += Math.PI * 2;
    const turnRate = UNIT_TURN_RATE * dt;
    if (Math.abs(normalizedDiff) < turnRate) {
      transform.rotation = targetRotation;
    } else {
      transform.rotation += Math.sign(normalizedDiff) * turnRate;
    }

    this.pathfinding.applyMovement(transform, unit, velocity.x * dt, velocity.y * dt);
  }
}
