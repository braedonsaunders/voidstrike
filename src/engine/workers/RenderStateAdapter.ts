/**
 * Render State Adapter
 *
 * Presents the render states sent by the worker as a World of entities with
 * components, so renderers and UI can read them the way the simulation reads its
 * own. Views are kept per entity and read straight from the latest snapshot;
 * whatever the snapshot leaves out comes from the unit and building definitions.
 *
 * The simulation publishes 20 states a second. Positions are interpolated between two of
 * them, at a moment that a `SnapshotClock` chooses, so that movement is smooth at any
 * frame rate.
 */

import type { TerritoryArea } from '../systems/TerritorySystem';
import type {
  AbilityRenderState,
  BuildingRenderState,
  EnergyRenderState,
  PlayerResourceState,
  RenderState,
  ResourceRenderState,
  UnitRenderState,
} from './types';
import type { IEntity, IWorldProvider } from '@/engine/ecs/IWorldProvider';
import type { BuildingDefinition, ProductionQueueItem } from '../components/Building';
import type { TransformMode, UnitDefinition } from '../components/unit/types';
import { DOMINION_ABILITIES, type AbilityState } from '../components/Ability';
import {
  VISION_CELL_SIZE,
  VISION_UNEXPLORED,
  VISION_VISIBLE,
  type WatchTowerState,
} from '../systems/VisionSystem';
import { SnapshotClock } from './SnapshotClock';
import { getUnitLook, VISITOR_TEXTS } from '@/data/looks';
import { FLYING_BUILDING_HEIGHT, getAltitude } from '@/data/models';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { WALL_DEFINITIONS } from '@/data/buildings/walls';
import { UNIT_DEFINITIONS } from '@/data/units/dominion';

/** An entity that moved further than this in one state was teleported, not walking. */
const TELEPORT_DISTANCE = 5;

/** Positions to remember, to have those around the moment that is shown. */
const REMEMBERED = 6;

const NO_BUFFS: readonly string[] = [];

const MAX_MINERAL_GATHERERS = 2;
const MAX_PLASMA_GATHERERS = 3;

/** Shared by every view: the state that is arriving, and the moment that is shown, in ticks. */
const moment = { arriving: 0, shown: 0 };

/** Where something is at the moment that is shown, which is between two states. */
class TransformView {
  /** The oldest first. */
  private readonly ticks: number[] = [];
  private readonly places: { x: number; y: number; z: number }[] = [];
  private data!: { x: number; y: number; z: number; rotation?: number };
  private lookedUpAt = -1;
  private readonly place = { x: 0, y: 0, z: 0 };

  constructor(data: { x: number; y: number; z: number; rotation?: number }) {
    this.update(data);
  }

  public update(data: { x: number; y: number; z: number; rotation?: number }): void {
    this.data = data;
    this.lookedUpAt = -1;
    const { ticks, places } = this;
    const latest = ticks.length - 1;
    if (moment.arriving <= ticks[latest]) {
      ticks.length = places.length = moment.arriving < ticks[latest] ? 0 : latest;
    }
    const place = ticks.length === REMEMBERED ? places.shift()! : { x: 0, y: 0, z: 0 };
    if (ticks.length === REMEMBERED) ticks.shift();
    place.x = data.x;
    place.y = data.y;
    place.z = data.z;
    ticks.push(moment.arriving);
    places.push(place);
  }

  private look(): { x: number; y: number; z: number } {
    const { place, ticks, places } = this;
    if (this.lookedUpAt === moment.shown) return place;
    this.lookedUpAt = moment.shown;
    let next = ticks.length - 1;
    while (next > 0 && ticks[next - 1] > moment.shown) next--;
    const to = places[next];
    const from = places[Math.max(0, next - 1)];
    const share =
      next === 0
        ? 1
        : Math.min(1, (moment.shown - ticks[next - 1]) / (ticks[next] - ticks[next - 1]));
    const isTeleport =
      Math.abs(to.x - from.x) > TELEPORT_DISTANCE || Math.abs(to.y - from.y) > TELEPORT_DISTANCE;
    const blend = isTeleport ? Math.floor(share) : share;
    place.x = from.x + (to.x - from.x) * blend;
    place.y = from.y + (to.y - from.y) * blend;
    place.z = from.z + (to.z - from.z) * blend;
    return place;
  }

