/**
 * WorkerBridge - Main thread side of the simulation worker.
 *
 * Owns the worker, forwards player input to it, and publishes what comes back:
 * render states to the adapter the renderer and UI read from, and game events to
 * an event bus. In multiplayer it also carries turns between the worker and the
 * other players.
 */

import type {
  DebugAction,
  GameCommand,
  GameEvent,
  MainToWorkerMessage,
  PlayerSlotInfo,
  RenderState,
  WorkerToMainMessage,
} from './types';
import { RenderStateWorldAdapter } from './RenderStateAdapter';
import type { MapData } from '@/data/maps';
import { getSimulationLayout, getSimulationTerrain } from '@/data/maps/simulationMap';
import type { GameConfig } from '../core/GameCore';
import type { DebugSettings } from '@/store/uiStore';
import { EventBus } from '../core/EventBus';
import { PerformanceMonitor } from '../core/PerformanceMonitor';
import { lobbySession } from '../network/lobby/LobbySession';
import { MIN_INPUT_DELAY } from '../network/LockstepSession';
import { useMultiplayerStore } from '@/store/multiplayerStore';
import { debugNetworking } from '@/utils/debugLogger';

type SetupStep = Extract<WorkerToMainMessage, { type: 'ready' }>['step'];

/** Large maps take a while to process on slow machines. */
const SETUP_TIMEOUT_MS = 60_000;

/** Used until the first latency measurement arrives. */
const INITIAL_INPUT_DELAY = MIN_INPUT_DELAY + 2;

export interface WorkerBridgeConfig {
  config: GameConfig;
  /** All human players. More than one makes this a networked match. */
  humanPlayerIds: string[];
  onRenderState?: (state: RenderState) => void;
  onError?: (message: string, stack?: string) => void;
}

export class WorkerBridge {
  private static instance: WorkerBridge | null = null;

  /** Everything that happens in the match, for UI, audio and effects. */
  public readonly eventBus = new EventBus();

  private readonly options: WorkerBridgeConfig;
  private worker: Worker | null = null;
  private latestTick = 0;
  private inputDelay = INITIAL_INPUT_DELAY;
  private readonly setupWaiters = new Map<
    SetupStep,
    { resolve: () => void; reject: (error: Error) => void }
  >();

  /** Messages held back until the worker listens, null once it does. */
  private outbox: MainToWorkerMessage[] | null = [];

  private constructor(options: WorkerBridgeConfig) {
    this.options = options;
  }

  // ==================== SINGLETON ====================

  public static getInstance(options?: WorkerBridgeConfig): WorkerBridge {
    if (!WorkerBridge.instance) {
      if (!options) throw new Error('WorkerBridge.getInstance() requires config on first call');
      WorkerBridge.instance = new WorkerBridge(options);
    }
    return WorkerBridge.instance;
  }

  public static getInstanceSync(): WorkerBridge | null {
    return WorkerBridge.instance;
  }

  public static resetInstance(): void {
    WorkerBridge.instance?.dispose();
    WorkerBridge.instance = null;
  }

  // ==================== SETUP ====================

