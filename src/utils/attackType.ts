/**
 * Get attack type indicator text for unit tooltips.
 */
export function getAttackTypeText(unitDef: {
  attackDamage?: number;
  canAttackGround?: boolean;
  canAttackAir?: boolean;
}): string {
  if (!unitDef) return '';

  const canAttackGround = unitDef.canAttackGround ?? (unitDef.attackDamage ?? 0) > 0;
  const canAttackAir = unitDef.canAttackAir ?? false;

  if (!canAttackGround && !canAttackAir) {
    return 'No attack';
  } else if (canAttackGround && canAttackAir) {
    return 'Attacks ground and air';
  } else if (canAttackGround) {
    return 'Attacks ground only';
  } else {
    return 'Attacks air only';
  }
}