  public get x(): number {
    return this.look().x;
  }
  public get y(): number {
    return this.look().y;
  }
  public get z(): number {
    return this.look().z;
  }
  public get rotation(): number {
    return this.data.rotation ?? 0;
  }
}

class HealthView {
  constructor(public data: UnitRenderState | BuildingRenderState) {}

  public get current(): number {
    return this.data.health;
  }
  public get max(): number {
    return this.data.maxHealth;
  }
  public get shield(): number {
    return this.data.shield;
  }
  public get maxShield(): number {
    return this.data.maxShield;
  }
  public get armor(): number | undefined {
    return this.data.details?.armor;
  }
  public getHealthPercent(): number {
    return this.max > 0 ? this.current / this.max : 0;
  }
  public isDead(): boolean {
    return this.current <= 0;
  }
}

class AbilityView {
  constructor(private readonly getEnergy: () => EnergyRenderState | null | undefined) {}

  public get energy(): number {
    return this.getEnergy()?.current ?? 0;
  }
  public get maxEnergy(): number {
    return this.getEnergy()?.max ?? 0;
  }

  public getAbilityList(): AbilityState[] {
    return (this.getEnergy()?.abilities ?? []).flatMap((state) => this.toAbilityState(state));
  }

  public getAbility(id: string): AbilityState | undefined {
    return this.getAbilityList().find(({ definition }) => definition.id === id);
  }

  public isUnlocked(id: string): boolean {
    return this.getEnergy()?.abilities.find((ability) => ability.id === id)?.isUnlocked ?? false;
  }

  public canUseAbility(id: string): boolean {
    const ability = this.getAbility(id);
    return (
      ability !== undefined &&
      this.isUnlocked(id) &&
      ability.currentCooldown <= 0 &&
      this.energy >= ability.definition.energyCost
    );
  }

  private toAbilityState({ id, cooldown }: AbilityRenderState): AbilityState[] {
    const definition = DOMINION_ABILITIES[id];
    return definition ? [{ definition, currentCooldown: cooldown, isActive: false }] : [];
  }
}

// ==================== UNITS ====================

class UnitView {
  private definition: UnitDefinition;

  constructor(private data: UnitRenderState) {
    this.definition = UNIT_DEFINITIONS[data.unitId];
  }

  public update(data: UnitRenderState): void {
    this.data = data;
  }

  public get unitId(): string {
    return this.data.unitId;
  }
  public get name(): string {
    if (this.timeLeft !== null) return VISITOR_TEXTS[this.unitId]?.name ?? this.definition.name;
    return this.definition.name;
  }
  public get faction(): string {
    return this.definition.faction;
  }
  public get playerId(): string {
    return this.data.playerId;
  }
  public get state(): string {
    return this.data.state;
  }
  public get isFlying(): boolean {
    return this.data.isFlying;
  }
  public get isSubmerged(): boolean {
    return this.data.isSubmerged;
  }
  public get isCloaked(): boolean {
    return this.data.isCloaked;
  }
  public get isDisabled(): boolean {
    return this.data.isDisabled;
  }
  public get isStimmed(): boolean {
    return this.data.isStimmed;
  }
  public get buffs(): readonly string[] {
    return this.data.buffs ?? NO_BUFFS;
  }
  public get healTargetId(): number | null {
    return this.data.healTargetId ?? null;
  }
  public get passengerCount(): number {
    return this.data.passengerCount ?? 0;
  }
  public get repairTargetId(): number | null {
    return this.data.repairTargetId ?? null;
  }
  /** What has just arrived, for whoever steers it and cannot wait for it to be shown. */
  public get latest(): Readonly<UnitRenderState> {
    return this.data;
  }
  public get timeLeft(): number | null {
    return this.data.timeLeft ?? null;
  }
  public get isMining(): boolean {
    return this.data.isMining;
  }
  public get isRepairing(): boolean {
    return this.data.isRepairing;
  }
  public get carryingMinerals(): number {
    return this.data.carryingMinerals;
  }
  public get carryingPlasma(): number {
    return this.data.carryingPlasma;
  }
  public get gatherTargetId(): number | null {
    return this.data.gatherTargetId;
  }
  public get isWorker(): boolean {
    return this.definition.isWorker ?? false;
  }
  public get isNaval(): boolean {
    return this.definition.isNaval ?? false;
  }
  public get isBiological(): boolean {
    return this.definition.isBiological ?? !this.definition.isMechanical;
  }
  public get isMechanical(): boolean {
    return this.definition.isMechanical ?? false;
  }
  public get canRepair(): boolean {
    return this.definition.canRepair ?? false;
  }
  public get canHeal(): boolean {
    return this.definition.canHeal ?? false;
  }
  public get isTransport(): boolean {
    return this.definition.isTransport ?? false;
  }
  public get transportCapacity(): number {
    return this.definition.transportCapacity ?? 0;
  }
  public get supplyCost(): number {
    return this.definition.supplyCost;
  }
  public get damageType(): string {
    return this.definition.damageType;
  }

