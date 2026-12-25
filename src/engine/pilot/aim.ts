/** Finding out what somebody looks at who stands on the battlefield. */

import type { Building } from '../components/Building';
import type { Health } from '../components/Health';
import type { Selectable } from '../components/Selectable';
import type { Transform } from '../components/Transform';
import type { Unit } from '../components/Unit';
import type { IEntity, IWorldProvider } from '../ecs/IWorldProvider';
import { getWeakSpot } from './skill';
import { getUnitLook } from '@/data/looks';
import { getAltitude, getModelSize, MODELS } from '@/data/models';

export interface Vector {
  x: number;
  y: number;
  z: number;
}

export interface AimResult {
  entity: IEntity | null;
  /** The place on the map in the crosshairs. */
  ground: { x: number; y: number };
  /** Where the line of sight ends, with y as the height. */
  point: Vector;
  distance: number;
  /** Whether it is the head of somebody who has one. */
  isHead: boolean;
}

/** Further away, nobody can tell things apart anyway. In meters. */
const SIGHT = 90;
/** Ground this close is no cover for those behind it. In meters. */
const LEDGE = 4;
const GROUND_STEP = 0.6;
/** Hands shake, and the mouse is not a rifle. In radians next to the target. */
const ASSIST = 0.022;
/** For those who have to get up close, and swing instead of aiming. */
const MELEE_CONE = 0.75;

/** Heads are small, but nobody should have to count pixels. Next to the line of sight. */
const HEAD_ASSIST = 0.007;

interface Shape {
  x: number;
  y: number;
  bottom: number;
  top: number;
  radius: number;
  /** Of buildings, which are boxes. */
  halfWidth: number;
  halfDepth: number;
}

export function getShape(
  entity: IEntity,
  getHeightAt: (x: number, y: number) => number
): Shape | null {
  const at = entity.get<Transform>('Transform');
  if (!at) return null;
  const { x, y } = at;
  const ground = getHeightAt(x, y);
  const unit = entity.get<{ unitId: string; isFlying: boolean; state: string }>('Unit');
  if (unit) {
    if (unit.state === 'dead' || unit.state === 'loaded') return null;
    const look = getUnitLook(unit);
    const { length, width, height } = getModelSize(look.modelId);
    const lift =
      look.raise +
      (unit.isFlying ? getAltitude(look.modelId) : Math.max(0, MODELS[look.modelId]?.hover ?? 0));
    const radius = Math.max(0.45, ((length + width) / 4) * look.scale * 1.05);
    return {
      x,
      y,
      bottom: ground + lift,
      top: ground + lift + height * look.scale,
      radius,
      halfWidth: 0,
      halfDepth: 0,
    };
  }
  const building = entity.get<Building>('Building');
  const lift = entity.get<Selectable>('Selectable')?.visualHeight ?? 0;
  if (building) {
    const { height } = getModelSize(building.buildingId);
    return {
      x,
      y,
      bottom: ground + lift,
      top: ground + lift + height * 0.85,
      radius: 0,
      halfWidth: building.width / 2,
      halfDepth: building.height / 2,
    };
  }
  if (!entity.has('Resource')) return null;
  return {
    x,
    y,
    bottom: ground,
    top: ground + 1.7,
    radius: 1.2,
    halfWidth: 0,
    halfDepth: 0,
  };
}

/** Where the head of a unit is, and how large, or null for those without one. */
export function getHead(
  entity: IEntity,
  getHeightAt: (x: number, y: number) => number
): (Vector & { radius: number }) | null {
  const at = entity.get<Transform>('Transform');
  const unit = entity.get<Unit>('Unit');
  const shape = unit && getShape(entity, getHeightAt);
  if (!at || !unit || !shape) return null;
  if (getWeakSpot(unit.unitId, unit.isBiological) !== 'head') return null;
  const { modelId, scale } = getUnitLook(unit);
  const { length } = getModelSize(modelId);
  const height = shape.top - shape.bottom;
  // Creatures carry it in front of them, and everybody on two legs on top
  const isUpright = MODELS[modelId]?.gait === undefined;
  const ahead = isUpright ? length * scale * 0.06 : length * scale * 0.36;
  return {
    x: at.x + Math.cos(at.rotation) * ahead,
    y: shape.bottom + height * (isUpright ? 0.89 : 0.62),
    z: at.y - Math.sin(at.rotation) * ahead,
    radius: height * (isUpright ? 0.12 : 0.24),
  };
}

function looksAt(from: Vector, to: Vector, head: Vector & { radius: number }): boolean {
  const [dx, dy, dz] = [head.x - from.x, head.y - from.y, head.z - from.z];
  const along = dx * to.x + dy * to.y + dz * to.z;
  if (along <= 0) return false;
  const miss = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - along * along));
  return miss <= head.radius + along * HEAD_ASSIST;
}

