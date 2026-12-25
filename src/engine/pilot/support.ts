/**
 * Whoever fights well in person gets help from above. Kills charge it, whichever unit they
 * were made with, and it hits the battle that everybody else fights, too.
 */

/** Health and shields of those who have to fall for one call. */
const COST = 620;
/** Nobody can call it further away than they can see. In meters. */
export const SUPPORT_REACH = 48;

export class PilotSupport {
  private readonly charges = new Map<string, number>();

  /** 0-1, with 1 for ready. */
  public get(playerId: string): number {
    return this.charges.get(playerId) ?? 0;
  }

  /** `worth` is what the one who fell could take. */
  public earn(playerId: string, worth: number): void {
    this.charges.set(playerId, Math.min(1, this.get(playerId) + worth / COST));
  }

  public spend(playerId: string): boolean {
    if (this.get(playerId) < 1) return false;
    this.charges.set(playerId, 0);
    return true;
  }
}

/** Places in a circle that fill it evenly, always the same ones. As shares of its radius. */
export function getPattern(count: number): readonly { x: number; y: number }[] {
  return PATTERN.slice(0, count);
}

/** From the inside out, but never two in a row next to each other. */
const PATTERN = [
  { x: 0, y: 0 },
  { x: 0.55, y: 0.15 },
  { x: -0.45, y: -0.4 },
  { x: 0.1, y: 0.65 },
  { x: 0.4, y: -0.6 },
  { x: -0.7, y: 0.25 },
  { x: 0.85, y: 0.45 },
  { x: -0.3, y: -0.85 },
  { x: -0.4, y: 0.8 },
  { x: 0.9, y: -0.3 },
];
