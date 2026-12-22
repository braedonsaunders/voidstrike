import { describe, expect, it } from 'vitest';
import { ClipPlayer, type BakedAnimation } from '@/rendering/models/BakedAnimation';

const animation = {
  clips: new Map([
    ['idle', { start: 0, length: 24, seconds: 1 }],
    ['walk', { start: 25, length: 12, seconds: 0.5 }],
  ]),
} as unknown as BakedAnimation;

function read(player: ClipPlayer): { row: number; oldRow: number; oldShare: number } {
  const values = new Float32Array(4);
  player.write(values, 0);
  return { row: values[0], oldRow: values[1], oldShare: values[2] };
}

describe('ClipPlayer', () => {
  it('plays the first clip that exists', () => {
    const player = new ClipPlayer(animation);
    player.play(['dance', 'walk', 'idle']);
    expect(player.current).toBe('walk');
    expect(read(player).row).toBe(25);
  });

  it('starts over at the end without reading beyond it', () => {
    const player = new ClipPlayer(animation);
    player.play(['idle']);
    player.update(0.5, 1, 0.2);
    expect(read(player).row).toBeCloseTo(12);
    player.update(0.49999, 1, 0.2);
    expect(read(player).row).toBeLessThan(24);
    player.update(0.25, 1, 0.2);
    expect(read(player).row).toBeCloseTo(6, 1);
  });

  it('fades from one clip to the next', () => {
    const player = new ClipPlayer(animation);
    player.play(['idle']);
    player.update(0.5, 1, 0.2);
    player.play(['walk']);
    expect(read(player)).toMatchObject({ row: 25, oldRow: 12, oldShare: 1 });
    player.update(0.1, 1, 0.2);
    expect(read(player).oldShare).toBeCloseTo(0.5);
    player.update(0.1, 1, 0.2);
    expect(read(player).oldShare).toBeCloseTo(0);
  });

  it('keeps going when it is told to play what already plays', () => {
    const player = new ClipPlayer(animation);
    player.play(['walk']);
    player.update(0.25, 1, 0.2);
    player.play(['walk']);
    expect(read(player).row).toBeCloseTo(31);
    player.play(['walk'], true);
    expect(read(player).row).toBe(25);
  });
});
