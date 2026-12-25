/**
 * GameCommand - Unified command type and dispatcher for game commands
 *
 * This module consolidates command handling shared between:
 * - Game.ts (main thread)
 * - GameWorker.ts (web worker)
 *
 * Commands are the primary way to control game entities in both single-player
 * and multiplayer modes. In multiplayer, commands are synchronized via lockstep.
 */

import type { PilotInput } from '../pilot/steering';
import type { EventBus } from './EventBus';

/**
 * All supported game command types
 */
export type GameCommandType =
  | 'MOVE'
  | 'PILOT'
  | 'ATTACK'
  | 'ATTACK_MOVE'
  | 'BUILD'
  | 'TRAIN'
  | 'ABILITY'
  | 'STOP'
  | 'HOLD'
  | 'RESEARCH'
  | 'UPGRADE_BUILDING'
  | 'TRANSFORM'
  | 'CLOAK'
  | 'LOAD'
  | 'UNLOAD'
  | 'LOAD_BUNKER'
  | 'UNLOAD_BUNKER'
  | 'HEAL'
  | 'REPAIR'
  | 'PATROL'
  | 'DEMOLISH'
  | 'LIFTOFF'
  | 'LAND'
  | 'RALLY'
  | 'GATHER'
  | 'RESUME_CONSTRUCTION'
  | 'FLYING_BUILDING_MOVE'
  | 'GATE_TOGGLE'
  | 'GATE_LOCK'
  | 'GATE_AUTO'
  | 'WALL_UPGRADE'
  | 'BUILD_ADDON'
  | 'CANCEL_PRODUCTION'
  | 'QUEUE_REORDER'
  | 'SUPPLY_DEPOT_LOWER'
  | 'SET_AUTOCAST'
  | 'BUILD_WALL'
  | 'ADDON_LIFT'
  | 'ADDON_LAND'
  | 'SURRENDER';

/**
 * Game command structure for all player actions
 */
export interface GameCommand {
  /** Tick this command should execute on */
  tick: number;
  /** Player who issued the command */
  playerId: string;
  /** Command type */
  type: GameCommandType;
  /** Entity IDs this command affects */
  entityIds: number[];

  // Target information
  /** Target position for move/attack/build commands */
  targetPosition?: { x: number; y: number };
  /** Target entity for attack/heal/repair commands */
  targetEntityId?: number;

  // Build/Train specific
  /** Building type for BUILD commands */
  buildingType?: string;
  /** Unit type for TRAIN commands */
  unitType?: string;

  // Ability specific
  /** Ability ID for ABILITY commands */
  abilityId?: string;
  /** Upgrade ID for RESEARCH commands */
  upgradeId?: string;
  /** Wall upgrade type for WALL_UPGRADE commands */
  upgradeType?: string;
  /** Target building type for UPGRADE_BUILDING commands */
  upgradeTo?: string;
  /** Target mode for TRANSFORM commands */
  targetMode?: string;

  // Transport/Bunker specific
  /** Transport entity ID for LOAD/UNLOAD commands */
  transportId?: number;
  /** Bunker entity ID for LOAD_BUNKER/UNLOAD_BUNKER commands */
  bunkerId?: number;
  /** Building entity ID for LIFTOFF/LAND/RALLY commands */
  buildingId?: number;
  /** Addon building type for BUILD_ADDON commands */
  addonType?: string;

  // Production queue specific
  /** Queue index for CANCEL_PRODUCTION/QUEUE_REORDER commands */
  queueIndex?: number;
  /** New queue index for QUEUE_REORDER commands */
  newQueueIndex?: number;

  // Autocast specific
  /** Whether autocast is enabled for SET_AUTOCAST commands */
  autocastEnabled?: boolean;

  // Wall building specific
  /** Wall segment positions for BUILD_WALL commands */
  wallSegments?: Array<{ x: number; y: number }>;

  // Steering in person
  /** What to do right now for PILOT commands, or null to let go of the unit */
  pilot?: PilotInput | null;

  // Input modifiers
  /** Whether shift was held (for command queuing) */
  queue?: boolean;
}

/**
 * Event names for each command type
 */
