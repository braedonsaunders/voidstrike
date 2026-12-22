import * as THREE from 'three/webgpu';
import { elevationToZone, type MapData } from '@/data/maps';
import { getSimulationTerrain } from '@/data/maps/simulationMap';
import type { Building } from '@/engine/components/Building';
import type { Health } from '@/engine/components/Health';
import type { Resource } from '@/engine/components/Resource';
import type { Selectable } from '@/engine/components/Selectable';
import type { Transform } from '@/engine/components/Transform';
import type { Unit } from '@/engine/components/Unit';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { getRecastNavigation } from '@/engine/pathfinding/RecastNavigation';
import { getLocalPlayerId } from '@/store/gameSetupStore';
import { useUIStore, type GameOverlayType } from '@/store/uiStore';
import { findReachableCells } from './reachableCells';
import type { Terrain } from './Terrain';

type Color = readonly [r: number, g: number, b: number, a: number];

const ELEVATION_COLORS: Record<string, Color> = {
  high: [255, 200, 60, 200],
  mid: [70, 150, 255, 190],
  low: [50, 150, 60, 190],
};
const BUILDABLE: Color = [40, 210, 70, 170];
const NOT_BUILDABLE: Color = [210, 40, 35, 150];

const BLOCKED: Color = [60, 60, 70, 170];
const NOT_WALKABLE: Color = [255, 40, 40, 230];
const REACHABLE: Color = [40, 200, 60, 190];
const REACHABLE_RAMP: Color = [40, 240, 210, 220];
const ISOLATED: Color = [255, 190, 30, 230];
const ISOLATED_RAMP: Color = [255, 50, 255, 255];

const MINERALS: Color = [60, 170, 255, 230];
const PLASMA: Color = [60, 255, 110, 230];
const RESOURCE_RADIUS = 3;

const THREAT = [255, 35, 15] as const;
/** What each enemy adds where it can shoot. */
const THREAT_PER_ENEMY = 70;

/** How often overlays that show what happens in the match are drawn again. */
const REFRESH_SECONDS = 0.5;
const STRENGTH = 0.75;

/**
 * MapOverlay - Paints information about the map onto the ground: heights, building
 * sites, resources, where enemies can shoot and where units can walk.
 */
export class MapOverlay {
  private readonly pixels: Uint8Array;
  private readonly texture: THREE.DataTexture;
  private shown: GameOverlayType = 'none';
  private secondsUntilRefresh = 0;

  constructor(
    private readonly map: MapData,
    private readonly terrain: Terrain,
    private readonly world: IWorldProvider
  ) {
    this.pixels = new Uint8Array(map.width * map.height * 4);
    this.texture = new THREE.DataTexture(this.pixels, map.width, map.height);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
  }

  public update(deltaSeconds: number): void {
    const { activeOverlay } = useUIStore.getState().overlaySettings;
    const isNew = activeOverlay !== this.shown;
    this.secondsUntilRefresh -= deltaSeconds;
    if (isNew) {
      this.shown = activeOverlay;
      this.terrain.setOverlay(activeOverlay === 'none' ? null : this.texture, STRENGTH);
    } else if (this.secondsUntilRefresh > 0 || !['threat', 'resource'].includes(activeOverlay)) {
      return;
    }
    this.secondsUntilRefresh = REFRESH_SECONDS;
    this.draw(activeOverlay);
  }

  private draw(overlay: GameOverlayType): void {
    if (overlay === 'none') return;
    this.pixels.fill(0);
    this.texture.needsUpdate = true;
    if (overlay === 'elevation') this.drawElevation();
    else if (overlay === 'buildable') this.drawBuildable();
    else if (overlay === 'threat') this.drawThreat();
    else if (overlay === 'resource') this.drawResources();
    else void this.drawWalkable();
  }

  private paint(cell: number, color: Color): void {
    this.pixels.set(color, cell * 4);
  }

  private drawElevation(): void {
    this.forEachCell((cell, { elevation }) =>
      this.paint(cell, ELEVATION_COLORS[elevationToZone(elevation)])
    );
  }

