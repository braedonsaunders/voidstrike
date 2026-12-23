/**
 * ResourceSystem - Worker gathering loop.
 *
 * A gathering worker cycles through three steps: walk to its resource, mine for
 * a fixed time, carry the load to the closest base. Everything about who is
 * mining where is recomputed from the workers themselves each tick, so workers
 * that die or receive other orders can never keep a mining slot.
 */

import { isBase } from '@/data/factions';
import { System } from '../ecs/System';
import type { Entity } from '../ecs/Entity';
import type { World } from '../ecs/World';
import type { IGameInstance } from '../core/IGameInstance';
import { Building } from '../components/Building';
import { Resource, type ResourceType } from '../components/Resource';
import { Selectable } from '../components/Selectable';
import { Transform } from '../components/Transform';
import { Unit } from '../components/Unit';
import { EnhancedAISystem } from './EnhancedAISystem';
import { BUILDING_INTERACTION_RANGE } from '@/data/pathfinding.config';
import { distanceToFootprint } from '@/utils/DeterministicMath';
import { validateEntityAlive } from '@/utils/EntityValidator';

/** Seconds to mine one load. */
/** How many times the load of a worker a dropped drone carries. */
const DRONE_LOADS = 4;
const MINING_TIME = 2.5;

/** Range at which a worker can mine a mineral patch. */
const MINERAL_GATHER_RANGE = 2;
/** Whoever is at it already may be pushed aside a little by the others. */
const ELBOW_ROOM = 1;

/** How far from a footprint workers aim to stop. */
const EDGE_STANDOFF = 1;

/** Patches this close together form one mineral line. */
const MINERAL_LINE_RADIUS = 15;

/** Furthest a worker looks for a replacement when its resource runs out. */
const REASSIGN_RADIUS = 60;

interface DropOff {
  transform: Transform;
  building: Building;
  playerId: string;
}

export class ResourceSystem extends System {
  public readonly name = 'ResourceSystem';

  private aiSystem: EnhancedAISystem | null = null;

  /** Workers assigned to each resource, including those carrying a load. */
  private readonly assignedWorkers = new Map<number, number>();
  private dropOffs: DropOff[] = [];

  constructor(game: IGameInstance) {
    super(game);
    this.game.eventBus.on('command:gather', this.handleGatherCommand.bind(this));
    this.game.eventBus.on('command:return', this.handleReturnCommand.bind(this));
  }

  public init(world: World): void {
    super.init(world);
    this.aiSystem = null;
  }

  private getAISystem(): EnhancedAISystem | null {
    this.aiSystem ??= this.world.getSystem(EnhancedAISystem) ?? null;
    return this.aiSystem;
  }

  // ==================== COMMANDS ====================

  private handleGatherCommand(command: {
    entityIds: number[];
    targetEntityId: number;
    queue?: boolean;
    playerId?: string;
  }): void {
    const target = this.world.getEntity(command.targetEntityId);
    if (!validateEntityAlive(target, command.targetEntityId, 'ResourceSystem:gather')) return;

    const resource = target.get<Resource>('Resource');
    const targetTransform = target.get<Transform>('Transform');
    if (!resource || !targetTransform) return;

    if (resource.resourceType === 'plasma' && !this.hasUsableExtractor(resource, null)) {
      this.game.eventBus.emit('ui:error', {
        message: 'Requires an Extractor',
        playerId: command.playerId,
      });
      return;
    }

    this.refreshAssignments();

    for (const entityId of command.entityIds) {
      const entity = this.world.getEntity(entityId);
      if (!validateEntityAlive(entity, entityId, 'ResourceSystem:gather:worker')) continue;
      const unit = entity.get<Unit>('Unit');
      const transform = entity.get<Transform>('Transform');
      if (!unit?.isWorker || !transform) continue;

      // Spread a group of workers across the whole mineral line
      const resourceEntity =
        resource.resourceType === 'minerals'
          ? (this.findBestPatch(targetTransform, transform, unit.gatherTargetId) ?? target)
          : target;

      if (command.queue) {
        unit.queueCommand({ type: 'gather', targetEntityId: resourceEntity.id });
        continue;
      }

      if (unit.state === 'building') unit.cancelBuilding();
      this.assign(unit, resourceEntity);
      if (!this.isCarrying(unit)) this.approachResource(unit, transform, resourceEntity);
    }
  }

