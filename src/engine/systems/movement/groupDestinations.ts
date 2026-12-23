import type { RecastNavigation } from '../../pathfinding/RecastNavigation';
import type { Transform } from '../../components/Transform';
import type { Unit } from '../../components/Unit';
import { deterministicMagnitude, deterministicSqrt } from '@/utils/DeterministicMath';

export interface Traveler {
  id: number;
  unit: Unit;
  transform: Transform;
}

interface Point {
  x: number;
  y: number;
}

/** Room between two units that stand next to each other, in meters. */
const GAP = 0.15;
/** Height of a row of a honeycomb, whose cells are 1 wide. */
const ROW_HEIGHT = 0.866;
/** Places are looked for in this many times the area that a group needs. */
const SPARE_ROOM = 5;
/** Closer than this share of the usual distance, two places are one. */
const TOO_CLOSE = 0.85;

/**
 * Where each unit of a group ends up when all of them are sent to one point: next to each
 * other around it, like in a honeycomb. Whoever is in front goes to the far side, so that
 * nobody has to push through the others.
 */
export function getGroupDestinations(
  travelers: readonly Traveler[],
  target: Point,
  recast: RecastNavigation
): Map<number, Point> {
  const destinations = new Map<number, Point>();
  const layers = new Map<string, Traveler[]>();
  for (const traveler of travelers) {
    const { unit } = traveler;
    const layer = unit.isFlying ? 'air' : unit.movementDomain;
    layers.set(layer, [...(layers.get(layer) ?? []), traveler]);
  }
  for (const layer of layers.values()) assignPlaces(layer, target, recast, destinations);
  return destinations;
}

function assignPlaces(
  travelers: readonly Traveler[],
  target: Point,
  recast: RecastNavigation,
  destinations: Map<number, Point>
): void {
  const { unit } = travelers[0];
  const domain = unit.isFlying ? 'air' : unit.movementDomain;
  const isReady = recast.isReady();
  const middle =
    !isReady || recast.isWalkable(target.x, target.y, domain)
      ? target
      : recast.findNearestPoint(target.x, target.y, domain);
  if (!middle) return;

  // The largest units around the middle, smaller ones outside
  const sizes = new Map<number, Traveler[]>();
  for (const traveler of travelers) {
    const radius = traveler.unit.collisionRadius;
    sizes.set(radius, [...(sizes.get(radius) ?? []), traveler]);
  }
  let taken = 0;
  for (const [radius, group] of [...sizes].sort(([a], [b]) => b - a)) {
    const spacing = radius * 2 + GAP;
    const places = findPlaces(group.length, spacing, taken, middle, (place) => {
      if (!isReady || domain === 'air') return place;
      // Not on the other side of a cliff
      return recast.move(middle.x, middle.y, place.x, place.y, domain);
    });
    for (const { x, y } of places) {
      taken = Math.max(taken, deterministicMagnitude(x - middle.x, y - middle.y) + radius);
    }
    distribute(group, places, middle, destinations);
  }
}

/** The closest places around the middle that are free, `from` meters away or more. */
function findPlaces(
  count: number,
  spacing: number,
  from: number,
  middle: Point,
  reach: (place: Point) => Point
): Point[] {
  const inner = from > 0 ? from + spacing / 2 : 0;
  const outer = inner + spacing * (1 + Math.ceil(deterministicSqrt((count * SPARE_ROOM) / 3)));
  const rows = Math.ceil(outer / (spacing * ROW_HEIGHT));
  const columns = Math.ceil(outer / spacing) + 1;
  const candidates: (Point & { distance: number })[] = [];
  for (let row = -rows; row <= rows; row++) {
    for (let column = -columns; column <= columns; column++) {
      const x = (column + (row % 2 === 0 ? 0 : 0.5)) * spacing;
      const y = row * ROW_HEIGHT * spacing;
      const distance = deterministicMagnitude(x, y);
      if (distance >= inner && distance <= outer) candidates.push({ x, y, distance });
    }
  }
  candidates.sort((a, b) => a.distance - b.distance || a.y - b.y || a.x - b.x);

  const places: Point[] = [];
  for (const { x, y } of candidates) {
    if (places.length === count) break;
    const place = reach({ x: middle.x + x, y: middle.y + y });
    const isFree = places.every(
      (other) => deterministicMagnitude(other.x - place.x, other.y - place.y) > spacing * TOO_CLOSE
    );
    if (isFree) places.push(place);
  }
  // A crowded spot: the rest stops where it is stopped
  while (places.length < count) places.push({ x: middle.x, y: middle.y });
  return places;
}

/** Gives everybody a place in the row and column that they already have in the group. */
function distribute(
  group: readonly Traveler[],
  places: readonly Point[],
  middle: Point,
  destinations: Map<number, Point>
): void {
  let [x, y] = [0, 0];
  for (const { transform } of group) {
    x += transform.x / group.length;
    y += transform.y / group.length;
  }
  const length = deterministicMagnitude(middle.x - x, middle.y - y) || 1;
  const [aheadX, aheadY] = [(middle.x - x) / length, (middle.y - y) / length];
  const ahead = (point: Point): number => point.x * aheadX + point.y * aheadY;
  const aside = (point: Point): number => point.y * aheadX - point.x * aheadY;

  const travelers = [...group].sort(
    (a, b) => ahead(b.transform) - ahead(a.transform) || a.id - b.id
  );
  const sorted = places.map((place, index) => ({ place, index }));
  sorted.sort((a, b) => ahead(b.place) - ahead(a.place) || a.index - b.index);

  const perRow = Math.max(1, Math.ceil(deterministicSqrt(group.length)));
  for (let start = 0; start < group.length; start += perRow) {
    const row = travelers.slice(start, start + perRow);
    const rowPlaces = sorted.slice(start, start + perRow);
    row.sort((a, b) => aside(a.transform) - aside(b.transform) || a.id - b.id);
    rowPlaces.sort((a, b) => aside(a.place) - aside(b.place) || a.index - b.index);
    row.forEach(({ id }, i) => destinations.set(id, rowPlaces[i].place));
  }
}
