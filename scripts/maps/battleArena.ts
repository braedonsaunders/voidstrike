import {
  ELEVATION,
  forest,
  plateau,
  ramp,
  rect,
  waterRect,
  type ExplicitDecoration,
  type MapBlueprint,
  type PaintCommand,
} from '../../src/data/maps/core/ElevationMap';

/**
 * Where the battle simulator plays. Open sand for large armies, high ground with ramps on both
 * sides, a beach and a bay with islands. Cliffs all around, so that nobody who stands down
 * there sees where the world ends.
 */

const WIDTH = 224;
const HEIGHT = 176;
const SHORE = 112;

type Circle = readonly [x: number, y: number, radius: number];

/** Rock that juts out of the walls, or they would be as straight as a ruler. */
const HEADLANDS: readonly Circle[] = [
  [20, 16, 13],
  [52, 9, 12],
  [88, 7, 11],
  [128, 6, 12],
  [164, 9, 12],
  [204, 16, 14],
  [11, 60, 11],
  [10, 96, 12],
  [213, 62, 12],
  [214, 98, 11],
  [9, 138, 13],
  [216, 136, 12],
  [30, 170, 14],
  [74, 172, 11],
  [118, 173, 12],
  [160, 171, 11],
  [200, 168, 15],
];
const WALL = 11;

/** Bulges of the beach. */
const COAST: readonly Circle[] = [
  [36, 106, 16],
  [70, 104, 12],
  [112, 101, 15],
  [150, 104, 12],
  [188, 107, 16],
];
const ISLANDS: readonly Circle[] = [
  [76, 142, 9],
  [83, 146, 6],
  [150, 144, 10],
  [142, 149, 6],
];

const circles = (list: readonly Circle[], elevation: number): PaintCommand[] =>
  list.map(([x, y, radius]) => plateau(x, y, radius, elevation));

const paint: PaintCommand[] = [
  waterRect(0, SHORE - 4, WIDTH, HEIGHT - SHORE + 4, 'deep'),
  waterRect(0, SHORE - 6, WIDTH, 5, 'shallow'),
  ...circles(COAST, ELEVATION.LOW),
  ...circles(ISLANDS, ELEVATION.LOW),
  // High ground to jump down from, or to drive up to
  plateau(44, 52, 17, ELEVATION.MID),
  plateau(56, 44, 9, ELEVATION.MID),
  ramp([60, 52], [74, 54], 12),
  ramp([42, 68], [42, 82], 12),
  plateau(182, 50, 17, ELEVATION.MID),
  plateau(170, 58, 9, ELEVATION.MID),
  ramp([166, 50], [152, 48], 12),
  ramp([184, 66], [184, 80], 12),
  rect(0, 0, WIDTH, WALL, ELEVATION.HIGH),
  rect(0, HEIGHT - WALL, WIDTH, WALL, ELEVATION.HIGH),
  rect(0, 0, WALL, HEIGHT, ELEVATION.HIGH),
  rect(WIDTH - WALL, 0, WALL, HEIGHT, ELEVATION.HIGH),
  ...circles(HEADLANDS, ELEVATION.HIGH),
  forest(28, 34, 5, 'sparse'),
  forest(198, 34, 5, 'sparse'),
];

/** Something to hide behind, around the open ground and not on it. */
const COVER: readonly Circle[] = [
  [84, 30, 1.5],
  [96, 88, 1.3],
  [140, 30, 1.5],
  [132, 88, 1.3],
  [78, 72, 1.2],
  [148, 72, 1.2],
  [112, 24, 1.4],
];
const REEFS: readonly Circle[] = [
  [112, 134, 1.6],
  [44, 134, 1.4],
  [180, 132, 1.5],
  [108, 156, 1.3],
];
const PALMS: readonly (readonly [number, number])[] = [
  [70, 88],
  [66, 96],
  [30, 92],
  [26, 84],
  [156, 90],
  [160, 97],
  [196, 90],
  [200, 82],
  [36, 44],
  [40, 60],
  [188, 42],
  [190, 58],
  [74, 141],
  [80, 146],
  [151, 142],
  [146, 148],
  [98, 20],
  [126, 19],
  [70, 24],
  [154, 24],
  // On top of the walls
  [18, 20],
  [50, 10],
  [60, 5],
  [90, 6],
  [124, 5],
  [134, 8],
  [166, 8],
  [206, 18],
  [198, 10],
  [8, 58],
  [12, 66],
  [7, 98],
  [216, 60],
  [213, 70],
  [217, 100],
  [8, 140],
  [217, 134],
  [28, 168],
  [36, 172],
  [76, 171],
  [118, 170],
  [160, 170],
  [202, 166],
  [194, 172],
];

const rocks: ExplicitDecoration[] = [...COVER, ...REEFS].flatMap(([x, y, scale], i) => [
  { type: 'rocks_large', x, y, scale, rotation: i * 1.7 },
  { type: 'rocks_small', x: x + 3.4, y: y + 1.6, scale: scale * 0.8, rotation: i * 2.3 },
]);
const palms: ExplicitDecoration[] = PALMS.map(([x, y], i) => ({
  type: 'tree_palm',
  x,
  y,
  scale: 0.75 + ((i * 7) % 5) / 11,
  rotation: i * 2.4,
}));

export const battleArena: MapBlueprint = {
  meta: {
    id: 'battle_arena',
    name: 'Battle Arena',
    author: 'Voidstrike',
    description: 'Where the battle simulator plays: open ground, high ground and a bay.',
    players: 2,
  },
  canvas: { width: WIDTH, height: HEIGHT, biome: 'ocean' },
  paint,
  bases: [],
  explicitDecorations: [...rocks, ...palms],
  decorationRules: {
    border: { style: 'rocks', density: 0.55, scale: [1.4, 2.6], innerOffset: 9, outerOffset: 3 },
    scatter: { rocks: 0.12 },
    seed: 20261225,
  },
};
