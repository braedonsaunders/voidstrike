import * as THREE from 'three/webgpu';

/** Somewhere on the ground, as x and y of the game. */
export type GroundPoints = readonly number[];

export interface Tree {
  x: number;
  y: number;
  /** Height of the ground it stands on, and of its top above that. */
  ground: number;
  height: number;
  radius: number;
  /** Where the renderer reads how far it has faded, 0-1. */
  fades: THREE.InstancedBufferAttribute;
  index: number;
}

const CHECK_SECONDS = 0.1;
const FADE_SECONDS = 0.16;
/** Trees this far from the camera are too small to hide anything. */
const FARTHEST = 110;
/** Side of the squares in which units are looked up, in meters. */
const CELL = 2;
/** Up to here a unit shows even at the foot of a tree. */
const UNIT_HEIGHT = 1.2;
/** Leaves are sparse at the outer edge of a crown. */
const DENSE = 0.8;
const NEARLY = 0.004;
/** Leaves closer to the camera than this cover half of the picture. In meters. */
const CROWN_GAP = 0.8;

/** Whether leaves would hang right in front of the camera. */
function isInCrown({ x, y, ground, height, radius }: Tree, camera: THREE.Vector3): boolean {
  return (
    camera.y < ground + height + 1 && Math.hypot(x - camera.x, y - camera.z) < radius + CROWN_GAP
  );
}

const getCell = (x: number, y: number): number =>
  Math.floor(x / CELL) * 65536 + Math.floor(y / CELL);

/**
 * Makes trees see-through while somebody stands behind or under them, so that no
 * unit is lost from sight.
 */
export class TreeCover {
  private readonly trees: Tree[] = [];
  private readonly targets: number[] = [];
  private readonly cells = new Set<number>();
  private sinceCheck = Infinity;

  public add(tree: Tree): void {
    this.trees.push(tree);
    this.targets.push(0);
  }

  public update(deltaSeconds: number, camera: THREE.Vector3, units: GroundPoints): void {
    this.sinceCheck += deltaSeconds;
    if (this.sinceCheck >= CHECK_SECONDS) {
      this.sinceCheck = 0;
      this.cells.clear();
      for (let i = 0; i < units.length; i += 2) this.cells.add(getCell(units[i], units[i + 1]));
      this.trees.forEach((tree, i) => {
        this.targets[i] =
          units.length > 0 && (isInCrown(tree, camera) || this.isHiding(tree, camera)) ? 1 : 0;
      });
    }

    const step = 1 - Math.exp(-deltaSeconds / FADE_SECONDS);
    this.trees.forEach(({ fades, index }, i) => {
      const fade = fades.getX(index);
      const left = this.targets[i] - fade;
      if (left === 0) return;
      fades.setX(index, Math.abs(left) < NEARLY ? this.targets[i] : fade + left * step);
      fades.needsUpdate = true;
    });
  }

  /** Whether a unit stands where the tree covers the ground, as seen by the camera. */
  private isHiding(tree: Tree, camera: THREE.Vector3): boolean {
    if (this.cells.size === 0) return false;
    const { x, y, ground, height, radius } = tree;
    // Away from the camera, along the ground
    const [dx, dy] = [x - camera.x, y - camera.z];
    const distance = Math.hypot(dx, dy);
    if (distance > FARTHEST || distance === 0) return false;
    const [awayX, awayY] = [dx / distance, dy / distance];
    const slope = Math.max(0.2, (camera.y - ground) / distance);

    const width = radius * DENSE;
    const near = -width * 0.6;
    const far = Math.max(0, height - UNIT_HEIGHT) / slope + width * 0.5;
    for (let along = near; along <= far; along += CELL / 2) {
      for (let across = -width; across <= width; across += CELL / 2) {
        const cell = getCell(
          x + awayX * along - awayY * across,
          y + awayY * along + awayX * across
        );
        if (this.cells.has(cell)) return true;
      }
    }
    return false;
  }
}
