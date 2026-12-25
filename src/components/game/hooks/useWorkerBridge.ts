/**
 * useWorkerBridge Hook
 *
 * Manages the game worker lifecycle including WorkerBridge creation,
 * audio setup, and game instance initialization.
 * Handles communication between the main thread and web worker.
 */

import type { MutableRefObject } from 'react';
import type {
  PlayerEliminatedEvent,
  PlayerStats,
  VictoryEvent,
} from '@/engine/systems/GameStateSystem';
import { useRef, useEffect, useCallback, useState } from 'react';

import { GameAudio } from '@/audio/GameAudio';
import { Game } from '@/engine/core/Game';
import type { EventBus } from '@/engine/core/EventBus';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
import { initializeDefinitions, definitionsReady } from '@/engine/definitions/bootstrap';
import { WorkerBridge, RenderStateWorldAdapter, type RenderState } from '@/engine/workers';
import {
  useGameSetupStore,
  getLocalPlayerId,
  isBattleSimulatorMode,
  GAME_SPEED_VALUES,
  STARTING_RESOURCES_VALUES,
  type GameSetupState,
} from '@/store/gameSetupStore';
import { useUIStore } from '@/store/uiStore';
import { useGameStore } from '@/store/gameStore';
import { isMultiplayerMode } from '@/store/multiplayerStore';
import { getSimulationTerrain } from '@/data/maps/simulationMap';
import type { GameConfig } from '@/engine/core/GameCore';
import { MapData } from '@/data/maps';
import { DEFAULT_RACE, RACES } from '@/data/races';
import { RESEARCH_DEFINITIONS } from '@/data/research/dominion';
import { debugInitialization } from '@/utils/debugLogger';
import { syncWorkerPlayerResources } from './syncWorkerPlayerResources';

export interface UseWorkerBridgeProps {
  map: MapData;
}

export interface UseWorkerBridgeReturn {
  /** Reference to the WorkerBridge instance */
  workerBridgeRef: MutableRefObject<WorkerBridge | null>;
  audioRef: MutableRefObject<GameAudio | null>;
  /** Reference to the Game instance (selection system only) */
  gameRef: MutableRefObject<Game | null>;
  /** Reference to the world provider (RenderStateWorldAdapter) */
  worldProviderRef: MutableRefObject<IWorldProvider | null>;
  /** Reference to the event bus */
  eventBusRef: MutableRefObject<EventBus | null>;
  /** Whether the worker bridge is initialized */
  isInitialized: boolean;
  /** Whether the game has finished */
  isGameFinished: boolean;
  /** Initialize the worker bridge */
  initializeWorkerBridge: () => Promise<boolean>;
  /** Spawn initial entities on the map */
  spawnEntities: () => Promise<void>;
  /** Get the current game time */
  getGameTime: () => number;
}

