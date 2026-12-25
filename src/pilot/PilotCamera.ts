import * as THREE from 'three/webgpu';
import { getLean, type Seat } from './seat';
import type { PilotView } from '@/data/pilotViews';

/** Where a camera is, and what it looks at how closely. */
export interface Pose {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  /** In degrees. */
  fov: number;
}

/** What the camera sits on. */
export interface Body {
  x: number;
  /** On the map, like for units. */
  y: number;
  /** Of its feet, or of its belly if it flies. */
  height: number;
  /** Where to look, like `Transform.rotation`. */
  heading: number;
  pitch: number;
  /** Where the eyes are: along the hull, which can point elsewhere, along the sight, and up. */
  hull: number;
  seat: Seat;
  /** The whole of it points wherever one looks, as an aircraft does. */
  isTilting: boolean;
  /** In meters per second, and how much of that goes to its right. */
  speed: number;
  aside: number;
  /** Of the fastest it can go. */
  share: number;
  isOnFeet: boolean;
  view: PilotView;
  isFromOutside: boolean;
  /** 0-1. */
  zoom: number;
}

const ZOOMED_FOV = 0.52;
const SCOPE_FOV = 0.2;
/** Running opens the view up a little. In degrees. */
const SPEED_FOV = 5;
const OUTSIDE_SECONDS = 0.13;
const FOLLOW_SECONDS = 0.07;
const BOB_HEIGHT = 0.034;
const BOB_ASIDE = 0.026;
const BOB_ROLL = 0.0045;
/** Leaning into a step to the side, in radians. */
const LEAN = 0.018;
const JUMP_SPEED = 3.7;
const GRAVITY = 11.5;
const KICK_STIFFNESS = 190;
const KICK_DAMPING = 20;
const SHAKE_SECONDS = 0.55;
const MOST_SHAKE = 1;
const LOWEST_ABOVE_GROUND = 0.35;

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _outside = new THREE.Vector3();
const _outsideTurn = new THREE.Quaternion();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _bezier = new THREE.Vector3();

const follow = (seconds: number, time: number): number => 1 - Math.exp(-seconds / time);

/** What eyes, shoulders and drones behind a unit get to see, with everything that shakes them. */
export class PilotCamera {
  /** Steps taken so far. Whole numbers are when a foot comes down. */
  public steps = 0;
  public jump = 0;
  private jumpSpeed = 0;
  private bob = 0;
  private lean = 0;
  private surgeLean = 0;
  private outside = 0;
  private openness = 0;
  private kick = 0;
  private kickSpeed = 0;
  private kickAside = 0;
  private shake = 0;
  private landing = 0;
  private time = 0;
  private transition: {
    from: Pose;
    via: THREE.Vector3;
    seconds: number;
    age: number;
    /** Opens the view up on the way, which feels fast. In degrees. */
    rush: number;
  } | null = null;

  constructor(private readonly getHeightAt: (x: number, y: number) => number) {}

  /** Forget how the last body moved. */
  public reset(isFromOutside: boolean): void {
    this.jump = this.jumpSpeed = this.bob = this.lean = this.kick = this.kickSpeed = 0;
    this.outside = isFromOutside ? 1 : 0;
    this.openness = 0;
  }

  /** From here on, moves from where it is to wherever it should be. */
  public glide(from: Pose, via: THREE.Vector3, seconds: number, rush = 0): void {
    this.transition = { from, via, seconds, age: 0, rush };
  }

  /** 0 with the eyes of the unit, 1 from behind it. */
  public getOutside(): number {
    return this.outside;
  }

  /** How much of the way is done, 1 if there is none. */
  public getProgress(): number {
    return this.transition ? ease(this.transition.age / this.transition.seconds) : 1;
  }

  public startJump(): boolean {
    if (this.jump > 0 || this.jumpSpeed !== 0) return false;
    this.jumpSpeed = JUMP_SPEED;
    this.landing = -0.4;
    return true;
  }

  /** Something quick: the view opens up and leans into it. `aside` is 1 to the right. */
  public surge(aside: number): void {
    this.openness = Math.max(this.openness, 1.9);
    this.surgeLean = -aside * 0.075;
    this.landing = Math.min(this.landing, -0.35);
  }

  /** `up` and `aside` are in radians. */
  public recoil(up: number, aside: number): void {
    this.kickSpeed += up * 24;
    this.kickAside += aside;
  }

  public addShake(amount: number): void {
    this.shake = Math.min(MOST_SHAKE, this.shake + amount);
  }

