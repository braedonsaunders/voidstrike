import { System } from '../ecs/System';
import { Entity } from '../ecs/Entity';
import type { IGameInstance } from '../core/IGameInstance';
import { Transform } from '../components/Transform';
import { Unit } from '../components/Unit';
import { Health } from '../components/Health';
import { Selectable } from '../components/Selectable';
import { Ability } from '../components/Ability';
import { Building } from '../components/Building';
import { clamp } from '@/utils/math';
import { getAltitude } from '@/data/models';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import type { GameCommand } from '../core/GameCommand';
import { fireFromStructure } from '../combat/structureFire';
import { findBuildingTarget } from '../combat/TargetAcquisition';
import { RecastNavigation } from '../pathfinding/RecastNavigation';
import { EnhancedAISystem } from './EnhancedAISystem';
import { BUILDING_INTERACTION_RANGE } from '@/data/pathfinding.config';
import {
  deterministicCos,
  deterministicDistance as distance,
  deterministicSin,
  distanceToFootprint,
} from '@/utils/DeterministicMath';
import { validateEntityAlive } from '@/utils/EntityValidator';

interface TransformCommand {
  entityIds: number[];
  targetMode: string;
}

interface CloakCommand {
  entityIds: number[];
  enable?: boolean;
}

interface LoadCommand {
  transportId: number;
  unitIds: number[];
}

interface UnloadCommand {
  transportId: number;
  position: { x: number; y: number };
  unitId?: number; // If specified, unload specific unit. Otherwise unload all
}

interface HealCommand {
  healerId: number;
  targetId: number;
}

interface RepairCommand {
  repairerId: number;
  targetId: number;
}

interface LoadIntoBunkerCommand {
  bunkerId: number;
  unitIds: number[];
}

interface UnloadFromBunkerCommand {
  bunkerId: number;
  unitId?: number;
}

interface DetectorSource {
  playerId: string;
  x: number;
  y: number;
  radius: number;
}

/** Orders that units carry out without giving up what they are doing. */
const ALONGSIDE = new Set<GameCommand['type']>(['ABILITY', 'CLOAK', 'TRANSFORM', 'UNLOAD']);
/** How close a worker must be to repair a unit. */
const UNIT_REPAIR_RANGE = 2;
/** A full repair costs this share of what the target cost to make. */
const REPAIR_COST_RATIO = 0.25;
/** How close a unit must be to climb into a transport. */
const TRANSPORT_BOARDING_RANGE = 3;
/** Extra attack range for troops firing from inside a garrison. */
const GARRISON_RANGE_BONUS = 1;
/** Share of a garrison's cost returned when it is salvaged. */
const SALVAGE_REFUND_RATIO = 0.75;
const DETECTION_INTERVAL_TICKS = 4;
/** Passengers may be set down at most this far from where they were asked to go. */
const MAX_UNLOAD_OFFSET = 3;
/** Passengers who get no further than this within the time below are stuck. */
const WAITING_DISTANCE = 0.5;
const WAITING_TICKS = 20;

export class UnitMechanicsSystem extends System {
  public readonly name = 'UnitMechanicsSystem';
  // Priority is set by SystemRegistry based on dependencies (runs after SelectionSystem)

  private aiSystem: EnhancedAISystem | null = null;
  private temporaryDetectors: Array<DetectorSource & { expiresAt: number }> = [];
  /** Fractions of a resource owed for repairs, per player. */
  private readonly repairDebt = new Map<string, { minerals: number; plasma: number }>();

  /** Where passengers stand that do not get any closer to their transport. */
  private readonly waiting = new Map<number, { x: number; y: number; since: number }>();

  constructor(game: IGameInstance) {
    super(game);
    this.setupEventListeners();
  }

  private setupEventListeners(): void {
    // Transform commands
    this.game.eventBus.on('command:transform', this.handleTransformCommand.bind(this));

    // Cloak commands
    this.game.eventBus.on('command:cloak', this.handleCloakCommand.bind(this));

    // Transport commands
    this.game.eventBus.on('command:load', this.handleLoadCommand.bind(this));
    this.game.eventBus.on('command:unload', this.handleUnloadCommand.bind(this));

    // Bunker commands
    this.game.eventBus.on('command:loadBunker', this.handleLoadBunkerCommand.bind(this));
    this.game.eventBus.on('command:unloadBunker', this.handleUnloadBunkerCommand.bind(this));
    this.game.eventBus.on('command:salvageBunker', this.handleSalvageBunkerCommand.bind(this));

    // Healing/Repair commands
    this.game.eventBus.on('command:heal', this.handleHealCommand.bind(this));
    this.game.eventBus.on('command:repair', this.handleRepairCommand.bind(this));
    this.game.eventBus.on(
      'command:toggleAutocastRepair',
      this.handleToggleAutocastRepair.bind(this)
    );
    // Generic autocast setter for multiplayer sync
    this.game.eventBus.on('ability:setAutocast', this.handleSetAutocast.bind(this));

    this.game.eventBus.on('buff:apply', this.handleBuffApply.bind(this));
    this.game.eventBus.on('vision:reveal', this.handleScan.bind(this));
    this.game.eventBus.on('command:received', this.handleNewOrders.bind(this));
    this.game.eventBus.on('building:destroyed', (event: { entityId: number }) =>
      this.evacuateGarrison(event.entityId)
    );
  }

