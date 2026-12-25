import { describe, expect, it } from 'vitest';
import { suggestPreset } from '@/rendering/chooseGraphics';

const describeGpu = (
  vendor: string,
  architecture: string,
  isIntegrated: boolean,
  isSoftware = false
): Parameters<typeof suggestPreset>[0] => ({
  name: `${vendor} ${architecture}`,
  vendor,
  architecture,
  isIntegrated,
  isSoftware,
});

describe('the graphics that a computer starts with', () => {
  it('go easy on office laptops', () => {
    expect(suggestPreset(describeGpu('intel', 'gen-9', true))).toBe('low');
    expect(suggestPreset(describeGpu('intel', 'gen-12lp', true))).toBe('medium');
    expect(suggestPreset(describeGpu('google', 'swiftshader', false, true))).toBe('low');
  });

  it('look good where there is something to draw them with', () => {
    expect(suggestPreset(describeGpu('nvidia', 'lovelace', false))).toBe('high');
    expect(suggestPreset(describeGpu('apple', 'metal-3', true))).toBe('high');
  });
});
