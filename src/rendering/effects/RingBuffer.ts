import * as THREE from 'three/webgpu';
import { interleavedAttribute } from './interleaved';
import { uniform } from 'three/tsl';

const FLOATS_PER_SLOT = 4;

/**
 * RingBuffer - Instances that live for a while and need no further attention.
 *
 * Each instance is written once, with the time it appeared, and shaders work out
 * everything else from its age. When the buffer is full the oldest ones go first.
 */
export class RingBuffer {
  public readonly geometry = new THREE.InstancedBufferGeometry();
  public readonly uTime = uniform(0);
  /** The values of an instance, as groups of four. */
  public readonly slots: THREE.Node<'vec4'>[];

  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private readonly stride: number;
  private next = 0;
  /** Instances added since the last update, which are the ones right before `next`. */
  private added = 0;

  constructor(
    shape: THREE.BufferGeometry,
    private readonly capacity: number,
    slotCount: number
  ) {
    this.stride = slotCount * FLOATS_PER_SLOT;
    this.buffer = new THREE.InstancedInterleavedBuffer(
      // An age of minus infinity would not survive the trip, so everything starts out long over
      new Float32Array(capacity * this.stride).fill(-1e6),
      this.stride
    );
    this.geometry.index = shape.index;
    for (const [name, attribute] of Object.entries(shape.attributes)) {
      this.geometry.setAttribute(name, attribute);
    }
    this.slots = Array.from({ length: slotCount }, (_, slot) =>
      interleavedAttribute(this.buffer, slot * FLOATS_PER_SLOT)
    );
    this.geometry.instanceCount = 0;
  }

  public get time(): number {
    return this.uTime.value;
  }

  public add(values: readonly number[]): void {
    (this.buffer.array as Float32Array).set(values, this.next * this.stride);
    this.added = Math.min(this.added + 1, this.capacity);
    this.geometry.instanceCount = Math.max(this.geometry.instanceCount, this.next + 1);
    this.next = (this.next + 1) % this.capacity;
  }

  /** Call once per frame, after everything new has been added. */
  public update(deltaSeconds: number): void {
    this.uTime.value += deltaSeconds;
    if (this.added === 0) return;
    // The newest may have started again at the front, behind them the others at the end
    const inFront = Math.min(this.added, this.next);
    this.markChanged(this.next - inFront, inFront);
    this.markChanged(this.capacity - this.added + inFront, this.added - inFront);
    this.buffer.needsUpdate = true;
    this.added = 0;
  }

  /** The renderer forgets these once it has sent them, which may take several frames. */
  private markChanged(first: number, count: number): void {
    if (count > 0) this.buffer.addUpdateRange(first * this.stride, count * this.stride);
  }

  public dispose(): void {
    this.geometry.dispose();
  }
}
