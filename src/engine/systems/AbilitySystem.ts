import { getPattern } from '../pilot/support';
import { getFaction } from '@/data/factions';
import { System } from '../ecs/System';
import type { Entity } from '../ecs/Entity';
import type { IGameInstance } from '../core/IGameInstance';
import type { GameCommand } from '../core/GameCommand';
import { Ability, AbilityDefinition, getRequiredResearch } from '../components/Ability';
import { Building } from '../components/Building';
import { Health } from '../components/Health';
import { Selectable } from '../components/Selectable';
import { Transform } from '../components/Transform';
import { Unit } from '../components/Unit';
import { isEnemy } from '../combat/TargetAcquisition';
import { RecastNavigation } from '../pathfinding/RecastNavigation';
import { getDamageMultiplier } from '@/data/combat/combat';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import {
  deterministicCos,
  deterministicDistance as distance,
  deterministicSin,
} from '@/utils/DeterministicMath';

interface Point {
  x: number;
  y: number;
}

interface AbilityCommand {
  entityIds: number[];
  abilityId: string;
  targetPosition?: Point;
  targetEntityId?: number;
}

/** A unit walking into range to use an ability. */
interface PendingCast {
  abilityId: string;
  targetPosition?: Point;
  targetEntityId?: number;
}

/** Damage that lands after a delay, such as a nuke in flight. */
interface DelayedEffect {
  executeTick: number;
  apply: () => void;
}

interface AreaDamage {
  position: Point;
  radius: number;
  damage: number;
  /** Share of the damage still dealt at the edge of the area. */
  edgeFraction: number;
  /** Player who gets credit for what is destroyed. */
  attacker: string;
  /** Which of their units, if somebody wants to know. */
  attackerId?: number;
  /** Hits the attacker's own side as well. */
  hitsEveryone?: boolean;
  hits?: { air?: boolean; ground?: boolean };
}

interface SupportCall {
  entityId: number;
  playerId: string;
  faction: string;
  position: Point;
}

/** Times are in seconds, and distances in meters. */
const SUPPORT = {
  artillery: {
    effect: 'artillery',
    count: 10,
    spread: 7,
    delay: 1.3,
    pause: 0.22,
    flight: 0.6,
    radius: 3.4,
    damage: 70,
  },
  acid: {
    effect: 'acid_rain',
    count: 8,
    spread: 6,
    delay: 1.1,
    pause: 0.18,
    flight: 0.6,
    radius: 3,
    damage: 42,
  },
  /** Quick and exact. It leaves less time to get away than the others. */
  lance: {
    effect: 'lance',
    count: 10,
    spread: 5.5,
    delay: 0.9,
    pause: 0.17,
    flight: 0.3,
    radius: 3,
    damage: 62,
  },
  brood: { unitType: 'ripper', count: 8, lifetime: 25, hatchesAfter: 2.2 },
} as const;

const TICKS_PER_SECOND = 20;
/** How long it takes until these arrive, for everybody to see where they come from. */
const EMP_FLIGHT_SECONDS = 0.35;
const MISSILE_FLIGHT_SECONDS = 0.6;
const DROP_SECONDS = 0.9;
const NUKE_DELAY_SECONDS = 10;
const STIM_HEALTH_COST = 10;
const STIM_BONUS = 0.5;
const SPEED_BOOST = 0.5;
const ANTI_ARMOR_REDUCTION = 3;
const SUPPLY_DROP_BONUS = 8;
/** Extra reach allowed so units standing at the edge of range do not shuffle. */
const RANGE_TOLERANCE = 0.5;
/** Jumping units may land at most this far from the requested point. */
const MAX_LANDING_OFFSET = 3;

/** A storm rages in bursts rather than striking once. */
const STORM_BURSTS = 6;
const BURROW_REGENERATION = 4;
const SPAWNED_GNATS = 3;

/** Orders that a buried creature has to come up for. */
const SURFACING_ORDERS = new Set<GameCommand['type']>([
  'MOVE',
  'ATTACK',
  'ATTACK_MOVE',
  'PATROL',
  'STOP',
]);

const SPEED_BUFF_ABILITIES = new Set(['afterburners', 'boost']);
const MODE_ABILITIES = new Set([
  'transform_inferno',
  'transform_assault',
  'bombardment_mode',
  'high_impact_payload',
]);

/** Abilities with which each unit moves itself. */
const LEAPS = new Set(['jet_pack', 'phase_step']);

export class AbilitySystem extends System {
  public readonly name = 'AbilitySystem';

  private delayedEffects: DelayedEffect[] = [];
  private readonly pendingCasts = new Map<number, PendingCast>();

  constructor(game: IGameInstance) {
    super(game);
    this.game.eventBus.on('command:ability', this.handleAbilityCommand.bind(this));
    this.game.eventBus.on('pilot:support', this.bringSupport.bind(this));
    this.game.eventBus.on('command:received', (command: GameCommand) => {
      if (command.queue) return;
      for (const id of command.entityIds) {
        this.pendingCasts.delete(id);
        if (SURFACING_ORDERS.has(command.type)) this.surface(this.world.getEntity(id));
      }
    });
  }

