'use client';

import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { memo, useCallback } from 'react';
import { useGameStore } from '@/store/gameStore';
import { getLocalPlayerId } from '@/store/gameSetupStore';
import { getRenderStateAdapter, getWorkerBridge } from '@/engine/workers';
import { useEffect, useState } from 'react';
import { Tooltip } from '@/components/ui/Tooltip';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';
import { RESEARCH_DEFINITIONS } from '@/data/research/dominion';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import type { IEntity } from '@/engine/ecs/IWorldProvider';
import { isCovered } from '@/engine/systems/TerritorySystem';
import { GameIcon } from '@/components/ui/GameIcon';

interface ProductionQueueItem {
  id: string;
  name: string;
  progress: number;
  buildTime: number;
  index: number; // Track original index for cancel/reorder
  supplyAllocated: boolean;
  produceCount: number; // Number of units being produced (2 for reactor bonus)
}

const BUILDING_STATE_LABELS: Record<string, string> = {
  waiting_for_worker: 'Waiting for a worker',
  constructing: 'Under construction',
  paused: 'Construction paused',
  complete: '',
  lifting: 'Taking off',
  flying: 'Flying',
  landing: 'Landing',
  unpowered: 'No power. Build a Conduit nearby',
};

function hasPower(entity: IEntity, buildingId: string): boolean {
  if (BUILDING_DEFINITIONS[buildingId]?.needsTerritory !== 'power') return true;
  const position = entity.get<{ x: number; y: number }>('Transform');
  const owner = entity.get<{ playerId: string }>('Selectable')?.playerId;
  if (!position || !owner) return true;
  const areas = getRenderStateAdapter().getTerritory();
  return isCovered(areas, 'power', position.x, position.y, owner);
}

interface SelectedEntityInfo {
  id: number;
  name: string;
  type: 'unit' | 'building' | 'resource';
  health: number;
  maxHealth: number;
  shield?: number;
  maxShield?: number;
  state?: string;
  unitId?: string;
  buildingId?: string;
  // Combat stats for units
  attackDamage?: number;
  attackSpeed?: number;
  attackRange?: number;
  armor?: number;
  speed?: number;
  sightRange?: number;
  damageType?: string;
  // Resource stats
  resourceType?: 'minerals' | 'plasma';
  resourceAmount?: number;
  resourceMaxAmount?: number;
  currentGatherers?: number;
  maxGatherers?: number;
  // Building production stats
  productionQueue?: ProductionQueueItem[];
  isComplete?: boolean;
  energy?: number;
  maxEnergy?: number;
  /** Types of the units on board, and how much room there is. */
  passengers?: string[];
  capacity?: number;
}

