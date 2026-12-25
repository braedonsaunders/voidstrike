import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  float,
  max,
  mix,
  mx_worley_noise_float,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  smoothstep,
  texture,
  time,
  transformDirection,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { MapData } from '@/data/maps';
import { getModelSize } from '@/data/models';
import { elevationToHeight } from '@/data/pathfinding.config';
import type { BiomeConfig } from '../Biomes';
import { getNoiseTexture } from '../effects/noiseTexture';
import { getEdgeDistances } from '../edgeDistances';
import type { Terrain } from '../Terrain';
import { createFoamTexture } from './foamTexture';
import { getMirrored } from './mirror';
import { CALM_SHORE, getSwellNode } from './swell';
import { FIELD_SIZE, MOST_RIPPLE, WaterSurface } from './WaterSurface';

/** How far the surface lies above the ground it covers, as the simulation knows it. */
export const SURFACE_OFFSET = 0.15;
/** Water gets no darker farther than this from the shore, in meters. */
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
  /** How it moves. Null for what is not water. */
  public readonly surface: WaterSurface | null = null;
  private readonly normals: THREE.Texture | null = null;
  private readonly foam: THREE.Texture | null = null;
  private readonly materials: { full: THREE.Material; simple: THREE.Material } | null = null;

  constructor(map: MapData, biome: BiomeConfig, terrain: Terrain) {
    const rocks = getRocks(map);
    const sheet = createSheet(map, terrain, rocks);
    if (!sheet) {
      this.mesh = null;
      return;
    }
    if (biome.liquid === 'water') {
      this.surface = new WaterSurface(map.width, map.height, sheet.distances, rocks);
      this.normals = new THREE.TextureLoader().load(NORMAL_MAP_URL);
      this.normals.wrapS = this.normals.wrapT = THREE.RepeatWrapping;
      this.normals.anisotropy = 8;
      this.foam = createFoamTexture();
      this.materials = {
        full: createWaterMaterial(this.normals, biome, this.surface, this.foam, true),
        simple: createWaterMaterial(this.normals, biome, this.surface, this.foam, false),
      };
      this.mesh = new THREE.Mesh(sheet.geometry, this.materials.full);
    } else {
      this.mesh = new THREE.Mesh(sheet.geometry, createGlowingMaterial(biome));
      this.mesh.receiveShadow = true;
    }
    this.mesh.renderOrder = 5;
  }

  public setDetail(isFull: boolean): void {
    this.surface?.setDetail(isFull);
    if (this.mesh && this.materials) {
      this.mesh.material = isFull ? this.materials.full : this.materials.simple;
    }
  }

  /** `focus` is what the view is centered on. */
  public update(deltaSeconds: number, focus: THREE.Vector3): void {
    this.surface?.update(deltaSeconds, focus.x, focus.z);
  }

  public dispose(): void {
    this.normals?.dispose();
    this.foam?.dispose();
    this.surface?.dispose();
    if (!this.mesh) return;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    const { materials } = this;
    if (materials) {
      materials.full.dispose();
      materials.simple.dispose();
    } else (this.mesh.material as THREE.Material).dispose();
  }
}

/** What stands in the water, so that foam gathers around it. */
function getRocks({ decorations = [], terrain }: MapData): Rock[] {
  const rocks: Rock[] = [];
  for (const { type, x, y, scale = 1 } of decorations) {
    const feature = terrain[Math.floor(y)]?.[Math.floor(x)]?.feature;
    if (feature !== 'water_deep' && feature !== 'water_shallow') continue;
    const { length, width } = getModelSize(type);
    rocks.push({ x, y, radius: (Math.min(length, width) / 2) * scale });
  }
  return rocks;
}

interface Rock {
  x: number;
  y: number;
  radius: number;
}

