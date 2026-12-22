/* eslint-disable @typescript-eslint/no-explicit-any -- TSL shader nodes use polymorphic types */
/**
 * TSL Terrain Material
 *
 * Blends four textures by slope. Textures are projected in world
 * space: from above for level ground, and from the side for cliffs so that they do
 * not smear. Level ground is sampled at two scales and angles, mixed by the
 * `aBlend` vertex attribute, which hides the repetition.
 *
 * Vertex attributes: `aPlatform` (1 on metal platforms), `aBlend` (0-1) and
 * `color` (a tint).
 */

import * as THREE from 'three';
import {
  Fn,
  vec2,
  vec3,
  float,
  texture,
  positionWorld,
  normalWorldGeometry,
  cameraViewMatrix,
  smoothstep,
  normalize,
  clamp,
  attribute,
  fract,
  step,
  mix,
  abs,
  type ShaderNodeObject,
} from 'three/tsl';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { BiomeType } from '@/rendering/Biomes';

type Node = ShaderNodeObject<any>;

/** Meters that one repetition of a texture covers. */
const GROUND_TILE = 7;
const GROUND_TILE_WIDE = 15;
const CLIFF_TILE = 10;
const PANEL_SIZE = 8;
const NORMAL_STRENGTH = 0.9;

interface BlendWeights {
  ground: Node;
  dirt: Node;
  rock: Node;
  cliff: Node;
  platform: Node;
}

/** What the ground is made of follows from how steep it is. The weights add up to one. */
function getBlendWeights(): BlendWeights {
  const platform = attribute('aPlatform', 'float');
  const natural = platform.oneMinus();
  const steepness = normalWorldGeometry.y.oneMinus();
  const notCliff = smoothstep(float(0.28), float(0.5), steepness).oneMinus();
  const notRock = smoothstep(float(0.1), float(0.28), steepness).oneMinus();
  const patches = smoothstep(float(0.8), float(1), attribute('aBlend', 'float')).mul(0.55);
  const level = natural.mul(notCliff).mul(notRock);
  return {
    ground: level.mul(patches.oneMinus()),
    dirt: level.mul(patches),
    rock: natural.mul(notCliff).mul(notRock.oneMinus()),
    cliff: natural.mul(notCliff.oneMinus()),
    platform,
  };
}

/**
 * Get texture prefixes for a biome
 */
function getBiomeTextures(biome: BiomeType): {
  grass: string;
  dirt: string;
  rock: string;
  cliff: string;
} {
  switch (biome) {
    case 'desert':
      return {
        grass: 'sand',
        dirt: 'desert_dirt',
        rock: 'rock',
        cliff: 'desert_cliff',
      };
    case 'frozen':
      return {
        grass: 'snow',
        dirt: 'ice_rock',
        rock: 'ice_rock',
        cliff: 'ice_cliff',
      };
    case 'volcanic':
      return {
        grass: 'ash',
        dirt: 'basalt',
        rock: 'basalt',
        cliff: 'volcanic_cliff',
      };
    case 'void':
      return {
        grass: 'void_ground',
        dirt: 'void_rock',
        rock: 'void_rock',
        cliff: 'void_cliff',
      };
    case 'jungle':
      return {
        grass: 'jungle_floor',
        dirt: 'dirt',
        rock: 'mossy_rock',
        cliff: 'jungle_cliff',
      };
    case 'ocean':
      return {
        grass: 'sand', // Sandy beach
        dirt: 'desert_dirt', // Wet sand
        rock: 'rock', // Coastal rock
        cliff: 'cliff', // Cliff face
      };
    case 'grassland':
    default:
      return {
        grass: 'grass',
        dirt: 'dirt',
        rock: 'rock',
        cliff: 'cliff',
      };
  }
}

/** Average brightness of each color texture, 0-1. */
const TEXTURE_LUMINANCE: Record<string, number> = {
  ash: 0.101,
  basalt: 0.091,
  cliff: 0.198,
  desert_cliff: 0.148,
  desert_dirt: 0.286,
  dirt: 0.21,
  grass: 0.138,
  ice_cliff: 0.287,
  ice_rock: 0.243,
  jungle_cliff: 0.078,
  jungle_floor: 0.055,
  mossy_rock: 0.107,
  rock: 0.2,
  sand: 0.323,
  snow: 0.47,
  void_cliff: 0.073,
  void_ground: 0.044,
  void_rock: 0.081,
  volcanic_cliff: 0.044,
};

