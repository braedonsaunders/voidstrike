'use client';

import { Crosshair, Gauge, type LucideIcon, Shield, Swords, X } from 'lucide-react';
import { memo } from 'react';
import { ArmyOverview } from './console/ArmyOverview';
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
import { getUnitLook, VISITOR_TEXTS } from '@/data/looks';
import { getKind, sortByLeadership } from '@/data/selectionLeader';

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
  /** Its picture, where that is not the usual one. */
  iconId?: string;
  timeLeft?: number | null;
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
          timeLeft: number | null;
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
            timeLeft: unit.timeLeft,
            iconId: getUnitLook(unit).modelId,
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

  if (selectedInfo.length === 0) return <ArmyOverview />;
  if (selectedInfo.length === 1) return <SingleSelection entity={selectedInfo[0]} />;
  return <GroupSelection entities={selectedInfo} />;
});

function getHealthTone(share: number): string {
  if (share > 0.6) return '#46e06a';
  return share > 0.3 ? '#ffc23a' : '#ff4a36';
}

const RESOURCE_TONES = { minerals: '#4db4ff', plasma: '#45e07a' } as const;

interface BarProps {
  label: string;
  value: number;
  max: number;
  color: string;
}

function Bar({ label, value, max, color }: BarProps) {
  return (
    <div className="flex items-center gap-2">
      <div
        className="console-bar h-[9px] flex-1"
        role="meter"
        aria-label={label}
        aria-valuenow={value}
      >
        <div style={{ width: `${(value / max) * 100}%`, background: color }} />
      </div>
      <span className="w-[74px] font-mono text-[12px] tabular-nums" style={{ color }}>
        {Math.ceil(value)}/{max}
      </span>
    </div>
  );
}

function describeState(entity: SelectedEntityInfo): string {
  if (entity.type === 'resource') {
    return `${entity.currentGatherers} of ${entity.maxGatherers} workers`;
  }
  if (entity.type === 'building') return BUILDING_STATE_LABELS[entity.state ?? ''] ?? '';
  return entity.state ?? '';
}

/** Everything about one unit, building or resource, from left to right. */
function SingleSelection({ entity }: { entity: SelectedEntityInfo }) {
  const { type, health, maxHealth, shield, maxShield, energy, maxEnergy } = entity;
  const share = health / maxHealth;
  const queue = entity.productionQueue ?? [];
  const isUnderConstruction = type === 'building' && !entity.isComplete;
  return (
    <div className="flex h-full items-center gap-5 px-8 py-3">
      <div className="console-slot flex h-[96px] w-[96px] shrink-0 items-center justify-center">
        <GameIcon id={getIconId(entity)} className="h-[86px] w-[86px]" />
      </div>
      <div className="w-[300px] shrink-0">
        <h3 className="truncate font-display text-[17px] font-semibold tracking-wide text-white">
          {entity.name}
        </h3>
        <p className="mb-1.5 h-[17px] truncate text-[12px] capitalize text-white/55">
          {describeState(entity)}
        </p>
        <div className="space-y-1">
          {(maxShield ?? 0) > 0 && (
            <Bar label="Shield" value={shield ?? 0} max={maxShield!} color="#4fdcff" />
          )}
          <Bar
            label={type === 'resource' ? 'Amount' : 'Health'}
            value={health}
            max={maxHealth}
            color={
              type === 'resource'
                ? RESOURCE_TONES[entity.resourceType ?? 'minerals']
                : isUnderConstruction
                  ? '#ffa43a'
                  : getHealthTone(share)
            }
          />
          {(maxEnergy ?? 0) > 0 && (
            <Bar label="Energy" value={Math.floor(energy ?? 0)} max={maxEnergy!} color="#c07bff" />
          )}
        </div>
      </div>

      <div className="flex min-w-0 flex-1 items-center gap-6">
        {type !== 'resource' && <Stats entity={entity} />}
        {entity.capacity !== undefined && entity.capacity > 0 && <Passengers entity={entity} />}
        {queue.length > 0 ? (
          <ProductionQueue entityId={entity.id} queue={queue} />
        ) : (
          <p className="line-clamp-4 max-w-[360px] border-l border-white/10 pl-6 text-[13px] leading-relaxed text-white/50">
            {(
              (typeof entity.timeLeft !== 'number'
                ? undefined
                : VISITOR_TEXTS[entity.unitId ?? '']) ??
              UNIT_DEFINITIONS[entity.unitId ?? ''] ??
              BUILDING_DEFINITIONS[entity.buildingId ?? '']
            )?.description ?? 'Send workers here to bring it to your base.'}
          </p>
        )}
      </div>
    </div>
  );
}

