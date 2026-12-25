/** What can be steered, and what it can reach. */

import { getPilotReach } from '@/data/piloting';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import type { Health } from '@/engine/components/Health';
import type { Selectable } from '@/engine/components/Selectable';
import type { Unit } from '@/engine/components/Unit';
import type { IEntity } from '@/engine/ecs/IWorldProvider';
import { getShape } from '@/engine/pilot/aim';
import type { UnitRenderState } from '@/engine/workers/types';

export type GetGround = (x: number, y: number) => number;

/** Whether somebody could look through the eyes of this one. */
export function isPilotable(entity: IEntity | null | undefined): entity is IEntity {
  const unit = entity?.get<Unit>('Unit');
  const health = entity?.get<Health>('Health');
  if (!unit || !health || health.current <= 0) return false;
  return unit.state !== 'dead' && unit.state !== 'loaded';
}

export const getOwner = (entity: IEntity | null | undefined): string | undefined =>
  entity?.get<Selectable>('Selectable')?.playerId;

/** What has just arrived from the simulation, before it is shown. */
export function getLatest(entity: IEntity): Readonly<UnitRenderState> | undefined {
  return entity.get<{ latest: Readonly<UnitRenderState> }>('Unit')?.latest;
}

export const isMelee = (unit: Unit): boolean =>
  UNIT_DEFINITIONS[unit.unitId]?.projectileType === 'instant_melee';

/** How far somebody who steers it can hit something, in meters. */
export const getReach = (unit: Unit): number => getPilotReach(unit.attackRange, isMelee(unit));

export function canHit(unit: Unit, target: IEntity): boolean {
  if (unit.attackDamage <= 0) return true;
  const other = target.get<Unit>('Unit');
  return other?.isFlying ? unit.canAttackAir : unit.canAttackGround;
}

export function isInReach(
  { x, y }: { x: number; y: number },
  entity: IEntity,
  target: IEntity,
  getGround: GetGround
): boolean {
  const unit = entity.get<Unit>('Unit');
  const shape = getShape(target, getGround);
  const own = getShape(entity, getGround);
  if (!unit || !shape || !own) return false;
  const dx = Math.max(0, Math.abs(shape.x - x) - shape.halfWidth);
  const dy = Math.max(0, Math.abs(shape.y - y) - shape.halfDepth);
  return Math.hypot(dx, dy) - shape.radius - own.radius <= getReach(unit) + 0.4;
}
