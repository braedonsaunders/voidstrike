'use client';

/**
 * WebGPU Game Canvas
 *
 * All shaders are written in TSL (Three.js Shading Language).
 *
 * Architecture:
 * ┌────────────────────────────────────────┐
 * │            React and 2D canvas         │  <- Top layer
 * │     (announcements, damage numbers)    │
 * ├────────────────────────────────────────┤
 * │       Three.js WebGPU Canvas           │  <- Bottom layer
 * │  (terrain, units, buildings, 3D FX)    │
 * └────────────────────────────────────────┘
 *
 * Game Logic Architecture (Worker Mode):
 * ┌────────────────────────────────────────┐
 * │            Web Worker                  │
 * │  (ECS, AI, Physics - NOT throttled)    │
 * │                                        │
 * │  ↓ RenderState snapshots               │
 * ├────────────────────────────────────────┤
 * │           Main Thread                  │
 * │  (Rendering, Audio, Input)             │
 * │                                        │
 * │  ↑ GameCommands (user input)           │
 * └────────────────────────────────────────┘
 */

import { loadGroundTextures } from '@/rendering/groundTextures';
import { RACES } from '@/data/races';
import { initializeDefinitions } from '@/engine/definitions/bootstrap';
import { getMatchModels } from '@/rendering/models/matchModels';
import { getModelProgress, loadModels } from '@/rendering/models/ModelLibrary';
import { NO_WEBGPU_MESSAGE, requestAdapter } from '@/rendering/tsl/WebGPURenderer';
import { useRef, useEffect, useMemo } from 'react';

import { RenderStateWorldAdapter } from '@/engine/workers';
import { useGameStore } from '@/store/gameStore';
import { getPlayedRaces, useGameSetupStore } from '@/store/gameSetupStore';
import { InputManager, type InputContext } from '@/engine/input';
import { SelectionBox } from './SelectionBox';
import { useHover } from './hooks/useHover';
import { ModeHint } from './ModeHint';
import { MatchAnnouncements } from './MatchAnnouncements';
import { LoadingScreen } from './LoadingScreen';
import { GraphicsOptionsPanel } from './GraphicsOptionsPanel';
import { DebugMenuPanel } from './DebugMenuPanel';
import { DEFAULT_MAP, findMap, type MapData } from '@/data/maps';
import { debugInitialization } from '@/utils/debugLogger';
import { useUIStore, UIState } from '@/store/uiStore';

import {
  useWebGPURenderer,
  useGameInput,
  useCameraControl,
  useWorkerBridge,
  useLoadingState,
} from './hooks';

/** At the same time, during a match. More would make it stutter. */
const QUIET_DOWNLOADS = 2;

