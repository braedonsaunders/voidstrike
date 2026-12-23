import * as THREE from 'three/webgpu';
import {
  Fn,
  float,
  instanceIndex,
  ivec2,
  mix,
  mx_cell_noise_float,
  normalLocal,
  positionGeometry,
  step,
  texture,
  textureLoad,
  time,
  transformNormalToView,
  uniform,
  varying,
  vec2,
  vec3,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MapData } from '@/data/maps';
import type { BiomeType } from './Biomes';
import { getNoiseTexture } from './effects/noiseTexture';
import { SteadyMaterial } from './motion';
import { COVER_LAYER } from './layers';
import type { Terrain } from './Terrain';

interface CoverLook {
  shape: 'grass' | 'pebbles';
  /** Colors at the foot and at the tip. */
  colors: [foot: number, tip: number];
  size: number;
  /** Pieces per square meter where the ground is fully covered. */
  density: number;
  /** Share of the ground that is covered at all. */
  spread: number;
}

const COVERS: Record<BiomeType, CoverLook[]> = {
  grassland: [
    { shape: 'grass', colors: [0x2b3a16, 0x7f9444], size: 0.33, density: 7, spread: 0.72 },
    { shape: 'pebbles', colors: [0x5c574c, 0x8c867a], size: 0.13, density: 0.6, spread: 0.45 },
  ],
  desert: [
    { shape: 'grass', colors: [0x6a5830, 0xc0a868], size: 0.4, density: 1.4, spread: 0.18 },
    { shape: 'pebbles', colors: [0x8a6a48, 0xb89468], size: 0.15, density: 1.2, spread: 0.45 },
  ],
  frozen: [
    { shape: 'grass', colors: [0x4a5648, 0xc8d4d4], size: 0.34, density: 1.6, spread: 0.2 },
    { shape: 'pebbles', colors: [0x7a8898, 0xc4d2e0], size: 0.15, density: 0.9, spread: 0.35 },
  ],
  volcanic: [
    { shape: 'pebbles', colors: [0x16120f, 0x3a322c], size: 0.2, density: 2.2, spread: 0.55 },
  ],
  void: [
    { shape: 'pebbles', colors: [0x1c1630, 0x54448a], size: 0.18, density: 1.8, spread: 0.45 },
  ],
  jungle: [
    { shape: 'grass', colors: [0x142008, 0x527630], size: 0.46, density: 8, spread: 0.85 },
    { shape: 'pebbles', colors: [0x3a3e30, 0x68705a], size: 0.16, density: 0.5, spread: 0.4 },
  ],
  ocean: [
    { shape: 'grass', colors: [0x5a6428, 0xb8b868], size: 0.5, density: 2, spread: 0.24 },
    { shape: 'pebbles', colors: [0x8a8068, 0xc8bc9c], size: 0.11, density: 1, spread: 0.4 },
  ],
};

interface Layer {
  mesh: THREE.Mesh;
  geometry: THREE.InstancedBufferGeometry;
  /** Pieces per square meter at the full amount. */
  density: number;
  /** Pieces along each side of the covered area. */
  uSide: { value: number };
}

/** Side of the square around the middle of the view that is covered, in meters. */
const AREA = 84;
const FADE_START = 32;
const FADE_END = 42;

/**
 * GroundCover - Grass and pebbles around the middle of the view.
 *
 * Every piece belongs to a square of the ground and stands wherever that
 * square's random numbers put it. When the camera moves, pieces that fall out of
 * the covered area on one side come back on the other, so nothing is uploaded.
 */
export class GroundCover {
  private readonly group = new THREE.Group();
  private readonly ground: THREE.DataTexture;
  private readonly uFocus = uniform(new THREE.Vector2());
  private readonly nothing = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  /** Where the Swarm has overgrown everything else, in red, and what is worn down, in blue. */
  private readonly growth = texture(this.nothing);
  private readonly layers: Layer[];

