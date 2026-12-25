import * as THREE from 'three/webgpu';
import { SHADOW_LAYER } from '../layers';
import { isPlaceholder, type ModelLevel } from './ModelLibrary';
import { INSTANCE_SLOTS } from './ModelMaterial';

const START_CAPACITY = 32;
const FLOATS_PER_SLOT = 4;
const STRIDE = INSTANCE_SLOTS.length * FLOATS_PER_SLOT;
/** Far above anything, so that nothing is cut off. */
const FULLY_BUILT = 1000;

/** Where an instance is and how it is posed: a matrix without its last row, and two clips. */
const PLACE_FLOATS = 16;
const POSE_OFFSET = 12;

export interface InstanceLook {
  color: THREE.Color;
  /** 0 leaves the model in its own colors. */
  teamAmount?: number;
  /** Everything above this height in the world is still missing. */
  builtUpTo?: number;
  /** A hologram, which starts at this height in the world. */
  ghostFrom?: number;
  /** Bars of steel instead of a hologram. */
  isScaffold?: boolean;
  /** 0-1. */
  damage?: number;
  /** Below 0 for a hit on its shield. */
  flash?: number;
  /** What it is doing. */
  player?: { write(target: Float32Array, offset: number): void };
  /** Of the entity, if it can move. */
  id?: number;
}

/** Where something is and where it was in the previous frame. */
interface Motion {
  now: Float32Array;
  before: Float32Array;
  frame: number;
}

function writeMatrix(target: Float32Array, { elements }: THREE.Matrix4): void {
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 4; column++) {
      target[row * 4 + column] = elements[column * 4 + row];
    }
  }
}

const _still: Motion = {
  now: new Float32Array(PLACE_FLOATS),
  before: new Float32Array(PLACE_FLOATS),
  frame: 0,
};

/**
 * ModelBatch - All visible instances of one model at one level of detail.
 *
 * It is filled again every frame: `begin`, `add` for every instance, `end`. The
 * order can change from frame to frame, so it remembers by entity where instances
 * were, which the temporal filter has to know.
 */
export class ModelBatch {
  private mesh!: THREE.Mesh<THREE.InstancedBufferGeometry>;
  private shadow!: THREE.Mesh<THREE.InstancedBufferGeometry>;
  private buffer!: THREE.InstancedInterleavedBuffer;
  private readonly motions = new Map<number, Motion>();
  private count = 0;
  private frame = 0;

  constructor(
    private readonly scene: THREE.Object3D,
    private readonly level: ModelLevel,
    private readonly renderOrder: number,
    private readonly castsShadow = true
  ) {
    this.allocate(START_CAPACITY);
  }

  private allocate(capacity: number): void {
    const isLarger = this.mesh !== undefined;
    const values = new Float32Array(capacity * STRIDE);
    if (isLarger) values.set(this.buffer.array);
    this.buffer = new THREE.InstancedInterleavedBuffer(values, STRIDE);

    const old = isLarger ? [this.mesh, this.shadow] : [];
    this.mesh = this.createMesh(this.level);
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = this.renderOrder;
    this.shadow = this.createMesh(this.level.shadow ?? this.level);
    this.shadow.castShadow = true;
    this.shadow.layers.set(SHADOW_LAYER);
    this.scene.add(this.mesh, this.shadow);
    for (const { geometry } of old) geometry.dispose();
    this.scene.remove(...old);
  }

