/**
 * The state of the map editor.
 *
 * Maps are immutable, so the undo history is simply the list of earlier maps.
 */

import { useCallback, useMemo, useReducer } from 'react';
import type { EditorConfig, EditorMapData, EditorState } from '../config/EditorConfig';

const MAX_HISTORY = 100;

interface HistoryState extends EditorState {
  past: EditorMapData[];
  future: EditorMapData[];
  /** The map as it was last loaded or saved. */
  cleanMap: EditorMapData | null;
  /** The map before the stroke being drawn, which becomes one undo step. */
  strokeStart: EditorMapData | null;
  /** Set while repeated edits, such as dragging a slider, form one undo step. */
  editGroup: string | null;
}

export type MapEdit = (map: EditorMapData) => EditorMapData;
type Settings = Partial<Omit<EditorState, 'mapData'>>;

type Action =
  | { type: 'load'; map: EditorMapData; isDirty: boolean }
  | { type: 'edit'; edit: MapEdit; group: string | null }
  | { type: 'beginStroke' }
  | { type: 'endStroke' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'saved'; map: EditorMapData; id: string }
  | { type: 'configure'; settings: Settings };

export function createInitialState(config: EditorConfig): HistoryState {
  return {
    mapData: null,
    activeTool: 'select',
    placingType: null,
    selectedElevation: config.terrain.defaultElevation,
    selectedFeature: config.terrain.defaultFeature,
    brushSize: 5,
    selectedObjects: [],
    activePanel: config.panels[0].id,
    symmetryMode: 'none',
    snapMode: 'none',
    past: [],
    future: [],
    cleanMap: null,
    strokeStart: null,
    editGroup: null,
  };
}

function remember(state: HistoryState, map: EditorMapData): Pick<HistoryState, 'past' | 'future'> {
  return { past: [...state.past.slice(1 - MAX_HISTORY), map], future: [] };
}

/** Go to another map in the history, keeping only the selection that still exists. */
function travel(state: HistoryState, map: EditorMapData): HistoryState {
  const ids = new Set(map.objects.map(({ id }) => id));
  return {
    ...state,
    mapData: map,
    selectedObjects: state.selectedObjects.filter((id) => ids.has(id)),
    strokeStart: null,
    editGroup: null,
  };
}

export function reduceEditorState(state: HistoryState, action: Action): HistoryState {
  switch (action.type) {
    case 'load':
      return {
        ...state,
        mapData: action.map,
        cleanMap: action.isDirty ? null : action.map,
        past: [],
        future: [],
        strokeStart: null,
        editGroup: null,
        selectedObjects: [],
        placingType: null,
      };

    case 'edit': {
      if (!state.mapData) return state;
      const map = action.edit(state.mapData);
      if (map === state.mapData) return state;
      const isNewStep =
        !state.strokeStart && (action.group === null || action.group !== state.editGroup);
      const ids = new Set(map.objects.map(({ id }) => id));
      return {
        ...state,
        ...(isNewStep && remember(state, state.mapData)),
        mapData: map,
        editGroup: action.group,
        selectedObjects: state.selectedObjects.every((id) => ids.has(id))
          ? state.selectedObjects
          : state.selectedObjects.filter((id) => ids.has(id)),
      };
    }

    case 'beginStroke':
      return { ...state, strokeStart: state.mapData, editGroup: null };

    case 'endStroke': {
      const { strokeStart } = state;
      if (!strokeStart || strokeStart === state.mapData) return { ...state, strokeStart: null };
      return { ...state, ...remember(state, strokeStart), strokeStart: null };
    }

    case 'undo': {
      const previous = state.past.at(-1);
      if (!previous || !state.mapData) return state;
      return {
        ...travel(state, previous),
        past: state.past.slice(0, -1),
        future: [state.mapData, ...state.future],
      };
    }

    case 'redo': {
      const [next, ...future] = state.future;
      if (!next || !state.mapData) return state;
      return { ...travel(state, next), past: [...state.past, state.mapData], future };
    }

    case 'saved': {
      if (!state.mapData) return state;
      const map = { ...state.mapData, id: action.id };
      // Edits made while saving are not part of what was saved
      return { ...state, mapData: map, cleanMap: state.mapData === action.map ? map : null };
    }

    case 'configure':
      return { ...state, ...action.settings };
  }
}

export interface EditorStore {
  state: EditorState;
  isDirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  loadMap: (map: EditorMapData, isDirty?: boolean) => void;
  /** Change the map. Edits in a row with the same group are undone together. */
  editMap: (edit: MapEdit, group?: string) => void;
  /** Everything edited until the stroke ends is undone together. */
  beginStroke: () => void;
  endStroke: () => void;
  undo: () => void;
  redo: () => void;
  markSaved: (map: EditorMapData, id: string) => void;
  configure: (settings: Settings) => void;
}

export function useEditorState(config: EditorConfig): EditorStore {
  const [state, dispatch] = useReducer(reduceEditorState, config, createInitialState);

  const actions = useMemo(
    () => ({
      beginStroke: () => dispatch({ type: 'beginStroke' }),
      endStroke: () => dispatch({ type: 'endStroke' }),
      undo: () => dispatch({ type: 'undo' }),
      redo: () => dispatch({ type: 'redo' }),
      markSaved: (map: EditorMapData, id: string) => dispatch({ type: 'saved', map, id }),
      configure: (settings: Settings) => dispatch({ type: 'configure', settings }),
    }),
    []
  );
  const loadMap = useCallback(
    (map: EditorMapData, isDirty = false) => dispatch({ type: 'load', map, isDirty }),
    []
  );
  const editMap = useCallback(
    (edit: MapEdit, group: string | null = null) => dispatch({ type: 'edit', edit, group }),
    []
  );

  return {
    state,
    isDirty: state.mapData !== state.cleanMap,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    loadMap,
    editMap,
    ...actions,
  };
}