export function useWorkerBridge({ map }: UseWorkerBridgeProps): UseWorkerBridgeReturn {
  // Refs
  const workerBridgeRef = useRef<WorkerBridge | null>(null);
  const audioRef = useRef<GameAudio | null>(null);
  const gameRef = useRef<Game | null>(null);
  const worldProviderRef = useRef<IWorldProvider | null>(null);
  const eventBusRef = useRef<EventBus | null>(null);
  const eventUnsubscribersRef = useRef<(() => void)[]>([]);
  const firstRenderStateLoggedRef = useRef(false);
  const isInitializedRef = useRef(false);
  const initializePromiseRef = useRef<Promise<boolean> | null>(null);

  // State
  const [isInitialized, setIsInitialized] = useState(false);
  const [isGameFinished, setIsGameFinished] = useState(false);

  // Store map in a ref so we always get the latest value
  const mapRef = useRef<MapData>(map);
  mapRef.current = map;

  // Handle render state updates from worker
  const handleRenderState = useCallback((state: RenderState) => {
    if (
      !firstRenderStateLoggedRef.current &&
      (state.units.length > 0 || state.buildings.length > 0 || state.resources.length > 0)
    ) {
      debugInitialization.log('[useWorkerBridge] Received first render state:', {
        tick: state.tick,
        units: state.units.length,
        buildings: state.buildings.length,
        resources: state.resources.length,
      });
      firstRenderStateLoggedRef.current = true;
    }

    syncWorkerPlayerResources(state.playerResources, getLocalPlayerId());

    // Update game time in store
    useGameStore.getState().setGameTime(state.gameTime);
  }, []);

  // Handle worker errors
  const handleWorkerError = useCallback((message: string, stack?: string) => {
    console.error('[GameWorker Error]', message, stack);
    useUIStore.getState().addNotification('error', `Game error: ${message}`, 5000);
  }, []);

  // Get game time from render state adapter
  const getGameTime = useCallback(() => {
    return RenderStateWorldAdapter.getInstance().getGameTime();
  }, []);

  // Initialize worker bridge
  const initializeWorkerBridge = useCallback(async (): Promise<boolean> => {
    if (isInitializedRef.current) return true;
    if (initializePromiseRef.current) return initializePromiseRef.current;

    const initPromise = (async (): Promise<boolean> => {
      try {
        const currentMap = mapRef.current;
        const mapWidth = currentMap.width;
        const mapHeight = currentMap.height;
        const localPlayerId = getLocalPlayerId();
        const isMultiplayer = isMultiplayerMode();

        debugInitialization.log('[useWorkerBridge] Initializing game (worker mode)');

        if (!definitionsReady()) {
          debugInitialization.log('[useWorkerBridge] Waiting for definitions to load...');
          await initializeDefinitions();
          debugInitialization.log('[useWorkerBridge] Definitions loaded');
        }

        const setup = useGameSetupStore.getState();
        const config: GameConfig = {
          mapWidth,
          mapHeight,
          tickRate: 20,
          isMultiplayer,
          playerId: localPlayerId ?? 'spectator',
          aiEnabled: true,
          aiDifficulty: 'medium',
          fogOfWar: setup.fogOfWar,
          heroes: setup.heroes,
          victoryConditions: !setup.isBattleSimulator,
          lockedAbilities: !setup.isBattleSimulator,
        };
        const bridge = WorkerBridge.getInstance({
          config,
          humanPlayerIds: setup.getHumanPlayerIds(),
          onRenderState: handleRenderState,
          onError: handleWorkerError,
        });
        workerBridgeRef.current = bridge;

        RenderStateWorldAdapter.getInstance().setMapWidth(mapWidth);
        worldProviderRef.current = RenderStateWorldAdapter.getInstance();
        eventBusRef.current = bridge.eventBus;

        const { playerSlots } = setup;
        const getRace = (id: string | null): string =>
          playerSlots.find((slot) => slot.id === id)?.faction ?? DEFAULT_RACE;
        const played = new Set(playerSlots.map((slot) => slot.faction));
        // Anything can be put on the field in the simulator, and be ordered around
        const everyone = new Set(RACES.map(({ id }) => id));
        const audio = new GameAudio(bridge, localPlayerId, {
          getRace,
          races: isBattleSimulatorMode() ? everyone : played,
          commanded: isBattleSimulatorMode()
            ? everyone
            : new Set(localPlayerId ? [getRace(localPlayerId)] : played),
        });
        audioRef.current = audio;

        const unsubscribeLocalPlayer = useGameSetupStore.subscribe(
          (state: GameSetupState, prevState: GameSetupState) => {
            if (state.localPlayerId !== prevState.localPlayerId) {
              audio.setLocalPlayerId(state.localPlayerId);
              if (state.localPlayerId) {
                gameRef.current?.selectionSystem.setPlayerId(state.localPlayerId);
              }
              if (state.localPlayerId === null) bridge.startSpectating();
            }
          }
        );
        eventUnsubscribersRef.current.push(unsubscribeLocalPlayer);

        await bridge.initialize();
        bridge.setDebugSettings(useUIStore.getState().debugSettings);
        bridge.setGameSpeed(GAME_SPEED_VALUES[setup.gameSpeed]);
        await bridge.loadTerrain(currentMap);

        eventUnsubscribersRef.current.push(
          bridge.eventBus.on<{ playerId: string }>('multiplayer:playerLeft', ({ playerId }) => {
            const slot = setup.playerSlots.find(({ id }) => id === playerId);
            useUIStore
              .getState()
              .addNotification('warning', `${slot?.name ?? 'A player'} left the game`, 10000);
          }),
          bridge.eventBus.on<{ upgradeId: string }>('research:complete', ({ upgradeId }) => {
            const effects = RESEARCH_DEFINITIONS[upgradeId]?.effects ?? [];
            const { addResearch, gameTime } = useGameStore.getState();
            if (localPlayerId) addResearch(localPlayerId, upgradeId, effects, gameTime);
          }),
          bridge.eventBus.on<VictoryEvent>('game:victory', ({ winningPlayers, ...event }) => {
            setIsGameFinished(true);
            // Asked anew, since a player who lost earlier may only be watching by now
            const player = getLocalPlayerId();
            const isWinner = player !== null && winningPlayers.includes(player);
            const outcome = player === null ? 'over' : isWinner ? 'victory' : 'defeat';
            const { reason, duration, stats } = event;
            useGameStore.setState({
              matchResult: {
                outcome,
                reason,
                isStillRunning: false,
                duration,
                winningPlayers,
                stats,
              },
            });
          }),
          bridge.eventBus.on<PlayerEliminatedEvent>('game:playerEliminated', (event) => {
            const { playerId, gameOver, reason, duration, stats } = event;
            useGameStore.setState(({ eliminatedPlayers }) => ({
              eliminatedPlayers: [...eliminatedPlayers, playerId],
            }));
            if (gameOver || playerId !== getLocalPlayerId()) return;
            useGameStore.setState({
              matchResult: {
                outcome: 'defeat',
                reason,
                isStillRunning: true,
                duration,
                winningPlayers: [],
                stats,
              },
            });
          }),
          bridge.eventBus.on<{ duration: number; stats: Record<string, PlayerStats> }>(
            'game:draw',
            ({ duration, stats }) => {
              setIsGameFinished(true);
              useGameStore.setState({
                matchResult: {
                  outcome: 'draw',
                  reason: 'elimination',
                  isStillRunning: false,
                  duration,
                  winningPlayers: [],
                  stats,
                },
              });
            }
          )
        );

        useGameStore.setState({
          isPaused: setup.isBattleSimulator,
          simulatorUnit: null,
          matchResult: null,
          eliminatedPlayers: [],
          lastAlert: null,
          researchedUpgrades: new Map(),
          selectedUnits: [],
          controlGroups: new Map(),
        });
        eventUnsubscribersRef.current.push(
          useGameStore.subscribe((state, previous) => {
            if (state.isPaused === previous.isPaused) return;
            if (state.isPaused) bridge.pause();
            else bridge.resume();
          })
        );

        // Selections come from the mouse, control groups, buttons and keys. The simulation has
        // to know about all of them, or there are neither rings nor details
        eventUnsubscribersRef.current.push(
          useGameStore.subscribe(({ selectedUnits }, { selectedUnits: previous }) => {
            if (selectedUnits === previous) return;
            const world = worldProviderRef.current;
            const isLeftOver = (id: number): boolean =>
              previous.includes(id) && selectedUnits.length < previous.length;
            // Losing somebody is not the same as choosing the others
            const areOthersGone = previous.every(
              (id) => selectedUnits.includes(id) || !world?.getEntity(id)
            );
            const isChoice = !(areOthersGone && selectedUnits.every(isLeftOver));
            bridge.setSelection(selectedUnits, isChoice);
          })
        );

        const game = Game.getInstance({ ...config, aiEnabled: false });
        gameRef.current = game;
        game.setTerrain(getSimulationTerrain(currentMap));

        const selectionSystem = game.selectionSystem;
        selectionSystem.setWorldProvider(worldProviderRef.current!);
        if (localPlayerId) {
          selectionSystem.setPlayerId(localPlayerId);
        }

        game.setCommandCallback((command) => {
          bridge.issueCommand(command);
        });

        isInitializedRef.current = true;
        setIsInitialized(true);
        return true;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error('[useWorkerBridge] Initialization failed:', error);
        debugInitialization.error('[useWorkerBridge] Initialization failed:', error);
        useUIStore
          .getState()
          .addNotification('error', `Game initialization failed: ${errorMessage}`, 30000);
        return false;
      } finally {
        initializePromiseRef.current = null;
      }
    })();

    initializePromiseRef.current = initPromise;
    return initPromise;
  }, [handleRenderState, handleWorkerError]);

  // Spawn initial entities
  const spawnEntities = useCallback(async () => {
    const { startingResources, playerSlots, isBattleSimulator } = useGameSetupStore.getState();
    await workerBridgeRef.current?.spawnEntities(
      mapRef.current,
      STARTING_RESOURCES_VALUES[startingResources],
      // The simulator starts from an empty arena
      isBattleSimulator
        ? []
        : playerSlots.map((slot) => ({
            id: slot.id,
            type: slot.type === 'open' || slot.type === 'closed' ? 'empty' : slot.type,
            faction: slot.faction,
            aiDifficulty: slot.aiDifficulty,
            team: slot.team,
          }))
    );
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      // Unsubscribe from events
      for (const unsubscribe of eventUnsubscribersRef.current) {
        unsubscribe();
      }
      eventUnsubscribersRef.current = [];

      // Cleanup worker and game resources
      audioRef.current?.dispose();
      audioRef.current = null;
      if (workerBridgeRef.current) {
        WorkerBridge.resetInstance();
        workerBridgeRef.current = null;
      }
      RenderStateWorldAdapter.resetInstance();
      worldProviderRef.current = null;
      eventBusRef.current = null;
      isInitializedRef.current = false;
      initializePromiseRef.current = null;
      setIsInitialized(false);
      setIsGameFinished(false);

      if (gameRef.current) {
        Game.resetInstance();
        gameRef.current = null;
      }
    };
  }, []);

  return {
    workerBridgeRef,
    audioRef,
    gameRef,
    worldProviderRef,
    eventBusRef,
    isInitialized,
    isGameFinished,
    initializeWorkerBridge,
    spawnEntities,
    getGameTime,
  };
}
