/**
 * TerrainMaterial - The ground, made of scanned materials.
 *
 * How steep the ground is decides what it is made of, and the height map of each
 * material decides where exactly one ends and the next begins, so that sand
 * collects between stones instead of fading over them. Level ground is projected
 * from above and mixed from two sizes and angles, which hides the repetition.
 * Cliffs are projected from the sides.
 *
 * Vertex attributes: `aPlatform` (1 on metal platforms), `aBlend` (0-1, patches of
 * bare earth, how far within a cliff or, below 0, on a ramp, and how deep in a chasm) and `color` (a tint).
 */

import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraViewMatrix,
  float,
  int,
  max,
  mix,
  normalWorldGeometry,
  normalize,
  positionWorld,
  smoothstep,
  texture,
  time,
  transformDirection,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { BiomeType } from '@/rendering/Biomes';
import { getNoiseTexture } from '../effects/noiseTexture';
import { getGroundTextures, GROUND_LAYER, type GroundTextures } from '../groundTextures';

/** Meters covered by one repetition of a texture. */
const GROUND_SIZE = 6;
const WIDE_GROUND_SIZE = 17;
const SLOPE_SIZE = 7;
const CLIFF_SIZE = 9;
const PLATFORM_SIZE = 5;
/** Size of the patches in which the ground is a little brighter or darker. */
const VARIATION_SIZE = 90;

/** How much steeper level parts of a cliff count. */
const LEDGE_ROCK = 0.22;

/** How sharply one material ends where the next begins. */
const BLEND_DEPTH = 0.22;

/** Brings a scan to the brightness and color the biome calls for. */
type Tint = readonly [r: number, g: number, b: number];

interface BiomeGround {
  ground: Tint;
  patches: Tint;
  slope: Tint;
  cliff: Tint;
  /** Light from below, where the patches have gaps. */
  embers?: Tint;
}

const tint = (r: number, g = r, b = r): Tint => [r, g, b];

const GROUNDS: Record<BiomeType, BiomeGround> = {
  grassland: {
    ground: tint(1.15, 1.2, 1.1),
    patches: tint(0.74, 0.8, 0.84),
    slope: tint(0.62, 0.62, 0.55),
    cliff: tint(2.4),
  },
  desert: {
    ground: tint(0.95),
    patches: tint(0.95),
    slope: tint(1.6),
    cliff: tint(2),
  },
  frozen: {
    ground: tint(0.62),
    patches: tint(0.6),
    slope: tint(0.55),
    cliff: tint(2),
  },
  volcanic: {
    ground: tint(0.42, 0.56, 0.74),
    patches: tint(0.7, 0.85, 1.05),
    slope: tint(0.8, 0.7, 0.65),
    cliff: tint(2, 1.8, 1.7),
    embers: tint(1, 0.2, 0.03),
  },
  void: {
    ground: tint(0.62, 0.56, 0.86),
    patches: tint(1.1, 0.95, 1.55),
    slope: tint(4, 3.4, 5.6),
    cliff: tint(7, 4.6, 7.4),
  },
  jungle: {
    ground: tint(1.25, 1.15, 1.1),
    patches: tint(0.36, 0.52, 0.34),
    slope: tint(1),
    cliff: tint(0.8),
  },
  ocean: {
    ground: tint(0.62),
    patches: tint(0.95),
    slope: tint(2),
    cliff: tint(1.6),
  },
};
const PLATFORM = tint(1.9, 2, 2.2);

interface Layer {
  textures: GroundTextures;
  index: number;
  tint: Tint;
}

type Vec2Node = THREE.Node<'vec2'>;
type Vec3Node = THREE.Node<'vec3'>;
type Vec4Node = THREE.Node<'vec4'>;

/** What a material looks like at a point: color with height, and world normal with roughness. */
interface Sample {
  color: Vec4Node;
  surface: Vec4Node;
}

const read = (source: THREE.Texture, coordinate: Vec2Node, { index }: Layer): Vec4Node =>
  texture(source, coordinate).depth(int(index)) as unknown as Vec4Node;

const unpack = (surface: Vec4Node): Vec3Node => surface.xyz.mul(2).sub(1);

const tinted = (color: Vec4Node, [r, g, b]: Tint): Vec4Node =>
  vec4(color.rgb.mul(vec3(r, g, b)), color.a);

