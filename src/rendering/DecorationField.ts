import * as THREE from 'three/webgpu';
import type { MapData } from '@/data/maps';
import { getModelSize, MODELS } from '@/data/models';
import { RENDER_ORDER } from '@/data/rendering.config';
import { getMagnification } from './models/LodSelector';
import { getModel, type DetailLevel, type ModelLevel } from './models/ModelLibrary';
import { FADE_ATTRIBUTE } from './models/ModelMaterial';
import type { SceneLights } from './SceneLights';
import { SHADOW_LAYER } from './layers';
import { TreeCover, type GroundPoints } from './TreeCover';

/** Side of the squares decorations are grouped in, in meters. */
const CHUNK_SIZE = 32;
/** Distances from the camera up to which the two better versions are used. */
const DETAIL_LIMITS = [14, 55] as const;
/** From here on it does not matter what is drawn first. In meters. */
const FARTHEST = 400;
/** The map's edge is densely overgrown, far away and always in the dark. */
const BORDER_MARGIN = 15;

/** Taller things at the edge would tower over the bases next to them. */
const MAX_BORDER_SCALE = 1.35;

/** Only what is taller than this can hide somebody. */
const LOWEST_COVER = 2.5;

/** Most of a rock in the water still has to be seen, as a share of its height. */
const MOST_SUNK = 0.42;

const TOWER_MODEL = 'alien_tower';
const Y_AXIS = new THREE.Vector3(0, 1, 0);

interface Placement {
  type: string;
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

interface Chunk {
  center: THREE.Vector3;
  type: string;
  isBorder: boolean;
  matrices: THREE.Matrix4[];
  /** How far each has faded, for trees that can hide somebody. */
  fades: THREE.InstancedBufferAttribute | null;
  /** One mesh per level of detail, created when it is needed first. */
  levels: (THREE.Group | null)[];
}

/**
 * DecorationField - Trees, rocks, crystals and watch towers of a map.
 *
 * They never move, so they are drawn in large groups that are culled as a whole.
 */
export class DecorationField {
  public readonly group = new THREE.Group();
  private readonly chunks = new Map<string, Chunk>();
  private readonly cover = new TreeCover();

  constructor(
    map: MapData,
    getHeightAt: (x: number, y: number) => number,
    getWaterDepth: (x: number, y: number) => number,
    lights: SceneLights
  ) {
    for (const placement of getPlacements(map)) {
      const { type, x, y, scale, rotation } = placement;
      if (!getModel(type)) continue;
      const isBorder = isInBorder(map, placement);
      const column = Math.floor(x / CHUNK_SIZE);
      const row = Math.floor(y / CHUNK_SIZE);
      const key = `${type}/${isBorder}/${column}/${row}`;
      let chunk = this.chunks.get(key);
      const ground = getHeightAt(x, y);
      const sunk = Math.min(getWaterDepth(x, y), getModelSize(type).height * scale * MOST_SUNK);
      if (!chunk) {
        const center = new THREE.Vector3(
          (column + 0.5) * CHUNK_SIZE,
          ground,
          (row + 0.5) * CHUNK_SIZE
        );
        chunk = { center, type, isBorder, matrices: [], fades: null, levels: [null, null, null] };
        this.chunks.set(key, chunk);
      }
      chunk.matrices.push(
        new THREE.Matrix4().compose(
          new THREE.Vector3(x, ground - 0.05 - sunk, y),
          new THREE.Quaternion().setFromAxisAngle(Y_AXIS, rotation),
          new THREE.Vector3().setScalar(isBorder ? Math.min(scale, MAX_BORDER_SCALE) : scale)
        )
      );

      const lamp = MODELS[type]?.lamp;
      if (!lamp || isBorder) continue;
      lights.addLamp({
        position: new THREE.Vector3(x, ground + getModelSize(type).height * scale * lamp.at, y),
        color: new THREE.Color(lamp.color),
        intensity: lamp.intensity,
        distance: lamp.distance,
        pulseSpeed: MODELS[type].pulse?.speed,
        pulseAmplitude: MODELS[type].pulse?.amount,
      });
    }
    for (const chunk of this.chunks.values()) if (MODELS[chunk.type]?.sway) this.addTrees(chunk);
  }

