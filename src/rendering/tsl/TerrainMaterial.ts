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
  Fn,
  If,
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
  step,
  struct,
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

type FloatNode = THREE.Node<'float'>;
type Vec2Node = THREE.Node<'vec2'>;
type Vec3Node = THREE.Node<'vec3'>;
type Vec4Node = THREE.Node<'vec4'>;

/** What a material looks like at a point: color with height, and world normal with roughness. */
interface Sample {
  color: Vec4Node;
  surface: Vec4Node;
}

/**
 * Where on the ground a pixel is, and how far it is to the next one. The graphics card
 * cannot work the second part out by itself for textures that only some pixels read.
 */
interface Spot {
  position: Vec3Node;
  right: Vec3Node;
  down: Vec3Node;
  normal: Vec3Node;
  /** 1 for everything there is, 0 for graphics chips that are short of breath. */
  detail: FloatNode;
}

/** Less than this of a material cannot be seen. */
const TRACE = 0.004;

/** Reads one layer where a projection of the ground onto two axes puts it. */
const read = (
  source: THREE.Texture,
  { position, right, down }: Spot,
  project: (at: Vec3Node) => Vec2Node,
  { index }: Layer
): Vec4Node =>
  texture(source, project(position))
    .depth(int(index))
    .grad(project(right), project(down)) as unknown as Vec4Node;

const unpack = (surface: Vec4Node): Vec3Node => surface.xyz.mul(2).sub(1);

const tinted = (color: Vec4Node, [r, g, b]: Tint): Vec4Node =>
  vec4(color.rgb.mul(vec3(r, g, b)), color.a);

/** Bends the shape of the ground by a normal map that lies on top of it. */
const bendFromAbove = (n: Vec3Node, bump: Vec3Node): Vec3Node =>
  vec3(n.x.add(bump.x), n.y.mul(bump.z), n.z.sub(bump.y));

function sampleFromAbove(spot: Spot, layer: Layer, size: number): Sample {
  const project = (at: Vec3Node): Vec2Node => at.xz.div(size).mul(vec2(1, -1));
  const surface = read(layer.textures.surface, spot, project, layer);
  return {
    color: tinted(read(layer.textures.color, spot, project, layer), layer.tint),
    surface: vec4(bendFromAbove(spot.normal, unpack(surface)), surface.a),
  };
}

/** The same material twice, the second one larger and turned by about 37 degrees. */
function sampleGround(spot: Spot, layer: Layer, blend: FloatNode): Sample {
  const near = (at: Vec3Node): Vec2Node => vec2(at.x, at.z.negate()).div(GROUND_SIZE);
  const wide = ({ x, z }: Vec3Node): Vec2Node =>
    vec2(x.mul(0.8).sub(z.mul(0.6)), x.mul(0.6).add(z.mul(0.8)).negate()).div(WIDE_GROUND_SIZE);
  const color = read(layer.textures.color, spot, near, layer).toVar();
  const surface = read(layer.textures.surface, spot, near, layer).toVar();
  If(blend.mul(spot.detail).greaterThan(0.02), () => {
    color.assign(mix(color, read(layer.textures.color, spot, wide, layer), blend));
    surface.assign(mix(surface, read(layer.textures.surface, spot, wide, layer), blend));
  });
  return {
    color: tinted(color, layer.tint),
    surface: vec4(bendFromAbove(spot.normal, unpack(surface)), surface.a),
  };
}

