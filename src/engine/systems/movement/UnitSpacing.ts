import type { Transform } from '../../components/Transform';
import type { Unit } from '../../components/Unit';
import type { Velocity } from '../../components/Velocity';
import {
  deterministicCos,
  deterministicMagnitude,
  deterministicSin,
} from '@/utils/DeterministicMath';

interface Body {
  transform: Transform;
  unit: Unit;
  velocity: Velocity;
}

interface Grid {
  queryRadius(x: number, y: number, radius: number, out?: number[]): number[];
}

/** Share of the space that two units need together which they always get. */
const PERSONAL_SPACE = 0.95;
/** Share of an overlap that is put right in one tick. */
const CORRECTION = 0.35;
/** Units give way at this share of their speed at most, so that it looks like a step aside. */
const GIVING_WAY = 0.7;
/** Those who are fighting hold their ground. */
const FIGHTING_WEIGHT = 0.25;
/** In meters. Less is not worth a move, and would never come to rest. */
const NOT_WORTH_IT = 0.004;
/** Whoever walks into somebody is turned aside this much, or both would be stuck. */
const SIDESTEP = 0.9;
/** Around the unit when two stand on exactly the same spot. */
const GOLDEN_ANGLE = 2.39996;

/** What a unit makes room for: others in the same crowd. */
type Crowd = 'miners' | 'others' | null;

/**
 * Workers pass through everything on their way to and from work, or they would block each
 * other. Those who stand at a crystal only make room for the others who do.
 */
function getCrowd({ state, isMining, targetX, path }: Unit): Crowd {
  // Those who wait for their turn stand there as well
  const isStanding = isMining || (targetX === null && path.length === 0);
  if (state === 'gathering') return isStanding ? 'miners' : null;
  return state === 'dead' || state === 'loaded' || state === 'building' ? null : 'others';
}

/** How easily a unit is moved aside. 0 for whatever stays where it is. */
function getWeight(unit: Unit): number {
  if (!unit.canMoveInCurrentMode() || unit.state === 'transforming') return 0;
  return unit.state === 'attacking' ? FIGHTING_WEIGHT : 1;
}

/**
 * UnitSpacing - Keeps units out of each other.
 *
 * Steering makes them go around each other, but forces can always cancel out. This looks at
 * where everybody ended up and moves those apart that overlap.
 */
export class UnitSpacing {
  private readonly nearby: number[] = [];
  private readonly shifts = new Map<number, { x: number; y: number }>();

  public update(
    bodies: ReadonlyMap<number, Body>,
    grid: Grid,
    dt: number,
    move: (id: number, body: Body, dx: number, dy: number) => void
  ): void {
    const { shifts } = this;
    shifts.clear();
    for (const [id, body] of bodies) {
      const weight = getWeight(body.unit);
      if (weight === 0) continue;
      const shift = this.getShift(id, body, weight, bodies, grid);
      if (shift) shifts.set(id, shift);
    }
    // Only now, so that the order does not matter
    for (const [id, { x, y }] of shifts) {
      const body = bodies.get(id)!;
      const distance = deterministicMagnitude(x, y);
      if (distance < NOT_WORTH_IT) continue;
      const share = Math.min(1, (body.unit.maxSpeed * GIVING_WAY * dt) / distance);
      move(id, body, x * share, y * share);
    }
  }

  private getShift(
    id: number,
    { unit, transform, velocity }: Body,
    weight: number,
    bodies: ReadonlyMap<number, Body>,
    grid: Grid
  ): { x: number; y: number } | null {
    const crowd = getCrowd(unit);
    if (!crowd) return null;
    let [shiftX, shiftY] = [0, 0];
    const { x, y } = transform;
    const radius = unit.collisionRadius;
    for (const otherId of grid.queryRadius(x, y, radius, this.nearby)) {
      if (otherId === id) continue;
      const other = bodies.get(otherId);
      if (!other || getCrowd(other.unit) !== crowd) continue;
      if (other.unit.isFlying !== unit.isFlying) continue;
      const needed = (radius + other.unit.collisionRadius) * PERSONAL_SPACE;
      const [dx, dy] = [x - other.transform.x, y - other.transform.y];
      const distance = deterministicMagnitude(dx, dy);
      if (distance >= needed) continue;

      const push = (needed - distance) * CORRECTION * (weight / (weight + getWeight(other.unit)));
      if (distance > 0.001) {
        const [awayX, awayY] = [dx / distance, dy / distance];
        shiftX += awayX * push;
        shiftY += awayY * push;
        const isInTheWay = velocity.x * awayX + velocity.y * awayY < 0;
        if (isInTheWay) {
          // Around it, on whichever side leads on
          const side = velocity.y * awayX - velocity.x * awayY < 0 ? -1 : 1;
          shiftX -= awayY * push * SIDESTEP * side;
          shiftY += awayX * push * SIDESTEP * side;
        }
      } else {
        const angle = id * GOLDEN_ANGLE;
        shiftX += deterministicCos(angle) * push;
        shiftY += deterministicSin(angle) * push;
      }
    }
    return shiftX === 0 && shiftY === 0 ? null : { x: shiftX, y: shiftY };
  }
}