  private handleReturnCommand(command: { entityIds: number[] }): void {
    this.refreshDropOffs();
    for (const entityId of command.entityIds) {
      const entity = this.world.getEntity(entityId);
      const unit = entity?.get<Unit>('Unit');
      const transform = entity?.get<Transform>('Transform');
      const playerId = entity?.get<Selectable>('Selectable')?.playerId;
      if (!unit?.isWorker || !transform || !playerId || !this.isCarrying(unit)) continue;
      unit.state = 'gathering';
      const base = this.findClosestDropOff(transform, playerId);
      if (base) this.approachDropOff(unit, transform, base);
    }
  }

  private assign(unit: Unit, resourceEntity: Entity): void {
    const previous = unit.gatherTargetId;
    if (previous !== null && unit.state === 'gathering') this.adjustAssigned(previous, -1);
    if (previous !== resourceEntity.id) unit.isMining = false;

    unit.gatherTargetId = resourceEntity.id;
    unit.state = 'gathering';
    this.adjustAssigned(resourceEntity.id, 1);
  }

  private adjustAssigned(resourceId: number, delta: number): void {
    this.assignedWorkers.set(
      resourceId,
      Math.max(0, (this.assignedWorkers.get(resourceId) ?? 0) + delta)
    );
  }

  // ==================== UPDATE ====================

  public update(deltaTime: number): void {
    this.refreshAssignments();
    this.refreshDropOffs();
    const dt = deltaTime / 1000;

    for (const entity of this.world.getEntitiesWith('Transform', 'Unit', 'Selectable')) {
      const unit = entity.get<Unit>('Unit')!;
      if (!unit.isWorker || unit.state !== 'gathering') continue;

      const transform = entity.get<Transform>('Transform')!;
      const { playerId } = entity.get<Selectable>('Selectable')!;
      if (this.isCarrying(unit)) {
        this.deliver(unit, transform, playerId);
      } else {
        this.gather(entity.id, unit, transform, playerId, dt);
      }
    }
  }

  /**
   * Rebuild assignment counts and mining slots from the workers' own state.
   */
  private refreshAssignments(): void {
    this.assignedWorkers.clear();
    for (const entity of this.world.getEntitiesWith('Resource')) {
      entity.get<Resource>('Resource')!.currentGatherers.clear();
    }

    for (const entity of this.world.getEntitiesWith('Unit')) {
      const unit = entity.get<Unit>('Unit')!;
      if (!unit.isWorker) continue;
      if (unit.state !== 'gathering' || unit.gatherTargetId === null) {
        unit.isMining = false;
        continue;
      }
      this.adjustAssigned(unit.gatherTargetId, 1);
      if (unit.isMining) {
        this.world
          .getEntity(unit.gatherTargetId)
          ?.get<Resource>('Resource')
          ?.currentGatherers.add(entity.id);
      }
    }
  }

  private refreshDropOffs(): void {
    this.dropOffs = [];
    for (const entity of this.world.getEntitiesWith('Building', 'Transform', 'Selectable')) {
      const building = entity.get<Building>('Building')!;
      if (!isBase(building.buildingId) || !building.isComplete()) continue;
      this.dropOffs.push({
        building,
        transform: entity.get<Transform>('Transform')!,
        playerId: entity.get<Selectable>('Selectable')!.playerId,
      });
    }
  }

  private isCarrying(unit: Unit): boolean {
    return unit.carryingMinerals > 0 || unit.carryingPlasma > 0;
  }

  // ==================== MINING ====================

  private gather(
    workerId: number,
    unit: Unit,
    transform: Transform,
    playerId: string,
    dt: number
  ): void {
    if (unit.gatherTargetId === null) {
      unit.clearTarget();
      return;
    }

    const resourceEntity = this.world.getEntity(unit.gatherTargetId);
    const resource = resourceEntity?.get<Resource>('Resource');
    const resourceTransform = resourceEntity?.get<Transform>('Transform');
    if (!resource || !resourceTransform || !this.isGatherable(resource, playerId)) {
      this.reassign(unit, transform, resource?.resourceType ?? 'minerals', playerId);
      return;
    }

    const isMineral = resource.resourceType === 'minerals';
    const isThere = unit.isMining || (unit.targetX === null && unit.path.length === 0);
    if (!this.isInGatherRange(transform, isThere, resource, resourceTransform)) {
      unit.isMining = false;
      this.approachResource(unit, transform, resourceEntity!);
      return;
    }

    if (!unit.isMining) {
      unit.clearPath();
      if (!resource.addGatherer(workerId)) {
        // Every slot is taken. Move along if another patch has room, else queue.
        if (isMineral) this.moveToFreerPatch(unit, transform, resourceEntity!);
        return;
      }
      unit.isMining = true;
      unit.miningTimer = MINING_TIME / this.getMiningSpeed(playerId);
      return;
    }

    unit.miningTimer -= dt;
    if (unit.miningTimer > 0) return;

    let load = resource.gather();
    // Drones that only stay for a while make the most of it
    if (unit.expiresAt !== null) {
      for (let extra = 1; extra < DRONE_LOADS; extra++) load += resource.gather();
    }
    if (isMineral) unit.carryingMinerals = load;
    else unit.carryingPlasma = load;
    unit.isMining = false;
    unit.miningTimer = 0;
    resource.removeGatherer(workerId);

    if (resource.isDepleted()) {
      this.game.eventBus.emit('resource:depleted', {
        resourceType: resource.resourceType,
        position: { x: resourceTransform.x, y: resourceTransform.y },
      });
    }
  }

