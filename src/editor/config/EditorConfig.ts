/**
 * Types shared by the map editor's configuration, state and UI.
 */

import type { MapCell, TerrainFeature } from '@/data/maps/MapTypes';
import type { BiomeType } from '@/rendering/Biomes';

// ============================================
// TERRAIN CONFIGURATION
// ============================================

/**
 * Defines an elevation level in the terrain system.
 * Can represent discrete levels (0, 1, 2) or continuous ranges (0-255).
 */
export interface ElevationConfig {
  /** Unique identifier for this elevation */
  id: number;
  /** Display name */
  name: string;
  /** Hex color for rendering in editor */
  color: string;
  /** Description shown in tooltips */
  description?: string;
  /** Whether units can walk on this elevation */
  walkable: boolean;
  /** Whether buildings can be placed */
  buildable?: boolean;
  /** Surface painted along with this elevation, such as water */
  feature?: TerrainFeature;
  /** Optional keyboard shortcut (e.g., '1', '2') */
  shortcut?: string;
}

/**
 * Defines a terrain feature (water, forest, etc.)
 */
export interface TerrainFeatureConfig {
  /** Unique identifier */
  id: TerrainFeature;
  /** Display name */
  name: string;
  /** Icon or emoji for UI */
  icon: string;
  /** Hex color for rendering */
  color: string;
  /** Whether units can walk through */
  walkable: boolean;
  /** Whether buildings can be placed */
  buildable: boolean;
  /** Movement speed modifier (1.0 = normal) */
  speedModifier?: number;
  /** Whether it blocks vision */
  blocksVision?: boolean;
}

/**
 * Complete terrain configuration
 */
export interface TerrainConfig {
  /** Available elevation levels */
  elevations: ElevationConfig[];
  /** Available terrain features */
  features: TerrainFeatureConfig[];
  /** Default elevation for new maps */
  defaultElevation: number;
  /** Default feature for new cells */
  defaultFeature: TerrainFeature;
  /** Elevation range mode: 'discrete' (0,1,2) or 'continuous' (0-255) */
  elevationMode: 'discrete' | 'continuous';
  /** For continuous mode: min value */
  elevationMin?: number;
  /** For continuous mode: max value */
  elevationMax?: number;
}

// ============================================
// TOOL CONFIGURATION
// ============================================

/**
 * Built-in tool types supported by the editor
 */
export type BuiltInToolType =
  | 'select'           // Select and move objects
  | 'brush'            // Paint terrain/elevation
  | 'fill'             // Flood fill area
  | 'ramp'             // Draw ramps between elevations
  | 'eraser'           // Clear/reset terrain
  | 'line'             // Draw lines between two points
  | 'rect'             // Draw rectangles
  | 'ellipse'          // Draw ellipses
  | 'raise'            // Raise elevation with falloff
  | 'lower'            // Lower elevation with falloff
  | 'smooth'           // Smooth terrain (average neighbors)
  | 'noise'            // Add procedural elevation noise
  | 'platform_brush'   // Paint geometric platform terrain
  | 'platform_rect'    // Draw rectangular platform
  | 'platform_polygon' // Draw polygon platform (click vertices)
  | 'convert_platform'; // Convert natural terrain to platform

/** Directions allowed for lines and ramps */
export type SnapMode = 'none' | 'orthogonal' | '45deg';

/**
 * Tool configuration
 */
export interface ToolConfig {
  /** Tool identifier */
  id: string;
  /** Display name */
  name: string;
  /** Icon (emoji or icon component name) */
  icon: string;
  /** Keyboard shortcut */
  shortcut: string;
  /** Tool type (built-in or custom) */
  type: BuiltInToolType;
  /** Whether tool supports brush size */
  hasBrushSize?: boolean;
  /** Min brush size */
  minBrushSize?: number;
  /** Max brush size */
  maxBrushSize?: number;
  /** What the tool paints instead of the selected elevation and feature */
  surface?: { elevation?: number; feature: TerrainFeature };
  /** How strongly sculpting tools change the ground */
  amount?: number;
}

// ============================================
// OBJECT CONFIGURATION
// ============================================

/**
 * Defines a placeable object type (bases, watch towers, etc.)
 */
