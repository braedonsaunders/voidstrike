import { createTerrainGrid, type MapData, type MapDecoration } from '@/data/maps/MapTypes';

export const HOME_WIDTH = 150;
export const HOME_HEIGHT = 130;

/** Where the defenders stand, on the edge of the ridge. */
export const RIDGE_Y = 88;

const RIDGE = 150;
const VALLEY = 92;
const PLATEAU = 200;

/** The same on every visit. */
const wave = (x: number, scale: number, offset: number): number =>
  Math.sin(x / scale + offset) + Math.sin(x / (scale * 0.43) + offset * 2.1) * 0.45;

/** A valley between rocks, seen from a ridge. Only for the home page. */
export function createHomeMap(): MapData {
  const terrain = createTerrainGrid(HOME_WIDTH, HOME_HEIGHT, 'ground', VALLEY, 'none');
  const decorations: MapDecoration[] = [];
  for (let y = 0; y < HOME_HEIGHT; y++) {
    for (let x = 0; x < HOME_WIDTH; x++) {
      const cell = terrain[y][x];
      const edge = RIDGE_Y - 6 + wave(x, 9, 1) * 1.8;
      const left = 46 + wave(y, 11, 4) * 5 - Math.max(0, 60 - y) * 0.35;
      const right = 116 + wave(y, 10, 2) * 4 + Math.max(0, 50 - y) * 0.4;
      if (y > edge) cell.elevation = RIDGE;
      else if (x < left || x > right) {
        cell.elevation = PLATEAU;
        cell.terrain = 'unwalkable';
      }
    }
  }
  const add = (type: MapDecoration['type'], x: number, y: number, scale: number, turn: number) =>
    decorations.push({ type, x, y, scale, rotation: turn });
  add('rocks_large', 66, 76, 1.5, 0.4);
  add('rocks_large', 112, 68, 1.7, 2.2);
  add('rocks_small', 78, 62, 1.4, 1.1);
  add('rock_single', 95, 50, 1.6, 0.2);
  add('rocks_small', 70, 96, 1, 2.4);
  add('rock_single', 74, 92.5, 0.8, 4);
  add('tree_dead', 58, 62, 1.3, 1);
  add('tree_dead', 119, 74, 1.1, 3.4);
  add('tree_dead', 67, 40, 1.4, 5);
  add('debris', 86, 72, 1.1, 0.7);
  add('ruined_wall', 72, 52, 1.5, 0.3);
  for (let i = 0; i < 26; i++) {
    const isLeft = i % 2 === 0;
    const y = 6 + i * 3;
    const x = (isLeft ? 34 : 124) + Math.sin(i * 12.9) * 9;
    add(
      i % 5 === 0 ? 'tree_dead' : 'rocks_large',
      x,
      y,
      1.5 + Math.abs(Math.sin(i * 7.7)),
      i * 2.3
    );
  }
  return {
    id: 'home',
    name: 'Home',
    author: '',
    description: '',
    width: HOME_WIDTH,
    height: HOME_HEIGHT,
    terrain,
    spawns: [],
    expansions: [],
    watchTowers: [],
    ramps: [],
    decorations,
    playerCount: 2,
    maxPlayers: 2,
    isRanked: false,
    biome: 'volcanic',
    isSpecialMode: true,
  };
}
