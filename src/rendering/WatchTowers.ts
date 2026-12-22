import * as THREE from 'three/webgpu';
import { dot, float, normalView, positionViewDirection, uniform } from 'three/tsl';
import type { WatchTower } from '@/data/maps/MapTypes';
import { getModelSize } from '@/data/models';
import type { WatchTowerState } from '@/engine/systems/VisionSystem';
import type { EntityOverlays } from './EntityOverlays';
import { HELD_TOWER_COLOR, IDLE_TOWER_COLOR } from './overlayColors';

const TOWER_MODEL = 'alien_tower';
const CAPTURE_RADIUS = 3;
const CRYSTAL_SIZE = 0.55;
const CRYSTAL_GAP = 1.1;
const RING_LIFT = 0.12;

interface Crystal {
  mesh: THREE.Mesh;
  color: { value: THREE.Color };
  height: number;
}

/**
 * Marks watch towers with a crystal that lights up while the player's side holds
 * the tower, and a ring showing where a unit has to stand to do so. The tower
 * itself is one of the map's decorations.
 */
export class WatchTowers {
  private readonly geometry = new THREE.OctahedronGeometry(CRYSTAL_SIZE).scale(1, 1.6, 1);
  private readonly crystals: Crystal[];
  private time = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly towers: readonly WatchTower[],
    private readonly overlays: EntityOverlays,
    private readonly getHeightAt: (x: number, y: number) => number,
    private readonly getStates: () => WatchTowerState[]
  ) {
    this.crystals = towers.map(({ x, y }) => {
      const color = uniform(IDLE_TOWER_COLOR.clone());
      const mesh = new THREE.Mesh(this.geometry, createCrystalMaterial(color));
      mesh.position.set(x, 0, y);
      scene.add(mesh);
      const top = getHeightAt(x, y) + getModelSize(TOWER_MODEL).height;
      return { mesh, color, height: top + CRYSTAL_GAP };
    });
  }

  public update(deltaSeconds: number): void {
    this.time += deltaSeconds;
    const states = this.getStates();
    this.towers.forEach(({ x, y }, index) => {
      const isHeld = states[index]?.isHeld ?? false;
      const { mesh, color, height } = this.crystals[index];
      const target = isHeld ? HELD_TOWER_COLOR : IDLE_TOWER_COLOR;
      color.value.lerp(target, 1 - Math.exp(-deltaSeconds * 4));
      mesh.rotation.y += deltaSeconds * (isHeld ? 2 : 0.4);
      mesh.position.y = height + Math.sin(this.time * 2) * 0.15;
      this.overlays.addRing(x, this.getHeightAt(x, y) + RING_LIFT, y, CAPTURE_RADIUS, target);
    });
  }

  public dispose(): void {
    for (const { mesh } of this.crystals) {
      this.scene.remove(mesh);
      (mesh.material as THREE.Material).dispose();
    }
    this.geometry.dispose();
  }
}

function createCrystalMaterial(color: THREE.Node<'color'>): THREE.Material {
  const material = new THREE.MeshStandardNodeMaterial({ flatShading: true });
  const rim = dot(normalView, positionViewDirection).saturate().oneMinus();
  material.colorNode = color.mul(0.3);
  material.roughnessNode = float(0.15);
  material.emissiveNode = color.mul(rim.mul(2).add(0.6));
  return material;
}
