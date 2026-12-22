/**
 * Where everything sits in the console, in pixels on a screen of 1920 by 1080. The
 * paintings in `public/ui` have openings at exactly these places, so change both or none.
 */
export const DESIGN_WIDTH = 1920;
export const DESIGN_HEIGHT = 1080;
export const CONSOLE_HEIGHT = 320;

/** The ends keep their shape. Only what is between them gets longer on wide screens. */
export const LEFT_END = 420;
export const RIGHT_END = 680;

interface Opening {
  /** Distance from the left edge of the screen, or from the right one. */
  left?: number;
  right?: number;
  width?: number;
  top: number;
  height: number;
}

export const OPENINGS = {
  minimap: { left: 26, width: 224, top: 70, height: 224 },
  info: { left: 300, right: 560, top: 168, height: 126 },
  portrait: { right: 374, width: 150, top: 120, height: 174 },
  commands: { right: 26, width: 314, top: 106, height: 188 },
} as const satisfies Record<string, Opening>;

const MIN_SCALE = 0.6;
const MAX_SCALE = 1.7;

/** The console takes the same share of every screen, but stays readable on small ones. */
export function getConsoleScale(screenWidth: number, screenHeight: number): number {
  const fit = Math.min(screenWidth / DESIGN_WIDTH, screenHeight / DESIGN_HEIGHT);
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, fit));
}
