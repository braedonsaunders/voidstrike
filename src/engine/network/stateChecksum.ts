/**
 * Deterministic hash of the simulation state, used to detect desyncs.
 *
 * Values are quantized to the precision the simulation snaps to, and entities
 * are visited in ID order, so equal states always produce equal hashes.
 */

import type { World } from '../ecs/World';
import { Building } from '../components/Building';
import { Health } from '../components/Health';
import { Projectile } from '../components/Projectile';
import { Resource } from '../components/Resource';
import { Transform } from '../components/Transform';
import { Unit } from '../components/Unit';
import {
  QUANT_COOLDOWN,
  QUANT_DAMAGE,
  QUANT_POSITION,
  quantize,
} from '@/utils/DeterministicMath';

export interface PlayerResourceTotals {
  minerals: number;
  plasma: number;
}

/** Hashes per category, to narrow down what diverged. */
export interface StateChecksum {
  value: number;
  units: number;
  buildings: number;
  resources: number;
  projectiles: number;
  players: number;
}

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function mix(hash: number, value: number): number {
  return Math.imul(hash ^ (value | 0), FNV_PRIME) >>> 0;
}

function mixString(hash: number, value: string): number {
  for (let i = 0; i < value.length; i++) hash = mix(hash, value.charCodeAt(i));
  return hash;
}

export function computeStateChecksum(
  world: World,
  players: ReadonlyMap<string, PlayerResourceTotals>
): StateChecksum {
  const byId = (a: { id: number }, b: { id: number }): number => a.id - b.id;

  let units = FNV_OFFSET;
  for (const entity of [...world.getEntitiesWith('Unit', 'Transform', 'Health')].sort(byId)) {
    const transform = entity.get<Transform>('Transform')!;
    const unit = entity.get<Unit>('Unit')!;
    units = mix(units, entity.id);
    units = mix(units, quantize(transform.x, QUANT_POSITION));
    units = mix(units, quantize(transform.y, QUANT_POSITION));
    units = mix(units, quantize(entity.get<Health>('Health')!.current, QUANT_DAMAGE));
    units = mixString(units, unit.state);
    units = mix(units, unit.targetEntityId ?? -1);
    units = mix(units, quantize(unit.targetX ?? -1, QUANT_POSITION));
    units = mix(units, quantize(unit.targetY ?? -1, QUANT_POSITION));
    units = mix(units, quantize(unit.lastAttackTime, QUANT_COOLDOWN));
    units = mix(units, unit.carryingMinerals * 1000 + unit.carryingPlasma);
  }

  let buildings = FNV_OFFSET;
  for (const entity of [...world.getEntitiesWith('Building', 'Transform', 'Health')].sort(byId)) {
    const transform = entity.get<Transform>('Transform')!;
    const building = entity.get<Building>('Building')!;
    buildings = mix(buildings, entity.id);
    buildings = mix(buildings, quantize(transform.x, QUANT_POSITION));
    buildings = mix(buildings, quantize(transform.y, QUANT_POSITION));
    buildings = mix(buildings, quantize(entity.get<Health>('Health')!.current, QUANT_DAMAGE));
    buildings = mixString(buildings, building.state);
    buildings = mix(buildings, quantize(building.buildProgress, 1000));
    buildings = mix(buildings, building.productionQueue.length);
  }

  let resources = FNV_OFFSET;
  for (const entity of [...world.getEntitiesWith('Resource')].sort(byId)) {
    resources = mix(resources, entity.id);
    resources = mix(resources, entity.get<Resource>('Resource')!.amount);
  }

  let projectiles = FNV_OFFSET;
  for (const entity of [...world.getEntitiesWith('Projectile', 'Transform')].sort(byId)) {
    const transform = entity.get<Transform>('Transform')!;
    const projectile = entity.get<Projectile>('Projectile')!;
    projectiles = mix(projectiles, entity.id);
    projectiles = mix(projectiles, quantize(transform.x, QUANT_POSITION));
    projectiles = mix(projectiles, quantize(transform.y, QUANT_POSITION));
    projectiles = mix(projectiles, projectile.targetEntityId ?? -1);
  }

  let playerHash = FNV_OFFSET;
  for (const playerId of [...players.keys()].sort()) {
    const { minerals, plasma } = players.get(playerId)!;
    playerHash = mixString(playerHash, playerId);
    playerHash = mix(playerHash, quantize(minerals, QUANT_DAMAGE));
    playerHash = mix(playerHash, quantize(plasma, QUANT_DAMAGE));
  }

  let value = FNV_OFFSET;
  for (const part of [units, buildings, resources, projectiles, playerHash]) value = mix(value, part);

  return { value, units, buildings, resources, projectiles, players: playerHash };
}