  public async initialize(): Promise<void> {
    if (this.worker) return;
    const { config, humanPlayerIds } = this.options;

    this.worker = new Worker(new URL('./GameWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<WorkerToMainMessage>) =>
      this.handleMessage(event.data);
    this.worker.onerror = (event) => this.reportError(event.message || 'Game worker crashed');

    await this.runSetupStep('init', {
      type: 'init',
      config,
      lockstep: config.isMultiplayer
        ? { playerIds: humanPlayerIds, inputDelay: this.inputDelay }
        : undefined,
    });
    if (config.isMultiplayer) this.connectPlayers();
  }

  /** Build navigation and placement data for a map. */
  public loadTerrain(map: MapData): Promise<void> {
    return this.runSetupStep('loadTerrain', {
      type: 'loadTerrain',
      map: getSimulationTerrain(map),
    });
  }

  /** Place resources, starting bases and AI players. */
  public spawnEntities(
    map: MapData,
    startingResources: { minerals: number; plasma: number },
    playerSlots: PlayerSlotInfo[]
  ): Promise<void> {
    return this.runSetupStep('spawnEntities', {
      type: 'spawnEntities',
      mapData: { ...getSimulationLayout(map), startingResources, playerSlots },
    });
  }

  private runSetupStep(step: SetupStep, message: MainToWorkerMessage): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.setupWaiters.get(step)?.reject(new Error(`Game setup timed out (${step})`)),
        SETUP_TIMEOUT_MS
      );
      const settle = (callback: () => void): void => {
        clearTimeout(timer);
        this.setupWaiters.delete(step);
        callback();
      };
      this.setupWaiters.set(step, {
        resolve: () => settle(resolve),
        reject: (error) => settle(() => reject(error)),
      });
      this.post(message);
    });
  }

  private post(message: MainToWorkerMessage): void {
    if (this.outbox) this.outbox.push(message);
    else this.worker?.postMessage(message);
  }

  private flushOutbox(): void {
    const messages = this.outbox ?? [];
    this.outbox = null;
    for (const message of messages) this.post(message);
  }

  // ==================== MESSAGES FROM THE WORKER ====================

  private handleMessage(message: WorkerToMainMessage): void {
    switch (message.type) {
      case 'loaded':
        this.flushOutbox();
        break;

      case 'ready':
        this.setupWaiters.get(message.step)?.resolve();
        break;

      case 'renderState': {
        const { state } = message;
        this.latestTick = state.tick;
        RenderStateWorldAdapter.getInstance().updateFromRenderState(state);
        this.options.onRenderState?.(state);
        break;
      }

      case 'events':
        for (const event of message.events) this.publish(event);
        break;

      case 'error':
        this.reportError(message.message, message.stack);
        break;

      case 'performanceMetrics': {
        const { tickTime, systemTimings, entityCounts } = message.metrics;
        PerformanceMonitor.applyWorkerMetrics(tickTime, systemTimings, entityCounts);
        break;
      }

      case 'turn':
        lobbySession.broadcast({ type: 'turn', packet: message.packet });
        break;

      case 'requestTurns':
        lobbySession.broadcast({ type: 'requestTurns', fromTick: message.fromTick });
        break;

      case 'playerLeft':
        lobbySession.broadcast({
          type: 'playerLeft',
          playerId: message.playerId,
          atTick: message.atTick,
        });
        this.announceDeparture(message.playerId);
        break;

      case 'knownTurns':
        lobbySession.broadcast({
          type: 'knownTurns',
          packets: message.packets,
          departures: message.departures,
        });
        break;

      case 'waitingFor':
        useMultiplayerStore.setState({
          waitingFor: message.playerIds,
          waitingSince: message.playerIds.length > 0 ? Date.now() : null,
        });
        break;

      case 'desync':
        debugNetworking.error(`[WorkerBridge] Desync with ${message.playerId} at ${message.tick}`);
        useMultiplayerStore.setState({ desyncTick: message.tick });
        break;

      case 'checksum':
        this.eventBus.emit('checksum', { tick: message.tick, checksum: message.checksum });
        break;
    }
  }

  private publish(event: GameEvent): void {
    if (event.type === 'forwarded') this.eventBus.emit(event.name, event.data);
    else this.eventBus.emit(event.type, event);
  }

  private reportError(message: string, stack?: string): void {
    // A failure during setup belongs to whoever is awaiting that step
    if (this.setupWaiters.size > 0) {
      for (const waiter of [...this.setupWaiters.values()]) waiter.reject(new Error(message));
      return;
    }
    this.options.onError?.(message, stack);
  }

  // ==================== OTHER PLAYERS ====================

  private connectPlayers(): void {
    const { humanPlayerIds, config } = this.options;
    lobbySession.setMatchHandler({
      onMessage: (message) => {
        switch (message.type) {
          case 'turn':
            this.post({ type: 'turn', packet: message.packet });
            break;
          case 'requestTurns':
            this.post({ type: 'resendTurns', fromTick: message.fromTick });
            break;
          case 'playerLeft':
            this.post({ type: 'playerLeft', playerId: message.playerId, atTick: message.atTick });
            this.announceDeparture(message.playerId);
            break;
          case 'askKnownTurns':
            this.post({ type: 'askKnownTurns' });
            break;
          case 'knownTurns':
            this.post({
              type: 'learnTurns',
              packets: message.packets,
              departures: message.departures,
            });
            break;
        }
      },
      onHandover: (gone) => this.post({ type: 'finishHandover', gone }),
      onPlayerGone: (playerId) => this.post({ type: 'playerLeft', playerId }),
      onHostGone: () => {
        // Nobody is left to relay turns, so every opponent is out of reach
        for (const playerId of humanPlayerIds) {
          if (playerId !== config.playerId) this.post({ type: 'playerLeft', playerId });
        }
      },
      onInputDelay: (ticks) => {
        if (ticks === this.inputDelay) return;
        this.inputDelay = ticks;
        this.post({ type: 'setInputDelay', ticks });
      },
    });
  }

  private readonly departed = new Set<string>();

  /** Once per player, although a new host repeats what the last one said. */
  private announceDeparture(playerId: string): void {
    if (this.departed.has(playerId)) return;
    this.departed.add(playerId);
    this.eventBus.emit('multiplayer:playerLeft', { playerId });
  }

  // ==================== CONTROL ====================

  public start(): void {
    this.post({ type: 'start' });
  }

  /** Freeze the simulation. A networked match cannot be paused. */
  public pause(): void {
    if (!this.options.config.isMultiplayer) this.post({ type: 'pause' });
  }

  public resume(): void {
    if (!this.options.config.isMultiplayer) this.post({ type: 'resume' });
  }

  /** For players who lost and stay to watch. */
  public startSpectating(): void {
    this.post({ type: 'startSpectating' });
  }

  public setGameSpeed(multiplier: number): void {
    this.post({ type: 'setGameSpeed', multiplier });
  }

  public issueCommand(command: GameCommand): void {
    this.post({ type: 'command', command });
    this.eventBus.emit('command:issued', command);
  }

  /** For what is sent many times per second, and nobody answers with a "Yes, Sir". */
  public issueQuietly(command: GameCommand): void {
    this.post({ type: 'command', command });
  }

  /** `isChoice` is false when the player did nothing and some of the selected are gone. */
  public setSelection(entityIds: number[], isChoice: boolean): void {
    this.post({ type: 'setSelection', entityIds });
    if (isChoice) this.eventBus.emit('selection:changed', { entityIds });
  }

  public setDebugSettings(settings: DebugSettings): void {
    this.post({ type: 'setDebugSettings', settings });
  }

  /** Metrics cost time to collect, so the worker only does it while someone is looking. */
  public setPerformanceCollection(enabled: boolean): void {
    this.post({ type: 'setPerformanceCollection', enabled });
  }

  // ==================== SANDBOX ====================

  public spawnUnit(unitType: string, x: number, y: number, playerId: string): void {
    this.post({ type: 'spawnUnit', unitType, x, y, playerId });
  }

  public destroyEntity(entityId: number): void {
    this.post({ type: 'destroyEntity', entityId });
  }

  public applyDebugAction(action: DebugAction): void {
    this.post({ type: 'debugAction', action });
  }

  // ==================== STATUS ====================

  public get isMultiplayer(): boolean {
    return this.options.config.isMultiplayer;
  }

  public get currentTick(): number {
    return this.latestTick;
  }

  private dispose(): void {
    if (this.options.config.isMultiplayer) lobbySession.setMatchHandler(null);
    for (const waiter of [...this.setupWaiters.values()]) waiter.reject(new Error('Game closed'));
    this.worker?.terminate();
    this.worker = null;
    this.eventBus.clear();
  }
}

/** The bridge of the current match, or null when no match is loaded. */
export function getWorkerBridge(): WorkerBridge | null {
  return WorkerBridge.getInstanceSync();
}
