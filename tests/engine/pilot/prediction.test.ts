import { describe, expect, it } from 'vitest';
import { PilotPrediction } from '@/engine/pilot/PilotPrediction';
import { steer, type Motion } from '@/engine/pilot/steering';

const TICK = 0.05;
const FRAME = 1 / 60;
const UNIT = { unitId: 'trooper', isFlying: false, speed: 4, acceleration: 1000 };
const SPEC = { kind: 'walk', speed: 4, acceleration: 1000, turnRate: Infinity } as const;

interface Wish {
  moveX: number;
  moveY: number;
  facing: number;
}

/** A simulation that hears everything late, and tells what it did late as well. */
function play(options: {
  seconds: number;
  delayTicks: number;
  wish: (time: number) => Wish;
  /** Where the ground ends, which only the simulation knows. */
  wall?: number;
}): { largestStep: number; largestError: number; prediction: PilotPrediction; x: number } {
  const { seconds, delayTicks, wish, wall = Infinity } = options;
  const prediction = new PilotPrediction(0, 0, 0, () => {});
  const motion: Motion = { velocityX: 0, velocityY: 0, rotation: 0 };
  const orders: { tick: number; wish: Wish; sequence: number }[] = [];
  let real = { x: 0, y: 0 };
  let current: { wish: Wish; sequence: number } | null = null;
  let tick = 0;
  let sequence = 0;
  let last = '';
  let largestStep = 0;
  let largestError = 0;
  for (let time = 0; time < seconds; time += FRAME) {
    const now = time * 1000;
    const wanted = wish(time);
    if (JSON.stringify(wanted) !== last) {
      last = JSON.stringify(wanted);
      prediction.recordInput(++sequence, now);
      orders.push({ tick: tick + delayTicks, wish: wanted, sequence });
    }
    while (tick * TICK < time) {
      tick++;
      while (orders.length > 0 && orders[0].tick <= tick) current = orders.shift()!;
      const before = { ...real };
      if (current) steer(motion, current.wish, SPEC, TICK);
      real = {
        x: Math.min(wall, real.x + motion.velocityX * TICK),
        y: real.y + motion.velocityY * TICK,
      };
      prediction.learn(
        {
          tick,
          ...real,
          prevX: before.x,
          prevY: before.y,
          rotation: motion.rotation,
          sequence: current?.sequence ?? null,
        },
        now
      );
    }
    const from = { x: prediction.x, y: prediction.y };
    prediction.move(UNIT, wanted, false, true, now, FRAME);
    const step = Math.hypot(prediction.x - from.x, prediction.y - from.y);
    if (time > 0.6) largestStep = Math.max(largestStep, step);
    largestError = Math.max(largestError, Math.abs(prediction.x - real.x));
  }
  return { largestStep, largestError, prediction, x: real.x };
}

const AHEAD: Wish = { moveX: 1, moveY: 0, facing: 0 };
const STOP: Wish = { moveX: 0, moveY: 0, facing: 0 };

describe('showing a steered unit before the simulation has moved it', () => {
  it('answers at once and stays ahead by as long as the simulation takes', () => {
    const { prediction, x } = play({ seconds: 3, delayTicks: 4, wish: () => AHEAD });
    expect(prediction.x).toBeGreaterThan(11);
    expect(prediction.x - x).toBeGreaterThan(0.4);
    expect(prediction.x - x).toBeLessThan(1.4);
  });

  it('never jerks while somebody runs back and forth, not even with a slow connection', () => {
    const wish = (time: number): Wish => ({ ...AHEAD, moveX: Math.floor(time * 2) % 2 ? -1 : 1 });
    for (const delayTicks of [2, 6]) {
      const { largestStep } = play({ seconds: 6, delayTicks, wish });
      expect(largestStep).toBeLessThan(UNIT.speed * FRAME * 2.4);
    }
  });

  it('ends up exactly where the unit is', () => {
    const { prediction, x } = play({
      seconds: 5,
      delayTicks: 4,
      wish: (time) => (time < 2 ? AHEAD : STOP),
    });
    expect(prediction.x).toBeCloseTo(x, 2);
  });

  it('does not run on where the simulation says there is no way', () => {
    const { prediction } = play({ seconds: 4, delayTicks: 4, wall: 5, wish: () => AHEAD });
    expect(prediction.x).toBeLessThan(5.8);
  });

  it('follows a jump at once', () => {
    const prediction = new PilotPrediction(0, 0, 0, () => {});
    const place = { prevX: 8, prevY: 3, rotation: 0, sequence: null };
    prediction.learn({ tick: 1, x: 8, y: 3, ...place }, 0);
    expect([prediction.x, prediction.y]).toEqual([8, 3]);
  });
});
