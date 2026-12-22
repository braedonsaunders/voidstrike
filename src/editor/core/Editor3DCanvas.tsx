/**
 * Editor3DCanvas - The map in 3D, and everything the mouse does to it.
 *
 * Left button uses the active tool, right drag moves the view, middle drag
 * turns it, and the wheel zooms.
 */

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three/webgpu';
import { createWebGPURenderer } from '@/rendering/tsl/WebGPURenderer';
import { RTSCamera } from '@/rendering/Camera';
import type { EditorConfig, EditorObject, EditorState, ToolConfig } from '../config/EditorConfig';
import type { EditorStore } from '../hooks/useEditorState';
import { getObjectType, isBase, moveObject, placeObject } from '../objects';
import { EditorObjects } from '../rendering3d/EditorObjects';
import { EditorTerrain } from '../rendering3d/EditorTerrain';
import { applyTool, getGesture } from '../tools/applyTool';
import { applyUpdates, band, disc, mirrorPoint, polygon, type Point } from '../tools/terrain';
import { EditorMiniMap } from './EditorMiniMap';
import { EditorStatusBar } from './EditorStatusBar';

export interface EditorVisibility {
  labels: boolean;
  grid: boolean;
  categories: Record<string, boolean>;
}

export interface EditorContextRequest {
  clientX: number;
  clientY: number;
  cell: Point | null;
  object: EditorObject | null;
}

export interface Editor3DCanvasProps {
  config: EditorConfig;
  store: EditorStore;
  visibility: EditorVisibility;
  /** Where to look, changed by clicking a problem in the validation panel. */
  focus: Point | null;
  onContextMenu: (request: EditorContextRequest) => void;
  onCursorMove: (cell: Point | null) => void;
}

/** What the pressed mouse button is doing. */
type Gesture =
  | { kind: 'stroke'; last: Point }
  | { kind: 'drag'; from: Point }
  | { kind: 'move'; id: string; offset: Point; hasMoved: boolean }
  | { kind: 'pan'; clientX: number; clientY: number; hasMoved: boolean };

const CLICK_TOLERANCE_PX = 4;
/** Clicking this close to the first corner closes a polygon. */
const POLYGON_CLOSE_DISTANCE = 3;

const TOOL_COLORS: Partial<Record<ToolConfig['type'], number>> = {
  eraser: 0xff5555,
  raise: 0x55ff77,
  lower: 0xff9955,
  smooth: 0x55aaff,
  noise: 0xffbb55,
  ramp: 0x55ffff,
};

interface Scene {
  renderer: THREE.WebGPURenderer;
  scene: THREE.Scene;
  terrain: EditorTerrain;
  objects: EditorObjects;
}

const toCell = ({ x, z }: THREE.Vector3): Point => ({ x: Math.floor(x), y: Math.floor(z) });
const isSamePoint = (a: Point | null, b: Point | null): boolean => a?.x === b?.x && a?.y === b?.y;