/** Bends the shape of the ground by a normal map that lies on top of it. */
const bendFromAbove = (bump: Vec3Node): Vec3Node => {
  const n = normalWorldGeometry;
  return vec3(n.x.add(bump.x), n.y.mul(bump.z), n.z.sub(bump.y));
};

function sampleFromAbove(layer: Layer, size: number): Sample {
  const coordinate = positionWorld.xz.div(size).mul(vec2(1, -1));
  const surface = read(layer.textures.surface, coordinate, layer);
  return {
    color: tinted(read(layer.textures.color, coordinate, layer), layer.tint),
    surface: vec4(bendFromAbove(unpack(surface)), surface.a),
  };
}

/** The same material twice, the second one larger and turned by about 37 degrees. */
function sampleGround(layer: Layer, blend: THREE.Node<'float'>): Sample {
  const { x, z } = positionWorld;
  const near = vec2(x, z.negate()).div(GROUND_SIZE);
  const wide = vec2(x.mul(0.8).sub(z.mul(0.6)), x.mul(0.6).add(z.mul(0.8)).negate()).div(
    WIDE_GROUND_SIZE
  );
  const surface = mix(
    read(layer.textures.surface, near, layer),
    read(layer.textures.surface, wide, layer),
    blend
  );
  return {
    color: tinted(
      mix(read(layer.textures.color, near, layer), read(layer.textures.color, wide, layer), blend),
      layer.tint
    ),
    surface: vec4(bendFromAbove(unpack(surface)), surface.a),
  };
}

function sampleFromSides(layer: Layer, size: number): Sample {
  const n = normalWorldGeometry;
  const facing = abs(n);
  const weight = smoothstep(0.35, 0.65, facing.x.div(facing.x.add(facing.z).add(0.001))).toVar();
  const alongX: Vec2Node = positionWorld.zy.div(size);
  const alongZ: Vec2Node = positionWorld.xy.div(size);
  const surfaceX = read(layer.textures.surface, alongX, layer);
  const surfaceZ = read(layer.textures.surface, alongZ, layer);
  const bumpX = unpack(surfaceX);
  const bumpZ = unpack(surfaceZ);
  const normal = mix(
    vec3(n.x.add(bumpZ.x), n.y.add(bumpZ.y), n.z.mul(bumpZ.z)),
    vec3(n.x.mul(bumpX.z), n.y.add(bumpX.y), n.z.add(bumpX.x)),
    weight
  );
  return {
    color: tinted(
      mix(
        read(layer.textures.color, alongZ, layer),
        read(layer.textures.color, alongX, layer),
        weight
      ),
      layer.tint
    ),
    surface: vec4(normal, mix(surfaceZ.a, surfaceX.a, weight)),
  };
}

/** Rock from all directions: its level parts would be smeared if seen from the side. */
function sampleRock(layer: Layer, size: number): Sample {
  const sides = sampleFromSides(layer, size);
  const top = sampleFromAbove(layer, size);
  const isLevel = smoothstep(0.55, 0.8, normalWorldGeometry.y).toVar();
  return {
    color: mix(sides.color, top.color, isLevel),
    surface: mix(sides.surface, top.surface, isLevel),
  };
}

interface Growth {
  share: THREE.Node<'float'>;
  color: Vec3Node;
  light: Vec3Node;
  roughness: THREE.Node<'float'>;
  bump: Vec3Node;
}

const POWER_COLOR = vec3(0.08, 0.75, 0.65);

