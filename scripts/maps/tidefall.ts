import {
  ELEVATION,
  fourthBase,
  goldBase,
  mainBase,
  naturalBase,
  plateau,
  ramp,
  rect,
  thirdBase,
  water,
  waterRect,
  type BaseLocation,
  type ExplicitDecoration,
  type MapBlueprint,
  type PaintCommand,
  type ResourceDirection,
} from '../../src/data/maps/core/ElevationMap';

/**
 * Four coasts around one sea. The way along the shore is long and leads through fords;
 * across the water everyone is everyone's neighbor. Islands can only be settled by those
 * who come by ship or by air.
 */

const SIZE = 280;
const CENTER = SIZE / 2;

type Spot = readonly [x: number, y: number];

/** What is drawn for the first player, turned for the others. */
const turn = ([x, y]: Spot, quarter: number): [number, number] =>
  quarter === 0 ? [x, y] : turn([SIZE - y, x], quarter - 1);
const QUARTERS = [0, 1, 2, 3] as const;
const DIRECTIONS: ResourceDirection[] = ['up', 'right', 'down', 'left'];
const DIAGONALS: ResourceDirection[] = ['up_left', 'up_right', 'down_right', 'down_left'];

/** Circles that together make a coast with bays and headlands. */
const MAINLAND: readonly (readonly [x: number, y: number, radius: number])[] = [
  [44, 44, 43],
  [66, 62, 26],
  [30, 78, 22],
  [78, 26, 24],
  // The natural expansion, on its own headland
  [98, 42, 25],
  [112, 52, 13],
  [86, 60, 14],
  [104, 24, 20],
  // Towards the next player on the left
  [22, 100, 15],
  [36, 92, 13],
];
/** The land between two players, with a base for whoever dares. */
const MIDDLE: typeof MAINLAND = [
  [140, 26, 21],
  [128, 36, 13],
  [154, 34, 14],
  [141, 44, 12],
];
/** An island off each coast. */
const ISLAND: typeof MAINLAND = [
  [140, 88, 15],
  [131, 84, 9],
  [150, 91, 10],
];
const HEART: typeof MAINLAND = [
  [CENTER, CENTER, 17],
  [CENTER - 10, CENTER + 6, 10],
  [CENTER + 10, CENTER - 6, 10],
];
/** Bare rocks in the sea, for ships to hide behind. */
const REEFS: readonly Spot[] = [
  [106, 96],
  [112, 118],
  [88, 104],
];

const land = (shape: typeof MAINLAND, quarter: number): PaintCommand[] =>
  shape.map(([x, y, radius]) => plateau(...turn([x, y], quarter), radius, ELEVATION.LOW));

/** Rock along the edge of the map. All water is one sea, in the middle. */
const EDGE = 16;

const paint: PaintCommand[] = [
  waterRect(0, 0, SIZE, SIZE, 'deep'),
  rect(0, 0, SIZE, EDGE, ELEVATION.LOW),
  rect(0, SIZE - EDGE, SIZE, EDGE, ELEVATION.LOW),
  rect(0, 0, EDGE, SIZE, ELEVATION.LOW),
  rect(SIZE - EDGE, 0, EDGE, SIZE, ELEVATION.LOW),
  // Fords first, so that the shores on both sides cut into them
  ...QUARTERS.flatMap((quarter) => {
    const [ax, ay] = turn([119, 14], quarter);
    const [bx, by] = turn([168, 16], quarter);
    const [cx, cy] = turn([178, 26], quarter);
    return [water(ax, ay, 15), water(bx, by, 17), water(cx, cy, 14)];
  }),
  ...QUARTERS.flatMap((quarter) => [
    ...land(MAINLAND, quarter),
    ...land(MIDDLE, quarter),
    ...land(ISLAND, quarter),
  ]),
  ...land(HEART, 0),
  // High ground for each main base, with one way to the harbor and one to the natural
  ...QUARTERS.flatMap((quarter) => {
    const at = (x: number, y: number): [number, number] => turn([x, y], quarter);
    return [
      plateau(...at(42, 42), 27, ELEVATION.MID),
      ramp(at(62, 38), at(74, 38), 11),
      ramp(at(57, 57), at(66, 66), 11),
    ];
  }),
];

const bases: BaseLocation[] = QUARTERS.flatMap((quarter) => {
  const at = (x: number, y: number): [number, number] => turn([x, y], quarter);
  return [
    mainBase(...at(40, 40), quarter + 1, DIAGONALS[quarter]),
    naturalBase(...at(99, 40), DIRECTIONS[quarter]),
    thirdBase(...at(140, 28), DIRECTIONS[quarter]),
    fourthBase(...at(140, 88), DIRECTIONS[(quarter + 2) % 4]),
  ];
});
bases.push(goldBase(CENTER, CENTER, 'up'));

/** Palms around each main base, on the side that nobody builds on. */
const GROVES: readonly Spot[] = [
  [22, 24],
  [27, 19],
  [18, 31],
  [38, 17],
  [17, 45],
  [21, 55],
  [55, 21],
  [50, 63],
  [63, 50],
  [127, 88],
  [130, 96],
  [152, 82],
  [149, 98],
];

const palms: ExplicitDecoration[] = QUARTERS.flatMap((quarter) =>
  GROVES.map(([x, y], i): ExplicitDecoration => {
    const [px, py] = turn([x, y], quarter);
    return { type: 'tree_palm', x: px, y: py, scale: 0.75 + ((i * 7) % 5) / 12, rotation: i * 2.4 };
  })
);

const reefs: ExplicitDecoration[] = QUARTERS.flatMap((quarter) =>
  REEFS.flatMap(([x, y], i): ExplicitDecoration[] => {
    const [cx, cy] = turn([x, y], quarter);
    return [
      { type: 'rocks_large', x: cx, y: cy, scale: 1.5, rotation: i * 1.7 + quarter },
      { type: 'rocks_small', x: cx + 3, y: cy + 1.5, scale: 1.3, rotation: i + quarter * 2 },
    ];
  })
);

export const tidefall: MapBlueprint = {
  meta: {
    id: 'tidefall',
    name: 'Tidefall',
    author: 'Voidstrike',
    description:
      'Four coasts around one sea. Marching along the shore takes forever: build a fleet, take to the air, and settle the islands in between.',
    players: 4,
  },
  canvas: { width: SIZE, height: SIZE, biome: 'ocean' },
  paint,
  bases,
  watchTowers: [
    ...QUARTERS.map((quarter) => {
      const [x, y] = turn([152, 90], quarter);
      return { x, y, vision: 24 };
    }),
    { x: CENTER - 12, y: CENTER + 10, vision: 28 },
  ],
  explicitDecorations: [...palms, ...reefs],
  decorationRules: {
    border: { style: 'rocks', density: 0.7, scale: [1.6, 3.2], innerOffset: 11, outerOffset: 4 },
    scatter: { trees: 8, rocks: 1.6, clearShore: 9 },
    seed: 20261222,
  },
};
