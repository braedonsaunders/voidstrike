import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraPosition,
  dot,
  float,
  interleavedGradientNoise,
  ivec2,
  luminance,
  mix,
  normalLocal,
  normalView,
  positionGeometry,
  positionLocal,
  positionPrevious,
  positionViewDirection,
  positionWorld,
  screenCoordinate,
  smoothstep,
  texture,
  textureLoad,
  uint,
  uniform,
  varying,
  vec3,
  vec4,
} from 'three/tsl';
import type { Gait, ModelSize } from '@/data/models';
import { getNoiseTexture } from '../effects/noiseTexture';
import { needsMotion } from '../motion';
import type { BakedAnimation } from './BakedAnimation';
import { deformCreature } from './gait';

/**
 * What `ModelBatch` has to provide for every instance, as groups of four values:
 * the first three rows of its matrix and what it plays, the same for the previous
 * frame, and its state and owner.
 */
export const INSTANCE_SLOTS = [
  'aRow0',
  'aRow1',
  'aRow2',
  'aPlay',
  'aOldRow0',
  'aOldRow1',
  'aOldRow2',
  'aOldPlay',
  'aState',
  'aTeam',
] as const;

type InstanceSlot = (typeof INSTANCE_SLOTS)[number];

const slot = (name: InstanceSlot): THREE.Node<'vec4'> => attribute<'vec4'>(name, 'vec4');

export interface ModelMaps {
  /** Color. Where the alpha channel is dark, the owner's color replaces it. */
  color: THREE.Texture | null;
  normal: THREE.Texture | null;
  /** Glow, roughness and metalness, in the red, green and blue channels. */
  surface: THREE.Texture | null;
}

export interface ModelLook {
  /** Brightness of the parts that glow. */
  glow: number;
  /** Glow changes this much, this many times per second. */
  pulse?: { amount: number; speed: number };
  /** Lets light shine through, for leaves and crystals. */
  translucency?: number;
  /** Bends with the wind, in meters at a height of ten meters. */
  sway?: number;
  tint?: THREE.Color;
  /** For creatures and living buildings. */
  life?: { gait?: Gait; breath?: number; size: ModelSize };
}

/** Small things have to stand out from the ground they are on. */
const BRIGHTNESS = 1.35;
const REVEAL_COLOR = vec3(1, 0.5, 0.12);
const SHIELD_COLOR = vec3(0.1, 0.9, 1);

const uTime = uniform(0);
const uOldTime = uniform(0);

/** Moves everything that pulses or sways. Call once per frame. */
export function updateModelTime(deltaSeconds: number): void {
  uOldTime.value = uTime.value;
  uTime.value += deltaSeconds;
}

/**
 * ModelMaterial - Draws every unit, building and piece of scenery.
 *
 * What differs between two instances comes from attributes, so that all of a
 * kind are one draw call, no matter who owns them or what state they are in:
 *
 * - state x: height in the world up to which the model has been built
 * - state y: 1 for a hologram in the color given as team color
 * - state z: damage, 0-1. For a hologram, the height from which on it is shown
 * - state w: adds light, for a short flash when hit. Below 0, a shield lights up
 * - team: the owner's color, and in w how much of it to use
 */
export class ModelMaterial extends THREE.MeshStandardNodeMaterial {
  private sway = 0;
  private readonly life: ModelLook['life'];

  constructor(
    maps: ModelMaps,
    look: ModelLook,
    private readonly animation: BakedAnimation | null = null,
    /** Drawn by a `ModelBatch`. Otherwise it is scenery, which has neither state nor owner. */
    private readonly isBatched = true
  ) {
    super();
    this.life = look.life;
    this.buildNodes(maps, look);
    if (isBatched) {
      // Only for shadows, which are drawn with another material that takes this over
      this.positionNode = Fn(() => {
        placeInstance(animation, look.life)();
        return positionLocal;
      }, 'vec3')();
    }
  }

