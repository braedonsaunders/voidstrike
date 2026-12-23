/**
 * RecastNavigation - Navigation for all movement domains.
 *
 * Owns the ground and water surfaces and routes each query to the one that
 * matches a unit's movement domain. Runs synchronously inside the simulation:
 * path results must arrive on the tick that requested them or lockstep clients
 * diverge.
 */

import { init } from 'recast-navigation';
import type { SimulationTerrain } from '@/data/maps/simulationMap';
import {
  generateWalkableNavmeshGeometry,
  sampleNavMeshHeightMap,
} from '@/data/maps/navmesh/generateWalkableNavmeshGeometry';
import { generateWaterNavmeshGeometry } from '@/data/maps/navmesh/generateWaterNavmeshGeometry';
import { debugInitialization } from '@/utils/debugLogger';
import { clamp } from '@/utils/math';
import { NavMeshSurface, type NavPoint, type PathResult } from './NavMeshSurface';

export type { NavPoint, PathResult } from './NavMeshSurface';

export type MovementDomain = 'ground' | 'water' | 'amphibious' | 'air';

const MAP_EDGE_MARGIN = 1;

/** A unit that cannot travel this far in any direction is considered trapped. */
const ESCAPE_TEST_RADIUS = 14;

const ESCAPE_DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0.7071, 0.7071],
  [0, 1],
  [-0.7071, 0.7071],
  [-1, 0],
  [-0.7071, -0.7071],
  [0, -1],
  [0.7071, -0.7071],
];

export class RecastNavigation {
  private static instance: RecastNavigation | null = null;
  private static initPromise: Promise<void> | null = null;

  private ground: NavMeshSurface | null = null;
  private water: NavMeshSurface | null = null;
  private groundHeights: Float32Array | null = null;
  private mapWidth = 0;
  private mapHeight = 0;

  public static getInstance(): RecastNavigation {
    RecastNavigation.instance ??= new RecastNavigation();
    return RecastNavigation.instance;
  }

  public static resetInstance(): void {
    RecastNavigation.instance?.dispose();
    RecastNavigation.instance = null;
  }

  /** Load the WASM module. Safe to call repeatedly; retries after a failure. */
  public static initWasm(): Promise<void> {
    RecastNavigation.initPromise ??= init().catch((error) => {
      RecastNavigation.initPromise = null;
      throw error;
    });
    return RecastNavigation.initPromise;
  }

  /**
   * Build navigation for a map. Replaces any previously loaded map.
   */
  public async loadTerrain(map: SimulationTerrain): Promise<void> {
    await RecastNavigation.initWasm();
    this.dispose();

    const startTime = performance.now();
    const { width, height, terrain, blockers } = map;
    this.mapWidth = width;
    this.mapHeight = height;

    const groundGeometry = generateWalkableNavmeshGeometry({ terrain, width, height, blockers });
    this.groundHeights = groundGeometry.navMeshHeightMap;
    this.ground = NavMeshSurface.build({
      ...groundGeometry,
      heightAt: (x, y) => this.getGroundHeight(x, y),
      dynamic: true,
    });

    const waterGeometry = generateWaterNavmeshGeometry({ terrain, width, height, blockers });
    this.water = NavMeshSurface.build({
      ...waterGeometry,
      heightAt: (x, y) => this.getGroundHeight(x, y),
      dynamic: true,
    });

    debugInitialization.log(
      `[RecastNavigation] ${width}x${height} map ready in ${(performance.now() - startTime).toFixed(0)}ms`
    );
  }

  public isReady(): boolean {
    return this.ground !== null;
  }

  public getGroundHeight(x: number, y: number): number {
    if (!this.groundHeights) return 0;
    return sampleNavMeshHeightMap(this.groundHeights, this.mapWidth, this.mapHeight, x, y);
  }

  private clampToMap(x: number, y: number): NavPoint {
    return {
      x: clamp(x, MAP_EDGE_MARGIN, this.mapWidth - MAP_EDGE_MARGIN),
      y: clamp(y, MAP_EDGE_MARGIN, this.mapHeight - MAP_EDGE_MARGIN),
    };
  }