  private get mode(): TransformMode | undefined {
    return this.definition.transformModes?.find(({ id }) => id === this.data.currentMode);
  }
  public get currentMode(): string {
    return this.data.currentMode;
  }
  public get canTransform(): boolean {
    return this.definition.canTransform ?? false;
  }
  public get transformModes(): TransformMode[] {
    return this.definition.transformModes ?? [];
  }
  public get transformProgress(): number {
    return this.data.details?.transformProgress ?? 0;
  }
  public get canAttackGround(): boolean {
    const source = this.mode ?? this.definition;
    return source.canAttackGround ?? source.attackDamage > 0;
  }
  public get canAttackAir(): boolean {
    return (this.mode ?? this.definition).canAttackAir ?? false;
  }
  public get attackRange(): number {
    return this.data.attackRange;
  }
  public get sightRange(): number {
    return (this.mode ?? this.definition).sightRange;
  }
  public get attackDamage(): number {
    return this.data.details?.attackDamage ?? (this.mode ?? this.definition).attackDamage;
  }
  public get attackSpeed(): number {
    return this.data.details?.attackSpeed ?? (this.mode ?? this.definition).attackSpeed;
  }
  public get speed(): number {
    return this.data.details?.speed ?? (this.mode ?? this.definition).speed;
  }

  // Published for selected units only
  public get targetX(): number | null {
    return this.data.details?.targetX ?? null;
  }
  public get targetY(): number | null {
    return this.data.details?.targetY ?? null;
  }
  public get commandQueue(): NonNullable<UnitRenderState['details']>['commandQueue'] {
    return this.data.details?.commandQueue ?? [];
  }
  public get passengers(): string[] {
    return this.data.details?.passengers ?? [];
  }
  public get autocastRepair(): boolean {
    return this.data.details?.autocastRepair ?? false;
  }
}

class UnitSelectableView {
  constructor(public data: UnitRenderState) {}

  public get playerId(): string {
    return this.data.playerId;
  }
  public get isSelected(): boolean {
    return this.data.details !== undefined;
  }
  public get selectionRadius(): number {
    return this.data.selectionRadius;
  }
  /** Bigger units get a bigger hitbox on screen. */
  public get visualScale(): number {
    const { maxHealth } = UNIT_DEFINITIONS[this.data.unitId];
    return maxHealth > 300 ? 1.5 : maxHealth > 150 ? 1.2 : 1;
  }
  public get visualHeight(): number {
    const { raise } = getUnitLook(this.data);
    return raise + (this.data.isFlying ? getAltitude(this.data.unitId) : 0);
  }
}

/** Snapshots come once per simulation step. */
const SNAPSHOTS_PER_SECOND = 20;

