import * as THREE from 'three/webgpu';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { getModelSize, MODELS, type ModelSpec } from '@/data/models';
import modelVersions from '@/data/modelVersions.json';
import { debugAssets } from '@/utils/debugLogger';
import { createTextureLoader } from '../textureLoader';
import { BakedAnimation } from './BakedAnimation';
import { ModelMaterial, type ModelMaps } from './ModelMaterial';

/** 0 is the most detailed. */
export type DetailLevel = 0 | 1 | 2;

export interface ModelLevel {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** The next simpler version, which casts the shadow. Nobody sees the details of one. */
  shadow?: ModelLevel;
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
const RETRY_DELAYS_MS = [1000, 3000];
/** Attributes that models may have. Anything else would only waste memory. */
const USED_ATTRIBUTES = new Set(['position', 'normal', 'uv', 'skinIndex', 'skinWeight']);

const models = new Map<string, Model>();

function readMaps(material: THREE.Material): ModelMaps {
  const { map, normalMap, roughnessMap } = material as THREE.MeshStandardMaterial;
  for (const used of [map, normalMap, roughnessMap]) if (used) used.anisotropy = 8;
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
    if (!animation) bakeTransform(geometry, matrixWorld);
    return { geometry, material };
  });
  const [high, medium = high, low = medium] = levels;
  high.shadow = medium;
  medium.shadow = low;
  return { id, spec, levels: [high, medium, low], maps, animation };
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

/** Files that are on their way or here. */
const requests = new Map<string, Promise<void>>();
/** New code must never get an old file: turrets would be cut off in the wrong place. */
const versions: Record<string, string> = modelVersions;
/** Those that nobody has started on yet, per batch. */
const queues = new Set<string[]>();

/** Without the file, a unit would be a box for the whole match. */
async function retry<T>(load: () => Promise<T>): Promise<T> {
  for (const delay of RETRY_DELAYS_MS) {
    try {
      return await load();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return load();
}

async function loadFiles(ids: readonly string[], parallel: number): Promise<void> {
  // First, so that nobody else asks for them in the meantime
  const finished = new Map<string, () => void>();
  for (const id of ids) {
    requests.set(id, new Promise((resolve) => finished.set(id, resolve)));
  }
  const textures = await createTextureLoader();
  const loader = new GLTFLoader().setKTX2Loader(textures).setMeshoptDecoder(MeshoptDecoder);
  const load = async (id: string): Promise<void> => {
    const spec = MODELS[id];
    try {
      const url = `/models/${spec.kind}/${id}.glb?v=${versions[id]}`;
      const gltf = await retry(() => loader.loadAsync(url));
      models.set(id, readModel(id, spec, gltf));
    } catch (error) {
      debugAssets.warn(`[ModelLibrary] Could not load ${id}:`, error);
    }
  };

  const queue = [...ids];
  queues.add(queue);
  const work = async (): Promise<void> => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      await load(next);
      finished.get(next)!();
    }
  };
  await Promise.all(Array.from({ length: parallel }, work));
  queues.delete(queue);
  textures.dispose();
}

/** What is on the screen already comes before what may be needed later. */
function hurry(id: string): void {
  for (const queue of queues) {
    const place = queue.indexOf(id);
    if (place > 0) queue.unshift(...queue.splice(place, 1));
  }
}

/** Load some models, or all of them. What has been asked for before is not loaded again. */
export async function loadModels(
  ids: readonly string[] = Object.keys(MODELS),
  parallel = PARALLEL_DOWNLOADS
): Promise<void> {
  const missing = ids.filter((id) => !requests.has(id));
  if (missing.length > 0) void loadFiles(missing, parallel);
  await Promise.all(ids.map((id) => requests.get(id)));
}

/** How many of these have arrived, 0-1. */
export function getModelProgress(ids: readonly string[]): number {
  return ids.filter((id) => models.has(id)).length / Math.max(1, ids.length);
}

/** For drawing a model by itself instead of in a batch. */
export function createSceneryMaterial({ maps, spec }: Model): THREE.Material {
  const { glow = DEFAULT_GLOW, translucency } = spec;
  return new ModelMaterial(maps, { glow, translucency }, null, false);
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
  const model = models.get(id);
  if (model) return model.levels[level];
  // Nobody expected this one, such as a unit from the console
  if (id in MODELS && !requests.has(id)) void loadModels([id]);
  else hurry(id);
  return getPlaceholder();
}

export const isPlaceholder = (level: ModelLevel): boolean => level === placeholder;

let box: ModelLevel | null = null;

/** A box of one meter standing on the ground, for energy barriers. */
export function getBoxLevel(): ModelLevel {
  box ??= {
    geometry: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
    material: new ModelMaterial({ color: null, normal: null, surface: null }, { glow: 0 }),
  };
  return box;
}