  // ==================== CASTING ====================

  private handleAbilityCommand(command: AbilityCommand): void {
    const casters = command.entityIds
      .map((id) => this.world.getEntity(id))
      .filter((entity): entity is Entity => this.isAbleToCast(entity, command.abilityId));
    if (casters.length === 0) return;

    const definition = casters[0]
      .get<Ability>('Ability')!
      .getAbility(command.abilityId)!.definition;
    const target = this.resolveTarget(casters[0], definition, command);
    if (!target.isValid) {
      this.reportError(casters[0], target.reason);
      return;
    }

    const isTargeted = definition.targetType !== 'self' && definition.targetType !== 'none';
    // One caster is enough for a targeted ability, except when each unit moves itself
    const chosen =
      isTargeted && !LEAPS.has(definition.id) && target.position
        ? [this.findClosest(casters, target.position)]
        : casters;

    for (const caster of chosen) this.castOrApproach(caster, definition, command);
  }

  private isAbleToCast(entity: Entity | undefined, abilityId: string): boolean {
    if (!entity || entity.isDestroyed() || entity.get<Health>('Health')?.isDead()) return false;
    const unit = entity.get<Unit>('Unit');
    const building = entity.get<Building>('Building');
    if (unit?.isDisabled() || unit?.state === 'loaded' || unit?.state === 'transforming') {
      return false;
    }
    if (building && !building.isComplete()) return false;

    const ability = entity.get<Ability>('Ability');
    const state = ability?.getAbility(abilityId);
    if (!ability || !state || state.definition.isPassive) return false;
    // Switching a cloak off is free
    if (abilityId === 'cloak' && unit?.isCloaked) return true;
    return ability.canUseAbility(abilityId) && this.isUnlocked(entity, state.definition);
  }

  private isUnlocked(entity: Entity, definition: AbilityDefinition): boolean {
    if (!this.game.config.lockedAbilities) return true;
    const casterType =
      entity.get<Unit>('Unit')?.unitId ?? entity.get<Building>('Building')?.buildingId ?? '';
    const research = getRequiredResearch(definition, casterType);
    return !research || this.game.statePort.hasResearch(this.getOwner(entity), research);
  }

  /** Check the target of an ability and work out where it is. */
  private resolveTarget(
    caster: Entity,
    definition: AbilityDefinition,
    cast: PendingCast
  ): { isValid: true; position?: Point } | { isValid: false; reason: string } {
    switch (definition.targetType) {
      case 'none':
      case 'self':
        return { isValid: true };

      case 'point':
        return cast.targetPosition
          ? { isValid: true, position: cast.targetPosition }
          : { isValid: false, reason: 'Choose a location' };

      case 'unit':
      case 'ally': {
        const target =
          cast.targetEntityId === undefined ? undefined : this.world.getEntity(cast.targetEntityId);
        const transform = target?.get<Transform>('Transform');
        if (!target || !transform || target.get<Health>('Health')?.isDead()) {
          return { isValid: false, reason: 'Choose a target' };
        }

        const isHostile = this.isHostile(caster, target);
        if (definition.targetType === 'ally' && isHostile) {
          return { isValid: false, reason: 'Must target your own units' };
        }
        if (definition.targetType === 'unit' && !isHostile) {
          return { isValid: false, reason: 'Must target an enemy' };
        }

        const unit = target.get<Unit>('Unit');
        if (isHostile && unit && !unit.isVisibleTo(this.getOwner(caster))) {
          return { isValid: false, reason: 'Choose a target' };
        }
        const reason = this.getTargetProblem(definition.id, target, unit);
        return reason ? { isValid: false, reason } : { isValid: true, position: transform };
      }
    }
  }

  private getTargetProblem(
    abilityId: string,
    target: Entity,
    unit: Unit | undefined
  ): string | null {
    switch (abilityId) {
      case 'snipe':
      case 'heal':
      case 'mend':
        return unit?.isBiological ? null : 'Must target a biological unit';
      case 'overcharge':
      case 'quicken':
        return target.get<Building>('Building')?.canProduce.length
          ? null
          : 'Must target a building that produces units';
      case 'interference_matrix':
        return unit?.isMechanical ? null : 'Must target a mechanical unit';
      case 'anti_armor_missile':
        return unit ? null : 'Must target a unit';
      case 'load':
        return unit && !unit.isFlying && !unit.isTransport ? null : 'Cannot load that';
      case 'supply_drop':
        return target.get<Building>('Building')?.buildingId === 'supply_cache'
          ? null
          : 'Must target a Supply Cache';
      default:
        return null;
    }
  }

