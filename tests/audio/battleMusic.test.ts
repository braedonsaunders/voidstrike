import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BattleMusic } from '@/audio/BattleMusic';
import { MusicPlayer } from '@/audio/MusicPlayer';

const FOCUS = { x: 50, y: 50 };
const NEAR = { x: 60, y: 50 };
const FAR = { x: 200, y: 50 };
const STEP = 0.3;

let music: BattleMusic;
let playing: string[];
beforeEach(() => {
  playing = [];
  vi.spyOn(MusicPlayer, 'changeTo').mockImplementation((category) => {
    playing.push(category);
  });
  music = new BattleMusic();
});

/** A while with so many shots a second. */
function pass(seconds: number, shots: number, at = NEAR, isInPerson = false, race = 'swarm'): void {
  let due = 0;
  for (let time = 0; time < seconds; time += STEP) {
    for (due += shots * STEP; due >= 1; due--) music.noteShot(at, FOCUS);
    music.update(STEP, isInPerson, race);
  }
}

describe('music that follows the battle', () => {
  it('stays calm for a skirmish and for fights far away', () => {
    pass(20, 2);
    pass(20, 30, FAR);
    expect(playing).toEqual(['swarm_calm']);
  });

  it('beats the drums in a battle, and calms down some time after it', () => {
    pass(10, 0);
    pass(4, 12);
    expect(playing.at(-1)).toBe('swarm_battle');
    // Every fight has a moment in which nobody shoots
    pass(5, 0);
    pass(12, 12);
    expect(playing.at(-1)).toBe('swarm_battle');
    pass(30, 0);
    expect(playing).toEqual(['swarm_calm', 'swarm_battle', 'swarm_calm']);
  });

  it('takes less for somebody who is in the middle of it', () => {
    pass(8, 2, NEAR, true);
    expect(playing.at(-1)).toBe('swarm_battle');
  });

  it('starts at once with a strike from above', () => {
    pass(3, 0);
    music.noteBlast();
    music.noteBlast();
    pass(0.3, 0);
    expect(playing.at(-1)).toBe('swarm_battle');
  });

  it('changes with whom somebody steers', () => {
    pass(2, 0);
    pass(2, 0, NEAR, true, 'synthesis');
    expect(playing).toEqual(['swarm_calm', 'synthesis_calm']);
  });
});