  private buildNodes(maps: ModelMaps, look: ModelLook): void {
    const texel = maps.color ? texture(maps.color) : vec4(0.6, 0.6, 0.62, 1);
    const surface = maps.surface ? texture(maps.surface) : vec4(0, 0.7, 0.1, 1);
    const tint = look.tint ?? new THREE.Color(1, 1, 1);
    const plain = texel.rgb.mul(vec3(tint.r, tint.g, tint.b)).mul(BRIGHTNESS);
    let color: THREE.Node<'vec3'> = plain;
    let light: THREE.Node<'vec3'> = plain.mul(surface.r).mul(look.glow);
    let roughness: THREE.Node<'float'> = surface.g.clamp(0.18, 1);
    let metalness: THREE.Node<'float'> = surface.b;

    if (look.pulse) {
      const { amount, speed } = look.pulse;
      const phase = positionWorld.x.add(positionWorld.z).mul(0.13);
      light = light.mul(
        uTime
          .mul(speed * Math.PI * 2)
          .add(phase)
          .sin()
          .mul(amount)
          .add(1)
      );
    }

    if (this.isBatched) {
      const state = varying(slot('aState'));
      const team = varying(slot('aTeam'));

      // The paint keeps its wear and shading, and only changes its color
      const paint = team.rgb.mul(luminance(texel.rgb).mul(3.4).add(0.22));
      color = mix(plain, paint, texel.a.oneMinus().mul(team.w));

      const isGhost = state.y;
      const damage = state.z.mul(isGhost.oneMinus());

      // Soot spreads with damage, and the worst of it still smoulders
      const grime = texture(getNoiseTexture(), positionLocal.xz.add(positionLocal.y).mul(0.23));
      const soot = smoothstep(damage.oneMinus(), damage.oneMinus().add(0.3), grime.r)
        .mul(smoothstep(0, 0.15, damage))
        .toVar();
      // Creatures bleed instead of burning
      const isAlive = look.life !== undefined;
      const wound = isAlive ? vec3(0.055, 0.008, 0.012) : color.mul(0.13);
      color = mix(color, wound, soot);
      roughness = mix(roughness, float(isAlive ? 0.25 : 0.95), soot);
      metalness = metalness.mul(soot.oneMinus());
      const embers = smoothstep(0.72, 0.9, grime.g)
        .mul(soot)
        .mul(smoothstep(0.45, 0.9, damage))
        .mul(isAlive ? 0 : 1);
      light = light.add(vec3(1, 0.22, 0.04).mul(embers).mul(3));

      const front = state.x.sub(positionWorld.y);
      const isMoving = smoothstep(500, 400, state.x);
      light = light.add(
        REVEAL_COLOR.mul(smoothstep(0.14, 0, front))
          .mul(6)
          .mul(isMoving)
      );

      // Seen through a cloak or as a plan, only outlines remain
      const rim = dot(normalView, positionViewDirection).saturate().oneMinus().pow(2.2);
      const scan = positionWorld.y.mul(9).sub(uTime.mul(1.6)).sin().mul(0.5).add(0.5);
      const hologram = team.rgb.mul(rim.mul(2.4).add(scan.mul(0.25)).add(0.12));
      color = mix(color, vec3(0.01), isGhost);
      const shield = SHIELD_COLOR.mul(rim.mul(5).add(0.5)).mul(state.w.negate().max(0));
      light = mix(light, hologram, isGhost).add(state.w.max(0).mul(0.6)).add(shield);

      // Scattered holes instead of transparency, which the temporal filter smooths over
      const cover = mix(float(1), rim.mul(0.75).add(0.22), isGhost);
      this.maskNode = front
        .greaterThan(0)
        .and(isGhost.lessThan(0.5).or(positionWorld.y.greaterThan(state.z)))
        .and(cover.greaterThan(interleavedGradientNoise(screenCoordinate).mul(0.98)));
      this.maskShadowNode = front.greaterThan(0).and(isGhost.lessThan(0.5));
    }

    if (look.translucency) {
      const towardsSun = positionWorld.sub(cameraPosition).normalize().y.abs();
      light = light.add(plain.mul(look.translucency).mul(towardsSun.mul(0.3).add(0.7)));
    }

    this.colorNode = color;
    this.emissiveNode = light;
    this.roughnessNode = roughness;
    this.metalnessNode = metalness;
    if (maps.normal) this.normalMap = maps.normal;
    if (look.sway) {
      this.sway = look.sway;
      this.positionNode = swayed(positionLocal, look.sway, uTime);
    }
  }

  public override setupPosition(builder: THREE.NodeBuilder): THREE.Node<'vec3'> {
    if (this.isBatched) {
      placeInstance(this.animation, this.life)();
      return positionLocal;
    }
    const position = super.setupPosition(builder) as THREE.Node<'vec3'>;
    if (this.sway && needsMotion(builder)) {
      positionPrevious.assign(swayed(positionPrevious, this.sway, uOldTime));
    }
    return position;
  }
}