/** In meters per second, for whatever has to keep pace: legs, wheels and wings. */
class VelocityView {
  constructor(public data: UnitRenderState) {}

  public get x(): number {
    return (this.data.x - this.data.prevX) * SNAPSHOTS_PER_SECOND;
  }
  public get y(): number {
    return (this.data.y - this.data.prevY) * SNAPSHOTS_PER_SECOND;
  }
  public get z(): number {
    return (this.data.z - this.data.prevZ) * SNAPSHOTS_PER_SECOND;
  }
}

class UnitEntity implements IEntity {
  public readonly id: number;
  private readonly transform: TransformView;
  private readonly unit: UnitView;
  private readonly health: HealthView;
  private readonly selectable: UnitSelectableView;
  private readonly velocity: VelocityView;
  private readonly ability: AbilityView;

  constructor(private data: UnitRenderState) {
    this.id = data.id;
    this.transform = new TransformView(data);
    this.unit = new UnitView(data);
    this.health = new HealthView(data);
    this.selectable = new UnitSelectableView(data);
    this.velocity = new VelocityView(data);
    this.ability = new AbilityView(() => this.data.details?.energy);
  }

  public update(data: UnitRenderState): void {
    this.data = data;
    this.transform.update(data);
    this.unit.update(data);
    this.health.data = data;
    this.selectable.data = data;
    this.velocity.data = data;
  }

  public get<T>(componentType: string): T | undefined {
    switch (componentType) {
      case 'Transform':
        return this.transform as unknown as T;
      case 'Unit':
        return this.unit as unknown as T;
      case 'Health':
        return this.health as unknown as T;
      case 'Selectable':
        return this.selectable as unknown as T;
      case 'Velocity':
        return this.velocity as unknown as T;
      case 'Ability':
        return this.data.details?.energy ? (this.ability as unknown as T) : undefined;
      default:
        return undefined;
    }
  }

  public has(componentType: string): boolean {
    return this.get(componentType) !== undefined;
  }

  public isDestroyed(): boolean {
    return this.data.health <= 0;
  }
}

// ==================== BUILDINGS ====================

function getBuildingDefinition(id: string): BuildingDefinition {
  return BUILDING_DEFINITIONS[id] ?? (WALL_DEFINITIONS[id] as unknown as BuildingDefinition);
}

class BuildingView {
  constructor(public data: BuildingRenderState) {}

  // Looked up each time because upgrading changes what a building is
  private get definition(): BuildingDefinition {
    return getBuildingDefinition(this.data.buildingId);
  }

  public get buildingId(): string {
    return this.data.buildingId;
  }
  public get name(): string {
    return this.definition.name;
  }
  public get faction(): string {
    return this.definition.faction;
  }
  public get playerId(): string {
    return this.data.playerId;
  }
  public get state(): string {
    return this.data.state;
  }
  public get buildProgress(): number {
    return this.data.buildProgress;
  }
  public get width(): number {
    return this.definition.width;
  }
  public get height(): number {
    return this.definition.height;
  }
  public get isFlying(): boolean {
    return this.data.isFlying;
  }
  public get liftProgress(): number {
    return this.data.liftProgress;
  }
  public get isLowered(): boolean {
    return this.data.isLowered;
  }
  public get isProducing(): boolean {
    return this.data.isProducing;
  }
  public get attackRange(): number {
    return this.data.attackRange;
  }
  public get sightRange(): number {
    return this.definition.sightRange;
  }
  public get attackDamage(): number {
    return this.data.details?.attackDamage ?? this.definition.attackDamage ?? 0;
  }
  public get attackSpeed(): number {
    return this.data.details?.attackSpeed ?? this.definition.attackSpeed ?? 0;
  }
  public get hasBonusSupply(): boolean {
    return this.data.hasBonusSupply ?? false;
  }
  public get isBoosted(): boolean {
    return this.data.isBoosted ?? false;
  }
  public get passengerCount(): number {
    return this.data.passengerCount ?? 0;
  }
  public get timeLeft(): number | null {
    return this.data.timeLeft ?? null;
  }
  public get canProduce(): string[] {
    return this.definition.canProduce ?? [];
  }
  public get canResearch(): string[] {
    return this.definition.canResearch ?? [];
  }
  public get canUpgradeTo(): string[] {
    return this.definition.canUpgradeTo ?? [];
  }
  public get canLiftOff(): boolean {
    return this.definition.canLiftOff ?? false;
  }
  public get canHaveAddon(): boolean {
    return this.definition.canHaveAddon ?? false;
  }
  public get canLower(): boolean {
    return this.definition.canLower ?? false;
  }
  public get isBunker(): boolean {
    return this.definition.isBunker ?? false;
  }
  public get bunkerCapacity(): number {
    return this.definition.bunkerCapacity ?? 0;
  }
  public get supplyProvided(): number {
    return this.data.details?.supplyProvided ?? this.definition.supplyProvided ?? 0;
  }