// PERF: Wrap main component with memo to prevent re-renders when parent changes but props don't
export const SelectionPanel = memo(function SelectionPanel() {
  const selectedUnits = useGameStore((state: { selectedUnits: number[] }) => state.selectedUnits);
  const [selectedInfo, setSelectedInfo] = useState<SelectedEntityInfo[]>([]);

  useEffect(() => {
    const updateSelection = () => {
      const worldAdapter = getRenderStateAdapter();
      const info: SelectedEntityInfo[] = [];

      for (const entityId of selectedUnits) {
        const entity = worldAdapter.getEntity(entityId);
        if (!entity) continue;

        // Get components with flexible types (worker mode adapters)
        const unit = entity.get<{
          name?: string;
          unitId: string;
          state: string;
          attackDamage?: number;
          attackSpeed?: number;
          attackRange?: number;
          speed?: number;
          sightRange?: number;
          damageType?: string;
        }>('Unit');
        const building = entity.get<{
          name?: string;
          buildingId: string;
          state: string;
          productionQueue?: {
            id: string;
            progress: number;
            buildTime: number;
            supplyAllocated: boolean;
            produceCount?: number;
          }[];
          isComplete?: () => boolean;
        }>('Building');
        const health = entity.get<{
          current: number;
          max: number;
          shield?: number;
          maxShield?: number;
          armor?: number;
        }>('Health');
        const resource = entity.get<{
          resourceType: string;
          amount: number;
          maxAmount: number;
          maxGatherers: number;
          getCurrentGatherers?: () => number;
        }>('Resource');

        const ability = entity.get<{ energy: number; maxEnergy: number }>('Ability');
        const carrier = entity.get<{
          passengers: string[];
          transportCapacity?: number;
          bunkerCapacity?: number;
        }>(unit ? 'Unit' : 'Building');
        const common = {
          energy: ability?.energy,
          maxEnergy: ability?.maxEnergy,
          passengers: carrier?.passengers,
          capacity: carrier?.transportCapacity ?? carrier?.bunkerCapacity,
        };

        if (unit && health) {
          // Get name from unit definitions as fallback
          const unitDef = UNIT_DEFINITIONS[unit.unitId];
          info.push({
            ...common,
            id: entityId,
            name: unit.name || unitDef?.name || unit.unitId,
            type: 'unit',
            health: health.current,
            maxHealth: health.max,
            shield: health.shield,
            maxShield: health.maxShield,
            state: unit.state,
            unitId: unit.unitId,
            attackDamage: unit.attackDamage ?? unitDef?.attackDamage,
            attackSpeed: unit.attackSpeed ?? unitDef?.attackSpeed,
            attackRange: unit.attackRange ?? unitDef?.attackRange,
            armor: health.armor,
            speed: unit.speed ?? unitDef?.speed,
            sightRange: unit.sightRange ?? unitDef?.sightRange,
            damageType: unit.damageType ?? unitDef?.damageType,
          });
        } else if (building && health) {
          // Get production queue info
          const queue: ProductionQueueItem[] = (building.productionQueue ?? []).map((item, idx) => {
            return {
              id: item.id,
              name:
                UNIT_DEFINITIONS[item.id]?.name ??
                RESEARCH_DEFINITIONS[item.id]?.name ??
                BUILDING_DEFINITIONS[item.id]?.name ??
                item.id,
              progress: item.progress,
              buildTime: item.buildTime,
              index: idx,
              supplyAllocated: item.supplyAllocated,
              produceCount: item.produceCount ?? 1,
            };
          });

          // Get name from building definitions as fallback
          const buildingDef = BUILDING_DEFINITIONS[building.buildingId];
          const isComplete = building.isComplete?.() ?? building.state === 'complete';
          info.push({
            ...common,
            id: entityId,
            name: building.name || buildingDef?.name || building.buildingId,
            type: 'building',
            health: health.current,
            maxHealth: health.max,
            shield: health.shield,
            maxShield: health.maxShield,
            state: hasPower(entity, building.buildingId) ? building.state : 'unpowered',
            buildingId: building.buildingId,
            armor: health.armor,
            productionQueue: queue,
            isComplete,
          });
        } else if (resource) {
          // Resource (mineral patch or plasma geyser)
          const resourceName =
            resource.resourceType === 'minerals' ? 'Mineral Field' : 'Plasma Geyser';
          const currentGatherers = resource.getCurrentGatherers?.() ?? 0;
          info.push({
            id: entityId,
            name: resourceName,
            type: 'resource',
            health: resource.amount,
            maxHealth: resource.maxAmount,
            resourceType: resource.resourceType as 'minerals' | 'plasma',
            resourceAmount: resource.amount,
            resourceMaxAmount: resource.maxAmount,
            currentGatherers,
            maxGatherers: resource.maxGatherers,
          });
        }
      }

      setSelectedInfo(info);
    };

    updateSelection();
    // PERFORMANCE: Reduced from 100ms to 250ms - 4 FPS is plenty for health bar updates
    const interval = setInterval(updateSelection, 250);
    return () => clearInterval(interval);
  }, [selectedUnits]);

  if (selectedInfo.length === 0) {
    return (
      <div className="game-panel p-4 h-52 flex items-center justify-center">
        <span className="text-void-400 text-sm">Select units or buildings</span>
      </div>
    );
  }

  if (selectedInfo.length === 1) {
    const entity = selectedInfo[0];
    const healthPercent = (entity.health / entity.maxHealth) * 100;
    const shieldPercent = entity.maxShield ? ((entity.shield || 0) / entity.maxShield) * 100 : 0;

    // Health bar color based on percentage (resources use different colors)
    const isResource = entity.type === 'resource';
    const isBuilding = entity.type === 'building';
    const healthColor = isResource
      ? entity.resourceType === 'minerals'
        ? 'from-blue-600 to-blue-400'
        : 'from-green-600 to-green-400'
      : healthPercent > 60
        ? 'from-green-600 to-green-400'
        : healthPercent > 30
          ? 'from-yellow-600 to-yellow-400'
          : 'from-red-600 to-red-400';

    // Get production queue info for buildings
    const productionQueue = entity.productionQueue || [];
    const activeItem = productionQueue[0];
    const queuedItems = productionQueue.slice(1);

    return (
      <div className="game-panel p-3 h-52 overflow-hidden">
        <div className="flex gap-3 h-full">
          {/* Left side: Portrait and entity info */}
          <div className="flex flex-col min-w-0 flex-1">
            <div className="flex items-start gap-3">
              <div className="h-24 w-24 rounded-lg bg-white/5 flex items-center justify-center shrink-0 overflow-hidden">
                <GameIcon id={getIconId(entity)} className="h-[88px] w-[88px]" />
              </div>

              <div className="flex-1 min-w-0">
                <h3 className="font-medium text-lg text-white truncate">{entity.name}</h3>
                {!isResource && !isBuilding && (
                  <p className="text-xs text-void-400 capitalize">{entity.state}</p>
                )}
                {isBuilding && (
                  <p className="text-xs text-void-400">
                    {BUILDING_STATE_LABELS[entity.state ?? ''] ?? ''}
                  </p>
                )}
                {isResource && (
                  <p className="text-xs text-void-400">
                    Gatherers: {entity.currentGatherers}/{entity.maxGatherers}
                  </p>
                )}
              </div>
            </div>

            {/* Health/Amount bar */}
            <div className="mt-2 space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-void-400 w-6 uppercase tracking-wide">
                  {isResource ? 'AMT' : 'HP'}
                </span>
                <div className="flex-1 h-1.5 bg-void-900 rounded-full overflow-hidden border border-void-700/50">
                  <div
                    className={`h-full bg-linear-to-r ${healthColor} transition-all duration-300`}
                    style={{ width: `${healthPercent}%` }}
                  />
                </div>
                <span className="text-[11px] text-void-300 w-16 text-right font-mono">
                  {Math.ceil(entity.health)}/{entity.maxHealth}
                </span>
              </div>

              {/* Shield bar */}
              {(entity.maxShield ?? 0) > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-void-400 w-6 uppercase tracking-wide">SH</span>
                  <div className="flex-1 h-1.5 bg-void-900 rounded-full overflow-hidden border border-void-700/50">
                    <div
                      className="h-full bg-linear-to-r from-blue-600 to-blue-400 transition-all duration-300"
                      style={{ width: `${shieldPercent}%` }}
                    />
                  </div>
                  <span className="text-[11px] text-void-300 w-16 text-right font-mono">
                    {Math.ceil(entity.shield || 0)}/{entity.maxShield}
                  </span>
                </div>
              )}
            </div>

            {entity.maxEnergy !== undefined && entity.maxEnergy > 0 && (
              <div className="mt-1 flex items-center gap-2">
                <span className="text-[11px] text-void-400 w-6 uppercase tracking-wide">EN</span>
                <div className="flex-1 h-1.5 bg-void-900 rounded-full overflow-hidden border border-void-700/50">
                  <div
                    className="h-full bg-linear-to-r from-purple-600 to-purple-400"
                    style={{ width: `${((entity.energy ?? 0) / entity.maxEnergy) * 100}%` }}
                  />
                </div>
                <span className="text-[11px] text-void-300 w-16 text-right font-mono">
                  {Math.floor(entity.energy ?? 0)}/{entity.maxEnergy}
                </span>
              </div>
            )}

            {entity.capacity !== undefined && entity.capacity > 0 && (
              <div className="mt-2 flex items-center gap-1 text-[11px] text-void-400">
                <span>On board:</span>
                {entity.passengers?.length ? (
                  entity.passengers.map((type, index) => (
                    <span key={index} title={UNIT_DEFINITIONS[type]?.name}>
                      <GameIcon id={type} className="h-6 w-6" />
                    </span>
                  ))
                ) : (
                  <span className="text-void-400">nobody</span>
                )}
              </div>
            )}

            {/* Combat Stats for units - compact */}
            {entity.type === 'unit' && entity.attackDamage !== undefined && (
              <div className="mt-2 flex gap-3 text-[11px]">
                <StatItem label="DMG" value={entity.attackDamage} color="text-red-400" />
                <StatItem label="SPD" value={entity.speed?.toFixed(1)} color="text-yellow-400" />
                <StatItem label="RNG" value={entity.attackRange} color="text-blue-400" />
                <StatItem label="ARM" value={entity.armor} color="text-green-400" />
              </div>
            )}

            {/* Building armor */}
            {isBuilding && entity.armor !== undefined && (
              <div className="mt-2 flex gap-3 text-[11px]">
                <StatItem label="ARM" value={entity.armor} color="text-green-400" />
              </div>
            )}

            {/* Resource info */}
            {isResource && (
              <div className="mt-2 text-[11px] text-void-400">
                <span
                  className={
                    entity.resourceType === 'minerals' ? 'text-blue-400' : 'text-green-400'
                  }
                >
                  {Math.floor(healthPercent)}% remaining
                </span>
              </div>
            )}
          </div>

          {/* Right side: Production queue for buildings (compact inline version) */}
          {isBuilding && entity.isComplete && productionQueue.length > 0 && (
            <ProductionQueueDisplay
              entityId={entity.id}
              activeItem={activeItem}
              queuedItems={queuedItems}
            />
          )}
        </div>
      </div>
    );
  }

  // Multiple selection - improved grid with tooltips
  // Separate buildings with production queues
  const buildingsWithQueues = selectedInfo.filter(
    (e) =>
      e.type === 'building' && e.isComplete && e.productionQueue && e.productionQueue.length > 0
  );
  const hasProductionQueues = buildingsWithQueues.length > 0;

  return (
    <div className="game-panel p-3 h-52 overflow-y-auto">
      <div className="flex gap-3 h-full">
        {/* Left side: Entity icons grid */}
        <div className={`${hasProductionQueues ? 'flex-1' : 'w-full'}`}>
          <div className="flex flex-wrap gap-1.5">
            {selectedInfo.slice(0, hasProductionQueues ? 24 : 39).map((entity) => (
              <MultiSelectEntityIcon key={entity.id} entity={entity} />
            ))}
          </div>
          {selectedInfo.length > (hasProductionQueues ? 24 : 39) && (
            <p className="text-xs text-void-400 mt-2 text-center">
              +{selectedInfo.length - (hasProductionQueues ? 24 : 39)} more
            </p>
          )}
        </div>

        {/* Right side: Production queues for all selected buildings */}
        {hasProductionQueues && <MultiSelectProductionQueues buildings={buildingsWithQueues} />}
      </div>
    </div>
  );
});

