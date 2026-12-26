/**
 * Decides when AI units use their abilities in a fight.
 */

import type { IGameInstance } from '../../core/IGameInstance';
import type { World } from '../../ecs/World';
import type { Entity } from '../../ecs/Entity';
import { Ability, getRequiredResearch } from '../../components/Ability';
import type { Building } from '../../components/Building';
import { Health } from '../../components/Health';
import { Selectable } from '../../components/Selectable';
import { Transform } from '../../components/Transform';
import { Unit } from '../../components/Unit';
import { areEnemies } from '../../combat/TargetAcquisition';
import {
  deterministicCos,
  deterministicDistance as distance,
  deterministicSin,
} from '@/utils/DeterministicMath';

/** How far around a unit to look for something worth using an ability on. */
const SCAN_RANGE = 13;
/** Smallest group of enemies worth an area attack. */
const MIN_AREA_TARGETS = 3;
/** Expensive single-target abilities are kept for targets with this much health. */
const HIGH_VALUE_HEALTH = 200;
const STIM_MIN_HEALTH = 0.6;

/** How far from its place a matriarch looks for something to do. */
const HOME_RANGE = 14;
/** Health that has to be missing for mending to be worth it. */
const MIN_WOUNDS = 80;
const SPARE_ENERGY = 75;
const MIN_TENDRIL_GAP = 6;
const MAX_GROWTH_SOURCES = 24;

interface Situation {
  self: Entity;
  unit: Unit;
  x: number;
  y: number;
  playerId: string;
  enemies: Entity[];
}

type Decision = { targetPosition?: { x: number; y: number }; targetEntityId?: number } | null;

export class AIAbilityUser {
  constructor(
    private readonly game: IGameInstance,
    private readonly world: World
  ) {}

  /** Use the first ability that suits the situation, if any. */
  public tryUseAbility(self: Entity, playerId: string): void {
    const unit = self.get<Unit>('Unit');
    const ability = self.get<Ability>('Ability');
    const transform = self.get<Transform>('Transform');
    if (!unit || !ability || !transform) return;

    let situation: Situation | null = null;
    for (const { definition } of ability.getAbilityList()) {
      if (definition.isPassive || !ability.canUseAbility(definition.id)) continue;
      const research = getRequiredResearch(definition, unit.unitId);
      if (research && !this.game.statePort.hasResearch(playerId, research)) continue;

      situation ??= {
        self,
        unit,
        x: transform.x,
        y: transform.y,
        playerId,
        enemies: this.findEnemies(self, transform),
      };
      const decision = this.decide(definition.id, definition.aoeRadius ?? 0, situation);
      if (!decision) continue;

      this.game.issueAICommand({
        tick: this.game.getCurrentTick(),
        playerId,
        type: 'ABILITY',
        entityIds: [self.id],
        abilityId: definition.id,
        ...decision,
      });
      return;
    }
  }

  /** Let bases and those who look after them help out while nobody is fighting. */
  public useAtHome(playerId: string): void {
    const own = this.world
      .getEntitiesWith('Ability', 'Selectable', 'Transform', 'Health')
      .filter((entity) => entity.get<Selectable>('Selectable')!.playerId === playerId)
      .filter((entity) => !entity.get<Health>('Health')!.isDead());
    for (const caster of own) {
      if (caster.get<Building>('Building')?.isComplete() === false) continue;
      const ability = caster.get<Ability>('Ability')!;
      for (const { definition } of ability.getAbilityList()) {
        if (!ability.canUseAbility(definition.id)) continue;
        const decision = this.decideAtHome(definition.id, definition.range, caster, playerId);
        if (!decision) continue;
        this.game.issueAICommand({
          tick: this.game.getCurrentTick(),
          playerId,
          type: 'ABILITY',
          entityIds: [caster.id],
          abilityId: definition.id,
          ...decision,
        });
        // One at a time, or two casters would choose the same target
        return;
      }
    }
  }

  private decideAtHome(
    abilityId: string,
    range: number,
    caster: Entity,
    playerId: string
  ): Decision {
    const { energy } = caster.get<Ability>('Ability')!;
    const { x, y } = caster.get<Transform>('Transform')!;
    switch (abilityId) {
      case 'mend':
        return this.findWounded(playerId, x, y);
      case 'overcharge':
        return this.findBusyBuilding(playerId, x, y, Infinity);
      case 'quicken':
        // Leaves enough for a tendril
        return energy >= SPARE_ENERGY ? this.findBusyBuilding(playerId, x, y, HOME_RANGE) : null;
      case 'plant_tendril':
        return this.findTendrilSite(playerId, x, y, range);
      case 'mule':
        return { targetPosition: { x, y } };
      default:
        return null;
    }
  }