  // Published for selected buildings only
  public get rallyX(): number | null {
    return this.data.details?.rallyX ?? null;
  }
  public get rallyY(): number | null {
    return this.data.details?.rallyY ?? null;
  }
  public get productionQueue(): ProductionQueueItem[] {
    return this.data.details?.productionQueue ?? [];
  }
  public get passengers(): string[] {
    return this.data.details?.passengers ?? [];
  }

  public isComplete(): boolean {
    return this.data.state === 'complete';
  }
  public hasAddon(): boolean {
    return this.data.currentAddon !== null;
  }
  public hasTechLab(): boolean {
    return this.data.currentAddon === 'research_module';
  }
  public hasReactor(): boolean {
    return this.data.currentAddon === 'production_module';
  }
}

class BuildingSelectableView {
  public readonly visualScale = 1;

  constructor(public data: BuildingRenderState) {}

  public get playerId(): string {
    return this.data.playerId;
  }
  public get isSelected(): boolean {
    return this.data.details !== undefined;
  }
  public get selectionRadius(): number {
    return this.data.selectionRadius;
  }
  public get visualHeight(): number {
    return this.data.isFlying ? FLYING_BUILDING_HEIGHT : 0;
  }
}

class BuildingEntity implements IEntity {
  public readonly id: number;
  private readonly transform: TransformView;
  private readonly building: BuildingView;
  private readonly health: HealthView;
  private readonly selectable: BuildingSelectableView;
  private readonly ability: AbilityView;

  constructor(private data: BuildingRenderState) {
    this.id = data.id;
    this.transform = new TransformView(data);
    this.building = new BuildingView(data);
    this.health = new HealthView(data);
    this.selectable = new BuildingSelectableView(data);
    this.ability = new AbilityView(() => this.data.details?.energy);
  }

  public update(data: BuildingRenderState): void {
    this.data = data;
    this.transform.update(data);
    this.building.data = data;
    this.health.data = data;
    this.selectable.data = data;
  }

  public get<T>(componentType: string): T | undefined {
    switch (componentType) {
      case 'Transform':
        return this.transform as unknown as T;
      case 'Building':
        return this.building as unknown as T;
      case 'Health':
        return this.health as unknown as T;
      case 'Selectable':
        return this.selectable as unknown as T;
      case 'Wall':
        return this.data.wall as unknown as T;
      case 'Ability':
        return this.data.details?.energy ? (this.ability as unknown as T) : undefined;
      default:
        return undefined;
    }
  }

  public has(componentType: string): boolean {
    return this.get(componentType) !== undefined;
  }

  public isDestroyed(): boolean {
    return this.data.health <= 0;
  }
}

// ==================== RESOURCES ====================

class ResourceView {
  constructor(public data: ResourceRenderState) {}

  public get resourceType(): string {
    return this.data.resourceType;
  }
  public get amount(): number {
    return this.data.amount;
  }
  public get maxAmount(): number {
    return this.data.maxAmount;
  }
  public get maxGatherers(): number {
    return this.data.resourceType === 'minerals' ? MAX_MINERAL_GATHERERS : MAX_PLASMA_GATHERERS;
  }
  public isDepleted(): boolean {
    return this.data.amount <= 0;
  }
  public getPercentRemaining(): number {
    return this.data.maxAmount > 0 ? this.data.amount / this.data.maxAmount : 0;
  }
  public hasExtractor(): boolean {
    return this.data.hasExtractor;
  }
  public getCurrentGatherers(): number {
    return this.data.gathererCount;
  }
}

