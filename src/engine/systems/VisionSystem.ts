import { deterministicSqrt } from '@/utils/DeterministicMath';
import { System } from '../ecs/System';
import type { IGameInstance } from '../core/IGameInstance';
import type { WatchTower } from '@/data/maps/MapTypes';
import { Building } from '../components/Building';
import { Health } from '../components/Health';
import { Selectable } from '../components/Selectable';
import { Transform } from '../components/Transform';
import { Unit } from '../components/Unit';

export const VISION_UNEXPLORED = 0;
export const VISION_EXPLORED = 1;
export const VISION_VISIBLE = 2;

/** World units per fog cell. */
export const VISION_CELL_SIZE = 2;

const UPDATE_INTERVAL_TICKS = 4;

/** Ground that rises further than this above a viewer is out of sight, as with a cliff top. */
const MAX_HEIGHT_ADVANTAGE = 1;

/** Units this close to a watch tower operate it. */
const TOWER_CAPTURE_RADIUS = 3;

export interface WatchTowerState {
  x: number;
  y: number;
  /** Whether the viewing player's side holds the tower. */
  isHeld: boolean;
}

interface Reveal {
  playerId: string;
  x: number;
  y: number;
  radius: number;
  expiresAt: number;
}

/**
 * VisionSystem - Fog of war for the player at this computer.
 *
 * Only decides what this player gets to see. The simulation never reads it, so
 * it may differ between the clients of a networked match.
 */
export class VisionSystem extends System {
  public readonly name = 'VisionSystem';

  private gridWidth = 0;
  private gridHeight = 0;
  private cells = new Uint8Array(0);
  private groundHeights = new Float32Array(0);
  private version = 0;
  private towers: WatchTower[] = [];
  private heldTowers = new Set<number>();
  private reveals: Reveal[] = [];

  constructor(game: IGameInstance) {
    super(game);
    this.game.eventBus.on('vision:reveal', this.handleReveal.bind(this));
  }

  /** Allocate the fog for a map. Needs the terrain, to know what blocks the view. */
  public initializeMap(watchTowers: WatchTower[]): void {
    const { mapWidth, mapHeight } = this.game.config;
    this.gridWidth = Math.ceil(mapWidth / VISION_CELL_SIZE);
    this.gridHeight = Math.ceil(mapHeight / VISION_CELL_SIZE);
    this.cells = new Uint8Array(this.gridWidth * this.gridHeight);
    this.groundHeights = new Float32Array(this.cells.length);
    for (let y = 0; y < this.gridHeight; y++) {
      for (let x = 0; x < this.gridWidth; x++) {
        this.groundHeights[y * this.gridWidth + x] = this.game.getTerrainHeightAt(
          (x + 0.5) * VISION_CELL_SIZE,
          (y + 0.5) * VISION_CELL_SIZE
        );
      }
    }
    this.towers = watchTowers;
    this.heldTowers.clear();
    this.reveals = [];
    this.version++;
  }

  private handleReveal(event: {
    playerId: string;
    position: { x: number; y: number };
    radius: number;
    duration: number;
  }): void {
    this.reveals.push({
      playerId: event.playerId,
      x: event.position.x,
      y: event.position.y,
      radius: event.radius,
      expiresAt: this.game.getGameTime() + event.duration,
    });
  }

  public update(_deltaTime: number): void {
    if (this.game.getCurrentTick() % UPDATE_INTERVAL_TICKS === 0) this.recompute();
  }

