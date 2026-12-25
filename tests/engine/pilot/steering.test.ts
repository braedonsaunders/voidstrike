import { describe, expect, it } from 'vitest';
import { getSteering } from '@/data/piloting';
import { dash } from '@/engine/pilot/skill';
import { getWay, steer, type Course, type Motion } from '@/engine/pilot/steering';

const REST: Course = {
  moveX: 0,
  moveY: 0,
  throttle: 0,
  rudder: 0,
  isBraking: false,
  facing: 0,
};
const TANK = getSteering('devastator', false, 4, 800);
const BUGGY = getSteering('scorcher', false, 7, 800);
const SHIP = getSteering('leviathan', false, 3, 200);

const start = (): Motion => ({ velocityX: 0, velocityY: 0, rotation: 0, spin: 0 });
const pace = ({ velocityX, velocityY }: Motion): number => Math.hypot(velocityX, velocityY);

function drive(
  motion: Motion,
  spec: typeof TANK,
  course: Partial<Course>,
  seconds: number,
  step = 0.05
): { x: number; y: number } {
  const at = { x: 0, y: 0 };
  for (let i = 0; i < Math.round(seconds / step); i++) {
    steer(motion, { ...REST, ...course }, spec, step);
    at.x += motion.velocityX * step;
    at.y += motion.velocityY * step;
  }
  return at;
}

describe('driving', () => {
  it('gets to full speed, brakes harder than it rolls out, and backs up more slowly', () => {
    const motion = start();
    drive(motion, BUGGY, { throttle: 1 }, 4);
    expect(motion.velocityX).toBeCloseTo(BUGGY.speed, 1);
    const [rolling, braking] = [{ ...motion }, { ...motion }];
    drive(rolling, BUGGY, {}, 0.4);
    drive(braking, BUGGY, { throttle: -1 }, 0.4);
    expect(pace(rolling)).toBeGreaterThan(BUGGY.speed * 0.6);
    expect(pace(braking)).toBeLessThan(BUGGY.speed * 0.4);
    drive(braking, BUGGY, { throttle: -1 }, 3);
    expect(braking.velocityX).toBeCloseTo(-BUGGY.speed * 0.5, 0);
  });

  it('turns right with the rudder to the right, seen from above', () => {
    const motion = start();
    const at = drive(motion, TANK, { throttle: 1, rudder: 1 }, 0.8);
    expect(at.x).toBeGreaterThan(0);
    expect(at.y).toBeGreaterThan(0);
  });

  it('turns tanks on the spot, but not buggies', () => {
    const [tank, buggy] = [start(), start()];
    drive(tank, TANK, { rudder: 1 }, 1);
    drive(buggy, BUGGY, { rudder: 1 }, 1);
    expect(Math.abs(tank.rotation)).toBeGreaterThan(0.8);
    expect(Math.abs(buggy.rotation)).toBeLessThan(0.01);
  });

  it('goes the other way around with wheels in reverse', () => {
    const [ahead, back] = [start(), start()];
    drive(ahead, BUGGY, { throttle: 1, rudder: 1 }, 0.8);
    drive(back, BUGGY, { throttle: -1, rudder: 1 }, 0.8);
    expect(Math.sign(back.rotation)).toBe(-Math.sign(ahead.rotation));
  });

  it('slides with the handbrake, and hardly without it', () => {
    const [gripping, sliding] = [start(), start()];
    for (const motion of [gripping, sliding]) drive(motion, BUGGY, { throttle: 1 }, 3);
    drive(gripping, BUGGY, { throttle: 1, rudder: 1 }, 0.6);
    drive(sliding, BUGGY, { throttle: 1, rudder: 1, isBraking: true }, 0.6);
    const [grip, slide] = [gripping, sliding].map((motion) => Math.abs(getWay(motion).aside));
    expect(slide).toBeGreaterThan(grip * 1.4);
    // Out of the corner with most of the speed, or nobody would do it
    drive(sliding, BUGGY, { throttle: 1 }, 0.5);
    expect(pace(sliding)).toBeGreaterThan(BUGGY.speed * 0.7);
    expect(Math.abs(getWay(sliding).aside)).toBeLessThan(slide * 0.3);
  });

  it('lets large ships swing out wide', () => {
    const [ship, tank] = [start(), start()];
    for (const [motion, spec] of [[ship, SHIP] as const, [tank, TANK] as const]) {
      drive(motion, spec, { throttle: 1 }, 5);
      drive(motion, spec, { throttle: 1, rudder: 1 }, 1.5);
    }
    const slip = (motion: Motion): number => Math.abs(getWay(motion).aside) / pace(motion);
    expect(slip(ship)).toBeGreaterThan(slip(tank) * 1.5);
  });

  it('can steer through a boost, which gets it above its usual speed', () => {
    const motion = start();
    drive(motion, BUGGY, { throttle: 1 }, 3);
    const { velocityX: x, velocityY: y } = { ...motion };
    for (let i = 0; i < 15; i++) {
      steer(motion, { ...REST, throttle: 1, rudder: 1 }, BUGGY, 0.05);
      dash(motion, 'drive', BUGGY.speed, x, y, 0.05);
    }
    expect(pace(motion)).toBeGreaterThan(BUGGY.speed * 1.4);
    expect(motion.velocityY).toBeGreaterThan(2);
  });

  it('is the same for screens as for the simulation', () => {
    const [simulated, shown] = [start(), start()];
    const course = { throttle: 1, rudder: 0.6 };
    const there = drive(simulated, BUGGY, course, 2);
    const here = drive(shown, BUGGY, course, 2, 1 / 60);
    expect(shown.rotation).toBeCloseTo(simulated.rotation, 2);
    expect(Math.hypot(here.x - there.x, here.y - there.y)).toBeLessThan(0.45);
  });
});
