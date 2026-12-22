/**
 * Objects placed on a map in the editor, and how they map to the game's bases,
 * watch towers and decorations.
 */

import {
  DIR,
  MINERAL_DISTANCE_NATURAL,
  createBaseResources,
  type Expansion,
  type ResourceNode,
} from '@/data/maps/MapTypes';
import type {
  EditorConfig,
  EditorMapData,
  EditorObject,
  ObjectTypeConfig,
  SymmetryMode,
} from './config/EditorConfig';
import { mirrorPoint } from './tools/terrain';

export type MineralDirection =
  | 'up'
  | 'up_right'
  | 'right'
  | 'down_right'
  | 'down'
  | 'down_left'
  | 'left'
  | 'up_left';

export const DIRECTION_ANGLES: Record<MineralDirection, number> = {
  up: DIR.UP,
  up_right: DIR.UP_RIGHT,
  right: DIR.RIGHT,
  down_right: DIR.DOWN_RIGHT,
  down: DIR.DOWN,
  down_left: DIR.DOWN_LEFT,
  left: DIR.LEFT,
  up_left: DIR.UP_LEFT,
};

const BASE_TYPES = ['main_base', 'natural', 'third', 'fourth', 'gold'];
const MAX_PLAYERS = 8;

export function isBase({ type }: Pick<EditorObject, 'type'>): boolean {
  return BASE_TYPES.includes(type);
}

export function getResources({ properties }: EditorObject): {
  minerals: ResourceNode[];
  plasma: ResourceNode[];
} {
  return {
    minerals: (properties?.minerals as ResourceNode[] | undefined) ?? [],
    plasma: (properties?.plasma as ResourceNode[] | undefined) ?? [],
  };
}

let nextId = 1;
export function createObjectId(): string {
  return `object_${Date.now().toString(36)}_${nextId++}`;
}

/** The direction whose angle is closest to a vector. */
export function toMineralDirection(dx: number, dy: number): MineralDirection {
  const angle = Math.atan2(dy, dx);
  let closest: MineralDirection = 'right';
  let best = Infinity;
  for (const [direction, candidate] of Object.entries(DIRECTION_ANGLES)) {
    const difference = Math.abs(Math.atan2(Math.sin(angle - candidate), Math.cos(angle - candidate)));
    if (difference >= best) continue;
    best = difference;
    closest = direction as MineralDirection;
  }
  return closest;
}

/** The direction an existing base's minerals lie in. */
export function findMineralDirection({ x, y, minerals }: Expansion): MineralDirection {
  let dx = 0;
  let dy = 0;
  for (const mineral of minerals) {
    dx += mineral.x - x;
    dy += mineral.y - y;
  }
  return toMineralDirection(dx, dy);
}

function withResources(object: EditorObject, direction: MineralDirection): EditorObject {
  const { minerals, plasma } = createBaseResources(
    object.x,
    object.y,
    DIRECTION_ANGLES[direction],
    undefined,
    undefined,
    object.type === 'gold',
    object.type === 'natural' ? MINERAL_DISTANCE_NATURAL : undefined
  );
  return {
    ...object,
    properties: { ...object.properties, mineralDirection: direction, minerals, plasma },
  };
}

function findFreePlayerSlot(objects: readonly EditorObject[]): number {
  const taken = new Set(objects.map(({ properties }) => properties?.playerSlot));
  for (let slot = 1; slot < MAX_PLAYERS; slot++) {
    if (!taken.has(slot)) return slot;
  }
  return MAX_PLAYERS;
}

/** Add an object, along with its mirror images when symmetry is on. */
export function placeObject(
  map: EditorMapData,
  type: ObjectTypeConfig,
  position: { x: number; y: number },
  symmetry: SymmetryMode
): EditorMapData {
  const objects = [...map.objects];
  const seen = new Set<string>();
  for (const { x, y } of [position, ...mirrorPoint(position, symmetry, map.width, map.height)]) {
    // The center of a symmetric map is its own mirror image
    if (x < 0 || y < 0 || x > map.width || y > map.height || seen.has(`${x},${y}`)) continue;
    seen.add(`${x},${y}`);

    const properties: Record<string, unknown> = {};
    for (const { key, defaultValue } of type.properties ?? []) {
      if (defaultValue !== undefined) properties[key] = defaultValue;
    }
    if (type.id === 'main_base') properties.playerSlot = findFreePlayerSlot(objects);
    const object: EditorObject = {
      id: createObjectId(),
      type: type.id,
      x,
      y,
      radius: type.defaultRadius,
      properties,
    };
    // Resources go behind the base, away from where the fighting will be
    const direction = toMineralDirection(x - map.width / 2, y - map.height / 2);
    objects.push(isBase(object) ? withResources(object, direction) : object);
  }
  return { ...map, objects };
}

function replaceObject(
  map: EditorMapData,
  id: string,
  change: (object: EditorObject) => EditorObject
): EditorMapData {
  return {
    ...map,
    objects: map.objects.map((object) => (object.id === id ? change(object) : object)),
  };
}

/** Move an object. A base takes its resources with it. */
export function moveObject(map: EditorMapData, id: string, x: number, y: number): EditorMapData {
  return replaceObject(map, id, (object) => {
    if (!isBase(object)) return { ...object, x, y };
    const shift = (nodes: ResourceNode[]): ResourceNode[] =>
      nodes.map((node) => ({ ...node, x: node.x + x - object.x, y: node.y + y - object.y }));
    const { minerals, plasma } = getResources(object);
    return {
      ...object,
      x,
      y,
      properties: { ...object.properties, minerals: shift(minerals), plasma: shift(plasma) },
    };
  });
}

export function setObjectProperty(
  map: EditorMapData,
  id: string,
  key: string,
  value: unknown
): EditorMapData {
  const target = map.objects.find((object) => object.id === id);
  if (!target) return map;
  if (key === 'mineralDirection') {
    return replaceObject(map, id, (object) => withResources(object, value as MineralDirection));
  }
  if (key === 'playerSlot') {
    // Two players cannot start in the same place, so they trade
    const other = map.objects.find(
      (object) => object.id !== id && object.properties?.playerSlot === value
    );
    const previous = target.properties?.playerSlot;
    if (other) map = setRawProperty(map, other.id, key, previous);
  }
  return setRawProperty(map, id, key, value);
}

function setRawProperty(
  map: EditorMapData,
  id: string,
  key: string,
  value: unknown
): EditorMapData {
  return replaceObject(map, id, (object) => ({
    ...object,
    properties: { ...object.properties, [key]: value },
  }));
}

export function removeObjects(map: EditorMapData, ids: readonly string[]): EditorMapData {
  return { ...map, objects: map.objects.filter(({ id }) => !ids.includes(id)) };
}

export function getObjectType(
  config: EditorConfig,
  object: Pick<EditorObject, 'type'>
): ObjectTypeConfig | undefined {
  return config.objectTypes.find(({ id }) => id === object.type);
}
