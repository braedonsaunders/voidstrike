// Map data structures for RTS-style maps
// Enhanced terrain system with 256 height levels and terrain features

import { deterministicAtan2, deterministicCos, deterministicSin } from '@/utils/DeterministicMath';
import { BiomeType } from '@/rendering/Biomes';

export type TerrainType =
  | 'ground' // Normal walkable terrain (natural, smooth heightmap)
  | 'platform' // Geometric platform (flat surface, vertical cliff edges)
  | 'unwalkable' // Cliffs, deep water, void - completely impassable
  | 'ramp' // Connects different elevations
  | 'unbuildable' // Walkable but can't place buildings
  | 'creep'; // Swarm creep (later)

/**
 * Terrain features overlay terrain type and add gameplay modifiers.
 * A cell can have a terrain type AND a feature.
 */
export type TerrainFeature =
  | 'none' // No special feature
  | 'water_shallow' // Walkable (0.6x speed), unbuildable, no vision block
  | 'water_deep' // Impassable, unbuildable (rendered as lakes/ocean)
  | 'forest_light' // Walkable (0.85x speed), unbuildable, partial vision block
  | 'forest_dense' // Walkable (0.5x speed), unbuildable, full vision block, hides units
  | 'mud' // Walkable (0.4x speed), unbuildable
  | 'road' // Walkable (1.25x speed), unbuildable (faster movement corridors)
  | 'void' // Impassable (map edges, chasms)
  | 'cliff'; // Impassable (sheer drops, no ramps possible)

/**
 * Feature configuration for movement and gameplay
 */
export interface TerrainFeatureConfig {
  walkable: boolean;
  buildable: boolean;
  speedModifier: number; // 1.0 = normal, <1 = slower, >1 = faster
  blocksVision: boolean; // Units inside are hidden from enemies outside
  partialVision: boolean; // Reduces vision range (like tall grass)
  flyingIgnores: boolean; // Flying units ignore this feature
}

/**
 * Feature configurations - defines gameplay behavior
 */
export const TERRAIN_FEATURE_CONFIG: Record<TerrainFeature, TerrainFeatureConfig> = {
  none: {
    walkable: true,
    buildable: true,
    speedModifier: 1.0,
    blocksVision: false,
    partialVision: false,
    flyingIgnores: true,
  },
  water_shallow: {
    walkable: true,
    buildable: false,
    speedModifier: 0.6,
    blocksVision: false,
    partialVision: false,
    flyingIgnores: true,
  },
  water_deep: {
    walkable: false,
    buildable: false,
    speedModifier: 0,
    blocksVision: false,
    partialVision: false,
    flyingIgnores: true,
  },
  forest_light: {
    walkable: true,
    buildable: false,
    speedModifier: 0.85,
    blocksVision: false,
    partialVision: true,
    flyingIgnores: true,
  },
  forest_dense: {
    walkable: true,
    buildable: false,
    speedModifier: 0.5,
    blocksVision: true,
    partialVision: false,
    flyingIgnores: false,
  },
  mud: {
    walkable: true,
    buildable: false,
    speedModifier: 0.4,
    blocksVision: false,
    partialVision: false,
    flyingIgnores: true,
  },
  road: {
    walkable: true,
    buildable: false,
    speedModifier: 1.25,
    blocksVision: false,
    partialVision: false,
    flyingIgnores: true,
  },
  void: {
    walkable: false,
    buildable: false,
    speedModifier: 0,
    blocksVision: false,
    partialVision: false,
    flyingIgnores: false,
  },
  cliff: {
    walkable: false,
    buildable: false,
    speedModifier: 0,
    blocksVision: true,
    partialVision: false,
    flyingIgnores: true,
  },
};

/**
 * Elevation now uses 0-255 range for smooth terrain.
 * Gameplay zones for high-ground advantage:
 * - Low ground: 0-85 (use ~60 for standard low)
 * - Mid ground: 86-170 (use ~140 for standard mid)
 * - High ground: 171-255 (use ~220 for standard high)
 */