  /** A new order replaces whatever the units were on their way to do. */
  private handleNewOrders(command: GameCommand): void {
    if (command.queue || command.type === 'SET_AUTOCAST') return;
    for (const entityId of command.entityIds) {
      const unit = this.world.getEntity(entityId)?.get<Unit>('Unit');
      if (!unit) continue;
      unit.boardingTargetId = null;
      unit.clearRepairTarget();
      unit.clearHealTarget();
      // Or they would turn around for the next enemy they see. An attack sets this again
      if (!ALONGSIDE.has(command.type)) unit.leaveAssault();
    }
  }

  private handleSetAutocast(data: {
    entityId: number;
    abilityId?: string;
    enabled: boolean;
    playerId?: string;
  }): void {
    const entity = this.world.getEntity(data.entityId);
    if (!validateEntityAlive(entity, data.entityId, 'UnitMechanicsSystem:handleSetAutocast'))
      return;

    const unit = entity.get<Unit>('Unit');
    if (!unit) return;

    // Handle specific ability autocasts
    if (data.abilityId === 'repair' || !data.abilityId) {
      if (unit.canRepair) {
        unit.autocastRepair = data.enabled;
        this.game.eventBus.emit('unit:autocastToggled', {
          entityId: data.entityId,
          ability: 'repair',
          enabled: unit.autocastRepair,
        });
      }
    }
    // Additional abilities can be added here
  }

  // ==================== AUTOCAST REPAIR TOGGLE ====================

  private handleToggleAutocastRepair(data: { entityIds: number[] }): void {
    for (const entityId of data.entityIds) {
      const entity = this.world.getEntity(entityId);
      if (!validateEntityAlive(entity, entityId, 'UnitMechanicsSystem:handleToggleAutocastRepair'))
        continue;

      const unit = entity.get<Unit>('Unit');
      if (!unit || !unit.canRepair) continue;

      unit.autocastRepair = !unit.autocastRepair;

      this.game.eventBus.emit('unit:autocastToggled', {
        entityId,
        ability: 'repair',
        enabled: unit.autocastRepair,
      });
    }
  }

  // ==================== TRANSFORM HANDLING ====================

  private handleTransformCommand(command: TransformCommand): void {
    for (const entityId of command.entityIds) {
      const entity = this.world.getEntity(entityId);
      if (!validateEntityAlive(entity, entityId, 'UnitMechanicsSystem:handleTransformCommand'))
        continue;

      const unit = entity.get<Unit>('Unit');
      if (!unit || !unit.canTransform) continue;

      if (unit.startTransform(command.targetMode)) {
        this.game.eventBus.emit('unit:transformStart', {
          entityId,
          fromMode: unit.currentMode,
          toMode: command.targetMode,
        });
      }
    }
  }

  // ==================== CLOAK HANDLING ====================

  private handleCloakCommand(command: CloakCommand): void {
    for (const entityId of command.entityIds) {
      const entity = this.world.getEntity(entityId);
      if (!validateEntityAlive(entity, entityId, 'UnitMechanicsSystem:handleCloakCommand'))
        continue;

      const unit = entity.get<Unit>('Unit');
      if (!unit || !unit.canCloak) continue;

      const ability = entity.get<Ability>('Ability');

      // Check if unit has energy for cloak
      if (command.enable !== false && !unit.isCloaked) {
        if (ability && ability.energy < 25) continue; // Need minimum energy to start cloak
      }

      if (command.enable !== undefined) {
        unit.setCloak(command.enable);
      } else {
        unit.toggleCloak();
      }

      this.game.eventBus.emit('unit:cloakToggle', {
        entityId,
        isCloaked: unit.isCloaked,
      });
    }
  }

  // ==================== TRANSPORTS AND GARRISONS ====================

  private handleLoadCommand(command: LoadCommand): void {
    const transport = this.world.getEntity(command.transportId);
    if (!transport?.get<Unit>('Unit')?.isTransport) return;
    this.sendToContainer(transport, command.unitIds);
  }