/** Rock, seen from whichever side it faces, and from above where it is level. */
function sampleRock(spot: Spot, layer: Layer, size: number): Sample {
  const { normal: n } = spot;
  const facing = abs(n);
  const alongX = smoothstep(0.35, 0.65, facing.x.div(facing.x.add(facing.z).add(0.001))).toVar();
  const level = smoothstep(0.55, 0.8, n.y).toVar();
  const color = vec4(0).toVar();
  const surface = vec4(0).toVar();
  const add = (
    share: FloatNode,
    project: (at: Vec3Node) => Vec2Node,
    bend: (bump: Vec3Node) => Vec3Node
  ): void => {
    If(share.greaterThan(0.02), () => {
      const bumps = read(layer.textures.surface, spot, project, layer);
      color.addAssign(read(layer.textures.color, spot, project, layer).mul(share));
      surface.addAssign(vec4(bend(unpack(bumps)), bumps.a).mul(share));
    });
  };
  const side = level.oneMinus();
  add(
    side.mul(alongX.oneMinus()),
    (at) => at.xy.div(size),
    (bump) => vec3(n.x.add(bump.x), n.y.add(bump.y), n.z.mul(bump.z))
  );
  add(
    side.mul(alongX),
    (at) => at.zy.div(size),
    (bump) => vec3(n.x.mul(bump.z), n.y.add(bump.y), n.z.add(bump.x))
  );
  add(
    level,
    (at) => at.xz.div(size).mul(vec2(1, -1)),
    (bump) => bendFromAbove(n, bump)
  );
  return { color: tinted(color, layer.tint), surface };
}

