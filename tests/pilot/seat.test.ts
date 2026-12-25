import { describe, expect, it } from 'vitest';
import { getLean, type Seat } from '@/pilot/seat';

/** A hull that reaches three meters ahead, half a meter below the eyes. */
const SEAT: Seat = {
  pivot: 0,
  ahead: 0,
  height: 2,
  scale: 1,
  outline: {
    points: [
      { ahead: 0.5, below: 0.5 },
      { ahead: 3, below: 0.5 },
    ],
    halfWidth: 0.4,
  },
};

describe('getLean', () => {
  it('stays put when looking ahead or up, and without a hull', () => {
    expect(getLean(SEAT, 0, 0)).toBe(0);
    expect(getLean(SEAT, 0.6, 0)).toBe(0);
    expect(getLean({ ...SEAT, outline: null }, -1, 0)).toBe(0);
  });

  it('never makes the view jump, least of all at the horizon', () => {
    let last = 0;
    for (let pitch = 0.1; pitch > -1.35; pitch -= 0.005) {
      const lean = getLean(SEAT, pitch, 0.3);
      expect(Math.abs(lean - last)).toBeLessThan(0.08);
      last = lean;
    }
  });

  it('gets the hull out of the crosshairs when looking down', () => {
    for (const pitch of [-0.4, -0.8, -1.2]) {
      const lean = getLean(SEAT, pitch, 0);
      // The line of sight has to pass in front of the tip of the hull
      expect(lean + 0.5 / Math.tan(-pitch)).toBeGreaterThan(3);
    }
  });

  it('grows with the model', () => {
    const small = getLean(SEAT, -0.8, 0);
    expect(getLean({ ...SEAT, scale: 2 }, -0.8, 0)).toBeCloseTo(small * 2);
  });
});
