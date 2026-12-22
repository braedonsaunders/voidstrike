/**
 * Weapon fire from structures: turrets, and troops shooting out of a garrison.
 */

import type { IGameInstance } from '../core/IGameInstance';
import type { Entity } from '../ecs/Entity';
import type { DamageType } from '../components/unit/types';
import { Building } from '../components/Building';
import { Health } from '../components/Health';
import { Transform } from '../components/Transform';
import { Unit } from '../components/Unit';
import AssetManager from '@/assets/AssetManager';
import { getDamageMultiplier } from '@/data/combat/combat';
import { DEFAULT_PROJECTILE, getProjectileType, isInstantProjectile } from '@/data/projectiles';
import { deterministicDamage } from '@/utils/DeterministicMath';

/** Height above the ground that structures fire from. */
const MUZZLE_HEIGHT = 1.5;

export interface StructureWeapon {
  structureId: number;
  /** Unit or building type, used for sounds and muzzle effects. */
  weaponOwnerType: string;
  playerId: string;
  faction: string;
  damage: number;
  damageType: DamageType;
  projectileType: string;
  splashRadius: number;
}

export function fireFromStructure(
  game: IGameInstance,
  weapon: StructureWeapon,
  origin: Transform,
  target: Entity
): void {
  const targetHealth = target.get<Health>('Health');
  const targetTransform = target.get<Transform>('Transform');
  if (!targetHealth || !targetTransform) return;

  const targetUnit = target.get<Unit>('Unit');
  const targetBuilding = target.get<Building>('Building');
  const armor = weapon.damageType === 'psionic' ? 0 : targetHealth.getArmor();
  const damage = deterministicDamage(
    weapon.damage,
    getDamageMultiplier(weapon.damageType, targetHealth.armorType),
    armor
  );
  const targetIsFlying = targetUnit?.isFlying ?? false;
  const targetHeight =
    targetIsFlying && targetUnit ? AssetManager.getAirborneHeight(targetUnit.unitId) : 0.5;
  const isInstant = isInstantProjectile(weapon.projectileType);

  if (isInstant) {
    targetHealth.applyDamageRaw(damage, game.getGameTime(), weapon.playerId);
  } else {
    game.projectileSystem.spawnProjectile({
      sourceEntityId: weapon.structureId,
      sourcePlayerId: weapon.playerId,
      sourceFaction: weapon.faction,
      startX: origin.x,
      startY: origin.y,
      startZ: origin.z + MUZZLE_HEIGHT,
      targetEntityId: target.id,
      targetX: targetTransform.x,
      targetY: targetTransform.y,
      targetZ: targetTransform.z + targetHeight,
      projectileType: getProjectileType(weapon.projectileType) ?? DEFAULT_PROJECTILE,
      damage,
      rawDamage: weapon.damage,
      damageType: weapon.damageType,
      splashRadius: weapon.splashRadius,
    });
  }

  game.eventBus.emit('combat:attack', {
    attackerId: weapon.weaponOwnerType,
    attackerEntityId: weapon.structureId,
    attackerPos: { x: origin.x, y: origin.y },
    targetId: target.id,
    targetPos: { x: targetTransform.x, y: targetTransform.y },
    targetUnitType: targetUnit?.unitId ?? targetBuilding?.buildingId,
    damage: isInstant ? damage : 0,
    damageType: weapon.damageType,
    targetIsFlying,
    attackerIsFlying: false,
    attackerFaction: weapon.faction,
    fromBuilding: true,
  });
}
