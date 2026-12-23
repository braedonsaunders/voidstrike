/**
 * PathfindingSystem - Path requests, building obstacles and stuck recovery.
 *
 * Paths are computed synchronously inside the simulation tick. The simulation
 * already runs in its own worker, and a path that arrived on a different tick on
 * each client would desynchronize multiplayer.
 */

import { System } from '../ecs/System';
import { Transform } from '../components/Transform';
import { Unit } from '../components/Unit';
import { Building } from '../components/Building';
import { Selectable } from '../components/Selectable';
import type { Entity } from '../ecs/Entity';
import { Wall } from '../components/Wall';
import type { IGameInstance } from '../core/IGameInstance';
import type { SimulationTerrain } from '@/data/maps/simulationMap';
import {
  getRecastNavigation,
  type MovementDomain,
  type NavPoint,
  type PathResult,
  type RecastNavigation,
} from '../pathfinding/RecastNavigation';
import { pathLength } from '../pathfinding/NavMeshSurface';
import { debugPathfinding } from '@/utils/debugLogger';
import {
  deterministicDistance as distance,
  deterministicNormalizeWithMagnitude,
} from '@/utils/DeterministicMath';
import { clamp } from '@/utils/math';

/** Path queries per tick. A fixed count keeps the workload identical on every client. */
const MAX_PATHS_PER_TICK = 24;

/** Ticks without progress before a moving unit asks for a new path. */
const STUCK_TICKS = 20;

/** Movement below this distance counts as no progress. */
const STUCK_DISTANCE = 0.2;

/** Repaths without progress before a unit settles where it stands. */
const MAX_STUCK_REPATHS = 3;

/** Work is worth more attempts, but not endless ones: somebody else may get there. */
const MAX_STUCK_WORK_REPATHS = 8;

/** Seams between navigation polygons can hold a unit. This far ahead it is past them. */
const SEAM_HOP_DISTANCE = 1.2;

/** Closer than this to the destination a blocked unit settles immediately. */
const SETTLE_DISTANCE = 3;

/** A failed path shorter than this may mean the unit is boxed in. */
const ESCAPE_CHECK_DISTANCE = 8;

/** A way that passes the middle of a wall closer than this leads through it. */
const WALL_REACH = 1;

/** How long an unreachable destination is remembered, in ticks. */
const FAILED_PATH_TTL_TICKS = 40;

/** Gates are only considered when the open way is this much longer than a straight line. */
const GATE_DETOUR_FACTOR = 1.2;

/** How far from the middle of a gate a unit starts and ends going through it. */
const GATE_CROSSING_REACH = 2.2;

const GATE_CROSSINGS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

interface PathRequest {
  entityId: number;
  endX: number;
  endY: number;
  priority: number;
}

interface ProgressState {
  x: number;
  y: number;
  lastMoveTick: number;
  repaths: number;
  /** Where the current run of failed repaths began. */
  stuckX: number;
  stuckY: number;
}

interface FailedPath {
  cellX: number;
  cellY: number;
  tick: number;
}

/**
 * PERF: Binary max-heap priority queue for path requests
 * Maintains sorted order on insertion: O(log n) vs O(n log n) for full sort
 */
class PathRequestPriorityQueue {
  private heap: PathRequest[] = [];
  private entityIndex: Map<number, number> = new Map(); // entityId -> heap index

  get length(): number {
    return this.heap.length;
  }

  push(request: PathRequest): void {
    // Remove existing request for same entity
    const existingIdx = this.entityIndex.get(request.entityId);
    if (existingIdx !== undefined) {
      this.removeAt(existingIdx);
    }

    // Add to end and bubble up
    this.heap.push(request);
    this.entityIndex.set(request.entityId, this.heap.length - 1);
    this.bubbleUp(this.heap.length - 1);
  }

  pop(): PathRequest | undefined {
    if (this.heap.length === 0) return undefined;

    const result = this.heap[0];
    this.entityIndex.delete(result.entityId);

    if (this.heap.length === 1) {
      this.heap.pop();
      return result;
    }

    // Move last to top and bubble down
    const last = this.heap.pop()!;
    this.heap[0] = last;
    this.entityIndex.set(last.entityId, 0);
    this.bubbleDown(0);

    return result;
  }