  /** Recalculate what the viewing player's side can see right now. */
  public recompute(): void {
    if (this.cells.length === 0) return;
    const { cells } = this;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] === VISION_VISIBLE) cells[i] = VISION_EXPLORED;
    }

    const isAlly = this.createAllyCheck();
    this.heldTowers.clear();

    for (const entity of this.world.getEntitiesWith('Transform', 'Selectable', 'Health')) {
      if (!isAlly(entity.get<Selectable>('Selectable')!.playerId)) continue;
      if (entity.get<Health>('Health')!.isDead()) continue;

      const { x, y } = entity.get<Transform>('Transform')!;
      const unit = entity.get<Unit>('Unit');
      const building = entity.get<Building>('Building');
      if (unit) {
        this.reveal(x, y, unit.sightRange, unit.isFlying);
        this.captureTowers(x, y);
      } else if (building) {
        const range = building.isOperational() ? building.sightRange : building.width;
        this.reveal(x, y, range, building.isFlying);
      }
    }

    for (const index of this.heldTowers) {
      const tower = this.towers[index];
      this.reveal(tower.x, tower.y, tower.radius, true);
    }

    const now = this.game.getGameTime();
    this.reveals = this.reveals.filter((reveal) => reveal.expiresAt > now);
    for (const { playerId, x, y, radius } of this.reveals) {
      if (isAlly(playerId)) this.reveal(x, y, radius, true);
    }
    this.version++;
  }

  private createAllyCheck(): (playerId: string) => boolean {
    const viewer = this.game.config.playerId;
    const team = this.game.getPlayerTeam(viewer);
    return (playerId) =>
      playerId === viewer || (team !== 0 && this.game.getPlayerTeam(playerId) === team);
  }

  private captureTowers(x: number, y: number): void {
    this.towers.forEach((tower, index) => {
      const dx = tower.x - x;
      const dy = tower.y - y;
      if (dx * dx + dy * dy <= TOWER_CAPTURE_RADIUS * TOWER_CAPTURE_RADIUS) {
        this.heldTowers.add(index);
      }
    });
  }

  private reveal(x: number, y: number, range: number, seesHighGround: boolean): void {
    const { cells, groundHeights, gridWidth, gridHeight } = this;
    const centerX = x / VISION_CELL_SIZE - 0.5;
    const centerY = y / VISION_CELL_SIZE - 0.5;
    const radius = range / VISION_CELL_SIZE;
    const viewerCell =
      Math.min(gridHeight - 1, Math.max(0, Math.round(centerY))) * gridWidth +
      Math.min(gridWidth - 1, Math.max(0, Math.round(centerX)));
    const maxHeight = seesHighGround
      ? Infinity
      : groundHeights[viewerCell] + MAX_HEIGHT_ADVANTAGE;

    const top = Math.max(0, Math.ceil(centerY - radius));
    const bottom = Math.min(gridHeight - 1, Math.floor(centerY + radius));
    for (let row = top; row <= bottom; row++) {
      const dy = row - centerY;
      const halfWidth = deterministicSqrt(radius * radius - dy * dy);
      const left = Math.max(0, Math.ceil(centerX - halfWidth));
      const right = Math.min(gridWidth - 1, Math.floor(centerX + halfWidth));
      for (let index = row * gridWidth + left; index <= row * gridWidth + right; index++) {
        if (groundHeights[index] <= maxHeight) cells[index] = VISION_VISIBLE;
      }
    }
  }

  // ==================== QUERIES ====================

  private getState(x: number, y: number): number {
    const column = Math.floor(x / VISION_CELL_SIZE);
    const row = Math.floor(y / VISION_CELL_SIZE);
    if (column < 0 || column >= this.gridWidth || row < 0 || row >= this.gridHeight) {
      return VISION_UNEXPLORED;
    }
    return this.cells[row * this.gridWidth + column];
  }

  public isVisible(x: number, y: number): boolean {
    return this.getState(x, y) === VISION_VISIBLE;
  }

  /** Changes whenever the fog may have changed. */
  public getVersion(): number {
    return this.version;
  }

  public copyGrid(): Uint8Array {
    return this.cells.slice();
  }

  public getWatchTowers(): WatchTowerState[] {
    return this.towers.map(({ x, y }, index) => ({ x, y, isHeld: this.heldTowers.has(index) }));
  }
}
