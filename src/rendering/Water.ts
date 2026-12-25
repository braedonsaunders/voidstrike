import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraViewMatrix,
  float,
  mix,
  mx_worley_noise_float,
  normalize,
  positionWorld,
  pow,
  smoothstep,
  texture,
  time,
  transformDirection,
  vec2,
  vec3,
} from 'three/tsl';
import type { MapData } from '@/data/maps';
import { elevationToHeight } from '@/data/pathfinding.config';
import type { BiomeConfig } from './Biomes';
import { getNoiseTexture } from './effects/noiseTexture';
import { getEdgeDistances } from './edgeDistances';

/** How far the surface lies above the ground it covers. */
const SURFACE_OFFSET = 0.15;
/** Water gets no deeper or darker farther than this from the shore, in meters. */
const MAX_SHORE_DISTANCE = 9;
const SHALLOW_SHORE_DISTANCE = 4;
const NORMAL_MAP_URL = '/textures/waternormals.jpg';

const CORNERS = [
  [0, 0],
  [0, 1],
  [1, 0],
  [1, 1],
] as const;

/** Soft noise between about -0.8 and 0.8. */
const getSwirl = (at: THREE.Node<'vec2'>): THREE.Node<'float'> =>
  texture(getNoiseTexture(), at).g.sub(0.5).mul(1.6);

const toVec3 = ({ r, g, b }: THREE.Color): THREE.Node<'vec3'> => vec3(r, g, b);

/**
 * Water - Lakes, rivers, seas, and what volcanoes and the void have instead.
 *
 * One mesh for the whole map. Each corner knows how far it is from the shore,
 * which decides color, transparency and where there is foam.
 */
export class Water {
  /** Null on dry maps. */
  public readonly mesh: THREE.Mesh | null;
  private readonly normals: THREE.Texture | null;

  constructor(map: MapData, biome: BiomeConfig) {
    const geometry = createSurface(map);
    if (!geometry) {
      this.mesh = null;
      this.normals = null;
      return;
    }
    if (biome.liquid === 'water') {
      this.normals = new THREE.TextureLoader().load(NORMAL_MAP_URL);
      this.normals.wrapS = this.normals.wrapT = THREE.RepeatWrapping;
      this.normals.anisotropy = 8;
      this.mesh = new THREE.Mesh(geometry, createWaterMaterial(this.normals, biome));
    } else {
      this.normals = null;
      this.mesh = new THREE.Mesh(geometry, createGlowingMaterial(biome));
    }
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 5;
  }

