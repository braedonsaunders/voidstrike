/**
 * ElevationMapGenerator.ts - Generate MapData from MapBlueprint
 *
 * The core generator that:
 * 1. Executes paint commands to build elevation grid
 * 2. Auto-generates cliffs at elevation boundaries
 * 3. Creates ramp corridors for walkable elevation changes
 * 4. Generates resources for bases
 * 5. Generates decorations from rules
 */

import {
  MapBlueprint,
  PaintCommand,
  BaseLocation,
  ELEVATION,
  CLIFF_THRESHOLD,
  BIOME_THEMES,
  toXY,
} from './ElevationMap';

import {
  BIOME_TREES,
  type DecorationType,
  MapData,
  MapCell,
  MapDecoration,
  Expansion,
  SpawnPoint,
  Ramp,
  TerrainType,
  TerrainFeature,
  DIR,
  createBaseResources,
  MINERAL_DISTANCE_NATURAL,
  TERRAIN_FEATURE_CONFIG,
} from '../MapTypes';

import { clamp, SeededRandom, distance } from '../../../utils/math';
import { debugTerrain } from '@/utils/debugLogger';
import { calculateMinRampLength, MAX_RAMP_ELEVATION_PER_CELL } from '@/data/pathfinding.config';

// ============================================================================
// INTERNAL GRID TYPES
// ============================================================================

interface GenerationGrid {
  width: number;
  height: number;
  elevation: number[][]; // 0-255 per cell
  ramps: boolean[][]; // True if cell is part of a ramp
  features: TerrainFeature[][]; // Terrain features overlay
}

// ============================================================================
// PAINT COMMAND EXECUTION
// ============================================================================

/**
 * Create empty generation grids
 */
function createGrids(width: number, height: number, baseElevation: number): GenerationGrid {
  const elevation: number[][] = [];
  const ramps: boolean[][] = [];
  const features: TerrainFeature[][] = [];

  for (let y = 0; y < height; y++) {
    elevation[y] = [];
    ramps[y] = [];
    features[y] = [];
    for (let x = 0; x < width; x++) {
      elevation[y][x] = baseElevation;
      ramps[y][x] = false;
      features[y][x] = 'none';
    }
  }

  return { width, height, elevation, ramps, features };
}

/**
 * Paint a filled circle on the elevation grid
 * Also clears any features (water, void, etc.) in the painted area
 */
function paintCircle(
  grid: GenerationGrid,
  cx: number,
  cy: number,
  radius: number,
  elevation: number
): void {
  const r2 = radius * radius;
  for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) {
    for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
      if (y >= 0 && y < grid.height && x >= 0 && x < grid.width) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= r2) {
          grid.elevation[y][x] = elevation;
          // Clear any features (water, void, etc.) when painting land
          grid.features[y][x] = 'none';
        }
      }
    }
  }
}

/**
 * Paint a filled rectangle on the elevation grid
 * Also clears any features (water, void, etc.) in the painted area
 */
function paintRect(
  grid: GenerationGrid,
  x: number,
  y: number,
  width: number,
  height: number,
  elevation: number
): void {
  for (let py = Math.floor(y); py < Math.ceil(y + height); py++) {
    for (let px = Math.floor(x); px < Math.ceil(x + width); px++) {
      if (py >= 0 && py < grid.height && px >= 0 && px < grid.width) {
        grid.elevation[py][px] = elevation;
        // Clear any features (water, void, etc.) when painting land
        grid.features[py][px] = 'none';
      }
    }
  }
}

/**
 * Paint a ramp corridor between two points
 * Creates a walkable gradient between different elevations.
 * Automatically extends the ramp if needed to satisfy walkableClimb constraints.
 */