  constructor(scene: THREE.Scene, map: MapData, terrain: Terrain) {
    this.ground = createGroundTexture(map, terrain);
    this.layers = COVERS[map.biome ?? 'grassland'].map((look, index) => {
      const shape = look.shape === 'grass' ? createTuft() : createPebble();
      const geometry = new THREE.InstancedBufferGeometry();
      geometry.index = shape.index;
      for (const name of ['position', 'normal']) {
        geometry.setAttribute(name, shape.getAttribute(name));
      }
      const uSide = uniform(1);
      const mesh = new THREE.Mesh(geometry, this.createMaterial(look, uSide, index, map));
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.layers.set(COVER_LAYER);
      this.group.add(mesh);
      return { mesh, geometry, density: look.density, uSide };
    });
    scene.add(this.group);
  }

  /** `amount` is the share of all pieces that is drawn. */
  public setAmount(amount: number): void {
    this.group.visible = amount > 0;
    for (const { geometry, density, uSide } of this.layers) {
      uSide.value = Math.ceil(AREA * Math.sqrt(density * amount));
      geometry.instanceCount = uSide.value ** 2;
    }
  }

  public setGrowth(picture: THREE.Texture | null): void {
    this.growth.value = picture ?? this.nothing;
  }

  public update(focus: THREE.Vector3): void {
    this.uFocus.value.set(focus.x, focus.z);
  }

  private createMaterial(
    { shape, colors, size, spread }: CoverLook,
    side: THREE.UniformNode<'float', number>,
    seed: number,
    map: MapData
  ): THREE.Material {
    const material = new SteadyMaterial({ metalness: 0, side: THREE.DoubleSide });
    const isGrass = shape === 'grass';
    const cellSize = side.reciprocal().mul(AREA);

    const index = float(instanceIndex);
    const column = index.mod(side);
    const row = index.div(side).floor();
    const origin = this.uFocus.div(cellSize).floor().sub(side.div(2).floor());
    // The piece keeps its square on the ground while the area moves over it
    const wrapped = vec2(column, row).sub(origin.mod(side)).add(side).mod(side);
    const cell = origin.add(wrapped).toVar();
    const random = (salt: number): THREE.Node<'float'> =>
      mx_cell_noise_float(vec3(cell, salt + seed * 10));

    const placed = Fn(() => {
      const spot = cell
        .add(vec2(random(1), random(2)))
        .mul(cellSize)
        .toVar();
      const texel = ivec2(spot.mul(2).clamp(vec2(0), vec2(map.width * 2 - 1, map.height * 2 - 1)));
      const ground = textureLoad(this.ground, texel).toVar();
      const patch: THREE.Node<'vec2'> = spot.div(23).add(vec2(seed * 0.37));
      const clumps = texture(getNoiseTexture(), patch, 0).r;
      const covered = this.growth.sample(spot.div(vec2(map.width, map.height))).level(float(0));
      const isFree = step(covered.r, 0.3).mul(step(covered.b, random(7).mul(0.5).add(0.12)));
      const cover = ground.g.mul(isFree).mul(
        step(
          random(3)
            .mul(0.35)
            .add(1 - spread)
            .sub(0.18),
          clumps
        )
      );
      const away = spot.sub(this.uFocus).length();
      const fade = away
        .sub(FADE_START)
        .div(FADE_END - FADE_START)
        .saturate()
        .oneMinus();
      const scale = random(4).mul(0.7).add(0.65).mul(size).mul(cover).mul(fade).toVar();

      const angle = random(5).mul(Math.PI * 2);
      const { x, y, z } = positionGeometry;
      const turned = vec3(
        x.mul(angle.cos()).sub(z.mul(angle.sin())),
        y,
        x.mul(angle.sin()).add(z.mul(angle.cos()))
      ).mul(scale);
      if (isGrass) {
        const phase = spot.x.mul(0.35).add(spot.y.mul(0.28));
        const gust = time
          .mul(1.4)
          .add(phase)
          .sin()
          .add(time.mul(3.1).add(phase.mul(2.3)).sin().mul(0.35));
        const bend = gust.mul(y).mul(y).mul(0.16).mul(scale);
        turned.addAssign(vec3(bend, 0, bend.mul(0.6)));
      }
      return turned.add(vec3(spot.x, ground.r, spot.y));
    }, 'vec3')();
    material.positionNode = placed;

    const [foot, tip] = colors.map((color) => {
      const { r, g, b } = new THREE.Color(color);
      return vec3(r, g, b);
    });
    const vHeight = varying(positionGeometry.y);
    const vShade = varying(random(6).mul(0.5).add(0.75));
    material.colorNode = mix(foot, tip, vHeight.saturate()).mul(vShade);
    material.roughnessNode = float(isGrass ? 0.8 : 0.9);
    if (isGrass) {
      // Lit like the ground below it, or every blade would stand out
      material.normalNode = varying(
        transformNormalToView(mix(vec3(0, 1, 0), normalLocal, 0.25))
      ).normalize();
    }
    return material;
  }