export function WebGPUGameCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const threeCanvasRef = useRef<HTMLCanvasElement>(null);
  const initializationStartedRef = useRef(false);

  const selectedMapId = useGameSetupStore((state) => state.selectedMapId);
  const customMapData = useGameSetupStore((state) => state.customMapData);
  const currentMap = useMemo<MapData>(
    () => customMapData ?? findMap(selectedMapId) ?? DEFAULT_MAP,
    [customMapData, selectedMapId]
  );

  // Get store state
  const {
    isBuilding,
    buildingType,
    buildingPlacementQueue,
    isSettingRallyPoint,
    isRepairMode,
    isLandingMode,
    landingBuildingId,
    abilityTargetMode,
    isWallPlacementMode,
    commandTargetMode,
  } = useGameStore();

  // Worker bridge hook - manages worker lifecycle, game instance, event bus
  const {
    workerBridgeRef,
    audioRef,
    gameRef,
    worldProviderRef,
    eventBusRef,
    isInitialized: isWorkerInitialized,
    isGameFinished,
    initializeWorkerBridge,
    spawnEntities,
    getGameTime,
  } = useWorkerBridge({
    map: currentMap,
  });

  const { isLoading, progress, status, setProgress, handleLoadingComplete } =
    useLoadingState(eventBusRef);

  // Check if game is finished
  const checkGameFinished = () => isGameFinished;

  // Initialize renderer hook
  const { refs, initializeRenderer } = useWebGPURenderer({
    canvasRef: threeCanvasRef,
    containerRef,
    gameRef,
    worldProviderRef,
    eventBusRef,
    getGameTime,
    isGameFinished: checkGameFinished,
    map: currentMap,
    onProgress: setProgress,
  });

  // Camera control hook
  const { lastControlGroupTap } = useCameraControl({
    cameraRef: refs.camera,
    gameRef,
  });

  useHover(containerRef, refs.camera);

  // Input handling hook
  const { selectionState } = useGameInput({
    containerRef,
    cameraRef: refs.camera,
    gameRef,
    worldProviderRef,
    eventBusRef,
    isGameInitialized: isWorkerInitialized,
    placementPreviewRef: refs.placementPreview,
    wallPlacementPreviewRef: refs.wallPlacementPreview,
    lastControlGroupTap,
  });

  // Initialize game
  useEffect(() => {
    if (!containerRef.current || !threeCanvasRef.current) return;
    if (initializationStartedRef.current) return;

    initializationStartedRef.current = true;

    const initializeGame = async () => {
      try {
        if (!(await requestAdapter())) {
          setProgress(0, `Error: ${NO_WEBGPU_MESSAGE}`);
          return;
        }
        debugInitialization.log(
          `[WebGPUGameCanvas] Loading map: ${currentMap.name} (${currentMap.width}x${currentMap.height})`
        );

        setProgress(10, 'Loading 3D models');

        await initializeDefinitions();
        const { playerSlots, isBattleSimulator } = useGameSetupStore.getState();
        // The simulator lets players fight with everything
        const races = isBattleSimulator ? RACES.map(({ id }) => id) : getPlayedRaces(playerSlots);
        const { opening, later } = getMatchModels(races, currentMap);
        const progressTimer = setInterval(
          () => setProgress(10 + getModelProgress(opening) * 40, 'Loading 3D models'),
          100
        );
        try {
          await Promise.all([
            loadModels(opening),
            loadGroundTextures(currentMap.biome ?? 'grassland'),
          ]);
        } finally {
          clearInterval(progressTimer);
        }
        setProgress(50, 'Initializing worker');

        // Initialize worker bridge (creates WorkerBridge, GameAudio, Game)
        const workerSuccess = await initializeWorkerBridge();
        if (!workerSuccess) {
          debugInitialization.error('[WebGPUGameCanvas] Worker initialization failed');
          initializationStartedRef.current = false;
          setProgress(0, 'Error: the game could not be started');
          return;
        }

        setProgress(60, 'Initializing WebGPU renderer');

        // Initialize renderer (which creates all sub-renderers)
        const success = await initializeRenderer();
        if (!success) {
          debugInitialization.error('[WebGPUGameCanvas] Renderer initialization failed');
          initializationStartedRef.current = false;
          setProgress(0, 'Error: the graphics could not be started');
          return;
        }

        // Spawn entities
        setProgress(75, 'Synchronizing game state');
        await spawnEntities();

        // Initialize audio system with camera and biome, then start music
        const camera = refs.camera.current;
        const getFocus = (): { x: number; y: number } => {
          const { x, z } = camera?.target ?? { x: 0, z: 0 };
          return { x, y: z };
        };
        await audioRef.current?.initialize(camera?.camera, getFocus, currentMap.biome);
        void audioRef.current?.startMusic();

        setProgress(100, 'Ready');
        void loadModels(later, QUIET_DOWNLOADS);
      } catch (error) {
        debugInitialization.error('[WebGPUGameCanvas] Initialization failed:', error);
        initializationStartedRef.current = false;
        setProgress(0, 'Error: the game could not be started');
      }
    };

    initializeGame();

    return () => {
      initializationStartedRef.current = false;
    };
  }, [
    currentMap,
    initializeRenderer,
    initializeWorkerBridge,
    spawnEntities,
    setProgress,
    refs.camera,
    refs.environment,
    eventBusRef,
    audioRef,
    gameRef,
  ]);

  useEffect(() => {
    const inputManager = InputManager.getInstanceSync();
    if (!inputManager) return;

    let targetContext: InputContext = 'gameplay';
    if (isWallPlacementMode) {
      targetContext = 'wall';
    } else if (isLandingMode) {
      targetContext = 'landing';
    } else if (isBuilding) {
      targetContext = 'building';
    } else if (abilityTargetMode) {
      targetContext = 'ability';
    } else if (isRepairMode) {
      targetContext = 'repair';
    } else if (isSettingRallyPoint) {
      targetContext = 'rally';
    } else if (commandTargetMode) {
      targetContext = 'command';
    }

    if (inputManager.getContext() !== targetContext) {
      inputManager.setContext(targetContext);
    }
  }, [
    abilityTargetMode,
    commandTargetMode,
    isBuilding,
    isLandingMode,
    isRepairMode,
    isSettingRallyPoint,
    isWallPlacementMode,
  ]);

  // Building placement preview
  useEffect(() => {
    if (refs.placementPreview.current) {
      if (isBuilding && buildingType) {
        refs.placementPreview.current.startPlacement(buildingType);
      } else {
        refs.placementPreview.current.stopPlacement();
      }
    }
  }, [isBuilding, buildingType, refs.placementPreview]);

  // Wall placement preview
  useEffect(() => {
    if (refs.wallPlacementPreview.current) {
      if (isWallPlacementMode) {
        const wallType = useGameStore.getState().buildingType || 'wall_segment';
        refs.wallPlacementPreview.current.startPlacement(wallType);
      } else {
        refs.wallPlacementPreview.current.stopPlacement();
      }
    }
  }, [isWallPlacementMode, refs.wallPlacementPreview]);

  // Sync building placement queue
  useEffect(() => {
    if (refs.placementPreview.current) {
      refs.placementPreview.current.setQueuedPlacements(buildingPlacementQueue);
    }
  }, [buildingPlacementQueue, refs.placementPreview]);

  // Landing mode preview
  useEffect(() => {
    if (refs.placementPreview.current) {
      if (isLandingMode && landingBuildingId) {
        // Get building type from render state adapter
        const building = RenderStateWorldAdapter.getInstance().getEntity(landingBuildingId);
        const buildingId = building?.get<{ buildingId: string }>('Building')?.buildingId;

        if (buildingId) {
          refs.placementPreview.current.startPlacement(buildingId);
        }
      } else if (!isBuilding) {
        refs.placementPreview.current.stopPlacement();
      }
    }
  }, [isLandingMode, landingBuildingId, isBuilding, refs.placementPreview]);

  // Sync debug settings to worker
  useEffect(() => {
    const unsubscribe = useUIStore.subscribe((state: UIState, prevState: UIState) => {
      if (state.debugSettings === prevState.debugSettings) return;
      workerBridgeRef.current?.setDebugSettings(state.debugSettings);
    });

    return () => unsubscribe();
  }, [workerBridgeRef]);

  return (
    <div ref={containerRef} className="absolute inset-0">
      {/* Loading screen */}
      {isLoading && (
        <LoadingScreen
          mapName={currentMap.name}
          biome={currentMap.biome ?? 'grassland'}
          progress={progress}
          status={status}
          onComplete={handleLoadingComplete}
        />
      )}

      {/* Three.js canvas */}
      <canvas
        ref={threeCanvasRef}
        className="absolute inset-0 w-full h-full"
        style={{ zIndex: 0 }}
      />

      {isWorkerInitialized && <MatchAnnouncements />}

      {/* Selection box */}
      {selectionState.isSelecting && (
        <SelectionBox
          startX={selectionState.selectionStart.x}
          startY={selectionState.selectionStart.y}
          endX={selectionState.selectionEnd.x}
          endY={selectionState.selectionEnd.y}
        />
      )}

      <ModeHint />

      {/* Graphics Options Panel */}
      <GraphicsOptionsPanel />

      {/* Debug Menu Panel */}
      <DebugMenuPanel />
    </div>
  );
}
