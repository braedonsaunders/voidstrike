/** Numbers that several parts of the graphics share. */

/** Camera of a strategy game: it looks down more steeply the farther away it is. */
export const CAMERA = {
  /** Minimum zoom distance (closest to ground) */
  MIN_ZOOM: 18,
  /** Maximum zoom distance (furthest from ground) */
  MAX_ZOOM: 72,
  /** Shows a base and its surroundings, about 24 meters from top to bottom */
  INITIAL_ZOOM: 42,
  /** Camera pan speed (units per second) */
  PAN_SPEED: 60,
  /** Mouse wheel zoom speed multiplier */
  ZOOM_SPEED: 5,
  /** Middle mouse rotation speed */
  ROTATION_SPEED: 2,
  /** Edge scroll pan speed (units per second) */
  EDGE_SCROLL_SPEED: 48,
  /** For matches, where the console covers the lower part of the screen. */
  CONSOLE_VIEW_SHIFT: 0.055,
  /** Pixels from screen edge to trigger scroll */
  EDGE_SCROLL_THRESHOLD: 16,
  /** Boundary padding for map edges */
  BOUNDARY_PADDING: 10,
  /** In degrees. Narrow like a telephoto lens, so that units keep their shape at the edges. */
  FOV: 32,
  /** Near clipping plane. The farther away, the more exact are depths, which effects compare. */
  NEAR_PLANE: 4,
  /** Far clipping plane */
  FAR_PLANE: 300,
  /** Pitch when zoomed in, where the sides of buildings are visible */
  MIN_PITCH: 0.62,
  /** Pitch when zoomed out (more top-down view) */
  MAX_PITCH: 1.12,
  /** Pitch clamp minimum to prevent looking straight ahead */
  PITCH_CLAMP_MIN: 0.15,
  /** Pitch clamp maximum to prevent looking straight down */
  PITCH_CLAMP_MAX: Math.PI / 2 - 0.1,
  /** Manual pitch offset range (middle mouse drag) */
  MANUAL_PITCH_OFFSET_MIN: -0.5,
  MANUAL_PITCH_OFFSET_MAX: 0.5,
  /** Smooth zoom interpolation factor (higher = faster) */
  ZOOM_LERP_FACTOR: 8,
  /** View half-size factor for pan clamping */
  VIEW_HALF_SIZE_FACTOR: 0.2,
  /** Minimum height above terrain */
  MIN_TERRAIN_CLEARANCE: 2,
  /** Zoom delta multiplier from wheel */
  WHEEL_ZOOM_MULTIPLIER: 0.08,
  /** Distance on the ground between tests when looking for what the mouse points at */
  RAYCAST_STEP: 1,
  /** Times the last of those steps is halved */
  RAYCAST_REFINEMENTS: 8,
  /** How quickly the view adjusts to high and low ground */
  GROUND_FOLLOW_FACTOR: 4,
} as const;

export const DEFAULT_CAMERA_CONFIG = {
  minZoom: CAMERA.MIN_ZOOM,
  maxZoom: CAMERA.MAX_ZOOM,
  panSpeed: CAMERA.PAN_SPEED,
  zoomSpeed: CAMERA.ZOOM_SPEED,
  rotationSpeed: CAMERA.ROTATION_SPEED,
  edgeScrollSpeed: CAMERA.EDGE_SCROLL_SPEED,
  edgeScrollThreshold: CAMERA.EDGE_SCROLL_THRESHOLD,
  boundaryPadding: CAMERA.BOUNDARY_PADDING,
  viewShift: 0,
} as const;

/** Cells per side of the pieces the ground is drawn in, which are culled one by one. */
export const TERRAIN_CHUNK_SIZE = 32;

/** Radius of a tree trunk that units have to walk around, for a tree of normal size. */
export const TREE_COLLISION_RADIUS = 0.8;

/** What is drawn later covers what was drawn before. Only matters for transparent things. */
export const RENDER_ORDER = {
  /** Selection rings and ground effects */
  GROUND_EFFECT: 5,
  /** Scorch marks and impacts */
  GROUND_DECAL: 15,
  /**
   * Solid things are drawn from front to back, so that nothing is lit that ends up covered:
   * first what somebody holds in front of their eyes, then units, scenery and the ground.
   */
  HANDS: -30,
  UNIT: -20,
  SCENERY: -10,
  /** Fire, smoke and tracers */
  GLOW: 90,
  /** Health bars and labels */
  UI: 100,
} as const;