  private handleLoadBunkerCommand(command: LoadIntoBunkerCommand): void {
    const bunker = this.world.getEntity(command.bunkerId);
    if (!bunker?.get<Building>('Building')?.isBunker) return;
    this.sendToContainer(bunker, command.unitIds);
  }

  /** Order units to walk to a container and climb in. */
  private sendToContainer(container: Entity, unitIds: number[]): void {
    for (const unitId of unitIds) {
      const entity = this.world.getEntity(unitId);
      const unit = entity?.get<Unit>('Unit');
      if (!entity || !unit || !this.canBoard(entity, unit, container)) continue;
      unit.clearTarget();
      unit.isHoldingPosition = false;
      unit.gatherTargetId = null;
      unit.boardingTargetId = container.id;
    }
  }

  private canBoard(entity: Entity, unit: Unit, container: Entity): boolean {
    const owner = entity.get<Selectable>('Selectable')?.playerId;
    if (entity.id === container.id || container.isDestroyed()) return false;
    if (owner !== container.get<Selectable>('Selectable')?.playerId) return false;
    if (unit.isFlying || unit.isTransport || unit.isNaval) return false;
    if (unit.containerId !== null || unit.state === 'dead') return false;
    if (container.get<Health>('Health')?.isDead()) return false;

    const building = container.get<Building>('Building');
    if (building) return building.isComplete() && !unit.isWorker && !unit.isMechanical;
    return true;
  }

  private getFreeCapacity(container: Entity): number {
    const building = container.get<Building>('Building');
    const transport = container.get<Unit>('Unit');
    const passengers = building?.garrisonedUnits ?? transport?.loadedUnits ?? [];
    const capacity = building?.bunkerCapacity ?? transport?.transportCapacity ?? 0;
    return passengers.reduce((free, id) => free - this.getCargoSize(id), capacity);
  }

  private getCargoSize(unitId: number): number {
    const unit = this.world.getEntity(unitId)?.get<Unit>('Unit');
    return unit ? Math.max(1, UNIT_DEFINITIONS[unit.unitId]?.supplyCost ?? 1) : 0;
  }

  /** A transport with nothing else to do comes to passengers that cannot get to it. */
  private pickUp(passengerId: number, { x, y }: Transform, container: Entity): void {
    const tick = this.game.getCurrentTick();
    const waiting = this.waiting.get(passengerId);
    if (!waiting || distance(x, y, waiting.x, waiting.y) > WAITING_DISTANCE) {
      this.waiting.set(passengerId, { x, y, since: tick });
      return;
    }
    const transport = container.get<Unit>('Unit')!;
    if (tick - waiting.since < WAITING_TICKS) return;
    if (transport.state !== 'idle' || transport.isHoldingPosition) return;
    transport.setMoveTarget(x, y);
    waiting.since = tick;
  }

  private processBoarding(entity: Entity, unit: Unit): void {
    if (unit.boardingTargetId === null) {
      this.waiting.delete(entity.id);
      return;
    }

    const container = this.world.getEntity(unit.boardingTargetId);
    const transform = entity.get<Transform>('Transform');
    const target = container?.get<Transform>('Transform');
    if (!container || !transform || !target || !this.canBoard(entity, unit, container)) {
      unit.boardingTargetId = null;
      return;
    }

    if (this.getFreeCapacity(container) < this.getCargoSize(entity.id)) {
      unit.boardingTargetId = null;
      if (unit.state === 'moving') unit.clearTarget();
      return;
    }

    const building = container.get<Building>('Building');
    const { x, y } = transform;
    const isInRange = building
      ? distanceToFootprint(x, y, target.x, target.y, building.width, building.height) <=
        BUILDING_INTERACTION_RANGE
      : distance(x, y, target.x, target.y) <= TRANSPORT_BOARDING_RANGE;

    if (!isInRange) {
      unit.moveToPosition(target.x, target.y);
      unit.state = 'moving';
      if (!building) this.pickUp(entity.id, transform, container);
      return;
    }

    unit.boardingTargetId = null;
    unit.clearTarget();
    unit.state = 'loaded';
    unit.containerId = container.id;
    this.world.unitGrid.remove(entity.id);
    if (building) building.garrisonedUnits.push(entity.id);
    else container.get<Unit>('Unit')!.loadedUnits.push(entity.id);

    this.game.eventBus.emit('ability:effect', {
      type: 'load',
      position: { x, y },
      casterId: container.id,
    });
    this.game.eventBus.emit(building ? 'unit:loadedBunker' : 'unit:loaded', {
      transportId: container.id,
      bunkerId: container.id,
      unitId: entity.id,
    });
  }

