/**
 * Game Worker Types
 *
 * Defines the data structures for communication between the main thread
 * and the game worker. Uses efficient serialization with typed arrays
 * where performance is critical.
 */

import type { TerritoryArea } from '../systems/TerritorySystem';
import type { UnitState, DamageType } from '../components/Unit';
import type { AddonType, BuildingState, ProductionQueueItem } from '../components/Building';
import type { GateState, WallUpgradeType } from '@/data/buildings/walls';
import type { WatchTowerState } from '../systems/VisionSystem';
import type { ResourceType } from '../components/Resource';
import type { GameConfig, GameState } from '../core/GameCore';
import type { GameCommand } from '../core/GameCommand';
import type { StateChecksum } from '../network/stateChecksum';
import type { Departure, TurnPacket } from '../network/LockstepSession';
import type { SimulationLayout, SimulationTerrain } from '@/data/maps/simulationMap';
import type { DebugSettings } from '@/store/uiStore';

// ============================================================================
// RENDER STATE - Data transferred from worker to main thread for rendering
// ============================================================================

/**
 * Snapshot of a unit for drawing. Anything fixed by the unit's type is left out:
 * the main thread has the same definitions.
 */
export interface UnitRenderState {
  id: number;
  x: number;
  y: number;
  z: number;
  rotation: number;
  // Where the unit was one tick earlier, for interpolation
  prevX: number;
  prevY: number;
  prevZ: number;
  prevRotation: number;
  unitId: string;
  playerId: string;
  state: UnitState;
  currentMode: string;
  isFlying: boolean;
  isSubmerged: boolean;
  isCloaked: boolean;
  isDisabled: boolean;
  isStimmed: boolean;
  health: number;
  maxHealth: number;
  shield: number;
  maxShield: number;
  isMining: boolean;
  isRepairing: boolean;
  carryingMinerals: number;
  carryingPlasma: number;
  gatherTargetId: number | null;
  attackRange: number;
  selectionRadius: number;
  /** What abilities have done to it, only while there is something. */
  buffs?: string[];
  /** Whom it is healing right now. */
  healTargetId?: number;
  /** What the simulation has heard from whoever steers it, and where they aim. */
  pilot?: {
    sequence: number;
    facing: number;
    /** What its pilot has earned: 0-1, and how many blows were stopped. */
    focus: number;
    parries: number;
    kills: number;
    /** How close help from above is, 0-1. */
    charge: number;
    isBlocking: boolean;
    isDodging: boolean;
  };
  /** What it is repairing right now. */
  repairTargetId?: number;
  /** How many are inside, only while there is somebody and only for the player's own side. */
  passengerCount?: number;
  /** Share of its time that is left, only for those who stay for a while. */
  timeLeft?: number;
  /** Only for selected units. */
  details?: UnitDetails;
}

/** What the selection panel, command card and order markers show. */
export interface UnitDetails {
  armor: number;
  attackDamage: number;
  attackSpeed: number;
  speed: number;
  targetX: number | null;
  targetY: number | null;
  commandQueue: SerializedQueuedCommand[];
  transformProgress: number;
  autocastRepair: boolean;
  /** Types of the units carried on board. */
  passengers: string[];
  energy: EnergyRenderState | null;
}

export interface EnergyRenderState {
  current: number;
  max: number;
  abilities: AbilityRenderState[];
}

export interface AbilityRenderState {
  id: string;
  /** Seconds until it can be used again. */
  cooldown: number;
  isUnlocked: boolean;
}

export interface SerializedQueuedCommand {
  type: string;
  targetX?: number;
  targetY?: number;
  targetEntityId?: number;
}

/**
 * Snapshot of a building for drawing.
 */
