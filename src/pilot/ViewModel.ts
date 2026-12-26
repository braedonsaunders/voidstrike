import * as THREE from 'three/webgpu';
import { Fn, color as colorNode, mix, uniform, uv, vec3 } from 'three/tsl';
import type { HandsView } from '@/data/pilotViews';
import { RENDER_ORDER } from '@/data/rendering.config';
import { ClipPlayer, type BakedAnimation } from '@/rendering/models/BakedAnimation';
import { ModelBatch } from '@/rendering/models/ModelBatch';
import { getModel, type Model, type ModelLevel } from '@/rendering/models/ModelLibrary';
import { BladeTrail } from './BladeTrail';
import { Spring } from './Spring';

/** Close to the eyes, so that it does not stick in walls. Looks the same from there. */
const CLOSENESS = 0.5;
const SWAY = 0.00011;
const MOST_SWAY = 0.055;
const SWAY_SECONDS = 0.07;
/** Whoever has just fired keeps the weapon up, in seconds. */
const READY_SECONDS = 0.45;
const RUN_SECONDS = 0.13;
const FLASH_SECONDS = 0.05;
const STRIKE_SECONDS = 0.36;
/** Vertices that mostly move with the arms belong to them. */
const MOSTLY = 0.4;
/** In triangles. */
const SMALLEST_PIECE = 60;
const BLADE_LENGTH = 0.78;

const HELD_UP = 'shoot';
const RELAXED = 'idle';

const MODEL_TO_VIEW = new THREE.Matrix4().makeRotationY(Math.PI / 2);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const _place = new THREE.Matrix4();
const _hold = new THREE.Matrix4();
const _turn = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _offset = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const _scale = new THREE.Vector3();

/** Something that is held as one: a rifle with both hands on it, or a single fist. */
interface Piece {
  level: ModelLevel;
  /** From the space of the model to its own, in which it points along x. */
  place: THREE.Matrix4;
  /** Where shots leave it, and the height of what one aims with, in its own space. */
  muzzle: THREE.Vector3;
  sights: number;
  /** How far to the side of its middle that is. */
  sightsAside: number;
  /** 1 on the right, -1 on the left, or 0 in the middle. */
  side: number;
}

export interface HandsState {
  color: THREE.Color;
  /** In pixels per second. */
  turnX: number;
  turnY: number;
  steps: number;
  /** Of the fastest it can go. */
  share: number;
  zoom: number;
  damage: number;
  /** Height of a jump, in meters. */
  jump: number;
  isBlocking: boolean;
}

/**
 * ViewModel - The arms and the weapon of a soldier, as seen with their own eyes.
 *
 * They are cut out of the model that everybody else sees, so nothing has to be loaded, and
 * what somebody holds is what they look like holding.
 */
export class ViewModel {
  private readonly cuts = new Map<string, Piece[]>();
  private readonly blades = [createBlade(), createBlade()];
  private readonly trails: BladeTrail[];
  private readonly uBlade = uniform(new THREE.Color());
  private shown: { piece: Piece; batch: ModelBatch }[] = [];
  private player: ClipPlayer | null = null;
  private hands: HandsView | null = null;
  private modelId = '';
  /** Back towards the shoulder, up, and to the sides. */
  private readonly back = new Spring(420, 0.62);
  private readonly climb = new Spring(300, 0.55);
  private readonly twist = new Spring(260, 0.45);
  private readonly drift = new Spring(260, 0.5);
  /** Hangs behind how one turns and lands. */
  private readonly drop = new Spring(150, 0.62);
  private readonly tilt = new Spring(120, 0.6);
  private run = 0;
  /** Up in front of the face, 0-1. */
  private readonly guard = new Spring(520, 0.7);
  private time = 0;
  private lastJump = 0;
  private readonly flash = createFlash();
  private flashAge = Infinity;
  private flashSize = 1;
  private flashRoll = 0;
  private readonly uFlash = uniform(new THREE.Color());
  /** Seconds since the last blow, and with which hand. */
  private strike = Infinity;
  private striking = 1;
  private readonly sway = new THREE.Vector2();
  /** Of the barrels, in the world. */
  private readonly ends: THREE.Vector3[] = [];
  private shots = 0;

