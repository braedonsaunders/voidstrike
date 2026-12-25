import { describe, expect, it } from 'vitest';
import { getLean, type Seat } from '@/pilot/seat';

/** A hull that reaches three meters ahead, half a meter below the eyes. */
const seat = (isAimed: boolean): Seat => ({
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
    isAimed,
  },
});

describe('getLean', () => {
  it('stays put when looking ahead or up, and without a hull', () => {
    expect(getLean(seat(true), 0, 0)).toBe(0);
    expect(getLean(seat(true), 0.6, 0)).toBe(0);
    expect(getLean({ ...seat(true), outline: null }, -1, 0)).toBe(0);
  });

  it('never makes the view jump, least of all at the horizon', () => {
    for (const isAimed of [true, false]) {
      let last = 0;
      for (let pitch = 0.1; pitch > -1.35; pitch -= 0.005) {
        const lean = getLean(seat(isAimed), pitch, 0.3);
        expect(Math.abs(lean - last)).toBeLessThan(0.08);
        last = lean;
      }
    }
  });

  it('gets the hull out of the crosshairs when looking down', () => {
    for (const pitch of [-0.4, -0.8, -1.2]) {
      const lean = getLean(seat(true), pitch, 0);
      // The line of sight has to pass in front of the tip of the hull
      expect(lean + 0.5 / Math.tan(-pitch)).toBeGreaterThan(3);
    }
  });

  it('grows with the model', () => {
    const small = getLean(seat(true), -0.8, 0);
    expect(getLean({ ...seat(true), scale: 2 }, -0.8, 0)).toBeCloseTo(small * 2);
  });
});
