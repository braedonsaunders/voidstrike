import * as THREE from 'three/webgpu';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { isExtractor } from '@/data/factions';
import type { MapData } from '@/data/maps';
import {
  findDockNear,
  getBuildingRotation,
  getBuildingSite,
  getDock,
  isSea,
  type BuildingSite,
} from '@/data/maps/coast';
import type { TerritoryKind } from '@/engine/components/Building';
import { RENDER_ORDER } from '@/data/rendering.config';
import { getFacing } from './buildingFacing';
import { ModelBatches } from './models/ModelBatch';
import { getModelLevel } from './models/ModelLibrary';
import { HOLOGRAM_COLOR, INVALID_COLOR } from './overlayColors';

interface Placement {
  buildingType: string;
  x: number;
  y: number;
}

type PlacementCheck = (
  centerX: number,
  centerY: number,
  width: number,
  height: number,
  site: BuildingSite
) => boolean;

const EVERYTHING = -1000;
const TILE_LIFT = 0.12;
/** The surface of water lies a bit above its ground. */
const WATER_TILE_LIFT = 0.3;
const TILE_SIZE = 0.92;
const FLAT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const MAX_TILES = 64;
/** Docks jump to the shore from this far away, in meters. */
const SHORE_MAGNET = 3;

const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _scale = new THREE.Vector3();

/**
 * Shows a hologram of the building under the cursor, which of the tiles it needs
 * are free, and the buildings that are already waiting for their turn.
 */
export class BuildingPlacementPreview {
  public readonly group = new THREE.Group();
  private readonly models = new ModelBatches(this.group, RENDER_ORDER.UNIT);
  private readonly tiles: THREE.InstancedMesh;
  private buildingType: string | null = null;
  private pointer = { x: 0, y: 0 };
  private position = { x: 0, y: 0 };
  private queued: readonly Placement[] = [];
  private isValid = false;
  private isOnGeyser: (x: number, y: number) => boolean = () => false;
  private isCovered: (kind: TerritoryKind, x: number, y: number) => boolean = () => true;
  private isFree: PlacementCheck = () => true;

  constructor(
    private readonly map: MapData,
    private readonly getHeightAt: (x: number, y: number) => number
  ) {
    const material = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      fog: false,
    });
    this.tiles = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, MAX_TILES);
    this.tiles.frustumCulled = false;
    this.tiles.renderOrder = RENDER_ORDER.GROUND_DECAL;
    this.group.add(this.tiles);
    this.group.visible = false;
  }

  public setPlasmaGeyserChecker(check: (x: number, y: number) => boolean): void {
    this.isOnGeyser = check;
  }

  public setPlacementValidator(check: PlacementCheck): void {
    this.isFree = check;
  }

  public setTerritoryCheck(check: (kind: TerritoryKind, x: number, y: number) => boolean): void {
    this.isCovered = check;
  }

  public startPlacement(buildingType: string): void {
    this.buildingType = buildingType;
    this.group.visible = true;
    this.settle();
  }

  public stopPlacement(): void {
    this.buildingType = null;
    this.queued = [];
    this.group.visible = false;
  }

  public setQueuedPlacements(placements: readonly Placement[]): void {
    this.queued = placements;
    this.refresh();
  }

  public updatePosition(worldX: number, worldY: number): void {
    const x = Math.round(worldX);
    const y = Math.round(worldY);
    if (x === this.pointer.x && y === this.pointer.y) return;
    this.pointer = { x, y };
    this.settle();
  }

  /** Under the cursor, except for docks, which find the shore next to it. */
  private settle(): void {
    const definition = this.buildingType ? BUILDING_DEFINITIONS[this.buildingType] : null;
    this.position = this.pointer;
    if (definition && getBuildingSite(definition) === 'coast') {
      const { width, height } = definition;
      const place = { ...this.pointer, width, height };
      this.position = findDockNear(this.map.terrain, place, SHORE_MAGNET) ?? this.pointer;
    }
    this.refresh();
  }

  public isPlacementValid(): boolean {
    return this.isValid;
  }

  public getSnappedPosition(): { x: number; y: number } {
    return { ...this.position };
  }

  private isGround(x: number, y: number): boolean {
    return this.map.terrain[Math.floor(y)]?.[Math.floor(x)]?.terrain === 'ground';
  }

  private refresh(): void {
    const definition = this.buildingType ? BUILDING_DEFINITIONS[this.buildingType] : null;
    if (!this.buildingType || !definition) return;
    const { x, y } = this.position;
    const { width, height } = definition;
    const needsGeyser = isExtractor(this.buildingType);
    const hasTerritory =
      !definition.needsTerritory || this.isCovered(definition.needsTerritory, x, y);

    const site = getBuildingSite(definition);
    const isDock = site === 'coast' && getDock(this.map.terrain, { x, y, width, height }) !== null;

    const lift = site === 'ground' ? TILE_LIFT : WATER_TILE_LIFT;
    let count = 0;
    let isLevel = true;
    for (let row = 0; row < height; row++) {
      for (let column = 0; column < width; column++) {
        const tileX = x - width / 2 + column + 0.5;
        const tileY = y - height / 2 + row + 0.5;
        const isUsable =
          needsGeyser ||
          isDock ||
          (site === 'sea' && isSea(this.map.terrain, tileX, tileY)) ||
          (site === 'ground' && this.isGround(tileX, tileY));
        isLevel &&= isUsable && hasTerritory;
        _position.set(tileX, this.getHeightAt(tileX, tileY) + lift, tileY);
        _matrix.compose(_position, FLAT, _scale.setScalar(TILE_SIZE));
        this.tiles.setMatrixAt(count, _matrix);
        this.tiles.setColorAt(count, isUsable && hasTerritory ? HOLOGRAM_COLOR : INVALID_COLOR);
        count++;
      }
    }
    this.tiles.count = count;
    this.tiles.instanceMatrix.needsUpdate = true;
    if (this.tiles.instanceColor) this.tiles.instanceColor.needsUpdate = true;
    this.isValid = needsGeyser
      ? this.isOnGeyser(x, y)
      : isLevel && this.isFree(x, y, width, height, site);

    this.models.begin();
    this.addHologram({ buildingType: this.buildingType, x, y }, this.isValid);
    for (const placement of this.queued) this.addHologram(placement, true);
    this.models.end();
  }

  private addHologram({ buildingType, x, y }: Placement, isValid: boolean): void {
    _position.set(x, this.getHeightAt(x, y), y);
    const definition = BUILDING_DEFINITIONS[buildingType];
    const rotation = definition ? getBuildingRotation(this.map.terrain, definition, x, y) : 0;
    _matrix.compose(_position, getFacing(buildingType, rotation), _scale.setScalar(1));
    this.models.add(buildingType, getModelLevel(buildingType, 0), _matrix, {
      color: isValid ? HOLOGRAM_COLOR : INVALID_COLOR,
      ghostFrom: EVERYTHING,
    });
  }

  public dispose(): void {
    this.group.removeFromParent();
    this.models.dispose();
    this.tiles.geometry.dispose();
    (this.tiles.material as THREE.Material).dispose();
    this.tiles.dispose();
  }
}
