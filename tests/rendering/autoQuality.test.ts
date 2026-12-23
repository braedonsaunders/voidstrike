import { describe, expect, it } from 'vitest';
import { AutoQuality } from '@/rendering/AutoQuality';
import type { GraphicsPresetName } from '@/data/graphicsSettings';

function run(quality: AutoQuality, fps: number, seconds: number, preset: GraphicsPresetName) {
  const changes: GraphicsPresetName[] = [];
  let current = preset;
  for (let i = 0; i < seconds; i++) {
    const next = quality.measure(fps, current);
    if (next) {
      changes.push(next);
      current = next;
    }
  }
  return changes;
}

describe('AutoQuality', () => {
  it('leaves a fast machine alone', () => {
    expect(run(new AutoQuality('high'), 60, 60, 'high')).toEqual([]);
  });

  it('steps down until nothing lower is left', () => {
    expect(run(new AutoQuality('high'), 12, 60, 'high')).toEqual(['medium', 'low']);
  });

  it('keeps medium as long as it can be played', () => {
    expect(run(new AutoQuality('high'), 40, 120, 'high')).toEqual(['medium']);
  });

  it('forgives a machine that was busy for a moment', () => {
    const quality = new AutoQuality('high');
    run(quality, 60, 20, 'high');
    expect(run(quality, 20, 8, 'high')).toEqual([]);
    expect(run(quality, 60, 30, 'high')).toEqual([]);
  });

  it('ignores the slow first seconds', () => {
    const quality = new AutoQuality('high');
    expect(run(quality, 5, 6, 'high')).toEqual([]);
    expect(run(quality, 60, 30, 'high')).toEqual([]);
  });

  it('never overrides what the player chose', () => {
    expect(run(new AutoQuality('high'), 10, 60, 'ultra')).toEqual([]);
  });
});