function paintRamp(
  grid: GenerationGrid,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  width: number
): void {
  // Get elevations at endpoints
  const fromElev = grid.elevation[Math.floor(fromY)]?.[Math.floor(fromX)] ?? ELEVATION.LOW;
  const toElev = grid.elevation[Math.floor(toY)]?.[Math.floor(toX)] ?? ELEVATION.LOW;
  const elevationDelta = Math.abs(toElev - fromElev);

  // Calculate minimum required length based on walkableClimb constraints
  const minRequiredLength = calculateMinRampLength(elevationDelta);

  let dx = toX - fromX;
  let dy = toY - fromY;
  let length = distance(fromX, fromY, toX, toY);
  if (length === 0) return;

  // Auto-extend ramp if too short for the elevation delta
  let actualToX = toX;
  let actualToY = toY;
  if (length < minRequiredLength && minRequiredLength > 0) {
    const scale = minRequiredLength / length;
    actualToX = fromX + dx * scale;
    actualToY = fromY + dy * scale;
    dx = actualToX - fromX;
    dy = actualToY - fromY;
    length = minRequiredLength;
    debugTerrain.log(
      `[ElevationMapGenerator] Ramp auto-extended: elevation delta ${elevationDelta} ` +
        `requires min length ${minRequiredLength} (max ${MAX_RAMP_ELEVATION_PER_CELL} per cell)`
    );
  }

  const directionX = dx / length;
  const directionY = dy / length;
  const reach = Math.hypot(length, width) / 2 + 1;
  const centerX = fromX + dx / 2;
  const centerY = fromY + dy / 2;

  // Goes through the cells rather than along the ramp, which would miss some of them
  for (let y = Math.floor(centerY - reach); y <= centerY + reach; y++) {
    for (let x = Math.floor(centerX - reach); x <= centerX + reach; x++) {
      if (y < 0 || y >= grid.height || x < 0 || x >= grid.width) continue;
      const along = (x + 0.5 - fromX) * directionX + (y + 0.5 - fromY) * directionY;
      const across = (y + 0.5 - fromY) * directionX - (x + 0.5 - fromX) * directionY;
      if (along < -0.5 || along > length + 0.5 || Math.abs(across) > (width + 1) / 2) continue;
      const progress = clamp(along / length, 0, 1);
      grid.elevation[y][x] = Math.round(fromElev + (toElev - fromElev) * progress);
      grid.ramps[y][x] = true;
      // Clear any features (water, void, etc.) when painting ramp
      grid.features[y][x] = 'none';
    }
  }
}

/** Beach zone width around water features */
const BEACH_WIDTH = 4;

/**
 * Paint a beach zone around a circular water area
 * Creates a LOW elevation ring that provides walkable access to water
 */
function paintBeachCircle(grid: GenerationGrid, cx: number, cy: number, waterRadius: number): void {
  const innerR2 = waterRadius * waterRadius;
  const outerRadius = waterRadius + BEACH_WIDTH;
  const outerR2 = outerRadius * outerRadius;

  for (let y = Math.floor(cy - outerRadius); y <= Math.ceil(cy + outerRadius); y++) {
    for (let x = Math.floor(cx - outerRadius); x <= Math.ceil(cx + outerRadius); x++) {
      if (y >= 0 && y < grid.height && x >= 0 && x < grid.width) {
        const dx = x - cx;
        const dy = y - cy;
        const distSq = dx * dx + dy * dy;

        // Only paint in the beach ring (outside water, inside outer radius)
        if (distSq > innerR2 && distSq <= outerR2) {
          // Don't overwrite water, ramps, or existing low ground
          if (
            !grid.ramps[y][x] &&
            grid.features[y][x] !== 'water_deep' &&
            grid.features[y][x] !== 'water_shallow' &&
            grid.elevation[y][x] > ELEVATION.LOW
          ) {
            grid.elevation[y][x] = ELEVATION.LOW;
            grid.features[y][x] = 'none'; // Clear any features
          }
        }
      }
    }
  }
}

/**
 * Paint a feature (water, forest, etc.) on a circular area
 * Water features set elevation to ELEVATION.WATER - water surface is always level
 * Shallow water also creates a beach zone around it for walkable access
 */
function paintFeatureCircle(
  grid: GenerationGrid,
  cx: number,
  cy: number,
  radius: number,
  feature: TerrainFeature
): void {
  const r2 = radius * radius;
  // Water surface is always at the same level (deep vs shallow is depth BELOW surface)
  const isWater = feature === 'water_deep' || feature === 'water_shallow';
  const isShallowWater = feature === 'water_shallow';

  // Paint beach zone around shallow water first (so water overwrites it in the center)
  if (isShallowWater) {
    paintBeachCircle(grid, cx, cy, radius);
  }

  for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) {
    for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
      if (y >= 0 && y < grid.height && x >= 0 && x < grid.width) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= r2) {
          // Don't overwrite ramps
          if (!grid.ramps[y][x]) {
            grid.features[y][x] = feature;
            // Set water elevation - water surface is always level
            if (isWater) {
              grid.elevation[y][x] = ELEVATION.WATER;
            }
          }
        }
      }
    }
  }
}

/**
 * Paint a beach zone around a rectangular water area
 * Creates a LOW elevation border that provides walkable access to water
 */
