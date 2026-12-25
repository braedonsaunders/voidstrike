import * as THREE from 'three/webgpu';

const FRAMES_PER_SECOND = 24;
const TEXELS_PER_BONE = 3;

export interface BakedClip {
  /** Row of the first frame. */
  start: number;
  /** Frames after the first one. */
  length: number;
  seconds: number;
}

/**
 * BakedAnimation - All movements of a character, as a table of bone matrices.
 *
 * The usual way animates every soldier's skeleton on the processor and draws
 * each one separately. With the poses in a texture, the graphics card looks up
 * the ones it needs, and an army is a single draw call.
 */
export class BakedAnimation {
  /** One row per frame, three texels per bone, each a row of its matrix. */
  public readonly poses: THREE.DataTexture;
  public readonly clips = new Map<string, BakedClip>();
  /** What moves with which bone, by its number. */
  public readonly bones: readonly string[];
  /** Where bones begin in the file, before any pose. */
  private readonly origins: readonly THREE.Vector3[];

  constructor(root: THREE.Object3D, mesh: THREE.SkinnedMesh, clips: THREE.AnimationClip[]) {
    const { skeleton, bindMatrix } = mesh;
    const width = skeleton.bones.length * TEXELS_PER_BONE;
    this.bones = skeleton.bones.map(({ name }) => name);
    const fromBound = bindMatrix.clone().invert();
    this.origins = skeleton.boneInverses.map((inverse) =>
      new THREE.Vector3().setFromMatrixPosition(inverse.clone().invert()).applyMatrix4(fromBound)
    );
    let rows = 0;
    for (const { name, duration } of clips) {
      const length = Math.max(1, Math.round(duration * FRAMES_PER_SECOND));
      this.clips.set(name, { start: rows, length, seconds: duration });
      rows += length + 1;
    }

    // Compact files count positions in fractions of a millimeter and undo that here, which
    // needs more digits than half floats have
    const data = new Float32Array(width * rows * 4);
    const mixer = new THREE.AnimationMixer(root);
    const matrix = new THREE.Matrix4();
    for (const clip of clips) {
      const { start, length } = this.clips.get(clip.name)!;
      mixer.stopAllAction();
      const action = mixer.clipAction(clip);
      // Clamped, or the last frame of a loop would already be the first one again
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      action.play();
      for (let frame = 0; frame <= length; frame++) {
        mixer.setTime((frame / length) * clip.duration);
        root.updateMatrixWorld(true);
        skeleton.bones.forEach((bone, index) => {
          matrix
            .multiplyMatrices(bone.matrixWorld, skeleton.boneInverses[index])
            .multiply(bindMatrix);
          const { elements } = matrix;
          const offset = ((start + frame) * width + index * TEXELS_PER_BONE) * 4;
          for (let row = 0; row < 3; row++) {
            for (let column = 0; column < 4; column++) {
              data[offset + row * 4 + column] = elements[column * 4 + row];
            }
          }
        });
      }
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(root);

    this.poses = new THREE.DataTexture(data, width, rows, THREE.RGBAFormat, THREE.FloatType);
    this.poses.needsUpdate = true;
  }

  /** Moves a point of the file as the bone does at the beginning of a clip. */
  public pose(clip: string, bone: number, point: THREE.Vector3): THREE.Vector3 {
    const { data, width } = this.poses.image as { data: Float32Array; width: number };
    const offset = ((this.clips.get(clip)?.start ?? 0) * width + bone * TEXELS_PER_BONE) * 4;
    const { x, y, z } = point;
    const row = (i: number): number =>
      data[offset + i] * x +
      data[offset + i + 1] * y +
      data[offset + i + 2] * z +
      data[offset + i + 3];
    return point.set(row(0), row(4), row(8));
  }

  /** Where a bone begins at the beginning of a clip, or null if there is none of that name. */
  public findBone(clip: string, name: string): THREE.Vector3 | null {
    const bone = this.bones.indexOf(name);
    return bone < 0 ? null : this.pose(clip, bone, this.origins[bone].clone());
  }

  public dispose(): void {
    this.poses.dispose();
  }
}

/** Which clip a soldier plays, and the one it is leaving. */
export class ClipPlayer {
  private clip = '';
  private time = 0;
  private previousRow = 0;
  /** Counts down from 1 while the old clip fades out. */
  private fade = 0;

  constructor(private readonly animation: BakedAnimation) {}

  public get current(): string {
    return this.clip;
  }

  /** The first of the names that exists is played. Does nothing if it already is. */
  public play(names: readonly string[], fromStart = false): void {
    const name = names.find((candidate) => this.animation.clips.has(candidate));
    if (!name || (name === this.clip && !fromStart)) return;
    this.previousRow = this.clip ? Math.floor(this.getRow()) : 0;
    this.fade = this.clip ? 1 : 0;
    this.clip = name;
    this.time = 0;
  }

  /** Start somewhere else than everyone else, so that a squad does not move in step. */
  public shift(fraction: number): void {
    this.time += (this.animation.clips.get(this.clip)?.seconds ?? 0) * fraction;
  }

  public update(deltaSeconds: number, speed: number, fadeSeconds: number): void {
    this.time += deltaSeconds * speed;
    this.fade = Math.max(0, this.fade - deltaSeconds / fadeSeconds);
  }

  private getRow(): number {
    const clip = this.animation.clips.get(this.clip);
    if (!clip) return 0;
    const progress = (this.time / clip.seconds) % 1;
    // Just short of the last row, because shaders look at the next one as well
    return clip.start + Math.min(progress * clip.length, clip.length - 0.001);
  }

  /** The values shaders need: both rows and how much of the old one is left. */
  public write(target: Float32Array, offset: number): void {
    target[offset] = this.getRow();
    target[offset + 1] = this.previousRow;
    target[offset + 2] = this.fade * this.fade * (3 - 2 * this.fade);
    target[offset + 3] = 0;
  }
}
