/** Groups of things that not every view of the scene has to draw. */

/**
 * Simpler versions of what is in the scene, to cast shadows in their place. Only the
 * sun looks at this.
 */
export const SHADOW_LAYER = 1;

/**
 * Grass and pebbles. Light and motion are worked out from what is below them, so they
 * are left out where only shapes are drawn.
 */
export const COVER_LAYER = 2;
