/**
 * EditorModels - The game's decoration and resource models, as geometry the
 * editor can draw many times at once.
 */

import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { prepareLoadedMesh } from '@/assets/AssetManager';
import { debugAssets } from '@/utils/debugLogger';

export interface ModelPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
  matrix: THREE.Matrix4;
}

interface ModelConfig {
  model: string;
  /** Height in world units. */
  scale?: number;
  rotation?: { y?: number };
}

const models = new Map<string, ModelPart[]>();
let loading: Promise<void> | null = null;

/** Load every model. Calling it again returns the same promise. */
export function loadEditorModels(): Promise<void> {
  return (loading ??= loadAll());
}

/** The parts of a model standing on the origin, if there is one. */
export function getModelParts(typeId: string): ModelPart[] | undefined {
  return models.get(typeId);
}

async function loadAll(): Promise<void> {
  const draco = new DRACOLoader().setDecoderPath('/draco/');
  const loader = new GLTFLoader().setDRACOLoader(draco);
  try {
    const response = await fetch('/config/assets.json');
    const { decorations = {}, resources = {} } = (await response.json()) as Record<
      string,
      Record<string, ModelConfig>
    >;
    const entries: Array<[string, ModelConfig]> = [
      ...Object.entries(decorations).map(([id, config]) => [`decoration_${id}`, config] as const),
      ...Object.entries(resources).map(([id, config]) => [`resource_${id}`, config] as const),
    ].map(([id, config]) => [id, config]);

    await Promise.all(
      entries
        .filter(([, config]) => config.model)
        .map(async ([id, config]) => {
          try {
            // Seen from this far up, the simplified models look the same
            const gltf = await loader
              .loadAsync(config.model.replace('_LOD0', '_LOD1'))
              .catch(() => loader.loadAsync(config.model));
            models.set(id, extractParts(gltf.scene, config));
          } catch (error) {
            debugAssets.warn(`[EditorModels] Could not load ${id}:`, error);
          }
        })
    );
  } catch (error) {
    debugAssets.warn('[EditorModels] Could not load the model list:', error);
  } finally {
    draco.dispose();
  }
}

function extractParts(root: THREE.Object3D, { scale = 1, rotation }: ModelConfig): ModelPart[] {
  root.rotation.y = THREE.MathUtils.degToRad(rotation?.y ?? 0);
  root.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(root);
  const size = scale / Math.max(0.001, bounds.max.y - bounds.min.y);
  const toGround = new THREE.Matrix4()
    .makeScale(size, size, size)
    .multiply(new THREE.Matrix4().makeTranslation(0, -bounds.min.y, 0));

  const parts: ModelPart[] = [];
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    prepareLoadedMesh(child);
    parts.push({
      geometry: child.geometry,
      material: child.material,
      matrix: toGround.clone().multiply(child.matrixWorld),
    });
  });
  return parts;
}