export function Editor3DCanvas({
  config,
  store,
  visibility,
  focus,
  onContextMenu,
  onCursorMove,
}: Editor3DCanvasProps) {
  const { state, editMap, beginStroke, endStroke, configure } = store;
  const map = state.mapData;

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cameraRef = useRef<RTSCamera | null>(null);
  const [view, setView] = useState<Scene | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [dragStart, setDragStart] = useState<Point | null>(null);
  const [corners, setCorners] = useState<Point[]>([]);
  const gestureRef = useRef<Gesture | null>(null);

  const tool = config.tools.find(({ id }) => id === state.activeTool) ?? config.tools[0];

  // ==================== SCENE ====================

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x07040f);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8890b0, 2.2));
    const sun = new THREE.DirectionalLight(0xfff4e0, 2);
    sun.position.set(60, 80, 30);
    scene.add(sun);
    const terrain = new EditorTerrain();
    const objects = new EditorObjects(config, (x, y) => terrain.getHeightAt(x, y));
    scene.add(terrain.mesh, objects.group);

    let renderer: THREE.WebGPURenderer | null = null;
    let isClosed = false;
    void createWebGPURenderer({
      canvas,
      onDeviceLost: () => window.location.reload(),
    }).then((context) => {
      if (isClosed) {
        context.renderer.dispose();
        return;
      }
      ({ renderer } = context);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.toneMapping = THREE.NeutralToneMapping;
      setView({ renderer, scene, terrain, objects });
    });

    return () => {
      isClosed = true;
      setView(null);
      terrain.dispose();
      objects.dispose();
      renderer?.dispose();
    };
  }, [config]);

  const width = map?.width;
  const height = map?.height;
  const mapId = map?.id;
  useEffect(() => {
    const container = containerRef.current;
    if (!view || !container || !width || !height) return;

    const size = Math.max(width, height);
    const camera = new RTSCamera(1, width, height, {
      minZoom: 12,
      maxZoom: Math.max(120, size * 1.1),
      panSpeed: 60,
    });
    camera.setEdgeScrollEnabled(false);
    camera.setPosition(width / 2, height / 2);
    camera.setZoom(size, true);
    cameraRef.current = camera;

    const resize = (): void => {
      const { clientWidth, clientHeight } = container;
      if (clientWidth === 0 || clientHeight === 0) return;
      view.renderer.setSize(clientWidth, clientHeight, false);
      camera.setScreenDimensions(clientWidth, clientHeight);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    let last = performance.now();
    void view.renderer.setAnimationLoop((now: number) => {
      camera.update(Math.min(100, now - last));
      last = now;
      view.renderer.render(view.scene, camera.camera);
    });
    return () => {
      void view.renderer.setAnimationLoop(null);
      observer.disconnect();
      camera.dispose();
      cameraRef.current = null;
    };
  }, [view, width, height, mapId]);

  // ==================== CONTENT ====================

  const { selectedObjects } = state;
  const mapObjects = map?.objects;
  const terrain = map?.terrain;

  useEffect(() => {
    if (view && map) view.terrain.setMap(map);
  }, [view, map]);

  // Moving the ground moves what stands on it, so terrain edits redraw objects too
  useEffect(() => {
    if (!view || !mapObjects || !terrain) return;
    view.objects.showModels(mapObjects, visibility.categories);
  }, [view, mapObjects, terrain, visibility]);

  useEffect(() => {
    if (!view || !mapObjects) return;
    view.objects.showMarkers({
      selectedIds: selectedObjects,
      hoveredId,
      showLabels: visibility.labels,
    });
  }, [view, mapObjects, terrain, visibility, selectedObjects, hoveredId]);

  useEffect(() => view?.terrain.setGridVisible(visibility.grid), [view, visibility.grid]);

  // Show exactly which cells the tool would change
  useEffect(() => {
    if (!view || !map) return;
    view.terrain.setHighlight(
      getPreviewCells(config, tool, state, cursor, dragStart, corners),
      TOOL_COLORS[tool.type]
    );
  }, [view, map, config, tool, state, cursor, dragStart, corners]);

  useEffect(() => {
    if (focus) cameraRef.current?.setPosition(focus.x, focus.y);
  }, [focus]);

  // ==================== MOUSE ====================

  const getRay = (event: { clientX: number; clientY: number }): THREE.Ray | null => {
    const camera = cameraRef.current?.camera;
    const bounds = containerRef.current?.getBoundingClientRect();
    if (!camera || !bounds) return null;
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(
      new THREE.Vector2(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        -((event.clientY - bounds.top) / bounds.height) * 2 + 1
      ),
      camera
    );
    return raycaster.ray;
  };

  const applyToMap = (points: readonly Point[]): void =>
    editMap((current) => applyUpdates(current, applyTool(config, tool, state, current, points)));

  const finishPolygon = (): void => {
    if (corners.length >= 3) applyToMap(corners);
    setCorners([]);
  };

  const handlePointerDown = (event: React.PointerEvent): void => {
    if (!view || !map) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (event.button === 2) {
      const { clientX, clientY } = event;
      gestureRef.current = { kind: 'pan', clientX, clientY, hasMoved: false };
      return;
    }
    const ray = getRay(event);
    if (event.button !== 0 || !ray) return;
    const point = view.terrain.raycast(ray);

    if (state.placingType) {
      const type = config.objectTypes.find(({ id }) => id === state.placingType);
      if (!type || !point) return;
      const position = { x: Math.round(point.x), y: Math.round(point.z) };
      editMap((current) => placeObject(current, type, position, state.symmetryMode));
      return;
    }

    const gesture = getGesture(tool);
    if (gesture === 'select') {
      const id = view.objects.pick(ray);
      const object = map.objects.find((candidate) => candidate.id === id);
      const isAdding = event.shiftKey || event.ctrlKey || event.metaKey;
      if (!object) {
        if (!isAdding) configure({ selectedObjects: [] });
        return;
      }
      const isSelected = state.selectedObjects.includes(object.id);
      if (isAdding) {
        configure({
          selectedObjects: isSelected
            ? state.selectedObjects.filter((other) => other !== object.id)
            : [...state.selectedObjects, object.id],
        });
        return;
      }
      configure({ selectedObjects: [object.id], activePanel: 'selected' });
      gestureRef.current = {
        kind: 'move',
        id: object.id,
        offset: { x: object.x - (point?.x ?? object.x), y: object.y - (point?.z ?? object.y) },
        hasMoved: false,
      };
      return;
    }

    if (!point) return;
    const cell = toCell(point);
    switch (gesture) {
      case 'click':
        applyToMap([cell]);
        break;
      case 'stroke':
        beginStroke();
        applyToMap([cell]);
        gestureRef.current = { kind: 'stroke', last: cell };
        break;
      case 'drag':
        gestureRef.current = { kind: 'drag', from: cell };
        setDragStart(cell);
        break;
      case 'polygon': {
        const [first] = corners;
        const isClosing =
          corners.length >= 3 &&
          Math.hypot(cell.x - first.x, cell.y - first.y) < POLYGON_CLOSE_DISTANCE;
        if (isClosing) finishPolygon();
        else setCorners([...corners, cell]);
        break;
      }
    }
  };

  const handlePointerMove = (event: React.PointerEvent): void => {
    if (!view) return;
    const gesture = gestureRef.current;

    if (gesture?.kind === 'pan') {
      const camera = cameraRef.current;
      const dx = event.clientX - gesture.clientX;
      const dy = event.clientY - gesture.clientY;
      if (!camera || (!gesture.hasMoved && Math.hypot(dx, dy) < CLICK_TOLERANCE_PX)) return;
      const distance = camera.getZoom() / (containerRef.current?.clientHeight ?? 1);
      const angle = camera.getAngle();
      const right = -dx * distance;
      const down = -dy * distance * 1.3;
      const { x, z } = camera.getPosition();
      camera.setPosition(
        x + right * Math.cos(angle) + down * Math.sin(angle),
        z - right * Math.sin(angle) + down * Math.cos(angle)
      );
      gestureRef.current = {
        kind: 'pan',
        clientX: event.clientX,
        clientY: event.clientY,
        hasMoved: true,
      };
      return;
    }

    const ray = getRay(event);
    const point = ray && view.terrain.raycast(ray);
    const cell = point ? toCell(point) : null;
    if (!isSamePoint(cell, cursor)) {
      setCursor(cell);
      onCursorMove(cell);
    }

    if (gesture?.kind === 'move' && point) {
      const x = Math.round(point.x + gesture.offset.x);
      const y = Math.round(point.z + gesture.offset.y);
      if (!gesture.hasMoved) beginStroke();
      gesture.hasMoved = true;
      editMap((current) => {
        const object = current.objects.find(({ id }) => id === gesture.id);
        const isUnchanged = !object || (object.x === x && object.y === y);
        const isOutside = x < 0 || y < 0 || x > current.width || y > current.height;
        return isUnchanged || isOutside ? current : moveObject(current, gesture.id, x, y);
      });
    } else if (gesture?.kind === 'stroke' && cell && !isSamePoint(cell, gesture.last)) {
      applyToMap([gesture.last, cell]);
      gesture.last = cell;
    } else if (!gesture && ray) {
      setHoveredId(tool.type === 'select' && !state.placingType ? view.objects.pick(ray) : null);
    }
  };

  const handlePointerUp = (event: React.PointerEvent): void => {
    const gesture = gestureRef.current;
    gestureRef.current = null;
    if (!gesture) return;
    switch (gesture.kind) {
      case 'stroke':
        endStroke();
        break;
      case 'move':
        if (gesture.hasMoved) endStroke();
        break;
      case 'drag': {
        const ray = getRay(event);
        const point = ray && view?.terrain.raycast(ray);
        const end = point ? toCell(point) : cursor;
        if (end) applyToMap([gesture.from, end]);
        setDragStart(null);
        break;
      }
      case 'pan':
        if (gesture.hasMoved) break;
        onContextMenu({
          clientX: event.clientX,
          clientY: event.clientY,
          cell: cursor,
          object: map?.objects.find(({ id }) => id === getObjectUnder(event)) ?? null,
        });
        break;
    }
  };

  const getObjectUnder = (event: React.PointerEvent): string | null => {
    const ray = getRay(event);
    return ray && view ? view.objects.pick(ray) : null;
  };

  const handlePointerLeave = (): void => {
    if (gestureRef.current) return;
    setCursor(null);
    setHoveredId(null);
    onCursorMove(null);
  };

  const finishPolygonRef = useRef(finishPolygon);
  useEffect(() => {
    finishPolygonRef.current = finishPolygon;
  });

  // Half-drawn shapes can be finished or dropped from the keyboard
  const isDrawing = corners.length > 0 || dragStart !== null;
  useEffect(() => {
    if (!isDrawing) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        gestureRef.current = null;
        setDragStart(null);
        setCorners([]);
      } else if (event.key === 'Enter') finishPolygonRef.current();
      else return;
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isDrawing]);

  const getView = useCallback(
    () => cameraRef.current?.getViewCorners().map(({ x, z }) => ({ x, y: z })) ?? [],
    []
  );
  const navigate = useCallback((x: number, y: number) => cameraRef.current?.setPosition(x, y), []);

  const hoveredObject = map?.objects.find(({ id }) => id === hoveredId) ?? null;
  const isSelecting = tool.type === 'select' && !state.placingType;

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div
        ref={containerRef}
        data-testid="editor-canvas"
        className="absolute inset-x-0 top-0 bottom-7 touch-none"
        style={{ cursor: isSelecting ? (hoveredId ? 'pointer' : 'default') : 'crosshair' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onContextMenu={(event) => event.preventDefault()}
      >
        <canvas ref={canvasRef} className="h-full w-full" />
      </div>
      {map && (
        <div className="absolute bottom-10 left-3 z-10">
          <EditorMiniMap config={config} map={map} getView={getView} onNavigate={navigate} />
        </div>
      )}
      <EditorStatusBar
        config={config}
        store={store}
        tool={tool}
        cursor={cursor}
        hoveredObject={hoveredObject}
        polygonCorners={corners.length}
      />
    </div>
  );
}

function getPreviewCells(
  config: EditorConfig,
  tool: ToolConfig,
  state: EditorState,
  cursor: Point | null,
  dragStart: Point | null,
  corners: readonly Point[]
): Point[] {
  const map = state.mapData;
  if (!map || !cursor) return [];

  if (state.placingType) {
    const object = { type: state.placingType };
    const radius = isBase(object) ? 3 : (getObjectType(config, object)?.defaultRadius ?? 1);
    const mirrored = mirrorPoint(cursor, state.symmetryMode, map.width, map.height);
    return [cursor, ...mirrored].flatMap(({ x, y }) =>
      disc({ x: Math.floor(x), y: Math.floor(y) }, Math.round(radius))
    );
  }

  if (tool.type === 'select') return [];
  if (tool.type === 'platform_polygon') {
    const points = [...corners, cursor];
    return points.length >= 3 ? polygon(points) : band(points[0], cursor, 1);
  }
  if (!dragStart && getGesture(tool) === 'drag') {
    return tool.hasBrushSize ? disc(cursor, Math.round(state.brushSize / 2)) : [cursor];
  }
  return applyTool(config, tool, state, map, [dragStart ?? cursor, cursor]);
}
