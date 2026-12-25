import { Component } from '../ecs/Component';

export type ArmorType = 'light' | 'armored' | 'massive' | 'structure';

export class Health extends Component {
  public readonly type = 'Health';

  public current: number;
  public max: number;
  public armor: number;
  /** Temporary change to armor from buffs and debuffs. */
  public armorModifier: number = 0;
  public armorType: ArmorType;
  public regeneration: number; // HP per second

  // Shield (Synthesis units)
  public shield: number;
  public maxShield: number;
  public shieldRegeneration: number;
  public shieldRegenDelay: number; // Seconds before regen starts
  private lastDamageTime: number;
  /** Player who dealt the most recent damage, credited with the kill. */
  public lastAttacker: string | null = null;

  // Debug: invincibility for god mode
  /** Share of every blow that gets through. */
  public damageTaken = 1;
  public isInvincible: boolean = false;
  /** Whoever steers it is just getting out of the way. */
  public isEvading = false;
  /** Blows that have come to nothing because of that. */
  public evaded = 0;
  /** Who dealt the most recent damage, if it was a unit. */
  public lastAttackerId: number | null = null;

  constructor(
    max: number,
    armor = 0,
    armorType: ArmorType = 'light',
    regeneration = 0,
    maxShield = 0,
    shieldRegeneration = 0,
    shieldRegenDelay = 5
  ) {
    super();
    this.max = max;
    this.current = max;
    this.armor = armor;
    this.armorType = armorType;
    this.regeneration = regeneration;
    this.maxShield = maxShield;
    this.shield = maxShield;
    this.shieldRegeneration = shieldRegeneration;
    this.shieldRegenDelay = shieldRegenDelay;
    this.lastDamageTime = 0;
  }

  /** For a unit or building with these properties. */
  public static for(
    definition: {
      maxHealth: number;
      armor: number;
      regeneration?: number;
      maxShield?: number;
      shieldRegeneration?: number;
    },
    armorType: ArmorType
  ): Health {
    const { maxHealth, armor, regeneration, maxShield, shieldRegeneration } = definition;
    return new Health(maxHealth, armor, armorType, regeneration, maxShield, shieldRegeneration);
  }

  /** Armor after temporary effects. */
  public getArmor(): number {
    return Math.max(0, this.armor + this.armorModifier);
  }

  public takeDamage(
    amount: number,
    gameTime: number,
    attacker: string | null = null,
    attackerId: number | null = null
  ): number {
    return this.applyDamageRaw(
      Math.max(1, amount - this.getArmor()),
      gameTime,
      attacker,
      attackerId
    );
  }

  /**
   * Apply damage directly without armor reduction.
   * Used when damage has already been calculated with armor factored in (e.g., projectile impacts).
   */
  public applyDamageRaw(
    amount: number,
    gameTime: number,
    attacker: string | null = null,
    attackerId: number | null = null
  ): number {
    // God mode - no damage
    if (this.isInvincible) return 0;
    if (this.isEvading && amount !== Infinity) {
      this.evaded++;
      return 0;
    }

    this.lastDamageTime = gameTime;
    if (attacker !== null) this.lastAttacker = attacker;
    this.lastAttackerId = attackerId;

    // Shots by hand come in fractions of the usual ones
    const damage = Math.max(Math.min(1, amount), amount * this.damageTaken, 0.1);

    // Damage shield first
    if (this.shield > 0) {
      if (this.shield >= damage) {
        this.shield -= damage;
        return damage;
      } else {
        const overflow = damage - this.shield;
        this.shield = 0;
        this.current -= overflow;
      }
    } else {
      this.current -= damage;
    }

    this.current = Math.max(0, this.current);
    return damage;
  }

  /** In seconds of the match. */
  public wasHitSince(gameTime: number): boolean {
    return this.lastDamageTime > 0 && this.lastDamageTime >= gameTime;
  }

  public heal(amount: number): number {
    const actualHeal = Math.min(amount, this.max - this.current);
    this.current += actualHeal;
    return actualHeal;
  }

  public regenerate(deltaTime: number, gameTime: number): void {
    // The dead are only removed at the end of a tick, and must not come back before
    if (this.isDead()) return;

    // Health regeneration
    if (this.regeneration > 0 && this.current < this.max) {
      this.current = Math.min(this.max, this.current + this.regeneration * deltaTime);
    }

    // Shield regeneration (with delay after taking damage)
    if (
      this.shieldRegeneration > 0 &&
      this.shield < this.maxShield &&
      gameTime - this.lastDamageTime >= this.shieldRegenDelay
    ) {
      this.shield = Math.min(this.maxShield, this.shield + this.shieldRegeneration * deltaTime);
    }
  }

  public isDead(): boolean {
    return this.current <= 0;
  }

  public getHealthPercent(): number {
    return this.current / this.max;
  }

  public getShieldPercent(): number {
    return this.maxShield > 0 ? this.shield / this.maxShield : 0;
  }

  public getTotalHealthPercent(): number {
    const totalMax = this.max + this.maxShield;
    const totalCurrent = this.current + this.shield;
    return totalCurrent / totalMax;
  }
}
