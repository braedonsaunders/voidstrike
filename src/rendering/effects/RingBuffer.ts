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
  private firstChanged = Infinity;
  private lastChanged = -1;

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
    this.buffer.setUsage(THREE.DynamicDrawUsage);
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
    this.firstChanged = Math.min(this.firstChanged, this.next);
    this.lastChanged = Math.max(this.lastChanged, this.next);
    this.geometry.instanceCount = Math.max(this.geometry.instanceCount, this.next + 1);
    this.next = (this.next + 1) % this.capacity;
  }

  /** Call once per frame, after everything new has been added. */
  public update(deltaSeconds: number): void {
    this.uTime.value += deltaSeconds;
    if (this.lastChanged < 0) return;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(
      this.firstChanged * this.stride,
      (this.lastChanged - this.firstChanged + 1) * this.stride
    );
    this.buffer.needsUpdate = true;
    this.firstChanged = Infinity;
    this.lastChanged = -1;
  }

  public dispose(): void {
    this.geometry.dispose();
  }
}
