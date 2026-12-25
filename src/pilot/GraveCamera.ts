import * as THREE from 'three/webgpu';
import { createPose, lookAt, type PilotCamera, type Pose } from './PilotCamera';
import type { GetGround } from './pilotEntities';

export interface Grave {
  x: number;
  y: number;
  height: number;
  /** Where to look at it from, on the ground. */
  angle: number;
  /** Goes down like a person, and does not blow up like a machine. */
  falls: boolean;
}

const FALL_SECONDS = 1.05;
const DOWN_SECONDS = 0.55;
/** Of the head when it lies on the ground. In meters, and radians. */
const LYING_HEIGHT = 0.28;
const LYING_ROLL = 1.15;
const RISE_SECONDS = 1.1;
const ORBIT = { distance: 7.5, height: 4.2, speed: 0.16, fov: 58 };

const Z_AXIS = new THREE.Vector3(0, 0, 1);

/** Down with the one who fell, and then a look at the place from above. */
export class GraveCamera {
  private grave: Grave = { x: 0, y: 0, height: 0, angle: 0, falls: false };
  private seconds = 0;
  private isRising = false;
  private readonly last: Pose = createPose();
  private readonly orbit: Pose = createPose();
  private readonly roll = new THREE.Quaternion();

  constructor(
    private readonly view: PilotCamera,
    private readonly getGround: GetGround
  ) {}

  /** `camera` is where the eyes were. */
  public dig(camera: THREE.PerspectiveCamera, grave: Grave): void {
    this.grave = grave;
    this.seconds = 0;
    this.isRising = false;
    this.last.position.copy(camera.position);
    this.last.quaternion.copy(camera.quaternion);
    this.last.fov = camera.fov;
  }

  public update(camera: THREE.PerspectiveCamera, seconds: number): void {
    this.seconds += seconds;
    const { grave, last } = this;
    if (grave.falls && this.seconds < FALL_SECONDS) {
      const fallen = Math.min(1, this.seconds / DOWN_SECONDS) ** 2;
      const drop = Math.max(0, last.position.y - (grave.height + LYING_HEIGHT)) * fallen;
      camera.position.copy(last.position).setY(last.position.y - drop);
      this.roll.setFromAxisAngle(Z_AXIS, LYING_ROLL * fallen);
      camera.quaternion.copy(last.quaternion).multiply(this.roll);
      camera.updateProjectionMatrix();
      return;
    }
    const orbit = this.getOrbit();
    if (!this.isRising) {
      this.isRising = true;
      const { position, quaternion, fov } = camera;
      const from = { position: position.clone(), quaternion: quaternion.clone(), fov };
      const via = position.clone().lerp(orbit.position, 0.5).setY(orbit.position.y);
      this.view.glide(from, via, RISE_SECONDS);
    }
    this.view.settle(seconds);
    this.view.apply(camera, orbit, seconds);
  }

  private getOrbit(): Pose {
    const { x, y, height, angle } = this.grave;
    const around = angle + this.seconds * ORBIT.speed;
    const from = new THREE.Vector3(
      x + Math.cos(around) * ORBIT.distance,
      height + ORBIT.height,
      y - Math.sin(around) * ORBIT.distance
    );
    from.y = Math.max(from.y, this.getGround(from.x, from.z) + 1.5);
    return lookAt(from, new THREE.Vector3(x, height + 0.8, y), this.orbit, ORBIT.fov);
  }
}