  constructor(private readonly scene: THREE.Scene) {
    const light = new THREE.MeshBasicNodeMaterial();
    light.colorNode = colorNode(this.uBlade).mul(5);
    this.trails = this.blades.map(() => new BladeTrail(scene, this.uBlade));
    for (const blade of this.blades) {
      blade.material = light;
      blade.visible = false;
      scene.add(blade);
    }
    this.flash.material = createFlashMaterial(this.uFlash);
    scene.add(this.flash);
  }

  /** Take what this one holds into view, or put everything away with null. */
  public show(modelId: string | null, hands: HandsView | null): void {
    if ((modelId ?? '') === this.modelId) return;
    this.hide();
    const model = modelId && hands ? getModel(modelId) : null;
    if (!modelId || !hands || !model?.animation) return;
    let pieces = this.cuts.get(modelId);
    if (!pieces) {
      pieces = cutPieces(model, model.animation, hands);
      this.cuts.set(modelId, pieces);
    }
    this.modelId = modelId;
    this.hands = hands;
    this.player = new ClipPlayer(model.animation);
    this.player.play([hands.kind === 'fists' ? RELAXED : HELD_UP]);
    this.shown = pieces.map((piece) => ({
      piece,
      batch: new ModelBatch(this.scene, piece.level, RENDER_ORDER.HANDS, false),
    }));
    if (hands.blade !== undefined) this.uBlade.value.set(hands.blade);
    // Comes up from below, and settles
    this.drop.set(-0.42);
    this.climb.set(-0.85);
    this.tilt.set(0.3);
    for (const spring of [this.back, this.twist, this.drift]) spring.set(0);
    this.run = 0;
    this.strike = this.flashAge = Infinity;
  }

  public hide(): void {
    for (const { batch } of this.shown) batch.dispose();
    for (const blade of this.blades) blade.visible = false;
    for (const trail of this.trails) trail.hide();
    this.flash.visible = false;
    this.shown = [];
    this.modelId = '';
  }

  /** `strength` is 1 for a rifle. Whatever has a barrel flashes in a color. */
  public shoot(strength: number, flash: THREE.ColorRepresentation | null = null): void {
    const aside = Math.random() - 0.5;
    if (this.hands?.kind !== 'fists') {
      this.back.push(2.1 * strength);
      this.climb.push(1.7 * strength);
      this.twist.push(aside * 3.2 * strength);
      this.drift.push((aside * 0.7 + 0.12) * 0.9 * strength);
    }
    if (flash !== null) {
      this.uFlash.value.set(flash);
      this.flashAge = 0;
      this.flashSize = (0.8 + Math.random() * 0.45) * Math.min(1.5, 0.75 + strength * 0.3);
      this.flashRoll = Math.random() * Math.PI * 2;
    }
    this.strike = 0;
    this.striking *= -1;
    this.shots++;
  }

  /** Follows a dodge a little late. */
  public surge(aside: number): void {
    this.drift.push(-aside * 1.7);
    this.tilt.push(aside * 2.2);
    this.drop.push(-0.5);
  }