class ResourceEntity implements IEntity {
  public readonly id: number;
  private readonly resource: ResourceView;

  constructor(private data: ResourceRenderState) {
    this.id = data.id;
    this.resource = new ResourceView(data);
  }

  public update(data: ResourceRenderState): void {
    this.data = data;
    this.resource.data = data;
  }

  public get<T>(componentType: string): T | undefined {
    switch (componentType) {
      case 'Transform':
        return this.data as unknown as T;
      case 'Resource':
        return this.resource as unknown as T;
      default:
        return undefined;
    }
  }

  public has(componentType: string): boolean {
    return this.get(componentType) !== undefined;
  }

  public isDestroyed(): boolean {
    return this.data.amount <= 0;
  }
}

// ==================== WORLD ====================

/** The entities of one kind, kept in step with the snapshots of that kind. */
class EntityCollection<TState extends { id: number }, TEntity extends IEntity> {
  private readonly byId = new Map<number, TEntity & { update(state: TState): void }>();
  private list: IEntity[] = [];

  constructor(
    private readonly create: (state: TState) => TEntity & { update(state: TState): void }
  ) {}

  /** Returns whether entities were added or removed. */
  public update(states: readonly TState[]): boolean {
    let hasChanged = states.length !== this.byId.size;
    for (const state of states) {
      const entity = this.byId.get(state.id);
      if (entity) {
        entity.update(state);
      } else {
        this.byId.set(state.id, this.create(state));
        hasChanged = true;
      }
    }
    if (!hasChanged) return false;

    const current = new Set(states.map(({ id }) => id));
    for (const id of this.byId.keys()) {
      if (!current.has(id)) this.byId.delete(id);
    }
    // A new array each time, so holders of an old one can tell it is out of date
    this.list = [...this.byId.values()].sort((a, b) => a.id - b.id);
    return true;
  }

  public get(id: number): IEntity | undefined {
    return this.byId.get(id);
  }

  /** Sorted by ID. The same array is returned until the set of entities changes. */
  public getAll(): IEntity[] {
    return this.list;
  }
}

// Shared through globalThis because bundlers may give each code-split chunk its own module
const ADAPTER_KEY = '__voidstrike_RenderStateWorldAdapter__';
const shared = globalThis as unknown as Record<string, RenderStateWorldAdapter | undefined>;

export class RenderStateWorldAdapter implements IWorldProvider {
  private readonly units = new EntityCollection((state: UnitRenderState) => new UnitEntity(state));
  private readonly buildings = new EntityCollection(
    (state: BuildingRenderState) => new BuildingEntity(state)
  );
  private readonly resources = new EntityCollection(
    (state: ResourceRenderState) => new ResourceEntity(state)
  );
  private readonly projectiles = new Map<number, TransformView>();
  private selectable: IEntity[] = [];
  private everything: IEntity[] = [];

  private state: RenderState | null = null;
  private fog: Uint8Array | null = null;
  private fogVersion = 0;
  private fogGridWidth = 0;

  private readonly clock = new SnapshotClock();

  public static getInstance(): RenderStateWorldAdapter {
    return (shared[ADAPTER_KEY] ??= new RenderStateWorldAdapter());
  }

  public static resetInstance(): void {
    shared[ADAPTER_KEY] = undefined;
    moment.arriving = 0;
    moment.shown = 0;
  }

