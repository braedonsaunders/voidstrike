/**
 * EditorModels - The game's decoration and resource models, as geometry the
 * editor can draw many times at once.
 */

import type * as THREE from 'three/webgpu';
import { MODELS } from '@/data/models';
import { createSceneryMaterial, getModel, loadModels } from '@/rendering/models/ModelLibrary';

export interface ModelPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

const models = new Map<string, ModelPart>();

/** Load every model. Calling it again does nothing. */
export async function loadEditorModels(): Promise<void> {
  await loadModels();
  if (models.size > 0) return;
  for (const [id, { kind }] of Object.entries(MODELS)) {
    const model = getModel(id);
    if (!model || (kind !== 'decorations' && kind !== 'resources')) continue;
    // Seen from this far up, the simplified models look the same
    const { geometry } = model.levels[1];
    // Resources of a match are drawn in batches, which the editor does not have
    const material = kind === 'resources' ? createSceneryMaterial(model) : model.levels[1].material;
    models.set(`${kind === 'resources' ? 'resource' : 'decoration'}_${id}`, { geometry, material });
  }
}

/** A model standing on the origin, if there is one. */
export function getModelPart(typeId: string): ModelPart | undefined {
  return models.get(typeId);
}