  public update(camera: THREE.Camera, state: HandsState, seconds: number): void {
    const { hands, player } = this;
    if (this.shown.length === 0 || !hands || !player) return;
    const follow = 1 - Math.exp(-seconds / SWAY_SECONDS);
    const limit = (value: number): number => THREE.MathUtils.clamp(value, -MOST_SWAY, MOST_SWAY);
    const calm = 1 - state.zoom * 0.8;
    this.sway.x += (limit(state.turnX * SWAY) * calm - this.sway.x) * follow;
    this.sway.y += (limit(state.turnY * SWAY) * calm - this.sway.y) * follow;
    this.time += seconds;
    this.strike += seconds;
    this.flashAge += seconds;
    // Landing pushes everything down
    if (this.lastJump > 0 && state.jump <= 0) this.drop.push(-0.9);
    this.lastJump = state.jump;
    this.back.update(seconds);
    this.climb.update(seconds);
    this.twist.update(seconds);
    this.drift.update(seconds);
    this.drop.update(seconds);
    this.tilt.update(seconds, limit(state.turnX * SWAY) * 1.6 * calm);
    const isRunning = state.share > 0.55 && state.zoom < 0.2 && this.strike > READY_SECONDS;
    this.guard.update(seconds, state.isBlocking ? 1 : 0);
    this.run += ((isRunning ? 1 : 0) - this.run) * (1 - Math.exp(-seconds / RUN_SECONDS));

    const isThroughScope = hands.hasScope === true && state.zoom > 0.5;
    this.shown.forEach(({ piece, batch }, index) => {
      this.hold(piece, hands, state, calm);
      _place
        .copy(camera.matrixWorld)
        .scale(_scale.setScalar(CLOSENESS))
        .multiply(_hold)
        .multiply(MODEL_TO_VIEW);
      (this.ends[index] ??= new THREE.Vector3()).copy(piece.muzzle).applyMatrix4(_place);
      if (hands.blade !== undefined) this.drawBlade(index);
      batch.begin();
      if (!isThroughScope) {
        const { color, damage } = state;
        batch.add(_place.multiply(piece.place), { color, damage, player, id: 0 });
      }
      batch.end();
    });
    this.drawFlash(camera, isThroughScope);
  }

  /** A blade of light, and for a moment also the air it has cut through. */
  private drawBlade(index: number): void {
    const blade = this.blades[index];
    blade.visible = true;
    blade.matrix.copy(_place);
    blade.matrixWorldNeedsUpdate = true;
    // Only the hand that strikes, and most of it halfway through
    const share = this.strike / STRIKE_SECONDS;
    const isStriking = share < 1 && this.shown[index].piece.side === this.striking;
    this.trails[index].follow(
      _place,
      isStriking ? Math.sin(Math.min(1, share * 1.2) * Math.PI) : 0
    );
  }

  private drawFlash(camera: THREE.Camera, isThroughScope: boolean): void {
    const { flash, flashAge } = this;
    flash.visible = flashAge < FLASH_SECONDS && !isThroughScope && this.shown.length > 0;
    if (!flash.visible) return;
    const end = this.ends[this.shots % this.shown.length];
    const share = 1 - flashAge / FLASH_SECONDS;
    flash.position.copy(end);
    flash.quaternion
      .copy(camera.quaternion)
      .multiply(_turn.setFromAxisAngle(Z_AXIS, this.flashRoll));
    flash.scale.setScalar(CLOSENESS * 0.34 * this.flashSize * (0.65 + share * 0.5));
  }