  public updateFromRenderState(state: RenderState): void {
    const now = performance.now();
    this.clock.arrive(state.tick, now);
    moment.arriving = state.tick;
    this.state = state;
    const haveUnitsChanged = this.units.update(state.units);
    const haveBuildingsChanged = this.buildings.update(state.buildings);
    const haveResourcesChanged = this.resources.update(state.resources);
    this.updateProjectiles(state);
    if (haveUnitsChanged || haveBuildingsChanged) {
      this.selectable = [...this.units.getAll(), ...this.buildings.getAll()];
    }
    if (haveUnitsChanged || haveBuildingsChanged || haveResourcesChanged) {
      this.everything = [...this.selectable, ...this.resources.getAll()];
    }
    if (state.fog !== undefined) {
      this.fog = state.fog;
      this.fogVersion++;
    }
  }

  private updateProjectiles(state: RenderState): void {
    const current = new Set<number>();
    for (const projectile of state.projectiles) {
      current.add(projectile.id);
      const view = this.projectiles.get(projectile.id);
      if (view) view.update(projectile);
      else this.projectiles.set(projectile.id, new TransformView(projectile));
    }
    for (const id of this.projectiles.keys()) {
      if (!current.has(id)) this.projectiles.delete(id);
    }
  }

  /** Call once before drawing, so everything in a frame is drawn at the same moment. */
  public beginFrame(now: number = performance.now()): void {
    moment.shown = this.clock.advance(now);
  }

  /** Power fields and growth that this player can see. */
  public getTerritory(): readonly TerritoryArea[] {
    return this.state?.territory ?? [];
  }

  // ==================== ENTITIES ====================

  /**
   * Entities having the given components. Lists are shared and sorted by ID, and
   * only replaced when entities appear or disappear: do not modify them.
   */
  public getEntitiesWith(...componentTypes: string[]): IEntity[] {
    if (componentTypes.includes('Unit')) return this.units.getAll();
    if (componentTypes.includes('Building')) return this.buildings.getAll();
    if (componentTypes.includes('Resource')) return this.resources.getAll();
    // Minerals and geysers cannot be selected, but they are somewhere
    const isAnywhere = componentTypes.every((type) => type === 'Transform');
    return isAnywhere ? this.everything : this.selectable;
  }

  public getEntity(id: number): IEntity | null {
    return this.units.get(id) ?? this.buildings.get(id) ?? this.resources.get(id) ?? null;
  }

  public getEntityCount(): number {
    return this.selectable.length + this.resources.getAll().length;
  }

  public getProjectilePosition(id: number): { x: number; y: number; z: number } | null {
    return this.projectiles.get(id) ?? null;
  }

  // ==================== MATCH STATE ====================

  public getGameTime(): number {
    return this.state?.gameTime ?? 0;
  }

  public getTick(): number {
    return this.state?.tick ?? 0;
  }

  public getPlayerResources(playerId: string): PlayerResourceState | undefined {
    return this.state?.playerResources.get(playerId);
  }

  public getWatchTowers(): WatchTowerState[] {
    return this.state?.watchTowers ?? [];
  }

  // ==================== FOG OF WAR ====================

  /** Must be set before asking what is visible. */
  public setMapWidth(mapWidth: number): void {
    this.fogGridWidth = Math.ceil(mapWidth / VISION_CELL_SIZE);
  }

  /** One vision state per fog cell, or null when the match has no fog. */
  public getFog(): { cells: Uint8Array; version: number; gridWidth: number } | null {
    return this.fog && this.fogGridWidth > 0
      ? { cells: this.fog, version: this.fogVersion, gridWidth: this.fogGridWidth }
      : null;
  }

  private getFogState(x: number, y: number): number {
    if (!this.fog || this.fogGridWidth === 0) return VISION_VISIBLE;
    const column = Math.floor(x / VISION_CELL_SIZE);
    const row = Math.floor(y / VISION_CELL_SIZE);
    if (column < 0 || column >= this.fogGridWidth) return VISION_UNEXPLORED;
    return this.fog[row * this.fogGridWidth + column] ?? VISION_UNEXPLORED;
  }

  public isVisible(x: number, y: number): boolean {
    return this.getFogState(x, y) === VISION_VISIBLE;
  }

  public isExplored(x: number, y: number): boolean {
    return this.getFogState(x, y) !== VISION_UNEXPLORED;
  }
}