  clear(): void {
    this.heap.length = 0;
    this.entityIndex.clear();
  }

  private removeAt(index: number): void {
    if (index >= this.heap.length) return;

    const removed = this.heap[index];
    this.entityIndex.delete(removed.entityId);

    if (index === this.heap.length - 1) {
      this.heap.pop();
      return;
    }

    const last = this.heap.pop()!;
    this.heap[index] = last;
    this.entityIndex.set(last.entityId, index);

    // Reheapify
    if (index > 0 && this.heap[index].priority > this.heap[this.parent(index)].priority) {
      this.bubbleUp(index);
    } else {
      this.bubbleDown(index);
    }
  }

  private bubbleUp(index: number): void {
    while (index > 0) {
      const parentIdx = this.parent(index);
      if (this.heap[index].priority <= this.heap[parentIdx].priority) break;

      this.swap(index, parentIdx);
      index = parentIdx;
    }
  }

  private bubbleDown(index: number): void {
    while (true) {
      let largest = index;
      const left = this.leftChild(index);
      const right = this.rightChild(index);

      if (left < this.heap.length && this.heap[left].priority > this.heap[largest].priority) {
        largest = left;
      }
      if (right < this.heap.length && this.heap[right].priority > this.heap[largest].priority) {
        largest = right;
      }

      if (largest === index) break;

      this.swap(index, largest);
      index = largest;
    }
  }

  private swap(i: number, j: number): void {
    const temp = this.heap[i];
    this.heap[i] = this.heap[j];
    this.heap[j] = temp;
    this.entityIndex.set(this.heap[i].entityId, i);
    this.entityIndex.set(this.heap[j].entityId, j);
  }

  private parent(i: number): number {
    return Math.floor((i - 1) / 2);
  }
  private leftChild(i: number): number {
    return 2 * i + 1;
  }
  private rightChild(i: number): number {
    return 2 * i + 2;
  }
}

/** Sample directions used to find a free spot around a building. */
const PERIMETER_DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0.7071, 0.7071],
  [0, 1],
  [-0.7071, 0.7071],
  [-1, 0],
  [-0.7071, -0.7071],
  [0, -1],
  [0.7071, -0.7071],
];

export class PathfindingSystem extends System {
  public readonly name = 'PathfindingSystem';

  private readonly recast: RecastNavigation = getRecastNavigation();
  private readonly pendingRequests = new PathRequestPriorityQueue();
  private readonly progress = new Map<number, ProgressState>();
  private readonly failedPaths = new Map<number, FailedPath>();
  private readonly blockedBuildings = new Set<number>();

  private mapWidth: number;
  private mapHeight: number;

  constructor(game: IGameInstance, mapWidth: number, mapHeight: number) {
    super(game);
    this.mapWidth = mapWidth;
    this.mapHeight = mapHeight;
    this.setupEventListeners();
  }

  /**
   * Build navigation for the current map.
   */
  public async loadTerrain(map: SimulationTerrain): Promise<void> {
    this.mapWidth = map.width;
    this.mapHeight = map.height;
    this.pendingRequests.clear();
    this.progress.clear();
    this.failedPaths.clear();
    this.blockedBuildings.clear();
    await this.recast.loadTerrain(map);
  }

  public getRecast(): RecastNavigation {
    return this.recast;
  }

  public isNavMeshReady(): boolean {
    return this.recast.isReady();
  }

  private setupEventListeners(): void {
    const forget = ({ entityId }: { entityId: number }): void => {
      this.progress.delete(entityId);
      this.failedPaths.delete(entityId);
    };
    this.game.eventBus.on('unit:died', forget);
    this.game.eventBus.on('unit:destroyed', forget);

    this.game.eventBus.on(
      'pathfinding:request',
      (data: { entityId: number; targetX: number; targetY: number; priority?: number }) => {
        this.requestPath(data.entityId, data.targetX, data.targetY, data.priority ?? 1);
      }
    );
  }