  /** Where a piece is, in front of the eyes. */
  private hold(piece: Piece, hands: HandsView, state: HandsState, calm: number): void {
    const { side } = piece;
    const isFist = hands.kind === 'fists';
    const aimed = isFist ? 0 : state.zoom;
    const step = state.steps * Math.PI + (side < 0 ? 0.9 : 0);
    const swing = Math.sin(step);
    const walk = state.share * calm;
    const [right, up, ahead] = hands.offset;
    const isRifle = hands.kind === 'rifle';
    const sights = isRifle ? piece.sights : 0;
    const aside = isRifle ? piece.sightsAside : 0;
    // Two steps are one swing to the side and two down
    const sink = Math.cos(step * 2);
    const run = isFist ? 0 : this.run * (isRifle ? 1 : 0.35);
    const breath = Math.sin(this.time * 1.25) * calm;
    _offset.set(
      THREE.MathUtils.lerp(right, isRifle ? -aside : hands.aimed[0], aimed) * (side || 1) +
        swing * 0.017 * walk -
        this.sway.x * 0.7 +
        this.drift.value * 0.05 -
        run * 0.035,
      THREE.MathUtils.lerp(up, hands.aimed[1] - sights, aimed) -
        (0.5 + 0.5 * sink) * 0.017 * walk +
        this.sway.y * 0.6 +
        this.drop.value +
        breath * 0.0022 -
        run * 0.03 -
        state.jump * 0.05,
      -THREE.MathUtils.lerp(ahead, hands.aimed[2], aimed) +
        (isFist ? swing * 0.05 * walk : this.back.value * (1 - aimed * 0.35) + run * 0.03)
    );
    _euler.set(
      (isFist ? 0.3 + Math.min(0, this.climb.value) : 0.035 * (1 - aimed)) +
        (isFist ? 0 : this.climb.value * (1 - aimed * 0.55)) -
        this.sway.y * 0.9 +
        breath * 0.004 +
        sink * 0.008 * walk -
        run * 0.09,
      (isFist ? 0.28 * side : 0.085 * (1 - aimed)) -
        this.sway.x * 1.1 +
        this.drift.value * 0.5 * (1 - aimed * 0.6) +
        run * 0.3 +
        swing * 0.012 * walk,
      -this.tilt.value +
        this.twist.value * 0.4 +
        swing * 0.02 * walk +
        run * 0.16 +
        (isRifle ? 0.13 * (1 - aimed) : 0)
    );
    if (isFist && this.guard.value > 0.001) {
      // One across the other
      const guard = this.guard.value;
      _offset.x -= side * 0.13 * guard;
      _offset.y += (0.15 + side * 0.025) * guard;
      _offset.z -= 0.05 * guard;
      _euler.x += 0.5 * guard;
      _euler.y += side * 0.95 * guard;
      _euler.z += side * 0.25 * guard;
    }
    const blow = this.strike / STRIKE_SECONDS;
    if (isFist && blow < 1 && side === this.striking) {
      const reach = Math.sin(Math.min(1, blow * 1.15) * Math.PI);
      if (hands.strike === 'slash') {
        // From the outside, over and across
        const across = THREE.MathUtils.smoothstep(blow, 0.08, 0.6);
        _offset.x += side * (0.2 * reach - 0.55 * across * (1 - blow * 0.6));
        _offset.y += 0.24 * reach * (1 - across);
        _offset.z -= 0.16 * reach;
        _euler.y += side * (across * 1.25 - 0.45) * reach;
        _euler.z -= side * 0.9 * reach;
      } else {
        _offset.x -= side * 0.13 * reach;
        _offset.y += 0.07 * reach;
        _offset.z -= 0.24 * reach;
      }
    }
    _hold.compose(_offset, _turn.setFromEuler(_euler), _one);
  }

  /** Where the next shot leaves the weapon, in the world and at its real distance. */
  public getMuzzle(camera: THREE.Camera, target: THREE.Vector3): THREE.Vector3 | null {
    const count = this.shown.length;
    if (count === 0) return null;
    const { position } = camera;
    // The flash comes from the same one, once `shoot` has counted it
    const end = this.ends[(this.shots + 1) % count];
    return target.copy(end).sub(position).divideScalar(CLOSENESS).add(position);
  }

  public dispose(): void {
    this.hide();
    for (const mesh of [...this.blades, this.flash]) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    (this.flash.material as THREE.Material).dispose();
    for (const trail of this.trails) trail.dispose();
    for (const pieces of this.cuts.values()) {
      for (const { level } of pieces) level.geometry.dispose();
    }
    this.cuts.clear();
  }
}

/** A flat, pointed blade that begins in the fist and points along x. */
function createBlade(): THREE.Mesh {
  const geometry = new THREE.ConeGeometry(0.035, BLADE_LENGTH, 4, 6)
    .rotateZ(-Math.PI / 2)
    .translate(BLADE_LENGTH / 2 + 0.06, 0, 0)
    .scale(1, 1, 0.28);
  // Bent a little, like a claw
  const positions = geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    positions.setY(i, positions.getY(i) + x * x * 0.14);
  }
  const blade = new THREE.Mesh(geometry);
  blade.renderOrder = RENDER_ORDER.HANDS + 1;
  blade.matrixAutoUpdate = false;
  blade.frustumCulled = false;
  return blade;
}

function createFlash(): THREE.Mesh {
  const flash = new THREE.Mesh(new THREE.PlaneGeometry(1, 1));
  flash.frustumCulled = false;
  flash.visible = false;
  flash.renderOrder = RENDER_ORDER.HANDS + 2;
  return flash;
}

