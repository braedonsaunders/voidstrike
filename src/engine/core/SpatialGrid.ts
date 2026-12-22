/**
 * SpatialGrid - Uniform grid for proximity queries.
 *
 * Entities are stored under their full EntityId, so query results can be passed
 * straight to World.getEntity(). Each entity lives in the one cell containing its
 * center and queries widen by the largest radius present, which keeps updates
 * O(1) and needs no de-duplication.
 *
 * Cells have no capacity limit: a tightly packed army must never hide units from
 * combat or collision. Results are ordered by insertion history, which is
 * identical on every client in a lockstep match.
 */

import type { EntityId } from '../ecs/EntityId';

/** Unit state enum for inline storage - must match Unit component states */
export const enum SpatialUnitState {
  Idle = 0,
  Moving = 1,
  Attacking = 2,
  AttackMoving = 3,
  Gathering = 4,
  Building = 5,
  Patrolling = 6,
  Dead = 7,
  HoldingPosition = 8,
}

/** Map string state to enum for fast storage */
export function stateToEnum(state: string): SpatialUnitState {
  switch (state) {
    case 'idle': return SpatialUnitState.Idle;
    case 'moving': return SpatialUnitState.Moving;
    case 'attacking': return SpatialUnitState.Attacking;
    case 'attackmoving': return SpatialUnitState.AttackMoving;
    case 'gathering': return SpatialUnitState.Gathering;
    case 'building': return SpatialUnitState.Building;
    case 'patrolling': return SpatialUnitState.Patrolling;
    case 'dead': return SpatialUnitState.Dead;
    default: return SpatialUnitState.Idle;
  }
}

/**
 * Inline entity data stored directly in the grid.
 * Avoids entity.get() lookups in hot steering/combat paths.
 */
export interface SpatialEntityData {
  id: number;
  x: number;
  y: number;
  radius: number;
  // Inline unit data - eliminates entity lookups in hot paths
  isFlying: boolean;
  state: SpatialUnitState;
  playerId: number;  // Numeric player ID for fast comparison (0 = no player)
  collisionRadius: number;
  isWorker: boolean;
  maxSpeed: number;
  // True when unit is advancing toward enemies (attack-move, assault mode)
  // These units should not yield to other moving units and should always seek targets
  hasActiveAttackCommand: boolean;
}

interface GridEntry extends SpatialEntityData {
  cell: number;
  /** Position within the cell's entry list. */
  slot: number;
}

export class SpatialGrid {
  private readonly cols: number;
  private readonly rows: number;
  private readonly cells: GridEntry[][];
  private readonly entries = new Map<EntityId, GridEntry>();
  /** Largest radius ever stored. Bounds how far outside a query an overlap can start. */
  private maxRadius = 0;

  constructor(
    private readonly width: number = 200,
    private readonly height: number = 200,
    private readonly cellSize: number = 8
  ) {
    this.cols = Math.max(1, Math.ceil(width / cellSize));
    this.rows = Math.max(1, Math.ceil(height / cellSize));
    this.cells = Array.from({ length: this.cols * this.rows }, () => []);
  }