function paintBeachRect(
  grid: GenerationGrid,
  x: number,
  y: number,
  width: number,
  height: number
): void {
  // Beach extends BEACH_WIDTH cells outside the water rect
  const beachX = x - BEACH_WIDTH;
  const beachY = y - BEACH_WIDTH;
  const beachWidth = width + BEACH_WIDTH * 2;
  const beachHeight = height + BEACH_WIDTH * 2;

  for (let py = Math.floor(beachY); py < Math.ceil(beachY + beachHeight); py++) {
    for (let px = Math.floor(beachX); px < Math.ceil(beachX + beachWidth); px++) {
      if (py >= 0 && py < grid.height && px >= 0 && px < grid.width) {
        // Only paint cells outside the water rect
        const inWaterRect = px >= x && px < x + width && py >= y && py < y + height;
        if (!inWaterRect) {
          // Don't overwrite water, ramps, or existing low ground
          if (
            !grid.ramps[py][px] &&
            grid.features[py][px] !== 'water_deep' &&
            grid.features[py][px] !== 'water_shallow' &&
            grid.elevation[py][px] > ELEVATION.LOW
          ) {
            grid.elevation[py][px] = ELEVATION.LOW;
            grid.features[py][px] = 'none'; // Clear any features
          }
        }
      }
    }
  }
}

/**
 * Paint a feature on a rectangular area
 * Water features set elevation to ELEVATION.WATER - water surface is always level
 * Shallow water also creates a beach zone around it for walkable access
 */
function paintFeatureRect(
  grid: GenerationGrid,
  x: number,
  y: number,
  width: number,
  height: number,
  feature: TerrainFeature
): void {
  // Water surface is always at the same level (deep vs shallow is depth BELOW surface)
  const isWater = feature === 'water_deep' || feature === 'water_shallow';
  const isShallowWater = feature === 'water_shallow';

  // Paint beach zone around shallow water first (so water overwrites it in the center)
  if (isShallowWater) {
    paintBeachRect(grid, x, y, width, height);
  }

  for (let py = Math.floor(y); py < Math.ceil(y + height); py++) {
    for (let px = Math.floor(x); px < Math.ceil(x + width); px++) {
      if (py >= 0 && py < grid.height && px >= 0 && px < grid.width) {
        // Don't overwrite ramps
        if (!grid.ramps[py][px]) {
          grid.features[py][px] = feature;
          // Set water elevation - water surface is always level
          if (isWater) {
            grid.elevation[py][px] = ELEVATION.WATER;
          }
        }
      }
    }
  }
}

/**
 * Paint a road between two points
 */
function paintRoad(
  grid: GenerationGrid,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  width: number
): void {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const length = distance(fromX, fromY, toX, toY);
  if (length === 0) return;

  const steps = Math.ceil(length);
  const perpX = -dy / length;
  const perpY = dx / length;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const cx = fromX + dx * t;
    const cy = fromY + dy * t;

    for (let w = -width / 2; w <= width / 2; w++) {
      const px = Math.floor(cx + perpX * w);
      const py = Math.floor(cy + perpY * w);

      if (py >= 0 && py < grid.height && px >= 0 && px < grid.width) {
        if (!grid.ramps[py][px]) {
          grid.features[py][px] = 'road';
        }
      }
    }
  }
}

/**
 * Execute all paint commands on the grid
 */
