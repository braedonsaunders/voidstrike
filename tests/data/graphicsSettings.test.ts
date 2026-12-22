import { describe, expect, it } from 'vitest';
import {
  applyPreset,
  DEFAULT_PRESET,
  findPreset,
  GRAPHICS_PRESETS,
  type GraphicsPresetName,
} from '@/data/graphicsSettings';

const NAMES = Object.keys(GRAPHICS_PRESETS) as GraphicsPresetName[];

describe('graphics settings', () => {
  it.each(NAMES)('recognizes the %s preset', (name) => {
    expect(findPreset(GRAPHICS_PRESETS[name])).toBe(name);
  });

  it('has no preset once something was changed', () => {
    expect(findPreset({ ...GRAPHICS_PRESETS[DEFAULT_PRESET], particles: 0.123 })).toBeNull();
  });

  it('keeps what depends on taste when the preset changes', () => {
    const mine = { ...GRAPHICS_PRESETS.low, exposure: 1.4, maxFPS: 60 };
    const changed = applyPreset(mine, 'ultra');
    expect(changed).toMatchObject({ exposure: 1.4, maxFPS: 60, shadows: 'ultra' });
    expect(findPreset(changed)).toBe('ultra');
  });

  it('asks for more from one preset to the next', () => {
    for (const [index, name] of NAMES.entries()) {
      if (index === 0) continue;
      const less = GRAPHICS_PRESETS[NAMES[index - 1]];
      const more = GRAPHICS_PRESETS[name];
      expect(more.renderScale).toBeGreaterThanOrEqual(less.renderScale);
      expect(more.detailDistance).toBeGreaterThan(less.detailDistance);
      expect(more.dynamicLights).toBeGreaterThan(less.dynamicLights);
    }
  });
});
