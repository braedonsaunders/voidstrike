'use client';

import type { MapData } from '@/data/maps/MapTypes';
import type { EditorConfig } from '../../config/EditorConfig';
import type { EditorStore } from '../../hooks/useEditorState';
import { AIGeneratePanel } from '../../panels/AIGeneratePanel';
import type { Point } from '../../tools/terrain';
import type { EditorVisibility } from '../Editor3DCanvas';
import { ObjectsPanel } from './ObjectsPanel';
import { PaintPanel } from './PaintPanel';
import { SelectedPanel } from './SelectedPanel';
import { SettingsPanel } from './SettingsPanel';
import { ValidatePanel, type CheckState } from './ValidatePanel';

export interface PanelProps {
  config: EditorConfig;
  store: EditorStore;
  visibility: EditorVisibility;
  onVisibilityChange: (visibility: EditorVisibility) => void;
  /** Look at a place on the map. */
  onFocus: (point: Point) => void;
}

export interface EditorPanelsProps extends PanelProps {
  check: CheckState;
  onCheck: () => void;
  onFix: () => void;
  onMapGenerated: (map: MapData) => void;
}

export function EditorPanels(props: EditorPanelsProps) {
  const { config, store, check, onCheck, onFix, onFocus, onMapGenerated } = props;
  const { state, configure } = store;
  const activePanel = config.panels.find(({ id }) => id === state.activePanel) ?? config.panels[0];

  return (
    <div className="flex h-full flex-col bg-editor">
      <div role="tablist" className="flex border-b border-void-800">
        {config.panels.map(({ id, name, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            aria-selected={id === activePanel.id}
            onClick={() => configure({ activePanel: id })}
            className={`flex flex-1 flex-col items-center border-b-2 py-1.5 text-[10px] transition-colors ${
              id === activePanel.id
                ? 'border-accent text-white'
                : 'border-transparent text-void-300 hover:bg-white/5'
            }`}
          >
            <Icon className="mb-0.5 h-4 w-4" />
            {name}
          </button>
        ))}
      </div>

      <div role="tabpanel" className="flex-1 overflow-y-auto p-3">
        {activePanel.type === 'paint' && <PaintPanel {...props} />}
        {activePanel.type === 'objects' && <ObjectsPanel {...props} />}
        {activePanel.type === 'selected' && <SelectedPanel {...props} />}
        {activePanel.type === 'settings' && <SettingsPanel {...props} />}
        {activePanel.type === 'validate' && (
          <ValidatePanel check={check} onCheck={onCheck} onFix={onFix} onFocus={onFocus} />
        )}
        {/* Stays mounted, so that a map being generated survives a look at another tab */}
        <div hidden={activePanel.type !== 'ai'}>
          <AIGeneratePanel config={config} onMapGenerated={onMapGenerated} />
        </div>
      </div>
    </div>
  );
}