  private castOrApproach(caster: Entity, definition: AbilityDefinition, cast: PendingCast): void {
    const target = this.resolveTarget(caster, definition, cast);
    if (!target.isValid) return;

    const transform = caster.get<Transform>('Transform');
    const unit = caster.get<Unit>('Unit');
    const { position } = target;
    const hasRange = definition.range > 0 && position && transform;
    if (
      hasRange &&
      distance(transform.x, transform.y, position.x, position.y) >
        definition.range + RANGE_TOLERANCE + this.getTargetRadius(cast.targetEntityId)
    ) {
      if (unit?.pilot) {
        this.reportError(caster, 'Out of range');
        return;
      }
      if (!unit || !unit.canMoveInCurrentMode()) return;
      if (!this.pendingCasts.has(caster.id) || unit.state !== 'moving') {
        unit.setMoveTarget(position.x, position.y);
      } else {
        unit.moveToPosition(position.x, position.y);
      }
      this.pendingCasts.set(caster.id, {
        abilityId: definition.id,
        targetPosition: cast.targetPosition,
        targetEntityId: cast.targetEntityId,
      });
      return;
    }

    if (this.pendingCasts.delete(caster.id)) unit?.clearTarget();
    this.cast(caster, definition, cast);
  }

  private getTargetRadius(entityId: number | undefined): number {
    if (entityId === undefined) return 0;
    const target = this.world.getEntity(entityId);
    const building = target?.get<Building>('Building');
    return building
      ? Math.max(building.width, building.height) / 2
      : (target?.get<Unit>('Unit')?.collisionRadius ?? 0);
  }

  private cast(caster: Entity, definition: AbilityDefinition, cast: PendingCast): void {
    const ability = caster.get<Ability>('Ability')!;
    const unit = caster.get<Unit>('Unit');

    if (definition.id === 'cloak') {
      this.toggleCloak(caster, unit, ability, definition);
      return;
    }
    if (!this.applyAbility(caster, definition, cast)) return;

    ability.useAbility(definition.id);
    const transform = caster.get<Transform>('Transform');
    this.game.eventBus.emit('ability:used', {
      casterId: caster.id,
      abilityId: definition.id,
      casterPos: transform && { x: transform.x, y: transform.y },
      targetPos: cast.targetPosition,
      targetEntityId: cast.targetEntityId,
    });
  }

  // ==================== EFFECTS ====================

  /** Carry out an ability. Returns false if it could not be used after all. */
  private applyAbility(caster: Entity, definition: AbilityDefinition, cast: PendingCast): boolean {
    const { id } = definition;
    const unit = caster.get<Unit>('Unit');
    const point = cast.targetPosition;
    const target =
      cast.targetEntityId === undefined ? undefined : this.world.getEntity(cast.targetEntityId);
    const playerId = this.getOwner(caster);
    const damage = definition.damage ?? 0;
    const radius = definition.aoeRadius ?? 0;
    const duration = definition.duration ?? 0;

    if (MODE_ABILITIES.has(id)) return this.switchMode(caster, unit);
    if (SPEED_BUFF_ABILITIES.has(id)) {
      unit?.applyBuff(id, duration, { moveSpeedBonus: SPEED_BOOST });
      return unit !== undefined;
    }

    switch (id) {
      case 'stim_pack':
        return this.useStim(caster, unit, duration);

      case 'jet_pack':
        return point !== undefined && this.jump(caster, point, 'jet_pack');

      case 'warp_jump':
        return point !== undefined && this.jump(caster, point, 'tactical_jump');

      case 'grenade':
        this.strikeArea(caster, id, 0.5, {
          position: point!,
          radius,
          damage,
          edgeFraction: 0.5,
          attacker: playerId,
          hits: { ground: true },
        });
        return true;

      case 'flak_barrage':
        this.strikeArea(caster, id, 0.5, {
          position: point!,
          radius,
          damage,
          edgeFraction: 0.75,
          attacker: playerId,
          hits: { air: true },
        });
        return true;

      case 'shore_bombardment':
        this.strikeArea(caster, id, 1.5, {
          position: point!,
          radius,
          damage,
          edgeFraction: 0.5,
          attacker: playerId,
          hits: { ground: true },
        });
        return true;

      case 'psionic_storm':
        this.rageStorm(point!, radius, damage, duration, playerId);
        return true;

      case 'acid_barrage':
        this.strikeArea(caster, id, 1.2, {
          position: point!,
          radius,
          damage,
          edgeFraction: 0.5,
          attacker: playerId,
          hits: { ground: true },
        });
        return true;

      case 'detonate':
        return this.detonate(caster, damage, radius, playerId);

      case 'restore_shields':
        return this.restoreShields(caster, radius, definition.damage ?? 0);

      case 'overcharge':
      case 'quicken': {
        const building = target!.get<Building>('Building')!;
        building.boostedUntil = this.game.getGameTime() + duration;
        this.emitEffect(id, this.getPosition(target!), { duration, radius: building.width * 0.8 });
        return true;
      }

      case 'recall':
        return this.recall(caster, point!, radius);

      case 'phase_step':
        return point !== undefined && this.jump(caster, point, 'phase_step');

      case 'burrow':
        return this.toggleBurrow(caster, unit);

      case 'mend':
        target!.get<Health>('Health')!.heal(damage);
        this.emitEffect('mend', this.getPosition(target!), {
          from: this.getPosition(caster),
          targetId: target!.id,
        });
        return true;

      case 'plant_tendril':
        return this.plantTendril(caster, point!);

      case 'spawn_gnats':
        this.spawnGnats(caster, duration, playerId);
        return true;

      case 'nuke':
        this.launchNuke(point!, damage, radius, playerId);
        return true;

      case 'emp_round':
        this.emitEffect('emp_launch', point!, {
          from: this.getPosition(caster),
          duration: EMP_FLIGHT_SECONDS,
        });
        this.schedule(EMP_FLIGHT_SECONDS, () => this.detonateEMP(caster, point!, radius));
        return true;

      case 'scanner_sweep':
        this.game.eventBus.emit('vision:reveal', { playerId, position: point!, radius, duration });
        this.emitEffect('scanner', point!, { radius, duration, playerId });
        return true;

      case 'depth_charge_defense':
        return this.dropDepthCharges(caster, damage, radius);

      case 'snipe':
        this.emitEffect('snipe', this.getPosition(target!), {
          from: this.getPosition(caster),
          targetId: target!.id,
        });
        this.shootTarget(caster, target!, damage, 'ability_snipe');
        return true;

      case 'power_cannon':
      case 'yamato_cannon':
        this.chargeCannon(caster, target!, definition);
        return true;

      case 'anti_armor_missile':
        this.emitEffect('anti_armor_launch', this.getPosition(target!), {
          from: this.getPosition(caster),
          targetId: target!.id,
          duration: MISSILE_FLIGHT_SECONDS,
        });
        this.schedule(MISSILE_FLIGHT_SECONDS, () => {
          const victim = target!;
          if (victim.isDestroyed() || victim.get<Health>('Health')?.isDead()) return;
          this.dealDamage(victim, damage, playerId);
          victim.get<Unit>('Unit')?.applyBuff(id, duration, { armorBonus: -ANTI_ARMOR_REDUCTION });
          this.emitEffect('anti_armor', this.getPosition(victim), { targetId: victim.id });
        });
        return true;

      case 'interference_matrix': {
        const victim = target!.get<Unit>('Unit');
        victim?.applyBuff(id, duration, { disabled: 1 });
        this.emitEffect('interference_matrix', this.getPosition(target!), {
          targetId: target!.id,
          duration,
        });
        return victim !== undefined;
      }

      case 'heal':
        unit?.setHealTarget(target!.id);
        return true;

      case 'load':
        this.game.eventBus.emit('command:load', { transportId: caster.id, unitIds: [target!.id] });
        return true;

      case 'unload':
        this.game.eventBus.emit('command:unload', { transportId: caster.id });
        return true;

      case 'beach_assault':
        this.game.eventBus.emit('command:unload', { transportId: caster.id, position: point });
        return true;

      case 'submerge':
        return this.toggleSubmerge(caster, unit);

      case 'auto_turret':
        return this.deployTurret(caster, point!, duration);

      case 'mule':
        this.dropDrone(playerId, point!, duration);
        return true;

      case 'supply_drop':
        return this.dropSupplies(target!);

      default:
        return false;
    }
  }