export interface ObjectTypeConfig {
  /** Unique identifier */
  id: string;
  /** Category for grouping in UI */
  category: string;
  /** Display name */
  name: string;
  /** Icon for UI */
  icon: string;
  /** Color for rendering */
  color: string;
  /** Default size/radius */
  defaultRadius?: number;
  /** Additional properties for this object type */
  properties?: ObjectPropertyConfig[];
}

/**
 * Defines an editable property on an object
 */
export interface ObjectPropertyConfig {
  /** Property key */
  key: string;
  /** Display name */
  name: string;
  /** Property type */
  type: 'string' | 'number' | 'boolean' | 'select' | 'color';
  /** Default value */
  defaultValue?: unknown;
  /** For select type: available options */
  options?: Array<{ value: string | number; label: string }>;
  /** Min value for numbers */
  min?: number;
  /** Max value for numbers */
  max?: number;
}

// ============================================
// BIOME / THEME CONFIGURATION
// ============================================

/**
 * Defines a visual theme/biome
 */
export interface BiomeConfig {
  /** Unique identifier */
  id: BiomeType;
  /** Display name */
  name: string;
}

// ============================================
// UI CONFIGURATION
// ============================================

/**
 * Panel configuration
 */
export interface PanelConfig {
  /** Panel identifier */
  id: string;
  /** Display name (tab label) */
  name: string;
  /** Icon for tab */
  icon?: string;
  /** Panel type */
  type: 'paint' | 'objects' | 'settings' | 'validate' | 'ai' | 'selected';
}

// ============================================
// MAP DATA INTERFACE
// ============================================

/**
 * Generic object instance in the map
 */
export interface EditorObject {
  /** Unique instance ID */
  id: string;
  /** Object type ID (references ObjectTypeConfig) */
  type: string;
  /** X position */
  x: number;
  /** Y position */
  y: number;
  /** Optional radius/size */
  radius?: number;
  /** Additional properties */
  properties?: Record<string, unknown>;
}

/**
 * The map being edited. Never changed in place: every edit makes a new one that
 * shares whatever stayed the same, which is what makes undo cheap.
 */
export interface EditorMapData {
  /** Map identifier */
  id: string;
  /** Map name */
  name: string;
  /** Map width in cells */
  width: number;
  /** Map height in cells */
  height: number;
  /** Terrain grid */
  terrain: MapCell[][];
  /** Placed objects */
  objects: EditorObject[];
  /** Active biome/theme ID */
  biomeId: BiomeType;
  author: string;
  description: string;
}

// ============================================
// VALIDATION
// ============================================

export interface ValidationIssue {
  type: 'error' | 'warning';
  message: string;
  location?: { x: number; y: number };
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

// ============================================
// EDITOR CONFIGURATION
// ============================================

/**
 * Complete editor configuration
 */
export interface EditorConfig {
  /** Editor name/title */
  name: string;
  /** Version string */
  version?: string;

  /** Terrain configuration */
  terrain: TerrainConfig;

  /** Available tools */
  tools: ToolConfig[];

  /** Object types that can be placed */
  objectTypes: ObjectTypeConfig[];

  /** Available biomes/themes */
  biomes: BiomeConfig[];

  /** Panel configuration */
  panels: PanelConfig[];
}

// ============================================
// EDITOR STATE
// ============================================

/** How edits repeat across the map */
export type SymmetryMode = 'none' | 'x' | 'y' | 'rotate' | 'both' | 'radial4' | 'radial8';

/** Runtime editor state (internal) */
export interface EditorState {
  /** Currently loaded map data */
  mapData: EditorMapData | null;
  /** Active tool ID */
  activeTool: string;
  /** Object type placed by the next click, or null while using a tool */
  placingType: string | null;
  /** Selected elevation */
  selectedElevation: number;
  /** Selected feature */
  selectedFeature: TerrainFeature;
  /** Brush size */
  brushSize: number;
  /** Selected objects */
  selectedObjects: string[];
  /** Active panel */
  activePanel: string;
  /** Symmetry mode for terrain and new objects */
  symmetryMode: SymmetryMode;
  /** Allowed directions for lines and ramps */
  snapMode: SnapMode;
}