/** How bright the ground should be, so that units stand out from it. */
const TARGET_LUMINANCE: Record<BiomeType, number> = {
  grassland: 0.13,
  desert: 0.24,
  frozen: 0.38,
  volcanic: 0.085,
  void: 0.07,
  jungle: 0.09,
  ocean: 0.24,
};

/** Color that evens out ground that is too busy or too colorful to see units on. */
const GROUND_WASH: Partial<Record<BiomeType, { color: THREE.Color; amount: number }>> = {
  frozen: { color: new THREE.Color(0xd3dde8), amount: 0.6 },
  void: { color: new THREE.Color(0x2e2450), amount: 0.55 },
};

interface TerrainLayer {
  /** Factor that brings the texture to the brightness the biome calls for. */
  gain: number;
  diffuse: THREE.Texture;
  normal: THREE.Texture;
  roughness: THREE.Texture;
}

function loadTexture(name: string, isColor = false): THREE.Texture {
  const loaded = new THREE.TextureLoader().load(`/textures/terrain/${name}.webp`);
  loaded.wrapS = THREE.RepeatWrapping;
  loaded.wrapT = THREE.RepeatWrapping;
  loaded.anisotropy = 8;
  if (isColor) loaded.colorSpace = THREE.SRGBColorSpace;
  return loaded;
}

function loadLayer(name: string, luminance: number): TerrainLayer {
  return {
    gain: Math.min(4, luminance / TEXTURE_LUMINANCE[name]),
    diffuse: loadTexture(`${name}_diffuse`, true),
    normal: loadTexture(`${name}_normal`),
    roughness: loadTexture(`${name}_roughness`),
  };
}

const groundUV = (): Node => positionWorld.xz.div(GROUND_TILE);
/** The same ground turned by about 37 degrees and enlarged. */
const wideGroundUV = (): Node => {
  const { x, z } = positionWorld;
  return vec2(x.mul(0.8).sub(z.mul(0.6)), x.mul(0.6).add(z.mul(0.8))).div(GROUND_TILE_WIDE);
};

/** How much a surface faces along the x axis rather than the z axis. */
const sideWeight = (): Node => {
  const facing = abs(normalWorldGeometry);
  return smoothstep(float(0.35), float(0.65), facing.x.div(facing.x.add(facing.z).add(0.001)));
};
const sideUVx = (): Node => vec2(positionWorld.z, positionWorld.y).div(CLIFF_TILE);
const sideUVz = (): Node => vec2(positionWorld.x, positionWorld.y).div(CLIFF_TILE);

const sampleSides = (map: THREE.Texture): Node =>
  mix(texture(map, sideUVz()), texture(map, sideUVx()), sideWeight()).rgb;

const unpackNormal = (sample: Node): Node =>
  sample.rgb
    .mul(2)
    .sub(1)
    .mul(vec3(NORMAL_STRENGTH, NORMAL_STRENGTH, 1));

/** Bend the surface normal by a normal map that was projected from above. */
const bendFromAbove = (bump: Node): Node => {
  const n = normalWorldGeometry;
  return vec3(n.x.add(bump.x), n.y.mul(bump.z), n.z.add(bump.y));
};

const bendFromSides = (map: THREE.Texture): Node => {
  const n = normalWorldGeometry;
  const alongX = unpackNormal(texture(map, sideUVx()));
  const alongZ = unpackNormal(texture(map, sideUVz()));
  return mix(
    vec3(n.x.add(alongZ.x), n.y.add(alongZ.y), n.z.mul(alongZ.z)),
    vec3(n.x.mul(alongX.z), n.y.add(alongX.y), n.z.add(alongX.x)),
    sideWeight()
  );
};

/** Distance from the middle of a metal panel to its edge, 0-1. */
const panelEdge = (): Node => {
  const fromCenter = abs(fract(positionWorld.xz.div(PANEL_SIZE)).sub(0.5)).mul(2);
  return clamp(fromCenter.x.max(fromCenter.y), 0, 1);
};

