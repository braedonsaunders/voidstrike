/**
 * Research upgrades: decides what an upgrade affects and applies it.
 */

import type { Entity } from '../ecs/Entity';
import type { UpgradeEffect } from '../definitions/types';
import { Ability } from '../components/Ability';
import { Building } from '../components/Building';
import { Health } from '../components/Health';
import { Unit } from '../components/Unit';
import { RESEARCH_DEFINITIONS, UNIT_TYPES } from '@/data/research/dominion';

/** Every upgrade ID, in the order effects are applied to newly created units. */
export function getAllUpgradeIds(): string[] {
  return Object.keys(RESEARCH_DEFINITIONS);
}

export function doesUpgradeAffect(
  effect: UpgradeEffect,
  typeId: string,
  isStructure: boolean
): boolean {
  if (effect.targets && effect.targets.length > 0) return effect.targets.includes(typeId);
  if (effect.unitTypes && effect.unitTypes.length > 0) {
    if (isStructure) return effect.unitTypes.includes('structure');
    const category = UNIT_TYPES[typeId];
    return category !== undefined && effect.unitTypes.includes(category);
  }
  return true;
}

/** Apply the effects of one upgrade to an entity it affects. */
export function applyUpgrade(entity: Entity, upgradeId: string, isNewEntity: boolean): void {
  const upgrade = RESEARCH_DEFINITIONS[upgradeId];
  if (!upgrade) return;

  const unit = entity.get<Unit>('Unit');
  const building = entity.get<Building>('Building');
  const typeId = unit?.unitId ?? building?.buildingId;
  if (!typeId) return;

  for (const effect of upgrade.effects) {
    if (!doesUpgradeAffect(effect, typeId, building !== undefined)) continue;
    applyEffect(entity, effect, unit, building, isNewEntity);
  }
}

/** Apply everything a player has already researched to a new entity. */
export function applyCompletedUpgrades(
  entity: Entity,
  hasResearch: (upgradeId: string) => boolean
): void {
  for (const upgradeId of getAllUpgradeIds()) {
    if (hasResearch(upgradeId)) applyUpgrade(entity, upgradeId, true);
  }
}

function applyEffect(
  entity: Entity,
  effect: UpgradeEffect,
  unit: Unit | undefined,
  building: Building | undefined,
  isNewEntity: boolean
): void {
  const { value } = effect;

  switch (effect.type) {
    case 'damage_bonus':
      if (unit && unit.attackDamage > 0) {
        unit.upgrades.damage += value;
        unit.attackDamage += value;
      } else if (building && building.attackDamage > 0) {
        building.attackDamage += value;
      }
      break;

    case 'range_bonus':
      if (unit && unit.attackRange > 0) {
        unit.upgrades.range += value;
        unit.attackRange += value;
      } else if (building && (building.attackRange > 0 || building.isBunker)) {
        building.attackRange += value;
      }
      break;

    case 'attack_speed':
      if (unit) {
        unit.upgrades.attackSpeed *= 1 + value;
        unit.attackSpeed *= 1 + value;
      } else if (building) {
        building.attackSpeed *= 1 + value;
      }
      break;

    case 'speed_bonus':
      if (unit) {
        unit.upgrades.speed *= 1 + value;
        unit.speed *= 1 + value;
        unit.maxSpeed *= 1 + value;
      }
      break;

    case 'transform_speed':
      if (unit) unit.upgrades.transformSpeed *= 1 + value;
      break;

    case 'detection':
      if (unit) {
        unit.isDetector = true;
        unit.detectionRange = Math.max(unit.detectionRange, value);
      }
      break;

    case 'armor_bonus': {
      const health = entity.get<Health>('Health');
      if (health) health.armor += value;
      break;
    }

    case 'health_bonus': {
      const health = entity.get<Health>('Health');
      if (health) {
        health.max += value;
        health.current += value;
      }
      break;
    }

    case 'energy_regen': {
      const ability = entity.get<Ability>('Ability');
      if (ability) ability.energyRegen *= 1 + value;
      break;
    }

    case 'starting_energy': {
      const ability = entity.get<Ability>('Ability');
      if (ability && isNewEntity) {
        ability.energy = Math.min(ability.maxEnergy, ability.energy + value);
      }
      break;
    }

    case 'ability_unlock':
      // Abilities check their own research requirement when used
      break;
  }
}
