/**
 * Terrain editing operations. All of them are pure: they look at the map and
 * return the cells that would change.
 */

import { TERRAIN_FEATURE_CONFIG, type MapCell, type TerrainFeature } from '@/data/maps/MapTypes';
import { calculateExtendedRampEndpoint } from '@/data/pathfinding.config';
import type { EditorMapData, SnapMode, SymmetryMode } from '../config/EditorConfig';

export interface Point {
  x: number;
  y: number;
}

export interface CellUpdate extends Point {
  cell: Partial<MapCell>;
}

const MAX_ELEVATION = 255;

// ==================== SHAPES ====================

function cellsIn(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  contains: (x: number, y: number) => boolean
): Point[] {
  const cells: Point[] = [];
  for (let y = Math.floor(minY); y <= maxY; y++) {
    for (let x = Math.floor(minX); x <= maxX; x++) {
      if (contains(x, y)) cells.push({ x, y });
    }
  }
  return cells;
}

/** A little more than the radius, so that single cells do not stick out on each side. */
function getBrushReach(radius: number): number {
  return Math.max(0.5, Math.sqrt(radius * (radius + 1)));
}

export function disc({ x, y }: Point, radius: number): Point[] {
  const limit = getBrushReach(radius) ** 2;
  return cellsIn(
    x - radius,
    y - radius,
    x + radius,
    y + radius,
    (cellX, cellY) => (cellX - x) ** 2 + (cellY - y) ** 2 <= limit
  );
}

/** Everything a round brush touches on its way from one cell to another. */
export function strokePath(from: Point, to: Point, radius: number): Point[] {
  if (from.x === to.x && from.y === to.y) return disc(to, radius);
  const limit = getBrushReach(radius);
  return cellsIn(
    Math.min(from.x, to.x) - radius,
    Math.min(from.y, to.y) - radius,
    Math.max(from.x, to.x) + radius,
    Math.max(from.y, to.y) + radius,
    (x, y) => {
      const { along, across, length } = project({ x, y }, from, to);
      const beyond = Math.max(0, -along, along - length);
      return Math.hypot(beyond, across) <= limit;
    }
  );
}

/** A straight band between two cells. */
export function band(from: Point, to: Point, width: number): Point[] {
  const half = Math.max(0.5, width / 2);
  return cellsIn(
    Math.min(from.x, to.x) - half,
    Math.min(from.y, to.y) - half,
    Math.max(from.x, to.x) + half,
    Math.max(from.y, to.y) + half,
    (x, y) => {
      const { along, across, length } = project({ x, y }, from, to);
      return along >= -0.5 && along <= length + 0.5 && across <= half;
    }
  );
}

export function rectangle(from: Point, to: Point): Point[] {
  return cellsIn(
    Math.min(from.x, to.x),
    Math.min(from.y, to.y),
    Math.max(from.x, to.x),
    Math.max(from.y, to.y),
    () => true
  );
}

/** The ellipse that fills the rectangle between two cells. */
export function ellipse(from: Point, to: Point): Point[] {
  const centerX = (from.x + to.x) / 2;
  const centerY = (from.y + to.y) / 2;
  const radiusX = Math.abs(to.x - from.x) / 2 + 0.5;
  const radiusY = Math.abs(to.y - from.y) / 2 + 0.5;
  return rectangle(from, to).filter(
    ({ x, y }) => ((x - centerX) / radiusX) ** 2 + ((y - centerY) / radiusY) ** 2 <= 1
  );
}

export function polygon(corners: readonly Point[]): Point[] {
  if (corners.length === 0) return [];
  const xs = corners.map(({ x }) => x);
  const ys = corners.map(({ y }) => y);
  const outline = new Set<string>();
  corners.forEach((corner, i) => {
    for (const { x, y } of band(corner, corners[(i + 1) % corners.length], 1)) {
      outline.add(`${x},${y}`);
    }
  });
  return cellsIn(
    Math.min(...xs),
    Math.min(...ys),
    Math.max(...xs),
    Math.max(...ys),
    (x, y) => outline.has(`${x},${y}`) || isInsidePolygon(corners, x, y)
  );
}

function isInsidePolygon(corners: readonly Point[], x: number, y: number): boolean {
  let isInside = false;
  for (let i = 0, j = corners.length - 1; i < corners.length; j = i++) {
    const a = corners[i];
    const b = corners[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) {
      isInside = !isInside;
    }
  }
  return isInside;
}

