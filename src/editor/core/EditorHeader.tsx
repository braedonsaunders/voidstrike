'use client';

import {
  ArrowLeft,
  Maximize,
  Minimize,
  Play,
  Plus,
  Redo2,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useRef } from 'react';
import { InstallAppButton } from '@/components/pwa/InstallPrompt';
import type { MapData } from '@/data/maps';
import { Dropdown, MenuItem } from './Dropdown';

export interface EditorHeaderProps {
  mapName: string;
  mapId: string | undefined;
  isDirty: boolean;
  isSaving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  isMusicOn: boolean;
  isFullscreen: boolean;
  savedMaps: readonly MapData[];
  builtInMaps: readonly MapData[];
  onBack: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onNew: () => void;
  onOpen: (id: string) => void;
  onDelete: (map: MapData) => void;
  onImport: (file: File) => void;
  onExport: () => void;
  onSave: () => void;
  onPlay: () => void;
  onToggleMusic: () => void;
  onToggleFullscreen: () => void;
}

const BUTTON =
  'flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border border-void-800 bg-black px-3 text-xs text-void-300 hover:text-white disabled:opacity-35';

export function EditorHeader(props: EditorHeaderProps) {
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-void-800 bg-editor px-3">
      <button onClick={props.onBack} className={BUTTON}>
        <ArrowLeft className="h-3.5 w-3.5" /> Back
      </button>
      <h1 className="ml-1 truncate text-sm font-medium">{props.mapName}</h1>
      {props.isDirty && (
        <span className="text-xs text-orange-400" title="There are unsaved changes">
          Unsaved
        </span>
      )}
      <div className="flex-1" />

      <button
        onClick={props.onUndo}
        disabled={!props.canUndo}
        title="Undo (Ctrl+Z)"
        aria-label="Undo"
        className={BUTTON}
      >
        <Undo2 className="h-4 w-4" />
      </button>
      <button
        onClick={props.onRedo}
        disabled={!props.canRedo}
        title="Redo (Ctrl+Shift+Z)"
        aria-label="Redo"
        className={BUTTON}
      >
        <Redo2 className="h-4 w-4" />
      </button>

      <Dropdown label="Maps" align="right">
        {(close) => {
          const open = (id: string): void => {
            close();
            props.onOpen(id);
          };
          return (
            <div className="max-h-96 w-64 overflow-y-auto">
              <MenuItem icon={<Plus />} label="New map" onClick={() => (close(), props.onNew())} />
              {props.savedMaps.length > 0 && <MenuHeading>My maps</MenuHeading>}
              {props.savedMaps.map((map) => (
                <div key={map.id} className="flex items-center">
                  <div className="min-w-0 flex-1">
                    <MenuItem
                      label={map.name}
                      isActive={map.id === props.mapId}
                      onClick={() => open(map.id)}
                    />
                  </div>
                  <button
                    onClick={() => props.onDelete(map)}
                    aria-label={`Delete ${map.name}`}
                    title="Delete"
                    className="px-3 py-1.5 text-xs text-red-400 hover:opacity-70"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              <MenuHeading>Built-in maps</MenuHeading>
              {props.builtInMaps.map((map) => (
                <MenuItem
                  key={map.id}
                  label={map.name}
                  isActive={map.id === props.mapId}
                  onClick={() => open(map.id)}
                />
              ))}
            </div>
          );
        }}
      </Dropdown>
      <Dropdown label="File" align="right">
        {(close) => (
          <>
            <MenuItem
              label="Import from file…"
              onClick={() => {
                close();
                fileRef.current?.click();
              }}
            />
            <MenuItem
              label="Export to file"
              onClick={() => {
                close();
                props.onExport();
              }}
            />
          </>
        )}
      </Dropdown>
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        aria-label="Map file"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Choosing the same file again should work too
          event.target.value = '';
          if (file) props.onImport(file);
        }}
      />

      <button
        onClick={props.onToggleMusic}
        title={props.isMusicOn ? 'Mute music' : 'Play music'}
        aria-label={props.isMusicOn ? 'Mute music' : 'Play music'}
        className={BUTTON}
      >
        {props.isMusicOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
      </button>
      <button
        onClick={props.onToggleFullscreen}
        title={props.isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
        aria-label={props.isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
        className={BUTTON}
      >
        {props.isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
      </button>
      <InstallAppButton className={BUTTON} iconClassName="w-4 h-4" />

      <button
        onClick={props.onSave}
        disabled={props.isSaving}
        title="Save (Ctrl+S)"
        className={BUTTON}
      >
        {props.isSaving ? 'Saving…' : 'Save'}
      </button>
      <button
        onClick={props.onPlay}
        className="flex h-8 items-center gap-1.5 rounded-md bg-accent px-4 text-xs font-medium text-white hover:opacity-90"
      >
        <Play className="h-3.5 w-3.5 fill-current" /> Play
      </button>
    </header>
  );
}

function MenuHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mt-1 border-t border-void-800 px-3 pb-1 pt-2 text-[10px] uppercase tracking-wider text-void-400">
      {children}
    </h2>
  );
}
