/**
 * Conversion between the maps the game plays and the maps the editor edits.
 */

import type {
  Expansion,
  MapCell,
  MapData,
  MapDecoration,
  SpawnPoint,
  WatchTower,
} from '@/data/maps/MapTypes';
import { validateMapJson } from '@/data/maps/schema/MapJsonSchema';
import { jsonToMapData } from '@/data/maps/serialization/deserialize';
import { repairMap } from '@/data/maps/repair';
import { findMapProblems } from '@/data/maps/validation';
import type { EditorMapData, EditorObject, ValidationResult } from './config/EditorConfig';
import {
  DIRECTION_ANGLES,
  createObjectId,
  findMineralDirection,
  getResources,
  isBase,
  type MineralDirection,
} from './objects';

const DECORATION_PREFIX = 'decoration_';
const DEFAULT_ELEVATION = 140;
export const MIN_MAP_SIZE = 64;
export const MAX_MAP_SIZE = 512;

const BASE_NAMES: Record<string, string> = {
  main_base: 'Main',
  natural: 'Natural',
  third: 'Third',
  fourth: 'Fourth',
  gold: 'Gold',
};

// ==================== GAME -> EDITOR ====================

function getBaseType({ isMain, isNatural, name }: Expansion): string {
  if (isMain) return 'main_base';
  if (isNatural) return 'natural';
  if (/gold/i.test(name)) return 'gold';
  if (/fourth/i.test(name)) return 'fourth';
  return 'third';
}

export function toEditorMap(map: MapData): EditorMapData {
  const bases = map.expansions.map((base): EditorObject => {
    const type = getBaseType(base);
    const spawn = map.spawns.find(({ x, y }) => x === base.x && y === base.y);
    return {
      id: createObjectId(),
      type,
      x: base.x,
      y: base.y,
      properties: {
        ...(type === 'main_base' && { playerSlot: spawn?.playerSlot ?? 1 }),
        mineralDirection: findMineralDirection(base),
        minerals: base.minerals,
        plasma: base.plasma,
      },
    };
  });
  const towers = map.watchTowers.map(
    ({ x, y, radius }): EditorObject => ({
      id: createObjectId(),
      type: 'watch_tower',
      x,
      y,
      properties: { visionRadius: radius },
    })
  );
  const decorations = (map.decorations ?? []).map(
    ({ type, x, y, scale = 1, rotation = 0 }): EditorObject => ({
      id: createObjectId(),
      type: DECORATION_PREFIX + type,
      x,
      y,
      properties: { scale, rotation },
    })
  );
  return {
    id: map.id,
    name: map.name,
    author: map.author,
    description: map.description,
    width: map.width,
    height: map.height,
    terrain: map.terrain,
    biomeId: map.biome,
    objects: [...bases, ...towers, ...decorations],
  };
}

// ==================== EDITOR -> GAME ====================

export function toGameMap(map: EditorMapData): MapData {
  const expansions: Expansion[] = [];
  const spawns: SpawnPoint[] = [];
  const watchTowers: WatchTower[] = [];
  const decorations: MapDecoration[] = [];

  // Players are numbered from one without gaps, whatever slots were chosen
  const mains = map.objects
    .filter(({ type }) => type === 'main_base')
    .sort((a, b) => Number(a.properties?.playerSlot) - Number(b.properties?.playerSlot));

  for (const object of map.objects) {
    const { type, x, y, properties } = object;
    if (isBase(object)) {
      const playerSlot = mains.indexOf(object) + 1;
      const isMain = playerSlot > 0;
      expansions.push({
        name: isMain ? `Main P${playerSlot}` : BASE_NAMES[type],
        x,
        y,
        ...getResources(object),
        isMain,
        isNatural: type === 'natural',
      });
      if (isMain) {
        const rotation = DIRECTION_ANGLES[properties?.mineralDirection as MineralDirection] ?? 0;
        spawns.push({ x, y, playerSlot, rotation });
      }
    } else if (type === 'watch_tower') {
      watchTowers.push({ x, y, radius: Number(properties?.visionRadius ?? 22) });
    } else if (type.startsWith(DECORATION_PREFIX)) {
      decorations.push({
        type: type.slice(DECORATION_PREFIX.length) as MapDecoration['type'],
        x,
        y,
        scale: Number(properties?.scale ?? 1),
        rotation: Number(properties?.rotation ?? 0),
      });
    }
  }
  spawns.sort((a, b) => a.playerSlot - b.playerSlot);

  const maxPlayers = Math.max(2, spawns.length);
  return {
    id: map.id,
    name: map.name.trim() || 'Untitled Map',
    author: map.author,
    description: map.description,
    width: map.width,
    height: map.height,
    terrain: map.terrain,
    biome: map.biomeId,
    spawns,
    expansions,
    watchTowers,
    decorations,
    // Slopes are part of the terrain itself
    ramps: [],
    playerCount: Math.min(8, Math.ceil(maxPlayers / 2) * 2) as MapData['playerCount'],
    maxPlayers,
    isRanked: false,
  };
}

