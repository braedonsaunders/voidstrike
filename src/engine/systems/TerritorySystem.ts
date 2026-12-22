import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { deterministicDistance as distance } from '@/utils/DeterministicMath';
import type { Building, TerritoryKind } from '../components/Building';
import type { Health } from '../components/Health';
import type { Selectable } from '../components/Selectable';
import type { Transform } from '../components/Transform';
import type { Unit } from '../components/Unit';
import type { IGameInstance } from '../core/IGameInstance';
import { System } from '../ecs/System';

/** Ground that buildings of a kind claim around themselves. */
export interface TerritoryArea {
  /** Of the building, also after it is gone. */
  id: number;
  kind: TerritoryKind;
  playerId: string;
  x: number;
  y: number;
  radius: number;
}

/** Whether a player can use this kind of ground at a position. Growth carries anyone. */
export function isCovered(
  areas: Iterable<TerritoryArea>,
  kind: TerritoryKind,
  x: number,
  y: number,
  playerId: string
): boolean {
  for (const area of areas) {
    if (area.kind !== kind) continue;
    if (kind === 'power' && area.playerId !== playerId) continue;
    if (distance(area.x, area.y, x, y) <= area.radius) return true;
  }
  return false;
}

/** Growth creeps forward, and dies back faster once nothing feeds it. */
const GROWTH_PER_SECOND = 0.45;
const DECAY_PER_SECOND = 1.2;
const FIRST_GROWTH = 3;

const UPDATE_TICKS = 5;
const GROWTH_BUFF = 'growth';
const GROWTH_SPEED_BONUS = 0.3;
/** A little longer than the time between two updates. */
const BUFF_SECONDS = 0.4;

/**
 * TerritorySystem - Power fields of the Synthesis and living growth of the Swarm.
 *
 * Power reaches its full size at once and only helps its owner. Growth spreads
 * slowly, carries every creature of the Swarm faster, and withers without a source.
 */
export class TerritorySystem extends System {
  public readonly name = 'TerritorySystem';

  private readonly areas = new Map<number, TerritoryArea>();

  constructor(game: IGameInstance) {
    super(game);
  }

  public getAreas(): IterableIterator<TerritoryArea> {
    return this.areas.values();
  }

  public isCovered(kind: TerritoryKind, x: number, y: number, playerId: string): boolean {
    return isCovered(this.areas.values(), kind, x, y, playerId);
  }

  /** Buildings without the power they need stand still. */
  public isSupplied(building: Building, position: Transform, playerId: string): boolean {
    const kind = BUILDING_DEFINITIONS[building.buildingId]?.needsTerritory;
    return kind !== 'power' || this.isCovered(kind, position.x, position.y, playerId);
  }

  public update(deltaTime: number): void {
    if (this.game.getCurrentTick() % UPDATE_TICKS !== 0) return;
    const seconds = (deltaTime / 1000) * UPDATE_TICKS;
    const fed = this.feedAreas(seconds);
    for (const [id, area] of this.areas) {
      if (fed.has(id)) continue;
      area.radius -= area.kind === 'power' ? area.radius : DECAY_PER_SECOND * seconds;
      if (area.radius <= 0) this.areas.delete(id);
    }
    this.speedUpCreatures();
  }

  private feedAreas(seconds: number): Set<number> {
    const fed = new Set<number>();
    for (const entity of this.world.getEntitiesWith('Building', 'Transform', 'Selectable')) {
      const building = entity.get<Building>('Building')!;
      const territory = BUILDING_DEFINITIONS[building.buildingId]?.territory;
      if (!territory || !building.isComplete()) continue;
      const { x, y } = entity.get<Transform>('Transform')!;
      const { playerId } = entity.get<Selectable>('Selectable')!;
      const { kind, radius } = territory;
      const current = this.areas.get(entity.id);
      const start = kind === 'power' ? radius : FIRST_GROWTH;
      this.areas.set(entity.id, {
        id: entity.id,
        kind,
        playerId,
        x,
        y,
        radius: current
          ? Math.min(radius, current.radius + GROWTH_PER_SECOND * seconds)
          : Math.min(radius, start),
      });
      fed.add(entity.id);
    }
    return fed;
  }

  /** The first base of a match stands on ground it has long taken. */
  public finishGrowth(): void {
    this.feedAreas(0);
    for (const area of this.areas.values()) {
      const building = this.world.getEntity(area.id)?.get<Building>('Building');
      const territory = building && BUILDING_DEFINITIONS[building.buildingId]?.territory;
      if (territory) area.radius = territory.radius;
    }
  }

  private speedUpCreatures(): void {
    if (![...this.areas.values()].some(({ kind }) => kind === 'growth')) return;
    for (const entity of this.world.getEntitiesWith('Unit', 'Transform', 'Selectable', 'Health')) {
      const unit = entity.get<Unit>('Unit')!;
      if (unit.isFlying || !UNIT_DEFINITIONS[unit.unitId]?.likesGrowth) continue;
      if (entity.get<Health>('Health')!.isDead()) continue;
      const { x, y } = entity.get<Transform>('Transform')!;
      const { playerId } = entity.get<Selectable>('Selectable')!;
      if (this.isCovered('growth', x, y, playerId)) {
        unit.applyBuff(GROWTH_BUFF, BUFF_SECONDS, { moveSpeedBonus: GROWTH_SPEED_BONUS });
      }
    }
  }
}