  private findWounded(playerId: string, x: number, y: number): Decision {
    for (const id of this.world.unitGrid.queryRadius(x, y, HOME_RANGE)) {
      const entity = this.world.getEntity(id);
      const health = entity?.get<Health>('Health');
      if (!entity?.get<Unit>('Unit')?.isBiological || !health || health.isDead()) continue;
      if (entity.get<Selectable>('Selectable')!.playerId !== playerId) continue;
      if (health.max - health.current >= MIN_WOUNDS) return { targetEntityId: id };
    }
    return null;
  }

  /** The building with the most work ahead of it. */
  private findBusyBuilding(playerId: string, x: number, y: number, reach: number): Decision {
    let best: { id: number; work: number } | null = null;
    const now = this.game.getGameTime();
    for (const entity of this.world.getEntitiesWith('Building', 'Selectable', 'Transform')) {
      if (entity.get<Selectable>('Selectable')!.playerId !== playerId) continue;
      const building = entity.get<Building>('Building')!;
      const position = entity.get<Transform>('Transform')!;
      if (building.boostedUntil > now || distance(x, y, position.x, position.y) > reach) continue;
      const work = building.productionQueue.filter(({ type }) => type === 'unit').length;
      if (work >= 2 && (!best || work > best.work)) best = { id: entity.id, work };
    }
    return best && { targetEntityId: best.id };
  }