  /** Passengers ride along so that vision and rally points stay correct. */
  private followContainer(entity: Entity, unit: Unit): void {
    const container =
      unit.containerId === null ? undefined : this.world.getEntity(unit.containerId);
    const position = container?.get<Transform>('Transform');
    const transform = entity.get<Transform>('Transform');
    if (!position || !transform) {
      // Shot down with everyone aboard
      const health = entity.get<Health>('Health');
      if (health) health.current = 0;
      return;
    }
    transform.setPosition(position.x, position.y);
    transform.syncPrevious();
  }

  private handleUnloadCommand(command: UnloadCommand): void {
    const transport = this.world.getEntity(command.transportId);
    const unit = transport?.get<Unit>('Unit');
    const transform = transport?.get<Transform>('Transform');
    if (!transport || !unit?.isTransport || !transform) return;

    const position = command.position ?? transform;
    this.unloadUnits(
      transport,
      unit.loadedUnits,
      command.unitId ? [command.unitId] : [...unit.loadedUnits],
      position.x,
      position.y
    );
  }

  private handleUnloadBunkerCommand(command: UnloadFromBunkerCommand): void {
    const bunker = this.world.getEntity(command.bunkerId);
    const building = bunker?.get<Building>('Building');
    const transform = bunker?.get<Transform>('Transform');
    if (!bunker || !building?.isBunker || !transform) return;

    const passengers = command.unitId ? [command.unitId] : [...building.garrisonedUnits];
    this.unloadUnits(bunker, building.garrisonedUnits, passengers, transform.x, transform.y);
  }

  /** Put passengers on the ground around a point, keeping any that do not fit. */
  private unloadUnits(
    container: Entity,
    manifest: number[],
    unitIds: number[],
    x: number,
    y: number
  ): void {
    const navigation = RecastNavigation.getInstance();
    const building = container.get<Building>('Building');
    const spacing = building ? building.width / 2 + 1.5 : 1.5;

    unitIds.forEach((unitId, index) => {
      const slot = manifest.indexOf(unitId);
      const entity = this.world.getEntity(unitId);
      const unit = entity?.get<Unit>('Unit');
      const transform = entity?.get<Transform>('Transform');
      if (slot === -1) return;
      if (!unit || !transform) {
        manifest.splice(slot, 1);
        return;
      }

      const angle = (index / unitIds.length) * 2 * Math.PI;
      const spot = navigation.findNearestPoint(
        x + deterministicCos(angle) * spacing,
        y + deterministicSin(angle) * spacing,
        'ground'
      );
      if (!spot || distance(spot.x, spot.y, x, y) > spacing + MAX_UNLOAD_OFFSET) {
        if (index === 0) {
          this.game.eventBus.emit('ui:error', {
            message: 'Cannot unload here',
            playerId: container.get<Selectable>('Selectable')?.playerId,
          });
        }
        return;
      }

      manifest.splice(slot, 1);
      unit.containerId = null;
      unit.clearTarget();
      transform.setPosition(spot.x, spot.y, this.game.getTerrainHeightAt(spot.x, spot.y));
      transform.syncPrevious();
      this.game.eventBus.emit('ability:effect', {
        type: 'unload',
        position: { x: spot.x, y: spot.y },
        targetId: unitId,
      });
      this.game.eventBus.emit(building ? 'unit:unloadedBunker' : 'unit:unloaded', {
        transportId: container.id,
        bunkerId: container.id,
        unitId,
        position: { x: spot.x, y: spot.y },
      });
    });
  }

  private evacuateGarrison(entityId: number): void {
    const building = this.world.getEntity(entityId)?.get<Building>('Building');
    if (building?.garrisonedUnits.length) {
      this.handleUnloadBunkerCommand({ bunkerId: entityId });
    }
  }

  private handleSalvageBunkerCommand(data: { bunkerId: number; playerId: string }): void {
    const bunker = this.world.getEntity(data.bunkerId);
    const building = bunker?.get<Building>('Building');
    const health = bunker?.get<Health>('Health');
    if (!building?.isBunker || !health) return;
    if (bunker?.get<Selectable>('Selectable')?.playerId !== data.playerId) return;

    this.handleUnloadBunkerCommand({ bunkerId: data.bunkerId });
    const refund = Math.floor(
      (BUILDING_DEFINITIONS[building.buildingId]?.mineralCost ?? 0) * SALVAGE_REFUND_RATIO
    );
    this.credit(data.playerId, refund, 0);
    health.current = 0;

    this.game.eventBus.emit('building:salvaged', { bunkerId: data.bunkerId, refund });
  }