const COMMAND_EVENTS: Record<GameCommandType, string> = {
  MOVE: 'command:move',
  PILOT: 'command:pilot',
  ATTACK: 'command:attack',
  ATTACK_MOVE: 'command:attackMove',
  BUILD: 'command:build',
  TRAIN: 'command:train',
  ABILITY: 'command:ability',
  STOP: 'command:stop',
  HOLD: 'command:hold',
  RESEARCH: 'command:research',
  UPGRADE_BUILDING: 'command:upgrade_building',
  PATROL: 'command:patrol',
  TRANSFORM: 'command:transform',
  CLOAK: 'command:cloak',
  LOAD: 'command:load',
  UNLOAD: 'command:unload',
  LOAD_BUNKER: 'command:loadBunker',
  UNLOAD_BUNKER: 'command:unloadBunker',
  HEAL: 'command:heal',
  REPAIR: 'command:repair',
  DEMOLISH: 'command:demolish',
  LIFTOFF: 'command:liftOff',
  LAND: 'command:land',
  RALLY: 'command:rally',
  GATHER: 'command:gather',
  RESUME_CONSTRUCTION: 'command:resume_construction',
  FLYING_BUILDING_MOVE: 'command:flyingBuildingMove',
  GATE_TOGGLE: 'command:gate_toggle',
  GATE_LOCK: 'command:gate_lock',
  GATE_AUTO: 'command:gate_auto',
  WALL_UPGRADE: 'command:wall_upgrade',
  BUILD_ADDON: 'building:build_addon',
  CANCEL_PRODUCTION: 'production:cancel',
  QUEUE_REORDER: 'production:reorder',
  SUPPLY_DEPOT_LOWER: 'command:lowerSupplyDepot',
  SET_AUTOCAST: 'ability:setAutocast',
  BUILD_WALL: 'wall:place_line',
  ADDON_LIFT: 'addon:lift',
  ADDON_LAND: 'addon:land',
  SURRENDER: 'player:surrender',
};

/**
 * Dispatches a game command to the appropriate event handler via EventBus.
 *
 * This function transforms the command into the event payload format expected
 * by each system's event handlers, providing a consistent interface.
 *
 * @param eventBus The event bus to emit events on
 * @param command The game command to dispatch
 */