  /** Where the camera of a body is. */
  public getPose(body: Body, seconds: number, target: Pose): Pose {
    const { view, heading, pitch, seat, hull } = body;
    this.move(body, seconds);
    const sway = Math.sin(this.steps * Math.PI);
    const bounce = Math.abs(sway) - 0.5;
    const size = this.bob * view.bob;
    const shake = this.shake * this.shake;
    const { time } = this;

    const roll =
      this.lean + this.surgeLean + sway * BOB_ROLL * size + Math.sin(time * 31) * 0.035 * shake;
    const nod = this.kick + this.landing * 0.05 + Math.sin(time * 37 + 1) * 0.025 * shake;
    const turn = this.kickAside + Math.sin(time * 29 + 2) * 0.02 * shake;
    // Never upside down, however hard the gun kicks
    const upDown = THREE.MathUtils.clamp(pitch + nod, -1.5, 1.5);
    target.quaternion.setFromEuler(_euler.set(upDown, heading - Math.PI / 2 + turn, roll, 'YXZ'));

    const [fx, fz] = [Math.cos(heading), -Math.sin(heading)];
    const calm = 1 - body.zoom * 0.75;
    // An aircraft turns around the eyes, which stay where they are. Everybody else leans
    const lean = body.isTilting ? 0 : getLean(seat, pitch, heading - hull);
    const ahead = seat.ahead + lean;
    target.position.set(
      body.x + Math.cos(hull) * seat.pivot + fx * ahead - fz * sway * BOB_ASIDE * size * calm,
      body.height +
        seat.height +
        this.jump +
        bounce * BOB_HEIGHT * size * calm +
        this.landing * 0.11,
      body.y - Math.sin(hull) * seat.pivot + fz * ahead + fx * sway * BOB_ASIDE * size * calm
    );

    if (this.outside > 0.001) {
      const { back, up, side } = view.chase;
      _outsideTurn.setFromEuler(_euler.set(upDown * 0.92, heading - Math.PI / 2, roll * 0.5));
      _forward.set(0, 0, -1).applyQuaternion(_outsideTurn);
      _right.set(1, 0, 0).applyQuaternion(_outsideTurn);
      const nearness = 1 - body.zoom * 0.45;
      _outside
        .set(body.x, body.height + this.jump + up, body.y)
        .addScaledVector(_right, side)
        .addScaledVector(_forward, -back * nearness);
      const floor = this.getHeightAt(_outside.x, _outside.z) + LOWEST_ABOVE_GROUND;
      _outside.y = Math.max(_outside.y, floor);
      target.position.lerp(_outside, this.outside);
    }
    const hasScope = view.hands?.hasScope === true && !body.isFromOutside;
    const open = view.fov + this.openness * SPEED_FOV + this.outside * 2;
    target.fov = open * THREE.MathUtils.lerp(1, hasScope ? SCOPE_FOV : ZOOMED_FOV, body.zoom);
    return target;
  }

  private move(body: Body, seconds: number): void {
    this.time += seconds;
    const { view, speed, share } = body;
    const isOnGround = this.jump <= 0;
    const walks = body.isOnFeet && isOnGround ? Math.min(1, speed / 1.2) : 0;
    this.bob += (walks - this.bob) * follow(seconds, 0.12);
    this.steps += speed * seconds * view.stride * (isOnGround ? 1 : 0);
    this.lean += (-body.aside * LEAN - this.lean) * follow(seconds, 0.12);
    this.openness += ((share > 0.6 ? share : 0) - this.openness) * follow(seconds, 0.25);
    this.outside +=
      ((body.isFromOutside ? 1 : 0) - this.outside) * follow(seconds, OUTSIDE_SECONDS);

    if (this.jumpSpeed !== 0) {
      this.jump += this.jumpSpeed * seconds;
      this.jumpSpeed -= GRAVITY * seconds;
      if (this.jump <= 0) {
        this.jump = 0;
        this.jumpSpeed = 0;
        this.landing = -1;
      }
    }
    this.landing *= Math.exp(-seconds / 0.09);
    this.surgeLean *= Math.exp(-seconds / 0.13);

    // A spring that is quicker than frames can be
    for (let left = seconds; left > 0; left -= 0.008) {
      const step = Math.min(left, 0.008);
      this.kickSpeed += (-this.kick * KICK_STIFFNESS - this.kickSpeed * KICK_DAMPING) * step;
      this.kick += this.kickSpeed * step;
    }
    this.kickAside *= Math.exp(-seconds / FOLLOW_SECONDS);
    this.shake = Math.max(0, this.shake - seconds / SHAKE_SECONDS);
  }

  /** Shake for views that are not on a body. */
  public settle(seconds: number): void {
    this.time += seconds;
    this.shake = Math.max(0, this.shake - seconds / SHAKE_SECONDS);
  }

  /** Puts the camera where it should be, or on the way there. */
  public apply(camera: THREE.PerspectiveCamera, target: Pose, seconds: number): void {
    const { transition } = this;
    camera.position.copy(target.position);
    camera.quaternion.copy(target.quaternion);
    camera.fov = target.fov;
    if (transition) {
      transition.age += seconds;
      const progress = ease(transition.age / transition.seconds);
      const { from, via, rush } = transition;
      const back = 1 - progress;
      _bezier
        .copy(from.position)
        .multiplyScalar(back * back)
        .addScaledVector(via, 2 * back * progress)
        .addScaledVector(target.position, progress * progress);
      // The way may lead through a hill
      const floor = this.getHeightAt(_bezier.x, _bezier.z) + LOWEST_ABOVE_GROUND;
      camera.position.copy(_bezier);
      camera.position.y = Math.max(camera.position.y, Math.min(floor, target.position.y));
      camera.quaternion.copy(from.quaternion).slerp(target.quaternion, progress);
      camera.fov =
        THREE.MathUtils.lerp(from.fov, target.fov, progress) + Math.sin(progress * Math.PI) * rush;
      if (transition.age >= transition.seconds) this.transition = null;
    }
    camera.updateProjectionMatrix();
  }
}

/** Starts and ends gently. */
function ease(share: number): number {
  const t = THREE.MathUtils.clamp(share, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/** For looking at something from somewhere. */
export function lookAt(from: THREE.Vector3, at: THREE.Vector3, target: Pose, fov: number): Pose {
  _matrix.lookAt(from, at, Y_AXIS);
  target.position.copy(from);
  target.quaternion.setFromRotationMatrix(_matrix);
  target.fov = fov;
  return target;
}
const _matrix = new THREE.Matrix4();

export const createPose = (): Pose => ({
  position: new THREE.Vector3(),
  quaternion: new THREE.Quaternion(),
  fov: 50,
});