  private processGarrisonFire(gameTime: number): void {
    for (const bunker of this.world.getEntitiesWith('Building', 'Transform', 'Selectable')) {
      const building = bunker.get<Building>('Building')!;
      if (building.garrisonedUnits.length === 0) continue;

      const transform = bunker.get<Transform>('Transform')!;
      const selectable = bunker.get<Selectable>('Selectable')!;

      for (const unitId of building.garrisonedUnits) {
        const unit = this.world.getEntity(unitId)?.get<Unit>('Unit');
        if (!unit || unit.attackDamage <= 0 || !unit.canAttack(gameTime)) continue;

        const target = findBuildingTarget(this.world, {
          transform,
          playerId: selectable.playerId,
          teamId: selectable.teamId,
          attackRange:
            unit.attackRange + building.attackRange + GARRISON_RANGE_BONUS + building.width / 2,
          canAttackAir: unit.canAttackAir,
          canAttackGround: unit.canAttackGround,
          includeBuildings: true,
        });
        if (!target) continue;

        unit.lastAttackTime = gameTime;
        fireFromStructure(
          this.game,
          {
            structureId: bunker.id,
            weaponOwnerType: unit.unitId,
            playerId: selectable.playerId,
            faction: unit.faction,
            damage: unit.getEffectiveDamage(),
            damageType: unit.damageType,
            projectileType: unit.projectileType,
            splashRadius: unit.splashRadius,
          },
          transform,
          target
        );
      }
    }
  }

  // ==================== CLOAK DETECTION ====================

  private handleScan(event: {
    playerId: string;
    position: { x: number; y: number };
    radius: number;
    duration: number;
  }): void {
    this.temporaryDetectors.push({
      playerId: event.playerId,
      x: event.position.x,
      y: event.position.y,
      radius: event.radius,
      expiresAt: this.game.getGameTime() + event.duration,
    });
  }

  /** Work out which cloaked units each player's detectors currently reveal. */
  private updateDetection(gameTime: number): void {
    this.temporaryDetectors = this.temporaryDetectors.filter((scan) => scan.expiresAt > gameTime);
    if (this.game.getCurrentTick() % DETECTION_INTERVAL_TICKS !== 0) return;

    const cloaked: Array<{ unit: Unit; x: number; y: number; owner: string }> = [];
    for (const entity of this.world.getEntitiesWith('Unit', 'Transform', 'Selectable')) {
      const unit = entity.get<Unit>('Unit')!;
      if (unit.detectedBy.size > 0) unit.detectedBy.clear();
      if (!unit.isCloaked || unit.state === 'dead') continue;
      const { x, y } = entity.get<Transform>('Transform')!;
      cloaked.push({ unit, x, y, owner: entity.get<Selectable>('Selectable')!.playerId });
    }
    if (cloaked.length === 0) return;

    const playerIds = this.game.getPlayerIds();
    for (const source of this.collectDetectors()) {
      const team = this.game.getPlayerTeam(source.playerId);
      const viewers =
        team === 0
          ? [source.playerId]
          : playerIds.filter((id) => this.game.getPlayerTeam(id) === team);

      for (const target of cloaked) {
        if (viewers.includes(target.owner)) continue;
        if (distance(source.x, source.y, target.x, target.y) > source.radius) continue;
        for (const viewer of viewers) target.unit.detectedBy.add(viewer);
      }
    }
  }

  private collectDetectors(): DetectorSource[] {
    const detectors: DetectorSource[] = [...this.temporaryDetectors];
    for (const entity of this.world.getEntitiesWith('Transform', 'Selectable')) {
      const unit = entity.get<Unit>('Unit');
      const building = entity.get<Building>('Building');
      const isActive = unit
        ? unit.isDetector && unit.state !== 'dead' && !unit.isDisabled()
        : building?.isDetector && building.isComplete();
      if (!isActive) continue;
      const { x, y } = entity.get<Transform>('Transform')!;
      detectors.push({
        playerId: entity.get<Selectable>('Selectable')!.playerId,
        x,
        y,
        radius: (unit ?? building)!.detectionRange,
      });
    }
    return detectors;
  }

  // ==================== RESOURCES ====================

  private getAISystem(): EnhancedAISystem | null {
    this.aiSystem ??= this.world.getSystem(EnhancedAISystem) ?? null;
    return this.aiSystem;
  }

  private credit(playerId: string, minerals: number, plasma: number): void {
    const ai = this.getAISystem();
    if (ai?.isAIPlayer(playerId)) ai.creditResources(playerId, minerals, plasma);
    else this.game.statePort.addResources(minerals, plasma, playerId);
  }