export function dispatchCommand(eventBus: EventBus, command: GameCommand): void {
  // Many times per second, and no order that replaces another one
  if (command.type === 'PILOT') {
    eventBus.emit(COMMAND_EVENTS.PILOT, command);
    return;
  }

  // Emit generic command event for logging/debugging
  eventBus.emit('command:received', command);

  // Build event payload based on command type
  switch (command.type) {
    case 'MOVE':
      eventBus.emit(COMMAND_EVENTS.MOVE, command);
      break;

    case 'ATTACK':
      eventBus.emit(COMMAND_EVENTS.ATTACK, command);
      break;

    case 'ATTACK_MOVE':
      eventBus.emit(COMMAND_EVENTS.ATTACK_MOVE, command);
      break;

    case 'BUILD':
      eventBus.emit(COMMAND_EVENTS.BUILD, command);
      break;

    case 'TRAIN':
      eventBus.emit(COMMAND_EVENTS.TRAIN, command);
      break;

    case 'ABILITY':
      eventBus.emit(COMMAND_EVENTS.ABILITY, command);
      break;

    case 'STOP':
      eventBus.emit(COMMAND_EVENTS.STOP, command);
      break;

    case 'HOLD':
      eventBus.emit(COMMAND_EVENTS.HOLD, command);
      break;

    case 'RESEARCH':
      eventBus.emit(COMMAND_EVENTS.RESEARCH, command);
      break;

    case 'UPGRADE_BUILDING':
      eventBus.emit(COMMAND_EVENTS.UPGRADE_BUILDING, {
        entityIds: command.entityIds,
        upgradeTo: command.upgradeTo,
        playerId: command.playerId,
      });
      break;

    case 'PATROL':
      eventBus.emit(COMMAND_EVENTS.PATROL, command);
      break;

    case 'TRANSFORM':
      eventBus.emit(COMMAND_EVENTS.TRANSFORM, {
        entityIds: command.entityIds,
        targetMode: command.targetMode,
      });
      break;

    case 'CLOAK':
      eventBus.emit(COMMAND_EVENTS.CLOAK, {
        entityIds: command.entityIds,
      });
      break;

    case 'LOAD':
      eventBus.emit(COMMAND_EVENTS.LOAD, {
        transportId: command.transportId,
        unitIds: command.entityIds,
      });
      break;

    case 'UNLOAD':
      eventBus.emit(COMMAND_EVENTS.UNLOAD, {
        transportId: command.transportId,
        position: command.targetPosition,
        unitId: command.targetEntityId,
      });
      break;

    case 'LOAD_BUNKER':
      eventBus.emit(COMMAND_EVENTS.LOAD_BUNKER, {
        bunkerId: command.bunkerId,
        unitIds: command.entityIds,
      });
      break;

    case 'UNLOAD_BUNKER':
      eventBus.emit(COMMAND_EVENTS.UNLOAD_BUNKER, {
        bunkerId: command.bunkerId,
        unitId: command.targetEntityId,
      });
      break;

    case 'HEAL':
      eventBus.emit(COMMAND_EVENTS.HEAL, {
        healerId: command.entityIds[0],
        targetId: command.targetEntityId,
      });
      break;

    case 'REPAIR':
      eventBus.emit(COMMAND_EVENTS.REPAIR, {
        repairerId: command.entityIds[0],
        targetId: command.targetEntityId,
      });
      break;

    case 'DEMOLISH':
      eventBus.emit(COMMAND_EVENTS.DEMOLISH, {
        entityIds: command.entityIds,
      });
      break;

    case 'LIFTOFF':
      eventBus.emit(COMMAND_EVENTS.LIFTOFF, {
        buildingId: command.buildingId ?? command.entityIds[0],
        playerId: command.playerId,
      });
      break;

    case 'LAND':
      eventBus.emit(COMMAND_EVENTS.LAND, {
        buildingId: command.buildingId ?? command.entityIds[0],
        position: command.targetPosition,
        playerId: command.playerId,
      });
      break;

    case 'RALLY':
      eventBus.emit(COMMAND_EVENTS.RALLY, {
        buildingId: command.buildingId ?? command.entityIds[0],
        targetPosition: command.targetPosition,
        targetEntityId: command.targetEntityId,
        playerId: command.playerId,
      });
      break;

    case 'GATHER':
      eventBus.emit(COMMAND_EVENTS.GATHER, {
        entityIds: command.entityIds,
        targetEntityId: command.targetEntityId,
        playerId: command.playerId,
        queue: command.queue,
      });
      break;

    case 'RESUME_CONSTRUCTION':
      eventBus.emit(COMMAND_EVENTS.RESUME_CONSTRUCTION, {
        workerId: command.entityIds[0],
        buildingId: command.targetEntityId,
        playerId: command.playerId,
      });
      break;

    case 'FLYING_BUILDING_MOVE':
      eventBus.emit(COMMAND_EVENTS.FLYING_BUILDING_MOVE, {
        buildingId: command.buildingId ?? command.entityIds[0],
        targetPosition: command.targetPosition,
        playerId: command.playerId,
      });
      break;

    case 'GATE_TOGGLE':
      eventBus.emit(COMMAND_EVENTS.GATE_TOGGLE, {
        entityIds: command.entityIds,
        playerId: command.playerId,
      });
      break;

    case 'GATE_LOCK':
      eventBus.emit(COMMAND_EVENTS.GATE_LOCK, {
        entityIds: command.entityIds,
        playerId: command.playerId,
      });
      break;

    case 'GATE_AUTO':
      eventBus.emit(COMMAND_EVENTS.GATE_AUTO, {
        entityIds: command.entityIds,
        playerId: command.playerId,
      });
      break;

    case 'WALL_UPGRADE':
      eventBus.emit(COMMAND_EVENTS.WALL_UPGRADE, {
        entityIds: command.entityIds,
        upgradeType: command.upgradeType,
        playerId: command.playerId,
      });
      break;

    case 'BUILD_ADDON':
      eventBus.emit(COMMAND_EVENTS.BUILD_ADDON, {
        buildingId: command.buildingId ?? command.entityIds[0],
        addonType: command.addonType,
        playerId: command.playerId,
      });
      break;

    case 'CANCEL_PRODUCTION':
      eventBus.emit(COMMAND_EVENTS.CANCEL_PRODUCTION, {
        entityId: command.entityIds[0],
        queueIndex: command.queueIndex ?? 0,
        playerId: command.playerId,
      });
      break;

    case 'QUEUE_REORDER':
      eventBus.emit(COMMAND_EVENTS.QUEUE_REORDER, {
        entityId: command.entityIds[0],
        queueIndex: command.queueIndex ?? 0,
        newQueueIndex: command.newQueueIndex ?? 0,
        playerId: command.playerId,
      });
      break;

    case 'SUPPLY_DEPOT_LOWER':
      eventBus.emit(COMMAND_EVENTS.SUPPLY_DEPOT_LOWER, {
        buildingId: command.entityIds[0],
        playerId: command.playerId,
      });
      break;

    case 'SET_AUTOCAST':
      eventBus.emit(COMMAND_EVENTS.SET_AUTOCAST, {
        entityId: command.entityIds[0],
        abilityId: command.abilityId,
        enabled: command.autocastEnabled ?? false,
        playerId: command.playerId,
      });
      break;

    case 'BUILD_WALL':
      eventBus.emit(COMMAND_EVENTS.BUILD_WALL, {
        positions: command.wallSegments ?? [],
        buildingType: command.buildingType ?? 'wall_segment',
        workerIds: command.entityIds,
        playerId: command.playerId,
      });
      break;

    case 'ADDON_LIFT':
      eventBus.emit(COMMAND_EVENTS.ADDON_LIFT, {
        buildingId: command.buildingId ?? command.entityIds[0],
        playerId: command.playerId,
      });
      break;

    case 'ADDON_LAND':
      eventBus.emit(COMMAND_EVENTS.ADDON_LAND, {
        buildingId: command.buildingId ?? command.entityIds[0],
        targetPosition: command.targetPosition,
        playerId: command.playerId,
      });
      break;

    case 'SURRENDER':
      eventBus.emit(COMMAND_EVENTS.SURRENDER, { playerId: command.playerId });
      break;
  }
}
