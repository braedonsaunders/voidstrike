/**
 * AIEconomyManager - Worker management, resource gathering, and repair
 *
 * Handles:
 * - Worker assignment to mineral patches and refineries
 * - Optimal saturation management across bases
 * - Resume incomplete building construction
 * - Repair of damaged buildings and mechanical units
 *
 * Uses simulation-based economy (real worker gathering, no passive income).
 */

import { isBase } from '@/data/factions';
import { Entity } from '../../ecs/Entity';
import { Transform } from '../../components/Transform';
import { Unit } from '../../components/Unit';
import { Building } from '../../components/Building';
import { Health } from '../../components/Health';
import { Selectable } from '../../components/Selectable';
import { Resource } from '../../components/Resource';
import type { IGameInstance } from '../../core/IGameInstance';
import { debugAI } from '@/utils/debugLogger';
import type { AICoordinator, AIPlayer } from './AICoordinator';
import { deterministicMagnitude } from '@/utils/DeterministicMath';

/** Resources within this range of a base are mined from it. */
const MINING_SITE_RADIUS = 18;
const WORKERS_PER_PATCH = 2;
const WORKERS_PER_GEYSER = 3;
/** Mineral workers a base keeps before it staffs extractors. */
const MIN_MINERAL_WORKERS = 8;
const MAX_TRANSFERS_PER_UPDATE = 4;

/** Resources mined from one base and the workers assigned to them. */
interface MiningSite {
  x: number;
  y: number;
  minerals: number[];
  /** Geysers with a finished extractor. */
  geysers: number[];
  mineralWorkers: number;
  gasWorkers: Map<number, number>;
  movableMineralWorkers: Entity[];
  movableGasWorkers: Entity[];
}

function mineralRoom(site: MiningSite): number {
  return site.minerals.length * WORKERS_PER_PATCH - site.mineralWorkers;
}

function closestSite(sites: readonly MiningSite[], x: number, y: number): MiningSite | null {
  let closest: MiningSite | null = null;
  let closestDistance = Infinity;
  for (const site of sites) {
    const distance = deterministicMagnitude(site.x - x, site.y - y);
    if (distance < closestDistance) {
      closest = site;
      closestDistance = distance;
    }
  }
  return closest;
}

const MIN_REPAIR_MINERALS = 50;
/** Of all workers. */
const MAX_REPAIR_SHARE = 0.15;

/** Plasma that nobody spends is minerals that nobody mined. */
function getWantedPerGeyser({ plasma, minerals }: AIPlayer): number {
  if (plasma < 100 || plasma < minerals) return WORKERS_PER_GEYSER;
  if (plasma < 200) return 2;
  return plasma < 400 ? 1 : 0;
}

export class AIEconomyManager {
  private game: IGameInstance;
  private coordinator: AICoordinator;

  constructor(game: IGameInstance, coordinator: AICoordinator) {
    this.game = game;
    this.coordinator = coordinator;
  }

  private get world() {
    return this.game.world;
  }

  // === Worker Finding ===

  /**
   * Find an available worker for the AI to assign to construction.
   * Prefers idle workers, then gathering workers, then moving workers.
   */
  public findAvailableWorker(playerId: string): number | null {
    const units = this.coordinator.getCachedUnits();

    let gatheringWorker: number | null = null;
    let movingWorker: number | null = null;

    for (const entity of units) {
      const unit = entity.get<Unit>('Unit');
      const selectable = entity.get<Selectable>('Selectable');
      const health = entity.get<Health>('Health');

      if (!unit || !selectable || !health) continue;
      if (selectable.playerId !== playerId) continue;
      if (!unit.isWorker) continue;
      if (health.isDead()) continue;

      if (unit.state === 'idle') {
        return entity.id;
      } else if (unit.state === 'gathering' && gatheringWorker === null) {
        gatheringWorker = entity.id;
      } else if (unit.state === 'moving' && movingWorker === null) {
        movingWorker = entity.id;
      }
    }

    return gatheringWorker ?? movingWorker ?? null;
  }

