import { Color } from 'three/webgpu';

export const SHAPE = { cloud: 0, spot: 1, chunk: 2 } as const;

type Range = readonly [min: number, max: number];

export interface ParticleLook {
  shape: number;
  /** In seconds. */
  lifetime: Range;
  /** In meters per second. */
  speed: Range;
  /** In meters. */
  size: Range;
  /** Size at the end, compared to the start. */
  growth: number;
  /** Negative falls, positive rises. */
  gravity: number;
  drag: number;
  opacity: number;
  /** 1 adds light, 0 covers what is behind. */
  additive: number;
  /** Length compared to the width, for particles drawn along their way. */
  stretch: number;
  start: Color;
  end: Color;
  /** Brightness when the caller chooses the color. Above 1 it blooms. */
  glow: number;
}

/** A color, made brighter than white where it should glow. */
const glowing = (color: number, brightness: number): Color =>
  new Color(color).multiplyScalar(brightness);

const BASE = { gravity: 0, drag: 1, growth: 1, opacity: 1, additive: 0, stretch: 1, glow: 1 };

export const PARTICLE_LOOKS = {
  fire: {
    ...BASE,
    shape: SHAPE.cloud,
    lifetime: [0.35, 0.8],
    speed: [1, 3.2],
    size: [0.55, 1.2],
    growth: 2.2,
    gravity: 2.5,
    drag: 2.5,
    opacity: 0.8,
    additive: 0.8,
    start: glowing(0xffa040, 4.2),
    end: glowing(0xb02404, 0.9),
  },
  smoke: {
    ...BASE,
    shape: SHAPE.cloud,
    lifetime: [1.4, 3.2],
    speed: [0.6, 2],
    size: [0.7, 1.4],
    growth: 3.2,
    gravity: 0.7,
    drag: 1.6,
    opacity: 0.45,
    start: new Color(0x57504a),
    end: new Color(0x8d8a86),
  },
  /** What shells and missiles leave behind them. */
  trail: {
    ...BASE,
    shape: SHAPE.cloud,
    lifetime: [0.45, 1.1],
    speed: [0.05, 0.35],
    size: [0.16, 0.26],
    growth: 3.6,
    gravity: 0.25,
    drag: 1.2,
    opacity: 0.26,
    start: new Color(0x8a8680),
    end: new Color(0x9a9894),
  },
  steam: {
    ...BASE,
    shape: SHAPE.cloud,
    lifetime: [0.9, 1.8],
    speed: [1, 2.4],
    size: [0.4, 0.8],
    growth: 3,
    gravity: 0.8,
    drag: 1.8,
    opacity: 0.35,
    start: new Color(0xd8dde2),
    end: new Color(0xb0b8c0),
  },
  /** Water that is thrown up. */
  spray: {
    ...BASE,
    shape: SHAPE.spot,
    lifetime: [0.4, 0.95],
    speed: [2.5, 6.5],
    size: [0.07, 0.2],
    growth: 1.6,
    gravity: -12,
    drag: 0.9,
    opacity: 0.6,
    stretch: 1.7,
    start: new Color(0xf2f8fa),
    end: new Color(0xc4dbe2),
  },
  /** The mist that hangs over it for a moment. */
  mist: {
    ...BASE,
    shape: SHAPE.cloud,
    lifetime: [0.35, 0.9],
    speed: [0.5, 1.9],
    size: [0.3, 0.6],
    growth: 2.2,
    gravity: -1.2,
    drag: 2,
    opacity: 0.3,
    start: new Color(0xeaf3f6),
    end: new Color(0xcfe2e8),
  },
  dust: {
    ...BASE,
    shape: SHAPE.cloud,
    lifetime: [0.7, 1.6],
    speed: [0.8, 2.4],
    size: [0.5, 1.1],
    growth: 2.8,
    gravity: 0.15,
    drag: 2.2,
    opacity: 0.4,
    start: new Color(0x8a7a62),
    end: new Color(0xa09078),
  },
  spark: {
    ...BASE,
    shape: SHAPE.spot,
    lifetime: [0.25, 0.7],
    speed: [4, 12],
    size: [0.05, 0.1],
    growth: 0.3,
    gravity: -16,
    drag: 1.4,
    additive: 1,
    stretch: 7,
    glow: 8,
    start: glowing(0xffd890, 14),
    end: glowing(0xff5a10, 3),
  },
  debris: {
    ...BASE,
    shape: SHAPE.chunk,
    lifetime: [0.6, 1.3],
    speed: [4, 10],
    size: [0.1, 0.28],
    gravity: -20,
    drag: 0.4,
    start: new Color(0x3a332c),
    end: new Color(0x221e1a),
  },
  /** Empty cartridges. */
  casing: {
    ...BASE,
    shape: SHAPE.chunk,
    lifetime: [0.55, 0.85],
    speed: [1.5, 2.3],
    size: [0.028, 0.036],
    gravity: -9.8,
    drag: 0.3,
    start: new Color(0xd9a441),
    end: new Color(0xa87420),
  },
  /** Acid and blood. */
  drop: {
    ...BASE,
    shape: SHAPE.spot,
    lifetime: [0.35, 0.8],
    speed: [2, 6],
    size: [0.08, 0.2],
    growth: 0.6,
    gravity: -13,
    drag: 0.8,
    opacity: 0.95,
    additive: 0.35,
    stretch: 1.6,
    glow: 2.2,
    start: glowing(0xa8f020, 2),
    end: glowing(0x406008, 1),
  },
  flash: {
    ...BASE,
    shape: SHAPE.spot,
    lifetime: [0.05, 0.1],
    speed: [0, 0.1],
    size: [0.8, 1.3],
    growth: 1.4,
    additive: 1,
    glow: 8,
    start: glowing(0xffe0a0, 9),
    end: glowing(0xff8030, 2),
  },
  energy: {
    ...BASE,
    shape: SHAPE.cloud,
    lifetime: [0.2, 0.5],
    speed: [1, 4],
    size: [0.25, 0.55],
    growth: 1.8,
    drag: 4,
    additive: 1,
    glow: 5,
    start: glowing(0x70b8ff, 6),
    end: glowing(0x5030ff, 1.5),
  },
  tracer: {
    ...BASE,
    shape: SHAPE.spot,
    lifetime: [1, 1],
    speed: [1, 1],
    size: [0.14, 0.14],
    drag: 0,
    additive: 1,
    stretch: 12,
    glow: 12,
    start: glowing(0xffd080, 12),
    end: glowing(0xffa040, 8),
  },
  beam: {
    ...BASE,
    shape: SHAPE.spot,
    lifetime: [0.18, 0.18],
    speed: [0, 0],
    size: [0.3, 0.3],
    growth: 0.4,
    additive: 1,
    glow: 14,
    start: glowing(0x80c0ff, 14),
    end: glowing(0x4060ff, 4),
  },
} satisfies Record<string, ParticleLook>;

export type ParticleType = keyof typeof PARTICLE_LOOKS;