function executePaintCommands(grid: GenerationGrid, commands: PaintCommand[]): void {
  for (const cmd of commands) {
    switch (cmd.cmd) {
      case 'fill':
        for (let y = 0; y < grid.height; y++) {
          for (let x = 0; x < grid.width; x++) {
            grid.elevation[y][x] = cmd.elevation;
          }
        }
        break;

      case 'plateau':
        paintCircle(grid, cmd.x, cmd.y, cmd.radius, cmd.elevation);
        break;

      case 'rect':
        paintRect(grid, cmd.x, cmd.y, cmd.width, cmd.height, cmd.elevation);
        break;

      case 'ramp': {
        const from = toXY(cmd.from);
        const to = toXY(cmd.to);
        paintRamp(grid, from.x, from.y, to.x, to.y, cmd.width);
        break;
      }

      case 'gradient': {
        const gFrom = toXY(cmd.from);
        const gTo = toXY(cmd.to);
        // Gradient is like a ramp but doesn't mark cells as ramps
        const dx = gTo.x - gFrom.x;
        const dy = gTo.y - gFrom.y;
        const length = distance(gFrom.x, gFrom.y, gTo.x, gTo.y);
        if (length === 0) break;

        const steps = Math.ceil(length);
        const perpX = -dy / length;
        const perpY = dx / length;

        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const cx = gFrom.x + dx * t;
          const cy = gFrom.y + dy * t;
          const elevation = Math.round(
            cmd.fromElevation + (cmd.toElevation - cmd.fromElevation) * t
          );

          for (let w = -cmd.width / 2; w <= cmd.width / 2; w++) {
            const px = Math.floor(cx + perpX * w);
            const py = Math.floor(cy + perpY * w);

            if (py >= 0 && py < grid.height && px >= 0 && px < grid.width) {
              grid.elevation[py][px] = elevation;
            }
          }
        }
        break;
      }

      case 'water':
        if (cmd.radius !== undefined) {
          paintFeatureCircle(
            grid,
            cmd.x,
            cmd.y,
            cmd.radius,
            cmd.depth === 'deep' ? 'water_deep' : 'water_shallow'
          );
        } else if (cmd.width !== undefined && cmd.height !== undefined) {
          paintFeatureRect(
            grid,
            cmd.x,
            cmd.y,
            cmd.width,
            cmd.height,
            cmd.depth === 'deep' ? 'water_deep' : 'water_shallow'
          );
        }
        break;

      case 'forest': {
        const density = cmd.density;
        const feature: TerrainFeature =
          density === 'dense'
            ? 'forest_dense'
            : density === 'medium'
              ? 'forest_dense'
              : density === 'light'
                ? 'forest_light'
                : 'forest_light';

        if (cmd.radius !== undefined) {
          paintFeatureCircle(grid, cmd.x, cmd.y, cmd.radius, feature);
        } else if (cmd.width !== undefined && cmd.height !== undefined) {
          paintFeatureRect(grid, cmd.x, cmd.y, cmd.width, cmd.height, feature);
        }
        break;
      }

      case 'void':
        if (cmd.radius !== undefined) {
          paintFeatureCircle(grid, cmd.x, cmd.y, cmd.radius, 'void');
        } else if (cmd.width !== undefined && cmd.height !== undefined) {
          paintFeatureRect(grid, cmd.x, cmd.y, cmd.width, cmd.height, 'void');
        }
        break;

      case 'road': {
        const rFrom = toXY(cmd.from);
        const rTo = toXY(cmd.to);
        paintRoad(grid, rFrom.x, rFrom.y, rTo.x, rTo.y, cmd.width);
        break;
      }

      case 'unwalkable':
        // Mark as void feature (will become unwalkable terrain)
        if (cmd.radius !== undefined) {
          paintFeatureCircle(grid, cmd.x, cmd.y, cmd.radius, 'cliff');
        } else if (cmd.width !== undefined && cmd.height !== undefined) {
          paintFeatureRect(grid, cmd.x, cmd.y, cmd.width, cmd.height, 'cliff');
        }
        break;

      case 'border':
        // Paint unwalkable border around map edges
        for (let y = 0; y < grid.height; y++) {
          for (let x = 0; x < grid.width; x++) {
            if (
              x < cmd.thickness ||
              x >= grid.width - cmd.thickness ||
              y < cmd.thickness ||
              y >= grid.height - cmd.thickness
            ) {
              grid.features[y][x] = 'void';
            }
          }
        }
        break;

      case 'mud':
        paintFeatureCircle(grid, cmd.x, cmd.y, cmd.radius, 'mud');
        break;
    }
  }
}

// ============================================================================
// TERRAIN GENERATION FROM GRIDS
// ============================================================================

/**
 * Check if a cell should be a cliff based on elevation differences
 */
