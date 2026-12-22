import * as THREE from 'three';
import { attribute, mat4, normalLocal, positionLocal, transformNormalToView, varying, vec4 } from 'three/tsl';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import type { MapData } from '@/data/maps';
import AssetManager from '@/assets/AssetManager';
import type { LODLevel } from '@/assets/AssetManager';
import { DECORATIONS } from '@/data/rendering.config';
import type { DecorationLightManager } from './DecorationLightManager';
import { cloneGeometryForGPU } from './utils/geometryUtils';

/** Side of the squares decorations are batched in, in world units. */
const CHUNK_SIZE = 32;

/** The game camera never gets close enough to tell the full model from the next one down. */
const PLAY_AREA_LOD: LODLevel = 1;
const BORDER_LOD: LODLevel = 2;

const TOWER_MODEL = 'alien_tower';

interface Placement {
  type: string;
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

interface ModelPart {
  geometry: THREE.BufferGeometry;
  material: MeshStandardNodeMaterial;
  /** Where the part sits within the model. */
  matrix: THREE.Matrix4;
}

interface GlowingMaterial {
  material: MeshStandardNodeMaterial;
  baseIntensity: number;
  pulseSpeed: number;
  pulseAmplitude: number;
}

const MATRIX_COLUMNS = ['placement0', 'placement1', 'placement2', 'placement3'];

/**
 * DecorationField - Trees, rocks, crystals and watch towers of a map.
 *
 * Decorations never move, so each model is drawn as one instanced mesh per chunk
 * of the map. Chunks off screen are culled as a whole and nothing is uploaded
 * after loading.
 *
 * The placements are plain geometry attributes rather than a THREE.InstancedMesh,
 * for which the renderer would build and compile a shader per chunk. This way all
 * chunks of a model share one, which takes seconds off loading.
 */
export class DecorationField {
  public readonly group = new THREE.Group();

  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly materials = new Set<THREE.Material>();
  private readonly glowing: GlowingMaterial[] = [];
  private glowMultiplier = 1;
  private isGlowEnabled = true;
  private time = 0;

  constructor(
    map: MapData,
    getHeightAt: (x: number, y: number) => number,
    lights: DecorationLightManager
  ) {
    const batches = new Map<string, { type: string; lod: LODLevel; placements: Placement[] }>();
    for (const placement of getPlacements(map)) {
      if (!AssetManager.hasDecorationModel(placement.type)) continue;
      const lod = isInBorder(map, placement) ? BORDER_LOD : PLAY_AREA_LOD;
      const chunkX = Math.floor(placement.x / CHUNK_SIZE);
      const chunkY = Math.floor(placement.y / CHUNK_SIZE);
      const key = `${placement.type}/${lod}/${chunkX}/${chunkY}`;
      let batch = batches.get(key);
      if (!batch) {
        batch = { type: placement.type, lod, placements: [] };
        batches.set(key, batch);
      }
      batch.placements.push(placement);
      this.attachLight(placement, getHeightAt(placement.x, placement.y), lights);
    }

    const models = new Map<string, ModelPart[]>();
    for (const { type, lod, placements } of batches.values()) {
      const key = `${type}/${lod}`;
      let parts = models.get(key);
      if (!parts) {
        parts = this.loadModel(type, lod);
        models.set(key, parts);
      }
      // Border decorations stand outside the play area, where nobody misses their shadows
      this.addBatch(parts, placements, getHeightAt, lod === PLAY_AREA_LOD);
    }
  }

