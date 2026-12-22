import { GameCore, type GameConfig } from './GameCore';
import type { SystemDefinition } from './SystemRegistry';
import type { System } from '../ecs/System';
import type { IGameInstance } from './IGameInstance';
import type { GameCommand } from './GameCommand';
import type { GameStatePort } from './GameStatePort';
import { SelectionSystem } from '../systems/SelectionSystem';
import { RecastNavigation } from '../pathfinding/RecastNavigation';
import { ZustandStateAdapter } from '@/adapters/ZustandStateAdapter';
import { debugInitialization } from '@/utils/debugLogger';

export type { GameState, TerrainCell, GameConfig } from './GameCore';
export type { GameCommand } from './GameCommand';

/**
 * Game - Main-thread companion to the simulation worker.
 *
 * Holds the pieces that need the DOM, WebGL or Web Audio (selection and UI
 * sound) and forwards player commands to the worker. It never simulates: the
 * worker's WorkerGame is the only authority on game state.
 */
export class Game extends GameCore {
  private static instance: Game | null = null;

  public readonly statePort: GameStatePort;
  private _selectionSystem: SelectionSystem | null = null;
  private commandCallback: ((command: GameCommand) => void) | null = null;

  private constructor(config: Partial<GameConfig> = {}) {
    super(config);
    this.statePort = new ZustandStateAdapter();
    this.initializeSystems();
  }

  public static getInstance(config?: Partial<GameConfig>): Game {
    if (!Game.instance) {
      debugInitialization.log('[Game] Creating main-thread instance');
      Game.instance = new Game(config);
    }
    return Game.instance;
  }

  /** The current instance, or null when no match is loaded. */
  public static getInstanceSync(): Game | null {
    return Game.instance;
  }

  public static resetInstance(): void {
    Game.instance?.stop();
    Game.instance = null;
    // Only built for the navigation overlay, and specific to one map
    RecastNavigation.resetInstance();
  }

  public get selectionSystem(): SelectionSystem {
    if (!this._selectionSystem) {
      throw new Error('[Game] SelectionSystem accessed before initialization');
    }
    return this._selectionSystem;
  }

  protected getSystemDefinitions(): SystemDefinition[] {
    return [
      {
        name: 'SelectionSystem',
        dependencies: [],
        factory: () => new SelectionSystem(this as IGameInstance),
      },
    ];
  }

  protected override onSystemCreated(system: System): void {
    super.onSystemCreated(system);
    if (system.name === 'SelectionSystem') this._selectionSystem = system as SelectionSystem;
  }

  public setCommandCallback(callback: (command: GameCommand) => void): void {
    this.commandCallback = callback;
  }

  /** Send a player command to the simulation. */
  public issueCommand(command: GameCommand): void {
    this.commandCallback?.(command);
  }

  public start(): void {
    this.state = 'running';
  }

  public stop(): void {
    this.state = 'ended';
    this.eventBus.clear();
  }
}
