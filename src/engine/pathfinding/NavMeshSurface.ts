/**
 * NavMeshSurface - One navigable surface (ground or water).
 *
 * Wraps a Recast navmesh with the four operations the game needs:
 * - path queries that report whether the destination was actually reached
 * - nearest-point and containment tests
 * - surface-constrained movement, which makes it impossible for a unit to leave
 *   walkable terrain no matter what forces act on it
 * - rectangular dynamic obstacles for buildings
 *
 * Coordinates follow the game convention: x/y span the ground plane and height
 * is separate. Recast's vertical axis is `y`, so game `y` maps to Recast `z`.
 */

import {
  Detour,
  NavMeshQuery,
  statusDetail,
  type NavMesh,
  type Obstacle,
  type TileCache,
} from 'recast-navigation';
import { generateSoloNavMesh, generateTileCache } from '@recast-navigation/generators';
import {
  BUILDING_OBSTACLE_CLEARANCE,
  NAVMESH_CONFIG,
  PATH_MAX_POLYS,
  PATH_MAX_WAYPOINTS,
  PATH_QUERY_MAX_NODES,
  SOLO_NAVMESH_CONFIG,
  WALKABLE_DISTANCE_TOLERANCE,
  WALKABLE_HEIGHT_TOLERANCE,
} from '@/data/pathfinding.config';
import {
  deterministicDistance as distance,
  deterministicMagnitude,
} from '@/utils/DeterministicMath';

export interface NavPoint {
  x: number;
  y: number;
  /** Reaching this waypoint means going through this gate. */
  gateId?: number;
  /** On the way to this waypoint it goes over the shore, from water to land or back. */
  isAshore?: boolean;
}

export interface PathResult {
  path: NavPoint[];
  /** A path exists, although it may stop short of the destination. */
  found: boolean;
  /**
   * The path reaches the destination. When false the final waypoint is the
   * closest reachable position instead.
   */
  complete: boolean;
}

export interface NavMeshSurfaceOptions {
  positions: Float32Array;
  indices: Uint32Array;
  /** Approximate surface height, used to seed vertical searches. */
  heightAt: (x: number, y: number) => number;
  /** Build with a tile cache so obstacles can be added and removed. */
  dynamic: boolean;
}

interface Projection {
  ref: number;
  point: { x: number; y: number; z: number };
  distance: number;
}

const NO_PATH: PathResult = Object.freeze({
  path: [],
  found: false,
  complete: false,
}) as PathResult;

/** Units this far from the mesh or closer are treated as standing on it. */
const ON_SURFACE_TOLERANCE = 0.35;

/** Search radius when recovering a unit that is off the mesh. */
const RECOVERY_RADIUS = 8;

/** Vertical extent of building obstacles. Tall enough to cover sloped ground. */
const OBSTACLE_HALF_HEIGHT = 3;

/**
 * TileCache queues at most 64 obstacle requests and rebuilds one tile per
 * update, so drain it fully after each change to keep queries exact.
 */
const MAX_TILE_UPDATES = 256;

export class NavMeshSurface {
  private readonly query: NavMeshQuery;
  private readonly obstacles = new Map<number, Obstacle>();

  private constructor(
    private readonly navMesh: NavMesh,
    private readonly tileCache: TileCache | null,
    private readonly heightAt: (x: number, y: number) => number
  ) {
    this.query = new NavMeshQuery(navMesh, { maxNodes: PATH_QUERY_MAX_NODES });
  }

  /**
   * Build a surface. Requires the Recast WASM module to be initialized.
   * Returns null when the geometry contains nothing walkable.
   */
  public static build(options: NavMeshSurfaceOptions): NavMeshSurface | null {
    const { positions, indices, heightAt, dynamic } = options;
    if (indices.length === 0) return null;

    if (dynamic) {
      const result = generateTileCache(positions, indices, NAVMESH_CONFIG);
      if (!result.success) {
        throw new Error(`Navmesh generation failed: ${result.error}`);
      }
      return new NavMeshSurface(result.navMesh, result.tileCache, heightAt);
    }

    const result = generateSoloNavMesh(positions, indices, SOLO_NAVMESH_CONFIG);
    if (!result.success) {
      throw new Error(`Navmesh generation failed: ${result.error}`);
    }
    return new NavMeshSurface(result.navMesh, null, heightAt);
  }

  private project(x: number, y: number, radius: number): Projection | null {
    const result = this.query.findNearestPoly(
      { x, y: this.heightAt(x, y), z: y },
      { halfExtents: { x: radius, y: WALKABLE_HEIGHT_TOLERANCE, z: radius } }
    );
    if (!result.success || result.nearestRef === 0) return null;

    const { nearestRef: ref, nearestPoint: point } = result;
    return { ref, point, distance: deterministicMagnitude(point.x - x, point.z - y) };
  }

  public isWalkable(x: number, y: number): boolean {
    const projection = this.project(x, y, WALKABLE_DISTANCE_TOLERANCE);
    return projection !== null && projection.distance < WALKABLE_DISTANCE_TOLERANCE;
  }