  private loadModel(type: string, lod: LODLevel): ModelPart[] {
    const model = AssetManager.getModelOriginalAtLOD(type, lod);
    if (!model) return [];
    // The root carries the scale and offset that fit the model to the game
    model.updateMatrixWorld(true);

    const parts: ModelPart[] = [];
    model.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const source = Array.isArray(child.material) ? child.material[0] : child.material;
      const geometry = cloneGeometryForGPU(child.geometry);
      const material = this.prepareMaterial(source, type);
      this.materials.add(material);
      parts.push({ geometry, material, matrix: child.matrixWorld.clone() });
    });
    return parts;
  }

  private prepareMaterial(source: THREE.Material, type: string): MeshStandardNodeMaterial {
    // Keep only the color map. The other maps on these models are noisy and show
    // up as triangular artifacts, and each one costs a texture fetch.
    const material = new MeshStandardNodeMaterial({ metalness: 0, roughness: 0.85 });
    if (source instanceof THREE.MeshStandardMaterial) {
      material.map = source.map;
      material.color.copy(source.color);
      material.side = source.side;
      material.alphaTest = source.alphaTest;
    }

    const placement = mat4(...MATRIX_COLUMNS.map((name) => attribute(name, 'vec4')));
    material.positionNode = placement.mul(vec4(positionLocal, 1)).xyz;
    material.normalNode = varying(
      transformNormalToView(placement.mul(vec4(normalLocal, 0)).xyz)
    ).normalize();

    const hints = AssetManager.getRenderingHints(type);
    if (!hints) return material;
    material.envMapIntensity = hints.envMapIntensity ?? 0;
    if (typeof hints.roughnessOverride === 'number') material.roughness = hints.roughnessOverride;
    if (typeof hints.metalnessOverride === 'number') material.metalness = hints.metalnessOverride;
    if (hints.exposure) material.color.multiplyScalar(hints.exposure);
    if (hints.emissive) {
      material.emissive.set(hints.emissive);
      // Glow through the texture, so the model's details stay visible
      material.emissiveMap = material.map;
    }
    if (hints.emissiveIntensity !== undefined) {
      material.emissiveIntensity = hints.emissiveIntensity;
      this.glowing.push({
        material,
        baseIntensity: hints.emissiveIntensity,
        pulseSpeed: hints.pulseSpeed ?? 0,
        pulseAmplitude: hints.pulseAmplitude ?? 0,
      });
    }
    return material;
  }

  private addBatch(
    parts: ModelPart[],
    placements: Placement[],
    getHeightAt: (x: number, y: number) => number,
    castShadow: boolean
  ): void {
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const placed = placements.map(({ x, y, scale: size, rotation: angle }) => {
      position.set(x, getHeightAt(x, y), y);
      rotation.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, angle);
      return new THREE.Matrix4().compose(position, rotation, scale.setScalar(size));
    });

    for (const part of parts) {
      const geometry = createInstances(
        part.geometry,
        placed.map((base) => base.clone().multiply(part.matrix))
      );
      this.geometries.add(geometry);
      const mesh = new THREE.Mesh(geometry, part.material);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    }
  }

  private attachLight(
    { type, x, y, scale }: Placement,
    groundHeight: number,
    lights: DecorationLightManager
  ): void {
    const hints = AssetManager.getRenderingHints(type);
    if (!hints?.attachLight) return;
    const height = AssetManager.getAssetConfig(type)?.scale ?? 2;
    lights.registerDecoration({
      position: new THREE.Vector3(x, groundHeight + height * scale * 0.6, y),
      color: new THREE.Color(hints.attachLight.color),
      baseIntensity: hints.attachLight.intensity,
      distance: hints.attachLight.distance,
      pulseSpeed: hints.pulseSpeed ?? 0,
      pulseAmplitude: hints.pulseAmplitude ?? 0,
    });
  }

  public setGlow(isEnabled: boolean, multiplier: number): void {
    this.isGlowEnabled = isEnabled;
    this.glowMultiplier = multiplier;
  }

  /** Animate glowing decorations. */
  public update(deltaTime: number): void {
    this.time += deltaTime;
    for (const { material, baseIntensity, pulseSpeed, pulseAmplitude } of this.glowing) {
      const pulse = 1 + Math.sin(this.time * pulseSpeed * Math.PI * 2) * pulseAmplitude;
      material.emissiveIntensity = this.isGlowEnabled
        ? baseIntensity * this.glowMultiplier * pulse
        : 0;
    }
  }

  public dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
  }
}

/** A geometry drawn once per matrix, sharing the vertices of the original. */
function createInstances(
  source: THREE.BufferGeometry,
  matrices: readonly THREE.Matrix4[]
): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = source.index;
  for (const [name, attribute] of Object.entries(source.attributes)) {
    geometry.setAttribute(name, attribute);
  }
  geometry.instanceCount = matrices.length;
  MATRIX_COLUMNS.forEach((name, column) => {
    const values = new Float32Array(matrices.length * 4);
    matrices.forEach(({ elements }, index) =>
      values.set(elements.slice(column * 4, column * 4 + 4), index * 4)
    );
    geometry.setAttribute(name, new THREE.InstancedBufferAttribute(values, 4));
  });

  // Computed by hand, since three.js only knows about the original vertices
  if (!source.boundingSphere) source.computeBoundingSphere();
  const bounds = new THREE.Box3();
  const box = new THREE.Box3();
  const sphere = new THREE.Sphere();
  for (const matrix of matrices) {
    sphere.copy(source.boundingSphere!).applyMatrix4(matrix);
    bounds.union(sphere.getBoundingBox(box));
  }
  geometry.boundingBox = bounds;
  geometry.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
  return geometry;
}

function getPlacements(map: MapData): Placement[] {
  return [
    ...(map.decorations ?? []).map(({ type, x, y, scale, rotation }) => ({
      type,
      x,
      y,
      scale: scale ?? 1,
      // Unspecified rotations are derived from the position, so they are stable
      rotation: rotation ?? ((x * 12.9898 + y * 78.233) % (Math.PI * 2)),
    })),
    ...(map.watchTowers ?? []).map(({ x, y }) => ({
      type: TOWER_MODEL,
      x,
      y,
      scale: 1,
      rotation: 0,
    })),
  ];
}

function isInBorder(map: MapData, { x, y }: Placement): boolean {
  const margin = DECORATIONS.BORDER_MARGIN;
  return x < margin || y < margin || x > map.width - margin || y > map.height - margin;
}
