import { describe, expect, it } from 'vitest';
import { SnapshotClock } from '@/engine/workers/SnapshotClock';

const FRAME_MS = 1000 / 60;

/** Repeatable, 0-1. */
function createRandom(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

interface Run {
  tickMs?: number;
  /** States arrive up to this much later than they should. */
  lateness?: number;
  seconds?: number;
}

/** What the clock shows in each frame while states keep arriving. */
function play({ tickMs = 50, lateness = 0, seconds = 20 }: Run, clock = new SnapshotClock()) {
  const random = createRandom(7);
  const states: { tick: number; at: number }[] = [];
  for (let tick = 1; tick * tickMs < seconds * 1000; tick++) {
    const at = Math.max(tick * tickMs + random() * lateness, states.at(-1)?.at ?? 0);
    states.push({ tick, at });
  }
  const frames: { now: number; shown: number; latest: number }[] = [];
  let next = 0;
  for (let now = 0; now < seconds * 1000; now += FRAME_MS) {
    while (next < states.length && states[next].at <= now) {
      clock.arrive(states[next].tick, states[next].at);
      next++;
    }
    frames.push({ now, shown: clock.advance(now), latest: next });
  }
  return frames;
}

/** Ticks per frame, without the time it takes to get to know the rhythm. */
const getSteps = (frames: { shown: number }[]): number[] =>
  frames
    .slice(240)
    .map(({ shown }, i, all) => (i === 0 ? NaN : shown - all[i - 1].shown))
    .slice(1);

describe('SnapshotClock', () => {
  it('runs evenly, however unevenly the states arrive', () => {
    const steps = getSteps(play({ lateness: 25 }));
    const usual = FRAME_MS / 50;
    for (const step of steps) {
      expect(step).toBeGreaterThan(usual * 0.85);
      expect(step).toBeLessThan(usual * 1.15);
    }
  });

  it('stays close behind the simulation', () => {
    for (const { shown, latest } of play({ lateness: 25 }).slice(240)) {
      expect(shown).toBeLessThanOrEqual(latest);
      expect(latest - shown).toBeLessThan(2.5);
    }
  });

  it('follows a simulation that is slower or faster than usual', () => {
    for (const tickMs of [25, 80]) {
      const steps = getSteps(play({ tickMs, lateness: 10 }));
      const mean = steps.reduce((sum, step) => sum + step, 0) / steps.length;
      expect(mean / (FRAME_MS / tickMs)).toBeCloseTo(1, 1);
      expect(Math.min(...steps)).toBeGreaterThan(0);
    }
  });

  it('stops with the simulation and goes on from there', () => {
    const clock = new SnapshotClock();
    play({ seconds: 5 }, clock);
    for (let now = 5000; now < 9000; now += FRAME_MS) clock.advance(now);
    const paused = clock.advance(9000);
    expect(paused).toBe(99);
    clock.arrive(100, 9040);
    expect(clock.advance(9050)).toBeGreaterThanOrEqual(paused);
    clock.arrive(101, 9090);
    clock.arrive(102, 9140);
    expect(clock.advance(9150)).toBeLessThanOrEqual(102);
  });

  it('starts again with a new match', () => {
    const clock = new SnapshotClock();
    play({ seconds: 5 }, clock);
    clock.arrive(1, 5100);
    expect(clock.advance(5110)).toBeLessThanOrEqual(1);
  });
});
