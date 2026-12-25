import { describe, expect, it } from 'vitest';
import { PilotPrediction } from '@/engine/pilot/PilotPrediction';
import { getSteering } from '@/data/piloting';
import { steer, type Course, type Motion } from '@/engine/pilot/steering';

const TICK = 0.05;
const FRAME = 1 / 60;
const UNIT = { unitId: 'trooper', isFlying: false, speed: 4, acceleration: 1000 };
const BUGGY = { unitId: 'scorcher', isFlying: false, speed: 7, acceleration: 800 };
const REST: Course = {
  moveX: 0,
  moveY: 0,
  throttle: 0,
  rudder: 0,
  isBraking: false,
  facing: 0,
};

/** A simulation that hears everything late, and tells what it did late as well. */
function play(options: {
  seconds: number;
  delayTicks: number;
  wish: (time: number) => Course;
  /** Where the ground ends, which only the simulation knows. */
  wall?: number;
  unit?: typeof UNIT;
}): {
  largestStep: number;
  largestError: number;
  prediction: PilotPrediction;
  x: number;
  y: number;
  motion: Motion;
} {
  const { seconds, delayTicks, wish, wall = Infinity, unit = UNIT } = options;
  const spec = getSteering(unit.unitId, unit.isFlying, unit.speed, unit.acceleration);
  const prediction = new PilotPrediction(0, 0, 0, () => {});
  const motion: Motion = { velocityX: 0, velocityY: 0, rotation: 0, spin: 0 };
  const orders: { tick: number; wish: Course; sequence: number }[] = [];
  let real = { x: 0, y: 0 };
  let current: { wish: Course; sequence: number } | null = null;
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
      if (current) steer(motion, current.wish, spec, TICK);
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
    prediction.move(unit, wanted, 1, true, now, FRAME);
    const step = Math.hypot(prediction.x - from.x, prediction.y - from.y);
    if (time > 0.6) largestStep = Math.max(largestStep, step);
    largestError = Math.max(largestError, Math.abs(prediction.x - real.x));
  }
  return { largestStep, largestError, prediction, ...real, motion };
}

const AHEAD: Course = { ...REST, moveX: 1 };
const STOP = REST;

describe('showing a steered unit before the simulation has moved it', () => {
  it('answers at once and stays ahead by as long as the simulation takes', () => {
    const { prediction, x } = play({ seconds: 3, delayTicks: 4, wish: () => AHEAD });
    expect(prediction.x).toBeGreaterThan(11);
    expect(prediction.x - x).toBeGreaterThan(0.4);
    expect(prediction.x - x).toBeLessThan(1.4);
  });

  it('never jerks while somebody runs back and forth, not even with a slow connection', () => {
    const wish = (time: number): Course => ({ ...AHEAD, moveX: Math.floor(time * 2) % 2 ? -1 : 1 });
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

  it('drives a slalom without a jerk, and ends up where the simulation says', () => {
    const wish = (time: number): Course => ({
      ...REST,
      throttle: time < 5 ? 1 : 0,
      rudder: time < 5 ? [1, -1, 0][Math.floor(time * 1.4) % 3] : 0,
      isBraking: time > 2 && time < 2.6,
    });
    const result = play({ seconds: 8, delayTicks: 4, wish, unit: BUGGY });
    const { prediction, x, y, motion, largestStep } = result;
    expect(largestStep).toBeLessThan(BUGGY.speed * 1.8 * FRAME * 1.6);
    expect(prediction.x).toBeCloseTo(x, 1);
    expect(prediction.y).toBeCloseTo(y, 1);
    expect(prediction.motion.rotation).toBeCloseTo(motion.rotation, 1);
  });

  it('keeps its speed when the simulation has glanced off something', () => {
    const prediction = new PilotPrediction(0, 0, 0, () => {});
    prediction.recordInput(1, 0);
    let [x, y] = [0, 0];
    let speed = 0;
    for (let frame = 0; frame < 150; frame++) {
      const now = frame * FRAME * 1000;
      prediction.move(BUGGY, { ...REST, throttle: 1 }, 1, true, now, FRAME);
      if (frame % 3 > 0) continue;
      // Ahead for a while, and then along something that only the simulation knows of
      const [dx, dy] = frame < 75 ? [Math.min(0.5, frame * 0.02), 0] : [0.05, 0.3];
      const before = { prevX: x, prevY: y };
      x += dx;
      y += dy;
      prediction.learn({ tick: frame, x, y, ...before, rotation: 0, sequence: 1 }, now);
      speed = Math.hypot(prediction.motion.velocityX, prediction.motion.velocityY);
    }
    expect(speed).toBeGreaterThan(3);
  });

  it('follows a jump at once', () => {
    const prediction = new PilotPrediction(0, 0, 0, () => {});
    const place = { prevX: 8, prevY: 3, rotation: 0, sequence: null };
    prediction.learn({ tick: 1, x: 8, y: 3, ...place }, 0);
    expect([prediction.x, prediction.y]).toEqual([8, 3]);
  });

  it('catches up smoothly when news has been late', () => {
    const prediction = new PilotPrediction(0, 0, 0, () => {});
    const wish = AHEAD;
    prediction.recordInput(1, 0);
    let largest = 0;
    for (let frame = 0; frame < 120; frame++) {
      const now = frame * FRAME * 1000;
      const from = prediction.x;
      prediction.move(UNIT, wish, 1, true, now, FRAME);
      largest = Math.max(largest, Math.abs(prediction.x - from));
      // The simulation has stood still for a while, and is half a second behind
      if (frame === 60) {
        const x = prediction.x - 1.2;
        const report = { x, y: 0, prevX: x - 0.2, prevY: 0, rotation: 0, sequence: 1 };
        prediction.learn({ tick: 20, ...report }, now);
      }
    }
    expect(largest).toBeLessThan(UNIT.speed * FRAME * 2);
  });
});