  private getCol(x: number): number {
    return Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cellSize)));
  }

  private getRow(y: number): number {
    return Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cellSize)));
  }

  private getCell(x: number, y: number): number {
    return this.getRow(y) * this.cols + this.getCol(x);
  }

  private addToCell(entry: GridEntry, cell: number): void {
    const list = this.cells[cell];
    entry.cell = cell;
    entry.slot = list.length;
    list.push(entry);
  }

  private removeFromCell(entry: GridEntry): void {
    const list = this.cells[entry.cell];
    const last = list.pop()!;
    if (last !== entry) {
      list[entry.slot] = last;
      last.slot = entry.slot;
    }
  }

  // ==================== UPDATES ====================

  /** Insert or move an entity that has no unit data, such as a building. */
  public update(id: EntityId, x: number, y: number, radius: number = 1): void {
    this.updateFull(id, x, y, radius, false, SpatialUnitState.Idle, 0, radius, false, 0);
  }

  /** Insert or update an entity with the unit data used in hot loops. */
  public updateFull(
    id: EntityId,
    x: number,
    y: number,
    radius: number,
    isFlying: boolean,
    state: SpatialUnitState,
    playerId: number,
    collisionRadius: number,
    isWorker: boolean,
    maxSpeed: number,
    hasActiveAttackCommand: boolean = false
  ): void {
    this.maxRadius = Math.max(this.maxRadius, radius);
    const cell = this.getCell(x, y);
    const existing = this.entries.get(id);

    if (existing) {
      if (existing.cell !== cell) {
        this.removeFromCell(existing);
        this.addToCell(existing, cell);
      }
      existing.x = x;
      existing.y = y;
      existing.radius = radius;
      existing.isFlying = isFlying;
      existing.state = state;
      existing.playerId = playerId;
      existing.collisionRadius = collisionRadius;
      existing.isWorker = isWorker;
      existing.maxSpeed = maxSpeed;
      existing.hasActiveAttackCommand = hasActiveAttackCommand;
      return;
    }

    const entry: GridEntry = {
      id,
      x,
      y,
      radius,
      isFlying,
      state,
      playerId,
      collisionRadius,
      isWorker,
      maxSpeed,
      hasActiveAttackCommand,
      cell,
      slot: 0,
    };
    this.entries.set(id, entry);
    this.addToCell(entry, cell);
  }

  /** Move an entity. Returns true if it changed cell. */
  public updatePosition(id: EntityId, x: number, y: number): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    entry.x = x;
    entry.y = y;
    const cell = this.getCell(x, y);
    if (cell === entry.cell) return false;
    this.removeFromCell(entry);
    this.addToCell(entry, cell);
    return true;
  }

  public updateState(id: EntityId, state: SpatialUnitState): void {
    const entry = this.entries.get(id);
    if (entry) entry.state = state;
  }

  public remove(id: EntityId): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.removeFromCell(entry);
    this.entries.delete(id);
  }

  public clear(): void {
    for (const cell of this.cells) cell.length = 0;
    this.entries.clear();
    this.maxRadius = 0;
  }

  // ==================== QUERIES ====================

  /** IDs of entities overlapping a circle. */
  public queryRadius(x: number, y: number, radius: number, out: EntityId[] = []): EntityId[] {
    out.length = 0;
    const reach = radius + this.maxRadius;
    const minCol = this.getCol(x - reach);
    const maxCol = this.getCol(x + reach);
    const maxRow = this.getRow(y + reach);
    for (let row = this.getRow(y - reach); row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        for (const entry of this.cells[row * this.cols + col]) {
          if (overlapsCircle(entry, x, y, radius)) out.push(entry.id);
        }
      }
    }
    return out;
  }

  /**
   * Entities overlapping a circle with their unit data. The returned objects are
   * the grid's own records: read them immediately and do not modify them.
   */
  public queryRadiusWithData(
    x: number,
    y: number,
    radius: number,
    out: SpatialEntityData[] = []
  ): SpatialEntityData[] {
    out.length = 0;
    const reach = radius + this.maxRadius;
    const minCol = this.getCol(x - reach);
    const maxCol = this.getCol(x + reach);
    const maxRow = this.getRow(y + reach);
    for (let row = this.getRow(y - reach); row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        for (const entry of this.cells[row * this.cols + col]) {
          if (overlapsCircle(entry, x, y, radius)) out.push(entry);
        }
      }
    }
    return out;
  }

  /** IDs of entities overlapping an axis-aligned rectangle. */
  public queryRect(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    out: EntityId[] = []
  ): EntityId[] {
    out.length = 0;
    const minCol = this.getCol(minX - this.maxRadius);
    const maxCol = this.getCol(maxX + this.maxRadius);
    const maxRow = this.getRow(maxY + this.maxRadius);
    for (let row = this.getRow(minY - this.maxRadius); row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        for (const { id, x, y, radius } of this.cells[row * this.cols + col]) {
          if (x + radius >= minX && x - radius <= maxX && y + radius >= minY && y - radius <= maxY) {
            out.push(id);
          }
        }
      }
    }
    return out;
  }

  /** Whether a living unit of another player overlaps a circle. */
  public hasEnemyInRadius(x: number, y: number, radius: number, myPlayerId: number): boolean {
    const reach = radius + this.maxRadius;
    const minCol = this.getCol(x - reach);
    const maxCol = this.getCol(x + reach);
    const maxRow = this.getRow(y + reach);
    for (let row = this.getRow(y - reach); row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        for (const entry of this.cells[row * this.cols + col]) {
          if (entry.playerId === myPlayerId || entry.playerId === 0) continue;
          if (entry.state === SpatialUnitState.Dead) continue;
          if (overlapsCircle(entry, x, y, radius)) return true;
        }
      }
    }
    return false;
  }

  public has(id: EntityId): boolean {
    return this.entries.has(id);
  }

  public getEntityData(id: EntityId): SpatialEntityData | null {
    return this.entries.get(id) ?? null;
  }

  public getEntityPosition(id: EntityId): { x: number; y: number; radius: number } | null {
    const entry = this.entries.get(id);
    return entry ? { x: entry.x, y: entry.y, radius: entry.radius } : null;
  }

  // ==================== COMBAT ZONES ====================

  /** Number of entities per player in the cell containing a position. */
  public getCellPlayerCounts(x: number, y: number): Map<number, number> {
    const counts = new Map<number, number>();
    for (const { playerId } of this.cells[this.getCell(x, y)]) {
      counts.set(playerId, (counts.get(playerId) ?? 0) + 1);
    }
    return counts;
  }

  /**
   * Cells where living units of different players are close together, including
   * the cells around them.
   */
  public getHotCells(): Set<number> {
    const hotCells = new Set<number>();
    for (let cell = 0; cell < this.cells.length; cell++) {
      let firstPlayer = 0;
      let isContested = false;
      for (const { playerId, state } of this.cells[cell]) {
        if (playerId === 0 || state === SpatialUnitState.Dead) continue;
        if (firstPlayer === 0) firstPlayer = playerId;
        else if (playerId !== firstPlayer) {
          isContested = true;
          break;
        }
      }
      if (!isContested) continue;

      const col = cell % this.cols;
      const row = Math.floor(cell / this.cols);
      for (let r = Math.max(0, row - 1); r <= Math.min(this.rows - 1, row + 1); r++) {
        for (let c = Math.max(0, col - 1); c <= Math.min(this.cols - 1, col + 1); c++) {
          hotCells.add(r * this.cols + c);
        }
      }
    }
    return hotCells;
  }

  public isInHotCell(x: number, y: number, hotCells: Set<number>): boolean {
    return hotCells.has(this.getCell(x, y));
  }

  // ==================== DIAGNOSTICS ====================

  public getStats(): { entityCount: number; cellCount: number; avgEntitiesPerCell: number } {
    const cellCount = this.cells.filter((cell) => cell.length > 0).length;
    return {
      entityCount: this.entries.size,
      cellCount,
      avgEntitiesPerCell: cellCount > 0 ? this.entries.size / cellCount : 0,
    };
  }

  public getGridInfo(): {
    width: number;
    height: number;
    cellSize: number;
    cols: number;
    rows: number;
  } {
    return {
      width: this.width,
      height: this.height,
      cellSize: this.cellSize,
      cols: this.cols,
      rows: this.rows,
    };
  }
}

function overlapsCircle(entry: GridEntry, x: number, y: number, radius: number): boolean {
  const dx = entry.x - x;
  const dy = entry.y - y;
  const reach = radius + entry.radius;
  return dx * dx + dy * dy <= reach * reach;
}
