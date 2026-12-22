'use client';

import type { EditorConfig, SnapMode, SymmetryMode } from '../config/EditorConfig';
import { TOOL_GROUPS } from '../configs/voidstrike';
import type { EditorStore } from '../hooks/useEditorState';
import { Dropdown, MenuItem } from './Dropdown';

const SYMMETRY_MODES: Array<{ id: SymmetryMode; name: string; icon: string }> = [
  { id: 'none', name: 'No symmetry', icon: '○' },
  { id: 'rotate', name: 'Half turn', icon: '↻' },
  { id: 'x', name: 'Left and right', icon: '↔' },
  { id: 'y', name: 'Top and bottom', icon: '↕' },
  { id: 'both', name: 'Both sides', icon: '⊕' },
  { id: 'radial4', name: 'Quarter turns', icon: '✦' },
  { id: 'radial8', name: 'Eightfold', icon: '✸' },
];

const SNAP_MODES: Array<{ id: SnapMode; name: string; icon: string }> = [
  { id: 'none', name: 'Any angle', icon: '○' },
  { id: '45deg', name: '45° steps', icon: '╳' },
  { id: 'orthogonal', name: '90° steps', icon: '┼' },
];

const Divider = () => <div className="mx-1 h-6 w-px bg-void-800" />;

/** The tools at a glance, for when the paint panel is closed. */
export function EditorToolbar({ config, store }: { config: EditorConfig; store: EditorStore }) {
  const { state, configure } = store;
  const activeTool = config.tools.find(({ id }) => id === state.activeTool);
  const [select] = config.tools;
  const isPlacing = state.placingType !== null;
  const symmetry = SYMMETRY_MODES.find(({ id }) => id === state.symmetryMode)!;
  const snap = SNAP_MODES.find(({ id }) => id === state.snapMode)!;

  const chooseTool = (activeToolId: string): void =>
    configure({ activeTool: activeToolId, placingType: null });

  return (
    <div className="flex h-11 items-center gap-1 border-b border-void-800 bg-editor px-2">
      <button
        onClick={() => chooseTool(select.id)}
        title={`${select.name} (${select.shortcut})`}
        aria-pressed={activeTool === select && !isPlacing}
        className={`h-8 rounded-md border px-2 text-xs ${
          activeTool === select && !isPlacing
            ? 'border-void-500 bg-void-500/25 text-white'
            : 'border-transparent text-void-300 hover:bg-white/5'
        }`}
      >
        {select.icon} {select.name}
      </button>
      <Divider />
      {TOOL_GROUPS.map((group) => {
        const tools = config.tools.filter(({ id }) => group.tools.includes(id));
        const active = isPlacing ? undefined : tools.find(({ id }) => id === state.activeTool);
        return (
          <Dropdown
            key={group.id}
            isHighlighted={active !== undefined}
            label={active ? `${active.icon} ${active.name}` : `${tools[0].icon} ${group.name}`}
          >
            {(close) =>
              tools.map((tool) => (
                <MenuItem
                  key={tool.id}
                  icon={tool.icon}
                  label={tool.name}
                  shortcut={tool.shortcut}
                  isActive={tool === active}
                  onClick={() => {
                    chooseTool(tool.id);
                    close();
                  }}
                />
              ))
            }
          </Dropdown>
        );
      })}
      <Divider />
      <div className="flex gap-1" role="group" aria-label="Height">
        {config.terrain.elevations.map(({ id, name, color, shortcut }) => (
          <button
            key={id}
            onClick={() => configure({ selectedElevation: id })}
            title={`${name} (${shortcut})`}
            aria-label={name}
            aria-pressed={state.selectedElevation === id}
            className={`h-6 w-6 rounded border-2 ${
              state.selectedElevation === id ? 'border-white' : 'border-transparent'
            }`}
            style={{ backgroundColor: color }}
          />
        ))}
      </div>
      {activeTool?.hasBrushSize && !isPlacing && (
        <>
          <Divider />
          <label
            title="Brush size ([ and ])"
            className="flex items-center gap-2 text-xs text-void-300"
          >
            Size
            <input
              type="range"
              min={activeTool.minBrushSize}
              max={activeTool.maxBrushSize}
              value={state.brushSize}
              onChange={(event) => configure({ brushSize: Number(event.target.value) })}
              className="w-20 accent-void-500"
            />
            <span className="w-5 font-mono">{state.brushSize}</span>
          </label>
        </>
      )}
      <div className="flex-1" />
      <Dropdown
        align="right"
        title="Repeat every edit across the map"
        isHighlighted={state.symmetryMode !== 'none'}
        label={`${symmetry.icon} ${symmetry.name}`}
      >
        {(close) =>
          SYMMETRY_MODES.map(({ id, name, icon }) => (
            <MenuItem
              key={id}
              icon={icon}
              label={name}
              isActive={id === state.symmetryMode}
              onClick={() => {
                configure({ symmetryMode: id });
                close();
              }}
            />
          ))
        }
      </Dropdown>
      <Dropdown
        align="right"
        title="Directions for lines and ramps"
        isHighlighted={state.snapMode !== 'none'}
        label={`${snap.icon} ${snap.name}`}
      >
        {(close) =>
          SNAP_MODES.map(({ id, name, icon }) => (
            <MenuItem
              key={id}
              icon={icon}
              label={name}
              isActive={id === state.snapMode}
              onClick={() => {
                configure({ snapMode: id });
                close();
              }}
            />
          ))
        }
      </Dropdown>
    </div>
  );
}