  private isInGatherRange(
    worker: Transform,
    isThere: boolean,
    resource: Resource,
    target: Transform
  ): boolean {
    const elbowRoom = isThere ? ELBOW_ROOM : 0;
    if (resource.resourceType === 'minerals') {
      return worker.distanceTo(target) <= MINERAL_GATHER_RANGE + elbowRoom;
    }
    const { width, height } = this.getExtractorSize(resource);
    return (
      distanceToFootprint(worker.x, worker.y, target.x, target.y, width, height) <=
      BUILDING_INTERACTION_RANGE + elbowRoom
    );
  }

  private getExtractorSize(resource: Resource): { width: number; height: number } {
    const extractor =
      resource.extractorEntityId !== null
        ? this.world.getEntity(resource.extractorEntityId)?.get<Building>('Building')
        : undefined;
    return extractor ?? { width: 2, height: 2 };
  }

  private getMiningSpeed(playerId: string): number {
    const ai = this.getAISystem();
    return ai?.isAIPlayer(playerId) ? ai.getMiningSpeedMultiplier(playerId) : 1;
  }

  private approachResource(unit: Unit, transform: Transform, resourceEntity: Entity): void {
    const target = resourceEntity.get<Transform>('Transform')!;
    const resource = resourceEntity.get<Resource>('Resource')!;
    if (resource.resourceType === 'minerals') {
      unit.moveToPosition(target.x, target.y);
      return;
    }

    // The extractor covers the geyser, so walk to its closest side
    const { width, height } = this.getExtractorSize(resource);
    this.approachEdge(unit, transform, target, width, height);
  }

  /**
   * Walk to the nearest point outside a rectangular footprint. The point only
   * changes once the worker has crossed to another side, which keeps its path.
   */
  private approachEdge(
    unit: Unit,
    from: Transform,
    center: Transform,
    width: number,
    height: number
  ): void {
    if (unit.targetX !== null && unit.targetY !== null) {
      const isHeadingThere =
        Math.abs(unit.targetX - center.x) <= width / 2 + 2 &&
        Math.abs(unit.targetY - center.y) <= height / 2 + 2;
      if (isHeadingThere) return;
    }
    const point = this.game.pathfindingSystem.calculateInteractionPoint(
      center.x,
      center.y,
      width,
      height,
      from.x,
      from.y,
      EDGE_STANDOFF
    );
    if (point) unit.moveToPosition(point.x, point.y);
  }

  // ==================== DELIVERY ====================

  private deliver(unit: Unit, transform: Transform, playerId: string): void {
    const base = this.findClosestDropOff(transform, playerId);
    if (!base) {
      unit.clearTarget();
      return;
    }

    if (!this.isInDropOffRange(transform, base)) {
      this.approachDropOff(unit, transform, base);
      return;
    }

    const { carryingMinerals: minerals, carryingPlasma: plasma } = unit;
    unit.carryingMinerals = 0;
    unit.carryingPlasma = 0;

    const ai = this.getAISystem();
    if (ai?.isAIPlayer(playerId)) ai.creditResources(playerId, minerals, plasma);
    else this.game.statePort.addResources(minerals, plasma, playerId);
    this.game.eventBus.emit('resource:delivered', { playerId, minerals, plasma });

    if (unit.gatherTargetId === null) {
      unit.clearTarget();
      return;
    }
    const resourceEntity = this.world.getEntity(unit.gatherTargetId);
    const resource = resourceEntity?.get<Resource>('Resource');
    if (resourceEntity && resource && this.isGatherable(resource, playerId)) {
      this.approachResource(unit, transform, resourceEntity);
    } else {
      this.reassign(unit, transform, minerals > 0 ? 'minerals' : 'plasma', playerId);
    }
  }

  private approachDropOff(unit: Unit, transform: Transform, base: DropOff): void {
    this.approachEdge(unit, transform, base.transform, base.building.width, base.building.height);
  }