// PERF: Memoized component for multi-select entity icons to prevent re-renders
const MultiSelectEntityIcon = memo(function MultiSelectEntityIcon({
  entity,
}: {
  entity: SelectedEntityInfo;
}) {
  const hp = (entity.health / entity.maxHealth) * 100;
  const isResource = entity.type === 'resource';
  const barColor = isResource
    ? entity.resourceType === 'minerals'
      ? 'bg-blue-500'
      : 'bg-green-500'
    : hp > 60
      ? 'bg-green-500'
      : hp > 30
        ? 'bg-yellow-500'
        : 'bg-red-500';

  return (
    <Tooltip content={<EntityTooltipContent entity={entity} />} delay={300}>
      <div
        onClick={() => useGameStore.getState().selectUnits([entity.id])}
        className="relative flex h-14 w-14 cursor-pointer items-center justify-center rounded-md bg-white/5 transition-colors hover:bg-white/15"
      >
        <GameIcon id={getIconId(entity)} className="h-12 w-12" />
        {/* Mini health/amount bar */}
        <div className="absolute inset-x-1 bottom-0.5 h-1 overflow-hidden rounded-full bg-black/60">
          <div className={`h-full ${barColor}`} style={{ width: `${hp}%` }} />
        </div>
      </div>
    </Tooltip>
  );
});