  public findNearestPoint(x: number, y: number, radius: number = RECOVERY_RADIUS): NavPoint | null {
    const projection = this.project(x, y, radius);
    return projection ? { x: projection.point.x, y: projection.point.z } : null;
  }

  /**
   * Find the shortest path between two positions.
   *
   * Unreachable destinations still produce a path to the closest reachable
   * point, flagged with `complete: false`, so units move as near as they can.
   */
  public findPath(startX: number, startY: number, endX: number, endY: number): PathResult {
    const start =
      this.project(startX, startY, WALKABLE_DISTANCE_TOLERANCE) ??
      this.project(startX, startY, RECOVERY_RADIUS);
    const end =
      this.project(endX, endY, WALKABLE_DISTANCE_TOLERANCE) ??
      this.project(endX, endY, RECOVERY_RADIUS);
    if (!start || !end) return NO_PATH;

    const corridor = this.query.findPath(start.ref, end.ref, start.point, end.point, {
      maxPathPolys: PATH_MAX_POLYS,
    });
    if (!corridor.success || corridor.polys.size === 0) {
      corridor.polys.destroy();
      return NO_PATH;
    }

    const complete = !statusDetail(corridor.status, Detour.DT_PARTIAL_RESULT);
    let target = end.point;
    if (!complete) {
      const lastRef = corridor.polys.get(corridor.polys.size - 1);
      const closest = this.query.closestPointOnPoly(lastRef, end.point);
      if (closest.success) target = closest.closestPoint;
    }

    const straight = this.query.findStraightPath(start.point, target, corridor.polys, {
      maxStraightPathPoints: PATH_MAX_WAYPOINTS,
    });

    // The first point is the start position itself
    const path: NavPoint[] = [];
    for (let i = 1; i < straight.straightPathCount; i++) {
      path.push({ x: straight.straightPath.get(i * 3), y: straight.straightPath.get(i * 3 + 2) });
    }
    if (path.length === 0 && straight.success) {
      path.push({ x: target.x, y: target.z });
    }

    corridor.polys.destroy();
    straight.straightPath.destroy();
    straight.straightPathFlags.destroy();
    straight.straightPathRefs.destroy();

    return path.length > 0 ? { path, found: true, complete } : NO_PATH;
  }

  /**
   * Move from one position toward another without leaving the surface.
   *
   * Movement slides along walls, cliffs and buildings. A unit that starts off
   * the surface (a building was placed on top of it) walks to the nearest edge
   * at the same speed instead of teleporting.
   */
  public moveAlong(fromX: number, fromY: number, toX: number, toY: number): NavPoint {
    const start = this.project(fromX, fromY, ON_SURFACE_TOLERANCE);
    if (start && start.distance <= ON_SURFACE_TOLERANCE) {
      const moved = this.query.moveAlongSurface(
        start.ref,
        start.point,
        { x: toX, y: start.point.y, z: toY },
        { maxVisitedSize: 32 }
      );
      if (moved.success) return { x: moved.resultPosition.x, y: moved.resultPosition.z };
      return { x: start.point.x, y: start.point.z };
    }

    const nearest = this.project(fromX, fromY, RECOVERY_RADIUS);
    if (!nearest) return { x: fromX, y: fromY };

    const step = Math.max(deterministicMagnitude(toX - fromX, toY - fromY), 0.05);
    const scale = Math.min(1, step / Math.max(nearest.distance, 0.001));
    return {
      x: fromX + (nearest.point.x - fromX) * scale,
      y: fromY + (nearest.point.z - fromY) * scale,
    };
  }

  public hasObstacle(id: number): boolean {
    return this.obstacles.has(id);
  }

  /**
   * Block a building footprint. Clearance is added on every side because the
   * tile cache does not account for unit size around obstacles.
   */
  public addObstacle(id: number, x: number, y: number, width: number, height: number): void {
    if (!this.tileCache) return;
    this.removeObstacle(id);

    const result = this.tileCache.addBoxObstacle(
      { x, y: this.heightAt(x, y), z: y },
      {
        x: width / 2 + BUILDING_OBSTACLE_CLEARANCE,
        y: OBSTACLE_HALF_HEIGHT,
        z: height / 2 + BUILDING_OBSTACLE_CLEARANCE,
      },
      0
    );
    if (result.success && result.obstacle) {
      this.obstacles.set(id, result.obstacle);
      this.applyTileUpdates();
    }
  }

  public removeObstacle(id: number): void {
    const obstacle = this.obstacles.get(id);
    if (!obstacle || !this.tileCache) return;
    this.tileCache.removeObstacle(obstacle);
    this.obstacles.delete(id);
    this.applyTileUpdates();
  }

  private applyTileUpdates(): void {
    for (let i = 0; i < MAX_TILE_UPDATES; i++) {
      if (this.tileCache!.update(this.navMesh).upToDate) return;
    }
  }

  public destroy(): void {
    this.obstacles.clear();
    this.query.destroy();
    this.tileCache?.destroy();
    this.navMesh.destroy();
  }
}

export function pathLength(start: NavPoint, path: readonly NavPoint[]): number {
  let length = 0;
  let from = start;
  for (const to of path) {
    length += distance(from.x, from.y, to.x, to.y);
    from = to;
  }
  return length;
}