  private toggleCloak(
    caster: Entity,
    unit: Unit | undefined,
    ability: Ability,
    definition: AbilityDefinition
  ): void {
    if (!unit?.canCloak) return;
    if (unit.isCloaked) unit.setCloak(false);
    else if (ability.useAbility(definition.id)) unit.setCloak(true);
    this.game.eventBus.emit('unit:cloakToggle', {
      entityId: caster.id,
      isCloaked: unit.isCloaked,
    });
  }

  private rageStorm(
    position: Point,
    radius: number,
    damage: number,
    duration: number,
    attacker: string
  ): void {
    this.emitEffect('psionic_storm', position, { radius, duration });
    for (let burst = 0; burst < STORM_BURSTS; burst++) {
      this.schedule((burst / STORM_BURSTS) * duration, () =>
        this.damageArea({
          position,
          radius,
          damage: damage / STORM_BURSTS,
          edgeFraction: 1,
          attacker,
          hitsEveryone: true,
        })
      );
    }
  }

  private detonate(caster: Entity, damage: number, radius: number, attacker: string): boolean {
    const position = { ...this.getPosition(caster) };
    this.damageArea({
      position,
      radius,
      damage,
      edgeFraction: 0.4,
      attacker,
      hits: { ground: true },
    });
    this.emitEffect('detonate', position, { radius });
    caster.get<Health>('Health')!.applyDamageRaw(Infinity, this.game.getGameTime());
    return true;
  }

  private restoreShields(caster: Entity, radius: number, amount: number): boolean {
    let isUseful = false;
    for (const entity of this.getUnitsNear(this.getPosition(caster), radius)) {
      const health = entity.get<Health>('Health')!;
      if (this.isHostile(caster, entity) || health.isDead()) continue;
      if (health.shield >= health.maxShield) continue;
      health.shield = Math.min(health.maxShield, health.shield + amount);
      isUseful = true;
      this.emitEffect('shield_restored', this.getPosition(entity), {
        from: this.getPosition(caster),
        casterId: caster.id,
        targetId: entity.id,
      });
    }
    if (!isUseful) {
      this.reportError(caster, 'No shields to restore nearby');
      return false;
    }
    this.emitEffect('restore_shields', this.getPosition(caster), { radius });
    return true;
  }