  /**
   * Find an available worker that's not already building.
   */
  public findAvailableWorkerNotBuilding(playerId: string): number | null {
    const units = this.coordinator.getCachedUnits();

    let bestId: number | null = null;
    let bestPriority = 0;

    for (const entity of units) {
      const unit = entity.get<Unit>('Unit');
      const selectable = entity.get<Selectable>('Selectable');
      const health = entity.get<Health>('Health');

      if (!unit || !selectable || !health) continue;
      if (selectable.playerId !== playerId) continue;
      if (!unit.isWorker) continue;
      if (health.isDead()) continue;
      if (unit.constructingBuildingId !== null) continue;

      let priority = 0;
      if (unit.state === 'idle') {
        priority = 3;
      } else if (unit.state === 'gathering') {
        priority = 2;
      } else if (unit.state === 'moving') {
        priority = 1;
      }

      if (priority > bestPriority) {
        bestPriority = priority;
        bestId = entity.id;
        if (priority === 3) return bestId;
      }
    }

    return bestId;
  }

  // === Incomplete Building Management ===

  /**
   * Find incomplete buildings (paused or waiting_for_worker) that need workers assigned.
   */
  public findIncompleteBuildings(
    playerId: string
  ): Array<{ buildingId: number; progress: number }> {
    const buildings = this.coordinator.getCachedBuildingsWithTransform();
    const incomplete: Array<{ buildingId: number; progress: number }> = [];

    const staffed = new Set<number>();
    for (const entity of this.coordinator.getCachedUnits()) {
      const { constructingBuildingId } = entity.get<Unit>('Unit')!;
      if (constructingBuildingId !== null) staffed.add(constructingBuildingId);
    }

    for (const entity of buildings) {
      if (staffed.has(entity.id)) continue;
      const building = entity.get<Building>('Building');
      const selectable = entity.get<Selectable>('Selectable');
      const health = entity.get<Health>('Health');

      if (!building || !selectable || !health) continue;
      if (selectable.playerId !== playerId) continue;
      if (health.isDead()) continue;

      if (building.attachedToId !== null) continue; // Addons build themselves

      if (building.state === 'paused' || building.state === 'waiting_for_worker') {
        incomplete.push({
          buildingId: entity.id,
          progress: building.buildProgress,
        });
      }
    }

    incomplete.sort((a, b) => b.progress - a.progress);

    return incomplete;
  }

  /**
   * Try to resume construction on incomplete buildings.
   */
  public tryResumeIncompleteBuildings(ai: AIPlayer): boolean {
    const incompleteBuildings = this.findIncompleteBuildings(ai.playerId);

    if (incompleteBuildings.length === 0) {
      return false;
    }

    const workerId = this.findAvailableWorkerNotBuilding(ai.playerId);
    if (workerId === null) {
      return false;
    }

    const target = incompleteBuildings[0];

    debugAI.log(
      `[AIEconomy] ${ai.playerId}: Resuming incomplete building ${target.buildingId} at ${Math.round(target.progress * 100)}% with worker ${workerId}`
    );

    this.game.eventBus.emit('command:resume_construction', {
      workerId,
      buildingId: target.buildingId,
    });

    return true;
  }

  // === Repair Management ===

