import { afterEach, describe, expect, it } from 'vitest';
import { getTiltShift, pilotBody } from '@/store/pilotStore';

describe('getTiltShift', () => {
  afterEach(() => Object.assign(pilotBody, { isTilting: false, pitch: 0 }));

  it('keeps the eyes in place, however far the aircraft points down', () => {
    // Otherwise the crosshairs swing away from the target while aiming at it
    for (const pitch of [-1.3, -0.6, 0, 0.8]) {
      Object.assign(pilotBody, { isTilting: true, pitch, pivotAhead: -1.5, pivotUp: 6 });
      const { ahead, up } = getTiltShift();
      const [cos, sin] = [Math.cos(pitch), Math.sin(pitch)];
      expect(-1.5 * cos - 6 * sin + ahead).toBeCloseTo(-1.5);
      expect(-1.5 * sin + 6 * cos + up).toBeCloseTo(6);
    }
  });

  it('leaves everybody else alone', () => {
    Object.assign(pilotBody, { isTilting: false, pitch: -1, pivotUp: 6 });
    expect(getTiltShift()).toEqual({ ahead: 0, up: 0 });
  });
});
