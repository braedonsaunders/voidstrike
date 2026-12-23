/** Finding out what is under the mouse pointer. */

import type { Building } from '../components/Building';
import type { Health } from '../components/Health';
import type { Selectable } from '../components/Selectable';
import type { Transform } from '../components/Transform';
import type { IEntity, IWorldProvider } from '../ecs/IWorldProvider';
import { clamp } from '@/utils/math';
import { getModelRadius, getModelSize } from '@/data/models';

export interface ScreenProjection {
  toScreen: (x: number, y: number, height: number) => { x: number; y: number } | null;
  heightAt: (x: number, y: number) => number;
}

/** Small units stay clickable from far away. */
const MIN_UNIT_RADIUS_PX = 16;
const UNIT_SLACK = 1.25;
const RESOURCE_RADIUS = 1.3;
const UNIT_RANK = 3;
const BUILDING_RANK = 2;
/** Beyond this share of its size, a click is next to a unit rather than on it. */
const CLOSE_CALL = 0.75;
/** Differences in distance, as a share of the size, that nobody means by where they click. */
const EQUALLY_CLOSE = 0.12;
/** No corner of a building is further away than this many times its radius. */
const BOX_REACH = 3;

interface Point {
  x: number;
  y: number;
}

interface Candidate {
  entity: IEntity;
  rank: number;
  closeness: number;
  /** How far down on the screen it stands. */
  front: number;
}

interface Target {
  rank: number;
  radius: number;
  /** What there is to click reaches from here to there, in meters above the ground. */
  bottom: number;
  top: number;
  minPixels: number;
  /** Of a building, which is a box and not a pillar. */
  box?: { width: number; depth: number; bottom: number; top: number; roof: number };
}

/** Units come before the buildings they stand in front of, and those before resources. */
function describe(entity: IEntity): Target | null {
  const lift = entity.get<Selectable>('Selectable')?.visualHeight ?? 0;

  const unit = entity.get<{ unitId: string }>('Unit');
  if (unit) {
    const radius = Math.max(0.6, getModelRadius(unit.unitId)) * UNIT_SLACK;
    const { height } = getModelSize(unit.unitId);
    const [bottom, top] = [lift + height * 0.3, lift + height * 0.7];
    return { rank: UNIT_RANK, radius, bottom, top, minPixels: MIN_UNIT_RADIUS_PX };
  }
  const building = entity.get<Building>('Building');
  if (building) {
    const radius = Math.max(building.width, building.height) * 0.6;
    const { height } = getModelSize(building.buildingId);
    const [bottom, top] = [lift + height * 0.2, lift + height * 0.6];
    const box = {
      width: building.width,
      depth: building.height,
      bottom: lift,
      // Masts and towers are not as wide as the rest. Walls are what they seem
      top: lift + height * (building.width > 1 ? 0.6 : 1),
      roof: building.width > 1 ? 0.7 : 1,
    };
    return { rank: BUILDING_RANK, radius, bottom, top, minPixels: 0, box };
  }
  if (entity.has('Resource')) {
    return {
      rank: 1,
      radius: RESOURCE_RADIUS,
      bottom: 0.5,
      top: 0.5,
      minPixels: MIN_UNIT_RADIUS_PX,
    };
  }
  return null;
}

/** The entity shown at a point on the screen, or null. */
export function pickEntity(
  world: IWorldProvider,
  screenX: number,
  screenY: number,
  { toScreen, heightAt }: ScreenProjection,
  accept: (entity: IEntity) => boolean = () => true
): IEntity | null {
  let candidates: Candidate[] = [];

  for (const entity of world.getEntitiesWith('Transform')) {
    const target = describe(entity);
    if (!target || (candidates.length > 0 && target.rank < candidates[0].rank)) continue;
    if (entity.get<Health>('Health')?.isDead() || !accept(entity)) continue;

    const { x, y } = entity.get<Transform>('Transform')!;
    const ground = heightAt(x, y);
    const bottom = toScreen(x, y, ground + target.bottom);
    const top = toScreen(x, y, ground + target.top);
    const edge = toScreen(x + target.radius, y, ground + target.bottom);
    if (!bottom || !top || !edge) continue;

    const radius = Math.max(target.minPixels, Math.hypot(edge.x - bottom.x, edge.y - bottom.y));
    const pointer = { x: screenX, y: screenY };
    let closeness = getDistanceToLine(pointer, bottom, top) / radius;
    if (target.box && closeness < BOX_REACH) {
      const { width, depth, ...box } = target.box;
      const corners = [box.bottom, box.top].flatMap((height) =>
        [-0.5, 0.5].flatMap((i) =>
          [-0.5, 0.5].flatMap((j) => {
            const share = height > box.bottom ? box.roof : 1;
            return toScreen(x + i * width * share, y + j * depth * share, ground + height) ?? [];
          })
        )
      );
      if (corners.length === 8 && isInOutline(pointer, corners)) closeness = 0;
    }
    if (closeness > 1) continue;
    // Next to a unit, but right on a building, means the building
    const rank = target.rank === UNIT_RANK && closeness > CLOSE_CALL ? BUILDING_RANK : target.rank;
    if (candidates.length > 0 && rank < candidates[0].rank) continue;
    if (candidates.length > 0 && rank > candidates[0].rank) candidates = [];
    candidates.push({ entity, rank, closeness, front: bottom.y });
  }

  // Of several that are hit equally well, whoever stands in front hides the others
  const closest = Math.min(...candidates.map(({ closeness }) => closeness));
  return (
    candidates
      .filter(({ closeness }) => closeness <= closest + EQUALLY_CLOSE)
      .sort((a, b) => b.front - a.front)[0]?.entity ?? null
  );
}

/** Whether some of the points are on either side of every line through the pointer. */
function isInOutline(pointer: Point, points: readonly Point[]): boolean {
  const angles = points
    .map(({ x, y }) => Math.atan2(y - pointer.y, x - pointer.x))
    .sort((a, b) => a - b);
  return angles.every((angle, index) => {
    const next = angles[index + 1] ?? angles[0] + Math.PI * 2;
    return next - angle < Math.PI;
  });
}

function getDistanceToLine(point: Point, from: Point, to: Point): number {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const lengthSquared = dx * dx + dy * dy;
  const along =
    lengthSquared > 0
      ? clamp(((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared, 0, 1)
      : 0;
  return Math.hypot(point.x - from.x - dx * along, point.y - from.y - dy * along);
}