export type Elevation = number; // 0-255

/** Standard elevation values for gameplay zones */
export const ELEVATION_LOW = 60;
export const ELEVATION_MID = 140;
export const ELEVATION_HIGH = 220;

/**
 * Convert 0-255 elevation to gameplay zone (low/mid/high)
 */
export function elevationToZone(elevation: Elevation): 'low' | 'mid' | 'high' {
  if (elevation <= 85) return 'low';
  if (elevation <= 170) return 'mid';
  return 'high';
}

/**
 * Get high-ground advantage multiplier based on elevation difference
 */
export function getHighGroundAdvantage(
  attackerElevation: Elevation,
  defenderElevation: Elevation
): number {
  const attackerZone = elevationToZone(attackerElevation);
  const defenderZone = elevationToZone(defenderElevation);

  // Attacking from lower ground has miss chance
  if (attackerZone === 'low' && defenderZone === 'high') return 0.7; // 30% miss
  if (attackerZone === 'low' && defenderZone === 'mid') return 0.85; // 15% miss
  if (attackerZone === 'mid' && defenderZone === 'high') return 0.85; // 15% miss

  return 1.0; // No disadvantage
}

export interface MapCell {
  terrain: TerrainType;
  elevation: Elevation; // 0-255 for smooth terrain
  feature: TerrainFeature; // Overlay feature (forest, water, etc.)
  textureId: number; // For visual variety
}

export interface ResourceNode {
  x: number;
  y: number;
  type: 'minerals' | 'plasma';
  amount: number;
}

export interface SpawnPoint {
  x: number;
  y: number;
  playerSlot: number; // 1, 2, etc.
  rotation: number; // Camera starting rotation
}

export interface Expansion {
  name: string;
  x: number;
  y: number;
  minerals: ResourceNode[];
  plasma: ResourceNode[];
  isMain?: boolean;
  isNatural?: boolean;
}

export interface WatchTower {
  x: number;
  y: number;
  radius: number; // Vision radius
}

export interface Ramp {
  x: number;
  y: number;
  width: number;
  height: number;
  direction: 'north' | 'south' | 'east' | 'west';
  fromElevation: Elevation; // 0-255 scale
  toElevation: Elevation; // 0-255 scale
}

// Decoration types that can be placed on maps
/** Each one has a model of the same name in public/models/decorations. */
export type DecorationType =
  | 'tree_pine_tall'
  | 'tree_dead'
  | 'tree_broadleaf'
  | 'tree_alien'
  | 'tree_palm'
  | 'tree_mushroom'
  | 'rocks_large'
  | 'rocks_small'
  | 'rock_single'
  | 'crystal_formation'
  | 'shrub'
  | 'debris'
  | 'ruined_wall'
  | 'alien_tower';

/** What grows in a biome. */
export const BIOME_TREES: Record<MapData['biome'], readonly DecorationType[]> = {
  grassland: ['tree_broadleaf', 'tree_pine_tall'],
  desert: ['tree_dead', 'tree_palm'],
  frozen: ['tree_pine_tall', 'tree_dead'],
  volcanic: ['tree_dead'],
  void: ['tree_alien'],
  jungle: ['tree_broadleaf', 'tree_palm', 'tree_broadleaf', 'tree_mushroom'],
  ocean: ['tree_palm', 'tree_broadleaf'],
};

export interface MapDecoration {
  type: DecorationType;
  x: number;
  y: number;
  scale?: number; // Default 1.0
  rotation?: number; // Radians, default random
}

export interface MapData {
  id: string;
  name: string;
  author: string;
  description: string;

  // Dimensions
  width: number;
  height: number;

  // Terrain grid
  terrain: MapCell[][];

  // Game elements
  spawns: SpawnPoint[];
  expansions: Expansion[];
  watchTowers: WatchTower[];
  ramps: Ramp[];
  decorations?: MapDecoration[]; // Explicit decoration placements