function getIconId({ unitId, buildingId, resourceType, name }: SelectedEntityInfo): string {
  return unitId ?? buildingId ?? resourceType ?? name;
}

// PERFORMANCE: Memoized helper component for stat display
const StatItem = memo(function StatItem({
  label,
  value,
  color,
}: {
  label: string;
  value: number | string | undefined;
  color: string;
}) {
  return (
    <div className="flex items-center gap-1">
      <span className="text-void-400">{label}:</span>
      <span className={color}>{value ?? '-'}</span>
    </div>
  );
});

// Multi-select production queues - shows all selected buildings' queues
const MultiSelectProductionQueues = memo(function MultiSelectProductionQueues({
  buildings,
}: {
  buildings: SelectedEntityInfo[];
}) {
  const handleCancelItem = useCallback((entityId: number, index: number) => {
    const bridge = getWorkerBridge();
    if (!bridge) return;

    const localPlayer = getLocalPlayerId();
    if (!localPlayer) return;

    // Use issueCommand for multiplayer sync
    bridge.issueCommand({
      tick: bridge.currentTick,
      playerId: localPlayer,
      type: 'CANCEL_PRODUCTION',
      entityIds: [entityId],
      queueIndex: index,
    });
  }, []);

  return (
    <div className="w-44 shrink-0 border-l border-void-700/50 pl-3 overflow-y-auto max-h-full">
      <div className="text-[11px] text-void-400 mb-1">
        Production ({buildings.length} building{buildings.length > 1 ? 's' : ''})
      </div>
      <div className="space-y-2">
        {buildings.map((building) => {
          const queue = building.productionQueue || [];
          const activeItem = queue[0];
          const queuedCount = queue.length - 1;

          return (
            <div key={building.id} className="group">
              {/* Building name and queue count */}
              <div className="flex items-center gap-1 mb-1">
                <GameIcon id={building.buildingId || ''} className="h-4 w-4" />
                <span className="text-[11px] text-void-300 truncate flex-1">{building.name}</span>
                <span className="text-[11px] text-void-400">{queue.length}</span>
              </div>

              {/* Active production item */}
              {activeItem && (
                <div className="flex items-center gap-1">
                  <div className="w-6 h-6 bg-void-800 border border-plasma-500/50 rounded-sm flex items-center justify-center shrink-0 relative">
                    <GameIcon id={activeItem.id} className="h-5 w-5" />
                    {activeItem.produceCount > 1 && (
                      <span className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-plasma-600 border border-plasma-400 rounded-full text-[11px] flex items-center justify-center text-white font-bold">
                        x{activeItem.produceCount}
                      </span>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="h-1 bg-void-800 rounded-sm overflow-hidden">
                      <div
                        className="h-full bg-linear-to-r from-plasma-600 to-plasma-400"
                        style={{ width: `${activeItem.progress * 100}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-void-400">
                      {Math.floor(activeItem.progress * 100)}%
                      {activeItem.produceCount > 1 ? ` (x${activeItem.produceCount})` : ''}
                    </div>
                  </div>
                  <button
                    onClick={() => handleCancelItem(building.id, 0)}
                    className="w-4 h-4 bg-red-900/50 hover:bg-red-800/70 border border-red-700/50 rounded-sm flex items-center justify-center text-red-400 hover:text-red-300 transition-colors opacity-0 group-hover:opacity-100 text-[11px] shrink-0"
                    title="Cancel"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}

              {/* Queued items indicator */}
              {queuedCount > 0 && (
                <div className="flex items-center gap-0.5 mt-1 ml-7">
                  {queue.slice(1, 5).map((item, idx) => (
                    <div
                      key={`${building.id}-q-${idx}`}
                      className="w-4 h-4 bg-void-900/80 border border-void-600 rounded-sm flex items-center justify-center"
                    >
                      <GameIcon id={item.id} className="h-3.5 w-3.5" />
                    </div>
                  ))}
                  {queuedCount > 4 && (
                    <span className="text-[11px] text-void-400">+{queuedCount - 4}</span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
});

// Production queue display with cancel and reorder functionality
const ProductionQueueDisplay = memo(function ProductionQueueDisplay({
  entityId,
  activeItem,
  queuedItems,
}: {
  entityId: number;
  activeItem: ProductionQueueItem | undefined;
  queuedItems: ProductionQueueItem[];
}) {
  const handleCancelItem = useCallback(
    (index: number) => {
      const bridge = getWorkerBridge();
      if (!bridge) return;

      const localPlayer = getLocalPlayerId();
      if (!localPlayer) return;

      // Use issueCommand for multiplayer sync
      bridge.issueCommand({
        tick: bridge.currentTick,
        playerId: localPlayer,
        type: 'CANCEL_PRODUCTION',
        entityIds: [entityId],
        queueIndex: index,
      });
    },
    [entityId]
  );

  const handleMoveUp = useCallback(
    (index: number) => {
      const bridge = getWorkerBridge();
      if (!bridge) return;

      const localPlayer = getLocalPlayerId();
      if (!localPlayer) return;

      // Use issueCommand for multiplayer sync - move up means newIndex = index - 1
      bridge.issueCommand({
        tick: bridge.currentTick,
        playerId: localPlayer,
        type: 'QUEUE_REORDER',
        entityIds: [entityId],
        queueIndex: index,
        newQueueIndex: index - 1,
      });
    },
    [entityId]
  );

  const handleMoveDown = useCallback(
    (index: number) => {
      const bridge = getWorkerBridge();
      if (!bridge) return;

      const localPlayer = getLocalPlayerId();
      if (!localPlayer) return;

      // Use issueCommand for multiplayer sync - move down means newIndex = index + 1
      bridge.issueCommand({
        tick: bridge.currentTick,
        playerId: localPlayer,
        type: 'QUEUE_REORDER',
        entityIds: [entityId],
        queueIndex: index,
        newQueueIndex: index + 1,
      });
    },
    [entityId]
  );

  return (
    <div className="w-36 shrink-0 border-l border-void-700/50 pl-3 overflow-y-auto max-h-full">
      <div className="text-[11px] text-void-400 mb-1 flex justify-between">
        <span>Production</span>
        <span className="text-void-400">{(activeItem ? 1 : 0) + queuedItems.length}</span>
      </div>

      {/* Active item */}
      {activeItem && (
        <div className="flex items-center gap-1.5 mb-2 group">
          <div className="w-8 h-8 bg-void-800 border border-plasma-500/50 rounded-sm flex items-center justify-center shrink-0 relative">
            <GameIcon id={activeItem.id} className="h-7 w-7" />
            {activeItem.produceCount > 1 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 bg-plasma-600 border border-plasma-400 rounded-full text-[11px] flex items-center justify-center text-white font-bold">
                x{activeItem.produceCount}
              </span>
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[11px] text-void-200 truncate">
              {activeItem.name}
              {activeItem.produceCount > 1 ? ` (x${activeItem.produceCount})` : ''}
            </div>
            <div className="h-1 bg-void-800 rounded-sm overflow-hidden mt-0.5">
              <div
                className="h-full bg-linear-to-r from-plasma-600 to-plasma-400"
                style={{ width: `${activeItem.progress * 100}%` }}
              />
            </div>
            <div className="text-[11px] text-void-400 mt-0.5">
              {Math.floor(activeItem.progress * 100)}%
            </div>
          </div>
          <button
            onClick={() => handleCancelItem(0)}
            className="w-5 h-5 bg-red-900/50 hover:bg-red-800/70 border border-red-700/50 rounded-sm flex items-center justify-center text-red-400 hover:text-red-300 transition-colors opacity-0 group-hover:opacity-100 text-[11px] shrink-0"
            title="Cancel production"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Queued items with reorder controls */}
      {queuedItems.length > 0 && (
        <div className="space-y-1">
          {queuedItems.map((item, displayIdx) => {
            const isFirst = displayIdx === 0;
            const isLast = displayIdx === queuedItems.length - 1;

            return (
              <div key={`queue-${item.index}`} className="flex items-center gap-1 group">
                <div className="relative shrink-0">
                  <div className="w-6 h-6 bg-void-900/80 border border-void-600 rounded-sm flex items-center justify-center">
                    <GameIcon id={item.id} className="h-5 w-5" />
                  </div>
                  {item.produceCount > 1 ? (
                    <span className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-plasma-600 border border-plasma-400 rounded-full text-[11px] flex items-center justify-center text-white font-bold">
                      x{item.produceCount}
                    </span>
                  ) : (
                    <span className="absolute -top-1 -right-1 w-3 h-3 bg-void-700 border border-accent rounded-full text-[11px] flex items-center justify-center text-void-300">
                      {displayIdx + 2}
                    </span>
                  )}
                </div>

                <span className="text-[11px] text-void-400 flex-1 truncate">
                  {item.name}
                  {item.produceCount > 1 ? ` x${item.produceCount}` : ''}
                </span>

                {/* Reorder buttons */}
                <div className="flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                  <button
                    onClick={() => handleMoveUp(item.index)}
                    disabled={isFirst}
                    className={`w-4 h-4 rounded flex items-center justify-center text-[11px] transition-colors ${
                      isFirst
                        ? 'bg-void-800/30 text-void-400 cursor-not-allowed'
                        : 'bg-void-700/50 hover:bg-void-600/70 text-void-300 hover:text-void-100'
                    }`}
                    title="Move up"
                  >
                    <ChevronUp className="h-3 w-3" />
                  </button>
                  <button
                    onClick={() => handleMoveDown(item.index)}
                    disabled={isLast}
                    className={`w-4 h-4 rounded flex items-center justify-center text-[11px] transition-colors ${
                      isLast
                        ? 'bg-void-800/30 text-void-400 cursor-not-allowed'
                        : 'bg-void-700/50 hover:bg-void-600/70 text-void-300 hover:text-void-100'
                    }`}
                    title="Move down"
                  >
                    <ChevronDown className="h-3 w-3" />
                  </button>
                </div>

                <button
                  onClick={() => handleCancelItem(item.index)}
                  className="w-4 h-4 bg-red-900/50 hover:bg-red-800/70 border border-red-700/50 rounded-sm flex items-center justify-center text-red-400 hover:text-red-300 transition-colors opacity-0 group-hover:opacity-100 text-[11px] shrink-0"
                  title={`Cancel ${item.name}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});

// PERFORMANCE: Memoized tooltip content for entities in multi-selection
const EntityTooltipContent = memo(function EntityTooltipContent({
  entity,
}: {
  entity: SelectedEntityInfo;
}) {
  const healthPercent = Math.floor((entity.health / entity.maxHealth) * 100);
  const isResource = entity.type === 'resource';

  return (
    <div className="min-w-[180px]">
      <div className="font-medium text-white mb-1">{entity.name}</div>
      {!isResource && <div className="text-xs text-void-400 capitalize mb-2">{entity.state}</div>}

      {/* Health/Amount */}
      <div className="flex items-center justify-between text-xs mb-1">
        <span className="text-void-400">{isResource ? 'Amount:' : 'Health:'}</span>
        <span
          className={
            isResource
              ? entity.resourceType === 'minerals'
                ? 'text-blue-400'
                : 'text-green-400'
              : healthPercent > 60
                ? 'text-green-400'
                : healthPercent > 30
                  ? 'text-yellow-400'
                  : 'text-red-400'
          }
        >
          {Math.ceil(entity.health)}/{entity.maxHealth} ({healthPercent}%)
        </span>
      </div>

      {/* Shield if applicable */}
      {(entity.maxShield ?? 0) > 0 && (
        <div className="flex items-center justify-between text-xs mb-1">
          <span className="text-void-400">Shield:</span>
          <span className="text-blue-400">
            {Math.ceil(entity.shield || 0)}/{entity.maxShield}
          </span>
        </div>
      )}

      {/* Resource specific info */}
      {isResource && (
        <>
          <div className="border-t border-void-700 my-2" />
          <div className="flex justify-between text-xs">
            <span className="text-void-400">Gatherers:</span>
            <span className="text-yellow-400">
              {entity.currentGatherers}/{entity.maxGatherers}
            </span>
          </div>
        </>
      )}

      {/* Combat stats for units */}
      {entity.type === 'unit' && entity.attackDamage !== undefined && (
        <>
          <div className="border-t border-void-700 my-2" />
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            <div className="flex justify-between">
              <span className="text-void-400">Damage:</span>
              <span className="text-red-400">{entity.attackDamage}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-void-400">Armor:</span>
              <span className="text-green-400">{entity.armor}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-void-400">Speed:</span>
              <span className="text-yellow-400">{entity.speed?.toFixed(1)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-void-400">Range:</span>
              <span className="text-blue-400">{entity.attackRange}</span>
            </div>
            <div className="flex justify-between col-span-2">
              <span className="text-void-400">Damage Type:</span>
              <span className="text-purple-400 capitalize">{entity.damageType}</span>
            </div>
          </div>
        </>
      )}

      {/* Building specific info */}
      {entity.type === 'building' && entity.armor !== undefined && (
        <>
          <div className="border-t border-void-700 my-2" />
          <div className="flex justify-between text-xs">
            <span className="text-void-400">Armor:</span>
            <span className="text-green-400">{entity.armor}</span>
          </div>
        </>
      )}
    </div>
  );
});
