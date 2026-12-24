import { System } from '../ecs/System';
import type { IGameInstance } from '../core/IGameInstance';
import { Entity } from '../ecs/Entity';
import { Transform } from '../components/Transform';
import { Building } from '../components/Building';
import { Wall } from '../components/Wall';
import { Unit } from '../components/Unit';
import { Health } from '../components/Health';
import { Selectable } from '../components/Selectable';
import { WALL_UPGRADE_DEFINITIONS, WallUpgradeType } from '@/data/buildings/walls';
import { EnhancedAISystem } from './EnhancedAISystem';

const WALL_SHIELD = 200;
/** Whoever is closer than this to the middle of a gate stands in it. */
const GATE_WIDTH = 1.2;
/** Per second, once the wall has been left alone for a while. */
const WALL_SHIELD_REGENERATION = 5;

/** How often a repair drone is seen at work. */
const REPAIR_EFFECT_TICKS = 10;

/**
 * WallSystem handles all wall-related mechanics:
 * - Gate open/close state machine
 * - Auto-opening gates for friendly units
 * - Repair drone healing
 * - Wall upgrade application
 */
export class WallSystem extends System {
  public readonly name = 'WallSystem';
  // Priority is set by SystemRegistry based on dependencies (runs after BuildingPlacementSystem)

  // Distance to check for gate proximity
  private static readonly GATE_TRIGGER_DISTANCE = 4;

  // Cached reference to AI system (lazy loaded)
  private aiSystem: EnhancedAISystem | null = null;

  constructor(game: IGameInstance) {
    super(game);
    this.setupEventListeners();
  }

  private getAISystem(): EnhancedAISystem | null {
    if (!this.aiSystem) {
      this.aiSystem = this.world.getSystem(EnhancedAISystem) || null;
    }
    return this.aiSystem;
  }

  private setupEventListeners(): void {
    // Gate commands
    this.game.eventBus.on('command:gate_toggle', this.handleGateToggle.bind(this));
    this.game.eventBus.on('command:gate_lock', this.handleGateLock.bind(this));
    this.game.eventBus.on('command:gate_auto', this.handleGateAuto.bind(this));

    // Wall upgrade commands
    this.game.eventBus.on('command:wall_upgrade', this.handleWallUpgrade.bind(this));
  }

  public update(deltaTime: number): void {
    const dt = deltaTime / 1000;

    const walls = this.world.getEntitiesWith('Wall', 'Building', 'Transform', 'Health');

    for (const entity of walls) {
      const wall = entity.get<Wall>('Wall')!;
      const building = entity.get<Building>('Building')!;
      const health = entity.get<Health>('Health')!;

      // Skip incomplete walls
      if (!building.isComplete()) continue;

      // Update gate mechanics
      if (wall.isGate) {
        this.updateGateProximity(entity, wall);
        wall.updateGate(dt);
      }

      // Update repair drone healing
      if (wall.hasRepairDrone) {
        this.updateRepairDrone(entity, wall, dt);
      }

      // Update wall upgrades in progress
      if (wall.upgradeInProgress !== null) {
        const upgradeDef = WALL_UPGRADE_DEFINITIONS[wall.upgradeInProgress];
        if (wall.updateUpgrade(dt, upgradeDef.applyTime)) {
          // Upgrade completed
          this.applyWallUpgradeEffects(entity, wall, building, health);
        }
      }
    }
  }