export interface BuildingRenderState {
  id: number;
  x: number;
  y: number;
  z: number;
  rotation: number;
  buildingId: string;
  playerId: string;
  state: BuildingState;
  buildProgress: number;
  health: number;
  maxHealth: number;
  shield: number;
  maxShield: number;
  isFlying: boolean;
  liftProgress: number;
  currentAddon: AddonType;
  isLowered: boolean;
  isProducing: boolean;
  attackRange: number;
  selectionRadius: number;
  /** An ability makes it work faster. */
  isBoosted?: boolean;
  /** Extra supplies were dropped onto it. */
  hasBonusSupply?: boolean;
  /** How many are inside, only while there is somebody and only for the player's own side. */
  passengerCount?: number;
  /** Share of its time that is left, only for those that stand for a while. */
  timeLeft?: number;
  wall?: WallRenderState;
  /** Only for buildings that are selected, or that are making something for the player. */
  details?: BuildingDetails;
}

export interface WallRenderState {
  isGate: boolean;
  gateState: GateState;
  gateOpenProgress: number;
  appliedUpgrade: WallUpgradeType | null;
  upgradeInProgress: WallUpgradeType | null;
  upgradeProgress: number;
}

export interface BuildingDetails {
  armor: number;
  attackDamage: number;
  attackSpeed: number;
  rallyX: number | null;
  rallyY: number | null;
  productionQueue: ProductionQueueItem[];
  supplyProvided: number;
  passengers: string[];
  energy: EnergyRenderState | null;
}

export interface ResourceRenderState {
  id: number;
  x: number;
  y: number;
  z: number;
  resourceType: ResourceType;
  amount: number;
  maxAmount: number;
  gathererCount: number;
  hasExtractor: boolean;
}

export interface ProjectileRenderState {
  id: number;
  x: number;
  y: number;
  z: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  projectileType: string;
  faction: string;
}

export interface PlayerResourceState {
  minerals: number;
  plasma: number;
  supply: number;
  maxSupply: number;
}

/**
 * Everything the main thread needs to draw one tick.
 */
export interface RenderState {
  tick: number;
  gameTime: number;
  gameState: GameState;
  units: UnitRenderState[];
  buildings: BuildingRenderState[];
  resources: ResourceRenderState[];
  projectiles: ProjectileRenderState[];
  watchTowers: WatchTowerState[];
  /** Power fields and growth the player can see. */
  territory: TerritoryArea[];
  /**
   * Fog of war of the local player. Left out while unchanged, null without fog.
   */
  fog?: Uint8Array | null;
  playerResources: Map<string, PlayerResourceState>;
}

// ============================================================================
// GAME EVENTS - Events emitted from worker for audio/effects on main thread
// ============================================================================

export interface CombatAttackEvent {
  type: 'combat:attack';
  /** What kind of unit or building it is. */
  attackerId: string;
  attackerEntityId: number;
  attackerPos: { x: number; y: number };
  targetPos: { x: number; y: number };
  targetId?: number;
  targetUnitType?: string;
  damage: number;
  damageType: DamageType;
  attackerIsFlying: boolean;
  targetIsFlying: boolean;
  attackerFaction: string;
  /** Somebody steering the unit shot at nothing in particular. */
  isMiss?: boolean;
  /** Of a miss: whether there is no projectile that shows where it went. */
  isInstant?: boolean;
}

export interface ProjectileSpawnEvent {
  type: 'projectile:spawned';
  entityId: number;
  /** Who fired it. */
  sourceEntityId?: number;
  startPos: { x: number; y: number; z: number };
  targetPos: { x: number; y: number; z: number };
  projectileType: string;
  faction: string;
  trailType?: string;
}

export interface ProjectileImpactEvent {
  type: 'projectile:impact';
  entityId: number;
  position: { x: number; y: number; z: number };
  damageType: DamageType;
  splashRadius: number;
  faction: string;
}

export interface UnitDiedEvent {
  type: 'unit:died';
  entityId: number;
  playerId?: string;
  position: { x: number; y: number };
  isFlying: boolean;
  unitType: string;
  faction: string;
}

export interface BuildingDestroyedEvent {
  type: 'building:destroyed';
  entityId: number;
  playerId: string;
  buildingType: string;
  position: { x: number; y: number };
  faction: string;
}

export interface UnitTrainedEvent {
  type: 'unit:trained';
  entityId: number;
  unitType: string;
  playerId: string;
  position: { x: number; y: number };
}

