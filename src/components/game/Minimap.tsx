'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useGameStore, type CommandTargetMode } from '@/store/gameStore';
import {
  getLocalPlayerId,
  getPlayerColor,
  isSpectatorMode,
  useGameSetupStore,
} from '@/store/gameSetupStore';
import { getCameraRef } from '@/store/cameraStore';
import { DEFAULT_MAP, findMap, type MapData } from '@/data/maps';
import type { Building } from '@/engine/components/Building';
import { DefinitionRegistry } from '@/engine/definitions/DefinitionRegistry';
import { getRenderStateAdapter, getWorkerBridge } from '@/engine/workers';
import { clamp } from '@/utils/math';
import { drawTerrain } from '@/rendering/terrainColors';
import { MinimapFog } from './MinimapFog';

/** Pixels along each side, more than it has on most screens. */
const MINIMAP_SIZE = 448;
const FRAME_INTERVAL_MS = 1000 / 15;
const PING_DURATION_MS = 1000;
const ALERT_DURATION_MS = 3000;
const MIN_BUILDING_SIZE = 8;
const UNIT_RADIUS = 3.5;

interface Point {
  x: number;
  y: number;
}

interface Ping extends Point {
  startTime: number;
  duration: number;
  color: string;
}

/** Fits the map into the square minimap without distorting it. */
interface Projection {
  scale: number;
  offsetX: number;
  offsetY: number;
}

function getProjection(map: MapData): Projection {
  const scale = MINIMAP_SIZE / Math.max(map.width, map.height);
  return {
    scale,
    offsetX: (MINIMAP_SIZE - map.width * scale) / 2,
    offsetY: (MINIMAP_SIZE - map.height * scale) / 2,
  };
}

function toCSS(hex: number, brightness: number = 1): string {
  const channel = (shift: number): number => Math.round(((hex >> shift) & 0xff) * brightness);
  return `rgb(${channel(16)}, ${channel(8)}, ${channel(0)})`;
}

const TARGET_MODE_BORDERS: Record<NonNullable<CommandTargetMode>, string> = {
  attack: 'border-red-500',
  move: 'border-blue-500',
  patrol: 'border-yellow-500',
};