  private requestPath(entityId: number, x: number, y: number, priority: number): void {
    const unit = this.world.getEntity(entityId)?.get<Unit>('Unit');
    if (!unit) return;

    const endX = clamp(x, 1, this.mapWidth - 1);
    const endY = clamp(y, 1, this.mapHeight - 1);

    if (unit.isFlying || unit.movementDomain === 'air') {
      unit.setPath([{ x: endX, y: endY }]);
      return;
    }

    if (this.hasRecentlyFailed(entityId, endX, endY)) return;
    this.pendingRequests.push({ entityId, endX, endY, priority });
  }

  private hasRecentlyFailed(entityId: number, x: number, y: number): boolean {
    const failed = this.failedPaths.get(entityId);
    if (!failed) return false;
    if (this.game.getCurrentTick() - failed.tick > FAILED_PATH_TTL_TICKS) {
      this.failedPaths.delete(entityId);
      return false;
    }
    return failed.cellX === Math.floor(x) && failed.cellY === Math.floor(y);
  }

  public update(_deltaTime: number): void {
    if (!this.recast.isReady()) return;
    this.syncBuildingObstacles();
    this.updateEscapingUnits();
    this.processRequests();
    this.checkProgress();
  }

  // ==================== OBSTACLES ====================

  private isBlocking(building: Building): boolean {
    if (building.state === 'destroyed' || building.isFlying || building.isLowered) return false;
    return building.state !== 'lifting' && building.state !== 'flying';
  }

  /**
   * Make navigation match the buildings that exist right now.
   *
   * Comparing against world state rather than tracking events means a building
   * that is cancelled, lifted or lowered can never leave a stale obstacle. Gates
   * always count as blocked: units go through them by way of `findPath`.
   */
  private syncBuildingObstacles(): void {
    const present = new Set<number>();

    for (const entity of this.world.getEntitiesWith('Building', 'Transform')) {
      const building = entity.get<Building>('Building')!;
      if (!this.isBlocking(building)) continue;

      present.add(entity.id);
      if (this.blockedBuildings.has(entity.id)) continue;

      const { x, y } = entity.get<Transform>('Transform')!;
      this.recast.addObstacle(entity.id, x, y, building.width, building.height);
      this.blockedBuildings.add(entity.id);
      this.repathUnitsCrossing(x, y, building.width / 2 + 1, building.height / 2 + 1);
    }

    for (const id of this.blockedBuildings) {
      if (present.has(id)) continue;
      this.recast.removeObstacle(id);
      this.blockedBuildings.delete(id);
      this.failedPaths.clear();
    }
  }

  /**
   * Refresh paths that now run through a freshly blocked rectangle.
   */
  private repathUnitsCrossing(x: number, y: number, halfW: number, halfH: number): void {
    for (const entity of this.world.getEntitiesWith('Unit', 'Transform')) {
      const unit = entity.get<Unit>('Unit')!;
      if (unit.isFlying || unit.pathIndex >= unit.path.length) continue;

      let from: NavPoint = entity.get<Transform>('Transform')!;
      for (let i = unit.pathIndex; i < unit.path.length; i++) {
        const to = unit.path[i];
        if (segmentIntersectsBox(from, to, x, y, halfW, halfH)) {
          const end = unit.path[unit.path.length - 1];
          this.requestPath(entity.id, unit.targetX ?? end.x, unit.targetY ?? end.y, 2);
          break;
        }
        from = to;
      }
    }
  }

  // ==================== PATH REQUESTS ====================

  private processRequests(): void {
    for (let i = 0; i < MAX_PATHS_PER_TICK; i++) {
      const request = this.pendingRequests.pop();
      if (!request) return;

      const entity = this.world.getEntity(request.entityId);
      const unit = entity?.get<Unit>('Unit');
      const transform = entity?.get<Transform>('Transform');
      if (!unit || !transform || unit.state === 'dead') continue;

      const { path, found, complete } = this.findPath(
        transform,
        { x: request.endX, y: request.endY },
        unit.movementDomain,
        entity?.get<Selectable>('Selectable')?.playerId
      );

      if (!complete) {
        this.recordFailure(request);
        if (this.tryEscape(unit, transform, path)) continue;
      }
      if (!found) {
        debugPathfinding.log(`[PathfindingSystem] No path for unit ${request.entityId}`);
        this.abandonMove(unit);
        continue;
      }

      unit.setPath(path);
    }
  }

