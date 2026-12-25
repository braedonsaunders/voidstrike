import type { MapData } from '@/data/maps/MapTypes';
import type { NavigationBlocker } from '@/data/maps/navmesh/generateWalkableNavmeshGeometry';
import { REEF_CLEARANCE } from '@/data/maps/navmesh/generateWaterNavmeshGeometry';
import { getDecorationBlockers } from '@/data/maps/simulationMap';
import { DEFAULT_AGENT_RADIUS } from '@/data/pathfinding.config';
import type { Vector } from '@/engine/pilot/aim';
import type { MovementDomain } from '@/engine/components/Unit';
import type { GetGround } from './pilotEntities';

/** Compared to the radius. */
const ROCK_HEIGHT = 1.3;
const CELL = 8;
const LARGEST = 4;

interface Blocker extends NavigationBlocker {
  isRock: boolean;
}

const getKey = (x: number, y: number): string => `${Math.floor(x / CELL)} ${Math.floor(y / CELL)}`;

/**
 * Rocks, trees and shores, for the prediction. The simulation knows them from its navigation
 * mesh. Without them, a car would drive into a rock and be dragged back out of it.
 */
export class Obstacles {
  private readonly blockers = new Map<string, Blocker[]>();

  constructor(
    private readonly map: Pick<MapData, 'terrain' | 'decorations'>,
    private readonly getHeightAt: GetGround
  ) {
    for (const decoration of map.decorations ?? []) {
      const [found] = getDecorationBlockers([decoration]);
      if (!found) continue;
      const blocker = { ...found, isRock: decoration.type.includes('rock') };
      const key = getKey(blocker.x, blocker.y);
      this.blockers.set(key, [...(this.blockers.get(key) ?? []), blocker]);
    }
  }

  /** How far away the nearest rock is that way, or `most`. Trees turn see-through instead. */
  public getClearance(from: Vector, to: Vector, most: number): number {
    const flat = to.x * to.x + to.z * to.z;
    if (flat < 1e-6) return most;
    let room = most;
    for (const { x, y, radius, isRock } of this.getClose(from.x, from.z)) {
      if (!isRock) continue;
      const [dx, dz] = [x - from.x, y - from.z];
      const middle = (dx * to.x + dz * to.z) / flat;
      const miss = Math.hypot(dx - to.x * middle, dz - to.z * middle);
      if (middle <= 0 || miss >= radius) continue;
      const enter = middle - Math.sqrt((radius * radius - miss * miss) / flat);
      const height = from.y + to.y * enter - this.getHeightAt(x, y);
      if (enter > 0 && height < radius * ROCK_HEIGHT) room = Math.min(room, enter);
    }
    return room;
  }

  /** Changes a step so that it leads around what is in the way. */
  public slideAround(
    x: number,
    y: number,
    step: { x: number; y: number },
    domain: MovementDomain
  ): void {
    if (domain === 'air') return;
    for (const { x: atX, y: atY, radius } of this.getClose(x, y)) {
      const reach = radius + (domain === 'water' ? REEF_CLEARANCE : DEFAULT_AGENT_RADIUS);
      const [dx, dy] = [x + step.x - atX, y + step.y - atY];
      const away = Math.hypot(dx, dy);
      // Whoever is already in there has to get out again
      if (away >= reach || away < 0.01 || away > Math.hypot(x - atX, y - atY)) continue;
      step.x += (dx / away) * (reach - away);
      step.y += (dy / away) * (reach - away);
    }
    if (!this.isFree(x, y, domain) || this.isFree(x + step.x, y + step.y, domain)) return;
    if (this.isFree(x + step.x, y, domain)) step.y = 0;
    else if (this.isFree(x, y + step.y, domain)) step.x = 0;
    else step.x = step.y = 0;
  }

  private *getClose(x: number, y: number): Generator<Blocker> {
    const keys = new Set<string>();
    for (const dx of [-LARGEST, LARGEST]) {
      for (const dy of [-LARGEST, LARGEST]) keys.add(getKey(x + dx, y + dy));
    }
    for (const key of keys) yield* this.blockers.get(key) ?? [];
  }

  /** Ships need deep water below them, and everybody else must not get into it. */
  private isFree(x: number, y: number, domain: MovementDomain): boolean {
    if (domain === 'amphibious') return true;
    const margin = DEFAULT_AGENT_RADIUS;
    return [-margin, margin].every((dx) =>
      [-margin, margin].every((dy) => {
        const feature = this.map.terrain[Math.floor(y + dy)]?.[Math.floor(x + dx)]?.feature;
        return (feature === 'water_deep') === (domain === 'water');
      })
    );
  }
}
