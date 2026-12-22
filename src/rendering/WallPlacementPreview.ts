import * as THREE from 'three/webgpu';
import { calculateWallLine, calculateWallLineCost } from '@/data/buildings/walls';
import type { MapData } from '@/data/maps';
import { RENDER_ORDER } from '@/data/rendering.config';
import { ModelBatches } from './models/ModelBatch';
import { getModelLevel } from './models/ModelLibrary';
import { HOLOGRAM_COLOR, INVALID_COLOR } from './overlayColors';
import { TextLabel } from './TextLabel';

interface WallPosition {
  x: number;
  y: number;
  valid: boolean;
}

const EVERYTHING = -1000;
const LABEL_HEIGHT = 3;
const UPRIGHT = new THREE.Quaternion();
const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _scale = new THREE.Vector3(1, 1, 1);

/** Shows holograms of the walls that a drag of the mouse would place, and their price. */
export class WallPlacementPreview {
  public readonly group = new THREE.Group();
  private readonly models = new ModelBatches(this.group, RENDER_ORDER.UNIT);
  private readonly label = new TextLabel(this.group, 2.6);
  private buildingType = 'wall_segment';
  private start: { x: number; y: number } | null = null;
  private end = { x: NaN, y: NaN };
  private positions: WallPosition[] = [];
  private isFree: (x: number, y: number, width: number, height: number) => boolean = () => true;

  constructor(
    private readonly map: MapData,
    private readonly getHeightAt: (x: number, y: number) => number
  ) {
    this.group.visible = false;
  }

  public setPlacementValidator(
    check: (x: number, y: number, width: number, height: number) => boolean
  ): void {
    this.isFree = check;
  }

  public startPlacement(buildingType = 'wall_segment'): void {
    this.buildingType = buildingType;
    this.group.visible = true;
    this.cancelLine();
  }

  public stopPlacement(): void {
    this.group.visible = false;
    this.cancelLine();
  }

  public startLine(worldX: number, worldY: number): void {
    this.start = { x: Math.round(worldX), y: Math.round(worldY) };
    this.end = { ...this.start };
    this.refresh();
  }

  public updateLine(worldX: number, worldY: number): void {
    const x = Math.round(worldX);
    const y = Math.round(worldY);
    if (x === this.end.x && y === this.end.y) return;
    this.end = { x, y };
    this.refresh();
  }

  public finishLine(): {
    positions: WallPosition[];
    cost: { minerals: number; plasma: number };
  } {
    const { positions } = this;
    const cost = this.getCost();
    this.cancelLine();
    return { positions, cost };
  }

  public cancelLine(): void {
    this.start = null;
    this.end = { x: NaN, y: NaN };
    this.positions = [];
    this.draw();
  }

  public isCurrentlyDrawing(): boolean {
    return this.start !== null;
  }

  private getCost(): { minerals: number; plasma: number } {
    return calculateWallLineCost(
      this.positions.filter(({ valid }) => valid),
      this.buildingType
    );
  }

  private refresh(): void {
    const from = this.start ?? this.end;
    this.positions = calculateWallLine(from.x, from.y, this.end.x, this.end.y).map(({ x, y }) => ({
      x,
      y,
      valid: this.map.terrain[y]?.[x]?.terrain === 'ground' && this.isFree(x, y, 1, 1),
    }));
    this.draw();
  }

  private draw(): void {
    const level = getModelLevel(this.buildingType, 0);
    this.models.begin();
    for (const { x, y, valid } of this.positions) {
      _position.set(x, this.getHeightAt(x, y), y);
      this.models.add('wall', level, _matrix.compose(_position, UPRIGHT, _scale), {
        color: valid ? HOLOGRAM_COLOR : INVALID_COLOR,
        ghostFrom: EVERYTHING,
      });
    }
    this.models.end();

    const last = this.start && this.positions.at(-1);
    this.label.setVisible(!!last);
    if (!last) return;
    const isAllValid = this.positions.every(({ valid }) => valid);
    this.label.moveTo(last.x, this.getHeightAt(last.x, last.y) + LABEL_HEIGHT, last.y);
    this.label.setText(`${this.getCost().minerals} minerals`, isAllValid ? '#8ecbff' : '#ff8a70');
  }

  public dispose(): void {
    this.group.removeFromParent();
    this.models.dispose();
    this.label.dispose();
  }
}