/** Metal panels with a dark seam and a bright bevel. */
const platformColor = (): Node => {
  const edge = panelEdge();
  const seam = step(float(0.96), edge);
  const bevel = smoothstep(float(0.92), float(0.96), edge).mul(seam.oneMinus());
  const inner = abs(fract(positionWorld.xz.div(PANEL_SIZE / 4)).sub(0.5));
  const lines = clamp(
    smoothstep(float(0.48), float(0.5), inner.x).add(smoothstep(float(0.48), float(0.5), inner.y)),
    0,
    1
  );
  const metal = vec3(0.38, 0.4, 0.45).add(lines.mul(0.03));
  return mix(mix(metal, vec3(0.58, 0.6, 0.65), bevel.mul(0.6)), vec3(0.18, 0.19, 0.22), seam);
};

const platformRoughness = (): Node => {
  const edge = panelEdge();
  const seam = step(float(0.96), edge);
  const bevel = smoothstep(float(0.92), float(0.96), edge).mul(seam.oneMinus());
  return mix(mix(float(0.55), float(0.35), bevel), float(0.75), seam);
};

export class TSLTerrainMaterial {
  public readonly material = new MeshStandardNodeMaterial();
  private readonly layers: TerrainLayer[];

  constructor(biome: BiomeType) {
    // Twelve textures. WebGPU allows sixteen, and lighting needs some of those
    const names = getBiomeTextures(biome);
    const luminance = TARGET_LUMINANCE[biome];
    const wash = GROUND_WASH[biome];
    const grass = loadLayer(names.grass, luminance);
    const dirt = loadLayer(names.dirt, luminance);
    const rock = names.rock === names.dirt ? dirt : loadLayer(names.rock, luminance);
    const cliff = loadLayer(names.cliff, luminance);
    this.layers = [...new Set([grass, dirt, rock, cliff])];

    this.material.colorNode = Fn(() => {
      const weights = getBlendWeights();
      const ground = mix(
        texture(grass.diffuse, groundUV()),
        texture(grass.diffuse, wideGroundUV()),
        attribute('aBlend', 'float')
      ).rgb.mul(grass.gain);
      const calmGround = wash
        ? mix(ground, vec3(wash.color.r, wash.color.g, wash.color.b), wash.amount)
        : ground;
      const blended = calmGround
        .mul(weights.ground)
        .add(texture(dirt.diffuse, groundUV()).rgb.mul(weights.dirt.mul(dirt.gain)))
        .add(sampleSides(rock.diffuse).mul(weights.rock.mul(rock.gain)))
        .add(sampleSides(cliff.diffuse).mul(weights.cliff.mul(cliff.gain)))
        .add(platformColor().mul(weights.platform));
      return blended.mul(attribute('color', 'vec3'));
    }, 'vec3')();

    this.material.roughnessNode = Fn(() => {
      const weights = getBlendWeights();
      const roughness = texture(grass.roughness, groundUV())
        .r.mul(weights.ground)
        .add(texture(dirt.roughness, groundUV()).r.mul(weights.dirt))
        .add(sampleSides(rock.roughness).r.mul(weights.rock))
        .add(sampleSides(cliff.roughness).r.mul(weights.cliff))
        .add(platformRoughness().mul(weights.platform));
      return clamp(roughness, 0.1, 0.95);
    }, 'float')();

    this.material.normalNode = Fn(() => {
      const weights = getBlendWeights();
      const ground = mix(
        texture(grass.normal, groundUV()),
        texture(grass.normal, wideGroundUV()),
        attribute('aBlend', 'float')
      );
      const bent = bendFromAbove(unpackNormal(ground))
        .mul(weights.ground)
        .add(bendFromAbove(unpackNormal(texture(dirt.normal, groundUV()))).mul(weights.dirt))
        .add(bendFromSides(rock.normal).mul(weights.rock))
        .add(bendFromSides(cliff.normal).mul(weights.cliff))
        .add(normalWorldGeometry.mul(weights.platform));
      // A vector multiplied from the other side would be rotated the wrong way
      return cameraViewMatrix.transformDirection(normalize(bent));
    }, 'vec3')();

    this.material.metalnessNode = float(0);
  }

  public dispose(): void {
    for (const { diffuse, normal, roughness } of this.layers) {
      diffuse.dispose();
      normal.dispose();
      roughness.dispose();
    }
    this.material.dispose();
  }
}
