import { describe, expect, it } from 'vitest';
import { AdaptiveResolution } from '@/rendering/AdaptiveResolution';

function run(frameMs: number, frames: number, resolution = new AdaptiveResolution()): number[] {
  const changes: number[] = [];
  for (let i = 0; i < frames; i++) {
    const change = resolution.measure(frameMs);
    if (change !== null) changes.push(change);
  }
  return changes;
}

describe('AdaptiveResolution', () => {
  it('leaves fast machines alone', () => {
    expect(run(1000 / 60, 2000)).toEqual([]);
  });

  it('draws less and less until it is fast enough, but never nothing', () => {
    const changes = run(40, 2000);
    expect(changes.length).toBeGreaterThan(1);
    expect([...changes].sort((a, b) => b - a)).toEqual(changes);
    expect(changes.at(-1)).toBeGreaterThan(0.5);
  });

  it('does not mind single hiccups', () => {
    const resolution = new AdaptiveResolution();
    for (let i = 0; i < 20; i++) {
      expect(run(1000 / 60, 60, resolution)).toEqual([]);
      expect(run(100, 1, resolution)).toEqual([]);
    }
  });

  it('ignores the time spent in another tab', () => {
    expect(run(5000, 500)).toEqual([]);
  });
});