  /** The shortest way there, going through a gate of the player's own if that helps. */
  private findPath(
    start: NavPoint,
    end: NavPoint,
    domain: MovementDomain,
    playerId: string | undefined
  ): PathResult {
    const direct = this.recast.findPath(start.x, start.y, end.x, end.y, domain);
    const straight = distance(start.x, start.y, end.x, end.y);
    const directLength = direct.complete ? pathLength(start, direct.path) : Infinity;
    if (directLength <= straight * GATE_DETOUR_FACTOR) return direct;

    let best = direct;
    let bestLength = directLength;
    for (const gate of this.world.getEntitiesWith('Wall', 'Building', 'Transform')) {
      if (!gate.get<Wall>('Wall')!.isGate || !this.canUseGate(gate, playerId)) continue;
      const { x, y } = gate.get<Transform>('Transform')!;
      if (distance(start.x, start.y, x, y) + distance(x, y, end.x, end.y) >= bestLength) continue;

      for (const [dx, dy] of GATE_CROSSINGS) {
        const near = { x: x - dx * GATE_CROSSING_REACH, y: y - dy * GATE_CROSSING_REACH };
        const far = { x: x + dx * GATE_CROSSING_REACH, y: y + dy * GATE_CROSSING_REACH };
        if (!this.recast.isWalkable(near.x, near.y) || !this.recast.isWalkable(far.x, far.y)) {
          continue;
        }
        const toGate = this.recast.findPath(start.x, start.y, near.x, near.y, domain);
        if (!toGate.complete) continue;
        const fromGate = this.recast.findPath(far.x, far.y, end.x, end.y, domain);
        if (!fromGate.complete) continue;

        const path = [...toGate.path, { ...far, gateId: gate.id }, ...fromGate.path];
        const length = pathLength(start, path);
        if (length >= bestLength) continue;
        best = { path, found: true, complete: true };
        bestLength = length;
      }
    }
    return best;
  }

  private canUseGate(gate: Entity, playerId: string | undefined): boolean {
    const wall = gate.get<Wall>('Wall')!;
    if (!gate.get<Building>('Building')!.isComplete()) return false;
    if (wall.gateState === 'open') return true;
    const owner = gate.get<Selectable>('Selectable')?.playerId;
    if (wall.gateState !== 'auto' || playerId === undefined || owner === undefined) return false;
    const team = this.game.getPlayerTeam(owner);
    return playerId === owner || (team !== 0 && team === this.game.getPlayerTeam(playerId));
  }

  /**
   * Whether a unit whose next waypoint lies behind a gate may walk on. Null means
   * the gate is not in the way (any more), so ordinary movement applies.
   */
  public isGateOpen(unit: Unit): boolean | null {
    const gateId = unit.path[unit.pathIndex]?.gateId;
    if (gateId === undefined) return null;
    const wall = this.world.getEntity(gateId)?.get<Wall>('Wall');
    return wall ? wall.isPassable() : null;
  }

  /**
   * Walk a trapped unit out of its pocket. Paths that already make progress are
   * left alone: an unreachable destination is not the same as being stuck.
   */
  private tryEscape(unit: Unit, transform: Transform, path: NavPoint[]): boolean {
    const end = path[path.length - 1] ?? transform;
    const isGround = unit.movementDomain === 'ground';
    if (!isGround || distance(transform.x, transform.y, end.x, end.y) > ESCAPE_CHECK_DISTANCE) {
      return false;
    }
    const exit = this.recast.findEscapePoint(transform.x, transform.y);
    if (!exit || this.isWallBetween(transform, exit)) return false;
    unit.escapePoint = exit;
    unit.setPath([exit]);
    return true;
  }

