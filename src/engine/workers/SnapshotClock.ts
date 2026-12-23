/** How long arrivals are remembered. */
const WINDOW_MS = 2500;
/** After a longer break, such as a pause, what was before says nothing about now. */
const BREAK_MS = 600;
/** Fewer arrivals than this do not tell how fast the simulation runs. */
const FEWEST_ARRIVALS = 10;
/** Until then: 20 ticks per second. */
const USUAL_TICK_MS = 50;
/** States that are later than this hold up what is on the screen. */
const MOST_LATENESS_MS = 80;
/** Of the late states, this share may still be too late. */
const PUNCTUAL_SHARE = 0.95;
/** How quickly the clock is put right when it is off. */
const CORRECTION_MS = 400;
/** In ticks. Further off than this, it jumps. */
const TOO_FAR_OFF = 6;

/**
 * SnapshotClock - Tells which moment of the simulation to show.
 *
 * States arrive a bit too early or too late, because the worker, the browser and the
 * simulation all have their own rhythm. Showing each one when it arrives makes everything
 * move in jerks, which looks like blur. This clock runs evenly instead, just far enough
 * behind the simulation that the next state is nearly always there.
 */
export class SnapshotClock {
  private readonly arrivals: { tick: number; at: number }[] = [];
  private tick: number | null = null;
  private lastFrame = 0;

  public arrive(tick: number, now: number): void {
    const latest = this.arrivals.at(-1);
    if (latest && (tick < latest.tick || now - latest.at > BREAK_MS)) this.arrivals.length = 0;
    // A new match
    if (latest && tick < latest.tick) this.tick = null;
    if (latest?.tick === tick) return;
    this.arrivals.push({ tick, at: now });
    while (now - this.arrivals[0].at > WINDOW_MS) this.arrivals.shift();
  }

  /** Call once per frame. Returns the moment to show, in ticks. */
  public advance(now: number): number {
    const latest = this.arrivals.at(-1);
    if (!latest) return 0;
    const tickMs = this.getTickMs();
    const lateness = this.arrivals
      .map(({ tick, at }) => at - latest.at + (latest.tick - tick) * tickMs)
      .sort((a, b) => a - b);
    const earliest = lateness[0];
    const usual = lateness[Math.floor((lateness.length - 1) * PUNCTUAL_SHARE)];
    // To move from one state to the next, that one has to be there
    const delay = tickMs + Math.min(usual - earliest, MOST_LATENESS_MS);
    const wanted = latest.tick + (now - latest.at - earliest - delay) / tickMs;

    const elapsed = Math.max(0, now - this.lastFrame);
    this.lastFrame = now;
    const shown = this.tick;
    let next = wanted;
    if (shown !== null) {
      const expected = shown + elapsed / tickMs;
      const error = wanted - expected;
      if (Math.abs(error) < TOO_FAR_OFF) {
        next = expected + error * Math.min(1, elapsed / CORRECTION_MS);
      }
      next = Math.max(next, shown);
    }
    this.tick = Math.min(next, latest.tick);
    return this.tick;
  }

  /** Real time per tick, which is longer when the simulation cannot keep up. */
  private getTickMs(): number {
    if (this.arrivals.length < FEWEST_ARRIVALS) return USUAL_TICK_MS;
    const first = this.arrivals[0];
    const last = this.arrivals[this.arrivals.length - 1];
    return (last.at - first.at) / (last.tick - first.tick);
  }
}