  private drawBuildable(): void {
    this.forEachCell((cell, { terrain }) =>
      this.paint(cell, terrain === 'ground' ? BUILDABLE : NOT_BUILDABLE)
    );
  }

  private forEachCell(
    visit: (cell: number, value: MapData['terrain'][number][number]) => void
  ): void {
    this.map.terrain.forEach((row, y) =>
      row.forEach((value, x) => visit(y * this.map.width + x, value))
    );
  }

  private drawThreat(): void {
    const localPlayerId = getLocalPlayerId();
    for (const entity of this.world.getEntitiesWith('Transform', 'Selectable', 'Health')) {
      const { playerId } = entity.get<Selectable>('Selectable')!;
      if (playerId === localPlayerId || entity.get<Health>('Health')!.current <= 0) continue;
      const building = entity.get<Building>('Building');
      const range =
        entity.get<Unit>('Unit')?.attackRange ?? (building?.canAttack ? building.attackRange : 0);
      if (!range) continue;
      this.forEachCellAround(entity.get<Transform>('Transform')!, range, (cell) => {
        const p = cell * 4;
        this.pixels.set(THREAT, p);
        this.pixels[p + 3] = Math.min(255, this.pixels[p + 3] + THREAT_PER_ENEMY);
      });
    }
  }

  private drawResources(): void {
    for (const entity of this.world.getEntitiesWith('Resource', 'Transform')) {
      const { resourceType, amount, maxAmount } = entity.get<Resource>('Resource')!;
      const [r, g, b, a] = resourceType === 'minerals' ? MINERALS : PLASMA;
      const share = maxAmount > 0 ? amount / maxAmount : 0;
      const { x, y } = entity.get<Transform>('Transform')!;
      this.forEachCellAround({ x, y }, RESOURCE_RADIUS, (cell, distance) => {
        const alpha = a * (0.4 + share * 0.6) * (1 - (distance / RESOURCE_RADIUS) * 0.6);
        if (alpha > this.pixels[cell * 4 + 3]) this.paint(cell, [r, g, b, alpha]);
      });
    }
  }

  private forEachCellAround(
    center: { x: number; y: number },
    radius: number,
    visit: (cell: number, distance: number) => void
  ): void {
    const { width, height } = this.map;
    const top = Math.max(0, Math.floor(center.y - radius));
    const bottom = Math.min(height - 1, Math.floor(center.y + radius));
    const left = Math.max(0, Math.floor(center.x - radius));
    const right = Math.min(width - 1, Math.floor(center.x + radius));
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        const distance = Math.hypot(x + 0.5 - center.x, y + 0.5 - center.y);
        if (distance <= radius) visit(y * width + x, distance);
      }
    }
  }

  private async drawWalkable(): Promise<void> {
    const { width, height, terrain } = this.map;
    const navigation = getRecastNavigation();
    // The match runs in a worker with a navigation of its own, so build a copy to look at
    if (!navigation.isReady()) await navigation.loadTerrain(getSimulationTerrain(this.map));
    if (this.shown !== 'navmesh') return;

    const isWalkable = (cell: number): boolean => {
      const [x, y] = [cell % width, Math.floor(cell / width)];
      return terrain[y][x].terrain !== 'unwalkable' && navigation.isWalkable(x + 0.5, y + 0.5);
    };
    const walkable = Uint8Array.from({ length: width * height }, (_, cell) =>
      isWalkable(cell) ? 1 : 0
    );
    const reachable = findReachableCells(walkable, width);
    this.forEachCell((cell, { terrain: kind }) => {
      const isRamp = kind === 'ramp';
      if (kind === 'unwalkable') this.paint(cell, BLOCKED);
      else if (!walkable[cell]) this.paint(cell, NOT_WALKABLE);
      else if (reachable[cell]) this.paint(cell, isRamp ? REACHABLE_RAMP : REACHABLE);
      else this.paint(cell, isRamp ? ISOLATED_RAMP : ISOLATED);
    });
    this.texture.needsUpdate = true;
  }

  public dispose(): void {
    this.terrain.setOverlay(null);
    this.texture.dispose();
  }
}