function swayed(
  position: THREE.Node<'vec3'>,
  strength: number,
  time: THREE.Node<'float'>
): THREE.Node<'vec3'> {
  return Fn(() => {
    const height = positionGeometry.y.max(0).div(10);
    const bend = height.mul(height).mul(strength);
    const phase = position.x.mul(0.21).add(position.z.mul(0.17));
    const gust = time
      .mul(1.1)
      .add(phase)
      .sin()
      .add(time.mul(2.3).add(phase.mul(2)).sin().mul(0.4));
    return position.add(vec3(gust.mul(bend), 0, gust.mul(bend).mul(0.6)));
  }, 'vec3')();
}

type Rows = readonly [THREE.Node<'vec4'>, THREE.Node<'vec4'>, THREE.Node<'vec4'>];

const transform = ([x, y, z]: Rows, vector: THREE.Node<'vec4'>): THREE.Node<'vec3'> =>
  vec3(dot(x, vector), dot(y, vector), dot(z, vector));

/** Poses a vertex and puts it where its instance is, now and in the previous frame. */
function placeInstance(animation: BakedAnimation | null, life: ModelLook['life']) {
  return Fn((builder: THREE.NodeBuilder) => {
    const vertex = vec4(positionLocal, 1).toVar();
    const direction = vec4(normalLocal, 0).toVar();
    const place: Rows = [slot('aRow0'), slot('aRow1'), slot('aRow2')];
    const pose = animation && getPose(animation, slot('aPlay'));
    const posed = pose
      ? vec4(transform(pose, vertex), 1).toVar()
      : live(vertex, slot('aPlay'), uTime, life);
    const turned = pose ? vec4(transform(pose, direction), 0) : direction;
    positionLocal.assign(transform(place, posed));
    normalLocal.assign(transform(place, turned).normalize());

    if (!needsMotion(builder)) return;
    const oldPlace: Rows = [slot('aOldRow0'), slot('aOldRow1'), slot('aOldRow2')];
    const oldPose = animation && getPose(animation, slot('aOldPlay'));
    const oldPosed = oldPose
      ? vec4(transform(oldPose, vertex), 1)
      : live(vertex, slot('aOldPlay'), uOldTime, life);
    positionPrevious.assign(transform(oldPlace, oldPosed));
  }, 'void');
}

/** Moves something that lives without having a skeleton. */
function live(
  vertex: THREE.Node<'vec4'>,
  play: THREE.Node<'vec4'>,
  time: THREE.Node<'float'>,
  life: ModelLook['life']
): THREE.Node<'vec4'> {
  if (life?.gait) return vec4(deformCreature(vertex.xyz, play, life.gait, life.size), 1);
  if (!life?.breath) return vertex;
  const share = positionGeometry.y.div(life.size.height);
  // Each one at its own pace, and never all of it at once
  const phase = time.mul(1.5).add(slot('aRow0').w).sub(share.mul(2.5));
  const swell = phase.sin().mul(life.breath).mul(share).add(1);
  return vec4(vertex.x.mul(swell), vertex.y, vertex.z.mul(swell), 1);
}

/**
 * Mixes the matrices of the bones that hold a vertex. They are stored in a texture,
 * one row per frame. `play` has the rows of the two clips that are playing and how
 * much of the second one is left.
 */
function getPose({ poses }: BakedAnimation, play: THREE.Node<'vec4'>): Rows {
  const bones = attribute<'uvec4'>('skinIndex', 'uvec4');
  const weights = attribute<'vec4'>('skinWeight', 'vec4');
  const fetch = (row: THREE.Node<'float'>, column: THREE.Node<'uint'>): THREE.Node<'vec4'> =>
    textureLoad(poses, ivec2(column.toInt(), row.toInt())) as unknown as THREE.Node<'vec4'>;

  const rows = [vec4(0).toVar(), vec4(0).toVar(), vec4(0).toVar()] as const;
  for (const axis of ['x', 'y', 'z', 'w'] as const) {
    rows.forEach((total, row) => {
      const column = uint(bones[axis]).mul(3).add(row);
      const first = mix(fetch(play.x, column), fetch(play.x.add(1), column), play.x.fract());
      const second = fetch(play.y, column);
      total.addAssign(mix(first, second, play.z).mul(weights[axis]));
    });
  }
  return rows;
}
