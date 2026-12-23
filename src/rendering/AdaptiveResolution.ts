/** Shares of the wanted width and height to draw, from the best to the last resort. */
const STEPS = [1, 0.85, 0.7, 0.58] as const;
/** Slower than this is visible. */
const TOO_SLOW_MS = 1000 / 52;
/** Frames to judge by. Long enough that one hiccup does not matter. */
const SAMPLE = 45;
/** After a change, the first frames say nothing about the others. */
const SETTLING = 20;
/** Longer breaks are something else, such as another tab in front. */
const LONGEST_FRAME_MS = 250;

/**
 * Draws fewer pixels when a machine cannot keep up. The temporal filter fills in most of
 * what is missing, so this is far less visible than a picture that stutters.
 */
export class AdaptiveResolution {
  private step = 0;
  private frames = -SETTLING;
  private total = 0;

  /** Call once per frame. Returns the new share when it changes, and null otherwise. */
  public measure(frameMs: number): number | null {
    if (frameMs > LONGEST_FRAME_MS || this.step === STEPS.length - 1) return null;
    this.frames++;
    if (this.frames <= 0) return null;
    this.total += frameMs;
    if (this.frames < SAMPLE) return null;

    const isTooSlow = this.total / this.frames > TOO_SLOW_MS;
    this.total = 0;
    this.frames = isTooSlow ? -SETTLING : 0;
    return isTooSlow ? STEPS[++this.step] : null;
  }
}