function isCliffCell(grid: GenerationGrid, x: number, y: number): boolean {
  // Ramps are never cliffs
  if (grid.ramps[y][x]) return false;

  const centerElev = grid.elevation[y][x];

  // Check 8 neighbors
  const neighbors = [
    [-1, -1],
    [0, -1],
    [1, -1],
    [-1, 0],
    [1, 0],
    [-1, 1],
    [0, 1],
    [1, 1],
  ];

  for (const [dx, dy] of neighbors) {
    const nx = x + dx;
    const ny = y + dy;

    if (nx >= 0 && nx < grid.width && ny >= 0 && ny < grid.height) {
      const neighborElev = grid.elevation[ny][nx];
      const diff = Math.abs(centerElev - neighborElev);

      // If significant elevation difference and neighbor isn't a ramp
      if (diff >= CLIFF_THRESHOLD && !grid.ramps[ny][nx]) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Generate MapCell terrain from generation grids
 */
function generateTerrain(grid: GenerationGrid, seed: number): MapCell[][] {
  const terrain: MapCell[][] = [];
  const random = new SeededRandom(seed);

  for (let y = 0; y < grid.height; y++) {
    terrain[y] = [];
    for (let x = 0; x < grid.width; x++) {
      const elevation = grid.elevation[y][x];
      const isRamp = grid.ramps[y][x];
      const feature = grid.features[y][x];

      // Determine terrain type
      let terrainType: TerrainType = 'ground';

      if (isRamp) {
        terrainType = 'ramp';
      } else if (feature === 'void' || feature === 'cliff' || feature === 'water_deep') {
        terrainType = 'unwalkable';
      } else if (isCliffCell(grid, x, y)) {
        terrainType = 'unwalkable';
      } else if (feature !== 'none' && feature !== 'road') {
        terrainType = 'unbuildable';
      }

      terrain[y][x] = {
        terrain: terrainType,
        elevation,
        feature: isRamp ? 'none' : feature,
        textureId: random.nextInt(0, 3),
      };
    }
  }

  return terrain;
}

// ============================================================================
// RESOURCE GENERATION
// ============================================================================

/**
 * Get resource direction from BaseLocation mineralDirection
 */
function getResourceDirection(dir: BaseLocation['mineralDirection']): number {
  switch (dir) {
    case 'up':
      return DIR.UP;
    case 'down':
      return DIR.DOWN;
    case 'left':
      return DIR.LEFT;
    case 'right':
      return DIR.RIGHT;
    case 'up_left':
      return DIR.UP_LEFT;
    case 'up_right':
      return DIR.UP_RIGHT;
    case 'down_left':
      return DIR.DOWN_LEFT;
    case 'down_right':
      return DIR.DOWN_RIGHT;
    default:
      return DIR.DOWN;
  }
}

/** Radius around a base that must stay open for its buildings and workers. */
const BASE_SITE_RADIUS = 11;

/**
 * Remove ground clutter (forest, mud, roads) from base sites. Decorative paint
 * often overlaps them and would make the base unbuildable.
 */
function clearBaseSites(terrain: MapCell[][], bases: BaseLocation[]): void {
  for (const base of bases) {
    for (let dy = -BASE_SITE_RADIUS; dy <= BASE_SITE_RADIUS; dy++) {
      for (let dx = -BASE_SITE_RADIUS; dx <= BASE_SITE_RADIUS; dx++) {
        if (dx * dx + dy * dy > BASE_SITE_RADIUS * BASE_SITE_RADIUS) continue;
        const cell = terrain[base.y + dy]?.[base.x + dx];
        if (!cell || cell.terrain === 'ramp' || cell.terrain === 'unwalkable') continue;
        if (!TERRAIN_FEATURE_CONFIG[cell.feature].walkable) continue;
        cell.terrain = 'ground';
        cell.feature = 'none';
      }
    }
  }
}

/** Mineral lines keep at least this far from ramps so traffic can pass. */
const RESOURCE_RAMP_CLEARANCE = 4;

/**
 * How well a base's resources would fit when placed in a direction. Resources
 * must sit on level, open ground; among valid directions, more distance to the
 * nearest ramp is better up to the wanted clearance.
 */
function scoreResourcePlacement(
  base: BaseLocation,
  resources: ReturnType<typeof createBaseResources>,
  terrain: MapCell[][],
  grid: GenerationGrid
): number {
  const elevation = terrain[Math.floor(base.y)][Math.floor(base.x)].elevation;
  let score = RESOURCE_RAMP_CLEARANCE;

  for (const { x, y } of [...resources.minerals, ...resources.plasma]) {
    const cellX = Math.floor(x);
    const cellY = Math.floor(y);
    const cell = terrain[cellY]?.[cellX];
    const isOpen =
      cell !== undefined &&
      cell.terrain !== 'unwalkable' &&
      cell.elevation === elevation &&
      TERRAIN_FEATURE_CONFIG[cell.feature].walkable;
    if (!isOpen) {
      score -= 100;
      continue;
    }

    for (let dy = -RESOURCE_RAMP_CLEARANCE; dy <= RESOURCE_RAMP_CLEARANCE; dy++) {
      for (let dx = -RESOURCE_RAMP_CLEARANCE; dx <= RESOURCE_RAMP_CLEARANCE; dx++) {
        if (grid.ramps[cellY + dy]?.[cellX + dx]) {
          score = Math.min(score, Math.max(Math.abs(dx), Math.abs(dy)));
        }
      }
    }
  }
  return score;
}

/**
 * Generate expansions with resources from base locations.
 *
 * The blueprint's mineral direction is used when it fits. Otherwise the resources
 * are turned to the closest direction with the best fit, so they never land on a
 * ramp, in a cliff or inside a chasm.
 */
function generateExpansions(
  bases: BaseLocation[],
  terrain: MapCell[][],
  grid: GenerationGrid
): Expansion[] {
  return bases.map((base) => {
    const isNatural = base.type === 'natural';
    const preferred = getResourceDirection(base.mineralDirection);

    let resources: ReturnType<typeof createBaseResources> | null = null;
    let bestScore = -Infinity;
    for (const turn of [0, 1, -1, 2, -2, 3, -3, 4]) {
      const candidate = createBaseResources(
        base.x,
        base.y,
        preferred + (turn * Math.PI) / 4,
        1500,
        2250,
        base.isGold ?? false,
        isNatural ? MINERAL_DISTANCE_NATURAL : 7
      );
      const score = scoreResourcePlacement(base, candidate, terrain, grid);
      if (score > bestScore) {
        resources = candidate;
        bestScore = score;
      }
    }

    return {
      name: `${base.type.charAt(0).toUpperCase() + base.type.slice(1)} ${base.playerSlot ? `P${base.playerSlot}` : ''}`.trim(),
      x: base.x,
      y: base.y,
      minerals: resources!.minerals,
      plasma: resources!.plasma,
      isMain: base.type === 'main',
      isNatural,
    };
  });
}

/**
 * Generate spawn points from main bases
 */
function generateSpawns(bases: BaseLocation[]): SpawnPoint[] {
  return bases
    .filter((b) => b.type === 'main' && b.playerSlot !== undefined)
    .map((b) => ({
      x: b.x,
      y: b.y,
      playerSlot: b.playerSlot!,
      rotation: getResourceDirection(b.mineralDirection),
    }));
}

// ============================================================================
// RAMP EXTRACTION
// ============================================================================

/**
 * Extract ramp definitions from the ramp grid
 * Groups connected ramp cells into Ramp objects
 */
function extractRamps(grid: GenerationGrid): Ramp[] {
  const ramps: Ramp[] = [];
  const visited = new Set<string>();

  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (grid.ramps[y][x] && !visited.has(`${x},${y}`)) {
        // Flood fill to find connected ramp cells
        const cells: Array<{ x: number; y: number }> = [];
        const queue: Array<{ x: number; y: number }> = [{ x, y }];
        visited.add(`${x},${y}`);

        while (queue.length > 0) {
          const cell = queue.shift()!;
          cells.push(cell);

          // Check 4 neighbors (for cleaner ramp shapes)
          const neighbors = [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
          ];
          for (const [dx, dy] of neighbors) {
            const nx = cell.x + dx;
            const ny = cell.y + dy;
            const key = `${nx},${ny}`;

            if (
              nx >= 0 &&
              nx < grid.width &&
              ny >= 0 &&
              ny < grid.height &&
              grid.ramps[ny][nx] &&
              !visited.has(key)
            ) {
              visited.add(key);
              queue.push({ x: nx, y: ny });
            }
          }
        }

        if (cells.length > 0) {
          // Calculate bounding box
          let minX = Infinity,
            maxX = -Infinity,
            minY = Infinity,
            maxY = -Infinity;
          let minElev = Infinity,
            maxElev = -Infinity;

          for (const cell of cells) {
            minX = Math.min(minX, cell.x);
            maxX = Math.max(maxX, cell.x);
            minY = Math.min(minY, cell.y);
            maxY = Math.max(maxY, cell.y);
            const elev = grid.elevation[cell.y][cell.x];
            minElev = Math.min(minElev, elev);
            maxElev = Math.max(maxElev, elev);
          }

          // Determine ramp direction based on elevation gradient
          const width = maxX - minX + 1;
          const height = maxY - minY + 1;
          let direction: Ramp['direction'] = 'south';

          if (width > height) {
            // Horizontal ramp - check if elevation increases left or right
            const leftElev = grid.elevation[Math.floor((minY + maxY) / 2)][minX];
            const rightElev = grid.elevation[Math.floor((minY + maxY) / 2)][maxX];
            direction = leftElev < rightElev ? 'east' : 'west';
          } else {
            // Vertical ramp - check if elevation increases up or down
            const topElev = grid.elevation[minY][Math.floor((minX + maxX) / 2)];
            const bottomElev = grid.elevation[maxY][Math.floor((minX + maxX) / 2)];
            direction = topElev < bottomElev ? 'south' : 'north';
          }

          ramps.push({
            x: minX,
            y: minY,
            width,
            height,
            direction,
            fromElevation: minElev,
            toElevation: maxElev,
          });
        }
      }
    }
  }

  return ramps;
}

// ============================================================================
// DECORATION GENERATION
// ============================================================================

/**
 * Generate decorations from rules
 */
function generateDecorations(
  blueprint: MapBlueprint,
  grid: GenerationGrid,
  terrain: MapCell[][],
  bases: BaseLocation[],
  seed: number
): MapDecoration[] {
  const decorations: MapDecoration[] = [];
  const random = new SeededRandom(seed);
  const rules = blueprint.decorationRules;

  if (!rules) return decorations;

  const { width, height } = grid;

  // Helper to check if position is near a base
  const isNearBase = (x: number, y: number, minDist: number = 25): boolean => {
    for (const base of bases) {
      if (distance(x, y, base.x, base.y) < minDist) return true;
    }
    return false;
  };

  // Decorations block movement, so keep ramps and their approaches clear
  const isOnRamp = (x: number, y: number): boolean => {
    const px = Math.floor(x);
    const py = Math.floor(y);
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (grid.ramps[py + dy]?.[px + dx]) return true;
      }
    }
    return false;
  };

  const isOnShore = (x: number, y: number, width: number): boolean => {
    for (let dy = -width; dy <= width; dy++) {
      for (let dx = -width; dx <= width; dx++) {
        if (dx * dx + dy * dy > width * width) continue;
        if (terrain[Math.floor(y + dy)]?.[Math.floor(x + dx)]?.feature === 'water_deep')
          return true;
      }
    }
    return false;
  };

  // Helper to check if position is walkable
  const isWalkable = (x: number, y: number): boolean => {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px >= 0 && px < width && py >= 0 && py < height) {
      const t = terrain[py][px].terrain;
      return t === 'ground' || t === 'ramp' || t === 'unbuildable';
    }
    return false;
  };

  const trees = BIOME_TREES[blueprint.canvas.biome];
  const pickTree = (): DecorationType => trees[Math.floor(random.next() * trees.length)];

  // Get decoration types for a style
  const getTypesForStyle = (style: string): MapDecoration['type'][] => {
    switch (style) {
      case 'rocks':
        return ['rocks_large', 'rocks_small', 'rock_single'];
      case 'crystals':
        return ['crystal_formation'];
      case 'trees':
        return [...trees];
      case 'dead_trees':
        return ['tree_dead'];
      case 'alien':
        return ['tree_alien', 'crystal_formation'];
      case 'mixed':
        return ['rocks_large', 'rocks_small', 'crystal_formation', 'tree_dead'];
      default:
        return ['rocks_large', 'rocks_small'];
    }
  };

  // Border decorations
  if (rules.border) {
    const { style, density, scale, innerOffset = 12, outerOffset = 5 } = rules.border;
    const types = getTypesForStyle(style);
    const perimeter = 2 * (width + height);
    const count = Math.floor(perimeter * density);

    // Outer ring (massive, at edge)
    for (let i = 0; i < count; i++) {
      const t = i / count;
      let x: number, y: number;

      const perimeterPos = t * perimeter;
      if (perimeterPos < width) {
        x = perimeterPos;
        y = outerOffset;
      } else if (perimeterPos < width + height) {
        x = width - outerOffset;
        y = perimeterPos - width;
      } else if (perimeterPos < 2 * width + height) {
        x = width - (perimeterPos - width - height);
        y = height - outerOffset;
      } else {
        x = outerOffset;
        y = height - (perimeterPos - 2 * width - height);
      }

      // Add jitter
      x += (random.next() - 0.5) * 4;
      y += (random.next() - 0.5) * 4;

      decorations.push({
        type: types[random.nextInt(0, types.length - 1)],
        x,
        y,
        scale: scale[0] + random.next() * (scale[1] - scale[0]),
        rotation: random.next() * Math.PI * 2,
      });
    }

    // Inner ring
    const innerCount = Math.floor(count * 0.7);
    for (let i = 0; i < innerCount; i++) {
      const t = i / innerCount;
      let x: number, y: number;

      const innerW = width - 2 * innerOffset;
      const innerH = height - 2 * innerOffset;
      const innerPerimeter = 2 * (innerW + innerH);
      const perimeterPos = t * innerPerimeter;

      if (perimeterPos < innerW) {
        x = innerOffset + perimeterPos;
        y = innerOffset;
      } else if (perimeterPos < innerW + innerH) {
        x = width - innerOffset;
        y = innerOffset + (perimeterPos - innerW);
      } else if (perimeterPos < 2 * innerW + innerH) {
        x = width - innerOffset - (perimeterPos - innerW - innerH);
        y = height - innerOffset;
      } else {
        x = innerOffset;
        y = height - innerOffset - (perimeterPos - 2 * innerW - innerH);
      }

      x += (random.next() - 0.5) * 3;
      y += (random.next() - 0.5) * 3;

      if (isNearBase(x, y, 20)) continue;

      decorations.push({
        type: types[random.nextInt(0, types.length - 1)],
        x,
        y,
        scale: (scale[0] + random.next() * (scale[1] - scale[0])) * 0.7,
        rotation: random.next() * Math.PI * 2,
      });
    }
  }

  // Base ring decorations
  if (rules.baseRings) {
    const { rocks = 0, trees = 0, crystals = 0 } = rules.baseRings;

    for (const base of bases) {
      const baseRadius = base.type === 'main' ? 24 : base.type === 'natural' ? 18 : 16;

      // Rock ring
      for (let i = 0; i < rocks; i++) {
        const angle = (i / rocks) * Math.PI * 2 + random.next() * 0.3;
        const dist = baseRadius + 2 + random.next() * 4;
        const x = base.x + Math.cos(angle) * dist;
        const y = base.y + Math.sin(angle) * dist;

        if (isOnRamp(x, y)) continue;

        decorations.push({
          type: random.next() < 0.5 ? 'rocks_large' : 'rocks_small',
          x,
          y,
          scale: 0.5 + random.next() * 0.5,
          rotation: random.next() * Math.PI * 2,
        });
      }

      // Tree ring
      for (let i = 0; i < trees; i++) {
        const angle = (i / trees) * Math.PI * 2 + random.next() * 0.4;
        const dist = baseRadius + 5 + random.next() * 5;
        const x = base.x + Math.cos(angle) * dist;
        const y = base.y + Math.sin(angle) * dist;

        if (isOnRamp(x, y)) continue;

        decorations.push({
          type: pickTree(),
          x,
          y,
          scale: 0.6 + random.next() * 0.4,
          rotation: random.next() * Math.PI * 2,
        });
      }

      // Crystal ring
      for (let i = 0; i < crystals; i++) {
        const angle = (i / crystals) * Math.PI * 2 + random.next() * 0.3;
        const dist = baseRadius + 3 + random.next() * 3;
        const x = base.x + Math.cos(angle) * dist;
        const y = base.y + Math.sin(angle) * dist;

        if (isOnRamp(x, y)) continue;

        decorations.push({
          type: 'crystal_formation',
          x,
          y,
          scale: 0.5 + random.next() * 0.6,
          rotation: random.next() * Math.PI * 2,
        });
      }
    }
  }

  // Scatter decorations
  if (rules.scatter) {
    const totalDensity =
      (rules.scatter.rocks ?? 0) +
      (rules.scatter.crystals ?? 0) +
      (rules.scatter.trees ?? 0) +
      (rules.scatter.deadTrees ?? 0) +
      (rules.scatter.alienTrees ?? 0) +
      (rules.scatter.debris ?? 0);

    const count = Math.floor(width * height * totalDensity * 0.001);

    for (let i = 0; i < count; i++) {
      const x = 15 + random.next() * (width - 30);
      const y = 15 + random.next() * (height - 30);

      if (isNearBase(x, y, 20) || isOnRamp(x, y) || !isWalkable(x, y)) continue;
      if (isOnShore(x, y, rules.scatter.clearShore ?? 0)) continue;

      // Pick random type based on weights
      const r = random.next() * totalDensity;
      let accumulated = 0;
      let type: MapDecoration['type'] = 'rocks_small';

      accumulated += rules.scatter.rocks ?? 0;
      if (r < accumulated) {
        type = random.next() < 0.5 ? 'rocks_large' : 'rocks_small';
      } else {
        accumulated += rules.scatter.crystals ?? 0;
        if (r < accumulated) {
          type = 'crystal_formation';
        } else {
          accumulated += rules.scatter.trees ?? 0;
          if (r < accumulated) {
            type = pickTree();
          } else {
            accumulated += rules.scatter.deadTrees ?? 0;
            if (r < accumulated) {
              type = 'tree_dead';
            } else {
              accumulated += rules.scatter.alienTrees ?? 0;
              if (r < accumulated) {
                type = 'tree_alien';
              } else {
                type = 'debris';
              }
            }
          }
        }
      }

      decorations.push({
        type,
        x,
        y,
        scale: 0.4 + random.next() * 0.6,
        rotation: random.next() * Math.PI * 2,
      });
    }
  }

  // Add explicit decorations
  if (blueprint.explicitDecorations) {
    for (const dec of blueprint.explicitDecorations) {
      decorations.push({
        type: dec.type,
        x: dec.x,
        y: dec.y,
        scale: dec.scale ?? 1,
        rotation: dec.rotation ?? random.next() * Math.PI * 2,
      });
    }
  }

  return decorations;
}