  // Metadata
  playerCount: 2 | 4 | 6 | 8; // Designed player count for this map
  maxPlayers: number; // Maximum supported players
  isRanked: boolean;
  thumbnailUrl?: string;

  // Visual - biome determines colors, decorations, particles, etc.
  biome: BiomeType;

  // Special mode maps (e.g., battle simulator) - hidden from lobby selection
  isSpecialMode?: boolean;

  // Fog settings (optional - biome provides defaults)
  fogNear?: number;
  fogFar?: number;
}

// Helper to create a blank terrain grid
export function createTerrainGrid(
  width: number,
  height: number,
  defaultTerrain: TerrainType = 'ground',
  defaultElevation: Elevation = ELEVATION_MID,
  defaultFeature: TerrainFeature = 'none'
): MapCell[][] {
  const grid: MapCell[][] = [];

  for (let y = 0; y < height; y++) {
    grid[y] = [];
    for (let x = 0; x < width; x++) {
      grid[y][x] = {
        terrain: defaultTerrain,
        elevation: defaultElevation,
        feature: defaultFeature,
        textureId: Math.floor(Math.random() * 4), // Random texture variation
      };
    }
  }

  return grid;
}

// Standard resource amounts
export const MINERAL_NORMAL = 1500; // Standard mineral patches
export const MINERAL_CLOSE = 900; // Close/small mineral patches (2 per base)
export const MINERAL_GOLD = 900; // Gold/rich mineral patches
export const GAS_NORMAL = 2250; // Standard plasma geyser

// Helper to create mineral arc (8 patches in a crescent shape)
// The arc faces toward the base center
// mineralCenterX/Y: center of the mineral arc (should be ~7 units from CC center)
// baseCenterX/Y: position of the command center
// isGold: if true, all patches have 900 minerals (gold base)
export function createMineralLine(
  mineralCenterX: number,
  mineralCenterY: number,
  baseCenterX: number,
  baseCenterY: number,
  amount: number = MINERAL_NORMAL,
  isGold: boolean = false
): ResourceNode[] {
  const minerals: ResourceNode[] = [];

  // 8 mineral patches in a tight arc formation
  const arcRadius = 3.5; // Distance from arc center to patches (tighter arc)
  const arcSpread = Math.PI * 0.65; // ~117 degrees total arc spread

  // Calculate angle from mineral center toward base center
  const dx = baseCenterX - mineralCenterX;
  const dy = baseCenterY - mineralCenterY;
  const angleToBase = deterministicAtan2(dy, dx);

  for (let i = 0; i < 8; i++) {
    // Distribute patches along the arc, facing the base
    const t = (i - 3.5) / 3.5; // -1 to 1, centered
    const angle = angleToBase + t * (arcSpread / 2);

    // Alternate rows for depth - closer patches are even indices
    const radiusVariation = i % 2 === 0 ? 0 : 0.8;
    const r = arcRadius + radiusVariation;

    // Position relative to mineral center, patches curve AWAY from base
    const x = mineralCenterX - deterministicCos(angle) * r;
    const y = mineralCenterY - deterministicSin(angle) * r;

    // Gold bases have all 900, regular bases have 6x normal + 2x 900 (close patches)
    let patchAmount: number;
    if (isGold) {
      patchAmount = MINERAL_GOLD;
    } else {
      patchAmount = i < 6 ? amount : MINERAL_CLOSE;
    }

    minerals.push({
      x: Math.round(x * 2) / 2, // Snap to 0.5 grid
      y: Math.round(y * 2) / 2,
      type: 'minerals',
      amount: patchAmount,
    });
  }

  return minerals;
}

