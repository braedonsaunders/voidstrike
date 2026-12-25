/** Shares of the wanted width and height to draw, from the best to the last resort. */
const STEPS = [1, 0.88, 0.77, 0.67, 0.59] as const;
/** Slower than this is visible. */
const TOO_SLOW_MS = 1000 / 50;
/** This much longer than asked for is late. */
const LATE = 1.15;
/** Loading, compiling shaders and the first look at everything say nothing about later. */
const WARM_UP_MS = 6000;
/** After a change of resolution, for the same reason. */
const SETTLING_MS = 1500;
/** Time to judge by. */
const SAMPLE_MS = 2000;
/** Slow samples in a row that are more than a rough moment. */
const SLOW_SAMPLES = 2;
/** How long everything has to run well before trying more again. */
const PATIENCE_MS = 15_000;
const LONGEST_PATIENCE_MS = 240_000;
/** Longer breaks are something else, such as another tab in front. */
const LONGEST_FRAME_MS = 250;

/**
 * Draws fewer pixels while a machine cannot keep up, and more again when it can. The
 * temporal filter fills in most of what is missing, so this is less visible than a picture
 * that stutters.
 *
 * It goes by the frame in the middle: a few very slow ones are hiccups that a lower
 * resolution would not help against.
 */
export class AdaptiveResolution {
  private step = 0;
  private waiting = WARM_UP_MS;
  private frames: number[] = [];
  private sampled = 0;
  private slowSamples = 0;
  private wellFor = 0;
  private patience = PATIENCE_MS;
  /** Whether more is being tried out right now. */
  private isTrying = false;

  /**
   * Call once per frame. Returns the new share when it changes, and null otherwise. Frames
   * are not late if nobody has asked for more of them.
   */
  public measure(frameMs: number, frameLimit = 0): number | null {
    if (frameMs > LONGEST_FRAME_MS) return null;
    if (this.waiting > 0) {
      this.waiting -= frameMs;
      return null;
    }
    this.frames.push(frameMs);
    this.sampled += frameMs;
    if (this.sampled < SAMPLE_MS) return null;

    const middle = this.frames.sort((a, b) => a - b)[this.frames.length >> 1];
    const elapsed = this.sampled;
    this.frames = [];
    this.sampled = 0;
    const wanted = frameLimit > 0 ? (1000 / frameLimit) * LATE : 0;
    return middle > Math.max(TOO_SLOW_MS, wanted) ? this.slowDown() : this.recover(elapsed);
  }

  /** Start over, because something else about the picture has changed. */
  public reset(): void {
    this.step = 0;
    this.waiting = SETTLING_MS;
    this.frames = [];
    this.sampled = 0;
    this.slowSamples = 0;
    this.wellFor = 0;
    this.patience = PATIENCE_MS;
    this.isTrying = false;
  }

  private slowDown(): number | null {
    this.wellFor = 0;
    if (++this.slowSamples < SLOW_SAMPLES || this.step === STEPS.length - 1) return null;
    // It was too much, so the next attempt can wait longer
    if (this.isTrying) this.patience = Math.min(this.patience * 2, LONGEST_PATIENCE_MS);
    this.isTrying = false;
    return this.change(1);
  }

  private recover(elapsed: number): number | null {
    this.slowSamples = 0;
    this.wellFor += elapsed;
    if (this.step === 0 || this.wellFor < this.patience) return null;
    this.isTrying = true;
    return this.change(-1);
  }

  private change(by: 1 | -1): number {
    this.step += by;
    this.waiting = SETTLING_MS;
    this.slowSamples = 0;
    this.wellFor = 0;
    return STEPS[this.step];
  }
}