  private addTrees(chunk: Chunk): void {
    const { height, length, width } = getModelSize(chunk.type);
    chunk.fades = new THREE.InstancedBufferAttribute(new Float32Array(chunk.matrices.length), 1);
    if (chunk.isBorder) return;
    chunk.matrices.forEach(({ elements }, index) => {
      const [x, ground, y] = [elements[12], elements[13], elements[14]];
      const scale = Math.hypot(elements[4], elements[5], elements[6]);
      if (height * scale < LOWEST_COVER) return;
      const radius = (Math.max(length, width) / 2) * scale;
      const { fades } = chunk;
      this.cover.add({ x, y, ground, height: height * scale, radius, fades: fades!, index });
    });
  }

  /** `units` are on the ground, and must not disappear behind a tree. */
  public update(
    deltaSeconds: number,
    camera: THREE.Camera,
    detailDistance: number,
    units: GroundPoints
  ): void {
    this.cover.update(deltaSeconds, camera.position, units);
    const scale = getMagnification(camera) / detailDistance;
    for (const chunk of this.chunks.values()) {
      const distance =
        Math.max(0, camera.position.distanceTo(chunk.center) - CHUNK_SIZE / 2) * scale;
      const level: DetailLevel =
        distance > DETAIL_LIMITS[1] ? 2 : chunk.isBorder || distance > DETAIL_LIMITS[0] ? 1 : 0;
      chunk.levels[level] ??= this.createMeshes(chunk, level);
      chunk.levels.forEach((group, index) => {
        if (!group) return;
        group.visible = index === level;
        // They all sit at the same place for the renderer, which could not sort them by itself
        if (group.visible) {
          const order = RENDER_ORDER.SCENERY + Math.min(1, distance / FARTHEST);
          for (const mesh of group.children) mesh.renderOrder = order;
        }
      });
    }
  }

  /** What is seen of a group of decorations, and what casts their shadows. */
  private createMeshes(chunk: Chunk, level: DetailLevel): THREE.Group {
    const model = getModel(chunk.type)!.levels[level];
    const mesh = this.createMesh(chunk, model);
    mesh.receiveShadow = true;
    const group = new THREE.Group().add(mesh);
    // Nobody misses the shadows of what stands in the dark
    if (!chunk.isBorder) {
      const shadow = this.createMesh(chunk, model.shadow ?? model);
      shadow.castShadow = true;
      shadow.layers.set(SHADOW_LAYER);
      group.add(shadow);
    }
    this.group.add(group);
    return group;
  }

  private createMesh(
    { matrices, fades }: Chunk,
    { geometry, material }: ModelLevel
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(
      fades ? withFades(geometry, fades) : geometry,
      material,
      matrices.length
    );
    matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
    mesh.computeBoundingSphere();
    mesh.matrixAutoUpdate = false;
    return mesh;
  }

  public dispose(): void {
    for (const { levels } of this.chunks.values()) {
      for (const group of levels) {
        for (const mesh of group?.children ?? []) (mesh as THREE.InstancedMesh).dispose();
      }
    }
    this.chunks.clear();
    this.group.clear();
  }
}

/** The same vertices, with values for the trees of one group. */
function withFades(
  shape: THREE.BufferGeometry,
  fades: THREE.InstancedBufferAttribute
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.index = shape.index;
  for (const [name, attribute] of Object.entries(shape.attributes)) {
    geometry.setAttribute(name, attribute);
  }
  geometry.setAttribute(FADE_ATTRIBUTE, fades);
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
      rotation: rotation ?? (x * 12.9898 + y * 78.233) % (Math.PI * 2),
    })),
    ...(map.watchTowers ?? []).map(({ x, y }) => ({
      type: TOWER_MODEL,
      x,
      y,
      scale: 1,
      rotation: 0,
    })),
    // Nothing floats above a chasm
  ].filter(({ x, y }) => {
    const cell = map.terrain[Math.floor(y)]?.[Math.floor(x)];
    return cell !== undefined && cell.feature !== 'void';
  });
}

function isInBorder(map: MapData, { x, y }: Placement): boolean {
  return (
    x < BORDER_MARGIN ||
    y < BORDER_MARGIN ||
    x > map.width - BORDER_MARGIN ||
    y > map.height - BORDER_MARGIN
  );
}