/** Wet flesh with thick veins, which creeps forward in fingers. */
function getGrowth(depth: THREE.Node<'float'>): Growth {
  const { xz } = positionWorld;
  const near = texture(getNoiseTexture(), xz.div(13)).toVar();
  const wide = texture(getNoiseTexture(), xz.div(29).add(near.ba.mul(0.05))).toVar();
  // The finger pattern is strongest at the edge and leaves no holes further in
  const reach = depth.mul(1.7).add(wide.g.sub(0.5).mul(1.1)).add(near.r.sub(0.5).mul(0.45));
  const share = smoothstep(0.3, 0.42, reach)
    .mul(smoothstep(0, 0.06, depth))
    .toVar();
  const vein = smoothstep(0.05, 0, abs(wide.r.sub(0.5))).toVar();
  const fine = smoothstep(0.06, 0, abs(near.g.sub(0.5))).toVar();
  const flesh = mix(vec3(0.022, 0.009, 0.016), vec3(0.07, 0.022, 0.034), near.b);
  const color = mix(
    mix(flesh, vec3(0.2, 0.075, 0.07), fine.mul(0.5)),
    vec3(0.24, 0.1, 0.085),
    vein.mul(0.8)
  );
  const rim = smoothstep(0.3, 0.42, reach).mul(smoothstep(0.75, 0.42, reach));
  const beat = time.mul(1.2).sub(depth.mul(4)).add(wide.a.mul(9)).sin().mul(0.5).add(0.5);
  return {
    share,
    color: color.mul(rim.mul(0.7).add(1)),
    light: vec3(0.32, 0.5, 0.04).mul(vein.mul(vein)).mul(beat).mul(share).mul(0.28),
    roughness: mix(float(0.62), float(0.3), near.r),
    bump: vec3(near.r.sub(near.b), 0, near.g.sub(near.a)).mul(0.55),
  };
}

/** A bright line around a power field, and a faint glow within it. */
function getPower(depth: THREE.Node<'float'>): Vec3Node {
  const line = smoothstep(0.12, 0.36, depth).mul(smoothstep(0.62, 0.38, depth));
  const grid = max(
    smoothstep(0.46, 0.5, abs(positionWorld.x.fract().sub(0.5))),
    smoothstep(0.46, 0.5, abs(positionWorld.z.fract().sub(0.5)))
  );
  const inside = smoothstep(0.2, 0.6, depth).mul(grid.mul(0.13).add(0.035));
  return POWER_COLOR.mul(line.mul(0.7).add(inside));
}

export class TSLTerrainMaterial {
  public readonly material = new THREE.MeshStandardNodeMaterial();
  private readonly overlayTexture = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  /** Pictures that take its place are sampled the same way, whatever they ask for. */
  private readonly noTerritory = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  private readonly overlay = texture(this.overlayTexture);
  private readonly uOverlayStrength = uniform(0);
  private readonly territory = texture(this.noTerritory);
  private readonly uHasTerritory = uniform(0);