  /** Brings a player's own units to the caster. */
  private recall(caster: Entity, from: Point, radius: number): boolean {
    const home = this.getPosition(caster);
    const navigation = RecastNavigation.getInstance();
    let count = 0;
    for (const entity of this.getUnitsNear(from, radius)) {
      const unit = entity.get<Unit>('Unit')!;
      if (entity.id === caster.id || this.getOwner(entity) !== this.getOwner(caster)) continue;
      // In rings around the caster, so that they do not land on top of each other
      const ring = 1 + Math.floor(count / 8);
      const angle = ((count % 8) / 8) * Math.PI * 2;
      const wanted = {
        x: home.x + deterministicCos(angle) * ring * 2,
        y: home.y + deterministicSin(angle) * ring * 2,
      };
      const landing = unit.isFlying
        ? wanted
        : navigation.findNearestPoint(wanted.x, wanted.y, unit.movementDomain);
      if (!landing) continue;
      this.moveTo(entity, unit, landing);
      count++;
    }
    if (count === 0) {
      this.reportError(caster, 'None of your units are there');
      return false;
    }
    this.emitEffect('recall', from, { radius });
    this.emitEffect('recall', home, { radius });
    return true;
  }

  private moveTo(entity: Entity, unit: Unit, { x, y }: Point): void {
    const transform = entity.get<Transform>('Transform')!;
    transform.x = x;
    transform.y = y;
    transform.z = this.game.getTerrainHeightAt(x, y);
    unit.clearTarget();
    this.world.unitGrid.update(entity.id, x, y, unit.collisionRadius);
  }

  /** Buried creatures cannot be seen, heal quickly and only strike what comes close. */
  private toggleBurrow(caster: Entity, unit: Unit | undefined): boolean {
    if (!unit?.canCloak) return false;
    if (unit.isCloaked) {
      this.surface(caster);
      return true;
    }
    unit.clearTarget();
    unit.setCloak(true);
    unit.isHoldingPosition = true;
    caster.get<Health>('Health')!.regeneration += BURROW_REGENERATION;
    this.emitEffect('burrow', this.getPosition(caster));
    return true;
  }

  private surface(entity: Entity | undefined): void {
    const unit = entity?.get<Unit>('Unit');
    if (!entity || !unit?.isCloaked || !UNIT_DEFINITIONS[unit.unitId]?.burrows) return;
    unit.setCloak(false);
    unit.isHoldingPosition = false;
    entity.get<Health>('Health')!.regeneration -= BURROW_REGENERATION;
    this.emitEffect('burrow', this.getPosition(entity));
  }

  private plantTendril(caster: Entity, { x, y }: Point): boolean {
    const playerId = this.getOwner(caster);
    const spot = { x: Math.round(x), y: Math.round(y) };
    if (!this.game.territorySystem.isCovered('growth', spot.x, spot.y, playerId)) {
      this.reportError(caster, 'Must be placed on growth');
      return false;
    }
    if (!this.game.isValidBuildingPlacement(spot.x, spot.y, 1, 1, undefined, true)) {
      this.reportError(caster, 'Cannot build there');
      return false;
    }
    this.game.eventBus.emit('building:spawn', { buildingType: 'tendril', ...spot, playerId });
    return true;
  }

  private spawnGnats(caster: Entity, lifetime: number, playerId: string): void {
    const { x, y } = this.getPosition(caster);
    for (let i = 0; i < SPAWNED_GNATS; i++) {
      const position = { x: x + (i - 1) * 1.5, y: y + 1.5 };
      this.game.eventBus.emit('unit:spawn', { unitType: 'gnat', ...position, playerId, lifetime });
    }
    this.emitEffect('spawn_gnats', { x, y });
  }

  private toggleSubmerge(caster: Entity, unit: Unit | undefined): boolean {
    if (!unit?.toggleSubmerge()) return false;
    this.game.eventBus.emit('unit:submergeToggle', {
      entityId: caster.id,
      isSubmerged: unit.isSubmerged,
    });
    return true;
  }

  private switchMode(caster: Entity, unit: Unit | undefined): boolean {
    const mode = unit?.getNextMode();
    if (!unit || !mode) return false;

    // An aircraft can only set down where it can stand
    const isLanding = unit.isFlying && !mode.isFlying;
    const { x, y } = caster.get<Transform>('Transform')!;
    if (isLanding && !RecastNavigation.getInstance().isWalkable(x, y, 'ground')) {
      this.reportError(caster, 'Cannot land here');
      return false;
    }

    const fromMode = unit.currentMode;
    unit.clearTarget();
    if (!unit.startTransform(mode.id)) return false;
    this.game.eventBus.emit('unit:transformStart', {
      entityId: caster.id,
      fromMode,
      toMode: mode.id,
    });
    return true;
  }

  private useStim(caster: Entity, unit: Unit | undefined, duration: number): boolean {
    const health = caster.get<Health>('Health');
    if (!unit || !health || health.current <= STIM_HEALTH_COST) return false;
    health.current -= STIM_HEALTH_COST;
    unit.applyBuff('stim', duration, {
      attackSpeedBonus: STIM_BONUS,
      moveSpeedBonus: STIM_BONUS,
    });
    this.emitEffect('stim', this.getPosition(caster), { casterId: caster.id });
    return true;
  }

