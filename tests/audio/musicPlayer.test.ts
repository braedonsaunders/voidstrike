import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioConfig } from '@/audio/audioConfig';
import type { MusicPlayer as Player } from '@/audio/MusicPlayer';

/** A browser that keeps pages silent until the player clicks. */
let isAllowed: boolean;
let audios: FakeAudio[];

class FakeAudio extends EventTarget {
  public volume = 1;
  public loop = false;
  public currentTime = 0;
  public duration = 150;
  public isPlaying = false;

  constructor(public src: string) {
    super();
    audios.push(this);
  }

  public play(): Promise<void> {
    if (!isAllowed) {
      return Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
    }
    this.isPlaying = true;
    return Promise.resolve();
  }

  public pause(): void {
    this.isPlaying = false;
  }
}

class FakeElement extends EventTarget {
  constructor(private readonly isMusicButton: boolean) {
    super();
  }
  public closest(): FakeElement | null {
    return this.isMusicButton ? this : null;
  }
}

let player: typeof Player;
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));
const audible = (): number =>
  audios.filter(({ isPlaying, volume }) => isPlaying && volume > 0).length;

async function gesture(type: string, isMusicButton = false): Promise<void> {
  const event = new Event(type);
  Object.defineProperty(event, 'target', { value: new FakeElement(isMusicButton) });
  window.dispatchEvent(event);
  await settle();
}

beforeEach(async () => {
  isAllowed = false;
  audios = [];
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('Audio', FakeAudio);
  vi.stubGlobal('Element', FakeElement);
  vi.spyOn(audioConfig, 'load').mockResolvedValue(undefined);
  vi.spyOn(audioConfig, 'getMusic').mockReturnValue({
    defaults: { volume: 0.25, crossfadeDuration: 10, maxConsecutiveFailures: 3 },
  } as ReturnType<typeof audioConfig.getMusic>);
  vi.spyOn(audioConfig, 'getMusicCategory').mockReturnValue({
    loop: true,
    shuffle: false,
  } as ReturnType<typeof audioConfig.getMusicCategory>);
  vi.resetModules();
  vi.doMock('@/audio/audioConfig', () => ({ audioConfig }));
  player = (await import('@/audio/MusicPlayer')).MusicPlayer;
  await player.play('menu');
  await settle();
});

afterEach(() => {
  vi.doUnmock('@/audio/audioConfig');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('music that the browser blocks', () => {
  it('starts with the first click anywhere', async () => {
    expect(player.isBlocked()).toBe(true);
    expect(audible()).toBe(0);

    isAllowed = true;
    await gesture('pointerdown');
    await gesture('pointerup');
    await gesture('click');
    expect(player.isBlocked()).toBe(false);
    expect(audible()).toBe(1);
  });

  it('keeps trying when a gesture does not count', async () => {
    await gesture('keydown');
    expect(player.isBlocked()).toBe(true);
    isAllowed = true;
    await gesture('keydown');
    expect(audible()).toBe(1);
  });

  it('leaves the music button to decide what its click means', async () => {
    isAllowed = true;
    await gesture('pointerdown', true);
    expect(player.isBlocked()).toBe(true);
    player.unblock();
    await settle();
    expect(audible()).toBe(1);
  });

  it('tells the button when that changes', async () => {
    const listener = vi.fn();
    const stop = player.subscribe(listener);
    isAllowed = true;
    await gesture('click');
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
  });

  it('stays silent if music was switched off in the meantime', async () => {
    player.pause();
    isAllowed = true;
    await gesture('click');
    expect(audible()).toBe(0);
    player.startOrResume();
    await settle();
    expect(audible()).toBe(1);
  });
});

describe('music that changes with what happens', () => {
  const WAIT_MS = 260;
  const fade = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, WAIT_MS));
  const current = (): FakeAudio => audios.filter(({ isPlaying }) => isPlaying).at(-1)!;

  beforeEach(async () => {
    isAllowed = true;
    await gesture('click');
    await player.play('swarm_calm');
    await fade();
  });

  it('fades over to the battle, and goes on where it was afterwards', async () => {
    const calm = current();
    calm.currentTime = 61;
    const { src } = calm;
    player.changeTo('swarm_battle');
    await fade();
    expect(current().src).toContain('/swarm/battle/');
    expect(audible()).toBe(1);
    player.changeTo('swarm_calm');
    await fade();
    expect(current()).toMatchObject({ src, currentTime: 61 });
  });

  it('can change its mind in the middle of a fade', async () => {
    player.changeTo('swarm_battle');
    player.changeTo('dominion_battle');
    player.changeTo('dominion_calm');
    await fade();
    expect(current().src).toContain('/dominion/calm/');
    expect(audible()).toBe(1);
  });

  it('stays silent when music is off, and starts with the right kind', async () => {
    player.pause();
    player.changeTo('swarm_battle');
    await fade();
    expect(audible()).toBe(0);
    player.startOrResume();
    await fade();
    expect(current().src).toContain('/swarm/battle/');
  });
});