export function Minimap() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pingsRef = useRef<Ping[]>([]);
  const commandTargetMode = useGameStore((state) => state.commandTargetMode);
  const selectedMapId = useGameSetupStore((state) => state.selectedMapId);
  const customMapData = useGameSetupStore((state) => state.customMapData);
  const [isDragging, setIsDragging] = useState(false);
  const map = customMapData ?? findMap(selectedMapId) ?? DEFAULT_MAP;

  useEffect(() => {
    const context = canvasRef.current?.getContext('2d');
    if (!context) return;

    const projection = getProjection(map);
    const terrain = drawTerrain(map);
    const fog = new MinimapFog();
    let frameId = 0;
    let lastDrawTime = 0;

    const loop = (timestamp: number): void => {
      frameId = requestAnimationFrame(loop);
      if (timestamp - lastDrawTime < FRAME_INTERVAL_MS) return;
      lastDrawTime = timestamp;
      drawMinimap(context, map, projection, terrain, fog, pingsRef.current);
      const now = performance.now();
      pingsRef.current = pingsRef.current.filter((p) => now - p.startTime < p.duration);
    };
    frameId = requestAnimationFrame(loop);

    const stopAlerts = getWorkerBridge()?.eventBus.on<{ position?: Point }>(
      'alert:underAttack',
      ({ position }) => {
        if (!position) return;
        addPing(pingsRef.current, position, '255, 60, 60', ALERT_DURATION_MS);
        useGameStore.setState({ lastAlert: { ...position } });
      }
    );

    return () => {
      cancelAnimationFrame(frameId);
      stopAlerts?.();
    };
  }, [map]);

  const toMapPosition = useCallback(
    (event: React.MouseEvent): Point => {
      const rect = canvasRef.current!.getBoundingClientRect();
      const { scale, offsetX, offsetY } = getProjection(map);
      const zoom = MINIMAP_SIZE / rect.width;
      return {
        x: clamp(((event.clientX - rect.left) * zoom - offsetX) / scale, 0, map.width),
        y: clamp(((event.clientY - rect.top) * zoom - offsetY) / scale, 0, map.height),
      };
    },
    [map]
  );

  /** Give an order for a place on the map. Buildings fly there, or send their new units there. */
  const orderSelected = useCallback(
    (mode: CommandTargetMode | 'rally', event: React.MouseEvent) => {
      const bridge = getWorkerBridge();
      const playerId = getLocalPlayerId();
      if (!bridge || !playerId) return;
      const targetPosition = toMapPosition(event);
      const order = { tick: bridge.currentTick, playerId, targetPosition, queue: event.shiftKey };

      const world = getRenderStateAdapter();
      const { selectedUnits } = useGameStore.getState();
      const unitIds = selectedUnits.filter((id) => world.getEntity(id)?.has('Unit'));
      const buildingIds = selectedUnits.filter((id) => world.getEntity(id)?.has('Building'));
      if (unitIds.length > 0) {
        const type = mode === 'attack' ? 'ATTACK_MOVE' : mode === 'patrol' ? 'PATROL' : 'MOVE';
        bridge.issueCommand({ ...order, type, entityIds: unitIds });
      }
      for (const id of unitIds.length > 0 ? [] : buildingIds) {
        const building = world.getEntity(id)!.get<Building>('Building')!;
        const isFlying = building.state === 'flying';
        if (!isFlying && building.canProduce.length === 0) continue;
        const type = isFlying ? 'FLYING_BUILDING_MOVE' : 'RALLY';
        bridge.issueCommand({ ...order, type, entityIds: [id], buildingId: id });
      }
      if (selectedUnits.length === 0) return;
      addPing(pingsRef.current, targetPosition, '255, 255, 0', PING_DURATION_MS);
    },
    [toMapPosition]
  );

  const castAtPlace = (abilityId: string, event: React.MouseEvent): void => {
    const bridge = getWorkerBridge();
    const playerId = getLocalPlayerId();
    // Those that need somebody as their target are for the battlefield
    if (!bridge || !playerId || DefinitionRegistry.getAbility(abilityId)?.targetType !== 'point')
      return;
    bridge.issueCommand({
      tick: bridge.currentTick,
      playerId,
      type: 'ABILITY',
      entityIds: useGameStore.getState().selectedUnits,
      abilityId,
      targetPosition: toMapPosition(event),
      queue: event.shiftKey,
    });
  };

  const handleMouseDown = (event: React.MouseEvent): void => {
    if (event.button !== 0) return;
    const store = useGameStore.getState();
    // Holding shift keeps the mode, to queue several orders
    if (commandTargetMode) {
      orderSelected(commandTargetMode, event);
      if (!event.shiftKey) store.setCommandTargetMode(null);
      return;
    }
    if (store.isSettingRallyPoint) {
      orderSelected('rally', event);
      if (!event.shiftKey) store.setRallyPointMode(false);
      return;
    }
    if (store.abilityTargetMode) {
      castAtPlace(store.abilityTargetMode, event);
      if (!event.shiftKey) store.setAbilityTargetMode(null);
      return;
    }
    setIsDragging(true);
    const { x, y } = toMapPosition(event);
    useGameStore.getState().moveCameraTo(x, y);
  };

  const handleMouseMove = (event: React.MouseEvent): void => {
    if (!isDragging) return;
    const { x, y } = toMapPosition(event);
    useGameStore.getState().moveCameraTo(x, y);
  };

  const cursor = isDragging
    ? 'cursor-grabbing'
    : commandTargetMode && commandTargetMode !== 'move'
      ? 'cursor-crosshair'
      : 'cursor-pointer';
  const border = commandTargetMode ? TARGET_MODE_BORDERS[commandTargetMode] : 'border-transparent';

  return (
    <div className="relative h-full w-full bg-black">
      <canvas
        ref={canvasRef}
        width={MINIMAP_SIZE}
        height={MINIMAP_SIZE}
        aria-label="Minimap"
        className={`h-full w-full ${cursor}`}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={() => setIsDragging(false)}
        onMouseLeave={() => setIsDragging(false)}
        onContextMenu={(event) => {
          event.preventDefault();
          orderSelected('move', event);
        }}
      />
      <div
        className={`absolute inset-0 pointer-events-none border-2 ${border} transition-colors duration-150`}
      />
    </div>
  );
}