  /** Charge for a slice of repair work. Returns false when the player cannot pay. */
  private payForRepair(playerId: string, minerals: number, plasma: number): boolean {
    let debt = this.repairDebt.get(playerId);
    if (!debt) {
      debt = { minerals: 0, plasma: 0 };
      this.repairDebt.set(playerId, debt);
    }

    const dueMinerals = Math.floor(debt.minerals + minerals);
    const duePlasma = Math.floor(debt.plasma + plasma);
    const wallet = this.getAISystem()?.getAIPlayer(playerId) ?? {
      minerals: this.game.statePort.getMinerals(playerId),
      plasma: this.game.statePort.getPlasma(playerId),
    };
    if (wallet.minerals < dueMinerals || wallet.plasma < duePlasma) return false;

    debt.minerals += minerals - dueMinerals;
    debt.plasma += plasma - duePlasma;
    if (dueMinerals > 0 || duePlasma > 0) this.credit(playerId, -dueMinerals, -duePlasma);
    return true;
  }

  // ==================== HEALING/REPAIR HANDLING ====================

  private handleHealCommand(command: HealCommand): void {
    const healer = this.world.getEntity(command.healerId);
    if (!validateEntityAlive(healer, command.healerId, 'UnitMechanicsSystem:handleHealCommand'))
      return;

    const healerUnit = healer.get<Unit>('Unit');
    if (!healerUnit || !healerUnit.canHeal) return;

    healerUnit.setHealTarget(command.targetId);
  }

  private handleRepairCommand(command: RepairCommand): void {
    const repairer = this.world.getEntity(command.repairerId);
    if (
      !validateEntityAlive(repairer, command.repairerId, 'UnitMechanicsSystem:handleRepairCommand')
    )
      return;

    const repairerUnit = repairer.get<Unit>('Unit');
    if (!repairerUnit || !repairerUnit.canRepair) return;

    // If worker is currently constructing, release them from construction
    if (repairerUnit.state === 'building' && repairerUnit.constructingBuildingId !== null) {
      repairerUnit.cancelBuilding();
    }

    repairerUnit.setRepairTarget(command.targetId);
  }

  // ==================== BUFF HANDLING ====================

  private handleBuffApply(data: {
    entityId: number;
    buffId: string;
    duration: number;
    effects: Record<string, number>;
  }): void {
    const entity = this.world.getEntity(data.entityId);
    if (!validateEntityAlive(entity, data.entityId, 'UnitMechanicsSystem:handleBuffApply')) return;

    const unit = entity.get<Unit>('Unit');
    if (!unit) return;

    unit.applyBuff(data.buffId, data.duration, data.effects);

    this.game.eventBus.emit('buff:applied', {
      entityId: data.entityId,
      buffId: data.buffId,
      duration: data.duration,
    });
  }

  // ==================== UPDATE LOOP ====================

  public update(deltaTime: number): void {
    const dt = deltaTime / 1000;
    const gameTime = this.game.getGameTime();

    const entities = this.world.getEntitiesWith('Unit');

    for (const entity of entities) {
      const unit = entity.get<Unit>('Unit');
      const health = entity.get<Health>('Health');
      if (!unit) continue;

      if (health?.isDead()) continue;

      if (unit.expiresAt !== null && gameTime >= unit.expiresAt) {
        this.expireUnit(entity);
        continue;
      }

      if (unit.state === 'loaded') {
        this.followContainer(entity, unit);
        continue;
      }

      if (unit.state === 'transforming' && unit.updateTransform(dt)) {
        const selectable = entity.get<Selectable>('Selectable');
        if (selectable) {
          selectable.visualHeight = unit.isFlying ? getAltitude(unit.unitId) : 0;
        }
        this.game.eventBus.emit('unit:transformComplete', {
          entityId: entity.id,
          mode: unit.currentMode,
        });
      }

      this.processBoarding(entity, unit);

      // Update cloak energy drain
      if (unit.isCloaked && !unit.isSubmerged && unit.cloakEnergyCost > 0) {
        const ability = entity.get<Ability>('Ability');
        if (ability) {
          ability.energy -= unit.cloakEnergyCost * dt;
          if (ability.energy <= 0) {
            ability.energy = 0;
            unit.setCloak(false);
            this.game.eventBus.emit('ui:error', {
              message: 'Out of energy, no longer cloaked',
              playerId: entity.get<Selectable>('Selectable')?.playerId,
            });
          }
        }
      }

      // Update buffs
      const expiredBuffs = unit.updateBuffs(dt);
      for (const buffId of expiredBuffs) {
        this.game.eventBus.emit('buff:expired', {
          entityId: entity.id,
          buffId,
        });
      }

      if (health) health.armorModifier = unit.getBuffEffect('armorBonus');

      // Process healing
      this.processHealing(entity, unit, dt, gameTime);

      // Process repair
      this.processRepair(entity, unit, dt);

      // Process autocast repair (look for nearby damaged buildings/mechanical units)
      this.processAutocastRepair(entity, unit);
    }

    this.updateDetection(gameTime);
    this.processGarrisonFire(gameTime);
  }