  private jump(caster: Entity, point: Point, effect: string): boolean {
    const transform = caster.get<Transform>('Transform')!;
    const unit = caster.get<Unit>('Unit')!;
    const { mapWidth, mapHeight } = this.game.config;

    const landing = unit.isFlying
      ? {
          x: Math.min(Math.max(point.x, 1), mapWidth - 1),
          y: Math.min(Math.max(point.y, 1), mapHeight - 1),
        }
      : RecastNavigation.getInstance().findNearestPoint(point.x, point.y, unit.movementDomain);
    if (!landing || distance(landing.x, landing.y, point.x, point.y) > MAX_LANDING_OFFSET) {
      this.reportError(caster, 'Cannot land there');
      return false;
    }

    const from = { x: transform.x, y: transform.y };
    this.emitEffect(`${effect}_start`, from, { casterId: caster.id });
    unit.clearTarget();
    transform.setPosition(landing.x, landing.y, this.game.getTerrainHeightAt(landing.x, landing.y));
    transform.syncPrevious();
    this.emitEffect(`${effect}_end`, landing, { from, casterId: caster.id });
    return true;
  }

  private launchNuke(position: Point, damage: number, radius: number, attacker: string): void {
    this.game.eventBus.emit('ability:nuke_incoming', { position, delay: NUKE_DELAY_SECONDS });
    this.schedule(NUKE_DELAY_SECONDS, () => {
      this.damageArea({
        position,
        radius,
        damage,
        edgeFraction: 0.5,
        attacker,
        hitsEveryone: true,
      });
      this.game.eventBus.emit('ability:nuke_impact', { position, radius, damage });
    });
  }

  private detonateEMP(caster: Entity, position: Point, radius: number): void {
    for (const entity of this.world.getEntitiesWith('Transform', 'Health')) {
      const transform = entity.get<Transform>('Transform')!;
      if (distance(transform.x, transform.y, position.x, position.y) > radius) continue;
      if (!this.isHostile(caster, entity)) continue;
      entity.get<Health>('Health')!.shield = 0;
      const ability = entity.get<Ability>('Ability');
      if (ability) ability.energy = 0;
      entity.get<Unit>('Unit')?.setCloak(false);
    }
    this.emitEffect('emp', position, { radius });
  }

  private dropDepthCharges(caster: Entity, damage: number, radius: number): boolean {
    const origin = this.getPosition(caster);
    for (const entity of this.getUnitsNear(origin, radius)) {
      if (!entity.get<Unit>('Unit')!.isNaval || !this.isHostile(caster, entity)) continue;
      this.dealDamage(entity, damage, this.getOwner(caster));
    }
    this.emitEffect('depth_charge', origin, { radius });
    return true;
  }

  private chargeCannon(caster: Entity, target: Entity, definition: AbilityDefinition): void {
    const chargeSeconds = definition.duration ?? 2;
    const position = this.getPosition(caster);
    this.game.eventBus.emit('ability:channeling', {
      casterId: caster.id,
      abilityId: definition.id,
      duration: chargeSeconds,
      targetId: target.id,
    });
    this.game.eventBus.emit('ability:major', {
      abilityName: definition.name.toUpperCase(),
      position,
      color: 0xffaa00,
    });

    this.schedule(chargeSeconds, () => {
      if (caster.isDestroyed() || caster.get<Health>('Health')?.isDead()) return;
      if (target.isDestroyed() || target.get<Health>('Health')?.isDead()) return;
      this.shootTarget(caster, target, definition.damage ?? 0, 'ability_power_cannon');
      this.emitEffect('power_cannon', this.getPosition(target), {
        from: this.getPosition(caster),
        casterId: caster.id,
        targetId: target.id,
      });
    });
  }

  private deployTurret(caster: Entity, point: Point, duration: number): boolean {
    const x = Math.round(point.x);
    const y = Math.round(point.y);
    if (!this.game.isValidBuildingPlacement(x, y, 2, 2)) {
      this.reportError(caster, 'Cannot deploy there');
      return false;
    }
    this.game.eventBus.emit('building:spawn', {
      buildingType: 'defense_turret',
      x,
      y,
      playerId: this.getOwner(caster),
      completed: true,
      lifetime: duration,
    });
    this.emitEffect('auto_turret', { x, y });
    return true;
  }

  private dropDrone(playerId: string, point: Point, duration: number): void {
    const spot = RecastNavigation.getInstance().findNearestPoint(point.x, point.y, 'ground');
    const { x, y } = spot ?? point;
    this.emitEffect('mule_drop_launch', { x, y }, { playerId, duration: DROP_SECONDS });
    this.schedule(DROP_SECONDS, () => {
      this.game.eventBus.emit('unit:spawn', {
        unitType: getFaction('dominion').roles.worker,
        x,
        y,
        playerId,
        lifetime: duration,
        autoGather: true,
      });
      this.emitEffect('mule_drop', { x, y }, { playerId });
    });
  }