  /** A spot at the edge of the growth, away from what already feeds it. */
  private findTendrilSite(playerId: string, x: number, y: number, range: number): Decision {
    const sources = [...this.game.territorySystem.getAreas()].filter(
      ({ kind }) => kind === 'growth'
    );
    if (sources.length >= MAX_GROWTH_SOURCES) return null;
    let best: { x: number; y: number; gap: number } | null = null;
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      const spot = {
        x: Math.round(x + deterministicCos(angle) * range),
        y: Math.round(y + deterministicSin(angle) * range),
      };
      if (!this.game.territorySystem.isCovered('growth', spot.x, spot.y, playerId)) continue;
      if (!this.game.isValidBuildingPlacement(spot.x, spot.y, 1, 1, undefined, true)) continue;
      const gap = Math.min(...sources.map((area) => distance(spot.x, spot.y, area.x, area.y)));
      if (gap >= MIN_TENDRIL_GAP && (!best || gap > best.gap)) best = { ...spot, gap };
    }
    return best && { targetPosition: { x: best.x, y: best.y } };
  }

  private decide(abilityId: string, radius: number, situation: Situation): Decision {
    const { self, unit, enemies } = situation;
    switch (abilityId) {
      case 'stim_pack': {
        const health = self.get<Health>('Health')!;
        const isWorthIt = unit.state === 'attacking' && enemies.length >= 2;
        return isWorthIt && !unit.hasBuff('stim') && health.getHealthPercent() > STIM_MIN_HEALTH
          ? {}
          : null;
      }

      case 'grenade':
      case 'shore_bombardment':
        return this.targetCluster(
          enemies.filter((e) => !e.get<Unit>('Unit')?.isFlying),
          radius
        );

      case 'flak_barrage':
        return this.targetCluster(
          enemies.filter((e) => e.get<Unit>('Unit')?.isFlying),
          radius
        );

      case 'emp_round':
        return this.targetCluster(
          enemies.filter((e) => (e.get<Ability>('Ability')?.energy ?? 0) > 0),
          radius
        );

      case 'psionic_storm':
        return this.targetCluster(this.findUnaccompanied(situation), radius);

      case 'acid_barrage':
        return this.targetCluster(
          enemies.filter((e) => !e.get<Unit>('Unit')?.isFlying),
          radius,
          2
        );

      case 'restore_shields':
        return this.countWeakShields(self, radius) >= MIN_AREA_TARGETS ? {} : null;

      case 'phase_step':
        return this.findLeap(situation);

      case 'spawn_gnats':
        return enemies.length > 0 ? {} : null;

      case 'mend':
        return this.findWounded(situation.playerId, situation.x, situation.y);

      case 'nuke':
        // It spares nobody
        return this.targetCluster(
          enemies,
          radius,
          MIN_AREA_TARGETS * 2,
          this.findFriends(self, situation)
        );

      case 'snipe':
        return this.targetStrongest(
          enemies.filter((e) => e.get<Unit>('Unit')?.isBiological),
          60
        );

      case 'power_cannon':
      case 'yamato_cannon':
        return this.targetStrongest(enemies, HIGH_VALUE_HEALTH);

      case 'interference_matrix':
        return this.targetStrongest(
          enemies.filter((e) => {
            const target = e.get<Unit>('Unit');
            return target?.isMechanical && !target.isWorker && !target.isDisabled();
          }),
          150
        );

      case 'anti_armor_missile':
        return this.targetStrongest(
          enemies.filter((e) => e.get<Unit>('Unit') && !e.get<Unit>('Unit')!.hasBuff(abilityId)),
          150
        );

      case 'auto_turret':
        return enemies.length >= 2 ? { targetPosition: { x: situation.x, y: situation.y } } : null;

      case 'cloak':
      case 'submerge':
        return enemies.length > 0 && !unit.isCloaked ? {} : null;

      default:
        return null;
    }
  }

  /** Onto an enemy that would otherwise get to shoot for a while. */
  private findLeap({ enemies, x, y }: Situation): Decision {
    for (const enemy of enemies) {
      const target = enemy.get<Unit>('Unit');
      const position = enemy.get<Transform>('Transform')!;
      if (!target || target.isFlying || target.attackRange < 3) continue;
      const gap = distance(x, y, position.x, position.y);
      if (gap > 4 && gap < 8) return { targetPosition: { x: position.x, y: position.y } };
    }
    return null;
  }

  private countWeakShields(self: Entity, radius: number): number {
    const { x, y } = self.get<Transform>('Transform')!;
    const { playerId } = self.get<Selectable>('Selectable')!;
    let count = 0;
    for (const id of this.world.unitGrid.queryRadius(x, y, radius)) {
      const entity = this.world.getEntity(id);
      if (entity?.get<Selectable>('Selectable')?.playerId !== playerId) continue;
      const health = entity.get<Health>('Health')!;
      if (health.maxShield > 0 && health.shield < health.maxShield * 0.4) count++;
    }
    return count;
  }

  /** Storms hurt everyone, so they should not hit those whom friends fight up close. */
  private findUnaccompanied(situation: Situation): Entity[] {
    const friends = this.findFriends(situation.self, situation).filter((e) => e.has('Unit'));
    return situation.enemies.filter((enemy) => {
      const { x, y } = enemy.get<Transform>('Transform')!;
      const close = friends.filter((friend) => {
        const position = friend.get<Transform>('Transform')!;
        return distance(x, y, position.x, position.y) <= 2;
      });
      return close.length < 2;
    });
  }

  private findEnemies(self: Entity, origin: { x: number; y: number }): Entity[] {
    return this.findOthers(self, origin, true);
  }

  /** Everybody on one's own side, allies included. */
  private findFriends(self: Entity, origin: { x: number; y: number }): Entity[] {
    return this.findOthers(self, origin, false);
  }

  private findOthers(
    self: Entity,
    origin: { x: number; y: number },
    areHostile: boolean
  ): Entity[] {
    const owner = self.get<Selectable>('Selectable')!;
    const ids = [
      ...this.world.unitGrid.queryRadius(origin.x, origin.y, SCAN_RANGE),
      ...this.world.buildingGrid.queryRadius(origin.x, origin.y, SCAN_RANGE),
    ];
    const others: Entity[] = [];
    for (const id of ids) {
      const entity = this.world.getEntity(id);
      const other = entity?.get<Selectable>('Selectable');
      if (!entity || !other || entity.get<Health>('Health')?.isDead()) continue;
      if (areEnemies(owner, other) !== areHostile) continue;
      if (entity.get<Unit>('Unit')?.isVisibleTo(owner.playerId) === false) continue;
      others.push(entity);
    }
    return others;
  }

  /** The spot that catches the most enemies, if it catches enough of them, and no friends. */
  private targetCluster(
    enemies: Entity[],
    radius: number,
    minimum: number = MIN_AREA_TARGETS,
    friends: readonly Entity[] = []
  ): Decision {
    let best: { x: number; y: number; count: number } | null = null;
    for (const candidate of enemies) {
      const { x, y } = candidate.get<Transform>('Transform')!;
      const isInside = (other: Entity): boolean => {
        const position = other.get<Transform>('Transform')!;
        return distance(x, y, position.x, position.y) <= radius;
      };
      if (friends.some(isInside)) continue;
      const count = enemies.filter(isInside).length;
      if (!best || count > best.count) best = { x, y, count };
    }
    return best && best.count >= minimum ? { targetPosition: { x: best.x, y: best.y } } : null;
  }

  private targetStrongest(enemies: Entity[], minimumHealth: number): Decision {
    let best: { id: number; health: number } | null = null;
    for (const enemy of enemies) {
      const health = enemy.get<Health>('Health')!.current;
      if (health >= minimumHealth && (!best || health > best.health)) {
        best = { id: enemy.id, health };
      }
    }
    return best ? { targetEntityId: best.id } : null;
  }
}