/** Burning powder: a white middle with flames that reach out to the sides. */
function createFlashMaterial(color: THREE.UniformNode<'color', THREE.Color>): THREE.Material {
  const material = new THREE.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.blending = THREE.AdditiveBlending;
  material.colorNode = Fn(() => {
    const at = uv().sub(0.5).mul(2);
    const out = at.length();
    const angle = at.y.atan(at.x);
    const flames = angle.mul(5).cos().mul(0.5).add(0.5).pow(2.5).mul(0.6);
    const tongues = angle.mul(3).add(1.3).sin().mul(0.5).add(0.5).pow(3).mul(0.3);
    const reach = flames.add(tongues).add(0.24);
    const heat = out.div(reach).oneMinus().saturate();
    const middle = out.mul(2.7).oneMinus().saturate();
    return mix(colorNode(color), vec3(1, 0.97, 0.88), middle).mul(
      heat.pow(1.6).mul(5).add(middle.pow(2).mul(9))
    );
  }, 'vec3')();
  return material;
}

/** Everything of a model that is in view of its own eyes. */
function cutPieces(model: Model, animation: BakedAnimation, hands: HandsView): Piece[] {
  const { bones } = animation;
  if (hands.kind === 'rifle') {
    const cut = cutBones(model, animation, HELD_UP, /LowerArm|Hand|Weapon/);
    const weapon = cut.vertices.filter(({ bone }) => bones[bone] === 'Weapon');
    // Soldiers stand sideways and shoot past themselves. Seen from here, it points ahead
    return [createPiece(cut, 0, straighten(weapon.map(({ point }) => point)), weapon)];
  }
  if (hands.kind === 'arms') {
    const head = animation.findBone(HELD_UP, 'Head') ?? new THREE.Vector3();
    const place = new THREE.Matrix4().makeTranslation(-head.x - 0.05, -head.y - 0.09, -head.z);
    return [
      createPiece(cutBones(model, animation, HELD_UP, /RightLowerArm|RightHand/), 0, place),
      createPiece(cutBones(model, animation, HELD_UP, /LeftLowerArm|LeftHand/), 0, place),
    ];
  }
  return (['Right', 'Left'] as const).map((name): Piece => {
    const cut = cutBones(model, animation, RELAXED, new RegExp(`${name}(UpperArm|LowerArm|Hand)`));
    const elbow = animation.findBone(RELAXED, `${name}LowerArm`) ?? new THREE.Vector3(0, 1, 0);
    const hand = animation.findBone(RELAXED, `${name}Hand`) ?? new THREE.Vector3();
    // Arms hang down with their front ahead, and that side is up when they are held out
    const along = hand.clone().sub(elbow).normalize();
    const place = align(along, new THREE.Vector3(1, 0, 0), hand);
    return createPiece(cut, name === 'Right' ? 1 : -1, place);
  });
}

interface Vertex {
  bone: number;
  /** Where it is at the beginning of the clip. */
  point: THREE.Vector3;
}

interface Cut {
  level: ModelLevel;
  vertices: Vertex[];
}

/** Only the triangles that move with some of the bones. */
function cutBones(model: Model, animation: BakedAnimation, clip: string, wanted: RegExp): Cut {
  const { geometry, material } = model.levels[0];
  const joints = geometry.getAttribute('skinIndex');
  const weights = geometry.getAttribute('skinWeight');
  const positions = geometry.getAttribute('position');
  const isWanted = animation.bones.map((name) => wanted.test(name));
  const kept = new Uint8Array(joints.count);
  const vertices: Vertex[] = [];
  for (let i = 0; i < joints.count; i++) {
    let best = 0;
    let share = 0;
    for (let k = 0; k < 4; k++) {
      if (weights.getComponent(i, k) > weights.getComponent(i, best)) best = k;
      if (isWanted[joints.getComponent(i, k)]) share += weights.getComponent(i, k);
    }
    if (share <= MOSTLY) continue;
    kept[i] = 1;
    const bone = joints.getComponent(i, best);
    const point = new THREE.Vector3().fromBufferAttribute(positions, i);
    vertices.push({ bone, point: animation.pose(clip, bone, point) });
  }
  const { index } = geometry;
  const triangles: number[] = [];
  for (let i = 0; i < (index?.count ?? 0); i += 3) {
    const corners = [index!.getX(i), index!.getX(i + 1), index!.getX(i + 2)];
    if (corners.every((corner) => kept[corner])) triangles.push(...corners);
  }
  const cut = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    cut.setAttribute(name, attribute);
  }
  cut.setIndex(dropCrumbs(triangles, positions));
  return { level: { geometry: cut, material }, vertices };
}