/** Connected cells at the same height with the same surface as the start. */
export function connectedArea(map: EditorMapData, start: Point): Point[] {
  const { width, height, terrain } = map;
  const origin = terrain[start.y]?.[start.x];
  if (!origin) return [];
  const seen = new Uint8Array(width * height);
  const cells: Point[] = [start];
  seen[start.y * width + start.x] = 1;
  for (let i = 0; i < cells.length; i++) {
    const { x, y } = cells[i];
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ]) {
      const cell = terrain[ny]?.[nx];
      if (!cell || seen[ny * width + nx]) continue;
      if (cell.elevation !== origin.elevation || cell.feature !== origin.feature) continue;
      if (cell.terrain !== origin.terrain) continue;
      seen[ny * width + nx] = 1;
      cells.push({ x: nx, y: ny });
    }
  }
  return cells;
}

function project(
  point: Point,
  from: Point,
  to: Point
): { along: number; across: number; length: number } {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length === 0) {
    const distance = Math.hypot(point.x - from.x, point.y - from.y);
    return { along: 0, across: distance, length };
  }
  const directionX = (to.x - from.x) / length;
  const directionY = (to.y - from.y) / length;
  const dx = point.x - from.x;
  const dy = point.y - from.y;
  return {
    along: dx * directionX + dy * directionY,
    across: Math.abs(dx * directionY - dy * directionX),
    length,
  };
}

/** Turn a dragged end point so that the line runs in an allowed direction. */
export function snapLine(from: Point, to: Point, mode: SnapMode): Point {
  if (mode === 'none') return to;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const step = mode === 'orthogonal' ? Math.PI / 2 : Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  const length = dx * Math.cos(angle) + dy * Math.sin(angle);
  return {
    x: Math.round(from.x + Math.cos(angle) * length),
    y: Math.round(from.y + Math.sin(angle) * length),
  };
}

// ==================== PAINTING ====================

export interface Surface {
  /** Left out to keep the height that is already there. */
  elevation?: number;
  feature: TerrainFeature;
  /** Flat, built ground with hard edges. */
  isPlatform?: boolean;
}

export function paint(map: EditorMapData, cells: readonly Point[], surface: Surface): CellUpdate[] {
  const { elevation, feature, isPlatform } = surface;
  const isWalkable = TERRAIN_FEATURE_CONFIG[feature].walkable;
  return cells.flatMap(({ x, y }) => {
    const current = map.terrain[y]?.[x];
    if (!current) return [];
    // Mud or a road on a ramp leaves the ramp in place
    const keepsRamp = elevation === undefined && current.terrain === 'ramp';
    const terrain = !isWalkable
      ? 'unwalkable'
      : keepsRamp
        ? 'ramp'
        : isPlatform
          ? 'platform'
          : 'ground';
    return [{ x, y, cell: { terrain, feature, elevation: elevation ?? current.elevation } }];
  });
}

/** Turn ground into platform at the height of the cell it started from. */
export function flattenToPlatform(
  map: EditorMapData,
  cells: readonly Point[],
  { x, y }: Point
): CellUpdate[] {
  const elevation = map.terrain[y]?.[x]?.elevation;
  return paint(map, cells, { elevation, feature: 'none', isPlatform: true });
}

/** A walkable slope between the heights at both ends, longer if it would be too steep. */
export function ramp(map: EditorMapData, from: Point, to: Point, width: number): CellUpdate[] {
  const fromElevation = map.terrain[from.y]?.[from.x]?.elevation;
  const toElevation = map.terrain[to.y]?.[to.x]?.elevation;
  if (fromElevation === undefined || toElevation === undefined) return [];
  if (from.x === to.x && from.y === to.y) return [];

  const end = calculateExtendedRampEndpoint(
    from.x,
    from.y,
    to.x,
    to.y,
    fromElevation,
    toElevation
  );
  return band(from, end, width)
    .filter(({ x, y }) => map.terrain[y]?.[x])
    .map((cell) => {
      const { along, length } = project(cell, from, end);
      const progress = Math.min(1, Math.max(0, along / length));
      return {
        ...cell,
        cell: {
          terrain: 'ramp',
          feature: 'none',
          elevation: Math.round(fromElevation + (toElevation - fromElevation) * progress),
        },
      };
    });
}

