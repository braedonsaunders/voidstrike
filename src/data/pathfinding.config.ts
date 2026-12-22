/**
 * PathfindingConfig - Centralized pathfinding configuration
 *
 * SINGLE SOURCE OF TRUTH for all pathfinding parameters.
 * Both the game's Recast Navigation and the editor's validation
 * use these values to ensure consistency.
 *
 * IMPORTANT: If you change these values, both game pathfinding
 * and editor validation will update automatically.
 */

// =============================================================================
// CORE PATHFINDING PARAMETERS
// =============================================================================

/**
 * Maximum height a unit can step up in a single movement.
 * Units of: world height (not elevation)
 *
 * This controls:
 * - Whether units can walk between adjacent terrain cells
 * - Ramp traversability (ramps must have slope < this per cell)
 * - Cliff blocking (cliffs have height difference >> this)
 *
 * Value: 2.0 is very permissive to ensure ramp connectivity.
 * Cliffs are blocked by terrain type, not height difference.
 */
export const WALKABLE_CLIMB = 2.0;

/**
 * Maximum height change per cell for ramp boundary smoothing.
 * Must equal WALKABLE_CLIMB to ensure navmesh polygon connectivity.
 *
 * For cardinal neighbors (distance 1): max change = WALKABLE_CLIMB
 * For diagonal neighbors (distance √2): max change = WALKABLE_CLIMB * √2
 */
export const RAMP_SMOOTHING_MAX_CARDINAL = WALKABLE_CLIMB;
export const RAMP_SMOOTHING_MAX_DIAGONAL = WALKABLE_CLIMB * Math.SQRT2;

/**
 * Number of smoothing passes for ramp boundary height propagation.
 * More passes = smoother transitions over larger areas.
 */
export const RAMP_SMOOTHING_PASSES = 25;

/**
 * Maximum slope angle units can walk on (degrees).
 * Recast uses this to reject near-vertical surfaces.
 *
 * Value: 75° is very permissive to ensure all ramps are traversable.
 * Only near-vertical cliff faces will be rejected.
 */
export const WALKABLE_SLOPE_ANGLE = 75;

/**
 * Minimum clearance height required for units to pass.
 * Units of: world height
 */
export const WALKABLE_HEIGHT = 2.0;

/**
 * Agent collision radius for pathfinding.
 * Paths maintain this clearance from obstacles.
 * Units of: world units
 *
 * Set wide enough that units following navmesh paths won't need
 * additional steering forces to avoid clipping buildings.
 */
export const WALKABLE_RADIUS = 0.8;

/**
 * Cell size for navmesh generation.
 * Smaller = more precise but more memory.
 * Units of: world units
 */
export const NAVMESH_CELL_SIZE = 0.5;

/**
 * Cell height for navmesh generation.
 * Finer vertical precision for better cliff edge detection.
 * Units of: world height
 */
export const NAVMESH_CELL_HEIGHT = 0.2;

/**
 * Maximum error allowed when simplifying navmesh edges.
 * Tighter = more accurate cliff edges
 */
export const MAX_SIMPLIFICATION_ERROR = 0.5;

/**
 * Tile size for tiled navmesh generation.
 * Larger = fewer tiles = less memory
 */
export const TILE_SIZE = 32;

/**
 * Expected layers per tile for multi-level terrain.
 */
export const EXPECTED_LAYERS_PER_TILE = 4;

/**
 * Maximum dynamic obstacles (buildings) supported.
 */
export const MAX_OBSTACLES = 512;

// =============================================================================
// TERRAIN CONVERSION
// =============================================================================

/**
 * Conversion factor from terrain elevation (0-255) to world height.
 * elevation * ELEVATION_TO_HEIGHT_FACTOR = world height
 *
 * With this factor:
 * - Elevation 0 = height 0
 * - Elevation 255 = height 10.2
 */
export const ELEVATION_TO_HEIGHT_FACTOR = 0.04;

/**
 * Convert terrain elevation (0-255) to world height.
 */
export function elevationToHeight(elevation: number): number {
  return elevation * ELEVATION_TO_HEIGHT_FACTOR;
}

// =============================================================================
// DERIVED VALUES (for validation and terrain analysis)
// =============================================================================

/**
 * Maximum elevation difference for walkable traversal (without ramp).
 * Derived from: WALKABLE_CLIMB / ELEVATION_TO_HEIGHT_FACTOR
 *
 * Using slightly conservative value (-2) to account for
 * navmesh cell sampling and floating-point precision.
 */
export const WALKABLE_CLIMB_ELEVATION = Math.floor(WALKABLE_CLIMB / ELEVATION_TO_HEIGHT_FACTOR) - 2;