  public dispose(): void {
    this.group.removeFromParent();
    this.ground.dispose();
    this.nothing.dispose();
    for (const { mesh, geometry } of this.layers) {
      geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }
}

/** Two texels per meter: height, and 1 where something can grow. */
function createGroundTexture(map: MapData, terrain: Terrain): THREE.DataTexture {
  const width = map.width * 2;
  const height = map.height * 2;
  const data = new Float32Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const x = (column + 0.5) / 2;
      const y = (row + 0.5) / 2;
      const cell = map.terrain[Math.floor(y)][Math.floor(x)];
      const ground = terrain.getHeightAt(x, y);
      const slope = Math.max(
        Math.abs(terrain.getHeightAt(x + 0.5, y) - ground),
        Math.abs(terrain.getHeightAt(x, y + 0.5) - ground)
      );
      const feature = cell.feature ?? 'none';
      const isNatural = cell.terrain === 'ground' || cell.terrain === 'unbuildable';
      const canGrow = feature === 'none' || feature.startsWith('forest');
      const offset = (row * width + column) * 4;
      data[offset] = ground;
      data[offset + 1] = isNatural && canGrow && slope < 0.25 ? 1 : 0;
    }
  }
  const ground = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  ground.needsUpdate = true;
  return ground;
}

/** A few bent blades, one meter tall. */
function createTuft(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const blades = 7;
  for (let blade = 0; blade < blades; blade++) {
    const angle = (blade / blades) * Math.PI * 2 + blade * 0.7;
    const lean = 0.25 + ((blade * 37) % 10) / 22;
    const tall = 0.6 + ((blade * 53) % 10) / 25;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const first = positions.length / 3;
    // From above nobody sees that a blade is a single triangle, and there are half a million
    for (const [height, width] of [
      [0, 0.06],
      [1, 0],
    ]) {
      const out = 0.08 + lean * height;
      for (const side of width > 0 ? [-1, 1] : [0]) {
        positions.push(
          cos * out - sin * width * side,
          height * tall,
          sin * out + cos * width * side
        );
        normals.push(cos * 0.6, 0.8, sin * 0.6);
      }
    }
    indices.push(first, first + 1, first + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  return geometry;
}

function createPebble(): THREE.BufferGeometry {
  const stones = [
    [0, 0, 1],
    [1.1, 0.5, 0.55],
    [-0.7, 1, 0.4],
  ].map(([x, z, size], index) => {
    const stone = new THREE.IcosahedronGeometry(size * 0.6, 0)
      .rotateX(index + 0.4)
      .rotateZ(index * 2);
    return stone.scale(1, 0.6, 1).translate(x, size * 0.2, z);
  });
  return mergeGeometries(stones)!;
}