export interface BuildingCompleteEvent {
  type: 'building:complete';
  entityId: number;
  buildingType: string;
  playerId: string;
  position: { x: number; y: number };
}

export interface UpgradeCompleteEvent {
  type: 'upgrade:complete';
  upgradeId: string;
  playerId: string;
}

export interface AbilityUsedEvent {
  type: 'ability:used';
  abilityId: string;
  casterId: number;
  casterType: string;
  position: { x: number; y: number };
  targetId?: number;
  targetPosition?: { x: number; y: number };
}

export interface SelectionChangedEvent {
  type: 'selection:changed';
  entityIds: number[];
  primaryType?: string;
  playerId: string;
}

export interface AlertEvent {
  type: 'alert';
  alertType:
    'under_attack' | 'unit_ready' | 'research_complete' | 'resources_low' | 'base_destroyed';
  position?: { x: number; y: number };
  playerId: string;
  details?: string;
}

export interface DamageDealtEvent {
  type: 'damage:dealt';
  attackerEntityId?: number;
  targetId: number;
  damage: number;
  targetPos: { x: number; y: number };
  targetHeight?: number;
  isKillingBlow?: boolean;
  isCritical?: boolean;
  isRammed?: boolean;
  targetIsFlying?: boolean;
  targetUnitType?: string;
  targetPlayerId?: string;
}

/**
 * Simulation events passed to the main thread unchanged. UI, audio and overlay
 * code listens for these names on the bridge's event bus.
 */
export const FORWARDED_EVENTS = [
  'ability:channeling',
  'ability:effect',
  'ability:major',
  'ability:nuke_impact',
  'ability:nuke_incoming',
  'alert:notEnoughMinerals',
  'alert:notEnoughPlasma',
  'alert:underAttack',
  'building:addon_complete',
  'building:cancelled',
  'building:landingComplete',
  'building:landingStart',
  'building:liftOffComplete',
  'building:liftOffStart',
  'building:placed',
  'building:upgraded',
  'combat:miss',
  'combat:splash',
  'game:draw',
  'game:playerEliminated',
  'game:victory',
  'production:complete',
  'production:started',
  'rally:set',
  'resource:depleted',
  'research:complete',
  'research:started',
  'ui:error',
  'unit:cloakToggle',
  'unit:expired',
  'unit:spawned',
  'warning:lowMinerals',
  'warning:lowPlasma',
  'wall:upgrade_complete',
  'warning:supplyBlocked',
] as const;

export interface ForwardedEvent {
  type: 'forwarded';
  name: (typeof FORWARDED_EVENTS)[number];
  data: unknown;
}

export type GameEvent =
  | CombatAttackEvent
  | ProjectileSpawnEvent
  | ProjectileImpactEvent
  | UnitDiedEvent
  | BuildingDestroyedEvent
  | UnitTrainedEvent
  | BuildingCompleteEvent
  | UpgradeCompleteEvent
  | AbilityUsedEvent
  | SelectionChangedEvent
  | AlertEvent
  | DamageDealtEvent
  | ForwardedEvent;

// ============================================================================
// WORKER MESSAGES - Communication protocol between main thread and worker
// ============================================================================

/**
 * Messages sent FROM main thread TO game worker
 */
export type MainToWorkerMessage =
  | { type: 'init'; config: GameConfig; lockstep?: LockstepConfig }
  | { type: 'loadTerrain'; map: SimulationTerrain }
  | { type: 'spawnEntities'; mapData: SpawnMapData }
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'setGameSpeed'; multiplier: number }
  | { type: 'startSpectating' }
  | { type: 'command'; command: GameCommand }
  | { type: 'setSelection'; entityIds: number[] }
  | { type: 'setDebugSettings'; settings: DebugSettings }
  | { type: 'setPerformanceCollection'; enabled: boolean }
  // Multiplayer
  | { type: 'turn'; packet: TurnPacket }
  | { type: 'resendTurns'; fromTick: number }
  | { type: 'setInputDelay'; ticks: number }
  /** Without a tick the host decides when the player leaves and announces it. */
  | { type: 'playerLeft'; playerId: string; atTick?: number }
  | { type: 'askKnownTurns' }
  | { type: 'learnTurns'; packets: TurnPacket[]; departures: Departure[] }
  /** Everybody is connected to this player now, except for those who are gone. */
  | { type: 'finishHandover'; gone: string[] }
  // Sandbox and console, single player only
  | { type: 'spawnUnit'; unitType: string; x: number; y: number; playerId: string }
  | { type: 'destroyEntity'; entityId: number }
  | { type: 'debugAction'; action: DebugAction };

