import * as THREE from 'three';
import type { WatchTower } from '@/data/maps/MapTypes';
import type { WatchTowerState } from '@/engine/systems/VisionSystem';

const CRYSTAL_HEIGHT = 5;
const HELD_COLOR = 0x66ccff;
const IDLE_COLOR = 0x334455;
const CAPTURE_RADIUS = 3;

interface TowerVisual {
  crystal: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  ring: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  baseHeight: number;
}

/**
 * Marks watch towers with a crystal that lights up while the player's side holds
 * the tower, and a ring showing where a unit has to stand to do so. The tower
 * itself is one of the map's decorations.
 */
export class WatchTowerRenderer {
  private readonly group = new THREE.Group();
  private readonly crystalGeometry = new THREE.OctahedronGeometry(0.5, 0);
  private readonly ringGeometry = new THREE.RingGeometry(CAPTURE_RADIUS - 0.12, CAPTURE_RADIUS, 48);
  private readonly towers: TowerVisual[];
  private time = 0;

  constructor(
    private readonly scene: THREE.Scene,
    towers: WatchTower[],
    getTerrainHeight: (x: number, y: number) => number,
    private readonly getStates: () => WatchTowerState[]
  ) {
    this.ringGeometry.rotateX(-Math.PI / 2);
    this.towers = towers.map((tower) => {
      const baseHeight = getTerrainHeight(tower.x, tower.y);
      const crystal = new THREE.Mesh(this.crystalGeometry, createGlowMaterial());
      const ring = new THREE.Mesh(this.ringGeometry, createGlowMaterial());
      crystal.position.set(tower.x, baseHeight + CRYSTAL_HEIGHT, tower.y);
      ring.position.set(tower.x, baseHeight + 0.08, tower.y);
      this.group.add(crystal, ring);
      return { crystal, ring, baseHeight };
    });
    scene.add(this.group);
  }

  public update(deltaTimeMs: number): void {
    if (this.towers.length === 0) return;
    this.time += deltaTimeMs / 1000;
    const states = this.getStates();
    this.towers.forEach(({ crystal, ring, baseHeight }, index) => {
      const isHeld = states[index]?.isHeld ?? false;
      crystal.material.color.setHex(isHeld ? HELD_COLOR : IDLE_COLOR);
      crystal.rotation.y = this.time * (isHeld ? 2 : 0.4);
      crystal.position.y = baseHeight + CRYSTAL_HEIGHT + Math.sin(this.time * 2) * 0.15;
      ring.material.color.setHex(isHeld ? HELD_COLOR : IDLE_COLOR);
      ring.material.opacity = isHeld ? 0.55 : 0.25;
    });
  }

  public dispose(): void {
    this.scene.remove(this.group);
    this.crystalGeometry.dispose();
    this.ringGeometry.dispose();
    for (const { crystal, ring } of this.towers) {
      crystal.material.dispose();
      ring.material.dispose();
    }
  }
}

function createGlowMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: IDLE_COLOR,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
}