  /**
   * Surface a unit should use from a position. Amphibious units use whichever
   * surface they are standing on.
   */
  private surfaceFor(domain: MovementDomain, x: number, y: number): NavMeshSurface | null {
    if (domain === 'water') return this.water;
    if (domain === 'amphibious' && this.water?.isWalkable(x, y)) return this.water;
    return this.ground;
  }

  public findPath(
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    domain: MovementDomain = 'ground'
  ): PathResult {
    if (domain === 'air') {
      return { path: [this.clampToMap(endX, endY)], found: true, complete: true };
    }

    const surface = this.surfaceFor(domain, startX, startY);
    const result = surface?.findPath(startX, startY, endX, endY);
    return result ?? { path: [], found: false, complete: false };
  }

  public isWalkable(x: number, y: number, domain: MovementDomain = 'ground'): boolean {
    if (domain === 'air') return true;
    return this.surfaceFor(domain, x, y)?.isWalkable(x, y) ?? false;
  }

  /** Closest position a unit of this domain can occupy, or null if none is near. */
  public findNearestPoint(
    x: number,
    y: number,
    domain: MovementDomain = 'ground'
  ): NavPoint | null {
    if (domain === 'air') return this.clampToMap(x, y);
    return this.surfaceFor(domain, x, y)?.findNearestPoint(x, y) ?? null;
  }

  /**
   * Apply a movement step, constrained to terrain the unit can occupy.
   */
  public move(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    domain: MovementDomain
  ): NavPoint {
    if (domain === 'air') return this.clampToMap(toX, toY);

    if (domain === 'amphibious' && this.water && this.ground) {
      const from = this.surfaceFor(domain, fromX, fromY);
      const to = this.surfaceFor(domain, toX, toY);
      if (from !== to && to?.isWalkable(toX, toY)) return this.clampToMap(toX, toY);
    }

    const surface = this.surfaceFor(domain, fromX, fromY);
    return surface ? surface.moveAlong(fromX, fromY, toX, toY) : this.clampToMap(toX, toY);
  }

  /**
   * Find a way out for a unit sealed inside a small pocket, for example between
   * buildings placed around it. Returns null if the unit is not trapped.
   */
  public findEscapePoint(x: number, y: number): NavPoint | null {
    const ground = this.ground;
    if (!ground) return null;

    const ring = (radius: number): NavPoint[] =>
      ESCAPE_DIRECTIONS.map(([dx, dy]) => ({ x: x + dx * radius, y: y + dy * radius })).filter(
        (point) =>
          point.x > 0 &&
          point.y > 0 &&
          point.x < this.mapWidth &&
          point.y < this.mapHeight &&
          ground.isWalkable(point.x, point.y)
      );

    const outside = ring(ESCAPE_TEST_RADIUS);
    const isFree = (from: NavPoint): boolean =>
      outside.some((to) => ground.findPath(from.x, from.y, to.x, to.y).complete);
    if (outside.length === 0 || isFree({ x, y })) return null;

    for (let radius = 2; radius < ESCAPE_TEST_RADIUS; radius += 1.5) {
      const exit = ring(radius).find(isFree);
      if (exit) return exit;
    }
    return null;
  }

  public hasObstacle(id: number): boolean {
    return this.ground?.hasObstacle(id) ?? false;
  }

  public addObstacle(id: number, x: number, y: number, width: number, height: number): void {
    this.ground?.addObstacle(id, x, y, width, height);
    this.water?.addObstacle(id, x, y, width, height);
  }

  public removeObstacle(id: number): void {
    this.ground?.removeObstacle(id);
    this.water?.removeObstacle(id);
  }

  public dispose(): void {
    this.ground?.destroy();
    this.water?.destroy();
    this.ground = null;
    this.water = null;
    this.groundHeights = null;
  }
}

export function getRecastNavigation(): RecastNavigation {
  return RecastNavigation.getInstance();
}
