import { describe, expect, it } from 'vitest';
import type { GraphicsPresetName } from '@/data/graphicsSettings';
import { AutoQuality, type Workload } from '@/rendering/AutoQuality';

const EASY: Workload = { fps: 60, gpu: 0.4, isFrugal: false };

/** Every preset it switches to. The load can depend on what is drawn. */
function run(
  quality: AutoQuality,
  load: Workload | ((preset: GraphicsPresetName) => Workload),
  seconds: number,
  preset: GraphicsPresetName
): GraphicsPresetName[] {
  const changes: GraphicsPresetName[] = [];
  let current = preset;
  for (let i = 0; i < seconds; i++) {
    const next = quality.measure(typeof load === 'function' ? load(current) : load, current);
    if (!next) continue;
    changes.push(next);
    current = next;
  }
  return changes;
}

describe('AutoQuality', () => {
  it('leaves a machine alone that has some reserves', () => {
    expect(run(new AutoQuality('high'), EASY, 120, 'high')).toEqual([]);
  });

  it('gives a chip a rest that is always busy, although the game runs well', () => {
    const load = { ...EASY, gpu: 0.95 };
    expect(run(new AutoQuality('high'), load, 14, 'high')).toEqual(['medium']);
  });

  it('is more careful with laptops', () => {
    const load = { ...EASY, gpu: 0.65 };
    expect(run(new AutoQuality('medium'), load, 60, 'medium')).toEqual([]);
    const onBattery = { ...load, isFrugal: true };
    expect(run(new AutoQuality('medium'), onBattery, 60, 'medium')).toEqual(['low']);
  });

  it('gets a slide show over with in seconds', () => {
    const load = { fps: 5, gpu: 1, isFrugal: true };
    expect(run(new AutoQuality('high'), load, 13, 'high')).toEqual(['medium', 'low']);
  });

  it('asks for fewer frames when nothing lower is left, and for more when there is room', () => {
    const tired = new AutoQuality('low');
    run(tired, { fps: 40, gpu: 0.9, isFrugal: true }, 20, 'low');
    expect(tired.getStamina()).toBe('tired');
    const strong = new AutoQuality('high');
    expect(run(strong, { ...EASY, gpu: 0.1 }, 40, 'high')).toEqual([]);
    expect(strong.getStamina()).toBe('strong');
  });

  it('tries a better picture once, and does not go back and forth', () => {
    const load = (preset: GraphicsPresetName): Workload => ({
      ...EASY,
      gpu: preset === 'low' ? 0.1 : 0.9,
    });
    expect(run(new AutoQuality('low'), load, 600, 'low')).toEqual(['medium', 'low']);
  });

  it('goes by the speed where nobody knows the load', () => {
    const load = { fps: 35, gpu: null, isFrugal: false };
    expect(run(new AutoQuality('high'), load, 120, 'high')).toEqual(['medium', 'low']);
    expect(run(new AutoQuality('high'), { ...load, fps: 60 }, 120, 'high')).toEqual([]);
  });

  it('forgives a machine that was busy for a moment', () => {
    const quality = new AutoQuality('high');
    run(quality, EASY, 20, 'high');
    expect(run(quality, { ...EASY, gpu: 1, fps: 40 }, 4, 'high')).toEqual([]);
    expect(run(quality, EASY, 15, 'high')).toEqual([]);
  });

  it('never overrides what the player chose', () => {
    expect(run(new AutoQuality('high'), { ...EASY, fps: 10, gpu: 1 }, 60, 'ultra')).toEqual([]);
  });
});