  /**
   * Check if friendly units are near gate and trigger opening
   * PERF: Uses spatial grid instead of iterating all units
   */
  private updateGateProximity(gateEntity: Entity, wall: Wall): void {
    if (wall.gateState !== 'auto') return;

    const gateTransform = gateEntity.get<Transform>('Transform')!;
    const gateSelectable = gateEntity.get<Selectable>('Selectable')!;

    // PERF: Query only nearby units using spatial grid instead of all units
    const nearbyUnitIds = this.world.unitGrid.queryRadius(
      gateTransform.x,
      gateTransform.y,
      WallSystem.GATE_TRIGGER_DISTANCE
    );

    for (const unitId of nearbyUnitIds) {
      const unitEntity = this.world.getEntity(unitId);
      if (!unitEntity) continue;

      const unitSelectable = unitEntity.get<Selectable>('Selectable');
      if (!unitSelectable) continue;
      const isAlly =
        unitSelectable.playerId === gateSelectable.playerId ||
        (unitSelectable.teamId !== 0 && unitSelectable.teamId === gateSelectable.teamId);
      if (!isAlly) continue;

      // Standing around next to it is not a reason to open
      const unit = unitEntity.get<Unit>('Unit');
      const at = unitEntity.get<Transform>('Transform');
      if (!unit || !at) continue;
      const isInside = at.distanceTo(gateTransform) < GATE_WIDTH;
      const isComing = unit.path
        .slice(unit.pathIndex)
        .some(({ gateId }) => gateId === gateEntity.id);
      if (!isInside && !isComing) continue;

      wall.triggerOpen();
      break;
    }
  }

  /**
   * Repair drone heals adjacent walls
   * PERF: Uses spatial grid to find nearby buildings instead of all walls
   */
  private updateRepairDrone(droneEntity: Entity, wall: Wall, dt: number): void {
    const droneTransform = droneEntity.get<Transform>('Transform')!;
    const droneSelectable = droneEntity.get<Selectable>('Selectable')!;

    // PERF: Query nearby buildings using spatial grid instead of all walls
    const nearbyBuildingIds = this.world.buildingGrid.queryRadius(
      droneTransform.x,
      droneTransform.y,
      wall.repairRadius
    );

    for (const buildingId of nearbyBuildingIds) {
      if (buildingId === droneEntity.id) continue;

      const wallEntity = this.world.getEntity(buildingId);
      if (!wallEntity) continue;

      // Check if this is a wall belonging to same player
      const wallComp = wallEntity.get<Wall>('Wall');
      if (!wallComp) continue;

      const wallSelectable = wallEntity.get<Selectable>('Selectable');
      if (!wallSelectable || wallSelectable.playerId !== droneSelectable.playerId) continue;

      const wallHealth = wallEntity.get<Health>('Health');
      if (wallHealth && wallHealth.current < wallHealth.max) {
        wallHealth.current = Math.min(wallHealth.max, wallHealth.current + wall.repairRate * dt);
        if (this.game.getCurrentTick() % REPAIR_EFFECT_TICKS === 0) {
          const { x, y } = wallEntity.get<Transform>('Transform')!;
          this.game.eventBus.emit('ability:effect', {
            type: 'wall_repair',
            position: { x, y },
            casterId: droneEntity.id,
            targetId: buildingId,
          });
        }
      }
    }
  }

  /**
   * Apply visual and stat effects when wall upgrade completes
   */
  private applyWallUpgradeEffects(
    entity: Entity,
    wall: Wall,
    building: Building,
    health: Health
  ): void {
    switch (wall.appliedUpgrade) {
      case 'reinforced':
        // Double health, increase armor
        health.max = 800;
        health.current = Math.min(health.current + 400, health.max);
        health.armor = 3;
        break;

      case 'shielded':
        health.maxShield = WALL_SHIELD;
        health.shield = WALL_SHIELD;
        health.shieldRegeneration = WALL_SHIELD_REGENERATION;
        health.armor = 2;
        break;

      case 'weapon':
        // Add attack capabilities
        building.attackRange = 6;
        building.attackDamage = 5;
        building.attackSpeed = 1.0;
        health.armor = 2;
        break;

      case 'repair_drone':
        break;
    }

    const selectable = entity.get<Selectable>('Selectable');
    this.game.eventBus.emit('wall:upgrade_complete', {
      entityId: entity.id,
      upgradeType: wall.appliedUpgrade,
      playerId: selectable?.playerId,
    });
  }