  private dropSupplies(target: Entity): boolean {
    const building = target.get<Building>('Building');
    if (!building) return false;

    if (building.isComplete() && building.hasBonusSupply) return false;
    this.emitEffect('supply_drop_launch', this.getPosition(target), { duration: DROP_SECONDS });
    this.schedule(DROP_SECONDS, () => {
      if (!target.isDestroyed()) this.landSupplies(target, building);
    });
    return true;
  }

  private landSupplies(target: Entity, building: Building): void {
    if (building.isComplete()) {
      if (building.hasBonusSupply) return;
      building.hasBonusSupply = true;
      building.supplyProvided += SUPPLY_DROP_BONUS;
    } else {
      building.buildProgress = 1;
      building.state = 'complete';
      const health = target.get<Health>('Health');
      if (health) health.current = health.max;
      this.game.eventBus.emit('building:complete', {
        entityId: target.id,
        buildingType: building.buildingId,
        playerId: this.getOwner(target),
        instant: true,
      });
    }
    this.emitEffect('supply_drop', this.getPosition(target), { targetId: target.id });
  }

  // ==================== DAMAGE ====================

  private shootTarget(
    caster: Entity,
    target: Entity,
    damage: number,
    projectileType: string
  ): void {
    const from = this.getPosition(caster);
    const to = this.getPosition(target);
    const unit = caster.get<Unit>('Unit');
    this.game.eventBus.emit('combat:attack', {
      attackerId: unit?.unitId ?? projectileType,
      attackerEntityId: caster.id,
      attackerPos: from,
      targetId: target.id,
      targetPos: to,
      damage,
      damageType: 'psionic',
      attackerIsFlying: unit?.isFlying ?? false,
      targetIsFlying: target.get<Unit>('Unit')?.isFlying ?? false,
      attackerFaction: unit?.faction ?? 'dominion',
    });
    this.dealDamage(target, damage, this.getOwner(caster), caster.id);
  }

  private dealDamage(target: Entity, amount: number, attacker: string, attackerId?: number): void {
    const health = target.get<Health>('Health');
    if (!health || health.isDead()) return;
    health.applyDamageRaw(amount, this.game.getGameTime(), attacker);

    const unit = target.get<Unit>('Unit');
    this.game.eventBus.emit('damage:dealt', {
      attackerEntityId: attackerId,
      targetId: target.id,
      damage: amount,
      targetPos: this.getPosition(target),
      targetIsFlying: unit?.isFlying ?? false,
      targetUnitType: unit?.unitId ?? target.get<Building>('Building')?.buildingId,
      targetPlayerId: this.getOwner(target),
      isKillingBlow: health.isDead(),
    });
  }

  private strikeArea(
    caster: Entity,
    effect: string,
    delaySeconds: number,
    strike: AreaDamage
  ): void {
    this.emitEffect(`${effect}_launch`, strike.position, {
      radius: strike.radius,
      duration: delaySeconds,
      from: this.getPosition(caster),
      casterId: caster.id,
    });
    this.schedule(delaySeconds, () => {
      this.damageArea(strike);
      this.emitEffect(effect, strike.position, { radius: strike.radius });
    });
  }

  /** What somebody has earned who fights in person. Every race helps in its own way. */
  private bringSupport({ entityId, playerId, faction, position }: SupportCall): void {
    const strike = { attacker: playerId, attackerId: entityId };
    // Everybody gets to see where it is going to hit
    this.emitEffect('support_called', position, { radius: 9 });
    const isSwarm = faction === 'swarm';
    const { effect, count, spread, delay, pause, flight, radius, damage } = isSwarm
      ? SUPPORT.acid
      : faction === 'synthesis'
        ? SUPPORT.lance
        : SUPPORT.artillery;
    getPattern(count).forEach((place, i) => {
      const at = { x: position.x + place.x * spread, y: position.y + place.y * spread };
      const lands = delay + i * pause;
      this.schedule(lands - flight, () =>
        this.emitEffect(`${effect}_launch`, at, { radius, duration: flight })
      );
      this.schedule(lands, () => {
        this.damageArea({
          ...strike,
          position: at,
          radius,
          damage,
          edgeFraction: 0.45,
          hits: { ground: true },
        });
        this.emitEffect(effect, at, { radius });
      });
    });
    if (!isSwarm) return;
    const { unitType, count: brood, lifetime, hatchesAfter } = SUPPORT.brood;
    this.schedule(hatchesAfter, () => {
      this.emitEffect('brood', position, { radius: 4 });
      for (const place of getPattern(brood)) {
        const [x, y] = [position.x + place.x * 3, position.y + place.y * 3];
        this.emitEffect('burrow', { x, y }, {});
        this.game.eventBus.emit('unit:spawn', { unitType, playerId, x, y, lifetime });
      }
    });
  }