/** How far along the line of sight it hits an upright box, or null. */
function hitBox(from: Vector, to: Vector, shape: Shape): number | null {
  let enter = 0;
  let leave = SIGHT;
  const slabs = [
    [from.x, to.x, shape.x - shape.halfWidth, shape.x + shape.halfWidth],
    [from.z, to.z, shape.y - shape.halfDepth, shape.y + shape.halfDepth],
    [from.y, to.y, shape.bottom, shape.top],
  ] as const;
  for (const [origin, direction, low, high] of slabs) {
    if (Math.abs(direction) < 1e-6) {
      if (origin < low || origin > high) return null;
      continue;
    }
    const [a, b] = [(low - origin) / direction, (high - origin) / direction];
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  return enter <= leave ? enter : null;
}

/** How far along the line of sight it comes closest to an upright pillar, and by how much it misses. */
function passPillar(from: Vector, to: Vector, shape: Shape): { at: number; miss: number } | null {
  const [dx, dz] = [shape.x - from.x, shape.y - from.z];
  const flat = to.x * to.x + to.z * to.z;
  // Looking straight up or down
  const at = flat < 1e-6 ? 0 : (dx * to.x + dz * to.z) / flat;
  if (at < 0) return null;
  const aside = Math.hypot(dx - to.x * at, dz - to.z * at);
  const height = from.y + to.y * at;
  const above = Math.max(0, height - shape.top, shape.bottom - height);
  return { at, miss: Math.hypot(Math.max(0, aside - shape.radius), above) };
}

function findGround(
  from: Vector,
  to: Vector,
  getHeightAt: (x: number, y: number) => number,
  most: number
): number {
  let before = 0;
  for (let at = GROUND_STEP; at < most; at += GROUND_STEP + at * 0.02) {
    const isBelow = from.y + to.y * at < getHeightAt(from.x + to.x * at, from.z + to.z * at);
    if (isBelow) {
      let [near, far] = [before, at];
      for (let i = 0; i < 6; i++) {
        const middle = (near + far) / 2;
        const height = getHeightAt(from.x + to.x * middle, from.z + to.z * middle);
        if (from.y + to.y * middle < height) far = middle;
        else near = middle;
      }
      return far;
    }
    before = at;
  }
  return most;
}

/** Crystals and geysers. Workers walk between them, but no hull drives through. In meters. */
const RESOURCE_RADIUS = 1.15;

/** Leads around resources. Changes `to`, which is where somebody at `from` wants to be. */
export function keepOffResources(
  resources: Iterable<{ x: number; y: number }>,
  from: { x: number; y: number },
  to: { x: number; y: number },
  margin: number
): void {
  const reach = RESOURCE_RADIUS + margin;
  for (const at of resources) {
    if (Math.abs(to.x - at.x) > reach || Math.abs(to.y - at.y) > reach) continue;
    const [dx, dy] = [to.x - at.x, to.y - at.y];
    const away = Math.sqrt(dx * dx + dy * dy);
    const [bx, by] = [from.x - at.x, from.y - at.y];
    // Whoever is already in there has to get out again
    if (away >= reach || away < 0.01 || away * away > bx * bx + by * by) continue;
    to.x = at.x + (dx / away) * reach;
    to.y = at.y + (dy / away) * reach;
  }
}

/** How far away the ground or the nearest building is that way, or `most`. */
export function getClearance(
  world: IWorldProvider,
  from: Vector,
  /** Has to have a length of 1. */
  to: Vector,
  getHeightAt: (x: number, y: number) => number,
  most: number
): number {
  let room = findGround(from, to, getHeightAt, most);
  for (const entity of world.getEntitiesWith('Building')) {
    const at = entity.get<Transform>('Transform');
    if (!at || Math.hypot(at.x - from.x, at.y - from.z) > most + 8) continue;
    const shape = getShape(entity, getHeightAt);
    const hit = shape && hitBox(from, to, shape);
    // Whoever is inside, like a garrison, has to look out
    if (hit) room = Math.min(room, hit);
  }
  return room;
}

export function aim(
  world: IWorldProvider,
  from: Vector,
  /** Has to have a length of 1. */
  to: Vector,
  getHeightAt: (x: number, y: number) => number,
  options: {
    ownId: number;
    /** Those that a shot may curve towards a little. */
    isHostile: (entity: IEntity) => boolean;
    isHidden: (entity: IEntity) => boolean;
    /** Of blades and claws, or null for guns. */
    meleeReach: number | null;
  }
): AimResult {
  const ground = findGround(from, to, getHeightAt, SIGHT);
  let end = ground;
  // Whoever stands above a cliff cannot step up to its very edge and lean over
  const isLedge = ground < LEDGE;
  let hit: IEntity | null = null;
  /** Somebody on the same side. Nobody shoots their own, so what is behind them counts. */
  let friend: { entity: IEntity; at: number } | null = null;
  let near: { entity: IEntity; at: number; off: number } | null = null;
  let close: { entity: IEntity; at: number; score: number } | null = null;

  for (const entity of world.getEntitiesWith('Transform')) {
    if (entity.id === options.ownId || options.isHidden(entity)) continue;
    const health = entity.get<Health>('Health');
    if (health && health.current <= 0) continue;
    const shape = getShape(entity, getHeightAt);
    if (!shape) continue;
    const isBox = shape.halfWidth > 0;
    const away = Math.hypot(shape.x - from.x, shape.y - from.z);
    if (away > SIGHT + 5) continue;

    if (options.meleeReach !== null && options.isHostile(entity)) {
      const body = isBox ? Math.max(shape.halfWidth, shape.halfDepth) : shape.radius;
      const flat = Math.hypot(to.x, to.z) || 1;
      const along = ((shape.x - from.x) * to.x + (shape.y - from.z) * to.z) / flat;
      const facing = away < 0.01 ? 1 : along / away;
      if (away - body < options.meleeReach && (facing > MELEE_CONE || away < body + 0.5)) {
        const score = away - body - facing * 2;
        if (!close || score < close.score)
          close = { entity, at: Math.max(0.5, away - body), score };
      }
    }

    if (isBox) {
      const at = hitBox(from, to, shape);
      if (at !== null && at < end) {
        end = at;
        hit = entity;
      }
      continue;
    }
    const pass = passPillar(from, to, shape);
    if (!pass || pass.at > SIGHT) continue;
    const isFriend = entity.has('Unit') && !options.isHostile(entity);
    if (pass.miss <= 0 && isFriend) {
      if (!friend || pass.at < friend.at) friend = { entity, at: pass.at };
    } else if (
      pass.miss <= 0 &&
      (pass.at < end || (isLedge && !hit && options.isHostile(entity)))
    ) {
      end = pass.at;
      hit = entity;
    } else if (options.isHostile(entity)) {
      const off = pass.miss / Math.max(2, pass.at);
      if (off < ASSIST && (!near || off < near.off)) near = { entity, at: pass.at, off };
    }
  }

  // Close enough counts, unless something else is in the way
  if (near && (near.at < end + 0.5 || (isLedge && !hit)) && !(hit && options.isHostile(hit))) {
    hit = near.entity;
    end = near.at;
  }
  if (close && !(hit && options.isHostile(hit) && end < (options.meleeReach ?? 0))) {
    hit = close.entity;
    end = Math.min(end, close.at);
  }
  if (!hit && friend && friend.at < end) {
    hit = friend.entity;
    end = friend.at;
  }
  const point = { x: from.x + to.x * end, y: from.y + to.y * end, z: from.z + to.z * end };
  const head = hit && options.isHostile(hit) ? getHead(hit, getHeightAt) : null;
  const isHead = head !== null && looksAt(from, to, head);
  return { entity: hit, ground: { x: point.x, y: point.z }, point, distance: end, isHead };
}

/** Buildings and cliffs that somebody walks into. Takes away the part of a step that leads there. */
export function slideAlong(
  world: IWorldProvider,
  getHeightAt: (x: number, y: number) => number,
  radius: number,
  x: number,
  y: number,
  step: { x: number; y: number }
): void {
  const isBlocked = (toX: number, toY: number): boolean => {
    for (const entity of world.getEntitiesWith('Building')) {
      const building = entity.get<Building & { isLowered?: boolean }>('Building')!;
      if (building.isFlying || building.isLowered || entity.has('Wall')) continue;
      const at = entity.get<Transform>('Transform')!;
      const outsideX = Math.abs(toX - at.x) - building.width / 2;
      const outsideY = Math.abs(toY - at.y) - building.height / 2;
      if (outsideX >= radius || outsideY >= radius) continue;
      // Those already inside have to get out again
      const now = Math.max(
        Math.abs(x - at.x) - building.width / 2,
        Math.abs(y - at.y) - building.height / 2
      );
      if (Math.max(outsideX, outsideY) < now) return true;
    }
    const length = Math.hypot(toX - x, toY - y);
    if (length < 1e-4) return false;
    const [aheadX, aheadY] = [((toX - x) / length) * radius, ((toY - y) / length) * radius];
    return Math.abs(getHeightAt(x + aheadX, y + aheadY) - getHeightAt(x, y)) > radius * 1.6;
  };
  if (!isBlocked(x + step.x, y + step.y)) return;
  if (!isBlocked(x + step.x, y)) step.y = 0;
  else if (!isBlocked(x, y + step.y)) step.x = 0;
  else step.x = step.y = 0;
}
