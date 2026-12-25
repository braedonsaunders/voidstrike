/**
 * What happens when somebody drives into another unit. From above, units politely make room
 * for each other. A tank that somebody drives does not wait for that, but it must not go
 * through anybody either.
 */

export interface Hull {
  x: number;
  y: number;
  radius: number;
}

export interface Contact {
  /** From the one who drives to the other, with a length of 1. */
  awayX: number;
  awayY: number;
  /** How far each of them has to move, in meters. */
  own: number;
  other: number;
}

/** Models are longer than they are wide, so circles may overlap a little. */
const CLOSENESS = 0.88;
/** Whoever is smaller than this share of it is just shoved aside. */
const LIGHT = 0.8;

export const isLighter = (other: number, own: number): boolean => other < own * LIGHT;

/** Null if they do not touch. */
export function findContact(own: Hull, other: Hull): Contact | null {
  const [dx, dy] = [other.x - own.x, other.y - own.y];
  const needed = (own.radius + other.radius) * CLOSENESS;
  const distance = Math.sqrt(dx * dx + dy * dy);
  if (distance >= needed || distance < 0.001) return null;
  const overlap = needed - distance;
  const heavy = other.radius * other.radius;
  const share = isLighter(other.radius, own.radius) ? 0 : heavy / (heavy + own.radius * own.radius);
  return {
    awayX: dx / distance,
    awayY: dy / distance,
    own: overlap * share,
    other: overlap * (1 - share),
  };
}

/** Takes away the part of its speed that leads into the other one. */
export function deflect(
  velocity: { x: number; y: number },
  { awayX, awayY, own, other }: Contact
): void {
  const into = velocity.x * awayX + velocity.y * awayY;
  if (into <= 0) return;
  const lost = into * (own / (own + other));
  velocity.x -= awayX * lost;
  velocity.y -= awayY * lost;
}
