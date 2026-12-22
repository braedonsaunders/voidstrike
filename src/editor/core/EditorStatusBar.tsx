'use client';

import type { EditorConfig, EditorObject, ToolConfig } from '../config/EditorConfig';
import type { EditorStore } from '../hooks/useEditorState';
import { getObjectType } from '../objects';
import { getGesture, type ToolGesture } from '../tools/applyTool';
import type { Point } from '../tools/terrain';

export interface EditorStatusBarProps {
  config: EditorConfig;
  store: EditorStore;
  tool: ToolConfig;
  cursor: Point | null;
  hoveredObject: EditorObject | null;
  /** Corners of the polygon being drawn. */
  polygonCorners: number;
}

const HINTS: Record<ToolGesture, string> = {
  select: 'Click to select, drag to move, Shift+click to select more',
  stroke: 'Hold and drag to paint',
  drag: 'Drag from one end to the other',
  click: 'Click an area to fill it',
  polygon: 'Click to add corners',
};

/** Says what the mouse would do and what is under it. */
export function EditorStatusBar({
  config,
  store: { state },
  tool,
  cursor,
  hoveredObject,
  polygonCorners,
}: EditorStatusBarProps) {
  const cell = cursor && state.mapData?.terrain[cursor.y]?.[cursor.x];
  const placing = state.placingType && getObjectType(config, { type: state.placingType });
  const hovered = hoveredObject && getObjectType(config, hoveredObject);
  const feature = config.terrain.features.find(({ id }) => id === cell?.feature);

  let hint = HINTS[getGesture(tool)];
  if (placing) hint = 'Click to place, Esc to stop';
  else if (polygonCorners > 0) hint = 'Enter or click the first corner to finish, Esc to cancel';

  return (
    <div
      className="absolute inset-x-0 bottom-0 flex h-7 items-center gap-4 border-t border-void-800 bg-editor px-3 text-xs text-void-300"
    >
      <span className="text-white">
        {placing ? `${placing.icon} Place ${placing.name}` : `${tool.icon} ${tool.name}`}
      </span>
      <span className="text-void-400">{hint}</span>
      <span className="flex-1" />
      {hovered && <span>{`${hovered.icon} ${hovered.name}`}</span>}
      {cursor && cell && (
        <span className="font-mono">
          {`${cursor.x}, ${cursor.y} · height ${cell.elevation}`}
          {cell.terrain === 'ramp' && ' · ramp'}
          {cell.terrain === 'platform' && ' · platform'}
          {feature && feature.id !== 'none' && ` · ${feature.name.toLowerCase()}`}
          {cell.terrain === 'unwalkable' && ' · blocked'}
        </span>
      )}
      {state.selectedObjects.length > 0 && (
        <span className="text-white">{state.selectedObjects.length} selected</span>
      )}
    </div>
  );
}