/**
 * Elevation difference that triggers cliff wall generation in terrain.
 * This is higher than WALKABLE_CLIMB_ELEVATION because we want walls
 * generated at real cliff boundaries, not every small step.
 *
 * Set to 2x the walkable climb to ensure walls exist where needed.
 */
export const CLIFF_WALL_THRESHOLD_ELEVATION = 40;

/**
 * Elevation threshold for ramp-terrain boundary height calculation.
 * When ramp and non-ramp cells at a vertex differ by less than this,
 * use MAX elevation to ensure smooth connection. When greater,
 * the boundary is treated as a cliff edge.
 *
 * Set to WALKABLE_CLIMB / ELEVATION_TO_HEIGHT_FACTOR = 20 elevation units = 0.8 height
 */
export const RAMP_BOUNDARY_ELEVATION_THRESHOLD = Math.floor(WALKABLE_CLIMB / ELEVATION_TO_HEIGHT_FACTOR);

// =============================================================================
// AGENTS
// =============================================================================

/**
 * Default agent radius.
 */
export const DEFAULT_AGENT_RADIUS = 0.5;

// =============================================================================
// CONFIG OBJECTS (for libraries that need object format)
// =============================================================================

/**
 * Agent dimensions converted to voxels.
 *
 * CRITICAL: Recast's `walkableClimb`, `walkableHeight` and `walkableRadius` are
 * measured in VOXELS (`ch` for vertical values, `cs` for horizontal), not world
 * units. Passing the world-unit constants straight through shrinks the climb
 * limit from 2.0 to 0.4 world units, which turns ramps into cliffs and seals
 * every elevated base off from the rest of the map.
 *
 * Climb rounds down so cliffs stay impassable; height and radius round up so
 * clearance is never smaller than configured.
 */
export const WALKABLE_CLIMB_VOXELS = Math.floor(WALKABLE_CLIMB / NAVMESH_CELL_HEIGHT);
export const WALKABLE_HEIGHT_VOXELS = Math.ceil(WALKABLE_HEIGHT / NAVMESH_CELL_HEIGHT);
export const WALKABLE_RADIUS_VOXELS = Math.ceil(WALKABLE_RADIUS / NAVMESH_CELL_SIZE);

/**
 * Recast Navigation Solo NavMesh config (single mesh, no dynamic obstacles).
 */
export const SOLO_NAVMESH_CONFIG = {
  cs: NAVMESH_CELL_SIZE,
  ch: NAVMESH_CELL_HEIGHT,
  walkableSlopeAngle: WALKABLE_SLOPE_ANGLE,
  walkableHeight: WALKABLE_HEIGHT_VOXELS,
  walkableClimb: WALKABLE_CLIMB_VOXELS,
  walkableRadius: WALKABLE_RADIUS_VOXELS,
  maxSimplificationError: MAX_SIMPLIFICATION_ERROR,
} as const;

/**
 * Recast Navigation TileCache config (tiled mesh, supports dynamic obstacles).
 */
export const NAVMESH_CONFIG = {
  ...SOLO_NAVMESH_CONFIG,
  tileSize: TILE_SIZE,
  expectedLayersPerTile: EXPECTED_LAYERS_PER_TILE,
  maxObstacles: MAX_OBSTACLES,
} as const;

/**
 * Horizontal slack when testing whether a world position is on the navmesh.
 */
export const WALKABLE_DISTANCE_TOLERANCE = Math.max(WALKABLE_RADIUS, NAVMESH_CELL_SIZE) * 1.5;

/**
 * Vertical slack when testing whether a world position is on the navmesh.
 */
export const WALKABLE_HEIGHT_TOLERANCE = WALKABLE_CLIMB * 2;

// =============================================================================
// PATH QUERIES
// =============================================================================

/** A* node pool. The largest maps exhaust Detour's default of 2048. */
export const PATH_QUERY_MAX_NODES = 16384;

/** Longest polygon corridor a path may use. */
export const PATH_MAX_POLYS = 2048;

/** Longest list of waypoints a path may produce. */
export const PATH_MAX_WAYPOINTS = 1024;

/**
 * Clearance added around building footprints when they are cut from the navmesh.
 * TileCache does not erode around obstacles, so this must cover the unit
 * collision radius plus the hard collision margin or paths graze walls that
 * collision then pushes units out of.
 */
export const BUILDING_OBSTACLE_CLEARANCE = 0.8;

/**
 * How close to a building's edge a unit must get to interact with it (drop off
 * resources, mine an extractor, repair). Covers the obstacle clearance, up to one
 * navmesh cell of rounding, and the distance at which movement counts as arrived.
 */
