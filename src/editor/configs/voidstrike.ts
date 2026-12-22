/**
 * VOIDSTRIKE Map Editor Configuration
 *
 * This file configures the generic map editor for the VOIDSTRIKE RTS game.
 * Modify this file to change elevation levels, terrain features, tools,
 * biomes, and other editor settings specific to your game.
 */

import {
  ArrowDownToLine,
  ArrowUpFromLine,
  AudioWaveform,
  Box,
  Brush,
  Circle,
  CircleCheck,
  CircleDashed,
  Droplet,
  Eraser,
  Hexagon,
  Map as MapIcon,
  Mountain,
  MousePointer2,
  Orbit,
  PaintBucket,
  Pentagon,
  RectangleHorizontal,
  Replace,
  Route,
  Slash,
  SlidersHorizontal,
  Sparkles,
  Spline,
  Square,
  TreePine,
  Trees,
  TriangleRight,
  Waves,
} from 'lucide-react';
import type { DecorationType } from '@/data/maps/MapTypes';
import type {
  EditorConfig,
  TerrainConfig,
  ToolConfig,
  ObjectPropertyConfig,
  ObjectTypeConfig,
  BiomeConfig,
  PanelConfig,
} from '../config/EditorConfig';

// ============================================
// TERRAIN CONFIGURATION
// ============================================

/**
 * VOIDSTRIKE uses a continuous 0-255 elevation system.
 * Gameplay zones:
 * - Low ground: 0-85 (disadvantage when attacking uphill)
 * - Mid ground: 86-170 (neutral)
 * - High ground: 171-255 (advantage when attacking downhill)
 */
export const VOIDSTRIKE_TERRAIN: TerrainConfig = {
  elevationMode: 'continuous',
  elevationMin: 0,
  elevationMax: 255,
  defaultElevation: 140, // Mid ground
  defaultFeature: 'none',

  // Discrete elevation presets for the UI
  elevations: [
    {
      id: 0,
      name: 'Void',
      color: '#0a0015',
      feature: 'void',
      description: 'Impassable void (map edges, chasms)',
      walkable: false,
      buildable: false,
      shortcut: '0',
    },
    {
      id: 30,
      name: 'Water',
      color: '#1e3a5f',
      feature: 'water_deep',
      description: 'Deep water - impassable',
      walkable: false,
      buildable: false,
      shortcut: '1',
    },
    {
      id: 60,
      name: 'Low',
      color: '#2d4a3e',
      description: 'Low ground - disadvantage attacking uphill',
      walkable: true,
      buildable: true,
      shortcut: '2',
    },
    {
      id: 140,
      name: 'Mid',
      color: '#4a6b4a',
      description: 'Medium ground - standard terrain',
      walkable: true,
      buildable: true,
      shortcut: '3',
    },
    {
      id: 220,
      name: 'High',
      color: '#6b8b4a',
      description: 'High ground - advantage attacking downhill',
      walkable: true,
      buildable: true,
      shortcut: '4',
    },
    {
      id: 255,
      name: 'Cliff',
      color: '#8b7355',
      feature: 'cliff',
      description: 'Impassable cliff edge',
      walkable: false,
      buildable: false,
      shortcut: '5',
    },
  ],

  // Terrain features that can overlay elevation
  features: [
    {
      id: 'none',
      name: 'None',
      icon: Square,
      color: 'transparent',
      walkable: true,
      buildable: true,
    },
    {
      id: 'water_shallow',
      name: 'Shallow Water',
      icon: Droplet,
      color: '#4fc3f7',
      walkable: true,
      buildable: false,
      speedModifier: 0.6,
    },
    {
      id: 'water_deep',
      name: 'Deep Water',
      icon: Waves,
      color: '#1565c0',
      walkable: false,
      buildable: false,
    },
    {
      id: 'forest_light',
      name: 'Light Forest',
      icon: TreePine,
      color: '#4caf50',
      walkable: true,
      buildable: false,
      speedModifier: 0.85,
    },
    {
      id: 'forest_dense',
      name: 'Dense Forest',
      icon: Trees,
      color: '#2e7d32',
      walkable: true,
      buildable: false,
      speedModifier: 0.5,
      blocksVision: true,
    },
    {
      id: 'mud',
      name: 'Mud',
      icon: CircleDashed,
      color: '#795548',
      walkable: true,
      buildable: false,
      speedModifier: 0.4,
    },
    {
      id: 'road',
      name: 'Road',
      icon: Route,
      color: '#9e9e9e',
      walkable: true,
      buildable: false,
      speedModifier: 1.25,
    },
    {
      id: 'void',
      name: 'Void',
      icon: Orbit,
      color: '#0a0015',
      walkable: false,
      buildable: false,
    },
    {
      id: 'cliff',
      name: 'Cliff',
      icon: Mountain,
      color: '#8d6e63',
      walkable: false,
      buildable: false,
      blocksVision: true,
    },
  ],
};