  /**
   * Assign workers to repair damaged buildings and mechanical units.
   */
  public assignWorkersToRepair(ai: AIPlayer): void {
    // Repairs cost money, and someone has to earn it
    if (ai.minerals < MIN_REPAIR_MINERALS) return;
    let helpers = Math.max(2, Math.floor(ai.workerCount * MAX_REPAIR_SHARE));

    const damagedBuildings: Array<{
      entityId: number;
      x: number;
      y: number;
      healthPercent: number;
    }> = [];
    const buildings = this.coordinator.getCachedBuildingsWithTransform();

    for (const entity of buildings) {
      const selectable = entity.get<Selectable>('Selectable')!;
      const health = entity.get<Health>('Health')!;
      const transform = entity.get<Transform>('Transform')!;
      const building = entity.get<Building>('Building')!;

      if (selectable.playerId !== ai.playerId) continue;
      if (health.isDead()) continue;
      if (!building.isComplete()) continue;

      const healthPercent = health.getHealthPercent();
      if (healthPercent < 0.9) {
        damagedBuildings.push({
          entityId: entity.id,
          x: transform.x,
          y: transform.y,
          healthPercent,
        });
      }
    }

    const damagedUnits: Array<{ entityId: number; x: number; y: number; healthPercent: number }> =
      [];
    const units = this.coordinator.getCachedUnitsWithTransform();

    for (const entity of units) {
      const selectable = entity.get<Selectable>('Selectable')!;
      const health = entity.get<Health>('Health')!;
      const transform = entity.get<Transform>('Transform')!;
      const unit = entity.get<Unit>('Unit')!;

      if (selectable.playerId !== ai.playerId) continue;
      if (health.isDead()) continue;
      if (!unit.isMechanical) continue;
      if (unit.isWorker) continue;

      const healthPercent = health.getHealthPercent();
      if (healthPercent < 0.9) {
        damagedUnits.push({
          entityId: entity.id,
          x: transform.x,
          y: transform.y,
          healthPercent,
        });
      }
    }

    if (damagedBuildings.length === 0 && damagedUnits.length === 0) return;

    damagedBuildings.sort((a, b) => a.healthPercent - b.healthPercent);
    damagedUnits.sort((a, b) => a.healthPercent - b.healthPercent);

    const availableWorkers: Array<{ entityId: number; x: number; y: number; isIdle: boolean }> = [];

    for (const entity of units) {
      const selectable = entity.get<Selectable>('Selectable')!;
      const unit = entity.get<Unit>('Unit')!;
      const health = entity.get<Health>('Health')!;
      const transform = entity.get<Transform>('Transform')!;

      if (selectable.playerId !== ai.playerId) continue;
      if (!unit.isWorker) continue;
      if (!unit.canRepair) continue;
      if (health.isDead()) continue;
      if (unit.isRepairing) {
        helpers--;
        continue;
      }
      if (unit.constructingBuildingId !== null) continue;
      if (unit.state === 'building') continue;

      const isIdle = unit.state === 'idle' || unit.state === 'moving';
      const isGathering = unit.state === 'gathering';

      if (isIdle || isGathering) {
        availableWorkers.push({
          entityId: entity.id,
          x: transform.x,
          y: transform.y,
          isIdle,
        });
      }
    }

    if (availableWorkers.length === 0) return;

    availableWorkers.sort((a, b) => (b.isIdle ? 1 : 0) - (a.isIdle ? 1 : 0));

    availableWorkers.length = Math.min(availableWorkers.length, Math.max(0, helpers));
    let workerIndex = 0;

    for (const building of damagedBuildings) {
      if (building.healthPercent < 0.5 && workerIndex < availableWorkers.length) {
        const worker = availableWorkers[workerIndex++];
        this.game.eventBus.emit('command:repair', {
          repairerId: worker.entityId,
          targetId: building.entityId,
        });
      }
    }

    for (const building of damagedBuildings) {
      if (building.healthPercent >= 0.5 && workerIndex < availableWorkers.length) {
        const worker = availableWorkers[workerIndex++];
        this.game.eventBus.emit('command:repair', {
          repairerId: worker.entityId,
          targetId: building.entityId,
        });
      }
    }

    for (const unit of damagedUnits) {
      if (workerIndex < availableWorkers.length) {
        const worker = availableWorkers[workerIndex++];
        this.game.eventBus.emit('command:repair', {
          repairerId: worker.entityId,
          targetId: unit.entityId,
        });
      }
    }
  }

  // === Worker Distribution ===

  /**
   * Keep workers spread across bases and resources.
   *
   * Compares where workers are assigned with where they are wanted and moves a
   * few at a time. Only idle workers and those not carrying a load are moved, so
   * nobody abandons a trip.
   */
  public distributeWorkers(ai: AIPlayer): void {
    const sites = this.getMiningSites(ai);

    const siteByResource = new Map<number, MiningSite>();
    for (const site of sites) {
      for (const id of [...site.minerals, ...site.geysers]) siteByResource.set(id, site);
    }

    const idle: Entity[] = [];
    for (const entity of this.coordinator.getCachedUnitsWithTransform()) {
      const unit = entity.get<Unit>('Unit')!;
      if (entity.get<Selectable>('Selectable')!.playerId !== ai.playerId) continue;
      if (!unit.isWorker || entity.get<Health>('Health')!.isDead()) continue;
      if (unit.isRepairing || unit.constructingBuildingId !== null) continue;

      if (unit.state === 'idle') {
        idle.push(entity);
        continue;
      }
      if (unit.state !== 'gathering') continue;

      const resourceId = unit.gatherTargetId;
      const site = resourceId !== null ? siteByResource.get(resourceId) : undefined;
      if (resourceId === null || !site) {
        // Mining somewhere the AI no longer holds
        if (unit.carryingMinerals === 0 && unit.carryingPlasma === 0) idle.push(entity);
        continue;
      }

      const isMovable = !unit.isMining && unit.carryingMinerals === 0 && unit.carryingPlasma === 0;
      if (site.geysers.includes(resourceId)) {
        site.gasWorkers.set(resourceId, (site.gasWorkers.get(resourceId) ?? 0) + 1);
        if (isMovable) site.movableGasWorkers.push(entity);
      } else {
        site.mineralWorkers++;
        if (isMovable) site.movableMineralWorkers.push(entity);
      }
    }

    if (!sites.some((site) => site.minerals.length > 0)) {
      this.mineFarAway(ai, idle);
      return;
    }
    for (const entity of idle) this.assignIdleWorker(entity, sites);
    this.balanceGas(ai, sites);
    this.balanceBases(sites);
  }