  /** Remove a summoned unit whose time is up. */
  private expireUnit(entity: Entity): void {
    const transform = entity.get<Transform>('Transform');
    this.game.eventBus.emit('unit:expired', {
      entityId: entity.id,
      position: transform ? { x: transform.x, y: transform.y } : undefined,
    });
    this.world.destroyEntity(entity.id);
  }

  private processAutocastRepair(entity: { id: number }, unit: Unit): void {
    // Skip if autocast is disabled or unit can't repair
    if (!unit.autocastRepair || !unit.canRepair) return;

    // Skip if unit is already repairing something
    if (unit.repairTargetId !== null) return;

    // Skip if unit is busy (building, gathering, attacking, etc.)
    if (unit.state !== 'idle') return;

    const repairer = this.world.getEntity(entity.id);
    if (!repairer) return;

    const repairerTransform = repairer.get<Transform>('Transform');
    const repairerSelectable = repairer.get<Selectable>('Selectable');

    if (!repairerTransform || !repairerSelectable) return;

    const autocastRange = 8; // Range to look for damaged things to repair
    let closestTarget: { id: number; distance: number } | null = null;

    // Use spatial grid for O(1) lookups instead of O(n) scans
    // Look for damaged buildings using spatial grid
    const nearbyBuildingIds = this.world.buildingGrid.queryRadius(
      repairerTransform.x,
      repairerTransform.y,
      autocastRange
    );

    for (const buildingId of nearbyBuildingIds) {
      const buildingEntity = this.world.getEntity(buildingId);
      if (!buildingEntity) continue;

      const buildingSelectable = buildingEntity.get<Selectable>('Selectable');
      const buildingHealth = buildingEntity.get<Health>('Health');
      const buildingTransform = buildingEntity.get<Transform>('Transform');
      const building = buildingEntity.get<Building>('Building');

      if (!buildingSelectable || !buildingHealth || !buildingTransform || !building) continue;

      // Only repair own buildings
      if (buildingSelectable.playerId !== repairerSelectable.playerId) continue;

      // Only repair damaged buildings
      if (buildingHealth.current >= buildingHealth.max) continue;

      // Only repair completed buildings
      if (!building.isComplete()) continue;

      // Skip dead buildings
      if (buildingHealth.isDead()) continue;

      // Calculate distance to building edge
      const halfW = building.width / 2;
      const halfH = building.height / 2;
      const clampedX = clamp(
        repairerTransform.x,
        buildingTransform.x - halfW,
        buildingTransform.x + halfW
      );
      const clampedY = clamp(
        repairerTransform.y,
        buildingTransform.y - halfH,
        buildingTransform.y + halfH
      );
      const dist = distance(repairerTransform.x, repairerTransform.y, clampedX, clampedY);

      if (dist <= autocastRange) {
        if (!closestTarget || dist < closestTarget.distance) {
          closestTarget = { id: buildingEntity.id, distance: dist };
        }
      }
    }

    // Look for damaged mechanical units using spatial grid
    const nearbyUnitIds = this.world.unitGrid.queryRadius(
      repairerTransform.x,
      repairerTransform.y,
      autocastRange
    );

    for (const unitId of nearbyUnitIds) {
      if (unitId === entity.id) continue; // Skip self

      const unitEntity = this.world.getEntity(unitId);
      if (!unitEntity) continue;

      const targetUnit = unitEntity.get<Unit>('Unit');
      const targetSelectable = unitEntity.get<Selectable>('Selectable');
      const targetHealth = unitEntity.get<Health>('Health');
      const targetTransform = unitEntity.get<Transform>('Transform');

      if (!targetUnit || !targetSelectable || !targetHealth || !targetTransform) continue;

      // Only repair own mechanical units
      if (targetSelectable.playerId !== repairerSelectable.playerId) continue;
      if (!targetUnit.isMechanical) continue;

      // Only repair damaged units
      if (targetHealth.current >= targetHealth.max) continue;

      // Skip dead units
      if (targetHealth.isDead()) continue;

      // Calculate distance
      const dist = distance(
        targetTransform.x,
        targetTransform.y,
        repairerTransform.x,
        repairerTransform.y
      );

      if (dist <= autocastRange) {
        if (!closestTarget || dist < closestTarget.distance) {
          closestTarget = { id: unitEntity.id, distance: dist };
        }
      }
    }

    // Auto-repair the closest target
    if (closestTarget) {
      unit.setRepairTarget(closestTarget.id);
    }
  }