export const BUILDING_INTERACTION_RANGE = 2.5;

// =============================================================================
// RAMP CONSTRAINT VALIDATION
// =============================================================================

/**
 * Maximum elevation change per cell for a traversable ramp.
 * Derived from WALKABLE_CLIMB with margin for navmesh cell sampling.
 *
 * With WALKABLE_CLIMB = 2.0 and ELEVATION_TO_HEIGHT_FACTOR = 0.04:
 * - 2.0 / 0.04 = 50 elevation units theoretical max
 * - Using 45 to provide safety margin for interpolation/quantization
 */
export const MAX_RAMP_ELEVATION_PER_CELL = 45;

/**
 * Result of ramp constraint validation.
 */
export interface RampConstraintResult {
  /** Whether the ramp is valid without modifications */
  isValid: boolean;
  /** Minimum length required for a valid ramp (in cells) */
  minRequiredLength: number;
  /** Actual length of the ramp (in cells) */
  actualLength: number;
  /** Maximum per-cell elevation delta with current length */
  maxElevationPerCell: number;
  /** Warning message if ramp is invalid */
  warning?: string;
}

/**
 * Calculate the minimum ramp length required for a given elevation delta.
 * Ensures per-cell height step stays within WALKABLE_CLIMB.
 *
 * @param elevationDelta - Absolute difference in elevation (0-255 scale)
 * @returns Minimum length in grid cells
 */
export function calculateMinRampLength(elevationDelta: number): number {
  if (elevationDelta === 0) return 1;
  // minLength = elevationDelta / maxElevationPerCell, rounded up
  return Math.ceil(Math.abs(elevationDelta) / MAX_RAMP_ELEVATION_PER_CELL);
}

/**
 * Validate a ramp's dimensions against walkable climb constraints.
 *
 * @param fromElevation - Starting elevation (0-255)
 * @param toElevation - Ending elevation (0-255)
 * @param length - Ramp length in grid cells
 * @returns Constraint validation result
 */
export function validateRampConstraints(
  fromElevation: number,
  toElevation: number,
  length: number
): RampConstraintResult {
  const elevationDelta = Math.abs(toElevation - fromElevation);
  const minRequiredLength = calculateMinRampLength(elevationDelta);
  const maxElevationPerCell = length > 0 ? elevationDelta / length : elevationDelta;
  const isValid = length >= minRequiredLength;

  let warning: string | undefined;
  if (!isValid) {
    const heightDelta = (elevationDelta * ELEVATION_TO_HEIGHT_FACTOR).toFixed(2);
    const heightPerCell = (maxElevationPerCell * ELEVATION_TO_HEIGHT_FACTOR).toFixed(2);
    warning =
      `Ramp too steep: ${heightPerCell} height/cell exceeds walkableClimb (${WALKABLE_CLIMB}). ` +
      `Elevation delta: ${elevationDelta} (${heightDelta} height). ` +
      `Minimum length: ${minRequiredLength} cells, actual: ${Math.ceil(length)} cells.`;
  }

  return {
    isValid,
    minRequiredLength,
    actualLength: length,
    maxElevationPerCell,
    warning,
  };
}

/**
 * Calculate extended ramp endpoint to satisfy walkable climb constraints.
 * Extends the ramp in the same direction until the slope is valid.
 *
 * @param fromX - Start X coordinate
 * @param fromY - Start Y coordinate
 * @param toX - End X coordinate
 * @param toY - End Y coordinate
 * @param fromElevation - Starting elevation (0-255)
 * @param toElevation - Ending elevation (0-255)
 * @returns Extended endpoint { x, y } and validation info
 */
export function calculateExtendedRampEndpoint(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  fromElevation: number,
  toElevation: number
): { x: number; y: number; wasExtended: boolean; validation: RampConstraintResult } {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const currentLength = Math.sqrt(dx * dx + dy * dy);

  const validation = validateRampConstraints(fromElevation, toElevation, currentLength);

  if (validation.isValid || currentLength === 0) {
    return { x: toX, y: toY, wasExtended: false, validation };
  }

  // Extend the ramp in the same direction
  const minLength = validation.minRequiredLength;
  const scale = minLength / currentLength;
  const extendedX = fromX + dx * scale;
  const extendedY = fromY + dy * scale;

  // Recalculate validation for extended ramp
  const extendedValidation = validateRampConstraints(fromElevation, toElevation, minLength);

  return {
    x: extendedX,
    y: extendedY,
    wasExtended: true,
    validation: extendedValidation,
  };
}