  /**
   * Handle gate toggle command
   */
  private handleGateToggle(data: { entityIds: number[] }): void {
    for (const entityId of data.entityIds) {
      const entity = this.world.getEntity(entityId);
      if (!entity) continue;

      const wall = entity.get<Wall>('Wall');
      if (wall?.isGate) {
        wall.toggleGate();
      }
    }
  }

  /**
   * Handle gate lock command
   */
  private handleGateLock(data: { entityIds: number[] }): void {
    for (const entityId of data.entityIds) {
      const entity = this.world.getEntity(entityId);
      if (!entity) continue;

      const wall = entity.get<Wall>('Wall');
      if (wall?.isGate) {
        wall.toggleLock();
      }
    }
  }

  /**
   * Handle gate auto mode command
   */
  private handleGateAuto(data: { entityIds: number[] }): void {
    for (const entityId of data.entityIds) {
      const entity = this.world.getEntity(entityId);
      if (!entity) continue;

      const wall = entity.get<Wall>('Wall');
      if (wall?.isGate) {
        wall.setAutoMode();
      }
    }
  }

  /**
   * Handle wall upgrade command
   */
  private handleWallUpgrade(data: {
    entityIds: number[];
    upgradeType: WallUpgradeType;
    playerId: string;
  }): void {
    const { entityIds, upgradeType, playerId } = data;
    const upgradeDef = WALL_UPGRADE_DEFINITIONS[upgradeType];

    if (!upgradeDef) return;

    // Check AI status FIRST before checking local player
    const aiSystem = this.getAISystem();
    const aiPlayer = aiSystem?.getAIPlayer(playerId);
    const isPlayerAI = aiPlayer !== undefined;

    // Check if research is complete
    if (!this.game.statePort.hasResearch(playerId, `wall_${upgradeType}`)) {
      this.game.eventBus.emit('ui:error', {
        message: `Research ${upgradeDef.name} first`,
        playerId,
      });
      return;
    }

    for (const entityId of entityIds) {
      const entity = this.world.getEntity(entityId);
      if (!entity) continue;

      const wall = entity.get<Wall>('Wall');
      const selectable = entity.get<Selectable>('Selectable');

      if (!wall || wall.isGate || selectable?.playerId !== playerId) continue;
      // Paid for already
      if (wall.upgradeInProgress !== null) continue;

      // Check if already upgraded
      if (wall.appliedUpgrade !== null) {
        this.game.eventBus.emit('ui:error', { message: 'Wall already upgraded', playerId });
        continue;
      }

      // Check cost based on player type
      if (isPlayerAI && aiPlayer) {
        if (
          aiPlayer.minerals < upgradeDef.applyCost.minerals ||
          aiPlayer.plasma < upgradeDef.applyCost.plasma
        ) {
          continue;
        }
      } else {
        if (this.game.statePort.getMinerals(playerId) < upgradeDef.applyCost.minerals) {
          this.game.eventBus.emit('alert:notEnoughMinerals', { playerId });
          this.game.eventBus.emit('warning:lowMinerals', { playerId });
          continue;
        }
        if (this.game.statePort.getPlasma(playerId) < upgradeDef.applyCost.plasma) {
          this.game.eventBus.emit('alert:notEnoughPlasma', { playerId });
          this.game.eventBus.emit('warning:lowPlasma', { playerId });
          continue;
        }
      }

      // Deduct resources based on player type
      if (isPlayerAI && aiPlayer) {
        aiPlayer.minerals -= upgradeDef.applyCost.minerals;
        aiPlayer.plasma -= upgradeDef.applyCost.plasma;
      } else {
        this.game.statePort.addResources(
          -upgradeDef.applyCost.minerals,
          -upgradeDef.applyCost.plasma,
          playerId
        );
      }

      // Start upgrade
      wall.startUpgrade(upgradeType);

      this.game.eventBus.emit('wall:upgrade_started', {
        entityId,
        upgradeType,
        playerId,
      });
    }
  }
}