function addPing(pings: Ping[], { x, y }: Point, color: string, duration: number): void {
  pings.push({ x, y, color, duration, startTime: performance.now() });
}

function drawMinimap(
  context: CanvasRenderingContext2D,
  map: MapData,
  { scale, offsetX, offsetY }: Projection,
  terrain: HTMLCanvasElement,
  fog: MinimapFog,
  pings: Ping[]
): void {
  const world = getRenderStateAdapter();
  const selected = new Set(useGameStore.getState().selectedUnits);

  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = '#05050a';
  context.fillRect(0, 0, MINIMAP_SIZE, MINIMAP_SIZE);
  context.setTransform(1, 0, 0, 1, offsetX, offsetY);
  context.imageSmoothingEnabled = true;
  context.drawImage(terrain, 0, 0, map.width * scale, map.height * scale);

  for (const entity of world.getEntitiesWith('Transform', 'Resource')) {
    const { x, y } = entity.get<Point>('Transform')!;
    const { resourceType } = entity.get<{ resourceType: string }>('Resource')!;
    context.fillStyle = resourceType === 'minerals' ? '#5bc8ff' : '#4dff8f';
    context.fillRect(x * scale - 2, y * scale - 2, 4, 4);
  }

  const fogImage = isSpectatorMode() ? null : fog.getImage(world);
  if (fogImage) context.drawImage(fogImage, 0, 0, map.width * scale, map.height * scale);

  // Drawn over the fog: the simulation already leaves out what the player cannot see
  for (const entity of world.getEntitiesWith('Transform', 'Building')) {
    const { x, y } = entity.get<Point>('Transform')!;
    const building = entity.get<{ width: number; height: number; playerId: string; state: string }>(
      'Building'
    )!;
    const width = Math.max(building.width * scale, MIN_BUILDING_SIZE);
    const height = Math.max(building.height * scale, MIN_BUILDING_SIZE);
    context.fillStyle = toCSS(
      getPlayerColor(building.playerId),
      building.state === 'complete' ? 1 : 0.6
    );
    context.fillRect(x * scale - width / 2, y * scale - height / 2, width, height);
    if (selected.has(entity.id)) {
      context.strokeStyle = '#ffffff';
      context.lineWidth = 1;
      context.strokeRect(
        x * scale - width / 2 - 1,
        y * scale - height / 2 - 1,
        width + 2,
        height + 2
      );
    }
  }

  for (const entity of world.getEntitiesWith('Transform', 'Unit')) {
    const { x, y } = entity.get<Point>('Transform')!;
    context.fillStyle = selected.has(entity.id)
      ? '#ffffff'
      : toCSS(getPlayerColor(entity.get<{ playerId: string }>('Unit')!.playerId));
    context.beginPath();
    context.arc(x * scale, y * scale, UNIT_RADIUS, 0, Math.PI * 2);
    context.fill();
  }

  drawCameraOutline(context, scale);

  const now = performance.now();
  for (const { x, y, color, startTime, duration } of pings) {
    const progress = (now - startTime) / duration;
    if (progress >= 1) continue;
    context.strokeStyle = `rgba(${color}, ${1 - progress})`;
    context.lineWidth = 4;
    context.beginPath();
    context.arc(x * scale, y * scale, 8 + ((progress * 3) % 1) * 30, 0, Math.PI * 2);
    context.stroke();
  }
}

/** The ground the camera sees, which perspective makes wider at the top. */
function drawCameraOutline(context: CanvasRenderingContext2D, scale: number): void {
  const corners = getCameraRef()?.getViewCorners();
  if (!corners) return;
  context.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  context.lineWidth = 2.5;
  context.beginPath();
  for (const { x, z } of corners) context.lineTo(x * scale, z * scale);
  context.closePath();
  context.stroke();
}