export type AIDifficultyLevel = 'easy' | 'medium' | 'hard' | 'insane';

export interface LockstepConfig {
  /** Every human player in the match. */
  playerIds: string[];
  inputDelay: number;
}

/** State changes requested from the developer console. */
export type DebugAction =
  | { kind: 'addResources'; playerId: string; minerals: number; plasma: number }
  | { kind: 'setResources'; playerId: string; minerals: number; plasma: number }
  | { kind: 'spawnBuilding'; playerId: string; buildingType: string; x: number; y: number }
  | { kind: 'kill'; entityIds: number[] }
  | { kind: 'damage'; entityId: number; amount: number }
  | { kind: 'heal'; entityId: number; amount?: number }
  | { kind: 'teleport'; entityId: number; x: number; y: number }
  | { kind: 'completeResearch'; playerId: string }
  | { kind: 'setGodMode'; playerId: string; enabled: boolean }
  | { kind: 'setFastBuild'; playerId: string; enabled: boolean }
  | { kind: 'setFreeBuild'; playerId: string; enabled: boolean }
  | { kind: 'setAIEnabled'; enabled: boolean }
  | { kind: 'setFogOfWar'; enabled: boolean }
  | { kind: 'defeatPlayer'; playerId: string };

/**
 * Player slot info for spawning
 */
export interface PlayerSlotInfo {
  id: string;
  type: 'human' | 'ai' | 'empty';
  faction: string;
  aiDifficulty?: AIDifficultyLevel;
  /** Team number: 0 = FFA (no alliance), 1-4 = team alliance */
  team?: number;
}

/**
 * Starting layout for a match.
 */
export interface SpawnMapData extends SimulationLayout {
  startingResources: { minerals: number; plasma: number };
  playerSlots: PlayerSlotInfo[];
}

/**
 * Performance metrics sent from worker to main thread.
 * Only sent when performance collection is enabled (panel is open).
 * Uses flat arrays for efficient serialization.
 */
export interface WorkerPerformanceMetrics {
  tickTime: number;
  // Tuple array [systemName, durationMs] for efficient serialization
  systemTimings: Array<[string, number]>;
  // [units, buildings, resources, projectiles]
  entityCounts: [number, number, number, number];
}

/**
 * Messages sent FROM game worker TO main thread
 */
export type WorkerToMainMessage =
  /** The worker listens from now on. */
  | { type: 'loaded' }
  /** Sent once per setup step, so the main thread can await it. */
  | { type: 'ready'; step: 'init' | 'loadTerrain' | 'spawnEntities' }
  | { type: 'renderState'; state: RenderState }
  | { type: 'events'; events: GameEvent[] }
  | { type: 'error'; message: string; stack?: string }
  | { type: 'performanceMetrics'; metrics: WorkerPerformanceMetrics }
  // Multiplayer
  | { type: 'turn'; packet: TurnPacket }
  | { type: 'requestTurns'; fromTick: number }
  /** Players holding up the simulation, empty once it moves again. */
  | { type: 'waitingFor'; playerIds: string[] }
  | { type: 'playerLeft'; playerId: string; atTick: number }
  | { type: 'knownTurns'; packets: TurnPacket[]; departures: Departure[] }
  | { type: 'desync'; tick: number; playerId: string }
  | { type: 'checksum'; tick: number; checksum: StateChecksum };

// ============================================================================
// GAME COMMAND - Re-export from shared module for consistency
// ============================================================================

export type { GameCommand } from '../core/GameCommand';