// ============================================================================
// GENERATION OPTIONS
// ============================================================================

/** Generate a map from its blueprint. */
export function generateMap(blueprint: MapBlueprint): MapData {
  const { meta, canvas, paint, bases, watchTowers, decorationRules } = blueprint;
  const { width, height, biome } = canvas;
  const theme = BIOME_THEMES[biome];
  const seed = decorationRules?.seed ?? Date.now();

  const grid = createGrids(width, height, ELEVATION.LOW);
  executePaintCommands(grid, paint);
  const terrain = generateTerrain(grid, seed);
  clearBaseSites(terrain, bases);

  return {
    id: meta.id,
    name: meta.name,
    author: meta.author ?? 'Unknown',
    description: meta.description ?? '',

    width,
    height,
    terrain,

    spawns: generateSpawns(bases),
    expansions: generateExpansions(bases, terrain, grid),
    watchTowers: (watchTowers ?? []).map(({ x, y, vision }) => ({ x, y, radius: vision })),
    ramps: extractRamps(grid),
    decorations: generateDecorations(blueprint, grid, terrain, bases, seed),

    playerCount: meta.players as 2 | 4 | 6 | 8,
    maxPlayers: meta.players,
    isRanked: true,

    biome,
    fogNear: theme.fogNear,
    fogFar: theme.fogFar,
  };
}