  /** With nothing left at home, the way to the next minerals is worth it. */
  private mineFarAway(ai: AIPlayer, workers: readonly Entity[]): void {
    const isMineral = (entity: Entity | undefined): entity is Entity => {
      const resource = entity?.get<Resource>('Resource');
      return resource?.resourceType === 'minerals' && !resource.isDepleted();
    };
    const waiting = workers.filter((worker) => {
      const { gatherTargetId } = worker.get<Unit>('Unit')!;
      return gatherTargetId === null || !isMineral(this.world.getEntity(gatherTargetId));
    });
    if (waiting.length === 0) return;
    // Where the next base is going to stand
    const place = this.coordinator.findExpansionLocation(ai);
    if (!place) return;

    let closest: Entity | null = null;
    let closestDistance = Infinity;
    for (const entity of this.coordinator.getCachedResources()) {
      if (!isMineral(entity)) continue;
      const { x, y } = entity.get<Transform>('Transform')!;
      const distance = deterministicMagnitude(place.x - x, place.y - y);
      if (distance >= closestDistance) continue;
      closest = entity;
      closestDistance = distance;
    }
    if (!closest) return;
    for (const worker of waiting) this.sendToGather(worker, closest.id, ai.playerId);
  }

  private getMiningSites(ai: AIPlayer): MiningSite[] {
    const sites: MiningSite[] = [];
    for (const entity of this.coordinator.getCachedBuildingsWithTransform()) {
      const building = entity.get<Building>('Building')!;
      if (entity.get<Selectable>('Selectable')!.playerId !== ai.playerId) continue;
      if (!isBase(building.buildingId) || !building.isComplete()) continue;
      const { x, y } = entity.get<Transform>('Transform')!;
      sites.push({
        x,
        y,
        minerals: [],
        geysers: [],
        mineralWorkers: 0,
        gasWorkers: new Map(),
        movableMineralWorkers: [],
        movableGasWorkers: [],
      });
    }

    for (const entity of this.coordinator.getCachedResources()) {
      const resource = entity.get<Resource>('Resource')!;
      const { x, y } = entity.get<Transform>('Transform')!;
      if (resource.isDepleted()) continue;

      const site = closestSite(sites, x, y);
      if (!site || deterministicMagnitude(site.x - x, site.y - y) > MINING_SITE_RADIUS) continue;

      if (resource.resourceType === 'minerals') {
        site.minerals.push(entity.id);
      } else if (resource.extractorEntityId !== null) {
        const extractor = this.world.getEntity(resource.extractorEntityId);
        const isUsable =
          extractor?.get<Building>('Building')?.isComplete() &&
          extractor.get<Selectable>('Selectable')?.playerId === ai.playerId;
        if (isUsable) site.geysers.push(entity.id);
      }
    }
    return sites.filter((site) => site.minerals.length > 0 || site.geysers.length > 0);
  }

  private sendToGather(entity: Entity, resourceId: number, playerId: string): void {
    this.game.eventBus.emit('command:gather', {
      entityIds: [entity.id],
      targetEntityId: resourceId,
      playerId,
    });
  }

  private assignIdleWorker(entity: Entity, sites: MiningSite[]): void {
    const { x, y } = entity.get<Transform>('Transform')!;
    const withMinerals = sites.filter((site) => site.minerals.length > 0);
    const hasRoom = withMinerals.filter((site) => mineralRoom(site) > 0);
    const site = closestSite(hasRoom.length > 0 ? hasRoom : withMinerals, x, y);
    if (!site) return;
    this.sendToGather(entity, site.minerals[0], entity.get<Selectable>('Selectable')!.playerId);
    site.mineralWorkers++;
  }