/** Leaves out pieces that hang in the air, because what held them was cut away. */
function dropCrumbs(
  triangles: readonly number[],
  positions: THREE.BufferAttribute | THREE.InterleavedBufferAttribute
): number[] {
  // Where textures meet, two vertices are at the same place
  const places = new Map<string, number>();
  const placeOf = new Map<number, number>();
  const parents: number[] = [];
  const find = (place: number): number => {
    while (parents[place] !== place) place = parents[place] = parents[parents[place]];
    return place;
  };
  const getPlace = (vertex: number): number => {
    let place = placeOf.get(vertex);
    if (place === undefined) {
      const key = `${positions.getX(vertex)} ${positions.getY(vertex)} ${positions.getZ(vertex)}`;
      place = places.get(key) ?? parents.push(parents.length) - 1;
      places.set(key, place);
      placeOf.set(vertex, place);
    }
    return place;
  };
  const owners: number[] = [];
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [triangles[i], triangles[i + 1], triangles[i + 2]].map(getPlace);
    parents[find(b)] = find(a);
    parents[find(c)] = find(a);
    owners.push(a);
  }
  const sizes = new Map<number, number>();
  const pieces = owners.map(find);
  for (const piece of pieces) sizes.set(piece, (sizes.get(piece) ?? 0) + 1);
  return triangles.filter((_, i) => sizes.get(pieces[Math.floor(i / 3)])! >= SMALLEST_PIECE);
}

function createPiece(
  { level, vertices }: Cut,
  side: number,
  place: THREE.Matrix4,
  /** Those that shots come from. */
  weapon: readonly Vertex[] = vertices
): Piece {
  const points = weapon.map(({ point }) => point.clone().applyMatrix4(place));
  // The barrel ends where the weapon reaches furthest ahead
  const muzzle = points.reduce((a, b) => (b.x > a.x ? b : a), new THREE.Vector3(-Infinity, 0, 0));
  const sights = points.reduce((most, { y }) => Math.max(most, y), 0);
  const tops = points.filter(({ y }) => y > sights - 0.012);
  const sightsAside = tops.reduce((sum, { z }) => sum + z, 0) / Math.max(1, tops.length);
  return { level, place, muzzle, sights, sightsAside, side };
}

/** Moves `origin` to the middle and turns `along` to x, with `up` as far up as possible. */
function align(along: THREE.Vector3, up: THREE.Vector3, origin: THREE.Vector3): THREE.Matrix4 {
  const upwards = up.clone().addScaledVector(along, -along.dot(up)).normalize();
  const aside = new THREE.Vector3().crossVectors(along, upwards);
  return new THREE.Matrix4()
    .makeBasis(along, upwards, aside)
    .transpose()
    .multiply(new THREE.Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z));
}

/** Puts the middle of something long into the middle of its space, pointing ahead. */
function straighten(points: readonly THREE.Vector3[]): THREE.Matrix4 {
  const middle = points
    .reduce((sum, point) => sum.add(point), new THREE.Vector3())
    .divideScalar(Math.max(1, points.length));
  // The direction in which it is longest, found by letting its shape pull a line around
  const along = new THREE.Vector3(1, 0, 0);
  const next = new THREE.Vector3();
  const offset = new THREE.Vector3();
  for (let round = 0; round < 12; round++) {
    next.set(0, 0, 0);
    for (const point of points) {
      offset.subVectors(point, middle);
      next.addScaledVector(offset, offset.dot(along));
    }
    if (next.lengthSq() > 0) along.copy(next).normalize();
  }
  if (along.x < 0) along.negate();
  return align(along, new THREE.Vector3(0, 1, 0), middle);
}