  /** Being shut in by a wall is no accident, unlike being built in. */
  private isWallBetween(from: NavPoint, to: NavPoint): boolean {
    return this.world.getEntitiesWith('Wall', 'Transform').some((entity) => {
      const { x, y } = entity.get<Transform>('Transform')!;
      const [dx, dy] = [to.x - from.x, to.y - from.y];
      const along = clamp(((x - from.x) * dx + (y - from.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      return distance(x, y, from.x + dx * along, from.y + dy * along) < WALL_REACH;
    });
  }

  /** Step over whatever holds a unit in place although its path is clear. */
  private hopAhead(unit: Unit, x: number, y: number): boolean {
    const next = unit.path.slice(unit.pathIndex).find((point) => {
      return point.gateId === undefined && distance(x, y, point.x, point.y) > 0.3;
    });
    if (!next || unit.escapePoint) return false;
    const away = distance(x, y, next.x, next.y);
    const share = Math.min(1, SEAM_HOP_DISTANCE / away);
    const landing = { x: x + (next.x - x) * share, y: y + (next.y - y) * share };
    if (!this.recast.isWalkable(landing.x, landing.y, unit.movementDomain)) return false;
    unit.escapePoint = landing;
    unit.setPath([landing]);
    return true;
  }

  private updateEscapingUnits(): void {
    for (const entity of this.world.getEntitiesWith('Unit', 'Transform')) {
      const unit = entity.get<Unit>('Unit')!;
      if (!unit.escapePoint) continue;
      const { x, y } = entity.get<Transform>('Transform')!;
      const hasArrived = distance(x, y, unit.escapePoint.x, unit.escapePoint.y) < 1;
      const wasRedirected = unit.path[unit.pathIndex] !== unit.escapePoint;
      if (!hasArrived && !wasRedirected) continue;

      unit.escapePoint = null;
      this.failedPaths.delete(entity.id);
      if (unit.targetX !== null && unit.targetY !== null) {
        this.requestPath(entity.id, unit.targetX, unit.targetY, 2);
      }
    }
  }

  private recordFailure({ entityId, endX, endY }: PathRequest): void {
    this.failedPaths.set(entityId, {
      cellX: Math.floor(endX),
      cellY: Math.floor(endY),
      tick: this.game.getCurrentTick(),
    });
  }

  /**
   * Stop a unit that cannot get anywhere. Work assignments are kept: the owning
   * system decides whether a gatherer or builder should be reassigned.
   */
  private abandonMove(unit: Unit): void {
    unit.path = [];
    unit.pathIndex = 0;
    if (unit.state !== 'moving' && unit.state !== 'attackmoving' && unit.state !== 'patrolling') {
      return;
    }
    if (unit.state === 'patrolling' || !unit.executeNextCommand()) unit.clearTarget();
  }

  // ==================== STUCK RECOVERY ====================

  private checkProgress(): void {
    const tick = this.game.getCurrentTick();

    for (const entity of this.world.getEntitiesWith('Unit', 'Transform')) {
      const unit = entity.get<Unit>('Unit')!;
      const isTravelling =
        !unit.isFlying &&
        !unit.isDisabled() &&
        unit.canMoveInCurrentMode() &&
        (unit.pathIndex < unit.path.length || unit.targetX !== null) &&
        unit.state !== 'idle' &&
        unit.state !== 'transforming' &&
        unit.state !== 'loaded' &&
        unit.state !== 'dead';

      if (!isTravelling) {
        this.progress.delete(entity.id);
        continue;
      }

      const { x, y } = entity.get<Transform>('Transform')!;
      const state = this.progress.get(entity.id);
      if (!state) {
        this.progress.set(entity.id, {
          x,
          y,
          lastMoveTick: tick,
          repaths: 0,
          stuckX: x,
          stuckY: y,
        });
        continue;
      }

      if (distance(state.x, state.y, x, y) > STUCK_DISTANCE) {
        state.x = x;
        state.y = y;
        state.lastMoveTick = tick;
        // Jostling on the spot is not progress, so require real travel
        if (distance(state.stuckX, state.stuckY, x, y) > SETTLE_DISTANCE) state.repaths = 0;
        continue;
      }
      if (tick - state.lastMoveTick < STUCK_TICKS) continue;

      state.lastMoveTick = tick;
      const end = unit.path[unit.path.length - 1];
      const endX = unit.targetX ?? end?.x ?? x;
      const endY = unit.targetY ?? end?.y ?? y;
      const isMoveOrder =
        unit.state === 'moving' || unit.state === 'attackmoving' || unit.state === 'patrolling';

      const isCloseEnough = distance(x, y, endX, endY) < SETTLE_DISTANCE;
      if (isMoveOrder && (isCloseEnough || state.repaths >= MAX_STUCK_REPATHS)) {
        this.progress.delete(entity.id);
        this.abandonMove(unit);
        continue;
      }
      if (unit.state === 'attacking' && state.repaths >= MAX_STUCK_REPATHS) {
        // Give up on a target that cannot be reached and look for another
        this.progress.delete(entity.id);
        unit.targetEntityId = null;
        unit.clearTarget();
        continue;
      }

      if (unit.state === 'building' && state.repaths >= MAX_STUCK_WORK_REPATHS) {
        this.progress.delete(entity.id);
        unit.path = [];
        unit.pathIndex = 0;
        const buildingId = unit.constructingBuildingId;
        unit.cancelBuilding();
        if (buildingId !== null) this.game.eventBus.emit('building:unreachable', { buildingId });
        continue;
      }

      if (state.repaths === 0) {
        state.stuckX = x;
        state.stuckY = y;
      }
      state.repaths++;
      if (state.repaths > 1 && this.hopAhead(unit, x, y)) continue;
      this.requestPath(entity.id, endX, endY, 3);
    }
  }

  // ==================== QUERIES ====================

  public isWalkable(x: number, y: number, domain: MovementDomain = 'ground'): boolean {
    return !this.recast.isReady() || this.recast.isWalkable(x, y, domain);
  }

  /**
   * Find where a unit should stand to interact with a building or resource.
   *
   * Building centers are blocked, so this looks for a free point just outside
   * the footprint, preferring the side the unit approaches from.
   *
   * @param targetWidth - Footprint width, 0 for point targets
   * @param interactionRange - Distance from the footprint edge
   */
  public calculateInteractionPoint(
    targetX: number,
    targetY: number,
    targetWidth: number,
    targetHeight: number,
    unitX: number,
    unitY: number,
    interactionRange: number = 2.0
  ): NavPoint | null {
    const halfW = targetWidth / 2 + interactionRange;
    const halfH = targetHeight / 2 + interactionRange;
    const { nx, ny, magnitude } = deterministicNormalizeWithMagnitude(
      unitX - targetX,
      unitY - targetY
    );

    const pointToward = (dirX: number, dirY: number): NavPoint => {
      const scale = 1 / Math.max(Math.abs(dirX) / halfW, Math.abs(dirY) / halfH);
      return { x: targetX + dirX * scale, y: targetY + dirY * scale };
    };

    if (magnitude > 0.01) {
      const direct = pointToward(nx, ny);
      if (this.recast.isWalkable(direct.x, direct.y)) return direct;
    }

    let best: NavPoint | null = null;
    let bestDistance = Infinity;
    for (const [dirX, dirY] of PERIMETER_DIRECTIONS) {
      const point = pointToward(dirX, dirY);
      const pointDistance = distance(point.x, point.y, unitX, unitY);
      if (pointDistance < bestDistance && this.recast.isWalkable(point.x, point.y)) {
        best = point;
        bestDistance = pointDistance;
      }
    }
    return best ?? this.recast.findNearestPoint(targetX, targetY);
  }
}

function segmentIntersectsBox(
  from: NavPoint,
  to: NavPoint,
  centerX: number,
  centerY: number,
  halfW: number,
  halfH: number
): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  let enter = 0;
  let exit = 1;

  for (const [origin, delta, min, max] of [
    [from.x, dx, centerX - halfW, centerX + halfW],
    [from.y, dy, centerY - halfH, centerY + halfH],
  ]) {
    if (Math.abs(delta) < 1e-6) {
      if (origin < min || origin > max) return false;
      continue;
    }
    const a = (min - origin) / delta;
    const b = (max - origin) / delta;
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    if (enter > exit) return false;
  }
  return true;
}
