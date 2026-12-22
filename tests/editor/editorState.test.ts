import { describe, expect, it } from 'vitest';
import { VOIDSTRIKE_EDITOR_CONFIG } from '@/editor/configs/voidstrike';
import {
  createInitialState,
  reduceEditorState,
  type MapEdit,
} from '@/editor/hooks/useEditorState';
import { createBlankMap, toGameMap } from '@/editor/mapData';
import { placeObject, removeObjects } from '@/editor/objects';

type Action = Parameters<typeof reduceEditorState>[1];

const rename =
  (name: string, group: string | null = null): Action => ({
    type: 'edit',
    edit: ((map) => ({ ...map, name })) satisfies MapEdit,
    group,
  });

const run = (...actions: Action[]) =>
  actions.reduce(
    reduceEditorState,
    reduceEditorState(createInitialState(VOIDSTRIKE_EDITOR_CONFIG), {
      type: 'load',
      map: createBlankMap(64, 64),
      isDirty: false,
    })
  );

describe('editor history', () => {
  it('undoes and redoes edits', () => {
    expect(run(rename('One'), rename('Two'), { type: 'undo' }).mapData?.name).toBe('One');
    const redone = run(rename('One'), rename('Two'), { type: 'undo' }, { type: 'redo' });
    expect(redone.mapData?.name).toBe('Two');
    expect(redone.future).toHaveLength(0);
  });

  it('forgets undone edits once something else is edited', () => {
    const state = run(rename('One'), { type: 'undo' }, rename('Two'), { type: 'redo' });
    expect(state.mapData?.name).toBe('Two');
  });

  it('treats a stroke as one step', () => {
    const state = run(
      { type: 'beginStroke' },
      rename('a'),
      rename('b'),
      { type: 'endStroke' },
      { type: 'undo' }
    );
    expect(state.mapData?.name).toBe('New Map');
    expect(state.past).toHaveLength(0);
  });

  it('ignores a stroke that changed nothing', () => {
    expect(run({ type: 'beginStroke' }, { type: 'endStroke' }).past).toHaveLength(0);
  });

  it('groups repeated edits of the same thing', () => {
    const state = run(rename('N', 'name'), rename('Na', 'name'), rename('Other', 'size'));
    expect(state.past.map(({ name }) => name)).toEqual(['New Map', 'Na']);
  });

  it('drops deleted objects from the selection', () => {
    const type = VOIDSTRIKE_EDITOR_CONFIG.objectTypes.find(({ id }) => id === 'gold')!;
    const placed = run({
      type: 'edit',
      edit: (map) => placeObject(map, type, { x: 30, y: 30 }, 'none'),
      group: null,
    });
    const [{ id }] = placed.mapData!.objects;
    const selected = reduceEditorState(placed, {
      type: 'configure',
      settings: { selectedObjects: [id] },
    });
    const removed = reduceEditorState(selected, {
      type: 'edit',
      edit: (map) => removeObjects(map, [id]),
      group: null,
    });
    expect(removed.selectedObjects).toEqual([]);
    expect(toGameMap(removed.mapData!).expansions).toHaveLength(0);
  });

  it('takes the new id when saved, and stays unsaved if edited meanwhile', () => {
    const edited = run(rename('Edited'));
    const saved = reduceEditorState(edited, { type: 'saved', map: edited.mapData!, id: 'saved' });
    expect(saved.mapData).toBe(saved.cleanMap);
    expect(saved.mapData?.id).toBe('saved');

    const editedAgain = reduceEditorState(edited, rename('Again'));
    const late = reduceEditorState(editedAgain, { type: 'saved', map: edited.mapData!, id: 'saved' });
    expect(late.mapData).toMatchObject({ id: 'saved', name: 'Again' });
    expect(late.mapData).not.toBe(late.cleanMap);
  });
});
