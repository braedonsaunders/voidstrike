/**
 * Console Engine
 *
 * Singleton that handles command parsing, execution, and console state management.
 * Provides a simple API for the console UI to interact with the game.
 */

import { Game } from '@/engine/core/Game';
import { RTSCamera } from '@/rendering/Camera';
import { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import { getWorkerBridge } from '@/engine/workers/WorkerBridge';
import {
  CONSOLE_COMMANDS,
  COMMAND_MAP,
  getAllCommandNames,
  type ConsoleCommand,
  type CommandResult,
  type ParsedArgs,
  type GameContext,
  type ConsoleFlag,
  type CommandAction,
} from '@/config/consoleCommands';
import { getLocalPlayerId, isHostilePlayer, useGameSetupStore } from '@/store/gameSetupStore';
import type { DebugAction } from '@/engine/workers/types';
import { useGameStore } from '@/store/gameStore';
import { DefinitionRegistry } from '@/engine/definitions';

// Console output entry
export interface ConsoleEntry {
  id: string;
  type: 'input' | 'output' | 'error' | 'info' | 'success';
  text: string;
  timestamp: number;
}

// Console state flags
interface ConsoleFlags {
  godMode: boolean;
  fogDisabled: boolean;
  fastBuild: boolean;
  noCost: boolean;
  aiDisabled: boolean;
}

/**
 * ConsoleEngine - Singleton for debug console functionality
 */
export class ConsoleEngine {
  private static instance: ConsoleEngine | null = null;
  private static initPromise: Promise<ConsoleEngine> | null = null;

  // Console state
  private history: ConsoleEntry[] = [];
  private commandHistory: string[] = [];
  private commandHistoryIndex: number = -1;
  private maxHistorySize: number = 100;

  // Game references (set externally)
  private game: Game | null = null;
  private camera: RTSCamera | null = null;
  private cursorWorldPos: { x: number; y: number } | null = null;

  // Console flags
  private flags: ConsoleFlags = {
    godMode: false,
    fogDisabled: false,
    fastBuild: false,
    noCost: false,
    aiDisabled: false,
  };

  // Listeners for output changes
  private outputListeners: Set<() => void> = new Set();

  private constructor() {}

  public static async getInstance(): Promise<ConsoleEngine> {
    if (ConsoleEngine.initPromise) return ConsoleEngine.initPromise;
    if (ConsoleEngine.instance) return ConsoleEngine.instance;

    ConsoleEngine.initPromise = (async () => {
      const instance = new ConsoleEngine();
      ConsoleEngine.instance = instance;
      return instance;
    })();

    return ConsoleEngine.initPromise;
  }

  public static getInstanceSync(): ConsoleEngine | null {
    return ConsoleEngine.instance;
  }

  public static resetInstance(): void {
    ConsoleEngine.instance = null;
    ConsoleEngine.initPromise = null;
  }

  // ---------------------------------------------------------------------------
  // Game Reference Management
  // ---------------------------------------------------------------------------

  public setGame(game: Game | null): void {
    this.game = game;
  }

  public setCamera(camera: RTSCamera | null): void {
    this.camera = camera;
  }

  public setCursorWorldPos(pos: { x: number; y: number } | null): void {
    this.cursorWorldPos = pos;
  }

  // ---------------------------------------------------------------------------
  // Flag Management
  // ---------------------------------------------------------------------------

  public getFlag(flag: ConsoleFlag): boolean {
    return this.flags[flag];
  }

  public setFlag(flag: ConsoleFlag, value: boolean): void {
    this.flags[flag] = value;
  }

  public toggleFlag(flag: ConsoleFlag): boolean {
    this.flags[flag] = !this.flags[flag];
    return this.flags[flag];
  }

  public getAllFlags(): ConsoleFlags {
    return { ...this.flags };
  }

  // ---------------------------------------------------------------------------
  // Output Management
  // ---------------------------------------------------------------------------

  public addOutputListener(listener: () => void): void {
    this.outputListeners.add(listener);
  }

  public removeOutputListener(listener: () => void): void {
    this.outputListeners.delete(listener);
  }

  private notifyOutputChange(): void {
    for (const listener of this.outputListeners) {
      listener();
    }
  }

  private addEntry(type: ConsoleEntry['type'], text: string): void {
    const entry: ConsoleEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      type,
      text,
      timestamp: Date.now(),
    };

    this.history.push(entry);

    // Trim history if too large
    while (this.history.length > this.maxHistorySize) {
      this.history.shift();
    }

    this.notifyOutputChange();
  }

  public getHistory(): ConsoleEntry[] {
    return [...this.history];
  }

  public clearHistory(): void {
    this.history = [];
    this.notifyOutputChange();
  }

  // ---------------------------------------------------------------------------
  // Command History Navigation
  // ---------------------------------------------------------------------------

  public addToCommandHistory(command: string): void {
    // Don't add duplicates of the last command
    if (this.commandHistory[this.commandHistory.length - 1] !== command) {
      this.commandHistory.push(command);
    }
    this.commandHistoryIndex = this.commandHistory.length;
  }

  public navigateHistoryUp(): string | null {
    if (this.commandHistoryIndex > 0) {
      this.commandHistoryIndex--;
      return this.commandHistory[this.commandHistoryIndex];
    }
    return null;
  }

  public navigateHistoryDown(): string | null {
    if (this.commandHistoryIndex < this.commandHistory.length - 1) {
      this.commandHistoryIndex++;
      return this.commandHistory[this.commandHistoryIndex];
    }
    this.commandHistoryIndex = this.commandHistory.length;
    return '';
  }

  // ---------------------------------------------------------------------------
  // Command Execution
  // ---------------------------------------------------------------------------

  public execute(input: string): CommandResult {
    const trimmed = input.trim();
    if (!trimmed) {
      return { success: false, message: '' };
    }

    // Add to history
    this.addEntry('input', `> ${trimmed}`);
    this.addToCommandHistory(trimmed);

    // Parse the command
    const parsed = this.parseCommand(trimmed);
    if (!parsed) {
      const result = { success: false, message: 'Invalid command syntax' };
      this.addEntry('error', result.message);
      return result;
    }

    const { commandName, args: rawArgs } = parsed;

    // Find the command
    const command = COMMAND_MAP.get(commandName.toLowerCase());
    if (!command) {
      const result = { success: false, message: `Unknown command: ${commandName}` };
      this.addEntry('error', result.message);
      return result;
    }

    // Parse arguments
    const argsResult = this.parseArgs(command, rawArgs);
    if (!argsResult.success) {
      this.addEntry('error', argsResult.message);
      return argsResult;
    }

    // Build context
    const ctx = this.buildContext();
    if (!ctx) {
      const result = { success: false, message: 'Game not initialized' };
      this.addEntry('error', result.message);
      return result;
    }

    // Execute
    let result: CommandResult;
    try {
      if (command.execute) {
        result = command.execute(argsResult.args!, ctx);
      } else if (command.actions) {
        result = this.executeActions(command.actions, argsResult.args!, ctx);
      } else if (command.action) {
        result = this.executeAction(command.action, argsResult.args!, ctx);
      } else {
        result = { success: false, message: 'Command has no implementation' };
      }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      result = { success: false, message: `Error: ${error}` };
    }

    // Handle special data (like clear console)
    if (result.data && (result.data as { clearConsole?: boolean }).clearConsole) {
      this.clearHistory();
      return result;
    }

    // Add output
    if (result.message) {
      this.addEntry(result.success ? 'success' : 'error', result.message);
    }

    return result;
  }

  private parseCommand(input: string): { commandName: string; args: string[] } | null {
    // Handle quoted strings
    const tokens: string[] = [];
    let current = '';
    let inQuotes = false;
    let quoteChar = '';

    for (let i = 0; i < input.length; i++) {
      const char = input[i];

      if ((char === '"' || char === "'") && !inQuotes) {
        inQuotes = true;
        quoteChar = char;
      } else if (char === quoteChar && inQuotes) {
        inQuotes = false;
        quoteChar = '';
      } else if (char === ' ' && !inQuotes) {
        if (current) {
          tokens.push(current);
          current = '';
        }
      } else {
        current += char;
      }
    }

    if (current) {
      tokens.push(current);
    }

    if (tokens.length === 0) return null;

    return {
      commandName: tokens[0],
      args: tokens.slice(1),
    };
  }

  private parseArgs(
    command: ConsoleCommand,
    rawArgs: string[]
  ): { success: boolean; message: string; args?: ParsedArgs } {
    const args: ParsedArgs = {};
    const cmdArgs = command.args || [];

    for (let i = 0; i < cmdArgs.length; i++) {
      const argDef = cmdArgs[i];
      const rawValue = rawArgs[i];

      if (rawValue === undefined) {
        if (argDef.required) {
          return {
            success: false,
            message: `Missing required argument: ${argDef.name}\nUsage: ${command.usage || command.name}`,
          };
        }
        args[argDef.name] = argDef.default;
        continue;
      }

      // Parse based on type
      switch (argDef.type) {
        case 'number': {
          const num = parseFloat(rawValue);
          if (isNaN(num)) {
            return {
              success: false,
              message: `Invalid number for ${argDef.name}: ${rawValue}`,
            };
          }
          args[argDef.name] = num;
          break;
        }
        case 'boolean': {
          const lower = rawValue.toLowerCase();
          if (lower === 'true' || lower === '1' || lower === 'yes' || lower === 'on') {
            args[argDef.name] = true;
          } else if (lower === 'false' || lower === '0' || lower === 'no' || lower === 'off') {
            args[argDef.name] = false;
          } else {
            return {
              success: false,
              message: `Invalid boolean for ${argDef.name}: ${rawValue}`,
            };
          }
          break;
        }
        case 'enum': {
          if (argDef.options && !argDef.options.includes(rawValue)) {
            return {
              success: false,
              message: `Invalid value for ${argDef.name}: ${rawValue}. Options: ${argDef.options.join(', ')}`,
            };
          }
          args[argDef.name] = rawValue;
          break;
        }
        default:
          args[argDef.name] = rawValue;
      }
    }

    return { success: true, message: '', args };
  }

  private buildContext(): GameContext | null {
    const game = this.game ?? Game.getInstanceSync();
    if (!game) return null;

    const playerId = getLocalPlayerId() || 'player1';

    return {
      game,
      camera: this.camera,
      playerId,
      cursorWorldPos: this.cursorWorldPos,
      getFlag: (flag) => this.getFlag(flag),
      setFlag: (flag, value) => this.setFlag(flag, value),
      toggleFlag: (flag) => this.toggleFlag(flag),
    };
  }

  private executeActions(
    actions: CommandAction[],
    args: ParsedArgs,
    ctx: GameContext
  ): CommandResult {
    const results: string[] = [];

    for (const action of actions) {
      const result = this.executeAction(action, args, ctx);
      if (!result.success) {
        return result;
      }
      if (result.message) {
        results.push(result.message);
      }
    }

    return { success: true, message: results.join('\n') };
  }

  private executeAction(action: CommandAction, args: ParsedArgs, ctx: GameContext): CommandResult {
    const bridge = getWorkerBridge();
    if (!bridge) return { success: false, message: 'No game is running' };
    const world = RenderStateWorldAdapter.getInstance();
    const success = (message: string): CommandResult => ({ success: true, message });
    const failure = (message: string): CommandResult => ({ success: false, message });
    const fromAction = (name: string): number => Number(args[name] ?? action[name] ?? 0);
    const player = (args.player as string | undefined) ?? ctx.playerId;

    switch (action.type) {
      case 'toggleFlag':
      case 'setFlag': {
        const flag = action.flag as ConsoleFlag;
        const isOn = action.type === 'setFlag' ? Boolean(action.value) : !ctx.getFlag(flag);
        ctx.setFlag(flag, isOn);
        bridge.applyDebugAction(this.getFlagAction(flag, isOn, ctx.playerId));
        return success(`${flag} ${isOn ? 'enabled' : 'disabled'}`);
      }

      case 'addResources': {
        const minerals = fromAction('minerals');
        const plasma = fromAction('plasma');
        bridge.applyDebugAction({
          kind: 'addResources',
          playerId: ctx.playerId,
          minerals,
          plasma,
        });
        return success(`Added ${minerals} minerals, ${plasma} plasma`);
      }

      case 'setResources': {
        const minerals = fromAction('minerals');
        const plasma = fromAction('plasma');
        bridge.applyDebugAction({
          kind: 'setResources',
          playerId: ctx.playerId,
          minerals,
          plasma,
        });
        return success(`Set resources to ${minerals} minerals, ${plasma} plasma`);
      }

      case 'spawnUnit': {
        const unitType = args.unitType as string;
        if (!DefinitionRegistry.getUnit(unitType)) {
          return failure(`Unknown unit type: ${unitType}. Use "units" to list them.`);
        }
        const count = Math.max(1, Math.round(Number(args.count ?? 1)));
        const { x, y } = this.getSpawnPoint(args, ctx);
        for (let i = 0; i < count; i++) {
          // Side by side rather than on top of each other
          bridge.spawnUnit(unitType, x + (i % 5) * 1.5, y + Math.floor(i / 5) * 1.5, player);
        }
        return success(`Spawned ${count} ${unitType} at (${x.toFixed(1)}, ${y.toFixed(1)})`);
      }

      case 'spawnBuilding': {
        const buildingType = args.buildingType as string;
        if (!DefinitionRegistry.getBuilding(buildingType)) {
          return failure(`Unknown building type: ${buildingType}. Use "buildings" to list them.`);
        }
        const { x, y } = this.getSpawnPoint(args, ctx);
        bridge.applyDebugAction({ kind: 'spawnBuilding', playerId: player, buildingType, x, y });
        return success(`Spawned ${buildingType} at (${x.toFixed(1)}, ${y.toFixed(1)})`);
      }

      case 'killUnits':
      case 'killBuildings': {
        const component = action.type === 'killUnits' ? 'Unit' : 'Building';
        const target = args.player as string | undefined;
        const entityIds = world
          .getEntitiesWith(component)
          .filter(
            (entity) =>
              !target || entity.get<{ playerId: string }>('Selectable')?.playerId === target
          )
          .map(({ id }) => id);
        bridge.applyDebugAction({ kind: 'kill', entityIds });
        return success(`Destroyed ${entityIds.length} ${component.toLowerCase()}s`);
      }

      case 'damageEntity':
      case 'healEntity':
      case 'teleportEntity':
      case 'selectEntity': {
        const entityId = args.entityId as number;
        if (!world.getEntity(entityId)) return failure(`Entity ${entityId} not found`);

        if (action.type === 'damageEntity') {
          const amount = args.amount as number;
          bridge.applyDebugAction({ kind: 'damage', entityId, amount });
          return success(`Dealt ${amount} damage to entity ${entityId}`);
        }
        if (action.type === 'healEntity') {
          const amount = args.amount as number | undefined;
          bridge.applyDebugAction({ kind: 'heal', entityId, amount });
          return success(`Healed entity ${entityId}${amount ? ` for ${amount}` : ''}`);
        }
        if (action.type === 'teleportEntity') {
          const { x, y } = args as { x: number; y: number };
          bridge.applyDebugAction({ kind: 'teleport', entityId, x, y });
          return success(`Teleported entity ${entityId} to (${x.toFixed(1)}, ${y.toFixed(1)})`);
        }
        useGameStore.getState().selectUnits([entityId]);
        bridge.setSelection([entityId], ctx.playerId);
        return success(`Selected entity ${entityId}`);
      }

      case 'completeResearch':
        bridge.applyDebugAction({ kind: 'completeResearch', playerId: ctx.playerId });
        return success('Completed all research');

      case 'setGameSpeed': {
        const { gameSpeed, setGameSpeed } = useGameStore.getState();
        const multiplier = args.multiplier as number | undefined;
        if (multiplier === undefined) return success(`Current game speed: ${gameSpeed}x`);
        if (multiplier < 0.1 || multiplier > 10) return failure('Speed must be 0.1 to 10');
        setGameSpeed(multiplier);
        bridge.setGameSpeed(multiplier);
        return success(`Game speed set to ${multiplier}x`);
      }

      case 'pauseGame':
        useGameStore.setState({ isPaused: true });
        return success('Game paused');

      case 'resumeGame':
        useGameStore.setState({ isPaused: false });
        return success('Game resumed');

      case 'endGame': {
        const losers =
          action.result === 'defeat'
            ? [ctx.playerId]
            : useGameSetupStore
                .getState()
                .playerSlots.map(({ id }) => id)
                .filter(isHostilePlayer);
        for (const playerId of losers) {
          bridge.applyDebugAction({ kind: 'defeatPlayer', playerId });
        }
        return success(`Defeated ${losers.join(', ')}`);
      }

      default:
        return failure(`Unknown action type: ${action.type}`);
    }
  }

  private getSpawnPoint(args: ParsedArgs, ctx: GameContext): { x: number; y: number } {
    const { mapWidth, mapHeight } = ctx.game.config;
    const fallback = ctx.cursorWorldPos ?? { x: mapWidth / 2, y: mapHeight / 2 };
    return {
      x: (args.x as number | undefined) ?? fallback.x,
      y: (args.y as number | undefined) ?? fallback.y,
    };
  }

  private getFlagAction(flag: ConsoleFlag, isOn: boolean, playerId: string): DebugAction {
    switch (flag) {
      case 'godMode':
        return { kind: 'setGodMode', playerId, enabled: isOn };
      case 'fastBuild':
        return { kind: 'setFastBuild', playerId, enabled: isOn };
      case 'noCost':
        return { kind: 'setFreeBuild', playerId, enabled: isOn };
      case 'fogDisabled':
        return { kind: 'setFogOfWar', enabled: !isOn };
      case 'aiDisabled':
        return { kind: 'setAIEnabled', enabled: !isOn };
    }
  }

  // ---------------------------------------------------------------------------
  // Autocomplete
  // ---------------------------------------------------------------------------

  public getSuggestions(partial: string): string[] {
    const lower = partial.toLowerCase();

    // If empty, return all command names
    if (!lower) {
      return getAllCommandNames().slice(0, 10);
    }

    // Get matching commands
    const matches = getAllCommandNames().filter(name => name.startsWith(lower));
    return matches.slice(0, 10);
  }

  public getCommands(): ConsoleCommand[] {
    return [...CONSOLE_COMMANDS];
  }

  public getCommand(name: string): ConsoleCommand | undefined {
    return COMMAND_MAP.get(name.toLowerCase());
  }
}

// Convenience functions
export async function getConsoleEngine(): Promise<ConsoleEngine> {
  return ConsoleEngine.getInstance();
}

export function getConsoleEngineSync(): ConsoleEngine | null {
  return ConsoleEngine.getInstanceSync();
}
