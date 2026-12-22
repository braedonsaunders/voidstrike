/**
 * Decides when AI units use their abilities in a fight.
 */

import type { IGameInstance } from '../../core/IGameInstance';
import type { World } from '../../ecs/World';
import type { Entity } from '../../ecs/Entity';
import { Ability, getRequiredResearch } from '../../components/Ability';
import { Health } from '../../components/Health';
import { Selectable } from '../../components/Selectable';
import { Transform } from '../../components/Transform';
import { Unit } from '../../components/Unit';
import { isEnemy } from '../../combat/TargetAcquisition';
import { deterministicDistance as distance } from '@/utils/DeterministicMath';

/** How far around a unit to look for something worth using an ability on. */
const SCAN_RANGE = 13;
/** Smallest group of enemies worth an area attack. */
const MIN_AREA_TARGETS = 3;
/** Expensive single-target abilities are kept for targets with this much health. */
const HIGH_VALUE_HEALTH = 200;
const STIM_MIN_HEALTH = 0.6;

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

      case 'nuke':
        return this.targetCluster(enemies, radius, MIN_AREA_TARGETS * 2);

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

  private findEnemies(self: Entity, origin: Transform): Entity[] {
    const owner = self.get<Selectable>('Selectable')!;
    const ids = [
      ...this.world.unitGrid.queryRadius(origin.x, origin.y, SCAN_RANGE),
      ...this.world.buildingGrid.queryRadius(origin.x, origin.y, SCAN_RANGE),
    ];
    const enemies: Entity[] = [];
    for (const id of ids) {
      const entity = this.world.getEntity(id);
      const other = entity?.get<Selectable>('Selectable');
      if (!entity || !other || entity.get<Health>('Health')?.isDead()) continue;
      if (!isEnemy(owner.playerId, owner.teamId, other.playerId, other.teamId)) continue;
      if (entity.get<Unit>('Unit')?.isVisibleTo(owner.playerId) === false) continue;
      enemies.push(entity);
    }
    return enemies;
  }

  /** The spot that catches the most enemies, if it catches enough of them. */
  private targetCluster(
    enemies: Entity[],
    radius: number,
    minimum: number = MIN_AREA_TARGETS
  ): Decision {
    let best: { x: number; y: number; count: number } | null = null;
    for (const candidate of enemies) {
      const { x, y } = candidate.get<Transform>('Transform')!;
      let count = 0;
      for (const other of enemies) {
        const position = other.get<Transform>('Transform')!;
        if (distance(x, y, position.x, position.y) <= radius) count++;
      }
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
