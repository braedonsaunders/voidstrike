import { getSteering } from '@/data/piloting';
import { dash } from './skill';
import { bump, normalizeAngle, steer, type Course, type Motion } from './steering';

/** What the simulation has published about the unit. */
export interface PilotReport {
  tick: number;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  rotation: number;
  /** The last input it has heard of. */
  sequence: number | null;
}

interface Step {
  at: number;
  dx: number;
  dy: number;
  rotation: number;
}

const TICK_MS = 50;
/** Until the first answer. */
const USUAL_DELAY_MS = 110;
const MOST_DELAY_MS = 1200;
/** How quickly differences are put right. Slower is smoother, but further off. */
const CORRECTION_SECONDS = 0.11;
/**
 * Nor faster than this, in meters per second and as a share of its speed. When news is late,
 * the view would hop.
 */
const CORRECTION_SPEED = { least: 1.2, share: 0.55 };
/** Further off than this it has jumped, by an ability. */
const JUMP = 3.5;
const HISTORY_MS = 1600;
/** Below this share of the expected way, something is in the way. */
const BLOCKED = 0.8;

/**
 * PilotPrediction - Where a unit is right now that somebody steers from this screen.
 *
 * The simulation answers a tenth of a second later, or more when others play along. This
 * moves on by the same rules without waiting, and when the answer comes, it is compared
 * with where the unit was predicted to be at that time.
 */
export class PilotPrediction {
  public x: number;
  public y: number;
  public readonly motion: Motion;
  private readonly steps: Step[] = [];
  private readonly sentAt = new Map<number, number>();
  private delay = USUAL_DELAY_MS;
  private lastTick = -1;
  private steadySince = 0;
  private lastInput = '';
  private isDriving = false;
  private readonly error = { x: 0, y: 0, rotation: 0 };

  constructor(
    x: number,
    y: number,
    rotation: number,
    /** Keeps it from running into what does not move. Changes the step. */
    private readonly collide: (x: number, y: number, step: { x: number; y: number }) => void
  ) {
    this.x = x;
    this.y = y;
    this.motion = { velocityX: 0, velocityY: 0, rotation, spin: 0 };
  }

  /** How long it takes for an input to show in what the simulation publishes. */
  public getDelay(): number {
    return this.delay;
  }

  public recordInput(sequence: number, now: number): void {
    this.sentAt.set(sequence, now);
  }

  public move(
    unit: { unitId: string; isFlying: boolean; speed: number; acceleration: number },
    course: Course,
    /** Share of its speed. */
    pace: number,
    canMove: boolean,
    now: number,
    seconds: number,
    /** Which way it gets out of the way right now. */
    dodge: { x: number; y: number } | null = null
  ): void {
    const spec = getSteering(unit.unitId, unit.isFlying, unit.speed * pace, unit.acceleration);
    this.isDriving = spec.drive !== null;
    const { moveX, moveY, throttle, rudder } = course;
    const key = [moveX, moveY, throttle, rudder].map((part) => part.toFixed(2)).join();
    if (key !== this.lastInput) {
      this.lastInput = key;
      this.steadySince = now;
    }
    if (canMove) steer(this.motion, course, spec, seconds);
    else this.motion.velocityX = this.motion.velocityY = this.motion.spin = 0;
    if (dodge && canMove) dash(this.motion, spec.kind, spec.speed, dodge.x, dodge.y, seconds);

    const step = { x: this.motion.velocityX * seconds, y: this.motion.velocityY * seconds };
    const wanted = Math.hypot(step.x, step.y);
    this.collide(this.x, this.y, step);
    if (this.isDriving && wanted > 0) {
      bump(this.motion, Math.min(1, Math.hypot(step.x, step.y) / wanted));
    }
    this.steps.push({ at: now, dx: step.x, dy: step.y, rotation: this.motion.rotation });
    while (this.steps.length > 0 && now - this.steps[0].at > HISTORY_MS) this.steps.shift();

    const off = Math.hypot(this.error.x, this.error.y);
    const going = Math.hypot(this.motion.velocityX, this.motion.velocityY);
    const most = (CORRECTION_SPEED.least + going * CORRECTION_SPEED.share + off * 2) * seconds;
    const share = Math.min(1 - Math.exp(-seconds / CORRECTION_SECONDS), most / Math.max(off, 1e-6));
    this.x += step.x + this.error.x * share;
    this.y += step.y + this.error.y * share;
    this.error.x -= this.error.x * share;
    this.error.y -= this.error.y * share;
    if (this.isDriving) {
      this.motion.rotation += this.error.rotation * share;
      this.error.rotation -= this.error.rotation * share;
    }
  }

  /** Compares with what the simulation says. Returns how far it was off, in meters. */
  public learn(report: PilotReport, now: number): number {
    if (report.tick === this.lastTick) return 0;
    this.lastTick = report.tick;
    this.measureDelay(report.sequence, now);

    const heard = now - this.delay;
    let aheadX = 0;
    let aheadY = 0;
    let expectedX = 0;
    let expectedY = 0;
    let rotation = report.rotation;
    for (const { at, dx, dy, rotation: turned } of this.steps) {
      if (at > heard) {
        aheadX += dx;
        aheadY += dy;
      } else {
        rotation = turned;
        if (at > heard - TICK_MS) {
          expectedX += dx;
          expectedY += dy;
        }
      }
    }

    // Held up by something nobody here knows of: go on the way it really moves
    const isSteady = now - this.steadySince > this.delay + TICK_MS * 2;
    const expected = Math.hypot(expectedX, expectedY);
    if (isSteady && expected > 0.02) {
      const actualX = report.x - report.prevX;
      const actualY = report.y - report.prevY;
      const along = (actualX * expectedX + actualY * expectedY) / (expected * expected);
      if (along < BLOCKED) {
        const ticks = this.delay / TICK_MS;
        aheadX = actualX * ticks;
        aheadY = actualY * ticks;
        // No faster than it really is. It may have glanced off, and go on somewhere else
        const share = Math.hypot(actualX, actualY) / expected;
        if (this.isDriving) bump(this.motion, Math.min(1, share));
      }
    }

    const offX = report.x + aheadX - this.x;
    const offY = report.y + aheadY - this.y;
    const off = Math.hypot(offX, offY);
    if (off > JUMP) {
      this.x += offX;
      this.y += offY;
      this.error.x = this.error.y = 0;
      this.steps.length = 0;
    } else {
      this.error.x = offX;
      this.error.y = offY;
    }
    this.error.rotation = normalizeAngle(report.rotation - rotation);
    return off;
  }

  private measureDelay(sequence: number | null, now: number): void {
    if (sequence === null) return;
    const sent = this.sentAt.get(sequence);
    if (sent !== undefined) {
      const sample = Math.min(now - sent, MOST_DELAY_MS);
      // Quick to grow, slow to shrink: too little makes everything stutter
      this.delay += (sample - this.delay) * (sample > this.delay ? 0.2 : 0.06);
    }
    for (const id of this.sentAt.keys()) if (id <= sequence) this.sentAt.delete(id);
  }
}