  private processHealing(entity: { id: number }, unit: Unit, dt: number, _gameTime: number): void {
    unit.isHealing = false;
    if (!unit.canHeal || unit.healTargetId === null) return;

    const healer = this.world.getEntity(entity.id);
    if (!healer) return;

    const healerTransform = healer.get<Transform>('Transform');
    const healerAbility = healer.get<Ability>('Ability');

    if (!healerTransform || !healerAbility) return;

    const target = this.world.getEntity(unit.healTargetId);
    if (!target) {
      unit.clearHealTarget();
      return;
    }

    const targetHealth = target.get<Health>('Health');
    const targetTransform = target.get<Transform>('Transform');
    const targetUnit = target.get<Unit>('Unit');

    if (!targetHealth || !targetTransform || !targetUnit) {
      unit.clearHealTarget();
      return;
    }

    // Can only heal biological units
    if (!targetUnit.isBiological) {
      unit.clearHealTarget();
      return;
    }

    // Check if target is at full health
    if (targetHealth.current >= targetHealth.max) {
      unit.clearHealTarget();
      return;
    }

    // Check range
    const dist = distance(
      targetTransform.x,
      targetTransform.y,
      healerTransform.x,
      healerTransform.y
    );

    if (dist > unit.healRange) {
      unit.moveToPosition(targetTransform.x, targetTransform.y);
      unit.state = 'moving';
      return;
    }

    if (unit.state === 'moving') unit.clearPath();

    const energyCost = unit.healEnergyCost * dt;
    if (healerAbility.energy < energyCost) return;

    // Perform healing
    healerAbility.energy -= energyCost;
    const healAmount = unit.healRate * dt;
    targetHealth.heal(healAmount);
    unit.isHealing = true;

    this.game.eventBus.emit('unit:healed', {
      healerId: entity.id,
      targetId: unit.healTargetId,
      amount: healAmount,
    });
  }

  private processRepair(entity: { id: number }, unit: Unit, dt: number): void {
    if (!unit.canRepair || unit.repairTargetId === null) return;

    const repairer = this.world.getEntity(entity.id);
    if (!repairer) return;

    const repairerTransform = repairer.get<Transform>('Transform');
    const repairerSelectable = repairer.get<Selectable>('Selectable');

    if (!repairerTransform || !repairerSelectable) return;

    const target = this.world.getEntity(unit.repairTargetId);
    if (!target) {
      unit.clearRepairTarget();
      return;
    }

    const targetHealth = target.get<Health>('Health');
    const targetTransform = target.get<Transform>('Transform');

    // Can repair buildings or mechanical units
    const targetBuilding = target.get<Building>('Building');
    const targetUnit = target.get<Unit>('Unit');

    if (!targetHealth || !targetTransform) {
      unit.clearRepairTarget();
      return;
    }

    const canRepairTarget = targetBuilding || (targetUnit && targetUnit.isMechanical);

    if (!canRepairTarget) {
      unit.clearRepairTarget();
      return;
    }

    // Check if target is at full health
    if (targetHealth.current >= targetHealth.max) {
      unit.clearRepairTarget();
      return;
    }

    const { x, y } = repairerTransform;
    const isInRange = targetBuilding
      ? distanceToFootprint(
          x,
          y,
          targetTransform.x,
          targetTransform.y,
          targetBuilding.width,
          targetBuilding.height
        ) <= BUILDING_INTERACTION_RANGE
      : distance(x, y, targetTransform.x, targetTransform.y) <= UNIT_REPAIR_RANGE;

    if (!isInRange) {
      // Moving is what makes MovementSystem drive the unit
      unit.moveToPosition(targetTransform.x, targetTransform.y);
      unit.state = 'moving';
      return;
    }
    if (unit.state === 'moving') unit.clearTarget();

    const definition = targetBuilding
      ? BUILDING_DEFINITIONS[targetBuilding.buildingId]
      : targetUnit && UNIT_DEFINITIONS[targetUnit.unitId];
    if (!definition) return;

    // One worker repairs a target from zero in the time it takes to build it
    const missing = targetHealth.max - targetHealth.current;
    const rate = targetHealth.max / Math.max(1, definition.buildTime);
    const repairAmount = Math.min(rate * dt, missing);
    const costShare = (repairAmount / targetHealth.max) * REPAIR_COST_RATIO;
    const { playerId } = repairerSelectable;
    if (
      !this.payForRepair(
        playerId,
        definition.mineralCost * costShare,
        definition.plasmaCost * costShare
      )
    ) {
      this.game.eventBus.emit('alert:notEnoughMinerals', { playerId });
      unit.clearRepairTarget();
      return;
    }
    targetHealth.heal(repairAmount);

    this.game.eventBus.emit('unit:repaired', {
      repairerId: entity.id,
      targetId: unit.repairTargetId,
      amount: repairAmount,
    });
  }
}