  private isInDropOffRange(worker: Transform, { transform, building }: DropOff): boolean {
    return (
      distanceToFootprint(
        worker.x,
        worker.y,
        transform.x,
        transform.y,
        building.width,
        building.height
      ) <= BUILDING_INTERACTION_RANGE
    );
  }

  private findClosestDropOff(transform: Transform, playerId: string): DropOff | null {
    let closest: DropOff | null = null;
    let closestDistance = Infinity;
    for (const base of this.dropOffs) {
      if (base.playerId !== playerId) continue;
      const baseDistance = transform.distanceTo(base.transform);
      if (baseDistance < closestDistance) {
        closest = base;
        closestDistance = baseDistance;
      }
    }
    return closest;
  }

  // ==================== ASSIGNMENT ====================

  private isGatherable(resource: Resource, playerId: string): boolean {
    if (resource.isDepleted()) return false;
    return resource.resourceType === 'minerals' || this.hasUsableExtractor(resource, playerId);
  }

  /** Whether a geyser has a finished extractor, owned by the player if given. */
  private hasUsableExtractor(resource: Resource, playerId: string | null): boolean {
    if (resource.extractorEntityId === null) return false;
    const extractor = this.world.getEntity(resource.extractorEntityId);
    if (!extractor?.get<Building>('Building')?.isComplete()) return false;
    return playerId === null || extractor.get<Selectable>('Selectable')?.playerId === playerId;
  }

  /**
   * Pick the patch in a mineral line with the fewest assigned workers, then the
   * shortest walk.
   */
  private findBestPatch(
    lineCenter: Transform,
    worker: Transform,
    currentPatchId: number | null
  ): Entity | null {
    let best: Entity | null = null;
    let bestWorkers = Infinity;
    let bestDistance = Infinity;

    for (const entity of this.world.getEntitiesWith('Resource', 'Transform')) {
      const resource = entity.get<Resource>('Resource')!;
      if (resource.resourceType !== 'minerals' || resource.isDepleted()) continue;
      const transform = entity.get<Transform>('Transform')!;
      if (transform.distanceTo(lineCenter) > MINERAL_LINE_RADIUS) continue;

      const workers =
        (this.assignedWorkers.get(entity.id) ?? 0) - (entity.id === currentPatchId ? 1 : 0);
      const walk = transform.distanceTo(worker);
      if (workers < bestWorkers || (workers === bestWorkers && walk < bestDistance)) {
        best = entity;
        bestWorkers = workers;
        bestDistance = walk;
      }
    }
    return best;
  }

  private moveToFreerPatch(unit: Unit, transform: Transform, current: Entity): void {
    const better = this.findBestPatch(
      current.get<Transform>('Transform')!,
      transform,
      unit.gatherTargetId
    );
    if (!better || better.id === current.id) return;
    const currentLoad = this.assignedWorkers.get(current.id) ?? 0;
    const betterLoad = this.assignedWorkers.get(better.id) ?? 0;
    if (betterLoad + 1 >= currentLoad) return;
    this.assign(unit, better);
    this.approachResource(unit, transform, better);
  }

  /**
   * Send a worker to the closest usable resource of the same kind, falling back
   * to minerals, or let it go idle.
   */
  private reassign(
    unit: Unit,
    transform: Transform,
    resourceType: ResourceType,
    playerId: string
  ): void {
    unit.isMining = false;
    const next =
      this.findNearestResource(transform, resourceType, playerId) ??
      (resourceType === 'plasma'
        ? this.findNearestResource(transform, 'minerals', playerId)
        : null);
    if (!next) {
      unit.gatherTargetId = null;
      unit.clearTarget();
      return;
    }
    this.assign(unit, next);
    if (!this.isCarrying(unit)) this.approachResource(unit, transform, next);
  }

  private findNearestResource(
    from: Transform,
    resourceType: ResourceType,
    playerId: string
  ): Entity | null {
    let nearest: Entity | null = null;
    let nearestDistance = REASSIGN_RADIUS;
    for (const entity of this.world.getEntitiesWith('Resource', 'Transform')) {
      const resource = entity.get<Resource>('Resource')!;
      if (resource.resourceType !== resourceType || !this.isGatherable(resource, playerId)) {
        continue;
      }
      if ((this.assignedWorkers.get(entity.id) ?? 0) >= resource.getMaxUsefulWorkers()) continue;
      const resourceDistance = from.distanceTo(entity.get<Transform>('Transform')!);
      if (resourceDistance < nearestDistance) {
        nearest = entity;
        nearestDistance = resourceDistance;
      }
    }
    return nearest;
  }

  /** Workers assigned to a resource, whether mining, walking or delivering. */
  public getAssignedWorkerCount(resourceId: number): number {
    return this.assignedWorkers.get(resourceId) ?? 0;
  }
}
