/** How the body of a vehicle moves on its springs. Only for the eyes: nobody else sees it. */

const GRAVITY = 15;
/** Faster than this, a hull leaves the ground where it falls away. In meters per second. */
const FLIGHT_SPEED = 5.5;
const HIGHEST_JUMP_SPEED = 5;
/** Between the ground and the hull before it counts as in the air. In meters. */
const GAP = 0.12;
const GROUND_SECONDS = 0.055;
const ROLL_SECONDS = 0.13;
const SLIP_SECONDS = 0.08;
/** Radians for every meter per second, every second, to the side. */
const ROLL_PER_FORCE = 0.0052;
const MOST_ROLL = 0.17;
/** Less than this sideways is just tires at work. In meters per second. */
const SILENT_SLIP = 0.9;
const FULL_SLIP = 4.5;

const follow = (seconds: number, time: number): number => 1 - Math.exp(-seconds / time);
const clamp = (value: number, most: number): number => Math.max(-most, Math.min(most, value));

export interface VehicleMotion {
  /** In meters per second, along the hull and to its right. */
  along: number;
  aside: number;
  /** In radians per second. */
  spin: number;
  /** On water, where nothing jumps, and what is fast leans into turns. */
  isAfloat: boolean;
}

export class VehicleBody {
  public height = 0;
  public roll = 0;
  /** How much it slides, 0-1. */
  public slip = 0;
  public isAirborne = false;
  private climb = 0;
  private lastGround = 0;

  public reset(ground: number): void {
    this.height = this.lastGround = ground;
    this.roll = this.slip = this.climb = 0;
    this.isAirborne = false;
  }

  /** Returns how hard it has just come down, 0-1. */
  public update(ground: number, motion: VehicleMotion, seconds: number): number {
    const { along, aside, spin, isAfloat } = motion;
    const force = along * spin * ROLL_PER_FORCE;
    const roll = clamp(isAfloat ? force * 1.4 : -force, MOST_ROLL);
    this.roll += (roll - this.roll) * follow(seconds, ROLL_SECONDS);
    const slip = Math.min(1, Math.max(0, Math.abs(aside) - SILENT_SLIP) / FULL_SLIP);
    this.slip += (slip - this.slip) * follow(seconds, SLIP_SECONDS);

    const rise = (ground - this.lastGround) / Math.max(seconds, 0.001);
    this.lastGround = ground;
    if (this.isAirborne) {
      this.climb -= GRAVITY * seconds;
      this.height += this.climb * seconds;
      if (this.height > ground) return 0;
      const impact = Math.min(1, Math.max(0, rise - this.climb) / 8);
      this.isAirborne = false;
      this.height = ground;
      this.climb = 0;
      return impact;
    }
    // It wants to go on the way it went, and the ground may not
    const next = this.height + (this.climb - GRAVITY * seconds) * seconds;
    if (!isAfloat && Math.abs(along) > FLIGHT_SPEED && next > ground + GAP) {
      this.isAirborne = true;
      this.climb = Math.min(HIGHEST_JUMP_SPEED, this.climb);
      this.height = next;
      return 0;
    }
    this.climb += (Math.max(0, rise) - this.climb) * follow(seconds, 0.09);
    this.height += (ground - this.height) * follow(seconds, GROUND_SECONDS);
    return 0;
  }
}