// Helper to create plasma geysers (typically 2 per base)
// Places geysers at the ends of the mineral arc, forming a continuous crescent
// mineralCenterX/Y: center of the mineral arc
// baseCenterX/Y: position of the command center
export function createPlasmaGeysers(
  mineralCenterX: number,
  mineralCenterY: number,
  baseCenterX: number,
  baseCenterY: number,
  amount: number = 2250
): ResourceNode[] {
  // Calculate angle from mineral center toward base center
  const dx = baseCenterX - mineralCenterX;
  const dy = baseCenterY - mineralCenterY;
  const angleToBase = deterministicAtan2(dy, dx);

  // Match mineral arc parameters from createMineralLine
  const arcRadius = 3.5; // Same base radius as minerals
  const arcSpread = Math.PI * 0.65; // ~117 degrees total arc spread

  // Place geysers further from minerals for cleaner base layout
  // Mineral arc ends at ±(arcSpread/2) = ±58.5 degrees
  // Place geysers at ±75 degrees with more distance from mineral center
  const geyserAngleOffset = arcSpread / 2 + Math.PI * 0.09; // ~75 degrees from center
  const geyserRadius = arcRadius + 3.0; // Significantly further out than minerals

  // Calculate geyser positions - at the ends of the mineral arc, curving away from base
  const geyser1Angle = angleToBase + geyserAngleOffset;
  const geyser2Angle = angleToBase - geyserAngleOffset;

  return [
    {
      x: Math.round((mineralCenterX - deterministicCos(geyser1Angle) * geyserRadius) * 2) / 2,
      y: Math.round((mineralCenterY - deterministicSin(geyser1Angle) * geyserRadius) * 2) / 2,
      type: 'plasma',
      amount,
    },
    {
      x: Math.round((mineralCenterX - deterministicCos(geyser2Angle) * geyserRadius) * 2) / 2,
      y: Math.round((mineralCenterY - deterministicSin(geyser2Angle) * geyserRadius) * 2) / 2,
      type: 'plasma',
      amount,
    },
  ];
}

// STANDARD mineral distance from CC
const MINERAL_DISTANCE = 7; // 7 units from CC center to mineral arc center
// Natural expansions place minerals further to keep ramp paths clear
export const MINERAL_DISTANCE_NATURAL = 10;

/**
 * Create minerals and geysers for a base at standardized distance.
 * This ensures uniform resource placement across all maps.
 *
 * @param baseX - X position of the command center
 * @param baseY - Y position of the command center
 * @param direction - Angle in radians where minerals face (0 = right, PI/2 = down, PI = left, -PI/2 = up)
 * @param mineralAmount - Amount per normal mineral patch (default 1500, close patches always 900)
 * @param gasAmount - Amount per geyser (default 2250)
 * @param isGold - If true, all mineral patches have 900 minerals (gold/rich base)
 * @param mineralDistance - Distance from base center to mineral arc center (default 7, use MINERAL_DISTANCE_NATURAL=10 for naturals)
 */
export function createBaseResources(
  baseX: number,
  baseY: number,
  direction: number,
  mineralAmount: number = MINERAL_NORMAL,
  gasAmount: number = GAS_NORMAL,
  isGold: boolean = false,
  mineralDistance: number = MINERAL_DISTANCE
): { minerals: ResourceNode[]; plasma: ResourceNode[] } {
  // Place mineral center at specified distance from base
  const mineralCenterX = baseX + deterministicCos(direction) * mineralDistance;
  const mineralCenterY = baseY + deterministicSin(direction) * mineralDistance;

  return {
    minerals: createMineralLine(
      mineralCenterX,
      mineralCenterY,
      baseX,
      baseY,
      mineralAmount,
      isGold
    ),
    plasma: createPlasmaGeysers(mineralCenterX, mineralCenterY, baseX, baseY, gasAmount),
  };
}

// Helper directions for createBaseResources
export const DIR = {
  UP: -Math.PI / 2,
  DOWN: Math.PI / 2,
  LEFT: Math.PI,
  RIGHT: 0,
  UP_LEFT: (-Math.PI * 3) / 4,
  UP_RIGHT: -Math.PI / 4,
  DOWN_LEFT: (Math.PI * 3) / 4,
  DOWN_RIGHT: Math.PI / 4,
};
