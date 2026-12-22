import * as THREE from 'three/webgpu';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { getModelSize, MODELS, type ModelSpec } from '@/data/models';
import { debugAssets } from '@/utils/debugLogger';
import { createTextureLoader } from '../textureLoader';
import { BakedAnimation } from './BakedAnimation';
import { ModelMaterial, type ModelMaps } from './ModelMaterial';

/** 0 is the most detailed. */
export type DetailLevel = 0 | 1 | 2;

export interface ModelLevel {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

export interface Model {
  id: string;
  spec: ModelSpec;
  levels: readonly [ModelLevel, ModelLevel, ModelLevel];
  maps: ModelMaps;
  animation: BakedAnimation | null;
}

const DEFAULT_GLOW = 5;
/** Files that are loaded at the same time. */
const PARALLEL_DOWNLOADS = 8;
/** Attributes that models may have. Anything else would only waste memory. */
const USED_ATTRIBUTES = new Set(['position', 'normal', 'uv', 'skinIndex', 'skinWeight']);

const models = new Map<string, Model>();
let loading: Promise<void> | null = null;
let progress = 0;

function readMaps(material: THREE.Material): ModelMaps {
  const { map, normalMap, roughnessMap } = material as THREE.MeshStandardMaterial;
  for (const used of [map, normalMap, roughnessMap]) if (used) used.anisotropy = 4;
  return { color: map, normal: normalMap, surface: roughnessMap };
}

/** The mesh of each level of detail, and what moves it. */
function readModel(id: string, spec: ModelSpec, gltf: GLTF): Model {
  const meshes: THREE.Mesh[] = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((child) => {
    if (child instanceof THREE.Mesh) meshes.push(child);
  });
  if (meshes.length === 0) throw new Error('there is nothing in it');
  meshes.sort(
    (a, b) => b.geometry.getAttribute('position').count - a.geometry.getAttribute('position').count
  );

  const [detailed] = meshes;
  const animation =
    detailed instanceof THREE.SkinnedMesh && gltf.animations.length > 0
      ? new BakedAnimation(gltf.scene, detailed, gltf.animations)
      : null;
  const maps = readMaps(detailed.material as THREE.Material);
  const { glow = DEFAULT_GLOW, pulse, translucency, sway, gait, breath } = spec;
  const machine = spec.machine && { parts: spec.machine, size: getModelSize(id) };
  const life = gait || breath ? { gait, breath, size: getModelSize(id) } : undefined;
  const tint = spec.tint === undefined ? undefined : new THREE.Color(spec.tint);
  const material = new ModelMaterial(
    maps,
    { glow, pulse, translucency, sway, tint, life, machine },
    animation,
    spec.kind !== 'decorations'
  );

  const levels = meshes.map(({ geometry, matrixWorld }): ModelLevel => {
    for (const name of Object.keys(geometry.attributes)) {
      if (!USED_ATTRIBUTES.has(name)) geometry.deleteAttribute(name);
    }
    // Poses already include where the mesh sits within the file
    if (animation) widenBones(geometry);
    else bakeTransform(geometry, matrixWorld);
    return { geometry, material };
  });
  const [high, medium = high, low = medium] = levels;
  return { id, spec, levels: [high, medium, low], maps, animation };
}

/** WebGL only passes whole numbers on to shaders if they have 32 bits. */
function widenBones(geometry: THREE.BufferGeometry): void {
  const bones = geometry.getAttribute('skinIndex');
  const values = new Uint32Array(bones.count * 4);
  for (let i = 0; i < bones.count; i++) {
    values.set([bones.getX(i), bones.getY(i), bones.getZ(i), bones.getW(i)], i * 4);
  }
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(values, 4));
}

/** Compact files store positions as small integers and undo that with a matrix. */
function bakeTransform(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4): void {
  for (const name of ['position', 'normal'] as const) {
    const packed = geometry.getAttribute(name);
    const values = new Float32Array(packed.count * 3);
    for (let i = 0; i < packed.count; i++) {
      values.set([packed.getX(i), packed.getY(i), packed.getZ(i)], i * 3);
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(values, 3));
  }
  geometry.applyMatrix4(matrix);
}

async function loadAll(): Promise<void> {
  const textures = await createTextureLoader();
  const loader = new GLTFLoader().setKTX2Loader(textures).setMeshoptDecoder(MeshoptDecoder);

  const queue = Object.entries(MODELS);
  const total = queue.length;
  let done = 0;
  const work = async (): Promise<void> => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [id, spec] = next;
      try {
        const gltf = await loader.loadAsync(`/models/${spec.kind}/${id}.glb`);
        models.set(id, readModel(id, spec, gltf));
      } catch (error) {
        debugAssets.warn(`[ModelLibrary] Could not load ${id}:`, error);
      }
      progress = ++done / total;
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_DOWNLOADS }, work));
  textures.dispose();
}

/** Load every model. Calling it again returns the same promise. */
export function loadModels(): Promise<void> {
  return (loading ??= loadAll());
}

/** 0-1. */
export function getModelProgress(): number {
  return progress;
}

let placeholder: ModelLevel | null = null;

/** A plain box, so that a missing file does not make a unit invisible. */
function getPlaceholder(): ModelLevel {
  placeholder ??= {
    geometry: new THREE.BoxGeometry(1, 1.5, 1).translate(0, 0.75, 0),
    material: new ModelMaterial({ color: null, normal: null, surface: null }, { glow: 0 }),
  };
  return placeholder;
}

export function getModel(id: string): Model | null {
  return models.get(id) ?? null;
}

export function getModelLevel(id: string, level: DetailLevel): ModelLevel {
  return models.get(id)?.levels[level] ?? getPlaceholder();
}

let box: ModelLevel | null = null;

/** A box of one meter standing on the ground, for energy barriers. */
export function getBoxLevel(): ModelLevel {
  box ??= {
    geometry: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
    material: new ModelMaterial({ color: null, normal: null, surface: null }, { glow: 0 }),
  };
  return box;
}