const GroundLook = struct({
  color: 'vec3',
  light: 'vec3',
  normal: 'vec3',
  roughness: 'float',
  metalness: 'float',
});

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
  const near = texture(getNoiseTexture(), xz.div(13)).level(float(1)).toVar();
  const wide = texture(getNoiseTexture(), xz.div(29).add(near.ba.mul(0.05)))
    .level(float(1))
    .toVar();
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
  private readonly uDetail = uniform(1);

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
    const place = positionWorld.xz.div(vec2(mapWidth, mapHeight));
    this.territory.uvNode = place;
    this.overlay.uvNode = place;
    const { r, g, b } = new THREE.Color(chasm.color).multiplyScalar(chasm.brightness);
    const mistColor = vec3(r, g, b);
    const { embers } = tints;

    const ground = Fn(() => {
      const spot: Spot = {
        position: positionWorld.toVar(),
        right: positionWorld.dFdx().toVar(),
        down: positionWorld.dFdy().toVar(),
        normal: normalWorldGeometry.toVar(),
        detail: this.uDetail,
      };
      const { normal } = spot;
      const variation = texture(getNoiseTexture(), positionWorld.xz.div(VARIATION_SIZE)).toVar();
      const territory = this.territory.mul(this.uHasTerritory).toVar();
      const picture = this.overlay.toVar();

      // Ledges are still rock, though something may lie on them. Ramps never are: they are
      // trodden paths, so that everyone can see where to go up
      const steepness = normal.y.oneMinus().add(blends.y.mul(LEDGE_ROCK)).toVar();
      const trodden = blends.y.negate().saturate().toVar();
      const bare = smoothstep(
        0.62,
        0.95,
        blends.x.mul(0.55).add(variation.r.mul(0.5)).add(trodden.mul(0.55))
      ).toVar();
      // Where people and machines come and go, no grass is left
      const wornShare = smoothstep(0.3, 0.62, territory.b.add(variation.a.sub(0.5).mul(0.9)));
      const patchy = max(bare, wornShare).toVar();
      const isCliff = smoothstep(0.14, 0.32, steepness).toVar();
      const isSlope = smoothstep(0.05, 0.13, steepness).toVar();
      const isLevel = isCliff.oneMinus().mul(isSlope.oneMinus()).toVar();

      const parts: [weight: FloatNode, sample: () => Sample][] = [
        [
          isLevel.mul(patchy.oneMinus()),
          () => sampleGround(spot, layer('ground'), smoothstep(0.2, 0.8, variation.g).toVar()),
        ],
        [isLevel.mul(patchy), () => sampleFromAbove(spot, layer('patches'), GROUND_SIZE)],
        [isCliff.oneMinus().mul(isSlope), () => sampleFromAbove(spot, layer('slope'), SLOPE_SIZE)],
        [isCliff, () => sampleRock(spot, layer('cliff'), CLIFF_SIZE)],
      ];
      // Most places are made of one or two of them, and pay for no others
      const found = parts.map(([share, sample]) => {
        const weight = share.toVar();
        const color = vec4(0).toVar();
        const surface = vec4(0).toVar();
        const height = float(0).toVar();
        If(weight.greaterThan(TRACE), () => {
          const looks = sample();
          color.assign(looks.color);
          surface.assign(looks.surface);
          height.assign(weight.add(color.a.mul(0.5).mul(smoothstep(0, 0.05, weight))));
        });
        return { color, surface, height };
      });

      // Whatever sticks out the most wins, softened by the blend depth
      const threshold = found
        .reduce<FloatNode>((highest, { height }) => max(highest, height), float(0))
        .sub(BLEND_DEPTH)
        .toVar();
      const total = float(1e-4).toVar();
      const mixed = vec4(0).toVar();
      const surface = vec4(0).toVar();
      for (const part of found) {
        const share = max(part.height.sub(threshold), 0).mul(step(TRACE, part.height)).toVar();
        total.addAssign(share);
        mixed.addAssign(part.color.mul(share));
        surface.addAssign(part.surface.mul(share));
      }
      mixed.divAssign(total);
      surface.divAssign(total);

      const brightness = variation.b.sub(0.5).mul(0.35).add(1).mul(trodden.mul(0.3).oneMinus());
      const color = mixed.rgb.mul(brightness).toVar();
      If(isPlatform.greaterThan(TRACE), () => {
        const metal = sampleFromAbove(spot, platform, PLATFORM_SIZE);
        color.assign(mix(color, metal.color.rgb, isPlatform));
        surface.assign(mix(surface, metal.surface, isPlatform));
      });
      color.mulAssign(attribute<'vec3'>('color', 'vec3'));

      const roughness = surface.a.toVar();
      const metalness = isPlatform.mul(0.7).toVar();
      const light = vec3(0).toVar();
      const bent = surface.xyz.toVar();

      // Glows a little, to be read in the shade too
      const deep = blends.z.mul(blends.z).toVar();
      const drift = positionWorld.xz.div(38).add(vec2(time.mul(0.006), time.mul(-0.004)));
      const getBillows = (): FloatNode => {
        const { r: noise } = texture(getNoiseTexture(), drift).level(float(0));
        return noise.mul(noise);
      };
      If(deep.greaterThan(TRACE), () => {
        light.addAssign(mistColor.mul(deep.mul(deep)).mul(getBillows().mul(1.7).add(0.15)));
        color.mulAssign(deep.mul(0.96).oneMinus());
      });
      if (embers) {
        // Only the deepest cracks, or a battle would drown in light from below
        If(bare.mul(isLevel).greaterThan(TRACE), () => {
          const gaps = smoothstep(0.3, 0.06, found[1].color.a).pow(1.5);
          light.addAssign(
            vec3(...embers)
              .mul(gaps.mul(bare).mul(isLevel).mul(isPlatform.oneMinus()).mul(trodden.oneMinus()))
              .mul(getBillows().mul(3.4))
          );
        });
      }
      If(territory.r.greaterThan(0.001), () => {
        const growth = getGrowth(territory.r);
        const { share } = growth;
        color.assign(mix(color, growth.color.mul(deep.mul(0.96).oneMinus()), share));
        light.assign(light.mul(share.oneMinus()).add(growth.light));
        roughness.assign(mix(roughness, growth.roughness, share));
        metalness.mulAssign(share.oneMinus());
        bent.assign(mix(bent, normal.add(bent.mul(0.35)).add(growth.bump), share));
      });
      If(territory.g.greaterThan(0.001), () => {
        light.addAssign(getPower(territory.g));
      });
      const painted = picture.a.mul(this.uOverlayStrength).toVar();
      color.assign(mix(color, picture.rgb.mul(0.4), painted));
      light.addAssign(picture.rgb.mul(painted).mul(0.25));

      return GroundLook(color, light, normalize(bent), roughness, metalness);
    })();

    this.material.colorNode = ground.get('color') as Vec3Node;
    this.material.emissiveNode = ground.get('light') as Vec3Node;
    this.material.roughnessNode = ground.get('roughness') as FloatNode;
    this.material.metalnessNode = ground.get('metalness') as FloatNode;
    this.material.normalNode = transformDirection(
      cameraViewMatrix,
      ground.get('normal') as Vec3Node
    );
  }

  /** Leaves out what costs a lot and shows little, for graphics chips that need it. */
  public setDetail(isFull: boolean): void {
    this.uDetail.value = isFull ? 1 : 0;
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
