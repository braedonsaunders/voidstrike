import * as THREE from 'three/webgpu';
import type { MapData } from '@/data/maps';
import { getModelSize, MODELS } from '@/data/models';
import { getMagnification } from './models/LodSelector';
import { getModel, type DetailLevel } from './models/ModelLibrary';
import type { SceneLights } from './SceneLights';

/** Side of the squares decorations are grouped in, in meters. */
const CHUNK_SIZE = 32;
/** Distances from the camera up to which the two better versions are used. */
const DETAIL_LIMITS = [30, 90] as const;
/** The map's edge is densely overgrown, far away and always in the dark. */
const BORDER_MARGIN = 15;

/** Taller things at the edge would tower over the bases next to them. */
const MAX_BORDER_SCALE = 1.35;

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
  /** One mesh per level of detail, created when it is needed first. */
  levels: (THREE.InstancedMesh | null)[];
}

/**
 * DecorationField - Trees, rocks, crystals and watch towers of a map.
 *
 * They never move, so they are drawn in large groups that are culled as a whole.
 */
export class DecorationField {
  public readonly group = new THREE.Group();
  private readonly chunks = new Map<string, Chunk>();

  constructor(map: MapData, getHeightAt: (x: number, y: number) => number, lights: SceneLights) {
    for (const placement of getPlacements(map)) {
      const { type, x, y, scale, rotation } = placement;
      if (!getModel(type)) continue;
      const isBorder = isInBorder(map, placement);
      const column = Math.floor(x / CHUNK_SIZE);
      const row = Math.floor(y / CHUNK_SIZE);
      const key = `${type}/${isBorder}/${column}/${row}`;
      let chunk = this.chunks.get(key);
      const ground = getHeightAt(x, y);
      if (!chunk) {
        const center = new THREE.Vector3(
          (column + 0.5) * CHUNK_SIZE,
          ground,
          (row + 0.5) * CHUNK_SIZE
        );
        chunk = { center, type, isBorder, matrices: [], levels: [null, null, null] };
        this.chunks.set(key, chunk);
      }
      chunk.matrices.push(
        new THREE.Matrix4().compose(
          new THREE.Vector3(x, ground - 0.05, y),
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
  }

  public update(camera: THREE.Camera, detailDistance: number): void {
    const scale = getMagnification(camera) / detailDistance;
    for (const chunk of this.chunks.values()) {
      const distance =
        Math.max(0, camera.position.distanceTo(chunk.center) - CHUNK_SIZE / 2) * scale;
      const level: DetailLevel =
        distance > DETAIL_LIMITS[1] ? 2 : chunk.isBorder || distance > DETAIL_LIMITS[0] ? 1 : 0;
      chunk.levels[level] ??= this.createMesh(chunk, level);
      chunk.levels.forEach((mesh, index) => {
        if (mesh) mesh.visible = index === level;
      });
    }
  }

  private createMesh({ type, isBorder, matrices }: Chunk, level: DetailLevel): THREE.InstancedMesh {
    const { geometry, material } = getModel(type)!.levels[level];
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
    mesh.computeBoundingSphere();
    // Nobody misses the shadows of what stands in the dark
    mesh.castShadow = !isBorder;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    return mesh;
  }

  public dispose(): void {
    for (const { levels } of this.chunks.values()) {
      for (const mesh of levels) mesh?.dispose();
    }
    this.chunks.clear();
    this.group.clear();
  }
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
