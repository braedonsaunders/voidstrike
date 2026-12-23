import { describe, expect, it } from 'vitest';
import { AdaptiveResolution } from '@/rendering/AdaptiveResolution';

const FAST = 1000 / 60;

/** Lets time pass at a speed and returns every share that was asked for. */
function run(resolution: AdaptiveResolution, frameMs: number, seconds: number): number[] {
  const changes: number[] = [];
  for (let time = 0; time < seconds * 1000; time += frameMs) {
    const change = resolution.measure(frameMs);
    if (change !== null) changes.push(change);
  }
  return changes;
}

describe('AdaptiveResolution', () => {
  it('leaves fast machines alone', () => {
    expect(run(new AdaptiveResolution(), FAST, 120)).toEqual([]);
  });

  it('does not judge by how a match starts', () => {
    const resolution = new AdaptiveResolution();
    expect(run(resolution, 60, 11)).toEqual([]);
    expect(run(resolution, FAST, 60)).toEqual([]);
  });

  it('draws less and less until it is fast enough, but not much less than half', () => {
    const changes = run(new AdaptiveResolution(), 40, 60);
    expect(changes.length).toBeGreaterThan(1);
    expect([...changes].sort((a, b) => b - a)).toEqual(changes);
    expect(changes.at(-1)).toBeGreaterThan(0.5);
  });

  it('does not mind hiccups', () => {
    const resolution = new AdaptiveResolution();
    run(resolution, FAST, 20);
    for (let i = 0; i < 40; i++) {
      expect(run(resolution, FAST, 1)).toEqual([]);
      expect(run(resolution, 120, 0.3)).toEqual([]);
    }
  });

  it('forgives a rough moment', () => {
    const resolution = new AdaptiveResolution();
    run(resolution, FAST, 20);
    run(resolution, 40, 5);
    expect(run(resolution, FAST, 120).at(-1)).toBe(1);
  });

  it('tries ever less often what has turned out to be too much', () => {
    const resolution = new AdaptiveResolution();
    run(resolution, FAST, 20);
    const attempts: number[] = [];
    let share = run(resolution, 40, 6).at(-1) ?? 1;
    // Only the full resolution is too much for this machine
    for (let second = 0; second < 600; second++) {
      const next = run(resolution, share === 1 ? 30 : FAST, 1).at(-1);
      if (next === 1) attempts.push(second);
      share = next ?? share;
    }
    expect(attempts.length).toBeGreaterThan(2);
    expect(attempts.length).toBeLessThan(8);
    expect(attempts[2] - attempts[1]).toBeGreaterThan(attempts[1] - attempts[0]);
  });

  it('ignores the time spent in another tab', () => {
    expect(run(new AdaptiveResolution(), 5000, 5000)).toEqual([]);
  });
});