// ==================== NEW MAPS ====================

export function createMapId(): string {
  return `custom_${Date.now().toString(36)}`;
}

function createCell(elevation = DEFAULT_ELEVATION): MapCell {
  return {
    terrain: 'ground',
    elevation,
    feature: 'none',
    textureId: Math.floor(Math.random() * 4),
  };
}

/** Level ground with a cliff around it. */
export function createBlankMap(width = 128, height = 128): EditorMapData {
  const border = 6;
  return {
    id: createMapId(),
    name: 'New Map',
    author: '',
    description: '',
    width,
    height,
    biomeId: 'grassland',
    objects: [],
    terrain: Array.from({ length: height }, (_, y) =>
      Array.from({ length: width }, (_, x): MapCell => {
        const isBorder = Math.min(x, y, width - 1 - x, height - 1 - y) < border;
        return isBorder
          ? { ...createCell(255), terrain: 'unwalkable', feature: 'cliff' }
          : createCell();
      })
    ),
  };
}

/** Grow or shrink a map from its bottom right corner. */
export function resizeMap(map: EditorMapData, width: number, height: number): EditorMapData {
  const clampSize = (size: number): number =>
    Math.min(MAX_MAP_SIZE, Math.max(MIN_MAP_SIZE, Math.round(size) || MIN_MAP_SIZE));
  width = clampSize(width);
  height = clampSize(height);
  if (width === map.width && height === map.height) return map;
  return {
    ...map,
    width,
    height,
    terrain: Array.from({ length: height }, (_, y) =>
      Array.from({ length: width }, (_, x) => map.terrain[y]?.[x] ?? createCell())
    ),
    objects: map.objects.filter(({ x, y }) => x < width && y < height),
  };
}

// ==================== FILES ====================

/** Read a map file. Throws when it is not a map. */
export function parseMapFile(json: unknown): EditorMapData {
  if (validateMapJson(json)) return toEditorMap(jsonToMapData(json));
  if (isLegacyEditorFile(json)) return convertLegacyFile(json);
  throw new Error('This is not a VOIDSTRIKE map file.');
}

/** What the editor used to export before it wrote the game's own format. */
interface LegacyEditorFile extends Omit<EditorMapData, 'terrain' | 'author' | 'description'> {
  terrain: Array<
    Array<{
      elevation: number;
      feature: MapCell['feature'];
      walkable: boolean;
      isRamp?: boolean;
      isPlatform?: boolean;
    }>
  >;
  metadata?: { author?: string; description?: string };
}

function isLegacyEditorFile(json: unknown): json is LegacyEditorFile {
  const file = json as Partial<LegacyEditorFile> | null;
  return (
    Array.isArray(file?.terrain) &&
    Array.isArray(file.objects) &&
    file.terrain[0]?.[0]?.walkable !== undefined
  );
}

function convertLegacyFile({ terrain, metadata, ...file }: LegacyEditorFile): EditorMapData {
  return {
    ...file,
    author: metadata?.author ?? '',
    description: metadata?.description ?? '',
    terrain: terrain.map((row) =>
      row.map(({ elevation, feature, walkable, isRamp, isPlatform }) => ({
        ...createCell(elevation),
        feature,
        terrain: isRamp ? 'ramp' : isPlatform ? 'platform' : walkable ? 'ground' : 'unwalkable',
      }))
    ),
  };
}

// ==================== PLAYABILITY ====================

export async function validateEditorMap(map: EditorMapData): Promise<ValidationResult> {
  const problems = await findMapProblems(toGameMap(map));
  return {
    valid: problems.every(({ severity }) => severity !== 'error'),
    issues: problems.map(({ severity, message, x, y }) => ({
      type: severity,
      message,
      location: x || y ? { x, y } : undefined,
    })),
  };
}

/** Level base sites and cut ramps until every base can be reached. */
export async function repairEditorMap(
  map: EditorMapData
): Promise<{ map: EditorMapData; changes: string[] }> {
  const { map: repaired, changes } = await repairMap(toGameMap(map));
  if (changes.length === 0) return { map, changes };
  const kept = new Set(repaired.decorations?.map(({ x, y }) => `${x},${y}`));
  return {
    changes,
    map: {
      ...map,
      terrain: repaired.terrain,
      objects: map.objects.filter(
        ({ type, x, y }) => !type.startsWith(DECORATION_PREFIX) || kept.has(`${x},${y}`)
      ),
    },
  };
}
