import * as THREE from 'three/webgpu';
import { color as colorNode, float, uniform } from 'three/tsl';
import type { HandsView } from '@/data/pilotViews';
import { RENDER_ORDER } from '@/data/rendering.config';
import { ClipPlayer, type BakedAnimation } from '@/rendering/models/BakedAnimation';
import { ModelBatch } from '@/rendering/models/ModelBatch';
import { getModel, type Model, type ModelLevel } from '@/rendering/models/ModelLibrary';

/** Close to the eyes, so that it does not stick in walls. Looks the same from there. */
const CLOSENESS = 0.42;
const SWAY = 0.00011;
const MOST_SWAY = 0.055;
const SWAY_SECONDS = 0.07;
const KICK_SECONDS = 0.075;
const RAISE_SECONDS = 0.12;
const STRIKE_SECONDS = 0.36;
/** Vertices that mostly move with the arms belong to them. */
const MOSTLY = 0.4;
/** In triangles. */
const SMALLEST_PIECE = 60;
const BLADE_LENGTH = 0.78;

const HELD_UP = 'shoot';
const RELAXED = 'idle';

const MODEL_TO_VIEW = new THREE.Matrix4().makeRotationY(Math.PI / 2);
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
  private readonly uBlade = uniform(new THREE.Color());
  private shown: { piece: Piece; batch: ModelBatch }[] = [];
  private player: ClipPlayer | null = null;
  private hands: HandsView | null = null;
  private modelId = '';
  private kick = 0;
  /** Seconds since the last blow, and with which hand. */
  private strike = Infinity;
  private striking = 1;
  private raise = 0;
  private readonly sway = new THREE.Vector2();
  /** Of the barrels, in the world. */
  private readonly ends: THREE.Vector3[] = [];
  private shots = 0;

  constructor(private readonly scene: THREE.Scene) {
    const light = new THREE.MeshBasicNodeMaterial();
    light.colorNode = colorNode(this.uBlade).mul(float(5));
    for (const blade of this.blades) {
      blade.material = light;
      blade.visible = false;
      scene.add(blade);
    }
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
    this.raise = 1;
  }

  public hide(): void {
    for (const { batch } of this.shown) batch.dispose();
    for (const blade of this.blades) blade.visible = false;
    this.shown = [];
    this.modelId = '';
  }

  /** `strength` is 1 for a rifle. */
  public shoot(strength: number): void {
    this.kick = Math.min(2.2, this.kick + strength);
    this.strike = 0;
    this.striking *= -1;
    this.shots++;
  }

  public update(camera: THREE.Camera, state: HandsState, seconds: number): void {
    const { hands, player } = this;
    if (this.shown.length === 0 || !hands || !player) return;
    const follow = 1 - Math.exp(-seconds / SWAY_SECONDS);
    const limit = (value: number): number => THREE.MathUtils.clamp(value, -MOST_SWAY, MOST_SWAY);
    const calm = 1 - state.zoom * 0.8;
    this.sway.x += (limit(state.turnX * SWAY) * calm - this.sway.x) * follow;
    this.sway.y += (limit(state.turnY * SWAY) * calm - this.sway.y) * follow;
    this.kick *= Math.exp(-seconds / KICK_SECONDS);
    this.raise *= Math.exp(-seconds / RAISE_SECONDS);
    this.strike += seconds;

    const isThroughScope = hands.hasScope === true && state.zoom > 0.5;
    this.shown.forEach(({ piece, batch }, index) => {
      this.hold(piece, hands, state, calm);
      _place
        .copy(camera.matrixWorld)
        .scale(_scale.setScalar(CLOSENESS))
        .multiply(_hold)
        .multiply(MODEL_TO_VIEW);
      (this.ends[index] ??= new THREE.Vector3()).copy(piece.muzzle).applyMatrix4(_place);
      const blade = this.blades[index];
      blade.visible = hands.blade !== undefined;
      blade.matrix.copy(_place);
      blade.matrixWorldNeedsUpdate = true;
      batch.begin();
      if (!isThroughScope) {
        const { color, damage } = state;
        batch.add(_place.multiply(piece.place), { color, damage, player, id: 0 });
      }
      batch.end();
    });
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
    const sights = hands.kind === 'rifle' ? piece.sights : 0;
    _offset.set(
      THREE.MathUtils.lerp(right, hands.aimed[0], aimed) * (side || 1) +
        swing * 0.012 * walk -
        this.sway.x * 0.7,
      THREE.MathUtils.lerp(up, hands.aimed[1] - sights, aimed) -
        Math.abs(swing) * 0.014 * walk +
        this.sway.y * 0.6 -
        this.raise * 0.5 -
        state.jump * 0.05,
      -THREE.MathUtils.lerp(ahead, hands.aimed[2], aimed) +
        (isFist ? swing * 0.05 * walk : this.kick * 0.045)
    );
    _euler.set(
      (isFist ? 0.3 : 0.02 * (1 - aimed) + this.kick * 0.035) -
        this.sway.y * 0.9 -
        this.raise * 0.7,
      (isFist ? 0.28 * side : 0.05 * (1 - aimed)) - this.sway.x * 1.1,
      -this.sway.x * 1.4 + swing * 0.012 * walk
    );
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

  /** Where the last shot left the weapon, in the world and at its real distance. */
  public getMuzzle(camera: THREE.Camera, target: THREE.Vector3): THREE.Vector3 | null {
    const count = this.shown.length;
    if (count === 0) return null;
    const { position } = camera;
    const end = this.ends[this.shots % count];
    return target.copy(end).sub(position).divideScalar(CLOSENESS).add(position);
  }

  public dispose(): void {
    this.hide();
    for (const blade of this.blades) {
      blade.removeFromParent();
      blade.geometry.dispose();
    }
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
  blade.matrixAutoUpdate = false;
  blade.frustumCulled = false;
  return blade;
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
  const sights = Math.max(0, ...points.map(({ y }) => y));
  return { level, place, muzzle, sights, side };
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
