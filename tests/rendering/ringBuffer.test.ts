import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { RingBuffer } from '@/rendering/effects/RingBuffer';

const FLOATS = 4;

function create(capacity: number) {
  const ring = new RingBuffer(new THREE.PlaneGeometry(), capacity, 1);
  const { buffer } = ring as unknown as { buffer: THREE.InstancedInterleavedBuffer };
  const add = (count: number): void => {
    for (let i = 0; i < count; i++) ring.add([1, 2, 3, 4]);
    ring.update(0.1);
  };
  /** What the renderer would send: instances, as [first, count]. */
  const send = (): number[][] => {
    const ranges = buffer.updateRanges.map(({ start, count }) => [start / FLOATS, count / FLOATS]);
    buffer.clearUpdateRanges();
    return ranges;
  };
  return { buffer, add, send };
}

describe('RingBuffer', () => {
  it('sends only what is new', () => {
    const { add, send } = create(10);
    add(3);
    expect(send()).toEqual([[0, 3]]);
    add(2);
    expect(send()).toEqual([[3, 2]]);
  });

  it('sends nothing when nothing is new', () => {
    const { buffer, add } = create(10);
    add(3);
    const { version } = buffer;
    add(0);
    expect(buffer.version).toBe(version);
    // The renderer sends all of these in full every frame
    expect(buffer.usage).not.toBe(THREE.DynamicDrawUsage);
  });

  it('starts again at the front without sending everything in between', () => {
    const { add, send } = create(10);
    add(8);
    send();
    add(4);
    expect(send()).toEqual([
      [0, 2],
      [8, 2],
    ]);
  });

  it('remembers what a frame that was not drawn has missed', () => {
    const { add, send } = create(10);
    add(2);
    add(3);
    expect(send()).toEqual([
      [0, 2],
      [2, 3],
    ]);
  });

  it('sends everything at most once', () => {
    const { add, send } = create(4);
    add(9);
    expect(send()).toEqual([
      [0, 1],
      [1, 3],
    ]);
  });
});