  private damageArea(strike: AreaDamage): void {
    const { position, radius, damage, edgeFraction, attacker, attackerId, hitsEveryone, hits } =
      strike;
    const attackerTeam = this.game.getPlayerTeam(attacker);

    for (const entity of this.world.getEntitiesWith('Transform', 'Health', 'Selectable')) {
      const transform = entity.get<Transform>('Transform')!;
      const unit = entity.get<Unit>('Unit');
      const building = entity.get<Building>('Building');
      const owner = entity.get<Selectable>('Selectable')!;
      if (unit?.state === 'loaded') continue;
      if (hits && !(unit?.isFlying ? hits.air : hits.ground)) continue;
      const isHostile = isEnemy(attacker, attackerTeam, owner.playerId, owner.teamId);
      if (!isHostile && !hitsEveryone) continue;

      const size = building ? Math.min(building.width, building.height) / 2 : 0;
      const gap = Math.max(0, distance(transform.x, transform.y, position.x, position.y) - size);
      if (gap > radius) continue;

      const health = entity.get<Health>('Health')!;
      const falloff = 1 - (gap / radius) * (1 - edgeFraction);
      const multiplier = getDamageMultiplier('normal', health.armorType);
      this.dealDamage(entity, Math.round(damage * falloff * multiplier), attacker, attackerId);
    }
  }

  // ==================== UPDATE ====================

  public update(deltaTime: number): void {
    const currentTick = this.game.getCurrentTick();

    const due = this.delayedEffects.filter((effect) => effect.executeTick <= currentTick);
    if (due.length > 0) {
      this.delayedEffects = this.delayedEffects.filter(
        (effect) => effect.executeTick > currentTick
      );
      for (const effect of due) effect.apply();
    }

    for (const entity of this.world.getEntitiesWith('Ability')) {
      entity.get<Ability>('Ability')!.updateCooldowns(deltaTime / 1000);
    }

    for (const [entityId, cast] of [...this.pendingCasts]) {
      const caster = this.world.getEntity(entityId);
      if (!caster || !this.isAbleToCast(caster, cast.abilityId)) {
        this.pendingCasts.delete(entityId);
        continue;
      }
      const { definition } = caster.get<Ability>('Ability')!.getAbility(cast.abilityId)!;
      if (!this.resolveTarget(caster, definition, cast).isValid) {
        this.pendingCasts.delete(entityId);
        caster.get<Unit>('Unit')?.clearTarget();
        continue;
      }
      this.castOrApproach(caster, definition, cast);
    }

    this.autoHeal();
  }

  /** Healers without an assignment look after the most wounded unit in range. */
  private autoHeal(): void {
    for (const healer of this.world.getEntitiesWith('Unit', 'Ability', 'Transform')) {
      const unit = healer.get<Unit>('Unit')!;
      if (!unit.canHeal || unit.healTargetId !== null || unit.state === 'dead') continue;
      if (!healer.get<Ability>('Ability')!.canUseAbility('heal')) continue;

      const origin = healer.get<Transform>('Transform')!;
      let best: { id: number; fraction: number } | null = null;
      for (const entity of this.getUnitsNear(origin, unit.healRange)) {
        const health = entity.get<Health>('Health');
        if (entity.id === healer.id || !health || health.isDead()) continue;
        if (health.current >= health.max || !entity.get<Unit>('Unit')!.isBiological) continue;
        if (this.isHostile(healer, entity)) continue;
        const fraction = health.current / health.max;
        if (!best || fraction < best.fraction) best = { id: entity.id, fraction };
      }
      if (best) unit.setHealTarget(best.id);
    }
  }

  // ==================== HELPERS ====================

  private schedule(delaySeconds: number, apply: () => void): void {
    this.delayedEffects.push({
      executeTick: this.game.getCurrentTick() + Math.ceil(delaySeconds * TICKS_PER_SECOND),
      apply,
    });
  }

  private getUnitsNear(origin: Point, radius: number): Entity[] {
    const units: Entity[] = [];
    for (const id of this.world.unitGrid.queryRadius(origin.x, origin.y, radius)) {
      const entity = this.world.getEntity(id);
      const transform = entity?.get<Transform>('Transform');
      if (!entity?.get<Unit>('Unit') || !transform) continue;
      if (distance(transform.x, transform.y, origin.x, origin.y) <= radius) units.push(entity);
    }
    return units;
  }

  private findClosest(entities: Entity[], position: Point): Entity {
    let closest = entities[0];
    let closestDistance = Infinity;
    for (const entity of entities) {
      const { x, y } = this.getPosition(entity);
      const gap = distance(x, y, position.x, position.y);
      if (gap < closestDistance) {
        closest = entity;
        closestDistance = gap;
      }
    }
    return closest;
  }

  private isHostile(a: Entity, b: Entity): boolean {
    const first = a.get<Selectable>('Selectable');
    const second = b.get<Selectable>('Selectable');
    if (!first || !second) return false;
    return isEnemy(first.playerId, first.teamId, second.playerId, second.teamId);
  }

  private getOwner(entity: Entity): string {
    return entity.get<Selectable>('Selectable')?.playerId ?? '';
  }

  private getPosition(entity: Entity): Point {
    const transform = entity.get<Transform>('Transform');
    return { x: transform?.x ?? 0, y: transform?.y ?? 0 };
  }

  private emitEffect(type: string, position: Point, details: Record<string, unknown> = {}): void {
    this.game.eventBus.emit('ability:effect', {
      type,
      position: { x: position.x, y: position.y },
      ...details,
    });
  }

  private reportError(caster: Entity, message: string): void {
    this.game.eventBus.emit('ui:error', { message, playerId: this.getOwner(caster) });
  }
}
