/**
 * What each tool does to the terrain, given where the mouse was pressed and
 * where it is now.
 */

import type { EditorConfig, EditorMapData, EditorState, ToolConfig } from '../config/EditorConfig';
import {
  band,
  connectedArea,
  ellipse,
  flattenToPlatform,
  paint,
  polygon,
  raise,
  ramp,
  rectangle,
  roughen,
  smooth,
  snapLine,
  strokePath,
  withSymmetry,
  type CellUpdate,
  type Point,
  type Surface,
} from './terrain';

export type ToolSettings = Pick<
  EditorState,
  'selectedElevation' | 'selectedFeature' | 'brushSize' | 'symmetryMode' | 'snapMode'
>;

/** How a tool uses the mouse. */
export type ToolGesture = 'select' | 'stroke' | 'drag' | 'click' | 'polygon';

const GESTURES: Record<ToolConfig['type'], ToolGesture> = {
  select: 'select',
  brush: 'stroke',
  eraser: 'stroke',
  raise: 'stroke',
  lower: 'stroke',
  smooth: 'stroke',
  noise: 'stroke',
  platform_brush: 'stroke',
  convert_platform: 'stroke',
  fill: 'click',
  line: 'drag',
  rect: 'drag',
  ellipse: 'drag',
  ramp: 'drag',
  platform_rect: 'drag',
  platform_polygon: 'polygon',
};

export function getGesture(tool: ToolConfig): ToolGesture {
  return GESTURES[tool.type];
}

function getSurface(config: EditorConfig, tool: ToolConfig, settings: ToolSettings): Surface {
  if (tool.surface) return tool.surface;
  const { selectedElevation, selectedFeature } = settings;
  const level = config.terrain.elevations.find(({ id }) => id === selectedElevation);
  return {
    elevation: selectedElevation,
    feature: selectedFeature === 'none' ? (level?.feature ?? 'none') : selectedFeature,
  };
}

/**
 * The cells a tool changes. `points` are the start and current cell of the
 * mouse, or the corners of a polygon.
 */
export function applyTool(
  config: EditorConfig,
  tool: ToolConfig,
  settings: ToolSettings,
  map: EditorMapData,
  points: readonly Point[]
): CellUpdate[] {
  const from = points[0];
  const to = points[points.length - 1];
  const { brushSize, snapMode, symmetryMode } = settings;
  const surface = getSurface(config, tool, settings);
  const platform: Surface = {
    elevation: settings.selectedElevation,
    feature: 'none',
    isPlatform: true,
  };

  const getUpdates = (): CellUpdate[] => {
    switch (tool.type) {
      case 'select':
        return [];
      case 'brush':
        return paint(map, strokePath(from, to, brushSize), surface);
      case 'eraser':
        return paint(map, strokePath(from, to, brushSize), {
          elevation: config.terrain.defaultElevation,
          feature: config.terrain.defaultFeature,
        });
      case 'fill':
        return paint(map, connectedArea(map, to), surface);
      case 'line':
        return paint(map, band(from, snapLine(from, to, snapMode), brushSize), surface);
      case 'rect':
        return paint(map, rectangle(from, to), surface);
      case 'ellipse':
        return paint(map, ellipse(from, to), surface);
      case 'ramp':
        return ramp(map, from, snapLine(from, to, snapMode), brushSize);
      case 'platform_brush':
        return paint(map, strokePath(from, to, brushSize), platform);
      case 'platform_rect':
        return paint(map, rectangle(from, to), platform);
      case 'platform_polygon':
        return paint(map, polygon(points), platform);
      case 'convert_platform':
        return flattenToPlatform(map, strokePath(from, to, brushSize), from);
      case 'raise':
        return raise(map, to, brushSize, tool.amount ?? 8);
      case 'lower':
        return raise(map, to, brushSize, -(tool.amount ?? 8));
      case 'smooth':
        return smooth(map, to, brushSize);
      case 'noise':
        return roughen(map, to, brushSize, tool.amount ?? 10, to.x * 31 + to.y * 17);
    }
  };
  return withSymmetry(map, getUpdates(), symmetryMode);
}
