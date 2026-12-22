import { System } from '../ecs/System';
import { Building } from '../components/Building';
import { Selectable } from '../components/Selectable';
import type { ResearchCompleteEventData } from '../core/GameEvents';
import type { IGameInstance } from '../core/IGameInstance';
import { RESEARCH_DEFINITIONS, ResearchDefinition } from '@/data/research/dominion';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { debugProduction } from '@/utils/debugLogger';
import { applyCompletedUpgrades, applyUpgrade } from '../combat/upgrades';
import { validateEntityAlive } from '@/utils/EntityValidator';

export class ResearchSystem extends System {
  public readonly name = 'ResearchSystem';
  // Priority is set by SystemRegistry based on dependencies (runs after ProductionSystem)

  constructor(game: IGameInstance) {
    super(game);
    this.setupEventListeners();
  }

  private setupEventListeners(): void {
    this.game.eventBus.on('command:research', this.handleResearchCommand.bind(this));
    this.game.eventBus.on('research:complete', this.handleResearchComplete.bind(this));
    this.game.eventBus.on('unit:spawned', this.applyToNewEntity.bind(this));
    this.game.eventBus.on('building:placed', this.applyToNewEntity.bind(this));
    this.game.eventBus.on('wall:placed', this.applyToNewEntity.bind(this));
  }

  private handleResearchCommand(command: {
    entityIds: number[];
    upgradeId: string;
    playerId?: string;
  }): void {
    const { entityIds, upgradeId } = command;
    const upgrade = RESEARCH_DEFINITIONS[upgradeId];

    if (!upgrade) {
      debugProduction.warn(`Unknown upgrade: ${upgradeId}`);
      return;
    }

    const playerId = command.playerId ?? this.resolvePlayerId(entityIds);
    if (!playerId) {
      return;
    }

    // Check if already researched
    if (this.game.statePort.hasResearch(playerId, upgradeId)) {
      this.game.eventBus.emit('ui:error', { message: 'Already researched', playerId });
      return;
    }

    // Check requirements
    if (!this.checkRequirements(upgrade, playerId)) {
      this.game.eventBus.emit('ui:error', { message: 'Requirements not met', playerId });
      return;
    }

    // Check resources
    if (this.game.statePort.getMinerals(playerId) < upgrade.mineralCost) {
      this.game.eventBus.emit('alert:notEnoughMinerals', { playerId });
      this.game.eventBus.emit('warning:lowMinerals', { playerId });
      return;
    }
    if (this.game.statePort.getPlasma(playerId) < upgrade.plasmaCost) {
      this.game.eventBus.emit('alert:notEnoughPlasma', { playerId });
      this.game.eventBus.emit('warning:lowPlasma', { playerId });
      return;
    }

    // Find first valid building
    for (const entityId of entityIds) {
      const entity = this.world.getEntity(entityId);
      if (!validateEntityAlive(entity, entityId, 'ResearchSystem:handleResearchCommand')) continue;

      const building = entity.get<Building>('Building');
      const selectable = entity.get<Selectable>('Selectable');

      if (!building || !building.isComplete()) continue;
      if (selectable?.playerId !== playerId) continue;

      // Check if this building can research this upgrade
      if (!this.canBuildingResearch(building, upgradeId)) continue;

      // Check if building is already researching
      const isResearching = building.productionQueue.some((item) => item.type === 'upgrade');
      if (isResearching) {
        this.game.eventBus.emit('ui:error', { message: 'Already researching', playerId });
        continue;
      }

      // Deduct resources
      this.game.statePort.addResources(-upgrade.mineralCost, -upgrade.plasmaCost, playerId);

      // Add to production queue
      building.addToProductionQueue('upgrade', upgradeId, upgrade.researchTime);

      this.game.eventBus.emit('research:started', {
        buildingId: entityId,
        upgradeId,
        playerId,
      });

      return; // Only research from one building
    }
  }

  private resolvePlayerId(entityIds: number[]): string | null {
    for (const entityId of entityIds) {
      const entity = this.world.getEntity(entityId);
      if (!validateEntityAlive(entity, entityId, 'ResearchSystem:resolvePlayerId')) continue;

      const selectable = entity.get<Selectable>('Selectable');
      if (selectable?.playerId) {
        return selectable.playerId;
      }
    }

    return null;
  }

  private handleResearchComplete({ upgradeId, playerId }: ResearchCompleteEventData): void {
    const upgrade = RESEARCH_DEFINITIONS[upgradeId];
    if (!upgrade) return;

    // Register the upgrade
    this.game.statePort.addResearch(playerId, upgradeId, upgrade.effects, this.game.getGameTime());

    // Emit UI notification
    this.game.eventBus.emit('ui:notification', {
      type: 'research',
      message: `${upgrade.name} complete!`,
      playerId,
    });

    for (const owned of this.world.getEntitiesWith('Selectable')) {
      if (owned.get<Selectable>('Selectable')!.playerId === playerId) {
        applyUpgrade(owned, upgradeId, false);
      }
    }
  }

  private checkRequirements(upgrade: ResearchDefinition, playerId: string): boolean {
    if (!upgrade.requirements) return true;

    for (const req of upgrade.requirements) {
      // Check if requirement is a building
      if (BUILDING_DEFINITIONS[req]) {
        // Check if player has this building
        const buildings = this.world.getEntitiesWith('Building', 'Selectable');
        const hasBuilding = Array.from(buildings).some((entity) => {
          const building = entity.get<Building>('Building')!;
          const selectable = entity.get<Selectable>('Selectable')!;
          return (
            building.buildingId === req && building.isComplete() && selectable.playerId === playerId
          );
        });

        if (!hasBuilding) return false;
      } else {
        // Requirement is another upgrade
        if (!this.game.statePort.hasResearch(playerId, req)) return false;
      }
    }

    return true;
  }

  private canBuildingResearch(building: Building, upgradeId: string): boolean {
    if (building.canResearch.includes(upgradeId)) return true;
    // A research module works through the building it is attached to
    if (building.addonEntityId === null) return false;
    const addon = this.world.getEntity(building.addonEntityId)?.get<Building>('Building');
    return addon?.canResearch.includes(upgradeId) ?? false;
  }

  /** Give a new unit or building everything its owner has already researched. */
  private applyToNewEntity(event: { entityId: number; playerId?: string }): void {
    const entity = this.world.getEntity(event.entityId);
    const playerId = event.playerId ?? entity?.get<Selectable>('Selectable')?.playerId;
    if (!entity || !playerId) return;
    applyCompletedUpgrades(entity, (id) => this.game.statePort.hasResearch(playerId, id));
  }

  public update(_deltaTime: number): void {
    // Research progress is handled by ProductionSystem via the production queue
    // This system only handles commands and completion events
  }
}