// ============================================
// TOOLS CONFIGURATION
// ============================================

export const VOIDSTRIKE_TOOLS: ToolConfig[] = [
  { id: 'select', name: 'Select', icon: MousePointer2, shortcut: 'V', type: 'select' },

  // Painting
  {
    id: 'brush',
    name: 'Brush',
    icon: Brush,
    shortcut: 'B',
    type: 'brush',
    hasBrushSize: true,
    minBrushSize: 0,
    maxBrushSize: 30,
  },
  { id: 'fill', name: 'Fill', icon: PaintBucket, shortcut: 'G', type: 'fill' },
  {
    id: 'eraser',
    name: 'Eraser',
    icon: Eraser,
    shortcut: 'E',
    type: 'eraser',
    hasBrushSize: true,
    minBrushSize: 0,
    maxBrushSize: 30,
  },

  // Shapes, drawn by dragging
  {
    id: 'line',
    name: 'Line',
    icon: Slash,
    shortcut: 'L',
    type: 'line',
    hasBrushSize: true,
    minBrushSize: 1,
    maxBrushSize: 20,
  },
  { id: 'rect', name: 'Rectangle', icon: Square, shortcut: 'U', type: 'rect' },
  { id: 'ellipse', name: 'Ellipse', icon: Circle, shortcut: 'O', type: 'ellipse' },
  {
    id: 'ramp',
    name: 'Ramp',
    icon: TriangleRight,
    shortcut: 'R',
    type: 'ramp',
    hasBrushSize: true,
    minBrushSize: 3,
    maxBrushSize: 20,
  },

  // Surfaces painted at the height that is already there
  {
    id: 'water',
    name: 'Water',
    icon: Waves,
    shortcut: 'W',
    type: 'brush',
    hasBrushSize: true,
    minBrushSize: 0,
    maxBrushSize: 30,
    surface: { feature: 'water_deep' },
  },
  {
    id: 'forest',
    name: 'Forest',
    icon: TreePine,
    shortcut: 'F',
    type: 'brush',
    hasBrushSize: true,
    minBrushSize: 0,
    maxBrushSize: 30,
    surface: { feature: 'forest_light' },
  },
  {
    id: 'border',
    name: 'Cliff',
    icon: Mountain,
    shortcut: 'X',
    type: 'brush',
    hasBrushSize: true,
    minBrushSize: 0,
    maxBrushSize: 30,
    surface: { elevation: 255, feature: 'cliff' },
  },

  // Platforms: level, built ground with hard edges
  {
    id: 'platform_brush',
    name: 'Platform',
    icon: Hexagon,
    shortcut: 'I',
    type: 'platform_brush',
    hasBrushSize: true,
    minBrushSize: 0,
    maxBrushSize: 30,
  },
  {
    id: 'platform_rect',
    name: 'Platform Rect',
    icon: RectangleHorizontal,
    shortcut: 'Shift+I',
    type: 'platform_rect',
  },
  {
    id: 'platform_polygon',
    name: 'Platform Polygon',
    icon: Pentagon,
    shortcut: 'Alt+I',
    type: 'platform_polygon',
  },
  {
    id: 'convert_platform',
    name: 'To Platform',
    icon: Replace,
    shortcut: 'C',
    type: 'convert_platform',
    hasBrushSize: true,
    minBrushSize: 0,
    maxBrushSize: 30,
  },

  // Sculpting
  {
    id: 'raise',
    name: 'Raise',
    icon: ArrowUpFromLine,
    shortcut: 'T',
    type: 'raise',
    hasBrushSize: true,
    minBrushSize: 1,
    maxBrushSize: 30,
    amount: 8,
  },
  {
    id: 'lower',
    name: 'Lower',
    icon: ArrowDownToLine,
    shortcut: 'Y',
    type: 'lower',
    hasBrushSize: true,
    minBrushSize: 1,
    maxBrushSize: 30,
    amount: 8,
  },
  {
    id: 'smooth',
    name: 'Smooth',
    icon: Spline,
    shortcut: 'H',
    type: 'smooth',
    hasBrushSize: true,
    minBrushSize: 1,
    maxBrushSize: 30,
  },
  {
    id: 'noise',
    name: 'Noise',
    icon: AudioWaveform,
    shortcut: 'N',
    type: 'noise',
    hasBrushSize: true,
    minBrushSize: 1,
    maxBrushSize: 30,
    amount: 10,
  },
];