  /** Shares the vertices, but brings its own values per instance. */
  private createMesh({ geometry: shape, material }: ModelLevel): typeof this.mesh {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = shape.index;
    for (const [name, attribute] of Object.entries(shape.attributes)) {
      geometry.setAttribute(name, attribute);
    }
    INSTANCE_SLOTS.forEach((name, slot) => {
      geometry.setAttribute(
        name,
        new THREE.InterleavedBufferAttribute(this.buffer, FLOATS_PER_SLOT, slot * FLOATS_PER_SLOT)
      );
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    // The renderers only add what is in view
    mesh.frustumCulled = false;
    return mesh;
  }

  public begin(): void {
    this.count = 0;
    this.frame++;
  }

  public add(matrix: THREE.Matrix4, look: InstanceLook): void {
    if (this.count === this.buffer.count) this.allocate(this.count * 2);
    const values = this.buffer.array as Float32Array;
    const offset = this.count++ * STRIDE;
    const { now, before } = this.track(matrix, look);
    values.set(now, offset);
    values.set(before, offset + PLACE_FLOATS);

    const {
      color,
      teamAmount = 1,
      builtUpTo = FULLY_BUILT,
      ghostFrom,
      damage = 0,
      flash = 0,
      isScaffold = false,
    } = look;
    const isGhost = ghostFrom !== undefined;
    const state = offset + PLACE_FLOATS * 2;
    values[state] = builtUpTo;
    values[state + 1] = isGhost ? 1 : 0;
    values[state + 2] = isGhost ? ghostFrom : damage;
    values[state + 3] = isGhost ? (isScaffold ? 1 : 0) : flash;
    values[state + 4] = color.r;
    values[state + 5] = color.g;
    values[state + 6] = color.b;
    values[state + 7] = teamAmount;
  }

  private track(matrix: THREE.Matrix4, { id, player }: InstanceLook): Motion {
    let motion = id === undefined ? _still : this.motions.get(id);
    if (!motion) {
      motion = {
        now: new Float32Array(PLACE_FLOATS),
        before: new Float32Array(PLACE_FLOATS),
        frame: -1,
      };
      this.motions.set(id!, motion);
    }
    // Buildings under construction are added twice, as what exists and as what is planned
    if (motion !== _still && motion.frame === this.frame) return motion;

    const wasHere = motion !== _still && motion.frame === this.frame - 1;
    if (wasHere) motion.before.set(motion.now);
    writeMatrix(motion.now, matrix);
    player?.write(motion.now, POSE_OFFSET);
    if (!wasHere) motion.before.set(motion.now);
    motion.frame = this.frame;
    return motion;
  }

  public end(): void {
    for (const mesh of [this.mesh, this.shadow]) {
      mesh.geometry.instanceCount = this.count;
      mesh.visible = this.count > 0 && (mesh === this.mesh || this.castsShadow);
    }
    if (this.motions.size > this.count * 2 + START_CAPACITY) this.forgetAbsent();
    if (this.count === 0) return;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.count * STRIDE);
    this.buffer.needsUpdate = true;
  }

  private forgetAbsent(): void {
    for (const [id, { frame }] of this.motions) {
      if (frame !== this.frame) this.motions.delete(id);
    }
  }

  public dispose(): void {
    this.scene.remove(this.mesh, this.shadow);
    this.mesh.geometry.dispose();
    this.shadow.geometry.dispose();
  }
}

/** The batches of all models that a renderer needs, created as they come up. */
export class ModelBatches {
  private readonly batches = new Map<string, ModelBatch>();

  constructor(
    private readonly scene: THREE.Object3D,
    private readonly renderOrder: number
  ) {}

  public begin(): void {
    for (const batch of this.batches.values()) batch.begin();
  }

  public add(key: string, level: ModelLevel, matrix: THREE.Matrix4, look: InstanceLook): void {
    // What stands in for a model must not take its place for good
    const batchKey = isPlaceholder(level) ? 'placeholder' : key;
    let batch = this.batches.get(batchKey);
    if (!batch) {
      batch = new ModelBatch(this.scene, level, this.renderOrder);
      batch.begin();
      this.batches.set(batchKey, batch);
    }
    batch.add(matrix, look);
  }

  public end(): void {
    for (const batch of this.batches.values()) batch.end();
  }

  public dispose(): void {
    for (const batch of this.batches.values()) batch.dispose();
    this.batches.clear();
  }
}