// ==================== SCULPTING ====================

function sculpt(
  map: EditorMapData,
  center: Point,
  radius: number,
  getElevation: (cell: MapCell, x: number, y: number, strength: number) => number
): CellUpdate[] {
  return disc(center, radius).flatMap(({ x, y }) => {
    const cell = map.terrain[y]?.[x];
    if (!cell) return [];
    const distance = Math.hypot(x - center.x, y - center.y) / (radius + 1);
    const strength = 0.5 + 0.5 * Math.cos(Math.min(1, distance) * Math.PI);
    const elevation = Math.round(getElevation(cell, x, y, strength));
    return [{ x, y, cell: { elevation: Math.min(MAX_ELEVATION, Math.max(0, elevation)) } }];
  });
}

/** Raise the ground, or lower it with a negative amount. */
export function raise(
  map: EditorMapData,
  center: Point,
  radius: number,
  amount: number
): CellUpdate[] {
  return sculpt(map, center, radius, (cell, _x, _y, strength) => cell.elevation + amount * strength);
}

export function smooth(map: EditorMapData, center: Point, radius: number): CellUpdate[] {
  return sculpt(map, center, radius, (_cell, x, y) => {
    let sum = 0;
    let count = 0;
    for (let ny = y - 1; ny <= y + 1; ny++) {
      for (let nx = x - 1; nx <= x + 1; nx++) {
        const neighbor = map.terrain[ny]?.[nx];
        if (!neighbor) continue;
        sum += neighbor.elevation;
        count++;
      }
    }
    return sum / count;
  });
}

/** Random bumps. The seed changes them from one click to the next. */
export function roughen(
  map: EditorMapData,
  center: Point,
  radius: number,
  amount: number,
  seed: number
): CellUpdate[] {
  return sculpt(map, center, radius, (cell, x, y, strength) => {
    const wave = Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453;
    const noise = (wave - Math.floor(wave)) * 2 - 1;
    return cell.elevation + noise * amount * strength;
  });
}

// ==================== SYMMETRY ====================

/** Every counterpart of a position, without the position itself. */
export function mirrorPoint(
  { x, y }: Point,
  mode: SymmetryMode,
  width: number,
  height: number
): Point[] {
  const flippedX = width - x;
  const flippedY = height - y;
  // A quarter turn swaps the axes around the center of the map
  const turned = { x: width / 2 - (y - height / 2), y: height / 2 + (x - width / 2) };
  const turnedBack = { x: width - turned.x, y: height - turned.y };
  switch (mode) {
    case 'none':
      return [];
    case 'x':
      return [{ x: flippedX, y }];
    case 'y':
      return [{ x, y: flippedY }];
    case 'rotate':
      return [{ x: flippedX, y: flippedY }];
    case 'both':
      return [
        { x: flippedX, y },
        { x, y: flippedY },
        { x: flippedX, y: flippedY },
      ];
    case 'radial4':
      return [turned, { x: flippedX, y: flippedY }, turnedBack];
    case 'radial8': {
      const flipped = { x: flippedX, y };
      return [
        ...mirrorPoint({ x, y }, 'radial4', width, height),
        flipped,
        ...mirrorPoint(flipped, 'radial4', width, height),
      ];
    }
  }
}

export function withSymmetry(
  map: EditorMapData,
  updates: readonly CellUpdate[],
  mode: SymmetryMode
): CellUpdate[] {
  if (mode === 'none') return [...updates];
  const mirrored = updates.flatMap(({ x, y, cell }) =>
    mirrorPoint({ x: x + 0.5, y: y + 0.5 }, mode, map.width, map.height).map((point) => ({
      x: Math.floor(point.x),
      y: Math.floor(point.y),
      cell,
    }))
  );
  // What was drawn wins over its own reflection
  return [...mirrored, ...updates];
}

/** Returns the edited map. Rows that did not change are shared with the original. */
export function applyUpdates(map: EditorMapData, updates: readonly CellUpdate[]): EditorMapData {
  if (updates.length === 0) return map;
  const terrain = [...map.terrain];
  for (const { x, y, cell } of updates) {
    if (!map.terrain[y]?.[x]) continue;
    if (terrain[y] === map.terrain[y]) terrain[y] = [...terrain[y]];
    terrain[y][x] = { ...terrain[y][x], ...cell };
  }
  return { ...map, terrain };
}
