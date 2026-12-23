/**
 * AIFleetManager - Commands the ships of an AI.
 *
 * They fight a war of their own: they gather at home until there are enough of them, sail
 * to whatever an enemy has built closest to the water, and come back when most are lost.
 */

import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import type { AIDifficulty } from '@/data/ai/aiConfig';
import { findNearestSea } from '@/data/maps/coast';
import { deterministicDistance as distance } from '@/utils/DeterministicMath';
import { isEnemy } from '../../combat/TargetAcquisition';
import { Building } from '../../components/Building';
import { Health } from '../../components/Health';
import { Selectable } from '../../components/Selectable';
import { Transform } from '../../components/Transform';
import { Unit } from '../../components/Unit';
import type { IGameInstance } from '../../core/IGameInstance';
import type { Entity } from '../../ecs/Entity';
import type { AIPlayer } from './AICoordinator';

interface Point {
  x: number;
  y: number;
}

interface Fleet {
  isRaiding: boolean;
  lastOrderTick: number;
  home: Point | null;
}

/** Supply of ships with which each difficulty sets sail. */
const RAID_SUPPLY: Record<AIDifficulty, number> = {
  easy: 14,
  medium: 11,
  hard: 12,
  very_hard: 14,
  insane: 16,
};
/** Share of that at which the rest turns back. */
const RETREAT_SHARE = 0.35;
const TICKS_BETWEEN_ORDERS = 100;
/** Guns reach this far inland, in meters. */
const GUN_RANGE = 11;
/** Ships at home sail against enemies this close to it. */
const HOME_WATERS = 38;
/** From the dock to where the fleet gathers, so that new ships have room. */
const ANCHORAGE = 10;

export class AIFleetManager {
  private readonly fleets = new Map<string, Fleet>();

  constructor(private readonly game: IGameInstance) {}

  public update(ai: AIPlayer, currentTick: number): void {
    const terrain = this.game.getTerrainGrid();
    if (ai.fleetSupply === 0 || !terrain) return;
    const ships = this.getShips(ai.playerId);
    if (ships.length === 0) return;

    let fleet = this.fleets.get(ai.playerId);
    if (!fleet) {
      fleet = { isRaiding: false, lastOrderTick: -Infinity, home: null };
      this.fleets.set(ai.playerId, fleet);
    }
    if (currentTick - fleet.lastOrderTick < TICKS_BETWEEN_ORDERS) return;
    fleet.lastOrderTick = currentTick;
    fleet.home ??= this.findHome(ai.playerId, ships[0]);

    const wanted = RAID_SUPPLY[ai.difficulty];
    const supply = ships.reduce(
      (sum, ship) => sum + UNIT_DEFINITIONS[ship.get<Unit>('Unit')!.unitId].supplyCost,
      0
    );
    if (supply >= wanted) fleet.isRaiding = true;
    else if (supply < wanted * RETREAT_SHARE) fleet.isRaiding = false;

    const from = fleet.isRaiding ? getMiddle(ships) : fleet.home;
    const target = this.findTarget(ai, from, fleet.isRaiding ? Infinity : HOME_WATERS);
    // Those in a fight know best what to do
    const free = ships.filter((ship) => ship.get<Unit>('Unit')!.state !== 'attacking');
    if (free.length === 0) return;
    this.game.issueAICommand({
      tick: currentTick,
      playerId: ai.playerId,
      type: 'ATTACK_MOVE',
      entityIds: free.map(({ id }) => id),
      targetPosition: target ?? fleet.home,
    });
  }

  private getShips(playerId: string): Entity[] {
    return this.game.world.getEntitiesWith('Unit', 'Selectable', 'Transform').filter((entity) => {
      const { isNaval, isWorker } = entity.get<Unit>('Unit')!;
      return isNaval && !isWorker && this.isOwn(entity, playerId);
    });
  }

  private isOwn(entity: Entity, playerId: string): boolean {
    const isAlive = !entity.get<Health>('Health')?.isDead();
    return isAlive && entity.get<Selectable>('Selectable')?.playerId === playerId;
  }

  /** Open water off the first dock. */
  private findHome(playerId: string, ship: Entity): Point {
    const terrain = this.game.getTerrainGrid()!;
    const start = ship.get<Transform>('Transform')!;
    const dock = this.game.world
      .getEntitiesWith('Building', 'Selectable', 'Transform')
      .find(
        (entity) =>
          entity.get<Building>('Building')!.requiresWaterAdjacent && this.isOwn(entity, playerId)
      )
      ?.get<Transform>('Transform');
    if (!dock) return { x: start.x, y: start.y };
    const gap = distance(dock.x, dock.y, start.x, start.y) || 1;
    const [awayX, awayY] = [(start.x - dock.x) / gap, (start.y - dock.y) / gap];
    const wanted = { x: start.x + awayX * ANCHORAGE, y: start.y + awayY * ANCHORAGE };
    return findNearestSea(terrain, wanted.x, wanted.y, ANCHORAGE) ?? { x: start.x, y: start.y };
  }

  /** Water next to the closest enemy that guns can reach from it. */
  private findTarget(ai: AIPlayer, from: Point, maxDistance: number): Point | null {
    const terrain = this.game.getTerrainGrid()!;
    let best: (Point & { score: number }) | null = null;
    for (const kind of ['Building', 'Unit'] as const) {
      for (const entity of this.game.world.getEntitiesWith(kind, 'Selectable', 'Transform')) {
        const { playerId, teamId } = entity.get<Selectable>('Selectable')!;
        if (!isEnemy(ai.playerId, ai.teamId, playerId, teamId)) continue;
        if (entity.get<Health>('Health')?.isDead()) continue;
        const { x, y } = entity.get<Transform>('Transform')!;
        const gap = distance(from.x, from.y, x, y);
        // Whoever is the main enemy anyway is worth a detour
        const score = playerId === ai.primaryEnemyId ? gap * 0.7 : gap;
        if (gap > maxDistance || (best && score >= best.score)) continue;
        // Raids are for what cannot run away
        const unit = entity.get<Unit>('Unit');
        if (maxDistance === Infinity && unit && !unit.isNaval) continue;
        const water = findNearestSea(terrain, x, y, GUN_RANGE);
        if (water) best = { x: water.x, y: water.y, score };
      }
    }
    return best && { x: best.x, y: best.y };
  }
}

function getMiddle(ships: readonly Entity[]): Point {
  let [x, y] = [0, 0];
  for (const ship of ships) {
    const position = ship.get<Transform>('Transform')!;
    x += position.x / ships.length;
    y += position.y / ships.length;
  }
  return { x, y };
}