function Stats({ entity }: { entity: SelectedEntityInfo }) {
  const stats: [icon: LucideIcon, label: string, value: number | string | undefined][] = [
    [Swords, 'Damage', entity.attackDamage || undefined],
    [Crosshair, 'Range', entity.attackDamage ? entity.attackRange : undefined],
    [Shield, 'Armor', entity.armor],
    [Gauge, 'Speed', entity.speed?.toFixed(1)],
  ];
  return (
    <dl className="grid shrink-0 grid-cols-2 gap-x-4 gap-y-2">
      {stats.map(
        ([Icon, label, value]) =>
          value !== undefined && (
            <div key={label} title={label} className="flex items-center gap-2">
              <dt className="console-chip flex h-[30px] w-[30px] items-center justify-center">
                <Icon className="h-4 w-4" aria-label={label} />
              </dt>
              <dd className="w-9 font-mono text-[14px] text-white">{value}</dd>
            </div>
          )
      )}
    </dl>
  );
}

function Passengers({ entity }: { entity: SelectedEntityInfo }) {
  const { passengers = [], capacity = 0 } = entity;
  return (
    <div>
      <p className="mb-1 text-[11px] uppercase tracking-wider text-white/45">On board</p>
      <div className="grid grid-cols-4 gap-1">
        {Array.from({ length: Math.max(capacity, passengers.length) }, (_, index) => (
          <div
            key={index}
            title={UNIT_DEFINITIONS[passengers[index]]?.name}
            className="console-slot flex h-[34px] w-[34px] items-center justify-center"
          >
            {passengers[index] && <GameIcon id={passengers[index]} className="h-7 w-7" />}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Slots that are always there, so that the queue does not jump around. */
const QUEUE_SLOTS = 5;

function cancelProduction(entityId: number, queueIndex: number): void {
  const bridge = getWorkerBridge();
  const playerId = getLocalPlayerId();
  if (!bridge || !playerId) return;
  bridge.issueCommand({
    tick: bridge.currentTick,
    playerId,
    type: 'CANCEL_PRODUCTION',
    entityIds: [entityId],
    queueIndex,
  });
}

/** Moves something in the queue one place further to the front. */
function hurryProduction(entityId: number, queueIndex: number): void {
  const bridge = getWorkerBridge();
  const playerId = getLocalPlayerId();
  if (!bridge || !playerId || queueIndex < 2) return;
  bridge.issueCommand({
    tick: bridge.currentTick,
    playerId,
    type: 'QUEUE_REORDER',
    entityIds: [entityId],
    queueIndex,
    newQueueIndex: queueIndex - 1,
  });
}

/** What is being made, and what comes next. A click cancels it. */
function ProductionQueue({ entityId, queue }: { entityId: number; queue: ProductionQueueItem[] }) {
  const [active, ...waiting] = queue;
  const slots = Math.max(QUEUE_SLOTS - 1, waiting.length);
  return (
    <div className="flex min-w-0 items-center gap-3">
      <button
        title={`Cancel ${active.name}`}
        onClick={() => cancelProduction(entityId, 0)}
        className="console-slot group relative flex h-[78px] w-[78px] shrink-0 items-center justify-center"
      >
        <GameIcon id={active.id} className="h-[68px] w-[68px]" />
        {active.produceCount > 1 && <Count value={active.produceCount} />}
        <CancelMark />
      </button>
      <div className="min-w-0">
        <p className="truncate text-[13px] text-white">{active.name}</p>
        <div className="my-1 flex items-center gap-2">
          <div className="console-bar h-[9px] w-[170px]">
            <div
              style={{ width: `${active.progress * 100}%`, background: 'var(--console-glow)' }}
            />
          </div>
          <span className="font-mono text-[12px] tabular-nums text-white/70">
            {Math.max(0, Math.ceil(active.buildTime * (1 - active.progress)))}s
          </span>
        </div>
        <div className="flex gap-1">
          {Array.from({ length: slots }, (_, index) => {
            const item = waiting[index];
            return item ? (
              <button
                key={item.index}
                title={`${item.name}. Click to cancel, right-click to move it forward`}
                onClick={() => cancelProduction(entityId, item.index)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  hurryProduction(entityId, item.index);
                }}
                className="console-slot group relative flex h-[38px] w-[38px] items-center justify-center"
              >
                <GameIcon id={item.id} className="h-8 w-8" />
                {item.produceCount > 1 && <Count value={item.produceCount} />}
                <CancelMark />
              </button>
            ) : (
              <div
                key={`free-${index}`}
                className="console-slot flex h-[38px] w-[38px] items-center justify-center font-display text-[13px] text-white/20"
              >
                {index + 2}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Count({ value }: { value: number }) {
  return (
    <span className="absolute bottom-0 right-1 font-mono text-[12px] font-bold text-white drop-shadow-[0_1px_1px_black]">
      {value}
    </span>
  );
}

function CancelMark() {
  return (
    <span className="absolute inset-0 hidden items-center justify-center rounded-[inherit] bg-red-950/70 text-red-200 group-hover:flex">
      <X className="h-1/2 w-1/2" />
    </span>
  );
}

/** Sizes of the pictures, from two rows for a squad to three for an army. */
const TWO_ROWS = { size: 55, most: 32 };
const THREE_ROWS = { size: 36, most: 66 };

interface Kind {
  id: string;
  name: string;
  members: SelectedEntityInfo[];
}

function groupByKind(entities: readonly SelectedEntityInfo[]): Kind[] {
  const kinds = new Map<string, Kind>();
  for (const entity of entities) {
    const id = getKindId(entity);
    const kind = kinds.get(id);
    if (kind) kind.members.push(entity);
    else kinds.set(id, { id, name: entity.name, members: [entity] });
  }
  return [...kinds.values()];
}

/** For armies that are too large for a picture of everybody. A click keeps only this kind. */
function KindTile({ id, name, members, isLeading }: Kind & { isLeading: boolean }) {
  const share =
    members.reduce((sum, { health, maxHealth }) => sum + health / maxHealth, 0) / members.length;
  return (
    <button
      title={`Select only ${name}`}
      onClick={() => useGameStore.getState().selectUnits(members.map((member) => member.id))}
      className="console-slot relative flex items-center gap-1.5 pl-1 pr-3"
      data-leading={isLeading}
      style={{ height: TWO_ROWS.size }}
    >
      <GameIcon id={id} className="h-11 w-11" />
      <span className="font-mono text-[17px] font-semibold text-white">{members.length}</span>
      <span className="console-bar absolute inset-x-1 bottom-0.5 h-[4px]">
        <span
          className="block"
          style={{ width: `${share * 100}%`, background: getHealthTone(share) }}
        />
      </span>
    </button>
  );
}

/** Whose orders are on the command card, or null while there is only one kind. */
function useLeadingKind(entities: SelectedEntityInfo[]): string | null {
  const picked = useGameStore((state) => state.leadingKind);
  if (new Set(entities.map(getKindId)).size < 2) return null;
  const world = getRenderStateAdapter();
  const [leader] = sortByLeadership(
    entities.flatMap(({ id }) => world.getEntity(id) ?? []),
    picked
  );
  return leader ? (getKind(leader) ?? null) : null;
}

/** A picture of everybody, sorted by type. A click selects one of them. */
function GroupSelection({ entities }: { entities: SelectedEntityInfo[] }) {
  const sorted = [...entities].sort(
    (a, b) => (b.maxHealth ?? 0) - (a.maxHealth ?? 0) || a.name.localeCompare(b.name)
  );
  const leadingKind = useLeadingKind(entities);
  const producing = entities.filter(({ productionQueue }) => (productionQueue?.length ?? 0) > 0);
  const { size } = entities.length > TWO_ROWS.most ? THREE_ROWS : TWO_ROWS;
  return (
    <div className="flex h-full items-start gap-4 pl-9 pr-6 py-1.5">
      <div className="flex max-h-full flex-1 flex-wrap content-start gap-1 overflow-hidden">
        {entities.length > THREE_ROWS.most
          ? groupByKind(sorted).map((kind) => (
              <KindTile key={kind.id} {...kind} isLeading={kind.id === leadingKind} />
            ))
          : sorted.map((entity) => (
              <MultiSelectEntityIcon
                key={entity.id}
                entity={entity}
                size={size}
                isLeading={getKindId(entity) === leadingKind}
              />
            ))}
      </div>
      {producing.length > 0 && (
        <div className="grid max-h-full shrink-0 grid-cols-4 gap-1.5 overflow-hidden border-l border-white/10 pl-4">
          {producing.slice(0, 8).map(({ id, productionQueue }) => (
            <button
              key={id}
              title={`Cancel ${productionQueue![0].name}`}
              onClick={() => cancelProduction(id, 0)}
              className="console-slot group relative flex h-[50px] w-[50px] items-center justify-center"
            >
              <GameIcon id={productionQueue![0].id} className="h-10 w-10" />
              {productionQueue!.length > 1 && <Count value={productionQueue!.length} />}
              <span className="console-bar absolute inset-x-1 bottom-0.5 h-[4px]">
                <span
                  className="block"
                  style={{
                    width: `${productionQueue![0].progress * 100}%`,
                    background: 'var(--console-glow)',
                  }}
                />
              </span>
              <CancelMark />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const MultiSelectEntityIcon = memo(function MultiSelectEntityIcon({
  entity,
  size,
  isLeading,
}: {
  entity: SelectedEntityInfo;
  size: number;
  isLeading: boolean;
}) {
  const share = entity.health / entity.maxHealth;
  const shieldShare = entity.maxShield ? (entity.shield ?? 0) / entity.maxShield : 0;
  return (
    <Tooltip content={<EntityTooltipContent entity={entity} />} delay={300}>
      <button
        onClick={(event) => {
          const { selectUnits, removeFromSelection } = useGameStore.getState();
          if (event.shiftKey) removeFromSelection([entity.id]);
          else selectUnits([entity.id]);
        }}
        className="console-slot relative flex items-center justify-center"
        data-leading={isLeading}
        style={{ width: size, height: size }}
      >
        <GameIcon id={getIconId(entity)} className="h-[84%] w-[84%]" />
        <span className="absolute inset-x-1 bottom-0.5 space-y-px">
          {shieldShare > 0 && (
            <span className="console-bar block h-[3px]">
              <span
                className="block"
                style={{ width: `${shieldShare * 100}%`, background: '#4fdcff' }}
              />
            </span>
          )}
          <span className="console-bar block h-[4px]">
            <span
              className="block"
              style={{ width: `${share * 100}%`, background: getHealthTone(share) }}
            />
          </span>
        </span>
      </button>
    </Tooltip>
  );
});

function getKindId({ unitId, buildingId, resourceType, name }: SelectedEntityInfo): string {
  return unitId ?? buildingId ?? resourceType ?? name;
}

function getIconId(entity: SelectedEntityInfo): string {
  return entity.iconId ?? getKindId(entity);
}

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