/** How tools are grouped in the toolbar and the paint panel. */
export const TOOL_GROUPS: Array<{ id: string; name: string; tools: string[] }> = [
  { id: 'paint', name: 'Paint', tools: ['brush', 'fill', 'eraser'] },
  { id: 'shapes', name: 'Shapes', tools: ['line', 'rect', 'ellipse', 'ramp'] },
  { id: 'surfaces', name: 'Surfaces', tools: ['water', 'forest', 'border'] },
  {
    id: 'platform',
    name: 'Platform',
    tools: ['platform_brush', 'platform_rect', 'platform_polygon', 'convert_platform'],
  },
  { id: 'sculpt', name: 'Sculpt', tools: ['raise', 'lower', 'smooth', 'noise'] },
];

// ============================================
// OBJECT TYPES
// ============================================

const DECORATIONS: Array<[id: DecorationType, name: string, color: string, radius: number]> = [
  ['tree_pine_tall', 'Pine Tree', '#2e7d32', 2],
  ['tree_broadleaf', 'Broadleaf Tree', '#558b2f', 2],
  ['tree_dead', 'Dead Tree', '#5d4037', 1.5],
  ['tree_alien', 'Alien Tree', '#9c27b0', 2],
  ['tree_palm', 'Palm Tree', '#4caf50', 2],
  ['tree_mushroom', 'Giant Mushroom', '#e91e63', 2],
  ['shrub', 'Shrub', '#66bb6a', 1],
  ['rocks_large', 'Large Rocks', '#757575', 3],
  ['rocks_small', 'Small Rocks', '#616161', 1],
  ['rock_single', 'Single Rock', '#78909c', 2],
  ['crystal_formation', 'Crystals', '#7c4dff', 2],
  ['alien_tower', 'Alien Tower', '#ff5722', 3],
  ['ruined_wall', 'Ruined Wall', '#8d6e63', 4],
  ['debris', 'Debris', '#546e7a', 1.5],
];

const MINERAL_DIRECTION: ObjectPropertyConfig = {
  key: 'mineralDirection',
  name: 'Resources',
  type: 'select',
  options: [
    { value: 'up', label: 'Up' },
    { value: 'up_right', label: 'Up right' },
    { value: 'right', label: 'Right' },
    { value: 'down_right', label: 'Down right' },
    { value: 'down', label: 'Down' },
    { value: 'down_left', label: 'Down left' },
    { value: 'left', label: 'Left' },
    { value: 'up_left', label: 'Up left' },
  ],
};

