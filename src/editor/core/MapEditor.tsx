'use client';

/**
 * MapEditor - The whole map editor: opening, editing, checking, saving and
 * playing maps.
 */

import {
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Mountain,
  Pencil,
  Trash2,
} from 'lucide-react';
import { GameIcon } from '@/components/ui/GameIcon';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ALL_MAPS,
  findMap,
  isBuiltInMap,
  mapDataToJson,
  useCustomMaps,
  type MapData,
} from '@/data/maps';
import { useGameSetupMusic } from '@/hooks/useGameSetupMusic';
import type { EditorConfig, EditorMapData, ValidationResult } from '../config/EditorConfig';
import { useEditorShortcuts } from '../hooks/useEditorShortcuts';
import { useEditorState } from '../hooks/useEditorState';
import {
  createBlankMap,
  createMapId,
  parseMapFile,
  repairEditorMap,
  toEditorMap,
  toGameMap,
  validateEditorMap,
} from '../mapData';
import { getObjectType, isBase, removeObjects } from '../objects';
import { applyUpdates, disc, type CellUpdate, type Point } from '../tools/terrain';
import { Editor3DCanvas, type EditorContextRequest, type EditorVisibility } from './Editor3DCanvas';
import { EditorContextMenu, type ContextAction } from './EditorContextMenu';
import { EditorHeader } from './EditorHeader';
import { EditorToolbar } from './EditorToolbar';
import { EditorPanels } from './panels/EditorPanels';

export interface MapEditorProps {
  config: EditorConfig;
  /** What to edit first. */
  initialMap: EditorMapData;
  /** The first map holds edits that were never saved. */
  isInitiallyDirty: boolean;
  onBack: () => void;
  onPlay: (map: EditorMapData) => void;
  /** Another map was opened or saved, so that the address can follow. */
  onMapChange: (id: string) => void;
}

const BUILT_IN_MAPS = Object.values(ALL_MAPS).filter(({ isSpecialMode }) => !isSpecialMode);
const NOTICE_DURATION_MS = 4000;
const LEAVE_WARNING = 'You have unsaved changes. Leave without saving?';

