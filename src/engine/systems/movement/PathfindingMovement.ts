/**
 * PathfindingMovement - Path request throttling and terrain movement rules.
 */

import type { Transform } from '../../components/Transform';
import type { Unit } from '../../components/Unit';
import type { IGameInstance } from '../../core/IGameInstance';
import type { RecastNavigation } from '../../pathfinding/RecastNavigation';
import { TERRAIN_FEATURE_CONFIG } from '@/data/maps/MapTypes';
import { PATH_REQUEST_COOLDOWN_TICKS } from '@/data/movement.config';
import { QUANT_POSITION, snapValue } from '@/utils/DeterministicMath';

export class PathfindingMovement {
  private readonly lastPathRequestTick = new Map<number, number>();

  constructor(
    private readonly recast: RecastNavigation,
    private readonly game: IGameInstance
  ) {}

  public cleanupUnit(entityId: number): void {
    this.lastPathRequestTick.delete(entityId);
  }

  /**
   * Request a path, throttled per unit unless forced.
   */
  public requestPathWithCooldown(
    entityId: number,
    targetX: number,
    targetY: number,
    force: boolean = false
  ): boolean {
    const currentTick = this.game.getCurrentTick();
    const lastRequestTick = this.lastPathRequestTick.get(entityId);
    if (
      !force &&
      lastRequestTick !== undefined &&
      currentTick - lastRequestTick < PATH_REQUEST_COOLDOWN_TICKS
    ) {
      return false;
    }

    this.lastPathRequestTick.set(entityId, currentTick);
    this.game.eventBus.emit('pathfinding:request', { entityId, targetX, targetY });
    return true;
  }

  public getTerrainSpeedModifier(x: number, y: number, unit: Unit): number {
    if (unit.isFlying) return 1.0;
    const feature = this.game.getTerrainAt(x, y)?.feature ?? 'none';
    // What stops everyone else is what ships are built for
    if (feature === 'water_deep' && unit.movementDomain !== 'ground') return 1.0;
    return TERRAIN_FEATURE_CONFIG[feature].speedModifier;
  }

  /**
   * Move a unit by a displacement, keeping it on terrain it can occupy and
   * following the ground height (which is what z means for flyers too).
   */
  public applyMovement(transform: Transform, unit: Unit, dx: number, dy: number): void {
    const isGateOpen = this.game.pathfindingSystem.isGateOpen(unit);
    if (isGateOpen === false) return;

    const fromX = transform.x;
    const fromY = transform.y;
    transform.translate(dx, dy);

    const domain = unit.isFlying ? 'air' : unit.movementDomain;
    // Between water and land there is a strip that belongs to neither
    const isCrossingShore =
      domain === 'amphibious' &&
      (unit.path[unit.pathIndex]?.isAshore || !this.recast.isWalkable(fromX, fromY, domain));
    if (this.recast.isReady() && !unit.escapePoint && !isGateOpen && !isCrossingShore) {
      const position = this.recast.move(fromX, fromY, transform.x, transform.y, domain);
      transform.x = position.x;
      transform.y = position.y;
    }

    transform.x = snapValue(transform.x, QUANT_POSITION);
    transform.y = snapValue(transform.y, QUANT_POSITION);
    transform.z = this.recast.getGroundHeight(transform.x, transform.y);
  }
}