  constructor(
    biome: BiomeType,
    mapWidth: number,
    mapHeight: number,
    chasm: { color: number; brightness: number }
  ) {
    this.noTerritory.magFilter = this.noTerritory.minFilter = THREE.LinearFilter;
    const textures = getGroundTextures(biome);
    const tints = GROUNDS[biome];
    const layer = (name: 'ground' | 'patches' | 'slope' | 'cliff'): Layer => ({
      textures,
      index: GROUND_LAYER[name],
      tint: tints[name],
    });
    const platform: Layer = { textures, index: GROUND_LAYER.platform, tint: PLATFORM };

    const blends = attribute<'vec3'>('aBlend', 'vec3');
    const isPlatform = attribute<'float'>('aPlatform', 'float');

    // Ledges are still rock, though something may lie on them. Ramps never are: they are
    // trodden paths, so that everyone can see where to go up
    const steepness = normalWorldGeometry.y.oneMinus().add(blends.y.mul(LEDGE_ROCK)).toVar();
    const trodden = blends.y.negate().saturate();
    const variation = texture(getNoiseTexture(), positionWorld.xz.div(VARIATION_SIZE)).toVar();
    const bare = smoothstep(
      0.62,
      0.95,
      blends.x.mul(0.55).add(variation.r.mul(0.5)).add(trodden.mul(0.55))
    );
    // Where people and machines come and go, no grass is left
    this.territory.uvNode = positionWorld.xz.div(vec2(mapWidth, mapHeight));
    const worn = this.territory.b.mul(this.uHasTerritory).toVar();
    const wornShare = smoothstep(0.3, 0.62, worn.add(variation.a.sub(0.5).mul(0.9)));
    const isCliff = smoothstep(0.14, 0.32, steepness);
    const isSlope = smoothstep(0.05, 0.13, steepness);
    const isLevel = isCliff.oneMinus().mul(isSlope.oneMinus());

    const samples = [
      sampleGround(layer('ground'), smoothstep(0.2, 0.8, variation.g)),
      sampleFromAbove(layer('patches'), GROUND_SIZE),
      sampleFromAbove(layer('slope'), SLOPE_SIZE),
      sampleRock(layer('cliff'), CLIFF_SIZE),
    ];
    const weights = [
      isLevel.mul(max(bare, wornShare).oneMinus()),
      isLevel.mul(max(bare, wornShare)),
      isCliff.oneMinus().mul(isSlope),
      isCliff,
    ];

    // Whatever sticks out the most wins, softened by the blend depth
    const heights = samples.map(({ color }, index) =>
      weights[index].add(color.a.mul(0.5).mul(smoothstep(float(0), 0.05, weights[index]))).toVar()
    );
    const threshold = heights
      .reduce<THREE.Node<'float'>>((a, b) => max(a, b), float(0))
      .sub(BLEND_DEPTH);
    const shares = heights.map((height) => max(height.sub(threshold), 0).toVar());
    const total = shares.reduce<THREE.Node<'float'>>((a, b) => a.add(b), float(1e-4)).toVar();
    const combine = (parts: Vec4Node[]): Vec4Node =>
      parts
        .map((part, index) => part.mul(shares[index]))
        .reduce((a, b) => a.add(b))
        .div(total);

    const metal = sampleFromAbove(platform, PLATFORM_SIZE);
    const brightness = variation.b.sub(0.5).mul(0.35).add(1).mul(trodden.mul(0.3).oneMinus());
    const color = combine(samples.map((sample) => sample.color)).rgb.mul(brightness);
    const surface = mix(
      combine(samples.map((sample) => sample.surface)),
      metal.surface,
      isPlatform
    ).toVar();

    const place = positionWorld.xz.div(vec2(mapWidth, mapHeight));
    this.overlay.uvNode = place;
    const growth = getGrowth(this.territory.r.mul(this.uHasTerritory));
    const power = getPower(this.territory.g.mul(this.uHasTerritory));
    const overlayShare = this.overlay.a.mul(this.uOverlayStrength).toVar();
    const lit = mix(color, metal.color.rgb, isPlatform).mul(attribute<'vec3'>('color', 'vec3'));
    // Glows a little, to be read in the shade too
    const deep = blends.z.mul(blends.z);
    const { r, g, b } = new THREE.Color(chasm.color).multiplyScalar(chasm.brightness);
    const drift = positionWorld.xz.div(38).add(vec2(time.mul(0.006), time.mul(-0.004)));
    const billows = texture(getNoiseTexture(), drift).r;
    const mist = vec3(r, g, b).mul(deep.mul(deep)).mul(billows.mul(billows).mul(1.7).add(0.15));
    this.material.colorNode = mix(
      mix(lit, growth.color, growth.share).mul(deep.mul(0.96).oneMinus()),
      this.overlay.rgb.mul(0.4),
      overlayShare
    );
    // Only the deepest cracks, or a battle would drown in light from below
    const gaps = smoothstep(0.3, 0.06, samples[1].color.a).pow(1.5);
    const [red, green, blue] = tints.embers ?? [0, 0, 0];
    const embers = vec3(red, green, blue)
      .mul(gaps.mul(bare).mul(isLevel).mul(isPlatform.oneMinus()).mul(trodden.oneMinus()))
      .mul(billows.mul(billows).mul(3.4));
    this.material.emissiveNode = this.overlay.rgb
      .mul(overlayShare)
      .mul(0.25)
      .add(mist)
      .add(embers.mul(growth.share.oneMinus()))
      .add(growth.light)
      .add(power);
    this.material.roughnessNode = mix(surface.a, growth.roughness, growth.share);
    this.material.metalnessNode = isPlatform.mul(0.7).mul(growth.share.oneMinus());
    const normal = mix(
      surface.xyz,
      normalWorldGeometry.add(surface.xyz.mul(0.35)).add(growth.bump),
      growth.share
    );
    this.material.normalNode = transformDirection(cameraViewMatrix, normalize(normal));
  }

  /** Paints a picture of the whole map onto the ground. */
  public setOverlay(picture: THREE.Texture | null, strength = 1): void {
    this.overlay.value = picture ?? this.overlayTexture;
    this.uOverlayStrength.value = picture ? strength : 0;
  }

  public setTerritory(picture: THREE.Texture | null): void {
    this.territory.value = picture ?? this.noTerritory;
    this.uHasTerritory.value = picture ? 1 : 0;
  }

  public dispose(): void {
    this.overlayTexture.dispose();
    this.noTerritory.dispose();
    this.material.dispose();
  }
}