export function MapEditor({
  config,
  initialMap,
  isInitiallyDirty,
  onBack,
  onPlay,
  onMapChange,
}: MapEditorProps) {
  const store = useEditorState(config);
  const { state, isDirty, loadMap, editMap, markSaved, configure, undo, redo } = store;
  const map = state.mapData;

  const { musicEnabled, isFullscreen, handleMusicToggle, toggleFullscreen } = useGameSetupMusic();
  const { saved: savedMaps, load: loadSavedMaps, save, remove } = useCustomMaps();
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [visibility, setVisibility] = useState<EditorVisibility>({
    labels: true,
    grid: true,
    categories: {},
  });
  const [isPanelOpen, setIsPanelOpen] = useState(true);
  const [focus, setFocus] = useState<Point | null>(null);
  const [contextRequest, setContextRequest] = useState<EditorContextRequest | null>(null);
  const cursorRef = useRef<Point | null>(null);
  const [clipboard, setClipboard] = useState<CellUpdate[]>([]);

  const [isChecking, setIsChecking] = useState(false);
  const [checked, setChecked] = useState<{ map: EditorMapData; result: ValidationResult } | null>(
    null
  );
  const [changes, setChanges] = useState<string[] | null>(null);

  useEffect(() => {
    loadMap(initialMap, isInitiallyDirty);
  }, [initialMap, isInitiallyDirty, loadMap]);

  useEffect(() => void loadSavedMaps(), [loadSavedMaps]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_DURATION_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent): void => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isDirty]);

  // ==================== MAPS ====================

  const canDiscard = (): boolean => !isDirty || window.confirm(LEAVE_WARNING);

  const open = (next: EditorMapData, isUnsaved = false): void => {
    loadMap(next, isUnsaved);
    setChecked(null);
    setChanges(null);
    onMapChange(next.id);
  };

  const openById = (id: string): void => {
    const found = findMap(id);
    if (found && canDiscard()) open(toEditorMap(found));
  };

  const importFile = async (file: File): Promise<void> => {
    try {
      const imported = parseMapFile(JSON.parse(await file.text()));
      if (canDiscard()) open({ ...imported, id: createMapId() }, true);
    } catch (error) {
      setNotice(
        error instanceof SyntaxError || !(error instanceof Error)
          ? 'This file could not be read.'
          : error.message
      );
    }
  };

  const exportFile = (): void => {
    if (!map) return;
    const blob = new Blob([JSON.stringify(mapDataToJson(toGameMap(map)))], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${map.name.trim().replace(/[^\w-]+/g, '_') || 'map'}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const saveMap = async (): Promise<void> => {
    if (!map || isSaving) return;
    // The game's own maps stay as they are; changes go into a copy
    const id = isBuiltInMap(map.id) ? createMapId() : map.id;
    setIsSaving(true);
    try {
      await save(toGameMap({ ...map, id }));
      markSaved(map, id);
      onMapChange(id);
      setNotice('Saved. You can choose this map when setting up a game.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The map could not be saved.');
    } finally {
      setIsSaving(false);
    }
  };

  const deleteMap = async (target: MapData): Promise<void> => {
    if (!window.confirm(`Delete "${target.name}"? This cannot be undone.`)) return;
    await remove(target.id).catch(() => setNotice('The map could not be deleted.'));
  };

  const play = (): void => {
    if (!map) return;
    if (map.objects.filter(({ type }) => type === 'main_base').length < 2) {
      setNotice('Place at least two main bases first, one for each player.');
      configure({ activePanel: 'objects' });
      return;
    }
    onPlay(map);
  };

  // ==================== CHECKING ====================

  const check = async (target: EditorMapData): Promise<void> => {
    setIsChecking(true);
    try {
      setChecked({ map: target, result: await validateEditorMap(target) });
    } finally {
      setIsChecking(false);
    }
  };

  const fix = async (): Promise<void> => {
    if (!map) return;
    setIsChecking(true);
    const repaired = await repairEditorMap(map).finally(() => setIsChecking(false));
    setChanges(repaired.changes);
    if (repaired.changes.length === 0) return;
    editMap((current) => (current === map ? repaired.map : current));
    await check(repaired.map);
  };

  // ==================== EDITING ====================

  const copyTerrain = (): void => {
    const center = cursorRef.current;
    if (!map || !center) return;
    setClipboard(
      disc(center, state.brushSize).flatMap(({ x, y }) => {
        const cell = map.terrain[y]?.[x];
        return cell ? [{ x: x - center.x, y: y - center.y, cell }] : [];
      })
    );
    setNotice('Copied the terrain under the brush.');
  };

  const pasteTerrain = (): void => {
    const center = cursorRef.current;
    if (!center) return;
    editMap((current) =>
      applyUpdates(
        current,
        clipboard.map(({ x, y, cell }) => ({ x: x + center.x, y: y + center.y, cell }))
      )
    );
  };

  const deleteSelected = (): void =>
    editMap((current) => removeObjects(current, state.selectedObjects));
  const chooseTool = (id: string): void => configure({ activeTool: id, placingType: null });
  const changeBrush = (step: number): void =>
    configure({ brushSize: Math.min(30, Math.max(0, state.brushSize + step)) });

  useEditorShortcuts(config, chooseTool, (id) => configure({ selectedElevation: id }), {
    'Mod+Z': undo,
    'Mod+Shift+Z': redo,
    'Mod+Y': redo,
    'Mod+S': () => void saveMap(),
    'Mod+C': copyTerrain,
    'Mod+V': pasteTerrain,
    Delete: deleteSelected,
    Backspace: deleteSelected,
    Escape: () => configure({ placingType: null, selectedObjects: [] }),
    Tab: () => setIsPanelOpen((isOpen) => !isOpen),
    '[': () => changeBrush(-1),
    ']': () => changeBrush(1),
  });

  const getContextActions = ({ object, cell }: EditorContextRequest): ContextAction[][] => {
    const type = object && getObjectType(config, object);
    const level = cell && map?.terrain[cell.y]?.[cell.x];
    return [
      type
        ? [
            {
              label: `Edit ${type.name}`,
              icon: <Pencil />,
              onClick: () =>
                configure({
                  activeTool: 'select',
                  placingType: null,
                  selectedObjects: [object.id],
                  activePanel: 'selected',
                }),
            },
            {
              label: 'Place another',
              icon: <GameIcon id={type.icon} />,
              onClick: () => configure({ placingType: type.id }),
            },
            {
              label: `Delete ${type.name}`,
              icon: <Trash2 />,
              onClick: () => editMap((current) => removeObjects(current, [object.id])),
            },
          ]
        : [],
      level
        ? [
            {
              label: `Use this height (${level.elevation})`,
              icon: <Mountain />,
              onClick: () => configure({ selectedElevation: level.elevation }),
            },
            { label: 'Copy terrain', icon: <Copy />, shortcut: 'Ctrl+C', onClick: copyTerrain },
            {
              label: 'Paste terrain',
              icon: <ClipboardPaste />,
              shortcut: 'Ctrl+V',
              isDisabled: clipboard.length === 0,
              onClick: pasteTerrain,
            },
          ]
        : [],
      config.objectTypes.filter(isPlaceableHere).map((objectType) => ({
        label: `Place ${objectType.name}`,
        icon: <GameIcon id={objectType.icon} />,
        onClick: () => configure({ placingType: objectType.id }),
      })),
    ];
  };

  const handleCursorMove = useCallback((cell: Point | null) => {
    cursorRef.current = cell;
  }, []);
  const closeContextMenu = useCallback(() => setContextRequest(null), []);

  return (
    <div data-sound="none" className="flex h-screen flex-col overflow-hidden bg-black text-white">
      <EditorHeader
        mapName={map?.name || 'Untitled Map'}
        mapId={map?.id}
        isDirty={isDirty}
        isSaving={isSaving}
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        isMusicOn={musicEnabled}
        isFullscreen={isFullscreen}
        savedMaps={savedMaps}
        builtInMaps={BUILT_IN_MAPS}
        onBack={() => canDiscard() && onBack()}
        onUndo={undo}
        onRedo={redo}
        onNew={() => canDiscard() && open(createBlankMap())}
        onOpen={openById}
        onDelete={(target) => void deleteMap(target)}
        onImport={(file) => void importFile(file)}
        onExport={exportFile}
        onSave={() => void saveMap()}
        onPlay={play}
        onToggleMusic={handleMusicToggle}
        onToggleFullscreen={toggleFullscreen}
      />
      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <EditorToolbar config={config} store={store} />
          <div className="relative min-h-0 flex-1">
            <Editor3DCanvas
              config={config}
              store={store}
              visibility={visibility}
              focus={focus}
              onContextMenu={setContextRequest}
              onCursorMove={handleCursorMove}
            />
            {notice && (
              <p
                role="status"
                className="pointer-events-none absolute left-1/2 top-4 -translate-x-1/2 rounded-md border border-void-800 bg-editor px-4 py-2 text-xs shadow-xl"
              >
                {notice}
              </p>
            )}
          </div>
        </div>
        {isPanelOpen && (
          <aside className="w-72 shrink-0 border-l border-void-800">
            <EditorPanels
              config={config}
              store={store}
              visibility={visibility}
              onVisibilityChange={setVisibility}
              onFocus={setFocus}
              check={{
                isChecking,
                result: checked?.result ?? null,
                isOutdated: checked !== null && checked.map !== map,
                changes,
              }}
              onCheck={() => {
                setChanges(null);
                if (map) void check(map);
              }}
              onFix={() => void fix()}
              onMapGenerated={(generated) =>
                open({ ...toEditorMap(generated), id: createMapId() }, true)
              }
            />
          </aside>
        )}
        <button
          onClick={() => setIsPanelOpen(!isPanelOpen)}
          title={isPanelOpen ? 'Hide panel (Tab)' : 'Show panel (Tab)'}
          className="absolute top-1/2 z-20 h-14 w-5 -translate-y-1/2 rounded-l-md border border-r-0 border-void-800 bg-editor text-[10px] text-void-300"
          style={{ right: isPanelOpen ? '18rem' : 0 }}
        >
          {isPanelOpen ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>
      {contextRequest && (
        <EditorContextMenu
          x={contextRequest.clientX}
          y={contextRequest.clientY}
          groups={getContextActions(contextRequest)}
          onClose={closeContextMenu}
        />
      )}
    </div>
  );
}

/** Decorations are left to the panel, or the menu would fill the screen. */
function isPlaceableHere({ id }: { id: string }): boolean {
  return isBase({ type: id }) || id === 'watch_tower';
}