  /**
   * Staff extractors in proportion to what the AI is short of. Minerals pay for
   * everything, so gas is only fully staffed once a basic mineral income exists.
   */
  private balanceGas(ai: AIPlayer, sites: MiningSite[]): void {
    const wantedPerGeyser = getWantedPerGeyser(ai);

    for (const site of sites) {
      for (const geyser of site.geysers) {
        let workers = site.gasWorkers.get(geyser) ?? 0;

        while (workers > wantedPerGeyser && site.minerals.length > 0) {
          const index = site.movableGasWorkers.findIndex(
            (worker) => worker.get<Unit>('Unit')!.gatherTargetId === geyser
          );
          if (index === -1) break;
          const [worker] = site.movableGasWorkers.splice(index, 1);
          this.sendToGather(worker, site.minerals[0], ai.playerId);
          site.mineralWorkers++;
          workers--;
        }

        while (workers < wantedPerGeyser && site.mineralWorkers > MIN_MINERAL_WORKERS) {
          const worker = site.movableMineralWorkers.pop();
          if (!worker) break;
          this.sendToGather(worker, geyser, ai.playerId);
          site.mineralWorkers--;
          workers++;
        }
        site.gasWorkers.set(geyser, workers);
      }
    }
  }

  /** Move spare mineral workers from crowded bases to ones with room. */
  private balanceBases(sites: MiningSite[]): void {
    let moves = MAX_TRANSFERS_PER_UPDATE;
    for (const from of sites) {
      while (moves > 0 && mineralRoom(from) < 0) {
        const to = sites.reduce((best, site) =>
          mineralRoom(site) > mineralRoom(best) ? site : best
        );
        const worker = from.movableMineralWorkers[from.movableMineralWorkers.length - 1];
        if (!worker || mineralRoom(to) <= 0) break;
        from.movableMineralWorkers.pop();
        this.sendToGather(worker, to.minerals[0], worker.get<Selectable>('Selectable')!.playerId);
        from.mineralWorkers--;
        to.mineralWorkers++;
        moves--;
      }
    }
  }

  // === Plasma Geyser Finding ===

  /**
   * Find a plasma geyser near any AI base that doesn't have a refinery yet.
   */
  public findAvailablePlasmaGeyser(
    ai: AIPlayer,
    _basePos: { x: number; y: number }
  ): { x: number; y: number } | null {
    const basePositions: Array<{ x: number; y: number }> = [];
    const buildings = this.coordinator.getCachedBuildingsWithTransform();

    for (const entity of buildings) {
      const selectable = entity.get<Selectable>('Selectable')!;
      const building = entity.get<Building>('Building')!;
      const transform = entity.get<Transform>('Transform')!;

      if (selectable.playerId !== ai.playerId) continue;
      if (isBase(building.buildingId)) {
        basePositions.push({ x: transform.x, y: transform.y });
      }
    }

    if (basePositions.length === 0) return null;

    const resources = this.coordinator.getCachedResources();
    let closestGeyser: { x: number; y: number; distance: number } | null = null;

    for (const entity of resources) {
      const resource = entity.get<Resource>('Resource');
      const transform = entity.get<Transform>('Transform');

      if (!resource || !transform) continue;
      if (resource.resourceType !== 'plasma') continue;
      if (resource.hasRefinery()) continue;

      for (const basePos of basePositions) {
        const dx = transform.x - basePos.x;
        const dy = transform.y - basePos.y;
        const distance = deterministicMagnitude(dx, dy);

        if (distance < 30) {
          if (!closestGeyser || distance < closestGeyser.distance) {
            closestGeyser = { x: transform.x, y: transform.y, distance };
          }
          break;
        }
      }
    }

    return closestGeyser ? { x: closestGeyser.x, y: closestGeyser.y } : null;
  }

  /**
   * Count the number of available plasma geysers near AI bases.
   */
  public countAvailablePlasmaGeysers(ai: AIPlayer): number {
    const basePositions: Array<{ x: number; y: number }> = [];
    const buildings = this.coordinator.getCachedBuildingsWithTransform();

    for (const entity of buildings) {
      const selectable = entity.get<Selectable>('Selectable')!;
      const building = entity.get<Building>('Building')!;
      const transform = entity.get<Transform>('Transform')!;

      if (selectable.playerId !== ai.playerId) continue;
      if (isBase(building.buildingId)) {
        basePositions.push({ x: transform.x, y: transform.y });
      }
    }

    if (basePositions.length === 0) return 0;

    const resources = this.coordinator.getCachedResources();
    let availableCount = 0;

    for (const entity of resources) {
      const resource = entity.get<Resource>('Resource');
      const transform = entity.get<Transform>('Transform');

      if (!resource || !transform) continue;
      if (resource.resourceType !== 'plasma') continue;
      if (resource.hasRefinery()) continue;

      for (const basePos of basePositions) {
        const dx = transform.x - basePos.x;
        const dy = transform.y - basePos.y;
        const distance = deterministicMagnitude(dx, dy);

        if (distance < 30) {
          availableCount++;
          break;
        }
      }
    }

    return availableCount;
  }
}