export const VOIDSTRIKE_OBJECTS: ObjectTypeConfig[] = [
  // Base locations
  {
    id: 'main_base',
    category: 'bases',
    name: 'Main Base',
    icon: 'headquarters',
    color: '#ffeb3b',
    defaultRadius: 12,
    properties: [
      { key: 'playerSlot', name: 'Player', type: 'number', min: 1, max: 8 },
      MINERAL_DIRECTION,
    ],
  },
  {
    id: 'natural',
    category: 'bases',
    name: 'Natural Expansion',
    icon: 'headquarters',
    color: '#8bc34a',
    defaultRadius: 12,
    properties: [MINERAL_DIRECTION],
  },
  {
    id: 'third',
    category: 'bases',
    name: 'Third Base',
    icon: 'headquarters',
    color: '#ba68c8',
    defaultRadius: 12,
    properties: [MINERAL_DIRECTION],
  },
  {
    id: 'fourth',
    category: 'bases',
    name: 'Fourth Base',
    icon: 'headquarters',
    color: '#7986cb',
    defaultRadius: 12,
    properties: [MINERAL_DIRECTION],
  },
  {
    id: 'gold',
    category: 'bases',
    name: 'Gold Base',
    icon: 'minerals',
    color: '#ffc107',
    defaultRadius: 12,
    properties: [MINERAL_DIRECTION],
  },

  // Watch towers
  {
    id: 'watch_tower',
    category: 'objects',
    name: 'Watch Tower',
    icon: 'watch_tower',
    color: '#ff9800',
    defaultRadius: 3,
    properties: [
      {
        key: 'visionRadius',
        name: 'Vision Radius',
        type: 'number',
        defaultValue: 22,
        min: 10,
        max: 40,
      },
    ],
  },

  ...DECORATIONS.map(([id, name, color, defaultRadius]): ObjectTypeConfig => ({
    id: `decoration_${id}`,
    category: 'decorations',
    name,
    icon: id,
    color,
    defaultRadius,
    properties: [
      { key: 'scale', name: 'Scale', type: 'number', defaultValue: 1, min: 0.25, max: 4 },
      { key: 'rotation', name: 'Rotation', type: 'number', defaultValue: 0 },
    ],
  })),
];

// ============================================
// BIOMES
// ============================================

export const VOIDSTRIKE_BIOMES: BiomeConfig[] = [
  { id: 'grassland', name: 'Grassland' },
  { id: 'desert', name: 'Desert' },
  { id: 'frozen', name: 'Frozen' },
  { id: 'volcanic', name: 'Volcanic' },
  { id: 'jungle', name: 'Jungle' },
  { id: 'ocean', name: 'Ocean' },
  { id: 'void', name: 'Void' },
];

// ============================================
// PANELS
// ============================================

export const VOIDSTRIKE_PANELS: PanelConfig[] = [
  { id: 'paint', name: 'Paint', icon: Brush, type: 'paint' },
  { id: 'objects', name: 'Place', icon: Box, type: 'objects' },
  { id: 'selected', name: 'Edit', icon: SlidersHorizontal, type: 'selected' },
  { id: 'settings', name: 'Map', icon: MapIcon, type: 'settings' },
  { id: 'ai', name: 'AI', icon: Sparkles, type: 'ai' },
  { id: 'validate', name: 'Check', icon: CircleCheck, type: 'validate' },
];

// ============================================
// COMPLETE CONFIGURATION
// ============================================

export const VOIDSTRIKE_EDITOR_CONFIG: EditorConfig = {
  name: 'VOIDSTRIKE Map Editor',
  version: '1.0.0',

  terrain: VOIDSTRIKE_TERRAIN,
  tools: VOIDSTRIKE_TOOLS,
  objectTypes: VOIDSTRIKE_OBJECTS,
  biomes: VOIDSTRIKE_BIOMES,
  panels: VOIDSTRIKE_PANELS,
};