  public dispose(): void {
    this.normals?.dispose();
    if (!this.mesh) return;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

function createWaterMaterial(normals: THREE.Texture, biome: BiomeConfig): THREE.Material {
  const [shallow, deep] = biome.waterColors.map((color) => toVec3(new THREE.Color(color)));
  const material = new THREE.MeshStandardNodeMaterial({ transparent: true, metalness: 0 });
  const shore = attribute<'float'>('aShoreDistance', 'float');
  const depth = shore.div(MAX_SHORE_DISTANCE).saturate();
  const ground = positionWorld.xz;

  /** Bands of foam that roll onto the shore and break up on the way. */
  const foam = Fn(() => {
    const broken = getSwirl(ground.div(9).add(time.mul(0.013)));
    const wash = shore.mul(2.6).add(time.mul(0.9)).add(broken.mul(1.8)).sin();
    const band = smoothstep(0.55, 0.95, wash).mul(smoothstep(3.2, 0.6, shore));
    const edge = smoothstep(0.75, 0.1, shore.add(broken.mul(0.5)));
    return band
      .mul(0.55)
      .add(edge)
      .mul(smoothstep(-0.5, 0.35, broken))
      .saturate();
  }, 'float')().toVar();

  material.colorNode = mix(mix(shallow, deep, pow(depth, float(0.7))), vec3(0.85), foam);
  material.opacityNode = mix(float(0.55), float(0.96), smoothstep(0, 0.6, depth)).max(foam);
  material.roughnessNode = mix(float(0.06), float(0.7), foam);

  material.normalNode = Fn(() => {
    const layer = (size: number, x: number, y: number): THREE.Node<'vec2'> =>
      texture(normals, ground.div(size).add(vec2(x, y).mul(time)))
        .xy.mul(2)
        .sub(1);
    const slope = layer(23, 0.011, 0.007)
      .add(layer(9, -0.021, 0.013))
      .add(layer(3.7, 0.03, -0.041).mul(0.6))
      .mul(mix(float(0.1), float(0.26), depth));
    const bent = normalize(vec3(slope.x, 1, slope.y));
    return transformDirection(cameraViewMatrix, bent);
  }, 'vec3')();
  return material;
}

/** Lava with a crust that drifts and cracks, or the pools of energy of the void. */
function createGlowingMaterial(biome: BiomeConfig): THREE.Material {
  const [hot, cool] = biome.waterColors.map((color) => toVec3(new THREE.Color(color)));
  const isLava = biome.liquid === 'lava';
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const shore = attribute<'float'>('aShoreDistance', 'float');

  const heat = Fn(() => {
    const flow = positionWorld.xz.div(isLava ? 5 : 8).add(vec2(time.mul(0.02), time.mul(0.013)));
    const swirl = getSwirl(flow.mul(0.075).sub(time.mul(0.002)));
    const cracks = mx_worley_noise_float(flow.add(swirl.mul(0.7)));
    const glow = isLava
      ? smoothstep(0.35, 0.75, cracks).add(smoothstep(0.15, 0.6, swirl).mul(0.8))
      : smoothstep(-0.2, 0.7, swirl).add(smoothstep(0.5, 0.9, cracks).mul(0.5));
    // The melt is brightest where it touches the ground
    return glow.add(smoothstep(1.4, 0.1, shore).mul(0.8)).clamp(0, 1.6);
  }, 'float')().toVar();

  material.colorNode = isLava ? vec3(0.025, 0.018, 0.016) : cool.mul(0.4);
  material.roughnessNode = isLava ? float(0.85) : float(0.15);
  material.emissiveNode = mix(
    cool.mul(isLava ? 0.35 : 0.8),
    hot.mul(isLava ? 5 : 2.2),
    heat.pow2()
  );
  return material;
}

/** A surface over all cells that hold liquid, or null if there are none. */
function createSurface({ terrain, width, height }: MapData): THREE.BufferGeometry | null {
  const isWater = (x: number, y: number): boolean => {
    const feature = terrain[y]?.[x]?.feature;
    return feature === 'water_shallow' || feature === 'water_deep';
  };
  const stride = width + 1;
  const vertexIds = new Map<number, number>();
  const positions: number[] = [];
  const indices: number[] = [];

  const addVertex = (x: number, y: number): number => {
    const key = y * stride + x;
    const existing = vertexIds.get(key);
    if (existing !== undefined) return existing;
    let total = 0;
    let count = 0;
    for (const [dx, dy] of CORNERS) {
      if (!isWater(x - dx, y - dy)) continue;
      total += elevationToHeight(terrain[y - dy][x - dx].elevation);
      count++;
    }
    const id = positions.length / 3;
    positions.push(x, total / count + SURFACE_OFFSET, y);
    vertexIds.set(key, id);
    return id;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!isWater(x, y)) continue;
      const [a, b, c, d] = CORNERS.map(([dx, dy]) => addVertex(x + dx, y + dy));
      indices.push(a, b, c, c, b, d);
    }
  }
  if (indices.length === 0) return null;

  const distances = getEdgeDistances(width, height, isWater);
  const isShallow = (x: number, y: number): boolean => terrain[y]?.[x]?.feature === 'water_shallow';
  const shore = new Float32Array(positions.length / 3);
  for (const [key, id] of vertexIds) {
    const x = key % stride;
    const y = (key - x) / stride;
    const isNearShore = CORNERS.some(([dx, dy]) => isShallow(x - dx, y - dy));
    shore[id] = Math.min(distances[key], isNearShore ? SHALLOW_SHORE_DISTANCE : MAX_SHORE_DISTANCE);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(
      positions.map((_, index) => (index % 3 === 1 ? 1 : 0)),
      3
    )
  );
  geometry.setAttribute('aShoreDistance', new THREE.BufferAttribute(shore, 1));
  geometry.setIndex(indices);
  return geometry;
}
