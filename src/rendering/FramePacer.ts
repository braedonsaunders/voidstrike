import { AUTOMATIC_FPS } from '@/data/graphicsSettings';

/** Smooth, and more than twice as easy on a laptop as what its screen could show. */
const USUAL_FPS = 60;
/** For machines that hardly notice. */
const FAST_FPS = 120;
/** Steady is nicer to look at than sometimes fast, and stays cool. */
const TIRED_FPS = 30;
/** Nobody is playing, but somebody may be watching from another window. */
const UNFOCUSED_FPS = 30;
/** Screens are not exactly on time. */
const TOLERANCE_MS = 3;

/** How much a machine can take without effort. `AutoQuality` finds out. */
export type Stamina = 'tired' | 'usual' | 'strong';

const AUTOMATIC: Record<Stamina, number> = {
  tired: TIRED_FPS,
  usual: USUAL_FPS,
  strong: FAST_FPS,
};

/** How many frames to draw, given what the player has chosen. 0 for as many as possible. */
export function getFrameLimit(maxFPS: number, stamina: Stamina, hasFocus: boolean): number {
  const wanted = maxFPS === AUTOMATIC_FPS ? AUTOMATIC[stamina] : maxFPS;
  if (hasFocus) return wanted;
  return wanted === 0 ? UNFOCUSED_FPS : Math.min(wanted, UNFOCUSED_FPS);
}

/** Leaves out frames so evenly that nobody notices. */
export class FramePacer {
  private next = 0;

  /** Call for every frame the screen could show. Tells whether to draw this one. */
  public isDue(now: number, limit: number): boolean {
    if (limit <= 0) return true;
    const interval = 1000 / limit;
    if (now < this.next - TOLERANCE_MS) return false;
    // From when it should have been, or small delays would add up. After a break from now on
    this.next += interval;
    if (this.next < now) this.next = now + interval;
    return true;
  }
}