function createWaterMaterial(
  normals: THREE.Texture,
  biome: BiomeConfig,
  surface: WaterSurface,
  foamTexture: THREE.Texture,
  isFull: boolean
): THREE.Material {
  const [shallow, deep] = biome.waterColors.map((color) => toVec3(new THREE.Color(color)));
  const material = new THREE.MeshStandardNodeMaterial({ transparent: true, metalness: 0 });
  const { uTime, uOrigin } = surface;
  // Distance to the shore, depth in meters, and distance to the closest thing that foams
  const sheet = attribute<'vec3'>('aWater', 'vec3');
  const share = sheet.x.div(CALM_SHORE).saturate();
  const swellThere = getSwellNode(positionLocal.xz, uTime, share);
  material.positionNode = positionLocal.add(vec3(0, swellThere.x, 0));

  const ground = positionWorld.xz;
  const swell = varying(swellThere, 'vSwell');
  const distance = positionWorld.distance(cameraPosition).toVar();
  /** Small waves are too fine to be seen from far away, but still scatter the light. */
  const nearness = smoothstep(170, 25, distance).toVar();

  const at = ground.sub(uOrigin).div(FIELD_SIZE);
  const field = (x: number, y: number): THREE.Node<'vec4'> =>
    texture(surface.texture, at.add(vec2(x, y).mul(0.6 / FIELD_SIZE)));
  const getRipple = (value: THREE.Node<'vec4'>): THREE.Node<'float'> =>
    value.r
      .mul(255 / 256)
      .add(value.g.mul(1 / 257))
      .sub(0.5)
      .mul(2 * MOST_RIPPLE);
  const fromEdge = at.sub(0.5).abs();
  const isInField = smoothstep(0.5, 0.46, fromEdge.x.max(fromEdge.y)).toVar();
  const here = (isFull ? field(0, 0).mul(isInField) : vec4(0)).toVar();
  const rippleSlope = isFull
    ? vec2(
        getRipple(field(1, 0)).sub(getRipple(field(-1, 0))),
        getRipple(field(0, 1)).sub(getRipple(field(0, -1)))
      )
        .div(1.2)
        .mul(isInField)
        .toVar()
    : vec2(0);

  const layer = (size: number, x: number, y: number): THREE.Node<'vec2'> =>
    texture(normals, ground.div(size).add(vec2(x, y).mul(uTime)))
      .xy.mul(2)
      .sub(1);
  // They run about as fast as waves of their size do
  const chop = (
    isFull
      ? layer(26, 0.05, 0.034)
          .add(layer(11, -0.075, 0.09))
          .add(layer(4.3, 0.2, -0.16).mul(nearness))
          .add(layer(1.7, -0.28, -0.31).mul(smoothstep(45, 6, distance).mul(0.9)))
      : layer(17, 0.05, 0.05).mul(1.6)
  )
    .mul(mix(float(0.06), float(0.2), share))
    .toVar();
  const slope = swell.yz.mul(1.5).add(rippleSlope.mul(1.3)).add(chop).toVar();

  /** 1 where there is as much foam as there can be. It breaks up into flakes and threads. */
  const foam = Fn(() => {
    const drift = ground.add(slope.mul(1.2));
    const clumps = texture(getNoiseTexture(), drift.div(19).add(uTime.mul(0.004))).g;
    const lace = texture(foamTexture, drift.div(5.2).add(vec2(uTime.mul(0.008), clumps.mul(0.12))));
    const fine = texture(foamTexture, drift.div(1.9).sub(uTime.mul(0.013)));
    const threads = lace.r.mul(0.62).add(fine.r.mul(0.38)).toVar();
    // Bands that roll onto the shore
    const wash = sheet.z.mul(2.1).add(uTime.mul(1.1)).add(clumps.mul(9)).sin();
    const band = smoothstep(0.1, 1, wash)
      .mul(smoothstep(3.4, 0.4, sheet.z))
      .mul(0.55);
    const edge = smoothstep(1.1, 0.05, sheet.z).mul(0.72);
    const crest = smoothstep(0.09, 0.2, swell.x.add(chop.x.mul(0.35))).mul(0.4);
    const amount = max(max(band, edge), max(crest, here.b.mul(0.9)))
      .mul(clumps.mul(0.9).add(0.55))
      .saturate()
      .toVar();
    const cover = smoothstep(amount.oneMinus(), amount.oneMinus().add(0.4), threads);
    // From far away all of the threads run together
    return mix(amount.mul(0.7), cover, nearness).mul(smoothstep(0.02, 0.25, amount));
  }, 'float')().toVar();

  const absorbed = sheet.y.mul(-0.95).exp().oneMinus().toVar();
  const body = mix(shallow, deep, pow(absorbed, float(1.5)));
  // The sun shines through the top of a wave
  const lit = body.add(shallow.mul(smoothstep(0.0, 0.2, swell.x).mul(0.3).mul(share)));
  const hull = here.a.toVar();
  const view = normalize(cameraPosition.sub(positionWorld)).toVar();
  const glancing = view.y.saturate().oneMinus();
  const getNormal = (strength: number): THREE.Node<'vec3'> => {
    const flat = mix(float(0.5), float(1), nearness).mul(strength);
    const bent = normalize(vec3(slope.x.negate().mul(flat), 1, slope.y.negate().mul(flat)));
    return transformDirection(cameraViewMatrix, bent);
  };
  material.normalNode = getNormal(1);

  material.colorNode = mix(lit.mul(hull.mul(0.5).oneMinus()), vec3(0.8, 0.86, 0.88), foam);
  material.opacityNode = mix(float(0.22), float(0.97), absorbed)
    .max(glancing.pow(4))
    .max(foam.mul(0.92));
  material.roughnessNode = mix(mix(float(0.2), float(0.06), nearness), float(0.8), foam);
  if (isFull) {
    // The sky comes from the environment. Where something is in front of it, that is reflected
    const mirrored = getMirrored(getNormal(0.45)).toVar();
    const fresnel = glancing.pow(5).mul(0.97).add(0.03);
    const isSeen = mirrored.a.mul(foam.oneMinus()).toVar();
    material.emissiveNode = mirrored.rgb.mul(isSeen).mul(fresnel);
    material.aoNode = isSeen.mul(0.85).oneMinus();
  }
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

interface Sheet {
  geometry: THREE.BufferGeometry;
  /** From every corner of the grid to the shore. */
  distances: Float32Array;
}

/** A surface over all cells that hold liquid, or null if there are none. */
function createSheet(map: MapData, land: Terrain, rocks: readonly Rock[]): Sheet | null {
  const { terrain, width, height } = map;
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
  const edges = distances.slice();
  for (const { x, y, radius } of rocks) {
    const reach = radius + 4;
    for (let row = Math.max(0, Math.ceil(y - reach)); row <= Math.min(height, y + reach); row++) {
      for (let at = Math.max(0, Math.ceil(x - reach)); at <= Math.min(width, x + reach); at++) {
        const away = Math.max(0, Math.hypot(at - x, row - y) - radius * 0.65);
        edges[row * stride + at] = Math.min(edges[row * stride + at], away);
      }
    }
  }
  const isShallow = (x: number, y: number): boolean => terrain[y]?.[x]?.feature === 'water_shallow';
  const values = new Float32Array(positions.length);
  const shore = new Float32Array(positions.length / 3);
  for (const [key, id] of vertexIds) {
    const x = key % stride;
    const y = (key - x) / stride;
    const isNearShore = CORNERS.some(([dx, dy]) => isShallow(x - dx, y - dy));
    shore[id] = Math.min(distances[key], isNearShore ? SHALLOW_SHORE_DISTANCE : MAX_SHORE_DISTANCE);
    values.set(
      [
        Math.min(20, distances[key]),
        land.getWaterDepth(x, y) + SURFACE_OFFSET,
        Math.min(20, edges[key]),
      ],
      id * 3
    );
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
  geometry.setAttribute('aWater', new THREE.BufferAttribute(values, 3));
  geometry.setIndex(indices);
  return { geometry, distances };
}
