import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioManager } from '@/audio/AudioManager';

/** Stands in for the browser's sound, and remembers what was asked of it. */
const { sources, FakeAudio } = vi.hoisted(() => {
  class FakeAudio {
    isPlaying = false;
    /** Where it was when the renderer of sound was last told. */
    heardAt: number[] | null = null;
    volume = 0;
    position = { x: 0, y: 0, z: 0, copy: (p: THREE.Vector3) => this.move(p) };
    onEnded(): void {
      this.isPlaying = false;
    }
    setBuffer = vi.fn();
    setLoop = vi.fn();
    setPlaybackRate = vi.fn();
    setRefDistance = vi.fn();
    setMaxDistance = vi.fn();
    setDistanceModel = vi.fn();
    setRolloffFactor = vi.fn();
    disconnect = vi.fn();
    private move({ x, y, z }: THREE.Vector3): void {
      Object.assign(this.position, { x, y, z });
    }
    setVolume(volume: number): void {
      this.volume = volume;
    }
    play(): void {
      if (this.isPlaying) throw new Error('is already playing');
      this.isPlaying = true;
      // Like Three.js: what is set later is never called
      this.finish = this.onEnded.bind(this);
    }
    /** It has been heard to its end. */
    finish = (): void => {};
    stop(): void {
      this.isPlaying = false;
      this.finish = () => {};
    }
    updateMatrixWorld(): void {
      // Three.js ignores sounds that are not playing
      if (this.isPlaying) this.heardAt = [this.position.x, this.position.y, this.position.z];
    }
  }
  return { sources: [] as InstanceType<typeof FakeAudio>[], FakeAudio };
});

vi.mock('three/webgpu', async (importOriginal) => ({
  ...(await importOriginal<typeof THREE>()),
  AudioListener: class {
    context = { state: 'running' };
    position = { copy: vi.fn() };
    quaternion = { copy: vi.fn() };
    setFilter = vi.fn();
    updateMatrixWorld = vi.fn();
  },
  PositionalAudio: class extends FakeAudio {
    constructor() {
      super();
      sources.push(this);
    }
  },
  Audio: FakeAudio,
  AudioLoader: class {
    loadAsync = () => Promise.resolve({ duration: 1 });
  },
}));

const playing = () => sources.filter(({ isPlaying }) => isPlaying);
const at = (x: number, z: number) => new THREE.Vector3(x, 0, z);

describe('AudioManager', () => {
  beforeEach(async () => {
    vi.stubGlobal('DynamicsCompressorNode', class {});
    vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
    vi.stubGlobal('fetch', (url: string) =>
      Promise.resolve({ ok: true, json: () => JSON.parse(readFileSync(`public${url}`, 'utf8')) })
    );
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    await AudioManager.initialize();
    await AudioManager.preload(['explosion_large', 'attack_cannon', 'building_down_dominion']);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(100, 40, 130);
    AudioManager.updateListener(camera, at(100, 100));
  });

  afterEach(() => {
    AudioManager.dispose();
    sources.length = 0;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('plays sounds where they happen', () => {
    AudioManager.playAt('attack_cannon', at(110, 95));
    expect(playing().map(({ heardAt }) => heardAt)).toEqual([[110, 0, 95]]);
  });

  it('plays what is close louder than what is far away, and nothing beyond earshot', () => {
    AudioManager.playAt('building_down_dominion', at(100, 100));
    AudioManager.playAt('building_down_dominion', at(200, 100));
    AudioManager.playAt('building_down_dominion', at(900, 100));
    const [close, far, ...others] = playing();
    expect(close.volume).toBeGreaterThan(far.volume);
    expect(others).toEqual([]);
  });

  it('does not turn a great battle into noise', () => {
    for (let i = 0; i < 300; i++) {
      AudioManager.playAt('building_down_dominion', at(60 + (i % 20) * 4, 60 + (i % 15) * 5));
    }
    // As many as sounds.config.json allows
    expect(playing()).toHaveLength(4);
  });

  it('never falls silent, however often something is heard', () => {
    const start = Date.now();
    let heard = 0;
    for (let i = 0; i < 400; i++) {
      vi.spyOn(Date, 'now').mockReturnValue(start + (i + 1) * 1000);
      AudioManager.playAt('attack_cannon', at(100, 100));
      heard += playing().length;
      for (const { finish } of playing()) finish();
    }
    expect(heard).toBe(400);
    expect(AudioManager.getStats().activeSounds).toBe(0);
  });
});
