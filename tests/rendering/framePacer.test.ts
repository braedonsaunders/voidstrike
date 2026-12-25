import { describe, expect, it } from 'vitest';
import { AUTOMATIC_FPS } from '@/data/graphicsSettings';
import { FramePacer, getFrameLimit } from '@/rendering/FramePacer';

/** Frames per second on a screen that is never quite on time. */
function play(refreshRate: number, limit: number, seconds = 20): number {
  const pacer = new FramePacer();
  let frames = 0;
  for (let i = 0; i < refreshRate * seconds; i++) {
    const late = ((i * 7919) % 13) / 10;
    if (pacer.isDue(1000 + (i * 1000) / refreshRate + late, limit)) frames++;
  }
  return frames / seconds;
}

describe('FramePacer', () => {
  it.each([
    [60, 60, 60],
    [59.94, 60, 59.94],
    [120, 60, 60],
    [144, 60, 60],
    [165, 120, 120],
    [60, 30, 30],
    [75, 60, 60],
    [60, 0, 60],
    [60, 144, 60],
  ])('a screen with %d Hz and a limit of %d shows %d', (refreshRate, limit, expected) => {
    expect(Math.abs(play(refreshRate, limit) - expected)).toBeLessThan(expected * 0.04);
  });

  it('does not catch up after a break', () => {
    const pacer = new FramePacer();
    pacer.isDue(0, 30);
    expect(pacer.isDue(5000, 30)).toBe(true);
    expect(pacer.isDue(5008, 30)).toBe(false);
  });
});

it('asks for as much as is good for the machine', () => {
  expect(getFrameLimit(AUTOMATIC_FPS, 'usual', true)).toBe(60);
  expect(getFrameLimit(AUTOMATIC_FPS, 'strong', true)).toBe(120);
  expect(getFrameLimit(AUTOMATIC_FPS, 'tired', true)).toBe(30);
  expect(getFrameLimit(0, 'usual', true)).toBe(0);
  expect(getFrameLimit(0, 'usual', false)).toBe(30);
  expect(getFrameLimit(120, 'usual', false)).toBe(30);
});
